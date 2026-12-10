// Persistent wakes at the scheduler seam (PW, the owner, 2026-12-05, R1–R5): each completed turn end (a stop key) wakes
// standing work once, never while Fishball is busy. Wake-unified (2026-12-09), the wake idle trigger (2026-12-10): no gap
// here or anywhere; the shared idle wake evaluates the stop as soon as Fishball is idle after its latest turn. Injected clock.
// v4 (the owner, 2026-12-09): a fired watching task stays watching and wakes after each settled turn until Fishball
// re-arms or drops it; it is the standing unit of most rows here (an in_progress work task of TBWP-ST-02).
import assert from 'node:assert/strict'
import { setImmediate } from 'node:timers/promises'
import test from 'node:test'
import { ENTRY_HEAD, STATUS, WAKE_ENTRY, TEST_INTERVAL_MS } from './unit/constants.mjs'
import { FIXTURE_KIND, WATCH, schedulerFixture } from './unit/scheduler.mjs'
import { WATCH as WATCH_TEXT, WATCH_WAKE } from './system/constants.mjs'

/** Harness: microtask turns to let a mocked timer's evaluation reach notify; test data: the time hook's delay. */
const SEAM = Object.freeze({ yields: 10, hookMs: 1_000, mockApis: Object.freeze(['setTimeout']) })
/** v4 Fired wake: an entry of a fired watching task (its head and its watch's Why). */
const fired = (text) => WAKE_ENTRY.has(text, STATUS.watching) && text.includes(WATCH_WAKE.firedStart(WATCH.title, WATCH.kind))
/** The wake prompt optimization: an unattended in_progress entry (no session line; it offers taskboard_attach). */
const unattended = (text) => WAKE_ENTRY.unattended(text)
const json = (value) => JSON.stringify(value)

async function settle() { for (let i = 0; i < SEAM.yields; i += 1) await setImmediate() }

/**
 * The fixture's watching tasks (created armed at START) fired by their poll watches at stop 's1' (the first wake); they
 * stay watching with watch.state fired. `gate.idle`: Fishball idle, not paused.
 */
async function firedTask(t, { gate = { idle: true }, ...options } = {}) {
  t.mock.timers.enable({ apis: SEAM.mockApis })
  const fixture = schedulerFixture(t, { run: async () => true, deliverable: () => gate.idle, ...options })
  fixture.advance(WATCH.intervalMs)
  await fixture.evaluate('s1')
  await settle()
  for (const id of fixture.taskIds) assert.deepEqual([fixture.read(id).status, fixture.read(id).watch?.state], [STATUS.watching, WATCH_TEXT.state.fired], 'the fired watch keeps the task watching')
  assert.equal(fixture.notices.length, 1, 'the watch wake: ' + json(fixture.notices))
  return { fixture, gate }
}
/** An in_progress work task (v4: created so, no session) woken at stop 's1'. */
async function workTask(t) {
  t.mock.timers.enable({ apis: SEAM.mockApis })
  const fixture = schedulerFixture(t, { kind: FIXTURE_KIND.work, run: async () => false })
  await fixture.evaluate('s1')
  await settle()
  assert.equal(fixture.read().status, STATUS.inProgress, 'precondition: created in_progress')
  assert.ok(fixture.notices.length === 1 && unattended(fixture.notices[0].text), 'the unattended wake: ' + json(fixture.notices))
  return { fixture }
}

/** Asserts `count` wakes so far, each with its own dedupe key; answers the newest. */
function wakesSoFar(fixture, count, label) {
  assert.equal(fixture.notices.length, count, label + ': ' + json(fixture.notices.map((n) => n.text)))
  assert.ok(fixture.notices.every((n) => n.wake === true) && new Set(fixture.notices.map((n) => n.dedupeKey)).size === count, 'wakes with a new key each')
  return fixture.notices.at(-1)
}

// Wake-unified (the owner, 2026-12-09) and the wake idle trigger (2026-12-10): the scheduler has no gap of its own. A
// stop is evaluated as soon as Fishball is idle after its latest turn, on the shared idle wake (fishball-shared IW-*;
// the system rows); so at this seam a stop wakes at once however soon after the last wake it comes.
test('TBWP-BVA-01 / DT-01: (updated, wake-unified) a stop 1 ms or 29 999 ms after the last wake wakes at once (no gap from the last wake); one wake per stop; time alone is no stop; none while Fishball is busy', async (t) => {
  const { fixture, gate } = await firedTask(t)
  fixture.advance(1)
  await fixture.evaluate('s2')
  assert.ok(fired(wakesSoFar(fixture, 2, 'a stop 1 ms after the last wake wakes').text))
  fixture.advance(TEST_INTERVAL_MS - 1)
  await fixture.evaluate('s3')
  wakesSoFar(fixture, 3, 'a stop 29 999 ms after the last wake wakes')
  await fixture.evaluate('s3')
  fixture.advance(TEST_INTERVAL_MS)
  t.mock.timers.tick(TEST_INTERVAL_MS)
  await settle()
  await fixture.evaluate()
  wakesSoFar(fixture, 3, 'at most one wake per stop; time alone is no stop')
  gate.idle = false
  await fixture.evaluate('s4')
  wakesSoFar(fixture, 3, 'never while Fishball is busy')
  gate.idle = true
  await fixture.evaluate('s5')
  wakesSoFar(fixture, 4, 'the next idle stop wakes')
})

