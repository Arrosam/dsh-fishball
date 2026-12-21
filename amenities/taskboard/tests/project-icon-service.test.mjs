// Project self-drawn icon (docs/project-icon.md, task t_c2c8b057): set_project_icon over the board's real store and
// service (tests/ps1/world.mjs), black-box from the lead's requirements: SVG boundaries and partitions, colour decision
// table, permission decision table, the drawing/colour/revision state machine, owner built-in pick, persistence,
// assertForest corruption and the board view. Expected values come from the requirements only.
import assert from 'node:assert/strict'
import path from 'node:path'
import test from 'node:test'
import { until } from 'fishball-test-helpers/wait'
import { importBound } from 'fishball-test-helpers/bind'
import { answer } from './v4-support.mjs'
import { PS1_MAIN, clone, json, memoryDomain, openPs1 } from './ps1/world.mjs'
import { emptyDoc } from '../src/store.js'
import { assertForest } from '../src/projects.js'

// project-entries.js reads DSH's defineTool, so it is imported bound to the current DSH (as watch-a-tools-service does).
const { projectEntries, projectScopeOf } = await importBound(path.join(import.meta.dirname, '..', 'src', 'project-entries.js'))

/** Requirement values (docs/project-icon.md and the lead's requirements). */
const ICON = Object.freeze({
  tool: 'set_project_icon', defaultId: 'p_default', ns: 'http://www.w3.org/2000/svg', maxBytes: 16384,
  colors: Object.freeze(['blue', 'amber', 'violet', 'mint']),
  code: Object.freeze({ svg: 'invalid_svg', large: 'too_large', color: 'invalid_color', forbidden: 'forbidden', write: 'write_failed' }),
  field: Object.freeze({ svg: 'svg', color: 'color' }),
  tags: Object.freeze(['path', 'circle', 'rect', 'line', 'polyline', 'polygon']),
  geometry: Object.freeze({ path: ['d'], circle: ['cx', 'cy', 'r'], rect: ['x', 'y', 'width', 'height', 'rx', 'ry'], line: ['x1', 'y1', 'x2', 'y2'], polyline: ['points'], polygon: ['points'] }),
  paint: Object.freeze(['fill', 'stroke', 'stroke-width', 'stroke-linecap', 'stroke-linejoin', 'fill-rule']),
  builtIn: 'rocket', otherBuiltIn: 'flag',
})
const MARK = 'FBTESTSECRETMARK'
const RECT = '<rect x="2" y="2" width="20" height="20"/>'
const svg = (children = RECT, root = '', viewBox = '0 0 24 24') => '<svg xmlns="' + ICON.ns + '"' + (viewBox === null ? '' : ' viewBox="' + viewBox + '"') + root + '>' + children + '</svg>'
const shapes = (n, shape = RECT) => shape.repeat(n)
/** One path with `count` explicit commands (M then L…), each command one segment. */
const pathOf = (count) => '<path d="M0 0' + ' L1 1'.repeat(count - 1) + '"/>'

let counter = 0
const nameOf = (label) => 'fbtest icon ' + label + ' ' + (++counter)

/** A PS1 world with one active Project (its own bound Project session) and publish counting. */
async function iconWorld(t, options = {}) {
  const w = await openPs1(t, options)
  const published = { count: 0 }
  w.store.onChange(() => { published.count += 1 })
  const main = projectScopeOf({ role: 'main', sessionId: PS1_MAIN })
  // An explicit undefined session id is passed as is (a default parameter would replace it with main's).
  const draw = (args, scope = main, ...session) => answer(() => w.service.setDrawnProjectIcon(args, scope, session.length ? session[0] : PS1_MAIN))
  const fields = (id) => { const p = w.stored(id); return { drawnIcon: p?.drawnIcon ?? null, iconColor: p?.iconColor ?? null, iconRevision: p?.iconRevision ?? 0 } }
  const snap = (id) => ({ revision: w.store.read().revision, fields: clone(fields(id)), published: published.count })
  return { w, published, main, draw, fields, snap }
}
async function newProject(w, label) {
  const out = await w.create(nameOf(label))
  assert.equal(out?.ok, true, 'precondition: Project created: ' + json(out))
  const p = w.stored(out.project.id)
  assert.ok(typeof p.projectSessionId === 'string' && p.projectSessionId !== '', 'precondition: bound Project session')
  return { id: p.id, sessionId: p.projectSessionId, scope: projectScopeOf({ role: 'project', projectId: p.id }) }
}
function refusedIcon(out, code, field, label) {
  assert.equal(out?.ok, false, label + ': refused: ' + json(out))
  assert.equal(out.code, code, label + ': code: ' + json(out))
  if (field !== undefined) assert.equal(out.field, field, label + ': field: ' + json(out))
  const text = json(out)
  assert.ok(!text.includes('<svg') && !text.includes(MARK) && !text.includes('<rect'), label + ': the SVG text is never echoed: ' + text)
}
function accepted(out, label) {
  assert.equal(out?.ok, true, label + ': accepted: ' + json(out))
  const text = json(out)
  assert.ok(!text.includes('<svg') && !text.includes('<rect'), label + ': the SVG text is never echoed')
  return out
}

