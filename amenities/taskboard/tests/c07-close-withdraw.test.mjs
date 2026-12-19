/**
 * C07 (关闭任务前撤卡 / withdraw a task's question cards before closing it), the task board's half. Black box, written
 * from the lead's requirements only (close.js and the C07 diff were not read).
 *
 * Requirement facts restated:
 * - Every WHOLE-task close of a task that has its own Session (taskSessionId) - Fishball's taskboard_update to done or
 *   dropped, the owner's Drop, the owner's Approve of the task's final review, a Project deletion's close of its tasks -
 *   calls core's fishballInstance.taskCards.withdrawTask(taskId) after the close's own checks pass, before any worker
 *   session is stopped and before the commit that detaches bindings / changes the status: while the task is still open
 *   and bound. Order: withdrawTask called and resolved; then session_stop; then detach and status change; then release.
 * - A step close (taskboard_step ending a step's sessions; the owner's Approve of a STEP review) never calls it. A task
 *   without its own Session never calls it, and closes as before even when core has no taskCards member.
 * - With its own Session, any answer of core but {ok: true} (a refusal, a rejection, a missing member) refuses the close
 *   with board-unavailable and nothing else happens: no session_stop, no detach, status unchanged, no notice. A retry
 *   after core recovers succeeds.
 * - A close whose own check refuses (an already closed task, a stale expectedVersion, a disallowed status) does not call
 *   withdrawTask. The close's result (closeTask / closeApplying) carries `withdrawal`, core's answer, when core was asked:
 *   an internal result; the tool and route answers are checked to carry it unchanged only when they carry it at all.
 *
 * Level: system. A booted DSH with this package and the system rows' fake core (S04's variant, which hands each created
 * card its own task Session and binds it through the board's port), wrapped by ./c07/fake-core-cards.mjs to offer a
 * stand-in taskCards whose answer, member shape and hold are switched per case and whose calls record what the port
 * said then and the fake bridge's call count (ordering against session_stop).
 *
 * | id | technique | input | expected |
 * |---|---|---|---|
 * | C07-TB-1 | ST | update → done and the owner's Drop of an own-Session task with an idle worker, withdrawTask held | while held: still open, same version, the worker bound, the task Session bound, no session op; released: closed (a carried withdrawal is core's), then stop, then release |
 * | C07-TB-2 | EP | update → done, update → dropped, Drop, Approve of the final review, Project deletion (preview, then confirm) | exactly one call (taskId) per close, made while open and bound and answered before the worker's session_stop; closed; a carried withdrawal is core's; a delete preview calls nothing |
 * | C07-TB-3 | DT | update → done with core: refused task-not-owned / operation-failed / ok:false without a code, rejects, throws, resolves undefined, no member, member without withdrawTask, withdrawTask not a function | board-unavailable; status, version, bindings, revision unchanged; no session op; no notice; then core ok: the retry closes |
 * | C07-TB-4 | DT | Drop, Approve and Project deletion with core refusing task-not-owned | refused board-unavailable (delete: the task stays open); no session op; retry with core ok closes (Drop, Approve) |
 * | C07-TB-5 | EP | a task without its own Session (its handoff failed): update → done with no member, Drop with core ok | no call; closes as before (stop then release) |
 * | C07-TB-6 | EP | a step done (its session ended) and the owner's Approve of a step review on an own-Session task | no call; the task stays open |
 * | C07-TB-7 | EP | Drop of a dropped task, Drop with a stale version, update awaiting_review → done, Approve with a stale version | refused by the close's own check; no call |
 */
