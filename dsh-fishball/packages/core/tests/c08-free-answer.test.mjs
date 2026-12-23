/**
 * C08 (DESIGN §41.1 Q2, §41.2 C08): an ordinary Fishball ask card's free-form answer has no length limit in core
 * validation, serialization, queueing or owner-words extraction, and repeated text is preserved byte for byte.
 * Black box over the public modules: question-shape.js answersOf, and createQuestionCards' answer / closeDeck /
 * wakeSources through the asks world (a real durable table and wake queue, a stand-in manager).
 *
 * Acceptance cases:
 *  C08-1 a Chinese multiline answer ≥ 10,000 code points with blank lines, non-BMP emoji and a unique trailing marker:
 *        answersOf takes it unchanged; the answer route accepts and closes it; the queued wake message's summary and
 *        JSON envelope carry the identical bytes; admittedAnswerBlocks returns the answer block intact.
 *  C08-2 the same question type with a repeated body paragraph and extended last line: still accepted; the trailer
 *        is present and the repeated paragraph keeps its expected multiplicity in answersOf, the envelope and the
 *        extracted answer block. A multi-select question's custom text with repeated free items is preserved too.
 *  C08-3 a projected review or an approval with choiceRequired refuses a long text-only answer without selecting an
 *        option; a plain question accepts the long answer alone, and an approval/review accepts its option plus a
 *        long note.
 *  C08-4 a question carrying the legacy maxLength 500 field accepts typed answers of 501 and 620 code points
 *        (multibyte and astral): answersOf keeps them unchanged and the answer route delivers them unchanged to the
 *        card's provider; no question.maxLength/answerMaxField cap is enforced.
 * Techniques: EP (plain / projected review / approval; free text / option + note), BVA (the 10,000-code-point
 * boundary, the former 500 cap at 501 and 620 code points, astral counted once), state transition (answer route →
 * close → queue → wake message).
 */
import assert from 'node:assert/strict'
import path from 'node:path'
import { importBound } from 'fishball-test-helpers/bind'
import { WAKE_ORIGIN, WAKE_SOURCE, decodeWakeSource } from 'fishball-shared/wake-source'
import { FIXTURE, SUBJECT } from './asks/constants.mjs'
import { answerWorld, cardOf, projectedCard, wire } from './asks/composer.mjs'
import { CARD, approvalWorld, picked } from './asks/approval-port.mjs'
import { contextBlock } from './asks/submission.mjs'
import { row, subject } from './asks/world.mjs'
import { C08, LONG_ANSWER, REPEATED_ANSWER, countOf, envelopeOf, summaryOf } from './c08/data.mjs'

const MODULE = Object.freeze({
  shape: path.join(SUBJECT.packageDir, 'src', 'asks', 'question-shape.js'),
})
const REFUSED = Object.freeze({ ok: false, code: 'invalid-arguments' })
const REQUEST = Object.freeze({ sessionId: 'fbtest-c08-s1', requestId: 'apr_' + '8'.repeat(32) })
const FREE = Object.freeze({ id: 'fbtest-c08-free', header: 'C08 自由回答', question: 'FBTEST-C08 请完整写下你的回答' })
const PLAIN_REQUIRED = Object.freeze({ id: 'fbtest-c08-plain-choice', question: 'FBTEST-C08 选一个或写下回答', choiceRequired: true, options: [{ label: '甲' }, { label: '乙' }] })
const REVIEW = Object.freeze({ id: 'fbtest-c08-review', question: 'FBTEST-C08 接受此任务？', choiceRequired: true, options: [{ label: '接受' }, { label: '退回', needsNote: true }] })
const APPROVAL = Object.freeze({ id: 'fbtest-c08-approval', question: 'FBTEST-C08 允许部署？', choiceRequired: true, request: REQUEST, options: [{ label: '批准', approve: true }, { label: '拒绝' }] })
const shape = () => importBound(MODULE.shape)
const answerOf = (question, custom) => ({ id: question.id, selected: [], custom })
/** The answer block of one cardAnswer member of a wake message, as the queue built it. */
function answerMember(message) {
  const items = decodeWakeSource(message)
  const answers = items.filter(({ origin }) => origin === WAKE_ORIGIN.cardAnswer)
  assert.equal(answers.length, 1, 'one card-answer member: ' + JSON.stringify(items.map(({ origin }) => origin)))
  const [item] = answers
  assert.ok(Array.isArray(item.blocks), 'the answer member carries its own block range')
  const blocks = message.content.slice(...item.blocks)
  assert.equal(blocks.length, 2, 'the answer member is the context block and the answer block')
  assert.deepEqual(blocks[0], contextBlock, 'the member starts with the wake context block')
  const answerBlock = blocks[1]
  assert.equal(answerBlock.type, 'text')
  return { item, blocks, answerBlock }
}

