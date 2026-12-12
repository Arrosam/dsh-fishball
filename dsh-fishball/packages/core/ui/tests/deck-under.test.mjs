/**
 * The card frame under DSH's composer (the owner's rework item 3, 2026-12-12), black box in the live deck page
 * (./support/deck-live.mjs: DSH's composer card stand-in [data-composer-card] in the composer seat below the deck's dock
 * seat; `hideComposer` takes it away), from the requirements alone.
 * While a QUESTION card is expanded its frame reaches behind DSH's composer, so the composer reads as part of the card:
 * - the sheet carries data-fishball-deck-under and has padding-bottom 0;
 * - the card stack is calc(100% + 12px) of the sheet's content box wide, at most
 *   calc(var(--dsh-composer-card-max-width) + 12px), centred (the front card 16 − 6 = 10px from the sheet's sides wide,
 *   8 − 6 = 2px narrow, when not capped);
 * - the front card's body has no bottom border and square bottom corners;
 * - .fb-deck-under (aria-hidden, pointer-events none, data-fishball-deck-kind = the front card's kind) is drawn in the
 *   deck seat ([data-fishball-deck]) before the sheet: position absolute, top 0 of the seat, the stack's left and width,
 *   as tall as DSH's composer card's bottom edge + 6px, but never past the conversation scroll area's visible bottom
 *   (its top + clientTop + clientHeight; the lead's refinement, 2026-12-12: a frame reaching past it added scroll overflow);
 *   1px side and bottom borders in the card's kind-tinted edge colour,
 *   no top border, 14px bottom radii, transparent; DSH's composer card paints over it; it follows the composer card's
 *   growth;
 * - not drawn with a contributed (non-answerable) row in front, without a composer card, or with the window closed.
 * Techniques: EP (wide / narrow layout; card kinds; the not-drawn states), BVA (the max-width cap at content − 1 /
 * content / content + 1; the room below the composer card 0 / 5 / 6 / 7 / 20px against the 6px reach), ST (composer growth, the composer card taken away and back, open → closed → reopened).
 */
import assert from 'node:assert/strict'
import { after } from 'node:test'
import { DECK_LIVE, deckLive } from './support/deck-live.mjs'
import { HOOK, contributedRow, deckFrame, free, freeCards, qCard, reviewCard, single } from './support/deck-cards.mjs'
import { closeDeck, deckCase, openedWith, show, sleep, stepNext, until, untilValue } from './support/deck-steps.mjs'

const live = deckLive()
after(() => live.stop())
const opened = openedWith(live)

/** The requirement's numbers (CSS px) and the rows' tolerances. */
const UNDER = Object.freeze({
  outset: 6, below: 6, radius: '14px', border: '1px', sidePad: Object.freeze({ wide: 16, narrow: 8 }),
  width: Object.freeze({ wide: 760, narrow: 520 }), epsilon: 1, quietMs: 300,
  hook: '.fb-deck-under', maxVar: '--dsh-composer-card-max-width',
  /** Enough lines in DSH's draft to grow its composer card. */
  tallDraft: Array.from({ length: 6 }, (_x, i) => 'FBTEST line ' + (i + 1)).join('\n'),
})
const near = (a, b) => Math.abs(a - b) <= UNDER.epsilon
/** The frame's required bottom: DSH's composer card's bottom + 6px, capped at the scroll area's visible bottom (when there is one). */
const frameBottom = (m) => (m.visibleBottom === null ? m.card.bottom + UNDER.below : Math.min(m.card.bottom + UNDER.below, m.visibleBottom))

