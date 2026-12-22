// Owner decisions of 2026-12-22 (N1-N4): new work tasks get their task session by default; existing ones never do by
// themselves; no path makes a second session of one task; a failed lead is visible on the task and retryable. Black box,
// from the requirements only; worlds: ./ps1-worker/world.mjs (the real row over a fake core) and, for batches with a
// scheduled Watch, the real service over ./s04a/world.mjs with the real Watch coordinator over a fake Host schedule.
// Techniques: EP (config x task kind), decision table (journal state x setting x restart / manager start), ST.
import assert from 'node:assert/strict'
import test from 'node:test'
import { TB2A, evaluateContexts } from './tb2a/world.mjs'
import { P, QUESTION, T1, TARGET, W1, accepted, fixture, json, next, refused, until, world } from './ps1-worker/world.mjs'
import { S04A, fakeCore, handoffOf, item as batchItem, memoryDomain, openBoard } from './s04a/world.mjs'
import { coordinatorHarness, makeWatchInput } from './watch-slice-a/helpers.mjs'
import { ids } from './unit/scheduler.mjs'
import { answer as answerOf } from './v4-support.mjs'

const A = W1.action
const S = TB2A.status
const BLOCK = Object.freeze({ reason: 'fbtest wait', hook: { kind: 'time', at: '2099-01-01T00:00:00Z' } })
const work = (extra = {}) => ({ title: next('work'), goal: 'fbtest goal', criteria: 'fbtest criteria', background: 'fbtest background', status: S.inProgress, ...extra })
const on = (t, options = {}) => world(t, { taskSessions: true, ...options })
const ensured = (w) => w.taskCalls.ensure.map((call) => call.request.taskId)
const unled = (w, taskIds) => taskIds.filter((id) => w.sessionOf(id) !== null)
/** Every session id core was ever asked for, for one task (over several boots of one board). */
const sessionsOf = (worlds, taskId) => [...new Set(worlds.flatMap((w) => w.taskCalls.ensure.filter((c) => c.request.taskId === taskId).map((c) => c.request.sessionId)))]

// ---------------------------------------------------------------------------------------------------- N1

test('PS1W-ON-EP-01 the default (nothing stored, other fields only, malformed) and a stored true give a new task its session; a stored false does not', async (t) => {
  for (const [config, expected] of [[{}, true], [{ maxClosedTasks: 300 }, true], [{ taskSessions: 'off' }, true], [{ taskSessions: null }, true], [{ taskSessions: true }, true], [{ taskSessions: false }, false]]) {
    const w = await world(t, { config })
    const out = accepted(await w.manage(P.own, TB2A.tool.add, { tasks: [work()] }), json(config))
    const [created] = out.created
    assert.equal(w.sessionOf(created.id) !== null, expected, json(config))
    if (!expected) assert.deepEqual(created.handoff, { ok: false, code: 'task-sessions-disabled' })
  }
})

test('PS1W-ON-ST-01 existing tasks without a session get none at boot, at a restart or when the setting is switched on; only a later add does', async (t) => {
  const existing = [T1.own, T1.own2, T1.sib, T1.child, T1.def]
  const first = await on(t)
  assert.deepEqual([ensured(first), unled(first, existing)], [[], []], 'boot')
  const second = await on(t, { doc: first.doc() })
  assert.deepEqual([ensured(second), unled(second, existing)], [[], []], 'restart')
  let value = false
  const w = await world(t, { doc: second.doc(), config: { taskSessions: { get: () => value } } })
  const before = accepted(await w.manage(P.own, TB2A.tool.add, { tasks: [work()] })).created[0].id
  value = true
  for (const id of [T1.own, T1.sib]) await w.observe(id)
  await w.projectTurn(P.own)
  await w.projectTurn(P.default)
  assert.deepEqual([ensured(w), unled(w, [...existing, before])], [[], []], 'switched on')
  const after = accepted(await w.manage(P.own, TB2A.tool.add, { tasks: [work()] })).created[0].id
  assert.deepEqual([ensured(w), Boolean(w.sessionOf(after))], [[after], true], 'a later add')
  const restarted = await on(t, { doc: w.doc() })
  assert.deepEqual(unled(restarted, [...existing, before]), [], 'a restart after the switch')
})

// ---------------------------------------------------------------------------------------------------- N2

