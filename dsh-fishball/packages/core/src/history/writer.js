/**
 * The coordinator's durable writes (ARCHITECTURE.md §2.7; block B6): every write of a rotation goes
 * through `durably(point, fn)`, so the test-only faults port can cut before and after it, and every
 * journal write is named by the state it writes. A fault is a simulated crash: it is wrapped in Crash,
 * which no failure policy handles, and the coordinator rethrows the original error.
 */
import { HISTORY } from './constants.js'

const { fault: FAULT } = HISTORY.rotation

/** A simulated crash from the faults port; `error` is what the port threw. */
export class Crash extends Error {
  constructor(error) {
    super(error?.message)
    this.name = 'Crash'
    this.error = error
  }
}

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

  /** Write `journal` in `state` with `patch` applied; journal.js refuses an edge HISTORY.transitions lacks. */
  const journal = (current, state, patch = {}) => durably(FAULT.journal + state, () => files.writeJournal({ ...current, ...patch, state }))

  return Object.freeze({ durably, journal })
}
