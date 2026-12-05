/**
 * fishball-shared's `./ui-seam`: the data-only contract fishball-core and fishball-ui (and the
 * amenities, for the page stream) read instead of importing each other (requirements 1.38 Q-N2,
 * 1.41 Q-G1/Q-G2; R-FB-14; design §1.0, §34). Black box: the module is imported by its published
 * name (`fishball-shared/ui-seam`, which also proves the manifest export); every expected value is
 * in constants.mjs with its source. The index of ids and techniques is ../README.md.
 *
 * - UI-UC-07 (moved from test/v3/fishball-ui/package): SEAM_STATUS's words and data only. Its "E1
 *   drift" rows compare the seam with fishball-core's constants and are an integration row (port-ui-b);
 * - SEAM-EP-01: every export is deeply frozen data (no function, no mutable object);
 * - SEAM-EP-02: UI_INSTANCE's service and integer apiVersion;
 * - SEAM-EP-03: every other export's exact value (UI_SEAM, UI_GUARDS, UI_STATUS, SEAM_PAIRING,
 *   SEAM_BRAND, SEAM_TARGETS with its GET list and POST actions, SEAM_PAGE_STREAM's one connection).
 */
import assert from 'node:assert/strict'
import { caseTest } from 'fishball-test-helpers/cases'
import * as seam from 'fishball-shared/ui-seam'
import { EXPORTS, SEAM_BRAND, SEAM_PAGE_STREAM, SEAM_PAIRING, SEAM_STATUS, SEAM_TARGETS, UI_GUARDS, UI_INSTANCE, UI_SEAM, UI_STATUS } from './constants.mjs'
import { PublishedModule, assertDeepFrozen } from '../support/module.mjs'

const sorted = (values) => [...values].sort()
const SUBJECT = new PublishedModule('ui-seam')
/** The exports compared whole with their oracles. */
const EXACT = Object.freeze({ UI_SEAM, UI_GUARDS, UI_STATUS, SEAM_PAIRING, SEAM_BRAND, SEAM_TARGETS, SEAM_PAGE_STREAM })

export function registerUiSeamCases() {
  // ================================================================ UI-UC-07: the shared seam
  caseTest('UI-UC-07', 'SEAM_STATUS', `SEAM_STATUS has exactly ${SEAM_STATUS.keys.join(', ')}, deeply frozen data, with the status model's and K3/K3a's words`, () => {
    assert.deepEqual(sorted(Object.keys(seam.SEAM_STATUS ?? {})), sorted(SEAM_STATUS.keys))
    for (const [key, words] of Object.entries(SEAM_STATUS.words)) assert.deepEqual(seam.SEAM_STATUS[key], { ...words }, key)
  })
  caseTest('UI-UC-07', 'data only', 'ui-seam imports nothing (a data-only module both sides load)', () => {
    SUBJECT.assertImportsNothing()
  })

  // ================================================================ SEAM-EP-01: every export is frozen data
  caseTest('SEAM-EP-01', 'frozen', 'every export of ui-seam is a deeply frozen object of data: no function, nothing mutable', () => {
    assert.deepEqual(EXPORTS.filter((name) => !(name in seam)), [])
    for (const [name, value] of Object.entries(seam)) {
      assert.equal(typeof value, 'object', name)
      assert.notEqual(value, null, name)
      assertDeepFrozen(value, name)
    }
  })

  // ================================================================ SEAM-EP-02: the other word sets
  caseTest('SEAM-EP-02', 'UI_INSTANCE', 'UI_INSTANCE names the fishballInstance service and carries an integer apiVersion', () => {
    assert.deepEqual(sorted(Object.keys(seam.UI_INSTANCE ?? {})), sorted(UI_INSTANCE.keys))
    assert.equal(seam.UI_INSTANCE.service, UI_INSTANCE.service)
    assert.ok(Number.isInteger(seam.UI_INSTANCE.apiVersion), String(seam.UI_INSTANCE.apiVersion))
  })

  // ================================================================ SEAM-EP-03: exact vocabularies
  caseTest('SEAM-EP-03', 'values', 'exact members, services, pairing, brand, targets schema (no withdrawn routes or ask) and page stream (one connection)', () => {
    const actual = Object.fromEntries(Object.keys(EXACT).map((name) => [name, seam[name]]))
    assert.deepEqual(actual, EXACT)
  })
}
