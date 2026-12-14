/**
 * The import coordinator of the one-time migration into the wake queue (owner-approved design
 * docs/design/wake-queue, PLAN "Cutover and migration"). Each legacy store (the event ledger, the
 * notice journal, the board outbox, schedule occurrences, answer outboxes) keeps its own reading
 * and cleanup in its owner's card; this module only makes every import one durable, idempotent,
 * restartable queue write:
 * - a source is collected READ-ONLY first; a failure there (parse, capacity, ambiguity) writes
 *   nothing, so the original store stays untouched;
 * - its still-valid occurrences, the old-to-new identity mapping and any quarantined records are
 *   written in ONE queue update, stamped with the migration version;
 * - only then is the source's cleanup run, and it runs again at every later start (it must be
 *   idempotent), so a restart at any cut repeats reconciliation, never a delivery: a recorded source
 *   is never collected again, and an imported identity is a duplicate of itself (queue.js appendTo);
 * - legacy work has no reliable enqueue time, so every imported ordinary record shares ONE upgrade
 *   window, persisted with the first import and reused by later sources (a late plugin binding
 *   imports when it attaches, without blocking the others).
 * No wall clock: the time is the queue's injected clock, sampled on its writer.
 */
import { WAKE_REFUSAL } from 'fishball-shared/wake-source'
import { appendTo, inputsOf } from './queue.js'
import { WAKE_STORE, wakeRefusal } from './store.js'

const text = (value) => typeof value === 'string' && value !== ''
const invalid = () => { throw wakeRefusal(WAKE_REFUSAL.invalid) }

/** A collected source, validated before anything is written: `{events: [{legacyId, event}], quarantined: [{legacyId, reason}]}`. */
function collectedOf(raw) {
  if (!Array.isArray(raw?.events) || !(raw.quarantined === undefined || Array.isArray(raw.quarantined))) invalid()
  const events = raw.events.map((item) => (text(item?.legacyId) ? item : invalid()))
  const quarantined = (raw.quarantined ?? []).map((item) => (text(item?.legacyId) && text(item.reason)
    ? Object.freeze({ legacyId: item.legacyId, reason: item.reason }) : invalid()))
  const inputs = inputsOf(events.map((item) => item.event))
  const mapping = inputs.map((input, index) => Object.freeze({ legacyId: events[index].legacyId, source: input.source, key: input.key }))
  return { inputs, mapping: Object.freeze(mapping), quarantined: Object.freeze(quarantined) }
}

/**
 * The coordinator over a queue (queue.js `createWakeQueue`).
 * `importSource({name, collect, cleanup, assertLive?})`:
 * - `name`: the legacy source's stable name, its key in the migration record;
 * - `collect()`: reads the source without changing it and resolves to `{events, quarantined?}`:
 *   `events` each `{legacyId, event}`, `event` a `CoreWakeInput` with a stable identity derived
 *   from the legacy record, in source-local order; `quarantined` each `{legacyId, reason}`, an
 *   ambiguous record kept for review instead of imported;
 * - `cleanup(entry)`: removes the source's markers of what `entry` recorded; idempotent.
 * - `assertLive()`: optional synchronous capability check on the writer, after waiting for it.
 * Resolves to the recorded entry `{version, atMs, mapping, quarantined}`.
 */
export function createMigration({ queue }) {
  const recorded = (state, name) => state.migration?.sources?.[name]

  async function importSource({ name, collect, cleanup, assertLive }) {
    if (!text(name)) invalid()
    let entry = await queue.update((state) => ({ state, value: recorded(state, name) }))
    if (entry === undefined) {
      const { inputs, mapping, quarantined } = collectedOf(await collect())
      entry = await queue.update((state, { nowMs, delayMs }) => {
        assertLive?.()
        const known = recorded(state, name)
        if (known !== undefined) return { state, value: known }
        const window = state.migration?.window ?? Object.freeze({ atMs: nowMs, dueAtMs: nowMs + delayMs })
        const imported = Object.freeze({ version: WAKE_STORE.migrationVersion, atMs: nowMs, mapping, quarantined })
        const { state: next } = appendTo(state, inputs, { timeMs: window.atMs, dueAtMs: window.dueAtMs })
        const sources = { ...state.migration?.sources, [name]: imported }
        return { state: { ...next, migration: { version: WAKE_STORE.migrationVersion, window, sources } }, value: imported }
      })
    }
    await cleanup(entry)
    return entry
  }

  return Object.freeze({ importSource })
}
