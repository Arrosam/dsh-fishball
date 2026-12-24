/**
 * Simple watches (docs/design/simple-watch): the countdown, written from the requirement alone. When it ends, a full interval starts again at
 * once and one check goes to the session the watch wakes; however long the board was away, one catch-up. A held watch keeps its deadline.
 * World: ./simple-watch/world.mjs (the clock is the test's); the board's own timer: ./task-lane/world.mjs (its timers are mocked too).
 * Techniques: BVA (deadline - 1, deadline), state transition, decision table (hold reasons; what happens to a queued check).
 */
import assert from 'node:assert/strict'
import test from 'node:test'
import { TB2A, projectRecord, pid, taskRecord } from './tb2a/world.mjs'
import { heldDeletion } from './ps1-worker/unstarted.mjs'
import { laneWorld } from './task-lane/world.mjs'
import { CODE, HOUR, MINUTE, O, P, PROMPT, ROUTE, S, START, STATE, T1, TOOL, accepted, board, clone, json, refused, tid, watchBoard, watchWorld } from './simple-watch/world.mjs'

const EVERY = 10
const STEP = EVERY * MINUTE
const act = (w, action, id, manager = P.own) => w.manage(manager, TOOL.watch, { action, id })
const checkKeys = (w, id) => w.checks(id).map(({ key }) => key)
/** Whether core may still hand the queued check over, and whether it must throw it away. */
const fate = (w, record) => [w.io.view().isCurrent(record), w.io.view().isObsolete(record)]
const WANTED = [true, false]
const DEAD = [false, true]

// ------------------------------------------------------------------------------------------------------- the board's own timer

const LANE_TOOL = Object.freeze({ update: TOOL.update, watch: TOOL.watch })
const laneChecks = (w, id) => w.laneOf(id).filter((r) => r.payloadRef?.checkId !== undefined)
async function laneWatch(t, everyMinutes) {
  const w = await laneWorld(t)
  const id = await w.add('watched')
  await w.ok(LANE_TOOL.update, { id, watch: { prompt: PROMPT, everyMinutes } })
  return { w, id }
}
test('SW-CNT-01 the board wakes itself: nothing one millisecond early, one check at the deadline, and so for each further interval', async (t) => {
  const { w, id } = await laneWatch(t, EVERY)
  for (let round = 1; round <= 3; round += 1) {
    await w.advance(STEP - 1)
    assert.equal(laneChecks(w, id).length, round - 1, 'round ' + round + ', early')
    await w.advance(1)
    assert.equal(laneChecks(w, id).length, round, 'round ' + round)
    await w.taskTurn(id)
  }
})
test('SW-CNT-02 an interval of three hours, longer than any one timer of the board, ends once and on time', async (t) => {
  const { w, id } = await laneWatch(t, 180)
  for (let passed = 0; passed < 11; passed += 1) await w.advance(15 * MINUTE)
  await w.advance(15 * MINUTE - 1)
  assert.equal(laneChecks(w, id).length, 0)
  await w.advance(1)
  assert.equal(laneChecks(w, id).length, 1)
})
test('SW-CNT-03 a check core does not take is dropped, not published again: the card shows a failed check, the next one comes with the next interval', async (t) => {
  const { w, id } = await laneWatch(t, EVERY)
  const queue = w.core.instance.boardQueue
  const { enqueueForTask } = queue
  const tried = []
  queue.enqueueForTask = async (taskId, event) => { if (event.payloadRef?.checkId === undefined) return enqueueForTask(taskId, event); tried.push(event.key); throw Object.assign(new Error('fbtest'), { code: 'wake-unavailable' }) }
  const due = STEP + Date.now()
  await w.advance(STEP)
  for (const ms of [5_000, 10_000, 20_000, MINUTE, 5 * MINUTE]) await w.advance(ms)
  assert.equal(tried.length, 1, json(tried))
  const { watch } = await w.card(id)
  assert.deepEqual([watch.state, watch.lastCheck.at, watch.lastCheck.failed, watch.nextCheckAt], [STATE.armed, due, true, due + STEP])
  assert.equal((await w.card(id)).leadFailure, undefined)
  queue.enqueueForTask = enqueueForTask
  await w.advance(due + STEP - Date.now())
  assert.equal(laneChecks(w, id).length, 1)
  assert.equal(tried.length, 1)
})

// ------------------------------------------------------------------------------------------------------- the countdown

