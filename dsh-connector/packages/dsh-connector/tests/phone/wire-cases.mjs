/**
 * PHONE-WIRE: the phone pieces wired in a real DSH (connector-world, one boot per SDK): the state route's phone
 * block and phone marker, the owner-only Pair phone route, and the redemption route registered on DSH's listener
 * (design §4.2 steps 1–4, §5.3; task brief C, D). Use Case (the pairing flow end to end, as the curl acceptance
 * does) plus the route's registration and owner-only refusal. The Public MCP URL host is one of the world's
 * --trusted-host names; the credentials file does not exist, so the tunnel fails before spawning anything.
 */
import assert from 'node:assert/strict'
import test from 'node:test'
import { caseName } from 'dsh-connector-test-helpers/cases'
import { BUDGET, HTTP as WORLD_HTTP, K1, SURFACE } from 'dsh-connector-test-helpers/connector-world/constants'
import { scenario } from 'dsh-connector-test-helpers/connector-world/world'
import { until } from 'dsh-connector-test-helpers/wait'
import { FIXTURE, HTTP, HTTP_STATUS, PAIR_ROUTE, PAIRING, PATHS, PHONE_SETTINGS, REDEEM, SCOPE, TUNNEL_REASON, TUNNEL_STATE, WIRE } from './constants.mjs'

const ID = 'PHONE-WIRE-UC-01'
const T = { timeout: BUDGET.testMs }
let counter = 0
const freshId = () => `${FIXTURE.agentId}-${process.pid}-${++counter}`

const world = (sdk) => scenario(sdk, WIRE.scenario, {
  rowConfig: () => ({ approval: { port: 0 }, [PHONE_SETTINGS.section]: { publicMcpUrl: WIRE.publicMcpUrl, tunnelCredentialsFile: WIRE.missingCredentials } }),
})
const stateOf = async (w) => (await w.owner(HTTP.get, SURFACE.route.state)).json
/** Pair phone as the owner's page presses it; answers the route's JSON and the token in its payload. */
async function pairPhone(w) {
  const answer = await w.owner(HTTP.post, PAIR_ROUTE.path, {})
  assert.equal(answer.status, PAIR_ROUTE.ok, 'pair: ' + answer.text)
  assert.match(answer.headers.get(HTTP.cacheControl) ?? '', HTTP.noStore)
  return { ...answer.json, token: new URL(answer.json.payload).searchParams.get(WIRE.tokenParam) }
}
/** The phone's redemption, through the public host. */
const redeem = (w, clientId, secret, method = HTTP.post) => w.raw(method, PATHS.ticket, {
  hostHeader: WIRE.host,
  headers: { [HTTP.contentType]: HTTP.form },
  body: method === HTTP.post ? new URLSearchParams({ [REDEEM.clientId]: clientId, [REDEEM.clientSecret]: secret }).toString() : undefined,
})

export function registerWireCases(sdk) {
  const row = (part, title, fn) => test(caseName(sdk, ID, part, title), T, fn)
  row('state', 'the state route carries the phone block: the URL, its trusted host, credentials set, ready', async () => {
    const w = await world(sdk)
    const phone = (await stateOf(w))[PHONE_SETTINGS.stateKey]
    assert.deepEqual([phone?.publicMcpUrl, phone?.valid, phone?.host, phone?.trusted, phone?.credentialsSet, phone?.ready, phone?.reason], [WIRE.publicMcpUrl, true, WIRE.host, true, true, true, null], JSON.stringify(phone))
  })
  row('main', 'Pair phone → a Fishball Mobile phone entry and a fishball:// payload for this URL → the phone redeems through the public host → 200 with mcp_url of that host; the entry is paired; the access token is accepted at the MCP endpoint; the tunnel is wanted (failed: credentials unreadable, nothing spawned)', async () => {
    const w = await world(sdk)
    const made = await pairPhone(w)
    assert.deepEqual([made.ok, made.label, made.host], [true, PAIRING.label, WIRE.host])
    assert.ok(made.payload.startsWith(PAIRING.payload({ mcpUrl: WIRE.publicMcpUrl, token: '', dshName: '' }).split('&t=')[0]), made.payload)
    assert.ok(made.svg.startsWith(PAIRING.svgStart))
    const listed = (await stateOf(w)).entries.find((e) => e.key === made.entryKey)
    assert.deepEqual([listed?.[PHONE_SETTINGS.entryKey], listed?.paired, listed?.label], [true, false, PAIRING.label])
    const id = freshId()
    const res = await redeem(w, id, made.token)
    assert.equal(res.status, HTTP_STATUS.ok, res.text)
    assert.deepEqual([res.json.client_id, res.json.scope, res.json.mcp_url], [id, SCOPE.full, WIRE.publicMcpUrl])
    assert.ok(await until(async () => (await stateOf(w)).entries.find((e) => e.key === made.entryKey)?.paired === true, BUDGET.readyMs, BUDGET.pollMs), 'the entry never showed paired')
    const mcp = await w.raw(HTTP.post, PATHS.mcp, {
      hostHeader: WIRE.host,
      headers: { [HTTP.contentType]: HTTP.jsonType, accept: WIRE.mcpAccept, [HTTP.authorization]: `${REDEEM.bearer} ${res.json.access_token}` },
      body: JSON.stringify(WIRE.mcpProbe),
    })
    assert.ok(![HTTP_STATUS.unauthorized, HTTP_STATUS.forbidden].includes(mcp.status), 'the MCP endpoint refused the redeemed token: ' + mcp.status + ' ' + mcp.text)
    const again = await redeem(w, freshId(), made.token)
    assert.equal(again.status, HTTP_STATUS.unauthorized, 'another id redeemed the same QR: ' + again.text)
    assert.ok(await until(async () => {
      const tunnel = (await stateOf(w))[PHONE_SETTINGS.stateKey]?.tunnel
      return tunnel?.state === TUNNEL_STATE.failed && tunnel?.reason === TUNNEL_REASON.credentials
    }, BUDGET.readyMs, BUDGET.pollMs), 'the tunnel is not wanted-and-failed: ' + JSON.stringify((await stateOf(w))[PHONE_SETTINGS.stateKey]?.tunnel))
  })
  row('route registered', `the redemption route is on DSH's listener: GET ${PATHS.ticket} is 405 (not 404)`, async () => {
    const w = await world(sdk)
    assert.equal((await redeem(w, freshId(), FIXTURE.agentId, HTTP.get)).status, HTTP_STATUS.methodNotAllowed)
  })
  row('owner-only', 'Pair phone without the owner\'s login is refused and creates no entry', async () => {
    const w = await world(sdk)
    const before = (await stateOf(w)).entries.length
    const res = await w.raw(HTTP.post, PAIR_ROUTE.path, { headers: { [HTTP.contentType]: HTTP.jsonType }, body: '{}' })
    assert.notEqual(res.status, WORLD_HTTP.ok)
    assert.equal((await stateOf(w)).entries.length, before)
  })
}
