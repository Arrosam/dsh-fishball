import assert from 'node:assert/strict'
import { readdir, readFile, writeFile } from 'node:fs/promises'
import { join } from 'node:path'
import { setImmediate } from 'node:timers/promises'
import { test } from 'node:test'
import { normalizeConfig } from '../src/config-values.js'
import { openShadowStore } from '../src/store.js'
import { codedError, gate, INTERVAL, MAIL, VERDICT, world, ZONE } from './fixtures.mjs'

const UID = Object.freeze({ old: 12, fresh: 15, newest: 18 })
const BOUNDARY = 1
const IMPORTANT_DELAY = 15_000
const MAX_RANGE = 200
const MAX_CLASSIFICATIONS = 10
const SERVER_COOLDOWN = 20 * 60_000
const cursor = (uid, uidValidity = MAIL.epoch) => ({ uidValidity, uid })
const bodyUids = (w) => w.calls.body.map(({ uid }) => uid)
const SECOND_MS = 1_000
const FIRST_REVISION = 1
const SCHEMA_BYTES = Object.freeze({ rule: 1_024, confirmation: 256, oversizedConfirmation: 300 })
const MULTIBYTE = '会' // three UTF-8 bytes
// A string of exactly `size` UTF-8 bytes, mostly multibyte so code-unit counts differ from byte counts.
const ofBytes = (size) => MULTIBYTE.repeat(Math.floor(size / Buffer.byteLength(MULTIBYTE))) + 'x'.repeat(size % Buffer.byteLength(MULTIBYTE))
const ownerSettings = (changes) => ({ revision: FIRST_REVISION, mode: 'shadow', route: null, excerptConsent: false, wakeConsent: false,
  pollIntervalSeconds: INTERVAL.standard / SECOND_MS, digestTime: '09:00', timeZone: ZONE.utc, ...changes })
const watchHealth = ({ watch, failures, nextPollAt }) => ({ watch, failures, nextPollAt })

test('default mode is Shadow; explicit Off never touches mailbox or model', async (t) => {
  assert.equal(normalizeConfig({}).mode, 'shadow')
  const w = await world(t, { config: { mode: 'off' }, oldUids: [UID.old] })
  await w.tick()
  const s = await w.after()
  assert.equal(s.mode, 'off')
  assert.equal(s.cursor, null)
  assert.deepEqual(s.batches, [])
  for (const calls of Object.values(w.calls)) assert.deepEqual(calls, [])
})

test('first attach records UIDNEXT − 1 without scanning old mail', async (t) => {
  const w = await world(t, { oldUids: [UID.old] })
  const first = await w.tick()
  assert.deepEqual(first.cursor, cursor(UID.old))
  assert.equal(w.calls.snapshot.length, 1, 'first tick polls now')
  assert.deepEqual(w.calls.headers, [])
  assert.deepEqual(w.calls.body, [])
  assert.deepEqual(w.calls.classify, [])
  w.add(UID.fresh)
  const next = await w.after()
  assert.deepEqual(next.cursor, cursor(UID.fresh))
  assert.deepEqual(w.calls.headers.map(({ from, to }) => [from, to]), [[UID.old + 1, UID.fresh]])
  assert.deepEqual(bodyUids(w), [UID.fresh])
  assert.equal(next.counts.routine, 1)
})

for (const [name, interval, config] of [
  ['default 30 seconds', INTERVAL.standard, {}],
  ['configured 65 seconds', INTERVAL.custom, { pollIntervalSeconds: INTERVAL.custom / 1000 }],
]) {
  test(`poll cadence: ${name}; due boundary inclusive and no burst after a gap`, async (t) => {
    const w = await world(t, { config })
    await w.tick()
    await w.after(interval - BOUNDARY)
    assert.equal(w.calls.snapshot.length, 1)
    await w.after(BOUNDARY)
    assert.equal(w.calls.snapshot.length, 2)
    await w.after(interval * 5)
    await w.tick()
    assert.equal(w.calls.snapshot.length, 3, 'reconcile once, without replaying missed ticks')
  })
}

