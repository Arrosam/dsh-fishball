/**
 * The project icon's vocabulary, fixture drawings, partitions and stream watchers (icon.test.mjs states the requirement):
 * shared by icon.test.mjs, appearance.test.mjs and the real DSH rows of ../wire/appearance.test.mjs.
 */
import assert from 'node:assert/strict'
import { K2, SURFACE } from './constants.mjs'

/** The requirement's words and fixture drawings (feature-owned constants; no product value is read from src/ui). */
export const ICON = Object.freeze({
  tool: SURFACE.tools.identity,
  code: Object.freeze({ invalid: 'invalid-icon', stale: 'stale', invalidArguments: K2.CALL_CODE.invalidArguments }),
  colors: Object.freeze(['blue', 'amber', 'violet', 'mint']),
  /** The square viewBox side's bounds and one step outside each. */
  side: Object.freeze({ min: 1, max: 512, below: 0, above: 513, fixture: 24 }),
  shapes: Object.freeze({ min: 1, max: 64, below: 0, above: 65 }),
  revision: Object.freeze({ first: 1, second: 2, third: 3, max: Number.MAX_SAFE_INTEGER, aboveMax: Number.MAX_SAFE_INTEGER + 1, later: 5 }),
  /** Each tag's geometry (canonical number strings). */
  geometry: Object.freeze({
    path: Object.freeze({ d: 'M4 12L20 12' }),
    circle: Object.freeze({ cx: '12', cy: '12', r: '8' }),
    rect: Object.freeze({ x: '4', y: '4', width: '16', height: '16', rx: '2', ry: '2' }),
    line: Object.freeze({ x1: '4', y1: '4', x2: '20', y2: '20' }),
    polyline: Object.freeze({ points: '4,4 12,20 20,4' }),
    polygon: Object.freeze({ points: '4,4 20,4 12,20' }),
  }),
  paint: Object.freeze({ fill: 'none', stroke: 'currentColor' }),
  /** A d using every path command letter, numbers, signs, exponents, commas and spaces. */
  everyLetter: 'M0,0L1 1H2V2C1 1 2 2 3 3S4 4 5 5Q1 1 2 2T3 3A1 1 0 0 1 4 4Zm0 0l1 1h1v1c1 1 2 2 3 3s1 1 2 2q1 1 2 2t1 1a1 1 0 0 0 1 1z',
  numbers: Object.freeze({ exponent: '1e1', signedExponent: '-1.5E-1', plus: '+2' }),
  /** Characters one attribute value may hold (lead, 2026-12-20). */
  maxValueChars: 16384,
  /** Path segments (command letters) plus polyline/polygon points over the whole drawing. */
  maxPoints: 512,
  /** Revisions of the clearing scenarios: icon A at 7, a versioned clear at 8, icon B at 9. */
  clearing: Object.freeze({ below: 6, a: 7, clear: 8, b: 9 }),
  other: 'M2 2L22 22',
})

export const json = (value) => JSON.stringify(value)

/** One shape: `tag` with its geometry, the paint pair and `extra` attributes (undefined values are left out). */
export function shapeOf(tag, extra = {}) {
  const attrs = { ...ICON.geometry[tag], ...ICON.paint, ...extra }
  return { tag, attrs: Object.fromEntries(Object.entries(attrs).filter(([, v]) => v !== undefined)) }
}
/** A valid icon; `over` replaces its fields, `drawn` its drawnIcon's. */
export function iconOf(over = {}, drawn = {}) {
  const side = ICON.side.fixture
  return { drawnIcon: { viewBox: [0, 0, side, side], shapes: [shapeOf('path')], ...drawn }, iconColor: ICON.colors[0], revision: ICON.revision.first, ...over }
}
/** A versioned clear at `revision`. */
export const clearOf = (revision) => ({ drawnIcon: null, iconColor: null, revision })
/** Polygon points: `n` pairs. */
const pointsOf = (n) => Array.from({ length: n }, (_, i) => i + ',' + i).join(' ')
/** A path d of `n` command letters (M then L…). */
const dOf = (n) => 'M0 0' + ' L1 1'.repeat(n - 1)
/** A polygon points value of exactly `chars` characters and three points: the first number padded with decimals. */
function pointsOfLength(chars) {
  const tail = ',1 2,2 3,3'
  const head = '1.'
  return head + '1'.repeat(chars - head.length - tail.length) + tail
}
/** The stored form the snapshot states: exactly {drawnIcon, iconColor, revision}. */
export const stored = ({ drawnIcon, iconColor, revision }) => ({ drawnIcon, iconColor, revision })

