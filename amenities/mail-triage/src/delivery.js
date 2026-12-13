import { createHash } from 'node:crypto'
import { WAKE_ORIGIN, WAKE_PRODUCER } from 'fishball-shared/wake-source'
import { TIME, isDue as due } from './config-values.js'
import { KIND } from './plans.js'
import { DELIVERY, outstanding } from './store.js'

export const mailProducer = Object.keys(WAKE_PRODUCER).find(id => WAKE_PRODUCER[id] === WAKE_ORIGIN.mail)
const WAKE = Object.freeze({ prefix: mailProducer + ':', hash: 'sha256', encoding: 'hex',
  settled: Object.freeze([DELIVERY.admitted, DELIVERY.dismissed, DELIVERY.unresolved]) })
export const keyOf = batch => WAKE.prefix + batch.id
// Park sealed digests while disabled without dropping their mail or blocking important batches.
export const headOf = state => state.batches.find(batch => outstanding(batch) &&
  (batch.kind !== KIND.digest || state.ownerSettings?.digestEnabled !== false))
export const dispatchAt = state => state.lastDispatchAt === null ? null : state.lastDispatchAt + TIME.minuteMs

/**
 * Handoff of sealed batches to the core: only the oldest outstanding batch, at most one per
 * minute, retried under the same key. `on(state)` is the owner's switch; `patch`
 * is the watcher's lifetime-fenced store change; `signal` is the watcher's lifetime.
 * `wake.stopped()` (optional) is core's owner-Stop latch: while it holds, no hand-off is tried.
 */
export function createDelivery({ store, wake, on, patch, now, signal }) {
  // When a dispatch last found core's Stop latch holding mail wakes. Kept in memory only: a Stop must not rewrite
  // the journal (lastDispatchAt) once a minute, and after a restart the first dispatch simply asks again.
  let stopSeenAt = null

  /** When the head batch may next be handed over; during a Stop, the latch is asked again a minute later. */
  function dueAt(state, at) {
    const due = dispatchAt(state) ?? at
    return stopSeenAt === null ? due : Math.max(due, stopSeenAt + TIME.minuteMs)
  }

  // The durable rate slot authorizes this exact sealed head, not the lifetime of a submit call.
  // A later settings change, different head or lost store lease invalidates even a queued notice.
  function allow({ dedupeKey, textHash }) {
    if (signal.aborted || store.signal?.aborted) return false
    return store.read(state => {
      const head = headOf(state)
      return on(state) && head?.attemptedAt !== undefined && keyOf(head) === dedupeKey &&
        (textHash === undefined || createHash(WAKE.hash).update(head.text).digest(WAKE.encoding) === textHash)
    })
  }

  // Record a delivery outcome on the batch while it is still outstanding.
  const mark = (batch, update) => patch(state => {
    const current = state.batches.find(entry => entry.id === batch.id)
    if (current && outstanding(current)) update(current, state)
  })

  async function settle(batch, delivery) {
    if (!WAKE.settled.includes(delivery)) return false
    await mark(batch, (current, state) => {
      current.delivery = delivery
      const members = new Set(current.entries.map(entry => entry.email_id))
      for (const row of state.rows) if (members.has(row.email_id)) row.settledAt = now()
    })
    return true
  }

  async function dispatch() {
    const ready = state => on(state) && due(dispatchAt(state), now())
    // Only the head batch and the decision are copied, not the batch journal.
    const before = store.read(state => ({ head: headOf(state) ?? null, ready: ready(state) }))
    const { head } = before
    if (!head) return
    if (head.attemptedAt !== undefined && wake.status) {
      let delivery
      try { delivery = await wake.status(keyOf(head)) } catch { /* Reconcile through the same-key handoff. */ }
      if (await settle(head, delivery)) return
    }
    if (!before.ready) return
    if (wake.stopped?.() === true) { stopSeenAt = now(); return }
    stopSeenAt = null
    const batch = await patch(state => {
      const head = ready(state) && headOf(state)
      if (!head) return
      // Reserve the global rate slot before crossing the core boundary. A crash
      // after handoff cannot bypass pacing; even ambiguous attempts use the slot.
      state.lastDispatchAt = now()
      head.attemptedAt ??= state.lastDispatchAt
      return structuredClone(head)
    })
    if (!batch) return
    const dedupeKey = keyOf(batch)
    const notice = { dedupeKey, text: batch.text }
    if (!allow({ dedupeKey })) return
    try { await wake.submit(notice) }
    catch { return } // Unknown acceptance: retry this key, never mint another.
    // Storage is not admission. Only core's durable mail outcome can settle the batch.
    if (!signal.aborted) await mark(batch, current => { current.delivery = DELIVERY.accepted })
  }

  return Object.freeze({ allow, dispatch, dueAt, revoke() { wake.refresh?.() } })
}
