// Project self-drawn icon and colour on the Task board (docs/project-icon.md): drawn-icon rendering on the Home tile
// seat, Project page folder rows and the Project header avatar; whitelist fallback for malicious/invalid data; palette
// seat colours and glyph size; picker state with a drawn icon; the board theme colour from the Default Project; and the
// hover rule (no new element/pseudo content/border/outline/shadow, a 30% theme layer on the control's own background).
// Written from the requirements (boundary values, equivalence partitions, decision tables, state transitions), not
// from client internals.
import assert from 'node:assert/strict'
import { after } from 'node:test'
import { stopBrowser } from 'fishball-test-helpers/browser'
import { caseTest } from 'fishball-test-helpers/cases'
import { findAll } from 'fishball-test-helpers/react-shim'
import { BOUND, HOOK, THEME } from './view/constants.mjs'
import { boardTab, inChromium } from './view/page.mjs'
import { TBUI } from './view/tbui-constants.mjs'
import { callShape, callsTo, installPageView, okJson, tbuiFrame, tbuiProject } from './view/tbui-page.mjs'
import { PATTERN, activate, controlsIn, findControls, headerIconTrigger, iconOptions, optionForIcon, parentMap, show, truthy, visibleIn } from './view/tbui-readers.mjs'
import { tilesOf, tr } from './view/board-readers.mjs'

