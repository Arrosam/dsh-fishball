/**
 * C06 (一次性审批凭据 / one-time approval proof) system tests with the default setting on. Black box, written from
 * the C06 requirements and acceptance criteria; only the connector target (fake DSH), the DSH host (throwaway boot)
 * and the scripted model are external. Real core modules run throughout: createHighRiskGate, questions.useApproval
 * over the real question-card store, the bridge facade, task work tools, board work-session bindings and routes.
 *
 * Changed by the approval cards (SPEC B1–B11, 2026-12-23): a card is core's own, filed with {approval: {requestRef, reason}} over a
 * live request; the connector assesses the risk (these requests are assessed high unless a case says low); a reject is sent by core
 * itself, and an answer carries no risk of its own.
 *
 * Requirement facts restated:
 * - With approvals.highRiskNeedsUser on (default), a high-risk allow (decision allow, risk high) of a work request needs
 *   userApproval {cardId, questionId} naming a formally admitted/answered card question whose explicit approve option
 *   the user selected; a skip, free text, another option or an unclosed/undelivered answer proves nothing. The proof is
 *   bound to the task, its work session/binding and the original pending request (requestId from approvalId for
 *   approval_answer, from promptId for prompt_answer). A missing/foreign/mismatched proof is rejected with zero
 *   connector calls; a matching proof allows exactly once (concurrent submissions and a restart replay included), and
 *   the question's consumed record persists across restart. A send surely not accepted gives the proof back; a send
 *   that may have reached the connector keeps it spent. Reject and low-risk allow never need card proof.
 */
import assert from 'node:assert/strict'
import { after, before, describe, test } from 'node:test'
import { newHome, removeHome } from 'fishball-test-helpers/dsh-world'
import { until } from 'fishball-test-helpers/wait'
import * as K1 from 'fishball-test-helpers/connector-contract/mcp-schema'
import { ASSESSED, promptRow } from './support/live-requests.mjs'
import { C06 } from './c06/names.mjs'
import {
  RAW, answerArgs, answerRoute, approvalForm, boot, callTool, closeDeckRoute, connect, createTask, ensureTarget, fakeTarget,
  inputText, json, mainApproval, marker, nameOf, offerOf, quiet, raised, readCardRecords, refusalOf, requestId, seedWork, taskAsk, valueOf,
  waitAdmitted, waitCardRecord, waitIdle, waitOffered, withTask, workerId,
} from './c06/fixture.mjs'

const OPTIONS = Object.freeze({ timeout: 300_000 })
const T = C06.task
const Q = C06.question
const C = C06.code
const answerCalls = (fake) => [...fake.callsOf(RAW.approval), ...fake.callsOf(RAW.prompt)]
const promptOf = (fake, request) => fake.callsOf(RAW.prompt).filter((c) => c.args?.promptId === request)
const approvalOf = (fake, request) => fake.callsOf(RAW.approval).filter((c) => c.args?.approvalId === request)
const stripped = (args) => { const { taskId: _t, stepId: _s, [C06.argument]: _r, ...rest } = args; return rest }

/** Waits until the task's tools of `view` include the answer tools it will call. */
async function waitTaskTools(h, sessionId, view) {
  const wanted = [nameOf(view, RAW.approval), nameOf(view, RAW.question)]
  const ok = await until(async () => { const have = (await h.call('w03ToolNames', { sessionId })) ?? []; return wanted.every((n) => have.includes(n)) }, C06.budget.toolsMs, C06.budget.pollMs)
  assert.ok(ok, 'harness: task tools offered: ' + json(await h.call('w03ToolNames', { sessionId })))
}

