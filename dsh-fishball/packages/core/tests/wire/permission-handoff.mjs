/**
 * NO-DIRECT-TO-USER part 2 (the user, 2026-11-30, final: "Do not allow cards to go directly to the user.
 * Managed sessions' questions can only go to Fishball. Only Fishball may ask the user."), R2 at system
 * level: one real standalone Fishball DSH and fake target DSHs (wire/world.mjs).
 * - PERMISSION-NODIRECT: a polled permission offer (with or without the removed autoEscalatePermissions
 *   flag) and a `permission-escalated` notice never add a card or a notice; at a Fishball turn end
 *   nothing calls approval_answer (no escalate); the offers still reach Fishball's conversation, and
 *   Fishball's own target approval_answer still reaches the target unchanged.
 * - MANAGED-WITHDRAW-DT-01, NOTICE-SYS-01 (kept): a managed question is never a card; Fishball's own
 *   ask_user is announced once per target.
 * The implementation was not read; only public surfaces (routes, the manager's tools, the fakes' calls).
 */
import { submission } from '../asks/submission.mjs'
import assert from 'node:assert/strict'
import { createHash } from 'node:crypto'
import { caseTest } from 'fishball-test-helpers/cases'
import { setTimeout as sleep } from 'node:timers/promises'
import * as K1 from 'fishball-test-helpers/connector-contract/mcp-schema'
import { until } from 'fishball-test-helpers/wait'
import { FAKE_DSH } from 'fishball-test-helpers/fake-connector'
import { C, MULTI } from './constants.mjs'
import { multiWorld } from './world.mjs'
import { askToolNameOf, connectorTools, toolNameOf } from '../support/targets-oracle.mjs'

const id = 'PERMISSION-NODIRECT'

const HANDOFF = Object.freeze({
  /** The removed connector words (R1), which an old or foreign connector may still send. */
  noticeCode: 'permission-escalated', autoEscalate: 'autoEscalatePermissions', escalate: 'escalate',
  notify: 'embed-ui.notify', signal: 'embed-ui.attention.signal',
  noticeText: 'This permission needs your decision.', reason: 'Not needed for this task.',
  /** The user's notice forms (2026-11-29). */
  several: (count) => 'Fishball: ' + count + ' questions need your answer',
  office: 'Office DSH', lab: 'Lab DSH',
  eventPrefix: 'fbtest-handoff-event-', approvalPrefix: 'fbtest-handoff-approval-',
  digestAlgorithm: 'sha256', digestEncoding: 'hex', settledMs: 8000,
  wake: Object.freeze({ set: 'set', window: ['wake', 'quietWindowSeconds'], deferredSeconds: 120 }),
})
const { EVENT_TYPE: EVENT, TOOL, APPROVAL_DECISION: DECISION, RISK } = K1
const testOptions = { timeout: C.budget.boot + C.budget.call }
const standalone = multiWorld()
const notifyTool = {
  name: HANDOFF.notify, description: 'Show a notice to the user.',
  inputSchema: {
    type: 'object', required: ['message'], additionalProperties: false,
    properties: { message: { type: 'string' }, important: { type: 'boolean' } },
  },
}
const signalTool = {
  name: HANDOFF.signal, description: 'Light the sidebar indicator.',
  inputSchema: { type: 'object', properties: { important: { type: 'boolean' } } },
}
const tools = [...connectorTools(K1.TOOLS), notifyTool, signalTool]
const sourceOf = ({ targetId, endpointEpoch, serverName, name }) => ({ targetId, endpointEpoch, serverName, name })
const calls = (target, name) => target.callsOf(name).map(({ args }) => args)
/** The cards of the Waiting-for-you frame (GET /api/fishball/asks/events, first frame). */
const cards = async (world) => (await world.firstFrame(MULTI.askEventsRoute)).frame.cards

