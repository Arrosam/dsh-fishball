// C5 set_project_icon / start-path rows (docs/project-icon.md; the lead's C5 requirements), over the board's real store
// and service (tests/ps1/world.mjs): taskboard_project start clears the self-drawn icon (decision table over
// legacy/started x icon given/same/different x drawing present/absent), the XML declaration grammar (boundary and
// partition rows), the unknown-argument refusal and its precedence over SVG validation, and the shared 512 cap on
// path segments plus polyline/polygon points. Written from the requirements only.
import assert from 'node:assert/strict'
import path from 'node:path'
import test from 'node:test'
import { importBound } from 'fishball-test-helpers/bind'
import { answer } from './v4-support.mjs'
import { PS1_BRIEF, PS1_MAIN, clone, domainWithProjects, json, openPs1 } from './ps1/world.mjs'

const { projectEntries, projectScopeOf } = await importBound(path.join(import.meta.dirname, '..', 'src', 'project-entries.js'))

const C5 = Object.freeze({
  tool: 'set_project_icon', defaultId: 'p_default', ns: 'http://www.w3.org/2000/svg', cap: 512, many: 4000,
  code: Object.freeze({ svg: 'invalid_svg', input: 'invalid-input' }),
  builtIns: Object.freeze(['folder', 'flag', 'rocket', 'book', 'wrench', 'flask']),
})
const RECT = '<rect x="2" y="2" width="20" height="20"/>'
const svg = (children = RECT) => '<svg xmlns="' + C5.ns + '" viewBox="0 0 24 24">' + children + '</svg>'
const pathOf = (count) => '<path d="M0 0' + ' L1 1'.repeat(count - 1) + '"/>'
// Single-digit pairs keep 4000 points under the 16384-byte size gate, so the cap (not too_large) is what refuses them.
const pointsOf = (count) => Array.from({ length: count }, (_, i) => (i % 10) + ',' + ((i * 7) % 10)).join(' ')
const poly = (tag, count) => '<' + tag + ' points="' + pointsOf(count) + '"/>'
const CANONICAL = Object.freeze({ viewBox: [0, 0, 24, 24], shapes: [{ tag: 'circle', attrs: { cx: '12', cy: '12', r: '4', fill: 'currentColor', stroke: 'none' } }] })

let counter = 0
const main = projectScopeOf({ role: 'main', sessionId: PS1_MAIN })
async function world(t, options) {
  const w = await openPs1(t, options)
  const draw = (args, scope = main, sessionId = PS1_MAIN) => answer(() => w.service.setDrawnProjectIcon(args, scope, sessionId))
  const fields = (id) => { const p = w.stored(id); return { icon: p?.icon, drawnIcon: p?.drawnIcon ?? null, iconColor: p?.iconColor ?? null, iconRevision: p?.iconRevision ?? null } }
  return { w, draw, fields }
}
function ok(out, label) { assert.equal(out?.ok, true, label + ': accepted: ' + json(out)); return out }
function refusal(out, code, field, label) {
  assert.equal(out?.ok, false, label + ': refused: ' + json(out))
  assert.equal(out.code, code, label + ': code: ' + json(out))
  if (field !== undefined) assert.equal(out.field, field, label + ': field: ' + json(out))
}
/** A started (non-legacy) Project with its bound Project session. */
async function started(w, label) {
  const out = await w.create('fbtest c5 ' + label + ' ' + (++counter))
  assert.equal(out?.ok, true, 'precondition: created: ' + json(out))
  const p = w.stored(out.project.id)
  assert.ok(p.projectSessionId, 'precondition: started Project has a session')
  return { id: p.id, sessionId: p.projectSessionId, scope: projectScopeOf({ role: 'project', projectId: p.id }) }
}

// ---- 2) start path clears the self-drawn icon ----