test('ICON-BVA-01 size: 16384 UTF-8 bytes accepted, 16385 too_large field svg; multi-byte characters count by bytes', async (t) => {
  const { draw, snap } = await iconWorld(t)
  const base = svg()
  // Whitespace between elements is allowed (only non-whitespace text is refused), so padding keeps it valid.
  const padded = (bytes) => svg(RECT + ' '.repeat(bytes - Buffer.byteLength(base, 'utf8')))
  assert.equal(Buffer.byteLength(padded(ICON.maxBytes), 'utf8'), ICON.maxBytes)
  accepted(await draw({ svg: padded(ICON.maxBytes) }), '16384 bytes')
  const before = snap(ICON.defaultId)
  refusedIcon(await draw({ svg: padded(ICON.maxBytes + 1) }), ICON.code.large, ICON.field.svg, '16385 bytes')
  assert.deepEqual(snap(ICON.defaultId), before, '16385 bytes changes nothing')
  // 16000 UTF-16 units but > 16384 UTF-8 bytes: the limit counts bytes (the size check is the first gate).
  const multi = svg(RECT + '\u00e9'.repeat(16000 - base.length))
  assert.ok(multi.length <= ICON.maxBytes && Buffer.byteLength(multi, 'utf8') > ICON.maxBytes, 'precondition')
  refusedIcon(await draw({ svg: multi }), ICON.code.large, ICON.field.svg, 'multi-byte over the byte limit')
  assert.deepEqual(snap(ICON.defaultId), before)
})

test('ICON-BVA-02 viewBox: required, four finite numbers, square, side 1..512; width/height 1..512', async (t) => {
  const { draw, fields } = await iconWorld(t)
  for (const [viewBox, stored] of [['0 0 1 1', [0, 0, 1, 1]], ['0 0 512 512', [0, 0, 512, 512]], ['-12 -12 24 24', [-12, -12, 24, 24]], ['0 0 24 24', [0, 0, 24, 24]]]) {
    accepted(await draw({ svg: svg(RECT, '', viewBox) }), 'viewBox ' + viewBox)
    assert.deepEqual(fields(ICON.defaultId).drawnIcon.viewBox, stored, 'stored viewBox ' + viewBox)
  }
  for (const viewBox of ['0 0 0.5 0.5', '0 0 0 0', '0 0 513 513', '0 0 24 12', '0 0 -24 -24', '0 0 24', '0 0 24 24 24', 'NaN 0 24 24', '0 0 Infinity Infinity', 'a b c d', '', null]) {
    refusedIcon(await draw({ svg: svg(RECT, '', viewBox) }), ICON.code.svg, ICON.field.svg, 'viewBox ' + viewBox)
  }
  for (const size of ['1', '512', '24']) accepted(await draw({ svg: svg(RECT, ' width="' + size + '" height="' + size + '"') }), 'width/height ' + size)
  for (const size of ['0', '513', '-1', 'NaN']) {
    refusedIcon(await draw({ svg: svg(RECT, ' width="' + size + '"') }), ICON.code.svg, ICON.field.svg, 'width ' + size)
    refusedIcon(await draw({ svg: svg(RECT, ' height="' + size + '"') }), ICON.code.svg, ICON.field.svg, 'height ' + size)
  }
})

test('ICON-BVA-03 children: 1 and 64 accepted, 0 and 65 refused; path segments 512 accepted, 513 refused', async (t) => {
  const { draw, fields } = await iconWorld(t)
  accepted(await draw({ svg: svg(shapes(1)) }), '1 child')
  accepted(await draw({ svg: svg(shapes(64)) }), '64 children')
  assert.equal(fields(ICON.defaultId).drawnIcon.shapes.length, 64)
  refusedIcon(await draw({ svg: svg('') }), ICON.code.svg, ICON.field.svg, '0 children')
  refusedIcon(await draw({ svg: svg(shapes(65)) }), ICON.code.svg, ICON.field.svg, '65 children')
  // Segments are counted over all paths: one command = one segment (M included).
  accepted(await draw({ svg: svg(pathOf(256) + pathOf(256)) }), '512 path segments')
  refusedIcon(await draw({ svg: svg(pathOf(256) + pathOf(257)) }), ICON.code.svg, ICON.field.svg, '513 path segments')
  refusedIcon(await draw({ svg: svg(pathOf(700)) }), ICON.code.svg, ICON.field.svg, '700 path segments')
})

