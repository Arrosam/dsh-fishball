/**
 * DOOR3: the tunnel door (token-first item 3, the lead's R2, 2026-12-11; ARCH §3.1–§3.4).
 * createTunnelDoor({createServer, routes, marks, hostname, logger}) → {open(), close(), status()}; createRequestMarks().
 *
 * - State Transition on the door: closed → open (127.0.0.1, an OS port) → open again (same port) → closed (every
 *   connection ended, a held response included).
 * - Decision Table on the filter, in its order F1 peer → F2 exact path → F3 Host → F4 cf-connecting-ip → F5 in-flight
 *   caps → F6 mark + handler; each refusal: its status, an empty body, Connection: close, no handler run; rows where
 *   two steps fail show which comes first.
 * - Equivalence Partitioning: peers (the three loopback forms; IPv4 / IPv6 others), request-targets (query, trailing
 *   slash, percent-encoding, dot segment, double slash, absolute form, case), Host (exact, upper case, with port,
 *   another, loopback, twice, no current hostname), cf-connecting-ip (absent, twice, a list, garbage, empty, with a
 *   port; IPv4, IPv6, IPv4-mapped).
 * - Boundary Value Analysis on the caps: 32 in flight pass and the 33rd is 503; 8 per bucket pass and the 9th is
 *   429; the bucket is the IPv4 address or the IPv6 /64, an IPv4-mapped address staying whole; a freed slot.
 * Level: the door module over a real node:http server on loopback, driven by a raw HTTP client (raw-http.mjs); the
 * peer address is set on the accepted socket by the injected createServer (the bind is loopback, so a non-loopback
 * peer cannot be dialled for real). Route handlers are recording stand-ins.
 */
import assert from 'node:assert/strict'
import http from 'node:http'
import net from 'node:net'
import { deferred } from 'dsh-test-support/wait'
import { until } from 'dsh-connector-test-helpers/wait'
import { DOOR, PATHS, TUNNEL_FIXTURE as F } from './constants.mjs'
import { recordingLogger } from './fakes.mjs'
import { rawExchange } from './raw-http.mjs'
import { item3Module } from './subject.mjs'

const ID = Object.freeze({ st: 'DOOR3-ST-01', dt: 'DOOR3-DT-01', peer: 'DOOR3-EP-01', target: 'DOOR3-EP-02', host: 'DOOR3-EP-03', caller: 'DOOR3-EP-04', caps: 'DOOR3-BVA-01', marks: 'DOOR3-EP-05', indep: 'DOOR3-INDEP-01' })
/** Fixture: the stand-in handlers' answer, callers' addresses, harness waits. */
const HANDLER = Object.freeze({ status: 200, body: 'fbtest-door-handler' })
const CALLER = Object.freeze({ v4: '203.0.113.7', otherV4: '198.51.100.20', v6: '2001:db8:0:7::1', mapped: '::ffff:192.0.2.1', otherMapped: '::ffff:192.0.2.2' })
const WAIT = Object.freeze({ arriveMs: 5000, closeMs: 3000, freeMs: 200, pollMs: 10, answerMs: 2000 })
/** Fixture: a body a request declares and never sends; what a failing handler wrote before it threw. */
const UNSENT_BODY_BYTES = 1048576
const PARTIAL = Object.freeze({ declared: '100', written: 'fbtest-partial' })
const STATUS = Object.freeze({ forbidden: 403, notFound: 404, tooMany: 429, unavailable: 503, serverError: 500 })
const SERVED = Object.freeze([PATHS.ticket, PATHS.token, PATHS.mcp])

/**
 * The door over stand-in handlers for the three served paths. `env.peer` (when set) is the remote address every
 * accepted socket reports; `env.holding` makes each handler wait for its own release; `env.throws` makes it throw.
 */