import assert from 'node:assert/strict'
import path from 'node:path'
import { after } from 'node:test'
import { bootWorld, newHome, removeHome } from 'fishball-test-helpers/dsh-world'
import { until } from 'fishball-test-helpers/wait'
import { inputs, row, statusChange, worker } from './system/cases.mjs'
import { CODE, FAKE_CORE, FIXTURE, PROCEDURE, PROJECT, ROUTE, STATUS, SUBJECT, TARGET, TOOL, WAIT } from './system/constants.mjs'
import { approve, approveBodyOf, assertStopThenRelease, bodyOf, closeAnswer, closedTask, drop, refusedRoute, sessionOps } from './system/owner.mjs'
import { inReview, reviewStep, stepOk, staff, taskWith } from './system/procedures.mjs'
import { Taskboard, json } from './system/world.mjs'
import { C07_BOARD as C } from './c07/names.mjs'
import { S04_CORE } from './s04/fake-core-sessions.mjs'

const A = C.answer
const STOP = FAKE_CORE.sessionStop

/** One booted world for the file, with the C07 fake core row and ops. */
function c07World(label) {
  let world
  let home
  after(async () => { await world?.then((t) => t.w.stop()).catch(() => {}); removeHome(home, label) })
  return () => (world ??= (async () => {
    home = newHome(label)
    const options = {
      packages: [SUBJECT.dir], extension: path.join(import.meta.dirname, 'c07', 'ext.mjs'),
      overlay: [
        { insert: [{ id: FAKE_CORE.row, name: path.join(import.meta.dirname, 'c07', 'fake-core-cards.mjs') }] },
        { id: SUBJECT.name, config: { taskSessions: true } },
      ],
    }
    const t = new Taskboard(await bootWorld(home, options))
    await t.startManager()
    return t
  })())
}
const world = c07World('tb-c07')
/** A case on the C07 world: the stand-in reset (member present, ok, nothing held) and the handoff script cleared afterwards, before the board is retired. */
function c07Row(id, part, title, fn) {
  row(world, id, part, title, async (tb) => {
    try { await fn(tb) } finally { await tb.call('c07Reset'); await tb.call('s04Script', { entries: [] }); await tb.call('s04Release', {}) }
  })
}

/** A task with its own Session (its handoff bound one) and one idle worker on target a; `project` optional. Answers {id, s, bindingId, own}. */
async function ownTask(tb, label, project) {
  const id = await tb.addOne(FIXTURE.title(label), {}, project)
  const own = await tb.call('s04Bound', { taskId: id })
  assert.equal(typeof own, 'string', 'precondition: the task has its own Session: ' + json(own))
  const s = await worker(tb, { pendingInteraction: false })
  const { bindingId } = await tb.attach(id, s, TARGET.a.targetId)
  return { id, s, bindingId, own }
}
/** A task WITHOUT its own Session: its handoff is scripted to fail (the brief carries the title's marker). */
async function sessionless(tb, label) {
  const title = FIXTURE.title(label)
  await tb.call('s04Script', { entries: [[title, { kind: S04_CORE.answer.reject, code: C.noSession }]] })
  const id = await tb.addOne(title)
  assert.equal(await tb.call('s04Bound', { taskId: id }), null, 'precondition: no task Session')
  const s = await worker(tb, { pendingInteraction: false })
  const { bindingId } = await tb.attach(id, s, TARGET.a.targetId)
  return { id, s, bindingId, own: null }
}
/** The facts a refused close must leave as they were. */
async function facts(tb, t) {
  const task = await tb.task(t.id)
  return { status: task.status, version: task.version, bindings: task.sessions.map((s) => s.bindingId).sort(), own: await tb.call('s04Bound', { taskId: t.id }) }
}
/** Marks of every effect a close could have: the stand-in's calls, bridge calls, notices, task-lane records, the revision. */
async function marks(tb) {
  const [calls, bridge, notices, lane, revision] = await Promise.all([tb.call('c07CallCount'), tb.call('coreBridgeCount'), tb.noticeMark(), tb.call('coreTaskQueueCount'), tb.read().then((b) => b.revision)])
  return { calls, bridge, notices, lane, revision }
}
const callsSince = (tb, m) => tb.call('c07Calls', { from: m.calls })

/**
 * Exactly one withdrawTask call since `m`, for `t`, made while the port still bound and stood the task open, and
 * answered before the worker's session_stop; then stop and release of the worker. Answers the call.
 */