describe('C06 default ON: high-risk approval proof matrix (real core, tasks A/B, fake connector)', () => {
  const W = { home: newHome(C06.tempPrefix + 'on') }
  const bootWorld = () => boot(W.home)
  before(async () => {
    W.h = await bootWorld()
    W.M = (await W.h.call('ensure')).id
    assert.deepEqual(await W.h.call('w03PortRegister', { kind: 'full' }), { ok: true }, 'harness: the board stand-in is held')
    await W.h.call('w03WatchStart')
    W.fake = await fakeTarget('fbtest-c06-x')
    W.view = await connect(W.h, W.fake)
    await waitOffered(W.h, W.view)
    W.A = await createTask(W.h, T.A)
    W.B = await createTask(W.h, T.B)
    for (const s of [W.A, W.B]) await waitTaskTools(W.h, s, W.view)
  })
  after(async () => {
    try { await W.h?.stop() } finally { await W.fake?.stop().catch(() => {}); removeHome(W.home, C06.tempPrefix + 'on') }
  })

  /** A fresh bound work request of `taskId`, routed to its task Session; answers {worker, request}. */
  async function ownRequest(taskId, sessionId, label) {
    const worker = workerId(label)
    await seedWork(W.h, taskId, W.view, worker)
    const request = requestId(label)
    await raised(W.h, W.fake, sessionId, { worker, approvalId: request, label })
    return { worker, request }
  }
  /** Task `taskId` files the approval card of `req` and the owner allows it; answers {cardId, questionId}. */
  async function approvedCard(taskId, sessionId, req, label) {
    const questionId = Q.approve
    const cardId = await taskAsk(W.h, sessionId, taskId, approvalForm(offerOf(req.request)))
    const sent = await answerRoute(W.h, { sessionId, cardId, answers: [{ id: questionId, selected: [C06.option.approve] }] })
    assert.equal(sent.status, 200, label + ': answer accepted: ' + json(sent.json))
    assert.equal(sent.json?.ok, true, label + ': answer ok: ' + json(sent.json))
    await waitAdmitted(W.h, sessionId, cardId, label)
    await waitIdle(W.h, sessionId, label)
    await waitCardRecord(W.home, cardId, (r) => (r.approvedIds ?? []).includes(questionId), label)
    return { cardId, questionId }
  }

  test('C06-1 missing/unknown/malformed proof: A high-risk allow without a proof, with a malformed proof, or naming no card is refused before any connector call', OPTIONS, async () => {
    const req = await ownRequest(T.A, W.A, 'missing')
    const own = answerArgs(RAW.approval, { worker: req.worker, request: req.request })
    const out = await callTool(W.h, W.A, W.view, RAW.approval, withTask(own, { taskId: T.A }))
    assert.deepEqual(refusalOf(valueOf(out, 'missing proof')), { ok: false, code: C.approvalRequired }, 'missing proof')
    const malformed = await callTool(W.h, W.A, W.view, RAW.approval, withTask({ ...own, [C06.argument]: { cardId: '', questionId: 'q' } }, { taskId: T.A }))
    assert.deepEqual(refusalOf(valueOf(malformed, 'malformed proof')), { ok: false, code: C.approvalInvalid }, 'malformed proof')
    const unknown = await callTool(W.h, W.A, W.view, RAW.approval, withTask({ ...own, [C06.argument]: { cardId: 'fbtest-c06-no-card', questionId: 'fbtest-c06-q' } }, { taskId: T.A }))
    assert.deepEqual(refusalOf(valueOf(unknown, 'unknown card')), { ok: false, code: C.approvalUnknown }, 'unknown card')
    assert.equal(approvalOf(W.fake, req.request).length, 0, 'zero connector calls for the refused allows')
  })

  test('C06-1 foreign question: task B\'s formally approved question is refused as proof for task A with zero connector calls; B\'s own proof still allows B\'s request exactly once', OPTIONS, async () => {
    const ofB = await ownRequest(T.B, W.B, 'foreign-b')
    const proofB = await approvedCard(T.B, W.B, ofB, 'foreign-b')
    const ofA = await ownRequest(T.A, W.A, 'foreign-a')
    const ownA = answerArgs(RAW.approval, { worker: ofA.worker, request: ofA.request, ref: { cardId: proofB.cardId, questionId: proofB.questionId } })
    const stolen = await callTool(W.h, W.A, W.view, RAW.approval, withTask(ownA, { taskId: T.A }))
    const stolenValue = valueOf(stolen, 'B\'s question as A')
    assert.equal(stolenValue?.ok, false, 'B\'s question must not approve A: ' + json(stolenValue))
    assert.equal(typeof stolenValue?.code, 'string', 'refusal code: ' + json(stolenValue))
    assert.equal(approvalOf(W.fake, ofA.request).length, 0, 'A\'s request reached no connector')
    // A naming B\'s worker/request with A\'s identity: still no connector call.
    const ownB = answerArgs(RAW.approval, { worker: ofB.worker, request: ofB.request, ref: { cardId: proofB.cardId, questionId: proofB.questionId } })
    const crossed = await callTool(W.h, W.A, W.view, RAW.approval, withTask(ownB, { taskId: T.A }))
    assert.equal(valueOf(crossed, 'A on B\'s work request')?.ok, false, 'A must not answer B\'s work request')
    assert.equal(approvalOf(W.fake, ofB.request).length, 0, 'A\'s attempt on B\'s request reached no connector')
    // Control: B\'s own allow with its proof is accepted once on X, without userApproval, and its replay is used.
    const expectedB = stripped(ownB)
    const allowed = await callTool(W.h, W.B, W.view, RAW.approval, withTask(ownB, { taskId: T.B }))
    assert.equal(valueOf(allowed, 'B\'s own allow')?.ok, true, 'B\'s valid proof allows once: ' + json(allowed))
    const sent = approvalOf(W.fake, ofB.request)
    assert.deepEqual(sent.map((c) => [W.fake.label, c.name, c.args]), [[W.fake.label, RAW.approval, expectedB]], 'exactly one call on target X with userApproval/taskId/stepId stripped')
    const replay = await callTool(W.h, W.B, W.view, RAW.approval, withTask(ownB, { taskId: T.B }))
    assert.deepEqual(refusalOf(valueOf(replay, 'B replay')), { ok: false, code: C.alreadySettled }, 'B\'s replay is refused (already answered)')
    assert.equal(approvalOf(W.fake, ofB.request).length, 1, 'no second connector call')
  })

  test('C06-1 request binding: a card bound to request r1 is refused for r2 of the same task/worker (changed requestId), zero calls; it allows r1 exactly once and is then used', OPTIONS, async () => {
    const worker = workerId('changed')
    await seedWork(W.h, T.A, W.view, worker)
    const r1 = requestId('changed-1')
    const r2 = requestId('changed-2')
    await raised(W.h, W.fake, W.A, { worker, approvalId: r1, label: 'r1' })
    await raised(W.h, W.fake, W.A, { worker, approvalId: r2, label: 'r2' })
    const proof = await approvedCard(T.A, W.A, { worker, request: r1 }, 'changed')
    const ref = { cardId: proof.cardId, questionId: proof.questionId }
    const swapped = await callTool(W.h, W.A, W.view, RAW.approval, withTask(answerArgs(RAW.approval, { worker, request: r2, ref }), { taskId: T.A }))
    assert.deepEqual(refusalOf(valueOf(swapped, 'changed requestId')), { ok: false, code: C.approvalOtherRequest }, 'r1\'s proof for r2')
    assert.equal(approvalOf(W.fake, r2).length, 0, 'nothing sent for the mismatched request')
    assert.equal(approvalOf(W.fake, r1).length, 0, 'the failed mismatch did not send or spend r1')
    const own1 = answerArgs(RAW.approval, { worker, request: r1, ref })
    const allowed = await callTool(W.h, W.A, W.view, RAW.approval, withTask(own1, { taskId: T.A }))
    assert.equal(valueOf(allowed, 'own request')?.ok, true, 'the matching request is allowed: ' + json(allowed))
    assert.deepEqual(approvalOf(W.fake, r1).map((c) => [W.fake.label, c.name, c.args]), [[W.fake.label, RAW.approval, stripped(own1)]], 'one call on X for r1, stripped')
    const replay = await callTool(W.h, W.A, W.view, RAW.approval, withTask(own1, { taskId: T.A }))
    assert.deepEqual(refusalOf(valueOf(replay, 'replay r1')), { ok: false, code: C.alreadySettled }, 'replay after one allow is refused (already answered)')
    assert.equal(approvalOf(W.fake, r1).length, 1, 'replay sent nothing')
  })

  test('C06-1 informal answers: free-text agreement, an ordinary free-text question, a skip and another option (Reject) all approve nothing; the only connector call is core\'s own reject of the rejected one', OPTIONS, async () => {
    const answerCallsBefore = answerCalls(W.fake).length
    // (a) approval question answered with text only: the answer route refuses it (choiceRequired); nothing is approved.
    const a = await ownRequest(T.A, W.A, 'free-text-approval')
    const qa = Q.approve
    const cardA = await taskAsk(W.h, W.A, T.A, approvalForm(offerOf(a.request)))
    const refused = await answerRoute(W.h, { sessionId: W.A, cardId: cardA, answers: [{ id: qa, selected: [], custom: 'I agree' }] })
    assert.notEqual(refused.status, 200, 'text alone cannot answer an approval question: ' + json(refused.json))
    assert.equal(refused.json?.ok, false, 'route refused the text-only answer')
    const outA = await callTool(W.h, W.A, W.view, RAW.approval, withTask(answerArgs(RAW.approval, { worker: a.worker, request: a.request, ref: { cardId: cardA, questionId: qa } }), { taskId: T.A }))
    assert.equal(valueOf(outA, 'text-only answer')?.ok, false, 'no answer was admitted, so no proof')
    // (b) ordinary free-text question saying "I agree" has no approve option.
    const b = await ownRequest(T.A, W.A, 'free-text-plain')
    const qb = Q.plain
    const tb = marker('qb')
    const cardB = await taskAsk(W.h, W.A, T.A, [{ id: qb, question: tb }])
    const sentB = await answerRoute(W.h, { sessionId: W.A, cardId: cardB, answers: [{ id: qb, selected: [], custom: 'I agree' }] })
    assert.equal(sentB.status, 200, 'plain free-text answer accepted: ' + json(sentB.json))
    await waitAdmitted(W.h, W.A, tb, 'plain free-text answer')
    await waitIdle(W.h, W.A, 'plain free-text answer')
    const outB = await callTool(W.h, W.A, W.view, RAW.approval, withTask(answerArgs(RAW.approval, { worker: b.worker, request: b.request, ref: { cardId: cardB, questionId: qb } }), { taskId: T.A }))
    assert.equal(valueOf(outB, 'free-text I agree')?.ok, false, 'free-text I agree approves nothing')
    // (c) skip on an approval question.
    const c = await ownRequest(T.A, W.A, 'skip')
    const qc = Q.approve
    const cardC = await taskAsk(W.h, W.A, T.A, approvalForm(offerOf(c.request)))
    const sentC = await answerRoute(W.h, { sessionId: W.A, cardId: cardC, answers: [{ id: qc, selected: [] }] })
    assert.equal(sentC.status, 200, 'skip accepted: ' + json(sentC.json))
    await waitAdmitted(W.h, W.A, cardC, 'skip answer')
    await waitIdle(W.h, W.A, 'skip answer')
    const outC = await callTool(W.h, W.A, W.view, RAW.approval, withTask(answerArgs(RAW.approval, { worker: c.worker, request: c.request, ref: { cardId: cardC, questionId: qc } }), { taskId: T.A }))
    assert.equal(valueOf(outC, 'skip')?.ok, false, 'skip approves nothing')
    // (d) the other option (Reject with its note): core rejects that request by itself.
    const d = await ownRequest(T.A, W.A, 'decline')
    const qd = Q.approve
    const cardD = await taskAsk(W.h, W.A, T.A, approvalForm(offerOf(d.request)))
    const sentD = await answerRoute(W.h, { sessionId: W.A, cardId: cardD, answers: [{ id: qd, selected: [C06.option.decline], custom: 'not now' }] })
    assert.equal(sentD.status, 200, 'Reject with note accepted: ' + json(sentD.json))
    await waitAdmitted(W.h, W.A, cardD, 'decline answer')
    await waitIdle(W.h, W.A, 'decline answer')
    const outD = await callTool(W.h, W.A, W.view, RAW.approval, withTask(answerArgs(RAW.approval, { worker: d.worker, request: d.request, ref: { cardId: cardD, questionId: qd } }), { taskId: T.A }))
    assert.equal(valueOf(outD, 'decline')?.ok, false, 'another option approves nothing')
    assert.deepEqual(answerCalls(W.fake).slice(answerCallsBefore).map((c) => [c.args?.approvalId, c.args?.answer?.decision]), [[d.request, C06.decision.reject]], 'no rejected attempt reached any answer tool on the connector')
  })

  test('C06-1 unclosed answer proves nothing: an Approve selection held in an unclosed round is refused with zero calls; after deck-close and admission it allows the matching request once', OPTIONS, async () => {
    const req = await ownRequest(T.A, W.A, 'unclosed')
    const qApprove = Q.approve
    const qOther = Q.second
    const cardId = await taskAsk(W.h, W.A, T.A, approvalForm(offerOf(req.request)))
    // An approval card has one question: another open card of the same round keeps it unclosed.
    const otherCard = await taskAsk(W.h, W.A, T.A, [{ id: qOther, question: marker('unclosed-other') }])
    const staged = await answerRoute(W.h, { sessionId: W.A, cardId, answers: [{ id: qApprove, selected: [C06.option.approve] }], close: false })
    assert.equal(staged.status, 200, 'staged: ' + json(staged.json))
    assert.equal(staged.json?.closed, false, 'the round stays open (another card pending)')
    assert.equal((await inputText(W.h, W.A)).includes(cardId), false, 'precondition: the unclosed answer was not admitted')
    const own = answerArgs(RAW.approval, { worker: req.worker, request: req.request, ref: { cardId, questionId: qApprove } })
    const before = await callTool(W.h, W.A, W.view, RAW.approval, withTask(own, { taskId: T.A }))
    assert.equal(valueOf(before, 'unclosed')?.ok, false, 'an unclosed answer proves nothing')
    assert.equal(approvalOf(W.fake, req.request).length, 0, 'nothing sent for the unclosed answer')
    const closed = await closeDeckRoute(W.h, W.A, staged.deckId)
    assert.equal(closed.status, 200, 'deck-close accepted: ' + json(closed.json))
    await waitAdmitted(W.h, W.A, cardId, 'closed answer')
    await waitIdle(W.h, W.A, 'closed answer')
    const allowed = await callTool(W.h, W.A, W.view, RAW.approval, withTask(own, { taskId: T.A }))
    assert.equal(valueOf(allowed, 'after close')?.ok, true, 'the closed and admitted answer allows: ' + json(allowed))
    assert.deepEqual(approvalOf(W.fake, req.request).map((c) => [W.fake.label, c.name, c.args]), [[W.fake.label, RAW.approval, stripped(own)]], 'one call on X once formally admitted')
    const taken = await W.h.call('call', { sessionId: W.A, name: 'ask_user_withdraw', via: 'definition', args: { taskId: T.A, cardId: otherCard } })
    assert.equal(taken.value?.ok, true, 'harness: the other card is taken back: ' + json(taken))
  })

  test('C06-1 a reject and an allow of a request assessed low never need a card proof: both are sent without userApproval, the reject without a risk', OPTIONS, async () => {
    const worker = workerId('not-high')
    await seedWork(W.h, T.A, W.view, worker)
    const low = requestId('low')
    const reject = requestId('reject')
    await raised(W.h, W.fake, W.A, { worker, approvalId: low, label: 'low', assessment: ASSESSED.low })
    await raised(W.h, W.fake, W.A, { worker, approvalId: reject, label: 'reject' })
    const lowArgs = answerArgs(RAW.approval, { worker, request: low, decision: C06.decision.allow, risk: C06.decision.low })
    const rejectArgs = answerArgs(RAW.approval, { worker, request: reject, decision: C06.decision.reject, risk: C06.decision.high })
    const outLow = await callTool(W.h, W.A, W.view, RAW.approval, withTask(lowArgs, { taskId: T.A }))
    assert.equal(valueOf(outLow, 'allow low')?.ok, true, 'allow low sent: ' + json(outLow))
    const outReject = await callTool(W.h, W.A, W.view, RAW.approval, withTask(rejectArgs, { taskId: T.A }))
    assert.equal(valueOf(outReject, 'reject high')?.ok, true, 'reject high sent: ' + json(outReject))
    assert.deepEqual(approvalOf(W.fake, low).map((c) => [W.fake.label, c.name, c.args]), [[W.fake.label, RAW.approval, lowArgs]], 'allow low reached X unchanged')
    assert.deepEqual(approvalOf(W.fake, reject).map((c) => [W.fake.label, c.name, c.args]), [[W.fake.label, RAW.approval, answerArgs(RAW.approval, { worker, request: reject, decision: C06.decision.reject, risk: null, reason: rejectArgs.answer.reason })]], 'the reject reached X without a risk')
  })

  test('C06-1 prompt_answer uses requestId from promptId: main\'s card bound to promptId is refused for another promptId, allows the bound prompt once without userApproval, a replay sends nothing; a task files no card for a prompt', OPTIONS, async () => {
    const worker = workerId('prompt')
    W.fake.box.workers.add(worker)
    const promptId = 'fbtest-prompt-' + worker
    const otherPrompt = 'fbtest-prompt-other-' + worker
    const qid = Q.approve
    for (const id of [promptId, otherPrompt]) W.fake.live.prompts.set(id, promptRow(worker, id))
    const cardId = await mainApproval(W.h, W.M, promptId)
    const sent = await answerRoute(W.h, { sessionId: W.M, cardId, answers: [{ id: qid, selected: [C06.option.approve] }] })
    assert.equal(sent.status, 200, 'main card answer accepted: ' + json(sent.json))
    await W.h.call('managerTurn')
    await waitAdmitted(W.h, W.M, cardId, 'main card answer')
    await waitCardRecord(W.home, cardId, (r) => (r.approvedIds ?? []).includes(qid), 'main card approved')
    const ref = { cardId, questionId: qid }
    const run = async (args) => {
      const out = await W.h.call('managerCall', { tool: nameOf(W.view, RAW.prompt), args })
      assert.ok(out.offered.includes(nameOf(W.view, RAW.prompt)), 'main sees prompt_answer')
      assert.equal(out.result?.isError ?? false, false, 'main prompt_answer answered: ' + json(out.result))
      return JSON.parse(out.result.text)
    }
    const wrong = await run(answerArgs(RAW.prompt, { worker, request: otherPrompt, ref }))
    assert.deepEqual(refusalOf(wrong), { ok: false, code: C.approvalOtherRequest }, 'changed promptId refused: ' + json(wrong))
    assert.equal(promptOf(W.fake, otherPrompt).length, 0, 'nothing sent for the changed promptId')
    const own = answerArgs(RAW.prompt, { worker, request: promptId, ref })
    const ok = await run(own)
    assert.equal(ok?.ok, true, 'the matching promptId is allowed: ' + json(ok))
    assert.deepEqual(promptOf(W.fake, promptId).map((c) => [W.fake.label, c.name, c.args]), [[W.fake.label, RAW.prompt, stripped(own)]], 'one prompt_answer on X with userApproval stripped')
    const replay = await run(own)
    assert.equal(replay?.ok, false, 'a replay is refused (the prompt is over)')
    W.fake.live.prompts.set(promptId, promptRow(worker, promptId))
    assert.deepEqual(refusalOf(await run(own)), { ok: false, code: C.approvalUsed }, 'were it shown again, the proof is used')
    assert.equal(promptOf(W.fake, promptId).length, 1, 'replay sent nothing')
    // Cross-role: prompts are main's only, so a task's card is no way to main's proof.
    const taskPrompt = 'fbtest-prompt-task-' + worker
    W.fake.live.prompts.set(taskPrompt, promptRow(worker, taskPrompt))
    const out = await W.h.call('call', { sessionId: W.A, name: 'ask_user', via: 'definition', args: { taskId: T.A, ...approvalForm(taskPrompt) } })
    assert.equal(out.threw, true, 'a task files no card for a prompt: ' + json(out))
    assert.equal(promptOf(W.fake, taskPrompt).length, 0, 'nothing sent')
  })
})

