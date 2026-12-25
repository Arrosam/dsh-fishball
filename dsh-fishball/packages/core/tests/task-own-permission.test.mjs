/**
 * A task Session's OWN permission request goes to its managing Session first, and only what that one does not decide goes up to the
 * owner as an approval card. Black box over a booted core with real turns (./task-own-permission/): the scripted model calls DSH's real
 * `bash` or `write` tool with `sandbox_permissions`, so the request is the one DSH itself raises. Written from the requirement
 * (P1–P10) alone.
 *
 * Techniques: use cases TP-UC (asked → escalated → allowed → run), decision tables TP-DT (who manages the task x what it does; who may
 * answer x with what; two requests x their answers; where a secret stands), state transitions TP-ST (waiting at the manager, waiting at the
 * owner, and what ends each: refuse, reject, turn end, Stop, crash), equivalence partitions TP-EP (which Sessions have the tool; the
 * managers that cannot be woken).
 */
import assert from 'node:assert/strict'
import { after, afterEach, before, test } from 'node:test'
import * as K1 from 'fishball-test-helpers/connector-contract/mcp-schema'
import { until } from 'fishball-test-helpers/wait'
import { CARD, OPTIONS, allowed, picked, rejected } from './asks/approval-port.mjs'
import { readCardRecords } from './c06/fixture.mjs'
import { json, nameOf, waitTools } from './project/ps1-worker/fixture.mjs'
import { allow, argsOf, file as fileCard, listed, passes, raise } from './support/approval-cards.mjs'
import { DEFAULT, OWN, WAIT, ownWorld } from './task-own-permission/fixture.mjs'

const { refuse: REFUSE, escalate: ESCALATE } = OWN
const { allowed: ALLOWED, rejected: REJECTED, cancelled: CANCELLED } = OWN.outcome
const TIMED = Object.freeze({ timeout: 120_000 })
const WHY_NOT = 'FBTEST use the shared folder instead of '
const SECRET = 'abcdef0123456789abcdef0123456789abcd'
const MANAGERS = Object.freeze({ 'a Project': () => w.P, main: () => w.main })

let w
before(async () => { w = await ownWorld('own_permission') })
afterEach(() => w.reset())
after(() => w?.stop())

// ================================================================================================= what every case reads
/** A fresh task of `manager` asks for `kind`; answers the request, its wake read by the held manager. */
async function asked(manager, name, kind = 'write', options) {
  const task = await w.task(name, manager)
  await w.hold(manager)
  const [request] = await w.asks(task, w.calls[kind](name, options))
  return { ...request, manager, wake: await w.wake(manager, request) }
}
/** The same, escalated by the manager; answers the request with its card. */
async function escalated(manager, name, kind, options) {
  const request = await asked(manager, name, kind, options)
  taken(await w.answer(manager, { requestId: request.wake.requestId, action: ESCALATE }), 'escalate')
  return { ...request, card: await w.card(request) }
}
const taken = (out, note) => assert.deepEqual([out.threw, out.value], [false, { ok: true }], note + ' is taken: ' + json(out))
/** The answer tool said {ok: false, code, message}. */
function refused(out, note) {
  assert.equal(out.threw, false, note + ': answered, not thrown: ' + json(out))
  assert.deepEqual([out.value?.ok, typeof out.value?.code, typeof out.value?.message], [false, 'string', 'string'], note + ': ' + json(out))
}
/** DSH's request is undecided: the task's turn is open and its call has not run. */
async function waits(request, note) {
  const { outcomes, results } = await w.facts(request)
  assert.deepEqual([await w.turnOpen(request.task), outcomes, results, request.ran()], [true, [], [], 0], note + ': the turn is open, the request undecided, nothing ran')
}
/** DSH's request was decided once, as `outcome`, and its call ran `runs` times. */
async function decided(request, outcome, runs = 0) {
  assert.deepEqual(await w.outcomes(request), [outcome], 'DSH\'s request resolves once, ' + outcome)
  assert.ok(await until(async () => outcome === CANCELLED || (await w.facts(request)).results.length > 0, WAIT.decidedMs, WAIT.pollMs), 'the call answered the model')
  const { results } = await w.facts(request)
  if (outcome === ALLOWED) assert.deepEqual(results.map(({ isError }) => isError), [false], 'the call succeeded: ' + json(results))
  assert.equal(request.ran(), runs, 'the call ran ' + runs + ' times')
}
/** `text` reaches the task Session once: in the refused call's result or as a message, and not again. */
async function readOnce({ task }, text) {
  assert.ok(await until(async () => (await w.read(task, text)).length > 0, WAIT.wakeMs, WAIT.pollMs), 'the task Session is told: ' + text)
  await w.settle()
  const read = await w.read(task, text)
  assert.deepEqual([read.length, read.join('').split(text).length - 1], [1, 1], 'told once: ' + json(read))
}
const noCard = async (request, note) => assert.deepEqual(await w.cards(request), [], note + ': no owner card')
const wakesOf = async (request, manager = request.manager) => (await w.read(manager, request.why)).length
/** The owner's `answer` is not taken. */
async function notTaken(card, answer, round, note) {
  const { status, json: body } = await w.owner(card, answer, round)
  assert.notEqual(body?.ok, true, note + ' is not taken: ' + status + ' ' + json(body))
}

