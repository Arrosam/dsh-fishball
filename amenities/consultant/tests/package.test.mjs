// The package's data: manifest exports, files, peers, the retired CONTRACT.md, and the rows its own
// cordis.patch.yml inserts, as the installed DSH's overlay patch loader parses them.
import assert from 'node:assert/strict'
import fs from 'node:fs'
import path from 'node:path'
import test from 'node:test'
import { importDsh } from './support/sdk.mjs'

const PACKAGE_DIR = path.resolve(import.meta.dirname, '..')
const MANIFEST = JSON.parse(fs.readFileSync(path.join(PACKAGE_DIR, 'package.json'), 'utf8'))
const EXPORTS = Object.freeze({ '.': './index.js', './client': './client.js', './package.json': './package.json', './advisor': './src/advisor.js' })
const RETIRED_FILE = 'CONTRACT.md'
const PEERS = Object.freeze(['@deepseek-ai/schemastery'])
const PATCH_LOADER = 'dsh-app-boot'
const PATCH_LABEL = 'fbtest-consultant'
const ROW = Object.freeze({ id: 'fishball-consultant', name: 'fishball-consultant', config: {} })
const PRESET = Object.freeze({ id: 'preset-fishball-consultant', name: '@deepseek-ai/dsh-agent-preset', presetId: 'fishball-consultant' })
const ADVISOR_ROW = Object.freeze({ id: 'fishball-consultant-advisor', name: 'fishball-consultant/advisor' })

/** The top-level rows the package's own patch inserts, or undefined without an installed DSH. */
async function insertedRows() {
  const boot = await importDsh(PATCH_LOADER)
  if (!boot) return undefined
  const file = path.join(PACKAGE_DIR, MANIFEST.dsh.bundle.patch)
  return boot.loadOverlayPatches(PATCH_LABEL, file).flatMap((patch) => patch?.insert ?? [])
}
const rows = await insertedRows()
const patchCase = { skip: rows ? false : 'no installed DSH: no patch loader' }

test('EP: exports include ./advisor -> ./src/advisor.js, ., ./client and ./package.json', () => {
  for (const [key, target] of Object.entries(EXPORTS)) assert.equal(MANIFEST.exports[key], target, key)
})

test('EP: CONTRACT.md is retired: not in files and not on disk', () => {
  assert.ok(!MANIFEST.files.includes(RETIRED_FILE))
  assert.equal(fs.existsSync(path.join(PACKAGE_DIR, RETIRED_FILE)), false)
})

test('EP: the only peer dependency is schemastery', () => {
  assert.deepEqual(Object.keys(MANIFEST.peerDependencies ?? {}), PEERS)
})

test('EP: the patch inserts the consultant row with an empty config', patchCase, () => {
  assert.deepEqual(rows.filter((row) => row.id === ROW.id), [ROW])
})

test('EP: the patch inserts the consultant preset, whose only plugin is the advisor', patchCase, () => {
  const presets = rows.filter((row) => row.id === PRESET.id)
  assert.equal(presets.length, 1)
  const [preset] = presets
  assert.equal(preset.name, PRESET.name)
  assert.equal(preset.config.id, PRESET.presetId)
  assert.deepEqual(preset.config.plugins, [ADVISOR_ROW])
})

test('EP: the patch inserts exactly these two rows', patchCase, () => {
  assert.deepEqual(rows.map((row) => row.id).sort(), [ROW.id, PRESET.id].sort())
})
