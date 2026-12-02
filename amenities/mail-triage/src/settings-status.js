import { LIMITS } from './config-values.js'
import { lastDigestAt, STATE } from './plans.js'
import { DELIVERY, unsettled } from './store.js'

// Project status explicitly, never send stored headers, payloads, credentials or raw errors.
export function settingsStatus(config, settings, state, at) {
  const configured = Boolean(config?.user && config?.credentialRef)
  const health = state?.health
  const held = state?.rows.filter(row => row.state === STATE.held) ?? []
  const unconfirmed = state?.batches.filter(unsettled) ?? []
  const review = state?.batches.slice(-LIMITS.batch).reverse().map(({ id, kind, at, delivery, entries }) =>
    ({ id, kind, at, delivery: delivery ?? 'shadow', count: entries.length })) ?? []
  const dueAt = settings.digestEnabled ? lastDigestAt(settings, at) : null
  return {
    configured, account: configured ? config.user : null,
    watch: health?.watch ?? 'idle', model: health?.model ?? 'idle',
    lastScanAt: health?.lastScanAt ?? null, lastClassificationAt: health?.lastClassificationAt ?? null,
    nextPollAt: health?.nextPollAt ?? null, nextModelAt: health?.nextModelAt ?? null,
    held: held.length, oldestHeldAt: held.length ? Math.min(...held.map(row => row.heldAt)) : null,
    // Use the configured digest cadence, not an invented expiration policy. No record is removed here.
    overdue: dueAt === null ? null : held.filter(row => row.heldAt < dueAt).length,
    manualReview: unconfirmed.filter(batch => batch.delivery === DELIVERY.unresolved).length,
    unconfirmed: unconfirmed.length, review,
  }
}
