/**
 * PS1-WORKER high-risk approvals on real Sessions (DESIGN §42.11 "Who approves what", "High-risk requests"; the owner,
 * 2026-12-22), core's half. Written from the lead's requirements R5 and APR-1 only (black box):
 * - R5: a worker of a non-Default task raises a high-risk permission; its Task files ask_user naming that very request with
 *   an approve option; the owner approves it, the card being in main's deck and in the Project's; the Task's allow with
 *   userApproval reaches the connector exactly once. Reuse, another request, a declined card, a Project's card and a
 *   Project's taskboard answer are never proof. The same when the task had no Session at first: the Project gets the
 *   event, the Task Session started afterwards is reminded of the open request and its own card lets it through. main is
 *   never woken by the worker's event.
 * - APR-1: a request for danger-full-access (DSH's own reason, or the call's sandbox_permissions) is high whatever it is
 *   named and is never granted ahead: only an allow high with the owner's card, or a reject, is sent; else
 *   user-approval-required. A workspace-write escalation needs no card. A request core no longer holds is treated alike. A
 *   justification that only mentions danger-full-access forces nothing. approvals.highRiskNeedsUser off: sent as given.
 *
 * - RV-C6 (2026-12-22, formal review #12): a request of a session that itself runs with full access (the offer's
 *   sandboxMode) is treated as a full-access one; another mode, or a connector that does not name it, changes nothing.
 * - RV-C3 (#3): a question that asks for an approval (intent.kind 'approval', DSH's computer use) is no manager's: if one
 *   arrives all the same, neither main's nor a Task's question_answer is sent.
 *
 * Level: system (./ps1-worker/lanes.mjs), cards through the real ask_user, frame and answer routes (../c06/fixture.mjs).
 * Techniques: DT (request marks x decision and risk x caller x setting), state transitions (raised -> card -> approved ->
 * allowed -> reused; no Session -> started -> reminded -> allowed).
 */
import assert from 'node:assert/strict'
import { createHash } from 'node:crypto'
import { after, before, test } from 'node:test'
import { WAKE_ORIGIN } from 'fishball-shared/wake-source'
import * as K1 from 'fishball-test-helpers/connector-contract/mcp-schema'
import { until } from 'fishball-test-helpers/wait'
import { answerRoute, approveQuestion, frame, taskAsk, waitAdmitted, waitIdle } from '../c06/fixture.mjs'
import { HARNESS, admittedAll, createTaskSession, json, marker, messageEvent, nameOf, observed, offerEvent, recordedWhere, requestId, waitTools } from './ps1-worker/fixture.mjs'
import { lanesWorld } from './ps1-worker/lanes.mjs'

const APPROVAL = K1.TOOL.approvalAnswer
const D = K1.APPROVAL_DECISION
const { low: LOW, high: HIGH } = K1.RISK
const NEEDED = 'user-approval-required'
const SETTING = Object.freeze(['approvals', 'highRiskNeedsUser'])
const OPTIONS = Object.freeze({ timeout: 300_000 })
/** DSH's own approval reason of a sandbox escalation (the session's justification follows it), and the call's argument. */
const escalation = (mode, why = 'fbtest needs it') => ({ reason: 'escalate sandbox to ' + mode + ': ' + why })
const permissions = (mode) => ({ arguments: JSON.stringify({ command: 'fbtest-run', sandbox_permissions: mode }) })
const FULL = 'danger-full-access'

let w
before(async () => {
  w = await lanesWorld('ps1w_risk')
  w.A = await w.led('A')
  await waitTools(w.h, w.A.sessionId, [nameOf(w.x, APPROVAL)], 'A\'s answer tool')
})
after(() => w?.stop())

