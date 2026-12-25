/**
 * private_key_jwt: createClientAssertionVerifier unit tests (RFC 7523 / OIDC private_key_jwt).
 *
 * Every case derives from the requirements contract; keys and JWTs are generated locally with
 * node:crypto, the CIMD and JWKS fetchers are injected fakes, and the clock/origin are injected.
 * No network and no external host is contacted.
 */
import assert from 'node:assert/strict'
import { constants as cryptoConstants, createHmac, sign as cryptoSign } from 'node:crypto'
import { fileURLToPath } from 'node:url'
import { caseTest, forEachVersion } from 'dsh-connector-test-helpers/cases'
import { importBound } from 'dsh-connector-test-helpers/sdk'
import { CLIENT_AUTH, oauthUrls } from '../../mcp-schema/index.js'
import {
  ASSERTION_TYPE, AUDIENCE, AUTH_METHODS_FIELD, CLIENT_ID, ED25519, JWKS_URI, NOW, ORIGIN, OTHER_CLIENT_ID, OTHER_ORIGIN, P256, P384, P521,
  REFUSAL, RSA, RSA_OTHER, b64url, basePayload, chatgptDoc, cimdDoc, docWithout, freshJti, jwkOf, makeJwt, payloadWithout, privateJwkOf, rawToken,
  UNLISTED_CLIENT_ID,
} from '../support/private-key-jwt-fixtures.mjs'

const CLIENT_ASSERTION_FILE = fileURLToPath(new URL('../../src/mcp/oauth-web/client-assertion.js', import.meta.url))
const INDEX_FILE = fileURLToPath(new URL('../../src/mcp/oauth-web/index.js', import.meta.url))
const ID = 'PKJWT-VERIFY'

const clientOf = (options = {}) => {
  const method = Object.hasOwn(options, 'method') ? options.method : CLIENT_AUTH.privateKeyJwt
  const assertionType = Object.hasOwn(options, 'assertionType') ? options.assertionType : ASSERTION_TYPE
  const assertion = Object.hasOwn(options, 'assertion') ? options.assertion : makeJwt().token
  const client = {}
  if (method !== undefined) client.method = method
  if (assertionType !== undefined) client.assertionType = assertionType
  if (assertion !== undefined) client.assertion = assertion
  if (options.clientId !== undefined) client.clientId = options.clientId
  return client
}
const expectOk = (result, clientId = CLIENT_ID) => {
  assert.equal(result.ok, true, 'expected success, got ' + JSON.stringify(result))
  assert.equal(result.clientId, clientId)
}
const expectRefusal = (result, reason, label = '') => {
  assert.equal(result.ok, false, label + ': expected ' + reason + ', got ' + JSON.stringify(result))
  assert.equal(result.reason, reason, label)
}

/** An id that is neither a canonical client id URL nor listed: which check names it first is open. */
const expectUnusableId = (result, label) => {
  assert.equal(result.ok, false, label + ': expected a refusal, got ' + JSON.stringify(result))
  assert.ok([REFUSAL.clientMetadataInvalid, REFUSAL.clientNotListed].includes(result.reason), label + ': reason ' + result.reason)
}

const fakeLogger = () => {
  const lines = []
  const push = (level) => (...args) => { lines.push(level + ' ' + args.map((a) => (typeof a === 'string' ? a : JSON.stringify(a))).join(' ')) }
  return { lines, debug: push('debug'), info: push('info'), warn: push('warn'), error: push('error') }
}

const resolveSpec = async (spec, ...args) => (typeof spec === 'function' ? spec(...args) : spec)

