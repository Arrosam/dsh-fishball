/**
 * RC4-CUA: fishball-core's bundle patch switches DSH's computer use off in the Fishball profile (the
 * lead's requirement R1–R4, 2026-12-19; constants.mjs). Level: integration, offline: core's
 * cordis.patch.yml and an owner profile patch are parsed by the current DSH's dsh-app-boot
 * (loadOverlayPatches) and composed over DSH's shipped bundles (dsh-base, dsh-web-app) by its
 * composeEntries, which is cordis-plugin-include's applyEntryPatches; the effective ui-cua config is
 * validated by the installed @deepseek-ai/dsh-cua's own exported Config. Nothing of core's code is loaded.
 *
 * | Case | Technique | Input | Expected |
 * |---|---|---|---|
 * | RC4-CUA-R1-EP-01 | EP (the guard entry) | core's patch alone | one non-insert ui-cua entry, keys exactly id + config, config exactly {enabled:false}; no ui-cua row inserted |
 * | RC4-CUA-R2-EP-01, -R2-EP-02, -R3-DT-01 | DT rule 1 (no owner layer) | shipped bundles + core | one ui-cua row, config {enabled:false} carried explicitly; every other field (name, `disabled`) the shipped row's; Config yields enabled false |
 * | RC4-CUA-R3-DT-02 | DT rule 2 | + owner {enabled:true} after core | config {enabled:true}; Config yields true; name and `disabled` unchanged |
 * | RC4-CUA-R3-DT-03 | DT rule 3, EP (owner agrees) | + owner {enabled:false} after core | config {enabled:false} |
 * | RC4-CUA-R3-DT-04 | DT rule 4 (order) | owner {enabled:true} before core | core's later patch wins: {enabled:false} |
 * | RC4-CUA-R4-EP-01 | EP (DSH without the Web CUA rows) | shipped bundles minus dsh-web-app's cua.patch.yml + core | no throw, no ui-cua row, exactly one new warning (ui-cua not found); every other row as composed with the CUA rows |
 * | RC4-CUA-R4-BVA-01 | BVA (empty entry list) | core alone over nothing | no throw, no ui-cua row, one ui-cua not-found warning; core's own inserted rows composed |
 */
import assert from 'node:assert/strict'
import fs from 'node:fs'
import path from 'node:path'
import { caseTest } from 'fishball-test-helpers/cases'
import { dshPackageDir, importDsh } from 'fishball-test-helpers/dsh'
import { DshPatchHelper } from 'fishball-test-helpers/dsh-patch'
import { TempDirsHelper } from 'fishball-test-helpers/temp-dirs'
import { corePatchRows } from '../support/core-static.mjs'
import { CUA, DSH, GUARD, ID, ORDER, OWNER, SCRATCH } from './constants.mjs'

const json = (value) => JSON.stringify(value)
const patches = new DshPatchHelper({ label: SCRATCH.label })
const temp = new TempDirsHelper()

/** Which entry list core's patch is composed over: DSH's shipped bundles with or without the Web CUA rows, or nothing. */
const BASE = Object.freeze({
  full: Object.freeze({ shipped: true, withCua: true }),
  noCua: Object.freeze({ shipped: true, withCua: false }),
  empty: Object.freeze({ shipped: false, withCua: false }),
})

const cuaPatchFile = () => path.resolve(dshPackageDir(CUA.webBundle), CUA.patchFile)
/** Every patch file of DSH's shipped bundles, in the order a profile composes them (their manifests' dsh.bundle). */
async function shippedPatchFiles() {
  const boot = await importDsh(DSH.boot)
  return DSH.shipped.flatMap((name) => {
    const dir = dshPackageDir(name)
    const manifest = JSON.parse(fs.readFileSync(path.join(dir, DSH.manifest), DSH.encoding))
    return boot.bundlePatchPaths(dir, manifest.dsh.bundle).map((file) => path.resolve(file))
  })
}

/** DSH's composed entry list over `base`, then `layers` (patch lists) in order, with the warnings of skipped patches. */
async function compose(base, layers = []) {
  const boot = await importDsh(DSH.boot)
  const files = base.shipped ? (await shippedPatchFiles()).filter((file) => base.withCua || file !== cuaPatchFile()) : []
  const warnings = []
  const rows = boot.composeEntries([...files.map((file) => boot.loadOverlayPatches(SCRATCH.label, file)), ...layers], (message) => warnings.push(message))
  return { rows, warnings }
}

/** The one ui-cua row of a composed list. */
function cuaRow(rows) {
  const found = patches.findRows(rows, CUA.rowId)
  assert.equal(found.length, 1, CUA.rowId + ' rows: ' + json(found))
  return found[0]
}
const withoutKey = (row, key) => Object.fromEntries(Object.entries(row).filter(([k]) => k !== key))
const topInsertedIds = (layer) => layer.flatMap((entry) => entry?.[GUARD.insertKey] ?? []).map((row) => row?.id)
/** DSH's patch applier's skip warning for the ui-cua entry (composeEntries quotes the id as JSON). */
const isCuaNotFound = (warning) => warning.includes(json(CUA.rowId)) && warning.includes(DSH.notFound)

/** `enabled` as the installed dsh-cua's own Config validates a row config (a volatile cell is read as dsh-cua's apply reads it). */
async function validatedEnabled(config) {
  const schema = (await importDsh(CUA.configPackage))[CUA.configExport]
  const value = schema(structuredClone(config))[GUARD.enabledKey]
  return typeof value?.[CUA.volatileRead] === 'function' ? value[CUA.volatileRead]() : value
}

