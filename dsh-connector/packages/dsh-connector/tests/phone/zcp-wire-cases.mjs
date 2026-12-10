/**
 * ZCP-WIRE: zero-config pairing in a real DSH (connector-world): the owner presses Pair phone with no phone settings
 * at all, and the "phone" (this test, over pinned TLS to an endpoint of the QR) runs the design's app contract (§8):
 * the exchange on the phone listener, client_credentials renewal, the MCP endpoint with the bearer; the phone listener
 * serves nothing else (the Web GUI and the settings routes are 404 there); DSH's own listener has no exchange route.
 * Use Case (main flow and its refusals; R9 2026-12-11: id-taken judged by the pair store, also in a race). The rows that need a drawn QR are skipped with the reason when this checkout
 * lacks the qrcode package (the pair route then cannot answer a QR).
 */
import assert from 'node:assert/strict'
import test from 'node:test'
import { caseName } from 'dsh-connector-test-helpers/cases'
import { BUDGET, SURFACE } from 'dsh-connector-test-helpers/connector-world/constants'
import { scenario } from 'dsh-connector-test-helpers/connector-world/world'
import { until } from 'dsh-connector-test-helpers/wait'
import { FAILURE_LIMIT, FIXTURE, HTTP, PAIR_ROUTE, PHONE_SETTINGS, TOKEN_VALUE, WIRE } from './constants.mjs'
import { CODE, ENDPOINT, EXCHANGE, HTTP_STATUS, OAUTH_ERROR, PATHS, QR2, ZF } from './zcp-constants.mjs'
import { qrcodeMissing } from './zcp-subject.mjs'
import { pinnedRequest } from './zcp-tls.mjs'

const ID = 'ZCP-WIRE-UC-01'
const T = { timeout: BUDGET.testMs }
const ZCP_SCENARIO = 'zcp'
let counter = 0
const freshId = () => `${FIXTURE.agentId}-zcp-${process.pid}-${++counter}`
const form = (fields) => ({ [HTTP.contentType]: HTTP.form, body: new URLSearchParams(fields).toString() })

/** A DSH whose connector row has no phone settings at all (the zero-config case). */
const zcpWorld = (sdk) => scenario(sdk, ZCP_SCENARIO, { rowConfig: () => ({ approval: { port: 0 } }) })
/** The M3 phone world of wire-cases.mjs (same boot): used where only DSH's own listener matters. */
const m3World = (sdk) => scenario(sdk, WIRE.scenario, {
  rowConfig: () => ({ approval: { port: 0 }, [PHONE_SETTINGS.section]: { publicMcpUrl: WIRE.publicMcpUrl, tunnelCredentialsFile: WIRE.missingCredentials } }),
})
const stateOf = async (w) => (await w.owner(HTTP.get, SURFACE.route.state)).json

/** Pair phone as the owner's page presses it; the QR's fields and its first LAN endpoint. */
async function pair(w) {
  const answer = await w.owner(HTTP.post, PAIR_ROUTE.path, {})
  assert.equal(answer.status, PAIR_ROUTE.ok, 'pair: ' + answer.text)
  assert.match(answer.headers.get(HTTP.cacheControl) ?? '', HTTP.noStore)
  assert.ok(answer.json.payload.startsWith(QR2.prefix), answer.json.payload)
  const params = new URL(answer.json.payload).searchParams
  const lan = params.get('eps').split(QR2.listSeparator).find((e) => e.startsWith(ENDPOINT.lan + QR2.typeSeparator))
  assert.ok(lan, 'the QR lists no LAN endpoint: ' + params.get('eps'))
  const authority = lan.slice(ENDPOINT.lan.length + QR2.typeSeparator.length)
  const [address, port] = authority.split(':')
  return { answer: answer.json, id: params.get('id'), fp: params.get('fp'), code: params.get('code'), address, port: Number(port), authority }
}
/** One request of the phone to the phone listener, pinned to the QR's fingerprint, Host as dialled. */
const phoneSend = (qr, method, path, { headers = {}, body, hostHeader = qr.authority } = {}) =>
  pinnedRequest({ address: qr.address, port: qr.port, fingerprint: qr.fp, hostHeader, method, path, headers, body })
const exchange = (qr, clientId, code = qr.code) => {
  const f = form({ [EXCHANGE.clientIdField]: clientId, [EXCHANGE.codeField]: code })
  return phoneSend(qr, HTTP.post, PATHS.pairExchange, { headers: { [HTTP.contentType]: f[HTTP.contentType] }, body: f.body })
}

