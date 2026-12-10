/**
 * ZCP-LINK: the phone link (design §3.1, §3.3, §3.5, §6.2, §6.3): the phone listener, mDNS and the tunnel origin by
 * connection mode.
 *
 * - Decision Table over mode (lan / internet / auto) × tunnel host (set / null) → LAN bound, mDNS configured, the
 *   origin bound or not, status().relay (on / unavailable / off), origin() and the endpoint list (LAN, then relay).
 * - State Transition: off → configured → reconfigured (another mode, another tunnel host) → off (configure(undefined));
 *   the port is kept across reopenings and across a new link over the same identity; an origin that cannot listen.
 * - Use Case: the phone reaches the listener over pinned TLS (LAN) and through the real tunnel origin (Node's
 *   WebSocket client, TLS inside it, Host <id>.fishball.invalid); only the routes map is served (every other path,
 *   the GUI's included, 404); requests are marked as the phone listener's.
 * - The lead, 2026-12-11 (audit round): R2 a route handler sees each tunnel client's own address (the edge's
 *   cf-connecting-ip) as req.socket.remoteAddress, a LAN client its TCP peer; R3 the HTTPS server's maxConnections.
 * - The lead, 2026-12-11 (R3 listen errors): an 'error' on the listening LAN server or on the tunnel origin's server
 *   the link made does not throw and is warned through the link's logger (LOG.serverFailed). The client-turn deadline of
 *   tunnel streams (R2 of that round) is in zcp-turn-cases.mjs, over linkWorld({timers, routes}).
 * Level: component, a real node:https server on all interfaces; the interface list is faked with 127.0.0.1 as a
 * non-internal address so the phone can be simulated on loopback; mDNS is a fake, the origin a fake (zcp-fakes.mjs
 * fakeOrigins) or the real one (the use case).
 */
import assert from 'node:assert/strict'
import http from 'node:http'
import https from 'node:https'
import { caseTest } from 'dsh-connector-test-helpers/cases'
import { recordingLogger } from './fakes.mjs'
import { CLIENT_IP, ENDPOINT, HTTP_STATUS, LINK, LOG, MDNS, MODE, PATHS, PHONE_HOST, PHONE_LISTENER, TUNNEL_ORIGIN, ZCP_SUBJECT, ZF } from './zcp-constants.mjs'
import { fakeOrigins, interfacesOf, memoryTable, serverError } from './zcp-fakes.mjs'
import { zcp } from './zcp-subject.mjs'
import { pinnedRequest, refused } from './zcp-tls.mjs'
import { connectPath, wsDuplex } from './zcp-ws.mjs'

const ID = Object.freeze({ mode: 'ZCP-LINK-DT-01', st: 'ZCP-LINK-ST-01', uc: 'ZCP-LINK-UC-01', origin: 'ZCP-LINK-ST-02', address: 'ZCP-LINK-UC-02', cap: 'ZCP-LINK-BVA-01', errors: 'ZCP-LINK-ST-03' })
/** An IPv4 address as Node may report it on a dual-stack socket (::ffff:a.b.c.d) → a.b.c.d. */
const plainV4 = (address) => String(address).replace(/^::ffff:/, '')
const ROUTED = Object.freeze([PATHS.mcp, PATHS.token, PATHS.pairExchange])

/** A fake mDNS responder recording configure(). */
function fakeMdns() {
  const m = { configures: [], closes: 0 }
  m.configure = async (service) => { m.configures.push(service === undefined ? undefined : structuredClone(service)) }
  m.status = () => (m.configures.at(-1) === undefined ? MDNS.state.off : MDNS.state.on)
  m.close = async () => { m.closes += 1; m.configures.push(undefined) }
  return m
}

/**
 * A link over a memory identity table (or `table`), the loopback interface list, fake mDNS and fake origins (or
 * `createOrigin`, e.g. the real tunnel origin), on `timers` (default the real ones); `routes` are [path, handler]
 * entries served besides the routed paths.
 */
