/**
 * The rotation's actions (ARCHITECTURE.md §2.3, §2.4, §2.7, §2.10): one function per action name of HISTORY.transitions,
 * each doing its step's writes and returning the journal in the next state, and the late-write check after `done`.
 * rotation.js runs them in table order; recovery.js settle decides every failure. Add and switch only (§2.10 I1, I2):
 * no action removes, retires or rewrites anything that existed before it, and nothing switches back.
 *
 * Identity across generations: a manager log produced by generation p is described by p's manifest
 * (its coverage) and seqmap (its SeqMap); lineageOf finds them. Generation 0 has neither.
 */
import { isDeepStrictEqual } from 'node:util'
import { coverage } from './coverage.js'
import { project } from './projection.js'
import { archiveEvents } from './archive-events.js'
import { physicalSeqMap, successorEvents } from './successor-events.js'
import { VERIFY, verifyArchive, verifyContext, verifyOwners } from './verify.js'
import { eventsDigest } from './session-store.js'
import { HISTORY } from './constants.js'
import { HistoryError } from './errors.js'
import { admit, deferred } from './fence.js'
import { Crash } from './writer.js'
import { selectionIn } from '../manager/session.js'

const { state: STATE, logCode: CODE, rotation: ROTATION, log: LOG, event: EVENT } = HISTORY
const { fault: FAULT } = ROTATION

/** A Verdict that is not ok becomes the step's failure. */
function required(verdict) {
  if (!verdict.ok) throw new HistoryError(verdict.code, verdict.reason)
}

/** Owner messages and assistant entries of the turns: an archive's message count (manifest). */
const messagesOf = (turns) => turns.reduce((count, { user, assistant }) => count + (user === undefined ? 0 : 1) + assistant.length, 0)

/**
 * Whether a log accepted a write after `head` (§2.10 I6): any event but the session/end-seed a resume of
 * a staged log appends. Events are contiguous from seq 0, so seq is the index.
 */
const acceptedWrite = (events, head) => events.slice(head + 1).some(({ type }) => type !== EVENT.endSeed)

/** The marker a fence callback returns when the plan no longer matches the frozen log. */
const STALE = Symbol('stale-plan')

/**
 * @param {object} deps  createRotation's deps (ARCHITECTURE.md §2.7) and its `writer` (writer.js)
 */
