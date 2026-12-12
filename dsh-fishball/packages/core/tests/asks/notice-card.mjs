import assert from 'node:assert/strict'
import path from 'node:path'
import { importBound } from 'fishball-test-helpers/bind'
import { FIXTURE, SUBJECT } from './constants.mjs'
import { Q, answerWorld, cardOf, wire } from './composer.mjs'
import { row, worldFor } from './world.mjs'

const SHAPE = path.join(SUBJECT.packageDir, 'src', 'asks', 'question-shape.js')
const NOTICE = Object.freeze({ id: 'fbtest-notice', question: 'FBTEST Build complete.', notice: true })
const EMPTY = Object.freeze({ ...NOTICE, options: [] })
const REFUSED = Object.freeze([
  ['one option', { options: [{ label: 'OK' }] }],
  ['two options', { options: [{ label: 'Yes' }, { label: 'No' }] }],
  ['approve', { approve: true }],
  ['approving option', { options: [{ label: 'Approve', approve: true }] }],
  ['option with approve false', { options: [{ label: 'OK', approve: false }] }],
  ['request', { request: Q.approve.request }],
  ['approval with request', { options: Q.approve.options, request: Q.approve.request }],
  ['multi_select true', { multi_select: true }],
  ['multi_select false', { multi_select: false }],
  ['string flag', { notice: 'true' }],
  ['numeric flag', { notice: 0 }],
  ['null flag', { notice: null }],
])

function assertNotice(question) {
  assert.equal(question.notice, true)
  assert.deepEqual(question.options, [])
}

function assertGuidance(text) {
  const flag = /notice["']?\s*:\s*true/i
  assert.match(text, flag)
  const guidance = text.split('\n').filter((line) => flag.test(line)).join(' ')
  assert.match(guidance, /no[- ](?:\w+ )?(?:reply|response|answer)|informational|FYI|(?:reply|response|answer) (?:is )?not (?:needed|required)/i)
  assert.match(guidance, /(?:no|without|omit|zero|empty) (?:any )?[`"']?options|options\s*:\s*\[\s*\]/i)
}

export function registerNoticeCardCases() {
  row('NOTICE-CARD-EP-02', 'schema', 'ask_user offers notice as an optional question boolean', async () => {
    const { QUESTION_PARAMETERS } = await importBound(SHAPE)
    const question = QUESTION_PARAMETERS.properties.questions.items
    assert.equal(question.properties.notice?.type, 'boolean')
    assert.ok(!question.required?.includes('notice'))
  })
  for (const [name, input] of [['options absent', NOTICE], ['empty options', EMPTY]]) {
    row('NOTICE-CARD-BVA-01', name, 'ask_user lists a notice with zero options: ' + name, async (t) => {
      const w = await worldFor(t)
      const cardId = await w.ask(input)
      const card = w.questions.list().find((c) => c.cardId === cardId)
      assertNotice(card.questions[0])
    })
    row('NOTICE-CARD-EP-01', name, 'questionsOf keeps the notice flag and an empty list: ' + name, async () => {
      const { questionsOf } = await importBound(SHAPE)
      assertNotice(questionsOf([structuredClone(input)])[0])
    })
  }
  row('NOTICE-CARD-BVA-02', 'false flag', 'notice:false leaves ordinary options available', async (t) => {
    const w = await worldFor(t)
    const cardId = await w.ask({ ...Q.single, notice: false })
    const [question] = w.questions.list().find((c) => c.cardId === cardId).questions
    assert.notEqual(question.notice, true)
    assert.deepEqual(question.options, Q.single.options)
  })
  for (const [name, fields] of REFUSED) {
    row('NOTICE-CARD-DT-01', name, 'ask_user refuses a notice with ' + name + ' without filing a card', async (t) => {
      const w = await worldFor(t)
      await assert.rejects(w.file({ questions: [{ ...NOTICE, ...fields }] }), /ask_user: invalid arguments\./)
      assert.deepEqual(w.questions.list(), [])
    })
  }
  row('NOTICE-CARD-ST-01', 'stored notice', 'questionSchema.parse round-trips a stored notice with zero options', async () => {
    const { questionSchema } = await importBound(SHAPE)
    const record = { cardId: 'fbtest-notice-card', sessionId: FIXTURE.managerSession, askedAt: 1, questions: [EMPTY] }
    assert.deepEqual(questionSchema.parse(structuredClone(record)), record)
  })
  row('NOTICE-CARD-ST-02', 'skip', 'an empty selection settles the notice as skipped, not answered', async (t) => {
    const w = await answerWorld(t)
    const cardId = await w.ask(NOTICE)
    assert.deepEqual(w.pending(cardId), [NOTICE.id])
    await w.send([cardOf(cardId, wire(NOTICE.id, []))])
    assert.deepEqual(w.pending(cardId), [])
    assert.deepEqual(await w.settled(cardId, [NOTICE.id]), { answered: [], skipped: [NOTICE.id] })
  })
  row('NOTICE-CARD-EP-03', 'persona', 'the persona directs no-reply information to notices without options', async () => {
    const { PERSONA_ROLE } = await importBound(SUBJECT.persona)
    assertGuidance([PERSONA_ROLE].flat().join('\n'))
  })
  row('NOTICE-CARD-EP-03', 'tool', 'ask_user describes no-reply notices without options', async (t) => {
    const w = await worldFor(t)
    assertGuidance(w.questions.toolFor(FIXTURE.managerSession).description)
  })
}
