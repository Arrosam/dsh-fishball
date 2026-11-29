// System rows of the board (C §3, §3.1, §4): tools only in the manager's scope, attach and its
// verification refusals, the host-derived in_progress (running forces and locks it, unknown locks a
// task in progress), detach and release, and the owner's routes. One booted DSH with the fake core;
// see system/USE-CASES.md (TBS-*).
import assert from 'node:assert/strict'
import { CODE, FIXTURE, ROUTE, RUN_ROWS, SESSION_STATE, STATUS, TARGET, TOOL, TOOLS, BOARD_EXTRA_KEYS, WITHDRAWN } from './system/constants.mjs'
import { refused, row, sessionOf, setWorker, worker } from './system/cases.mjs'
import { connected, failed, json, sharedWorld } from './system/world.mjs'

const world = sharedWorld('tb-board')
const READ_KEYS = Object.freeze(['memos', 'ok', 'paused', 'revision', 'targets', 'tasks', 'timeZone'])
const NOT_TODO = Object.freeze([STATUS.inProgress, STATUS.blocked, STATUS.awaitingReview, STATUS.done, STATUS.dropped])
const sameRevision = async (tb, before) => assert.equal((await tb.read()).revision, before, 'a refused write changes no revision')
const stateIs = (sessionId, state) => (t) => sessionOf(t, sessionId)?.state === state

row(world, 'TBS-EP-01', 'manager', 'the seven board tools are visible in the Fishball manager\'s scope', async (tb) => {
  assert.deepEqual(await tb.call('visibleTools', { sessionId: tb.manager, names: TOOLS }), Object.fromEntries(TOOLS.map((n) => [n, true])))
})
row(world, 'TBS-EP-01', 'other session', 'another DSH session has none of the board tools', async (tb) => {
  const other = await tb.session()
  assert.deepEqual(await tb.call('visibleTools', { sessionId: other, names: TOOLS }), Object.fromEntries(TOOLS.map((n) => [n, false])))
})
row(world, 'TBS-EP-02', 'read', 'taskboard_read answers the contract members; GET board adds updater and imported', async (tb) => {
  const read = await tb.read()
  for (const key of READ_KEYS) assert.ok(Object.hasOwn(read, key), 'read has ' + key + ': ' + json(Object.keys(read)))
  const board = await tb.board()
  for (const key of [...READ_KEYS, ...BOARD_EXTRA_KEYS]) assert.ok(Object.hasOwn(board, key), 'GET board has ' + key)
  // C §3 (e72c10de): no review queue, so neither view carries a reviews list.
  for (const [name, view] of [['read', read], ['GET board', board]]) assert.ok(!Object.hasOwn(view, WITHDRAWN.readKey), name + ' has no ' + WITHDRAWN.readKey + ': ' + json(Object.keys(view)))
})
for (const status of NOT_TODO) {
  row(world, 'TBS-EP-03', status, 'taskboard_add with initial status ' + status + ' is refused INITIAL_STATUS_MUST_BE_TODO and writes nothing', async (tb) => {
    const before = (await tb.read()).revision
    refused(await tb.tool(TOOL.add, { tasks: [{ title: FIXTURE.title('initial'), status }] }), CODE.initialTodo)
    await sameRevision(tb, before)
  })
}
row(world, 'TBS-EP-03', 'todo', 'taskboard_add with status todo (or none) creates todo tasks at version 1', async (tb) => {
  const { created } = await tb.ok(TOOL.add, { tasks: [{ title: FIXTURE.title('explicit'), status: STATUS.todo }, { title: FIXTURE.title('implicit') }] })
  for (const c of created) assert.deepEqual([(await tb.task(c.id)).status, (await tb.task(c.id)).version], [STATUS.todo, 1])
})

