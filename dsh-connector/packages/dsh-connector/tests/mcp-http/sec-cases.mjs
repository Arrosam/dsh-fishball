/**
 * Security review 2026-12-08 F1 (requirement 5) and F2 (requirements 8–12), MCP endpoint. Black box over
 * the real route (subject.mjs httpWorld) with the SDK client or raw requests; the verifier, the pair
 * store, the entry registry and the token store's chain revocations are fakes (FakeVerifier,
 * FakeChains: `revokeChain` / `revokeEntryChains` report `{chainId}` / `{entryKey}` as the store does,
 * and the world wires them to the route as C-WIRE does).
 * - SEC-F1-MCP: a refused bearer from a FailureLimiter-limited address → 401 invalid_token, Retry-After
 *   in whole seconds, no body; never 429; not counted; a valid bearer always passes.
 * - SEC-F2-EXPIRY (8): a listen stream ends when its access token expires; slot and presence are freed.
 *   The 1 h expiry is checked on a recording stand-in for the timer (no real hour); a short expiry runs
 *   on the real clock.
 * - SEC-F2-CHAIN (9, 10): a revoked chain ends its tokens' streams at once; others stay.
 * - SEC-F2-OPEN (11): a bearer that stops verifying while the stream is built → a cancelled stream,
 *   not counted.
 * - SEC-F2-ENTRY (12): disabling the entry closes every stream of the entry, as before.
 * Decision table (revocation kind x stream kind) and state transition (Open -> Ended) rows.
 */
import assert from 'node:assert/strict'
import { caseTest } from 'dsh-connector-test-helpers/cases'
import { mcpHeaders, upload } from './amend-cases.mjs'
import { assert401, assertDiscovered, modernRpc, post, wireOf } from './cases.mjs'
import { ENDPOINT_LIMITS, FAILURE_LIMIT, FIXTURE, HEADER, PROTOCOL, RATE_LIMITS, RESOURCE, REVOCATION, RPC, WAIT } from './constants.mjs'
import { LimitingFailures, httpWorld } from './subject.mjs'

const F1 = 'SEC-F1-MCP'
const EXPIRY = 'SEC-F2-EXPIRY'
const CHAIN = 'SEC-F2-CHAIN'
const OPEN = 'SEC-F2-OPEN'
const ENTRY = 'SEC-F2-ENTRY'
/** Case data from the requirements: an access token lives one hour; a stream gets 5 s to flush. */
const ACCESS_MS = 60 * 60 * 1000
const sleep = (ms) => new Promise((resolve) => setTimeout(resolve, ms))
const settlesWithin = (promise, ms) => Promise.race([promise.then(() => true), sleep(ms).then(() => false)])
const listenRpc = (wire) => modernRpc(wire, RPC.listen, { params: { notifications: { resourceSubscriptions: [RESOURCE.events.uri] } } })
const WRONG = FIXTURE.wrongToken
const TO_LIMIT = Math.max(FAILURE_LIMIT.perKeyPerWindow, FAILURE_LIMIT.perAddressPerWindow)

const row = (sdk, id, part, title, fn, options) => caseTest(sdk, id, part, title, async (t) => fn(await httpWorld(t, sdk, {}, options), await wireOf(sdk), t))

/** A principal's SDK listen stream; `opts` go to `w.principal` (chainId, expiresAt, tag). */
async function listen(w, id, opts = {}) {
  const { token, caller } = w.principal(id, opts)
  const client = await w.connect(token, PROTOCOL.version)
  const subscription = await client.listen({ resourceSubscriptions: [RESOURCE.events.uri] }, { timeout: WAIT.ackMs })
  return { token, caller, client, subscription }
}
const closedSoon = (stream) => settlesWithin(stream.subscription.closed, WAIT.eventMs)
const staysOpen = async (stream) => !(await settlesWithin(stream.subscription.closed, WAIT.quietMs))

/**
 * A recording stand-in for `setTimeout` for one delay: the callback is held, not scheduled, so a case
 * ends the stream by "the hour passing" through `fire()`. Every other delay passes through.
 */
