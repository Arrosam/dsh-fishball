/**
 * ZCP-LINK: the phone link (design §3.1, §3.3, §3.5, §6.2, §6.3): the phone listener, mDNS and the relay link by
 * connection mode.
 *
 * - Decision Table over mode (lan / internet / auto) × relay URL (set / null) → LAN bound, mDNS configured, relay
 *   created / unavailable / off, and the endpoint list.
 * - State Transition: off → configured → reconfigured (another mode) → off (configure(undefined)); the port is
 *   kept across reopenings and across a new link over the same identity.
 * - Use Case: the phone reaches the listener over pinned TLS (LAN) and through a relay stream (TLS inside the
 *   splice, Host <id>.fishball.invalid); only the routes map is served (every other path, the GUI's included, 404);
 *   requests are marked as the phone listener's.
 * Level: component, a real node:https server on all interfaces; the interface list is faked with 127.0.0.1 as a
 * non-internal address so the phone can be simulated on loopback; mDNS and the relay are fakes.
 */
import assert from 'node:assert/strict'
import https from 'node:https'
import { duplexPair } from 'node:stream'
import { caseTest } from 'dsh-connector-test-helpers/cases'
import { recordingLogger } from './fakes.mjs'
import { ENDPOINT, HTTP_STATUS, LINK, MDNS, MODE, PATHS, PHONE_HOST, ZCP_SUBJECT, ZF } from './zcp-constants.mjs'
import { interfacesOf, memoryTable } from './zcp-fakes.mjs'
import { zcp } from './zcp-subject.mjs'
import { pinnedRequest, refused } from './zcp-tls.mjs'

const ID = Object.freeze({ mode: 'ZCP-LINK-DT-01', st: 'ZCP-LINK-ST-01', uc: 'ZCP-LINK-UC-01' })
const ROUTED = Object.freeze([PATHS.mcp, PATHS.token, PATHS.pairExchange])

/** A fake mDNS responder recording configure(). */
function fakeMdns() {
  const m = { configures: [], closes: 0 }
  m.configure = async (service) => { m.configures.push(service === undefined ? undefined : structuredClone(service)) }
  m.status = () => (m.configures.at(-1) === undefined ? MDNS.state.off : MDNS.state.on)
  m.close = async () => { m.closes += 1; m.configures.push(undefined) }
  return m
}
/** A fake relay factory recording each link it made. */
function fakeRelays() {
  const r = { made: [] }
  r.create = (options) => {
    const link = { options, closed: false, url: options.url, status: () => (link.closed ? LINK.off : LINK.on), close: async () => { link.closed = true } }
    r.made.push(link)
    return link
  }
  return r
}

/** A link over a memory identity table (or `table`), the loopback interface list and fake mDNS / relay. */
export async function linkWorld(t, sdk, { table = memoryTable() } = {}) {
  const { createRequestMarks } = await zcp(sdk, 'gate')
  const identity = (await zcp(sdk, 'identity')).createIdentityStore(table)
  const marks = createRequestMarks()
  const seen = []
  const routes = new Map(ROUTED.map((p) => [p, (req, res) => {
    seen.push({ path: p, marked: marks.owns(req.headers), host: req.headers.host })
    res.writeHead(HTTP_STATUS.ok, { 'content-type': 'application/json' })
    res.end(JSON.stringify({ served: p }))
  }]))
  const mdns = fakeMdns()
  const relays = fakeRelays()
  const link = (await zcp(sdk, 'link')).createPhoneLink({
    identity, createServer: https.createServer, routes, marks, interfaces: () => interfacesOf({ lo0: [[ZF.loopback, 'IPv4', false]] }),
    mdns, createRelay: relays.create, facts: { approvalPort: () => ZF.approvalPort, now: () => Date.now() }, timers: globalThis, logger: recordingLogger(),
  })
  for (const member of ZCP_SUBJECT.linkMembers) assert.equal(typeof link[member], 'function', 'the link has no ' + member + '()')
  t.after(() => link.configure(undefined))
  return { table, identity, marks, seen, mdns, relays, link }
}
const plan = (mode, relayUrl = null) => ({ mode, relayUrl })
const lanEndpoint = (port) => ({ type: ENDPOINT.lan, address: ZF.loopback + ':' + port })
const relayEndpointOf = (url) => ({ type: ENDPOINT.relay, address: url })
const plainEndpoints = (link) => link.endpoints().map((e) => ({ type: e.type, address: e.address }))

