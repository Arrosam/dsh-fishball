// The review card's language (the owner, 2026-12-16): the card's fixed words (question, option labels, detail headings,
// refusal reasons) follow DSH's own Settings → Language preference, set here as DSH's settings page sets it (the
// profile's `locale` entry). Chinese only when the preference is zh; unset, en or any other value is English. The
// review's own texts stay as written. A label is display text, not the only answer token: every known label of a
// decision (either language, the earlier Chinese-only labels included) still decides it on an open card; an unknown one
// is refused. Expected words are system/constants/owner.mjs REVIEW_CARD.words. Techniques: equivalence classes of the
// preference (unset / en / another DSH language / zh) × review kind (final / step), a state transition (a card open while
// the preference goes zh → unset), and a decision table of label × kind → approve / send back / refused.
import assert from 'node:assert/strict'
import { until } from 'fishball-test-helpers/wait'
import { FAKE_CORE, PROCEDURE, REVIEW_CARD, SESSION_STATE, STATUS, WAIT } from './system/constants.mjs'
import { inputs, row } from './system/cases.mjs'
import { reviewTask } from './system/owner.mjs'
import { inReview, stepsOf, taskWith, reviewStep } from './system/procedures.mjs'
import { answerOutcome, answerReview, reviewCards } from './system/waiting.mjs'
import { json, sharedWorld } from './system/world.mjs'
import { panels, reviews, store } from './unit/subject.mjs'
import test from 'node:test'

const world = sharedWorld('tb-review-locale')
const { words: WORDS, preference: PREF } = REVIEW_CARD
const STEP_STATUS = PROCEDURE.status
const watch = Object.freeze({ kind: FAKE_CORE.watch.waiting, name: REVIEW_CARD.source })
/** Test data: a send-back reason. */
const NOTE = 'fbtest locale reason'

/** Sets DSH's language preference (null unsets it) and checks DSH's settings service reads it back. */
async function setLanguage(tb, preference) {
  assert.equal(await tb.call('dshLanguage', { preference }), preference, 'DSH reads the preference back')
}
const cardOf = async (tb, cardId) => (await reviewCards(tb)).find((c) => c.cardId === cardId)
/** The card `cardId` once its accept option reads `label` (a preference change rewords it); fails after the harness wait. */
async function cardWith(tb, cardId, label) {
  let card
  const ok = await until(async () => (card = await cardOf(tb, cardId))?.question?.options?.[0]?.label === label, WAIT.untilMs, WAIT.pollMs)
  assert.ok(ok, 'the card reads ' + label + ': ' + json(card))
  return card
}
/** A pending final review: answers { id, cardId, review }. */
async function finalReview(tb, label) {
  const id = await reviewTask(tb, 'locale ' + label)
  const { review } = await tb.task(id)
  return { id, cardId: review.id, review }
}
/** A pending step review of [R] → [B]: answers { id, cardId, review }. */
async function stepReview(tb, label) {
  const id = await taskWith(tb, 'locale step ' + label, [[reviewStep('R')], ['B']])
  const { recordId } = await inReview(tb, id, 'R')
  return { id, cardId: recordId, review: stepsOf(await tb.task(id)).R.review_record }
}
/** The card's question, options and detail in `words`, the review's own texts unchanged and in order. */
function assertWords(card, words, review, question, accept) {
  assert.deepEqual([card?.question?.question, card?.question?.options], [question, [{ label: accept }, { label: words.option.sendBack, needsNote: true }]], 'question and options: ' + json(card))
  const detail = String(card.question.detail)
  const at = [words.heading.what, review.whatToReview, words.heading.how, review.howToVerify].map((s) => detail.indexOf(s))
  assert.ok(at.every((i, n) => i >= 0 && (n === 0 || i > at[n - 1])), 'headings in this language, the review texts as written: ' + json(detail))
}
/** Both kinds of card read `words` under the current preference. */
async function assertBothKinds(tb, words, label) {
  const final = await finalReview(tb, label)
  assertWords(await cardWith(tb, final.cardId, words.option.final), words, final.review, words.question.final, words.option.final)
  const step = await stepReview(tb, label)
  assertWords(await cardWith(tb, step.cardId, words.option.step), words, step.review, words.question.step(1, 2, 'R'), words.option.step)
}

