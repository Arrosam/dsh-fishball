/**
 * The question deck's open window after the owner's send-back (2026-12-11, UI-1…UI-3), black box in the live deck page
 * (./support/deck-live.mjs: fishball-ui's real entry and asks chunks on DSH's page styles and theme, the conversation
 * column and LITE's frame inside DSH's app root #root, a stand-in of DSH's composer card), from the requirements alone.
 * UI-1 No backdrop wall: transparent, clickable sheet with opaque cards, no box-shadow or top edge line, light and dark.
 * UI-2 No pager and no collapse button: no previous / next, no "n / N", no ⌄; their hooks exist nowhere. No head row
 *      either (the owner, 2026-12-13: unreadable over chat bubbles): no title, no sent note, no text outside the cards.
 * UI-3 Click-outside collapse: while open, a click starting and ending outside closes the window (it
 *      goes, the pile line shows again, sessionStorage 'fishball-asks:open' is cleared), whatever the clicked element
 *      does with propagation. Inside: (a) every tab and card body, front and back (options, Skip, the scroll area);
 *      (b) the image viewer (a click closes only the viewer); (c) DSH's composer card [data-composer-card]; (d) floating
 *      layers portaled to document.body outside the app root; (e) the stream notice and retry above the cards.
 *      A back tab selects without closing; neither the opening click nor a timer closes the window. Escape closes it
 *      only when nothing more local claims it (the owner, 2026-12-15; DESIGN Close: an unconsumed top-level Escape):
 *      not when a closer handler prevented or stopped it, not in an editable or composing context (DSH's editor, any
 *      contenteditable, input, textarea, select, role textbox / combobox, IME composition); on the page it closes.
 * Techniques: DT (UI-3 click target → closes / stays, DECK-OUTSIDE-DT-01), EP (UI-1 widths × themes; UI-2 languages ×
 * entry counts), BVA (UI-2 one card / three cards), ST (UI-3 open → outside → closed → reopen; press without release;
 * Escape and idle time; the viewer). The empty band beside a back tab is DECK-HIT-EP-02 (question-deck.test.mjs).
 */
import assert from 'node:assert/strict'
import { after } from 'node:test'
import { DECK_LIVE, deckLive } from './support/deck-live.mjs'
import { HOOK, WORDS, deckFrame, entryKey, free, freeCards, qCard, single } from './support/deck-cards.mjs'
import { HEALTH, NOTICE_TEXT } from './support/page-stream.mjs'
import { HEAD_SPOT, QUIET_MS, answer, closeDeck, confirmBy, deckCase, dshSaw, openedWith, outsideSpot, show, sleep, stepNext, until, untilValue } from './support/deck-steps.mjs'

const live = deckLive()
after(() => live.stop())
const opened = openedWith(live)

/** The rows' own numbers (CSS px / ms) and words. */
const WIN = Object.freeze({
  wide: 760, narrow: 520, cards: 5,
  /** Uncapped so movement of the composer seat affects available height. Allow for slide clearance and spring settling. */
  slideColumn: 796, travelTolerance: 0.1, reboundFraction: 0.05, middleStart: 0.25, middleEnd: 0.75,
  /**
   * A column so tall that the transcript shows above the capped window (1080px since the rework item 2, 2026-12-12), in a
   * viewport tall enough that the pile line still takes the opening click.
   */
  tall: 1300, tallViewport: Object.freeze({ width: 1200, height: 1400 }),
  /** How long a row watches that a window stays open (past the close motion). */
  stayMs: 800, idleMs: 3200,
  title: Object.freeze({ en: 'Waiting for you', zh: '等你处理' }),
  /** A flat line: a painted pseudo-element at most this tall (px). */
  lineMaxPx: 2,
  floating: 'fbtest-floating-layer',
  svg: 'data:image/svg+xml;utf8,' + encodeURIComponent('<svg xmlns="http://www.w3.org/2000/svg" width="400" height="300"><rect width="400" height="300" fill="#a33"/></svg>'),
})

