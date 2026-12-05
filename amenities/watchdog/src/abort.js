/** Waiting under an AbortSignal (judge.js, judgement.js). */

/** Throws `signal.reason` when `signal` has aborted. */
export const checkAborted = (signal) => { if (signal?.aborted) throw signal.reason }

/**
 * `promise`, or a rejection with `signal.reason` as soon as `signal` aborts. Only the caller stops
 * waiting: the work behind `promise` goes on, and its later rejection is consumed here.
 */
export function untilAborted(promise, signal) {
  if (signal === undefined) return promise
  return new Promise((resolve, reject) => {
    const onAbort = () => reject(signal.reason)
    if (signal.aborted) onAbort()
    else signal.addEventListener('abort', onAbort, { once: true })
    promise.then(resolve, reject).finally(() => signal.removeEventListener('abort', onAbort))
  })
}
