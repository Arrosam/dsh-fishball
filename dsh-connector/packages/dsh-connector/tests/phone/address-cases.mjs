/**
 * ADDR3: the caller address of the failure limiter is injectable (token-first item 3, the lead's R4, 2026-12-11; ARCH
 * §3.4): createTokenEndpoint({…, addressOf}) and createMcpEndpoint({…, addressOf}). Decision Table over what
 * addressOf answers: a string → that string is the caller's address (two tunnel callers on one loopback socket get
 * separate failure buckets); undefined → the socket's remoteAddress (the behaviour without injection).
 * Level: the token endpoint with C-OAUTH's real store and failure limiter (../oauth/subject.mjs storeWorld) behind a
 * fake gate, served on loopback; the MCP endpoint in C-HTTP's world (../mcp-http/subject.mjs) with its K1-rule fake
 * limiter. Every request comes from the same loopback socket address; only addressOf tells the callers apart.
 */
import assert from 'node:assert/strict'
import http from 'node:http'
import { assertError, assertLimited, tokenRequest } from '../oauth/cases.mjs'
import { FakeGate, FakePairStore, FakeTokenRegistry, fakeClock, recordingLogger } from '../oauth/fakes.mjs'
import { storeWorld } from '../oauth/subject.mjs'
import { modernRpc, post, wireOf } from '../mcp-http/cases.mjs'
import { FIXTURE as HTTP_FIXTURE, RPC } from '../mcp-http/constants.mjs'
import { LimitingFailures, httpWorld } from '../mcp-http/subject.mjs'
import { CLIENT_AUTH, FAILURE_LIMIT, HOSTS, OAUTH_ERROR, PATHS } from './constants.mjs'
import { tokenValue } from './fakes.mjs'

const ID = Object.freeze({ token: 'ADDR3-DT-01', mcp: 'ADDR3-DT-02' })
const LOOPBACK = HOSTS.loopbackNames[1]
/** Two tunnel callers' cf-connecting-ip values and one client id (fixture). */
const CALLER = Object.freeze({ a: '198.51.100.1', b: '198.51.100.2' })
const CLIENT_ID = 'fbm-0123456789abcdef'
const TO_LIMIT = Math.max(FAILURE_LIMIT.perKeyPerWindow, FAILURE_LIMIT.perAddressPerWindow)
const RETRY_AFTER = 'retry-after'

/** One request to `port` with any Host; the body read whole and parsed when JSON. */
function send(port, { method, path: target, host, headers = {}, body }) {
  return new Promise((resolve, reject) => {
    const req = http.request({ host: LOOPBACK, port, method, path: target, setHost: false, headers: { host, ...headers } }, (res) => {
      const chunks = []
      res.on('data', (c) => chunks.push(c))
      res.on('end', () => {
        const text = Buffer.concat(chunks).toString('utf8')
        let json = null
        try { json = text === '' ? null : JSON.parse(text) } catch { json = null }
        resolve({ status: res.statusCode, headers: res.headers, text, body: json })
      })
    })
    req.on('error', reject)
    if (body !== undefined) req.write(body)
    req.end()
  })
}

/** The token endpoint with `addressOf = () => w.caller` (undefined: none named), served on loopback. */
async function tokenWorld(t, sdk) {
  const clock = fakeClock()
  const logger = recordingLogger()
  const tokens = new FakeTokenRegistry()
  const pairs = new FakePairStore()
  const facts = Object.freeze({ host: LOOPBACK, secure: false, trustedHosts: Object.freeze([]), approvalPort: () => 0, now: clock.now })
  const stores = await storeWorld(t, sdk)
  const w = { caller: undefined, clock }
  const endpoint = stores.made.endpoint({
    gate: new FakeGate(facts), failureLimiter: stores.made.limiter(), tokenStore: stores.store, tokenRegistry: tokens, pairStore: pairs,
    secure: facts.secure, approvalOrigin: (req, origin) => origin, now: clock.now, logger, addressOf: () => w.caller,
  })
  const server = http.createServer((req, res) => {
    const route = endpoint.routes.find((r) => r.path === new URL(req.url ?? '/', 'http://x').pathname)
    if (route !== undefined) return route.handler(req, res)
    res.writeHead(404)
    res.end()
  })
  await new Promise((resolve) => server.listen(0, LOOPBACK, resolve))
  t.after(() => new Promise((resolve) => { server.closeAllConnections(); server.close(resolve) }))
  const { port } = server.address()
  return Object.assign(w, {
    hostHeader: () => LOOPBACK + ':' + port,
    origin: () => HOSTS.loopbackScheme + '//' + LOOPBACK + ':' + port,
    send: (req) => send(port, req),
  })
}
/** A client_credentials request with an unknown secret (a counted 401 invalid_client) from `caller`. */
const refused = (w, caller) => { w.caller = caller; return tokenRequest(w, { auth: CLIENT_AUTH.post, clientId: CLIENT_ID, secret: tokenValue() }) }
/** `caller` reaches the failure limit: perKeyPerWindow refusals, then 429. */
async function lockOut(w, caller) {
  for (let i = 0; i < FAILURE_LIMIT.perKeyPerWindow; i += 1) assertError(await refused(w, caller), OAUTH_ERROR.invalidClient)
  assertLimited(await refused(w, caller))
}