// ================================================================================================= the manager is asked (P1, P2)
for (const [who, managerOf] of Object.entries(MANAGERS)) test('TP-DT-01 a task of ' + who + ' asks → its turn waits, its manager is woken once with the task, the tool, the call, the justification and a request id; no other Session is woken, the owner sees no card (P1)', TIMED, async () => {
  const manager = managerOf()
  const others = w.managers.filter((one) => one !== manager)
  const turns = async () => Promise.all(others.map(async ({ sessionId }) => (await w.h.call('ps1wTurns', { sessionId })).started))
  const before = await turns()
  const request = await asked(manager, 'waits_' + manager.name)
  for (const part of [request.task.taskId, OWN.write, request.file, request.why]) assert.ok(request.wake.text.includes(part), 'the wake names ' + part + ': ' + request.wake.text)
  await w.settle()
  await waits(request, 'at the manager')
  await noCard(request, 'at the manager')
  assert.equal(await wakesOf(request), 1, 'woken once')
  for (const other of others) assert.equal(await wakesOf(request, other), 0, other.name + ' hears nothing')
  assert.deepEqual(await turns(), before, 'no turn of another manager')
})
test('TP-EP-01 the answer tool is offered to main and Project Sessions with the actions refuse and ask_owner only, and not to a task Session (P2)', TIMED, async () => {
  const task = await w.task('tools', w.P)
  const have = async ({ sessionId }) => (await w.h.call('w03ToolNames', { sessionId })).includes(OWN.tool)
  assert.deepEqual([await have(w.main), await have(w.P), await have(w.Q), await have(task)], [true, true, true, false])
  for (const manager of [w.main, w.P]) {
    const { [OWN.tool]: tool } = await w.h.call('resolved', { sessionId: manager.sessionId, toolNames: [OWN.tool] })
    assert.deepEqual([tool.parameters.properties.action.enum?.toSorted(), Object.keys(tool.parameters.properties).toSorted()], [[ESCALATE, REFUSE], ['action', 'reason', 'requestId']], json(tool.parameters))
  }
})
test('TP-DT-02 who answers × what: another Project, main, the task itself, an unknown id, an allow, a refuse without a reason → not taken and nothing changes; the manager\'s refuse is; an answer after it is not (P2)', TIMED, async () => {
  const request = await asked(w.P, 'answers')
  const { requestId } = request.wake
  const refusal = { requestId, action: REFUSE, reason: WHY_NOT + 'answers' }
  for (const [note, session, args] of [
    ['another Project refuses', w.Q, refusal], ['another Project escalates', w.Q, { requestId, action: ESCALATE }], ['main refuses', w.main, refusal], ['main escalates', w.main, { requestId, action: ESCALATE }],
    ['an unknown id', w.P, { ...refusal, requestId: OWN.unknownId }],
  ]) refused(await w.answer(session, args), note)
  for (const [note, session, args] of [
    ['allow', w.P, { ...refusal, action: 'allow' }], ['allow-once', w.P, { ...refusal, action: ALLOWED }],
    ['refuse without a reason', w.P, { requestId, action: REFUSE }], ['refuse with an empty reason', w.P, { ...refusal, reason: '' }], ['refuse with a blank reason', w.P, { ...refusal, reason: '  ' }],
    ['the task itself', request.task, refusal],
  ]) {
    const out = await w.answerNative(session, args)
    assert.ok(out.isError || out.value?.ok === false, note + ' is not taken: ' + json(out))
  }
  await waits(request, 'after answers that do not count')
  await noCard(request, 'after answers that do not count')
  taken(await w.answer(w.P, refusal), 'the manager\'s refuse')
  await decided(request, REJECTED)
  for (const args of [refusal, { requestId, action: ESCALATE }]) refused(await w.answer(w.P, args), 'already decided, ' + args.action)
  await noCard(request, 'already decided')
})