test('simultaneous due ticks cannot overlap a mailbox scan', { timeout: 5_000 }, async (t) => {
  const w = await world(t)
  const slow = gate()
  w.mailbox.onSnapshot = () => slow.hold()
  const first = w.tick()
  let rest = []
  try {
    await Promise.race([
      slow.entered,
      first.then(() => assert.fail('due tick completed without entering the snapshot')),
    ])
    rest = [w.tick(), w.after(INTERVAL.standard * 2)]
    await setImmediate()
    assert.equal(w.calls.snapshot.length, 1, 'only one in-flight poll even after another deadline')
  } finally {
    slow.release()
    await Promise.all([first, ...rest])
  }
})

test('only one writer can open a store for the same binding', async (t) => {
  const w = await world(t)
  await assert.rejects(async () => {
    const overlap = await openShadowStore(w.directory, MAIL.binding)
    await overlap.close()
  }, { code: 'store-busy' })
  await w.reopen()
  assert.deepEqual((await w.tick()).cursor, cursor(0), 'closing releases the writer')
})

test('a syntactically valid but malformed store pauses recovery without overwriting saved bytes', async (t) => {
  const w = await world(t, { oldUids: [UID.old] })
  await w.tick()
  await w.close()
  const paths = await readdir(w.directory, { recursive: true, withFileTypes: true })
  const [file, ...rest] = paths.filter((entry) => entry.isFile())
  assert.ok(file && rest.length === 0, 'fixture locates the persisted store after close')
  const path = join(file.parentPath, file.name)
  const malformed = '{"synthetic":"valid JSON but not mail triage state"}\n'
  await writeFile(path, malformed)
  await assert.rejects(w.reopen(), { code: 'store-corrupt' })
  assert.equal(await readFile(path, 'utf8'), malformed)
  assert.equal(w.calls.snapshot.length, 1, 'must not start from a new watermark')
})

test('bounded discovery and classification preserve the durable pending queue across restart', async (t) => {
  const w = await world(t)
  await w.tick()
  for (let uid = 1; uid <= MAX_CLASSIFICATIONS + BOUNDARY; uid++) w.add(uid)
  w.add(MAX_RANGE + BOUNDARY)
  const scanned = await w.after()
  assert.equal(w.calls.classify.length, MAX_CLASSIFICATIONS)
  assert.ok(scanned.cursor.uid >= MAX_CLASSIFICATIONS + BOUNDARY, 'discovery gets ahead of classification')
  assert.ok(scanned.counts.pending > 0, 'unclassified discovered UIDs are durable work')
  await w.reopen()
  const restored = await w.after()
  assert.deepEqual(restored.cursor, cursor(MAX_RANGE + BOUNDARY))
  assert.equal(restored.counts.pending, 0)
  assert.equal(restored.counts.routine, MAX_CLASSIFICATIONS + 2)
  assert.ok(w.calls.headers.length >= 2, 'a range over the maximum is paged')
  assert.ok(w.calls.headers.every(({ from, to }) => to - from + 1 <= MAX_RANGE))
  assert.equal(new Set(bodyUids(w)).size, w.calls.body.length, 'restart does not reclassify routine records')
})

test('snapshot bounds discovery: arrivals during a fetch do not advance its cursor', async (t) => {
  const w = await world(t, { oldUids: [UID.old] })
  await w.tick()
  w.add(UID.fresh)
  w.mailbox.onHeaders = ({ matching }) => {
    w.add(UID.newest)
    // A response outside the captured range cannot create work in this scan.
    return [...matching, w.mailbox.entries.get(UID.newest).header]
  }
  const scanned = await w.after()
  assert.deepEqual(scanned.cursor, cursor(UID.fresh))
  assert.deepEqual(bodyUids(w), [UID.fresh])
  w.mailbox.onHeaders = null
  const reconciled = await w.after()
  assert.deepEqual(reconciled.cursor, cursor(UID.newest))
  assert.deepEqual(bodyUids(w), [UID.fresh, UID.newest])
})