// ================================================================ the words follow the preference
row(world, 'RL-01', 'English unless Chinese', 'DSH language preference unset, en, or another DSH language (' + PREF.other + '): a final review reads "' + WORDS.en.question.final + '" with [' + WORDS.en.option.final + ', ' + WORDS.en.option.sendBack + '], a step review "' + WORDS.en.question.step(1, 2, 'R') + '" with [' + WORDS.en.option.step + ', ' + WORDS.en.option.sendBack + '], headings ' + WORDS.en.heading.what + ' / ' + WORDS.en.heading.how + ', the review texts as written', async (tb) => {
  await inputs([['unset', PREF.unset], ['en', PREF.en], ['another language', PREF.other]], async (label, preference) => {
    await setLanguage(tb, preference)
    await assertBothKinds(tb, WORDS.en, label)
  })
  await setLanguage(tb, PREF.unset)
})
row(world, 'RL-02', 'Chinese when zh', 'DSH language preference zh: a final review reads "' + WORDS.zh.question.final + '" with [' + WORDS.zh.option.final + ', ' + WORDS.zh.option.sendBack + '], a step review "' + WORDS.zh.question.step(1, 2, 'R') + '" with [' + WORDS.zh.option.step + ', ' + WORDS.zh.option.sendBack + '], headings ' + WORDS.zh.heading.what + ' / ' + WORDS.zh.heading.how + ', the review texts as written', async (tb) => {
  await setLanguage(tb, PREF.zh)
  try { await assertBothKinds(tb, WORDS.zh, 'zh') } finally { await setLanguage(tb, PREF.unset) }
})

// ================================================================ an open card across a change
row(world, 'RL-03', 'open card relabelled', 'a final review card shown under zh (' + WORDS.zh.option.final + '): the preference unset → the same card reads ' + WORDS.en.option.final + ' and the provider\'s onChange fires; the label it showed before (' + WORDS.zh.option.final + ') still approves it', async (tb) => {
  await setLanguage(tb, PREF.zh)
  const f = await finalReview(tb, 'relabelled')
  await cardWith(tb, f.cardId, WORDS.zh.option.final)
  assert.ok(await tb.call('coreWatch', watch), 'the review provider offers onChange')
  const count = await tb.call('coreWatchCount', watch)
  await setLanguage(tb, PREF.unset)
  await cardWith(tb, f.cardId, WORDS.en.option.final)
  assert.ok(await until(async () => (await tb.call('coreWatchCount', watch)) > count, WAIT.untilMs, WAIT.pollMs), 'onChange fired for the new words')
  await answerReview(tb, f.cardId, { selected: [WORDS.zh.option.final] })
  await tb.taskWhen(f.id, (t) => t.status === STATUS.done, 'the earlier Chinese label approves')
})

