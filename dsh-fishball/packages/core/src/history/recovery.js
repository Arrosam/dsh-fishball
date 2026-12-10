/**
 * Startup recovery (ARCHITECTURE.md §2.5, §2.7 recovery table; block B6). session.start() awaits it
 * before reading the manager record, whether trim is enabled or not, so no manager is activated over
 * a half-finished rotation. It only touches files and stored sessions: steps that need the live
 * manager (reopen, rebind, retire, cleanup) are left to the coordinator's resume() at app ready.
 *
 * rollBack() is also the coordinator's "roll-back" failure policy (§2.6): one implementation of
 * "remove what this generation owns".
 */
import { HISTORY } from './constants.js'
import { HistoryError } from './errors.js'
import { createWriter } from './writer.js'

const { state: STATE, recovery: GROUP, logCode: CODE, rotation: { fault: FAULT } } = HISTORY

/**
 * Remove every object the generation owns and end it rolled-back (§2.6): the staged successor and
 * archives, and the backup only when the old log still has its digest (else it is kept and the failure
 * is history-corrupt). Participants, cards and reminders are never touched: before publication they
 * still name the source. Every removal is idempotent, so a crash here is recovered by running it again.
 * @param {{files: object, store: import('./types.js').SessionStore, durable: object, writer: ReturnType<typeof createWriter>}} deps
 * @param {import('./types.js').Journal} journal
 * @param {{code: string, at: string}} [failure]
 */
export async function rollBack({ files, store, durable, writer }, journal, failure) {
  const owned = [journal.successor?.sessionId, ...journal.archives.map(({ sessionId }) => sessionId)].filter((id) => id !== undefined)
  for (const id of owned) await writer.durably(FAULT.remove + id, () => store.remove(id))
  let code = failure?.code
  // A backup copied before its journal write (a crash in between) is unnamed but lies in this
  // generation's own folder: the source it copies is intact under the fence, so it goes.
  if (journal.backup === undefined) await writer.durably(FAULT.backupRemoved, () => files.removeBackup(journal.generation))
  else {
    const { location } = await store.stat(journal.sourceSessionId)
    if ((await durable.digestOf(location.path)).sha256 === journal.backup.sha256) {
      await writer.durably(FAULT.backupRemoved, () => files.removeBackup(journal.generation))
    } else code = CODE.corrupt
  }
  return writer.journal(journal, STATE.rolledBack, code === undefined ? {} : { failure: { code, at: failure?.at ?? journal.state } })
}

/** The journal of a retry from planned (§2.5): archives that were not verified are removed and lose their flags. */
async function replanArchives({ store, writer }, journal) {
  const archives = []
  for (const archive of journal.archives) {
    if (archive.verified) { archives.push(archive); continue }
    await writer.durably(FAULT.remove + archive.sessionId, () => store.remove(archive.sessionId))
    archives.push({ sessionId: archive.sessionId, intent: true })
  }
  return writer.journal(journal, STATE.planned, { archives })
}

/** Recovery's action per (state, pointer) pair, and which session the pointer names. */
const ACTION = Object.freeze({ keep: 'keep', replan: 'replan', rollBack: 'roll-back', publish: 'publish', interrupted: 'interrupted' })
const NAMES = Object.freeze({ source: 'source', successor: 'successor' })

const failClosed = (journal, pointer, logger) => {
  logger?.warn(HISTORY.log.pointerUnknown, journal.generation, pointer?.sessionId ?? null)
  throw new HistoryError(CODE.pointerUnknown)
}

/**
 * Deliberately not finished automatically (§2.6, §2.8): the successor may have accepted a write since the
 * crash. One start-up warning says what happened, that both logs are kept, and how to reconcile by hand.
 */
const rollbackInterrupted = (journal, pointer, files, logger) => {
  const { generation, state, sourceSessionId, successor } = journal
  logger?.warn(HISTORY.log.rollbackInterrupted, generation, state, pointer?.sessionId ?? null, sourceSessionId, successor?.sessionId ?? null, files.paths(generation).journal)
  throw new HistoryError(CODE.rollbackInterrupted)
}

/**
 * What recovery does per (state, pointer) pair: `source` / `successor` name the session the pointer
 * holds. A missing entry fails closed (§2.5 "any other pairing").
 */
const RULES = Object.freeze({
  [NAMES.source]: Object.freeze({
    [STATE.pending]: ACTION.keep, [STATE.archiveVerified]: ACTION.keep,
    [STATE.planned]: ACTION.replan, [STATE.archived]: ACTION.replan,
    ...Object.fromEntries(GROUP.rollBack.map((state) => [state, ACTION.rollBack])),
    // The pointer rename was lost (impossible after a directory fsync): the successor never ran.
    [STATE.published]: ACTION.rollBack,
    // Past published with the pointer back on the source: only a roll back after publication that
    // stopped between its pointer write and its journal write leaves this (§2.8). Fail closed, by name.
    ...Object.fromEntries(GROUP.forward.filter((state) => state !== STATE.published).map((state) => [state, ACTION.interrupted])),
  }),
  [NAMES.successor]: Object.freeze({
    // The rename was durable before its journal write: the commit point passed.
    [STATE.successorStaged]: ACTION.publish,
    ...Object.fromEntries(GROUP.forward.map((state) => [state, ACTION.keep])),
  }),
})

/**
 * @param {{files: object, store: import('./types.js').SessionStore, durable: object,
 *   faults?: Function, logger?: object}} deps
 * @returns {Promise<import('./types.js').Journal|undefined>} the latest journal after recovery
 * @throws {HistoryError} history-corrupt for an unreadable journal, history-pointer-unknown when the
 *   pointer names neither session of an unfinished generation, history-rollback-interrupted when it names
 *   the source past published (the manager must not be activated in either case)
 */
export async function recover(deps) {
  const { files, logger } = deps
  const writer = createWriter(deps)
  const journal = await files.latestJournal()
  // No generation, or a terminal one (cleaned, rolled-back, paused: reconciliation is never automatic).
  if (journal === undefined || !Object.hasOwn(HISTORY.transitions, journal.state)) return journal
  const pointer = await files.readPointer()
  const names = pointer?.sessionId === journal.sourceSessionId ? NAMES.source
    : pointer?.sessionId !== undefined && pointer.sessionId === journal.successor?.sessionId ? NAMES.successor : undefined
  // A failure recorded past published on an unfinished journal marks an undo after publication that the
  // process did not finish (steps.js undoPublished): references may have moved back already (§2.8).
  const undoing = journal.failure !== undefined && GROUP.forward.includes(journal.state) && journal.state !== STATE.published
  const rule = undoing ? ACTION.interrupted : names === undefined ? undefined : RULES[names][journal.state]
  if (rule === undefined) failClosed(journal, pointer, logger)
  if (rule === ACTION.interrupted) rollbackInterrupted(journal, pointer, files, logger)
  if (rule === ACTION.keep) return journal
  logger?.info?.(HISTORY.log.recovered, journal.generation, journal.state, rule)
  if (rule === ACTION.replan) return replanArchives({ ...deps, writer }, journal)
  if (rule === ACTION.publish) return writer.journal(journal, STATE.published)
  return rollBack({ ...deps, writer }, journal)
}