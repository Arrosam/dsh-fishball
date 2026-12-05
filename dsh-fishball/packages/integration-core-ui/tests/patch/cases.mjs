/**
 * fishball-ui's rows as fishball-core's bundle patch carries them, read, composed and evaluated by the
 * current DSH (old test/v3/fishball-ui/package rows needing both packages: UI-BVA-01 inserted, UI-UC-06
 * rows, UI-DT-01, UI-EP-03, UI-EP-02 reverse, UI-UC-07 E1, UI-UC-08, NOCORE-ARCH). fishball-ui has no
 * patch of its own (117cb2a2): whether its rows exist and what they say is decided only by core's file.
 *
 * Techniques: a raw shape/order check, EP/BVA over startedBundles × HMR (UI-EP-03), composition (DSH's shipped layers then core's patch), a drift check
 * (ui-seam against core's contracts), EP over the moved files. Level: unit and integration (DSH's patch
 * loader and composer; core's client.js run in fishball-test-helpers' browser sandbox).
 */
import assert from 'node:assert/strict'
import fs from 'node:fs'
import path from 'node:path'
import { createBrowserSandbox } from 'fishball-test-helpers/browser-sandbox'
import { caseTest } from 'fishball-test-helpers/cases'
import { importDsh } from 'fishball-test-helpers/dsh'
import * as CONTRACTS from 'fishball-core/contracts'
import * as SEAM from 'fishball-shared/ui-seam'
import { show } from '../support/cases.mjs'
import { composedWithCore, corePatch, patches, rowOps, topLevelInserts } from '../support/core-patch.mjs'
import { NAMES } from '../support/names.mjs'
import { dirOf, fileOf, manifestOf } from '../support/packages.mjs'
import { CORE_CLIENT, CORE_SOURCES, CORE_SPLIT, HMR_STATES, ROWS, SEAM_DRIFT, STARTED } from './constants.mjs'