test('failed enumeration commits no frontier; recovery after reopen backfills retained UIDs once', async (t) => {
  const w = await world(t, { oldUids: [UID.old] })
  await w.tick()
  w.add(UID.fresh)
  w.mailbox.onHeaders = () => { throw codedError('transient') }
  const failed = await w.after()
  assert.deepEqual(failed.cursor, cursor(UID.old), 'no durable progress past failed enumeration')
  assert.deepEqual(bodyUids(w), [])
  w.mailbox.onHeaders = null
  w.add(UID.newest)
  await w.reopen()
  const resumed = await w.after(Math.max(0, failed.health.nextPollAt - w.now()))
  assert.deepEqual(resumed.cursor, cursor(UID.newest))
  assert.deepEqual(bodyUids(w), [UID.fresh, UID.newest])
  await w.reopen()
  assert.deepEqual((await w.tick()).cursor, cursor(UID.newest))
  assert.deepEqual(bodyUids(w), [UID.fresh, UID.newest], 'settled work is not billed a second time')
})

test('repeated headers for the same UID are classified and recorded only once across restart', async (t) => {
  const w = await world(t)
  await w.tick()
  w.add(UID.fresh, { answer: VERDICT.match })
  w.mailbox.onHeaders = ({ matching }) => [...matching, ...matching]
  const s = await w.after()
  assert.equal(s.counts.eligible, 1)
  const recorded = await w.after(IMPORTANT_DELAY)
  assert.equal(recorded.batches.length, 1)
  assert.equal(recorded.batches[0].entries.length, 1)
  const [batch] = recorded.batches
  await w.reopen()
  assert.deepEqual((await w.after()).batches, [batch])
  assert.deepEqual(bodyUids(w), [UID.fresh])
})

test('UIDVALIDITY change does not reuse cursor or lookup identity even for the same UID', async (t) => {
  const w = await world(t)
  await w.tick()
  const oldSubject = w.add(UID.fresh, { subject: 'old-epoch decision', answer: VERDICT.important })
  await w.after()
  const old = await w.after(IMPORTANT_DELAY)
  const { email_id: oldId } = old.batches[0].entries[0]
  w.replaceEpoch()
  const newSubject = w.add(UID.fresh, { subject: 'new-epoch decision', answer: VERDICT.important })
  const changed = await w.after()
  assert.deepEqual(changed.cursor, cursor(UID.fresh, MAIL.replacementEpoch))
  assert.ok(changed.health.epochChanged, 'surface the epoch change')
  const next = await w.after(INTERVAL.standard * 3)
  const newEntry = next.batches.flatMap((b) => b.entries).find((e) => e.subject === newSubject)
  assert.ok(newEntry, 'fresh epoch mail must not be suppressed by the old UID')
  assert.notEqual(newEntry.email_id, oldId)
  const prior = await w.shadow.lookup(oldId)
  const latest = await w.shadow.lookup(newEntry.email_id)
  assert.deepEqual([prior?.subject, prior?.uidValidity], [oldSubject, MAIL.epoch])
  assert.deepEqual([latest?.subject, latest?.uidValidity], [newSubject, MAIL.replacementEpoch])
  assert.deepEqual(w.calls.body.map((b) => [b.epoch, b.uid]), [[MAIL.epoch, UID.fresh], [MAIL.replacementEpoch, UID.fresh]])
})

test('transient poll failures cool down, then return to configured cadence on success', async (t) => {
  const w = await world(t)
  w.mailbox.onSnapshot = () => { throw codedError('transient') }
  const failed = await w.tick()
  assert.ok(Number.isFinite(failed.health.nextPollAt) && failed.health.nextPollAt > w.now())
  await w.after(failed.health.nextPollAt - w.now() - BOUNDARY)
  assert.equal(w.calls.snapshot.length, 1)
  w.mailbox.onSnapshot = null
  const recovered = await w.after(BOUNDARY)
  assert.equal(w.calls.snapshot.length, 2)
  assert.equal(recovered.health.nextPollAt, w.now() + INTERVAL.standard)
  assert.doesNotMatch(JSON.stringify(failed.health), /PRIVATE_SYNTHETIC_PROVIDER_DIAGNOSTIC/)
})