/** Page-side: the deck root, its sheet's content box, the stack, the front card and its body, the frame under and DSH's composer card. */
const MEASURE = String(function measure(p) {
  const root = document.querySelector(p.deck)
  if (!root) return null
  const rect = (el) => { if (!el) return null; const r = el.getBoundingClientRect(); return { left: r.left, top: r.top, right: r.right, bottom: r.bottom, width: r.width, height: r.height } }
  const sheet = root.querySelector(p.sheet)
  const ss = getComputedStyle(sheet)
  const padL = parseFloat(ss.paddingLeft)
  const padR = parseFloat(ss.paddingRight)
  const sheetBox = rect(sheet)
  const content = { left: sheetBox.left + parseFloat(ss.borderLeftWidth) + padL, width: sheet.clientWidth - padL - padR }
  const front = root.querySelector(p.front)
  const body = front?.querySelector(p.body)
  const bs = body && getComputedStyle(body)
  const under = root.querySelector(p.under)
  const us = under && getComputedStyle(under)
  const card = document.querySelector(p.card)
  const cardBox = rect(card)
  const area = root.closest('[data-conversation-scroll]')
  const visibleBottom = area ? area.getBoundingClientRect().top + area.clientTop + area.clientHeight : null
  const at = cardBox && document.elementFromPoint(cardBox.left + cardBox.width / 2, cardBox.top + cardBox.height / 2)
  return {
    root: rect(root), sheet: { box: sheetBox, under: sheet.hasAttribute('data-fishball-deck-under'), paddingBottom: ss.paddingBottom, padL, padR, content },
    stack: rect(root.querySelector(p.stack)),
    front: front && { box: rect(front), kind: front.getAttribute('data-fishball-deck-kind'), rows: front.querySelectorAll('[data-fbtest-row]').length },
    body: bs && { bottomWidth: bs.borderBottomStyle === 'none' ? '0px' : bs.borderBottomWidth, bottomLeft: bs.borderBottomLeftRadius, bottomRight: bs.borderBottomRightRadius, edge: bs.borderLeftColor },
    under: under && {
      box: rect(under), parentIsRoot: under.parentElement === root, beforeSheet: !!(under.compareDocumentPosition(sheet) & Node.DOCUMENT_POSITION_FOLLOWING),
      ariaHidden: under.getAttribute('aria-hidden'), kind: under.getAttribute('data-fishball-deck-kind'),
      position: us.position, pointerEvents: us.pointerEvents, background: us.backgroundColor,
      borders: { top: us.borderTopStyle === 'none' ? '0px' : us.borderTopWidth, left: us.borderLeftWidth, right: us.borderRightWidth, bottom: us.borderBottomWidth },
      colours: { left: us.borderLeftColor, right: us.borderRightColor, bottom: us.borderBottomColor },
      radii: { bottomLeft: us.borderBottomLeftRadius, bottomRight: us.borderBottomRightRadius },
    },
    card: cardBox, cardOnTop: !!(at && card.contains(at)), visibleBottom,
  }
})
const PROBE = Object.freeze({ deck: HOOK.deck, sheet: HOOK.sheet, stack: HOOK.stack, front: HOOK.front, body: HOOK.body, under: UNDER.hook, card: '#' + DECK_LIVE.ids.composer + ' ' + DECK_LIVE.composer.card })
const measure = (d) => d.run('(' + MEASURE + ')(' + show(PROBE) + ')')
/** The page's measurement once the window stopped moving (the same twice in a row). */
async function steady(d, budget = 2000) {
  const end = Date.now() + budget
  let last = await measure(d)
  while (Date.now() < end) { await sleep(60); const now = await measure(d); if (show(now) === show(last)) return now; last = now }
  return last
}
/** A window 'resize' event (one of the window's re-measure triggers). */
const windowResize = (d) => d.run('(window.dispatchEvent(new Event("resize")), true)')
/**
 * Set custom properties on the conversation column (DSH's composer variables), px. DSH's variables are constants of its
 * layout; a change while the window is open is followed by a window resize, as a layout change on DSH's page would be.
 */
const setVars = async (d, vars) => { await d.run('(() => { const c = document.getElementById(' + show(DECK_LIVE.ids.scroll) + '); for (const [k, v] of Object.entries(' + show(vars) + ')) c.style.setProperty(k, v + "px"); return true })()'); await windowResize(d); await d.settle() }

