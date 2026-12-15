/**
 * Approval cards in the deck under the owner's review-card-reply v2 (2026-12-15), black box in the live deck page
 * (./support/deck-live.mjs), from the requirements alone:
 * V1 a click on an option only SELECTS it: no request, and DSH's composer text stays as typed (an invisible mark,
 *    U+2060, carries the selection); one send (Enter or DSH's Send button) posts ONE answer: the option plus the text.
 * V2 an approval question requires a choice (choiceRequired) and, as core reads it, its rejecting option needs text
 *    (needsNote; the owner's second ruling, 2026-12-15): text with no option is that rejection, never a held-back draft
 *    and never an approval (the "Choose 批准 or 拒绝" line stays for a question whose rejection is not one option).
 *    Typing an option's label is text, never a pick.
 * V3 the approval-only "typed text does not approve" line is gone: no card shows it in any state (no per-kind code).
 * V4 the mark never reaches the posted answer.
 * Techniques: DT (draft × selection → held line), EP (card kinds), ST (type → pick → switch → send), DT (send way ×
 * answer → the POST).
 */
import assert from 'node:assert/strict'
import { after } from 'node:test'
import { deckLive } from './support/deck-live.mjs'
import { WORDS, answerBody, deckFrame, entryKey, free, projectedCard, qCard, reviewCard, single } from './support/deck-cards.mjs'
import { SEND_WAYS, assertNoPost, assertPosts, confirmBy, deckCase, dshSaw, openedWith, pick, pickedLabels, show, sleep, QUIET_MS, until } from './support/deck-steps.mjs'

const live = deckLive()
after(() => live.stop())
const opened = openedWith(live)

/** Test data: an approval question's options (the approving one first) and a plain question's. */
const LABEL = Object.freeze({ approve: '批准', decline: '拒绝', plain: Object.freeze(['North', 'South']), review: Object.freeze(['接受', '退回']) })
// As core serves an approval question (question-shape.js approvalRead): its rejecting option needs text.
const APPROVAL_OPTIONS = Object.freeze([{ label: LABEL.approve, approve: true }, { label: LABEL.decline, needsNote: true }])
const approvalQ = (text = 'FBTEST-AP deploy to prod?') => single('q', text, APPROVAL_OPTIONS, { choiceRequired: true })
const approvalCard = (text) => qCard([approvalQ(text)])
const NOTE = 'FBTEST only this once'
/** DSH's draft as the owner reads it (without the invisible mark), and how many marks it holds. */
const visible = (draft) => draft.split(WORDS.mark).join('')
const marks = (draft) => draft.split(WORDS.mark).length - 1
const choiceLine = (s) => s.deck?.front?.choiceNeeded ?? []
/** Assert the held line for a missing choice shows (in 'lang', naming 'labels') iff 'shown'; the removed line never. */
function assertChoiceLine(s, shown, lang, labels, note) {
  assert.deepEqual(choiceLine(s), shown ? [WORDS.choiceNeeded[lang](labels)] : [], note + ': the choice line')
  assert.deepEqual(s.deck.front.notApproving, [], note + ': the removed approval-only line (V3)')
}

// ============================================================================ V2/V3 the held line
/** [row, typed text, option clicked or null, line shown]. */
const DRAFTS = Object.freeze([
  ['empty, nothing picked', '', null, false],
  ['spaces only, nothing picked', '   ', null, false],
  // The owner's second ruling (2026-12-15): text without the mark is the rejection, so no choice line any more.
  ['free text, nothing picked', 'FBTEST later, after the backup', null, false],
  ['two lines, nothing picked', 'FBTEST line one\nFBTEST line two', null, false],
  ['the approving label typed (text, not a pick)', LABEL.approve, null, false],
  ['the approving option picked, no text', '', LABEL.approve, false],
  ['the other option picked, with text', NOTE, LABEL.decline, false],
])
for (const [row, text, option, shown] of DRAFTS) {
  deckCase('DECK-APPROVE-DT-01', row, 'V2/V3: an approval card expanded, DSH\'s draft ' + show(text) + (option ? ', ' + option + ' clicked' : '') + ' → the "Choose 批准 or 拒绝" line ' + (shown ? 'shows' : 'is absent') + '; the old not-approving line never', async (t) => {
    const d = await opened(t, deckFrame([approvalCard()]))
    await d.setDraft(text)
    if (option) await pick(d, [option])
    const s = await until(d, (x) => choiceLine(x).length === (shown ? 1 : 0) && (!option || pickedLabels(x).includes(option)))
    assert.equal(s.deck.front.tag, WORDS.tag.approval, 'precondition: an Approval card')
    assertChoiceLine(s, shown, 'en', [LABEL.approve, LABEL.decline], row)
  })
}

