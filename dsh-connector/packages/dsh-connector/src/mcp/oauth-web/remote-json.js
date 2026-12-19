/**
 * Safe JSON document fetch shared by the CIMD fetcher and the client's JWKS fetcher (`cimd.js`,
 * `jwks.js`). Network access is two injected seams, so no test reaches the network and the address
 * rule cannot be bypassed by a later lookup: `resolve(hostname)` answers the addresses once, every
 * one of them is checked, and `transport.get(url, addresses, signal)` connects only to those
 * checked addresses (the default transport pins node's `lookup` to them, as DSH's own
 * `dsh-web-fetch-http` does; that package exports no reusable helper, so the pinning is restated
 * here). Every limit is applied here, not in the transport: https only through the caller's URL
 * check, no redirect followed, the caller's byte and time bounds, and a cache by `max-age` capped at
 * the caller's limits. Failures are never cached. Every exchange is aborted when it ends, read or
 * not, so no refused response keeps its socket.
 */
import { lookup } from 'node:dns/promises'
import https from 'node:https'
import { BlockList, isIP } from 'node:net'
import { TIME_UNIT } from '../../../mcp-schema/index.js'
import { BLOCKED_SUBNETS, CIMD_HTTP, SERVER_EVENT } from './constants.js'
import { readCapped } from './io.js'

const blocked = new BlockList()
for (const [network, prefix] of BLOCKED_SUBNETS.ipv4) blocked.addSubnet(network, prefix, BLOCKED_SUBNETS.family.ipv4)
for (const [network, prefix] of BLOCKED_SUBNETS.ipv6) blocked.addSubnet(network, prefix, BLOCKED_SUBNETS.family.ipv6)

const IP_FAMILY = Object.freeze({ 4: BLOCKED_SUBNETS.family.ipv4, 6: BLOCKED_SUBNETS.family.ipv6 })

/** Whether a resolved address is one no CIMD or JWKS fetch may reach; anything unparsable counts as blocked. */
export function isBlockedAddress(address) {
  const family = IP_FAMILY[isIP(address)]
  return family === undefined || blocked.check(address, family)
}

const stripBrackets = (hostname) => (hostname.startsWith('[') && hostname.endsWith(']') ? hostname.slice(1, -1) : hostname)

/** The system resolver: every address of `hostname`, in the resolver's order. */
async function systemResolve(hostname) {
  const answers = await lookup(hostname, { all: true, verbatim: true })
  return answers.map((answer) => answer.address)
}

/**
 * The default transport: one GET over node:https whose `lookup` serves only the checked addresses,
 * so the connection cannot resolve the name again (no DNS-rebinding window). The URL's hostname
 * stays the TLS server name and the Host header.
 */
const httpsTransport = Object.freeze({
  get(url, addresses, signal) {
    return new Promise((resolve, reject) => {
      const pinned = (hostname, options, callback) => {
        const all = addresses.map((address) => ({ address, family: isIP(address) }))
        if (options?.all) callback(null, all)
        else callback(null, all[0].address, all[0].family)
      }
      const request = https.request(url, {
        method: CIMD_HTTP.method, agent: CIMD_HTTP.agent, lookup: pinned, signal, headers: { [CIMD_HTTP.headers.accept]: CIMD_HTTP.accept },
      },
        (response) => resolve({ status: response.statusCode, headers: response.headers, body: response }))
      request.on(SERVER_EVENT.error, reject)
      request.end()
    })
  },
})

/** The response's cache lifetime in ms (RFC 9111 §5.2.2): 0 unless a `max-age` allows reuse; capped by `maxCacheMs`. */
function cacheLifetimeMs(cacheControl, maxCacheMs) {
  const value = Array.isArray(cacheControl) ? cacheControl.join(',') : cacheControl ?? ''
  if (CIMD_HTTP.noReuseDirectives.test(value)) return 0
  const match = CIMD_HTTP.maxAge.exec(value)
  return match === null ? 0 : Math.min(Number(match[2]) * TIME_UNIT.msPerSecond, maxCacheMs)
}

const isRedirect = (status) => status >= CIMD_HTTP.redirectStatuses.min && status <= CIMD_HTTP.redirectStatuses.max

/** A refusal carrying one of the caller's reason codes, thrown inside one fetch and caught at its end. */
class RemoteRefusal extends Error {
  constructor(reason) {
    super(reason)
    this.reason = reason
  }
}

