/**
 * What never ships (the test restructure, docs/testing/README.md, 2026-11-22): no package's `npm pack`
 * listing holds a tests/ folder, and the test tools (fishball-test-helpers, dsh-test-support) are
 * private and reached by no shipped file or runtime manifest field. The rule's own samples and controlled world are in observation.test.mjs.
 */
import assert from 'node:assert/strict'
import { caseTest } from 'fishball-test-helpers/cases'
import { CASE, FIELDS, NAMES, TESTS_RULE, TEST_TOOLS } from '../constants.mjs'
import { bareName, describeRef, dirOf, manifestNames, observe, packedFiles, readManifest } from '../support/scan.mjs'

export function registerShippingCases() {
  caseTest(CASE.tests, 'packages', `npm pack --dry-run of ${NAMES.join(', ')} lists no file under a tests/ folder (fishball-core's carries ui/: ui/tests must not ship)`, async () => {
    const listed = await Promise.all(NAMES.map(async (name) => (await packedFiles(name)).filter((f) => TESTS_RULE.folder.test(f)).map((f) => name + '/' + f)))
    assert.deepEqual(listed.flat(), [])
  })
  caseTest(CASE.helpers, 'packages', `${TEST_TOOLS.join(' and ')} are private; no shipped file of a Fishball package imports them and no manifest names them outside devDependencies`, async () => {
    for (const tool of TEST_TOOLS) assert.equal(readManifest(dirOf(tool))[FIELDS.private], true, tool + ' is not private')
    const tool = (name) => TEST_TOOLS.includes(name)
    const reached = [...(await observe()).values()].flatMap((unit) => [
      ...unit.refs.filter((r) => r.specifier !== null && tool(bareName(r.specifier))).map(describeRef),
      ...manifestNames(unit.manifest, [...FIELDS.deps, ...FIELDS.bundled, FIELDS.peersMeta]).filter((e) => tool(e.name) && e.field !== FIELDS.dev).map((e) => 'package.json ' + e.field + ' ' + e.name),
    ].map((what) => unit.name + ' ' + what))
    assert.deepEqual(reached, [])
  })
}
