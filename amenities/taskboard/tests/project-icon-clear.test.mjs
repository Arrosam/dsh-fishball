// set_project_icon svg: null clears the self-drawn icon (docs/project-icon.md "Tool" and "Clearing (versioned)", the lead's
// clear requirements), black-box from the requirements only. Service rows run over the board's real store and service
// (tests/ps1/world.mjs): the clear's state transitions (never drawn -> no-op; drawn -> clear -> draw; drawn + colour ->
// clear), revision boundaries, the svg (null/absent/string/other) x color (absent/valid/invalid/null) decision table,
// the non-null svg partitions that stay invalid_svg, unknown-argument precedence and the permission table. Main's
// published value is read through mainIconOf (the board's change hook value); one booted-DSH row checks the
// fishballInstance.mainIcon.set calls through the mainIcon fake core (./project-icon-core.mjs).
import assert from 'node:assert/strict'
import fs from 'node:fs'
import os from 'node:os'
import path from 'node:path'
import { after, test } from 'node:test'
import { bootWorld, newHome, removeHome } from 'fishball-test-helpers/dsh-world'
import { importBound } from 'fishball-test-helpers/bind'
import { sleep, until } from 'fishball-test-helpers/wait'
import { answer } from './v4-support.mjs'
import { PS1_MAIN, clone, json, memoryDomain, openPs1 } from './ps1/world.mjs'
import { FAKE_CORE, WAIT } from './system/constants.mjs'
import { Taskboard, worldOptions } from './system/world.mjs'
import { MAIN_ICON_LOG_ENV } from './project-icon-core.mjs'
import { emptyDoc } from '../src/store.js'
import { mainIconOf } from '../src/projects.js'

const { projectEntries, projectScopeOf } = await importBound(path.join(import.meta.dirname, '..', 'src', 'project-entries.js'))

/** Requirement values (docs/project-icon.md and the lead's clear requirements). */
const CLR = Object.freeze({
  tool: 'set_project_icon', defaultId: 'p_default', ns: 'http://www.w3.org/2000/svg',
  colors: Object.freeze(['blue', 'amber', 'violet', 'mint']),
  badColors: Object.freeze(['red', 'Blue', 'MINT', '', ' mint', '#3974ed', 1, 0, true, false, ['blue'], { color: 'blue' }]),
  code: Object.freeze({ svg: 'invalid_svg', color: 'invalid_color', forbidden: 'forbidden', input: 'invalid-input' }),
  field: Object.freeze({ svg: 'svg', color: 'color' }),
  builtIns: Object.freeze(['folder', 'flag', 'rocket', 'book', 'wrench', 'flask']),
  sync: Object.freeze({ untilMs: 10_000, pollMs: 25, settleMs: 750 }),
})
const CLEAR = Object.freeze({ svg: null })
const RECT = '<rect x="2" y="2" width="20" height="20"/>'
const svg = (children = RECT) => '<svg xmlns="' + CLR.ns + '" viewBox="0 0 24 24">' + children + '</svg>'
const CIRCLE = svg('<circle cx="12" cy="12" r="4"/>')
const CANONICAL = Object.freeze({ viewBox: [0, 0, 24, 24], shapes: [{ tag: 'circle', attrs: { cx: '12', cy: '12', r: '4', fill: 'currentColor', stroke: 'none' } }] })

let counter = 0
const mainScope = projectScopeOf({ role: 'main', sessionId: PS1_MAIN })

