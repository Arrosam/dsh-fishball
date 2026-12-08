import { LIMIT_FIELDS, LIMITS, hasBinding, limitOf } from './config-values.js'
import { budgetDay, callsToday, lastDigestAt, STATE } from './plans.js'
import { DELIVERY, unsettled } from './store.js'

/**
 * Project status explicitly, never send stored headers, payloads, credentials or raw errors. `state` is the live
 * journal (this runs inside a store projection, so only the returned summary is copied): it is only read here.
 * `wakeStopped` is core's owner-Stop latch: true or false, or null when this core cannot say.
 */
export function settingsStatus(config, settings, state, at, wakeStopped = null) {
  const configured = hasBinding(config)
  const health = state?.health
  const held = state?.rows.filter(row => row.state === STATE.held) ?? []
  const unconfirmed = state?.batches.filter(unsettled) ?? []
  const review = state?.batches.slice(-LIMITS.batch).reverse().map(({ id, kind, at, delivery, entries }) =>
    ({ id, kind, at, delivery, count: entries.length })) ?? []
  const dueAt = settings.digestEnabled ? lastDigestAt(settings, at) : null
  const today = budgetDay(settings, at)
  return {
    configured, account: configured ? config.user : null,
    watch: health?.watch ?? 'idle', model: health?.model ?? 'idle',
    lastScanAt: health?.lastScanAt ?? null, lastClassificationAt: health?.lastClassificationAt ?? null,
    nextPollAt: health?.nextPollAt ?? null, nextModelAt: health?.nextModelAt ?? null,
    held: held.length, oldestHeldAt: held.length ? Math.min(...held.map(row => row.heldAt)) : null,
    // Held with no retry time: parked after its retries, or waiting on content or a mailbox change. Only the digest
    // or a piggyback slot takes these.
    parked: held.filter(row => row.retryAt === null).length,
    // Use the configured digest cadence, not an invented expiration policy. No record is removed here.
    overdue: dueAt === null ? null : held.filter(row => row.heldAt < dueAt).length,
    manualReview: unconfirmed.filter(batch => batch.delivery === DELIVERY.unresolved).length,
    unconfirmed: unconfirmed.length, review,
    wakeStopped,
    // Today's requests of each daily budget (the day of the owner's zone, else UTC).
    calls: state ? { fresh: callsToday(state.budget, today, false), retry: callsToday(state.budget, today, true) } : { fresh: 0, retry: 0 },
    // The row config's limits as they apply, each with its default, for the Configure page to show.
    limits: Object.fromEntries(Object.entries(LIMIT_FIELDS).map(([field, { defaultValue }]) =>
      [field, { value: limitOf(config, field), defaultValue }])),
  }
}
