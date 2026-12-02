// Acceptance for Task Board v2 §5: raw HTTP as the frame sees it, using a fake
// admission bridge and board service. No browser session or DSH profile is needed.
import assert from 'node:assert/strict'
import { randomBytes, randomUUID } from 'node:crypto'
import { once } from 'node:events'
import { createServer, request as httpRequest } from 'node:http'
import test from 'node:test'
import { createBoardEmbed } from '../src/embed-routes.js'

const HTTP = Object.freeze({ ok: 200, bad: 400, unauthorized: 401, forbidden: 403, missing: 404, method: 405 })
const ROOT = '/api/fishball-board-embed'
const ROUTE = Object.freeze({ page: ROOT + '/page', redeem: ROOT + '/redeem', access: ROOT + '/access' })
const ADDRESS = Object.freeze({
  loopback: '127.0.0.1', parent: 'https://connector.example.test',
  otherParent: 'https://other-connector.example.test', external: 'https://fishball.example.test/team/',
})
const HEADER = Object.freeze({
  frame: 'x-fishball-board', version: '1', cookie: 'dsh_session=synthetic-owner-cookie', json: 'application/json',
})
const METHOD = Object.freeze({ get: 'GET', post: 'POST' })
const READ = 'view'
const ENTROPY = Object.freeze({ offerIdBytes: 16, secretBytes: 32 })
const ACTIONS = Object.freeze(['drop', 'approve', 'sendBack', 'feedback', 'reminder', 'reopen'])
const BOARD = Object.freeze({ tasks: [{ id: 'synthetic-task', title: 'Private task sentinel' }] })
const BODY = Object.freeze({ taskId: BOARD.tasks[0].id, expectedVersion: 1 })
const CLOCK = Object.freeze({ startMs: 1_800_000_000_000, lifetimeMs: 10 * 60_000 })

async function world(t, externalBase) {
  const calls = []
  const offers = new Map()
  const admissionCalls = []
  let generation = 0
  let now = CLOCK.startMs
  let base
  const admission = {
    base: () => base,
    allowParent: (origin) => [ADDRESS.parent, ADDRESS.otherParent].includes(origin),
    async redeem(input) {
      admissionCalls.push(input)
      const grant = offers.get(input.ticket)
      if (!grant || grant.generation !== generation ||
          grant.base !== input.base || grant.parentOrigin !== input.parentOrigin || grant.nonce !== input.nonce) return undefined
      offers.delete(input.ticket)
      return grant
    },
    async valid(grant) { return grant.generation === generation && grant.base === base },
  }
  const service = {
    async view() { calls.push({ method: READ }); return BOARD },
    async settings() { assert.fail('settings must not be reachable from this surface') },
    ...Object.fromEntries(ACTIONS.map((method) => [method, async (body) => {
      calls.push({ method, body })
      return { ok: true }
    }])),
  }
  const server = createServer().listen(0, ADDRESS.loopback)
  await once(server, 'listening')
  t.after(() => new Promise((resolve) => { server.close(resolve); server.closeAllConnections() }))
  const listener = 'http://' + ADDRESS.loopback + ':' + server.address().port
  base = externalBase ?? listener + '/'
  const { routes } = createBoardEmbed({ service: () => service, admission, now: () => now, assets: { script: '', style: '' } })
  server.on('request', async (req, res) => {
    // A prefix deployment strips its mount before forwarding to the DSH listener.
    const pathname = new URL(req.url, 'http://listener.test').pathname
    const route = routes.find((row) => row.kind === 'exact' && row.path === pathname)
    if (!route) { res.writeHead(HTTP.missing).end(); return }
    try { await route.handler(req, res) }
    catch (error) { res.destroy(error) }
  })

  // fetch overrides Host with its connection authority; the raw client lets
  // us simulate the original Host retained by an HTTPS reverse proxy.
  const request = (path, { method = METHOD.get, headers = {}, body } = {}) => new Promise((resolve, reject) => {
    const definedHeaders = Object.fromEntries(Object.entries(headers).filter(([, value]) => value !== undefined))
    const req = httpRequest(listener + path, { method, headers: definedHeaders }, async (res) => {
      try {
        const chunks = []
        for await (const chunk of res) chunks.push(chunk)
        resolve(new Response(Buffer.concat(chunks), { status: res.statusCode, headers: res.headers }))
      } catch (error) { reject(error) }
    })
    req.once('error', reject).end(body)
  })
  const page = (parent = ADDRESS.parent, nonce = randomUUID(), headers) => request(ROUTE.page + '?' + new URLSearchParams({ parent, nonce }), { headers: { host: new URL(base).host, ...headers } })
  const post = (path, payload, { headers, raw = JSON.stringify(payload) } = {}) => request(path, {
    method: METHOD.post, body: raw, headers: {
      host: new URL(base).host, origin: new URL(base).origin, [HEADER.frame]: HEADER.version,
      'content-type': HEADER.json, ...headers,
    },
  })
  const offer = (fields = {}) => {
    const input = { ticket: [ENTROPY.offerIdBytes, ENTROPY.secretBytes].map((size) => randomBytes(size).toString('base64url')).join('.'), nonce: randomUUID(), parentOrigin: ADDRESS.parent, ...fields }
    offers.set(input.ticket, { ...input, base, generation })
    return input
  }
  const redeem = (input = offer(), options) => post(ROUTE.redeem, input, options)
  const access = (token, payload = { method: READ }, headers) => post(ROUTE.access, payload, {
    headers: { ...(token ? { authorization: 'Bearer ' + token } : {}), ...headers },
  })
  return {
    access, admissionCalls, calls, offer, page, redeem, request,
    authority: () => new URL(base).host,
    rotate: () => { generation += 1 },
    setBase: (value) => { base = value },
    advance: (ms) => { now += ms },
  }
}

