// System row of the inert partition (C §1): without a compatible fishballInstance the row has no
// tools in any session and its routes answer 503 board-unavailable; see system/USE-CASES.md (TBS-EP-07).
import assert from 'node:assert/strict'
import { caseTest } from 'fishball-test-helpers/cases'
import { CODE, FIXTURE, ROUTE, TOOLS, WAIT } from './system/constants.mjs'
import { sharedWorld } from './system/world.mjs'

const world = sharedWorld('tb-inert', { core: false })

caseTest('TBS-EP-07', 'tools', 'without core no session has a board tool', { timeout: WAIT.testMs }, async () => {
  const tb = await world()
  const s = await tb.session()
  assert.deepEqual(await tb.call('visibleTools', { sessionId: s, names: TOOLS }), Object.fromEntries(TOOLS.map((n) => [n, false])))
})
// POST board left this list with the owner's save (the lead's requirements of 2026-11-30, A 2); Drop and Reopen
// joined it (E 1, F: no Fishball core → 503 board-unavailable).
for (const [method, route] of [['GET', ROUTE.board], ['POST', ROUTE.settings], ['GET', ROUTE.models], ['POST', ROUTE.drop], ['POST', ROUTE.reopen]]) {
  caseTest('TBS-EP-07', method + ' ' + route, 'without core ' + method + ' ' + route + ' answers 503 board-unavailable', { timeout: WAIT.testMs }, async () => {
    const tb = await world()
    const r = method === 'GET' ? await tb.get(route) : await tb.post(route, route === ROUTE.drop || route === ROUTE.reopen ? { taskId: FIXTURE.oldId(1), expectedVersion: 1 } : {})
    assert.deepEqual([r.status, r.json?.code], [ROUTE.status.unavailable, CODE.unavailable], r.text)
  })
}
caseTest('TBS-EP-07', 'no model calls', 'without core the row makes no model call', { timeout: WAIT.testMs }, async () => {
  const tb = await world()
  assert.equal(await tb.call('updaterCallCount'), 0)
})
// AP (C §4 errors): the owner's Approve joins Drop and Reopen without core.
import { APPROVE } from './system/constants.mjs'
caseTest('TBS-EP-07', 'POST ' + APPROVE.route, 'without core POST ' + APPROVE.route + ' answers 503 board-unavailable', { timeout: WAIT.testMs }, async () => {
  const tb = await world()
  const r = await tb.post(APPROVE.route, { taskId: FIXTURE.oldId(1), expectedVersion: 1 })
  assert.deepEqual([r.status, r.json?.code], [ROUTE.status.unavailable, CODE.unavailable], r.text)
})