function mailbox() {
  let sequence = 0
  const event = (type, sourceSessionId, correlationId, payload) => ({
    type, sourceSessionId, correlationId, payload, at: Date.now(), sequence: ++sequence,
    eventId: HANDOFF.eventPrefix + sequence, mailboxGeneration: FAKE_DSH.generation,
    payloadDigest: createHash(HANDOFF.digestAlgorithm).update(JSON.stringify(payload)).digest(HANDOFF.digestEncoding),
  })
  return {
    /** `flag`: the removed autoEscalatePermissions member (undefined = absent); `extra`: further descriptor members. */
    offer(label, flag, type = EVENT.permission, revision = K1.OFFER_ID.firstRevision, extra = {}) {
      const approvalId = HANDOFF.approvalPrefix + label
      const offerId = K1.formatOfferId(approvalId, revision)
      const question = type !== EVENT.permission
      const payload = {
        approvalId, offerId, kind: question ? K1.APPROVAL_KIND.question : K1.APPROVAL_KIND.approval,
        title: MULTI.event.prompt, prompt: label, choices: [], toolName: MULTI.event.toolName,
        at: Date.now(), callId: null, reason: HANDOFF.reason, quotes: [],
        ...(flag === undefined ? {} : { [HANDOFF.autoEscalate]: flag }),
        ...extra,
      }
      return {
        ...event(type, MULTI.event.session, offerId, payload),
        offer: { offerId, revision, decisionKind: K1.DECISION_KIND_OF[type] },
      }
    },
    notice({ sourceSessionId, correlationId }) {
      return event(EVENT.notice, sourceSessionId, correlationId, { code: HANDOFF.noticeCode, text: HANDOFF.noticeText })
    },
  }
}

/** `answersQuestions`: question_answer is accepted (K1 `{accepted: true}`). */
async function openTarget(world, name, { answersQuestions = false } = {}) {
  const remote = await world.fake({ name, tools, onTool(tool) {
    // Main answers only a session the connector lists as managed, and only while a board says no task holds it.
    if (tool === TOOL.sessionsList) return { sessions: [{ sessionId: MULTI.event.session, title: MULTI.event.prompt, workspaceId: null, running: false, runningSubagents: 0, pendingInteraction: true }] }
    if (answersQuestions && tool === TOOL.questionAnswer) return { accepted: true }
    if (tool === TOOL.approvalAnswer) return { accepted: true }
  } })
  const { view } = await world.connect(remote)
  return {
    remote, source: sourceOf(view),
    async enqueue(...events) {
      const from = remote.acked.length
      remote.enqueue(...events)
      const ids = events.map(({ eventId }) => eventId)
      const acked = await until(() => ids.every((eid) => remote.acked.slice(from).some((r) => r.eventId === eid)), HANDOFF.settledMs, C.budget.poll)
      assert.ok(acked, 'Fishball did not take mailbox page: ' + ids.join(', '))
    },
  }
}

async function runTool(world, tool, args) {
  const { offered, result } = await world.h.call('managerCall', { tool, args })
  assert.ok(offered.includes(tool), 'manager did not see ' + tool)
  assert.equal(result?.isError, false, JSON.stringify(result))
  return JSON.parse(result.text)
}

function answerArgs(offer) {
  return {
    sessionId: offer.sourceSessionId, approvalId: offer.payload.approvalId, offerId: offer.offer.offerId,
    answer: { decision: DECISION.reject, risk: RISK.high, reason: HANDOFF.reason },
  }
}

async function endTurn(world) { return world.h.call('turn', { sessionId: await world.h.call('managerId') }) }
async function setWake(world, path, value) {
  const saved = await world.h.call('mutate', { ns: C.core, ops: [{ op: HANDOFF.wake.set, path, value }] })
  assert.equal(saved.ok, true, JSON.stringify(saved))
}
/** No card, no notice, no approval_answer on `target`; never an escalate. */
async function assertNothingToUser(world, target) {
  assert.deepEqual(await cards(world), [], 'a card in the Waiting-for-you feed')
  assert.deepEqual(calls(target.remote, HANDOFF.notify), [], 'a notice was sent')
  assert.equal(calls(target.remote, TOOL.approvalAnswer).some((args) => args.answer?.decision === HANDOFF.escalate), false, 'an escalate was sent')
}

/** A standalone world with a deferred quiet window (events wait for a turn) and the manager open. */
async function deferredWorld() {
  const world = await standalone()
  await setWake(world, HANDOFF.wake.window, HANDOFF.wake.deferredSeconds)
  await world.h.call('ensure')
  await world.h.call('holdBoard')
  return world
}