/** An owner profile patch setting the ui-cua row's config, written as YAML and parsed by DSH like a profile patch. */
async function ownerLayer(t, config) {
  const dir = temp.make(SCRATCH.prefix)
  t.after(() => temp.remove(dir))
  const file = path.join(dir, SCRATCH.ownerFile)
  const [{ stringifyEntryYaml }, boot] = await Promise.all([importDsh(DSH.include), importDsh(DSH.boot)])
  fs.writeFileSync(file, stringifyEntryYaml([{ id: CUA.rowId, [GUARD.configKey]: config }]))
  return boot.loadOverlayPatches(SCRATCH.label, file)
}
/** The layers after DSH's shipped bundles: core's patch and, when given, the owner's on its side of core. */
async function layersOf(t, core, owner, order) {
  if (owner === null) return [core]
  const layer = await ownerLayer(t, owner)
  return order === ORDER.afterCore ? [core, layer] : [layer, core]
}

/** [ids, row, title, owner config (null: no owner layer), the owner layer's order, expected composed config]. */
const R3 = Object.freeze([
  [[ID.r2Composed, ID.r2Config, ID.r3[0]].join(' '), 'no owner', "over DSH's shipped bundles core's patch alone composes ui-cua's config to exactly {enabled:false}", null, null, GUARD.config],
  [ID.r3[1], 'owner on', "the owner's profile patch after core enables computer use again", OWNER.enables, ORDER.afterCore, OWNER.enables],
  [ID.r3[2], 'owner off', "the owner's profile patch after core keeping it off", OWNER.disables, ORDER.afterCore, OWNER.disables],
  [ID.r3[3], 'owner first', "an owner layer composed before core loses to core's later patch", OWNER.enables, ORDER.beforeCore, GUARD.config],
])

export function registerUiCuaGuardCases() {
  caseTest(ID.r1, 'core patch', `core's patch has one non-insert ${CUA.rowId} entry with exactly ${GUARD.keys.join(' and ')}, config exactly ${json(GUARD.config)}, and inserts no ${CUA.rowId} row`, async () => {
    const core = await corePatchRows()
    const entries = core.filter((entry) => entry?.id === CUA.rowId)
    assert.equal(entries.length, 1, CUA.rowId + ' entries: ' + json(entries))
    assert.deepEqual(Object.keys(entries[0]).sort(), GUARD.keys, 'no disabled, name, insert or other field')
    assert.deepEqual(entries[0][GUARD.configKey], GUARD.config)
    assert.deepEqual(patches.insertedRows(core).filter((row) => row?.id === CUA.rowId), [], 'rows core inserts')
  })

  for (const [ids, row, title, owner, order, expected] of R3) {
    caseTest(ids, row, title, async (t) => {
      const core = await corePatchRows()
      const shipped = cuaRow((await compose(BASE.full)).rows)
      const effective = cuaRow((await compose(BASE.full, await layersOf(t, core, owner, order))).rows)
      assert.equal(shipped.name, CUA.moduleName, "DSH's shipped row")
      assert.deepEqual(effective[GUARD.configKey], expected)
      // dsh-cua's default for enabled differs between DSH releases, so the value must be in the row itself.
      assert.ok(Object.hasOwn(effective[GUARD.configKey], GUARD.enabledKey), 'enabled is carried explicitly: ' + json(effective[GUARD.configKey]))
      assert.deepEqual(withoutKey(effective, GUARD.configKey), withoutKey(shipped, GUARD.configKey), 'name, disabled and every other field are the shipped row\'s')
      assert.equal(await patches.resolve(effective.disabled, null), await patches.resolve(shipped.disabled, null), 'the platform test resolves as shipped')
      assert.equal(await validatedEnabled(effective[GUARD.configKey]), expected[GUARD.enabledKey], CUA.moduleName + ' Config')
    })
  }

  caseTest(ID.r4Web, 'no Web CUA rows', `over a DSH without ${CUA.webBundle}'s ${CUA.patchFile} core's patch composes without throwing, only adds the ${CUA.rowId} not-found warning, and every other row is as with the CUA rows`, async () => {
    const boot = await importDsh(DSH.boot)
    const core = await corePatchRows()
    assert.ok((await shippedPatchFiles()).includes(cuaPatchFile()), CUA.patchFile + ' is one of the shipped patch files')
    assert.deepEqual(patches.findRows((await compose(BASE.noCua)).rows, CUA.rowId), [], 'precondition: no ' + CUA.rowId + ' row')
    const full = await compose(BASE.full, [core])
    const guarded = await compose(BASE.noCua, [core])
    assert.deepEqual(patches.findRows(guarded.rows, CUA.rowId), [])
    const added = guarded.warnings.filter((warning) => !full.warnings.includes(warning))
    assert.equal(added.length, 1, 'new warnings: ' + json(added))
    assert.ok(isCuaNotFound(added[0]), added[0])
    const cuaIds = new Set(topInsertedIds(boot.loadOverlayPatches(SCRATCH.label, cuaPatchFile())))
    assert.deepEqual(guarded.rows, full.rows.filter((row) => !cuaIds.has(row?.id)))
  })

  caseTest(ID.r4Empty, 'empty list', `core's patch over an empty entry list composes without throwing, warns once that ${CUA.rowId} is not found and still inserts its own rows`, async () => {
    const core = await corePatchRows()
    const { rows, warnings } = await compose(BASE.empty, [core])
    assert.deepEqual(patches.findRows(rows, CUA.rowId), [])
    assert.equal(warnings.filter(isCuaNotFound).length, 1, 'warnings: ' + json(warnings))
    assert.deepEqual(rows.map((row) => row?.id), topInsertedIds(core))
  })
}