test('Gmail throttle honors the longer retry hint, persists across reopen and interval change', async (t) => {
  const w = await world(t)
  await w.tick()
  w.mailbox.onSnapshot = () => { throw codedError('rate-limited', { retryAfterMs: SERVER_COOLDOWN }) }
  const throttled = await w.after()
  const deadline = throttled.health.nextPollAt
  assert.ok(Number.isFinite(deadline) && deadline >= w.now() + SERVER_COOLDOWN)
  w.mailbox.onSnapshot = null
  w.add(UID.fresh)
  await w.reopen({ pollIntervalSeconds: INTERVAL.custom / 1000 })
  await w.tick()
  await w.after(deadline - w.now() - BOUNDARY)
  assert.equal(w.calls.snapshot.length, 2, 'reopening must not bypass Gmail backoff')
  const recovered = await w.after(BOUNDARY)
  assert.equal(w.calls.snapshot.length, 3)
  assert.deepEqual(recovered.cursor, cursor(UID.fresh))
  assert.equal(recovered.health.nextPollAt, w.now() + INTERVAL.custom)
})

for (const [label, changes] of [
  ['Off', { mode: 'off' }],
  ['a poll interval change', { pollIntervalSeconds: INTERVAL.custom / SECOND_MS }],
]) {
  test(`owner saving ${label} during a pending snapshot neither advances the cursor nor records a watch failure`, { timeout: 5_000 }, async (t) => {
    const w = await world(t, { oldUids: [UID.old] })
    await w.tick()
    const before = w.store.read()
    w.add(UID.fresh)
    const slow = gate()
    w.mailbox.onSnapshot = () => { w.mailbox.onSnapshot = null; return slow.hold() }
    const poll = w.after()
    try {
      await slow.entered
      // The same commit + notification the runtime performs for an owner Save.
      await w.store.change((draft) => { draft.ownerSettings = ownerSettings(changes) })
      await w.shadow.settingsChanged()
    } finally { slow.release() }
    await poll
    if (changes.mode === 'off') assert.deepEqual(w.calls.headers, [], 'Off stops fetching even when saved mid-poll')
    const after = w.store.read()
    assert.deepEqual(after.cursor, before.cursor, 'an invalidated poll commits no frontier')
    assert.deepEqual(watchHealth(after.health), watchHealth(before.health), 'an invalidated poll is not a provider failure')
  })
}

for (const [label, set, limit, oversized] of [
  ['rule instruction', (draft, value) => { draft.rules.instruction = value }, SCHEMA_BYTES.rule, SCHEMA_BYTES.rule + 1],
  ['rule confirmation marker', (draft, value) => { draft.lastRuleConfirmation = value }, SCHEMA_BYTES.confirmation, SCHEMA_BYTES.oversizedConfirmation],
]) {
  test(`store refuses to commit a ${oversized}-byte ${label} and keeps the previous file readable`, async (t) => {
    const w = await world(t)
    await w.tick()
    const before = w.store.read()
    await assert.rejects(w.store.change((draft) => { set(draft, ofBytes(oversized)) }), { code: 'store-invalid' })
    assert.deepEqual(w.store.read(), before, 'a refused change leaves the live state unchanged')
    await w.reopen()
    assert.deepEqual(w.store.read(), before, 'the file still holds the previous readable state')
    await w.store.change((draft) => { set(draft, ofBytes(limit)) })
    const accepted = w.store.read()
    await w.reopen()
    assert.deepEqual(w.store.read(), accepted, `a ${limit}-byte ${label} still commits and reopens`)
  })
}
