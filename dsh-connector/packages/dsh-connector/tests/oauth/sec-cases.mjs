/**
 * Security review 2026-12-08 F1, token endpoint (requirements 1–4 of the hand-over
 * .runtime/reviews/2026-12-08/handoff/sec-connector.md). Black box over the real endpoint (cases.mjs
 * world); every request comes from the world's one address, as behind a tunnel.
 * - SEC-F1-TOKEN-REFUSED: refused requests that are not wrong credentials count toward 150 a minute per
 *   address; the 151st refused request is 429 temporarily_unavailable (Retry-After), and that 429 is
 *   not counted. Boundary 150/151 for each kind of refusal (decision table: kind x counted).
 * - SEC-F1-TOKEN-VALID: while that count is full a valid credential (client_credentials, code,
 *   refresh) is still granted; granted requests do not fill it.
 * - SEC-F1-TOKEN-WRONG: a wrong credential never counts toward the 150 (FAILURE_LIMIT alone).
 * - SEC-F1-TOKEN-GRANTED: granted requests are limited to 30 a minute per (address, client id); the
 *   31st is 429 before the grant runs (a refresh token is not rotated); refused requests never fill it.
 */
import assert from 'node:assert/strict'
import { AMEND, CLIENT_AUTH, LIFETIME, FIXTURE, GRANT, HTTP_STATUS, HTTP_WIRE, OAUTH_ERROR, RATE_LIMITS, SCOPE, TOKEN_ENDPOINT_LIMITS } from './constants.mjs'
import { createHash } from 'node:crypto'
import { at, assertError, assertLimited, assertToken, audience, codeRequest, okGrant, refreshRecord, refusingGrant, row, storeRow, tokenRequest, verify } from './cases.mjs'

const REFUSED_ID = 'SEC-F1-TOKEN-REFUSED'
const VALID_ID = 'SEC-F1-TOKEN-VALID'
const WRONG_ID = 'SEC-F1-TOKEN-WRONG'
const GRANTED_ID = 'SEC-F1-TOKEN-GRANTED'
const FORM = HTTP_WIRE.form_
/** Case data from the requirements (not read from the product). */
const REFUSED_LIMIT = 150
const GRANTED_LIMIT = 30
const WRONG_PER_KEY = 10
const STRANGER_SECRET = 'fbtest-stranger-secret'
const client = (n) => AMEND.addressClient(n)
const refreshRequest = (w) => tokenRequest(w, { auth: CLIENT_AUTH.none, clientId: FIXTURE.cimd, grant: GRANT.refreshToken, extra: [[FORM.refreshToken, FIXTURE.fakeRefresh]] })

/**
 * The kinds of refused request that are not a wrong credential (requirement 1). Each builds one
 * request of client `n`; `setup` registers a grant the kind needs.
 */
const REFUSALS = [
  ['no grant_type', (w, n) => tokenRequest(w, { clientId: client(n), secret: STRANGER_SECRET, grant: null })],
  ['unknown grant_type', (w, n) => tokenRequest(w, { clientId: client(n), secret: STRANGER_SECRET, grant: FIXTURE.unsupportedGrant })],
  ['query secret', (w, n) => tokenRequest(w, { clientId: client(n), secret: STRANGER_SECRET, query: `?${FORM.clientSecret}=${STRANGER_SECRET}` })],
  ['two auth methods', (w, n) => tokenRequest(w, { clientId: client(n), secret: STRANGER_SECRET, extra: [[FORM.clientSecret, STRANGER_SECRET]] })],
  ['repeated parameter', (w, n) => tokenRequest(w, { clientId: client(n), secret: STRANGER_SECRET, extra: [[FORM.scope, SCOPE.pair], [FORM.scope, SCOPE.pair]] })],
  ['oversize body', (w, n) => tokenRequest(w, { clientId: client(n), secret: STRANGER_SECRET, extra: [['pad', 'p'.repeat(TOKEN_ENDPOINT_LIMITS.formBodyBytes + 1)]] })],
  ['bad media type', (w, n) => w.send({ method: 'POST', path: '/api/agent/oauth/token', host: w.hostHeader(), headers: { [HTTP_WIRE.contentType]: 'text/plain' }, body: `client_id=${client(n)}` })],
  ['grant refused, countedFailure false', (w) => {
    if (!w.registered) { w.register(refusingGrant(GRANT.authorizationCode, OAUTH_ERROR.invalidGrant, false)); w.registered = true }
    return codeRequest(w)
  }],
]
const FILLER = REFUSALS[0][1]
/** Whether `res` is a plain refusal (4xx) that is not the rate limit's 429. */
const refusedNot429 = (res) => res.status >= 400 && res.status < 500 && res.status !== HTTP_STATUS.tooManyRequests
async function fill(w, count, start = 0) {
  for (let i = 0; i < count; i += 1) assert.equal(refusedNot429(await FILLER(w, start + i)), true, `refused request ${start + i + 1} was not an ordinary refusal`)
}

