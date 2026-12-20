/**
 * A plain question's option writes text (the owner's ruling, 2026-12-15, correcting the reading that put the selection
 * mark on every single-choice question), black box in the live deck page (./support/deck-live.mjs), from the ruling alone:
 * Q1 on a single-choice question that is neither an approval (no option with approve: true) nor a review (no
 *    fishball-taskboard:review source), a click writes the option's label into DSH's composer as visible, editable text;
 *    no U+2060 is ever inserted; a click on another option replaces the text with the new label.
 * Q2 the answer is read from the composer's text: text that still IS one label (trimmed) selects that option; the label
 *    edited is free text (custom), never a silent selection of the original option.
 * Q3 a stray U+2060 never selects anything on such a question.
 * Q4 the kind decides, not the flags: a plain question with choiceRequired and a needsNote option still writes the label,
 *    and text that selects no option is not held back (no choice line, never read as a rejection): it posts selected []
 *    plus that text, without U+2060. Only an approval or a review holds it (the owner's ruling).
 * Q5 (FIX-CARDERR; the owner's ruling, 2026-12-16) a plain question's needsNote option picked so the composer holds exactly
 *    its label is not held (heldOf null) and goes as {id, selected: [label]} with no custom; the same option on an
 *    approval or a review card is still held for a note.
 * Approval and review cards keep the mark: accept-only-mark.test.mjs and review-card-reply.test.mjs.
 * Techniques: ST (click → click → send; click → edit → send; click a needsNote option → send), EP (send way; the card
 * kind's flags), BVA (the mark alone, the mark beside text), DT ASKTEXT-DT-01 (card kind × the needsNote option picked
 * alone → held or sent, over the deck's pure model).
 */
import assert from 'node:assert/strict'
import { after } from 'node:test'
import { caseTest } from 'fishball-test-helpers/cases'
import { asksModel, asksResources } from './support/asks-model.mjs'
import { deckLive } from './support/deck-live.mjs'
import { REVIEW_SOURCE, WORDS, answerBody, deckFrame, free, multi, projectedCard, qCard, single } from './support/deck-cards.mjs'
import { QUIET_MS, SEND_WAYS, assertNoPost, assertPosts, bodiesOf, confirmBy, deckCase, openedWith, pick, pickedLabels, show, sleep, until } from './support/deck-steps.mjs'

const live = deckLive()
after(() => live.stop())
const opened = openedWith(live)

/** Test data. */
const MARK = WORDS.mark
const [OPT_A, OPT_B] = ['FBTEST A', 'FBTEST B']
const EDITED = OPT_A + ', but after lunch'
/** A plain single-choice question: no approve option, no review source, no flags. */
const plainCard = () => qCard([single('q', 'FBTEST-AT which?', [OPT_A, OPT_B])])
const nextCard = () => qCard([free('q', 'FBTEST-AT next?')])
/** Nothing the deck wrote or inserted into DSH's composer, nor anything it posted, holds the mark. */
async function assertNoMark(d, note) {
  const written = [...(await d.setDrafts()).map(show), ...(await d.inserts()).map((i) => i.text), show(await bodiesOf(d))]
  assert.equal(written.some((x) => x.includes(MARK) || x.includes('\\u2060')), false, note + ': the mark was written: ' + show(written))
}