export async function linkWorld(t, sdk, { table = memoryTable(), createOrigin, failListen = false, timers = globalThis, routes: extraRoutes = [] } = {}) {
  const { createRequestMarks } = await zcp(sdk, 'gate')
  const servers = []
  const identity = (await zcp(sdk, 'identity')).createIdentityStore(table)
  const marks = createRequestMarks()
  const seen = []
  const routes = new Map(ROUTED.map((p) => [p, (req, res) => {
    seen.push({ path: p, marked: marks.owns(req.headers), host: req.headers.host, address: req.socket.remoteAddress })
    res.writeHead(HTTP_STATUS.ok, { 'content-type': 'application/json' })
    res.end(JSON.stringify({ served: p }))
  }]).concat(extraRoutes))
  const mdns = fakeMdns()
  const origins = fakeOrigins({ port: ZF.originPort, service: TUNNEL_ORIGIN.service, failListen })
  const logger = recordingLogger()
  const link = (await zcp(sdk, 'link')).createPhoneLink({
    identity, createServer: (...args) => { const s = https.createServer(...args); servers.push(s); return s }, createHttpServer: http.createServer, routes, marks, interfaces: () => interfacesOf({ lo0: [[ZF.loopback, 'IPv4', false]] }),
    mdns, createOrigin: createOrigin ?? origins.create, facts: { approvalPort: () => ZF.approvalPort, now: () => Date.now() }, timers, logger,
  })
  for (const member of ZCP_SUBJECT.linkMembers) assert.equal(typeof link[member], 'function', 'the link has no ' + member + '()')
  t.after(() => link.configure(undefined))
  return { table, identity, marks, seen, mdns, origins, logger, link, servers }
}
const plan = (mode, tunnelHost = null) => ({ mode, tunnelHost })
const lanEndpoint = (port) => ({ type: ENDPOINT.lan, address: ZF.loopback + ':' + port })
const relayEndpointOf = (host) => ({ type: ENDPOINT.relay, address: TUNNEL_ORIGIN.endpoint(host) })
const plainEndpoints = (link) => link.endpoints().map((e) => ({ type: e.type, address: e.address }))
const originOf = (link) => { const o = link.origin(); return o === undefined ? undefined : { service: o.service, host: o.host } }
const boundOrigin = (host) => ({ service: TUNNEL_ORIGIN.service(ZF.originPort), host })