test('C5-START-DT-01 start on a started Project with its current built-in icon: clears drawing+colour at revision +1; without a drawing writes nothing', async (t) => {
  const { w, draw, fields } = await world(t)
  const a = await started(w, 'same icon')
  const icon = fields(a.id).icon
  assert.ok(C5.builtIns.includes(icon), 'precondition: a built-in icon ' + icon)
  // No drawing yet: the same call writes nothing.
  const rev0 = w.store.read().revision
  const before = clone(w.stored(a.id))
  ok(await w.start({ id: a.id, icon }), 'start same icon, no drawing')
  assert.deepEqual(clone(w.stored(a.id)), before, 'no drawing: the Project record is unchanged')
  assert.equal(Object.hasOwn(w.stored(a.id), 'iconRevision'), false, 'no drawing: iconRevision stays absent')
  assert.equal(w.store.read().revision, rev0, 'no drawing: nothing is written')
  // With a drawing and colour: cleared, revision +1.
  const drawn = ok(await draw({ svg: svg(), color: 'violet' }, a.scope, a.sessionId), 'precondition draw')
  assert.deepEqual([fields(a.id).iconColor, fields(a.id).iconRevision], ['violet', drawn.revision])
  ok(await w.start({ id: a.id, icon }), 'start same icon over a drawing')
  const after = w.stored(a.id)
  assert.equal(Object.hasOwn(after, 'drawnIcon') && after.drawnIcon !== null, false, 'drawnIcon removed: ' + json(after))
  assert.equal(Object.hasOwn(after, 'iconColor') && after.iconColor !== null, false, 'iconColor removed: ' + json(after))
  assert.equal(after.iconRevision, drawn.revision + 1, 'iconRevision advances by one')
  assert.equal(after.icon, icon, 'built-in icon kept')
  // Repeating it (no drawing left) writes nothing and keeps the revision.
  const rev1 = w.store.read().revision
  ok(await w.start({ id: a.id, icon }), 'repeat')
  assert.equal(w.stored(a.id).iconRevision, drawn.revision + 1, 'repeat keeps the revision')
  assert.equal(w.store.read().revision, rev1, 'repeat writes nothing')
})

test('C5-START-DT-02 start on a started Project with a different built-in icon changes the icon and clears the drawing at revision +1', async (t) => {
  const { w, draw, fields } = await world(t)
  const a = await started(w, 'other icon')
  const icon = fields(a.id).icon
  const other = C5.builtIns.find((x) => x !== icon)
  const drawn = ok(await draw({ svg: svg(), color: 'amber' }, a.scope, a.sessionId), 'precondition draw')
  ok(await w.start({ id: a.id, icon: other }), 'start with another icon')
  assert.deepEqual(fields(a.id), { icon: other, drawnIcon: null, iconColor: null, iconRevision: drawn.revision + 1 }, 'icon changed, drawing and colour cleared, revision +1')
  const entry = w.entry(a.id)
  assert.deepEqual([entry.icon, entry.drawnIcon, entry.iconColor, entry.iconRevision], [other, null, null, drawn.revision + 1], 'board view entry: ' + json(entry))
})

test('C5-START-DT-03 legacy Project with a drawing: start with brief + icon clears it at revision +1; start with brief and no icon keeps it', async (t) => {
  const legacy = (id) => ({ id, name: 'fbtest c5 legacy ' + id, parent_project_id: null, drawnIcon: CANONICAL, iconColor: 'blue', iconRevision: 4 })
  const withIcon = legacy('p_fbtest_c5_legacy_icon')
  const noIcon = legacy('p_fbtest_c5_legacy_noicon')
  const { w, fields } = await world(t, { domain: domainWithProjects([withIcon, noIcon]) })
  assert.deepEqual([fields(withIcon.id).iconColor, fields(withIcon.id).iconRevision], ['blue', 4], 'precondition: seeded drawing')
  ok(await w.start({ id: withIcon.id, ...PS1_BRIEF, icon: 'book' }, { requestId: 'fbtest-c5-legacy-icon' }), 'legacy start with icon')
  assert.deepEqual(fields(withIcon.id), { icon: 'book', drawnIcon: null, iconColor: null, iconRevision: 5 }, 'legacy with icon: drawing and colour cleared, revision +1')
  ok(await w.start({ id: noIcon.id, ...PS1_BRIEF }, { requestId: 'fbtest-c5-legacy-noicon' }), 'legacy start without icon')
  const kept = fields(noIcon.id)
  assert.deepEqual([kept.drawnIcon, kept.iconColor, kept.iconRevision], [CANONICAL, 'blue', 4], 'legacy without icon keeps its drawing: ' + json(kept))
  assert.ok(w.stored(noIcon.id).projectSessionId, 'legacy without icon was started')
})

// ---- 4) XML declaration grammar ----

