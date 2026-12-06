/**
 * The rotation's actions (ARCHITECTURE.md §2.3, §2.4, §2.7; block B6): one function per action name of
 * HISTORY.transitions, each doing its step's writes and returning the journal in the next state, plus
 * the two undo paths of §2.6. rotation.js runs them in table order and owns the failure policy, so a
 * resumed generation runs exactly this code too.
 *
 * Identity across generations: a manager log produced by generation p is described by p's manifest
 * (its coverage) and seqmap (its SeqMap); lineageOf finds them. Generation 0 has neither.
 */
import path from 'node:path'
import { stat } from 'node:fs/promises'
import { coverage } from './coverage.js'
import { project } from './projection.js'
import { archiveEvents } from './archive-events.js'
import { physicalSeqMap, successorEvents } from './successor-events.js'
import { verifyArchive, verifyContext } from './verify.js'
import { eventsDigest } from './session-store.js'
import { HISTORY } from './constants.js'
import { HistoryError } from './errors.js'
import { deferred } from './fence.js'
import { acceptedWrite, pointerSide, removeOwned, rollBack, SIDE, sourceIntact } from './recovery.js'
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
  const { files, durable, store, manager, registry, fence, query, projections, newId, now, writer, logger } = deps
  const { durably, journal: write } = writer
  /** recovery.js's ownership-checked removals and roll back run with these. */
  const owner = { files, store, durable, writer, logger }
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
    // Each archive's intended digest is journaled with its id (review P1-7): only a stored log with that digest is ours to remove.
    return write(journal, STATE.planned, { frozenHead: plan.frozenHead, plannedDigest: plan.digest, archives: plan.segments.map(({ sessionId, digest }) => ({ sessionId, intent: true, digest })) })
  }

  /**
   * A stale plan's replacement (§2.7): the old archives are first journaled unverified, so a crash while
   * they are removed is recovered by recovery's own replan, then the new plan is adopted.
   */
  async function replan(journal) {
    const plan = await freshPlan(journal)
    // A compaction still in progress: the verified archives stay valid until it ends.
    if (plan === undefined) throw deferred(ROTATION.stale)
    const cleared = await write(journal, STATE.planned, { archives: journal.archives.map(({ sessionId, digest }) => ({ sessionId, intent: true, digest })) })
    for (const archive of cleared.archives) await removeOwned(owner, archive)
    return adopt(cleared, plan)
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
     * journal written `fenced`. A plan the frozen log no longer matches is planned again (§2.7).
     */
    async fence(journal, inside) {
      const plan = await currentPlan(journal)
      await manager.live()?.whenIdle()
      const blockers = await registry.blockers(journal.sourceSessionId)
      if (blockers.length > 0) throw deferred(blockers.join(ROTATION.defer.blockersSeparator))
      const outcome = await manager.quiesce(() => fence.hold(journal.sourceSessionId, journal.frozenHead, async ({ events, keep }) => {
        const fresh = coverage(events, plan.lineage.previous, plan.lineage.origin)
        if (fresh?.boundary.compactionId !== plan.boundary.compactionId) return STALE
        memoOf(journal.generation).frozen = events
        const ended = await inside(await write(journal, STATE.fenced))
        // §2.8 layer 1: the published source stays leased until cleanup, so no stale tab or delivery by
        // the old id can resume it and store a message that cleanup would delete.
        if (ended.state === STATE.published) memoOf(journal.generation).lease = keep()
        return ended
      }))
      return outcome === STALE ? replan(journal) : outcome
    },

    async backUp(journal) {
      const { location } = await store.stat(journal.sourceSessionId)
      const { size } = await stat(location.path)
      await durable.ensureSpace(files.paths(journal.generation).folder, size * ROTATION.spaceCopies)
      const target = files.backupPath(journal.generation, path.basename(location.path))
      const { bytes, sha256 } = await durably(FAULT.backup, () => durable.copyWithDigest(location.path, target))
      return write(journal, STATE.backedUp, { backup: { path: target, bytes, sha256 } })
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
      required(await verifyContext(frozen, { id, events: built.events }, messageProjections))
      // Record before create (§2.1), with what it will hold (review P1-7): a roll back removes this id only
      // while its stored log is this one.
      const intent = { sessionId: id, stagedHead: built.events.at(-1).seq, digest: eventsDigest(built.events) }
      journal = await write(journal, STATE.backedUp, { successor: intent })
      const { cwd, agentPreset } = plan.source
      await durably(FAULT.stage + id, () => store.stage({ id, cwd, createdAt, ...(agentPreset === undefined ? {} : { agentPreset }) }, built.events))
      await durably(FAULT.seqMap, () => files.writeSeqMap(journal.generation, built.seqMap))
      await durably(FAULT.manifest, () => files.writeManifest({
        generation: journal.generation, previous: journal.sourceSessionId, current: id, frozenHead: frozen.at(-1).seq,
        archives: journal.archives.map(({ sessionId, digest }) => ({ sessionId, digest, messages: messagesOf(plan.turns) })),
        seqMap: HISTORY.files.seqMap, coverage: plan.coverageAfter, createdAt: now(),
      }))
      return write(journal, STATE.successorStaged)
    },

    /** The commit point. The pointer on disk, not the manager's cached one, must still name the source (review P1-1). */
    async publish(journal) {
      const next = { sessionId: journal.successor.sessionId, generation: journal.generation, manifest: files.manifestRef(journal.generation) }
      // Checked right before the rename (inside the write), so another writer's pointer is never overwritten.
      await durably(FAULT.pointer, async () => {
        if (await pointerSide(files, journal) !== SIDE.source) throw new HistoryError(CODE.publishFailed, ROTATION.moved)
        await manager.publish(next)
      })
      return write(journal, STATE.published)
    },

    async reopen(journal) {
      const live = await manager.reopen()
      if (live?.id !== journal.successor.sessionId) throw new HistoryError(CODE.reopenFailed)
      return write(journal, STATE.reopened)
    },

    async rebind(journal) {
      const { sourceSessionId: from, successor: { sessionId: to } } = journal
      const [{ header }, seqMap, { origin }] = await Promise.all([store.stat(to), files.readSeqMap(journal.generation), lineageOf(from)])
      await durably(FAULT.rebind, () => registry.rebind({ from, to, createdAt: header.createdAt, seqMap: physicalSeqMap(seqMap, origin) }))
      return write(journal, STATE.rebound)
    },

    async retire(journal) {
      await durably(FAULT.retire, () => store.retire(journal.sourceSessionId))
      return write(journal, STATE.retired)
    },

    markComplete: (journal) => write(journal, STATE.complete),

    /**
     * The old log goes only after a verified cold read of the successor (§2.6), and only while it holds no
     * write after the frozen head, checked under remove's own lease (§2.8 layer 3).
     */
    async cleanUp(journal) {
      const { sessionId, stagedHead, digest } = journal.successor
      // The last full copy goes only while the stored successor and every archive are the journaled ones,
      // read from persistence, not a live session's memory (review P1-3); archives may have changed during a deferral.
      const stored = await store.readCold(sessionId)
      if (eventsDigest(stored.slice(0, stagedHead + 1)) !== digest) throw new HistoryError(CODE.corrupt)
      for (const archive of journal.archives) {
        const archived = await store.readCold(archive.sessionId).catch(() => undefined)
        if (archived === undefined || eventsDigest(archived) !== archive.digest) throw new HistoryError(CODE.corrupt)
      }
      // The manifest's frozenHead is H, the head the successor was built from; the journal's is the plan's
      // H0 <= H, and the writes between them are carried, not late.
      const frozenHead = (await files.readManifest(journal.generation))?.frozenHead
      if (!Number.isSafeInteger(frozenHead)) throw new HistoryError(CODE.corrupt)
      const unwritten = async () => {
        if (acceptedWrite(await store.readCold(journal.sourceSessionId), frozenHead)) throw new HistoryError(CODE.lateWrite)
      }
      // The kept lease goes into remove itself, so no resume of the old id fits between the guard and the delete.
      const kept = take(journal.generation)
      try {
        await durably(FAULT.remove + journal.sourceSessionId, () => store.remove(journal.sourceSessionId, unwritten, kept))
      } finally {
        await kept?.release()
      }
      await durably(FAULT.backupRemoved, () => files.removeBackup(journal.generation))
      memo.delete(journal.generation)
      return write(journal, STATE.cleaned)
    },
  }

  /** The source lease a generation kept past its fence (§2.8 layer 1), now the caller's to release. */
  function take(generation) {
    const held = memo.get(generation)
    const lease = held?.lease
    if (held !== undefined) held.lease = undefined
    return lease
  }

  /** Release a generation's kept lease; idempotent. */
  const release = (generation) => take(generation)?.release()

  /**
   * Every kept lease (a job that ends without cleanup: a halt, a pause, a crash, close). A refused release
   * is logged, never thrown: it must not replace a crash or keep the other leases.
   */
  async function releaseAll() {
    for (const generation of memo.keys()) {
      try { await release(generation) } catch (error) { logger?.warn(LOG.leaseRelease, error?.name ?? String(error)) }
    }
  }

  /** §2.6 before publication: the owned objects go. */
  function undo(journal, failure) {
    memo.delete(journal.generation)
    return rollBack(owner, journal, failure)
  }

  /**
   * §2.6 after publication, also replayed by recovery (review P1-5). The roll back intent (the journal's
   * `failure`) is durable before any compensation, so a restart on either side of the pointer write finishes
   * the same idempotent, rotation-owned reversals. Under the fence over the successor: back to the source only
   * while the successor has accepted no write and the source still has the backup's bytes; then the
   * references move back, the source is restored, its lease goes, the previous pointer is published and the
   * generation's objects go (rollBack). Otherwise, and on any non-crash failure, the generation pauses with both
   * logs kept, so nothing drives it forward over references that may already have moved back.
   * @param {Function} [quiesce] the manager port's quiesce; recovery's replay passes one that quiesces nothing
   */
  async function undoPublished(journal, failure, quiesce = (fn) => manager.quiesce(fn)) {
    const { sourceSessionId: source, successor: { sessionId: successor, stagedHead } } = journal
    if (journal.failure === undefined) journal = await write(journal, journal.state, { failure })
    try {
      const intact = await sourceIntact(owner, journal)
      const [previous, seqMap, { origin }, { header }] = await Promise.all([
        previousPointer(source), files.readSeqMap(journal.generation), lineageOf(source), store.stat(source),
      ])
      const back = await quiesce(() => fence.hold(successor, stagedHead, async ({ events }) => {
        if (acceptedWrite(events, stagedHead) || !intact) return false
        if (journal.state !== STATE.published) {
          const moved = inverted(physicalSeqMap(seqMap, origin), successor)
          await durably(FAULT.rebind, () => registry.rebind({ from: successor, to: source, createdAt: header.createdAt, seqMap: moved }))
        }
        if ([STATE.rebound, STATE.retired].includes(journal.state)) await durably(FAULT.retire, () => store.restore(source))
        // The source resumes as the manager once this pointer is published: its kept lease goes now.
        await release(journal.generation)
        await durably(FAULT.pointer, () => manager.publish(previous))
        return true
      }))
      if (!back) return await write(journal, STATE.paused, { failure: journal.failure })
      memo.delete(journal.generation)
      // The source's bytes were checked before the pointer moved back; it may change once it resumes.
      return await rollBack(owner, journal, journal.failure, intact)
    } catch (error) {
      if (error instanceof Crash) throw error
      if (error?.code !== CODE.deferred) logger?.warn(LOG.failed, journal.generation, journal.state, error?.code ?? CODE.stepFailed)
      return write(journal, STATE.paused, { failure: journal.failure })
    } finally {
      await release(journal.generation)
    }
  }

  return Object.freeze({ actions, undo, undoPublished, nextCoverage, releaseAll })
}