// ============================================================================ UI-1 no backdrop wall
/** Resolve the actual paint alpha, including non-rgb colour spaces, in the live theme. */
const BACKDROP = String(function backdrop() {
  const root = document.querySelector('[data-fishball-deck]')
  const sheet = root?.querySelector('section.fb-deck-sheet')
  if (!sheet) return null
  const ctx = document.createElement('canvas').getContext('2d')
  const paintAlpha = (colour) => {
    ctx.clearRect(0, 0, 1, 1)
    ctx.fillStyle = colour
    ctx.fillRect(0, 0, 1, 1)
    return ctx.getImageData(0, 0, 1, 1).data[3]
  }
  const alpha = (el) => paintAlpha(getComputedStyle(el).backgroundColor)
  // The Sleeve (3f4bc8f27): the live front card's body draws no background of its own; its surface is the fill of the
  // Sleeve's contour (.fb-deck-under) behind it, so that is the surface whose opacity counts for the front body.
  const sleeve = root.querySelector('.fb-deck-under path')
  const frontBody = root.querySelector('[data-fishball-deck-front] .fb-deck-body')
  const surface = (layer) => {
    const body = layer.querySelector('.fb-deck-body')
    return sleeve && body === frontBody ? paintAlpha(getComputedStyle(sleeve).fill) : alpha(body)
  }
  const cards = [...sheet.querySelectorAll('.fb-deck-layer')].map((el) => ({
    body: surface(el), tab: alpha(el.querySelector('.fb-deck-tab')),
  }))
  const paint = (el, pseudo) => { const s = getComputedStyle(el, pseudo); return { content: s.content, background: s.backgroundColor, shadow: s.boxShadow, borderTop: s.borderTopStyle === 'none' ? '0px' : s.borderTopWidth, height: parseFloat(s.height) || 0 } }
  return { cards, alpha: alpha(sheet), image: getComputedStyle(sheet).backgroundImage, sheet: paint(sheet, null), root: paint(root, null), pseudos: [sheet, root].flatMap((el) => ['::before', '::after'].map((p) => ({ on: el === sheet ? 'sheet' : 'root', pseudo: p, ...paint(el, p) }))) }
})
for (const [theme, dark] of [['light', false], ['dark', true]]) {
  for (const width of [WIN.wide, WIN.narrow]) {
    deckCase('DECK-BACKDROP-EP-01', theme + ' ' + width + 'px', 'UI-1 (' + theme + ' theme, a ' + width + 'px column): the open sheet is transparent and each card opaque; the sheet and the window root draw no box-shadow and no top border, and no ::before / ::after paints a shadow, a top border or a flat line', async (t) => {
      const d = await opened(t, deckFrame(freeCards(3, 'FBTEST-BG')), { width })
      if (dark) { await d.run('document.body.setAttribute("data-ds-dark-theme", ""), true'); await d.settle() }
      const m = await d.run('(' + BACKDROP + ')()')
      t.diagnostic(show(m))
      assert.ok(m, 'the window is open')
      assert.equal(m.alpha, 0, 'the transcript shows through the sheet')
      assert.equal(m.image, 'none', 'no background image or gradient plate')
      assert.deepEqual(m.cards, Array.from({ length: 3 }, () => ({ body: 255, tab: 255 })), 'every front and back surface is opaque')
      await outsideSpot(d)
      for (const [name, p] of [['sheet', m.sheet], ['root', m.root]]) {
        assert.equal(p.shadow, 'none', name + ': no box-shadow')
        assert.equal(p.borderTop, '0px', name + ': no top edge line (border-top)')
      }
      const painted = m.pseudos.filter((p) => p.content !== 'none' && p.content !== 'normal')
      assert.deepEqual(painted.filter((p) => p.shadow !== 'none' || p.borderTop !== '0px' || (p.height <= WIN.lineMaxPx && p.height > 0 && !/rgba\(0, 0, 0, 0\)|transparent/.test(p.background))), [], 'no pseudo-element draws a shadow or an edge line')
    })
  }
}

// Sample before the pile click: polling after openDeck would miss the very height step under test.
const WATCH_SHEET = String(function watchSheet() {
  const frames = window.sheetFrames = []
  function sample() {
    const sheet = document.querySelector('.fb-deck-sheet')
    if (sheet || frames.length) {
      // offsetHeight excludes slide transforms and their subpixel rounding.
      frames.push({ height: sheet?.offsetHeight ?? 0, top: sheet?.getBoundingClientRect().top, stack: sheet?.querySelector('.fb-deck-stack')?.getBoundingClientRect().top,
        front: sheet?.querySelector('[data-fishball-deck-front]')?.getBoundingClientRect().top,
        body: sheet?.querySelector('[data-fishball-deck-front] .fb-deck-body')?.getBoundingClientRect().top,
        bar: document.querySelector('[data-fishball-deck] .fb-deck-pile')?.getBoundingClientRect().top })
    }
    requestAnimationFrame(sample)
  }
  requestAnimationFrame(sample)
  return true
})
async function recordOpen(t) {
  const d = await live.open(t, { height: WIN.slideColumn })
  const cards = freeCards(3, 'FBTEST-SLIDE')
  await d.deliver(deckFrame(cards))
  await d.run('(' + WATCH_SHEET + ')()')
  await d.openDeck()
  await sleep(QUIET_MS)
  const frames = await d.run('sheetFrames.splice(0)')
  assert.ok(frames.length && frames.at(-1).height > 0, 'the sheet opened')
  return { d, cards, frames }
}

deckCase('DECK-OPEN-ST-01', 'pile → open', 'the first measured height is final and stays fixed throughout the slide', async (t) => {
  const { frames } = await recordOpen(t)
  const heights = [...new Set(frames.map((f) => f.height))]
  assert.deepEqual(heights, [frames.at(-1).height], 'sheet heights in order of first appearance (px)')
})

deckCase('DECK-OPEN-ST-02', 'pile → open → tab', 'one full slide after measurement, then no sheet movement on a tab switch', async (t) => {
  const { d, cards, frames } = await recordOpen(t)
  const { height, top, stack, front } = frames.at(-1)
  // Measure visible card movement even when the transparent hit surface stays fixed. Since the Sleeve (3f4bc8f27) the
  // stack stays in place and the expanded front card itself rises out of the bar (its translate), so that is what travels.
  const travel = frames.map((f) => (f.front - front) / height)
  // The Sleeve opens from DSH's real bar (DESIGN "Show the deck"): the card's body starts where the bar is.
  t.diagnostic(show({ first: frames[0], last: frames.at(-1) }))
  assert.ok(frames[0].height > 0 && Math.abs(frames[0].body - frames[0].bar) / height <= WIN.travelTolerance, 'starts measured, the card\'s body at the bar: ' + show(frames[0]))
  assert.ok(travel.some((y) => y > WIN.middleStart && y < WIN.middleEnd), 'slides through intermediate positions')
  // A restart goes back down; small rebounds near rest are not another opening.
  let nearest = travel[0]
  for (const y of travel) {
    assert.ok(y <= nearest + WIN.reboundFraction, 'slide restarted: ' + show(travel))
    nearest = Math.min(nearest, y)
  }
  const s = await stepNext(d)
  assert.equal(s.deck.front.key, entryKey(cards[1]))
  await assertStaysOpen(d, 'tab switch')
  const switched = await d.run('sheetFrames')
  assert.ok(switched.length > 0)
  assert.deepEqual(switched.filter((f) => f.height !== height || f.top !== top || f.stack !== stack), [], 'no layout step or replay on switch')
})