test('ICON-EP-01 every allowed tag and paint keyword is accepted and stored canonically with explicit fill/stroke', async (t) => {
  const { draw, fields } = await iconWorld(t)
  const children = [
    '<path d="M4 4 L20 20"/>',
    '<circle cx="12.50" cy="1e1" r="5"/>',
    '<rect x="2" y="2" width="20" height="20" rx="3" ry="3" fill="none" stroke="currentColor" stroke-width="0"/>',
    '<line x1="0" y1="0" x2="24" y2="24" stroke-linecap="round" stroke-linejoin="bevel"/>',
    '<polyline points="1,1 5,5 9,1" fill-rule="evenodd"/>',
    '<polygon points="1 1 5 5 9 1" fill="currentColor" stroke="none"/>',
  ].join('')
  const out = accepted(await draw({ svg: '<?xml version="1.0" encoding="UTF-8"?>\n' + svg(children) }), 'all tags with a leading xml declaration')
  const icon = fields(ICON.defaultId).drawnIcon
  assert.deepEqual(Object.keys(icon).sort(), ['shapes', 'viewBox'])
  assert.deepEqual(icon.viewBox, [0, 0, 24, 24])
  assert.deepEqual(icon.shapes.map((s) => s.tag), ICON.tags)
  for (const shape of icon.shapes) {
    assert.deepEqual(Object.keys(shape).sort(), ['attrs', 'tag'], json(shape))
    const allowed = [...ICON.geometry[shape.tag], ...ICON.paint]
    for (const [name, value] of Object.entries(shape.attrs)) {
      assert.ok(allowed.includes(name), shape.tag + ' stores only geometry and paint attributes, not ' + name)
      assert.equal(typeof value, 'string', shape.tag + '.' + name + ' is a string')
    }
    assert.ok(['currentColor', 'none'].includes(shape.attrs.fill), shape.tag + ' fill explicit: ' + json(shape))
    assert.ok(['currentColor', 'none'].includes(shape.attrs.stroke), shape.tag + ' stroke explicit: ' + json(shape))
  }
  const [p, c, r, l, pl, pg] = icon.shapes
  assert.match(p.attrs.d, /^[MmLlHhVvCcSsQqTtAaZz0-9 .eE+-]+$/, 'path d re-serialised: ' + p.attrs.d)
  assert.deepEqual(p.attrs.d.match(/-?[\d.]+/g).map(Number), [4, 4, 20, 20], 'path d keeps its numbers')
  assert.deepEqual(c.attrs, { cx: '12.5', cy: '10', r: '5', fill: 'currentColor', stroke: 'none' }, 'canonical numbers and default paint')
  assert.deepEqual(r.attrs, { x: '2', y: '2', width: '20', height: '20', rx: '3', ry: '3', fill: 'none', stroke: 'currentColor', 'stroke-width': '0' })
  assert.deepEqual([l.attrs['stroke-linecap'], l.attrs['stroke-linejoin'], l.attrs.fill, l.attrs.stroke], ['round', 'bevel', 'currentColor', 'none'])
  assert.equal(pl.attrs['fill-rule'], 'evenodd')
  assert.deepEqual([pg.attrs.fill, pg.attrs.stroke], ['currentColor', 'none'])
  assert.deepEqual([out.projectId, out.color], [ICON.defaultId, null])
  for (const keyword of ['butt', 'square']) accepted(await draw({ svg: svg('<line x1="0" y1="0" x2="1" y2="1" stroke-linecap="' + keyword + '"/>') }), 'linecap ' + keyword)
  for (const keyword of ['miter', 'round']) accepted(await draw({ svg: svg('<line x1="0" y1="0" x2="1" y2="1" stroke-linejoin="' + keyword + '"/>') }), 'linejoin ' + keyword)
  accepted(await draw({ svg: svg(RECT.replace('/>', ' fill-rule="nonzero"/>')) }), 'fill-rule nonzero')
})

test('ICON-EP-02 root paint is inherited by children (explicit on each shape); a child overrides it', async (t) => {
  const { draw, fields } = await iconWorld(t)
  accepted(await draw({ svg: svg('<circle cx="12" cy="12" r="4"/><circle cx="6" cy="6" r="2" fill="currentColor" stroke="none"/>', ' fill="none" stroke="currentColor"') }), 'root paint')
  const [inherited, own] = fields(ICON.defaultId).drawnIcon.shapes
  assert.deepEqual([inherited.attrs.fill, inherited.attrs.stroke], ['none', 'currentColor'], 'inherited from root: ' + json(inherited))
  assert.deepEqual([own.attrs.fill, own.attrs.stroke], ['currentColor', 'none'], 'child overrides: ' + json(own))
})