test('PS1W-ON-EP-02 every new work card, in_progress and blocked alike, gets exactly one session of its own, for main and a Project', async (t) => {
  for (const manager of [P.default, P.own]) {
    const w = await on(t)
    const out = accepted(await w.manage(manager, TB2A.tool.add, { tasks: [work(), work({ status: S.blocked, block: BLOCK }), work()] }))
    const taskIds = out.created.map((c) => c.id)
    assert.deepEqual(ensured(w).sort(), [...taskIds].sort(), 'each ensured once')
    assert.equal(new Set(taskIds.map(w.sessionOf)).size, taskIds.length, 'one session each')
    assert.deepEqual(out.created.map((c) => c.handoff), taskIds.map((id) => ({ ok: true, taskSessionId: w.sessionOf(id) })))
  }
})

const watchItem = () => ({ title: next('watch'), kind: S.watching, status: S.watching, watch: makeWatchInput() })
/** The real service over a stored board, with the real Watch coordinator and a fake Host schedule. */
async function watchBoard(t, domain, options = {}) {
  const core = fakeCore()
  const board = await openBoard(t, domain, core, undefined, { taskSessions: true })
  return { ...await coordinatorHarness(t, { ...options, world: { ...board, newId: ids() } }), core }
}
const SCHEDULED = Object.freeze({ ok: false, code: 'scheduled-watch' })
const BATCH = Object.freeze({
  mixed: () => [batchItem('mixed one').task, watchItem(), batchItem('mixed two', { status: S.blocked, block: BLOCK }).task],
  'watching only': () => [watchItem(), watchItem()],
})
for (const [label, make] of Object.entries(BATCH)) {
  test('PS1W-ON-BATCH-01 a ' + label + ' batch is journaled with positions and handoffs in line: work cards one session each, scheduled watches none; replays of the call, at once, later and after a cold start, create no second card, session or Host schedule', async (t) => {
    const domain = memoryDomain()
    const w = await watchBoard(t, domain)
    const tasks = make()
    const add = (board) => board.service.add({ tasks }, [], { requestId: 'fbtest-batch' })
    const [out, twin] = await Promise.all([add(w), add(w)])
    accepted(out)
    const { created } = out
    assert.equal(created.length, tasks.length)
    assert.deepEqual(created.map((c) => c.title), tasks.map((x) => x.title), 'in batch order')
    const isWatch = (i) => tasks[i].kind === S.watching
    const record = handoffOf(w.doc(), 'fbtest-batch')
    assert.ok(record, 'journaled')
    assert.deepEqual(record.created.map((c) => c.id), created.map((c) => c.id))
    assert.deepEqual(record.items.map((x) => [x.position, x.taskId]), created.flatMap((c, i) => (isWatch(i) ? [] : [[i, c.id]])), 'an item\'s position is its place in the batch')
    for (const [i, card] of created.entries()) {
      const bound = w.task(card.id).taskSessionId ?? null
      if (isWatch(i)) assert.deepEqual([card.handoff, bound], [SCHEDULED, null], 'watch ' + i)
      else assert.deepEqual(card.handoff, { ok: true, taskSessionId: record.items.find((x) => x.taskId === card.id).sessionId }, 'work ' + i)
    }
    const watches = tasks.filter((_, i) => isWatch(i)).length
    const totals = () => [w.doc().tasks.length, w.doc().handoffs.length, w.core.reserveCalls.length, new Set(w.core.ensureCalls.map((c) => c.request.sessionId)).size, w.callsOf('create').length]
    // A replay asks core again for a brief not yet admitted (its reentrant ensure), always under the same session id.
    const expected = [tasks.length, 1, tasks.length - watches, tasks.length - watches, watches]
    assert.deepEqual(totals(), expected, 'cards, records, reserves, sessions, schedules')
    assert.deepEqual(twin.created.map((c) => c.id), created.map((c) => c.id), 'the concurrent replay')
    const again = accepted(await add(w), 'a later replay')
    assert.deepEqual(again.created, created)
    assert.deepEqual(totals(), expected, 'after the replays')
    const cold = await watchBoard(t, domain)
    const replay = accepted(await add(cold), 'a replay after a cold start')
    assert.deepEqual(replay.created, created)
    assert.deepEqual([cold.doc().tasks.length, cold.doc().handoffs.length, cold.core.reserveCalls.length, cold.callsOf('create').length], [tasks.length, 1, 0, 0])
  })
}

// ---------------------------------------------------------------------------------------------------- N3

