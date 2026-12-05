/**
 * Shared steps and oracle checks of the owner's Drop / Reopen rows (owner-drop.test.mjs, owner-reopen.test.mjs, owner-action-delivery.test.mjs; the lead's
 * requirements of 2026-11-30, E and F). Test data and harness steps only; every expected value comes
 * from ./constants.mjs (the requirements), never from the implementation.
 */
import assert from 'node:assert/strict'
import { APPROVE, CODE, FAKE_CORE, FIXTURE, OWNER, ROUTE, STATUS, TARGET, TOOL, WAKE_ENTRY, WAKE_TEXT } from './constants.mjs'
import { inputs, row, statusChange, worker } from './cases.mjs'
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
 * updated for the user's table of 2026-11-30, later revision: todo leaves by hand only to dropped). V3: added to
 * `project` (an ID or exact path; omitted: Default).
 */
export async function closedTask(tb, label, status, { project } = {}) {
  const id = await tb.addOne(FIXTURE.title(label), {}, project)
  await tb.ok(TOOL.update, { id, status: STATUS.dropped })
  if (status !== STATUS.dropped) await tb.ok(TOOL.update, statusChange(id, status))
  return id
}
/**
 * An open task of `status`: todo needs no session; the others get an idle attached session (attach → in_progress),
 * then blocked / awaiting_review by hand from in_progress (no manual todo → blocked since the 2026-11-30 table).
 * V3: `project` as closedTask.
 */
export async function openTask(tb, label, status, { title = FIXTURE.title(label), project } = {}) {
  const id = await tb.addOne(title, {}, project)
  if (status === STATUS.todo) return id
  await tb.attach(id, await worker(tb), TARGET.a.targetId)
  if (status !== STATUS.inProgress) await tb.ok(TOOL.update, statusChange(id, status))
  return id
}
/**
 * A (the user's table, 2026-11-30): an awaiting_review task without a session, by legal moves only: add → attach an
 * idle session (in_progress) → awaiting_review by hand → detach that binding (losing the last attachment never rewinds
 * a status, C §3.1 rule 6). `title` as openTask. Answers its id.
 */
export async function reviewTask(tb, label, options) {
  const id = await openTask(tb, label, STATUS.inProgress, options)
  for (const { bindingId } of (await tb.task(id)).sessions) await tb.ok(TOOL.detach, { taskId: id, bindingId })
  await tb.ok(TOOL.update, statusChange(id, STATUS.awaitingReview))
  const t = await tb.task(id)
  assert.deepEqual([t.status, t.sessions], [STATUS.awaitingReview, []], 'precondition: awaiting_review without a session: ' + json(t))
  return id
}
/**
 * C §3.1 (E 2, confirmed by the user, 2026-11-30): the fake core's stop / release failures of one session as
 * [label, coreSessionOps answers, the close's outcome, the bridge calls made]: session_stop not ok → failed (release
 * not attempted); stop ok but session_release not ok → stopped.
 */
export const OP_FAILURES = Object.freeze([
  ['stop refused', { [FAKE_CORE.sessionStop]: FAKE_CORE.opAnswer.refuse }, OWNER.outcome.failed, [FAKE_CORE.sessionStop]],
  ['stop throws', { [FAKE_CORE.sessionStop]: FAKE_CORE.opAnswer.throw }, OWNER.outcome.failed, [FAKE_CORE.sessionStop]],
  ['release refused', { [FAKE_CORE.sessionRelease]: FAKE_CORE.opAnswer.refuse }, OWNER.outcome.stopped, FAKE_CORE.sessionOps],
  ['release throws', { [FAKE_CORE.sessionRelease]: FAKE_CORE.opAnswer.throw }, OWNER.outcome.stopped, FAKE_CORE.sessionOps],
])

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
/**
 * E 3, C §3.1 Approve: an owner close route's 200 answer {ok, revision, task of `status`, sessions:[{bindingId,
 * sessionId, targetId, outcome}]} (Drop's and Approve's are the same shape); answers the sessions by id.
 */
