/**
 * private_key_jwt: createJwksFetcher unit tests.
 *
 * Injected resolver/transport and fake clock/timers: no network is used. Covers https-only URL rules,
 * SSRF address blocking, no redirects, JSON content type, 64 KiB/32-key bounds, timeout, non-caching of
 * failures, Cache-Control max-age caching (capped) and refresh:true bypass.
 */
import assert from 'node:assert/strict'
import { generateKeyPairSync } from 'node:crypto'
import { fileURLToPath } from 'node:url'
import { caseTest, forEachVersion } from 'dsh-connector-test-helpers/cases'
import { importBound } from 'dsh-connector-test-helpers/sdk'
import { fakeClock, fakeTimers } from './fakes.mjs'
import { served, stalled, stubTransport } from './subject.mjs'

const JWKS_FILE = fileURLToPath(new URL('../../src/mcp/oauth-web/jwks.js', import.meta.url))
const CONSTANTS_FILE = fileURLToPath(new URL('../../src/mcp/oauth-web/constants.js', import.meta.url))
const INDEX_FILE = fileURLToPath(new URL('../../src/mcp/oauth-web/index.js', import.meta.url))
const ID = 'PKJWT-JWKS'
const URL_ = 'https://keys.example/jwks.json'
const PUBLIC_ADDRESS = '93.184.216.34'
const NOW = Date.UTC(2030, 0, 1)

const { publicKey } = generateKeyPairSync('rsa', { modulusLength: 2048 })
const PUBLIC_JWK = publicKey.export({ format: 'jwk' })
const JWKS_DOC = { keys: [PUBLIC_JWK] }
const JWKS_TEXT = JSON.stringify(JWKS_DOC)

const fakeResolver = (answers = {}) => {
  const calls = []
  const resolve = async (hostname) => { calls.push(hostname); return answers[hostname] ?? [PUBLIC_ADDRESS] }
  resolve.calls = calls
  return resolve
}

