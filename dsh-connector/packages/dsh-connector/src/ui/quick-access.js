import { REFUSAL } from '../../mcp-schema/index.js'
import { SIDEBAR_SOURCE } from './constants.js'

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
 * The agents' URL offers (`set_access_url`, any paired agent's quick access URL, parseAccessUrl) and the
 * one sidebar rule built on them (settings state and the sidebar both read `sidebar`). The hosted
 * Fishball offers its URL the same way as any agent (single sidebar URL, owner 2026-12-07): one value,
 * one offer, one rule. A revocation clears the offer.
 * @param deps.isHosted - `(entryKey) => boolean`: the entry is a hosted entry (hosted/ `isHosted`): its tag and source words
 * @param deps.currentHosted - `() => entryKey | undefined`: hosted/ `currentHosted`, the one hosted entry
 *   whose offer the sidebar's Fishball entry uses
 */
export function createQuickAccess({ tokens, pairs, isHosted, currentHosted }) {
  const listeners = new Set()
  const changed = () => { for (const listener of listeners) listener() }
  const isCurrentHosted = (entryKey) => entryKey !== undefined && entryKey === currentHosted()
  const access = createOfferStore({ tokens, pairs, admits: () => true, parse: parseAccessUrl, changed })
  /** The owner's Display name for an entry's sidebar button (its token entry's `displayName`), or null. */
  const ownerName = (entryKey) => tokens.get(entryKey)?.displayName ?? null

  /**
   * An entry's sidebar entry (IMPLEMENTATION.md "Connector"): Override URL ▸ its agent's quick access
   * URL ▸ the local default (hosted, url null) or none. `show` is the token entry's `sidebar` field
   * (absent = shown). `name` is the name its sidebar button shows: the owner's Display name, else the
   * agent's own name; null for an unpaired entry, for none, or for a hosted entry's connector-generated name (a placeholder,
   * not the user's choice; the user, 2026-12-09), where the row reads "Fishball". The settings page's
   * Sidebar tab shows the same name (the owner, 2026-12-10).
   */
  function sidebar(entryKey) {
    const pair = pairs.pairOf(entryKey)
    const hosted = isHosted(entryKey)
    // Of the hosted entries only the current one's offer counts, so an entry that stopped being current shows none.
    const agentUrl = (!hosted || isCurrentHosted(entryKey)) && pair !== undefined ? access.of(pair) ?? null : null
    const override = parseAccessUrl(pair?.quickAccessOverride)
    const [url, source] = typeof override === 'string' ? [override, SIDEBAR_SOURCE.override]
      : agentUrl !== null ? [agentUrl, SIDEBAR_SOURCE.agent]
        : [null, hosted ? SIDEBAR_SOURCE.local : SIDEBAR_SOURCE.none]
    // An unpaired entry has no sidebar button, so no name even with a Display name saved.
    const agentName = hosted && pair?.nameGenerated === true ? null : pair?.name ?? null
    const name = pair === undefined ? null : ownerName(entryKey) ?? agentName
    return Object.freeze({ hosted, show: tokens.get(entryKey)?.sidebar !== false, url, source, agentUrl, name })
  }

  return Object.freeze({
    setAccessUrl: access.set,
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
    /**
     * The owner's Display name for a principal's sidebar button, or null: the button then shows the
     * agent's own name. Sidebar only: Hand over menus and marks keep the agent's name.
     */
    displayName(principalKey) {
      const pair = pairs.byPrincipal(principalKey)
      return pair === undefined ? null : ownerName(pair.entryKey)
    },
    /**
     * The current hosted entry's sidebar entry (currentHosted), or null without one. Its agent's own
     * name is the hosted Fishball's `identity.name` (sent by `pair`/`set_name`) or a page-bound name.
     * `key` is its paired principal's key (null while unpaired): the UI snapshot's `hosted.key`, so the
     * sidebar can draw that agent's self-drawn icon (state.js Icons).
     */
    hostedSidebar() {
      const entryKey = currentHosted()
      return entryKey === undefined ? null : Object.freeze({ ...sidebar(entryKey), key: pairs.pairOf(entryKey)?.principalKey ?? null })
    },
    revoke: access.revoke,
    onChange(listener) {
      listeners.add(listener)
      return () => listeners.delete(listener)
    },
  })
}
