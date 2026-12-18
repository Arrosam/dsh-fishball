/**
 * U13 "Open the task session from its report" — taskboard lookup (the owner-side binding resolution).
 * Written from the split task U13 requirements and the published taskboard contract alone:
 * GET /api/fishball-taskboard/task-session?taskId=<id> resolves ONE card's CURRENT committed task-session
 * binding from the board document, by task identifier only, and never returns a work session, another
 * task's session, the main session, a title match or report text. Missing/blank task ids are invalid input
 * (400); an unknown or unbound card is TASK_SESSION_UNAVAILABLE (409). No refusal falls back to another card
 * or main.
 *
 * Techniques: EP/BVA of taskId (absent, empty, whitespace, unknown, bound, unbound, closed), decision table
 * (lookup target x binding state), state transitions (bound -> rebound to another session -> unbound ->
 * restored; attached work session does not change the answer).
 */
import assert from 'node:assert/strict'
import test from 'node:test'
import { LANE_DATA, laneWorld, settle } from './task-lane/world.mjs'
import { STATUS, json } from './v4-support.mjs'

const U13 = Object.freeze({
  route: '/api/fishball-taskboard/task-session',
  base: 'http://localhost/api/fishball-taskboard/task-session',
  code: Object.freeze({ invalidInput: 'invalid-input', unavailable: 'TASK_SESSION_UNAVAILABLE' }),
  status: Object.freeze({ ok: 200, badRequest: 400, conflict: 409 }),
  title: 'fbtest u13 same title',
  sessions: Object.freeze({ a: 'session-fbtest-u13-task-a', b: 'session-fbtest-u13-task-b', c: 'session-fbtest-u13-task-c', d: 'session-fbtest-u13-task-d', a2: 'session-fbtest-u13-task-a-rebound' }),
  worker: 'session-fbtest-u13-worker-a',
  main: LANE_DATA.main,
})

/** Run the registered owner-only GET route with a raw query string and read status + JSON body. */
async function lookup(w, query) {
  const fetchRoute = w.mount.routes.get('GET ' + U13.route)
  assert.ok(fetchRoute, 'the task-session route is registered on the board row')
  const response = await fetchRoute(new Request(U13.base + query))
  const body = await response.json()
  await settle()
  return { status: response.status, body }
}
const byTask = (taskId) => '?taskId=' + encodeURIComponent(taskId)
function assertAnswer(result, taskId, sessionId, label) {
  assert.equal(result.status, U13.status.ok, label + ': status ' + result.status + ' ' + json(result.body))
  assert.deepEqual(result.body, { ok: true, taskId, sessionId }, label + ': {ok, taskId, sessionId}')
  assert.notEqual(sessionId, U13.main, label + ': never the main session id')
  assert.notEqual(sessionId, U13.worker, label + ': never an attached work session id')
}
function assertUnavailable(result, label) {
  assert.equal(result.body?.ok, false, label + ': refused ' + json(result.body))
  assert.equal(result.status, U13.status.conflict, label + ': 409 ' + json(result.body))
  assert.equal(result.body.code, U13.code.unavailable, label + ': code ' + json(result.body))
  assert.ok(!Object.hasOwn(result.body, 'sessionId'), label + ': no session id in a refusal ' + json(result.body))
}

test('U13-1 lookup: same-title A and B resolve their own CURRENT task session by task id; an attached work session or main is never returned', async (t) => {
  const w = await laneWorld(t)
  const a = await w.add('same title A', { title: U13.title })
  const b = await w.add('same title B', { title: U13.title })
  // Same title, distinct task sessions (the board's own handoff bound them; the stored binding is host-private,
  // so read it from the stored document, never from the public task view).
  const sessionOf = (taskId) => w.domain.stored().tasks.find((task) => task.id === taskId)?.taskSessionId
  const cardA = await w.card(a)
  const cardB = await w.card(b)
  const sessionA = sessionOf(a)
  const sessionB = sessionOf(b)
  assert.equal(cardA.title, cardB.title, 'precondition: the two tasks share one title')
  assert.ok(typeof sessionA === 'string' && sessionA.trim() !== '' && typeof sessionB === 'string' && sessionB.trim() !== '', 'precondition: both cards have task sessions: ' + json([sessionA, sessionB]))
  assert.notEqual(sessionA, sessionB, 'precondition: distinct task sessions')
  // An attached work session is an executor; it must not be mistaken for the task session.
  await w.attach(a, U13.worker, 'idle')
  const answerA = await lookup(w, byTask(a))
  const answerB = await lookup(w, byTask(b))
  assertAnswer(answerA, a, sessionA, 'A')
  assertAnswer(answerB, b, sessionB, 'B')
  assert.notEqual(answerA.body.sessionId, answerB.body.sessionId, 'A and B never resolve to the same session')
  assert.notEqual(answerA.body.sessionId, answerB.body.sessionId, 'same-title lookup never crosses cards')
})

