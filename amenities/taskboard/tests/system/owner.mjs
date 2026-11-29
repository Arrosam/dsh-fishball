/**
 * Shared steps and oracle checks of the owner's Drop / Reopen rows (owner.test.mjs; the lead's
 * requirements of 2026-11-30, E and F). Test data and harness steps only; every expected value comes
 * from ./constants.mjs (the requirements), never from the implementation.
 */
import assert from 'node:assert/strict'
import { FAKE_CORE, FIXTURE, OWNER, ROUTE, STATUS, TARGET, TOOL } from './constants.mjs'
import { worker } from './cases.mjs'
import { json } from './world.mjs'

export const drop = (tb, body) => tb.post(ROUTE.drop, body)
export const reopen = (tb, body) => tb.post(ROUTE.reopen, body)
/** The body of a Drop / Reopen of the task's current version (`extra` adds or overrides members). */
export async function bodyOf(tb, id, extra = {}) { return { taskId: id, expectedVersion: (await tb.task(id)).version, ...extra } }

/** A refused route: `status` and {ok: false, code}; `field`, when the answer names one, is the expected one. */
export function refusedRoute(r, status, code, field) {
  assert.deepEqual([r.status, r.json?.ok, r.json?.code], [status, false, code], 'refusal: ' + r.status + ' ' + r.text)
  if (field !== undefined && r.json?.field !== undefined) assert.equal(r.json.field, field, 'field: ' + r.text)
}
/** A refusal changed nothing: the same revision and the same task. */
export async function unchanged(tb, before, id) {
  const after = await tb.read()
  assert.equal(after.revision, before.revision, 'a refusal writes no revision')
  if (id !== undefined) {
    const [a, b] = [before.tasks.find((t) => t.id === id), after.tasks.find((t) => t.id === id)]
    assert.deepEqual([b?.status, b?.version, b?.sessions?.length], [a?.status, a?.version, a?.sessions?.length], 'the task is unchanged')
  }
}

/** A task taken to a closed status without sessions: todo → blocked → done | dropped (C §3.1 rules 5, 6). */
export async function closedTask(tb, label, status, { progress } = {}) {
  const id = await tb.addOne(FIXTURE.title(label))
  if (progress !== undefined) await tb.ok(TOOL.update, { id, progress })
  await tb.ok(TOOL.update, { id, status: STATUS.blocked })
  await tb.ok(TOOL.update, { id, status })
  return id
}
/** An open task of `status` (todo / blocked / awaiting_review need no session; in_progress gets an idle one). */
export async function openTask(tb, label, status) {
  const id = await tb.addOne(FIXTURE.title(label))
  if (status === STATUS.todo) return id
  if (status === STATUS.blocked) { await tb.ok(TOOL.update, { id, status }); return id }
  await tb.attach(id, await worker(tb), TARGET.a.targetId)
  if (status === STATUS.awaitingReview) await tb.ok(TOOL.update, { id, status })
  return id
}

