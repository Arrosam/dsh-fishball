/** Shared steps and oracle checks of the owner's decisions and the closes they cause (Drop, Reopen, Approve). */
import assert from 'node:assert/strict'
import { APPROVE, CODE, FAKE_CORE, FIXTURE, OWNER, ROUTE, STATUS, TARGET, TOOL, BOARD_WAKE, WAKE_ENTRY } from './constants.mjs'
import { inputs, row, statusChange, worker } from './cases.mjs'
import { json } from './world.mjs'

export const drop = (tb, body) => tb.post(ROUTE.drop, body)
export const reopen = (tb, body) => tb.post(ROUTE.reopen, body)
export const approve = (tb, body) => tb.post(APPROVE.route, body)
/** The body of a write of the task's current version (`extra` adds or overrides members). */
export async function bodyOf(tb, id, extra = {}) { return { taskId: id, expectedVersion: (await tb.task(id)).version, ...extra } }
/** B (the user, 2026-11-30): a Reopen body always carries a valid instruction. */
export const reopenBodyOf = (tb, id, extra = {}) => bodyOf(tb, id, { instruction: OWNER.instruction('reopen'), ...extra })
/** V3: reviewId is mandatory; a task without a review gets a test-data id (its status refuses it). */
export async function approveBodyOf(tb, id, extra = {}) {
  const { version, review } = await tb.task(id)
  return { taskId: id, expectedVersion: version, reviewId: review?.id ?? APPROVE.noReview, ...extra }
}
/** L07: a task gets its committed original task Session before it is closed or reopened (test precondition). */
export async function ensureTaskSession(tb, id, taskSessionId) {
  const out = await tb.call('boardEnsureTaskSession', { taskId: id, ...(taskSessionId === undefined ? {} : { taskSessionId }) })
  assert.equal(out?.ok, true, 'precondition: task ' + id + ' has its committed task Session: ' + json(out))
  return out.taskSessionId
}
/** v4/L07: a task reopened by the owner (to in_progress): ensure its original Session, done by hand if open, then reopen. */
export async function reopenTask(tb, id) {
  if (![STATUS.done, STATUS.dropped].includes((await tb.task(id)).status)) {
    await ensureTaskSession(tb, id)
    await tb.ok(TOOL.update, { id, status: STATUS.done })
  } else await ensureTaskSession(tb, id)
  const r = await reopen(tb, await reopenBodyOf(tb, id))
  assert.equal(r.status, ROUTE.status.ok, 'precondition: the owner reopens the task: ' + r.text)
  return r
}
/** The v3.2 name of reopenTask (Reopen gave todo then); kept so callers keep working. */
export const backToTodo = reopenTask
/** ST31 (C §3.1): a close answer {ok, revision, task, sessions:[{bindingId, sessionId, targetId, outcome}]}; answers the sessions by id. */
export function closeAnswer(out, id, status) {
  assert.deepEqual([out?.ok, typeof out?.revision, out?.task?.id, out?.task?.status, Array.isArray(out?.sessions)], [true, 'number', id, status, true], 'close answer: ' + json(out))
  for (const s of out.sessions) for (const key of OWNER.sessionKeys) assert.ok(Object.hasOwn(s, key), 'session entry has ' + key + ': ' + json(s))
  return new Map(out.sessions.map((s) => [s.sessionId, s]))
}
export function closeRouteAnswer(r, id, status) {
  assert.equal(r.status, ROUTE.status.ok, 'close route: ' + r.text)
  return closeAnswer(r.json, id, status)
}
export const dropAnswer = (r, id) => closeRouteAnswer(r, id, STATUS.dropped)
/** A refused route: `status` and {ok: false, code}; `field`, when the answer names one, is the expected one. */
export function refusedRoute(r, status, code, field) {
  assert.deepEqual([r.status, r.json?.ok, r.json?.code], [status, false, code], 'refusal: ' + r.status + ' ' + r.text)
  if (field !== undefined && r.json?.field !== undefined) assert.equal(r.json.field, field, 'field: ' + r.text)
}
/** A refusal changed nothing: the same revision and the same task. */
export async function unchanged(tb, before, id) {
  const after = await tb.read()
  assert.equal(after.revision, before.revision, 'a refusal writes no revision')
  if (id === undefined) return
  const [a, b] = [before.tasks.find((t) => t.id === id), after.tasks.find((t) => t.id === id)]
  assert.deepEqual([b?.status, b?.version, b?.sessions?.length], [a?.status, a?.version, a?.sessions?.length], 'the task is unchanged')
}
export const activityHas = (task, text, kind) => (task?.activity ?? []).some((a) => (kind === undefined || a.kind === kind) && String(a.text ?? '').includes(text))
/**
 * A closed task without sessions by legal manual moves: created blocked on a pending hook (quiet, v4) → dropped (→ done),
 * into `project` (omitted: Default).
 */
