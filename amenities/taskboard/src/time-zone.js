/** The owner's IANA zone is a display preference, not a wake gate. */
export function isTimeZone(timeZone) {
  if (typeof timeZone !== 'string' || timeZone === '') return false
  try { new Intl.DateTimeFormat(undefined, { timeZone }); return true } catch { return false }
}

const EXPLICIT_ISO = /^\d{4}-\d{2}-\d{2}T\d{2}:\d{2}(?::\d{2}(?:\.\d{1,3})?)?(?:Z|[+-]\d{2}:\d{2})$/

/** Parse a real ISO instant with an explicit offset, or epoch milliseconds. */
export function explicitInstant(value) {
  if (typeof value === 'string') {
    if (!EXPLICIT_ISO.test(value)) return NaN
    // Date.parse normalizes some nonexistent dates; reject those and ISO's special end-of-day hour.
    const [year, month, day] = value.slice(0, 10).split('-').map(Number)
    const normalized = new Date(0)
    normalized.setUTCFullYear(year, month - 1, day)
    if (normalized.getUTCMonth() !== month - 1 || normalized.getUTCDate() !== day || Number(value.slice(11, 13)) > 23) return NaN
    value = Date.parse(value)
  }
  return Number.isSafeInteger(value) && Number.isFinite(new Date(value).getTime()) ? value : NaN
}
