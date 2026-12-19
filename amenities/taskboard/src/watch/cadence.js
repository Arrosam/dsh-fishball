/**
 * Pure cadence compiler: a Watch's structured frequency/window/timeZone becomes one DSH native
 * rrule timing string (DTSTART with explicit TZID + DAILY BYHOUR/BYMINUTE, and a UTC UNTIL for the
 * inclusive stop date). DSH remains authoritative for recurrence arithmetic and DST resolution.
 */
import { WATCH_CADENCES } from './constants.js'
import { endOfLocalDayUntil, isValidTimeZone, localParts, parseWholeHour, zonedTimeToUtc } from './time.js'

export const CADENCE = Object.freeze({
  minutesInHour: 60,
  labels: Object.freeze({
    15: 'Every 15 minutes', 30: 'Every 30 minutes', 60: 'Every hour', 120: 'Every 2 hours',
    180: 'Every 3 hours', 240: 'Every 4 hours', 360: 'Every 6 hours', 720: 'Every 12 hours',
  }),
  defaultLabel: (everyMinutes) => `Every ${everyMinutes} minutes`,
})

const pad2 = (value) => String(value).padStart(2, '0')

/** Localized cadence label for the read model (English fallback; slice C may localize further). */
export function cadenceLabel(everyMinutes) {
  return CADENCE.labels[everyMinutes] ?? CADENCE.defaultLabel(everyMinutes)
}

/** Whole-hour window bounds in local minutes since midnight; throws when invalid. */
export function windowBounds(window) {
  const start = parseWholeHour(window?.start)
  const end = parseWholeHour(window?.end)
  if (!Number.isFinite(start) || !Number.isFinite(end) || start >= end) throw new TypeError('invalid watch window')
  return { start, end }
}

/**
 * Daily local slots [start, end) as minutes since midnight. Each slot is start + k*every; the
 * window must hold a whole number of steps and the HH:MM slots must be expressible as the
 * BYHOUR x BYMINUTE cartesian product DSH's rrule evaluator produces.
 */
export function cadenceSlots(schedule) {
  const every = schedule?.frequency?.everyMinutes
  if (!WATCH_CADENCES.includes(every)) throw new TypeError('unsupported watch cadence')
  const { start, end } = windowBounds(schedule.window)
  if ((end - start) % every !== 0) throw new TypeError('cadence does not align with window')
  const slots = []
  for (let minute = start; minute < end; minute += every) slots.push(minute)
  if (slots.length === 0) throw new TypeError('cadence has no occurrence in window')
  const hours = [...new Set(slots.map((minute) => Math.floor(minute / CADENCE.minutesInHour)))].sort((a, b) => a - b)
  const minutes = [...new Set(slots.map((minute) => minute % CADENCE.minutesInHour))].sort((a, b) => a - b)
  if (hours.length * minutes.length !== slots.length) throw new TypeError('cadence is not a daily wall-clock grid')
  return { everyMinutes: every, start, end, slots, hours, minutes }
}

const basicDate = (year, month, day) => `${String(year).padStart(4, '0')}${pad2(month)}${pad2(day)}`

/** Local YYYY-MM-DD of an instant in the Watch zone, without relying on the runtime default zone. */
function localDateOf(ms, timeZone) {
  const p = localParts(ms, timeZone)
  return `${String(p.year).padStart(4, '0')}-${pad2(p.month)}-${pad2(p.day)}`
}

/**
 * Whether a strictly future occurrence remains for this schedule at nowMs (the Host create/edit
 * rejects not_future only after the board commit otherwise). A valid daily cadence always has a
 * future slot on a later day, so only a same-day/inclusive notAfter can exhaust the window.
 */