// One world: DT-01's turn end over every kind (the permission flag-true offer is EP-01's), then EP-02's notice.
const handoffRow = () => caseTest(id, 'DT-01 turn end over every kind', 'one turn end over permissions (flag true / false / absent), a question and a plan review → every offer reaches the manager turn and no target ask_user is offered (EP-01 flag true); nothing sent to the target (no approval_answer, no question_answer, no notice), no card; then a polled notice with the removed code permission-escalated, correlated to a live permission → no card, no notice on either target, and Fishball\'s own approval_answer reaches the target, without a risk (EP-02 permission-escalated notice)', testOptions, async () => {
  const world = await deferredWorld()
  const box = mailbox()
  const office = await openTarget(world, HANDOFF.office)
  const offers = [box.offer('t', true), box.offer('f', false), box.offer('a', undefined), box.offer('q', true, EVENT.question), box.offer('p', true, EVENT.planReview)]
  await office.enqueue(...offers)
  const requests = await endTurn(world)
  for (const offer of offers) assert.ok(requests.some((request) => request.texts.includes(offer.offer.offerId)), 'the offer did not reach the manager turn: ' + offer.offer.offerId)
  assert.equal(requests.some((request) => (request.tools ?? []).some((t) => t.name === askToolNameOf(office.source, MULTI.ask))), false, 'a target ask_user was offered')
  await endTurn(world)
  await sleep(MULTI.budget.quietMs)
  await assertNothingToUser(world, office)
  assert.deepEqual(calls(office.remote, TOOL.approvalAnswer), [], 'a turn end answered a permission')
  assert.deepEqual(calls(office.remote, TOOL.questionAnswer), [])
  // EP-02: the removed permission-escalated notice, with a second target.
  const lab = await openTarget(world, HANDOFF.lab)
  const offer = box.offer('escalated', true)
  await office.enqueue(offer)
  await office.enqueue(box.notice(offer))
  await sleep(MULTI.budget.quietMs)
  await assertNothingToUser(world, office)
  await assertNothingToUser(world, lab)
  const result = await runTool(world, toolNameOf(office.source, TOOL.approvalAnswer), answerArgs(offer))
  assert.equal(result.ok, true, JSON.stringify(result))
  // A risk the model still names is ignored: a reject carries none (SPEC B10, 2026-12-23).
  const { risk: _named, ...rejected } = answerArgs(offer).answer
  assert.deepEqual(calls(office.remote, TOOL.approvalAnswer), [{ ...answerArgs(offer), answer: rejected }])
  assert.deepEqual(calls(lab.remote, TOOL.approvalAnswer), [])
  assert.deepEqual(await cards(world), [])
})

// W1 (the lead, 2026-11-28), re-baselined by NO-DIRECT-TO-USER (the user, 2026-11-30, R2): a managed session's
// question is never a card, so Fishball's own question_answer for it files nothing and sends no notice; the answer
// reaches the target unchanged, and ask_user_withdraw naming it (by handle or approvalId) answers unknown-card.
const WITHDRAW = Object.freeze({
  id: 'MANAGED-WITHDRAW-DT-01', tool: 'ask_user_withdraw', unknownCard: 'unknown-card',
  question: Object.freeze({ id: 'fbtest-q-deploy', question: 'FBTEST Deploy to staging?', options: Object.freeze([Object.freeze({ label: 'FBTEST-Yes' }), Object.freeze({ label: 'FBTEST-No' })]) }),
})
const withdrawRow = () => caseTest(WITHDRAW.id, '', "a managed question offer and Fishball's own question_answer for it list no card and send no notice; the answer reaches the target as sent; ask_user_withdraw naming it by its approvalId or offerId (all or its one question) answers unknown-card and sends nothing", testOptions, async () => {
  const world = await deferredWorld()
  const box = mailbox()
  const target = await openTarget(world, HANDOFF.office, { answersQuestions: true })
  const offer = box.offer('managed-withdraw', undefined, EVENT.question, K1.OFFER_ID.firstRevision, { questions: [WITHDRAW.question] })
  await target.enqueue(offer)
  await endTurn(world)
  await sleep(MULTI.budget.quietMs)
  assert.deepEqual(await cards(world), [], 'a managed question became a card')
  assert.deepEqual(calls(target.remote, TOOL.questionAnswer), [], 'core answered the managed question itself')
  const answer = { sessionId: offer.sourceSessionId, questionId: offer.payload.approvalId, offerId: offer.offer.offerId, answers: [{ id: WITHDRAW.question.id, selected: [WITHDRAW.question.options[0].label] }] }
  const answered = await runTool(world, toolNameOf(target.source, TOOL.questionAnswer), answer)
  assert.equal(answered.ok, true, JSON.stringify(answered))
  assert.deepEqual(calls(target.remote, TOOL.questionAnswer), [answer])
  // Decision table: cardId (the offer's approvalId / offerId) × questionIds (omitted = all / the question's one id).
  for (const cardId of [offer.payload.approvalId, offer.offer.offerId]) {
    for (const questionIds of [undefined, [WITHDRAW.question.id]]) {
      const args = questionIds === undefined ? { cardId } : { cardId, questionIds }
      assert.deepEqual(await runTool(world, WITHDRAW.tool, args), { ok: false, code: WITHDRAW.unknownCard }, JSON.stringify(args))
    }
  }
  await sleep(MULTI.budget.quietMs)
  assert.deepEqual(await cards(world), [], 'a card appeared')
  assert.deepEqual(calls(target.remote, HANDOFF.notify), [], 'a managed question was announced')
  assert.deepEqual(calls(target.remote, TOOL.questionAnswer), [answer], 'withdrawing or the turn end sent something to the target')
})

