/**
 * Test-only fixtures for private_key_jwt: local crypto keys, compact JWS signing and shared claim
 * values. Never used by production code; no external network and no committed private keys.
 */
import { constants as cryptoConstants, generateKeyPairSync, sign as cryptoSign } from 'node:crypto'
import { CLIENT_AUTH, oauthUrls } from '../../mcp-schema/index.js'

/** The two official client id shapes: ChatGPT's stable document and one per-connection document. */
export const CLIENT_ID = 'https://chatgpt.com/oauth/client.json'
export const OTHER_CLIENT_ID = 'https://chatgpt.com/oauth/fbtest-Conn_01/client.json'
/** A usable CIMD client id that is not on the official list. */
export const UNLISTED_CLIENT_ID = 'https://agent.example/cimd.json'
export const JWKS_URI = 'https://chatgpt.com/oauth/jwks.json'
export const ORIGIN = 'https://dsh.example'
export const OTHER_ORIGIN = 'https://other-dsh.example'
export const AUDIENCE = oauthUrls(ORIGIN).tokenEndpoint
export const ASSERTION_TYPE = 'urn:ietf:params:oauth:client-assertion-type:jwt-bearer'
export const AUTH_METHODS_FIELD = 'token_endpoint_auth_methods_supported'
export const NOW = Date.UTC(2030, 0, 1)

export const REFUSAL = Object.freeze({
  assertionTypeInvalid: 'assertion-type-invalid', assertionMissing: 'assertion-missing', malformed: 'malformed-assertion',
  algorithmUnsupported: 'algorithm-unsupported', clientIdMismatch: 'client-id-mismatch', audienceInvalid: 'audience-invalid',
  expired: 'expired', jtiInvalid: 'jti-invalid', replayed: 'replayed', clientMetadataInvalid: 'client-metadata-invalid',
  methodNotPrivateKeyJwt: 'method-not-private-key-jwt', jwksUnavailable: 'jwks-unavailable', keyNotFound: 'key-not-found',
  signatureInvalid: 'signature-invalid',
  clientNotListed: 'client-not-listed', jwksNotListed: 'jwks-not-listed',
})

const keyPair = (type, options) => generateKeyPairSync(type, options)
export const RSA = keyPair('rsa', { modulusLength: 2048 })
export const RSA_OTHER = keyPair('rsa', { modulusLength: 2048 })
export const P256 = keyPair('ec', { namedCurve: 'P-256' })
export const P384 = keyPair('ec', { namedCurve: 'P-384' })
export const P521 = keyPair('ec', { namedCurve: 'P-521' })
export const ED25519 = keyPair('ed25519')

export const jwkOf = (pair, extra = {}) => ({ ...pair.publicKey.export({ format: 'jwk' }), ...extra })
export const privateJwkOf = (pair, extra = {}) => ({ ...pair.privateKey.export({ format: 'jwk' }), ...extra })
export const b64url = (value) => Buffer.from(value).toString('base64url')

export function signFor(alg, input, privateKey) {
  const hashFor = { 256: 'sha256', 384: 'sha384', 512: 'sha512' }
  const match = /^(RS|PS|ES)(256|384|512)$/.exec(alg)
  if (match) {
    const [, kind, bits] = match
    const hash = hashFor[bits]
    if (kind === 'RS') return cryptoSign(hash, Buffer.from(input), privateKey)
    if (kind === 'PS') return cryptoSign(hash, Buffer.from(input), { key: privateKey, padding: cryptoConstants.RSA_PKCS1_PSS_PADDING, saltLength: cryptoConstants.RSA_PSS_SALTLEN_DIGEST })
    return cryptoSign(hash, Buffer.from(input), { key: privateKey, dsaEncoding: 'ieee-p1363' })
  }
  if (alg === 'EdDSA') return cryptoSign(null, Buffer.from(input), privateKey)
  throw new Error('test fixture cannot sign ' + alg)
}

let jtiSeq = 0
export const freshJti = () => 'jti-' + (++jtiSeq)

export const basePayload = (extra = {}) => ({
  iss: CLIENT_ID, sub: CLIENT_ID, aud: AUDIENCE, exp: Math.floor(NOW / 1000) + 300,
  jti: freshJti(), iat: Math.floor(NOW / 1000), ...extra,
})
export const payloadWithout = (...keys) => {
  const payload = basePayload()
  for (const key of keys) delete payload[key]
  return payload
}

export function makeJwt({ alg = 'RS256', header = {}, payload = basePayload(), payloadRaw, privateKey = RSA.privateKey } = {}) {
  const head = b64url(JSON.stringify({ alg, typ: 'JWT', ...header }))
  const body = b64url(payloadRaw ?? JSON.stringify(payload))
  const input = head + '.' + body
  const signature = signFor(alg, input, privateKey)
  return { token: input + '.' + signature.toString('base64url'), header: head, payload: body, input, signature: signature.toString('base64url') }
}

export const rawToken = (header, payload, signature = 'c2ln') => {
  const head = b64url(typeof header === 'string' ? header : JSON.stringify(header))
  const body = b64url(typeof payload === 'string' ? payload : JSON.stringify(payload))
  return head + '.' + body + '.' + signature
}

export const cimdDoc = (extra = {}) => ({
  client_id: CLIENT_ID, client_name: 'Agent W', redirect_uris: ['https://agent.example/cb'],
  token_endpoint_auth_method: CLIENT_AUTH.privateKeyJwt, jwks_uri: JWKS_URI, ...extra,
})
/** ChatGPT's CIMD shape: singular private_key_jwt preference, plural permitting none and private_key_jwt. */
export const chatgptDoc = (extra = {}) => cimdDoc({
  [AUTH_METHODS_FIELD]: [CLIENT_AUTH.none, CLIENT_AUTH.privateKeyJwt], ...extra,
})
export const docWithout = (...keys) => {
  const doc = cimdDoc()
  for (const key of keys) delete doc[key]
  return doc
}

/** Injected CIMD/JWKS fetchers: return the given doc for any client id/URI, recording every call. */
export const fakeCimd = (docFor = (id) => cimdDoc({ client_id: id })) => {
  const calls = []
  return {
    calls,
    async fetch(clientId, options) {
      calls.push({ clientId, options })
      return typeof docFor === 'function' ? docFor(clientId) : docFor
    },
  }
}
export const fakeJwks = (docOrHandler = { ok: true, doc: { keys: [jwkOf(RSA)] } }) => {
  const calls = []
  return {
    calls,
    async fetch(uri, options) {
      calls.push({ uri, options })
      return typeof docOrHandler === 'function' ? docOrHandler(uri, options) : docOrHandler
    },
  }
}
