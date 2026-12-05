/**
 * The Exposed URL rule (IMPLEMENTATION.md "Fishball side"), one pure function for the Test route, the
 * delivery and the setting read. Blank means the local default (`url: null`).
 */
import { EXPOSURE } from './constants.js'

const RULE = EXPOSURE.url
const INVALID = Object.freeze({ ok: false, code: EXPOSURE.refusal.invalidUrl })
const BLANK = Object.freeze({ ok: true, url: null })

/**
 * @param {unknown} value the entered or stored URL
 * @returns {{ok: true, url: string | null} | {ok: false, code: string}} the normalised URL (trailing
 *   `/`), `null` for a blank value, or the `invalid-url` refusal
 */
export function checkExposedUrl(value) {
  if (value === undefined || value === null) return BLANK
  if (typeof value !== 'string') return INVALID
  const text = value.trim()
  if (text === '') return BLANK
  let url
  try { url = new URL(text) } catch { return INVALID }
  const scheme = url.protocol === RULE.secure || (url.protocol === RULE.plain && RULE.loopbackHosts.includes(url.hostname))
  if (!scheme || url.username !== '' || url.password !== '' || RULE.forbidden.some((mark) => url.href.includes(mark))) return INVALID
  if (!url.pathname.endsWith(RULE.trailing)) url.pathname += RULE.trailing
  return Object.freeze({ ok: true, url: url.href })
}

/** The Exposed URL in force for a stored value: its normalised form, or `null` (blank or invalid: the local default). */
export const exposedUrlOf = (value) => {
  const checked = checkExposedUrl(value)
  return checked.ok ? checked.url : null
}
