/**
 * Approval cards in a booted core (SPEC B): raising a request on a fake target, filing its card through the real ask_user, the owner's
 * answer through the real route, and the issuer's own answer tool with what reached the target. `w` is ../project/ps1-worker/lanes.mjs's
 * world; an asker is `{sessionId}` (main, a Project) or `{sessionId, taskId}` (a task). Harness only.
 */
import assert from 'node:assert/strict'
import * as K1 from 'fishball-test-helpers/connector-contract/mcp-schema'
import { until } from 'fishball-test-helpers/wait'
import { answerRoute, frame, waitAdmitted, waitIdle } from '../c06/fixture.mjs'
import { HARNESS, admittedAll, json, nameOf, observed, offerEvent, recordedWhere, requestId } from '../project/ps1-worker/fixture.mjs'
import { CARD, allowed, rejected } from '../asks/approval-port.mjs'
import { ASSESSED, promptRow } from './live-requests.mjs'

const OFFER = K1.TOOL.approvalAnswer
const PROMPT = K1.TOOL.promptAnswer
const D = K1.APPROVAL_DECISION
export const REASON = 'FBTEST needed for the report'
const SETTING = Object.freeze(['approvals', 'highRiskNeedsUser'])

/** Raises a permission of `worker` assessed `assessment` and waits until core recorded it on `lane`; answers the request. */
export async function raise(w, worker, lane, { assessment = ASSESSED.high, revision, approvalId = requestId('card'), title, marks, fake = w.fake } = {}) {
  const event = offerEvent(fake, K1.EVENT_TYPE.permission, { worker, approvalId, revision, title, assessment, marks })
  fake.enqueue(event)
  if (lane) await recordedWhere(w.h, event.eventId, lane, 'the request')
  if (lane === w.on.main) {
    // A call main's model makes (`decide` with `model`) must not meet the turn this request wakes.
    await admittedAll(w.h, w.main, [event.eventId], 'main is handed the request')
    await waitIdle(w.h, w.main, 'the request')
  }
  return { sessionId: worker, requestId: approvalId, offerId: event.payload.offerId, ref: event.payload.offerId, event, fake }
}
/** Shows a prompt of `worker` in the target's own DSH. */
export function prompt(w, worker, { assessment = ASSESSED.high, more, fake = w.fake } = {}) {
  const id = 'fbtest-prompt-' + requestId('p')
  fake.live.prompts.set(id, promptRow(worker, id, assessment, more))
  return { sessionId: worker, requestId: id, ref: id, fake }
}
export const listed = async (w, cardId) => (await frame(w.h)).cards.find((card) => card.cardId === cardId)
/** ask_user's approval form by `asker`; answers what the call gave. */
export const fileRaw = (w, { sessionId, taskId }, input) => w.h.call('call', { sessionId, name: 'ask_user', via: 'definition', args: { ...input, ...(taskId === undefined ? {} : { taskId }) } })
export async function file(w, asker, { ref }, reason = REASON) {
  const out = await fileRaw(w, asker, { approval: { requestRef: ref, reason } })
  assert.equal(typeof out.value?.cardId, 'string', 'the card is filed: ' + json(out))
  return out.value.cardId
}
/** The card is refused: the call throws and the owner's cards are as before. */
export async function notFiled(w, asker, { ref }, note) {
  const cards = async () => (await frame(w.h)).cards.map(({ cardId }) => cardId)
  const before = await cards()
  const out = await fileRaw(w, asker, { approval: { requestRef: ref, reason: REASON } })
  assert.equal(out.threw, true, note + ': the call throws: ' + json(out))
  assert.deepEqual(await cards(), before, note + ': no card')
}
/** The owner's one answer to a card of `asker` through the real route; answers {status, json}. `more`: answerRoute's (close). */
export const post = (w, { sessionId }, cardId, answer, more) => answerRoute(w.h, { sessionId, cardId, answers: [answer], asSent: true, ...more })
/** post's body only. */
export const send = async (w, asker, cardId, answer) => (await post(w, asker, cardId, answer)).json
/** The owner allows the card and its issuer has taken the answer in; answers the proof. */
export async function allow(w, asker, cardId, note) {
  const out = await send(w, asker, cardId, allowed(note))
  assert.equal(out?.ok, true, 'the allow is taken: ' + json(out))
  await waitAdmitted(w.h, asker.sessionId, cardId, 'the allow')
  await waitIdle(w.h, asker.sessionId, 'the allow')
  return { cardId, questionId: CARD.questionId }
}
/** The owner rejects the card with `text`; answers what reached `fake` as answers of permissions and prompts, without any tool call. */
export async function reject(w, asker, cardId, text, fake = w.fake) {
  const { result, calls } = await observed([fake], () => send(w, asker, cardId, rejected(text)))
  assert.equal(result?.ok, true, 'the reject is taken: ' + json(result))
  return answersIn(calls)
}
const answersIn = (calls) => calls.filter(({ name }) => name === OFFER || name === PROMPT).map(({ name, args }) => ({ name, args }))

