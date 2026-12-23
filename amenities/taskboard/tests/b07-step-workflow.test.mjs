/**
 * B07 "Each workflow step attaches the correct work session and advances progress" (split task B07), the task
 * board's system rows, written from the handoff requirements only (black box: no new implementation read; src/ was
 * not read for expectations). Real DSH world + this package's real service/store/procedure/taskPort/taskEntries and
 * core's taskTools guard (restated by ./system/task-tools.mjs in the fake core); only the external core/connector
 * and taskSessions host are fakes recording their calls (./b07/fake-core-b07.mjs, ./b07/ext.mjs).
 *
 * B07-1: a two-stage task A (one step per stage, its own taskSessionId created by add handoff, a note and a task
 *   Session history marker as baseline): the real start check before the connector start, then port.attach, binds
 *   only the first work session to step 1; task-role taskboard_step done completes step 1 (same result shape as
 *   main's step tool), stops and releases the old work session (closed end reason), advances the stage, keeps the
 *   same taskSessionId, creates no second task session, replaces no task, invokes no compaction and keeps history and
 *   activity continuous. Starting step 2 binds only the new work session to step 2; completing it verifies the final
 *   card/board/stored state.
 * B07-2-START: omitted stepId (STEP_REQUIRED), a later stage's step (STEP_NOT_OPEN), another task's step (STEP_NOT_FOUND),
 *   a previous stage's step after advancing (STEP_NOT_OPEN) and an already occupied current step
 *   (STEP_ALREADY_STAFFED) all refuse at taskPort.check before any connector start: zero connector bridge calls,
 *   zero new bindings, board unchanged.
 * B07-2-RACE: check passed for step 1, another start staffs step 1 before attach; the late port.attach is refused
 *   STEP_ALREADY_STAFFED with no new binding, no board write and no connector stop/release side effect.
 * B07-2-TOOL: the restricted task-role taskboard_step is declared only in a task Session's scope behind core's
 *   guard and taskEntries guard with {taskId, stepId, action, expectedVersion?, review?, note?, block?} and no
 *   stages; another task's taskId and a missing taskId are refused by the guard, another task's stepId by STEP_NOT_FOUND,
 *   stages by invalid-input and action revise by invalid-input, all with nothing changed. Main keeps its own
 *   taskboard_step (with stages, revise) and the same result shape.
 * B07-2-REVIEW: the restricted task-role step tool never bypasses the owner's step review: skip of an in_progress
 *   review step, skip/redo of a step awaiting review, redo of an earlier non-review step while a current-stage step
 *   awaits review, and redo of an approved review step or an earlier step that would rewind it are all refused
 *   OWNER_REVIEW_REQUIRED field stepId with nothing written and no close/stop side effect.
 * B07-2-STEP-BLOCK: task-role step block refuses main's projected userFeedback hook invalid-input block.hook; accepts
 *   a linked {cardId, questionId} hook only when core taskCards.isOpen (asked for the task's own Session) accepts it,
 *   storing hook {kind:userFeedback, requestId:<block id>, card}; a step with a pending owner userFeedback hook
 *   (linked or main's projected one) refuses task-role step block OWNER_QUESTION_PENDING field taskId, nothing changed.
 * B07-2-PARALLEL: with two current-stage steps staffed by running work sessions, task-role done of one stops/releases
 *   only its worker and ends only its binding closed; the sibling worker and binding stay active/running, the task
 *   Session and task stay, the sibling remains current in_progress, no task is added and no compaction is invoked.
 */
import assert from 'node:assert/strict'
import path from 'node:path'
import { after } from 'node:test'
import { bootWorld, newHome, removeHome } from 'fishball-test-helpers/dsh-world'
import { inputs, row, sessionOf } from './system/cases.mjs'
import {
  AUTHORED, CLOSE_END, FAKE_CORE, FIXTURE, OWNER, PROCEDURE as PROC, ROUTE, STATUS, SUBJECT, TARGET, TOOL, TOOLS, unique,
} from './system/constants.mjs'
import { bodyOf, reviewStep, stepsOf } from './system/procedures.mjs'
import { approve, assertStopThenRelease, sessionOps } from './system/owner.mjs'
import { Taskboard, json } from './system/world.mjs'
import { WORK_BRIEF } from './work-brief.mjs'

const STEP = Object.freeze(PROC.step)
const P = Object.freeze(PROC.status)
const CODE = Object.freeze(PROC.code)
const STEP_FIELD = 'stepId'
const RESULT_KEYS = Object.freeze(['ok', 'revision', 'sessions', 'task'])
const OWNER_REVIEW = Object.freeze({ code: 'OWNER_REVIEW_REQUIRED', field: STEP_FIELD })
const OWNER_QUESTION_PENDING = Object.freeze({ code: 'OWNER_QUESTION_PENDING', field: 'taskId' })
const OWN_TOOLS = Object.freeze(['taskboard_read_own', 'taskboard_block_own', 'taskboard_submit_own', 'taskboard_watch_own', 'taskboard_append_own', 'taskboard_report_own', 'taskboard_ask_project', 'taskboard_give_up_own', 'taskboard_step'])
/** Test data and harness switches only. */
const DATA = Object.freeze({
  worldEnv: Object.freeze({ [FAKE_CORE.taskRolesEnv]: '1' }),
  historyMarker: 'fbtest-b07-history-' + unique(),
  secondMarker: 'fbtest-b07-history-second-' + unique(),
  note: 'fbtest-b07 task history marker ' + unique(),
  procedure: Object.freeze([['Draft'], ['Final']]),
  otherProcedure: Object.freeze([['Other'], ['Later']]),
})

function b07World(label) {
  let world
  let home
  after(async () => { await world?.then((t) => t.w.stop()).catch(() => {}); removeHome(home, label) })
  return () => (world ??= (async () => {
    home = newHome(label)
    const options = {
      packages: [SUBJECT.dir],
      env: DATA.worldEnv,
      extension: path.join(import.meta.dirname, 'b07', 'ext.mjs'),
      overlay: [
        { insert: [{ id: FAKE_CORE.row, name: path.join(import.meta.dirname, 'b07', 'fake-core-b07.mjs') }] },
        { id: SUBJECT.name, config: { taskSessions: true } },
      ],
    }
    const tb = new Taskboard(await bootWorld(home, options))
    await tb.startManager()
    return tb
  })())
}
const world = b07World('tb-b07-step-workflow')

// ---------------------------------------------------------------------------------------------- shared helpers

const refusalOf = (out) => ({ ok: out?.ok, code: out?.code, field: out?.field })
const stepOf = (card, name) => {
  const found = stepsOf(card)[name]
  assert.ok(found, 'step ' + name + ' reads back: ' + json(card?.procedure))
  return found
}
const bindingOf = async (tb, bindingId) => (await tb.storedBindings()).find((b) => b.bindingId === bindingId)
const storedTask = async (tb, id) => (await tb.storedBoard())?.tasks.find((task) => task.id === id)
const taskSessionInStore = async (tb, id) => (await storedTask(tb, id))?.taskSessionId ?? null
const sessionIdsOf = (task) => (task.sessions ?? []).map((s) => s.sessionId)
/** One session as the connector lists it on target a. */
const listed = (sessionId, running = true) => ({ sessionId, title: FIXTURE.remoteTitle, running, runningSubagents: 0, pendingInteraction: false })
const setListed = (tb, sessions, running = true) => tb.call('coreSessions', {
  targetId: TARGET.a.targetId,
  sessions: sessions.map((s) => (typeof s === 'string' ? listed(s, running) : s)),
})
/** An add of one card with a procedure, answering its created entry (with the handoff result). */
async function addProcedure(tb, label, spec) {
  const out = await tb.ok(TOOL.add, { tasks: [{ ...WORK_BRIEF, title: FIXTURE.title(label), status: STATUS.inProgress, procedure: bodyOf(label, spec) }] })
  return out.created[0]
}
const historyOf = (tb, sessionId) => tb.call('b07History', { sessionId })
const compactionOf = (tb, sessionId) => tb.call('aux', { sessionId, purpose: 'compaction' })
function assertHistoryKeeps(earlier, later, label) {
  assert.ok(later.count >= earlier.count, label + ': history did not shrink')
  assert.deepEqual(later.types.slice(0, earlier.count), earlier.types, label + ': earlier events stay in order')
  for (const text of earlier.userTexts) assert.ok(later.userTexts.some((x) => x.includes(text)), label + ': earlier user text kept')
}
const activityKey = (entry) => json(entry)
function assertActivityKeeps(earlier, later, label) {
  const pool = later.map(activityKey)
  for (const entry of earlier) {
    const at = pool.indexOf(activityKey(entry))
    assert.ok(at >= 0, label + ': activity entry kept: ' + json(entry))
    pool.splice(at, 1)
  }
}

