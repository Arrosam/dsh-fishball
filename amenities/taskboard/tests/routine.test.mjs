// routine.js (C §6, PROP lines 81-87, 136): validation boundaries, edit vs renew, the owner's local day
// in Pacific/Auckland (both 2026 DST days), the 2/day + 6 h example and gate equality; see
// unit/USE-CASES.md (RT-*).
import assert from 'node:assert/strict'
import { caseTest } from 'fishball-test-helpers/cases'
import { DAY, EXAMPLE, INVALID, MS_PER_SECOND, ROUTINE_DATA as D, T, UTC, ZONE } from './unit/constants.mjs'
import { routine as R } from './unit/subject.mjs'

const json = (v) => JSON.stringify(v)
const FIELD = Object.freeze({ maxWakesPerDay: 'maxWakesPerDay', minIntervalSeconds: 'minIntervalSeconds', durationSeconds: 'durationSeconds' })
const normalize = (input, options = { now: D.now }) => R.normalizeRoutine(input, options)
function refused(fn, field) {
  let error
  try { fn() } catch (e) { error = e }
  assert.ok(error, 'refused (throws)')
  assert.equal(error.code, INVALID.code, 'code: ' + error?.message)
  if (field !== undefined) assert.equal(error.field, field)
  else assert.equal(typeof error.field, 'string', 'a field is named')
}
/** A routine as stored (C §2 Routine), test data. */
const stored = (gates, extra = {}) => ({ maxWakesPerDay: null, minIntervalSeconds: null, durationSeconds: null, startAt: T.nov29Start, expiresAt: null, period: D.period, ...gates, ...extra })

// ---------------------------------------------------------------- normalizeRoutine: EP and BVA
caseTest('RT-EP-01', 'daily unlimited', 'maxWakesPerDay only, unlimited: the normalized routine, startAt now, no expiry, period 1', () => {
  assert.deepEqual(normalize({ maxWakesPerDay: D.smallest, unlimited: true }), { maxWakesPerDay: D.smallest, minIntervalSeconds: null, durationSeconds: null, startAt: D.now, expiresAt: null, period: D.period })
})
caseTest('RT-EP-01', 'interval duration', 'minIntervalSeconds only with a duration: expiresAt = startAt + duration × 1000', () => {
  assert.deepEqual(normalize({ minIntervalSeconds: D.smallest, durationSeconds: D.durationSeconds }), { maxWakesPerDay: null, minIntervalSeconds: D.smallest, durationSeconds: D.durationSeconds, startAt: D.now, expiresAt: D.now + D.durationSeconds * MS_PER_SECOND, period: D.period })
})
caseTest('RT-EP-01', 'both gates', 'both gates kept', () => {
  const out = normalize({ ...EXAMPLE, unlimited: true })
  assert.deepEqual([out.maxWakesPerDay, out.minIntervalSeconds], [EXAMPLE.maxWakesPerDay, EXAMPLE.minIntervalSeconds])
})
for (const field of [FIELD.maxWakesPerDay, FIELD.minIntervalSeconds, FIELD.durationSeconds]) {
  const base = field === FIELD.durationSeconds ? { maxWakesPerDay: D.smallest } : { unlimited: true }
  for (const [label, value] of [['1 (smallest)', D.smallest], ['MAX_SAFE_INTEGER (largest)', D.largest]]) {
    caseTest('RT-BVA-01', field + ' ' + label, field + ' = ' + label + ' is accepted', () => {
      assert.equal(normalize({ ...base, [field]: value })[field], value)
    })
  }
  for (const [label, value] of [['0', D.zero], ['-1', D.negative], ['1.5', D.fraction], ['"1"', D.numericString], ['MAX_SAFE_INTEGER + 1', D.overLargest]]) {
    caseTest('RT-BVA-01', field + ' ' + label, field + ' = ' + label + ' is refused invalid-input, field ' + field, () => {
      refused(() => normalize({ ...base, [field]: value }), field)
    })
  }
}
caseTest('RT-EP-02', 'no gate', 'neither maxWakesPerDay nor minIntervalSeconds: refused invalid-input', () => refused(() => normalize({ unlimited: true })))
caseTest('RT-EP-02', 'no span', 'neither durationSeconds nor unlimited: refused invalid-input', () => refused(() => normalize({ maxWakesPerDay: D.smallest })))
caseTest('RT-EP-02', 'both spans', 'both durationSeconds and unlimited: refused invalid-input', () => refused(() => normalize({ maxWakesPerDay: D.smallest, durationSeconds: D.durationSeconds, unlimited: true })))
caseTest('RT-EP-02', 'unlimited false', 'unlimited: false and no duration: refused invalid-input', () => refused(() => normalize({ maxWakesPerDay: D.smallest, unlimited: false })))

