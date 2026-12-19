/**
 * private_key_jwt: createAuthorizationCodeGrant / createRefreshTokenGrant integration over the
 * oauth-web test world fakes (approval page -> real code grant -> real refresh grant).
 *
 * The assertion verifier is injected as a scripted {verify(client, {origin, now})}; the cases cover:
 * valid private_key_jwt on both grants (client_id form omitted or matching), binding to the stored
 * client id, invalid_request (assertion-type-invalid / assertion-missing) vs invalid_client counted
 * failures, replay/invalid assertions leaving code unconsumed and refresh token unspent, missing
 * assertions dependency, and the unchanged public none+PKCE path and secret-client refusals.
 */
import assert from 'node:assert/strict'
import { caseTest, forEachVersion } from 'dsh-connector-test-helpers/cases'
import { CLIENT_AUTH, DOC, FIXTURE, GRANT, OAUTH_ERROR } from './constants.mjs'
import { REFUSAL } from '../support/private-key-jwt-fixtures.mjs'
import { approve, assertGrantOk, redeem } from './cases.mjs'
import { digest, documentOf, webWorld } from './subject.mjs'

const ID = 'PKJWT-GRANTS'
const ASSERTION_TYPE = 'urn:ietf:params:oauth:client-assertion-type:jwt-bearer'
const JWKS_URI = 'https://agent.example/jwks.json'
const E = FIXTURE.entry
const V = FIXTURE.value
const CHATGPT_METHODS = Object.freeze([CLIENT_AUTH.none, CLIENT_AUTH.privateKeyJwt])

const clean = (form) => Object.fromEntries(Object.entries(form).filter(([, value]) => value !== undefined))
const noneClient = () => ({ method: CLIENT_AUTH.none, clientId: FIXTURE.clientId })
const pkClient = ({ clientId, assertionType = ASSERTION_TYPE, assertion = 'fbtest-assertion' } = {}) => {
  const client = { method: CLIENT_AUTH.privateKeyJwt, assertionType, assertion }
  if (clientId !== undefined) client.clientId = clientId
  return client
}
const codeForm = (w, flow, overrides = {}) => clean({
  grant_type: GRANT.authorizationCode, code: flow.redirect?.params.code, redirect_uri: FIXTURE.redirect,
  code_verifier: flow.verifier, client_id: FIXTURE.clientId, resource: w.urls.resource, ...overrides,
})
const refreshForm = (w, rt, overrides = {}) => clean({
  grant_type: GRANT.refreshToken, refresh_token: rt, client_id: FIXTURE.clientId, resource: w.urls.resource, ...overrides,
})
const ctxOf = (w, client, options = {}) => Object.freeze({
  origin: w.dshOrigin, client: Object.freeze(client),
  failureKey: Object.freeze({ remoteAddress: FIXTURE.remoteAddress, clientId: client.clientId }),
  now: w.clock.now(), ...options,
})
const grantCall = (handler, w, form, client, options) => handler.handle(form, ctxOf(w, client, options))