/** A PS1 world with publish counting; `draw` calls setDrawnProjectIcon as main (or the given scope/session). */
async function clearWorld(t, options = {}) {
  const w = await openPs1(t, options)
  const published = { count: 0 }
  w.store.onChange(() => { published.count += 1 })
  // An explicit undefined session id is passed as is (a default parameter would replace it with main's).
  const draw = (args, scope = mainScope, ...session) => answer(() => w.service.setDrawnProjectIcon(args, scope, session.length ? session[0] : PS1_MAIN))
  /** Everything a refused or no-op call must leave unchanged: the board revision, every stored record, publishes, main's value. */
  const snap = () => ({ revision: w.store.read().revision, projects: clone(w.store.read().projects), published: published.count, mainIcon: clone(mainIconOf(w.store.read())) })
  return { w, published, draw, snap }
}
async function newProject(w, label) {
  const out = await w.create('fbtest icon clear ' + label + ' ' + (++counter))
  assert.equal(out?.ok, true, 'precondition: Project created: ' + json(out))
  const p = w.stored(out.project.id)
  assert.ok(typeof p.projectSessionId === 'string' && p.projectSessionId !== '', 'precondition: bound Project session')
  return { id: p.id, sessionId: p.projectSessionId, scope: projectScopeOf({ role: 'project', projectId: p.id }) }
}
function drawn(out, revision, color, label) {
  assert.equal(out?.ok, true, label + ': accepted: ' + json(out))
  assert.deepEqual([out.revision, out.color], [revision, color], label + ': revision and colour: ' + json(out))
  return out
}
/** The clear's success answer {ok:true, projectId, revision, color:null}. */
function cleared(out, projectId, revision, label) {
  assert.deepEqual([out?.ok, out?.projectId, out?.revision, out?.color], [true, projectId, revision, null], label + ': clear answer: ' + json(out))
  assert.ok(Object.hasOwn(out, 'color'), label + ': color is present as null')
  return out
}
function refusal(out, code, field, label) {
  assert.equal(out?.ok, false, label + ': refused: ' + json(out))
  assert.equal(out.code, code, label + ': code: ' + json(out))
  if (field !== undefined) assert.equal(out.field, field, label + ': field: ' + json(out))
  assert.ok(!json(out).includes('<svg'), label + ': the SVG text is never echoed')
}
/** The built-in icon as stored (absent on a record that never picked one) and as the board view shows it. */
const iconsOf = (w, id) => ({ stored: w.stored(id)?.icon, view: w.entry(id)?.icon })
/** drawnIcon and iconColor are removed from the record; the built-in icon is unchanged (`icons` from iconsOf); iconRevision as given. */
function assertClearedRecord(w, id, icons, revision, label) {
  const p = w.stored(id)
  assert.equal(Object.hasOwn(p, 'drawnIcon'), false, label + ': drawnIcon removed: ' + json(p))
  assert.equal(Object.hasOwn(p, 'iconColor'), false, label + ': iconColor removed: ' + json(p))
  assert.equal(p.icon, icons.stored, label + ': stored built-in icon kept')
  if (revision === undefined) assert.equal(Object.hasOwn(p, 'iconRevision'), false, label + ': iconRevision stays absent: ' + json(p))
  else assert.equal(p.iconRevision, revision, label + ': iconRevision')
  const entry = w.entry(id)
  assert.deepEqual([entry.icon, entry.drawnIcon, entry.iconColor, entry.iconRevision], [icons.view, null, null, revision ?? 0], label + ': board view entry: ' + json(entry))
}
const withDefault = (fields) => { const doc = emptyDoc(); return memoryDomain({ ...doc, projects: doc.projects.map((p) => (p.id === CLR.defaultId ? { ...p, ...fields } : p)) }) }

test('ICON-CLR-ST-01 main: never drawn -> clear is a no-op at 0; drawn + colour -> clear at +1 (published versioned); clear again no-op; draw without colour stores none at +1', async (t) => {
  const { w, published, draw, snap } = await clearWorld(t)
  const icon = iconsOf(w, CLR.defaultId)
  // Never drawn: nothing written, answer revision 0, iconRevision stays absent, main publishes nothing new (still null).
  let before = snap()
  cleared(await draw(CLEAR), CLR.defaultId, 0, 'never drawn')
  assert.deepEqual(snap(), before, 'never drawn: nothing written or published')
  assertClearedRecord(w, CLR.defaultId, icon, undefined, 'never drawn')
  assert.equal(mainIconOf(w.store.read()), null, 'never drawn: main publishes null (no versioned clear)')
  drawn(await draw({ svg: svg(), color: 'violet' }), 1, 'violet', 'draw with colour')
  drawn(await draw({ svg: CIRCLE }), 2, 'violet', 'replace keeps the colour')
  // Drawn + colour -> clear: both fields removed, built-in kept, revision 2 -> 3, one publish, main's value is the versioned clear.
  before = snap()
  cleared(await draw(CLEAR), CLR.defaultId, 3, 'clear over a coloured drawing')
  assertClearedRecord(w, CLR.defaultId, icon, 3, 'clear')
  assert.ok(w.store.read().revision > before.revision, 'clear writes the board')
  assert.equal(published.count, before.published + 1, 'clear publishes once')
  assert.deepEqual(mainIconOf(w.store.read()), { drawnIcon: null, iconColor: null, iconRevision: 3 }, 'main publishes the versioned clear')
  // Clear again: nothing stored to clear -> no-op answering the current revision.
  before = snap()
  cleared(await draw(CLEAR), CLR.defaultId, 3, 'second clear')
  assert.deepEqual(snap(), before, 'second clear: nothing written or published')
  // Draw after the clear without a colour: no colour stored (not resurrected), revision 3 -> 4.
  drawn(await draw({ svg: svg() }), 4, null, 'draw after clear')
  assert.equal(Object.hasOwn(w.stored(CLR.defaultId), 'iconColor'), false, 'iconColor absent after drawing without colour: ' + json(w.stored(CLR.defaultId)))
  const value = mainIconOf(w.store.read())
  assert.deepEqual([value?.iconRevision, value?.iconColor], [4, null], 'main publishes the new drawing: ' + json(value))
  assert.ok(value?.drawnIcon, 'drawing published')
  drawn(await draw({ svg: svg(), color: 'mint' }), 5, 'mint', 'colour again')
  cleared(await draw(CLEAR), CLR.defaultId, 6, 'clear again over a drawing')
  assertClearedRecord(w, CLR.defaultId, icon, 6, 'clear at 6')
  assert.deepEqual(mainIconOf(w.store.read()), { drawnIcon: null, iconColor: null, iconRevision: 6 })
})

