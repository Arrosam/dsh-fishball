// Project self-drawn icon and colour on the Task board (docs/project-icon.md): drawn-icon rendering on the Home tile
// seat, Project page folder rows and the Project header avatar; whitelist fallback for malicious/invalid data; palette
// seat colours and glyph size; picker state with a drawn icon (the Project header avatar is the only icon-change entry:
// no tile picker, overlay or session shortcut); the board root no longer derives a theme colour from the Default
// Project (main-session appearance: the theme is the page's published --fishball-theme, main-theme.test.mjs); and the
// avatar hover rule (no new element/pseudo content/border/outline/shadow/image layer; the theme mixed 30% into its own
// background, lead's D3). The
// Home tile's own hover face (a 30% theme background mix) is project-tile-entry PTE-EP-06.
// Written from the requirements (boundary values, equivalence partitions, decision tables, state transitions), not
// from client internals.
import assert from 'node:assert/strict'
import { after } from 'node:test'
import { stopBrowser } from 'fishball-test-helpers/browser'
import { caseTest } from 'fishball-test-helpers/cases'
import { findAll } from 'fishball-test-helpers/react-shim'
import { BOUND, HOOK, THEME } from './view/constants.mjs'
import { boardTab, inChromium, themed } from './view/page.mjs'
import { TBUI } from './view/tbui-constants.mjs'
import { callShape, callsTo, installPageView, okJson, tbuiFrame, tbuiProject } from './view/tbui-page.mjs'
import { activate, ensurePicker, headerIconTrigger, iconOptions, optionForIcon, parentMap, show, truthy, visibleIn } from './view/tbui-readers.mjs'
import { tilesOf, tr } from './view/board-readers.mjs'
import { parseColour } from 'fishball-test-helpers/wcag'
import { splitTop } from './view/css-cascade.mjs'
import { MAIN_THEME, near, overlayOver, publishTheme, sameCss, sheetRules, srgbMix, subjectOf } from './view/theme-readers.mjs'

// Contract data (docs/project-icon.md and the lead's requirements); test data only.
const ICON = Object.freeze({
  hook: Object.freeze({
    seat: 'data-fishball-project-seat', avatar: 'data-fishball-project-avatar', drawn: 'data-fishball-drawn-icon',
    glyph: 'data-fishball-project-glyph', color: 'data-fishball-icon-color', current: 'data-fishball-icon-current',
    mark: 'data-fbtest-mark',
    project: 'data-fishball-project',
  }),
  currentDrawn: 'drawn',
  tags: Object.freeze(['path', 'circle', 'rect', 'line', 'polyline', 'polygon']),
  // [seed, lightSurface, lightInk, darkSurface, darkInk]
  palette: Object.freeze({
    mint: Object.freeze(['#009579', '#c9f2e6', '#006452', '#123f38', '#7fe4c6']),
    blue: Object.freeze(['#3974ed', '#d8e7ff', '#2253b6', '#1d375e', '#a7caff']),
    amber: Object.freeze(['#d78017', '#ffebca', '#924700', '#513519', '#ffce82']),
    violet: Object.freeze(['#8756cb', '#eddefd', '#7136af', '#412858', '#dcb3ff']),
  }),
  seatPx: 30, seatGlyphPx: 20, avatarPx: 36, avatarGlyphPx: 24,
  maxShapes: 64,
  hostileTags: Object.freeze(['script', 'foreignObject', 'foreignobject', 'image', 'use', 'iframe', 'a', 'g', 'animate', 'set']),
})
const KEYS = Object.keys(ICON.palette)
const TOL = Object.freeze({ px: 0.5, channel: 1.5 / 255, alpha: 0.02 })

const shape = (tag, attrs) => Object.freeze({ tag, attrs: Object.freeze(attrs) })
const PAINT = Object.freeze({ fill: 'none', stroke: 'currentColor', 'stroke-width': '2' })
const SIX = Object.freeze([
  shape('path', { d: 'M 4 4 L 20 4 L 20 20 Z', ...PAINT, 'stroke-linejoin': 'round' }),
  shape('circle', { cx: '12', cy: '12', r: '3.5', fill: 'currentColor', stroke: 'none' }),
  shape('rect', { x: '2', y: '2', width: '6', height: '6', rx: '1', ry: '1', ...PAINT }),
  shape('line', { x1: '0', y1: '24', x2: '24', y2: '0', ...PAINT, 'stroke-linecap': 'round' }),
  shape('polyline', { points: '1,1 5,9 9,1', ...PAINT }),
  shape('polygon', { points: '14,14 22,14 18,22', fill: 'currentColor', stroke: 'none', 'fill-rule': 'evenodd' }),
])
const drawn = (shapes = SIX, viewBox = [0, 0, 24, 24]) => ({ viewBox, shapes })
const VALID = drawn()

const DEFAULT = tbuiProject(TBUI.defaultId, TBUI.defaultName, { isDefault: true, icon: 'folder' })
const alpha = tbuiProject('p_alpha', 'Alpha lab', { icon: 'rocket', running: true })
const beta = tbuiProject('p_beta', 'Beta bench', { parent: alpha, icon: 'flag' })
const PROJECTS = Object.freeze([DEFAULT, alpha, beta])

/** A board frame whose Project entries carry drawnIcon/iconColor/iconRevision (null/null/0 unless given per id). */
function iconFrame(icons = {}, { projects = PROJECTS, revision = 1 } = {}) {
  const frame = tbuiFrame([], projects, { revision })
  frame.projects = frame.projects.map((p) => ({ ...p, drawnIcon: null, iconColor: null, iconRevision: 0, ...(icons[p.id] ?? {}) }))
  return frame
}
async function onHome(c, icons, options = {}) {
  const tab = await boardTab(c, { open: null, ...(options.tab ?? {}) })
  const pageView = installPageView(tab)
  await tab.deliver(iconFrame(icons, options))
  return { tab, pageView }
}
const goHome = async (tab) => { const home = tab.byAttr('data-fishball-crumb', 'home')[0]; if (home) await tab.press(home, 'Home') }