/**
 * EP of the card kind, each with free text and no option: no kind shows the line here (an approval's or a review's
 * choiceRequired question whose rejection is one needsNote option takes the text as that rejection; a question card is
 * never held for a choice, the owner's ruling: see the plain choiceRequired case below).
 */
const KINDS = Object.freeze([
  ['an own approval card', () => approvalCard(), null],
  ['a projected approval card', () => projectedCard([approvalQ('FBTEST-AP projected?')], 'fishball-taskboard:feedback'), null],
  ['a review card (choiceRequired)', () => reviewCard('fbtest-ap-review', 'FBTEST-AP review'), null],
  ['a question card with options', () => qCard([single('q', 'FBTEST-AP which?', LABEL.plain)]), null],
  ['a free-text question card', () => qCard([free('q', 'FBTEST-AP notes?')]), null],
])
for (const [row, make, labels] of KINDS) {
  deckCase('DECK-APPROVE-EP-01', row, 'V2/V3: ' + row + ' expanded with free text and no option → ' + (labels ? 'the line "Choose ' + labels.join(' or ') + '"' : 'no held line') + '; the old not-approving line never', async (t) => {
    const d = await opened(t, deckFrame([make()]))
    await d.setDraft('FBTEST free words')
    const s = await until(d, (x) => choiceLine(x).length === (labels ? 1 : 0))
    await sleep(QUIET_MS)
    assertChoiceLine(await d.state(), Boolean(labels), 'en', labels ?? [], row)
    assert.ok(s)
  })
}
/** The owner's ruling: a question card with choiceRequired is not held; free text with no option posts as itself. */
deckCase('DECK-APPROVE-EP-01', 'a choiceRequired card without a rejecting option', 'V2/V3: a plain question card with choiceRequired (no approve option, no review source) expanded with free text and no option → no choice line, the old not-approving line never; Enter → ONE POST {selected: [], custom: the text}, no mark', async (t) => {
  const TYPED = 'FBTEST free words'
  const card = qCard([single('q', 'FBTEST-AP pick one?', LABEL.plain, { choiceRequired: true })])
  const d = await opened(t, deckFrame([card, qCard([free('q', 'FBTEST-AP next?')])]))
  await d.setDraft(TYPED)
  await until(d, (x) => visible(x.draft ?? '') === TYPED && pickedLabels(x).length === 0)
  await sleep(QUIET_MS)
  assertChoiceLine(await d.state(), false, 'en', [], 'a plain choiceRequired card')
  await confirmBy(d, () => d.enter())
  // The exact body: custom is the typed text alone, so no mark rides along.
  await assertPosts(d, [answerBody(card, card.questions[0], [], TYPED)], 'text with no option')
})

