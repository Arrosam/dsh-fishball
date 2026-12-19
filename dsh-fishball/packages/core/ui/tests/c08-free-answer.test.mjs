/**
 * C08 (DESIGN §41.1 Q2, §41.2 C08): free-form answers on ordinary Fishball ask cards have no length limit in the
 * deck model and send path, and the wire answer builder preserves repeated free text in order while option
 * selection keeps its existing dedupe/order behavior. The owner removed the card-answer length cap: no
 * question.maxLength / answerMaxField bound is enforced (a legacy maxLength field is ignored) and there is no
 * tooLong hold; choice-required holds stay as before. Black box over the chunk loader's pure model
 * (client.asks-model.js): wireAnswerOf, heldOf, answerBodyOf, entriesOf.
 *
 * Acceptance cases:
 *  C08-1 a Chinese multiline answer ≥ 10,000 code points (blank lines, non-BMP emoji, unique trailing marker):
 *        wireAnswerOf(plain question, input) is {id, selected: [], custom: input} exactly; heldOf is null; the
 *        answer body carries the same custom.
 *  C08-2 repeated paragraphs and repeated free items split by the multi-select list parser are kept in order with
 *        their multiplicity; option picks stay deduplicated in first-picked order.
 *  C08-3 an approval or projected review with choiceRequired holds a long text-only draft without a rejection
 *        option; a review carrying the legacy maxLength 500 accepts 500, 501 and 620 code points (non-BMP emoji
 *        counted as code points) with no length hold and the complete custom text; a valid ordinary long answer
 *        passes.
 * Techniques: EP (plain / approval / review; single / multi-select free text / option labels), BVA (10,000 code
 * points; legacy maxLength 500 at 500 / 501 / 620 and astral; repeated items at 2 and 3 occurrences).
 */
import assert from 'node:assert/strict'
import { caseTest } from 'fishball-test-helpers/cases'
import { asksModel } from './support/asks-model.mjs'

const C08 = Object.freeze({ minCodePoints: 10_000, tail: 'C08-UI-TRAILING-MARKER-🚀-END', legacyMax: 500 })
const repeatedParagraph = '重复段落：在自由回答中必须按原样保留每一次出现，不能去重。'
const block = '第一段：中文多行自由回答，保留空白行与换行。\n第二段：包含非 BMP 表情 🚀 与 𠀀，以及标点。\n\n'

/** A long answer with blank lines, non-BMP emoji and a trailing marker at the very end; trimmed, no composer mark. */
function longAnswer({ repeated = false } = {}) {
  const parts = ['开头段落：这是普通提问卡的自由回答。\n\n']
  let length = [...parts[0]].length
  for (let index = 1; length < C08.minCodePoints; index += 1) {
    const piece = `第 ${index} 节\n` + block + (index % 4 === 0 ? '🌕🌕\n\n' : '')
    parts.push(piece)
    length += [...piece].length
  }
  if (repeated) for (let i = 0; i < 3; i += 1) { parts.push(repeatedParagraph + '\n\n'); length += [...(repeatedParagraph + '\n\n')].length }
  const last = repeated ? '最后一行：已经延长，并保留全部重复段落。' : '最后一行：保留原始换行。'
  const text = parts.join('') + last + C08.tail
  assert.ok([...text].length >= C08.minCodePoints, 'harness: the draft is at least 10,000 code points')
  assert.equal(text.trim(), text)
  assert.ok(text.endsWith(C08.tail))
  return text
}

const LONG = longAnswer()
const REPEATED = longAnswer({ repeated: true })
/** Drafts at and past the removed 500-code-point cap: 501 and 620 code points, BMP, astral and mixed multibyte. */
const BOUNDARY = Object.freeze({
  bmpOver: '字'.repeat(C08.legacyMax + 1),
  astralOver: '🚀'.repeat(C08.legacyMax + 1),
  mixed: '退回 🚀'.repeat(155),
})
const countOf = (text, needle) => text.split(needle).length - 1
const plain = (extra = {}) => ({ id: 'c08-q', question: 'FBTEST-C08 请写下你的回答', ...extra })
const approval = () => ({
  id: 'c08-approval', question: 'FBTEST-C08 允许部署？', choiceRequired: true,
  request: { sessionId: 'fbtest-c08-s1', requestId: 'apr_' + '8'.repeat(32) },
  options: [{ label: '批准', approve: true }, { label: '拒绝' }],
})
const review = (extra = {}) => ({
  id: 'c08-review', question: 'FBTEST-C08 接受此任务？', choiceRequired: true, ...extra,
  options: [{ label: '接受' }, { label: '退回', needsNote: true }],
})

