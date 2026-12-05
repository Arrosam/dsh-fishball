/**
 * Offline installs with the current DSH's CLI (REL-SYS-02, REL-SYS-03, REL-DT-04): every distinct
 * ordered package set — each tarball alone and each INSTALL.md set — is installed once into a fresh
 * home from the release's warmed store, with the strongest check either requirement asks for; then
 * core alone from an empty store, its closure bundled.
 */
import fs from 'node:fs'
import path from 'node:path'
import { BUDGET, CASE, CORE_CLOSURE, ISOLATION, LIBRARIES, RELEASED, SETS, VERSION } from '../constants.mjs'
import { OfflineProfileHelper } from '../support/profile.mjs'
import { withScratch } from '../support/process.mjs'
import { releaseCase } from '../support/release.mjs'

/** Distinct ordered package sets, each with every requirement id and label that asks for it. */
function installMatrix() {
  const sets = new Map()
  const add = (pkgs, id, label) => {
    const set = sets.get(pkgs.join(' ')) ?? { pkgs, ids: new Set(), labels: [] }
    set.ids.add(id)
    set.labels.push(label)
    sets.set(pkgs.join(' '), set)
  }
  for (const name of RELEASED) add([name], CASE.alone, name)
  for (const set of SETS) add(set.pkgs, CASE.standalone, set.key)
  return [...sets.values()]
}

export function registerInstallCases() {
  for (const { pkgs, ids, labels } of installMatrix()) {
    // A plugin set must also be a bundle of the profile; a library alone is only installed.
    const bundles = !pkgs.every((n) => LIBRARIES.includes(n))
    releaseCase([...ids].join('/'), labels.join('/'), `${pkgs.join(', ')} in one offline add into a fresh home: installed at ${VERSION}${bundles ? ' and a bundle of the profile' : ''}`, () => withScratch(async (scratch) => {
      const profile = new OfflineProfileHelper(scratch)
      await profile.add(pkgs, { bundles })
      if (pkgs.includes(CORE_CLOSURE.owner)) profile.assertFromOwnBundle(CORE_CLOSURE.owner, CORE_CLOSURE.mcpClient)
    }), BUDGET.installCaseMs)
  }
  releaseCase(CASE.emptyStore, 'bundled', `${CORE_CLOSURE.owner} with an empty store and cache still installs (its closure is bundled) and resolves its MCP client from the bundle`, () => withScratch(async (scratch) => {
    const where = { store: path.join(scratch, ISOLATION.emptyStoreDir), cache: path.join(scratch, ISOLATION.emptyCacheDir) }
    for (const d of Object.values(where)) fs.mkdirSync(d)
    const profile = new OfflineProfileHelper(scratch)
    await profile.add([CORE_CLOSURE.owner], { bundles: true }, where)
    profile.assertFromOwnBundle(CORE_CLOSURE.owner, CORE_CLOSURE.mcpClient)
  }), BUDGET.installCaseMs)
}
