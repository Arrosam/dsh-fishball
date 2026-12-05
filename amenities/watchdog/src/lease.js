/**
 * Supervision authority (R3 review #1). A judgement reads, waits for the judge and only then acts,
 * so it acts only under the lease it took when it started: the brief's policy and its manager at
 * that moment. A policy change (brief, refine, pause) or closing the row revokes the session's
 * lease, aborting its signal so the side turn is cancelled. A manager change has no event, so
 * `current` also re-checks that the brief is still the active one. Watermark and side-session
 * updates are progress, not policy: they leave the lease current.
 */
import { LEASE } from './constants.js'

class SupervisionLease {
  constructor(brief, signal, active) {
    this.brief = brief
    this.signal = signal
    this.active = active
  }
  get sessionId() { return this.brief.sessionId }
  /** Whether the brief this judgement started under still speaks for its manager. */
  get current() { return !this.signal.aborted && this.active(this.sessionId)?.principalKey === this.brief.principalKey }
  assertCurrent() { if (!this.current) throw new Error(LEASE.stale) }
}

export class SupervisionLeases {
  /** sessionId → the controller of the session's current policy. */
  #controllers = new Map()
  #closed = false

  /** @param store - store.js; @param services - `() => {sessions} | undefined` */
  constructor(store, services) {
    this.store = store
    this.services = services
  }

  /** The brief Watchdog acts on for a root session now: unpaused and still from its manager. */
  active(sessionId) {
    const brief = this.store.get(sessionId)
    if (brief === undefined || brief.paused) return undefined
    return this.services()?.sessions.managerOf(sessionId) === brief.principalKey ? brief : undefined
  }

  /** A lease on the active brief, or undefined when there is none (or the row is closed). */
  acquire(sessionId) {
    const brief = this.#closed ? undefined : this.active(sessionId)
    if (brief === undefined) return undefined
    if (!this.#controllers.has(sessionId)) this.#controllers.set(sessionId, new AbortController())
    return new SupervisionLease(brief, this.#controllers.get(sessionId).signal, (id) => this.active(id))
  }

  /** Revokes every lease of `sessionId` (its policy is changing). */
  revoke(sessionId) {
    this.#controllers.get(sessionId)?.abort(new Error(LEASE.revoked))
    this.#controllers.delete(sessionId)
  }

  close() {
    this.#closed = true
    for (const sessionId of [...this.#controllers.keys()]) this.revoke(sessionId)
  }
}