// ================================================================================================= refuse (P3)
for (const [who, managerOf] of Object.entries(MANAGERS)) test('TP-ST-01 waiting → the model of ' + who + ' refuses → rejected, the call does not run, the task Session is told the reason once, the owner never sees a card (P3)', TIMED, async () => {
  const manager = managerOf()
  const request = await asked(manager, 'refused_' + manager.name)
  const reason = WHY_NOT + manager.name
  await w.goOn(manager, { calls: [{ tool: OWN.tool, args: { requestId: request.wake.requestId, action: REFUSE, reason } }] })
  await decided(request, REJECTED)
  await readOnce(request, reason)
  await noCard(request, 'refused')
  assert.equal(await wakesOf(request), 1, 'the manager is not woken again')
})

// ================================================================================================= escalate, and the owner's answer (P4, P5)
for (const [who, managerOf] of Object.entries(MANAGERS)) test('TP-ST-02 waiting → ' + who + ' escalates → one owner card with the approval facts, and the request still waits; a second escalate is not taken (P4)', TIMED, async () => {
  const manager = managerOf()
  const request = await escalated(manager, 'card_' + manager.name)
  const { card } = request
  const { approval } = card
  assert.deepEqual([card.projectId, approval?.toolName, approval?.assessment?.risk, approval?.assessment?.labels?.includes('full-access')], [manager.projectId, OWN.write, K1.RISK.high, true], json(card))
  assert.ok(approval.reason.includes(request.why), 'the reason: ' + approval.reason)
  for (const name of ['file_path', 'content']) {
    const field = approval.assessment.fields.find((one) => one.name === name)
    assert.equal(field?.parts.map(({ text }) => text).join(''), request.args[name], 'the argument ' + name + ': ' + json(approval.assessment.fields))
  }
  assert.equal(Object.hasOwn(approval.assessment, 'blocked'), false, 'nothing blocks an allow')
  assert.deepEqual(card.questions.map(({ options }) => options.map(({ label }) => label)), [OPTIONS.map(({ label }) => label)])
  refused(await w.answer(manager, { requestId: request.wake.requestId, action: ESCALATE }), 'a second escalate')
  await w.goOn(manager)
  await w.settle()
  assert.equal((await w.cards(request)).length, 1, 'one card after the manager\'s turn too')
  await waits(request, 'at the owner')
})
for (const [kind, managerOf] of [['shell', MANAGERS['a Project']], ['write', MANAGERS.main]]) test('TP-UC-01 the real ' + kind + ' tool: asked → the manager\'s model escalates → an unclicked "Allow once" is not taken, a clicked one is → the call runs once in the same turn, the card is gone; the same call again asks its manager anew (P5)', TIMED, async () => {
  const manager = managerOf()
  const task = await w.task('allowed_' + kind, manager)
  await w.hold(manager)
  const call = w.calls[kind]('allowed_' + kind)
  const [request] = await w.asks(task, call, w.again(call))
  const { requestId } = await w.wake(manager, request)
  await w.goOn(manager, { calls: [{ tool: OWN.tool, args: { requestId, action: ESCALATE } }] })
  const card = await w.card(request)
  await notTaken(card, picked([CARD.allow]), undefined, 'an allow without the click')
  await waits(request, 'after the unclicked allow')
  // The owner's allow is one request's: the model's next step, the same call, has to wait again.
  await w.hold(task)
  await w.hold(manager)
  const { json: sent } = await w.owner(card, allowed())
  assert.equal(sent?.ok, true, 'the allow is taken: ' + json(sent))
  await decided(request, ALLOWED, 1)
  assert.equal(await w.turnOpen(task), true, 'the task\'s turn is still open')
  await w.gone(request)
  await w.goOn(task, {})
  await w.asked(task, 2)
  const second = { ...request, id: w.again(call).id }
  assert.ok(await until(async () => await wakesOf(second, manager) === 2, WAIT.wakeMs, WAIT.pollMs), 'the manager is woken for the second request')
  const ids = new Set((await w.read(manager, request.why)).flatMap((text) => text.match(OWN.requestId)))
  assert.equal(ids.size, 2, 'a request id of its own: ' + json([...ids]))
  await w.settle()
  assert.deepEqual([(await w.facts(second)).outcomes, request.ran()], [[], 1], 'the first allow does not carry over')
  taken(await w.answer(manager, { requestId: [...ids].find((id) => id !== requestId), action: REFUSE, reason: WHY_NOT + kind }), 'the second request\'s refuse')
  assert.deepEqual([await w.outcomes(second), request.ran()], [[REJECTED], 1], 'the second one is decided by itself')
})
test('TP-ST-03 at the owner → "Reject" with a text → rejected, the call does not run, the task Session is told the text once, the card is gone (P5)', TIMED, async () => {
  const request = await escalated(w.P, 'rejected')
  const text = WHY_NOT + 'the owner'
  const { json: sent } = await w.owner(request.card, rejected(text))
  assert.equal(sent?.ok, true, 'the reject is taken: ' + json(sent))
  await decided(request, REJECTED)
  await w.gone(request)
  await readOnce(request, text)
})