export function registerLinkCases(sdk) {
  const MODE_TABLE = Object.freeze([
    ['lan', MODE.lan, null, { lan: true, mdns: true, relay: LINK.off, relayMade: false, eps: (p) => [lanEndpoint(p)] }],
    ['lan, a relay URL set (not used)', MODE.lan, ZF.relayUrl, { lan: true, mdns: true, relay: LINK.off, relayMade: false, eps: (p) => [lanEndpoint(p)] }],
    ['internet, no relay', MODE.internet, null, { lan: false, mdns: false, relay: LINK.unavailable, relayMade: false, eps: () => [] }],
    ['internet, relay', MODE.internet, ZF.relayUrl, { lan: false, mdns: false, relay: LINK.on, relayMade: true, eps: () => [relayEndpointOf(ZF.relayUrl)] }],
    ['auto, no relay', MODE.auto, null, { lan: true, mdns: true, relay: LINK.unavailable, relayMade: false, eps: (p) => [lanEndpoint(p)] }],
    ['auto, relay', MODE.auto, ZF.relayUrl, { lan: true, mdns: true, relay: LINK.on, relayMade: true, eps: (p) => [lanEndpoint(p), relayEndpointOf(ZF.relayUrl)] }],
  ])
  for (const [part, mode, relayUrl, want] of MODE_TABLE) {
    caseTest(sdk, ID.mode, part, `configure({${mode}, ${relayUrl}}) → LAN ${want.lan ? 'bound' : 'not bound'}, mDNS ${want.mdns ? 'configured' : 'not'}, relay ${want.relay}; endpoints LAN then relay`, async (t) => {
      const w = await linkWorld(t, sdk)
      await w.link.configure(plan(mode, relayUrl))
      const status = w.link.status()
      const identity = await w.identity.load()
      assert.equal(status.open, true)
      assert.equal(status.lan.state, want.lan ? LINK.on : LINK.off)
      assert.equal(status.relay, want.relay)
      assert.equal(w.relays.made.length, want.relayMade ? 1 : 0)
      if (want.relayMade) {
        assert.equal(w.relays.made[0].options.url, relayUrl)
        assert.equal(w.relays.made[0].options.identity.instanceId, identity.instanceId)
        assert.equal(typeof w.relays.made[0].options.accept, 'function')
      }
      const port = status.lan.port
      if (want.lan) {
        assert.ok(Number.isInteger(port) && port > 0, 'no port: ' + JSON.stringify(status))
        assert.deepEqual([...status.lan.addresses], [ZF.loopback])
        assert.equal(await refused(port), false, 'the listener does not accept connections')
      }
      const service = w.mdns.configures.filter(Boolean).at(-1)
      if (want.mdns) assert.deepEqual({ ...service, addresses: [...service.addresses] }, { instanceId: identity.instanceId, port, addresses: [ZF.loopback] })
      else assert.equal(service, undefined, 'mDNS configured without the LAN')
      assert.deepEqual(plainEndpoints(w.link), want.eps(port))
      assert.deepEqual({ instanceId: w.link.identity().instanceId, fingerprint: w.link.identity().fingerprint }, { instanceId: identity.instanceId, fingerprint: identity.fingerprint })
    })
  }

  caseTest(sdk, ID.uc, 'LAN', 'the phone over pinned TLS (the fingerprint of identity()), Host <addr>:<port>: each route of the map is served and the request is marked as the phone listener\'s', async (t) => {
    const w = await linkWorld(t, sdk)
    await w.link.configure(plan(MODE.lan))
    const port = w.link.status().lan.port
    for (const path of ROUTED) {
      const res = await pinnedRequest({ port, fingerprint: w.link.identity().fingerprint, hostHeader: ZF.loopback + ':' + port, path, body: '' })
      assert.equal(res.status, HTTP_STATUS.ok, path + ': ' + res.text)
      assert.equal(res.json?.served, path)
    }
    assert.deepEqual(w.seen.map((s) => s.marked), ROUTED.map(() => true), 'a request on the phone listener was not marked')
  })
  for (const [part, path, method] of [['GUI root', ZF.guiPaths[0], 'GET'], ['settings state route', ZF.guiPaths[1], 'GET'], ['unknown path', ZF.unknownPath, 'POST'], ['a routed path with a suffix', PATHS.pairExchange + '/x', 'POST']]) {
    caseTest(sdk, ID.uc, '404 ' + part, `${method} ${path} on the phone listener → 404; no route ran`, async (t) => {
      const w = await linkWorld(t, sdk)
      await w.link.configure(plan(MODE.lan))
      const port = w.link.status().lan.port
      const res = await pinnedRequest({ port, fingerprint: w.link.identity().fingerprint, hostHeader: ZF.loopback + ':' + port, method, path })
      assert.equal(res.status, HTTP_STATUS.notFound)
      assert.deepEqual(w.seen, [])
    })
  }
  caseTest(sdk, ID.uc, 'gate', 'gate(): the Host rule of this listener — <addr>:<port> and the virtual host pass, a foreign Host is 403', async (t) => {
    const w = await linkWorld(t, sdk)
    await w.link.configure(plan(MODE.lan))
    const port = w.link.status().lan.port
    const check = (host) => w.link.gate().check({ method: 'POST', path: PATHS.pairExchange, headers: { host } }, 'token')
    assert.equal(check(ZF.loopback + ':' + port).pass, true)
    assert.equal(check(w.link.identity().instanceId + PHONE_HOST.virtualSuffix).pass, true)
    assert.equal(check(ZF.foreignHost).status, HTTP_STATUS.forbidden)
  })
  caseTest(sdk, ID.uc, 'relay stream', 'a relay stream handed to accept(): the phone\'s pinned TLS runs inside it to the same listener; Host <id>.fishball.invalid is served and marked', async (t) => {
    const w = await linkWorld(t, sdk)
    await w.link.configure(plan(MODE.internet, ZF.relayUrl))
    const [ours, theirs] = duplexPair()
    w.relays.made[0].options.accept(ours)
    const res = await pinnedRequest({ socket: theirs, fingerprint: w.link.identity().fingerprint, hostHeader: w.link.identity().instanceId + PHONE_HOST.virtualSuffix, path: PATHS.pairExchange, body: '' })
    assert.equal(res.status, HTTP_STATUS.ok, res.text)
    assert.deepEqual(w.seen.map((s) => [s.path, s.marked]), [[PATHS.pairExchange, true]])
  })

  caseTest(sdk, ID.st, 'off', 'a new link: not open, LAN off, relay off, no endpoint', async (t) => {
    const w = await linkWorld(t, sdk)
    const status = w.link.status()
    assert.deepEqual([status.open, status.lan.state, status.relay], [false, LINK.off, LINK.off])
    assert.deepEqual(plainEndpoints(w.link), [])
  })
  caseTest(sdk, ID.st, 'on → off', 'configure(undefined) after auto with a relay: not open, the listener refuses connections, the relay closed, mDNS stopped, no endpoint', async (t) => {
    const w = await linkWorld(t, sdk)
    await w.link.configure(plan(MODE.auto, ZF.relayUrl))
    const port = w.link.status().lan.port
    await w.link.configure(undefined)
    const status = w.link.status()
    assert.deepEqual([status.open, status.lan.state], [false, LINK.off])
    assert.equal(await refused(port), true, 'the listener still accepts connections')
    assert.equal(w.relays.made[0].closed, true, 'the relay link was not closed')
    assert.equal(w.mdns.configures.at(-1), undefined, 'mDNS was not stopped')
    assert.deepEqual(plainEndpoints(w.link), [])
  })
  caseTest(sdk, ID.st, 'lan → internet', 'switching lan → internet (relay set): the LAN listener closes, mDNS stops, a relay link is made; back to lan: the relay closes', async (t) => {
    const w = await linkWorld(t, sdk)
    await w.link.configure(plan(MODE.lan))
    const port = w.link.status().lan.port
    await w.link.configure(plan(MODE.internet, ZF.relayUrl))
    assert.equal(w.link.status().lan.state, LINK.off)
    assert.equal(await refused(port), true, 'the LAN listener stayed open in internet mode')
    assert.equal(w.mdns.configures.at(-1), undefined)
    assert.equal(w.relays.made.length, 1)
    await w.link.configure(plan(MODE.lan))
    assert.equal(w.relays.made[0].closed, true)
    assert.equal(w.link.status().relay, LINK.off)
  })
  caseTest(sdk, ID.st, 'port kept', 'the port chosen on first use is stored and reused: after configure(undefined) and again, and by a new link over the same identity table', async (t) => {
    const w = await linkWorld(t, sdk)
    await w.link.configure(plan(MODE.lan))
    const port = w.link.status().lan.port
    assert.equal((await w.identity.load()).port, port, 'the port was not stored with the identity')
    await w.link.configure(undefined)
    await w.link.configure(plan(MODE.lan))
    assert.equal(w.link.status().lan.port, port)
    await w.link.configure(undefined)
    const other = await linkWorld(t, sdk, { table: w.table })
    await other.link.configure(plan(MODE.lan))
    assert.equal(other.link.status().lan.port, port)
  })
  caseTest(sdk, ID.st, 'same plan', 'configure(the same plan) twice: one relay link, the same port', async (t) => {
    const w = await linkWorld(t, sdk)
    await w.link.configure(plan(MODE.auto, ZF.relayUrl))
    const port = w.link.status().lan.port
    await w.link.configure(plan(MODE.auto, ZF.relayUrl))
    assert.equal(w.relays.made.length, 1)
    assert.equal(w.link.status().lan.port, port)
  })
  caseTest(sdk, ID.st, 'close', 'close(): not open, the listener refuses connections', async (t) => {
    const w = await linkWorld(t, sdk)
    await w.link.configure(plan(MODE.lan))
    const port = w.link.status().lan.port
    await w.link.close()
    assert.equal(w.link.status().open, false)
    assert.equal(await refused(port), true)
  })
}
