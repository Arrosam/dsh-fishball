// PS1-WORKER B1/B2 (owner-approved model, 2026-12-22): the exchange between a task's own session and its manager:
// taskboard_ask_project, and taskboard_task message / answer / escalate. Black box, from the requirements only; world:
// ./ps1-worker/world.mjs (the row over a fake core that hands each lane's records at its session's turns).
// Techniques: BVA (text 0/1/4000/4001, 20/21 open requests, 3 tellings), EP, decision tables, state transitions (open ->
// answered / escalated / withdrawn; moved; closed and reopened).
import assert from 'node:assert/strict'
import test from 'node:test'
import { TB2A, evaluateContexts } from './tb2a/world.mjs'
import { P, QUESTION, T1, W1, accepted, fixture, json, next, refused, seedSession, withWords, world } from './ps1-worker/world.mjs'

const A = W1.action
const C = W1.code
const MAX = W1.limit.chars
const ROUTE = Object.freeze({ reopen: '/api/fishball-taskboard/reopen' })
const ALL = [T1.own, T1.own2, T1.sib, T1.def]
const led = (t, extra) => world(t, { doc: fixture({ led: ALL }), ...extra })
const BAD_TEXT = Object.freeze([['missing', undefined], ['empty', ''], ['blank', ' \n '], ['a number', 7], ['4001 characters', 'x'.repeat(MAX + 1)]])
const textArgs = (key, value) => (value === undefined ? {} : { [key]: value })
const escalateArgs = (taskId, requestId, extra) => ({ taskId, requestId, reason: 'fbtest only the owner may decide', ownerQuestion: QUESTION, ...extra })
const words = (list) => list.map((r) => ({ key: r.key, text: r.text }))
/** Not the owner's words, and no approval of a high-risk request (the requirement's two statements). */
function saysManager(text) {
  assert.match(text, /\bProject manager\b/, text)
  assert.match(text, /\bnot the owner/i, text)
  assert.match(text, /\bno approval of a high-risk request|\bnever approves\b|\bapproves no\b/i, text)
}
async function unchanged(w, label, run) {
  const before = w.frozen()
  const out = await run()
  assert.equal(w.frozen(), before, label + ': nothing changed')
  return out
}
/** A task of Own running a two-step parallel stage, with its own session. */
async function procedureTask(w) {
  const out = accepted(await w.manage(P.own, TB2A.tool.add, { tasks: [{ title: next('procedure task'), goal: 'fbtest goal', criteria: 'fbtest criteria', background: 'fbtest background', status: 'in_progress', procedure: { name: 'fbtest inline', stages: [{ steps: [{ name: 'Left' }, { name: 'Right' }] }, { steps: [{ name: 'Later' }] }] } }] }), 'precondition: add')
  const id = out.created[0].id
  accepted(await w.act(P.own, A.start, { taskId: id }), 'precondition: start')
  const [left, right] = w.task(id).procedure.stages[0].steps.map((s) => s.id)
  await w.worker(id, 'session-fbtest-left-' + id, 'idle', { stepId: left })
  await w.worker(id, 'session-fbtest-right-' + id, 'idle', { stepId: right })
  await w.taskTurn(id)
  await w.taskTurn(id)
  return { id, left, right, later: w.task(id).procedure.stages[1].steps[0].id }
}
const stepOf = (w, id, stepId) => w.task(id).procedure.stages.flatMap((s) => s.steps).find((s) => s.id === stepId)
/** Waking records the task session gets over count completed turns. */
async function nudges(w, id, count = 2) {
  const got = []
  for (let i = 0; i < count; i += 1) got.push(...await w.taskTurn(id))
  return got.filter((r) => r.wake)
}

/** The task session files its request inside a turn, as it really does. */
async function askInTurn(w, ...args) {
  let filed
  await w.taskTurn(args[0], W1.outcome.completed, async () => { filed = await w.ask(...args) })
  return filed
}

// ------------------------------------------------------------------------------------------------ message