caseTest('C08-UI-1', 'wireAnswerOf plain long answer', 'a plain ask card (with or without options, with or without choiceRequired) given a ≥ 10,000-code-point Chinese multiline answer with blank lines, non-BMP emoji and a trailing marker answers {id, selected: [], custom: input} byte for byte; heldOf is null', () => {
  const m = asksModel()
  for (const [label, question] of [
    ['free question', plain()],
    ['single-choice question', plain({ options: [{ label: '甲' }, { label: '乙' }] })],
    ['plain question with choiceRequired', plain({ choiceRequired: true, options: [{ label: '甲' }, { label: '乙' }] })],
  ]) {
    const answer = m.wireAnswerOf(question, LONG)
    assert.deepEqual(answer, { id: question.id, selected: [], custom: LONG }, label)
    assert.equal(answer.custom, LONG, label + ': exact equality including every newline')
    assert.ok(answer.custom.endsWith(C08.tail), label + ': trailing marker at the very end')
    assert.equal(countOf(answer.custom, '\n\n'), countOf(LONG, '\n\n'), label + ': blank lines preserved')
    assert.equal(m.heldOf(question, LONG), null, label + ': no length or choice hold on an ordinary card')
  }
})

caseTest('C08-UI-1', 'send path answerBodyOf', 'the answer body built from the deck entry carries the long custom text unchanged in cards[0].answers[0].custom (also after JSON serialization)', () => {
  const m = asksModel()
  const question = plain({ options: [{ label: '甲' }, { label: '乙' }] })
  const entry = { card: { sessionId: 'fbtest-s1', cardId: 'c08-card', version: 'v1' }, deckId: 'deck-1' }
  const answer = m.wireAnswerOf(question, LONG)
  const body = m.answerBodyOf(entry, answer)
  assert.deepEqual(body.cards, [{ cardId: 'c08-card', version: 'v1', answers: [{ id: question.id, selected: [], custom: LONG }] }])
  assert.equal(body.cards[0].answers[0].custom, LONG)
  assert.equal(JSON.parse(JSON.stringify(body)).cards[0].answers[0].custom, LONG)
})

caseTest('C08-UI-2', 'wireAnswerOf repeated paragraphs', 'a plain question with an added repeated body paragraph and extended last line answers custom identical to the draft: the repeated paragraph keeps multiplicity 3 and the trailing marker stays at the end; heldOf is null', () => {
  const m = asksModel()
  const question = plain({ options: [{ label: '甲' }, { label: '乙' }] })
  assert.equal(countOf(REPEATED, repeatedParagraph), 3, 'harness: three repeated paragraphs')
  const answer = m.wireAnswerOf(question, REPEATED)
  assert.deepEqual(answer, { id: question.id, selected: [], custom: REPEATED })
  assert.equal(answer.custom, REPEATED)
  assert.equal(countOf(answer.custom, repeatedParagraph), 3, 'the repeated paragraph is kept')
  assert.ok(answer.custom.endsWith(C08.tail))
  assert.equal(m.heldOf(question, REPEATED), null)
})

caseTest('C08-UI-2', 'wireAnswerOf multi-select repeated free items', 'on a multi-select card the parser splits free text into repeated items: wireAnswerOf keeps every free item in order with its multiplicity in custom (no Set dedupe), beside selected option labels or alone', () => {
  const m = asksModel()
  const q = plain({ multi_select: true, options: [{ label: 'Alpha' }, { label: 'Beta' }] })
  const cases = [
    ['two identical free items', '备注一段, 备注一段', { id: q.id, selected: [], custom: '备注一段, 备注一段' }],
    ['three free items with a repeat in the middle', '第二项, 第一项, 第二项', { id: q.id, selected: [], custom: '第二项, 第一项, 第二项' }],
    ['option followed by two identical free items', 'Alpha, 重复备注, 重复备注', { id: q.id, selected: ['Alpha'], custom: '重复备注, 重复备注' }],
    ['free items around an option', '备注, Alpha, 备注', { id: q.id, selected: ['Alpha'], custom: '备注, 备注' }],
  ]
  for (const [label, draft, expected] of cases) {
    const answer = m.wireAnswerOf(q, draft)
    assert.deepEqual(answer, expected, label)
    assert.equal(m.heldOf(q, draft), null, label + ': ordinary multi-select free text is not held')
  }
})

caseTest('C08-UI-2', 'wireAnswerOf option selection dedupe and order', 'option picks keep their existing deduplication and first-picked order in selected, with no custom text for labels alone (and only the non-label items as custom beside options)', () => {
  const m = asksModel()
  const q = plain({ multi_select: true, options: [{ label: 'Alpha' }, { label: 'Beta' }] })
  assert.deepEqual(m.wireAnswerOf(q, 'Beta, Alpha, Beta'), { id: q.id, selected: ['Beta', 'Alpha'] }, 'repeated Beta collapses once, first-picked order kept')
  assert.deepEqual(m.wireAnswerOf(q, 'Alpha, Alpha'), { id: q.id, selected: ['Alpha'] }, 'repeated Alpha collapses')
  assert.deepEqual(m.wireAnswerOf(q, 'Beta, Alpha'), { id: q.id, selected: ['Beta', 'Alpha'] }, 'distinct picks keep draft order')
  assert.deepEqual(m.wireAnswerOf(q, 'Alpha, 备注, 备注'), { id: q.id, selected: ['Alpha'], custom: '备注, 备注' }, 'option dedupe does not dedupe free text')
})

