/**
 * Suite discovery for one connector-side package. Tests are run by the root runner
 * (`npm test -w <name>` reaches scripts/test.mjs, which links the workspaces and runs the files through
 * scripts/test-execution.mjs; see TESTING.md); this
 * package no longer has a runner of its own.
 */
import fs from 'node:fs'
import path from 'node:path'
import { SUITES } from '../constants.mjs'
import { workspaceDirs } from './links.mjs'

/**
 * Sorted absolute paths of one package's suite files: `*.test.mjs` inside a `tests/` folder. A
 * sub-folder that is itself a workspace package is a separate package: its suites are its own. A
 * sub-folder with a package.json that is not a workspace is a component shipped inside this package
 * (packages/dsh-connector/ui is inside the dsh-agent-connector tarball): its suites are this
 * package's.
 */
export function suiteFiles(dir, workspaces = workspaceDirs()) {
  const separate = new Set(workspaces.map((w) => path.resolve(w)))
  const found = []
  const walk = (folder, inTests) => {
    for (const entry of fs.readdirSync(folder, { withFileTypes: true })) {
      if (entry.name === 'node_modules' || entry.name.startsWith('.')) continue
      const full = path.join(folder, entry.name)
      if (entry.isDirectory()) {
        if (separate.has(path.resolve(full))) continue
        walk(full, inTests || entry.name === SUITES.dir)
      } else if (inTests && entry.name.endsWith(SUITES.suffix)) found.push(full)
    }
  }
  walk(dir, false)
  return found.sort()
}
