/**
 * Main-session appearance card in a real browser (lead's defect list D5/D6, 2026-12-21; approved prototype
 * docs/design/main-session-appearance/index.html lines 76 and 114-137). The card the scripted page renders (./appearance.mjs
 * openAppearance) is written into DSH's styled document (fishball-test-helpers/browser documentOf, light or dark) and
 * measured in headless Chromium; rows skip where no Chromium exists.
 *
 * Parts are found through the card's public marks and the prototype's structure only: a radio's drawn box is the
 * element after the radio (`input:checked + .choice/.swatch`), a swatch's dot holds its tick svg, an icon choice holds its
 * glyph svg and a tick box holding another svg, the preview's brand holds the mark tile and the sidebar toggle glyph, and
 * the sidebar and stage enclose the brand. The query container is the nearest ancestor of the preview whose computed
 * container-type is not normal; its content width is set per row.
 *
 * Requirements covered: D5 the chosen Custom's tick is primary ink (the card title's colour) on the card's paper (the
 * card's background), 2px padding, round, and contrasts with that backing for white and black hexes; a chosen preset's
 * tick stays white with no backing. D6 the ≤665px and ≤380px tiers' metrics, and no swatch label overflows its swatch
 * in a 256px container. R6a (2026-12-22) the chosen Custom's backing is the tick's own 16px box, inside the 22px dot and the
 * narrow card's 18px one. R6b the card's surface / ink, and the chosen options' outline, glyph and tick backing, are the
 * theme's pair, and so is each preview tile's fill and glyph (2026-12-23). Techniques: EP (every preset, Custom light and dark extremes, both themes), BVA (container width
 * 666 / 665 / 381 / 380 / 256), DT (R6b, preview tiles: theme × palette or mixed colour).
 */
import assert from 'node:assert/strict'
import { after } from 'node:test'
import { chromeBinary, documentOf, measure, stopBrowser } from 'fishball-test-helpers/browser'
import { caseTest } from 'fishball-test-helpers/cases'
import { findAll, textOf } from 'fishball-test-helpers/react-shim'
import { WCAG, contrast, parseColour } from 'fishball-test-helpers/wcag'
import { APPEARANCE as A, APPEARANCE_LOOK as LOOK } from './constants.mjs'
import { openAppearance } from './appearance.mjs'
import { show } from './page.mjs'

const M = A.mark
const [LIGHT] = LOOK.themes
const browserCase = (id, row, title, fn) => caseTest(id, row, title, async (t) => {
  if (!chromeBinary()) { t.skip('no Chromium binary'); return }
  await fn(t)
})

/** A copy of a rendered host node without its <style> children (their text goes to the document's sheets instead, unescaped). */
const unstyled = (node) => (typeof node === 'string' ? node : node.tag === 'style' ? '' : { ...node, children: (node.children ?? []).map(unstyled) })
/** DSH's document (light or dark) holding the card as the page draws it now, with the page's own and the card's sheets. */
function cardDocument(c, theme) {
  const card = c.card()
  const sheets = [...c.page.world.page.styleTexts(), ...findAll([card], (n) => n.tag === 'style').map(textOf)]
  return documentOf({ tree: [unstyled(card)], sheets, dark: theme.dark })
}