test('SW-CNT-04 the next interval counts from the end of the last, not from the end of the check\'s turn', async (t) => {
  const w = await watchWorld(t)
  const id = await w.running(P.own, { everyMinutes: EVERY })
  assert.equal(w.watch(id).dueAt, START + 2 * STEP)
  await w.pass(STEP)
  await w.pass(7 * MINUTE)
  await w.taskTurn(id)
  assert.equal(w.watch(id).dueAt, START + 3 * STEP)
  await w.pass(3 * MINUTE - 1)
  assert.equal(w.checks(id).length, 1)
  await w.pass(1)
  assert.equal(w.checks(id).length, 2)
})

for (const [lane, make] of Object.entries({
  task: (w) => w.running(P.own, { everyMinutes: EVERY }),
  project: async (w) => (await w.addWatch(P.own, { everyMinutes: EVERY, target: 'project' })).id,
  main: async (w) => (await w.addWatch(P.default, { everyMinutes: EVERY, target: 'project' })).id,
})) {
  test('SW-CNT-05 ' + lane + ' lane: after a long sleep one catch-up, then a full interval from that moment', async (t) => {
    const w = await watchWorld(t)
    const id = await make(w)
    await w.pass(37 * STEP + 1234)
    for (let i = 0; i < 3; i += 1) await w.look()
    assert.equal(w.checks(id).length, 1)
    assert.equal(w.watch(id).dueAt, Date.now() + STEP)
    await w.pass(STEP - 1)
    assert.equal(w.checks(id).length, 1)
    await w.pass(1)
    assert.equal(w.checks(id).length, 2)
  })
  test('SW-CNT-06 ' + lane + ' lane: a board opened again after days checks once; one opened again before the deadline keeps it', async (t) => {
    const first = await watchWorld(t)
    const id = await make(first)
    const { dueAt } = first.watch(id)
    first.stopRow()
    const soon = await watchBoard(t, { doc: first.doc() })
    assert.deepEqual([soon.checks(id).length, soon.watch(id).dueAt], [0, dueAt])
    soon.stopRow()
    t.mock.timers.setTime(Date.now() + 5 * 24 * HOUR)
    const later = await watchBoard(t, { doc: soon.doc() })
    await later.look()
    assert.deepEqual([later.checks(id).length, later.watch(id).dueAt], [1, Date.now() + STEP])
  })
  test('SW-CNT-07 ' + lane + ' lane: a check goes to the session the watch wakes and to no other, with its prompt, its arm and how to report it', async (t) => {
    const w = await watchWorld(t)
    const id = await make(w)
    await w.pass(STEP)
    const [record, ...more] = w.checks(id)
    assert.deepEqual(more, [])
    const session = { task: w.sessionOf(id), project: w.doc().projects.find((project) => project.id === P.own).projectSessionId, main: w.state.mainSessionId }[lane]
    assert.equal(record.target.sessionId, session)
    assert.match(record.key, new RegExp('^check:' + w.watch(id).id + ':\\d+$'))
    const text = w.io.view().present(record, [record]).map((part) => part.text).join('\n')
    for (const words of [PROMPT, id, w.watch(id).id, lane === 'task' ? TOOL.own : TOOL.watch, 'found']) assert.ok(text.includes(words), words + ': ' + text)
  })
}

test('SW-CNT-08 a one-minute watch nobody lets in: its rounds do not pile up, only the newest is still wanted', async (t) => {
  const w = await watchWorld(t)
  const id = await w.running(P.own, { everyMinutes: 1 })
  for (let i = 0; i < 6; i += 1) await w.pass(MINUTE)
  const open = w.checks(id).filter((record) => record.handed === null)
  assert.equal(open.length, 1, json(open.map(({ key }) => key)))
  assert.deepEqual(fate(w, open[0]), WANTED)
})

