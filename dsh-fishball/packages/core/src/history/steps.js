/**
 * The rotation's actions (ARCHITECTURE.md §2.3, §2.4, §2.7, §2.10): one function per action name of HISTORY.transitions,
 * each doing its step's writes and returning the journal in the next state, the one pointer switch and the flip back.
 * rotation.js runs them in table order; recovery.js settle decides every failure. Add and switch only (§2.10 I1, I2):
 * no action removes, retires or rewrites anything that existed before it.
 *
 * Identity across generations: a manager log produced by generation p is described by p's manifest
 * (its coverage) and seqmap (its SeqMap); lineageOf finds them. Generation 0 has neither.
 */
import path from 'node:path'
import { isDeepStrictEqual } from 'node:util'
import { isDeepStrictEqual } from 'node:util'
import { isDeepStrictEqual } from 'node:util'
import { stat } from 'node:fs/promises'
import { coverage } from './coverage.js'
import { project } from './projection.js'
import { verifyArchive, verifyContext, verifyOwners } from './verify.js'
import { verifyArchive, verifyContext, verifyOwners } from './verify.js'
import { verifyArchive, verifyContext, verifyOwners } from './verify.js'
import { eventsDigest } from './session-store.js'
import { HISTORY } from './constants.js'
import { codeOf, HistoryError } from './errors.js'
import { deferred } from './fence.js'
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
  const { files, durable, store, manager, registry, fence, query, projections, newId, now, writer, logger } = deps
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
   * §2.10 I2: the one pointer switch, forward and back, a compare-and-swap from `from` (`ready` runs right before it).
   * A failed switch has put `from` back; one whose restore failed too is uncertain and halts the coordinator.
   * §2.10 I2: the one pointer switch, forward and back, a compare-and-swap from `from` (`ready` runs right before it).
   * A failed switch has put `from` back; one whose restore failed too is uncertain and halts the coordinator.
   * §2.10 I2: the one pointer switch, forward and back, a compare-and-swap from `from` (`ready` runs right before it).
   * A failed switch has put `from` back; one whose restore failed too is uncertain and halts the coordinator.
  const actions = {
      await durably(FAULT.pointer, () => manager.publish(to, from, ready))

      await durably(FAULT.pointer, () => manager.publish(to, from, ready))
      const plan = await currentPlan(journal)
      throw error?.code === CODE.pointerUnknown ? new Crash(error) : error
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
      const blockers = await registry.blockers(journal.sourceSessionId)
      if (blockers.length > 0) throw deferred(blockers.join(ROTATION.defer.blockersSeparator))
      const outcome = await manager.quiesce(() => fence.hold(journal.sourceSessionId, journal.frozenHead, async ({ events, keep }) => {
        const fresh = coverage(events, plan.lineage.previous, plan.lineage.origin)
        if (fresh?.boundary.compactionId !== plan.boundary.compactionId) return STALE
        memoOf(journal.generation).frozen = events
        const ended = await inside(await write(journal, STATE.fenced, { frozen: { head: events.at(-1).seq, digest: eventsDigest(events) } }))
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
      required(verifyOwners(frozen, { origin: plan.lineage.origin, previous: plan.lineage.previous, turns: plan.turns }, built))
      required(verifyOwners(frozen, { origin: plan.lineage.origin, previous: plan.lineage.previous, turns: plan.turns }, built))
      // Record before create (§2.1), with what it will hold (review P1-7): the ownership checks compare it.
      const intent = { sessionId: id, stagedHead: built.events.at(-1).seq, digest: eventsDigest(built.events) }
      journal = await write(journal, STATE.backedUp, { successor: intent })
      const { cwd, agentPreset } = plan.source
      await durably(FAULT.stage + id, () => store.stage({ id, cwd, createdAt, ...(agentPreset === undefined ? {} : { agentPreset }) }, built.events))
      required(verifyOwners(frozen, { origin: plan.lineage.origin, previous: plan.lineage.previous, turns: plan.turns }, built))
      await durably(FAULT.seqMap, () => files.writeSeqMap(journal.generation, built.seqMap))
      await durably(FAULT.manifest, () => files.writeManifest({
        generation: journal.generation, previous: journal.sourceSessionId, current: id, frozenHead: frozen.at(-1).seq,
        archives: journal.archives.map(({ sessionId, digest }) => ({ sessionId, digest, messages: messagesOf(plan.turns) })),
        seqMap: HISTORY.files.seqMap, coverage: plan.coverageAfter, createdAt: now(),
      required(verifyOwners(frozen, { origin: plan.lineage.origin, previous: plan.lineage.previous, turns: plan.turns }, built))
      }))
      return write(journal, STATE.successorStaged)
    },

    /**
      required(verifyOwners(frozen, { origin: plan.lineage.origin, previous: plan.lineage.previous, turns: plan.turns }, built))
     * The commit point. A card, notice or reminder admitted during the fenced span refuses the switch (review-2
     * item 8): the blockers are re-checked with the compare-and-swap, at the rename.
     */
    async publish(journal) {
      const source = journal.sourceSessionId
      await switchPointer(await previousPointer(source), pointerOf(journal), async () => {
        const blockers = await registry.blockers(source)
        if (blockers.length > 0) throw deferred(blockers.join(ROTATION.defer.blockersSeparator))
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

  /**
   * Rebind the participants from `from` to `to` (the generation's source and successor, either way round): the
   * `to` session's createdAt and the physical SeqMap, inverted when going back to the source.
   */
  async function move(journal, from, to) {
  /** Halt with every copy kept (a crash: start-up recovery then fails closed) unless `holds`. */
  const ownedOr = (holds) => { if (!holds) throw new Crash(new HistoryError(CODE.corrupt, ROTATION.ownership)) }

  /** The stored session's prefix 0…head has the journaled digest (later writes allowed). */
  async function holds(sessionId, { head, digest } = {}) {
  /** Halt with every copy kept (a crash: start-up recovery then fails closed) unless `holds`. */
  const ownedOr = (holds) => { if (!holds) throw new Crash(new HistoryError(CODE.corrupt, ROTATION.ownership)) }

  /** The stored session's prefix 0…head has the journaled digest (later writes allowed). */
  async function holds(sessionId, { head, digest } = {}) {
  /** Halt with every copy kept (a crash: start-up recovery then fails closed) unless `holds`. */
  const ownedOr = (holds) => { if (!holds) throw new Crash(new HistoryError(CODE.corrupt, ROTATION.ownership)) }

  /** The stored session's prefix 0…head has the journaled digest (later writes allowed). */
  async function holds(sessionId, { head, digest } = {}) {
    const events = await store.readCold(sessionId).catch(() => undefined)
    ownedOr(events !== undefined && digest !== undefined && eventsDigest(events.slice(0, head + 1)) === digest)
  }

  /**
   * §2.10 I4: before any reference moves, the manifest agrees with the journal field by field and both sessions hold
   * their journaled prefixes, so one damaged field can never make a rebind name an unrelated session.
   */
  async function owned(journal) {
    const { generation, sourceSessionId, successor, frozen, archives } = journal
    const manifest = await files.readManifest(generation).catch(() => undefined)
    const ids = (list) => list.map(({ sessionId, digest }) => [sessionId, digest])
    ownedOr(manifest?.generation === generation && manifest.previous === sourceSessionId && manifest.current === successor?.sessionId
      && manifest.frozenHead === frozen?.head && isDeepStrictEqual(ids(manifest.archives), ids(archives)))
    await holds(sourceSessionId, frozen)
    await holds(successor.sessionId, { head: successor.stagedHead, digest: successor.digest })
  }

    const events = await store.readCold(sessionId).catch(() => undefined)
    ownedOr(events !== undefined && digest !== undefined && eventsDigest(events.slice(0, head + 1)) === digest)
  }

  /**
    await owned(journal)
   * §2.10 I4: before any reference moves, the manifest agrees with the journal field by field and both sessions hold
   * their journaled prefixes, so one damaged field can never make a rebind name an unrelated session.
   */
  async function owned(journal) {
    const { generation, sourceSessionId, successor, frozen, archives } = journal
    const manifest = await files.readManifest(generation).catch(() => undefined)
  /** Release the source lease a generation kept past its fence (§2.8 layer 1); idempotent. */
  function release(generation) {
      && manifest.frozenHead === frozen?.head && isDeepStrictEqual(ids(manifest.archives), ids(archives)))
    await holds(sourceSessionId, frozen)
    await holds(successor.sessionId, { head: successor.stagedHead, digest: successor.digest })
    return lease?.release()

    const events = await store.readCold(sessionId).catch(() => undefined)
  /**
   * Every kept lease, when a job ends (done, a halt, a pause, a crash, close). A refused release is logged, never
   * thrown: it must not replace a crash or keep the other leases.
   * their journaled prefixes, so one damaged field can never make a rebind name an unrelated session.
   */
  async function owned(journal) {
    const { generation, sourceSessionId, successor, frozen, archives } = journal
    const manifest = await files.readManifest(generation).catch(() => undefined)
  /** Release the source lease a generation kept past its fence (§2.8 layer 1); idempotent. */
  function release(generation) {
      && manifest.frozenHead === frozen?.head && isDeepStrictEqual(ids(manifest.archives), ids(archives)))
    await holds(sourceSessionId, frozen)
    await holds(successor.sessionId, { head: successor.stagedHead, digest: successor.digest })
    return lease?.release()

    const source = journal.sourceSessionId
  }
   * Every kept lease, when a job ends (done, a halt, a pause, a crash, close). A refused release is logged, never
   * thrown: it must not replace a crash or keep the other leases.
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
      if (error instanceof Crash) throw error
      // Another pointer than ours at the switch back (I2): never overwritten; the coordinator stops at published.
      if (error?.reason === ROTATION.moved) throw new Crash(error)
    for (const generation of memo.keys()) {
      if (error?.code === CODE.deferred) return journal
    }
  }

  /**
   * The pointer named the source after publication (the flip's switch happened, or something else moved it): the
   * references follow it back (§2.10 settle table), and the generation ends rolled-back.
   */
  async function back(journal, failure) {
    await move(journal, journal.successor.sessionId, journal.sourceSessionId)
  /**
   * §2.10 I6: a write the old source accepted after the switch. The source log larger than at the backup is read; an
   * accepted write after its frozen head flips the pointer back (the successor unwritten) or pauses. A source the owner
   * removed by hand is not an error.
   */
  async function late(journal, quiesce) {
    const location = (await store.stat(journal.sourceSessionId))?.location
    const size = location === undefined ? undefined : (await stat(location.path).catch(() => undefined))?.size
    if (!(size > journal.backup.bytes) || !acceptedWrite(await store.readCold(journal.sourceSessionId), journal.frozen.head)) return journal
    return flip(journal, { code: CODE.lateWrite, at: journal.state }, quiesce)
  }

  return Object.freeze({ actions, flip, back, late, nextCoverage, releaseAll })
  }

  /**
   * The flip back after publication (§2.10): under the fence over the successor, only while it accepted no write after its
      if (error instanceof Crash) throw error
      // Another pointer than ours at the switch back (I2): never overwritten; the coordinator stops at published.
      if (error?.reason === ROTATION.moved) throw new Crash(error)
   * staged head, the references move back, the source's kept lease goes (it resumes as the manager) and the previous
      if (error?.code === CODE.deferred) return journal
   * @param {Function} quiesce the manager port's quiesce; start-up recovery passes one that quiesces nothing
   */
  async function flip(journal, failure, quiesce) {
    const { sourceSessionId: source, successor: { sessionId: successor, stagedHead } } = journal
    try {
      await quiesce(() => fence.hold(successor, stagedHead, async ({ events }) => {
        if (acceptedWrite(events, stagedHead)) throw new HistoryError(CODE.lateWrite)
        await move(journal, successor, source)
        await release(journal.generation)
        await switchPointer(pointerOf(journal), await previousPointer(source))
      }))
      if (error instanceof Crash) throw error
      // Another pointer than ours at the switch back (I2): never overwritten; the coordinator stops at published.
      if (error?.reason === ROTATION.moved) throw new Crash(error)
    } catch (error) {
      // A refused fence is retried by the next job (meanwhile finish is retried forward, equally safe).
      if (error instanceof Crash || error?.code === CODE.deferred) throw error
      if (error instanceof Crash) throw error
      // Another pointer than ours at the switch back (I2): never overwritten; the coordinator stops at published.
      if (error?.reason === ROTATION.moved) throw new Crash(error)
      logger?.warn(LOG.paused, journal.generation, error?.code ?? CODE.stepFailed)
      return write(journal, STATE.paused, { failure: failure ?? { code: codeOf(error), at: journal.state } })
    } finally {
      await release(journal.generation)
      memo.delete(journal.generation)
    }
    return write(journal, STATE.rolledBack, { failure })
  }

  return Object.freeze({ actions, flip, back, nextCoverage, releaseAll })
}
