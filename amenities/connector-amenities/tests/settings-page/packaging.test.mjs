// Packaging (R5, PG-MF-*): static manifest and patch facts, checked once per run (no DSH page, no
// SDK loop). The umbrella repeats its members' install rows in its own patch (DSH makes only a
// profile's direct dependencies bundles); PG-MF-03 keeps those copies equal to the members' patches.
import assert from 'node:assert/strict'
import fs from 'node:fs'
import path from 'node:path'
import test from 'node:test'
import { DshPatchHelper } from 'fishball-test-helpers/dsh-patch'
import { MANIFESTS, UMBRELLA } from './constants.mjs'

const manifestOf = (dir) => JSON.parse(fs.readFileSync(path.join(dir, 'package.json'), 'utf8'))

test('PG-MF-01 the umbrella\'s dsh.client.inject includes ' + UMBRELLA.clientInject + '; the members and the umbrella depend on and bundle dsh-connector-shared', () => {
  assert.ok(manifestOf(path.dirname(UMBRELLA.manifest)).dsh?.client?.inject?.includes(UMBRELLA.clientInject))
  for (const m of MANIFESTS) {
    const manifest = manifestOf(m.dir)
    const bundled = [...(manifest.bundleDependencies ?? []), ...(manifest.bundledDependencies ?? [])]
    for (const name of m.depends) assert.ok(manifest.dependencies?.[name], path.basename(m.dir) + ' depends on ' + name)
    for (const name of m.bundles) assert.ok(bundled.includes(name), path.basename(m.dir) + ' bundles ' + name)
  }
})

test('PG-MF-03 the umbrella\'s patch inserts its own row, then each member\'s own patch rows unchanged and in order', async () => {
  const patches = new DshPatchHelper()
  const rowsOf = async (dir) => (await patches.load(path.join(dir, manifestOf(dir).dsh.bundle.patch))).flatMap((op) => op.insert ?? [])
  const [own, ...members] = await rowsOf(path.dirname(UMBRELLA.manifest))
  assert.equal(own.id, UMBRELLA.id)
  const expected = []
  for (const member of UMBRELLA.rows) expected.push(...await rowsOf(path.dirname(member.configModule)))
  assert.deepEqual(members, expected)
})
