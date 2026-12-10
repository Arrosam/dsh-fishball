/**
 * Startup recovery (ARCHITECTURE.md §2.5, §2.7 recovery table, §2.8; block B6, T9). session.start() awaits it
 * before reading the manager record, whether trim is enabled or not, so no manager is activated over a
 * half-finished rotation; every job of the coordinator runs it first too, so a continuation is always
 * checked against the pointer on disk, never a cached one. It only touches files and stored sessions,
 * except the post-publication roll back it replays through the coordinator's `replay`.
 *
 * Principle (T9 review): when the pointer, the journal or an object's ownership is uncertain, every copy
 * is kept and recovery stops. Nothing is deleted on an id alone: a session goes only when its stored log
 * is the one the journal says this generation staged (its journaled digest), under the lease of the delete.
 */
import { HISTORY } from './constants.js'
import { HistoryError } from './errors.js'
import { createWriter } from './writer.js'
import { eventsDigest } from './session-store.js'

const { state: STATE, recovery: GROUP, logCode: CODE, rotation: { fault: FAULT }, event: EVENT } = HISTORY

/**
 * Whether a log accepted a write after `head` (§2.6, §2.8): any event but the session/end-seed a resume of
 * a staged log appends. Events are contiguous from seq 0, so seq is the index.
 */
export const acceptedWrite = (events, head) => events.slice(head + 1).some(({ type }) => type !== EVENT.endSeed)

/** Which session of the journal the pointer names: 'source', 'successor', or undefined (neither, unreadable). */
export const SIDE = Object.freeze({ source: 'source', successor: 'successor' })
export async function pointerSide(files, journal) {
  const pointer = await files.readPointer().catch(() => undefined)
  if (pointer?.sessionId === journal.sourceSessionId) return SIDE.source
  return pointer?.sessionId !== undefined && pointer.sessionId === journal.successor?.sessionId ? SIDE.successor : undefined
}

/**
 * Remove one rotation-owned session (§2.6, review P1-7). Ours: the journal says this generation staged it
 * (`staged`: SessionStore.stage refuses an id that holds another log, so a staged id is one we created), or
 * its stored log is the journaled one (`digest` of the stored prefix up to `stagedHead`, the whole log
 * without it). A successor also must have accepted no write after its staged head. Checked under the
 * delete's own lease; anything else is kept and logged. `held`: a lease of that session the caller holds.
 */
export async function removeOwned({ store, writer, logger }, { sessionId, digest, stagedHead, staged }, held) {
  const owned = async () => {
    const stored = await store.readCold(sessionId).catch(() => undefined)
    const prefix = stagedHead === undefined ? stored : stored?.slice(0, stagedHead + 1)
    const ours = staged === true || (digest !== undefined && prefix !== undefined && eventsDigest(prefix) === digest)
    if (!ours || (stagedHead !== undefined && stored !== undefined && acceptedWrite(stored, stagedHead))) throw new HistoryError(CODE.notOwned)
  }
  try {
    await writer.durably(FAULT.remove + sessionId, () => store.remove(sessionId, owned, held))
  } catch (error) {
    if (error?.code !== CODE.notOwned) throw error
    logger?.warn(HISTORY.log.kept, sessionId, CODE.notOwned)
  }
}

/** Whether the source's stored log still has the journaled backup's digest (no backup: nothing to compare). */
export async function sourceIntact({ store, durable }, journal) {
  if (journal.backup === undefined) return true
  const location = (await store.stat(journal.sourceSessionId))?.location
  return location !== undefined && (await durable.digestOf(location.path)).sha256 === journal.backup.sha256
}

/**
 * Remove every object the generation owns and end it rolled-back (§2.6): the staged successor and
 * archives (removeOwned), and the backup only when the old log still has its digest (else it is kept and the
 * failure is history-corrupt). `intact`: that digest verdict when the caller took it before the source could
 * change (a post-publication roll back). Participants, cards and reminders are never touched here.
 * Every removal is idempotent, so a crash here is recovered by running it again.
 */
export async function rollBack(deps, journal, failure, intact) {
  const { files, writer } = deps
  for (const owned of [journal.successor, ...journal.archives]) if (owned !== undefined) await removeOwned(deps, owned)
  let code = failure?.code
  // A backup copied before its journal write (a crash in between) is unnamed but lies in this
  // generation's own folder: the source it copies is intact under the fence, so it goes.
  if (journal.backup === undefined || (intact ?? await sourceIntact(deps, journal))) {
    await writer.durably(FAULT.backupRemoved, () => files.removeBackup(journal.generation))
  } else code = CODE.corrupt
  return writer.journal(journal, STATE.rolledBack, code === undefined ? {} : { failure: { code, at: failure?.at ?? journal.state } })
}