// ---------------------------------------------------------------- attach
row(world, 'TBS-UC-01', 'attach todo', 'a verified attach of an idle session to a todo task records the binding and moves the task to in_progress in one revision', async (tb) => {
  const id = await tb.addOne(FIXTURE.title('attach'))
  const s = await worker(tb)
  const before = (await tb.read()).revision
  const out = await tb.attach(id, s, TARGET.a.targetId)
  assert.deepEqual([out.revision, out.from, out.to, out.sessionState], [before + 1, STATUS.todo, STATUS.inProgress, SESSION_STATE.idle], json(out))
  assert.equal(typeof out.bindingId, 'string')
  const task = await tb.task(id)
  assert.equal(task.status, STATUS.inProgress)
  assert.deepEqual([sessionOf(task, s)?.bindingId, sessionOf(task, s)?.targetId, sessionOf(task, s)?.endpointEpoch], [out.bindingId, TARGET.a.targetId, TARGET.a.endpointEpoch])
})
row(world, 'TBS-UC-01', 'by name, one target', 'target may be the target name, or omitted when exactly one target is connected', async (tb) => {
  const byName = await tb.attach(await tb.addOne(FIXTURE.title('by name')), await worker(tb), TARGET.a.name)
  const omitted = await tb.attach(await tb.addOne(FIXTURE.title('omitted')), await worker(tb))
  assert.deepEqual([byName.to, omitted.to], [STATUS.inProgress, STATUS.inProgress])
})
row(world, 'TBS-ST-01', 'no-op', 'attaching an already-active pair again is a no-op with the same bindingId', async (tb) => {
  const id = await tb.addOne(FIXTURE.title('again'))
  const s = await worker(tb)
  const first = await tb.attach(id, s, TARGET.a.targetId)
  const second = await tb.attach(id, s, TARGET.a.targetId)
  assert.equal(second.bindingId, first.bindingId)
  assert.equal((await tb.task(id)).sessions.filter((x) => x.sessionId === s).length, 1)
})
row(world, 'TBS-ST-01', 'other status', 'attaching to a blocked task records the binding only (to = blocked)', async (tb) => {
  const id = await tb.addOne(FIXTURE.title('blocked attach'))
  await tb.ok(TOOL.update, { id, status: STATUS.blocked })
  const out = await tb.attach(id, await worker(tb), TARGET.a.targetId)
  assert.deepEqual([out.from, out.to], [STATUS.blocked, STATUS.blocked])
  assert.equal((await tb.task(id)).status, STATUS.blocked)
})
for (const [label, setup, args, code] of [
  ['an unlisted session', async () => {}, (s) => ({ sessionId: FIXTURE.remoteSession(), target: TARGET.a.targetId }), CODE.notManaged],
  ['a target that is not connected', (tb) => tb.call('coreTargets', { targets: [connected(TARGET.a), failed(TARGET.b)] }), (s) => ({ sessionId: s, target: TARGET.b.targetId }), CODE.targetUnavailable],
  ['target omitted with two connected', (tb) => tb.call('coreTargets', { targets: [connected(TARGET.a), connected(TARGET.b)] }), (s) => ({ sessionId: s }), CODE.targetAmbiguous],
]) {
  row(world, 'TBS-EP-04', label, 'attach of ' + label + ' is refused ' + code + ': no binding, the task stays todo, no revision', async (tb) => {
    const id = await tb.addOne(FIXTURE.title('refused attach'))
    const s = await worker(tb)
    await setup(tb)
    const before = (await tb.read()).revision
    refused(await tb.tool(TOOL.attach, { taskId: id, ...args(s) }), code)
    const task = await tb.task(id)
    assert.deepEqual([task.status, task.sessions.length], [STATUS.todo, 0])
    await sameRevision(tb, before)
  })
}

