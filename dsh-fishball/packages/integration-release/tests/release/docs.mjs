/**
 * INSTALL.md (REL-EP-10, REL-ST-02; E-FIX-2): per install set the online add before its one offline
 * block and only released packages in any fenced add, then each offline block run as written on a
 * fresh profile, twice, and a later --offline add from elsewhere, with no network request.
 */
import assert from 'node:assert/strict'
import fs from 'node:fs'
import path from 'node:path'
import { BUDGET, CASE, DSH, INSTALL_DOC, RELEASE, SETS, VERSION, tarballName } from '../constants.mjs'
import { blockAddCommands, offlineBlock, onlineLineIndex, unreleasedAddOperands } from '../support/install-doc.mjs'
import { DocProfileHelper } from '../support/profile.mjs'
import { withCountingProxy, withScratch } from '../support/process.mjs'
import { copyRelease, docLines, releaseCase, tarballPath } from '../support/release.mjs'
import { everyPartition, show, tail } from '../support/report.mjs'

const assertExit0 = (what, r) => assert.equal(r.code, DSH.okExit, `${what}: ${tail(r.output)}`)

export function registerDocCases() {
  releaseCase(CASE.docOrder, 'sets', `${RELEASE.install} shows, per install set, the online add at ${VERSION} before its one offline block (whose add line is ${INSTALL_DOC.offlineFlag}); every fenced add names only released packages`, async () => {
    const doc = docLines(RELEASE.install)
    await everyPartition(SETS, (set) => {
      const block = offlineBlock(doc, set.pkgs)
      assert.ok(blockAddCommands(block.lines).every((c) => c.options.includes(INSTALL_DOC.offlineFlag)), 'the offline add line lacks ' + INSTALL_DOC.offlineFlag)
      const online = onlineLineIndex(doc, set.pkgs)
      assert.ok(online >= 0, 'no online add of ' + set.pkgs.join(', '))
      assert.ok(online < block.open, `the online add (line ${online + 1}) comes after the offline block (line ${block.open + 1})`)
    }, (set) => set.key)
    assert.deepEqual(unreleasedAddOperands(doc), [])
  })
  for (const set of SETS) {
    const laterTitle = set.other === null ? '' : `; with the release folder kept, a later --offline add of ${set.other} from elsewhere exits 0 on the same store`
    releaseCase(CASE.docFresh, set.key, `${set.key} offline block as written on a fresh profile: exit 0 twice on pnpm's own store, no request${laterTitle}`, () => withScratch((scratch) => withCountingProxy(async (proxy, hits) => {
      const copy = copyRelease(scratch)
      const profile = new DocProfileHelper(scratch, proxy)
      const block = offlineBlock(docLines(RELEASE.install, copy), set.pkgs)
      let store
      for (let run = 1; run <= INSTALL_DOC.runs; run++) {
        const what = `${set.key} offline block, run ${run}`
        assertExit0(what, await profile.runBlock(block, copy))
        assert.deepEqual(profile.problems(set.pkgs, { bundles: true }), [], what)
        store ??= profile.storeDir()
        assert.ok(typeof store === 'string' && !store.startsWith(copy + path.sep), `${what}: the profile is linked to ${show(store)}`)
        assert.equal(profile.storeDir(), store, what + ': node_modules moved to another store')
        assert.deepEqual(hits, [], what + ': a network request was sent')
      }
      // The standalone set has no other plugin to add later: core's tarball carries every amenity.
      if (set.other === null) return
      const later = path.join(scratch, INSTALL_DOC.laterDir, tarballName(set.other))
      fs.mkdirSync(path.dirname(later))
      fs.copyFileSync(tarballPath(set.other, copy), later)
      const r = await profile.cli(DSH.laterArgs(DSH.profile, later, path.join(copy, RELEASE.cache)))
      assert.doesNotMatch(r.output, INSTALL_DOC.unexpectedStore)
      assertExit0('later add of ' + set.other, r)
      assert.deepEqual(profile.problems([...set.pkgs, set.other], { bundles: false }), [])
      assert.equal(profile.storeDir(), store, 'after the later add')
      assert.deepEqual(hits, [], 'a network request was sent')
    })), BUDGET.docCaseMs)
  }
}