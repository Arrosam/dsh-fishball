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

test('EP: the only peer dependency is schemastery', () => {
  assert.deepEqual(Object.keys(MANIFEST.peerDependencies ?? {}), PEERS)
})

test('EP: the standalone patch mounts only the consultant and its advisor-only preset', patchCase, () => {
  assert.deepEqual(rows.map((row) => row.id).sort(), [ROW.id, PRESET.id].sort())
  assert.deepEqual(rows.find((row) => row.id === ROW.id), ROW)
  const preset = rows.find((row) => row.id === PRESET.id)
  assert.equal(preset.name, PRESET.name)
  assert.equal(preset.config.id, PRESET.presetId)
  assert.deepEqual(preset.config.plugins, [ADVISOR_ROW])
})
