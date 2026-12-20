/**
 * PROJECT-ICON, the connector's half (task t_c2c8b057; amenities/taskboard/docs/project-icon.md "Main identity to core
 * and the connector"; host-services/ui.d.ts UiSnapshot.icons, UiIcon and hosted.key). Written from the requirements
 * relayed by the lead (2026-12-20), not from src/ui:
 * - embed-UI contributes `identity.set` (public name embed-ui.identity.set), closed input {icon}, icon an object or null;
 *   execute(args, call) stores per call.principal.key. A valid icon is {drawnIcon: {viewBox: [x, y, s, s] (square, side
 *   1..512), shapes: 1..64 of {tag ∈ path|circle|rect|line|polyline|polygon, attrs: the tag's geometry + fill and stroke
 *   (currentColor|none, both required) + optional stroke-width, stroke-linecap, stroke-linejoin, fill-rule; values of
 *   digits, +-.eE, space and comma (+ the path letters for d) or the keyword sets}}, iconColor ∈ blue|amber|violet|mint|null,
 *   revision a positive safe integer}; anything else is refused `invalid-icon`, nothing stored, nothing published;
 * - in memory per principal key, each principal independent; a lower revision is refused `stale` (unchanged); an equal
 *   one answers ok and publishes nothing; a higher one replaces and publishes; null clears; a disconnect or the end of
 *   the contribution keeps it; the snapshot carries icons {[principalKey]: {drawnIcon, iconColor, revision}} and the
 *   event stream sends a frame only on a change;
 * - the snapshot's hosted entry states `key`, its paired principal's key, null while unpaired.
 *
 * Techniques: EP and BVA over the icon (ICON-EP-02 valid classes and boundaries, ICON-EP-03 invalid classes); a decision
 * table over the call's revision against the stored one (ICON-DT-01); state transitions of one principal's icon with
 * the stream watched (ICON-ST-01), of two principals (ICON-ST-02) and across disconnect / contribution end (ICON-ST-03);
 * a decision table of hosted.key (ICON-DT-02); the same tool through the real contribution service (ICON-UC-01).
 * Levels: unit over FakeHandover with a capturing register (cases.mjs `unit`), integration in contribWorld (world.mjs).
 */
import assert from 'node:assert/strict'
import test from 'node:test'
import { caseName, forEachVersion } from 'dsh-connector-test-helpers/cases'
import { unit, jsonAnswer } from './cases.mjs'
import { FIXTURE, K2, SURFACE, WAIT } from './constants.mjs'
import { row as principalRow } from './fakes.mjs'
import { HOSTED_NAME, pairNamed, quickAccessOf } from './hosted-name-cases.mjs'
import { contribWorld } from './world.mjs'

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
  /** Characters one attribute value may hold (lead, 2026-12-20), and polygon points of exactly that many and one more. */
  maxValueChars: 16384,
  pointsOf: (head) => head + ' 1,1'.repeat(4095),
  pointsHead: Object.freeze({ atMax: '10,1', overMax: '100,1' }),
  other: 'M2 2L22 22',
})

const T = { timeout: WAIT.testMs }
const TR = { timeout: WAIT.routeTestMs }
const row = (sdk, id, part, title, fn, options = T) => test(caseName(sdk, id, part, title), options, fn)
const json = (value) => JSON.stringify(value)
const { p: P, q: Q } = FIXTURE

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
/** The stored form the snapshot states: exactly {drawnIcon, iconColor, revision}. */
const stored = ({ drawnIcon, iconColor, revision }) => ({ drawnIcon, iconColor, revision })

/** A K2 ContributedCall by `principal` for a direct `execute`. */
const callBy = (principal) => ({ principal: { key: principal.key, name: principal.name }, protocolVersion: K2.TOOLS_API.protocolVersion, signal: new AbortController().signal })
/** identity.set({icon}) by `principal` in the unit world. */
const setIcon = (w, principal, icon) => w.tools.byName(ICON.tool).execute({ icon }, callBy(principal))
const iconsOf = (w) => w.snapshot().icons

async function accepted(w, principal, icon) {
  const result = await setIcon(w, principal, icon)
  assert.equal(result?.ok, true, 'refused: ' + json(result))
  return result
}
/** A refusal with `code`, the snapshot unchanged. */
async function refused(w, principal, icon, code) {
  const before = w.snapshot()
  const result = await setIcon(w, principal, icon)
  assert.equal(result?.ok, false, 'not refused: ' + json(result))
  assert.equal(result.code, code)
  assert.deepEqual(w.snapshot(), before, 'a refused identity.set changed the snapshot')
}
/** Runs `act`; asserts exactly one new frame, equal to the snapshot after it. */
async function oneFrame(sse, w, act, what) {
  await act()
  await sse.settle()
  const frames = sse.rest()
  assert.equal(frames.length, 1, what + ': frames ' + json(frames))
  assert.deepEqual(frames[0], w.snapshot(), what)
}
/** Runs `act`; asserts no frame. */
async function noFrame(sse, act) {
  await act()
  await sse.quiet()
}
async function streamed(w) {
  const { sse } = await w.stream()
  await sse.next()
  return sse
}

