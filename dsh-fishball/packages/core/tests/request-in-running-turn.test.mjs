/**
 * A work session's request reaches its task inside the task's running turn; everything else still waits for the turn's end. Black box
 * over a booted core with real turns: the scripted model calls a gated slow tool step after step (./request-in-running-turn/).
 * Written from the requirement (R1–R7) alone.
 *
 * Techniques: use cases RT-UC (request → answered; request → card → allow → answered, in one turn), decision table RT-DT (what arrives x
 * whose turn runs → in the turn or after it), state transitions RT-ST (how the turn goes on before the request was admitted: ends, is stopped).
 */
import assert from 'node:assert/strict'
import { after, before, test } from 'node:test'
import * as K1 from 'fishball-test-helpers/connector-contract/mcp-schema'
import { sleep, until } from 'fishball-test-helpers/wait'
import { CARD, allowed } from './asks/approval-port.mjs'
import { frame } from './c06/fixture.mjs'
import { HARNESS, json, messageEvent, nameOf, offerEvent, recordedWhere, requestId, resultEvent } from './project/ps1-worker/fixture.mjs'
import { PACE, RUNNING, delivered, runningTurn, runningWorld } from './request-in-running-turn/fixture.mjs'
import { REASON, argsOf, file, post } from './support/approval-cards.mjs'
import { ASSESSED } from './support/live-requests.mjs'

const E = K1.EVENT_TYPE
const D = K1.APPROVAL_DECISION
const { low: LOW, high: HIGH } = K1.RISK
const TIMED = Object.freeze({ timeout: 180_000 })
const ASK = 'ask_user'
const IN_TURN = 'was not admitted while the task\'s turn was running'

let w
before(async () => { w = await runningWorld('running_turn') })
after(() => w?.stop())

const task = (name) => w.task(name, [ASK, nameOf(w.x, K1.TOOL.approvalAnswer), nameOf(w.x, K1.TOOL.questionAnswer)])
/** `event` arrives and core has put it on `asker`'s lane. */
async function arrives(asker, event) {
  w.fake.enqueue(event)
  await recordedWhere(w.h, event.eventId, asker.taskId === undefined ? w.on.main : w.on.task(asker.sessionId), 'harness: routed')
}
/** An offer of a fresh worker of `asker` arrives; answers the request. */
async function asks(asker, type = E.permission, assessment = ASSESSED.low) {
  const sessionId = await w.worker(asker)
  const event = offerEvent(w.fake, type, { worker: sessionId, approvalId: requestId('running'), assessment })
  const { offerId, approvalId } = event.payload
  if (type === E.question) w.fake.box.requests.set(sessionId, [event.payload])
  await arrives(asker, event)
  return { sessionId, requestId: approvalId, offerId, ref: offerId, event }
}
/** `needle` is admitted once in the running turn, and the model reads `text` in its next request. */
async function inTurn(turn, needle, text, note) {
  assert.deepEqual(await turn.goOn(needle), [{ started: turn.nth, ended: turn.nth - 1 }], note + ' ' + IN_TURN + ' (' + PACE.maxSteps + ' steps)')
  assert.ok((await w.requests(turn.sessionId)).at(-1).texts.includes(text), note + ' is in the model\'s next request')
}
/** The turn is over: each needle was admitted that one time only and no other turn started. */
async function onlyInTurn(turn, ...needles) {
  await turn.end()
  for (const needle of needles) assert.deepEqual(await w.admissions(turn.sessionId, needle), { turns: { started: turn.nth, ended: turn.nth }, items: [{ started: turn.nth, ended: turn.nth - 1 }] }, 'once, and no turn to deliver it again: ' + needle)
}
/** What reached the target as answers of `request` through `tool`. */
const answersOf = (request, tool = K1.TOOL.approvalAnswer) => w.fake.callsOf(tool).filter(({ args }) => [args.approvalId, args.questionId].includes(request.requestId)).map(({ args }) => args)
const toolCall = ({ taskId }, tool, args) => ({ tool: tool === ASK ? ASK : nameOf(w.x, tool), args: { ...args, taskId } })
const cardsOf = async ({ sessionId }) => (await frame(w.h)).cards.filter((card) => card.sessionId === sessionId)

