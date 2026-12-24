/**
 * W03 (工作事件按绑定往返 / work events routed by binding), the reply half: a task answers its own workers' requests
 * through its own approval_answer / question_answer, and only the latest offer of a request routed to it. Written from
 * the requirements only (black box; core's src/ was not read for expectations).
 *
 * Requirement facts restated (R4 of the lead's contract, W03-2, W03-3):
 * - fishballInstance.taskTools.mountWork(tools) also offers the target's approval_answer and question_answer (contracts
 *   TASK_WORK.tools approvalAnswer / questionAnswer), behind the S02 guard (taskId required, the caller's own), each
 *   declaring an optional stepId; under the model names main gets for them. Main's own tools are unchanged.
 * - Checks in order, the first refusal wins, nothing is sent to the connector on any refusal:
 *   1. S02 guard: task-id-required / task-not-owned (thrown TaskToolRefusal);
 *   2. port.workSession({taskId, stepId?, targetId, endpointEpoch, sessionId}) with the tool's own target epoch must
 *      accept, else its refusal unchanged (WORK_SESSION_NOT_BOUND);
 *   3. the request (approval_answer: approvalId; question_answer: questionId) on the tool's own target epoch: offerId must
 *      be the LATEST revision Fishball received for (that target epoch, that sessionId, that request id) and that event
 *      must have been routed to the caller's task, else 'expired';
 *   4. answered successfully through these tools before, or a 'settlement' (payload.approvalId) or a 'retirement' of
 *      that offer's eventId (payload.retiredEventId) received: 'already-settled'.
 *   On pass the connector's tool is called exactly once with the arguments minus taskId and stepId (offerId kept); after
 *   an {ok: true} answer a repeat is 'already-settled' with no call. The high-risk gate (approvals.highRiskNeedsUser on by
 *   default: an allow of a request the connector assessed high needs userApproval; SPEC B9, 2026-12-23) still applies.
 * - W03-2: two targets reusing one approval id, answered in reverse order: each answer reaches only its own endpoint and
 *   worker session. W03-3: an old offerId after a newer revision or after the request ended, and A answering for B: no
 *   connector call; the valid request still answers normally.
 *
 * Level: system (./w03/fixture.mjs; the board is the stand-in of ./w03/world.mjs restating W01's workSession and R1's
 * workOwner). Task Sessions A and B are created as the board creates them, so core's task role setup mounts their tools
 * and their lanes are real. Connector calls are counted on the fake targets between quiet windows. Each case uses fresh
 * workers and request ids, and waits until core routed the request (its record on the owner's lane) before answering.
 * Techniques: decision table of the check order (guard x workSession x request x settled), EP over request classes
 * (unknown id, unreceived / malformed revision, other worker, other target epoch, routed to main), BVA on the revision
 * (r1 latest, r2 never received, r0 malformed), state transitions (r1 -> r2; offered -> answered; offered -> settled;
 * offered -> retired).
 */
import assert from 'node:assert/strict'
import { after, before, test } from 'node:test'
import * as K1 from 'fishball-test-helpers/connector-contract/mcp-schema'
import { until } from 'fishball-test-helpers/wait'
import {
  HARNESS, W03_WORLD as WW, anyRecord, boot, connect, createTask, epochOf, fakeTarget, json, marker, nameOf, observed, offerEvent,
  requestId, retirementEvent, routedTo, settlementEvent, workerId,
} from './w03/fixture.mjs'
import { ASSESSED } from './support/live-requests.mjs'

/** The requirement's words. */
const RAW = Object.freeze({ approval: K1.TOOL.approvalAnswer, question: K1.TOOL.questionAnswer })
const ANSWER_TOOLS = Object.freeze(Object.values(RAW))
const CODE = Object.freeze({
  required: 'task-id-required', notOwned: 'task-not-owned', notBound: 'WORK_SESSION_NOT_BOUND',
  expired: 'expired', settled: 'already-settled', userApproval: 'user-approval-required',
})
const FIELD = Object.freeze({ sessionId: 'sessionId', stepId: 'stepId' })
const VIA = Object.freeze({ native: 'native', definition: 'definition' })
const TASK = Object.freeze({ A: 't_w03_ans_A', B: 't_w03_ans_B' })
const STEP = Object.freeze({ s1: 'ps_fbtest_w03_1', s2: 'ps_fbtest_w03_2' })
const REFUSAL_NAME = 'TaskToolRefusal'
const OPTIONS = Object.freeze({ timeout: 300_000 })
const E = K1.EVENT_TYPE
const ABSENT = Symbol('absent')

