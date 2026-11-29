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

/** B (the user, 2026-11-30): a Reopen body of the task's current version with a required, valid instruction. */
export const reopenBodyOf = (tb, id, extra = {}) => bodyOf(tb, id, { instruction: OWNER.instruction('reopen'), ...extra })
/**
 * A task back to todo: done by hand if open, then the owner's Reopen (the only way to todo after the 2026-11-30
 * table). Updated, ST31: closing detaches every session, so the reopened task has no binding (C §3.1 Reopen).
 * Answers the reopen answer.
 */
export async function backToTodo(tb, id) {
  if (![STATUS.done, STATUS.dropped].includes((await tb.task(id)).status)) await tb.ok(TOOL.update, { id, status: STATUS.done })
  const r = await reopen(tb, await reopenBodyOf(tb, id))
  assert.equal(r.status, ROUTE.status.ok, 'precondition: the owner reopens the task: ' + r.text)
  return r
}
/**
 * ST31 (C §3.1, the user 2026-11-30): Fishball's close answer {ok, revision, task, sessions:[{bindingId, sessionId,
 * targetId, outcome}]}; answers the sessions by id.
 */
export function closeAnswer(out, id, status) {
  assert.equal(out?.ok, true, 'the close is allowed: ' + json(out))
  assert.equal(typeof out.revision, 'number', 'revision: ' + json(out))
  assert.deepEqual([out.task?.id, out.task?.status], [id, status], 'task: ' + json(out))
  assert.ok(Array.isArray(out.sessions), 'sessions: ' + json(out))
  for (const s of out.sessions) for (const key of OWNER.sessionKeys) assert.ok(Object.hasOwn(s, key), 'session entry has ' + key + ': ' + json(s))
  return new Map(out.sessions.map((s) => [s.sessionId, s]))
}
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

/**
 * A task taken to a closed status without sessions by legal manual moves: todo → dropped (→ done) (C §3.1 rules 5, 6;
 * updated for the user's table of 2026-11-30, later revision: todo leaves by hand only to dropped).
 */
export async function closedTask(tb, label, status, { progress } = {}) {
  const id = await tb.addOne(FIXTURE.title(label))
  if (progress !== undefined) await tb.ok(TOOL.update, { id, progress })
  await tb.ok(TOOL.update, { id, status: STATUS.dropped })
  if (status !== STATUS.dropped) await tb.ok(TOOL.update, { id, status })
  return id
}
/**
 * An open task of `status`: todo needs no session; the others get an idle attached session (attach → in_progress),
 * then blocked / awaiting_review by hand from in_progress (no manual todo → blocked since the 2026-11-30 table).
 */
export async function openTask(tb, label, status) {
  const id = await tb.addOne(FIXTURE.title(label))
  if (status === STATUS.todo) return id
  await tb.attach(id, await worker(tb), TARGET.a.targetId)
  if (status !== STATUS.inProgress) await tb.ok(TOOL.update, { id, status })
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