for (const [way, send] of SEND_WAYS) {
  deckCase('ASKTEXT-ST-01', 'click writes the label, ' + way, 'Q1/Q2: a plain single-choice card, the draft blank; ' + OPT_A + ' clicked → the draft is "' + OPT_A + '" (visible, no mark), ' + OPT_A + ' checked, nothing posted; ' + OPT_B + ' clicked → the draft replaced by "' + OPT_B + '", ' + OPT_B + ' checked; sent by ' + way + ' → ONE POST {selected: [' + OPT_B + ']}; no U+2060 ever written', async (t) => {
    const card = plainCard()
    const d = await opened(t, deckFrame([card, nextCard()]))
    await pick(d, [OPT_A])
    let s = await until(d, (x) => x.draft === OPT_A)
    assert.deepEqual([s.draft, pickedLabels(s)], [OPT_A, [OPT_A]], 'the label written')
    await assertNoPost(d, 'the click')
    await pick(d, [OPT_B])
    s = await until(d, (x) => x.draft === OPT_B)
    assert.deepEqual([s.draft, pickedLabels(s), s.tooltips], [OPT_B, [OPT_B], []], 'replaced by the other label, no confirmation')
    await confirmBy(d, () => send(d))
    await assertPosts(d, [answerBody(card, card.questions[0], [OPT_B])], way)
    await assertNoMark(d, way)
  })
  deckCase('ASKTEXT-ST-02', 'the label edited, ' + way, 'Q2 (the regression): a plain single-choice card; ' + OPT_A + ' clicked (the draft "' + OPT_A + '"), then edited to "' + EDITED + '" → nothing checked; sent by ' + way + ' → ONE POST {selected: [], custom: the edited text}, never ' + OPT_A + '; no U+2060 ever written', async (t) => {
    const card = plainCard()
    const d = await opened(t, deckFrame([card, nextCard()]))
    await pick(d, [OPT_A])
    await until(d, (x) => x.draft === OPT_A)
    await d.setDraft(EDITED)
    const s = await until(d, (x) => x.draft === EDITED && pickedLabels(x).length === 0)
    assert.deepEqual([s.draft, pickedLabels(s)], [EDITED, []], 'the edited label selects nothing')
    await confirmBy(d, () => send(d))
    await assertPosts(d, [answerBody(card, card.questions[0], [], EDITED)], way)
    await assertNoMark(d, way)
  })
}

/** BVA of a stray mark: [row, the draft, the checked options, the posted custom text (undefined: nothing posted)]. */
const STRAY = Object.freeze([
  ['the mark alone', MARK, [], undefined],
  ['the mark beside text', MARK + 'FBTEST note', [], 'FBTEST note'],
])
for (const [row, draft, checked, custom] of STRAY) {
  deckCase('ASKTEXT-BVA-01', row, 'Q3: a plain single-choice card, nothing clicked, the draft ' + show(draft) + ' → nothing checked; Enter → ' + (custom === undefined ? 'nothing posted (blank)' : 'ONE POST {selected: [], custom: ' + show(custom) + '}'), async (t) => {
    const card = plainCard()
    const d = await opened(t, deckFrame([card, nextCard()]))
    await d.setDraft(draft)
    await sleep(QUIET_MS)
    assert.deepEqual(pickedLabels(await d.state()), checked, 'a stray mark selects nothing')
    if (custom === undefined) {
      await d.enter()
      await assertNoPost(d, row)
      return
    }
    await confirmBy(d, () => d.enter())
    await assertPosts(d, [answerBody(card, card.questions[0], [], custom)], row)
  })
}

deckCase('ASKTEXT-EP-01', 'review-like flags on a plain question', 'Q4: a plain single-choice card with choiceRequired and options FBTEST Go and FBTEST Hold (needsNote), no approve option, no review source; FBTEST Hold clicked → the draft "FBTEST Hold" (no mark); the draft replaced by typed text → nothing checked, no choice line (not held, no rejection read from the text); Enter → ONE POST {selected: [], custom: the typed text}; no U+2060 ever written', async (t) => {
  const [GO, HOLD] = ['FBTEST Go', 'FBTEST Hold']
  const TYPED = 'FBTEST why'
  const card = qCard([single('q', 'FBTEST-AT ship?', [GO, { label: HOLD, needsNote: true }], { choiceRequired: true })])
  const d = await opened(t, deckFrame([card, nextCard()]))
  await pick(d, [HOLD])
  let s = await until(d, (x) => x.draft === HOLD)
  assert.deepEqual([s.draft, pickedLabels(s)], [HOLD, [HOLD]], 'the label written, no mark')
  await d.setDraft(TYPED)
  await until(d, (x) => x.draft === TYPED && pickedLabels(x).length === 0)
  await sleep(QUIET_MS)
  s = await d.state()
  assert.deepEqual([pickedLabels(s), s.deck.front.choiceNeeded ?? []], [[], []], 'nothing checked, no choice line')
  await confirmBy(d, () => d.enter())
  await assertPosts(d, [answerBody(card, card.questions[0], [], TYPED)], 'text without a choice')
  await assertNoMark(d, 'flags')
})

