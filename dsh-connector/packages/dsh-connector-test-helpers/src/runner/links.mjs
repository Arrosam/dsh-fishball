/**
 * The connector side's workspace folders (its suite discovery and the independence check read them).
 * Workspace links are made once, by the root runner (scripts/test-workspaces.mjs `linkWorkspaces`,
 * called before any test runs, EEXIST-tolerant); no test links into the checkout itself.
 */
import fs from 'node:fs'
import path from 'node:path'
import { REPO } from '../repo.mjs'

/** Connector workspaces only, including its sibling amenities; /* expands the integration folders. */
export function workspaceDirs() {
  const manifest = JSON.parse(fs.readFileSync(path.join(REPO, 'package.json'), 'utf8'))
  const expand = (w) => (w.endsWith('/*')
    ? (fs.existsSync(path.join(REPO, w.slice(0, -2))) ? fs.readdirSync(path.join(REPO, w.slice(0, -2))).map((n) => path.join(REPO, w.slice(0, -2), n)) : [])
    : [path.join(REPO, w)])
  return (manifest.workspaces ?? []).flatMap(expand).filter((dir) => fs.existsSync(path.join(dir, 'package.json')))
}
