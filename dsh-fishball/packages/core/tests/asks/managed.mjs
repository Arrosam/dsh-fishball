/**
 * Phase 2 black-box rows: managed-session questions and plan reviews as rows in Fishball's "Waiting
 * for you" pile (the lead's requirements R1–R10 of 2026-11-28; K1 `question_answer` and the
 * descriptor's `questions`; K3 ask-card.d.ts `kind` / `questions`). The implementation was not read.
 *
 * Level: integration, F-ASKCARD's world (world.mjs): the real cards table, one fake link per target,
 * polled K1 pages through `take(page, source)`, and the createAsks() members the target runtime calls
 * (`handedToUser`, `escalatePending`, `retryHandoffs`, `answered`).
 *
 * Techniques:
 * - EP MANAGED-EP-01: offer type (question / plan-review / permission) × how it is recorded and listed;
 *   malformed `questions` partitions (absent, empty, not an array, an item without its text);
 * - DT MANAGED-DT-01: turn-end hand-off: record (question / plan-review / permission with flag
 *   true/false/absent, already filed, retired) × connector result (ok / disconnected / expired);
 * - EP + BVA MANAGED-EP-02: one row answer against the question's options (single / multi / free text),
 *   at the edges 0, 1, 2 selections and with or without custom text;
 * - ST MANAGED-ST-01: collecting a multi-question call: pending → collected → final send →
 *   answered / closed / still open, by the final send's result;
 * - BVA MANAGED-BVA-01: plan-review feedback at the blank / non-blank edge;
 * - DT MANAGED-DT-02: answer shape × card kind → sent or invalid-arguments;
 * - ST MANAGED-ST-02: a filed card closed by settlement, retirement or Fishball's own answer;
 * - MANAGED-UC-01: two concurrent answers; MANAGED-ROUTE-01: the answer route's two new bodies.
 * Added after review (R11–R13):
 * - DT MANAGED-DT-03: the final batch send's refusal code → collected answers cleared or kept;
 * - DT MANAGED-DT-04: turn-end hand-off answered expired × approvals_list result → filed or not;
 * - EP MANAGED-EP-03: the legacy ask_user tool × offer type → unknown-offer or filed.
 * Added for the panel-wide Skip (the user, 2026-11-30, R7):
 * - DT MANAGED-SKIP-DT-01: a multi-question card with "(Recommended)" option labels × how the skips
 *   arrive (all in one answer / one row at a time) → one question_answer of {id, selected: []} only;
 * - ST + BVA MANAGED-SKIP-ST-01: a partial skip (1 row, then the other 2; 2 rows, then the last 1) →
 *   pending → collected → one final send whose skipped items carry no labels and no custom.
 */
import assert from 'node:assert/strict'
import test from 'node:test'
import { caseName } from 'fishball-test-helpers/cases'
import { APPROVAL_DECISION, PLAN_REVIEW, REFUSAL } from 'fishball-test-helpers/connector-contract/mcp-schema'
import { ASK_TOOL, CODE, EVENT_TYPE, K3, ROUTE, TOOL, WAIT } from './constants.mjs'
import { askEvent, offerOf, request, retirementOf, routesFor, settlementOf, turns, worldFor } from './world.mjs'
import { SOURCE, askHandle } from '../support/targets-oracle.mjs'

const T = { timeout: WAIT.testMs }
const row = (id, part, title, fn) => test(caseName(id, part, title), T, fn)
const json = (value) => JSON.stringify(value)
const OK = Object.freeze({ ok: true })
const refused = (code) => ({ ok: false, code })

