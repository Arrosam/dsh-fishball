// PS1-WORKER B1 (owner-approved model, 2026-12-22): taskboard_task, the manager's one tool on a task's own session, here its
// shared admission rules and the start action. Black box, from the requirements only; world: ./ps1-worker/world.mjs.
// Techniques: decision tables (manager x task owner; action x foreign field; task state), EP (brief fields), ST (failed
// start -> repeat -> led; restart), concurrency.
import assert from 'node:assert/strict'
import test from 'node:test'
import { TB2A, taskRecord, tid } from './tb2a/world.mjs'
import { P, QUESTION, T1, W1, accepted, fixture, holdEnsures, json, next, refused, seedSession, until, world } from './ps1-worker/world.mjs'

const A = W1.action
const C = W1.code
/** Valid arguments of each action beside taskId (the request id is unknown: enough for the admission rows). */
const VALID = Object.freeze({
  [A.start]: {}, [A.message]: { text: 'fbtest words' }, [A.answer]: { requestId: 'fbtest-r', text: 'fbtest words' },
  [A.escalate]: { requestId: 'fbtest-r', reason: 'fbtest reason', ownerQuestion: QUESTION }, [A.stop]: {}, [A.resume]: {},
})
const FIELDS = Object.freeze({ text: 'fbtest words', requestId: 'fbtest-r', reason: 'fbtest reason', ownerQuestion: QUESTION, stepId: 'fbtest-step', force: true })
const OPTIONAL = Object.freeze({ [A.resume]: ['text'] })
const actions = Object.values(A)
const reservedIds = (w) => new Set(w.taskCalls.ensure.map((call) => call.request.sessionId))
async function unchanged(w, label, run) {
  const before = w.frozen()
  const out = await run()
  assert.equal(w.frozen(), before, label + ': nothing changed')
  return out
}

test('PS1W-TASK-EP-01 taskboard_task is mounted for main and every Project session (nested too), never for a task session; a task session gets taskboard_ask_project and the managers do not', async (t) => {
  const w = await world(t, { doc: fixture({ led: [T1.own] }) })
  for (const manager of [P.default, P.root, P.own, P.child]) {
    const { tools } = await w.infoOf(manager)
    assert.deepEqual([tools.has(W1.task), tools.has(W1.ask)], [true, false], manager)
  }
  const own = await w.taskInfoOf(T1.own)
  assert.deepEqual([own.tools.has(W1.task), own.tools.has(W1.ask)], [false, true], 'task session: ' + json([...own.tools.keys()]))
})

test('PS1W-TASK-DT-01 a missing or unknown action is invalid-input on action; a field the action does not take is invalid-input naming it; nothing changes', async (t) => {
  const w = await world(t, { doc: fixture({ led: [T1.own] }) })
  for (const args of [{}, ...[null, '', 'START', 'release', 7].map((action) => ({ action }))]) {
    refused(await unchanged(w, json(args), () => w.manage(P.own, W1.task, { ...args, taskId: T1.own })), C.invalid, 'action', json(args))
  }
  for (const action of actions) for (const [field, value] of Object.entries(FIELDS)) {
    if (field in VALID[action] || OPTIONAL[action]?.includes(field)) continue
    const label = action + ' with ' + field
    refused(await unchanged(w, label, () => w.act(P.own, action, { taskId: T1.own, ...VALID[action], [field]: value })), C.invalid, field, label)
  }
})

test('PS1W-TASK-DT-02 every action refuses a task that is not the manager\'s own direct one: task-not-in-project on taskId, nothing changed', async (t) => {
  const w = await world(t, { doc: fixture({ led: [T1.own, T1.child, T1.sib, T1.def] }) })
  const rows = [
    ['sub-Project task', P.own, T1.child], ['sibling Project task', P.own, T1.sib], ['Default task from a Project', P.own, T1.def],
    ['unknown task', P.own, 't_fbtest-unknown'], ['parent Project task from the child', P.child, T1.own],
    ['Project task from main', P.default, T1.own], ['unknown task from main', P.default, 't_fbtest-unknown'],
  ]
  for (const [label, manager, taskId] of rows) for (const action of actions) {
    refused(await unchanged(w, label + ' ' + action, () => w.act(manager, action, { taskId, ...VALID[action] })), C.notInProject, 'taskId', label + ' ' + action)
  }
})

