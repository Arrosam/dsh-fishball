/**
 * H3 (the user, 2026-11-30, final: "This high-risk switch should be in Fishball. That way the requests still come in,
 * and inside Fishball you can ask the user for approval through the question card"), with the lead's update of the
 * same day. Black box over the public exports only:
 *   HIGH_RISK, createHighRiskGate({enabled, useApproval}) → {tools, argument, schema, guard(name, args, send)}   (src/asks/high-risk.js)
 *   createQuestionCards(…).useApproval(ref, request, give?)                                                  (src/asks/questions.js)
 *   createBridge({link, guard, …}) → {mount, bridge(pluginId, ops)}                                         (src/bridge/index.js)
 * Requirements:
 * - ask_user options accept approve: true|false; only true is kept; more than one approve:true in a question, or an
 *   approve:true option on a multi_select question, is a problem; other validation unchanged.
 * - A question's approval is recorded only when a reply the manager session ADMITTED answered it by selecting exactly
 *   the one approve option; skips, other options, custom text alone, two selections and returned (undelivered)
 *   answers approve nothing.
 * - Setting ON (default; also absent / malformed): an allow with risk high, through approval_answer
 *   (answer.decision / answer.risk) or prompt_answer (decision / risk), the model's façade tool or a plugin's scoped
 *   bridge client alike: without userApproval → user-approval-required; not {cardId, questionId} non-empty strings →
 *   user-approval-invalid; unknown / foreign card → user-approval-unknown; not approved → user-approval-not-given;
 *   already used → user-approval-used; NOTHING is sent for any refusal. A valid unused approval: sent without
 *   userApproval and used up; given back only when the call surely did not land (a connector refusal, or a
 *   refusal / failure before sending); a "may have reached the connector" failure keeps it spent. If the check
 *   itself fails, the refusal's message is "The approval could not be checked; nothing was sent. Try again.".
 *   allow low, grant, reject: never gated (userApproval stripped when present).
 * - Setting OFF: a high-risk allow is sent without any approval (userApproval stripped).
 * - Both façade schemas expose an optional userApproval {cardId, questionId}.
 * - P1 (the owner's report, 2026-12-11: models put it beside decision/risk): approval_answer's userApproval may sit at
 *   the call's top level OR inside its `answer` object; both are checked the same way (shape, card, approval, request,
 *   one use); top level wins when both are present; the call that reaches the connector carries no userApproval
 *   anywhere. prompt_answer keeps decision/risk at the top level: only its top-level userApproval counts. Calls that
 *   are not gated pass through with userApproval stripped from both places.
 *
 * Levels: integration (the real question cards over a real table with a stand-in live manager whose admissions the
 * case reports; the real gate; the real bridge over a fake link of K1 shapes, with the model's tool definitions
 * mounted into a recording registry).
 *
 * Techniques: EP HR-SHAPE-EP-01 (approve option partitions), DT HR-APPROVE-DT-01 (reply × admitted → approved),
 * DT HR-GATE-DT-01 (setting × decision × risk × tool → gated / sent), EP HR-GATE-EP-01 (userApproval shapes → code),
 * ST HR-GATE-ST-01 with HR-BIND-ST-01 (approval: given → settled card → used → given back / kept spent), EP HR-GATE-EP-02 (the check fails),
 * EP HR-BRIDGE-EP-01 (façade schemas; plugin client gated), BVA HR-APPROVE-BVA-01 (selections 0 / 1 / 2);
 * P1: EP HR-NEST-EP-01…03 (the nested ref: valid, malformed shapes, refused refs), DT HR-NEST-DT-01 (top × nested
 * presence and validity), DT HR-NEST-DT-02 (prompt_answer: nested never counts), DT HR-NEST-DT-03 (not gated: stripped
 * from both places), ST HR-NEST-ST-01 (nested: given back → used), EP HR-NEST-BRIDGE-01 (a plugin's scoped client).
 */
import assert from 'node:assert/strict'
import path from 'node:path'
import { importBound } from 'fishball-test-helpers/bind'
import { TOOL, TOOLS as K1_TOOLS, TARGET_STATE } from 'fishball-test-helpers/connector-contract/mcp-schema'
import { FIXTURE, SUBJECT } from './constants.mjs'
import { AdmittingManager, json, row, sendAnswers, turns, worldFor } from './world.mjs'
import { connectorTools } from '../support/targets-oracle.mjs'

/** The requirements' words. */
const HR = Object.freeze({
  entry: path.join(SUBJECT.packageDir, 'src', 'asks', 'high-risk.js'),
  bridge: path.join(SUBJECT.packageDir, 'src', 'bridge', 'index.js'),
  argument: 'userApproval',
  setting: Object.freeze(['approvals', 'highRiskNeedsUser']),
  code: Object.freeze({
    required: 'user-approval-required', invalid: 'user-approval-invalid', unknown: 'user-approval-unknown',
    notGiven: 'user-approval-not-given', used: 'user-approval-used',
  }),
  unchecked: 'The approval could not be checked; nothing was sent. Try again.',
  tools: Object.freeze([TOOL.approvalAnswer, TOOL.promptAnswer]),
  problem: Object.freeze({
    oneApprove: 'at most one option may have approve: true', multi: 'multi_select',
    // B1 (the user, 2026-12-01): the problems name questions[1] (the second question of the call).
    requestRequired: Object.freeze({ path: 'questions[1].request', rule: 'required on a question with an approve option' }),
    requestShape: Object.freeze({ path: 'questions[1].request', rule: 'must be {sessionId, requestId}, both non-empty strings' }),
    requestNoApprove: Object.freeze({ path: 'questions[1].options', rule: 'needs exactly one option with approve: true' }),
  }),
  code2: Object.freeze({ otherRequest: 'user-approval-other-request' }),
  plugin: 'fbtest-high-risk-plugin',
  maybeSent: /may have reached the connector/i,
})
const D = Object.freeze({ allow: 'allow', grant: 'grant', reject: 'reject', high: 'high', low: 'low' })

