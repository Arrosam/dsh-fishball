/**
 * The update routes (src/host/child-plugin-routes.js registerChildPluginRoutes, unread) over DSH's
 * Fetch registry, delegating to a recording service stand-in.
 *
 * | Case | Technique | Input | Expected |
 * |---|---|---|---|
 * | CPU-RT-SHAPE | EP | GET updates, POST check {}, POST update {names} | 200 JSON no-store, the service's answer verbatim |
 * | CPU-RT-REFUSE | EP | service refusal | HTTP 200 {ok:false, code} |
 * | CPU-RT-BODY | BVA / EP on the body | malformed JSON, non-object, extra keys, names absent / empty / duplicate / blank / non-string; check with keys | 400 invalid-request, no delegation |
 * | CPU-RT-NAMES | BVA | one name; several unique | delegated in order |
 * | CPU-RT-FENCE | EP | cross-site, foreign Origin | 403 before delegation |
 */
import assert from 'node:assert/strict'
import { caseTest } from '@dsh-instance/test-helpers/cases'
import { callRoute, fetchRegistry } from '@dsh-instance/test-helpers/routes'
import { CODE, HTTP, ROUTES, SDKS } from './constants.mjs'
import { load, MODULES } from './world.mjs'

const ORIGIN = 'http://127.0.0.1:49321'
const ANSWER = Object.freeze({ ok: true, available: true, checking: false, checkedAt: null, applies: 'next-start', rows: {}, job: null, staged: [], recovery: null })
const fence = ({ headers }) => {
  const origin = headers.get('origin')
  const site = headers.get('sec-fetch-site')
  if ((site !== null && site !== 'same-origin') || (origin !== null && new URL(origin).host !== headers.get('host'))) return { rejection: 403 }
  return { peer: {} }
}

async function routeWorld(sdk, answer = ANSWER) {
  const { registerChildPluginRoutes } = await load(sdk, MODULES.routes)
  const { routes, fetch } = fetchRegistry()
  const ctx = {
    connection: { fetch, admit: fence },
    effect(fn) { return fn() }, on: () => () => {}, get: () => undefined,
    logger: () => ({ debug() {}, info() {}, warn() {}, error() {} }),
  }
  const calls = []
  const record = (op) => (...args) => { calls.push([op, ...args]); return structuredClone(answer) }
  registerChildPluginRoutes(ctx, { updates: record('updates'), check: record('check'), update: record('update') })
  return { calls, routes, call: (method, path, body, headers) => callRoute(routes, method, path, { origin: ORIGIN, body, headers }) }
}

const INVALID_UPDATE = Object.freeze([
  '{bad-json', '[]', '"x"', 'null', {}, { names: [] }, { names: 'fbtest-a' }, { names: ['fbtest-a', 'fbtest-a'] },
  { names: [''] }, { names: ['   '] }, { names: [' fbtest-a'] }, { names: ['fbtest-a '] }, { names: [1] }, { names: [null] }, { names: ['fbtest-a'], extra: true }, { name: 'fbtest-a' },
])

for (const sdk of SDKS.updates) {
  caseTest(sdk, 'CPU-RT-SHAPE', 'three routes', 'GET updates, POST check {} and POST update {names} answer the service verbatim as no-store JSON', async () => {
    const w = await routeWorld(sdk)
    for (const [method, path, body] of [['GET', ROUTES.updates], ['POST', ROUTES.check, {}], ['POST', ROUTES.update, { names: ['fbtest-a'] }]]) {
      const res = await w.call(method, path, body)
      assert.equal(res.status, HTTP.ok, method + ' ' + path + ' ' + res.text)
      assert.deepEqual(res.json, ANSWER)
      assert.match(res.headers.get('content-type') ?? '', HTTP.json)
      assert.match(res.headers.get('cache-control') ?? '', new RegExp(HTTP.noStore))
    }
    assert.deepEqual(w.calls.map(([op]) => op), ['updates', 'check', 'update'])
    assert.deepEqual(w.calls[2][1], { names: ['fbtest-a'] })
  })

  caseTest(sdk, 'CPU-RT-REFUSE', 'service refusal', 'a refusal of the service is HTTP 200 {ok:false, code}', async () => {
    for (const code of [CODE.busy, CODE.stale, CODE.notReady, CODE.unavailable, CODE.recovery]) {
      const w = await routeWorld(sdk, { ok: false, code })
      for (const [path, body] of [[ROUTES.check, {}], [ROUTES.update, { names: ['fbtest-a'] }]]) {
        const res = await w.call('POST', path, body)
        assert.equal(res.status, HTTP.ok)
        assert.deepEqual(res.json, { ok: false, code })
      }
    }
  })

  caseTest(sdk, 'CPU-RT-BODY', 'update body', 'malformed or out-of-contract update bodies are 400 invalid-request and never delegate', async () => {
    const w = await routeWorld(sdk)
    for (const body of INVALID_UPDATE) {
      const res = await w.call('POST', ROUTES.update, body)
      assert.equal(res.status, HTTP.badRequest, JSON.stringify(body))
      assert.deepEqual(res.json, { ok: false, code: CODE.invalid }, JSON.stringify(body))
    }
    for (const body of ['{bad-json', '[]', { names: ['fbtest-a'] }]) {
      const res = await w.call('POST', ROUTES.check, body)
      assert.equal(res.status, HTTP.badRequest, 'check ' + JSON.stringify(body))
      assert.deepEqual(res.json, { ok: false, code: CODE.invalid })
    }
    assert.deepEqual(w.calls, [])
  })

  caseTest(sdk, 'CPU-RT-NAMES', 'boundaries', 'one name and several unique names are delegated unchanged, in order', async () => {
    const w = await routeWorld(sdk)
    for (const names of [['fbtest-a'], ['fbtest-c', '@fbtest/b', 'fbtest-a']]) {
      assert.equal((await w.call('POST', ROUTES.update, { names })).status, HTTP.ok)
    }
    assert.deepEqual(w.calls.map(([, arg]) => arg), [{ names: ['fbtest-a'] }, { names: ['fbtest-c', '@fbtest/b', 'fbtest-a'] }])
  })

  caseTest(sdk, 'CPU-RT-FENCE', 'cross-origin', 'cross-site or foreign-origin requests are 403 before delegation', async () => {
    const w = await routeWorld(sdk)
    for (const [method, path, body] of [['GET', ROUTES.updates], ['POST', ROUTES.check, {}], ['POST', ROUTES.update, { names: ['fbtest-a'] }]]) {
      for (const headers of [{ 'sec-fetch-site': 'cross-site', origin: ORIGIN }, { origin: HTTP.crossOrigin }]) {
        const res = await w.call(method, path, body, headers)
        assert.equal(res.status, HTTP.forbidden, method + ' ' + path + ' ' + JSON.stringify(headers))
      }
    }
    assert.deepEqual(w.calls, [])
  })
}
