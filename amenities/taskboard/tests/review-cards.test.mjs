// The owner's decision of 2026-12-11 (T1–T4): a pending review is a question card in the waiting panel, exactly like
// Fishball's question card. The Task Board registers waiting source REVIEW_CARD.source with a questions provider (no rows);
// core's admitted reply decides the review through the owner service (Approve or Send back), a refusal propagating so core
// keeps the card pending. The routes' own decision tables are owner-approve and send-back (TBSB-*); the feedback provider is
// acceptance-block-hooks (TBPICK-FEEDBACK-ST). Techniques: equivalence classes of the reply (selection × custom), the
// boundaries of "exactly [label]" and of a blank custom, the card's transitions (filed → refreshed → decided / replaced).
// The card's words follow DSH's language preference (the owner, 2026-12-16); this world leaves it unset, so they are
// English here (review-locale.test.mjs covers the preference itself).
import assert from 'node:assert/strict'
import { until } from 'fishball-test-helpers/wait'
import { APPROVE, CARD_ANSWER, FAKE_CORE, FIXTURE, PROCEDURE, REVIEW_CARD, SEND_BACK, SESSION_STATE, STATUS, TARGET, TOOL, WAIT, codePoints } from './system/constants.mjs'
import { inputs, row, sessionOf, setWorker, worker } from './system/cases.mjs'
import { activityHas, openTask, reviewTask, sessionOps } from './system/owner.mjs'
import { inReview, reviewStep, staff, startedTask, STEP_REVIEW, stepOk, stepsOf, taskWith, assertStatuses } from './system/procedures.mjs'
import { answerOutcome, answerReview, assertRoster, reviewCard, reviewCards } from './system/waiting.mjs'
import { connected, failed, json, sharedWorld } from './system/world.mjs'

const world = sharedWorld('tb-review-cards')
const { status: STEP_STATUS, step: STEP } = PROCEDURE
const { option: OPTION, question: QUESTION } = REVIEW_CARD
const watch = Object.freeze({ kind: FAKE_CORE.watch.waiting, name: REVIEW_CARD.source })
const changes = (tb) => tb.call('coreWatchCount', watch)
/** Test data: session titles that tell rosters apart; an untitled session is listed by its id. */
const TITLE = Object.freeze({ a: 'fbtest step A worker', b: 'fbtest step B worker', untitled: '' })
/** Test data: the feedback typed on a card (surrounding blanks are trimmed by the decision). */
const typed = (label) => '  ' + SEND_BACK.feedback(label) + ' \n'
/** Test data: a multibyte/astral card answer of exactly `length` code points, trimmed and complete. */
const longFeedback = (label, length = CARD_ANSWER.long) => {
  const text = CARD_ANSWER.make(label, length)
  assert.equal(codePoints(text), length, 'harness: ' + length + ' code points')
  return text
}
const cardById = async (tb, cardId) => (await reviewCards(tb)).find((c) => c.cardId === cardId)

/**
 * T1: the card's identity, header, question, its two options (the accept label, then send back marked needsNote; v2
 * 2026-12-15), choiceRequired and the Markdown detail's review fields in order (the world's language: English, the preference unset).
 */