/** Every value the oracles read: the requirements' words and this file's fixture data. */
const M = Object.freeze({
  id: Object.freeze({
    ep01: 'MANAGED-EP-01', ep02: 'MANAGED-EP-02', dt01: 'MANAGED-DT-01', dt02: 'MANAGED-DT-02',
    st01: 'MANAGED-ST-01', st02: 'MANAGED-ST-02', bva01: 'MANAGED-BVA-01', uc01: 'MANAGED-UC-01', route: 'MANAGED-ROUTE-01',
    dt03: 'MANAGED-DT-03', dt04: 'MANAGED-DT-04', ep03: 'MANAGED-EP-03',
    skipDt: 'MANAGED-SKIP-DT-01', skipSt: 'MANAGED-SKIP-ST-01',
  }),
  /** R7: the suffix a recommended option's label ends in (test data; a skip must not pick it). */
  recommended: ' (Recommended)',
  /** R11: final-send refusals that clear the collected answers, and those that keep them. */
  clearing: Object.freeze([REFUSAL.limitExceeded, REFUSAL.badAnswer]),
  keeping: Object.freeze([CODE.disconnected, CODE.operationFailed]),
  /** R12: an approvals_list refusal and a thrown transport failure (fixture). */
  listRefusal: REFUSAL.unavailable,
  listFault: 'fbtest: approvals_list transport fault',
  otherOffer: 'fbtest-other.r1',
  /** R4: the card kinds by offer type. */
  kindOf: Object.freeze({ [EVENT_TYPE.question]: 'managed-question', [EVENT_TYPE.planReview]: 'plan-review' }),
  types: Object.freeze([EVENT_TYPE.question, EVENT_TYPE.planReview]),
  /** Fixture questions: one single-select, one multi-select, one free-text (no options). */
  labels: Object.freeze({ yes: 'FBTEST-Yes', no: 'FBTEST-No', red: 'FBTEST-Red', green: 'FBTEST-Green', blue: 'FBTEST-Blue', unknown: 'FBTEST-Maybe' }),
  qid: Object.freeze({ single: 'fbtest-q-single', multi: 'fbtest-q-multi', free: 'fbtest-q-free', plan: 'fbtest-q-plan', unknown: 'fbtest-q-unknown' }),
  text: Object.freeze({
    single: 'FBTEST Deploy to staging?', multi: 'FBTEST Which colours?', free: 'FBTEST Anything else?',
    header: 'FBTEST-H Deploy', detail: 'FBTEST-D the single question detail', optionNote: 'FBTEST-O ships now',
    plan: 'FBTEST Approve this plan?', planDetail: 'FBTEST-PLAN 1. migrate 2. test', approveLabel: 'FBTEST-Approve',
    custom: 'FBTEST-C my own words', feedback: 'FBTEST-F tighten step 2',
  }),
  /** R6: the feedback forms around the blank edge, and what is sent (undefined = no feedback key). */
  feedbackRows: Object.freeze([
    ['absent', undefined, undefined],
    ['empty', '', undefined],
    ['spaces only', '   ', undefined],
    ['newline and tab only', '\n\t', undefined],
    ['one character', 'x', 'x'],
    ['padded', '  FBTEST-F tighten step 2 ', 'FBTEST-F tighten step 2'],
  ]),
  autoEscalate: 'autoEscalatePermissions',
  /** Marks a descriptor without `questions` (an `undefined` argument would take the default). */
  absent: Symbol('questions absent'),
  notOpen: 'the card is still listed open',
  notListedOpen: 'the card is not listed open',
})

const Q = Object.freeze({
  single: Object.freeze({ id: M.qid.single, question: M.text.single, header: M.text.header, detail: M.text.detail, options: Object.freeze([Object.freeze({ label: M.labels.yes, description: M.text.optionNote }), Object.freeze({ label: M.labels.no })]), multiSelect: false }),
  multi: Object.freeze({ id: M.qid.multi, question: M.text.multi, options: Object.freeze([{ label: M.labels.red }, { label: M.labels.green }, { label: M.labels.blue }]), multiSelect: true }),
  free: Object.freeze({ id: M.qid.free, question: M.text.free }),
  /** R7: a single and a multi question whose first option is labelled "... (Recommended)", and a free one. */
  recSingle: Object.freeze({ id: M.qid.single, question: M.text.single, options: Object.freeze([{ label: M.labels.yes + M.recommended }, { label: M.labels.no }]), multiSelect: false }),
  recMulti: Object.freeze({ id: M.qid.multi, question: M.text.multi, options: Object.freeze([{ label: M.labels.red + M.recommended }, { label: M.labels.green }, { label: M.labels.blue }]), multiSelect: true }),
  plan: Object.freeze({ id: M.qid.plan, question: M.text.plan, detail: M.text.planDetail, intent: Object.freeze({ kind: PLAN_REVIEW, approve: M.text.approveLabel }) }),
})

// ------------------------------------------------------------------------------------------------
// Shared observations

/** A K1 question / plan-review offer whose descriptor carries `questions` (or the given raw value). */
function managedEvent(type = EVENT_TYPE.question, questions = type === EVENT_TYPE.planReview ? [Q.plan] : [Q.single], options = {}) {
  return askEvent({ ...options, type, extra: questions === M.absent ? {} : { questions: structuredClone(questions) } })
}
const handleOf = (event, source = SOURCE.a) => askHandle(source, event.payload.approvalId)
const cardOf = (w, event, source = SOURCE.a) => w.service.list().find((c) => c.handle === handleOf(event, source))
const isOpen = (w, event) => cardOf(w, event)?.state === K3.state.open
/** The question_answer args identifying `event`'s call (questionId is the approvalId). */
const callOf = (event) => ({ sessionId: event.sourceSessionId, offerId: event.payload.offerId, questionId: event.payload.approvalId })
const questionCalls = (w, source = SOURCE.a) => w.linkOf(source).calls.filter((c) => c.name === TOOL.questionAnswer).map((c) => c.args)
const approvalCalls = (w, source = SOURCE.a) => w.linkOf(source).calls.filter((c) => c.name === TOOL.approvalAnswer).map((c) => c.args)
/** R4: a descriptor question in the row shape. */
function rowOf(q) {
  return {
    id: q.id, question: q.question,
    ...(q.header === undefined ? {} : { header: q.header }),
    ...(q.detail === undefined ? {} : { detail: q.detail }),
    ...(q.options === undefined ? {} : { options: q.options.map((o) => ({ label: o.label, ...(o.description === undefined ? {} : { description: o.description }) })) }),
    ...(q.multiSelect === true ? { multi_select: true } : {}),
  }
}
const pendingIds = (w, event) => (cardOf(w, event)?.questions ?? []).map((q) => q.id)
const pick = (id, selected, custom) => (custom === undefined ? { id, selected } : { id, selected, custom })
const answerRows = (w, event, ...items) => w.service.answer(handleOf(event), { answers: items })

