/**
 * Shared steps of the live deck rows (question-deck.test.mjs, approval-card.test.mjs, pile-fit.test.mjs): a browser
 * row, opening the deck, polling the page, sending from DSH's own composer (the owner's native composer requirements
 * R1–R7, 2026-12-11), DSH's draft, the answer route's posts and closing, and the undo / redo gestures on DSH's editor.
 * Harness plumbing over ./deck-live.mjs and the public hooks of ./deck-cards.mjs; no oracle of its own.
 */
import assert from 'node:assert/strict'
import { chromeBinary } from 'fishball-test-helpers/browser'
import { caseTest } from 'fishball-test-helpers/cases'
import { BROWSER, DECK_LIVE } from './deck-live.mjs'
import { HOOK, WORDS } from './deck-cards.mjs'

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
/** Allow once takes no press for this long after its card came to the front (ms); a step waits a little longer. */
export const ALLOW_GUARD_MS = 500
const GUARD_MARGIN_MS = 100
/** On an approval card: wait until Allow once takes a press. Any other card answers at once. */
export async function allowReady(d) {
  if (await d.run('document.querySelector(' + show(HOOK.front + ' [data-fishball-deck-approval]') + ') !== null')) await d.frontAged(ALLOW_GUARD_MS + GUARD_MARGIN_MS)
}
/** Click each option label in turn on the front card. */
export async function pick(d, clicks) { for (const label of clicks) { await allowReady(d); await d.clickOn(HOOK.option(label)) } }
/**
 * Skip over typed text (the owner's confirmed decision, 2026-12-13): the first click only asks. Asserted before the
 * second click: exactly the Skip confirmation tooltip shows, the same card is still in front and nothing more was posted
 * (each a failure, never a timed-out poll's last state). Then the second click, while it shows, skips.
 */
export async function skipWithText(d) {
  const front = await frontKey(d)
  const posts = (await d.posts()).length
  await d.clickOn(HOOK.skip)
  const s = await until(d, (x) => x.tooltips.length > 0)
  assert.deepEqual(s.tooltips.map((tip) => tip.text), [WORDS.skipTooltip], 'the first Skip click shows its confirmation: ' + show(s.tooltips))
  assert.equal(s.deck?.front?.key ?? null, front, 'the first Skip click leaves the same card in front')
  assert.equal((await d.posts()).length, posts, 'the first Skip click posts nothing')
  await d.clickOn(HOOK.skip)
}
/** Act by 'press' and wait until the deck has moved on: the front is another card or the window is gone. */
export async function confirmBy(d, press) {
  const before = await frontKey(d)
  await press()
  return until(d, (s) => s.deck === null || (s.deck.front?.key ?? null) !== before)
}
/**
 * Send the refused card's answer again. A refusal (core answered no) is sent again by Enter. An uncertain result (no
 * answer, a 5xx: core may have stored it) is replayed with the identical body through the deck's Retry, which must
 * be offered (DESIGN "Round and retries", the wake-queue rewrite 32d4929de); wait until the deck has moved on.
 */