test('PS1W-TASK-DT-03 every action refuses a done or dropped task TASK_CLOSED, nothing changed', async (t) => {
  const w = await world(t, { doc: fixture({ led: [T1.done] }) })
  for (const taskId of [T1.done, T1.dropped]) for (const action of actions) {
    refused(await unchanged(w, taskId + ' ' + action, () => w.act(P.own, action, { taskId, ...VALID[action] })), C.closed, undefined, taskId + ' ' + action)
  }
})

test('PS1W-TASK-DT-04 message, answer, escalate and resume on a task without a task session are TASK_SESSION_UNAVAILABLE with a hint naming taskboard_task start, nothing changed', async (t) => {
  const w = await world(t)
  for (const [manager, taskId] of [[P.own, T1.own], [P.default, T1.def]]) for (const action of [A.message, A.answer, A.escalate, A.resume]) {
    const out = refused(await unchanged(w, action, () => w.act(manager, action, { taskId, ...VALID[action] })), C.noSession, undefined, action)
    assert.match(String(out.hint), /taskboard_task\b[^.]*\bstart\b/, action + ' hint: ' + json(out))
  }
})

for (const [label, manager, taskId] of [['a Project session', P.own, T1.own], ['main', P.default, T1.def]]) {
  test('PS1W-START-EP-01 ' + label + ' starts its own task\'s session with the taskSessions setting off: reserved once, ensured once with the card\'s brief and owner words, bound; {ok, revision, session {sessionId, started true}, task}', async (t) => {
    const words = 'fbtest owner words 原话'
    const w = await world(t, { doc: fixture({ patch: { [taskId]: { ownerWords: [{ type: 'text', text: words }] } } }) })
    const out = accepted(await w.act(manager, A.start, { taskId }))
    assert.equal(w.taskCalls.reserve.length, 1, 'reserved once')
    assert.equal(w.taskCalls.ensure.length, 1, 'ensured once')
    const { request } = w.taskCalls.ensure[0]
    assert.equal(request.taskId, taskId)
    assert.deepEqual(out.session, { sessionId: request.sessionId, started: true })
    assert.equal(w.sessionOf(taskId), request.sessionId, 'bound')
    assert.ok(Number.isSafeInteger(out.revision) && out.revision <= w.revision(), 'a board revision: ' + json(out.revision))
    assert.equal(out.task?.id, taskId)
    const brief = json(request.brief)
    for (const part of ['goal', 'criteria', 'background']) assert.ok(brief.includes('fbtest ' + part + ' ' + taskId), part + ': ' + brief)
    assert.ok(brief.includes(words), 'the owner words: ' + brief)
  })
}

test('PS1W-START-EP-02 blank brief fields are left out of the brief: no empty section, no undefined', async (t) => {
  const w = await world(t, { doc: fixture({ patch: { [T1.own]: { criteria: '', background: '   ' } } }) })
  accepted(await w.act(P.own, A.start, { taskId: T1.own }))
  const text = w.taskCalls.ensure[0].request.brief.map((b) => b.text ?? '').join('\n')
  assert.ok(text.includes('fbtest goal ' + T1.own), text)
  assert.doesNotMatch(text, /undefined|null|Acceptance criteria|Background/, text)
})

test('PS1W-START-ST-01 an already led task answers ok with its session, started false; nothing reserved, ensured or written; also right after a start', async (t) => {
  const w = await world(t, { doc: fixture({ led: [T1.own] }) })
  const out = await unchanged(w, 'led', () => w.act(P.own, A.start, { taskId: T1.own }))
  assert.deepEqual(accepted(out).session, { sessionId: seedSession(T1.own), started: false })
  const first = accepted(await w.act(P.own, A.start, { taskId: T1.own2 }))
  const again = await unchanged(w, 'again', () => w.act(P.own, A.start, { taskId: T1.own2 }))
  assert.deepEqual(accepted(again).session, { sessionId: first.session.sessionId, started: false })
})

