/**
 * The redemption world (design §5.3; task brief C). The lead, 2026-12-11 (R7): DSH's listener no longer registers the
 * ticket route; the redemption runs only inside the pairing exchange, through the same token-endpoint pipeline. This
 * world keeps that pipeline around the handler, mounted on the harness's own server at the K1 path PATHS.ticket (a
 * test mount, not DSH's listener), and offers the handler itself as `redemption` for direct handle() rows.
 * It wires the real token store, failure limiter, bearer
 * verifier and token endpoint of C-OAUTH (bound as ../oauth/subject.mjs binds them), the real
 * request gate (src/mcp/http), the real pair store (../pairs/subject.mjs), and the phone
 * redemption handler mounted with the endpoint's own `formRoute(PATHS.ticket, handler)`, as the
 * connector's wiring registers it. Only C-TOKENS' registry is faked (PhoneTokenRegistry: the oauth
 * suite's FakeTokenRegistry with the K1d `phone` / `hosted` markers). Served on 127.0.0.1 by a
 * Node server that routes exact paths like DSH's webServer; requests carry any `Host`.
 */
import assert from 'node:assert/strict'
import http from 'node:http'
import { FakeTokenRegistry, fakeClock, recordingLogger } from '../oauth/fakes.mjs'
import { storeWorld } from '../oauth/subject.mjs'
import { pairWorld } from '../pairs/subject.mjs'
import { FIXTURE, HOSTS, PATHS, SUBJECT, TRUST } from './constants.mjs'
import { httpModule, redeemModule } from './subject.mjs'

const LISTEN_HOST = HOSTS.loopbackNames[1]
const NO_ROUTE = Object.freeze({ status: 404, urlBase: 'http://x' })

/** C-TOKENS' registry, faked: entries can be phone or hosted entries (K1d TokenEntry). */
export class PhoneTokenRegistry {
  inner = new FakeTokenRegistry()
  #phones = new Set()
  #hosted = new Set()
  #mark = (e) => (e === undefined ? undefined : Object.freeze({ ...e, phone: this.#phones.has(e.entryKey), hosted: this.#hosted.has(e.entryKey) }))
  /** Adds an entry: `{entryKey, value}`. */
  add({ phone = false, hosted = false, ...rest } = {}) {
    const made = this.inner.add(rest)
    if (phone) this.#phones.add(made.entryKey)
    if (hosted) this.#hosted.add(made.entryKey)
    return made
  }
  match(value) { return this.#mark(this.inner.match(value)) }
  get(entryKey) { return this.#mark(this.inner.get(entryKey)) }
  list() { return this.inner.list().map(this.#mark) }
  onRevoked(listener) { return this.inner.onRevoked(listener) }
  disable(entryKey) { this.inner.disable(entryKey) }
  remove(entryKey) { this.inner.remove(entryKey) }
}

/** One request to the world's server, with any `Host`; the body is read whole. */
function send(port, { method, path: target, host, headers = {}, body }) {
  return new Promise((resolve, reject) => {
    const req = http.request({ host: LISTEN_HOST, port, method, path: target, setHost: false, headers: { host, ...headers } }, (res) => {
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

/** The world; the handle offers what ../oauth/cases.mjs's request helpers use (origin, hostHeader, send). */
export async function redeemWorld(t, sdk) {
  const clock = fakeClock()
  const logger = recordingLogger()
  const tokens = new PhoneTokenRegistry()
  const pairs = await pairWorld(t, sdk)
  const stores = await storeWorld(t, sdk)
  const facts = Object.freeze({ host: LISTEN_HOST, secure: false, trustedHosts: Object.freeze([FIXTURE.trustedHost]), approvalPort: () => TRUST.approvalPort, now: clock.now })
  const gate = (await httpModule(sdk)).createRequestGate(facts)
  const { createPhoneRedemption } = await redeemModule(sdk)
  const approvalOrigin = (req, origin) => {
    const { protocol, hostname } = new URL(origin)
    return HOSTS.loopbackNames.includes(hostname) ? `${protocol}//${hostname}:${facts.approvalPort()}` : origin
  }
  const tokenStore = stores.store
  const unfollow = stores.made.revocations(tokens, tokenStore, { logger })
  t.after(() => unfollow?.())
  const failureLimiter = stores.made.limiter()
  const verifier = stores.made.verifier({ tokenStore, tokenRegistry: tokens, pairStore: pairs.store })
  const endpoint = stores.made.endpoint({ gate, failureLimiter, tokenStore, tokenRegistry: tokens, pairStore: pairs.store, secure: facts.secure, approvalOrigin, now: clock.now, logger })
  assert.equal(typeof endpoint?.[SUBJECT.formRoute], 'function', 'the token endpoint has no formRoute()')
  const redemption = createPhoneRedemption({ tokenStore, tokenRegistry: tokens, pairStore: pairs.store })
  const ticket = endpoint[SUBJECT.formRoute](PATHS.ticket, redemption)
  assert.equal(ticket?.kind, SUBJECT.exactRoute, 'formRoute is not an exact WebRoute')
  assert.equal(ticket?.path, PATHS.ticket)
  assert.equal(typeof ticket?.handler, 'function')
  const routes = [...endpoint.routes, ticket]
  const remoteAddresses = []
  const server = http.createServer((req, res) => {
    remoteAddresses.push(req.socket.remoteAddress)
    const pathname = new URL(req.url ?? '/', NO_ROUTE.urlBase).pathname
    const route = routes.find((r) => r.path === pathname)
    if (route !== undefined) return route.handler(req, res)
    res.writeHead(NO_ROUTE.status)
    res.end()
  })
  await new Promise((resolve) => server.listen(0, LISTEN_HOST, resolve))
  t.after(() => new Promise((resolve) => { server.closeAllConnections(); server.close(resolve) }))
  const port = server.address().port
  return {
    clock, logger, tokens, pairs, facts, port, verifier, failureLimiter, remoteAddresses, redemption,
    hostHeader: (host = LISTEN_HOST) => (HOSTS.loopbackNames.includes(host) ? `${host}:${port}` : host),
    origin: (host = LISTEN_HOST) => (HOSTS.loopbackNames.includes(host) ? `${HOSTS.loopbackScheme}//${host}:${port}` : `${HOSTS.remoteScheme}//${host}`),
    send: (req) => send(port, req),
  }
}