/**
 * Core's start request: taskPort.check BEFORE the connector starts the session; only when the check answers ok does
 * the test's connector start/list `workerId` and core call taskPort.attach on that target epoch. Records the bridge
 * count right after the check so a refusal proves zero connector calls.
 */
async function startAttempt(tb, { taskId, stepId, workerId }) {
  const bridgeBefore = await tb.call('coreBridgeCount')
  const args = { taskId, ...(stepId === undefined ? {} : { stepId }) }
  const check = await tb.call('b07PortCheck', { args })
  const bridgeAfterCheck = await tb.call('coreBridgeCount')
  if (check?.ok !== true) return { check, connectorStarted: false, attach: null, bridgeBefore, bridgeAfterCheck }
  await setListed(tb, [workerId])
  const attach = await tb.call('b07PortAttach', {
    args: { ...args, targetId: TARGET.a.targetId, endpointEpoch: TARGET.a.endpointEpoch, sessionId: workerId },
  })
  return { check, connectorStarted: true, attach, bridgeBefore, bridgeAfterCheck }
}

/** The task-role tool definition in taskSession's own scope. */
const ownStep = (tb, taskSession, args) => tb.call('tool', { sessionId: taskSession, name: TOOL.step, args })
/** The board state a refusal must not change. */
async function boardSnapshot(tb) {
  return {
    revision: (await tb.read()).revision,
    stored: json(await tb.storedBoard()),
    bindings: json(await tb.storedBindings()),
    bridge: await tb.call('coreBridgeCount'),
    creates: (await tb.call('b07TaskSessions')).length,
  }
}
function assertSnapshotUnchanged(before, after, label) {
  assert.equal(after.revision, before.revision, label + ': no revision')
  assert.equal(after.stored, before.stored, label + ': stored board unchanged')
  assert.equal(after.bindings, before.bindings, label + ': bindings unchanged')
  assert.equal(after.creates, before.creates, label + ': task Session count unchanged')
  assert.equal(after.bridge, before.bridge, label + ': no connector call')
}
/** A task-role taskboard_step call refused {code, field}, changing nothing and stopping/releasing nothing. */
async function refusedTaskStep(tb, label, { sessionId, args, code, field }) {
  const before = await boardSnapshot(tb)
  const out = await ownStep(tb, sessionId, args)
  assert.equal(out.missing, undefined, label + ': taskboard_step is mounted in the task Session')
  assert.equal(out.threw, undefined, label + ': returns a refusal value, never throws: ' + json(out.threw))
  const expected = { ok: false, code, ...(field === undefined ? {} : { field }) }
  const got = { ok: out.value?.ok, code: out.value?.code, ...(field === undefined ? {} : { field: out.value?.field }) }
  assert.deepEqual(got, expected, label + ': ' + json(out.value))
  const after = await boardSnapshot(tb)
  assertSnapshotUnchanged(before, after, label)
  assert.deepEqual(await sessionOps(tb, before.bridge), [], label + ': no stop/release side effect')
  return out.value
}

// ============================================================================================= B07-1

