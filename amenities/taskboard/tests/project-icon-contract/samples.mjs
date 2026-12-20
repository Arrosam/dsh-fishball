/**
 * PROJECT-ICON transfer contract: shared samples (amenities/taskboard/docs/project-icon.md "Transfer bounds").
 *
 * This module is duplicated byte-for-byte in
 *   amenities/taskboard/tests/project-icon-contract/samples.mjs                   (consumed by the taskboard's parseProjectSvg tests)
 *   dsh-connector/packages/dsh-connector/tests/ui/project-icon-contract/samples.mjs (consumed by the connector's validIcon tests)
 * and the root tests/project-icon-contract.test.mjs keeps the two copies equal. Neither package may import the other, so
 * each sample carries both the raw SVG the taskboard parses and the canonical drawing that parse must produce (the
 * connector cannot call the taskboard). Pure data and generator functions: no imports.
 *
 * Contract restated from the requirements (lead, 2026-12-20), never read from production code:
 * - raw SVG <= 16384 UTF-8 bytes, else too_large; every canonical attribute value <= 16384 characters, else too_large;
 * - numbers are re-serialised with String(Number) (1e-6 -> 0.000001, 1e20 -> 100000000000000000000); implicit path
 *   command repeats are written out with their letter (a moveto's extra pairs become lineto); points are "x,y x,y";
 * - path segments plus polyline/polygon points over the whole drawing <= 512 (else invalid_svg); 1..64 shapes;
 *   negative r / width / height / rx / ry / stroke-width are invalid.
 *
 * The separators inside a canonical d are not part of the contract, so an expected d is compared as a command list
 * (commandsOf) while every other value, including points, is compared as an exact string. Counts near the 512 cap use
 * points alone, or a path/points mix that lands on the same side of the cap whether a moveto counts as a segment or not.
 */

export const BOUNDS = Object.freeze({ rawBytes: 16384, valueChars: 16384, segmentsAndPoints: 512, shapesMin: 1, shapesMax: 64 })
export const CODE = Object.freeze({ invalid: 'invalid_svg', tooLarge: 'too_large', field: 'svg' })
/** The connector-side envelope every canonical drawing is offered in. */
export const ENVELOPE = Object.freeze({ iconColor: null, revision: 1 })

const SIDE = 24
const NS = 'http://www.w3.org/2000/svg'
const PAINT = Object.freeze({ fill: 'currentColor', stroke: 'none' })
/** Raw exponent spellings and the String(Number) forms the canonical drawing holds. */
export const NUM = Object.freeze({ micro: '1e-6', microCanonical: '0.000001', huge: '1e20', hugeCanonical: '100000000000000000000' })
const NEG = '-1'
const ZERO = '0'
const TOKEN = /[MmLlHhVvCcSsQqTtAaZz]|[+-]?(?:\d+\.?\d*|\.\d+)(?:[eE][+-]?\d+)?/g
const LETTER = /^[A-Za-z]$/

// ------------------------------------------------------------------------------------------- builders

export const svgOf = (body) => '<svg xmlns="' + NS + '" viewBox="0 0 ' + SIDE + ' ' + SIDE + '">' + body + '</svg>'
export const elementOf = (tag, attrs) => '<' + tag + Object.entries(attrs).map(([k, v]) => ' ' + k + '="' + v + '"').join('') + '/>'
export const drawingOf = (shapes) => ({ viewBox: [0, 0, SIDE, SIDE], shapes })
/** One canonical shape: its geometry, the default paint (fill currentColor, stroke none) and any extra paint. */
export const shapeOf = (tag, geometry, extra = {}) => ({ tag, attrs: { ...geometry, ...PAINT, ...extra } })
/**
 * A d of explicit commands [letter, ...numbers], e.g. [['M','0','0'],['L','1','1']] -> 'M0 0 L1 1': the spelling the
 * taskboard was recorded producing (2026-12-20), so the connector is offered the real canonical strings.
 */
