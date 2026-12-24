/**
 * A returned approval is no click (card-answer guard G1), from the requirement alone. Core gives an approving answer DSH did
 * not deliver back like any other (returnedAnswers), and the deck must not turn it into an approval again.
 * Requirement: with that card back in the deck, its text is there, no option shows selected on the strength of the returned
 * answer, and a send without a fresh click posts nothing; a fresh click and a note then approve with clicked: true.
 * Control: a returned plain answer comes back as its draft and is sent again as it was.
 * Two levels: deckStore adopt → rebind → what a send of the restored slot is (support/asks-model.mjs), and the live deck
 * page, told of the returned answer by a frame (support/deck-live.mjs).
 * Techniques: DT RETURNED-MODEL-DT-01 / -02 (the approval, bare and with text / plain kinds × returned answer), ST RETURNED-DECK-ST-01 (returned
 * in the first frame / a later one → sent unclicked, by each send way), -ST-02 (→ clicked → sent), -EP-01 (control).
 */
import assert from 'node:assert/strict'
import { after } from 'node:test'
import { caseTest } from 'fishball-test-helpers/cases'
import { ASKED, allowBody, approvalCard, visible } from './support/approval-card.mjs'
import { asksModel } from './support/asks-model.mjs'
import { deckLive } from './support/deck-live.mjs'
import { MANAGER, WORDS, answerBody, deckFrame, entryKey, free, multi, qCard, single } from './support/deck-cards.mjs'
import { QUIET_MS, SEND_WAYS, assertDraft, assertPosts, bodiesOf, confirmBy, deckCase, openedWith, pick, pickedLabels, show, sleep, switchTo, until } from './support/deck-steps.mjs'

/** Test data. */
const MARK = WORDS.mark
const TYPED = 'No, do not wipe it'
const NOTE = 'FBTEST only this once'
const REASON = 'FBTEST the reason the answer came back'
/** How long the restored slot may take to show in the page before it is read (ms). */
const RESTORE_MS = 800
/** `card` as core lists it once `answer` came back. */
const givenBack = (card, answer, reason) => ({ ...card, returnedAnswers: [{ id: card.questions[0].id, ...answer, returnedAt: card.askedAt + 1, ...(reason === undefined ? {} : { reason }) }] })
/** The approving answers that came back: with a note, and bare. */
const APPROVED = Object.freeze([['with a note', Object.freeze({ selected: [ASKED.allow], custom: TYPED })], ['bare', Object.freeze({ selected: [ASKED.allow] })]])
/** The answers among `answers` that approve or claim a click. */
const approving = (answers) => answers.filter((answer) => answer.selected.includes(ASKED.allow) || Object.hasOwn(answer, 'clicked'))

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
for (const [row, answer] of APPROVED) {
  for (const reason of [undefined, REASON]) {
    caseTest('RETURNED-MODEL-DT-01', row + (reason ? ', with a reason' : ', no reason'), 'G1: an approval given back as ' + show(answer) + ' → the restored slot shows nothing picked and its send approves nothing (also with more text typed); clicked afresh, with a note → {selected: [Allow once], custom, clicked: true}', () => {
      const m = asksModel()
      const { entry, text, chosen } = restored(m, givenBack(approvalCard(), answer, reason))
      const { question, kind } = entry
      assert.equal(m.plainOf(text), answer.custom ?? '', 'the text came back')
      for (const draft of [text, text + NOTE]) {
        assert.deepEqual([m.pickedOf(question, draft, chosen, kind)[0], approving(sentAnswers(m, entry, draft, chosen))], [false, []], 'a send of ' + show(draft) + ' without a click')
      }
      const clicked = m.pickChoice(question, text, 0, chosen, kind)
      const noted = m.plainOf(text) === '' ? NOTE : m.plainOf(text)
      assert.deepEqual(sentAnswers(m, entry, MARK + noted, clicked), [{ id: ASKED.id, selected: [ASKED.allow], custom: noted, clicked: true }], 'the fresh click')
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
/** The page with `card` given back as `answer` and in front, its slot restored. */
async function returnedPage(t, arrive, card, answer) {
  const d = await arrive(t, givenBack(card, answer, REASON))
  const s = await until(d, (x) => x.deck?.front?.key === entryKey(card) && (x.deck.front.refused ?? []).length > 0)
  assert.deepEqual([s.deck?.front?.key, s.deck?.front?.refused], [entryKey(card), [REASON]], 'precondition: the given-back card in front, with its reason')
  // Whatever the deck restores is in the composer by then; a wrongly restored pick ends the wait at once.
  await until(d, (x) => pickedLabels(x).includes(ASKED.allow), RESTORE_MS)
  return d
}
for (const [row, answer] of APPROVED) {
  for (const [when, arrive] of ARRIVALS) {
    for (const [way, send] of SEND_WAYS) {
      deckCase('RETURNED-DECK-ST-01', row + ', ' + when + ', ' + way, 'G1: an approval given back ' + show(answer) + ' ' + when + '; the owner only presses ' + way + ' → its text is there, nothing shows selected, nothing is posted', async (t) => {
        const d = await returnedPage(t, arrive, approvalCard(), answer)
        const s = await d.state()
        await send(d)
        await sleep(QUIET_MS)
        assert.deepEqual({ text: visible(s.draft), shown: pickedLabels(s), posted: await bodiesOf(d) }, { text: answer.custom ?? '', shown: [], posted: [] })
      })
    }
  }
  deckCase('RETURNED-DECK-ST-02', row + ', clicked afresh', 'G1: the same card; Allow once clicked, a note typed, Enter → ONE POST {selected: [Allow once], custom: the note, clicked: true}', async (t) => {
    const card = approvalCard()
    const d = await returnedPage(t, ARRIVALS[0][1], card, answer)
    await pick(d, [ASKED.allow])
    await until(d, (s) => pickedLabels(s).includes(ASKED.allow) && s.draft.includes(MARK))
    await d.setDraft(MARK + NOTE)
    await until(d, (s) => s.draft === MARK + NOTE)
    await confirmBy(d, () => d.enter())
    await assertPosts(d, [allowBody(card, NOTE)], 'the fresh click')
  })
}
deckCase('RETURNED-DECK-EP-01', 'control: a plain answer', 'G1 control: a plain question\'s answer given back → its text is the draft again; Enter → ONE POST of the same answer', async (t) => {
  const card = qCard([single('q', 'FBTEST-RETURNED which?', plainOptions)])
  const d = await opened(t, deckFrame([givenBack(card, { selected: [], custom: TYPED }, REASON), nextCard()]))
  await assertDraft(d, TYPED, 'the returned text')
  await confirmBy(d, () => d.enter())
  await assertPosts(d, [answerBody(card, card.questions[0], [], TYPED)], 'sent again')
})
