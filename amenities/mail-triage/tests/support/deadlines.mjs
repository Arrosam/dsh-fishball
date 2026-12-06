// Fake time for the package's deadlines: setTimeout (model classify/probe limits) and AbortSignal.timeout (30 s platform and
// settings deadlines), driven by node:test mock timers. Every setTimeout of the process is fake until the case ends.
import { settle } from 'fishball-test-helpers/wait'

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
      await settle(SETTLE_TURNS)
    },
  }
}

/** A promise's state ('pending' | 'fulfilled' | 'rejected', with `value`) without waiting; `done` resolves once it settled. */
export function observe(promise) {
  const state = { status: 'pending', value: undefined }
  state.done = promise.then((value) => { Object.assign(state, { status: 'fulfilled', value }) }, (value) => { Object.assign(state, { status: 'rejected', value }) })
  return state
}

/** Waits until `entered` (the call reached a scripted port) or the call already settled without reaching it. */
export const reached = (entered, call) => Promise.race([entered, call.done])
