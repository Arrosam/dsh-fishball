/**
 * ZCP-TURN: the client-turn deadline of tunnel streams (the lead, 2026-12-11, R2). The link TLS-terminates each stream
 * the origin's accept(duplex) hands it; each turn in which the caller owes bytes (TLS handshake + first request, then
 * the next request after each response finished) must end within PHONE_LISTENER.tunnelHandshakeTimeoutMs counted from
 * the turn's start (incoming bytes do not extend it), else the stream is dropped (the duplex destroyed) — unless a
 * request has wholly arrived and its response has not finished (DSH's wait: never dropped by this rule).
 *
 * - Decision Table over the caller's progress at the deadline: silent before TLS / TLS only / part of a head / a head
 *   with Content-Length 100 and no or 99 body bytes (a route answering at once, a route reading the body) → dropped
 *   at exactly the deadline (alive 1 ms before).
 * - Boundary Value: body bytes trickled at 0, half the deadline and 1 ms before it do not move it.
 * - State Transition: a complete request whose response stays open (an SSE-like stream, a handler holding a GET, a
 *   handler holding a POST whose whole body it read) is kept far past the deadline; once that response finishes the
 *   next turn's deadline starts there. Keep-alive: a next request within a turn is served and starts a new turn.
 * Level: component over the real link in internet mode (a fake origin, so the case calls accept(duplex) itself with
 * one end of a node:stream duplexPair), real TLS and node:http inside, the fake clock (fakes.mjs fakeTime) as
 * deps.timers. Routes are the case's own (linkWorld routes).
 */
import assert from 'node:assert/strict'
import { duplexPair } from 'node:stream'
import tls from 'node:tls'
import { caseTest } from 'dsh-connector-test-helpers/cases'
import { until } from 'dsh-connector-test-helpers/wait'
import { fakeTime } from './fakes.mjs'
import { CLIENT_IP, HTTP_STATUS, MODE, PATHS, PHONE_HOST, PHONE_LISTENER, ZF, ZWAIT } from './zcp-constants.mjs'
import { within } from './zcp-fakes.mjs'
import { linkWorld } from './zcp-link-cases.mjs'

const ID = Object.freeze({ dt: 'ZCP-TURN-DT-01', trickle: 'ZCP-TURN-BVA-01', kept: 'ZCP-TURN-ST-01', keepAlive: 'ZCP-TURN-ST-02' })
const DEADLINE = PHONE_LISTENER.tunnelHandshakeTimeoutMs
const HALF = DEADLINE / 2
/** Harness: far past the deadline (a kept stream must survive it). */
const KEPT_SPAN = 3 * DEADLINE
const ONE_MS = 1
/** Fixture: the routes of these cases and what they send. */
const ROUTE = Object.freeze({ hold: '/fbtest/hold', stream: '/fbtest/stream', body: '/fbtest/body', bodyHold: '/fbtest/body-hold' })
const DECLARED_BODY = 100
const STREAM_CHUNK = 'data: fbtest\n\n'
const DONE = 'fbtest-done'
const CRLF = '\r\n'

/** A request head (`complete`: with its closing blank line) for the virtual host. */
const head = (method, path, headers = {}, complete = true) => method + ' ' + path + ' HTTP/1.1' + CRLF
  + Object.entries({ host: ZF.instanceId + PHONE_HOST.virtualSuffix, ...headers }).map(([k, v]) => k + ': ' + v + CRLF).join('') + (complete ? CRLF : '')
const postHead = (path) => head('POST', path, { 'content-length': DECLARED_BODY })
const bodyBytes = (n) => 'b'.repeat(n)
const reach = async (check, label) => assert.ok(await until(check, ZWAIT.eventuallyMs), 'fbtest: ' + label + ' did not happen within ' + ZWAIT.eventuallyMs + ' ms')

/** Intervals on the fake clock's timers: recorded, never fired (the deadline is a timeout). */
const heldIntervals = () => ({ setInterval: () => { const h = { unref: () => h, ref: () => h, hasRef: () => false }; return h }, clearInterval: () => {} })

