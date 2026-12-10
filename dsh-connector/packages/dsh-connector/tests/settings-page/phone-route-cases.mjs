/**
 * M3 owner-only route POST /api/dsh-connector/phone/pair (docs/design/connector-mcp-qr §4.2; task
 * brief D; answers amended by zero-config-pairing.md §6.3): present only when routes() gets a pairPhone port; its
 * answers by pairPhone's outcome (Decision Table: ok → 200, {ok: false, no-endpoint} → 409, {ok: false,
 * operation-failed} → 500, a throw → 500 operation-failed), always JSON no-store. Level: the route list over the real token registry (../tokens/world.mjs), pairPhone
 * faked (it is createPhone().pair(), tested in ../phone).
 */
import assert from 'node:assert/strict'
import { caseTest } from 'dsh-connector-test-helpers/cases'
import { worldFor } from '../tokens/world.mjs'
import { PAIR_ROUTE, PAIRING } from '../phone/constants.mjs'
import { PAIR_ANSWER } from '../phone/zcp-constants.mjs'
import { FIXTURE, HTTP, ROUTE, SUBJECT } from './constants.mjs'
import { pageModule, send } from './subject.mjs'

const ID = 'PHONE-PAIR-ROUTE-DT-01'
const url = (pathname) => new URL(pathname, FIXTURE.baseURI).href
/** A pairing answer as createPhone().pair() gives it (fixture data). */
const OK_ANSWER = Object.freeze({ ok: true, pairingId: 'fbtest-pairing-1', payload: 'fishball://pair?v=2&id=x&eps=lan%40192.0.2.20%3A47321&fp=y&code=z&n=Studio%20DSH', svg: '<svg xmlns="http://www.w3.org/2000/svg"></svg>', expiresAt: 1765400000000, endpoints: [{ type: 'lan', address: '192.0.2.20:47321' }], dshName: 'Studio DSH' })
const routeSet = (routes) => routes.map((r) => [r.path, r.methods.map((m) => m.toUpperCase()).sort()])

/** The routes over a tokens world with `pairPhone` (recording its calls). */
async function withPairPhone(t, sdk, pairPhone) {
  const world = await worldFor(t, sdk)
  const calls = []
  const routes = (await pageModule(sdk))[SUBJECT.routes]({ tokens: world.registry, logger: world.logger, pairPhone: (...args) => { calls.push(args); return pairPhone() } })
  return { routes, calls }
}
const post = (routes) => send(routes, url(PAIR_ROUTE.path), { method: ROUTE.post, headers: { [HTTP.contentType]: 'application/json' }, body: '{}' })
function assertJsonNoStore(answer) {
  assert.match(answer.headers.get(HTTP.contentType) ?? '', HTTP.json)
  assert.match(answer.headers.get(HTTP.cacheControl) ?? '', HTTP.noStore)
}

export function registerPhoneRouteCases(sdk) {
  caseTest(sdk, ID, 'constant', `SETTINGS_PAGE.route.${PAIR_ROUTE.key} is ${PAIR_ROUTE.path}`, async () => {
    assert.equal((await pageModule(sdk))[SUBJECT.constants].route[PAIR_ROUTE.key], PAIR_ROUTE.path)
  })
  caseTest(sdk, ID, 'no port', 'without pairPhone no route serves the pair path', async (t) => {
    const world = await worldFor(t, sdk)
    const routes = (await pageModule(sdk))[SUBJECT.routes]({ tokens: world.registry, logger: world.logger })
    assert.deepEqual(routes.filter((r) => r.path === PAIR_ROUTE.path), [])
  })
  caseTest(sdk, ID, 'port', 'with pairPhone: exactly one more route, POST only', async (t) => {
    const { routes } = await withPairPhone(t, sdk, async () => OK_ANSWER)
    assert.deepEqual(routeSet(routes.filter((r) => r.path === PAIR_ROUTE.path)), [[PAIR_ROUTE.path, [ROUTE.post]]])
  })
  caseTest(sdk, ID, '1 (ok)', 'pairPhone resolves ok → 200 with exactly its answer, JSON, no-store; pairPhone called once', async (t) => {
    const { routes, calls } = await withPairPhone(t, sdk, async () => OK_ANSWER)
    const answer = await post(routes)
    assertJsonNoStore(answer)
    assert.equal(answer.status, PAIR_ROUTE.ok)
    assert.deepEqual(answer.json, { ...OK_ANSWER })
    assert.equal(calls.length, 1)
  })
  for (const [row, code, status] of [['2', PAIR_ANSWER.noEndpoint, PAIR_ROUTE.conflict], ['3', PAIR_ANSWER.operationFailed, PAIR_ROUTE.serverError]]) {
    caseTest(sdk, ID, `${row} (${code})`, `pairPhone resolves {ok: false, code: ${code}} → ${status} {ok: false, code}, JSON, no-store`, async (t) => {
      const { routes } = await withPairPhone(t, sdk, async () => ({ ok: false, code }))
      const answer = await post(routes)
      assertJsonNoStore(answer)
      assert.equal(answer.status, status)
      assert.deepEqual(answer.json, { ok: false, code })
    })
  }
  caseTest(sdk, ID, '4 (throws)', 'pairPhone rejects → 500 {ok: false, code: operation-failed}, JSON, no-store', async (t) => {
    const { routes } = await withPairPhone(t, sdk, async () => { throw new Error('fbtest: pair failed') })
    const answer = await post(routes)
    assertJsonNoStore(answer)
    assert.equal(answer.status, PAIR_ROUTE.serverError)
    assert.deepEqual(answer.json, { ok: false, code: PAIRING.operationFailed })
  })
}