/** The journal of a retry from planned (§2.5): archives that were not verified are removed (if owned) and lose their flags. */
async function replanArchives(deps, journal) {
  const archives = []
  for (const archive of journal.archives) {
    if (!archive.verified) await removeOwned(deps, archive)
    archives.push(archive.verified ? archive : { sessionId: archive.sessionId, intent: true, ...(archive.digest === undefined ? {} : { digest: archive.digest }) })
  }
  return deps.writer.journal(journal, STATE.planned, { archives })
}

/** Recovery's action per (state, pointer side). */
const ACTION = Object.freeze({ keep: 'keep', replan: 'replan', rollBack: 'roll-back', publish: 'publish', interrupted: 'interrupted', replay: 'replay' })

const failClosed = (journal, pointerId, logger) => {
  logger?.warn(HISTORY.log.pointerUnknown, journal.generation, pointerId ?? null)
  throw new HistoryError(CODE.pointerUnknown)
}

/** A state recovery cannot settle on its own: both sessions are kept and the manager is not started. */
const rollbackInterrupted = (journal, pointerId, files, logger) => {
  const { generation, state, sourceSessionId, successor } = journal
  logger?.warn(HISTORY.log.rollbackInterrupted, generation, state, pointerId ?? null, sourceSessionId, successor?.sessionId ?? null, files.paths(generation).journal)
  throw new HistoryError(CODE.rollbackInterrupted)
}

/** What recovery does per (pointer side, state). A missing entry fails closed (§2.5 "any other pairing"). */
const RULES = Object.freeze({
  [SIDE.source]: Object.freeze({
    [STATE.pending]: ACTION.keep, [STATE.archiveVerified]: ACTION.keep,
    [STATE.planned]: ACTION.replan, [STATE.archived]: ACTION.replan,
    ...Object.fromEntries(GROUP.rollBack.map((state) => [state, ACTION.rollBack])),
    // The pointer rename was lost (impossible after a directory fsync): the successor never ran.
    [STATE.published]: ACTION.rollBack,
    // Past published with the pointer on the source but no roll back intent: nothing writes this (§2.8).
    ...Object.fromEntries(GROUP.forward.filter((state) => state !== STATE.published).map((state) => [state, ACTION.interrupted])),
  }),
  [SIDE.successor]: Object.freeze({
    // The rename was durable before its journal write: the commit point passed.
    [STATE.successorStaged]: ACTION.publish,
    ...Object.fromEntries(GROUP.forward.map((state) => [state, ACTION.keep])),
  }),
})

/**
 * @param {{files: object, store: import('./types.js').SessionStore, durable: object, faults?: Function, logger?: object,
 *   replay?: (journal: object) => Promise<object>}} deps  `replay` finishes a post-publication roll back whose
 *   intent (the journal's `failure` past published) is durable, on either side of its pointer write (§2.8)
 * @returns {Promise<import('./types.js').Journal|undefined>} the latest journal after recovery
 * @throws {HistoryError} history-corrupt for an unreadable journal, history-pointer-unknown when the
 *   pointer names neither session of an unfinished generation, history-rollback-interrupted for a state it
 *   cannot settle (the manager must not be activated in any of these)
 */
export async function recover(deps) {
  const { files, logger } = deps
  const writer = createWriter(deps)
  const journal = await files.latestJournal()
  // No generation, or a terminal one (cleaned, rolled-back, paused: reconciliation is never automatic).
  if (journal === undefined || !Object.hasOwn(HISTORY.transitions, journal.state)) return journal
  const side = await pointerSide(files, journal)
  const pointerId = (await files.readPointer().catch(() => undefined))?.sessionId
  const intent = journal.failure !== undefined && GROUP.forward.includes(journal.state)
  const rule = side === undefined ? undefined : intent ? ACTION.replay : RULES[side][journal.state]
  if (rule === undefined) failClosed(journal, pointerId, logger)
  if (rule === ACTION.interrupted || (rule === ACTION.replay && deps.replay === undefined)) rollbackInterrupted(journal, pointerId, files, logger)
  if (rule === ACTION.keep) return journal
  logger?.info?.(HISTORY.log.recovered, journal.generation, journal.state, rule)
  if (rule === ACTION.replay) return deps.replay(journal)
  if (rule === ACTION.replan) return replanArchives({ ...deps, writer }, journal)
  if (rule === ACTION.publish) return writer.journal(journal, STATE.published)
  return rollBack({ ...deps, writer }, journal)
}