/**
 * The link in internet mode (fake origin) on the fake clock with the case routes. `w.stream()` hands the link one
 * end of a duplex pair through the origin's accept() (with a client address) and answers {server, client}.
 */
async function turnWorld(t, sdk) {
  const time = fakeTime(ZF.t0)
  const calls = { held: [], body: [] }
  /** A route reading the body (counted in `calls.body`), answering at its end when `answer`, else holding it. */
  const bodyRoute = (answer) => (req, res) => {
    const call = { bytes: 0, res }
    calls.body.push(call)
    req.on('data', (chunk) => { call.bytes += chunk.length })
    req.on('end', () => { if (answer) res.end(DONE); else calls.held.push(res) })
  }
  const routes = [
    [ROUTE.hold, (_req, res) => { calls.held.push(res) }],
    [ROUTE.stream, (_req, res) => { res.writeHead(HTTP_STATUS.ok, { 'content-type': 'text/event-stream' }); res.write(STREAM_CHUNK); calls.held.push(res) }],
    [ROUTE.body, bodyRoute(true)],
    [ROUTE.bodyHold, bodyRoute(false)],
  ]
  const w = await linkWorld(t, sdk, { timers: { ...time.timers, ...heldIntervals() }, routes })
  await w.link.configure({ mode: MODE.internet, tunnelHost: ZF.tunnelHost })
  assert.equal(w.origins.made.length, 1, 'no origin was made')
  Object.assign(w, { time, calls })
  w.stream = () => {
    const [server, client] = duplexPair()
    server.remoteAddress = CLIENT_IP.v4
    const s = { server, client, text: '' }
    t.after(() => { s.tls?.destroy(); client.destroy(); server.destroy() })
    w.origins.made[0].options.accept(server)
    return s
  }
  /** The phone's TLS over the stream's client end; received text in `s.text`. */
  w.secure = async (s) => {
    s.tls = tls.connect({ socket: s.client, rejectUnauthorized: false })
    s.tls.on('error', () => {})
    s.tls.on('data', (chunk) => { s.text += chunk.toString('latin1') })
    await within(new Promise((resolve) => s.tls.once('secureConnect', resolve)), ZWAIT.socketMs, 'the TLS handshake')
    return s
  }
  w.send = (s, text) => new Promise((resolve) => s.tls.write(text, resolve))
  return w
}
/** `elapsed` ms into the turn: alive 1 ms before its deadline, dropped (the duplex destroyed) at it. */
async function expectDropAt(w, s, elapsed = 0) {
  await w.time.advance(DEADLINE - ONE_MS - elapsed)
  assert.equal(s.server.destroyed, false, 'dropped before the deadline')
  await w.time.advance(ONE_MS)
  assert.equal(s.server.destroyed, true, 'not dropped at the deadline')
}
/** Ends the held response `res` and waits until the phone has its last byte. */
async function finish(s, res) {
  await new Promise((resolve) => res.end(DONE, resolve))
  await reach(() => s.text.includes(DONE), 'the response at the phone')
}
const served = (s) => s.text.split(HTTP_STATUS.ok + ' OK').length - 1