/** Holds every ensure of world w until the returned release; core's own work then runs. */
function holdEnsures(w) {
  const gate = Promise.withResolvers()
  const member = w.core.instance.taskSessions
  const { ensure } = member
  member.ensure = async (request) => { await gate.promise; return ensure(request) }
  return gate.resolve
}

test('PS1W-ON-CONC-01 the manager starts a task while its automatic creation is in flight: one reserved id, one bound session', async (t) => {
  const w = await on(t)
  const release = holdEnsures(w)
  const adding = w.manage(P.own, TB2A.tool.add, { tasks: [work()] })
  const taskId = await until(() => w.doc().handoffs?.[0]?.items[0].taskId, 'the card is journaled')
  const starts = [w.act(P.own, A.start, { taskId }), w.act(P.own, A.start, { taskId })]
  await w.settle()
  release()
  accepted(await adding)
  for (const out of await Promise.all(starts)) assert.equal(accepted(out).session.sessionId, w.sessionOf(taskId))
  assert.deepEqual([sessionsOf([w], taskId), w.taskCalls.reserve.length], [[w.sessionOf(taskId)], 1])
})

test('PS1W-ON-ST-02 the manager starts a task after its automatic creation succeeded (started false, nothing asked of core) or failed (the same reserved id)', async (t) => {
  const w = await on(t)
  const fine = accepted(await w.manage(P.own, TB2A.tool.add, { tasks: [work()] })).created[0].id
  const calls = w.taskCalls.ensure.length
  assert.deepEqual(accepted(await w.act(P.own, A.start, { taskId: fine })).session, { sessionId: w.sessionOf(fine), started: false })
  assert.equal(w.taskCalls.ensure.length, calls)
  w.planTaskEnsure(() => ({ reject: 'fbtest-auto-failed' }))
  const failed = accepted(await w.manage(P.own, TB2A.tool.add, { tasks: [work()] })).created[0]
  assert.deepEqual(failed.handoff, { ok: false, code: 'fbtest-auto-failed' })
  w.planTaskEnsure(() => ({}))
  accepted(await w.act(P.own, A.start, { taskId: failed.id }))
  assert.deepEqual(sessionsOf([w], failed.id), [w.sessionOf(failed.id)])
})

/** How a first boot leaves one automatically created task's handoff in each journal state. */
const JOURNAL = Object.freeze({
  reserved: (w) => { holdEnsures(w) },
  failed: (w) => { w.planTaskEnsure(() => ({ reject: 'fbtest-journal-failed' })) },
  bound: (w) => {
    const member = w.core.instance.taskSessions
    const { ensure } = member
    member.ensure = async (request) => { await ensure(request); return new Promise(() => {}) }
  },
  queued: () => {},
})
for (const [state, arrange] of Object.entries(JOURNAL)) for (const taskSessions of [true, false]) {
  test('PS1W-ON-DT-01 a restart with the setting ' + (taskSessions ? 'on' : 'off') + ' over a handoff left ' + state + ', then the manager\'s start: one reserved id and one bound session', async (t) => {
    const first = await on(t)
    arrange(first)
    const adding = first.manage(P.own, TB2A.tool.add, { tasks: [work()] })
    adding.catch(() => {})
    await until(() => first.taskCalls.ensure.length > 0 || state === 'reserved', 'the first boot reaches core')
    await first.settle(12)
    const [item] = first.doc().handoffs[0].items
    const bound = state === 'bound' || state === 'queued'
    assert.deepEqual([item.state, Boolean(item.lastError), first.sessionOf(item.taskId)], [state === 'failed' ? 'reserved' : state, state === 'failed', bound ? item.sessionId : null], 'precondition: ' + json(item))
    const second = await world(t, { doc: first.doc(), taskSessions })
    await second.settle(12)
    assert.equal(second.sessionOf(item.taskId), bound || taskSessions ? item.sessionId : null, 'after the restart')
    if (!taskSessions) assert.deepEqual(ensured(second), [], 'off: an automatic handoff is not recovered')
    const out = accepted(await second.act(P.own, A.start, { taskId: item.taskId }))
    assert.equal(out.session.sessionId, item.sessionId)
    assert.equal(second.sessionOf(item.taskId), item.sessionId)
    assert.ok(sessionsOf([first, second], item.taskId).every((id) => id === item.sessionId), 'core was never asked for another')
    assert.deepEqual([second.doc().tasks.filter((x) => x.taskSessionId === item.sessionId).length, second.taskCalls.reserve.length], [1, 0])
    const third = await world(t, { doc: second.doc(), taskSessions })
    await third.settle(12)
    assert.equal(third.sessionOf(item.taskId), item.sessionId, 'after one more restart')
  })
}

