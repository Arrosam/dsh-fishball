// Persistent wakes at the scheduler seam (PW, the owner, 2026-12-05, R1–R5): each completed turn end (a stop key) wakes
// standing work once, never while Fishball is busy. Wake-unified (2026-12-09), the wake idle trigger (2026-12-10): no gap
// here or anywhere; the shared idle wake evaluates the stop as soon as Fishball is idle after its latest turn. Injected clock.
// v4 (the owner, 2026-12-09): a fired watching task stays watching and wakes after each settled turn until Fishball
// re-arms or drops it; it is the standing unit of most rows here (an in_progress work task of TBWP-ST-02). Updated,
// A04 (2026-12-19): a watch fire notice now goes ONLY to the card's own task Session's lane, never to main, and main
// does not wake for a fired watching task; the generic standing-wake rows below use an in_progress work task (main's
// lane), while TBWP-ST-03 proves the fired watching task's routed notice, re-arm quietness and second fire.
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
/** The wake prompt optimization: an unattended in_progress entry (no session line; it offers its task session start). */
const unattended = (text) => WAKE_ENTRY.unattended(text)
const json = (value) => JSON.stringify(value)

async function settle() { for (let i = 0; i < SEAM.yields; i += 1) await setImmediate() }
/**
 * (updated, FIX-WAKELOOP) Fishball's turn handled task id (its note edited) before the next stop: a manager-lane wake
 * answered by a completed turn that changes nothing about the task is an ineffective answer and backs off instead of
 * waking at the next stop (docs/design/wake-loop-guard). Rows about stop timing, hand-off and retries therefore answer
 * each wake with a handled turn.
 */
let handledNotes = 0
const handled = (fixture, id) => fixture.update(undefined, id, { note: 'fbtest handled ' + ++handledNotes })

/**
 * The fixture's standing unit (A04: an in_progress work task on main's lane, created at START), first woken at stop
 * 's1' and staying due until handled. gate.idle: Fishball idle, not paused.
 */
async function standingTask(t, { gate = { idle: true }, ...options } = {}) {
  t.mock.timers.enable({ apis: SEAM.mockApis })
  const fixture = schedulerFixture(t, { kind: FIXTURE_KIND.work, run: async () => false, deliverable: () => gate.idle, ...options })
  await fixture.evaluate('s1')
  await settle()
  assert.equal(fixture.read().status, STATUS.inProgress, 'precondition: the standing in_progress work task')
  assert.ok(fixture.notices.length === 1 && unattended(fixture.notices[0].text), 'the unattended wake: ' + json(fixture.notices))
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
  const { fixture, gate } = await standingTask(t)
  fixture.advance(1)
  await handled(fixture) // (updated, FIX-WAKELOOP) each stop below follows a handled turn
  await fixture.evaluate('s2')
  assert.ok(unattended(wakesSoFar(fixture, 2, 'a stop 1 ms after the last wake wakes').text))
  fixture.advance(TEST_INTERVAL_MS - 1)
  await handled(fixture)
  await fixture.evaluate('s3')
  wakesSoFar(fixture, 3, 'a stop 29 999 ms after the last wake wakes')
  await fixture.evaluate('s3')
  fixture.advance(TEST_INTERVAL_MS)
  t.mock.timers.tick(TEST_INTERVAL_MS)
  await settle()
  await fixture.evaluate()
  wakesSoFar(fixture, 3, 'at most one wake per stop; time alone is no stop')
  gate.idle = false
  await handled(fixture)
  await fixture.evaluate('s4')
  wakesSoFar(fixture, 3, 'never while Fishball is busy')
  gate.idle = true
  await handled(fixture)
  await fixture.evaluate('s5')
  wakesSoFar(fixture, 4, 'the next idle stop wakes')
})

// Review dd5a24e8: a wake reserved at a stop is handed off only while settled() (the idle wake's quiet()) holds; an
// evaluation once it holds again hands it off, under the same key.
test('TBWP-DT-02: (wake-unified) a stop while not settled reserves no hand-off: nothing reaches core until an evaluation finds Fishball settled, then one wake', async (t) => {
  const gate = { settled: true }
  const { fixture } = await standingTask(t, { settled: () => gate.settled })
  gate.settled = false
  await handled(fixture) // (updated, FIX-WAKELOOP) the stop follows a handled turn
  await fixture.evaluate('s2')
  wakesSoFar(fixture, 1, 'not handed off while not settled')
  gate.settled = true
  await fixture.evaluate()
  assert.ok(unattended(wakesSoFar(fixture, 2, 'handed off once settled').text))
  await fixture.evaluate()
  wakesSoFar(fixture, 2, 'once')
})