function assertCard(card, task, review, question, option) {
  assert.deepEqual([card?.cardId, card?.askedAt, card?.question?.id, card?.question?.header, card?.question?.question, card?.question?.options, card?.question?.choiceRequired],
    [review.id, task.updatedAt, review.id, task.title, question, [{ label: option }, { label: OPTION.sendBack, needsNote: true }], true], 'the card: ' + json(card))
  assert.equal(Object.hasOwn(card?.question ?? {}, 'maxLength'), false, 'the review card question carries no maxLength bound: ' + json(card))
  const detail = String(card.question.detail ?? '')
  const at = [REVIEW_CARD.heading.what, review.whatToReview, REVIEW_CARD.heading.how, review.howToVerify].map((s) => detail.indexOf(s))
  assert.ok(at.every((i, n) => i >= 0 && (n === 0 || i > at[n - 1])), REVIEW_CARD.heading.what + ', then ' + REVIEW_CARD.heading.how + ', each with its text: ' + json(detail))
}
/** A decision with no effect: resolves; the task (version, status, review), the notices and the card are as before. */
async function assertNoOp(tb, id, cardId, answer, why) {
  await tb.quiet()
  const [before, mark] = [await tb.task(id), await tb.noticeMark()]
  await answerReview(tb, cardId, answer)
  await tb.quiet()
  const after = await tb.task(id)
  assert.deepEqual([after.status, after.version, after.review?.id ?? null, await tb.noticeMark()], [before.status, before.version, before.review?.id ?? null, mark], why + ': nothing changed: ' + json(after))
}
/** T3: the reply refused by the service rejects (core keeps the card); task and card unchanged, nothing told or stopped. */
async function assertPropagated(tb, id, cardId, answer, why) {
  const [before, mark, bridge] = [await tb.task(id), await tb.noticeMark(), await tb.call('coreBridgeCount')]
  await assert.rejects(answerReview(tb, cardId, answer), why + ': the refusal propagates')
  const after = await tb.task(id)
  assert.deepEqual([after.status, after.version, after.review?.id, await tb.noticeMark(), await sessionOps(tb, bridge)], [before.status, before.version, before.review?.id, mark, []], why + ': nothing changed')
  assert.ok(await cardById(tb, cardId), why + ': the card stays pending')
}
/** A final review awaiting the owner with one idle session (titled FIXTURE.remoteTitle); answers {id, task, reviewId}. */
async function filed(tb, label) {
  const id = await openTask(tb, 'review card ' + label, STATUS.awaitingReview)
  await tb.quiet()
  const task = await tb.task(id)
  return { id, task, reviewId: task.review.id, session: task.sessions[0] }
}
/** Attaches a new idle session titled `title` to the plain task `id`; answers its session id. */
async function staffFree(tb, id, title) {
  const s = await worker(tb, { title })
  await tb.attach(id, s, TARGET.a.targetId)
  return s
}
const idleLine = (name) => REVIEW_CARD.sessionLine(name, SESSION_STATE.idle)

// ================================================================ T1: the cards
row(world, 'RC-T1-01', 'final review card', 'T1: an awaiting_review task with an idle titled session and an idle untitled one has one card: cardId and question.id the review id, askedAt its updatedAt, header its title, the final question ' + QUESTION.final + ', options exactly [' + OPTION.final + ', ' + OPTION.sendBack + ' (needsNote)], choiceRequired, detail ' + REVIEW_CARD.heading.what + ' / ' + REVIEW_CARD.heading.how + ' with the review\'s texts and ' + REVIEW_CARD.heading.sessions + ' "- <title or sessionId> (idle)" lines; the source lists no rows; the old row source is gone and the feedback source stays', async (tb) => {
  const id = await tb.addOne(FIXTURE.title('review card final'))
  await staffFree(tb, id, FIXTURE.remoteTitle)
  const untitled = await staffFree(tb, id, TITLE.untitled)
  await tb.ok(TOOL.update, { id, status: STATUS.awaitingReview, review: { whatToReview: 'fbtest what ' + id, howToVerify: 'fbtest how ' + id } })
  await tb.quiet()
  const t = await tb.task(id)
  const card = await reviewCard(tb, id)
  assertCard(card, t, t.review, QUESTION.final, OPTION.final)
  assertRoster(card, [idleLine(FIXTURE.remoteTitle), idleLine(untitled)])
  assert.deepEqual(await tb.call('coreWaitingRows', { source: REVIEW_CARD.source }), [], 'T1: rows list() is empty')
  const sources = await tb.call('coreWaitingSources')
  assert.deepEqual([REVIEW_CARD.source, REVIEW_CARD.feedbackSource, REVIEW_CARD.retiredSource].map((s) => sources.includes(s)), [true, true, false], 'sources: ' + json(sources))
})
row(world, 'RC-T1-02', 'no roster', 'T1: an awaiting_review task without a session: the card has the review texts and no ' + REVIEW_CARD.heading.sessions + ' section; an in_progress, a blocked and a done task have no card', async (tb) => {
  const id = await reviewTask(tb, 'review card unstaffed')
  const t = await tb.task(id)
  const card = await reviewCard(tb, id)
  assertCard(card, t, t.review, QUESTION.final, OPTION.final)
  assertRoster(card, [])
  const others = [await openTask(tb, 'review card in progress', STATUS.inProgress), await openTask(tb, 'review card blocked', STATUS.blocked), await tb.addOne(FIXTURE.title('review card done'))]
  await tb.ok(TOOL.update, { id: others[2], status: STATUS.done })
  await tb.quiet()
  for (const other of others) assert.equal(await reviewCard(tb, other), undefined, 'no card for ' + json((await tb.task(other)).status))
})
row(world, 'RC-T1-03', 'step review cards', 'T1: a running procedure [Prep] → [A ‖ B] → [Z] with both review steps A and B done with a review: one card per step review (cardId its record id), header the task title, "' + QUESTION.step(2, 3, '<step>') + '", options exactly [' + OPTION.step + ', ' + OPTION.sendBack + '], each roster only that step\'s own worker; a task\'s final review of the same procedure reads the final question with [Accept]', async (tb) => {
  const id = await startedTask(tb, 'review card steps', [['Prep'], [reviewStep('A'), reviewStep('B')], ['Z']])
  await staff(tb, id, 'A', { title: TITLE.a })
  await staff(tb, id, 'B', { title: TITLE.b })
  for (const name of ['A', 'B']) await stepOk(tb, id, name, STEP.done, STEP_REVIEW)
  await tb.quiet()
  const t = await tb.task(id)
  await inputs([['A', TITLE.a], ['B', TITLE.b]], async (name, title) => {
    const record = stepsOf(t)[name].review_record
    const card = await cardById(tb, record.id)
    assertCard(card, t, record, QUESTION.step(2, 3, name), OPTION.step)
    assertRoster(card, [idleLine(title)], 'a step\'s own workers only')
  })
  assert.equal((await reviewCards(tb)).filter((c) => c.question?.header === t.title).length, 2, 'one card per pending step review')
  const single = await taskWith(tb, 'review card last step', [[reviewStep('R')]])
  await inReview(tb, single, 'R')
  await tb.quiet()
  const last = await tb.task(single)
  const record = stepsOf(last).R.review_record
  assertCard(await cardById(tb, record.id), last, record, QUESTION.step(1, 1, 'R'), OPTION.step)
})