async function assertWithdrawnFirst(tb, t, m, label) {
  const calls = await callsSince(tb, m)
  assert.deepEqual(calls.map((c) => [c.taskId, c.argCount]), [[t.id, 1]], label + ': one withdrawTask(taskId) call: ' + json(calls))
  const [call] = calls
  assert.equal(call.bound, t.own, label + ': the task Session was still bound when core was asked')
  // The whole-task close marks its uncommitted closing journal before asking core (L00/L09), so taskStanding reports
  // closing true / open false while the task status and binding are still intact until the detach commit.
  assert.equal(call.standing?.closing, true, label + ': the close was still uncommitted (closing) when core was asked: ' + json(call.standing))
  const all = await tb.call('coreBridgeCalls', { from: 0 })
  const stopAt = all.findIndex((c, i) => i >= m.bridge && c.op === STOP && c.args?.sessionId === t.s)
  assert.ok(stopAt >= 0, label + ': the worker was stopped: ' + json(all.slice(m.bridge)))
  assert.ok(call.bridgeAtAnswer !== null && call.bridgeAtAnswer <= stopAt, label + ': core answered before the session_stop: ' + json({ call, stopAt }))
  assertStopThenRelease(await sessionOps(tb, m.bridge, t.s), t.s)
  return call
}
/**
 * The requirement puts `withdrawal` on the close's internal result (closeTask / closeApplying), which no public
 * surface returns as such: when a tool or route answer does carry it, it must be core's answer unchanged.
 */
function assertCarried(out, call, label) {
  if (out.withdrawal === undefined) return
  assert.deepEqual(out.withdrawal, call.answer, label + ': the answer carries core\'s withdrawal unchanged')
}
/** No withdrawTask call since `m`. */
async function assertNotAsked(tb, m, label) {
  assert.deepEqual(await callsSince(tb, m), [], label + ': withdrawTask was not called')
}
/** A refused close did nothing: same facts and revision, no session op, no close notice (to main or the task's lane). */
async function assertNothingHappened(tb, t, before, m, label) {
  await tb.quiet()
  assert.deepEqual(await facts(tb, t), before, label + ': status, version and bindings unchanged, the task Session still bound')
  assert.equal((await tb.read()).revision, m.revision, label + ': no board write')
  assert.deepEqual(await sessionOps(tb, m.bridge), [], label + ': no session_stop / session_release')
  // A close's notice is information only (wake: false, ST31); the board's ordinary follow-up wakes of the still open
  // task (wake: true) may come meanwhile and are not the close's.
  assert.deepEqual((await tb.heldOf(t.id, m.notices)).map((n) => n.text), [], label + ': no close notice naming the task')
  const laneNotices = (await tb.call('coreTaskQueue', { from: m.lane })).flatMap((r) => r.events).filter((e) => e.wake === false && json(e).includes(t.id))
  assert.deepEqual(laneNotices, [], label + ': no close notice naming the task on its lane')
}