// ---------------------------------------------------------------- edit vs renew (ST)
const previous = stored({ maxWakesPerDay: D.smallest, durationSeconds: D.durationSeconds }, { startAt: D.now, expiresAt: D.now + D.durationSeconds * MS_PER_SECOND, period: D.previousPeriod })
caseTest('RT-ST-01', 'edit', 'an ordinary edit keeps previous.startAt and period; expiresAt from the kept start', () => {
  const out = normalize({ ...EXAMPLE, durationSeconds: D.durationSeconds * 2 }, { now: D.laterNow, previous })
  assert.deepEqual([out.startAt, out.period, out.expiresAt], [previous.startAt, previous.period, previous.startAt + D.durationSeconds * 2 * MS_PER_SECOND])
})
caseTest('RT-ST-01', 'renew', 'renew restarts the duration: startAt = now, period = previous.period + 1', () => {
  const out = normalize({ maxWakesPerDay: D.smallest, durationSeconds: D.durationSeconds, renew: true }, { now: D.laterNow, previous })
  assert.deepEqual([out.startAt, out.period, out.expiresAt], [D.laterNow, previous.period + 1, D.laterNow + D.durationSeconds * MS_PER_SECOND])
})
caseTest('RT-ST-01', 'edit to unlimited', 'an edit to unlimited keeps the start and has no expiry', () => {
  const out = normalize({ maxWakesPerDay: D.smallest, unlimited: true }, { now: D.laterNow, previous })
  assert.deepEqual([out.startAt, out.period, out.expiresAt], [previous.startAt, previous.period, null])
})
const elapsedSeconds = (D.laterNow - D.now) / MS_PER_SECOND
for (const [label, seconds, ok] of [['expiresAt = now - 1 s', elapsedSeconds - 1, false], ['expiresAt = now (boundary)', elapsedSeconds, false], ['expiresAt = now + 1 s', elapsedSeconds + 1, true]]) {
  caseTest('RT-BVA-02', label, 'an edited (non-renew) routine with ' + label + (ok ? ' is accepted' : ' is refused invalid-input'), () => {
    const fn = () => normalize({ maxWakesPerDay: D.smallest, durationSeconds: seconds }, { now: D.laterNow, previous })
    if (ok) assert.equal(fn().expiresAt, previous.startAt + seconds * MS_PER_SECOND)
    else refused(fn)
  })
}
caseTest('RT-BVA-02', 'renew past', 'the same short duration with renew is accepted (it restarts at now)', () => {
  assert.equal(normalize({ maxWakesPerDay: D.smallest, durationSeconds: elapsedSeconds, renew: true }, { now: D.laterNow, previous }).expiresAt, D.laterNow + elapsedSeconds * MS_PER_SECOND)
})

// ---------------------------------------------------------------- the owner's local day
for (const [label, instant, zone, day] of [
  ['last ms of 28 Nov', T.nov28Last, ZONE, DAY.nov28], ['00:00 29 Nov', T.nov29Start, ZONE, DAY.nov29], ['13:00 29 Nov (UTC midnight)', T.utcMidnight, ZONE, DAY.nov29],
  ['same instant in UTC', T.nov29Start, UTC, DAY.nov28], ['00:00 30 Nov', T.nov30Start, ZONE, DAY.nov30],
  ['DST end: 02:30 NZDT', T.apr5FirstTwoThirty, ZONE, DAY.apr5], ['DST end: repeated 02:30 NZST', T.apr5SecondTwoThirty, ZONE, DAY.apr5], ['DST end: last ms', T.apr5Last, ZONE, DAY.apr5], ['DST end: next midnight', T.apr6Start, ZONE, DAY.apr6],
  ['DST start: 01:59:59.999 NZST', T.sep27BeforeGap, ZONE, DAY.sep27], ['DST start: 03:00 NZDT', T.sep27AfterGap, ZONE, DAY.sep27], ['DST start: next midnight', T.sep28Start, ZONE, DAY.sep28],
]) {
  caseTest('RT-BVA-03', label, 'localDay(' + label + ', ' + zone + ') = ' + day, () => assert.equal(R.localDay(instant, zone), day))
}
for (const [label, instant, next] of [
  ['11:00 29 Nov', T.wake1100, T.nov30Start], ['00:00 30 Nov itself', T.nov30Start, T.dec1Start], ['last ms of 29 Nov', T.nov29Last, T.nov30Start],
  ['13:00 4 Apr (before the 25 h day)', T.apr4Noon, T.apr5Start], ['DST end day, repeated hour', T.apr5SecondTwoThirty, T.apr6Start], ['DST end day, its first instant', T.apr5Start, T.apr6Start],
  ['DST start day (23 h), before the gap', T.sep27BeforeGap, T.sep28Start], ['DST start day, after the gap', T.sep27AfterGap, T.sep28Start],
]) {
  caseTest('RT-BVA-04', label, 'startOfNextDay(' + label + ', Pacific/Auckland) is the next local midnight', () => assert.equal(R.startOfNextDay(instant, ZONE), next))
}
const EXAMPLE_ISSUED = Object.freeze([T.wake1100, T.wake1830])
for (const [label, issued, instant, zone, used] of [
  ['the example at 23:59:59.999 29 Nov', EXAMPLE_ISSUED, T.nov29Last, ZONE, 2],
  ['the example at 00:00 30 Nov (reset)', EXAMPLE_ISSUED, T.nov30Start, ZONE, 0],
  ['the 11:00 wake, crossing UTC midnight inside 29 Nov, does not reset', [T.wake1100], T.afterUtcMidnight, ZONE, 1],
  ['the 11:00 wake, at the last instant before UTC midnight', [T.wake1100], T.beforeUtcMidnight, ZONE, 1],
  ['the 11:00 wake, at UTC midnight itself', [T.wake1100], T.utcMidnight, ZONE, 1],
  ['a wake at 23:59:59.999 28 Nov is not 29 Nov\'s', [T.nov28Last], T.nov29Start, ZONE, 0],
  ['the same wake bucketed in UTC is 28 Nov\'s', [T.wake1100], T.utcMidnight, UTC, 0],
  ['DST end: both 02:30s are one day', [T.apr5FirstTwoThirty, T.apr5SecondTwoThirty], T.apr5Last, ZONE, 2],
  ['DST end: reset at the next local midnight', [T.apr5FirstTwoThirty, T.apr5SecondTwoThirty], T.apr6Start, ZONE, 0],
  ['DST start: either side of the gap is one day', [T.sep27BeforeGap], T.sep27AfterGap, ZONE, 1],
  ['DST start: reset at the next local midnight', [T.sep27BeforeGap, T.sep27AfterGap], T.sep28Start, ZONE, 0],
  ['no issued wakes', [], T.wake1100, ZONE, 0],
]) {
  caseTest('RT-EP-03', label, 'usedOn: ' + label + ' → ' + used, () => assert.equal(R.usedOn([...issued], instant, zone), used))
}