/** The request the question approves (B1: one approval is bound to one request) and the calls about it. */
const REQ = Object.freeze({ sessionId: 'fbtest-s1', approvalId: 'apr_' + '1'.repeat(32), promptId: 'fbtest-prompt-1' })
/** The request field of a question approving `tool`'s request: approval_answer → approvalId, prompt_answer → promptId. */
const requestFor = (tool, over = {}) => ({ sessionId: REQ.sessionId, requestId: tool === TOOL.promptAnswer ? REQ.promptId : REQ.approvalId, ...over })
/** One high-risk-gated question: Approve (approve: true) or Decline, bound to approval_answer's request by default. */
const APPROVE_Q = Object.freeze({ id: 'fbtest-hr-q', question: 'FBTEST Allow the deploy?', choiceRequired: true, request: requestFor(TOOL.approvalAnswer), options: Object.freeze([{ label: 'Approve', approve: true }, { label: 'Decline' }]) })
const approveQ = (tool, over) => ({ ...APPROVE_Q, request: requestFor(tool, over) })
const OTHER_Q = Object.freeze({ id: 'fbtest-hr-other', question: 'FBTEST Anything else?' })

/** The connector calls' arguments: approval_answer's {…, answer: {decision, risk, reason}} or prompt_answer's top-level. */
function argsOf(tool, { decision, risk, ref, sessionId = REQ.sessionId, requestId }) {
  const approvalId = requestId ?? REQ.approvalId
  const base = tool === TOOL.approvalAnswer
    ? { sessionId, approvalId, offerId: approvalId + '.r1', answer: { decision, ...(risk ? { risk } : {}), reason: 'FBTEST reason' } }
    : { sessionId, promptId: requestId ?? REQ.promptId, decision, ...(risk ? { risk } : {}), reason: 'FBTEST reason' }
  return ref === undefined ? base : { ...base, [HR.argument]: ref }
}

/**
 * A world: the cards with an admitting manager; `send(cards, {admit})` sends and, by default, has DSH admit it;
 * `gate(options)` is the real gate over these cards' `useApproval`.
 */
async function cardWorld(t) {
  const agent = new AdmittingManager()
  const w = await worldFor(t, { agent })
  return Object.assign(w, {
    gate: (options) => gateFor({ useApproval: (ref, request, give) => w.questions.useApproval(ref, request, give), ...options }),
    agent,
    send: (cards, options) => sendAnswers(w, agent, cards, options),
  })
}

let mod
const gateModule = async () => (mod ??= await importBound(HR.entry))
/**
 * The real gate over `useApproval` (the cards', or a case's stand-in) and `enabled`, with a recording `send`
 * that answers `reply` (or throws it when it is an Error).
 */
async function gateFor({ useApproval, enabled = () => true, reply = () => ({ ok: true, accepted: true }) }) {
  const { createHighRiskGate } = await gateModule()
  const gate = createHighRiskGate({ enabled, useApproval })
  const sent = []
  const call = (tool, args) => gate.guard(tool, args, async (actual) => { sent.push({ tool, args: structuredClone(actual) }); return reply(actual) })
  return { gate, sent, call }
}
/** An approval recorded for real: Fishball asks the question bound to `tool`'s request, the user picks Approve, DSH admits the reply. */
async function approvedCard(w, tool = TOOL.approvalAnswer) {
  const cardId = await w.ask(approveQ(tool))
  await w.send([{ cardId, answers: [{ id: APPROVE_Q.id, selected: ['Approve'], clicked: true }] }])
  return { cardId, questionId: APPROVE_Q.id }
}
const refusalOf = (result) => ({ ok: result?.ok, code: result?.code })
/**
 * P1: argsOf with `nested` (when given) inside the call's `answer` object, beside decision / risk for approval_answer;
 * prompt_answer has no answer object, so one holding only the ref is added (models misplace it so).
 */
function argsWith(tool, { nested, ...rest }) {
  const args = argsOf(tool, rest)
  if (nested === undefined) return args
  return { ...args, answer: { ...(args.answer ?? {}), [HR.argument]: nested } }
}
/** Whether `value` holds a userApproval field at any depth. */
const holdsApproval = (value) => value !== null && typeof value === 'object'
  && (Object.hasOwn(value, HR.argument) || Object.values(value).some(holdsApproval))
const MALFORMED = Object.freeze([
  ['a string', 'fbtest'], ['null', null], ['no questionId', { cardId: 'x' }], ['empty cardId', { cardId: '', questionId: 'q' }],
  ['empty questionId', { cardId: 'x', questionId: '' }], ['numbers', { cardId: 1, questionId: 2 }],
])

