/**
 * An approval needs an explicit click (card-answer defect 1), the deck half, from the requirements alone.
 * Requirements:
 *  R1.1 without an explicit click on the approving option no text ever yields an answer selecting it. A card whose only
 *       option approves holds text alone back (held 'choice', its label) and posts nothing; with one rejecting option beside
 *       it, text alone is that rejection with the text, also when the approving option carries needsNote.
 *  R1.2 the approving option clicked, then a note written → {selected: [its label], custom}, with or without needsNote on it;
 *       needsNote still holds a bare click ('note'). Its click puts the selection mark (U+2060) into the draft whether or not
 *       it carries needsNote, and a send without the mark is never an approval. A rejecting option inserts no mark.
 *  R1.3 the wire answer of a clicked approving option carries clicked: true; no other answer has the field.
 * Two levels: the model's functions (support/asks-model.mjs) and the live deck page (support/deck-live.mjs).
 * Techniques: DT CLICKUI-DT-01 (approval shape × typed text, no click), ST CLICKUI-ST-01 (click → type → mark deleted →
 * undone), DT CLICKUI-DT-02 (every other answer: no clicked), DT / ST CLICKDECK-* (the same through DSH's composer).
 */
import assert from 'node:assert/strict'
import { after } from 'node:test'
import { caseTest } from 'fishball-test-helpers/cases'
import { asksModel } from './support/asks-model.mjs'
import { deckLive } from './support/deck-live.mjs'
import { REVIEW, WORDS, deckFrame, answerBody, entryKey, free, multi, qCard, reviewCard, single } from './support/deck-cards.mjs'
import { SEND_WAYS, assertNoPost, assertPosts, confirmBy, deckCase, openedWith, pick, pickedLabels, show, switchTo, until } from './support/deck-steps.mjs'

/** Test data. */
const MARK = WORDS.mark
const LABEL = Object.freeze({ approve: '批准', decline: '拒绝' })
const REFUSAL = 'No, do not'
const REQUEST = Object.freeze({ sessionId: 'fbtest-s1', requestId: 'apr_' + '8'.repeat(32) })
const APPROVAL = 'approval'
/** The approval shapes as core serves them: [row, needsNote on the approving option, a rejecting option beside it]. */
const SHAPES = Object.freeze([
  ['approve alone', false, false], ['approve + needsNote alone', true, false],
  ['approve beside a rejection', false, true], ['approve + needsNote beside a rejection', true, true],
].map(([row, needsNote, rejectable]) => Object.freeze({ row, needsNote, rejectable })))
const approvalQ = ({ needsNote, rejectable }) => single('q', 'FBTEST-CLICKUI wipe the disk?', [
  { label: LABEL.approve, approve: true, ...(needsNote ? { needsNote: true } : {}) }, ...(rejectable ? [{ label: LABEL.decline, needsNote: true }] : []),
], { choiceRequired: true, request: REQUEST })
const modelCase = (id, row, title, fn) => caseTest(id, row, title, () => fn(asksModel()))
const approved = (custom) => ({ id: 'q', selected: [LABEL.approve], ...(custom === undefined ? {} : { custom }), clicked: true })
const rejected = (custom) => ({ id: 'q', selected: [LABEL.decline], custom })
/** [held, wire answer] of `text` sent with the pick `chosen`; no wire answer when it is held back. */
function sentOf(m, question, text, chosen, kind = APPROVAL) {
  const held = m.heldOf(question, text, chosen, kind)
  return held === null ? [null, m.wireAnswerOf(question, text, chosen, kind)] : [held, null]
}
const HELD_CHOICE = Object.freeze({ reason: 'choice', labels: [LABEL.approve] })

// ============================================================================ R1.1 text alone (the model)
/** EP of typed text, the approving option's own label included. */
const TYPED = Object.freeze([REFUSAL, 'yes', LABEL.approve, ' ' + LABEL.approve + ' ', 'FBTEST line one\nFBTEST line two', 'x'])
for (const shape of SHAPES) {
  modelCase('CLICKUI-DT-01', shape.row, 'R1.1: ' + shape.row + ', nothing clicked, each of ' + show(TYPED) + ' typed → ' + (shape.rejectable ? '{selected: [' + LABEL.decline + '], custom: the text}' : 'held back {reason: choice, labels: [' + LABEL.approve + ']}') + '; the approving option is never shown picked nor in a wire answer', (m) => {
    const question = approvalQ(shape)
    for (const text of TYPED) {
      assert.deepEqual(sentOf(m, question, text), shape.rejectable ? [null, rejected(text.trim())] : [HELD_CHOICE, null], show(text))
      assert.equal(m.pickedOf(question, text, undefined, APPROVAL)[0], false, show(text) + ': not shown picked')
      assert.deepEqual(m.wireAnswerOf(question, text, undefined, APPROVAL).selected.includes(LABEL.approve), false, show(text) + ': the wire answer')
    }
  })
}