export function registerAddressCases(sdk, counter) {
  const row = (id, part, title, fn) => counter.caseTest(sdk, id, part, title, fn)

  row(ID.token, 'addressOf answers a string', `token endpoint: caller ${CALLER.a} locked out by refused secrets; caller ${CALLER.b} (same socket, same client id) is still answered 401 invalid_client, not 429`, async (t) => {
    const w = await tokenWorld(t, sdk)
    await lockOut(w, CALLER.a)
    assertError(await refused(w, CALLER.b), OAUTH_ERROR.invalidClient)
  })
  row(ID.token, 'addressOf answers undefined', `token endpoint: requests whose addressOf is undefined share the socket's bucket and get locked out; caller ${CALLER.a} is not`, async (t) => {
    const w = await tokenWorld(t, sdk)
    await lockOut(w, undefined)
    assertError(await refused(w, CALLER.a), OAUTH_ERROR.invalidClient)
  })

  /** C-HTTP's world with the K1-rule limiter and addressOf = () => w.caller. */
  const mcpWorld = async (t) => {
    const holder = { caller: undefined }
    const w = await httpWorld(t, sdk, {}, { failures: new LimitingFailures(), addressOf: () => holder.caller })
    return Object.defineProperty(w, 'caller', { set(v) { holder.caller = v }, get() { return holder.caller } })
  }
  const bad = (w, wire, caller, i) => { w.caller = caller; return post(w, wire, modernRpc(wire, RPC.discover), { token: HTTP_FIXTURE.wrongToken(i) }) }
  row(ID.mcp, 'addressOf answers a string', `MCP endpoint: refused bearers are counted on the injected address; once ${CALLER.a} is limited its next refusal carries Retry-After and is not counted, while ${CALLER.b}'s is counted on ${CALLER.b} without Retry-After`, async (t) => {
    const w = await mcpWorld(t)
    const wire = await wireOf(sdk)
    for (let i = 0; i < TO_LIMIT; i += 1) await bad(w, wire, CALLER.a, i)
    assert.deepEqual([...new Set(w.failures.recorded.map((f) => f.key.remoteAddress))], [CALLER.a])
    const counted = w.failures.recorded.length
    const limited = await bad(w, wire, CALLER.a, TO_LIMIT)
    assert.match(limited.headers[RETRY_AFTER] ?? '', /^\d+$/)
    assert.equal(w.failures.recorded.length, counted)
    const other = await bad(w, wire, CALLER.b, TO_LIMIT + 1)
    assert.equal(other.headers[RETRY_AFTER], undefined, 'the other caller is limited too')
    assert.deepEqual(w.failures.recorded.slice(counted).map((f) => f.key.remoteAddress), [CALLER.b])
  })
  row(ID.mcp, 'addressOf answers undefined', `MCP endpoint: a refused bearer whose addressOf is undefined is counted on the socket address (${HTTP_FIXTURE.loopback}); one with ${CALLER.a} on ${CALLER.a}`, async (t) => {
    const w = await mcpWorld(t)
    const wire = await wireOf(sdk)
    await bad(w, wire, undefined, 0)
    await bad(w, wire, CALLER.a, 1)
    assert.deepEqual(w.failures.recorded.map((f) => f.key.remoteAddress), [HTTP_FIXTURE.loopback, CALLER.a])
  })
}