test('ICON-DT-01 invalid_svg partitions: each refused with field svg, never echoed, nothing changed or published', async (t) => {
  const { draw, snap } = await iconWorld(t)
  accepted(await draw({ svg: svg(), color: 'mint' }), 'precondition: an existing drawing')
  const before = snap(ICON.defaultId)
  const cases = [
    ['script', svg(RECT + '<script>' + MARK + '</script>')],
    ['foreignObject', svg(RECT + '<foreignObject><div>' + MARK + '</div></foreignObject>')],
    ['animate', svg('<rect x="1" y="1" width="2" height="2"><animate attributeName="x" to="5"/></rect>')],
    ['animate sibling', svg(RECT + '<animate attributeName="x" to="5"/>')],
    ['g group', svg('<g>' + RECT + '</g>')],
    ['nested svg', svg(svg())],
    ['nested child', svg('<rect x="1" y="1" width="2" height="2"><rect x="1" y="1" width="2" height="2"/></rect>')],
    ['text element', svg('<text>' + MARK + '</text>')],
    ['use element', svg('<use href="#a"/>')],
    ['unknown element', svg('<ellipse cx="1" cy="1" rx="1" ry="1"/>')],
    ['style attr', svg('<rect x="1" y="1" width="2" height="2" style="fill:red"/>')],
    ['class attr', svg('<rect x="1" y="1" width="2" height="2" class="a"/>')],
    ['id attr', svg('<rect x="1" y="1" width="2" height="2" id="a"/>')],
    ['transform attr', svg('<rect x="1" y="1" width="2" height="2" transform="rotate(4)"/>')],
    ['root style', svg(RECT, ' style="color:red"')],
    ['root id', svg(RECT, ' id="a"')],
    ['onclick', svg('<rect x="1" y="1" width="2" height="2" onclick="alert(1)"/>')],
    ['root onload', svg(RECT, ' onload="alert(1)"')],
    ['href', svg('<path d="M0 0 L1 1" href="#a"/>')],
    ['xlink:href', svg('<path d="M0 0 L1 1" xlink:href="#a"/>', ' xmlns:xlink="http://www.w3.org/1999/xlink"')],
    ['fill url()', svg('<rect x="1" y="1" width="2" height="2" fill="url(#g)"/>')],
    ['stroke data:', svg('<rect x="1" y="1" width="2" height="2" stroke="data:image/png;base64,AAAA"/>')],
    ['DOCTYPE', '<!DOCTYPE svg>' + svg()],
    ['ENTITY', '<!DOCTYPE svg [<!ENTITY x "' + MARK + '">]>' + svg('<path d="M0 0 L1 1"/>&x;')],
    ['comment', svg(RECT + '<!-- ' + MARK + ' -->')],
    ['CDATA', svg(RECT + '<![CDATA[' + MARK + ']]>')],
    ['processing instruction in body', svg(RECT + '<?php echo 1 ?>')],
    ['text content', svg(RECT + MARK)],
    ['text after root', svg() + MARK],
    ['other namespace', '<svg xmlns="http://www.w3.org/1999/xhtml" viewBox="0 0 24 24">' + RECT + '</svg>'],
    ['prefixed element', svg('<x:rect xmlns:x="http://example.com" x="1" y="1" width="2" height="2"/>')],
    ['fill red', svg('<rect x="1" y="1" width="2" height="2" fill="red"/>')],
    ['fill #000', svg('<rect x="1" y="1" width="2" height="2" fill="#000"/>')],
    ['stroke blue', svg('<rect x="1" y="1" width="2" height="2" stroke="blue"/>')],
    ['root fill red', svg(RECT, ' fill="red"')],
    ['stroke-width negative', svg('<rect x="1" y="1" width="2" height="2" stroke-width="-1"/>')],
    ['stroke-width text', svg('<rect x="1" y="1" width="2" height="2" stroke-width="thick"/>')],
    ['linecap unknown', svg('<line x1="0" y1="0" x2="1" y2="1" stroke-linecap="triangle"/>')],
    ['linejoin unknown', svg('<line x1="0" y1="0" x2="1" y2="1" stroke-linejoin="arcs"/>')],
    ['fill-rule unknown', svg('<rect x="1" y="1" width="2" height="2" fill-rule="inherit"/>')],
    ['negative r', svg('<circle cx="1" cy="1" r="-1"/>')],
    ['negative width', svg('<rect x="1" y="1" width="-2" height="2"/>')],
    ['unknown attribute', svg('<rect x="1" y="1" width="2" height="2" opacity="0.5"/>')],
    ['malformed path', svg('<path d="M0 0 L1"/>')],
    ['path with letters', svg('<path d="M0 0 X1 1"/>')],
    ['path url', svg('<path d="url(#a)"/>')],
    ['unclosed tag', '<svg xmlns="' + ICON.ns + '" viewBox="0 0 24 24">' + RECT],
    ['unclosed child', svg('<rect x="1" y="1" width="2" height="2">')],
    ['second root', svg() + svg()],
    ['root not svg', '<path xmlns="' + ICON.ns + '" d="M0 0 L1 1"/>'],
    ['not xml', 'not an svg ' + MARK],
    ['empty', ''],
  ]
  for (const [label, text] of cases) {
    refusedIcon(await draw({ svg: text }), ICON.code.svg, ICON.field.svg, label)
    assert.deepEqual(snap(ICON.defaultId), before, label + ': drawing, colour, revisions unchanged and nothing published')
  }
  // svg: null is no longer an invalid_svg partition: it clears the drawing (task t_1b0af88f), see
  // tests/project-icon-clear.test.mjs (ICON-CLR-*), which also keeps every other non-string svg invalid_svg.
  for (const [label, value] of [['missing svg', undefined], ['number svg', 42], ['object svg', { svg: svg() }]]) {
    const out = await draw(value === undefined ? {} : { svg: value })
    assert.equal(out?.ok, false, label + ': ' + json(out))
    assert.equal(out.field, ICON.field.svg, label + ': field svg: ' + json(out))
    assert.deepEqual(snap(ICON.defaultId), before, label)
  }
})

test('ICON-DT-02 colour: the four keys accepted; case variants, other names, blank and null are invalid_color field color', async (t) => {
  const { draw, fields, snap } = await iconWorld(t)
  for (const color of ICON.colors) {
    const out = accepted(await draw({ svg: svg(), color }), color)
    assert.equal(out.color, color)
    assert.equal(fields(ICON.defaultId).iconColor, color)
  }
  const before = snap(ICON.defaultId)
  for (const color of ['Blue', 'MINT', 'red', '#3974ed', '', ' blue', null, 1, true, ['blue'], { color: 'blue' }]) {
    refusedIcon(await draw({ svg: svg(), color }), ICON.code.color, ICON.field.color, 'colour ' + json(color))
    assert.deepEqual(snap(ICON.defaultId), before, 'colour ' + json(color) + ' changes nothing')
  }
})