// ================================================================ T2: onChange
row(world, 'RC-T2-01', 'changes only', 'T2: onChange stays silent for a board change that leaves the cards as they were (another task added and edited) and fires when they change: a title edit (header), the last session detached (roster), the card decided (gone)', async (tb) => {
  const f = await filed(tb, 'onChange')
  assert.ok(await tb.call('coreWatch', watch), 'the review provider offers onChange')
  const silent = await changes(tb)
  const other = await tb.addOne(FIXTURE.title('review card unrelated'))
  await tb.ok(TOOL.update, { id: other, title: FIXTURE.title('review card unrelated renamed') })
  await tb.quiet()
  assert.equal(await changes(tb), silent, 'cards unchanged → no onChange')
  const steps = [
    ['a title edit', () => tb.ok(TOOL.update, { id: f.id, title: FIXTURE.title('review card retitled') })],
    ['the last session detached', () => tb.ok(TOOL.detach, { taskId: f.id, bindingId: f.session.bindingId })],
    ['the card decided', () => answerReview(tb, f.reviewId, { selected: [OPTION.final] })],
  ]
  await inputs(steps, async (label, act) => {
    const count = await changes(tb)
    await act()
    assert.ok(await until(async () => (await changes(tb)) > count, WAIT.untilMs, WAIT.pollMs), 'onChange fired')
  })
  assert.equal(await reviewCard(tb, f.id), undefined, 'the decided card leaves')
})

