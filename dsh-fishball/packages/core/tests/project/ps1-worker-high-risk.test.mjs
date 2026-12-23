/**
 * PS1-WORKER high-risk approvals on real Sessions (DESIGN §42.11 "Who approves what", "High-risk requests"; the owner,
 * 2026-12-22), core's half. Written from the lead's requirements R5 and APR-1 only (black box):
 * Changed by the approval cards (SPEC B1–B11, 2026-12-23): the card is core's own over the live request (ask_user {approval}), the
 * connector's assessment is the risk whatever the call names, a grant needs a request assessed low, a reject carries no risk, a
 * Project files no approval card.
 * - R5: a worker of a non-Default task raises a high-risk permission; its Task files that very request's card; the owner allows
 *   it, the card being in main's deck and in the Project's; the Task's allow with userApproval reaches the connector exactly
 *   once. Reuse, another request, a rejected card, a Project's card and a Project's taskboard answer are never proof. The same
 *   when the task had no Session at first: the Project gets the event, the Task Session started afterwards is reminded of the
 *   open request and its own card lets it through. main is never woken by the worker's event.
 * - APR-1: a request the connector assesses high for danger-full-access is high whatever it is named and never granted: only an
 *   allow with the owner's card, or a reject, is sent. One assessed low needs no card. A request no connector lists is never
 *   allowed or granted. approvals.highRiskNeedsUser off: allowed without a card, as high; still not granted.
 *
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
import { CARD } from '../asks/approval-port.mjs'
import { answerRoute, frame, waitAdmitted, waitIdle } from '../c06/fixture.mjs'
import { allow, file, reject as rejectCard } from '../support/approval-cards.mjs'
import { ASSESSED } from '../support/live-requests.mjs'
import { HARNESS, admittedAll, createTaskSession, json, marker, messageEvent, nameOf, observed, offerEvent, recordedWhere, requestId, waitTools } from './ps1-worker/fixture.mjs'
import { lanesWorld } from './ps1-worker/lanes.mjs'

const APPROVAL = K1.TOOL.approvalAnswer
const D = K1.APPROVAL_DECISION
const { low: LOW, high: HIGH } = K1.RISK
const NEEDED = 'user-approval-required'
const SETTING = Object.freeze(['approvals', 'highRiskNeedsUser'])
const OPTIONS = Object.freeze({ timeout: 300_000 })

let w
before(async () => {
  w = await lanesWorld('ps1w_risk')
  w.A = await w.led('A')
  await waitTools(w.h, w.A.sessionId, [nameOf(w.x, APPROVAL)], 'A\'s answer tool')
})
after(() => w?.stop())

/** A permission of `worker` the connector assessed `assessment`. */
const permission = (worker, assessment = ASSESSED.high) => offerEvent(w.fake, K1.EVENT_TYPE.permission, { worker, approvalId: requestId('risk'), assessment })
async function raise(worker, accept, assessment) {
  const event = permission(worker, assessment)
  w.fake.enqueue(event)
  await recordedWhere(w.h, event.eventId, accept, 'the request')
  return { event, sessionId: worker, request: event.payload.approvalId }
}
const argsOf = (req, decision, risk, proof) => ({
  sessionId: req.sessionId, approvalId: req.request, offerId: K1.formatOfferId(req.request, K1.OFFER_ID.firstRevision),
  answer: { decision, risk, reason: 'fbtest risk', ...(decision === D.grant ? { grant: { kind: 'exact', expiresAt: Date.now() + 600_000 } } : {}) },
  ...(proof ? { userApproval: proof } : {}),
})
/** `args` as the connector gets them: no proof, and `risk` the assessed one (undefined for a reject). */
const sentOf = ({ userApproval: _proof, ...args }, risk) => { const { risk: _named, ...answer } = args.answer; return { ...args, answer: { ...answer, ...(risk === undefined ? {} : { risk }) } } }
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
async function accepted(task, args, risk, where) {
  const { value, sent } = await answer(task, args)
  assert.equal(value.ok, true, where + ': ' + json(value))
  assert.deepEqual(sent, [sentOf(args, risk)], where + ': sent once, without the proof, as assessed')
}

