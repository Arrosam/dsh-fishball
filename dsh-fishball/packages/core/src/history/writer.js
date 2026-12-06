/**
 * The coordinator's durable writes (ARCHITECTURE.md §2.7; block B6): every write of a rotation goes
 * through `durably(point, fn)`, so the test-only faults port can cut before and after it, and every
 * journal write is named by the state it writes. A fault is a simulated crash: it is wrapped in Crash,
 * which no failure policy handles, and the coordinator rethrows the original error. A durable write whose
 * outcome is uncertain (a journal write error, a pointer switch whose restore failed) halts the same way.
 */
import { HISTORY } from './constants.js'
import { HistoryError } from './errors.js'

const { fault: FAULT } = HISTORY.rotation

/** A crash: the faults port's (`error` is what it threw) or an uncertain durable write (`error` is its error). */
export class Crash extends Error {
  constructor(error) {
    super(error?.message)
    this.name = 'Crash'
    this.error = error
  }
}

/** journal.js's refusals before anything is written (shape, ownership, an illegal edge): the step's failure, not a crash. */
const refused = (error) => error instanceof HistoryError && error.code === HISTORY.logCode.corrupt

/**
 * @param {{files: ReturnType<typeof import('./journal.js').createJournalStore>,
 *   faults?: (cut: {point: string, phase: string}) => (void|Promise<void>)}} deps
 */
export function createWriter({ files, faults }) {
  async function cut(point, phase) {
    if (faults === undefined) return
    try { await faults({ point, phase }) } catch (error) { throw new Crash(error) }
  }

  async function durably(point, fn) {
    await cut(point, FAULT.before)
    const result = await fn()
    await cut(point, FAULT.after)
    return result
  }

  /**
   * Write `journal` in `state` with `patch` applied; journal.js refuses an edge HISTORY.transitions lacks (a refusal is
   * the step's failure). Any other error may have renamed without making it durable, and a read-back proves nothing
   * (§2.10 I7): it halts the coordinator as a crash does, every copy kept; the next start decides from disk.
   */
  const journal = (current, state, patch = {}) => durably(FAULT.journal + state, () => files.writeJournal({ ...current, ...patch, state }).catch((error) => {
    throw refused(error) ? error : new Crash(error)
  }))

  return Object.freeze({ durably, journal })
}