row(world, 'B07-1', 'two steps, task-role step, continuity', 'a two-stage task with its own task Session: start step 1 (check then attach) binds only that work session; restricted task-role taskboard_step done completes it, stops/releases/detaches the old session (closed), advances the stage and keeps taskSessionId, task, task-session count, history/activity and no compaction; step 2 binds only its new work session; final completion and card/board/stored state verified', async (tb) => {
  await setListed(tb, [])
  const created = await addProcedure(tb, 'b07 two-stage', DATA.procedure)
  const A = created.id
  const handoff = created.handoff
  assert.equal(handoff?.ok, true, 'add handoff creates the task Session: ' + json(created))
  const taskSession = handoff.taskSessionId
  assert.ok(typeof taskSession === 'string' && taskSession.length > 0, 'a task Session id: ' + json(handoff))
  assert.equal(await tb.call('b07TaskSessionOf', { taskId: A }), taskSession, 'the board port binds the handoff Session')
  assert.equal(await taskSessionInStore(tb, A), taskSession, 'the stored card carries that taskSessionId')
  const createsBefore = (await tb.call('b07TaskSessions')).length
  assert.equal(createsBefore, 1)

  // Seed the board history marker and the task Session history marker/baseline.
  await tb.ok(TOOL.update, { id: A, note: DATA.note })
  await tb.call('turn', { sessionId: taskSession, text: DATA.historyMarker })
  const baseline = await historyOf(tb, taskSession)
  assert.ok(baseline.userTexts.some((text) => text.includes(DATA.historyMarker)), 'precondition: the marker is in the task Session history')
  const noteAfterSeed = (await tb.task(A)).note
  assert.equal(noteAfterSeed, DATA.note, 'the note marker is stored')
  const baseActivity = (await tb.task(A)).activity ?? []
  const idsBefore = (await tb.read()).tasks.map((t) => t.id)

  // The restricted task-role step tool is mounted in this task Session's scope; no main management tool is.
  const visible = await tb.call('visibleTools', { sessionId: taskSession, names: TOOLS })
  assert.deepEqual(visible, Object.fromEntries(TOOLS.map((n) => [n, n === TOOL.step])), 'task Session scope sees just its own taskboard_step among the main tool names: ' + json(visible))

  // ---- start step 1: check before connector start, then attach
  const card0 = await tb.task(A)
  const step1 = stepOf(card0, 'Draft').id
  const step2 = stepOf(card0, 'Final').id
  assert.deepEqual([card0.procedure.stage, stepOf(card0, 'Draft').status, stepOf(card0, 'Final').status], [0, P.inProgress, P.pending], 'precondition: stage 1 open, stage 2 pending')
  const worker1 = FIXTURE.remoteSession()
  const first = await startAttempt(tb, { taskId: A, stepId: step1, workerId: worker1 })
  assert.deepEqual(first.check, { ok: true }, 'check passes before the connector start: ' + json(first.check))
  assert.equal(first.bridgeBefore, first.bridgeAfterCheck, 'the check makes no connector call')
  assert.equal(first.connectorStarted, true)
  assert.equal(first.attach?.ok, true, 'attach binds the started work session: ' + json(first.attach))
  const binding1 = first.attach.bindingId

  const card1 = await tb.task(A)
  assert.equal(card1.procedure.stage, 0)
  assert.deepEqual(card1.sessions.map((s) => [s.bindingId, s.sessionId, s.stepId, s.state]), [[binding1, worker1, step1, 'running']], 'only that work session bound, to step 1')
  assert.deepEqual([stepOf(card1, 'Draft').status, stepOf(card1, 'Draft').sessions], [P.inProgress, [binding1]])
  assert.deepEqual([stepOf(card1, 'Final').status, stepOf(card1, 'Final').sessions, stepOf(card1, 'Final').workers ?? []], [P.pending, [], []])
  let stored1 = await bindingOf(tb, binding1)
  assert.deepEqual([stored1.taskId, stored1.sessionId, stored1.targetId, stored1.endpointEpoch, stored1.stepId, stored1.endedAt, stored1.endReason], [A, worker1, TARGET.a.targetId, TARGET.a.endpointEpoch, step1, null, null])
  assert.equal(typeof stored1.attachedAt, 'number')
  assert.equal(await taskSessionInStore(tb, A), taskSession)
  assert.deepEqual(await tb.storedBindings().then((all) => all.filter((b) => b.taskId === A).map((b) => b.bindingId)), [binding1], 'exactly one binding for A')

  // ---- complete step 1 through the restricted task-role tool
  const stopMark1 = await tb.call('coreBridgeCount')
  const stepCall1 = await ownStep(tb, taskSession, { taskId: A, stepId: step1, action: STEP.done })
  assert.equal(stepCall1.missing, undefined, 'the task Session scope has taskboard_step')
  assert.equal(stepCall1.threw, undefined, 'taskboard_step returns, never throws: ' + json(stepCall1.threw))
  const result1 = stepCall1.value
  assert.equal(result1?.ok, true, json(result1))
  assert.deepEqual(Object.keys(result1).sort(), [...RESULT_KEYS].sort(), 'same step result shape as main: ' + json(Object.keys(result1)))
  assert.equal(result1.task.id, A, 'task is the card view')
  assert.deepEqual([result1.task.procedure.stage, stepOf(result1.task, 'Draft').status, stepOf(result1.task, 'Final').status], [1, P.done, P.inProgress])
  assert.deepEqual(result1.task.sessions, [])
  const closedEntry = result1.sessions.find((s) => s.sessionId === worker1)
  assert.deepEqual(closedEntry && [closedEntry.bindingId, closedEntry.outcome, closedEntry.targetId], [binding1, OWNER.outcome.released, TARGET.a.targetId], 'close result reports the released worker: ' + json(result1.sessions))
  assertStopThenRelease(await sessionOps(tb, stopMark1, worker1), worker1)
  const ended1 = await tb.endedBinding(binding1)
  assert.equal(ended1.endReason, CLOSE_END.closed, 'the old binding ended closed')
  assert.ok(ended1.endedAt >= ended1.attachedAt, 'binding end after its start')

  const cardAfter1 = await tb.task(A)
  assert.equal(cardAfter1.status, STATUS.inProgress)
  assert.equal(cardAfter1.procedure.stage, 1)
  assert.equal(cardAfter1.procedure.complete, false)
  assert.deepEqual(sessionIdsOf(cardAfter1), [], 'no active worker after step 1')
  const doneStep1 = stepOf(cardAfter1, 'Draft')
  const openStep2 = stepOf(cardAfter1, 'Final')
  assert.deepEqual([doneStep1.status, doneStep1.sessions], [P.done, []])
  assert.ok(Array.isArray(doneStep1.workers) && doneStep1.workers.includes(worker1), 'step 1 keeps its worker history: ' + json(doneStep1))
  assert.ok(Number.isInteger(doneStep1.run) && doneStep1.run >= 1, 'step 1 run count: ' + json(doneStep1))
  assert.deepEqual([openStep2.status, openStep2.sessions, openStep2.workers ?? []], [P.inProgress, [], []])
  assert.ok(Number.isInteger(openStep2.run) && openStep2.run >= 1, 'step 2 run count: ' + json(openStep2))

  // No new task Session, no replaced/extra task, no compaction; history and activity stay continuous.
  assert.equal((await tb.call('b07TaskSessions')).length, createsBefore, 'no new task Session created by completing a step')
  assert.equal(await tb.call('b07TaskSessionOf', { taskId: A }), taskSession)
  assert.equal(await taskSessionInStore(tb, A), taskSession)
  assert.deepEqual((await tb.read()).tasks.map((t) => t.id), idsBefore, 'no replaced or extra task')
  assert.equal((await tb.task(A)).note, DATA.note)
  const historyAfter1 = await historyOf(tb, taskSession)
  assertHistoryKeeps(baseline, historyAfter1, 'after step 1')
  assert.ok(historyAfter1.userTexts.some((text) => text.includes(DATA.historyMarker)), 'history marker still in the same Session')
  assert.deepEqual(await compactionOf(tb, taskSession), [], 'no compaction was invoked for the task Session')
  const activityAfter1 = (await tb.task(A)).activity ?? []
  assertActivityKeeps(baseActivity, activityAfter1, 'after step 1')

  // The same task Session still takes an ordinary turn after step 1 (history continues in it).
  await tb.call('turn', { sessionId: taskSession, text: DATA.secondMarker })
  const historyAfterTurn = await historyOf(tb, taskSession)
  assertHistoryKeeps(baseline, historyAfterTurn, 'after the second task-Session turn')
  assert.ok(historyAfterTurn.userTexts.some((text) => text.includes(DATA.historyMarker)) && historyAfterTurn.userTexts.some((text) => text.includes(DATA.secondMarker)), 'both markers in the same Session history')
  assert.ok(historyAfterTurn.count >= historyAfter1.count, 'history only grows')

  // ---- start step 2 on the new stage: only the new work session binds to step 2
  const worker2 = FIXTURE.remoteSession()
  const second = await startAttempt(tb, { taskId: A, stepId: step2, workerId: worker2 })
  assert.deepEqual(second.check, { ok: true }, 'check of the now-current step 2: ' + json(second.check))
  assert.equal(second.bridgeBefore, second.bridgeAfterCheck, 'the check makes no connector call')
  assert.equal(second.attach?.ok, true, 'step 2 attach: ' + json(second.attach))
  const binding2 = second.attach.bindingId
  assert.notEqual(binding2, binding1)

  const card2 = await tb.task(A)
  const board2 = (await tb.board()).tasks.find((t) => t.id === A)
  assert.ok(board2, 'the board route lists A')
  for (const [where, view] of [['read card', card2], ['board', board2]]) {
    assert.equal(view.procedure.stage, 1, where + ': stage index')
    const [d, f] = [stepOf(view, 'Draft'), stepOf(view, 'Final')]
    assert.deepEqual([d.status, d.sessions, d.workers ?? []], [P.done, [], d.workers ?? []], where + ': step 1 stays done with no active session')
    assert.ok(d.workers.includes(worker1), where + ': step 1 worker history')
    assert.deepEqual([f.status, f.sessions], [P.inProgress, [binding2]], where + ': only step 2 holds the new binding')
    assert.ok(f.workers.includes(worker2), where + ': step 2 workers')
    assert.ok(!f.workers.includes(worker1), where + ': old worker is not on step 2')
    assert.deepEqual(view.sessions.map((s) => [s.bindingId, s.sessionId, s.stepId, s.state]), [[binding2, worker2, step2, 'running']], where + ': only the new active binding')
  }
  const storedOld = await bindingOf(tb, binding1)
  assert.ok(storedOld.endedAt && storedOld.endReason === CLOSE_END.closed, 'old binding stays inactive/closed: ' + json(storedOld))
  const storedNew = await bindingOf(tb, binding2)
  assert.deepEqual([storedNew.taskId, storedNew.sessionId, storedNew.targetId, storedNew.endpointEpoch, storedNew.stepId, storedNew.endedAt, storedNew.endReason], [A, worker2, TARGET.a.targetId, TARGET.a.endpointEpoch, step2, null, null])
  assert.equal(typeof storedNew.attachedAt, 'number')
  assert.equal(await taskSessionInStore(tb, A), taskSession, 'taskSessionId unchanged across the next step')
  assert.equal((await tb.call('b07TaskSessions')).length, createsBefore, 'starting step 2 creates no task Session')
  assert.deepEqual(await compactionOf(tb, taskSession), [], 'still no compaction')

  // ---- complete step 2 (last step) and verify the final state
  const stopMark2 = await tb.call('coreBridgeCount')
  const stepCall2 = await ownStep(tb, taskSession, { taskId: A, stepId: step2, action: STEP.done })
  assert.equal(stepCall2.threw, undefined, 'taskboard_step done step 2: ' + json(stepCall2.threw))
  const result2 = stepCall2.value
  assert.equal(result2?.ok, true, json(result2))
  assert.deepEqual(Object.keys(result2).sort(), [...RESULT_KEYS].sort())
  assert.equal(result2.task.id, A)
  assert.equal(result2.task.procedure.complete, true, 'procedure complete: ' + json(result2.task.procedure))
  assert.equal(result2.task.procedure.stage, DATA.procedure.length, 'the completed procedure stands past its last stage')
  assert.equal(result2.task.status, STATUS.inProgress, 'final step done without a review leaves it in_progress complete (existing rule)')
  assert.deepEqual(result2.task.sessions, [])
  const finalEntry = result2.sessions.find((s) => s.sessionId === worker2)
  assert.deepEqual(finalEntry && [finalEntry.bindingId, finalEntry.outcome], [binding2, OWNER.outcome.released])
  assertStopThenRelease(await sessionOps(tb, stopMark2, worker2), worker2)
  const ended2 = await tb.endedBinding(binding2)
  assert.equal(ended2.endReason, CLOSE_END.closed)
  assert.ok(ended2.endedAt >= ended2.attachedAt)

  const finalCard = await tb.task(A)
  const finalBoard = (await tb.board()).tasks.find((t) => t.id === A)
  for (const [where, view] of [['final read card', finalCard], ['final board', finalBoard]]) {
    assert.deepEqual([view.status, view.procedure.stage, view.procedure.complete], [STATUS.inProgress, DATA.procedure.length, true], where + ': final card')
    assert.deepEqual(sessionIdsOf(view), [], where + ': no active worker')
    for (const [name, worker] of [['Draft', worker1], ['Final', worker2]]) {
      const s = stepOf(view, name)
      assert.deepEqual([s.status, s.sessions], [P.done, []], where + ': step ' + name)
      assert.ok(Array.isArray(s.workers) && s.workers.includes(worker), where + ': step ' + name + ' keeps its worker')
      assert.ok(Number.isInteger(s.run) && s.run >= 1, where + ': step ' + name + ' run')
    }
  }
  const allBindings = (await tb.storedBindings()).filter((b) => b.taskId === A)
  assert.deepEqual(allBindings.map((b) => [b.bindingId, b.endReason, b.endedAt !== null]).sort(), [[binding1, CLOSE_END.closed, true], [binding2, CLOSE_END.closed, true]].sort(), 'both bindings ended closed: ' + json(allBindings))
  assert.equal(await taskSessionInStore(tb, A), taskSession)
  assert.equal((await tb.task(A)).note, DATA.note)
  assert.deepEqual((await tb.read()).tasks.map((t) => t.id), idsBefore, 'still no replaced or extra task')
  assert.equal((await tb.call('b07TaskSessions')).length, createsBefore, 'no new task Session')
  assert.equal(await tb.call('b07TaskSessionOf', { taskId: A }), taskSession)
  const finalHistory = await historyOf(tb, taskSession)
  assertHistoryKeeps(baseline, finalHistory, 'final')
  assert.ok(finalHistory.userTexts.some((text) => text.includes(DATA.historyMarker)) && finalHistory.userTexts.some((text) => text.includes(DATA.secondMarker)), 'history remains continuous across both steps')
  assert.deepEqual(await compactionOf(tb, taskSession), [], 'no compaction invoked anywhere in the workflow')
  const finalActivity = finalCard.activity ?? []
  assertActivityKeeps(baseActivity, finalActivity, 'final baseline')
  assertActivityKeeps(activityAfter1, finalActivity, 'final keeps step 1 activity')
  assert.ok(finalActivity.length > activityAfter1.length, 'activity grew with step 2')
  await setListed(tb, [])
})

