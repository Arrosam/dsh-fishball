// System row of the inert partition (C §1): without a compatible fishballInstance the row has no tools in any session,
// makes no model call, and every owner route answers 503 board-unavailable (C §4; V3: project delete and Send back too;
// TBP3: the procedure route), each with a body that would otherwise be valid; see system/USE-CASES.md (TBS-EP-07).
import assert from 'node:assert/strict'
import { caseTest } from 'fishball-test-helpers/cases'
import { APPROVE, CODE, FIXTURE, PROCEDURE, PROJECT, ROUTE, SEND_BACK, TOOLS, WAIT } from './system/constants.mjs'
import { inputs } from './system/cases.mjs'
import { sharedWorld } from './system/world.mjs'

const world = sharedWorld('tb-inert', { core: false })
const TASK_BODY = { taskId: FIXTURE.oldId(1), expectedVersion: 1 }
const ROUTES = Object.freeze([
  ['GET', ROUTE.board], ['POST', ROUTE.settings, {}], ['GET', ROUTE.models], ['POST', ROUTE.drop, TASK_BODY],
  ['POST', ROUTE.reopen, { ...TASK_BODY, instruction: 'fbtest' }], ['POST', APPROVE.route, TASK_BODY],
  ['POST', PROJECT.route, { id: PROJECT.missingId }], ['POST', PROCEDURE.route, { action: PROCEDURE.action.delete, id: 'pr_00000000-0000-4000-8000-0000000000ff' }],
  ['POST', SEND_BACK.route, { taskId: FIXTURE.oldId(1), reviewId: 'r_fbtest', feedback: 'fbtest' }],
].map(([method, route, body]) => [method + ' ' + route, method, route, body]))

caseTest('TBS-EP-07', 'inert', 'without core no session has a board tool, ' + ROUTES.map(([label]) => label).join(', ') + ' each answer 503 board-unavailable, and the row makes no model call', { timeout: WAIT.testMs }, async () => {
  const tb = await world()
  assert.deepEqual(await tb.call('visibleTools', { sessionId: await tb.session(), names: TOOLS }), Object.fromEntries(TOOLS.map((n) => [n, false])))
  await inputs(ROUTES, async (label, method, route, body) => {
    const r = method === 'GET' ? await tb.get(route) : await tb.post(route, body)
    assert.deepEqual([r.status, r.json?.code], [ROUTE.status.unavailable, CODE.unavailable], r.text)
  })
  assert.equal(await tb.call('updaterCallCount'), 0)
})
