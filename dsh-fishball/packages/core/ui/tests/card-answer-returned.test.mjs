/**
 * A returned approval is no click (card-answer guard G1), from the requirement alone. An earlier build could record typed
 * text as the approving option when that option also carried needsNote; core gives such an answer back like any other
 * (returnedAnswers), and the deck must not turn it into an approval again.
 * Requirement: with that card back in the deck, no option shows selected on the strength of the returned answer, and a send
 * without a fresh click posts no answer selecting the approving option and none with clicked; a fresh click and a note then
 * approve with clicked: true. Whether the returned text itself comes back in the composer is deliberately not asserted.
 * Control: a returned plain answer comes back as its draft and is sent again as it was.
 * Two levels: deckStore adopt → rebind → what a send of the restored slot is (support/asks-model.mjs), and the live deck
 * page, told of the returned answer by a frame (support/deck-live.mjs).
 * Techniques: DT RETURNED-MODEL-DT-01 / -02 (card shape / plain kinds × returned answer), ST RETURNED-DECK-ST-01 (returned
 * in the first frame / a later one → sent unclicked, by each send way), -ST-02 (→ clicked → sent), -EP-01 (control).
 */
import assert from 'node:assert/strict'
import { after } from 'node:test'
import { caseTest } from 'fishball-test-helpers/cases'
import { asksModel } from './support/asks-model.mjs'
import { deckLive } from './support/deck-live.mjs'
import { MANAGER, WORDS, answerBody, deckFrame, entryKey, free, multi, qCard, single } from './support/deck-cards.mjs'
import { QUIET_MS, SEND_WAYS, assertDraft, assertPosts, bodiesOf, confirmBy, deckCase, openedWith, pick, pickedLabels, show, sleep, switchTo, until } from './support/deck-steps.mjs'

/** Test data. */
const MARK = WORDS.mark
const LABEL = Object.freeze({ approve: 'Approve', decline: 'Decline' })
const TYPED = 'No, do not wipe it'
const NOTE = 'FBTEST only this once'
const REASON = 'FBTEST the reason the answer came back'
/** How long the restored slot may take to show in the page before it is read (ms). */
const RESTORE_MS = 800
/** The approval cards that build could answer from text alone: [row, a rejecting option beside the approving one]. */
const SHAPES = Object.freeze([['the one option approve + needsNote', false], ['approve + needsNote beside Decline', true]])
const approvalCard = (rejectable) => qCard([single('q', 'FBTEST-RETURNED wipe the disk?', [
  { label: LABEL.approve, approve: true, needsNote: true }, ...(rejectable ? [{ label: LABEL.decline, needsNote: true }] : []),
], { choiceRequired: true, request: { sessionId: 'fbtest-s1', requestId: 'apr_' + '2'.repeat(32) } })])
/** `card` as core lists it once `answer` came back. */
const givenBack = (card, answer, reason) => ({ ...card, returnedAnswers: [{ id: card.questions[0].id, ...answer, returnedAt: card.askedAt + 1, ...(reason === undefined ? {} : { reason }) }] })
/** What that build recorded from the typed text. */
const INFERRED = Object.freeze({ selected: [LABEL.approve], custom: TYPED })
/** The answers among `answers` that approve or claim a click. */
const approving = (answers) => answers.filter((answer) => answer.selected.includes(LABEL.approve) || Object.hasOwn(answer, 'clicked'))

// ============================================================================ the store and the model (DT)
let scopes = 0
/** The deck's store of a fresh conversation after a frame listing `card`: the restored slot's entry, composer text and pick. */
function restored(m, card) {
  const frame = { managerSessionId: MANAGER, deckId: 'fbtest-returned-round', queuedCount: 0, cards: [card] }
  const entries = m.entriesOf(frame, MANAGER)
  const [entry] = entries
  const scope = 'fbtest-returned-scope-' + (scopes += 1)
  const store = m.deckStore(scope)
  store.scope(scope)
  store.follow(entries)
  store.adopt(entries)
  const bound = store.rebind(entry.key, m.EMPTY_DRAFT, (key) => entries.find((item) => item.key === key))
  assert.ok(bound, 'harness: the card\'s slot was bound')
  return { entry, text: bound.load.text, chosen: store.get().chosen ?? undefined }
}
/** The wire answers a send of `text` posts for `entry`: none when the deck holds it back. */
const sentAnswers = (m, { question, kind }, text, chosen) => (m.heldOf(question, text, chosen, kind) === null ? [m.wireAnswerOf(question, text, chosen, kind)] : [])
for (const [row, rejectable] of SHAPES) {
  for (const reason of [undefined, REASON]) {
    caseTest('RETURNED-MODEL-DT-01', row + (reason ? ', with a reason' : ', no reason'), 'G1: ' + row + ' given back as ' + show(INFERRED) + ' → the restored slot shows no approving option picked and its send approves nothing (also with more text typed); clicked afresh, with a note → {selected: [Approve], custom, clicked: true}', () => {
      const m = asksModel()
      const { entry, text, chosen } = restored(m, givenBack(approvalCard(rejectable), INFERRED, reason))
      const { question, kind } = entry
      for (const draft of [text, text + NOTE]) {
        assert.deepEqual([m.pickedOf(question, draft, chosen, kind)[0], approving(sentAnswers(m, entry, draft, chosen))], [false, []], 'a send of ' + show(draft) + ' without a click')
      }
      const clicked = m.pickChoice(question, text, 0, chosen, kind)
      const noted = m.plainOf(text) === '' ? NOTE : m.plainOf(text)
      assert.deepEqual(sentAnswers(m, entry, MARK + noted, clicked), [{ id: 'q', selected: [LABEL.approve], custom: noted, clicked: true }], 'the fresh click')
    })
  }
}
const plainOptions = ['A', { label: 'B', needsNote: true }]
for (const [row, card, answer] of [
  ['a plain option', () => qCard([single('q', 'FBTEST-RETURNED which?', plainOptions)]), { selected: ['A'] }],
  ['a plain needsNote option', () => qCard([single('q', 'FBTEST-RETURNED which?', plainOptions)]), { selected: ['B'] }],
  ['plain text', () => qCard([single('q', 'FBTEST-RETURNED which?', plainOptions)]), { selected: [], custom: TYPED }],
  ['a multi-choice pick', () => qCard([multi('q', 'FBTEST-RETURNED which ones?', [...plainOptions, 'C'])]), { selected: ['A', 'C'] }],
  ['free text', () => qCard([free('q', 'FBTEST-RETURNED notes?')]), { selected: [], custom: TYPED }],
]) {
  caseTest('RETURNED-MODEL-DT-02', row, 'G1 control: ' + row + ' given back → restored as a draft whose send is exactly ' + show(answer), () => {
    const m = asksModel()
    const { entry, text, chosen } = restored(m, givenBack(card(), answer))
    assert.notEqual(text, '', 'the draft came back')
    assert.deepEqual(sentAnswers(m, entry, text, chosen), [{ id: 'q', ...answer }])
  })
}

