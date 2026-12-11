/**
 * The closed pile line fits its dock (the owner's bug, 2026-12-11: in a narrow session column a long front
 * title made the "Waiting for you" banner wider than the composer, so it stuck out past its right edge).
 * Black-box rows written from the requirements alone, measured by Chromium's own layout on the live deck page
 * (./support/deck-live.mjs: fishball-ui's real entry and asks chunks on DSH's page styles, the pile drawn in the
 * `conversation.input.dock` seat); a row narrows the conversation column in place.
 *
 * Requirements: R1 the pile button is never wider than its dock block at any column width (as a grid item it
 * may shrink below its text's unwrapped width); R2 long text truncates inside the banner, on one line, with an
 * ellipsis: the title peek first, then the "Waiting for you · N" label; R3 the fixed parts (kind tag, arrival
 * dot, answered tick, chevron) keep their size; R4 at wide widths nothing changes: the banner's height, width
 * (100% of the dock), padding, border, radius, colours and font, and the dock's width formula.
 * Parts are found without class names the requirements leave open: the label is the button's child holding
 * "Waiting for you", the peek is `.fb-deck-peek`, the mini tabs are the absolutely positioned children, and
 * every other child is a fixed part (the dot and the tick through the hooks the deck's other rows read).
 *
 * Techniques: EP of column widths (wide, narrow, below the fixed parts' sum) × title shapes (short, long words,
 * one unbroken token) × optional parts (dot, tick, 99+); a DT of which text truncates per width band, whose
 * label-edge rows are BVA (±2px: sub-pixel text widths make ±1px flaky); BVA of the dock formula around its
 * max-width.
 */
import assert from 'node:assert/strict'
import { after } from 'node:test'
import { chromeBinary } from 'fishball-test-helpers/browser'
import { caseTest } from 'fishball-test-helpers/cases'
import { BROWSER, DECK_LIVE, deckLive } from './support/deck-live.mjs'
import { HOOK, WORDS, deckFrame, free, qCard } from './support/deck-cards.mjs'

const live = deckLive()
after(() => live.stop())

/** Column widths (CSS px), the BVA step and the tolerances of the rows. */
const FIT = Object.freeze({
  wide: 760,
  /** R1: wide, the deck's narrow band, phone-like, and below the fixed parts' sum. */
  widths: Object.freeze([760, 480, 320, 240, 160, 96]),
  /** R3: the narrow widths the full pile (dot, tick, 99+) is measured at against its wide layout. */
  partWidths: Object.freeze([480, 240, 160]),
  edge: 2, room: 8, epsilon: 0.5, many: 100, closeMs: 3000, pollMs: 30,
})
const TITLES = Object.freeze({
  short: 'FBTEST-FIT short?',
  words: 'FBTEST-FIT ' + 'a long front title that keeps on going '.repeat(8).trim(),
  token: 'FBTEST-FIT-' + 'x'.repeat(240),
})
/** What the page probe reads (public hooks; the peek's class is the requirement's). */
const PROBE = Object.freeze({
  column: DECK_LIVE.ids.scroll, dock: HOOK.pile, toggle: HOOK.toggle, waiting: WORDS.waiting,
  peek: '.fb-deck-peek', dot: '.fb-deck-dot', tick: '.fb-deck-done',
  styles: Object.freeze(['flex-shrink', 'white-space', 'text-wrap-mode', 'text-overflow', 'overflow-x']),
})
/**
 * R4: the pile's look before the fix (base commit 921f1131c), unchanged at wide widths. `box` are computed
 * values; `tokens` are the declarations a probe beside the pile resolves on DSH's theme, compared by `look`.
 */
const BASE = Object.freeze({
  box: Object.freeze({
    height: '40px', 'margin-top': '9px',
    'padding-top': '0px', 'padding-right': '6px', 'padding-bottom': '0px', 'padding-left': '8px',
    'border-top-width': '1px', 'border-right-width': '1px', 'border-bottom-width': '1px', 'border-left-width': '1px',
    'border-top-left-radius': '12px', 'border-top-right-radius': '12px', 'border-bottom-left-radius': '12px', 'border-bottom-right-radius': '12px',
  }),
  tokens: 'font:var(--dsw-font-xs-strong-13);color:var(--dsw-alias-label-primary);background:var(--dsw-specific-input-major);'
    + 'border:1px solid color-mix(in srgb,var(--dsw-alias-bg-base) 80%,var(--dsw-alias-label-primary));box-shadow:var(--dsw-shadow-lv2)',
  look: Object.freeze(['font-family', 'font-size', 'font-weight', 'line-height', 'color', 'background-color', 'border-top-color', 'box-shadow']),
})
/** R4: DSH's composer variables (px) for the dock formula rows: width min(100% − 2·clearance − 4·inset, cardMax − 4·inset). */
const COMPOSER = Object.freeze({ clearance: 12, inset: 3, cardMax: 700, widths: Object.freeze([600, 723, 724, 725, 760]) })
const composerVars = Object.freeze({ '--dsh-composer-side-clearance': COMPOSER.clearance, '--dsh-composer-dock-inset': COMPOSER.inset, '--dsh-composer-card-max-width': COMPOSER.cardMax })

