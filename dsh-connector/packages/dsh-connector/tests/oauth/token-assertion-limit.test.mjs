/**
 * The token endpoint's per-address limit on requests authenticated with a client assertion
 * (private_key_jwt). Verifying one fetches an address the caller chose, so such requests share
 * RATE_LIMITS.tokenRequestsPerAddressPerWindow per remote address, whatever client id they name,
 * counted before the grant's handler runs. The handler here is a fake that counts its calls: one
 * call stands for one possible outside fetch. No network beyond 127.0.0.1.
 */
import assert from 'node:assert/strict'
import http from 'node:http'
import { fileURLToPath } from 'node:url'
import { caseTest, forEachVersion } from 'dsh-connector-test-helpers/cases'
import { importBound } from 'dsh-connector-test-helpers/sdk'
import { ASSERTION_TYPE } from '../support/private-key-jwt-fixtures.mjs'
import {
  FIXTURE, GRANT, HTTP_METHOD, HTTP_STATUS, HTTP_WIRE, OAUTH_ERROR, OAUTH_ERROR_STATUS, PATHS, RATE_LIMITS, TIME_UNIT, oauthUrls,
} from './constants.mjs'
import { FakePairStore, FakeTokenRegistry, fakeClock, recordingLogger } from './fakes.mjs'

const ENDPOINT_FILE = fileURLToPath(new URL('../../src/mcp/oauth/token-endpoint.js', import.meta.url))
const LIMITER_FILE = fileURLToPath(new URL('../../src/mcp/oauth/failure-limiter.js', import.meta.url))
const ID = 'ASSERTION-LIMIT'
const LIMIT = RATE_LIMITS.tokenRequestsPerAddressPerWindow
const WINDOW_MS = RATE_LIMITS.windowMs
const OVERSHOOT = 20
const LISTEN_HOST = '127.0.0.1'
/** The header the test's `addressOf` reads the caller's address from. */
const ADDRESS_HEADER = 'x-fbtest-address'
const ADDRESS = Object.freeze({ a: '192.0.2.1', b: '192.0.2.2' })
const TRUSTED = 'https://trusted.example/cimd.json'
const REFUSED = OAUTH_ERROR_STATUS[OAUTH_ERROR.invalidClient]
const LIMITED = OAUTH_ERROR_STATUS[OAUTH_ERROR.temporarilyUnavailable]
const GRANTED_ANSWER = Object.freeze({ ok: true, body: Object.freeze({ access_token: 'fbtest-access' }) })
/** Uncounted by FAILURE_LIMIT, so only the limit under test can be what stops the handler. */
const REFUSED_ANSWER = Object.freeze({ ok: false, error: OAUTH_ERROR.invalidClient, countedFailure: false })
const stranger = (n) => `https://stranger-${n}.example/cimd.json`

/** The real endpoint on a loopback server, with a fake authorization_code grant. */
async function world(t, version) {
  const { createTokenEndpoint } = await importBound(version, ENDPOINT_FILE)
  const { createFailureLimiter } = await importBound(version, LIMITER_FILE)
  const clock = fakeClock()
  const tokens = new FakeTokenRegistry()
  const endpoint = createTokenEndpoint({
    gate: { check: () => ({ pass: true }) }, failureLimiter: createFailureLimiter(), tokenStore: { putAccess() {} },
    tokenRegistry: tokens, pairStore: new FakePairStore(), secure: false, approvalOrigin: (_req, origin) => origin,
    now: clock.now, logger: recordingLogger(), addressOf: (req) => req.headers[ADDRESS_HEADER],
  })
  const w = { clock, tokens, handled: 0, answered: 0, grants: new Set([TRUSTED]), hold: undefined }
  endpoint.register({
    grantType: GRANT.authorizationCode,
    async handle(_form, ctx) {
      w.handled += 1
      await w.hold
      return w.grants.has(ctx.client.clientId) ? GRANTED_ANSWER : REFUSED_ANSWER
    },
  })
  const server = http.createServer(endpoint.handleToken)
  await new Promise((resolve) => server.listen(0, LISTEN_HOST, resolve))
  t.after(() => new Promise((resolve) => { server.closeAllConnections(); server.close(resolve) }))
  w.origin = `http://${LISTEN_HOST}:${server.address().port}`
  w.post = async (form, address = ADDRESS.a) => {
    const res = await fetch(w.origin + PATHS.token, {
      method: HTTP_METHOD.post, headers: { [HTTP_WIRE.contentType]: HTTP_WIRE.form, [ADDRESS_HEADER]: address }, body: new URLSearchParams(form),
    })
    const body = await res.json()
    w.answered += 1
    return { status: res.status, error: body.error, retryAfter: res.headers.get(RATE_LIMITS.retryAfterHeader) }
  }
  const code = (clientId) => ({ grant_type: GRANT.authorizationCode, code: 'x', ...(clientId === undefined ? {} : { client_id: clientId }) })
  w.assertion = (clientId, address) => w.post({ ...code(clientId), client_assertion_type: ASSERTION_TYPE, client_assertion: 'e30.e30.c2ln' }, address)
  w.publicClient = (clientId, address) => w.post(code(clientId), address)
  /** `count` refused assertion requests of `address`, every one of which reaches the handler. */
  w.fill = async (count = LIMIT, { clientIdOf = stranger, address = ADDRESS.a } = {}) => {
    const before = w.handled
    for (let n = 0; n < count; n += 1) assert.equal((await w.assertion(clientIdOf(n), address)).status, REFUSED, `fill request ${n + 1}`)
    assert.equal(w.handled - before, count, 'every request within the limit reaches the handler')
  }
  /** The next assertion request is 429 with `retryAfterMs` left, and never reaches the handler. */
  w.assertLimited = async (clientId, retryAfterMs = WINDOW_MS, address = ADDRESS.a) => {
    const before = w.handled
    const res = await w.assertion(clientId, address)
    assert.deepEqual(res, { status: LIMITED, error: OAUTH_ERROR.temporarilyUnavailable, retryAfter: String(Math.ceil(retryAfterMs / TIME_UNIT.msPerSecond)) })
    assert.equal(w.handled - before, 0, 'the handler ran for a request over the limit')
  }
  return w
}

