// Watch slice A pure cadence compiler and time helper table tests.
import assert from 'node:assert/strict'
import { test } from 'node:test'
import {
  compileCadence, compileWatchCadence, compileWatchTiming, cadenceSlots, cadenceLabel,
} from '../../src/watch/cadence.js'
import { localDate, isCalendarDate, isValidTimeZone, endOfLocalDayUntil, endOfLocalDayUtcIso } from '../../src/watch/time.js'
import { NOW, LOCAL_TODAY } from './helpers.mjs'

const schedule = (everyMinutes, start = '09:00', end = '21:00', timeZone = 'Pacific/Auckland') => ({
  frequency: { everyMinutes }, window: { start, end }, timeZone,
})
const lines = (compiled) => compiled.split('\n')
const rruleOf = (compiled) => lines(compiled)[1]

test('compileCadence expands all eight cadences into by-hour/by-minute RRULE lines with anchored DTSTART', () => {
  const cases = [
    [15, '09:00', '10:00', 'BYHOUR=9;BYMINUTE=0,15,30,45'],
    [30, '09:00', '10:00', 'BYHOUR=9;BYMINUTE=0,30'],
    [60, '09:00', '21:00', 'BYHOUR=9,10,11,12,13,14,15,16,17,18,19,20;BYMINUTE=0'],
    [120, '09:00', '21:00', 'BYHOUR=9,11,13,15,17,19;BYMINUTE=0'],
    [180, '09:00', '21:00', 'BYHOUR=9,12,15,18;BYMINUTE=0'],
    [240, '09:00', '21:00', 'BYHOUR=9,13,17;BYMINUTE=0'],
    [360, '09:00', '21:00', 'BYHOUR=9,15;BYMINUTE=0'],
    [720, '09:00', '21:00', 'BYHOUR=9;BYMINUTE=0'],
  ]
  for (const [everyMinutes, start, end, expectedRule] of cases) {
    const compiled = compileCadence(schedule(everyMinutes, start, end), { now: NOW, anchorDate: LOCAL_TODAY })
    const [dtstart, rrule] = lines(compiled)
    assert.equal(lines(compiled).length, 2, 'two-line timing for ' + everyMinutes)
    assert.equal(dtstart, 'DTSTART;TZID=Pacific/Auckland:20261224T090000', 'DTSTART anchor for ' + everyMinutes)
    assert.equal(rrule, 'RRULE:FREQ=DAILY;' + expectedRule, 'RRULE for ' + everyMinutes)
    assert.equal(compileWatchCadence(schedule(everyMinutes, start, end), { now: NOW, anchorDate: LOCAL_TODAY }), compiled)
    assert.equal(compileWatchTiming(schedule(everyMinutes, start, end), { now: NOW, anchorDate: LOCAL_TODAY }), compiled)
  }
})

test('compileCadence anchors DTSTART to anchorDate/local date and honours other IANA zones', () => {
  const defaultAnchor = compileCadence(schedule(60), { now: NOW })
  assert.ok(defaultAnchor.startsWith('DTSTART;TZID=Pacific/Auckland:20261224T090000\n'))
  const la = compileCadence(schedule(60, '09:00', '17:00', 'America/Los_Angeles'), { now: Date.parse('2026-12-24T00:00:00Z') })
  assert.ok(la.startsWith('DTSTART;TZID=America/Los_Angeles:20261223T090000\n'), 'local date in zone for anchor: ' + la)
  for (const anchorDate of ['2026-12-31', Date.parse('2026-12-30T12:00:00Z'), new Date('2026-12-30T12:00:00Z')]) {
    const anchored = compileCadence(schedule(60), { now: NOW, anchorDate })
    assert.ok(anchored.startsWith('DTSTART;TZID=Pacific/Auckland:20261231T090000\n'), 'anchor ' + String(anchorDate))
  }
})

test('compileCadence appends UTC UNTIL at 23:59:59 local end-of-day including DST transitions', () => {
  const cases = [
    ['Pacific/Auckland', '2026-12-31', 'UNTIL=20261231T105959Z'],
    ['America/New_York', '2026-03-08', 'UNTIL=20260309T035959Z'], // spring forward
    ['America/New_York', '2026-11-01', 'UNTIL=20261102T045959Z'], // fall back
    ['Europe/London', '2026-03-29', 'UNTIL=20260329T225959Z'],
    ['Asia/Tokyo', '2027-01-01', 'UNTIL=20270101T145959Z'],
  ]
  for (const [timeZone, date, suffix] of cases) {
    const compiled = compileCadence(schedule(60, '09:00', '17:00', timeZone), { now: NOW, notAfter: date })
    assert.ok(rruleOf(compiled).endsWith(';' + suffix), timeZone + ' ' + date + ': ' + rruleOf(compiled))
    const localDay = localDate(NOW, timeZone).replace(/-/g, '')
    assert.equal(compiled.split('\n')[0], 'DTSTART;TZID=' + timeZone + ':' + localDay + 'T090000')
  }
})