test('ICON-ST-01 state machine: first call without colour stores none; colour kept on replacement; revision +1 per success; a built-in pick over a drawing clears it and advances the revision; a pick without a drawing keeps it', async (t) => {
  const { w, draw, fields } = await iconWorld(t)
  assert.deepEqual(fields(ICON.defaultId), { drawnIcon: null, iconColor: null, iconRevision: 0 }, 'never drawn')
  const steps = [
    [{ svg: svg() }, null, 1, 'first call without colour'],
    [{ svg: svg(), color: 'violet' }, 'violet', 2, 'colour set'],
    [{ svg: svg('<circle cx="5" cy="5" r="2"/>') }, 'violet', 3, 'replacement without colour keeps it'],
    [{ svg: svg('<circle cx="5" cy="5" r="2"/>') }, 'violet', 4, 'identical drawing still bumps the revision'],
    [{ svg: svg(), color: 'amber' }, 'amber', 5, 'colour replaced'],
  ]
  for (const [args, color, revision, label] of steps) {
    const boardBefore = w.store.read().revision
    const out = accepted(await draw(args), label)
    assert.deepEqual([out.projectId, out.revision, out.color], [ICON.defaultId, revision, color], label + ': ' + json(out))
    const now = fields(ICON.defaultId)
    assert.deepEqual([now.iconColor, now.iconRevision], [color, revision], label)
    assert.ok(now.drawnIcon && Array.isArray(now.drawnIcon.shapes), label + ': drawing stored')
    assert.ok(w.store.read().revision > boardBefore, label + ': board revision moves')
  }
  assert.equal(fields(ICON.defaultId).drawnIcon.shapes[0].tag, 'rect', 'the last drawing replaced the previous one')
  assert.equal(fields(ICON.defaultId).drawnIcon.shapes.length, 1)
  const pick = (icon) => answer(() => w.service.setProjectIcon({ projectId: ICON.defaultId, icon }))
  // Owner built-in pick over a drawing (even the same built-in id as now) clears the drawing and the colour and takes
  // the next revision (5 -> 6).
  const picked = await pick(w.entry(ICON.defaultId).icon)
  assert.equal(picked?.ok, true, 'same built-in pick: ' + json(picked))
  assert.deepEqual(fields(ICON.defaultId), { drawnIcon: null, iconColor: null, iconRevision: 6 }, 'same built-in id clears drawnIcon and iconColor and advances the revision by one')
  assert.deepEqual([w.entry(ICON.defaultId).drawnIcon, w.entry(ICON.defaultId).iconColor, w.entry(ICON.defaultId).iconRevision], [null, null, 6], 'view entry cleared at the advanced revision')
  // A pick with no drawing left keeps the revision.
  assert.equal((await pick(ICON.otherBuiltIn))?.ok, true)
  assert.deepEqual(fields(ICON.defaultId), { drawnIcon: null, iconColor: null, iconRevision: 6 }, 'pick without a drawing keeps the revision')
  const after = accepted(await draw({ svg: svg() }), 'draw after pick')
  assert.deepEqual([after.revision, after.color], [7, null], 'the next drawing takes clear + 1; colour not resurrected: ' + json(after))
  assert.equal(accepted(await draw({ svg: svg(), color: 'blue' }), 'colour again').revision, 8)
  const otherPick = await pick(ICON.builtIn)
  assert.equal(otherPick?.ok, true, json(otherPick))
  assert.deepEqual([fields(ICON.defaultId).drawnIcon, fields(ICON.defaultId).iconColor, fields(ICON.defaultId).iconRevision, w.entry(ICON.defaultId).icon], [null, null, 9, ICON.builtIn], 'a different built-in clears too, at the next revision')
  assert.equal(accepted(await draw({ svg: svg() }), 'after second pick').revision, 10)
})

test('ICON-ST-02 a built-in pick on a Project that never had a drawing keeps iconRevision absent', async (t) => {
  const { w } = await iconWorld(t)
  const a = await newProject(w, 'pick never drawn')
  for (const icon of [ICON.builtIn, ICON.otherBuiltIn]) {
    const out = await answer(() => w.service.setProjectIcon({ projectId: a.id, icon }))
    assert.equal(out?.ok, true, icon + ': ' + json(out))
    const stored = w.stored(a.id)
    assert.equal(stored.icon, icon)
    assert.equal(Object.hasOwn(stored, 'iconRevision'), false, icon + ': iconRevision stays absent: ' + json(stored))
    assert.deepEqual([stored.drawnIcon ?? null, stored.iconColor ?? null], [null, null])
    assert.equal(w.entry(a.id).iconRevision, 0, 'view reads 0 when never set')
  }
})

