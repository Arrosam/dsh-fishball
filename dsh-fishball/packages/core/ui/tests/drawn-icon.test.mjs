/**
 * DRAWN-ICON rows: fishball-ui's shared drawn-icon module (src/drawn-icon.js), whose region the sidebar brand and
 * fishball-page copy. Written from the lead's requirements (2026-12-20) and amenities/taskboard/docs/project-icon.md
 * (palette, whitelist); never from the module's code.
 * Techniques: EP (each tag, each palette key, each keyword set, each value-character class), BVA (viewBox size
 * 1 | 512 vs 0.5 | 512.5 | 513, shapes 1 | 64 vs 0 | 65, revision 0 | 1 | MAX_SAFE_INTEGER | +1), DT (shape tag ×
 * attribute name → accepted / refused; colour × tileAttr → glyph svg / tile span).
 */
import assert from 'node:assert/strict'
import { caseTest } from 'fishball-test-helpers/cases'
import { DRAWN_ICON, drawnIconOf, drawnIconView, drawnKey, drawnSeedOf, drawnTileRules } from '../src/drawn-icon.js'

const show = (v) => JSON.stringify(v)
/** The palette: [seed, lightSurface, lightInk, darkSurface, darkInk] (project-icon.md "Palette"). */
const PALETTE = Object.freeze({
  mint: ['#009579', '#c9f2e6', '#006452', '#123f38', '#7fe4c6'],
  blue: ['#3974ed', '#d8e7ff', '#2253b6', '#1d375e', '#a7caff'],
  amber: ['#d78017', '#ffebca', '#924700', '#513519', '#ffce82'],
  violet: ['#8756cb', '#eddefd', '#7136af', '#412858', '#dcb3ff'],
})
const COLORS = Object.keys(PALETTE)
const DARK = 'body[data-ds-dark-theme] '
const PAINT = Object.freeze({ fill: 'none', stroke: 'currentColor' })
/** One valid shape per tag, with its geometry and the required paint. */
const SHAPE = Object.freeze({
  path: { tag: 'path', attrs: { d: 'M4 4 L20 20 Z', ...PAINT } },
  circle: { tag: 'circle', attrs: { cx: '12', cy: '12', r: '8', ...PAINT } },
  rect: { tag: 'rect', attrs: { x: '2', y: '2', width: '6', height: '6', rx: '1', ry: '1', ...PAINT } },
  line: { tag: 'line', attrs: { x1: '0', y1: '0', x2: '24', y2: '24', ...PAINT } },
  polyline: { tag: 'polyline', attrs: { points: '1,1 5,9 9,1', ...PAINT } },
  polygon: { tag: 'polygon', attrs: { points: '12,2 22,22 2,22', fill: 'currentColor', stroke: 'none' } },
})
const TAGS = Object.keys(SHAPE)
// Spread, not parameter defaults: an explicit undefined (an absent field) must stay undefined.
const source = (fields = {}) => { const f = { viewBox: [0, 0, 24, 24], shapes: [SHAPE.circle], iconColor: 'mint', iconRevision: 3, ...fields }; return { drawnIcon: { viewBox: f.viewBox, shapes: f.shapes }, iconColor: f.iconColor, iconRevision: f.iconRevision } }
const withAttrs = (tag, attrs) => source({ shapes: [{ tag, attrs: { ...SHAPE[tag].attrs, ...attrs } }] })
const without = (tag, name) => { const attrs = { ...SHAPE[tag].attrs }; delete attrs[name]; return source({ shapes: [{ tag, attrs }] }) }
const accepted = (value, why) => assert.notEqual(drawnIconOf(value), null, why + ' was refused')
const refused = (value, why) => assert.equal(drawnIconOf(value), null, why + ' was accepted')

caseTest('DRAWN-ICON-EP-01', 'exports', 'the module exports DRAWN_ICON and the five functions', () => {
  assert.ok(DRAWN_ICON !== undefined && DRAWN_ICON !== null, 'DRAWN_ICON')
  for (const fn of [drawnIconOf, drawnKey, drawnSeedOf, drawnTileRules, drawnIconView]) assert.equal(typeof fn, 'function')
})