// PW R2 (the owner, 2026-12-05): at a restart the setup's stop is the last stored turn end when it completed or was cut
// (a new key), none after an error or the owner's Stop (no key; paused: not deliverable), and a used stop ('s1') wakes no
// more. Wake-unified: the setup stop's timing (lastTurnEnd + 30 s on the shared idle wake) is not this seam's; here the
// stop is evaluated 1 ms after the last wake and must wake at once. Which stored ends count: wake-restart.
// Updated, A04: the standing unit is an in_progress work task on main's lane; a restart recovers its admitted, still-due
// follow-up once at the setup evaluation (the second notice), so the used and error stops also end at 2 wakes.
const RESTARTS = Object.freeze([
  ['R2 a: a cut turn', 'cut', true, [2, 2, 2]],
  ['R2 c: the used stop', 's1', true, [2, 2, 2]],
  ['R2 b: an error turn', undefined, true, [2, 2, 2]],
  ['R2 b: the owner\'s Stop, paused', undefined, false, [1, 1, 1]],
])
test('TBWP-BVA-02: (updated, wake-unified) a restart\'s setup stop 1 ms after the last wake, then 1 ms and a gap later: ' + RESTARTS.map(([l, , , c]) => l + ' ' + c.join('/')).join('; ') + ' wakes in all; the paused one wakes at the owner\'s next turn', async (t) => {
  for (const [label, key, idle, counts] of RESTARTS) {
    await t.test(label, async (t) => {
      const { fixture, gate } = await standingTask(t)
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
  const { fixture } = await workTask(t)
  const block = { reason: 'fbtest wait for the hook', hook: { kind: 'time', at: fixture.now() + SEAM.hookMs } }
  assert.equal((await fixture.update(STATUS.blocked, undefined, { block })).status, STATUS.blocked)
  for (const [stop, count] of [['s2', 2], ['s3', 3]]) {
    fixture.advance(TEST_INTERVAL_MS)
    t.mock.timers.tick(TEST_INTERVAL_MS)
    if (stop === 's3') await handled(fixture) // (updated, FIX-WAKELOOP) the unlocked wake was answered by a handled turn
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
test('TBWP-FACT-RETRY: a refused repeat retries by timer with one identity and retires once admitted', async (t) => {
  const { fixture: f } = await standingTask(t, { refuse: attempt => attempt === 2 })
  f.advance(TEST_INTERVAL_MS)
  await handled(f) // (updated, FIX-WAKELOOP) the repeat follows a handled turn
  await f.evaluateOnce('s2')
  await settle()
  assert.equal(f.attempts.length, 2)
  const rejected = structuredClone(f.attempts.at(-1))
  const [{ key, payloadRef }] = rejected
  assert.deepEqual(payloadRef.taskIds, f.taskIds)
  assert.ok(f.doc().facts[key])
  assert.equal(f.notices.length, 1)
  await runClock(t, f, () => f.notices.length > 1)
  const accepted = wakesSoFar(f, 2, 'one repeat after rejection')
  assert.ok(accepted.dedupeKey.endsWith(key) && unattended(accepted.text))
  assert.equal(f.doc().facts[key], undefined)
  await runClock(t, f, () => false)
  assert.deepEqual(f.attempts.slice(1), [rejected, rejected])
  assert.equal(f.notices.length, 2)
})

test('TBWP-FACT-SIBLING: retry after hold and close admits only the surviving sibling', async (t) => {
  t.mock.timers.enable({ apis: SEAM.mockApis })
  const titles = ['Closing sibling', 'Valid sibling']
  let rejectNext = false
  const f = schedulerFixture(t, { titles, kind: FIXTURE_KIND.work, run: async () => false, refuse: () => {
    const reject = rejectNext
    rejectNext = false
    return reject
  } })
  const [closing, valid] = f.taskIds
  await f.evaluate('s1')
  await settle()
  for (const id of f.taskIds) assert.equal(f.read(id).status, STATUS.inProgress, 'precondition: the standing work tasks')
  const before = f.notices.length
  rejectNext = true
  for (const id of f.taskIds) await handled(f, id) // (updated, FIX-WAKELOOP) both repeats follow a handled turn
  await f.evaluate('s2')
  const batch = structuredClone(f.attempts.at(-1))
  assert.deepEqual(batch.flatMap(event => event.payloadRef.taskIds), f.taskIds)
  const survivor = batch.find(event => event.payloadRef.taskIds.includes(valid))
  const release = f.hold(closing)
  await settle()
  assert.equal(f.notices.length, before)
  await f.update(STATUS.dropped, closing)
  release()
  await settle()
  await runClock(t, f, () => f.notices.length > before)
  await runClock(t, f, () => false)
  assert.equal(f.notices.length, before + 1)
  const { text, dedupeKey } = f.notices.at(-1)
  assert.ok(unattended(text) && text.includes(valid) && text.includes(titles[1]), text)
  assert.ok(!text.includes(closing) && !text.includes(titles[0]), text)
  assert.ok(dedupeKey.endsWith(survivor.key))
  assert.deepEqual(f.attempts.flat().filter(event => event.key === survivor.key), [survivor, survivor])
})

// Updated, A04 (2026-12-19): a fired watching task stays watching and its fire notice goes only to the card's own
// task Session's lane, never to main; main's settled turns do not wake for it; re-armed it is quiet until its watch
// fires again (a new trigger notice on the same Session's lane), and dropped it never fires again.
test('TBWP-ST-03 (updated, A04): a bound fired watching task\'s notice goes to its own task Session lane only; main is not woken at the fire or at later stops; re-armed it is quiet (armed, old notice stale) until its watch fires again (a new arm\'s notice on the same lane), and dropped it never fires again', async (t) => {
  t.mock.timers.enable({ apis: SEAM.mockApis })
  const fixture = schedulerFixture(t, { run: async () => true })
  const taskId = fixture.taskIds[0]
  const SESSION = 'session-fbtest-wp-watch'
  await fixture.bind(taskId, SESSION)
  fixture.advance(WATCH.intervalMs)
  await fixture.evaluate('s1')
  await settle()
  const firstTask = fixture.read(taskId)
  assert.deepEqual([firstTask.status, firstTask.watch?.state], [STATUS.watching, WATCH_TEXT.state.fired], 'precondition: the watch fired: ' + json(firstTask))
  assert.equal(fixture.notices.length, 0, 'main is not woken at the fire: ' + json(fixture.notices))
  let lane = fixture.laneOf(taskId)
  assert.equal(lane.length, 1, 'one fire notice on the card\'s lane: ' + json(lane))
  const firstNotice = lane[0]
  assert.deepEqual([firstNotice.wake, firstNotice.target.sessionId, firstNotice.delivery.taskId, fixture.isCurrent(firstNotice), fixture.isObsolete(firstNotice)], [true, SESSION, taskId, true, false])
  assert.ok(fixture.present(firstNotice).includes(WATCH_TEXT.evidence.poll) && fixture.present(firstNotice).includes('React as its title says.'), fixture.present(firstNotice))
  // Main's next settled stop adds nothing for the bound fired task.
  fixture.advance(TEST_INTERVAL_MS)
  await fixture.evaluate('s2')
  assert.equal(fixture.notices.length, 0, 'main\'s settled turn does not wake for the fired watching task')
  assert.equal(fixture.laneOf(taskId).length, 1, 'no extra lane record beside the fire notice')
  // Re-armed (precondition seed, A02): quiet, and the old fire notice is stale.
  const rearmed = await fixture.arm(taskId)
  assert.deepEqual([rearmed.status, rearmed.watch?.state], [STATUS.watching, WATCH_TEXT.state.armed], 'the re-arm: ' + json(rearmed))
  assert.deepEqual([fixture.isCurrent(firstNotice), fixture.isObsolete(firstNotice)], [false, true], 'the old fire notice is not current after the re-arm')
  fixture.advance(TEST_INTERVAL_MS)
  await fixture.evaluate('s3')
  assert.equal(fixture.notices.length, 0, 'an armed watching task is quiet on main')
  assert.equal(fixture.laneOf(taskId).length, 1, 'an armed watching task gets no new notice')
  fixture.advance(WATCH.intervalMs)
  await fixture.evaluate('s4')
  const task = fixture.read(taskId)
  assert.equal(task.watch?.state, WATCH_TEXT.state.fired, 'the re-armed watch fired again')
  assert.notEqual(task.watch.id, firstTask.watch.id, 'a new arm id fired')
  lane = fixture.laneOf(taskId)
  assert.equal(lane.length, 2, 'the second fire adds one new notice on the same task lane: ' + json(lane))
  const secondNotice = lane[1]
  assert.deepEqual([secondNotice.wake, secondNotice.target.sessionId, secondNotice.delivery.taskId, fixture.isCurrent(secondNotice), secondNotice.key !== firstNotice.key], [true, SESSION, taskId, true, true])
  assert.ok(fixture.present(secondNotice).includes(WATCH_TEXT.evidence.poll) && fixture.present(secondNotice).includes('React as its title says.'), fixture.present(secondNotice))
  assert.equal(fixture.notices.length, 0, 'the second fire wakes main not at all')
  assert.equal((await fixture.update(STATUS.dropped)).status, STATUS.dropped)
  fixture.advance(TEST_INTERVAL_MS)
  await fixture.evaluate('s5')
  assert.equal(fixture.notices.length, 0, 'a dropped watching task never wakes main')
  assert.equal(fixture.laneOf(taskId).length, 2, 'a dropped watching task fires no new trigger')
  assert.deepEqual([fixture.isCurrent(secondNotice), fixture.isObsolete(secondNotice)], [false, true], 'the dropped watch\'s notice is stale')
})
