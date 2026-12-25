/**
 * private_key_jwt: end-to-end token endpoint integration through C-OAUTH's real createTokenEndpoint
 * world (real token store, limiter, endpoint) with the oauth-web grants, CIMD/JWKS fakes and the
 * real client-assertion verifier. No external network is contacted; tokens are signed with local
 * node:crypto keys.
 */
import assert from 'node:assert/strict'
import { createHash, randomBytes } from 'node:crypto'
import { fileURLToPath } from 'node:url'
import { caseTest, forEachVersion } from 'dsh-connector-test-helpers/cases'
import { importBound } from 'dsh-connector-test-helpers/sdk'
import { CLIENT_AUTH, FAILURE_LIMIT, FIXTURE, GRANT, HTTP_WIRE, OAUTH_ERROR, OAUTH_ERROR_STATUS, PATHS, oauthUrls } from './constants.mjs'
import {
  ASSERTION_TYPE, AUTH_METHODS_FIELD, CLIENT_ID, JWKS_URI, OTHER_CLIENT_ID, RSA, RSA_OTHER, UNLISTED_CLIENT_ID, basePayload, chatgptDoc, cimdDoc, fakeCimd,
  fakeJwks, jwkOf, makeJwt, rawToken,
} from '../support/private-key-jwt-fixtures.mjs'
import { oauthWorld } from './subject.mjs'

const WEB_INDEX_FILE = fileURLToPath(new URL('../../src/mcp/oauth-web/index.js', import.meta.url))
const ID = 'PKJWT-ENDPOINT'
const digest = (value) => createHash('sha256').update(value).digest('hex')
const pkce = () => {
  const verifier = randomBytes(32).toString('base64url')
  return { verifier, challenge: createHash('sha256').update(verifier).digest('base64url') }
}
const clean = (form) => Object.fromEntries(Object.entries(form).filter(([, value]) => value !== undefined))