// ============================================================================================= B07-2: start check

row(world, 'B07-2-START', 'refused starts before the connector', 'omitted stepId (STEP_REQUIRED), a later-stage step (STEP_NOT_OPEN), another task B\'s step (STEP_NOT_FOUND), a previous-stage step after advancing (STEP_NOT_OPEN) and an already occupied current step (STEP_ALREADY_STAFFED) are all refused at taskPort.check before any connector start: zero connector bridge calls, zero new bindings, stored board and revision unchanged', async (tb) => {
  await setListed(tb, [])
  const A = (await addProcedure(tb, 'b07 start A', DATA.procedure)).id
  const B = (await addProcedure(tb, 'b07 start B', DATA.otherProcedure)).id
  const stepA1 = stepOf(await tb.task(A), 'Draft').id
  const stepA2 = stepOf(await tb.task(A), 'Final').id
  const stepB1 = stepOf(await tb.task(B), 'Other').id
  assert.notEqual(stepA1, stepB1)
  await tb.quiet()

  async function refusedStart(label, { taskId, stepId, code }) {
    const before = {
      revision: (await tb.read()).revision,
      stored: json(await tb.storedBoard()),
      bindings: json(await tb.storedBindings()),
      bridge: await tb.call('coreBridgeCount'),
      creates: (await tb.call('b07TaskSessions')).length,
    }
    const candidate = FIXTURE.remoteSession()
    const attempt = await startAttempt(tb, { taskId, stepId, workerId: candidate })
    assert.equal(attempt.connectorStarted, false, label + ': no connector start after a refused check')
    assert.deepEqual(refusalOf(attempt.check), { ok: false, code, field: STEP_FIELD }, label + ': ' + json(attempt.check))
    assert.equal(attempt.bridgeBefore, attempt.bridgeAfterCheck, label + ': the refused check made no connector call')
    assert.equal(await tb.call('coreBridgeCount'), before.bridge, label + ': zero connector calls')
    assert.equal((await tb.read()).revision, before.revision, label + ': no board revision')
    assert.equal(json(await tb.storedBoard()), before.stored, label + ': stored board unchanged')
    assert.equal(json(await tb.storedBindings()), before.bindings, label + ': no new binding')
    assert.equal((await tb.call('b07TaskSessions')).length, before.creates, label + ': no task Session change')
    assert.equal((await tb.storedBindings()).filter((b) => b.sessionId === candidate).length, 0, label + ': candidate never bound')
  }

  // omitted stepId (absent key)
  await refusedStart('omitted stepId', { taskId: A, stepId: undefined, code: CODE.stepRequired })
  // future stage's step before advancing
  await refusedStart('later-stage step', { taskId: A, stepId: stepA2, code: CODE.stepNotOpen })
  // another task's step
  await refusedStart('another task\'s step', { taskId: A, stepId: stepB1, code: CODE.stepNotFound })

  // Advance A to stage 2 with a valid start of step 1 and main's step done (no new feature needed for this setup).
  const worker1 = FIXTURE.remoteSession()
  const started1 = await startAttempt(tb, { taskId: A, stepId: stepA1, workerId: worker1 })
  assert.deepEqual(started1.check, { ok: true })
  assert.equal(started1.attach?.ok, true, json(started1.attach))
  const done1 = await tb.tool(TOOL.step, { taskId: A, stepId: stepA1, action: STEP.done })
  assert.equal(done1?.ok, true, 'precondition: step 1 completed to advance the stage: ' + json(done1))
  assert.equal((await tb.task(A)).procedure.stage, 1)
  await setListed(tb, [])
  await tb.quiet()

  // previous stage's step after advancing
  await refusedStart('previous-stage step after advancing', { taskId: A, stepId: stepA1, code: CODE.stepNotOpen })

  // Occupy the now-current step 2 with a valid start, then request a second start for it.
  const worker2 = FIXTURE.remoteSession()
  const started2 = await startAttempt(tb, { taskId: A, stepId: stepA2, workerId: worker2 })
  assert.deepEqual(started2.check, { ok: true })
  assert.equal(started2.attach?.ok, true, json(started2.attach))
  await tb.quiet()
  await refusedStart('already-occupied current step', { taskId: A, stepId: stepA2, code: CODE.alreadyStaffed })
  assert.equal(sessionOf(await tb.task(A), worker2)?.stepId, stepA2, 'the occupied worker stays bound to step 2')
  await setListed(tb, [])
})

// ============================================================================================= B07-2: commit race

row(world, 'B07-2-RACE', 'commit-time revalidation', 'check passes for step 1, another start staffs step 1 before the late attach commits: port.attach refuses the late worker STEP_ALREADY_STAFFED (field stepId) with zero new binding, no board/revision change and no stop/release connector side effect; the winner binding remains the only one', async (tb) => {
  await setListed(tb, [])
  const A = (await addProcedure(tb, 'b07 race', DATA.procedure)).id
  const step1 = stepOf(await tb.task(A), 'Draft').id
  const winner = FIXTURE.remoteSession()
  const late = FIXTURE.remoteSession()
  await setListed(tb, [winner, late])

  const check = await tb.call('b07PortCheck', { args: { taskId: A, stepId: step1 } })
  assert.deepEqual(check, { ok: true }, 'precondition: check passes for the unoccupied step: ' + json(check))
  const won = await tb.call('b07PortAttach', { args: { taskId: A, stepId: step1, targetId: TARGET.a.targetId, endpointEpoch: TARGET.a.endpointEpoch, sessionId: winner } })
  assert.equal(won?.ok, true, 'precondition: the winner start attached: ' + json(won))
  const winnerBinding = won.bindingId
  await tb.quiet()

  const before = {
    revision: (await tb.read()).revision,
    stored: json(await tb.storedBoard()),
    bindings: json(await tb.storedBindings()),
    bridge: (await tb.call('coreBridgeCount')),
    creates: (await tb.call('b07TaskSessions')).length,
  }
  const lateOut = await tb.call('b07PortAttach', { args: { taskId: A, stepId: step1, targetId: TARGET.a.targetId, endpointEpoch: TARGET.a.endpointEpoch, sessionId: late } })
  assert.deepEqual(refusalOf(lateOut), { ok: false, code: CODE.alreadyStaffed, field: STEP_FIELD }, 'late attach refused after the step was occupied: ' + json(lateOut))
  assert.equal((await tb.read()).revision, before.revision, 'no board revision')
  assert.equal(json(await tb.storedBoard()), before.stored, 'stored board unchanged')
  assert.equal(json(await tb.storedBindings()), before.bindings, 'no new binding')
  assert.deepEqual(await sessionOps(tb, before.bridge), [], 'no stop/release connector side effect')
  assert.equal((await tb.call('b07TaskSessions')).length, before.creates, 'no task Session change')
  const card = await tb.task(A)
  assert.deepEqual(card.sessions.map((s) => [s.bindingId, s.sessionId, s.stepId]), [[winnerBinding, winner, step1]], 'the winner remains the only binding')
  assert.deepEqual(stepOf(card, 'Draft').sessions, [winnerBinding])
  assert.equal((await tb.storedBindings()).filter((b) => b.sessionId === late).length, 0, 'the late worker never binds')
  await setListed(tb, [])
})

// ============================================================================================= B07-2: task-role misuse