for (const [label, manager, taskId] of [['a Project session', P.own, T1.own], ['main', P.default, T1.def]]) {
  test('PS1W-MSG-EP-01 a message from ' + label + ' is kept on the card (kind message) and delivered exactly once to that task\'s session as one waking fact: the exact words, from the Project manager, not the owner, approving no high-risk request', async (t) => {
    const w = await led(t)
    const text = next('message 请先 "check" <the> logs\nsecond line')
    accepted(await w.act(manager, A.message, { taskId, text }))
    const kept = w.exchanges(taskId, W1.kind.message)
    assert.equal(kept.length, 1, json(kept))
    assert.equal(kept[0].text, text)
    const got = [...await w.taskTurn(taskId), ...await w.taskTurn(taskId), ...await w.taskTurn(taskId)]
    const mine = withWords(got, text)
    assert.equal(mine.length, 1, 'delivered once: ' + json(words(got)))
    assert.equal(mine[0].wake, true)
    saysManager(mine[0].text)
    assert.deepEqual([w.questions(), w.state.mainWakes.filter((x) => json(x).includes('check'))], [[], []], 'the owner and main hear nothing')
    for (const other of ALL.filter((id) => id !== taskId)) assert.deepEqual(withWords(await w.taskTurn(other), text), [], 'not to ' + other)
  })
}

test('PS1W-MSG-BVA-01 text of 1 and 4000 characters is accepted; missing, empty, blank, non-string and 4001 are invalid-input on text and write nothing', async (t) => {
  const w = await led(t)
  for (const text of ['x', 'y'.repeat(MAX)]) accepted(await w.act(P.own, A.message, { taskId: T1.own, text }), 'length ' + text.length)
  for (const [label, text] of BAD_TEXT) refused(await unchanged(w, label, () => w.act(P.own, A.message, { taskId: T1.own, ...textArgs('text', text) })), C.invalid, 'text', label)
})

test('PS1W-MSG-ST-01 two messages before the task\'s next turn both arrive, each once, and the card keeps both in order', async (t) => {
  const w = await led(t)
  const [one, two] = [next('first'), next('second')]
  for (const text of [one, two]) accepted(await w.act(P.own, A.message, { taskId: T1.own, text }))
  assert.deepEqual(w.exchanges(T1.own, W1.kind.message).map((x) => x.text), [one, two])
  const got = [...await w.taskTurn(T1.own), ...await w.taskTurn(T1.own)]
  assert.deepEqual([withWords(got, one).length, withWords(got, two).length], [1, 1], json(words(got)))
})

// -------------------------------------------------------------------------------------------- ask_project

for (const [label, manager, taskId] of [['its Project', P.own, T1.own], ['main for a Default task', P.default, T1.def]]) {
  test('PS1W-ASK-EP-01 a request is recorded open and wakes only ' + label + ' (one waking record stamped with that Project and task); no owner card, no status change, no other manager', async (t) => {
    const w = await led(t)
    const before = w.task(taskId).status
    const { id, question } = await w.ask(taskId)
    const request = w.request(taskId, id)
    assert.deepEqual([request.state, request.text, request.answer ?? null], [W1.state.open, question, null], json(request))
    assert.equal(w.task(taskId).status, before)
    assert.deepEqual(w.questions(), [], 'no owner card')
    const records = w.io.project.filter((r) => r.wake && json(r).includes(id))
    for (const r of records) assert.deepEqual(r.delivery, { projectId: manager, taskId }, json(r))
    const got = withWords(await w.projectTurn(manager), question)
    assert.equal(got.length, 1, 'told once at once')
    assert.ok(got[0].wake && got[0].text.includes(id) && got[0].text.includes(taskId), got[0].text)
    for (const other of [P.root, P.sib, P.child, P.own, P.default].filter((x) => x !== manager)) assert.deepEqual(withWords(await w.projectTurn(other), question), [], other)
    assert.deepEqual(w.state.mainWakes.filter((x) => json(x).includes(id)), [])
  })
}