// Review dd5a24e8: a wake reserved at a stop is handed off only while settled() (the idle wake's quiet()) holds; an
// evaluation once it holds again hands it off, under the same key.
test('TBWP-DT-02: (wake-unified) a stop while not settled reserves no hand-off: nothing reaches core until an evaluation finds Fishball settled, then one wake', async (t) => {
  const gate = { settled: true }
  const { fixture } = await firedTask(t, { settled: () => gate.settled })
  gate.settled = false
  await fixture.evaluate('s2')
  wakesSoFar(fixture, 1, 'not handed off while not settled')
  gate.settled = true
  await fixture.evaluate()
  assert.ok(fired(wakesSoFar(fixture, 2, 'handed off once settled').text))
  await fixture.evaluate()
  wakesSoFar(fixture, 2, 'once')
})

// PW R2 (the owner, 2026-12-05): at a restart the setup's stop is the last stored turn end when it completed or was cut
// (a new key), none after an error or the owner's Stop (no key; paused: not deliverable), and a used stop ('s1') wakes no
// more. Wake-unified: the setup stop's timing (lastTurnEnd + 30 s on the shared idle wake) is not this seam's; here the
// stop is evaluated 1 ms after the last wake and must wake at once. Which stored ends count: wake-restart.
const RESTARTS = Object.freeze([
  ['R2 a: a cut turn', 'cut', true, [2, 2, 2]],
  ['R2 c: the used stop', 's1', true, [1, 1, 1]],
  ['R2 b: an error turn', undefined, true, [1, 1, 1]],
  ['R2 b: the owner\'s Stop, paused', undefined, false, [1, 1, 1]],
])
test('TBWP-BVA-02: (updated, wake-unified) a restart\'s setup stop 1 ms after the last wake, then 1 ms and a gap later: ' + RESTARTS.map(([l, , , c]) => l + ' ' + c.join('/')).join('; ') + ' wakes in all; the paused one wakes at the owner\'s next turn', async (t) => {
  for (const [label, key, idle, counts] of RESTARTS) {
    await t.test(label, async (t) => {
      const { fixture, gate } = await firedTask(t)
      fixture.restart()
      gate.idle = idle
      fixture.advance(1)
      await fixture.evaluate(key)
      for (const [i, step] of [0, 1, TEST_INTERVAL_MS].entries()) {
        fixture.advance(step)
        t.mock.timers.tick(step)
        await settle()
        await fixture.evaluate()
        const last = wakesSoFar(fixture, counts[i], 'step ' + i)
        if (counts[i] > 1) assert.ok(fired(last.text), last.text)
      }
      if (idle) return
      gate.idle = true
      await fixture.evaluate('owner')
      wakesSoFar(fixture, 2, 'the owner\'s completed turn wakes')
    })
  }
})

test('TBWP-ST-02: R1 b, R5: a blocked task whose time hook resolved wakes on its own at the next stop with the blocked entry, again at the following stop, and not after it leaves blocked', async (t) => {
  const { fixture } = await workTask(t)
  const block = { reason: 'fbtest wait for the hook', hook: { kind: 'time', at: fixture.now() + SEAM.hookMs } }
  assert.equal((await fixture.update(STATUS.blocked, undefined, { block })).status, STATUS.blocked)
  for (const [stop, count] of [['s2', 2], ['s3', 3]]) {
    fixture.advance(TEST_INTERVAL_MS)
    t.mock.timers.tick(TEST_INTERVAL_MS)
    await fixture.evaluate(stop)
    const task = fixture.read()
    assert.ok(task.status === STATUS.blocked && task.block?.unlockedAt, 'the hook resolved in place')
    const { text } = wakesSoFar(fixture, count, stop)
    assert.ok(text.includes(ENTRY_HEAD(task.id, task.title, STATUS.blocked)), text)
  }
  await fixture.update(STATUS.done)
  fixture.advance(TEST_INTERVAL_MS)
  await fixture.evaluate('s4')
  wakesSoFar(fixture, 3, 'no wake once it left blocked')
})