// ================================================================ every known label decides; an unknown one is refused
/** The reply `selected` (with NOTE) is refused: the outcome is not taken, the task is unchanged and its card stays. */
async function assertRefusedLabel(tb, target, selected, why) {
  const before = await tb.task(target.id)
  const outcome = await answerOutcome(tb, target.cardId, { selected, custom: NOTE })
  assert.equal(outcome.taken, false, why + ': refused: ' + json(outcome))
  const after = await tb.task(target.id)
  assert.deepEqual([after.status, after.version], [before.status, before.version], why + ': nothing changed')
  assert.ok(await cardOf(tb, target.cardId), why + ': the card stays pending')
}
row(world, 'RL-04', 'labels × kind', 'preference unset (cards in English): on a final review [' + WORDS.en.option.final + '] and [' + WORDS.zh.option.final + '] approve (done), [' + WORDS.en.option.sendBack + '] and [' + WORDS.zh.option.sendBack + '] with a reason send back (in_progress); on a step review [' + WORDS.en.option.step + '] and [' + WORDS.zh.option.step + '] approve the step, [' + WORDS.en.option.sendBack + '] and [' + WORDS.zh.option.sendBack + '] send it back; [' + REVIEW_CARD.unknownLabel + '] is refused on either', async (tb) => {
  await setLanguage(tb, PREF.unset)
  const languages = Object.entries(WORDS)
  await inputs(languages, async (lang, words) => {
    const accept = await finalReview(tb, 'accept ' + lang)
    await answerReview(tb, accept.cardId, { selected: [words.option.final] })
    await tb.taskWhen(accept.id, (t) => t.status === STATUS.done, words.option.final + ' approves the final review')
    const back = await finalReview(tb, 'send back ' + lang)
    await answerReview(tb, back.cardId, { selected: [words.option.sendBack], custom: NOTE })
    await tb.taskWhen(back.id, (t) => t.status === STATUS.inProgress && !t.review, words.option.sendBack + ' sends the final review back')
    const step = await stepReview(tb, 'approve ' + lang)
    await answerReview(tb, step.cardId, { selected: [words.option.step] })
    await tb.taskWhen(step.id, (t) => stepsOf(t).R?.status === STEP_STATUS.done, words.option.step + ' approves the step')
    const stepBack = await stepReview(tb, 'send back ' + lang)
    await answerReview(tb, stepBack.cardId, { selected: [words.option.sendBack], custom: NOTE })
    await tb.taskWhen(stepBack.id, (t) => stepsOf(t).R?.status === STEP_STATUS.inProgress && !stepsOf(t).R.review_record, words.option.sendBack + ' sends the step back')
  })
  await assertRefusedLabel(tb, await finalReview(tb, 'unknown'), [REVIEW_CARD.unknownLabel], 'an unknown label on a final review')
  await assertRefusedLabel(tb, await stepReview(tb, 'unknown'), [REVIEW_CARD.unknownLabel], 'an unknown label on a step review')
})

// ================================================================ refusal reasons in the language (registerPanels directly)
/** registerPanels with an unbound board (owner() answers nothing) and `language` (omitted: none given); answers the review questions. */
function unboundReview(language) {
  const at = Date.UTC(2026, 11, 16)
  const review = reviews.normalizeReview({ whatToReview: 'fbtest what', howToVerify: 'fbtest how' }, at, () => 'r_fbtest_locale')
  const doc = { ...store.emptyDoc(), tasks: [{ id: 't_fbtest_locale', title: 'fbtest locale', status: STATUS.awaitingReview, version: 1, createdAt: at, updatedAt: at, review }] }
  const registered = new Map()
  panels.registerPanels({
    instance: { waiting: { register(source, provider) { registered.set(source, provider); return () => registered.delete(source) } } },
    current: () => undefined, store: { read: () => doc, onChange: () => () => {} }, onBoard: () => () => {}, stateOf: () => SESSION_STATE.idle,
    now: () => at, logger: { warn() {} }, owner: () => undefined, ...(language ? { language } : {}),
  })
  return { questions: registered.get(REVIEW_CARD.source).questions, cardId: review.id }
}
const fixed = (lang) => ({ read: () => lang, onChange: () => () => {} })
for (const [label, language, words] of [['no language given (unset)', undefined, WORDS.en], ['en', fixed(PREF.en), WORDS.en], ['zh', fixed(PREF.zh), WORDS.zh]]) {
  test('RL-05 ' + label + ': the card and an unbound board\'s refusal reason read ' + words.option.final + ' / "' + words.refused.boardUnavailable + '"', async () => {
    const { questions, cardId } = unboundReview(language)
    assert.deepEqual(questions.list()[0].question.options.map((o) => o.label), [words.option.final, words.option.sendBack])
    await assert.rejects(questions.onAnswer({ cardId, questionId: cardId, selected: [words.option.final] }), (error) => {
      assert.equal(error?.[words.refused.field], words.refused.boardUnavailable)
      return true
    })
  })
}