// ============================================================================ UI-2 no pager, no collapse button
/** Page-side: what the window draws outside the folder stack: the visible buttons and the text (none: no head row). */
const HEAD = String(function head() {
  const root = document.querySelector('[data-fishball-deck]')
  if (!root) return null
  const stack = root.querySelector('.fb-deck-stack')
  const outside = (el) => !stack || !stack.contains(el)
  // The Sleeve's hidden origin (the closed bar kept mounted while open) is inert: not shown (as deckState's shown).
  const shown = (el) => !el.closest('[inert]') && el.getClientRects().length > 0 && getComputedStyle(el).visibility !== 'hidden'
  const texts = []
  const walk = document.createTreeWalker(root, NodeFilter.SHOW_TEXT)
  for (let n = walk.nextNode(); n; n = walk.nextNode()) if (outside(n.parentElement) && n.textContent.trim() && shown(n.parentElement)) texts.push(n.textContent.trim())
  return { buttons: [...root.querySelectorAll('button, [role="button"]')].filter((b) => outside(b) && shown(b)).map((b) => b.getAttribute('aria-label') ?? b.textContent.trim()), text: texts.join(' ') }
})
for (const lang of ['en', 'zh']) {
  for (const n of [1, 3]) {
    deckCase('DECK-HEAD-EP-01', lang + ', ' + n + ' card(s)', 'UI-2 (' + lang + ', ' + n + ' card(s)): the open window has no head row: no "' + WIN.title[lang] + '" title and no text or button outside the cards: no previous / next button, no "n / N" count, no close / collapse chevron; data-fishball-deck-prev / -next / -count / -close exist nowhere in the document', async (t) => {
      const d = await opened(t, deckFrame(freeCards(n, 'FBTEST-HEAD')), { lang })
      const s = await d.state()
      assert.equal(s.pager, 0, 'the pager / collapse hooks exist: ' + show(HOOK.removedPager))
      const head = await d.run('(' + HEAD + ')()')
      t.diagnostic(show(head))
      assert.equal(head.text, '', 'no head text (title, count) outside the cards')
      assert.deepEqual(head.buttons, [], 'no button outside the cards')
    })
  }
}
deckCase('DECK-HEAD-ST-01', 'no sent note in the window', 'UI-2: three cards; the front answered from DSH\'s composer → the card leaves and the window stays open with no head row: no sent note "' + WORDS.sent(1) + '", no title, no pager', async (t) => {
  const cards = freeCards(3, 'FBTEST-NOTE')
  const d = await opened(t, deckFrame(cards))
  await d.setDraft('FBTEST noted')
  await d.enter()
  const left = await until(d, (x) => x.deck?.front && x.deck.front.key !== entryKey(cards[0]))
  assert.equal(left.deck.front.key, entryKey(cards[1]), 'the answered card left')
  await sleep(QUIET_MS)
  const s = await d.state()
  assert.deepEqual(s.sent, [], 'no sent note in the open window')
  assert.equal(s.pager, 0)
  assert.equal((await d.run('(' + HEAD + ')()')).text, '', 'no head text')
})