const visibleBy = (tab, attr, value) => visibleIn(tab).filter((n) => n.props?.[attr] !== undefined && n.props[attr] !== null && (value === undefined || String(n.props[attr]) === String(value)))
const one = (list, label) => { assert.equal(list.length, 1, label + ': exactly one node, got ' + list.length); return list[0] }
const seat = (tab, id, label) => one(visibleBy(tab, ICON.hook.seat, id), label + ' seat [' + ICON.hook.seat + '=' + id + ']')
const avatar = (tab, id, label) => one(visibleBy(tab, ICON.hook.avatar).filter((n) => [id, true, ''].includes(n.props[ICON.hook.avatar]) || String(n.props[ICON.hook.avatar]) === id), label + ' avatar [' + ICON.hook.avatar + ']')
const drawnSvgs = (node) => findAll([node], (n) => n.tag === 'svg' && n.props?.[ICON.hook.drawn] !== undefined && n.props[ICON.hook.drawn] !== null && n.props[ICON.hook.drawn] !== false)
const glyphs = (node) => findAll([node], (n) => n.props?.[ICON.hook.glyph] !== undefined && n.props[ICON.hook.glyph] !== null && n.props[ICON.hook.glyph] !== false)
const elementKids = (node) => (node.children ?? []).filter((k) => typeof k !== 'string')
const nums = (v) => (Array.isArray(v) ? v : String(v ?? '').trim().split(/[\s,]+/)).map(Number)

