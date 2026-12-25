/**
 * Verification of a `private_key_jwt` client assertion at the token endpoint (RFC 7523 §2.2, §3;
 * OIDC Core §9; RFC 7515/7517/7519; the owner's option 1, 2026-12-19). The client id is the CIMD
 * document URL; the assertion's `iss` and `sub` name it, and its signature must verify against a
 * key from the document's `jwks_uri`. The CIMD and JWKS fetchers are injected so tests use local
 * fixtures and the verification itself stays independent of transport and caching.
 *
 * A refusal's `reason` is for diagnostics and logs only; the token endpoint answers one
 * `invalid_client` (counted) or `invalid_request` (missing/wrong type or assertion), never the
 * reason. A verified assertion's `jti` is remembered until its `exp` and may not be presented
 * again (the cache is bounded; expired entries are pruned first).
 */
import { constants as cryptoConstants, createPublicKey, verify as verifySignature } from 'node:crypto'
import { CLIENT_AUTH, TIME_UNIT, oauthUrls } from '../../../mcp-schema/index.js'
import { isClientIdUrl, isJwksUri, supportsPrivateKeyJwt } from './client-rules.js'
import { ASSERTION_RULES, CIMD_HTTP, LOG, SIGNED_CLIENTS } from './constants.js'
import { SILENT_LOGGER } from './io.js'

/** Why a private_key_jwt verification was refused (internal diagnostics, never sent to a client). */
export const CLIENT_ASSERTION_REFUSAL = Object.freeze({
  assertionTypeInvalid: 'assertion-type-invalid',
  assertionMissing: 'assertion-missing',
  malformed: 'malformed-assertion',
  algorithmUnsupported: 'algorithm-unsupported',
  clientIdMismatch: 'client-id-mismatch',
  clientNotListed: 'client-not-listed',
  jwksNotListed: 'jwks-not-listed',
  audienceInvalid: 'audience-invalid',
  expired: 'expired',
  jtiInvalid: 'jti-invalid',
  replayed: 'replayed',
  clientMetadataInvalid: 'client-metadata-invalid',
  methodNotPrivateKeyJwt: 'method-not-private-key-jwt',
  jwksUnavailable: 'jwks-unavailable',
  keyNotFound: 'key-not-found',
  signatureInvalid: 'signature-invalid',
})

const isPlainObject = (value) => value !== null && typeof value === 'object' && !Array.isArray(value)

function decodeJsonSegment(segment) {
  if (!ASSERTION_RULES.base64url.test(segment)) return undefined
  try {
    return JSON.parse(Buffer.from(segment, ASSERTION_RULES.encoding).toString(ASSERTION_RULES.textEncoding))
  } catch {
    return undefined
  }
}

/** The compact JWS parts, or undefined when the value is not a well-formed three-part JSON JWS. */
function parseAssertion(assertion) {
  if (typeof assertion !== 'string') return undefined
  const parts = assertion.split('.')
  if (parts.length !== ASSERTION_RULES.parts || !parts.every((part) => ASSERTION_RULES.base64url.test(part))) return undefined
  const header = decodeJsonSegment(parts[ASSERTION_RULES.segment.header])
  const payload = decodeJsonSegment(parts[ASSERTION_RULES.segment.payload])
  if (!isPlainObject(header) || !isPlainObject(payload)) return undefined
  return Object.freeze({
    header,
    payload,
    signingInput: `${parts[ASSERTION_RULES.segment.header]}.${parts[ASSERTION_RULES.segment.payload]}`,
    signature: Buffer.from(parts[ASSERTION_RULES.segment.signature], ASSERTION_RULES.encoding),
  })
}

function audienceMatches(audience, tokenEndpoint) {
  if (typeof audience === 'string') return audience === tokenEndpoint
  return Array.isArray(audience) && audience.length > 0 && audience.every((value) => typeof value === 'string') && audience.includes(tokenEndpoint)
}

/** Keys of a verified JWKS that can verify `header.alg`: public asymmetric keys of the right type, curve and kid. */
function candidateKeys(keys, header, spec) {
  return keys.filter((key) => {
    if (!isPlainObject(key)) return false
    // Never import a key carrying private material, and never a symmetric key.
    if (Object.hasOwn(key, 'd') || key.kty !== spec.kty) return false
    if (key.use !== undefined && key.use !== ASSERTION_RULES.keyUse) return false
    if (key.key_ops !== undefined && (!Array.isArray(key.key_ops) || !key.key_ops.includes(ASSERTION_RULES.keyOp))) return false
    if (key.alg !== undefined && key.alg !== header.alg) return false
    if (spec.crv !== undefined && (Array.isArray(spec.crv) ? !spec.crv.includes(key.crv) : key.crv !== spec.crv)) return false
    if (header.kid !== undefined && key.kid !== header.kid) return false
    return true
  })
}