test('ICON-CLR-ST-02 Project session clears only its own Project: icon kept, revision +1, Default and other Projects untouched, main not republished', async (t) => {
  const { w, draw } = await clearWorld(t)
  const a = await newProject(w, 'own a')
  const b = await newProject(w, 'other b')
  const icon = iconsOf(w, a.id)
  assert.ok(CLR.builtIns.includes(icon.stored), 'precondition: a built-in icon ' + json(icon))
  drawn(await draw({ svg: svg(), color: 'amber' }, a.scope, a.sessionId), 1, 'amber', 'A draws')
  drawn(await draw({ svg: svg(), color: 'blue' }, b.scope, b.sessionId), 1, 'blue', 'B draws')
  const others = clone([w.stored(b.id), w.stored(CLR.defaultId)])
  const mainBefore = clone(mainIconOf(w.store.read()))
  cleared(await draw(CLEAR, a.scope, a.sessionId), a.id, 2, 'A clears')
  assertClearedRecord(w, a.id, icon, 2, 'A cleared')
  assert.deepEqual(clone([w.stored(b.id), w.stored(CLR.defaultId)]), others, 'B and Default untouched')
  assert.deepEqual(clone(mainIconOf(w.store.read())), mainBefore, 'a Project clear does not change main\'s value')
  const rev = w.store.read().revision
  cleared(await draw(CLEAR, a.scope, a.sessionId), a.id, 2, 'A clears again')
  assert.equal(w.store.read().revision, rev, 'second clear writes nothing')
  drawn(await draw({ svg: svg() }, a.scope, a.sessionId), 3, null, 'A draws again without colour')
  assert.equal(Object.hasOwn(w.stored(a.id), 'iconColor'), false, 'no colour after the clear')
  // A Project never drawn: clear is a no-op at 0 and leaves iconRevision absent.
  const c = await newProject(w, 'never c')
  const rc = w.store.read().revision
  const cIcons = iconsOf(w, c.id)
  cleared(await draw(CLEAR, c.scope, c.sessionId), c.id, 0, 'C never drawn')
  assertClearedRecord(w, c.id, cIcons, undefined, 'C never drawn')
  assert.equal(w.store.read().revision, rc, 'C: nothing written')
})