// Waiting-for-you notices (the user, 2026-11-29, Part A), system level: Fishball's own ask_user call
// with three questions in a standalone DSH reaches every connected target as ONE notice each.
const OWN_NOTICE = Object.freeze({
  id: 'NOTICE-SYS-01',
  questions: Object.freeze([
    Object.freeze({ id: 'fbtest-own-a', header: 'FBTEST-H Branch', question: 'FBTEST Which branch?' }),
    Object.freeze({ id: 'fbtest-own-b', question: 'FBTEST Which checks?' }),
    Object.freeze({ id: 'fbtest-own-c', header: 'FBTEST-H Name', question: 'FBTEST Which name?' }),
  ]),
})
const noticeRow = () => caseTest(OWN_NOTICE.id, 'standalone, three questions', "Two connected targets each receive one important notice for Fishball's three-question card; answering it and a normal reply do not notify or signal attention", testOptions, async () => {
  const world = await deferredWorld()
  const office = await openTarget(world, HANDOFF.office)
  const lab = await openTarget(world, HANDOFF.lab)
  const filed = await runTool(world, MULTI.ask, { questions: OWN_NOTICE.questions })
  assert.equal(typeof filed.cardId, 'string', JSON.stringify(filed))
  const expected = { message: HANDOFF.several(OWN_NOTICE.questions.length), important: true }
  for (const target of [office, lab]) {
    assert.ok(await until(() => calls(target.remote, HANDOFF.notify).length, HANDOFF.settledMs, C.budget.poll), 'no notice on ' + target.source.name)
  }
  await sleep(MULTI.budget.quietMs)
  for (const target of [office, lab]) assert.deepEqual(calls(target.remote, HANDOFF.notify), [expected], target.source.name)
  const answer = [{ id: OWN_NOTICE.questions[1].id, selected: [], custom: 'FBTEST-C ok' }]
  const { frame } = await world.firstFrame(MULTI.askEventsRoute)
  const result = await world.route(MULTI.askAnswerRoute, submission(frame, [{ cardId: filed.cardId, answers: answer }]))
  assert.equal(result.json?.ok, true, result.text)
  const [request] = await endTurn(world)
  assert.ok(request, 'the normal chat turn must reach the model')
  for (const target of [office, lab]) {
    assert.ok(request.tools.includes(toolNameOf(target.source, HANDOFF.notify)), 'explicit notify must still be offered')
    assert.ok(!request.tools.includes(toolNameOf(target.source, HANDOFF.signal)), 'raw attention must not be offered')
  }
  await sleep(MULTI.budget.quietMs)
  for (const target of [office, lab]) {
    assert.deepEqual(calls(target.remote, HANDOFF.notify), [expected], 'answer or ordinary reply re-notified ' + target.source.name)
    assert.deepEqual(calls(target.remote, HANDOFF.signal), [], 'chat or card notice also signalled ' + target.source.name)
  }
})
/** PERMISSION-NODIRECT, MANAGED-WITHDRAW-DT-01 and NOTICE-SYS-01 (registered by the entry). */
export function registerPermissionHandoffCases() {
  handoffRow()
  withdrawRow()
  noticeRow()
}
