/**
 * MA-PAGE rows: fishball-page (fishball-page/client.js) and main's appearance. Requirements: the lead's "Main-session
 * appearance" (2026-12-21) and its answers (2026-12-21): the page reads core's form value and main's drawing candidate
 * and, while mounted (every view: main, a Project conversation, a task view), puts on <html>
 * data-fishball-main-icon = the shown icon key and the inline custom properties --fishball-theme = the accent,
 * --fishball-fish-eye = a data: URL of the fish eye filled with the accent, --fishball-main-avatar-light / -dark = data:
 * URLs of the 24px tile (that scheme's surface / ink) with the 16px glyph (the fish eye in the accent); all removed on
 * unmount. The main row of the Project sessions list ([data-fishball-session-kind="main"]) shows the 24px tile (wide and
 * rail) with the 16px glyph and carries data-fishball-nav-icon; other Project rows never change with the appearance.
 * data-fishball-page-brand and data-fishball-nav-drawn are no longer set.
 * Techniques: EP (each shown icon, each colour, custom hex, the legacy DeepSeek setting; wide / rail), DT (stored ×
 * candidate), ST (redraws under a saved choice, live form changes, main → task view, unmount).
 * Level: fishball-page's real client in ../support/appearance-page.mjs.
 */
import assert from 'node:assert/strict'
import { caseTest } from 'fishball-test-helpers/cases'
import { findAll } from 'fishball-test-helpers/react-shim'
import { until } from 'fishball-test-helpers/wait'
import { DSH_MARK, FOOTER_LOGO } from '../support/brand.mjs'
import { PROJECT, appearancePage } from '../support/appearance-page.mjs'
import { ICON } from '../project-icon/constants.mjs'
import { COLOR_KEYS, DEEPSEEK_HEX, DRAWING, FISH_EYE, HOOK, ICONS, SCHEMES, SIZE, accentOf, dataText, holds, stored, tileOf } from './constants.mjs'

const show = (v) => JSON.stringify(v)
const VARS = Object.freeze(Object.values(HOOK.vars))
const TASK = Object.freeze({ taskId: 't_fbtest_appearance', sessionId: 'session-fbtest-appearance-task' })
const MAIN_VIEW_HOOK = 'data-fishball-main-view'
const READY_HOOK = 'data-fishball-session'
const nodesOf = (node) => findAll([node], () => true)

/** The <html> hooks of the shown look: icon key, theme colour, eye and both avatar tiles. */
function assertRoot(p, { icon, color }, why) {
  const accent = accentOf(color)
  assert.equal(p.html.getAttribute(HOOK.mainIcon), icon, why + ': <html ' + HOOK.mainIcon + '>')
  assert.equal(p.rootVar(HOOK.vars.theme).trim().toLowerCase(), accent, why + ': ' + HOOK.vars.theme)
  const eye = dataText(p.rootVar(HOOK.vars.eye))
  assert.ok(eye.includes(FISH_EYE), why + ': ' + HOOK.vars.eye + ' is not the eye: ' + show(p.rootVar(HOOK.vars.eye)))
  assert.ok(holds(eye, accent), why + ': the eye is not filled ' + accent + ': ' + eye)
  const tile = tileOf(color)
  for (const scheme of SCHEMES) {
    const svg = dataText(p.rootVar(HOOK.vars[scheme]))
    assert.ok(svg.length > 0, why + ': no data: URL in ' + HOOK.vars[scheme] + ': ' + show(p.rootVar(HOOK.vars[scheme])))
    assert.ok(holds(svg, tile[scheme].surface), why + ': ' + scheme + ' tile has no surface colour: ' + svg)
    assert.ok(holds(svg, tile[scheme].ink), why + ': ' + scheme + ' tile has no ink colour: ' + svg)
    assert.match(svg, /(width=["']24["'p]|viewBox=["']0 0 24 24)/, why + ': ' + scheme + ' tile is not 24px: ' + svg)
    if (icon === 'fishball') assert.ok(svg.includes(FISH_EYE) && holds(svg, accent), why + ': ' + scheme + ' tile has no eye in ' + accent + ': ' + svg)
  }
}
/** The main row: data-fishball-nav-icon, a 16px glyph, no DSH mark, no nav-drawn; the fish eye in the accent. */
function assertRow(p, { icon, color }, why) {
  const row = p.mainRow()
  assert.equal(row.props[HOOK.navIcon], icon, why + ': ' + HOOK.navIcon)
  assert.equal(row.props[HOOK.navDrawn], undefined, why + ': ' + HOOK.navDrawn)
  const nodes = nodesOf(row)
  const glyphs = nodes.filter((n) => n.tag === 'svg' && String(n.props.width) === String(SIZE.glyph) && String(n.props.height) === String(SIZE.glyph))
  assert.equal(glyphs.length, 1, why + ': 16px glyph svgs in the main row: ' + show(nodes.filter((n) => n.tag === 'svg').map((n) => [n.props.width, n.props.height])))
  assert.deepEqual(nodes.filter((n) => n.props['data-primitive'] === DSH_MARK.primitive), [], why + ': DSH\'s mark drawn')
  if (icon === 'fishball') assert.deepEqual(nodes.filter((n) => n.tag === 'path' && n.props.d === FISH_EYE).map((n) => String(n.props.fill).toLowerCase()), [accentOf(color)], why + ': the main row\'s fish eye')
}
const assertLook = (p, look, why) => { assertRoot(p, look, why); assertRow(p, look, why) }
/** Everything main's look put on <html>. */
const rootSnapshot = (p) => ({ icon: p.html.getAttribute(HOOK.mainIcon), vars: VARS.map((name) => p.rootVar(name)) })

