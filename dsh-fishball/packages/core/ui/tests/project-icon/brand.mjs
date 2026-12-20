/**
 * PI-BRAND rows: main's self-drawn icon in fishball-ui's sidebar brand (client.brand.js), from core's strip frame
 * `mainIcon`. Requirements (the lead, 2026-12-20; amenities/taskboard/docs/project-icon.md "Main theme colour"):
 * - a drawn icon replaces the Logo theme's art ([data-fishball-logo-art="drawn"]) in both themes; the theme
 *   itself (data-fishball-logo-theme) is unchanged; null → the fish / DSH's whale as before;
 * - with iconColor the tag's hard-shadow accent is the colour's seed (--fb-brand-accent inline on the mark and the
 *   name occupants); without a colour the theme's accent stays (#EC0A6E / #4D6BFE);
 * - shapes outside the whitelist never create nodes and fall back to the logo;
 * - a changed icon fades in, and under (prefers-reduced-motion: reduce) it does not.
 * Also TGT-VIEW mainIcon rows: the strip frame (targetsView) mirrors core's `mainIcon`, null when none or off.
 *
 * Techniques: DT (theme × mainIcon none / glyph / colour), EP (each palette colour; each malicious payload),
 * BVA (shapes 1 | 64 | 65; viewBox size 512 | 513), ST (none → icon → other icon → none), browser rows
 * (computed shadow and animation) skip where no Chromium exists. Harness: ../support/brand-shell.mjs (the real
 * client and chunks in a scripted DSH page), ../brand/motion.mjs (headless Chromium).
 */
import assert from 'node:assert/strict'
import { after } from 'node:test'
import { caseTest } from 'fishball-test-helpers/cases'
import { findAll } from 'fishball-test-helpers/react-shim'
import { BRAND_FIXTURE, DSH_MARK, THEME } from '../support/brand.mjs'
import { brandPage } from '../support/brand-shell.mjs'
import { SEAM_STATUS, plain, snapshotOf, viewModule } from '../support/b-targets.mjs'
import { THEME as DSH_THEME } from '../support/contrast.mjs'
import { hasChrome, measureAccent, measureMotion, stopMotionBrowser } from '../brand/motion.mjs'
import { ALLOWED, COLORS, HOOK, ICON, INJECTED, MALICIOUS, SEED, THEME_ACCENT } from './constants.mjs'

const show = (v) => JSON.stringify(v)
const THEMES = Object.freeze([THEME.fishball, THEME.deepseek])
const lower = (v) => String(v ?? '').toLowerCase()
const browserRow = (id, row, title, fn) => caseTest(id, row, title, async (c) => {
  if (!hasChrome()) { c.skip('no Chromium binary'); return }
  await fn(c)
})

/** The asks topic connected, then the strip frame with `theme` and `mainIcon` (absent when undefined). */
export async function shown(p, { theme = THEME.fishball, mainIcon, cards = 0 } = {}) {
  await p.deliver('asks', { managerSessionId: BRAND_FIXTURE.manager, cards: Array.from({ length: cards }, () => ({ state: 'open' })) })
  await strip(p, theme, mainIcon)
  // DSH's sessions list as it is once loaded (phase ready), so the brand has its full state (a later change fades).
  await p.setSessions({ phase: 'ready', byId: { [BRAND_FIXTURE.manager]: { id: BRAND_FIXTURE.manager, running: false, blank: false } } })
}
const strip = (p, theme, mainIcon) => p.deliver('strip', { on: true, brandStyle: theme, ...(mainIcon === undefined ? {} : { mainIcon }) })
export const markNodes = (p) => (p.markRoot() ? findAll([p.markRoot()], () => true) : [])
const artOf = (p) => markNodes(p).map((n) => n.props[HOOK.art]).find((v) => v !== undefined)
const fishLogos = (p) => markNodes(p).filter((n) => n.props['data-primitive'] === DSH_MARK.primitive)
const accentOf = (node) => node?.props?.style?.[HOOK.accentVar]