// ============================================================================ R1.2 / R1.3 the click (the model)
for (const shape of SHAPES) {
  modelCase('CLICKUI-ST-01', shape.row, 'R1.2/R1.3: ' + shape.row + ': the approving option clicked on an empty draft and over typed text → {text: null, picks: [0], mark: U+2060}, over a marked draft no second mark; the marked draft alone ' + (shape.needsNote ? 'is held for its note' : 'approves') + ', with text it approves with custom, both clicked: true; the mark deleted from it → no approval', (m) => {
    const question = approvalQ(shape)
    const chosen = m.pickChoice(question, '', 0, undefined, APPROVAL)
    assert.deepEqual(chosen, { text: null, picks: [0], mark: MARK }, 'the click')
    assert.deepEqual(m.pickChoice(question, REFUSAL, 0, undefined, APPROVAL), { text: null, picks: [0], mark: MARK }, 'the click over text')
    assert.deepEqual(m.pickChoice(question, MARK + REFUSAL, 0, chosen, APPROVAL), { text: null, picks: [0], mark: '' }, 'clicked again')
    assert.equal(m.pickedOf(question, MARK, chosen, APPROVAL)[0], true, 'shown picked')
    assert.deepEqual(sentOf(m, question, MARK, chosen), shape.needsNote ? [{ reason: 'note', label: LABEL.approve }, null] : [null, approved()], 'a bare click')
    assert.deepEqual(sentOf(m, question, MARK + ' \n ', chosen), shape.needsNote ? [{ reason: 'note', label: LABEL.approve }, null] : [null, approved()], 'white space is no note (BVA)')
    for (const text of [MARK + REFUSAL, REFUSAL + MARK]) assert.deepEqual(sentOf(m, question, text, chosen), [null, approved(REFUSAL)], 'the click and a note')
    // The mark deleted while the note stays: the pick no longer holds, whatever the deck still remembers of it.
    assert.deepEqual(sentOf(m, question, REFUSAL, chosen), shape.rejectable ? [null, rejected(REFUSAL)] : [HELD_CHOICE, null], 'the mark deleted')
    assert.equal(m.pickedOf(question, REFUSAL, chosen, APPROVAL)[0], false, 'deselected')
  })
}
for (const shape of SHAPES.filter(({ rejectable }) => rejectable)) {
  modelCase('CLICKUI-ST-01', shape.row + ', then the rejection', 'R1.2/R1.3: ' + shape.row + ': the rejecting option clicked puts no mark, and takes the one an approving click left out; with text it is {selected: [' + LABEL.decline + '], custom} without clicked, without text it is held for its note', (m) => {
    const question = approvalQ(shape)
    const chosen = m.pickChoice(question, '', 1, undefined, APPROVAL)
    assert.deepEqual(chosen, { text: null, picks: [1], mark: '' })
    assert.deepEqual(m.pickChoice(question, MARK, 1, undefined, APPROVAL), { text: null, picks: [1], mark: '', unmark: true })
    assert.deepEqual(sentOf(m, question, REFUSAL, chosen), [null, rejected(REFUSAL)])
    assert.equal(m.heldOf(question, '', chosen, APPROVAL) === null, false, 'no text: held back')
  })
}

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
  assert.deepEqual(m.skipAnswerOf(approvalQ(SHAPES[0])), { id: 'q', selected: [] })
})