/**
 * EP of the card kind under the same input (Q4), the kinds the plain single-choice case above leaves open: a question
 * with choiceRequired, no option needing a note (so no text reads as a rejection), the draft replaced by typed text, no
 * option picked. [row, the card, the expected tag, held]. Only an approval (an approve option) or a review (the Task
 * Board's review source) holds the text back.
 */
const KIND = Object.freeze({ go: 'FBTEST Go', hold: 'FBTEST Hold', typed: 'FBTEST why', flags: Object.freeze({ choiceRequired: true }) })
const KINDS = Object.freeze([
  ['a plain multi-choice question', () => qCard([multi('q', 'FBTEST-AT ship which?', [KIND.go, KIND.hold], KIND.flags)]), WORDS.tag.question, false],
  ['an approval card', () => qCard([single('q', 'FBTEST-AT ship?', [{ label: KIND.go, approve: true }, KIND.hold], KIND.flags)]), WORDS.tag.approval, true],
  ['a review card', () => projectedCard([single('q', 'FBTEST-AT ship?', [KIND.go, KIND.hold], KIND.flags)], REVIEW_SOURCE), WORDS.tag.review, true],
])
for (const [row, make, tag, held] of KINDS) {
  deckCase('ASKTEXT-EP-01', row, 'Q4: ' + row + ' with choiceRequired (options ' + KIND.go + ', ' + KIND.hold + '), nothing clicked, the draft "' + KIND.typed + '" → nothing checked; ' + (held ? 'the choice line "Choose ' + KIND.go + ' or ' + KIND.hold + '", Enter posts nothing' : 'no choice line, Enter → ONE POST {selected: [], custom: "' + KIND.typed + '"}'), async (t) => {
    const card = make()
    const d = await opened(t, deckFrame([card, nextCard()]))
    await d.setDraft(KIND.typed)
    await until(d, (x) => x.draft === KIND.typed && (x.deck.front.choiceNeeded ?? []).length === (held ? 1 : 0))
    await sleep(QUIET_MS)
    const s = await d.state()
    assert.equal(s.deck.front.tag, tag, 'precondition: the card kind')
    assert.deepEqual([pickedLabels(s), s.deck.front.choiceNeeded ?? []], [[], held ? [WORDS.choiceNeeded.en([KIND.go, KIND.hold])] : []], row + ': nothing checked; the choice line ' + (held ? 'holds the text back' : 'never shows'))
    if (held) {
      await d.enter()
      await assertNoPost(d, row + ': text without a choice')
      return
    }
    await confirmBy(d, () => d.enter())
    await assertPosts(d, [answerBody(card, card.questions[0], [], KIND.typed)], row)
  })
}

