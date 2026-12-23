/**
 * PI-BRAND rows: main's self-drawn icon in fishball-ui's sidebar brand (client.brand.js), from core's strip frame
 * `mainIcon`. Re-baselined for the main-session appearance (the lead, 2026-12-21): the drawing is a CANDIDATE only.
 * It shows ([data-fishball-logo-art="drawing"], its own viewBox and shapes in the tile) when the stored icon is
 * 'drawing' or no valid icon is stored; its colour is the accent only while no valid colour is stored (the legacy
 * default); otherwise the fish in the chosen colour. The removed behaviour (a drawing replacing either Logo theme's art by
 * itself, the theme hook, no inline accent without a colour) is replaced here:
 * - with no stored appearance a drawn main icon is shown, and --fb-brand-accent (inline on the mark and the name) is its
 *   colour, else the default magenta #EC0A6E;
 * - shapes outside the whitelist never create nodes and fall back to the fish;
 * - a changed icon fades in, and under (prefers-reduced-motion: reduce) it does not.
 * Also TGT-VIEW mainIcon rows: the strip frame (targetsView) mirrors core's `mainIcon`, null when none or off.
 *
 * Techniques: DT (stored setting {} / legacy deepseek / {drawing, leaf} × mainIcon none / glyph / colour), EP (each
 * palette colour; each malicious payload), BVA (shapes 1 | 64; viewBox size 1 | 512), ST (none → icon → other icon →
 * none), browser rows (computed shadow and animation) skip where no Chromium exists. Harness:
 * ../support/brand-shell.mjs and ../support/appearance-brand.mjs, ../brand/motion.mjs (headless Chromium).
 */
import assert from 'node:assert/strict'
import { after } from 'node:test'
import { caseTest } from 'fishball-test-helpers/cases'
import { findAll } from 'fishball-test-helpers/react-shim'
import { DSH_MARK } from '../support/brand.mjs'
import { brandPage } from '../support/brand-shell.mjs'
import { brandLook, markNodes, shown, stripOf } from '../support/appearance-brand.mjs'
import { SEAM_STATUS, plain, snapshotOf, viewModule } from '../support/b-targets.mjs'
import { THEME as DSH_THEME } from '../support/contrast.mjs'
import { hasChrome, measureAccent, measureMotion, stopMotionBrowser } from '../brand/motion.mjs'
import { BOARD, DRAWING, accentOf, stored } from '../main-appearance/constants.mjs'
import { ALLOWED, ICON, INJECTED, MALICIOUS, SEED, THEME_ACCENT } from './constants.mjs'

const show = (v) => JSON.stringify(v)
const MAGENTA = accentOf('magenta')
/** Stored settings under which a valid candidate is shown: none stored, the legacy DeepSeek setting, the drawing chosen. */
const SHOWING = Object.freeze([['nothing stored', {}], ['legacy deepseek', { brandStyle: 'deepseek' }], ['drawing chosen', stored(DRAWING, 'leaf')]])
const browserRow = (id, row, title, fn) => caseTest(id, row, title, async (c) => {
  if (!hasChrome()) { c.skip('no Chromium binary'); return }
  await fn(c)
})

