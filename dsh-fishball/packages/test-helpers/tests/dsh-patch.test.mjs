/**
 * fishball-test-helpers ./dsh-patch: a bundle patch as the installed DSH reads, composes and resolves it.
 * Techniques: EP over row shapes for walk/findRows/insertedRows (plain, preset with plugins, group,
 * a group inside a preset and a preset inside a group; non-insert ops), EP over rowFile names
 * (file URL, absolute path, package name, subpath, relative path, non-string), BVA on the shipped
 * bundle list (none vs DSH's default) for compose, and a DT for resolve over value kind ×
 * profileContext (null / empty / one bundle) × Context variant (base / subclass providing hmr).
 */
import assert from 'node:assert/strict'
import fs from 'node:fs'
import os from 'node:os'
import path from 'node:path'
import test from 'node:test'
import { pathToFileURL } from 'node:url'
import { importDsh } from '../dsh.mjs'
import { DSH_PATCH, DshPatchHelper } from '../dsh-patch.mjs'

const T = Object.freeze({
  prefix: 'fbtest-dsh-patch-',
  patchFile: 'cordis.patch.yml',
  rowId: 'fbtest-row',
  moduleName: 'fbtest-module',
  started: Object.freeze(['dsh-base']),
  overlayPaths: Object.freeze(['/fbtest/overlay.yml']),
  plain: Object.freeze({ fbtestPlain: 1 }),
})
// One inserted row whose fields are DSH '!!js' expressions, as a bundle patch writes them.
const PATCH_YAML = [
  '- insert:',
  `    - id: ${T.rowId}`,
  `      name: ${T.moduleName}`,
  '      config:',
  '        profileType: !!js "typeof profileContext"',
  '        started: !!js "profileContext.startedBundles.length"',
  '        hmrType: !!js "typeof hmr"',
  '',
].join('\n')

/** A patch file in a fresh mkdtemp folder, removed after the test. */
function writePatch(t, content = PATCH_YAML) {
  const dir = fs.mkdtempSync(path.join(os.tmpdir(), T.prefix))
  t.after(() => fs.rmSync(dir, { recursive: true, force: true }))
  const file = path.join(dir, T.patchFile)
  fs.writeFileSync(file, content)
  return file
}

/** The Context variant a suite makes by overriding contextFor. */
class HmrPatchHelper extends DshPatchHelper {
  async contextFor(profileContext) {
    const ctx = await super.contextFor(profileContext)
    ctx.provide('hmr', {})
    return ctx
  }
}

// ------------------------------------------------------------------------------- row walks

const ids = (rows) => rows.map((row) => row.id)
// A preset holding a group, a group holding a preset, and one id ('fbtest-dup') at two depths.
const ROW_TREE = Object.freeze([
  { id: 'fbtest-plain', config: { fbtest: true } },
  { id: 'fbtest-preset', config: { plugins: [
    { id: 'fbtest-p1' },
    { id: 'fbtest-g', group: true, config: [{ id: 'fbtest-g1' }, { id: 'fbtest-dup' }] },
  ] } },
  { id: 'fbtest-group', group: true, config: [{ id: 'fbtest-inner-preset', config: { plugins: [{ id: 'fbtest-dup' }] } }] },
  { id: 'fbtest-last' },
])
const PRE_ORDER = Object.freeze(['fbtest-plain', 'fbtest-preset', 'fbtest-p1', 'fbtest-g', 'fbtest-g1', 'fbtest-dup', 'fbtest-group', 'fbtest-inner-preset', 'fbtest-dup', 'fbtest-last'])

test('HLP-PATCH-EP-01 walk, findRows and insertedRows go depth first (pre-order) through group configs and preset plugins', () => {
  const h = new DshPatchHelper()
  assert.deepEqual(ids(h.walk(ROW_TREE, () => true)), PRE_ORDER)
  assert.deepEqual(ids(h.walk(ROW_TREE, (row) => row.group === true)), ['fbtest-g', 'fbtest-group'])
  assert.deepEqual(h.walk([], () => true), [])
  const dups = h.findRows(ROW_TREE, 'fbtest-dup')
  assert.equal(dups.length, 2)
  assert.equal(dups[0], ROW_TREE[1].config.plugins[1].config[1], 'the rows themselves, not copies')
  assert.equal(dups[1], ROW_TREE[2].config[0].config.plugins[0])
  assert.deepEqual(h.findRows(ROW_TREE, 'fbtest-missing'), [])
  const patches = [
    { insert: ROW_TREE.slice(0, 2) },
    { remove: 'fbtest-removed', insert: 'not a list' },
    { replace: 'fbtest-x', with: { id: 'fbtest-not-inserted' } },
    { insert: ROW_TREE.slice(2) },
  ]
  assert.deepEqual(ids(h.insertedRows(patches)), PRE_ORDER, 'only insert arrays, nested rows included, in op order')
  assert.deepEqual(h.insertedRows([]), [])
})

