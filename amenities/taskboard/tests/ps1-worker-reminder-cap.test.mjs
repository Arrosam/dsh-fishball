// The cap on a task session's reminders (owner, 2026-12-22 and 2026-12-24), written from the rule alone: with no change of the task,
// one unit of it (the task, or each open step) is given three reminders whose turn ended normally, then its manager is told once and
// it is quiet, whatever those turns say or read. A reminder whose turn ended in an error, was cut or was stopped does not count, so
// more than three are then given. A worker that ran is a change.
// World: ./ps1-worker/world.mjs, whose "turns" take what waits on the lane as core's do.
// Techniques: EP (what the turns do, what the unit is), BVA (restart after 1, 2, 3 reminders), state transition (cut turns).
import assert from 'node:assert/strict'
import test from 'node:test'
import { reads } from './ps1-worker/failures.mjs'
import { armed, base, fires } from './ps1-worker/unstarted.mjs'
import { P, T1, W1, accepted, clone, fixture, json, procedureTask, until, world } from './ps1-worker/world.mjs'

const MOST = 3
const TURNS = 12
const O = W1.outcome
const WORKER = 'session-fbtest-reminder-worker'
const led = (t, options = {}) => world(t, { doc: fixture({ led: [T1.own] }), ...options })
const recovering = (core) => ({ ...core, boardQueue: { ...core.boardQueue, open: async () => ({ ...await core.boardQueue.open(), taskRecoverable: () => true }) } })
const followUps = (records) => records.filter((r) => r.wake && !r.key.startsWith('watch:'))
/** What waits on the task's lane enters a turn that has not ended yet. */
async function takes(w, id) {
  const got = w.deliverable(w.io.task, (r) => r.delivery.taskId === id && r.wake)
  for (const record of got) {
    record.text = w.io.view().present(record, [record]).map((part) => part.text ?? '').join('\n')
    record.handed = 'admitted'
    await w.io.view().settle(record, 'admitted')
  }
  return followUps(got)
}
/** count turns of the task that change nothing; answers the reminders they read. */
async function turns(w, id, count, during, more = () => ({})) {
  const got = []
  for (let i = 0; i < count; i += 1) got.push(...followUps(await w.taskTurn(id, O.completed, during, more(i))))
  return got
}
const toldInVain = async (w, manager, id) => (await reads(w, manager, id, 3)).filter((r) => /\bremind/i.test(r.text))

for (const [label, prepare, during, more] of [
  ['say nothing', async () => {}],
  ['end with different words each', async () => {}, undefined, (i) => ({ finalMessage: { text: 'fbtest words ' + i, truncated: false } })],
  ['only read the task', async () => {}, (w) => w.own(T1.own, 'taskboard_read_own', { taskId: T1.own })],
  ['leave an idle worker attached', (w) => w.worker(T1.own, WORKER, 'idle')],
  ['leave a worker attached whose DSH goes away and comes back', (w) => w.worker(T1.own, WORKER, 'idle'), async (w) => { await w.connect(false); await w.connect(true) }],
]) {
  test('LOOP-1 ' + TURNS + ' completed turns that ' + label + ' read ' + MOST + ' reminders; the manager is told once; then nothing waits', async (t) => {
    const w = await led(t)
    await prepare(w)
    assert.equal((await turns(w, T1.own, TURNS, during && (() => during(w)), more)).length, MOST)
    assert.equal((await toldInVain(w, P.own, T1.own)).length, 1)
    assert.deepEqual(w.deliverable(w.io.task, (r) => r.delivery.taskId === T1.own && r.wake), [])
  })
}

test('LOOP-2 two open steps: each is reminded ' + MOST + ' times at most, the manager is told once', async (t) => {
  const w = await led(t)
  const { id, left, right } = await procedureTask(w)
  const got = await turns(w, id, TURNS)
  for (const step of [left, right]) assert.ok(got.filter((r) => r.text.includes(step)).length <= MOST, step + ': ' + got.length)
  assert.equal((await toldInVain(w, P.own, id)).length, 1)
})

test('LOOP-3 a blocked task whose hook resolved is reminded ' + MOST + ' times', async (t) => {
  const w = await led(t)
  accepted(await w.own(T1.own, 'taskboard_block_own', { taskId: T1.own, block: { reason: 'fbtest wait', hook: { kind: 'time', at: new Date(Date.now() + 400).toISOString() } } }))
  await until(() => w.task(T1.own).block?.unlockedAt, 'the hook resolves')
  await w.settle(12)
  const got = await turns(w, T1.own, TURNS)
  assert.ok(got.length >= 1 && got.length <= MOST + 1, 'the resolved hook itself, then ' + MOST + ' at most: ' + got.length)
  assert.equal((await toldInVain(w, P.own, T1.own)).length, 1)
})

