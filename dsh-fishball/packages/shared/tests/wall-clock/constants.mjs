/**
 * Oracle values of fishball-shared's `./wall-clock` cases. Sources, never wall-clock.js's code:
 * - WC-R, the r3 requirements (relayed by the lead, 2026-12-05): utcTime (missing time fields read 0,
 *   years below 100 literal), utcDate (exactly year, month, day), shiftDate (whole days, proleptic
 *   Gregorian), dateKey (year*10000 + month*100 + day), formatterFor (resolved zone, RangeError for an
 *   unknown zone, one object per zone), instantOfLocal (undefined in a gap, the EARLIER instant in an
 *   overlap; the lead's three worked examples), localDate (the instant's date in a zone);
 * - every expected instant is an ISO-8601 UTC string worked out by hand from the tz database's
 *   published offsets, never by calling the subject:
 *   America/New_York EST −05:00 / EDT −04:00; 2026 DST starts Sunday 2026-03-08 02:00 EST → 03:00 EDT
 *   (07:00Z) and ends Sunday 2026-11-01 02:00 EDT → 01:00 EST (06:00Z);
 *   Pacific/Auckland NZST +12:00 / NZDT +13:00; DST ends Sunday 2026-04-05 03:00 NZDT → 02:00 NZST
 *   (2026-04-04T14:00Z) and starts Sunday 2026-09-27 02:00 NZST → 03:00 NZDT (2026-09-26T14:00Z);
 *   Asia/Kolkata +05:30 and Asia/Kathmandu +05:45, no DST; UTC ±00:00.
 */
/** The keys of a plain date (WC-R: utcDate / localDate answer exactly these). */
export const DATE_KEYS = Object.freeze(['year', 'month', 'day'])

const date = (year, month, day) => Object.freeze({ year, month, day })
const rows = (list) => Object.freeze(list.map((row) => Object.freeze(row)))

/** WC-EP-01: utcTime's field partitions (all fields, defaults, epoch edges, leap day). */
export const UTC_TIME = rows([
  { label: 'all seven fields', fields: { year: 2026, month: 12, day: 4, hour: 19, minute: 0, second: 0, millisecond: 0 }, expected: '2026-12-04T19:00:00.000Z' },
  { label: 'every time field at its upper bound', fields: { year: 2026, month: 12, day: 31, hour: 23, minute: 59, second: 59, millisecond: 999 }, expected: '2026-12-31T23:59:59.999Z' },
  { label: 'date only: hour, minute, second, millisecond read 0', fields: { year: 2026, month: 1, day: 1 }, expected: '2026-01-01T00:00:00.000Z' },
  { label: 'hour only: minute, second, millisecond read 0', fields: { year: 2026, month: 3, day: 8, hour: 7 }, expected: '2026-03-08T07:00:00.000Z' },
  { label: 'leap day 2028-02-29', fields: { year: 2028, month: 2, day: 29, hour: 12 }, expected: '2028-02-29T12:00:00.000Z' },
  { label: 'the epoch (0)', fields: { year: 1970, month: 1, day: 1 }, expected: '1970-01-01T00:00:00.000Z' },
  { label: '1 ms before the epoch (-1)', fields: { year: 1969, month: 12, day: 31, hour: 23, minute: 59, second: 59, millisecond: 999 }, expected: '1969-12-31T23:59:59.999Z' },
])

/** WC-BVA-01: "years below 100 are literal" — the edges 1, 50, 99 and the first three-digit year 100. */
export const UTC_YEAR = rows([
  { label: 'year 1 (AD 1)', fields: { year: 1, month: 1, day: 1 }, expected: '0001-01-01T00:00:00.000Z' },
  { label: 'year 50 is AD 50, not 1950', fields: { year: 50, month: 1, day: 1 }, expected: '0050-01-01T00:00:00.000Z' },
  { label: 'year 99, its last millisecond (AD 99, not 1999)', fields: { year: 99, month: 12, day: 31, hour: 23, minute: 59, second: 59, millisecond: 999 }, expected: '0099-12-31T23:59:59.999Z' },
  { label: 'year 100', fields: { year: 100, month: 1, day: 1 }, expected: '0100-01-01T00:00:00.000Z' },
])