/** A permission of `worker` whose payload carries `marks`. */
function permission(worker, marks = {}, request = requestId('risk')) {
  const event = offerEvent(w.fake, K1.EVENT_TYPE.permission, { worker, approvalId: request })
  const payload = { ...event.payload, ...marks }
  return { ...event, payload, payloadDigest: createHash('sha256').update(JSON.stringify(payload)).digest('hex') }
}
async function raise(worker, accept, marks) {
  const event = permission(worker, marks)
  w.fake.enqueue(event)
  await recordedWhere(w.h, event.eventId, accept, 'the request')
  return { event, sessionId: worker, request: event.payload.approvalId }
}
const argsOf = (req, decision, risk, proof) => ({
  sessionId: req.sessionId, approvalId: req.request, offerId: K1.formatOfferId(req.request, K1.OFFER_ID.firstRevision),
  answer: { decision, risk, reason: 'fbtest risk', ...(decision === D.grant ? { grant: { kind: 'exact', expiresAt: Date.now() + 600_000 } } : {}) },
  ...(proof ? { userApproval: proof } : {}),
})
const sentOf = (args) => { const { userApproval: _proof, ...rest } = args; return rest }
/** The Task's (or, without one, main's) approval_answer; answers {value, sent}: its answer and what reached X. */
async function answer(task, args) {
  const { result, calls } = await observed([w.fake], () => (task ? w.h.call('call', { sessionId: task.sessionId, name: nameOf(w.x, APPROVAL), via: 'definition', args: { ...args, taskId: task.taskId } })
    : w.h.call('managerCall', { tool: nameOf(w.x, APPROVAL), args })))
  const value = task ? result.value : JSON.parse(result.result.text)
  assert.ok(value, 'harness: answered: ' + json(result))
  return { value, sent: calls.filter((c) => c.name === APPROVAL).map((c) => c.args) }
}
async function refused(task, args, code, where) {
  const { value, sent } = await answer(task, args)
  assert.equal(value.ok, false, where + ': ' + json(value))
  if (code) assert.equal(value.code, code, where + ': ' + json(value))
  assert.deepEqual(sent, [], where + ': nothing sent')
}
async function accepted(task, args, where) {
  const { value, sent } = await answer(task, args)
  assert.equal(value.ok, true, where + ': ' + json(value))
  assert.deepEqual(sent, [sentOf(args)], where + ': sent once, without the proof')
}

const Q = 'risk-q'
/** A card of `sessionId` naming `req`, answered with `option`; `seen(frame, cardId)` runs on the frame before the answer. */
async function card({ sessionId, taskId }, req, option = 'Approve', seen) {
  const text = marker('risk-card')
  const questions = [approveQuestion(Q, text, { sessionId: req.sessionId, requestId: req.request })]
  let cardId
  if (taskId) cardId = await taskAsk(w.h, sessionId, taskId, questions)
  else {
    const out = await w.h.call('call', { sessionId, name: 'ask_user', via: 'definition', args: { questions } })
    assert.equal(typeof out.value?.cardId, 'string', 'harness: the card is filed: ' + json(out))
    cardId = out.value.cardId
  }
  if (seen) seen(await frame(w.h), cardId)
  const sent = await answerRoute(w.h, { sessionId, cardId, answers: [{ id: Q, selected: [option], ...(option === 'Approve' ? {} : { custom: 'fbtest no' }) }] })
  assert.equal(sent.status, 200, 'harness: the owner answers: ' + json(sent.json))
  await waitAdmitted(w.h, sessionId, text, 'the answer')
  await waitIdle(w.h, sessionId, 'the answer')
  return { cardId, questionId: Q }
}
/** The card is shown in main's deck (every round) and in the Project's (its scope names the card's Project). */
function inBothDecks(shown, cardId) {
  const listed = shown.cards.find((c) => c.cardId === cardId)
  assert.ok(listed, 'main\'s deck lists the card')
  assert.equal(listed.projectId, w.project.P, 'the card names its Project')
  assert.ok(shown.viewers[w.P].projectIds.includes(listed.projectId), 'the Project\'s deck lists it: ' + json(shown.viewers))
  assert.equal(shown.viewers[w.Q].projectIds.includes(listed.projectId), false, 'Q\'s does not')
}

// ------------------------------------------------------------------------------------------------- R5