const W = { fakes: {} }
const fakes = () => Object.values(W.fakes)
before(async () => {
  W.h = await boot()
  W.main = (await W.h.call('ensure')).id
  assert.deepEqual(await W.h.call('w03PortRegister', { kind: WW.port.full }), { ok: true }, 'harness: the stand-in is the only port')
  await W.h.call('w03WatchStart')
  W.fakes.x = await fakeTarget('fbtest-w03-ans-x')
  W.fakes.y = await fakeTarget('fbtest-w03-ans-y')
  W.x = await connect(W.h, W.fakes.x)
  W.y = await connect(W.h, W.fakes.y)
  const wanted = [W.x, W.y].flatMap((v) => ANSWER_TOOLS.map((raw) => nameOf(v, raw)))
  await until(async () => { const tools = (await W.h.call('managerTools')).map((t) => t.name); return wanted.every((n) => tools.includes(n)) }, HARNESS.budget.toolsMs, HARNESS.budget.pollMs)
  W.mainBefore = (await W.h.call('managerTools')).map((t) => t.name)
  W.A = await createTask(W.h, TASK.A)
  W.B = await createTask(W.h, TASK.B)
  for (const s of [W.A, W.B]) await until(async () => { const have = (await W.h.call('w03ToolNames', { sessionId: s })) ?? []; return wanted.every((n) => have.includes(n)) }, HARNESS.budget.toolsMs, HARNESS.budget.pollMs)
})
after(async () => {
  await W.h?.stop()
  for (const fake of fakes()) await fake.stop().catch(() => {})
})

// ---------------------------------------------------------------------------------------------- helpers

async function bound(taskId, view, label, more = {}) {
  const sessionId = more.sessionId ?? workerId(label)
  await W.h.call('w03Seed', { binding: { taskId, ...epochOf(view), stepId: null, ...more, sessionId } })
  return sessionId
}
/** One request raised by `worker` on `fake` and routed to `owner` (waited for); answers the event. */
async function raised(fake, owner, { type = E.permission, worker, approvalId, revision, assessment }) {
  const event = offerEvent(fake, type, { worker, approvalId, revision, assessment })
  fake.enqueue(event)
  await routedTo(W.h, event.eventId, owner, type + ' ' + approvalId)
  return event
}
/** The answer tool's own arguments (the connector's), for a request of `worker`. */
function ownArgs(raw, { worker, request, offerId, decision = K1.APPROVAL_DECISION.allow, risk = K1.RISK.low, reason = marker('reason'), approve }) {
  if (raw === RAW.approval) return { sessionId: worker, approvalId: request, offerId, answer: { decision, risk, reason } }
  return { sessionId: worker, questionId: request, offerId, ...(approve === undefined ? { answers: [{ id: 'fbtest-q', selected: [], custom: reason }] } : { approve }) }
}
const withTask = (own, { taskId = TASK.A, stepId } = {}) => ({ ...own, ...(taskId === ABSENT ? {} : { taskId }), ...(stepId === undefined ? {} : { stepId }) })
const call = (caller, view, raw, args, via = VIA.definition) => W.h.call('call', { sessionId: caller, name: nameOf(view, raw), via, args })
/** The answer calls (approval_answer / question_answer) among counted connector calls. */
const answers = (calls) => calls.filter((c) => ANSWER_TOOLS.includes(c.name))
/** One call observed between quiet windows: its outcome and the answer calls it caused. */
async function answer(caller, view, raw, args, via) {
  const { result, calls } = await observed(fakes(), () => call(caller, view, raw, args, via))
  return { out: result, sent: answers(calls) }
}
/** The tool answered (was not thrown and resolved); answers its value. */
function valueOf(out, where) {
  assert.notEqual(out.resolved, false, where + ': the tool resolves: ' + json(out))
  assert.equal(out.threw ?? false, false, where + ': answered, not thrown: ' + json(out))
  assert.equal(out.info ?? null, null, where + ': not a pipeline refusal: ' + json(out))
  return out.value
}
/** A refusal with `code` and nothing sent. Answered ({ok: false, code}) is the tools' form; a thrown one is reported. */
function assertRefused({ out, sent }, code, where) {
  const got = out.threw ? { thrown: true, code: out.code } : { ok: out.value?.ok, code: out.value?.code }
  assert.equal(got.code, code, where + ': refused ' + code + ': ' + json(out))
  if (!got.thrown) assert.equal(got.ok, false, where + ': ok false: ' + json(out))
  assert.deepEqual(sent, [], where + ': nothing sent to the connector')
}
/** Accepted: the connector's answer, and exactly one call of `raw` on `fake` with `own` (taskId and stepId stripped). */
function assertSent({ out, sent }, fake, raw, own, where) {
  assert.equal(valueOf(out, where)?.ok, true, where + ': answered ok: ' + json(out))
  assert.deepEqual(sent.map((c) => [c.target, c.name, c.args]), [[fake.label, raw, own]], where + ': exactly one call, on its own target, without taskId / stepId')
}
function assertGuarded(out, code, where) {
  if (out.via === VIA.definition) { assert.equal(out.threw, true, where + ': thrown: ' + json(out)); assert.equal(out.code, code, where); return }
  assert.equal(out.isError, true, where + ': ' + json(out))
  assert.deepEqual(out.info, { name: REFUSAL_NAME, code }, where)
}
const notBound = (field = FIELD.sessionId) => ({ ok: false, code: CODE.notBound, field })
const offerOf = (request, revision) => K1.formatOfferId(request, revision)

