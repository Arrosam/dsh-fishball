/**
 * MA-BRAND rows: the sidebar brand (client.brand.js) on the Fishball page draws main's appearance. Requirements: the
 * lead's "Main-session appearance" (2026-12-21): effective look = appearanceLookOf(appearanceChoiceOf(core's form
 * value, the strip frame's mainIcon candidate), candidate); the mark [data-fishball-logo-mark] carries
 * data-fishball-logo-art (the shown icon key) and data-fishball-logo-accent (the lowercase accent) and holds a 24px tile
 * [data-fishball-logo-tile] with the 16px glyph; the fish eye is filled with the accent; --fb-brand-accent is inline on
 * the mark and the name; data-fishball-logo-icon-revision only while the drawing shows; never DSH's FishLogo whatever
 * brandStyle says; no data-fishball-logo-theme; the count pill stays #D40063; the strip's own brandStyle is ignored.
 * Techniques: EP (each icon, each colour, custom hex), DT (stored icon/colour × candidate × legacy brandStyle),
 * ST (redraws under a saved choice, live form changes, the form withdrawn). Browser rows (the computed tag shadow and
 * pill) skip where no Chromium exists. Harness: ../support/brand-shell.mjs + ../support/appearance-brand.mjs.
 */
import assert from 'node:assert/strict'
import { after } from 'node:test'
import { caseTest } from 'fishball-test-helpers/cases'
import { brandPage } from '../support/brand-shell.mjs'
import { brandLook, configure, shown, stripOf } from '../support/appearance-brand.mjs'
import { THEME as DSH_THEME, parseColour } from '../support/contrast.mjs'
import { hasChrome, measureAccent, stopMotionBrowser } from '../brand/motion.mjs'
import { ICON } from '../project-icon/constants.mjs'
import { COLOR_KEYS, DEEPSEEK_HEX, DRAWING, ICONS, PILL, SIZE, accentOf, stored } from './constants.mjs'

const show = (v) => JSON.stringify(v)
const browserRow = (id, row, title, fn) => caseTest(id, row, title, async (c) => {
  if (!hasChrome()) { c.skip('no Chromium binary'); return }
  await fn(c)
})

/** The shown look: icon key, accent on every surface, the tile and its 16px glyph, no whale, no theme hook. */
function assertBrand(p, { icon, accent, revision }, why) {
  const look = brandLook(p)
  assert.equal(look.art, icon, why + ': data-fishball-logo-art')
  assert.equal(look.accent, accent, why + ': data-fishball-logo-accent')
  assert.equal(look.markVar, accent, why + ': --fb-brand-accent on the mark')
  assert.equal(look.nameVar, accent, why + ': --fb-brand-accent on the name')
  assert.equal(look.tiles, 1, why + ': tiles in the mark')
  assert.deepEqual(look.glyphs, [[String(SIZE.glyph), String(SIZE.glyph)]], why + ': the glyph svg in the tile')
  assert.equal(look.fishLogos, 0, why + ': DSH\'s FishLogo drawn')
  assert.equal(look.theme, undefined, why + ': data-fishball-logo-theme is still set')
  if (icon === 'fishball') assert.deepEqual(look.eyes, [accent], why + ': the fish eye fill')
  assert.equal(look.revision === undefined ? undefined : String(look.revision), revision === undefined ? undefined : String(revision), why + ': data-fishball-logo-icon-revision')
}
const MAGENTA = accentOf('magenta')