/** The session_stop / session_release calls from bridge-call index `from`, optionally of one session. */
export async function sessionOps(tb, from, sessionId) {
  const calls = await tb.call('coreBridgeCalls', { from })
  return calls.filter((c) => FAKE_CORE.sessionOps.includes(c.op) && (sessionId === undefined || c.args?.sessionId === sessionId))
}
/** E 2: the host stopped then released `sessionId` on target a, each with its sessionId and a non-empty reason on release. */
export function assertStopThenRelease(ops, sessionId) {
  assert.deepEqual(ops.map((c) => c.op), [FAKE_CORE.sessionStop, FAKE_CORE.sessionRelease], 'stop then release of ' + sessionId + ': ' + json(ops))
  for (const c of ops) {
    assert.equal(c.args?.sessionId, sessionId, c.op + ' sessionId')
    assert.deepEqual([c.target?.targetId, c.target?.endpointEpoch], [TARGET.a.targetId, TARGET.a.endpointEpoch], c.op + ' through the session\'s own target bridge')
  }
  const reason = ops[1].args?.reason
  assert.ok(typeof reason === 'string' && reason.trim() !== '', 'session_release carries a non-empty reason: ' + json(ops[1].args))
  if (ops[0].args?.reason !== undefined) assert.equal(typeof ops[0].args.reason, 'string', 'session_stop reason is a string when given')
}
/** E 4: exactly one notice naming the task since `mark`, wake false, naming the title and every session. */
export async function assertDropNotice(tb, { id, title }, mark, sessionIds) {
  await tb.quiet()
  const named = await tb.noticesOf(id, mark)
  assert.equal(named.length, 1, 'one notice naming the dropped task: ' + json(named.map((n) => [n.wake, n.text])))
  assert.equal(named[0].wake, false, 'the drop notice never wakes')
  assert.ok(String(named[0].text).includes(title), 'the notice names the title: ' + named[0].text)
  for (const s of sessionIds) assert.ok(String(named[0].text).includes(s), 'the notice names session ' + s + ': ' + named[0].text)
}
/** E 3: a 200 drop answer {ok, revision, task, sessions:[{bindingId, sessionId, targetId, outcome}]}; answers sessions by id. */
export function dropAnswer(r, id) {
  assert.equal(r.status, ROUTE.status.ok, 'drop: ' + r.text)
  assert.equal(r.json?.ok, true, r.text)
  assert.equal(typeof r.json.revision, 'number', 'revision: ' + r.text)
  assert.deepEqual([r.json.task?.id, r.json.task?.status], [id, STATUS.dropped], 'task: ' + r.text)
  assert.ok(Array.isArray(r.json.sessions), 'sessions: ' + r.text)
  for (const s of r.json.sessions) for (const key of OWNER.sessionKeys) assert.ok(Object.hasOwn(s, key), 'session entry has ' + key + ': ' + json(s))
  return new Map(r.json.sessions.map((s) => [s.sessionId, s]))
}
/** Whether the task's activity has an entry of kind `kind` (or any kind) whose text includes `text`. */
export const activityHas = (task, text, kind) => (task?.activity ?? []).some((a) => (kind === undefined || a.kind === kind) && String(a.text ?? '').includes(text))
// ================================================================= AP: the owner's Approve (owner-approve.test.mjs)
// Appended (merge hygiene with taskboard-done-ignores-wait, the lead 2026-11-30); owner.test.mjs keeps its own
// BAD_DROP_BODIES, which this list restates row for row, so both may share it once the branches meet.
/** AP: the owner's Approve. */
export const approve = (tb, body) => tb.post(APPROVE.route, body)
/**
 * Q E 1, F, AP: the request bodies an owner write refuses 400 invalid-input — not a record, taskId missing or not a
 * string, expectedVersion not a safe integer — as [label, make(valid body), the field named when the answer names one].
 */
export const BAD_BODIES = Object.freeze([
  ['body null', () => null, undefined],
  ['body an array', () => [], undefined],
  ['body a string', () => 'fbtest', undefined],
  ['taskId missing', (b) => ({ expectedVersion: b.expectedVersion }), OWNER.field.taskId],
  ['taskId a number', (b) => ({ ...b, taskId: 42 }), OWNER.field.taskId],
  ['expectedVersion missing', (b) => ({ taskId: b.taskId }), OWNER.field.expectedVersion],
  ['expectedVersion 1.5', (b) => ({ ...b, expectedVersion: 1.5 }), OWNER.field.expectedVersion],
  ['expectedVersion "1"', (b) => ({ ...b, expectedVersion: String(b.expectedVersion) }), OWNER.field.expectedVersion],
  ['expectedVersion MAX_SAFE_INTEGER + 1', (b) => ({ ...b, expectedVersion: Number.MAX_SAFE_INTEGER + 1 }), OWNER.field.expectedVersion],
  ['expectedVersion null', (b) => ({ ...b, expectedVersion: null }), OWNER.field.expectedVersion],
])
import { APPROVE } from './constants.mjs'
