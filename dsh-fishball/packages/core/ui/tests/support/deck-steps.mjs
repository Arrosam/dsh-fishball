/**
 * Shared steps of the live deck rows (question-deck.test.mjs, approval-card.test.mjs): a browser row, opening the
 * deck, polling the page, answering on the card, DSH's draft, closing, and the R2 "no send port" check. Harness
 * plumbing over ./deck-live.mjs and the public hooks of ./deck-cards.mjs; no oracle of its own.
 */
import assert from 'node:assert/strict'
import { chromeBinary } from 'fishball-test-helpers/browser'
import { caseTest } from 'fishball-test-helpers/cases'
import { BROWSER, DECK_LIVE } from './deck-live.mjs'
import { HOOK, WORDS } from './deck-cards.mjs'

/** How long a step polls the page, and how often (ms). */
const POLL = Object.freeze({ budgetMs: 3000, everyMs: 30 })
/** How long a row waits to show that nothing (more) happened after an edit (ms). */
export const QUIET_MS = 300
export const show = (v) => JSON.stringify(v)
export const sleep = (ms) => new Promise((resolve) => setTimeout(resolve, ms))

/** A browser row: skipped where no Chromium exists. */
export function deckCase(id, row, title, fn) {
  caseTest(id, row, title, async (t) => {
    if (!chromeBinary()) { t.skip(BROWSER.skipNoChrome); return }
    await fn(t)
  })
}
/** opened(t, frame, options) on `live` (deckLive()): a fresh page that has shown `frame`, the deck opened from the pile. */
export const openedWith = (live) => async (t, frame, options) => {
  const d = await live.open(t, options)
  await d.deliver(frame)
  await d.openDeck()
  return d
}
/** Poll the page state until `check(state)` holds; answers the last state. */
export async function until(d, check, budget = POLL.budgetMs) {
  const end = Date.now() + budget
  let s = await d.state()
  while (!check(s) && Date.now() < end) { await sleep(POLL.everyMs); s = await d.state() }
  return s
}
/**
 * Confirm by `press` and wait until the deck has moved on: the front is another card or the window is gone (B2: an
 * answer's slide starts only after its border flash, so the next card surfaces a moment later). A confirm that does
 * nothing returns after the poll budget.
 */
export async function confirmBy(d, press) {
  const before = await frontKey(d)
  await press()
  return until(d, (s) => s.deck === null || (s.deck.front?.key ?? null) !== before)
}
/** Capture `text` as the front question's answer (typed, then Enter) and wait for the next card. */
export async function answer(d, text) { await d.replace(text); await confirmBy(d, () => d.key('Enter')) }
export const frontKey = async (d) => (await d.state()).deck?.front?.key ?? null
export const order = (s) => [s.deck.front.key, ...s.deck.backs.map((b) => b.key)]
/** The front's options whose aria-checked is "true", in option order. */
export const pickedLabels = (s) => s.deck.front.options.filter((o) => o.checked === 'true').map((o) => o.label)
/** Click each option label in turn on the front card. */
export async function pick(d, clicks) { for (const label of clicks) await d.clickOn(HOOK.option(label)) }
/** Capture the composer copy's text as it is (focus, then Enter) and wait for the next card. */
export async function capture(d) {
  await d.run('document.querySelector(' + JSON.stringify(HOOK.composer) + ').focus(), true')
  await confirmBy(d, () => d.key('Enter'))
}
/**
 * R5 timing (the lead, 2026-12-11): after DSH returns to 'plain' with the block still in the draft, the deck waits
 * ASKS_UI.sendSettleMs (500ms). The block leaving the draft within that window is a SENT draft (DSH clears an
 * accepted draft just after 'plain'); still there after it, the send was REFUSED: nothing is marked sent, and a card
 * change made during the send is written then. A later manual clear never counts as a send. The rows keep well
 * clear of the 500ms edge (timer jitter): inside at 150ms, outside at 900ms.
 */
export const SETTLE = Object.freeze({ ms: 500, inside: 150, outside: 900 })
/** DSH's composer draft now. */
export const draftNow = async (d) => (await d.input()).draft
/** Poll until DSH's draft is `want`; answers the last draft. */
export async function untilDraft(d, want, budget = POLL.budgetMs) {
  const end = Date.now() + budget
  let now = await draftNow(d)
  while (now !== want && Date.now() < end) { await sleep(POLL.everyMs); now = await draftNow(d) }
  return now
}
/** Assert DSH's draft becomes `want`. */
export async function assertDraft(d, want, note) { assert.equal(await untilDraft(d, want), want, note) }
/** R2: the deck never offers a "Send answered" button and never POSTs an answer. */
export async function assertNoSendPort(d, note = '') {
  const s = await d.state()
  assert.equal(await d.run('document.querySelectorAll(' + show(HOOK.early) + ').length'), 0, note + ': no Send answered button')
  assert.equal(s.posts, 0, note + ': no POST to ' + DECK_LIVE.answerRoute)
}
/** The ✓ of a back tab of `key` (null when the card is not behind). */
export const tickOf = (s, key) => { const b = s.deck?.backs.find((x) => x.key === key); return b ? b.tab.includes(WORDS.tick) : null }
/** Close ⌄ and wait until the window is gone; answers the state. */
export async function closeDeck(d) {
  await d.clickOn(HOOK.close)
  const s = await until(d, (x) => x.deck === null)
  assert.equal(s.deck, null, 'the window closed')
  return s
}