// ------------------------------------------------------------------------------------------ contract

test('W03-R4-K contract: TASK_WORK.tools names approval_answer and question_answer beside the four work tools', async () => {
  const { TASK_WORK } = await import('fishball-core/contracts')
  assert.equal(TASK_WORK.tools.approvalAnswer, RAW.approval)
  assert.equal(TASK_WORK.tools.questionAnswer, RAW.question)
  for (const key of ['sessionStart', 'sessionMessage', 'sessionRead', 'sessionStop']) assert.equal(typeof TASK_WORK.tools[key], 'string', key + ' kept')
})

test('W03-R4-MOUNT a task Session is offered approval_answer and question_answer of every target under main\'s names, each with taskId required and stepId optional and the connector\'s own fields kept; main\'s offer is unchanged', OPTIONS, async () => {
  const names = [W.x, W.y].flatMap((v) => ANSWER_TOOLS.map((raw) => [raw, nameOf(v, raw)]))
  const resolved = await W.h.call('resolved', { sessionId: W.A, toolNames: names.map(([, n]) => n) })
  const own = { [RAW.approval]: ['sessionId', 'approvalId', 'offerId', 'answer'], [RAW.question]: ['sessionId', 'questionId', 'offerId'] }
  for (const [raw, n] of names) {
    const p = resolved[n]?.parameters
    assert.ok(p, n + ' resolves for A')
    assert.equal(p.properties?.taskId?.type, 'string', n + ': taskId string')
    assert.ok(p.required?.includes('taskId'), n + ': taskId required')
    assert.equal(p.properties?.stepId?.type, 'string', n + ': stepId string')
    assert.equal(p.required?.includes('stepId') ?? false, false, n + ': stepId optional')
    for (const field of own[raw]) assert.ok(p.properties?.[field], n + ': keeps the connector\'s ' + field)
  }
  const mainNow = (await W.h.call('managerTools')).map((t) => t.name)
  for (const n of W.mainBefore) assert.ok(mainNow.includes(n), 'main still offers ' + n)
})

// -------------------------------------------------------------------------------------- the valid path