test('ICON-DT-03 permissions: Project role only its own bound Project; main only while it is the manager session; deletion claim forbidden', async (t) => {
  const { w, main, draw, fields, snap } = await iconWorld(t)
  const a = await newProject(w, 'perm a')
  const b = await newProject(w, 'perm b')
  const ok = accepted(await draw({ svg: svg(), color: 'mint' }, a.scope, a.sessionId), 'own Project, own session')
  assert.deepEqual([ok.projectId, ok.revision, ok.color], [a.id, 1, 'mint'])
  assert.equal(fields(a.id).iconColor, 'mint')
  assert.deepEqual(fields(ICON.defaultId), { drawnIcon: null, iconColor: null, iconRevision: 0 }, 'Default untouched by a Project drawing')
  const snaps = () => [snap(a.id), snap(b.id), snap(ICON.defaultId)]
  const before = snaps()
  const forbiddenCases = [
    ['Project role, foreign session id', a.scope, 'session-fishball-project-not-a'],
    ['Project role, another Project\'s session', a.scope, b.sessionId],
    ['Project role, scope of B with A\'s session', b.scope, a.sessionId],
    ['Project role, main session', a.scope, PS1_MAIN],
    ['Project role, no session id', a.scope, undefined],
    ['Project role, empty session id', a.scope, ''],
    ['missing Project', projectScopeOf({ role: 'project', projectId: 'p_fbtest_missing' }), a.sessionId],
    ['main, a Project session id', main, a.sessionId],
    ['main, stale manager id', main, 'session-fbtest-not-main'],
    ['main, no session id', main, undefined],
  ]
  for (const [label, scope, sessionId] of forbiddenCases) {
    refusedIcon(await draw({ svg: svg(), color: 'blue' }, scope, sessionId), ICON.code.forbidden, undefined, label)
    assert.deepEqual(snaps(), before, label + ': nothing changed or published')
  }
  accepted(await draw({ svg: svg() }, main, PS1_MAIN), 'main while it is the manager')
  // The manager session moves on (main cleared): the old id is forbidden, the new one writes.
  const nextMain = 'session-fbtest-icon-main-next'
  w.core.setMain(nextMain)
  const mainBefore = snap(ICON.defaultId)
  refusedIcon(await draw({ svg: svg() }, main, PS1_MAIN), ICON.code.forbidden, undefined, 'main, the previous manager id')
  assert.deepEqual(snap(ICON.defaultId), mainBefore)
  assert.equal(accepted(await draw({ svg: svg() }, main, nextMain), 'main, current manager id').revision, 2)
  // A Project claimed by a deletion is forbidden (the claim is held at projectSessions.archive).
  const preview = await w.service.deleteProject({ id: b.id })
  const token = preview?.preview?.confirm_token ?? preview?.confirm_token
  assert.equal(typeof token, 'string', 'precondition: delete preview: ' + json(preview))
  w.core.ps1.archive = [{ action: 'wait' }]
  const deleting = w.service.deleteProject({ id: b.id, confirm_token: token })
  deleting.catch(() => {})
  assert.ok(await until(() => w.calls().archive.length >= 1 && Boolean(w.store.read().deletion), 5_000, 10), 'precondition: deletion claim held')
  const claimed = snap(b.id)
  refusedIcon(await draw({ svg: svg() }, b.scope, b.sessionId), ICON.code.forbidden, undefined, 'claimed by a deletion')
  assert.deepEqual(snap(b.id), claimed, 'claimed Project unchanged')
  w.release()
  await deleting
  refusedIcon(await draw({ svg: svg() }, b.scope, b.sessionId), ICON.code.forbidden, undefined, 'deleted Project')
})

test('ICON-DT-04 refusal precedence: an invalid SVG or colour is refused even for a forbidden caller without writing; a refused call leaves revisions unchanged', async (t) => {
  const { w, main, draw, snap } = await iconWorld(t)
  accepted(await draw({ svg: svg(), color: 'blue' }), 'precondition')
  const before = snap(ICON.defaultId)
  for (const [label, args, sessionId] of [
    ['bad svg, forbidden caller', { svg: svg('<script/>') }, 'session-fbtest-other'],
    ['bad colour, forbidden caller', { svg: svg(), color: 'red' }, 'session-fbtest-other'],
    ['too large, good caller', { svg: svg(RECT + ' '.repeat(ICON.maxBytes)) }, PS1_MAIN],
  ]) {
    const out = await draw(args, main, sessionId)
    assert.equal(out?.ok, false, label + ': ' + json(out))
    assert.ok(Object.values(ICON.code).includes(out.code), label + ': a documented code: ' + json(out))
    assert.deepEqual(snap(ICON.defaultId), before, label)
  }
  assert.equal(w.entry(ICON.defaultId).iconRevision, 1)
})

test('ICON-DT-05 storage failure is write_failed and changes nothing', async (t) => {
  const domain = memoryDomain()
  const gate = { fail: false }
  const set = domain.domain.global.set
  domain.domain.global.set = async (next) => { if (gate.fail) throw Object.assign(new Error('fbtest disk full'), { code: 'ENOSPC' }); return set(next) }
  const { draw, snap } = await iconWorld(t, { domain })
  accepted(await draw({ svg: svg(), color: 'mint' }), 'precondition: a stored drawing')
  const before = snap(ICON.defaultId)
  gate.fail = true
  refusedIcon(await draw({ svg: svg('<circle cx="1" cy="1" r="1"/>'), color: 'blue' }), ICON.code.write, undefined, 'write failure')
  assert.deepEqual(snap(ICON.defaultId), before, 'write failure changes nothing and publishes nothing')
  assert.equal(domain.doc().projects.find((p) => p.id === ICON.defaultId).iconColor, 'mint', 'stored document unchanged')
})

