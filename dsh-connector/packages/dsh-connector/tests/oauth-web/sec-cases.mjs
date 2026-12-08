/**
 * Security review 2026-12-08 F1, approval page (requirements 6 and 7 of the hand-over
 * .runtime/reviews/2026-12-08/handoff/sec-connector.md). Black box over C-OAUTH-WEB's handler
 * (subject.mjs webWorld): every request comes from the one loopback address, as behind a tunnel.
 * - SEC-F1-WEB-RATE: GET /authorize. A client id whose CIMD document was usable earlier is limited to
 *   30 a minute per (address, client id); every other id (unknown, failed, missing) shares 150 a minute
 *   per address; a flood under other ids never refuses a validated id; a 429 counts toward neither.
 *   Boundary values 30/31 and 150/151; partitions validated / unknown / missing; clock-driven window.
 * - SEC-F1-WEB-PENDING: pending requests, at most `approvalPendingPerClient` (default 16) per client id
 *   and 256 overall. A request over a cap → 429 "busy" with Retry-After = when the earliest relevant
 *   request expires; no live request is evicted; expiry (10 min), Authorize and Cancel free places; the
 *   setting applies live. Boundary values 16/17, 256/257, 599.999 s / 600 s.
 */
import assert from 'node:assert/strict'
import { assertCode, openAs, redirectOf, row } from './cases.mjs'
import { APPROVAL_LISTENER, FIXTURE, HTTP_STATUS, LIFETIME, PARAM, PATHS, XSEC } from './constants.mjs'
import { authorizeParams, documentOf, pkce } from './subject.mjs'

const RATE_ID = 'SEC-F1-WEB-RATE'
const PENDING_ID = 'SEC-F1-WEB-PENDING'
const V = FIXTURE.value
/** Case data from the requirements (not read from the product): 30 per validated client, 150 for the rest. */
const PER_CLIENT = 30
const PER_ADDRESS = 150
const PENDING_DEFAULT = 16
const PENDING_TOTAL = 256
/** The rate cases raise approvalPendingPerClient so a served GET (a pending request) never meets the pending cap first. */
const PENDING_OUT_OF_THE_WAY = 1000
const WINDOW_MS = XSEC.windowMs
const SECOND_MS = 1000
const BUSY_TEXT = /too many authorization requests/i

/** A client id with a usable CIMD document (registered on the world). */
function usable(w, n) {
  const id = XSEC.otherClient(n)
  w.cimd.document(id, documentOf(id))
  return id
}
/** An id the CIMD fetcher cannot resolve (the fake answers `unscripted`). */
const unknown = (n) => `https://unknown-${n}.example/cimd.json`
/** One GET /authorize as `clientId` (undefined → no client_id parameter). */
function get(w, b, clientId) {
  return b.open(PATHS.authorize, authorizeParams(w, pkce().challenge, { [PARAM.clientId]: clientId }))
}
const isLimited = (res) => res.status === HTTP_STATUS.tooManyRequests
/** Requests 1..n as `idOf(i)`; returns every response. */
async function many(w, b, n, idOf) {
  const out = []
  for (let i = 0; i < n; i += 1) out.push(await get(w, b, idOf(i)))
  return out
}
function assertBusy(res) {
  assert.equal(res.status, HTTP_STATUS.tooManyRequests)
  assert.match(res.body, BUSY_TEXT)
  assert.match(res.headers[XSEC.retryAfterHeader] ?? '', /^\d+$/, 'Retry-After in whole seconds')
  return Number(res.headers[XSEC.retryAfterHeader])
}