const DECL_OK = Object.freeze([
  ['version only', '<?xml version="1.0"?>'],
  ['single quotes', "<?xml version='1.0'?>"],
  ['version 1.1', '<?xml version="1.1"?>'],
  ['version 1.10', '<?xml version="1.10"?>'],
  ['encoding', '<?xml version="1.0" encoding="UTF-8"?>'],
  ['encoding with dash/dot/underscore', "<?xml version='1.0' encoding='ISO-8859-1'?>"],
  ['standalone yes', '<?xml version="1.0" standalone="yes"?>'],
  ['standalone no', "<?xml version='1.0' standalone='no'?>"],
  ['all three in order', '<?xml version="1.0" encoding="utf-8" standalone="yes"?>'],
  ['mixed quotes per attribute', '<?xml version="1.0" encoding=\'UTF-8\' standalone="no"?>'],
  ['whitespace before ?>', '<?xml version="1.0" encoding="UTF-8"   ?>'],
  ['newline/tab separators', '<?xml\tversion="1.0"\n encoding="UTF-8"\r\n standalone="yes"\n?>'],
  ['leading whitespace before the declaration', ' \n\t<?xml version="1.0"?>'],
])
const DECL_BAD = Object.freeze([
  ['empty <?xml?>', '<?xml?>'],
  ['<?xml ?>', '<?xml ?>'],
  ['unknown attribute only', '<?xml foo="1"?>'],
  ['encoding before version', '<?xml encoding="UTF-8" version="1.0"?>'],
  ['standalone before encoding', '<?xml version="1.0" standalone="yes" encoding="UTF-8"?>'],
  ['standalone maybe', '<?xml version="1.0" standalone="maybe"?>'],
  ['standalone YES', '<?xml version="1.0" standalone="YES"?>'],
  ['version 2.0', '<?xml version="2.0"?>'],
  ['version 1.', '<?xml version="1."?>'],
  ['version 1', '<?xml version="1"?>'],
  ['version 1.0a', '<?xml version="1.0a"?>'],
  ['duplicated version', '<?xml version="1.0" version="1.0"?>'],
  ['duplicated encoding', '<?xml version="1.0" encoding="UTF-8" encoding="UTF-8"?>'],
  ['duplicated standalone', '<?xml version="1.0" standalone="no" standalone="no"?>'],
  ['extra attribute', '<?xml version="1.0" foo="bar"?>'],
  ['extra attribute after standalone', '<?xml version="1.0" encoding="UTF-8" standalone="yes" x="1"?>'],
  ['mismatched quotes', '<?xml version="1.0\'?>'],
  ['unquoted version', '<?xml version=1.0?>'],
  ['no space before version', '<?xmlversion="1.0"?>'],
  ['no space between attributes', '<?xml version="1.0"encoding="UTF-8"?>'],
  ['encoding name starting with a digit', '<?xml version="1.0" encoding="8859"?>'],
  ['empty encoding', '<?xml version="1.0" encoding=""?>'],
  ['upper-case XML target', '<?XML version="1.0"?>'],
  ['unterminated', '<?xml version="1.0"'],
  ['two declarations', '<?xml version="1.0"?><?xml version="1.0"?>'],
])

test('C5-XML-EP-01 XML declarations in their own grammar are accepted (single or double quotes, optional encoding/standalone in order, whitespace)', async (t) => {
  const { draw } = await world(t)
  const errors = []
  for (const [label, decl] of DECL_OK) { const out = await draw({ svg: decl + svg() }); if (out?.ok !== true) errors.push(label + ' ' + json(decl) + ' -> ' + json(out)) }
  assert.deepEqual(errors, [], 'valid declarations refused')
})

test('C5-XML-DT-01 malformed or misplaced XML declarations are invalid_svg field svg and change nothing', async (t) => {
  const { draw, fields } = await world(t)
  const first = ok(await draw({ svg: svg(), color: 'mint' }), 'precondition drawing')
  const before = clone(fields(C5.defaultId))
  const errors = []
  const rows = [...DECL_BAD.map(([label, decl]) => [label, decl + svg()]), ['declaration after the svg', svg() + '<?xml version="1.0"?>'], ['declaration inside the svg', svg('<?xml version="1.0"?>' + RECT)], ['text before the declaration', 'x<?xml version="1.0"?>' + svg()]]
  for (const [label, text] of rows) {
    const out = await draw({ svg: text })
    if (out?.ok !== false || out.code !== C5.code.svg || out.field !== 'svg') errors.push(label + ' ' + json(text.slice(0, 80)) + ' -> ' + json(out))
  }
  assert.deepEqual(errors, [], 'declarations not refused invalid_svg')
  assert.deepEqual(clone(fields(C5.defaultId)), before, 'refusals change nothing (revision ' + first.revision + ')')
})