/** The mark draws `value`'s glyph: one svg whose viewBox is the icon's, its shapes the icon's tags and geometry, no FishLogo. */
function assertDrawn(p, value, why) {
  assert.equal(brandLook(p).art, DRAWING, why + ': data-fishball-logo-art')
  assert.equal(String(brandLook(p).revision), String(value.iconRevision), why + ': data-fishball-logo-icon-revision')
  assert.equal(brandLook(p).fishLogos, 0, why + ': DSH\'s FishLogo is drawn')
  const svgs = markNodes(p).filter((n) => n.tag === 'svg' && n.props.viewBox === value.drawnIcon.viewBox.join(' '))
  assert.equal(svgs.length, 1, why + ': svgs with the icon\'s viewBox: ' + svgs.length)
  const shapes = findAll(svgs, (n) => ALLOWED.shapeTags.includes(n.tag))
  assert.deepEqual(shapes.map((n) => n.tag), value.drawnIcon.shapes.map((s) => s.tag), why + ': the shapes')
  for (const [at, shape] of value.drawnIcon.shapes.entries()) {
    for (const [name, v] of Object.entries(shape.attrs)) {
      const react = name.replace(/-([a-z])/g, (_, c) => c.toUpperCase())
      assert.equal(shapes[at].props[name] ?? shapes[at].props[react], v, why + ': shape ' + at + ' ' + name)
    }
  }
}
/** The fish (no drawing, no revision hook, no FishLogo). */
function assertFish(p, why) {
  const look = brandLook(p)
  assert.equal(look.art, 'fishball', why + ': data-fishball-logo-art')
  assert.equal(look.revision, undefined, why + ': a revision hook without a drawing')
  assert.equal(look.fishLogos, 0, why + ': DSH\'s FishLogo is drawn')
}
const assertAccent = (p, accent, why) => assert.deepEqual([brandLook(p).markVar, brandLook(p).nameVar], [accent, accent], why + ': --fb-brand-accent on [mark, name]')