function signatureVerifies(publicKey, spec, signingInput, signature) {
  const options = { key: publicKey }
  if (spec.dsaEncoding !== undefined) options.dsaEncoding = spec.dsaEncoding
  if (spec.kty === 'RSA' && spec.pss === true) {
    options.padding = cryptoConstants.RSA_PKCS1_PSS_PADDING
    options.saltLength = cryptoConstants.RSA_PSS_SALTLEN_DIGEST
  } else if (spec.kty === 'RSA') {
    options.padding = cryptoConstants.RSA_PKCS1_PADDING
  }
  return verifySignature(spec.hash, Buffer.from(signingInput, ASSERTION_RULES.textEncoding), options, signature)
}

/** A bounded memory of used (client id, jti) pairs until each assertion's exp. */
function createReplayCache(maxEntries) {
  const seen = new Map()
  function prune(now) {
    for (const [key, expiresAt] of seen) if (expiresAt <= now) seen.delete(key)
  }
  return {
    has(key, now) {
      const expiresAt = seen.get(key)
      if (expiresAt === undefined) return false
      if (expiresAt <= now) { seen.delete(key); return false }
      return true
    },
    /** @returns false when `key` was already remembered (a race after an await). */
    remember(key, expiresAt, now) {
      prune(now)
      if (seen.has(key)) return false
      while (seen.size >= maxEntries) seen.delete(seen.keys().next().value)
      seen.set(key, expiresAt)
      return true
    },
  }
}

/**
 * @param deps.cimd - the CIMD fetcher (`createCimdFetcher`)
 * @param deps.jwks - the JWKS fetcher (`createJwksFetcher`)
 * @param deps.logger - optional `{warn}` for refusal diagnostics (reason codes only, never a token or URL)
 * @returns `{verify(client, {origin, now}) => Promise<{ok: true, clientId} | {ok: false, reason}>}`; it
 *   never throws for a bad assertion.
 */
