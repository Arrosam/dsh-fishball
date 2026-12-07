import { PLUGIN_ID, TIME, isDue as due } from './config-values.js'
import { KIND } from './plans.js'
import { DELIVERY, outstanding } from './store.js'

const WAKE = Object.freeze({ queued: 'queued', duplicate: 'duplicate', admission: 'admission',
  settled: Object.freeze([DELIVERY.admitted, DELIVERY.dismissed, DELIVERY.unresolved]) })
export const keyOf = batch => PLUGIN_ID + ':' + batch.id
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
  let permittedKey
  // When a dispatch last found core's Stop latch holding mail wakes. Kept in memory only: a Stop must not rewrite
  // the journal (lastDispatchAt) once a minute, and after a restart the first dispatch simply asks again.
  let stopSeenAt = null

  /** When the head batch may next be handed over; during a Stop, the latch is asked again a minute later. */
  function dueAt(state, at) {
    const due = dispatchAt(state) ?? at
    return stopSeenAt === null ? due : Math.max(due, stopSeenAt + TIME.minuteMs)
  }

  function allow({ dedupeKey, phase }) {
    if (signal.aborted || (phase !== WAKE.admission && dedupeKey !== permittedKey)) return false
    // Decided inside the projection: only the answer is copied, not the batch journal.
    return store.read(state => {
      const head = headOf(state)
      return on(state) && !!head && keyOf(head) === dedupeKey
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
    permittedKey = dedupeKey
    try {
      if (!allow({ dedupeKey })) return
      let result
      try { result = await wake.submit({ dedupeKey, text: batch.text }) }
      catch { return } // Unknown acceptance: keep this same key and retry, never mint another.
      if (signal.aborted) return
      if (!await settle(batch, result?.delivery) && (result?.status === WAKE.queued || result?.status === WAKE.duplicate)) {
        await mark(batch, current => { current.delivery = DELIVERY.accepted })
      }
    } finally { permittedKey = undefined }
  }

  return Object.freeze({ allow, dispatch, dueAt, revoke() { permittedKey = undefined } })
}
