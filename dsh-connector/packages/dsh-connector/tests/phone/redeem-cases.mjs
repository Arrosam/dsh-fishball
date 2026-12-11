/**
 * PHONE-REDEEM: the QR redemption (createPhoneRedemption) inside the token-endpoint pipeline (redeem-world.mjs mounts
 * it on the harness's own server over a faked registry; DSH does not serve the ticket route, R7; token-first item 2
 * puts it on the tunnel door's route map over the real registry: door-routes-cases.mjs). The
 * lead, 2026-12-11 (R9): an id another pair holds is invalid_grant id-taken, not counted (rule 7) (design §5.1, §5.3, §6.1; task
 * brief C). Decision Table (one test per rule: gate, client authentication, which entry, paired to
 * whom), State Transition of the phone entry (unpaired → paired to id → refused for another id →
 * Off / Deleted), Boundary Value Analysis on the agent id (1 and 64 characters, 65 refused) and on
 * the failure limit (perKeyPerWindow refusals, the next is 429). Level: integration over the real
 * token endpoint pipeline, gate, verifier, token store and pair store (redeem-world.mjs).
 */
import assert from 'node:assert/strict'
import { caseTest } from 'dsh-connector-test-helpers/cases'
import { INVALID, assertError, assertLimited, assertToken, shape, tokenRequest, verify } from '../oauth/cases.mjs'
import {
  CLIENT_AUTH, FAILURE_LIMIT, FIXTURE, HTTP, HTTP_STATUS, OAUTH_ERROR, OAUTH_METADATA, PAIRING, PATHS, REDEEM, SCOPE, TOKEN_RESPONSE_HEADERS, oauthUrls, tokenResponse,
} from './constants.mjs'
import { tokenValue } from './fakes.mjs'
import { redeemWorld } from './redeem-world.mjs'

const ID = Object.freeze({ dt: 'PHONE-REDEEM-DT-01', st: 'PHONE-REDEEM-ST-01', bva: 'PHONE-REDEEM-BVA-01', ep: 'PHONE-REDEEM-EP-01' })
const AUTH = Object.freeze({ post: 'post', basic: 'basic', idOnly: 'id-only' })
/** Fixture: the FailureLimiter key a direct handle() passes (the handler does not read it). */
const REDEEM_FAILURE_KEY = 'fbtest-failure-key'

/** One redemption request (form, client_secret_post by default) under `host`. */
function redeem(w, { clientId, secret, auth = AUTH.post, host, method = HTTP.post, headers = {} } = {}) {
  const form = new URLSearchParams()
  const sent = { [HTTP.contentType]: HTTP.form, ...headers }
  if (auth === AUTH.basic) sent[HTTP.authorization] = `${REDEEM.basic} ${Buffer.from(`${encodeURIComponent(clientId)}${HTTP.basicSeparator}${encodeURIComponent(secret)}`).toString('base64')}`
  else {
    if (clientId !== undefined) form.set(REDEEM.clientId, clientId)
    if (auth === AUTH.post && secret !== undefined) form.set(REDEEM.clientSecret, secret)
  }
  return w.send({ method, path: PATHS.ticket, host: w.hostHeader(host), headers: sent, body: method === HTTP.post ? form.toString() : undefined })
}

/** A 200 redemption: K1's token fields plus client_id, name, mcp_url (this Host's MCP URL), no-store. Returns the body. */
function assertRedeemed(w, res, clientId, { host, name = PAIRING.label } = {}) {
  assert.equal(res.status, HTTP_STATUS.ok, `expected 200, got ${res.status} ${res.text}`)
  for (const [header, value] of Object.entries(TOKEN_RESPONSE_HEADERS)) assert.equal(res.headers[header], value, 'header ' + header)
  assert.equal(typeof res.body?.access_token, 'string')
  assert.deepEqual(res.body, { ...tokenResponse({ accessToken: res.body.access_token, scope: SCOPE.full }), client_id: clientId, name, mcp_url: w.origin(host) + PATHS.mcp })
  return res.body
}
const assertInvalidClient = (res) => assertError(res, OAUTH_ERROR.invalidClient)

/** The entry's pair now: bound to `clientId` as a machine pair (no page client, no redirect). */
function assertMachinePair(w, entryKey, clientId) {
  const pair = w.pairs.store.pairOf(entryKey)
  assert.equal(pair?.id, clientId, 'the entry is not paired to ' + clientId)
  assert.equal(pair.clientIdUrl, undefined, 'a page-bound pair (clientIdUrl)')
  assert.equal(pair.redirectUri, undefined, 'a page-bound pair (redirectUri)')
  return pair
}

/** `count` refusals of one kind; then the next request of the same (address, id) is 429 if they counted. */
async function assertCounted(w, refuse) {
  for (let i = 0; i < FAILURE_LIMIT.perKeyPerWindow; i += 1) assertInvalidClient(await refuse())
  assertLimited(await refuse())
}