export function hasFutureOccurrence(schedule, { now = Date.now(), notAfter } = {}) {
  if (!isValidTimeZone(schedule?.timeZone)) return false
  const { slots } = cadenceSlots(schedule)
  // Without a stop date the daily recurrence always has a future slot on a later day.
  if (typeof notAfter !== 'string') return true
  const today = localDateOf(now, schedule.timeZone)
  if (notAfter < today) return false
  if (notAfter > today) return true
  const parts = localParts(now, schedule.timeZone)
  for (const minute of slots) {
    const instant = zonedTimeToUtc(schedule.timeZone, {
      year: parts.year, month: parts.month, day: parts.day,
      hour: Math.floor(minute / CADENCE.minutesInHour), minute: minute % CADENCE.minutesInHour, second: 0,
    })
    if (instant > now) return true
  }
  return false
}

/** Anchor date of the DTSTART line: options.anchorDate, else today's local date in the Watch zone. */
function anchorDateOf(schedule, options, nowMs) {
  const raw = options?.anchorDate
  if (typeof raw === 'string') return raw
  if (raw instanceof Date || typeof raw === 'number') {
    const parts = localParts(raw instanceof Date ? raw.getTime() : raw, schedule.timeZone)
    return `${String(parts.year).padStart(4, '0')}-${pad2(parts.month)}-${pad2(parts.day)}`
  }
  const parts = localParts(nowMs, schedule.timeZone)
  return `${String(parts.year).padStart(4, '0')}-${pad2(parts.month)}-${pad2(parts.day)}`
}

/**
 * Compile a validated Watch schedule (or Watch record) into the two-line DSH rrule timing.
 * @param {object} input - schedule {frequency,window,timeZone} or Watch record carrying .schedule.
 * @param {{now?:number|Date, anchorDate?:string|Date|number, notAfter?:string, stop?:object}} [options]
 * @returns {string} "DTSTART;TZID=<zone>:YYYYMMDDTHHMMSS\nRRULE:..."
 */
export function compileCadence(input, rawOptions = {}) {
  const options = typeof rawOptions === 'string' ? { notAfter: rawOptions }
    : rawOptions instanceof Date || typeof rawOptions === 'number' ? { now: rawOptions } : rawOptions
  const schedule = input?.schedule ?? input
  if (!isValidTimeZone(schedule?.timeZone)) throw new TypeError('invalid watch timezone')
  const { hours, minutes, start } = cadenceSlots(schedule)
  const nowMs = options?.now instanceof Date ? options.now.getTime() : Number.isFinite(options?.now) ? options.now : Date.now()
  const anchorDate = anchorDateOf(schedule, options, nowMs)
  const match = /^(\d{4})-(\d{2})-(\d{2})$/.exec(anchorDate)
  if (!match) throw new TypeError('invalid anchor date')
  const startText = schedule.window.start
  const anchor = `${basicDate(Number(match[1]), Number(match[2]), Number(match[3]))}T${startText.replace(':', '')}00`
  const dtstart = `DTSTART;TZID=${schedule.timeZone}:${anchor}`
  const date = options?.notAfter ?? options?.stop?.notAfter?.date ?? input?.stop?.notAfter?.date
    ?? input?.notAfter?.date ?? (typeof input?.notAfter === 'string' ? input.notAfter : undefined)
  const until = typeof date === 'string' && date !== '' ? `;UNTIL=${endOfLocalDayUntil(date, schedule.timeZone)}` : ''
  const rrule = `RRULE:FREQ=DAILY;BYHOUR=${hours.join(',')};BYMINUTE=${minutes.join(',')}${until}`
  return `${dtstart}\n${rrule}`
}

/** Alias used by service/coordinator naming; same pure function. */
export const compileWatchCadence = compileCadence
export const compileWatchTiming = compileCadence
/** Compile a stored Watch record's timing. */
export const compileWatchRrule = (watch, options = {}) => compileCadence(watch, options)
/** Start minute of the window, kept for validation/slot checks. */
export const firstSlotMinute = (schedule) => cadenceSlots(schedule).start

export const compileRrule = compileCadence
