/**
 * TF-PAIR-ROUTE: the settings page no longer has M3's owner-only route POST /api/dsh-connector/phone/pair (token-first
 * item 1, R1.6; ARCH §8 "Pair phone"). Decision Table over how the routes are made (routes() / registerSettingsPage)
 * × a pairPhone option handed in or not: in every rule no route serves the pair path, and SETTINGS_PAGE.route names
 * no phonePair. Level: the route list over the real token registry (../tokens/world.mjs).
 *
 * TF-QR-ROUTE: POST /api/dsh-connector/phone/qr (token-first item 3, the lead's R6, 2026-12-11), registered only when a
 * phoneQr port is handed in. Decision Table on phoneQr's answer (ready, waiting → 200 with it; {ok: false, code} →
 * 409; a rejection → 500 operation-failed); Equivalence Partitioning and Boundary Value Analysis on the body (exactly
 * {entryKey, value}, both strings, at most 4096 bytes; every other shape → 400 bad-body and phoneQr is not asked);
 * every answer no-store; no log line names the value, the hostname or the entry's label.
 */
import assert from 'node:assert/strict'
import { caseTest } from 'dsh-connector-test-helpers/cases'
import { worldFor } from '../tokens/world.mjs'
import { PAIR_ROUTE, PATHS, PHONE_QR, TUNNEL_FIXTURE } from '../phone/constants.mjs'
import { recordingLogger, tokenValue } from '../phone/fakes.mjs'
import { FIXTURE, HTTP, ROUTE, SUBJECT } from './constants.mjs'
import { pageModule, send } from './subject.mjs'

const ID = 'TF-PAIR-ROUTE-DT-01'
/** A pairPhone port as M3 wired it (it must be ignored), recording any call. */
const pairPort = (calls) => async (...args) => { calls.push(args); return { ok: true } }

export function registerPhoneRouteCases(sdk) {
  caseTest(sdk, ID, 'constant', `SETTINGS_PAGE.route has no ${PAIR_ROUTE.key} and no value ${PAIR_ROUTE.path}`, async () => {
    const route = (await pageModule(sdk))[SUBJECT.constants].route
    assert.equal(Object.hasOwn(route, PAIR_ROUTE.key), false)
    assert.deepEqual(Object.values(route).filter((p) => p === PAIR_ROUTE.path), [])
  })
  for (const [part, withPort] of [['routes(), no pairPhone', false], ['routes(), a pairPhone handed in', true]]) {
    caseTest(sdk, ID, part, `no route serves ${PAIR_ROUTE.path}${withPort ? '; the port is never called' : ''}`, async (t) => {
      const world = await worldFor(t, sdk)
      const calls = []
      const routes = (await pageModule(sdk))[SUBJECT.routes]({ tokens: world.registry, logger: world.logger, ...(withPort ? { pairPhone: pairPort(calls) } : {}) })
      assert.deepEqual(routes.filter((r) => r.path === PAIR_ROUTE.path).map((r) => r.path), [])
      assert.deepEqual(calls, [])
    })
  }
  for (const [part, withPort] of [['registerSettingsPage, no pairPhone', false], ['registerSettingsPage, a pairPhone handed in', true]]) {
    caseTest(sdk, ID, part, `connection.fetch.register is never asked for ${PAIR_ROUTE.path}`, async (t) => {
      const world = await worldFor(t, sdk)
      const registered = []
      const ctx = { connection: { fetch: { register: (options) => { registered.push(options.path); return () => {} } } }, effect: (fn) => fn() }
      await (await pageModule(sdk))[SUBJECT.register](ctx, { tokens: world.registry, logger: world.logger, ...(withPort ? { pairPhone: pairPort([]) } : {}) })
      assert.ok(registered.length > 0, 'harness: nothing was registered')
      assert.deepEqual(registered.filter((p) => p === PAIR_ROUTE.path), [])
    })
  }

  // ---------------------------------------------------------------- the phone QR route (item 3, R6)
  registerPhoneQrRows(sdk)
}