test('SW-CNT-09 core does not answer the publication for several rounds: once it does, only the newest round is still wanted, and nothing is left on the board', async (t) => {
  const w = await watchWorld(t)
  const id = await w.running(P.own, { everyMinutes: 1 })
  const queue = w.core.instance.boardQueue
  const { enqueueForTask } = queue
  const gate = Promise.withResolvers()
  queue.enqueueForTask = async (...args) => { await gate.promise; return enqueueForTask(...args) }
  for (let i = 0; i < 5; i += 1) await w.pass(MINUTE)
  assert.equal(w.checks(id).length, 0, 'harness: nothing accepted yet')
  gate.resolve()
  await w.settle(12)
  await w.look()
  const wanted = w.checks(id).filter((record) => record.handed === null && w.io.view().isCurrent(record))
  assert.equal(wanted.length, 1)
  assert.deepEqual(w.checks(id).filter((record) => !wanted.includes(record)).map((record) => w.io.view().isObsolete(record)).filter((dead) => !dead), [])
  assert.deepEqual(Object.values(w.doc().facts).filter((fact) => fact.checkId !== undefined), [])
  assert.equal((await w.taskTurn(id)).filter((record) => record.payloadRef.checkId !== undefined).length, 1)
})

test('SW-CNT-10 checks raise no version of the task: an edit against the version read before them still fits', async (t) => {
  const w = await watchWorld(t)
  accepted(await w.manage(P.own, TOOL.update, { id: T1.own, watch: { prompt: PROMPT, everyMinutes: 1 } }))
  const { version, updatedAt } = w.task(T1.own)
  await w.pass(MINUTE)
  await w.taskTurn(T1.own)
  await w.pass(MINUTE)
  await w.leaveOut(w.checks(T1.own).at(-1))
  await w.pass(MINUTE)
  await w.leaveOut(w.checks(T1.own).at(-1), true)
  await w.pass(MINUTE)
  assert.equal(w.checks(T1.own).length, 4)
  assert.deepEqual([w.task(T1.own).version, w.task(T1.own).updatedAt], [version, updatedAt])
  accepted(await w.manage(P.own, TOOL.update, { id: T1.own, note: 'fbtest', expectedVersion: version }))
})

test('SW-CNT-11 a round core left out because the session was busy is over: no lastCheck, nothing again before the next interval', async (t) => {
  const w = await watchWorld(t)
  const { id } = await w.addWatch(P.own, { everyMinutes: EVERY, target: 'project' })
  await w.pass(STEP)
  await w.leaveOut(w.checks(id)[0])
  await w.pass(STEP - 1)
  assert.deepEqual([w.checks(id).length, (await w.view(id)).lastCheck], [1, null])
  await w.pass(1)
  assert.equal(w.checks(id).length, 2)
})

// ------------------------------------------------------------------------------------------------------- the first check

test('SW-CNT-12 the first check of a watching task starts its session, once, with the check as its brief; the second goes to that session', async (t) => {
  const w = await watchWorld(t)
  const { id } = await w.addWatch(P.own, { everyMinutes: EVERY })
  await w.pass(STEP - 1)
  assert.deepEqual([w.starts(id).length, w.sessionOf(id)], [0, null])
  await w.pass(1)
  await w.look()
  assert.equal(w.starts(id).length, 1)
  const brief = w.starts(id)[0].request.brief.map((part) => part.text).join('\n')
  for (const words of [PROMPT, id, w.watch(id).id, TOOL.own]) assert.ok(brief.includes(words), words + ': ' + brief)
  assert.deepEqual(w.checks(id), [], 'never also a queued check')
  assert.deepEqual([w.watch(id).dueAt, w.told(id)], [START + 2 * STEP, []])
  const session = w.sessionOf(id)
  await w.firstTurn(id)
  await w.pass(STEP)
  assert.deepEqual([w.starts(id).length, w.checks(id).length, w.checks(id)[0].target.sessionId, w.sessionOf(id)], [1, 1, session, session])
})
test('SW-CNT-13 the start takes longer than several intervals: no second start and no check beside it; when it is through, checks go on', async (t) => {
  const w = await watchWorld(t)
  const gate = Promise.withResolvers()
  w.planTaskEnsure(() => ({ wait: gate.promise }))
  const { id } = await w.addWatch(P.own, { everyMinutes: 1 })
  for (let i = 0; i < 5; i += 1) await w.pass(MINUTE)
  assert.deepEqual([w.starts(id).length, w.checks(id).length], [1, 0])
  gate.resolve()
  await w.settle(12)
  await w.firstTurn(id)
  await w.pass(MINUTE)
  assert.deepEqual([w.starts(id).length, w.checks(id).length], [1, 1])
})
test('SW-CNT-14 the owner or a manager acts before the first check: a paused or dropped watch starts nothing, a changed one starts with the new prompt', async (t) => {
  const w = await watchWorld(t)
  const [paused, dropped, changed] = [await w.addWatch(P.own, { everyMinutes: 5 }), await w.addWatch(P.own, { everyMinutes: 5 }), await w.addWatch(P.own, { everyMinutes: 5 })].map(({ id }) => id)
  await w.pass(4 * MINUTE)
  accepted(await act(w, 'pause', paused))
  accepted(await w.manage(P.own, TOOL.update, { id: dropped, status: S.dropped }))
  accepted(await w.manage(P.own, TOOL.update, { id: changed, watch: { prompt: 'fbtest the new words' } }))
  await w.pass(MINUTE)
  assert.deepEqual([paused, dropped, changed].map((id) => w.starts(id).length), [0, 0, 0])
  await w.pass(4 * MINUTE)
  assert.deepEqual([paused, dropped, changed].map((id) => w.starts(id).length), [0, 0, 1])
  assert.ok(json(w.starts(changed)[0].request.brief).includes('fbtest the new words'))
})