describe('C06-2 concurrent high-risk allows and restart replay of one approval proof', () => {
  const W = { home: newHome(C06.tempPrefix + 'restart') }
  before(async () => {
    W.h = await boot(W.home)
    W.M = (await W.h.call('ensure')).id
    assert.deepEqual(await W.h.call('w03PortRegister', { kind: 'full' }), { ok: true })
    await W.h.call('w03WatchStart')
    W.fake = await fakeTarget('fbtest-c06-restart-x')
    W.view = await connect(W.h, W.fake)
    W.A = await createTask(W.h, T.A)
    W.B = await createTask(W.h, T.B)
    for (const s of [W.A, W.B]) await waitTaskTools(W.h, s, W.view)
  })
  after(async () => {
    try { await W.h?.stop() } finally { await W.fake?.stop().catch(() => {}); removeHome(W.home, C06.tempPrefix + 'restart') }
  })

  test('C06-2 two concurrent submissions with one proof: exactly one effective connector allow; after restart the question record is still consumed and a replay (same or fresh request) sends nothing', OPTIONS, async () => {
    const worker = workerId('restart')
    await seedWork(W.h, T.A, W.view, worker)
    const request = requestId('restart')
    await raised(W.h, W.fake, W.A, { worker, approvalId: request, label: 'restart' })
    const qid = Q.approve
    const cardId = await taskAsk(W.h, W.A, T.A, approvalForm(offerOf(request)))
    const answered = await answerRoute(W.h, { sessionId: W.A, cardId, answers: [{ id: qid, selected: [C06.option.approve] }] })
    assert.equal(answered.status, 200, 'answer accepted: ' + json(answered.json))
    await waitAdmitted(W.h, W.A, cardId, 'restart card answer')
    await waitIdle(W.h, W.A, 'restart card answer')
    await waitCardRecord(W.home, cardId, (r) => (r.approvedIds ?? []).includes(qid), 'approved before allow')
    const ref = { cardId, questionId: qid }
    const args = withTask(answerArgs(RAW.approval, { worker, request, ref }), { taskId: T.A })
    const hold = Promise.withResolvers()
    W.fake.box.script.hold = hold
    const first = callTool(W.h, W.A, W.view, RAW.approval, args)
    assert.ok(await until(() => approvalOf(W.fake, request).length === 1, C06.budget.turnMs, C06.budget.pollMs), 'the first submission reached the connector and is held there')
    const second = await callTool(W.h, W.A, W.view, RAW.approval, args)
    assert.deepEqual(refusalOf(valueOf(second, 'concurrent second')), { ok: false, code: C.approvalUsed }, 'the concurrent second submission is refused as used')
    assert.equal(approvalOf(W.fake, request).length, 1, 'the second submission sent nothing')
    hold.resolve()
    const firstOut = await first
    assert.equal(valueOf(firstOut, 'first submission')?.ok, true, 'the first submission succeeds: ' + json(firstOut))
    const sent = approvalOf(W.fake, request)
    assert.deepEqual(sent.map((c) => [W.fake.label, c.name, c.args]), [[W.fake.label, RAW.approval, stripped(args)]], 'exactly one effective allow reached target X, stripped')
    await quiet([W.fake])
    const consumedBefore = await waitCardRecord(W.home, cardId, (r) => Array.isArray(r.usedApprovalIds) && r.usedApprovalIds.includes(qid), 'consumed before restart')
    assert.ok(consumedBefore.approvedIds.includes(qid), 'approvedIds kept')
    // Restart on the same home: the DSH host process is new; only the persisted files survive.
    await W.h.stop()
    W.h = await boot(W.home)
    W.M = (await W.h.call('ensure')).id
    assert.deepEqual(await W.h.call('w03PortRegister', { kind: 'full' }), { ok: true })
    await W.h.call('w03WatchStart')
    W.view = await ensureTarget(W.h, W.fake, W.view)
    W.A = await createTask(W.h, T.A)
    W.B = await createTask(W.h, T.B)
    for (const s of [W.A, W.B]) await waitTaskTools(W.h, s, W.view)
    const recordsAfter = await readCardRecords(W.home, cardId)
    assert.ok(recordsAfter.some((r) => Array.isArray(r.usedApprovalIds) && r.usedApprovalIds.includes(qid)), 'after restart the persisted card record still shows the question consumed: ' + json(recordsAfter))
    assert.ok(recordsAfter.some((r) => (r.approvedIds ?? []).includes(qid)), 'after restart the approved record remains')
    // Literal replay of the same allow after restart: refused, no new connector call.
    const replay = await callTool(W.h, W.A, W.view, RAW.approval, args)
    assert.equal(valueOf(replay, 'literal replay after restart')?.ok, false, 'replay after restart is refused')
    assert.equal(approvalOf(W.fake, request).length, 1, 'literal replay after restart sent nothing (total calls for the request still one)')
    // A fresh pending request of the same task citing the old proof reaches the proof check and is refused as used.
    const worker2 = workerId('restart-after')
    await seedWork(W.h, T.A, W.view, worker2)
    const request2 = requestId('restart-after')
    await raised(W.h, W.fake, W.A, { worker: worker2, approvalId: request2, label: 'after restart' })
    const fresh = await callTool(W.h, W.A, W.view, RAW.approval, withTask(answerArgs(RAW.approval, { worker: worker2, request: request2, ref }), { taskId: T.A }))
    const freshValue = valueOf(fresh, 'old proof on a fresh request after restart')
    assert.equal(freshValue?.ok, false, 'the persisted consumed proof stays spent: ' + json(freshValue))
    assert.ok([C.approvalUsed, C.approvalUnknown, C.approvalOtherRequest].includes(freshValue?.code), 'refused as a proof failure: ' + json(freshValue))
    assert.equal(approvalOf(W.fake, request2).length, 0, 'the fresh request sent nothing')
    assert.equal(approvalOf(W.fake, request).length, 1, 'total allows for the proof across concurrent submissions and restart: one')
  })
})

