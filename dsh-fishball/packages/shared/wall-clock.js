/** Calendar arithmetic shared by reminders and mail digests; no timer or profile state. */
const CLOCK = Object.freeze({ dayMs: 86_400_000, offsetProbeMs: 172_800_000, millisecondDigits: 3 })
/** Build a UTC instant without Date.UTC's 1900 offset for years below 100. */
export function utcTime(parts) {
  const date = new Date(Date.UTC(2000, parts.month - 1, parts.day, parts.hour ?? 0, parts.minute ?? 0, parts.second ?? 0, parts.millisecond ?? 0))
  date.setUTCFullYear(parts.year)
  return date.getTime()
}

/** The plain calendar date parts of one UTC instant. */
export function utcDate(instant) {
  const date = new Date(instant)
  return { year: date.getUTCFullYear(), month: date.getUTCMonth() + 1, day: date.getUTCDate() }
}

/** Shift a plain date by whole days without leaving the Gregorian calendar. */
export function shiftDate(date, days) {
  return utcDate(utcTime({ ...date, hour: 12 }) + days * CLOCK.dayMs)
}

/** One comparable integer per plain date. */
export const dateKey = (date) => date.year * 10_000 + date.month * 100 + date.day

const ZONE_FORMATTERS = new Map()

/**
 * The Intl formatter of one zone. Intl owns the zone database; an unknown zone throws RangeError,
 * which is the only validation a zone name needs here.
 */
export function formatterFor(zone) {
  let formatter = ZONE_FORMATTERS.get(zone)
  if (formatter === undefined) {
    formatter = new Intl.DateTimeFormat('en-US', {
      timeZone: zone,
      hourCycle: 'h23',
      year: 'numeric',
      month: '2-digit',
      day: '2-digit',
      hour: '2-digit',
      minute: '2-digit',
      second: '2-digit',
      fractionalSecondDigits: CLOCK.millisecondDigits,
    })

    ZONE_FORMATTERS.set(zone, formatter)
  }
  return formatter
}

/** One instant's wall-clock parts in a zone. */
function localParts(instant, zone) {
  const parts = {}
  for (const part of formatterFor(zone).formatToParts(instant)) {
    if (part.type !== 'literal') parts[part.type] = part.value
  }
  return {
    year: Number(parts.year),
    month: Number(parts.month),
    day: Number(parts.day),
    // Some ICU builds render midnight as 24 even under h23; both name the same local instant.
    hour: Number(parts.hour) % 24,
    minute: Number(parts.minute),
    second: Number(parts.second),
    millisecond: Number(parts.fractionalSecond ?? 0),
  }
}

/** The zone's offset from UTC at one instant, in milliseconds. */
function zoneOffset(instant, zone) {
  const parts = localParts(instant, zone)
  return utcTime(parts) - instant
}

function sameLocal(instant, target, zone) {
  const parts = localParts(instant, zone)
  return parts.year === target.year && parts.month === target.month && parts.day === target.day
    && parts.hour === target.hour && parts.minute === target.minute
    && parts.second === target.second && parts.millisecond === target.millisecond
}

/**
 * The UTC instant of one local wall-clock time in a zone, or undefined when that local time does
 * not exist (a spring-forward gap). An overlap yields the earlier instant: probing both sides of
 * the transition finds every candidate the zone maps to the requested wall clock.
 */
export function instantOfLocal(target, zone) {
  const guess = utcTime(target)
  const offsets = new Set()
  for (const probe of [guess - CLOCK.offsetProbeMs, guess, guess + CLOCK.offsetProbeMs]) offsets.add(zoneOffset(probe, zone))
  const candidates = []
  for (const offset of offsets) {
    const candidate = guess - offset
    if (!candidates.includes(candidate) && sameLocal(candidate, target, zone)) candidates.push(candidate)
  }
  return candidates.length === 0 ? undefined : Math.min(...candidates)
}

/** The plain local date of one instant. */
export const localDate = (instant, zone) => {
  const parts = localParts(instant, zone)
  return { year: parts.year, month: parts.month, day: parts.day }
}
