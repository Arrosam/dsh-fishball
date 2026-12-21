/**
 * PI-PAGE rows: fishball-page (fishball-page/client.js) and self-drawn icons. Requirements (the lead, 2026-12-20;
 * amenities/taskboard/docs/project-icon.md), re-baselined for the main-session appearance (the lead, 2026-12-21):
 * - main's drawing (core's strip frame `mainIcon` on fishball-ui's page stream service `fishballPageStream`) is a
 *   candidate only: in the main view <html> carries no data-fishball-drawn-icon / -color / -revision any more, and the
 *   main row of the Project sessions list shows the drawing (data-fishball-nav-icon="drawing", its own svg) only under
 *   the choice rules (nothing stored or the drawing chosen), else the chosen / default icon; data-fishball-nav-drawn
 *   is never set (removed behaviour);
 * - a Project conversation's avatar draws that Project's drawn icon from the synced projects record (unchanged:
 *   <html data-fishball-drawn-icon="tile|glyph" -color -revision>), while main's appearance hooks stay;
 * - the generated data: URL / CSS never carries unvalidated text (no '<script', on*, 'href', 'url(' from input).
 *
 * Techniques: DT (stored setting × mainIcon none / glyph / colour → root hooks and main row), ST (none → A → B → none;
 * main → Project → synced change → Project without icon → main), EP (each malicious payload).
 * Level: fishball-page's real client in ../support/appearance-page.mjs.
 */
import assert from 'node:assert/strict'
import { caseTest } from 'fishball-test-helpers/cases'
import { findAll } from 'fishball-test-helpers/react-shim'
import { DSH_MARK } from '../support/brand.mjs'
import { PROJECT, appearancePage } from '../support/appearance-page.mjs'
import { DRAWING, HOOK, dataText, stored } from '../main-appearance/constants.mjs'
import { ICON, INJECTED, MALICIOUS } from './constants.mjs'

const show = (v) => JSON.stringify(v)
const [ROOT, ROOT_COLOR, ROOT_REVISION] = HOOK.drawn
const NONE = Object.freeze({ mode: null, color: null, revision: null })
const MODE = Object.freeze({ tile: 'tile', glyph: 'glyph' })
const rootOf = (value) => (value.iconColor ? { mode: MODE.tile, color: value.iconColor, revision: String(value.iconRevision) } : { mode: MODE.glyph, color: null, revision: String(value.iconRevision) })
const root = (p) => ({ mode: p.html.getAttribute(ROOT), color: p.html.getAttribute(ROOT_COLOR), revision: p.html.getAttribute(ROOT_REVISION) })
const nodesOf = (node) => findAll([node], () => true)
/** Stored settings under which main's candidate shows, and one under which it never does. */
const SHOWING = Object.freeze([['nothing stored', {}], ['drawing chosen', stored(DRAWING, 'slate')]])

/** The main row draws `value`'s glyph (its viewBox and shape tags) and says so; never the nav-drawn hook or DSH's mark. */
function assertRowDrawn(p, value, why) {
  const row = p.mainRow()
  assert.equal(row.props[HOOK.navIcon], DRAWING, why + ': ' + HOOK.navIcon)
  assert.equal(row.props[HOOK.navDrawn], undefined, why + ': ' + HOOK.navDrawn + ' set')
  const nodes = nodesOf(row)
  const svg = nodes.filter((n) => n.tag === 'svg' && n.props.viewBox === value.drawnIcon.viewBox.join(' '))
  assert.equal(svg.length, 1, why + ': svgs with the icon viewBox: ' + svg.length)
  assert.deepEqual(findAll(svg, (n) => n.tag !== 'svg').map((n) => n.tag), value.drawnIcon.shapes.map((s) => s.tag), why + ': shapes')
  assert.deepEqual(nodes.filter((n) => n.props['data-primitive'] === DSH_MARK.primitive), [], why + ': DSH\'s mark drawn')
}
/** The main row shows the preset icon `icon` (no drawing, no nav-drawn hook, no DSH mark). */
function assertRowIcon(p, icon, why) {
  const row = p.mainRow()
  assert.equal(row.props[HOOK.navIcon], icon, why + ': ' + HOOK.navIcon)
  assert.equal(row.props[HOOK.navDrawn], undefined, why + ': ' + HOOK.navDrawn + ' set')
  assert.deepEqual(nodesOf(row).filter((n) => n.props['data-primitive'] === DSH_MARK.primitive), [], why + ': DSH\'s mark drawn')
}
/** Every root style value decoded holds nothing unvalidated. */
function assertCleanStyles(p, why) {
  for (const value of p.styleValues()) {
    const inner = dataText(value) || value
    assert.equal(inner.includes(INJECTED.marker), false, why + ': injected text in ' + inner)
    assert.equal(/<script/i.test(inner), false, why + ': <script in ' + inner)
    assert.equal(/\son[a-z]+\s*=/i.test(inner), false, why + ': an on* attribute in ' + inner)
    assert.equal(/href/i.test(inner), false, why + ': href in ' + inner)
    assert.equal(dataText(value) ? inner.includes(INJECTED.url) : false, false, why + ': url( inside the SVG ' + inner)
    assert.equal(/<(foreignObject|image|use|a)\b/i.test(inner), false, why + ': a refused element in ' + inner)
  }
}