/** Assert the whole item-3 look of an expanded question card (stack width `stackWidth`). */
function assertUnder(m, stackWidth, note) {
  assert.ok(m?.under, note + ': the frame under DSH\'s composer is drawn: ' + show(m))
  assert.equal(m.sheet.under, true, note + ': the sheet carries data-fishball-deck-under')
  assert.equal(m.sheet.paddingBottom, '0px', note + ': the sheet\'s padding-bottom')
  assert.ok(near(m.stack.width, stackWidth), note + ': the stack is ' + m.stack.width + 'px, not ' + stackWidth + 'px: ' + show({ content: m.sheet.content, stack: m.stack }))
  const centre = m.sheet.content.left + m.sheet.content.width / 2
  assert.ok(near(m.stack.left + m.stack.width / 2, centre), note + ': the stack is centred on the sheet\'s content box: ' + show({ content: m.sheet.content, stack: m.stack }))
  assert.deepEqual([m.body.bottomWidth, m.body.bottomLeft, m.body.bottomRight], ['0px', '0px', '0px'], note + ': the front body has no bottom border and square bottom corners')
  const u = m.under
  assert.equal(u.parentIsRoot, true, note + ': drawn in the deck seat ([data-fishball-deck])')
  assert.equal(u.beforeSheet, true, note + ': before the sheet')
  assert.equal(u.ariaHidden, 'true')
  assert.equal(u.pointerEvents, 'none')
  assert.equal(u.position, 'absolute')
  assert.equal(u.kind, m.front.kind, note + ': its kind is the front card\'s')
  assert.ok(near(u.box.top, m.root.top), note + ': top 0 of the seat: ' + show({ under: u.box, root: m.root }))
  assert.ok(near(u.box.left, m.stack.left) && near(u.box.width, m.stack.width), note + ': the stack\'s left and width: ' + show({ under: u.box, stack: m.stack }))
  assert.ok(near(u.box.bottom, frameBottom(m)), note + ': its bottom is min(DSH\'s composer card\'s bottom + ' + UNDER.below + 'px, the scroll area\'s visible bottom): ' + show({ under: u.box, card: m.card, visibleBottom: m.visibleBottom }))
  assert.deepEqual(u.borders, { top: '0px', left: UNDER.border, right: UNDER.border, bottom: UNDER.border }, note + ': 1px side and bottom borders, no top border')
  assert.deepEqual(u.colours, { left: m.body.edge, right: m.body.edge, bottom: m.body.edge }, note + ': the card\'s kind-tinted edge colour')
  assert.deepEqual(u.radii, { bottomLeft: UNDER.radius, bottomRight: UNDER.radius })
  assert.ok(/rgba\(0, 0, 0, 0\)|transparent/.test(u.background), note + ': a transparent background: ' + u.background)
  assert.equal(m.cardOnTop, true, note + ': DSH\'s composer card paints over the frame')
}

// ============================================================================ EP the wide and the narrow layout
for (const [layout, width] of Object.entries(UNDER.width)) {
  deckCase('DECK-UNDER-EP-01', layout + ' ' + width + 'px', 'Item 3 (' + layout + ', a ' + width + 'px column): a question card expanded → the sheet marked data-fishball-deck-under with no bottom padding; the stack 12px wider than the sheet\'s content box and centred, the front card ' + (UNDER.sidePad[layout] - UNDER.outset) + 'px from the sheet\'s sides; the front body square at the bottom without a bottom border; the frame under DSH\'s composer drawn as required', async (t) => {
    const d = await opened(t, deckFrame(freeCards(3, 'FBTEST-UNDER')), { width })
    const m = await steady(d)
    t.diagnostic(show(m))
    assert.equal(m.sheet.padL, UNDER.sidePad[layout], 'precondition: the ' + layout + ' side padding')
    assertUnder(m, m.sheet.content.width + 2 * UNDER.outset, layout)
    const inset = UNDER.sidePad[layout] - UNDER.outset
    assert.ok(near(m.front.box.left - m.sheet.box.left, inset), 'the front card ' + (m.front.box.left - m.sheet.box.left) + 'px from the sheet\'s left, not ' + inset)
    assert.ok(near(m.sheet.box.left + m.sheet.box.width - m.front.box.right - (m.sheet.box.width - m.sheet.content.width - m.sheet.padL - m.sheet.padR), inset), 'the front card ' + inset + 'px from the sheet\'s right: ' + show({ sheet: m.sheet, front: m.front.box }))
  })
}