describe('C06-2 error distinction: not-accepted send gives proof back; may-have-reached keeps it spent', () => {
  const W = { home: newHome(C06.tempPrefix + 'errors') }
  before(async () => {
    W.h = await boot(W.home)
    W.M = (await W.h.call('ensure')).id
    assert.deepEqual(await W.h.call('w03PortRegister', { kind: 'full' }), { ok: true })
    await W.h.call('w03WatchStart')
    W.fake = await fakeTarget('fbtest-c06-err-x')
    W.view = await connect(W.h, W.fake)
    W.A = await createTask(W.h, T.A)
    await waitTaskTools(W.h, W.A, W.view)
  })
  after(async () => {
    try { await W.h?.stop() } finally { await W.fake?.stop().catch(() => {}); removeHome(W.home, C06.tempPrefix + 'errors') }
  })

  async function approvedFor(label) {
    const worker = workerId(label)
    await seedWork(W.h, T.A, W.view, worker)
    const request = requestId(label)
    await raised(W.h, W.fake, W.A, { worker, approvalId: request, label })
    const qid = Q.approve
    const cardId = await taskAsk(W.h, W.A, T.A, approvalForm(offerOf(request)))
    const answered = await answerRoute(W.h, { sessionId: W.A, cardId, answers: [{ id: qid, selected: [C06.option.approve] }] })
    assert.equal(answered.status, 200, label + ': answer accepted: ' + json(answered.json))
    await waitAdmitted(W.h, W.A, cardId, label + ' answer')
    await waitIdle(W.h, W.A, label + ' answer')
    await waitCardRecord(W.home, cardId, (r) => (r.approvedIds ?? []).includes(qid), label + ' approved')
    return { worker, request, cardId, qid, args: withTask(answerArgs(RAW.approval, { worker, request, ref: { cardId, questionId: qid } }), { taskId: T.A }) }
  }

  test('C06-2 explicit connector refusal before acceptance returns the proof: the retry is sent and accepted, the persisted record is not consumed by the refusal, and a third attempt is used', OPTIONS, async () => {
    const p = await approvedFor('refused')
    W.fake.box.script.refuse = C.expired
    const first = await callTool(W.h, W.A, W.view, RAW.approval, p.args)
    assert.deepEqual(refusalOf(valueOf(first, 'connector refusal')), { ok: false, code: C.expired }, 'connector refused the allow')
    assert.equal(approvalOf(W.fake, p.request).length, 1, 'first attempt reached the connector once')
    const records = await readCardRecords(W.home, p.cardId)
    assert.equal(records.some((r) => (r.usedApprovalIds ?? []).includes(p.qid)), false, 'the explicitly not-accepted send gave the proof back: ' + json(records))
    const retry = await callTool(W.h, W.A, W.view, RAW.approval, p.args)
    assert.equal(valueOf(retry, 'retry after refusal')?.ok, true, 'the retry is sent and accepted: ' + json(retry))
    const sent = approvalOf(W.fake, p.request)
    assert.deepEqual(sent.map((c) => [W.fake.label, c.name, c.args]), [[W.fake.label, RAW.approval, stripped(p.args)], [W.fake.label, RAW.approval, stripped(p.args)]], 'two connector calls for request on X: refusal then accepted retry')
    await quiet([W.fake])
    await waitCardRecord(W.home, p.cardId, (r) => (r.usedApprovalIds ?? []).includes(p.qid), 'consumed after accepted retry')
    const third = await callTool(W.h, W.A, W.view, RAW.approval, p.args)
    assert.deepEqual(refusalOf(valueOf(third, 'third attempt')), { ok: false, code: C.alreadySettled }, 'the retry consumed the proof (a third attempt is refused)')
    assert.equal(approvalOf(W.fake, p.request).length, 2, 'third attempt sent nothing')
  })

  test('C06-2 send that may have reached the connector keeps the proof spent: a dropped in-flight allow answers may-have-reached, the persisted record is consumed, and the retry is user-approval-used with no second send', OPTIONS, async () => {
    const p = await approvedFor('maybe')
    const hold = Promise.withResolvers()
    W.fake.box.script.hold = hold
    const pending = callTool(W.h, W.A, W.view, RAW.approval, p.args)
    assert.ok(await until(() => approvalOf(W.fake, p.request).length === 1, C06.budget.turnMs, C06.budget.pollMs), 'the allow reached the connector and is held before its answer')
    await waitCardRecord(W.home, p.cardId, (r) => (r.usedApprovalIds ?? []).includes(p.qid), 'spent before send')
    // The connection dies after the request reached the connector: the call may have been accepted.
    const row = structuredClone(W.fake.live.rows.get(p.request))
    await W.fake.drop()
    const first = await pending
    const value = valueOf(first, 'maybe-sent allow')
    assert.equal(value?.ok, false, 'the uncertain send did not report acceptance: ' + json(value))
    assert.equal(value?.code, C.operationFailed, 'operation-failed: ' + json(value))
    assert.match(String(value?.message ?? ''), /may have reached the connector/i, 'may-have-reached wording: ' + json(value))
    hold.resolve()
    await W.fake.restore()
    // Let the target reconnect before retrying so a wrongly given-back proof would really be sent.
    W.view = await ensureTarget(W.h, W.fake, W.view)
    // The worst case for the proof: the request is still open there.
    W.fake.live.rows.set(p.request, row)
    const retry = await callTool(W.h, W.A, W.view, RAW.approval, p.args)
    assert.deepEqual(refusalOf(valueOf(retry, 'retry after uncertain send')), { ok: false, code: C.approvalUsed }, 'the proof stays spent after an uncertain send')
    assert.equal(approvalOf(W.fake, p.request).length, 1, 'no second connector send after an uncertain failure')
    assert.ok((await readCardRecords(W.home, p.cardId)).some((r) => (r.usedApprovalIds ?? []).includes(p.qid)), 'persisted record keeps the question consumed')
  })
})