// ================================================================================================= nobody decides (P6)
for (const [note, managerOf, end] of [
  ['the turn of a Project ends', MANAGERS['a Project'], (manager) => w.goOn(manager)], ['the turn of main ends', MANAGERS.main, (manager) => w.goOn(manager)],
  ['the user stops the turn of a Project', MANAGERS['a Project'], ({ sessionId }) => w.h.call('stopTurn', { sessionId })],
]) test('TP-ST-04 waiting, the wake read → ' + note + ' without a decision → the request goes up to the owner by itself, once; the owner\'s allow runs it (P6)', TIMED, async () => {
  const manager = managerOf()
  const request = await asked(manager, 'undecided_' + note.replaceAll(' ', '_'))
  await noCard(request, 'while the manager\'s turn runs')
  await end(manager)
  const card = await w.card(request)
  assert.deepEqual([card.projectId, card.approval?.toolName, card.approval?.assessment?.risk], [manager.projectId, OWN.write, K1.RISK.high])
  await w.settle()
  assert.equal((await w.cards(request)).length, 1, 'one card')
  await waits(request, 'at the owner')
  refused(await w.answer(manager, { requestId: request.wake.requestId, action: REFUSE, reason: WHY_NOT + 'late' }), 'the manager\'s answer after it went up')
  assert.equal((await w.owner(card, allowed())).json?.ok, true, 'the allow is taken')
  await decided(request, ALLOWED, 1)
})
test('TP-ST-05 the manager is in a turn that has not read the wake → that turn\'s end does not send the request up; the turn that reads it decides (P6)', TIMED, async () => {
  const task = await w.task('busy', w.P)
  await w.hold(w.P)
  await w.h.call('startTurn', { sessionId: w.P.sessionId })
  assert.ok(await until(() => w.held(w.P), WAIT.wakeMs, WAIT.pollMs), 'harness: the manager is busy')
  const [request] = await w.asks(task, w.calls.write('busy'))
  await w.settle()
  await waits(request, 'the manager is busy')
  // The next turn, the wake's, is held; were the wake admitted in this one, w.wake finds it here.
  if (await wakesOf(request, w.P) === 0) await w.goOn(w.P, { holdNext: true })
  const { requestId } = await w.wake(w.P, request)
  await w.settle()
  await noCard(request, 'the wake is being read')
  assert.equal(await wakesOf(request, w.P), 1, 'woken once')
  taken(await w.answer(w.P, { requestId, action: REFUSE, reason: WHY_NOT + 'busy' }), 'refuse')
  await decided(request, REJECTED)
})
for (const how of ['never', 'failed']) test('TP-EP-02 the managing Project\'s Session cannot be woken (' + how + ' started) → the request goes up to the owner at once, once, in its deck or main\'s (P6)', TIMED, async () => {
  const projectId = 'proj_own_permission_' + how
  await w.h.call('ps1wUnstarted', { projectId, how })
  const [request] = await w.asks(await w.task('unwoken_' + how, { projectId }), w.calls.write('unwoken_' + how))
  const card = await w.card(request)
  // A Project without a Session has no deck of its own: main's shows the card.
  assert.equal(card.projectId, how === 'never' ? DEFAULT : projectId)
  await waits(request, 'at the owner')
  assert.equal((await w.owner(card, rejected(WHY_NOT + how))).json?.ok, true, 'the reject is taken')
  await decided(request, REJECTED)
})