const show = (v) => JSON.stringify(v)
const sleep = (ms) => new Promise((resolve) => setTimeout(resolve, ms))
const near = (a, b) => Math.abs(a - b) <= FIT.epsilon

/** In the page: the column, the dock, the pile button and its in-flow children (role, box, text extent, styles). */
function pileFit(p) {
  const dock = document.querySelector(p.dock)
  const pile = dock?.querySelector(p.toggle)
  if (!pile) return null
  const box = (el) => { const r = el.getBoundingClientRect(); return { left: r.left, right: r.right, width: r.width, height: r.height } }
  const read = (el, names) => { const cs = getComputedStyle(el); return Object.fromEntries(names.map((n) => [n, cs.getPropertyValue(n)])) }
  // The text's own extent, clipped or not: wider than the box means the part is truncated.
  const ink = (el) => { const r = document.createRange(); r.selectNodeContents(el); return r.getBoundingClientRect().width }
  const role = (el) => (el.textContent.includes(p.waiting) ? 'label' : el.matches(p.peek) ? 'peek' : el.matches(p.dot) ? 'dot' : el.matches(p.tick) ? 'tick' : 'fixed')
  const parts = [...pile.children].filter((el) => getComputedStyle(el).position !== 'absolute')
    .map((el) => ({ role: role(el), text: el.textContent, box: box(el), ink: ink(el), style: read(el, p.styles) }))
  let look = null
  if (p.base) {
    const probe = document.createElement('div')
    probe.style.cssText = p.base.tokens
    dock.append(probe)
    look = { pile: read(pile, [...Object.keys(p.base.box), ...p.base.look]), tokens: read(probe, p.base.look) }
    probe.remove()
  }
  return { column: box(document.getElementById(p.column)), dock: box(dock), pile: box(pile), parts, look }
}

/** Measure the pile now (`base`: with the R4 look). */
const measure = (d, base = false) => d.run('(' + pileFit + ')(' + show({ ...PROBE, base: base ? BASE : null }) + ')')
/** Narrow (or widen) the conversation column to `px`, with optional custom properties on it, then measure. */
async function columnAt(d, px, vars = {}) {
  await d.run('(() => { const c = document.getElementById(' + show(DECK_LIVE.ids.scroll) + '); c.style.width = ' + show(px + 'px')
    + '; for (const [k, v] of Object.entries(' + show(vars) + ')) c.style.setProperty(k, v + "px"); return true })()')
  await d.settle()
  return measure(d)
}
/** A browser row: skipped where no Chromium exists. */
function fitCase(id, row, title, fn) {
  caseTest(id, row, title, async (t) => {
    if (!chromeBinary()) { t.skip(BROWSER.skipNoChrome); return }
    await fn(t)
  })
}
/** A fresh page at the wide column whose pile's front card is titled `title`; answers the page and its wide layout. */
async function pileOf(t, title) {
  const d = await live.open(t, { width: FIT.wide })
  await d.deliver(deckFrame([qCard([free('q', title)])]))
  const wide = await measure(d)
  assert.ok(wide, 'precondition: the pile draws: ' + show(await d.state()))
  return { d, wide }
}

const roleOf = (m, role) => m.parts.find((p) => p.role === role)
const fixedOf = (m) => m.parts.filter((p) => p.role !== 'label' && p.role !== 'peek')
const widthSum = (parts) => parts.reduce((n, p) => n + p.box.width, 0)
const truncated = (part) => part.ink > part.box.width + FIT.epsilon

