/**
 * FISH-EYE rows: the Fishball fish's eye follows main's colour (the lead's requirement C, 2026-12-20;
 * amenities/taskboard/docs/project-icon.md "Main theme colour").
 * - sidebar brand (client.brand.js): the Fishball theme's eye path is painted from the accent variable
 *   (style fill var(--fb-brand-accent, #EC0A6E)); main's seed is that variable on the mark when main's icon is coloured;
 * - fishball-page: <html> carries --fishball-fish-eye = url("data:image/svg+xml,...") of the eye in main's seed while core's
 *   strip frame mainIcon has a coloured drawn icon, in every view (a task view too); removed without colour or icon; the
 *   reply avatar CSS reads var(--fishball-fish-eye, <the magenta eye>).
 * Techniques: EP (each palette colour; no colour; null), ST (none → blue → glyph → blue → null; main view → task view →
 * a new main icon in the task view). Harness: ./project-icon/brand.mjs and ./project-icon/page.mjs.
 */
import assert from 'node:assert/strict'
import { caseTest } from 'fishball-test-helpers/cases'
import { until } from 'fishball-test-helpers/wait'
import { AVATAR, THEME } from './support/brand.mjs'
import { brandPage } from './support/brand-shell.mjs'
import { markNodes, shown } from './project-icon/brand.mjs'
import { iconPage } from './project-icon/page.mjs'
import { COLORS, HOOK, ICON, SEED, THEME_ACCENT } from './project-icon/constants.mjs'

