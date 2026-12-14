/**
 * One option plus a note, and the two general answer rules (the owner, 2026-12-15, review-card-reply design v2), black
 * box over the public exports: question-shape.js answersOf / offerProblems / questionProblems / questionsOf /
 * questionSchema, and the cards' answer() through the world.
 * Requirements:
 *  R1 a single-choice answer may carry ONE option and a note (custom) together; more than one option is refused.
 *  R2 choiceRequired (question): a note with no option is refused; a skip (nothing) and an option alone are taken.
 *  R3 needsNote (option): that option without a note is refused (a blank note counts as none).
 *  R4 the deck's composer mark U+2060 never reaches a stored answer or the steered message: it is removed from the note.
 *  R5 an approval question (an approve option) offered without choiceRequired: true is refused, naming
 *     questions[i].choiceRequired; a record stored before the rule still loads. choiceRequired needs options.
 *  R6 the flags are booleans; questionsOf keeps each only when true.
 *  R7 an approval answered with its approving option plus a note approves, and Fishball's message carries both.
 * Techniques: DT CHOICE-DT-01 (flags × answer → taken / refused), EP CHOICE-EP-01 (offer shapes), BVA (blank and
 * mark-only notes), ST CHOICE-ST-01 (filed → answered with a note → admitted → approved).
 */
import assert from 'node:assert/strict'
import path from 'node:path'
import { importBound } from 'fishball-test-helpers/bind'
import { FIXTURE, SUBJECT } from './constants.mjs'
import { json, row } from './world.mjs'
import { answerWorld, cardOf, wire } from './composer.mjs'

const SHAPE = path.join(SUBJECT.packageDir, 'src', 'asks', 'question-shape.js')
/** Test data. */
const MARK = '\u2060'
const LABEL = Object.freeze({ accept: 'FBTEST Accept', back: 'FBTEST Send back', approve: 'FBTEST Approve', deny: 'FBTEST Deny' })
const NOTE = 'FBTEST version 3.2.0, not 3.2'
const REQUEST = Object.freeze({ sessionId: 'fbtest-s1', requestId: 'apr_' + '5'.repeat(32) })
const RULE = Object.freeze({ approveChoice: 'questions[0].choiceRequired: must be true', choiceOptions: 'questions[0].choiceRequired: needs options', flag: 'must be true or false' })
const review = (extra = {}) => ({ id: 'fbtest-choice-q', question: 'FBTEST Accept this task?', choiceRequired: true, options: [{ label: LABEL.accept }, { label: LABEL.back, needsNote: true }], ...extra })
const plain = () => ({ id: 'fbtest-choice-q', question: 'FBTEST Which?', options: [{ label: LABEL.accept }, { label: LABEL.back }] })
const approval = (extra = {}) => ({ id: 'fbtest-choice-a', question: 'FBTEST Allow?', request: REQUEST, options: [{ label: LABEL.approve, approve: true }, { label: LABEL.deny }], ...extra })
const shape = () => importBound(SHAPE)

