/**
 * The owner's UI language as the server can know it (the owner, 2026-12-16): DSH's own Settings → Language
 * preference, read from DSH's settings service (the profile's `locale` entry, HOST.localeSetting). Chinese only
 * when that preference is DSH's Chinese locale id; unset, unreadable or any other value is English. While the
 * preference is unset DSH's browser follows the browser's languages, which the server cannot see, so the card is
 * English then. It is one language for every reader, not each page's: core checks an answer against the card it
 * lists itself, without a reader, so a per-reader card would not match core's own copy of it.
 */
import { HOST } from './constants/host.js'
import { REVIEW_CARD } from './constants/presentation.js'

const LOCALE = HOST.localeSetting
const LANGUAGE = REVIEW_CARD.language

/** The card language of a preference value (DSH matches locale ids case-insensitively). */
export const languageOf = (preference) => (typeof preference === 'string' && preference.toLowerCase() === LOCALE.chinese ? LANGUAGE.zh : LANGUAGE.fallback)

/** The language of a board without DSH's settings: the preference unset, so English, never changing. */
export const UNSET_LANGUAGE = Object.freeze({ read: () => languageOf(undefined), onChange: () => () => {} })

/**
 * @param {object} ctx the row's context: `get` (DSH's settings service, looked up) and `on` (its change event)
 * @returns {{read(): string, onChange(fn: () => void): () => void}} `read()` is `en` or `zh`; `onChange` hears a change of the preference
 */
export function profileLanguage(ctx) {
  const listeners = new Set()
  let known
  function read() {
    if (known !== undefined) return known
    let entry
    // No settings service, or one that cannot describe, reads as unset: English.
    try { entry = ctx.get(HOST.settings)?.describe?.().find((row) => row.ns === LOCALE.ns) } catch { entry = undefined }
    const language = languageOf(entry?.value?.[LOCALE.field])
    // Kept only once the locale entry is served; before it runs (load order) the next read asks again.
    if (entry !== undefined) known = language
    return language
  }
  ctx.on(HOST.settingsUpdated, (ns) => {
    if (ns !== LOCALE.ns) return
    known = undefined
    // The event fires inside the settings service's own describe(): listeners (which read again) run after it.
    queueMicrotask(() => { for (const fn of [...listeners]) { try { fn() } catch { /* a listener never fails another */ } } })
  })
  return Object.freeze({
    read,
    onChange(fn) { listeners.add(fn); return () => listeners.delete(fn) },
  })
}