const EYE = Object.freeze({
  rootVar: '--fishball-fish-eye',
  brandFill: 'var(' + HOOK.accentVar + ', ' + THEME_ACCENT.fishball + ')',
  dataUrl: /^url\(\s*["']?data:image\/svg\+xml,/,
  fallback: /var\(\s*--fishball-fish-eye\s*,/,
  task: Object.freeze({ taskId: 't_fbtest_eye', sessionId: 'session-fbtest-eye-task' }),
  view: 'fishballPageView', readyHook: 'data-fishball-session', mainViewHook: 'data-fishball-main-view',
})
const squash = (v) => String(v ?? '').replace(/\s+/g, '').toLowerCase()
const decoded = (v) => { try { return decodeURIComponent(v) } catch { return v } }

// ================================================================ the sidebar brand
caseTest('FISH-EYE-EP-01', 'brand eye', 'Fishball theme, no main icon or one without colour → the mark\'s eye path is painted style fill ' + EYE.brandFill, async (c) => {
  for (const mainIcon of [null, undefined]) {
    const p = await brandPage(c)
    await shown(p, { theme: THEME.fishball, mainIcon })
    const eyes = markNodes(p).filter((n) => n.tag === 'path' && n.props.d === AVATAR.fish.eye)
    assert.equal(eyes.length, 1, 'eye paths: ' + eyes.length)
    assert.equal(squash(eyes[0].props.style?.fill), squash(EYE.brandFill), 'eye style ' + JSON.stringify(eyes[0].props.style) + ' fill prop ' + eyes[0].props.fill)
  }
})
for (const color of COLORS) {
  caseTest('FISH-EYE-EP-02', color, 'main icon coloured ' + color + ' → the mark carries ' + HOOK.accentVar + ' = ' + SEED[color] + ' (what the eye reads)', async (c) => {
    const p = await brandPage(c)
    await shown(p, { theme: THEME.fishball, mainIcon: ICON.colored(color) })
    assert.equal(squash(p.markRoot()?.props?.style?.[HOOK.accentVar]), SEED[color])
  })
}

// ================================================================ fishball-page's root variable
const eyeOf = (p) => p.rootStyle.getPropertyValue(EYE.rootVar)
function assertEye(p, seed, why) {
  const value = eyeOf(p)
  assert.match(value, EYE.dataUrl, why + ': ' + EYE.rootVar + ' = ' + JSON.stringify(value))
  const svg = decoded(value).toLowerCase()
  assert.ok(svg.includes(seed), why + ': no ' + seed + ' in ' + svg)
  assert.ok(!svg.includes(THEME_ACCENT.fishball.toLowerCase()), why + ': still magenta: ' + svg)
  assert.ok(svg.includes(AVATAR.fish.eye.toLowerCase()), why + ': not the eye path: ' + svg)
}
const assertNoEye = (p, why) => assert.equal(eyeOf(p), '', why + ': ' + EYE.rootVar + ' left: ' + eyeOf(p))

caseTest('FISH-EYE-CSS-01', 'avatar fallback', 'the page\'s reply-avatar CSS reads var(' + EYE.rootVar + ', <the magenta eye>)', async (c) => {
  const p = await iconPage(c)
  const css = p.page.styles().join('\n')
  const at = css.search(EYE.fallback)
  assert.ok(at >= 0, 'no var(' + EYE.rootVar + ', …) in the page CSS')
  // Decode only the fallback's own url("…"): a cut through other CSS may hold a lone % that would not decode.
  const url = /url\(\s*"([^"]*)"/.exec(css.slice(at))?.[1] ?? ''
  const fallback = decoded(url).toLowerCase()
  assert.ok(fallback.includes(AVATAR.fish.eye.toLowerCase()), 'the fallback is not the eye path: ' + fallback)
  assert.ok(fallback.includes(THEME_ACCENT.fishball.toLowerCase()), 'the fallback is not the magenta eye: ' + fallback)
})
for (const color of COLORS) {
  caseTest('FISH-EYE-EP-03', color, 'main view, main icon coloured ' + color + ' → <html> ' + EYE.rootVar + ' is a data: SVG of the eye in ' + SEED[color], async (c) => {
    const p = await iconPage(c, { mainIcon: ICON.colored(color) })
    assertEye(p, SEED[color], color)
  })
}
caseTest('FISH-EYE-EP-04', 'no colour', 'no strip frame, mainIcon null, or an icon without colour → no ' + EYE.rootVar, async (c) => {
  assertNoEye(await iconPage(c), 'no strip frame')
  assertNoEye(await iconPage(c, { mainIcon: null }), 'null')
  assertNoEye(await iconPage(c, { mainIcon: ICON.glyph() }), 'glyph')
})
caseTest('FISH-EYE-ST-01', 'live', 'none → blue (eye) → glyph (removed) → blue (eye) → null (removed)', async (c) => {
  const p = await iconPage(c)
  assertNoEye(p, 'none')
  await p.strip(ICON.colored('blue', 1))
  assertEye(p, SEED.blue, 'blue')
  await p.strip(ICON.glyph(2))
  assertNoEye(p, 'glyph')
  await p.strip(ICON.colored('blue', 3))
  assertEye(p, SEED.blue, 'blue again')
  await p.strip(null)
  assertNoEye(p, 'null')
})
caseTest('FISH-EYE-ST-02', 'task view', 'main icon blue, a task session opened (task view: ready, not main-view) → ' + EYE.rootVar + ' still the blue eye; a new main icon in the task view follows (amber), then mainIcon null removes it', async (c) => {
  const p = await iconPage(c, { mainIcon: ICON.colored('blue', 1), sessions: [EYE.task.sessionId] })
  assert.ok(await until(async () => { await p.page.settle(); return typeof p.view()?.openTask === 'function' && p.html.hasAttribute(EYE.mainViewHook) }, 1500, 10), 'main view not ready')
  assertEye(p, SEED.blue, 'main view')
  assert.equal(await p.view().openTask(EYE.task), true, 'openTask refused')
  await p.page.settle()
  assert.equal(p.html.hasAttribute(EYE.mainViewHook), false, 'still main view')
  assert.equal(p.html.hasAttribute(EYE.readyHook), true, 'task view not ready')
  assertEye(p, SEED.blue, 'task view')
  await p.strip(ICON.colored('amber', 2))
  assertEye(p, SEED.amber, 'task view, new main icon')
  await p.strip(null)
  assertNoEye(p, 'task view, main icon null')
})
