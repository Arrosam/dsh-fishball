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
