/**
 * Text alone on a plain question that requires a choice (the owner's ruling, 2026-12-15, ask-free: only approval and
 * review cards decide accepting versus rejecting by a choice; any other question is answered from the owner's text).
 * Black box over the public exports: question-shape.js answersOf / questionSchema, and the cards' answer() through the
 * world (src/asks/questions.js).
 * Requirements:
 *  F1 answersOf takes `{selected: [], custom: <text>}` on a plain question (no approving option, not a projected
 *     review) that carries choiceRequired: true, as that note alone.
 *  F2 the same answer stays refused on an approval record (a question whose option approves a request) and on a review
 *     record (a Task Board review projected under its review source, choiceRequired with a Send back that needs a note):
 *     answersOf / answer() refuse it, the question stays pending, nothing is approved or handed to the provider.
 * Technique: DT FREE-DT-01 (card kind plain / approval / review × the note-alone answer → taken / refused).
 */
import assert from 'node:assert/strict'
import path from 'node:path'
import { importBound } from 'fishball-test-helpers/bind'
import { FIXTURE, SUBJECT } from './constants.mjs'
import { json, row } from './world.mjs'
import { CARD, REF, approvalWorld, picked, requestOf } from './approval-port.mjs'
import { answerWorld, cardOf, wire } from './composer.mjs'

const MODULE = Object.freeze({
  shape: path.join(SUBJECT.packageDir, 'src', 'asks', 'question-shape.js'),
  waiting: path.join(SUBJECT.packageDir, 'src', 'asks', 'waiting.js'),
})
/** Test data. The review source is the Task Board's (amenities/taskboard REVIEW_SOURCE), restated: core imports no amenity. */
const LABEL = Object.freeze({ one: 'FBTEST Preview', two: 'FBTEST Stable', approve: 'FBTEST Approve', deny: 'FBTEST Deny', accept: 'FBTEST Accept', back: 'FBTEST Send back' })
const NOTE = 'FBTEST ship it to the beta channel instead'
const REQUEST = Object.freeze({ sessionId: 'fbtest-s1', requestId: 'apr_' + '9'.repeat(32) })
const REVIEW = Object.freeze({ source: 'fishball-taskboard:review', cardId: 'fbtest-tb-review-free' })
const REFUSED = Object.freeze({ ok: false, code: 'invalid-arguments' })

const plain = () => ({ id: 'fbtest-free-plain', question: 'FBTEST Which branch?', choiceRequired: true, options: [{ label: LABEL.one }, { label: LABEL.two }] })
const approval = () => ({ id: 'fbtest-free-approval', question: 'FBTEST Allow the deploy?', choiceRequired: true, request: REQUEST, options: [{ label: LABEL.approve, approve: true }, { label: LABEL.deny }] })
/** The Task Board review's question shape (amenities/taskboard panels.js reviewCard): its id is the cardId. */
const review = () => ({ id: REVIEW.cardId, question: 'FBTEST Accept this task?', choiceRequired: true, options: [{ label: LABEL.accept }, { label: LABEL.back, needsNote: true }] })
/** The answer under test: no option, the owner's text only. */
const noteAlone = (question) => ({ id: question.id, selected: [], custom: NOTE })
/** A stored card record holding `questions`, read as this build reads it. */
const recordOf = (questionSchema, questions) => questionSchema.parse({ cardId: 'fbtest-free-card', sessionId: FIXTURE.managerSession, askedAt: 1, questions })
const shape = () => importBound(MODULE.shape)

/**
 * An answerWorld whose waiting rows carry one Task Board review projected under REVIEW.source; `calls` records each
 * onAnswer the provider receives.
 */
async function reviewWorld(t) {
  const { createWaitingRows } = await importBound(MODULE.waiting)
  const waiting = createWaitingRows({ watchRows: () => () => {} })
  const calls = []
  const w = await answerWorld(t, { cards: { waiting: () => waiting } })
  waiting.register(REVIEW.source, {
    list: () => [], onChange: () => () => {},
    questions: { list: () => [{ cardId: REVIEW.cardId, askedAt: 1, question: review() }], onAnswer: async (answer) => { calls.push(answer) } },
  })
  assert.deepEqual(w.pending(REVIEW.cardId), [REVIEW.cardId], 'harness: the review is listed: ' + json(w.questions.list()))
  return { w, calls }
}

row('FREE-DT-01', 'plain choiceRequired: note alone taken (F1)', 'answersOf([plain choiceRequired question], [{selected: [], custom: note}]) → [{id, selected: [], custom: note}]', async () => {
  const { answersOf } = await shape()
  const question = plain()
  assert.deepEqual(answersOf([question], [noteAlone(question)]), [noteAlone(question)])
})

row('FREE-DT-01', 'approval record: note alone refused (F2)', 'a stored approval record read by questionSchema.parse: answersOf refuses the note alone (undefined); an approval card answered through answer() with it → invalid-arguments, still pending, nothing approved', async (t) => {
  const { answersOf, questionSchema } = await shape()
  const read = recordOf(questionSchema, [approval()])
  assert.equal(answersOf(read.questions, [noteAlone(approval())]), undefined)
  const w = await approvalWorld(t)
  const cardId = await w.approve()
  assert.deepEqual(await w.submit([cardOf(cardId, picked([], NOTE))]), REFUSED)
  assert.deepEqual(w.pending(cardId), [CARD.questionId])
  assert.equal((await w.use({ cardId, questionId: CARD.questionId }, requestOf(REF.offer))).ok, false)
})

row('FREE-DT-01', 'review record: note alone refused (F2)', 'a Task Board review projected under ' + REVIEW.source + ', answered through answer() with the note alone → invalid-arguments, still pending, the provider gets no onAnswer', async (t) => {
  const { w, calls } = await reviewWorld(t)
  assert.deepEqual(await w.submit([cardOf(REVIEW.cardId, wire(REVIEW.cardId, [], NOTE))]), REFUSED)
  assert.deepEqual(w.pending(REVIEW.cardId), [REVIEW.cardId])
  assert.deepEqual(calls, [])
})

// FIX-CARDERR regression (the owner's ruling, 2026-12-16): a plain question card now takes a needsNote option alone, a
// review still does not: its Send back without a reason (none, blank or the composer mark alone) is refused.
row('FREE-DT-01', 'review record: Send back without a reason refused (FIX-CARDERR)', 'a Task Board review projected under ' + REVIEW.source + ', answered through answer() with Send back and no note, a blank note or a U+2060-only note → invalid-arguments each time, still pending, the provider gets no onAnswer; with a reason → taken and onAnswer gets {selected: [Send back], custom: reason}', async (t) => {
  const { w, calls } = await reviewWorld(t)
  for (const custom of [undefined, ' \n ', '\u2060']) {
    assert.deepEqual(await w.submit([cardOf(REVIEW.cardId, wire(REVIEW.cardId, [LABEL.back], custom))]), REFUSED, json(custom))
    assert.deepEqual(w.pending(REVIEW.cardId), [REVIEW.cardId])
  }
  assert.deepEqual(calls, [])
  await w.send([cardOf(REVIEW.cardId, wire(REVIEW.cardId, [LABEL.back], NOTE))])
  assert.deepEqual(calls.map(({ selected, custom }) => ({ selected, custom })), [{ selected: [LABEL.back], custom: NOTE }])
})