async function status(response, expected) {
  const result = await response
  assert.equal(result.status, expected, result.status === expected ? undefined : await result.text())
  assert.equal(result.headers.get('set-cookie'), null, 'embed never mints a cookie')
  return result
}

async function admit(w, input) {
  const reply = await status(w.redeem(input), HTTP.ok)
  assert.match(reply.headers.get('cache-control') ?? '', /\bno-store\b/)
  const { token } = await reply.json()
  assert.ok(typeof token === 'string' && token.length > 0)
  return token
}

for (const [label, base] of [['hosted loopback', undefined], ['external HTTPS prefix', ADDRESS.external]]) {
  test(label + ': the same fixed frame boots without credentials and redeems for this board only', async (t) => {
    const w = await world(t, base)
    const input = w.offer()
    const page = await status(w.page(input.parentOrigin, input.nonce), HTTP.ok)
    const frameAncestors = page.headers.get('content-security-policy')?.split(';').map((rule) => rule.trim())
    assert.ok(frameAncestors?.includes('frame-ancestors ' + ADDRESS.parent))
    assert.match(page.headers.get('cache-control') ?? '', /\bno-store\b/)
    assert.equal(page.headers.get('referrer-policy'), 'no-referrer')
    assert.ok(!page.headers.has('access-control-allow-origin'))
    const html = await page.text()
    for (const privateValue of [input.ticket, BOARD.tasks[0].title]) assert.ok(!html.includes(privateValue))
    assert.deepEqual(w.calls, [], 'the boot document is not a board read')

    const token = await admit(w, input)
    assert.notEqual(token, input.ticket)
    // Chromium may label requests in an external iframe cross-site even
    // when the iframe's own request Origin equals the Fishball origin.
    const read = await status(w.access(token, undefined, { 'sec-fetch-site': 'cross-site' }), HTTP.ok)
    assert.ok((await read.text()).includes(BOARD.tasks[0].title))
    assert.match(read.headers.get('cache-control') ?? '', /\bno-store\b/)
    assert.ok(!read.headers.has('access-control-allow-origin'))
    if (base) assert.equal(w.admissionCalls[0].base, base, 'redemption is bound to the whole advertised base, including prefix')
  })
}