export function registerLinkCases(sdk) {
  const MODE_TABLE = Object.freeze([
    ['lan', MODE.lan, null, { lan: true, mdns: true, relay: LINK.off, bound: false, eps: (p) => [lanEndpoint(p)] }],
    ['lan, a tunnel host set (not used)', MODE.lan, ZF.tunnelHost, { lan: true, mdns: true, relay: LINK.off, bound: false, eps: (p) => [lanEndpoint(p)] }],
    ['internet, no tunnel host', MODE.internet, null, { lan: false, mdns: false, relay: LINK.unavailable, bound: false, eps: () => [] }],
    ['internet, tunnel host', MODE.internet, ZF.tunnelHost, { lan: false, mdns: false, relay: LINK.on, bound: true, eps: () => [relayEndpointOf(ZF.tunnelHost)] }],
    ['auto, no tunnel host', MODE.auto, null, { lan: true, mdns: true, relay: LINK.unavailable, bound: false, eps: (p) => [lanEndpoint(p)] }],
    ['auto, tunnel host', MODE.auto, ZF.tunnelHost, { lan: true, mdns: true, relay: LINK.on, bound: true, eps: (p) => [lanEndpoint(p), relayEndpointOf(ZF.tunnelHost)] }],
  ])
  for (const [part, mode, tunnelHost, want] of MODE_TABLE) {
    caseTest(sdk, ID.mode, part, `configure({${mode}, ${tunnelHost}}) → LAN ${want.lan ? 'bound' : 'not bound'}, mDNS ${want.mdns ? 'configured' : 'not'}, origin ${want.bound ? 'bound' : 'not bound'}, relay ${want.relay}; endpoints LAN then relay`, async (t) => {
      const w = await linkWorld(t, sdk)
      await w.link.configure(plan(mode, tunnelHost))
      const status = w.link.status()
      const identity = await w.identity.load()
      assert.equal(status.open, true)
      assert.equal(status.lan.state, want.lan ? LINK.on : LINK.off)
      assert.equal(status.relay, want.relay)
      assert.equal(w.origins.live().length, want.bound ? 1 : 0, 'origins bound: ' + w.origins.live().length)
      assert.deepEqual(originOf(w.link), want.bound ? boundOrigin(tunnelHost) : undefined)
      if (want.bound) {
        assert.equal(w.origins.made.length, 1)
        assert.equal(w.origins.made[0].options.instanceId, identity.instanceId)
        assert.equal(typeof w.origins.made[0].options.accept, 'function')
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
  caseTest(sdk, ID.uc, 'through the tunnel origin', "internet mode with the real tunnel origin: Node's WebSocket client at the origin's service (/v1/connect?id=<instance id>) carries the phone's pinned TLS to the same listener; Host <id>.fishball.invalid is served and marked", async (t) => {
    const { createTunnelOrigin } = await zcp(sdk, 'origin')
    const w = await linkWorld(t, sdk, { createOrigin: ({ instanceId, accept }) => createTunnelOrigin({ createServer: http.createServer, instanceId, accept, timers: globalThis }) })
    await w.link.configure(plan(MODE.internet, ZF.tunnelHost))
    const origin = w.link.origin()
    assert.equal(origin?.host, ZF.tunnelHost)
    assert.match(origin?.service ?? '', /^http:\/\/127\.0\.0\.1:\d+$/)
    const instanceId = w.link.identity().instanceId
    const socket = await wsDuplex(origin.service.replace(/^http:/, 'ws:') + connectPath(instanceId))
    t.after(() => socket.destroy())
    const res = await pinnedRequest({ socket, fingerprint: w.link.identity().fingerprint, hostHeader: instanceId + PHONE_HOST.virtualSuffix, path: PATHS.pairExchange, body: '' })
    assert.equal(res.status, HTTP_STATUS.ok, res.text)
    assert.deepEqual(w.seen.map((s) => [s.path, s.marked]), [[PATHS.pairExchange, true]])
  })

  // ---------------------------------------------------------------- R2: each client's own address
  /** The link in `mode` (tunnel host set) over the real tunnel origin. */
  const tunnelWorld = async (t, mode) => {
    const { createTunnelOrigin } = await zcp(sdk, 'origin')
    const w = await linkWorld(t, sdk, { createOrigin: ({ instanceId, accept }) => createTunnelOrigin({ createServer: http.createServer, instanceId, accept, timers: globalThis }) })
    await w.link.configure(plan(mode, ZF.tunnelHost))
    w.instanceId = w.link.identity().instanceId
    /** One pinned request through a new WebSocket from `clientIp`. */
    w.viaTunnel = async (clientIp, path = PATHS.pairExchange) => {
      const socket = await wsDuplex(w.link.origin().service.replace(/^http:/, 'ws:') + connectPath(w.instanceId), clientIp)
      t.after(() => socket.destroy())
      return pinnedRequest({ socket, fingerprint: w.link.identity().fingerprint, hostHeader: w.instanceId + PHONE_HOST.virtualSuffix, path, body: '' })
    }
    return w
  }
  for (const [part, value] of [['IPv4', CLIENT_IP.v4], ['IPv6', CLIENT_IP.v6]]) {
    caseTest(sdk, ID.address, 'tunnel ' + part, `through the real tunnel origin with ${CLIENT_IP.header}: ${value}: the route handler's req.socket.remoteAddress is exactly ${value}`, async (t) => {
      const w = await tunnelWorld(t, MODE.internet)
      const res = await w.viaTunnel(value)
      assert.equal(res.status, HTTP_STATUS.ok, res.text)
      assert.deepEqual(w.seen.map((s) => s.address), [value])
    })
  }
  caseTest(sdk, ID.address, 'two tunnel clients', 'two WebSockets with two client addresses, each requesting every route: each request is seen with its own client\'s address (two different addresses)', async (t) => {
    const w = await tunnelWorld(t, MODE.internet)
    for (const value of [CLIENT_IP.v4, CLIENT_IP.otherV4]) {
      for (const path of ROUTED) {
        const res = await w.viaTunnel(value, path)
        assert.equal(res.status, HTTP_STATUS.ok, path + ': ' + res.text)
      }
    }
    assert.deepEqual(w.seen.map((s) => s.address), [...ROUTED.map(() => CLIENT_IP.v4), ...ROUTED.map(() => CLIENT_IP.otherV4)])
  })
  caseTest(sdk, ID.address, 'LAN keeps the TCP peer', 'auto with a tunnel host: a LAN request is seen with its TCP peer (loopback here), a tunnel request with its client address', async (t) => {
    const w = await tunnelWorld(t, MODE.auto)
    const port = w.link.status().lan.port
    const lan = await pinnedRequest({ port, fingerprint: w.link.identity().fingerprint, hostHeader: ZF.loopback + ':' + port, path: PATHS.pairExchange, body: '' })
    assert.equal(lan.status, HTTP_STATUS.ok, lan.text)
    const relayed = await w.viaTunnel(CLIENT_IP.v4)
    assert.equal(relayed.status, HTTP_STATUS.ok, relayed.text)
    assert.deepEqual([plainV4(w.seen[0].address), w.seen[1].address], [ZF.loopback, CLIENT_IP.v4])
  })

  // ---------------------------------------------------------------- R3: the LAN listener's connection cap
  caseTest(sdk, ID.cap, 'maxConnections', `lan: the HTTPS server the link made has maxConnections ${PHONE_LISTENER.maxConnections}`, async (t) => {
    const w = await linkWorld(t, sdk)
    await w.link.configure(plan(MODE.lan))
    assert.ok(w.servers.length > 0, 'createServer was not used')
    assert.deepEqual(w.servers.map((s) => s.maxConnections), w.servers.map(() => PHONE_LISTENER.maxConnections))
  })

  // ---------------------------------------------------------------- R3: a listening server's later error
  /** [row, the plan, the server of the link's own that errs] */
  const SERVER_ERRORS = Object.freeze([
    ['LAN listener', plan(MODE.lan), (w) => w.servers[0]],
    ['tunnel origin', plan(MODE.internet, ZF.tunnelHost), (w) => w.originServers[0]],
  ])
  for (const [part, chosen, serverOf] of SERVER_ERRORS) {
    caseTest(sdk, ID.errors, part, `${part} listening, its server emits 'error' (${ZF.acceptErrorCode}): no throw; the link's logger warns ${LOG.serverFailed} with the code; the link stays open`, async (t) => {
      const { createTunnelOrigin } = await zcp(sdk, 'origin')
      const originServers = []
      const w = await linkWorld(t, sdk, {
        createOrigin: ({ instanceId, accept, logger }) => createTunnelOrigin({ createServer: (...args) => { const s = http.createServer(...args); originServers.push(s); return s }, instanceId, accept, timers: globalThis, logger }),
      })
      w.originServers = originServers
      await w.link.configure(chosen)
      const server = serverOf(w)
      assert.ok(server?.listening, 'the ' + part + ' server is not listening')
      assert.doesNotThrow(() => server.emit('error', serverError()))
      const warned = w.logger.lines.filter((l) => l.level === 'warn' && l.text.includes(LOG.serverFailed))
      assert.equal(warned.length, 1, JSON.stringify(w.logger.lines))
      assert.ok(warned[0].text.includes(ZF.acceptErrorCode), warned[0].text)
      assert.equal(w.link.status().open, true)
    })
  }

  caseTest(sdk, ID.st, 'off', 'a new link: not open, LAN off, relay off, no endpoint, no origin', async (t) => {
    const w = await linkWorld(t, sdk)
    const status = w.link.status()
    assert.deepEqual([status.open, status.lan.state, status.relay], [false, LINK.off, LINK.off])
    assert.deepEqual(plainEndpoints(w.link), [])
    assert.equal(w.link.origin(), undefined)
  })
  caseTest(sdk, ID.st, 'on → off', 'configure(undefined) after auto with a tunnel host: not open, the listener refuses connections, the origin closed, mDNS stopped, no endpoint, relay off', async (t) => {
    const w = await linkWorld(t, sdk)
    await w.link.configure(plan(MODE.auto, ZF.tunnelHost))
    const port = w.link.status().lan.port
    await w.link.configure(undefined)
    const status = w.link.status()
    assert.deepEqual([status.open, status.lan.state], [false, LINK.off])
    assert.equal(await refused(port), true, 'the listener still accepts connections')
    assert.deepEqual(w.origins.live(), [], 'the origin was not closed')
    assert.equal(w.link.origin(), undefined)
    assert.equal(status.relay, LINK.off)
    assert.equal(w.mdns.configures.at(-1), undefined, 'mDNS was not stopped')
    assert.deepEqual(plainEndpoints(w.link), [])
  })
  caseTest(sdk, ID.st, 'lan → internet', 'switching lan → internet (tunnel host set): the LAN listener closes, mDNS stops, the origin is bound; back to lan: the origin closes, relay off, no relay endpoint', async (t) => {
    const w = await linkWorld(t, sdk)
    await w.link.configure(plan(MODE.lan))
    const port = w.link.status().lan.port
    await w.link.configure(plan(MODE.internet, ZF.tunnelHost))
    assert.equal(w.link.status().lan.state, LINK.off)
    assert.equal(await refused(port), true, 'the LAN listener stayed open in internet mode')
    assert.equal(w.mdns.configures.at(-1), undefined)
    assert.equal(w.origins.live().length, 1)
    await w.link.configure(plan(MODE.lan, ZF.tunnelHost))
    assert.deepEqual(w.origins.live(), [], 'the origin stayed bound in lan mode')
    assert.equal(w.link.origin(), undefined)
    assert.equal(w.link.status().relay, LINK.off)
    assert.ok(plainEndpoints(w.link).every((e) => e.type === ENDPOINT.lan))
  })
  caseTest(sdk, ID.origin, 'tunnel host → null', 'auto with a tunnel host, then auto with null: the origin closes; relay unavailable; only the LAN endpoint', async (t) => {
    const w = await linkWorld(t, sdk)
    await w.link.configure(plan(MODE.auto, ZF.tunnelHost))
    await w.link.configure(plan(MODE.auto, null))
    assert.deepEqual(w.origins.live(), [])
    assert.equal(w.link.origin(), undefined)
    assert.equal(w.link.status().relay, LINK.unavailable)
    assert.deepEqual(plainEndpoints(w.link), [lanEndpoint(w.link.status().lan.port)])
  })
  caseTest(sdk, ID.origin, 'host changed', 'auto with a tunnel host, then another tunnel host: the same origin stays bound (one made, listened once, never closed); origin().host and the relay endpoint follow the new host', async (t) => {
    const w = await linkWorld(t, sdk)
    await w.link.configure(plan(MODE.auto, ZF.tunnelHost))
    await w.link.configure(plan(MODE.auto, ZF.otherTunnelHost))
    assert.deepEqual(w.origins.made.map((o) => [o.listens, o.closes]), [[1, 0]])
    assert.deepEqual(originOf(w.link), boundOrigin(ZF.otherTunnelHost))
    assert.deepEqual(plainEndpoints(w.link), [lanEndpoint(w.link.status().lan.port), relayEndpointOf(ZF.otherTunnelHost)])
    assert.equal(w.link.status().relay, LINK.on)
  })
  caseTest(sdk, ID.origin, 'mode changed', 'auto → internet with the same tunnel host: the origin stays bound (never closed)', async (t) => {
    const w = await linkWorld(t, sdk)
    await w.link.configure(plan(MODE.auto, ZF.tunnelHost))
    await w.link.configure(plan(MODE.internet, ZF.tunnelHost))
    assert.deepEqual(w.origins.made.map((o) => o.closes), [0])
    assert.deepEqual(originOf(w.link), boundOrigin(ZF.tunnelHost))
  })
  for (const mode of [MODE.internet, MODE.auto]) {
    caseTest(sdk, ID.origin, 'listen fails (' + mode + ')', `${mode} with a tunnel host whose origin cannot listen: a log line; no origin(); relay unavailable; no relay endpoint${mode === MODE.auto ? '; the LAN still bound' : ''}`, async (t) => {
      const w = await linkWorld(t, sdk, { failListen: true })
      await w.link.configure(plan(mode, ZF.tunnelHost))
      assert.ok(w.logger.lines.length > 0, 'the failure was not logged')
      assert.equal(w.link.origin(), undefined)
      assert.equal(w.link.status().relay, LINK.unavailable)
      assert.deepEqual(plainEndpoints(w.link).filter((e) => e.type === ENDPOINT.relay), [])
      if (mode === MODE.auto) assert.equal(w.link.status().lan.state, LINK.on)
    })
  }
  caseTest(sdk, ID.origin, 'plan undefined', 'configure(undefined) on a new link: no origin made, origin() undefined, relay off', async (t) => {
    const w = await linkWorld(t, sdk)
    await w.link.configure(undefined)
    assert.equal(w.origins.live().length, 0)
    assert.equal(w.link.origin(), undefined)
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
  caseTest(sdk, ID.st, 'same plan', 'configure(the same plan) twice: one origin bound once, the same port', async (t) => {
    const w = await linkWorld(t, sdk)
    await w.link.configure(plan(MODE.auto, ZF.tunnelHost))
    const port = w.link.status().lan.port
    await w.link.configure(plan(MODE.auto, ZF.tunnelHost))
    assert.deepEqual(w.origins.made.map((o) => [o.listens, o.closes]), [[1, 0]])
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