export async function sendAgain(d, uncertain) {
  if (!uncertain) return confirmBy(d, () => d.enter())
  const offered = await untilValue(() => d.run('document.querySelector(' + show(HOOK.answerRetry) + ') !== null'), Boolean)
  assert.equal(offered, true, 'an uncertain answer offers a Retry')
  return confirmBy(d, () => d.clickOn(HOOK.answerRetry))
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
// ------------------------------------------------------------------ switching and closing without the pager (UI-2/UI-3)
/** Page-side: a point of back card `key`'s own tab that is the top element there (its centre when visible), or null. */
export const TAB_SPOT = String(function tabSpot(key) {
  const layer = [...document.querySelectorAll('.fb-deck-layer.fb-deck-back')].find((el) => el.getAttribute('data-key') === key)
  const tab = layer?.querySelector('.fb-deck-tab')
  if (!tab) return null
  const r = tab.getBoundingClientRect()
  const mine = (x, y) => document.elementFromPoint(x, y)?.closest('.fb-deck-tab') === tab
  const c = { x: r.left + r.width / 2, y: r.top + r.height / 2 }
  if (mine(c.x, c.y)) return c
  for (let y = r.top + 1; y < r.bottom; y += 2) for (let x = r.left + 2; x < r.right; x += 8) if (mine(x, y)) return { x, y }
  return null
})
export const tabSpot = (d, key) => d.run('(' + TAB_SPOT + ')(' + JSON.stringify(key) + ')')
/** A reachable point of `key`'s back tab once it stopped moving (the same point twice in a row), or null. */
export async function steadyTabSpot(d, key, budget = POLL.budgetMs) {
  const end = Date.now() + budget
  let last = await tabSpot(d, key)
  while (Date.now() < end) {
    await sleep(POLL.everyMs * 2)
    const now = await tabSpot(d, key)
    if (now && last && show(now) === show(last)) return now
    last = now
  }
  return last
}
/** Click back card `key`'s tab (the remaining switch gesture, UI-2) and wait until it is the front; answers the state. */
export async function clickBackTab(d, key) {
  const p = await steadyTabSpot(d, key)
  assert.ok(p, 'precondition: the back tab of ' + key + ' is reachable: ' + show((await d.state()).deck?.backs))
  await d.click(p.x, p.y)
  return until(d, (s) => s.deck?.front?.key === key)
}
/** The next card to the front: a click on the tab of the card right behind the front (depth 1). */
export async function stepNext(d) {
  const s = await d.state()
  const next = s.deck?.backs?.find((b) => b.depth === 1)
  assert.ok(next, 'precondition: a card behind the front: ' + show(s.deck))
  return clickBackTab(d, next.key)
}
/** Bring `key` to the front by back-tab clicks (its own tab when drawn, else the deepest one's); answers the state. */
export async function switchTo(d, key, n = 8) {
  let s = await d.state()
  for (let i = 0; i < n && s.deck && s.deck.front?.key !== key; i++) {
    const back = s.deck.backs.find((b) => b.key === key) ?? s.deck.backs.at(-1)
    if (!back) break
    s = await clickBackTab(d, back.key)
  }
  assert.equal(s.deck?.front?.key, key, 'precondition: ' + key + ' is the front: ' + show(s.deck && [s.deck.front?.key, ...s.deck.backs.map((b) => b.key)]))
  return s
}
/**
 * Only the window's own bare boxes count here: the sheet, or the stack's empty tab band (the sheet has no head row
 * since the owner's 2026-12-13 review, so the stack can cover the whole sheet). A click through to the transcript is
 * not a window hit.
 */
export const OUTSIDE_SPOT = String(function outsideSpot() {
  const sheet = document.querySelector('[data-fishball-deck] section.fb-deck-sheet')
  if (!sheet) return null
  const stack = sheet.querySelector(':scope>.fb-deck-stack')
  const r = sheet.getBoundingClientRect()
  for (let y = Math.max(r.top, 0) + 2; y < Math.min(r.bottom, innerHeight); y += 4) {
    for (let x = r.left + 2; x < r.right; x += 8) {
      const hit = document.elementFromPoint(x, y)
      if (hit === sheet || hit === stack) return { x, y }
    }
  }
  return null
})
/**
 * Page-side: the centre of matching text above the cards (the stream notice or its retry), when that text is reachable.
 */
export const HEAD_SPOT = String(function headSpot(words) {
  const root = document.querySelector('[data-fishball-deck]')
  if (!root) return null
  const walk = document.createTreeWalker(root, NodeFilter.SHOW_TEXT)
  for (let n = walk.nextNode(); n; n = walk.nextNode()) {
    if (!words.some((w) => n.textContent.includes(w)) || n.parentElement.closest('.fb-deck-stack')) continue
    const range = document.createRange()
    range.selectNodeContents(n)
    const r = range.getBoundingClientRect()
    if (!r.width || !r.height) continue
    const p = { x: r.left + r.width / 2, y: r.top + r.height / 2 }
    const el = document.elementFromPoint(p.x, p.y)
    if (el && n.parentElement.contains(el)) return p
  }
  return null
})
/** A point outside the folder stack inside the open window (UI-3); asserts there is one. */
export async function outsideSpot(d) {
  const p = await d.run('(' + OUTSIDE_SPOT + ')()')
  assert.ok(p, 'precondition: a point of the window outside the cards: ' + show((await d.state()).deck?.box))
  return p
}
/** Close the window by a click outside the cards (UI-3) and wait until it is gone; answers the state. */
export async function closeDeck(d) {
  const p = await outsideSpot(d)
  await d.click(p.x, p.y)
  const s = await until(d, (x) => x.deck === null)
  assert.equal(s.deck, null, 'a click outside the cards closed the window')
  return s
}
// ------------------------------------------------------------------ undo / redo gestures on DSH's editor (M1, N-H3)
/**
 * Page-side: dispatch one gesture on DSH's editor and answer {prevented, reached}: whether it was default-prevented and
 * whether it reached the editor itself (a capture-phase stop on the composer card never lets it reach the target).
 * init.mod stands for the platform's Mod key (Meta on macOS, Control elsewhere).
 */
export const GESTURE = String(function gesture(seat, selector, type, init) {
  const editor = document.getElementById(seat).querySelector(selector)
  const mod = /Mac|iP(hone|ad|od)/.test(navigator.platform) ? 'metaKey' : 'ctrlKey'
  const options = { bubbles: true, cancelable: true, composed: true, ...init }
  if (options.mod) { delete options.mod; options[mod] = true }
  let reached = false
  const seen = () => { reached = true }
  editor.addEventListener(type, seen)
  const event = type === 'keydown' ? new KeyboardEvent(type, options) : new InputEvent(type, options)
  editor.dispatchEvent(event)
  editor.removeEventListener(type, seen)
  return { prevented: event.defaultPrevented, reached }
})
/** Page-side: a paste or a drop carrying `flavours` ({type: data}) and maybe a file, on DSH's editor; answers whether it was default-prevented. */
const TRANSFER = String(function transfer(selector, type, flavours, withFile) {
  const data = new DataTransfer()
  for (const [flavour, value] of Object.entries(flavours)) data.setData(flavour, value)
  if (withFile) data.items.add(new File(['fbtest'], 'fbtest.txt', { type: 'text/plain' }))
  const init = { bubbles: true, cancelable: true }
  const event = type === 'paste' ? new ClipboardEvent(type, { ...init, clipboardData: data }) : new DragEvent(type, { ...init, dataTransfer: data })
  document.querySelector(selector).dispatchEvent(event)
  return event.defaultPrevented
})
/** `type`: 'paste' or 'drop'. The stand-in editor inserts nothing itself: false means DSH's own editor would take it. */
export const transferTo = (d, type, flavours, withFile = false) => d.run('(' + TRANSFER + ')(' + [HOOK.dshInput, type, flavours, withFile].map(show).join(', ') + ')')
/** The undo and redo gestures [name, type, init], and a plain key that is neither. */
export const UNDO = Object.freeze([
  ['Mod+Z', 'keydown', { key: 'z', code: 'KeyZ', mod: true }],
  ['beforeinput historyUndo', 'beforeinput', { inputType: 'historyUndo' }],
])
export const REDO = Object.freeze([
  ['Mod+Shift+Z', 'keydown', { key: 'Z', code: 'KeyZ', mod: true, shiftKey: true }],
  ['Ctrl+Y', 'keydown', { key: 'y', code: 'KeyY', ctrlKey: true }],
  ['beforeinput historyRedo', 'beforeinput', { inputType: 'historyRedo' }],
])
export const PLAIN_KEY = Object.freeze([['z', 'keydown', { key: 'z', code: 'KeyZ' }]])
/** Dispatch one gesture [type, init] on this conversation's editor: answers {prevented, reached}. */
export const gestureOn = (d, type, init) => d.run('(' + GESTURE + ')(' + [DECK_LIVE.ids.composer, DECK_LIVE.composer.input, type, init].map((v) => JSON.stringify(v)).join(', ') + ')')
