/**
 * PHONE-WIRE: the phone pieces wired in a real DSH (connector-world, one boot per SDK): the state route's phone
 * block and phone marker, and two routes DSH's listener does not serve: the redemption (design §5.3; the lead
 * 2026-12-11, R7, kept by token-first: the ticket lives on the tunnel door only, ARCH §5) and the settings page's
 * former Pair phone route (token-first item 1, R1.6). Each answers exactly as an unregistered path beside it.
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
/** A redemption-shaped form request to `path` (the retired ticket route, or a control path), through the public host. */
const redeem = (w, clientId, secret, method = HTTP.post, path = PATHS.ticket) => w.raw(method, path, {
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
  // The lead, 2026-12-11 (audit round, R7): the QR v1 ticket route is retired; the redemption runs only inside the pairing exchange.
  // "Like any unknown path": DSH answers an unregistered path of a raw (not signed-in) request as it does (401 in this
  // world), so the row compares with that control rather than a fixed 404.
  row('ticket route gone', `DSH's listener no longer serves ${PATHS.ticket}: POST and GET there answer exactly as an unregistered path beside it (no 405, no OAuth answer)`, async () => {
    const w = await world(sdk)
    for (const method of [HTTP.post, HTTP.get]) {
      const ticket = await redeem(w, freshId(), FIXTURE.agentId, method)
      const control = await redeem(w, freshId(), FIXTURE.agentId, method, WIRE.unregisteredPath)
      assert.equal(ticket.status, control.status, method + ': the ticket path answers ' + ticket.status + ' ' + ticket.text + ', an unregistered path ' + control.status)
      assert.notEqual(ticket.status, HTTP_STATUS.methodNotAllowed)
      assert.equal(ticket.json?.error, undefined, method + ': an OAuth answer: ' + ticket.text)
    }
  })
  // Token-first item 1 (R1.6): the settings page registers no Pair phone route; the owner's own POST there answers as
  // a path nobody registered, and makes no token entry.
  row('pair route gone', `the owner's POST ${PAIR_ROUTE.path} answers exactly as the unregistered ${PAIR_ROUTE.unregistered} (status and body) and makes no entry`, async () => {
    const w = await world(sdk)
    const before = (await stateOf(w)).entries.length
    const [pair, control] = [await w.owner(HTTP.post, PAIR_ROUTE.path, {}), await w.owner(HTTP.post, PAIR_ROUTE.unregistered, {})]
    assert.deepEqual([pair.status, pair.text], [control.status, control.text], 'the pair route answers ' + pair.status + ' ' + pair.text)
    assert.notEqual(pair.status, WORLD_HTTP.ok)
    assert.equal((await stateOf(w)).entries.length, before)
  })
}