// ============================================================================ BVA the composer card's max width caps the stack
for (const [row, delta] of [['cap below the content', -1], ['cap at the content', 0], ['cap above the content', 1]]) {
  deckCase('DECK-UNDER-BVA-01', row, 'Item 3: ' + UNDER.maxVar + ' = the sheet\'s content width ' + (delta < 0 ? '− 1' : delta > 0 ? '+ 1' : '') + 'px → the stack is min(content + 12, cap + 12)px wide, centred, and the frame under follows its left and width', async (t) => {
    const d = await opened(t, deckFrame(freeCards(2, 'FBTEST-UNDER-CAP')), { width: UNDER.width.wide })
    const before = await steady(d)
    const cap = Math.round(before.sheet.content.width) + delta
    await setVars(d, { [UNDER.maxVar]: cap })
    const m = await steady(d)
    const want = Math.min(m.sheet.content.width + 2 * UNDER.outset, cap + 2 * UNDER.outset)
    assertUnder(m, want, row)
  })
}
deckCase('DECK-UNDER-BVA-02', 'a narrow cap', 'Item 3: ' + UNDER.maxVar + ' far below the content (400px at a 760px column) → the stack and the frame under are 412px wide and centred', async (t) => {
  const d = await opened(t, deckFrame(freeCards(2, 'FBTEST-UNDER-CAP')), { width: UNDER.width.wide })
  const cap = 400
  await setVars(d, { [UNDER.maxVar]: cap })
  assertUnder(await steady(d), cap + 2 * UNDER.outset, 'capped')
})

// ============================================================================ BVA the room below the composer card (the visible-bottom cap)
for (const room of [0, 5, 6, 7, 20]) {
  const capped = room < UNDER.below
  deckCase('DECK-UNDER-BVA-03', 'room ' + room + 'px', 'Item 3 (the lead\'s refinement, 2026-12-12): ' + room + 'px of the scroll area below DSH\'s composer card (its padding-bottom) → the frame under ends ' + (capped ? 'at the scroll area\'s visible bottom (the 6px reach would pass it)' : 'at the composer card\'s bottom + 6px'), async (t) => {
    const d = await live.open(t, { width: UNDER.width.wide })
    await d.run('(document.getElementById(' + show(DECK_LIVE.ids.scroll) + ').style.paddingBottom = ' + show(room + 'px') + ', true)')
    await d.deliver(deckFrame(freeCards(2, 'FBTEST-UNDER-ROOM')))
    await d.openDeck()
    const m = await steady(d)
    assert.ok(near(m.visibleBottom - m.card.bottom, room), 'precondition: ' + room + 'px below the composer card: ' + show({ card: m.card, visibleBottom: m.visibleBottom }))
    assertUnder(m, m.sheet.content.width + 2 * UNDER.outset, 'room ' + room)
    assert.ok(near(m.under.box.bottom, capped ? m.visibleBottom : m.card.bottom + UNDER.below), 'the frame\'s bottom ' + m.under.box.bottom + ': ' + show({ card: m.card.bottom, visibleBottom: m.visibleBottom }))
  })
}

// ============================================================================ EP the card kinds
const KINDS = Object.freeze([
  ['a question card with options', () => qCard([single('q', 'FBTEST-UNDER which?', ['North', 'South'])])],
  ['an approval card', () => qCard([single('q', 'FBTEST-UNDER deploy?', [{ label: '批准', approve: true }, '拒绝'])])],
  ['a review card', () => reviewCard('fbtest-under-review', 'FBTEST-UNDER review')],
])
for (const [row, make] of KINDS) {
  deckCase('DECK-UNDER-EP-02', row, 'Item 3: ' + row + ' expanded → the frame under carries its kind (data-fishball-deck-kind) and its edge colour', async (t) => {
    const d = await opened(t, deckFrame([make(), qCard([free('q', 'FBTEST-UNDER other?')])]), { width: UNDER.width.wide })
    const m = await steady(d)
    assert.ok(m.front.kind, 'precondition: the front card has a kind: ' + show(m.front))
    assertUnder(m, m.sheet.content.width + 2 * UNDER.outset, row)
  })
}

