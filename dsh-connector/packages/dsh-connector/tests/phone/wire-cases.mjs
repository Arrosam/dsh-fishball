/**
 * PHONE-WIRE: the phone pieces wired in a real DSH (connector-world, one boot per SDK): the state route's phone
 * block and phone marker, the owner-only Pair phone route, and the redemption route registered on DSH's listener
 * (design §4.2 steps 1–4, §5.3; task brief C, D): the route's registration and owner-only refusal. The M3 flow end
 * to end (a v1 QR carrying a token) was superseded by zero-config pairing; its end-to-end rows are zcp-wire-cases.mjs.
 * The Public MCP URL host is one of the world's --trusted-host names; the credentials file does not exist, so the tunnel fails before spawning anything.
 */
import assert from 'node:assert/strict'
import test from 'node:test'
import { caseName } from 'dsh-connector-test-helpers/cases'
import { BUDGET, HTTP as WORLD_HTTP, SURFACE } from 'dsh-connector-test-helpers/connector-world/constants'
import { scenario } from 'dsh-connector-test-helpers/connector-world/world'
import { FIXTURE, HTTP, HTTP_STATUS, PAIR_ROUTE, PATHS, PHONE_SETTINGS, REDEEM, WIRE } from './constants.mjs'

const ID = 'PHONE-WIRE-UC-01'
const T = { timeout: BUDGET.testMs }
let counter = 0
const freshId = () => `${FIXTURE.agentId}-${process.pid}-${++counter}`

const world = (sdk) => scenario(sdk, WIRE.scenario, {
  rowConfig: () => ({ approval: { port: 0 }, [PHONE_SETTINGS.section]: { publicMcpUrl: WIRE.publicMcpUrl, tunnelCredentialsFile: WIRE.missingCredentials } }),
})
const stateOf = async (w) => (await w.owner(HTTP.get, SURFACE.route.state)).json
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