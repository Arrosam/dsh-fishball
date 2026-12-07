/**
 * The throwaway DSH homes of system tests, one owner for their allocation, validation and deletion.
 *
 * The homes root is the runner's (FBTEST_TEST_HOMES: `<base>/.runtime/test-homes`, a sibling of the
 * worker's TMPDIR `<base>/tmp`), else a private folder under the OS temp folder. It must end with the
 * homes marker and lie inside its trusted boundary: `<base>` for exactly the runner layout, else the
 * canonical temp folder itself, so a misconfigured root can never point a recursive delete elsewhere.
 *
 * - `allocate(label)`: a fresh direct child of the root; `label` must be one path component.
 * - `contains(home)`: the canonical home when it is a direct child of the validated root, else throws
 *   (the world child's check; it cannot know which homes its parent allocated).
 * - `remove(home)`: deletes only a home this helper allocated, after the same containment check.
 */
import fs from 'node:fs'
import os from 'node:os'
import path from 'node:path'
import { tempPath } from 'dsh-test-support/temp-path'

/** The env name and folder mirror the repository runner's layout (scripts/test-execution.mjs RUN). */
export const HOMES = Object.freeze({
  env: 'FBTEST_TEST_HOMES', marker: path.join('.runtime', 'test-homes'), separator: '-', standalonePrefix: 'fbtest-',
  /** One path component: a label may not climb, descend or be empty. */
  label: /^(?!\.{1,2}$)[\w.-]+$/,
  badLabel: 'a home label must be one path component: ', badRoot: 'refusing test-homes root ', outside: 'not a test home: ',
})

/** The root of the throwaway homes: the runner's FBTEST_TEST_HOMES, else a private folder under the OS temp folder. */
export const TEST_HOMES = process.env[HOMES.env] ?? path.join(os.tmpdir(), HOMES.standalonePrefix + process.pid, HOMES.marker)

const canonical = (dir) => (fs.existsSync(dir) ? fs.realpathSync(dir) : dir)
/**
 * The trusted boundary of `root`: the runner's TMPDIR and homes are siblings under its private base, so
 * that base when `root` is `<parent of TMPDIR>/<marker>`; any other root must lie under TMPDIR itself.
 */
function boundaryOf(root) {
  const tmp = fs.realpathSync(os.tmpdir())
  return root.endsWith(path.sep + HOMES.marker) && canonical(root.slice(0, -(HOMES.marker.length + 1))) === path.dirname(tmp) ? path.dirname(tmp) : tmp
}

export class WorldHomeHelper {
  /** Process-wide, so two helpers on one root never pick the same name in the same millisecond. */
  static #counter = 0
  #owned = new Set()
  constructor(root = TEST_HOMES) { this.configuredRoot = root }

  /** The canonical root (it may not exist yet), refused outside the temp folder's parent or without the marker. */
  root() {
    const configured = path.resolve(this.configuredRoot)
    if (!configured.endsWith(path.sep + HOMES.marker)) throw new Error(HOMES.badRoot + this.configuredRoot)
    const edge = boundaryOf(configured)
    return tempPath(configured, { root: edge, boundary: edge })
  }

  /** The canonical `home` when it is a direct child of the root; anything else throws. */
  contains(home) {
    const root = this.root()
    const resolved = tempPath(home, { root, boundary: boundaryOf(root) })
    if (path.dirname(resolved) !== root) throw new Error(HOMES.outside + home)
    return resolved
  }

  /** A fresh home `<label>-<time>-<pid>-<n>` directly under the root (real path). */
  allocate(label) {
    if (typeof label !== 'string' || !HOMES.label.test(label)) throw new Error(HOMES.badLabel + JSON.stringify(label))
    const root = this.root()
    fs.mkdirSync(root, { recursive: true })
    const home = path.join(root, [label, Date.now(), process.pid, ++WorldHomeHelper.#counter].join(HOMES.separator))
    // Not recursive: an existing folder is never adopted as a new allocation.
    fs.mkdirSync(home)
    this.#owned.add(home)
    return home
  }

  /** Delete `home` when this helper allocated it (and it still lies directly under the root); else nothing. */
  remove(home) {
    if (!this.#owned.has(home)) return false
    fs.rmSync(this.contains(home), { recursive: true, force: true })
    this.#owned.delete(home)
    return true
  }
}
