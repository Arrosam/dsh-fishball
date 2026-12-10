/**
 * ZCP-TURN: the turns of tunnel streams (the lead, 2026-12-11, R2; re-audit MED-A). The link TLS-terminates each stream
 * the origin's accept(duplex) hands it. A stream lives in turns of PHONE_LISTENER.tunnelTurnMs, each counted in total
 * from its start (incoming bytes do not extend it). The first starts at accept(); a new one starts only when a vouched
 * response (status within PHONE_LISTENER.vouchedStatus, 2xx) finishes — any other status (the link's own 404, a 401,
 * 403, 429, 400, 500, 199, 300) leaves the running turn counting. At a turn's end the stream is dropped (the duplex
 * destroyed) unless a request has wholly arrived and its response has not finished (DSH's wait); that response's end
 * starts a new turn when vouched and drops the stream at once otherwise.
 *
 * - Decision Table over the caller's progress at the deadline: silent before TLS / TLS only / part of a head / a head
 *   with Content-Length 100 and no or 99 body bytes (a route answering at once, a route reading the body) → dropped
 *   at exactly the deadline (alive 1 ms before).
 * - Boundary Value: body bytes trickled at 0, half the deadline and 1 ms before it do not move it.
 * - State Transition: a complete request whose response stays open (an SSE-like stream, a handler holding a GET, a
 *   handler holding a POST whose whole body it read) is kept far past the deadline; once that response finishes the
 *   next turn's deadline starts there. Keep-alive: a next request within a turn is served and starts a new turn.
 * - MED-A Decision Table over the status a caller gets at a pace (every 5 s, or the auditor's 25 s): non-vouched
 *   (404 of the link, 400, 401, 403, 429, 500, and the range edges 199 / 300) → dropped at exactly tunnelTurnMs from
 *   accept(); Boundary Value on the vouched range (200 / 202 / 204 / 299): a 2xx every 25 s keeps the stream through
 *   several turns, and it is dropped exactly tunnelTurnMs after the last.
 * - MED-A Decision Table over a held response: {ends before / after the turn's end} × {2xx / non-2xx} → a new turn
 *   from its end / the original turn's end / the stream dropped at its end.
 * - MED-A State Transition: 404s then a 200 inside the first turn → the turn restarts from the 200.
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

const ID = Object.freeze({
  dt: 'ZCP-TURN-DT-01', trickle: 'ZCP-TURN-BVA-01', kept: 'ZCP-TURN-ST-01', keepAlive: 'ZCP-TURN-ST-02',
  unvouched: 'ZCP-TURN-DT-02', vouched: 'ZCP-TURN-BVA-02', slow: 'ZCP-TURN-DT-03', mixed: 'ZCP-TURN-ST-03',
})
const DEADLINE = PHONE_LISTENER.tunnelTurnMs
const VOUCHED = PHONE_LISTENER.vouchedStatus
/** Fixture: the paces of repeated requests (MED-A: every few seconds; the auditor's repro, every 25 s). */
const PACE = Object.freeze({ often: 5000, auditor: 25000, mixed: 10000 })
/** Fixture: vouched responses in a row, spanning several turns at the auditor's pace. */
const VOUCHED_ROUNDS = 4
/** MED-A: [row, status] answered at once by a route of the case, not vouching for the caller. */
const UNVOUCHED = Object.freeze([
  ['bad request', HTTP_STATUS.badRequest], ['unauthorized', HTTP_STATUS.unauthorized], ['forbidden', HTTP_STATUS.forbidden],
  ['too many requests', HTTP_STATUS.tooManyRequests], ['server error', HTTP_STATUS.internalServerError],
  ['below the vouched range', VOUCHED.min - 1], ['above the vouched range', VOUCHED.max + 1],
])
/** MED-A: [row, status] vouching for the caller. */
const VOUCHING = Object.freeze([
  ['lowest 2xx', VOUCHED.min], ['accepted', PHONE_LISTENER.otherVouched.accepted], ['no content', PHONE_LISTENER.otherVouched.noContent], ['highest 2xx', VOUCHED.max],
])
const HALF = DEADLINE / 2
/** Harness: far past the deadline (a kept stream must survive it). */
const KEPT_SPAN = 3 * DEADLINE
const ONE_MS = 1
/** Fixture: the routes of these cases and what they send. */
const ROUTE = Object.freeze({ hold: '/fbtest/hold', stream: '/fbtest/stream', body: '/fbtest/body', bodyHold: '/fbtest/body-hold', status: (code) => '/fbtest/status-' + code })
const DECLARED_BODY = 100
const STREAM_CHUNK = 'data: fbtest\n\n'
const DONE = 'fbtest-done'
const CRLF = '\r\n'
/** A response's status line as the phone reads it. */
const STATUS_LINE = /^HTTP\/1\.1 (\d{3})/gm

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
    ...[...UNVOUCHED, ...VOUCHING].map(([, code]) => [ROUTE.status(code), (_req, res) => { res.writeHead(code); res.end(DONE) }]),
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
/** Ends the held response `res` with `status` (resolves once it finished on DSH's side). */
const answer = (res, status) => new Promise((resolve) => { res.statusCode = status; res.end(DONE, resolve) })
/** Ends the held response `res` with `status` and waits until the phone has its last byte. */
async function finish(s, res, status = HTTP_STATUS.ok) {
  await answer(res, status)
  await reach(() => s.text.includes(DONE), 'the response at the phone')
}
/** The statuses of every response the phone has read, in order. */
const statusesOf = (s) => [...s.text.matchAll(STATUS_LINE)].map((m) => Number(m[1]))
/** GET `path` on a live stream; waits for its response and expects `status`. */
async function ask(w, s, path, status) {
  assert.equal(s.server.destroyed, false, 'dropped before ' + path)
  const before = statusesOf(s).length
  await w.send(s, head('GET', path))
  await reach(() => statusesOf(s).length > before, 'the response to ' + path)
  assert.equal(statusesOf(s).at(-1), status, 'the status of ' + path)
}
/** `count` requests to `path` (answered `status`), `pace` ms apart from the first; answers the ms elapsed since it. */
async function paced(w, s, path, status, pace, count) {
  await ask(w, s, path, status)
  for (let i = 1; i < count; i += 1) {
    await w.time.advance(pace)
    await ask(w, s, path, status)
  }
  return (count - 1) * pace
}
/** The requests at `pace` (from 0) that fit before the first turn's end. */
const withinTurn = (pace) => Math.ceil(DEADLINE / pace)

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
    await paced(w, s, PATHS.pairExchange, HTTP_STATUS.ok, DEADLINE - ONE_MS, 2)
    await expectDropAt(w, s)
  })

  // ---------------------------------------------------------------- MED-A: only a vouched response starts a turn
  /** [row, path, status, pace] */
  const UNVOUCHED_PACED = Object.freeze([
    [`the link's own ${HTTP_STATUS.notFound} (unknown path)`, ZF.unknownPath, HTTP_STATUS.notFound, PACE.often],
    [`the link's own ${HTTP_STATUS.notFound}, the auditor's pace`, ZF.unknownPath, HTTP_STATUS.notFound, PACE.auditor],
    ...UNVOUCHED.map(([part, code]) => [`a route answering ${code} (${part}) at once`, ROUTE.status(code), code, PACE.often]),
  ])
  for (const [part, path, status, pace] of UNVOUCHED_PACED) {
    const count = withinTurn(pace)
    caseTest(sdk, ID.unvouched, part, `${part}: GET every ${pace} ms from accept() (${count} requests, each answered ${status}): alive ${DEADLINE - ONE_MS} ms after accept(), dropped at ${DEADLINE} ms (no new turn)`, async (t) => {
      const w = await turnWorld(t, sdk)
      const s = await w.secure(w.stream())
      await expectDropAt(w, s, await paced(w, s, path, status, pace, count))
    })
  }
  for (const [part, status] of VOUCHING) {
    caseTest(sdk, ID.vouched, part, `${part} (${status}) every ${PACE.auditor} ms, ${VOUCHED_ROUNDS} times (past ${DEADLINE} ms): each starts a new turn, the stream stays open; dropped exactly ${DEADLINE} ms after the last`, async (t) => {
      const w = await turnWorld(t, sdk)
      const s = await w.secure(w.stream())
      await paced(w, s, ROUTE.status(status), status, PACE.auditor, VOUCHED_ROUNDS)
      await expectDropAt(w, s)
    })
  }

  /** [row, how long the response is held, its status, what follows its end] */
  const SLOW = Object.freeze([
    ['2xx after the turn ran out', KEPT_SPAN, HTTP_STATUS.ok, async (w, s, res) => { await finish(s, res); await expectDropAt(w, s) }],
    ['non-2xx after the turn ran out', KEPT_SPAN, HTTP_STATUS.unauthorized, async (w, s, res) => { await answer(res, HTTP_STATUS.unauthorized); await reach(() => s.server.destroyed, 'the drop at the response end') }],
    ['2xx before the turn ran out', HALF, HTTP_STATUS.ok, async (w, s, res) => { await finish(s, res); await expectDropAt(w, s) }],
    ['non-2xx before the turn ran out', HALF, HTTP_STATUS.forbidden, async (w, s, res) => { await finish(s, res, HTTP_STATUS.forbidden); await expectDropAt(w, s, HALF) }],
  ])
  const SLOW_OUTCOME = Object.freeze({ [KEPT_SPAN]: { true: 'a new turn from its end', false: 'dropped at its end' }, [HALF]: { true: 'a new turn from its end', false: 'dropped at the first turn\'s end' } })
  for (const [part, held, status, after] of SLOW) {
    const vouched = status >= VOUCHED.min && status <= VOUCHED.max
    caseTest(sdk, ID.slow, part, `a complete GET whose response is held ${held} ms and then ends ${status}: alive until its end; ${SLOW_OUTCOME[held][vouched]}`, async (t) => {
      const w = await turnWorld(t, sdk)
      const s = await w.secure(w.stream())
      await w.send(s, head('GET', ROUTE.hold))
      await reach(() => w.calls.held.length === 1, 'the request')
      await w.time.advance(held)
      assert.equal(s.server.destroyed, false, 'a stream DSH owes a response on was dropped')
      await after(w, s, w.calls.held[0])
    })
  }

  caseTest(sdk, ID.mixed, '404s then a 200', `${HTTP_STATUS.notFound} at 0 and ${PACE.mixed} ms, a ${HTTP_STATUS.ok} at ${2 * PACE.mixed} ms: the turn restarts from the ${HTTP_STATUS.ok}: alive ${2 * PACE.mixed + DEADLINE - ONE_MS} ms after accept(), dropped at ${2 * PACE.mixed + DEADLINE} ms`, async (t) => {
    const w = await turnWorld(t, sdk)
    const s = await w.secure(w.stream())
    await paced(w, s, ZF.unknownPath, HTTP_STATUS.notFound, PACE.mixed, 2)
    await w.time.advance(PACE.mixed)
    await ask(w, s, PATHS.pairExchange, HTTP_STATUS.ok)
    await expectDropAt(w, s)
  })
}