export function registerSecTokenCases(sdk) {
  // ------------------------------------------------------------- requirement 1: the refused count
  for (const [part, count, limited] of [['150', REFUSED_LIMIT, false], ['151', REFUSED_LIMIT + 1, true]]) {
    row(sdk, REFUSED_ID, part, `${count} refused requests from one address in a window → the last is ${limited ? '429 temporarily_unavailable with a whole-second Retry-After' : 'an ordinary refusal'}`, async (w) => {
      await fill(w, count - 1)
      const last = await FILLER(w, count)
      if (limited) assertLimited(last)
      else assert.equal(refusedNot429(last), true)
    })
  }
  row(sdk, REFUSED_ID, 'window', 'one window after the 429 the address is refused ordinarily again', async (w) => {
    await fill(w, REFUSED_LIMIT)
    assertLimited(await FILLER(w, REFUSED_LIMIT))
    w.clock.advance(RATE_LIMITS.windowMs)
    assert.equal(refusedNot429(await FILLER(w, 0)), true)
  })
  for (const [part, build] of REFUSALS) {
    row(sdk, REFUSED_ID, `counts: ${part}`, `a refused request of this kind is the 150th: the next refusal is 429 (so it counted), and it was itself not limited`, async (w) => {
      await fill(w, REFUSED_LIMIT - 1)
      assert.equal(refusedNot429(await build(w, REFUSED_LIMIT)), true, 'the 150th must still be an ordinary refusal')
      assertLimited(await FILLER(w, REFUSED_LIMIT + 1))
    })
  }
  row(sdk, REFUSED_ID, '429 uncounted', 'the 429s are not counted: 150 at t0, 200 more refused half a window later, then a window after t0 refusals are ordinary again', async (w) => {
    await fill(w, REFUSED_LIMIT)
    w.clock.advance(RATE_LIMITS.windowMs / 2)
    for (let i = 0; i < 200; i += 1) assertLimited(await FILLER(w, i))
    w.clock.advance(RATE_LIMITS.windowMs / 2)
    assert.equal(refusedNot429(await FILLER(w, 0)), true, 'the 429s kept the window full')
  })
  row(sdk, REFUSED_ID, 'granted not counted', '150 granted requests (5 clients x 30) do not fill the refused count: the next refusal is ordinary', async (w) => {
    for (let c = 0; c < REFUSED_LIMIT / GRANTED_LIMIT; c += 1) {
      const e = w.tokens.add()
      for (let i = 0; i < GRANTED_LIMIT; i += 1) assertToken(await tokenRequest(w, { clientId: client(c), secret: e.value }), SCOPE.pair)
    }
    assert.equal(refusedNot429(await FILLER(w, 500)), true)
  })

  // ------------------------------------------------------- requirement 2: a valid credential passes
  row(sdk, VALID_ID, 'client_credentials', 'refused count full (151st refused is 429): a valid client_credentials request → 200 token', async (w) => {
    const e = w.tokens.add()
    await fill(w, REFUSED_LIMIT)
    assertLimited(await FILLER(w, REFUSED_LIMIT))
    assertToken(await tokenRequest(w, { clientId: client(900), secret: e.value }), SCOPE.pair)
  })
  row(sdk, VALID_ID, 'authorization_code', 'refused count full: a valid authorization_code request → 200', async (w) => {
    const grant = okGrant(GRANT.authorizationCode)
    w.register(grant)
    await fill(w, REFUSED_LIMIT)
    assertLimited(await FILLER(w, REFUSED_LIMIT))
    assert.equal((await codeRequest(w)).status, HTTP_STATUS.ok)
    assert.equal(grant.calls.length, 1)
  })
  row(sdk, VALID_ID, 'refresh_token', 'refused count full: a valid refresh_token request → 200', async (w) => {
    const grant = okGrant(GRANT.refreshToken)
    w.register(grant)
    await fill(w, REFUSED_LIMIT)
    assertLimited(await FILLER(w, REFUSED_LIMIT))
    assert.equal((await refreshRequest(w)).status, HTTP_STATUS.ok)
    assert.equal(grant.calls.length, 1)
  })
  row(sdk, VALID_ID, 'repeated while full', 'while the count stays full (5 more refusals), ten valid requests in a row all pass', async (w) => {
    const e = w.tokens.add()
    await fill(w, REFUSED_LIMIT)
    for (let i = 0; i < 5; i += 1) assertLimited(await FILLER(w, REFUSED_LIMIT + i))
    for (let i = 0; i < 10; i += 1) assertToken(await tokenRequest(w, { clientId: client(900), secret: e.value }), SCOPE.pair)
  })

  // ---------------------------------------------------------- requirement 3: wrong credentials
  row(sdk, WRONG_ID, 'not in the 150', '45 wrong secrets (5 clients x 9) do not count toward the 150: 150 refusals are then ordinary and the 151st is 429', async (w) => {
    for (let c = 0; c < 5; c += 1) for (let i = 0; i < WRONG_PER_KEY - 1; i += 1) assertError(await tokenRequest(w, { clientId: client(c), secret: FIXTURE.value() }), OAUTH_ERROR.invalidClient)
    await fill(w, REFUSED_LIMIT, 100)
    assertLimited(await FILLER(w, 999))
  })
  row(sdk, WRONG_ID, 'key limit 10/11', 'a client\'s 10th wrong secret is invalid_client, the 11th is 429 (FAILURE_LIMIT, uncounted); a valid secret of the same client passes', async (w) => {
    const e = w.tokens.add()
    for (let i = 0; i < WRONG_PER_KEY; i += 1) assertError(await tokenRequest(w, { clientId: client(1), secret: FIXTURE.value() }), OAUTH_ERROR.invalidClient)
    assertLimited(await tokenRequest(w, { clientId: client(1), secret: FIXTURE.value() }))
    assertToken(await tokenRequest(w, { clientId: client(1), secret: e.value }), SCOPE.pair)
  })
  row(sdk, WRONG_ID, 'refused count full', 'while the refused count is full a wrong secret is refused (401 invalid_client or 429), never granted', async (w) => {
    w.tokens.add()
    await fill(w, REFUSED_LIMIT)
    assertLimited(await FILLER(w, REFUSED_LIMIT))
    const res = await tokenRequest(w, { clientId: client(7), secret: FIXTURE.value() })
    assert.ok([HTTP_STATUS.tooManyRequests, 401].includes(res.status), `unexpected ${res.status}`)
  })

  // ------------------------------------------------------------ requirement 4: the granted limit
  for (const [part, count, limited] of [['30', GRANTED_LIMIT, false], ['31', GRANTED_LIMIT + 1, true]]) {
    row(sdk, GRANTED_ID, part, `${count} granted refresh requests of one client from one address in a window → the last is ${limited ? '429 and the grant did not run' : 'granted'}`, async (w) => {
      const grant = okGrant(GRANT.refreshToken)
      w.register(grant)
      for (let i = 0; i < count - 1; i += 1) assert.equal((await refreshRequest(w)).status, HTTP_STATUS.ok)
      const last = await refreshRequest(w)
      if (limited) {
        assertLimited(last)
        assert.equal(grant.calls.length, GRANTED_LIMIT, 'the 31st reached the grant (the refresh token would be rotated)')
      } else {
        assert.equal(last.status, HTTP_STATUS.ok)
        assert.equal(grant.calls.length, GRANTED_LIMIT)
      }
    })
  }
  row(sdk, GRANTED_ID, 'window', 'one window after the 31st the client is granted again', async (w) => {
    w.register(okGrant(GRANT.refreshToken))
    for (let i = 0; i < GRANTED_LIMIT; i += 1) await refreshRequest(w)
    assertLimited(await refreshRequest(w))
    w.clock.advance(RATE_LIMITS.windowMs)
    assert.equal((await refreshRequest(w)).status, HTTP_STATUS.ok)
  })
  row(sdk, GRANTED_ID, 'per client', 'one client at its 30 does not limit another client id (client_credentials)', async (w) => {
    w.register(okGrant(GRANT.refreshToken))
    const e = w.tokens.add()
    for (let i = 0; i < GRANTED_LIMIT + 1; i += 1) await refreshRequest(w)
    assertToken(await tokenRequest(w, { clientId: client(1), secret: e.value }), SCOPE.pair)
  })
  row(sdk, GRANTED_ID, 'all grant types', 'the 30 are shared by every grant type of one client id: 30 client_credentials, then the 31st (any grant) is 429', async (w) => {
    const e = w.tokens.add()
    for (let i = 0; i < GRANTED_LIMIT; i += 1) assertToken(await tokenRequest(w, { clientId: client(1), secret: e.value }), SCOPE.pair)
    assertLimited(await tokenRequest(w, { clientId: client(1), secret: e.value }))
  })
  row(sdk, GRANTED_ID, 'refused never fill', '100 refused requests and 9 wrong secrets of one client id do not use its 30: 30 granted requests follow', async (w) => {
    const e = w.tokens.add()
    for (let i = 0; i < 100; i += 1) assert.equal(refusedNot429(await tokenRequest(w, { clientId: client(1), secret: e.value, grant: null })), true)
    for (let i = 0; i < WRONG_PER_KEY - 1; i += 1) assertError(await tokenRequest(w, { clientId: client(1), secret: FIXTURE.value() }), OAUTH_ERROR.invalidClient)
    for (let i = 0; i < GRANTED_LIMIT; i += 1) assertToken(await tokenRequest(w, { clientId: client(1), secret: e.value }), SCOPE.pair)
  })
  row(sdk, GRANTED_ID, '429 uncounted', 'the 429s of the 31st on are not counted: 30 granted at t0, 100 refused half a window later, then a window after t0 it is granted', async (w) => {
    const e = w.tokens.add()
    for (let i = 0; i < GRANTED_LIMIT; i += 1) await tokenRequest(w, { clientId: client(1), secret: e.value })
    w.clock.advance(RATE_LIMITS.windowMs / 2)
    for (let i = 0; i < 100; i += 1) assertLimited(await tokenRequest(w, { clientId: client(1), secret: e.value }))
    w.clock.advance(RATE_LIMITS.windowMs / 2)
    assertToken(await tokenRequest(w, { clientId: client(1), secret: e.value }), SCOPE.pair)
  })

  // ------------------------------------------------- requirement 13: OAuthTokenStore.onChainsRevoked
  const STORE_ID = 'SEC-F2-STORE'
  const E1 = FIXTURE.entryKey(1)
  const G = FIXTURE.firstGeneration
  const seed = async (s) => {
    await s.store.putRefresh(FIXTURE.digest(1), refreshRecord(E1, FIXTURE.chain(1), G))
    await s.store.putRefresh(FIXTURE.digest(2), refreshRecord(E1, FIXTURE.chain(2), G))
  }
  storeRow(sdk, STORE_ID, '13 revokeChain', 'revokeChain reports {chainId} synchronously, before the durable write is awaited', async (s) => {
    await seed(s)
    const seen = []
    s.store.onChainsRevoked((r) => seen.push(r))
    const pending = s.store.revokeChain(FIXTURE.chain(1))
    assert.deepEqual(seen, [{ chainId: FIXTURE.chain(1) }], 'not reported by the time revokeChain returned its promise')
    await pending
    assert.equal(s.store.getRefresh(FIXTURE.digest(1)), undefined)
  })
  storeRow(sdk, STORE_ID, '13 revokeEntryChains', 'revokeEntryChains reports {entryKey} synchronously', async (s) => {
    await seed(s)
    const seen = []
    s.store.onChainsRevoked((r) => seen.push(r))
    const pending = s.store.revokeEntryChains(E1)
    assert.ok(seen.some((r) => r.entryKey === E1), 'not reported by the time revokeEntryChains returned its promise')
    await pending
    assert.equal(s.store.getRefresh(FIXTURE.digest(2)), undefined)
  })
  storeRow(sdk, STORE_ID, '13 unsubscribe', 'the returned function unsubscribes: later revocations are not reported to that listener only', async (s) => {
    await seed(s)
    const kept = []
    const dropped = []
    s.store.onChainsRevoked((r) => kept.push(r))
    const off = s.store.onChainsRevoked((r) => dropped.push(r))
    assert.equal(typeof off, 'function')
    off()
    await s.store.revokeChain(FIXTURE.chain(1))
    assert.deepEqual(dropped, [])
    assert.equal(kept.length > 0, true)
  })
  storeRow(sdk, STORE_ID, '13 throwing listener', 'a listener that throws does not stop the revocation or the next listener', async (s) => {
    await seed(s)
    const seen = []
    s.store.onChainsRevoked(() => { throw new Error('fbtest: listener failure') })
    s.store.onChainsRevoked((r) => seen.push(r))
    await s.store.revokeChain(FIXTURE.chain(1))
    assert.equal(s.store.getRefresh(FIXTURE.digest(1)), undefined, 'the chain was not revoked')
    assert.deepEqual(seen, [{ chainId: FIXTURE.chain(1) }])
    assert.ok(s.store.getRefresh(FIXTURE.digest(2)), 'another chain was revoked')
  })
  storeRow(sdk, STORE_ID, '13 revokeEntry', 'revokeEntry reports the chains it revokes as {chainId}', async (s) => {
    await seed(s)
    const seen = []
    s.store.onChainsRevoked((r) => seen.push(r))
    await s.store.revokeEntry(E1, G + 1)
    const chains = seen.filter((r) => r.chainId !== undefined).map((r) => r.chainId).sort()
    assert.deepEqual([...new Set(chains)], [FIXTURE.chain(1), FIXTURE.chain(2)])
  })

  // ------------------------------------------------- requirement 14: the verifier's caller
  const digestOf = (value) => createHash('sha256').update(value).digest('hex')
  row(sdk, STORE_ID, '14 machine token', 'a client_credentials token verifies with expiresAt = issue time + 1 h and no chainId', async (w) => {
    const e = w.tokens.add()
    const issued = w.clock.now()
    const value = assertToken(await tokenRequest(w, { clientId: FIXTURE.id.agentA, secret: e.value }), SCOPE.pair)
    const caller = verify(w, value)
    assert.equal(caller.expiresAt, issued + LIFETIME.accessTokenMs)
    assert.equal(caller.chainId, undefined)
    assert.equal(caller.audience, audience(w))
  })
  row(sdk, STORE_ID, '14 chain token', 'a code- or refresh-grant access token verifies with its chainId and expiresAt = issuedAt + 1 h', async (w) => {
    const e = w.tokens.add()
    const value = `fbtest-chain-access-${'a'.repeat(32)}`
    w.store.putAccess(digestOf(value), { entryKey: e.entryKey, clientId: FIXTURE.cimd, audience: audience(w), generation: G, issuedAt: at(), chainId: FIXTURE.chain(1) })
    const caller = verify(w, value)
    assert.equal(caller.error, undefined, `the chain token did not verify: ${JSON.stringify(caller)}`)
    assert.equal(caller.chainId, FIXTURE.chain(1))
    assert.equal(caller.expiresAt, at() + LIFETIME.accessTokenMs)
  })
}