// ============================================================================ FIX-CARDERR (Q5)
// The deck already sent a plain card's needsNote option alone (core refused it until FIX-CARDERR); these rows pin the
// deck's side of the owner's ruling (2026-12-16) so the two stay in step.
const NOTE_PICK = Object.freeze({ go: 'FBTEST-AT Go', hold: 'FBTEST-AT Hold, I will say why', request: Object.freeze({ sessionId: 'fbtest-at-s1', requestId: 'apr_' + '6'.repeat(32) }) })
/** A plain single-choice question whose second option needs a note (with the given flags). */
const notePlain = (flags = {}) => single('q', 'FBTEST-AT which way?', [NOTE_PICK.go, { label: NOTE_PICK.hold, needsNote: true }], flags)
/** [row, question, card kind, held]: the same needsNote option on each card kind. */
const NOTE_KINDS = Object.freeze([
  ['plain question', () => notePlain(), 'ask', false],
  ['plain question with choiceRequired', () => notePlain({ choiceRequired: true }), 'ask', false],
  ['approval', () => single('q', 'FBTEST-AT deploy?', [{ label: NOTE_PICK.go, approve: true }, { label: NOTE_PICK.hold, needsNote: true }], { choiceRequired: true, request: NOTE_PICK.request }), 'approval', true],
  ['review', () => notePlain({ choiceRequired: true }), 'review', true],
])
for (const [row, make, kind, held] of NOTE_KINDS) {
  caseTest('ASKTEXT-DT-01', row, 'Q5: on a ' + row + ' card (kind ' + kind + ') the needsNote option ' + NOTE_PICK.hold + ' picked (pickChoice) with nothing typed → ' + (held ? 'heldOf {reason: note, label: ' + NOTE_PICK.hold + '} (still held for a note)' : 'the composer holds exactly its label; heldOf null; wireAnswerOf {id, selected: [' + NOTE_PICK.hold + ']} with no custom (also read from the label text alone)'), () => {
    const m = asksModel()
    const { kinds, held: HELD } = asksResources().ASKS_UI
    assert.equal(kinds[kind], kind, 'precondition: the card kind')
    const q = make()
    const chosen = m.pickChoice(q, '', 1, undefined, kind)
    // An approval's or review's pick writes no label (text null), only its mark, if any (a rejecting option inserts none).
    const draft = chosen.text ?? chosen.mark
    if (held) {
      assert.equal(chosen.text, null, 'an approval or review pick writes no label')
      assert.deepEqual(chosen.picks, [1], 'the needsNote option is selected')
      assert.deepEqual(m.heldOf(q, draft, chosen, kind), { reason: HELD.note, label: NOTE_PICK.hold })
      return
    }
    assert.equal(draft, NOTE_PICK.hold, 'the composer holds exactly the label')
    for (const [how, pick] of [['picked', chosen], ['typed as the label', undefined]]) {
      assert.equal(m.heldOf(q, draft, pick, kind), null, how + ': not held')
      assert.deepEqual(m.wireAnswerOf(q, draft, pick, kind), { id: q.id, selected: [NOTE_PICK.hold] }, how + ': the bare pick, no custom')
    }
  })
}
for (const [way, send] of SEND_WAYS) {
  deckCase('ASKTEXT-ST-03', 'needsNote option alone, ' + way, 'Q5 (FIX-CARDERR): a plain single-choice card whose option ' + NOTE_PICK.hold + ' needs a note; clicked → the draft is exactly "' + NOTE_PICK.hold + '", no choice or note line; sent by ' + way + ' → ONE POST {selected: [' + NOTE_PICK.hold + ']} with no custom; no U+2060 ever written', async (t) => {
    const card = qCard([notePlain()])
    const d = await opened(t, deckFrame([card, nextCard()]))
    await pick(d, [NOTE_PICK.hold])
    await until(d, (x) => x.draft === NOTE_PICK.hold && show(pickedLabels(x)) === show([NOTE_PICK.hold]))
    await sleep(QUIET_MS)
    const s = await d.state()
    assert.deepEqual([s.draft, pickedLabels(s), s.deck.front.choiceNeeded ?? [], s.deck.front.noteNeeded ?? []], [NOTE_PICK.hold, [NOTE_PICK.hold], [], []], 'the label written, not held')
    await confirmBy(d, () => send(d))
    await assertPosts(d, [answerBody(card, card.questions[0], [NOTE_PICK.hold])], way)
    await assertNoMark(d, way)
  })
}
