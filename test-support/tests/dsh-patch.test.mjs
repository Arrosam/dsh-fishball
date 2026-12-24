/**
 * dsh-test-support ./dsh-patch: DshPatchHelper over a stubbed DSH (no DSH is installed for this
 * package's run; the real composition is covered through each side's binding).
 * The stub DSH: dsh-app-boot (loadOverlayPatches, bundlePatchPaths, composeEntries record what they
 * receive), cordis (a Context recording provide and its fiber's dispose), cordis-plugin-loader
 * (interpolate answers the context and value it was given), and shipped bundle folders whose
 * manifests name their bundle.
 * Techniques: DT for binding (unbound / bound) × operation (load, compose, resolve); DT for compose's
 * hooks (bundlePatchFiles, skippedPatch: default / overridden); DT for rowFile's
 * input kind (file: URL, absolute path, package name, subpath, non-string, missing); EP for the
 * row shapes walked (plain, group, preset, insert op, non-insert op); DT for contextFor's
 * profileContext (an object / null) × override (none / super plus a service).
 */
import assert from 'node:assert/strict'
import fs from 'node:fs'
import path from 'node:path'
import test, { after } from 'node:test'
import { pathToFileURL } from 'node:url'
import { DshPatchHelper } from 'dsh-test-support/dsh-patch'
import { TempDirsHelper } from 'dsh-test-support/temp-dirs'

const T = Object.freeze({
  prefix: 'tstest-dsh-patch-',
  label: 'tstest-label',
  /** Shipped bundles in a non-alphabetical order, so the helper's order is observable. */
  shipped: Object.freeze(['tstest-web', 'tstest-base']),
  bundle: 'bundle.yml',
  patch: '/tstest/patch.yml',
  layers: Object.freeze([Object.freeze([{ op: 'layer-1' }]), Object.freeze([{ op: 'layer-2' }])]),
  value: '${{ tstest }}',
  service: 'hmr',
  profileKey: 'profileContext',
  started: Object.freeze(['dsh-base']),
  overlayPaths: Object.freeze(['/tstest/overlay.yml']),
  /** A diagnostic the stub composeEntries reports for a skipped patch. */
  skipped: 'tstest: patch skipped',
  unbound: /dshModule[\s\S]*dshPackageDir|dshPackageDir[\s\S]*dshModule/,
})

const dirs = new TempDirsHelper()
after(() => dirs.removeAll())
const packages = dirs.make(T.prefix)
for (const name of T.shipped) {
  fs.mkdirSync(path.join(packages, name))
  fs.writeFileSync(path.join(packages, name, 'package.json'), JSON.stringify({ name, dsh: { bundle: T.bundle } }))
}

/** A DSH stand-in: every call is recorded in `log`. */
function stubDsh() {
  const log = { disposed: 0, contexts: [] }
  class Context {
    constructor() { this.provided = {}; this.fiber = { dispose: async () => { log.disposed += 1 } }; log.contexts.push(this) }
    provide(name, value) { this.provided[name] = value }
  }
  const modules = {
    'dsh-app-boot': {
      loadOverlayPatches: (label, file) => [{ label, file }],
      bundlePatchPaths: (dir, bundle) => [path.join(dir, bundle)],
      composeEntries: (layers, warn) => { warn(T.skipped); return { composed: layers } },
    },
    cordis: { Context },
    'cordis-plugin-loader': { interpolate: (ctx, { value }) => ({ value: { ctx, value } }) },
  }
  return { log, modules }
}

/** DshPatchHelper bound to a stub DSH, as a side binds it to its own. */
class StubbedPatch extends DshPatchHelper {
  constructor(dsh, options) { super(options); this.dsh = dsh }
  async dshModule(name) { return this.dsh.modules[name] }
  dshPackageDir(name) { return path.join(packages, name) }
}

// ------------------------------------------------------------------------------- binding

test('TS-PATCH-DT-01 unbound, load, compose and resolve reject naming dshModule and dshPackageDir', async () => {
  const unbound = new DshPatchHelper()
  for (const run of [() => unbound.load(T.patch), () => unbound.compose(), () => unbound.resolve(T.value, {})]) {
    await assert.rejects(run(), { message: T.unbound })
  }
})

test('TS-PATCH-DT-02 bound, load parses with the label; compose is the shipped bundles in shipped order, then the layers', async () => {
  const helper = new StubbedPatch(stubDsh(), { label: T.label, shipped: T.shipped })
  assert.deepEqual(await helper.load(T.patch), [{ label: T.label, file: T.patch }])
  const shippedLayers = T.shipped.map((name) => [{ label: T.label, file: path.join(packages, name, T.bundle) }])
  assert.deepEqual(await helper.compose(...T.layers), { composed: [...shippedLayers, ...T.layers] })
})

test('TS-PATCH-DT-06 compose\'s hooks: an overridden bundlePatchFiles leaves a bundle\'s files out; an overridden skippedPatch receives composeEntries\' diagnostics', async () => {
  class Hooked extends StubbedPatch {
    skipped = []
    async bundlePatchFiles(name) { return name === T.shipped[0] ? [] : super.bundlePatchFiles(name) }
    skippedPatch(message) { this.skipped.push(message) }
  }
  const helper = new Hooked(stubDsh(), { label: T.label, shipped: T.shipped })
  const kept = [{ label: T.label, file: path.join(packages, T.shipped[1], T.bundle) }]
  assert.deepEqual(await helper.compose(...T.layers), { composed: [[], kept, ...T.layers] })
  assert.deepEqual(helper.skipped, [T.skipped])
})