// ============================================================================ UI-3 click outside collapses (DT)
/** Page-side: what is the top element at (x, y), described ([data-fishball-deck] part, composer, transcript, …). */
const TOP_AT = String(function topAt(x, y) {
  const el = document.elementFromPoint(x, y)
  if (!el) return null
  return { tag: el.tagName.toLowerCase(), id: el.id || null, deck: !!el.closest('[data-fishball-deck]'), stack: !!el.closest('.fb-deck-tab, .fb-deck-body'), composer: !!el.closest('[data-composer-card]'), viewer: !!el.closest('[data-fishball-deck-viewer]'), app: !!el.closest('#root') }
})
const topAt = (d, p) => d.run('(' + TOP_AT + ')(' + p.x + ',' + p.y + ')')
/** Page-side: the centre of the first `selector` when the top element there is it or inside it; null otherwise. */
const OWN_SPOT = String(function ownSpot(selector) {
  const el = document.querySelector(selector)
  if (!el) return null
  const r = el.getBoundingClientRect()
  const mine = (x, y) => { const at = document.elementFromPoint(x, y); return !!at && (at === el || el.contains(at)) }
  const c = { x: r.left + r.width / 2, y: r.top + r.height / 2 }
  if (mine(c.x, c.y)) return c
  for (let y = r.top + 1; y < r.bottom; y += 3) for (let x = r.left + 2; x < r.right; x += 6) if (mine(x, y)) return { x, y }
  return null
})
async function ownSpot(d, selector) {
  const p = await d.run('(' + OWN_SPOT + ')(' + JSON.stringify(selector) + ')')
  assert.ok(p, 'precondition: a reachable point of ' + selector)
  return p
}
async function headSpot(d, text) {
  const p = await d.run('(' + HEAD_SPOT + ')(' + JSON.stringify([text]) + ')')
  assert.ok(p, 'reachable head text: ' + text)
  return p
}
/** Page-side: a point of a back card's body (any depth) whose top element is that body, or null. */
const BACK_BODY_SPOT = String(function backBodySpot() {
  for (const layer of document.querySelectorAll('.fb-deck-layer.fb-deck-back')) {
    const body = layer.querySelector('.fb-deck-body')
    const r = body?.getBoundingClientRect()
    if (!r) continue
    for (let y = r.top + 1; y < r.bottom; y += 2) for (let x = r.left + 2; x < r.right; x += 12) if (document.elementFromPoint(x, y)?.closest('.fb-deck-body') === body) return { x, y }
  }
  return null
})
/** Page-side: a floating layer portaled to document.body (outside #root), over the window, holding a button; answers its centre. */
const FLOATING = String(function floating(id) {
  const sheet = document.querySelector('section.fb-deck-sheet').getBoundingClientRect()
  const layer = document.createElement('div')
  layer.id = id
  layer.setAttribute('role', 'menu')
  layer.style.cssText = 'position:fixed;z-index:2147483647;background:#fff;border:1px solid #888;width:180px;height:60px;left:' + (sheet.left + 24) + 'px;top:' + (Math.max(sheet.top, 0) + 24) + 'px'
  const item = document.createElement('button')
  item.type = 'button'
  item.setAttribute('role', 'menuitem')
  item.textContent = 'fbtest model'
  layer.append(item)
  document.body.append(layer)
  const r = item.getBoundingClientRect()
  return { x: r.left + r.width / 2, y: r.top + r.height / 2 }
})
/** Page-side: every pointer and click event on `selector` stops propagation (bubble and capture at the target). */
const STOPPER = String(function stopper(selector) {
  const el = document.querySelector(selector)
  for (const type of ['pointerdown', 'mousedown', 'pointerup', 'mouseup', 'click']) { el.addEventListener(type, (e) => { e.stopPropagation(); e.stopImmediatePropagation() }); el.addEventListener(type, (e) => e.stopPropagation(), true) }
  return true
})

/** The LITE frame's sidebar and header controls (inside #root, below the column). */
const PAGE = Object.freeze({ sidebar: '#fb-sidebar-search', header: '#fb-header-action', transcript: '#' + DECK_LIVE.ids.transcript })
/**
 * DT rows: [row, closes, where (answers the point to click, after any set-up), options (page), cards].
 * Inside rows (stays open) and outside rows (closes).
 */
const TARGETS = Object.freeze([
  ['the front card\'s tab', false, (d) => ownSpot(d, HOOK.front + ' .fb-deck-tab')],
  ['the front card\'s question text (its body)', false, (d) => ownSpot(d, HOOK.front + ' .fb-deck-q-text')],
  ['the front card\'s scroll area', false, (d) => ownSpot(d, HOOK.front + ' [data-fishball-deck-scroll]')],
  ['an option', false, (d) => ownSpot(d, HOOK.option('FBTEST-OUT one'))],
  ['Skip', false, (d) => ownSpot(d, HOOK.skip)],
  ['a back card\'s body (a visible part)', false, async (d) => { const p = await d.run('(' + BACK_BODY_SPOT + ')()'); assert.ok(p, 'precondition: a visible part of a back body'); return p }],
  ['DSH\'s composer editor', false, (d) => ownSpot(d, HOOK.dshInput)],
  ['DSH\'s command-menu button', false, (d) => ownSpot(d, DECK_LIVE.composer.menu)],
  ['DSH\'s send button (an empty draft: DSH\'s own)', false, (d) => ownSpot(d, HOOK.dshSend)],
  ['DSH\'s composer card\'s own padding', false, async (d) => {
    const r = await d.run('(() => { const c = document.querySelector(' + JSON.stringify('#' + DECK_LIVE.ids.composer + ' ' + DECK_LIVE.composer.card) + ').getBoundingClientRect(); return { x: c.left + 2, y: c.top + 2 } })()')
    return r
  }],
  ['a floating layer portaled to the body (outside the app root)', false, (d) => d.run('(' + FLOATING + ')(' + JSON.stringify(WIN.floating) + ')')],
  ['the window\'s empty sheet (no card under it)', true, (d) => outsideSpot(d)],
  ['the page sidebar', true, (d) => ownSpot(d, PAGE.sidebar)],
  ['a page header action (elsewhere in the app root)', true, (d) => ownSpot(d, PAGE.header)],
  ['the page sidebar, stopping propagation', true, async (d) => { await d.run('(' + STOPPER + ')(' + JSON.stringify(PAGE.sidebar) + ')'); return ownSpot(d, PAGE.sidebar) }],
  ['the transcript above the capped window', true, (d) => ownSpot(d, PAGE.transcript), { height: WIN.tall, viewport: WIN.tallViewport }],
])
/** Assert the window closed as UI-3 says (gone, the pile line back, open not stored). */
async function assertClosed(d, note) {
  const s = await until(d, (x) => x.deck === null)
  assert.equal(s.deck, null, note + ': the window closes')
  assert.notEqual(s.storage.open, '1', note + ': sessionStorage open cleared')
  assert.equal(s.pile?.visible, true, note + ': the pile line shows again')
  return s
}
/** Assert the window stays open over the watch period. */
async function assertStaysOpen(d, note, ms = WIN.stayMs) {
  await sleep(ms)
  const s = await d.state()
  assert.ok(s.deck, note + ': the window stays open')
  assert.equal(s.storage.open, '1', note + ': open stays stored')
  return s
}
for (const [row, closes, where, options = {}] of TARGETS) {
  deckCase('DECK-OUTSIDE-DT-01', row, 'UI-3: the window open (' + WIN.cards + ' cards, DSH\'s draft empty); a click on ' + row + ' → ' + (closes ? 'outside: the window closes, the pile line shows again, fishball-asks:open is cleared' : 'inside: the window stays open'), async (t) => {
    const cards = [qCard([single('q', 'FBTEST-OUT pick?', ['FBTEST-OUT one', 'FBTEST-OUT two'])]), ...freeCards(WIN.cards - 1, 'FBTEST-OUT')]
    const d = await opened(t, deckFrame(cards), { width: WIN.wide, ...options })
    await sleep(QUIET_MS)
    const p = await where(d)
    t.diagnostic(show({ point: p, top: await topAt(d, p) }))
    await d.click(p.x, p.y)
    if (closes) { await assertClosed(d, row); return }
    const s = await assertStaysOpen(d, row)
    if (row.startsWith('DSH\'s send button')) assert.equal(await dshSaw(d, 'click'), 1, 'DSH\'s own handler took the click')
    if (row.startsWith('DSH\'s command-menu')) assert.equal(await dshSaw(d, 'menu'), 1, 'DSH\'s own handler took the click')
    if (row === 'Skip') assert.equal(s.deck.front.key, entryKey(cards[1]), 'Skip moved on')
  })
}