export const dOf = (commands) => commands.map(([letter, ...numbers]) => letter + numbers.join(' ')).join(' ')
/** The compact raw spelling of the same commands (letters abut the previous number): 'M0 0L1 1'. */
const rawDOf = (commands) => commands.map(([letter, ...numbers]) => letter + numbers.join(' ')).join('')
/** Splits any d into commands, ignoring separators; each letter starts one command (numbers before a letter: '?'). */
export function commandsOf(d) {
  const out = []
  for (const token of String(d).match(TOKEN) ?? []) {
    if (LETTER.test(token)) out.push([token])
    else { if (!out.length) out.push(['?']); out[out.length - 1].push(token) }
  }
  return out
}
/** "x,y x,y" of [x, y] pairs. */
export const pointsOf = (pairs) => pairs.map(([x, y]) => x + ',' + y).join(' ')
/** n integer points on the viewBox grid (raw spelling equals the canonical one). */
export const gridPairs = (n) => Array.from({ length: n }, (_, i) => [String(i % SIDE), String(Math.floor(i / SIDE) % SIDE)])
/** n lineto commands on the grid. */
const linetos = (n) => gridPairs(n).map(([x, y]) => ['L', x, y])
const MOVE = Object.freeze(['M', '0', '0'])
/** Byte length of an SVG built here (ASCII only, so one byte per character). */
export const bytesOf = (text) => text.length
/** The SVG with whitespace before </svg> so it is exactly n bytes long. */
export function paddedTo(svg, n) {
  const close = '</svg>'
  return svg.slice(0, -close.length) + ' '.repeat(n - bytesOf(svg)) + close
}

/** A raw/canonical pair of one shape set: raw elements and canonical shapes built from the same spec. */
const pathPair = (rawCommands, canonicalCommands) => ({ raw: elementOf('path', { d: rawDOf(rawCommands) }), shape: shapeOf('path', { d: dOf(canonicalCommands) }) })
const pointsPair = (tag, pairs, canonicalPairs = pairs) => ({ raw: elementOf(tag, { points: pointsOf(pairs) }), shape: shapeOf(tag, { points: pointsOf(canonicalPairs) }) })
const sampleOf = (pairs) => ({ svg: () => svgOf(pairs().map((p) => p.raw).join('')), drawing: () => drawingOf(pairs().map((p) => p.shape)) })

// The audit reproduction: M + 510 cubic segments, three of each segment's six numbers spelled 1e-6 (raw ~10.7 KB),
// whose canonical d (0.000001 each) is over 16384 characters under any separator choice (17344 as dOf spells it).
const AUDIT_SEGMENTS = 510
const cubic = (micro) => ['c', micro, micro, micro, '1', '1', '1']
const auditPair = () => pathPair([MOVE, ...Array.from({ length: AUDIT_SEGMENTS }, () => cubic(NUM.micro))],
  [MOVE, ...Array.from({ length: AUDIT_SEGMENTS }, () => cubic(NUM.microCanonical))])

// A points value of exactly 'chars' canonical characters: [1e20,1e20] pairs (43 canonical chars, 9 raw) plus one
// integer tail pair making up the rest. 372 huge pairs + separators = 16368 chars; a 16-char tail gives 16384.
const HUGE_PAIRS = 372
const TAIL = Object.freeze({ 16: ['1000000', '10000000'], 17: ['10000000', '10000000'] })
const longPointsPair = (tailChars) => pointsPair('polyline',
  [...Array.from({ length: HUGE_PAIRS }, () => [NUM.huge, NUM.huge]), TAIL[tailChars]],
  [...Array.from({ length: HUGE_PAIRS }, () => [NUM.hugeCanonical, NUM.hugeCanonical]), TAIL[tailChars]])

