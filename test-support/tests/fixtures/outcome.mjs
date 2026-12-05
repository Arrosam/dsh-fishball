/** A promise's settle state within a bounded wait, shared by the request/reply suites. */
export const OUTCOME = Object.freeze({ promptMs: 200, pending: 'pending', fulfilled: 'fulfilled', rejected: 'rejected' })

/** `{state, value | error}`; a hang shows as 'pending', never as a stuck test. */
export function outcome(promise, ms = OUTCOME.promptMs) {
  let timer
  const hang = new Promise((resolve) => { timer = setTimeout(() => resolve({ state: OUTCOME.pending }), ms) })
  const settled = promise.then((value) => ({ state: OUTCOME.fulfilled, value }), (error) => ({ state: OUTCOME.rejected, error }))
  return Promise.race([settled, hang]).finally(() => clearTimeout(timer))
}
