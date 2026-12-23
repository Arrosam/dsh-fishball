/**
 * An approval needs an explicit click (card-answer defect 1), the deck half, from the requirements alone.
 * Requirements (the card is core's since 2026-12-23: Allow once above Reject, no other shape; its other rules are in
 * approval-card-choice.test.mjs):
 *  R1.1 without an explicit click on the approving option no text ever yields an answer selecting it: text alone is the
 *       rejection with that text.
 *  R1.2 the approving option clicked, then a note written → {selected: [its label], custom}. Its click puts the selection
 *       mark (U+2060) into the draft, and a send without the mark is never an approval. The rejecting option inserts no mark.
 *  R1.3 the wire answer of a clicked approving option carries clicked: true; no other answer has the field.
 * Two levels: the model's functions (support/asks-model.mjs) and the live deck page (support/deck-live.mjs).
 * Techniques: DT CLICKUI-DT-01 (typed text, no click), ST CLICKUI-ST-01 (click → type → mark deleted), DT CLICKUI-DT-02
 * (every other answer: no clicked), DT / ST CLICKDECK-* (the same through DSH's composer).
 */
import assert from 'node:assert/strict'
import { after } from 'node:test'
import { caseTest } from 'fishball-test-helpers/cases'
import { ASKED, allow, allowBody, approvalCard, marksIn, openApproval, rejectBody } from './support/approval-card.mjs'
import { asksModel } from './support/asks-model.mjs'
import { deckLive } from './support/deck-live.mjs'
import { REVIEW, WORDS, free, multi, reviewCard, single } from './support/deck-cards.mjs'
import { SEND_WAYS, assertPosts, confirmBy, deckCase, pickedLabels, show, until } from './support/deck-steps.mjs'

/** Test data. */
const MARK = WORDS.mark
const REFUSAL = 'No, do not'
const APPROVAL = 'approval'
const [question] = approvalCard().questions
const modelCase = (id, row, title, fn) => caseTest(id, row, title, () => fn(asksModel()))
const approved = (custom) => ({ id: ASKED.id, selected: [ASKED.allow], ...(custom === undefined ? {} : { custom }), clicked: true })
const rejected = (custom) => ({ id: ASKED.id, selected: [ASKED.reject], custom })
/** [held, wire answer] of `text` sent with the pick `chosen`; no wire answer when it is held back. */
function sentOf(m, question, text, chosen, kind = APPROVAL) {
  const held = m.heldOf(question, text, chosen, kind)
  return held === null ? [null, m.wireAnswerOf(question, text, chosen, kind)] : [held, null]
}

// ============================================================================ R1.1 text alone (the model)
/** EP of typed text, the approving option's own label included. */
const TYPED = Object.freeze([REFUSAL, 'yes', ASKED.allow, ' ' + ASKED.allow + ' ', 'FBTEST line one\nFBTEST line two', 'x'])
modelCase('CLICKUI-DT-01', 'text alone', 'R1.1: nothing clicked, each of ' + show(TYPED) + ' typed → {selected: [Reject], custom: the text}; Allow once is never shown picked nor in a wire answer', (m) => {
  for (const text of TYPED) {
    assert.deepEqual(sentOf(m, question, text), [null, rejected(text.trim())], show(text))
    assert.equal(m.pickedOf(question, text, undefined, APPROVAL)[0], false, show(text) + ': not shown picked')
  }
})

// ============================================================================ R1.2 / R1.3 the click (the model)
modelCase('CLICKUI-ST-01', 'the approving option', 'R1.2/R1.3: Allow once clicked on an empty draft and over typed text; the marked draft alone approves, with text it approves with custom, both clicked: true; the mark deleted from it → the text is the rejection', (m) => {
  for (const before of ['', REFUSAL]) {
    const chosen = m.pickChoice(question, before, 0, undefined, APPROVAL)
    assert.equal(m.pickedOf(question, MARK, chosen, APPROVAL)[0], true, 'shown picked')
    assert.deepEqual(sentOf(m, question, MARK, chosen), [null, approved()], 'a bare click')
    assert.deepEqual(sentOf(m, question, MARK + ' \n ', chosen), [null, approved()], 'white space is no note (BVA)')
    assert.deepEqual(sentOf(m, question, MARK + REFUSAL, chosen), [null, approved(REFUSAL)], 'the click and a note')
    // The mark deleted while the note stays: the pick no longer holds, whatever the deck still remembers of it.
    assert.deepEqual(sentOf(m, question, REFUSAL, chosen), [null, rejected(REFUSAL)], 'the mark deleted')
    assert.equal(m.pickedOf(question, REFUSAL, chosen, APPROVAL)[0], false, 'deselected')
  }
})
modelCase('CLICKUI-ST-01', 'the rejecting option', 'R1.2/R1.3: Reject clicked: with text it is {selected: [Reject], custom} without clicked, without text it is held for its note', (m) => {
  const chosen = m.pickChoice(question, '', 1, undefined, APPROVAL)
  assert.deepEqual(chosen.picks, [1])
  assert.deepEqual(sentOf(m, question, REFUSAL, chosen), [null, rejected(REFUSAL)])
  assert.equal(m.heldOf(question, '', chosen, APPROVAL) === null, false, 'no text: held back')
})