test('PS1W-ASK-BVA-01 question 1 and 4000 characters accepted; missing, empty, blank, non-string, 4001 are invalid-input on question; another task is task-not-owned; an extra field is invalid-input; refusals write nothing', async (t) => {
  const w = await led(t)
  for (const question of ['x', 'y'.repeat(MAX)]) await w.ask(T1.own, question)
  for (const [label, question] of BAD_TEXT) refused(await unchanged(w, label, () => w.own(T1.own, W1.ask, { taskId: T1.own, ...textArgs('question', question) })), C.invalid, 'question', label)
  refused(await unchanged(w, 'foreign', () => w.own(T1.own, W1.ask, { taskId: T1.own2, question: 'fbtest' })), C.notOwned, undefined, 'foreign task')
  refused(await unchanged(w, 'extra', () => w.own(T1.own, W1.ask, { taskId: T1.own, question: 'fbtest', projectId: P.sib })), C.invalid, 'projectId', 'extra field')
})

test('PS1W-ASK-BVA-02 twenty open requests are accepted, the twenty-first is limit-reached and writes nothing; once one is answered another is accepted', async (t) => {
  const w = await led(t)
  const ids = []
  for (let i = 0; i < W1.limit.open; i += 1) ids.push((await w.ask(T1.own)).id)
  assert.equal(new Set(ids).size, W1.limit.open)
  refused(await unchanged(w, '21st', () => w.own(T1.own, W1.ask, { taskId: T1.own, question: 'fbtest one more' })), C.limit)
  accepted(await w.act(P.own, A.answer, { taskId: T1.own, requestId: ids[7], text: 'fbtest ok' }))
  await w.ask(T1.own)
})

test('PS1W-ASK-DT-01 a request on a step: an open step is recorded with its stepId; an unknown step, a step of a later stage, a finished step and a step on a task without a procedure are STEP_NOT_FOUND, nothing written', async (t) => {
  const w = await led(t)
  const { id, left, right, later } = await procedureTask(w)
  const filed = await w.ask(id, next('step question'), { stepId: right })
  assert.equal(w.request(id, filed.id).stepId, right)
  accepted(await w.manage(P.own, W1.step, { taskId: id, stepId: left, action: 'done' }), 'precondition: the left step ends')
  for (const [label, taskId, stepId] of [['unknown', id, 'fbtest-none'], ['later stage', id, later], ['done', id, left], ['no procedure', T1.own, right]]) {
    refused(await unchanged(w, label, () => w.own(taskId, W1.ask, { taskId, question: 'fbtest', stepId })), C.stepNotFound, undefined, label)
  }
})

test('PS1W-ASK-BVA-03 an unanswered request is told at once and again at the manager\'s next completed turn ends, three tellings in all; interrupted and stopped turn ends tell nothing; it stays in the Project\'s live snapshot (openRequests) until settled', async (t) => {
  const w = await led(t)
  const { id, question } = await w.ask(T1.own)
  let told = withWords(await w.projectTurn(P.own), question).length
  assert.equal(told, 1)
  for (const outcome of [W1.outcome.interrupted, W1.outcome.stopped]) await w.projectTurn(P.own, outcome)
  for (let i = 0; i < 6; i += 1) {
    const got = withWords(await w.projectTurn(P.own), question).length
    assert.ok(got <= 1, 'at most one telling per turn')
    told += got
  }
  assert.equal(told, W1.limit.tells)
  const live = async () => evaluateContexts(await w.infoOf(P.own)).map((c) => c.text).join('\n')
  const shown = await live()
  assert.ok(shown.includes('openRequests') && shown.includes(id) && shown.includes(question), shown)
  accepted(await w.act(P.own, A.answer, { taskId: T1.own, requestId: id, text: 'fbtest settled' }))
  assert.ok(!(await live()).includes(question), 'gone once answered')
})