export async function closedTask(tb, label, status, { project } = {}) {
  const id = await tb.addBlocked(FIXTURE.title(label), {}, project)
  // L07: a closed card carries its own committed task Session; Reopen resumes it by id (bind while still open).
  await ensureTaskSession(tb, id)
  await tb.ok(TOOL.update, { id, status: STATUS.dropped })
  if (status !== STATUS.dropped) await tb.ok(TOOL.update, statusChange(id, status))
  return id
}
/** An open work task of `status` with an idle attached session (created in_progress, then blocked / awaiting_review by hand). */
export async function openTask(tb, label, status, { title = FIXTURE.title(label), project } = {}) {
  const id = await tb.addOne(title, {}, project)
  await tb.attach(id, await worker(tb), TARGET.a.targetId)
  if (status !== STATUS.inProgress) await tb.ok(TOOL.update, statusChange(id, status))
  return id
}
/** An awaiting_review task without a session: attach, awaiting_review by hand, detach (C §3.1 rule 6: never rewinds). */
export async function reviewTask(tb, label, options) {
  const id = await openTask(tb, label, STATUS.inProgress, options)
  for (const { bindingId } of (await tb.task(id)).sessions) await tb.ok(TOOL.detach, { taskId: id, bindingId })
  await tb.ok(TOOL.update, statusChange(id, STATUS.awaitingReview))
  const t = await tb.task(id)
  assert.deepEqual([t.status, t.sessions], [STATUS.awaitingReview, []], 'precondition: awaiting_review without a session: ' + json(t))
  return id
}

/**
 * C §3.1 (E 2): [label, coreSessionOps answers, outcome, bridge calls made] per failing core answer: session_stop not
 * ok → failed (release not attempted); stop ok but session_release not ok → stopped.
 */
const { sessionStop: STOP, sessionRelease: RELEASE, opAnswer: ANSWER } = FAKE_CORE
export const OP_FAILURES = Object.freeze([
  ['stop refused', { [STOP]: ANSWER.refuse }, OWNER.outcome.failed, [STOP]],
  ['stop throws', { [STOP]: ANSWER.throw }, OWNER.outcome.failed, [STOP]],
  ['release refused', { [RELEASE]: ANSWER.refuse }, OWNER.outcome.stopped, FAKE_CORE.sessionOps],
  ['release throws', { [RELEASE]: ANSWER.throw }, OWNER.outcome.stopped, FAKE_CORE.sessionOps],
])
/** The session_stop / session_release calls from bridge-call index `from`, optionally of one session. */
export async function sessionOps(tb, from, sessionId) {
  return (await tb.call('coreBridgeCalls', { from })).filter((c) => FAKE_CORE.sessionOps.includes(c.op) && (sessionId === undefined || c.args?.sessionId === sessionId))
}
/** E 2: `sessionId` stopped then released through target a's bridge, the release with a non-empty reason. */
export function assertStopThenRelease(ops, sessionId) {
  assert.deepEqual(ops.map((c) => c.op), [STOP, RELEASE], 'stop then release of ' + sessionId + ': ' + json(ops))
  for (const c of ops) assert.deepEqual([c.args?.sessionId, c.target?.targetId, c.target?.endpointEpoch], [sessionId, TARGET.a.targetId, TARGET.a.endpointEpoch], c.op)
  assert.ok(typeof ops[1].args?.reason === 'string' && ops[1].args.reason.trim() !== '', 'session_release carries a non-empty reason: ' + json(ops[1].args))
  if (ops[0].args?.reason !== undefined) assert.equal(typeof ops[0].args.reason, 'string', 'session_stop reason is a string when given')
}
/**
 * L11: exactly one notice naming the task since `mark`; a successful owner Drop is a waking owner-drop notice
 * (OWNER_TEXT.dropNotice), naming the task id, title and every session, under its committed close key. It is not an
 * approval/completion fact or an instruction.
 */
export async function assertDropNotice(tb, { id, title }, mark, sessionIds) {
  await tb.quiet()
  const named = await tb.noticesOf(id, mark)
  assert.deepEqual(named.map((n) => n.wake), [true], 'one wake:true owner-drop notice naming the dropped task: ' + json(named.map((n) => [n.wake, n.text])))
  const notice = named[0]
  const text = String(notice.text)
  assert.ok(text.includes('Task board: the owner dropped task ' + id + ' ' + JSON.stringify(title)), 'the notice is OWNER_TEXT.dropNotice for the dropped task: ' + text)
  for (const part of [title, ...sessionIds]) assert.ok(text.includes(part), 'the notice names ' + part + ': ' + text)
  assert.ok(typeof notice.dedupeKey === 'string' && notice.dedupeKey.length > 0, 'the drop notice carries its committed close key: ' + json(notice))
  for (const phrase of ['Review approved', 'Task is done', 'information only']) assert.ok(!text.includes(phrase), 'the drop notice is not an approval/completion fact (' + phrase + '): ' + text)
}

/**
 * [label, make(valid body), field] per body every owner write by task version refuses 400 invalid-input; a rebuilt
 * body keeps only the members its row names (reviewId: Approve's).
 */
