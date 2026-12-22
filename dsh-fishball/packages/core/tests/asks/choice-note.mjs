/**
 * One option plus a note, and the two general answer rules (the owner, 2026-12-15, review-card-reply design v2), black
 * box over the public exports: question-shape.js answersOf / offerProblems / questionProblems / questionsOf /
 * questionSchema, and the cards' answer() through the world.
 * Requirements:
 *  R1 a single-choice answer may carry ONE option and a note (custom) together; more than one option is refused.
 *  R2 choiceRequired (question): on an approval or a review (a provider's projected card) a note with no option is
 *     refused; a plain question card takes it (the owner, 2026-12-16); a skip (nothing) and an option alone are taken.
 *  R3 needsNote (option): on an approval or a review that option without a note is refused (a blank note counts as
 *     none); a plain question card takes it alone (FIX-CARDERR; the owner's ruling, 2026-12-16: only approval and review
 *     cards hold a send back for a choice or a note).
 *  R4 the deck's composer mark U+2060 never reaches a stored answer or the steered message: it is removed from the note.
 *  R5 an approval question (an approve option) offered without choiceRequired: true is refused, naming
 *     questions[i].choiceRequired; a record stored before the rule still loads. choiceRequired needs options.
 *  R6 the flags are booleans; questionsOf keeps each only when true.
 *  R7 an approval answered with its approving option plus a note approves, and Fishball's message carries both.
 *  R8 (the owner, 2026-12-15: only accepting is a bare choice; rejecting needs text) an approval question is read with
 *     every option other than its approving one as needsNote: a rejection alone is refused, a rejection with text is
 *     taken and approves nothing. Answers stored under the earlier rule (a rejection alone, queued) still load.
 *  R9 (FIX-CARDERR) ask_user's description (main, task and Project roles) no longer advises needsNote ("Set needsNote")
 *     and still says an answer may carry a chosen option and the user's note together.
 * Techniques: DT CHOICE-DT-01 (flags × answer → taken / refused), EP CHOICE-EP-01 (offer shapes), BVA (blank and
 * mark-only notes), ST CHOICE-ST-01 (filed → answered with a note → admitted → approved), DT CARDERR-DT-01 (card kind
 * plain / plain with choiceRequired / approval / projected review × answer → taken / refused), ST CARDERR-ST-01 (a plain
 * card's needsNote option picked alone through answer() → taken, steered, settled), EP CARDERR-EP-01 (R9).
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
const CONSTANTS = path.join(SUBJECT.packageDir, 'src', 'asks', 'constants.js')
/** FIX-CARDERR: a plain single-choice question (no approve option) whose second option needs a note, as ask_user files it. */
const plainNote = (extra = {}) => ({ id: 'fbtest-choice-plain-note', question: 'FBTEST Which way?', options: [{ label: LABEL.accept }, { label: LABEL.back, needsNote: true }], ...extra })
/** FIX-CARDERR: an approval question whose rejecting option needs a note (choiceRequired, as offered). */
const approvalNote = () => approval({ choiceRequired: true, options: [{ label: LABEL.approve, approve: true }, { label: LABEL.deny, needsNote: true }] })
/** R9: the removed advice and the kept sentence of ask_user's description (FIX-CARDERR). */
const DESCRIPTION = Object.freeze({ removed: 'Set needsNote', kept: "An answer may carry a chosen option and the user's note (custom) together." })
const ASK_TOOL = 'ask_user'
const PROJECT_IDENTITY = Object.freeze({ sessionId: 'fbtest-choice-project-session', projectId: 'fbtest-choice-project' })
const ENVELOPE_PREFIX = 'Fishball question card answer: '
/** The JSON envelope of a steered answer message (its last text line after the prefix). */
function envelopeIn(message) {
  const text = message.content.filter((block) => block.type === 'text').map((block) => block.text).join('\n')
  const at = text.lastIndexOf(ENVELOPE_PREFIX)
  assert.ok(at >= 0, 'no envelope: ' + text)
  return JSON.parse(text.slice(at + ENVELOPE_PREFIX.length).split('\n')[0])
}