async function doorWorld(t, sdk, { open = true } = {}) {
  const mod = await item3Module(sdk)
  const marks = mod.createRequestMarks()
  const env = { marks, hostname: F.hostname, peer: undefined, holding: false, throws: false, throwsAfterHead: false, failListens: 0, arrivals: [], held: [], servers: [] }
  const createServer = (...args) => {
    const server = http.createServer(...args)
    env.servers.push(server)
    // `env.failListens` > 0: this server's listen fails as a taken port would (EADDRINUSE), once per count.
    if (env.failListens > 0) {
      env.failListens -= 1
      server.listen = function () {
        process.nextTick(() => this.emit('error', Object.assign(new Error('fbtest: listen EADDRINUSE'), { code: 'EADDRINUSE' })))
        return this
      }
    }
    server.prependListener('connection', (socket) => {
      if (env.peer !== undefined) Object.defineProperty(socket, 'remoteAddress', { value: env.peer, configurable: true })
    })
    return server
  }
  const handler = async (req, res) => {
    env.arrivals.push({ method: req.method, url: req.url, address: marks.addressOf(req), owns: marks.owns(req.headers) })
    if (env.throws) throw new Error('fbtest: a handler failure')
    if (env.throwsAfterHead) {
      res.writeHead(HANDLER.status, { 'content-type': 'text/plain', 'content-length': PARTIAL.declared })
      res.write(PARTIAL.written)
      throw new Error('fbtest: a handler failure after its head')
    }
    if (env.holding) {
      const d = deferred()
      env.held.push(d)
      await d.promise
    }
    res.writeHead(HANDLER.status, { 'content-type': 'text/plain' })
    res.end(HANDLER.body)
  }
  env.routes = new Map(SERVED.map((p) => [p, handler]))
  env.logger = recordingLogger()
  env.door = mod.createTunnelDoor({ createServer, routes: env.routes, marks, hostname: () => env.hostname, logger: env.logger })
  t.after(async () => {
    for (const d of env.held) d.resolve()
    await env.door.close()
  })
  if (open) env.port = await env.door.open()
  return env
}

/** One request through the door: Host and cf-connecting-ip default to the current hostname and CALLER.v4 (null: omitted). */
function send(env, { method = 'POST', target = PATHS.mcp, host = env.hostname ?? F.hostname, cf = CALLER.v4, extra = [], contentLength, onSocket } = {}) {
  const headers = [...(host === null ? [] : [['Host', host]]), ...(cf === null ? [] : [[DOOR.callerHeader, cf]]), ...extra]
  return rawExchange(env.port, { method, target, headers, contentLength, onSocket })
}
/** `pending`, or a failure naming `what` when it has not settled within WAIT.answerMs (a hang fails, never stalls the run). */
function within(pending, what) {
  let timer
  const late = new Promise((resolve, reject) => { timer = setTimeout(() => reject(new Error(what + ': no answer within ' + WAIT.answerMs + ' ms')), WAIT.answerMs) })
  return Promise.race([pending, late]).finally(() => clearTimeout(timer))
}
/** A refusal: `status`, empty body, Connection: close, and no handler ran for it. */
async function assertRefused(env, pending, status, extraHeaders = {}) {
  const before = env.arrivals.length
  const res = await pending
  assert.equal(res.status, status, `expected ${status}, got ${res.status} ${res.text}`)
  assert.equal(res.text, '', 'a refusal has a body')
  assert.equal(String(res.headers.connection ?? '').toLowerCase(), 'close', 'no Connection: close')
  for (const [k, v] of Object.entries(extraHeaders)) assert.equal(res.headers[k], v, k)
  assert.equal(env.arrivals.length, before, 'a handler ran for a refused request')
  return res
}
/** Passed: the handler's own answer came back and it saw the request. */
async function assertPassed(env, pending) {
  const before = env.arrivals.length
  const res = await pending
  assert.deepEqual([res.status, res.text], [HANDLER.status, HANDLER.body], 'not passed: ' + res.status + ' ' + res.text)
  assert.equal(env.arrivals.length, before + 1)
  return env.arrivals.at(-1)
}
/** Sends one request per address in `addresses` that its handler holds; resolves once all are in flight. `sockets` (optional) collects their client sockets. */
async function holdMany(env, addresses, sockets) {
  env.holding = true
  const target = env.arrivals.length + addresses.length
  const pending = addresses.map((cf) => send(env, { cf, onSocket: sockets && ((s) => sockets.push(s)) }).catch((e) => e))
  assert.ok(await until(() => env.arrivals.length >= target, WAIT.arriveMs, WAIT.pollMs), `harness: only ${env.arrivals.length} of ${target} reached a handler`)
  return pending
}
const range = (n, f) => Array.from({ length: n }, (_, i) => f(i))