export function createSteps(deps) {
  const { files, durable, store, manager, registry, fence, query, projections, operational, newId, now, writer, logger } = deps
  const { durably, journal: write } = writer
  /** Per generation: the plan (rebuilt from the log when absent) and, under the fence, the frozen log. */
  const memo = new Map()
  const memoOf = (generation) => memo.get(generation) ?? memo.set(generation, {}).get(generation)

  /** The coverage and SeqMap of the generation that produced `sessionId`, and that generation (p). */
  async function lineageOf(sessionId) {
    for (const generation of (await files.generations()).reverse()) {
      const manifest = await files.readManifest(generation)
      if (manifest?.current !== sessionId) continue
      return { generation, previous: manifest.coverage, origin: { sessionId, seqMap: await files.readSeqMap(generation) } }
    }
    return { origin: { sessionId } }
  }

  /** The next coverage of `events` (the manager's log), or undefined when nothing new is eligible. */
  async function nextCoverage(sessionId, events) {
    const { previous, origin } = await lineageOf(sessionId)
    return coverage(events, previous, origin)
  }

  /** The archive plan of `events` with one segment stored as `archiveId` (§2.7 Plan), or undefined. */
  async function planOf(journal, events, archiveId) {
    const lineage = await lineageOf(journal.sourceSessionId)
    const covered = coverage(events, lineage.previous, lineage.origin)
    if (covered === undefined) return undefined
    const turns = project(covered.covered, lineage.origin)
    const { header: source } = await store.stat(journal.sourceSessionId)
    // Deterministic, so a plan rebuilt after a restart re-stages the same archive (SessionStore.stage).
    const header = { id: archiveId, cwd: source.cwd, createdAt: turns[0]?.time ?? events[covered.boundary.endSeq].time }
    return {
      generation: journal.generation, sourceSessionId: journal.sourceSessionId, frozenHead: events.at(-1).seq,
      boundary: covered.boundary, turns, coverageAfter: covered.after, lineage, header, source,
      segments: [{ sessionId: archiveId, turnRange: [0, turns.length], digest: eventsDigest(archiveEvents(turns, header)) }],
      digest: eventsDigest([covered.boundary, turns]),
    }
  }

  /** The journaled plan, rebuilt from the log at frozenHead after a restart; it must be the same plan. */
  async function currentPlan(journal) {
    const held = memoOf(journal.generation)
    if (held.plan === undefined) {
      const events = (await store.readCold(journal.sourceSessionId)).slice(0, journal.frozenHead + 1)
      const plan = await planOf(journal, events, journal.archives[0]?.sessionId)
      if (plan?.digest !== journal.plannedDigest) throw new HistoryError(CODE.verifyFailed, ROTATION.stale)
      held.plan = plan
    }
    return held.plan
  }

  /**
   * The successor of `log` (from seq 0) under `id`, checked (§2.6, I3): its model context and native operational state
   * equal the source's and every owner-visible occurrence is accounted for; a failed check is the step's failure.
   */
  async function checkedSuccessor(log, plan, id, createdAt) {
    const messageProjections = projections()
    const built = successorEvents(log, {
      sessionId: id, origin: plan.lineage.origin, policies: manager.policy, model: selectionIn(log), projections: messageProjections, createdAt,
    })
    required(await verifyContext(log, { id, events: built.events }, messageProjections, operational?.()))
    required(verifyOwners(log, { origin: plan.lineage.origin, previous: plan.lineage.previous, turns: plan.turns }, { id, ...built }))
    return built
  }

  /**
   * A plan over the log as it is now, under a new archive id; undefined when nothing new is eligible. The successor it
   * implies is built and checked in memory first (review P2-B), so a rotation that would be declined writes no archive:
   * no disk and no duplicate search hits per compaction. The manager must be idle (a turn still open defers): a log
   * that ends inside a turn is never a valid successor. The fence checks again on the frozen log.
   */
  async function freshPlan(journal) {
    await manager.live()?.whenIdle()
    const events = await store.readCold(journal.sourceSessionId)
    const plan = await planOf(journal, events, newId(HISTORY.archiveIdPrefix))
    if (plan === undefined) return plan
    if (events.findLast(({ type }) => type === EVENT.turnStart || type === EVENT.turnEnd)?.type === EVENT.turnStart) throw deferred(ROTATION.defer.busy)
    await checkedSuccessor(events, plan, HISTORY.successor.draftId, plan.header.createdAt)
    return plan
  }

  /** Journal `plan` (its archive ids before any is staged) and keep it for the later steps. */
  async function adopt(journal, plan) {
    memo.delete(journal.generation)
    memoOf(journal.generation).plan = plan
    // Each archive's intended digest is journaled with its id (review P1-7): the manifest and ownership checks compare it.
    return write(journal, STATE.planned, { frozenHead: plan.frozenHead, plannedDigest: plan.digest, archives: plan.segments.map(({ sessionId, digest }) => ({ sessionId, intent: true, digest })) })
  }

  /** The pointer this generation publishes. */
  const pointerOf = ({ successor, generation }) => ({ sessionId: successor.sessionId, generation, manifest: files.manifestRef(generation) })

  const actions = {
    async plan(journal) {
      const plan = await freshPlan(journal)
      if (plan === undefined) throw new HistoryError(CODE.verifyFailed, ROTATION.stale)
      return adopt(journal, plan)
    },

    async stageArchives(journal) {
      const plan = await currentPlan(journal)
      const events = archiveEvents(plan.turns, plan.header)
      await durably(FAULT.stage + plan.header.id, () => store.stage(plan.header, events))
      const archives = journal.archives.map((archive) => ({ ...archive, staged: true, digest: plan.segments[0].digest }))
      return write(journal, STATE.archived, { archives })
    },

    async verifyArchives(journal) {
      const plan = await currentPlan(journal)
      required(await verifyArchive(plan, { store, query, cwd: plan.header.cwd }))
      return write(journal, STATE.archiveVerified, { archives: journal.archives.map((archive) => ({ ...archive, verified: true })) })
    },

    /**
     * Quiesce the manager, hold the fence over the source and run `inside` (the fenced span) on the
     * journal written `fenced`. A plan the frozen log no longer matches is planned again (§2.7); its staged
     * archives stay as unreferenced orphans (§2.10 I1).
     */
    async fence(journal, inside) {
      const plan = await currentPlan(journal)
      await manager.live()?.whenIdle()
      await admit(registry, journal.sourceSessionId)
      const outcome = await manager.quiesce(() => fence.hold(journal.sourceSessionId, journal.frozenHead, async ({ events, keep }) => {
        const fresh = coverage(events, plan.lineage.previous, plan.lineage.origin)
        if (fresh?.boundary.compactionId !== plan.boundary.compactionId) return STALE
        // The switch compares with the pointer as read here, under the lock, so one an older core rewrote (without
        // history's fields) still names the source and is not taken for a competitor.
        const current = await files.readPointer()
        if (current?.sessionId !== journal.sourceSessionId) throw new HistoryError(CODE.publishFailed, ROTATION.moved)
        Object.assign(memoOf(journal.generation), { frozen: events, expected: current })
        // No copy of the source is made (owner, §2.10): it is never written again, so its file's length and hash under
        // the lease are enough to recognise it later (I4) and to notice a late write (I6).
        const { bytes, sha256 } = await durable.digestOf(await logOf(journal.sourceSessionId))
        const ended = await inside(await write(journal, STATE.fenced, { frozen: { head: events.at(-1).seq, bytes, sha256 } }))
        // §2.8 layer 1: the published source stays leased until the job ends, so no stale tab or delivery by
        // the old id can resume it while the successor is reopened and the references move.
        if (ended.state === STATE.published) memoOf(journal.generation).lease = keep()
        return ended
      }))
      if (outcome !== STALE) return outcome
      // A stale plan's replacement (§2.7), unless a compaction is still in progress (the archives stay valid until it ends).
      const replanned = await freshPlan(journal)
      if (replanned === undefined) throw deferred(ROTATION.stale)
      return adopt(journal, replanned)
    },

    async stageSuccessor(journal) {
      const plan = await currentPlan(journal)
      const { frozen } = memoOf(journal.generation)
      const id = journal.successor?.sessionId ?? newId()
      // One clock read: the header's createdAt and the title's start (owner Q11) are the same instant.
      const createdAt = now()
      const built = await checkedSuccessor(frozen, plan, id, createdAt)
      // Record before create (§2.1), with what it will hold (review P1-7): the ownership checks compare it.
      const intent = { sessionId: id, stagedHead: built.events.at(-1).seq, digest: eventsDigest(built.events) }
      journal = await write(journal, STATE.fenced, { successor: intent })
      const { cwd, agentPreset } = plan.source
      await durably(FAULT.stage + id, () => store.stage({ id, cwd, createdAt, ...(agentPreset === undefined ? {} : { agentPreset }) }, built.events))
      const seqMap = await durably(FAULT.seqMap, () => files.writeSeqMap(journal.generation, built.seqMap))
      const manifest = await durably(FAULT.manifest, () => files.writeManifest({
        generation: journal.generation, previous: journal.sourceSessionId, current: id, frozenHead: frozen.at(-1).seq,
        archives: journal.archives.map(({ sessionId, digest }) => ({ sessionId, digest, messages: messagesOf(plan.turns) })),
        seqMap: HISTORY.files.seqMap, coverage: plan.coverageAfter, createdAt: now(),
      }))
      // What was checked above, as written: publish compares the stored files with it right before the switch.
      memoOf(journal.generation).written = { seqMap, manifest }
      return write(journal, STATE.successorStaged)
    },

    /**
     * The commit point (§2.10 I2), a compare-and-swap from the pointer the fence read. A card, notice or reminder admitted
     * during the fenced span refuses the switch (review-2 item 8), and so does any written output that is no longer what
     * was verified: both are re-checked right before the rename. An uncertain switch halts the coordinator.
     */
    async publish(journal) {
      const ready = async () => {
        await admit(registry, journal.sourceSessionId)
        await unchanged(journal)
      }
      try {
        await durably(FAULT.pointer, () => manager.publish(pointerOf(journal), memoOf(journal.generation).expected, ready))
      } catch (error) {
        throw error?.code === CODE.pointerUnknown ? new Crash(error) : error
      }
      return write(journal, STATE.published)
    },

    /** Reopen the successor as the manager, then move every reference to it (both idempotent: a crash reruns the step). */
    async finish(journal) {
      const live = await manager.reopen()
      if (live?.id !== journal.successor.sessionId) throw new HistoryError(CODE.reopenFailed)
      await rebind(journal)
      return write(journal, STATE.done)
    },
  }

  /** I3 on the written outputs: archives and successor hold their journaled digests, seqmap and manifest what was written. */
  async function unchanged({ generation, archives, successor }) {
    const { written } = memoOf(generation)
    const logs = await Promise.all([...archives, successor].map(async ({ sessionId, digest }) => eventsDigest(await store.readCold(sessionId)) === digest))
    const same = isDeepStrictEqual(await files.readSeqMap(generation), written?.seqMap) && isDeepStrictEqual(await files.readManifest(generation), written?.manifest)
    if (!same || logs.includes(false)) throw new HistoryError(CODE.verifyFailed, VERIFY.reason.parity)
  }

  /** The stored log file of a session (undefined once the owner removed it by hand). */
  const logOf = async (sessionId) => (await store.stat(sessionId))?.location?.path

  /** Halt with every copy kept (a crash: start-up recovery then fails closed) unless `holds`. */
  const ownedOr = (holds) => { if (!holds) throw new Crash(new HistoryError(CODE.corrupt, ROTATION.ownership)) }

  /** §2.10 I4: before any reference moves, the manifest agrees with the journal and both sessions hold their prefixes. */
  async function owned(journal) {
    const { generation, sourceSessionId, successor, frozen, archives } = journal
    const manifest = await files.readManifest(generation).catch(() => undefined)
    const ids = (list) => list.map(({ sessionId, digest }) => [sessionId, digest])
    ownedOr(manifest?.generation === generation && manifest.previous === sourceSessionId && manifest.current === successor?.sessionId
      && manifest.frozenHead === frozen?.head && isDeepStrictEqual(ids(manifest.archives), ids(archives)))
    // The source: the first recorded bytes of its log file still hash as at the fence (later appends allowed).
    const { bytes, sha256 } = frozen ?? {}
    const log = await logOf(sourceSessionId)
    const prefix = log === undefined || bytes === undefined ? undefined : await durable.digestOf(log, bytes).catch(() => undefined)
    ownedOr(prefix?.bytes === bytes && prefix.sha256 === sha256)
    // The successor: its events 0…stagedHead still have the staged digest (later writes allowed).
    const staged = await store.readCold(successor.sessionId).catch(() => undefined)
    ownedOr(staged !== undefined && eventsDigest(staged.slice(0, successor.stagedHead + 1)) === successor.digest)
  }

  /** Move every participant's references from the source to the successor (I4 first): its createdAt, the physical SeqMap. */
  async function rebind(journal) {
    await owned(journal)
    const { sourceSessionId: from, successor: { sessionId: to }, generation } = journal
    const [{ header }, seqMap, { origin }] = await Promise.all([store.stat(to), files.readSeqMap(generation), lineageOf(from)])
    await durably(FAULT.rebind, () => registry.rebind({ from, to, createdAt: header.createdAt, seqMap: physicalSeqMap(seqMap, origin) }))
  }

  /**
   * Every source lease a generation kept past its fence (§2.8 layer 1), when a job ends; a refused release is logged,
   * never thrown (it must not replace a crash).
   */
  async function releaseAll() {
    for (const { lease } of memo.values()) {
      try { await lease?.release() } catch (error) { logger?.warn(LOG.leaseRelease, error?.name ?? String(error)) }
    }
    // A job's decoded source and plan are not kept past it (a later job rebuilds the plan from disk).
    memo.clear()
  }

  /** Per generation, the source log size last read for a late write: a grown log is read once per new size. */
  const lateRead = new Map()

  /**
   * §2.10 I6 (owner Q12): a write the old source accepted after the switch stays in it (kept and searchable) and is only
   * logged; nothing is re-delivered, rolled back or waited for. A source DSH cannot stat or read (removed by hand) is no finding.
   */
  async function late({ generation, sourceSessionId: source, frozen }) {
    const size = (await store.stat(source).catch(() => undefined))?.sizeBytes
    if (!(size > frozen?.bytes) || lateRead.get(generation) === size) return
    lateRead.set(generation, size)
    if (acceptedWrite(await store.readCold(source).catch(() => []), frozen.head)) logger?.warn(LOG.lateWrite, generation, source)
  }

  return Object.freeze({ actions, late, nextCoverage, releaseAll })
}