test('ICON-CLR-EP-01 svg null is the same clear as a built-in pick of the stored icon; after a pick (or a clear) the other is a no-op', async (t) => {
  const { w, draw, snap } = await clearWorld(t)
  const a = await newProject(w, 'by null')
  const b = await newProject(w, 'by pick')
  const iconFields = (id) => { const p = clone(w.stored(id)); return { icon: p.icon, hasDrawn: Object.hasOwn(p, 'drawnIcon'), hasColor: Object.hasOwn(p, 'iconColor'), iconRevision: p.iconRevision } }
  for (const p of [a, b]) drawn(await draw({ svg: svg(), color: 'mint' }, p.scope, p.sessionId), 1, 'mint', 'precondition ' + p.id)
  cleared(await draw(CLEAR, a.scope, a.sessionId), a.id, 2, 'clear by null')
  const picked = await answer(() => w.service.setProjectIcon({ projectId: b.id, icon: w.stored(b.id).icon }))
  assert.equal(picked?.ok, true, 'pick: ' + json(picked))
  assert.deepEqual({ ...iconFields(a.id), icon: null }, { ...iconFields(b.id), icon: null }, 'same resulting icon fields')
  assert.deepEqual(iconFields(a.id), { icon: iconFields(a.id).icon, hasDrawn: false, hasColor: false, iconRevision: 2 })
  // After the pick cleared B, svg null is a no-op at the pick's revision.
  const before = snap()
  cleared(await draw(CLEAR, b.scope, b.sessionId), b.id, 2, 'clear after a pick')
  assert.deepEqual(snap(), before, 'clear after a pick changes nothing')
  // After the null clear, a pick (no drawing) keeps the revision.
  const pick2 = await answer(() => w.service.setProjectIcon({ projectId: a.id, icon: CLR.builtIns.find((x) => x !== w.stored(a.id).icon) }))
  assert.equal(pick2?.ok, true, json(pick2))
  assert.equal(w.stored(a.id).iconRevision, 2, 'pick after a null clear keeps the revision')
})

test('ICON-CLR-BVA-01 revision boundaries: first drawing 1 -> clear 2; a stored revision 41 -> exactly 42 (never reset); a stored clear at 7 answers 7 and writes nothing; survives a cold reopen', async (t) => {
  const small = await clearWorld(t)
  drawn(await small.draw({ svg: svg() }), 1, null, 'first drawing')
  cleared(await small.draw(CLEAR), CLR.defaultId, 2, 'smallest clear')
  const domain = withDefault({ drawnIcon: CANONICAL, iconColor: 'blue', iconRevision: 41 })
  const big = await clearWorld(t, { domain })
  const icon = iconsOf(big.w, CLR.defaultId)
  assert.deepEqual(mainIconOf(big.w.store.read()), { drawnIcon: CANONICAL, iconColor: 'blue', iconRevision: 41 }, 'precondition: seeded drawing')
  cleared(await big.draw(CLEAR), CLR.defaultId, 42, 'clear at 41')
  assertClearedRecord(big.w, CLR.defaultId, icon, 42, 'cleared at 42')
  assert.deepEqual(mainIconOf(big.w.store.read()), { drawnIcon: null, iconColor: null, iconRevision: 42 })
  const cold = await clearWorld(t, { domain })
  assertClearedRecord(cold.w, CLR.defaultId, icon, 42, 'cold reopen keeps the clear')
  assert.deepEqual(mainIconOf(cold.w.store.read()), { drawnIcon: null, iconColor: null, iconRevision: 42 }, 'cold reopen republishes the versioned clear')
  drawn(await cold.draw({ svg: svg() }), 43, null, 'drawing after the reopened clear')
  const kept = await clearWorld(t, { domain: withDefault({ iconRevision: 7 }) })
  const before = kept.snap()
  cleared(await kept.draw(CLEAR), CLR.defaultId, 7, 'stored clear at 7')
  assert.deepEqual(kept.snap(), before, 'nothing written or published')
  assert.equal(kept.w.stored(CLR.defaultId).iconRevision, 7)
})

/** Decision table rows: svg (absent | null | string) x color (absent | valid | invalid | null). */
const svgCases = Object.freeze([['svg absent', {}], ['svg null', { svg: null }], ['svg string', { svg: CIRCLE }]])
const colorCases = Object.freeze([
  ['color absent', [{}]],
  ['color valid', CLR.colors.map((color) => ({ color }))],
  ['color invalid', CLR.badColors.map((color) => ({ color }))],
  ['color null', [{ color: null }]],
])
/** Expected outcome per cell: 'clear', 'draw', a refusal [code, field], or 'refused' (any refusal; the cell's precedence is not specified). */
function expected(svgLabel, colorLabel) {
  if (svgLabel === 'svg null') return colorLabel === 'color absent' ? 'clear' : [CLR.code.color, CLR.field.color]
  if (svgLabel === 'svg absent') return ['color absent', 'color valid'].includes(colorLabel) ? [CLR.code.svg, CLR.field.svg] : 'refused'
  return ['color absent', 'color valid'].includes(colorLabel) ? 'draw' : [CLR.code.color, CLR.field.color]
}

