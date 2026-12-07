/**
 * Start-up recovery and the one reconcile (ARCHITECTURE.md §2.4), always on the durable pointer and journal. Forward only
 * after publication: before it a failed generation rolls back (its objects stay as orphans); after it, it is only finished.
 */
import { HISTORY } from './constants.js'
import { HistoryError } from './errors.js'
import { createWriter } from './writer.js'

const { state: STATE, recovery: GROUP, logCode: CODE, log: LOG } = HISTORY

/** Which session of the journal the pointer names: 'source', 'successor', 'none' (no chat.json), or undefined (neither, unreadable). */
const SIDE = Object.freeze({ source: 'source', successor: 'successor', none: 'none' })
async function pointerSide(files, journal) {
  const pointer = await files.readPointer().catch(() => null)
  if (pointer === undefined) return SIDE.none
  if (pointer?.sessionId === journal.sourceSessionId) return SIDE.source
  return pointer?.sessionId !== undefined && pointer.sessionId === journal.successor?.sessionId ? SIDE.successor : undefined
}

/** A running generation whose pointer cannot be explained by it: every copy is kept and no manager is activated. */
async function refuse({ files, logger }, journal) {
  logger?.warn(LOG.pointerUnknown, journal.generation, (await files.readPointer().catch(() => undefined))?.sessionId ?? null)
  throw new HistoryError(CODE.pointerUnknown)
}

/**
 * §2.4's table on the durable `journal`; `failure` is the failing step's (never a deferral: those journal nothing). After
 * `done` the pointer is the owner's (not followed) and `deps.late` only looks for a late write (I6).
 */
export async function settle(deps, journal, failure) {
  if (journal?.state === STATE.done) await deps.late?.(journal)
  if (journal === undefined || GROUP.terminal.includes(journal.state)) return journal
  const writer = deps.writer ?? createWriter(deps)
  const side = await pointerSide(deps.files, journal)
  const { state } = journal
  if (side === SIDE.source && state !== STATE.published) {
    // A failure before publication rolls back. Before the fence a crash only interrupted the table, which continues; in
    // the fenced span the generation fences again from archive-verified, so its verified archives are never re-planned.
    if (failure !== undefined) return writer.journal(journal, STATE.rolledBack, { failure })
    if (GROUP.reuseArchives.includes(state)) return journal
    deps.logger?.info?.(LOG.recovered, journal.generation, state, SIDE.source)
    return writer.journal(journal, STATE.archiveVerified)
  }
  // chat.json deleted by hand after publication ends as after done: the next activation creates a new manager, nothing moves.
  if (side === SIDE.none && state === STATE.published) return writer.journal(journal, STATE.done)
  // The pointer names the successor: only this generation's switch explains it, and from there on it only goes forward
  // (a failed finish stays published and the next job retries it). Any other pointer is refused.
  if (side !== SIDE.successor || (state !== STATE.successorStaged && state !== STATE.published)) return refuse(deps, journal)
  return state === STATE.successorStaged ? writer.journal(journal, STATE.published) : journal
}

/** §2.4: settle the latest generation; resolves with its journal. */
export const recover = async (deps) => settle(deps, await deps.files.latestJournal())
