/**
 * The one reconcile (ARCHITECTURE.md §2.0 Settle), at start-up and at every job, on the durable journal and pointer.
 * Before the switch only `staging` exists and it is abandoned whatever chat.json says, so no pointer refuses a start;
 * after it a generation only goes forward. Nothing is removed: an abandoned attempt keeps every id it recorded.
 */
import { HISTORY } from './constants.js'
import { HistoryError } from './errors.js'

const { state: STATE, log: LOG } = HISTORY

/** chat.json, or undefined when it is absent or holds content history never wrote; an I/O error throws (decided next time). */
async function pointerOf(files) {
  try {
    return await files.readPointer()
  } catch (error) {
    if (error instanceof HistoryError) return undefined
    throw error
  }
}

/**
 * §2.0's settle table on the durable `journal` (`deps.writer` is steps.js createWriter's); `deps.late` is I6's check after
 * done. `failure` ({code}) goes with an `abandoned` result: an attempt that ended in its commit settles its own staging
 * journal by this same table, so an error at a switch that took effect still publishes (forward only).
 */
export async function settle(deps, journal, failure) {
  if (journal?.state === STATE.done) await deps.late?.(journal)
  if (journal?.state !== STATE.staging && journal?.state !== STATE.published) return journal
  // Only this generation's switch writes its successor's id to chat.json.
  const switched = (await pointerOf(deps.files))?.sessionId === journal.successor.sessionId
  const next = journal.state === STATE.staging
    ? (switched ? STATE.published : STATE.abandoned)
    // Published, then chat.json deleted or moved by hand: the owner's pointer; nothing is rebound (the old id still names a log).
    : (switched ? undefined : STATE.done)
  if (next === undefined) return journal
  deps.logger?.info?.(LOG.recovered, journal.generation, journal.state, next)
  return deps.writer.journal(journal, next, next === STATE.abandoned && failure !== undefined ? { failure } : {})
}