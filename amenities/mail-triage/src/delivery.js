import { PLUGIN_ID, TIME, isDue as due } from './config-values.js'
import { KIND } from './plans.js'
import { DELIVERY, outstanding } from './store.js'

const WAKE = Object.freeze({ queued: 'queued', duplicate: 'duplicate', admission: 'admission',
  settled: Object.freeze([DELIVERY.admitted, DELIVERY.dismissed, DELIVERY.unresolved]) })
// Everything a delivery decision reads, without copying the mail rows.
const deliveryView = ({ batches, ownerSettings, livePlan }) => ({ batches, ownerSettings, livePlan })
export const keyOf = batch => PLUGIN_ID + ':' + batch.id
// Park sealed digests while disabled without dropping their mail or blocking important batches.
export const headOf = state => state.batches.find(batch => outstanding(batch) &&
  (batch.kind !== KIND.digest || state.ownerSettings?.digestEnabled !== false))
export const dispatchAt = state => state.livePlan?.lastDispatchAt == null ? null : state.livePlan.lastDispatchAt + TIME.minuteMs

/**
 * Live handoff of sealed batches to the core: only the oldest outstanding batch, at most one per
 * minute, retried under the same key. `live(state)` is the watcher's effective-mode decision; `patch`
 * is its lifetime-fenced store change; `signal` is the watcher's lifetime.
 */
export function createLiveDelivery({ store, wake, live, patch, now, signal }) {
  let permittedKey

  function allow({ dedupeKey, phase }) {
    if (signal.aborted || (phase !== WAKE.admission && dedupeKey !== permittedKey)) return false
    const state = store.read(deliveryView)
    const head = headOf(state)
    return live(state) && !!head && keyOf(head) === dedupeKey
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
    if (!wake) return
    const before = store.read(deliveryView)
    const head = headOf(before)
    if (!head) return
    if (head.attemptedAt !== undefined && wake.status) {
      let delivery
      try { delivery = await wake.status(keyOf(head)) } catch { /* Reconcile through the same-key handoff. */ }
      if (await settle(head, delivery)) return
    }
    const ready = state => live(state) && due(dispatchAt(state), now())
    if (!ready(before)) return
    const batch = await patch(state => {
      const head = ready(state) && headOf(state)
      if (!head) return
      // Reserve the global rate slot before crossing the core boundary. A crash
      // after handoff cannot bypass pacing; even ambiguous attempts use the slot.
      state.livePlan.lastDispatchAt = now()
      head.attemptedAt ??= state.livePlan.lastDispatchAt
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

  return Object.freeze({ allow, dispatch, revoke() { permittedKey = undefined } })
}