test('PS1W-ASK-ST-01 while a request is open the task gets no follow-up at its completed turn ends; after the answer it gets the answer once, and no duplicate generic follow-up beside it; later turns are followed up again', async (t) => {
  const w = await led(t)
  assert.ok((await nudges(w, T1.own, 2)).length > 0, 'precondition: an idle open task is followed up')
  const { id } = await askInTurn(w, T1.own)
  assert.deepEqual(words(await nudges(w, T1.own, 3)), [], 'silent while the request is open')
  const answer = next('answer')
  accepted(await w.act(P.own, A.answer, { taskId: T1.own, requestId: id, text: answer }))
  const got = await w.taskTurn(T1.own)
  assert.equal(got.filter((r) => r.wake).length, 1, 'one waking record: ' + json(words(got)))
  assert.ok(got.find((r) => r.wake).text.includes(answer))
  assert.ok((await nudges(w, T1.own, 2)).length > 0, 'followed up again')
})

test('PS1W-ASK-ST-02 a request on one step holds only that step\'s follow-ups: the other open step is still followed up, the named one is not', async (t) => {
  const w = await led(t)
  const { id, left, right } = await procedureTask(w)
  await askInTurn(w, id, next('left question'), { stepId: left })
  const text = words(await nudges(w, id, 3)).map((x) => x.text).join('\n')
  assert.ok(text.includes(right), 'the other step: ' + text)
  assert.ok(!text.includes(left), 'the named step is silent: ' + text)
})

test('PS1W-ASK-ST-05 a follow-up still queued when the request is filed is not delivered while the request is open', async (t) => {
  const w = await led(t)
  await w.taskTurn(T1.own)
  assert.ok(w.deliverable(w.io.task, (r) => r.delivery.taskId === T1.own).some((r) => r.wake), 'precondition: a follow-up is queued')
  await w.ask(T1.own)
  assert.deepEqual(words(await nudges(w, T1.own, 2)), [])
})

test('PS1W-ASK-ST-03 moving the task hands each open request to the new manager once and never to the old one; the new manager answers it, the old one no longer can', async (t) => {
  const w = await led(t)
  const one = await w.ask(T1.own)
  const settled = await w.ask(T1.own)
  accepted(await w.act(P.own, A.answer, { taskId: T1.own, requestId: settled.id, text: 'fbtest ok' }))
  const two = await w.ask(T1.own)
  accepted(await w.manage(P.own, W1.update, { id: T1.own, project_id: P.sib }), 'move')
  const old = [...await w.projectTurn(P.own), ...await w.projectTurn(P.own)]
  const now = await w.projectTurn(P.sib)
  for (const { question } of [one, two]) {
    assert.deepEqual([withWords(old, question).length, withWords(now, question).length], [0, 1], question)
  }
  assert.deepEqual(withWords([...old, ...now], settled.question), [], 'a settled request is not handed over')
  refused(await w.act(P.own, A.answer, { taskId: T1.own, requestId: one.id, text: 'fbtest late' }), C.notInProject, 'taskId')
  accepted(await w.act(P.sib, A.answer, { taskId: T1.own, requestId: one.id, text: 'fbtest new manager' }))
  assert.equal(w.request(T1.own, one.id).state, W1.state.answered)
})

test('PS1W-ASK-ST-04 closing the task withdraws its open requests (state withdrawn), leaves settled ones, tells the manager no more of them, and an owner reopen does not bring them back', async (t) => {
  const w = await led(t)
  const open = await w.ask(T1.own)
  const answered = await w.ask(T1.own)
  accepted(await w.act(P.own, A.answer, { taskId: T1.own, requestId: answered.id, text: 'fbtest ok' }))
  accepted(await w.manage(P.own, W1.update, { id: T1.own, status: TB2A.status.done }), 'close')
  const states = () => [w.request(T1.own, open.id).state, w.request(T1.own, answered.id).state]
  assert.deepEqual(states(), [W1.state.withdrawn, W1.state.answered])
  assert.deepEqual(withWords([...await w.projectTurn(P.own), ...await w.projectTurn(P.own)], open.question), [])
  accepted(await w.ownerPost(ROUTE.reopen, { taskId: T1.own, expectedVersion: w.task(T1.own).version, instruction: 'fbtest go on' }), 'reopen')
  assert.deepEqual(states(), [W1.state.withdrawn, W1.state.answered])
  assert.deepEqual(withWords([...await w.projectTurn(P.own), ...await w.projectTurn(P.own)], open.question), [])
  refused(await w.act(P.own, A.answer, { taskId: T1.own, requestId: open.id, text: 'fbtest late' }), C.settled)
})