for (const [target, text, expected] of [
  ['notice', NOTICE_TEXT.closed.en, HEALTH.closed],
  ['Reconnect', NOTICE_TEXT.retry.en, HEALTH.stale],
]) {
  deckCase('DECK-RECONNECT-DT-01', target, 'stream closed: ' + target + ' keeps the same card open; bare sheet still closes', async (t) => {
    const cards = freeCards(3, 'FBTEST-RETRY')
    const d = await opened(t, deckFrame(cards))
    await d.fail(true)
    assert.equal((await d.state()).deck.notice, HEALTH.closed)
    const p = await headSpot(d, text)
    await d.click(p.x, p.y)
    const s = await assertStaysOpen(d, target)
    assert.equal(s.deck.front.key, entryKey(cards[0]))
    assert.equal(s.deck.notice, expected)
    assert.equal(await d.streams(), expected === HEALTH.closed ? 0 : 1)
    await closeDeck(d)
    await assertClosed(d, 'bare sheet after ' + target)
  })
}

deckCase('DECK-OUTSIDE-DT-02', 'a back tab selects', 'UI-3: a click on a back card\'s tab is inside: that card comes to the front and the window stays open', async (t) => {
  const cards = freeCards(3, 'FBTEST-TAB')
  const d = await opened(t, deckFrame(cards), { width: WIN.wide })
  const s = await stepNext(d)
  assert.equal(s.deck.front.key, entryKey(cards[1]))
  await assertStaysOpen(d, 'after the back tab')
})

for (const close of ['click', 'Escape']) {
  deckCase('DECK-OUTSIDE-DT-03', 'the image viewer, ' + close, 'UI-3 (b): an image opened in the viewer; ' + (close === 'click' ? 'a click on the viewer' : 'Escape') + ' closes only the viewer: the window stays open with the same card in front', async (t) => {
    const card = qCard([free('q', 'FBTEST-VIEW?')], { context: 'FBTEST view', images: [{ url: WIN.svg, width: 400, height: 300 }] })
    const d = await opened(t, deckFrame([card, qCard([free('q', 'FBTEST-VIEW other?')])]))
    await d.clickOn(HOOK.figure + ' button')
    assert.equal((await until(d, (x) => x.viewer)).viewer, true, 'precondition: the viewer opened')
    if (close === 'click') await d.clickOn(HOOK.viewer)
    else await d.key('Escape')
    assert.equal((await until(d, (x) => !x.viewer)).viewer, false, 'the viewer closed')
    const s = await assertStaysOpen(d, 'after the viewer closed')
    assert.equal(s.deck.front.key, entryKey(card))
  })
}

// ============================================================================ UI-3 state transitions
deckCase('DECK-OUTSIDE-ST-01', 'open → outside → reopen', 'UI-3: opened from the pile → the opening click does not close it (still open after ' + WIN.stayMs + 'ms); a click outside → closed; a click in the transcript region while closed changes nothing; the pile clicked again → open and it stays open; outside again → closed', async (t) => {
  const d = await opened(t, deckFrame(freeCards(2, 'FBTEST-ST')))
  await assertStaysOpen(d, 'after the opening click')
  await closeDeck(d)
  await assertClosed(d, 'first close')
  const side = await ownSpot(d, PAGE.sidebar)
  await d.click(side.x, side.y)
  await sleep(WIN.stayMs)
  const still = await d.state()
  assert.equal(still.deck, null, 'a click while closed opens nothing')
  assert.equal(still.pile?.visible, true)
  await d.openDeck()
  await assertStaysOpen(d, 'reopened')
  await closeDeck(d)
  await assertClosed(d, 'second close')
})

