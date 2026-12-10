/**
 * ZCP-ORIGIN: the tunnel origin (design §6.2): the loopback WebSocket origin the Cloudflare tunnel publishes and the
 * byte stream it hands to the phone listener.
 *
 * - Upgrade: Decision Table over the request (path, id, Origin, method, version, key, Upgrade) → 101 / 404 / 403 /
 *   400, one test per rule; plain HTTP requests are 404.
 * - Frames: Boundary Value on the payload length forms (125 / 126 / 65535 / 65536) both ways, the control payload
 *   (125 / 126) and the 1 MiB cap (1048576 / 1048577); Equivalence Partitioning over frame kinds (binary,
 *   continuation, ping, pong, close, text, reserved opcodes, unmasked, RSV bits, fragmented control).
 * - State Transition: not listening → listening (127.0.0.1, an OS port) → WebSockets open → close() (sockets ended,
 *   port() null); the keep-alive ping every 30 s on the injected timers.
 * - Use Case: Node's own WebSocket client carrying pinned TLS to an https server through the origin (Host
 *   <id>.fishball.invalid), with bodies spanning many frames.
 * - The lead, 2026-12-11 (audit round): R1 Decision Table over the client address header (missing / empty / not an
 *   IP / IPv4 / IPv6 / mapped) and its place after the 404 and 403 rules; the stream's remoteAddress. R4a State
 *   Transition of the idle count (pings 1..2, the 3rd tick drops a silent peer; any frame resets). R4b the
 *   fragmentation rule (Equivalence Partitioning over valid and invalid sequences). R4c Boundary Value on the
 *   connections not yet upgraded (32 kept, the 33rd dropped; an upgraded one no longer counts) and their idle limit.
 * - The lead, 2026-12-11 (R1): Boundary Value on the WebSockets of one client address (7 / 8 accepted, the 9th 429;
 *   another address unaffected; a close frees a slot) and the overall cap (32 over 4 addresses, the 33rd 503, judged
 *   before the per-address cap). R3: a listening server's later 'error' is logged (deps.logger) or silent, never thrown.
 * - Re-audit MED-A: the per-address cap counts per bucket (addressBucketOf: IPv4 itself, IPv6 its /64, a dotted IPv4
 *   tail as written). Equivalence Partitioning of addressBucketOf (IPv4 / compressed, uncompressed, upper-case IPv6 /
 *   dotted tail) with the /64 edges; Boundary Value through the origin: 8 addresses of one /64 fill its bucket, a 9th
 *   address of it is 429, another /64 and an IPv4 are accepted, a close frees a slot of the /64.
 * Level: component over src/phone/tunnel-origin.js with node:http, raw TCP clients (zcp-ws.mjs) and fake intervals.
 */
import assert from 'node:assert/strict'
import { createHash, generateKeyPairSync, randomBytes } from 'node:crypto'
import http from 'node:http'
import https from 'node:https'
import net from 'node:net'
import os from 'node:os'
import { Duplex } from 'node:stream'
import { caseTest } from 'dsh-connector-test-helpers/cases'
import { CERT, CLIENT_IP, HTTP_STATUS, LOG, PHONE_HOST, TUNNEL_ORIGIN, WS, ZCP_SUBJECT, ZF, ZWAIT } from './zcp-constants.mjs'
import { serverError, warnRecorder, within } from './zcp-fakes.mjs'
import { zcp } from './zcp-subject.mjs'
import { pinnedRequest } from './zcp-tls.mjs'
import { acceptOf, clientFrame, closeCodeOf, closePayload, connectPath, newKey, rawClient, serverFrame, upgradeHeaders, wsDuplex } from './zcp-ws.mjs'

const ID = Object.freeze({
  up: 'ZCP-ORIGIN-DT-01', plain: 'ZCP-ORIGIN-EP-01', frames: 'ZCP-ORIGIN-EP-02', len: 'ZCP-ORIGIN-BVA-01', cap: 'ZCP-ORIGIN-BVA-02',
  st: 'ZCP-ORIGIN-ST-01', codec: 'ZCP-ORIGIN-EP-03', uc: 'ZCP-ORIGIN-UC-01', perAddress: 'ZCP-ORIGIN-BVA-04', errors: 'ZCP-ORIGIN-ST-04',
  client: 'ZCP-ORIGIN-DT-02', idle: 'ZCP-ORIGIN-ST-02', frag: 'ZCP-ORIGIN-ST-03', plain2: 'ZCP-ORIGIN-BVA-03',
  bucket: 'ZCP-ORIGIN-EP-04', prefix: 'ZCP-ORIGIN-BVA-05',
})
const sleep = (ms) => new Promise((resolve) => setTimeout(resolve, ms))
/** Fixture: a body large enough to span many TLS records and WebSocket frames. */
const BIG_BODY_BYTES = 200 * 1024
const bytes = (n) => randomBytes(n)

/** Polls `check` until true (harness wait). */
async function until(check, label) {
  const end = Date.now() + ZWAIT.eventuallyMs
  while (!check()) {
    if (Date.now() > end) throw new Error('fbtest: ' + label + ' did not happen within ' + ZWAIT.eventuallyMs + ' ms')
    await new Promise((resolve) => setTimeout(resolve, ZWAIT.pollMs))
  }
}
/** Records what an accepted duplex delivers. */
function watch(duplex) {
  const seen = { duplex, received: Buffer.alloc(0), ended: false, closed: false }
  duplex.on('data', (chunk) => { seen.received = Buffer.concat([seen.received, chunk]) })
  duplex.on('end', () => { seen.ended = true })
  duplex.on('close', () => { seen.closed = true })
  duplex.on('error', () => {})
  return seen
}