const { taskId: TASK_ID, expectedVersion: VERSION, reviewId: REVIEW_ID } = OWNER.field
export const BAD_BODIES = Object.freeze([
  ['body null', () => null], ['body an array', () => []], ['body a string', () => 'fbtest'],
  ['taskId missing', (b) => ({ expectedVersion: b.expectedVersion, reviewId: b.reviewId }), TASK_ID],
  ['taskId a number', (b) => ({ ...b, taskId: 42 }), TASK_ID],
  ['expectedVersion missing', (b) => ({ taskId: b.taskId, reviewId: b.reviewId }), VERSION],
  ['expectedVersion 1.5', (b) => ({ ...b, expectedVersion: 1.5 }), VERSION],
  ['expectedVersion "1"', (b) => ({ ...b, expectedVersion: String(b.expectedVersion) }), VERSION],
  ['expectedVersion MAX_SAFE_INTEGER + 1', (b) => ({ ...b, expectedVersion: Number.MAX_SAFE_INTEGER + 1 }), VERSION],
  ['expectedVersion null', (b) => ({ ...b, expectedVersion: null }), VERSION],
])
/** V3: the bodies only Approve refuses on top of BAD_BODIES (reviewId is mandatory). */
export const BAD_REVIEW_BODIES = Object.freeze([
  ['reviewId missing', (b) => ({ taskId: b.taskId, expectedVersion: b.expectedVersion }), REVIEW_ID],
  ['reviewId empty', (b) => ({ ...b, reviewId: '' }), REVIEW_ID],
])
const STALE_VERSIONS = Object.freeze([
  ['version - 1', (v) => v - 1], ['version + 1', (v) => v + 1], ['0', () => 0], ['-1', () => -1], ['MAX_SAFE_INTEGER', () => Number.MAX_SAFE_INTEGER],
])
/**
 * E 1, F, AP: one case of the refusals every owner write by task version shares — each of `bodies` 400 invalid-input,
 * each stale version 409, an unknown task 404 — none changing the board. `subject(tb)` makes a task the route would
 * otherwise accept; `body(tb, id)` its valid body.
 */
export function versionedWriteRefusals(world, { id, route, call, subject, body, bodies = BAD_BODIES }) {
  row(world, id, 'refusals', 'POST ' + route + ' with each malformed body (' + bodies.map(([label]) => label).join('; ') + ') is 400 invalid-input, naming its field when the answer names one; with expectedVersion ' + STALE_VERSIONS.map(([label]) => label).join(', ') + ' 409 stale; of an unknown task id 404 not-found; nothing changes', async (tb) => {
    const id = await subject(tb)
    const refusedSafely = async (make, status, code, field) => {
      const before = await tb.read()
      refusedRoute(await call(tb, make(await body(tb, id))), status, code, field)
      await unchanged(tb, before, id)
    }
    await inputs(bodies, (label, make, field) => refusedSafely(make, ROUTE.status.badRequest, CODE.invalidInput, field))
    await inputs(STALE_VERSIONS, (label, at) => refusedSafely((b) => ({ ...b, expectedVersion: at(b.expectedVersion) }), ROUTE.status.conflict, CODE.stale))
    await refusedSafely((b) => ({ ...b, taskId: FIXTURE.oldId(999), expectedVersion: 1 }), ROUTE.status.notFound, CODE.notFound)
  })
}

export async function reopenWakes(tb, id, mark) { await tb.quiet(); return tb.wakesOf(id, mark) }
/**
 * F: exactly one reopen wake naming `id` since `mark`: the in_progress entry (v4: Reopen → in_progress) and (when
 * given) the instruction on its own line. The entry is unattended in_progress work: its lettered options attach a
 * session (taskboard_attach) and offer the table's moves (blocked, dropped).
 */
export async function assertOneReopenWake(tb, id, mark, instruction) {
  const wakes = await reopenWakes(tb, id, mark)
  assert.equal(wakes.length, 1, 'one reopen wake: ' + json(wakes.map((n) => n.text)))
  const [text, task] = [String(wakes[0].text), await tb.task(id)]
  // V3: the entry head has no percent.
  for (const part of [task.id, JSON.stringify(task.title), WAKE_ENTRY.head(task.id, task.title, STATUS.inProgress)]) assert.ok(text.includes(part), 'the wake has ' + part + ': ' + text)
  assert.ok(!text.includes(WAKE_ENTRY.percent), 'the wake has no percent: ' + text)
  const options = WAKE_ENTRY.optionLines(WAKE_ENTRY.ofTask(text, task.id).flat()).join('\n')
  for (const part of [BOARD_WAKE.attachTool, STATUS.blocked, STATUS.dropped]) assert.ok(options.includes(part), 'the in_progress options name ' + part + ': ' + text)
  if (instruction === undefined) return
  const lines = text.split('\n').filter((l) => l.includes(JSON.stringify(instruction)))
  assert.ok(lines.some((l) => !l.includes(task.id) && !BOARD_WAKE.option.test(l)), 'the instruction JSON-quoted on its own line: ' + text)
}