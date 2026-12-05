// Persistent wakes at the scheduler seam (PW: the owner's decision of 2026-12-05, R1–R5, relayed by the lead): every
// completed Fishball turn end (a stop key) wakes again while a standing condition holds, at most once per stop, never
// while Fishball is busy, and never sooner than SCHEDULE.wakeGapMs after the previous wake: an earlier stop defers the
// wake to a timer at the gap. The clock is injected; setTimeout is mocked so the deferred timer runs on tick. The
// system rows (wake-delivery TBW-ST-01) show the same rule through a real DSH and the fake core. See USE-CASES.md.
import assert from 'node:assert/strict'
import { setImmediate } from 'node:timers/promises'
import test from 'node:test'
import { ENTRY_HEAD, STATUS, WAKE_GAP_MS, WAKE_TEXT } from './unit/constants.mjs'
import { WATCH, schedulerFixture } from './unit/scheduler.mjs'

/** Harness: microtask turns to let a mocked timer's evaluation reach notify; test data: the time hook's delay. */
const SEAM = Object.freeze({ yields: 10, hookMs: 1_000, mockApis: Object.freeze(['setTimeout']) })
const UNATTENDED = WAKE_TEXT.inProgress + WAKE_TEXT.noAttachment
const json = (value) => JSON.stringify(value)

async function settle() { for (let i = 0; i < SEAM.yields; i += 1) await setImmediate() }

/**
 * The fixture's tasks (one unless `options.titles`) fired by their poll watches at stop `s1` (R1 d: in_progress, woken
 * with the watch reason): the first wake. The `gate.idle` switch stands for "Fishball reads idle and is not paused";
 * `options` pass the fixture's `refuse` / `onCommit`.
 */
async function firedTask(t, { gate = { idle: true }, ...options } = {}) {
  t.mock.timers.enable({ apis: SEAM.mockApis })
  const fixture = schedulerFixture(t, { run: async () => true, deliverable: () => gate.idle, ...options })
  for (const id of fixture.taskIds) await fixture.arm(id)
  fixture.advance(WATCH.intervalMs)
  await fixture.evaluate('s1')
  await settle()
  for (const id of fixture.taskIds) assert.equal(fixture.read(id).status, STATUS.inProgress, 'the fired watch starts the task')
  assert.equal(fixture.notices.length, 1, 'the watch wake: ' + json(fixture.notices))
  return { fixture, gate }
}

/** Asserts `count` wakes so far, each with its own dedupe key; answers the newest. */
function wakesSoFar(fixture, count, label) {
  const keys = fixture.notices.map((n) => n.dedupeKey)
  assert.equal(fixture.notices.length, count, label + ': ' + json(fixture.notices.map((n) => n.text)))
  assert.ok(fixture.notices.every((n) => n.wake === true), 'every notice is a wake')
  assert.equal(new Set(keys).size, keys.length, 'a new dedupe key per wake: ' + json(keys))
  return fixture.notices.at(-1)
}

test('TBWP-BVA-01 / DT-01: a stop 29 999 ms after the last wake defers it to a timer at 30 000 ms; a stop at the gap wakes at once; one wake per stop; none while Fishball is busy', async (t) => {
  const { fixture, gate } = await firedTask(t)
  // BVA: gap − 1 ms. No wake at the stop; the deferred timer wakes at the gap with no further evaluation.
  fixture.advance(WAKE_GAP_MS - 1)
  await fixture.evaluate('s2')
  wakesSoFar(fixture, 1, 'no wake 1 ms inside the gap')
  fixture.advance(1)
  t.mock.timers.tick(1)
  await settle()
  const deferred = wakesSoFar(fixture, 2, 'the timer wakes at the gap')
  assert.ok(deferred.text.includes(UNATTENDED), 'R1 a after d: the unattended in_progress text: ' + deferred.text)
  // BVA: exactly the gap. A stop then wakes at once, and only once for that stop.
  fixture.advance(WAKE_GAP_MS)
  await fixture.evaluate('s3')
  wakesSoFar(fixture, 3, 'a stop at the gap wakes at once')
  await fixture.evaluate('s3')
  fixture.advance(WAKE_GAP_MS)
  await fixture.evaluate()
  wakesSoFar(fixture, 3, 'at most one wake per stop; time alone is no stop')
  // DT: gap elapsed × Fishball busy (running, or paused by the owner) → no wake at that stop.
  gate.idle = false
  await fixture.evaluate('s4')
  wakesSoFar(fixture, 3, 'never while Fishball is busy')
  gate.idle = true
  fixture.advance(WAKE_GAP_MS)
  await fixture.evaluate('s5')
  wakesSoFar(fixture, 4, 'the next idle stop wakes')
})