test('ICON-CLR-DT-01 decision table svg (absent|null|string) x color (absent|valid|invalid|null), from a coloured drawing and from never drawn', async (t) => {
  for (const state of ['drawn', 'never drawn']) {
    const { w, draw, snap } = await clearWorld(t)
    const icon = iconsOf(w, CLR.defaultId)
    for (const [svgLabel, svgArgs] of svgCases) {
      for (const [colorLabel, colorArgs] of colorCases) {
        for (const colorArg of colorArgs) {
          const label = state + ': ' + svgLabel + ' x ' + colorLabel + ' ' + json(colorArg)
          // Re-establish the state: a coloured drawing, or a fresh never-drawn Default (refusal rows keep it never drawn).
          if (state === 'drawn') {
            const next = (w.stored(CLR.defaultId).iconRevision ?? 0) + 1
            drawn(await draw({ svg: svg(), color: 'mint' }), next, 'mint', label + ' precondition')
          }
          const want = expected(svgLabel, colorLabel)
          if (state === 'never drawn' && want === 'draw') continue // a drawing would leave the never-drawn state; the 'drawn' state covers it
          const before = snap()
          const out = await draw({ ...svgArgs, ...colorArg })
          if (want === 'clear') {
            const revision = state === 'drawn' ? before.mainIcon.iconRevision + 1 : 0
            cleared(out, CLR.defaultId, revision, label)
            assertClearedRecord(w, CLR.defaultId, icon, state === 'drawn' ? revision : undefined, label)
            if (state === 'never drawn') assert.deepEqual(snap(), before, label + ': no-op')
          } else if (want === 'draw') {
            drawn(out, before.mainIcon.iconRevision + 1, colorArg.color ?? 'mint', label)
          } else {
            if (want === 'refused') assert.equal(out?.ok, false, label + ': refused: ' + json(out))
            else refusal(out, want[0], want[1], label)
            assert.deepEqual(snap(), before, label + ': nothing changed or published')
          }
        }
      }
    }
  }
})

test('ICON-CLR-EP-02 only exact null clears: absent, undefined and every non-string non-null svg stay invalid_svg field svg and change nothing', async (t) => {
  const { draw, snap } = await clearWorld(t)
  drawn(await draw({ svg: svg(), color: 'violet' }), 1, 'violet', 'precondition drawing')
  const before = snap()
  const cases = [
    ['absent', {}], ['explicit undefined', { svg: undefined }],
    ['number', { svg: 42 }], ['zero', { svg: 0 }], ['NaN', { svg: Number.NaN }],
    ['boolean true', { svg: true }], ['boolean false', { svg: false }],
    ['object', { svg: {} }], ['object holding null', { svg: { svg: null } }],
    ['empty array', { svg: [] }], ['array of null', { svg: [null] }],
    ['string "null"', { svg: 'null' }], ['empty string', { svg: '' }],
  ]
  for (const [label, args] of cases) {
    refusal(await draw(args), CLR.code.svg, CLR.field.svg, label)
    assert.deepEqual(snap(), before, label + ': drawing, colour, revisions unchanged and nothing published')
  }
})