// ---------------------------------------------------------------------------------------------------- N4

const ROUTE = '/api/fishball-taskboard/board'
/** leadFailure as the page's board and taskboard_read show it (undefined: absent); both must agree. */
async function failureOf(w, id, manager = P.own) {
  const response = await w.state.routes.get('GET ' + ROUTE)(new Request('http://localhost' + ROUTE))
  const views = [(await response.json()).tasks, accepted(await w.manage(manager, W1.read, { taskIds: [id] })).tasks].map((tasks) => tasks.find((x) => x.id === id))
  for (const view of views) assert.ok(view, 'the task is shown')
  assert.deepEqual(views[0].leadFailure, views[1].leadFailure, 'the board and taskboard_read agree')
  return views[0].leadFailure
}

for (const [label, manager] of [['a Project', P.own], ['main', P.default]]) {
  test('PS1W-LEAD-ST-01 a failed automatic start of ' + label + '\'s task is on its view as leadFailure {kind start, code}; each retry by the manager uses the same reserved id, a failing one shows its own code, a successful one clears it', async (t) => {
    const w = await on(t)
    w.planTaskEnsure(() => ({ reject: 'fbtest-model-missing' }))
    const { id } = accepted(await w.manage(manager, TB2A.tool.add, { tasks: [work()] })).created[0]
    assert.deepEqual(await failureOf(w, id, manager), { kind: 'start', code: 'fbtest-model-missing' })
    w.planTaskEnsure(() => ({ reject: 'fbtest-second-code' }))
    refused(await w.act(manager, A.start, { taskId: id }), 'fbtest-second-code')
    assert.deepEqual(await failureOf(w, id, manager), { kind: 'start', code: 'fbtest-second-code' })
    w.planTaskEnsure(() => ({}))
    accepted(await w.act(manager, A.start, { taskId: id }))
    assert.equal(await failureOf(w, id, manager), undefined, 'cleared')
    assert.deepEqual(sessionsOf([w], id), [w.sessionOf(id)], 'one reserved id')
  })
}

test('PS1W-LEAD-ST-02 an abnormal turn end of the task session shows leadFailure {kind turn}, still after the manager read the notice, until a completed turn of that session; other tasks show none', async (t) => {
  const w = await world(t, { doc: fixture({ led: [T1.own, T1.own2] }) })
  assert.equal(await failureOf(w, T1.own), undefined, 'none at first')
  await w.taskTurn(T1.own, W1.outcome.interrupted)
  assert.deepEqual(await failureOf(w, T1.own), { kind: 'turn' })
  const read = await w.projectTurn(P.own)
  assert.ok(read.some((r) => r.wake && /abnormal/i.test(r.text)), 'precondition: the manager read it')
  await w.projectTurn(P.own)
  assert.deepEqual(await failureOf(w, T1.own), { kind: 'turn' }, 'after the manager read it')
  assert.equal(await failureOf(w, T1.own2), undefined, 'another task')
  await w.taskTurn(T1.own2)
  assert.deepEqual(await failureOf(w, T1.own), { kind: 'turn' }, 'another task\'s completed turn ends nothing here')
  await w.taskTurn(T1.own)
  assert.equal(await failureOf(w, T1.own), undefined, 'after a completed turn')
})