// ---------------------------------------------------------------- the closes (EP), each normalized to {ok, code, withdrawal, raw}
const fromTool = (out) => ({ ok: out?.ok === true, code: out?.code, withdrawal: out?.withdrawal, raw: out })
const fromRoute = (r) => ({ ok: ROUTE.success(r.status) && r.json?.ok === true, code: r.json?.code, withdrawal: r.json?.withdrawal, raw: { status: r.status, json: r.json } })
async function deleteProject(tb, projectId) {
  const { preview } = await tb.ok(TOOL.project, { action: PROJECT.action.delete, id: projectId })
  return preview
}
/** [label, the closed status, prepare(tb, label) → task, close(tb, t) → normalized answer]. */
const CLOSES = Object.freeze([
  ['taskboard_update → done', STATUS.done, (tb, l) => ownTask(tb, l), async (tb, t) => fromTool(await tb.tool(TOOL.update, { id: t.id, status: STATUS.done }))],
  ['taskboard_update → dropped', STATUS.dropped, (tb, l) => ownTask(tb, l), async (tb, t) => fromTool(await tb.tool(TOOL.update, { id: t.id, status: STATUS.dropped }))],
  ['the owner\'s Drop', STATUS.dropped, (tb, l) => ownTask(tb, l), async (tb, t) => fromRoute(await drop(tb, await bodyOf(tb, t.id)))],
  ['the owner\'s Approve of the final review', STATUS.done, async (tb, l) => {
    const t = await ownTask(tb, l)
    await tb.ok(TOOL.update, statusChange(t.id, STATUS.awaitingReview))
    return t
  }, async (tb, t) => fromRoute(await approve(tb, await approveBodyOf(tb, t.id)))],
  ['a Project deletion', STATUS.dropped, async (tb, l) => {
    const project = await tb.createProject(FIXTURE.name(l))
    return { ...(await ownTask(tb, l, project.id)), project: project.id }
  }, async (tb, t) => {
    const out = await tb.project({ action: PROJECT.action.delete, id: t.project, confirm_token: t.preview.confirm_token })
    return fromTool(out)
  }],
])
/** Prepares a close's task; a Project deletion's preview is taken here (it must call nothing). */
async function prepared(tb, prepare, label) {
  const t = await prepare(tb, label)
  if (t.project === undefined) return t
  const m = await marks(tb)
  t.preview = await deleteProject(tb, t.project)
  await assertNotAsked(tb, m, label + ' preview')
  return t
}

// ================================================================= C07-TB-1: held withdrawal (state transitions)
c07Row('C07-TB-1', 'held', 'update → done and the owner\'s Drop of an own-Session task with withdrawTask held: while held the task is still open at its version with its worker and task Session bound and no session op; released, the close succeeds (withdrawal, when its answer carries one, is core\'s), then the worker is stopped and released and the task closes', async (tb) => {
  await inputs(CLOSES.slice(0, 3).filter(([label]) => label !== 'taskboard_update → dropped'), async (label, to, prepare, close) => {
    const t = await prepared(tb, prepare, label)
    await tb.quiet()
    const before = await facts(tb, t)
    const m = await marks(tb)
    await tb.call('c07Set', { answer: { kind: A.ok, hold: true } })
    const pending = close(tb, t)
    assert.ok(await until(async () => (await tb.call('c07Held')) > 0, WAIT.untilMs, WAIT.pollMs), 'withdrawTask was called and is in flight')
    assert.deepEqual(await facts(tb, t), before, 'while core withdraws: still open, same version, the worker and the task Session bound')
    assert.deepEqual(await sessionOps(tb, m.bridge), [], 'no session op before core answered')
    assert.equal(await tb.call('c07Release'), 1)
    const out = await pending
    assert.equal(out.ok, true, 'the close succeeds: ' + json(out.raw))
    const call = await assertWithdrawnFirst(tb, t, m, label)
    assertCarried(out, call, label)
    const after = await tb.task(t.id)
    assert.deepEqual([after.status, after.version, after.sessions], [to, before.version + 1, []], 'closed once, unbound: ' + json(after))
  })
})

// ================================================================= C07-TB-2: every whole-task close asks core first (EP)
c07Row('C07-TB-2', 'every whole-task close', CLOSES.map(([label]) => label).join(', ') + ' of an own-Session task each call withdrawTask(taskId) once, while it is open and bound, answered before its worker\'s session_stop; the task closes; an answer that carries withdrawal carries core\'s', async (tb) => {
  await inputs(CLOSES, async (label, to, prepare, close) => {
    const t = await prepared(tb, prepare, label)
    await tb.quiet()
    const m = await marks(tb)
    const out = await close(tb, t)
    assert.equal(out.ok, true, 'the close succeeds: ' + json(out.raw))
    const call = await assertWithdrawnFirst(tb, t, m, label)
    assertCarried(out, call, label)
    const after = await tb.task(t.id)
    assert.deepEqual([after.status, after.sessions], [to, []], 'closed and unbound: ' + json(after))
  })
})

