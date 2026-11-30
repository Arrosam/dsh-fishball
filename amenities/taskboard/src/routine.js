/**
 * Routines (contract §6; proposal "Routines keep time" and "The day belongs to the owner"). Pure:
 * the caller passes the clock and the owner's IANA time zone.
 *
 * - The daily maximum counts issued wakes in the owner's local calendar day [local 00:00, next local
 *   00:00), so it resets at local midnight even on a 23- or 25-hour day.
 * - The minimum interval is elapsed time since the last issued wake (equality passes).
 * - Both gates must pass when both are set. Usage is the list of issued instants, never a counter,
 *   so editing, clearing, re-adding, renewing or changing the zone never refunds a wake.
 */
import { CODE, LIMITS, WAKE_REASON } from './constants.js'
import { refusal } from './board.js'

const TIME = Object.freeze({
  msPerSecond: 1000,
  /** A local day never lasts more than 26 h; one probe past it always lands in the next date. */
  dayProbeMs: 26 * 3600 * 1000,
  /** The precision the first-instant search needs (DSH and the zones resolve whole milliseconds). */
  searchMs: 1,
  dateLocale: 'en-CA',
  dateParts: Object.freeze({ year: 'numeric', month: '2-digit', day: '2-digit' }),
  timeParts: Object.freeze({ hourCycle: 'h23', hour: '2-digit', minute: '2-digit', second: '2-digit' }),
})
export const ROUTINE_FIELDS = Object.freeze(['maxWakesPerDay', 'minIntervalSeconds', 'durationSeconds', 'unlimited', 'renew'])
const formats = new Map()
const formatOf = (timeZone, parts) => {
  const key = timeZone + JSON.stringify(parts)
  if (!formats.has(key)) formats.set(key, new Intl.DateTimeFormat(TIME.dateLocale, { timeZone, ...parts }))
  return formats.get(key)
}
const invalid = (field) => { throw refusal(CODE.invalidInput, field) }
const positive = (value) => Number.isSafeInteger(value) && value > 0
const optionalPositive = (input, name) => {
  if (input[name] === undefined || input[name] === null) return null
  return positive(input[name]) ? input[name] : invalid(name)
}

/** Whether `timeZone` is an IANA zone this runtime knows. */
export function isTimeZone(timeZone) {
  if (typeof timeZone !== 'string' || timeZone === '') return false
  try { formatOf(timeZone, TIME.dateParts); return true } catch { return false }
}

/** The owner's local date of `instant`, 'YYYY-MM-DD'. */
export const localDay = (instant, timeZone) => formatOf(timeZone, TIME.dateParts).format(instant)

/**
 * The first instant of the local date after `instant`'s (DST-safe): found by search between the
 * last instant known to be on the current date and one known to be past it, so a zone whose
 * midnight is skipped still gets its first existing instant of that date.
 */
export function startOfNextDay(instant, timeZone) {
  const today = localDay(instant, timeZone)
  let low = instant
  let high = instant + TIME.dayProbeMs
  while (high - low > TIME.searchMs) {
    const middle = Math.floor((low + high) / 2)
    if (localDay(middle, timeZone) > today) high = middle
    else low = middle
  }
  return high
}

/** How many of `issued` fall on `instant`'s local date. */
export function usedOn(issued, instant, timeZone) {
  const day = localDay(instant, timeZone)
  return issued.filter((at) => localDay(at, timeZone) === day).length
}

export const recordWake = (issued, at) => [...issued, at].slice(-LIMITS.issued)
export const issuedThisEpisode = (wake) => wake.issued.some((at) => at >= wake.eligibleSince)
export const dailyUsage = (routine, issued, at, timeZone) => (routine?.maxWakesPerDay
  ? { used: usedOn(issued, at, timeZone), limit: routine.maxWakesPerDay } : undefined)

const intervalOpensAt = (routine, issued) => (routine.minIntervalSeconds === null || issued.length === 0
  ? undefined : Math.max(...issued) + routine.minIntervalSeconds * TIME.msPerSecond)

export const isExpired = (routine, now) => routine.expiresAt !== null && now >= routine.expiresAt

/**
 * The earliest instant >= now at which every configured gate passes: under the daily maximum on
 * that local date, and at least the minimum interval after the last issued wake.
 */
