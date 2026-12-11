/**
 * The tunnel door's route map world (token-first item 2; ARCH §3.3, §5): doorRoutes({mcpHandler, tokenEndpoint,
 * redemption}) over real parts, served by a Node server that dispatches the exact path through the returned Map (any
 * other path 404), as the door will. Real: the token registry (../tokens/world.mjs, DSH storage; an entry is a phone
 * entry only through expose), the pair store (../pairs/subject.mjs), C-OAUTH's token store, failure limiter, bearer
 * verifier, revocation follower and token endpoint (../oauth/subject.mjs storeWorld), the request gate (src/mcp/http
 * createRequestGate, trusting the tunnel host, secure: true as behind cloudflared) and the phone redemption
 * (src/phone). Only the MCP handler is a recording stand-in: the map must hand it over as given.
 * Requests carry Host = the tunnel host and no Origin, as the installed app sends them (ARCH §1).
 */
import assert from 'node:assert/strict'
import http from 'node:http'
import { fakeClock, recordingLogger } from '../oauth/fakes.mjs'
import { storeWorld } from '../oauth/subject.mjs'
import { pairWorld } from '../pairs/subject.mjs'
import { worldFor } from '../tokens/world.mjs'
import { HOSTS, QR_V1, TRUST } from './constants.mjs'
import { httpModule, redeemModule, routesModule } from './subject.mjs'

const LISTEN_HOST = HOSTS.loopbackNames[1]
const NO_ROUTE = Object.freeze({ status: 404, urlBase: 'http://x' })
/** What the stand-in MCP handler answers (fixture). */
export const MCP_STAND_IN = Object.freeze({ status: 299, body: 'fbtest-mcp-handler' })

/** One request to the world's server; the body is read whole. */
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

/** The world; the handle offers what ../oauth/cases.mjs's request helpers use (origin, hostHeader, send, verifier, clock). */
export async function doorWorld(t, sdk) {
  const clock = fakeClock()
  const logger = recordingLogger()
  const tokens = await worldFor(t, sdk)
  const registry = tokens.registry
  const pairs = await pairWorld(t, sdk)
  const stores = await storeWorld(t, sdk)
  const facts = Object.freeze({ host: LISTEN_HOST, secure: true, trustedHosts: Object.freeze([QR_V1.tunnelHost]), approvalPort: () => TRUST.approvalPort, now: clock.now })
  const gate = (await httpModule(sdk)).createRequestGate(facts)
  const tokenStore = stores.store
  const unfollow = stores.made.revocations(registry, tokenStore, { logger })
  t.after(() => unfollow?.())
  const failureLimiter = stores.made.limiter()
  const verifier = stores.made.verifier({ tokenStore, tokenRegistry: registry, pairStore: pairs.store })
  const approvalOrigin = (req, origin) => origin
  const tokenEndpoint = stores.made.endpoint({ gate, failureLimiter, tokenStore, tokenRegistry: registry, pairStore: pairs.store, secure: facts.secure, approvalOrigin, now: clock.now, logger })
  const redemption = (await redeemModule(sdk)).createPhoneRedemption({ tokenStore, tokenRegistry: registry, pairStore: pairs.store })
  const mcpCalls = []
  const mcpHandler = (req, res) => {
    mcpCalls.push({ method: req.method, url: req.url })
    res.writeHead(MCP_STAND_IN.status)
    res.end(MCP_STAND_IN.body)
  }
  const routes = (await routesModule(sdk)).doorRoutes({ mcpHandler, tokenEndpoint, redemption })
  assert.ok(routes instanceof Map, 'doorRoutes did not return a Map')
  const server = http.createServer((req, res) => {
    const handler = routes.get(new URL(req.url ?? '/', NO_ROUTE.urlBase).pathname)
    if (handler !== undefined) return handler(req, res)
    res.writeHead(NO_ROUTE.status)
    res.end()
  })
  await new Promise((resolve) => server.listen(0, LISTEN_HOST, resolve))
  t.after(() => new Promise((resolve) => { server.closeAllConnections(); server.close(resolve) }))
  const port = server.address().port
  return {
    clock, logger, tokens, registry, pairs, verifier, failureLimiter, routes, mcpHandler, mcpCalls,
    /** The Host every request carries: the tunnel host (the app dials the QR's mcp origin). */
    hostHeader: () => QR_V1.tunnelHost,
    /** The origin the app sees: https://<tunnel host>. */
    origin: () => 'https://' + QR_V1.tunnelHost,
    send: (req) => send(port, req),
  }
}