test('HLP-PATCH-EP-02 rowFile answers a path for a file URL or an absolute path, else null', () => {
  const h = new DshPatchHelper()
  const abs = path.join(os.tmpdir(), T.prefix, 'index.js')
  const NAME_ROWS = [
    ['file URL', pathToFileURL(abs).href, abs],
    ['absolute path', abs, abs],
    ['package name', T.moduleName, null],
    ['scoped package subpath', '@fbtest/pkg/sub', null],
    ['relative path', './fbtest/index.js', null],
    ['undefined', undefined, null],
    ['number', 3, null],
    ['object', { name: abs }, null],
  ]
  for (const [why, name, expected] of NAME_ROWS) assert.equal(h.rowFile(name), expected, why)
})

// ------------------------------------------------------------------------------- DSH load/compose

test('HLP-PATCH-BVA-01 load parses a patch as DSH does; compose puts its rows after the shipped bundles\' rows', async (t) => {
  const file = writePatch(t)
  const h = new DshPatchHelper()
  const patches = await h.load(file)
  assert.equal(patches.length, 1)
  assert.deepEqual(ids(h.insertedRows(patches)), [T.rowId])
  const shipped = await h.compose()
  assert.ok(shipped.length > 0, `DSH ships rows in ${DSH_PATCH.shipped.join(', ')}`)
  const composed = await h.compose(patches)
  assert.deepEqual(ids(composed), [...ids(shipped), T.rowId], 'the layer comes after every shipped row')
  const found = h.findRows(composed, T.rowId)
  assert.equal(found.length, 1)
  assert.equal(found[0].name, T.moduleName)
  const bare = new DshPatchHelper({ shipped: [] })
  assert.deepEqual(await bare.compose(), [], 'no shipped bundle: no rows')
  assert.deepEqual(ids(await bare.compose(patches)), [T.rowId])
})

// ------------------------------------------------------------------------------- resolve

const RESOLVE_ROWS = Object.freeze([
  { row: 1, field: 'profileType', started: null, Helper: DshPatchHelper, expected: 'undefined', why: 'null: no profileContext service' },
  { row: 2, field: 'profileType', started: [], Helper: DshPatchHelper, expected: 'object', why: 'a profileContext is provided' },
  { row: 3, field: 'started', started: [], Helper: DshPatchHelper, expected: 0, why: 'no bundle started' },
  { row: 4, field: 'started', started: T.started, Helper: DshPatchHelper, expected: T.started.length, why: 'one bundle started' },
  { row: 5, field: 'hmrType', started: T.started, Helper: DshPatchHelper, expected: 'undefined', why: 'the base Context has no hmr' },
  { row: 6, field: 'hmrType', started: null, Helper: HmrPatchHelper, expected: 'object', why: 'the subclass provides hmr' },
  { row: 7, field: 'profileType', started: null, Helper: HmrPatchHelper, expected: 'undefined', why: 'the subclass keeps the null rule' },
])
test('HLP-PATCH-DT-01 resolve evaluates a loaded !!js value in contextFor(profileContext); a plain value comes back unchanged', async (t) => {
  const base = new DshPatchHelper()
  const [row] = base.insertedRows(await base.load(writePatch(t)))
  for (const r of RESOLVE_ROWS) {
    const h = new r.Helper()
    const profileContext = r.started === null ? null : h.profileContextOf(r.started)
    assert.equal(await h.resolve(row.config[r.field], profileContext), r.expected, `row ${r.row}: ${r.why}`)
  }
  for (const profileContext of [null, base.profileContextOf(T.started)]) {
    assert.deepEqual(await base.resolve(T.plain, profileContext), T.plain)
    assert.equal(await base.resolve(T.moduleName, profileContext), T.moduleName)
  }
})

test('HLP-PATCH-EP-03 profileContextOf answers frozen copies of the started bundles and overlay paths', () => {
  const h = new DshPatchHelper()
  const started = [...T.started]
  const context = h.profileContextOf(started, T.overlayPaths)
  started.push(T.moduleName)
  assert.deepEqual(context, { startedBundles: [...T.started], overlayPaths: [...T.overlayPaths] })
  assert.ok(Object.isFrozen(context.startedBundles))
  assert.ok(Object.isFrozen(context.overlayPaths))
  assert.deepEqual(h.profileContextOf([]), { startedBundles: [], overlayPaths: [] }, 'overlay paths default to none')
})

test('HLP-PATCH-EP-04 the installed DSH reads the launch\'s patch files from the field profileContextOf fills', async (t) => {
  const { readProfilePatches } = await importDsh('dsh-app-boot')
  const file = writePatch(t)
  const h = new DshPatchHelper()
  const home = path.join(path.dirname(file), 'home')
  const read = (paths) => readProfilePatches(T.moduleName, { ...h.profileContextOf([], paths), home, patchPath: path.join(home, T.patchFile) }, { layers: [], patches: [] })
  assert.deepEqual(read([]), [])
  assert.deepEqual(h.insertedRows(read([file])).map(({ id }) => id), [T.rowId])
})
