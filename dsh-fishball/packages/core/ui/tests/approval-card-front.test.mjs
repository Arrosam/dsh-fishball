/**
 * Allow once is ignored for 500 ms after its card came to the front (the approval cards' contract D2, 2026-12-24), from the
 * contract alone, on the live deck page (./support/deck-live.mjs): a press meant for the card before never allows the next.
 * Technique: DT (how the card came to the front × mouse / Enter / Space), BVA (inside and past the 500 ms, never prolonged),
 * EP (everything else on the card, and every other card, takes a press at once), ST (Reject, then an early Allow once).
 * `inTime`: a press counts as early only while the page itself still says less than 500 ms after it; a slower run is repeated.
 */
import assert from 'node:assert/strict'
import { after } from 'node:test'
import { deckLive } from './support/deck-live.mjs'
import { HOOK, REVIEW, answerBody, deckFrame, entryKey, qCard, reviewCard, single } from './support/deck-cards.mjs'
import { ALLOW_GUARD_MS, QUIET_MS, assertPosts, bodiesOf, closeDeck, confirmBy, deckCase, pickedLabels, show, sleep, switchTo, until, untilValue } from './support/deck-steps.mjs'
import { ASKED, NOTE, PRESS, allow, allowBody, approvalCard, commandCard, faceOf, glyphs, nextCard, rejectBody, untilFace, visible } from './support/approval-card.mjs'

const live = deckLive()
after(() => live.stop())
/** Presses inside the guard (ms after the card came), the last one near its end; and one past it. */
const EARLY = Object.freeze([0, 200, 380])
const LATE_MS = ALLOW_GUARD_MS + 100
const TRIES = 4
const KEYS = Object.freeze({ Enter: { key: 'Enter', code: 'Enter', keyCode: 13, text: '\r' }, Space: { key: ' ', code: 'Space', keyCode: 32, text: ' ' } })
const byKey = (name) => async (d, selector) => {
  await d.run('(document.querySelector(' + show(selector) + ')?.focus({ preventScroll: true }), true)')
  await d.tab.press(KEYS[name])
}
const WAYS = Object.freeze({ mouse: (d, selector) => d.clickOn(selector), Enter: byKey('Enter'), Space: byKey('Space') })
class TooSlow extends Error {}
async function early(d, press, selector) {
  await press(d, selector)
  if (await d.frontAge() >= ALLOW_GUARD_MS) throw new TooSlow('the press was not inside the guard')
}
/** Run `row` on fresh pages until its early presses were early. */
async function inTime(row) {
  for (let i = 1; ; i++) {
    try { return await row() } catch (error) { if (!(error instanceof TooSlow) || i === TRIES) throw error }
  }
}
/** A page without motion showing `cards`, the window open unless `closed`. */
async function pageOf(t, cards, closed = false) {
  const d = await live.open(t)
  await d.reduceMotion()
  await d.deliver(deckFrame(cards))
  if (!closed) await d.openDeck()
  return d
}
const inFront = (d, card) => d.run('new Promise((done) => { const end = performance.now() + 3000; const tick = () => (deckProbe.front.key === ' + show(entryKey(card)) + ' || performance.now() > end ? done(true) : setTimeout(tick, 2)); tick() })')
/** How the card comes to the front: [row, opens the page and brings `card` there, the answers posted on the way]. */
const ARRIVALS = Object.freeze([
  ['the window opened', async (t, card) => { const d = await pageOf(t, [card, nextCard()], true); await d.clickOn(HOOK.toggle); return d }],
  ['the window closed and opened', async (t, card) => { const d = await pageOf(t, [card, nextCard()]); await closeDeck(d); await d.clickOn(HOOK.toggle); return d }],
  ['the approval before it withdrawn', async (t, card) => { const before = approvalCard({}, { askedAt: 1 }); const d = await pageOf(t, [before, card]); await d.frontAged(LATE_MS); await d.deliver(deckFrame([card])); return d }],
  ['the question before it answered', async (t, card) => { const d = await pageOf(t, [nextCard({ askedAt: 1 }), card]); await d.setDraft(NOTE); await d.enter(); return d }, 1],
  ['the card before it skipped', async (t, card) => { const d = await pageOf(t, [nextCard({ askedAt: 1 }), card]); await d.clickOn(PRESS.skip); return d }, 1],
  ['switched to', async (t, card) => { const d = await pageOf(t, [nextCard({ askedAt: 1 }), card]); await switchTo(d, entryKey(card)); return d }],
  ['left and switched back to', async (t, card) => { const other = nextCard(); const d = await pageOf(t, [card, other]); await switchTo(d, entryKey(other)); await switchTo(d, entryKey(card)); return d }],
  ['its send refused', async (t, card) => {
    const d = await pageOf(t, [card, nextCard()])
    await allow(d)
    await d.reply({ hold: true, status: 409, json: { ok: false, code: 'expired', reason: 'request-unreadable' } })
    await confirmBy(d, () => d.enter())
    await d.release()
    await d.reply({ status: 200, json: { ok: true } })
    return d
  }, 1],
])
for (const [row, arrive, posted = 0] of ARRIVALS) {
  for (const [way, press] of Object.entries(WAYS)) {
    deckCase('APPR-D2-DT-01', row + ', ' + way, 'D2 DT: ' + row + ', Allow once pressed at once and again (' + way + ') → nothing chosen, not later either, Enter posts nothing; pressed after ' + LATE_MS + ' ms → chosen and sent', async (t) => inTime(async () => {
      const card = approvalCard()
      const d = await arrive(t, card)
      await inFront(d, card)
      await early(d, press, PRESS.allow)
      await early(d, press, PRESS.allow)
      assert.deepEqual(pickedLabels(await d.state()), [], 'the early presses choose nothing')
      await d.enter()
      await d.frontAged(LATE_MS)
      await sleep(QUIET_MS)
      const s = await d.state()
      assert.deepEqual([s.deck?.front?.key, pickedLabels(s), visible(s.draft), (await bodiesOf(d)).length], [entryKey(card), [], '', posted], 'nor later, and Enter posts nothing')
      await press(d, PRESS.allow)
      assert.deepEqual(pickedLabels(await until(d, (x) => pickedLabels(x).length > 0)), [ASKED.allow], 'the late press')
      await confirmBy(d, () => d.enter())
      assert.deepEqual((await untilValue(() => bodiesOf(d), (all) => all.length > posted)).at(-1), allowBody(card))
    }))
  }
}
deckCase('APPR-D2-BVA-01', 'the 500 ms', 'D2 BVA: presses at ' + EARLY.join(', ') + ' ms, the same frame delivered between them → all ignored; one at ' + LATE_MS + ' ms is taken: neither a press nor a frame prolongs the guard', async (t) => inTime(async () => {
  const card = approvalCard()
  const others = [nextCard()]
  const d = await pageOf(t, [card, ...others], true)
  await d.clickOn(HOOK.toggle)
  await inFront(d, card)
  for (const at of EARLY) {
    await d.frontAged(at)
    await early(d, WAYS.mouse, PRESS.allow)
    assert.deepEqual(pickedLabels(await d.state()), [], at + ' ms')
    await d.deliver(deckFrame([card, ...others]))
  }
  await d.frontAged(LATE_MS)
  await WAYS.mouse(d, PRESS.allow)
  assert.ok(await d.frontAge() < LATE_MS + ALLOW_GUARD_MS, 'precondition: the late press came soon after')
  assert.deepEqual(pickedLabels(await until(d, (x) => pickedLabels(x).length > 0)), [ASKED.allow])
}))
deckCase('APPR-D2-ST-01', 'Reject, then an early Allow once', 'D2 ST: a reason typed and Reject chosen at once, Allow once pressed inside the guard → Reject and the reason stay; Enter → ONE POST of the rejection', async (t) => inTime(async () => {
  const card = approvalCard()
  const d = await pageOf(t, [card, nextCard()], true)
  await d.clickOn(HOOK.toggle)
  await inFront(d, card)
  await d.setDraft(NOTE)
  await early(d, WAYS.mouse, PRESS.reject)
  await early(d, WAYS.mouse, PRESS.allow)
  const s = await d.state()
  assert.deepEqual([pickedLabels(s), s.draft], [[ASKED.reject], NOTE])
  await confirmBy(d, () => d.enter())
  await assertPosts(d, [rejectBody(card, NOTE)], 'the rejection')
}))