export function createClientAssertionVerifier({ cimd, jwks, logger = SILENT_LOGGER }) {
  const replay = createReplayCache(ASSERTION_RULES.maxJtiEntries)
  const refuse = (reason, cause) => {
    logger.warn(LOG.format, LOG.assertionRefused, cause === undefined ? reason : `${reason}: ${cause}`)
    return Object.freeze({ ok: false, reason })
  }

  return Object.freeze({
    async verify(client, { origin, now }) {
      if (client.method !== CLIENT_AUTH.privateKeyJwt) return refuse(CLIENT_ASSERTION_REFUSAL.methodNotPrivateKeyJwt)
      if (client.assertionType !== ASSERTION_RULES.type) return refuse(CLIENT_ASSERTION_REFUSAL.assertionTypeInvalid)
      if (typeof client.assertion !== 'string' || client.assertion === '') return refuse(CLIENT_ASSERTION_REFUSAL.assertionMissing)
      const parsed = parseAssertion(client.assertion)
      if (parsed === undefined) return refuse(CLIENT_ASSERTION_REFUSAL.malformed)
      const { header, payload, signingInput, signature } = parsed
      // RFC 7515 §4.1.11: no critical extension is understood here, so any crit header is refused.
      if (Object.hasOwn(header, 'crit')) return refuse(CLIENT_ASSERTION_REFUSAL.malformed)
      if (typeof header.alg !== 'string' || !Object.hasOwn(ASSERTION_RULES.algorithms, header.alg)) {
        return refuse(CLIENT_ASSERTION_REFUSAL.algorithmUnsupported)
      }
      const spec = ASSERTION_RULES.algorithms[header.alg]
      if (header.kid !== undefined && (typeof header.kid !== 'string' || header.kid === '')) return refuse(CLIENT_ASSERTION_REFUSAL.malformed)
      const claims = ASSERTION_RULES.claims
      const issuer = payload[claims.issuer]
      const subject = payload[claims.subject]
      if (typeof issuer !== 'string' || issuer === '' || typeof subject !== 'string' || subject !== issuer) {
        return refuse(CLIENT_ASSERTION_REFUSAL.clientIdMismatch)
      }
      if (client.clientId !== undefined && client.clientId !== issuer) return refuse(CLIENT_ASSERTION_REFUSAL.clientIdMismatch)
      if (!isClientIdUrl(issuer)) return refuse(CLIENT_ASSERTION_REFUSAL.clientMetadataInvalid)
      const agent = SIGNED_CLIENTS.find(({ clientIds }) => clientIds.some((pattern) => pattern.test(issuer)))
      if (agent === undefined) return refuse(CLIENT_ASSERTION_REFUSAL.clientNotListed)
      if (!audienceMatches(payload[claims.audience], oauthUrls(origin).tokenEndpoint)) return refuse(CLIENT_ASSERTION_REFUSAL.audienceInvalid)
      const expires = payload[claims.expires]
      const expiresMs = typeof expires === 'number' ? expires * TIME_UNIT.msPerSecond : NaN
      if (!Number.isFinite(expiresMs) || now >= expiresMs) return refuse(CLIENT_ASSERTION_REFUSAL.expired)
      const jti = payload[claims.jti]
      if (typeof jti !== 'string' || jti === '') return refuse(CLIENT_ASSERTION_REFUSAL.jtiInvalid)
      const issuedAt = payload[claims.issuedAt]
      if (issuedAt !== undefined && (typeof issuedAt !== 'number' || !Number.isFinite(issuedAt))) {
        return refuse(CLIENT_ASSERTION_REFUSAL.malformed)
      }
      const replayKey = JSON.stringify([issuer, jti])
      if (replay.has(replayKey, now)) return refuse(CLIENT_ASSERTION_REFUSAL.replayed)

      const fetched = await cimd.fetch(issuer)
      if (!fetched.ok) return refuse(CLIENT_ASSERTION_REFUSAL.clientMetadataInvalid, fetched.reason)
      const doc = fetched.doc
      if (!isPlainObject(doc)) return refuse(CLIENT_ASSERTION_REFUSAL.clientMetadataInvalid)
      if (!supportsPrivateKeyJwt(doc)) return refuse(CLIENT_ASSERTION_REFUSAL.methodNotPrivateKeyJwt)
      const jwksUri = doc[CIMD_HTTP.jwksUriField]
      if (!isJwksUri(jwksUri)) return refuse(CLIENT_ASSERTION_REFUSAL.clientMetadataInvalid)
      if (!agent.keyOrigins.includes(new URL(jwksUri).origin)) return refuse(CLIENT_ASSERTION_REFUSAL.jwksNotListed)

      let keySet = await jwks.fetch(jwksUri)
      if (!keySet.ok) return refuse(CLIENT_ASSERTION_REFUSAL.jwksUnavailable, keySet.reason)
      const keysOf = (jwks) => (isPlainObject(jwks) && Array.isArray(jwks.keys) ? jwks.keys : [])
      let candidates = candidateKeys(keysOf(keySet.doc), header, spec)
      if (candidates.length === 0) {
        // A cached key set can predate a rotation: refresh once before refusing an unknown key.
        keySet = await jwks.fetch(jwksUri, { refresh: true })
        if (!keySet.ok) return refuse(CLIENT_ASSERTION_REFUSAL.jwksUnavailable, keySet.reason)
        candidates = candidateKeys(keysOf(keySet.doc), header, spec)
      }
      if (candidates.length === 0) return refuse(CLIENT_ASSERTION_REFUSAL.keyNotFound)

      let verified = false
      let attempted = false
      for (const jwk of candidates) {
        let publicKey
        try { publicKey = createPublicKey({ key: jwk, format: 'jwk' }) } catch { continue }
        attempted = true
        try {
          if (signatureVerifies(publicKey, spec, signingInput, signature)) { verified = true; break }
        } catch { /* a malformed key or signature: try the next candidate */ }
      }
      if (!verified) return refuse(attempted ? CLIENT_ASSERTION_REFUSAL.signatureInvalid : CLIENT_ASSERTION_REFUSAL.keyNotFound)
      if (!replay.remember(replayKey, expiresMs, now)) return refuse(CLIENT_ASSERTION_REFUSAL.replayed)
      return Object.freeze({ ok: true, clientId: issuer })
    },
  })
}