// ================================================================ drawnIconOf: the accepted value
caseTest('DRAWN-ICON-EP-02', 'normalised', 'a valid source → a frozen {viewBox, shapes (attribute names as received), color, revision}', () => {
  const shapes = TAGS.map((tag) => SHAPE[tag])
  const icon = drawnIconOf(source({ shapes, iconColor: 'violet', iconRevision: 7 }))
  assert.ok(icon, 'refused')
  assert.ok(Object.isFrozen(icon), 'not frozen')
  assert.deepEqual([...icon.viewBox], [0, 0, 24, 24])
  assert.deepEqual(icon.shapes.map((s) => ({ tag: s.tag, attrs: { ...s.attrs } })), shapes)
  assert.equal(icon.color, 'violet')
  assert.equal(icon.revision, 7)
})
for (const tag of TAGS) caseTest('DRAWN-ICON-EP-03', tag, 'a single ' + tag + ' with its geometry and fill/stroke is accepted', () => accepted(source({ shapes: [SHAPE[tag]] }), tag))
caseTest('DRAWN-ICON-EP-04', 'colour', 'each palette key is kept; any other colour (unknown, other case, null, absent, a number) → color null and the icon still accepted', () => {
  for (const color of COLORS) assert.equal(drawnIconOf(source({ iconColor: color }))?.color, color, color)
  for (const color of ['red', 'Blue', 'MINT', '', null, undefined, 5, '#3974ed']) {
    const icon = drawnIconOf(source({ iconColor: color }))
    assert.ok(icon, show(color) + ' refused the icon')
    assert.equal(icon.color, null, show(color))
  }
})
caseTest('DRAWN-ICON-BVA-01', 'revision', 'revision: a safe integer > 0 is kept; 0, negatives, fractions, strings, NaN, MAX_SAFE_INTEGER+1 or absent → 0', () => {
  for (const r of [1, 2, Number.MAX_SAFE_INTEGER]) assert.equal(drawnIconOf(source({ iconRevision: r }))?.revision, r, show(r))
  for (const r of [0, -1, 1.5, '3', NaN, Infinity, Number.MAX_SAFE_INTEGER + 1, undefined, null]) assert.equal(drawnIconOf(source({ iconRevision: r }))?.revision, 0, String(r))
})
caseTest('DRAWN-ICON-BVA-02', 'viewBox size', 'viewBox size 1 and 512 (and a negative origin) are accepted; 0, 0.5, 512.5, 513 are refused', () => {
  for (const size of [1, 24, 512]) accepted(source({ viewBox: [0, 0, size, size] }), 'size ' + size)
  accepted(source({ viewBox: [-12, -12, 24, 24] }), 'negative origin')
  for (const size of [0, 0.5, 512.5, 513, -24]) refused(source({ viewBox: [0, 0, size, size] }), 'size ' + size)
})
caseTest('DRAWN-ICON-BVA-03', 'shape count', '1 and 64 shapes are accepted; 0 and 65 are refused', () => {
  for (const n of [1, 64]) accepted(source({ shapes: Array.from({ length: n }, () => SHAPE.circle) }), n + ' shapes')
  for (const n of [0, 65]) refused(source({ shapes: Array.from({ length: n }, () => SHAPE.circle) }), n + ' shapes')
})