const grantsFor = (w, assertions) => {
  const deps = { store: w.store, tokens: w.tokens, pairs: w.pairs, ...(assertions === undefined ? {} : { assertions }) }
  return { code: w.mod.createAuthorizationCodeGrant(deps), refresh: w.mod.createRefreshTokenGrant(deps) }
}
const stubVerifier = (reply = { ok: true, clientId: FIXTURE.clientId }) => {
  const calls = []
  let answer = reply
  return {
    calls,
    reply(value) { answer = value },
    async verify(client, ctx) {
      calls.push({ client, ctx })
      return typeof answer === 'function' ? answer(client, ctx) : answer
    },
  }
}
const declareMethod = (w, method, methods) => {
  const extra = method === CLIENT_AUTH.privateKeyJwt
    ? { [DOC.authMethod]: method, [DOC.jwksUri]: JWKS_URI }
    : { [DOC.authMethod]: method }
  if (methods !== undefined) extra[DOC.authMethods] = methods
  w.cimd.document(FIXTURE.clientId, documentOf(FIXTURE.clientId, [FIXTURE.redirect], extra))
}
const newFlow = async (w, method = CLIENT_AUTH.none, methods) => {
  declareMethod(w, method, methods)
  w.tokens.add(5, V(5))
  const flow = await approve(w)
  assert.ok(flow.redirect?.params?.code, 'harness: no authorization code issued')
  return flow
}
const newChain = async (w, method = CLIENT_AUTH.none, methods) => {
  if (method === CLIENT_AUTH.privateKeyJwt) {
    const flow = await newFlow(w, method, methods)
    const { code } = grantsFor(w, stubVerifier())
    const body = assertGrantOk(await grantCall(code, w, codeForm(w, flow, { client_id: undefined }), pkClient()))
    return body.refresh_token
  }
  const flow = await newFlow(w, method, methods)
  const body = assertGrantOk(await redeem(w, flow))
  return body.refresh_token
}
const expectFailure = (result, error, counted, label = '') => {
  assert.equal(result.ok, false, label + ': expected ' + error + ', got ' + JSON.stringify(result))
  assert.equal(result.error, error, label + ': error')
  assert.equal(result.countedFailure, counted, label + ': countedFailure')
}