/** The node draws the drawn icon: one svg[data-fishball-drawn-icon=revision] with exactly the shapes, no built-in glyph. */
function assertDrawn(node, icon, revision, label) {
  const svgs = drawnSvgs(node)
  assert.equal(svgs.length, 1, label + ': one drawn <svg data-fishball-drawn-icon>')
  const svg = svgs[0]
  assert.equal(String(svg.props[ICON.hook.drawn]), String(revision), label + ': data-fishball-drawn-icon is the iconRevision')
  assert.deepEqual(nums(svg.props.viewBox), icon.viewBox.map(Number), label + ': svg viewBox is the drawnIcon viewBox')
  const kids = elementKids(svg)
  assert.deepEqual(kids.map((k) => k.tag), icon.shapes.map((s) => s.tag), label + ': exactly the drawn shapes, in order')
  kids.forEach((kid, i) => {
    assert.equal(elementKids(kid).length, 0, label + ': shape ' + i + ' has no nested element')
    for (const [name, value] of Object.entries(icon.shapes[i].attrs)) {
      const camel = name.replace(/-([a-z])/g, (_, ch) => ch.toUpperCase())
      const got = kid.props?.[name] ?? kid.props?.[camel]
      assert.equal(String(got), value, label + ': shape ' + i + ' ' + name)
    }
  })
  assert.equal(glyphs(node).length, 0, label + ': no built-in glyph beside the drawn icon')
}
/** The node shows the built-in glyph and no drawn svg. */
function assertBuiltIn(node, iconId, label) {
  assert.equal(drawnSvgs(node).length, 0, label + ': no drawn svg')
  const g = glyphs(node)
  assert.equal(g.length, 1, label + ': one built-in glyph [' + ICON.hook.glyph + ']')
  assert.equal(String(g[0].props[ICON.hook.glyph]), iconId, label + ': the built-in glyph is the Project icon')
}
/** No hostile node or attribute anywhere in the tab; inside identity surfaces no style/url()/class either. */
function assertNothingHostile(tab, surfaces, label) {
  for (const n of tab.all()) {
    if (typeof n === 'string') continue
    assert.notEqual(n.tag, 'script', label + ': no <script> node')
    assert.notEqual(String(n.tag).toLowerCase(), 'foreignobject', label + ': no <foreignObject> node')
    for (const [k, v] of Object.entries(n.props ?? {})) {
      if (/^on/i.test(k)) assert.equal(typeof v === 'string', false, label + ': no string event-handler attribute ' + k + ' on <' + n.tag + '>')
      if (typeof v === 'string') assert.ok(!/javascript:/i.test(v), label + ': no javascript: value in ' + k + ' on <' + n.tag + '>')
    }
  }
  for (const s of surfaces) {
    for (const n of findAll([s], () => true)) {
      if (n === s) continue
      assert.ok(!ICON.hostileTags.includes(n.tag), label + ': no <' + n.tag + '> inside an identity surface')
      for (const [k, v] of Object.entries(n.props ?? {})) {
        if (n.tag !== 'svg' && ['className', 'class'].includes(k)) assert.fail(label + ': shape carries ' + k)
        if (n.tag !== 'svg' || !['className', 'style'].includes(k)) assert.ok(!['href', 'xlinkHref', 'xlink:href', 'transform', 'dangerouslySetInnerHTML'].includes(k), label + ': no ' + k + ' attribute inside an identity surface')
        if (n.tag !== 'svg' && k === 'style') assert.fail(label + ': shape carries a style attribute')
        if (typeof v === 'string') assert.ok(!/url\(/i.test(v), label + ': no url() value in ' + k)
      }
    }
  }
}

/** The three identity surfaces for alpha (Home seat, own page avatar) and beta (alpha page folder row). */
async function surfacesOf(tab) {
  await goHome(tab)
  const home = seat(tab, alpha.id, 'Home tile')
  await tab.openProject(alpha.id)
  return { home, avatar: avatar(tab, alpha.id, 'Project header'), row: seat(tab, beta.id, 'Project page folder row') }
}

/** The Home tile of a Project: the one whole-card native button. */
const homeTile = (tab, id) => tilesOf(tab).find((n) => String(n.props?.[ICON.hook.project]) === id)
/** Open the Project page of `id` and its header avatar picker; the six built-in options. */
async function openHeaderPicker(tab, id) {
  await tab.openProject(id)
  const options = await ensurePicker(tab)
  assert.equal(options.length, TBUI.icons.length, 'the header avatar picker shows six built-in options')
  return options
}
const pressedIn = (options) => options.filter((n) => truthy(n.props['aria-pressed']))
const currentDrawn = (tab, root = tab.tree()) => visibleIn(tab, root).filter((n) => n.props?.[ICON.hook.current] === ICON.currentDrawn)

const rootOf = (tab) => one(tab.byAttr(HOOK.root), 'board root')
/** Main-session appearance: the root sets no theme of its own (no theme attribute, no inline theme property). */
function assertNoRootTheme(tab, label) {
  const root = rootOf(tab)
  assert.equal(root.props[MAIN_THEME.retired.themeAttr], undefined, label + ': root has no ' + MAIN_THEME.retired.themeAttr)
  const inline = Object.keys(root.props.style ?? {}).filter((k) => [MAIN_THEME.boardVar, MAIN_THEME.pageVar].includes(k))
  assert.deepEqual(inline, [], label + ': root sets no inline theme property')
}

// ---- Chromium readers ----
const hexRgb = (hex) => [1, 3, 5].map((i) => parseInt(hex.slice(i, i + 2), 16) / 255)
/** Parse a computed colour (rgb/rgba/color(srgb …)) into [r,g,b,a] in 0..1. */
function parseColor(text) {
  const s = String(text)
  let m = s.match(/rgba?\(\s*([\d.]+)[,\s]+([\d.]+)[,\s]+([\d.]+)(?:[,\s/]+([\d.]+))?\s*\)/)
  if (m) return [m[1] / 255, m[2] / 255, m[3] / 255, m[4] === undefined ? 1 : Number(m[4])]
  m = s.match(/color\(\s*srgb\s+([\d.e-]+)\s+([\d.e-]+)\s+([\d.e-]+)(?:\s*\/\s*([\d.]+))?\s*\)/)
  if (m) return [Number(m[1]), Number(m[2]), Number(m[3]), m[4] === undefined ? 1 : Number(m[4])]
  return null
}
function assertColor(text, hex, alpha, label) {
  const got = parseColor(text)
  assert.ok(got, label + ': a parsable colour, got ' + show(text))
  const want = [...hexRgb(hex), alpha]
  got.slice(0, 3).forEach((v, i) => assert.ok(Math.abs(v - want[i]) <= TOL.channel, label + ': ' + show(text) + ' is ' + hex))
  assert.ok(Math.abs(got[3] - alpha) <= TOL.alpha, label + ': alpha of ' + show(text) + ' is ' + alpha)
}
// Self-contained page function: computed styles of every element, with ::before/::after content.
const SNAP = () => {
  const P = ['border-top-color', 'border-right-color', 'border-bottom-color', 'border-left-color', 'border-top-width', 'border-right-width', 'border-bottom-width', 'border-left-width', 'border-top-style', 'border-right-style', 'border-bottom-style', 'border-left-style', 'outline-style', 'outline-width', 'outline-color', 'box-shadow', 'background-color', 'background-image', 'color', 'border-radius']
  return [...document.querySelectorAll('body *')].map((el) => {
    const cs = getComputedStyle(el)
    const o = { tag: el.tagName.toLowerCase(), mark: el.getAttribute('data-fbtest-mark') }
    for (const p of P) o[p] = cs.getPropertyValue(p)
    o.before = getComputedStyle(el, '::before').content
    o.after = getComputedStyle(el, '::after').content
    return o
  })
}
const PROHIBITED = Object.freeze(['border-top-color', 'border-right-color', 'border-bottom-color', 'border-left-color', 'border-top-width', 'border-right-width', 'border-bottom-width', 'border-left-width', 'border-top-style', 'border-right-style', 'border-bottom-style', 'border-left-style', 'outline-style', 'outline-width', 'outline-color', 'box-shadow', 'background-color', 'border-radius', 'before', 'after'])
const STYLE_KEYS = Object.freeze([...PROHIBITED, 'background-image', 'color'])

/** Tag tree nodes with test-only marker attributes (rendered into the Chromium document). */
function mark(node, name) { node.props = { ...node.props, [ICON.hook.mark]: name } }
function markHoverChain(tab, node) {
  const parents = parentMap(tab)
  const chain = []
  for (let at = node, i = 0; at; at = parents.get(at), i++) { if (typeof at === 'string') continue; mark(at, at === node ? 'hover-target' : 'hover-up-' + i); chain.push(at.props[ICON.hook.mark]) }
  return chain
}
/**
* Render, snapshot, force :hover on the target, snapshot again. The harness forcePseudo re-reads the document per call
 * (dropping earlier forced states), so only the hovered control itself is forced; the rule under test is its own :hover.
*/
async function hoverDiff(tab, chain, published, theme = THEME.light) {
  return inChromium(themed(tab, theme), { theme, width: BOUND.tabPx, reducedMotion: true }, async (page) => {
    const sel = (m) => '[' + ICON.hook.mark + '="' + m + '"]'
    await publishTheme(page, published)
    const before = await page.evaluate(SNAP)
    await page.forcePseudo(sel(chain[0]), ['hover'])
    const afterHover = await page.evaluate(SNAP)
    return { before, after: afterHover }
  })
}
/**
 * Properties that differ between two snapshots of one element, ignoring colours nothing paints: outline-color and
 * border colours follow currentColor, so they only count when that outline or border side is actually drawn.
 */
function changedProps(b, a, keys) {
  const noOutline = b['outline-style'] === 'none' && a['outline-style'] === 'none'
  const undrawn = (side) => [b, a].every((s) => s['border-' + side + '-style'] === 'none' || s['border-' + side + '-width'] === '0px')
  return keys.filter((k) => b[k] !== a[k]).filter((k) => !(noOutline && k === 'outline-color') && !(/^border-\w+-color$/.test(k) && undrawn(k.split('-')[1])))
}
const describe = (b, a, keys) => show(keys.map((k) => [k, b[k], a[k]]))
function assertHoverClean(diff, label) {
  assert.equal(diff.after.length, diff.before.length, label + ': hover adds or removes no element')
  diff.before.forEach((b, i) => {
    // The hovered control's own background-color is its hover face (D3); assertOnlyBackground reads it.
    const bad = changedProps(b, diff.after[i], PROHIBITED.filter((k) => !(b.mark === 'hover-target' && k === 'background-color')))
    assert.deepEqual(bad, [], label + ': hover changes no border/outline/box-shadow/background-color/radius/pseudo content on <' + b.tag + (b.mark ? ' ' + b.mark : '') + '>: ' + describe(b, diff.after[i], bad))
  })
}
/**
 * The hovered control's only visible change is its background-color, now the theme at 30% mixed into its resting
 * background (srgbMix), with no background-image layer (lead's D3: no gradient overlay).
 */
function assertOnlyBackground(diff, themeHex, label) {
  const b = byMark(diff.before, 'hover-target'); const a = byMark(diff.after, 'hover-target')
  const changed = changedProps(b, a, STYLE_KEYS)
  assert.deepEqual(changed, ['background-color'], label + ': hover only changes background-color (changed: ' + describe(b, a, changed) + ')')
  const want = srgbMix(parseColour(themeHex), parseColour(b['background-color']), MAIN_THEME.share)
  assert.ok(near(parseColour(a['background-color']), want), label + ': hovered ' + a['background-color'] + ' is ' + themeHex + ' at 30% over ' + b['background-color'] + ' ' + show(want))
  assert.equal(a['background-image'], 'none', label + ': no background-image on hover')
}

const byMark = (snap, m) => snap.find((s) => s.mark === m)

// ---- Stylesheet readers (the generated board sheets: ./view/theme-readers.mjs) ----
const classesOf = (node) => String(node?.props?.className ?? '').split(/\s+/).filter(Boolean)
/** Rules whose subject (last compound) is a hovered element of one of the node's classes. */
function hoverRules(tab, node) {
  const cls = classesOf(node)
  const rules = sheetRules(tab)
  const hovered = (compound) => /:hover\b/.test(compound) && cls.some((c) => new RegExp('\\.' + c + '(?![\\w-])').test(compound))
  const own = []
  for (const r of rules) {
    for (const sel of splitTop(r.selector, /,/)) {
      // An :is()/:where() list subject such as :is(.a,.b):hover counts when one of its classes is ours.
      if (hovered(subjectOf(sel))) own.push({ selector: sel, decls: r.decls })
    }
  }
  return own
}
/** Declarations an avatar hover rule must not carry: no extra paint (pseudo content, border, outline, ring, shadow, image layer). */
const FORBIDDEN_DECL = /^(content|border|border-.*|outline|outline-.*|box-shadow|background-image)$/
/** The background a rule paints (the longhand, else the shorthand), or undefined. */
const backgroundOf = (decls) => decls['background-color'] ?? decls.background
/** A selector's subject names the coloured-seat attribute ([data-fishball-icon-color…]). */
const coloredSubject = (selector) => subjectOf(selector).includes('[' + MAIN_THEME.avatar.colored)

export function registerTbuiProjectIcon() {
  after(stopBrowser)

  caseTest('TBUI-ICON-EP-01', 'valid drawn icon renders on Home tile seat, folder row and header avatar', 'A Project entry carrying a valid drawnIcon (all six whitelisted tags, decimal/negative viewBox origin) renders <svg data-fishball-drawn-icon=<iconRevision>> with exactly its shapes in the Home tile seat, the Project page folder row seat and the Project header avatar, with no built-in glyph beside it', async (c) => {
    const icon = drawn(SIX, [-1.5, 0.25, 24, 24])
    const { tab } = await onHome(c, { [alpha.id]: { drawnIcon: icon, iconColor: 'mint', iconRevision: 7 }, [beta.id]: { drawnIcon: icon, iconColor: null, iconRevision: 1 } })
    const s = await surfacesOf(tab)
    assertDrawn(s.home, icon, 7, 'Home tile seat')
    assertDrawn(s.avatar, icon, 7, 'Project header avatar')
    assertDrawn(s.row, icon, 1, 'Project page folder row')
    assertNothingHostile(tab, [s.avatar, s.row], 'valid icon')
  })

  caseTest('TBUI-ICON-EP-02', 'no drawn icon partitions show the built-in glyph', 'drawnIcon null (revision 0) and a legacy entry without the three fields both render the built-in [data-fishball-project-glyph=<icon>] and no drawn svg on all three surfaces', async (c) => {
    for (const [label, patch] of [['null', {}], ['legacy (fields absent)', null]]) {
      const tab = await boardTab(c, { open: null })
      installPageView(tab)
      const frame = patch ? iconFrame({}) : tbuiFrame([], PROJECTS)
      await tab.deliver(frame)
      const s = await surfacesOf(tab)
      assertBuiltIn(s.home, alpha.icon, label + ' Home tile seat')
      assertBuiltIn(s.avatar, alpha.icon, label + ' Project header avatar')
      assertBuiltIn(s.row, beta.icon, label + ' Project page folder row')
      assert.equal(s.home.props[ICON.hook.color] ?? null, null, label + ': no icon colour on the seat')
    }
  })

  caseTest('TBUI-ICON-BV-01', 'shape count boundaries 1 and 64', 'A drawnIcon with one shape and one with 64 shapes (the contract bounds) render exactly that many whitelisted children', async (c) => {
    for (const count of [1, ICON.maxShapes]) {
      const icon = drawn(Array.from({ length: count }, (_, i) => SIX[i % SIX.length]))
      const { tab } = await onHome(c, { [alpha.id]: { drawnIcon: icon, iconColor: null, iconRevision: count } })
      assertDrawn(seat(tab, alpha.id, count + ' shapes'), icon, count, count + ' shapes Home seat')
    }
  })

  const bad = (i, s) => drawn(SIX.map((x, j) => (j === i ? s : x)))
  const HOSTILE = Object.freeze([
    ['script tag', bad(0, shape('script', {}))],
    ['foreignObject tag', bad(1, shape('foreignObject', { x: '0', y: '0', width: '4', height: '4' }))],
    ['unknown tag g', bad(2, shape('g', { fill: 'none', stroke: 'currentColor' }))],
    ['image tag with href', bad(3, shape('image', { href: 'https://example.invalid/x.png', x: '0', y: '0', width: '4', height: '4' }))],
    ['upper-case SCRIPT tag', bad(0, shape('SCRIPT', {}))],
    ['onload attribute', bad(1, shape('circle', { cx: '12', cy: '12', r: '3', fill: 'none', stroke: 'currentColor', onload: 'alert(1)' }))],
    ['onclick attribute', bad(0, shape('path', { d: 'M 0 0 L 1 1', fill: 'none', stroke: 'currentColor', onclick: 'alert(1)' }))],
    ['href attribute', bad(0, shape('path', { d: 'M 0 0 L 1 1', fill: 'none', stroke: 'currentColor', href: '#x' }))],
    ['xlink:href attribute', bad(0, shape('path', { d: 'M 0 0 L 1 1', fill: 'none', stroke: 'currentColor', 'xlink:href': '#x' }))],
    ['style attribute', bad(2, shape('rect', { x: '0', y: '0', width: '4', height: '4', fill: 'none', stroke: 'currentColor', style: 'fill:red' }))],
    ['transform attribute', bad(2, shape('rect', { x: '0', y: '0', width: '4', height: '4', fill: 'none', stroke: 'currentColor', transform: 'scale(2)' }))],
    ['url() in fill', bad(1, shape('circle', { cx: '12', cy: '12', r: '3', fill: 'url(#evil)', stroke: 'none' }))],
    ['url() in stroke', bad(3, shape('line', { x1: '0', y1: '0', x2: '1', y2: '1', fill: 'none', stroke: 'url(https://example.invalid/a)' }))],
    ['javascript: in d', bad(0, shape('path', { d: 'javascript:alert(1)', fill: 'none', stroke: 'currentColor' }))],
    ['javascript: in points', bad(4, shape('polyline', { points: 'javascript:alert(1)', fill: 'none', stroke: 'currentColor' }))],
    ['markup in d', bad(0, shape('path', { d: 'M0 0"/><script>alert(1)</script>', fill: 'none', stroke: 'currentColor' }))],
    ['fill outside the keyword set', bad(1, shape('circle', { cx: '12', cy: '12', r: '3', fill: 'red', stroke: 'none' }))],
    ['non-numeric viewBox entry', drawn(SIX, [0, 0, 'a', 24])],
    ['viewBox as a string', drawn(SIX, '0 0 24 24; background:url(x)')],
    ['viewBox with three numbers', drawn(SIX, [0, 0, 24])],
    ['viewBox with NaN size', drawn(SIX, [0, 0, Number.NaN, Number.NaN])],
    ['shapes not an array', { viewBox: [0, 0, 24, 24], shapes: 'path' }],
    ['drawnIcon a string', '<svg onload="alert(1)"></svg>'],
  ])

  caseTest('TBUI-ICON-DT-01', 'malicious or invalid drawn data falls back whole to the built-in icon', 'For each hostile/invalid drawnIcon (script/foreignObject/unknown/image tags, on* / href / xlink:href / style / transform attributes, url() or javascript: or markup in values, a fill outside the keyword set, non-numeric/string/short/NaN viewBox, non-array shapes, a string icon) the Home tile seat, folder row and header avatar show the built-in glyph, no drawn svg and no hostile node or attribute is created', async (c) => {
    for (const [label, icon] of HOSTILE) {
      const { tab } = await onHome(c, { [alpha.id]: { drawnIcon: icon, iconColor: 'violet', iconRevision: 4 }, [beta.id]: { drawnIcon: icon, iconColor: null, iconRevision: 2 } })
      const s = await surfacesOf(tab)
      assertBuiltIn(s.home, alpha.icon, label + ' Home tile seat')
      assertBuiltIn(s.avatar, alpha.icon, label + ' Project header avatar')
      assertBuiltIn(s.row, beta.icon, label + ' Project page folder row')
      assertNothingHostile(tab, [s.home, s.avatar, s.row], label)
    }
  })

  caseTest('TBUI-ICON-DT-02', 'iconColor decision table on the seat and avatar', 'With a drawn icon, each palette key puts data-fishball-icon-color=<key> on the Home tile seat and the header avatar; iconColor null or an unknown key carries no data-fishball-icon-color', async (c) => {
    for (const key of [...KEYS, null, 'magenta']) {
      const { tab } = await onHome(c, { [alpha.id]: { drawnIcon: VALID, iconColor: key, iconRevision: 2 } })
      const s = await surfacesOf(tab)
      const want = KEYS.includes(key) ? key : null
      for (const [where, node] of [['Home tile seat', s.home], ['Project header avatar', s.avatar]]) {
        assert.equal(node.props[ICON.hook.color] ?? null, want, show(key) + ' ' + where + ': ' + ICON.hook.color)
      }
      assert.equal(s.row.props[ICON.hook.color] ?? null, null, show(key) + ': the uncoloured folder row has no icon colour')
    }
  })

  caseTest('TBUI-ICON-ST-01', 'live frames move between drawn, built-in and colour states', 'Live frames: built-in -> drawn mint (rev 1) -> drawn amber (rev 2, revision attribute follows) -> colour cleared (no data-fishball-icon-color) -> drawn cleared (built-in glyph again) update the Home tile seat without reload', async (c) => {
    const { tab } = await onHome(c, {})
    const steps = [
      [{}, null],
      [{ drawnIcon: VALID, iconColor: 'mint', iconRevision: 1 }, 'mint'],
      [{ drawnIcon: drawn(SIX.slice(0, 2)), iconColor: 'amber', iconRevision: 2 }, 'amber'],
      [{ drawnIcon: drawn(SIX.slice(0, 2)), iconColor: null, iconRevision: 3 }, null],
      [{ drawnIcon: null, iconColor: null, iconRevision: 3, icon: 'book' }, null],
    ]
    let revision = 1
    for (const [patch, color] of steps) {
      await tab.deliver(iconFrame({ [alpha.id]: patch }, { revision: revision++ }))
      const node = seat(tab, alpha.id, 'step ' + revision)
      if (patch.drawnIcon) assertDrawn(node, patch.drawnIcon, patch.iconRevision, 'step ' + revision)
      else assertBuiltIn(node, patch.icon ?? alpha.icon, 'step ' + revision)
      assert.equal(node.props[ICON.hook.color] ?? null, color, 'step ' + revision + ': icon colour')
    }
  })

  caseTest('TBUI-ICON-PICK-ST-01', 'header picker moves from the drawn state to a built-in icon', '(retargeted from the retired Home tile picker: the icon changes only from the Project header avatar) On the Project page, while a drawn icon is set the avatar picker has six options with none aria-pressed=true and one [data-fishball-icon-current="drawn"] entry; a frame clearing the drawn icon (icon flag) then presses flag only, drops the drawn entry and the avatar shows the built-in flag glyph', async (c) => {
    const { tab } = await onHome(c, { [alpha.id]: { drawnIcon: VALID, iconColor: 'blue', iconRevision: 5 } })
    const options = await openHeaderPicker(tab, alpha.id)
    assert.equal(pressedIn(options).length, 0, 'no built-in option is pressed while a drawn icon is set')
    assert.equal(currentDrawn(tab).length, 1, 'one current drawn entry is shown')
    await tab.deliver(iconFrame({ [alpha.id]: { icon: 'flag', drawnIcon: null, iconColor: null, iconRevision: 5 } }, { revision: 2 }))
    const again = await ensurePicker(tab)
    assert.deepEqual(pressedIn(again), [optionForIcon(tab, 'flag')], 'flag is the only pressed option once the drawn icon is cleared')
    assert.equal(currentDrawn(tab).length, 0, 'no current drawn entry without a drawn icon')
    assertBuiltIn(avatar(tab, alpha.id, 'after clear'), 'flag', 'header avatar after the drawn icon is cleared')
  })

  caseTest('TBUI-ICON-PICK-ST-02', 'Project header picker with a drawn icon', 'On the Project page the header avatar picker shows six options with none pressed and one current drawn entry while a drawn icon is set; choosing book POSTs project-icon {projectId, icon:"book"}', async (c) => {
    const { tab } = await onHome(c, { [alpha.id]: { drawnIcon: VALID, iconColor: null, iconRevision: 2 } })
    await tab.openProject(alpha.id)
    const trigger = headerIconTrigger(tab)
    assert.ok(trigger, 'header avatar trigger')
    await activate(tab, trigger, 'header avatar')
    const options = iconOptions(tab)
    assert.equal(options.length, TBUI.icons.length, 'six built-in options')
    assert.equal(pressedIn(options).length, 0, 'no built-in option pressed while a drawn icon is set')
    assert.equal(currentDrawn(tab).length, 1, 'one current drawn entry')
    tab.answer(TBUI.route.icon, () => okJson({ project: { ...alpha, icon: 'book' } }))
    const before = tab.fetches().length
    await activate(tab, optionForIcon(tab, 'book'), 'book option')
    assert.deepEqual(callsTo(tab, TBUI.route.icon, before).map(callShape), [{ method: 'POST', path: TBUI.route.icon, body: { projectId: alpha.id, icon: 'book' } }], 'choosing a built-in POSTs {projectId, icon}')
  })

  caseTest('TBUI-ICON-PICK-EP-01', 'built-in icon keeps one pressed option and no drawn entry', '(retargeted from the retired Home tile picker) Without a drawn icon the Project header avatar picker presses exactly the current built-in icon and shows no [data-fishball-icon-current="drawn"] entry', async (c) => {
    const { tab } = await onHome(c, {})
    const options = await openHeaderPicker(tab, alpha.id)
    assert.deepEqual(pressedIn(options), [optionForIcon(tab, alpha.icon)], 'the built-in icon is pressed')
    assert.equal(currentDrawn(tab).length, 0, 'no drawn current entry')
  })

  // TBUI-ICON-THEME-DT-01 (rewritten for main-session appearance): was "root data-fishball-theme and inline --fb-tb-theme
  // = seed of p_default's iconColor, else #EC0A6E". The Default Project's drawing no longer decides the theme: the board
  // binds to the page's published --fishball-theme in CSS (main-theme.test.mjs), so the root carries neither.
  caseTest('TBUI-ICON-THEME-DT-01', 'the Default Project colour sets no board theme', 'DT over the Default Project drawing colour (mint, blue, amber, violet | drawn without colour | no colours | only another Project coloured), on Home and on a Project page: the board root carries no data-fishball-theme attribute and no inline --fb-tb-theme / --fishball-theme; ST: live frames changing the Default colour (none -> amber -> cleared) keep the root free of both', async (c) => {
    const rows = [...KEYS.map((k) => [{ [TBUI.defaultId]: { drawnIcon: VALID, iconColor: k, iconRevision: 1 } }, 'Default ' + k]),
      [{}, 'no colours'],
      [{ [TBUI.defaultId]: { drawnIcon: VALID, iconColor: null, iconRevision: 1 } }, 'Default drawn without colour'],
      [{ [alpha.id]: { drawnIcon: VALID, iconColor: 'violet', iconRevision: 1 } }, 'only another Project coloured']]
    for (const [icons, label] of rows) {
      const { tab } = await onHome(c, icons)
      assertNoRootTheme(tab, label + ' (Home)')
      await tab.openProject(alpha.id)
      assertNoRootTheme(tab, label + ' (Project page)')
    }
    const { tab } = await onHome(c, {})
    assertNoRootTheme(tab, 'live start')
    await tab.deliver(iconFrame({ [TBUI.defaultId]: { drawnIcon: VALID, iconColor: 'amber', iconRevision: 1 } }, { revision: 2 }))
    assertNoRootTheme(tab, 'live amber')
    await tab.deliver(iconFrame({ [TBUI.defaultId]: { drawnIcon: VALID, iconColor: null, iconRevision: 2 } }, { revision: 3 }))
    assertNoRootTheme(tab, 'live colour cleared')
  })

  caseTest('TBUI-ICON-HOVER-01', 'hover draws no new element', '(rewritten: the tile icon-change button and session shortcut are retired) Mouse-entering the Home Project tile (the one whole-card button) and the Project header avatar leaves the drawn element count unchanged', async (c) => {
    const { tab } = await onHome(c, { [alpha.id]: { drawnIcon: VALID, iconColor: 'mint', iconRevision: 1 } })
    const hoverAddsNothing = async (node, label) => {
      assert.ok(node, label + ' exists')
      const count = tab.all().length
      await tab.hover(node)
      assert.equal(tab.all().length, count, label + ': hover adds no element')
    }
    await hoverAddsNothing(homeTile(tab, alpha.id), 'Home tile')
    await tab.openProject(alpha.id)
    await hoverAddsNothing(avatar(tab, alpha.id, 'hover'), 'header avatar')
  })

  tr('TBUI-ICON-RENDER-01', 'palette seat colours and glyph sizes in light and dark', 'Rendered: a mint/amber/blue/violet seat (30px) has the palette surface background and ink glyph colour for light and dark, with a 20px glyph; the 36px round header avatar with colour has the surface background and a 24px glyph; a seat without iconColor keeps the same background as a built-in seat', async (c) => {
    // Collect every palette/size mismatch so one run reports them all.
    const errors = []
    const soft = (fn) => { try { fn() } catch (e) { errors.push(e.message) } }
    for (const key of KEYS) {
      for (const theme of [THEME.light, THEME.dark]) {
        const { tab } = await onHome(c, { [alpha.id]: { drawnIcon: VALID, iconColor: key, iconRevision: 1 }, [beta.id]: { drawnIcon: VALID, iconColor: null, iconRevision: 1 } })
        const [, , , dSurf, dInk] = ICON.palette[key]
        const [surface, ink] = theme.dark ? [dSurf, dInk] : ICON.palette[key].slice(1, 3)
        const homeSeat = seat(tab, alpha.id, key)
        mark(homeSeat, 'seat'); mark(drawnSvgs(homeSeat)[0], 'seat-svg')
        const plain = seat(tab, TBUI.defaultId, key + ' default')
        mark(plain, 'plain-seat')
        const home = await inChromium(themed(tab, theme), { theme, width: BOUND.tabPx, reducedMotion: true }, async (page) => ({
          seat: await page.box('[data-fbtest-mark="seat"]'), svg: await page.box('[data-fbtest-mark="seat-svg"]'),
          styles: await page.evaluate(SNAP),
        }))
        const label = key + ' ' + theme.id
        const st = byMark(home.styles, 'seat')
        soft(() => assertColor(st['background-color'], surface, 1, label + ' Home seat surface'))
        soft(() => assertColor(byMark(home.styles, 'seat-svg').color, ink, 1, label + ' Home seat ink glyph'))
        soft(() => assert.ok(Math.abs(home.seat.width - ICON.seatPx) <= TOL.px && Math.abs(home.seat.height - ICON.seatPx) <= TOL.px, label + ': 30px seat ' + show(home.seat)))
        soft(() => assert.ok(Math.abs(home.svg.width - ICON.seatGlyphPx) <= TOL.px && Math.abs(home.svg.height - ICON.seatGlyphPx) <= TOL.px, label + ': 20px glyph (2/3 of 30px) ' + show(home.svg)))
        await tab.openProject(alpha.id)
        const av = avatar(tab, alpha.id, label)
        mark(av, 'avatar'); mark(drawnSvgs(av)[0], 'avatar-svg')
        const row = seat(tab, beta.id, label + ' row')
        mark(row, 'row')
        const pageRender = await inChromium(themed(tab, theme), { theme, width: BOUND.tabPx, reducedMotion: true }, async (page) => ({
          avatar: await page.box('[data-fbtest-mark="avatar"]'), svg: await page.box('[data-fbtest-mark="avatar-svg"]'), styles: await page.evaluate(SNAP),
        }))
        const avs = byMark(pageRender.styles, 'avatar')
        soft(() => assertColor(avs['background-color'], surface, 1, label + ' avatar surface'))
        soft(() => assertColor(byMark(pageRender.styles, 'avatar-svg').color, ink, 1, label + ' avatar ink glyph'))
        soft(() => assert.ok(Math.abs(pageRender.avatar.width - ICON.avatarPx) <= TOL.px && Math.abs(pageRender.avatar.height - ICON.avatarPx) <= TOL.px, label + ': 36px avatar ' + show(pageRender.avatar)))
        soft(() => assert.match(avs['border-radius'], /50%|18px|9999|999px/, label + ': the avatar is round: ' + avs['border-radius']))
        soft(() => assert.ok(Math.abs(pageRender.svg.width - ICON.avatarGlyphPx) <= TOL.px && Math.abs(pageRender.svg.height - ICON.avatarGlyphPx) <= TOL.px, label + ': 24px glyph (2/3 of 36px) ' + show(pageRender.svg)))
        // Uncoloured drawn folder row vs an uncoloured built-in seat: no custom background.
        soft(() => assert.equal(byMark(pageRender.styles, 'row')['background-color'], byMark(home.styles, 'plain-seat')['background-color'], label + ': an uncoloured drawn seat has the ordinary seat background'))
      }
    }
    assert.deepEqual(errors, [], 'palette and size mismatches')
  })

  // Hover rows run with Default drawn mint while the page publishes a custom theme (main-session appearance), so the
  // tint must follow the published --fishball-theme: neither a fixed magenta nor the Default Project's drawing colour.
  const HOVER_ICONS = Object.freeze({ [TBUI.defaultId]: { drawnIcon: VALID, iconColor: 'mint', iconRevision: 1 }, [alpha.id]: { drawnIcon: VALID, iconColor: 'violet', iconRevision: 1 } })
  const THEME_HEX = '#0891b2'
  /** The avatar's two seats (D3): coloured (Alpha drawn violet: its palette surface) and plain (Alpha undrawn: its accent tint). */
  const HOVER_SEATS = Object.freeze([['coloured seat (Alpha drawn violet)', alpha, HOVER_ICONS], ['plain seat (Alpha without a drawing)', alpha, { [TBUI.defaultId]: HOVER_ICONS[TBUI.defaultId] }]])

  caseTest('TBUI-ICON-HOVER-CSS-01', 'generated avatar hover rule mixes the 30% theme into its own background', '(lead\'s D3, 2026-12-21; the tile\'s own hover face is project-tile-entry PTE-EP-06 and main-theme MT-CSS-02) In the generated board stylesheet the Project page avatar carries class ' + MAIN_THEME.avatar.cls + '; its :hover rules declare no background-image and no gradient, and no content, border, outline or box-shadow, and no ::before/::after rule is tied to its hover; the plain avatar\'s :hover background is color-mix(in srgb, var(--fb-tb-theme, #EC0A6E) 30%, <its resting background, the accent tint>) and the coloured seat\'s ([' + MAIN_THEME.avatar.colored + ']) is color-mix(in srgb, var(--fb-tb-theme, #EC0A6E) 30%, ' + MAIN_THEME.avatar.seatSurface + '), the same 30% mix as the tile', async (c) => {
    const { tab } = await onHome(c, HOVER_ICONS)
    await tab.openProject(alpha.id)
    const node = avatar(tab, alpha.id, 'css')
    assert.ok(classesOf(node).includes(MAIN_THEME.avatar.cls), 'the avatar carries class ' + MAIN_THEME.avatar.cls + ': ' + show(node.props.className))
    const own = hoverRules(tab, node)
    // The avatar's resting background: rules whose subject is its class alone (no pseudo-class, no attribute).
    const resting = sheetRules(tab).filter((r) => splitTop(r.selector, /,/).some((sel) => subjectOf(sel) === '.' + MAIN_THEME.avatar.cls) && backgroundOf(r.decls) !== undefined).map((r) => backgroundOf(r.decls))
    const errors = []
    if (resting.length !== 1) errors.push('avatar: one resting background, got ' + show(resting))
    const plain = own.filter((r) => !coloredSubject(r.selector))
    const colored = own.filter((r) => coloredSubject(r.selector))
    const paints = (rules, under) => rules.some((r) => sameCss(backgroundOf(r.decls), overlayOver(under)))
    if (!paints(plain, resting[0])) errors.push('plain avatar: no :hover rule paints ' + overlayOver(resting[0]) + ': ' + show(plain))
    if (!paints(colored, MAIN_THEME.avatar.seatSurface)) errors.push('coloured seat: no :hover rule paints ' + overlayOver(MAIN_THEME.avatar.seatSurface) + ': ' + show(colored))
    for (const r of own) {
      if (/::?(before|after)\b/.test(r.selector)) errors.push('avatar: hover pseudo-element rule ' + r.selector)
      const bad = Object.keys(r.decls).filter((k) => FORBIDDEN_DECL.test(k) || /gradient/i.test(r.decls[k]))
      if (bad.length) errors.push('avatar: ' + r.selector + ' declares ' + show(bad.map((k) => [k, r.decls[k]])))
    }
    assert.deepEqual(errors, [], 'hover stylesheet rule violations')
  })

  for (const [seat, project, icons] of HOVER_SEATS) {
    tr('TBUI-ICON-HOVER-04', seat, 'Rendered with :hover forced on the 36px header avatar (' + seat + '; Default drawn mint, the page publishing --fishball-theme ' + THEME_HEX + ' on <html>): no element/border/outline/box-shadow/pseudo change anywhere and no other background change; the avatar\'s background-color becomes the published theme at 30% over its resting background, with no background-image; nothing else changes on it', async (c) => {
      const { tab } = await onHome(c, icons)
      await tab.openProject(project.id)
      const diff = await hoverDiff(tab, markHoverChain(tab, avatar(tab, project.id, 'hover')), THEME_HEX)
      assertHoverClean(diff, 'avatar')
      assertOnlyBackground(diff, THEME_HEX, 'avatar')
    })
  }
}

registerTbuiProjectIcon()