export function registerZcpWireCases(sdk) {
  const row = (part, title, fn) => test(caseName(sdk, ID, part, title), T, fn)
  /** A row that needs the pair route to draw a QR: skipped with the reason when qrcode is missing. */
  const qrRow = (part, title, fn) => row(part, title, async (t) => {
    const reason = await qrcodeMissing()
    if (reason) { t.skip(reason); return }
    await fn(t)
  })

  row('no exchange on DSH', `DSH's own listener does not serve ${PATHS.pairExchange}: POST and GET there answer exactly as an unregistered path beside it (no 405, no OAuth answer)`, async () => {
    const w = await m3World(sdk)
    const f = form({ [EXCHANGE.clientIdField]: freshId(), [EXCHANGE.codeField]: ZF.wrongCode })
    const send = (path, method) => w.raw(method, path, { headers: { [HTTP.contentType]: f[HTTP.contentType] }, body: method === HTTP.post ? f.body : undefined })
    for (const method of [HTTP.post, HTTP.get]) {
      const [pairRes, control] = [await send(PATHS.pairExchange, method), await send(ZF.unknownOauthPath, method)]
      assert.equal(pairRes.status, control.status, method + ': the exchange path answers ' + pairRes.status + ' ' + pairRes.text + ', an unregistered path ' + control.status)
      assert.notEqual(pairRes.status, HTTP_STATUS.methodNotAllowed)
      assert.notEqual(pairRes.json?.error, EXCHANGE.invalidGrant)
    }
  })
  qrRow('main', 'no phone settings: Pair phone → 200 with a v2 QR → the phone exchanges the code on the phone listener (pinned TLS, Host <addr>:<port>) → 200 with client_secret → client_credentials at the phone listener\'s token route → the MCP endpoint answers the bearer; the code shows paired; the code cannot be used twice', async () => {
    const w = await zcpWorld(sdk)
    const qr = await pair(w)
    const before = (await stateOf(w)).entries.length
    const clientId = freshId()
    const res = await exchange(qr, clientId)
    assert.equal(res.status, HTTP_STATUS.ok, res.text)
    assert.match(String(res.headers[HTTP.cacheControl] ?? ''), HTTP.noStore)
    for (const key of EXCHANGE.successKeys) assert.ok(Object.hasOwn(res.json, key), 'no ' + key + ': ' + res.text)
    assert.equal(res.json.client_id, clientId)
    assert.ok(res.json[EXCHANGE.clientSecretField].startsWith(TOKEN_VALUE.generatedPrefix), 'client_secret is not a dsht_ token')
    const state = await stateOf(w)
    assert.equal(state.entries.length, before + 1, 'the exchange made no entry (or more than one)')
    const pairing = state[PHONE_SETTINGS.stateKey].pairings.find((p) => p.id === qr.answer.pairingId)
    assert.equal(pairing?.state, CODE.state.paired, JSON.stringify(state[PHONE_SETTINGS.stateKey].pairings))
    assert.equal(state.entries.find((e) => e.key === pairing.entryKey)?.[PHONE_SETTINGS.entryKey], true, 'the new entry is not a phone entry')
    const renew = form({ grant_type: EXCHANGE.renewGrant, client_id: clientId, client_secret: res.json[EXCHANGE.clientSecretField], resource: 'https://' + qr.authority + PATHS.mcp })
    const token = await phoneSend(qr, HTTP.post, PATHS.token, { headers: { [HTTP.contentType]: renew[HTTP.contentType] }, body: renew.body })
    assert.equal(token.status, HTTP_STATUS.ok, token.text)
    assert.ok(token.json.access_token, token.text)
    const mcp = await phoneSend(qr, HTTP.post, PATHS.mcp, {
      headers: { [HTTP.contentType]: HTTP.jsonType, accept: WIRE.mcpAccept, [HTTP.authorization]: 'Bearer ' + token.json.access_token },
      body: JSON.stringify(WIRE.mcpProbe),
    })
    assert.ok(![HTTP_STATUS.unauthorized, HTTP_STATUS.forbidden, HTTP_STATUS.notFound].includes(mcp.status), 'the MCP endpoint refused the phone: ' + mcp.status + ' ' + mcp.text)
    const again = await exchange(qr, freshId())
    assert.equal(again.status, HTTP_STATUS.badRequest, again.text)
    assert.equal(again.json?.error, EXCHANGE.invalidGrant)
  })
  // R9 (the lead, 2026-12-11): 'id taken' is judged once, by the pair store's bind.
  const entryCount = async (w) => (await stateOf(w)).entries.length
  const assertIdTaken = (res) => {
    assert.equal(res.status, HTTP_STATUS.badRequest, res.text)
    assert.deepEqual([res.json?.error, res.json?.error_description], [EXCHANGE.invalidGrant, EXCHANGE.idTaken])
  }
  qrRow('id taken', `an id another phone already paired with: the second code's exchange is 400 invalid_grant id-taken, ${FAILURE_LIMIT.perKeyPerWindow + 1} times over (never counted, never 429), no entry is left; the same code then pairs a fresh id`, async () => {
    const w = await zcpWorld(sdk)
    const [first, second] = [await pair(w), await pair(w)]
    const clientId = freshId()
    const won = await exchange(first, clientId)
    assert.equal(won.status, HTTP_STATUS.ok, won.text)
    const before = await entryCount(w)
    for (let i = 0; i <= FAILURE_LIMIT.perKeyPerWindow; i += 1) assertIdTaken(await exchange(second, clientId))
    assert.equal(await entryCount(w), before, 'an id-taken exchange left a token entry')
    const fresh = await exchange(second, freshId())
    assert.equal(fresh.status, HTTP_STATUS.ok, 'the code was used up by id-taken: ' + fresh.text)
    assert.equal(await entryCount(w), before + 1)
  })
  qrRow('race for one id', 'two codes exchanged at once for one fresh id: exactly one 200 and one 400 invalid_grant id-taken (never 500); exactly one new phone entry; the losing code then pairs a fresh id', async () => {
    const w = await zcpWorld(sdk)
    const [a, b] = [await pair(w), await pair(w)]
    const before = await entryCount(w)
    const clientId = freshId()
    const answers = await Promise.all([exchange(a, clientId), exchange(b, clientId)])
    assert.deepEqual(answers.map((r) => r.status).sort(), [HTTP_STATUS.ok, HTTP_STATUS.badRequest], answers.map((r) => r.status + ' ' + r.text).join(' | '))
    const loser = answers.findIndex((r) => r.status !== HTTP_STATUS.ok)
    assertIdTaken(answers[loser])
    const state = await stateOf(w)
    assert.equal(state.entries.length, before + 1, 'entries after the race')
    const fresh = await exchange(loser === 0 ? a : b, freshId())
    assert.equal(fresh.status, HTTP_STATUS.ok, 'the losing code was used up: ' + fresh.text)
  })
  qrRow('only the phone routes', 'the phone listener serves the Web GUI root and the settings state route as 404, and refuses a foreign Host', async () => {
    const w = await zcpWorld(sdk)
    const qr = await pair(w)
    for (const path of ZF.guiPaths) assert.equal((await phoneSend(qr, HTTP.get, path)).status, HTTP_STATUS.notFound, path)
    const f = form({ [EXCHANGE.clientIdField]: freshId(), [EXCHANGE.codeField]: qr.code })
    const foreign = await phoneSend(qr, HTTP.post, PATHS.pairExchange, { hostHeader: ZF.foreignHost, headers: { [HTTP.contentType]: f[HTTP.contentType] }, body: f.body })
    assert.equal(foreign.status, HTTP_STATUS.forbidden, foreign.text)
  })
  qrRow('other grants', 'the phone listener\'s token route serves client_credentials only: another grant_type is 400 unsupported_grant_type', async () => {
    const w = await zcpWorld(sdk)
    const qr = await pair(w)
    const f = form({ grant_type: EXCHANGE.otherGrant, code: 'x', client_id: freshId() })
    const res = await phoneSend(qr, HTTP.post, PATHS.token, { headers: { [HTTP.contentType]: f[HTTP.contentType] }, body: f.body })
    assert.equal(res.status, HTTP_STATUS.badRequest, res.text)
    assert.equal(res.json?.error, OAUTH_ERROR.unsupportedGrantType)
  })
  qrRow('link open', 'after Pair phone the state shows the link open with a LAN listener on the QR\'s port', async () => {
    const w = await zcpWorld(sdk)
    const qr = await pair(w)
    assert.ok(await until(async () => (await stateOf(w))[PHONE_SETTINGS.stateKey]?.link?.lan?.port === qr.port, BUDGET.readyMs, BUDGET.pollMs), JSON.stringify((await stateOf(w))[PHONE_SETTINGS.stateKey]?.link))
  })
}