/** The owner's IANA zone is a display preference, not a wake gate. */
export function isTimeZone(timeZone) {
  if (typeof timeZone !== 'string' || timeZone === '') return false
  try { new Intl.DateTimeFormat(undefined, { timeZone }); return true } catch { return false }
}