/** A tunnel origin over node:http with fake intervals; `servers` are the servers it made, `accepted` the duplexes it handed on. */
export async function originWorld(t, sdk, { instanceId = ZF.instanceId, accept, logger } = {}) {
  const mod = await zcp(sdk, 'origin')
  const servers = []
  const intervals = []
  const timers = {
    setInterval: (fn, ms, ...args) => { const h = { fn, ms, args, cleared: false, unref() { return h }, ref() { return h }, hasRef: () => false }; intervals.push(h); return h },
    clearInterval: (h) => { if (h) h.cleared = true },
    setTimeout, clearTimeout, setImmediate, clearImmediate,
  }
  const accepted = []
  const origin = mod.createTunnelOrigin({
    createServer: (...args) => { const s = http.createServer(...args); servers.push(s); return s },
    instanceId,
    accept: accept ?? ((duplex) => { accepted.push(watch(duplex)) }),
    timers,
    ...(logger === undefined ? {} : { logger }),
  })
  for (const member of ZCP_SUBJECT.originMembers) assert.equal(typeof origin?.[member], 'function', 'the origin has no ' + member + '()')
  const clients = []
  const w = { mod, origin, servers, intervals, accepted, clients }
  w.client = () => { const c = rawClient(origin.port()); clients.push(c); return c }
  /** A client upgraded from `clientIp` and its accepted duplex. */
  w.open = async (clientIp = CLIENT_IP.v4) => {
    const before = accepted.length
    const c = w.client()
    const answer = await c.request({ headers: upgradeHeaders(newKey(), clientIp) })
    assert.equal(answer.status, WS.status.switching, answer.statusLine)
    await until(() => accepted.length > before, 'accept(duplex)')
    return { c, d: accepted[before] }
  }
  /** Fires every live keep-alive interval once. */
  w.tick = () => { for (const h of intervals.filter((i) => !i.cleared)) h.fn(...h.args) }
  t.after(async () => {
    for (const c of clients) c.destroy()
    await origin.close()
  })
  return w
}
const listening = async (t, sdk, options) => { const w = await originWorld(t, sdk, options); await w.origin.listen(); return w }

/** Every server frame until the payload bytes sum to `n` (keep-alive pings skipped). */
async function readData(c, n) {
  const frames = []
  let total = 0
  while (total < n) {
    const f = await c.dataFrame()
    frames.push(f)
    total += f.payload.length
  }
  return frames
}
/** Expects the next non-ping frame to be a close with `code`. */
async function expectClose(c, code, label) {
  const f = await c.dataFrame()
  assert.equal(f.opcode, WS.op.close, label + ': not a close frame but opcode ' + f.opcode)
  assert.equal(closeCodeOf(f), code, label + ': close code')
}

