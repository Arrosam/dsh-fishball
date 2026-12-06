import assert from 'node:assert/strict'
import { test } from 'node:test'
import { setImmediate } from 'node:timers/promises'
import { attachedWorld, codedError, gate, INTERVAL, MAIL, VERDICT, world } from './fixtures.mjs'

const UID = Object.freeze({ old: 12, fresh: 15, newest: 18 })
const BOUNDARY = 1
const IMPORTANT_DELAY = 15_000
const MAX_RANGE = 200
const MAX_CLASSIFICATIONS = 10
const SERVER_COOLDOWN = 20 * 60_000
const HOUR_MS = 3_600_000
/** Reconnect backoff: exponential from a 30 s base, capped at 15 min; enough failed attempts to reach the cap. */
const BACKOFF = Object.freeze({ baseMs: 30_000, capMs: 900_000, attempts: 8 })
const IDLE = Object.freeze({ nextTickAt: null, nextPollAt: null })
const DIAGNOSTIC = /PRIVATE_SYNTHETIC_PROVIDER_DIAGNOSTIC/
const cursor = (uid, uidValidity = MAIL.epoch) => ({ uidValidity, uid })
const bodyUids = (w) => w.calls.body.map(({ uid }) => uid)
const bodyKeys = (w) => w.calls.body.map((b) => [b.epoch, b.uid])
const watchHealth = ({ watch, failures, nextPollAt }) => ({ watch, failures, nextPollAt })
/** The watcher's timers: no polling timer while connected and idle (nothing else due). */
const timers = (w) => { const { nextTickAt, health } = w.shadow.status(); return { nextTickAt, nextPollAt: health.nextPollAt } }

// PUSH: [server offers IDLE, health.watch] — mail is read when announced, never on a timer, also without IDLE (imapflow's NOOP check).
for (const [push, watch] of [[true, 'ready'], [false, 'no-idle']]) {
  test('PUSH ' + watch + ': the first connect records UIDNEXT − 1 without scanning old mail; new mail is read when announced with no clock advance; nothing is due while idle; a repeated EXISTS reads nothing twice; a restart catches up', async (t) => {
    const w = await world(t, { owner: { digestEnabled: false }, oldUids: [UID.old] })
    w.mailbox.push = push
    const attached = await w.tick()
    assert.deepEqual([attached.health.watch, attached.cursor, w.calls.headers, w.calls.body], [watch, cursor(UID.old), [], []])
    assert.deepEqual(timers(w), IDLE, 'connected and idle: no polling timer')
    await w.after(HOUR_MS)
    assert.equal(w.calls.snapshot.length, 1, 'time alone never reads the mailbox')
    w.add(UID.fresh)
    assert.ok(w.shadow.status().nextTickAt <= w.now(), 'an announcement makes the next tick due now')
    await w.tick()
    assert.deepEqual([w.calls.headers.map(({ from, to }) => [from, to]), bodyUids(w), timers(w)], [[[UID.old + 1, UID.fresh]], [UID.fresh], IDLE])
    w.shadow.mailChanged?.()
    await w.tick()
    assert.deepEqual(bodyUids(w), [UID.fresh], 'a repeated EXISTS reads nothing twice')
    await w.close()
    w.add(UID.newest)
    await w.reopen()
    await w.tick()
    assert.deepEqual(bodyUids(w), [UID.fresh, UID.newest], 'a restart catches up from the cursor')
  })
}

test('PUSH more than 200 new UIDs are read in consecutive passes without another arrival or clock advance; classification (10 a tick) lags as durable pending work, due at once until done, that a restart resumes, never classifying twice', async (t) => {
  const w = await attachedWorld(t, { owner: { digestEnabled: false } })
  const last = 2 * MAX_RANGE + BOUNDARY
  for (let uid = 1; uid <= last; uid++) w.add(uid)
  for (let pass = 0; pass < 3 && w.store.read().cursor.uid < last; pass++) {
    if (pass) assert.ok(w.shadow.status().nextTickAt <= w.now(), 'a catch-up pass is due at once')
    await w.tick()
  }
  assert.deepEqual(w.store.read().cursor, cursor(last))
  assert.ok(w.calls.headers.every(({ from, to }) => to - from + 1 <= MAX_RANGE), 'each pass reads at most 200 UIDs')
  const pending = () => w.rows().filter(({ state }) => state === 'pending').length
  const queued = pending()
  await w.reopen()
  await w.tick()
  assert.deepEqual([pending(), new Set(bodyUids(w)).size], [queued - MAX_CLASSIFICATIONS, w.calls.body.length], 'the durable queue resumes; nothing is classified twice')
  for (let pass = 0; pending() && pass < last; pass++) {
    assert.ok(w.shadow.status().nextTickAt <= w.now(), 'pending work beyond one pass is due at once, with no arrival')
    await w.tick()
  }
  assert.deepEqual([pending(), timers(w)], [0, IDLE], 'all classified: idle again')
})