export function registerPrivateKeyJwtVerifierCases(version) {
  let loaded
  const load = async () => {
    loaded ??= (async () => {
      const direct = await importBound(version, CLIENT_ASSERTION_FILE)
      const index = await importBound(version, INDEX_FILE)
      return { ...direct, index }
    })()
    return loaded
  }
  const makeWorld = (mod, { cimd, jwks, logger } = {}) => {
    const cimdCalls = []
    const jwksCalls = []
    const cimdFetcher = {
      async fetch(clientId, options) {
        cimdCalls.push({ clientId, options })
        return resolveSpec(cimd ?? ((id) => ({ ok: true, doc: cimdDoc({ client_id: id }) })), clientId, options)
      },
    }
    const jwksFetcher = {
      async fetch(uri, options) {
        jwksCalls.push({ uri, options })
        return resolveSpec(jwks ?? { ok: true, doc: { keys: [jwkOf(RSA)] } }, uri, options)
      },
    }
    return { verifier: mod.createClientAssertionVerifier({ cimd: cimdFetcher, jwks: jwksFetcher, logger }), cimdCalls, jwksCalls }
  }
  const row = (part, title, fn) => caseTest(version, ID, part, title, async () => {
    const mod = await load()
    assert.equal(typeof mod.createClientAssertionVerifier, 'function')
    await fn(mod)
  })
  const verify = (verifier, client, options = {}) => verifier.verify(client, { origin: ORIGIN, now: NOW, ...options })

  // ---- Exports and refused vocabulary ----
  caseTest(version, ID, 'exports', 'client-assertion.js exports createClientAssertionVerifier and a frozen CLIENT_ASSERTION_REFUSAL with the required reasons', async () => {
    const mod = await load()
    assert.equal(typeof mod.createClientAssertionVerifier, 'function')
    assert.equal(Object.isFrozen(mod.CLIENT_ASSERTION_REFUSAL), true)
    assert.deepEqual({ ...mod.CLIENT_ASSERTION_REFUSAL }, REFUSAL)
  })
  caseTest(version, ID, 'exports', 'oauth-web index exports createClientAssertionVerifier alongside the CIMD and JWKS fetchers and the grants', async () => {
    const mod = await load()
    for (const name of ['createClientAssertionVerifier', 'createJwksFetcher', 'createCimdFetcher', 'createAuthorizationCodeGrant', 'createRefreshTokenGrant']) {
      assert.equal(typeof mod.index[name], 'function', 'index export ' + name)
    }
  })

  // ---- Method, assertion type and assertion presence ----
  for (const [label, method] of [['none', CLIENT_AUTH.none], ['basic', CLIENT_AUTH.basic], ['post', CLIENT_AUTH.post], ['unknown', 'private_key_jwt_v2'], ['absent', undefined]]) {
    row('method (' + label + ')', 'method ' + String(method) + ' is refused method-not-private-key-jwt', async (mod) => {
      const { verifier } = makeWorld(mod)
      const client = clientOf({ method, assertion: makeJwt().token })
      if (method === undefined) delete client.method
      expectRefusal(await verify(verifier, client), REFUSAL.methodNotPrivateKeyJwt)
    })
  }
  for (const [label, assertionType] of [['missing', undefined], ['null', null], ['empty', ''], ['jwt-bearer only', 'jwt-bearer'], ['different urn', 'urn:ietf:params:oauth:client-assertion-type:jwt-bearer-2'], ['wrong case', 'urn:ietf:params:oauth:client-assertion-type:JWT-Bearer']]) {
    row('assertion_type (' + label + ')', 'client_assertion_type ' + label + ' is refused assertion-type-invalid', async (mod) => {
      const { verifier } = makeWorld(mod)
      expectRefusal(await verify(verifier, clientOf({ assertionType })), REFUSAL.assertionTypeInvalid)
    })
  }
  for (const [label, assertion] of [['missing', undefined], ['empty', ''], ['null', null]]) {
    row('assertion (' + label + ')', 'client_assertion ' + label + ' with the right type is refused assertion-missing', async (mod) => {
      const { verifier } = makeWorld(mod)
      expectRefusal(await verify(verifier, clientOf({ assertion })), REFUSAL.assertionMissing)
    })
  }

  // ---- Malformed compact JWS ----
  const validHeader = b64url(JSON.stringify({ alg: 'RS256', typ: 'JWT' }))
  const validPayload = b64url(JSON.stringify(basePayload()))
  const validSig = b64url('signature')
  for (const [label, token] of [
    ['no dots', 'not-a-jwt'],
    ['two parts', validHeader + '.' + validPayload],
    ['four parts', validHeader + '.' + validPayload + '.' + validSig + '.extra'],
    ['empty header', '.' + validPayload + '.' + validSig],
    ['empty payload', validHeader + '..' + validSig],
    ['non-base64url chars', '@@@.@@@.@@@'],
    ['header not JSON', b64url('not json') + '.' + validPayload + '.' + validSig],
    ['payload not JSON', validHeader + '.' + b64url('not json') + '.' + validSig],
    ['header JSON array', b64url('[1]') + '.' + validPayload + '.' + validSig],
  ]) {
    row('malformed (' + label + ')', 'assertion with ' + label + ' is refused malformed-assertion', async (mod) => {
      const { verifier } = makeWorld(mod)
      expectRefusal(await verify(verifier, clientOf({ assertion: token })), REFUSAL.malformed)
    })
  }
  row('malformed (header crit)', 'a JWS header carrying crit is refused malformed-assertion', async (mod) => {
    const { verifier } = makeWorld(mod)
    const token = makeJwt({ header: { crit: ['exp'] } }).token
    expectRefusal(await verify(verifier, clientOf({ assertion: token })), REFUSAL.malformed)
  })

  // ---- Algorithm allow-list ----
  for (const [label, header] of [
    ['alg none', { alg: 'none', typ: 'JWT' }],
    ['missing alg', { typ: 'JWT' }],
    ['HS256', { alg: 'HS256', typ: 'JWT' }],
    ['HS384', { alg: 'HS384', typ: 'JWT' }],
    ['HS512', { alg: 'HS512', typ: 'JWT' }],
    ['RS1', { alg: 'RS1', typ: 'JWT' }],
    ['RSA1_5', { alg: 'RSA1_5', typ: 'JWT' }],
    ['ES256K', { alg: 'ES256K', typ: 'JWT' }],
    ['unknown alg', { alg: 'XYZ123', typ: 'JWT' }],
  ]) {
    row('algorithm (' + label + ')', label + ' is refused algorithm-unsupported', async (mod) => {
      const { verifier, cimdCalls, jwksCalls } = makeWorld(mod)
      const token = rawToken(header, basePayload(), validSig)
      expectRefusal(await verify(verifier, clientOf({ assertion: token })), REFUSAL.algorithmUnsupported)
      assert.equal(cimdCalls.length + jwksCalls.length, 0, 'metadata was fetched before the algorithm was refused')
    })
  }
  row('algorithm (HS256 signed with key material)', 'an HMAC token signed with the public key material is still refused algorithm-unsupported', async (mod) => {
    const { verifier } = makeWorld(mod)
    const head = b64url(JSON.stringify({ alg: 'HS256', typ: 'JWT' }))
    const body = b64url(JSON.stringify(basePayload()))
    const sig = createHmac('sha256', Buffer.from(JSON.stringify(jwkOf(RSA)))).update(head + '.' + body).digest('base64url')
    expectRefusal(await verify(verifier, clientOf({ assertion: head + '.' + body + '.' + sig })), REFUSAL.algorithmUnsupported)
  })
  for (const [alg, pair] of [
    ['RS256', RSA], ['RS384', RSA], ['RS512', RSA],
    ['PS256', RSA], ['PS384', RSA], ['PS512', RSA],
    ['ES256', P256], ['ES384', P384], ['ES512', P521],
    ['EdDSA', ED25519],
  ]) {
    row('algorithm allowed (' + alg + ')', 'a valid ' + alg + ' assertion verifies and returns the client id', async (mod) => {
      const { verifier } = makeWorld(mod, { jwks: { ok: true, doc: { keys: [jwkOf(pair)] } } })
      const token = makeJwt({ alg, privateKey: pair.privateKey }).token
      expectOk(await verify(verifier, clientOf({ assertion: token })))
    })
  }

  // ---- iss / sub / client_id ----
  for (const [label, payload] of [
    ['iss missing', payloadWithout('iss')],
    ['sub missing', payloadWithout('sub')],
    ['iss not a string', basePayload({ iss: 123 })],
    ['sub null', basePayload({ sub: null })],
    ['iss differs from sub', basePayload({ sub: OTHER_CLIENT_ID })],
    ['iss empty', basePayload({ iss: '', sub: '' })],
  ]) {
    row('claims (' + label + ')', label + ' is refused client-id-mismatch', async (mod) => {
      const { verifier } = makeWorld(mod)
      expectRefusal(await verify(verifier, clientOf({ assertion: makeJwt({ payload }).token })), REFUSAL.clientIdMismatch)
    })
  }
  row('claims (form client_id differs)', 'form client_id differing from iss/sub is refused client-id-mismatch', async (mod) => {
    const { verifier } = makeWorld(mod)
    expectRefusal(await verify(verifier, clientOf({ clientId: OTHER_CLIENT_ID })), REFUSAL.clientIdMismatch)
  })
  row('claims (form client_id matches)', 'form client_id equal to iss/sub verifies', async (mod) => {
    const { verifier, cimdCalls } = makeWorld(mod)
    expectOk(await verify(verifier, clientOf({ clientId: CLIENT_ID })))
    assert.deepEqual(cimdCalls.map((c) => c.clientId), [CLIENT_ID])
  })
  row('claims (form client_id omitted)', 'form client_id omitted uses iss/sub as the client id and verifies', async (mod) => {
    const { verifier, cimdCalls } = makeWorld(mod)
    expectOk(await verify(verifier, clientOf({ clientId: undefined })))
    assert.deepEqual(cimdCalls.map((c) => c.clientId), [CLIENT_ID])
  })
  for (const clientId of ['agent-a', 'http://agent.example/cimd.json', 'https://agent.example', 'https://agent.example/cimd.json#frag', 'https://user@agent.example/cimd.json', 'https://agent.example/a/../cimd.json', 'not a url']) {
    row('claims (invalid client id URL ' + clientId + ')', 'iss/sub ' + JSON.stringify(clientId) + ' is not a valid CIMD client id URL and not listed -> refused without a fetch', async (mod) => {
      const { verifier, cimdCalls, jwksCalls } = makeWorld(mod, { cimd: { ok: true, doc: cimdDoc({ client_id: clientId }) } })
      const payload = basePayload({ iss: clientId, sub: clientId })
      expectUnusableId(await verify(verifier, clientOf({ assertion: makeJwt({ payload }).token })), clientId)
      assert.deepEqual([cimdCalls.length, jwksCalls.length], [0, 0], 'a refused client id was fetched')
    })
  }

  // ---- The fixed official client list ----
  // Every world below would verify the assertion if the id were accepted: the document names the id
  // and a listed jwks_uri, and the key matches. Only the list can refuse a canonical unlisted id.
  const CONNECTION_ID = (id) => 'https://chatgpt.com/oauth/' + id + '/client.json'
  const signedAs = (clientId) => makeJwt({ payload: basePayload({ iss: clientId, sub: clientId }) }).token
  for (const [label, clientId] of [
    ['stable', 'https://chatgpt.com/oauth/client.json'],
    ['per-connection', CONNECTION_ID('abc123')],
    ['per-connection, every allowed character class', CONNECTION_ID('Az09_-')],
    ['per-connection, one character', CONNECTION_ID('-')],
  ]) {
    row('client list (listed: ' + label + ')', clientId + ' is listed and verifies after one CIMD and one JWKS fetch', async (mod) => {
      const { verifier, cimdCalls, jwksCalls } = makeWorld(mod)
      expectOk(await verify(verifier, clientOf({ assertion: signedAs(clientId), clientId })), clientId)
      assert.deepEqual(cimdCalls.map((c) => c.clientId), [clientId])
      assert.deepEqual(jwksCalls.map((c) => c.uri), [JWKS_URI])
    })
  }
  for (const [label, clientId] of [
    ['other host', UNLISTED_CLIENT_ID],
    ['other host, official path', 'https://agent.example/oauth/client.json'],
    ['look-alike host suffix', 'https://chatgpt.com.evil.example/oauth/client.json'],
    ['look-alike host prefix', 'https://evilchatgpt.com/oauth/client.json'],
    ['host with another character for the dot', 'https://chatgptxcom/oauth/client.json'],
    ['subdomain', 'https://auth.chatgpt.com/oauth/client.json'],
    ['other port', 'https://chatgpt.com:8443/oauth/client.json'],
    ['other path', 'https://chatgpt.com/client.json'],
    ['path prefix', 'https://chatgpt.com/x/oauth/client.json'],
    ['extra path segment', 'https://chatgpt.com/oauth/a/b/client.json'],
    ['empty segment', 'https://chatgpt.com/oauth//client.json'],
    ['percent-encoded slash in id', CONNECTION_ID('a%2Fb')],
    ['percent-encoded letter in id', CONNECTION_ID('%61bc')],
    ['dot in id', CONNECTION_ID('a.b')],
    ['tilde in id', CONNECTION_ID('a~b')],
    ['query string', 'https://chatgpt.com/oauth/client.json?x=1'],
    ['empty query string', 'https://chatgpt.com/oauth/client.json?'],
    ['query string on a per-connection id', CONNECTION_ID('abc') + '?x=1'],
    ['uppercase path', 'https://chatgpt.com/OAuth/client.json'],
    ['uppercase file name', 'https://chatgpt.com/oauth/Client.json'],
    ['trailing slash', 'https://chatgpt.com/oauth/client.json/'],
    ['longer file name', 'https://chatgpt.com/oauth/client.jsonx'],
    ['file name with another character for the dot', 'https://chatgpt.com/oauth/clientxjson'],
  ]) {
    row('client list (unlisted: ' + label + ')', clientId + ' is refused client-not-listed with zero CIMD and JWKS fetches', async (mod) => {
      const { verifier, cimdCalls, jwksCalls } = makeWorld(mod)
      expectRefusal(await verify(verifier, clientOf({ assertion: signedAs(clientId), clientId })), REFUSAL.clientNotListed)
      assert.deepEqual([cimdCalls.length, jwksCalls.length], [0, 0], 'an unlisted client id was fetched')
    })
  }
  // Not canonical client id URLs either: both reasons are right, a fetch is not.
  for (const [label, clientId] of [
    ['http', 'http://chatgpt.com/oauth/client.json'],
    ['dot segments', 'https://chatgpt.com/oauth/../oauth/client.json'],
    ['dot-dot as id', CONNECTION_ID('..')],
    ['percent-encoded dot-dot as id', CONNECTION_ID('%2e%2e')],
    ['default port spelled out', 'https://chatgpt.com:443/oauth/client.json'],
    ['uppercase host', 'https://CHATGPT.com/oauth/client.json'],
    ['userinfo', 'https://chatgpt.com@evil.example/oauth/client.json'],
    ['fragment', 'https://chatgpt.com/oauth/client.json#x'],
    ['trailing newline', 'https://chatgpt.com/oauth/client.json\n'],
  ]) {
    row('client list (not canonical: ' + label + ')', JSON.stringify(clientId) + ' is refused with zero CIMD and JWKS fetches', async (mod) => {
      const { verifier, cimdCalls, jwksCalls } = makeWorld(mod)
      expectUnusableId(await verify(verifier, clientOf({ assertion: signedAs(clientId) })), clientId)
      assert.deepEqual([cimdCalls.length, jwksCalls.length], [0, 0], 'an unusable client id was fetched')
    })
  }

  // ---- A listed client's key set stays on the official origin ----
  for (const [label, jwksUri] of [
    ['other host', 'https://agent.example/jwks.json'],
    ['look-alike host', 'https://chatgpt.com.evil.example/oauth/jwks.json'],
    ['subdomain', 'https://auth.chatgpt.com/oauth/jwks.json'],
    ['other port', 'https://chatgpt.com:8443/oauth/jwks.json'],
  ]) {
    row('jwks origin (' + label + ')', 'a listed client whose jwks_uri is ' + jwksUri + ' is refused jwks-not-listed and the JWKS is never fetched', async (mod) => {
      const { verifier, cimdCalls, jwksCalls } = makeWorld(mod, { cimd: (id) => ({ ok: true, doc: cimdDoc({ client_id: id, jwks_uri: jwksUri }) }) })
      expectRefusal(await verify(verifier, clientOf()), REFUSAL.jwksNotListed)
      assert.deepEqual([cimdCalls.length, jwksCalls.length], [1, 0])
    })
  }
  row('jwks origin (official, any path)', 'any jwks_uri on https://chatgpt.com is accepted', async (mod) => {
    const jwksUri = 'https://chatgpt.com/keys/set.json?v=2'
    const { verifier, jwksCalls } = makeWorld(mod, { cimd: (id) => ({ ok: true, doc: cimdDoc({ client_id: id, jwks_uri: jwksUri }) }) })
    expectOk(await verify(verifier, clientOf()))
    assert.deepEqual(jwksCalls.map((c) => c.uri), [jwksUri])
  })

  // ---- aud ----
  for (const [label, aud] of [
    ['missing', undefined],
    ['different string', 'https://dsh.example/other/token'],
    ['wrong origin token endpoint', oauthUrls(OTHER_ORIGIN).tokenEndpoint],
    ['token endpoint with trailing slash', AUDIENCE + '/'],
    ['empty array', []],
    ['array with only another audience', ['https://other.example/token']],
    ['array with non-string member after audience', [AUDIENCE, 123]],
    ['array with null member', [AUDIENCE, null]],
    ['nested array', [[AUDIENCE]]],
    ['number', 42],
    ['object', { aud: AUDIENCE }],
    ['boolean', true],
  ]) {
    row('aud (' + label + ')', 'aud ' + label + ' is refused audience-invalid', async (mod) => {
      const { verifier } = makeWorld(mod)
      const payload = basePayload()
      if (aud === undefined) delete payload.aud
      else payload.aud = aud
      expectRefusal(await verify(verifier, clientOf({ assertion: makeJwt({ payload }).token })), REFUSAL.audienceInvalid)
    })
  }
  row('aud (array with audience)', 'aud as an array containing the token endpoint verifies', async (mod) => {
    const { verifier } = makeWorld(mod)
    const payload = basePayload({ aud: ['https://other.example/token', AUDIENCE] })
    expectOk(await verify(verifier, clientOf({ assertion: makeJwt({ payload }).token })))
  })
  row('aud (single string array)', 'aud as a one-element array containing the token endpoint verifies', async (mod) => {
    const { verifier } = makeWorld(mod)
    expectOk(await verify(verifier, clientOf({ assertion: makeJwt({ payload: basePayload({ aud: [AUDIENCE] }) }).token })))
  })
  row('aud (origin injected)', 'the expected audience follows the origin passed to verify', async (mod) => {
    const { verifier } = makeWorld(mod)
    const token = makeJwt().token
    expectOk(await verify(verifier, clientOf({ assertion: token })))
    expectRefusal(await verify(verifier, clientOf({ assertion: token }), { origin: OTHER_ORIGIN }), REFUSAL.audienceInvalid)
  })

  // ---- exp ----
  const expSec = Math.floor(NOW / 1000) + 60
  for (const [label, exp] of [['missing', undefined], ['string', String(expSec)], ['null', null], ['boolean', true], ['zero', 0], ['negative', -1], ['past', Math.floor(NOW / 1000) - 1]]) {
    row('exp (' + label + ')', 'exp ' + label + ' is refused expired', async (mod) => {
      const { verifier } = makeWorld(mod)
      const payload = basePayload()
      if (exp === undefined) delete payload.exp
      else payload.exp = exp
      expectRefusal(await verify(verifier, clientOf({ assertion: makeJwt({ payload }).token })), REFUSAL.expired)
    })
  }
  row('exp (boundary now < exp*1000)', 'verify at exp*1000 - 1 ms is still valid', async (mod) => {
    const { verifier } = makeWorld(mod)
    const exp = Math.floor(NOW / 1000) + 1
    const payload = basePayload({ exp })
    expectOk(await verify(verifier, clientOf({ assertion: makeJwt({ payload }).token }), { now: NOW + 999 }))
  })
  for (const [label, offset] of [['exactly exp*1000', 0], ['past exp*1000', 1]]) {
    row('exp (' + label + ')', 'verify at exp*1000' + (offset ? ' + 1 ms' : '') + ' is refused expired', async (mod) => {
      const { verifier } = makeWorld(mod)
      const exp = Math.floor(NOW / 1000) + 1
      const payload = basePayload({ exp })
      expectRefusal(await verify(verifier, clientOf({ assertion: makeJwt({ payload }).token }), { now: exp * 1000 + offset }), REFUSAL.expired)
    })
  }
  row('exp (fractional)', 'a finite fractional exp (exp*1000 still in the future) verifies', async (mod) => {
    const { verifier } = makeWorld(mod)
    const payload = basePayload({ exp: NOW / 1000 + 0.5 })
    expectOk(await verify(verifier, clientOf({ assertion: makeJwt({ payload }).token }), { now: NOW }))
  })
  row('exp (1e999 not finite)', 'a non-finite exp is refused expired', async (mod) => {
    const { verifier } = makeWorld(mod)
    const payload = basePayload()
    delete payload.exp
    const raw = JSON.stringify(payload).slice(0, -1) + ',"exp":1e999}'
    expectRefusal(await verify(verifier, clientOf({ assertion: makeJwt({ payloadRaw: raw }).token })), REFUSAL.expired)
  })
  row('exp (overflow exp*1000)', 'a finite exp whose exp*1000 overflows to non-finite is refused expired', async (mod) => {
    const { verifier } = makeWorld(mod)
    const payload = basePayload({ exp: 1e306 })
    expectRefusal(await verify(verifier, clientOf({ assertion: makeJwt({ payload }).token })), REFUSAL.expired)
  })

  // ---- jti and iat ----
  for (const [label, jti] of [['missing', undefined], ['empty', ''], ['number', 123], ['null', null], ['array', ['x']]]) {
    row('jti (' + label + ')', 'jti ' + label + ' is refused jti-invalid', async (mod) => {
      const { verifier } = makeWorld(mod)
      const payload = basePayload()
      if (jti === undefined) delete payload.jti
      else payload.jti = jti
      expectRefusal(await verify(verifier, clientOf({ assertion: makeJwt({ payload }).token })), REFUSAL.jtiInvalid)
    })
  }
  for (const [label, iat] of [['past number', Math.floor(NOW / 1000) - 100], ['future number', Math.floor(NOW / 1000) + 100000], ['fractional number', NOW / 1000 + 0.25]]) {
    row('iat (' + label + ')', 'iat as a finite number (' + label + ') verifies', async (mod) => {
      const { verifier } = makeWorld(mod)
      expectOk(await verify(verifier, clientOf({ assertion: makeJwt({ payload: basePayload({ iat }) }).token })))
    })
  }
  row('iat (absent)', 'an absent iat verifies', async (mod) => {
    const { verifier } = makeWorld(mod)
    expectOk(await verify(verifier, clientOf({ assertion: makeJwt({ payload: payloadWithout('iat') }).token })))
  })
  for (const [label, iat] of [['string', '123'], ['null', null], ['boolean', true]]) {
    row('iat (' + label + ')', 'a non-numeric iat (' + label + ') is refused malformed-assertion', async (mod) => {
      const { verifier } = makeWorld(mod)
      expectRefusal(await verify(verifier, clientOf({ assertion: makeJwt({ payload: basePayload({ iat }) }).token })), REFUSAL.malformed)
    })
  }
  row('iat (non-finite 1e999)', 'a non-finite iat is refused malformed-assertion', async (mod) => {
    const { verifier } = makeWorld(mod)
    const payload = basePayload()
    delete payload.iat
    const raw = JSON.stringify(payload).slice(0, -1) + ',"iat":1e999}'
    expectRefusal(await verify(verifier, clientOf({ assertion: makeJwt({ payloadRaw: raw }).token })), REFUSAL.malformed)
  })

  // ---- CIMD document / metadata requirements ----
  row('metadata (fetch failed)', 'a failed CIMD fetch is refused client-metadata-invalid', async (mod) => {
    const { verifier } = makeWorld(mod, { cimd: { ok: false, reason: 'status' } })
    expectRefusal(await verify(verifier, clientOf()), REFUSAL.clientMetadataInvalid)
  })
  for (const [label, doc] of [
    ['null', null], ['array', []], ['string', 'doc'],
    ['method absent', docWithout('token_endpoint_auth_method')],
    ['method none', cimdDoc({ token_endpoint_auth_method: CLIENT_AUTH.none })],
    ['method basic', cimdDoc({ token_endpoint_auth_method: CLIENT_AUTH.basic })],
    ['method post', cimdDoc({ token_endpoint_auth_method: CLIENT_AUTH.post })],
    ['method wrong case', cimdDoc({ token_endpoint_auth_method: 'PRIVATE_KEY_JWT' })],
    ['method private_key_jwt with plural none', cimdDoc({ [AUTH_METHODS_FIELD]: [CLIENT_AUTH.none] })],
    ['jwks_uri missing', docWithout('jwks_uri')],
    ['jwks_uri http', cimdDoc({ jwks_uri: 'http://chatgpt.com/jwks.json' })],
    ['jwks_uri relative', cimdDoc({ jwks_uri: '/jwks.json' })],
    ['jwks_uri fragment', cimdDoc({ jwks_uri: 'https://chatgpt.com/jwks.json#frag' })],
    ['jwks_uri userinfo', cimdDoc({ jwks_uri: 'https://user@chatgpt.com/jwks.json' })],
    ['jwks_uri non-string', cimdDoc({ jwks_uri: 42 })],
  ]) {
    row('metadata (' + label + ')', 'CIMD document ' + label + ' is refused client-metadata-invalid', async (mod) => {
      const { verifier, cimdCalls } = makeWorld(mod, { cimd: { ok: true, doc } })
      const expected = label.startsWith('method ') ? REFUSAL.methodNotPrivateKeyJwt : REFUSAL.clientMetadataInvalid
      expectRefusal(await verify(verifier, clientOf()), expected)
      assert.equal(cimdCalls.length, 1)
    })
  }
  row('metadata (called with claim client id)', 'the CIMD document is fetched with the asserted client id and the JWKS with its jwks_uri', async (mod) => {
    const { verifier, cimdCalls, jwksCalls } = makeWorld(mod)
    expectOk(await verify(verifier, clientOf()))
    assert.deepEqual(cimdCalls.map((c) => c.clientId), [CLIENT_ID])
    assert.deepEqual(jwksCalls.map((c) => c.uri), [JWKS_URI])
  })
  row('metadata (other client id)', 'a valid assertion for another client id fetches that client id document', async (mod) => {
    const { verifier, cimdCalls } = makeWorld(mod, {
      cimd: (id) => ({ ok: true, doc: cimdDoc({ client_id: id }) }),
    })
    const payload = basePayload({ iss: OTHER_CLIENT_ID, sub: OTHER_CLIENT_ID, aud: AUDIENCE })
    expectOk(await verify(verifier, clientOf({ assertion: makeJwt({ payload }).token })), OTHER_CLIENT_ID)
    assert.deepEqual(cimdCalls.map((c) => c.clientId), [OTHER_CLIENT_ID])
  })
  for (const [label, doc] of [
    ['ChatGPT-shaped (singular private_key_jwt, plural none + private_key_jwt)', chatgptDoc()],
    ['plural private_key_jwt with singular none', cimdDoc({ token_endpoint_auth_method: CLIENT_AUTH.none, [AUTH_METHODS_FIELD]: [CLIENT_AUTH.privateKeyJwt] })],
    ['plural private_key_jwt with singular absent', { ...docWithout('token_endpoint_auth_method'), [AUTH_METHODS_FIELD]: [CLIENT_AUTH.privateKeyJwt] }],
  ]) {
    row('metadata (' + label + ')', 'CIMD document ' + label + ' permits private_key_jwt and verifies the assertion', async (mod) => {
      const { verifier, cimdCalls, jwksCalls } = makeWorld(mod, { cimd: { ok: true, doc } })
      expectOk(await verify(verifier, clientOf()))
      assert.equal(cimdCalls.length, 1)
      assert.equal(jwksCalls.length, 1)
    })
  }

  // ---- JWKS failure, key selection and refresh retry ----
  row('jwks (fetch failed)', 'a failed JWKS fetch is refused jwks-unavailable', async (mod) => {
    const { verifier } = makeWorld(mod, { jwks: { ok: false, reason: 'status' } })
    expectRefusal(await verify(verifier, clientOf()), REFUSAL.jwksUnavailable)
  })
  row('jwks (refresh retry succeeds)', 'when no candidate key matches, JWKS is fetched once more with {refresh:true} and the refreshed key verifies', async (mod) => {
    const { verifier, jwksCalls } = makeWorld(mod, {
      jwks: (uri, options) => (options?.refresh
        ? { ok: true, doc: { keys: [jwkOf(RSA, { kid: 'k1' })] } }
        : { ok: true, doc: { keys: [jwkOf(RSA_OTHER, { kid: 'other' })] } }),
    })
    expectOk(await verify(verifier, clientOf({ assertion: makeJwt({ header: { kid: 'k1' } }).token })))
    assert.equal(jwksCalls.length, 2)
    assert.deepEqual(jwksCalls.map((c) => c.uri), [JWKS_URI, JWKS_URI])
    assert.notEqual(jwksCalls[0].options?.refresh, true)
    assert.equal(jwksCalls[1].options?.refresh, true)
  })
  row('jwks (refresh retry still misses)', 'when the refreshed JWKS still has no candidate key, it is refused key-not-found after one retry', async (mod) => {
    const { verifier, jwksCalls } = makeWorld(mod, {
      jwks: { ok: true, doc: { keys: [jwkOf(RSA_OTHER, { kid: 'other' })] } },
    })
    expectRefusal(await verify(verifier, clientOf({ assertion: makeJwt({ header: { kid: 'k1' } }).token })), REFUSAL.keyNotFound)
    assert.equal(jwksCalls.length, 2)
  })
  row('jwks (no retry when signature fails)', 'a matching candidate key whose signature is bad is refused signature-invalid without a refresh retry', async (mod) => {
    const { verifier, jwksCalls } = makeWorld(mod, { jwks: { ok: true, doc: { keys: [jwkOf(RSA)] } } })
    const jwt = makeJwt({ privateKey: RSA_OTHER.privateKey })
    expectRefusal(await verify(verifier, clientOf({ assertion: jwt.token })), REFUSAL.signatureInvalid)
    assert.equal(jwksCalls.length, 1)
  })
  for (const [label, key, tokenAlg, signer] of [
    ['RSA key with ES256', jwkOf(RSA), 'ES256', RSA.privateKey],
    ['EC P-256 key with RS256', jwkOf(P256), 'RS256', P256.privateKey],
    ['EC P-384 key with ES256', jwkOf(P384), 'ES256', P384.privateKey],
    ['EC P-256 key with ES384', jwkOf(P256), 'ES384', P256.privateKey],
    ['EC P-384 key with ES512', jwkOf(P384), 'ES512', P384.privateKey],
    ['OKP Ed25519 key with ES256', jwkOf(ED25519), 'ES256', ED25519.privateKey],
    ['EC P-256 key with EdDSA', jwkOf(P256), 'EdDSA', P256.privateKey],
  ]) {
    row('key selection (kty/curve ' + label + ')', label + ' is ignored -> key-not-found', async (mod) => {
      const { verifier } = makeWorld(mod, { jwks: { ok: true, doc: { keys: [key] } } })
      let token
      try {
        token = makeJwt({ alg: tokenAlg, privateKey: signer }).token
      } catch {
        // Even when the local fixture cannot produce a signature with the mismatched key, a token with
        // that alg and an arbitrary signature must still be refused at key selection.
        token = rawToken({ alg: tokenAlg, typ: 'JWT' }, basePayload(), validSig)
      }
      expectRefusal(await verify(verifier, clientOf({ assertion: token })), REFUSAL.keyNotFound)
    })
  }
  row('key selection (use sig)', 'a key with use=sig is selected', async (mod) => {
    const { verifier } = makeWorld(mod, { jwks: { ok: true, doc: { keys: [jwkOf(RSA, { use: 'sig' })] } } })
    expectOk(await verify(verifier, clientOf()))
  })
  row('key selection (use absent)', 'a key with use absent is selected', async (mod) => {
    const { verifier } = makeWorld(mod, { jwks: { ok: true, doc: { keys: [jwkOf(RSA)] } } })
    expectOk(await verify(verifier, clientOf()))
  })
  row('key selection (use enc ignored)', 'a key with use=enc is ignored -> key-not-found', async (mod) => {
    const { verifier } = makeWorld(mod, { jwks: { ok: true, doc: { keys: [jwkOf(RSA, { use: 'enc' })] } } })
    expectRefusal(await verify(verifier, clientOf()), REFUSAL.keyNotFound)
  })
  row('key selection (use enc alongside sig)', 'an enc key is skipped and the sig key verifies', async (mod) => {
    const { verifier } = makeWorld(mod, { jwks: { ok: true, doc: { keys: [jwkOf(RSA_OTHER, { use: 'enc' }), jwkOf(RSA, { use: 'sig' })] } } })
    expectOk(await verify(verifier, clientOf()))
  })
  row('key selection (alg absent)', 'a key with alg absent matches any allowed alg', async (mod) => {
    const { verifier } = makeWorld(mod, { jwks: { ok: true, doc: { keys: [jwkOf(RSA)] } } })
    expectOk(await verify(verifier, clientOf({ assertion: makeJwt({ alg: 'PS256' }).token })))
  })
  row('key selection (alg equal)', 'a key whose alg equals the header alg is selected', async (mod) => {
    const { verifier } = makeWorld(mod, { jwks: { ok: true, doc: { keys: [jwkOf(RSA, { alg: 'RS256' })] } } })
    expectOk(await verify(verifier, clientOf()))
  })
  row('key selection (alg differs)', 'a key whose alg differs from the header alg is ignored -> key-not-found', async (mod) => {
    const { verifier } = makeWorld(mod, { jwks: { ok: true, doc: { keys: [jwkOf(RSA, { alg: 'RS384' })] } } })
    expectRefusal(await verify(verifier, clientOf()), REFUSAL.keyNotFound)
  })
  row('key selection (kid selects right key)', 'with two kids the header kid selects the key that verifies', async (mod) => {
    const { verifier } = makeWorld(mod, {
      jwks: { ok: true, doc: { keys: [jwkOf(RSA_OTHER, { kid: 'k1' }), jwkOf(RSA, { kid: 'k2' })] } },
    })
    const token = makeJwt({ header: { kid: 'k2' } }).token
    expectOk(await verify(verifier, clientOf({ assertion: token })))
  })
  row('key selection (kid selects wrong key)', 'a token signed by another key than the one its kid selects is refused signature-invalid', async (mod) => {
    const { verifier } = makeWorld(mod, {
      jwks: { ok: true, doc: { keys: [jwkOf(RSA, { kid: 'k1' }), jwkOf(RSA_OTHER, { kid: 'k2' })] } },
    })
    const token = makeJwt({ header: { kid: 'k1' }, privateKey: RSA_OTHER.privateKey }).token
    expectRefusal(await verify(verifier, clientOf({ assertion: token })), REFUSAL.signatureInvalid)
  })
  row('key selection (kid missing in JWKS)', 'a header kid matching no key is refused key-not-found', async (mod) => {
    const { verifier } = makeWorld(mod, { jwks: { ok: true, doc: { keys: [jwkOf(RSA, { kid: 'k1' })] } } })
    expectRefusal(await verify(verifier, clientOf({ assertion: makeJwt({ header: { kid: 'nope' } }).token })), REFUSAL.keyNotFound)
  })
  row('key selection (JWKS key without kid vs header kid)', 'a JWKS key without kid does not match a header kid', async (mod) => {
    const { verifier } = makeWorld(mod, { jwks: { ok: true, doc: { keys: [jwkOf(RSA)] } } })
    expectRefusal(await verify(verifier, clientOf({ assertion: makeJwt({ header: { kid: 'k1' } }).token })), REFUSAL.keyNotFound)
  })
  row('key selection (header no kid, JWKS key with kid)', 'a JWKS key with kid is considered when the header has no kid', async (mod) => {
    const { verifier } = makeWorld(mod, { jwks: { ok: true, doc: { keys: [jwkOf(RSA, { kid: 'k1' })] } } })
    expectOk(await verify(verifier, clientOf()))
  })
  row('key selection (tries multiple candidates)', 'with no header kid, several compatible keys are tried until one verifies', async (mod) => {
    const { verifier } = makeWorld(mod, { jwks: { ok: true, doc: { keys: [jwkOf(RSA_OTHER), jwkOf(RSA)] } } })
    expectOk(await verify(verifier, clientOf()))
  })
  row('key selection (private material only ignored)', 'a JWKS entry carrying private RSA material (d) is ignored -> key-not-found', async (mod) => {
    const { verifier } = makeWorld(mod, { jwks: { ok: true, doc: { keys: [privateJwkOf(RSA, { kid: 'k1' })] } } })
    expectRefusal(await verify(verifier, clientOf({ assertion: makeJwt({ header: { kid: 'k1' } }).token })), REFUSAL.keyNotFound)
  })
  row('key selection (EC private material ignored)', 'a JWKS entry carrying private EC material (d) is ignored -> key-not-found', async (mod) => {
    const { verifier } = makeWorld(mod, {
      jwks: { ok: true, doc: { keys: [privateJwkOf(P256), jwkOf(P256, { use: 'enc' })] } },
    })
    expectRefusal(await verify(verifier, clientOf({ assertion: makeJwt({ alg: 'ES256', privateKey: P256.privateKey }).token })), REFUSAL.keyNotFound)
  })
  row('key selection (private material skipped)', 'a private JWKS entry is skipped and a public entry still verifies', async (mod) => {
    const { verifier } = makeWorld(mod, { jwks: { ok: true, doc: { keys: [privateJwkOf(RSA, { kid: 'k1' }), jwkOf(RSA, { kid: 'k1' })] } } })
    expectOk(await verify(verifier, clientOf({ assertion: makeJwt({ header: { kid: 'k1' } }).token })))
  })

  // ---- Signature integrity ----
  row('signature (tampered signature)', 'a modified signature is refused signature-invalid', async (mod) => {
    const { verifier } = makeWorld(mod)
    const jwt = makeJwt()
    const sig = Buffer.from(jwt.signature, 'base64url')
    sig[0] ^= 0x01
    const token = jwt.header + '.' + jwt.payload + '.' + sig.toString('base64url')
    expectRefusal(await verify(verifier, clientOf({ assertion: token })), REFUSAL.signatureInvalid)
  })
  row('signature (tampered payload)', 'a payload replaced after signing is refused signature-invalid', async (mod) => {
    const { verifier } = makeWorld(mod)
    const jwt = makeJwt()
    const other = basePayload({ jti: freshJti() })
    const token = jwt.header + '.' + b64url(JSON.stringify(other)) + '.' + jwt.signature
    expectRefusal(await verify(verifier, clientOf({ assertion: token })), REFUSAL.signatureInvalid)
  })
  row('signature (wrong key)', 'a token signed with a different key is refused signature-invalid', async (mod) => {
    const { verifier } = makeWorld(mod, { jwks: { ok: true, doc: { keys: [jwkOf(RSA)] } } })
    const token = makeJwt({ privateKey: RSA_OTHER.privateKey }).token
    expectRefusal(await verify(verifier, clientOf({ assertion: token })), REFUSAL.signatureInvalid)
  })
  row('signature (RS256 header with PSS signature)', 'a PSS signature under an RS256 header is refused signature-invalid', async (mod) => {
    const { verifier } = makeWorld(mod, { jwks: { ok: true, doc: { keys: [jwkOf(RSA)] } } })
    const head = b64url(JSON.stringify({ alg: 'RS256', typ: 'JWT' }))
    const body = b64url(JSON.stringify(basePayload()))
    const sig = cryptoSign('sha256', Buffer.from(head + '.' + body), {
      key: RSA.privateKey, padding: cryptoConstants.RSA_PKCS1_PSS_PADDING, saltLength: cryptoConstants.RSA_PSS_SALTLEN_DIGEST,
    }).toString('base64url')
    expectRefusal(await verify(verifier, clientOf({ assertion: head + '.' + body + '.' + sig })), REFUSAL.signatureInvalid)
  })

  // ---- Replay protection (per client id) ----
  row('replay (identical assertion)', 'the same valid assertion used twice is refused replayed', async (mod) => {
    const { verifier } = makeWorld(mod)
    const client = clientOf()
    expectOk(await verify(verifier, client))
    expectRefusal(await verify(verifier, client), REFUSAL.replayed)
  })
  row('replay (same jti, freshly signed)', 'a fresh token with the same client id and jti is refused replayed', async (mod) => {
    const { verifier } = makeWorld(mod)
    const jti = freshJti()
    expectOk(await verify(verifier, clientOf({ assertion: makeJwt({ payload: basePayload({ jti }) }).token })))
    expectRefusal(await verify(verifier, clientOf({ assertion: makeJwt({ payload: basePayload({ jti, iat: Math.floor(NOW / 1000) + 1 }) }).token })), REFUSAL.replayed)
  })
  row('replay (different jti)', 'a different jti for the same client verifies', async (mod) => {
    const { verifier } = makeWorld(mod)
    expectOk(await verify(verifier, clientOf()))
    expectOk(await verify(verifier, clientOf()))
  })
  row('replay (same jti, other client id)', 'the same jti used by another client id verifies (per-client replay state)', async (mod) => {
    const { verifier } = makeWorld(mod, { cimd: (id) => ({ ok: true, doc: cimdDoc({ client_id: id }) }) })
    const jti = freshJti()
    expectOk(await verify(verifier, clientOf({ assertion: makeJwt({ payload: basePayload({ jti }) }).token })))
    const otherPayload = basePayload({ iss: OTHER_CLIENT_ID, sub: OTHER_CLIENT_ID, jti })
    expectOk(await verify(verifier, clientOf({ assertion: makeJwt({ payload: otherPayload }).token })), OTHER_CLIENT_ID)
  })
  row('replay (failed assertion does not consume jti)', 'an assertion refused for audience-invalid does not reserve its jti for a later valid assertion', async (mod) => {
    const { verifier } = makeWorld(mod)
    const jti = freshJti()
    const bad = makeJwt({ payload: basePayload({ jti, aud: 'https://dsh.example/wrong' }) }).token
    expectRefusal(await verify(verifier, clientOf({ assertion: bad })), REFUSAL.audienceInvalid)
    expectOk(await verify(verifier, clientOf({ assertion: makeJwt({ payload: basePayload({ jti }) }).token })))
    expectRefusal(await verify(verifier, clientOf({ assertion: makeJwt({ payload: basePayload({ jti }) }).token })), REFUSAL.replayed)
  })
  row('replay (bad signature does not consume jti)', 'an assertion refused for signature-invalid does not reserve its jti', async (mod) => {
    const { verifier } = makeWorld(mod)
    const jti = freshJti()
    const bad = makeJwt({ payload: basePayload({ jti }), privateKey: RSA_OTHER.privateKey }).token
    expectRefusal(await verify(verifier, clientOf({ assertion: bad })), REFUSAL.signatureInvalid)
    expectOk(await verify(verifier, clientOf({ assertion: makeJwt({ payload: basePayload({ jti }) }).token })))
  })
  row('replay (expired reuse)', 'a replayed assertion past its exp is refused expired (still-unexpired jti is what returns replayed)', async (mod) => {
    const { verifier } = makeWorld(mod)
    const exp = Math.floor(NOW / 1000) + 60
    const token = makeJwt({ payload: basePayload({ exp }) }).token
    expectOk(await verify(verifier, clientOf({ assertion: token }), { now: NOW }))
    expectRefusal(await verify(verifier, clientOf({ assertion: token }), { now: exp * 1000 }), REFUSAL.expired)
  })
  row('replay (later before exp)', 'a replay before exp is refused replayed regardless of the later now', async (mod) => {
    const { verifier } = makeWorld(mod)
    const token = makeJwt().token
    expectOk(await verify(verifier, clientOf({ assertion: token }), { now: NOW }))
    expectRefusal(await verify(verifier, clientOf({ assertion: token }), { now: NOW + 1 }), REFUSAL.replayed)
  })

  // ---- Logger must never carry secrets ----
  row('logger (no secrets)', 'a diagnostic logger is accepted and never receives the assertion or its signature', async (mod) => {
    const logger = fakeLogger()
    const { verifier } = makeWorld(mod, { logger })
    const jwt = makeJwt()
    expectOk(await verify(verifier, clientOf({ assertion: jwt.token })))
    const bad = makeJwt({ payload: basePayload({ aud: 'https://dsh.example/wrong' }) })
    expectRefusal(await verify(verifier, clientOf({ assertion: bad.token })), REFUSAL.audienceInvalid)
    const replay = clientOf({ assertion: makeJwt().token })
    expectOk(await verify(verifier, replay))
    expectRefusal(await verify(verifier, replay), REFUSAL.replayed)
    for (const line of logger.lines) {
      assert.equal(line.includes(jwt.token), false, 'logger line contains the assertion: ' + line)
      assert.equal(line.includes(jwt.signature), false, 'logger line contains the assertion signature: ' + line)
      assert.equal(line.includes(bad.token), false, 'logger line contains the bad assertion: ' + line)
    }
  })
}

forEachVersion(registerPrivateKeyJwtVerifierCases)