caseTest('C08-UI-3', 'legacy maxLength is ignored', 'a review or plain card carrying the old maxLength 500 field accepts 500, 501 and 620 code points (including non-BMP emoji counted as code points) with heldOf null and wireAnswerOf keeping the complete custom text; no tooLong hold exists; the long ordinary answer still passes', () => {
  const m = asksModel()
  const q = review({ maxLength: C08.legacyMax })
  const plainLegacy = plain({ maxLength: C08.legacyMax })
  assert.equal([...BOUNDARY.bmpOver].length, C08.legacyMax + 1, 'harness: 501 code points')
  assert.equal([...BOUNDARY.astralOver].length, C08.legacyMax + 1, 'harness: 501 astral code points')
  assert.equal([...BOUNDARY.mixed].length, 620, 'harness: 620 mixed code points')
  for (const [label, text] of [
    ['500 BMP code points', '字'.repeat(C08.legacyMax)],
    ['501 BMP code points', BOUNDARY.bmpOver],
    ['501 astral code points', BOUNDARY.astralOver],
    ['620 mixed multibyte/astral code points', BOUNDARY.mixed],
  ]) {
    assert.equal(m.heldOf(q, text, undefined, 'review'), null, label + ': a review with legacy maxLength is not held')
    assert.deepEqual(m.wireAnswerOf(q, text, undefined, 'review'), { id: q.id, selected: ['退回'], custom: text }, label + ': the review sends the complete text as Send back')
    assert.equal(m.heldOf(plainLegacy, text), null, label + ': a plain card with legacy maxLength is not held')
    assert.deepEqual(m.wireAnswerOf(plainLegacy, text), { id: plainLegacy.id, selected: [], custom: text }, label + ': the plain answer is complete')
  }
  assert.equal(m.heldOf(plain(), LONG), null, 'the ordinary long answer is not held')
})

caseTest('C08-UI-3', 'choiceRequired long text-only hold', 'a choiceRequired approval or projected review with no single needsNote rejection option holds an overlong text-only draft for a choice; a review with the legacy maxLength 500 is never held for length and sends it unchanged as Send back; a valid ordinary long answer still passes heldOf and wireAnswerOf', () => {
  const m = asksModel()
  // Without a single needsNote rejection option (the auto-rejection rule is covered by approval-card.test.mjs),
  // text with no option on a choiceRequired approval or review is held for an explicit choice.
  assert.deepEqual(m.heldOf(approval(), LONG, undefined, 'approval'), { reason: 'choice', labels: ['批准', '拒绝'] }, 'approval long text alone held for a choice')
  const heldReview = { ...review(), options: [{ label: '接受' }, { label: '退回' }] }
  assert.deepEqual(m.heldOf(heldReview, LONG, undefined, 'review'), { reason: 'choice', labels: ['接受', '退回'] }, 'review long text alone held for a choice')
  const legacy = review({ maxLength: C08.legacyMax })
  assert.equal(m.heldOf(legacy, LONG, undefined, 'review'), null, 'a review with legacy maxLength 500 is not held for length')
  assert.deepEqual(m.wireAnswerOf(legacy, LONG, undefined, 'review'), { id: legacy.id, selected: ['退回'], custom: LONG }, 'the legacy maxLength does not shorten the Send back')
  // A core-read approval/review with a needsNote rejection reads text alone as that rejection (never approval).
  const rejectingApproval = { ...approval(), options: [{ label: '批准', approve: true }, { label: '拒绝', needsNote: true }] }
  assert.deepEqual(m.wireAnswerOf(rejectingApproval, LONG, undefined, 'approval'), { id: rejectingApproval.id, selected: ['拒绝'], custom: LONG }, 'long text alone on an approval is its rejection, never approval')
  assert.deepEqual(m.wireAnswerOf(review(), LONG, undefined, 'review'), { id: review().id, selected: ['退回'], custom: LONG }, 'long text alone on a review is its Send back')
  const ordinary = plain({ options: [{ label: '批准', approve: true }, { label: '拒绝' }] })
  assert.equal(m.heldOf(ordinary, LONG), null, 'ordinary card is not held')
  assert.deepEqual(m.wireAnswerOf(ordinary, LONG), { id: ordinary.id, selected: [], custom: LONG }, 'ordinary long answer passes wireAnswerOf')
})
