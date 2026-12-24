/**
 * Simple watches (docs/design/simple-watch): what a check comes to, written from the requirement alone. A failed check is dropped, shown on the
 * watch and no failure of its task; the watch goes on. A quiet check is no reminder and leaves no trace. A watch that found what it waits for
 * stops and releases what waits for it, once. Closing pauses it. Old cards stay as they are; a damaged watch is refused.
 * World: ./simple-watch/world.mjs. Techniques: decision table (lane x how the check's turn ended), state transition, EP.
 */
import assert from 'node:assert/strict'
import test from 'node:test'
import { failureOf } from './ps1-worker/world.mjs'
import { memoryBoardStore } from './v4-support.mjs'
import { taskRecord } from './tb2a/world.mjs'
import { CODE, HOUR, MINUTE, O, OLD, P, PROMPT, ROUTE, S, START, STATE, T1, TOOL, accepted, board, clone, json, oldCards, refused, tid, watchBoard, watchWorld } from './simple-watch/world.mjs'

const EVERY = 10
const STEP = EVERY * MINUTE
const ERROR = 'QUOTA'
const newest = (w, id) => w.checks(id).at(-1)
const isCheck = (record) => record.payloadRef?.checkId !== undefined
/** Per lane: a watch past its first check, whose session's turns are `turn(outcome, more)`, and who may read of its failures. */
const LANES = Object.freeze({
  task: { make: (w) => w.running(P.own, { everyMinutes: EVERY }), turn: (w, id) => (outcome, more) => w.taskTurn(id, outcome, undefined, more), project: P.own },
  'work task': {
    make: async (w) => { accepted(await w.manage(P.own, TOOL.update, { id: T1.own, watch: { prompt: PROMPT, everyMinutes: EVERY } })); await w.pass(STEP); await w.leaveOut(newest(w, T1.own)); return T1.own },
    turn: (w, id) => (outcome, more) => w.taskTurn(id, outcome, undefined, more), project: P.own,
  },
  project: { make: async (w) => (await w.addWatch(P.own, { everyMinutes: EVERY, target: 'project' })).id, turn: (w) => (outcome, more) => w.projectTurn(P.own, outcome, more), project: P.own },
  main: { make: async (w) => (await w.addWatch(P.default, { everyMinutes: EVERY, target: 'project' })).id, turn: (w) => (outcome, more) => w.projectTurn(P.default, outcome, more), project: P.default },
})
/** A watch of that lane with a check just queued. */
async function due(t, lane) {
  const w = await watchWorld(t)
  const id = await LANES[lane].make(w)
  await w.pass(STEP)
  assert.equal(newest(w, id).handed, null, 'precondition: a check waits')
  return { w, id, record: newest(w, id), turn: LANES[lane].turn(w, id), project: LANES[lane].project }
}
async function noFailure(w, id, project, told, label) {
  assert.equal(await failureOf(w, id, project), undefined, label + ': no failure of the task')
  assert.deepEqual(w.told(id).filter((record) => !told.includes(record)).filter((record) => /^(failed|unhandled|start)/.test(record.key) || record.payloadRef?.failure !== undefined), [], label + ': no notice to a manager')
}
const goesOn = async (w, id) => { const { key } = newest(w, id); await w.pass(w.watch(id).dueAt - Date.now()); assert.notEqual(newest(w, id).key, key, 'the next check comes'); assert.equal(w.watch(id).state, STATE.armed) }

