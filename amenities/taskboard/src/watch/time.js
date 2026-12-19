/**
 * Small IANA wall-clock helpers shared by Watch validation, cadence compilation, stop rules and the
 * read model. The Watch stores its explicit IANA zone and never infers it from the browser or host.
 */
import { refusal } from '../input.js'

export const TIME = Object.freeze({
  dayMs: 86_400_000,
  hourMs: 3_600_000,
  minuteMs: 60_000,
  secondsPerMinute: 60,
  datePattern: /^(\d{4})-(\d{2})-(\d{2})$/,
  hhmmPattern: /^(?:([01][0-9]|2[0-3])):([0-5][0-9])$/,
  wholeHourPattern: /^(?:[01][0-9]|2[0-3]):00$/,
})

/** Whether Intl accepts this IANA zone name (the stored string is kept exactly as given). */
export function isValidTimeZone(timeZone) {
  if (typeof timeZone !== 'string' || timeZone.trim() === '' || timeZone !== timeZone.trim()) return false
  try { new Intl.DateTimeFormat('en-US', { timeZone }); return true } catch { return false }
}

const formatter = (timeZone) => new Intl.DateTimeFormat('en-US', {
  timeZone, calendar: 'gregory', numberingSystem: 'latn',
  year: 'numeric', month: '2-digit', day: '2-digit', hour: '2-digit', minute: '2-digit', second: '2-digit', hourCycle: 'h23',
})

/** Wall-clock parts of an instant in the named IANA zone. */
export function localParts(ms, timeZone) {
  const values = {}
  for (const part of formatter(timeZone).formatToParts(new Date(ms))) {
    if (part.type !== 'literal') values[part.type] = Number(part.value)
  }
  return {
    year: values.year, month: values.month, day: values.day,
    hour: values.hour === 24 ? 0 : values.hour, minute: values.minute, second: values.second,
  }
}

const pad = (value, width = 2) => String(value).padStart(width, '0')

/** Local calendar date YYYY-MM-DD of an instant in the zone. */
export function localDate(ms, timeZone) {
  const { year, month, day } = localParts(ms, timeZone)
  return `${pad(year, 4)}-${pad(month)}-${pad(day)}`
}

/** Whether a YYYY-MM-DD string is a real Gregorian calendar date. */
export function isCalendarDate(value) {
  if (typeof value !== 'string') return false
  const match = TIME.datePattern.exec(value)
  if (!match) return false
  const year = Number(match[1]), month = Number(match[2]), day = Number(match[3])
  if (month < 1 || month > 12 || day < 1) return false
  const date = new Date(0)
  date.setUTCFullYear(year, month - 1, day)
  return date.getUTCFullYear() === year && date.getUTCMonth() === month - 1 && date.getUTCDate() === day
}

/** Minutes since local midnight of a whole-hour HH:MM string; NaN when invalid. */
export function parseWholeHour(value) {
  if (typeof value !== 'string' || !TIME.wholeHourPattern.test(value)) return NaN
  const [hour, minute] = value.split(':').map(Number)
  return hour * 60 + minute
}

/** Parse HH:MM (minutes may be non-zero for generic callers); NaN when invalid. */
export function parseHhMm(value) {
  if (typeof value !== 'string') return NaN
  const match = TIME.hhmmPattern.exec(value)
  if (!match) return NaN
  return Number(match[1]) * 60 + Number(match[2])
}

/** Offset in milliseconds of the zone at the given UTC instant (positive east of UTC). */
export function zoneOffsetMs(ms, timeZone) {
  const parts = localParts(ms, timeZone)
  const asUtc = Date.UTC(parts.year, parts.month - 1, parts.day, parts.hour, parts.minute, parts.second)
  return asUtc - Math.floor(ms / 1000) * 1000
}

/**
 * Resolve a wall-clock date/time in an IANA zone to its UTC instant. Iterating the zone offset
 * converges for normal times and overlaps; a DST gap resolves to the first post-transition wall
 * time, matching Intl/DSH's local-time handling closely enough for UNTIL boundaries.
 */
export function zonedTimeToUtc(timeZone, { year, month, day, hour = 0, minute = 0, second = 0 }) {
  const wall = Date.UTC(year, month - 1, day, hour, minute, second)
  let instant = wall
  for (let attempt = 0; attempt < 4; attempt += 1) {
    const next = wall - zoneOffsetMs(instant, timeZone)
    if (next === instant) break
    instant = next
  }
  return instant
}

/** Canonical UTC ISO without milliseconds for the inclusive end (23:59:59 local) of a date in zone. */
export function endOfLocalDayUtcIso(date, timeZone) {
  const match = TIME.datePattern.exec(date)
  if (!match) throw refusal('invalid-input', 'date')
  const [year, month, day] = match.slice(1).map(Number)
  return new Date(zonedTimeToUtc(timeZone, { year, month, day, hour: 23, minute: 59, second: 59 })).toISOString()
}

/** UTC RRULE UNTIL basic timestamp (YYYYMMDDTHHMMSSZ) for the inclusive local date. */
export function endOfLocalDayUntil(date, timeZone) {
  return endOfLocalDayUtcIso(date, timeZone).replace(/[-:]/g, '').replace(/\.\d{3}Z$/, 'Z')
}

/** Normalize an instant (Date/number/ISO string) to epoch ms; NaN when invalid. */
export function instantMs(value) {
  if (typeof value === 'number') return Number.isFinite(value) ? value : NaN
  if (value instanceof Date) return value.getTime()
  if (typeof value === 'string') {
    const ms = Date.parse(value)
    return Number.isFinite(ms) ? ms : NaN
  }
  return NaN
}