export function registerHighRiskCases() {
  // ============================================================== ask_user's approve flag
  row('HR-SHAPE-EP-01', 'approve kept', 'ask_user with approve: true on one option and approve: false on another files the card; the card keeps approve only on the true one', async (t) => {
    const w = await worldFor(t)
    const cardId = await w.ask({ ...APPROVE_Q, options: [{ label: 'Approve', approve: true }, { label: 'Decline', approve: false }] })
    const [card] = w.questions.list().filter((c) => c.cardId === cardId)
    // The owner's second ruling (2026-12-15): core reads the non-approving option as needsNote (a rejection needs text).
    assert.deepEqual(card.questions[0].options, [{ label: 'Approve', approve: true }, { label: 'Decline', needsNote: true }])
    // B1: the request is kept with only its two fields.
    assert.deepEqual(card.questions[0].request, APPROVE_Q.request)
  })
  for (const [label, question, problem] of [
    ['two approve options', { ...APPROVE_Q, options: [{ label: 'A', approve: true }, { label: 'B', approve: true }] }, HR.problem.oneApprove],
    ['approve on multi_select', { ...APPROVE_Q, multi_select: true }, HR.problem.multi],
  ]) {
    row('HR-SHAPE-EP-01', label, `ask_user with ${label} → refused naming "${problem}"; nothing is filed`, async (t) => {
      const w = await worldFor(t)
      await assert.rejects(w.questions.toolFor(FIXTURE.managerSession).execute({ questions: [question] }), (error) => error.message.includes(problem))
      assert.deepEqual(w.questions.list(), [])
    })
  }
  // ============================================================== B1: an approve question names its request
  for (const [label, question, problem] of [
    ['request missing', (() => { const { request, ...q } = APPROVE_Q; return q })(), HR.problem.requestRequired],
    ['request a string', { ...APPROVE_Q, request: 'fbtest' }, HR.problem.requestShape],
    ['sessionId empty', { ...APPROVE_Q, request: { sessionId: '', requestId: REQ.approvalId } }, HR.problem.requestShape],
    ['request without an approve option', { ...OTHER_Q, options: [{ label: 'Yes' }, { label: 'No' }], request: APPROVE_Q.request }, HR.problem.requestNoApprove],
  ]) {
    row('HR-BIND-EP-01', label, `ask_user with ${label} → refused naming "${problem.path}: ${problem.rule}…"; nothing is filed`, async (t) => {
      const w = await worldFor(t)
      await assert.rejects(w.questions.toolFor(FIXTURE.managerSession).execute({ questions: [OTHER_Q, question] }),
        (error) => error.message.includes(problem.path + ': ' + problem.rule) || assert.fail('message: ' + error.message))
      assert.deepEqual(w.questions.list(), [])
    })
  }
  row('HR-BIND-EP-01', 'extra request fields dropped', 'a request carrying extra fields files the card; the kept request holds only sessionId and requestId', async (t) => {
    const w = await worldFor(t)
    const cardId = await w.ask({ ...APPROVE_Q, request: { ...APPROVE_Q.request, note: 'fbtest', toolName: 'bash' } })
    const [card] = w.questions.list().filter((c) => c.cardId === cardId)
    assert.deepEqual(card.questions[0].request, APPROVE_Q.request)
  })
  row('HR-SHAPE-EP-01', 'approve not a boolean', 'an approve that is not true / false is refused; nothing is filed', async (t) => {
    const w = await worldFor(t)
    await assert.rejects(w.questions.toolFor(FIXTURE.managerSession).execute({ questions: [{ ...APPROVE_Q, options: [{ label: 'A', approve: 'yes' }] }] }))
    assert.deepEqual(w.questions.list(), [])
  })

  // ============================================================== what records an approval
  for (const [label, answer, admit, approved] of [
    ['Approve picked, admitted', { selected: ['Approve'], clicked: true }, true, true],
    ['Approve picked, not admitted yet', { selected: ['Approve'], clicked: true }, false, false],
    // The owner's second ruling (2026-12-15): a rejection always carries text (core reads Decline as needsNote).
    ['the other option', { selected: ['Decline'], custom: 'FBTEST not now' }, true, false],
  ]) {
    row('HR-APPROVE-DT-01', label, `a reply (${label}) → useApproval ${approved ? 'ok' : HR.code.notGiven}`, async (t) => {
      const w = await cardWorld(t)
      const cardId = await w.ask(APPROVE_Q)
      await w.send([{ cardId, answers: [{ id: APPROVE_Q.id, ...answer }] }], { admit })
      const result = await w.questions.useApproval({ cardId, questionId: APPROVE_Q.id }, APPROVE_Q.request)
      assert.deepEqual(refusalOf(result), approved ? { ok: true, code: undefined } : { ok: false, code: HR.code.notGiven })
    })
  }
  row('HR-APPROVE-DT-01', 'returned, not delivered', 'the Approve reply DSH discards (given back, never admitted) approves nothing', async (t) => {
    const w = await cardWorld(t)
    const cardId = await w.ask(APPROVE_Q)
    const message = await w.send([{ cardId, answers: [{ id: APPROVE_Q.id, selected: ['Approve'], clicked: true }] }], { admit: false })
    await w.agent.discard(message)
    await turns()
    assert.deepEqual(refusalOf(await w.questions.useApproval({ cardId, questionId: APPROVE_Q.id }, APPROVE_Q.request)), { ok: false, code: HR.code.notGiven })
  })
  row('HR-APPROVE-BVA-01', 'the approval names its own question', 'on a 2-question card answered in one admitted send, only the question whose Approve was picked is approved; the other is not', async (t) => {
    const w = await cardWorld(t)
    const cardId = await w.ask(APPROVE_Q, OTHER_Q)
    await w.send([{ cardId, answers: [{ id: APPROVE_Q.id, selected: ['Approve'], clicked: true }, { id: OTHER_Q.id, selected: [], custom: 'FBTEST' }] }])
    assert.equal((await w.questions.useApproval({ cardId, questionId: APPROVE_Q.id }, APPROVE_Q.request)).ok, true)
    assert.deepEqual(refusalOf(await w.questions.useApproval({ cardId, questionId: OTHER_Q.id }, APPROVE_Q.request)), { ok: false, code: HR.code.notGiven })
  })
  row('HR-APPROVE-BVA-01', 'unknown card', 'useApproval of a cardId never filed → user-approval-unknown', async (t) => {
    const w = await cardWorld(t)
    assert.deepEqual(refusalOf(await w.questions.useApproval({ cardId: FIXTURE.unknownCard, questionId: APPROVE_Q.id }, APPROVE_Q.request)), { ok: false, code: HR.code.unknown })
  })

  // ============================================================== the gate, setting ON
  for (const tool of HR.tools) {
    row('HR-GATE-EP-01', tool + ' no approval', `ON: ${tool} allow + high without userApproval → ${HR.code.required} with a message; nothing is sent`, async (t) => {
      const w = await cardWorld(t)
      const g = await w.gate()
      const result = await g.call(tool, argsOf(tool, { decision: D.allow, risk: D.high }))
      assert.deepEqual(refusalOf(result), { ok: false, code: HR.code.required })
      assert.equal(typeof result.message, 'string')
      assert.deepEqual(g.sent, [])
    })
    for (const [label, ref] of MALFORMED) {
      row('HR-GATE-EP-01', `${tool} userApproval ${label}`, `ON: userApproval ${label} → ${HR.code.invalid}; nothing is sent and no approval is checked`, async () => {
        // The shape is the gate's own check: a stand-in that would approve anything shows it refuses first.
        let checks = 0
        const g = await gateFor({ useApproval: async () => { checks += 1; return { ok: true } } })
        assert.deepEqual(refusalOf(await g.call(tool, argsOf(tool, { decision: D.allow, risk: D.high, ref }))), { ok: false, code: HR.code.invalid })
        assert.deepEqual([g.sent, checks], [[], 0])
      })
    }
    row('HR-GATE-EP-01', tool + ' unknown card / not given', `ON: userApproval naming no card → ${HR.code.unknown}; a card whose question was declined → ${HR.code.notGiven}; nothing is sent`, async (t) => {
      const w = await cardWorld(t)
      const cardId = await w.ask(approveQ(tool))
      // A rejection carries text (the owner's second ruling, 2026-12-15).
      await w.send([{ cardId, answers: [{ id: APPROVE_Q.id, selected: ['Decline'], custom: 'FBTEST not now' }] }])
      const g = await w.gate()
      for (const [ref, code] of [[{ cardId: FIXTURE.unknownCard, questionId: APPROVE_Q.id }, HR.code.unknown], [{ cardId, questionId: APPROVE_Q.id }, HR.code.notGiven]]) {
        assert.deepEqual(refusalOf(await g.call(tool, argsOf(tool, { decision: D.allow, risk: D.high, ref }))), { ok: false, code })
      }
      assert.deepEqual(g.sent, [])
    })
    // HR-BIND-ST-01 (settled card keeps the approval): the approved one-question card has left the pile.
    row('HR-GATE-ST-01 HR-BIND-ST-01', tool + ' valid → used (settled card) → restart', `ON: a valid approval (its card answered, admitted and settled off the pile) → sent once WITHOUT userApproval; the same approval again → ${HR.code.used}, nothing more sent; after a restart it is still ${HR.code.used}`, async (t) => {
      const w = await cardWorld(t)
      const ref = await approvedCard(w, tool)
      assert.deepEqual(w.questions.list().filter((c) => c.cardId === ref.cardId), [], 'precondition: the card settled and left the pile')
      const g = await w.gate()
      const args = argsOf(tool, { decision: D.allow, risk: D.high, ref })
      assert.equal((await g.call(tool, args)).ok, true)
      assert.deepEqual(g.sent, [{ tool, args: argsOf(tool, { decision: D.allow, risk: D.high }) }])
      assert.deepEqual(refusalOf(await g.call(tool, args)), { ok: false, code: HR.code.used })
      assert.equal(g.sent.length, 1)
      await w.restart()
      const after = await w.gate()
      assert.deepEqual(refusalOf(await after.call(tool, args)), { ok: false, code: HR.code.used }, 'the spent approval came back after a restart')
      assert.deepEqual(after.sent, [])
    })
    // The give-back rule reads only the call's answer, not the tool: every answer partition runs on
    // approval_answer; prompt_answer keeps one given-back and the kept-spent partition (its own request
    // on a give-back is HR-BIND-EP-02's).
    for (const [label, reply, keptSpent, tools] of [
      ['connector refusal', () => ({ ok: false, code: 'expired' }), false, HR.tools],
      ['refused before sending', () => ({ ok: false, code: 'disconnected' }), false, [TOOL.approvalAnswer]],
      ['failed before sending', () => ({ ok: false, code: 'operation-failed', message: 'The call failed before it was sent; nothing reached the connector.' }), false, [TOOL.approvalAnswer]],
      ['maybe sent', () => ({ ok: false, code: 'operation-failed', message: 'The call failed after it was sent, so it may have reached the connector. Check its effect before you repeat it.' }), true, HR.tools],
    ].filter(([, , , tools]) => tools.includes(tool))) {
      row('HR-GATE-ST-01 HR-BIND-ST-01', `${tool} ${label}`, `ON: a valid approval, the call answers "${label}" → the approval is ${keptSpent ? 'kept spent (a retry → ' + HR.code.used + ')' : 'given back (a retry is sent; a third → ' + HR.code.used + ')'}`, async (t) => {
        const w = await cardWorld(t)
        const ref = await approvedCard(w, tool)
        let first = true
        const g = await w.gate({ reply: () => (first ? (first = false, reply()) : { ok: true }) })
        const args = argsOf(tool, { decision: D.allow, risk: D.high, ref })
        assert.equal((await g.call(tool, args)).ok, false)
        const again = await g.call(tool, args)
        if (keptSpent) {
          assert.deepEqual(refusalOf(again), { ok: false, code: HR.code.used })
          assert.equal(g.sent.length, 1)
        } else {
          assert.equal(again.ok, true, json(again))
          assert.deepEqual(refusalOf(await g.call(tool, args)), { ok: false, code: HR.code.used })
          assert.equal(g.sent.length, 2)
        }
      })
    }
    row('HR-GATE-EP-02', tool + ' check fails', `ON: useApproval itself fails (operation-failed) → refused with "${HR.unchecked}"; nothing is sent`, async (t) => {
      const g = await gateFor({ useApproval: async () => ({ ok: false, code: 'operation-failed' }) })
      const result = await g.call(tool, argsOf(tool, { decision: D.allow, risk: D.high, ref: { cardId: 'x', questionId: 'y' } }))
      assert.equal(result.ok, false)
      assert.equal(result.message, HR.unchecked)
      assert.deepEqual(g.sent, [])
    })
  }

  // ============================================================== DT: setting × decision × risk
  for (const tool of HR.tools) {
    const cases = [
      ['allow low', { decision: D.allow, risk: D.low }],
      ['reject high', { decision: D.reject, risk: D.high }],
      ['reject no risk', { decision: D.reject }],
      ...(tool === TOOL.approvalAnswer ? [['grant low', { decision: D.grant, risk: D.low }], ['grant high', { decision: D.grant, risk: D.high }]] : []),
    ]
    for (const [label, answer] of cases) {
      for (const withRef of [false, true]) {
        row('HR-GATE-DT-01', `${tool} ON ${label}${withRef ? ' + userApproval' : ''}`, `ON: ${label} is never gated: sent once, ${withRef ? 'userApproval stripped' : 'unchanged'}; no approval is used`, async (t) => {
          let checks = 0
          const g = await gateFor({ useApproval: async () => { checks += 1; return { ok: true } } })
          const args = argsOf(tool, { ...answer, ...(withRef ? { ref: { cardId: 'x', questionId: 'y' } } : {}) })
          assert.equal((await g.call(tool, args)).ok, true)
          assert.deepEqual(g.sent, [{ tool, args: argsOf(tool, answer) }])
          assert.equal(checks, 0)
        })
      }
    }
    for (const withRef of [false, true]) {
      row('HR-GATE-DT-01', `${tool} OFF allow high${withRef ? ' + userApproval' : ''}`, `OFF: allow + high is sent with no approval, ${withRef ? 'userApproval stripped' : 'unchanged'}; no approval is checked`, async (t) => {
        let checks = 0
        const g = await gateFor({ enabled: () => false, useApproval: async () => { checks += 1; return { ok: false, code: HR.code.notGiven } } })
        const args = argsOf(tool, { decision: D.allow, risk: D.high, ...(withRef ? { ref: { cardId: 'x', questionId: 'y' } } : {}) })
        assert.equal((await g.call(tool, args)).ok, true)
        assert.deepEqual(g.sent, [{ tool, args: argsOf(tool, { decision: D.allow, risk: D.high }) }])
        assert.equal(checks, 0)
      })
    }
    row('HR-GATE-DT-01', `${tool} ON → OFF live`, 'the setting is read at each call: required while on; sent once switched off; required again once back on', async () => {
      let on = true
      const g = await gateFor({ enabled: () => on, useApproval: async () => ({ ok: false, code: HR.code.notGiven }) })
      const args = argsOf(tool, { decision: D.allow, risk: D.high })
      assert.equal((await g.call(tool, args)).code, HR.code.required)
      on = false
      assert.equal((await g.call(tool, args)).ok, true)
      on = true
      assert.equal((await g.call(tool, args)).code, HR.code.required)
      assert.equal(g.sent.length, 1)
    })
  }
  // ============================================================== B1: one approval allows its own request, once
  for (const tool of HR.tools) {
    for (const [label, other] of [
      ['another request id', { requestId: tool === TOOL.promptAnswer ? 'fbtest-prompt-other' : 'apr_' + '2'.repeat(32) }],
      ['another session', { sessionId: 'fbtest-s2' }],
    ]) {
      row('HR-BIND-DT-01', `${tool} ${label}`, `ON: an approval whose question names its own request, cited for ${label} → ${HR.code2.otherRequest} with a message, nothing sent; the approval stays unused: its own request is then allowed`, async (t) => {
        const w = await cardWorld(t)
        const ref = await approvedCard(w, tool)
        const g = await w.gate()
        const foreign = await g.call(tool, argsOf(tool, { decision: D.allow, risk: D.high, ref, ...other }))
        assert.deepEqual(refusalOf(foreign), { ok: false, code: HR.code2.otherRequest })
        assert.equal(typeof foreign.message, 'string')
        assert.deepEqual(g.sent, [])
        assert.equal((await g.call(tool, argsOf(tool, { decision: D.allow, risk: D.high, ref }))).ok, true)
        assert.equal(g.sent.length, 1)
      })
    }
    row('HR-BIND-DT-01', `${tool} the other tool's request`, `ON: an approval bound to the other tool's request id is refused ${HR.code2.otherRequest} through ${tool}`, async (t) => {
      const w = await cardWorld(t)
      const otherTool = tool === TOOL.promptAnswer ? TOOL.approvalAnswer : TOOL.promptAnswer
      const ref = await approvedCard(w, otherTool)
      const g = await w.gate()
      assert.equal((await g.call(tool, argsOf(tool, { decision: D.allow, risk: D.high, ref }))).code, HR.code2.otherRequest)
      assert.deepEqual(g.sent, [])
    })
  }
  row('HR-BIND-EP-02', 'request passed per tool', 'the gate asks useApproval with the call\'s own request: approval_answer → {sessionId, requestId: approvalId}; prompt_answer → {sessionId, requestId: promptId}; a give-back repeats the same ref and request', async () => {
    const seen = []
    let first = true
    const g = await gateFor({
      useApproval: async (ref, request, give) => { seen.push({ ref, request, give: give === true }); return { ok: true } },
      reply: () => (first ? (first = false, { ok: false, code: 'expired' }) : { ok: true }),
    })
    const ref = { cardId: 'fbtest-card', questionId: APPROVE_Q.id }
    await g.call(TOOL.approvalAnswer, argsOf(TOOL.approvalAnswer, { decision: D.allow, risk: D.high, ref }))
    await g.call(TOOL.promptAnswer, argsOf(TOOL.promptAnswer, { decision: D.allow, risk: D.high, ref }))
    assert.deepEqual(seen, [
      { ref, request: requestFor(TOOL.approvalAnswer), give: false },
      { ref, request: requestFor(TOOL.approvalAnswer), give: true },
      { ref, request: requestFor(TOOL.promptAnswer), give: false },
    ])
  })
  row('HR-GATE-EP-03', 'exports', 'HIGH_RISK is frozen with the setting path approvals.highRiskNeedsUser, default on; the gate covers exactly approval_answer and prompt_answer and names its argument userApproval', async () => {
    const m = await gateModule()
    assert.ok(Object.isFrozen(m.HIGH_RISK))
    assert.deepEqual([...m.HIGH_RISK.setting], [...HR.setting])
    assert.equal(m.HIGH_RISK.default, true)
    const gate = m.createHighRiskGate({ enabled: () => true, useApproval: async () => ({ ok: true }) })
    assert.deepEqual([...gate.tools].sort(), [...HR.tools].sort())
    assert.equal(gate.argument, HR.argument)
  })

  // ============================================================== through the real bridge
  row('HR-BRIDGE-EP-01', 'schemas and plugin client', 'with the gate wired: both façade tools\' schemas expose an optional userApproval {cardId, questionId}; a plugin\'s scoped bridge client is gated too (allow + high without approval → required, nothing reaches the link) and strips userApproval when off', async (t) => {
    const w = await cardWorld(t)
    let on = true
    const { createHighRiskGate } = await gateModule()
    const guard = createHighRiskGate({ enabled: () => on, useApproval: (r, request, give) => w.questions.useApproval(r, request, give) })
    const calls = []
    const tools = connectorTools(K1_TOOLS)
    const link = {
      status: () => ({ state: TARGET_STATE.connected }), onStatus: () => () => {},
      tools: () => structuredClone(tools), onTools: () => () => {},
      async callTool(name, args) { calls.push({ name, args: structuredClone(args) }); return { ok: true, accepted: true } },
    }
    const bridgeMod = await importBound(HR.bridge)
    const bridge = bridgeMod.createBridge({ link, guard })
    t.after(() => bridge.close?.())
    const registered = []
    bridge.mount({ register(definition) { registered.push(definition); return () => {} } })
    for (const tool of HR.tools) {
      const definition = registered.find((d) => d.name.endsWith(tool) || d.name === tool)
      assert.ok(definition, 'no façade tool for ' + tool + ': ' + json(registered.map((d) => d.name)))
      const schema = definition.parameters.properties?.[HR.argument]
      assert.ok(schema, tool + ' exposes no ' + HR.argument)
      assert.deepEqual(Object.keys(schema.properties ?? {}).sort(), ['cardId', 'questionId'])
      assert.equal((definition.parameters.required ?? []).includes(HR.argument), false, HR.argument + ' must stay optional')
    }
    const client = bridge.bridge(HR.plugin, [...HR.tools])
    for (const tool of HR.tools) {
      assert.equal((await client.call(tool, argsOf(tool, { decision: D.allow, risk: D.high }))).code, HR.code.required)
    }
    assert.deepEqual(calls, [], 'a gated plugin call reached the link')
    on = false
    for (const tool of HR.tools) {
      assert.equal((await client.call(tool, argsOf(tool, { decision: D.allow, risk: D.high, ref: { cardId: 'x', questionId: 'y' } }))).ok, true)
    }
    assert.deepEqual(calls.map((c) => [c.name, Object.hasOwn(c.args, HR.argument)]), HR.tools.map((tool) => [tool, false]))
  })

  // ============================================================== P1: userApproval inside approval_answer's answer
  const AA = TOOL.approvalAnswer
  const highAllow = Object.freeze({ decision: D.allow, risk: D.high })
  row('HR-NEST-EP-01', 'nested valid', 'P1 ON: approval_answer allow + high with a valid userApproval only inside answer → sent once with no userApproval anywhere (neither top level nor inside answer); the same nested approval again → ' + HR.code.used + ', nothing more sent', async (t) => {
    const w = await cardWorld(t)
    const ref = await approvedCard(w, AA)
    const g = await w.gate()
    const args = argsWith(AA, { ...highAllow, nested: ref })
    assert.equal((await g.call(AA, args)).ok, true)
    assert.deepEqual(g.sent, [{ tool: AA, args: argsOf(AA, highAllow) }])
    assert.equal(holdsApproval(g.sent[0].args), false, 'userApproval reached the connector: ' + json(g.sent[0].args))
    assert.deepEqual(refusalOf(await g.call(AA, args)), { ok: false, code: HR.code.used })
    assert.equal(g.sent.length, 1)
  })
  for (const [label, ref] of MALFORMED) {
    row('HR-NEST-EP-02', 'nested ' + label, 'P1 ON: userApproval ' + label + ' inside answer → ' + HR.code.invalid + ' (as at the top level); nothing is sent and no approval is checked', async () => {
      let checks = 0
      const g = await gateFor({ useApproval: async () => { checks += 1; return { ok: true } } })
      assert.deepEqual(refusalOf(await g.call(AA, argsWith(AA, { ...highAllow, nested: ref }))), { ok: false, code: HR.code.invalid })
      assert.deepEqual([g.sent, checks], [[], 0])
    })
  }
  row('HR-NEST-EP-03', 'nested refusals', 'P1 ON: inside answer, a ref naming no card → ' + HR.code.unknown + '; a declined card → ' + HR.code.notGiven + '; an approval of another request → ' + HR.code2.otherRequest + '; nothing is sent', async (t) => {
    const w = await cardWorld(t)
    const declined = await w.ask(approveQ(AA))
    // A rejection carries text (the owner's second ruling, 2026-12-15).
    await w.send([{ cardId: declined, answers: [{ id: APPROVE_Q.id, selected: ['Decline'], custom: 'FBTEST not now' }] }])
    const elsewhere = await approvedCard(w, TOOL.promptAnswer)
    const g = await w.gate()
    for (const [ref, code] of [
      [{ cardId: FIXTURE.unknownCard, questionId: APPROVE_Q.id }, HR.code.unknown],
      [{ cardId: declined, questionId: APPROVE_Q.id }, HR.code.notGiven],
      [elsewhere, HR.code2.otherRequest],
    ]) assert.deepEqual(refusalOf(await g.call(AA, argsWith(AA, { ...highAllow, nested: ref }))), { ok: false, code }, json(ref))
    assert.deepEqual(g.sent, [])
  })
  row('HR-NEST-DT-01', 'top valid, nested malformed', 'P1 ON: a valid top-level userApproval beside a malformed one inside answer → the top level wins: sent once, no userApproval anywhere; the top-level approval is then used', async (t) => {
    const w = await cardWorld(t)
    const ref = await approvedCard(w, AA)
    const g = await w.gate()
    assert.equal((await g.call(AA, argsWith(AA, { ...highAllow, ref, nested: 'fbtest' }))).ok, true)
    assert.deepEqual(g.sent, [{ tool: AA, args: argsOf(AA, highAllow) }])
    assert.deepEqual(refusalOf(await g.call(AA, argsOf(AA, { ...highAllow, ref }))), { ok: false, code: HR.code.used })
  })
  row('HR-NEST-DT-01', 'top malformed, nested valid', 'P1 ON: a malformed top-level userApproval beside a valid one inside answer → the top level wins: ' + HR.code.invalid + ', nothing sent; the nested approval stays unused (cited alone inside answer it is then sent)', async (t) => {
    const w = await cardWorld(t)
    const ref = await approvedCard(w, AA)
    const g = await w.gate()
    assert.deepEqual(refusalOf(await g.call(AA, argsWith(AA, { ...highAllow, ref: 'fbtest', nested: ref }))), { ok: false, code: HR.code.invalid })
    assert.deepEqual(g.sent, [])
    assert.equal((await g.call(AA, argsWith(AA, { ...highAllow, nested: ref }))).ok, true)
    assert.equal(g.sent.length, 1)
  })
  row('HR-NEST-DT-01', 'both valid, different cards', 'P1 ON: two valid approvals of the same request, one at the top level and one inside answer → the top-level one is used: sent once, no userApproval anywhere; the top-level one again → ' + HR.code.used + '; the nested one is still unused', async (t) => {
    const w = await cardWorld(t)
    const top = await approvedCard(w, AA)
    const nested = await approvedCard(w, AA)
    const g = await w.gate()
    assert.equal((await g.call(AA, argsWith(AA, { ...highAllow, ref: top, nested }))).ok, true)
    assert.deepEqual(g.sent, [{ tool: AA, args: argsOf(AA, highAllow) }])
    assert.deepEqual(refusalOf(await g.call(AA, argsOf(AA, { ...highAllow, ref: top }))), { ok: false, code: HR.code.used })
    assert.equal((await g.call(AA, argsWith(AA, { ...highAllow, nested }))).ok, true, 'the nested approval was spent')
    assert.equal(g.sent.length, 2)
  })
  row('HR-NEST-DT-01', 'neither', 'P1 ON: no userApproval at the top level nor inside answer → ' + HR.code.required + ', nothing sent', async (t) => {
    const w = await cardWorld(t)
    const g = await w.gate()
    assert.deepEqual(refusalOf(await g.call(AA, argsWith(AA, highAllow))), { ok: false, code: HR.code.required })
    assert.deepEqual(g.sent, [])
  })
  row('HR-NEST-DT-02', 'prompt_answer nested', 'P1 ON: prompt_answer allow + high with a valid approval only inside an answer object → ' + HR.code.required + ' (only its top-level userApproval counts), nothing sent, the approval unused; cited at the top level it is sent with no userApproval', async (t) => {
    const w = await cardWorld(t)
    const PA = TOOL.promptAnswer
    const ref = await approvedCard(w, PA)
    const g = await w.gate()
    assert.deepEqual(refusalOf(await g.call(PA, argsWith(PA, { ...highAllow, nested: ref }))), { ok: false, code: HR.code.required })
    assert.deepEqual(g.sent, [])
    assert.equal((await g.call(PA, argsOf(PA, { ...highAllow, ref }))).ok, true)
    assert.deepEqual(g.sent, [{ tool: PA, args: argsOf(PA, highAllow) }])
  })
  for (const [label, answer, enabled] of [
    ['ON allow low', { decision: D.allow, risk: D.low }, true],
    ['ON reject high', { decision: D.reject, risk: D.high }, true],
    ['ON grant high', { decision: D.grant, risk: D.high }, true],
    ['OFF allow high', highAllow, false],
  ]) {
    for (const [where, place] of [['inside answer', { nested: { cardId: 'x', questionId: 'y' } }], ['at both', { ref: { cardId: 'x', questionId: 'y' }, nested: { cardId: 'x2', questionId: 'y2' } }]]) {
      row('HR-NEST-DT-03', label + ', userApproval ' + where, 'P1: approval_answer ' + label + ' is not gated: sent once with userApproval stripped from both places; no approval is checked', async () => {
        let checks = 0
        const g = await gateFor({ enabled: () => enabled, useApproval: async () => { checks += 1; return { ok: true } } })
        assert.equal((await g.call(AA, argsWith(AA, { ...answer, ...place }))).ok, true)
        assert.deepEqual(g.sent, [{ tool: AA, args: argsOf(AA, answer) }])
        assert.equal(holdsApproval(g.sent[0].args), false)
        assert.equal(checks, 0)
      })
    }
  }
  row('HR-NEST-ST-01', 'nested given back', 'P1 ON: a valid approval inside answer, the call refused by the connector → given back: the retry (still nested) is sent; a third → ' + HR.code.used + '; no sent call carries userApproval', async (t) => {
    const w = await cardWorld(t)
    const ref = await approvedCard(w, AA)
    let first = true
    const g = await w.gate({ reply: () => (first ? (first = false, { ok: false, code: 'expired' }) : { ok: true }) })
    const args = argsWith(AA, { ...highAllow, nested: ref })
    assert.equal((await g.call(AA, args)).ok, false)
    assert.equal((await g.call(AA, args)).ok, true)
    assert.deepEqual(refusalOf(await g.call(AA, args)), { ok: false, code: HR.code.used })
    assert.equal(g.sent.length, 2)
    assert.equal(g.sent.some(({ args: sent }) => holdsApproval(sent)), false)
  })
  row('HR-NEST-BRIDGE-01', 'plugin client', 'P1 through the real bridge: a plugin\'s scoped client calling approval_answer allow + high with a valid approval inside answer → reaches the link once with no userApproval anywhere; with a malformed one inside answer → ' + HR.code.invalid + ', nothing reaches the link', async (t) => {
    const w = await cardWorld(t)
    const ref = await approvedCard(w, AA)
    const { createHighRiskGate } = await gateModule()
    const guard = createHighRiskGate({ enabled: () => true, useApproval: (r, request, give) => w.questions.useApproval(r, request, give) })
    const calls = []
    const tools = connectorTools(K1_TOOLS)
    const link = {
      status: () => ({ state: TARGET_STATE.connected }), onStatus: () => () => {},
      tools: () => structuredClone(tools), onTools: () => () => {},
      async callTool(name, args) { calls.push({ name, args: structuredClone(args) }); return { ok: true, accepted: true } },
    }
    const bridge = (await importBound(HR.bridge)).createBridge({ link, guard })
    t.after(() => bridge.close?.())
    bridge.mount({ register() { return () => {} } })
    const client = bridge.bridge(HR.plugin, [...HR.tools])
    assert.equal((await client.call(AA, argsWith(AA, { ...highAllow, nested: 'fbtest' }))).code, HR.code.invalid)
    assert.deepEqual(calls, [])
    assert.equal((await client.call(AA, argsWith(AA, { ...highAllow, nested: ref }))).ok, true)
    assert.equal(calls.length, 1)
    assert.equal(holdsApproval(calls[0].args), false, 'userApproval reached the link: ' + json(calls[0].args))
  })
}