// Contract data (docs/project-icon.md and the lead's requirements); test data only.
const ICON = Object.freeze({
  hook: Object.freeze({
    seat: 'data-fishball-project-seat', avatar: 'data-fishball-project-avatar', drawn: 'data-fishball-drawn-icon',
    glyph: 'data-fishball-project-glyph', color: 'data-fishball-icon-color', current: 'data-fishball-icon-current',
    theme: 'data-fishball-theme', themeVar: '--fb-tb-theme', mark: 'data-fbtest-mark',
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
  defaultTheme: '#EC0A6E',
  tint: 0.3,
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

// Home tile trigger for a Project: the native button in its tile that controls a picker group.
function homeTileTrigger(tab, id) {
  const tile = tilesOf(tab).find((n) => String(n.props?.['data-fishball-project']) === id)
  assert.ok(tile, 'Home tile ' + id)
  const trigger = controlsIn(tab, tile).find((n) => n.tag === 'button' && typeof n.props?.['aria-controls'] === 'string' && n.props?.['aria-expanded'] !== undefined && findControls(tab, PATTERN.changeIcon, { root: n }).length > 0)
  assert.ok(trigger, 'Home tile change-icon trigger ' + id)
  return { tile, trigger }
}
async function openHomePicker(tab, id) {
  let { trigger } = homeTileTrigger(tab, id)
  if (!truthy(trigger.props['aria-expanded'])) await activate(tab, trigger, 'Home icon trigger ' + id)
  trigger = homeTileTrigger(tab, id).trigger
  const group = one(visibleIn(tab).filter((n) => String(n.props?.id ?? '') === trigger.props['aria-controls']), 'Home picker group')
  const options = visibleIn(tab, group).filter((n) => n.tag === 'button' && n.props?.['aria-pressed'] !== undefined && n.props?.['aria-pressed'] !== null)
  assert.equal(options.length, TBUI.icons.length, 'Home picker shows six built-in options')
  return { group, options }
}
const pressedIn = (options) => options.filter((n) => truthy(n.props['aria-pressed']))
const currentDrawn = (tab, root = tab.tree()) => visibleIn(tab, root).filter((n) => n.props?.[ICON.hook.current] === ICON.currentDrawn)

const rootOf = (tab) => one(tab.byAttr(HOOK.root), 'board root')
function assertTheme(tab, hex, label) {
  const root = rootOf(tab)
  assert.equal(String(root.props[ICON.hook.theme] ?? '').toLowerCase(), hex.toLowerCase(), label + ': root ' + ICON.hook.theme)
  assert.equal(String(root.props.style?.[ICON.hook.themeVar] ?? '').toLowerCase(), hex.toLowerCase(), label + ': root inline ' + ICON.hook.themeVar)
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
/** Every colour a background-image gradient uses equals the theme at 30%. */
function assertTint(image, themeHex, label) {
  assert.match(String(image), /gradient/i, label + ': background-image layers a gradient, got ' + show(image))
  const stops = String(image).match(/(rgba?\([^)]*\)|color\([^)]*\))/g) ?? []
  assert.ok(stops.length > 0, label + ': gradient colour stops in ' + show(image))
  for (const stop of stops) assertColor(stop, themeHex, ICON.tint, label + ' gradient stop')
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

// DSH's theme plugin writes :root{color-scheme:dark} for its dark theme (dsh-client-ui-theme); the harness documentOf
// only sets the body dark attribute, so light-dark() would never resolve dark. Add the same root rule for dark renders.
const DARK_ROOT = ':root{color-scheme:dark}'
const themed = (tab, theme) => (theme.dark ? { tree: tab.tree, sheets: () => [...tab.sheets(), DARK_ROOT] } : tab)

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
 * (dropping earlier forced states), so only the hovered control itself is forced; the rules under test are the control's
 * own :hover and a sibling overlay's :hover.
 */
async function hoverDiff(tab, chain, theme = THEME.light, probes = {}) {
  return inChromium(themed(tab, theme), { theme, width: BOUND.tabPx, reducedMotion: true }, async (page) => {
    const sel = (m) => '[' + ICON.hook.mark + '="' + m + '"]'
    const boxes = {}
    for (const [k, m] of Object.entries(probes)) boxes[k] = await page.box(sel(m))
    const before = await page.evaluate(SNAP)
    await page.forcePseudo(sel(chain[0]), ['hover'])
    const afterHover = await page.evaluate(SNAP)
    return { before, after: afterHover, boxes }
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
    const bad = changedProps(b, diff.after[i], PROHIBITED)
    assert.deepEqual(bad, [], label + ': hover changes no border/outline/box-shadow/background-color/radius/pseudo content on <' + b.tag + (b.mark ? ' ' + b.mark : '') + '>: ' + describe(b, diff.after[i], bad))
  })
}
/** The hovered control's own visible changes are exactly the background-image layer. */
function assertOnlyImage(diff, label) {
  const b = byMark(diff.before, 'hover-target'); const a = byMark(diff.after, 'hover-target')
  const changed = changedProps(b, a, STYLE_KEYS)
  assert.deepEqual(changed, ['background-image'], label + ': hover only adds background-image (changed: ' + describe(b, a, changed) + ')')
}

const byMark = (snap, m) => snap.find((s) => s.mark === m)

// ---- Stylesheet readers (the generated board sheets) ----
/** Flat list of {selector, decls} from CSS text, descending into at-rule blocks. */
function cssRules(text) {
  const out = []
  let depth = 0; let start = 0; let prelude = ''
  for (let i = 0; i < text.length; i++) {
    const ch = text[i]
    if (ch === '{') { if (depth === 0) { prelude = text.slice(start, i).trim(); start = i + 1 } depth++ }
    else if (ch === '}') {
      depth--
      if (depth === 0) {
        const body = text.slice(start, i)
        if (prelude.startsWith('@')) out.push(...cssRules(body))
        else out.push({ selector: prelude, decls: body })
        start = i + 1
      }
    }
  }
  return out
}
/** Split a selector list / a selector at top level (outside parentheses). */
function splitTop(text, sep) {
  const parts = []; let depth = 0; let cur = ''
  for (const ch of text) {
    if (ch === '(') depth++
    if (ch === ')') depth--
    if (depth === 0 && sep.test(ch)) { parts.push(cur); cur = ''; continue }
    cur += ch
  }
  parts.push(cur)
  return parts.map((p) => p.trim()).filter(Boolean)
}
const subjectOf = (selector) => splitTop(selector, /[\s>+~]/).at(-1) ?? ''
const declsOf = (decls) => Object.fromEntries(decls.split(';').map((d) => d.trim()).filter(Boolean).map((d) => { const at = d.indexOf(':'); return [d.slice(0, at).trim().toLowerCase(), d.slice(at + 1).trim()] }))
const classesOf = (node) => String(node?.props?.className ?? '').split(/\s+/).filter(Boolean)
/** Rules whose subject (last compound) is a hovered element of one of the classes; and rules where it is hovered elsewhere. */
function hoverRules(tab, node) {
  const cls = classesOf(node)
  const rules = tab.sheets().flatMap(cssRules)
  const hovered = (compound) => /:hover\b/.test(compound) && cls.some((c) => new RegExp('\\.' + c + '(?![\\w-])').test(compound))
  const own = []; const elsewhere = []
  for (const r of rules) {
    for (const sel of splitTop(r.selector, /,/)) {
      const subject = subjectOf(sel)
      // An :is()/:where() list subject such as :is(.a,.b):hover counts when one of its classes is ours.
      if (hovered(subject)) own.push({ selector: sel, decls: declsOf(r.decls) })
      else if (cls.some((c) => new RegExp('\\.' + c + '(?![\\w-])[^,\\s]*:hover').test(sel))) elsewhere.push({ selector: sel, decls: declsOf(r.decls) })
    }
  }
  return { own, elsewhere }
}
const TINT_RE = /linear-gradient\(\s*color-mix\(\s*in\s+srgb\s*,\s*var\(\s*--fb-tb-theme\s*\)\s+30%\s*,\s*transparent\s*\)\s*,\s*color-mix\(\s*in\s+srgb\s*,\s*var\(\s*--fb-tb-theme\s*\)\s+30%\s*,\s*transparent\s*\)\s*\)/i
const FORBIDDEN_DECL = /^(content|border|border-.*|outline|outline-.*|box-shadow|background|background-color)$/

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

  caseTest('TBUI-ICON-PICK-ST-01', 'Home picker with a drawn icon: no pressed built-in, current drawn entry, built-in choice POSTs', 'While a drawn icon is set the Home tile picker has six options with none aria-pressed=true and shows one [data-fishball-icon-current="drawn"] entry; choosing flag POSTs project-icon {projectId, icon:"flag"} once; a frame clearing the drawn icon then presses flag only and drops the drawn entry', async (c) => {
    const { tab } = await onHome(c, { [alpha.id]: { drawnIcon: VALID, iconColor: 'blue', iconRevision: 5 } })
    const { options } = await openHomePicker(tab, alpha.id)
    assert.deepEqual(pressedIn(options).length, 0, 'no built-in option is pressed while a drawn icon is set')
    assert.equal(currentDrawn(tab).length, 1, 'one current drawn entry is shown')
    tab.answer(TBUI.route.icon, () => okJson({ project: { ...alpha, icon: 'flag' } }))
    const before = tab.fetches().length
    await activate(tab, options[TBUI.icons.indexOf('flag')], 'flag option')
    assert.deepEqual(callsTo(tab, TBUI.route.icon, before).map(callShape), [{ method: 'POST', path: TBUI.route.icon, body: { projectId: alpha.id, icon: 'flag' } }], 'choosing a built-in POSTs {projectId, icon}')
    await tab.deliver(iconFrame({ [alpha.id]: { icon: 'flag', drawnIcon: null, iconColor: null, iconRevision: 5 } }, { revision: 2 }))
    const again = await openHomePicker(tab, alpha.id)
    assert.deepEqual(pressedIn(again.options), [again.options[TBUI.icons.indexOf('flag')]], 'flag is the only pressed option once the drawn icon is cleared')
    assert.equal(currentDrawn(tab).length, 0, 'no current drawn entry without a drawn icon')
    assertBuiltIn(seat(tab, alpha.id, 'after clear'), 'flag', 'Home seat after the built-in choice')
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

  caseTest('TBUI-ICON-PICK-EP-01', 'built-in icon keeps one pressed option and no drawn entry', 'Without a drawn icon the Home picker presses exactly the current built-in icon and shows no [data-fishball-icon-current="drawn"] entry', async (c) => {
    const { tab } = await onHome(c, {})
    const { options } = await openHomePicker(tab, alpha.id)
    assert.deepEqual(pressedIn(options), [options[TBUI.icons.indexOf(alpha.icon)]], 'the built-in icon is pressed')
    assert.equal(currentDrawn(tab).length, 0, 'no drawn current entry')
  })

  caseTest('TBUI-ICON-THEME-DT-01', 'board theme colour from the Default Project colour', 'The board root carries data-fishball-theme and inline --fb-tb-theme equal to the seed of p_default iconColor (mint #009579, blue #3974ed, amber #d78017, violet #8756cb); with no Default colour (even when another Project is coloured) it is #EC0A6E; a live frame changing the Default colour updates both', async (c) => {
    const rows = [...KEYS.map((k) => [{ [TBUI.defaultId]: { drawnIcon: VALID, iconColor: k, iconRevision: 1 } }, ICON.palette[k][0], 'Default ' + k]),
      [{}, ICON.defaultTheme, 'no colours'],
      [{ [TBUI.defaultId]: { drawnIcon: VALID, iconColor: null, iconRevision: 1 } }, ICON.defaultTheme, 'Default drawn without colour'],
      [{ [alpha.id]: { drawnIcon: VALID, iconColor: 'violet', iconRevision: 1 } }, ICON.defaultTheme, 'only another Project coloured']]
    for (const [icons, hex, label] of rows) {
      const { tab } = await onHome(c, icons)
      assertTheme(tab, hex, label)
    }
    const { tab } = await onHome(c, {})
    assertTheme(tab, ICON.defaultTheme, 'live start')
    await tab.deliver(iconFrame({ [TBUI.defaultId]: { drawnIcon: VALID, iconColor: 'amber', iconRevision: 1 } }, { revision: 2 }))
    assertTheme(tab, ICON.palette.amber[0], 'live amber')
    await tab.deliver(iconFrame({ [TBUI.defaultId]: { drawnIcon: VALID, iconColor: null, iconRevision: 2 } }, { revision: 3 }))
    assertTheme(tab, ICON.defaultTheme, 'live colour cleared')
  })

  caseTest('TBUI-ICON-HOVER-01', 'hover handlers draw no new element', 'Mouse-entering the Home Project tile, its icon-change button, its session shortcut and the Project header avatar leaves the drawn element count unchanged', async (c) => {
    const { tab } = await onHome(c, { [alpha.id]: { drawnIcon: VALID, iconColor: 'mint', iconRevision: 1 } })
    const { tile, trigger } = homeTileTrigger(tab, alpha.id)
    const tileButton = parentMap(tab).get(seat(tab, alpha.id, 'hover'))
    const targets = [['tile', () => findAll([tile], (n) => n.tag === 'button' && findAll([n], (m) => m.props?.[ICON.hook.seat] === alpha.id).length > 0)[0] ?? tileButton], ['icon button', () => trigger], ['session shortcut', () => findControls(tab, PATTERN.openSession, { root: tile }).find((n) => n.tag === 'button')]]
    for (const [label, find] of targets) {
      const node = find()
      assert.ok(node, label + ' exists')
      const count = tab.all().length
      await tab.hover(node)
      assert.equal(tab.all().length, count, label + ': hover adds no element')
    }
    await tab.openProject(alpha.id)
    const count = tab.all().length
    await tab.hover(avatar(tab, alpha.id, 'hover'))
    assert.equal(tab.all().length, count, 'header avatar: hover adds no element')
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

  // Hover rows run with Default mint so the tint must follow --fb-tb-theme, not a fixed magenta.
  const HOVER_ICONS = Object.freeze({ [TBUI.defaultId]: { drawnIcon: VALID, iconColor: 'mint', iconRevision: 1 }, [alpha.id]: { drawnIcon: VALID, iconColor: 'violet', iconRevision: 1 } })
  const THEME_HEX = ICON.palette.mint[0]

  caseTest('TBUI-ICON-HOVER-CSS-01', 'generated hover rules only layer the 30% theme gradient', 'In the generated board stylesheet, the :hover rules whose subject is the Home Project tile, its session shortcut or the Project header avatar declare background-image: linear-gradient(color-mix(in srgb, var(--fb-tb-theme) 30%, transparent) x2) and nothing else (no content, border, outline, box-shadow, background or background-color); no ::before/::after rule is tied to their hover; the icon-change overlay button has no own :hover paint and a rule keyed on its :hover layers that gradient on the icon box', async (c) => {
    const { tab } = await onHome(c, HOVER_ICONS)
    const { tile, trigger } = homeTileTrigger(tab, alpha.id)
    const tileButton = parentMap(tab).get(parentMap(tab).get(seat(tab, alpha.id, 'css')))
    const shortcut = findControls(tab, PATTERN.openSession, { root: tile }).find((n) => n.tag === 'button')
    const homeSeat = seat(tab, alpha.id, 'css')
    await tab.openProject(alpha.id)
    const av = avatar(tab, alpha.id, 'css')
    const errors = []
    for (const [label, node] of [['tile', tileButton], ['session shortcut', shortcut], ['avatar', av]]) {
      assert.ok(node, label + ' exists')
      const { own } = hoverRules(tab, node)
      if (!own.some((r) => TINT_RE.test(r.decls['background-image'] ?? ''))) errors.push(label + ': no :hover rule layers the 30% theme gradient: ' + show(own))
      for (const r of own) {
        if (/::?(before|after)\b/.test(r.selector)) errors.push(label + ': hover pseudo-element rule ' + r.selector)
        const extra = Object.keys(r.decls).filter((k) => k !== 'background-image')
        if (extra.length) errors.push(label + ': ' + r.selector + ' declares more than background-image: ' + show(extra.map((k) => [k, r.decls[k]])) + (extra.some((k) => FORBIDDEN_DECL.test(k)) ? ' (forbidden)' : ''))
      }
    }
    const { own, elsewhere } = hoverRules(tab, trigger)
    const paints = own.filter((r) => Object.keys(r.decls).some((k) => /^(background|background-.*|border|border-.*|outline|outline-.*|box-shadow|content|color)$/.test(k)))
    if (paints.length) errors.push('icon-change button paints on its own hover: ' + show(paints))
    const seatClasses = classesOf(homeSeat)
    const tintsBox = elsewhere.filter((r) => TINT_RE.test(r.decls['background-image'] ?? '') && seatClasses.some((cl) => subjectOf(r.selector).includes('.' + cl)))
    if (!tintsBox.length) errors.push('no rule keyed on the icon-change button :hover tints the icon box: ' + show(elsewhere))
    for (const r of tintsBox) { const extra = Object.keys(r.decls).filter((k) => k !== 'background-image'); if (extra.length) errors.push('icon box hover tint declares more than background-image: ' + show(extra)) }
    assert.deepEqual(errors, [], 'hover stylesheet rule violations')
  })

  tr('TBUI-ICON-HOVER-02', 'hovering a Home Project tile tints only its own background', 'Rendered with :hover forced on the Home Project tile: no element is added, no border/outline/box-shadow/background-color/radius/::before/::after content changes anywhere, the tile background-image becomes a gradient of the theme colour at 30% and nothing else on the tile changes', async (c) => {
    for (const theme of [THEME.light, THEME.dark]) {
      const { tab } = await onHome(c, HOVER_ICONS)
      const tileButton = parentMap(tab).get(parentMap(tab).get(seat(tab, alpha.id, 'tile')))
      assert.equal(tileButton?.tag, 'button', 'the tile card is a button containing the seat')
      const diff = await hoverDiff(tab, markHoverChain(tab, tileButton), theme)
      assertHoverClean(diff, 'tile ' + theme.id)
      const a = byMark(diff.after, 'hover-target')
      assertTint(a['background-image'], THEME_HEX, 'tile ' + theme.id)
      assertOnlyImage(diff, 'tile ' + theme.id)
    }
  })

  tr('TBUI-ICON-HOVER-03', 'hovering the tile session shortcut tints only its own background', 'Rendered with :hover forced on the Home tile session shortcut: no element/border/outline/box-shadow/background-color/pseudo change anywhere; the shortcut gets a 30% theme gradient background-image and nothing else changes on it', async (c) => {
    const { tab } = await onHome(c, HOVER_ICONS)
    const { tile } = homeTileTrigger(tab, alpha.id)
    const shortcut = findControls(tab, PATTERN.openSession, { root: tile }).find((n) => n.tag === 'button')
    assert.ok(shortcut, 'the tile session shortcut')
    const diff = await hoverDiff(tab, markHoverChain(tab, shortcut))
    assertHoverClean(diff, 'session shortcut')
    const a = byMark(diff.after, 'hover-target')
    assertTint(a['background-image'], THEME_HEX, 'session shortcut')
    assertOnlyImage(diff, 'session shortcut')
  })

  tr('TBUI-ICON-HOVER-04', 'hovering the Project header avatar tints only its own background', 'Rendered with :hover forced on the 36px header avatar (coloured): no element/border/outline/box-shadow/background-color/pseudo change anywhere; its palette background-color stays and a 30% theme gradient is layered on it; nothing else changes on it', async (c) => {
    const { tab } = await onHome(c, HOVER_ICONS)
    await tab.openProject(alpha.id)
    const diff = await hoverDiff(tab, markHoverChain(tab, avatar(tab, alpha.id, 'hover')))
    assertHoverClean(diff, 'avatar')
    const a = byMark(diff.after, 'hover-target')
    assertColor(a['background-color'], ICON.palette.violet[1], 1, 'avatar keeps its palette surface on hover')
    assertTint(a['background-image'], THEME_HEX, 'avatar')
    assertOnlyImage(diff, 'avatar')
  })

  tr('TBUI-ICON-HOVER-05', 'hovering the icon-change overlay tints the icon box beneath', 'Rendered with :hover forced on the tile icon-change button: the button itself keeps a transparent background and border and paints nothing; the icon box beneath (the seat) gets the 30% theme gradient on its own background with background-color unchanged; the tinted box equals the button border box; no element/border/outline/box-shadow/pseudo change anywhere', async (c) => {
    const { tab } = await onHome(c, HOVER_ICONS)
    const { trigger } = homeTileTrigger(tab, alpha.id)
    mark(seat(tab, alpha.id, 'overlay'), 'seat')
    const chain = markHoverChain(tab, trigger)
    const diff = await hoverDiff(tab, chain, THEME.light, { seat: 'seat', button: 'hover-target' })
    assertHoverClean(diff, 'icon-change button')
    const b = byMark(diff.before, 'hover-target'); const a = byMark(diff.after, 'hover-target')
    assert.deepEqual(changedProps(b, a, STYLE_KEYS), [], 'the overlay button paints nothing on hover: ' + describe(b, a, changedProps(b, a, STYLE_KEYS)))
    assert.equal(a['background-image'], 'none', 'overlay button has no background-image on hover')
    assert.equal((parseColor(a['background-color']) ?? [0, 0, 0, 1])[3], 0, 'overlay button background stays transparent: ' + a['background-color'])
    for (const side of ['top', 'right', 'bottom', 'left']) assert.ok((parseColor(a['border-' + side + '-color']) ?? [0, 0, 0, 1])[3] === 0 || a['border-' + side + '-width'] === '0px', 'overlay button border ' + side + ' stays transparent: ' + a['border-' + side + '-color'])
    const sb = byMark(diff.before, 'seat'); const sa = byMark(diff.after, 'seat')
    assertTint(sa['background-image'], THEME_HEX, 'icon box beneath')
    assert.equal(sa['background-color'], sb['background-color'], 'icon box keeps its own background-color')
    const { seat: sBox, button } = diff.boxes
    assert.ok(sBox && button, 'boxes measured ' + show(diff.boxes))
    for (const k of ['left', 'top', 'width', 'height']) assert.ok(Math.abs(sBox[k] - button[k]) <= TOL.px, 'tinted icon box ' + k + ' equals the button border box: ' + show(diff.boxes))
  })
}

registerTbuiProjectIcon()