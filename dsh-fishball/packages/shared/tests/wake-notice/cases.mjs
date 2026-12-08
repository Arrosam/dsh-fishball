/**
 * fishball-shared's `./wake-notice`: the one shape of every repeating Fishball wake (WN-R, the wake
 * prompt optimization, relayed by the lead 2026-12-08): fishball-core's undecided-request reminder,
 * fishball-taskboard's wakes and fishball-heartbeat's text build their notices with it. Black box:
 * the module is imported by its published name; every expected value is in constants.mjs with its
 * source. Each business rule is one labelled table assertion.
 *
 * - WN-UC-01: the pinned exports, WAKE_NOTICE.label exactly, deeply frozen, imports nothing;
 * - WN-BVA-01: ageText on and beside each unit edge (s / m / h / d), seconds never beside minutes;
 * - WN-EP-01: ageText of a negative or non-finite duration is '0s';
 * - WN-EP-02: letteredOptions over list sizes and indents;
 * - WN-DT-01: wakeNotice's part order and omission of every absent or empty part.
 */
import assert from 'node:assert/strict'
import { caseTest } from 'fishball-test-helpers/cases'
import * as subject from 'fishball-shared/wake-notice'
import { AGE_EDGES, AGE_INVALID, EXPORTS, LABEL, LETTERED, NOTICE } from './constants.mjs'
import { PublishedModule, assertDeepFrozen } from '../support/module.mjs'
import { assertTable } from '../support/table.mjs'

export function registerWakeNoticeCases() {
  caseTest('WN-UC-01', 'module', `wake-notice exports ${EXPORTS.join(', ')}; WAKE_NOTICE.label is exactly the four section labels, deeply frozen; it imports nothing`, () => {
    assert.deepEqual(EXPORTS.filter((name) => !(name in subject)), [])
    assert.deepEqual(subject.WAKE_NOTICE.label, LABEL)
    assertDeepFrozen(subject.WAKE_NOTICE, 'WAKE_NOTICE')
    new PublishedModule('wake-notice').assertImportsNothing()
  })

  caseTest('WN-BVA-01', 'ageText edges', 'ageText: the largest whole unit and the next unit when non-zero, down to minutes', () =>
    assertTable(AGE_EDGES, (row) => subject.ageText(row.ms)))
  caseTest('WN-EP-01', 'ageText invalid', 'ageText: a negative or non-finite duration reads \'0s\'', () =>
    assertTable(AGE_INVALID, (row) => subject.ageText(row.ms)))

  caseTest('WN-EP-02', 'letteredOptions', 'letteredOptions: "<indent>A. x", "<indent>B. y", …; the indent defaults to none', () =>
    assertTable(LETTERED, (row) => (row.indent === undefined ? subject.letteredOptions(row.options) : subject.letteredOptions(row.options, row.indent))))

  caseTest('WN-DT-01', 'wakeNotice parts', 'wakeNotice: headline, why, clears, items, lettered options, quiet, one per line in this order; absent or empty parts leave no line', () =>
    assertTable(NOTICE, (row) => subject.wakeNotice(Object.freeze({ ...row.parts }))))
}