export function registerBrandAppearanceCases() {
  // ================================================================ EP: each icon, each colour
  for (const icon of ICONS) {
    caseTest('MA-BRAND-EP-01', icon, 'stored {' + icon + ', blue} → the mark shows ' + icon + ' in the tile (16px glyph), accent ' + accentOf('blue') + ', no revision hook, no whale', async (c) => {
      const p = await brandPage(c)
      await shown(p, { settings: stored(icon, 'blue') })
      assertBrand(p, { icon, accent: accentOf('blue') }, icon)
    })
  }
  for (const color of [...COLOR_KEYS, '#0af', '#0891B2', '#0AF']) {
    caseTest('MA-BRAND-EP-02', color, 'stored {fishball, ' + color + '} → accent ' + accentOf(color) + ' on data-fishball-logo-accent, --fb-brand-accent (mark and name) and the fish eye', async (c) => {
      const p = await brandPage(c)
      await shown(p, { settings: stored('fishball', color) })
      assertBrand(p, { icon: 'fishball', accent: accentOf(color) }, color)
    })
  }

  // ================================================================ DT: stored × candidate × legacy brandStyle
  const A = ICON.colored('mint', 11)
  const ROWS = [
    ['nothing served, no candidate', undefined, undefined, { icon: 'fishball', accent: MAGENTA }],
    ['{} , candidate mint', {}, A, { icon: DRAWING, accent: accentOf('mint'), revision: 11 }],
    ['{}, candidate without colour', {}, ICON.glyph(12), { icon: DRAWING, accent: MAGENTA, revision: 12 }],
    ['{}, candidate null', {}, null, { icon: 'fishball', accent: MAGENTA }],
    ['{drawing, leaf}, no candidate', stored(DRAWING, 'leaf'), null, { icon: 'fishball', accent: accentOf('leaf') }],
    ['{drawing, leaf}, candidate amber', stored(DRAWING, 'leaf'), ICON.colored('amber', 13), { icon: DRAWING, accent: accentOf('leaf'), revision: 13 }],
    ['{rocket, violet}, candidate mint', stored('rocket', 'violet'), A, { icon: 'rocket', accent: accentOf('violet') }],
    ['brandStyle deepseek, no candidate', { brandStyle: 'deepseek' }, null, { icon: 'fishball', accent: accentOf(DEEPSEEK_HEX) }],
    ['brandStyle deepseek, candidate blue', { brandStyle: 'deepseek' }, ICON.colored('blue', 14), { icon: DRAWING, accent: accentOf('blue'), revision: 14 }],
    ['brandStyle deepseek, {book, coral}', stored('book', 'coral', { brandStyle: 'deepseek' }), null, { icon: 'book', accent: accentOf('coral') }],
    ['invalid {whale, "#0af "}, no candidate', stored('whale', '#0af '), null, { icon: 'fishball', accent: MAGENTA }],
    ['invalid icon Rocket with #0891B2, candidate violet', stored('Rocket', '#0891B2'), ICON.colored('violet', 15), { icon: DRAWING, accent: '#0891b2', revision: 15 }],
  ]
  for (const [label, settings, mainIcon, expected] of ROWS) {
    caseTest('MA-BRAND-DT-01', label, label + ' → ' + show(expected), async (c) => {
      const p = await brandPage(c)
      await shown(p, { settings, mainIcon })
      assertBrand(p, expected, label)
    })
  }
  caseTest('MA-BRAND-DT-02', 'drawing drawn', 'stored {drawing, slate} with a candidate → the tile holds the drawing\'s own svg (its viewBox), its revision on the mark', async (c) => {
    const p = await brandPage(c)
    const value = ICON.sized(48, 21)
    await shown(p, { settings: stored(DRAWING, 'slate'), mainIcon: value })
    assertBrand(p, { icon: DRAWING, accent: accentOf('slate'), revision: 21 }, 'drawing')
    assert.deepEqual(brandLook(p).viewBoxes, [value.drawnIcon.viewBox.join(' ')])
  })
  for (const brandStyle of ['deepseek', 'fishball', 'DeepSeek', undefined]) {
    caseTest('MA-BRAND-EP-03', 'brandStyle ' + brandStyle, 'stored brandStyle ' + show(brandStyle) + ' (form) and a strip frame saying brandStyle deepseek → never DSH\'s FishLogo, no data-fishball-logo-theme', async (c) => {
      const p = await brandPage(c)
      await shown(p, { settings: brandStyle === undefined ? {} : { brandStyle }, strip: { brandStyle: 'deepseek' } })
      const look = brandLook(p)
      assert.equal(look.fishLogos, 0, 'FishLogo drawn')
      assert.equal(look.theme, undefined, 'theme hook')
      assert.equal(look.art, 'fishball')
    })
  }
  caseTest('MA-BRAND-EP-04', 'strip brandStyle ignored', 'the strip frame\'s brandStyle decides nothing: form {} + strip deepseek → magenta; form deepseek + strip fishball → ' + accentOf(DEEPSEEK_HEX), async (c) => {
    const p = await brandPage(c)
    await shown(p, { settings: {}, strip: { brandStyle: 'deepseek' } })
    assertBrand(p, { icon: 'fishball', accent: MAGENTA }, 'strip deepseek')
    const q = await brandPage(c)
    await shown(q, { settings: { brandStyle: 'deepseek' }, strip: { brandStyle: 'fishball' } })
    assertBrand(q, { icon: 'fishball', accent: accentOf(DEEPSEEK_HEX) }, 'form deepseek')
  })

  // ================================================================ ST: redraws and live changes
  caseTest('MA-BRAND-ST-01', 'redraw under a preset', 'stored {rocket, violet}: candidate none → A (mint) → B (amber) → null never changes the mark (rocket, violet, no revision); no stream reopened', async (c) => {
    const p = await brandPage(c)
    await shown(p, { settings: stored('rocket', 'violet') })
    const streams = p.sources.opened.length
    const expected = { icon: 'rocket', accent: accentOf('violet') }
    for (const [label, value] of [['none', undefined], ['A', ICON.colored('mint', 1)], ['B', ICON.colored('amber', 2)], ['null', null]]) {
      if (value !== undefined) await p.deliver('strip', stripOf(value))
      assertBrand(p, expected, label)
    }
    assert.equal(p.sources.opened.length, streams, 'a stream was reopened')
  })
  caseTest('MA-BRAND-ST-02', 'redraw under drawing', 'stored {drawing, slate}: none (fish) → A (mint, rev 1: drawing) → B (amber, rev 2: drawing B) → null (fish) → C (violet, rev 3: drawing again); the accent stays slate throughout', async (c) => {
    const p = await brandPage(c)
    await shown(p, { settings: stored(DRAWING, 'slate') })
    const slate = accentOf('slate')
    assertBrand(p, { icon: 'fishball', accent: slate }, 'none')
    await p.deliver('strip', stripOf(ICON.colored('mint', 1)))
    assertBrand(p, { icon: DRAWING, accent: slate, revision: 1 }, 'A')
    await p.deliver('strip', stripOf(ICON.colored('amber', 2)))
    assertBrand(p, { icon: DRAWING, accent: slate, revision: 2 }, 'B')
    await p.deliver('strip', stripOf(null))
    assertBrand(p, { icon: 'fishball', accent: slate }, 'null')
    await p.deliver('strip', stripOf(ICON.colored('violet', 3)))
    assertBrand(p, { icon: DRAWING, accent: slate, revision: 3 }, 'C')
  })
  caseTest('MA-BRAND-ST-03', 'live form', 'a candidate (blue) shows; core\'s form then changes live: {} (drawing, blue) → {rocket, coral} → {drawing, #0AF} → {flask, #0891B2} → withdrawn (drawing, blue again); no stream reopened', async (c) => {
    const p = await brandPage(c)
    const candidate = ICON.colored('blue', 5)
    await shown(p, { settings: {}, mainIcon: candidate })
    const streams = p.sources.opened.length
    assertBrand(p, { icon: DRAWING, accent: accentOf('blue'), revision: 5 }, '{}')
    for (const [settings, expected] of [
      [stored('rocket', 'coral'), { icon: 'rocket', accent: accentOf('coral') }],
      [stored(DRAWING, '#0AF'), { icon: DRAWING, accent: '#00aaff', revision: 5 }],
      [stored('flask', '#0891B2'), { icon: 'flask', accent: '#0891b2' }],
      [undefined, { icon: DRAWING, accent: accentOf('blue'), revision: 5 }],
    ]) {
      await configure(p, settings)
      assertBrand(p, expected, show(settings))
    }
    assert.equal(p.sources.opened.length, streams, 'a stream was reopened')
  })
  caseTest('MA-BRAND-ST-04', 'untouched legacy follows', 'no stored appearance: the candidate drives the legacy default live — none (fish, magenta) → mint (drawing, mint) → glyph (drawing, magenta) → null (fish, magenta)', async (c) => {
    const p = await brandPage(c)
    await shown(p, { settings: {} })
    assertBrand(p, { icon: 'fishball', accent: MAGENTA }, 'none')
    await p.deliver('strip', stripOf(ICON.colored('mint', 1)))
    assertBrand(p, { icon: DRAWING, accent: accentOf('mint'), revision: 1 }, 'mint')
    await p.deliver('strip', stripOf(ICON.glyph(2)))
    assertBrand(p, { icon: DRAWING, accent: MAGENTA, revision: 2 }, 'glyph')
    await p.deliver('strip', stripOf(null))
    assertBrand(p, { icon: 'fishball', accent: MAGENTA }, 'null')
  })

  // ================================================================ browser: the tag's hard shadow and the pill
  /** Every colour a computed shadow list paints (rgb() or color(srgb …)), as 0..1 channels. */
  const COLOURS = /rgba?\([^)]*\)|color\(srgb[^)]*\)/g
  const shadowHas = (shadow, hex) => {
    const want = [1, 3, 5].map((at) => parseInt(hex.slice(at, at + 2), 16))
    return (String(shadow).match(COLOURS) ?? []).some((text) => { const { r, g, b } = parseColour(text); return [r, g, b].every((v, i) => Math.abs(v * 255 - want[i]) < 1) })
  }
  for (const dsh of DSH_THEME.all()) {
    browserRow('MA-BRAND-EP-05', dsh.id, '(Chromium, DSH ' + dsh.id + ') the tag\'s hard shadow is the accent (default magenta, violet, custom #0AF) and never magenta for another colour; the count pill stays ' + PILL, async (c) => {
      for (const [label, settings, accent] of [['default', {}, MAGENTA], ['violet', stored('rocket', 'violet'), accentOf('violet')], ['custom', stored('chat', '#0AF'), '#00aaff']]) {
        const p = await brandPage(c)
        await shown(p, { settings, cards: 1 })
        const drawn = await measureAccent(p.brandButton(), p.styleText(), dsh)
        assert.equal(drawn.missing, undefined, label + ': ' + show(drawn.missing))
        assert.ok(shadowHas(drawn.shadow, accent), label + ': the shadow ' + drawn.shadow + ' has no ' + accent)
        if (accent !== MAGENTA) assert.equal(shadowHas(drawn.shadow, MAGENTA), false, label + ': still magenta: ' + drawn.shadow)
        assert.equal(drawn.fill, PILL, label + ': the count pill')
      }
    })
  }
  // The shared headless Chromium would otherwise keep the test process alive.
  after(stopMotionBrowser)
}
