import assert from 'node:assert/strict'
import { test } from 'node:test'
import { setImmediate } from 'node:timers/promises'
import { attachedWorld, codedError, gate, INTERVAL, MAIL, SECOND_MS, VERDICT, world } from './fixtures.mjs'

const UID = Object.freeze({ old: 12, fresh: 15, newest: 18 })
const BOUNDARY = 1
const IMPORTANT_DELAY = 15_000
const MAX_RANGE = 200
const MAX_CLASSIFICATIONS = 10
const SERVER_COOLDOWN = 20 * 60_000
const CUSTOM = Object.freeze({ pollIntervalSeconds: INTERVAL.custom / SECOND_MS })
const cursor = (uid, uidValidity = MAIL.epoch) => ({ uidValidity, uid })
const bodyUids = (w) => w.calls.body.map(({ uid }) => uid)
const bodyKeys = (w) => w.calls.body.map((b) => [b.epoch, b.uid])
const watchHealth = ({ watch, failures, nextPollAt }) => ({ watch, failures, nextPollAt })

test('first attach records UIDNEXT − 1 without scanning old mail', async (t) => {
  const w = await world(t, { oldUids: [UID.old] })
  assert.deepEqual((await w.tick()).cursor, cursor(UID.old))
  assert.deepEqual([w.calls.snapshot.length, w.calls.headers, w.calls.body, w.calls.classify], [1, [], [], []], 'first tick polls now')
  w.add(UID.fresh)
  const next = await w.after()
  assert.deepEqual([next.cursor, w.calls.headers.map(({ from, to }) => [from, to]), bodyUids(w), next.counts.routine],
    [cursor(UID.fresh), [[UID.old + 1, UID.fresh]], [UID.fresh], 1])
})

for (const [name, interval, owner] of [['default 30 seconds', INTERVAL.standard, {}], ['saved 65 seconds', INTERVAL.custom, CUSTOM]]) {
  test(`poll cadence: ${name}; due boundary inclusive and no burst after a gap`, async (t) => {
    const w = await attachedWorld(t, { owner })
    const polls = []
    for (const ms of [interval - BOUNDARY, BOUNDARY, interval * 5, 0]) { await w.after(ms); polls.push(w.calls.snapshot.length) }
    assert.deepEqual(polls, [1, 2, 3, 3], 'reconcile once, without replaying missed ticks')
  })
}

test('simultaneous due ticks cannot overlap a mailbox scan', { timeout: 5_000 }, async (t) => {
  const w = await world(t)
  const slow = gate()
  w.mailbox.onSnapshot = () => slow.hold()
  const first = w.tick()
  await slow.entered
  const rest = [w.tick(), w.after(INTERVAL.standard * 2)]
  await setImmediate()
  const polls = w.calls.snapshot.length
  slow.release()
  await Promise.all([first, ...rest])
  assert.equal(polls, 1, 'only one in-flight poll even after another deadline')
})

test('bounded discovery and classification preserve the durable pending queue across restart', async (t) => {
  const w = await attachedWorld(t)
  for (let uid = 1; uid <= MAX_CLASSIFICATIONS + BOUNDARY; uid++) w.add(uid)
  w.add(MAX_RANGE + BOUNDARY)
  const scanned = await w.after()
  assert.equal(w.calls.classify.length, MAX_CLASSIFICATIONS)
  assert.ok(scanned.cursor.uid >= MAX_CLASSIFICATIONS + BOUNDARY && scanned.counts.pending > 0, 'discovery gets ahead of classification; the rest is durable work')
  await w.reopen()
  const restored = await w.after()
  assert.deepEqual([restored.cursor, restored.counts.pending, restored.counts.routine], [cursor(MAX_RANGE + BOUNDARY), 0, MAX_CLASSIFICATIONS + 2])
  assert.ok(w.calls.headers.length >= 2 && w.calls.headers.every(({ from, to }) => to - from + 1 <= MAX_RANGE), 'a range over the maximum is paged')
  assert.equal(new Set(bodyUids(w)).size, w.calls.body.length, 'restart does not reclassify routine records')
})

