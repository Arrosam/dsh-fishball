/**
 * Approval cards in the deck (the owner's report, 2026-12-11; P2 kept by the native composer requirements R5), black
 * box in the live deck page (./support/deck-live.mjs), from the requirements alone.
 * P2/R5: on an APPROVAL card (a question with an option marked approve: true; tag Approval) the front shows the line
 *   [data-fishball-deck-not-approving] ("Typed text does not approve. To approve, pick the approving option." /
 *   "输入的文字不会批准该请求。要批准，请选择批准选项。") exactly while DSH's composer draft holds FREE text: non-blank
 *   and picking no option (the trimmed text is no option's label). Absent when blank, when the text is any option's
 *   label (the approving one or another), on Question and Review cards; it follows the draft as it changes (typed in
 *   DSH's composer or written by an option click).
 * R2 for approval cards: a send from DSH's composer while the approval card is expanded is captured as its answer
 *   (the approving label → selected [it]; free text → custom, nothing selected); DSH's own handler never sees it,
 *   submit() is never called and DSH's composer stays editable.
 * Techniques: DT (draft text → line; card kind × send way → the posted answer), EP (card kinds), ST (the line across
 * DSH edits, picks and switches).
 */
import assert from 'node:assert/strict'
import { after } from 'node:test'
import { deckLive } from './support/deck-live.mjs'
import { HOOK, WORDS, answerBody, deckFrame, entryKey, free, projectedCard, qCard, reviewCard, single } from './support/deck-cards.mjs'
import { SEND_WAYS, assertPosts, confirmBy, deckCase, dshSaw, openedWith, pick, show, stepNext, until } from './support/deck-steps.mjs'

const live = deckLive()
after(() => live.stop())
const opened = openedWith(live)

/** Test data: an approval question's options (the approving one first) and a plain question's. */
const LABEL = Object.freeze({ approve: '批准', decline: '拒绝', plain: Object.freeze(['North', 'South']) })
const APPROVAL_OPTIONS = Object.freeze([{ label: LABEL.approve, approve: true }, LABEL.decline])
const approvalCard = (text = 'FBTEST-AP deploy to prod?') => qCard([single('q', text, APPROVAL_OPTIONS)])
/** The front's not-approving line now (its texts). */
const lineOf = (s) => s.deck?.front?.notApproving ?? []
/** Assert the front shows the not-approving line (in 'lang') iff 'shown'. */
function assertLine(s, shown, lang, note) {
  const lines = lineOf(s)
  assert.equal(lines.length, shown ? 1 : 0, note + ': the not-approving line ' + (shown ? 'shows' : 'is absent') + ': ' + show(lines))
  if (shown) assert.ok(lines[0].includes(WORDS.notApproving[lang]), note + ': its words: ' + lines[0])
}
/** Set DSH's draft and wait for the line to settle to 'shown'. */
async function draftLine(d, text, shown) {
  await d.setDraft(text)
  return until(d, (x) => lineOf(x).length === (shown ? 1 : 0))
}

// ============================================================================ P2 the not-approving line
/** DT: DSH's draft on the approval card → the line (shown only for free text). */
const DRAFT_TEXTS = Object.freeze([
  ['empty', '', false],
  ['spaces only', '   ', false],
  ['the approving label', LABEL.approve, false],
  ['the approving label padded', '  ' + LABEL.approve + ' ', false],
  ['the other option\'s label', LABEL.decline, false],
  ['the approving label plus words', LABEL.approve + ' please', true],
  ['free text', 'FBTEST later, after the backup', true],
  ['two lines', 'FBTEST line one\nFBTEST line two', true],
  ['both labels', LABEL.approve + ', ' + LABEL.decline, true],
])
for (const [row, text, shown] of DRAFT_TEXTS) {
  deckCase('DECK-APPROVE-DT-01', row, 'P2/R5: an approval card expanded, DSH\'s draft holds ' + row + ' (' + show(text) + ') → the not-approving line ' + (shown ? 'shows' : 'is absent'), async (t) => {
    const d = await opened(t, deckFrame([approvalCard()]))
    const s = await draftLine(d, text, shown)
    assert.equal(s.deck.front.tag, WORDS.tag.approval, 'precondition: an Approval card')
    assertLine(s, shown, 'en', row)
  })
}

