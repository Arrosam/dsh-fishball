/**
 * HT-SIZE-ROUTE (requirement 5): GET /api/fishball/session reads manager.settledSessionId(), so during a history-trim
 * switch it waits for the reopened manager instead of answering {sessionId: null}; POST is unchanged (ensureSession).
 * A manager without settledSessionId is a missing member: 503 MANAGER_UNAVAILABLE (lead, 2026-12-09: no fallback to
 * sessionId). Black box over the route's registration (src/session/route.js registerSessionRoute) with a fake
 * fishballInstance service. Techniques: ST (pending -> settled), DT (manager members -> answer), EP (settled value).
 */
import assert from 'node:assert/strict'
import path from 'node:path'
import { importBound } from 'fishball-test-helpers/bind'
import { caseTest } from 'fishball-test-helpers/cases'
import { CORE } from './b2-fixtures.mjs'
import { HUNG, bounded } from './t9-fixtures.mjs'

const REQ = Object.freeze({
  route: '/api/fishball/session', get: 'GET', post: 'POST', ok: 200, unavailable: 503, code: 'MANAGER_UNAVAILABLE',
  source: 'session-fishball-fbtest-source', successor: 'session-fishball-fbtest-successor',
})
const WAIT = Object.freeze({ pendingMs: 300 })

const routeModule = () => importBound(path.join(CORE, 'src', 'session', 'route.js'))
const mainConstants = () => importBound(path.join(CORE, 'src', 'main', 'constants.js'))

/** The route registered on a fake ctx whose fishballInstance has manager; answers request(method) -> {status, body}. */
async function routeOver(manager) {
  const { MAIN } = await mainConstants()
  const instance = { apiVersion: MAIN.apiVersion, manager }
  let registered
  const ctx = {
    on() {},
    get: (name) => (name === MAIN.service ? instance : undefined),
    connection: { fetch: { register: (route) => { registered = route; return () => {} } } },
  }
  ;(await routeModule()).registerSessionRoute(ctx)
  assert.ok(registered, 'harness: the route did not register')
  return async (method) => {
    const response = await registered.fetch(new Request('http://127.0.0.1' + REQ.route, { method }))
    return { status: response.status, body: await response.json() }
  }
}

export function registerRouteCases() {
  caseTest('HT-SIZE-ROUTE-ST-01', 'switch in flight', 'GET while settledSessionId() is pending (sessionId() reads undefined) does not answer; once it settles on the successor GET answers 200 {sessionId: successor}, never null', async () => {
    const settled = Promise.withResolvers()
    const request = await routeOver({ sessionId: () => undefined, settledSessionId: () => settled.promise, ensureSession: async () => REQ.source })
    const pending = request(REQ.get)
    assert.equal(await bounded(pending, WAIT.pendingMs), HUNG, 'GET answered while the switch was in flight')
    settled.resolve(REQ.successor)
    const answer = await bounded(pending)
    assert.notEqual(answer, HUNG)
    assert.equal(answer.value.status, REQ.ok)
    assert.equal(answer.value.body.sessionId, REQ.successor)
  })
  for (const [row, value, expected] of [['an id', REQ.source, REQ.source], ['undefined (no manager)', undefined, null]]) {
    caseTest('HT-SIZE-ROUTE-EP-01', row, 'GET with no switch in flight (settledSessionId resolves at once to ' + row + ') answers 200 {sessionId: ' + expected + '}', async () => {
      const request = await routeOver({ sessionId: () => value, settledSessionId: async () => value, ensureSession: async () => REQ.source })
      const answer = await bounded(request(REQ.get))
      assert.notEqual(answer, HUNG)
      assert.equal(answer.value.status, REQ.ok)
      assert.strictEqual(answer.value.body.sessionId, expected)
    })
  }
  caseTest('HT-SIZE-ROUTE-DT-01', 'GET reads settledSessionId', 'GET answers what settledSessionId() answers, not sessionId()', async () => {
    const request = await routeOver({ sessionId: () => undefined, settledSessionId: async () => REQ.successor, ensureSession: async () => REQ.source })
    const { status, body } = await request(REQ.get)
    assert.equal(status, REQ.ok)
    assert.equal(body.sessionId, REQ.successor)
  })
  caseTest('HT-SIZE-ROUTE-DT-01', 'no settledSessionId member', 'a manager with sessionId but without settledSessionId: GET answers 503 MANAGER_UNAVAILABLE (a missing member)', async () => {
    const request = await routeOver({ sessionId: () => REQ.source, ensureSession: async () => REQ.source })
    const { status, body } = await request(REQ.get)
    assert.equal(status, REQ.unavailable)
    assert.equal(body.code, REQ.code)
  })
  caseTest('HT-SIZE-ROUTE-DT-01', 'settledSessionId rejects', 'settledSessionId() rejecting: GET answers 503 MANAGER_UNAVAILABLE', async () => {
    const request = await routeOver({ sessionId: () => REQ.source, settledSessionId: async () => { throw new Error('fbtest') }, ensureSession: async () => REQ.source })
    const { status, body } = await request(REQ.get)
    assert.equal(status, REQ.unavailable)
    assert.equal(body.code, REQ.code)
  })
  caseTest('HT-SIZE-ROUTE-DT-01', 'POST unchanged', 'POST answers ensureSession()\'s id even while settledSessionId() is pending', async () => {
    const request = await routeOver({ sessionId: () => undefined, settledSessionId: () => new Promise(() => {}), ensureSession: async () => REQ.source })
    const answer = await bounded(request(REQ.post))
    assert.notEqual(answer, HUNG, 'POST waited for settledSessionId()')
    assert.equal(answer.value.status, REQ.ok)
    assert.equal(answer.value.body.sessionId, REQ.source)
  })
}