export function registerPrivateKeyJwtGrantCases(version) {
  const row = (part, title, fn) => caseTest(version, ID, part, title, async (t) => {
    const w = await webWorld(t, version)
    await fn(w)
  })

  // ---- Public none+PKCE flow unchanged ----
  row('public code (no assertions dep)', 'a public none client still redeems a code with a grant built without assertions', async (w) => {
    const flow = await newFlow(w)
    const { code } = grantsFor(w)
    const result = await grantCall(code, w, codeForm(w, flow), { method: CLIENT_AUTH.none, clientId: FIXTURE.clientId })
    const body = assertGrantOk(result)
    assert.equal(w.store.getRefresh(digest(body.refresh_token)).clientId, FIXTURE.clientId)
  })
  row('public refresh (no assertions dep)', 'a public none client still refreshes with a grant built without assertions', async (w) => {
    const rt = await newChain(w)
    const { refresh } = grantsFor(w)
    const body = assertGrantOk(await grantCall(refresh, w, refreshForm(w, rt), { method: CLIENT_AUTH.none, clientId: FIXTURE.clientId }))
    assert.notEqual(body.refresh_token, rt)
    assert.equal(Object.hasOwn(w.store.getRefresh(digest(body.refresh_token)), 'authMethod'), false, 'public none refresh record must not carry authMethod')
  })
  row('public none with assertions wired', 'the public none flow does not consult the assertion verifier on either grant', async (w) => {
    const verifier = stubVerifier({ ok: false, reason: REFUSAL.methodNotPrivateKeyJwt })
    const { code, refresh } = grantsFor(w, verifier)
    const flow = await newFlow(w)
    const first = await grantCall(code, w, codeForm(w, flow), { method: CLIENT_AUTH.none, clientId: FIXTURE.clientId })
    const body = assertGrantOk(first)
    const next = await grantCall(refresh, w, refreshForm(w, body.refresh_token), { method: CLIENT_AUTH.none, clientId: FIXTURE.clientId })
    assertGrantOk(next)
    assert.equal(verifier.calls.length, 0)
  })
  row('secret code unchanged', 'a basic secret on the authorization_code grant remains invalid_client, counted', async (w) => {
    const verifier = stubVerifier({ ok: true, clientId: FIXTURE.clientId })
    const { code } = grantsFor(w, verifier)
    const flow = await newFlow(w)
    const client = { method: CLIENT_AUTH.basic, clientId: FIXTURE.clientId, secret: 'fbtest-secret' }
    expectFailure(await grantCall(code, w, codeForm(w, flow), client), OAUTH_ERROR.invalidClient, true)
    assert.equal(verifier.calls.length, 0)
  })
  row('secret refresh unchanged', 'a basic secret on the refresh_token grant remains invalid_grant, counted', async (w) => {
    const verifier = stubVerifier({ ok: true, clientId: FIXTURE.clientId })
    const { refresh } = grantsFor(w, verifier)
    const rt = await newChain(w)
    const client = { method: CLIENT_AUTH.basic, clientId: FIXTURE.clientId, secret: 'fbtest-secret' }
    expectFailure(await grantCall(refresh, w, refreshForm(w, rt), client), OAUTH_ERROR.invalidGrant, true)
    assert.equal(verifier.calls.length, 0)
  })

  // ---- private_key_jwt success and binding ----
  row('pkjwt code (client_id omitted)', 'a valid private_key_jwt assertion redeems the code without a client_id form field', async (w) => {
    const verifier = stubVerifier()
    const { code } = grantsFor(w, verifier)
    const flow = await newFlow(w, CLIENT_AUTH.privateKeyJwt)
    const client = pkClient()
    const form = codeForm(w, flow, { client_id: undefined })
    assert.equal(Object.hasOwn(form, 'client_id'), false, 'harness: client_id should be omitted')
    const body = assertGrantOk(await grantCall(code, w, form, client))
    const record = w.store.getRefresh(digest(body.refresh_token))
    assert.equal(record.clientId, FIXTURE.clientId)
    assert.equal(record.authMethod, CLIENT_AUTH.privateKeyJwt, 'private_key_jwt refresh record must carry authMethod')
    assert.equal(verifier.calls.length, 1)
    assert.deepEqual(verifier.calls[0].client, client)
    assert.equal(verifier.calls[0].ctx.origin, w.dshOrigin)
    assert.equal(verifier.calls[0].ctx.now, w.clock.now())
    const reused = await grantCall(code, w, form, client)
    assert.equal(reused.ok, false, 'the code was consumed twice')
    assert.equal(reused.error, OAUTH_ERROR.invalidGrant)
  })
  row('pkjwt code (client_id matches)', 'a valid private_key_jwt assertion with a matching client_id form field redeems the code', async (w) => {
    const verifier = stubVerifier()
    const { code } = grantsFor(w, verifier)
    const flow = await newFlow(w, CLIENT_AUTH.privateKeyJwt)
    const body = assertGrantOk(await grantCall(code, w, codeForm(w, flow), pkClient({ clientId: FIXTURE.clientId })))
    assert.equal(w.store.getRefresh(digest(body.refresh_token)).clientId, FIXTURE.clientId)
  })
  row('pkjwt refresh (client_id omitted)', 'a valid private_key_jwt assertion refreshes without a client_id form field', async (w) => {
    const verifier = stubVerifier()
    const { refresh } = grantsFor(w, verifier)
    const rt = await newChain(w, CLIENT_AUTH.privateKeyJwt)
    const client = pkClient()
    const form = refreshForm(w, rt, { client_id: undefined })
    assert.equal(Object.hasOwn(form, 'client_id'), false, 'harness: client_id should be omitted')
    const body = assertGrantOk(await grantCall(refresh, w, form, client))
    assert.notEqual(body.refresh_token, rt)
    const record = w.store.getRefresh(digest(body.refresh_token))
    assert.equal(record.clientId, FIXTURE.clientId)
    assert.equal(record.authMethod, CLIENT_AUTH.privateKeyJwt, 'rotation must preserve authMethod')
    assert.equal(verifier.calls.length, 1)
    assert.deepEqual(verifier.calls[0].client, client)
    assert.equal(verifier.calls[0].ctx.origin, w.dshOrigin)
    assert.equal(verifier.calls[0].ctx.now, w.clock.now())
  })
  row('pkjwt refresh (client_id matches)', 'a valid private_key_jwt assertion with a matching client_id form field refreshes', async (w) => {
    const verifier = stubVerifier()
    const { refresh } = grantsFor(w, verifier)
    const rt = await newChain(w, CLIENT_AUTH.privateKeyJwt)
    const body = assertGrantOk(await grantCall(refresh, w, refreshForm(w, rt), pkClient({ clientId: FIXTURE.clientId })))
    assert.notEqual(body.refresh_token, rt)
  })
  row('pkjwt code binding', 'a verified clientId differing from the code record client id is refused and leaves the code unconsumed', async (w) => {
    const verifier = stubVerifier({ ok: true, clientId: 'https://other.example/cimd.json' })
    const { code } = grantsFor(w, verifier)
    const flow = await newFlow(w, CLIENT_AUTH.privateKeyJwt)
    const form = codeForm(w, flow, { client_id: undefined })
    const refused = await grantCall(code, w, form, pkClient())
    assert.equal(refused.ok, false, 'a code issued to another client id was redeemed: ' + JSON.stringify(refused))
    assert.ok([OAUTH_ERROR.invalidGrant, OAUTH_ERROR.invalidClient].includes(refused.error), 'unexpected error ' + refused.error)
    verifier.reply({ ok: true, clientId: FIXTURE.clientId })
    assertGrantOk(await grantCall(code, w, form, pkClient()))
  })
  row('pkjwt refresh binding', 'a verified clientId differing from the refresh record client id is refused and leaves the token unspent', async (w) => {
    const verifier = stubVerifier({ ok: true, clientId: 'https://other.example/cimd.json' })
    const { refresh } = grantsFor(w, verifier)
    const rt = await newChain(w, CLIENT_AUTH.privateKeyJwt)
    const form = refreshForm(w, rt, { client_id: undefined })
    const refused = await grantCall(refresh, w, form, pkClient())
    assert.equal(refused.ok, false, 'a refresh token of another client id was rotated: ' + JSON.stringify(refused))
    assert.ok([OAUTH_ERROR.invalidGrant, OAUTH_ERROR.invalidClient].includes(refused.error), 'unexpected error ' + refused.error)
    verifier.reply({ ok: true, clientId: FIXTURE.clientId })
    const body = assertGrantOk(await grantCall(refresh, w, form, pkClient()))
    assert.notEqual(body.refresh_token, rt)
  })

  // ---- Multi-valued token_endpoint_auth_methods_supported (ChatGPT CIMD) ----
  row('chatgpt doc code (PKCE none)', 'a ChatGPT-shaped document redeems its code with PKCE-only none and refreshes through none', async (w) => {
    const verifier = stubVerifier()
    const { code, refresh } = grantsFor(w, verifier)
    const flow = await newFlow(w, CLIENT_AUTH.privateKeyJwt, CHATGPT_METHODS)
    const first = assertGrantOk(await grantCall(code, w, codeForm(w, flow), noneClient()))
    const record = w.store.getRefresh(digest(first.refresh_token))
    assert.equal(record.clientId, FIXTURE.clientId)
    assert.equal(Object.hasOwn(record, 'authMethod'), false, 'a none redemption must not record authMethod')
    const second = assertGrantOk(await grantCall(refresh, w, refreshForm(w, first.refresh_token), noneClient()))
    assert.notEqual(second.refresh_token, first.refresh_token)
    assert.equal(Object.hasOwn(w.store.getRefresh(digest(second.refresh_token)), 'authMethod'), false)
    assert.equal(verifier.calls.length, 0, 'a none request must not consult the assertion verifier')
  })
  row('chatgpt doc code (valid assertion)', 'a ChatGPT-shaped document accepts a verified assertion on the code grant; the refresh record then refuses none and accepts a fresh assertion', async (w) => {
    const verifier = stubVerifier()
    const { code, refresh } = grantsFor(w, verifier)
    const flow = await newFlow(w, CLIENT_AUTH.privateKeyJwt, CHATGPT_METHODS)
    const first = assertGrantOk(await grantCall(code, w, codeForm(w, flow, { client_id: undefined }), pkClient()))
    assert.equal(verifier.calls.length, 1)
    const record = w.store.getRefresh(digest(first.refresh_token))
    assert.equal(record.authMethod, CLIENT_AUTH.privateKeyJwt, 'assertion redemption must record the authentication method used')
    expectFailure(await grantCall(refresh, w, refreshForm(w, first.refresh_token), noneClient()), OAUTH_ERROR.invalidClient, true, 'none on assertion-issued record')
    assert.equal(verifier.calls.length, 1, 'a none refresh must not consult the assertion verifier')
    assert.equal(w.store.getRefresh(digest(first.refresh_token)).spentAt, undefined, 'the refused downgrade spent the refresh token')
    const rotated = assertGrantOk(await grantCall(refresh, w, refreshForm(w, first.refresh_token, { client_id: undefined }), pkClient()))
    assert.notEqual(rotated.refresh_token, first.refresh_token)
    assert.equal(w.store.getRefresh(digest(rotated.refresh_token)).authMethod, CLIENT_AUTH.privateKeyJwt, 'rotation must preserve authMethod')
    assert.equal(verifier.calls.length, 2)
  })
  row('chatgpt doc code (invalid assertion)', 'a presented but invalid assertion on a ChatGPT-shaped code is refused invalid_client counted and leaves the code unconsumed', async (w) => {
    const verifier = stubVerifier({ ok: false, reason: REFUSAL.signatureInvalid })
    const { code } = grantsFor(w, verifier)
    const flow = await newFlow(w, CLIENT_AUTH.privateKeyJwt, CHATGPT_METHODS)
    expectFailure(await grantCall(code, w, codeForm(w, flow, { client_id: undefined }), pkClient()), OAUTH_ERROR.invalidClient, true, 'invalid assertion')
    assert.equal(verifier.calls.length, 1)
    assertGrantOk(await grantCall(code, w, codeForm(w, flow), noneClient()))
    assert.equal(verifier.calls.length, 1)
  })
  row('plural-only private_key_jwt code', 'a document permitting only private_key_jwt via the plural field refuses PKCE-only none and leaves the code unconsumed', async (w) => {
    const verifier = stubVerifier()
    const { code } = grantsFor(w, verifier)
    const flow = await newFlow(w, CLIENT_AUTH.privateKeyJwt, [CLIENT_AUTH.privateKeyJwt])
    expectFailure(await grantCall(code, w, codeForm(w, flow), noneClient()), OAUTH_ERROR.invalidClient, true, 'none downgrade')
    assert.equal(verifier.calls.length, 0)
    assertGrantOk(await grantCall(code, w, codeForm(w, flow, { client_id: undefined }), pkClient()))
  })

  // ---- invalid_request (uncounted) and invalid_client (counted) mapping ----
  const BAD_REQUEST_REASONS = [REFUSAL.assertionTypeInvalid, REFUSAL.assertionMissing]
  const INVALID_CLIENT_REASONS = Object.values(REFUSAL).filter((reason) => !BAD_REQUEST_REASONS.includes(reason))

  row('code invalid_request mapping', 'assertion-type-invalid and assertion-missing yield 400 invalid_request (uncounted) and leave the code unconsumed', async (w) => {
    const verifier = stubVerifier()
    const { code } = grantsFor(w, verifier)
    const flow = await newFlow(w, CLIENT_AUTH.privateKeyJwt)
    const form = codeForm(w, flow, { client_id: undefined })
    for (const reason of BAD_REQUEST_REASONS) {
      verifier.reply({ ok: false, reason })
      expectFailure(await grantCall(code, w, form, pkClient()), OAUTH_ERROR.invalidRequest, false, reason)
    }
    verifier.reply({ ok: true, clientId: FIXTURE.clientId })
    assertGrantOk(await grantCall(code, w, form, pkClient()))
  })
  row('refresh invalid_request mapping', 'assertion-type-invalid and assertion-missing yield 400 invalid_request (uncounted) and leave the refresh token unspent', async (w) => {
    const verifier = stubVerifier()
    const { refresh } = grantsFor(w, verifier)
    const rt = await newChain(w, CLIENT_AUTH.privateKeyJwt)
    const form = refreshForm(w, rt, { client_id: undefined })
    for (const reason of BAD_REQUEST_REASONS) {
      verifier.reply({ ok: false, reason })
      expectFailure(await grantCall(refresh, w, form, pkClient()), OAUTH_ERROR.invalidRequest, false, reason)
    }
    verifier.reply({ ok: true, clientId: FIXTURE.clientId })
    assertGrantOk(await grantCall(refresh, w, form, pkClient()))
  })
  row('code invalid_client mapping', 'every other verifier refusal yields 401 invalid_client, counted, and leaves the code unconsumed', async (w) => {
    const verifier = stubVerifier()
    const { code } = grantsFor(w, verifier)
    const flow = await newFlow(w, CLIENT_AUTH.privateKeyJwt)
    const form = codeForm(w, flow, { client_id: undefined })
    for (const reason of INVALID_CLIENT_REASONS) {
      verifier.reply({ ok: false, reason })
      expectFailure(await grantCall(code, w, form, pkClient()), OAUTH_ERROR.invalidClient, true, reason)
    }
    verifier.reply({ ok: true, clientId: FIXTURE.clientId })
    assertGrantOk(await grantCall(code, w, form, pkClient()))
  })
  row('refresh invalid_client mapping', 'every other verifier refusal yields 401 invalid_client, counted, even on refresh_token, and leaves the token unspent', async (w) => {
    const verifier = stubVerifier()
    const { refresh } = grantsFor(w, verifier)
    const rt = await newChain(w, CLIENT_AUTH.privateKeyJwt)
    const form = refreshForm(w, rt, { client_id: undefined })
    for (const reason of INVALID_CLIENT_REASONS) {
      verifier.reply({ ok: false, reason })
      expectFailure(await grantCall(refresh, w, form, pkClient()), OAUTH_ERROR.invalidClient, true, reason)
    }
    verifier.reply({ ok: true, clientId: FIXTURE.clientId })
    assertGrantOk(await grantCall(refresh, w, form, pkClient()))
  })

  // ---- Missing assertions dependency ----
  row('missing assertions (code)', 'private_key_jwt on the code grant with assertions omitted is refused invalid_client, counted, and leaves the code unconsumed', async (w) => {
    const { code } = grantsFor(w)
    const flow = await newFlow(w, CLIENT_AUTH.privateKeyJwt)
    const form = codeForm(w, flow, { client_id: undefined })
    expectFailure(await grantCall(code, w, form, pkClient()), OAUTH_ERROR.invalidClient, true)
    const { code: wired } = grantsFor(w, stubVerifier())
    assertGrantOk(await grantCall(wired, w, form, pkClient()))
  })
  row('missing assertions (refresh)', 'private_key_jwt on the refresh grant with assertions omitted is refused invalid_client, counted, and leaves the token unspent', async (w) => {
    const { refresh } = grantsFor(w)
    const rt = await newChain(w, CLIENT_AUTH.privateKeyJwt)
    const form = refreshForm(w, rt, { client_id: undefined })
    expectFailure(await grantCall(refresh, w, form, pkClient()), OAUTH_ERROR.invalidClient, true)
    const { refresh: wired } = grantsFor(w, stubVerifier())
    assertGrantOk(await grantCall(wired, w, form, pkClient()))
  })

  // ---- Downgrade protection: a private_key_jwt client cannot use none - or secret - methods ----
  row('downgrade (code)', 'a code declared for private_key_jwt cannot be redeemed with method none; 401 invalid_client counted, code unconsumed', async (w) => {
    const verifier = stubVerifier()
    const { code } = grantsFor(w, verifier)
    const flow = await newFlow(w, CLIENT_AUTH.privateKeyJwt)
    const form = codeForm(w, flow)
    expectFailure(await grantCall(code, w, form, { method: CLIENT_AUTH.none, clientId: FIXTURE.clientId }), OAUTH_ERROR.invalidClient, true, 'none downgrade')
    assert.equal(verifier.calls.length, 0, 'a none request must not consult the assertion verifier')
    assertGrantOk(await grantCall(code, w, codeForm(w, flow, { client_id: undefined }), pkClient()))
  })
  row('downgrade (refresh)', 'a refresh token declared for private_key_jwt cannot be used with method none; 401 invalid_client counted, token unspent and not rotated', async (w) => {
    const verifier = stubVerifier()
    const { refresh } = grantsFor(w, verifier)
    const rt = await newChain(w, CLIENT_AUTH.privateKeyJwt)
    const form = refreshForm(w, rt)
    expectFailure(await grantCall(refresh, w, form, { method: CLIENT_AUTH.none, clientId: FIXTURE.clientId }), OAUTH_ERROR.invalidClient, true, 'none downgrade')
    assert.equal(verifier.calls.length, 0, 'a none request must not consult the assertion verifier')
    assert.equal(w.store.getRefresh(digest(rt)).spentAt, undefined, 'the refresh token was rotated by a refused downgrade')
    const body = assertGrantOk(await grantCall(refresh, w, refreshForm(w, rt, { client_id: undefined }), pkClient()))
    assert.notEqual(body.refresh_token, rt)
  })
  row('downgrade (refresh rotation preserved)', 'authMethod survives refresh rotation, so the rotated token also refuses none', async (w) => {
    const verifier = stubVerifier()
    const { refresh } = grantsFor(w, verifier)
    const rt1 = await newChain(w, CLIENT_AUTH.privateKeyJwt)
    const first = assertGrantOk(await grantCall(refresh, w, refreshForm(w, rt1, { client_id: undefined }), pkClient()))
    const rt2 = first.refresh_token
    assert.equal(w.store.getRefresh(digest(rt2)).authMethod, CLIENT_AUTH.privateKeyJwt)
    expectFailure(await grantCall(refresh, w, refreshForm(w, rt2), { method: CLIENT_AUTH.none, clientId: FIXTURE.clientId }), OAUTH_ERROR.invalidClient, true, 'rotated downgrade')
    assert.equal(w.store.getRefresh(digest(rt2)).spentAt, undefined, 'the rotated refresh token was spent by a refused downgrade')
    const second = assertGrantOk(await grantCall(refresh, w, refreshForm(w, rt2, { client_id: undefined }), pkClient()))
    assert.equal(w.store.getRefresh(digest(second.refresh_token)).authMethod, CLIENT_AUTH.privateKeyJwt)
  })
  row('downgrade (secret refresh unchanged)', 'a basic secret on a private_key_jwt refresh record still remains invalid_grant, counted', async (w) => {
    const verifier = stubVerifier({ ok: true, clientId: FIXTURE.clientId })
    const { refresh } = grantsFor(w, verifier)
    const rt = await newChain(w, CLIENT_AUTH.privateKeyJwt)
    const client = { method: CLIENT_AUTH.basic, clientId: FIXTURE.clientId, secret: 'fbtest-secret' }
    expectFailure(await grantCall(refresh, w, refreshForm(w, rt), client), OAUTH_ERROR.invalidGrant, true)
    assert.equal(verifier.calls.length, 0)
  })
}

forEachVersion(registerPrivateKeyJwtGrantCases)
