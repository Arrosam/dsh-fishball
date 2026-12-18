/**
 * U13a additive task-session lookup fields: GET /api/fishball-taskboard/task-session?taskId=... still answers
 * { ok:true, taskId, sessionId } and now also reports that bound task's { version, status, closed }. Derived
 * from the agreed interface contract alone (viewing is read-only; no production source read).
 *
 * Techniques: EP of task status (open vs done/dropped) and transitions (in_progress -> blocked -> dropped;
 * in_progress -> awaiting_review -> dropped; in_progress -> done), with version tracked from the card view;
 * invalid/unknown/unbound lookups remain the existing refusals.
 */
import assert from 'node:assert/strict'
import test from 'node:test'
import { LANE_DATA, laneWorld, settle } from './task-lane/world.mjs'
import { STATUS, json } from './v4-support.mjs'
import { AUTHORED } from './system/constants.mjs'

const U13A = Object.freeze({
  route: '/api/fishball-taskboard/task-session',
  base: 'http://localhost/api/fishball-taskboard/task-session',
  code: Object.freeze({ invalidInput: 'invalid-input', unavailable: 'TASK_SESSION_UNAVAILABLE' }),
  status: Object.freeze({ ok: 200, badRequest: 400, conflict: 409 }),
  main: LANE_DATA.main,
})

async function lookup(w, query) {
  const fetchRoute = w.mount.routes.get('GET ' + U13A.route)
  assert.ok(fetchRoute, 'the task-session route is registered on the board row')
  const response = await fetchRoute(new Request(U13A.base + query))
  const body = await response.json()
  await settle()
  return { status: response.status, body }
}
const byTask = (taskId) => '?taskId=' + encodeURIComponent(taskId)

async function assertLookup(w, taskId, sessionId, label) {
  const card = await w.card(taskId)
  assert.ok(card, label + ': precondition: card exists')
  const result = await lookup(w, byTask(taskId))
  assert.equal(result.status, U13A.status.ok, label + ': 200 ' + json(result.body))
  assert.deepEqual(result.body, {
    ok: true, taskId, sessionId,
    version: card.version, status: card.status, closed: [STATUS.done, STATUS.dropped].includes(card.status),
  }, label + ': additive lookup fields follow the bound card: ' + json(result.body))
  assert.equal(typeof result.body.version, 'number', label + ': version is a number')
  assert.equal(typeof result.body.closed, 'boolean', label + ': closed is a boolean')
  assert.equal(result.body.closed, [STATUS.done, STATUS.dropped].includes(card.status), label + ': closed true only for done/dropped')
  return result.body
}

test('U13A-TSL-1 lookup additions ST: version/status/closed follow every committed status change of the bound task (open statuses closed:false, done and dropped closed:true), with the current binding and no other task or main fallback', async (t) => {
  const w = await laneWorld(t)
  const sessionOf = (taskId) => w.domain.stored().tasks.find((task) => task.id === taskId)?.taskSessionId
  const a = await w.add('state A')
  const b = await w.add('state B')
  const c = await w.add('state C')
  const [sessionA, sessionB, sessionC] = [sessionOf(a), sessionOf(b), sessionOf(c)]
  assert.ok([sessionA, sessionB, sessionC].every((id) => typeof id === 'string' && id.trim() !== ''), 'precondition: each card bound')
  assert.equal(new Set([sessionA, sessionB, sessionC]).size, 3, 'precondition: distinct task sessions')

  // A: in_progress (open) -> blocked (open) -> dropped (closed).
  await assertLookup(w, a, sessionA, 'A in_progress')
  await w.ok('taskboard_update', { id: a, status: STATUS.blocked, block: AUTHORED.block })
  await assertLookup(w, a, sessionA, 'A blocked')
  await w.ok('taskboard_update', { id: a, status: STATUS.dropped })
  await assertLookup(w, a, sessionA, 'A dropped')

  // B: in_progress (open) -> awaiting_review (open) -> dropped (closed).
  await assertLookup(w, b, sessionB, 'B in_progress')
  await w.ok('taskboard_update', { id: b, status: STATUS.awaitingReview, review: AUTHORED.review })
  await assertLookup(w, b, sessionB, 'B awaiting_review')
  await w.ok('taskboard_update', { id: b, status: STATUS.dropped })
  await assertLookup(w, b, sessionB, 'B dropped')

  // C: in_progress (open) -> done (closed accepted).
  await assertLookup(w, c, sessionC, 'C in_progress')
  await w.ok('taskboard_update', { id: c, status: STATUS.done })
  const done = await assertLookup(w, c, sessionC, 'C done')
  assert.deepEqual([done.status, done.closed], [STATUS.done, true], 'done is closed')
  assert.equal(done.sessionId, sessionC, 'closed card still resolves its own task session')
  for (const [id, session] of [[a, sessionA], [b, sessionB], [c, sessionC]]) {
    const answer = await lookup(w, byTask(id))
    assert.equal(answer.body.sessionId, session, 'each card still returns its own binding')
    assert.notEqual(answer.body.sessionId, U13A.main, 'never main')
  }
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
    assert.equal(r.status, U13A.status.badRequest, label + ': 400 ' + json(r.body))
    assert.deepEqual([r.body?.ok, r.body?.code, r.body?.field], [false, U13A.code.invalidInput, 'taskId'], label + ': invalid-input field taskId: ' + json(r.body))
    assert.ok(!Object.hasOwn(r.body, 'sessionId'), label + ': no sessionId')
  }
  for (const [label, taskId] of [['unknown task', 't_00000000-0000-4000-8000-ffffffffffff'], ['unbound open', unboundOpen], ['unbound closed', unboundClosed]]) {
    const r = await lookup(w, byTask(taskId))
    assert.equal(r.status, U13A.status.conflict, label + ': 409 ' + json(r.body))
    assert.deepEqual([r.body?.ok, r.body?.code], [false, U13A.code.unavailable], label + ': TASK_SESSION_UNAVAILABLE: ' + json(r.body))
    assert.ok(!Object.hasOwn(r.body, 'sessionId'), label + ': no sessionId in refusal')
    assert.ok(!json(r.body).includes(boundSession) && !json(r.body).includes(U13A.main), label + ': no fallback to another card or main')
  }
  const ok = await assertLookup(w, bound, boundSession, 'bound card unaffected by refusals')
  assert.equal(ok.closed, false, 'bound open card still readable')
})