// ================================================================= C07-TB-3: core's answer (decision table)
const NOT_OK = Object.freeze([
  ['refused task-not-owned', { answer: { kind: A.refuse, code: C.coreCode.notOwned } }],
  ['refused operation-failed', { answer: { kind: A.refuse, code: C.coreCode.failed } }],
  ['{ok: false} without a code', { answer: { kind: A.refuse } }],
  ['rejects', { answer: { kind: A.reject, code: C.coreCode.rejected } }],
  ['throws synchronously', { answer: { kind: A.throw } }],
  ['resolves undefined', { answer: { kind: A.undefined } }],
  ['no taskCards member', { member: C.memberKind.absent }],
  ['taskCards without withdrawTask', { member: C.memberKind.noMethod }],
  ['withdrawTask not a function', { member: C.memberKind.notFunction }],
])
/** Refuses the close `close` of a fresh task with core switched to `set`; nothing happens; core ok again, the retry closes. */
async function refusedThenRetried(tb, [label, to, prepare, close], set) {
  const t = await prepared(tb, prepare, label)
  await tb.quiet()
  const before = await facts(tb, t)
  const m = await marks(tb)
  await tb.call('c07Set', set)
  let out
  try { out = await close(tb, t) } finally { await tb.call('c07Reset') }
  assert.deepEqual([out.ok, out.code], [false, C.unavailable], 'refused board-unavailable: ' + json(out.raw))
  await assertNothingHappened(tb, t, before, m, 'refused')
  const again = await marks(tb)
  const ok = await close(tb, t)
  assert.equal(ok.ok, true, 'the retry after core recovers closes: ' + json(ok.raw))
  const call = await assertWithdrawnFirst(tb, t, again, 'retry')
  assertCarried(ok, call, 'retry')
  assert.equal((await tb.task(t.id)).status, to)
}
c07Row('C07-TB-3', 'core not ok', 'taskboard_update → done of an own-Session task while core ' + NOT_OK.map(([l]) => l).join(' / ') + ': refused board-unavailable, nothing else happens (status, version, bindings, revision, no session op, no notice); once core answers ok the retry closes', async (tb) => {
  await inputs(NOT_OK, (label, set) => refusedThenRetried(tb, CLOSES[0], set))
})

c07Row('C07-TB-4', 'other closes refused', 'the owner\'s Drop, Approve of the final review and a Project deletion while core refuses task-not-owned: refused board-unavailable (the deletion leaves the task open with its worker), no session op; Drop and Approve close on the retry', async (tb) => {
  const refuse = { answer: { kind: A.refuse, code: C.coreCode.notOwned } }
  await inputs(CLOSES.slice(2, 4), async (...close) => refusedThenRetried(tb, close, refuse))
  const [label, , prepare, close] = CLOSES[4]
  const t = await prepared(tb, prepare, label)
  await tb.quiet()
  const before = await facts(tb, t)
  const m = await marks(tb)
  await tb.call('c07Set', refuse)
  let out
  try { out = await close(tb, t) } finally { await tb.call('c07Reset') }
  console.log('C07-TB-4 Project deletion answer while core refuses: ' + json(out.raw))
  assert.equal((await callsSince(tb, m)).some((c) => c.taskId === t.id), true, 'core was asked for the task')
  await tb.quiet()
  const now = await facts(tb, t)
  assert.deepEqual([now.status, now.bindings, now.own], [before.status, before.bindings, before.own], 'the task stays open with its worker and task Session: ' + json(now))
  assert.deepEqual(await sessionOps(tb, m.bridge, t.s), [], 'its worker was not stopped')
})