/** The connector's arguments of one decision about `request`. */
export function argsOf(request, decision, risk, reason = 'FBTEST why') {
  const answer = { decision, ...(risk === undefined ? {} : { risk }), reason, ...(decision === D.grant ? { grant: { kind: 'exact', expiresAt: request.at ??= Date.now() + 600_000 } } : {}) }
  return request.offerId === undefined ? { sessionId: request.sessionId, promptId: request.requestId, ...answer }
    : { sessionId: request.sessionId, approvalId: request.requestId, offerId: request.offerId, answer }
}
const toolOf = (request) => (request.offerId === undefined ? PROMPT : OFFER)
/**
 * `asker`'s own answer tool on `view`; answers {value, sent}: its answer and what reached any of `fakes`. `model`: main's model
 * calls it in a turn of its own, through DSH's own argument checks; otherwise the tool's definition is called, which no other turn
 * of that Session (a reminder, say) can get in the way of.
 */
export async function decide(w, asker, request, args, { view = w.x, fakes = [w.fake], model = false } = {}) {
  const name = nameOf(view, toolOf(request))
  const { result, calls } = await observed(fakes, () => (model ? w.h.call('managerCall', { tool: name, args })
    : w.h.call('call', { sessionId: asker.sessionId, name, via: 'definition', args: { ...args, ...(asker.taskId === undefined ? {} : { taskId: asker.taskId }) } })))
  let value
  try { value = model ? JSON.parse(result.result.text) : result.value } catch { value = undefined }
  assert.ok(value, 'harness: answered: ' + json(result))
  return { value, sent: answersIn(calls) }
}
/** The decision is refused (`code` when given) and nothing reaches a target. */
export async function refuses(w, asker, request, args, code, note, where) {
  const { value, sent } = await decide(w, asker, request, args, where)
  assert.equal(value.ok, false, note + ': ' + json(value))
  if (code !== undefined) assert.equal(value.code, code, note + ': ' + json(value))
  assert.deepEqual(sent, [], note + ': nothing sent')
}
/** The decision reaches the target exactly once as `expected`. */
export async function passes(w, asker, request, args, expected, note, where) {
  const { value, sent } = await decide(w, asker, request, args, where)
  assert.equal(value.ok, true, note + ': ' + json(value))
  assert.deepEqual(sent, [{ name: toolOf(request), args: expected }], note)
}
/** Runs `work` with approvals.highRiskNeedsUser off, then on again. */
export async function switchedOff(w, work) {
  const set = async (value) => assert.deepEqual(await w.h.call('mutate', { ns: 'fishball-core', ops: [{ op: 'set', path: [...SETTING], value }] }), { ok: true }, 'harness: the setting')
  await set(false)
  try { return await work() } finally { await set(true) }
}
/** Waits until `sessionId`'s card lists `unavailable` as `reason` in frames read anew. */
export async function unavailable(w, cardId, reason, note) {
  let approval
  const ok = await until(async () => { approval = (await listed(w, cardId))?.approval; return approval?.unavailable === reason }, HARNESS.budget.routeMs, HARNESS.budget.pollMs)
  assert.ok(ok, note + ': listed as ' + reason + ': ' + json(approval))
}