// A browser click may target a common ancestor of the endpoints. Exercise the actual press and release in both directions.
for (const [region, inside] of [
  ['card text', (d) => ownSpot(d, HOOK.front + ' .fb-deck-q-text')],
]) {
  for (const outward of [true, false]) {
    const row = outward ? region + ' → bare sheet' : 'bare sheet → ' + region
    deckCase('DECK-DRAG-DT-01', row, 'a selection drag crossing the boundary keeps the deck open; a subsequent outside click closes', async (t) => {
      const cards = freeCards(2, 'FBTEST-SELECT')
      const d = await opened(t, deckFrame(cards))
      const insidePoint = await inside(d)
      const outside = await outsideSpot(d)
      const [start, end] = outward ? [insidePoint, outside] : [outside, insidePoint]
      await d.press(start.x, start.y)
      await d.dragTo(end.x, end.y)
      await d.releaseAt(end.x, end.y)
      const s = await assertStaysOpen(d, row)
      assert.equal(s.deck.front.key, entryKey(cards[0]))
      await closeDeck(d)
      await assertClosed(d, 'outside → outside after ' + row)
    })
  }
}

deckCase('DECK-OUTSIDE-ST-02', 'a completed click only', 'UI-3: the left button pressed outside the cards and held → the window stays open; released there (the click completes) → it closes', async (t) => {
  const d = await opened(t, deckFrame(freeCards(2, 'FBTEST-PRESS')))
  const p = await ownSpot(d, PAGE.sidebar)
  await d.press(p.x, p.y)
  await assertStaysOpen(d, 'pressed, not released')
  await d.releaseAt(p.x, p.y)
  await assertClosed(d, 'released')
})

// The page-Escape step was inverted on 2026-12-15 (the owner: "rule wins"): it used to assert the window stays open,
// which contradicted DESIGN's Close row (an unconsumed top-level Escape closes). The editor step is unchanged.
deckCase('DECK-OUTSIDE-ST-03', 'Escape and idle', 'UI-3: Escape in DSH\'s editor does not close the window; Escape with the focus on the page does; reopened, no timer (' + WIN.idleMs + 'ms idle) closes it; a click outside then does', async (t) => {
  const d = await opened(t, deckFrame(freeCards(2, 'FBTEST-ESC')))
  await d.focusEditor()
  await d.key('Escape')
  await assertStaysOpen(d, 'Escape in DSH\'s editor')
  await d.run('(document.activeElement?.blur?.(), true)')
  await d.key('Escape')
  await assertClosed(d, 'Escape on the page')
  await d.openDeck()
  await assertStaysOpen(d, 'idle', WIN.idleMs)
  await closeDeck(d)
})

/**
 * Page-side set-ups for the Escape rows. `field`: a focusable element of the page (not DSH's editor) with `attrs`,
 * focused; `claim`: a handler on the body (closer than the document) that handles the next Escape by `how`;
 * `scripted`: an Escape keydown dispatched on the body with `init` (IME flags a trusted press cannot carry).
 */
const ESC = Object.freeze({
  field: (attrs) => '(() => { const host = document.querySelector(' + JSON.stringify(PAGE.sidebar) + ').parentElement; const e = document.createElement("div"); e.tabIndex = 0; e.textContent = "FBTEST-ESC field"; for (const [k, v] of Object.entries(' + JSON.stringify(attrs) + ')) e.setAttribute(k, v); host.appendChild(e); e.focus(); return document.activeElement === e })()',
  claim: (how) => '(document.activeElement?.blur?.(), document.body.addEventListener("keydown", (e) => { if (e.key === "Escape") e[' + JSON.stringify(how) + ']() }, { once: true }), true)',
  scripted: (init) => '(document.activeElement?.blur?.(), document.body.dispatchEvent(new KeyboardEvent("keydown", Object.assign({ key: "Escape", code: "Escape", keyCode: 27, bubbles: true, cancelable: true }, ' + JSON.stringify(init) + '))), true)',
})
/** DT rows: [row, closes, press Escape (after any set-up)]. The principle, not a list of DSH's elements. */
const ESCAPES = Object.freeze([
  ['in DSH\'s editor (typing an answer)', false, async (d) => { await d.focusEditor(); await d.key('Escape') }],
  ['in a page contenteditable that is not DSH\'s editor', false, async (d) => { assert.ok(await d.run(ESC.field({ contenteditable: 'true' })), 'precondition: focused'); await d.key('Escape') }],
  ['in a page role="textbox"', false, async (d) => { assert.ok(await d.run(ESC.field({ role: 'textbox' })), 'precondition: focused'); await d.key('Escape') }],
  ['in a page role="combobox"', false, async (d) => { assert.ok(await d.run(ESC.field({ role: 'combobox' })), 'precondition: focused'); await d.key('Escape') }],
  ['on a focusable page element that is not editable', true, async (d) => { assert.ok(await d.run(ESC.field({})), 'precondition: focused'); await d.key('Escape') }],
  ['on the page (the focus on the body)', true, async (d) => { await d.run('(document.activeElement?.blur?.(), true)'); await d.key('Escape') }],
  ['on the page, already handled by a closer handler (defaultPrevented)', false, async (d) => { await d.run(ESC.claim('preventDefault')); await d.key('Escape') }],
  ['on the page, stopped by a closer handler (stopPropagation)', false, async (d) => { await d.run(ESC.claim('stopPropagation')); await d.key('Escape') }],
  ['on the page during IME composition (isComposing)', false, (d) => d.run(ESC.scripted({ isComposing: true }))],
  ['on the page during IME composition (keyCode 229)', false, (d) => d.run(ESC.scripted({ keyCode: 229 }))],
  ['on the page, the same scripted Escape not composing', true, (d) => d.run(ESC.scripted({}))],
])
for (const [row, closes, press] of ESCAPES) {
  deckCase('DECK-ESCAPE-DT-01', row, 'Escape dismisses the innermost thing that claims it: Escape ' + row + ' → ' + (closes ? 'nothing closer claims it: the window closes' : 'claimed closer: the window stays open'), async (t) => {
    const d = await opened(t, deckFrame(freeCards(2, 'FBTEST-ESCDT')))
    await press(d)
    if (closes) await assertClosed(d, 'Escape ' + row)
    else await assertStaysOpen(d, 'Escape ' + row)
  })
}