row(world, 'B07-2-TOOL', 'restricted task-role taskboard_step', 'the task Session declares taskboard_step {taskId, stepId, action, expectedVersion?, review?, note?, block?} and no stages, only in a task scope; another task\'s taskId and a missing taskId are refused by core\'s guard, another task\'s stepId STEP_NOT_FOUND, stages invalid-input and action revise invalid-input, every refusal changing nothing; main keeps its own taskboard_step with stages/revise and the same result shape', async (tb) => {
  await setListed(tb, [])
  const createdA = await addProcedure(tb, 'b07 tool A', DATA.procedure)
  const createdB = await addProcedure(tb, 'b07 tool B', DATA.otherProcedure)
  const A = createdA.id
  const B = createdB.id
  const sessionA = createdA.handoff.taskSessionId
  const sessionB = createdB.handoff.taskSessionId
  assert.ok(sessionA && sessionB)
  const cardA = await tb.task(A)
  const cardB = await tb.task(B)
  const stepA = stepOf(cardA, 'Draft').id
  const stepB = stepOf(cardB, 'Other').id

  // Declaration and scope inventory: only the task Session's own step tool shares main's name.
  const params = await tb.call('toolParameters', { sessionId: sessionA, name: TOOL.step })
  assert.ok(params?.properties, 'task-role taskboard_step parameters: ' + json(params))
  assert.equal(params.properties.taskId?.type, 'string', 'taskId is declared by the guard: ' + json(params))
  assert.ok(params.required?.includes('taskId'), 'taskId is required: ' + json(params.required))
  for (const field of ['stepId', 'action', 'expectedVersion', 'review', 'note', 'block']) assert.ok(Object.hasOwn(params.properties, field), 'declares ' + field + ': ' + json(params.properties))
  assert.ok(!Object.hasOwn(params.properties, 'stages'), 'task-role step tool must not accept stages: ' + json(Object.keys(params.properties)))
  const taskVisible = await tb.call('visibleTools', { sessionId: sessionA, names: [...new Set([...TOOLS, ...OWN_TOOLS])] })
  const taskExpected = Object.fromEntries([...new Set([...TOOLS, ...OWN_TOOLS])].map((n) => [n, OWN_TOOLS.includes(n)]))
  assert.deepEqual(taskVisible, taskExpected, 'task Session scope: the own tools only (own append, own report and taskboard_step included), no management tool: ' + json(taskVisible))
  const mainVisible = await tb.call('visibleTools', { sessionId: tb.manager, names: [...new Set([...TOOLS, ...OWN_TOOLS])] })
  assert.deepEqual(mainVisible, Object.fromEntries([...new Set([...TOOLS, ...OWN_TOOLS])].map((n) => [n, TOOLS.includes(n)])), 'main scope: the eleven main tools (its own append and taskboard_step included), no own-only tool: ' + json(mainVisible))
  assert.deepEqual([...new Set((await tb.call('coreTaskRoles')).taskTools)].sort(), [...OWN_TOOLS].sort(), 'every task tool registration names an own tool: ' + json(await tb.call('coreTaskRoles')))
  const mainParams = await tb.call('toolParameters', { sessionId: tb.manager, name: TOOL.step })
  assert.ok(Object.hasOwn(mainParams?.properties ?? {}, 'stages'), 'main taskboard_step still declares stages: ' + json(Object.keys(mainParams?.properties ?? {})))

  // Direct misuse through the registered task-role tool in task A's Session.
  await tb.quiet()
  const before = {
    revision: (await tb.read()).revision,
    stored: json(await tb.storedBoard()),
    bridge: await tb.call('coreBridgeCount'),
    creates: (await tb.call('b07TaskSessions')).length,
    notices: await tb.noticeMark(),
  }
  const misuse = [
    ['missing taskId', sessionA, { stepId: stepA, action: STEP.done }, { threw: 'task-id-required' }],
    ['another task\'s taskId', sessionA, { taskId: B, stepId: stepA, action: STEP.done }, { threw: 'task-not-owned' }],
    ['own taskId, another task\'s stepId', sessionA, { taskId: A, stepId: stepB, action: STEP.done }, { value: { ok: false, code: CODE.stepNotFound, field: STEP_FIELD } }],
    ['stages on done', sessionA, { taskId: A, stepId: stepA, action: STEP.done, stages: bodyOf('b07 hijack', [['X']]).stages }, { value: { ok: false, code: PROC.code.invalidInput, field: 'stages' } }],
    ['revise with stages', sessionA, { taskId: A, action: STEP.revise, stages: bodyOf('b07 hijack', [['X']]).stages }, { value: { ok: false, code: PROC.code.invalidInput, field: 'stages' } }],
    ['action revise without stages', sessionA, { taskId: A, action: STEP.revise }, { value: { ok: false, code: PROC.code.invalidInput } }],
  ]
  await inputs(misuse, async (label, sessionId, args, expected) => {
    const out = await tb.call('tool', { sessionId, name: TOOL.step, args })
    assert.equal(out.missing, undefined, label + ': taskboard_step is mounted in the task Session')
    if (expected.threw !== undefined) {
      assert.equal(out.threw?.code, expected.threw, label + ': ' + json(out))
    } else {
      assert.equal(out.threw, undefined, label + ': returns a refusal value, never throws: ' + json(out.threw))
      assert.deepEqual({ ok: out.value?.ok, code: out.value?.code, ...(expected.value.field === undefined ? {} : { field: out.value?.field }) }, expected.value, label + ': ' + json(out.value))
    }
    assert.equal((await tb.read()).revision, before.revision, label + ': no revision')
    assert.equal(json(await tb.storedBoard()), before.stored, label + ': stored board unchanged')
    assert.equal(await tb.call('coreBridgeCount'), before.bridge, label + ': no connector call')
    assert.equal((await tb.call('b07TaskSessions')).length, before.creates, label + ': no task Session change')
  })
  assert.deepEqual((await tb.call('coreNotices', { from: before.notices })).filter((n) => !n.startedTurn), [], 'no new notice')
  assert.equal(stepOf(await tb.task(A), 'Draft').status, P.inProgress)
  assert.equal(stepOf(await tb.task(B), 'Other').status, P.inProgress)

  // Main keeps its full taskboard_step: revise still edits a task's later stages, and a done returns the same shape.
  const revised = await tb.tool(TOOL.step, { taskId: B, action: STEP.revise, stages: bodyOf('b07 revised', [['X'], ['Y']]).stages })
  assert.equal(revised?.ok, true, 'main taskboard_step still revises: ' + json(revised))
  assert.deepEqual((await tb.task(B)).procedure.stages.map((s) => s.steps.map((x) => x.name)), [['Other'], ['X'], ['Y']])

  const C = (await addProcedure(tb, 'b07 main shape', [['Only'], ['Next']])).id
  const stepC = stepOf(await tb.task(C), 'Only').id
  const workerC = FIXTURE.remoteSession()
  await setListed(tb, [workerC])
  const attachedC = await tb.tool(TOOL.attach, { taskId: C, sessionId: workerC, target: TARGET.a.targetId, stepId: stepC })
  assert.equal(attachedC?.ok, true, 'precondition: main attaches C\'s step: ' + json(attachedC))
  const mainDone = await tb.tool(TOOL.step, { taskId: C, stepId: stepC, action: STEP.done })
  assert.equal(mainDone?.ok, true, 'main taskboard_step done still works: ' + json(mainDone))
  assert.deepEqual(Object.keys(mainDone).sort(), [...RESULT_KEYS].sort(), 'main step result shape unchanged')
  assert.deepEqual([mainDone.task.procedure.stage, stepOf(mainDone.task, 'Only').status, stepOf(mainDone.task, 'Next').status], [1, P.done, P.inProgress])
  await setListed(tb, [])
})
// ============================================================================================= B07-2: owner step review

