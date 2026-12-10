// Core UI owns the waiting chrome (the question deck, design v9, 2026-12-10); the Task Board amenity owns the
// row's own actions, drawn through the fishball.waiting.row slot the deck's composer entry declares.
// Live Chromium page (./support/deck-live.mjs); no implementation file was read.
import assert from 'node:assert/strict'
import { after } from 'node:test'
import { chromeBinary } from 'fishball-test-helpers/browser'
import { caseTest } from 'fishball-test-helpers/cases'
import { BROWSER, deckLive } from './support/deck-live.mjs'
import { OTHER, WORDS, deckFrame, entryKey, free, qCard, reviewRow } from './support/deck-cards.mjs'

const live = deckLive()
after(() => live.stop())
const UI = Object.freeze({ title: 'Review the fixture reconciliation', id: 'r_fbtest_review' })

caseTest('TBPICK-PANEL-ST', 'review beside questions', 'a pending review is a Review entry of the deck after the questions, its row drawn by the fishball.waiting.row slot; none in another conversation; withdrawn by a frame, the question stays', async (t) => {
  if (!chromeBinary()) { t.skip(BROWSER.skipNoChrome); return }
  const question = qCard([free('q', 'FBTEST-TB question?')])
  const row = reviewRow(UI.id, UI.title)
  const other = await live.open(t, { session: OTHER, rowSlot: true })
  await other.deliver(deckFrame([question], [row]))
  const elsewhere = await other.state()
  assert.equal(elsewhere.pile, null, 'no waiting chrome in another conversation')
  assert.equal(await other.run('document.querySelectorAll("[data-fbtest-row]").length'), 0, 'no review in another conversation')

  const d = await live.open(t, { rowSlot: true })
  await d.deliver(deckFrame([question], [row]))
  assert.equal((await d.state()).pile.count, '2')
  await d.openDeck()
  let s = await d.state()
  assert.ok(s.deck.text.includes(WORDS.waiting))
  assert.equal(s.deck.front.key, entryKey(question))
  const back = s.deck.backs.find((b) => b.tab.includes(UI.title))
  assert.ok(back && back.tab.startsWith(WORDS.tag.review), 'the review is behind the question: ' + JSON.stringify(s.deck.backs))
  await d.clickOn('[data-fishball-deck-next]')
  s = await d.state()
  assert.deepEqual(s.deck.front.rows, [UI.id], 'the slot draws the row inside the card')
  await d.deliver(deckFrame([question], []))
  s = await d.state()
  assert.equal(s.deck.count, '1 / 1', 'the review was withdrawn')
  assert.equal(s.deck.front.key, entryKey(question), 'the question remains')
  assert.equal(await d.run('document.querySelectorAll("[data-fbtest-row]").length'), 0)
})