/**
 * Held answers go out by themselves, and only once the round is done here (the owner, 2026-12-16: no Finish round button,
 * no control to press; a close after every answer sent the round card by card). Core keeps each taken answer as a
 * non-waking event and wakes the manager when the round closes, so: an answer or a Skip posts one answer and no
 * deck-close while cards remain; a frame posts nothing; the deck emptied by an answer core took with closed:false posts
 * one deck-close, with closed:true none. The owner's close gestures still close (a click outside, an unconsumed Escape,
 * a close while an answer posts). QUEUED.watch records, from before any post, every button the queue line ever draws and
 * any element of the removed Finish hook, so a control that shows for one frame is caught too.
 */
const QUEUED = Object.freeze({
  removedFinish: '[data-fishball-deck-finish]',
  watch: '(window.__fbtestQueued = [], new MutationObserver(() => { for (const el of document.querySelectorAll("[data-fishball-deck-queued] button, [data-fishball-deck-finish]")) window.__fbtestQueued.push(el.outerHTML) }).observe(document.body, { subtree: true, childList: true, attributes: true }), true)',
  seen: 'window.__fbtestQueued',
  lineButtons: 'Array.from(document.querySelectorAll("[data-fishball-deck-queued] button")).map((b) => ({ retry: b.hasAttribute("data-fishball-deck-retry"), text: b.textContent }))',
  retryWord: 'Retry',
  /** The answer route's bodies as the page wrote them (posts() replaces the round id it checked). */
  rawPosts: 'deckProbe.posts.map((p) => p.body)',
  /** A round core reports holding answers in (an explicit deckId: deck-live keeps it unstamped). */
  heldRound: Object.freeze({ deckId: 'FBTEST-held-round', queuedCount: 1 }),
  /** Core's reply to an answer it holds while its round stays open (the deck's last card answered here). */
  heldOpen: Object.freeze({ status: 200, json: Object.freeze({ ok: true, queued: true, closed: false }) }),
  /** Core's plain acceptance, held until release() (deck-live completes it as core answers it then). */
  heldReply: Object.freeze({ status: 200, json: Object.freeze({ ok: true }), hold: true }),
})
/** How many answers and deck-closes the page posted, after a quiet wait. */
async function routeCounts(d) {
  await sleep(QUIET_MS)
  return { answers: (await d.posts()).length, closes: (await d.closes()).length }
}
/** The deck-close bodies once 'n' are posted, each as {sessionId, deckId}. */
const closesOnce = async (d, n) => (await untilValue(() => d.closes(), (list) => list.length >= n)).map(({ sessionId, deckId }) => ({ sessionId, deckId }))
/** The round the page's last answer post named, as a deck-close names it. */
async function lastRound(d) {
  const { sessionId, deckId } = (await d.run(QUEUED.rawPosts)).at(-1)
  return { sessionId, deckId }
}
/** The front card leaves by 'way': answered from DSH's composer, or skipped with an empty draft. */
const EXITS = Object.freeze({
  answer: (d, text) => answer(d, text),
  skip: (d) => confirmBy(d, () => d.clickOn(HOOK.skip)),
})

for (const [way, exit] of Object.entries(EXITS)) {
  deckCase('DECK-QUEUED-DT-01', way + ' while cards remain', 'three cards: the front ' + (way === 'answer' ? 'answered' : 'skipped') + ' → exactly one answer post and no deck-close; core\'s next frame for the round (one held) posts nothing; the second card too → two answer posts, still no deck-close; the queue line never draws a button and no Finish control exists', async (t) => {
    const cards = freeCards(3, 'FBTEST-HOLD')
    const d = await opened(t, deckFrame(cards))
    assert.equal(await d.run(QUEUED.watch), true, 'precondition: the watch is installed')
    await exit(d, 'FBTEST-HOLD first')
    assert.deepEqual(await routeCounts(d), { answers: 1, closes: 0 }, 'one ' + way + ': one answer post, no deck-close')
    await d.deliver(deckFrame(cards.slice(1)))
    assert.deepEqual(await routeCounts(d), { answers: 1, closes: 0 }, 'core\'s next frame (one held): nothing more posted')
    await exit(d, 'FBTEST-HOLD second')
    assert.deepEqual(await routeCounts(d), { answers: 2, closes: 0 }, 'a second ' + way + ' with a card left: no deck-close')
    assert.deepEqual(await d.run(QUEUED.seen), [], 'no button and no Finish control drawn on the queue line')
    assert.equal(await d.run('document.querySelector(' + JSON.stringify(QUEUED.removedFinish) + ') === null'), true, 'no Finish control')
  })
}

