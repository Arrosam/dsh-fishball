/**
 * Fake time for the deadlines the mail triage package sets: setTimeout (the model port's classify and probe
 * limits) and AbortSignal.timeout (the platform's 30 s operation and settings-page deadlines), both driven by
 * node:test mock timers, so a case can reach a 120 s or 30 s deadline without waiting for it. Enable it only
 * after the case's store is open: every setTimeout of the process is fake until the case ends.
 */
import { setImmediate } from 'node:timers/promises'

const TIMEOUT_ERROR = Object.freeze({ name: 'TimeoutError', message: 'The operation was aborted due to timeout' })
/** Macrotask turns that let promise chains settle after a fake timer fired. */
const SETTLE_TURNS = 5

export function fakeDeadlines(t) {
  t.mock.timers.enable({ apis: ['setTimeout'] })
  t.mock.method(AbortSignal, 'timeout', (ms) => {
    const controller = new AbortController()
    setTimeout(() => controller.abort(new DOMException(TIMEOUT_ERROR.message, TIMEOUT_ERROR.name)), ms)
    return controller.signal
  })
  return {
    /** Advance fake time by `ms`, then let the work it released settle. */
    async advance(ms) {
      t.mock.timers.tick(ms)
      await settled()
    },
  }
}

export async function settled() {
  for (let turn = 0; turn < SETTLE_TURNS; turn++) await setImmediate()
}

/**
 * A promise's state without waiting: 'pending', 'fulfilled' or 'rejected' (read after `settled()`); `done`
 * resolves once it settled either way, so a case can race it against a hook that a failing call never reaches.
 */
export function observe(promise) {
  const state = { status: 'pending', value: undefined }
  state.done = promise.then((value) => { Object.assign(state, { status: 'fulfilled', value }) }, (value) => { Object.assign(state, { status: 'rejected', value }) })
  return state
}

/** Waits until `entered` (the call reached a scripted port) or the call already settled without reaching it. */
export const reached = (entered, call) => Promise.race([entered, call.done])