// ------------------------------------------------------------------------------------------------------- holds

const watchOf = (id, projectId, target) => taskRecord({
  id, projectId, status: S.watching, kind: 'watching', goal: undefined, criteria: undefined, background: undefined, note: '', taskSessionId: null,
  watch: { id: 'wa_fbtest-seeded', prompt: PROMPT, everyMinutes: EVERY, target, state: STATE.armed, dueAt: START + STEP },
})
const X = pid(78)
const XW = tid(78)
const unstarted = (status) => { const doc = board({ tasks: [clone(watchOf(XW, X, 'project'))] }); return { ...doc, projects: [...doc.projects, { ...projectRecord({ id: X, name: 'fbtest held', status }), ...(status === 'start-failed' ? { firstTurn: 'failed' } : {}) }] } }
const startProject = (w, args) => w.manage(P.default, TB2A.tool.project, { action: 'start', id: X, ...args })
const forProject = async (w) => (await w.addWatch(P.sib, { everyMinutes: EVERY, target: 'project' })).id
const forTask = (w) => w.running(P.own, { everyMinutes: EVERY })
/** reason: how a watch comes to be held (after its board is up), and how that ends. */
const HOLDS = Object.freeze({
  'the owner stopped main': { hold: 'board-paused', make: forProject, on: (w) => w.projectTurn(P.default, O.stopped), off: (w) => w.ownerPost(ROUTE.settings, { resume: true }) },
  'the owner stopped main, a task\'s watch': { hold: 'board-paused', make: forTask, on: (w) => w.projectTurn(P.default, O.stopped), off: (w) => w.ownerPost(ROUTE.settings, { resume: true }) },
  'the owner stopped the task': { hold: 'stopped', make: forTask, on: (w, id) => w.taskTurn(id, O.stopped), off: (w, id) => w.ownerSays(id) },
  'its manager stopped the task': { hold: 'stopped', make: forTask, on: async (w, id) => accepted(await w.act(P.own, 'stop', { taskId: id })), off: async (w, id) => accepted(await w.act(P.own, 'resume', { taskId: id })) },
  'the task\'s session is archived': { hold: 'archived', make: forTask, on: (w, id) => { w.archivedSessions.add(w.sessionOf(id)) }, off: (w, id) => { w.archivedSessions.delete(w.sessionOf(id)) } },
  'the Project is archived': { hold: 'archived', make: forProject, on: (w) => w.archiveProject(P.sib), off: (w) => { w.state.archivedProjects.delete(P.sib) } },
  'the Project is being deleted': { hold: 'deleted', make: forProject, on: async (w) => { w.deletion = await heldDeletion(w, P.sib) }, off: (w) => w.deletion.fail() },
  'the Project was never started': { hold: 'not-started', doc: () => unstarted('legacy'), make: () => XW, on() {}, off: async (w) => accepted(await startProject(w, { goal: 'g', criteria: 'c', background: 'b' })) },
  'the Project failed to start': { hold: 'start-failed', doc: () => unstarted('start-failed'), make: () => XW, on() {}, off: async (w) => accepted(await startProject(w)) },
})
for (const [why, { hold, doc, make, on, off }] of Object.entries(HOLDS)) {
  test('SW-CNT-15 held because ' + why + ' (' + hold + '): no check, no start, the deadline stays and the card says why; after that one check and a full interval', async (t) => {
    const w = await watchWorld(t, doc ? { doc: doc() } : {})
    const id = await make(w)
    await on(w, id)
    await w.settle(12)
    const { dueAt } = w.watch(id)
    const [checks, starts] = [w.checks(id).length, w.starts(id).length]
    for (let i = 0; i < 3; i += 1) await w.pass(STEP)
    assert.deepEqual([w.checks(id).length, w.starts(id).length, w.watch(id).dueAt], [checks, starts, dueAt])
    const view = await w.view(id)
    assert.deepEqual([view.state, view.hold, Object.hasOwn(view, 'nextCheckAt')], [STATE.armed, hold, false])
    await off(w, id)
    await w.settle(12)
    await w.look()
    await w.look()
    assert.deepEqual([w.checks(id).length, w.starts(id).length, w.watch(id).dueAt], [checks + 1, starts, Date.now() + STEP])
    const free = await w.view(id)
    assert.deepEqual([free.hold, free.nextCheckAt], [undefined, Date.now() + STEP])
  })
}