test('raw routes reject unproved authority, foreign Origin, unsupported methods and malformed input', async (t) => {
  const w = await world(t)
  const input = w.offer()
  await status(w.page('https://unapproved.example.test'), HTTP.forbidden)
  await status(w.page(undefined, undefined, { host: 'unapproved.example.test' }), HTTP.forbidden)
  await status(w.request(ROUTE.redeem), HTTP.method)
  for (const origin of [undefined, ADDRESS.parent, 'null']) {
    await status(w.redeem(input, { headers: { origin } }), HTTP.forbidden)
  }
  await status(w.redeem(input, { headers: { host: 'unapproved.example.test', 'x-forwarded-host': w.authority() } }), HTTP.forbidden)
  await status(w.redeem(input, { headers: { [HEADER.frame]: undefined } }), HTTP.forbidden)
  await status(w.redeem(input, { raw: '{' }), HTTP.bad)
  await status(w.redeem({ ...input, nonce: '' }), HTTP.bad)
  assert.deepEqual(w.admissionCalls, [], 'the raw handler rejects before invoking the bridge')
  assert.deepEqual(w.calls, [])
  await admit(w, input)
})

test('grant is bound to one frame nonce and one exact parent; concurrent redemption has one winner', async (t) => {
  const w = await world(t)
  const offer = w.offer()
  await status(w.redeem({ ...offer, nonce: randomUUID() }), HTTP.unauthorized)
  await status(w.redeem({ ...offer, parentOrigin: ADDRESS.otherParent }), HTTP.unauthorized)
  const results = await Promise.all([w.redeem(offer), w.redeem(offer)])
  assert.deepEqual(results.map((r) => r.status).sort(), [HTTP.ok, HTTP.unauthorized])
  await status(w.redeem(offer), HTTP.unauthorized)
})

test('scoped bearer allows only board reads and listed actions; owner cookies cannot substitute', async (t) => {
  const w = await world(t)
  const input = w.offer()
  const token = await admit(w, input)
  await status(w.access(null, undefined, { cookie: HEADER.cookie }), HTTP.unauthorized)
  await status(w.access(input.ticket), HTTP.unauthorized)
  await status(w.access(token, undefined, { origin: ADDRESS.parent }), HTTP.forbidden)
  await status(w.access(token, { method: 'settings' }), HTTP.forbidden)
  await status(w.access(token, { method: 'constructor' }), HTTP.forbidden)
  assert.deepEqual(w.calls, [])

  for (const method of ACTIONS) await status(w.access(token, { method, body: BODY }), HTTP.ok)
  assert.deepEqual(w.calls, ACTIONS.map((method) => ({ method, body: BODY })))
})

test('generation replacement and host changes revoke outstanding tickets and bearer access', async (t) => {
  const w = await world(t, ADDRESS.external)
  const token = await admit(w)
  const oldOffer = w.offer()
  w.rotate()
  await status(w.access(token), HTTP.unauthorized)
  await status(w.redeem(oldOffer), HTTP.unauthorized)

  const freshToken = await admit(w)
  const otherOffer = w.offer()
  w.setBase(ADDRESS.external + 'moved/')
  await status(w.access(freshToken, { method: 'drop', body: BODY }), HTTP.unauthorized)
  await status(w.redeem(otherOffer), HTTP.unauthorized)
  assert.deepEqual(w.calls, [], 'revocation is checked before reads and writes')
})

test('an otherwise valid bearer expires at the lease boundary', async (t) => {
  const w = await world(t)
  const token = await admit(w)
  w.advance(CLOCK.lifetimeMs - 1)
  await status(w.access(token), HTTP.ok)
  w.advance(1)
  await status(w.access(token), HTTP.unauthorized)
  assert.deepEqual(w.calls, [{ method: READ }])
})
