/**
 * A workspace install root as npm reads it: the root manifest's `workspaces`, each entry an explicit
 * folder or a glob over folders, relative to that root, and a `!` entry excluding what it names.
 * Folders are compared canonically (realpath), so another spelling of a member's folder, or a glob
 * covering it, lists it; a glob matches folders only, never ordinary files. The root is supplied, so a
 * fixture root exercises the same reading.
 */
import fs from 'node:fs'
import path from 'node:path'

export const LAYOUT = Object.freeze({ id: 'AM-EP-07', manifest: 'package.json', field: 'workspaces', negated: '!', glob: /[*?[\]{}]/u })

const stat = (p) => fs.statSync(p, { throwIfNoEntry: false })
/** The canonical folder; a missing one stays as resolved (it lists nothing real). */
const canonical = (p) => (stat(p) ? fs.realpathSync(p) : path.resolve(p))

export class WorkspaceLayout {
  #listed

  constructor(root) {
    this.root = root
    const entries = JSON.parse(fs.readFileSync(path.join(root, LAYOUT.manifest), 'utf8'))[LAYOUT.field] ?? []
    const named = (entry) => (LAYOUT.glob.test(entry)
      ? fs.globSync(entry, { cwd: root }).map((match) => path.resolve(root, match)).filter((dir) => stat(dir)?.isDirectory())
      : [path.resolve(root, entry)])
    const isNegated = (entry) => entry.startsWith(LAYOUT.negated)
    const excluded = new Set(entries.filter(isNegated).flatMap((e) => named(e.slice(LAYOUT.negated.length))).map(canonical))
    /** Every folder a positive entry names and no `!` entry excludes, absolute. */
    this.folders = Object.freeze(entries.filter((e) => !isNegated(e)).flatMap(named).filter((dir) => !excluded.has(canonical(dir))))
    this.#listed = new Set(this.folders.map(canonical))
  }

  /** Of the absolute folders `dirs`, those no entry lists. */
  unlisted(dirs) { return dirs.filter((dir) => !this.#listed.has(canonical(dir))) }

  /** The listed folders (root-relative) holding no regular package.json. */
  withoutManifest() {
    return this.folders.filter((dir) => !stat(path.join(dir, LAYOUT.manifest))?.isFile()).map((dir) => path.relative(this.root, dir))
  }
}