test('compileCadence rejects unsupported cadences, invalid windows, non-alignment and bad zones', () => {
  const bad = [
    ['unsupported 45', schedule(45, '09:00', '10:00'), /cadence/i],
    ['start equals end', schedule(60, '09:00', '09:00'), /window/i],
    ['end before start', schedule(60, '21:00', '09:00'), /window/i],
    ['non-whole-hour end', schedule(60, '09:00', '10:30'), /window/i],
    ['non-whole-hour start', schedule(60, '09:30', '10:30'), /window/i],
    ['malformed HH:MM', schedule(60, '9:00', '10:00'), /window/i],
    ['24:00 end', schedule(60, '09:00', '24:00'), /window/i],
    ['window not divisible by cadence', schedule(120, '09:00', '10:00'), /cadence/i],
    ['invalid zone', schedule(60, '09:00', '10:00', 'Mars/Olympus'), /timezone/i],
  ]
  for (const [label, input, pattern] of bad) {
    assert.throws(() => compileCadence(input, { now: NOW }), pattern, label)
  }
  assert.throws(() => compileCadence(schedule(60), { now: NOW, anchorDate: '2026-12-31T00:00:00Z' }), /anchor/i, 'invalid anchorDate')
  assert.throws(() => compileCadence(schedule(60), { now: NOW, notAfter: 'not-a-date' }))
})

test('cadenceSlots enumerates [start,end) slots/hours/minutes and cadenceLabel names all cadences', () => {
  const hourly = cadenceSlots(schedule(60, '09:00', '21:00'))
  assert.deepEqual(hourly.slots, [540, 600, 660, 720, 780, 840, 900, 960, 1020, 1080, 1140, 1200], 'window end 21:00 is exclusive')
  assert.deepEqual(hourly.hours, [9, 10, 11, 12, 13, 14, 15, 16, 17, 18, 19, 20])
  assert.deepEqual(hourly.minutes, [0])
  assert.equal(hourly.start, 540)
  assert.equal(hourly.end, 1260)
  const half = cadenceSlots(schedule(30, '09:00', '10:00'))
  assert.deepEqual(half.slots, [540, 570])
  assert.deepEqual(half.hours, [9])
  assert.deepEqual(half.minutes, [0, 30])
  const twoHour = cadenceSlots(schedule(120, '09:00', '21:00'))
  assert.deepEqual(twoHour.slots, [540, 660, 780, 900, 1020, 1140])
  assert.deepEqual(twoHour.hours, [9, 11, 13, 15, 17, 19])
  assert.deepEqual(cadenceSlots(schedule(720, '00:00', '12:00')).slots, [0])
  assert.throws(() => cadenceSlots(schedule(720, '00:00', '23:00')), /cadence/i)
  const labels = new Map([[15, 'Every 15 minutes'], [30, 'Every 30 minutes'], [60, 'Every hour'], [120, 'Every 2 hours'], [180, 'Every 3 hours'], [240, 'Every 4 hours'], [360, 'Every 6 hours'], [720, 'Every 12 hours']])
  for (const [everyMinutes, label] of labels) assert.equal(cadenceLabel(everyMinutes), label)
})

test('time helpers: localDate, isCalendarDate, isValidTimeZone and end-of-local-day UNTIL values', () => {
  assert.equal(localDate(NOW, 'Pacific/Auckland'), '2026-12-24')
  assert.equal(localDate(NOW, 'America/Los_Angeles'), '2026-12-23')
  assert.equal(localDate(Date.parse('2026-12-31T23:30:00Z'), 'Pacific/Auckland'), '2027-01-01')
  for (const [value, expected] of [
    ['2026-12-31', true], ['2024-02-29', true], ['2026-02-29', false], ['2026-13-01', false],
    ['2026-1-1', false], ['2026-12-31T00:00:00Z', false], ['', false], [null, false],
  ]) assert.equal(isCalendarDate(value), expected, 'isCalendarDate ' + String(value))
  for (const [value, expected] of [
    ['Pacific/Auckland', true], ['UTC', true], ['Etc/GMT+12', true], ['America/New_York', true],
    ['Mars/Olympus', false], ['', false], [null, false],
  ]) assert.equal(isValidTimeZone(value), expected, 'isValidTimeZone ' + String(value))
  assert.equal(endOfLocalDayUntil('2026-12-31', 'Pacific/Auckland'), '20261231T105959Z')
  assert.equal(endOfLocalDayUtcIso('2026-12-31', 'Pacific/Auckland'), '2026-12-31T10:59:59.000Z')
  assert.equal(endOfLocalDayUntil('2026-03-08', 'America/New_York'), '20260309T035959Z')
  assert.equal(endOfLocalDayUntil('2026-11-01', 'America/New_York'), '20261102T045959Z')
  assert.equal(endOfLocalDayUntil('2027-01-01', 'Asia/Tokyo'), '20270101T145959Z')
})
