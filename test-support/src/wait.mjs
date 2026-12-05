/** Waiting helpers. Harness timing only: never an oracle of the code under test. */
import { performance } from 'node:perf_hooks'

export const WAIT = Object.freeze({ pollMs: 50, settleRounds: 40, timedOut: 'timed out waiting for ' })

export const sleep = (ms) => new Promise((resolve) => setTimeout(resolve, ms))

/** Poll until `predicate()` is truthy; answers its last value (falsy on timeout). */
export async function until(predicate, timeoutMs, stepMs = WAIT.pollMs) {
  const end = Date.now() + timeoutMs
  for (;;) {
    const value = await predicate()
    if (value || Date.now() >= end) return value
    await sleep(stepMs)
  }
}

/** `until` that throws `timed out waiting for <what>` when the budget ends without a truthy value. */
export async function untilOrFail(predicate, timeoutMs, what, stepMs = WAIT.pollMs) {
  const value = await until(predicate, timeoutMs, stepMs)
  if (!value) throw new Error(WAIT.timedOut + what)
  return value
}

/** One turn of the event loop that mocked timers do not stop (setImmediate is never mocked here). */
export const spin = () => new Promise((resolve) => setImmediate(resolve))

/** Let pending promise chains and immediates run: `rounds` turns of the loop. */
export async function settle(rounds = WAIT.settleRounds) {
  for (let i = 0; i < rounds; i++) await spin()
}

/** `{promise, resolve, reject}`: a promise a case settles when it chooses. */
export function deferred() {
  let resolve
  let reject
  const promise = new Promise((res, rej) => { resolve = res; reject = rej })
  return { promise, resolve, reject }
}

/** Spin in real time for `ms` (MockTimers stand still meanwhile). */
export async function settleFor(ms) {
  const start = performance.now()
  while (performance.now() - start < ms) await spin()
}