export function registerPageIconCases() {
  for (const [setting, settings] of SHOWING) {
    caseTest('PI-PAGE-DT-01', setting + ', none', setting + ', no main icon (no strip frame, then mainIcon null) → no drawn-icon root hooks, the main row shows the fish', async (c) => {
      const p = await appearancePage(c, { settings })
      assert.deepEqual(root(p), NONE, 'no strip frame')
      assertRowIcon(p, 'fishball', 'no strip frame')
      await p.strip(null)
      assert.deepEqual(root(p), NONE, 'mainIcon null')
      assertRowIcon(p, 'fishball', 'mainIcon null')
    })
    for (const [kind, value] of [['colour', ICON.colored('mint', 3)], ['no colour', ICON.glyph(4)]]) {
      caseTest('PI-PAGE-DT-01', setting + ', ' + kind, setting + ', main icon with ' + kind + ' → the main row draws the icon (' + HOOK.navIcon + '=drawing); in the main view <html> carries no ' + ROOT + ' hooks', async (c) => {
        const p = await appearancePage(c, { settings, mainIcon: value })
        assert.deepEqual(root(p), NONE, 'main view root hooks')
        assertRowDrawn(p, value, kind)
        assertCleanStyles(p, kind)
      })
    }
  }
  caseTest('PI-PAGE-DT-02', 'preset chosen', 'stored {rocket, violet} and a main icon → the main row shows rocket, not the drawing; no drawn root hooks', async (c) => {
    const p = await appearancePage(c, { settings: stored('rocket', 'violet'), mainIcon: ICON.colored('mint', 3) })
    assert.deepEqual(root(p), NONE)
    assertRowIcon(p, 'rocket', 'rocket')
  })
  caseTest('PI-PAGE-ST-01', 'live main icon', 'nothing stored, main view: none → A (tile) → six-tag icon → B (glyph) → null → A again, live from the strip topic with no slot re-registration; a stored preset then wins over A', async (c) => {
    const p = await appearancePage(c)
    const registrations = p.page.log.registrations.length
    const a = ICON.colored('blue', 1)
    for (const [label, value] of [['A', a], ['six-tag icon', ICON.six(2)], ['B', ICON.glyph(3)]]) {
      await p.strip(value)
      assert.deepEqual(root(p), NONE, label + ': main view root hooks')
      assertRowDrawn(p, value, label)
    }
    await p.strip(null)
    assertRowIcon(p, 'fishball', 'null')
    await p.strip(a)
    assertRowDrawn(p, a, 'A again')
    await p.configure(stored('book', 'coral'))
    assertRowIcon(p, 'book', 'a preset stored')
    assert.equal(p.page.log.registrations.length, registrations, 'slots re-registered')
  })
  for (const [label, value] of MALICIOUS) {
    caseTest('PI-PAGE-SEC-01', label, 'main icon with ' + label + ' (nothing stored) → no drawn-icon root hooks, the main row shows the fish; no injected text anywhere', async (c) => {
      const p = await appearancePage(c, { mainIcon: value })
      assert.deepEqual(root(p), NONE)
      assertRowIcon(p, 'fishball', label)
      assertCleanStyles(p, label)
      const texts = nodesOf(p.mainRow()).flatMap((n) => Object.values(n.props).filter((v) => typeof v === 'string'))
      assert.deepEqual(texts.filter((v) => v.includes(INJECTED.marker)), [], 'injected text in the main row')
    })
  }

  /** syncProjects([record]) then openProjectSession of that Project (name, built-in icon, no icon fields). */
  const record = (fields = {}) => ({ id: PROJECT.id, name: PROJECT.name, icon: PROJECT.icon, projectSessionId: PROJECT.session, ...fields })
  async function openProject(p, fields) {
    await p.view().syncProjects([record(fields)])
    const opened = await p.view().openProjectSession({ projectId: PROJECT.id, sessionId: PROJECT.session, name: PROJECT.name, icon: PROJECT.icon })
    await p.page.settle()
    assert.equal(opened, true, 'openProjectSession refused')
  }
  caseTest('PI-PAGE-PROJ-01', 'Project avatar', 'main shows candidate M (no drawn root hooks in the main view); a Project opened whose synced record carries drawn icon P (violet) → the root hooks are P\'s (tile, violet, its revision) and main\'s ' + HOOK.mainIcon + ' stays; a synced record with a new icon Q (no colour) → glyph and Q\'s revision; a record without a drawn icon → no drawn hooks; back to main → none again', async (c) => {
    const m = ICON.colored('mint', 1)
    const p = await appearancePage(c, { mainIcon: m })
    assert.deepEqual(root(p), NONE, 'main')
    const pIcon = ICON.colored('violet', 7)
    await openProject(p, pIcon)
    assert.deepEqual(root(p), rootOf(pIcon), 'the Project\'s icon')
    assert.equal(p.html.getAttribute(HOOK.mainIcon), DRAWING, 'main\'s icon hook left while a Project shows')
    assertCleanStyles(p, 'the Project\'s icon')
    const q = ICON.glyph(8)
    await p.view().syncProjects([record(q)])
    await p.page.settle()
    assert.deepEqual(root(p), rootOf(q), 'the synced new icon')
    await p.view().syncProjects([record({ drawnIcon: null, iconColor: null, iconRevision: 9 })])
    await p.page.settle()
    assert.deepEqual(root(p), NONE, 'a record without a drawn icon')
    await p.page.press(p.mainRow())
    assert.deepEqual(root(p), NONE, 'back to main')
  })
  caseTest('PI-PAGE-PROJ-02', 'Project without icon, main with', 'a Project whose record has no drawn icon never shows main\'s icon in its conversation (no drawn hooks)', async (c) => {
    const p = await appearancePage(c, { mainIcon: ICON.colored('amber', 2) })
    await openProject(p, {})
    assert.deepEqual(root(p), NONE)
  })
  for (const [label, value] of MALICIOUS.slice(0, 8)) {
    caseTest('PI-PAGE-PROJ-SEC-01', label, 'a Project record with ' + label + ' → no drawn hooks in its conversation and no injected text on the root', async (c) => {
      const p = await appearancePage(c)
      await openProject(p, value)
      assert.deepEqual(root(p), NONE)
      assertCleanStyles(p, label)
    })
  }
  caseTest('PI-PAGE-EP-01', 'nav-drawn gone', 'across candidates and settings the page never writes ' + HOOK.navDrawn + ' or ' + HOOK.pageBrand + ' (removed hooks)', async (c) => {
    const p = await appearancePage(c, { settings: { brandStyle: 'deepseek' }, mainIcon: ICON.colored('mint', 1) })
    await p.configure(stored(DRAWING, 'leaf'))
    await p.strip(ICON.glyph(2))
    const nodes = p.page.nodes()
    assert.deepEqual(nodes.filter((n) => n.props[HOOK.navDrawn] !== undefined).map((n) => n.tag), [], HOOK.navDrawn)
    assert.equal(p.htmlWrites().includes(HOOK.pageBrand), false, HOOK.pageBrand + ' written: ' + show(p.htmlWrites()))
  })
}