for (const lane of Object.keys(LANES)) {
  test('SW-OUT-01 ' + lane + ' lane: a check whose turn completes leaves its time on the watch and nothing else; the watch goes on', async (t) => {
    const { w, id, record, turn, project } = await due(t, lane)
    const told = w.told(id)
    await w.pass(2 * MINUTE)
    const at = Date.now()
    const got = await turn(O.completed)
    assert.ok(got.some(({ key }) => key === record.key), 'read')
    assert.deepEqual([w.watch(id).lastCheck, (await w.view(id)).lastCheck], [{ at }, { at }])
    await noFailure(w, id, project, told, lane)
    await goesOn(w, id)
  })
  for (const read of [true, false]) {
    test('SW-OUT-02 ' + lane + ' lane: a check whose turn ends with an error, its prompt ' + (read ? 'read' : 'not read (core drops it first)') + ': the watch shows the failure and goes on; no failure of the task, no notice, not tried again', async (t) => {
      const { w, id, record, turn, project } = await due(t, lane)
      const told = w.told(id)
      const checks = w.checks(id).length
      const at = Date.now()
      await w.fails(record, turn, { read, errorCode: ERROR })
      const { lastCheck, state, hold, nextCheckAt } = await w.view(id)
      assert.deepEqual([lastCheck.at, lastCheck.failed, state, hold, nextCheckAt], [at, true, STATE.armed, undefined, at + STEP])
      if (read) assert.equal(lastCheck.code, ERROR)
      assert.deepEqual(Object.keys(lastCheck).filter((key) => !['at', 'failed', 'code'].includes(key)), [], 'nothing internal in the view')
      await noFailure(w, id, project, told, lane)
      await w.pass(STEP - 1)
      assert.equal(w.checks(id).length, checks, 'not tried again')
      await w.pass(1)
      assert.equal(w.checks(id).length, checks + 1)
      await turn(O.completed)
      assert.deepEqual((await w.view(id)).lastCheck, { at: at + STEP }, 'the next good check replaces it')
    })
  }
  test('SW-OUT-03 ' + lane + ' lane: core could not run the session for the check: it shows as failed, without a failure of the task', async (t) => {
    const { w, id, record, project } = await due(t, lane)
    const told = w.told(id)
    await w.leaveOut(record, true)
    assert.deepEqual([w.watch(id).lastCheck.at, w.watch(id).lastCheck.failed], [Date.now(), true])
    await noFailure(w, id, project, told, lane)
    await goesOn(w, id)
  })
  test('SW-OUT-04 ' + lane + ' lane: the owner stops the check\'s turn: no failed check, no failure of the task', async (t) => {
    const { w, id, record, turn, project } = await due(t, lane)
    const told = w.told(id)
    record.handed = 'admitted'
    await w.io.view().settle(record, 'admitted')
    await turn(O.stopped)
    const { lastCheck, state } = await w.view(id)
    assert.deepEqual([lastCheck?.failed, state], [undefined, STATE.armed])
    await noFailure(w, id, project, told, lane)
  })
}

for (const read of [true, false]) {
  test('SW-OUT-05 a later turn of that session that is no check fails: that is a failure of the task as ever, also right after a failed check (its prompt ' + (read ? '' : 'not ') + 'read)', async (t) => {
    const { w, id, record, turn } = await due(t, 'task')
    await w.fails(record, turn, { read })
    assert.equal(await failureOf(w, id), undefined, 'precondition')
    await w.pass(MINUTE)
    await w.taskTurn(id, O.interrupted, undefined, { error: true, errorCode: ERROR })
    assert.notEqual(await failureOf(w, id), undefined)
    assert.equal(w.told(id).filter((notice) => notice.payloadRef.failure !== undefined).length, 1)
  })
}
test('SW-OUT-06 a turn that is no check fails: after a good check, and when a check was left out while it ran', async (t) => {
  const { w, id, turn } = await due(t, 'task')
  await turn(O.completed)
  await w.pass(MINUTE)
  await turn(O.interrupted, { error: true, errorCode: ERROR })
  assert.notEqual(await failureOf(w, id), undefined, 'after a good check')
  await turn(O.completed)
  assert.equal(await failureOf(w, id), undefined, 'a completed turn ends it')
  const startedAtMs = Date.now()
  await w.pass(w.watch(id).dueAt - Date.now())
  await w.leaveOut(newest(w, id))
  await turn(O.interrupted, { error: true, errorCode: 'OTHER', startedAtMs })
  assert.notEqual(await failureOf(w, id), undefined, 'the check was left out of the turn that failed')
})
test('SW-OUT-07 the very first turn fails before the session read its brief: a failed start, told to the manager once; no check until it is started', async (t) => {
  const w = await watchWorld(t)
  const { id } = await w.addWatch(P.own, { everyMinutes: EVERY })
  await w.pass(STEP)
  await w.taskTurn(id, O.interrupted, undefined, { error: true, errorCode: ERROR })
  assert.notEqual(await failureOf(w, id), undefined)
  for (let i = 0; i < 3; i += 1) await w.pass(STEP)
  assert.equal(new Set(w.told(id).map(({ key }) => key)).size, 1, json(w.told(id).map(({ key }) => key)))
  assert.equal(w.starts(id).length, 1, 'nothing starts it again by itself')
})
test('SW-OUT-08 the very first turn fails after the session read its brief: a failed check, no failure of the task', async (t) => {
  const w = await watchWorld(t)
  const { id } = await w.addWatch(P.own, { everyMinutes: EVERY })
  await w.pass(STEP)
  await w.firstTurn(id, O.interrupted, undefined, { error: true, errorCode: ERROR })
  assert.deepEqual((await w.view(id)).lastCheck, { at: Date.now(), failed: true, code: ERROR })
  await noFailure(w, id, P.own, [], 'first')
  await w.pass(STEP)
  assert.equal(w.checks(id).length, 1)
})
test('SW-OUT-09 a turn of the Project\'s session or of main touches the watches that wake it only', async (t) => {
  const w = await watchWorld(t)
  const own = (await w.addWatch(P.own, { everyMinutes: EVERY, target: 'project' })).id
  const sib = (await w.addWatch(P.sib, { everyMinutes: EVERY, target: 'project' })).id
  const main = (await w.addWatch(P.default, { everyMinutes: EVERY, target: 'project' })).id
  await w.pass(STEP)
  const seen = () => [own, sib, main].map((id) => w.watch(id).lastCheck?.at)
  await w.projectTurn(P.own)
  assert.deepEqual(seen(), [Date.now(), undefined, undefined])
  await w.projectTurn(P.default)
  assert.deepEqual(seen(), [Date.now(), undefined, Date.now()])
})