export function registerOriginCases(sdk) {
  // ---------------------------------------------------------------- listen / state
  caseTest(sdk, ID.st, 'not listening', 'a new origin: port() and service() are null', async (t) => {
    const w = await originWorld(t, sdk)
    assert.deepEqual([w.origin.port(), w.origin.service()], [null, null])
  })
  caseTest(sdk, ID.st, 'listening', 'listen() resolves the OS-chosen port; the server is bound to 127.0.0.1 only; service() = http://127.0.0.1:<port>', async (t) => {
    const w = await originWorld(t, sdk)
    const port = await w.origin.listen()
    assert.ok(Number.isInteger(port) && port > 0, 'port ' + port)
    assert.equal(w.origin.port(), port)
    assert.equal(w.origin.service(), TUNNEL_ORIGIN.service(port))
    assert.equal(w.servers.length, 1, 'createServer was not used once')
    assert.deepEqual([w.servers[0].address().address, w.servers[0].address().port], [TUNNEL_ORIGIN.loopback, port])
  })
  caseTest(sdk, ID.st, 'not on the LAN', 'a non-loopback IPv4 address of this computer is refused on the origin port (skipped with no such address)', async (t) => {
    const lan = Object.values(os.networkInterfaces()).flat().find((i) => i && !i.internal && (i.family === 'IPv4' || i.family === 4))
    if (!lan) { t.skip('no non-loopback IPv4 address on this computer'); return }
    const w = await listening(t, sdk)
    const refused = await new Promise((resolve) => {
      const s = net.connect({ host: lan.address, port: w.origin.port() })
      s.once('connect', () => { s.destroy(); resolve(false) })
      s.once('error', () => resolve(true))
    })
    assert.equal(refused, true, 'the origin answers on ' + lan.address)
  })
  caseTest(sdk, ID.st, 'close()', 'close() with a WebSocket open: the client connection ends, the duplex ends or closes, port() and service() are null, the port refuses new connections', async (t) => {
    const w = await listening(t, sdk)
    const port = w.origin.port()
    const { c, d } = await w.open()
    await w.origin.close()
    await c.endedWithin()
    await until(() => d.ended || d.closed, 'the duplex ending')
    assert.deepEqual([w.origin.port(), w.origin.service()], [null, null])
    const refused = await new Promise((resolve) => {
      const s = net.connect({ host: TUNNEL_ORIGIN.loopback, port })
      s.once('connect', () => { s.destroy(); resolve(false) })
      s.once('error', () => resolve(true))
    })
    assert.equal(refused, true, 'the port still accepts connections')
  })
  caseTest(sdk, ID.st, 'keep-alive', 'with a WebSocket open, an interval of exactly 30000 ms is set on the injected timers; firing it sends the client a ping', async (t) => {
    const w = await listening(t, sdk)
    const { c } = await w.open()
    const live = w.intervals.filter((i) => !i.cleared)
    assert.ok(live.length > 0, 'no keep-alive interval')
    assert.deepEqual([...new Set(live.map((i) => i.ms))], [WS.pingIntervalMs])
    w.tick()
    const f = await c.frame()
    assert.equal(f.opcode, WS.op.ping)
    assert.equal(f.masked, false, 'a server frame is masked')
  })

  // ---------------------------------------------------------------- plain HTTP
  for (const [part, method, path] of [['GET connect path, no upgrade', 'GET', connectPath()], ['GET /', 'GET', '/'], ['POST connect path', 'POST', connectPath()], ['GET other path', 'GET', ZF.unknownPath]]) {
    caseTest(sdk, ID.plain, part, `${method} ${path} without Upgrade → 404`, async (t) => {
      const w = await listening(t, sdk)
      const status = await new Promise((resolve, reject) => {
        const req = http.request({ host: TUNNEL_ORIGIN.loopback, port: w.origin.port(), method, path, agent: false }, (res) => { res.resume(); resolve(res.statusCode) })
        req.on('error', reject)
        req.end()
      })
      assert.equal(status, WS.status.notFound)
      assert.deepEqual(w.accepted, [])
    })
  }

  // ---------------------------------------------------------------- upgrade decision table
  caseTest(sdk, ID.up, 'accepted', 'GET /v1/connect?id=<instance id>, Upgrade websocket, version 13, a 16-byte key, no Origin → 101 with Upgrade/Connection and the RFC 6455 Sec-WebSocket-Accept; accept() gets one Duplex', async (t) => {
    const w = await listening(t, sdk)
    const key = newKey()
    const c = w.client()
    const answer = await c.request({ headers: upgradeHeaders(key) })
    assert.equal(answer.status, WS.status.switching, answer.statusLine)
    assert.equal(answer.headers.upgrade?.toLowerCase(), 'websocket')
    assert.ok(/\bupgrade\b/i.test(answer.headers.connection ?? ''), 'Connection: ' + answer.headers.connection)
    assert.equal(answer.headers['sec-websocket-accept'], acceptOf(key))
    await until(() => w.accepted.length === 1, 'accept(duplex)')
    assert.ok(w.accepted[0].duplex instanceof Duplex, 'accept() was not given a Duplex')
  })
  caseTest(sdk, ID.up, 'Upgrade in another case', 'Upgrade: WebSocket (RFC 6455: case-insensitive) → 101', async (t) => {
    const w = await listening(t, sdk)
    const answer = await w.client().request({ headers: { ...upgradeHeaders(), upgrade: 'WebSocket' } })
    assert.equal(answer.status, WS.status.switching, answer.statusLine)
  })
  const k = newKey()
  const REFUSED = Object.freeze([
    ['path with a suffix', { path: TUNNEL_ORIGIN.path + 'x' + '?id=' + ZF.instanceId }, WS.status.notFound],
    ['path with a slash', { path: TUNNEL_ORIGIN.path + '/?id=' + ZF.instanceId }, WS.status.notFound],
    ['root path', { path: '/?id=' + ZF.instanceId }, WS.status.notFound],
    ['other path', { path: ZF.unknownPath + '?id=' + ZF.instanceId }, WS.status.notFound],
    ['no id', { path: connectPath(null) }, WS.status.notFound],
    ['empty id', { path: connectPath('') }, WS.status.notFound],
    ['another instance id', { path: connectPath(ZF.otherInstanceId) }, WS.status.notFound],
    ['an Origin header', { headers: { ...upgradeHeaders(k), origin: ZF.foreignOrigin } }, WS.status.forbidden],
    ['Origin: null', { headers: { ...upgradeHeaders(k), origin: 'null' } }, WS.status.forbidden],
    ['POST', { method: 'POST' }, WS.status.badRequest],
    ['version 8', { headers: { ...upgradeHeaders(k), 'sec-websocket-version': '8' } }, WS.status.badRequest],
    ['version 14', { headers: { ...upgradeHeaders(k), 'sec-websocket-version': '14' } }, WS.status.badRequest],
    ['no version', { headers: (({ 'sec-websocket-version': _, ...rest }) => rest)(upgradeHeaders(k)) }, WS.status.badRequest],
    ['no key', { headers: (({ 'sec-websocket-key': _, ...rest }) => rest)(upgradeHeaders(k)) }, WS.status.badRequest],
    ['15-byte key', { headers: upgradeHeaders(newKey(WS.keyBytes - 1)) }, WS.status.badRequest],
    ['17-byte key', { headers: upgradeHeaders(newKey(WS.keyBytes + 1)) }, WS.status.badRequest],
    ['key not base64', { headers: upgradeHeaders('!!!!!!!!!!!!!!!!!!!!!!!!') }, WS.status.badRequest],
    ['Upgrade: h2c', { headers: { ...upgradeHeaders(k), upgrade: 'h2c' } }, WS.status.badRequest],
  ])
  for (const [part, request, status] of REFUSED) {
    caseTest(sdk, ID.up, part, `${part} → ${status}, then the connection is closed; accept() not called`, async (t) => {
      const w = await listening(t, sdk)
      const c = w.client()
      const answer = await c.request(request)
      assert.equal(answer.status, status, answer.statusLine)
      await c.endedWithin()
      assert.deepEqual(w.accepted, [])
    })
  }

  // ---------------------------------------------------------------- R1: the edge's client address
  const noIp = (headers = upgradeHeaders()) => { const { [CLIENT_IP.header]: _, ...rest } = headers; return rest }
  const CLIENT_REFUSED = Object.freeze([
    ['no client address', { headers: noIp() }, WS.status.badRequest],
    ...CLIENT_IP.invalid.map(([part, value]) => ['client address ' + part, { headers: upgradeHeaders(newKey(), value) }, WS.status.badRequest]),
    // The 404 and 403 rules are judged before the address, as before.
    ['no client address, other path', { path: ZF.unknownPath + '?id=' + ZF.instanceId, headers: noIp() }, WS.status.notFound],
    ['no client address, another instance id', { path: connectPath(ZF.otherInstanceId), headers: noIp() }, WS.status.notFound],
    ['no client address, an Origin header', { headers: { ...noIp(), origin: ZF.foreignOrigin } }, WS.status.forbidden],
    ['client address not an IP, an Origin header', { headers: { ...upgradeHeaders(newKey(), CLIENT_IP.invalid[1][1]), origin: ZF.foreignOrigin } }, WS.status.forbidden],
  ])
  for (const [part, request, status] of CLIENT_REFUSED) {
    caseTest(sdk, ID.client, part, `${part} → ${status}, then the connection is closed; accept() not called`, async (t) => {
      const w = await listening(t, sdk)
      const c = w.client()
      const answer = await c.request(request)
      assert.equal(answer.status, status, answer.statusLine)
      await c.endedWithin()
      assert.deepEqual(w.accepted, [])
    })
  }
  for (const [part, value] of [['IPv4', CLIENT_IP.v4], ['IPv6', CLIENT_IP.v6], ['IPv4-mapped IPv6', CLIENT_IP.mapped]]) {
    caseTest(sdk, ID.client, 'client address ' + part, `${CLIENT_IP.header}: ${value} → 101; the accepted Duplex's remoteAddress is exactly ${value}`, async (t) => {
      const w = await listening(t, sdk)
      const c = w.client()
      const answer = await c.request({ headers: upgradeHeaders(newKey(), value) })
      assert.equal(answer.status, WS.status.switching, answer.statusLine)
      await until(() => w.accepted.length === 1, 'accept(duplex)')
      assert.equal(w.accepted[0].duplex.remoteAddress, value)
    })
  }
  caseTest(sdk, ID.client, 'two clients', 'two WebSockets with two client addresses → two Duplexes, each with its own remoteAddress', async (t) => {
    const w = await listening(t, sdk)
    for (const value of [CLIENT_IP.v4, CLIENT_IP.otherV4]) {
      const answer = await w.client().request({ headers: upgradeHeaders(newKey(), value) })
      assert.equal(answer.status, WS.status.switching, answer.statusLine)
    }
    await until(() => w.accepted.length === 2, 'accept(duplex) twice')
    assert.deepEqual(w.accepted.map((a) => a.duplex.remoteAddress).sort(), [CLIENT_IP.v4, CLIENT_IP.otherV4].sort())
  })

  // ---------------------------------------------------------------- R4a: a silent peer is dropped
  /** Fires the keep-alive once and expects a ping. */
  const pingTick = async (w, c, label) => {
    w.tick()
    const f = await c.frame()
    assert.equal(f.opcode, WS.op.ping, label + ': not a ping but opcode ' + f.opcode)
  }
  /** Fires the keep-alive once and expects the connection to end with no close frame. */
  const dropTick = async (w, c, d) => {
    w.tick()
    await c.endedWithin()
    assert.deepEqual(c.framesNow().filter((f) => f.opcode === WS.op.close).map((f) => f.opcode), [], 'a close frame was sent to a silent peer')
    await until(() => d.ended || d.closed, 'the duplex ending')
  }
  caseTest(sdk, ID.idle, 'silent peer', `no frame from the peer: ticks 1..${WS.idlePings} each send a ping; tick ${WS.idlePings + 1} ends the connection with no close frame`, async (t) => {
    const w = await listening(t, sdk)
    const { c, d } = await w.open()
    for (let i = 1; i <= WS.idlePings; i += 1) await pingTick(w, c, 'tick ' + i)
    await sleep(ZWAIT.quietMs)
    assert.equal(c.ended, false, 'dropped before tick ' + (WS.idlePings + 1))
    await dropTick(w, c, d)
  })
  /** [row, the frame the peer sends, how the case knows the origin read it] */
  const RESETS = Object.freeze([
    ['pong', () => clientFrame(WS.op.pong, Buffer.from('k')), async () => sleep(ZWAIT.quietMs)],
    ['ping', () => clientFrame(WS.op.ping, Buffer.from('k')), async (c) => { const f = await c.frame(); assert.equal(f.opcode, WS.op.pong) }],
    ['binary', () => clientFrame(WS.op.binary, Buffer.from('k')), async (c, d) => until(() => d.received.length === 1, 'the byte')],
  ])
  for (const [part, frame, read] of RESETS) {
    caseTest(sdk, ID.idle, 'reset by ' + part, `after ${WS.idlePings} unanswered pings the peer sends a ${part}: the count restarts — ${WS.idlePings} more ticks ping, the one after ends the connection`, async (t) => {
      const w = await listening(t, sdk)
      const { c, d } = await w.open()
      for (let i = 1; i <= WS.idlePings; i += 1) await pingTick(w, c, 'tick ' + i)
      await c.send(frame())
      await read(c, d)
      for (let i = 1; i <= WS.idlePings; i += 1) await pingTick(w, c, 'tick ' + i + ' after the ' + part)
      await dropTick(w, c, d)
    })
  }

  // ---------------------------------------------------------------- R4b: fragmentation
  const bin = (text, fin = true) => clientFrame(WS.op.binary, Buffer.from(text), { fin })
  const cont = (text, fin = true) => clientFrame(WS.op.continuation, Buffer.from(text), { fin })
  /** [row, the frames sent, the payload of the refused frame] */
  const FRAG_REFUSED = Object.freeze([
    ['continuation, nothing started', () => [cont('cd')], 'cd'],
    ['continuation FIN 0, nothing started', () => [cont('cd', false)], 'cd'],
    ['continuation after a whole binary', () => [bin('ab'), cont('cd')], 'cd'],
    ['continuation after a finished fragmented message', () => [bin('ab', false), cont('cd'), cont('ef')], 'ef'],
    ['binary inside a fragmented message', () => [bin('ab', false), bin('cd')], 'cd'],
    ['binary after a continuation FIN 0', () => [bin('ab', false), cont('cd', false), bin('ef')], 'ef'],
  ])
  for (const [part, frames, refusedPayload] of FRAG_REFUSED) {
    caseTest(sdk, ID.frag, part, `${part} → the server closes with ${WS.closeCode.protocol}; the stream ends`, async (t) => {
      const w = await listening(t, sdk)
      const { c, d } = await w.open()
      await c.send(Buffer.concat(frames()))
      await expectClose(c, WS.closeCode.protocol, part)
      await until(() => d.ended || d.closed, 'the duplex ending')
      // Bytes of the frames before the offending one may be read (pushed as received); never the refused frame's own.
      assert.ok(!d.received.toString().includes(refusedPayload), 'the refused frame was read: ' + d.received.toString())
    })
  }
  const FRAG_VALID = Object.freeze([
    ['fragmented then whole', () => [bin('ab', false), cont('cd'), bin('ef')], 'abcdef'],
    ['three fragments', () => [bin('ab', false), cont('cd', false), cont('ef')], 'abcdef'],
    ['pong inside a fragmented message', () => [bin('ab', false), clientFrame(WS.op.pong, Buffer.from('z')), cont('cd')], 'abcd'],
    ['two whole binaries', () => [bin('ab'), bin('cd')], 'abcd'],
  ])
  for (const [part, frames, expected] of FRAG_VALID) {
    caseTest(sdk, ID.frag, part, `${part} → the bytes ${expected} in order; no close frame`, async (t) => {
      const w = await listening(t, sdk)
      const { c, d } = await w.open()
      await c.send(Buffer.concat(frames()))
      await until(() => d.received.length >= expected.length, 'the bytes')
      await sleep(ZWAIT.quietMs)
      assert.equal(d.received.toString(), expected)
      assert.deepEqual(c.framesNow().filter((f) => f.opcode === WS.op.close), [])
      assert.equal(c.ended, false)
    })
  }

  // ---------------------------------------------------------------- R4c: connections not yet upgraded
  /** `n` plain TCP connections, each open (none upgraded). */
  const plainClients = async (w, n) => {
    const out = []
    for (let i = 0; i < n; i += 1) { const c = w.client(); await c.connected; out.push(c) }
    await sleep(ZWAIT.quietMs)
    return out
  }
  caseTest(sdk, ID.plain2, 'cap', `${WS.maxPlainConnections} connections not yet upgraded are kept; the ${WS.maxPlainConnections + 1}th is ended at once; one of the kept upgrades (101) and then no longer counts: a new connection is kept, the one after it is ended`, async (t) => {
    const w = await listening(t, sdk)
    const held = await plainClients(w, WS.maxPlainConnections)
    const extra = w.client()
    await extra.endedWithin()
    assert.deepEqual(held.filter((c) => c.ended).length, 0, 'a connection within the cap was ended')
    const answer = await held[0].request()
    assert.equal(answer.status, WS.status.switching, answer.statusLine)
    const [next] = await plainClients(w, 1)
    assert.equal(next.ended, false, 'a connection within the cap (after an upgrade) was ended')
    const over = w.client()
    await over.endedWithin()
    const late = await next.request()
    assert.equal(late.status, WS.status.switching, late.statusLine)
  })
  caseTest(sdk, ID.plain2, 'upgraded do not count', `one WebSocket open, then ${WS.maxPlainConnections} plain connections: all kept`, async (t) => {
    const w = await listening(t, sdk)
    await w.open()
    const held = await plainClients(w, WS.maxPlainConnections)
    assert.deepEqual(held.filter((c) => c.ended).length, 0)
  })
  caseTest(sdk, ID.plain2, 'idle (real time)', `a connection that sends nothing is still open ${WS.plainIdleMs - ZWAIT.socketMs} ms in and ended by ${WS.plainIdleMs + ZWAIT.socketMs} ms`, async (t) => {
    const w = await listening(t, sdk)
    const [c] = await plainClients(w, 1)
    await sleep(WS.plainIdleMs - ZWAIT.socketMs)
    assert.equal(c.ended, false, 'ended before the idle limit')
    await within(c.closed, 2 * ZWAIT.socketMs, 'the idle drop')
  })

  // ---------------------------------------------------------------- frames: the stream
  caseTest(sdk, ID.frames, 'binary in order', 'two binary frames → the duplex reads their bytes concatenated (message boundaries do not matter)', async (t) => {
    const w = await listening(t, sdk)
    const { c, d } = await w.open()
    await c.send(Buffer.concat([clientFrame(WS.op.binary, Buffer.from('hello ')), clientFrame(WS.op.binary, Buffer.from('world'))]))
    await until(() => d.received.length === 11, 'the bytes')
    assert.equal(d.received.toString(), 'hello world')
  })
  caseTest(sdk, ID.frames, 'continuation', 'binary (FIN 0) + ping + continuation (FIN 0) + continuation (FIN 1) → the bytes in order; the ping is answered by a pong with its payload', async (t) => {
    const w = await listening(t, sdk)
    const { c, d } = await w.open()
    await c.send(Buffer.concat([
      clientFrame(WS.op.binary, Buffer.from('ab'), { fin: false }),
      clientFrame(WS.op.ping, Buffer.from('p1')),
      clientFrame(WS.op.continuation, Buffer.from('cd'), { fin: false }),
      clientFrame(WS.op.continuation, Buffer.from('ef')),
    ]))
    await until(() => d.received.length === 6, 'the bytes')
    assert.equal(d.received.toString(), 'abcdef')
    const pong = await c.frame()
    assert.deepEqual([pong.opcode, pong.payload.toString(), pong.masked], [WS.op.pong, 'p1', false])
  })
  for (const n of [0, WS.maxControlPayload]) {
    caseTest(sdk, ID.len, 'ping ' + n, `a ping with ${n} payload bytes → a pong with the same payload`, async (t) => {
      const w = await listening(t, sdk)
      const { c } = await w.open()
      const payload = bytes(n)
      await c.send(clientFrame(WS.op.ping, payload))
      const pong = await c.frame()
      assert.equal(pong.opcode, WS.op.pong)
      assert.ok(pong.payload.equals(payload), 'the pong payload differs')
    })
  }
  caseTest(sdk, ID.frames, 'pong ignored', 'an unsolicited pong then a binary frame: the duplex reads only the binary bytes; the server sends nothing back', async (t) => {
    const w = await listening(t, sdk)
    const { c, d } = await w.open()
    await c.send(Buffer.concat([clientFrame(WS.op.pong, Buffer.from('zz')), clientFrame(WS.op.binary, Buffer.from('x'))]))
    await until(() => d.received.length === 1, 'the bytes')
    await new Promise((resolve) => setTimeout(resolve, ZWAIT.quietMs))
    assert.equal(d.received.toString(), 'x')
    assert.deepEqual(c.framesNow().filter((f) => f.opcode !== WS.op.ping), [])
  })
  for (const code of WS.validCloseCodes) {
    caseTest(sdk, ID.frames, 'client close ' + code, `the client sends close ${code} → the server echoes a close with ${code}; the duplex's readable side ends`, async (t) => {
      const w = await listening(t, sdk)
      const { c, d } = await w.open()
      await c.send(clientFrame(WS.op.close, closePayload(code)))
      await expectClose(c, code, 'the echo')
      await until(() => d.ended, 'the duplex end')
    })
  }
  caseTest(sdk, ID.frames, 'client close, no code', 'the client sends a close with an empty payload → the server answers a close with an empty payload; the duplex ends', async (t) => {
    const w = await listening(t, sdk)
    const { c, d } = await w.open()
    await c.send(clientFrame(WS.op.close))
    const f = await c.dataFrame()
    assert.deepEqual([f.opcode, f.payload.length], [WS.op.close, 0])
    await until(() => d.ended, 'the duplex end')
  })
  for (const [part, payload] of [['1-byte close payload', Buffer.from([0x03])], ...WS.invalidCloseCodes.map((code) => ['close code ' + code, closePayload(code)])]) {
    caseTest(sdk, ID.frames, part, `the client sends a close with ${part} → the server closes with ${WS.closeCode.protocol}`, async (t) => {
      const w = await listening(t, sdk)
      const { c } = await w.open()
      await c.send(clientFrame(WS.op.close, payload))
      await expectClose(c, WS.closeCode.protocol, part)
    })
  }
  // R1: the overall cap is reached over addresses that each stay within their own cap; it is judged first.
  const ADDRESSES_AT_CAP = WS.maxSockets / WS.maxSocketsPerAddress
  /** Opens `n` WebSockets from `clientIp`, each answered 101. */
  const openFrom = async (w, clientIp, n) => { const out = []; for (let i = 0; i < n; i += 1) out.push(await w.open(clientIp)); return out }
  /** One more upgrade from `clientIp` is refused with `status`, then the connection is closed; accept() not called for it. */
  const refusedFrom = async (w, clientIp, status) => {
    const before = w.accepted.length
    const extra = w.client()
    const answer = await extra.request({ headers: upgradeHeaders(newKey(), clientIp) })
    assert.equal(answer.status, status, answer.statusLine)
    await extra.endedWithin()
    assert.equal(w.accepted.length, before, 'accept() was called for a refused upgrade')
  }
  /** `ADDRESSES_AT_CAP` addresses with `WS.maxSocketsPerAddress` WebSockets each: the overall cap. */
  const fillOverall = async (w) => { for (let a = 0; a < ADDRESSES_AT_CAP; a += 1) await openFrom(w, CLIENT_IP.nth(a), WS.maxSocketsPerAddress) }
  for (const [part, extraIp] of [['a new address', CLIENT_IP.nth(ADDRESSES_AT_CAP)], ['an address already at its own cap (overall first)', CLIENT_IP.nth(0)]]) {
    caseTest(sdk, ID.cap, 'sockets, ' + part, `${WS.maxSockets} WebSockets over ${ADDRESSES_AT_CAP} addresses (${WS.maxSocketsPerAddress} each) are all accepted; one more upgrade from ${part} → ${WS.status.unavailable}, then closed, accept() not called for it`, async (t) => {
      const w = await listening(t, sdk)
      await fillOverall(w)
      assert.equal(w.accepted.length, WS.maxSockets)
      await refusedFrom(w, extraIp, WS.status.unavailable)
    })
  }

  // ---------------------------------------------------------------- R1: the per-address cap
  for (const n of [WS.maxSocketsPerAddress - 1, WS.maxSocketsPerAddress]) {
    caseTest(sdk, ID.perAddress, n + ' from one address', `${n} WebSockets from one address are all accepted (101), each a Duplex with that remoteAddress`, async (t) => {
      const w = await listening(t, sdk)
      await openFrom(w, CLIENT_IP.v4, n)
      assert.deepEqual(w.accepted.map((a) => a.duplex.remoteAddress), Array(n).fill(CLIENT_IP.v4))
    })
  }
  caseTest(sdk, ID.perAddress, 'one more from that address', `${WS.maxSocketsPerAddress} open from one address: the ${WS.maxSocketsPerAddress + 1}th upgrade from it → ${WS.status.tooMany}, then closed, accept() not called; the open ones stay open`, async (t) => {
    const w = await listening(t, sdk)
    const open = await openFrom(w, CLIENT_IP.v4, WS.maxSocketsPerAddress)
    await refusedFrom(w, CLIENT_IP.v4, WS.status.tooMany)
    assert.deepEqual(open.filter(({ c }) => c.ended), [], 'a WebSocket within the cap was ended')
  })
  for (const [part, other] of [['another IPv4', CLIENT_IP.otherV4], ['an IPv6', CLIENT_IP.v6]]) {
    caseTest(sdk, ID.perAddress, 'other address: ' + part, `${WS.maxSocketsPerAddress} open from ${CLIENT_IP.v4}: an upgrade from ${other} → 101 (the cap is per address)`, async (t) => {
      const w = await listening(t, sdk)
      await openFrom(w, CLIENT_IP.v4, WS.maxSocketsPerAddress)
      const { d } = await w.open(other)
      assert.equal(d.duplex.remoteAddress, other)
    })
  }
  /** Closes the open WebSocket `one` ({c, d}) cleanly and waits until the origin let it go. */
  const closeOne = async (one) => {
    await one.c.send(clientFrame(WS.op.close, closePayload(WS.closeCode.normal)))
    await expectClose(one.c, WS.closeCode.normal, 'the echo')
    one.c.destroy()
    await one.c.endedWithin()
    await until(() => one.d.ended || one.d.closed, 'the duplex ending')
    await sleep(ZWAIT.quietMs)
  }
  caseTest(sdk, ID.perAddress, 'after a close', `${WS.maxSocketsPerAddress} open from one address, the next refused ${WS.status.tooMany}; one of them closes: one new upgrade from it → 101, the one after → ${WS.status.tooMany} again (a refused upgrade did not take a slot)`, async (t) => {
    const w = await listening(t, sdk)
    const [first] = await openFrom(w, CLIENT_IP.v4, WS.maxSocketsPerAddress)
    await refusedFrom(w, CLIENT_IP.v4, WS.status.tooMany)
    await closeOne(first)
    await w.open(CLIENT_IP.v4)
    await refusedFrom(w, CLIENT_IP.v4, WS.status.tooMany)
  })

  // ---------------------------------------------------------------- MED-A: the cap's address buckets
  for (const [part, address, bucket] of CLIENT_IP.buckets) {
    caseTest(sdk, ID.bucket, part, `addressBucketOf('${address}') → '${bucket}'`, async () => {
      const { addressBucketOf } = await zcp(sdk, 'origin')
      assert.equal(addressBucketOf(address), bucket)
    })
  }
  caseTest(sdk, ID.bucket, 'adjacent /64s differ', `addressBucketOf: two addresses of ${CLIENT_IP.prefix64} share a bucket; ${CLIENT_IP.nextPrefix} (the next /64) is in another`, async () => {
    const { addressBucketOf } = await zcp(sdk, 'origin')
    assert.equal(addressBucketOf(CLIENT_IP.inPrefix(0)), addressBucketOf(CLIENT_IP.inPrefix(WS.maxSocketsPerAddress)))
    assert.notEqual(addressBucketOf(CLIENT_IP.nextPrefix), addressBucketOf(CLIENT_IP.inPrefix(0)))
  })
  /** One WebSocket from each of the first `WS.maxSocketsPerAddress` addresses of the /64: its bucket full. */
  const fillPrefix = async (w) => { const out = []; for (let i = 0; i < WS.maxSocketsPerAddress; i += 1) out.push(await w.open(CLIENT_IP.inPrefix(i))); return out }
  const NEXT_IN_PREFIX = CLIENT_IP.inPrefix(WS.maxSocketsPerAddress)
  caseTest(sdk, ID.prefix, 'one /64 full', `${WS.maxSocketsPerAddress} WebSockets from ${WS.maxSocketsPerAddress} different addresses of ${CLIENT_IP.prefix64} are accepted; one from yet another address of it → ${WS.status.tooMany}, accept() not called; the open ones stay open`, async (t) => {
    const w = await listening(t, sdk)
    const open = await fillPrefix(w)
    assert.deepEqual(w.accepted.map((a) => a.duplex.remoteAddress), open.map((_, i) => CLIENT_IP.inPrefix(i)))
    await refusedFrom(w, NEXT_IN_PREFIX, WS.status.tooMany)
    assert.deepEqual(open.filter(({ c }) => c.ended), [], 'a WebSocket within the cap was ended')
  })
  for (const [part, other] of [['the next /64', CLIENT_IP.nextPrefix], ['an IPv4', CLIENT_IP.v4]]) {
    caseTest(sdk, ID.prefix, 'other bucket: ' + part, `${CLIENT_IP.prefix64} full: an upgrade from ${other} → 101 (another bucket)`, async (t) => {
      const w = await listening(t, sdk)
      await fillPrefix(w)
      const { d } = await w.open(other)
      assert.equal(d.duplex.remoteAddress, other)
    })
  }
  caseTest(sdk, ID.prefix, 'after a close', `${CLIENT_IP.prefix64} full, the next address of it refused ${WS.status.tooMany}; one of its WebSockets closes: that next address → 101, one more address of it → ${WS.status.tooMany}`, async (t) => {
    const w = await listening(t, sdk)
    const [first] = await fillPrefix(w)
    await refusedFrom(w, NEXT_IN_PREFIX, WS.status.tooMany)
    await closeOne(first)
    await w.open(NEXT_IN_PREFIX)
    await refusedFrom(w, CLIENT_IP.inPrefix(WS.maxSocketsPerAddress + 1), WS.status.tooMany)
  })

  // ---------------------------------------------------------------- R3: a listening server's later error
  /** [row, the origin's logger option (undefined: none given), whether a warn is expected] */
  const SERVER_ERRORS = Object.freeze([['deps.logger given', true], ['no logger (silent default)', false]])
  for (const [part, given] of SERVER_ERRORS) {
    caseTest(sdk, ID.errors, part, `listening, the server emits 'error' (${ZF.acceptErrorCode}): no throw, the origin keeps its port${given ? '; logger.warn(LOG.format, LOG.serverFailed, ' + ZF.acceptErrorCode + ')' : ''}`, async (t) => {
      const logger = warnRecorder()
      const w = await listening(t, sdk, given ? { logger } : {})
      const port = w.origin.port()
      assert.doesNotThrow(() => w.servers[0].emit('error', serverError()))
      assert.deepEqual(logger.warns, given ? [[LOG.format, LOG.serverFailed, ZF.acceptErrorCode]] : [])
      assert.equal(w.origin.port(), port)
      await w.open()
    })
  }
  caseTest(sdk, ID.frames, 'writes out', 'bytes written to the duplex reach the client as unmasked binary (or continuation) frames whose payloads concatenate to them', async (t) => {
    const w = await listening(t, sdk)
    const { c, d } = await w.open()
    const sent = [bytes(10), bytes(WS.len16Marker), bytes(WS.len16Max + 1)]
    for (const chunk of sent) d.duplex.write(chunk)
    const all = Buffer.concat(sent)
    const frames = await readData(c, all.length)
    assert.ok(frames.every((f) => (f.opcode === WS.op.binary || f.opcode === WS.op.continuation) && !f.masked && f.rsv === 0), JSON.stringify(frames.map((f) => [f.opcode, f.masked, f.rsv])))
    assert.ok(Buffer.concat(frames.map((f) => f.payload)).equals(all), 'the bytes differ')
  })
  const CLOSES = Object.freeze([
    ['text frame', () => clientFrame(WS.op.text, Buffer.from('hi')), WS.closeCode.unsupported],
    ...WS.unknownOps.map((op) => ['opcode 0x' + op.toString(16), () => clientFrame(op, Buffer.from('x')), WS.closeCode.unsupported]),
    ['unmasked binary', () => clientFrame(WS.op.binary, Buffer.from('x'), { masked: false }), WS.closeCode.protocol],
    ...WS.rsv.map(([name, bit]) => [name + ' set', () => clientFrame(WS.op.binary, Buffer.from('x'), { rsv: bit }), WS.closeCode.protocol]),
    ['fragmented ping', () => clientFrame(WS.op.ping, Buffer.from('x'), { fin: false }), WS.closeCode.protocol],
    ['ping of 126 bytes', () => clientFrame(WS.op.ping, bytes(WS.maxControlPayload + 1)), WS.closeCode.protocol],
    ['close of 126 bytes', () => clientFrame(WS.op.close, Buffer.concat([closePayload(WS.closeCode.normal), bytes(WS.maxControlPayload - 1)])), WS.closeCode.protocol],
    ['binary of 1 MiB + 1', () => clientFrame(WS.op.binary, bytes(WS.maxPayload + 1)), WS.closeCode.tooBig],
  ])
  for (const [part, frame, code] of CLOSES) {
    caseTest(sdk, part.startsWith('binary of') ? ID.cap : ID.frames, part, `${part} → the server closes with ${code}; nothing of it is read`, async (t) => {
      const w = await listening(t, sdk)
      const { c, d } = await w.open()
      await c.send(frame())
      await expectClose(c, code, part)
      assert.equal(d.received.length, 0, 'bytes of a refused frame were read')
    })
  }
  caseTest(sdk, ID.cap, 'binary of 1 MiB', 'a binary frame of exactly 1048576 bytes is read whole', async (t) => {
    const w = await listening(t, sdk)
    const { c, d } = await w.open()
    const payload = bytes(WS.maxPayload)
    await c.send(clientFrame(WS.op.binary, payload))
    await until(() => d.received.length >= payload.length, 'the bytes')
    assert.ok(d.received.equals(payload), 'the bytes differ')
    assert.deepEqual(c.framesNow().filter((f) => f.opcode === WS.op.close), [])
  })
  for (const n of [WS.len7Max, WS.len16Marker, WS.len16Max, WS.len16Max + 1]) {
    caseTest(sdk, ID.len, 'in ' + n, `a client frame of ${n} bytes (${n <= WS.len7Max ? '7-bit' : n <= WS.len16Max ? '16-bit' : '64-bit'} length) is read exactly`, async (t) => {
      const w = await listening(t, sdk)
      const { c, d } = await w.open()
      const payload = bytes(n)
      await c.send(clientFrame(WS.op.binary, payload))
      await until(() => d.received.length >= n, 'the bytes')
      assert.ok(d.received.equals(payload))
    })
  }

  // ---------------------------------------------------------------- the exported codec
  caseTest(sdk, ID.codec, 'acceptKeyOf', 'acceptKeyOf(RFC 6455 §1.3 key) is the RFC\'s answer; a random key matches the independent computation', async () => {
    const { acceptKeyOf } = await zcp(sdk, 'origin')
    assert.equal(acceptKeyOf(WS.rfcKey), WS.rfcAccept)
    const key = newKey()
    assert.equal(acceptKeyOf(key), acceptOf(key))
  })
  for (const n of [0, WS.len7Max, WS.len16Marker, WS.len16Max, WS.len16Max + 1]) {
    caseTest(sdk, ID.len, 'encodeFrame ' + n, `encodeFrame(binary, ${n} bytes): FIN, opcode 2, unmasked, the ${n <= WS.len7Max ? '7-bit' : n <= WS.len16Max ? '16-bit' : '64-bit'} length form, the payload`, async () => {
      const { encodeFrame } = await zcp(sdk, 'origin')
      const payload = bytes(n)
      const frame = Buffer.from(encodeFrame(WS.op.binary, payload))
      const f = serverFrame(frame)
      assert.ok(f, 'not a whole frame')
      assert.equal(f.size, frame.length, 'trailing bytes')
      assert.deepEqual([f.fin, f.rsv, f.opcode, f.masked, f.len7], [true, 0, WS.op.binary, false, n <= WS.len7Max ? n : n <= WS.len16Max ? WS.len16Marker : WS.len64Marker])
      assert.ok(f.payload.equals(payload))
    })
  }
  for (const n of [0, WS.len7Max, WS.len16Marker, WS.len16Max + 1]) {
    caseTest(sdk, ID.codec, 'decodeFrame ' + n, `decodeFrame(a masked binary frame of ${n} bytes) → {fin: true, opcode: 2, payload unmasked, size: the frame's length}; any shorter prefix → undefined`, async () => {
      const { decodeFrame } = await zcp(sdk, 'origin')
      const payload = bytes(n)
      const frame = clientFrame(WS.op.binary, payload)
      const f = decodeFrame(Buffer.concat([frame, Buffer.from('tail')]))
      assert.deepEqual([f?.fin, f?.opcode, f?.size], [true, WS.op.binary, frame.length])
      assert.ok(Buffer.from(f.payload).equals(payload), 'the payload is not unmasked')
      for (const cut of [0, 1, frame.length - n - 1, frame.length - 1].filter((x) => x >= 0 && x < frame.length)) assert.equal(decodeFrame(frame.subarray(0, cut)), undefined, 'a prefix of ' + cut + ' bytes decoded')
    })
  }

  // ---------------------------------------------------------------- the phone's TLS through the origin
  caseTest(sdk, ID.uc, 'https through the WebSocket', "Node's WebSocket client to the origin, TLS pinned to the server key over it, an https server fed by server.emit('connection'): a 200 KB POST is echoed whole, Host <id>.fishball.invalid", async (t) => {
    const { selfSignedCertificate, fingerprintOf } = await zcp(sdk, 'cert')
    const keys = generateKeyPairSync(CERT.keyType, { namedCurve: CERT.curve })
    const virtualHost = ZF.instanceId + PHONE_HOST.virtualSuffix
    const hosts = []
    const server = https.createServer({ key: keys.privateKey.export({ type: 'pkcs8', format: 'pem' }), cert: selfSignedCertificate(keys, new Date()) }, (req, res) => {
      hosts.push(req.headers.host)
      const chunks = []
      req.on('data', (c) => chunks.push(c))
      req.on('end', () => {
        const body = Buffer.concat(chunks)
        res.writeHead(HTTP_STATUS.ok, { 'content-type': 'text/plain', 'x-fbtest-sha256': createHash('sha256').update(body).digest('hex') })
        res.end(body)
      })
    })
    t.after(() => server.close())
    const w = await originWorld(t, sdk, { accept: (duplex) => { server.emit('connection', duplex) } })
    await w.origin.listen()
    const url = w.origin.service().replace(/^http:/, 'ws:') + connectPath()
    const socket = await wsDuplex(url)
    t.after(() => socket.destroy())
    const body = randomBytes(BIG_BODY_BYTES).toString('base64')
    const res = await within(pinnedRequest({ socket, fingerprint: fingerprintOf(keys.publicKey), hostHeader: virtualHost, path: '/fbtest', body }), ZWAIT.eventuallyMs, 'the request')
    assert.equal(res.status, HTTP_STATUS.ok)
    assert.equal(res.headers['x-fbtest-sha256'], createHash('sha256').update(body).digest('hex'), 'the server read another body')
    assert.equal(res.text, body, 'the echoed body differs')
    assert.deepEqual(hosts, [virtualHost])
  })
}
