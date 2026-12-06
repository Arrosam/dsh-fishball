/**
 * Startup recovery and the one reconcile (ARCHITECTURE.md §2.10). session.start() awaits recover() before reading the
 * manager record, enabled or not; every job and its failure handler call the same `settle`, always on the durable
 * pointer and journal. Forward only after publication: before it a failed generation rolls back (its objects stay as
 * orphans, §2.10 I1); from it on, the generation is only finished, never undone.
 */
import { HISTORY } from './constants.js'
import { HistoryError } from './errors.js'
import { createWriter } from './writer.js'

const { state: STATE, recovery: GROUP, logCode: CODE, log: LOG } = HISTORY

/** Which session of the journal the pointer names: 'source', 'successor', or undefined (neither, unreadable). */
const SIDE = Object.freeze({ source: 'source', successor: 'successor' })
async function pointerSide(files, journal) {
  const pointer = await files.readPointer().catch(() => undefined)
  if (pointer?.sessionId === journal.sourceSessionId) return SIDE.source
  return pointer?.sessionId !== undefined && pointer.sessionId === journal.successor?.sessionId ? SIDE.successor : undefined
}

/** A running generation whose pointer cannot be explained by it: every copy is kept and no manager is activated. */
async function refuse({ files, logger }, journal) {
  logger?.warn(LOG.pointerUnknown, journal.generation, (await files.readPointer().catch(() => undefined))?.sessionId ?? null)
  throw new HistoryError(CODE.pointerUnknown)
}

/**
 * The one reconcile (§2.10 settle table) of start-up recovery, every job and the failure handler, on the durable
 * `journal`; `failure` is the failing step's (never a deferral: those journal nothing). A terminal generation settles
 * nothing: after `done` the pointer is the owner's (moved or removed by hand, it is not followed), and `deps.late` only
 * looks for a write the old source accepted (I6, logged).
 * @param {{files: object, writer?: object, faults?: Function, logger?: object, late?: Function}} deps
 * @throws {HistoryError} history-pointer-unknown (no manager may be activated)
 */
export async function settle(deps, journal, failure) {
  if (journal?.state === STATE.done) await deps.late?.(journal)
  if (journal === undefined || GROUP.terminal.includes(journal.state)) return journal
  // A crash inside a pointer switch (§2.10 I2) left no chat.json beside its aside copy: put it back before any read
  // (start-up recovery runs this before session.js reads the record).
  await deps.files.repairPointer()
  const writer = deps.writer ?? createWriter(deps)
  const side = await pointerSide(deps.files, journal)
  const { state } = journal
  if (side === SIDE.source && state !== STATE.published) {
    // Before the fence a crash only interrupted the table, which continues; any other end before publication rolls back.
    if (GROUP.reuseArchives.includes(state) && failure === undefined) return journal
    if (failure === undefined) deps.logger?.info?.(LOG.recovered, journal.generation, state, SIDE.source)
    return writer.journal(journal, STATE.rolledBack, failure === undefined ? {} : { failure })
  }
  // The pointer names the successor: only this generation's switch explains it, and from there on it only goes forward
  // (a failed finish stays published and the next job retries it). Any other pointer is refused.
  if (side !== SIDE.successor || (state !== STATE.successorStaged && state !== STATE.published)) return refuse(deps, journal)
  return state === STATE.successorStaged ? writer.journal(journal, STATE.published) : journal
}

/** §2.10: settle the latest generation (deps as settle's); resolves with its journal after recovery. */
export const recover = async (deps) => settle(deps, await deps.files.latestJournal())