const circles = (n) => Array.from({ length: n }, (_, i) => ({ raw: elementOf('circle', { cx: '12', cy: '12', r: String((i % 12) + 1) }), shape: shapeOf('circle', { cx: '12', cy: '12', r: String((i % 12) + 1) }) }))
const RECT = Object.freeze({ x: '0', y: '0', width: '4', height: '4', rx: '1', ry: '1' })
const CIRCLE = Object.freeze({ cx: '12', cy: '12', r: '4' })
const PLAIN_PATH = Object.freeze([MOVE, ['L', '1', '1']])
/** One shape whose attribute 'attr' is negative (raw and canonical spell -1 the same way). */
const negativePair = (tag, geometry, attr) => {
  const g = attr === 'stroke-width' ? geometry : { ...geometry, [attr]: NEG }
  const extra = attr === 'stroke-width' ? { 'stroke-width': NEG } : {}
  return { raw: elementOf(tag, { ...g, ...extra }), shape: shapeOf(tag, g, extra) }
}
const NEGATIVE = Object.freeze([['circle', CIRCLE, 'r'], ['rect', RECT, 'width'], ['rect', RECT, 'height'], ['rect', RECT, 'rx'],
  ['rect', RECT, 'ry'], ['circle', CIRCLE, 'stroke-width']])

// ------------------------------------------------------------------------------------------- samples

/** Raw SVGs the taskboard accepts; drawing() is the canonical drawing parseProjectSvg must return. */
export const ACCEPTED = Object.freeze([
  {
    id: 'PIC-CONTRACT-01', title: 'exponent numbers within bounds are expanded with String(Number)',
    ...sampleOf(() => [
      { raw: elementOf('circle', { cx: '1.2e1', cy: '1E1', r: '5e-1' }), shape: shapeOf('circle', { cx: '12', cy: '10', r: '0.5' }) },
      pathPair([['M', NUM.micro, '2e1'], ['L', NUM.huge, '0']], [['M', NUM.microCanonical, '20'], ['L', NUM.hugeCanonical, '0']]),
      pointsPair('polyline', [['1e1', '2e1'], ['3E1', '4e1']], [['10', '20'], ['30', '40']]),
    ]),
  },
  {
    id: 'PIC-CONTRACT-02', title: 'implicit moveto repeats become lineto with their letter (M0 0 1 1 2 2; m1 1 2 2 3 3)',
    svg: () => svgOf(elementOf('path', { d: 'M0 0 1 1 2 2' }) + elementOf('path', { d: 'm1 1 2 2 3 3' })),
    drawing: () => drawingOf([shapeOf('path', { d: dOf([MOVE, ['L', '1', '1'], ['L', '2', '2']]) }),
      shapeOf('path', { d: dOf([['m', '1', '1'], ['l', '2', '2'], ['l', '3', '3']]) })]),
  },
  {
    id: 'PIC-CONTRACT-03', title: 'implicit c and L repeats are written out with their letter',
    svg: () => svgOf(elementOf('path', { d: 'M0 0c1 1 2 2 3 3 4 4 5 5 6 6 7 7 8 8 9 9' }) + elementOf('path', { d: 'M0 0L1 1 2 2 3 3' })),
    drawing: () => drawingOf([
      shapeOf('path', { d: dOf([MOVE, ['c', '1', '1', '2', '2', '3', '3'], ['c', '4', '4', '5', '5', '6', '6'], ['c', '7', '7', '8', '8', '9', '9']]) }),
      shapeOf('path', { d: dOf([MOVE, ['L', '1', '1'], ['L', '2', '2'], ['L', '3', '3']]) })]),
  },
  { id: 'PIC-CONTRACT-04', title: '512 points in one polyline (the cap)', ...sampleOf(() => [pointsPair('polyline', gridPairs(512))]) },
  { id: 'PIC-CONTRACT-05', title: '512 points across a polyline (256) and a polygon (256)', ...sampleOf(() => [pointsPair('polyline', gridPairs(256)), pointsPair('polygon', gridPairs(256))]) },
  { id: 'PIC-CONTRACT-06', title: 'a path of M + 255 L plus 256 polyline points (511 or 512 by any segment count)', ...sampleOf(() => [pathPair([MOVE, ...linetos(255)], [MOVE, ...linetos(255)]), pointsPair('polyline', gridPairs(256))]) },
  { id: 'PIC-CONTRACT-07', title: 'a canonical points value of exactly 16384 characters (raw 1e20 pairs)', ...sampleOf(() => [longPointsPair(16)]) },
  { id: 'PIC-CONTRACT-08', title: '64 shapes (the cap)', ...sampleOf(() => circles(BOUNDS.shapesMax)) },
  { id: 'PIC-CONTRACT-09', title: '1 shape (the floor)', ...sampleOf(() => circles(BOUNDS.shapesMin)) },
  {
    id: 'PIC-CONTRACT-10', title: 'zero r / width / height / rx / ry / stroke-width (non-negative boundary)',
    ...sampleOf(() => [
      { raw: elementOf('circle', { cx: '12', cy: '12', r: ZERO, 'stroke-width': ZERO }), shape: shapeOf('circle', { cx: '12', cy: '12', r: ZERO }, { 'stroke-width': ZERO }) },
      { raw: elementOf('rect', { x: ZERO, y: ZERO, width: ZERO, height: ZERO, rx: ZERO, ry: ZERO }), shape: shapeOf('rect', { x: ZERO, y: ZERO, width: ZERO, height: ZERO, rx: ZERO, ry: ZERO }) },
    ]),
  },
  {
    id: 'PIC-CONTRACT-11', title: 'a raw SVG of exactly 16384 bytes (whitespace padding)',
    svg: () => paddedTo(svgOf(elementOf('path', { d: dOf(PLAIN_PATH) })), BOUNDS.rawBytes),
    drawing: () => drawingOf([shapeOf('path', { d: dOf(PLAIN_PATH) })]),
  },
])

