// Core UI owns the waiting chrome (the question deck, design v9, 2026-12-10); a Task Board review is a projected
// question card of source 'fishball-taskboard:review': a Review entry of the deck that answers like a question card
// (the owner's native composer requirements, 2026-12-11: options and no Skip on the card, the answer sent from DSH's
// own composer). Live Chromium page (./support/deck-live.mjs); no implementation file was read for the expectations.
import assert from 'node:assert/strict'
import { after } from 'node:test'
import { chromeBinary } from 'fishball-test-helpers/browser'
import { caseTest } from 'fishball-test-helpers/cases'
import { BROWSER, deckLive } from './support/deck-live.mjs'
import { OTHER, REVIEW, WORDS, deckFrame, entryKey, free, qCard, reviewCard } from './support/deck-cards.mjs'
import { clickBackTab, until } from './support/deck-steps.mjs'

const live = deckLive()
after(() => live.stop())
const UI = Object.freeze({ title: 'Review the fixture reconciliation', id: 'r_fbtest_review' })

caseTest('TBPICK-PANEL-ST', 'review beside questions', 'a pending review is a Review card of the deck after the question asked before it, with its option, no Skip and no answer field; none in another conversation; withdrawn by a frame, the question stays', async (t) => {
  if (!chromeBinary()) { t.skip(BROWSER.skipNoChrome); return }
  const question = qCard([free('q', 'FBTEST-TB question?')])
  const review = reviewCard(UI.id, UI.title)
  const other = await live.open(t, { session: OTHER })
  await other.deliver(deckFrame([question, review]))
  const elsewhere = await other.state()
  assert.equal(elsewhere.pile, null, 'no waiting chrome in another conversation')
  assert.equal(elsewhere.deck, null)

  const d = await live.open(t)
  await d.deliver(deckFrame([review, question]))
  assert.equal((await d.state()).pile.count, '2')
  await d.openDeck()
  let s = await d.state()
  assert.equal(s.deck.text.includes(WORDS.waiting), false, 'no head title')
  assert.equal(s.deck.front.key, entryKey(question))
  const back = s.deck.backs.find((b) => b.tab.includes(UI.title))
  assert.ok(back && back.tab.startsWith(WORDS.tag.review), 'the review is behind the question: ' + JSON.stringify(s.deck.backs))
  s = await clickBackTab(d, entryKey(review))
  assert.equal(s.deck.front.key, entryKey(review))
  assert.deepEqual(s.deck.front.options.map((o) => o.label), [REVIEW.option.final, REVIEW.option.sendBack], 'the review answers like a question card (its Chinese option, item C)')
  assert.equal(s.deck.front.skip, null, 'no Skip on a review')
  assert.equal(s.deck.front.fields, 0, 'no answer field on the card (R1)')
  await d.deliver(deckFrame([question]))
  s = await until(d, (x) => x.deck?.backs.length === 0)
  assert.deepEqual(s.deck.backs, [], 'the review was withdrawn')
  assert.equal(s.deck.front.key, entryKey(question), 'the question remains')
})