// ============================================================================ EP / ST not drawn
deckCase('DECK-UNDER-EP-03', 'a row in front', 'Item 3: a contributed (non-answerable) row brought to the front → no frame under DSH\'s composer; a question card back in front → drawn again', async (t) => {
  const d = await opened(t, deckFrame(freeCards(1, 'FBTEST-UNDER-ROW'), [contributedRow('fbtest-under-row', 'FBTEST-UNDER row')]), { width: UNDER.width.wide, rowSlot: true })
  assert.ok((await steady(d)).under, 'precondition: drawn for the question card')
  let s = await stepNext(d)
  assert.equal(s.deck.front.rows.length, 1, 'precondition: the row in front: ' + show(s.deck.front))
  const m = await steady(d)
  assert.equal(m.under, null, 'no frame under with the row in front: ' + show(m.under))
  s = await stepNext(d)
  assert.equal(s.deck.front.rows.length, 0)
  assertUnder(await steady(d), (await measure(d)).sheet.content.width + 2 * UNDER.outset, 'the question card again')
})
deckCase('DECK-UNDER-ST-01', 'closed and reopened', 'Item 3: the window closed (a click outside) → no frame under anywhere; reopened → drawn again', async (t) => {
  const d = await opened(t, deckFrame(freeCards(2, 'FBTEST-UNDER-CLOSE')), { width: UNDER.width.wide })
  assert.ok((await steady(d)).under, 'precondition: drawn while open')
  await closeDeck(d)
  await sleep(UNDER.quietMs)
  assert.equal(await d.run('document.querySelectorAll(' + show(UNDER.hook) + ').length'), 0, 'no frame under while closed')
  await d.openDeck()
  const m = await steady(d)
  assertUnder(m, m.sheet.content.width + 2 * UNDER.outset, 'reopened')
})
// The requirement names no trigger for a composer card that leaves while the window is open, so the row fires the
// window's resize (one of the window's re-measure triggers) after taking the card away, and again after bringing it back.
deckCase('DECK-UNDER-ST-02', 'no composer card', 'Item 3: DSH\'s composer card taken away while a question card is expanded (then a window resize) → no frame under; the composer card back → drawn again, reaching its bottom + 6px', async (t) => {
  const d = await opened(t, deckFrame(freeCards(2, 'FBTEST-UNDER-NOCARD')), { width: UNDER.width.wide })
  assert.ok((await steady(d)).under, 'precondition: drawn with the composer card')
  await d.hideComposer(true)
  await windowResize(d)
  const gone = await untilValue(() => measure(d), (m) => m?.under === null)
  assert.equal(gone.card, null, 'precondition: no composer card')
  assert.equal(gone.under, null, 'no frame under without a composer card: ' + show(gone.under))
  await d.hideComposer(false)
  await windowResize(d)
  const back = await untilValue(() => measure(d), (m) => !!m?.under && !!m.card && near(m.under.box.bottom, frameBottom(m)) && near(m.under.box.left, m.stack.left) && near(m.under.box.width, m.stack.width))
  assertUnder(back, back.sheet.content.width + 2 * UNDER.outset, 'the composer card back')
})
deckCase('DECK-UNDER-ST-03', 'no composer card on open', 'Item 3: no composer card when the window opens → no frame under', async (t) => {
  const d = await live.open(t, { width: UNDER.width.wide })
  await d.deliver(deckFrame(freeCards(2, 'FBTEST-UNDER-NOCARD')))
  await d.hideComposer(true)
  await d.openDeck()
  await sleep(UNDER.quietMs)
  const m = await measure(d)
  assert.ok(m, 'precondition: the window is open')
  assert.equal(m.under, null, 'no frame under: ' + show(m.under))
})

// ============================================================================ ST the composer card grows
deckCase('DECK-UNDER-ST-04', 'composer grows', 'Item 3: DSH\'s composer card grows (a draft of several lines) → the frame under is re-measured to its new bottom + 6px, DSH\'s composer card still on top; shrinks back (an empty draft) → follows again', async (t) => {
  const d = await opened(t, deckFrame(freeCards(2, 'FBTEST-UNDER-GROW')), { width: UNDER.width.wide })
  const first = await steady(d)
  assertUnder(first, first.sheet.content.width + 2 * UNDER.outset, 'on open')
  await d.setDraft(UNDER.tallDraft)
  const grown = await untilValue(() => measure(d), (m) => m.card.height > first.card.height + UNDER.epsilon && near(m.under.box.bottom, frameBottom(m)) && near(m.under.box.top, m.root.top))
  assert.ok(grown.card.height > first.card.height, 'precondition: the composer card grew: ' + show({ first: first.card, grown: grown.card }))
  assertUnder(grown, grown.sheet.content.width + 2 * UNDER.outset, 'grown')
  assert.ok(grown.under.box.bottom - grown.card.top > first.under.box.bottom - first.card.top, 'the frame reaches further down the grown card: ' + show({ first: [first.under.box, first.card], grown: [grown.under.box, grown.card] }))
  await d.setDraft('')
  const shrunk = await untilValue(() => measure(d), (m) => near(m.card.height, first.card.height) && near(m.under.box.bottom, frameBottom(m)) && near(m.under.box.top, m.root.top))
  assertUnder(shrunk, shrunk.sheet.content.width + 2 * UNDER.outset, 'shrunk back')
})