/** WC-EP-02: utcDate of instants (given as ISO strings) on and around day and year edges. */
export const UTC_DATE = rows([
  { label: 'an evening instant', instant: '2026-12-04T19:00:00.000Z', expected: date(2026, 12, 4) },
  { label: 'the last millisecond of 2026', instant: '2026-12-31T23:59:59.999Z', expected: date(2026, 12, 31) },
  { label: 'the first millisecond of 2027', instant: '2027-01-01T00:00:00.000Z', expected: date(2027, 1, 1) },
  { label: 'the epoch', instant: '1970-01-01T00:00:00.000Z', expected: date(1970, 1, 1) },
  { label: '1 ms before the epoch', instant: '1969-12-31T23:59:59.999Z', expected: date(1969, 12, 31) },
  { label: 'the last millisecond of leap day 2028-02-29', instant: '2028-02-29T23:59:59.999Z', expected: date(2028, 2, 29) },
  { label: 'a day in year 50 (literal year)', instant: '0050-06-15T12:00:00.000Z', expected: date(50, 6, 15) },
])

/** WC-BVA-02: shiftDate across month ends, leap rules (4 / 100 / 400) and year ends, both directions. */
export const SHIFT_DATE = rows([
  { label: '2026-12-04 + 0 (unchanged)', from: date(2026, 12, 4), days: 0, expected: date(2026, 12, 4) },
  { label: '2026-12-04 + 1', from: date(2026, 12, 4), days: 1, expected: date(2026, 12, 5) },
  { label: '2026-01-31 + 1 (31-day month end)', from: date(2026, 1, 31), days: 1, expected: date(2026, 2, 1) },
  { label: '2026-04-30 + 1 (30-day month end)', from: date(2026, 4, 30), days: 1, expected: date(2026, 5, 1) },
  { label: '2028-02-28 + 1 (leap year: Feb 29)', from: date(2028, 2, 28), days: 1, expected: date(2028, 2, 29) },
  { label: '2028-02-29 + 1', from: date(2028, 2, 29), days: 1, expected: date(2028, 3, 1) },
  { label: '2027-02-28 + 1 (common year: Mar 1)', from: date(2027, 2, 28), days: 1, expected: date(2027, 3, 1) },
  { label: '2100-02-28 + 1 (century, not leap)', from: date(2100, 2, 28), days: 1, expected: date(2100, 3, 1) },
  { label: '2000-02-28 + 1 (400th year, leap)', from: date(2000, 2, 28), days: 1, expected: date(2000, 2, 29) },
  { label: '2026-12-31 + 1 (into 2027)', from: date(2026, 12, 31), days: 1, expected: date(2027, 1, 1) },
  { label: '2027-01-01 - 1 (back into 2026)', from: date(2027, 1, 1), days: -1, expected: date(2026, 12, 31) },
  { label: '2028-03-01 - 1 (back onto leap day)', from: date(2028, 3, 1), days: -1, expected: date(2028, 2, 29) },
  { label: '2026-03-01 - 1 (back onto Feb 28)', from: date(2026, 3, 1), days: -1, expected: date(2026, 2, 28) },
  { label: '2026-12-04 - 30 (across a month back)', from: date(2026, 12, 4), days: -30, expected: date(2026, 11, 4) },
  { label: '2026-01-01 + 365 (common year)', from: date(2026, 1, 1), days: 365, expected: date(2027, 1, 1) },
  { label: '2028-01-01 + 365 (leap year: Dec 31)', from: date(2028, 1, 1), days: 365, expected: date(2028, 12, 31) },
  { label: '2028-01-01 + 366 (leap year)', from: date(2028, 1, 1), days: 366, expected: date(2029, 1, 1) },
  { label: '2026-03-08 + 1 (a US DST day is still one day)', from: date(2026, 3, 8), days: 1, expected: date(2026, 3, 9) },
])

/** WC-EP-03: dateKey = year*10000 + month*100 + day. */
export const DATE_KEY = rows([
  { label: '2026-12-04', date: date(2026, 12, 4), expected: 20261204 },
  { label: '2026-01-01 (single-digit month and day)', date: date(2026, 1, 1), expected: 20260101 },
  { label: '2028-02-29', date: date(2028, 2, 29), expected: 20280229 },
  { label: '0050-01-01 (literal year 50)', date: date(50, 1, 1), expected: 500101 },
])
/** WC-EP-03: ascending dates (month and year rollovers); their keys must ascend strictly. */
export const DATE_ORDER = Object.freeze([date(2026, 9, 30), date(2026, 10, 1), date(2026, 12, 31), date(2027, 1, 1), date(2027, 1, 2)])

/**
 * WC-EP-04: formatterFor's zones. Only zones this platform's ICU resolves to themselves: on Node 24
 * `Asia/Kolkata` resolves to `Asia/Calcutta` (an ICU alias, a platform fact), so Kolkata is covered
 * by instantOfLocal and localDate instead.
 */