test('U13-1 lookup: missing, empty and whitespace task ids are 400 invalid-input; unknown, unbound and closed-unbound cards are 409 TASK_SESSION_UNAVAILABLE with no fallback', async (t) => {
  const w = await laneWorld(t)
  const sessionOf = (taskId) => w.domain.stored().tasks.find((task) => task.id === taskId)?.taskSessionId
  const bound = await w.add('bound', { title: U13.title })
  const boundSession = sessionOf(bound)
  assert.ok(typeof boundSession === 'string' && boundSession.trim() !== '', 'precondition: bound card has its task session')
  const unbound = await w.add('unbound', { title: U13.title }, { ownSession: false })
  assert.equal(sessionOf(unbound) ?? null, null, 'precondition: unbound card has no task session')
  const closedUnbound = await w.add('closed unbound', { title: U13.title }, { ownSession: false })
  await w.ok('taskboard_update', { id: closedUnbound, status: STATUS.dropped })
  assert.equal((await w.card(closedUnbound))?.status, STATUS.dropped, 'precondition: closed unbound card')
  assert.equal(sessionOf(closedUnbound) ?? null, null, 'precondition: closed unbound card has no task session')

  // BVA/EP of the taskId query value.
  for (const [label, query] of [
    ['missing', ''], ['empty', '?taskId='], ['space', '?taskId=%20'], ['spaces', '?taskId=%20%20%09'],
  ]) {
    const result = await lookup(w, query)
    assert.equal(result.body?.ok, false, label + ': refused ' + json(result.body))
    assert.equal(result.status, U13.status.badRequest, label + ': 400 ' + json(result.body))
    assert.equal(result.body.code, U13.code.invalidInput, label + ': code ' + json(result.body))
    assert.equal(result.body.field, 'taskId', label + ': field names the missing input ' + json(result.body))
    assert.ok(!Object.hasOwn(result.body, 'sessionId'), label + ': no session id')
  }
  // Unknown card, unbound open card, unbound closed card: one refusal shape, never A's/B's session or main.
  for (const [label, taskId] of [
    ['unknown task', 't_00000000-0000-4000-8000-ffffffffffff'],
    ['unbound open card', unbound],
    ['unbound closed card', closedUnbound],
  ]) {
    const result = await lookup(w, byTask(taskId))
    assertUnavailable(result, label)
    assert.ok(!json(result.body).includes(boundSession) && !json(result.body).includes(U13.main), label + ': no other task or main fallback')
  }
  // The bound card still resolves to its own session and is unaffected by neighbours.
  assertAnswer(await lookup(w, byTask(bound)), bound, boundSession, 'bound card after refusals')
})

test('U13-1 lookup ST: the answer follows the current committed binding when A changes to another session, becomes unbound, and is restored; a closed bound card still resolves to its session', async (t) => {
  const w = await laneWorld(t)
  const a = await w.add('state A', { title: U13.title })
  const b = await w.add('state B', { title: U13.title })
  const sessionOf = (taskId) => w.domain.stored().tasks.find((task) => task.id === taskId)?.taskSessionId
  const closed = await w.add('closed bound', { title: U13.title })
  const sessionA = sessionOf(a)
  const sessionB = sessionOf(b)
  const sessionC = sessionOf(closed)
  assert.ok([sessionA, sessionB, sessionC].every((id) => typeof id === 'string' && id.trim() !== ''), 'precondition: each card bound')
  assert.equal(new Set([sessionA, sessionB, sessionC]).size, 3, 'precondition: distinct task sessions')
  await w.ok('taskboard_update', { id: closed, status: STATUS.dropped })
  assert.equal((await w.card(closed))?.status, STATUS.dropped, 'precondition: closed card keeps its binding')

  const setBinding = (taskId, taskSessionId) => {
    const doc = w.domain.stored()
    doc.tasks = doc.tasks.map((task) => (task.id === taskId ? { ...task, taskSessionId } : task))
  }
  // Bound -> answer is A's binding, not B's or main.
  assertAnswer(await lookup(w, byTask(a)), a, sessionA, 'A initially bound')
  // Rebound to another session -> lookup returns the current new binding, never the stale old one.
  setBinding(a, U13.sessions.a2)
  assertAnswer(await lookup(w, byTask(a)), a, U13.sessions.a2, 'A rebound to another session')
  assert.ok(!json((await lookup(w, byTask(a))).body).includes(sessionA), 'the old binding is not returned after rebinding')
  // Unbound (null / blank / whitespace) -> refusal, no fallback to the old binding, B, or main.
  for (const [label, value] of [['null', null], ['empty', ''], ['blank', '   ']]) {
    setBinding(a, value)
    const result = await lookup(w, byTask(a))
    assertUnavailable(result, 'A unbound (' + label + ')')
    assert.ok(!json(result.body).includes(U13.sessions.a2) && !json(result.body).includes(sessionB), label + ': never an old or other task session')
  }
  // Restored valid binding -> A resolves correctly again; B is still B.
  setBinding(a, sessionA)
  assertAnswer(await lookup(w, byTask(a)), a, sessionA, 'A restored')
  assertAnswer(await lookup(w, byTask(b)), b, sessionB, "B unaffected by A's changes")
  // A closed card with its committed binding still resolves to that task session; no replacement or fallback.
  assertAnswer(await lookup(w, byTask(closed)), closed, sessionC, 'closed card with binding')
})