export function closeRouteAnswer(r, id, status) {
  assert.equal(r.status, ROUTE.status.ok, 'close route: ' + r.text)
  return closeAnswer(r.json, id, status)
}
/** E 3: a 200 drop answer (closeRouteAnswer to dropped). */
export const dropAnswer = (r, id) => closeRouteAnswer(r, id, STATUS.dropped)
/** Whether the task's activity has an entry of kind `kind` (or any kind) whose text includes `text`. */
export const activityHas = (task, text, kind) => (task?.activity ?? []).some((a) => (kind === undefined || a.kind === kind) && String(a.text ?? '').includes(text))
// ================================================================= AP: the owner's Approve (owner-approve.test.mjs)
/** AP: the owner's Approve. */
export const approve = (tb, body) => tb.post(APPROVE.route, body)
/** V3: reviewId is mandatory; a task without a review gets the test-data id (its status refuses it). */
export async function approveBodyOf(tb, id, extra = {}) {
  const { version, review } = await tb.task(id)
  return { taskId: id, expectedVersion: version, reviewId: review?.id ?? APPROVE.noReview, ...extra }
}
/**
 * Q E 1, F, AP: the request bodies every owner write by task version (Drop, Reopen, Approve) refuses 400 invalid-input —
 * not a record, taskId missing or not a string, expectedVersion not a safe integer — as [label, make(valid body), the
 * field named when the answer names one]. A rebuilt body keeps only the members its row names (reviewId: Approve's).
 */
export const BAD_BODIES = Object.freeze([
  ['body null', () => null, undefined],
  ['body an array', () => [], undefined],
  ['body a string', () => 'fbtest', undefined],
  ['taskId missing', (b) => ({ expectedVersion: b.expectedVersion, reviewId: b.reviewId }), OWNER.field.taskId],
  ['taskId a number', (b) => ({ ...b, taskId: 42 }), OWNER.field.taskId],
  ['expectedVersion missing', (b) => ({ taskId: b.taskId, reviewId: b.reviewId }), OWNER.field.expectedVersion],
  ['expectedVersion 1.5', (b) => ({ ...b, expectedVersion: 1.5 }), OWNER.field.expectedVersion],
  ['expectedVersion "1"', (b) => ({ ...b, expectedVersion: String(b.expectedVersion) }), OWNER.field.expectedVersion],
  ['expectedVersion MAX_SAFE_INTEGER + 1', (b) => ({ ...b, expectedVersion: Number.MAX_SAFE_INTEGER + 1 }), OWNER.field.expectedVersion],
  ['expectedVersion null', (b) => ({ ...b, expectedVersion: null }), OWNER.field.expectedVersion],
])
/** V3 (the lead, 2026-12-04): Approve's reviewId is mandatory: the bodies only Approve refuses on top of BAD_BODIES. */
export const BAD_REVIEW_BODIES = Object.freeze([
  ['reviewId missing', (b) => ({ taskId: b.taskId, expectedVersion: b.expectedVersion }), OWNER.field.reviewId],
  ['reviewId empty', (b) => ({ ...b, reviewId: '' }), OWNER.field.reviewId],
])
/** BVA around the task's version: a safe integer that differs is stale (0, -1, v - 1, v + 1, MAX_SAFE_INTEGER). */
export const STALE_VERSIONS = Object.freeze([
  ['version - 1', (v) => v - 1], ['version + 1', (v) => v + 1], ['0', () => 0], ['-1', () => -1], ['MAX_SAFE_INTEGER', () => Number.MAX_SAFE_INTEGER],
])
/**
 * E 1, F: the refusals Drop and Reopen share, one case per table: every BAD_BODIES body 400 invalid-input, every
 * STALE_VERSIONS version 409 stale, an unknown task 404 not-found; none changes the board. `ids` {bodies, stale,
 * unknown}; `subject(tb)` makes a task the route would otherwise accept; `body(tb, id)` its valid body.
 */