row('C08-1', 'answersOf', 'a free-form answer of at least 10,000 code points (Chinese multiline, blank lines, non-BMP emoji, unique trailing marker) is accepted and returned byte for byte', async () => {
  const { answersOf } = await shape()
  assert.ok([...LONG_ANSWER].length >= C08.minCodePoints, 'harness: the answer is at least 10,000 code points')
  const got = answersOf([FREE], [answerOf(FREE, LONG_ANSWER)])
  assert.deepEqual(got, [{ id: FREE.id, selected: [], custom: LONG_ANSWER }])
  assert.equal(got[0].custom, LONG_ANSWER, 'exact equality, including every newline')
  assert.ok(got[0].custom.endsWith(C08.tail), 'the trailing marker is at the very end')
  assert.equal(countOf(got[0].custom, '\n\n'), countOf(LONG_ANSWER, '\n\n'), 'blank lines preserved')
})

row('C08-1', 'answer route → wake message → admittedAnswerBlocks', 'POSTing that long answer to an ordinary card is accepted and closes the round; the wake summary line and its JSON envelope carry custom identical to the input, and admittedAnswerBlocks returns the answer block with the marker at the end', async (t) => {
  const w = await answerWorld(t)
  const cardId = await w.ask(FREE)
  const message = await w.send([cardOf(cardId, wire(FREE.id, [], LONG_ANSWER))])
  assert.equal(w.pending(cardId).length, 0, 'the card settled')
  assert.equal(message.role, 'user')
  assert.equal(message.source.kind, WAKE_SOURCE.kind, 'the answer travelled in a wake message')
  const { item, answerBlock } = answerMember(message)
  assert.equal(item.ref.sessionId, FIXTURE.managerSession)
  assert.equal(summaryOf(answerBlock.text), 'Answered: ' + FREE.question + ' → ' + LONG_ANSWER)
  const envelope = envelopeOf(answerBlock.text)
  assert.deepEqual(envelope, { cards: [{ cardId, answers: [{ id: FREE.id, selected: [], custom: LONG_ANSWER }] }] })
  assert.equal(envelope.cards[0].answers[0].custom, LONG_ANSWER)
  assert.ok(envelope.cards[0].answers[0].custom.endsWith(C08.tail))
  const { questions: module } = await subject()
  const admitted = module.admittedAnswerBlocks(FIXTURE.managerSession, message.content, item)
  assert.deepEqual(admitted, [answerBlock], 'owner-words extraction returns exactly the answer block')
  assert.equal(envelopeOf(admitted[0].text).cards[0].answers[0].custom, LONG_ANSWER)
})

row('C08-2', 'answersOf', 'the same question type with a repeated body paragraph and an extended last line still passes; the marker and every repeat (expected multiplicity 3) remain', async () => {
  const { answersOf } = await shape()
  assert.equal(countOf(REPEATED_ANSWER, C08.repeatedParagraph), C08.repeatedTimes, 'harness: three repeated paragraphs')
  const got = answersOf([FREE], [answerOf(FREE, REPEATED_ANSWER)])
  assert.deepEqual(got, [{ id: FREE.id, selected: [], custom: REPEATED_ANSWER }])
  assert.equal(got[0].custom, REPEATED_ANSWER)
  assert.equal(countOf(got[0].custom, C08.repeatedParagraph), C08.repeatedTimes, 'the repeated paragraph is not deduplicated')
  assert.ok(got[0].custom.endsWith(C08.tail), 'the trailing marker is present at the end')
  const multi = { id: 'fbtest-c08-multi', question: 'FBTEST-C08 多选并补充', multi_select: true, options: [{ label: '甲' }, { label: '乙' }] }
  const repeatedNote = '备注, 备注'
  assert.deepEqual(answersOf([multi], [{ id: multi.id, selected: ['甲'], custom: repeatedNote }]), [{ id: multi.id, selected: ['甲'], custom: repeatedNote }])
})

row('C08-2', 'answer route → wake message → admittedAnswerBlocks', 'the answer with three repeated paragraphs and extended last line is accepted; the wake envelope and the extracted answer block carry custom identical to the input, with the repeat kept three times and the trailing marker', async (t) => {
  const w = await answerWorld(t)
  const cardId = await w.ask(FREE)
  const message = await w.send([cardOf(cardId, wire(FREE.id, [], REPEATED_ANSWER))])
  assert.equal(w.pending(cardId).length, 0)
  const { item, answerBlock } = answerMember(message)
  assert.equal(summaryOf(answerBlock.text), 'Answered: ' + FREE.question + ' → ' + REPEATED_ANSWER)
  const envelope = envelopeOf(answerBlock.text)
  assert.deepEqual(envelope, { cards: [{ cardId, answers: [{ id: FREE.id, selected: [], custom: REPEATED_ANSWER }] }] })
  const custom = envelope.cards[0].answers[0].custom
  assert.equal(custom, REPEATED_ANSWER)
  assert.equal(countOf(custom, C08.repeatedParagraph), C08.repeatedTimes)
  assert.ok(custom.endsWith(C08.tail))
  const { questions: module } = await subject()
  const admitted = module.admittedAnswerBlocks(FIXTURE.managerSession, message.content, item)
  assert.deepEqual(admitted, [answerBlock])
  assert.equal(envelopeOf(admitted[0].text).cards[0].answers[0].custom, REPEATED_ANSWER)
})