// ------------------------------------------------------------------------------------------------- answer

test('PS1W-ANS-EP-01 an answer settles the request (answered, by project, its words), is delivered once to the task\'s session as the Project\'s decision, never the owner\'s, and tells the manager nothing more', async (t) => {
  const w = await led(t)
  const { id, question } = await w.ask(T1.own)
  const text = next('answer 用 A 方案')
  accepted(await w.act(P.own, A.answer, { taskId: T1.own, requestId: id, text }))
  const request = w.request(T1.own, id)
  assert.deepEqual([request.state, request.answer?.by, request.answer?.text], [W1.state.answered, W1.by.project, text], json(request))
  const mine = withWords([...await w.taskTurn(T1.own), ...await w.taskTurn(T1.own), ...await w.taskTurn(T1.own)], text)
  assert.equal(mine.length, 1, json(words(mine)))
  assert.ok(mine[0].wake && mine[0].text.includes(id), mine[0].text)
  saysManager(mine[0].text)
  assert.deepEqual(withWords([...await w.projectTurn(P.own), ...await w.projectTurn(P.own)], question), [], 'an answered request is told no more')
})

test('PS1W-ANS-DT-01 unknown request REQUEST_NOT_FOUND; another task\'s request too; answered or escalated REQUEST_SETTLED for answer and escalate; bad text invalid-input on text; nothing written', async (t) => {
  const w = await led(t)
  const other = await w.ask(T1.own2)
  const answered = await w.ask(T1.own)
  accepted(await w.act(P.own, A.answer, { taskId: T1.own, requestId: answered.id, text: 'fbtest ok' }))
  const open = await w.ask(T1.own)
  const escalated = await w.ask(T1.own)
  accepted(await w.act(P.own, A.escalate, escalateArgs(T1.own, escalated.id)))
  const rows = [['unknown', 'fbtest-none', C.requestNotFound], ['another task\'s', other.id, C.requestNotFound], ['answered', answered.id, C.settled], ['escalated', escalated.id, C.settled]]
  for (const [label, requestId, code] of rows) {
    refused(await unchanged(w, label, () => w.act(P.own, A.answer, { taskId: T1.own, requestId, text: 'fbtest again' })), code, undefined, 'answer ' + label)
    refused(await unchanged(w, label, () => w.act(P.own, A.escalate, escalateArgs(T1.own, requestId))), code, undefined, 'escalate ' + label)
  }
  for (const [label, text] of BAD_TEXT) refused(await unchanged(w, label, () => w.act(P.own, A.answer, { taskId: T1.own, requestId: open.id, ...textArgs('text', text) })), C.invalid, 'text', label)
})

// ----------------------------------------------------------------------------------------------- escalate