// ============================================================================ the live deck
const live = deckLive()
after(() => live.stop())
const opened = openedWith(live)
const marks = (draft) => draft.split(MARK).length - 1
async function openApproval(t, shape) {
  const card = qCard([approvalQ(shape)])
  const next = qCard([free('q', 'FBTEST-CLICKUI next?')])
  const d = await opened(t, deckFrame([card, next]), { lang: 'zh' })
  /** The posted body of the clicked approval, `clicked` spelled out here (support/deck-cards.mjs answerBody's rule). */
  const body = (custom) => { const made = answerBody(card, card.questions[0], [LABEL.approve], custom); return { ...made, cards: [{ ...made.cards[0], answers: [approved(custom)] }] } }
  return { card, next, d, body }
}
const NOTED = SHAPES.filter(({ needsNote }) => needsNote)
for (const [way, send] of SEND_WAYS) {
  deckCase('CLICKDECK-DT-01', 'the one option approve + needsNote, text alone, ' + way, 'R1.1: a card whose only option is ' + LABEL.approve + ' (approve, needsNote); "' + REFUSAL + '" typed, nothing clicked, sent by ' + way + ' → nothing posted, the card and the draft stay, nothing shown picked, the "' + WORDS.choiceNeeded.zh([LABEL.approve]) + '" line', async (t) => {
    const { card, d } = await openApproval(t, SHAPES[1])
    await d.setDraft(REFUSAL)
    await until(d, (s) => s.draft === REFUSAL)
    await send(d)
    await assertNoPost(d, way)
    const s = await d.state()
    assert.deepEqual([s.deck?.front?.key, s.draft, pickedLabels(s), s.deck?.front?.choiceNeeded], [entryKey(card), REFUSAL, [], [WORDS.choiceNeeded.zh([LABEL.approve])]])
  })
}
deckCase('CLICKDECK-DT-01', 'approve + needsNote beside a rejection, text alone', 'R1.1: the approving option carries needsNote, a rejecting one beside it; text typed, nothing clicked, Enter → ONE POST {selected: [' + LABEL.decline + '], custom}, no clicked', async (t) => {
  const { card, d } = await openApproval(t, SHAPES[3])
  await d.setDraft(REFUSAL)
  await until(d, (s) => show(pickedLabels(s)) === show([LABEL.decline]))
  await confirmBy(d, () => d.enter())
  await assertPosts(d, [answerBody(card, card.questions[0], [LABEL.decline], REFUSAL)], 'text alone')
})
for (const shape of NOTED) {
  for (const [way, send] of SEND_WAYS) {
    deckCase('CLICKDECK-ST-01', shape.row + ', click then a note, ' + way, 'R1.2/R1.3: ' + shape.row + ': ' + LABEL.approve + ' clicked → one mark in the draft, selected; sent bare → nothing posted and the needs-text line; a note typed, sent by ' + way + ' → ONE POST {selected: [' + LABEL.approve + '], custom, clicked: true}, no mark in it', async (t) => {
      const { d, body } = await openApproval(t, shape)
      await pick(d, [LABEL.approve])
      const s = await until(d, (x) => marks(x.draft) === 1 && pickedLabels(x).length === 1)
      assert.deepEqual([s.draft, pickedLabels(s), s.deck.front.noteNeeded], [MARK, [LABEL.approve], [WORDS.noteNeeded.zh(LABEL.approve)]])
      await send(d)
      await assertNoPost(d, 'a bare click')
      await d.setDraft(MARK + REFUSAL)
      await until(d, (x) => x.draft.endsWith(REFUSAL))
      await confirmBy(d, () => send(d))
      await assertPosts(d, [body(REFUSAL)], way)
    })
  }
}
deckCase('CLICKDECK-ST-01', 'the one option approve, a bare click', 'R1.2/R1.3 (EP without needsNote): ' + LABEL.approve + ' clicked, Enter → ONE POST {selected: [' + LABEL.approve + '], clicked: true}', async (t) => {
  const { d, body } = await openApproval(t, SHAPES[0])
  await pick(d, [LABEL.approve])
  await until(d, (s) => pickedLabels(s).length === 1)
  await confirmBy(d, () => d.enter())
  await assertPosts(d, [body()], 'a bare click')
})
deckCase('CLICKDECK-ST-02', 'the mark deleted', 'R1.2: the one option approve + needsNote clicked and a note typed, then the mark deleted from the draft → nothing selected, Enter posts nothing, the choice line shows; clicked again → selected, Enter → ONE POST with clicked: true', async (t) => {
  const { d, body } = await openApproval(t, SHAPES[1])
  await pick(d, [LABEL.approve])
  await until(d, (s) => pickedLabels(s).length === 1)
  await d.setDraft(MARK + REFUSAL)
  await until(d, (s) => s.draft === MARK + REFUSAL)
  await d.setDraft(REFUSAL)
  const s = await until(d, (x) => x.draft === REFUSAL && pickedLabels(x).length === 0)
  assert.deepEqual([pickedLabels(s), s.deck.front.choiceNeeded], [[], [WORDS.choiceNeeded.zh([LABEL.approve])]])
  await d.enter()
  await assertNoPost(d, 'without the mark')
  await pick(d, [LABEL.approve])
  await until(d, (x) => marks(x.draft) === 1 && pickedLabels(x).length === 1)
  await confirmBy(d, () => d.enter())
  await assertPosts(d, [body(REFUSAL)], 'clicked again')
})
deckCase('CLICKDECK-ST-03', 'the click survives a card switch', 'R1.2: the one option approve + needsNote clicked and a note typed; another card brought to the front and this one back → still selected with its mark and note; Enter → ONE POST with clicked: true', async (t) => {
  const { card, next, d, body } = await openApproval(t, SHAPES[1])
  await pick(d, [LABEL.approve])
  await until(d, (s) => pickedLabels(s).length === 1)
  await d.setDraft(MARK + REFUSAL)
  await until(d, (s) => s.draft === MARK + REFUSAL)
  await switchTo(d, entryKey(next))
  await switchTo(d, entryKey(card))
  const s = await until(d, (x) => x.draft === MARK + REFUSAL && pickedLabels(x).length === 1)
  assert.deepEqual([s.draft, pickedLabels(s)], [MARK + REFUSAL, [LABEL.approve]])
  await confirmBy(d, () => d.enter())
  await assertPosts(d, [body(REFUSAL)], 'after the switch')
})