/** R1: the pile is no wider than its dock and does not stick out of it. */
function assertWithinDock(m, note) {
  assert.ok(m.pile.width <= m.dock.width + FIT.epsilon, note + ': the pile (' + m.pile.width + 'px) is wider than its dock (' + m.dock.width + 'px)')
  assert.ok(m.pile.left >= m.dock.left - FIT.epsilon && m.pile.right <= m.dock.right + FIT.epsilon, note + ': the pile sticks out of its dock: ' + show({ pile: m.pile, dock: m.dock }))
}
/** R2: the part itself carries the one-line ellipsis. */
function assertEllipsis(part, note) {
  assert.equal(part.style['text-overflow'], 'ellipsis', note + ': ' + part.role + ' ends in an ellipsis: ' + show(part.style))
  assert.ok(part.style['text-wrap-mode'] === 'nowrap' || /nowrap|pre/.test(part.style['white-space']), note + ': ' + part.role + ' does not wrap: ' + show(part.style))
  assert.notEqual(part.style['overflow-x'], 'visible', note + ': ' + part.role + ' clips its text: ' + show(part.style))
}
/** R2: the part stays on one line (its wide height) and inside the banner. */
function assertLineInside(m, wide, role, note) {
  const now = roleOf(m, role)
  const before = roleOf(wide, role)
  assert.ok(near(now.box.height, before.box.height), note + ': the ' + role + ' stays one line (height ' + before.box.height + ' → ' + now.box.height + ')')
  assert.ok(now.box.left >= m.pile.left - FIT.epsilon && now.box.right <= m.pile.right + FIT.epsilon, note + ': the ' + role + ' is inside the banner: ' + show({ [role]: now.box, pile: m.pile }))
}
/** R2: `whole` | `cut` (truncated with the ellipsis) | `gone` (shrunk to nothing). */
function assertShown(m, wide, role, want, note) {
  const part = roleOf(m, role)
  assert.ok(part, note + ': the ' + role + ' is drawn: ' + show(m.parts.map((p) => p.role)))
  if (want === 'whole') assert.equal(truncated(part), false, note + ': the ' + role + ' is whole (' + part.box.width + 'px for ' + part.ink + 'px of text)')
  if (want === 'cut') { assert.ok(truncated(part) && part.box.width > FIT.epsilon, note + ': the ' + role + ' is truncated (' + part.box.width + 'px for ' + part.ink + 'px of text)'); assertEllipsis(part, note) }
  if (want === 'gone') assert.ok(part.box.width <= FIT.epsilon, note + ': the ' + role + ' gives way first (' + part.box.width + 'px left)')
  assertLineInside(m, wide, role, note)
}
/**
 * From the wide layout: the pile width at which the whole label just fits (padding, border and gaps, the fixed
 * parts, the label's text, an empty peek), and the width of everything but the label and the peek.
 */
function edgeOf(wide) {
  const chrome = wide.pile.width - widthSum(wide.parts)
  const fixed = chrome + widthSum(fixedOf(wide))
  return { fixed, fits: fixed + roleOf(wide, 'label').ink }
}
/** The column width whose dock (and so pile) is `px` wide. */
const columnFor = (wide, px) => px + wide.column.width - wide.dock.width

// ============================================================================ R1 never wider than the dock
for (const shape of Object.keys(TITLES)) {
  for (const width of FIT.widths) {
    fitCase('PILE-FIT-EP-01', shape + ' title, ' + width + 'px', 'R1: a ' + shape + ' front title in a ' + width + 'px column → the pile line is no wider than its dock and stays inside it', async (t) => {
      const { d } = await pileOf(t, TITLES[shape])
      assertWithinDock(await columnAt(d, width), width + 'px')
    })
  }
}

// ============================================================================ R2 truncation per width band (DT, BVA at the label edge)
const BAND = Object.freeze({
  wide: Object.freeze({ row: 'wide column', pile: () => null }),
  fits: Object.freeze({ row: 'label edge + ' + FIT.edge + 'px', pile: (e) => e.fits + FIT.edge }),
  cut: Object.freeze({ row: 'label edge − ' + FIT.edge + 'px', pile: (e) => e.fits - FIT.edge }),
  fixed: Object.freeze({ row: 'fixed parts + ' + FIT.room + 'px', pile: (e) => e.fixed + FIT.room }),
})
/** [title shape, band, label, peek]. */
const TRUNCATION = Object.freeze([
  ['short', BAND.wide, 'whole', 'whole'],
  ...['words', 'token'].flatMap((shape) => [
    [shape, BAND.wide, 'whole', 'cut'],
    [shape, BAND.fits, 'whole', 'cut'],
    [shape, BAND.cut, 'cut', 'gone'],
    [shape, BAND.fixed, 'cut', 'gone'],
  ]),
])
for (const [shape, band, label, peek] of TRUNCATION) {
  fitCase('PILE-FIT-DT-01', shape + ' title, ' + band.row, 'R1/R2: a ' + shape + ' front title, ' + band.row + ' → the label ' + label + ', the peek ' + peek + '; one line, inside the banner, the banner as high as wide and within its dock', async (t) => {
    const { d, wide } = await pileOf(t, TITLES[shape])
    assert.equal(truncated(roleOf(wide, 'label')), false, 'precondition: the wide label is whole: ' + show(roleOf(wide, 'label')))
    const px = band.pile(edgeOf(wide))
    const m = px === null ? wide : await columnAt(d, columnFor(wide, px))
    const note = band.row + (px === null ? '' : ' (pile ' + px.toFixed(1) + 'px)')
    assertWithinDock(m, note)
    assert.ok(near(m.pile.height, wide.pile.height), note + ': the banner keeps its height (' + wide.pile.height + ' → ' + m.pile.height + ')')
    assertShown(m, wide, 'label', label, note)
    assertShown(m, wide, 'peek', peek, note)
  })
}