// ================================================================ T3: the reply
row(world, 'RC-T3-01', 'no effect', 'T3: on a pending final review a reply whose cardId ≠ questionId or an unknown cardId resolves and changes nothing', async (tb) => {
  const f = await filed(tb, 'no effect')
  const cases = [
    ['cardId ≠ questionId', f.reviewId, { questionId: f.reviewId + '_other', selected: [OPTION.final] }],
    ['questionId ≠ cardId', 'r_fbtest_unknown_card', { questionId: f.reviewId, selected: [OPTION.final] }],
    ['unknown review', 'r_fbtest_unknown_card', { selected: [OPTION.final], custom: 'fbtest unknown' }],
  ]
  await inputs(cases, (label, cardId, answer) => assertNoOp(tb, f.id, cardId, answer, label))
  assert.equal((await reviewCard(tb, f.id))?.cardId, f.reviewId, 'still pending')
})
// v2 (the owner, 2026-12-15): accept → approve, send back → send back; anything else is refused (it used to resolve silently, or
// send back on typed text alone): the reply rejects, nothing changes and the card stays.
row(world, 'RC-T3-07', 'other answers refused', 'T3 (v2): on a pending final review no selection (with a typed text, a blank / missing custom), ' + OPTION.sendBack + ' without a text or with a blank one, or a selection other than exactly [' + OPTION.final + '] or [' + OPTION.sendBack + '] ([' + OPTION.step + '], a label no copy has [' + REVIEW_CARD.unknownLabel + '], [' + OPTION.final + ', ' + OPTION.final + '], [' + OPTION.final + ', ' + OPTION.sendBack + ']) → the reply is refused, nothing changes and the card stays', async (tb) => {
  const f = await filed(tb, 'refused answers')
  const cases = [
    ['typed text alone', { selected: [], custom: typed('alone') }],
    ['blank custom', { selected: [], custom: ' \t\n ' }],
    ['no custom', { selected: [] }],
    [OPTION.sendBack + ' without text', { selected: [OPTION.sendBack] }],
    [OPTION.sendBack + ' with a blank text', { selected: [OPTION.sendBack], custom: ' \n ' }],
    ['the step label', { selected: [OPTION.step], custom: typed('step label') }],
    ['a label no copy has', { selected: [REVIEW_CARD.unknownLabel] }],
    ['the label twice', { selected: [OPTION.final, OPTION.final] }],
    ['both options', { selected: [OPTION.final, OPTION.sendBack], custom: typed('both') }],
  ]
  await inputs(cases, (label, answer) => assertPropagated(tb, f.id, f.reviewId, answer, label))
})
row(world, 'RC-T3-02', 'accept', 'T3: selected exactly [' + OPTION.final + '] approves at the current version (after a title edit raised it), with or without a custom text, including a >500-character multibyte/astral note: done with the owner\'s approve line, the complete custom recorded as the approval\'s feedback (v2, 2026-12-15), the card gone, onChange told; the same reply again is a no-op', async (tb) => {
  await inputs([['no custom', undefined], ['with custom', 'fbtest accept note ' + Date.now()], ['with >500-character multibyte/astral feedback', longFeedback('accept long')]], async (label, custom) => {
    const f = await filed(tb, 'accept ' + label)
    await tb.ok(TOOL.update, { id: f.id, title: FIXTURE.title('review card accept edited ' + label) })
    assert.ok((await tb.task(f.id)).version > f.task.version, 'precondition: the version rose')
    const answer = { selected: [OPTION.final], ...(custom === undefined ? {} : { custom }) }
    await answerReview(tb, f.reviewId, answer)
    const done = await tb.taskWhen(f.id, (t) => t.status === STATUS.done, OPTION.final + ' approves (done)')
    assert.ok(activityHas(done, APPROVE.ownerText), 'the Approve route\'s owner line: ' + json(done.activity))
    if (custom !== undefined) {
      assert.equal(activityHas(done, custom), true, 'the note rides with the approval as its feedback: ' + json(done.activity))
      assert.ok((done.activity ?? []).some((a) => a.kind === 'review' && a.text === 'Review approved: ' + custom), 'the complete note is stored in one review activity line: ' + json(done.activity))
    }
    assert.equal(await reviewCard(tb, f.id), undefined, 'the card leaves')
    await assertNoOp(tb, f.id, f.reviewId, answer, 'replay')
  })
})
row(world, 'RC-T3-03', 'send back', 'T3: selected exactly [' + OPTION.sendBack + '] with a non-blank custom sends back with the trimmed text: in_progress, the review closed, the feedback recorded, one wake keyed owner:<reviewId> quoting it, the idle session kept, nothing stopped, the card gone; the same reply again is a no-op', async (tb) => {
  await inputs([[OPTION.sendBack, [OPTION.sendBack]]], async (label, selected) => {
    const f = await filed(tb, 'send back ' + label)
    const custom = typed(label)
    const [mark, bridge] = [await tb.noticeMark(), await tb.call('coreBridgeCount')]
    await answerReview(tb, f.reviewId, { selected, custom })
    const after = await tb.taskWhen(f.id, (t) => t.status === STATUS.inProgress, 'sent back (in_progress)')
    await tb.quiet()
    assert.deepEqual([after.review ?? null, activityHas(after, custom.trim()), Boolean(sessionOf(after, f.session.sessionId))], [null, true, true], json(after))
    const wakes = (await tb.wakes(mark)).filter((n) => String(n.dedupeKey).endsWith(SEND_BACK.dedupeEnd(f.reviewId)))
    assert.equal(wakes.length, 1, 'one owner wake: ' + json(wakes))
    assert.ok(String(wakes[0].text).includes(JSON.stringify(custom.trim())), 'the trimmed feedback: ' + wakes[0].text)
    assert.deepEqual(await sessionOps(tb, bridge), [], 'nothing stopped or released')
    assert.equal(await reviewCard(tb, f.id), undefined, 'the card leaves')
    await assertNoOp(tb, f.id, f.reviewId, { selected, custom }, 'replay')
  })
})
row(world, 'RC-T3-04', 'refusals propagate', 'T3: ' + OPTION.final + ' and a typed send back while the attached session runs or waits (seen only by a fresh read) or its target is unreachable: the reply rejects, nothing changes and the card stays; once the target is back the same ' + OPTION.final + ' approves', async (tb) => {
  const replies = [[OPTION.final, { selected: [OPTION.final] }], ['send back', { selected: [OPTION.sendBack], custom: typed('refused') }]]
  for (const [state, flags] of [[SESSION_STATE.running, { running: true }], [SESSION_STATE.waiting, { running: false, pendingInteraction: true }]]) {
    await inputs(replies.map(([label, answer]) => [state + ' / ' + label, answer]), async (label, answer) => {
      const f = await filed(tb, label)
      await setWorker(tb, f.session.sessionId, { ...flags, quiet: true })
      try { await assertPropagated(tb, f.id, f.reviewId, answer, label) } finally { await tb.call('coreTargetsNotify') }
    })
  }
  const f = await filed(tb, 'unreachable')
  try {
    await tb.call('coreTargets', { targets: [failed(TARGET.a)] })
    await tb.taskWhen(f.id, (t) => sessionOf(t, f.session.sessionId)?.state === SESSION_STATE.unknown, 'precondition: unknown')
    await inputs(replies, (label, answer) => assertPropagated(tb, f.id, f.reviewId, answer, 'unreachable / ' + label))
  } finally { await tb.call('coreTargets', { targets: [connected(TARGET.a)] }) }
  await tb.taskWhen(f.id, (t) => sessionOf(t, f.session.sessionId)?.state === SESSION_STATE.idle, 'the target is back')
  await answerReview(tb, f.reviewId, { selected: [OPTION.final] })
  await tb.taskWhen(f.id, (t) => t.status === STATUS.done, 'the same ' + OPTION.final + ' approves')
})
row(world, 'RC-T3-05', 'replaced review', 'T3: after the worker ran and Fishball filed a new review, a reply to the old card (' + OPTION.final + ' or send back) is a no-op; the new card is listed under its own id', async (tb) => {
  const f = await filed(tb, 'replaced')
  const s = f.session.sessionId
  await setWorker(tb, s, { running: true })
  await tb.taskWhen(f.id, (t) => t.status === STATUS.inProgress, 'the worker resumes')
  await setWorker(tb, s, { running: false })
  await tb.taskWhen(f.id, (t) => sessionOf(t, s)?.state === SESSION_STATE.idle, 'the worker is idle again')
  await tb.ok(TOOL.update, { id: f.id, status: STATUS.awaitingReview, review: { whatToReview: 'fbtest revised', howToVerify: 'fbtest compare again' } })
  const now = await tb.task(f.id)
  assert.notEqual(now.review.id, f.reviewId, 'precondition: a new review')
  await inputs([[OPTION.final, { selected: [OPTION.final] }], ['send back', { selected: [OPTION.sendBack], custom: typed('old card') }]], (label, answer) => assertNoOp(tb, f.id, f.reviewId, answer, label))
  assert.deepEqual([(await reviewCard(tb, f.id))?.cardId, await cardById(tb, f.reviewId)], [now.review.id, undefined])
})
row(world, 'RC-T3-06', 'step decisions', 'T3 on a step review of [R] → [B]: [' + OPTION.final + '] is refused (not this card\'s option; v2) and changes nothing; [' + OPTION.step + '] approves the step (done, decision approved; the task advances to B, its worker no longer attached); [' + OPTION.sendBack + '] with a typed text sends the step back (in_progress, no record, the session kept, one wake keyed owner:<recordId>); either way the card leaves', async (tb) => {
  const spec = [[reviewStep('R')], ['B']]
  const id = await taskWith(tb, 'review card step approve', spec)
  const { s, recordId } = await inReview(tb, id, 'R')
  await assertPropagated(tb, id, recordId, { selected: [OPTION.final] }, 'the final label on a step')
  const version = (await tb.task(id)).version
  await answerReview(tb, recordId, { selected: [OPTION.step] })
  const approved = await tb.taskWhen(id, (t) => stepsOf(t).R?.status === STEP_STATUS.done, 'the step is approved')
  assert.ok(approved.version > version)
  assertStatuses(approved, { R: STEP_STATUS.done, B: STEP_STATUS.inProgress })
  assert.deepEqual([stepsOf(approved).R.decision, Boolean(sessionOf(approved, s)), await cardById(tb, recordId)], [PROCEDURE.decision.approved, false, undefined], json(approved))
  const back = await taskWith(tb, 'review card step send back', spec)
  const review = await inReview(tb, back, 'R')
  await tb.quiet()
  const mark = await tb.noticeMark()
  await answerReview(tb, review.recordId, { selected: [OPTION.sendBack], custom: typed('step') })
  const sent = await tb.taskWhen(back, (t) => stepsOf(t).R?.status === STEP_STATUS.inProgress && !stepsOf(t).R.review_record, 'the step is sent back')
  assert.deepEqual([Boolean(sessionOf(sent, review.s)), await cardById(tb, review.recordId)], [true, undefined], json(sent))
  await tb.quiet()
  const wakes = (await tb.wakes(mark)).filter((n) => String(n.dedupeKey).endsWith(SEND_BACK.dedupeEnd(review.recordId)))
  assert.equal(wakes.length, 1, 'one owner wake: ' + json(wakes))
})

