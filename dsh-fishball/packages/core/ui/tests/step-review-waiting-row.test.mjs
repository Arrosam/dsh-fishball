// TBPS-R-11 (the hostile review of 2026-12-06, the Task Board's procedure §0), re-baselined for approach D (the owner,
// 2026-12-11): a procedure step review is a projected question card of source 'fishball-taskboard:review' whose
// question names the stage, "Review stage <stage>/<stages>: <name>. Approve this step? …", with the option Approve.
// In front it is a Review card (the Task review chip), the task title on its tab, the stage words in the card.
// Live Chromium page (./support/deck-live.mjs); no implementation file was read for the expectations.
import assert from 'node:assert/strict'
import { after } from 'node:test'
import { chromeBinary } from 'fishball-test-helpers/browser'
import { caseTest } from 'fishball-test-helpers/cases'
import { BROWSER, deckLive } from './support/deck-live.mjs'
import { WORDS, deckFrame, free, qCard, reviewCard } from './support/deck-cards.mjs'

const live = deckLive()
after(() => live.stop())
const UI = Object.freeze({ id: 'r_fbtest_step_review', title: 'fbtest procedure task', step: Object.freeze({ name: 'fbtest second check', stage: 1, stages: 2 }) })
const LABEL = WORDS.stage.en(UI.step.stage, UI.step.stages, UI.step.name)

caseTest('TBPS-R-11', 'the front step review shows "' + LABEL + '"', 'a step review card behind a question; brought to the front its tag is Review, the Task review chip shows, its tab the task title, the card reads "' + LABEL + '" and offers Approve', async (t) => {
  if (!chromeBinary()) { t.skip(BROWSER.skipNoChrome); return }
  const d = await live.open(t)
  const question = qCard([free('q', 'FBTEST-STEP question?')])
  const review = reviewCard(UI.id, UI.title, { question: LABEL + '. Approve this step? Or type what to change to send it back.', option: 'Approve' })
  await d.deliver(deckFrame([question, review]))
  assert.ok((await d.state()).pile, 'the waiting pile')
  await d.openDeck()
  await d.clickOn('[data-fishball-deck-next]')
  const { front } = (await d.state()).deck
  assert.equal(front.tag, WORDS.tag.review)
  assert.ok(front.title.includes(UI.title), 'the tab: ' + front.tab)
  assert.ok(front.text.includes(LABEL), 'the stage: ' + front.text)
  assert.ok(front.text.includes(WORDS.taskReview.en), 'the chip: ' + front.text)
  assert.deepEqual(front.options.map((o) => o.label), ['Approve'])
})