// ---------------------------------------------------------------- gateOpensAt
const ex = stored(EXAMPLE)
for (const [label, routine, issued, now, opens] of [
  ['PROP example: after 18:30 the next opens 00:30 30 Nov', ex, EXAMPLE_ISSUED, T.wake1830, T.nov30Open],
  ['PROP example: at 00:00 30 Nov the count reset but only 5.5 h passed', ex, EXAMPLE_ISSUED, T.nov30Start, T.nov30Open],
  ['PROP example: 1 ms before 00:30', ex, EXAMPLE_ISSUED, T.nov30OpenLess, T.nov30Open],
  ['PROP example: at 00:30 exactly (equality passes)', ex, EXAMPLE_ISSUED, T.nov30Open, T.nov30Open],
  ['after one wake at 11:00, the interval opens at 17:00', ex, [T.wake1100], T.wake1100, T.wake1700],
  ['at 17:00 exactly (equality passes)', ex, [T.wake1100], T.wake1700, T.wake1700],
  ['nothing issued: now', ex, [], T.wake1100, T.wake1100],
  ['daily only, 2 used, crossing UTC midnight: still the next local midnight', stored({ maxWakesPerDay: EXAMPLE.maxWakesPerDay }), EXAMPLE_ISSUED, T.wake1830, T.nov30Start],
  ['daily only, 1 of 2 used: now', stored({ maxWakesPerDay: EXAMPLE.maxWakesPerDay }), [T.wake1100], T.afterUtcMidnight, T.afterUtcMidnight],
  ['interval only, 11:00 and 17:00 used: opens 23:00 the same day (no daily count)', stored({ minIntervalSeconds: EXAMPLE.minIntervalSeconds }), [T.wake1100, T.wake1700], T.wake1700, T.wake2300],
  ['both gates, 11:00 and 17:00 used: the daily count holds it to the next local midnight', ex, [T.wake1100, T.wake1700], T.wake1700, T.nov30Start],
  ['DST end: the interval measures 6 actual hours', stored({ minIntervalSeconds: EXAMPLE.minIntervalSeconds }), [T.apr5Wake0200], T.apr5Wake0200, T.apr5Wake0200Plus6h],
  ['DST end: 1/day spent at 02:30 NZDT stays spent in the repeated hour, opens 00:00 6 Apr', stored({ maxWakesPerDay: D.smallest }), [T.apr5FirstTwoThirty], T.apr5SecondTwoThirty, T.apr6Start],
  ['DST start: 1/day spent before the gap opens at 00:00 28 Sep', stored({ maxWakesPerDay: D.smallest }), [T.sep27BeforeGap], T.sep27AfterGap, T.sep28Start],
]) {
  caseTest('RT-BVA-05', label, 'gateOpensAt: ' + label, () => assert.equal(R.gateOpensAt(routine, [...issued], now, ZONE), opens))
}

// ---------------------------------------------------------------- isExpired
const span = stored({ maxWakesPerDay: D.smallest, durationSeconds: D.durationSeconds }, { expiresAt: D.now })
for (const [label, routine, now, expired] of [
  ['unlimited', stored({ maxWakesPerDay: D.smallest }), D.now, false],
  ['1 ms before expiresAt', span, D.now - 1, false], ['at expiresAt', span, D.now, true], ['1 ms after', span, D.now + 1, true],
]) {
  caseTest('RT-BVA-06', label, 'isExpired ' + label + ' = ' + expired, () => assert.equal(R.isExpired(routine, now), expired, json(routine)))
}