/**
 * Raw SVGs the taskboard refuses with 'code'. drawing(), when present, is the canonical drawing the shape would have
 * if it were stored: the connector's validIcon (and the taskboard's own validDrawnIcon) must refuse it as well.
 */
export const REFUSED = Object.freeze([
  { id: 'PIC-CONTRACT-20', title: 'audit reproduction: one path of 511 segments, raw ~10.7 KB, canonical d over 16384 chars', code: CODE.tooLarge, ...sampleOf(() => [auditPair()]) },
  { id: 'PIC-CONTRACT-21', title: 'a canonical points value of 16385 characters (raw 1e20 pairs)', code: CODE.tooLarge, ...sampleOf(() => [longPointsPair(17)]) },
  { id: 'PIC-CONTRACT-22', title: '513 points in one polyline', code: CODE.invalid, ...sampleOf(() => [pointsPair('polyline', gridPairs(513))]) },
  { id: 'PIC-CONTRACT-23', title: '513 points across a polyline (257) and a polygon (256)', code: CODE.invalid, ...sampleOf(() => [pointsPair('polyline', gridPairs(257)), pointsPair('polygon', gridPairs(256))]) },
  { id: 'PIC-CONTRACT-24', title: 'a path of M + 300 L plus 213 polyline points (513 or 514 by any segment count)', code: CODE.invalid, ...sampleOf(() => [pathPair([MOVE, ...linetos(300)], [MOVE, ...linetos(300)]), pointsPair('polyline', gridPairs(213))]) },
  { id: 'PIC-CONTRACT-25', title: '65 shapes', code: CODE.invalid, ...sampleOf(() => circles(BOUNDS.shapesMax + 1)) },
  { id: 'PIC-CONTRACT-26', title: '0 shapes', code: CODE.invalid, ...sampleOf(() => []) },
  ...NEGATIVE.map(([tag, geometry, attr], i) => ({ id: 'PIC-CONTRACT-27' + 'abcdef'[i], title: 'negative ' + attr + ' on a ' + tag, code: CODE.invalid, ...sampleOf(() => [negativePair(tag, geometry, attr)]) })),
  {
    id: 'PIC-CONTRACT-28', title: 'a raw SVG of 16385 bytes (whitespace padding)', code: CODE.tooLarge,
    svg: () => paddedTo(svgOf(elementOf('path', { d: dOf(PLAIN_PATH) })), BOUNDS.rawBytes + 1),
  },
])
