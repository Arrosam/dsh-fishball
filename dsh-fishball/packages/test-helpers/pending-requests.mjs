/**
 * Request/reply bookkeeping for a peer that answers by id (DevTools over a WebSocket, the DSH world
 * over IPC). Each request settles exactly once: by its reply, its timeout, a failed send, or the peer
 * going away (`rejectAll`). A reply that arrives after that is ignored. Once the peer is gone, new
 * requests reject at once instead of waiting for a deadline nobody can meet.
 *
 * Protocol parsing stays in each adapter; only the waiting lives here.
 */
export const PENDING = Object.freeze({ timedOut: 'request timed out' })

export class PendingRequests {
  #waiters = new Map()
  #next = 0
  #gone = null

  /** Requests still waiting for a reply. */
  get size() { return this.#waiters.size }

  /**
   * Register one request and transmit it with `send(id)`; answers the reply's promise.
   * @param {(id: number) => void} send - throws (or calls `reject(id, error)`) when transmission fails.
   * @param {{timeoutMs?: number, timeoutError?: () => Error}} [options] - no timeout when `timeoutMs` is omitted.
   */
  request(send, { timeoutMs, timeoutError = () => new Error(PENDING.timedOut) } = {}) {
    if (this.#gone) return Promise.reject(this.#gone)
    const id = ++this.#next
    const reply = new Promise((resolve, reject) => {
      const timer = timeoutMs === undefined ? null : setTimeout(() => this.reject(id, timeoutError()), timeoutMs)
      this.#waiters.set(id, { resolve, reject, timer })
    })
    try { send(id) } catch (error) { this.reject(id, error) }
    return reply
  }

  /** Settle `id` with its value; false when it already settled (a late reply) or never existed. */
  resolve(id, value) { return this.#settle(id, (waiter) => waiter.resolve(value)) }
  /** Settle `id` with an error; false when it already settled or never existed. */
  reject(id, error) { return this.#settle(id, (waiter) => waiter.reject(error)) }

  /** The peer is gone: every waiting request rejects with `error`, and so does every later one. */
  rejectAll(error) {
    this.#gone ??= error
    for (const id of [...this.#waiters.keys()]) this.reject(id, error)
  }

  #settle(id, apply) {
    const waiter = this.#waiters.get(id)
    if (!waiter) return false
    this.#waiters.delete(id)
    clearTimeout(waiter.timer)
    apply(waiter)
    return true
  }
}
