import { REFUSAL } from '../../mcp-schema/index.js'
import { EXPOSED_URL, SIDEBAR_SOURCE } from './constants.js'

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

/**
 * The Exposed URL (`set_page_url`): parseAccessUrl's answers, narrowed to https, or http on a loopback
 * host, with no query or fragment (EXPOSED_URL). Never echo the input.
 */
export function parseExposedUrl(value) {
  const url = parseAccessUrl(value)
  if (typeof url !== 'string' || EXPOSED_URL.forbidden.some((mark) => value.includes(mark))) return url === null ? null : undefined
  const { protocol, hostname } = new URL(url)
  return protocol === EXPOSED_URL.https || (protocol === EXPOSED_URL.http && EXPOSED_URL.loopbackHosts.includes(hostname)) ? url : undefined
}

/**
 * One kind of agent-offered URL, kept per token entry. Offers are volatile and belong to the
 * verified, current pairing, not a display name; `admits(entryKey)` narrows which entries may offer and
 * `parse` is the kind's URL rule (undefined refuses, null withdraws).
 */
function createOfferStore({ tokens, pairs, admits, parse, changed }) {
  const offers = new Map()
  return Object.freeze({
    set(caller, value) {
      const { entryKey, principalKey, generation } = caller
      const entry = tokens.get(entryKey)
      if (principalKey === undefined || pairs.pairOf(entryKey)?.principalKey !== principalKey
        || entry?.enabled !== true || entry.generation !== generation || !admits(entryKey)) return { ok: false, code: REFUSAL.forbidden }
      const url = parse(value)
      if (url === undefined) return { ok: false, code: REFUSAL.invalidArguments }
      if (url === null) {
        if (offers.delete(entryKey)) changed()
      } else if (offers.get(entryKey)?.url !== url || offers.get(entryKey)?.principalKey !== principalKey) {
        offers.set(entryKey, { principalKey, url })
        changed()
      }
      return { ok: true }
    },
    /** The offer of `pair`'s entry, only while that pair is the one that made it (never an old pair's). */
    of(pair) {
      const offer = offers.get(pair.entryKey)
      return offer?.principalKey === pair.principalKey ? offer.url : undefined
    },
    revoke(entryKey) { if (offers.delete(entryKey)) changed() },
  })
}

/**
 * The agents' URL offers and the one sidebar rule built on them (settings state and the sidebar
 * both read `sidebar`). Two offer stores of one kind: `set_access_url` (any paired agent's quick
 * access URL, parseAccessUrl) and `set_page_url` (the Exposed URL, parseExposedUrl, admitted only from
 * the current hosted entry). A revocation clears both.
 * @param deps.isHosted - `(entryKey) => boolean`: the entry is a hosted entry (hosted/ `isHosted`): its tag and source words
 * @param deps.currentHosted - `() => entryKey | undefined`: hosted/ `currentHosted`, the one rule both
 *   `set_page_url` acceptance and the sidebar's Fishball entry follow
 */
export function createQuickAccess({ tokens, pairs, isHosted, currentHosted }) {
  const listeners = new Set()
  const changed = () => { for (const listener of listeners) listener() }
  const isCurrentHosted = (entryKey) => entryKey !== undefined && entryKey === currentHosted()
  const access = createOfferStore({ tokens, pairs, admits: () => true, parse: parseAccessUrl, changed })
  const page = createOfferStore({ tokens, pairs, admits: isCurrentHosted, parse: parseExposedUrl, changed })

  /**
   * An entry's sidebar entry (IMPLEMENTATION.md "Connector"): the hosted entry opens Override URL ▸
   * Exposed URL ▸ the local default (url null); any other entry Override URL ▸ its agent's quick
   * access URL ▸ none. `show` is the token entry's `sidebar` field (absent = shown).
   */
  function sidebar(entryKey) {
    const pair = pairs.pairOf(entryKey)
    const hosted = isHosted(entryKey)
    // Only the current hosted entry's offer counts, so an entry that stopped being current shows none.
    const exposedUrl = isCurrentHosted(entryKey) && pair !== undefined ? page.of(pair) ?? null : null
    const agentUrl = !hosted && pair !== undefined ? access.of(pair) ?? null : null
    const override = parseAccessUrl(pair?.quickAccessOverride)
    const offered = hosted ? exposedUrl : agentUrl
    const [url, source] = typeof override === 'string' ? [override, SIDEBAR_SOURCE.override]
      : offered !== null ? [offered, hosted ? SIDEBAR_SOURCE.exposed : SIDEBAR_SOURCE.agent]
        : [null, hosted ? SIDEBAR_SOURCE.local : SIDEBAR_SOURCE.none]
    return Object.freeze({ hosted, show: tokens.get(entryKey)?.sidebar !== false, url, source, exposedUrl, agentUrl })
  }

  return Object.freeze({
    setAccessUrl: access.set,
    setPageUrl: page.set,
    sidebar,
    /**
     * The sidebar quick access row URL of a principal's entry, or undefined: never for the hosted
     * agent (it has the one Fishball entry, Decision 6), an entry saved with `sidebar: false`, or
     * no URL.
     */
    effective(principalKey) {
      const pair = pairs.byPrincipal(principalKey)
      const row = pair === undefined ? undefined : sidebar(pair.entryKey)
      return row === undefined || row.hosted || !row.show || row.url === null ? undefined : row.url
    },
    /** The current hosted entry's sidebar entry (currentHosted), or null without one. */
    hostedSidebar() {
      const entryKey = currentHosted()
      return entryKey === undefined ? null : sidebar(entryKey)
    },
    revoke(entryKey) {
      access.revoke(entryKey)
      page.revoke(entryKey)
    },
    onChange(listener) {
      listeners.add(listener)
      return () => listeners.delete(listener)
    },
  })
}