export const FORMATTER_ZONES = Object.freeze(['UTC', 'Pacific/Auckland', 'America/New_York'])
export const UNKNOWN_ZONE = 'Fishball/Nowhere'

export const ZONE = Object.freeze({
  utc: 'UTC',
  newYork: 'America/New_York',
  auckland: 'Pacific/Auckland',
  kolkata: 'Asia/Kolkata',
  kathmandu: 'Asia/Kathmandu',
})

/** A local time that does not exist (WC-R: instantOfLocal answers undefined). */
export const NO_INSTANT = undefined

/** WC-DT-01 "exists once": a local wall time (all seven fields) → its one instant. */
export const LOCAL_EXISTING = rows([
  { label: 'Pacific/Auckland NZDT +13 (the lead\'s example)', zone: ZONE.auckland, local: '2026-12-05T08:00:00.000', expected: '2026-12-04T19:00:00.000Z' },
  { label: 'Pacific/Auckland NZST +12 (winter)', zone: ZONE.auckland, local: '2026-07-01T12:00:00.000', expected: '2026-07-01T00:00:00.000Z' },
  { label: 'America/New_York EST -5, with seconds and ms', zone: ZONE.newYork, local: '2026-01-15T09:15:30.250', expected: '2026-01-15T14:15:30.250Z' },
  { label: 'America/New_York EDT -4', zone: ZONE.newYork, local: '2026-07-04T12:00:00.000', expected: '2026-07-04T16:00:00.000Z' },
  { label: 'America/New_York New Year\'s Eve lands in the next UTC year', zone: ZONE.newYork, local: '2026-12-31T23:30:00.000', expected: '2027-01-01T04:30:00.000Z' },
  { label: 'Asia/Kolkata +05:30 (half-hour offset)', zone: ZONE.kolkata, local: '2026-12-05T08:00:00.000', expected: '2026-12-05T02:30:00.000Z' },
  { label: 'Asia/Kolkata New Year 03:00 lands in the previous UTC year', zone: ZONE.kolkata, local: '2026-01-01T03:00:00.000', expected: '2025-12-31T21:30:00.000Z' },
  { label: 'Asia/Kathmandu +05:45 (odd offset)', zone: ZONE.kathmandu, local: '2026-06-15T12:00:00.000', expected: '2026-06-15T06:15:00.000Z' },
  { label: 'UTC: New York\'s gap time exists and equals the instant', zone: ZONE.utc, local: '2026-03-08T02:30:00.000', expected: '2026-03-08T02:30:00.000Z' },
  { label: 'UTC: last millisecond of a year', zone: ZONE.utc, local: '2026-12-31T23:59:59.999', expected: '2026-12-31T23:59:59.999Z' },
])

/** WC-DT-01 "gap": spring-forward local times that do not exist → undefined. */
export const LOCAL_GAP = rows([
  { label: 'America/New_York 2026-03-08 02:30 (the lead\'s example)', zone: ZONE.newYork, local: '2026-03-08T02:30:00.000', expected: NO_INSTANT },
  { label: 'America/New_York 02:00:00.000, the gap\'s first ms', zone: ZONE.newYork, local: '2026-03-08T02:00:00.000', expected: NO_INSTANT },
  { label: 'America/New_York 02:59:59.999, the gap\'s last ms', zone: ZONE.newYork, local: '2026-03-08T02:59:59.999', expected: NO_INSTANT },
  { label: 'Pacific/Auckland 2026-09-27 02:30 (southern spring)', zone: ZONE.auckland, local: '2026-09-27T02:30:00.000', expected: NO_INSTANT },
  { label: 'Pacific/Auckland 02:00:00.000, the gap\'s first ms', zone: ZONE.auckland, local: '2026-09-27T02:00:00.000', expected: NO_INSTANT },
])

/** WC-DT-01 "overlap": fall-back local times that occur twice → the EARLIER (daylight) instant. */
export const LOCAL_OVERLAP = rows([
  { label: 'America/New_York 2026-11-01 01:30 → EDT 05:30Z, not EST 06:30Z', zone: ZONE.newYork, local: '2026-11-01T01:30:00.000', expected: '2026-11-01T05:30:00.000Z' },
  { label: 'America/New_York 01:00:00.000, the overlap\'s first ms → EDT', zone: ZONE.newYork, local: '2026-11-01T01:00:00.000', expected: '2026-11-01T05:00:00.000Z' },
  { label: 'America/New_York 01:59:59.999, the overlap\'s last ms → EDT', zone: ZONE.newYork, local: '2026-11-01T01:59:59.999', expected: '2026-11-01T05:59:59.999Z' },
  { label: 'Pacific/Auckland 2026-04-05 02:30 → NZDT 13:30Z, not NZST 14:30Z', zone: ZONE.auckland, local: '2026-04-05T02:30:00.000', expected: '2026-04-04T13:30:00.000Z' },
])

