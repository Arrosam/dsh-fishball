/**
 * TUNNEL-LIFE-WIRE (independent rows, stage 5 testing, 2026-12-11): the token lifecycle over the tunnel door in a real
 * DSH (connector-world), with tunnel-wire-cases.mjs's fake cloudflared (a shell script that prints a quick-tunnel
 * hostname and the connected line, then sleeps). What tunnel-wire-cases.mjs leaves open, from ARCH §1 (A1–A3), §3.5
 * (rules 1–2), §3.6, §5 (T2, T5), §6 and §7.2:
 * - the installed app's calls through the door end to end: the ticket (A1), the MCP call with the redeemed bearer (A3)
 *   and the client-credentials renewal (A2), each with Host = the tunnel hostname;
 * - a second phone token and a token rename restart nothing (one cloudflared start, the same hostname);
 * - Off on one of two phone tokens: the door keeps serving the other; the switched-off token's bearer is refused there;
 * - POST phone/qr is owner-only: without the owner's cookie, or from a foreign origin, nothing is exposed;
 * - a changed phone.cloudflared is a new run with a new hostname on the same door port: the old Host is refused, the
 *   old bearer's audience no longer matches, and the same phone re-redeems the same token through the new hostname.
 * Use Case with State Transition on the tunnel run; the rows of the one world run in registration order on one boot.
 */
import assert from 'node:assert/strict'
import fs from 'node:fs'
import path from 'node:path'
import { randomBytes } from 'node:crypto'
import { BUDGET, FIXTURE as CW, K1 } from 'dsh-connector-test-helpers/connector-world/constants'
import { OP } from 'dsh-connector-test-helpers/connector-world/steps-constants'
import { saveTokens, tokensOf } from 'dsh-connector-test-helpers/connector-world/steps'
import { sdkClient } from 'dsh-connector-test-helpers/connector-world/world'
import { HTTP, PATHS, PHONE_QR, PHONE_SETTINGS, TUNNEL_STATE, WIRE } from './constants.mjs'
import { ARG, FAKE, STATUS, alive, boot, created, door, entryOf, eventually, phoneOf, qr, startsOf, ticketForm } from './tunnel-wire-cases.mjs'

const ID = 'TUNNEL-LIFE-WIRE-UC-01'
const T = { timeout: BUDGET.testMs }
/** Fixture: the second fake's hostname and file name, a foreign page origin, a new label. */
const SECOND = Object.freeze({ hostname: 'fbtest-y.trycloudflare.com', program: 'cloudflared-second' })
const FOREIGN = Object.freeze({ origin: 'https://evil.example', site: 'cross-site' })
const RENAMED = 'fbtest phone renamed'
const STATUS_UNAUTHORIZED = 401
const DISCOVER_ID = 1
const DATA_LINE = 'data:'
const appId = () => 'fbm-' + randomBytes(8).toString('hex')

/** The MCP request the app sends (server/discover, the K1 protocol's _meta), as JSON-RPC text and its headers. */
async function discoverOf(sdk) {
  const wire = await sdkClient(sdk)
  const request = { jsonrpc: '2.0', id: DISCOVER_ID, method: 'server/discover', params: { _meta: { [wire.PROTOCOL_VERSION_META_KEY]: K1.PROTOCOL.version, [wire.CLIENT_INFO_META_KEY]: CW.clientInfo, [wire.CLIENT_CAPABILITIES_META_KEY]: {} } } }
  return { body: JSON.stringify(request), headers: { [HTTP.contentType]: HTTP.jsonType, accept: WIRE.mcpAccept, 'mcp-protocol-version': K1.PROTOCOL.version, 'mcp-method': request.method } }
}
/** The JSON-RPC answer to DISCOVER_ID in a JSON or event-stream body. */
const replyOf = (res) => res.json ?? res.text.split('\n').filter((l) => l.startsWith(DATA_LINE)).map((l) => JSON.parse(l.slice(DATA_LINE.length))).find((m) => m.id === DISCOVER_ID)