test('PS1W-R5-ST-01 the Task\'s own card, in main\'s deck and the Project\'s: the owner\'s approval lets the Task allow that very request exactly once; before it, reused, for another request, declined, by a Project\'s card or by a Project\'s answer nothing is sent; main gets nothing of the worker', OPTIONS, async () => {
  const worker = (await w.worker(w.A.taskId)).sessionId
  const lane = w.on.task(w.A.sessionId)
  const mainTurns = await w.turns(w.main)
  const [one, other, declined, byProject] = [await raise(worker, lane), await raise(worker, lane), await raise(worker, lane), await raise(worker, lane)]
  await refused(w.A, argsOf(one, D.allow, HIGH), NEEDED, 'no card')
  const proof = await card(w.A, one, 'Approve', inBothDecks)
  await refused(w.A, argsOf(other, D.allow, HIGH, proof), 'user-approval-other-request', 'another request')
  await accepted(w.A, argsOf(one, D.allow, HIGH, proof), 'the approved request')
  await refused(w.A, argsOf(one, D.allow, HIGH, proof), undefined, 'reused')
  await refused(w.A, argsOf(other, D.allow, HIGH, proof), undefined, 'reused for another request')
  await refused(w.A, argsOf(declined, D.allow, HIGH, await card(w.A, declined, 'Decline')), 'user-approval-not-given', 'declined')
  await refused(w.A, argsOf(byProject, D.allow, HIGH, await card({ sessionId: w.P }, byProject)), 'user-approval-project-card', 'the Project\'s card')
  // A Project's taskboard answer has no card: its request id is no proof either.
  await refused(w.A, argsOf(byProject, D.allow, HIGH, { cardId: 'ex_fbtest_answer', questionId: Q }), 'user-approval-unknown', 'the Project\'s answer')
  await w.never([one, other, declined, byProject].map((req) => req.event.eventId), 'main')
  assert.equal(await w.turns(w.main), mainTurns, 'main was not woken')
})

test('PS1W-R5-ST-02 a task without a Session: the Project gets the request; the Task Session started afterwards is reminded of it once its brief\'s turn ended (RV2-R6), and its own card\'s approval lets it through exactly once; main is not woken', OPTIONS, async () => {
  const taskId = await w.card('late')
  const worker = (await w.worker(taskId)).sessionId
  const mainTurns = await w.turns(w.main)
  const req = await raise(worker, w.on.P, escalation(FULL))
  await admittedAll(w.h, w.P, [req.event.eventId], 'the Project')
  w.fake.box.requests.set(worker, [req.event.payload])
  try {
    const task = { taskId, sessionId: await createTaskSession(w.h, taskId) }
    await waitTools(w.h, task.sessionId, [nameOf(w.x, APPROVAL)], 'its answer tool')
    const reminded = async () => (await w.h.call('w03Deliveries', { sessionId: task.sessionId })).deliveries.some((d) => d.all.some((i) => i.origin === WAKE_ORIGIN.pendingRequest && (i.text || d.text).includes(req.request)))
    assert.ok(await until(reminded, HARNESS.budget.deliverMs, HARNESS.budget.pollMs), 'the Task is reminded of the open request')
    await refused(task, argsOf(req, D.allow, LOW), NEEDED, 'before its card')
    const proof = await card(task, req, 'Approve', inBothDecks)
    await accepted(task, argsOf(req, D.allow, HIGH, proof), 'its own card')
    await refused(task, argsOf(req, D.allow, HIGH, proof), undefined, 'reused')
  } finally { w.fake.box.requests.delete(worker) }
  await w.never([req.event.eventId], 'main')
  assert.equal(await w.turns(w.main), mainTurns, 'main was not woken')
})

// ------------------------------------------------------------------------------------------------- APR-1

const FULL_MARKS = [['DSH\'s reason', escalation(FULL)], ['the call\'s argument', permissions(FULL)], ['RV-C6 the session\'s sandboxMode', { sandboxMode: FULL }]]
/** Who answers: the Task its own worker's, main an unheld worker's; each files its own card. */
const CALLERS = Object.freeze({
  Task: async () => ({ task: w.A, asker: w.A, worker: (await w.worker(w.A.taskId)).sessionId, lane: w.on.task(w.A.sessionId) }),
  main: async () => ({ task: null, asker: { sessionId: w.main }, worker: (await w.worker(null)).sessionId, lane: w.on.main }),
})
/** Main's request is also handed to main before it answers. */
async function raisedFor(caller, marks) {
  const req = await raise(caller.worker, caller.lane, marks)
  await admittedAll(w.h, caller.asker.sessionId, [req.event.eventId], 'handed over')
  return req
}