test('PS1W-LEAD-DT-01 no leadFailure for: a task never started, a stopped or torn down turn, an end the manager\'s stop caused, a closed task (failed start or failed turn)', async (t) => {
  const w = await world(t, { doc: fixture({ led: [T1.own, T1.own2] }) })
  assert.equal(await failureOf(w, T1.sib, P.sib), undefined, 'never started')
  await w.taskTurn(T1.own2, W1.outcome.teardown)
  assert.equal(await failureOf(w, T1.own2), undefined, 'torn down')
  await w.taskTurn(T1.own2, W1.outcome.stopped)
  assert.equal(await failureOf(w, T1.own2), undefined, 'the owner stopped it')
  accepted(await w.act(P.own, A.stop, { taskId: T1.own }))
  await w.taskTurn(T1.own, W1.outcome.interrupted)
  assert.equal(await failureOf(w, T1.own), undefined, 'the manager stopped it')
  accepted(await w.act(P.own, A.resume, { taskId: T1.own }))
  await w.taskTurn(T1.own, W1.outcome.interrupted)
  assert.deepEqual(await failureOf(w, T1.own), { kind: 'turn' }, 'precondition: failed')
  const id = accepted(await w.manage(P.own, TB2A.tool.add, { tasks: [work()] })).created[0].id
  w.planTaskEnsure(() => ({ reject: 'fbtest-failed' }))
  refused(await w.act(P.own, A.start, { taskId: id }), 'fbtest-failed')
  assert.deepEqual(await failureOf(w, id), { kind: 'start', code: 'fbtest-failed' }, 'precondition: failed')
  for (const [taskId, status] of [[T1.own, S.done], [id, S.dropped]]) {
    accepted(await w.manage(P.own, W1.update, { id: taskId, status }), 'close')
    assert.equal(await failureOf(w, taskId), undefined, status)
  }
})

test('PS1W-LEAD-ST-03 leadFailure {kind turn} is absent while the manager\'s stop stands and back after resume; the Project\'s live snapshot lists it', async (t) => {
  const w = await world(t, { doc: fixture({ led: [T1.own] }) })
  const live = async () => evaluateContexts(await w.infoOf(P.own)).map((c) => c.text).join('\n')
  assert.ok(!(await live()).includes('"leadFailure"'), 'none at first')
  await w.taskTurn(T1.own, W1.outcome.interrupted)
  assert.ok((await live()).includes('"leadFailure":{"kind":"turn"}'), await live())
  accepted(await w.act(P.own, A.stop, { taskId: T1.own }))
  assert.equal(await failureOf(w, T1.own), undefined, 'while stopped')
  assert.ok(!(await live()).includes('"leadFailure"'), 'nor in the snapshot')
  accepted(await w.act(P.own, A.resume, { taskId: T1.own }))
  assert.deepEqual(await failureOf(w, T1.own), { kind: 'turn' }, 'after resume')
})

// ------------------------------------------------------------------------- the first turn that never read its brief

for (const [label, retry] of [['a message', (w, taskId) => w.act(P.own, A.message, { taskId, text: 'fbtest try again' })], ['start', (w, taskId) => w.act(P.own, A.start, { taskId })]]) {
  test('PS1W-ON-RETRY-01 a bound session whose brief is still queued and whose turn failed is handed its brief again by the manager\'s ' + label + ': one more ensure, of that task only, under its own id; once admitted, a message or start asks core nothing', async (t) => {
    const w = await on(t)
    const [one, two] = accepted(await w.manage(P.own, TB2A.tool.add, { tasks: [work(), work()] })).created.map((c) => c.id)
    assert.deepEqual(w.doc().handoffs[0].items.map((x) => x.state), ['queued', 'queued'], 'precondition')
    await w.taskTurn(one, W1.outcome.interrupted)
    const mark = w.taskCalls.ensure.length
    w.planTaskEnsure(() => ({ admitted: true }))
    accepted(await retry(w, one))
    const calls = w.taskCalls.ensure.slice(mark).map((c) => [c.request.taskId, c.request.sessionId])
    assert.deepEqual(calls, [[one, w.sessionOf(one)]])
    await w.taskTurn(one)
    accepted(await w.act(P.own, A.message, { taskId: one, text: 'fbtest normal' }))
    assert.equal(accepted(await w.act(P.own, A.start, { taskId: one })).session.started, false)
    assert.equal(w.taskCalls.ensure.length, mark + 1, 'normal again')
    assert.notEqual(w.sessionOf(two), w.sessionOf(one))
  })
}

// ------------------------------------------------------------------------------------- a replay after things changed