/** The session reads `record` and its turn lasts over the next round, which core leaves out because it is busy. */
async function longTurn(w, id, record) {
  const startedAtMs = Date.now()
  record.handed = 'admitted'
  await w.io.view().settle(record, 'admitted')
  await w.pass(STEP)
  assert.notEqual(newest(w, id), record, 'precondition: a further round came')
  await w.leaveOut(newest(w, id))
  await w.pass(MINUTE)
  return startedAtMs
}
for (const lane of ['task', 'work task', 'project', 'main']) {
  test('SW-OUT-23 ' + lane + ' lane: a check\'s turn longer than the interval completes: the check is on the watch', async (t) => {
    const { w, id, record, turn } = await due(t, lane)
    const startedAtMs = await longTurn(w, id, record)
    await turn(O.completed, { startedAtMs })
    assert.deepEqual((await w.view(id)).lastCheck, { at: Date.now() })
  })
  test('SW-OUT-24 ' + lane + ' lane: a check\'s turn longer than the interval ends with an error: a failed check on the watch, no failure of the task', async (t) => {
    const { w, id, record, turn, project } = await due(t, lane)
    const told = w.told(id)
    const startedAtMs = await longTurn(w, id, record)
    await turn(O.interrupted, { error: true, errorCode: ERROR, startedAtMs })
    await noFailure(w, id, project, told, lane)
    assert.deepEqual((await w.view(id)).lastCheck, { at: Date.now(), failed: true, code: ERROR })
  })
}
for (const [what, change] of Object.entries({
  paused: (w, id) => w.manage(P.own, TOOL.watch, { id, action: 'pause' }), 'given another prompt': (w, id) => w.manage(P.own, TOOL.update, { id, watch: { prompt: 'x' } }),
  'reported as found': (w, id) => w.own(id, TOOL.own, { taskId: id, action: 'found', armId: w.watch(id).id, text: 'x' }),
  'paused and resumed': async (w, id) => { accepted(await w.manage(P.own, TOOL.watch, { id, action: 'pause' })); return w.manage(P.own, TOOL.watch, { id, action: 'resume' }) },
})) {
  test('SW-OUT-26 the watch is ' + what + ' while its check\'s turn runs, and that turn ends with an error: still no failure of the task, no notice to its manager; the next turn that fails is one', async (t) => {
    const { w, id, record, turn, project } = await due(t, 'task')
    const startedAtMs = Date.now()
    record.handed = 'admitted'
    await w.io.view().settle(record, 'admitted')
    await w.pass(MINUTE)
    accepted(await change(w, id))
    const told = w.told(id)
    await turn(O.interrupted, { error: true, errorCode: ERROR, startedAtMs })
    await noFailure(w, id, project, told, what)
    await w.pass(MINUTE)
    await turn(O.interrupted, { error: true, errorCode: ERROR })
    assert.notEqual(await failureOf(w, id), undefined, 'a later turn, no check')
  })
}
for (const outcome of [O.stopped, O.teardown, O.completed]) {
  test('SW-OUT-27 a check\'s turn ends ' + outcome + ' after it was read: a later turn that is no check and fails is a failure of the task', async (t) => {
    const { w, id, record, turn } = await due(t, 'task')
    const { version } = w.task(id)
    record.handed = 'admitted'
    await w.io.view().settle(record, 'admitted')
    await turn(outcome)
    assert.equal(await failureOf(w, id), undefined, 'precondition')
    assert.equal(w.task(id).version, version)
    await w.ownerSays(id)
    await w.pass(MINUTE)
    await turn(O.interrupted, { error: true, errorCode: ERROR })
    assert.notEqual(await failureOf(w, id), undefined)
    assert.deepEqual(Object.keys(await w.view(id)).filter((key) => ['running', 'taken'].includes(key)), [], 'nothing internal in the view')
  })
}
test('SW-OUT-25 one turn of the Project\'s session takes the checks of two watches: both show it', async (t) => {
  const w = await watchWorld(t)
  const ids = [await w.addWatch(P.own, { everyMinutes: EVERY, target: 'project' }), await w.addWatch(P.own, { everyMinutes: EVERY, target: 'project' })].map(({ id }) => id)
  await w.pass(STEP)
  assert.equal((await w.projectTurn(P.own)).filter(isCheck).length, 2)
  assert.deepEqual(ids.map((id) => w.watch(id).lastCheck), [{ at: Date.now() }, { at: Date.now() }])
})

