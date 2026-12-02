/**
 * fishball-shared's `./ui-seam`: the data-only contract fishball-core and fishball-ui (and the
 * amenities, for the page stream) read instead of importing each other (requirements 1.38 Q-N2,
 * 1.41 Q-G1/Q-G2; R-FB-14; design §1.0, §34). Black box: the module is imported by its published
 * name (`fishball-shared/ui-seam`) and its manifest export is read; every expected value is in
 * constants.mjs with its source. The index of ids and techniques is ../README.md.
 *
 * - UI-UC-07 (moved from test/v3/fishball-ui/package): the export, UI_SEAM, UI_GUARDS, SEAM_STATUS,
 *   data only. Its "E1 drift" rows compare the seam with fishball-core's constants and are an
 *   integration row (port-ui-b), not here;
 * - SEAM-EP-01: every export is deeply frozen data (no function, no mutable object);
 * - SEAM-EP-02: instance, pairing and brand values;
 * - SEAM-EP-03: SEAM_TARGETS' values and its route classes (GET list, POST actions);
 * - SEAM-EP-04: SEAM_PAGE_STREAM (one connection per page, its route, fields, member, topics).
 */
import assert from 'node:assert/strict'
import fs from 'node:fs'
import { caseTest } from 'fishball-test-helpers/cases'
import * as seam from 'fishball-shared/ui-seam'
import { DATA_ONLY, EXPORTS, SEAM_BRAND, SEAM_PAGE_STREAM, SEAM_PAIRING, SEAM_STATUS, SEAM_TARGETS, SUBJECT, UI_GUARDS, UI_INSTANCE, UI_SEAM, UI_STATUS } from './constants.mjs'

const sorted = (values) => [...values].sort()
/** Paths (`a.b`) of every object reachable from `value` that is not frozen, and of every function. */
const unfrozen = (value, at) => {
  if (typeof value === DATA_ONLY.functionType) return [at + ' (a function)']
  if (value === null || typeof value !== 'object') return []
  return [...(Object.isFrozen(value) ? [] : [at]), ...Object.entries(value).flatMap(([k, v]) => unfrozen(v, `${at}.${k}`))]
}
const assertDeepFrozen = (value, name) => assert.deepEqual(unfrozen(value, name), [], name + ' is not deeply frozen data')
export function registerUiSeamCases() {
  // ================================================================ UI-UC-07: the shared seam
  caseTest('UI-UC-07', 'main', `fishball-shared exports ${SUBJECT.exportKey} → ${SUBJECT.exportFile}`, () => {
    const manifest = JSON.parse(fs.readFileSync(SUBJECT.manifest, 'utf8'))
    assert.equal(manifest.exports?.[SUBJECT.exportKey], SUBJECT.exportFile)
  })
  caseTest('UI-UC-07', 'services', 'shared UI member, missing-core word and service names match their public values', () => {
    const { UI_SEAM: member, UI_GUARDS: guards, UI_STATUS: status } = seam
    assert.deepEqual({ member, guards, status }, { member: UI_SEAM, guards: UI_GUARDS, status: UI_STATUS })
  })
  caseTest('UI-UC-07', 'SEAM_STATUS', `SEAM_STATUS has exactly ${SEAM_STATUS.keys.join(', ')}, deeply frozen data, with the status model's and K3/K3a's words`, () => {
    assert.deepEqual(sorted(Object.keys(seam.SEAM_STATUS ?? {})), sorted(SEAM_STATUS.keys))
    for (const [key, words] of Object.entries(SEAM_STATUS.words)) assert.deepEqual(seam.SEAM_STATUS[key], { ...words }, key)
  })
  caseTest('UI-UC-07', 'data only', 'ui-seam imports nothing (a data-only module both sides load)', () => {
    const code = fs.readFileSync(SUBJECT.file, 'utf8').replace(DATA_ONLY.blockComment, '').replace(DATA_ONLY.lineComment, '')
    assert.deepEqual(DATA_ONLY.importForms.filter((form) => form.test(code)).map(String), [])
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
  caseTest('SEAM-EP-02', 'SEAM_PAIRING', 'exact pairing states, choices and name refusals', () => {
    assert.deepEqual(seam.SEAM_PAIRING, SEAM_PAIRING)
  })
  caseTest('SEAM-EP-02', 'SEAM_BRAND', 'brandStyle offers Fishball and DeepSeek, default Fishball', () => {
    assert.deepEqual(seam.SEAM_BRAND, SEAM_BRAND)
  })

  caseTest('SEAM-EP-03', 'values', 'exact targets schema: GET list, POST actions, state and refusal words; no withdrawn routes or ask', () => {
    assert.deepEqual(seam.SEAM_TARGETS, SEAM_TARGETS)
  })
  caseTest('SEAM-EP-04', 'values', 'exact page stream schema: one connection, own route, query parameters, fields, member and topics', () => {
    assert.deepEqual(seam.SEAM_PAGE_STREAM, SEAM_PAGE_STREAM)
  })
}