export function registerBrandIconCases() {
  // ================================================================ the strip frame (targetsView)
  const viewOf = async (snapshot) => plain((await viewModule()).targetsView(snapshot, 'en', 'UTC'))
  caseTest('TGT-VIEW-EP-04', 'mainIcon', 'the strip frame\'s mainIcon mirrors core\'s snapshot mainIcon (with and without a colour); null when the snapshot has none (null or absent), and null when Fishball is off even if a value is present', async () => {
    const on = SEAM_STATUS.fishball.on
    for (const value of [ICON.colored(), ICON.glyph()]) assert.deepEqual((await viewOf({ ...snapshotOf([]), mainIcon: value })).mainIcon, value, 'mirrors ' + show(value))
    assert.equal((await viewOf({ ...snapshotOf([], { fishball: on }), mainIcon: null })).mainIcon, null, 'null')
    assert.equal((await viewOf(snapshotOf([], { fishball: on }))).mainIcon, null, 'absent')
    assert.equal((await viewOf({ ...snapshotOf([], { fishball: SEAM_STATUS.fishball.off }), mainIcon: ICON.colored() })).mainIcon, null, 'Fishball off')
    assert.equal((await viewOf(undefined)).mainIcon, null, 'no snapshot')
  })
  for (const word of [BOARD.awaited, BOARD.spoken, BOARD.absent, undefined]) {
    const said = word === undefined ? {} : { [BOARD.field]: word }
    caseTest('TGT-VIEW-EP-08', word ?? 'an older core', 'core\'s ' + BOARD.field + ' ' + (word ?? 'missing') + ' → the strip frame\'s ' + (word ?? 'undefined') + ', with and without a drawing; ' + BOARD.absent + ' when Fishball is off', async () => {
      const view = (await viewModule()).targetsView
      for (const mainIcon of [null, ICON.colored()]) {
        const frame = view({ ...snapshotOf([]), mainIcon, ...said }, 'en', 'UTC')
        assert.deepEqual([frame[BOARD.field], frame.mainIcon], [word, mainIcon], 'on')
        assert.equal(view({ ...snapshotOf([], { fishball: SEAM_STATUS.fishball.off }), mainIcon, ...said }, 'en', 'UTC')[BOARD.field], BOARD.absent, 'off')
      }
    })
  }
  caseTest('TGT-VIEW-EP-08', 'no snapshot', 'no snapshot projects off: ' + BOARD.field + ' ' + BOARD.absent, async () => assert.equal((await viewOf(undefined))[BOARD.field], BOARD.absent))

  // ================================================================ the brand mark
  for (const [setting, settings] of SHOWING) {
    for (const [kind, value] of [['colour', ICON.colored('amber')], ['no colour', ICON.glyph()], ['every tag', ICON.six()]]) {
      caseTest('PI-BRAND-DT-01', setting + ', ' + kind, setting + ' and a drawn main icon (' + kind + ') → the tile draws the icon ([data-fishball-logo-art="drawing"], its viewBox, shapes and revision, no fish or whale)', async (c) => {
        const p = await brandPage(c)
        await shown(p, { settings, mainIcon: value })
        assertDrawn(p, value, setting + ' ' + kind)
      })
    }
    caseTest('PI-BRAND-DT-01', setting + ', none', setting + ' and mainIcon null or absent → the fish, no revision hook', async (c) => {
      for (const mainIcon of [null, undefined]) {
        const p = await brandPage(c)
        await shown(p, { settings, mainIcon })
        assertFish(p, show(mainIcon))
      }
    })
  }
  for (const color of Object.keys(SEED)) {
    caseTest('PI-BRAND-EP-01', color, 'no stored colour, mainIcon with iconColor ' + color + ' → --fb-brand-accent inline on the mark and the name is ' + SEED[color] + ' (the legacy default); a stored colour (coral) wins over it', async (c) => {
      const p = await brandPage(c)
      await shown(p, { settings: {}, mainIcon: ICON.colored(color) })
      assertAccent(p, SEED[color], color)
      const q = await brandPage(c)
      await shown(q, { settings: stored(DRAWING, 'coral'), mainIcon: ICON.colored(color) })
      assertAccent(q, accentOf('coral'), 'stored coral')
    })
  }
  caseTest('PI-BRAND-EP-02', 'no colour', 'no stored colour and a drawn icon without iconColor (null, absent, or a key outside the palette) → the default accent ' + MAGENTA + ' on the mark and the name', async (c) => {
    const glyph = ICON.glyph()
    for (const value of [glyph, { drawnIcon: glyph.drawnIcon, iconRevision: 2 }, { ...glyph, iconColor: 'red' }]) {
      const p = await brandPage(c)
      await shown(p, { settings: {}, mainIcon: value })
      assert.equal(brandLook(p).art, DRAWING, show(value.iconColor) + ': not drawn')
      assertAccent(p, MAGENTA, show(value.iconColor))
    }
  })
  for (const [label, value] of [['1 shape', ICON.shapes(1)], ['64 shapes', ICON.shapes(64)], ['viewBox size 1', ICON.sized(1)], ['viewBox size 512', ICON.sized(512)]]) {
    caseTest('PI-BRAND-BVA-01', label, label + ' (inside the whitelist bounds) is drawn', async (c) => {
      const p = await brandPage(c)
      await shown(p, { settings: {}, mainIcon: value })
      assertDrawn(p, value, label)
    })
  }
  caseTest('PI-BRAND-ST-01', 'none → icon → other → none', 'nothing stored, live strip frames: none (fish, magenta) → A (drawn, violet seed) → B without colour (drawn B, magenta) → null (the fish again, magenta); no new stream', async (c) => {
    const p = await brandPage(c)
    await shown(p, { settings: {} })
    const streams = p.sources.opened.length
    assertFish(p, 'none')
    assertAccent(p, MAGENTA, 'none')
    const a = ICON.colored('violet', 1)
    await p.deliver('strip', stripOf(a))
    assertDrawn(p, a, 'A')
    assertAccent(p, SEED.violet, 'A')
    const b = ICON.glyph(2)
    await p.deliver('strip', stripOf(b))
    assertDrawn(p, b, 'B')
    assertAccent(p, MAGENTA, 'B kept A\'s accent')
    await p.deliver('strip', stripOf(null))
    assertFish(p, 'null')
    assertAccent(p, MAGENTA, 'null')
    assert.equal(p.sources.opened.length, streams, 'a stream was reopened')
  })
  for (const [label, value] of MALICIOUS) {
    caseTest('PI-BRAND-SEC-01', label, 'mainIcon with ' + label + ' (nothing stored, or the drawing chosen) → no node from it: the fish, the default / stored accent, no element outside svg/path/circle/rect/line/polyline/polygon, no on*/href/style/class prop, no injected text', async (c) => {
      for (const [settings, accent] of [[{}, MAGENTA], [stored(DRAWING, 'leaf'), accentOf('leaf')]]) {
        const p = await brandPage(c)
        await shown(p, { settings, mainIcon: value })
        assertFish(p, label)
        assertAccent(p, accent, 'an accent from a refused icon')
        const nodes = markNodes(p)
        const svgish = nodes.filter((n) => n.tag === 'svg' || ALLOWED.shapeTags.includes(n.tag) || ['script', 'foreignObject', 'image', 'g', 'a', 'use'].includes(n.tag))
        assert.deepEqual(svgish.filter((n) => !ALLOWED.tags.includes(n.tag)).map((n) => n.tag), [], 'a node outside the whitelist')
        const bad = nodes.flatMap((n) => Object.keys(n.props).filter((k) => /^on[a-z]/i.test(k) && typeof n.props[k] === 'string' || /href/i.test(k) || k === 'dangerouslySetInnerHTML').map((k) => n.tag + '.' + k))
        assert.deepEqual(bad, [], 'an injected prop')
        const texts = nodes.flatMap((n) => [...Object.values(n.props), ...Object.values(n.props.style ?? {}), ...(n.children ?? [])].filter((v) => typeof v === 'string'))
        assert.deepEqual(texts.filter((v) => v.includes(INJECTED.marker)), [], 'injected text reached the tree')
        assert.equal(nodes.some((n) => n.props['data-primitive'] === DSH_MARK.primitive), false, 'FishLogo drawn')
      }
    })
  }

  // ================================================================ browser: the computed accent and the fade
  const rgbOf = (hex) => hex.slice(1).match(/../g).map((d) => parseInt(d, 16))
  const shadowHas = (shadow, hex) => { const want = rgbOf(hex); return [...String(shadow).matchAll(/rgba?\(([^)]*)\)/g)].some((m) => { const [r, g, b] = m[1].split(',').map((x) => Number(x.trim())); return r === want[0] && g === want[1] && b === want[2] }) }
  browserRow('PI-BRAND-EP-03', 'legacy shadow', '(Chromium, DSH light) nothing stored: no icon or an icon without colour → the tag\'s hard shadow is ' + THEME_ACCENT.fishball + '; with iconColor blue → ' + SEED.blue + ' and not magenta', async (c) => {
    const dsh = DSH_THEME.all()[0]
    for (const [label, mainIcon, expected, absent] of [['none', null, MAGENTA, null], ['no colour', ICON.glyph(), MAGENTA, null], ['blue', ICON.colored('blue'), SEED.blue, MAGENTA]]) {
      const p = await brandPage(c)
      await shown(p, { settings: {}, mainIcon, cards: 1 })
      const drawn = await measureAccent(p.brandButton(), p.styleText(), dsh)
      assert.equal(drawn.missing, undefined, label + ': ' + show(drawn.missing))
      assert.ok(shadowHas(drawn.shadow, expected), label + ': the shadow ' + drawn.shadow + ' has no ' + expected)
      if (absent) assert.equal(shadowHas(drawn.shadow, absent), false, label + ': magenta is still drawn: ' + drawn.shadow)
    }
  })
  browserRow('PI-BRAND-ST-02', 'fade and reduced motion', '(Chromium) nothing stored, idle; icon A then a changed icon B: without a reduced-motion preference the new icon animates in (a fade); with (prefers-reduced-motion: reduce) nothing animates', async (c) => {
    const run = async (reduced) => {
      const p = await brandPage(c, { reducedMotion: reduced })
      await shown(p, { settings: {}, mainIcon: ICON.colored('mint', 1) })
      await p.deliver('strip', stripOf(ICON.colored('amber', 2)))
      return measureMotion(p.markRoot(), p.styleText(), reduced)
    }
    const moving = await run(false)
    assert.ok(moving.animated.length > 0, 'the changed icon does not fade in: ' + show(moving))
    const still = await run(true)
    assert.deepEqual(still.animated, [], 'it animates under reduced motion')
  })
  after(stopMotionBrowser)
}