// ============================================================================ a task's request, in its running turn (R1, R2, R3)
test('RT-DT-01 a permission offer × a task\'s turn running → admitted in that turn at a later step; unanswered, it does not come again after the turn (R1, R2)', TIMED, async () => {
  const me = await task('offer')
  const turn = await runningTurn(w, me)
  const request = await asks(me)
  await inTurn(turn, request.event.eventId, request.requestId, 'the permission offer')
  await onlyInTurn(turn, request.event.eventId)
})
test('RT-DT-02 a question offer × a task\'s turn running → admitted in that turn at a later step, once (R1, R2)', TIMED, async () => {
  const me = await task('question')
  const turn = await runningTurn(w, me)
  const request = await asks(me, E.question)
  await inTurn(turn, request.event.eventId, request.requestId, 'the question offer')
  await onlyInTurn(turn, request.event.eventId)
})
test('RT-UC-01 a low-risk request → the model answers it in the same turn: the target gets exactly one answer, before the turn ends (R1–R3)', TIMED, async () => {
  const me = await task('low')
  const turn = await runningTurn(w, me)
  const request = await asks(me)
  await inTurn(turn, request.event.eventId, request.requestId, 'the low-risk request')
  await turn.step(toolCall(me, K1.TOOL.approvalAnswer, argsOf(request, D.allow, LOW)))
  assert.deepEqual(answersOf(request), [argsOf(request, D.allow, LOW)], 'answered in the turn')
  await onlyInTurn(turn, request.event.eventId)
  assert.equal(answersOf(request).length, 1, 'answered once')
})
test('RT-UC-02 a high-risk request → the model files its card, the owner\'s allow comes into the same turn once, and the model\'s allow reaches the target once, before the turn ends (R1–R3)', TIMED, async () => {
  const me = await task('high')
  const turn = await runningTurn(w, me)
  const request = await asks(me, E.permission, ASSESSED.high)
  await inTurn(turn, request.event.eventId, request.requestId, 'the high-risk request')
  await turn.step(toolCall(me, ASK, { approval: { requestRef: request.ref, reason: REASON } }))
  const [card, ...more] = await cardsOf(me)
  assert.deepEqual([card?.approval?.requestId, more], [request.requestId, []], 'the owner is asked while the turn runs')
  await allowsInTurn(me, turn, request, card.cardId)
  await onlyInTurn(turn, request.event.eventId, card.cardId)
  assert.equal(answersOf(request).length, 1, 'answered once')
})
test('RT-UC-03 a card filed before the turn × the owner allows it while the task\'s next turn runs → the allow comes into that turn once and the request is answered in it (R3)', TIMED, async () => {
  const me = await task('allow')
  const request = await asks(me, E.permission, ASSESSED.high)
  await delivered(w, me, request.event.eventId)
  const cardId = await file(w, me, request)
  const turn = await runningTurn(w, me)
  await allowsInTurn(me, turn, request, cardId)
  await onlyInTurn(turn, cardId)
  assert.equal(answersOf(request).length, 1, 'answered once')
})
/** The owner allows the card; the running turn gets it and the model passes the allow on. */
async function allowsInTurn(me, turn, request, cardId) {
  const { json: sent } = await post(w, me, cardId, allowed())
  assert.equal(sent?.ok, true, 'the allow is taken: ' + json(sent))
  await inTurn(turn, cardId, cardId, 'the owner\'s allow')
  await turn.step(toolCall(me, K1.TOOL.approvalAnswer, { ...argsOf(request, D.allow), userApproval: { cardId, questionId: CARD.questionId } }))
  assert.deepEqual(answersOf(request), [argsOf(request, D.allow, HIGH)], 'answered in the turn')
}

// ============================================================================ what still waits for the turn's end (R4, R5)
const PLAIN = Object.freeze({ 'a work result': (worker) => resultEvent(w.fake, { worker }), 'a plain message': (worker) => messageEvent(w.fake, { worker }) })
/** `needle` stays out of the running turn for `PACE.plainSteps` steps, and is admitted once after it. */
async function waitsForTheEnd(turn, needle) {
  assert.deepEqual(await turn.goOn(needle, PACE.plainSteps), [], 'not in the running turn')
  await turn.end()
  const { items } = await delivered(w, turn, needle)
  assert.deepEqual(items.map(({ ended }) => ended), [turn.nth], 'once, after the turn')
}
for (const [i, [what, event]] of Object.entries(PLAIN).entries()) test('RT-DT-0' + (3 + i) + ' ' + what + ' × a task\'s turn running → not in that turn; after it, once (R4)', TIMED, async () => {
  const me = await task('plain' + i)
  const worker = await w.worker(me)
  const turn = await runningTurn(w, me)
  const arriving = event(worker)
  await arrives(me, arriving)
  await waitsForTheEnd(turn, arriving.eventId)
})
test('RT-DT-05 a request of a worker no task holds × main\'s turn running → not in that turn; after it, once (R5)', TIMED, async () => {
  const me = { sessionId: w.main }
  const turn = await runningTurn(w, me)
  const request = await asks(me)
  await waitsForTheEnd(turn, request.event.eventId)
})

// ============================================================================ the turn goes no further before the request is in it (R6, R7)
test('RT-ST-01 running → the request arrives during the turn\'s last model request → the turn ends → delivered after that reply, once (R6)', TIMED, async () => {
  const me = await task('ends')
  await w.h.call('startTurn', { sessionId: me.sessionId, scripts: [[{ text: RUNNING.final }]], holdAt: 1 })
  assert.ok(await until(() => w.h.call('held', { sessionId: me.sessionId }), PACE.turnMs, HARNESS.budget.pollMs), 'harness: the model is answering')
  const seen = (await w.requests(me.sessionId)).length
  const request = await asks(me)
  await sleep(HARNESS.budget.settleMs)
  assert.deepEqual((await w.admissions(me.sessionId, request.event.eventId)).items, [], 'not before the reply')
  await w.h.call('ps1wRelease', { sessionId: me.sessionId })
  const { items } = await delivered(w, me, request.event.eventId)
  assert.equal(items.length, 1, 'once: ' + json(items))
  const [last, next] = (await w.requests(me.sessionId)).slice(seen)
  assert.deepEqual([last.texts.includes(request.requestId), next?.texts.includes(request.requestId)], [false, true], 'the model reads it after that reply')
})
test('RT-ST-02 running → the request arrives while the slow tool runs → the user stops the turn → delivered, once (R7)', TIMED, async () => {
  const me = await task('stopped')
  const turn = await runningTurn(w, me)
  const request = await asks(me)
  await sleep(HARNESS.budget.settleMs)
  assert.deepEqual((await w.admissions(me.sessionId, request.event.eventId)).items, [], 'harness: not admitted yet')
  await w.h.call('stopTurn', { sessionId: me.sessionId })
  await turn.over()
  const { items } = await delivered(w, me, request.event.eventId)
  assert.deepEqual(items.map(({ ended }) => ended), [turn.nth], 'once, after the stopped turn: ' + json(items))
  assert.ok((await w.requests(me.sessionId)).at(-1).texts.includes(request.requestId), 'the model reads it')
})