// ------------------------------------------------------------------------------------------------------- quiet checks

for (const lane of ['task', 'project', 'main']) {
  test('SW-OUT-10 ' + lane + ' lane: six quiet checks in a row leave the watch armed, wake nobody else and leave no activity on the card', async (t) => {
    const { w, id, turn, project } = await due(t, lane)
    const told = w.told(id)
    const other = () => json([w.doc().activity[id], w.doc().wakes[id]?.streak, w.doc().wakes[id]?.stall, w.task(id).version])
    const before = other()
    const lanes = () => [...w.io.task, ...w.io.project].filter((record) => record.wake && !isCheck(record) && json(record).includes(id)).length
    const others = lanes()
    for (let i = 0; i < 6; i += 1) { await turn(O.completed); await w.pass(STEP) }
    assert.equal(w.watch(id).state, STATE.armed)
    assert.deepEqual([other(), lanes()], [before, others])
    await noFailure(w, id, project, told, lane)
    assert.equal(newest(w, id).handed, null, 'and the next check is there')
  })
}
test('SW-OUT-11 the reminders of ordinary work still stop at three, with or without a watch on the task; checks go on after them', async (t) => {
  const w = await watchWorld(t, { doc: board({ led: [T1.own, T1.sib] }) })
  accepted(await w.manage(P.own, TOOL.update, { id: T1.own, watch: { prompt: PROMPT, everyMinutes: 1 } }))
  const reminders = { [T1.own]: 0, [T1.sib]: 0 }
  let checks = 0
  for (let i = 0; i < 10; i += 1) {
    for (const id of [T1.own, T1.sib]) for (const record of await w.taskTurn(id)) {
      if (isCheck(record)) checks += 1
      else if (record.wake) reminders[id] += 1
    }
    await w.pass(MINUTE)
  }
  assert.equal(reminders[T1.sib], 3, 'harness: a task without a watch')
  assert.equal(reminders[T1.own], 3)
  assert.equal(checks, 9)
  assert.equal(w.watch(T1.own).state, STATE.armed)
  for (const [id, manager] of [[T1.own, P.own], [T1.sib, P.sib]]) assert.equal(w.managerLane(manager, id).filter((record) => record.payloadRef?.failure === 'unhandled').length, 1, 'its manager is told once')
})

// ------------------------------------------------------------------------------------------------------- found