test('ICON-PER-01 persistence: the canonical fields survive a cold reopen of the store; legacy records read null/null/0', async (t) => {
  const legacy = { id: 'p_fbtest_legacy_icon', name: 'fbtest legacy icon', parent_project_id: null }
  const base = emptyDoc()
  const domain = memoryDomain({ ...base, projects: [...base.projects, legacy] })
  const first = await iconWorld(t, { domain })
  for (const id of [ICON.defaultId, legacy.id]) {
    const entry = first.w.entry(id)
    assert.deepEqual([entry.drawnIcon, entry.iconColor, entry.iconRevision], [null, null, 0], id + ': legacy/never drawn reads null, null, 0: ' + json(entry))
  }
  accepted(await first.draw({ svg: svg('<circle cx="12" cy="12" r="4"/>'), color: 'violet' }), 'draw')
  accepted(await first.draw({ svg: svg('<circle cx="12" cy="12" r="5"/>') }), 'replace')
  const stored = clone(first.fields(ICON.defaultId))
  assert.deepEqual([stored.iconColor, stored.iconRevision], ['violet', 2])
  const viewed = first.w.entry(ICON.defaultId)
  assert.deepEqual([viewed.drawnIcon, viewed.iconColor, viewed.iconRevision], [stored.drawnIcon, 'violet', 2], 'view exposes the stored fields')
  const cold = await openPs1(t, { domain })
  const reread = cold.stored(ICON.defaultId)
  assert.deepEqual([reread.drawnIcon, reread.iconColor, reread.iconRevision], [stored.drawnIcon, 'violet', 2], 'reopened store keeps the fields')
  const entry = cold.entry(ICON.defaultId)
  assert.deepEqual([entry.drawnIcon, entry.iconColor, entry.iconRevision], [stored.drawnIcon, 'violet', 2], 'reopened view')
  assert.deepEqual(entry.drawnIcon.shapes, [{ tag: 'circle', attrs: { cx: '12', cy: '12', r: '5', fill: 'currentColor', stroke: 'none' } }])
  // A subsequent drawing continues the revision after the restart.
  const out = await answer(() => cold.service.setDrawnProjectIcon({ svg: svg() }, projectScopeOf({ role: 'main', sessionId: PS1_MAIN }), PS1_MAIN))
  assert.deepEqual([out?.ok, out?.revision, out?.color], [true, 3, 'violet'], json(out))
})

test('ICON-FOR-01 assertForest accepts a canonical drawing and refuses hand-corrupted records', () => {
  const icon = { viewBox: [0, 0, 24, 24], shapes: [{ tag: 'circle', attrs: { cx: '12', cy: '12', r: '4', fill: 'currentColor', stroke: 'none' } }] }
  const docWith = (fields) => {
    const doc = emptyDoc()
    return { ...doc, projects: doc.projects.map((p) => (p.id === ICON.defaultId ? { ...p, ...fields } : p)) }
  }
  assert.doesNotThrow(() => assertForest(docWith({ drawnIcon: icon, iconColor: 'blue', iconRevision: 1 })), 'valid canonical record')
  assert.doesNotThrow(() => assertForest(docWith({ drawnIcon: icon, iconRevision: 3 })), 'valid without a colour')
  assert.doesNotThrow(() => assertForest(docWith({})), 'legacy record without the fields')
  const shapeWith = (shape) => ({ ...icon, shapes: [shape] })
  const corrupt = [
    ['script tag', { drawnIcon: shapeWith({ tag: 'script', attrs: { fill: 'none', stroke: 'none' } }), iconRevision: 1 }],
    ['g tag', { drawnIcon: shapeWith({ tag: 'g', attrs: { fill: 'none', stroke: 'none' } }), iconRevision: 1 }],
    ['unknown attr onclick', { drawnIcon: shapeWith({ tag: 'circle', attrs: { ...icon.shapes[0].attrs, onclick: 'alert(1)' } }), iconRevision: 1 }],
    ['style attr', { drawnIcon: shapeWith({ tag: 'circle', attrs: { ...icon.shapes[0].attrs, style: 'x' } }), iconRevision: 1 }],
    ['fill red', { drawnIcon: shapeWith({ tag: 'circle', attrs: { ...icon.shapes[0].attrs, fill: 'red' } }), iconRevision: 1 }],
    ['fill url()', { drawnIcon: shapeWith({ tag: 'circle', attrs: { ...icon.shapes[0].attrs, fill: 'url(#a)' } }), iconRevision: 1 }],
    ['iconColor red', { drawnIcon: icon, iconColor: 'red', iconRevision: 1 }],
    ['iconColor without drawnIcon', { iconColor: 'blue', iconRevision: 1 }],
    ['non-square viewBox', { drawnIcon: { ...icon, viewBox: [0, 0, 24, 12] }, iconRevision: 1 }],
    ['no shapes', { drawnIcon: { ...icon, shapes: [] }, iconRevision: 1 }],
  ]
  for (const [label, fields] of corrupt) assert.throws(() => assertForest(docWith(fields)), undefined, label + ' is refused')
})