export function registerAssertionLimitCases(version) {
  const row = (part, title, fn) => caseTest(version, ID, part, title, async (t) => fn(await world(t, version)))

  row('1 boundary, many ids', `requests 1–${LIMIT} under different client ids are handled; ${LIMIT + 1} is 429 with Retry-After and is not`, async (w) => {
    await w.fill()
    await w.assertLimited(stranger(LIMIT))
  })
  row('2 boundary, one id', `one client id refused ${LIMIT} times is not exempt: ${LIMIT + 1} is 429 and not handled`, async (w) => {
    await w.fill(LIMIT, { clientIdOf: () => stranger(0) })
    await w.assertLimited(stranger(0))
  })
  row('3 per address', 'a full address does not limit another one', async (w) => {
    await w.fill()
    await w.assertLimited(stranger(0))
    assert.equal((await w.assertion(stranger(0), ADDRESS.b)).status, REFUSED)
  })
  row('4 window', 'still limited 1 ms before the window ends, free when it ends; the 429s in between were not counted', async (w) => {
    await w.fill()
    w.clock.advance(WINDOW_MS / 2)
    for (let n = 0; n < LIMIT; n += 1) await w.assertLimited(stranger(n), WINDOW_MS / 2)
    w.clock.advance(WINDOW_MS / 2 - 1)
    await w.assertLimited(stranger(0), 1)
    w.clock.advance(1)
    await w.fill(1)
  })
  row('5 exempt', 'a client id already granted with an assertion still succeeds while the address is full, in a later window too', async (w) => {
    assert.equal((await w.assertion(TRUSTED)).status, HTTP_STATUS.ok)
    w.clock.advance(WINDOW_MS)
    await w.fill()
    await w.assertLimited(stranger(0))
    assert.equal((await w.assertion(TRUSTED)).status, HTTP_STATUS.ok)
    await w.assertLimited(stranger(0))
  })
  row('6 not exempt', 'a client id granted only without an assertion, and a request naming no client id, are limited', async (w) => {
    w.grants.add(undefined)
    assert.equal((await w.publicClient(TRUSTED)).status, HTTP_STATUS.ok)
    assert.equal((await w.assertion(undefined)).status, HTTP_STATUS.ok)
    w.clock.advance(WINDOW_MS)
    await w.fill()
    await w.assertLimited(TRUSTED)
    await w.assertLimited(undefined)
  })
  row('7 no assertion, not blocked', 'client_credentials and a public client still succeed while the assertion limit is full', async (w) => {
    await w.fill()
    await w.assertLimited(stranger(0))
    const { value } = w.tokens.add()
    const machine = await w.post({
      grant_type: GRANT.clientCredentials, client_id: FIXTURE.id.agentA, client_secret: value, resource: oauthUrls(w.origin).resource,
    })
    assert.equal(machine.status, HTTP_STATUS.ok)
    assert.equal((await w.publicClient(TRUSTED)).status, HTTP_STATUS.ok)
  })
  row('8 no assertion, not counted', `${LIMIT} public-client requests leave the whole assertion limit free`, async (w) => {
    for (let n = 0; n < LIMIT; n += 1) {
      w.grants.add(stranger(n))
      assert.equal((await w.publicClient(stranger(n))).status, HTTP_STATUS.ok)
    }
    w.grants.clear()
    await w.fill()
    await w.assertLimited(stranger(0))
  })
  row('9 parallel', `${LIMIT + OVERSHOOT} parallel requests under different client ids: exactly ${LIMIT} reach the handler`, async (w) => {
    let release
    w.hold = new Promise((resolve) => { release = resolve })
    const total = LIMIT + OVERSHOOT
    const sent = Array.from({ length: total }, (_, n) => w.assertion(stranger(n)))
    // Every request is either held in the handler or already answered before any is released.
    while (w.handled + w.answered < total) await new Promise((resolve) => setImmediate(resolve))
    release()
    const statuses = (await Promise.all(sent)).map((res) => res.status)
    assert.equal(w.handled, LIMIT, 'handler calls')
    assert.equal(statuses.filter((status) => status === LIMITED).length, OVERSHOOT)
  })
}

forEachVersion(registerAssertionLimitCases)