test('PS1W-START-ST-02 a failed ensure is refused with core\'s code and binds nothing; each repeat retries the same reserved id through one journaled handoff, then succeeds', async (t) => {
  const w = await world(t)
  const codes = ['task-session-mismatch', 'fbtest-core-code']
  for (const code of codes) {
    w.planTaskEnsure(() => ({ reject: code }))
    refused(await w.act(P.own, A.start, { taskId: T1.own }), code, undefined, code)
    assert.equal(w.sessionOf(T1.own), null, 'not bound')
    assert.equal((w.doc().handoffs ?? []).length, 1, 'one journaled handoff: ' + json(w.doc().handoffs))
  }
  w.planTaskEnsure(() => ({}))
  const out = accepted(await w.act(P.own, A.start, { taskId: T1.own }))
  assert.equal(w.taskCalls.ensure.length >= codes.length + 1, true, 'retried')
  assert.deepEqual([...reservedIds(w)], [out.session.sessionId], 'one reserved id')
  assert.equal(new Set(w.taskCalls.ensure.map((c) => json([c.request.requestId, c.request.position]))).size, 1, 'one handoff identity')
})

test('PS1W-START-CONC-01 concurrent starts of one task reserve once and end with one session', async (t) => {
  const w = await world(t)
  let release
  const gate = new Promise((resolve) => { release = resolve })
  const member = w.core.instance.taskSessions
  const { ensure } = member
  // Every ensure is held until all three calls are in, so none starts after another one finished.
  member.ensure = async (request) => { await gate; return ensure(request) }
  const all = Promise.all([1, 2, 3].map(() => w.act(P.own, A.start, { taskId: T1.own })))
  await w.settle()
  release()
  const outs = await all
  for (const out of outs) accepted(out, 'concurrent')
  assert.equal(w.taskCalls.reserve.length, 1, 'reserved once: ' + json(w.taskCalls.reserve))
  assert.equal(reservedIds(w).size, 1)
  assert.deepEqual([...new Set(outs.map((o) => o.session.sessionId))], [w.sessionOf(T1.own)])
  assert.ok(outs.filter((o) => o.session.started).length >= 1, json(outs.map((o) => o.session)))
})

test('PS1W-START-ST-03 a restart finishes a start left incomplete, with the setting still off and the same reserved id; a task nobody started gets no session', async (t) => {
  const before = await world(t)
  // Interrupted, not failed: core never answered the first boot (a recorded failure waits for its manager: ps1-worker-start-failure).
  holdEnsures(before)
  before.act(P.own, A.start, { taskId: T1.own }).catch(() => {})
  const reserved = await until(() => before.doc().handoffs?.[0]?.items[0].sessionId, 'the start is journaled')
  const after = await world(t, { doc: before.doc() })
  await until(() => after.sessionOf(T1.own), 'recovery binds the task')
  assert.equal(after.sessionOf(T1.own), reserved)
  assert.deepEqual([...new Set(after.taskCalls.ensure.map((c) => c.request.taskId))], [T1.own])
})

test('PS1W-START-EP-03 without core\'s taskSessions member the start is refused task-session-unavailable, nothing bound', async (t) => {
  const w = await world(t, { member: ({ taskSessions: _gone, ...rest }) => rest })
  refused(await w.act(P.own, A.start, { taskId: T1.own }), C.unavailable)
  assert.equal(w.task(T1.own).taskSessionId ?? null, null)
})

test('PS1W-START-EP-04 an old scheduled watching task (schema 2) is refused watch-no-task-session, nothing reserved', async (t) => {
  const taskId = tid(690)
  const w = await world(t, { doc: fixture({ tasks: [taskRecord({ id: taskId, projectId: P.own, kind: 'watching', status: TB2A.status.watching, watch: { schema: 2, id: 'w_fbtest', waitFor: 'fbtest reply', lifecycle: { state: 'active' } } })] }) })
  refused(await w.act(P.own, A.start, { taskId }), C.watch)
  assert.deepEqual([w.taskCalls.reserve.length, w.taskCalls.ensure.length], [0, 0])
})

// ----------------------------------------------------------------------------- regressions (review, 2026-12-22)