test('PS1W-ESC-ST-01 an escalation in one write escalates the request and blocks the task on exactly one projected owner question; the owner\'s answer resolves the block, answers the request by owner and reaches the task\'s session once, not the manager', async (t) => {
  const w = await led(t)
  const { id } = await w.ask(T1.own)
  await w.projectTurn(P.own)
  const writes = w.writes().length
  accepted(await w.act(P.own, A.escalate, escalateArgs(T1.own, id)))
  const task = w.task(T1.own)
  assert.deepEqual([w.request(T1.own, id).state, task.status, task.block?.hook?.kind], [W1.state.escalated, TB2A.status.blocked, 'userFeedback'], json(task))
  const first = w.writes().slice(writes).find((doc) => doc.tasks.find((x) => x.id === T1.own).exchanges.some((x) => x.id === id && x.state === W1.state.escalated))
  assert.equal(first.tasks.find((x) => x.id === T1.own).status, TB2A.status.blocked, 'one write carries both')
  const questions = w.questions()
  assert.equal(questions.length, 1, json(questions))
  assert.equal(questions[0].question.question, QUESTION.question)
  assert.deepEqual(questions[0].question.options, QUESTION.options)
  assert.deepEqual(words(await nudges(w, T1.own, 2)), [], 'no follow-up while the owner decides')
  const custom = next('owner says go')
  await w.ownerAnswers([QUESTION.options[0].label], custom)
  const request = w.request(T1.own, id)
  assert.deepEqual([request.state, request.answer?.by], [W1.state.answered, W1.by.owner], json(request))
  assert.deepEqual(w.questions(), [], 'the question is settled')
  const after = w.task(T1.own)
  assert.ok(after.status !== TB2A.status.blocked || after.block.unlockedAt, 'the block is resolved: ' + json(after.block))
  // The resolved block is followed up until the task handles it (B05, unchanged), so only one record per turn is pinned.
  const got = await w.taskTurn(T1.own)
  assert.equal(withWords(got, custom).length, 1, 'the owner\'s answer reaches the task: ' + json(words(got)))
  assert.ok(withWords(got, custom)[0].wake)
  assert.deepEqual(withWords([...await w.projectTurn(P.own), ...await w.projectTurn(P.own)], custom), [], 'not to the manager')
})

test('PS1W-ESC-ST-02 an escalation is accepted while the task\'s worker runs, and a running worker does not lift that block while the question is pending; after the answer it is not blocked', async (t) => {
  const w = await led(t)
  const worker = 'session-fbtest-esc-worker'
  await w.worker(T1.own, worker, 'running')
  const { id } = await w.ask(T1.own)
  accepted(await w.act(P.own, A.escalate, escalateArgs(T1.own, id)))
  const pending = (label) => {
    const task = w.task(T1.own)
    assert.deepEqual([task.status, task.block?.hook?.kind, task.block?.unlockedAt ?? null, w.questions().length], [TB2A.status.blocked, 'userFeedback', null, 1], label + ': ' + json(task))
  }
  pending('escalated')
  for (const state of ['running', 'idle', 'running']) { await w.setWorker(worker, state); pending('worker ' + state) }
  await w.ownerAnswers()
  await w.observe()
  assert.equal(w.task(T1.own).status, TB2A.status.inProgress, 'the running worker moves it again once answered')
})

test('PS1W-ESC-ST-04 the owner\'s answer to an escalated question reaches the task at once although its worker runs, once, and wakes nobody else', async (t) => {
  const w = await led(t)
  await w.worker(T1.own, 'session-fbtest-esc-busy', 'running')
  const { id } = await w.ask(T1.own)
  accepted(await w.act(P.own, A.escalate, escalateArgs(T1.own, id)))
  const custom = next('owner answer beside running work')
  const others = w.io.project.length
  await w.ownerAnswers([QUESTION.options[0].label], custom)
  assert.equal(withWords([...await w.taskTurn(T1.own), ...await w.taskTurn(T1.own)], custom).length, 1)
  assert.deepEqual(w.io.project.slice(others).filter((r) => r.wake).map((r) => r.summary), [])
})

test('PS1W-ESC-DT-01 on a procedure task a request with a stepId blocks only that step; one without is STEP_REQUIRED and writes nothing', async (t) => {
  const w = await led(t)
  const { id, left, right } = await procedureTask(w)
  const whole = await w.ask(id)
  refused(await unchanged(w, 'no step', () => w.act(P.own, A.escalate, escalateArgs(id, whole.id))), C.stepRequired)
  accepted(await w.act(P.own, A.answer, { taskId: id, requestId: whole.id, text: 'fbtest decided by the project' }))
  await w.taskTurn(id)
  const stepped = await w.ask(id, next('step'), { stepId: left })
  accepted(await w.act(P.own, A.escalate, escalateArgs(id, stepped.id)))
  assert.equal(stepOf(w, id, left).block?.hook?.kind, 'userFeedback', json(stepOf(w, id, left)))
  assert.equal(stepOf(w, id, right).block ?? null, null, 'the other step is not blocked')
  assert.equal(w.questions().length, 1)
  const custom = next('owner step answer')
  await w.ownerAnswers([QUESTION.options[1].label], custom)
  assert.deepEqual([w.request(id, stepped.id).state, w.request(id, stepped.id).answer?.by], [W1.state.answered, W1.by.owner])
  assert.equal(withWords(await w.taskTurn(id), custom).length, 1)
})