// ---------------------------------------------------------------- host-derived in_progress
row(world, 'TBS-DT-01', 'manual start', 'a manual in_progress is refused: START_VIA_ATTACH from todo, IN_PROGRESS_VIA_RUNNING_SESSION from blocked', async (tb) => {
  const todo = await tb.addOne(FIXTURE.title('manual todo'))
  refused(await tb.tool(TOOL.update, { id: todo, status: STATUS.inProgress }), CODE.startViaAttach, { taskId: todo, from: STATUS.todo, to: STATUS.inProgress })
  const blocked = await tb.addOne(FIXTURE.title('manual blocked'))
  await tb.ok(TOOL.update, { id: blocked, status: STATUS.blocked })
  refused(await tb.tool(TOOL.update, { id: blocked, status: STATUS.inProgress }), CODE.inProgressViaRunning, { taskId: blocked, from: STATUS.blocked, to: STATUS.inProgress })
})
row(world, 'TBS-DT-01', 'todo → done', 'todo → done is refused STATUS_TRANSITION_NOT_ALLOWED with allowed [blocked, dropped]', async (tb) => {
  const id = await tb.addOne(FIXTURE.title('todo done'))
  const out = await tb.tool(TOOL.update, { id, status: STATUS.done })
  refused(out, CODE.notAllowed, { taskId: id, from: STATUS.todo, to: STATUS.done })
  assert.deepEqual([...out.allowed].sort(), [STATUS.blocked, STATUS.dropped].sort())
})
row(world, 'TBS-DT-01', 'refusal is whole', 'a refused update with a title too changes nothing (no partial edit)', async (tb) => {
  const title = FIXTURE.title('whole')
  const id = await tb.addOne(title)
  refused(await tb.tool(TOOL.update, { id, title: FIXTURE.title('renamed'), status: STATUS.done }), CODE.notAllowed)
  assert.equal((await tb.task(id)).title, title)
})
row(world, 'TBS-ST-02', 'running lock', 'running forces a blocked task to in_progress; while it runs every manual change is SESSIONS_STILL_RUNNING (listing it); stopped, it stays in_progress and may leave', async (tb) => {
  const id = await tb.addOne(FIXTURE.title('running'))
  await tb.ok(TOOL.update, { id, status: STATUS.blocked })
  const s = await worker(tb)
  await tb.attach(id, s, TARGET.a.targetId)
  await setWorker(tb, s, { running: true })
  await tb.taskWhen(id, (t) => t.status === STATUS.inProgress && stateIs(s, SESSION_STATE.running)(t), 'running forces in_progress')
  const out = await tb.tool(TOOL.update, { id, status: STATUS.done })
  refused(out, CODE.stillRunning, { taskId: id, from: STATUS.inProgress, to: STATUS.done })
  assert.deepEqual((out.sessions ?? []).map((x) => x.sessionId), [s])
  assert.deepEqual(out.allowed, [])
  refused(await tb.tool(TOOL.update, { id, status: STATUS.todo }), CODE.stillRunning)
  await setWorker(tb, s, { running: false })
  const idle = await tb.taskWhen(id, stateIs(s, SESSION_STATE.idle), 'the session is idle again')
  assert.equal(idle.status, STATUS.inProgress, 'stopping never rewinds the status')
  refused(await tb.tool(TOOL.update, { id, status: STATUS.todo }), CODE.notAllowed)
  assert.equal((await tb.ok(TOOL.update, { id, status: STATUS.done })).task.status, STATUS.done)
})
// ---------------------------------------------------------------- running by subagents (RUN, C §2 "Session state")
RUN_ROWS.forEach((r, i) => {
  row(world, 'TBS-DT-02', i + 1, r.label + ': attach and taskboard_read report the session ' + r.state, async (tb) => {
    const id = await tb.addOne(FIXTURE.title('run state ' + (i + 1)))
    const s = await worker(tb, { running: r.running, runningSubagents: r.runningSubagents })
    const out = await tb.attach(id, s, TARGET.a.targetId)
    assert.equal(out.sessionState, r.state, 'attach sessionState: ' + json(out))
    const t = await tb.taskWhen(id, stateIs(s, r.state), 'taskboard_read reports ' + r.state)
    assert.equal(t.status, STATUS.inProgress, 'attaching starts a todo task either way (rule 3)')
  })
})
row(world, 'TBS-ST-07', 'subagents force todo', 'a todo task whose attached session turns running by subagents only (running false, runningSubagents 1) is forced to in_progress; every manual change is SESSIONS_STILL_RUNNING; subagents done, it may leave', async (tb) => {
  const id = await tb.addOne(FIXTURE.title('subagents todo'))
  await tb.ok(TOOL.update, { id, status: STATUS.blocked })
  const s = await worker(tb)
  await tb.attach(id, s, TARGET.a.targetId)
  assert.equal((await tb.ok(TOOL.update, { id, status: STATUS.todo })).task.status, STATUS.todo, 'precondition: a todo task with an idle attachment')
  await setWorker(tb, s, { running: false, runningSubagents: 1 })
  await tb.taskWhen(id, (t) => t.status === STATUS.inProgress && stateIs(s, SESSION_STATE.running)(t), 'subagents running force in_progress')
  const out = await tb.tool(TOOL.update, { id, status: STATUS.done })
  refused(out, CODE.stillRunning, { taskId: id, from: STATUS.inProgress, to: STATUS.done })
  assert.deepEqual((out.sessions ?? []).map((x) => x.sessionId), [s])
  assert.deepEqual(out.allowed, [])
  refused(await tb.tool(TOOL.update, { id, status: STATUS.blocked }), CODE.stillRunning)
  await setWorker(tb, s, { running: false, runningSubagents: 0 })
  const idle = await tb.taskWhen(id, stateIs(s, SESSION_STATE.idle), 'idle once no subagent runs')
  assert.equal(idle.status, STATUS.inProgress, 'stopping never rewinds the status')
  assert.equal((await tb.ok(TOOL.update, { id, status: STATUS.done })).task.status, STATUS.done)
})
row(world, 'TBS-ST-07', 'subagents hold', 'an in_progress task stays in_progress while its session\'s root turn has ended but a subagent runs (running true → running false, runningSubagents 2): leaving is SESSIONS_STILL_RUNNING', async (tb) => {
  const id = await tb.addOne(FIXTURE.title('subagents hold'))
  const s = await worker(tb)
  await tb.attach(id, s, TARGET.a.targetId)
  await setWorker(tb, s, { running: true, runningSubagents: 2 })
  await tb.taskWhen(id, stateIs(s, SESSION_STATE.running), 'the session runs')
  await setWorker(tb, s, { running: false, runningSubagents: 2 })
  await tb.quiet()
  const t = await tb.task(id)
  assert.deepEqual([t.status, sessionOf(t, s)?.state], [STATUS.inProgress, SESSION_STATE.running], 'still running by its subagents: ' + json(t.sessions))
  refused(await tb.tool(TOOL.update, { id, status: STATUS.awaitingReview }), CODE.stillRunning, { taskId: id, from: STATUS.inProgress, to: STATUS.awaitingReview })
})
for (const [label, runningSubagents] of [['0', 0], ['missing', undefined]]) {
  row(world, 'TBS-ST-07', 'idle ' + label, 'contrast: a todo task whose attached session reads running false × runningSubagents ' + label + ' stays todo (idle) and may change by hand', async (tb) => {
    const id = await tb.addOne(FIXTURE.title('idle ' + label))
    await tb.ok(TOOL.update, { id, status: STATUS.blocked })
    const s = await worker(tb)
    await tb.attach(id, s, TARGET.a.targetId)
    await tb.ok(TOOL.update, { id, status: STATUS.todo })
    await setWorker(tb, s, { running: false, runningSubagents })
    await tb.quiet()
    const t = await tb.task(id)
    assert.deepEqual([t.status, sessionOf(t, s)?.state], [STATUS.todo, SESSION_STATE.idle], json(t))
    assert.equal((await tb.ok(TOOL.update, { id, status: STATUS.blocked })).task.status, STATUS.blocked)
  })
}
row(world, 'TBS-ST-03', 'unknown lock', 'a disconnected target makes the session unknown: leaving in_progress is SESSION_STATE_UNKNOWN, nothing switches; after detach it may leave', async (tb) => {
  const id = await tb.addOne(FIXTURE.title('unknown'))
  const s = await worker(tb)
  const { bindingId } = await tb.attach(id, s, TARGET.a.targetId)
  await tb.call('coreTargets', { targets: [failed(TARGET.a)] })
  const t = await tb.taskWhen(id, stateIs(s, SESSION_STATE.unknown), 'the session is unknown')
  assert.equal(t.status, STATUS.inProgress)
  refused(await tb.tool(TOOL.update, { id, status: STATUS.blocked }), CODE.stateUnknown, { taskId: id, from: STATUS.inProgress, to: STATUS.blocked })
  refused(await tb.tool(TOOL.update, { id, status: STATUS.todo }), CODE.stateUnknown)
  assert.equal((await tb.ok(TOOL.detach, { taskId: id, bindingId })).closed, true)
  assert.equal((await tb.ok(TOOL.update, { id, status: STATUS.blocked })).task.status, STATUS.blocked)
})
row(world, 'TBS-ST-04', 'detach', 'detach closes the binding and never rewinds the status; a second detach is closed: false', async (tb) => {
  const id = await tb.addOne(FIXTURE.title('detach'))
  const s = await worker(tb)
  const { bindingId } = await tb.attach(id, s, TARGET.a.targetId)
  const out = await tb.ok(TOOL.detach, { taskId: id, bindingId })
  assert.equal(out.closed, true)
  const task = await tb.task(id)
  assert.deepEqual([task.status, sessionOf(task, s)], [STATUS.inProgress, undefined])
  assert.equal((await tb.ok(TOOL.detach, { taskId: id, bindingId })).closed, false)
})
row(world, 'TBS-ST-05', 'release', 'a session the managed-sessions read no longer lists is released: its binding closes, the status stays', async (tb) => {
  const id = await tb.addOne(FIXTURE.title('release'))
  const s = await worker(tb)
  await tb.attach(id, s, TARGET.a.targetId)
  await setWorker(tb, s, { gone: true })
  const t = await tb.taskWhen(id, (x) => sessionOf(x, s) === undefined, 'the binding is closed')
  assert.equal(t.status, STATUS.inProgress)
})
row(world, 'TBS-UC-02', 'shared', 'one session attached to two todo tasks moves each to in_progress and is shown under both, marked shared', async (tb) => {
  const [a, b] = [await tb.addOne(FIXTURE.title('shared a')), await tb.addOne(FIXTURE.title('shared b'))]
  const s = await worker(tb)
  await tb.attach(a, s, TARGET.a.targetId)
  await tb.attach(b, s, TARGET.a.targetId)
  for (const id of [a, b]) {
    const t = await tb.task(id)
    assert.equal(t.status, STATUS.inProgress)
    assert.equal(sessionOf(t, s)?.shared, true, json(t.sessions))
  }
})

