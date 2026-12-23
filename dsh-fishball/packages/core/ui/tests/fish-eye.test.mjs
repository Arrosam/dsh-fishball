/**
 * FISH-EYE rows: the Fishball fish's eye is main's accent. Re-baselined for the main-session appearance (the lead,
 * 2026-12-21; it replaces requirement C of 2026-12-20, where the eye followed the drawing's colour and fell back to
 * nothing): the accent is appearanceLookOf(appearanceChoiceOf(core's form, the candidate)).accent, always set.
 * - sidebar brand (client.brand.js): the fish's eye path 'M14.6 7.4 h2 v2 h-2 Z' has fill === the accent (lowercase);
 * - fishball-page: <html> carries --fishball-fish-eye = a data: URL of the eye filled with the accent in every view
 *   (a task view too) while the page is mounted; the page's CSS reads var(--fishball-fish-eye).
 * Techniques: EP (each preset colour, custom hex, the drawing's colour as the legacy default), ST (live form changes;
 * main view → task view → a live change in the task view). Harness: ./support/appearance-brand.mjs and
 * ./support/appearance-page.mjs.
 */
import assert from 'node:assert/strict'
import { caseTest } from 'fishball-test-helpers/cases'
import { until } from 'fishball-test-helpers/wait'
import { virtualClock } from './support/brand-motion.mjs'
import { brandPage } from './support/brand-shell.mjs'
import { brandLook, configure, shown } from './support/appearance-brand.mjs'
import { appearancePage } from './support/appearance-page.mjs'
import { ICON } from './project-icon/constants.mjs'
import { COLOR_KEYS, FISH_EYE, HOOK, STRIP_WAIT_MS, accentOf, dataText, holds, stored } from './main-appearance/constants.mjs'

const EYE = Object.freeze({
  rootVar: HOOK.vars.eye,
  reference: /var\(\s*--fishball-fish-eye\b/,
  task: Object.freeze({ taskId: 't_fbtest_eye', sessionId: 'session-fbtest-eye-task' }),
  readyHook: 'data-fishball-session', mainViewHook: 'data-fishball-main-view',
})
const COLOURS = Object.freeze([...COLOR_KEYS, '#0af', '#0891B2'])

// ================================================================ the sidebar brand
for (const color of COLOURS) {
  caseTest('FISH-EYE-EP-01', color, 'stored {fishball, ' + color + '} → the mark\'s eye path is filled ' + accentOf(color), async (c) => {
    const p = await brandPage(c)
    await shown(p, { settings: stored('fishball', color) })
    assert.deepEqual(brandLook(p).eyes, [accentOf(color)])
  })
}
caseTest('FISH-EYE-EP-02', 'legacy', 'nothing stored: no candidate → magenta eye; a candidate under a stored fishball icon with no colour stored → the eye takes the drawing\'s colour (the legacy default)', async (c) => {
  const p = await brandPage(c)
  await shown(p, { settings: {} })
  assert.deepEqual(brandLook(p).eyes, [accentOf('magenta')], 'no candidate')
  const q = await brandPage(c)
  await shown(q, { settings: { appearance: { icon: 'fishball' } }, mainIcon: ICON.colored('violet') })
  assert.deepEqual(brandLook(q).eyes, [accentOf('violet')], 'violet candidate')
})
caseTest('FISH-EYE-ST-01', 'brand live', 'a live form change repaints the eye: coral → #0AF → magenta', async (c) => {
  const p = await brandPage(c)
  await shown(p, { settings: stored('fishball', 'coral') })
  for (const color of ['coral', '#0AF', 'magenta']) {
    await configure(p, stored('fishball', color))
    assert.deepEqual(brandLook(p).eyes, [accentOf(color)], color)
  }
})

// ================================================================ fishball-page's root variable
function assertEye(p, accent, why) {
  const value = p.rootVar(EYE.rootVar)
  const svg = dataText(value)
  assert.ok(svg.includes(FISH_EYE), why + ': ' + EYE.rootVar + ' is not the eye: ' + JSON.stringify(value))
  assert.ok(holds(svg, accent), why + ': the eye is not ' + accent + ': ' + svg)
}
caseTest('FISH-EYE-CSS-01', 'reference', 'the page\'s CSS reads var(' + EYE.rootVar + ')', async (c) => {
  const p = await appearancePage(c)
  assert.match(p.page.styles().join('\n'), EYE.reference)
})
for (const color of COLOURS) {
  caseTest('FISH-EYE-EP-03', color, 'main view, stored {rocket, ' + color + '} → <html> ' + EYE.rootVar + ' is a data: SVG of the eye in ' + accentOf(color), async (c) => {
    const p = await appearancePage(c, { settings: stored('rocket', color) })
    assertEye(p, accentOf(color), color)
  })
}
caseTest('FISH-EYE-EP-04', 'always set', 'no value yet, nothing stored (mainIcon null, a glyph candidate, or no strip frame once the 2 s wait for it is over) → the magenta eye; a mint candidate with nothing stored → the mint eye', async (c) => {
  assertEye(await appearancePage(c, { settings: undefined, mainIcon: null }), accentOf('magenta'), 'no value yet')
  const silent = await appearancePage(c, { clock: virtualClock() })
  await silent.tick(STRIP_WAIT_MS)
  assertEye(silent, accentOf('magenta'), 'no strip frame')
  assertEye(await appearancePage(c, { mainIcon: null }), accentOf('magenta'), 'null')
  assertEye(await appearancePage(c, { mainIcon: ICON.glyph() }), accentOf('magenta'), 'glyph')
  assertEye(await appearancePage(c, { mainIcon: ICON.colored('mint') }), accentOf('mint'), 'mint')
})
caseTest('FISH-EYE-ST-03', 'page live', 'stored {fishball, blue}: candidates never repaint the eye (amber, null); a live form change to violet does', async (c) => {
  const p = await appearancePage(c, { settings: stored('fishball', 'blue') })
  assertEye(p, accentOf('blue'), 'blue')
  await p.strip(ICON.colored('amber', 2))
  assertEye(p, accentOf('blue'), 'an amber candidate')
  await p.strip(null)
  assertEye(p, accentOf('blue'), 'no candidate')
  await p.configure(stored('fishball', 'violet'))
  assertEye(p, accentOf('violet'), 'violet')
})
caseTest('FISH-EYE-ST-02', 'task view', 'stored {fishball, blue}, a task session opened (task view: ready, not main-view) → ' + EYE.rootVar + ' still the blue eye; a live change in the task view follows (amber)', async (c) => {
  const p = await appearancePage(c, { settings: stored('fishball', 'blue'), sessions: [EYE.task.sessionId] })
  assert.ok(await until(async () => { await p.page.settle(); return typeof p.view()?.openTask === 'function' && p.html.hasAttribute(EYE.mainViewHook) }, 1500, 10), 'main view not ready')
  assertEye(p, accentOf('blue'), 'main view')
  assert.equal(await p.view().openTask(EYE.task), true, 'openTask refused')
  await p.page.settle()
  assert.equal(p.html.hasAttribute(EYE.mainViewHook), false, 'still main view')
  assert.equal(p.html.hasAttribute(EYE.readyHook), true, 'task view not ready')
  assertEye(p, accentOf('blue'), 'task view')
  await p.configure(stored('fishball', 'amber'))
  assertEye(p, accentOf('amber'), 'task view, a live change')
})
