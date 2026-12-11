/**
 * TF-DOOR: /api/agent/oauth/ticket restored on the tunnel door's route map (token-first item 2; ARCH §1, §3.3, §5).
 *
 * - doorRoutes({mcpHandler, tokenEndpoint, redemption}): Equivalence Partitioning on the map: exactly three paths
 *   (ticket, token, MCP; a plain Map, the lead 2026-12-11), the MCP handler handed over as given; the token route serves client_credentials only
 *   (another grant_type → 400 unsupported_grant_type).
 * - The ticket through that map: Decision Table T1–T6 in the requirement's order (status, OAuth error, whether the
 *   shared failure limiter counted it: perKeyPerWindow counted refusals make the next one 429; uncounted ones never
 *   do); T5's exact body, mcp_url = https://<Host>/api/agent/mcp = the QR's mcp, idempotent re-redeem, a clashing name;
 *   the issued access token verifies and client_credentials renews at the token route with resource = mcp_url.
 * - Not on DSH's own listener: in a wired DSH (connector-world) the token and MCP paths are served and the ticket path
 *   answers exactly as an unregistered path.
 * Level: integration over real parts (door-world.mjs); the wire row boots a real DSH.
 */
import assert from 'node:assert/strict'
import { BUDGET } from 'dsh-connector-test-helpers/connector-world/constants'
import { scenario } from 'dsh-connector-test-helpers/connector-world/world'
import { INVALID, assertError, assertLimited, assertToken, tokenRequest, verify } from '../oauth/cases.mjs'
import { FIXTURE as PAIRS_FIXTURE } from '../pairs/constants.mjs'
import { GRANT } from '../../mcp-schema/index.js'
import {
  CLIENT_AUTH, FAILURE_LIMIT, FIXTURE, HTTP, HTTP_STATUS, OAUTH_ERROR, PAIRING, PATHS, QR_V1, REDEEM, SCOPE, TOKEN_RESPONSE_HEADERS, WIRE, oauthUrls, tokenResponse,
} from './constants.mjs'
import { MCP_STAND_IN, doorWorld } from './door-world.mjs'
import { tokenValue } from './fakes.mjs'
import { qrModule } from './subject.mjs'

const ID = Object.freeze({ map: 'TF-DOOR-EP-01', dt: 'TF-DOOR-DT-01', st: 'TF-DOOR-ST-01', wire: 'TF-DOOR-UC-01' })
const T = { timeout: BUDGET.testMs }
/** The MCP URL every T5 answer must carry: the tunnel host's (= what the QR's mcp holds). */
const MCP_URL = 'https://' + QR_V1.tunnelHost + PATHS.mcp
/** The installed app's id shape: fbm- and 16 hex (fixture ids). */
const APP_ID = FIXTURE.agentId
const OTHER_APP_ID = FIXTURE.otherAgentId
const NOT_AN_AGENT_ID = FIXTURE.badIds[0][1]
/** RFC 6750 §3's challenge header (Node's lower-case name). */
const BEARER_HEADER = 'www-authenticate'

/** One ticket request as the app sends it (form client_id / client_secret, no Origin, Host = tunnel host). */
function ticket(w, { clientId, secret, headers = {} } = {}) {
  const form = new URLSearchParams()
  if (clientId !== undefined) form.set(REDEEM.clientId, clientId)
  if (secret !== undefined) form.set(REDEEM.clientSecret, secret)
  return w.send({ method: HTTP.post, path: PATHS.ticket, host: w.hostHeader(), headers: { [HTTP.contentType]: HTTP.form, ...headers }, body: form.toString() })
}
/** T5: 200, exactly K1's token fields + client_id, name, mcp_url, with the token response headers. Returns the body. */
function assertRedeemed(res, clientId, name = PAIRING.label) {
  assert.equal(res.status, HTTP_STATUS.ok, `expected 200, got ${res.status} ${res.text}`)
  for (const [header, value] of Object.entries(TOKEN_RESPONSE_HEADERS)) assert.equal(res.headers[header], value, 'header ' + header)
  assert.equal(typeof res.body?.access_token, 'string')
  assert.deepEqual(res.body, { ...tokenResponse({ accessToken: res.body.access_token, scope: SCOPE.full }), client_id: clientId, name, mcp_url: MCP_URL })
  return res.body
}
const assertInvalidClient = (res) => assertError(res, OAUTH_ERROR.invalidClient)
/** Counted: perKeyPerWindow refusals (each 401 invalid_client), then the next of the same caller is 429. */
async function assertCounted(refuse) {
  for (let i = 0; i < FAILURE_LIMIT.perKeyPerWindow; i += 1) assertInvalidClient(await refuse())
  assertLimited(await refuse())
}
/** Not counted: perKeyPerWindow + 1 in a row all give `check`'s answer, never 429. */
async function assertNotCounted(refuse, check) {
  for (let i = 0; i <= FAILURE_LIMIT.perKeyPerWindow; i += 1) check(await refuse())
}
const assertIdTaken = (res) => {
  assertError(res, OAUTH_ERROR.invalidGrant)
  assert.equal(res.body?.error_description, REDEEM.idTaken)
}