test('ICON-TOOL-01 projectEntries mounts set_project_icon {svg, color?} for main and Project roles, never for task roles', () => {
  const agent = { id: 'fbtest-agent', session: { id: 'session-fbtest-agent' } }
  const service = {}
  for (const [label, identity] of [['main', { role: 'main', sessionId: 'session-fbtest-agent' }], ['project', { role: 'project', projectId: 'p_fbtest_one', sessionId: 'session-fbtest-agent' }]]) {
    const tool = projectEntries({ service, agent, identity }).find((entry) => entry.name === ICON.tool)
    assert.ok(tool, label + ' mounts ' + ICON.tool)
    const props = tool.parameters?.properties ?? tool.parameters
    assert.deepEqual(Object.keys(props ?? {}).sort(), ['color', 'svg'], label + ' fields')
    assert.ok(!(tool.parameters?.required ?? []).includes('color'), label + ': color optional')
  }
  for (const [label, identity] of [['task', { role: 'task', sessionId: 'x', taskId: 't_1' }], ['task with projectId', { role: 'task', sessionId: 'x', taskId: 't_1', projectId: 'p_fbtest_one' }], ['none', undefined]]) {
    const names = projectEntries({ service, agent, identity }).map((entry) => entry.name)
    assert.ok(!names.includes(ICON.tool), label + ' never mounts ' + ICON.tool)
  }
})

test('ICON-TOOL-02 the tool refuses a foreign agent forbidden before the service; passes the trusted scope and the agent\'s own session id', async () => {
  const calls = []
  const service = { async setDrawnProjectIcon(...args) { calls.push(clone(args)); return { ok: true, projectId: args[1].projectId, revision: 1, color: null } } }
  const agent = { id: 'fbtest-agent', session: { id: 'session-fbtest-own' } }
  for (const [identity, projectId] of [[{ role: 'main', sessionId: 'session-fbtest-own' }, ICON.defaultId], [{ role: 'project', projectId: 'p_fbtest_one' }, 'p_fbtest_one']]) {
    const tool = projectEntries({ service, agent, identity }).find((entry) => entry.name === ICON.tool)
    for (const exec of [{ agent: { id: 'fbtest-other', session: { id: 'session-fbtest-own' } } }, {}, undefined]) {
      const out = await tool.execute({ svg: svg() }, exec)
      assert.deepEqual([out?.ok, out?.code], [false, ICON.code.forbidden], 'foreign caller: ' + json(out))
    }
    assert.equal(calls.length, 0, 'a foreign caller never reaches the service')
    const out = await tool.execute({ svg: svg(), color: 'mint' }, { agent })
    assert.equal(out?.ok, true, json(out))
    const [args, scope, sessionId] = calls.pop()
    assert.deepEqual([args.svg, args.color, scope.projectId, sessionId], [svg(), 'mint', projectId, 'session-fbtest-own'])
  }
})

test('ICON-TOOL-03 end to end through the Project tool: own Project ok; another agent forbidden; response never echoes the SVG', async (t) => {
  const { w, fields, snap } = await iconWorld(t)
  const a = await newProject(w, 'tool a')
  const agent = { id: 'fbtest-project-agent', session: { id: a.sessionId } }
  const tool = projectEntries({ service: w.service, agent, identity: { role: 'project', projectId: a.id, sessionId: a.sessionId } }).find((entry) => entry.name === ICON.tool)
  const out = await tool.execute({ svg: svg(), color: 'amber' }, { agent })
  assert.deepEqual([out?.ok, out?.projectId, out?.revision, out?.color], [true, a.id, 1, 'amber'], json(out))
  assert.equal(fields(a.id).iconColor, 'amber')
  const before = snap(a.id)
  const foreign = await tool.execute({ svg: svg() }, { agent: { id: 'fbtest-intruder', session: { id: a.sessionId } } })
  refusedIcon(foreign, ICON.code.forbidden, undefined, 'foreign agent')
  refusedIcon(await tool.execute({ svg: svg('<script>' + MARK + '</script>') }, { agent }), ICON.code.svg, ICON.field.svg, 'tool invalid svg')
  refusedIcon(await tool.execute({ svg: svg(), color: 'red' }, { agent }), ICON.code.color, ICON.field.color, 'tool invalid colour')
  assert.deepEqual(snap(a.id), before)
  // A stale Project session agent (another session id) is forbidden even with the right agent object.
  const staleAgent = { id: 'fbtest-stale-agent', session: { id: 'session-fishball-project-stale' } }
  const stale = projectEntries({ service: w.service, agent: staleAgent, identity: { role: 'project', projectId: a.id } }).find((entry) => entry.name === ICON.tool)
  refusedIcon(await stale.execute({ svg: svg() }, { agent: staleAgent }), ICON.code.forbidden, undefined, 'setup agent of a session no longer bound')
  assert.deepEqual(snap(a.id), before)
})