test('snapshot bounds discovery: arrivals during a fetch do not advance its cursor', async (t) => {
  const w = await attachedWorld(t, { oldUids: [UID.old] })
  w.add(UID.fresh)
  w.mailbox.onHeaders = ({ matching }) => {
    w.add(UID.newest)
    // A response outside the captured range cannot create work in this scan.
    return [...matching, w.mailbox.entries.get(UID.newest).header]
  }
  assert.deepEqual([(await w.after()).cursor, bodyUids(w)], [cursor(UID.fresh), [UID.fresh]])
  w.mailbox.onHeaders = null
  assert.deepEqual([(await w.after()).cursor, bodyUids(w)], [cursor(UID.newest), [UID.fresh, UID.newest]])
})

test('failed enumeration commits no frontier; recovery after reopen backfills retained UIDs once', async (t) => {
  const w = await attachedWorld(t, { oldUids: [UID.old] })
  w.add(UID.fresh)
  w.mailbox.onHeaders = () => { throw codedError('transient') }
  const failed = await w.after()
  assert.deepEqual([failed.cursor, bodyUids(w)], [cursor(UID.old), []], 'no durable progress past failed enumeration')
  w.mailbox.onHeaders = null
  w.add(UID.newest)
  await w.reopen()
  const resumed = await w.after(Math.max(0, failed.health.nextPollAt - w.now()))
  assert.deepEqual([resumed.cursor, bodyUids(w)], [cursor(UID.newest), [UID.fresh, UID.newest]])
  await w.reopen()
  assert.deepEqual([(await w.tick()).cursor, bodyUids(w)], [cursor(UID.newest), [UID.fresh, UID.newest]], 'settled work is not billed a second time')
})

test('repeated headers for the same UID are classified and recorded only once across restart', async (t) => {
  const w = await attachedWorld(t)
  w.add(UID.fresh, { answer: VERDICT.match })
  w.mailbox.onHeaders = ({ matching }) => [...matching, ...matching]
  assert.equal((await w.after()).counts.eligible, 1)
  const { batches } = await w.after(IMPORTANT_DELAY)
  assert.deepEqual([batches.length, batches[0].entries.length], [1, 1])
  await w.reopen()
  assert.deepEqual([(await w.after()).batches, bodyUids(w)], [batches, [UID.fresh]])
})

test('UIDVALIDITY change does not reuse cursor or record identity even for the same UID', async (t) => {
  const w = await attachedWorld(t)
  const oldSubject = w.add(UID.fresh, { subject: 'old-epoch decision', answer: VERDICT.important })
  await w.after()
  const { email_id: oldId } = (await w.after(IMPORTANT_DELAY)).batches[0].entries[0]
  w.replaceEpoch()
  const newSubject = w.add(UID.fresh, { subject: 'new-epoch decision', answer: VERDICT.important })
  const changed = await w.after()
  assert.deepEqual([changed.cursor, changed.health.epochChanged], [cursor(UID.fresh, MAIL.replacementEpoch), true], 'surface the epoch change')
  const next = await w.after(INTERVAL.standard * 3)
  const newEntry = next.batches.flatMap((b) => b.entries).find((e) => e.subject === newSubject)
  assert.ok(newEntry && newEntry.email_id !== oldId, 'fresh epoch mail must not be suppressed by the old UID')
  const record = (id) => w.rows().filter(({ email_id }) => email_id === id).map(({ subject, uidValidity }) => [subject, uidValidity])
  assert.deepEqual([record(oldId), record(newEntry.email_id)], [[[oldSubject, MAIL.epoch]], [[newSubject, MAIL.replacementEpoch]]])
  assert.deepEqual(bodyKeys(w), [[MAIL.epoch, UID.fresh], [MAIL.replacementEpoch, UID.fresh]])
})