describe('C06-1 undelivered card answer proves nothing', () => {
  const W = { home: newHome(C06.tempPrefix + 'undelivered') }
  before(async () => {
    W.h = await boot(W.home)
    W.M = (await W.h.call('ensure')).id
    assert.deepEqual(await W.h.call('w03PortRegister', { kind: 'full' }), { ok: true })
    await W.h.call('w03WatchStart')
    W.fake = await fakeTarget('fbtest-c06-undelivered-x')
    W.view = await connect(W.h, W.fake)
    await waitOffered(W.h, W.view)
    W.A = await createTask(W.h, T.A)
    await waitTaskTools(W.h, W.A, W.view)
  })
  after(async () => {
    try { await W.h?.stop() } finally { await W.fake?.stop().catch(() => {}); removeHome(W.home, C06.tempPrefix + 'undelivered') }
  })

  test('C06-1 undelivered answer proves nothing: a closed answer queued while task A is busy is refused with zero connector calls while not yet admitted', OPTIONS, async () => {
    const worker = workerId('undelivered')
    await seedWork(W.h, T.A, W.view, worker)
    const request = requestId('undelivered')
    await raised(W.h, W.fake, W.A, { worker, approvalId: request, label: 'undelivered' })
    const qApprove = Q.approve
    const cardId = await taskAsk(W.h, W.A, T.A, approvalForm(offerOf(request)))
    await W.h.call('startTurn', { sessionId: W.A, holdAt: 1, text: marker('busy-turn') })
    const held = await until(async () => W.h.call('held', { sessionId: W.A }), C06.budget.idleMs, C06.budget.pollMs)
    assert.ok(held, 'harness: task A turn held at its model request')
    const sent = await answerRoute(W.h, { sessionId: W.A, cardId, answers: [{ id: qApprove, selected: [C06.option.approve] }] })
    assert.equal(sent.status, 200, 'answer accepted: ' + json(sent.json))
    assert.equal(sent.closed, true, 'single-question round closed/sent')
    // The answer is queued but not admitted while the turn is held at its model request.
    await new Promise((resolve) => setTimeout(resolve, 600))
    assert.equal((await inputText(W.h, W.A)).includes(cardId), false, 'precondition: answer not yet admitted while held')
    const own = answerArgs(RAW.approval, { worker, request, ref: { cardId, questionId: qApprove } })
    const before = await callTool(W.h, W.A, W.view, RAW.approval, withTask(own, { taskId: T.A }))
    assert.equal(valueOf(before, 'undelivered')?.ok, false, 'an undelivered answer proves nothing')
    assert.equal(approvalOf(W.fake, request).length, 0, 'nothing sent for the undelivered answer')
    // Let the held turn go; the suite teardown stops the throwaway DSH host.
    await W.h.call('release', { sessionId: W.A })
  })
})