export function registerChoiceNoteCases() {
  // [row, question, answer, expected normalized answer or undefined (refused)]
  const TABLE = Object.freeze([
    ['plain: option + note taken (R1)', plain(), { selected: [LABEL.accept], custom: NOTE }, { selected: [LABEL.accept], custom: NOTE }],
    ['plain: two options refused (R1)', plain(), { selected: [LABEL.accept, LABEL.back] }, undefined],
    ['plain: note alone taken', plain(), { selected: [], custom: NOTE }, { selected: [], custom: NOTE }],
    ['required: note alone refused (R2)', review(), { selected: [], custom: NOTE }, undefined],
    ['required: skip taken (R2)', review(), { selected: [] }, { selected: [] }],
    ['required: option alone taken (R2)', review(), { selected: [LABEL.accept] }, { selected: [LABEL.accept] }],
    ['required: option + note taken', review(), { selected: [LABEL.accept], custom: NOTE }, { selected: [LABEL.accept], custom: NOTE }],
    ['needsNote: option alone refused (R3)', review(), { selected: [LABEL.back] }, undefined],
    ['needsNote: blank note refused (R3, BVA)', review(), { selected: [LABEL.back], custom: '  \n ' }, undefined],
    ['needsNote: mark-only note refused (R3/R4, BVA)', review(), { selected: [LABEL.back], custom: MARK }, undefined],
    ['needsNote: one-character note taken (BVA)', review(), { selected: [LABEL.back], custom: 'x' }, { selected: [LABEL.back], custom: 'x' }],
    ['mark removed from the note (R4)', review(), { selected: [LABEL.back], custom: MARK + NOTE + MARK }, { selected: [LABEL.back], custom: NOTE }],
    ['mark-only note on an option is no note (R4)', review(), { selected: [LABEL.accept], custom: MARK }, { selected: [LABEL.accept] }],
    ['unknown option refused', review(), { selected: ['FBTEST nope'] }, undefined],
  ])
  for (const [label, question, answer, expected] of TABLE) {
    row('CHOICE-DT-01', label, 'answersOf(' + json(question) + ', [' + json(answer) + ']) → ' + (expected ? json(expected) : 'refused (undefined)'), async () => {
      const { answersOf } = await shape()
      const got = answersOf([question], [{ id: question.id, ...answer }])
      assert.deepEqual(got, expected === undefined ? undefined : [{ id: question.id, ...expected }])
    })
  }

  row('CHOICE-EP-01', 'approval needs choiceRequired (R5)', 'offerProblems refuses an approval question without choiceRequired: true (absent or false), naming questions[0].choiceRequired; with it the question is offered', async () => {
    const { offerProblems } = await shape()
    for (const extra of [{}, { choiceRequired: false }]) {
      const problems = offerProblems([approval(extra)])
      assert.ok(problems.some((p) => p.startsWith(RULE.approveChoice)), json(extra) + ': ' + json(problems))
    }
    assert.deepEqual(offerProblems([approval({ choiceRequired: true })]), [])
  })
  row('CHOICE-EP-01', 'stored approval loads (R5)', 'questionSchema.parse accepts a stored approval record without choiceRequired (filed before the rule)', async () => {
    const { questionSchema } = await shape()
    assert.doesNotThrow(() => questionSchema.parse({ cardId: 'fbtest-old', sessionId: FIXTURE.managerSession, askedAt: 1, questions: [approval()] }))
  })
  row('CHOICE-EP-01', 'stored approval reads as choiceRequired (R5, upgrade)', 'questionSchema.parse reads a stored approval question without choiceRequired as choiceRequired: true (so the card holds typed text back and answersOf refuses a note alone), leaves a stored plain question without it, and offerProblems still refuses the same question offered without the flag', async () => {
    const { questionSchema, answersOf, offerProblems } = await shape()
    const read = questionSchema.parse({ cardId: 'fbtest-old', sessionId: FIXTURE.managerSession, askedAt: 1, questions: [approval(), plain()] })
    assert.equal(read.questions[0].choiceRequired, true, json(read.questions[0]))
    assert.equal('choiceRequired' in read.questions[1], false, json(read.questions[1]))
    assert.equal(answersOf(read.questions, [{ id: approval().id, selected: [], custom: NOTE }]), undefined)
    assert.deepEqual(answersOf(read.questions, [{ id: approval().id, selected: [LABEL.approve], custom: NOTE }]), [{ id: approval().id, selected: [LABEL.approve], custom: NOTE }])
    assert.ok(offerProblems([approval()]).some((p) => p.startsWith(RULE.approveChoice)))
  })
  row('CHOICE-EP-01', 'choiceRequired needs options (R5)', 'questionProblems refuses choiceRequired: true on a question without options (absent or empty)', async () => {
    const { questionProblems } = await shape()
    for (const options of [undefined, []]) {
      const problems = questionProblems([{ id: 'q', question: 'FBTEST?', choiceRequired: true, ...(options ? { options } : {}) }])
      assert.ok(problems.some((p) => p.startsWith(RULE.choiceOptions)), json(problems))
    }
  })
  row('CHOICE-EP-01', 'flags are booleans (R6)', 'questionProblems refuses a non-boolean choiceRequired or needsNote, naming the field', async () => {
    const { questionProblems } = await shape()
    const q = questionProblems([{ id: 'q', question: 'FBTEST?', choiceRequired: 'yes', options: [{ label: 'a', needsNote: 1 }] }])
    assert.ok(q.some((p) => p.startsWith('questions[0].choiceRequired: ' + RULE.flag)), json(q))
    assert.ok(q.some((p) => p.startsWith('questions[0].options[0].needsNote: ' + RULE.flag)), json(q))
  })
  row('CHOICE-EP-01', 'questionsOf keeps true flags (R6)', 'questionsOf keeps choiceRequired and needsNote when true and drops them when false', async () => {
    const { questionsOf } = await shape()
    const [kept] = questionsOf([review()])
    assert.equal(kept.choiceRequired, true)
    assert.deepEqual(kept.options, [{ label: LABEL.accept }, { label: LABEL.back, needsNote: true }])
    const [dropped] = questionsOf([{ ...review({ choiceRequired: false }), options: [{ label: LABEL.accept, needsNote: false }] }])
    assert.equal('choiceRequired' in dropped, false)
    assert.deepEqual(dropped.options, [{ label: LABEL.accept }])
  })

  row('CHOICE-ST-01', 'approval with a note (R7, R4)', 'an approval filed with choiceRequired, answered through the route with its approving option and a note holding the mark → taken; the steered message names both and holds no U+2060; once admitted the question is approved (useApproval ok)', async (t) => {
    const w = await answerWorld(t)
    const q = approval({ choiceRequired: true })
    const cardId = await w.ask(q)
    const message = await w.send([cardOf(cardId, wire(q.id, [LABEL.approve], MARK + 'FBTEST only this once' + MARK))])
    const text = json(message.content)
    assert.ok(text.includes(LABEL.approve) && text.includes('FBTEST only this once'), text)
    assert.equal(text.includes(MARK) || text.includes('\\u2060'), false, 'the mark reached the message: ' + text)
    assert.deepEqual(w.pending(cardId), [])
    assert.deepEqual(await w.questions.useApproval({ cardId, questionId: q.id }, REQUEST), { ok: true })
  })
  row('CHOICE-ST-01', 'approval note alone refused (R2)', 'the same approval answered with a note and no option → answer() refuses invalid-arguments; the question stays pending and nothing is approved', async (t) => {
    const w = await answerWorld(t)
    const q = approval({ choiceRequired: true })
    const cardId = await w.ask(q)
    const result = await w.questions.answer([cardOf(cardId, wire(q.id, [], 'FBTEST yes, go'))])
    assert.deepEqual(result, { ok: false, code: 'invalid-arguments' })
    assert.deepEqual(w.pending(cardId), [q.id])
    assert.equal((await w.questions.useApproval({ cardId, questionId: q.id }, REQUEST)).ok, false)
  })
}