// PW R2 (the owner, 2026-12-05, revised by the lead the same day): at a restart's manager setup the last stored turn end,
// when it completed or the host cut it, is the stop (here the new key 'cut'); the gap since the last accepted wake still
// holds across the restart, and a stop already used by a wake (here 's1') does not wake again.
test('TBWP-BVA-02: R2 a: a restart whose setup stop falls 29 999 ms after the last wake wakes nothing at once; the timer wakes at 30 000 ms with a new key', async (t) => {
  const { fixture } = await firedTask(t)
  fixture.restart()
  fixture.advance(WAKE_GAP_MS - 1)
  await fixture.evaluate('cut')
  wakesSoFar(fixture, 1, 'no wake 1 ms inside the gap')
  fixture.advance(1)
  t.mock.timers.tick(1)
  await settle()
  const woken = wakesSoFar(fixture, 2, 'the setup stop wakes at the gap')
  assert.ok(woken.text.includes(UNATTENDED), 'the unattended in_progress text: ' + woken.text)
})

test('TBWP-ST-03: R2 c: after a restart the setup reads the stop that already woke Fishball: no wake at once, at the gap or later', async (t) => {
  const { fixture } = await firedTask(t)
  fixture.restart()
  fixture.advance(WAKE_GAP_MS)
  await fixture.evaluate('s1')
  t.mock.timers.tick(WAKE_GAP_MS)
  await settle()
  wakesSoFar(fixture, 1, 'a used stop wakes no more')
})

// R2 b at the seam (the elapsed-time side of wake-restart TBW-RS-03 and RS-05): a setup whose last stored turn end is no
// stop (an error, or the owner's Stop whose pause outlives the restart) is an evaluation with no key, here with
// Fishball idle (error) or not deliverable (paused). The system rows prove which stored ends are no stop.
for (const [label, paused] of [['an error turn', false], ['the owner\'s Stop, paused', true]]) {
  test('TBWP-ST-04: R2 b: a restart after ' + label + ' holds no stop: no wake at 29 999 ms, at 30 000 ms or a gap later' + (paused ? '; the owner\'s next completed turn wakes' : ''), async (t) => {
    const { fixture, gate } = await firedTask(t)
    fixture.restart()
    gate.idle = !paused
    await fixture.evaluate()
    for (const [step, label] of [[WAKE_GAP_MS - 1, '29 999 ms'], [1, '30 000 ms'], [WAKE_GAP_MS, 'a gap later']]) {
      fixture.advance(step)
      t.mock.timers.tick(step)
      await fixture.evaluate()
      wakesSoFar(fixture, 1, 'no wake at ' + label)
    }
    if (!paused) return
    gate.idle = true
    await fixture.evaluate('owner')
    wakesSoFar(fixture, 2, 'the owner\'s completed turn wakes')
  })
}

test('TBWP-ST-01: R5 a: the condition resolved (the task left in_progress) ends the repeats; a later stop wakes nothing', async (t) => {
  const { fixture } = await firedTask(t)
  fixture.advance(WAKE_GAP_MS)
  await fixture.evaluate('s2')
  wakesSoFar(fixture, 2, 'unattended work repeats')
  await fixture.update(STATUS.dropped)
  fixture.advance(WAKE_GAP_MS)
  await fixture.evaluate('s3')
  t.mock.timers.tick(WAKE_GAP_MS)
  await settle()
  wakesSoFar(fixture, 2, 'no wake once it left in_progress')
})

test('TBWP-ST-02: R1 b, R5 b: a blocked task whose time hook resolved wakes on its own at the next stop with the blocked entry, again at the following stop, and not after it leaves blocked', async (t) => {
  const { fixture } = await firedTask(t)
  const block = { reason: 'fbtest wait for the hook', hook: { kind: 'time', at: fixture.now() + SEAM.hookMs } }
  assert.equal((await fixture.update(STATUS.blocked, undefined, { block })).status, STATUS.blocked)
  fixture.advance(WAKE_GAP_MS)
  t.mock.timers.tick(WAKE_GAP_MS)
  await fixture.evaluate('s2')
  const task = fixture.read()
  assert.ok(task.status === STATUS.blocked && task.block?.unlockedAt, 'the hook resolved in place: ' + json(task))
  const head = ENTRY_HEAD(task.id, task.title, STATUS.blocked)
  for (const [stop, count] of [['s2', 2], ['s3', 3]]) {
    if (stop !== 's2') { fixture.advance(WAKE_GAP_MS); await fixture.evaluate(stop) }
    const last = wakesSoFar(fixture, count, 'the unlocked block wakes at ' + stop)
    assert.ok(last.text.includes(head) && last.text.includes(WAKE_TEXT.blocked), 'the blocked entry: ' + last.text)
  }
  await fixture.update(STATUS.done)
  fixture.advance(WAKE_GAP_MS)
  await fixture.evaluate('s4')
  wakesSoFar(fixture, 3, 'no wake once it left blocked')
})

// ================================================================= R3 (review fishball-taskboard-v2, 2026-12-06)
/**
 * Test data: how far the fake clock may run for a bounded retry to happen. The requirement (the lead, relaying the
 * review: "arm bounded retries with the same key") fixes no delay or count and the board has no retry constant, so the
 * window is a generous five minutes, stepped like a coarse real clock; only the injected clock moves.
 */