export function registerSecWebCases(sdk) {
  const rateRow = (sdk, id, part, title, fn) => row(sdk, id, part, title, async (w, t) => {
    w.limits.pendingPerClient = PENDING_OUT_OF_THE_WAY
    return fn(w, t)
  })
  // ------------------------------------------------------------------ requirement 6: the GET rate
  /**
   * A client id validated by one earlier request. That first request is the one that proves the CIMD
   * document usable, so it is still counted with the "other ids" (the 150); the id's own 30 start after it.
   */
  async function validated(w, b, n) {
    const id = usable(w, n)
    assert.equal((await get(w, b, id)).status, HTTP_STATUS.ok)
    return id
  }
  for (const [part, count, limited] of [['validated 30', PER_CLIENT, false], ['validated 31', PER_CLIENT + 1, true]]) {
    rateRow(sdk, RATE_ID, part, `${count} GET /authorize for a validated client id in a window (after the validating one) → the last is ${limited ? '429 with a whole-second Retry-After' : 'served'}`, async (w) => {
      const b = w.browser()
      const id = await validated(w, b, 1)
      const answers = await many(w, b, count, () => id)
      for (const res of answers.slice(0, PER_CLIENT)) assert.equal(res.status, HTTP_STATUS.ok)
      if (!limited) return
      const last = answers.at(-1)
      assert.equal(last.status, HTTP_STATUS.tooManyRequests)
      assert.match(last.headers[XSEC.retryAfterHeader] ?? '', /^\d+$/)
    })
  }
  rateRow(sdk, RATE_ID, 'validated window', 'after the 31st is refused, one window later the same client id is served again', async (w) => {
    const b = w.browser()
    const id = await validated(w, b, 1)
    await many(w, b, PER_CLIENT, () => id)
    assert.equal(isLimited(await get(w, b, id)), true)
    w.clock.advance(WINDOW_MS)
    assert.equal((await get(w, b, id)).status, HTTP_STATUS.ok)
  })
  rateRow(sdk, RATE_ID, 'validated independent', 'one validated client id at its limit does not refuse another validated id', async (w) => {
    const b = w.browser()
    const [a, other] = [await validated(w, b, 1), await validated(w, b, 2)]
    await many(w, b, PER_CLIENT + 1, () => a)
    assert.equal((await get(w, b, other)).status, HTTP_STATUS.ok)
  })
  for (const [part, count, limited] of [['other 150', PER_ADDRESS, false], ['other 151', PER_ADDRESS + 1, true]]) {
    rateRow(sdk, RATE_ID, part, `${count} requests under distinct unknown ids in a window → the last is ${limited ? '429' : 'not limited'}`, async (w) => {
      const b = w.browser()
      const answers = await many(w, b, count, unknown)
      assert.equal(answers.slice(0, PER_ADDRESS).some(isLimited), false, 'refused within 150')
      assert.equal(isLimited(answers.at(-1)), limited)
    })
  }
  rateRow(sdk, RATE_ID, 'other shared', 'unknown ids share the 150: 75 requests under one unknown id and 75 under another, then a third → 429', async (w) => {
    const b = w.browser()
    await many(w, b, 75, () => unknown(1))
    await many(w, b, 75, () => unknown(2))
    assert.equal(isLimited(await get(w, b, unknown(3))), true)
  })
  rateRow(sdk, RATE_ID, 'missing id', 'requests with no client_id share the same 150 as unknown ids', async (w) => {
    const b = w.browser()
    const missing = await many(w, b, PER_ADDRESS, () => undefined)
    assert.equal(missing.some(isLimited), false)
    assert.equal(isLimited(await get(w, b, unknown(1))), true)
    assert.equal(isLimited(await get(w, b, undefined)), true)
  })
  rateRow(sdk, RATE_ID, 'flood spares validated', 'after the 150 are used by unknown ids and refused, a client id validated earlier is still served (and its own 30 still hold)', async (w) => {
    const b = w.browser()
    const id = await validated(w, b, 1)
    await many(w, b, PER_ADDRESS + 20, unknown)
    assert.equal(isLimited(await get(w, b, unknown(999))), true, 'harness: the 150 are full')
    const after = await many(w, b, PER_CLIENT, () => id)
    for (const res of after) assert.equal(res.status, HTTP_STATUS.ok)
    assert.equal(isLimited(await get(w, b, id)), true, 'its own 31st')
  })
  rateRow(sdk, RATE_ID, 'validated spares others', 'the validated id\'s 31 requests do not fill the 150 of the other ids: the other 149 of the 150 are then served', async (w) => {
    const b = w.browser()
    const id = await validated(w, b, 1)
    await many(w, b, PER_CLIENT + 5, () => id)
    const answers = await many(w, b, PER_ADDRESS - 1, unknown) // the validating request used one of the 150
    assert.equal(answers.some(isLimited), false)
  })
  rateRow(sdk, RATE_ID, '429 uncounted (client)', 'refusals of a validated id are not counted: 30 served at t0, 100 refused, then one window after t0 it is served', async (w) => {
    const b = w.browser()
    const id = await validated(w, b, 1)
    await many(w, b, PER_CLIENT, () => id)
    w.clock.advance(WINDOW_MS / 2)
    for (const res of await many(w, b, 100, () => id)) assert.equal(isLimited(res), true)
    w.clock.advance(WINDOW_MS / 2)
    assert.equal((await get(w, b, id)).status, HTTP_STATUS.ok, 'the refusals were counted and kept the window full')
  })
  rateRow(sdk, RATE_ID, '429 uncounted (address)', 'refusals under other ids are not counted: 150 at t0, 100 refused half a window later, then a window after t0 they are served', async (w) => {
    const b = w.browser()
    await many(w, b, PER_ADDRESS, unknown)
    w.clock.advance(WINDOW_MS / 2)
    for (const res of await many(w, b, 100, (i) => unknown(1000 + i))) assert.equal(isLimited(res), true)
    w.clock.advance(WINDOW_MS / 2)
    assert.equal(isLimited(await get(w, b, unknown(5000))), false, 'the refusals were counted and kept the window full')
  })

  // ---------------------------------------------------------------- requirement 7: pending requests
  /** `n` pending requests of one client id, each its own PKCE pair; returns the flows. */
  async function openFor(w, id, n) {
    const flows = []
    for (let i = 0; i < n; i += 1) flows.push(await openAs(w, id))
    return flows
  }
  for (const [part, count, busy] of [['16', PENDING_DEFAULT, false], ['17', PENDING_DEFAULT + 1, true]]) {
    row(sdk, PENDING_ID, `per client ${part}`, `${count} pending requests of one client id (default approvalPendingPerClient ${PENDING_DEFAULT}) → the last is ${busy ? '429 busy' : 'served'}`, async (w) => {
      const id = usable(w, 1)
      const flows = await openFor(w, id, count)
      for (const flow of flows.slice(0, PENDING_DEFAULT)) assert.equal(flow.page.status, HTTP_STATUS.ok)
      if (busy) assertBusy(flows.at(-1).page)
    })
  }
  row(sdk, PENDING_ID, 'no eviction', 'the 17th is refused and no live request is evicted: the first request\'s form still authorizes', async (w) => {
    w.tokens.add(5, V(5))
    const id = usable(w, 1)
    const flows = await openFor(w, id, PENDING_DEFAULT + 1)
    assertBusy(flows.at(-1).page)
    const res = await flows[0].b.authorize({ token: V(5) })
    assertCode(w, { res, redirect: redirectOf(res) })
  })
  row(sdk, PENDING_ID, 'per client independent', 'a client id at its 16 does not refuse another client id', async (w) => {
    const [a, other] = [usable(w, 1), usable(w, 2)]
    await openFor(w, a, PENDING_DEFAULT)
    assert.equal((await openAs(w, other)).page.status, HTTP_STATUS.ok)
  })
  row(sdk, PENDING_ID, 'Retry-After', 'Retry-After of the busy answer is the seconds until the client\'s earliest pending request expires', async (w) => {
    const id = usable(w, 1)
    await openFor(w, id, 1)
    w.clock.advance(100 * SECOND_MS)
    await openFor(w, id, PENDING_DEFAULT - 1)
    const wait = assertBusy((await openFor(w, id, 1))[0].page)
    assert.equal(wait, (LIFETIME.pendingRequestMs - 100 * SECOND_MS) / SECOND_MS)
  })
  for (const [part, offset, busy] of [['599.999 s', LIFETIME.pendingRequestMs - 1, true], ['600 s', LIFETIME.pendingRequestMs, false]]) {
    row(sdk, PENDING_ID, `expiry ${part}`, `16 pending requests, a 17th at ${part} after them → ${busy ? '429 busy' : 'served (the expired ones freed their places)'}`, async (w) => {
      const id = usable(w, 1)
      await openFor(w, id, PENDING_DEFAULT)
      w.clock.advance(offset)
      const flow = (await openFor(w, id, 1))[0]
      if (busy) assertBusy(flow.page)
      else assert.equal(flow.page.status, HTTP_STATUS.ok)
    })
  }
  row(sdk, PENDING_ID, 'Authorize frees', 'authorizing one of 16 pending requests frees its place for a new one', async (w) => {
    w.tokens.add(5, V(5))
    const id = usable(w, 1)
    const flows = await openFor(w, id, PENDING_DEFAULT)
    assertBusy((await openFor(w, id, 1))[0].page)
    const res = await flows[3].b.authorize({ token: V(5) })
    assertCode(w, { res, redirect: redirectOf(res) })
    assert.equal((await openFor(w, id, 1))[0].page.status, HTTP_STATUS.ok)
  })
  row(sdk, PENDING_ID, 'Cancel frees', 'cancelling one of 16 pending requests frees its place for a new one', async (w) => {
    const id = usable(w, 1)
    const flows = await openFor(w, id, PENDING_DEFAULT)
    await flows[5].b.cancel()
    assert.equal((await openFor(w, id, 1))[0].page.status, HTTP_STATUS.ok)
  })
  row(sdk, PENDING_ID, 'busy uncounted', 'busy refusals count toward no rate: 16 served + 14 busy (30 requests), a cancel, then the next is served', async (w) => {
    const id = usable(w, 1)
    const flows = await openFor(w, id, PENDING_DEFAULT)
    for (const flow of await openFor(w, id, PER_CLIENT - PENDING_DEFAULT)) assertBusy(flow.page)
    await flows[0].b.cancel()
    assert.equal((await openFor(w, id, 1))[0].page.status, HTTP_STATUS.ok)
  })
  row(sdk, PENDING_ID, 'live setting up', 'approvalPendingPerClient 2: the third is busy; raised to 3 it is served at once', async (w) => {
    w.limits.pendingPerClient = 2
    const id = usable(w, 1)
    await openFor(w, id, 2)
    assertBusy((await openFor(w, id, 1))[0].page)
    w.limits.pendingPerClient = 3
    assert.equal((await openFor(w, id, 1))[0].page.status, HTTP_STATUS.ok)
  })
  row(sdk, PENDING_ID, 'live setting down', 'five pending, setting lowered to 3: a new request is busy and the five stay authorizable', async (w) => {
    w.tokens.add(5, V(5))
    const id = usable(w, 1)
    const flows = await openFor(w, id, 5)
    w.limits.pendingPerClient = 3
    assertBusy((await openFor(w, id, 1))[0].page)
    const res = await flows[0].b.authorize({ token: V(5) })
    assertCode(w, { res, redirect: redirectOf(res) })
  })
  row(sdk, PENDING_ID, 'setting minimum', 'approvalPendingPerClient 1: one pending request is served, the second is busy', async (w) => {
    w.limits.pendingPerClient = 1
    const id = usable(w, 1)
    const flows = await openFor(w, id, 2)
    assert.equal(flows[0].page.status, HTTP_STATUS.ok)
    assertBusy(flows[1].page)
  })

  // The overall 256: 16 client ids x 16 requests fill it exactly (each id within its own 16).
  const FULL_CLIENTS = PENDING_TOTAL / PENDING_DEFAULT
  async function fillOverall(w) {
    const all = []
    for (let c = 0; c < FULL_CLIENTS; c += 1) {
      const id = usable(w, c)
      all.push(...await openFor(w, id, PENDING_DEFAULT))
      // 16 first-seen ids within one window stay under every rate; time within a request's life.
    }
    return all
  }
  row(sdk, PENDING_ID, 'overall 256', 'the 256th pending request (16 ids x 16) is served', async (w) => {
    const flows = await fillOverall(w)
    assert.equal(flows.length, PENDING_TOTAL)
    for (const flow of flows) assert.equal(flow.page.status, HTTP_STATUS.ok)
  })
  row(sdk, PENDING_ID, 'overall 257', 'the 257th (a seventeenth client id) → 429 busy; the oldest request still authorizes', async (w) => {
    w.tokens.add(5, V(5))
    const flows = await fillOverall(w)
    w.clock.advance(1000)
    const extra = await openAs(w, usable(w, FULL_CLIENTS))
    const wait = assertBusy(extra.page)
    assert.equal(wait, (LIFETIME.pendingRequestMs - 1000) / SECOND_MS, 'earliest request of all')
    const res = await flows[0].b.authorize({ token: V(5) })
    assertCode(w, { res, redirect: redirectOf(res) })
  })
  row(sdk, PENDING_ID, 'overall freed', 'at 256 pending, one Cancel lets the next client id in', async (w) => {
    const flows = await fillOverall(w)
    await flows[100].b.cancel()
    assert.equal((await openAs(w, usable(w, FULL_CLIENTS))).page.status, HTTP_STATUS.ok)
  })
  row(sdk, PENDING_ID, 'constant', 'APPROVAL_LISTENER.pendingRequestsMax is 256, the overall cap the cases above rely on', async () => {
    assert.equal(APPROVAL_LISTENER.pendingRequestsMax, PENDING_TOTAL)
  })
}
