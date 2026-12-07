import assert from 'node:assert/strict'
import { randomUUID } from 'node:crypto'
import { fork } from 'node:child_process'
import { once } from 'node:events'
import { readFile, writeFile } from 'node:fs/promises'
import { test } from 'node:test'
import { source } from './support/source.mjs'
import { INSTANT, MAIL, PRIMARY, storeFile, temps, world, ZONE } from './fixtures.mjs'
const { openShadowStore } = await source('src/store.js')

const SCHEMA_BYTES = Object.freeze({ rule: 1_024, confirmation: 256 })
const MULTIBYTE = '会' // three UTF-8 bytes
const MULTIBYTE_BYTES = Buffer.byteLength(MULTIBYTE)
// A string of exactly `size` UTF-8 bytes, mostly multibyte so code-unit counts differ from byte counts.
const ofBytes = (size) => MULTIBYTE.repeat(Math.floor(size / MULTIBYTE_BYTES)) + 'x'.repeat(size % MULTIBYTE_BYTES)
const LEASE = Object.freeze({ acquired: 'acquired', released: 'released', release: 'release' })
const VERSION = Object.freeze({ previous: 1, current: 2 })

async function message(child, expected) {
  const [value] = await once(child, 'message')
  assert.equal(value, expected)
}

test('only one writer in this process can open a store for the same binding', async (t) => {
  const w = await world(t, { owner: null })
  await assert.rejects(async () => {
    const overlap = await openShadowStore(w.directory, MAIL.binding)
    await overlap.close()
  }, { code: 'store-busy' })
  await w.close()
  const store = await openShadowStore(w.directory, MAIL.binding)
  await store.close() // closing released the writer
})

test('another process holding the account lease keeps this process out until it releases', { timeout: 10_000 }, async (t) => {
  const directory = temps.make('mail-triage-lease-')
  const child = fork(new URL('./lease-holder.mjs', import.meta.url), [directory, JSON.stringify(MAIL.binding)])
  t.after(() => { child.kill(); temps.remove(directory) })
  await message(child, LEASE.acquired)
  await assert.rejects(openShadowStore(directory, MAIL.binding), { code: 'store-busy' })
  child.send(LEASE.release)
  await message(child, LEASE.released)
  const store = await openShadowStore(directory, MAIL.binding)
  await store.close()
})

for (const [label, set, limit, oversized] of [
  ['rule instruction', (draft, value) => { draft.rules.instruction = value }, SCHEMA_BYTES.rule, SCHEMA_BYTES.rule + 1],
  ['rule confirmation marker', (draft, value) => { draft.lastRuleConfirmation = value }, SCHEMA_BYTES.confirmation, SCHEMA_BYTES.confirmation + 1],
]) {
  test(`store refuses to commit a ${oversized}-byte ${label} and keeps the previous file readable`, async (t) => {
    const w = await world(t, { owner: null })
    const before = w.store.read()
    await assert.rejects(w.store.change((draft) => { set(draft, ofBytes(oversized)) }), { code: 'store-invalid' })
    const live = w.store.read()
    await w.reopen()
    assert.deepEqual([live, w.store.read()], [before, before], 'a refused change leaves the live state and the file unchanged')
    await w.store.change((draft) => { set(draft, ofBytes(limit)) })
    const accepted = w.store.read()
    await w.reopen()
    assert.deepEqual(w.store.read(), accepted, `a ${limit}-byte ${label} still commits and reopens`)
  })
}

// Store v1 (the previous release) → v2 on open; v1 records in the previous release's shape.
const HOUR_MS = 3_600_000
/** An instant `hours` before the fixture start (the world's clock). */
const ago = (hours) => Date.parse(INSTANT.start) - hours * HOUR_MS
const EXPIRED_COUNT = 3
/** The v1 owner fields v2 keeps; v1 also had pollIntervalSeconds, which migration drops (PUSH: no polling interval). */
const V1_SETTINGS = Object.freeze({ revision: 4, digestTime: '09:00', timeZone: ZONE.utc, digestEnabled: true })
const v1Health = (changes) => ({ watch: 'ready', model: 'idle', failures: 0, nextPollAt: null, nextModelAt: null, lastScanAt: null,
  lastClassificationAt: null, epochChanged: false, ...changes })
const v1State = (changes) => ({ version: VERSION.previous, cursor: null, rows: [], batches: [], lastDigest: null, digestSchedule: null,
  ownerSettings: null, livePlan: null, rules: { instruction: '', revision: 0 }, lastRuleConfirmation: null, health: v1Health(),
  lastImportantAt: null, budget: { date: null, calls: 0 }, ...changes })
const v1Settings = (changes) => ({ ...V1_SETTINGS, pollIntervalSeconds: 45, mode: 'shadow', route: PRIMARY, excerptConsent: true, wakeConsent: true,
  quietHours: { enabled: false, from: '22:00', to: '07:00' }, alwaysWakeSenders: [], ...changes })
const LIVE_V1 = v1Settings({ mode: 'live' })