const waitFor = (taskId) => ({ title: 'fbtest waiting', goal: 'g', criteria: 'c', background: 'b', status: S.blocked, block: { reason: 'fbtest wait', hook: { kind: 'dependency', taskId } } })
const dependent = async (w, taskId) => accepted(await w.manage(P.own, TOOL.add, { tasks: [waitFor(taskId)] })).created[0].id
const lifted = (w, id) => w.task(id).block?.unlockedAt !== undefined
const FINDERS = Object.freeze({
  'the task\'s session': { target: 'task', make: (w) => w.running(P.own, { everyMinutes: EVERY }), found: (w, id, text) => w.own(id, TOOL.own, { taskId: id, action: 'found', armId: w.watch(id).id, text }) },
  'the Project\'s session': { target: 'project', make: async (w) => (await w.addWatch(P.own, { everyMinutes: EVERY, target: 'project' })).id, found: (w, id, text) => w.manage(P.own, TOOL.watch, { id, action: 'found', armId: w.watch(id).id, text }) },
})
for (const [who, { make, found }] of Object.entries(FINDERS)) {
  test('SW-OUT-12 found by ' + who + ': the text is the latest report, the watch stops, and the task that waits for it is released exactly once', async (t) => {
    const w = await watchWorld(t)
    const id = await make(w)
    const waiting = await dependent(w, id)
    await w.pass(STEP)
    const wakesOf = () => [...w.io.task, ...w.io.project].filter((record) => record.wake && record.payloadRef.taskIds?.includes(waiting)).length
    assert.deepEqual([lifted(w, waiting), wakesOf()], [false, 0], 'a check alone releases nothing')
    accepted(await found(w, id, 'fbtest the lamp is there'))
    const at = Date.now()
    assert.deepEqual([w.task(id).status, w.watch(id).state, w.watch(id).firedAt, w.watch(id).dueAt, w.task(id).latestReport], [S.watching, STATE.fired, at, undefined, { text: 'fbtest the lamp is there', at }])
    const view = await w.view(id)
    assert.deepEqual([view.state, view.firedAt, view.nextCheckAt], [STATE.fired, at, undefined])
    await w.look()
    assert.deepEqual([lifted(w, waiting), wakesOf()], [true, 1], json(w.task(waiting)))
    await w.pass(3 * STEP)
    assert.equal(w.checks(id).filter((record) => record.timeMs > at).length, 0, 'no further check')
    accepted(await w.manage(P.own, TOOL.watch, { id, action: 'resume' }))
    accepted(await found(w, id, 'again'))
    await w.look()
    assert.equal(wakesOf(), 1, 'released once')
  })
}
test('SW-OUT-13 a found watch wakes nobody about itself: no request to react or to arm it again', async (t) => {
  const w = await watchWorld(t)
  const id = await w.running(P.own, { everyMinutes: EVERY })
  await w.pass(STEP)
  await w.taskTurn(id, O.completed, async () => { accepted(await w.own(id, TOOL.own, { taskId: id, action: 'found', armId: w.watch(id).id, text: 'x' })) })
  const count = () => [w.laneOf(id).length, w.told(id).length]
  const before = count()
  for (let i = 0; i < 3; i += 1) { await w.taskTurn(id); await w.projectTurn(P.own); await w.pass(HOUR) }
  assert.deepEqual(count(), before)
})
test('SW-OUT-14 a found watch of a work task releases nothing: what waits for that task waits until it is done', async (t) => {
  const w = await watchWorld(t)
  accepted(await w.manage(P.own, TOOL.update, { id: T1.own, watch: { prompt: PROMPT, everyMinutes: EVERY } }))
  const waiting = await dependent(w, T1.own)
  accepted(await w.own(T1.own, TOOL.own, { taskId: T1.own, action: 'found', armId: w.watch(T1.own).id, text: 'x' }))
  await w.look()
  assert.equal(lifted(w, waiting), false)
  accepted(await w.manage(P.own, TOOL.update, { id: T1.own, status: S.done }))
  await w.look()
  assert.equal(lifted(w, waiting), true)
})

// ------------------------------------------------------------------------------------------------------- close and reopen