/** WC-BVA-03: the existing local times just outside each gap and overlap (one offset each). */
export const LOCAL_EDGES = rows([
  { label: 'America/New_York 01:59:59.999 before the gap (EST)', zone: ZONE.newYork, local: '2026-03-08T01:59:59.999', expected: '2026-03-08T06:59:59.999Z' },
  { label: 'America/New_York 03:00:00.000 after the gap (EDT)', zone: ZONE.newYork, local: '2026-03-08T03:00:00.000', expected: '2026-03-08T07:00:00.000Z' },
  { label: 'America/New_York 00:59:59.999 before the overlap (EDT)', zone: ZONE.newYork, local: '2026-11-01T00:59:59.999', expected: '2026-11-01T04:59:59.999Z' },
  { label: 'America/New_York 02:00:00.000 after the overlap (EST)', zone: ZONE.newYork, local: '2026-11-01T02:00:00.000', expected: '2026-11-01T07:00:00.000Z' },
  { label: 'Pacific/Auckland 01:59:59.999 before the gap (NZST)', zone: ZONE.auckland, local: '2026-09-27T01:59:59.999', expected: '2026-09-26T13:59:59.999Z' },
  { label: 'Pacific/Auckland 03:00:00.000 after the gap (NZDT)', zone: ZONE.auckland, local: '2026-09-27T03:00:00.000', expected: '2026-09-26T14:00:00.000Z' },
  { label: 'Pacific/Auckland 01:59:59.999 before the overlap (NZDT)', zone: ZONE.auckland, local: '2026-04-05T01:59:59.999', expected: '2026-04-04T12:59:59.999Z' },
  { label: 'Pacific/Auckland 03:00:00.000 after the overlap (NZST)', zone: ZONE.auckland, local: '2026-04-05T03:00:00.000', expected: '2026-04-04T15:00:00.000Z' },
])

/** WC-EP-05: localDate — one instant in several zones, local midnight edges, year rollover both ways. */
export const LOCAL_DATE = rows([
  { label: '2026-12-04T19:00Z in Pacific/Auckland is Dec 5', zone: ZONE.auckland, instant: '2026-12-04T19:00:00.000Z', expected: date(2026, 12, 5) },
  { label: '2026-12-04T19:00Z in America/New_York is Dec 4', zone: ZONE.newYork, instant: '2026-12-04T19:00:00.000Z', expected: date(2026, 12, 4) },
  { label: '2026-12-04T19:00Z in UTC is Dec 4', zone: ZONE.utc, instant: '2026-12-04T19:00:00.000Z', expected: date(2026, 12, 4) },
  { label: 'Auckland 23:59:59.999 local (10:59:59.999Z) is still Dec 4', zone: ZONE.auckland, instant: '2026-12-04T10:59:59.999Z', expected: date(2026, 12, 4) },
  { label: 'Auckland 00:00 local (11:00Z) is Dec 5', zone: ZONE.auckland, instant: '2026-12-04T11:00:00.000Z', expected: date(2026, 12, 5) },
  { label: 'Kolkata 23:59:59.999 local (18:29:59.999Z) is still Dec 4', zone: ZONE.kolkata, instant: '2026-12-04T18:29:59.999Z', expected: date(2026, 12, 4) },
  { label: 'Kolkata 00:00 local (18:30Z) is Dec 5', zone: ZONE.kolkata, instant: '2026-12-04T18:30:00.000Z', expected: date(2026, 12, 5) },
  { label: '2026-12-31T11:00Z in Auckland is already 2027-01-01', zone: ZONE.auckland, instant: '2026-12-31T11:00:00.000Z', expected: date(2027, 1, 1) },
  { label: '2027-01-01T04:59:59.999Z in New York is still 2026-12-31', zone: ZONE.newYork, instant: '2027-01-01T04:59:59.999Z', expected: date(2026, 12, 31) },
  { label: '2027-01-01T05:00Z in New York is 2027-01-01', zone: ZONE.newYork, instant: '2027-01-01T05:00:00.000Z', expected: date(2027, 1, 1) },
])