/** A K2 ContributedCall by `principal` for a direct `execute`. */
export const callBy = (principal) => ({ principal: { key: principal.key, name: principal.name }, protocolVersion: K2.TOOLS_API.protocolVersion, signal: new AbortController().signal })
export const iconsOf = (w) => w.snapshot().icons

/** Runs `act`; asserts exactly one new frame, equal to the snapshot after it. */
export async function oneFrame(sse, w, act, what) {
  await act()
  await sse.settle()
  const frames = sse.rest()
  assert.equal(frames.length, 1, what + ': frames ' + json(frames))
  assert.deepEqual(frames[0], w.snapshot(), what)
}
/** Runs `act`; asserts no frame. */
export async function noFrame(sse, act) {
  await act()
  await sse.quiet()
}
export async function streamed(w) {
  const { sse } = await w.stream()
  await sse.next()
  return sse
}

// ------------------------------------------------------------------------------------------- partitions

export const side = (s) => ({ viewBox: [0, 0, s, s] })
const many = (n) => ({ shapes: Array.from({ length: n }, () => shapeOf('path')) })
export const pathWith = (extra) => ({ shapes: [shapeOf('path', extra)] })
const circleWith = (extra) => ({ shapes: [shapeOf('circle', extra)] })

/** [label, icon] the tool accepts and stores as sent. */
export const VALID_ICONS = Object.freeze([
  ...Object.keys(ICON.geometry).map((tag) => ['tag ' + tag + ' with its geometry', iconOf({}, { shapes: [shapeOf(tag)] })]),
  ['all six tags in one drawing', iconOf({}, { shapes: Object.keys(ICON.geometry).map((tag) => shapeOf(tag)) })],
  ['viewBox side 1 (lower bound)', iconOf({}, side(ICON.side.min))],
  ['viewBox side 512 (upper bound)', iconOf({}, side(ICON.side.max))],
  ['viewBox with a negative origin', iconOf({}, { viewBox: [-12, -12, ICON.side.fixture, ICON.side.fixture] })],
  ['1 shape (lower bound)', iconOf({}, many(ICON.shapes.min))],
  ['64 shapes (upper bound)', iconOf({}, many(ICON.shapes.max))],
  ...ICON.colors.map((color) => ['iconColor ' + color, iconOf({ iconColor: color })]),
  ['iconColor null', iconOf({ iconColor: null })],
  ['revision 1 (lower bound)', iconOf({ revision: ICON.revision.first })],
  ['revision MAX_SAFE_INTEGER (upper bound)', iconOf({ revision: ICON.revision.max })],
  ['fill currentColor, stroke none', iconOf({}, pathWith({ fill: 'currentColor', stroke: 'none' }))],
  ['fill none, stroke none', iconOf({}, pathWith({ fill: 'none', stroke: 'none' }))],
  ['fill currentColor, stroke currentColor', iconOf({}, pathWith({ fill: 'currentColor', stroke: 'currentColor' }))],
  ['stroke-width 1.5', iconOf({}, pathWith({ 'stroke-width': '1.5' }))],
  ...['butt', 'round', 'square'].map((v) => ['stroke-linecap ' + v, iconOf({}, pathWith({ 'stroke-linecap': v }))]),
  ...['miter', 'round', 'bevel'].map((v) => ['stroke-linejoin ' + v, iconOf({}, pathWith({ 'stroke-linejoin': v }))]),
  ...['nonzero', 'evenodd'].map((v) => ['fill-rule ' + v, iconOf({}, pathWith({ 'fill-rule': v }))]),
  ['every optional paint attribute at once', iconOf({}, pathWith({ 'stroke-width': '2', 'stroke-linecap': 'round', 'stroke-linejoin': 'round', 'fill-rule': 'evenodd' }))],
  ['d with every path letter, commas and signs', iconOf({}, pathWith({ d: ICON.everyLetter }))],
  ...Object.entries(ICON.numbers).map(([label, v]) => ['a number written ' + label + ' (' + v + ')', iconOf({}, circleWith({ cx: v }))]),
  // Required geometry (lead, 2026-12-20, as the taskboard server): circle needs only r, rect width and height, line none.
  ['circle without cx and cy', iconOf({}, circleWith({ cx: undefined, cy: undefined }))],
  ['rect without x, y, rx and ry', iconOf({}, { shapes: [shapeOf('rect', { x: undefined, y: undefined, rx: undefined, ry: undefined })] })],
  ['line without any geometry', iconOf({}, { shapes: [shapeOf('line', { x1: undefined, y1: undefined, x2: undefined, y2: undefined })] })],
  ['a value of exactly 16384 characters (upper bound), 3 points', iconOf({}, { shapes: [shapeOf('polygon', { points: pointsOfLength(ICON.maxValueChars) })] })],
  ['512 polygon points (upper bound)', iconOf({}, { shapes: [shapeOf('polygon', { points: pointsOf(ICON.maxPoints) })] })],
  ['a path d of 512 command letters (upper bound)', iconOf({}, pathWith({ d: dOf(ICON.maxPoints) }))],
  ['256 path segments + 256 polyline points = 512 over the drawing', iconOf({}, { shapes: [shapeOf('path', { d: dOf(ICON.maxPoints / 2) }), shapeOf('polyline', { points: pointsOf(ICON.maxPoints / 2) })] })],
  ...['stroke-width', 'r'].map((name) => [name + ' 0 (lower bound)', iconOf({}, circleWith({ [name]: '0' }))]),
  ...['width', 'height', 'rx', 'ry'].map((name) => ['rect ' + name + ' 0 (lower bound)', iconOf({}, { shapes: [shapeOf('rect', { [name]: '0' })] })]),
])

