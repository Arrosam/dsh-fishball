// Packaging (R5, PG-MF-*): static manifest and patch facts, checked once per run (no DSH page, no
// SDK loop). The umbrella repeats its members' install rows in its own patch (DSH makes only a
// profile's direct dependencies bundles); PG-MF-03 keeps those copies equal to the members' patches.
import assert from 'node:assert/strict'
import fs from 'node:fs'
import path from 'node:path'
import test from 'node:test'
import { currentVersion } from 'dsh-connector-test-helpers/config'
import { importSdk } from 'dsh-connector-test-helpers/sdk'
import { UMBRELLA } from './constants.mjs'

/** The patch label DSH records for a parse (a name only; it does not change the rows). */
const PATCH_LABEL = 'fbtest-connector-amenities'
const manifestOf = (dir) => JSON.parse(fs.readFileSync(path.join(dir, 'package.json'), 'utf8'))
/** The rows a package's bundle patch inserts, read as the current DSH reads a bundle (dsh-app-boot). */
async function insertedRows(dir) {
  const boot = await importSdk(currentVersion(), '@deepseek-ai/dsh-app-boot')
  return boot.bundlePatchPaths(dir, manifestOf(dir).dsh.bundle)
    .flatMap((file) => boot.loadOverlayPatches(PATCH_LABEL, file)).flatMap((op) => op.insert ?? [])
}

test('PG-MF-01/02 the umbrella\'s dsh.client.inject includes ' + UMBRELLA.clientInject + '; the members and the umbrella depend on and bundle ' + UMBRELLA.library, () => {
  assert.ok(manifestOf(path.dirname(UMBRELLA.manifest)).dsh?.client?.inject?.includes(UMBRELLA.clientInject))
  for (const dir of UMBRELLA.libraryUsers) {
    const manifest = manifestOf(dir)
    assert.ok(manifest.dependencies?.[UMBRELLA.library], path.basename(dir) + ' depends on it')
    assert.ok([...(manifest.bundleDependencies ?? []), ...(manifest.bundledDependencies ?? [])].includes(UMBRELLA.library), path.basename(dir) + ' bundles it')
  }
})

test('PG-MF-03 the umbrella\'s patch inserts its own row, then each member\'s own patch rows unchanged and in order', async () => {
  const [own, ...members] = await insertedRows(path.dirname(UMBRELLA.manifest))
  assert.equal(own.id, UMBRELLA.id)
  const expected = []
  for (const member of UMBRELLA.rows) expected.push(...await insertedRows(path.dirname(member.configModule)))
  assert.deepEqual(members, expected)
})