export function registerTurnCases(sdk) {
  /** [row, what the caller does before the deadline] */
  const DROPPED = Object.freeze([
    ['silent before the TLS handshake', async () => {}],
    ['TLS done, no request', (w, s) => w.secure(s)],
    ['part of a request head', async (w, s) => { await w.secure(s); await w.send(s, head('GET', ROUTE.hold, {}, false)) }],
    [`credential-less POST ${PATHS.pairExchange} (answered at once), Content-Length ${DECLARED_BODY}, no body`, async (w, s) => {
      await w.secure(s); await w.send(s, postHead(PATHS.pairExchange)); await reach(() => w.seen.length === 1, 'the route call')
    }],
    [`POST to a body-reading route, Content-Length ${DECLARED_BODY}, no body`, async (w, s) => {
      await w.secure(s); await w.send(s, postHead(ROUTE.body)); await reach(() => w.calls.body.length === 1, 'the route call')
    }],
    [`POST to a body-reading route, Content-Length ${DECLARED_BODY}, ${DECLARED_BODY - 1} bytes`, async (w, s) => {
      await w.secure(s); await w.send(s, postHead(ROUTE.body) + bodyBytes(DECLARED_BODY - 1)); await reach(() => w.calls.body[0]?.bytes === DECLARED_BODY - 1, 'the body bytes')
    }],
  ])
  for (const [part, act] of DROPPED) {
    caseTest(sdk, ID.dt, part, `${part}: the stream is alive ${DEADLINE - ONE_MS} ms after accept() and dropped (the duplex destroyed) at ${DEADLINE} ms`, async (t) => {
      const w = await turnWorld(t, sdk)
      const s = w.stream()
      await act(w, s)
      await expectDropAt(w, s)
    })
  }

  caseTest(sdk, ID.trickle, 'trickle', `POST Content-Length ${DECLARED_BODY} to a body-reading route, one body byte at 0, ${HALF} and ${DEADLINE - ONE_MS} ms: still dropped at ${DEADLINE} ms (bytes do not extend the turn)`, async (t) => {
    const w = await turnWorld(t, sdk)
    const s = await w.secure(w.stream())
    let sent = 0
    const trickle = async (text) => { sent += 1; await w.send(s, text); await reach(() => w.calls.body[0]?.bytes === sent, 'body byte ' + sent) }
    await trickle(postHead(ROUTE.body) + bodyBytes(1))
    await w.time.advance(HALF)
    await trickle(bodyBytes(1))
    await w.time.advance(HALF - ONE_MS)
    await trickle(bodyBytes(1))
    assert.equal(s.server.destroyed, false, 'dropped before the deadline')
    await w.time.advance(ONE_MS)
    assert.equal(s.server.destroyed, true, 'the trickle extended the deadline')
  })

  /** [row, the complete request, how the case knows it arrived] */
  const KEPT = Object.freeze([
    ['a response started and left open (SSE-like)', head('GET', ROUTE.stream), (w, s) => s.text.includes(STREAM_CHUNK)],
    ['a handler holding a complete GET unanswered', head('GET', ROUTE.hold), (w) => w.calls.held.length === 1],
    [`a handler holding a POST whose whole body (${DECLARED_BODY} bytes) it read`, postHead(ROUTE.bodyHold) + bodyBytes(DECLARED_BODY), (w) => w.calls.held.length === 1],
  ])
  for (const [part, request, arrived] of KEPT) {
    caseTest(sdk, ID.kept, part, `${part}: kept ${KEPT_SPAN} ms (DSH's wait); once the response finishes, the next turn's deadline starts there: alive ${DEADLINE - ONE_MS} ms later, dropped at ${DEADLINE} ms`, async (t) => {
      const w = await turnWorld(t, sdk)
      const s = await w.secure(w.stream())
      await w.send(s, request)
      await reach(() => arrived(w, s), 'the request')
      await w.time.advance(KEPT_SPAN)
      assert.equal(s.server.destroyed, false, 'a stream DSH owes a response on was dropped')
      await finish(s, w.calls.held[0])
      await expectDropAt(w, s)
    })
  }

  caseTest(sdk, ID.keepAlive, 'next request in time', `keep-alive: a response finishes; the next request comes ${DEADLINE - ONE_MS} ms later and is served; that response starts a new turn: alive ${DEADLINE - ONE_MS} ms after it, dropped at ${DEADLINE} ms`, async (t) => {
    const w = await turnWorld(t, sdk)
    const s = await w.secure(w.stream())
    const ask = async (n) => { await w.send(s, head('GET', PATHS.pairExchange)); await reach(() => served(s) === n, 'response ' + n) }
    await ask(1)
    await w.time.advance(DEADLINE - ONE_MS)
    await ask(2)
    await expectDropAt(w, s)
  })
}