row(world, 'B07-2-REVIEW', 'owner step review cannot be bypassed', 'task-role taskboard_step refuses OWNER_REVIEW_REQUIRED field stepId with nothing written and no close/stop side effect: skipping an in_progress review step (staffed running or unstaffed), skipping/redoing a review step awaiting the owner, redoing an earlier non-review step while a current-stage step awaits review, and after the owner approves the review step redoing it or an earlier step that would rewind it', async (tb) => {
  await setListed(tb, [])

  // (a) Skip a review-flagged current step while it is in_progress, staffed by a running worker or unstaffed.
  const staffedReview = await addProcedure(tb, 'b07 skip review staffed', [[reviewStep('R')]])
  const staffedStep = stepOf(await tb.task(staffedReview.id), 'R').id
  const workerS = FIXTURE.remoteSession()
  const startedS = await startAttempt(tb, { taskId: staffedReview.id, stepId: staffedStep, workerId: workerS })
  assert.deepEqual(startedS.check, { ok: true })
  assert.equal(startedS.attach?.ok, true, json(startedS.attach))
  const unstaffedReview = await addProcedure(tb, 'b07 skip review unstaffed', [[reviewStep('R')]])
  const unstaffedStep = stepOf(await tb.task(unstaffedReview.id), 'R').id
  await tb.quiet()
  await refusedTaskStep(tb, '(a) skip a review step in_progress with a running worker', {
    sessionId: staffedReview.handoff.taskSessionId,
    args: { taskId: staffedReview.id, stepId: staffedStep, action: STEP.skip },
    ...OWNER_REVIEW,
  })
  const staffedCard = await tb.task(staffedReview.id)
  assert.deepEqual([stepOf(staffedCard, 'R').status, stepOf(staffedCard, 'R').sessions], [P.inProgress, [startedS.attach.bindingId]], 'the review step and its running worker stay attached')
  await refusedTaskStep(tb, '(a) skip an unstaffed review step in_progress', {
    sessionId: unstaffedReview.handoff.taskSessionId,
    args: { taskId: unstaffedReview.id, stepId: unstaffedStep, action: STEP.skip },
    ...OWNER_REVIEW,
  })

  // (b)-(d) Two stages: an earlier non-review step A, then a current review step R.
  const created = await addProcedure(tb, 'b07 review flow', [['A'], [reviewStep('R')]])
  const A = created.id
  const taskSession = created.handoff.taskSessionId
  const card0 = await tb.task(A)
  const stepA = stepOf(card0, 'A').id
  const stepR = stepOf(card0, 'R').id
  const workerA = FIXTURE.remoteSession()
  const startedA = await startAttempt(tb, { taskId: A, stepId: stepA, workerId: workerA })
  assert.deepEqual(startedA.check, { ok: true })
  assert.equal(startedA.attach?.ok, true, json(startedA.attach))
  const doneA = await tb.tool(TOOL.step, { taskId: A, stepId: stepA, action: STEP.done })
  assert.equal(doneA?.ok, true, 'precondition: main finishes the earlier non-review step: ' + json(doneA))
  assert.equal((await tb.task(A)).procedure.stage, 1, 'precondition: the review stage is now current')
  assert.equal(stepOf(await tb.task(A), 'R').status, P.inProgress)

  const workerR = FIXTURE.remoteSession()
  await setListed(tb, [workerR], false)
  const checkR = await tb.call('b07PortCheck', { args: { taskId: A, stepId: stepR } })
  assert.deepEqual(checkR, { ok: true }, 'precondition: check of the review step: ' + json(checkR))
  const attachR = await tb.call('b07PortAttach', { args: { taskId: A, stepId: stepR, targetId: TARGET.a.targetId, endpointEpoch: TARGET.a.endpointEpoch, sessionId: workerR } })
  assert.equal(attachR?.ok, true, 'precondition: review step staffed with an idle session: ' + json(attachR))
  const bindingR = attachR.bindingId
  await tb.quiet()
  const doneReview = await ownStep(tb, taskSession, { taskId: A, stepId: stepR, action: STEP.done, review: AUTHORED.review })
  assert.equal(doneReview.threw, undefined, 'precondition: task-role done with review: ' + json(doneReview.threw))
  assert.equal(doneReview.value?.ok, true, 'precondition: review step moves to awaiting_review: ' + json(doneReview.value))
  const awaiting = await tb.task(A)
  const reviewStepView = stepOf(awaiting, 'R')
  const recordId = reviewStepView.review_record?.id
  assert.deepEqual([reviewStepView.status, Boolean(recordId), reviewStepView.sessions], [P.awaitingReview, true, [bindingR]], 'precondition: the review step awaits the owner with its session attached: ' + json(reviewStepView))
  await tb.quiet()

  // (b) A step awaiting the owner's review cannot be skipped or redone by the task role.
  await refusedTaskStep(tb, '(b) skip a step awaiting owner review', {
    sessionId: taskSession,
    args: { taskId: A, stepId: stepR, action: STEP.skip },
    ...OWNER_REVIEW,
  })
  await refusedTaskStep(tb, '(b) redo a step awaiting owner review', {
    sessionId: taskSession,
    args: { taskId: A, stepId: stepR, action: STEP.redo },
    ...OWNER_REVIEW,
  })
  // (d) Redo of the earlier non-review step while the current-stage review step awaits the owner would rewind it.
  await refusedTaskStep(tb, '(d) redo an earlier non-review step while a current-stage step awaits owner review', {
    sessionId: taskSession,
    args: { taskId: A, stepId: stepA, action: STEP.redo },
    ...OWNER_REVIEW,
  })
  const stillAwaiting = await tb.task(A)
  assert.deepEqual([stepOf(stillAwaiting, 'R').status, stepOf(stillAwaiting, 'R').review_record?.id, stepOf(stillAwaiting, 'R').sessions, stepOf(stillAwaiting, 'A').status], [P.awaitingReview, recordId, [bindingR], P.done], 'nothing changed while the review awaited the owner')

  // (c) The owner approves the step review: task-role redo of it or of an earlier step that would rewind it is refused.
  const approved = await approve(tb, { taskId: A, expectedVersion: (await tb.task(A)).version, reviewId: recordId })
  assert.equal(approved.status, ROUTE.status.ok, 'precondition: the owner approves the step review: ' + approved.text)
  const afterApprove = await tb.task(A)
  assert.equal(stepOf(afterApprove, 'R').status, P.done, 'precondition: the approved step is done: ' + json(afterApprove.procedure))
  assert.equal(stepOf(afterApprove, 'R').decision, PROC.decision.approved)
  await tb.quiet()
  await refusedTaskStep(tb, '(c) redo an owner-approved review step', {
    sessionId: taskSession,
    args: { taskId: A, stepId: stepR, action: STEP.redo },
    ...OWNER_REVIEW,
  })
  await refusedTaskStep(tb, '(c) redo an earlier step that would rewind an owner-approved review step', {
    sessionId: taskSession,
    args: { taskId: A, stepId: stepA, action: STEP.redo },
    ...OWNER_REVIEW,
  })
  const finalCard = await tb.task(A)
  assert.deepEqual([stepOf(finalCard, 'R').status, stepOf(finalCard, 'R').decision, stepOf(finalCard, 'A').status, finalCard.procedure.stage], [P.done, PROC.decision.approved, P.done, 2], 'the approved review stands')
  await setListed(tb, [])
})

// ============================================================================================= B07-2: own step block

row(world, 'B07-2-STEP-BLOCK', 'task-role step block rules', 'task-role taskboard_step block refuses main\'s projected userFeedback hook invalid-input on block.hook and writes nothing; a linked {cardId, questionId} hook accepted by core taskCards.isOpen (asked for the task\'s own Session) is stored on the step as {kind:userFeedback, requestId:<block id>, card:{cardId,questionId}}; a step with a pending owner userFeedback hook (linked, or main\'s projected hook on a step) refuses task-role step block OWNER_QUESTION_PENDING on taskId and nothing changes', async (tb) => {
  await setListed(tb, [])
  const created = await addProcedure(tb, 'b07 step block', [['Step']])
  const A = created.id
  const taskSession = created.handoff.taskSessionId
  const stepA = stepOf(await tb.task(A), 'Step').id

  // Main-style projected userFeedback hook is refused invalid-input on block.hook and changes nothing.
  const projected = {
    reason: 'fbtest b07 projected owner question',
    hook: { kind: 'userFeedback', question: { question: 'fbtest b07 may I go on?', options: [{ label: 'yes' }] } },
  }
  await tb.quiet()
  await refusedTaskStep(tb, 'projected userFeedback hook on task-role step block', {
    sessionId: taskSession,
    args: { taskId: A, stepId: stepA, action: STEP.block, block: projected },
    code: CODE.invalidInput,
    field: 'block.hook',
  })
  assert.equal(stepOf(await tb.task(A), 'Step').status, P.inProgress, 'the step stays in_progress')

  // Linked own card question: only when core taskCards.isOpen accepts it for the task's own Session.
  const cardId = 'fbtest-b07-card-' + unique()
  const questionId = 'fbtest-b07-question-' + unique()
  await tb.call('b07FileCard', { sessionId: taskSession, taskId: A, cardId, questionId, open: true })
  const isOpenBefore = (await tb.call('b07IsOpenCalls')).length
  const linked = await ownStep(tb, taskSession, {
    taskId: A, stepId: stepA, action: STEP.block,
    block: { reason: 'fbtest b07 wait for the owner', hook: { kind: 'userFeedback', cardId, questionId } },
  })
  assert.equal(linked.threw, undefined, 'linked step block returns: ' + json(linked.threw))
  assert.equal(linked.value?.ok, true, 'linked step block accepted: ' + json(linked.value))
  assert.deepEqual(Object.keys(linked.value).sort(), [...RESULT_KEYS].sort(), 'same step result shape')
  assert.equal(linked.value.task.id, A)
  const linkedStored = (await storedTask(tb, A)).procedure.stages.flatMap((s) => s.steps).find((s) => s.id === stepA)
  assert.equal(linkedStored.status, P.blocked, 'the step is blocked: ' + json(linkedStored))
  const block = linkedStored.block
  assert.ok(block && String(block.id).startsWith('block:'), 'the step carries its block id: ' + json(block))
  assert.equal(block.reason, 'fbtest b07 wait for the owner')
  assert.deepEqual(block.hook, { kind: 'userFeedback', requestId: block.id, card: { cardId, questionId } }, 'linked hook stored normalized with requestId and card')
  assert.equal(block.unlockedAt ?? null, null, 'the owner question is pending')
  const asked = (await tb.call('b07IsOpenCalls')).slice(isOpenBefore)
  assert.ok(asked.some((call) => call.sessionId === taskSession && call.taskId === A && call.cardId === cardId && call.questionId === questionId), 'taskCards.isOpen asked for the task\'s own Session, task, card and question: ' + json(asked))

  // A pending linked owner userFeedback hook refuses a later task-role step block.
  await tb.quiet()
  await refusedTaskStep(tb, 'task-role step block when the step has a pending linked userFeedback hook', {
    sessionId: taskSession,
    args: { taskId: A, stepId: stepA, action: STEP.block, block: { reason: 'fbtest b07 a later wait', hook: { kind: 'time', at: '2099-01-01T00:00:00Z' } } },
    ...OWNER_QUESTION_PENDING,
  })

  // A step seeded with a pending main-style projected owner userFeedback hook also refuses a task-role step block.
  const other = await addProcedure(tb, 'b07 step block seeded', [['Step']])
  const B = other.id
  const sessionB = other.handoff.taskSessionId
  const stepB = stepOf(await tb.task(B), 'Step').id
  const seeded = await tb.call('b07SeedStepBlock', {
    taskId: B, stepId: stepB, reason: 'fbtest b07 seeded projected question',
    question: { question: 'fbtest b07 seeded question?', options: [{ label: 'yes' }] },
  })
  assert.equal(seeded?.ok, true, 'precondition: the step is seeded with a pending projected owner userFeedback hook')
  assert.equal(stepOf(await tb.task(B), 'Step').status, P.blocked, 'precondition: the seeded step is blocked on the owner question')
  await tb.quiet()
  await refusedTaskStep(tb, 'task-role step block when the step has a pending projected userFeedback hook', {
    sessionId: sessionB,
    args: { taskId: B, stepId: stepB, action: STEP.block, block: { reason: 'fbtest b07 another wait', hook: { kind: 'time', at: '2099-01-01T00:00:00Z' } } },
    ...OWNER_QUESTION_PENDING,
  })
  assert.equal(stepOf(await tb.task(B), 'Step').status, P.blocked, 'the seeded pending step stays blocked')
  await setListed(tb, [])
})