const reopen = (w, id, instruction) => w.ownerPost(ROUTE.reopen, { taskId: id, expectedVersion: w.task(id).version, instruction })
for (const [kind, started] of [['with its session', true], ['whose first check never came', false]]) {
  test('SW-OUT-15 a dropped watching task ' + kind + ': its watch is paused, nothing checks; reopened it stays paused, the instruction reaches ' + (started ? 'its session' : 'its manager') + ' and resuming starts it', async (t) => {
    const w = await watchWorld(t)
    const id = started ? await w.running(P.own, { everyMinutes: EVERY }) : (await w.addWatch(P.own, { everyMinutes: EVERY })).id
    accepted(await w.manage(P.own, TOOL.update, { id, status: S.dropped }))
    assert.deepEqual([w.watch(id).state, w.watch(id).dueAt, w.watch(id).prompt], [STATE.paused, undefined, PROMPT])
    const count = () => [w.checks(id).length, w.starts(id).length]
    const before = count()
    await w.pass(3 * STEP)
    assert.equal((await w.manage(P.own, TOOL.watch, { id, action: 'resume' })).ok, false, 'a closed task\'s watch does not run')
    accepted(await reopen(w, id, 'fbtest look at the other shop too'))
    assert.deepEqual([w.task(id).status, w.watch(id).state], [S.watching, STATE.paused])
    const lane = started ? w.laneOf(id) : w.managerLane(P.own, id)
    const got = lane.filter((record) => record.wake && record.handed === null && w.io.view().present(record, [record]).some(({ text }) => text.includes('fbtest look at the other shop too')))
    assert.equal(got.length, 1, json(lane.map(({ key }) => key)))
    await w.pass(3 * STEP)
    assert.deepEqual(count(), before, 'no check while paused')
    accepted(await w.manage(P.own, TOOL.watch, { id, action: 'resume' }))
    assert.deepEqual([w.watch(id).state, w.watch(id).dueAt], [STATE.armed, Date.now() + STEP])
  })
}
test('SW-OUT-16 a work task that is done or dropped pauses its watch; reopened it stays paused until someone resumes it', async (t) => {
  for (const [id, manager, status] of [[T1.own, P.own, S.done], [T1.sib, P.sib, S.dropped]]) {
    const w = await watchBoardOnce(t)
    accepted(await w.manage(manager, TOOL.update, { id, watch: { prompt: PROMPT, everyMinutes: EVERY } }))
    accepted(await w.manage(manager, TOOL.update, { id, status }))
    assert.equal(w.watch(id).state, STATE.paused, status)
    await w.pass(3 * STEP)
    assert.deepEqual(w.checks(id), [])
    accepted(await reopen(w, id, 'fbtest go on'))
    assert.deepEqual([w.task(id).status, w.watch(id).state], [S.inProgress, STATE.paused])
    accepted(await w.manage(manager, TOOL.watch, { id, action: 'resume' }))
    await w.pass(STEP)
    assert.equal(w.checks(id).length, 1)
  }
})
let clocked
/** A board under the one fake clock of the test, booted as often as it asks. */
async function watchBoardOnce(t) { if (clocked === t) return watchBoard(t, { doc: board() }); clocked = t; return watchWorld(t) }
test('SW-OUT-17 a found watch whose task is dropped and reopened is paused, and checks nothing', async (t) => {
  const w = await watchWorld(t)
  const { id } = await w.addWatch(P.own, { everyMinutes: EVERY, target: 'project' })
  accepted(await w.manage(P.own, TOOL.watch, { id, action: 'found', armId: w.watch(id).id, text: 'x' }))
  accepted(await w.ownerPost(ROUTE.drop, { taskId: id, expectedVersion: w.task(id).version }))
  assert.equal(w.watch(id).dueAt, undefined)
  accepted(await reopen(w, id, 'fbtest watch again'))
  assert.equal(w.watch(id).state, STATE.paused)
  await w.pass(3 * STEP)
  assert.deepEqual(w.checks(id), [])
})

// ------------------------------------------------------------------------------------------------------- stored boards

const GOOD = Object.freeze({ id: 'wa_fbtest', prompt: PROMPT, everyMinutes: 60, target: 'task', state: STATE.armed, dueAt: START + HOUR })
const stored = (watch) => ({ ...clone(board()), tasks: [{ ...clone(taskRecord({ id: tid(90), projectId: P.own, status: S.watching })), kind: 'watching', note: '', taskSessionId: null, watch: clone(watch) }] })
/** Whether the board's strict reader takes that stored watch (DSH reads the domain through the same check, which the memory domain leaves out). */
const reads = async (watch) => (await memoryBoardStore(stored(watch))).restamp().then(() => true, ({ code }) => (code === 'board-unavailable' ? false : code))
test('SW-OUT-18 a stored watch in each of its states is read; a damaged one makes the board refuse, never repair', async () => {
  const { dueAt: _due, ...still } = GOOD
  for (const watch of [GOOD, { ...GOOD, target: 'project', everyMinutes: 1 }, { ...still, state: STATE.paused }, { ...still, state: STATE.fired, firedAt: 5 }, { ...GOOD, lastCheck: { at: 5, failed: true, code: 'X' }, running: { key: 'check:wa_fbtest:1', at: 1 } }]) {
    assert.equal(await reads(watch), true, json(watch))
  }
  const { id: _id, ...noId } = GOOD
  for (const [label, watch] of Object.entries({
    'a blank prompt': { ...GOOD, prompt: ' ' }, 'no arm': noId, 'an unknown state': { ...GOOD, state: 'retired' }, 'an unknown target': { ...GOOD, target: 'main' },
    'zero minutes': { ...GOOD, everyMinutes: 0 }, 'half a minute': { ...GOOD, everyMinutes: 0.5 }, 'minutes as text': { ...GOOD, everyMinutes: '60' }, 'armed without a deadline': still, 'a deadline as text': { ...GOOD, dueAt: 'soon' },
  })) assert.equal(await reads(watch), false, label)
})