deckCase('DECK-QUEUED-ST-01', 'a frame with the stack closed', 'the deck never opened in this tab; core\'s frames report answers held in the live round (another tab answered) → the page posts no answer and no deck-close, and the window stays closed', async (t) => {
  const cards = freeCards(3, 'FBTEST-CLOSEDSTACK')
  const d = await live.open(t)
  await d.deliver({ ...deckFrame(cards), ...QUEUED.heldRound })
  await d.deliver({ ...deckFrame(cards.slice(1)), ...QUEUED.heldRound, queuedCount: QUEUED.heldRound.queuedCount + 1 })
  assert.deepEqual(await routeCounts(d), { answers: 0, closes: 0 }, 'frames in a tab whose stack is closed post nothing')
  assert.equal((await d.state()).deck, null, 'the window stays closed')
})

deckCase('DECK-QUEUED-ST-02', 'the deck empties, core said closed:false', 'two cards: the first answered (held, one card left) → no deck-close; the second answered and core holds it with closed:false → the emptied deck posts exactly one deck-close, for the round the answers named', async (t) => {
  const d = await opened(t, deckFrame(freeCards(2, 'FBTEST-EMPTIED')))
  await answer(d, 'FBTEST-EMPTIED first')
  assert.deepEqual(await routeCounts(d), { answers: 1, closes: 0 }, 'one card left: no deck-close')
  await d.reply(QUEUED.heldOpen)
  await answer(d, 'FBTEST-EMPTIED second')
  assert.deepEqual(await closesOnce(d, 1), [await lastRound(d)], 'the emptied deck posts one deck-close for its round')
  assert.deepEqual(await routeCounts(d), { answers: 2, closes: 1 }, 'exactly one deck-close')
})

deckCase('DECK-QUEUED-ST-03', 'core said closed:true', 'two cards, both answered: core\'s reply to the last says closed:true → no deck-close, and core\'s next round frame posts nothing either', async (t) => {
  const d = await opened(t, deckFrame(freeCards(2, 'FBTEST-CLOSED')))
  await answer(d, 'FBTEST-CLOSED first')
  await answer(d, 'FBTEST-CLOSED second')
  assert.deepEqual(await routeCounts(d), { answers: 2, closes: 0 }, 'core closed the round itself: no extra deck-close')
  await d.deliver(deckFrame([]))
  assert.deepEqual(await routeCounts(d), { answers: 2, closes: 0 }, 'the next round\'s frame: nothing posted')
})

/** Owner close gestures with an answer held and cards left: [row, close (after any set-up)]. */
const OWNER_CLOSES = Object.freeze([
  ['a click outside', async (d) => { await closeDeck(d) }],
  ['an unconsumed Escape on the page', async (d) => { await d.run('(document.activeElement?.blur?.(), true)'); await d.key('Escape') }],
  ['a click outside while an answer is still posting', async (d) => {
    await d.reply(QUEUED.heldReply)
    await answer(d, 'FBTEST-OWNER posting')
    const p = await outsideSpot(d)
    await d.click(p.x, p.y)
    assert.equal((await routeCounts(d)).closes, 0, 'no deck-close while the answer posts')
    await d.release()
  }],
])
for (const [row, close] of OWNER_CLOSES) {
  deckCase('DECK-QUEUED-DT-02', row, 'three cards, the first answered (held, no deck-close); then ' + row + ' → exactly one deck-close, for the round the answers named, and the window closes', async (t) => {
    const d = await opened(t, deckFrame(freeCards(3, 'FBTEST-OWNER')))
    await answer(d, 'FBTEST-OWNER first')
    assert.deepEqual(await routeCounts(d), { answers: 1, closes: 0 }, 'precondition: an answer held, no deck-close')
    await close(d)
    assert.deepEqual(await closesOnce(d, 1), [await lastRound(d)], row + ': one deck-close for the round')
    assert.equal((await until(d, (x) => x.deck === null)).deck, null, row + ': the window closes')
    assert.equal((await routeCounts(d)).closes, 1, row + ': exactly one deck-close')
  })
}

deckCase('DECK-QUEUED-ST-04', 'a failed post', 'three cards: the first answered (held); the second\'s post gets no answer at all → the queue line draws Retry only, and no deck-close goes while the failure stands', async (t) => {
  const cards = freeCards(3, 'FBTEST-FAILED')
  const d = await opened(t, deckFrame(cards))
  await answer(d, 'FBTEST-FAILED first')
  await d.reply({ network: true })
  await answer(d, 'FBTEST-FAILED second')
  await d.deliver(deckFrame(cards.slice(2)))
  const buttons = await untilValue(() => d.run(QUEUED.lineButtons), (list) => list.length > 0)
  assert.deepEqual(buttons, [{ retry: true, text: QUEUED.retryWord }], 'a failed post draws Retry, the line\'s only control')
  assert.deepEqual(await routeCounts(d), { answers: 2, closes: 0 }, 'no deck-close while the failed post stands')
  assert.equal(await d.run('document.querySelector(' + JSON.stringify(QUEUED.removedFinish) + ') === null'), true, 'no Finish control beside Retry')
})