// ============================================================================================= B07-2: parallel isolation

row(world, 'B07-2-PARALLEL', 'task-role step close isolates the sibling', 'with same-stage steps s1 and s2 both staffed by running work sessions, task-role taskboard_step done of s1 stops/releases only s1\'s worker and ends only s1\'s binding closed; s2\'s binding stays active and its running worker is never stopped or released; taskSessionId is unchanged, the task stays in_progress with s2 still in_progress and its binding current, no new task or task Session and no compaction', async (tb) => {
  await setListed(tb, [])
  const created = await addProcedure(tb, 'b07 parallel isolation', [['s1', 's2']])
  const A = created.id
  const taskSession = created.handoff.taskSessionId
  const card0 = await tb.task(A)
  const s1 = stepOf(card0, 's1').id
  const s2 = stepOf(card0, 's2').id
  assert.notEqual(s1, s2)
  const worker1 = FIXTURE.remoteSession()
  const worker2 = FIXTURE.remoteSession()
  await setListed(tb, [worker1, worker2])
  const check1 = await tb.call('b07PortCheck', { args: { taskId: A, stepId: s1 } })
  assert.deepEqual(check1, { ok: true })
  const attached1 = await tb.call('b07PortAttach', { args: { taskId: A, stepId: s1, targetId: TARGET.a.targetId, endpointEpoch: TARGET.a.endpointEpoch, sessionId: worker1 } })
  assert.equal(attached1?.ok, true, json(attached1))
  const check2 = await tb.call('b07PortCheck', { args: { taskId: A, stepId: s2 } })
  assert.deepEqual(check2, { ok: true })
  const attached2 = await tb.call('b07PortAttach', { args: { taskId: A, stepId: s2, targetId: TARGET.a.targetId, endpointEpoch: TARGET.a.endpointEpoch, sessionId: worker2 } })
  assert.equal(attached2?.ok, true, json(attached2))
  const binding1 = attached1.bindingId
  const binding2 = attached2.bindingId
  const before = await tb.task(A)
  assert.deepEqual([before.status, before.procedure.stage], [STATUS.inProgress, 0])
  assert.deepEqual(sessionIdsOf(before).sort(), [worker1, worker2].sort(), 'precondition: both work sessions active')
  assert.deepEqual(stepOf(before, 's1').sessions, [binding1])
  assert.deepEqual(stepOf(before, 's2').sessions, [binding2])
  const idsBefore = (await tb.read()).tasks.map((t) => t.id)
  const createsBefore = (await tb.call('b07TaskSessions')).length
  await tb.quiet()
  const mark = await tb.call('coreBridgeCount')
  const markNotices = await tb.noticeMark()

  const out = await ownStep(tb, taskSession, { taskId: A, stepId: s1, action: STEP.done })
  assert.equal(out.threw, undefined, 'task-role done s1 returns: ' + json(out.threw))
  const result = out.value
  assert.equal(result?.ok, true, json(result))
  assert.deepEqual(Object.keys(result).sort(), [...RESULT_KEYS].sort())
  assert.deepEqual([result.task.status, result.task.procedure.stage], [STATUS.inProgress, 0], 'the stage and task stay current on the sibling')
  assert.deepEqual([stepOf(result.task, 's1').status, stepOf(result.task, 's1').sessions], [P.done, []], 's1 is done')
  assert.deepEqual([stepOf(result.task, 's2').status, stepOf(result.task, 's2').sessions], [P.inProgress, [binding2]], 's2 is still in_progress with its binding')
  assert.deepEqual(result.task.sessions.map((s) => [s.bindingId, s.sessionId, s.stepId, s.state]), [[binding2, worker2, s2, 'running']], 'only s2\'s binding is active')
  const closed = result.sessions.find((s) => s.sessionId === worker1)
  assert.deepEqual(closed && [closed.bindingId, closed.outcome], [binding1, OWNER.outcome.released], 's1 close result reports only its worker: ' + json(result.sessions))
  assert.equal(result.sessions.length, 1, 'only s1\'s worker in the close result')

  // Connector isolation: stop then release worker1 only; worker2 is untouched.
  const ops = await sessionOps(tb, mark)
  assertStopThenRelease(await sessionOps(tb, mark, worker1), worker1)
  assert.deepEqual(ops.filter((c) => c.args?.sessionId === worker2), [], 's2 worker is never stopped or released: ' + json(ops))
  assert.deepEqual(ops.map((c) => c.args?.sessionId), [worker1, worker1], 'no stop/release of any other session')
  assert.equal((await tb.storedBindings()).filter((b) => b.sessionId === worker2 && b.endedAt === null).length, 1, 's2 binding stays active')
  const ended1 = await bindingOf(tb, binding1)
  assert.equal(ended1.endReason, CLOSE_END.closed, 's1 binding ended closed')
  assert.ok(ended1.endedAt !== null && ended1.endedAt >= ended1.attachedAt)
  const active2 = await bindingOf(tb, binding2)
  assert.deepEqual([active2.sessionId, active2.stepId, active2.taskId, active2.endedAt, active2.endReason], [worker2, s2, A, null, null], 's2 binding unchanged and active')

  // Re-read card and board.
  const card = await tb.task(A)
  const board = (await tb.board()).tasks.find((t) => t.id === A)
  for (const [where, view] of [['card', card], ['board', board]]) {
    assert.deepEqual([view.status, view.procedure.stage], [STATUS.inProgress, 0], where + ': task and stage stay')
    assert.deepEqual([stepOf(view, 's1').status, stepOf(view, 's1').sessions], [P.done, []], where + ': s1 done')
    assert.deepEqual([stepOf(view, 's2').status, stepOf(view, 's2').sessions], [P.inProgress, [binding2]], where + ': s2 current with its binding')
    assert.deepEqual(view.sessions.map((s) => [s.bindingId, s.sessionId, s.stepId, s.state]), [[binding2, worker2, s2, 'running']], where + ': s2 binding current/running')
  }
  assert.equal(await taskSessionInStore(tb, A), taskSession, 'taskSessionId unchanged')
  assert.equal(await tb.call('b07TaskSessionOf', { taskId: A }), taskSession)
  assert.equal((await tb.call('b07TaskSessions')).length, createsBefore, 'no new task Session')
  assert.deepEqual((await tb.read()).tasks.map((t) => t.id), idsBefore, 'no new or replaced task')
  assert.deepEqual(await compactionOf(tb, taskSession), [], 'no compaction invoked')
  assert.deepEqual((await tb.notices(markNotices)).filter((n) => n.wake === true || String(n.text ?? '').includes(A)), [], 'no parent-task wake/notice on a step close')
  await setListed(tb, [])
})

