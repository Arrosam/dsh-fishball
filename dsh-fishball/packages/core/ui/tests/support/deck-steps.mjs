/**
 * Shared steps of the live deck rows (question-deck.test.mjs, approval-card.test.mjs, pile-fit.test.mjs): a browser
 * row, opening the deck, polling the page, sending from DSH's own composer (the owner's native composer requirements
 * R1–R7, 2026-12-11), DSH's draft, the answer route's posts and closing. Harness plumbing over ./deck-live.mjs and
 * the public hooks of ./deck-cards.mjs; no oracle of its own.
 */
import assert from 'node:assert/strict'
import { chromeBinary } from 'fishball-test-helpers/browser'
import { caseTest } from 'fishball-test-helpers/cases'
import { BROWSER, DECK_LIVE } from './deck-live.mjs'
import { HOOK } from './deck-cards.mjs'

/** How long a step polls the page, and how often (ms). */
const POLL = Object.freeze({ budgetMs: 3000, everyMs: 30 })
/** How long a row waits to show that nothing (more) happened after an act (ms). */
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
/** opened(t, frame, options) on 'live' (deckLive()): a fresh page that has shown 'frame', the deck opened from the pile. */
export const openedWith = (live) => async (t, frame, options) => {
  const d = await live.open(t, options)
  await d.deliver(frame)
  await d.openDeck()
  return d
}
/** Poll the page state until check(state) holds; answers the last state. */
export async function until(d, check, budget = POLL.budgetMs) {
  const end = Date.now() + budget
  let s = await d.state()
  while (!check(s) && Date.now() < end) { await sleep(POLL.everyMs); s = await d.state() }
  return s
}
/** Poll an async read until check(value) holds; answers the last value. */
export async function untilValue(read, check, budget = POLL.budgetMs) {
  const end = Date.now() + budget
  let value = await read()
  while (!check(value) && Date.now() < end) { await sleep(POLL.everyMs); value = await read() }
  return value
}
export const frontKey = async (d) => (await d.state()).deck?.front?.key ?? null
export const order = (s) => [s.deck.front.key, ...s.deck.backs.map((b) => b.key)]
/** The front's options whose aria-checked is "true", in option order. */
export const pickedLabels = (s) => s.deck.front.options.filter((o) => o.checked === 'true').map((o) => o.label)
/** Click each option label in turn on the front card. */
export async function pick(d, clicks) { for (const label of clicks) await d.clickOn(HOOK.option(label)) }
/** Act by 'press' and wait until the deck has moved on: the front is another card or the window is gone. */
export async function confirmBy(d, press) {
  const before = await frontKey(d)
  await press()
  return until(d, (s) => s.deck === null || (s.deck.front?.key ?? null) !== before)
}
/** The ways to send from DSH's composer (R2): a trusted Enter in its editor, or a click on its send button. */
export const SEND_WAYS = Object.freeze([['Enter', (d) => d.enter()], ['the send button', (d) => d.clickSend()]])
/** The owner types 'text' into DSH's composer and sends it (Enter); wait until the deck has moved on. */
export async function answer(d, text) { await d.setDraft(text); return confirmBy(d, () => d.enter()) }
/** The owner sends DSH's draft as it is (Enter); wait until the deck has moved on. */
export const sendDraft = (d) => confirmBy(d, () => d.enter())
/** Poll until DSH's draft is 'want'; answers the last draft. */
export const untilDraft = (d, want, budget) => untilValue(async () => (await d.input()).draft, (now) => now === want, budget)
/** Assert DSH's draft becomes 'want'. */
export async function assertDraft(d, want, note) { assert.equal(await untilDraft(d, want), want, note) }
/** The answer route's bodies posted so far. */
export const bodiesOf = async (d) => (await d.posts()).map((p) => p.body)
/** Assert the answer route was posted exactly 'bodies' (each one POST to the page-relative route), in order. */
export async function assertPosts(d, bodies, note = '') {
  const posts = await untilValue(() => d.posts(), (list) => list.length >= bodies.length)
  assert.deepEqual(posts.map((p) => p.body), bodies, note + ': the answer route\'s bodies')
  const base = await d.run('document.baseURI')
  for (const p of posts) {
    assert.equal(p.method, 'POST', note + ': ' + show(p))
    assert.equal(new URL(p.written, base).href, new URL(DECK_LIVE.answerRoute, base).href, note + ': the page-relative route: ' + p.written)
  }
}
/** Assert nothing was posted (after a quiet wait). */
export async function assertNoPost(d, note = '') {
  await sleep(QUIET_MS)
  assert.deepEqual(await bodiesOf(d), [], note + ': nothing posted to ' + DECK_LIVE.answerRoute)
}
/** DSH's own handlers saw exactly 'n' gestures of 'kind' (key | click | menu). */
export const dshSaw = async (d, kind, other = false) => (await d.dsh(other)).filter((g) => g.kind === kind).length
/** Close ⌄ and wait until the window is gone; answers the state. */
export async function closeDeck(d) {
  await d.clickOn(HOOK.close)
  const s = await until(d, (x) => x.deck === null)
  assert.equal(s.deck, null, 'the window closed')
  return s
}