row('C08-3', 'answersOf choice-required rules', 'a projected review or an approval with choiceRequired refuses a long text-only answer (undefined); a plain question takes the long answer alone; a review or approval takes its option plus the long note unchanged', async () => {
  const { answersOf } = await shape()
  assert.equal(answersOf([REVIEW], [answerOf(REVIEW, LONG_ANSWER)], { projected: true }), undefined, 'long text alone on a projected review')
  assert.equal(answersOf([APPROVAL], [answerOf(APPROVAL, LONG_ANSWER)]), undefined, 'long text alone on an approval')
  assert.deepEqual(answersOf([PLAIN_REQUIRED], [answerOf(PLAIN_REQUIRED, LONG_ANSWER)]), [{ id: PLAIN_REQUIRED.id, selected: [], custom: LONG_ANSWER }], 'a plain ask card takes the long answer alone')
  assert.deepEqual(answersOf([FREE], [answerOf(FREE, LONG_ANSWER)]), [{ id: FREE.id, selected: [], custom: LONG_ANSWER }])
  assert.deepEqual(answersOf([REVIEW], [{ id: REVIEW.id, selected: ['接受'], custom: LONG_ANSWER }], { projected: true }), [{ id: REVIEW.id, selected: ['接受'], custom: LONG_ANSWER }], 'option + long note on a review')
  assert.deepEqual(answersOf([APPROVAL], [{ id: APPROVAL.id, selected: ['批准'], custom: LONG_ANSWER }]), [{ id: APPROVAL.id, selected: ['批准'], custom: LONG_ANSWER }], 'option + long note on an approval')
})

row('C08-3', 'answer route choice-required refusal', 'an approval card given only an overlong text is refused invalid-arguments and stays pending, while an ordinary card still accepts the same long text', async (t) => {
  const w = await approvalWorld(t)
  const approvalCard = await w.approve()
  assert.deepEqual(await w.submit([cardOf(approvalCard, picked([], LONG_ANSWER))]), REFUSED)
  assert.deepEqual(w.pending(approvalCard), [CARD.questionId], 'the approval stays pending')
  const freeCard = await w.ask(FREE)
  const message = await w.send([cardOf(freeCard, wire(FREE.id, [], LONG_ANSWER))])
  assert.equal(envelopeOf(answerMember(message).answerBlock.text).cards[0].answers[0].custom, LONG_ANSWER)
  // The ordinary answer is accepted, not refused for length; its route receipt was accepted and closed.
  assert.ok(message, 'harness: the ordinary long answer produced a wake')
})

row('C08-4', 'legacy maxLength ignored', 'a card carrying the old maxLength 500 field takes typed answers of 501 and 620 code points (multibyte and astral) through answersOf and the answer route; the provider receives each complete answer unchanged', async (t) => {
  const { answersOf } = await shape()
  const legacy = Object.freeze({ ...FREE, maxLength: 500 })
  const answers = Object.freeze([
    ['501 code points', '返'.repeat(501)],
    ['620 mixed multibyte/astral code points', '退回 🚀'.repeat(155)],
  ])
  for (const [label, custom] of answers) assert.equal([...custom].length, label.startsWith('501') ? 501 : 620, 'harness: ' + label)
  for (const [label, custom] of answers) {
    assert.deepEqual(answersOf([legacy], [answerOf(legacy, custom)]), [{ id: legacy.id, selected: [], custom }], label + ': answersOf keeps the complete answer')
  }
  const w = await answerWorld(t)
  const cards = answers.map(([, custom], index) => ({ cardId: 'fbtest-c08-boundary-' + index, answer: wire(FREE.id, [], custom) }))
  const { source } = w.project(cards.map(({ cardId }) => projectedCard(cardId, legacy)))
  for (const [index, { cardId, answer }] of cards.entries()) {
    const [label, custom] = answers[index]
    assert.equal(answer.custom, custom, 'harness: the wire answer carries the complete custom text')
    const message = await w.send([cardOf(cardId, answer)])
    assert.equal(message?.role, 'user', label + ': the accepted answer travels in a wake message')
    const { answerBlock } = answerMember(message)
    assert.deepEqual(envelopeOf(answerBlock.text), { cards: [{ cardId, answers: [{ id: FREE.id, selected: [], custom }] }] }, label + ': the delivered wake carries the complete custom unchanged')
  }
  assert.deepEqual(source.calls, cards.map(({ cardId, answer }) => ({ cardId, questionId: FREE.id, selected: [], custom: answer.custom })), 'the provider receives each complete answer unchanged')
})