/** `asker`'s approval card of `req`, allowed by the owner; `seen(frame, cardId)` runs on the frame before the answer. Answers the proof. */
async function card(asker, req, seen) {
  const cardId = await file(w, asker, { ref: req.event.payload.offerId })
  if (seen) seen(await frame(w.h), cardId)
  return allow(w, asker, cardId)
}
/** An ordinary question of Project P that reads like `req`'s approval, answered "Allow once". */
async function projectCard(req) {
  const id = 'risk-q'
  const out = await w.h.call('call', { sessionId: w.P, name: 'ask_user', via: 'definition', args: { questions: [{ id, question: marker('risk-card'), about: { sessionId: req.sessionId, requestId: req.request }, options: [{ label: CARD.allow }, { label: CARD.reject }] }] } })
  assert.equal(typeof out.value?.cardId, 'string', 'harness: the Project\'s card is filed: ' + json(out))
  const { cardId } = out.value
  const sent = await answerRoute(w.h, { sessionId: w.P, cardId, answers: [{ id, selected: [CARD.allow] }] })
  assert.equal(sent.status, 200, 'harness: the owner answers: ' + json(sent.json))
  await waitAdmitted(w.h, w.P, cardId, 'the answer')
  await waitIdle(w.h, w.P, 'the answer')
  return { cardId, questionId: id }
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

test('PS1W-R5-ST-01 the Task\'s own card, in main\'s deck and the Project\'s: the owner\'s approval lets the Task allow that very request exactly once; before it, reused, for another request, rejected, by a Project\'s card or by a Project\'s answer nothing is sent; main gets nothing of the worker', OPTIONS, async () => {
  const worker = (await w.worker(w.A.taskId)).sessionId
  const lane = w.on.task(w.A.sessionId)
  const mainTurns = await w.turns(w.main)
  const [one, other, declined, byProject] = [await raise(worker, lane), await raise(worker, lane), await raise(worker, lane), await raise(worker, lane)]
  await refused(w.A, argsOf(one, D.allow, HIGH), NEEDED, 'no card')
  const proof = await card(w.A, one, inBothDecks)
  await refused(w.A, argsOf(other, D.allow, HIGH, proof), 'user-approval-other-request', 'another request')
  await accepted(w.A, argsOf(one, D.allow, LOW, proof), HIGH, 'the approved request')
  await refused(w.A, argsOf(one, D.allow, HIGH, proof), undefined, 'reused')
  await refused(w.A, argsOf(other, D.allow, HIGH, proof), undefined, 'reused for another request')
  const declinedCard = await file(w, w.A, { ref: declined.event.payload.offerId })
  assert.equal((await rejectCard(w, w.A, declinedCard, 'fbtest no')).length, 1, 'the reject is sent')
  await refused(w.A, argsOf(declined, D.allow, HIGH, { cardId: declinedCard, questionId: CARD.questionId }), undefined, 'rejected')
  await refused(w.A, argsOf(byProject, D.allow, HIGH, await projectCard(byProject)), 'user-approval-project-card', 'the Project\'s card')
  // A Project's taskboard answer has no card: its request id is no proof either.
  await refused(w.A, argsOf(byProject, D.allow, HIGH, { cardId: 'ex_fbtest_answer', questionId: CARD.questionId }), 'user-approval-unknown', 'the Project\'s answer')
  await w.never([one, other, declined, byProject].map((req) => req.event.eventId), 'main')
  assert.equal(await w.turns(w.main), mainTurns, 'main was not woken')
})

test('PS1W-R5-ST-02 a task without a Session: the Project gets the request; the Task Session started afterwards is reminded of it once its brief\'s turn ended (RV2-R6), and its own card\'s approval lets it through exactly once; main is not woken', OPTIONS, async () => {
  const taskId = await w.card('late')
  const worker = (await w.worker(taskId)).sessionId
  const mainTurns = await w.turns(w.main)
  const req = await raise(worker, w.on.P, ASSESSED.fullAccess)
  await admittedAll(w.h, w.P, [req.event.eventId], 'the Project')
  w.fake.box.requests.set(worker, [req.event.payload])
  try {
    const task = { taskId, sessionId: await createTaskSession(w.h, taskId) }
    await waitTools(w.h, task.sessionId, [nameOf(w.x, APPROVAL)], 'its answer tool')
    const reminded = async () => (await w.h.call('w03Deliveries', { sessionId: task.sessionId })).deliveries.some((d) => d.all.some((i) => i.origin === WAKE_ORIGIN.pendingRequest && (i.text || d.text).includes(req.request)))
    assert.ok(await until(reminded, HARNESS.budget.deliverMs, HARNESS.budget.pollMs), 'the Task is reminded of the open request')
    await refused(task, argsOf(req, D.allow, LOW), NEEDED, 'before its card')
    const proof = await card(task, req, inBothDecks)
    await accepted(task, argsOf(req, D.allow, HIGH, proof), HIGH, 'its own card')
    await refused(task, argsOf(req, D.allow, HIGH, proof), undefined, 'reused')
  } finally { w.fake.box.requests.delete(worker) }
  await w.never([req.event.eventId], 'main')
  assert.equal(await w.turns(w.main), mainTurns, 'main was not woken')
})

// ------------------------------------------------------------------------------------------------- APR-1

/** Who answers: the Task its own worker's, main an unheld worker's; each files its own card. */
const CALLERS = Object.freeze({
  Task: async () => ({ task: w.A, asker: w.A, worker: (await w.worker(w.A.taskId)).sessionId, lane: w.on.task(w.A.sessionId) }),
  main: async () => ({ task: null, asker: { sessionId: w.main }, worker: (await w.worker(null)).sessionId, lane: w.on.main }),
})
/** Main's request is also handed to main before it answers. */
async function raisedFor(caller, assessment) {
  const req = await raise(caller.worker, caller.lane, assessment)
  await admittedAll(w.h, caller.asker.sessionId, [req.event.eventId], 'handed over')
  return req
}

for (const [who, callerOf] of Object.entries(CALLERS)) {
  test('PS1W-APR-1-DT-' + who + ' danger-full-access answered by ' + who + ': an allow named low or high without a card is user-approval-required and a grant grant-needs-low-risk, nothing sent; an allow with the owner\'s card and a reject are sent once', OPTIONS, async () => {
    const caller = await callerOf()
    const req = await raisedFor(caller, ASSESSED.fullAccess)
    for (const risk of [LOW, HIGH]) await refused(caller.task, argsOf(req, D.allow, risk), NEEDED, 'allow named ' + risk)
    await refused(caller.task, argsOf(req, D.grant, LOW), CARD.grantNeedsLow, 'grant')
    await accepted(caller.task, argsOf(req, D.allow, HIGH, await card(caller.asker, req)), HIGH, 'allow with the card')
    await accepted(caller.task, argsOf(await raisedFor(caller, ASSESSED.fullAccess), D.reject, HIGH), undefined, 'reject')
  })

  test('PS1W-APR-1-EP-' + who + ' assessed low, answered by ' + who + ': allowed without a card whatever risk is named, also when its reason, justification or command mentions danger-full-access', OPTIONS, async () => {
    const caller = await callerOf()
    const command = 'grep sandbox_permissions=danger-full-access notes.txt'
    for (const [name, text, risk] of [['plain', 'ls -la src', LOW], ['named high', 'ls -la src', HIGH], ['the command mentions it', command, LOW]]) {
      await accepted(caller.task, argsOf(await raisedFor(caller, { ...ASSESSED.low, fields: [{ name: 'command', parts: [{ text }] }] }), D.allow, risk), LOW, name)
    }
  })
}

test('PS1W-APR-1-EP-unknown a request no connector lists, answered by main: an allow and a grant are refused, nothing sent; a reject is sent', OPTIONS, async () => {
  const worker = (await w.worker(null)).sessionId
  const unknown = () => ({ sessionId: worker, request: requestId('risk-unknown') })
  await refused(null, argsOf(unknown(), D.allow, LOW), undefined, 'allow')
  await refused(null, argsOf(unknown(), D.grant, LOW), undefined, 'grant')
  await accepted(null, argsOf(unknown(), D.reject, LOW), undefined, 'reject')
})

test('PS1W-APR-1-ST-setting approvals.highRiskNeedsUser off: the Task\'s allows of danger-full-access requests are sent as high whatever they name, a grant is still refused; on again, refused', OPTIONS, async () => {
  const caller = await CALLERS.Task()
  const set = async (value) => assert.deepEqual(await w.h.call('mutate', { ns: 'fishball-core', ops: [{ op: 'set', path: [...SETTING], value }] }), { ok: true }, 'harness: the setting')
  try {
    await set(false)
    for (const risk of [LOW, HIGH]) await accepted(caller.task, argsOf(await raisedFor(caller, ASSESSED.fullAccess), D.allow, risk), HIGH, 'off, named ' + risk)
    await refused(caller.task, argsOf(await raisedFor(caller, ASSESSED.fullAccess), D.grant, LOW), CARD.grantNeedsLow, 'off, a grant')
  } finally { await set(true) }
  await refused(caller.task, argsOf(await raisedFor(caller, ASSESSED.fullAccess), D.allow, LOW), NEEDED, 'on again')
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