test('ICON-CLR-DT-02 through the tool: an unknown argument is invalid-input (field = it) before the null/colour check; then the clear itself', async (t) => {
  const { w, snap } = await clearWorld(t)
  const agent = { id: 'fbtest-clear-main-agent', session: { id: PS1_MAIN } }
  const tool = projectEntries({ service: w.service, agent, identity: { role: 'main', sessionId: PS1_MAIN } }).find((e) => e.name === CLR.tool)
  assert.ok(tool, 'main mounts ' + CLR.tool)
  drawn(await tool.execute({ svg: svg(), color: 'amber' }, { agent }), 1, 'amber', 'precondition drawing through the tool')
  const before = snap()
  for (const [label, args, field] of [
    ['null + foo', { svg: null, foo: 1 }, 'foo'],
    ['null + valid colour + extra', { svg: null, color: 'mint', extra: true }, 'extra'],
    ['null + null colour + projectId', { svg: null, color: null, projectId: CLR.defaultId }, 'projectId'],
    ['null + invalid colour + extra', { svg: null, color: 'red', extra: 'x' }, 'extra'],
  ]) {
    refusal(await tool.execute(args, { agent }), CLR.code.input, field, label)
    assert.deepEqual(snap(), before, label + ': nothing changed')
  }
  refusal(await tool.execute({ svg: null, color: 'mint' }, { agent }), CLR.code.color, CLR.field.color, 'tool: null + colour')
  refusal(await tool.execute({ svg: null, color: null }, { agent }), CLR.code.color, CLR.field.color, 'tool: null + null colour')
  assert.deepEqual(snap(), before)
  cleared(await tool.execute({ svg: null }, { agent }), CLR.defaultId, 2, 'tool clear')
  assert.deepEqual(mainIconOf(w.store.read()), { drawnIcon: null, iconColor: null, iconRevision: 2 })
  // A foreign agent is forbidden even for a clear.
  drawn(await tool.execute({ svg: svg() }, { agent }), 3, null, 'redraw')
  const drawnSnap = snap()
  refusal(await tool.execute({ svg: null }, { agent: { id: 'fbtest-intruder', session: { id: PS1_MAIN } } }), CLR.code.forbidden, undefined, 'foreign agent clear')
  assert.deepEqual(snap(), drawnSnap, 'foreign agent: nothing changed')
})

test('ICON-CLR-DT-03 permissions: a forbidden caller cannot clear (with or without a drawing); a Project claimed by a deletion is forbidden', async (t) => {
  const { w, draw, snap } = await clearWorld(t)
  const a = await newProject(w, 'perm a')
  const b = await newProject(w, 'perm b')
  const never = await newProject(w, 'perm never')
  drawn(await draw({ svg: svg(), color: 'mint' }, a.scope, a.sessionId), 1, 'mint', 'A draws')
  drawn(await draw({ svg: svg(), color: 'blue' }), 1, 'blue', 'main draws')
  const before = snap()
  const rows = [
    ['Project role, foreign session id', a.scope, 'session-fishball-project-not-a'],
    ['Project role, another Project\'s session', a.scope, b.sessionId],
    ['scope of B with A\'s session', b.scope, a.sessionId],
    ['Project role, main session', a.scope, PS1_MAIN],
    ['Project role, no session id', a.scope, undefined],
    ['never-drawn Project, foreign session', never.scope, a.sessionId],
    ['missing Project', projectScopeOf({ role: 'project', projectId: 'p_fbtest_clear_missing' }), a.sessionId],
    ['main, a Project session id', mainScope, a.sessionId],
    ['main, stale manager id', mainScope, 'session-fbtest-clear-not-main'],
    ['main, no session id', mainScope, undefined],
  ]
  for (const [label, scope, sessionId] of rows) {
    refusal(await draw(CLEAR, scope, sessionId), CLR.code.forbidden, undefined, label)
    assert.deepEqual(snap(), before, label + ': nothing changed or published')
  }
  // A forbidden clear with a colour is refused too (which refusal comes first is not specified) and changes nothing.
  const out = await draw({ svg: null, color: 'mint' }, a.scope, b.sessionId)
  assert.equal(out?.ok, false, 'forbidden clear + colour: ' + json(out))
  assert.deepEqual(snap(), before)
  // Claimed by a deletion.
  drawn(await draw({ svg: svg(), color: 'violet' }, b.scope, b.sessionId), 1, 'violet', 'B draws')
  const preview = await w.service.deleteProject({ id: b.id })
  const token = preview?.preview?.confirm_token ?? preview?.confirm_token
  assert.equal(typeof token, 'string', 'precondition: delete preview: ' + json(preview))
  w.core.ps1.archive = [{ action: 'wait' }]
  const deleting = w.service.deleteProject({ id: b.id, confirm_token: token })
  deleting.catch(() => {})
  assert.ok(await until(() => w.calls().archive.length >= 1 && Boolean(w.store.read().deletion), 5_000, 10), 'precondition: deletion claim held')
  const claimed = clone(w.stored(b.id))
  const claimedRevision = w.store.read().revision
  refusal(await draw(CLEAR, b.scope, b.sessionId), CLR.code.forbidden, undefined, 'claimed by a deletion')
  assert.deepEqual(clone(w.stored(b.id)), claimed, 'claimed Project unchanged')
  assert.equal(w.store.read().revision, claimedRevision, 'nothing written')
  w.release()
  await deleting
})