// ---------------------------------------------------------------- the owner's routes
row(world, 'TBS-EP-05', 'save in_progress', 'an owner save setting in_progress on a todo task is 409 START_VIA_ATTACH with its taskId; the whole save is refused', async (tb) => {
  const [a, b] = [await tb.addOne(FIXTURE.title('save a')), await tb.addOne(FIXTURE.title('save b'))]
  const renamed = FIXTURE.title('renamed in save')
  const { before, response } = await tb.save((body) => ({ ...body, tasks: body.tasks.map((t) => (t.id === a ? { ...t, title: renamed } : t.id === b ? { ...t, status: STATUS.inProgress } : t)) }))
  assert.equal(response.status, ROUTE.status.conflict, response.text)
  assert.deepEqual([response.json?.code, response.json?.taskId], [CODE.startViaAttach, b])
  const after = await tb.board()
  assert.equal(after.revision, before.revision)
  assert.notEqual(after.tasks.find((t) => t.id === a).title, renamed, 'no partial save')
})
row(world, 'TBS-EP-05', 'save stale', 'an owner save at an old baseRevision is 409 stale', async (tb) => {
  await tb.addOne(FIXTURE.title('stale'))
  const { response } = await tb.save((body) => ({ ...body, baseRevision: body.baseRevision - 1 }))
  assert.deepEqual([response.status, response.json?.code], [ROUTE.status.conflict, CODE.stale])
})
row(world, 'TBS-EP-05', 'save legal', 'an owner save of a legal change (todo → blocked) commits one revision', async (tb) => {
  const id = await tb.addOne(FIXTURE.title('save legal'))
  const { before, response } = await tb.save((body) => ({ ...body, tasks: body.tasks.map((t) => (t.id === id ? { ...t, status: STATUS.blocked } : t)) }))
  assert.equal(response.status, ROUTE.status.ok, response.text)
  const after = await tb.board()
  assert.deepEqual([after.revision, after.tasks.find((t) => t.id === id).status], [before.revision + 1, STATUS.blocked])
})
row(world, 'TBS-EP-06', 'tz', 'GET board?tz=<valid IANA> stores the owner\'s zone; an invalid one is not stored', async (tb) => {
  assert.equal((await tb.board('?' + ROUTE.tzParam + '=' + encodeURIComponent(FIXTURE.tz))).timeZone, FIXTURE.tz)
  await tb.get(ROUTE.board + '?' + ROUTE.tzParam + '=' + encodeURIComponent(FIXTURE.badTz))
  assert.equal((await tb.board()).timeZone, FIXTURE.tz)
})
row(world, 'TBS-EP-06', 'routine invalid', 'POST routine with maxWakesPerDay 0 is 400 invalid-input with a field; the tool refuses the same', async (tb) => {
  const id = await tb.addOne(FIXTURE.title('routine invalid'))
  const { version } = await tb.task(id)
  const r = await tb.post(ROUTE.routine, { taskId: id, expectedVersion: version, routine: { maxWakesPerDay: 0, unlimited: true } })
  assert.deepEqual([r.status, r.json?.code], [ROUTE.status.badRequest, CODE.invalidInput], r.text)
  assert.equal(typeof r.json?.field, 'string')
  refused(await tb.tool(TOOL.routine, { taskId: id, maxWakesPerDay: 0, unlimited: true }), CODE.invalidInput)
})
/** An attached, idle, in_progress task moved to awaiting_review by Fishball (C §3.1 rule 4); answers its id. */
async function awaiting(tb, label) {
  const id = await tb.addOne(FIXTURE.title(label))
  await tb.attach(id, await worker(tb), TARGET.a.targetId)
  await tb.ok(TOOL.update, { id, status: STATUS.awaitingReview })
  return id
}
const noReview = (t) => assert.ok(!Object.hasOwn(t ?? {}, WITHDRAWN.taskKey), 'no ' + WITHDRAWN.taskKey + ' on the task: ' + json(t))
// C §2, §3.1 (e72c10de; the user, 2026-11-29): every allowed change applies at once; there is no review record.
for (const status of [STATUS.done, STATUS.awaitingReview, STATUS.blocked, STATUS.dropped]) {
  row(world, 'TBS-ST-06', 'direct ' + status, 'Fishball\'s in_progress → ' + status + ' (sessions stopped) applies at once in one revision; no review on the task, the read or the board', async (tb) => {
    const id = await tb.addOne(FIXTURE.title('direct ' + status))
    await tb.attach(id, await worker(tb), TARGET.a.targetId)
    const before = (await tb.read()).revision
    const out = await tb.ok(TOOL.update, { id, status })
    assert.deepEqual([out.revision, out.task?.status], [before + 1, status], json(out))
    const [read, board] = [await tb.read(), await tb.board()]
    noReview(read.tasks.find((t) => t.id === id))
    noReview(board.tasks.find((t) => t.id === id))
    assert.ok(!Object.hasOwn(read, WITHDRAWN.readKey) && !Object.hasOwn(board, WITHDRAWN.readKey), 'no reviews list')
  })
}
row(world, 'TBS-ST-06', 'no review route', 'a POST to the withdrawn review route is not a successful decision and changes neither the task nor the revision', async (tb) => {
  const id = await awaiting(tb, 'no route')
  const before = await tb.board()
  const r = await tb.post(WITHDRAWN.reviewRoute, { reviewId: WITHDRAWN.reviewId, decision: WITHDRAWN.decision })
  assert.notEqual(r.status, ROUTE.status.ok, 'not a decision: ' + r.status + ' ' + r.text)
  const after = await tb.board()
  assert.deepEqual([after.revision, after.tasks.find((t) => t.id === id).status], [before.revision, STATUS.awaitingReview])
})
// R-B (the lead, 2026-11-29; C §3.1 rule 6): awaiting_review is ordinary: the owner's save moves it like blocked.
for (const to of [STATUS.todo, STATUS.blocked, STATUS.done, STATUS.dropped]) {
  row(world, 'TBS-ST-08', 'save → ' + to, 'the owner\'s save moves an awaiting_review task to ' + to + ' in one revision', async (tb) => {
    const id = await awaiting(tb, 'owner ' + to)
    const { before, response } = await tb.save((body) => ({ ...body, tasks: body.tasks.map((t) => (t.id === id ? { ...t, status: to } : t)) }))
    assert.equal(response.status, ROUTE.status.ok, response.text)
    const after = await tb.board()
    assert.deepEqual([after.revision, after.tasks.find((t) => t.id === id).status], [before.revision + 1, to])
  })
}
row(world, 'TBS-ST-08', 'save → in_progress', 'the owner\'s save of awaiting_review → in_progress is 409 IN_PROGRESS_VIA_RUNNING_SESSION; nothing changes', async (tb) => {
  const id = await awaiting(tb, 'owner in_progress')
  const { before, response } = await tb.save((body) => ({ ...body, tasks: body.tasks.map((t) => (t.id === id ? { ...t, status: STATUS.inProgress } : t)) }))
  assert.deepEqual([response.status, response.json?.code, response.json?.taskId], [ROUTE.status.conflict, CODE.inProgressViaRunning, id], response.text)
  const after = await tb.board()
  assert.deepEqual([after.revision, after.tasks.find((t) => t.id === id).status], [before.revision, STATUS.awaitingReview])
})
