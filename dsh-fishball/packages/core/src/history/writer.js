/**
 * The coordinator's durable writes: each goes through `durably(point, fn)`, so the test-only faults port can cut before
 * and after it. A fault is a simulated crash, wrapped in Crash, which no failure policy handles; a durable write whose
 * outcome is uncertain halts the same way (ARCHITECTURE.md §2.4).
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
   * Write `journal` in `state` with `patch`. A journal.js refusal is the step's failure; any other error may have renamed
   * without making it durable, and a read-back proves nothing (§2.5 I7), so it halts the coordinator as a crash does.
   */
  const journal = (current, state, patch = {}) => durably(FAULT.journal + state, () => files.writeJournal({ ...current, ...patch, state }).catch((error) => {
    throw refused(error) ? error : new Crash(error)
  }))

  return Object.freeze({ durably, journal })
}