export function versionedWriteRefusals(world, { route, call, ids, subject, body }) {
  row(world, ids.bodies, 'malformed bodies', 'POST ' + route + ' with each malformed body (' + BAD_BODIES.map(([label]) => label).join('; ') + ') is 400 invalid-input, naming its field when the answer names one; nothing changes', async (tb) => {
    const id = await subject(tb)
    await inputs(BAD_BODIES, async (label, make, field) => {
      const before = await tb.read()
      refusedRoute(await call(tb, make(await body(tb, id))), ROUTE.status.badRequest, CODE.invalidInput, field)
      await unchanged(tb, before, id)
    })
  })
  row(world, ids.stale, 'stale versions', 'POST ' + route + ' with expectedVersion ' + STALE_VERSIONS.map(([label]) => label).join(', ') + ' (each a safe integer ≠ the version) is 409 stale; nothing changes', async (tb) => {
    const id = await subject(tb)
    await inputs(STALE_VERSIONS, async (label, at) => {
      const before = await tb.read()
      const valid = await body(tb, id)
      refusedRoute(await call(tb, { ...valid, expectedVersion: at(valid.expectedVersion) }), ROUTE.status.conflict, CODE.stale)
      await unchanged(tb, before, id)
    })
  })
  row(world, ids.unknown, 'unknown task', 'POST ' + route + ' of an unknown task id is 404 not-found', async (tb) => {
    const valid = await body(tb, await subject(tb))
    const before = await tb.read()
    refusedRoute(await call(tb, { ...valid, taskId: FIXTURE.oldId(999), expectedVersion: 1 }), ROUTE.status.notFound, CODE.notFound)
    await unchanged(tb, before)
  })
}

// ================================================================= F: the reopen wake (owner-reopen, owner-action-delivery)
/** F: the reopen wake notices naming the task since `mark` (after quiet). */
export async function reopenWakes(tb, id, mark) { await tb.quiet(); return tb.wakesOf(id, mark) }
/** F: the entry of the todo wake for `task` inside `text`, and the owner's instruction on a line of its own. */
export function assertReopenWake(text, task, instruction) {
  text = String(text)
  assert.ok(text.includes(task.id), 'the wake names the task id: ' + text)
  assert.ok(text.includes(JSON.stringify(task.title)), 'the title JSON-quoted: ' + text)
  assert.ok(text.includes(WAKE_ENTRY.head(task.id, task.title, STATUS.todo)), 'the entry head (V3: no percent): ' + text)
  assert.ok(!text.includes(WAKE_ENTRY.percent), 'no percent: ' + text)
  assert.ok(text.includes(WAKE_TEXT.todo), 'the todo instruction: ' + text)
  // The user's table of 2026-11-30 (later revision): the reopen wake's todo text ends "You may also mark it dropped."
  assert.ok(text.includes(OWNER.reopenWakeEnd), 'the reopen wake says "' + OWNER.reopenWakeEnd + '": ' + text)
  assert.ok(!text.includes(OWNER.oldReopenWakeEnd), 'no longer "' + OWNER.oldReopenWakeEnd + '": ' + text)
  if (instruction === undefined) return
  const quoted = JSON.stringify(instruction)
  const lines = text.split('\n').filter((l) => l.includes(quoted))
  assert.ok(lines.length >= 1, 'the owner\'s instruction JSON-quoted: ' + text)
  assert.ok(lines.some((l) => !l.includes(task.id) && !l.includes(WAKE_TEXT.todo)), 'the instruction on its own line: ' + text)
}
/** F: exactly one reopen wake naming `id` since `mark`, with the todo entry and (when given) the instruction. */
export async function assertOneReopenWake(tb, id, mark, instruction) {
  const wakes = await reopenWakes(tb, id, mark)
  assert.equal(wakes.length, 1, 'one reopen wake: ' + json(wakes.map((n) => n.text)))
  assertReopenWake(wakes[0].text, await tb.task(id), instruction)
}