// ============================================================================ everything else at once (EP)
const chosenIs = (label) => async (d) => assert.deepEqual(pickedLabels(await until(d, (x) => pickedLabels(x).length > 0)), [label])
const plainCard = () => qCard([single('q', 'FBTEST-AC which?', [ASKED.allow, ASKED.reject])])
/** [row, the card, what is pressed in turn, what then holds]. */
const AT_ONCE = Object.freeze([
  ['Reject', approvalCard, [PRESS.reject], chosenIs(ASKED.reject)],
  ['Skip', approvalCard, [PRESS.skip], async (d, card) => assertPosts(d, [answerBody(card, card.questions[0], [])], 'skipped')],
  ['Show all and the checkbox', () => commandCard(glyphs(300)), [PRESS.expand, PRESS.reviewed], async (d) => assert.equal((await untilFace(d, (face) => face.reviewed?.checked === true)).reviewed?.checked, true)],
  ['a question\'s "Allow once"', plainCard, [HOOK.option(ASKED.allow)], chosenIs(ASKED.allow)],
  ['a review\'s accepting option', () => reviewCard('fbtest-ac-front', 'FBTEST-AC'), [HOOK.option(REVIEW.option.final)], chosenIs(REVIEW.option.final)],
])
for (const [row, make, presses, holds] of AT_ONCE) {
  for (const [way, press] of Object.entries(WAYS)) {
    // Enter does not work a checkbox.
    if (way === 'Enter' && presses.includes(PRESS.reviewed)) continue
    deckCase('APPR-D2-EP-01', row + ', ' + way, 'D2 EP: ' + row + ' pressed (' + way + ') as soon as the card is in front → taken', async (t) => inTime(async () => {
      const card = make()
      const d = await pageOf(t, [card, nextCard()], true)
      await d.clickOn(HOOK.toggle)
      await inFront(d, card)
      const front = await faceOf(d)
      assert.equal(front?.key, entryKey(card), 'precondition: in front')
      for (const selector of presses) await (selector === PRESS.skip ? press(d, selector) : early(d, press, selector))
      await holds(d, card)
    }))
  }
}
