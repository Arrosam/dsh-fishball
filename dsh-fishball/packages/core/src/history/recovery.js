/**
 * Startup recovery and the one reconcile (ARCHITECTURE.md §2.10). session.start() awaits recover() before reading the
 * manager record, enabled or not; every job and its failure handler call the same `settle`, always on the durable
 * pointer and journal. Nothing is ever undone by removal (§2.10 I1): a failed generation's objects stay as orphans,
 * and after publication the only way back is the flip (steps.js), which moves the references and the pointer.
 */
import { HISTORY } from './constants.js'
import { HistoryError } from './errors.js'
import { createWriter } from './writer.js'

const { state: STATE, recovery: GROUP, logCode: CODE, event: EVENT, log: LOG } = HISTORY

/**
 * Whether a log accepted a write after `head` (§2.10 I6): any event but the session/end-seed a resume of
 * a staged log appends. Events are contiguous from seq 0, so seq is the index.
 */
export const acceptedWrite = (events, head) => events.slice(head + 1).some(({ type }) => type !== EVENT.endSeed)

/** Which session of the journal the pointer names: 'source', 'successor', or undefined (neither, unreadable). */
const SIDE = Object.freeze({ source: 'source', successor: 'successor' })
async function pointerSide(files, journal) {
  const pointer = await files.readPointer().catch(() => undefined)
  if (pointer?.sessionId === journal.sourceSessionId) return SIDE.source
  return pointer?.sessionId !== undefined && pointer.sessionId === journal.successor?.sessionId ? SIDE.successor : undefined
}

/** A running generation whose pointer names neither of its sessions: every copy is kept and no manager is activated. */
async function refuse({ files, logger }, journal) {
  logger?.warn(LOG.pointerUnknown, journal.generation, (await files.readPointer().catch(() => undefined))?.sessionId ?? null)
  throw new HistoryError(CODE.pointerUnknown)
}

/**
 * The one reconcile (§2.10 settle table) of start-up recovery, every job and the failure handler, on the durable
 * `journal`; `failure` is the failing step's (never a deferral: those journal nothing). `deps.flip(journal, failure)`,
 * `deps.back(journal, failure)` and `deps.late(journal)` are steps.js's ways back after publication.
 * @param {{files: object, writer?: object, faults?: Function, logger?: object, flip: Function, back: Function, late: Function}} deps
 * @throws {HistoryError} history-pointer-unknown (no manager may be activated)
 */
export async function settle(deps, journal, failure) {
  if (journal === undefined || (GROUP.terminal.includes(journal.state) && journal.state !== STATE.done)) return journal
  const writer = deps.writer ?? createWriter(deps)
  // A crash inside a pointer switch (§2.10 I2) left no chat.json beside its aside copy: put it back before any read.
  await deps.files.repairPointer()
  // A crash inside a pointer switch (§2.10 I2) left no chat.json beside its aside copy: put it back before any read.
  await deps.files.repairPointer()
  // A finished generation is still watched (§2.10 I5, I6); a pointer naming neither of its sessions is the owner's.
  if (state === STATE.done) {
    if (side === SIDE.source) return deps.back(journal, { code: CODE.pointerMoved, at: state })
    return side === SIDE.successor ? deps.late(journal) : journal
  }
  // A crash inside a pointer switch (§2.10 I2) left no chat.json beside its aside copy: put it back before any read.
  await deps.files.repairPointer()
  // A finished generation is still watched (§2.10 I5); a pointer naming neither of its sessions is the owner's.
  if (state === STATE.done) {
    if (side === SIDE.source) return deps.back(journal, { code: CODE.pointerMoved, at: state })
    return journal
  }
  const side = await pointerSide(deps.files, journal)
  const { state } = journal
  if (side === undefined) return refuse(deps, journal)
  if (side === SIDE.source) {
    // Before the fence a crash only interrupted the table, which continues; any other end before publication rolls back.
    if (GROUP.reuseArchives.includes(state) && failure === undefined) return journal
    if (failure === undefined) deps.logger?.info?.(LOG.recovered, journal.generation, state, SIDE.source)
    if (state === STATE.published) return deps.back(journal, failure ?? { code: CODE.pointerMoved, at: state })
    return writer.journal(journal, STATE.rolledBack, failure === undefined ? {} : { failure })
  }
  // The pointer names the successor: only a switch this generation made can explain it.
  if (state !== STATE.successorStaged && state !== STATE.published) return refuse(deps, journal)
  if (state === STATE.successorStaged) journal = await writer.journal(journal, STATE.published)
  return failure === undefined ? journal : deps.flip(journal, failure)
}

/** §2.10: settle the latest generation (deps as settle's); resolves with its journal after recovery. */
export const recover = async (deps) => settle(deps, await deps.files.latestJournal())