// TS-07: enabled only for a v1 owner really running Live (mode live, a route, both consents); every other field and the revision kept.
for (const [label, saved, enabled] of [
  ['nothing saved', null, null],
  ['mode off', v1Settings({ mode: 'off' }), false],
  ['mode shadow with both consents', v1Settings(), false],
  ['mode live with a route and both consents', LIVE_V1, true],
  ['mode live without the header (wake) consent', v1Settings({ mode: 'live', wakeConsent: false }), false],
  ['mode live without the excerpt consent', v1Settings({ mode: 'live', excerptConsent: false }), false],
  ['mode live without a route', v1Settings({ mode: 'live', route: null, excerptConsent: false }), false],
]) {
  test('TS-07 migration of v1 owner settings, ' + label + ' → ' + (enabled === null ? 'nothing saved (OFF)' : 'enabled ' + enabled), async (t) => {
    const w = await world(t, { owner: null, stored: v1State({ ownerSettings: saved }) })
    assert.deepEqual(w.store.read().ownerSettings, enabled === null ? null : { ...V1_SETTINGS, enabled, route: saved.route })
    await w.tick()
    assert.equal(w.calls.snapshot.length, enabled ? 1 : 0, 'only an enabled owner connects')
  })
}

test('TS-08 migration drops Shadow rows and batches, moves the Live clocks to the top level, clears privacy health; reopening is identical, the next change writes v2, the next digest reports 3 expired', async (t) => {
  const row = (uid, changes) => ({ email_id: randomUUID(), uid, uidValidity: MAIL.epoch, sender: MAIL.sender, subject: 'Fixture row ' + uid,
    state: 'held', reason: 'ambiguous', discoveredAt: ago(30), heldAt: ago(30), retryAt: null, ...changes })
  const batch = (changes) => ({ id: randomUUID(), kind: 'important', at: ago(26), occurrence: null, text: 'Fixture batch',
    entries: [{ email_id: randomUUID(), held: false, sender: MAIL.sender, subject: 'Fixture entry', reason: 'Clearly important' }], ...changes })
  const kept = row(3, { live: true })
  const liveBatch = batch({ delivery: 'unresolved', attemptedAt: ago(26) })
  // The Live clocks: the last digest was yesterday 09:00 UTC, so today's 09:00 occurrence is due at the fixture start.
  const livePlan = { lastImportantAt: ago(26), lastDispatchAt: ago(26), lastDigest: { date: '2026-02-09', at: ago(27), skipped: false },
    digestSchedule: { zone: ZONE.utc, time: V1_SETTINGS.digestTime, since: ago(240) }, expired: { count: EXPIRED_COUNT, at: ago(25) } }
  const unchanged = { cursor: { uidValidity: MAIL.epoch, uid: 3 }, rules: { instruction: 'Keep the fixture rule', revision: 2 }, budget: { date: '2026-02-09', calls: 5 } }
  const stored = v1State({
    ...unchanged, ownerSettings: LIVE_V1, livePlan, batches: [batch(), liveBatch],
    rows: [row(1), row(2, { live: false, state: 'eligible', reason: 'important', heldAt: undefined, retryAt: undefined, eligibleAt: ago(30) }), kept],
    // Shadow's own clocks, discarded.
    lastImportantAt: ago(2), lastDigest: { date: '2026-02-10', at: ago(3), skipped: true }, digestSchedule: { zone: ZONE.utc, time: V1_SETTINGS.digestTime, since: ago(100) },
    health: v1Health({ model: 'privacy-denied', nextModelAt: ago(0) }),
  })
  const w = await world(t, { owner: null, oldUids: [1, 2, 3], stored })
  const { live, ...keptRow } = kept
  const migrated = w.store.read()
  assert.deepEqual([migrated.version, Object.hasOwn(migrated, 'livePlan'), migrated.rows, migrated.batches], [VERSION.current, false, [keptRow], [liveBatch]],
    'Shadow rows and batches are dropped; rows lose their live flag')
  assert.partialDeepStrictEqual(migrated, { ...unchanged, ...livePlan, ownerSettings: { ...V1_SETTINGS, enabled: true, route: PRIMARY },
    health: { model: 'idle', nextModelAt: null } })
  await w.reopen()
  assert.deepEqual(w.store.read(), migrated, 'reopening gives the identical state')
  await w.tick()
  const written = JSON.parse(await readFile(storeFile(w.directory), 'utf8'))
  assert.deepEqual([written.version, Object.hasOwn(written, 'livePlan')], [VERSION.current, false], 'the next change writes v2')
  const after = w.store.read()
  assert.deepEqual([after.batches.find(({ kind }) => kind === 'digest')?.expiredUnconfirmed, after.expired], [EXPIRED_COUNT, null], 'the first digest reports the 3 expired batches')
  assert.ok(w.sent.some(({ text }) => text.includes('"Expired unconfirmed batches":' + EXPIRED_COUNT)))
})

// TS-09: a malformed record pauses recovery without overwriting the saved bytes.
for (const [label, record] of [
  ['valid JSON but not mail triage state', { synthetic: 'valid JSON but not mail triage state' }],
  ['v1 with an unknown saved mode', v1State({ ownerSettings: v1Settings({ mode: 'turbo' }) })],
  ['v1 with a malformed Live clock', v1State({ livePlan: { lastImportantAt: 'yesterday' } })],
]) {
  test('TS-09 a store record that is ' + label + ' is store-corrupt and its bytes are untouched', async (t) => {
    const directory = temps.make('mail-triage-corrupt-')
    t.after(() => temps.remove(directory))
    const bytes = JSON.stringify(record) + '\n'
    await writeFile(storeFile(directory), bytes)
    await assert.rejects(openShadowStore(directory, MAIL.binding), { code: 'store-corrupt' })
    assert.equal(await readFile(storeFile(directory), 'utf8'), bytes)
  })
}