// ------------------------------------------------------------------------------- pure row queries

const preset = { id: 'tstest-preset', config: { plugins: [{ id: 'tstest-x' }, { id: 'tstest-leaf' }] } }
const group = { id: 'tstest-group', group: true, config: [{ id: 'tstest-x' }, preset] }
const ROWS = Object.freeze([{ id: 'tstest-plain' }, group])

test('TS-PATCH-EP-01 walk and findRows go depth first through group and preset rows; insertedRows takes every insert op\'s rows', () => {
  const helper = new DshPatchHelper()
  const ids = (rows) => rows.map((row) => row.id)
  assert.deepEqual(ids(helper.walk(ROWS, () => true)), ['tstest-plain', 'tstest-group', 'tstest-x', 'tstest-preset', 'tstest-x', 'tstest-leaf'])
  assert.deepEqual(helper.findRows(ROWS, 'tstest-x'), [group.config[0], preset.config.plugins[0]])
  assert.deepEqual(helper.findRows(ROWS, 'tstest-none'), [])
  const ops = [{ insert: [group] }, { remove: 'tstest-plain' }, { insert: [{ id: 'tstest-plain' }] }]
  assert.deepEqual(ids(helper.insertedRows(ops)), ['tstest-group', 'tstest-x', 'tstest-preset', 'tstest-x', 'tstest-leaf', 'tstest-plain'])
  assert.deepEqual(helper.insertedRows([]), [])
})

const FILE = path.join(path.parse(process.cwd()).root, 'tstest', 'row.js')
const ROW_FILE_ROWS = Object.freeze([
  { row: 1, name: pathToFileURL(FILE).href, file: FILE, why: 'a file: URL' },
  { row: 2, name: FILE, file: FILE, why: 'an absolute path' },
  { row: 3, name: 'tstest-package', file: null, why: 'a package name' },
  { row: 4, name: '@tstest/package/sub', file: null, why: 'a package subpath' },
  { row: 5, name: 42, file: null, why: 'not a string' },
  { row: 6, name: undefined, file: null, why: 'missing' },
])
test('TS-PATCH-DT-03 rowFile answers a file: URL or absolute path as a path, anything else null', () => {
  const helper = new DshPatchHelper()
  for (const r of ROW_FILE_ROWS) assert.equal(helper.rowFile(r.name), r.file, `row ${r.row}: ${r.why}`)
})

test('TS-PATCH-EP-02 profileContextOf answers frozen copies of the started bundles and overlay paths (none by default)', () => {
  const helper = new DshPatchHelper()
  const started = [...T.started]
  const context = helper.profileContextOf(started, T.overlayPaths)
  assert.deepEqual(context, { startedBundles: T.started, overlayPaths: T.overlayPaths })
  assert.notEqual(context.startedBundles, started, 'a copy')
  assert.ok(Object.isFrozen(context.startedBundles) && Object.isFrozen(context.overlayPaths))
  assert.deepEqual(helper.profileContextOf(started).overlayPaths, [])
})

// ------------------------------------------------------------------------------- Context and resolve

const CONTEXT_ROWS = Object.freeze([
  { row: 1, profile: { startedBundles: T.started }, provided: true, why: 'an object: provided as a frozen copy' },
  { row: 2, profile: null, provided: false, why: 'null: nothing provided' },
])
test('TS-PATCH-DT-04 contextFor provides profileContext unless null; resolve interpolates in that Context and disposes it', async () => {
  for (const r of CONTEXT_ROWS) {
    const dsh = stubDsh()
    const helper = new StubbedPatch(dsh)
    const ctx = await helper.contextFor(r.profile)
    assert.equal(T.profileKey in ctx.provided, r.provided, `row ${r.row}: ${r.why}`)
    if (r.provided) {
      assert.deepEqual(ctx.provided[T.profileKey], r.profile)
      assert.notEqual(ctx.provided[T.profileKey], r.profile, 'a copy')
      assert.ok(Object.isFrozen(ctx.provided[T.profileKey]))
    }
    const resolved = await helper.resolve(T.value, r.profile)
    assert.equal(resolved.value, T.value)
    assert.deepEqual(resolved.ctx.provided, ctx.provided, `row ${r.row}: resolve uses contextFor(profileContext)`)
    assert.equal(dsh.log.disposed, 1, `row ${r.row}: the resolve Context is disposed`)
  }
})

test('TS-PATCH-DT-05 a contextFor override calling super adds a service that resolve sees, from resolve\'s extra arguments', async () => {
  class WithService extends StubbedPatch {
    async contextFor(profileContext, service) {
      const ctx = await super.contextFor(profileContext)
      ctx.provide(T.service, service)
      return ctx
    }
  }
  const service = { tstest: true }
  const resolved = await new WithService(stubDsh()).resolve(T.value, { startedBundles: T.started }, service)
  assert.equal(resolved.ctx.provided[T.service], service)
  assert.ok(T.profileKey in resolved.ctx.provided, 'super still provides profileContext')
})
