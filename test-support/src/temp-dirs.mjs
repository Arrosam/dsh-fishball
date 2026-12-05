/**
 * Throwaway folders directly under the canonical OS temp folder (under the runner: the run's own
 * TMPDIR). A TempDirsHelper removes only folders it made, after a containment check, so a suite
 * shares one guarded delete instead of re-implementing it.
 *
 * - `make(prefix)`: a fresh real folder named `<prefix>…`;
 * - `remove(dir)` / `removeAll()`: delete what this helper made (anything else throws; removeAll
 *   removes every one before rethrowing the first error), safe to call from an `after` hook;
 * - `within(prefix, fn)`: `fn(dir)` with a folder removed afterwards, even when `fn` throws;
 * - `tempRoot(scope, prefix)`: one such folder removed by a cleanup scope (./scope `cleanups`).
 */
import fs from 'node:fs'
import os from 'node:os'
import path from 'node:path'
import { tempPath } from './temp-path.mjs'

export const TEMP_DIRS = Object.freeze({
  refused: 'refusing to remove a folder this helper did not make: ', badPrefix: 'a temp prefix must be one path component: ',
  trailingSeparators: /\/+$/,
  /**
   * A prefix is the start of one folder name: it may not climb or descend (mkdtemp appends to it), so
   * a name of dots only ('.', '..') is refused too — path.join would resolve it to the temp folder or its parent.
   */
  prefix: /^(?!\.+$)[\w.-]+$/,
})

/** The canonical OS temp folder (`/private/var/...` on macOS), with no trailing separator. */
export const canonicalTmp = () => fs.realpathSync(os.tmpdir()).replace(TEMP_DIRS.trailingSeparators, '')

export class TempDirsHelper {
  #made = new Set()

  make(prefix) {
    if (typeof prefix !== 'string' || !TEMP_DIRS.prefix.test(prefix)) throw new Error(TEMP_DIRS.badPrefix + JSON.stringify(prefix))
    const dir = fs.mkdtempSync(path.join(canonicalTmp(), prefix))
    this.#made.add(dir)
    return dir
  }

  remove(dir) {
    const base = canonicalTmp()
    if (!this.#made.has(dir) || path.dirname(tempPath(dir, { root: base })) !== base) throw new Error(TEMP_DIRS.refused + dir)
    fs.rmSync(dir, { recursive: true, force: true })
    this.#made.delete(dir)
  }

  removeAll() {
    const errors = []
    for (const dir of [...this.#made]) { try { this.remove(dir) } catch (error) { errors.push(error) } }
    if (errors.length > 0) throw errors[0]
  }

  async within(prefix, fn) {
    const dir = this.make(prefix)
    try { return await fn(dir) } finally { this.remove(dir) }
  }
}

/** A fresh folder under the canonical temp folder, removed by `scope`'s cleanup (the one recursive delete, guarded). */
export function tempRoot(scope, prefix) {
  const dirs = new TempDirsHelper()
  const root = dirs.make(prefix)
  scope.defer(() => dirs.remove(root))
  return root
}