// ============================================================================ R1.3 no other answer carries clicked (DT)
const plainQ = single('q', 'FBTEST-CLICKUI which?', ['A', { label: 'B', needsNote: true }], { choiceRequired: true })
const multiQ = multi('q', 'FBTEST-CLICKUI which ones?', ['A', { label: 'B', needsNote: true }, { label: 'C', needsNote: true }])
const reviewQ = reviewCard('q', 'FBTEST-CLICKUI review').questions[0]
/** [row, question, kind, the option clicked or null, the text beside it, the whole wire answer]. */
const OTHERS = Object.freeze([
  ['a plain option', plainQ, 'ask', 0, '', { id: 'q', selected: ['A'] }],
  ['a plain needsNote option alone', plainQ, 'ask', 1, '', { id: 'q', selected: ['B'] }],
  ['plain text alone', plainQ, 'ask', null, REFUSAL, { id: 'q', selected: [], custom: REFUSAL }],
  ['a multi-choice needsNote pick alone', multiQ, 'ask', 1, '', { id: 'q', selected: ['B'] }],
  ['free text', free('q', 'FBTEST-CLICKUI notes?'), 'ask', null, REFUSAL, { id: 'q', selected: [], custom: REFUSAL }],
  ['a review\'s accept', reviewQ, 'review', 0, '', { id: 'q', selected: [REVIEW.option.final] }],
  ['a review\'s accept with text', reviewQ, 'review', 0, REFUSAL, { id: 'q', selected: [REVIEW.option.final], custom: REFUSAL }],
  ['a review\'s send back', reviewQ, 'review', 1, REFUSAL, { id: 'q', selected: [REVIEW.option.sendBack], custom: REFUSAL }],
])
for (const [row, question, kind, index, note, wire] of OTHERS) {
  modelCase('CLICKUI-DT-02', row, 'R1.3: ' + row + ' → exactly ' + show(wire) + ', no clicked field', (m) => {
    const chosen = index === null ? undefined : m.pickChoice(question, '', index, undefined, kind)
    assert.deepEqual(sentOf(m, question, (chosen?.text ?? chosen?.mark ?? '') + note, chosen, kind), [null, wire])
  })
}
modelCase('CLICKUI-DT-02', 'several multi-choice picks', 'R1.3 and the regression: two needsNote options of a plain multi_select question clicked, bare and with text → both labels, custom only with text, never held, no clicked', (m) => {
  const first = m.pickChoice(multiQ, '', 1, undefined, 'ask')
  const both = m.pickChoice(multiQ, first.text, 2, first, 'ask')
  assert.deepEqual(sentOf(m, multiQ, both.text, both, 'ask'), [null, { id: 'q', selected: ['B', 'C'] }])
  assert.deepEqual(sentOf(m, multiQ, both.text + ', ' + REFUSAL.replace(',', ''), both, 'ask'), [null, { id: 'q', selected: ['B', 'C'], custom: REFUSAL.replace(',', '') }])
})
modelCase('CLICKUI-DT-02', 'a skip', 'R1.3: the skip of an approval is {id, selected: []}, no clicked field', (m) => {
  assert.deepEqual(m.skipAnswerOf(question), { id: ASKED.id, selected: [] })
})

// ============================================================================ the live deck
const live = deckLive()
after(() => live.stop())
for (const [way, send] of SEND_WAYS) {
  deckCase('CLICKDECK-DT-01', 'text alone, ' + way, 'R1.1: text typed, nothing clicked, sent by ' + way + ' → ONE POST {selected: [Reject], custom}, no clicked', async (t) => {
    const { d, card } = await openApproval(live, t, approvalCard(), { lang: 'zh' })
    await d.setDraft(REFUSAL)
    await until(d, (s) => show(pickedLabels(s)) === show([ASKED.reject]))
    await confirmBy(d, () => send(d))
    await assertPosts(d, [rejectBody(card, REFUSAL)], way)
  })
  deckCase('CLICKDECK-ST-01', 'click, then a note, ' + way, 'R1.2/R1.3: Allow once clicked → one mark in the draft, selected; a note typed, sent by ' + way + ' → ONE POST {selected: [Allow once], custom, clicked: true}, no mark in it', async (t) => {
    const { d, card } = await openApproval(live, t, approvalCard(), { lang: 'zh' })
    assert.equal(marksIn((await allow(d)).draft), 1)
    await d.setDraft(MARK + REFUSAL)
    await confirmBy(d, () => send(d))
    await assertPosts(d, [allowBody(card, REFUSAL)], way)
  })
}
deckCase('CLICKDECK-ST-01', 'a bare click', 'R1.2/R1.3: Allow once clicked, Enter → ONE POST {selected: [Allow once], clicked: true}', async (t) => {
  const { d, card } = await openApproval(live, t, approvalCard(), { lang: 'zh' })
  await allow(d)
  await confirmBy(d, () => d.enter())
  await assertPosts(d, [allowBody(card)], 'a bare click')
})
deckCase('CLICKDECK-ST-02', 'the mark deleted', 'R1.2: Allow once clicked and a note typed, then the mark deleted from the draft → Allow once is not selected (the note alone is the rejection); clicked again → selected, Enter → ONE POST with clicked: true', async (t) => {
  const { d, card } = await openApproval(live, t, approvalCard(), { lang: 'zh' })
  await allow(d)
  await d.setDraft(MARK + REFUSAL)
  await d.setDraft(REFUSAL)
  const s = await until(d, (x) => !pickedLabels(x).includes(ASKED.allow))
  assert.deepEqual(pickedLabels(s), [ASKED.reject])
  await allow(d)
  await confirmBy(d, () => d.enter())
  await assertPosts(d, [allowBody(card, REFUSAL)], 'clicked again')
})
