/** Cancellable waits shared by the Watch Host port and coordinator (history/view retries). */
export const WATCH_ASYNC = Object.freeze({
  aborted: 'WATCH_ABORTED',
  timeout: 'WATCH_TIMEOUT',
  timeoutMs: 500,
})

const reasonError = (signal) => signal?.reason instanceof Error
  ? signal.reason : Object.assign(new Error('aborted'), { code: WATCH_ASYNC.aborted })
const timeoutError = () => Object.assign(new Error('timed out'), { code: WATCH_ASYNC.timeout })

/** Resolve after ms, or reject as soon as signal aborts. */
export function sleep(ms, signal) {
  return new Promise((resolve, reject) => {
    if (signal?.aborted) { reject(reasonError(signal)); return }
    const timer = setTimeout(() => { signal?.removeEventListener('abort', onAbort); resolve() }, ms)
    const onAbort = () => { clearTimeout(timer); reject(reasonError(signal)) }
    signal?.addEventListener('abort', onAbort, { once: true })
  })
}

/**
 * Await one promise while honoring an AbortSignal and an optional timeout, so a hung Host
 * schedule.history call cannot pin a finish or reconcile request forever.
 */
export function awaitCancellable(promise, { signal, timeoutMs = WATCH_ASYNC.timeoutMs } = {}) {
  if (signal?.aborted) return Promise.reject(reasonError(signal))
  if (!signal && !Number.isFinite(timeoutMs)) return Promise.resolve(promise)
  return new Promise((resolve, reject) => {
    let settled = false
    let timer
    const cleanup = () => {
      if (timer !== undefined) clearTimeout(timer)
      signal?.removeEventListener?.('abort', onAbort)
    }
    const finish = (fn, value) => {
      if (settled) return
      settled = true
      cleanup()
      fn(value)
    }
    const onAbort = () => finish(reject, reasonError(signal))
    if (signal) signal.addEventListener?.('abort', onAbort, { once: true })
    if (Number.isFinite(timeoutMs)) {
      timer = setTimeout(() => finish(reject, timeoutError()), timeoutMs)
    }
    Promise.resolve(promise).then((value) => finish(resolve, value), (error) => finish(reject, error))
  })
}