test('W03-R4-ANS-01 A answers its worker\'s permission (latest r1, routed to A): asked workSession with X\'s epoch, exactly one approval_answer on X without taskId (offerId kept); the repeat is already-settled with no call', OPTIONS, async () => {
  const x = W.fakes.x
  const worker = await bound(TASK.A, W.x, 'ans-1')
  const request = requestId('ans1')
  await raised(x, W.A, { worker, approvalId: request })
  const own = ownArgs(RAW.approval, { worker, request, offerId: offerOf(request, 1) })
  await W.h.call('w03ClearLog')
  const first = await answer(W.A, W.x, RAW.approval, withTask(own))
  assertSent(first, x, RAW.approval, own, 'first answer')
  const asked = await W.h.call('w03Log', { method: WW.method.workSession })
  assert.deepEqual(asked.map((e) => e.args), [{ taskId: TASK.A, ...epochOf(W.x), sessionId: worker }], 'workSession asked with the tool\'s own target epoch')
  for (const via of Object.values(VIA)) assertRefused(await answer(W.A, W.x, RAW.approval, withTask(own), via), CODE.settled, 'repeat via ' + via)
})

test('W03-R4-ANS-02 question_answer: A answers its worker\'s question and plan review (latest offer, routed to A): one question_answer each on X without taskId; each repeat is already-settled with no call', OPTIONS, async () => {
  const x = W.fakes.x
  const worker = await bound(TASK.A, W.x, 'ans-2')
  for (const [type, approve] of [[E.question, undefined], [E.planReview, true]]) {
    const request = requestId('ans2')
    await raised(x, W.A, { type, worker, approvalId: request })
    const own = ownArgs(RAW.question, { worker, request, offerId: offerOf(request, 1), approve })
    assertSent(await answer(W.A, W.x, RAW.question, withTask(own)), x, RAW.question, own, type)
    assertRefused(await answer(W.A, W.x, RAW.question, withTask(own)), CODE.settled, type + ' repeat')
  }
})

test('W03-R4-STEP a step-bound worker: the answer without its stepId or with another is WORK_SESSION_NOT_BOUND (field stepId), no call; with its stepId it is sent once without stepId', OPTIONS, async () => {
  const x = W.fakes.x
  const worker = await bound(TASK.A, W.x, 'step', { stepId: STEP.s1 })
  const request = requestId('step')
  await raised(x, W.A, { worker, approvalId: request })
  const own = ownArgs(RAW.approval, { worker, request, offerId: offerOf(request, 1) })
  for (const stepId of [undefined, STEP.s2]) {
    const r = await answer(W.A, W.x, RAW.approval, withTask(own, { stepId }))
    assert.deepEqual(valueOf(r.out, 'stepId ' + stepId), notBound(FIELD.stepId), 'stepId ' + stepId)
    assert.deepEqual(r.sent, [], 'stepId ' + stepId + ': nothing sent')
  }
  assertSent(await answer(W.A, W.x, RAW.approval, withTask(own, { stepId: STEP.s1 })), x, RAW.approval, own, 'with its own stepId')
})

test('W03-R4-HIGH the high-risk gate still applies: A\'s allow of a request assessed high without userApproval is refused user-approval-required with no call, whatever risk it names; one of a request assessed low goes', OPTIONS, async () => {
  const x = W.fakes.x
  const worker = await bound(TASK.A, W.x, 'high')
  const request = requestId('high')
  await raised(x, W.A, { worker, approvalId: request, assessment: ASSESSED.high })
  for (const risk of [K1.RISK.high, K1.RISK.low]) assertRefused(await answer(W.A, W.x, RAW.approval, withTask(ownArgs(RAW.approval, { worker, request, offerId: offerOf(request, 1), risk }))), CODE.userApproval, 'high, named ' + risk)
  const lowRequest = requestId('low')
  await raised(x, W.A, { worker, approvalId: lowRequest })
  const low = ownArgs(RAW.approval, { worker, request: lowRequest, offerId: offerOf(lowRequest, 1) })
  assertSent(await answer(W.A, W.x, RAW.approval, withTask(low)), x, RAW.approval, low, 'assessed low')
})

// ----------------------------------------------------------------------------------- the guard first