/**
 * Builds a fetcher of bounded JSON documents from public https URLs only.
 * @param options.resolve - `(hostname) => Promise<string[]>` addresses (default: the system resolver)
 * @param options.transport - `{get(url: URL, addresses: string[], signal: AbortSignal) => Promise<{status, headers, body: AsyncIterable<Uint8Array>}>}`
 *   (default: node:https pinned to `addresses`); `headers` names are lower case, as Node's
 * @param options.now - the clock of the cache, `() => epoch ms`
 * @param options.timers - `{setTimeout, clearTimeout}` for the time bound (default: the global ones)
 * @param options.limits - `{maxBytes, timeoutMs, maxCacheMs, cacheEntriesMax}`
 * @param options.checkUrl - `(url: string) => reason | undefined`: the URL rule (https, shape)
 * @param options.validate - `(doc, url: string) => reason | undefined`: the document rule
 * @param options.reasons - `{urlInvalid, unresolvable, privateAddress, redirect, status, notJson, tooLarge,
 *   timeout, fetchFailed}`
 * @returns `{fetch(url, {refresh?}?) => Promise<{ok: true, doc} | {ok: false, reason}>}`; it never
 *   rejects, and `reason` is for diagnostics only, never shown to a client.
 */
export function createRemoteJsonFetcher({ resolve = systemResolve, transport = httpsTransport, now = Date.now, timers = globalThis, limits, checkUrl, validate, reasons }) {
  /**
   * url → {doc, expiresAt}, in insertion order (a Map's), so the oldest is first. At
   * `limits.cacheEntriesMax` the oldest is evicted; an expired hit is dropped when read.
   */
  const cache = new Map()

  function remember(url, doc, lifetimeMs) {
    cache.delete(url)
    if (lifetimeMs <= 0) return
    while (cache.size >= limits.cacheEntriesMax) cache.delete(cache.keys().next().value)
    cache.set(url, { doc, expiresAt: now() + lifetimeMs })
  }

  function cached(url) {
    const hit = cache.get(url)
    if (hit === undefined) return undefined
    if (hit.expiresAt > now()) return hit.doc
    cache.delete(url)
    return undefined
  }

  async function checkedAddresses(url) {
    const hostname = stripBrackets(url.hostname)
    let addresses
    try {
      addresses = isIP(hostname) === 0 ? await resolve(hostname) : [hostname]
    } catch {
      throw new RemoteRefusal(reasons.unresolvable)
    }
    if (!Array.isArray(addresses) || addresses.length === 0) throw new RemoteRefusal(reasons.unresolvable)
    // Every answer must be public, or none is used: refused before any connection.
    if (addresses.some(isBlockedAddress)) throw new RemoteRefusal(reasons.privateAddress)
    return addresses
  }

  async function download(urlText, signal) {
    const url = new URL(urlText)
    const addresses = await checkedAddresses(url)
    const response = await transport.get(url, addresses, signal)
    if (isRedirect(response.status)) throw new RemoteRefusal(reasons.redirect)
    if (response.status !== CIMD_HTTP.okStatus) throw new RemoteRefusal(reasons.status)
    if (!CIMD_HTTP.jsonType.test(response.headers?.[CIMD_HTTP.headers.contentType] ?? '')) throw new RemoteRefusal(reasons.notJson)
    const text = await readCapped(response.body, limits.maxBytes)
    if (text === undefined) throw new RemoteRefusal(reasons.tooLarge)
    let doc
    try { doc = JSON.parse(text) } catch { throw new RemoteRefusal(reasons.notJson) }
    const problem = validate(doc, urlText)
    if (problem !== undefined) throw new RemoteRefusal(problem)
    return { doc, lifetimeMs: cacheLifetimeMs(response.headers?.[CIMD_HTTP.headers.cacheControl], limits.maxCacheMs) }
  }

  /** The time bound covers resolution, connection and the body; when it fires the exchange is aborted. */
  async function bounded(urlText) {
    const controller = new AbortController()
    let timer
    const expiry = new Promise((_, reject) => {
      timer = timers.setTimeout(() => {
        controller.abort()
        reject(new RemoteRefusal(reasons.timeout))
      }, limits.timeoutMs)
    })
    const exchange = download(urlText, controller.signal)
    // The losing side of the race must not surface as an unhandled rejection.
    exchange.catch(() => {})
    try {
      return await Promise.race([exchange, expiry])
    } finally {
      timers.clearTimeout(timer)
      // Releases the socket of a response that was refused before (or without) its body being read.
      controller.abort()
    }
  }

  return Object.freeze({
    async fetch(url, options = {}) {
      const invalid = checkUrl(url)
      if (invalid !== undefined) return { ok: false, reason: invalid }
      if (options?.refresh !== true) {
        const hit = cached(url)
        if (hit !== undefined) return { ok: true, doc: hit }
      }
      try {
        const { doc, lifetimeMs } = await bounded(url)
        remember(url, doc, lifetimeMs)
        return { ok: true, doc }
      } catch (error) {
        return { ok: false, reason: error instanceof RemoteRefusal ? error.reason : reasons.fetchFailed }
      }
    },
  })
}
