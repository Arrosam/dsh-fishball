import { REFUSAL } from '../../mcp-schema/index.js'

const WEB_URL = /^https?:\/\/[^/\\\s?#]/i

/** Absolute HTTP(S) only. Never echo the input or the URL parser's error. */
export function parseAccessUrl(value) {
  if (value === null) return null
  if (typeof value !== 'string' || !WEB_URL.test(value.trim())) return undefined
  try {
    const url = new URL(value.trim())
    if (!url.username && !url.password) return url.href
  } catch { /* Invalid URL. */ }
  return undefined
}

const SOURCE = Object.freeze({ override: 'connector-override', published: 'fishball-published' })

/** Agent offers are volatile and belong to the verified, current pairing, not a display name. */
export function createQuickAccess({ tokens, pairs }) {
  const offers = new Map()
  const listeners = new Set()
  const changed = () => { for (const listener of listeners) listener() }
  // Settings and the sidebar use the same precedence and must not pick up an old pair's offer.
  const resolve = (principalKey) => {
    const pair = pairs.byPrincipal(principalKey)
    if (pair === undefined) return undefined
    const override = parseAccessUrl(pair.quickAccessOverride)
    if (typeof override === 'string') return { url: override, source: SOURCE.override }
    const offer = offers.get(pair.entryKey)
    return offer?.principalKey === principalKey ? { url: offer.url, source: SOURCE.published } : undefined
  }
  return Object.freeze({
    set(caller, value) {
      const { entryKey, principalKey, generation } = caller
      const entry = tokens.get(entryKey)
      if (principalKey === undefined || pairs.pairOf(entryKey)?.principalKey !== principalKey
        || entry?.enabled !== true || entry.generation !== generation) return { ok: false, code: REFUSAL.forbidden }
      const url = parseAccessUrl(value)
      if (url === undefined) return { ok: false, code: REFUSAL.invalidArguments }
      if (url === null) {
        if (offers.delete(entryKey)) changed()
      } else if (offers.get(entryKey)?.url !== url || offers.get(entryKey)?.principalKey !== principalKey) {
        offers.set(entryKey, { principalKey, url })
        changed()
      }
      return { ok: true }
    },
    resolve,
    effective: (principalKey) => resolve(principalKey)?.url,
    revoke(entryKey) { if (offers.delete(entryKey)) changed() },
    onChange(listener) {
      listeners.add(listener)
      return () => listeners.delete(listener)
    },
  })
}