test('LOOP-4 a watching task that fired reads the fire once and at most ' + MOST + ' reminders', async (t) => {
  const { doc, id, armId } = armed(base(), P.own, { ledBy: 'session-fishball-task-fbtest-old' })
  const w = await world(t, { doc })
  await fires(w, id)
  await w.settle(12)
  const all = []
  for (let i = 0; i < TURNS; i += 1) all.push(...(await w.taskTurn(id)).filter((r) => r.wake))
  assert.equal(all.filter((r) => r.key.endsWith(armId)).length, 1)
  assert.equal(followUps(all).length, MOST)
  assert.equal((await toldInVain(w, P.own, id)).length, 1)
})

for (const recover of [false, true]) for (const before of [1, 2, 3, 'told']) {
  test('LOOP-5 a restart (core ' + (recover ? 'recovers' : 'does not recover') + ' the session) after ' + (before === 'told' ? 'the manager was told' : before + ' reminder(s)') + ', and three more restarts: ' + MOST + ' reminders in all', async (t) => {
    let w = await led(t)
    let count = (await turns(w, T1.own, before === 'told' ? MOST + 2 : before)).length
    assert.equal(count, before === 'told' ? MOST : before, 'precondition')
    for (let i = 0; i < 4; i += 1) {
      // What waited in core's queue outlives the restart; the fake's queue does not, so it is carried over.
      const waiting = w.io.task.filter((r) => r.handed === null).map(clone)
      w = await world(t, { doc: clone(w.doc()), ...(recover ? { member: recovering } : {}) })
      w.io.task.unshift(...waiting)
      await w.settle(20)
      count += (await turns(w, T1.own, MOST + 2)).length
    }
    assert.equal(count, MOST)
  })
}

for (const [label, outcome, more] of [['is cut', O.interrupted, {}], ['fails', O.interrupted, { errorCode: 'QUOTA' }], ['ends with its host', O.teardown, {}]]) {
  test('LOOP-6 every second turn ' + label + ' after it read a reminder: those do not count, however many; ' + (MOST - 1) + ' more in completed turns end it, and the manager is told once', async (t) => {
    const w = await led(t)
    const seen = []
    for (let i = 0; i < 2 * TURNS; i += 1) {
      if (i % 2 === 0) seen.push((await turns(w, T1.own, 1)).length)
      else { seen.push((await takes(w, T1.own)).length); await w.taskTurn(T1.own, outcome, undefined, more) }
    }
    assert.deepEqual(seen, Array.from({ length: 2 * TURNS }, (_, i) => (i === 0 || i % 2 === 1 ? 1 : 0)), 'the first completed turn reads one, then every ' + label)
    assert.equal((await toldInVain(w, P.own, T1.own)).length, 0, 'one counts so far')
    assert.equal((await turns(w, T1.own, TURNS)).length, MOST - 1)
    assert.equal((await toldInVain(w, P.own, T1.own)).length, 1)
    assert.equal((await turns(w, T1.own, MOST)).length + (await toldInVain(w, P.own, T1.own)).length, 0, 'not again')
  })
}

for (const recover of [false, true]) for (const reported of [false, true]) {
  test('LOOP-7 every restart (core ' + (recover ? 'recovers' : 'does not recover') + ' the session; the board ' + (reported ? 'heard' : 'did not hear') + ' the turn end with its host first) cuts the turn that had just read a reminder: those do not count; ' + (MOST - 1) + ' more in completed turns end it, and the manager is told once', async (t) => {
    let w = await led(t)
    const keys = new Set()
    const notices = (life) => { for (const r of life.io.project) if (r.wake && r.delivery.projectId === P.own && /\bremind/i.test(r.summary)) keys.add(r.key); return keys }
    const lives = [(await turns(w, T1.own, 1)).length]
    for (let i = 0; i < 8; i += 1) {
      lives.push((await takes(w, T1.own)).length)
      if (reported) await w.taskTurn(T1.own, O.teardown)
      notices(w)
      w = await world(t, { doc: clone(w.doc()), ...(recover ? { member: recovering } : {}) })
      await w.settle(20)
    }
    assert.deepEqual(lives, Array(9).fill(1), 'one in a completed turn, then one in every life')
    assert.equal(notices(w).size, 0, 'one counts so far')
    assert.equal((await turns(w, T1.own, TURNS)).length, MOST - 1)
    // Main's queue outlives the restarts, the fake's does not: every life's notice counts, by its key.
    assert.equal(notices(w).size, 1)
  })
}