// ================================================================ drawnIconOf: refusals
caseTest('DRAWN-ICON-EP-05', 'not a record', 'source or drawnIcon not a record → null', () => {
  for (const value of [null, undefined, 'icon', 7, true, []]) refused(value, 'source ' + show(value))
  for (const drawnIcon of [undefined, null, 'x', 3, []]) refused({ drawnIcon, iconColor: 'mint', iconRevision: 1 }, 'drawnIcon ' + show(drawnIcon))
})
caseTest('DRAWN-ICON-EP-06', 'viewBox shape', 'viewBox not an array of 4 finite numbers, or not square → null', () => {
  for (const viewBox of ['0 0 24 24', [0, 0, 24], [0, 0, 24, 24, 0], [0, '0', 24, 24], [0, 0, '24', '24'], [NaN, 0, 24, 24], [0, Infinity, 24, 24], [0, 0, 24, 12], [0, 0, 12, 24], null, undefined])
    refused(source({ viewBox }), 'viewBox ' + show(viewBox))
})
caseTest('DRAWN-ICON-EP-07', 'shapes', 'shapes not an array → null', () => {
  for (const shapes of [null, undefined, 'circle', { 0: SHAPE.circle }]) refused(source({ shapes }), show(shapes))
})
caseTest('DRAWN-ICON-EP-08', 'tag', 'a tag outside path|circle|rect|line|polyline|polygon (or another case) → null, even beside valid shapes', () => {
  for (const tag of ['g', 'svg', 'script', 'image', 'use', 'foreignObject', 'text', 'PATH', 'Circle', '']) {
    refused(source({ shapes: [{ tag, attrs: { ...PAINT } }] }), tag)
    refused(source({ shapes: [SHAPE.circle, { tag, attrs: { ...PAINT } }] }), tag + ' beside a circle')
  }
})
caseTest('DRAWN-ICON-DT-01', 'attribute names', 'per tag: its own geometry is accepted; another tag\'s geometry, style/class/id/transform/on*/href → null', () => {
  const GEOMETRY = { path: ['d'], circle: ['cx', 'cy', 'r'], rect: ['x', 'y', 'width', 'height', 'rx', 'ry'], line: ['x1', 'y1', 'x2', 'y2'], polyline: ['points'], polygon: ['points'] }
  const all = [...new Set(Object.values(GEOMETRY).flat())]
  const valueOf = (name) => (name === 'd' ? 'M0 0' : name === 'points' ? '1,1 2,2' : '1')
  for (const tag of TAGS) {
    for (const name of all.filter((n) => !GEOMETRY[tag].includes(n))) refused(withAttrs(tag, { [name]: valueOf(name) }), tag + ' with ' + name)
    for (const name of ['style', 'class', 'id', 'transform', 'onload', 'href', 'xlink:href', 'opacity', 'color']) refused(withAttrs(tag, { [name]: '1' }), tag + ' with ' + name)
  }
})
caseTest('DRAWN-ICON-DT-02', 'paint', 'fill and stroke are required on every shape and take only currentColor|none; the optional paint takes only its keyword set', () => {
  for (const tag of TAGS) for (const name of ['fill', 'stroke']) refused(without(tag, name), tag + ' without ' + name)
  for (const name of ['fill', 'stroke']) {
    for (const v of ['currentColor', 'none']) accepted(withAttrs('circle', { [name]: v }), name + '=' + v)
    for (const v of ['red', '#fff', 'url(#a)', 'currentcolor', 'CurrentColor', 'None', 'inherit', '']) refused(withAttrs('circle', { [name]: v }), name + '=' + v)
  }
  const KEYWORDS = { 'stroke-linecap': [['butt', 'round', 'square'], ['Round', 'miter', '']], 'stroke-linejoin': [['miter', 'round', 'bevel'], ['arcs', 'butt', 'Round']], 'fill-rule': [['nonzero', 'evenodd'], ['inherit', 'EvenOdd', '']] }
  for (const [name, [good, bad]] of Object.entries(KEYWORDS)) {
    for (const v of good) accepted(withAttrs('path', { [name]: v }), name + '=' + v)
    for (const v of bad) refused(withAttrs('path', { [name]: v }), name + '=' + show(v))
  }
  for (const v of ['2', '0.5', '1e-1']) accepted(withAttrs('line', { 'stroke-width': v }), 'stroke-width=' + v)
  for (const v of ['2px', '1 2', 'calc(1)']) refused(withAttrs('line', { 'stroke-width': v }), 'stroke-width=' + v)
})
caseTest('DRAWN-ICON-EP-09', 'value types', 'any attribute value that is not a string → null', () => {
  for (const v of [8, null, undefined, true, ['8'], { v: '8' }]) refused(withAttrs('circle', { r: v }), 'r=' + show(v))
  refused(withAttrs('circle', { fill: null }), 'fill null')
})
caseTest('DRAWN-ICON-EP-10', 'value characters', 'd: digits, +-.eE, space, comma and the path letters only; points: no letters; other numbers: [0-9+-.eE] only', () => {
  for (const d of ['M1.5e-3,2 L-3 +4 Z', 'MmLlHhVvCcSsQqTtAaZz', 'M0 0 E1']) accepted(withAttrs('path', { d }), 'd=' + d)
  for (const d of ['M0 0 X1', 'M0 0;', 'M0 0"', 'M(0)', 'M0\n0', 'M0\t0', 'M0 0 url(x)', 'M0 0 <']) refused(withAttrs('path', { d }), 'd=' + show(d))
  for (const tag of ['polyline', 'polygon']) {
    for (const points of ['1,2 3e2,-4.5', '+1 -2 .5 E1']) accepted(withAttrs(tag, { points }), tag + ' ' + points)
    for (const points of ['M1 2', '1;2', '1,2 Z', '1\n2', '1 2"']) refused(withAttrs(tag, { points }), tag + ' ' + show(points))
  }
  for (const r of ['8', '-1.5', '1e3', '+2', '.5', 'E']) accepted(withAttrs('circle', { r }), 'r=' + r)
  for (const r of ['1,2', '1 2', '10px', 'px', '8"', '8%', 'calc(8)']) refused(withAttrs('circle', { r }), 'r=' + show(r))
  for (const [name, v] of [['x', '1 2'], ['rx', '1,1'], ['x1', 'a'], ['cy', '1;']]) refused(withAttrs(name === 'x' || name === 'rx' ? 'rect' : name === 'x1' ? 'line' : 'circle', { [name]: v }), name + '=' + show(v))
})