const ensured = (w, mark = 0) => w.taskCalls.ensure.slice(mark).map((call) => call.request.taskId)
/** An automatic batch of two of Own's tasks (setting on) whose ensures both failed, then a board with the setting off. */
async function failedBatch(t) {
  const on = await world(t, { taskSessions: true })
  on.planTaskEnsure(() => ({ reject: 'fbtest-batch-failed' }))
  const task = (name) => ({ title: next(name), goal: 'fbtest goal', criteria: 'fbtest criteria', background: 'fbtest background', status: 'in_progress' })
  const out = accepted(await on.manage(P.own, TB2A.tool.add, { tasks: [task('batch one'), task('batch two')] }), 'precondition: add')
  const [one, two] = out.created.map((item) => item.id)
  assert.deepEqual([on.sessionOf(one), on.sessionOf(two)], [null, null], 'precondition: both handoffs failed')
  const off = await world(t, { doc: on.doc() })
  assert.deepEqual(ensured(off), [], 'precondition: the setting off recovers no automatic handoff')
  return { off, one, two }
}

test('PS1W-START-REG-01 starting one task of a failed automatic batch, the setting now off, ensures only that task', async (t) => {
  const { off, one, two } = await failedBatch(t)
  accepted(await off.act(P.own, A.start, { taskId: one }))
  assert.deepEqual([ensured(off), Boolean(off.sessionOf(one)), off.sessionOf(two)], [[one], true, null])
})

for (const [label, spoil] of [
  ['cancelled', (w, two) => w.manage(P.own, W1.update, { id: two, status: TB2A.status.dropped })],
  ['failing', (w, two) => { w.planTaskEnsure((request) => (request.taskId === two ? { reject: 'fbtest-two-fails' } : {})); return w.act(P.own, A.start, { taskId: two }) }],
]) {
  test('PS1W-START-REG-02 the other task of that batch ' + label + ' never blocks this one\'s start', async (t) => {
    const { off, one, two } = await failedBatch(t)
    await spoil(off, two)
    const out = accepted(await off.act(P.own, A.start, { taskId: one }))
    assert.deepEqual([off.sessionOf(one), out.session.started, off.sessionOf(two)], [out.session.sessionId, true, null])
  })
}

test('PS1W-START-REG-03 after a restart with the setting off, neither the manager\'s own failed start of one batch task nor the other task\'s failed automatic handoff is run again; the manager\'s next start works for its task alone', async (t) => {
  const { off, one, two } = await failedBatch(t)
  off.planTaskEnsure(() => ({ reject: 'fbtest-start-failed' }))
  refused(await off.act(P.own, A.start, { taskId: one }), 'fbtest-start-failed')
  const after = await world(t, { doc: off.doc() })
  await after.settle(12)
  assert.deepEqual([ensured(after), after.sessionOf(one), after.sessionOf(two)], [[], null, null])
  accepted(await after.act(P.own, A.start, { taskId: one }))
  assert.deepEqual([ensured(after), after.sessionOf(two)], [[one], null])
})

test('PS1W-START-REG-04 a late start is briefed from the card as it stands: a requirement added before it, and one added between a failed start and its retry, are in the brief', async (t) => {
  const w = await world(t)
  const [early, between] = [next('early addition'), next('addition before the retry')]
  accepted(await w.manage(P.own, TB2A.tool.append, { id: T1.own, text: early }), 'append')
  w.planTaskEnsure(() => ({ reject: 'fbtest-first-fails' }))
  refused(await w.act(P.own, A.start, { taskId: T1.own }), 'fbtest-first-fails')
  assert.ok(json(w.taskCalls.ensure.at(-1).request.brief).includes(early), 'the first brief')
  accepted(await w.manage(P.own, TB2A.tool.append, { id: T1.own, text: between }), 'append')
  w.planTaskEnsure(() => ({}))
  accepted(await w.act(P.own, A.start, { taskId: T1.own }))
  const brief = json(w.taskCalls.ensure.at(-1).request.brief)
  assert.deepEqual([brief.includes(early), brief.includes(between), reservedIds(w).size], [true, true, 1], brief)
})