// ============================================================================ R3 fixed parts keep their size
/** Wait until the deck window has closed. */
async function untilClosed(d) {
  const end = Date.now() + FIT.closeMs
  while ((await d.state()).deck !== null && Date.now() < end) await sleep(FIT.pollMs)
}
/**
 * A pile with every optional part: 100 entries ("99+"), one answered (the tick), then an arrival while closed
 * (the dot), long titles; answers the page and its wide layout.
 */
async function fullPile(t) {
  const d = await live.open(t, { width: FIT.wide })
  const card = qCard(Array.from({ length: FIT.many }, (_x, i) => free('q' + i, TITLES.words + ' ' + (i + 1))))
  await d.deliver(deckFrame([card]))
  // Opened by script, not by a pointer: a pile wider than the viewport (the bug) has its centre off screen.
  await d.run('document.querySelector(' + show(HOOK.toggle) + ').click(), true')
  assert.ok(await d.wait('document.querySelector(' + show(HOOK.front) + ')'), 'precondition: the deck opens')
  await d.settle()
  await d.replace('FBTEST fit')
  await d.key('Enter')
  await d.clickOn(HOOK.close)
  await untilClosed(d)
  await d.deliver(deckFrame([card, qCard([free('q', TITLES.token)])]))
  const wide = await measure(d)
  const roles = wide?.parts.map((p) => p.role) ?? []
  assert.ok(roles.includes('dot') && roles.includes('tick') && fixedOf(wide).length >= 4, 'precondition: tag, dot, tick and chevron are drawn: ' + show(wide?.parts.map((p) => [p.role, p.text])))
  assert.ok(roleOf(wide, 'label').text.includes(WORDS.cap), 'precondition: the label reads 99+: ' + roleOf(wide, 'label').text)
  return { d, wide }
}
for (const width of FIT.partWidths) {
  fitCase('PILE-FIT-EP-02', 'all parts, ' + width + 'px', 'R1/R3: with the tag, the dot, the label at 99+, the peek, the tick and the chevron, a ' + width + 'px column → every fixed part keeps its wide width (it does not shrink), the label one line, the pile within its dock', async (t) => {
    const { d, wide } = await fullPile(t)
    const m = await columnAt(d, width)
    const note = width + 'px'
    assertWithinDock(m, note)
    const fixedWide = fixedOf(wide)
    fixedOf(m).forEach((part, i) => {
      const what = note + ': the ' + part.role + ' part ' + show(part.text)
      assert.equal(part.style['flex-shrink'], '0', what + ' does not shrink')
      assert.ok(near(part.box.width, fixedWide[i].box.width), what + ' keeps its size (' + fixedWide[i].box.width + ' → ' + part.box.width + 'px)')
    })
    assertLineInside(m, wide, 'label', note)
  })
}

// ============================================================================ R4 nothing changes at wide widths
fitCase('PILE-FIT-EP-03', 'look at ' + FIT.wide + 'px', 'R4: a short title at a wide column → the pile is 100% of its dock, 40px high, its margin, padding, border, radius, font, colours and shadow as before the fix', async (t) => {
  const { d, wide } = await pileOf(t, TITLES.short)
  assert.ok(near(wide.pile.width, wide.dock.width), 'the pile fills its dock: ' + show({ pile: wide.pile, dock: wide.dock }))
  const { look } = await measure(d, true)
  for (const [name, value] of Object.entries(BASE.box)) assert.equal(look.pile[name], value, name)
  for (const name of BASE.look) assert.equal(look.pile[name], look.tokens[name], name + ' is the token\'s')
})

for (const width of COMPOSER.widths) {
  const dock = Math.min(width - 2 * COMPOSER.clearance - 4 * COMPOSER.inset, COMPOSER.cardMax - 4 * COMPOSER.inset)
  fitCase('PILE-FIT-BVA-01', width + 'px column', 'R4: DSH\'s composer variables (clearance ' + COMPOSER.clearance + ', inset ' + COMPOSER.inset + ', card max ' + COMPOSER.cardMax + ') in a ' + width + 'px column → the dock is ' + dock + 'px, centred, and the pile fills it', async (t) => {
    const { d } = await pileOf(t, TITLES.short)
    const m = await columnAt(d, width, composerVars)
    assert.ok(near(m.dock.width, dock), 'dock width ' + m.dock.width + ', want ' + dock)
    assert.ok(near(m.dock.left - m.column.left, m.column.right - m.dock.right), 'the dock is centred: ' + show({ dock: m.dock, column: m.column }))
    assert.ok(near(m.pile.width, m.dock.width), 'the pile fills its dock: ' + show({ pile: m.pile, dock: m.dock }))
  })
}