test('an epoch change between discovery and body read never sends the replacement message to the model', async (t) => {
  const w = await attachedWorld(t, { oldUids: [UID.old] })
  w.add(UID.fresh)
  const replacement = 'SYNTHETIC_REPLACEMENT_BODY_5521'
  w.mailbox.onHeaders = ({ matching }) => {
    // The server recycles the same UID under a new UIDVALIDITY before the body is fetched.
    w.replaceEpoch()
    w.add(UID.fresh, { body: { text: replacement, truncated: false } })
    return matching
  }
  await w.after()
  assert.deepEqual(bodyKeys(w), [[MAIL.epoch, UID.fresh]], 'the body read asks for the discovered epoch')
  assert.ok(w.calls.classify.every(({ mail }) => !mail.body.includes(replacement)), 'no replacement body reaches the model')
  assert.deepEqual(w.rows().map(({ uidValidity, uid, state, reason }) => [uidValidity, uid, state, reason]), [[MAIL.epoch, UID.fresh, 'held', 'epoch-changed']])
})

test('transient poll failures cool down, then return to configured cadence on success', async (t) => {
  const w = await world(t)
  w.mailbox.onSnapshot = () => { throw codedError('transient') }
  const failed = await w.tick()
  assert.ok(Number.isFinite(failed.health.nextPollAt) && failed.health.nextPollAt > w.now())
  assert.doesNotMatch(JSON.stringify(failed.health), /PRIVATE_SYNTHETIC_PROVIDER_DIAGNOSTIC/)
  await w.after(failed.health.nextPollAt - w.now() - BOUNDARY)
  assert.equal(w.calls.snapshot.length, 1)
  w.mailbox.onSnapshot = null
  const recovered = await w.after(BOUNDARY)
  assert.deepEqual([w.calls.snapshot.length, recovered.health.nextPollAt], [2, w.now() + INTERVAL.standard])
})

test('Gmail throttle honors the longer retry hint, persists across reopen and interval change', async (t) => {
  const w = await attachedWorld(t)
  w.mailbox.onSnapshot = () => { throw codedError('rate-limited', { retryAfterMs: SERVER_COOLDOWN }) }
  const deadline = (await w.after()).health.nextPollAt
  assert.ok(Number.isFinite(deadline) && deadline >= w.now() + SERVER_COOLDOWN)
  w.mailbox.onSnapshot = null
  w.add(UID.fresh)
  await w.set(CUSTOM)
  await w.reopen()
  await w.tick()
  await w.after(deadline - w.now() - BOUNDARY)
  assert.equal(w.calls.snapshot.length, 2, 'reopening must not bypass Gmail backoff')
  const recovered = await w.after(BOUNDARY)
  assert.deepEqual([w.calls.snapshot.length, recovered.cursor, recovered.health.nextPollAt], [3, cursor(UID.fresh), w.now() + INTERVAL.custom])
})

for (const [label, changes] of [['OFF', { enabled: false }], ['a poll interval change', CUSTOM]]) {
  test(`owner saving ${label} during a pending snapshot neither advances the cursor nor records a watch failure`, { timeout: 5_000 }, async (t) => {
    const w = await attachedWorld(t, { oldUids: [UID.old] })
    const before = w.store.read()
    w.add(UID.fresh)
    const slow = gate()
    w.mailbox.onSnapshot = () => { w.mailbox.onSnapshot = null; return slow.hold() }
    const poll = w.after()
    try {
      await slow.entered
      await w.set(changes)
    } finally { slow.release() }
    await poll
    if (changes.enabled === false) assert.deepEqual(w.calls.headers, [], 'OFF stops fetching even when saved mid-poll')
    const after = w.store.read()
    assert.deepEqual([after.cursor, watchHealth(after.health)], [before.cursor, watchHealth(before.health)], 'an invalidated poll commits no frontier and is not a provider failure')
  })
}