/** The mark draws `value`'s glyph: one svg whose viewBox is the icon's, its shapes the icon's tags and geometry, no FishLogo. */
function assertDrawn(p, value, why) {
  assert.equal(artOf(p), HOOK.drawn, why + ': ' + HOOK.art)
  assert.deepEqual(fishLogos(p), [], why + ': DSH\'s FishLogo is drawn')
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
/** The theme's own art: the fish (no FishLogo) or DSH's whale (FishLogo); no drawn art. */
function assertLogo(p, theme, why) {
  assert.equal(p.markRoot()?.props[HOOK.theme], theme, why + ': theme hook')
  assert.notEqual(artOf(p), HOOK.drawn, why + ': still drawn')
  if (theme === THEME.deepseek) assert.equal(fishLogos(p).length, 1, why + ': DSH\'s FishLogo is not drawn')
  else assert.deepEqual(fishLogos(p), [], why + ': FishLogo drawn in the fishball theme')
}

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

  // ================================================================ the brand mark
  for (const theme of THEMES) {
    for (const [kind, value] of [['colour', ICON.colored('amber')], ['no colour', ICON.glyph()], ['every tag', ICON.six()]]) {
      caseTest('PI-BRAND-DT-01', theme + ', ' + kind, 'Logo theme ' + theme + ' and a drawn main icon (' + kind + ') → the mark draws the icon ([' + HOOK.art + '="drawn"], its viewBox and shapes, no fish or whale); ' + HOOK.theme + ' stays ' + theme, async (c) => {
        const p = await brandPage(c)
        await shown(p, { theme, mainIcon: value })
        assertDrawn(p, value, theme + ' ' + kind)
        assert.equal(p.markRoot()?.props[HOOK.theme], theme, 'the theme changed')
      })
    }
    caseTest('PI-BRAND-DT-01', theme + ', none', 'Logo theme ' + theme + ' and mainIcon null or absent → the theme\'s own art as before, no inline accent', async (c) => {
      for (const mainIcon of [null, undefined]) {
        const p = await brandPage(c)
        await shown(p, { theme, mainIcon })
        assertLogo(p, theme, show(mainIcon))
        assert.equal(accentOf(p.markRoot()), undefined, 'an accent on the mark')
        assert.equal(accentOf(p.nameRoot()), undefined, 'an accent on the name')
      }
    })
  }
  for (const color of COLORS) {
    caseTest('PI-BRAND-EP-01', color, 'mainIcon with iconColor ' + color + ' → ' + HOOK.accentVar + ' inline on the mark and the name is the seed ' + SEED[color] + ' (both themes)', async (c) => {
      for (const theme of THEMES) {
        const p = await brandPage(c)
        await shown(p, { theme, mainIcon: ICON.colored(color) })
        assert.equal(lower(accentOf(p.markRoot())), SEED[color], theme + ': mark accent')
        assert.equal(lower(accentOf(p.nameRoot())), SEED[color], theme + ': name accent')
      }
    })
  }
  caseTest('PI-BRAND-EP-02', 'no colour', 'a drawn icon without iconColor (null, absent, or a key outside the palette) sets no inline accent: the theme\'s accent stays', async (c) => {
    const glyph = ICON.glyph()
    for (const value of [glyph, { drawnIcon: glyph.drawnIcon, iconRevision: 2 }, { ...glyph, iconColor: 'red' }]) {
      const p = await brandPage(c)
      await shown(p, { mainIcon: value })
      assert.equal(artOf(p), HOOK.drawn, show(value.iconColor) + ': not drawn')
      assert.equal(accentOf(p.markRoot()), undefined, show(value.iconColor) + ': mark accent')
      assert.equal(accentOf(p.nameRoot()), undefined, show(value.iconColor) + ': name accent')
    }
  })
  for (const [label, value, drawn] of [['1 shape', ICON.shapes(1), true], ['64 shapes', ICON.shapes(64), true], ['viewBox size 1', ICON.sized(1), true], ['viewBox size 512', ICON.sized(512), true]]) {
    caseTest('PI-BRAND-BVA-01', label, label + ' (inside the whitelist bounds) is drawn', async (c) => {
      const p = await brandPage(c)
      await shown(p, { mainIcon: value })
      if (drawn) assertDrawn(p, value, label)
    })
  }
  caseTest('PI-BRAND-ST-01', 'none → icon → other → none', 'live strip frames: none (fish) → A (drawn, seed accent) → B without colour (drawn B, no accent) → null (the fish again, no accent); the deepseek theme frame then null → DSH\'s whale; no new stream', async (c) => {
    const p = await brandPage(c)
    await shown(p, {})
    const streams = p.sources.opened.length
    assertLogo(p, THEME.fishball, 'none')
    const a = ICON.colored('violet', 1)
    await strip(p, THEME.fishball, a)
    assertDrawn(p, a, 'A')
    assert.equal(lower(accentOf(p.markRoot())), SEED.violet)
    const b = ICON.glyph(2)
    await strip(p, THEME.fishball, b)
    assertDrawn(p, b, 'B')
    assert.equal(accentOf(p.markRoot()), undefined, 'B kept A\'s accent')
    await strip(p, THEME.fishball, null)
    assertLogo(p, THEME.fishball, 'null')
    await strip(p, THEME.deepseek, null)
    assertLogo(p, THEME.deepseek, 'deepseek null')
    assert.equal(p.sources.opened.length, streams, 'a stream was reopened')
  })
  for (const [label, value] of MALICIOUS) {
    caseTest('PI-BRAND-SEC-01', label, 'mainIcon with ' + label + ' → no node from it: the theme\'s logo, no drawn art, no accent, no element outside svg/path/circle/rect/line/polyline/polygon, no on*/href/style/class prop, no injected text', async (c) => {
      for (const theme of THEMES) {
        const p = await brandPage(c)
        await shown(p, { theme, mainIcon: value })
        assertLogo(p, theme, theme + ' ' + label)
        assert.equal(accentOf(p.markRoot()), undefined, 'an accent from a refused icon')
        const nodes = markNodes(p)
        const svgish = nodes.filter((n) => n.tag === 'svg' || ALLOWED.shapeTags.includes(n.tag) || ['script', 'foreignObject', 'image', 'g', 'a', 'use'].includes(n.tag))
        assert.deepEqual(svgish.filter((n) => !ALLOWED.tags.includes(n.tag)).map((n) => n.tag), [], 'a node outside the whitelist')
        const bad = nodes.flatMap((n) => Object.keys(n.props).filter((k) => /^on[a-z]/i.test(k) && typeof n.props[k] === 'string' || /href/i.test(k) || k === 'dangerouslySetInnerHTML').map((k) => n.tag + '.' + k))
        assert.deepEqual(bad, [], 'an injected prop')
        const texts = nodes.flatMap((n) => [...Object.values(n.props), ...Object.values(n.props.style ?? {}), ...(n.children ?? [])].filter((v) => typeof v === 'string'))
        assert.deepEqual(texts.filter((v) => v.includes(INJECTED.marker)), [], 'injected text reached the tree')
      }
    })
  }

  // ================================================================ browser: the computed accent and the fade
  const rgbOf = (hex) => hex.slice(1).match(/../g).map((d) => parseInt(d, 16))
  const shadowHas = (shadow, hex) => { const want = rgbOf(hex); return [...String(shadow).matchAll(/rgba?\(([^)]*)\)/g)].some((m) => { const [r, g, b] = m[1].split(',').map((x) => Number(x.trim())); return r === want[0] && g === want[1] && b === want[2] }) }
  for (const theme of THEMES) {
    browserRow('PI-BRAND-EP-03', theme, '(Chromium, DSH light) the tag\'s hard shadow: theme ' + theme + ' with no icon or an icon without colour → ' + THEME_ACCENT[theme] + '; with iconColor blue → ' + SEED.blue + ' and not ' + THEME_ACCENT[theme], async (c) => {
      const dsh = DSH_THEME.all()[0]
      for (const [label, mainIcon, expected, absent] of [['none', null, THEME_ACCENT[theme], null], ['no colour', ICON.glyph(), THEME_ACCENT[theme], null], ['blue', ICON.colored('blue'), SEED.blue, THEME_ACCENT[theme]]]) {
        const p = await brandPage(c)
        await shown(p, { theme, mainIcon, cards: 1 })
        const drawn = await measureAccent(p.brandButton(), p.styleText(), dsh)
        assert.equal(drawn.missing, undefined, label + ': ' + show(drawn.missing))
        assert.ok(shadowHas(drawn.shadow, expected), label + ': the shadow ' + drawn.shadow + ' has no ' + expected)
        if (absent) assert.equal(shadowHas(drawn.shadow, absent), false, label + ': the theme accent is still drawn: ' + drawn.shadow)
      }
    })
  }
  browserRow('PI-BRAND-ST-02', 'fade and reduced motion', '(Chromium) idle; icon A then a changed icon B: without a reduced-motion preference the new icon animates in (a fade); with (prefers-reduced-motion: reduce) nothing animates', async (c) => {
    const run = async (reduced) => {
      const p = await brandPage(c, { reducedMotion: reduced })
      await shown(p, { mainIcon: ICON.colored('mint', 1) })
      await strip(p, THEME.fishball, ICON.colored('amber', 2))
      return measureMotion(p.markRoot(), p.styleText(), reduced)
    }
    const moving = await run(false)
    assert.ok(moving.animated.length > 0, 'the changed icon does not fade in: ' + show(moving))
    const still = await run(true)
    assert.deepEqual(still.animated, [], 'it animates under reduced motion')
  })
  after(stopMotionBrowser)
}