// ================================================================= C07-TB-5: no own Session
c07Row('C07-TB-5', 'no own Session', 'a task without its own Session: taskboard_update → done with no taskCards member, and the owner\'s Drop with core answering ok, never call withdrawTask and close as before (stop then release)', async (tb) => {
  await inputs([
    ['update → done, no member', { member: C.memberKind.absent }, async (t) => fromTool(await tb.tool(TOOL.update, { id: t.id, status: STATUS.done })), STATUS.done],
    ['Drop, core ok', {}, async (t) => fromRoute(await drop(tb, await bodyOf(tb, t.id))), STATUS.dropped],
  ], async (label, set, close, to) => {
    const t = await sessionless(tb, label)
    await tb.quiet()
    const m = await marks(tb)
    await tb.call('c07Set', set)
    let out
    try { out = await close(t) } finally { await tb.call('c07Reset') }
    assert.equal(out.ok, true, 'closes as before: ' + json(out.raw))
    await assertNotAsked(tb, m, label)
    assertStopThenRelease(await sessionOps(tb, m.bridge, t.s), t.s)
    const after = await tb.task(t.id)
    assert.deepEqual([after.status, after.sessions], [to, []], json(after))
  })
})

// ================================================================= C07-TB-6: step closes
c07Row('C07-TB-6', 'step closes', 'on an own-Session procedure task, a step done by taskboard_step (its session ended) and the owner\'s Approve of a step review never call withdrawTask; the task stays open', async (tb) => {
  const stepTask = await taskWith(tb, 'c07 step done', [['A'], ['B']])
  assert.equal(typeof (await tb.call('s04Bound', { taskId: stepTask })), 'string', 'precondition: own Session')
  const { s } = await staff(tb, stepTask, 'A')
  await tb.quiet()
  let m = await marks(tb)
  await stepOk(tb, stepTask, 'A', PROCEDURE.step.done)
  await tb.quiet()
  await assertNotAsked(tb, m, 'step done')
  assert.ok(!(await tb.task(stepTask)).sessions.some((x) => x.sessionId === s), 'precondition: the step\'s session ended')
  assert.equal((await tb.task(stepTask)).status, STATUS.inProgress, 'the task stays open')

  const reviewTask = await taskWith(tb, 'c07 step review', [[reviewStep('R')], ['B']])
  const { recordId } = await inReview(tb, reviewTask, 'R')
  await tb.quiet()
  m = await marks(tb)
  const r = await approve(tb, { taskId: reviewTask, expectedVersion: (await tb.task(reviewTask)).version, reviewId: recordId })
  assert.equal(r.status, ROUTE.status.ok, 'the step review is approved: ' + r.text)
  await tb.quiet()
  await assertNotAsked(tb, m, 'step review approved')
  assert.equal((await tb.task(reviewTask)).status, STATUS.inProgress, 'the task stays open')
})

// ================================================================= C07-TB-7: the close's own check refuses first
c07Row('C07-TB-7', 'own check refuses', 'a close its own check refuses - Drop of a dropped task, Drop with a stale version, taskboard_update awaiting_review → done, Approve with a stale version - never calls withdrawTask', async (tb) => {
  const closed = await closedTask(tb, 'c07 already dropped', STATUS.dropped)
  const open = await ownTask(tb, 'c07 stale drop')
  const review = await ownTask(tb, 'c07 review not done')
  await tb.ok(TOOL.update, statusChange(review.id, STATUS.awaitingReview))
  await tb.quiet()
  await inputs([
    ['Drop of a dropped task', async () => refusedRoute(await drop(tb, await bodyOf(tb, closed)), ROUTE.status.conflict, CODE.notAllowed)],
    ['Drop with a stale version', async () => refusedRoute(await drop(tb, await bodyOf(tb, open.id, { expectedVersion: (await tb.task(open.id)).version + 1 })), ROUTE.status.conflict, CODE.stale)],
    ['update awaiting_review → done', async () => {
      const out = await tb.tool(TOOL.update, { id: review.id, status: STATUS.done })
      assert.deepEqual([out?.ok, out?.code], [false, CODE.notAllowed], json(out))
    }],
    ['Approve with a stale version', async () => refusedRoute(await approve(tb, await approveBodyOf(tb, review.id, { expectedVersion: (await tb.task(review.id)).version + 1 })), ROUTE.status.conflict, CODE.stale)],
  ], async (label, attempt) => {
    const m = await marks(tb)
    await attempt()
    await assertNotAsked(tb, m, label)
  })
  assert.equal((await tb.task(open.id)).status, STATUS.inProgress)
})
