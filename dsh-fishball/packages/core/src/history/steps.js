/**
 * The rotation's actions (ARCHITECTURE.md §2.3, §2.4, §2.7, §2.10): one function per action name of HISTORY.transitions,
 * each doing its step's writes and returning the journal in the next state, the one pointer switch and the flip back.
 * rotation.js runs them in table order; recovery.js settle decides every failure. Add and switch only (§2.10 I1, I2):
 * no action removes, retires or rewrites anything that existed before it.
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
import { codeOf, HistoryError } from './errors.js'
import { admit, deferred } from './fence.js'
import { acceptedWrite } from './recovery.js'
import { Crash } from './writer.js'
import { selectionIn } from '../manager/session.js'

const { state: STATE, logCode: CODE, rotation: ROTATION, log: LOG } = HISTORY
const { fault: FAULT } = ROTATION

/** A Verdict that is not ok becomes the step's failure. */
function required(verdict) {
  if (!verdict.ok) throw new HistoryError(verdict.code, verdict.reason)
}

/** Owner messages and assistant entries of the turns: an archive's message count (manifest). */
const messagesOf = (turns) => turns.reduce((count, { user, assistant }) => count + (user === undefined ? 0 : 1) + assistant.length, 0)

/** The SeqMap that moves references back from the successor to the source (a post-publication rollback). */
const inverted = ({ seqs, turns }, successor) => ({
  seqs: seqs.map(({ successorSeq, source }) => ({ successorSeq: source.seq, source: { sessionId: successor, seq: successorSeq } })),
  turns: turns.map(({ sourceTurn, successorTurn }) => ({ sourceTurn: successorTurn, successorTurn: sourceTurn })),
})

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

  /** A plan over the log as it is now, under a new archive id; undefined when nothing new is eligible. */
  const freshPlan = async (journal) => planOf(journal, await store.readCold(journal.sourceSessionId), newId(HISTORY.archiveIdPrefix))

  /** Journal `plan` (its archive ids before any is staged) and keep it for the later steps. */
  async function adopt(journal, plan) {
    memo.delete(journal.generation)
    memoOf(journal.generation).plan = plan
    // Each archive's intended digest is journaled with its id (review P1-7): the manifest and ownership checks compare it.
    return write(journal, STATE.planned, { frozenHead: plan.frozenHead, plannedDigest: plan.digest, archives: plan.segments.map(({ sessionId, digest }) => ({ sessionId, intent: true, digest })) })
  }

  /** The pointer this generation publishes. */
  const pointerOf = ({ successor, generation }) => ({ sessionId: successor.sessionId, generation, manifest: files.manifestRef(generation) })

  /**
   * §2.10 I2: the one pointer switch, forward and back, a compare-and-swap from `from` (`ready` runs right before it).
   * A failed switch has put `from` back; one whose restore failed too is uncertain and halts the coordinator.
   */
  async function switchPointer(from, to, ready) {
    try {
      await durably(FAULT.pointer, () => manager.publish(to, from, ready))
    } catch (error) {
      throw error?.code === CODE.pointerUnknown ? new Crash(error) : error
    }
  }

  /** The pointer that named the source before this generation published (none of history's fields for generation 0). */
  async function previousPointer(sessionId) {
    const { generation } = await lineageOf(sessionId)
    return generation === undefined ? { sessionId } : { sessionId, generation, manifest: files.manifestRef(generation) }
  }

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
      const messageProjections = projections()
      // One clock read: the header's createdAt and the title's start (owner Q11) are the same instant.
      const createdAt = now()
      const built = successorEvents(frozen, {
        sessionId: id, origin: plan.lineage.origin, policies: manager.policy, model: selectionIn(frozen), projections: messageProjections, createdAt,
      })
      required(await verifyContext(frozen, { id, events: built.events }, messageProjections, operational?.()))
      required(verifyOwners(frozen, { origin: plan.lineage.origin, previous: plan.lineage.previous, turns: plan.turns }, { id, ...built }))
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
     * The commit point. A card, notice or reminder admitted during the fenced span refuses the switch (review-2
     * item 8), and so does any written output that is no longer what was verified: both are re-checked with the
     * compare-and-swap, at the rename.
     */
    async publish(journal) {
      const source = journal.sourceSessionId
      await switchPointer(memoOf(journal.generation).expected ?? await previousPointer(source), pointerOf(journal), async () => {
        await admit(registry, source)
        await unchanged(journal)
      })
      return write(journal, STATE.published)
    },

    /** Reopen the successor as the manager, then move every reference to it (both idempotent: a crash reruns the step). */
    async finish(journal) {
      const live = await manager.reopen()
      if (live?.id !== journal.successor.sessionId) throw new HistoryError(CODE.reopenFailed)
      await move(journal, journal.sourceSessionId, journal.successor.sessionId)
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

  /** What the fence recorded of the source's log file: `frozen`, or the backup of a journal an earlier build wrote. */
  const recorded = ({ frozen, backup }) => (frozen?.sha256 === undefined ? backup : frozen)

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
    const { bytes, sha256 } = recorded(journal) ?? {}
    const log = await logOf(sourceSessionId)
    const prefix = log === undefined || bytes === undefined ? undefined : await durable.digestOf(log, bytes).catch(() => undefined)
    ownedOr(prefix?.bytes === bytes && prefix.sha256 === sha256)
    // The successor: its events 0…stagedHead still have the staged digest (later writes allowed).
    const staged = await store.readCold(successor.sessionId).catch(() => undefined)
    ownedOr(staged !== undefined && eventsDigest(staged.slice(0, successor.stagedHead + 1)) === successor.digest)
  }

  /** Rebind the participants from `from` to `to` (either way round): `to`'s createdAt, the SeqMap inverted going back. */
  async function move(journal, from, to) {
    await owned(journal)
    const source = journal.sourceSessionId
    const [{ header }, seqMap, { origin }] = await Promise.all([store.stat(to), files.readSeqMap(journal.generation), lineageOf(source)])
    const physical = physicalSeqMap(seqMap, origin)
    await durably(FAULT.rebind, () => registry.rebind({ from, to, createdAt: header.createdAt, seqMap: to === source ? inverted(physical, from) : physical }))
  }

  /** Release the source lease a generation kept past its fence (§2.8 layer 1); idempotent. */
  function release(generation) {
    const held = memo.get(generation)
    const lease = held?.lease
    if (held !== undefined) held.lease = undefined
    return lease?.release()
  }

  /** Every kept lease, when a job ends; a refused release is logged, never thrown (it must not replace a crash). */
  async function releaseAll() {
    for (const generation of memo.keys()) {
      try { await release(generation) } catch (error) { logger?.warn(LOG.leaseRelease, error?.name ?? String(error)) }
    }
    // A job's decoded source and plan are not kept past it (a later job rebuilds the plan from disk).
    memo.clear()
  }

  /** The pointer names the source after publication (the flip's switch, or moved by something else): references follow. */
  async function back(journal, failure) {
    await move(journal, journal.successor.sessionId, journal.sourceSessionId)
    return write(journal, STATE.rolledBack, { failure })
  }

  /**
   * The flip back (§2.10): under the fence over the successor, only while it accepted no write after its staged head and
   * the generation owns both sessions (I4), the source's lease goes and the previous pointer is switched in; then, outside
   * the quiesce (a participant's queue may wait on an activation it holds), the references follow (`back`).
   * @param {Function} quiesce the manager port's quiesce; start-up recovery passes one that quiesces nothing
   */
  async function flip(journal, failure, quiesce) {
    const { sourceSessionId: source, successor: { sessionId: successor, stagedHead } } = journal
    try {
      await quiesce(() => fence.hold(successor, stagedHead, async ({ events }) => {
        if (acceptedWrite(events, stagedHead)) throw new HistoryError(CODE.lateWrite)
        await owned(journal)
        await release(journal.generation)
        await switchPointer(pointerOf(journal), await previousPointer(source))
      }))
    } catch (error) {
      if (error instanceof Crash) throw error
      // Another pointer than ours at the switch back (I2): never overwritten; the coordinator stops at published.
      if (error?.reason === ROTATION.moved) throw new Crash(error)
      // Published, the pointer still on the successor: never paused with the references split; the next job's finish
      // rebinds forward by the disk pointer until every participant follows it.
      if (journal.state === STATE.published) return journal
      // Done (a late write): a refused fence makes the job wait (settle's WAIT), so no new generation hides the write.
      if (error?.code === CODE.deferred) throw error
      logger?.warn(LOG.paused, journal.generation, error?.code ?? CODE.stepFailed)
      return write(journal, STATE.paused, { failure: failure ?? { code: codeOf(error), at: journal.state } })
    } finally {
      await release(journal.generation)
      memo.delete(journal.generation)
    }
    return back(journal, failure)
  }

  /**
   * §2.10 I6: a write the old source accepted after the switch flips back or pauses. A source larger by DSH's stat than at
   * the fence (or of unknown size) is read; removed by hand (no stat) is no write; any query error waits, never "no growth".
   */
  async function late(journal, quiesce) {
    const { sourceSessionId: source, frozen } = journal
    let written
    try {
      const stored = await store.stat(source)
      written = stored !== undefined && !(stored.sizeBytes <= recorded(journal)?.bytes) && acceptedWrite(await store.readCold(source), frozen.head)
    } catch (error) {
      throw deferred(error?.code, error)
    }
    return written ? flip(journal, { code: CODE.lateWrite, at: journal.state }, quiesce) : journal
  }

  return Object.freeze({ actions, flip, back, late, nextCoverage, releaseAll })
}