test('W03-R4-S02 the guard runs first: taskId absent, blank, whitespace or non-string -> task-id-required; B\'s or an unknown task id -> task-not-owned; B calling with A\'s id -> task-not-owned; neither tool asks workSession or sends anything', OPTIONS, async () => {
  const x = W.fakes.x
  const worker = await bound(TASK.A, W.x, 's02')
  const request = requestId('s02')
  await raised(x, W.A, { worker, approvalId: request })
  const rows = [
    ...[ABSENT, '', ' ', 42, null].map((taskId) => ({ caller: W.A, taskId, code: CODE.required })),
    ...[TASK.B, 't_w03_unknown', ' ' + TASK.A].map((taskId) => ({ caller: W.A, taskId, code: CODE.notOwned })),
    { caller: W.B, taskId: TASK.A, code: CODE.notOwned },
  ]
  await W.h.call('w03ClearLog')
  for (const raw of ANSWER_TOOLS) for (const row of rows) for (const via of Object.values(VIA)) {
    const own = ownArgs(raw, { worker, request, offerId: offerOf(request, 1) })
    const r = await answer(row.caller, W.x, raw, withTask(own, { taskId: row.taskId }), via)
    const where = raw + ' via ' + via + ' taskId=' + (row.taskId === ABSENT ? 'absent' : json(row.taskId))
    assertGuarded(r.out, row.code, where)
    assert.deepEqual(r.sent, [], where + ': nothing sent')
  }
  assert.deepEqual(await W.h.call('w03Log', { method: WW.method.workSession }), [], 'workSession never asked')
  // Control: the request is still open for A.
  const own = ownArgs(RAW.approval, { worker, request, offerId: offerOf(request, 1) })
  assertSent(await answer(W.A, W.x, RAW.approval, withTask(own)), x, RAW.approval, own, 'A\'s own answer afterwards')
})

// --------------------------------------------------------------------------------- the request check

test('W03-R4-DT-01 request classes after workSession admits the worker -> expired, no call: unknown request id, a revision never received (r2), a malformed offer id (r0), another request\'s offer, the request of another of A\'s workers, a request received on X answered through Y\'s tool, a request routed to main before the worker was bound to A; the valid offer then answers', OPTIONS, async () => {
  const x = W.fakes.x
  const worker = await bound(TASK.A, W.x, 'dt')
  const sibling = await bound(TASK.A, W.x, 'dt-sibling')
  // The same worker id also bound to A on Y, so Y's tool passes workSession and only the request check can refuse.
  await bound(TASK.A, W.y, 'dt-y', { sessionId: worker })
  const request = requestId('dt')
  const other = requestId('dt-other')
  await raised(x, W.A, { worker, approvalId: request })
  await raised(x, W.A, { worker, approvalId: other })
  // Routed to main: raised while the worker was unbound; bound to A only afterwards.
  const late = workerId('dt-late')
  const lateRequest = requestId('dt-late')
  const lateEvent = offerEvent(x, E.permission, { worker: late, approvalId: lateRequest })
  x.enqueue(lateEvent)
  const lateRecords = await anyRecord(W.h, lateEvent.eventId)
  assert.ok(lateRecords.length > 0 && lateRecords.every((r) => r.target?.kind !== 'task'), 'harness: routed to main: ' + json(lateRecords))
  await bound(TASK.A, W.x, 'dt-late', { sessionId: late })
  const rows = [
    { label: 'unknown request id', view: W.x, args: { worker, request: requestId('dt-none'), offerId: offerOf(requestId('dt-none2'), 1) } },
    { label: 'revision never received (r2)', view: W.x, args: { worker, request, offerId: offerOf(request, 2) } },
    { label: 'malformed offer id (r0)', view: W.x, args: { worker, request, offerId: request + '.r0' } },
    { label: 'another request\'s offer', view: W.x, args: { worker, request, offerId: offerOf(other, 1) } },
    { label: 'another of A\'s workers', view: W.x, args: { worker: sibling, request, offerId: offerOf(request, 1) } },
    { label: 'received on X, answered through Y\'s tool', view: W.y, args: { worker, request, offerId: offerOf(request, 1) } },
    { label: 'routed to main, worker bound later', view: W.x, args: { worker: late, request: lateRequest, offerId: offerOf(lateRequest, 1) } },
  ]
  for (const row of rows) {
    await W.h.call('w03ClearLog')
    const r = await answer(W.A, row.view, RAW.approval, withTask(ownArgs(RAW.approval, row.args)))
    assertRefused(r, CODE.expired, row.label)
    assert.equal((await W.h.call('w03Log', { method: WW.method.workSession })).length, 1, row.label + ': workSession admitted the worker first')
  }
  const own = ownArgs(RAW.approval, { worker, request, offerId: offerOf(request, 1) })
  assertSent(await answer(W.A, W.x, RAW.approval, withTask(own)), x, RAW.approval, own, 'the valid offer afterwards')
})

