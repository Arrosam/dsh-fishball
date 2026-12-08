// Persistent wakes at the scheduler seam (PW, the owner, 2026-12-05, R1–R5): each completed turn end (a stop key) wakes
// standing work once, never while Fishball is busy, never inside the wake gap (deferred to a timer). Injected clock.
import assert from 'node:assert/strict'
import { setImmediate } from 'node:timers/promises'
import test from 'node:test'
import { ENTRY_HEAD, STATUS, WAKE_ENTRY, WAKE_GAP_MS } from './unit/constants.mjs'
import { WATCH, schedulerFixture } from './unit/scheduler.mjs'

/** Harness: microtask turns to let a mocked timer's evaluation reach notify; test data: the time hook's delay. */
const SEAM = Object.freeze({ yields: 10, hookMs: 1_000, mockApis: Object.freeze(['setTimeout']) })
/** The wake prompt optimization: an unattended in_progress entry (no session line; it offers taskboard_attach). */
const unattended = (text) => WAKE_ENTRY.unattended(text)
const json = (value) => JSON.stringify(value)

async function settle() { for (let i = 0; i < SEAM.yields; i += 1) await setImmediate() }

/** The fixture's tasks fired by their poll watches at stop 's1' (the first wake); `gate.idle`: Fishball idle, not paused. */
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
  assert.equal(fixture.notices.length, count, label + ': ' + json(fixture.notices.map((n) => n.text)))
  assert.ok(fixture.notices.every((n) => n.wake === true) && new Set(fixture.notices.map((n) => n.dedupeKey)).size === count, 'wakes with a new key each')
  return fixture.notices.at(-1)
}

test('TBWP-BVA-01 / DT-01: a stop 29 999 ms after the last wake defers it to a timer at 30 000 ms; a stop at the gap wakes at once; one wake per stop; none while Fishball is busy', async (t) => {
  const { fixture, gate } = await firedTask(t)
  fixture.advance(WAKE_GAP_MS - 1)
  await fixture.evaluate('s2')
  wakesSoFar(fixture, 1, 'no wake 1 ms inside the gap')
  fixture.advance(1)
  t.mock.timers.tick(1)
  await settle()
  assert.ok(unattended(wakesSoFar(fixture, 2, 'the timer wakes at the gap').text))
  fixture.advance(WAKE_GAP_MS)
  await fixture.evaluate('s3')
  wakesSoFar(fixture, 3, 'a stop at the gap wakes at once')
  await fixture.evaluate('s3')
  fixture.advance(WAKE_GAP_MS)
  await fixture.evaluate()
  wakesSoFar(fixture, 3, 'at most one wake per stop; time alone is no stop')
  gate.idle = false
  await fixture.evaluate('s4')
  wakesSoFar(fixture, 3, 'never while Fishball is busy')
  gate.idle = true
  fixture.advance(WAKE_GAP_MS)
  await fixture.evaluate('s5')
  wakesSoFar(fixture, 4, 'the next idle stop wakes')
})

// PW R2 (the owner, 2026-12-05): at a restart the setup's stop is the last stored turn end when it completed or was cut
// (a new key), none after an error or the owner's Stop (no key; paused: not deliverable), and a used stop ('s1') wakes no
// more; the gap since the last wake holds across the restart. Which stored ends count: wake-restart.
const RESTARTS = Object.freeze([
  ['R2 a: a cut turn', 'cut', true, [1, 2, 2]],
  ['R2 c: the used stop', 's1', true, [1, 1, 1]],
  ['R2 b: an error turn', undefined, true, [1, 1, 1]],
  ['R2 b: the owner\'s Stop, paused', undefined, false, [1, 1, 1]],
])
test('TBWP-BVA-02: a restart\'s setup stop 29 999 ms after the last wake, then at 30 000 ms and a gap later: ' + RESTARTS.map(([l, , , c]) => l + ' ' + c.join('/')).join('; ') + ' wakes in all; the paused one wakes at the owner\'s next turn', async (t) => {
  for (const [label, key, idle, counts] of RESTARTS) {
    await t.test(label, async (t) => {
      const { fixture, gate } = await firedTask(t)
      fixture.restart()
      gate.idle = idle
      fixture.advance(WAKE_GAP_MS - 1)
      await fixture.evaluate(key)
      for (const [i, step] of [0, 1, WAKE_GAP_MS].entries()) {
        fixture.advance(step)
        t.mock.timers.tick(step)
        await settle()
        await fixture.evaluate()
        const last = wakesSoFar(fixture, counts[i], 'step ' + i)
        if (counts[i] > 1) assert.ok(unattended(last.text), last.text)
      }
      if (idle) return
      gate.idle = true
      await fixture.evaluate('owner')
      wakesSoFar(fixture, 2, 'the owner\'s completed turn wakes')
    })
  }
})

test('TBWP-ST-02: R1 b, R5: a blocked task whose time hook resolved wakes on its own at the next stop with the blocked entry, again at the following stop, and not after it leaves blocked', async (t) => {
  const { fixture } = await firedTask(t)
  const block = { reason: 'fbtest wait for the hook', hook: { kind: 'time', at: fixture.now() + SEAM.hookMs } }
  assert.equal((await fixture.update(STATUS.blocked, undefined, { block })).status, STATUS.blocked)
  for (const [stop, count] of [['s2', 2], ['s3', 3]]) {
    fixture.advance(WAKE_GAP_MS)
    t.mock.timers.tick(WAKE_GAP_MS)
    await fixture.evaluate(stop)
    const task = fixture.read()
    assert.ok(task.status === STATUS.blocked && task.block?.unlockedAt, 'the hook resolved in place')
    const { text } = wakesSoFar(fixture, count, stop)
    assert.ok(text.includes(ENTRY_HEAD(task.id, task.title, STATUS.blocked)), text)
  }
  await fixture.update(STATUS.done)
  fixture.advance(WAKE_GAP_MS)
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
test('R3-P1-2: an unattended wake whose first notify core rejects is retried by the clock alone (no evaluation, no stop, no owner action) under the same key, accepted once, and its reservation retired', async (t) => {
  // Attempt 1 is the watch wake; attempt 2, the unattended wake at stop s2, is the one core rejects once.
  const { fixture } = await firedTask(t, { refuse: (attempt) => attempt === 2 })
  fixture.advance(WAKE_GAP_MS)
  await fixture.evaluateOnce('s2')
  const rejected = fixture.attempts.at(-1)
  assert.ok(fixture.attempts.length === 2 && unattended(rejected.text), 'precondition: the unattended wake rejected once')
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
  // s2 spends the second watch cause; s3 reserves the plain unattended batch of both.
  fixture.advance(WAKE_GAP_MS)
  await fixture.evaluate('s2')
  fixture.advance(WAKE_GAP_MS)
  const before = fixture.attempts.length
  Object.assign(trap, { first: before + 1, armed: true })
  await fixture.evaluate('s3')
  const reserved = batchOf(fixture.doc(), ids)
  assert.ok(reserved && fixture.attempts.length === before, 'precondition: reserved, not handed off')
  const heads = Object.fromEntries(ids.map((id) => [id, ENTRY_HEAD(id, fixture.read(id).title, STATUS.inProgress)]))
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
  for (const n of sent) assert.ok(n.dedupeKey.endsWith(reserved.noticeId) && !n.text.includes(heads[closing]) && n.text.includes(heads[valid]) && unattended(n.text), n.text)
  assert.equal(new Set(sent.map((n) => n.text)).size, 1, 'one payload once handed off')
})
