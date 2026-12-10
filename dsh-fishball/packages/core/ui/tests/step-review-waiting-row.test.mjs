// TBPS-R-11 (the hostile review of 2026-12-06, the Task Board's procedure §0), re-baselined for the question deck
// (design v9; the lead, 2026-12-10): a procedure step review is a contributed row carrying step {name, stage, stages};
// when it is the front card its meta row shows the chip "Review stage <stage>/<stages>: <name>" (zh "复核阶段 …"),
// beside the task title on its tab, and the row (with its step) reaches the fishball.waiting.row slot.
// Live Chromium page (./support/deck-live.mjs); no implementation file was read.
import assert from 'node:assert/strict'
import { after } from 'node:test'
import { chromeBinary } from 'fishball-test-helpers/browser'
import { caseTest } from 'fishball-test-helpers/cases'
import { BROWSER, deckLive } from './support/deck-live.mjs'
import { WORDS, deckFrame, free, qCard, reviewRow } from './support/deck-cards.mjs'

const live = deckLive()
after(() => live.stop())
const UI = Object.freeze({ id: 'r_fbtest_step_review', title: 'fbtest procedure task', step: Object.freeze({ name: 'fbtest second check', stage: 1, stages: 2 }) })
const LABEL = WORDS.stage.en(UI.step.stage, UI.step.stages, UI.step.name)

caseTest('TBPS-R-11', 'the front step review shows "' + LABEL + '"', 'a step review behind a question; brought to the front its chip reads "' + LABEL + '", its tab the task title, and its slot row is drawn', async (t) => {
  if (!chromeBinary()) { t.skip(BROWSER.skipNoChrome); return }
  const d = await live.open(t, { rowSlot: true })
  await d.deliver(deckFrame([qCard([free('q', 'FBTEST-STEP question?')])], [reviewRow(UI.id, UI.title, { step: { ...UI.step } })]))
  assert.ok((await d.state()).pile, 'the waiting pile')
  await d.openDeck()
  await d.clickOn('[data-fishball-deck-next]')
  const { front } = (await d.state()).deck
  assert.equal(front.tag, WORDS.tag.review)
  assert.ok(front.title.includes(UI.title), 'the tab: ' + front.tab)
  assert.ok(front.text.includes(LABEL), 'the chip: ' + front.text)
  assert.deepEqual(front.rows, [UI.id])
})