const flows = new Map()
/** Boots the world (phone.cloudflared = the first fake; the second fake written beside it), token A exposed, the tunnel ready, A redeemed. */
function lifeFlow(sdk) {
  if (!flows.has(sdk)) {
    flows.set(sdk, (async () => {
      let second
      const { w, marker } = await boot(sdk, 'tunnel-life', (dir, m) => {
        const program = path.join(dir, FAKE.program)
        fs.writeFileSync(program, FAKE.script(m, FAKE.hostname), { mode: FAKE.mode })
        second = path.join(dir, SECOND.program)
        fs.writeFileSync(second, FAKE.script(m, SECOND.hostname), { mode: FAKE.mode })
        return program
      })
      const a = await created(w, 'fbtest phone A')
      await qr(w, { entryKey: a.entryKey, value: a.value })
      assert.ok(await eventually(async () => (await phoneOf(w))?.tunnel?.state === TUNNEL_STATE.ready), 'harness: never ready: ' + JSON.stringify(await phoneOf(w)))
      const [start] = startsOf(marker)
      const port = Number(ARG.service.exec(start?.args[start.args.indexOf(ARG.url) + 1] ?? '')?.[1])
      const discover = await discoverOf(sdk)
      const ctx = { w, marker, second, a, port, start, discover, ids: { a: appId(), b: appId() } }
      ctx.redeem = (token, id, host = FAKE.hostname) => door(port, { path: PATHS.ticket, host, headers: { [HTTP.contentType]: HTTP.form }, body: ticketForm(id, token.value) })
      ctx.mcp = (bearer, host = FAKE.hostname) => door(port, { path: PATHS.mcp, host, headers: { ...discover.headers, authorization: 'Bearer ' + bearer }, body: discover.body })
      const first = await ctx.redeem(a, ctx.ids.a)
      assert.equal(first.status, STATUS.ok, 'harness: A1 failed: ' + first.text)
      ctx.redeemed = { a: first.json }
      return ctx
    })())
  }
  return flows.get(sdk)
}

