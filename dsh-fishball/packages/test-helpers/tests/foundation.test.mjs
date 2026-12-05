/**
 * fishball-test-helpers' own cases: the current-DSH choice, the release matrix, case names and the
 * package catalogue. Techniques: EP over the version sources and the catalogue's packages, BVA on the
 * case-name row part. (The independence rule is scripts/test-independence.mjs, tested with the runner.)
 */
import assert from 'node:assert/strict'
import path from 'node:path'
import test from 'node:test'
import { caseName } from '../cases.mjs'
import { DSH_VERSION, RELEASE_MATRIX, SUPPORTED, isInstalled, launcherVersion } from '../dsh.mjs'
import { exportPath, packageByName, packages } from '../packages.mjs'

const T = Object.freeze({ core: 'fishball-core', ui: 'fishball-ui', self: 'fishball-test-helpers', client: './client', missing: './fbtest-missing' })

test('HLP-DSH-EP-01 the current DSH is installed and is the launcher\'s unless FBTEST_DSH_VERSION names one', () => {
  assert.ok(isInstalled(DSH_VERSION))
  assert.equal(DSH_VERSION, process.env.FBTEST_DSH_VERSION ?? launcherVersion())
})

test('HLP-DSH-EP-02 the release matrix holds every supported version and the current launcher version, once each', () => {
  for (const v of SUPPORTED) assert.ok(RELEASE_MATRIX.includes(v), v)
  if (launcherVersion()) assert.ok(RELEASE_MATRIX.includes(launcherVersion()))
  assert.equal(new Set(RELEASE_MATRIX).size, RELEASE_MATRIX.length)
})

test('HLP-CASE-BVA-01 case names: a digit row is "row n", any other part as given, an empty part is left out', () => {
  assert.equal(caseName('X-DT-01', 3, 't', '9.9.9'), 'X-DT-01 row 3 [DSH 9.9.9] t')
  assert.equal(caseName('X-DT-01', '0b', 't', '9.9.9'), 'X-DT-01 row 0b [DSH 9.9.9] t')
  assert.equal(caseName('X-UC-01', 'main 2', 't', '9.9.9'), 'X-UC-01 main 2 [DSH 9.9.9] t')
  assert.equal(caseName('X-UC-01', '', 't', '9.9.9'), 'X-UC-01 [DSH 9.9.9] t')
  assert.equal(caseName('X-UC-01', undefined, 't', '9.9.9'), 'X-UC-01 [DSH 9.9.9] t')
})

test('HLP-PKG-EP-01 the catalogue finds Fishball packages by name (fishball-ui inside core\'s folder too), their exports, and the helpers declare no dependency', () => {
  for (const name of [T.core, T.ui, 'fishball-heartbeat', 'fishball-taskboard', 'fishball-consultant', 'fishball-shared', T.self]) assert.ok(packages().has(name), name)
  const core = packageByName(T.core)
  const ui = packageByName(T.ui)
  assert.equal(path.dirname(ui.abs), core.abs, "fishball-ui is its own package inside core's folder")
  assert.equal(exportPath(T.ui, T.client), path.join(ui.abs, ui.manifest.exports[T.client]))
  assert.throws(() => exportPath(T.ui, T.missing), /exports no/)
  assert.throws(() => packageByName(T.missing), /unknown package/)
  assert.deepEqual(packageByName(T.self).uses, [], 'fishball-test-helpers declares no dependency')
})