test('ticks during a mailbox scan (an arrival announced meanwhile) cannot overlap it', { timeout: 5_000 }, async (t) => {
  const w = await world(t)
  const slow = gate()
  w.mailbox.onSnapshot = () => slow.hold()
  const first = w.tick()
  await slow.entered
  w.add(UID.fresh)
  const rest = [w.tick(), w.after(INTERVAL.standard * 2)]
  await setImmediate()
  const scans = w.calls.snapshot.length
  slow.release()
  await Promise.all([first, ...rest])
  assert.equal(scans, 1, 'only one in-flight scan')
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

test('PUSH a dropped connection reconnects with exponential backoff (30 s base, 15 min cap, BVA at the retry), then catches up once', async (t) => {
  const w = await attachedWorld(t, { owner: { digestEnabled: false } })
  w.add(UID.fresh)
  await w.tick()
  w.drop()
  w.add(UID.newest) // arrives while the connection is down: nobody announces it
  const delays = []
  for (let attempt = 0; attempt < BACKOFF.attempts; attempt++, w.elapse(BOUNDARY)) {
    const { health, cursor: at } = await w.tick()
    w.shadow.mailChanged() // a drop or arrival announced during the backoff does not bring the retry forward
    assert.deepEqual([w.shadow.status().nextTickAt, at, DIAGNOSTIC.test(JSON.stringify(health))], [health.nextPollAt, cursor(UID.fresh), false], 'the next tick is the retry')
    delays.push(health.nextPollAt - w.now())
    const attempts = w.calls.snapshot.length
    await w.after(health.nextPollAt - w.now() - BOUNDARY)
    assert.equal(w.calls.snapshot.length, attempts, 'no reconnect before the retry time')
  }
  assert.ok(delays.every((ms, i) => ms >= BACKOFF.baseMs && ms <= BACKOFF.capMs && (i === 0 || ms >= delays[i - 1])), 'exponential, capped: ' + delays)
  assert.equal(delays.at(-1), BACKOFF.capMs)
  w.mailbox.down = false
  const recovered = await w.tick()
  assert.deepEqual([recovered.cursor, bodyUids(w), recovered.health.watch, timers(w)], [cursor(UID.newest), [UID.fresh, UID.newest], 'ready', IDLE],
    'reconnected: the mail that arrived meanwhile is read once, then idle again')
})

test('Gmail throttle honors the longer retry hint, persists across reopen and holds pending work (no immediate tick) until then', async (t) => {
  const w = await attachedWorld(t)
  for (let uid = 1; uid <= MAX_CLASSIFICATIONS + BOUNDARY; uid++) w.add(uid)
  await w.tick() // one pass leaves one mail pending
  w.mailbox.onSnapshot = () => { throw codedError('rate-limited', { retryAfterMs: SERVER_COOLDOWN }) }
  w.add(UID.fresh)
  const deadline = (await w.after()).health.nextPollAt
  assert.ok(Number.isFinite(deadline) && deadline >= w.now() + SERVER_COOLDOWN)
  assert.equal(w.shadow.status().nextTickAt, deadline, 'the Inbox cannot be read: pending work waits for the throttle')
  w.mailbox.onSnapshot = null
  await w.reopen()
  await w.tick()
  await w.after(deadline - w.now() - BOUNDARY)
  assert.equal(w.calls.snapshot.length, 3, 'reopening must not bypass Gmail backoff')
  const recovered = await w.after(BOUNDARY)
  assert.deepEqual([w.calls.snapshot.length, recovered.cursor, recovered.health.nextPollAt], [4, cursor(UID.fresh), null])
})

for (const [label, changes] of [['OFF', { enabled: false }], ['a model timeout change', { modelTimeoutSeconds: 300 }]]) {
  test(`owner saving ${label} during a pending snapshot neither advances the cursor nor records a watch failure`, { timeout: 5_000 }, async (t) => {
    const w = await attachedWorld(t, { oldUids: [UID.old] })
    const before = w.store.read()
    w.add(UID.fresh)
    const slow = gate()
    w.mailbox.onSnapshot = () => { w.mailbox.onSnapshot = null; return slow.hold() }
    const scan = w.after()
    try {
      await slow.entered
      await w.set(changes)
    } finally { slow.release() }
    await scan
    if (changes.enabled === false) assert.deepEqual(w.calls.headers, [], 'OFF stops fetching even when saved mid-scan')
    const after = w.store.read()
    // Off holds no connection, so the watch reads idle (owner decision); any other save keeps it.
    const expected = changes.enabled === false ? { ...watchHealth(before.health), watch: 'idle' } : watchHealth(before.health)
    assert.deepEqual([after.cursor, watchHealth(after.health)], [before.cursor, expected], 'an invalidated scan commits no frontier and is not a provider failure')
  })
}