/**
 * Values that are not what a field takes, though converting them would give its valid `value`: a check that coerces lets
 * them through (lead, 2026-12-23). `sent` survives JSON, so it can also arrive over the wire or in a page's snapshot;
 * `inProcess` exists only inside one process.
 */
export const coercible = Object.freeze({
  sent: (value) => [
    ['a list', [value]], ['a nested list', [[value]]], ['an object spelling toString', { toString: value }], ['true', true],
    typeof value === 'number' ? ['its text', String(value)] : ['a number', Number.isFinite(Number(value)) ? Number(value) : 1],
  ],
  inProcess: (value) => [['a wrapper object', Object(value)], ['an object answering toString', { toString: () => value, valueOf: () => value }]],
})
const circle = (over = {}, attrs = {}) => ({ shapes: [{ ...shapeOf('circle', { 'stroke-width': '2', 'stroke-linecap': 'round', ...attrs }), ...over }] })
/** [field, its valid value, the icon carrying `value` there]: every value the whitelist reads, on an icon otherwise valid at `revision`. */
export const CHECKED_FIELDS = Object.freeze([
  ['the tag', 'circle', (v, base) => iconOf(base, circle({ tag: v }))],
  ...[['r', '8'], ['stroke-width', '2'], ['fill', 'none'], ['stroke', 'currentColor'], ['stroke-linecap', 'round']].map(([name, valid]) => ['attrs ' + name, valid, (v, base) => iconOf(base, circle({}, { [name]: v }))]),
  ['attrs d', ICON.other, (v, base) => iconOf(base, pathWith({ d: v }))],
  ['attrs points', ICON.geometry.polygon.points, (v, base) => iconOf(base, { shapes: [shapeOf('polygon', { points: v })] })],
  ['viewBox x', 0, (v, base) => iconOf(base, { viewBox: [v, 0, ICON.side.fixture, ICON.side.fixture] })],
  ['viewBox side', ICON.side.fixture, (v, base) => iconOf(base, { viewBox: [0, 0, v, v] })],
  ['revision', ICON.clearing.b, (v, base) => iconOf({ ...base, revision: v })],
])
/** What reads as zero, nothing or a list without being one: a viewBox start, and the containers themselves. */
const LIKE = Object.freeze([
  ...[['null', null], ['false', false], ['an empty list', []], ['an empty text', '']].map(([label, v]) => ['viewBox x ' + label, (base) => iconOf(base, { viewBox: [v, 0, ICON.side.fixture, ICON.side.fixture] })]),
  ['viewBox an object with a length', (base) => iconOf(base, { viewBox: { 0: 0, 1: 0, 2: ICON.side.fixture, 3: ICON.side.fixture, length: 4 } })],
  ['shapes an object with a length', (base) => iconOf(base, { shapes: { 0: shapeOf('path'), length: 1 } })],
  ['a shape in a list', (base) => iconOf(base, { shapes: [[shapeOf('path')]] })],
  ['attrs a list of pairs', (base) => iconOf(base, { shapes: [{ tag: 'circle', attrs: Object.entries(shapeOf('circle').attrs) }] })],
])
/** [label, icon] no drawing may pass as, with `base` ({iconColor, revision}) otherwise valid; `kinds` of `coercible`. */
export const uncoerced = (base, kinds = ['sent']) => [
  ...CHECKED_FIELDS.flatMap(([field, valid, make]) => kinds.flatMap((kind) => coercible[kind](valid)).map(([label, v]) => [field + ' as ' + label, make(v, base)])),
  ...LIKE.map(([label, make]) => [label, make(base)]),
]
/** [label, iconColor] that is neither a colour nor null: beside a drawing and in a versioned clear. */
export const uncoercedColors = (kinds = ['sent']) => [
  ...kinds.flatMap((kind) => coercible[kind](ICON.colors[0])), ['a list of null', [null]], ['an empty list', []], ['false', false], ['0', 0],
]