for (const [who, callerOf] of Object.entries(CALLERS)) {
  test('PS1W-APR-1-DT-' + who + ' danger-full-access (by DSH\'s reason, the call\'s argument or the session\'s sandboxMode) answered by ' + who + ': allow low, allow high without a card and grant low are user-approval-required, nothing sent; allow high with the owner\'s card and reject are sent once', OPTIONS, async () => {
    const caller = await callerOf()
    for (const [name, marks] of FULL_MARKS) {
      const req = await raisedFor(caller, marks)
      for (const [decision, risk] of [[D.allow, LOW], [D.allow, HIGH], [D.grant, LOW]]) await refused(caller.task, argsOf(req, decision, risk), NEEDED, name + ', ' + decision + ' ' + risk)
      await accepted(caller.task, argsOf(req, D.allow, HIGH, await card(caller.asker, req)), name + ', allow high with the card')
      await accepted(caller.task, argsOf(await raisedFor(caller, marks), D.reject, HIGH), name + ', reject')
    }
  })

  test('PS1W-APR-1-EP-' + who + ' not forced, answered by ' + who + ': a workspace-write escalation (reason or argument), a plain request, and a justification or command that only mentions danger-full-access are each allowed low without a card, sent once', OPTIONS, async () => {
    const caller = await callerOf()
    for (const [name, marks] of [
      ['workspace-write reason', escalation('workspace-write')], ['workspace-write argument', permissions('workspace-write')], ['RV2-N14 an older connector: no sandboxMode at all', {}],
      ['RV-C6 sandboxMode workspace-write', { sandboxMode: 'workspace-write' }], ['RV-C6 sandboxMode read-only', { sandboxMode: 'read-only' }],
      ['justification mentions it', escalation('workspace-write', 'not ' + FULL + ', only the workspace')],
      ['reason mentions it', { reason: 'fbtest: explains what escalate sandbox to ' + FULL + ' means' }],
      ['command mentions it', { arguments: JSON.stringify({ command: 'grep -r sandbox_permissions=' + FULL + ' .' }) }],
    ]) await accepted(caller.task, argsOf(await raisedFor(caller, marks), D.allow, LOW), name)
  })
}

test('PS1W-APR-1-EP-unknown a request core never received (or no longer holds), answered by main: allow low and grant low are user-approval-required, nothing sent; a reject is sent', OPTIONS, async () => {
  const worker = (await w.worker(null)).sessionId
  const unknown = () => ({ sessionId: worker, request: requestId('risk-unknown') })
  await refused(null, argsOf(unknown(), D.allow, LOW), NEEDED, 'allow low')
  await refused(null, argsOf(unknown(), D.grant, LOW), NEEDED, 'grant low')
  await accepted(null, argsOf(unknown(), D.reject, LOW), 'reject')
})

test('PS1W-APR-1-ST-setting approvals.highRiskNeedsUser off: the Task\'s allow low, allow high and grant low of danger-full-access requests are sent as given; on again, refused', OPTIONS, async () => {
  const caller = await CALLERS.Task()
  const set = async (value) => assert.deepEqual(await w.h.call('mutate', { ns: 'fishball-core', ops: [{ op: 'set', path: [...SETTING], value }] }), { ok: true }, 'harness: the setting')
  try {
    await set(false)
    for (const [decision, risk] of [[D.allow, LOW], [D.allow, HIGH], [D.grant, LOW]]) await accepted(caller.task, argsOf(await raisedFor(caller, escalation(FULL)), decision, risk), 'off, ' + decision + ' ' + risk)
  } finally { await set(true) }
  await refused(caller.task, argsOf(await raisedFor(caller, escalation(FULL)), D.allow, LOW), NEEDED, 'on again')
})