// ================================================================ drawnKey, drawnSeedOf
caseTest('DRAWN-ICON-EP-11', 'drawnKey', 'drawnKey(null|undefined) is \'\'; else revision:color, colour \'\' when null', () => {
  assert.equal(drawnKey(null), '')
  assert.equal(drawnKey(undefined), '')
  assert.equal(drawnKey(drawnIconOf(source({ iconColor: 'mint', iconRevision: 3 }))), '3:mint')
  assert.equal(drawnKey(drawnIconOf(source({ iconColor: null, iconRevision: 9 }))), '9:')
  assert.equal(drawnKey(drawnIconOf(source({ iconColor: 'red', iconRevision: 0 }))), '0:')
})
caseTest('DRAWN-ICON-EP-12', 'drawnSeedOf', 'drawnSeedOf is the palette seed for each colour, null without a colour or icon', () => {
  for (const color of COLORS) assert.equal(String(drawnSeedOf(drawnIconOf(source({ iconColor: color })))).toLowerCase(), PALETTE[color][0], color)
  assert.equal(drawnSeedOf(drawnIconOf(source({ iconColor: null }))), null)
  assert.equal(drawnSeedOf(null), null)
})

// ================================================================ drawnTileRules
const CLASSES = Object.freeze({ tileClass: 'fbtest-tile', toneClass: 'fbtest-tone-', surfaceVar: '--fbtest-surface', inkVar: '--fbtest-ink', tileAttr: 'data-fbtest-tone' })
const declares = (rule, name, value) => new RegExp(name + '\\s*:\\s*' + value, 'i').test(rule)
caseTest('DRAWN-ICON-EP-13', 'tile rules', 'drawnTileRules → one tile rule plus a light and a dark rule per colour, each setting the surface and ink variables to the palette\'s values', () => {
  const rules = drawnTileRules(CLASSES)
  assert.ok(Array.isArray(rules) && rules.every((r) => typeof r === 'string'), 'not a string[]')
  assert.equal(rules.length, 1 + COLORS.length * 2, show(rules))
  const toned = (color) => rules.filter((r) => r.includes(CLASSES.toneClass + color))
  assert.equal(rules.filter((r) => r.includes(CLASSES.tileClass) && !COLORS.some((c) => r.includes(CLASSES.toneClass + c))).length, 1, 'the tile rule')
  for (const color of COLORS) {
    const [, lightSurface, lightInk, darkSurface, darkInk] = PALETTE[color]
    const mine = toned(color)
    assert.equal(mine.length, 2, color + ': ' + show(mine))
    const dark = mine.filter((r) => r.startsWith(DARK))
    const light = mine.filter((r) => !r.startsWith(DARK))
    assert.equal(dark.length, 1, color + ' dark rule')
    assert.equal(light.length, 1, color + ' light rule')
    assert.ok(declares(light[0], CLASSES.surfaceVar, lightSurface) && declares(light[0], CLASSES.inkVar, lightInk), color + ' light: ' + light[0])
    assert.ok(declares(dark[0], CLASSES.surfaceVar, darkSurface) && declares(dark[0], CLASSES.inkVar, darkInk), color + ' dark: ' + dark[0])
  }
})

