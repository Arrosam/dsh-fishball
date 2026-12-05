/**
 * fishball-shared's `./wall-clock`: the pure calendar arithmetic reminders and mail digests share
 * (WC-R, relayed by the lead 2026-12-05). Black box: the module is imported by its published name
 * (`fishball-shared/wall-clock`); every expected value is in constants.mjs with its source, worked
 * out by hand from published UTC offsets, never by calling the subject. Every input object is
 * frozen, so a write to it would throw. Each business rule is one labelled table assertion: the
 * mismatching rows (label, expected, observed) must be none.
 *
 * - WC-EP-01: utcTime's field partitions (all fields, missing time fields read 0, epoch edges);
 * - WC-BVA-01: utcTime's literal years 1 / 50 / 99 / 100;
 * - WC-EP-02: utcDate on day and year edges, exactly {year, month, day};
 * - WC-BVA-02: shiftDate across month ends, leap rules and year ends, both directions;
 * - WC-EP-03: dateKey's value and its ordering;
 * - WC-EP-04: formatterFor's resolved zone, one object per zone, RangeError for an unknown zone;
 * - WC-DT-01: instantOfLocal by situation — exists once / in a gap / in an overlap;
 * - WC-BVA-03: instantOfLocal just outside each gap and overlap;
 * - WC-EP-05: localDate across zones, local midnights and year rollovers.
 */
import { caseTest } from 'fishball-test-helpers/cases'
import * as subject from 'fishball-shared/wall-clock'
import {
  DATE_KEY, DATE_KEYS, DATE_ORDER, FORMATTER_ZONES, LOCAL_DATE, LOCAL_EDGES, LOCAL_EXISTING, LOCAL_GAP, LOCAL_OVERLAP,
  SHIFT_DATE, UNKNOWN_ZONE, UTC_DATE, UTC_TIME, UTC_YEAR,
} from './constants.mjs'
import { THROWS, assertTable } from '../support/table.mjs'

/** A local wall time written 'YYYY-MM-DDTHH:MM:SS.mmm' (test data notation only). */
const LOCAL_NOTATION = /^(\d{4})-(\d{2})-(\d{2})T(\d{2}):(\d{2}):(\d{2})\.(\d{3})$/
const LOCAL_FIELDS = Object.freeze(['year', 'month', 'day', 'hour', 'minute', 'second', 'millisecond'])

/** An instant as its ISO string (diagnostic); anything but a finite number is shown with its type. */
const iso = (value) => (typeof value === 'number' && Number.isFinite(value) ? new Date(value).toISOString() : value === undefined ? value : `${typeof value} ${String(value)}`)
/** The frozen seven-field local time of 'YYYY-MM-DDTHH:MM:SS.mmm'. */
const localFields = (text) => Object.freeze(Object.fromEntries(LOCAL_NOTATION.exec(text).slice(1).map((part, i) => [LOCAL_FIELDS[i], Number(part)])))
const dateText = (d) => DATE_KEYS.map((k) => d[k]).join('-')

export function registerWallClockCases() {
  // ================================================================ utcTime
  caseTest('WC-EP-01', 'utcTime', 'utcTime: the UTC wall time\'s epoch ms; missing time fields read 0', () =>
    assertTable(UTC_TIME, (row) => iso(subject.utcTime(Object.freeze({ ...row.fields })))))
  caseTest('WC-BVA-01', 'literal years', 'utcTime: years 1, 50, 99 are literal (AD, not 19xx), and 100', () =>
    assertTable(UTC_YEAR, (row) => iso(subject.utcTime(Object.freeze({ ...row.fields })))))

  // ================================================================ utcDate
  caseTest('WC-EP-02', 'utcDate', 'utcDate: the instant\'s UTC {year, month, day}, exactly these keys', () =>
    assertTable(UTC_DATE, (row) => subject.utcDate(Date.parse(row.instant))))

  // ================================================================ shiftDate
  caseTest('WC-BVA-02', 'shiftDate', 'shiftDate: whole days across month ends, 4/100/400 leap rules and year ends, both directions', () =>
    assertTable(SHIFT_DATE, (row) => subject.shiftDate(row.from, row.days)))

  // ================================================================ dateKey
  caseTest('WC-EP-03', 'dateKey', 'dateKey = year*10000 + month*100 + day, and orders dates across month and year rollovers', () => {
    const pairs = DATE_ORDER.slice(1).map((later, i) => Object.freeze({ label: `key(${dateText(DATE_ORDER[i])}) < key(${dateText(later)})`, earlier: DATE_ORDER[i], later, expected: true }))
    return assertTable([...DATE_KEY, ...pairs], (row) => (row.date ? subject.dateKey(row.date) : subject.dateKey(row.earlier) < subject.dateKey(row.later)))
  })

  // ================================================================ formatterFor
  caseTest('WC-EP-04', 'formatterFor', `formatterFor: an Intl.DateTimeFormat resolved to the zone, the same object again; '${UNKNOWN_ZONE}' throws RangeError`, () => {
    const zones = FORMATTER_ZONES.map((zone) => Object.freeze({ label: zone, zone, expected: { isFormat: true, timeZone: zone, sameObjectAgain: true } }))
    const unknown = Object.freeze({ label: `unknown zone ${UNKNOWN_ZONE}`, zone: UNKNOWN_ZONE, expected: THROWS + RangeError.name })
    return assertTable([...zones, unknown], ({ zone }) => {
      const formatter = subject.formatterFor(zone)
      return { isFormat: formatter instanceof Intl.DateTimeFormat, timeZone: formatter.resolvedOptions().timeZone, sameObjectAgain: subject.formatterFor(zone) === formatter }
    })
  })

  // ================================================================ instantOfLocal
  const instantOfLocal = (row) => iso(subject.instantOfLocal(localFields(row.local), row.zone))
  caseTest('WC-DT-01', 'situations', 'instantOfLocal: exists once → its instant; spring-forward gap → undefined; fall-back overlap → the EARLIER instant', () =>
    assertTable([...LOCAL_EXISTING, ...LOCAL_GAP, ...LOCAL_OVERLAP], instantOfLocal))
  caseTest('WC-BVA-03', 'transition edges', 'instantOfLocal: the last ms before and the first after each gap and overlap keep their own offset', () =>
    assertTable(LOCAL_EDGES, instantOfLocal))

  // ================================================================ localDate
  caseTest('WC-EP-05', 'localDate', 'localDate: the instant\'s {year, month, day} in the zone (midnight edges, year rollover both ways)', () =>
    assertTable(LOCAL_DATE, (row) => subject.localDate(Date.parse(row.instant), row.zone)))
}
