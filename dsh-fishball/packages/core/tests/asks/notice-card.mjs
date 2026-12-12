// Notice questions: a single acknowledgement, never a choice or an approval.
import assert from 'node:assert/strict'
import path from 'node:path'
import { importBound } from 'fishball-test-helpers/bind'
import { FIXTURE, SUBJECT } from './constants.mjs'
import { Q } from './composer.mjs'
import { row, worldFor } from './world.mjs'

const SHAPE = path.join(SUBJECT.packageDir, 'src', 'asks', 'question-shape.js')
const NOTICE = Object.freeze({ id: 'fbtest-notice', question: 'FBTEST Build complete.', notice: true })
const ACK = Object.freeze({ label: '收到' })
const OTHER = Object.freeze({ label: 'OK' })
const FIXED = Object.freeze({ ...NOTICE, options: [ACK] })
const APPROVE = Object.freeze({ ...ACK, approve: true })
const REFUSED = Object.freeze([
  ['empty options', { options: [] }],
  ['two options', { options: [ACK, OTHER] }],
  ['wrong label', { options: [OTHER] }],
  ['description', { options: [{ ...ACK, description: 'FBTEST extra' }] }],
  ['approve true', { options: [APPROVE] }],
  ['approve false', { options: [{ ...ACK, approve: false }] }],
  ['request', { request: Q.approve.request }],
  ['approval with request', { options: [APPROVE], request: Q.approve.request }],
  ['multi-select', { multi_select: true }],
])

export function registerNoticeCardCases() {
  for (const [name, input] of [['options absent', NOTICE], ['fixed option', FIXED]]) {
    row('NOTICE-CARD-BVA-01', name, 'ask_user accepts a notice with ' + name + ' and lists only 收到', async (t) => {
      const w = await worldFor(t)
      const cardId = await w.ask(input)
      const card = w.questions.list().find((c) => c.cardId === cardId)
      assert.equal(card.questions[0].notice, true)
      assert.deepEqual(card.questions[0].options, [ACK])
    })
    row('NOTICE-CARD-EP-01', name, 'questionsOf preserves notice and normalizes ' + name + ' to the fixed option', async () => {
      const { questionsOf } = await importBound(SHAPE)
      const [question] = questionsOf([structuredClone(input)])
      assert.equal(question.notice, true)
      assert.deepEqual(question.options, [ACK])
    })
  }
  for (const [name, fields] of REFUSED) {
    row('NOTICE-CARD-DT-01', name, 'ask_user refuses a notice with ' + name + ' without filing a card', async (t) => {
      const w = await worldFor(t)
      await assert.rejects(w.file({ questions: [{ ...FIXED, ...fields }] }), /ask_user: invalid arguments\./)
      assert.deepEqual(w.questions.list(), [])
    })
  }
  row('NOTICE-CARD-ST-01', 'stored notice', 'questionSchema.parse round-trips a stored notice card including its flag and fixed option', async () => {
    const { questionSchema } = await importBound(SHAPE)
    const record = { cardId: 'fbtest-notice-card', sessionId: FIXTURE.managerSession, askedAt: 1, questions: [FIXED] }
    assert.deepEqual(questionSchema.parse(structuredClone(record)), record)
  })
}