// ================================================================================================= the task's turn is stopped (P7)
test('TP-ST-06 waiting at the manager → the user stops the task\'s turn → cancelled; the manager\'s late refuse and escalate are not taken, no card comes, nothing runs (P7)', TIMED, async () => {
  const request = await asked(w.P, 'stopped_at_manager')
  await w.h.call('stopTurn', { sessionId: request.task.sessionId })
  await decided(request, CANCELLED)
  const reason = WHY_NOT + 'a stopped task'
  for (const action of [REFUSE, ESCALATE]) refused(await w.answer(w.P, { requestId: request.wake.requestId, action, reason }), 'a late ' + action)
  await w.goOn(w.P)
  await w.settle()
  await noCard(request, 'stopped, the manager\'s turn over')
  await decided(request, CANCELLED)
  assert.deepEqual(await w.read(request.task, reason), [], 'the late reason reaches nobody')
})
test('TP-ST-07 waiting at the owner → the user stops the task\'s turn → cancelled and the card is gone; the owner\'s late allow is not taken, nothing runs (P7)', TIMED, async () => {
  const request = await escalated(w.P, 'stopped_at_owner')
  const round = await w.roundOf(request.card)
  await w.h.call('stopTurn', { sessionId: request.task.sessionId })
  await decided(request, CANCELLED)
  await w.gone(request)
  await notTaken(request.card, allowed(), round, 'a late allow')
  await w.settle()
  await decided(request, CANCELLED)
  await noCard(request, 'stopped')
})

// ================================================================================================= two requests at once (P8)
test('TP-DT-03 three tasks of one Project ask at once: A refused, B allowed, C still waiting → each answer reaches its own request only (P8)', TIMED, async () => {
  const names = ['one', 'two', 'three']
  const tasks = []
  for (const name of names) tasks.push(await w.task('many_' + name, w.P))
  await w.hold(w.P)
  const raise = (i) => w.asks(tasks[i], w.calls.write('many_' + names[i])).then(([request]) => request)
  const A = await raise(0)
  // B and C come while the turn that read A is held, so the next one reads both.
  await w.wake(w.P, A)
  const [B, C] = await Promise.all([raise(1), raise(2)])
  const ids = []
  const answer = async (request, action, reason) => {
    const { requestId } = await w.wake(w.P, request)
    ids.push(requestId)
    taken(await w.answer(w.P, { requestId, action, reason }), action)
  }
  await answer(A, REFUSE, WHY_NOT + 'A')
  await decided(A, REJECTED)
  for (const other of [B, C]) await waits(other, 'A is refused')
  await answer(B, ESCALATE)
  await answer(C, ESCALATE)
  assert.equal(new Set(ids).size, names.length, 'an id each: ' + json(ids))
  const cards = [await w.card(B), await w.card(C)]
  assert.notEqual(cards[0].cardId, cards[1].cardId)
  assert.equal((await w.owner(cards[0], allowed())).json?.ok, true, 'B\'s allow is taken')
  await decided(B, ALLOWED, 1)
  await w.gone(B)
  await w.settle()
  await waits(C, 'B is allowed')
  assert.equal((await w.owner(await w.card(C), rejected(WHY_NOT + 'C'))).json?.ok, true, 'C\'s reject is taken')
  await decided(C, REJECTED)
  for (const [request, others] of [[A, ['C']], [B, ['A', 'C']], [C, ['A']]]) for (const other of others) assert.deepEqual(await w.read(request.task, WHY_NOT + other), [], 'another task\'s reason')
})

