// Packaging (PG-MF-*): static manifest and patch facts of the part's host, checked once per run (no
// DSH page, no SDK loop). dsh-agent-connector depends on and bundles its members (owner decision
// 2026-12-05) and repeats their install rows in its own patch (DSH makes only a profile's direct
// dependencies bundles); PG-MF-03 keeps those copies equal to the members' own patches and to the
// all-in-one bundle's.
import assert from 'node:assert/strict'
import fs from 'node:fs'
import path from 'node:path'
import test from 'node:test'
import { pathToFileURL } from 'node:url'
import { currentVersion } from 'dsh-connector-test-helpers/config'
import { importSdk } from 'dsh-connector-test-helpers/sdk'
import { PACKAGING } from './constants.mjs'

/** The patch label DSH records for a parse (a name only; it does not change the rows). */
const PATCH_LABEL = 'fbtest-connector-amenities'
const manifestOf = (dir) => JSON.parse(fs.readFileSync(path.join(dir, 'package.json'), 'utf8'))
const bundledOf = (manifest) => [...(manifest.bundleDependencies ?? []), ...(manifest.bundledDependencies ?? [])]
/** The rows a package's bundle patch inserts, read as the current DSH reads a bundle (dsh-app-boot). */
async function insertedRows(dir) {
  const boot = await importSdk(currentVersion(), '@deepseek-ai/dsh-app-boot')
  return boot.bundlePatchPaths(dir, manifestOf(dir).dsh.bundle)
    .flatMap((file) => boot.loadOverlayPatches(PATCH_LABEL, file)).flatMap((op) => op.insert ?? [])
}
const memberRows = async () => (await Promise.all(PACKAGING.members.map(insertedRows))).flat()
const byId = (rows, ids) => ids.map((id) => rows.find((r) => r.id === id))
/** DSH reads a package-relative row name (./…) as the file URL inside the package. */
const resolvedName = (dir, name) => (name.startsWith('./') ? pathToFileURL(path.resolve(dir, name)).href : name)

test('PG-MF-01 dsh-agent-connector depends on its members and ' + PACKAGING.library + ' at its version and on ' + [...Object.keys(PACKAGING.external), ...PACKAGING.ranged].join(', ') + ', bundles exactly ' + PACKAGING.bundled.join(', ') + ', ships ' + PACKAGING.shippedFile + ' and injects ' + PACKAGING.clientInject, () => {
  const manifest = manifestOf(PACKAGING.dir)
  for (const name of PACKAGING.internal) assert.equal(manifest.dependencies?.[name], manifest.version, name + ' is pinned to the connector\'s own version')
  for (const [name, pin] of Object.entries(PACKAGING.external)) assert.equal(manifest.dependencies?.[name], pin, name + ' pin')
  for (const name of PACKAGING.ranged) assert.ok(manifest.dependencies?.[name], name + ' is a dependency')
  assert.deepEqual([...bundledOf(manifest)].sort(), [...PACKAGING.bundled].sort(), 'bundleDependencies')
  assert.ok(manifest.files?.includes(PACKAGING.shippedFile), 'files lists ' + PACKAGING.shippedFile + ': ' + JSON.stringify(manifest.files))
  assert.ok(fs.existsSync(path.join(PACKAGING.dir, PACKAGING.shippedFile)), PACKAGING.shippedFile + ' exists')
  assert.ok(manifest.dsh?.client?.inject?.includes(PACKAGING.clientInject))
})

test('PG-MF-02 the connector and each member depend on and bundle ' + PACKAGING.library, () => {
  for (const dir of PACKAGING.libraryUsers) {
    const manifest = manifestOf(dir)
    assert.ok(manifest.dependencies?.[PACKAGING.library], path.basename(dir) + ' depends on it')
    assert.ok(bundledOf(manifest).includes(PACKAGING.library), path.basename(dir) + ' bundles it')
  }
})

test('PG-MF-03 the connector\'s patch inserts its own rows, then each member\'s own patch rows unchanged and in order', async () => {
  const rows = await insertedRows(PACKAGING.dir)
  const own = rows.slice(0, PACKAGING.ownRows.length)
  assert.deepEqual(own.map(({ id, name }) => ({ id, name })), PACKAGING.ownRows.map(({ id, name }) => ({ id, name: resolvedName(PACKAGING.dir, name) })))
  const members = await memberRows()
  assert.deepEqual(members.map((r) => r.id), PACKAGING.memberRowIds, 'fixture: the members\' own rows')
  assert.deepEqual(rows.slice(PACKAGING.ownRows.length), members)
})

test('PG-MF-04 the all-in-one bundle\'s patch inserts the same member rows as the members\' own patches', async () => {
  const members = await memberRows()
  assert.deepEqual(byId(await insertedRows(PACKAGING.rootBundle), PACKAGING.memberRowIds), members)
})