export function registerPageAppearanceCases() {
  // ================================================================ EP: each icon, each colour
  for (const icon of ICONS) {
    caseTest('MA-PAGE-EP-01', icon, 'stored {' + icon + ', amber} → <html ' + HOOK.mainIcon + '=' + icon + '>, the theme / eye / avatar tiles of amber, the main row ' + HOOK.navIcon + '=' + icon + ' with a 16px glyph', async (c) => {
      const p = await appearancePage(c, { settings: stored(icon, 'amber') })
      assertLook(p, { icon, color: 'amber' }, icon)
    })
  }
  caseTest('MA-PAGE-EP-01', DRAWING, 'stored {drawing, leaf} and a candidate → icon drawing everywhere, the candidate\'s own svg in the main row, the colour leaf (not the drawing\'s mint)', async (c) => {
    const value = ICON.colored('mint', 6)
    const p = await appearancePage(c, { settings: stored(DRAWING, 'leaf'), mainIcon: value })
    assertLook(p, { icon: DRAWING, color: 'leaf' }, DRAWING)
    assert.equal(nodesOf(p.mainRow()).filter((n) => n.tag === 'svg' && n.props.viewBox === value.drawnIcon.viewBox.join(' ')).length, 1, 'the drawing\'s svg in the main row')
  })
  for (const color of [...COLOR_KEYS, '#0af', '#0891B2']) {
    caseTest('MA-PAGE-EP-02', color, 'stored {fishball, ' + color + '} → ' + HOOK.vars.theme + ' ' + accentOf(color) + ', the eye in it, the light and dark tiles of ' + color + ', the main row\'s eye in it', async (c) => {
      const p = await appearancePage(c, { settings: stored('fishball', color) })
      assertLook(p, { icon: 'fishball', color }, color)
    })
  }
  for (const [where, wide] of [['wide', true], ['rail', false]]) {
    caseTest('MA-PAGE-BVA-01', where, '(' + where + ', owner prop wide ' + wide + ') the main row holds the 16px glyph of the shown icon; a live wide ↔ rail re-render keeps it', async (c) => {
      const p = await appearancePage(c, { settings: stored('wrench', 'coral'), wide })
      assertRow(p, { icon: 'wrench', color: 'coral' }, where)
      await p.page.setOwner(FOOTER_LOGO.slot, { wide: !wide })
      assertRow(p, { icon: 'wrench', color: 'coral' }, 'after the re-render')
    })
  }

  // ================================================================ DT: stored × candidate
  const ROWS = [
    ['nothing stored, no candidate', {}, undefined, { icon: 'fishball', color: 'magenta' }],
    ['no value yet, no candidate', undefined, undefined, { icon: 'fishball', color: 'magenta' }],
    ['nothing stored, candidate mint', {}, ICON.colored('mint', 1), { icon: DRAWING, color: 'mint' }],
    ['nothing stored, candidate without colour', {}, ICON.glyph(2), { icon: DRAWING, color: 'magenta' }],
    ['{drawing, leaf}, no candidate', stored(DRAWING, 'leaf'), null, { icon: 'fishball', color: 'leaf' }],
    ['{rocket, violet}, candidate mint', stored('rocket', 'violet'), ICON.colored('mint', 3), { icon: 'rocket', color: 'violet' }],
    ['legacy deepseek, no candidate', { brandStyle: 'deepseek' }, null, { icon: 'fishball', color: DEEPSEEK_HEX }],
    ['legacy deepseek, candidate blue', { brandStyle: 'deepseek' }, ICON.colored('blue', 4), { icon: DRAWING, color: 'blue' }],
  ]
  for (const [label, settings, mainIcon, look] of ROWS) {
    caseTest('MA-PAGE-DT-01', label, label + ' → ' + show(look), async (c) => {
      const p = await appearancePage(c, { settings, mainIcon })
      assertLook(p, look, label)
    })
  }

  // ================================================================ ST
  caseTest('MA-PAGE-ST-01', 'redraw under a preset', 'stored {rocket, violet}: candidates none → A → B → null leave <html> and the main row exactly as they were', async (c) => {
    const p = await appearancePage(c, { settings: stored('rocket', 'violet') })
    const before = rootSnapshot(p)
    for (const value of [ICON.colored('mint', 1), ICON.colored('amber', 2), null]) {
      await p.strip(value)
      assert.deepEqual(rootSnapshot(p), before, show(value))
      assertRow(p, { icon: 'rocket', color: 'violet' }, show(value))
    }
  })
  caseTest('MA-PAGE-ST-02', 'redraw under drawing', 'stored {drawing, slate}: none (fish) → A amber (drawing) → B mint (drawing) → null (fish); the theme stays slate', async (c) => {
    const p = await appearancePage(c, { settings: stored(DRAWING, 'slate') })
    for (const [value, icon] of [[undefined, 'fishball'], [ICON.colored('amber', 1), DRAWING], [ICON.colored('mint', 2), DRAWING], [null, 'fishball']]) {
      if (value !== undefined) await p.strip(value)
      assertLook(p, { icon, color: 'slate' }, show(value))
    }
  })
  caseTest('MA-PAGE-ST-03', 'live form', 'core\'s form changes live: {} → {chat, coral} → {drawing, #0AF} (candidate blue) → legacy deepseek → {}; <html> and the main row follow, no slot registered again', async (c) => {
    const p = await appearancePage(c, { mainIcon: ICON.colored('blue', 5) })
    const registrations = p.page.log.registrations.length
    assertLook(p, { icon: DRAWING, color: 'blue' }, 'start')
    for (const [settings, look] of [
      [stored('chat', 'coral'), { icon: 'chat', color: 'coral' }],
      [stored(DRAWING, '#0AF'), { icon: DRAWING, color: '#0AF' }],
      [stored('fishball', '#0891B2', { brandStyle: 'deepseek' }), { icon: 'fishball', color: '#0891B2' }],
      [{ brandStyle: 'deepseek' }, { icon: DRAWING, color: 'blue' }],
      [{}, { icon: DRAWING, color: 'blue' }],
    ]) {
      await p.configure(settings)
      assertLook(p, look, show(settings))
    }
    assert.equal(p.page.log.registrations.length, registrations, 'slots re-registered')
  })
  caseTest('MA-PAGE-ST-04', 'task view', 'stored {flag, coral}: main view → a task view: <html> keeps the main icon, the theme and the eye in coral; a live change to {flag, #0891B2} in the task view follows', async (c) => {
    const p = await appearancePage(c, { settings: stored('flag', 'coral'), sessions: [TASK.sessionId] })
    assert.ok(await until(async () => { await p.page.settle(); return typeof p.view()?.openTask === 'function' && p.html.hasAttribute(MAIN_VIEW_HOOK) }, 1500, 10), 'main view not ready')
    assertRoot(p, { icon: 'flag', color: 'coral' }, 'main view')
    assert.equal(await p.view().openTask(TASK), true, 'openTask refused')
    await p.page.settle()
    assert.equal(p.html.hasAttribute(MAIN_VIEW_HOOK), false, 'still main view')
    assert.equal(p.html.hasAttribute(READY_HOOK), true, 'task view not ready')
    assertRoot(p, { icon: 'flag', color: 'coral' }, 'task view')
    await p.configure(stored('flag', '#0891B2'))
    assertRoot(p, { icon: 'flag', color: '#0891B2' }, 'task view, a live change')
  })
  caseTest('MA-PAGE-ST-05', 'unmount', 'unmounting the page removes ' + HOOK.mainIcon + ' and the four custom properties, leaves no form listener, and a later change writes nothing', async (c) => {
    const p = await appearancePage(c, { settings: stored('book', 'mint'), mainIcon: ICON.colored('amber', 1) })
    assertRoot(p, { icon: 'book', color: 'mint' }, 'mounted')
    await p.unmount()
    const cleared = { icon: null, vars: VARS.map(() => '') }
    assert.deepEqual(rootSnapshot(p), cleared, 'left after unmount')
    assert.equal(p.form.listeners, 0, 'a form subscription left')
    await p.configure(stored('chat', 'blue'))
    await p.strip(ICON.colored('violet', 2))
    assert.deepEqual(rootSnapshot(p), cleared, 'written after unmount')
  })

  // ================================================================ removed hooks; other Project rows
  for (const settings of [{}, { brandStyle: 'deepseek' }, { brandStyle: 'fishball' }, stored('rocket', 'violet')]) {
    caseTest('MA-PAGE-EP-03', 'removed hooks ' + show(settings), 'stored ' + show(settings) + ', a live change and unmount: the page never writes ' + HOOK.pageBrand + ' on <html> nor sets ' + HOOK.navDrawn, async (c) => {
      const p = await appearancePage(c, { settings, mainIcon: ICON.colored('mint', 1) })
      await p.configure(stored('chat', 'leaf', { brandStyle: 'deepseek' }))
      assert.deepEqual(p.page.nodes().filter((n) => n.props[HOOK.navDrawn] !== undefined).map((n) => n.tag), [], HOOK.navDrawn)
      await p.unmount()
      assert.equal(p.htmlWrites().includes(HOOK.pageBrand), false, HOOK.pageBrand + ' written: ' + show(p.htmlWrites()))
    })
  }
  caseTest('MA-PAGE-EP-04', 'other rows', 'a Project row of the sessions list is identical before and after the appearance and the candidate change ({} → {rocket, violet} → {drawing, #0AF} with a new candidate)', async (c) => {
    const record = { id: PROJECT.id, name: PROJECT.name, parent_project_id: null, project_path: PROJECT.name, icon: 'folder', projectSessionId: PROJECT.session, projectSessionStatus: 'active', archived: false, running: false }
    const p = await appearancePage(c, { projects: [record] })
    const projectRow = () => {
      const rows = p.page.nodes().filter((n) => n.tag === 'button' && String(n.props[FOOTER_LOGO.kindHook]) === 'project')
      assert.equal(rows.length, 1, 'Project rows: ' + rows.length)
      return JSON.stringify(nodesOf(rows[0]).map((n) => ({ tag: n.tag, props: Object.fromEntries(Object.entries(n.props).filter(([, v]) => typeof v !== 'function' && typeof v !== 'object')) })))
    }
    const before = projectRow()
    await p.configure(stored('rocket', 'violet'))
    assert.equal(projectRow(), before, 'after {rocket, violet}')
    await p.strip(ICON.colored('amber', 9))
    await p.configure(stored(DRAWING, '#0AF'))
    assert.equal(projectRow(), before, 'after {drawing, #0AF} and a candidate')
  })
}