// ---- booted DSH world: fishballInstance.mainIcon.set after a clear (the mainIcon fake core logs each call) ----

const logDir = fs.mkdtempSync(path.join(os.tmpdir(), 'fbtest-main-icon-clear-'))
const logFile = path.join(logDir, 'main-icon.jsonl')
const label = 'tb-project-icon-clear'
let world
let home
after(async () => { await world?.then((tb) => tb.w.stop()).catch(() => {}); removeHome(home, label); fs.rmSync(logDir, { recursive: true, force: true }) })
function hostWorld() {
  return (world ??= (async () => {
    home = newHome(label)
    const options = worldOptions({ env: { [MAIN_ICON_LOG_ENV]: logFile } })
    options.overlay = options.overlay.map((row) => (row.insert ? { insert: row.insert.map((item) => (item.id === FAKE_CORE.row ? { ...item, name: path.join(import.meta.dirname, 'project-icon-core.mjs') } : item)) } : row))
    const tb = new Taskboard(await bootWorld(home, options))
    await tb.startManager()
    return tb
  })())
}
const sent = () => (fs.existsSync(logFile) ? fs.readFileSync(logFile, 'utf8').split('\n').filter(Boolean).map((line) => JSON.parse(line)) : [])
async function nextSent(count, why) {
  assert.ok(await until(() => sent().length > count, CLR.sync.untilMs, CLR.sync.pollMs), why + ': mainIcon.set called; sent ' + json(sent()))
  return sent()
}
async function nothingSent(count, why) {
  await sleep(CLR.sync.settleMs)
  assert.equal(sent().length, count, why + ': nothing sent: ' + json(sent().slice(count)))
}
async function asMain(tb, args) {
  const out = await tb.call('tool', { sessionId: tb.manager, name: CLR.tool, args })
  assert.ok(!out.missing && !out.threw, json(out))
  return out.value
}

test('ICON-CLR-HOST-ST-01 main clear through the booted tool publishes mainIcon.set({drawnIcon:null, iconColor:null, iconRevision}) once; no-op and refused clears send nothing; redraw continues at +1', { timeout: WAIT.testMs }, async () => {
  const tb = await hostWorld()
  assert.deepEqual((await nextSent(0, 'on attach')).map((e) => e.value), [null], 'attach with no drawing')
  // Never drawn: the clear is a no-op and sends nothing.
  cleared(await asMain(tb, CLEAR), CLR.defaultId, 0, 'host never drawn')
  await nothingSent(1, 'no-op clear')
  drawn(await asMain(tb, { svg: svg(), color: 'mint' }), 1, 'mint', 'host draw')
  await nextSent(1, 'after the drawing')
  const count = sent().length
  cleared(await asMain(tb, CLEAR), CLR.defaultId, 2, 'host clear')
  const after = await nextSent(count, 'after the clear')
  assert.equal(after.length, count + 1, 'one call for the clear: ' + json(after.slice(count)))
  assert.deepEqual(after.at(-1), { argCount: 1, value: { drawnIcon: null, iconColor: null, iconRevision: 2 } }, 'the versioned clear')
  const stored = (await tb.storedBoard()).projects.find((p) => p.id === CLR.defaultId)
  assert.deepEqual([Object.hasOwn(stored, 'drawnIcon'), Object.hasOwn(stored, 'iconColor'), stored.iconRevision], [false, false, 2], 'stored clear: ' + json(stored))
  // A second clear, a clear with a colour and a clear with an unknown argument send nothing.
  cleared(await asMain(tb, CLEAR), CLR.defaultId, 2, 'host second clear')
  refusal(await asMain(tb, { svg: null, color: 'mint' }), CLR.code.color, CLR.field.color, 'host clear + colour')
  refusal(await asMain(tb, { svg: null, foo: 1 }), CLR.code.input, 'foo', 'host clear + foo')
  await nothingSent(count + 1, 'no-op and refused clears')
  drawn(await asMain(tb, { svg: svg() }), 3, null, 'host redraw')
  const redraw = await nextSent(count + 1, 'after the redraw')
  assert.deepEqual([redraw.at(-1).value?.iconRevision, redraw.at(-1).value?.iconColor], [3, null], json(redraw.at(-1)))
  assert.ok(redraw.at(-1).value?.drawnIcon, 'the new drawing is sent')
})