// ================================================================ drawnIconView
const h = (type, props, ...children) => ({ type, props: props ?? {}, children: children.flat(Infinity).filter((c) => c !== null && c !== undefined && c !== false) })
const walk = (node) => (node && typeof node === 'object' ? [node, ...(node.children ?? []).flatMap(walk), ...[node.props?.children].flat(Infinity).flatMap(walk)] : [])
const render = (icon, size, options = CLASSES) => drawnIconView(h, options)({ icon, size })
caseTest('DRAWN-ICON-DT-03', 'glyph', 'no colour → an aria-hidden svg of the full size and the icon viewBox; its shapes carry React prop names (strokeWidth, strokeLinecap, strokeLinejoin, fillRule) and their geometry', () => {
  const shapes = [{ tag: 'path', attrs: { d: 'M0 0 L4 4', fill: 'none', stroke: 'currentColor', 'stroke-width': '2', 'stroke-linecap': 'round', 'stroke-linejoin': 'bevel', 'fill-rule': 'evenodd' } }, SHAPE.rect]
  for (const size of [16, 24, 30]) {
    const el = render(drawnIconOf(source({ shapes, iconColor: null })), size)
    assert.equal(el.type, 'svg', size + ': root ' + el.type)
    assert.ok(el.props['aria-hidden'] === true || el.props['aria-hidden'] === 'true', 'aria-hidden')
    assert.equal(Number(el.props.width), size)
    assert.equal(Number(el.props.height), size)
    assert.equal(el.props.viewBox, '0 0 24 24')
    const drawn = walk(el).filter((n) => TAGS.includes(n.type))
    assert.deepEqual(drawn.map((n) => n.type), ['path', 'rect'])
    const p = drawn[0].props
    assert.deepEqual([p.d, p.fill, p.stroke, p.strokeWidth, p.strokeLinecap, p.strokeLinejoin, p.fillRule], ['M0 0 L4 4', 'none', 'currentColor', '2', 'round', 'bevel', 'evenodd'])
    for (const name of ['stroke-width', 'stroke-linecap', 'stroke-linejoin', 'fill-rule']) assert.equal(name in p, false, 'SVG name ' + name)
    assert.deepEqual([drawn[1].props.x, drawn[1].props.width, drawn[1].props.rx], ['2', '6', '1'])
  }
})
caseTest('DRAWN-ICON-DT-04', 'tile', 'with a colour → a span "<tileClass> <toneClass><color>", style width/height = size, tileAttr = the colour, holding an svg of size·2/3', () => {
  for (const color of COLORS) for (const size of [24, 30]) {
    const el = render(drawnIconOf(source({ iconColor: color })), size)
    assert.equal(el.type, 'span', color)
    assert.equal(el.props.className, CLASSES.tileClass + ' ' + CLASSES.toneClass + color)
    assert.equal(Number.parseFloat(el.props.style?.width), size)
    assert.equal(Number.parseFloat(el.props.style?.height), size)
    assert.equal(el.props[CLASSES.tileAttr], color)
    const svgs = walk(el).filter((n) => n.type === 'svg')
    assert.equal(svgs.length, 1)
    assert.equal(Number(svgs[0].props.width), size * 2 / 3, 'glyph width')
    assert.equal(Number(svgs[0].props.height), size * 2 / 3, 'glyph height')
  }
})
caseTest('DRAWN-ICON-DT-05', 'tile without tileAttr', 'with a colour and no tileAttr → the same tile span with no attribute carrying the colour besides className', () => {
  const { tileAttr, ...options } = CLASSES
  const el = render(drawnIconOf(source({ iconColor: 'amber' })), 24, options)
  assert.equal(el.type, 'span')
  assert.equal(el.props[tileAttr], undefined)
  assert.deepEqual(Object.entries(el.props).filter(([k, v]) => k !== 'className' && v === 'amber'), [])
})
