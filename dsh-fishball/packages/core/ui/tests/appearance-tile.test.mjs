/**
 * APPEAR-TILE: the appearance tile's paint on the two sidebar surfaces that draw it with the shared rule (the lead,
 * 2026-12-23): fishball-ui's brand mark and fishball-page's main row. The tile's background is the look's surface and its
 * glyph the look's ink, of the scheme DSH shows. Black-box: computed in Chromium from each client's own rules over DSH's
 * light and dark document; the expected colours are main-appearance/constants.mjs's (a palette pair, a mixed pair). The
 * settings card's preview tiles have the same row in fishball-core (tests/settings/appearance-layout.mjs APPEAR-PAIR-DT-02).
 * Technique: DT (surface × scheme × palette / mixed colour).
 */
import { after } from 'node:test'
import assert from 'node:assert/strict'
import { caseTest } from 'fishball-test-helpers/cases'
import { hasChrome } from './brand/motion.mjs'
import { SCHEMES, assertHex, stored, tileOf } from './main-appearance/constants.mjs'
import { shown } from './support/appearance-brand.mjs'
import { appearancePage } from './support/appearance-page.mjs'
import { brandPage } from './support/brand-shell.mjs'
import { THEME, measure, parseColour, stopBrowser, themedDocument } from './support/contrast.mjs'

/** The saved icon: a filled preset, so its glyph's paint is the tile's text colour. */
const ICON = 'rocket'
const COLORS = Object.freeze([['palette', 'violet'], ['mixed', '#0891B2']])
/** Each surface: its drawn node and its client's sheets. */
const SURFACES = Object.freeze([
  ['the sidebar brand mark', async (c, settings) => { const p = await brandPage(c); await shown(p, { settings }); return { node: p.brandButton(), sheets: [p.styleText()] } }],
  ['the page\'s main row', async (c, settings) => { const p = await appearancePage(c, { settings }); return { node: p.mainRow(), sheets: p.page.styles() } }],
])
/** The one icon's tile (the element holding its svg) and the paint of its first shape. */
const PAINT = String(function paint() {
  const glyphs = [...document.querySelectorAll('svg')].filter((svg) => svg.querySelector('path'))
  if (glyphs.length !== 1) return { glyphs: glyphs.length }
  return { glyphs: 1, surface: getComputedStyle(glyphs[0].parentElement).backgroundColor, ink: getComputedStyle(glyphs[0].querySelector('path')).fill }
})
/** A computed colour as #rrggbb, or as it reads when it is not opaque (a missing background). */
const hexOf = (text) => {
  const { r, g, b, a } = parseColour(text)
  return a === 1 ? '#' + [r, g, b].map((v) => Math.round(v * 255).toString(16).padStart(2, '0')).join('') : text
}

for (const [surface, draw] of SURFACES) {
  for (const scheme of SCHEMES) {
    for (const [kind, color] of COLORS) {
      caseTest('APPEAR-TILE-DT-01', [surface, scheme, kind].join(', '), '(Chromium, DSH ' + scheme + ') {' + ICON + ', ' + color + '} saved: the tile of ' + surface + ' is filled with the ' + scheme + ' surface and its glyph with the ' + scheme + ' ink', async (c) => {
        if (!hasChrome()) { c.skip('no Chromium binary'); return }
        const { node, sheets } = await draw(c, stored(ICON, color))
        const got = await measure(themedDocument({ tree: [node], sheets, theme: THEME[scheme] }), PAINT)
        assert.equal(got.glyphs, 1, 'icons drawn')
        const want = tileOf(color)[scheme]
        assertHex(hexOf(got.surface), want.surface, 'the tile\'s background')
        assertHex(hexOf(got.ink), want.ink, 'the glyph\'s colour')
      })
    }
  }
}
after(stopBrowser)