for (const [who, callerOf] of Object.entries(CALLERS)) {
  test('RV-C3-DT-' + who + ' a question event asking for an approval (computer use; with and without a remembered choice; as the second question of a batch) answered by ' + who + ': refused, nothing sent; an ordinary question is sent', OPTIONS, async () => {
    const caller = await callerOf()
    const approval = (remember, id = 'cua-app-access') => ({
      id, question: 'Allow computer use to control Mail?', options: ['Allow', 'Deny', 'Always allow'].map((label) => ({ label })),
      intent: { kind: 'approval', approve: 'Allow', reject: 'Deny', ...(remember ? { remember: { approve: 'Always allow' } } : {}) },
    })
    const plain = { id: 'fbtest-q', question: 'Which colour?' }
    /** As a connector from before the intent was relayed sends DSH's own computer-use questions: known by their id alone. */
    const byId = (id) => { const { intent: _intent, ...rest } = approval(false, id); return rest }
    const name = nameOf(w.x, K1.TOOL.questionAnswer)
    if (caller.task) await waitTools(w.h, caller.task.sessionId, [name], 'the Task\'s question tool')
    for (const [label, questions, sent] of [['remember', [approval(true)], false], ['no remember', [approval(false)], false], ['second of a batch', [plain, approval(true)], false],
      ['MUT C02 any other question with the intent', [approval(false, 'fbtest-other-grant')], false], ['MUT C03 cua-app-access without an intent', [byId('cua-app-access')], false], ['MUT C03 cua-system-input without an intent', [byId('cua-system-input')], false],
      ['ordinary', [plain], true]]) {
      const request = requestId('c3')
      const event = offerEvent(w.fake, K1.EVENT_TYPE.question, { worker: caller.worker, approvalId: request })
      const payload = { ...event.payload, questions }
      w.fake.enqueue({ ...event, payload, payloadDigest: createHash('sha256').update(JSON.stringify(payload)).digest('hex') })
      await recordedWhere(w.h, event.eventId, caller.lane, label)
      await admittedAll(w.h, caller.asker.sessionId, [event.eventId], label)
      const args = { sessionId: caller.worker, questionId: request, offerId: K1.formatOfferId(request, K1.OFFER_ID.firstRevision), answers: questions.map((q) => ({ id: q.id, selected: q.options ? [q.options[0].label] : [], ...(q.options ? {} : { custom: 'blue' }) })) }
      const { result, calls } = await observed([w.fake], () => (caller.task ? w.h.call('call', { sessionId: caller.task.sessionId, name, via: 'definition', args: { ...args, taskId: caller.task.taskId } }) : w.h.call('managerCall', { tool: name, args })))
      const value = caller.task ? result.value : JSON.parse(result.result.text)
      assert.equal(value?.ok, sent, label + ': ' + json(value))
      assert.deepEqual(calls.filter((c) => c.name === K1.TOOL.questionAnswer).map((c) => c.args), sent ? [args] : [], label)
    }
  })
}

test('RV2-MUT-C33 main\'s reminder after a work turn: it lists an unheld worker\'s open permission, never that worker\'s computer-use question, which only the owner answers', OPTIONS, async () => {
  // As a connector from before the intent was relayed lists it: a newer one never offers such a question at all.
  const worker = (await w.worker(null)).sessionId
  const open = permission(worker)
  const grant = offerEvent(w.fake, K1.EVENT_TYPE.question, { worker, approvalId: requestId('c33') })
  const payload = { ...grant.payload, questions: [{ id: 'cua-app-access', question: 'Allow computer use to control Mail?', options: [{ label: 'Allow' }, { label: 'Deny' }] }] }
  const asked = { ...grant, payload, payloadDigest: createHash('sha256').update(JSON.stringify(payload)).digest('hex') }
  w.fake.enqueue(open, asked)
  await admittedAll(w.h, w.main, [open.eventId, asked.eventId], 'main is handed both')
  w.fake.box.requests.set(worker, [open.payload, payload])
  try {
    await w.settle()
    const ping = messageEvent(w.fake, { worker: null })
    w.fake.enqueue(ping)
    await admittedAll(w.h, w.main, [ping.eventId], 'a work turn')
    const seen = async () => (await w.h.call('w03Deliveries', { sessionId: w.main })).deliveries.flatMap((d) => d.all.filter((i) => i.origin === WAKE_ORIGIN.pendingRequest).map((i) => i.text || d.text))
    assert.ok(await until(async () => (await seen()).some((text) => text.includes(open.payload.approvalId)), HARNESS.budget.deliverMs, HARNESS.budget.pollMs), 'the permission is listed')
    assert.deepEqual((await seen()).filter((text) => text.includes(payload.approvalId)), [], 'the grant is not')
  } finally { w.fake.box.requests.delete(worker) }
})