export function registerPrivateKeyJwtEndpointCases(version) {
  let web
  const loadWeb = async () => {
    web ??= await importBound(version, WEB_INDEX_FILE)
    return web
  }
  const row = (part, title, fn) => caseTest(version, ID, part, title, async (t) => {
    const w = await oauthWorld(t, version)
    const mod = await loadWeb()
    await fn(w, mod)
  })

  const assertionFor = (w, payloadOverrides = {}, jwtOptions = {}) => makeJwt({
    ...jwtOptions,
    payload: basePayload({ aud: oauthUrls(w.origin()).tokenEndpoint, ...payloadOverrides }),
  }).token

  const setup = (w, mod, { cimdResult, jwksResult, clientDoc } = {}) => {
    let cimdFailure = cimdResult
    let jwksFailure = jwksResult
    const cimd = fakeCimd((id) => cimdFailure ?? { ok: true, doc: clientDoc === undefined ? cimdDoc({ client_id: id }) : { ...clientDoc, client_id: id } })
    const jwks = fakeJwks(() => jwksFailure ?? { ok: true, doc: { keys: [jwkOf(RSA)] } })
    const assertions = mod.createClientAssertionVerifier({ cimd, jwks, logger: w.logger })
    const deps = { store: w.store, tokens: w.tokens, pairs: w.pairs, assertions }
    const codeGrant = mod.createAuthorizationCodeGrant(deps)
    const refreshGrant = mod.createRefreshTokenGrant(deps)
    w.register(codeGrant)
    w.register(refreshGrant)
    return { cimd, jwks, assertions, codeGrant, refreshGrant, failCimd(value) { cimdFailure = value }, failJwks(value) { jwksFailure = value } }
  }
  const seedCode = (w, clientId = CLIENT_ID, redirectUri = FIXTURE.cimdRedirect, clientAuthMethod = CLIENT_AUTH.none) => {
    const code = 'fbtest-pkjwt-code-' + randomBytes(8).toString('hex')
    const { verifier, challenge } = pkce()
    const entry = w.tokens.add()
    w.store.putCode(digest(code), {
      entryKey: entry.entryKey, clientId, redirectUri, codeChallenge: challenge,
      audience: oauthUrls(w.origin()).resource, issuedAt: w.clock.now(), clientAuthMethod,
    })
    w.pairs.bind(entry.entryKey, FIXTURE.id.agentA, null, w.clock.now(), { clientIdUrl: clientId, redirectUri })
    return { code, verifier, redirectUri, entryKey: entry.entryKey }
  }
  const postToken = (w, form, headers = {}) => w.send({
    method: 'POST', path: PATHS.token, host: w.hostHeader(),
    headers: { [HTTP_WIRE.contentType]: HTTP_WIRE.form, ...headers },
    body: new URLSearchParams(form).toString(),
  })
  const codeRequest = (w, seed, assertion, overrides = {}) => ({
    grant_type: GRANT.authorizationCode, code: seed.code, redirect_uri: seed.redirectUri, code_verifier: seed.verifier,
    resource: oauthUrls(w.origin()).resource, ...(assertion === undefined ? {} : { client_assertion_type: ASSERTION_TYPE, client_assertion: assertion }),
    ...overrides,
  })
  const refreshRequest = (w, rt, assertion, overrides = {}) => ({
    grant_type: GRANT.refreshToken, refresh_token: rt, resource: oauthUrls(w.origin()).resource,
    ...(assertion === undefined ? {} : { client_assertion_type: ASSERTION_TYPE, client_assertion: assertion }),
    ...overrides,
  })
  const noneCodeRequest = (w, seed) => clean({
    grant_type: GRANT.authorizationCode, code: seed.code, redirect_uri: seed.redirectUri, code_verifier: seed.verifier,
    resource: oauthUrls(w.origin()).resource, client_id: CLIENT_ID,
  })
  const noneRefreshRequest = (w, rt) => clean({
    grant_type: GRANT.refreshToken, refresh_token: rt, resource: oauthUrls(w.origin()).resource, client_id: CLIENT_ID,
  })
  const assertOAuthError = (res, error, label = '') => {
    assert.equal(res.status, OAUTH_ERROR_STATUS[error], label + ': expected ' + error + ', got ' + res.status + ' ' + res.text)
    assert.equal(res.body?.error, error, label + ': body ' + res.text)
  }
  const assertTokenResponse = (res) => {
    assert.equal(res.status, 200, 'expected token 200, got ' + res.status + ' ' + res.text)
    assert.equal(typeof res.body?.access_token, 'string')
    assert.equal(res.body.access_token.length > 0, true)
    assert.equal(typeof res.body?.refresh_token, 'string')
    assert.equal(res.body.refresh_token.length > 0, true)
    return res.body
  }

  // ---- Full private_key_jwt code -> refresh through the real endpoint ----
  row('main', 'authorization_code then refresh_token with private_key_jwt on both grants returns tokens with client_id omitted', async (w, mod) => {
    const s = setup(w, mod)
    const seed = seedCode(w, CLIENT_ID, FIXTURE.cimdRedirect, CLIENT_AUTH.privateKeyJwt)
    const firstAssertion = assertionFor(w)
    const firstRes = await postToken(w, clean(codeRequest(w, seed, firstAssertion)))
    const first = assertTokenResponse(firstRes)
    assert.equal(w.store.getRefresh(digest(first.refresh_token)).clientId, CLIENT_ID)
    assert.equal(w.store.getRefresh(digest(first.refresh_token)).authMethod, CLIENT_AUTH.privateKeyJwt)
    assert.ok(s.cimd.calls.some((c) => c.clientId === CLIENT_ID), 'the CIMD document was not fetched')
    assert.ok(s.jwks.calls.some((c) => c.uri === JWKS_URI), 'the JWKS was not fetched')

    const secondRes = await postToken(w, clean(refreshRequest(w, first.refresh_token, assertionFor(w))))
    const second = assertTokenResponse(secondRes)
    assert.notEqual(second.refresh_token, first.refresh_token)
    assert.equal(w.store.getRefresh(digest(second.refresh_token)).clientId, CLIENT_ID)
    assert.equal(w.store.getRefresh(digest(second.refresh_token)).authMethod, CLIENT_AUTH.privateKeyJwt, 'rotation must preserve authMethod')
    assert.notEqual(second.access_token, first.access_token)
  })
  row('client_id matching', 'authorization_code with private_key_jwt and a matching client_id form field succeeds', async (w, mod) => {
    setup(w, mod)
    const seed = seedCode(w, CLIENT_ID, FIXTURE.cimdRedirect, CLIENT_AUTH.privateKeyJwt)
    assertTokenResponse(await postToken(w, clean(codeRequest(w, seed, assertionFor(w), { client_id: CLIENT_ID }))))
  })
  row('client_id mismatch', 'a form client_id differing from the assertion iss/sub is 401 invalid_client and leaves the code unconsumed', async (w, mod) => {
    setup(w, mod)
    const seed = seedCode(w, CLIENT_ID, FIXTURE.cimdRedirect, CLIENT_AUTH.privateKeyJwt)
    assertOAuthError(await postToken(w, clean(codeRequest(w, seed, assertionFor(w), { client_id: OTHER_CLIENT_ID }))), OAUTH_ERROR.invalidClient)
    assertTokenResponse(await postToken(w, clean(codeRequest(w, seed, assertionFor(w)))))
  })

  // ---- Downgrade protection at the token endpoint ----
  row('downgrade (code none)', 'a code issued to a private_key_jwt client cannot be redeemed with method none; 401 invalid_client and the code stays unconsumed', async (w, mod) => {
    setup(w, mod)
    const seed = seedCode(w, CLIENT_ID, FIXTURE.cimdRedirect, CLIENT_AUTH.privateKeyJwt)
    assertOAuthError(await postToken(w, noneCodeRequest(w, seed)), OAUTH_ERROR.invalidClient, 'none downgrade')
    assertTokenResponse(await postToken(w, clean(codeRequest(w, seed, assertionFor(w)))))
  })
  row('downgrade (refresh none)', 'a refresh token of a private_key_jwt client cannot be used with method none; 401 invalid_client and the token stays unspent', async (w, mod) => {
    setup(w, mod)
    const seed = seedCode(w, CLIENT_ID, FIXTURE.cimdRedirect, CLIENT_AUTH.privateKeyJwt)
    const first = assertTokenResponse(await postToken(w, clean(codeRequest(w, seed, assertionFor(w)))))
    assertOAuthError(await postToken(w, noneRefreshRequest(w, first.refresh_token)), OAUTH_ERROR.invalidClient, 'none downgrade')
    const rotated = assertTokenResponse(await postToken(w, clean(refreshRequest(w, first.refresh_token, assertionFor(w)))))
    assert.notEqual(rotated.refresh_token, first.refresh_token)
    assert.equal(w.store.getRefresh(digest(rotated.refresh_token)).authMethod, CLIENT_AUTH.privateKeyJwt)
  })

  // ---- Multi-valued token_endpoint_auth_methods_supported (ChatGPT CIMD) ----
  row('chatgpt doc (PKCE none code)', 'a ChatGPT-shaped document redeems a none-issued code with PKCE-only none and rotates the refresh token through none', async (w, mod) => {
    setup(w, mod, { clientDoc: chatgptDoc() })
    const seed = seedCode(w)
    const first = assertTokenResponse(await postToken(w, noneCodeRequest(w, seed)))
    assert.equal(Object.hasOwn(w.store.getRefresh(digest(first.refresh_token)), 'authMethod'), false, 'a none redemption must not record authMethod')
    const second = assertTokenResponse(await postToken(w, noneRefreshRequest(w, first.refresh_token)))
    assert.notEqual(second.refresh_token, first.refresh_token)
  })
  row('chatgpt doc (assertion code)', 'a ChatGPT-shaped document accepts a valid assertion on the code grant; the refresh record then refuses none and accepts a fresh assertion', async (w, mod) => {
    setup(w, mod, { clientDoc: chatgptDoc() })
    const seed = seedCode(w)
    const first = assertTokenResponse(await postToken(w, clean(codeRequest(w, seed, assertionFor(w)))))
    assert.equal(w.store.getRefresh(digest(first.refresh_token)).authMethod, CLIENT_AUTH.privateKeyJwt)
    assertOAuthError(await postToken(w, noneRefreshRequest(w, first.refresh_token)), OAUTH_ERROR.invalidClient, 'none on assertion-issued record')
    assert.equal(w.store.getRefresh(digest(first.refresh_token)).spentAt, undefined, 'the refused downgrade spent the refresh token')
    const rotated = assertTokenResponse(await postToken(w, clean(refreshRequest(w, first.refresh_token, assertionFor(w)))))
    assert.notEqual(rotated.refresh_token, first.refresh_token)
    assert.equal(w.store.getRefresh(digest(rotated.refresh_token)).authMethod, CLIENT_AUTH.privateKeyJwt)
  })
  row('chatgpt doc (bad-signature assertion)', 'a bad-signature assertion on a ChatGPT-shaped code is 401 invalid_client and leaves the code unconsumed', async (w, mod) => {
    setup(w, mod, { clientDoc: chatgptDoc() })
    const seed = seedCode(w)
    const bad = assertionFor(w, {}, { privateKey: RSA_OTHER.privateKey })
    assertOAuthError(await postToken(w, clean(codeRequest(w, seed, bad))), OAUTH_ERROR.invalidClient, 'bad signature')
    assertTokenResponse(await postToken(w, noneCodeRequest(w, seed)))
  })
  row('plural-only private_key_jwt (none refused)', 'a document permitting only private_key_jwt via the plural field refuses a PKCE-only none request with 401 invalid_client and leaves the code unconsumed', async (w, mod) => {
    setup(w, mod, { clientDoc: cimdDoc({ [AUTH_METHODS_FIELD]: [CLIENT_AUTH.privateKeyJwt] }) })
    const seed = seedCode(w, CLIENT_ID, FIXTURE.cimdRedirect, CLIENT_AUTH.privateKeyJwt)
    assertOAuthError(await postToken(w, noneCodeRequest(w, seed)), OAUTH_ERROR.invalidClient, 'plural-only none downgrade')
    assertTokenResponse(await postToken(w, clean(codeRequest(w, seed, assertionFor(w)))))
  })

  // ---- Replay refused across endpoint requests, code left unconsumed ----
  row('replay (code)', 'reusing an assertion on a second code is 401 invalid_client; the second code stays redeemable with a fresh assertion', async (w, mod) => {
    setup(w, mod)
    const seed1 = seedCode(w, CLIENT_ID, FIXTURE.cimdRedirect, CLIENT_AUTH.privateKeyJwt)
    const reused = assertionFor(w)
    assertTokenResponse(await postToken(w, clean(codeRequest(w, seed1, reused))))
    const seed2 = seedCode(w, CLIENT_ID, FIXTURE.cimdRedirect, CLIENT_AUTH.privateKeyJwt)
    assertOAuthError(await postToken(w, clean(codeRequest(w, seed2, reused))), OAUTH_ERROR.invalidClient)
    assertTokenResponse(await postToken(w, clean(codeRequest(w, seed2, assertionFor(w)))))
  })
  row('replay (refresh)', 'reusing an assertion on the refresh grant is 401 invalid_client; the refresh token stays unspent and a fresh assertion rotates it', async (w, mod) => {
    setup(w, mod)
    const seed = seedCode(w, CLIENT_ID, FIXTURE.cimdRedirect, CLIENT_AUTH.privateKeyJwt)
    const first = assertTokenResponse(await postToken(w, clean(codeRequest(w, seed, assertionFor(w)))))
    const reused = assertionFor(w)
    const second = assertTokenResponse(await postToken(w, clean(refreshRequest(w, first.refresh_token, reused))))
    assertOAuthError(await postToken(w, clean(refreshRequest(w, second.refresh_token, reused))), OAUTH_ERROR.invalidClient)
    const third = assertTokenResponse(await postToken(w, clean(refreshRequest(w, second.refresh_token, assertionFor(w)))))
    assert.notEqual(third.refresh_token, second.refresh_token)
  })

  // ---- invalid_request (400, uncounted) ----
  row('invalid_request (assertion fields)', 'wrong assertion_type, missing assertion and missing type are 400 invalid_request; the code stays unconsumed', async (w, mod) => {
    setup(w, mod)
    const seed = seedCode(w, CLIENT_ID, FIXTURE.cimdRedirect, CLIENT_AUTH.privateKeyJwt)
    const good = assertionFor(w)
    // Wrong assertion_type with a valid assertion JWT.
    const wrongType = clean({ ...codeRequest(w, seed, good), client_assertion_type: 'jwt-bearer' })
    assertOAuthError(await postToken(w, wrongType), OAUTH_ERROR.invalidRequest, 'wrong assertion_type')
    // Missing client_assertion with a valid type.
    const noAssertion = clean(codeRequest(w, seed, good))
    delete noAssertion.client_assertion
    assertOAuthError(await postToken(w, noAssertion), OAUTH_ERROR.invalidRequest, 'missing assertion')
    // Missing client_assertion_type with an assertion present.
    const noType = clean(codeRequest(w, seed, good))
    delete noType.client_assertion_type
    assertOAuthError(await postToken(w, noType), OAUTH_ERROR.invalidRequest, 'missing assertion type')
    // The same code still redeems with a valid assertion.
    assertTokenResponse(await postToken(w, clean(codeRequest(w, seed, assertionFor(w)))))
  })
  row('invalid_request (uncounted)', 'more than FAILURE_LIMIT.perKeyPerWindow invalid_request answers are still 400, never 429', async (w, mod) => {
    setup(w, mod)
    const seed = seedCode(w, CLIENT_ID, FIXTURE.cimdRedirect, CLIENT_AUTH.privateKeyJwt)
    const form = clean({ ...codeRequest(w, seed, 'not-a-jwt'), client_assertion_type: 'jwt-bearer' })
    for (let i = 0; i <= FAILURE_LIMIT.perKeyPerWindow; i += 1) {
      assertOAuthError(await postToken(w, form), OAUTH_ERROR.invalidRequest, 'attempt ' + (i + 1))
    }
    assertTokenResponse(await postToken(w, clean(codeRequest(w, seed, assertionFor(w)))))
  })
  row('mixed methods (assertion + Basic)', 'an assertion combined with an Authorization: Basic header is 400 invalid_request, uncounted, and the code is unconsumed', async (w, mod) => {
    setup(w, mod)
    const seed = seedCode(w, CLIENT_ID, FIXTURE.cimdRedirect, CLIENT_AUTH.privateKeyJwt)
    const auth = 'Basic ' + Buffer.from(CLIENT_ID + ':fbtest-secret').toString('base64')
    const form = clean(codeRequest(w, seed, assertionFor(w), { client_id: CLIENT_ID }))
    for (let i = 0; i <= FAILURE_LIMIT.perKeyPerWindow; i += 1) {
      assertOAuthError(await postToken(w, form, { authorization: auth }), OAUTH_ERROR.invalidRequest, 'attempt ' + (i + 1))
    }
    assertTokenResponse(await postToken(w, clean(codeRequest(w, seed, assertionFor(w)))))
  })
  row('mixed methods (assertion + client_secret)', 'an assertion combined with a form client_secret is 400 invalid_request and the code is unconsumed', async (w, mod) => {
    setup(w, mod)
    const seed = seedCode(w, CLIENT_ID, FIXTURE.cimdRedirect, CLIENT_AUTH.privateKeyJwt)
    const form = clean(codeRequest(w, seed, assertionFor(w), { client_id: CLIENT_ID, client_secret: 'fbtest-secret' }))
    assertOAuthError(await postToken(w, form), OAUTH_ERROR.invalidRequest)
    assertTokenResponse(await postToken(w, clean(codeRequest(w, seed, assertionFor(w)))))
  })
  row('mixed methods (Basic + differing client_id)', 'a Basic header with a differing form client_id is 400 invalid_request and runs no grant', async (w, mod) => {
    setup(w, mod)
    const seed = seedCode(w, CLIENT_ID, FIXTURE.cimdRedirect, CLIENT_AUTH.privateKeyJwt)
    const auth = 'Basic ' + Buffer.from(CLIENT_ID + ':fbtest-secret').toString('base64')
    const form = clean(refreshRequest(w, 'fbtest-unspent', undefined, { client_id: OTHER_CLIENT_ID }))
    assertOAuthError(await postToken(w, form, { authorization: auth }), OAUTH_ERROR.invalidRequest)
    // No refresh token was consumed/rotated: a valid private_key_jwt code request still redeems the seeded code.
    assertTokenResponse(await postToken(w, clean(codeRequest(w, seed, assertionFor(w)))))
  })
  row('mixed methods (Basic + client_secret)', 'a Basic header plus a form client_secret is 400 invalid_request', async (w, mod) => {
    setup(w, mod)
    const auth = 'Basic ' + Buffer.from(CLIENT_ID + ':fbtest-secret').toString('base64')
    const form = clean(refreshRequest(w, 'fbtest-unspent', undefined, { client_id: CLIENT_ID, client_secret: 'fbtest-secret' }))
    assertOAuthError(await postToken(w, form, { authorization: auth }), OAUTH_ERROR.invalidRequest)
  })

  // ---- Invalid assertions map to 401 invalid_client and are counted ----
  row('invalid assertion categories', 'malformed, unsupported alg, wrong audience, expired, bad signature, unknown metadata and JWKS failure are 401 invalid_client and leave the code unconsumed', async (w, mod) => {
    const s = setup(w, mod)
    const seed = seedCode(w, CLIENT_ID, FIXTURE.cimdRedirect, CLIENT_AUTH.privateKeyJwt)
    const badTokens = [
      ['malformed', 'not-a-jwt'],
      ['unsupported alg', rawToken({ alg: 'HS256', typ: 'JWT' }, basePayload({ aud: oauthUrls(w.origin()).tokenEndpoint }))],
      ['wrong audience', assertionFor(w, { aud: 'https://elsewhere.example/token' })],
      ['expired', assertionFor(w, { exp: Math.floor(w.clock.now() / 1000) - 1 })],
      ['bad signature', assertionFor(w, {}, { privateKey: RSA_OTHER.privateKey })],
    ]
    for (const [label, token] of badTokens) {
      assertOAuthError(await postToken(w, clean(codeRequest(w, seed, token))), OAUTH_ERROR.invalidClient, label)
    }
    // Unknown/unusable client metadata.
    s.failCimd({ ok: false, reason: 'status' })
    assertOAuthError(await postToken(w, clean(codeRequest(w, seed, assertionFor(w)))), OAUTH_ERROR.invalidClient, 'unknown client metadata')
    s.failCimd(null)
    // JWKS unavailable.
    s.failJwks({ ok: false, reason: 'status' })
    assertOAuthError(await postToken(w, clean(codeRequest(w, seed, assertionFor(w)))), OAUTH_ERROR.invalidClient, 'JWKS unavailable')
    s.failJwks(null)
    // The code was not consumed by any of the invalid assertions.
    assertTokenResponse(await postToken(w, clean(codeRequest(w, seed, assertionFor(w)))))
  })
  row('invalid assertion counted', 'FAILURE_LIMIT.perKeyPerWindow invalid assertions each get 401 invalid_client and the next request is 429 temporarily_unavailable', async (w, mod) => {
    setup(w, mod)
    const seed = seedCode(w, CLIENT_ID, FIXTURE.cimdRedirect, CLIENT_AUTH.privateKeyJwt)
    for (let i = 0; i < FAILURE_LIMIT.perKeyPerWindow; i += 1) {
      assertOAuthError(await postToken(w, clean(codeRequest(w, seed, 'not-a-jwt'))), OAUTH_ERROR.invalidClient, 'attempt ' + (i + 1))
    }
    const limited = await postToken(w, clean(codeRequest(w, seed, 'not-a-jwt')))
    assert.equal(limited.status, 429, 'expected 429 after counted failures, got ' + limited.status + ' ' + limited.text)
    assert.equal(limited.body?.error, OAUTH_ERROR.temporarilyUnavailable)
  })

  // ---- The fixed official client list ----
  row('unlisted client (assertion)', 'a valid assertion of an unlisted client id is 401 invalid_client on both grants with zero fetches, leaves the code unconsumed, and is counted', async (w, mod) => {
    const s = setup(w, mod, { clientDoc: chatgptDoc() })
    const seed = seedCode(w, UNLISTED_CLIENT_ID)
    const unlisted = () => assertionFor(w, { iss: UNLISTED_CLIENT_ID, sub: UNLISTED_CLIENT_ID })
    assertOAuthError(await postToken(w, clean(codeRequest(w, seed, unlisted()))), OAUTH_ERROR.invalidClient, 'code')
    const first = assertTokenResponse(await postToken(w, { ...noneCodeRequest(w, seed), client_id: UNLISTED_CLIENT_ID }))
    assertOAuthError(await postToken(w, clean(refreshRequest(w, first.refresh_token, unlisted()))), OAUTH_ERROR.invalidClient, 'refresh')
    for (let i = 2; i < FAILURE_LIMIT.perKeyPerWindow; i += 1) {
      assertOAuthError(await postToken(w, clean(codeRequest(w, seed, unlisted()))), OAUTH_ERROR.invalidClient, 'attempt ' + (i + 1))
    }
    const limited = await postToken(w, clean(codeRequest(w, seed, unlisted())))
    assert.equal(limited.status, 429, 'expected 429 after counted failures, got ' + limited.status + ' ' + limited.text)
    assert.deepEqual([s.cimd.calls.length, s.jwks.calls.length], [0, 0], 'an unlisted client id was fetched')
  })
  row('unlisted client (public none)', 'a public none client with an unlisted CIMD id still redeems its code and refreshes with the verifier wired', async (w, mod) => {
    setup(w, mod)
    const seed = seedCode(w, UNLISTED_CLIENT_ID)
    const first = assertTokenResponse(await postToken(w, { ...noneCodeRequest(w, seed), client_id: UNLISTED_CLIENT_ID }))
    const second = assertTokenResponse(await postToken(w, { ...noneRefreshRequest(w, first.refresh_token), client_id: UNLISTED_CLIENT_ID }))
    assert.notEqual(second.refresh_token, first.refresh_token)
  })

  // ---- Public none+PKCE path unchanged through the endpoint ----
  row('public none+PKCE', 'grants built without assertions still serve public none+PKCE code redemption and refresh through the endpoint', async (w, mod) => {
    const deps = { store: w.store, tokens: w.tokens, pairs: w.pairs }
    w.register(mod.createAuthorizationCodeGrant(deps))
    w.register(mod.createRefreshTokenGrant(deps))
    const seed = seedCode(w, FIXTURE.cimd)
    const codeRes = await postToken(w, clean({
      grant_type: GRANT.authorizationCode, code: seed.code, redirect_uri: seed.redirectUri, code_verifier: seed.verifier,
      resource: oauthUrls(w.origin()).resource, client_id: FIXTURE.cimd,
    }))
    const first = assertTokenResponse(codeRes)
    assert.equal(Object.hasOwn(w.store.getRefresh(digest(first.refresh_token)), 'authMethod'), false, 'public none refresh record must not carry authMethod')
    const refreshRes = await postToken(w, clean({
      grant_type: GRANT.refreshToken, refresh_token: first.refresh_token,
      resource: oauthUrls(w.origin()).resource, client_id: FIXTURE.cimd,
    }))
    const second = assertTokenResponse(refreshRes)
    assert.notEqual(second.refresh_token, first.refresh_token)
  })
}

forEachVersion(registerPrivateKeyJwtEndpointCases)