test('W03-R4-ST-01 offered -> settled: after a settlement of the request (payload.approvalId) the latest offer is already-settled with no call; offered -> retired: after a retirement of the offer\'s event the offer is already-settled with no call', OPTIONS, async () => {
  const x = W.fakes.x
  const worker = await bound(TASK.A, W.x, 'ended')
  const settledRequest = requestId('settled')
  await raised(x, W.A, { worker, approvalId: settledRequest })
  const settlement = settlementEvent(x, { worker, approvalId: settledRequest })
  x.enqueue(settlement)
  await routedTo(W.h, settlement.eventId, W.A, 'settlement')
  assertRefused(await answer(W.A, W.x, RAW.approval, withTask(ownArgs(RAW.approval, { worker, request: settledRequest, offerId: offerOf(settledRequest, 1) }))), CODE.settled, 'after the settlement')
  const retiredRequest = requestId('retired')
  const offered = await raised(x, W.A, { type: E.question, worker, approvalId: retiredRequest })
  const retirement = retirementEvent(x, { worker, retiredEventId: offered.eventId })
  x.enqueue(retirement)
  await routedTo(W.h, retirement.eventId, W.A, 'retirement')
  assertRefused(await answer(W.A, W.x, RAW.question, withTask(ownArgs(RAW.question, { worker, request: retiredRequest, offerId: offerOf(retiredRequest, 1) }))), CODE.settled, 'after the retirement')
})

test('W03-3 a newer revision (r1 -> r2): r1 is expired; a request that ended: already-settled (r2 of it, after its settlement) and expired (its stale r1); A answering B\'s request (A\'s taskId, B\'s worker): WORK_SESSION_NOT_BOUND; none reaches the connector; the valid requests still answer normally', OPTIONS, async () => {
  const x = W.fakes.x
  const wA = await bound(TASK.A, W.x, 'w03-3-a')
  const wB = await bound(TASK.B, W.x, 'w03-3-b')
  // A newer revision.
  const revised = requestId('revised')
  await raised(x, W.A, { worker: wA, approvalId: revised, revision: 1 })
  await raised(x, W.A, { worker: wA, approvalId: revised, revision: 2 })
  assertRefused(await answer(W.A, W.x, RAW.approval, withTask(ownArgs(RAW.approval, { worker: wA, request: revised, offerId: offerOf(revised, 1) }))), CODE.expired, 'old offerId after a newer revision')
  // A request that ended after its second revision.
  const ended = requestId('ended')
  await raised(x, W.A, { worker: wA, approvalId: ended, revision: 1 })
  await raised(x, W.A, { worker: wA, approvalId: ended, revision: 2 })
  const settlement = settlementEvent(x, { worker: wA, approvalId: ended })
  x.enqueue(settlement)
  await routedTo(W.h, settlement.eventId, W.A, 'settlement')
  assertRefused(await answer(W.A, W.x, RAW.approval, withTask(ownArgs(RAW.approval, { worker: wA, request: ended, offerId: offerOf(ended, 2) }))), CODE.settled, 'latest offerId after the request ended')
  assertRefused(await answer(W.A, W.x, RAW.approval, withTask(ownArgs(RAW.approval, { worker: wA, request: ended, offerId: offerOf(ended, 1) }))), CODE.expired, 'stale offerId after the request ended')
  // A answers B\'s request.
  const ofB = requestId('of-b')
  await raised(x, W.B, { worker: wB, approvalId: ofB })
  const bOwn = ownArgs(RAW.approval, { worker: wB, request: ofB, offerId: offerOf(ofB, 1) })
  for (const via of Object.values(VIA)) {
    const r = await answer(W.A, W.x, RAW.approval, withTask(bOwn, { taskId: TASK.A }), via)
    assert.deepEqual(valueOf(r.out, 'A for B via ' + via), notBound(), 'A for B via ' + via)
    assert.deepEqual(r.sent, [], 'A for B via ' + via + ': nothing sent')
  }
  // The valid requests still answer.
  const aOwn = ownArgs(RAW.approval, { worker: wA, request: revised, offerId: offerOf(revised, 2) })
  assertSent(await answer(W.A, W.x, RAW.approval, withTask(aOwn)), x, RAW.approval, aOwn, 'A\'s latest revision')
  assertSent(await answer(W.B, W.x, RAW.approval, withTask(bOwn, { taskId: TASK.B })), x, RAW.approval, bOwn, 'B\'s own request')
})