const RETRY = Object.freeze({ stepMs: 1_000, windowMs: 300_000 })

/** Advances the injected clock and its timers in RETRY steps, with no evaluation, until `done()` or the window ends. */
async function runClock(t, fixture, done) {
  for (let spent = 0; spent < RETRY.windowMs && !done(); spent += RETRY.stepMs) {
    fixture.advance(RETRY.stepMs)
    t.mock.timers.tick(RETRY.stepMs)
    await settle()
  }
}

test('R3-P1-2: an unattended wake whose first notify core rejects is retried by the clock alone (no evaluation, no stop, no owner action) under the same key, accepted once, and its reservation retired', async (t) => {
  // Attempt 1 is the watch wake; attempt 2, the unattended wake at stop s2, is the one core rejects once.
  const { fixture } = await firedTask(t, { refuse: (attempt) => attempt === 2 })
  fixture.advance(WAKE_GAP_MS)
  await fixture.evaluateOnce('s2')
  const rejected = fixture.attempts.at(-1)
  assert.equal(fixture.attempts.length, 2, 'precondition: the unattended wake was handed to core once and rejected')
  assert.ok(rejected.text.includes(UNATTENDED), 'precondition: the unattended in_progress text: ' + rejected.text)
  await runClock(t, fixture, () => fixture.notices.length > 1)
  const accepted = wakesSoFar(fixture, 2, 'the rejected wake is accepted on a retry within ' + RETRY.windowMs + ' ms of fake time')
  assert.deepEqual([accepted.dedupeKey, accepted.text], [rejected.dedupeKey, rejected.text], 'the retry reuses the reserved key and payload')
  assert.deepEqual(fixture.doc().outbox.filter((item) => accepted.dedupeKey.endsWith(item.noticeId)), [], 'the accepted reservation is retired')
  const settled = fixture.attempts.length
  await runClock(t, fixture, () => false)
  assert.equal(fixture.attempts.length, settled, 'no further attempt once core accepted it: ' + json(fixture.attempts.slice(settled)))
})

test('R3-P2-cause: a reserved two-task wake not yet handed off is not sent while one task is held; that task closed, the wake carries only its sibling under the reserved key, and a rejected handoff is retried with that same payload', async (t) => {
  const gate = { idle: true }
  /** From `first` on: Fishball turns busy right after the commit that reserves a wake of every task (nothing handed off). */
  const trap = { first: Number.POSITIVE_INFINITY, armed: false }
  const batchOf = (doc, ids) => doc.outbox.find((item) => item.wake && ids.every((id) => item.taskIds?.includes(id)))
  let ids = []
  const onCommit = (doc) => { if (trap.armed && batchOf(doc, ids)) { trap.armed = false; gate.idle = false } }
  const { fixture } = await firedTask(t, { titles: ['Closing sibling', 'Valid sibling'], gate, onCommit, refuse: (attempt) => attempt === trap.first })
  ids = fixture.taskIds
  const [closing, valid] = ids
  // s2 spends the second watch cause; s3 reserves the plain unattended batch of both.
  fixture.advance(WAKE_GAP_MS)
  await fixture.evaluate('s2')
  fixture.advance(WAKE_GAP_MS)
  const before = fixture.attempts.length
  Object.assign(trap, { first: before + 1, armed: true })
  await fixture.evaluate('s3')
  const reserved = batchOf(fixture.doc(), ids)
  assert.ok(reserved && fixture.attempts.length === before, 'precondition: a batch of both reserved, not handed off: ' + json(fixture.doc().outbox))
  const heads = Object.fromEntries(ids.map((id) => [id, ENTRY_HEAD(id, fixture.read(id).title, STATUS.inProgress)]))
  const release = fixture.hold(closing)
  gate.idle = true
  await fixture.evaluate()
  assert.deepEqual(fixture.attempts.slice(before).filter((n) => n.text.includes(heads[closing])).map((n) => n.text), [], 'a held task\'s reserved entry is not sent')
  await fixture.update(STATUS.dropped, closing)
  release()
  await fixture.evaluate()
  await fixture.evaluate()
  const sent = fixture.attempts.slice(before)
  assert.ok(sent.length >= 2, 'precondition: the first handoff was rejected and retried: ' + json(sent))
  assert.equal(fixture.notices.at(-1), sent.at(-1), 'the retry was accepted')
  for (const n of sent) {
    assert.ok(n.dedupeKey.endsWith(reserved.noticeId), 'the reserved identity: ' + json([n.dedupeKey, reserved.noticeId]))
    assert.ok(!n.text.includes(heads[closing]), 'no entry of the closed task: ' + n.text)
    assert.ok(n.text.includes(heads[valid]) && n.text.includes(UNATTENDED), 'the valid sibling\'s entry: ' + n.text)
  }
  assert.equal(new Set(sent.map((n) => n.text)).size, 1, 'one payload once handed off: ' + json(sent.map((n) => n.text)))
})