// ---- Chromium page functions (self-contained) ----
/** The chosen colour's tick: its computed paint and box, the card's paper (the first opaque background from the card out) and ink (its title). */
const TICK = String(function tick(arg) {
  const css = (el) => getComputedStyle(el)
  const radio = document.querySelector('[' + arg.color + ']:checked')
  const svg = radio?.nextElementSibling?.querySelector('svg')
  const card = document.querySelector('[' + arg.card + ']')
  if (!svg || !card) return { missing: !svg ? 'the chosen swatch tick' : 'the card' }
  let paper = 'rgba(0, 0, 0, 0)'
  for (let at = card; at; at = at.parentElement) { const bg = css(at).backgroundColor; if (!/rgba\(.*,\s*0\)$/.test(bg)) { paper = bg; break } }
  const title = card.querySelector('[aria-level], h1, h2, h3, h4, h5, h6')
  const s = css(svg)
  return {
    key: radio.getAttribute(arg.color), shown: svg.getClientRects().length > 0 && s.display !== 'none',
    color: s.color, background: s.backgroundColor, radius: s.borderTopLeftRadius,
    padding: [s.paddingTop, s.paddingRight, s.paddingBottom, s.paddingLeft],
    ink: title ? css(title).color : null, paper,
  }
})
/** Set the query container's content width, then read every probe's computed value (and the swatch labels' fit). */
const LAYOUT = String(function layout(arg) {
  const q = (sel, root = document) => root.querySelector(sel)
  const stage = q('[' + arg.mark.preview + ']')
  let box = stage
  while (box && getComputedStyle(box).containerType === 'normal') box = box.parentElement
  if (!box) return { missing: 'a query container around the preview' }
  Object.assign(box.style, { boxSizing: 'content-box', width: arg.width + 'px', minWidth: '0', maxWidth: 'none' })
  const radio = (mark, key) => q('[' + mark + '="' + key + '"]')
  const swatch = radio(arg.mark.color, arg.keys.swatch)?.nextElementSibling
  const choice = radio(arg.mark.icon, arg.keys.icon)?.nextElementSibling
  const chosen = q('[' + arg.mark.icon + ']:checked')?.nextElementSibling
  const brand = q('[' + arg.mark.previewMark + ']')?.parentElement
  const parts = {
    swatch, choice,
    palette: radio(arg.mark.color, arg.keys.swatch)?.closest('label')?.parentElement,
    dot: swatch?.querySelector('svg')?.parentElement,
    glyph: choice ? [...choice.children].find((el) => el.tagName.toLowerCase() === 'svg') : null,
    tick: chosen ? [...chosen.children].find((el) => el.tagName.toLowerCase() !== 'svg' && el.querySelector('svg')) : null,
    colors: q('[' + arg.mark.colors + ']'),
    brand, sidebar: brand?.parentElement, stage,
    toggle: brand ? [...brand.children].find((el) => el.tagName.toLowerCase() === 'svg') : null,
  }
  const values = {}
  for (const [part, property] of arg.probes) {
    const el = parts[part]
    values[part + ' ' + property] = !el ? null : property === 'shown' ? el.getClientRects().length > 0 && getComputedStyle(el).display !== 'none' : getComputedStyle(el).getPropertyValue(property)
  }
  // Each swatch label's text box against its swatch's box (half a pixel for subpixel rounding).
  const overflow = []
  for (const input of document.querySelectorAll('[' + arg.mark.color + ']')) {
    const sw = input.nextElementSibling
    const outer = sw.getBoundingClientRect()
    const walker = document.createTreeWalker(sw, NodeFilter.SHOW_TEXT)
    for (let text = walker.nextNode(); text; text = walker.nextNode()) {
      if (!text.textContent.trim()) continue
      const range = document.createRange(); range.selectNodeContents(text)
      for (const r of range.getClientRects()) if (r.left < outer.left - 0.5 || r.right > outer.right + 0.5 || r.top < outer.top - 0.5 || r.bottom > outer.bottom + 0.5) overflow.push({ key: input.getAttribute(arg.mark.color), text: text.textContent.trim(), text_box: [r.left, r.right, r.top, r.bottom], swatch: [outer.left, outer.right, outer.top, outer.bottom] })
    }
    if (sw.scrollWidth > sw.clientWidth) overflow.push({ key: input.getAttribute(arg.mark.color), scrollWidth: sw.scrollWidth, clientWidth: sw.clientWidth })
  }
  const size = (el) => { const r = el?.getBoundingClientRect(); return r ? [r.width, r.height] : null }
  const tick = q('[' + arg.mark.color + ']:checked')?.nextElementSibling?.querySelector('svg')
  return { values, overflow, width: box.getBoundingClientRect().width, tick: size(tick), dot: size(tick?.parentElement) }
})
/** The card's own surface / ink variables, and the chosen icon's and colour's outline, glyph and tick backing. */
const PAIR = String(function pair(arg) {
  const css = (el) => getComputedStyle(el)
  const icon = document.querySelector('[' + arg.mark.icon + ']:checked')?.nextElementSibling
  const swatch = document.querySelector('[' + arg.mark.color + ']:checked')?.nextElementSibling
  const glyph = icon ? [...icon.children].find((el) => el.tagName.toLowerCase() === 'svg') : null
  const tick = icon ? [...icon.children].find((el) => el.tagName.toLowerCase() !== 'svg' && el.querySelector('svg')) : null
  if (!swatch || !glyph || !tick) return { missing: 'a chosen icon with its glyph and tick, or a chosen swatch' }
  return {
    surface: css(icon).getPropertyValue(arg.vars.surface).trim(), ink: css(icon).getPropertyValue(arg.vars.ink).trim(),
    'icon outline': css(icon).borderTopColor, 'icon glyph': css(glyph).color, 'icon tick backing': css(tick).backgroundColor, 'swatch outline': css(swatch).borderTopColor,
  }
})

