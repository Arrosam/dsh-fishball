/**
 * Remote JSON Web Key Set fetch with the CIMD fetch's SSRF and cache rules (RFC 7523 §3, RFC 7517;
 * private_key_jwt client authentication). The client's CIMD document names the `jwks_uri`; its keys
 * verify the client's `client_assertion` at the token endpoint. Failures are never cached, and a
 * `refresh` fetch bypasses a cached key set so a rotated key can be found without waiting out its
 * `Cache-Control` lifetime.
 */
import { isJwksUri } from './client-rules.js'
import { JWKS_LIMITS, JWKS_REFUSAL } from './constants.js'
import { createRemoteJsonFetcher } from './remote-json.js'

const JWKS_REASONS = Object.freeze({
  urlInvalid: JWKS_REFUSAL.urlInvalid,
  unresolvable: JWKS_REFUSAL.unresolvable,
  privateAddress: JWKS_REFUSAL.privateAddress,
  redirect: JWKS_REFUSAL.redirect,
  status: JWKS_REFUSAL.status,
  notJson: JWKS_REFUSAL.notJson,
  tooLarge: JWKS_REFUSAL.tooLarge,
  timeout: JWKS_REFUSAL.timeout,
  fetchFailed: JWKS_REFUSAL.fetchFailed,
})

/** @returns `undefined` when `doc` is a usable JWKS, else a JWKS_REFUSAL code. */
export function jwksProblem(doc) {
  if (doc === null || typeof doc !== 'object' || Array.isArray(doc)) return JWKS_REFUSAL.documentInvalid
  const keys = doc.keys
  if (!Array.isArray(keys) || keys.length === 0 || keys.length > JWKS_LIMITS.maxKeys) return JWKS_REFUSAL.documentInvalid
  if (!keys.every((key) => key !== null && typeof key === 'object' && !Array.isArray(key))) return JWKS_REFUSAL.documentInvalid
  return undefined
}

/**
 * @param options - same injected seams as `createCimdFetcher`: `{resolve, transport, now, timers}`
 * @returns `{fetch(url, {refresh?}?) => Promise<{ok: true, doc} | {ok: false, reason}>}`; it never
 *   rejects, and `reason` (JWKS_REFUSAL) is internal diagnostics only.
 */
export function createJwksFetcher(options = {}) {
  const fetcher = createRemoteJsonFetcher({
    ...options,
    limits: JWKS_LIMITS,
    reasons: JWKS_REASONS,
    checkUrl: (uri) => (isJwksUri(uri) ? undefined : JWKS_REFUSAL.urlInvalid),
    validate: jwksProblem,
  })
  return Object.freeze({
    fetch(uri, request = {}) { return fetcher.fetch(uri, request) },
  })
}