const DEP_FIELDS = Object.freeze(['dependencies', 'peerDependencies', 'optionalDependencies', 'devDependencies', 'bundleDependencies', 'bundledDependencies'])
const SOURCE = /\.(?:c|m)?js$/
const SPECIFIER = /(?:\bfrom\s*|\bimport\s*\(\s*|\brequire\s*\(\s*|\bimport\s+)['"]([^'"]+)['"]/g
const namesIn = (manifest) => DEP_FIELDS.flatMap((f) => { const v = manifest?.[f]; return Array.isArray(v) ? v : Object.keys(v ?? {}) })

/** Every shipped JS file of core's own folder (fishball-ui's ui/ and tests/ excluded: not core's code). */
function coreSources() {
  const dir = dirOf(NAMES.core)
  const out = []
  const walk = (abs) => {
    const rel = path.relative(dir, abs).split(path.sep)
    if (rel[0] === CORE_SOURCES.uiFolder || CORE_SOURCES.skipped.some((name) => rel.includes(name))) return
    if (fs.statSync(abs).isDirectory()) { for (const e of fs.readdirSync(abs)) walk(path.join(abs, e)); return }
    if (SOURCE.test(abs)) out.push(abs)
  }
  for (const f of manifestOf(NAMES.core).files ?? []) { const abs = path.join(dir, f); if (!f.startsWith('!') && fs.existsSync(abs)) walk(abs) }
  return out
}
/** Each `[key, actual, expected]` that differs, so one case reports every mismatch of its table. */
const mismatches = (rows) => rows.filter(([, actual, expected]) => actual !== expected)

export function registerPatchCases() {
  caseTest('UI-UC-08', 'main', `core's patch holds the ${ROWS.guards.length} UI guard rows as bare {id, disabled: true} ops, in order, inserts the UI component rows and no core-missing row (UI-BVA-01, UI-DT-01 rows)`, async () => {
    const patch = await corePatch()
    assert.deepEqual(rowOps(patch).filter((r) => ROWS.guards.includes(r.id)), ROWS.guards.map((id) => ({ id, disabled: true })))
    const inserted = topLevelInserts(patch).map((r) => r.id)
    assert.deepEqual(ROWS.componentIds.filter((id) => !inserted.includes(id)), [], 'not inserted at the top level')
    assert.equal(patches.insertedRows(patch).some((r) => r.id === ROWS.coreMissing), false, ROWS.coreMissing)
  })
  caseTest('UI-EP-03', 'startedBundles × HMR', 'the UI guard rows resolve to true for every startedBundles list (BVA: empty; a near name), HMR on and off: no per-bundle condition', async () => {
    const guards = rowOps(await corePatch()).filter((op) => ROWS.guards.includes(op.id))
    const wrong = []
    for (const [label, bundles] of STARTED) for (const hmr of HMR_STATES) for (const op of guards) {
      const value = await patches.resolve(op.disabled, patches.profileContextOf(bundles), hmr)
      if (value !== true) wrong.push(`${label} hmr=${hmr}: ${op.id} → ${show(value)}`)
    }
    assert.deepEqual(wrong, [])
  })
  caseTest('UI-UC-06', 'rows', "each UI component row is a path row of core's patch into fishball-ui's own file", async () => {
    const inserted = topLevelInserts(await corePatch())
    assert.deepEqual(mismatches(Object.entries(ROWS.component).map(([id, file]) => [id, patches.rowFile(inserted.find((r) => r.id === id)?.name), fileOf(NAMES.ui, file)])), [])
  })
  caseTest('UI-UC-06', 'rows', `fishball-ui's ${Object.keys(ROWS.subPackages).join(' and ')} are their own packages, each with its own ./client and dsh.client`, () => {
    for (const [folder, name] of Object.entries(ROWS.subPackages)) {
      const own = manifestOf(NAMES.ui, folder)
      assert.equal(own?.name, name)
      assert.ok(Object.hasOwn(own?.exports ?? {}, CORE_SOURCES.clientExport), folder + ' exports no ' + CORE_SOURCES.clientExport)
      assert.ok(own?.dsh?.client, folder + ' declares no dsh.client')
    }
  })
  caseTest('UI-DT-01', 'composed', "composed with DSH's own layers and core's patch: each UI component row once, each UI guard row present and finally disabled: true (NOCORE-ARCH)", async () => {
    const effective = await composedWithCore()
    assert.deepEqual(mismatches(ROWS.componentIds.map((id) => [id, patches.findRows(effective, id).length, 1])), [])
    assert.deepEqual(mismatches(ROWS.guards.map((id) => [id, patches.findRows(effective, id).at(-1)?.disabled, true])), [])
  })
  caseTest('UI-EP-02', 'reverse', 'fishball-core neither imports nor names fishball-ui in its shipped files and manifest (core is the backend; Q-G1)', () => {
    const named = namesIn(manifestOf(NAMES.core)).filter((n) => n === NAMES.ui)
    const imports = coreSources().flatMap((file) => [...fs.readFileSync(file, 'utf8').matchAll(SPECIFIER)].map((m) => ({ file: path.relative(dirOf(NAMES.core), file), spec: m[1] })))
      .filter(({ spec }) => spec === NAMES.ui || spec.startsWith(NAMES.ui + '/') || CORE_SOURCES.uiSpecifiers.some((prefix) => spec.startsWith(prefix)))
    assert.deepEqual([...named.map((n) => 'package.json: ' + n), ...imports.map((r) => r.file + ': ' + r.spec)], [])
  })
  caseTest('UI-UC-07', 'E1 drift', "fishball-shared's SEAM_STATUS equals core's contracts member by member", () => {
    for (const [key, [exported, member]] of Object.entries(SEAM_DRIFT)) {
      assert.ok(CONTRACTS[exported]?.[member], `core's contracts have no ${exported}.${member}`)
      assert.deepEqual(SEAM.SEAM_STATUS?.[key], CONTRACTS[exported][member], key)
    }
  })

  // ---------------------------------------------------------------- UI-UC-08: core's own rows and files after the split
  caseTest('UI-UC-08', 'main', `core's patch keeps ${CORE_SPLIT.guards.join(', ')} and the shipped presets disabled (plain true) and inserts ${CORE_SPLIT.ownPreset} and ${CORE_SPLIT.reorderRow.id} at ./${CORE_SPLIT.reorderRow.file}`, async () => {
    const patch = await corePatch()
    const ops = rowOps(patch)
    assert.deepEqual(mismatches([...CORE_SPLIT.guards, ...CORE_SPLIT.shippedPresets].map((id) => [id, ops.find((r) => r.id === id)?.disabled, true])), [])
    const inserted = topLevelInserts(patch)
    assert.ok(inserted.some((r) => r.id === CORE_SPLIT.ownPreset), CORE_SPLIT.ownPreset)
    const row = inserted.find((r) => r.id === CORE_SPLIT.reorderRow.id)
    assert.equal(patches.rowFile(row?.name), fileOf(NAMES.core, CORE_SPLIT.reorderRow.file), show(row))
  })
  caseTest('UI-UC-08', 'gone', `core has none of ${CORE_SPLIT.gone.join(', ')} (fishball-ui's)`, () => {
    assert.deepEqual(CORE_SPLIT.gone.filter((file) => fs.existsSync(fileOf(NAMES.core, file))), [])
  })
  caseTest('UI-UC-08', 'constants', `core's contracts no longer export ${CORE_SPLIT.movedExport} (fishball-shared's)`, () => {
    assert.equal(Object.hasOwn(CONTRACTS, CORE_SPLIT.movedExport), false)
    assert.ok(SEAM[CORE_SPLIT.movedExport], 'fishball-shared exports no ' + CORE_SPLIT.movedExport)
  })
  caseTest('UI-UC-08', 'client', `core's client.js registers fishball-core and loads only its own chunks (${CORE_CLIENT.chunks.join(', ')}; no fishball-ui chunk)`, async () => {
    const page = createBrowserSandbox({ lang: 'en', baseURI: CORE_CLIENT.base, fetch: async () => new Response('', { status: 404 }) })
    page.runFile(fileOf(NAMES.core, CORE_CLIENT.file))
    const entry = page.registrations.find((r) => r.chunk === undefined)
    assert.equal(entry?.id, CORE_CLIENT.moduleId)
    const loads = []
    const standIn = (spec) => new Proxy({}, { get: (_t, key) => (typeof key === 'string' ? { name: CORE_CLIENT.partName(spec), apply() {} } : undefined) })
    const require = Object.assign((spec) => { throw new Error('unexpected require ' + spec) }, { async: async (spec) => { loads.push(spec); return standIn(spec) }, asset: (r) => r })
    const exported = entry.factory(require)
    const plugin = exported?.default ?? exported
    const { Context } = await importDsh('cordis')
    const root = new Context()
    for (const name of plugin.inject ?? []) if (typeof name === 'string') root.provide(name, new Proxy({}, { get: () => () => () => {} }))
    const fiber = root.plugin(plugin)
    await fiber
    await new Promise((resolve) => setTimeout(resolve, 0))
    await fiber.dispose?.()
    assert.deepEqual(loads, [...CORE_CLIENT.chunks])
  })
}