/** The background and glyph paint of each of the preview's appearance tiles (the brand mark's and the main row's). */
const PREVIEW = String(function preview(arg) {
  const paint = (seat) => {
    const svg = document.querySelector('[' + seat + ']')?.querySelector('svg')
    return svg ? { surface: getComputedStyle(svg.parentElement).backgroundColor, ink: getComputedStyle(svg.querySelector('path')).fill } : null
  }
  return { mark: paint(arg.previewMark), main: paint(arg.previewMain) }
})

const tickArg = Object.freeze({ color: M.color, card: M.card })
const layoutArg = (width) => ({ width, mark: M, keys: LOOK.keys, probes: [...LOOK.stack, ...LOOK.tiny].map(([part, property]) => [part, property]) })
const keyOf = ([part, property]) => part + ' ' + property
/** The expected probes at a tier: the 665px tier, with the 380px tier's values over it. */
const expectedAt = (tiers) => Object.fromEntries(tiers.flatMap((tier) => tier.map((probe) => [keyOf(probe), probe[2]])))
const STACK = expectedAt([LOOK.stack])
const TINY = expectedAt([LOOK.stack, LOOK.tiny])
const pick = (values, keys) => Object.fromEntries(keys.map((key) => [key, values[key]]))

export function registerAppearanceLayoutCases() {
  // ================================================================ D5: the chosen colour's tick
  for (const theme of LOOK.themes) {
    browserCase('APPEAR-TICK-EP-01', theme.id, '(Chromium, DSH ' + theme.id + ') each chosen preset shows a white tick with no backing and no padding; a chosen Custom ' + LOOK.tick.hexes.join(' / ') + ' shows its tick in primary ink (the card title\'s colour) on the card\'s paper, ' + LOOK.tick.custom.padding + ' padding, ' + LOOK.tick.custom.radius + ' radius, at least ' + WCAG.shape + ':1 against that backing', async (t) => {
      const c = await openAppearance(t, { core: { [A.setting]: { icon: 'rocket', color: 'magenta' } } })
      const errors = []
      for (const key of Object.keys(A.colors)) {
        await c.pickColor(key)
        const got = await measure(cardDocument(c, theme), TICK, tickArg)
        const want = { key, shown: true, color: LOOK.tick.preset.color, background: LOOK.tick.preset.background, padding: Array(4).fill(LOOK.tick.preset.padding) }
        const seen = { key: got.key, shown: got.shown, color: got.color, background: got.background, padding: got.padding }
        if (JSON.stringify(seen) !== JSON.stringify(want)) errors.push(key + ': ' + show(seen) + ' want ' + show(want) + (got.missing ? ' (' + got.missing + ')' : ''))
      }
      await c.pickColor(A.custom)
      for (const hex of LOOK.tick.hexes) {
        await c.typeHex(hex)
        const got = await measure(cardDocument(c, theme), TICK, tickArg)
        if (got.missing) { errors.push(hex + ': no ' + got.missing); continue }
        const label = A.custom + ' ' + hex
        if (got.key !== A.custom || !got.shown) errors.push(label + ': the tick is not shown on the chosen Custom: ' + show(got))
        if (got.color !== got.ink) errors.push(label + ': tick colour ' + got.color + ' is not primary ink ' + got.ink)
        if (got.background !== got.paper) errors.push(label + ': tick backing ' + got.background + ' is not the card paper ' + got.paper)
        if (got.padding.some((v) => v !== LOOK.tick.custom.padding)) errors.push(label + ': tick padding ' + show(got.padding))
        if (got.radius !== LOOK.tick.custom.radius) errors.push(label + ': tick radius ' + got.radius)
        if (got.ink && got.paper && contrast(got.ink, got.paper) < WCAG.shape) errors.push(label + ': primary ink ' + got.ink + ' on the card paper ' + got.paper + ' is below ' + WCAG.shape + ':1')
      }
      assert.deepEqual(errors, [], 'tick paint')
    })
  }

  for (const [width, dot] of LOOK.tickBox.dot) {
    browserCase('APPEAR-TICK-BVA-01', width + 'px', '(Chromium) query container ' + width + 'px wide, Custom chosen: the tick with its backing measures ' + LOOK.tickBox.side + 'px (its padding inside), within the ' + dot + 'px dot', async (t) => {
      const c = await openAppearance(t, { core: { [A.setting]: { icon: 'rocket', color: '#fff' } } })
      const got = await measure(cardDocument(c, LIGHT), LAYOUT, layoutArg(width))
      assert.equal(got.missing, undefined, show(got.missing))
      assert.deepEqual({ tick: got.tick, dot: got.dot }, { tick: Array(2).fill(LOOK.tickBox.side), dot: Array(2).fill(dot) })
    })
  }

  // ================================================================ R6b: the theme's surface / ink pair
  for (const theme of LOOK.themes) {
    for (const pair of LOOK.pairs) {
      const { surface, ink } = pair[theme.id]
      browserCase('APPEAR-PAIR-DT-01', theme.id + ' ' + pair.color, '(Chromium, DSH ' + theme.id + ') Rocket · ' + pair.color + ' saved: the card\'s surface is ' + surface + ' and its ink ' + ink + '; the chosen icon\'s outline, glyph and tick backing and the chosen swatch\'s outline are that ink', async (t) => {
        const c = await openAppearance(t, { core: { [A.setting]: { icon: 'rocket', color: pair.color } } })
        const got = await measure(cardDocument(c, theme), PAIR, { mark: M, vars: LOOK.pairVars })
        assert.equal(got.missing, undefined, show(got.missing))
        const expected = Object.fromEntries(Object.keys(got).map((part) => [part, parseColour(part === 'surface' ? surface : ink)]))
        assert.deepEqual(Object.fromEntries(Object.entries(got).map(([part, colour]) => [part, parseColour(colour)])), expected)
      })
    }
  }

  // ================================================================ the preview's tiles (the lead, 2026-12-23)
  for (const theme of LOOK.themes) {
    for (const pair of LOOK.pairs) {
      const { surface, ink } = pair[theme.id]
      browserCase('APPEAR-PAIR-DT-02', theme.id + ' ' + pair.color, '(Chromium, DSH ' + theme.id + ') Rocket · ' + pair.color + ' saved: the preview\'s brand tile and main-row tile are filled ' + surface + ' and their glyphs ' + ink, async (t) => {
        const c = await openAppearance(t, { core: { [A.setting]: { icon: 'rocket', color: pair.color } } })
        const got = await measure(cardDocument(c, theme), PREVIEW, M)
        const want = { surface: parseColour(surface), ink: parseColour(ink) }
        for (const [tile, paint] of Object.entries(got)) assert.deepEqual(paint && { surface: parseColour(paint.surface), ink: parseColour(paint.ink) }, want, 'the ' + tile + ' tile: ' + show(paint))
      })
    }
  }

  // ================================================================ D6: the narrow tiers and the smallest card
  const W = LOOK.widths
  const ROWS = Object.freeze([
    [W.wide, 'wide: every 665px-tier metric differs (the tiers do not apply)', (got) => Object.keys(STACK).filter((key) => got[key] === STACK[key]).map((key) => key + ' already ' + STACK[key])],
    [W.stack, 'the 665px tier', (got) => mismatches(got, STACK)],
    [W.aboveTiny, 'the 665px tier, and no 380px-tier metric', (got) => [...mismatches(got, STACK), ...LOOK.tiny.map(keyOf).filter((key) => got[key] === TINY[key]).map((key) => key + ' already ' + show(TINY[key]))]],
    [W.tiny, 'the 380px tier over the 665px tier', (got) => mismatches(got, TINY)],
  ])
  for (const [width, part, check] of ROWS) {
    browserCase('APPEAR-NARROW-BVA-01', width + 'px', '(Chromium) query container ' + width + 'px wide → ' + part + ' (index.html 114-137: swatch, icon choice, glyph, tick, fieldset spacing, preview sidebar, brand, palette, dot, stage, sidebar toggle)', async (t) => {
      const c = await openAppearance(t)
      const got = await measure(cardDocument(c, LIGHT), LAYOUT, layoutArg(width))
      assert.equal(got.missing, undefined, show(got.missing))
      assert.deepEqual(check(got.values), [], 'at ' + width + 'px: ' + show(pick(got.values, Object.keys(TINY))))
    })
  }
  browserCase('APPEAR-NARROW-BVA-02', W.smallest + 'px', '(Chromium) query container ' + W.smallest + 'px wide, Magenta chosen (bold): no swatch label (Magenta … Custom) overflows its swatch', async (t) => {
    const c = await openAppearance(t)
    const got = await measure(cardDocument(c, LIGHT), LAYOUT, layoutArg(W.smallest))
    assert.equal(got.missing, undefined, show(got.missing))
    assert.deepEqual(got.overflow, [], 'swatch labels overflowing their swatch')
  })

  // The shared headless Chromium would otherwise keep the test process alive.
  after(stopBrowser)
}

/** Probes whose computed value is not the expected one. */
const mismatches = (got, expected) => Object.entries(expected).filter(([key, value]) => got[key] !== value).map(([key, value]) => key + ': ' + show(got[key]) + ' want ' + show(value))