/** Registers the door rows through `counter` (../support/case-count.mjs). */
export function registerDoorCases(sdk, counter) {
  const row = (id, part, title, fn) => counter.caseTest(sdk, id, part, title, (t) => fn(t))

  // ---------------------------------------------------------------- open / close
  row(ID.st, 'closed → open', 'status is {closed, null} before open; open() answers an OS-chosen port bound on 127.0.0.1; status {open, port}; a request reaches its handler', async (t) => {
    const env = await doorWorld(t, sdk, { open: false })
    assert.deepEqual({ ...env.door.status() }, { state: DOOR.state.closed, port: null })
    env.port = await env.door.open()
    assert.ok(Number.isInteger(env.port) && env.port > 0, 'port ' + env.port)
    assert.deepEqual({ ...env.door.status() }, { state: DOOR.state.open, port: env.port })
    assert.deepEqual(env.servers.map((s) => s.address()?.address), [DOOR.listenHost])
    await assertPassed(env, send(env))
  })
  row(ID.st, 'open while open', 'open() again answers the same port and makes no second server', async (t) => {
    const env = await doorWorld(t, sdk)
    assert.equal(await env.door.open(), env.port)
    assert.equal(env.servers.length, 1)
  })
  row(ID.st, 'open → closed', 'close(): status {closed, null} and the port refuses connections', async (t) => {
    const env = await doorWorld(t, sdk)
    await env.door.close()
    assert.deepEqual({ ...env.door.status() }, { state: DOOR.state.closed, port: null })
    await assert.rejects(new Promise((resolve, reject) => { const s = net.connect(env.port, DOOR.listenHost, () => { s.destroy(); resolve() }); s.on('error', reject) }))
  })
  row(ID.st, 'close with a held response', 'a handler that never answers does not block close(): it resolves within 3 s and the held connection ends', async (t) => {
    const env = await doorWorld(t, sdk)
    const [held] = await holdMany(env, [CALLER.v4])
    const closed = await Promise.race([env.door.close().then(() => true), new Promise((r) => setTimeout(() => r(false), WAIT.closeMs))])
    assert.equal(closed, true, 'close() waited on a held response')
    const outcome = await held
    assert.ok(outcome instanceof Error && outcome.closed, 'the held request got an answer instead of a closed connection: ' + JSON.stringify(outcome))
    assert.deepEqual({ ...env.door.status() }, { state: DOOR.state.closed, port: null })
  })

  // ---------------------------------------------------------------- F1 peer
  for (const peer of ['192.0.2.10', '2001:db8::10']) {
    row(ID.peer, 'not loopback: ' + peer, `a peer at ${peer} → 403, empty, Connection: close, no handler`, async (t) => {
      const env = await doorWorld(t, sdk)
      env.peer = peer
      await assertRefused(env, send(env), STATUS.forbidden)
    })
  }
  for (const peer of DOOR.loopbackPeers.slice(1)) {
    row(ID.peer, 'loopback: ' + peer, `a peer at ${peer} passes to the handler`, async (t) => {
      const env = await doorWorld(t, sdk)
      env.peer = peer
      await assertPassed(env, send(env))
    })
  }

  // ---------------------------------------------------------------- F2 the exact request-target
  row(ID.target, 'served paths', 'each of the three served paths, exactly, reaches its handler with req.url unchanged', async (t) => {
    const env = await doorWorld(t, sdk)
    for (const p of SERVED) assert.equal((await assertPassed(env, send(env, { target: p }))).url, p)
  })
  const TARGETS = Object.freeze([
    ['query', PATHS.mcp + '?x'],
    ['trailing slash', PATHS.mcp + '/'],
    ['percent-encoding', PATHS.mcp.slice(0, -1) + '%70'],
    ['percent-encoded letter', PATHS.mcp.slice(0, -3) + '%6Dcp'],
    ['dot segment', '/.' + PATHS.mcp],
    ['double slash', '/' + PATHS.mcp],
    ['absolute form', 'http://' + F.hostname + PATHS.mcp],
    ['other case', PATHS.mcp.toUpperCase()],
    ['unknown path', '/api/agent/oauth/authorize'],
    ['root', '/'],
  ])
  for (const [part, target] of TARGETS) {
    row(ID.target, part, `request-target ${target} → 404, empty, Connection: close, no handler`, async (t) => {
      const env = await doorWorld(t, sdk)
      await assertRefused(env, send(env, { target }), STATUS.notFound)
    })
  }

  // ---------------------------------------------------------------- F3 Host
  row(ID.host, 'upper case', 'Host = the hostname in upper case passes', async (t) => {
    const env = await doorWorld(t, sdk)
    await assertPassed(env, send(env, { host: F.hostname.toUpperCase() }))
  })
  const HOSTS_REFUSED = Object.freeze([
    ['with a port', (env) => [['Host', F.hostname + ':443']]],
    ['another host', () => [['Host', F.otherHostname]]],
    ['loopback', (env) => [['Host', DOOR.listenHost + ':' + env.port]]],
    ['twice', () => [['Host', F.hostname], ['Host', F.hostname]]],
  ])
  for (const [part, hostLines] of HOSTS_REFUSED) {
    row(ID.host, part, 'Host ' + part + ' → 403, empty, Connection: close, no handler', async (t) => {
      const env = await doorWorld(t, sdk)
      await assertRefused(env, send(env, { host: null, extra: hostLines(env) }), STATUS.forbidden)
    })
  }
  row(ID.host, 'no current hostname', 'hostname() null → every request 403, whatever its Host', async (t) => {
    const env = await doorWorld(t, sdk)
    env.hostname = null
    await assertRefused(env, send(env, { host: F.hostname }), STATUS.forbidden)
  })
  row(ID.host, 'hostname changes', 'hostname() is read per request: after it changes, the old Host is 403 and the new one passes', async (t) => {
    const env = await doorWorld(t, sdk)
    await assertPassed(env, send(env, { host: F.hostname }))
    env.hostname = F.otherHostname
    await assertRefused(env, send(env, { host: F.hostname }), STATUS.forbidden)
    await assertPassed(env, send(env, { host: F.otherHostname }))
  })

  // ---------------------------------------------------------------- F4 cf-connecting-ip
  const CALLERS_REFUSED = Object.freeze([
    ['absent', []],
    ['twice', [[DOOR.callerHeader, CALLER.v4], [DOOR.callerHeader, CALLER.otherV4]]],
    ['a list', [[DOOR.callerHeader, CALLER.v4 + ', ' + CALLER.otherV4]]],
    ['garbage', [[DOOR.callerHeader, 'not-an-address']]],
    ['empty', [[DOOR.callerHeader, '']]],
    ['with a port', [[DOOR.callerHeader, CALLER.v4 + ':1234']]],
  ])
  for (const [part, lines] of CALLERS_REFUSED) {
    row(ID.caller, part, 'cf-connecting-ip ' + part + ' → 403, empty, Connection: close, no handler', async (t) => {
      const env = await doorWorld(t, sdk)
      await assertRefused(env, send(env, { cf: null, extra: lines }), STATUS.forbidden)
    })
  }
  for (const [part, cf] of [['IPv6', CALLER.v6], ['IPv4-mapped', CALLER.mapped]]) {
    row(ID.caller, part, `cf-connecting-ip ${cf} passes`, async (t) => {
      const env = await doorWorld(t, sdk)
      assert.equal((await assertPassed(env, send(env, { cf }))).address, cf)
    })
  }

  // ---------------------------------------------------------------- F5 in-flight caps
  row(ID.caps, 'total 32 / 33', `${DOOR.maxInFlight} requests from ${DOOR.maxInFlight} callers in flight all reached their handlers; the next → 503, Retry-After: 1, empty, Connection: close`, async (t) => {
    const env = await doorWorld(t, sdk)
    await holdMany(env, range(DOOR.maxInFlight, (i) => '198.51.100.' + (i + 1)))
    await assertRefused(env, send(env, { cf: '198.51.100.200' }), STATUS.unavailable, { 'retry-after': DOOR.retryAfter })
  })
  row(ID.caps, 'per IPv4 8 / 9', `${DOOR.maxInFlightPerAddress} in flight from one IPv4 address: its next → 429, Retry-After: 1; another address still passes`, async (t) => {
    const env = await doorWorld(t, sdk)
    await holdMany(env, range(DOOR.maxInFlightPerAddress, () => CALLER.v4))
    await assertRefused(env, send(env, { cf: CALLER.v4 }), STATUS.tooMany, { 'retry-after': DOOR.retryAfter })
    env.holding = false
    await assertPassed(env, send(env, { cf: CALLER.otherV4 }))
  })
  row(ID.caps, 'IPv6 /64 shared', 'eight different addresses of one IPv6 /64 in flight: another address of that /64 → 429; an address of the next /64 passes', async (t) => {
    const env = await doorWorld(t, sdk)
    await holdMany(env, range(DOOR.maxInFlightPerAddress, (i) => '2001:db8:1:2::' + (i + 1).toString(16)))
    await assertRefused(env, send(env, { cf: '2001:db8:1:2:ffff:ffff:ffff:fffe' }), STATUS.tooMany, { 'retry-after': DOOR.retryAfter })
    env.holding = false
    await assertPassed(env, send(env, { cf: '2001:db8:1:3::1' }))
  })
  row(ID.caps, 'IPv4-mapped stays whole', `eight in flight from ${CALLER.mapped}: its next → 429, while ${CALLER.otherMapped} (the same first 64 bits) passes`, async (t) => {
    const env = await doorWorld(t, sdk)
    await holdMany(env, range(DOOR.maxInFlightPerAddress, () => CALLER.mapped))
    await assertRefused(env, send(env, { cf: CALLER.mapped }), STATUS.tooMany, { 'retry-after': DOOR.retryAfter })
    env.holding = false
    await assertPassed(env, send(env, { cf: CALLER.otherMapped }))
  })
  row(ID.caps, 'a freed slot', 'eight in flight from one address; one of them answered: the next from that address passes', async (t) => {
    const env = await doorWorld(t, sdk)
    const pending = await holdMany(env, range(DOOR.maxInFlightPerAddress, () => CALLER.v4))
    env.holding = false
    env.held[0].resolve()
    const first = await pending[0]
    assert.equal(first.status, HANDLER.status, 'harness: the released request was not answered')
    await new Promise((r) => setTimeout(r, WAIT.freeMs))
    await assertPassed(env, send(env, { cf: CALLER.v4 }))
  })

  // ---------------------------------------------------------------- filter order
  row(ID.dt, 'F1 before F2', 'a non-loopback peer asking an unknown path → 403 (not 404)', async (t) => {
    const env = await doorWorld(t, sdk)
    env.peer = '192.0.2.10'
    await assertRefused(env, send(env, { target: '/' }), STATUS.forbidden)
  })
  row(ID.dt, 'F2 before F3', 'an unknown path with a wrong Host → 404 (not 403)', async (t) => {
    const env = await doorWorld(t, sdk)
    await assertRefused(env, send(env, { target: '/', host: F.otherHostname }), STATUS.notFound)
  })
  row(ID.dt, 'F2 before F4', 'an unknown path without cf-connecting-ip → 404 (not 403)', async (t) => {
    const env = await doorWorld(t, sdk)
    await assertRefused(env, send(env, { target: PATHS.mcp + '/', cf: null }), STATUS.notFound)
  })
  row(ID.dt, 'F2, F3, F4 before F5', `with ${DOOR.maxInFlight} in flight: an unknown path → 404, a wrong Host → 403, no cf-connecting-ip → 403 (none is 503)`, async (t) => {
    const env = await doorWorld(t, sdk)
    await holdMany(env, range(DOOR.maxInFlight, (i) => '198.51.100.' + (i + 1)))
    await assertRefused(env, send(env, { target: '/', cf: '198.51.100.201' }), STATUS.notFound)
    await assertRefused(env, send(env, { host: F.otherHostname, cf: '198.51.100.202' }), STATUS.forbidden)
    await assertRefused(env, send(env, { cf: null }), STATUS.forbidden)
  })

  // ---------------------------------------------------------------- F6 marks, methods, handler failure
  row(ID.marks, 'marked', 'inside the handler marks.addressOf(req) is the cf-connecting-ip value and marks.owns(req.headers) is true', async (t) => {
    const env = await doorWorld(t, sdk)
    const seen = await assertPassed(env, send(env, { cf: CALLER.v6 }))
    assert.deepEqual([seen.address, seen.owns], [CALLER.v6, true])
  })
  row(ID.marks, 'unmarked', 'a request the door did not mark: addressOf undefined, owns false', async (t) => {
    const env = await doorWorld(t, sdk)
    const req = { method: 'POST', url: PATHS.mcp, headers: { host: F.hostname, [DOOR.callerHeader]: CALLER.v4 }, socket: { remoteAddress: DOOR.listenHost } }
    assert.deepEqual([env.marks.addressOf(req), env.marks.owns(req.headers)], [undefined, false])
  })
  row(ID.marks, 'methods not filtered', 'a GET and a PUT on a served path reach the handler with their method', async (t) => {
    const env = await doorWorld(t, sdk)
    assert.equal((await assertPassed(env, send(env, { method: 'GET' }))).method, 'GET')
    assert.equal((await assertPassed(env, send(env, { method: 'PUT', target: PATHS.token }))).method, 'PUT')
  })
  row(ID.marks, 'handler throws', 'a handler that throws before writing → 500 with an empty body', async (t) => {
    const env = await doorWorld(t, sdk)
    env.throws = true
    const res = await send(env)
    assert.deepEqual([res.status, res.text], [STATUS.serverError, ''])
  })

  // ---------------------------------------------------------------- independent rows (stage 5 testing, 2026-12-11)
  // ARCH §3.1, §3.2 and §11 "door-cases" items the rows above leave open: a refusal reads no body, the in-flight slot of
  // a caller that went away, Node's slowloris timers, a handler failing after its head, and open() as one flight that a
  // failed bind does not wedge.
  row(ID.indep, 'refusals read no body', `a request declaring a ${UNSENT_BODY_BYTES}-byte body it never sends: an unknown path → 404 and a wrong Host → 403 answer at once (before any body byte), no handler`, async (t) => {
    const env = await doorWorld(t, sdk)
    await assertRefused(env, within(send(env, { target: '/', contentLength: UNSENT_BODY_BYTES }), 'unknown path'), STATUS.notFound)
    await assertRefused(env, within(send(env, { host: F.otherHostname, contentLength: UNSENT_BODY_BYTES }), 'wrong Host'), STATUS.forbidden)
  })
  row(ID.indep, 'a caller that went away frees its slot', `${DOOR.maxInFlightPerAddress} held from one address (the next is 429); one of them closes its connection unanswered → the next from that address passes`, async (t) => {
    const env = await doorWorld(t, sdk)
    const sockets = []
    const pending = await holdMany(env, range(DOOR.maxInFlightPerAddress, () => CALLER.v4), sockets)
    await assertRefused(env, send(env, { cf: CALLER.v4 }), STATUS.tooMany, { 'retry-after': DOOR.retryAfter })
    sockets[0].destroy()
    assert.ok((await pending[0]) instanceof Error, 'harness: the aborted request got an answer')
    await new Promise((r) => setTimeout(r, WAIT.freeMs))
    env.holding = false
    await assertPassed(env, within(send(env, { cf: CALLER.v4 }), 'after the abort'))
  })
  row(ID.indep, 'slowloris timers', `the door's server: headersTimeout ${DOOR.timers.headersMs} ms, requestTimeout ${DOOR.timers.requestMs} ms, keepAliveTimeout ${DOOR.timers.keepAliveMs} ms (ARCH §3.1)`, async (t) => {
    const env = await doorWorld(t, sdk)
    const server = env.servers.at(-1)
    assert.deepEqual([server.headersTimeout, server.requestTimeout, server.keepAliveTimeout], [DOOR.timers.headersMs, DOOR.timers.requestMs, DOOR.timers.keepAliveMs])
  })
  row(ID.indep, 'handler fails after its head', 'a handler that wrote its head and part of its body, then throws: the connection ends without a complete answer (no hang); the door serves the next request', async (t) => {
    const env = await doorWorld(t, sdk)
    env.throwsAfterHead = true
    const outcome = await within(send(env).then((r) => r, (e) => e), 'after the failure')
    assert.ok(outcome instanceof Error && outcome.closed, 'a complete answer after the handler failed: ' + JSON.stringify(outcome))
    env.throwsAfterHead = false
    await assertPassed(env, within(send(env), 'the next request'))
  })
  row(ID.indep, 'two opens at once', 'open() twice before the first resolves: both answer the same port and one server was made', async (t) => {
    const env = await doorWorld(t, sdk, { open: false })
    const [a, b] = await Promise.all([env.door.open(), env.door.open()])
    assert.equal(a, b)
    assert.equal(env.servers.length, 1)
    env.port = a
    await assertPassed(env, send(env))
  })
  row(ID.indep, 'failed open → open', 'a bind that fails: open() rejects and status is {failed, null}; the next open() binds a new server and the door serves', async (t) => {
    const env = await doorWorld(t, sdk, { open: false })
    env.failListens = 1
    await assert.rejects(env.door.open(), (e) => e.code === 'EADDRINUSE')
    assert.deepEqual({ ...env.door.status() }, { state: DOOR.state.failed, port: null })
    env.port = await env.door.open()
    assert.deepEqual({ ...env.door.status() }, { state: DOOR.state.open, port: env.port })
    assert.equal(env.servers.length, 2)
    await assertPassed(env, send(env))
  })
}