/** EP of the card kind, each with free text in DSH's draft. */
const KINDS = Object.freeze([
  ['an own approval card', () => approvalCard(), true],
  ['a projected approval card', () => projectedCard([single('q', 'FBTEST-AP projected?', APPROVAL_OPTIONS)], 'fishball-taskboard:feedback'), true],
  ['a question card with options', () => qCard([single('q', 'FBTEST-AP which?', LABEL.plain)]), false],
  ['a free-text question card', () => qCard([free('q', 'FBTEST-AP notes?')]), false],
  ['a review card', () => reviewCard('fbtest-ap-review', 'FBTEST-AP review'), false],
])
for (const [row, make, shown] of KINDS) {
  deckCase('DECK-APPROVE-EP-01', row, 'P2/R5: ' + row + ' expanded with free text in DSH\'s draft → the not-approving line ' + (shown ? 'shows' : 'is absent (not an approval card)'), async (t) => {
    const d = await opened(t, deckFrame([make()]))
    assertLine(await draftLine(d, 'FBTEST free words', shown), shown, 'en', row)
  })
}

for (const lang of ['en', 'zh']) {
  deckCase('DECK-APPROVE-ST-01', 'the line follows the draft ' + lang, 'P2/R5 (' + lang + '): an approval card then a question card: free text in DSH\'s draft → the line; the approving label → gone; words added → back; the approving option clicked twice (the tooltip, then overwritten) → gone; the other option clicked → still absent; the question card\'s back tab clicked → none there (free text typed there); the approval card\'s back tab clicked → its own draft back (rework R3, 2026-12-12: the other label, no line); free text typed again → back', async (t) => {
    const card = approvalCard()
    const other = qCard([single('q', 'FBTEST-AP other?', LABEL.plain)])
    const d = await opened(t, deckFrame([card, other]), { lang })
    for (const [step, act, shown] of [
      ['free text', () => d.setDraft('FBTEST not now'), true],
      ['the approving label', () => d.setDraft(LABEL.approve), false],
      ['words added', () => d.setDraft(LABEL.approve + ' FBTEST but later'), true],
      ['the approving option clicked twice', () => pick(d, [LABEL.approve, LABEL.approve]), false],
      ['the other option clicked', () => pick(d, [LABEL.decline]), false],
    ]) {
      await act()
      const s = await until(d, (x) => lineOf(x).length === (shown ? 1 : 0))
      assertLine(s, shown, lang, 'after ' + step + ' (draft ' + show(s.draft) + ')')
    }
    let s = await stepNext(d)
    assert.equal(s.deck.front.key, entryKey(other))
    assertLine(await draftLine(d, 'FBTEST free again', false), false, lang, 'a question card')
    s = await stepNext(d)
    assert.equal(s.deck.front.key, entryKey(card))
    s = await until(d, (x) => x.draft === LABEL.decline)
    assert.equal(s.draft, LABEL.decline, 'back on the approval card: its own draft restored (R3)')
    assertLine(s, false, lang, 'back on the approval card with its own draft (an option label)')
    assertLine(await draftLine(d, 'FBTEST free again', true), true, lang, 'free text on the approval card again')
  })
}

// ============================================================================ R2 an approval card answered from DSH's composer
/** [row, the draft, the posted answer's selected / custom]. */
const APPROVAL_SENDS = Object.freeze([
  ['the approving label', LABEL.approve, [LABEL.approve], undefined],
  ['the other label', LABEL.decline, [LABEL.decline], undefined],
  ['free text', 'FBTEST not yet', [], 'FBTEST not yet'],
])
for (const [row, draft, selected, custom] of APPROVAL_SENDS) {
  for (const [way, send] of SEND_WAYS) {
    deckCase('DECK-APPROVE-DT-02', row + ', ' + way, 'R2: an approval card expanded, DSH\'s draft ' + show(draft) + ', sent by ' + way + ' → one POST {selected: ' + show(selected) + (custom === undefined ? '' : ', custom') + '}; DSH\'s own handler never ran, submit() never called, DSH\'s composer stays editable; the other card in front', async (t) => {
      const card = approvalCard()
      const other = qCard([free('q', 'FBTEST-NS other?')])
      const d = await opened(t, deckFrame([card, other]))
      await d.setDraft(draft)
      const s = await confirmBy(d, () => send(d))
      assert.equal(s.deck.front.key, entryKey(other), 'the approval card left')
      await assertPosts(d, [answerBody(card, card.questions[0], selected, custom)], row)
      assert.equal(await dshSaw(d, 'key') + await dshSaw(d, 'click'), 0, 'DSH\'s own handler ran')
      assert.equal(await d.submits(), 0, 'submit() called')
      assert.deepEqual(s.dshComposer, { editable: true, sendDisabled: false, inert: false })
    })
  }
}