test('C5-XML-EP-02 XML Eq allows whitespace around = (version = "1.0")', async (t) => {
  const { draw } = await world(t)
  ok(await draw({ svg: '<?xml version = "1.0" encoding ="UTF-8" standalone= "no"?>' + svg() }), 'Eq with whitespace')
})

// ---- 5) unknown argument ----

test('C5-ARG-DT-01 an argument other than svg/color is invalid-input with field = that argument, before SVG validation; nothing changes', async (t) => {
  const { w, fields } = await world(t)
  const agent = { id: 'fbtest-c5-main-agent', session: { id: PS1_MAIN } }
  const tool = projectEntries({ service: w.service, agent, identity: { role: 'main', sessionId: PS1_MAIN } }).find((e) => e.name === C5.tool)
  assert.ok(tool, 'main mounts ' + C5.tool)
  ok(await tool.execute({ svg: svg(), color: 'blue' }, { agent }), 'precondition drawing through the tool')
  const before = clone(fields(C5.defaultId))
  const rev = w.store.read().revision
  const rows = [
    ['valid svg + foo', { svg: svg(), foo: 1 }, 'foo'],
    ['valid svg + colour + projectId', { svg: svg(), color: 'mint', projectId: 'p_default' }, 'projectId'],
    ['invalid svg + extra', { svg: svg('<script/>'), extra: true }, 'extra'],
    ['too large svg + extra', { svg: svg(RECT + ' '.repeat(20000)), extra: 'x' }, 'extra'],
    ['invalid colour + extra', { svg: svg(), color: 'red', extra: null }, 'extra'],
    ['missing svg + extra', { extra: 'x' }, 'extra'],
  ]
  for (const [label, args, field] of rows) {
    refusal(await tool.execute(args, { agent }), C5.code.input, field, label)
    assert.deepEqual(clone(fields(C5.defaultId)), before, label + ': nothing changes')
    assert.equal(w.store.read().revision, rev, label + ': nothing written')
  }
})

// ---- 6) shared 512 cap over path segments and polyline/polygon points ----

test('C5-CAP-BVA-01 polyline/polygon points count toward the 512 cap shared with path segments', async (t) => {
  const { draw, fields } = await world(t)
  const errors = []
  const expect = async (label, children, accepted) => {
    const out = await draw({ svg: svg(children) })
    if (accepted ? out?.ok !== true : !(out?.ok === false && out.code === C5.code.svg && out.field === 'svg')) errors.push(label + ' expected ' + (accepted ? 'accepted' : 'invalid_svg') + ' -> ' + json(out))
  }
  await expect('polygon 512 points', poly('polygon', C5.cap), true)
  await expect('polyline 512 points', poly('polyline', C5.cap), true)
  await expect('polygon 513 points', poly('polygon', C5.cap + 1), false)
  await expect('polyline 513 points', poly('polyline', C5.cap + 1), false)
  assert.ok(Buffer.byteLength(svg(poly('polygon', C5.many))) <= 16384, 'precondition: 4000 points within the size gate')
  await expect('polygon 4000 points', poly('polygon', C5.many), false)
  await expect('two polygons 256 + 256', poly('polygon', 256) + poly('polygon', 256), true)
  await expect('two polygons 256 + 257', poly('polygon', 256) + poly('polygon', 257), false)
  await expect('path 256 segments + polygon 256 points', pathOf(256) + poly('polygon', 256), true)
  await expect('path 256 segments + polyline 257 points', pathOf(256) + poly('polyline', 257), false)
  await expect('path 1 segment + polygon 512 points', pathOf(1) + poly('polygon', C5.cap), false)
  assert.deepEqual(errors, [], 'cap violations')
  const p = fields(C5.defaultId).drawnIcon?.shapes?.[0]
  assert.ok(p, 'an accepted drawing is stored')
})