// ------------------------------------------------------------------------------------------- partitions

const side = (s) => ({ viewBox: [0, 0, s, s] })
const many = (n) => ({ shapes: Array.from({ length: n }, () => shapeOf('path')) })
const pathWith = (extra) => ({ shapes: [shapeOf('path', extra)] })
const circleWith = (extra) => ({ shapes: [shapeOf('circle', extra)] })

/** [label, icon] the tool accepts and stores as sent. */
const VALID = Object.freeze([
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
  ['a value of exactly 16384 characters (upper bound)', iconOf({}, { shapes: [shapeOf('polygon', { points: ICON.pointsOf(ICON.pointsHead.atMax) })] })],
])

/** [label, icon] refused invalid-icon (from an empty store). */
const INVALID = Object.freeze([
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
  ['a value of 16385 characters (above the upper bound)', iconOf({}, { shapes: [shapeOf('polygon', { points: ICON.pointsOf(ICON.pointsHead.overMax) })] })],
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
])

export function registerIconCases(sdk) {
  row(sdk, 'ICON-EP-01', 'surface', 'identity.set is contributed beside notify and attention.*: a valid K2 tool, closed input {icon}; the first snapshot has icons {}', async (t) => {
    const w = await unit(t, sdk)
    const def = w.tools.byName(ICON.tool)
    assert.ok(def, 'identity.set is not contributed: ' + json(w.tools.defs.map((d) => d.name)))
    K2.defineTool(def)
    assert.equal(def.inputSchema.type, SURFACE.schema.object)
    assert.equal(def.inputSchema.additionalProperties, false, 'the input schema is not closed')
    assert.deepEqual(Object.keys(def.inputSchema.properties ?? {}), ['icon'])
    assert.deepEqual(iconsOf(w), {})
  })

  for (const [label, icon] of VALID) {
    row(sdk, 'ICON-EP-02', label, label + ' → ok; the snapshot states it under the caller\'s key as {drawnIcon, iconColor, revision}', async (t) => {
      const w = await unit(t, sdk)
      await accepted(w, P, icon)
      assert.deepEqual(iconsOf(w), { [P.key]: stored(icon) })
    })
  }

  for (const [label, icon] of INVALID) {
    row(sdk, 'ICON-EP-03', label, label + ' → invalid-icon; nothing stored', async (t) => {
      const w = await unit(t, sdk)
      await refused(w, P, icon, ICON.code.invalid)
      assert.deepEqual(iconsOf(w), {})
    })
  }
  row(sdk, 'ICON-EP-03', 'over a stored icon', 'invalid icons of a higher revision over a stored one → invalid-icon each; the stored icon kept; no frame', async (t) => {
    const w = await unit(t, sdk)
    const kept = iconOf()
    await accepted(w, P, kept)
    const sse = await streamed(w)
    for (const icon of [iconOf({ revision: ICON.revision.second }, side(ICON.side.above)), iconOf({ revision: ICON.revision.second }, pathWith({ style: '1' })), iconOf({ revision: ICON.revision.second, iconColor: 'red' }), iconOf({ revision: ICON.revision.second }, { shapes: [{ tag: 'script', attrs: ICON.paint }] })]) {
      await noFrame(sse, () => refused(w, P, icon, ICON.code.invalid))
    }
    assert.deepEqual(iconsOf(w), { [P.key]: stored(kept) })
  })

  // ICON-DT-01: the call's revision against the stored one (stored: revision 2, a fixture icon).
  const DT = [
    ['nothing stored, revision 1', null, iconOf(), 'ok', 'replaced'],
    ['lower (1 < 2)', ICON.revision.second, iconOf({ revision: ICON.revision.first }, pathWith({ d: ICON.other })), ICON.code.stale, 'kept'],
    ['equal (2), the same icon', ICON.revision.second, iconOf({ revision: ICON.revision.second }), 'ok', 'kept'],
    ['equal (2), another drawing', ICON.revision.second, iconOf({ revision: ICON.revision.second, iconColor: null }, pathWith({ d: ICON.other })), 'ok', 'kept'],
    ['higher (3 > 2)', ICON.revision.second, iconOf({ revision: ICON.revision.third, iconColor: ICON.colors[3] }, pathWith({ d: ICON.other })), 'ok', 'replaced'],
    ['null over a stored icon', ICON.revision.second, null, 'ok', 'cleared'],
    ['null with nothing stored', null, null, 'ok', 'none'],
  ]
  for (const [label, storedRevision, icon, answer, effect] of DT) {
    const published = effect === 'replaced' || effect === 'cleared'
    row(sdk, 'ICON-DT-01', label, `${label} → ${answer}, the icon ${effect}, ${published ? 'exactly one frame' : 'no frame'}`, async (t) => {
      const w = await unit(t, sdk)
      const before = storedRevision === null ? undefined : iconOf({ revision: storedRevision })
      if (before) await accepted(w, P, before)
      const sse = await streamed(w)
      const act = () => (answer === 'ok' ? accepted(w, P, icon) : refused(w, P, icon, answer))
      if (published) await oneFrame(sse, w, act, label)
      else await noFrame(sse, act)
      const want = { replaced: { [P.key]: icon && stored(icon) }, kept: { [P.key]: before && stored(before) }, cleared: {}, none: {} }[effect]
      assert.deepEqual(iconsOf(w), want)
    })
  }

  row(sdk, 'ICON-ST-01', 'one principal', 'none → set r1 (frame) → r1 again (no frame) → r3 (frame) → r2 stale (no frame) → invalid r4 (no frame) → null (frame, cleared) → null (no frame) → r5 (frame)', async (t) => {
    const w = await unit(t, sdk)
    const sse = await streamed(w)
    const r1 = iconOf()
    await oneFrame(sse, w, () => accepted(w, P, r1), 'r1')
    assert.deepEqual(iconsOf(w), { [P.key]: stored(r1) })
    await noFrame(sse, () => accepted(w, P, r1))
    const r3 = iconOf({ revision: ICON.revision.third, iconColor: null }, { shapes: [shapeOf('circle'), shapeOf('rect')] })
    await oneFrame(sse, w, () => accepted(w, P, r3), 'r3')
    assert.deepEqual(iconsOf(w), { [P.key]: stored(r3) })
    await noFrame(sse, () => refused(w, P, iconOf({ revision: ICON.revision.second }), ICON.code.stale))
    await noFrame(sse, () => refused(w, P, iconOf({ revision: ICON.revision.third + 1 }, pathWith({ onclick: '1' })), ICON.code.invalid))
    assert.deepEqual(iconsOf(w), { [P.key]: stored(r3) })
    await oneFrame(sse, w, () => accepted(w, P, null), 'null')
    assert.deepEqual(iconsOf(w), {})
    await noFrame(sse, () => accepted(w, P, null))
    const r5 = iconOf({ revision: ICON.revision.later, iconColor: ICON.colors[1] })
    await oneFrame(sse, w, () => accepted(w, P, r5), 'r5 after a clear')
    assert.deepEqual(iconsOf(w), { [P.key]: stored(r5) })
  })

  row(sdk, 'ICON-ST-01', 'floor after a clear', 'r3 → null (cleared) → r2 refused stale, still cleared, no frame → r4 accepted (frame)', async (t) => {
    const w = await unit(t, sdk)
    await accepted(w, P, iconOf({ revision: ICON.revision.third }))
    await accepted(w, P, null)
    const sse = await streamed(w)
    await noFrame(sse, () => refused(w, P, iconOf({ revision: ICON.revision.second }), ICON.code.stale))
    assert.deepEqual(iconsOf(w), {})
    const r4 = iconOf({ revision: ICON.revision.third + 1 })
    await oneFrame(sse, w, () => accepted(w, P, r4), 'r4')
    assert.deepEqual(iconsOf(w), { [P.key]: stored(r4) })
  })

  row(sdk, 'ICON-ST-02', 'two principals', 'P sets r5, Q sets r1 (not stale: its own) → both stated; Q\'s stale call and Q\'s null leave P\'s; P\'s null leaves Q\'s', async (t) => {
    const w = await unit(t, sdk)
    const p5 = iconOf({ revision: ICON.revision.later })
    const q1 = iconOf({ iconColor: ICON.colors[2] }, pathWith({ d: ICON.other }))
    await accepted(w, P, p5)
    await accepted(w, Q, q1)
    assert.deepEqual(iconsOf(w), { [P.key]: stored(p5), [Q.key]: stored(q1) })
    const q3 = iconOf({ revision: ICON.revision.third, iconColor: null })
    await accepted(w, Q, q3)
    await refused(w, Q, iconOf({ revision: ICON.revision.second }), ICON.code.stale)
    assert.deepEqual(iconsOf(w), { [P.key]: stored(p5), [Q.key]: stored(q3) })
    await accepted(w, Q, null)
    assert.deepEqual(iconsOf(w), { [P.key]: stored(p5) })
    // After a clear the cleared revision stays the floor (lead, 2026-12-20): Q sets a higher one.
    const q4 = iconOf({ revision: ICON.revision.third + 1 }, pathWith({ d: ICON.other }))
    await accepted(w, Q, q4)
    await accepted(w, P, null)
    assert.deepEqual(iconsOf(w), { [Q.key]: stored(q4) })
  })

  row(sdk, 'ICON-ST-03', 'disconnect and contribution end', 'P online sets an icon → P disconnects (online false) → kept → the contribution ends → kept; the state route states it', async (t) => {
    const w = await unit(t, sdk)
    w.handover.set({ principals: [principalRow(P, { online: true })] })
    const icon = iconOf()
    await accepted(w, P, icon)
    w.handover.patch(P.key, { online: false })
    assert.deepEqual(iconsOf(w), { [P.key]: stored(icon) }, 'a disconnect cleared the icon')
    w.dispose()
    assert.deepEqual(iconsOf(w), { [P.key]: stored(icon) }, 'the end of the contribution cleared the icon')
    const answer = await jsonAnswer(await w.route('state'), SURFACE.status.ok)
    assert.deepEqual(answer.state.icons, { [P.key]: stored(icon) })
  })

  // ICON-DT-02: hosted.key = the current hosted entry's paired principal key, null while unpaired.
  for (const [label, current, pair, want] of [
    ['paired', true, pairNamed({ name: HOSTED_NAME.name }), HOSTED_NAME.principal],
    ['paired, nameless', true, pairNamed({ name: null }), HOSTED_NAME.principal],
    ['unpaired', true, undefined, null],
  ]) {
    row(sdk, 'ICON-DT-02', label, `quick access hostedSidebar() of a ${label} hosted entry states key ${json(want)}`, async () => {
      const quick = await quickAccessOf(sdk, { pair: () => pair, current })
      assert.equal(quick.hostedSidebar().key, want)
    })
  }

  // ICON-UC-01: through the real contribution service (C-EXT), embed-UI a real dsh-connector-ui package.
  const structured = (result) => { assert.ok(result, 'identity.set is unknown to the registry'); return result.structuredContent }
  row(sdk, 'ICON-UC-01', 'main', 'embed-ui.identity.set is listed; a call stores the caller\'s icon (isError false); invalid-icon is an error result with its code; a stale call is refused stale', async (t) => {
    const w = await contribWorld(t, sdk)
    assert.ok(w.names().includes(w.publicName(ICON.tool)), w.publicName(ICON.tool) + ' is not listed: ' + json(w.names()))
    const icon = iconOf({ revision: ICON.revision.second })
    const ok = await w.call(ICON.tool, { icon })
    assert.equal(structured(ok).ok, true, json(ok))
    assert.equal(ok.isError, false)
    assert.deepEqual(w.backend.snapshot().icons, { [FIXTURE.caller.key]: stored(icon) })
    const bad = await w.call(ICON.tool, { icon: iconOf({ revision: ICON.revision.third }, pathWith({ href: '1' })) })
    assert.equal(structured(bad).ok, false)
    assert.equal(structured(bad).code, ICON.code.invalid)
    assert.equal(bad.isError, true)
    const stale = await w.call(ICON.tool, { icon: iconOf({ revision: ICON.revision.first }) })
    assert.equal(structured(stale).code, ICON.code.stale)
    assert.equal(stale.isError, true)
    assert.deepEqual(w.backend.snapshot().icons, { [FIXTURE.caller.key]: stored(icon) })
  }, TR)
  for (const [label, args] of [['an extra key', { icon: null, [FIXTURE.extraKey]: true }], ['icon a string', { icon: 'icon' }]]) {
    row(sdk, 'ICON-UC-01', 'closed input: ' + label, `identity.set(${json(args)}) through C-EXT → an error result; nothing stored`, async (t) => {
      const w = await contribWorld(t, sdk)
      const result = await w.call(ICON.tool, args)
      assert.equal(result.isError, true, json(result))
      assert.equal(structured(result).ok, false)
      assert.deepEqual(w.backend.snapshot().icons, {})
    }, TR)
  }
  row(sdk, 'ICON-UC-01', 'embed-UI unloads', 'an icon set through C-EXT survives embed-UI unloading (the contribution ends) and its reload', async (t) => {
    const w = await contribWorld(t, sdk)
    const icon = iconOf()
    assert.equal(structured(await w.call(ICON.tool, { icon })).ok, true)
    await w.disableEmbed()
    assert.deepEqual(w.backend.snapshot().icons, { [FIXTURE.caller.key]: stored(icon) })
    await w.enableEmbed()
    assert.deepEqual(w.backend.snapshot().icons, { [FIXTURE.caller.key]: stored(icon) })
  }, TR)
}

forEachVersion((version) => {
  registerIconCases(version)
})