/** Registers the door rows through `counter` (../support/case-count.mjs). */
export function registerDoorCases(sdk, counter) {
  const row = (id, part, title, fn) => counter.caseTest(sdk, id, part, title, async (t) => fn(await doorWorld(t, sdk), t))
  /** An entry the owner exposed (a phone entry, unpaired). */
  const phoneEntry = async (w, label = 'fbtest phone') => {
    const made = await w.registry.create(label)
    // isPaired: the real pair store's view (the lead, 2026-12-11), as the settings route will hand it.
    assert.equal(await w.registry.expose(made.entryKey, made.value, (key) => w.pairs.store.pairOf(key) !== undefined), 'exposed', 'harness: expose did not answer exposed')
    return made
  }
  const pairOf = (w, entryKey) => w.pairs.store.pairOf(entryKey)

  // ---------------------------------------------------------------- the map
  row(ID.map, 'exactly three', 'doorRoutes answers a Map of exactly the ticket, token and MCP paths, each a function; the MCP path holds the given mcpHandler itself', async (w) => {
    assert.deepEqual([...w.routes.keys()].sort(), [PATHS.ticket, PATHS.token, PATHS.mcp].sort())
    for (const [p, handler] of w.routes) assert.equal(typeof handler, 'function', p)
    assert.equal(w.routes.get(PATHS.mcp), w.mcpHandler)
  })
  row(ID.map, 'MCP', 'a POST to the MCP path reaches the given handler (its own answer comes back)', async (w) => {
    const res = await w.send({ method: HTTP.post, path: PATHS.mcp, host: w.hostHeader(), headers: { [HTTP.contentType]: HTTP.jsonType }, body: '{}' })
    assert.deepEqual([res.status, res.text, w.mcpCalls.length], [MCP_STAND_IN.status, MCP_STAND_IN.body, 1])
  })
  for (const grant of [GRANT.authorizationCode, GRANT.refreshToken]) {
    row(ID.map, 'token: ' + grant, `the token path with grant_type ${grant} → 400 unsupported_grant_type (client_credentials only)`, async (w) => {
      const e = await phoneEntry(w)
      assertError(await tokenRequest(w, { auth: CLIENT_AUTH.post, clientId: APP_ID, secret: e.value, grant, extra: [['code', 'fbtest-code'], ['refresh_token', 'fbtest-refresh']] }), OAUTH_ERROR.unsupportedGrantType)
    })
  }

  // ---------------------------------------------------------------- T1: not counted
  row(ID.dt, 'T1 (no secret)', `client_id only → 401 invalid_client, not counted: ${FAILURE_LIMIT.perKeyPerWindow + 1} in a row are all 401; nothing paired`, async (w) => {
    const e = await phoneEntry(w)
    await assertNotCounted(() => ticket(w, { clientId: APP_ID }), assertInvalidClient)
    assert.equal(pairOf(w, e.entryKey), undefined)
  })
  row(ID.dt, 'T1 (no client_id)', `client_secret only → 401 invalid_client, not counted: ${FAILURE_LIMIT.perKeyPerWindow + 1} in a row are all 401; nothing paired`, async (w) => {
    const e = await phoneEntry(w)
    await assertNotCounted(() => ticket(w, { secret: e.value }), assertInvalidClient)
    assert.equal(pairOf(w, e.entryKey), undefined)
  })

  // ---------------------------------------------------------------- T2, T3: counted
  const COUNTED = Object.freeze([
    ['T2 (unknown secret)', async () => ({ clientId: APP_ID, secret: tokenValue() })],
    ['T2 (Off phone entry)', async (w) => {
      const e = await phoneEntry(w)
      assert.deepEqual(await w.tokens.save(w.tokens.doc.tokens.map((i) => (i.key === e.entryKey ? { ...i, enabled: false } : i))), { ok: true })
      return { clientId: APP_ID, secret: e.value, entryKey: e.entryKey }
    }],
    ['T2 (deleted phone entry)', async (w) => {
      const e = await phoneEntry(w)
      assert.deepEqual(await w.tokens.save(w.tokens.doc.tokens.filter((i) => i.key !== e.entryKey)), { ok: true })
      return { clientId: APP_ID, secret: e.value, entryKey: e.entryKey }
    }],
    ['T2 (not an agent id)', async (w) => {
      const e = await phoneEntry(w)
      return { clientId: NOT_AN_AGENT_ID, secret: e.value, entryKey: e.entryKey }
    }],
    ['T3 (never exposed)', async (w) => {
      const e = await w.registry.create('fbtest ordinary')
      return { clientId: APP_ID, secret: e.value, entryKey: e.entryKey }
    }],
  ])
  for (const [part, make] of COUNTED) {
    row(ID.dt, part, '401 invalid_client, counted: after perKeyPerWindow of them the next is 429; nothing paired', async (w) => {
      const { entryKey, ...request } = await make(w)
      const before = w.pairs.snapshot()
      await assertCounted(() => ticket(w, request))
      assert.deepEqual(w.pairs.snapshot(), before, 'a refused ticket changed the pairs')
      if (entryKey !== undefined) assert.equal(pairOf(w, entryKey), undefined)
    })
  }
  row(ID.dt, 'T3 (entry stays ordinary)', 'an ordinary entry refused at the ticket is still not a phone entry', async (w) => {
    const e = await w.registry.create('fbtest ordinary')
    assertInvalidClient(await ticket(w, { clientId: APP_ID, secret: e.value }))
    assert.notEqual(w.registry.get(e.entryKey)?.phone, true)
  })

  // ---------------------------------------------------------------- T4: id taken, not counted
  row(ID.dt, 'T4 (id held by another entry)', `another entry's pair holds the id: 400 invalid_grant id-taken, not counted (${FAILURE_LIMIT.perKeyPerWindow + 1} in a row, never 429); no pair made`, async (w) => {
    const other = await w.registry.create('fbtest other')
    assert.equal((await w.pairs.store.pair(other.entryKey, APP_ID, undefined, w.clock.now()))?.ok, true, 'harness: the other pair was not made')
    const e = await phoneEntry(w)
    const before = w.pairs.snapshot()
    await assertNotCounted(() => ticket(w, { clientId: APP_ID, secret: e.value }), assertIdTaken)
    assert.deepEqual(w.pairs.snapshot(), before)
    assert.equal(pairOf(w, e.entryKey), undefined)
  })

  // ---------------------------------------------------------------- T5: paired to this id
  row(ID.dt, 'T5 (unpaired → bound)', 'an exposed entry and the app\'s id → 200 {token fields, client_id, name: Fishball Mobile, mcp_url = https://<Host>/api/agent/mcp = the QR\'s mcp}; a machine pair; the access token verifies full scope for that id; client_credentials renews with resource = mcp_url', async (w) => {
    const e = await phoneEntry(w)
    const body = assertRedeemed(await ticket(w, { clientId: APP_ID, secret: e.value }), APP_ID)
    const qr = await (await qrModule(sdk)).pairingPayload({ mcpUrl: oauthUrls('https://' + QR_V1.tunnelHost).resource, token: e.value, dshName: FIXTURE.dshName })
    assert.equal(body.mcp_url, new URL(qr).searchParams.get(QR_V1.field.mcp), 'mcp_url is not the QR\'s mcp')
    const pair = pairOf(w, e.entryKey)
    assert.deepEqual([pair?.id, pair?.name, pair?.clientIdUrl, pair?.redirectUri], [APP_ID, PAIRING.label, undefined, undefined])
    const caller = verify(w, body.access_token)
    assert.deepEqual([caller.scope, caller.clientId, caller.entryKey, caller.audience], [SCOPE.full, APP_ID, e.entryKey, MCP_URL])
    const renewed = assertToken(await tokenRequest(w, { auth: CLIENT_AUTH.post, clientId: APP_ID, secret: e.value, resource: body.mcp_url }), SCOPE.full)
    assert.equal(verify(w, renewed).scope, SCOPE.full)
  })
  row(ID.st, 'T5 (again: retry / re-scan)', 'the same id again → 200 again with the same mcp_url and name, a new access token; still one pair', async (w) => {
    const e = await phoneEntry(w)
    const first = assertRedeemed(await ticket(w, { clientId: APP_ID, secret: e.value }), APP_ID)
    const again = assertRedeemed(await ticket(w, { clientId: APP_ID, secret: e.value }), APP_ID, first.name)
    assert.equal(again.mcp_url, first.mcp_url)
    assert.notEqual(again.access_token, first.access_token)
    assert.equal(w.pairs.store.list().filter((p) => p.entryKey === e.entryKey).length, 1)
  })
  row(ID.dt, 'T5 (name taken)', 'another pair already named "FISHBALL MOBILE": 200 with a generated name that is the pair\'s', async (w) => {
    const other = await w.registry.create('fbtest other')
    assert.equal((await w.pairs.store.pair(other.entryKey, FIXTURE.thirdAgentId, FIXTURE.nameClash, w.clock.now()))?.ok, true, 'harness: the clashing pair was not made')
    const e = await phoneEntry(w)
    const res = await ticket(w, { clientId: APP_ID, secret: e.value })
    const pair = pairOf(w, e.entryKey)
    assert.equal(pair?.id, APP_ID)
    assert.notEqual(pair.name.toLowerCase(), PAIRING.label.toLowerCase(), 'two agents share the name')
    assertRedeemed(res, APP_ID, pair.name)
  })

  // ---------------------------------------------------------------- T6: counted
  row(ID.dt, 'T6 (paired to another id)', 'bound to one id, then the token with another id → 401 invalid_client, counted; the pair unchanged', async (w) => {
    const e = await phoneEntry(w)
    assertRedeemed(await ticket(w, { clientId: APP_ID, secret: e.value }), APP_ID)
    await assertCounted(() => ticket(w, { clientId: OTHER_APP_ID, secret: e.value }))
    assert.equal(pairOf(w, e.entryKey)?.id, APP_ID)
  })
  row(ID.dt, 'T6 (page-bound)', 'an exposed entry bound from the approval page to the presented id → 401 invalid_client, counted; the pair unchanged', async (w) => {
    const e = await phoneEntry(w)
    const bound = await w.pairs.store.bindFromPage(e.entryKey, APP_ID, undefined, PAIRS_FIXTURE.client, w.clock.now())
    assert.equal(bound?.ok, true, 'harness: the page bind failed: ' + JSON.stringify(bound))
    const before = w.pairs.snapshot()
    await assertCounted(() => ticket(w, { clientId: APP_ID, secret: e.value }))
    assert.deepEqual(w.pairs.snapshot(), before)
  })
  row(ID.st, 'T5 → Off', 'paired, then the entry switched Off: the ticket is 401 and the access token issued before no longer verifies', async (w) => {
    const e = await phoneEntry(w)
    const body = assertRedeemed(await ticket(w, { clientId: APP_ID, secret: e.value }), APP_ID)
    assert.deepEqual(await w.tokens.save(w.tokens.doc.tokens.map((i) => (i.key === e.entryKey ? { ...i, enabled: false } : i))), { ok: true })
    assertInvalidClient(await ticket(w, { clientId: APP_ID, secret: e.value }))
    assert.deepEqual(verify(w, body.access_token), INVALID)
  })

  // ---------------------------------------------------------------- the gate in front
  row(ID.dt, 'Origin', 'a ticket request with an Origin header (a browser) → 403; nothing paired', async (w) => {
    const e = await phoneEntry(w)
    assert.equal((await ticket(w, { clientId: APP_ID, secret: e.value, headers: { [HTTP.origin]: FIXTURE.foreignOrigin } })).status, HTTP_STATUS.forbidden)
    assert.equal(pairOf(w, e.entryKey), undefined)
  })

  // ---------------------------------------------------------------- not on DSH's own listener
  counter.test(sdk, ID.wire, 'not on DSH', `a wired DSH serves ${PATHS.token} and ${PATHS.mcp} on its own listener but not ${PATHS.ticket}: the ticket path answers exactly as an unregistered path beside it`, T, async () => {
    const w = await scenario(sdk, 'token-first-door', { rowConfig: () => ({ approval: { port: 0 } }) })
    const post = (path, headers, body) => w.raw(HTTP.post, path, { headers, body })
    const form = { [HTTP.contentType]: HTTP.form }
    /** A bearer challenge (RFC 6750 §3), which only the MCP endpoint sends. */
    const challenged = (res) => /^Bearer\b/i.test(String(res.headers[BEARER_HEADER] ?? ''))
    const control = await post(WIRE.unregisteredPath, form, '')
    assert.equal(control.json?.error, undefined, 'harness: the unregistered control answers OAuth: ' + control.text)
    const token = await post(PATHS.token, form, '')
    assert.equal(typeof token.json?.error, 'string', 'no OAuth answer at the token path: ' + token.status + ' ' + token.text)
    const mcp = await post(PATHS.mcp, { [HTTP.contentType]: HTTP.jsonType, accept: WIRE.mcpAccept }, JSON.stringify(WIRE.mcpProbe))
    assert.equal(mcp.status, HTTP_STATUS.unauthorized, 'the MCP path without a bearer: ' + mcp.status + ' ' + mcp.text)
    assert.ok(challenged(mcp), 'the MCP path sent no bearer challenge')
    const ticketRes = await post(PATHS.ticket, form, new URLSearchParams({ [REDEEM.clientId]: APP_ID, [REDEEM.clientSecret]: tokenValue() }).toString())
    assert.deepEqual([ticketRes.status, ticketRes.json?.error, challenged(ticketRes)], [control.status, undefined, challenged(control)], 'the ticket path answers ' + ticketRes.status + ' ' + ticketRes.text)
  })
}