export function registerTunnelLifeWireCases(sdk, counter) {
  const row = (part, title, fn) => counter.test(sdk, ID, part, title, T, async () => fn(await lifeFlow(sdk)))

  row('A1–A3 through the door', 'the ticket answered a bearer for the tunnel URL; with it, server/discover through the door (Host = the tunnel hostname) → 200 with a result; client_credentials at the door\'s token path with resource = mcp_url → 200 with a new bearer', async (c) => {
    assert.equal(c.redeemed.a.mcp_url, 'https://' + FAKE.hostname + PATHS.mcp)
    const res = await c.mcp(c.redeemed.a.access_token)
    assert.equal(res.status, STATUS.ok, res.text.slice(0, 300))
    assert.ok(replyOf(res)?.result, 'no JSON-RPC result: ' + res.text.slice(0, 300))
    const form = new URLSearchParams({ grant_type: K1.GRANT.clientCredentials, client_id: c.ids.a, client_secret: c.a.value, resource: c.redeemed.a.mcp_url }).toString()
    const renewed = await door(c.port, { path: PATHS.token, headers: { [HTTP.contentType]: HTTP.form }, body: form })
    assert.equal(renewed.status, STATUS.ok, renewed.text)
    assert.equal(typeof renewed.json?.access_token, 'string')
    assert.equal((await c.mcp(renewed.json.access_token)).status, STATUS.ok)
  })
  row('a second phone token and a rename restart nothing', 'token B exposed (phone/qr answers the QR at once, same hostname) and redeemed; token A renamed → still one cloudflared start, its process alive, the tunnel ready at the same hostname and since', async (c) => {
    const before = (await phoneOf(c.w)).tunnel
    c.b = await created(c.w, 'fbtest phone B')
    const shown = await qr(c.w, { entryKey: c.b.entryKey, value: c.b.value })
    assert.deepEqual([shown.status, shown.json?.ready, shown.json?.hostname], [STATUS.ok, true, FAKE.hostname], shown.text.slice(0, 300))
    const redeemed = await c.redeem(c.b, c.ids.b)
    assert.equal(redeemed.status, STATUS.ok, redeemed.text)
    c.redeemed.b = redeemed.json
    const list = await tokensOf(c.w)
    assert.equal((await saveTokens(c.w, list.map((i) => (i.key === c.a.entryKey ? { ...i, label: RENAMED } : i)))).ok, true)
    assert.ok(await eventually(async () => (await entryOf(c.w, c.a.entryKey))?.label === RENAMED), 'harness: the rename was not applied')
    await new Promise((r) => setTimeout(r, BUDGET.quietMs))
    assert.equal(startsOf(c.marker).length, 1, 'cloudflared restarted: ' + JSON.stringify(startsOf(c.marker)))
    assert.ok(alive(c.start.pid), 'the first cloudflared is gone')
    const after = (await phoneOf(c.w)).tunnel
    assert.deepEqual([after.state, after.hostname, after.since], [TUNNEL_STATE.ready, before.hostname, before.since])
  })
  row('Off one of two phone tokens', 'B switched Off: B\'s bearer → 401 through the door; A\'s bearer still 200; cloudflared not restarted', async (c) => {
    const list = await tokensOf(c.w)
    assert.equal((await saveTokens(c.w, list.map((i) => (i.key === c.b.entryKey ? { ...i, enabled: false } : i)))).ok, true)
    assert.ok(await eventually(async () => (await c.mcp(c.redeemed.b.access_token)).status === STATUS_UNAUTHORIZED), 'B\'s bearer is still served through the door')
    assert.equal((await c.mcp(c.redeemed.a.access_token)).status, STATUS.ok)
    assert.equal(startsOf(c.marker).length, 1)
    assert.ok(alive(c.start.pid))
  })
  row('phone/qr is owner-only', 'a new token C: phone/qr without the owner\'s cookie, and with it from a foreign origin (cross-site) → neither 200, C not exposed; the owner\'s own request → 200 and C exposed', async (c) => {
    const token = await created(c.w, 'fbtest ordinary C')
    const body = JSON.stringify({ entryKey: token.entryKey, value: token.value })
    const json = { [HTTP.contentType]: HTTP.jsonType }
    const anonymous = await c.w.raw(HTTP.post, PHONE_QR.path, { headers: json, body })
    const foreign = await c.w.raw(HTTP.post, PHONE_QR.path, { headers: { ...json, cookie: c.w.dsh.cookie, [HTTP.origin]: FOREIGN.origin, 'sec-fetch-site': FOREIGN.site }, body })
    for (const [who, res] of [['no cookie', anonymous], ['foreign origin', foreign]]) {
      assert.notEqual(res.status, STATUS.ok, who + ': ' + res.text.slice(0, 200))
      assert.equal(res.json?.svg, undefined, who)
    }
    assert.notEqual((await entryOf(c.w, token.entryKey))?.[PHONE_SETTINGS.entryKey], true, 'exposed by a request that was not the owner\'s')
    const owner = await qr(c.w, { entryKey: token.entryKey, value: token.value })
    assert.deepEqual([owner.status, owner.json?.ok], [STATUS.ok, true], owner.text.slice(0, 200))
    assert.equal((await entryOf(c.w, token.entryKey))?.[PHONE_SETTINGS.entryKey], true)
  })
  row('phone.cloudflared changed', 'the program changed: the first cloudflared stopped, the second started with --url on the same door port and ready at a new hostname; the old Host → 403; A\'s old bearer → 401 at the new hostname; A re-redeemed by the same id through the new hostname → 200 with the new mcp_url, and its bearer is served', async (c) => {
    const changed = await c.w.call(OP.settingsMutate, { ops: [{ op: 'set', path: [PHONE_SETTINGS.section, PHONE_SETTINGS.fields[0]], value: c.second }] })
    assert.equal(changed?.ok, true, 'harness: the setting was not saved: ' + JSON.stringify(changed))
    assert.ok(await eventually(async () => (await phoneOf(c.w))?.tunnel?.hostname === SECOND.hostname), 'not ready at the new hostname: ' + JSON.stringify(await phoneOf(c.w)))
    assert.ok(await eventually(() => !alive(c.start.pid)), 'the first cloudflared still runs')
    const starts = startsOf(c.marker)
    assert.equal(starts.length, 2)
    assert.equal(Number(ARG.service.exec(starts[1].args[starts[1].args.indexOf(ARG.url) + 1])?.[1]), c.port, 'the door moved')
    assert.equal((await c.redeem(c.a, c.ids.a)).status, STATUS.forbidden, 'the old hostname is still served')
    assert.equal((await c.mcp(c.redeemed.a.access_token, SECOND.hostname)).status, STATUS_UNAUTHORIZED, 'a bearer for the old hostname is served at the new one')
    const again = await c.redeem(c.a, c.ids.a, SECOND.hostname)
    assert.equal(again.status, STATUS.ok, again.text)
    assert.deepEqual([again.json.client_id, again.json.mcp_url], [c.ids.a, 'https://' + SECOND.hostname + PATHS.mcp])
    assert.equal((await c.mcp(again.json.access_token, SECOND.hostname)).status, STATUS.ok)
  })
}