test('W03-2 two targets reuse one approval id (and one worker id): X\'s request routed to A, Y\'s to B; answered in reverse order (B on Y, then A on X) each answer reaches only its own endpoint and worker, never overwriting the other; A through Y\'s tool is WORK_SESSION_NOT_BOUND', OPTIONS, async () => {
  const [x, y] = [W.fakes.x, W.fakes.y]
  const worker = workerId('w03-2')
  await bound(TASK.A, W.x, 'w03-2', { sessionId: worker })
  await bound(TASK.B, W.y, 'w03-2', { sessionId: worker })
  const request = requestId('shared')
  const onX = offerEvent(x, E.permission, { worker, approvalId: request })
  const onY = offerEvent(y, E.permission, { worker, approvalId: request })
  x.enqueue(onX)
  y.enqueue(onY)
  await routedTo(W.h, onX.eventId, W.A, 'X\'s request')
  await routedTo(W.h, onY.eventId, W.B, 'Y\'s request')
  for (const r of await anyRecord(W.h, onY.eventId)) assert.equal(r.target?.sessionId, W.B, 'Y\'s request only on B\'s lane')
  for (const r of await anyRecord(W.h, onX.eventId)) assert.equal(r.target?.sessionId, W.A, 'X\'s request only on A\'s lane')
  const bOwn = ownArgs(RAW.approval, { worker, request, offerId: offerOf(request, 1), reason: marker('B-answer') })
  const aOwn = ownArgs(RAW.approval, { worker, request, offerId: offerOf(request, 1), reason: marker('A-answer') })
  const crossed = await answer(W.A, W.y, RAW.approval, withTask(aOwn))
  assert.deepEqual(valueOf(crossed.out, 'A through Y'), notBound(), 'A through Y\'s tool')
  assert.deepEqual(crossed.sent, [], 'A through Y\'s tool: nothing sent')
  assertSent(await answer(W.B, W.y, RAW.approval, withTask(bOwn, { taskId: TASK.B })), y, RAW.approval, bOwn, 'B on Y first')
  assertSent(await answer(W.A, W.x, RAW.approval, withTask(aOwn)), x, RAW.approval, aOwn, 'A on X second, not overwritten by B\'s answer')
  assertRefused(await answer(W.B, W.y, RAW.approval, withTask(bOwn, { taskId: TASK.B })), CODE.settled, 'B repeats')
  const all = [x, y].flatMap((f) => f.callsOf(RAW.approval).filter((c) => c.args?.approvalId === request).map((c) => [f.label, c.args.answer.reason]))
  assert.deepEqual(all, [[x.label, aOwn.answer.reason], [y.label, bOwn.answer.reason]], 'each endpoint received exactly its own answer')
})

// ------------------------------------------------------------------------------------ main unchanged

test('W03-R4-MAIN regression: an unbound worker\'s request goes to main, and main\'s own approval_answer still reaches X unchanged', OPTIONS, async () => {
  const x = W.fakes.x
  const worker = workerId('main')
  const request = requestId('main')
  const event = offerEvent(x, E.permission, { worker, approvalId: request })
  x.enqueue(event)
  const records = await anyRecord(W.h, event.eventId)
  assert.ok(records.length > 0 && records.every((r) => r.target?.kind !== 'task'), 'routed to main: ' + json(records))
  const own = ownArgs(RAW.approval, { worker, request, offerId: offerOf(request, 1) })
  const { result, calls } = await observed(fakes(), () => W.h.call('managerCall', { tool: nameOf(W.x, RAW.approval), args: own }))
  assert.ok(result.offered.includes(nameOf(W.x, RAW.approval)), 'offered to main')
  assert.equal(result.result?.isError ?? false, false, 'main\'s answer: ' + json(result.result))
  assert.deepEqual(answers(calls).map((c) => [c.target, c.args]), [[x.label, own]], 'main\'s answer reaches X unchanged')
})