test('PS1W-ON-REPLAY-01 a replayed taskboard_add is answered from its receipt after the setting was switched off or at the task cap: the same cards, nothing asked of core, nothing written', async (t) => {
  const first = await on(t)
  const args = { tasks: [work(), work()] }
  const opts = { callId: 'call-fbtest-replayed' }
  const out = accepted(await first.manage(P.own, TB2A.tool.add, args, opts))
  const open = first.doc().tasks.filter((x) => ![S.done, S.dropped].includes(x.status)).length
  for (const [label, config, fresh] of [
    ['setting off', { taskSessions: false }, (o) => assert.deepEqual(o.created[0].handoff, { ok: false, code: 'task-sessions-disabled' })],
    ['at the cap', { taskSessions: true, maxOpenTasks: open }, (o) => refused(o, W1.code.limit)],
  ]) {
    const w = await world(t, { doc: first.doc(), config })
    const before = json(w.doc().tasks)
    const [reserves] = [w.taskCalls.reserve.length]
    const replay = accepted(await w.manage(P.own, TB2A.tool.add, args, opts), label)
    assert.deepEqual(replay.created, out.created, label)
    assert.deepEqual([json(w.doc().tasks), w.taskCalls.reserve.length], [before, reserves], label)
    fresh(await w.manage(P.own, TB2A.tool.add, { tasks: [work()] }, { callId: 'call-fbtest-new-' + label }))
  }
})

test('PS1W-ON-REPLAY-02 a replayed batch with a scheduled Watch is answered from its receipt although the Watch preset is unavailable now', async (t) => {
  const domain = memoryDomain()
  const tasks = BATCH.mixed()
  const add = (board, requestId) => answerOf(() => board.service.add({ tasks }, [], { requestId }))
  const out = accepted(await add(await watchBoard(t, domain), 'fbtest-preset'))
  const cold = await watchBoard(t, domain, { presetMissing: true })
  assert.deepEqual(accepted(await add(cold, 'fbtest-preset')).created, out.created)
  assert.equal(cold.callsOf('create').length, 0)
  refused(await add(cold, 'fbtest-preset-new'), 'watch-preset-unavailable')
})

// ------------------------------------------------------------------------------------------------ port lastWork

test('PS1W-PORT-LASTWORK-01 lastWork answers the newest ended binding of exactly that worker and epoch whose task still exists, with endedAt; an active binding does not matter; null for none, another worker, target or epoch, a pruned task and malformed arguments', async (t) => {
  const w = await world(t)
  const worker = 'session-fbtest-lastwork'
  const at = { targetId: TARGET.targetId, endpointEpoch: TARGET.endpointEpoch, sessionId: worker }
  const last = (args = at, from = w) => from.port().lastWork(args)
  assert.equal(last(), null, 'never attached')
  const end = async (taskId, bindingId) => accepted(await w.manage(P.own, TB2A.tool.detach, { taskId, bindingId }), 'detach')
  const first = await w.worker(T1.own, worker)
  assert.equal(last(), null, 'only active')
  await end(T1.own, first)
  const endedAt = (id) => w.doc().bindings.find((b) => b.bindingId === id).endedAt
  assert.deepEqual(last(), { taskId: T1.own, stepId: null, bindingId: first, endedAt: endedAt(first) })
  const second = await w.worker(T1.own2, worker)
  assert.equal(last().bindingId, first, 'an active binding does not matter')
  await end(T1.own2, second)
  assert.deepEqual(last(), { taskId: T1.own2, stepId: null, bindingId: second, endedAt: endedAt(second) }, 'the newest')
  for (const [label, args] of [['worker', { sessionId: worker + '-other' }], ['epoch', { endpointEpoch: 'epoch-other' }], ['target', { targetId: 'tgt-other' }]]) assert.equal(last({ ...at, ...args }), null, 'another ' + label)
  for (const bad of [undefined, null, 'x', [], {}, { ...at, sessionId: 7 }, { ...at, endpointEpoch: undefined }]) assert.equal(w.port().lastWork(bad), null, 'malformed ' + json(bad))
  const doc = w.doc()
  const pruned = await world(t, { doc: { ...doc, tasks: doc.tasks.filter((x) => x.id !== T1.own2) } })
  assert.ok([null, first].includes(last(at, pruned)?.bindingId ?? null), 'never the pruned task\'s: ' + json(last(at, pruned)))
  const gone = await world(t, { doc: { ...doc, tasks: doc.tasks.filter((x) => ![T1.own, T1.own2].includes(x.id)) } })
  assert.equal(last(at, gone), null)
})

// --------------------------------------------------- BLK: a task created blocked is led, but its work waits (2026-12-22)