export function gateOpensAt(routine, issued, now, timeZone) {
  const interval = intervalOpensAt(routine, issued)
  let at = interval === undefined ? now : Math.max(now, interval)
  if (routine.maxWakesPerDay === null) return at
  // Each step moves to a later local date, and only issued instants can fill one, so this ends.
  while (usedOn(issued, at, timeZone) >= routine.maxWakesPerDay) at = startOfNextDay(at, timeZone)
  return at
}

/**
 * The next opportunity of a task that stayed eligible since its last wake (nobody changed
 * anything): the interval when one is set, else the next local midnight, never earlier than
 * gateOpensAt. So a daily-only routine never spends its slots back to back on one idle period.
 */
export function repeatOpensAt(routine, issued, now, timeZone) {
  const open = gateOpensAt(routine, issued, now, timeZone)
  if (routine.minIntervalSeconds !== null || issued.length === 0) return open
  return Math.max(open, startOfNextDay(Math.max(...issued), timeZone))
}

/**
 * The earliest instant this task's routine lets it wake, given its episode (`wake.eligibleSince`):
 * the first wake of an episode uses gateOpensAt, a repeat in the same episode repeatOpensAt.
 * @returns {{at: number, reason?: string}} `reason` names the gate that holds it, when one does.
 */
export function routineOpensAt(routine, wake, now, timeZone) {
  const opensAt = issuedThisEpisode(wake) ? repeatOpensAt : gateOpensAt
  const at = opensAt(routine, wake.issued, now, timeZone)
  if (at <= now) return { at }
  const interval = intervalOpensAt(routine, wake.issued)
  if (interval !== undefined && at <= interval) return { at, reason: WAKE_REASON.minInterval }
  // Waiting for the next local day with slots left (a daily-only repeat) is not a spent allowance.
  const spent = routine.maxWakesPerDay !== null && usedOn(wake.issued, now, timeZone) >= routine.maxWakesPerDay
  return { at, reason: spent ? WAKE_REASON.dailyLimit : WAKE_REASON.nextDay }
}

/**
 * The validated routine for `input` ({maxWakesPerDay?, minIntervalSeconds?, durationSeconds? |
 * unlimited: true, renew?}). An edit keeps `previous`'s start and period; a renewal (or a first
 * routine) starts now as a new period. An edit whose deadline has already passed is refused: the
 * proposal's taskboard_set_routine ("reject a past edited deadline unless intentionally expiring
 * now"); the owner renews instead. `lastPeriod` is the task's highest period ever used, so a
 * routine cleared and added again never reuses a period whose expiry was already handled.
 * @throws a refusal `{code: 'invalid-input', field}`
 */
export function normalizeRoutine(input, { now, previous, lastPeriod = 0, expiredPeriod }) {
  if (input === null || typeof input !== 'object' || Array.isArray(input)) invalid('routine')
  const extra = Object.keys(input).find((key) => !ROUTINE_FIELDS.includes(key))
  if (extra !== undefined) invalid(extra)
  const maxWakesPerDay = optionalPositive(input, 'maxWakesPerDay')
  const minIntervalSeconds = optionalPositive(input, 'minIntervalSeconds')
  if (maxWakesPerDay === null && minIntervalSeconds === null) invalid('maxWakesPerDay|minIntervalSeconds')
  if (input.unlimited !== undefined && input.unlimited !== true) invalid('unlimited')
  if (input.renew !== undefined && typeof input.renew !== 'boolean') invalid('renew')
  const unlimited = input.unlimited === true
  if (unlimited === (input.durationSeconds !== undefined && input.durationSeconds !== null)) invalid('durationSeconds|unlimited')
  const durationSeconds = unlimited ? null : optionalPositive(input, 'durationSeconds')
  const renew = input.renew === true || previous === undefined
  const startAt = renew ? now : previous.startAt
  // An edit after this period's expiry was handled moves the deadline into a new period, so a later
  // expiry blocks and notifies again rather than being taken as already handled.
  const handled = previous !== undefined && expiredPeriod === previous.period
  const period = renew || handled ? Math.max(previous?.period ?? 0, lastPeriod) + 1 : previous.period
  const expiresAt = durationSeconds === null ? null : startAt + durationSeconds * TIME.msPerSecond
  if (!renew && expiresAt !== null && expiresAt <= now) invalid('durationSeconds')
  return { maxWakesPerDay, minIntervalSeconds, durationSeconds, startAt, expiresAt, period }
}