const QR_ID = Object.freeze({ registered: 'TF-QR-ROUTE-EP-01', answer: 'TF-QR-ROUTE-DT-01', body: 'TF-QR-ROUTE-EP-02', size: 'TF-QR-ROUTE-BVA-01', log: 'TF-QR-ROUTE-EP-03' })
/** Planted text no log line may hold (fixture). */
const SECRET = Object.freeze({ label: 'fbtest-secret-label-q7', hostname: 'fbtest-secret-host-q7.trycloudflare.com' })
const ANSWERS = Object.freeze({
  ready: Object.freeze({ ok: true, ready: true, svg: TUNNEL_FIXTURE.svg, mcpUrl: 'https://' + SECRET.hostname + PATHS.mcp, hostname: SECRET.hostname, dshName: TUNNEL_FIXTURE.dshName }),
  waiting: Object.freeze({ ok: true, ready: false, tunnel: Object.freeze({ state: 'starting', reason: 'cloudflared-missing' }) }),
  refused: Object.freeze({ ok: false, code: PHONE_QR.notExposable }),
})
const BAD_REQUEST = 400

/**
 * The routes over a real token registry with a recording phoneQr answering `answer` (or rejecting when `answer` is
 * an Error) and a recording logger. `entry` is a token entry made with the planted label.
 */
async function qrWorld(t, sdk, answer = ANSWERS.ready) {
  const world = await worldFor(t, sdk)
  const logger = recordingLogger()
  const calls = []
  const phoneQr = async (...args) => { calls.push(args); if (answer instanceof Error) throw answer; return answer }
  const routes = (await pageModule(sdk))[SUBJECT.routes]({ tokens: world.registry, logger, phoneQr })
  const entry = await world.registry.create(SECRET.label)
  const post = (body) => send(routes, FIXTURE.baseURI.replace(/\/$/, '') + PHONE_QR.path, { method: ROUTE.post, headers: { [HTTP.contentType]: 'application/json' }, body })
  return { world, logger, calls, routes, entry, post }
}
const assertNoStore = (res) => assert.match(res.headers.get(HTTP.cacheControl) ?? '', HTTP.noStore)
/** A JSON body {entryKey, value} padded (inside value) to exactly `bytes` bytes. */
function sizedBody(entryKey, bytes) {
  const bare = JSON.stringify({ entryKey, value: '' })
  return JSON.stringify({ entryKey, value: 'v'.repeat(bytes - Buffer.byteLength(bare)) })
}