// ================================================================ D2: why a reply was refused (item D, 2026-12-11)
/** D2: the reply refused with exactly `reason`: nothing changed, the card stays pending. */
async function assertRefused(tb, id, cardId, answer, reason, why) {
  const before = await tb.task(id)
  const outcome = await answerOutcome(tb, cardId, answer)
  assert.deepEqual([outcome.taken, outcome.reason], [false, reason], why + ': the refusal\'s reason: ' + json(outcome))
  const after = await tb.task(id)
  assert.deepEqual([after.status, after.version, after.review?.id], [before.status, before.version, before.review?.id], why + ': nothing changed')
  assert.ok(await cardById(tb, cardId), why + ': the card stays pending')
}
const replies = (label) => [[OPTION.final, { selected: [OPTION.final] }], ['send back', { selected: [OPTION.sendBack], custom: typed(label) }]]
row(world, 'RC-D2-01', 'busy and unreachable reasons', 'D2: ' + OPTION.final + ' and a typed send back while the attached session (titled, or untitled: its id) runs or waits → refused with "' + REVIEW_CARD.refused.busy('<session>', '<state>') + '"; its target unreachable → "' + REVIEW_CARD.refused.unreachable('<session>') + '"; nothing changes, the card stays', async (tb) => {
  for (const [state, flags] of [[SESSION_STATE.running, { running: true }], [SESSION_STATE.waiting, { running: false, pendingInteraction: true }]]) {
    await inputs(replies(state).map(([label, answer]) => [state + ' / ' + label, answer]), async (label, answer) => {
      const f = await filed(tb, 'reason ' + label)
      await setWorker(tb, f.session.sessionId, { ...flags, quiet: true })
      try { await assertRefused(tb, f.id, f.reviewId, answer, REVIEW_CARD.refused.busy(FIXTURE.remoteTitle, state), label) } finally { await tb.call('coreTargetsNotify') }
    })
  }
  const id = await tb.addOne(FIXTURE.title('reason untitled'))
  const untitled = await staffFree(tb, id, TITLE.untitled)
  await tb.ok(TOOL.update, { id, status: STATUS.awaitingReview, review: { whatToReview: 'fbtest what', howToVerify: 'fbtest how' } })
  await tb.quiet()
  const reviewId = (await tb.task(id)).review.id
  await setWorker(tb, untitled, { running: true, quiet: true })
  try { await assertRefused(tb, id, reviewId, { selected: [OPTION.final] }, REVIEW_CARD.refused.busy(untitled, SESSION_STATE.running), 'untitled: its id') } finally { await tb.call('coreTargetsNotify') }
  const f = await filed(tb, 'reason unreachable')
  try {
    await tb.call('coreTargets', { targets: [failed(TARGET.a)] })
    await tb.taskWhen(f.id, (t) => sessionOf(t, f.session.sessionId)?.state === SESSION_STATE.unknown, 'precondition: unknown')
    await inputs(replies('unreachable'), (label, answer) => assertRefused(tb, f.id, f.reviewId, answer, REVIEW_CARD.refused.unreachable(FIXTURE.remoteTitle), 'unreachable / ' + label))
  } finally { await tb.call('coreTargets', { targets: [connected(TARGET.a)] }) }
})
/** D2 (the owner removed the 500-code-point bound): Send back accepts every non-blank answer, kept complete. */
const ASTRAL = '\u{1F600}'
const FEEDBACK = Object.freeze([
  ['500 characters', 'x'.repeat(CARD_ANSWER.legacyMax)],
  ['501 characters', 'x'.repeat(CARD_ANSWER.legacyMax + 1)],
  ['500 astral characters (1000 UTF-16 units)', ASTRAL.repeat(CARD_ANSWER.legacyMax)],
  ['501 astral characters', ASTRAL.repeat(CARD_ANSWER.legacyMax + 1)],
  ['620 mixed multibyte/astral characters', longFeedback('send back mixed')],
  ['500 characters padded with blanks (trimmed)', '  ' + 'x'.repeat(CARD_ANSWER.legacyMax) + ' \n'],
])
row(world, 'RC-D2-02', 'send back long answers', 'D2 (no length cap): a typed send back of ' + FEEDBACK.map(([label]) => label).join('; ') + ' → accepted; the complete trimmed text is stored in the activity and quoted in the owner wake, nothing truncated', async (tb) => {
  await inputs(FEEDBACK, async (label, custom) => {
    const f = await filed(tb, 'length ' + label)
    await tb.quiet()
    const mark = await tb.noticeMark()
    assert.deepEqual(await answerOutcome(tb, f.reviewId, { selected: [OPTION.sendBack], custom }), { taken: true }, label)
    const after = await tb.taskWhen(f.id, (t) => t.status === STATUS.inProgress, label + ': sent back')
    await tb.quiet()
    const trimmed = custom.trim()
    assert.ok((after.activity ?? []).some((a) => a.kind === 'review' && a.text === 'Review sent back: ' + trimmed), label + ': the complete trimmed feedback is stored in the activity: ' + json(after.activity))
    const wakes = (await tb.wakes(mark)).filter((n) => String(n.dedupeKey).endsWith(SEND_BACK.dedupeEnd(f.reviewId)))
    assert.equal(wakes.length, 1, label + ': one owner wake: ' + json(wakes))
    assert.ok(String(wakes[0].text).includes(JSON.stringify(trimmed)), label + ': the wake quotes the complete feedback: ' + wakes[0].text)
  })
})
row(world, 'RC-T3-08', 'step approve long feedback', 'T3 on a step review of [R] → [B]: [' + OPTION.step + '] with a >500-character multibyte/astral note approves the step, stores the complete note in the activity, and the step-approval notice quotes it complete', async (tb) => {
  const spec = [[reviewStep('R')], ['B']]
  const id = await taskWith(tb, 'review card step long approve', spec)
  const { recordId } = await inReview(tb, id, 'R')
  await tb.quiet()
  const mark = await tb.noticeMark()
  const feedback = longFeedback('step approve')
  await answerReview(tb, recordId, { selected: [OPTION.step], custom: feedback })
  const approved = await tb.taskWhen(id, (t) => stepsOf(t).R?.status === STEP_STATUS.done, 'the step is approved with the long note')
  await tb.quiet()
  assert.ok((approved.activity ?? []).some((a) => a.kind === 'review' && a.text === 'Step review approved: ' + feedback), 'the complete note is stored in one review activity line: ' + json(approved.activity))
  const quoted = 'Owner’s reason or question (quoted): ' + JSON.stringify(feedback)
  const named = await tb.noticesOf(id, mark)
  assert.ok(named.some((n) => String(n.text).includes(quoted)), 'the step-approval notice quotes the complete note: ' + json(named.map((n) => n.text)))
})
row(world, 'RC-D2-03', 'gone review', 'D2: a reply to a review no longer listed (decided) stays a silent no-op: onAnswer resolves (no refusal, no reason)', async (tb) => {
  const f = await filed(tb, 'gone')
  await answerReview(tb, f.reviewId, { selected: [OPTION.final] })
  await tb.taskWhen(f.id, (t) => t.status === STATUS.done, 'decided')
  for (const [label, answer] of replies('gone')) assert.deepEqual(await answerOutcome(tb, f.reviewId, answer), { taken: true }, label)
})
