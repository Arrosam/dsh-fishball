/**
 * U13a task-session lookup compatibility: the existing U13 GET /api/fishball-taskboard/task-session?taskId=...
 * response is frozen exact { ok:true, taskId, sessionId } (no additive version/status/closed fields), and it
 * keeps resolving a closed bound card's current committed task Session. Derived from the corrected agreed
 * contract only; no production source is read.
 *
 * Techniques: EP of task status (open vs done/dropped) and state transitions (in_progress -> blocked -> dropped;
 * in_progress -> awaiting_review -> dropped; in_progress -> done) asserting the exact response shape at each
 * step; invalid/unknown/unbound lookups keep their existing refusals.
 */
import assert from 'node:assert/strict'
import test from 'node:test'
import { LANE_DATA, laneWorld, settle } from './task-lane/world.mjs'
import { STATUS, json } from './v4-support.mjs'
import { AUTHORED } from './system/constants.mjs'

const U13 = Object.freeze({
  route: '/api/fishball-taskboard/task-session',
  base: 'http://localhost/api/fishball-taskboard/task-session',
  code: Object.freeze({ invalidInput: 'invalid-input', unavailable: 'TASK_SESSION_UNAVAILABLE' }),
  status: Object.freeze({ ok: 200, badRequest: 400, conflict: 409 }),
  main: LANE_DATA.main,
  keys: Object.freeze(['ok', 'taskId', 'sessionId']),
})

async function lookup(w, query) {
  const fetchRoute = w.mount.routes.get('GET ' + U13.route)
  assert.ok(fetchRoute, 'the task-session route is registered on the board row')
  const response = await fetchRoute(new Request(U13.base + query))
  const body = await response.json()
  await settle()
  return { status: response.status, body }
}
const byTask = (taskId) => '?taskId=' + encodeURIComponent(taskId)

async function assertLookup(w, taskId, sessionId, label) {
  const card = await w.card(taskId)
  assert.ok(card, label + ': precondition: card exists')
  const result = await lookup(w, byTask(taskId))
  assert.equal(result.status, U13.status.ok, label + ': 200 ' + json(result.body))
  assert.deepEqual(result.body, { ok: true, taskId, sessionId }, label + ': exact original lookup shape: ' + json(result.body))
  assert.deepEqual(Object.keys(result.body).sort(), [...U13.keys].sort(), label + ': only ok/taskId/sessionId keys: ' + json(Object.keys(result.body)))
  for (const field of ['version', 'status', 'closed']) assert.ok(!Object.hasOwn(result.body, field), label + ': no additive ' + field + ' field')
  assert.equal(sessionId, w.domain.stored().tasks.find((task) => task.id === taskId)?.taskSessionId, label + ': current committed binding')
  assert.notEqual(sessionId, U13.main, label + ': never main')
  return { result, card }
}

test('U13A-TSL-1 exact lookup shape ST: every open or closed status of the bound task (in_progress, blocked, awaiting_review, done, dropped) resolves the same exact {ok:true, taskId, sessionId} with no version/status/closed fields, and closed bound cards still resolve their own task session', async (t) => {
  const w = await laneWorld(t)
  const sessionOf = (taskId) => w.domain.stored().tasks.find((task) => task.id === taskId)?.taskSessionId
  const a = await w.add('state A')
  const b = await w.add('state B')
  const c = await w.add('state C')
  const [sessionA, sessionB, sessionC] = [sessionOf(a), sessionOf(b), sessionOf(c)]
  assert.ok([sessionA, sessionB, sessionC].every((id) => typeof id === 'string' && id.trim() !== ''), 'precondition: each card bound')
  assert.equal(new Set([sessionA, sessionB, sessionC]).size, 3, 'precondition: distinct task sessions')

  // A: in_progress -> blocked -> dropped (closed).
  await assertLookup(w, a, sessionA, 'A in_progress')
  await w.ok('taskboard_update', { id: a, status: STATUS.blocked, block: AUTHORED.block })
  await assertLookup(w, a, sessionA, 'A blocked')
  await w.ok('taskboard_update', { id: a, status: STATUS.dropped })
  await assertLookup(w, a, sessionA, 'A dropped')
  assert.equal((await w.card(a))?.status, STATUS.dropped, 'precondition: A closed dropped')

  // B: in_progress -> awaiting_review -> dropped (closed).
  await assertLookup(w, b, sessionB, 'B in_progress')
  await w.ok('taskboard_update', { id: b, status: STATUS.awaitingReview, review: AUTHORED.review })
  await assertLookup(w, b, sessionB, 'B awaiting_review')
  await w.ok('taskboard_update', { id: b, status: STATUS.dropped })
  await assertLookup(w, b, sessionB, 'B dropped')
  assert.equal((await w.card(b))?.status, STATUS.dropped, 'precondition: B closed dropped')

  // C: in_progress -> done (closed accepted).
  await assertLookup(w, c, sessionC, 'C in_progress')
  await w.ok('taskboard_update', { id: c, status: STATUS.done })
  await assertLookup(w, c, sessionC, 'C done')
  assert.equal((await w.card(c))?.status, STATUS.done, 'precondition: C closed done')
})

test('U13A-TSL-2 invalid, unknown and unbound lookups stay refusals: blank/missing taskId is 400 invalid-input field taskId; unknown, unbound open and unbound closed cards are 409 TASK_SESSION_UNAVAILABLE without sessionId or fallback', async (t) => {
  const w = await laneWorld(t)
  const sessionOf = (taskId) => w.domain.stored().tasks.find((task) => task.id === taskId)?.taskSessionId
  const bound = await w.add('bound')
  const boundSession = sessionOf(bound)
  assert.ok(typeof boundSession === 'string' && boundSession.trim() !== '', 'precondition: bound card')
  const unboundOpen = await w.add('unbound open', {}, { ownSession: false })
  assert.equal(sessionOf(unboundOpen) ?? null, null, 'precondition: unbound open card')
  const unboundClosed = await w.add('unbound closed', {}, { ownSession: false })
  await w.ok('taskboard_update', { id: unboundClosed, status: STATUS.dropped })
  assert.equal(sessionOf(unboundClosed) ?? null, null, 'precondition: unbound closed card')
  for (const [label, query] of [['missing', ''], ['empty', '?taskId='], ['whitespace', '?taskId=%20%20%09']]) {
    const r = await lookup(w, query)
    assert.equal(r.status, U13.status.badRequest, label + ': 400 ' + json(r.body))
    assert.deepEqual([r.body?.ok, r.body?.code, r.body?.field], [false, U13.code.invalidInput, 'taskId'], label + ': invalid-input field taskId: ' + json(r.body))
    assert.ok(!Object.hasOwn(r.body, 'sessionId'), label + ': no sessionId')
  }
  for (const [label, taskId] of [['unknown task', 't_00000000-0000-4000-8000-ffffffffffff'], ['unbound open', unboundOpen], ['unbound closed', unboundClosed]]) {
    const r = await lookup(w, byTask(taskId))
    assert.equal(r.status, U13.status.conflict, label + ': 409 ' + json(r.body))
    assert.deepEqual([r.body?.ok, r.body?.code], [false, U13.code.unavailable], label + ': TASK_SESSION_UNAVAILABLE: ' + json(r.body))
    assert.ok(!Object.hasOwn(r.body, 'sessionId'), label + ': no sessionId in refusal')
    assert.ok(!json(r.body).includes(boundSession) && !json(r.body).includes(U13.main), label + ': no fallback to another card or main')
  }
  await assertLookup(w, bound, boundSession, 'bound card unaffected by refusals')
})