export function registerPrivateKeyJwtJwksCases(version) {
  let loaded
  const load = async () => {
    loaded ??= (async () => {
      const jwks = await importBound(version, JWKS_FILE)
      const constants = await importBound(version, CONSTANTS_FILE)
      const index = await importBound(version, INDEX_FILE)
      return { ...jwks, ...constants, index }
    })()
    return loaded
  }
  const makeFetcher = (mod, { resolve = fakeResolver(), transport, now = () => NOW, timers } = {}) => {
    const fetcher = mod.createJwksFetcher({ resolve, transport, now, timers })
    assert.equal(typeof fetcher?.fetch, 'function')
    return fetcher
  }
  const row = (part, title, fn) => caseTest(version, ID, part, title, async () => {
    const mod = await load()
    assert.equal(typeof mod.createJwksFetcher, 'function')
    await fn(mod)
  })

  caseTest(version, ID, 'exports', 'jwks.js and the oauth-web index export createJwksFetcher; JWKS_REFUSAL is frozen with the contract reasons; limits are 64 KiB / 32 keys', async () => {
    const mod = await load()
    assert.equal(typeof mod.createJwksFetcher, 'function')
    assert.equal(typeof mod.index.createJwksFetcher, 'function')
    assert.equal(typeof mod.index.createClientAssertionVerifier, 'function')
    assert.equal(Object.isFrozen(mod.JWKS_REFUSAL), true)
    assert.equal(mod.JWKS_REFUSAL.urlInvalid, 'jwks-url-invalid')
    assert.equal(mod.JWKS_REFUSAL.documentInvalid, 'jwks-invalid')
    assert.equal(mod.JWKS_LIMITS.maxBytes, 64 * 1024)
    assert.equal(mod.JWKS_LIMITS.maxKeys, 32)
  })

  // ---- successful fetch, resolver and transport seams ----
  row('fetch', 'a public https JWKS URL is fetched through the injected resolver/transport and returns the document', async (mod) => {
    const resolve = fakeResolver()
    const transport = stubTransport(() => served(JWKS_TEXT))
    const fetcher = makeFetcher(mod, { resolve, transport })
    const result = await fetcher.fetch(URL_)
    assert.equal(result.ok, true, JSON.stringify(result))
    assert.deepEqual(result.doc, JWKS_DOC)
    assert.deepEqual(resolve.calls, ['keys.example'])
    assert.equal(transport.calls.length, 1)
    assert.ok(transport.calls[0].url.includes(URL_))
    assert.deepEqual(transport.calls[0].addresses, [PUBLIC_ADDRESS])
    assert.ok(transport.calls[0].signal !== undefined)
  })

  // ---- https-only and URL validity ----
  const invalidUrls = [
    ['http scheme', 'http://keys.example/jwks.json'],
    ['ftp scheme', 'ftp://keys.example/jwks.json'],
    ['relative path', '/jwks.json'],
    ['path without scheme', 'keys.example/jwks.json'],
    ['not a url', 'not a url'],
    ['empty', ''],
    ['userinfo', 'https://user@keys.example/jwks.json'],
    ['userinfo with password', 'https://user:pass@keys.example/jwks.json'],
    ['fragment', 'https://keys.example/jwks.json#frag'],
    ['no host', 'https://'],
  ]
  for (const [label, url] of invalidUrls) {
    row('url (' + label + ')', label + ' URL ' + JSON.stringify(url) + ' is refused jwks-url-invalid before resolving or connecting', async (mod) => {
      const resolve = fakeResolver()
      const transport = stubTransport(() => served(JWKS_TEXT))
      const fetcher = makeFetcher(mod, { resolve, transport })
      const result = await fetcher.fetch(url)
      assert.equal(result.ok, false, JSON.stringify(result))
      assert.equal(result.reason, mod.JWKS_REFUSAL.urlInvalid)
      assert.equal(resolve.calls.length, 0)
      assert.equal(transport.calls.length, 0)
    })
  }

  // ---- SSRF address blocking ----
  const blockedAddresses = [
    ['IPv4 loopback', '127.0.0.1'], ['IPv6 loopback', '::1'], ['unspecified v4', '0.0.0.0'],
    ['RFC1918 10/8', '10.0.0.1'], ['RFC1918 172.16/12', '172.16.0.1'], ['RFC1918 192.168/16', '192.168.1.1'],
    ['link-local', '169.254.169.254'], ['IPv6 link-local', 'fe80::1'], ['IPv6 unique-local', 'fc00::1'], ['IPv6 ULA fd00', 'fd12:3456::1'],
    ['IPv4-mapped loopback', '::ffff:127.0.0.1'], ['NAT64 private', '64:ff9b::a00:1'], ['6to4 private', '2002:c0a8:101::1'],
    ['IPv4-compatible loopback', '::7f00:1'], ['IPv4-translated private', '::ffff:0:a00:1'],
    ['CGNAT', '100.64.0.1'], ['benchmarking', '198.18.0.1'], ['multicast', '224.0.0.1'],
  ]
  for (const [label, address] of blockedAddresses) {
    row('ssrf (' + label + ')', 'a JWKS host resolving to ' + label + ' (' + address + ') is refused jwks-private-address, never connected', async (mod) => {
      const transport = stubTransport(() => served(JWKS_TEXT))
      const fetcher = makeFetcher(mod, { resolve: fakeResolver({ 'keys.example': [address] }), transport })
      const result = await fetcher.fetch(URL_)
      assert.equal(result.ok, false, JSON.stringify(result))
      assert.equal(result.reason, mod.JWKS_REFUSAL.privateAddress)
      assert.equal(transport.calls.length, 0)
    })
  }
  row('ssrf (private among public)', 'one private address among public addresses is refused before connecting', async (mod) => {
    const transport = stubTransport(() => served(JWKS_TEXT))
    const fetcher = makeFetcher(mod, { resolve: fakeResolver({ 'keys.example': [PUBLIC_ADDRESS, '10.0.0.1'] }), transport })
    const result = await fetcher.fetch(URL_)
    assert.equal(result.ok, false)
    assert.equal(result.reason, mod.JWKS_REFUSAL.privateAddress)
    assert.equal(transport.calls.length, 0)
  })
  for (const [label, url, host] of [
    ['literal 127.0.0.1', 'https://127.0.0.1/jwks.json', '127.0.0.1'],
    ['localhost resolving to loopback', 'https://localhost/jwks.json', 'localhost'],
    ['IPv6 literal ::1', 'https://[::1]/jwks.json', '::1'],
  ]) {
    row('ssrf (' + label + ')', label + ' is refused before connecting', async (mod) => {
      const transport = stubTransport(() => served(JWKS_TEXT))
      const fetcher = makeFetcher(mod, {
        resolve: fakeResolver(host === 'localhost' ? { localhost: ['127.0.0.1', '::1'] } : {}), transport,
      })
      const result = await fetcher.fetch(url)
      assert.equal(result.ok, false, JSON.stringify(result))
      assert.equal(result.reason, mod.JWKS_REFUSAL.privateAddress)
      assert.equal(transport.calls.length, 0)
    })
  }
  row('ssrf (unresolvable)', 'a hostname with no resolved addresses is refused jwks-unresolvable before connecting', async (mod) => {
    const transport = stubTransport(() => served(JWKS_TEXT))
    const fetcher = makeFetcher(mod, { resolve: fakeResolver({ 'keys.example': [] }), transport })
    const result = await fetcher.fetch(URL_)
    assert.equal(result.ok, false)
    assert.equal(result.reason, mod.JWKS_REFUSAL.unresolvable)
    assert.equal(transport.calls.length, 0)
  })

  // ---- redirects, status, content type, JSON parse ----
  for (const status of [301, 302, 303, 307, 308]) {
    row('redirect (' + status + ')', 'HTTP ' + status + ' redirect is refused jwks-redirect and never followed', async (mod) => {
      const resolve = fakeResolver()
      const transport = stubTransport(() => ({ ...served('', { status, headers: { location: 'https://other.example/jwks.json' } }) }))
      const fetcher = makeFetcher(mod, { resolve, transport })
      const result = await fetcher.fetch(URL_)
      assert.equal(result.ok, false)
      assert.equal(result.reason, mod.JWKS_REFUSAL.redirect)
      assert.equal(transport.calls.length, 1)
      assert.deepEqual(resolve.calls, ['keys.example'])
    })
  }
  for (const status of [400, 404, 500, 503]) {
    row('status (' + status + ')', 'HTTP ' + status + ' is refused jwks-status', async (mod) => {
      const transport = stubTransport(() => served(JWKS_TEXT, { status }))
      const result = await makeFetcher(mod, { transport }).fetch(URL_)
      assert.equal(result.ok, false)
      assert.equal(result.reason, mod.JWKS_REFUSAL.status)
    })
  }
  const badTypes = [
    ['missing content-type', {}],
    ['text/html', { 'content-type': 'text/html' }],
    ['application/octet-stream', { 'content-type': 'application/octet-stream' }],
    ['text/plain', { 'content-type': 'text/plain' }],
  ]
  for (const [label, headers] of badTypes) {
    row('content-type (' + label + ')', 'response with ' + label + ' is refused jwks-not-json', async (mod) => {
      const response = served(JWKS_TEXT)
      response.headers = { ...headers }
      const result = await makeFetcher(mod, { transport: stubTransport(() => response) }).fetch(URL_)
      assert.equal(result.ok, false)
      assert.equal(result.reason, mod.JWKS_REFUSAL.notJson)
    })
  }
  for (const type of ['application/json', 'application/json; charset=utf-8', 'Application/JSON']) {
    row('content-type (' + type + ')', 'content-type ' + type + ' is accepted', async (mod) => {
      const result = await makeFetcher(mod, {
        transport: stubTransport(() => served(JWKS_TEXT, { headers: { 'content-type': type } })),
      }).fetch(URL_)
      assert.equal(result.ok, true, JSON.stringify(result))
    })
  }
  row('json (malformed body)', 'malformed JSON with application/json is refused jwks-not-json', async (mod) => {
    const result = await makeFetcher(mod, { transport: stubTransport(() => served('{not json')) }).fetch(URL_)
    assert.equal(result.ok, false)
    assert.equal(result.reason, mod.JWKS_REFUSAL.notJson)
  })

  // ---- size bound ----
  row('size (maxBytes exactly)', 'a JWKS document of exactly maxBytes (64 KiB) is accepted', async (mod) => {
    const exact = JWKS_TEXT + ' '.repeat(mod.JWKS_LIMITS.maxBytes - JWKS_TEXT.length)
    assert.equal(Buffer.byteLength(exact), mod.JWKS_LIMITS.maxBytes)
    const result = await makeFetcher(mod, { transport: stubTransport(() => served(exact)) }).fetch(URL_)
    assert.equal(result.ok, true, JSON.stringify(result))
    assert.deepEqual(result.doc, JWKS_DOC)
  })
  row('size (maxBytes + 1)', 'a JWKS document of maxBytes + 1 (64 KiB + 1) is refused jwks-too-large', async (mod) => {
    const big = JWKS_TEXT + ' '.repeat(mod.JWKS_LIMITS.maxBytes + 1 - JWKS_TEXT.length)
    assert.equal(Buffer.byteLength(big), mod.JWKS_LIMITS.maxBytes + 1)
    const result = await makeFetcher(mod, { transport: stubTransport(() => served(big)) }).fetch(URL_)
    assert.equal(result.ok, false)
    assert.equal(result.reason, mod.JWKS_REFUSAL.tooLarge)
  })

  // ---- timeout ----
  row('timeout', 'a body slower than the time bound is aborted and refused jwks-timeout', async (mod) => {
    const timers = fakeTimers()
    const transport = stubTransport(() => (signal) => stalled(signal))
    const fetcher = makeFetcher(mod, { transport, timers })
    const pending = fetcher.fetch(URL_)
    const deadline = Date.now() + 1000
    while (transport.calls.length === 0 && Date.now() < deadline) await new Promise((resolve) => setImmediate(resolve))
    await new Promise((resolve) => setImmediate(resolve))
    assert.equal(transport.calls.length, 1, 'transport was not called')
    const delays = [...new Set([...timers.pending.values()].map((p) => p.ms))]
    if (delays.length > 0) for (const ms of delays) timers.fire(ms)
    const result = await pending
    assert.equal(result.ok, false, JSON.stringify(result))
    assert.equal(result.reason, mod.JWKS_REFUSAL.timeout)
  })

  // ---- JWKS document validation and failure non-caching ----
  const invalidDocs = [
    ['null', null], ['array', []], ['string', 'x'], ['missing keys', {}], ['keys null', { keys: null }],
    ['keys object', { keys: {} }], ['keys empty', { keys: [] }], ['key null', { keys: [null] }],
    ['key primitive', { keys: ['not a key'] }],
  ]
  for (const [label, doc] of invalidDocs) {
    row('document (' + label + ')', 'JWKS body ' + label + ' is refused jwks-invalid', async (mod) => {
      const result = await makeFetcher(mod, { transport: stubTransport(() => served(JSON.stringify(doc))) }).fetch(URL_)
      assert.equal(result.ok, false, JSON.stringify(result))
      assert.equal(result.reason, mod.JWKS_REFUSAL.documentInvalid)
    })
  }
  row('document (maxKeys exactly)', 'a JWKS with maxKeys (32) keys is accepted', async (mod) => {
    const doc = { keys: Array.from({ length: mod.JWKS_LIMITS.maxKeys }, (_, i) => ({ ...PUBLIC_JWK, kid: 'k' + i })) }
    const result = await makeFetcher(mod, { transport: stubTransport(() => served(JSON.stringify(doc))) }).fetch(URL_)
    assert.equal(result.ok, true, JSON.stringify(result))
    assert.equal(result.doc.keys.length, mod.JWKS_LIMITS.maxKeys)
  })
  row('document (maxKeys + 1)', 'a JWKS with maxKeys + 1 (33) keys is refused jwks-invalid', async (mod) => {
    const doc = { keys: Array.from({ length: mod.JWKS_LIMITS.maxKeys + 1 }, (_, i) => ({ ...PUBLIC_JWK, kid: 'k' + i })) }
    const result = await makeFetcher(mod, { transport: stubTransport(() => served(JSON.stringify(doc))) }).fetch(URL_)
    assert.equal(result.ok, false, JSON.stringify(result))
    assert.equal(result.reason, mod.JWKS_REFUSAL.documentInvalid)
  })
  row('failures not cached (status)', 'a failed status response is not cached: the next fetch tries again and can succeed', async (mod) => {
    const transport = stubTransport((_url, n) => (n === 1 ? served('', { status: 500 }) : served(JWKS_TEXT)))
    const fetcher = makeFetcher(mod, { transport })
    assert.equal((await fetcher.fetch(URL_)).ok, false)
    const second = await fetcher.fetch(URL_)
    assert.equal(second.ok, true, JSON.stringify(second))
    assert.equal(transport.calls.length, 2)
  })
  row('failures not cached (document)', 'an invalid JWKS document is not cached: the next fetch tries again and can succeed', async (mod) => {
    const transport = stubTransport((_url, n) => (n === 1 ? served('{"keys":[]}') : served(JWKS_TEXT)))
    const fetcher = makeFetcher(mod, { transport })
    assert.equal((await fetcher.fetch(URL_)).ok, false)
    assert.equal((await fetcher.fetch(URL_)).ok, true)
    assert.equal(transport.calls.length, 2)
  })

  // ---- Cache-Control caching ----
  row('cache (max-age hit)', 'a successful response with max-age=60 is served from cache at 30 s without a second fetch', async (mod) => {
    const clock = fakeClock(NOW)
    const transport = stubTransport(() => served(JWKS_TEXT, { headers: { 'cache-control': 'max-age=60' } }))
    const fetcher = makeFetcher(mod, { transport, now: clock.now })
    assert.equal((await fetcher.fetch(URL_)).ok, true)
    clock.set(NOW + 30_000)
    const again = await fetcher.fetch(URL_)
    assert.equal(again.ok, true)
    assert.deepEqual(again.doc, JWKS_DOC)
    assert.equal(transport.calls.length, 1)
  })
  row('cache (max-age expired)', 'a max-age=60 response is fetched again after 61 s', async (mod) => {
    const clock = fakeClock(NOW)
    const transport = stubTransport(() => served(JWKS_TEXT, { headers: { 'cache-control': 'max-age=60' } }))
    const fetcher = makeFetcher(mod, { transport, now: clock.now })
    assert.equal((await fetcher.fetch(URL_)).ok, true)
    clock.set(NOW + 61_000)
    assert.equal((await fetcher.fetch(URL_)).ok, true)
    assert.equal(transport.calls.length, 2)
  })
  for (const [label, cacheControl] of [
    ['max-age=0', 'max-age=0'], ['no cache-control', undefined], ['no-store', 'no-store, max-age=60'],
    ['no-cache', 'no-cache'], ['private', 'private, max-age=60'], ['malformed max-age', 'max-age=abc'],
  ]) {
    row('cache (' + label + ')', 'a response with Cache-Control ' + label + ' is not cached (second fetch transports again)', async (mod) => {
      const transport = stubTransport(() => served(JWKS_TEXT, { headers: cacheControl === undefined ? {} : { 'cache-control': cacheControl } }))
      const fetcher = makeFetcher(mod, { transport })
      assert.equal((await fetcher.fetch(URL_)).ok, true)
      assert.equal((await fetcher.fetch(URL_)).ok, true)
      assert.equal(transport.calls.length, 2)
    })
  }
  row('cache (capped)', 'a huge max-age is capped at JWKS_LIMITS.maxCacheMs: still cached just before the cap, refetched after it', async (mod) => {
    const clock = fakeClock(NOW)
    const transport = stubTransport(() => served(JWKS_TEXT, { headers: { 'cache-control': 'max-age=3153600000' } }))
    const fetcher = makeFetcher(mod, { transport, now: clock.now })
    assert.equal((await fetcher.fetch(URL_)).ok, true)
    clock.set(NOW + mod.JWKS_LIMITS.maxCacheMs - 1000)
    assert.equal((await fetcher.fetch(URL_)).ok, true)
    assert.equal(transport.calls.length, 1, 'not cached before the cap')
    clock.set(NOW + mod.JWKS_LIMITS.maxCacheMs + 1000)
    assert.equal((await fetcher.fetch(URL_)).ok, true)
    assert.equal(transport.calls.length, 2, 'cache outlived the cap')
  })
  row('cache (refresh bypass)', 'refresh:true bypasses a fresh cached entry and returns the newly fetched document', async (mod) => {
    const clock = fakeClock(NOW)
    const transport = stubTransport((_url, n) => served(JSON.stringify({ keys: [{ ...PUBLIC_JWK, kid: 'k' + n }] }), { headers: { 'cache-control': 'max-age=60' } }))
    const fetcher = makeFetcher(mod, { transport, now: clock.now })
    const first = await fetcher.fetch(URL_)
    assert.equal(first.ok, true)
    assert.equal(first.doc.keys[0].kid, 'k1')
    clock.set(NOW + 10_000)
    const refreshed = await fetcher.fetch(URL_, { refresh: true })
    assert.equal(refreshed.ok, true, JSON.stringify(refreshed))
    assert.equal(refreshed.doc.keys[0].kid, 'k2')
    assert.equal(transport.calls.length, 2)
  })
  row('cache (per URL)', 'the cache is keyed by URL: two public JWKS URLs are fetched independently', async (mod) => {
    const url2 = 'https://keys.example/other-jwks.json'
    const transport = stubTransport((url) => served(JSON.stringify({ keys: [{ ...PUBLIC_JWK, kid: String(url).endsWith('other-jwks.json') ? 'other' : 'first' }] }), { headers: { 'cache-control': 'max-age=60' } }))
    const fetcher = makeFetcher(mod, { transport })
    const a = await fetcher.fetch(URL_)
    const b = await fetcher.fetch(url2)
    assert.equal(a.doc.keys[0].kid, 'first')
    assert.equal(b.doc.keys[0].kid, 'other')
    assert.equal(transport.calls.length, 2)
  })
  row('cache (entries capped)', 'the cache holds at most JWKS_LIMITS.cacheEntriesMax entries; adding one more evicts the oldest', async (mod) => {
    const max = mod.JWKS_LIMITS.cacheEntriesMax
    const urlFor = (i) => 'https://keys.example/jwks-' + i + '.json'
    const transport = stubTransport(() => served(JWKS_TEXT, { headers: { 'cache-control': 'max-age=60' } }))
    const fetcher = makeFetcher(mod, { transport })
    for (let i = 0; i < max; i += 1) assert.equal((await fetcher.fetch(urlFor(i))).ok, true)
    assert.equal(transport.calls.length, max)
    await fetcher.fetch(urlFor(0))
    assert.equal(transport.calls.length, max, 'the oldest entry was evicted before the cache was full')
    assert.equal((await fetcher.fetch(urlFor(max))).ok, true)
    assert.equal(transport.calls.length, max + 1)
    await fetcher.fetch(urlFor(0))
    assert.equal(transport.calls.length, max + 2, 'adding an entry past the cap did not evict the oldest')
  })
}

forEachVersion(registerPrivateKeyJwtJwksCases)