export function registerChoiceNoteCases() {
  // [row, question, answer, expected normalized answer or undefined (refused), answersOf options (a review is a projected card)]
  const PROJECTED = Object.freeze({ projected: true })
  const TABLE = Object.freeze([
    ['plain: option + note taken (R1)', plain(), { selected: [LABEL.accept], custom: NOTE }, { selected: [LABEL.accept], custom: NOTE }],
    ['plain: two options refused (R1)', plain(), { selected: [LABEL.accept, LABEL.back] }, undefined],
    ['plain: note alone taken', plain(), { selected: [], custom: NOTE }, { selected: [], custom: NOTE }],
    ['required plain: note alone taken (R2)', review(), { selected: [], custom: NOTE }, { selected: [], custom: NOTE }],
    ['required review: note alone refused (R2)', review(), { selected: [], custom: NOTE }, undefined, PROJECTED],
    ['required approval: note alone refused (R2)', approval({ choiceRequired: true }), { selected: [], custom: NOTE }, undefined],
    ['required: skip taken (R2)', review(), { selected: [] }, { selected: [] }],
    ['required: option alone taken (R2)', review(), { selected: [LABEL.accept] }, { selected: [LABEL.accept] }],
    ['required: option + note taken', review(), { selected: [LABEL.accept], custom: NOTE }, { selected: [LABEL.accept], custom: NOTE }],
    // FIX-CARDERR (the owner's ruling, 2026-12-16): needsNote holds on a review (and an approval) only, so these three
    // refusals are asserted on the projected review; the same answers on a plain question card are taken (CARDERR-DT-01).
    ['needsNote: option alone refused (R3)', review(), { selected: [LABEL.back] }, undefined, PROJECTED],
    ['needsNote: blank note refused (R3, BVA)', review(), { selected: [LABEL.back], custom: '  \n ' }, undefined, PROJECTED],
    ['needsNote: mark-only note refused (R3/R4, BVA)', review(), { selected: [LABEL.back], custom: MARK }, undefined, PROJECTED],
    ['plain needsNote: option alone taken (R3, FIX-CARDERR)', review(), { selected: [LABEL.back] }, { selected: [LABEL.back] }],
    ['needsNote: one-character note taken (BVA)', review(), { selected: [LABEL.back], custom: 'x' }, { selected: [LABEL.back], custom: 'x' }],
    ['mark removed from the note (R4)', review(), { selected: [LABEL.back], custom: MARK + NOTE + MARK }, { selected: [LABEL.back], custom: NOTE }],
    ['mark-only note on an option is no note (R4)', review(), { selected: [LABEL.accept], custom: MARK }, { selected: [LABEL.accept] }],
    ['unknown option refused', review(), { selected: ['FBTEST nope'] }, undefined],
  ])
  for (const [label, question, answer, expected, options] of TABLE) {
    row('CHOICE-DT-01', label, 'answersOf(' + json(question) + ', [' + json(answer) + ']' + (options ? ', ' + json(options) : '') + ') → ' + (expected ? json(expected) : 'refused (undefined)'), async () => {
      const { answersOf } = await shape()
      const got = answersOf([question], [{ id: question.id, ...answer }], options)
      assert.deepEqual(got, expected === undefined ? undefined : [{ id: question.id, ...expected }])
    })
  }

  // ============================================================== FIX-CARDERR: card kind × answer (DT)
  // The owner's ruling (2026-12-16): choiceRequired and needsNote hold on an approval (an approve option) or a provider's
  // projected card (a review) only; a plain question card, with or without choiceRequired, takes a needsNote option
  // alone and typed text alone. Option labels and the single-choice bound hold on every kind.
  const KINDS = Object.freeze([
    ['plain', plainNote(), undefined, true],
    ['plain choiceRequired', plainNote({ choiceRequired: true }), undefined, true],
    ['approval', approvalNote(), undefined, false],
    ['projected review', review(), PROJECTED, false],
  ])
  for (const [kind, question, options, plainKind] of KINDS) {
    const [other, needing] = question.options.map(({ label }) => label)
    const ANSWERS = Object.freeze([
      ['needsNote option alone', { selected: [needing] }, plainKind ? { selected: [needing] } : undefined],
      ['needsNote option + note', { selected: [needing], custom: NOTE }, { selected: [needing], custom: NOTE }],
      ['needsNote option + blank note (BVA)', { selected: [needing], custom: ' \t\n ' }, plainKind ? { selected: [needing] } : undefined],
      ['needsNote option + U+2060-only note (BVA)', { selected: [needing], custom: MARK }, plainKind ? { selected: [needing] } : undefined],
      ['needsNote option + padded one-character note (BVA)', { selected: [needing], custom: ' ' + MARK + 'x ' }, { selected: [needing], custom: 'x' }],
      ['other option alone', { selected: [other] }, { selected: [other] }],
      ['note alone', { selected: [], custom: NOTE }, plainKind || question.choiceRequired !== true ? { selected: [], custom: NOTE } : undefined],
      ['skip', { selected: [] }, { selected: [] }],
      ['unknown option', { selected: ['FBTEST not an option'] }, undefined],
      ['two options on single choice', { selected: [other, needing] }, undefined],
    ])
    for (const [label, answer, expected] of ANSWERS) {
      row('CARDERR-DT-01', kind + ': ' + label, 'FIX-CARDERR: answersOf(' + json(question) + ', [' + json(answer) + ']' + (options ? ', ' + json(options) : '') + ') → ' + (expected ? json(expected) + ' (selected kept exactly' + ('custom' in expected ? ')' : ', no custom key)') : 'refused (undefined)'), async () => {
        const { answersOf } = await shape()
        assert.deepEqual(answersOf([question], [{ id: question.id, ...answer }], options), expected === undefined ? undefined : [{ id: question.id, ...expected }])
      })
    }
  }

  // ============================================================== FIX-CARDERR: ask_user's description (EP, R9)
  row('CARDERR-EP-01', 'no needsNote advice (R9)', 'QUESTION_CARD.description / taskDescription / projectDescription and the ask_user tools of the main, task and Project roles: none contains "' + DESCRIPTION.removed + '"; each still contains "' + DESCRIPTION.kept + '"', async (t) => {
    const { QUESTION_CARD } = await importBound(CONSTANTS)
    const w = await answerWorld(t)
    const texts = [
      ['constants main', QUESTION_CARD.description],
      ['constants task', QUESTION_CARD.taskDescription],
      ['constants project', QUESTION_CARD.projectDescription],
      ['main tool', w.questions.toolFor(FIXTURE.managerSession).description],
      ['task tool', w.questions.taskToolDefinitions().find((tool) => tool.name === ASK_TOOL)?.description],
      ['project tool', w.questions.projectToolFor(PROJECT_IDENTITY).description],
    ]
    for (const [role, text] of texts) {
      assert.equal(typeof text, 'string', role + ': a description')
      assert.equal(text.includes(DESCRIPTION.removed), false, role + ' still advises needsNote: ' + text)
      assert.ok(text.includes(DESCRIPTION.kept), role + ' lost the option-plus-note sentence: ' + text)
    }
  })

  // ============================================================== FIX-CARDERR: the bare pick goes through (ST)
  row('CARDERR-ST-01', 'plain needsNote pick alone (main card)', 'FIX-CARDERR: ask_user files a plain single-choice question whose option needs a note (accepted by the schema); answer() with that option alone → taken (not invalid-arguments); the steered envelope answers {id, selected: [that label]} with no custom; once admitted the question is reported answered', async (t) => {
    const w = await answerWorld(t)
    const q = plainNote()
    const cardId = await w.ask(q)
    const message = await w.send([cardOf(cardId, wire(q.id, [LABEL.back]))])
    assert.deepEqual(envelopeIn(message), { cards: [{ cardId, answers: [{ id: q.id, selected: [LABEL.back] }] }] })
    assert.deepEqual(w.pending(cardId), [])
    assert.deepEqual(await w.settled(cardId, [q.id]), { answered: [q.id], skipped: [] })
  })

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
  row('CHOICE-EP-02', 'stored approval rejects need text (R8)', 'questionSchema.parse reads a stored approval question with each non-approving option as needsNote and the approving one without; a plain question is left as stored; answersOf then refuses the rejection alone (also with a blank or mark-only note) and takes it with text', async () => {
    const { questionSchema, answersOf } = await shape()
    const read = questionSchema.parse({ cardId: 'fbtest-old', sessionId: FIXTURE.managerSession, askedAt: 1, questions: [approval({ choiceRequired: true }), plain()] })
    assert.deepEqual(read.questions[0].options, [{ label: LABEL.approve, approve: true }, { label: LABEL.deny, needsNote: true }])
    assert.deepEqual(read.questions[1].options, plain().options)
    for (const custom of [undefined, '  ', MARK]) {
      assert.equal(answersOf(read.questions, [{ id: approval().id, selected: [LABEL.deny], ...(custom === undefined ? {} : { custom }) }]), undefined, json(custom))
    }
    assert.deepEqual(answersOf(read.questions, [{ id: approval().id, selected: [LABEL.deny], custom: NOTE }]), [{ id: approval().id, selected: [LABEL.deny], custom: NOTE }])
    assert.deepEqual(answersOf(read.questions, [{ id: approval().id, selected: [LABEL.approve] }]), [{ id: approval().id, selected: [LABEL.approve] }])
  })
  row('CHOICE-EP-02', 'queued bare rejection still loads (R8, upgrade)', 'questionSchema.parse accepts a stored approval record whose outbox and returned answers hold a rejection without text (admitted before the rule), and still reads the question with the rule', async () => {
    const { questionSchema } = await shape()
    const bare = { id: approval().id, selected: [LABEL.deny] }
    const stored = { cardId: 'fbtest-old', sessionId: FIXTURE.managerSession, askedAt: 1, questions: [approval({ choiceRequired: true })] }
    const queued = questionSchema.parse({ ...stored, outbox: [{ messageId: 'fbtest-m1', answers: [bare] }] })
    assert.equal(queued.questions[0].options[1].needsNote, true)
    assert.doesNotThrow(() => questionSchema.parse({ ...stored, returnedAnswers: [{ ...bare, returnedAt: 2 }] }))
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
    const message = await w.send([cardOf(cardId, { ...wire(q.id, [LABEL.approve], MARK + 'FBTEST only this once' + MARK), clicked: true })])
    const text = json(message.content)
    assert.ok(text.includes(LABEL.approve) && text.includes('FBTEST only this once'), text)
    assert.equal(text.includes(MARK) || text.includes('\\u2060'), false, 'the mark reached the message: ' + text)
    assert.deepEqual(w.pending(cardId), [])
    assert.deepEqual(await w.questions.useApproval({ cardId, questionId: q.id }, REQUEST), { ok: true })
  })
  row('CHOICE-ST-01', 'approval rejection needs text (R8)', 'an approval filed by ask_user with a plain rejecting option, answered through the route with that option alone → invalid-arguments, still pending; with text → taken, the message carries the text, nothing approved', async (t) => {
    const w = await answerWorld(t)
    const q = approval({ choiceRequired: true })
    const cardId = await w.ask(q)
    assert.deepEqual(await w.questions.answer([cardOf(cardId, wire(q.id, [LABEL.deny]))]), { ok: false, code: 'invalid-arguments' })
    assert.deepEqual(w.pending(cardId), [q.id])
    const message = await w.send([cardOf(cardId, wire(q.id, [LABEL.deny], MARK + 'FBTEST not on Friday'))])
    const text = json(message.content)
    assert.ok(text.includes(LABEL.deny) && text.includes('FBTEST not on Friday') && !text.includes(MARK), text)
    assert.equal((await w.questions.useApproval({ cardId, questionId: q.id }, REQUEST)).ok, false)
  })
  row('CHOICE-ST-01', 'approval note alone refused (R2)', 'the same approval answered with a note and no option → answer() refuses invalid-arguments; the question stays pending and nothing is approved', async (t) => {
    const w = await answerWorld(t)
    const q = approval({ choiceRequired: true })
    const cardId = await w.ask(q)
    const result = await w.submit([cardOf(cardId, wire(q.id, [], 'FBTEST yes, go'))])
    assert.deepEqual(result, { ok: false, code: 'invalid-arguments' })
    assert.deepEqual(w.pending(cardId), [q.id])
    assert.equal((await w.questions.useApproval({ cardId, questionId: q.id }, REQUEST)).ok, false)
  })
}
