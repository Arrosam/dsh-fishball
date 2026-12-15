/**
 * The helpers' own behaviour: suite discovery, case naming, the DSH versions a run covers, and the
 * version binding of a repository module. Techniques: EP (discovery partitions, matrix set / unset),
 * BVA (row numbering), regression (a nested package's suites are not its parent's).
 */
import assert from 'node:assert/strict'
import { execFileSync } from 'node:child_process'
import fs from 'node:fs'
import os from 'node:os'
import path from 'node:path'
import test from 'node:test'
import { caseName } from '../src/cases.mjs'
import { ENV, RELEASE_MATRIX } from '../src/constants.mjs'
import { currentVersion } from '../src/config.mjs'
import { suiteFiles } from '../src/runner/run.mjs'
import { boundUrl, versionOf } from '../src/sdk.mjs'
import { REPO } from '../src/repo.mjs'

const tree = (t, files) => {
  const root = fs.mkdtempSync(path.join(fs.realpathSync(os.tmpdir()), 'dsh-test-helpers-'))
  for (const [file, text] of Object.entries(files)) { fs.mkdirSync(path.dirname(path.join(root, file)), { recursive: true }); fs.writeFileSync(path.join(root, file), text) }
  t.after(() => fs.rmSync(root, { recursive: true, force: true }))
  return root
}
const rel = (root, files) => files.map((f) => path.relative(root, f).split(path.sep).join('/'))

test('HLP-EP-01 discovery includes nested tests and shipped components, not non-suites or ignored directories', (t) => {
  const root = tree(t, {
    'package.json': '{}', 'tests/a.test.mjs': '', 'tests/sub/b.test.mjs': '', 'tests/c.mjs': '',
    'src/d.test.mjs': '', 'src/tests/e.test.mjs': '', 'ui/package.json': '{}', 'ui/tests/component.test.mjs': '',
    'node_modules/x/tests/ignored.test.mjs': '', '.runtime/tests/ignored.test.mjs': '',
  })
  assert.deepEqual(rel(root, suiteFiles(root)), ['src/tests/e.test.mjs', 'tests/a.test.mjs', 'tests/sub/b.test.mjs', 'ui/tests/component.test.mjs'])
})

test('HLP-EP-02 a nested workspace package keeps its suites: the parent package does not run them', (t) => {
  const root = tree(t, { 'package.json': '{}', 'tests/own.test.mjs': '', 'inner/package.json': '{}', 'inner/tests/nested.test.mjs': '' })
  const inner = path.join(root, 'inner')
  assert.deepEqual(rel(root, suiteFiles(root, [inner])), ['tests/own.test.mjs'])
  assert.deepEqual(rel(inner, suiteFiles(inner, [inner])), ['tests/nested.test.mjs'])
})

test('HLP-EP-09 the connector package runs the suites of its ui component; no other product package runs another package\'s suites', () => {
  const connector = suiteFiles(path.join(REPO, 'packages', 'dsh-connector'))
  assert.ok(connector.some((f) => f.includes(path.join('dsh-connector', 'ui', 'tests'))), 'the ui component suites are the connector package\'s')
  for (const dir of fs.readdirSync(path.join(REPO, 'packages')).map((n) => path.join(REPO, 'packages', n)).filter((d) => fs.existsSync(path.join(d, 'package.json')))) {
    for (const file of suiteFiles(dir)) assert.ok(file.startsWith(dir + path.sep), file + ' runs outside ' + dir)
  }
})

test('HLP-BVA-01 case names: a numeric row reads "row <n>", any other row is used as written', () => {
  assert.equal(caseName('0.2.2-rc.3', 'X-EP-01', 1, 't'), 'X-EP-01 row 1 [SDK 0.2.2-rc.3] t')
  assert.equal(caseName('0.2.2-rc.3', 'X-EP-01', '10 max', 't'), 'X-EP-01 row 10 max [SDK 0.2.2-rc.3] t')
  assert.equal(caseName('0.2.2-rc.3', 'X-UC-01', 'main 2', 't'), 'X-UC-01 main 2 [SDK 0.2.2-rc.3] t')
})

/** The runner's explicit SDK selection, which a matrix must agree with (src/config.mjs). */
const SELECTED = 'FBTEST_DSH_VERSION'
/** The versions a fresh process would cover with `env` (config is read at import time); an undefined value removes that variable. */
const coveredWith = (env) => {
  const merged = Object.fromEntries(Object.entries({ ...process.env, ...env }).filter(([, value]) => value !== undefined))
  return JSON.parse(execFileSync(process.execPath, ['--input-type=module', '-e',
    "import { runVersions } from './src/config.mjs'; console.log(JSON.stringify(runVersions()))"], { cwd: path.join(import.meta.dirname, '..'), env: merged, encoding: 'utf8', stdio: ['ignore', 'pipe', 'pipe'] }))
}
const NOT_INSTALLED = '0.0.0-not-installed'

test('HLP-EP-04 an explicit current SDK is used with the throwaway HOME when no matrix is set', () => {
  const env = { [ENV.current]: currentVersion(), [ENV.matrix]: '' }
  assert.deepEqual(coveredWith(env), [currentVersion()])
})

test('HLP-EP-05 the release matrix covers every listed version, in order', () => {
  const installed = RELEASE_MATRIX.filter((v) => { try { coveredWith({ [ENV.matrix]: v }); return true } catch { return false } })
  assert.ok(installed.length > 0, 'no release-matrix DSH is installed')
  assert.deepEqual(coveredWith({ [ENV.matrix]: installed.join(',') }), installed)
})

test('HLP-EP-06 a matrix naming a DSH that is not installed fails the run instead of silently skipping it', () => {
  // No explicit selection: with one, a differing matrix is refused earlier as a conflict (HLP-EP-10).
  assert.throws(() => coveredWith({ [SELECTED]: undefined, [ENV.matrix]: NOT_INSTALLED }), new RegExp(NOT_INSTALLED.replaceAll('.', '\\.') + '.*not installed'))
})

test('HLP-EP-10 an explicit SDK selection and a matrix naming anything else conflict, whatever is installed', () => {
  for (const matrix of [NOT_INSTALLED, currentVersion() + ',' + NOT_INSTALLED]) {
    assert.throws(() => coveredWith({ [SELECTED]: currentVersion(), [ENV.matrix]: matrix }), /DSH_TEST_MATRIX conflicts with FBTEST_DSH_VERSION/, matrix)
  }
  assert.deepEqual(coveredWith({ [SELECTED]: currentVersion(), [ENV.matrix]: currentVersion() }), [currentVersion()], 'the same version is no conflict')
})

test('HLP-ST-01 a bound module URL carries its version; a URL outside the repository carries none', () => {
  const url = boundUrl('0.2.2-rc.3', path.join(REPO, 'package.json'))
  assert.equal(versionOf(url), '0.2.2-rc.3')
  assert.equal(versionOf('file:///elsewhere/x.js?dshsdk=0.2.2-rc.3'), undefined)
})