/** R2: Fishball's own accepted question_answer with toUser:true files the card. */
async function handOver(w, event, source = SOURCE.a) {
  await w.asks.handedToUser(source, { ...callOf(event), toUser: true })
  await turns()
}
/** A polled and filed managed card (the starting state of the answer rows). */
async function filedCard(w, ...args) {
  const event = managedEvent(...args)
  await w.poll(event)
  await handOver(w, event)
  assert.ok(isOpen(w, event), 'the handed-over card is not listed open: ' + json(w.service.list()))
  return event
}
const endTurn = async (w, ...events) => { await w.asks.escalatePending(events.map((e) => ({ source: SOURCE.a, eventId: e.eventId }))); await turns() }

// ------------------------------------------------------------------------------------------------

export function registerManagedQuestionCases() {
  // ============================================================== R1 / R2 / R4: recording and filing
  for (const type of M.types) {
    row(M.id.ep01, `recorded unfiled (${type})`, `a polled ${type} offer is recorded but not listed; nothing is sent`, async (t) => {
      const w = await worldFor(t)
      await w.poll(managedEvent(type))
      assert.deepEqual(w.service.list(), [])
      assert.deepEqual(questionCalls(w), [])
    })
    row(M.id.ep01, `filed by handedToUser (${type})`, `handedToUser files the ${type}: one open card with the K3 fields, kind ${M.kindOf[type]}, the pending questions in row shape, and no tool call (no notice)`, async (t) => {
      const w = await worldFor(t)
      const questions = type === EVENT_TYPE.planReview ? [Q.plan] : [Q.single, Q.multi, Q.free]
      const event = managedEvent(type, questions)
      await w.poll(event)
      assert.deepEqual(w.service.list(), [], 'listed before it was handed to the user')
      await handOver(w, event)
      const card = cardOf(w, event)
      assert.ok(card, 'no card after handedToUser: ' + json(w.service.list()))
      const d = event.payload
      assert.deepEqual({
        handle: card.handle, source: card.source, approvalId: card.approvalId, offerId: card.offerId, sessionId: card.sessionId,
        sessionTitle: card.sessionTitle, question: card.question, askedAt: card.askedAt, state: card.state, kind: card.kind, questions: card.questions,
      }, {
        handle: handleOf(event), source: { ...SOURCE.a }, approvalId: d.approvalId, offerId: d.offerId, sessionId: event.sourceSessionId,
        sessionTitle: d.title, question: d.prompt, askedAt: d.at, state: K3.state.open, kind: M.kindOf[type], questions: questions.map(rowOf),
      })
      assert.ok(Array.isArray(card.choices), 'the card has no choices array')
      assert.ok(!json(card).includes(M.text.approveLabel), 'the plan-review intent is exposed')
      assert.deepEqual(w.linkOf(SOURCE.a).calls.filter((c) => c.name !== TOOL.approvalsList), [], 'handedToUser made a tool call (a notice?)')
    })
  }
  row(M.id.ep01, 'empty title', 'a managed question whose descriptor title is "" → sessionTitle null', async (t) => {
    const w = await worldFor(t)
    const event = await filedCard(w, EVENT_TYPE.question, [Q.single], { title: '' })
    assert.equal(cardOf(w, event).sessionTitle, null)
  })
  row(M.id.ep01, 'multiSelect false', 'a question with multiSelect false is not shown multi_select', async (t) => {
    const w = await worldFor(t)
    const event = await filedCard(w, EVENT_TYPE.question, [Q.single])
    assert.notEqual(cardOf(w, event).questions[0].multi_select, true)
  })
  for (const [label, questions] of [
    ['questions absent', M.absent], ['questions empty', []], ['questions not an array', M.text.single], ['an item without question text', [{ id: M.qid.single }]],
  ]) {
    row(M.id.ep01, `malformed: ${label}`, `a question offer with ${label} is ignored: neither handedToUser nor turn end files it, nothing is sent`, async (t) => {
      const w = await worldFor(t)
      const event = managedEvent(EVENT_TYPE.question, questions)
      await w.poll(event)
      await handOver(w, event)
      await endTurn(w, event)
      assert.deepEqual(w.service.list(), [])
      assert.deepEqual(questionCalls(w), [])
    })
  }

  // ============================================================== R3: turn end hand-off (DT)
  for (const type of M.types) {
    for (const [rule, result, filed] of [
      ['ok', { ok: true, accepted: true }, true],
      ['expired', refused(CODE.expired), false],
    ]) {
      row(M.id.dt01, `${type} × ${rule}`, `turn end hands an open unfiled ${type} to the user with question_answer {sessionId, offerId, questionId, toUser:true}; ${filed ? 'ok → filed' : 'not ok → no card'}`, async (t) => {
        const w = await worldFor(t)
        const event = managedEvent(type)
        await w.poll(event)
        w.link.answers.push(result)
        await endTurn(w, event)
        assert.deepEqual(questionCalls(w), [{ ...callOf(event), toUser: true }])
        assert.equal(isOpen(w, event), filed, json(w.service.list()))
        assert.deepEqual(approvalCalls(w), [])
      })
    }
  }
  row(M.id.dt01, 'disconnected → retried', 'a hand-off answered disconnected files nothing; retryHandoffs(source) sends it again and its ok files the card', async (t) => {
    const w = await worldFor(t)
    const event = managedEvent()
    await w.poll(event)
    w.link.answers.push(refused(CODE.disconnected))
    await endTurn(w, event)
    assert.equal(cardOf(w, event), undefined, 'a disconnected hand-off filed a card')
    await w.asks.retryHandoffs(SOURCE.a)
    await turns()
    assert.deepEqual(questionCalls(w), [{ ...callOf(event), toUser: true }, { ...callOf(event), toUser: true }])
    assert.ok(isOpen(w, event), 'the retried hand-off did not file the card')
  })
  row(M.id.dt01, 'expired → not retried', 'a hand-off answered expired is not retried by retryHandoffs', async (t) => {
    const w = await worldFor(t)
    const event = managedEvent()
    await w.poll(event)
    w.link.answers.push(refused(CODE.expired))
    await endTurn(w, event)
    await w.asks.retryHandoffs(SOURCE.a)
    await turns()
    assert.equal(questionCalls(w).length, 1)
    assert.equal(cardOf(w, event), undefined)
  })
  row(M.id.dt01, 'already filed', 'a question already handed to the user is not handed off again at turn end', async (t) => {
    const w = await worldFor(t)
    const event = await filedCard(w)
    await endTurn(w, event)
    assert.deepEqual(questionCalls(w), [])
    assert.ok(isOpen(w, event))
  })
  row(M.id.dt01, 'retired before turn end', 'a question retired before turn end is not handed off', async (t) => {
    const w = await worldFor(t)
    const event = managedEvent()
    await w.poll(event, retirementOf(event.eventId))
    await endTurn(w, event)
    assert.deepEqual(questionCalls(w), [])
    assert.deepEqual(w.service.list(), [])
  })
  for (const [label, flag, escalated] of [['flag true', true, true], ['flag false', false, false], ['flag absent', undefined, false]]) {
    row(M.id.dt01, `permission, ${label}`, `a permission at turn end (${label}) → ${escalated ? 'one approval_answer with decision escalate' : 'nothing sent'}; never a question_answer`, async (t) => {
      const w = await worldFor(t)
      const event = askEvent({ type: EVENT_TYPE.permission, extra: flag === undefined ? {} : { [M.autoEscalate]: flag } })
      await w.poll(event)
      await endTurn(w, event)
      const decisions = approvalCalls(w).map((a) => ({ approvalId: a.approvalId, offerId: a.offerId, decision: a.answer?.decision }))
      assert.deepEqual(decisions, escalated ? [{ approvalId: event.payload.approvalId, offerId: event.payload.offerId, decision: APPROVAL_DECISION.escalate }] : [])
      assert.deepEqual(questionCalls(w), [])
    })
  }

  // ============================================================== R5: one row answer (EP + BVA)
  for (const [label, q, item, accepted] of [
    ['single, one offered label', Q.single, pick(M.qid.single, [M.labels.yes]), true],
    ['single, custom only', Q.single, pick(M.qid.single, [], M.text.custom), true],
    ['single, skip (no selection, no custom)', Q.single, pick(M.qid.single, []), true],
    ['single, two labels', Q.single, pick(M.qid.single, [M.labels.yes, M.labels.no]), false],
    ['single, one label and custom', Q.single, pick(M.qid.single, [M.labels.yes], M.text.custom), false],
    ['single, a label not offered', Q.single, pick(M.qid.single, [M.labels.unknown]), false],
    ['multi, two labels', Q.multi, pick(M.qid.multi, [M.labels.red, M.labels.blue]), true],
    ['multi, all three labels and custom', Q.multi, pick(M.qid.multi, [M.labels.red, M.labels.green, M.labels.blue], M.text.custom), true],
    ['multi, one offered and one not', Q.multi, pick(M.qid.multi, [M.labels.red, M.labels.unknown]), false],
    ['free text, custom', Q.free, pick(M.qid.free, [], M.text.custom), true],
    ['free text, a label', Q.free, pick(M.qid.free, [M.labels.yes]), false],
    ['unknown question id', Q.single, pick(M.qid.unknown, []), false],
  ]) {
    row(M.id.ep02, label, `a single-question card answered with ${label} → ${accepted ? 'one question_answer with that item at once; the card is answered' : 'invalid-arguments, nothing sent, the card stays open'}`, async (t) => {
      const w = await worldFor(t)
      const event = await filedCard(w, EVENT_TYPE.question, [q])
      const result = await answerRows(w, event, item)
      if (accepted) {
        assert.deepEqual(result, OK)
        assert.deepEqual(questionCalls(w), [{ ...callOf(event), answers: [item] }])
        assert.equal(isOpen(w, event), false, M.notOpen)
        assert.equal(cardOf(w, event)?.state ?? K3.state.answered, K3.state.answered)
      } else {
        assert.deepEqual(result, refused(CODE.invalidArguments))
        assert.deepEqual(questionCalls(w), [])
        assert.deepEqual(pendingIds(w, event), [q.id])
      }
    })
  }

  // ============================================================== R5 / R7: collecting a multi-question call (ST)
  row(M.id.st01, '1 collect then send', 'three questions answered last-first: each but the last is collected ({ok:true}, nothing sent, gone from questions); a collected one again → already-settled; the last sends ONE question_answer with all three in the original order', async (t) => {
    const w = await worldFor(t)
    const event = await filedCard(w, EVENT_TYPE.question, [Q.single, Q.multi, Q.free])
    const free = pick(M.qid.free, [])
    const multi = pick(M.qid.multi, [M.labels.green])
    const single = pick(M.qid.single, [M.labels.no])
    assert.deepEqual(await answerRows(w, event, free), OK)
    assert.deepEqual(pendingIds(w, event), [M.qid.single, M.qid.multi])
    assert.deepEqual(await answerRows(w, event, free), refused(CODE.alreadySettled))
    assert.deepEqual(await answerRows(w, event, multi), OK)
    assert.deepEqual(pendingIds(w, event), [M.qid.single])
    assert.deepEqual(questionCalls(w), [], 'a partial answer was sent')
    assert.ok(isOpen(w, event), 'the card closed before its last question')
    assert.deepEqual(await answerRows(w, event, single), OK)
    assert.deepEqual(questionCalls(w), [{ ...callOf(event), answers: [single, multi, free] }])
    assert.equal(isOpen(w, event), false, M.notOpen)
  })
  for (const [label, result, open] of [
    ['already-settled', refused(CODE.alreadySettled), false],
    ['expired', refused(CODE.expired), false],
    ['disconnected', refused(CODE.disconnected), true],
  ]) {
    row(M.id.st01, `final send ${label}`, `the final send answered ${label} → the card ${open ? 'stays open' : 'closes'}`, async (t) => {
      const w = await worldFor(t)
      const event = await filedCard(w, EVENT_TYPE.question, [Q.single, Q.free])
      assert.deepEqual(await answerRows(w, event, pick(M.qid.free, [], M.text.custom)), OK)
      w.link.answers.push(result)
      const answered = await answerRows(w, event, pick(M.qid.single, [M.labels.yes]))
      assert.equal(answered.ok, false, json(answered))
      if (open) assert.equal(answered.code, CODE.disconnected)
      assert.equal(questionCalls(w).length, 1)
      assert.equal(isOpen(w, event), open, json(w.service.list()))
    })
  }

  // ============================================================== R6: plan review (BVA over feedback)
  row(M.id.bva01, 'approve', 'approve:true → question_answer {sessionId, offerId, questionId, approve:true}, no feedback; the card is answered', async (t) => {
    const w = await worldFor(t)
    const event = await filedCard(w, EVENT_TYPE.planReview)
    assert.deepEqual(await w.service.answer(handleOf(event), { approve: true }), OK)
    assert.deepEqual(questionCalls(w), [{ ...callOf(event), approve: true }])
    assert.equal(isOpen(w, event), false, M.notOpen)
  })
  for (const [label, feedback, sent] of M.feedbackRows) {
    row(M.id.bva01, `reject, feedback ${label}`, `approve:false with feedback ${label} → approve:false ${sent === undefined ? 'and no feedback key' : 'and the trimmed feedback'}`, async (t) => {
      const w = await worldFor(t)
      const event = await filedCard(w, EVENT_TYPE.planReview)
      const body = feedback === undefined ? { approve: false } : { approve: false, feedback }
      assert.deepEqual(await w.service.answer(handleOf(event), body), OK)
      assert.deepEqual(questionCalls(w), [{ ...callOf(event), approve: false, ...(sent === undefined ? {} : { feedback: sent }) }])
    })
  }

  // ============================================================== R6: answer shape × card kind (DT)
  for (const [label, type, body] of [
    ['plan review × approve with feedback', EVENT_TYPE.planReview, { approve: true, feedback: 'x' }],
    ['plan review × answers', EVENT_TYPE.planReview, { answers: [pick(M.qid.plan, [])] }],
    ['managed question × choice', EVENT_TYPE.question, { choice: APPROVAL_DECISION.allow }],
    ['managed question × approve', EVENT_TYPE.question, { approve: true }],
    ['permission × answers', EVENT_TYPE.permission, { answers: [pick(M.qid.single, [])] }],
    ['permission × approve', EVENT_TYPE.permission, { approve: true }],
  ]) {
    row(M.id.dt02, label, `${label} → invalid-arguments; nothing is sent; the card stays open`, async (t) => {
      const w = await worldFor(t)
      let event
      if (type === EVENT_TYPE.permission) {
        event = askEvent({ type })
        assert.equal((await w.file(event))?.ok, true, 'the permission was not filed')
      } else {
        event = await filedCard(w, type)
      }
      assert.deepEqual(await w.service.answer(handleOf(event), body), refused(CODE.invalidArguments))
      assert.deepEqual(questionCalls(w), [])
      assert.deepEqual(approvalCalls(w), [])
      assert.ok(isOpen(w, event))
    })
  }
  row(M.id.dt02, 'permission × choice', 'a permission card still answers {choice:allow} with one approval_answer, beside a managed card', async (t) => {
    const w = await worldFor(t)
    const managed = await filedCard(w)
    const permission = askEvent({ type: EVENT_TYPE.permission })
    assert.equal((await w.file(permission))?.ok, true)
    assert.deepEqual(await w.service.answer(handleOf(permission), { choice: APPROVAL_DECISION.allow }), OK)
    assert.equal(approvalCalls(w).length, 1)
    assert.deepEqual(questionCalls(w), [])
    assert.ok(isOpen(w, managed), 'the managed card changed')
    assert.equal(cardOf(w, permission).kind, undefined, 'a permission card has a kind')
  })

  // ============================================================== R7: closing a filed card (ST)
  for (const [how, close] of [
    ['a settlement', (w, e) => w.poll(settlementOf(e.payload.approvalId))],
    ['a retirement', (w, e) => w.poll(retirementOf(e.eventId))],
    ["Fishball's own answer", (w, e) => w.asks.answered(SOURCE.a, { ...callOf(e), answers: [pick(M.qid.single, [M.labels.yes])] })],
  ]) {
    row(M.id.st02, `closed by ${how}`, `a filed managed card is closed by ${how}; a late answer sends nothing`, async (t) => {
      const w = await worldFor(t)
      const event = await filedCard(w)
      await close(w, event)
      await turns()
      assert.equal(isOpen(w, event), false, M.notOpen)
      const late = await answerRows(w, event, pick(M.qid.single, [M.labels.yes]))
      assert.equal(late.ok, false, json(late))
      assert.deepEqual(questionCalls(w), [])
    })
  }

  // ============================================================== R8: first answer wins
  row(M.id.uc01, 'concurrent answers', 'two concurrent answers to one single-question card → exactly one question_answer; the other answer is refused', async (t) => {
    const w = await worldFor(t)
    const event = await filedCard(w)
    let release
    w.link.answers.push({ hold: new Promise((resolve) => { release = resolve }) })
    const first = answerRows(w, event, pick(M.qid.single, [M.labels.yes]))
    const second = answerRows(w, event, pick(M.qid.single, [M.labels.no]))
    await turns()
    release()
    const results = await Promise.all([first, second])
    assert.equal(questionCalls(w).length, 1, json(questionCalls(w)))
    assert.deepEqual(results.map((r) => r.ok).sort(), [false, true], json(results))
  })

  // ============================================================== R9: the answer route
  for (const [label, type, bodyOf, expected] of [
    ['{handle, answers}', EVENT_TYPE.question, (e) => ({ handle: handleOf(e), answers: [pick(M.qid.single, [M.labels.yes])] }), (e) => ({ ...callOf(e), answers: [pick(M.qid.single, [M.labels.yes])] })],
    ['{handle, approve, feedback}', EVENT_TYPE.planReview, (e) => ({ handle: handleOf(e), approve: false, feedback: M.text.feedback }), (e) => ({ ...callOf(e), approve: false, feedback: M.text.feedback })],
  ]) {
    row(M.id.route, label, `POST ${ROUTE.answer} ${label} → 200 {ok:true}; one question_answer`, async (t) => {
      const w = await worldFor(t)
      const event = await filedCard(w, type)
      const { routes, dispose } = routesFor(w)
      t.after(dispose)
      const response = await routes.get(ROUTE.answer).fetch(request(ROUTE.answer, ROUTE.post, bodyOf(event)))
      assert.equal(response.status, ROUTE.status.ok)
      assert.deepEqual(await response.json(), OK)
      assert.deepEqual(questionCalls(w), [expected(event)])
    })
  }

  // ============================================================== R11: final-send refusal × collected answers (DT)
  for (const code of [...M.clearing, ...M.keeping]) {
    const cleared = M.clearing.includes(code)
    row(M.id.dt03, `multi × ${code}`, `a two-question card, one collected, final send refused ${code} → the card stays open and ${cleared ? 'every question is listed again (collected answers cleared)' : 'only the last question is listed (collected answer kept)'}`, async (t) => {
      const w = await worldFor(t)
      const event = await filedCard(w, EVENT_TYPE.question, [Q.single, Q.free])
      const free = pick(M.qid.free, [], M.text.custom)
      const single = pick(M.qid.single, [M.labels.yes])
      assert.deepEqual(await answerRows(w, event, free), OK)
      w.link.answers.push(refused(code))
      const answered = await answerRows(w, event, single)
      assert.equal(answered.ok, false, json(answered))
      assert.ok(isOpen(w, event), M.notListedOpen)
      assert.deepEqual(pendingIds(w, event), cleared ? [M.qid.single, M.qid.free] : [M.qid.single])
      // The next state: cleared → both must be answered again; kept → the last alone sends the whole batch.
      if (cleared) assert.deepEqual(await answerRows(w, event, free), OK, 'a cleared answer could not be given again')
      assert.deepEqual(await answerRows(w, event, single), OK)
      assert.deepEqual(questionCalls(w), [{ ...callOf(event), answers: [single, free] }, { ...callOf(event), answers: [single, free] }])
      assert.equal(isOpen(w, event), false, M.notOpen)
    })
  }
  row(M.id.dt03, `single × ${M.clearing[0]}`, `a single-question card whose send is refused ${M.clearing[0]} stays open with its one question; a new answer sends again`, async (t) => {
    const w = await worldFor(t)
    const event = await filedCard(w)
    w.link.answers.push(refused(M.clearing[0]))
    assert.equal((await answerRows(w, event, pick(M.qid.single, [M.labels.yes]))).ok, false)
    assert.ok(isOpen(w, event))
    assert.deepEqual(pendingIds(w, event), [M.qid.single])
    assert.deepEqual(await answerRows(w, event, pick(M.qid.single, [M.labels.no])), OK)
    assert.equal(questionCalls(w).length, 2)
  })

  // ============================================================== R12: expired hand-off × approvals_list (DT)
  for (const type of M.types) {
    for (const [rule, listed, filed] of [
      ['listed with its offerId', (e) => ({ ok: true, approvals: [structuredClone(e.payload)] }), true],
      ['listed under another offerId', (e) => ({ ok: true, approvals: [{ ...structuredClone(e.payload), offerId: M.otherOffer }] }), false],
      ['empty list', () => ({ ok: true, approvals: [] }), false],
      ['approvals_list refused', () => refused(M.listRefusal), false],
      ['approvals_list throws', () => ({ reject: new Error(M.listFault) }), false],
    ]) {
      row(M.id.dt04, `${type} × ${rule}`, `turn-end hand-off of a ${type} answered expired → approvals_list {sessionId}; ${rule} → ${filed ? 'filed anyway' : 'no card'}`, async (t) => {
        const w = await worldFor(t)
        const event = managedEvent(type)
        await w.poll(event)
        w.link.approvals.set(event.sourceSessionId, listed(event))
        w.link.answers.push(refused(CODE.expired))
        await endTurn(w, event)
        assert.deepEqual(questionCalls(w), [{ ...callOf(event), toUser: true }])
        assert.deepEqual(w.link.listed(), [{ sessionId: event.sourceSessionId }])
        assert.equal(isOpen(w, event), filed, json(w.service.list()))
      })
    }
  }

  // ============================================================== R7 (2026-11-30): skipping a managed card (DT, ST + BVA)
  const recommendedCard = [Q.recSingle, Q.recMulti, Q.free]
  const skipOf = (q) => pick(q.id, [])
  /** The one question_answer after skipping every row: all {id, selected: []}, no labels, no custom, in question order. */
  function expectAllSkipped(w, event) {
    const calls = questionCalls(w)
    assert.equal(calls.length, 1, 'exactly one question_answer: ' + json(calls))
    assert.deepEqual(calls[0], { ...callOf(event), answers: recommendedCard.map(skipOf) })
    for (const item of calls[0].answers) {
      assert.deepEqual(item.selected, [], 'a skipped item carries no labels: ' + json(item))
      assert.ok(!('custom' in item), 'a skipped item carries no custom: ' + json(item))
    }
    assert.ok(!json(calls[0]).includes(M.recommended.trim()), 'no "(Recommended)" label was sent')
    assert.equal(isOpen(w, event), false, M.notOpen)
  }
  row(M.id.skipDt, 'all skipped in one answer', 'a 3-question card with "(Recommended)" labels answered once with every item {id, selected: []} → {ok:true} and exactly one question_answer whose answers are all {id, selected: []}', async (t) => {
    const w = await worldFor(t)
    const event = await filedCard(w, EVENT_TYPE.question, recommendedCard)
    assert.deepEqual(await answerRows(w, event, ...recommendedCard.map(skipOf)), OK)
    expectAllSkipped(w, event)
  })
  row(M.id.skipDt, 'skipped one row at a time', 'the same card skipped row by row (last first) → the first two are collected (nothing sent); the last sends exactly one question_answer, all {id, selected: []}', async (t) => {
    const w = await worldFor(t)
    const event = await filedCard(w, EVENT_TYPE.question, recommendedCard)
    for (const q of [...recommendedCard].reverse()) {
      assert.deepEqual(await answerRows(w, event, skipOf(q)), OK, q.id)
      if (q !== recommendedCard[0]) assert.deepEqual(questionCalls(w), [], 'sent before the last skip')
    }
    expectAllSkipped(w, event)
  })
  for (const first of [1, 2]) {
    row(M.id.skipSt, `skip ${first} then ${recommendedCard.length - first}`, `a partial skip of ${first} row(s) is collected (still open, the rest pending, nothing sent); skipping the rest later sends ONE question_answer, every item {id, selected: []}`, async (t) => {
      const w = await worldFor(t)
      const event = await filedCard(w, EVENT_TYPE.question, recommendedCard)
      const head = recommendedCard.slice(0, first)
      const rest = recommendedCard.slice(first)
      assert.deepEqual(await answerRows(w, event, ...head.map(skipOf)), OK)
      assert.deepEqual(questionCalls(w), [], 'a partial skip was sent')
      assert.ok(isOpen(w, event), M.notListedOpen)
      assert.deepEqual(pendingIds(w, event), rest.map((q) => q.id))
      assert.deepEqual(await answerRows(w, event, ...rest.map(skipOf)), OK)
      expectAllSkipped(w, event)
    })
  }
  row(M.id.skipSt, 'skip beside an answer', 'one row answered with its "(Recommended)" label first, the other two skipped later → one question_answer: the chosen label for that row, {id, selected: []} for the skipped ones', async (t) => {
    const w = await worldFor(t)
    const event = await filedCard(w, EVENT_TYPE.question, recommendedCard)
    const chosen = pick(Q.recSingle.id, [Q.recSingle.options[0].label])
    assert.deepEqual(await answerRows(w, event, chosen), OK)
    assert.deepEqual(await answerRows(w, event, skipOf(Q.recMulti), skipOf(Q.free)), OK)
    assert.deepEqual(questionCalls(w), [{ ...callOf(event), answers: [chosen, skipOf(Q.recMulti), skipOf(Q.free)] }])
  })

  // ============================================================== R13: the legacy ask_user tool (EP)
  for (const type of M.types) {
    row(M.id.ep03, type, `ask_user({offer_id}) for a polled ${type} → unknown-offer; nothing filed or sent`, async (t) => {
      const w = await worldFor(t)
      const event = managedEvent(type)
      await w.poll(event)
      assert.deepEqual(await w.tool.execute({ [ASK_TOOL.arg]: offerOf(event) }), refused(CODE.unknownOffer))
      assert.deepEqual(w.service.list(), [])
      assert.deepEqual(questionCalls(w), [])
    })
  }
  row(M.id.ep03, EVENT_TYPE.permission, 'ask_user({offer_id}) for a polled permission beside a managed question → the permission is filed; the question is not', async (t) => {
    const w = await worldFor(t)
    const question = managedEvent()
    const permission = askEvent({ type: EVENT_TYPE.permission })
    await w.poll(question, permission)
    assert.equal((await w.tool.execute({ [ASK_TOOL.arg]: offerOf(permission) }))?.ok, true)
    assert.deepEqual(w.service.list().map((c) => c.handle), [handleOf(permission)])
  })
}
