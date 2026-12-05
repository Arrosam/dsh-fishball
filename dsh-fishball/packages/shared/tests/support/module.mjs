/**
 * fishball-shared's test support: the published-module checks its suites share, so each rule has one
 * definition. The deep-frozen walk is the package-local half of the FrozenObjectHelper proposed for
 * fishball-test-helpers (R3 review #6); move it there when fishball-core's contract suite adopts it.
 */
import assert from 'node:assert/strict'
import fs from 'node:fs'
import path from 'node:path'

/** fishball-shared's own folder (tests/support/ → the package root). */
const PACKAGE_DIR = path.join(import.meta.dirname, '..', '..')

/**
 * "Imports nothing": the source is read with comments blanked; any static import, re-export `from`
 * or dynamic import/require is an import.
 */
const SOURCE = Object.freeze({
  blockComment: /\/\*[\s\S]*?\*\//g,
  lineComment: /^\s*\/\/.*$/gm,
  importForms: Object.freeze([/^\s*import\b/m, /\bexport\s[^;]*?\bfrom\s*['"]/, /\bimport\s*\(/, /\brequire\s*\(/]),
})
const FUNCTION_TYPE = 'function'

/**
 * One module the package publishes as `fishball-shared/<name>` from `<name>.js`. Suites import it by
 * that published name, which already proves the manifest export; this reads its source.
 */
export class PublishedModule {
  constructor(name) {
    this.file = path.join(PACKAGE_DIR, `${name}.js`)
  }

  /** The module's source, comments blanked, has no import form. */
  assertImportsNothing() {
    const code = fs.readFileSync(this.file, 'utf8').replace(SOURCE.blockComment, '').replace(SOURCE.lineComment, '')
    assert.deepEqual(SOURCE.importForms.filter((form) => form.test(code)).map(String), [])
  }
}

/** Paths (`a.b`) of every object reachable from `value` that is not frozen, and of every function. */
export function unfrozenPaths(value, at) {
  if (typeof value === FUNCTION_TYPE) return [at + ' (a function)']
  if (value === null || typeof value !== 'object') return []
  return [...(Object.isFrozen(value) ? [] : [at]), ...Object.entries(value).flatMap(([k, v]) => unfrozenPaths(v, `${at}.${k}`))]
}

/** `value` is deeply frozen plain data. */
export const assertDeepFrozen = (value, name) => assert.deepEqual(unfrozenPaths(value, name), [], name + ' is not deeply frozen data')