test('LOOP-8 a worker that ran again, without a report, is a change: ' + MOST + ' more reminders and one more notice', async (t) => {
  const w = await led(t)
  await w.worker(T1.own, WORKER, 'idle')
  for (let i = 0; i < 2; i += 1) {
    assert.equal((await turns(w, T1.own, TURNS / 2)).length, MOST, 'round ' + i)
    assert.equal((await toldInVain(w, P.own, T1.own)).length, 1, 'round ' + i)
    await w.setWorker(WORKER, 'running')
    await w.setWorker(WORKER, 'idle')
  }
})

/** How often the board has it that the task was reminded in vain. */
const counted = (w) => w.doc().wakes[T1.own]?.stall?.count ?? 0
for (const [who, stops, lifts] of [
  // A turn its manager stopped is reported by core as an interrupted one of a task whose stop the board knows.
  ['its manager', async (w) => { accepted(await w.act(P.own, W1.action.stop, { taskId: T1.own })); await w.taskTurn(T1.own, O.interrupted) }, async (w) => accepted(await w.act(P.own, W1.action.resume, { taskId: T1.own }), 'resume')],
  ['the owner', (w) => w.taskTurn(T1.own, O.stopped), (w) => w.ownerSays(T1.own)],
]) for (const before of [0, 1, 2]) {
  test('LOOP-9 a reminder read in a turn that ' + who + ' stopped, after ' + before + ' that count: it is not counted and nobody is told; after the stop is lifted ' + MOST + ' more are given', async (t) => {
    const w = await led(t)
    assert.equal((await turns(w, T1.own, before)).length, before, 'precondition')
    assert.equal((await takes(w, T1.own)).length, 1, 'precondition: the next one is read')
    const count = counted(w)
    await stops(w)
    await w.settle(12)
    assert.equal(counted(w), count, 'not counted')
    assert.equal((await toldInVain(w, P.own, T1.own)).length, 0)
    await lifts(w)
    // The manager's resume is a message of its own to the task, no reminder.
    const got = (await turns(w, T1.own, TURNS)).filter((r) => !r.text.startsWith('Message from your Project manager'))
    assert.equal(got.length, MOST, json(got.map((r) => r.text.slice(0, 200))))
  })
}

// ------------------------------------------------- where a reminder's turn goes on, or makes progress (final review, round 3)

test('CAP-P1 a restart cuts the turn that read the third reminder and core runs that turn on; it completes without reading another: that reminder does not count, one more does, then the manager is told once', async (t) => {
  let w = await led(t)
  assert.equal((await turns(w, T1.own, 2)).length, 2, 'precondition: two count')
  assert.equal((await takes(w, T1.own)).length, 1, 'precondition: the third is read')
  w = await world(t, { doc: clone(w.doc()), member: recovering })
  await w.settle(20)
  // The turn that goes on takes nothing new: what waits stays in the queue until it has ended.
  const waiting = w.io.task.filter((r) => r.handed === null)
  for (const r of waiting) r.handed = 'fbtest-parked'
  await w.taskTurn(T1.own)
  for (const r of waiting) r.handed = null
  await w.settle(12)
  assert.equal((await toldInVain(w, P.own, T1.own)).length, 0, 'the cut one does not count')
  assert.equal((await turns(w, T1.own, TURNS)).length, 1, 'one more counts')
  assert.equal((await toldInVain(w, P.own, T1.own)).length, 1)
})

test('CAP-P2 the session makes progress (its own report) in the very turn that read a reminder: the count starts again, three more reminders before its manager is told', async (t) => {
  const w = await led(t)
  const first = await turns(w, T1.own, 1, () => w.own(T1.own, 'taskboard_report_own', { taskId: T1.own, text: 'fbtest progress' }))
  assert.equal(first.length, 1, 'precondition: a reminder was read in the turn that reports')
  assert.equal((await turns(w, T1.own, TURNS)).length, MOST, 'reminders after the progress')
  assert.equal((await toldInVain(w, P.own, T1.own)).length, 1)
})

// ------------------------------------------------- turns longer than the queue's quiet window (measured, 2026-12-24)