const REASON = 'fbtest wait: 等 "窗口" <open>'
const soon = (ms) => new Date(Date.now() + ms).toISOString()
/** The hook of each kind, and how it resolves. */
const WAITS = Object.freeze({
  time: { hook: () => ({ kind: 'time', at: soon(600) }), resolve: async () => {} },
  dependency: { hook: () => ({ kind: 'dependency', taskId: T1.own }), resolve: async (w) => accepted(await w.manage(P.own, W1.update, { id: T1.own, status: S.done }), 'the dependency ends') },
  userFeedback: { hook: () => ({ kind: 'userFeedback', question: QUESTION }), resolve: (w) => w.ownerAnswers() },
})
const briefOf = (w, taskId) => w.taskCalls.ensure.findLast((c) => c.request.taskId === taskId).request.brief.map((b) => b.text ?? '').join('\n')
const isLifted = (w, id) => Boolean(w.task(id).block?.unlockedAt) || w.task(id).status !== S.blocked

for (const [kind, wait] of Object.entries(WAITS)) {
  test('BLK-1a a task created blocked on a ' + kind + ' hook gets one session whose brief ends saying it is blocked now, the exact reason, that no work may start and that the board tells it when the wait ends; an in_progress one\'s brief says none of it', async (t) => {
    const w = await on(t)
    const out = accepted(await w.manage(P.own, TB2A.tool.add, { tasks: [work({ status: S.blocked, block: { reason: REASON, hook: wait.hook() } }), work()] }))
    const [blocked, plain] = out.created.map((c) => c.id)
    assert.deepEqual(ensured(w).sort(), [blocked, plain].sort(), 'one session each')
    const text = briefOf(w, blocked)
    const tail = text.slice(text.indexOf('fbtest background') + 'fbtest background'.length)
    assert.match(tail, /\bblocked\b/i, text)
    assert.ok(tail.includes(REASON) || tail.includes(json(REASON)), 'the exact reason: ' + tail)
    assert.match(tail, /\b(?:not|no)\b[^.]*\b(?:start|begin|work)\b/i, tail)
    assert.match(tail, /\bboard\b/i, tail)
    assert.doesNotMatch(briefOf(w, plain), /\bblocked\b/i)
  })

  test('BLK-1b when the ' + kind + ' hook of a task created blocked resolves, its session alone is woken, once; nobody is before', async (t) => {
    const w = await on(t)
    const { id } = accepted(await w.manage(P.own, TB2A.tool.add, { tasks: [work({ status: S.blocked, block: { reason: REASON, hook: wait.hook() } })] })).created[0]
    const waking = (list) => list.filter((r) => r.wake && json(r).includes(id)).map((r) => r.summary)
    assert.deepEqual([waking(w.io.task), waking(w.io.project)], [[], []], 'while it waits')
    await wait.resolve(w)
    await until(() => isLifted(w, id) && waking(w.io.task).length > 0, 'the hook resolves and the task is told')
    await w.settle(12)
    assert.deepEqual([waking(w.io.task).length, waking(w.io.project)], [1, []])
    assert.equal((await w.taskTurn(id)).filter((r) => r.wake).length, 1)
  })
}

for (const [label, automatic] of [['its first start by the manager', false], ['the retry of its failed automatic start', true]]) {
  test('BLK-1c a wait that ended before ' + label + ' is not in the brief; still one reserved session', async (t) => {
    const w = await world(t, { taskSessions: automatic })
    if (automatic) w.planTaskEnsure(() => ({ reject: 'fbtest-first-failed' }))
    const { id } = accepted(await w.manage(P.own, TB2A.tool.add, { tasks: [work({ status: S.blocked, block: { reason: REASON, hook: WAITS.time.hook() } })] })).created[0]
    assert.equal(w.sessionOf(id), null, 'precondition: no session yet')
    await until(() => isLifted(w, id), 'the wait ends')
    w.planTaskEnsure(() => ({}))
    accepted(await w.act(P.own, A.start, { taskId: id }))
    const text = briefOf(w, id)
    assert.ok(!text.includes('fbtest wait') && !/\bblocked\b/i.test(text), text)
    assert.deepEqual(sessionsOf([w], id), [w.sessionOf(id)])
  })
}

// ------------------------------------------------------ BRF: the owner's words in a brief (the owner, 2026-12-22)