/** [label, icon] refused invalid-icon (from an empty store). */
export const INVALID_ICONS = Object.freeze([
  // the icon itself
  ['icon a string', 'icon'],
  ['icon a number', 42],
  ['icon an array', []],
  ['icon true', true],
  ['drawnIcon missing', (({ drawnIcon, ...rest }) => rest)(iconOf())],
  ['drawnIcon null', iconOf({ drawnIcon: null })],
  // viewBox
  ['viewBox side 0 (below the lower bound)', iconOf({}, side(ICON.side.below))],
  ['viewBox side 513 (above the upper bound)', iconOf({}, side(ICON.side.above))],
  ['viewBox side negative', iconOf({}, side(-ICON.side.fixture))],
  ['viewBox not square', iconOf({}, { viewBox: [0, 0, ICON.side.fixture, ICON.side.fixture - 1] })],
  ['viewBox of three numbers', iconOf({}, { viewBox: [0, 0, ICON.side.fixture] })],
  ['viewBox of five numbers', iconOf({}, { viewBox: [0, 0, ICON.side.fixture, ICON.side.fixture, 0] })],
  ['viewBox of strings', iconOf({}, { viewBox: ['0', '0', '24', '24'] })],
  ['viewBox a string', iconOf({}, { viewBox: '0 0 24 24' })],
  // shapes
  ['0 shapes (below the lower bound)', iconOf({}, many(ICON.shapes.below))],
  ['65 shapes (above the upper bound)', iconOf({}, many(ICON.shapes.above))],
  ['shapes not an array', iconOf({}, { shapes: shapeOf('path') })],
  // tags
  ...['g', 'script', 'foreignObject', 'text', 'use', 'image', 'svg', 'animate', 'PATH'].map((tag) => ['tag ' + tag, iconOf({}, { shapes: [{ tag, attrs: { ...ICON.geometry.path, ...ICON.paint } }] })]),
  // attribute names
  ...['style', 'class', 'id', 'transform', 'onclick', 'onload', 'href', 'xlink:href', 'fbtest-unknown', 'Fill'].map((name) => ['attribute ' + name, iconOf({}, pathWith({ [name]: '1' }))]),
  ['another tag\'s geometry (circle with d)', iconOf({}, circleWith({ d: ICON.geometry.path.d }))],
  ['another tag\'s geometry (path with points)', iconOf({}, pathWith({ points: ICON.geometry.polygon.points }))],
  ['circle without r', iconOf({}, circleWith({ r: undefined }))],
  ['rect without width', iconOf({}, { shapes: [shapeOf('rect', { width: undefined })] })],
  ['rect without height', iconOf({}, { shapes: [shapeOf('rect', { height: undefined })] })],
  ['a value of 16385 characters (above the upper bound), 3 points', iconOf({}, { shapes: [shapeOf('polygon', { points: pointsOfLength(ICON.maxValueChars + 1) })] })],
  ['513 polygon points (above the upper bound)', iconOf({}, { shapes: [shapeOf('polygon', { points: pointsOf(ICON.maxPoints + 1) })] })],
  ['a path d of 513 command letters (above the upper bound)', iconOf({}, pathWith({ d: dOf(ICON.maxPoints + 1) }))],
  ['256 path segments + 257 polyline points = 513 over the drawing', iconOf({}, { shapes: [shapeOf('path', { d: dOf(ICON.maxPoints / 2) }), shapeOf('polyline', { points: pointsOf(ICON.maxPoints / 2 + 1) })] })],
  ...['stroke-width', 'r'].map((name) => [name + ' -1 (negative)', iconOf({}, circleWith({ [name]: '-1' }))]),
  ...['width', 'height', 'rx', 'ry'].map((name) => ['rect ' + name + ' -1 (negative)', iconOf({}, { shapes: [shapeOf('rect', { [name]: '-1' })] })]),
  ['fill missing', iconOf({}, pathWith({ fill: undefined }))],
  ['stroke missing', iconOf({}, pathWith({ stroke: undefined }))],
  // attribute values
  ...['red', '#000', 'url(#a)', 'inherit'].map((v) => ['fill ' + v, iconOf({}, pathWith({ fill: v }))]),
  ...['blue', 'url(#a)'].map((v) => ['stroke ' + v, iconOf({}, pathWith({ stroke: v }))]),
  ['stroke-linecap inherit', iconOf({}, pathWith({ 'stroke-linecap': 'inherit' }))],
  ['stroke-linejoin arcs', iconOf({}, pathWith({ 'stroke-linejoin': 'arcs' }))],
  ['fill-rule inherit', iconOf({}, pathWith({ 'fill-rule': 'inherit' }))],
  ['stroke-width a word', iconOf({}, pathWith({ 'stroke-width': 'thick' }))],
  ['a number with a unit (1px)', iconOf({}, circleWith({ cx: '1px' }))],
  ['a number with a path letter outside d (1M)', iconOf({}, circleWith({ r: '1M' }))],
  ['d with a letter that is no path command (X)', iconOf({}, pathWith({ d: 'M0 0X1 1' }))],
  ['d with url(', iconOf({}, pathWith({ d: 'M0 0 url(#a)' }))],
  ['d with markup', iconOf({}, pathWith({ d: 'M0 0"/><script>x</script>' }))],
  ['d with a semicolon', iconOf({}, pathWith({ d: 'M0 0;L1 1' }))],
  // iconColor
  ...['red', 'BLUE', ''].map((v) => ['iconColor ' + json(v), iconOf({ iconColor: v })]),
  // revision
  ['revision 0 (below the lower bound)', iconOf({ revision: 0 })],
  ['revision -1', iconOf({ revision: -1 })],
  ['revision 1.5', iconOf({ revision: 1.5 })],
  ['revision MAX_SAFE_INTEGER + 1 (above the upper bound)', iconOf({ revision: ICON.revision.aboveMax })],
  ['revision a string', iconOf({ revision: '1' })],
  ['revision missing', (({ revision, ...rest }) => rest)(iconOf())],
  // versioned clear: iconColor exactly null, revision a safe integer ≥ 1
  ...ICON.colors.map((color) => ['versioned clear with iconColor ' + color, { ...clearOf(ICON.revision.first), iconColor: color }]),
  ['versioned clear revision 0', clearOf(0)],
  ['versioned clear revision -1', clearOf(-1)],
  ['versioned clear revision 1.5', clearOf(1.5)],
  ['versioned clear revision a string', clearOf('1')],
  ['versioned clear revision MAX_SAFE_INTEGER + 1', clearOf(ICON.revision.aboveMax)],
  ['versioned clear revision missing', { drawnIcon: null, iconColor: null }],
])