/** The waking records that wait for the task's session. */
const live = (w, id) => w.deliverable(w.io.task, (r) => r.delivery.taskId === id && r.wake)
/**
 * One turn that outlasts the quiet window: what waits was handed over while it ran, so the board hears of the turn's end first and of
 * the reading only then; the next turn reads it. Answers those reminders.
 */
async function longTurn(w, id, outcome = O.completed, more = {}) {
  const taken = live(w, id)
  for (const record of taken) record.text = w.io.view().present(record, [record]).map((part) => part.text ?? '').join('\n')
  const at = Date.now()
  w.longTurns = (w.longTurns ?? 0) + 1
  const fact = { taskId: id, sessionId: w.sessionOf(id), turn: w.longTurns, seq: ++w.io.seq, startedAtMs: at, endedAtMs: at, outcome, admitted: [], ...more }
  for (const fn of [...w.io.taskEnds]) fn(clone(fact))
  await w.settle(8)
  for (const record of taken) { record.handed = 'admitted'; await w.io.view().settle(record, 'admitted') }
  await w.settle(8)
  return followUps(taken)
}

test('LOOP-10 every turn ends before the board hears that the waiting reminder was read: ' + MOST + ' reminders, never two waiting, then none; the manager is told once', async (t) => {
  const w = await led(t)
  let given = 0
  for (let i = 0; i < TURNS; i += 1) {
    given += (await longTurn(w, T1.own)).length
    assert.ok(live(w, T1.own).length <= 1, 'one waits at most, after turn ' + (i + 1))
  }
  assert.equal(given, MOST)
  assert.deepEqual(live(w, T1.own), [])
  assert.equal((await toldInVain(w, P.own, T1.own)).length, 1)
})

test('LOOP-11 the same with two open steps: each step has one reminder waiting at most and reads ' + MOST + ' after the last change; the manager is told once', async (t) => {
  const w = await led(t)
  const { id, left, right } = await procedureTask(w)
  await toldInVain(w, P.own, id)
  await w.own(id, 'taskboard_report_own', { taskId: id, text: 'fbtest a change' })
  const given = []
  for (let i = 0; i < TURNS; i += 1) {
    given.push(...await longTurn(w, id))
    for (const step of [left, right]) assert.ok(live(w, id).filter((r) => JSON.stringify(r.payloadRef).includes(step)).length <= 1, step)
  }
  for (const step of [left, right]) assert.equal(given.filter((r) => r.text.includes(step)).length, MOST, step)
  assert.deepEqual(live(w, id), [])
  assert.equal((await toldInVain(w, P.own, id)).length, 1)
})

for (const [label, outcome, more] of [['are cut', O.interrupted, {}], ['fail', O.interrupted, { errorCode: 'QUOTA' }], ['end with their host', O.teardown, {}]]) {
  test('LOOP-12 long turns of which some ' + label + ': a reminder counts only when the turn that read it ended normally; after ' + MOST + ' of those none follows and the manager is told once', async (t) => {
    const w = await led(t)
    let [counted3, others, read] = [0, 0, 0]
    for (let i = 0; i < 3 * TURNS; i += 1) {
      // Of the turns that read a reminder every second one goes wrong, until some have.
      const wrong = read > 0 && others < 4 && (counted3 + others) % 2 === 1
      if (wrong) others += read
      else counted3 += read
      read = (await longTurn(w, T1.own, wrong ? outcome : O.completed, wrong ? more : {})).length
    }
    assert.deepEqual([counted3, others, live(w, T1.own).length], [MOST, others, 0], 'counted, not counted: ' + [counted3, others])
    assert.ok(others > 0, 'precondition: some were read in turns that went wrong')
    assert.equal((await toldInVain(w, P.own, T1.own)).length, 1)
  })
}

for (const [label, change] of Object.entries({
  'the task\'s own report': (w) => w.own(T1.own, 'taskboard_report_own', { taskId: T1.own, text: 'fbtest report' }),
  'the owner\'s words': (w) => w.ownerSays(T1.own),
})) {
  test('LOOP-13 long turns: ' + label + ' after two reminders start the count again', async (t) => {
    const w = await led(t)
    let given = 0
    while (given < 2) given += (await longTurn(w, T1.own)).length
    await longTurn(w, T1.own)
    await change(w)
    const after = []
    for (let i = 0; i < TURNS; i += 1) after.push(...await longTurn(w, T1.own))
    assert.equal(after.length, MOST, 'read after it')
    assert.equal((await toldInVain(w, P.own, T1.own)).length, 1)
  })
}
