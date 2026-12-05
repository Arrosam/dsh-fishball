/**
 * What never ships (the test restructure, docs/testing/README.md, 2026-11-22): no package's `npm pack`
 * listing holds a tests/ folder, and fishball-test-helpers is private and reached by no shipped file
 * or runtime manifest field. The rule's own samples and controlled world are in observation.test.mjs.
 */
import assert from 'node:assert/strict'
import { caseTest } from 'fishball-test-helpers/cases'
import { CASE, FIELDS, FISHBALL, NAMES, TESTS_RULE } from '../constants.mjs'
import { bareName, describeRef, dirOf, manifestNames, observe, packedFiles, readManifest } from '../support/scan.mjs'

export function registerShippingCases() {
  caseTest(CASE.tests, 'packages', `npm pack --dry-run of ${NAMES.join(', ')} lists no file under a tests/ folder (fishball-core's carries ui/: ui/tests must not ship)`, async () => {
    const listed = await Promise.all(NAMES.map(async (name) => (await packedFiles(name)).filter((f) => TESTS_RULE.folder.test(f)).map((f) => name + '/' + f)))
    assert.deepEqual(listed.flat(), [])
  })
  caseTest(CASE.helpers, 'packages', `${FISHBALL.helpers} is private; no shipped file of a Fishball package imports it and no manifest names it outside devDependencies`, async () => {
    assert.equal(readManifest(dirOf(FISHBALL.helpers))[FIELDS.private], true, FISHBALL.helpers + ' is not private')
    const reached = [...(await observe()).values()].flatMap((unit) => [
      ...unit.refs.filter((r) => r.specifier !== null && bareName(r.specifier) === FISHBALL.helpers).map(describeRef),
      ...manifestNames(unit.manifest, [...FIELDS.deps, ...FIELDS.bundled, FIELDS.peersMeta]).filter((e) => e.name === FISHBALL.helpers && e.field !== FIELDS.dev).map((e) => 'package.json ' + e.field),
    ].map((what) => unit.name + ' ' + what))
    assert.deepEqual(reached, [])
  })
}