test('SW-OUT-19 old cards on a board that goes on being used: neither their record nor their Project changes, and nothing is checked for them', async (t) => {
  const w = await watchWorld(t, { doc: board({ tasks: oldCards() }) })
  const old = () => json(Object.values(OLD).map((id) => w.task(id)))
  const before = old()
  await w.addWatch(P.own, { everyMinutes: 1, target: 'project' })
  for (let i = 0; i < 3; i += 1) await w.pass(24 * HOUR)
  assert.equal(old(), before)
  for (const id of Object.values(OLD)) assert.deepEqual([w.checks(id).length, w.starts(id).length], [0, 0], id)
})
test('SW-OUT-20 an old timer card still fires at its time and tells its manager', async (t) => {
  const cards = oldCards().map((card) => (card.id === OLD.armed ? { ...card, watch: { ...card.watch, dueAt: START + HOUR } } : card))
  const w = await watchWorld(t, { doc: board({ tasks: cards }) })
  await w.pass(HOUR - 1)
  assert.equal(w.watch(OLD.armed).state, STATE.armed)
  await w.pass(1)
  assert.equal(w.watch(OLD.armed).state, STATE.fired)
  assert.ok(w.managerLane(P.own, OLD.armed).some(({ wake }) => wake))
})
test('SW-OUT-21 an old scheduled watch that had found its reply still satisfies what waits for it, one that had not does not; nothing new may wait for either', async (t) => {
  const waits = (id, on) => clone(taskRecord({ id, projectId: P.own, status: S.blocked, block: { id: 'block:' + id, reason: 'fbtest', hook: { kind: 'dependency', taskId: on } } }))
  const [met, unmet] = [tid(91), tid(92)]
  const w = await watchWorld(t, { doc: board({ tasks: [...oldCards(), waits(met, OLD.replied), waits(unmet, OLD.scheduled)] }) })
  await w.look()
  assert.deepEqual([lifted(w, met), lifted(w, unmet)], [true, false], json([w.task(met), w.task(unmet)]))
  for (const on of [OLD.scheduled, OLD.replied, OLD.retired]) {
    const before = w.frozen()
    assert.equal((await w.manage(P.own, TOOL.add, { tasks: [waitFor(on)] })).ok, false, on)
    assert.equal((await w.manage(P.own, TOOL.update, { id: T1.own, status: S.blocked, block: waitFor(on).block })).ok, false, on)
    assert.equal(w.frozen(), before)
  }
  const { id } = await w.addWatch(P.own)
  accepted(await w.manage(P.own, TOOL.update, { id: unmet, status: S.blocked, block: waitFor(id).block }), 'relinked to a new watch')
})
test('SW-OUT-22 a hook is still how an old card\'s own session arms it; a watch with a prompt it refuses, and it cannot report it as found', async (t) => {
  const session = 'session-fishball-task-fbtest-old'
  const cards = oldCards().map((card) => (card.id === OLD.fired ? { ...card, taskSessionId: session } : card))
  const w = await watchWorld(t, { doc: board({ tasks: cards }) })
  const own = (args) => w.own(OLD.fired, TOOL.own, { taskId: OLD.fired, ...args })
  refused(await own({ watch: { prompt: PROMPT } }), CODE.conflict)
  assert.equal((await own({ action: 'found', armId: 'wa_old2', text: 'x' })).ok, false)
  accepted(await own({ hook: { title: 'fbtest again', kind: 'timer', delayMs: 60_000 } }))
  assert.deepEqual([w.watch(OLD.fired).state, w.watch(OLD.fired).dueAt], [STATE.armed, START + 60_000])
})