// ============================================================================================= B07-2: pending owner question guard

row(world, 'B07-2-OWN-QUESTION', 'pending owner question blocks task-role step changes', 'a current step waiting on its own pending owner userFeedback question (linked hook, or a seeded projected hook) refuses task-role taskboard_step done, skip and redo with OWNER_QUESTION_PENDING field taskId, writing nothing and stopping/releasing nothing; redo of an earlier non-review step while the current-stage step has such a pending owner question is likewise refused OWNER_QUESTION_PENDING', async (tb) => {
  await setListed(tb, [])
  const listedWorkers = []
  /** Attach a fresh idle worker to the step through main's existing attach (keeps the binding active for stop checks). */
  async function attachIdle(taskId, stepId) {
    const workerId = FIXTURE.remoteSession()
    listedWorkers.push(workerId)
    await setListed(tb, listedWorkers, false)
    const out = await tb.tool(TOOL.attach, { taskId, sessionId: workerId, target: TARGET.a.targetId, stepId })
    assert.equal(out?.ok, true, 'precondition: idle worker attached to ' + stepId + ': ' + json(out))
    return { workerId, bindingId: out.bindingId }
  }
  /** Run task-role done/skip/redo on the pending-question step, each refused OWNER_QUESTION_PENDING taskId with nothing changed. */
  async function refuseStepActions(label, sessionId, taskId, stepId) {
    for (const action of [STEP.done, STEP.skip, STEP.redo]) {
      await refusedTaskStep(tb, label + ': ' + action, {
        sessionId, args: { taskId, stepId, action }, ...OWNER_QUESTION_PENDING,
      })
    }
  }

  // 1. Linked own-card userFeedback hook on the current step, with an idle work session attached.
  const linked = await addProcedure(tb, 'b07 guard linked', [['Step']])
  const linkedId = linked.id
  const linkedSession = linked.handoff.taskSessionId
  const linkedStep = stepOf(await tb.task(linkedId), 'Step').id
  const linkedAttached = await attachIdle(linkedId, linkedStep)
  const linkCard = 'fbtest-b07-guard-card-' + unique()
  const linkQuestion = 'fbtest-b07-guard-question-' + unique()
  await tb.call('b07FileCard', { sessionId: linkedSession, taskId: linkedId, cardId: linkCard, questionId: linkQuestion, open: true })
  const blocked = await ownStep(tb, linkedSession, {
    taskId: linkedId, stepId: linkedStep, action: STEP.block,
    block: { reason: 'fbtest b07 guard waits on own card', hook: { kind: 'userFeedback', cardId: linkCard, questionId: linkQuestion } },
  })
  assert.equal(blocked.threw, undefined, 'precondition: linked step block returns: ' + json(blocked.threw))
  assert.equal(blocked.value?.ok, true, 'precondition: current step blocked on its linked owner question: ' + json(blocked.value))
  const linkedCard = await tb.task(linkedId)
  assert.deepEqual([stepOf(linkedCard, 'Step').status, stepOf(linkedCard, 'Step').sessions], [P.blocked, [linkedAttached.bindingId]], 'precondition: step blocked, worker still attached')
  await tb.quiet()
  await refuseStepActions('current step pending linked owner question', linkedSession, linkedId, linkedStep)
  const linkedAfter = await tb.task(linkedId)
  assert.deepEqual([stepOf(linkedAfter, 'Step').status, stepOf(linkedAfter, 'Step').sessions], [P.blocked, [linkedAttached.bindingId]], 'linked-pending step and binding unchanged after all refusals')
  assert.deepEqual([(await bindingOf(tb, linkedAttached.bindingId)).endedAt], [null], 'linked-pending worker binding stays active')

  // 2. Seeded projected owner userFeedback hook on the current step, also with an idle work session attached.
  const seeded = await addProcedure(tb, 'b07 guard seeded', [['Step']])
  const seededId = seeded.id
  const seededSession = seeded.handoff.taskSessionId
  const seededStep = stepOf(await tb.task(seededId), 'Step').id
  const seededAttached = await attachIdle(seededId, seededStep)
  const seededBlock = await tb.call('b07SeedStepBlock', {
    taskId: seededId, stepId: seededStep, reason: 'fbtest b07 guard seeded owner question',
    question: { question: 'fbtest b07 guard seeded?', options: [{ label: 'yes' }] },
  })
  assert.equal(seededBlock?.ok, true, 'precondition: projected owner question seeded on the step')
  const seededCard = await tb.task(seededId)
  assert.deepEqual([stepOf(seededCard, 'Step').status, stepOf(seededCard, 'Step').sessions], [P.blocked, [seededAttached.bindingId]], 'precondition: seeded-pending step blocked, worker attached')
  await tb.quiet()
  await refuseStepActions('current step pending seeded projected owner question', seededSession, seededId, seededStep)
  assert.deepEqual([stepOf(await tb.task(seededId), 'Step').status, stepOf(await tb.task(seededId), 'Step').sessions], [P.blocked, [seededAttached.bindingId]], 'seeded-pending step and binding unchanged after all refusals')
  assert.deepEqual([(await bindingOf(tb, seededAttached.bindingId)).endedAt], [null], 'seeded-pending worker binding stays active')

  // 3. Earlier non-review step redo while the current-stage step has a pending linked owner question.
  async function twoStagePending(label, seedProjected) {
    const created = await addProcedure(tb, label, [['A'], ['Step']])
    const id = created.id
    const session = created.handoff.taskSessionId
    const card0 = await tb.task(id)
    const earlier = stepOf(card0, 'A').id
    const current = stepOf(card0, 'Step').id
    const workerA = FIXTURE.remoteSession()
    listedWorkers.push(workerA)
    await setListed(tb, listedWorkers, false)
    const attachedA = await tb.tool(TOOL.attach, { taskId: id, sessionId: workerA, target: TARGET.a.targetId, stepId: earlier })
    assert.equal(attachedA?.ok, true, 'precondition: attach earlier non-review step: ' + json(attachedA))
    const doneA = await tb.tool(TOOL.step, { taskId: id, stepId: earlier, action: STEP.done })
    assert.equal(doneA?.ok, true, 'precondition: main finishes the earlier non-review step: ' + json(doneA))
    listedWorkers.splice(listedWorkers.indexOf(workerA), 1)
    assert.equal((await tb.task(id)).procedure.stage, 1, 'precondition: the pending-question stage is current')
    const attached = await attachIdle(id, current)
    if (seedProjected) {
      const seededOut = await tb.call('b07SeedStepBlock', {
        taskId: id, stepId: current, reason: 'fbtest b07 guard earlier seeded question',
        question: { question: 'fbtest b07 guard earlier seeded?', options: [{ label: 'yes' }] },
      })
      assert.equal(seededOut?.ok, true)
    } else {
      const cardId = 'fbtest-b07-guard-early-card-' + unique()
      const questionId = 'fbtest-b07-guard-early-question-' + unique()
      await tb.call('b07FileCard', { sessionId: session, taskId: id, cardId, questionId, open: true })
      const blockedOut = await ownStep(tb, session, {
        taskId: id, stepId: current, action: STEP.block,
        block: { reason: 'fbtest b07 guard earlier linked wait', hook: { kind: 'userFeedback', cardId, questionId } },
      })
      assert.equal(blockedOut.threw, undefined, 'precondition: linked step block returns: ' + json(blockedOut.threw))
      assert.equal(blockedOut.value?.ok, true, 'precondition: current-stage step pending linked owner question: ' + json(blockedOut.value))
    }
    const view = await tb.task(id)
    assert.deepEqual([stepOf(view, 'A').status, stepOf(view, 'Step').status, stepOf(view, 'Step').sessions], [P.done, P.blocked, [attached.bindingId]], 'precondition: earlier done, current pending owner question with worker')
    await tb.quiet()
    await refusedTaskStep(tb, label + ': redo earlier non-review step while current-stage step awaits the owner', {
      sessionId: session, args: { taskId: id, stepId: earlier, action: STEP.redo }, ...OWNER_QUESTION_PENDING,
    })
    const after = await tb.task(id)
    assert.deepEqual([stepOf(after, 'A').status, stepOf(after, 'Step').status, stepOf(after, 'Step').sessions, (await bindingOf(tb, attached.bindingId)).endedAt], [P.done, P.blocked, [attached.bindingId], null], 'nothing rewound or stopped by the refused earlier redo')
  }
  await twoStagePending('b07 guard earlier linked', false)
  await twoStagePending('b07 guard earlier seeded', true)
  await setListed(tb, [])
})
