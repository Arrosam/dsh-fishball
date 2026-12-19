/**
 * Client ID Metadata Document fetch with SSRF limits and caching (R-OA-13, AUTH-EP-08; [spec] CIMD
 * draft §3, §4.4, §6.5, §6.6; MCP Security § Authorization Server Abuse Protection; S7b
 * `cimd-fetch.mjs`). The network rules and cache live in `remote-json.js`, shared with the JWKS
 * fetch; this module adds the CIMD URL and document checks.
 */
import { CIMD_LIMITS } from '../../../mcp-schema/index.js'
import { documentProblem, isClientIdUrl } from './client-rules.js'
import { CIMD_REFUSAL } from './constants.js'
import { createRemoteJsonFetcher } from './remote-json.js'

export { isBlockedAddress } from './remote-json.js'

const CIMD_REASONS = Object.freeze({
  urlInvalid: CIMD_REFUSAL.clientIdInvalid,
  unresolvable: CIMD_REFUSAL.unresolvable,
  privateAddress: CIMD_REFUSAL.privateAddress,
  redirect: CIMD_REFUSAL.redirect,
  status: CIMD_REFUSAL.status,
  notJson: CIMD_REFUSAL.notJson,
  tooLarge: CIMD_REFUSAL.tooLarge,
  timeout: CIMD_REFUSAL.timeout,
  fetchFailed: CIMD_REFUSAL.fetchFailed,
})

/**
 * @param options.resolve - `(hostname) => Promise<string[]>` addresses (default: the system resolver)
 * @param options.transport - `{get(url: URL, addresses: string[], signal: AbortSignal) => Promise<{status, headers, body: AsyncIterable<Uint8Array>}>}`
 *   (default: node:https pinned to `addresses`); `headers` names are lower case, as Node's
 * @param options.now - the clock of the cache, `() => epoch ms`
 * @param options.timers - `{setTimeout, clearTimeout}` for the time bound (default: the global ones)
 * @returns `{fetch(clientId) => Promise<{ok: true, doc} | {ok: false, reason}>}`; it never rejects,
 *   and `reason` (CIMD_REFUSAL) is for diagnostics only, never shown.
 */
export function createCimdFetcher(options = {}) {
  const fetcher = createRemoteJsonFetcher({
    ...options,
    limits: CIMD_LIMITS,
    reasons: CIMD_REASONS,
    checkUrl: (clientId) => (isClientIdUrl(clientId) ? undefined : CIMD_REFUSAL.clientIdInvalid),
    validate: (doc, clientId) => documentProblem(doc, clientId),
  })
  return Object.freeze({
    fetch(clientId) { return fetcher.fetch(clientId) },
  })
}