test('PS1W-ESC-ST-03 the owner\'s answer reaches the task\'s session although another request of the task is still open', async (t) => {
  const w = await led(t)
  const [one, two] = [await w.ask(T1.own), await w.ask(T1.own)]
  accepted(await w.act(P.own, A.escalate, escalateArgs(T1.own, one.id)))
  const custom = next('owner answer beside an open request')
  await w.ownerAnswers([QUESTION.options[0].label], custom)
  assert.deepEqual([w.request(T1.own, one.id).state, w.request(T1.own, two.id).state], [W1.state.answered, W1.state.open])
  assert.equal(withWords(await w.taskTurn(T1.own), custom).length, 1)
})

test('PS1W-ESC-DT-02 a second escalation on a unit with a pending owner question is OWNER_QUESTION_PENDING; an awaiting_review task is STATUS_TRANSITION_NOT_ALLOWED; the request stays open, nothing is written', async (t) => {
  const w = await led(t)
  const [one, two] = [await w.ask(T1.own), await w.ask(T1.own)]
  accepted(await w.act(P.own, A.escalate, escalateArgs(T1.own, one.id)))
  refused(await unchanged(w, 'pending', () => w.act(P.own, A.escalate, escalateArgs(T1.own, two.id))), C.ownerPending)
  const { id } = await w.ask(T1.own2)
  accepted(await w.manage(P.own, W1.update, { id: T1.own2, status: TB2A.status.awaitingReview, review: { whatToReview: 'fbtest what', howToVerify: 'fbtest how' } }), 'precondition: review')
  assert.equal(w.request(T1.own2, id).state, W1.state.open, 'precondition: still open in review')
  refused(await unchanged(w, 'review', () => w.act(P.own, A.escalate, escalateArgs(T1.own2, id))), C.transition)
})

test('PS1W-ESC-EP-01 a bad owner question or reason is invalid-input and writes nothing: missing or blank question, no question record, blank or missing reason, an unknown question field', async (t) => {
  const w = await led(t)
  const { id } = await w.ask(T1.own)
  const rows = [
    ['no ownerQuestion', { ownerQuestion: undefined }], ['a string', { ownerQuestion: 'fbtest?' }], ['no question', { ownerQuestion: {} }],
    ['blank question', { ownerQuestion: { question: '  ' } }], ['unknown field', { ownerQuestion: { ...QUESTION, taskId: T1.own } }],
    ['no reason', { reason: undefined }], ['blank reason', { reason: '  ' }],
  ]
  for (const [label, extra] of rows) {
    const args = Object.fromEntries(Object.entries(escalateArgs(T1.own, id, extra)).filter(([, v]) => v !== undefined))
    refused(await unchanged(w, label, () => w.act(P.own, A.escalate, args)), C.invalid, undefined, label)
  }
  const minimal = accepted(await w.act(P.own, A.escalate, escalateArgs(T1.own, id, { ownerQuestion: { question: 'fbtest free text?' } })), 'question only')
  assert.equal(minimal.ok, true)
})

// ----------------------------------------------------------------------------- regressions (review, 2026-12-22)

test('PS1W-ASK-REG-01 a Default task\'s open request is in main\'s live board context until settled; a Project task\'s is not', async (t) => {
  const w = await led(t)
  const mine = await w.ask(T1.def)
  const theirs = await w.ask(T1.own)
  const live = async () => evaluateContexts(await w.infoOf(P.default)).map((c) => c.text).join('\n')
  const shown = await live()
  assert.ok(shown.includes(mine.id) && shown.includes(mine.question), shown)
  assert.ok(!shown.includes(theirs.id) && !shown.includes(theirs.question), shown)
  accepted(await w.act(P.default, A.answer, { taskId: T1.def, requestId: mine.id, text: 'fbtest ok' }))
  assert.ok(!(await live()).includes(mine.question), 'gone once answered')
})