function holdTimers(delayMs, t) {
  const real = globalThis.setTimeout
  const held = []
  globalThis.setTimeout = (fn, ms, ...rest) => {
    if (ms !== delayMs) return real(fn, ms, ...rest)
    held.push({ fn, ms })
    return { unref() {}, ref() {}, hasRef: () => false }
  }
  t.after(() => { globalThis.setTimeout = real })
  return { held, restore() { globalThis.setTimeout = real }, fire() { for (const h of held.splice(0)) h.fn() } }
}

export function registerSecHttpCases(sdk) {
  // ---------------------------------------------------------------- requirement 5 (F1)
  const limited = (part, title, fn) => row(sdk, F1, part, title, fn, { failures: new LimitingFailures() })
  limited('401 not 429', `after ${TO_LIMIT} refused bearers, 20 more refused bearers are each 401 invalid_token with Retry-After and an empty body: never 429`, async (w, wire) => {
    for (let i = 0; i < TO_LIMIT; i += 1) await post(w, wire, modernRpc(wire, RPC.discover), { token: WRONG(i) })
    for (let i = 0; i < 20; i += 1) {
      const res = await post(w, wire, modernRpc(wire, RPC.discover), { token: WRONG(TO_LIMIT + i) })
      assert401(w, res, { presented: true })
      assert.match(res.headers[RATE_LIMITS.retryAfterHeader] ?? '', /^\d+$/)
      assert.equal(res.text, '')
    }
  })
  limited('valid always passes', 'a valid bearer passes before, during and after a flood from the same address', async (w, wire) => {
    const { token } = w.principal(FIXTURE.idP)
    assertDiscovered(await post(w, wire, modernRpc(wire, RPC.discover), { token }))
    for (let i = 0; i < TO_LIMIT + 30; i += 1) await post(w, wire, modernRpc(wire, RPC.discover), { token: WRONG(i) })
    assertDiscovered(await post(w, wire, modernRpc(wire, RPC.discover), { token }))
  })
  limited('expired client refreshes', 'an expired token of a real client during the flood is 401 invalid_token (so the client refreshes), not 429', async (w, wire) => {
    const { token } = w.principal(FIXTURE.idP)
    w.verifier.issue(token, undefined)
    for (let i = 0; i < TO_LIMIT; i += 1) await post(w, wire, modernRpc(wire, RPC.discover), { token: WRONG(i) })
    assert401(w, await post(w, wire, modernRpc(wire, RPC.discover), { token }), { presented: true })
  })
  limited('limited uncounted', 'refusals while limited are not counted: the recorded failures stay at the count that limited the address', async (w, wire) => {
    for (let i = 0; i < TO_LIMIT; i += 1) await post(w, wire, modernRpc(wire, RPC.discover), { token: WRONG(i) })
    const counted = w.failures.recorded.length
    for (let i = 0; i < 10; i += 1) await post(w, wire, modernRpc(wire, RPC.discover), { token: WRONG(TO_LIMIT + i) })
    assert.equal(w.failures.recorded.length, counted)
  })

  // ---------------------------------------------------------------- requirement 8: expiry
  row(sdk, EXPIRY, '1 h on the timer', 'a stream opened by a token that expires one hour from now is held for exactly 3 600 000 ms; when that time passes the stream ends and presence is freed', async (w, _wire, t) => {
    const timers = holdTimers(ACCESS_MS, t)
    const s = await listen(w, FIXTURE.idP)
    timers.restore()
    assert.equal(timers.held.length, 1, 'no one-hour expiry was armed for the stream')
    assert.equal(await staysOpen(s), true, 'the stream ended before its token expired')
    assert.equal(w.presence.isConnected(s.caller.principalKey), true)
    timers.fire()
    assert.equal(await closedSoon(s), true, 'the stream outlived its token')
    assert.equal(w.presence.isConnected(s.caller.principalKey), false, 'presence not freed')
  })
  row(sdk, EXPIRY, 'real expiry', 'a token expiring 300 ms from now ends its stream shortly after, not before', async (w) => {
    const started = Date.now()
    const s = await listen(w, FIXTURE.idP, { expiresAt: w.clock.now() + 300 })
    assert.equal(await closedSoon(s), true)
    assert.ok(Date.now() - started >= 250, 'the stream ended long before its token expired')
    assert.equal(w.presence.isConnected(s.caller.principalKey), false)
  })
  row(sdk, EXPIRY, 'other streams stay', 'two streams of one principal, one token expiring and one not: only the first ends; presence stays until the last ends', async (w) => {
    const short = await listen(w, FIXTURE.idP, { expiresAt: w.clock.now() + 300, tag: '-short' })
    const long = await listen(w, FIXTURE.idP)
    assert.equal(await closedSoon(short), true)
    assert.equal(await staysOpen(long), true)
    assert.equal(w.presence.isConnected(long.caller.principalKey), true)
  })
  row(sdk, EXPIRY, 'slot freed', `${ENDPOINT_LIMITS.listenStreamsPerPrincipal} streams open (the cap), one ends at expiry: a new stream then opens`, async (w) => {
    const first = await listen(w, FIXTURE.idP, { expiresAt: w.clock.now() + 300, tag: '-0' })
    const rest = []
    for (let i = 1; i < ENDPOINT_LIMITS.listenStreamsPerPrincipal; i += 1) rest.push(await listen(w, FIXTURE.idP, { tag: `-${i}` }))
    assert.equal(await closedSoon(first), true)
    const next = await listen(w, FIXTURE.idP, { tag: '-next' })
    assert.equal(await staysOpen(next), true)
    assert.equal(rest.length, ENDPOINT_LIMITS.listenStreamsPerPrincipal - 1)
  })
  row(sdk, EXPIRY, 'no complete frame', 'a stream that ended at expiry finishes its response without a "complete" frame', async (w, wire) => {
    const { token } = w.principal(FIXTURE.idP, { expiresAt: w.clock.now() + 300 })
    const text = JSON.stringify(listenRpc(wire))
    const held = upload(w, mcpHeaders(wire, listenRpc(wire), token), Buffer.byteLength(text))
    held.finish(text)
    const res = await Promise.race([held.response, sleep(WAIT.eventMs).then(() => null)])
    assert.ok(res !== null, 'the response did not complete after expiry')
    assert.equal(/complete/i.test(res.text), false, `a complete frame was sent: ${res.text.slice(0, 300)}`)
  })

  // --------------------------------------------------------- requirements 9, 10: chain revocation
  // Decision table: revocation (chain A, entry's chains) x stream (chain A, chain B, machine) of one entry.
  const trio = async (w) => ({
    a: await listen(w, FIXTURE.idP, { chainId: 'chain-a', tag: '-a' }),
    b: await listen(w, FIXTURE.idP, { chainId: 'chain-b', tag: '-b' }),
    machine: await listen(w, FIXTURE.idP, { tag: '-machine' }),
    other: await listen(w, FIXTURE.idQ, { chainId: 'chain-q', tag: '-q' }),
  })
  row(sdk, CHAIN, '9 revokeChain', 'revoking chain A ends A\'s stream at once; chain B\'s, the machine token\'s and another entry\'s streams stay open', async (w) => {
    const s = await trio(w)
    w.chains.revokeChain('chain-a')
    assert.equal(await settlesWithin(s.a.subscription.closed, WAIT.eventMs / 2), true, 'chain A\'s stream stayed open')
    for (const name of ['b', 'machine', 'other']) assert.equal(await staysOpen(s[name]), true, `${name}'s stream closed`)
    assert.equal(w.presence.isConnected(s.a.caller.principalKey), true, 'the principal still has open streams')
  })
  row(sdk, CHAIN, '9 two streams one chain', 'every stream opened with the revoked chain\'s tokens ends', async (w) => {
    const one = await listen(w, FIXTURE.idP, { chainId: 'chain-a', tag: '-1' })
    const two = await listen(w, FIXTURE.idP, { chainId: 'chain-a', tag: '-2' })
    w.chains.revokeChain('chain-a')
    assert.equal(await closedSoon(one) && await closedSoon(two), true)
    assert.equal(w.presence.isConnected(one.caller.principalKey), false)
  })
  row(sdk, CHAIN, '9 unknown chain', 'revoking a chain no stream belongs to changes nothing', async (w) => {
    const s = await trio(w)
    w.chains.revokeChain('chain-nobody')
    for (const name of Object.keys(s)) assert.equal(await staysOpen(s[name]), true, `${name}'s stream closed`)
  })
  row(sdk, CHAIN, '10 revokeEntryChains', 'a reconnect on the approval page ends every chain-token stream of the entry; its machine-token stream and other entries\' streams stay open', async (w) => {
    const s = await trio(w)
    w.chains.revokeEntryChains(s.a.caller.entryKey)
    assert.equal(await closedSoon(s.a) && await closedSoon(s.b), true, 'a chain-token stream of the entry stayed open')
    assert.equal(await staysOpen(s.machine), true, 'the chainless stream closed')
    assert.equal(await staysOpen(s.other), true, 'another entry\'s stream closed')
    assert.equal(w.presence.isConnected(s.machine.caller.principalKey), true)
  })
  row(sdk, CHAIN, '10 entry without chains', 'revokeEntryChains of an entry holding only a machine-token stream closes nothing', async (w) => {
    const machine = await listen(w, FIXTURE.idP)
    w.chains.revokeEntryChains(machine.caller.entryKey)
    assert.equal(await staysOpen(machine), true)
  })

  // ---------------------------------------------------------------- requirement 11: the open race
  row(sdk, OPEN, 'bearer stops verifying', 'a listen whose bearer stops verifying while the stream is built gets a cancelled stream: it ends at once, P is never connected', async (w, wire) => {
    const { token, caller } = w.principal(FIXTURE.idP)
    w.verifier.expireAfter(token, 1)
    const text = JSON.stringify(listenRpc(wire))
    const held = upload(w, mcpHeaders(wire, listenRpc(wire), token), Buffer.byteLength(text))
    held.finish(text)
    const res = await Promise.race([held.response, sleep(WAIT.eventMs).then(() => null)])
    assert.ok(res !== null, 'the response never completed: a stream stayed open')
    assert.equal(w.presence.isConnected(caller.principalKey), false, 'presence changed')
  })
  row(sdk, OPEN, 'not counted', 'a cancelled open holds no slot: after the cap\'s worth of cancelled opens, a valid listen still opens', async (w, wire) => {
    for (let i = 0; i < ENDPOINT_LIMITS.listenStreamsPerPrincipal + 2; i += 1) {
      const { token } = w.principal(FIXTURE.idP, { tag: `-x${i}` })
      w.verifier.expireAfter(token, 1)
      const text = JSON.stringify(listenRpc(wire))
      const held = upload(w, mcpHeaders(wire, listenRpc(wire), token), Buffer.byteLength(text))
      held.finish(text)
      await Promise.race([held.response, sleep(WAIT.eventMs)])
    }
    const ok = await listen(w, FIXTURE.idP)
    assert.equal(await staysOpen(ok), true)
    assert.equal(w.presence.isConnected(ok.caller.principalKey), true)
  })
  row(sdk, OPEN, 'withdrawn before listen', 'a withdrawn bearer is the ordinary 401 and never a stream', async (w, wire) => {
    const { token } = w.principal(FIXTURE.idP)
    w.verifier.issue(token, undefined)
    assert401(w, await post(w, wire, listenRpc(wire), { token }), { presented: true })
  })

  // ---------------------------------------------------------------- requirement 12: entry disable
  row(sdk, ENTRY, 'disable closes all', 'disabling the entry closes its chain-token and machine-token streams alike; another entry\'s stream stays open', async (w) => {
    const s = await trio(w)
    w.tokens.revoke(s.a.caller.entryKey, REVOCATION.disabled, FIXTURE.generation + 1)
    for (const name of ['a', 'b', 'machine']) assert.equal(await closedSoon(s[name]), true, `${name}'s stream stayed open`)
    assert.equal(await staysOpen(s.other), true)
  })
  row(sdk, ENTRY, 'delete closes all', 'deleting the entry does the same', async (w) => {
    const s = await trio(w)
    w.tokens.revoke(s.a.caller.entryKey, 'deleted', FIXTURE.generation + 1)
    for (const name of ['a', 'b', 'machine']) assert.equal(await closedSoon(s[name]), true, `${name}'s stream stayed open`)
  })
}