function registerPhoneQrRows(sdk) {
  caseTest(sdk, QR_ID.registered, 'routes()', `with a phoneQr port exactly one route serves ${PHONE_QR.path}, by POST`, async (t) => {
    const w = await qrWorld(t, sdk)
    assert.deepEqual(w.routes.filter((r) => r.path === PHONE_QR.path).map((r) => r.methods.map((m) => m.toUpperCase())), [[ROUTE.post]])
  })
  caseTest(sdk, QR_ID.registered, 'registerSettingsPage', `registerSettingsPage with a phoneQr port registers ${PHONE_QR.path} with requestBody: buffered`, async (t) => {
    const world = await worldFor(t, sdk)
    const registered = []
    const ctx = { connection: { fetch: { register: (options) => { registered.push(options); return () => {} } } }, effect: (fn) => fn() }
    await (await pageModule(sdk))[SUBJECT.register](ctx, { tokens: world.registry, logger: world.logger, phoneQr: async () => ANSWERS.refused })
    assert.deepEqual(registered.filter((r) => r.path === PHONE_QR.path).map((r) => r.requestBody), [ROUTE.requestBody])
  })
  for (const [part, answer] of [['ready', ANSWERS.ready], ['waiting', ANSWERS.waiting]]) {
    caseTest(sdk, QR_ID.answer, part, `phoneQr answers ${part} → 200 with that answer as JSON, no-store; phoneQr got (entryKey, value)`, async (t) => {
      const w = await qrWorld(t, sdk, answer)
      const value = tokenValue()
      const res = await w.post(JSON.stringify({ entryKey: w.entry.entryKey, value }))
      assert.equal(res.status, ROUTE.ok, res.text)
      assert.deepEqual(res.json, answer)
      assertNoStore(res)
      assert.deepEqual(w.calls, [[w.entry.entryKey, value]])
    })
  }
  caseTest(sdk, QR_ID.answer, 'refused', `phoneQr answers {ok: false, code: ${PHONE_QR.notExposable}} → 409 {ok: false, code}, no-store`, async (t) => {
    const w = await qrWorld(t, sdk, ANSWERS.refused)
    const res = await w.post(JSON.stringify({ entryKey: w.entry.entryKey, value: tokenValue() }))
    assert.equal(res.status, PHONE_QR.conflict, res.text)
    assert.deepEqual(res.json, ANSWERS.refused)
    assertNoStore(res)
  })
  caseTest(sdk, QR_ID.answer, 'rejects', `phoneQr rejects → 500 {ok: false, code: ${ROUTE.operationFailed}}, no-store`, async (t) => {
    const w = await qrWorld(t, sdk, new Error('fbtest: qrcode is not installed'))
    const res = await w.post(JSON.stringify({ entryKey: w.entry.entryKey, value: tokenValue() }))
    assert.equal(res.status, ROUTE.serverError, res.text)
    assert.deepEqual(res.json, { ok: false, code: ROUTE.operationFailed })
    assertNoStore(res)
  })
  const KEY = 'fbtest-entry-key'
  const BAD = Object.freeze([
    ['not JSON', '{entryKey:'],
    ['an array', JSON.stringify([KEY, 'v'])],
    ['a string', JSON.stringify('v')],
    ['null', 'null'],
    ['empty object', '{}'],
    ['no value', JSON.stringify({ entryKey: KEY })],
    ['no entryKey', JSON.stringify({ value: 'v' })],
    ['an extra key', JSON.stringify({ entryKey: KEY, value: 'v', label: 'x' })],
    ['entryKey a number', JSON.stringify({ entryKey: 7, value: 'v' })],
    ['value null', JSON.stringify({ entryKey: KEY, value: null })],
    ['value an object', JSON.stringify({ entryKey: KEY, value: { v: 1 } })],
    ['4097 bytes', sizedBody(KEY, ROUTE.maxBodyBytes + 1)],
  ])
  for (const [part, body] of BAD) {
    caseTest(sdk, QR_ID.body, part, `body ${part} → 400 {ok: false, code: ${ROUTE.badBody}}, no-store; phoneQr not asked`, async (t) => {
      const w = await qrWorld(t, sdk)
      const res = await w.post(body)
      assert.equal(res.status, BAD_REQUEST, res.text)
      assert.deepEqual(res.json, { ok: false, code: ROUTE.badBody })
      assertNoStore(res)
      assert.deepEqual(w.calls, [])
    })
  }
  caseTest(sdk, QR_ID.size, '4096 bytes', 'a well-formed body of exactly 4096 bytes is accepted (200, phoneQr asked once)', async (t) => {
    const w = await qrWorld(t, sdk)
    const body = sizedBody(KEY, ROUTE.maxBodyBytes)
    assert.equal(Buffer.byteLength(body), ROUTE.maxBodyBytes, 'harness: body size')
    const res = await w.post(body)
    assert.equal(res.status, ROUTE.ok, res.text)
    assert.equal(w.calls.length, 1)
  })
  caseTest(sdk, QR_ID.log, 'no secrets', 'for a ready, a waiting and a refused answer, no log line holds the value, the hostname or the entry\'s label', async (t) => {
    const values = []
    const lines = []
    for (const answer of [ANSWERS.ready, ANSWERS.waiting, ANSWERS.refused]) {
      const w = await qrWorld(t, sdk, answer)
      const value = tokenValue()
      values.push(value)
      await w.post(JSON.stringify({ entryKey: w.entry.entryKey, value }))
      lines.push(...w.logger.lines.map((l) => l.text))
    }
    const planted = [...values, SECRET.hostname, SECRET.label]
    assert.deepEqual(lines.filter((l) => planted.some((p) => l.includes(p))), [])
  })
}