// ============================================================================ the live deck (ST)
const live = deckLive()
after(() => live.stop())
const opened = openedWith(live)
const nextCard = () => qCard([free('q', 'FBTEST-RETURNED next?')])
/** How the deck hears of it: [row, opens the page and brings the returned card to the front]. */
const ARRIVALS = Object.freeze([
  ['in the first frame', (t, card) => opened(t, deckFrame([card, nextCard()]))],
  ['in a later frame, while another card is expanded', async (t, card) => {
    const { returnedAnswers, ...before } = card
    const other = nextCard()
    const d = await opened(t, deckFrame([{ ...other, askedAt: card.askedAt - 1 }, before]))
    await d.deliver(deckFrame([{ ...other, askedAt: card.askedAt - 1 }, card]))
    await switchTo(d, entryKey(card))
    return d
  }],
])
/** The page with `card` given back and in front, its slot restored. */
async function returnedPage(t, arrive, card) {
  const d = await arrive(t, givenBack(card, INFERRED, REASON))
  const s = await until(d, (x) => x.deck?.front?.key === entryKey(card) && (x.deck.front.refused ?? []).length > 0)
  assert.deepEqual([s.deck?.front?.key, s.deck?.front?.refused], [entryKey(card), [REASON]], 'precondition: the given-back card in front, with its reason')
  // Whatever the deck restores is in the composer by then; a wrongly restored pick ends the wait at once.
  await until(d, (x) => pickedLabels(x).includes(LABEL.approve), RESTORE_MS)
  return d
}
for (const [row, rejectable] of SHAPES) {
  for (const [when, arrive] of ARRIVALS) {
    for (const [way, send] of SEND_WAYS) {
      deckCase('RETURNED-DECK-ST-01', row + ', ' + when + ', ' + way, 'G1: ' + row + ' given back as ' + show(INFERRED) + ' ' + when + '; the owner only presses ' + way + ' → Approve never shows selected, and no POST selects it or carries clicked', async (t) => {
        const d = await returnedPage(t, arrive, approvalCard(rejectable))
        const shown = pickedLabels(await d.state()).includes(LABEL.approve)
        await send(d)
        await sleep(QUIET_MS)
        const answers = (await bodiesOf(d)).flatMap(({ cards }) => cards.flatMap((card) => card.answers))
        assert.deepEqual({ shown, posted: approving(answers) }, { shown: false, posted: [] })
      })
    }
  }
  deckCase('RETURNED-DECK-ST-02', row + ', clicked afresh', 'G1: the same card; Approve clicked, a note typed, Enter → ONE POST {selected: [Approve], custom: the note, clicked: true}', async (t) => {
    const card = approvalCard(rejectable)
    const d = await returnedPage(t, ARRIVALS[0][1], card)
    await pick(d, [LABEL.approve])
    await until(d, (s) => pickedLabels(s).includes(LABEL.approve) && s.draft.includes(MARK))
    await d.setDraft(MARK + NOTE)
    await until(d, (s) => s.draft === MARK + NOTE)
    await confirmBy(d, () => d.enter())
    await assertPosts(d, [answerBody(card, card.questions[0], [LABEL.approve], NOTE)], 'the fresh click')
  })
}
deckCase('RETURNED-DECK-EP-01', 'control: a plain answer', 'G1 control: a plain question\'s answer given back → its text is the draft again; Enter → ONE POST of the same answer', async (t) => {
  const card = qCard([single('q', 'FBTEST-RETURNED which?', plainOptions)])
  const d = await opened(t, deckFrame([givenBack(card, { selected: [], custom: TYPED }, REASON), nextCard()]))
  await assertDraft(d, TYPED, 'the returned text')
  await confirmBy(d, () => d.enter())
  await assertPosts(d, [answerBody(card, card.questions[0], [], TYPED)], 'sent again')
})