// ============================================================================ V1/V4 select, then send
for (const lang of ['en', 'zh']) {
  deckCase('DECK-APPROVE-ST-01', 'select then send ' + lang, 'V1/V2/V4 (' + lang + '): an approval card: text typed → no choice line, 拒绝 shows selected (the rejection); 批准 clicked → selected, nothing posted, the visible text unchanged (one mark); 拒绝 clicked → selected instead, the mark taken out (the owner\'s second ruling), nothing posted; Enter → ONE POST {selected: [拒绝], custom: the text} without the mark', async (t) => {
    const card = approvalCard()
    const other = qCard([free('q', 'FBTEST-AP other?')])
    const d = await opened(t, deckFrame([card, other]), { lang })
    await d.setDraft(NOTE)
    let s = await until(d, (x) => pickedLabels(x).length === 1)
    assertChoiceLine(s, false, lang, [], 'typed')
    assert.deepEqual(pickedLabels(s), [LABEL.decline], 'text alone reads as the rejection')
    for (const [option, mark] of [[LABEL.approve, 1], [LABEL.decline, 0]]) {
      await pick(d, [option])
      s = await until(d, (x) => show(pickedLabels(x)) === show([option]) && marks(x.draft) === mark)
      assert.deepEqual(pickedLabels(s), [option], option + ' selected')
      assertChoiceLine(s, false, lang, [], option + ' selected')
      assert.equal(visible(s.draft), NOTE, option + ': the text stays as typed')
      assert.equal(marks(s.draft), mark, option + ': ' + mark + ' mark(s): ' + show(s.draft))
      await assertNoPost(d, option + ' clicked')
    }
    s = await confirmBy(d, () => d.enter())
    assert.equal(s.deck.front.key, entryKey(other), 'the approval card left')
    await assertPosts(d, [answerBody(card, card.questions[0], [LABEL.decline], NOTE)], 'one answer, option plus text')
  })
}

// ============================================================================ R2 an approval card answered from DSH's composer
/** [row, option clicked or null, typed text, the posted answer's selected / custom, or null: held back]. */
const APPROVAL_SENDS = Object.freeze([
  ['the approving option alone', LABEL.approve, '', [LABEL.approve], undefined],
  ['the other option with text', LABEL.decline, NOTE, [LABEL.decline], NOTE],
  ['the approving option with text', LABEL.approve, NOTE, [LABEL.approve], NOTE],
  // The owner's second ruling (2026-12-15): text alone is the rejection, posted with its text.
  ['text alone (the rejection)', null, 'FBTEST not yet', [LABEL.decline], 'FBTEST not yet'],
  ['the other option alone (held back: it needs text)', LABEL.decline, '', null],
])
for (const [row, option, text, selected, custom] of APPROVAL_SENDS) {
  for (const [way, send] of SEND_WAYS) {
    // An empty draft gives DSH's own Send button nothing to send (DSH disables it; the stand-in leaves it enabled and
    // records the click as DSH's): that row is Enter's only.
    if (selected === null && text === '' && send !== SEND_WAYS[0][1]) continue
    deckCase('DECK-APPROVE-DT-02', row + ', ' + way, 'V1/V2: an approval card expanded, ' + (option ? option + ' clicked, ' : 'no option, ') + 'DSH\'s draft ' + show(text) + ', sent by ' + way + ' → ' + (selected ? 'one POST {selected: ' + show(selected) + (custom === undefined ? '' : ', custom') + '}, the card leaves' : 'nothing posted, the card stays with the needs-text line') + '; DSH\'s own handler never ran, submit() never called, DSH\'s composer stays editable', async (t) => {
      const card = approvalCard()
      const other = qCard([free('q', 'FBTEST-NS other?')])
      const d = await opened(t, deckFrame([card, other]))
      await d.setDraft(text)
      if (option) {
        await pick(d, [option])
        await until(d, (x) => pickedLabels(x).includes(option))
      }
      let s
      if (selected) {
        s = await confirmBy(d, () => send(d))
        assert.equal(s.deck.front.key, entryKey(other), 'the approval card left')
        await assertPosts(d, [answerBody(card, card.questions[0], selected, custom)], row)
      } else {
        await send(d)
        await assertNoPost(d, row)
        s = await d.state()
        assert.equal(s.deck.front.key, entryKey(card), 'the approval card stays')
        assert.equal(s.draft, text, 'the text is kept')
        assertChoiceLine(s, false, 'en', [], row)
        assert.deepEqual(s.deck.front.noteNeeded, [WORDS.noteNeeded.en(LABEL.decline)], row + ': the needs-text line')
      }
      assert.equal(await dshSaw(d, 'key') + await dshSaw(d, 'click'), 0, 'DSH\'s own handler ran')
      assert.equal(await d.submits(), 0, 'submit() called')
      assert.deepEqual(s.dshComposer, { editable: true, sendDisabled: false, inert: false })
    })
  }
}