test('PS1W-ASK-REG-02 a request filed right after a move commits, before the board\'s move observers run, reaches the new manager exactly once and never the old one', async (t) => {
  const w = await led(t)
  const { global } = w.domain
  const { set } = global
  const question = next('question in the move gap')
  let asked
  global.set = async (doc) => {
    await set(doc)
    if (!asked && doc.tasks.find((x) => x.id === T1.own).project_id === P.sib) asked = w.own(T1.own, W1.ask, { taskId: T1.own, question })
  }
  accepted(await w.manage(P.own, W1.update, { id: T1.own, project_id: P.sib }), 'move')
  assert.ok(asked, 'precondition: asked in the gap')
  accepted(await asked, 'ask')
  assert.equal(withWords(await w.projectTurn(P.sib), question).length, 1, 'the new manager')
  assert.deepEqual(withWords(await w.projectTurn(P.own), question), [], 'not the old one')
})

for (const queued of [true, false]) {
  test('PS1W-FAIL-REG-01 a failed-session notice still pending when the task moves (' + (queued ? 'queued on the old manager\'s lane, not yet read' : 'refused by core\'s queue, published after a restart') + ') reaches the new manager once, not the old one', async (t) => {
    let w = await led(t)
    if (!queued) w.core.instance.boardQueue.enqueueForProject = async () => { throw Object.assign(new Error('fbtest queue busy'), { code: 'fbtest-busy' }) }
    await w.taskTurn(T1.own, W1.outcome.interrupted)
    assert.equal(w.managerLane(P.own, T1.own).length > 0, queued, 'precondition: where the notice waits')
    accepted(await w.manage(P.own, W1.update, { id: T1.own, project_id: P.sib }), 'move')
    if (!queued) w = await world(t, { doc: w.doc() })
    const failures = async (manager) => [...await w.projectTurn(manager), ...await w.projectTurn(manager)].filter((r) => r.wake && r.text.includes(T1.own) && /abnormal/i.test(r.text)).length
    assert.deepEqual([await failures(P.sib), await failures(P.own)], [1, 0])
  })
}

test('PS1W-FAIL-REG-02 a failure the old manager has read, or a completed turn of the task\'s session has ended, does not follow the task to its new manager', async (t) => {
  const w = await led(t)
  for (const [id, settle] of [[T1.own, () => w.projectTurn(P.own)], [T1.own2, () => w.taskTurn(T1.own2)]]) {
    await w.taskTurn(id, W1.outcome.interrupted)
    await settle()
    accepted(await w.manage(P.own, W1.update, { id, project_id: P.sib }), 'move')
    const got = [...await w.projectTurn(P.sib), ...await w.projectTurn(P.sib)]
    assert.deepEqual(got.filter((r) => r.wake && r.text.includes(id) && /abnormal/i.test(r.text)), [], id)
  }
})

test('PS1W-ESC-REG-01 an escalated block the manager replaces by hand withdraws its request and its owner question; the request is settled', async (t) => {
  const w = await led(t)
  const { id } = await w.ask(T1.own)
  accepted(await w.act(P.own, A.escalate, escalateArgs(T1.own, id)))
  const block = { reason: 'fbtest wait instead', hook: { kind: 'time', at: new Date(Date.now() + 3_600_000).toISOString() } }
  accepted(await w.manage(P.own, W1.update, { id: T1.own, status: TB2A.status.blocked, block }), 'replace the block')
  assert.deepEqual([w.request(T1.own, id).state, w.questions().length, w.task(T1.own).block.hook.kind], [W1.state.withdrawn, 0, 'time'])
  refused(await w.act(P.own, A.answer, { taskId: T1.own, requestId: id, text: 'fbtest late' }), C.settled)
})
