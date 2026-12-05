/**
 * The patrol timers: one per supervised session, `minCheckIntervalSeconds` apart, armed from now on
 * brief, resume and start, and never moved by a refine. A tick re-arms itself unless the brief was
 * paused or the row closed meanwhile (or the tick's own work re-armed it already).
 */
import { MS_PER_SECOND } from './constants.js'

/**
 * @param deps.store - store.js; @param deps.check - `(sessionId) → Promise` (judgement.js PatrolCheck)
 * @param deps.config - `{minCheckIntervalSeconds}`; @param deps.timers - `{setTimeout, clearTimeout}`
 */
export class PatrolScheduler {
  /** sessionId → patrol timer. */
  #timers = new Map()
  #closed = false

  constructor({ store, check, config, timers }) {
    Object.assign(this, { store, check, config, timers })
  }

  #supervised(sessionId) { return !this.#closed && this.store.get(sessionId)?.paused === false }

  arm(sessionId) {
    this.disarm(sessionId)
    if (this.#closed) return
    const timer = this.timers.setTimeout(() => { void this.fire(sessionId) }, this.config.minCheckIntervalSeconds * MS_PER_SECOND)
    timer?.unref?.()
    this.#timers.set(sessionId, timer)
  }

  disarm(sessionId) {
    this.timers.clearTimeout(this.#timers.get(sessionId))
    this.#timers.delete(sessionId)
  }

  /** Arms a patrol for every unpaused stored brief (a restart keeps supervising). */
  start() { for (const stored of this.store.list()) if (!stored.paused) this.arm(stored.sessionId) }

  /** One patrol tick (the cases fire it directly). */
  async fire(sessionId) {
    this.disarm(sessionId)
    if (!this.#supervised(sessionId)) return
    try {
      await this.check(sessionId)
    } finally {
      if (this.#supervised(sessionId) && !this.#timers.has(sessionId)) this.arm(sessionId)
    }
  }

  close() {
    this.#closed = true
    for (const sessionId of [...this.#timers.keys()]) this.disarm(sessionId)
  }
}