export function registerRedeemCases(sdk) {
  const row = (id, part, title, fn) => caseTest(sdk, id, part, title, async (t) => fn(await redeemWorld(t, sdk), t))
  /** An unpaired phone entry. */
  const phoneEntry = (w) => w.tokens.add({ phone: true })

  // ---- gate ----
  row(ID.dt, '1 (method)', 'GET → 405 with Allow: POST; the entry stays unpaired', async (w) => {
    const e = phoneEntry(w)
    const res = await redeem(w, { method: HTTP.get, clientId: FIXTURE.agentId, secret: e.value })
    assert.equal(res.status, HTTP_STATUS.methodNotAllowed)
    assert.equal(res.headers[HTTP.allow], HTTP.post)
    assert.equal(w.pairs.store.pairOf(e.entryKey), undefined)
  })
  row(ID.dt, '2 (Origin)', 'any Origin header → 403; nothing paired', async (w) => {
    const e = phoneEntry(w)
    const res = await redeem(w, { clientId: FIXTURE.agentId, secret: e.value, headers: { [HTTP.origin]: FIXTURE.foreignOrigin } })
    assert.equal(res.status, HTTP_STATUS.forbidden)
    assert.equal(w.pairs.store.pairOf(e.entryKey), undefined)
  })
  row(ID.dt, '3 (untrusted Host)', 'a Host outside loopback, the bind address and --trusted-host → 403; nothing paired', async (w) => {
    const e = phoneEntry(w)
    const res = await redeem(w, { clientId: FIXTURE.agentId, secret: e.value, host: FIXTURE.untrustedHost })
    assert.equal(res.status, HTTP_STATUS.forbidden)
    assert.equal(w.pairs.store.pairOf(e.entryKey), undefined)
  })

  // ---- client authentication ----
  row(ID.dt, '4 (no secret)', `no client_secret → 401 invalid_client, not counted: ${FAILURE_LIMIT.perKeyPerWindow + 1} in a row are all 401`, async (w) => {
    phoneEntry(w)
    for (let i = 0; i <= FAILURE_LIMIT.perKeyPerWindow; i += 1) assertInvalidClient(await redeem(w, { auth: AUTH.idOnly, clientId: FIXTURE.agentId }))
  })

  // ---- success ----
  row(ID.dt, '5 (unpaired phone entry)', 'valid phone token + agent id → 200 {token fields, client_id, name: Fishball Mobile, mcp_url}; a machine pair; the access token is full scope; client_credentials keeps working with full scope', async (w) => {
    const e = phoneEntry(w)
    const body = assertRedeemed(w, await redeem(w, { clientId: FIXTURE.agentId, secret: e.value }), FIXTURE.agentId)
    const pair = assertMachinePair(w, e.entryKey, FIXTURE.agentId)
    assert.equal(pair.name, PAIRING.label)
    const caller = verify(w, body.access_token)
    assert.equal(caller.scope, SCOPE.full, 'the redeemed access token is not full scope: ' + JSON.stringify(caller))
    assert.equal(caller.clientId, FIXTURE.agentId)
    assert.equal(caller.entryKey, e.entryKey)
    assert.equal(caller.audience, oauthUrls(w.origin()).resource)
    const renewed = assertToken(await tokenRequest(w, { clientId: FIXTURE.agentId, secret: e.value }), SCOPE.full)
    assert.equal(verify(w, renewed).scope, SCOPE.full)
  })
  row(ID.dt, '5 (Basic)', 'the same with HTTP Basic client authentication → 200', async (w) => {
    const e = phoneEntry(w)
    assertRedeemed(w, await redeem(w, { auth: AUTH.basic, clientId: FIXTURE.agentId, secret: e.value }), FIXTURE.agentId)
    assertMachinePair(w, e.entryKey, FIXTURE.agentId)
  })
  row(ID.dt, '5 (trusted tunnel host)', 'through a trusted public host: mcp_url is https://<Host>/api/agent/mcp and the token\'s audience is that URL', async (w) => {
    const e = phoneEntry(w)
    const body = assertRedeemed(w, await redeem(w, { clientId: FIXTURE.agentId, secret: e.value, host: FIXTURE.trustedHost }), FIXTURE.agentId, { host: FIXTURE.trustedHost })
    assert.equal(verify(w, body.access_token, w.clock.now(), FIXTURE.trustedHost).scope, SCOPE.full)
  })
  row(ID.dt, '5 (name taken)', 'another pair already named "fishball mobile" (any case): still 200, a generated name that is the pair\'s', async (w) => {
    const other = w.tokens.add()
    const taken = await w.pairs.store.pair(other.entryKey, FIXTURE.thirdAgentId, FIXTURE.nameClash, w.clock.now())
    assert.equal(taken?.ok, true, 'harness: the clashing pair was not made')
    const e = phoneEntry(w)
    const res = await redeem(w, { clientId: FIXTURE.agentId, secret: e.value })
    const pair = assertMachinePair(w, e.entryKey, FIXTURE.agentId)
    assert.notEqual(pair.name.toLowerCase(), PAIRING.label.toLowerCase(), 'two agents share the name')
    assertRedeemed(w, res, FIXTURE.agentId, { name: pair.name })
  })
  for (const [part, id] of FIXTURE.edgeIds) {
    row(ID.bva, `id ${part}`, `an agent id of ${id.length} character(s) is accepted`, async (w) => {
      const e = phoneEntry(w)
      assertRedeemed(w, await redeem(w, { clientId: id, secret: e.value }), id)
    })
  }

  // ---- state transitions of the phone entry ----
  row(ID.st, 'paired → same id', 'the same id again → 200 again (idempotent), the same name, a new access token; still one pair', async (w) => {
    const e = phoneEntry(w)
    const first = assertRedeemed(w, await redeem(w, { clientId: FIXTURE.agentId, secret: e.value }), FIXTURE.agentId)
    const again = assertRedeemed(w, await redeem(w, { clientId: FIXTURE.agentId, secret: e.value }), FIXTURE.agentId, { name: first.name })
    assert.notEqual(again.access_token, first.access_token)
    assert.equal(w.pairs.store.list().filter((p) => p.entryKey === e.entryKey).length, 1)
  })
  row(ID.st, 'paired → another id', 'the token with another id after pairing → 401 invalid_client, counted; the pair is unchanged', async (w) => {
    const e = phoneEntry(w)
    assertRedeemed(w, await redeem(w, { clientId: FIXTURE.agentId, secret: e.value }), FIXTURE.agentId)
    await assertCounted(w, () => redeem(w, { clientId: FIXTURE.otherAgentId, secret: e.value }))
    assertMachinePair(w, e.entryKey, FIXTURE.agentId)
  })
  row(ID.st, 'paired → Off', 'Off: the redemption is 401 and the access tokens issued before are refused', async (w) => {
    const e = phoneEntry(w)
    const body = assertRedeemed(w, await redeem(w, { clientId: FIXTURE.agentId, secret: e.value }), FIXTURE.agentId)
    w.tokens.disable(e.entryKey)
    assertInvalidClient(await redeem(w, { clientId: FIXTURE.agentId, secret: e.value }))
    assert.deepEqual(verify(w, body.access_token), INVALID, 'a revoked access token still verifies')
  })
  row(ID.st, 'unpaired → Off', 'an Off phone entry never scanned: 401; nothing paired', async (w) => {
    const e = phoneEntry(w)
    w.tokens.disable(e.entryKey)
    assertInvalidClient(await redeem(w, { clientId: FIXTURE.agentId, secret: e.value }))
    assert.equal(w.pairs.store.pairOf(e.entryKey), undefined)
  })
  row(ID.st, 'Deleted', 'a deleted phone entry: 401', async (w) => {
    const e = phoneEntry(w)
    assertRedeemed(w, await redeem(w, { clientId: FIXTURE.agentId, secret: e.value }), FIXTURE.agentId)
    w.tokens.remove(e.entryKey)
    assertInvalidClient(await redeem(w, { clientId: FIXTURE.agentId, secret: e.value }))
  })

  // ---- refusals: one answer for all, counted ----
  /** The refused credentials (the entry is not a phone entry, or the token matches no entry). */
  const CREDENTIAL_REFUSALS = Object.freeze([
    ['non-phone entry', (w) => ({ clientId: FIXTURE.agentId, secret: w.tokens.add().value })],
    ['hosted entry', (w) => ({ clientId: FIXTURE.agentId, secret: w.tokens.add({ hosted: true }).value })],
    ['unknown token', () => ({ clientId: FIXTURE.agentId, secret: tokenValue() })],
  ])
  const REFUSALS = Object.freeze([
    ...CREDENTIAL_REFUSALS,
    ...FIXTURE.badIds.map(([part, id]) => [`invalid id (${part})`, (w) => ({ clientId: id, secret: phoneEntry(w).value })]),
  ])
  for (const [part, make] of REFUSALS) {
    row(ID.dt, `6 (${part})`, '401 invalid_client, counted toward the failure limit (the next after perKeyPerWindow is 429 with Retry-After); no pair is made', async (w) => {
      const request = await make(w)
      const before = w.pairs.snapshot()
      await assertCounted(w, () => redeem(w, request))
      assert.deepEqual(w.pairs.snapshot(), before, 'a refused redemption changed the pairs')
    })
  }
  row(ID.dt, '6 (indistinguishable)', 'every refusal kind answers the same status, body and headers (only Date may differ)', async (w) => {
    const e = phoneEntry(w)
    assertRedeemed(w, await redeem(w, { clientId: FIXTURE.thirdAgentId, secret: e.value }), FIXTURE.thirdAgentId)
    const answers = [await redeem(w, { clientId: FIXTURE.otherAgentId, secret: e.value })]
    for (const [, make] of REFUSALS) answers.push(await redeem(w, await make(w)))
    const [first, ...rest] = answers.map(shape)
    assertInvalidClient(answers[0])
    for (const s of rest) assert.deepEqual(s, first)
  })

  // ---- rule 7: the id is held by another pair (R9: invalid_grant id-taken, not counted) ----
  /** A phone entry's request for FIXTURE.agentId while another entry's pair holds that id. */
  const takenId = async (w) => {
    const other = w.tokens.add()
    const bound = await w.pairs.store.pair(other.entryKey, FIXTURE.agentId, undefined, w.clock.now())
    assert.equal(bound?.ok, true, 'harness: the other pair was not made')
    return { clientId: FIXTURE.agentId, secret: phoneEntry(w).value }
  }
  const assertIdTaken = (res) => {
    assertError(res, OAUTH_ERROR.invalidGrant)
    assert.equal(res.body?.error_description, REDEEM.idTaken)
  }
  row(ID.dt, '7 (id bound to another entry)', `400 invalid_grant, error_description id-taken, not counted: ${FAILURE_LIMIT.perKeyPerWindow + 1} in a row are all id-taken (never 429); no pair is made`, async (w) => {
    const request = await takenId(w)
    const before = w.pairs.snapshot()
    for (let i = 0; i <= FAILURE_LIMIT.perKeyPerWindow; i += 1) assertIdTaken(await redeem(w, request))
    assert.deepEqual(w.pairs.snapshot(), before, 'an id-taken refusal changed the pairs')
  })
  /** One direct handle() of the redemption (the K1 GrantContext, client_secret_post). */
  const handle = (w, { clientId, secret }) => w.redemption.handle(
    Object.freeze(Object.assign(Object.create(null), { [REDEEM.clientId]: clientId, [REDEEM.clientSecret]: secret })),
    { origin: w.origin(), client: { method: CLIENT_AUTH.post, clientId, secret }, failureKey: REDEEM_FAILURE_KEY, now: w.clock.now() },
  )
  row(ID.dt, '7 (handle: id taken)', 'handle(form, ctx) for an id another pair holds → exactly {ok: false, error: invalid_grant, countedFailure: false, description: id-taken}', async (w) => {
    assert.deepEqual({ ...(await handle(w, await takenId(w))) }, { ok: false, error: OAUTH_ERROR.invalidGrant, countedFailure: false, description: REDEEM.idTaken })
  })
  for (const [part, make] of [...CREDENTIAL_REFUSALS, ['paired to another id', async (w) => {
    const e = phoneEntry(w)
    assertRedeemed(w, await redeem(w, { clientId: FIXTURE.thirdAgentId, secret: e.value }), FIXTURE.thirdAgentId)
    return { clientId: FIXTURE.agentId, secret: e.value }
  }]]) {
    row(ID.dt, `6 (handle: ${part})`, 'handle(form, ctx) → {ok: false, error: invalid_client, countedFailure: true} (other credential failures stay counted)', async (w) => {
      const answer = await handle(w, await make(w))
      assert.deepEqual([answer?.ok, answer?.error, answer?.countedFailure], [false, OAUTH_ERROR.invalidClient, true])
    })
  }

  // ---- not advertised, not logged ----
  row(ID.ep, 'metadata', 'authorization-server metadata: grant_types_supported unchanged; no value names the ticket path', async (w) => {
    const res = await w.send({ method: HTTP.get, path: PATHS.authorizationServerPrefix + PATHS.issuer, host: w.hostHeader() })
    assert.equal(res.status, HTTP_STATUS.ok)
    assert.deepEqual(res.body.grant_types_supported, [...OAUTH_METADATA.authorizationServer.grant_types_supported])
    assert.ok(!res.text.includes(PATHS.ticket), 'the metadata names the ticket path')
  })
  row(ID.ep, 'logs', 'no log line carries the token, the agent id or the access token', async (w) => {
    const e = phoneEntry(w)
    const body = assertRedeemed(w, await redeem(w, { clientId: FIXTURE.agentId, secret: e.value }), FIXTURE.agentId)
    assertInvalidClient(await redeem(w, { clientId: FIXTURE.otherAgentId, secret: e.value }))
    for (const secret of [e.value, FIXTURE.agentId, FIXTURE.otherAgentId, body.access_token]) assert.deepEqual(w.logger.lines.filter((l) => l.includes(secret)), [], 'logged: ' + secret)
  })
}
