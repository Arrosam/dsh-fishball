import assert from 'node:assert/strict'
import { test } from 'node:test'
import { setImmediate } from 'node:timers/promises'
import { normalizeConfig } from '../src/config-values.js'
import { codedError, gate, INTERVAL, MAIL, ownerSettings, SECOND_MS, VERDICT, world } from './fixtures.mjs'

const UID = Object.freeze({ old: 12, fresh: 15, newest: 18 })
const BOUNDARY = 1
const IMPORTANT_DELAY = 15_000
const MAX_RANGE = 200
const MAX_CLASSIFICATIONS = 10
const SERVER_COOLDOWN = 20 * 60_000
const cursor = (uid, uidValidity = MAIL.epoch) => ({ uidValidity, uid })
const bodyUids = (w) => w.calls.body.map(({ uid }) => uid)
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
  assert.deepEqual([w.calls.headers, w.calls.body, w.calls.classify], [[], [], []])
  w.add(UID.fresh)
  const next = await w.after()
  assert.deepEqual(next.cursor, cursor(UID.fresh))
  assert.deepEqual(w.calls.headers.map(({ from, to }) => [from, to]), [[UID.old + 1, UID.fresh]])
  assert.deepEqual(bodyUids(w), [UID.fresh])
  assert.equal(next.counts.routine, 1)
})

for (const [name, interval, config] of [
  ['default 30 seconds', INTERVAL.standard, {}],
  ['configured 65 seconds', INTERVAL.custom, { pollIntervalSeconds: INTERVAL.custom / SECOND_MS }],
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
    await slow.entered
    rest = [w.tick(), w.after(INTERVAL.standard * 2)]
    await setImmediate()
    assert.equal(w.calls.snapshot.length, 1, 'only one in-flight poll even after another deadline')
  } finally {
    slow.release()
    await Promise.all([first, ...rest])
  }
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
  assert.equal((await w.after()).counts.eligible, 1)
  const recorded = await w.after(IMPORTANT_DELAY)
  assert.equal(recorded.batches.length, 1)
  assert.equal(recorded.batches[0].entries.length, 1)
  const [batch] = recorded.batches
  await w.reopen()
  assert.deepEqual((await w.after()).batches, [batch])
  assert.deepEqual(bodyUids(w), [UID.fresh])
})

test('UIDVALIDITY change does not reuse cursor or record identity even for the same UID', async (t) => {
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
  const record = (id) => w.rows().find(({ email_id }) => email_id === id)
  assert.deepEqual([record(oldId)?.subject, record(oldId)?.uidValidity], [oldSubject, MAIL.epoch])
  assert.deepEqual([record(newEntry.email_id)?.subject, record(newEntry.email_id)?.uidValidity], [newSubject, MAIL.replacementEpoch])
  assert.deepEqual(w.calls.body.map((b) => [b.epoch, b.uid]), [[MAIL.epoch, UID.fresh], [MAIL.replacementEpoch, UID.fresh]])
})

test('an epoch change between discovery and body read never sends the replacement message to the model', async (t) => {
  const w = await world(t, { oldUids: [UID.old] })
  await w.tick()
  w.add(UID.fresh)
  const replacement = 'SYNTHETIC_REPLACEMENT_BODY_5521'
  w.mailbox.onHeaders = ({ matching }) => {
    // The server recycles the same UID under a new UIDVALIDITY before the body is fetched.
    w.replaceEpoch()
    w.add(UID.fresh, { body: { text: replacement, truncated: false } })
    return matching
  }
  await w.after()
  assert.deepEqual(w.calls.body.map((b) => [b.epoch, b.uid]), [[MAIL.epoch, UID.fresh]], 'the body read asks for the discovered epoch')
  assert.ok(w.calls.classify.every(({ mail }) => !mail.body.includes(replacement)), 'no replacement body reaches the model')
  assert.deepEqual(w.rows().map(({ uidValidity, uid, state, reason }) => [uidValidity, uid, state, reason]),
    [[MAIL.epoch, UID.fresh, 'held', 'epoch-changed']])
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
  await w.reopen({ pollIntervalSeconds: INTERVAL.custom / SECOND_MS })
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
      await w.save(ownerSettings(changes))
    } finally { slow.release() }
    await poll
    if (changes.mode === 'off') assert.deepEqual(w.calls.headers, [], 'Off stops fetching even when saved mid-poll')
    const after = w.store.read()
    assert.deepEqual(after.cursor, before.cursor, 'an invalidated poll commits no frontier')
    assert.deepEqual(watchHealth(after.health), watchHealth(before.health), 'an invalidated poll is not a provider failure')
  })
}