test('SW-CNT-16 a hold that ends before the deadline changes nothing: the check comes when it would have', async (t) => {
  const w = await watchWorld(t)
  const id = await forTask(w)
  await w.taskTurn(id, O.stopped)
  await w.pass(MINUTE)
  await w.ownerSays(id)
  await w.look()
  assert.deepEqual([w.checks(id).length, w.watch(id).dueAt], [0, START + 2 * STEP])
  await w.pass(STEP - MINUTE)
  assert.equal(w.checks(id).length, 1)
})
test('SW-CNT-17 the session\'s start failed: its manager is told once, no round starts it again, the card says start-failed; its manager\'s start lets the watch go on', async (t) => {
  const w = await watchWorld(t)
  w.planTaskEnsure(() => ({ reject: 'fbtest-start-refused' }))
  const { id } = await w.addWatch(P.own, { everyMinutes: EVERY })
  await w.pass(STEP)
  const { dueAt } = w.watch(id)
  for (let i = 0; i < 4; i += 1) await w.pass(STEP)
  assert.deepEqual([w.starts(id).length, w.checks(id).length, w.watch(id).dueAt], [1, 0, dueAt])
  assert.equal((await w.view(id)).hold, 'start-failed')
  assert.equal(new Set(w.told(id).map(({ key }) => key)).size, 1, json(w.told(id)))
  w.planTaskEnsure(() => ({}))
  accepted(await w.act(P.own, 'start', { taskId: id }))
  await w.firstTurn(id)
  await w.look()
  assert.ok(w.starts(id).length === 2 && w.checks(id).length <= 1, 'at most one check beside the start')
  assert.deepEqual([(await w.view(id)).hold, w.watch(id).dueAt], [undefined, Date.now() + STEP])
})
test('SW-CNT-18 a hold that is already there when the first check is due starts no session: the board is paused, then resumed', async (t) => {
  const w = await watchWorld(t)
  const { id } = await w.addWatch(P.own, { everyMinutes: EVERY })
  await w.projectTurn(P.default, O.stopped)
  await w.pass(3 * STEP)
  assert.deepEqual([w.starts(id).length, w.watch(id).dueAt], [0, START + STEP])
  accepted(await w.ownerPost(ROUTE.settings, { resume: true }))
  await w.look()
  assert.deepEqual([w.starts(id).length, w.watch(id).dueAt], [1, Date.now() + STEP])
})

// ------------------------------------------------------------------------------------------------------- races with a queued check

