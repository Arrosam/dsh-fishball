/**
 * A workspace install root as npm reads it: the root manifest's `workspaces`, each entry an explicit
 * folder or a glob over folders, relative to that root. Folders are compared canonically (realpath),
 * so another spelling of a member's folder, or a glob covering it, lists it; a glob matches folders
 * only, never ordinary files. The root is supplied, so a fixture root exercises the same reading.
 */
import fs from 'node:fs'
import path from 'node:path'

export const LAYOUT = Object.freeze({ manifest: 'package.json', field: 'workspaces', glob: /[*?[\]{}]/u })

const stat = (p) => fs.statSync(p, { throwIfNoEntry: false })
/** The canonical folder; a missing one stays as resolved (it lists nothing real). */
const canonical = (p) => (stat(p) ? fs.realpathSync(p) : path.resolve(p))

export class WorkspaceLayout {
  constructor(root) {
    this.root = root
    const entries = JSON.parse(fs.readFileSync(path.join(root, LAYOUT.manifest), 'utf8'))[LAYOUT.field] ?? []
    /** Every folder an entry names, absolute: an explicit entry as written, a glob's matching directories. */
    this.folders = Object.freeze(entries.flatMap((entry) => (LAYOUT.glob.test(entry)
      ? fs.globSync(entry, { cwd: root }).map((match) => path.resolve(root, match)).filter((dir) => stat(dir)?.isDirectory())
      : [path.resolve(root, entry)])))
    this.listed = new Set(this.folders.map(canonical))
  }

  /** Of the absolute folders `dirs`, those no entry names. */
  unlisted(dirs) { return dirs.filter((dir) => !this.listed.has(canonical(dir))) }

  /** The named folders (root-relative) holding no regular package.json. */
  withoutManifest() {
    return this.folders.filter((dir) => !stat(path.join(dir, LAYOUT.manifest))?.isFile()).map((dir) => path.relative(this.root, dir))
  }
}
