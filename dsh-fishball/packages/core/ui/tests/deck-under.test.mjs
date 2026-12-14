/**
 * The card frame under DSH's composer (the owner's rework item 3, 2026-12-12), black box in the live deck page
 * (./support/deck-live.mjs: DSH's composer card stand-in [data-composer-card] in the composer seat below the deck's dock
 * seat; `hideComposer` takes it away), from the requirements alone.
 * While a QUESTION card is expanded its frame reaches behind DSH's composer, so the composer reads as part of the card:
 * - the sheet carries data-fishball-deck-under and has padding-bottom 0;
 * - M3 (the audit fixes, 2026-12-12): the card stack is MEASURED from DSH's composer card: its left edge = the composer
 *   card's left − 6px and its width = the composer card's width + 12px (whole px), whatever the sheet's padding, the
 *   --dsh-composer-card-max-width variable or where the composer card sits (the front card's left edge with it);
 * - M4: crossing the 600px narrow breakpoint (the sheet's side padding 16px ↔ 8px) while a question card is expanded
 *   re-measures: the relation holds after the crossing in both directions;
 * - the front card's body has no bottom border and square bottom corners;
 * - .fb-deck-under (aria-hidden, pointer-events none, data-fishball-deck-kind = the front card's kind) is drawn in the
 *   deck seat ([data-fishball-deck]) before the sheet: position absolute, at the seat's base (the deck root's bottom:
 *   while open the root keeps only the Sleeve's hidden origin bar in flow), the stack's left and width,
 *   as tall as DSH's composer card's bottom edge + 6px, but never past the conversation scroll area's visible bottom
 *   (its top + clientTop + clientHeight; the lead's refinement, 2026-12-12: a frame reaching past it added scroll overflow);
 *   since the Sleeve (3f4bc8f27, DESIGN "Show the deck") one closed SVG contour: a 1px outline in the card's kind-tinted
 *   edge colour, filled with the card's surface; DSH's composer card paints over it; it follows the composer card's
 *   growth;
 * - drawn too with a contributed (non-answerable) row in front (the contour encloses the composer even under contributed
 *   review rows); not drawn without a composer card, or with the window closed.
 * Techniques: EP (wide / narrow layout; where the composer card sits: centred under DSH's cap, offset left / right,
 * narrower / wider than the sheet's content; card kinds; the not-drawn states), BVA (a centred composer card at the
 * sheet's content width − 1 / ± 0 / + 1; the cap variable far below the composer card; the room below the composer
 * card 0 / 5 / 6 / 7 / 20px against the 6px reach), ST (composer growth, the composer card taken away and back,
 * open → closed → reopened, 600 → 599 → 600px across the narrow breakpoint).
 * The harness's composer card spans the whole column unless a row places it (a style rule on the stand-in, set before
 * the window opens so that the deck measures it on open).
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
  outset: 6, below: 6, border: '1px', sidePad: Object.freeze({ wide: 16, narrow: 8 }),
  width: Object.freeze({ wide: 760, narrow: 520 }), epsilon: 1, quietMs: 300,
  /** M4: the narrow breakpoint's last narrow and first wide column width. */
  breakpoint: Object.freeze({ narrow: 599, wide: 600 }),
  /** The id of the row's style rule placing DSH's composer card stand-in. */
  placeStyle: 'fbtest-composer-place',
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
  // One colour notation for comparing (computed colours may be rgb() or color-mix results): its canvas RGBA.
  const ctx = document.createElement('canvas').getContext('2d')
  const rgba = (colour) => { ctx.clearRect(0, 0, 1, 1); ctx.fillStyle = colour; ctx.fillRect(0, 0, 1, 1); return [...ctx.getImageData(0, 0, 1, 1).data].join(',') }
  // The front card's own kind edge and surface (its --fb-edge / --fb-surf), resolved in its context.
  const resolved = (variable) => { if (!front) return null; const el = document.createElement('i'); el.style.color = 'var(' + variable + ')'; front.append(el); const c = getComputedStyle(el).color; el.remove(); return rgba(c) }
  const outline = under?.querySelector('path')
  const os = outline && getComputedStyle(outline)
  return {
    root: rect(root), sheet: { box: sheetBox, under: sheet.hasAttribute('data-fishball-deck-under'), paddingBottom: ss.paddingBottom, padL, padR, content },
    stack: rect(root.querySelector(p.stack)),
    front: front && { box: rect(front), kind: front.getAttribute('data-fishball-deck-kind'), rows: front.querySelectorAll('[data-fbtest-row]').length },
    body: bs && { bottomWidth: bs.borderBottomStyle === 'none' ? '0px' : bs.borderBottomWidth, bottomLeft: bs.borderBottomLeftRadius, bottomRight: bs.borderBottomRightRadius },
    under: under && {
      box: rect(under), parentIsRoot: under.parentElement === root, beforeSheet: !!(under.compareDocumentPosition(sheet) & Node.DOCUMENT_POSITION_FOLLOWING),
      ariaHidden: under.getAttribute('aria-hidden'), kind: under.getAttribute('data-fishball-deck-kind'),
      position: us.position, pointerEvents: us.pointerEvents, tag: under.tagName.toLowerCase(),
      outline: os && { stroke: rgba(os.stroke), strokeWidth: os.strokeWidth, fill: rgba(os.fill) },
      edge: resolved('--fb-edge'), surface: resolved('--fb-surf'),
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

/**
 * Place DSH's composer card stand-in by a style rule ('css': declarations, e.g. 'width:500px;margin-left:40px'), or
 * back to the whole column ('').
 */
const placeComposer = (d, css) => d.run('(() => { let s = document.getElementById(' + show(UNDER.placeStyle) + '); if (!s) { s = document.createElement("style"); s.id = ' + show(UNDER.placeStyle) + '; document.head.append(s) } s.textContent = ' + show(css ? PROBE.card + '{box-sizing:border-box;' + css + '}' : '') + '; return true })()')
/** M3: the stack's required left and width, measured from DSH's composer card. */
const stackOf = (m) => ({ left: m.card.left - UNDER.outset, width: m.card.width + 2 * UNDER.outset })
/** Whether the stack and the frame under follow the composer card (M3). */
const follows = (m) => !!m?.under && !!m.card && near(m.stack.left, stackOf(m).left) && near(m.stack.width, stackOf(m).width) && near(m.under.box.left, m.stack.left) && near(m.under.box.width, m.stack.width)
/** Assert the whole item-3 look of an expanded question card, its stack measured from DSH's composer card (M3). */
function assertUnder(m, note) {
  assert.ok(m?.under, note + ': the frame under DSH\'s composer is drawn: ' + show(m))
  assert.equal(m.sheet.under, true, note + ': the sheet carries data-fishball-deck-under')
  assert.equal(m.sheet.paddingBottom, '0px', note + ': the sheet\'s padding-bottom')
  const want = stackOf(m)
  assert.ok(near(m.stack.left, want.left) && near(m.stack.width, want.width), note + ': the stack at ' + show([m.stack.left, m.stack.width]) + ', not the composer card\'s left − 6 / width + 12 ' + show([want.left, want.width]) + ': ' + show({ card: m.card, content: m.sheet.content }))
  assert.ok(near(m.front.box.left, want.left), note + ': the front card\'s left edge ' + m.front.box.left + ' is the composer card\'s left − 6 (' + want.left + ')')
  assert.deepEqual([m.body.bottomWidth, m.body.bottomLeft, m.body.bottomRight], ['0px', '0px', '0px'], note + ': the front body has no bottom border and square bottom corners')
  const u = m.under
  assert.equal(u.parentIsRoot, true, note + ': drawn in the deck seat ([data-fishball-deck])')
  assert.equal(u.beforeSheet, true, note + ': before the sheet')
  assert.equal(u.ariaHidden, 'true')
  assert.equal(u.pointerEvents, 'none')
  assert.equal(u.position, 'absolute')
  assert.equal(u.kind, m.front.kind, note + ': its kind is the front card\'s')
  assert.ok(near(u.box.top, m.root.bottom), note + ': at the seat\'s base: ' + show({ under: u.box, root: m.root }))
  assert.ok(near(u.box.left, m.stack.left) && near(u.box.width, m.stack.width), note + ': the stack\'s left and width: ' + show({ under: u.box, stack: m.stack }))
  assert.ok(near(u.box.bottom, frameBottom(m)), note + ': its bottom is min(DSH\'s composer card\'s bottom + ' + UNDER.below + 'px, the scroll area\'s visible bottom): ' + show({ under: u.box, card: m.card, visibleBottom: m.visibleBottom }))
  // The Sleeve (3f4bc8f27, DESIGN "Show the deck"): one closed SVG contour, not a lines-only box. At rest its outline is
  // drawn 1px in the card's kind-tinted edge colour and filled with the card's surface, so the card reads as one shape
  // around DSH's composer (which still paints over it, below).
  assert.equal(u.tag, 'svg', note + ': the frame is the Sleeve\'s SVG contour')
  assert.ok(u.outline, note + ': the contour has an outline path')
  assert.equal(u.outline.strokeWidth, UNDER.border, note + ': a 1px outline')
  assert.equal(u.outline.stroke, u.edge, note + ': the card\'s kind-tinted edge colour: ' + show(u))
  assert.equal(u.outline.fill, u.surface, note + ': filled with the card\'s surface: ' + show(u))
  assert.equal(m.cardOnTop, true, note + ': DSH\'s composer card paints over the frame')
}

// ============================================================================ EP the wide and the narrow layout
for (const [layout, width] of Object.entries(UNDER.width)) {
  deckCase('DECK-UNDER-EP-01', layout + ' ' + width + 'px', 'Item 3 / M3 (' + layout + ', a ' + width + 'px column, DSH\'s composer card across the whole column): a question card expanded → the sheet marked data-fishball-deck-under with no bottom padding; the stack and the front card at the composer card\'s left − 6px, the composer card\'s width + 12px wide (' + (width + 2 * UNDER.outset) + 'px at −6), whatever the sheet\'s ' + UNDER.sidePad[layout] + 'px side padding; the front body square at the bottom without a bottom border; the frame under DSH\'s composer drawn as required', async (t) => {
    const d = await opened(t, deckFrame(freeCards(3, 'FBTEST-UNDER')), { width })
    const m = await steady(d)
    t.diagnostic(show(m))
    assert.equal(m.sheet.padL, UNDER.sidePad[layout], 'precondition: the ' + layout + ' side padding')
    assert.ok(near(m.card.width, width), 'precondition: the composer card spans the ' + width + 'px column: ' + show(m.card))
    assertUnder(m, layout)
  })
}

// ============================================================================ EP where DSH's composer card sits (M3)
/** [row, column width, the composer card's placement (CSS declarations)]: centred or not, narrower or wider than the sheet's content. */
const PLACES = Object.freeze([
  ['DSH\'s cap (600px), centred', UNDER.width.wide, 'max-width:600px;margin-left:auto;margin-right:auto'],
  ['narrower, at the column\'s left', UNDER.width.wide, 'width:500px;margin-left:0'],
  ['narrower, at the column\'s right', UNDER.width.wide, 'width:500px;margin-left:auto'],
  ['narrower, off centre', UNDER.width.wide, 'width:400px;margin-left:100px'],
  ['wider than the content, off centre', UNDER.width.wide, 'width:744px;margin-left:4px'],
  ['narrow column, off centre', UNDER.width.narrow, 'width:300px;margin-left:150px'],
])
for (const [row, width, css] of PLACES) {
  deckCase('DECK-UNDER-EP-04', row, 'M3: a ' + width + 'px column, DSH\'s composer card placed ' + row + ' (' + css + ') before the window opens → the stack, the front card and the frame under follow the composer card (its left − 6px, its width + 12px), not the sheet\'s content box', async (t) => {
    const d = await live.open(t, { width })
    await d.deliver(deckFrame(freeCards(2, 'FBTEST-UNDER-PLACE')))
    await placeComposer(d, css)
    await d.openDeck()
    const m = await steady(d)
    t.diagnostic(show({ card: m.card, content: m.sheet.content, stack: m.stack }))
    assertUnder(m, row)
  })
}

// ============================================================================ BVA the composer card's width around the sheet's content (M3)
for (const [row, delta] of [['content − 1', -1], ['content', 0], ['content + 1', 1]]) {
  deckCase('DECK-UNDER-BVA-01', row, 'M3: DSH\'s composer card centred and as wide as the sheet\'s content box ' + (delta < 0 ? '− 1' : delta > 0 ? '+ 1' : '') + 'px (placed, then the window reopened) → the stack and the frame under are the composer card\'s width + 12px at its left − 6px', async (t) => {
    const d = await opened(t, deckFrame(freeCards(2, 'FBTEST-UNDER-CAP')), { width: UNDER.width.wide })
    const content = Math.round((await steady(d)).sheet.content.width)
    await closeDeck(d)
    await placeComposer(d, 'width:' + (content + delta) + 'px;margin-left:auto;margin-right:auto')
    await d.openDeck()
    const m = await steady(d)
    assert.ok(near(m.card.width, content + delta), 'precondition: the composer card ' + (content + delta) + 'px: ' + show(m.card))
    assertUnder(m, row)
  })
}
deckCase('DECK-UNDER-BVA-02', 'the cap variable alone', 'M3: ' + UNDER.maxVar + ' far below the content (400px at a 760px column) while DSH\'s composer card still spans the column → the stack and the frame under follow the composer card (772px at −6), not the variable', async (t) => {
  const d = await live.open(t, { width: UNDER.width.wide })
  await d.deliver(deckFrame(freeCards(2, 'FBTEST-UNDER-CAP')))
  await setVars(d, { [UNDER.maxVar]: 400 })
  await d.openDeck()
  const m = await steady(d)
  assert.ok(near(m.card.width, UNDER.width.wide), 'precondition: the composer card spans the column: ' + show(m.card))
  assertUnder(m, 'the cap variable alone')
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
    assertUnder(m, 'room ' + room)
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
    assertUnder(m, row)
  })
}

// ============================================================================ EP / ST not drawn
deckCase('DECK-UNDER-EP-03', 'a row in front', 'Sleeve (DESIGN "Show the deck": the contour encloses the composer even under contributed review rows): a contributed (non-answerable) row brought to the front → the frame under DSH\'s composer stays drawn, with the row\'s kind, at the seat\'s base; a question card back in front → drawn as required', async (t) => {
  const d = await opened(t, deckFrame(freeCards(1, 'FBTEST-UNDER-ROW'), [contributedRow('fbtest-under-row', 'FBTEST-UNDER row')]), { width: UNDER.width.wide, rowSlot: true })
  assert.ok((await steady(d)).under, 'precondition: drawn for the question card')
  let s = await stepNext(d)
  assert.equal(s.deck.front.rows.length, 1, 'precondition: the row in front: ' + show(s.deck.front))
  const m = await steady(d)
  assert.ok(m.under, 'the frame under stays drawn with the row in front')
  assert.equal(m.under.kind, m.front.kind, 'its kind is the row\'s: ' + show({ under: m.under.kind, front: m.front.kind }))
  assert.ok(near(m.under.box.top, m.root.bottom), 'at the seat\'s base: ' + show({ under: m.under.box, root: m.root }))
  s = await stepNext(d)
  assert.equal(s.deck.front.rows.length, 0)
  assertUnder(await steady(d), 'the question card again')
})
deckCase('DECK-UNDER-ST-01', 'closed and reopened', 'Item 3: the window closed (a click outside) → no frame under anywhere; reopened → drawn again', async (t) => {
  const d = await opened(t, deckFrame(freeCards(2, 'FBTEST-UNDER-CLOSE')), { width: UNDER.width.wide })
  assert.ok((await steady(d)).under, 'precondition: drawn while open')
  await closeDeck(d)
  await sleep(UNDER.quietMs)
  assert.equal(await d.run('document.querySelectorAll(' + show(UNDER.hook) + ').length'), 0, 'no frame under while closed')
  await d.openDeck()
  const m = await steady(d)
  assertUnder(m, 'reopened')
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
  const back = await untilValue(() => measure(d), (m) => follows(m) && near(m.under.box.bottom, frameBottom(m)))
  assertUnder(back, 'the composer card back')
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
  assertUnder(first, 'on open')
  await d.setDraft(UNDER.tallDraft)
  const grown = await untilValue(() => measure(d), (m) => m.card.height > first.card.height + UNDER.epsilon && near(m.under.box.bottom, frameBottom(m)) && near(m.under.box.top, m.root.bottom))
  assert.ok(grown.card.height > first.card.height, 'precondition: the composer card grew: ' + show({ first: first.card, grown: grown.card }))
  assertUnder(grown, 'grown')
  assert.ok(grown.under.box.bottom - grown.card.top > first.under.box.bottom - first.card.top, 'the frame reaches further down the grown card: ' + show({ first: [first.under.box, first.card], grown: [grown.under.box, grown.card] }))
  await d.setDraft('')
  const shrunk = await untilValue(() => measure(d), (m) => near(m.card.height, first.card.height) && near(m.under.box.bottom, frameBottom(m)) && near(m.under.box.top, m.root.bottom))
  assertUnder(shrunk, 'shrunk back')
})
// ============================================================================ ST across the narrow breakpoint (M4)
deckCase('DECK-UNDER-ST-05', '600 → 599 → 600', 'M4: a ' + UNDER.breakpoint.wide + 'px column, DSH\'s composer card 500px wide at 40px from the column\'s left (unchanged by the column\'s width); a question card expanded → the stack and the frame under follow it; the column narrowed to ' + UNDER.breakpoint.narrow + 'px (the sheet\'s side padding ' + UNDER.sidePad.wide + ' → ' + UNDER.sidePad.narrow + 'px, nothing else resized) → re-measured: still the composer card\'s left − 6 / width + 12; widened back to ' + UNDER.breakpoint.wide + 'px → the same', async (t) => {
  const d = await live.open(t, { width: UNDER.breakpoint.wide })
  await d.deliver(deckFrame(freeCards(2, 'FBTEST-UNDER-BREAK')))
  await placeComposer(d, 'width:500px;margin-left:40px')
  await d.openDeck()
  const setColumn = (px) => d.run('(document.getElementById(' + show(DECK_LIVE.ids.scroll) + ').style.width = ' + show(px + 'px') + ', true)')
  for (const [px, layout] of [[UNDER.breakpoint.wide, 'wide'], [UNDER.breakpoint.narrow, 'narrow'], [UNDER.breakpoint.wide, 'wide']]) {
    await setColumn(px)
    const m = await untilValue(() => measure(d), (x) => x?.sheet.padL === UNDER.sidePad[layout] && follows(x))
    assert.equal(m.sheet.padL, UNDER.sidePad[layout], 'precondition: the ' + layout + ' side padding at ' + px + 'px')
    assertUnder(m, px + 'px (' + layout + ')')
  }
})