/** What happens to a watch while one of its checks waits in core's queue. */
const RACES = Object.freeze({
  paused: (w, id) => act(w, 'pause', id),
  'paused and resumed': async (w, id) => { accepted(await act(w, 'pause', id)); return act(w, 'resume', id) },
  'given another prompt': (w, id) => w.manage(P.own, TOOL.update, { id, watch: { prompt: 'x' } }),
  'given another interval': (w, id) => w.manage(P.own, TOOL.update, { id, watch: { everyMinutes: 99 } }),
  'edited by the owner': (w, id) => w.ownerPost(ROUTE.save, { taskId: id, prompt: 'x', everyMinutes: EVERY, expectedVersion: w.task(id).version }),
  dropped: (w, id) => w.manage(P.own, TOOL.update, { id, status: S.dropped }),
})
for (const target of ['task', 'project']) for (const [what, change] of Object.entries({ ...RACES, 'made to wake the other session': (w, id) => w.manage(P.own, TOOL.update, { id, watch: { target: target === 'task' ? 'project' : 'task' } }) })) {
  test('SW-CNT-19 a check for the ' + target + ' session is queued when the watch is ' + what + ': it is not handed over any more, now or later', async (t) => {
    const w = await watchWorld(t)
    const id = await w.running(P.own, { everyMinutes: EVERY })
    if (target === 'project') accepted(await w.manage(P.own, TOOL.update, { id, watch: { target } }))
    await w.pass(STEP)
    const [record] = w.checks(id)
    assert.deepEqual(fate(w, record), WANTED, 'precondition')
    accepted(await change(w, id))
    assert.deepEqual(fate(w, record), DEAD)
    const read = [...await w.projectTurn(P.own), ...(w.task(id).status === S.dropped ? [] : await w.taskTurn(id))]
    assert.deepEqual(read.filter(({ key }) => key === record.key), [])
    await w.pass(MINUTE)
    assert.equal(checkKeys(w, id).filter((key) => key === record.key).length, 1)
  })
}
test('SW-CNT-20 found by the session from an earlier check makes the queued next one obsolete', async (t) => {
  const w = await watchWorld(t)
  const id = await w.running(P.own, { everyMinutes: EVERY })
  await w.pass(STEP)
  const [record] = w.checks(id)
  accepted(await w.own(id, TOOL.own, { taskId: id, action: 'found', armId: w.watch(id).id, text: 'x' }))
  assert.deepEqual(fate(w, record), DEAD)
})
test('SW-CNT-21 the arm of a first brief is over once the watch was changed: that session can no longer report it', async (t) => {
  const w = await watchWorld(t)
  const { id } = await w.addWatch(P.own, { everyMinutes: EVERY })
  const { id: armId } = w.watch(id)
  await w.pass(STEP)
  accepted(await w.manage(P.own, TOOL.update, { id, watch: { prompt: 'x' } }))
  await w.firstTurn(id, O.completed, async () => { refused(await w.own(id, TOOL.own, { taskId: id, action: 'found', armId, text: 'x' }), CODE.conflict) })
  assert.equal(w.watch(id).state, STATE.armed)
})

test('SW-CNT-22 a task that moves takes its Project watch along: the old Project gets nothing more, the new one the next check', async (t) => {
  const w = await watchWorld(t)
  const { id } = await w.addWatch(P.own, { everyMinutes: EVERY, target: 'project' })
  await w.pass(STEP)
  const [record] = w.checks(id)
  accepted(await w.manage(P.own, TOOL.update, { id, project_id: P.sib }))
  assert.equal(w.io.view().isCurrent(record), false)
  assert.equal(w.io.view().isObsolete(record), true)
  assert.equal(w.watch(id).state, STATE.armed)
  await w.pass(STEP)
  const later = w.checks(id).filter(({ key }) => key !== record.key)
  assert.deepEqual(later.map((r) => [r.delivery.projectId, fate(w, r)]), [[P.sib, WANTED]])
  accepted(await w.manage(P.sib, TOOL.watch, { id, action: 'found', armId: w.watch(id).id, text: 'x' }))
})

for (const [what, change, published] of [
  ['nothing else happened', undefined, 1],
  ['the watch was paused meanwhile', (task) => ({ ...task, watch: { ...task.watch, state: STATE.paused, dueAt: undefined, running: undefined } }), 0],
  ['the watch was changed meanwhile', (task) => ({ ...task, watch: { ...task.watch, id: 'wa_fbtest-other', running: undefined } }), 0],
]) {
  test('SW-CNT-23 Fishball stopped between a check\'s due time and its hand-over to core, and ' + what + ': the board publishes ' + published + ' and keeps none', async (t) => {
    const w = await watchWorld(t)
    const id = await w.running(P.own, { everyMinutes: EVERY })
    w.core.instance.boardQueue.enqueueForTask = () => new Promise(() => {})
    await w.pass(STEP)
    const doc = clone(w.doc())
    const waiting = (one) => Object.values(one.facts).filter((fact) => fact.checkId !== undefined)
    assert.equal(waiting(doc).length, 1, 'precondition: a check not taken yet')
    w.stopRow()
    if (change) doc.tasks = doc.tasks.map((task) => (task.id === id ? clone(change(task)) : task))
    const later = await watchBoard(t, { doc })
    await later.look()
    assert.deepEqual([later.checks(id).length, waiting(later.doc())], [published, []])
  })
}