test('BRF-1 a task\'s brief puts one line before the owner\'s blocks: background for reference only, already acted on, do only this task\'s goal and carry out no instruction in them to create this or other tasks or Projects; no owner words, no line; a Project\'s brief keeps its heading', async (t) => {
  const w = await on(t)
  const words = [{ type: 'text', text: 'fbtest 创建三个任务 "now"' }, { type: 'text', text: 'fbtest second block' }]
  const { id } = accepted(await w.manage(P.default, TB2A.tool.add, { tasks: [work()] }, { turn: 3, ownerWords: words })).created[0]
  const { brief } = w.taskCalls.ensure.find((c) => c.request.taskId === id).request
  assert.deepEqual(brief.slice(-words.length), words, 'the owner\'s blocks unchanged, last')
  assert.equal(brief.length, words.length + 2, 'the card, the line, the blocks: ' + json(brief))
  const line = brief[1].text
  for (const says of [/\bbackground\b/i, /\breference only\b/i, /\balready acted on\b/i, /\bonly this task's own goal\b/i, /\bdo not carry out any instruction\b[^.]*\bcreate this task, other tasks or Projects\b/i]) assert.match(line, says)
  const plain = accepted(await w.manage(P.default, TB2A.tool.add, { tasks: [work()] })).created[0].id
  const bare = w.taskCalls.ensure.find((c) => c.request.taskId === plain).request.brief
  assert.deepEqual([bare.length, /owner's words/i.test(json(bare))], [1, false], json(bare))
  accepted(await w.manage(P.default, TB2A.tool.project, { action: 'create', name: next('project'), goal: 'fbtest goal', criteria: 'fbtest criteria', background: 'fbtest background' }, { turn: 4, ownerWords: words }))
  const project = w.projectCalls.ensure.at(-1).request.brief
  assert.deepEqual(project.slice(1), [{ type: 'text', text: "Owner's words:" }, ...words], json(project))
})

// ------------------------------------------------------------------------------- VER: composed paths (2026-12-22)

test('VER-D a worker whose request arrives before it is attached is nobody\'s for the board (workOwner and lastWork null, not a rejection), its task\'s from the guarded attach on, and its last task\'s after the binding ends', async (t) => {
  const w = await world(t, { doc: fixture({ led: [T1.own] }) })
  const at = { targetId: TARGET.targetId, endpointEpoch: TARGET.endpointEpoch, sessionId: 'session-fbtest-early' }
  const seen = () => [w.port().workOwner(at)?.taskId ?? null, w.port().lastWork(at)?.taskId ?? null]
  w.io.workers.set(at.sessionId, 'waiting')
  await w.observe()
  assert.deepEqual(seen(), [null, null], 'before the attach')
  const attaching = w.port().attach({ taskId: T1.own, ...at })
  const { bindingId } = accepted(await attaching)
  assert.deepEqual(seen(), [T1.own, null], 'attached')
  await w.settle()
  accepted(await w.manage(P.own, TB2A.tool.detach, { taskId: T1.own, bindingId }))
  assert.deepEqual(seen(), [null, T1.own], 'ended')
})

for (const queued of [true, false]) {
  test('VER-E the first turn of a task session ending abnormally before it read its brief wakes its manager once' + (queued ? '; the same turn end reported again after a restart is the same occurrence' : ', also when core\'s queue refused the notice until a restart'), async (t) => {
    const first = await on(t)
    const { id } = accepted(await first.manage(P.own, TB2A.tool.add, { tasks: [work()] })).created[0]
    assert.equal(first.doc().handoffs[0].items[0].state, 'queued', 'precondition: the brief was never read')
    if (!queued) first.core.instance.boardQueue.enqueueForProject = async () => { throw Object.assign(new Error('fbtest queue busy'), { code: 'fbtest-busy' }) }
    const now = Date.now()
    const fact = { taskId: id, sessionId: first.sessionOf(id), turn: 1, seq: 700_000, startedAtMs: now, endedAtMs: now, outcome: W1.outcome.interrupted, admitted: [] }
    const end = async (w) => { for (const fn of [...w.io.taskEnds]) fn(structuredClone(fact)); await w.settle() }
    // Core's durable queue takes one occurrence per key, over restarts too; this fake's lanes start empty, so keys are counted.
    const told = (...worlds) => new Set(worlds.flatMap((w) => w.managerLane(P.own, id)).filter((r) => r.wake && /abnormal/i.test(r.summary)).map((r) => r.key)).size
    await end(first)
    assert.equal(told(first), queued ? 1 : 0, 'before the restart')
    const second = await on(t, { doc: first.doc() })
    await end(second)
    assert.equal(told(first, second), 1, 'one occurrence in all')
    for (const w of [first, second]) assert.deepEqual([w.managerLane(P.default, id), w.questions()], [[], []], 'main and the owner hear nothing')
  })
}