// R3 (2026-12-06): "bounded retries with the same key" fixes no delay, so the fake clock may run a generous five minutes.
const RETRY = Object.freeze({ stepMs: 1_000, windowMs: 300_000 })
/** Advances the injected clock and its timers in RETRY steps, with no evaluation, until `done()` or the window ends. */
async function runClock(t, fixture, done) {
  for (let spent = 0; spent < RETRY.windowMs && !done(); spent += RETRY.stepMs) {
    fixture.advance(RETRY.stepMs)
    t.mock.timers.tick(RETRY.stepMs)
    await settle()
  }
}
test('R3-P1-2: a repeat wake of a fired watching task whose first notify core rejects is retried by the clock alone (no evaluation, no stop, no owner action) under the same key, accepted once, and its reservation retired', async (t) => {
  // Attempt 1 is the watch wake; attempt 2, the fired task's repeat at stop s2, is the one core rejects once.
  const { fixture } = await firedTask(t, { refuse: (attempt) => attempt === 2 })
  fixture.advance(TEST_INTERVAL_MS)
  await fixture.evaluateOnce('s2')
  const rejected = fixture.attempts.at(-1)
  assert.ok(fixture.attempts.length === 2 && fired(rejected.text), 'precondition: the repeat wake rejected once')
  await runClock(t, fixture, () => fixture.notices.length > 1)
  const accepted = wakesSoFar(fixture, 2, 'accepted on a retry')
  assert.deepEqual([accepted.dedupeKey, accepted.text], [rejected.dedupeKey, rejected.text], 'the reserved key and payload')
  assert.deepEqual(fixture.doc().outbox.filter((item) => accepted.dedupeKey.endsWith(item.noticeId)), [], 'the reservation is retired')
  const settled = fixture.attempts.length
  await runClock(t, fixture, () => false)
  assert.equal(fixture.attempts.length, settled, 'no further attempt')
})
test('R3-P2-cause: a reserved two-task wake not yet handed off is not sent while one task is held; that task closed, the wake carries only its sibling under the reserved key, and a rejected handoff is retried with that same payload', async (t) => {
  const gate = { idle: true }
  // From `first` on: Fishball turns busy right after the commit that reserves a wake of every task (nothing handed off).
  const trap = { first: Number.POSITIVE_INFINITY, armed: false }
  const batchOf = (doc, ids) => doc.outbox.find((item) => item.wake && ids.every((id) => item.taskIds?.includes(id)))
  let ids = []
  const onCommit = (doc) => { if (trap.armed && batchOf(doc, ids)) { trap.armed = false; gate.idle = false } }
  const { fixture } = await firedTask(t, { titles: ['Closing sibling', 'Valid sibling'], gate, onCommit, refuse: (attempt) => attempt === trap.first })
  ids = fixture.taskIds
  const [closing, valid] = ids
  // s2 spends the second watch cause; s3 reserves the plain repeat batch of both fired tasks.
  fixture.advance(TEST_INTERVAL_MS)
  await fixture.evaluate('s2')
  fixture.advance(TEST_INTERVAL_MS)
  const before = fixture.attempts.length
  Object.assign(trap, { first: before + 1, armed: true })
  await fixture.evaluate('s3')
  const reserved = batchOf(fixture.doc(), ids)
  assert.ok(reserved && fixture.attempts.length === before, 'precondition: reserved, not handed off')
  const heads = Object.fromEntries(ids.map((id) => [id, ENTRY_HEAD(id, fixture.read(id).title, STATUS.watching)]))
  const release = fixture.hold(closing)
  gate.idle = true
  await fixture.evaluate()
  assert.ok(fixture.attempts.slice(before).every((n) => !n.text.includes(heads[closing])), 'a held task\'s entry is not sent')
  await fixture.update(STATUS.dropped, closing)
  release()
  await fixture.evaluate()
  await fixture.evaluate()
  const sent = fixture.attempts.slice(before)
  assert.ok(sent.length >= 2 && fixture.notices.at(-1) === sent.at(-1), 'precondition: rejected, then accepted on a retry')
  for (const n of sent) assert.ok(n.dedupeKey.endsWith(reserved.noticeId) && !n.text.includes(heads[closing]) && n.text.includes(heads[valid]) && fired(n.text), n.text)
  assert.equal(new Set(sent.map((n) => n.text)).size, 1, 'one payload once handed off')
})
// v4 §1.2, "Decisions taken in the build": a fired watching task wakes after each settled turn until Fishball re-arms it
// (quiet until it fires again, then one new watch wake) or drops it (quiet for good).
test('TBWP-ST-03: a fired watching task repeats at the next stop; re-armed it is quiet (armed, no wake) until its watch fires again; dropped it never wakes', async (t) => {
  const { fixture } = await firedTask(t)
  fixture.advance(TEST_INTERVAL_MS)
  await fixture.evaluate('s2')
  assert.ok(fired(wakesSoFar(fixture, 2, 'the fired task repeats').text))
  const rearmed = await fixture.arm()
  assert.deepEqual([rearmed.status, rearmed.watch?.state], [STATUS.watching, WATCH_TEXT.state.armed], 'the re-arm: ' + json(rearmed))
  fixture.advance(TEST_INTERVAL_MS)
  await fixture.evaluate('s3')
  wakesSoFar(fixture, 2, 'an armed watching task is quiet')
  fixture.advance(WATCH.intervalMs)
  await fixture.evaluate('s4')
  assert.equal(fixture.read().watch?.state, WATCH_TEXT.state.fired, 'the re-armed watch fired again')
  assert.ok(fired(wakesSoFar(fixture, 3, 'the second fire wakes').text))
  assert.equal((await fixture.update(STATUS.dropped)).status, STATUS.dropped)
  fixture.advance(TEST_INTERVAL_MS)
  await fixture.evaluate('s5')
  wakesSoFar(fixture, 3, 'a dropped watching task never wakes')
})