// ================================================================================================= secrets (P9)
/** The secret is in nothing core gave the manager, the owner or its files of the wake and the card. */
async function keepsSecret(request) {
  assert.deepEqual(await w.read(w.P, SECRET), [], 'the manager reads the secret')
  assert.equal(json(await w.h.call('w03Watched')).includes(SECRET), false, 'the stored wake holds the secret')
  assert.equal(json(await w.cards(request)).includes(SECRET), false, 'the owner\'s frame holds the secret')
  const records = await readCardRecords(w.h.home, request.card.cardId)
  // Listed live, it may not be stored before its answer.
  assert.equal(json(records).includes(SECRET), false, 'the stored card holds the secret')
}
test('TP-DT-04 a secret in the command → not in the wake, the frame or the stored card; the card says hidden, an allow of it is not taken and nothing runs, a reject is (P9)', TIMED, async () => {
  const request = await escalated(w.P, 'secret_command', 'shell', { command: 'export API_TOKEN=' + SECRET + ' && ' })
  await keepsSecret(request)
  assert.equal(request.card.approval.assessment.blocked, 'hidden', json(request.card.approval))
  await notTaken(request.card, allowed(), undefined, 'an allow of what is hidden')
  await w.settle()
  await waits(request, 'after the allow')
  assert.equal((await w.owner(await w.card(request), rejected(WHY_NOT + 'a token'))).json?.ok, true, 'the reject is taken')
  await decided(request, REJECTED)
  await keepsSecret(request)
})
test('TP-DT-05 a secret in the justification → not in the wake, the frame or the stored card (P9)', TIMED, async () => {
  const words = 'FBTEST the upload has to sign in'
  const task = await w.task('secret_justification', w.P)
  await w.hold(w.P)
  const [raised] = await w.asks(task, w.calls.shell('secret_justification', { why: words + ' with API_TOKEN=' + SECRET }))
  const request = { ...raised, why: words }
  const { requestId } = await w.wake(w.P, request)
  taken(await w.answer(w.P, { requestId, action: ESCALATE }), 'escalate')
  await keepsSecret({ ...request, card: await w.card(request) })
})

// ================================================================================================= the existing path (P10)
test('TP-DT-06 a work session\'s request in the task\'s connector still goes to the task Session alone, whose own card and allow pass it on once (P10)', TIMED, async () => {
  await w.connect()
  const task = await w.task('worker', w.P)
  await waitTools(w.h, task.sessionId, [nameOf(w.x, K1.TOOL.approvalAnswer)], 'its answer tool')
  const { sessionId } = await w.worker(task.taskId)
  const request = await raise(w, sessionId, w.on.task(task.sessionId))
  const cardId = await fileCard(w, task, request)
  assert.equal((await listed(w, cardId)).sessionId, task.sessionId, 'the task\'s own card')
  const proof = await allow(w, task, cardId)
  await passes(w, task, request, { ...argsOf(request, K1.APPROVAL_DECISION.allow), userApproval: proof }, argsOf(request, K1.APPROVAL_DECISION.allow, K1.RISK.high), 'the approved request')
  for (const manager of w.managers) assert.deepEqual(await w.read(manager, request.requestId), [], manager.name + ' is not asked')
})

// ================================================================================================= after a crash (P7); last: it restarts core
test('TP-ST-08 one request at the owner, one read by its manager, one whose wake waits → the host is killed and starts again → no card of any is left, no manager is woken for one, the old id is not taken, nothing ran (P7)', TIMED, async () => {
  const atOwner = await escalated(w.main, 'crash_owner')
  const atManager = await asked(w.P, 'crash_manager')
  const [queued] = await w.asks(await w.task('crash_queued', w.P), w.calls.write('crash_queued'))
  const requests = [atOwner, atManager, { ...queued, manager: w.P }]
  await w.settle()
  const wakes = () => Promise.all(requests.map((request) => wakesOf(request)))
  const before = await wakes()
  await w.crash()
  assert.deepEqual(await wakes(), before, 'wakes for the owner\'s, the read and the waiting request')
  for (const request of requests) await noCard(request, 'after the restart')
  for (const { manager, wake } of [atOwner, atManager]) refused(await w.answer(manager, { requestId: wake.requestId, action: REFUSE, reason: WHY_NOT + 'a restart' }), 'an old id')
  assert.deepEqual(requests.map((request) => request.ran()), [0, 0, 0], 'nothing ran')
})
