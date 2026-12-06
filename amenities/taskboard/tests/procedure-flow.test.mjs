// TBP3 procedure flow (docs/design/taskboard-procedure/README.md §2, §2.6, §5; Q1, Q3–Q8, Q11): one step at a time, each
// on its own new session, a finished step's session stopped then released with the task gated (blocked / next_step) in
// the same commit; parallel stages, the step review loop, completion, skip / redo / revise, an authored hook on the gate,
// Drop / Reopen. The gate's wakes: wake-delivery TBW-ST-01; the owner's Stop: wake-eligibility TBW-ST-02.
import assert from 'node:assert/strict'
import { until } from 'fishball-test-helpers/wait'
import { AUTHORED, CLOSE_END, FIXTURE, OWNER, PROCEDURE, ROUTE, SEND_BACK, SESSION_STATE, STATUS, TARGET, TOOL, WAIT, WAKE_GAP_MS } from './system/constants.mjs'
import { refusedWith, row, sessionOf, setWorker, statusChange, worker } from './system/cases.mjs'
import { approve, assertStopThenRelease, bodyOf as ownerBodyOf, drop, reopen, reopenBodyOf, sessionOps } from './system/owner.mjs'
import { connected, failed, json, sharedWorld } from './system/world.mjs'
import {
  STEP_REVIEW, assertStates, bodyOf, createProcedure, finish, gated, gatedTask, taskWith, inReview, inStepReview, listed,
  procedureTask, reviewStep, stagesOf, staff, stepAct, stepIdOf, stepOk, stepsOf, waitingRow,
} from './system/procedures.mjs'

const world = sharedWorld('tb-procedure-flow')
const { code, state, step } = PROCEDURE
/** Test data: a well-formed step ID no task holds. */
const MISSING_STEP = 'ps_00000000-0000-4000-8000-0000000000ff'
// Harness: a time hook far enough ahead that one owner turn (which first waits out the wake gap) settles before it fires.
const HOOK_MS = WAKE_GAP_MS * 2
const timedBlock = () => ({ reason: AUTHORED.block.reason, hook: { kind: AUTHORED.block.hook.kind, at: Date.now() + HOOK_MS } })
/** The session_stop / session_release calls of `s` since bridge index `from` are stop then release. */
const stoppedThenReleased = async (tb, from, s) => assertStopThenRelease(await sessionOps(tb, from, s), s)

row(world, 'TBPF-EP-01', 'attach codes', 'attach to an incomplete procedure task: no stepId is STEP_REQUIRED, a pending step STEP_NOT_OPEN (neither writes); an open step starts the task, answers its stepId and lists the binding under the step; a second session on it is STEP_ALREADY_STAFFED', async (tb) => {
  const id = await taskWith(tb, 'attach codes', [['A'], ['B']])
  const t0 = await tb.task(id)
  const [revision, s] = [(await tb.read()).revision, await worker(tb)]
  const attach = (stepId, sessionId = s) => tb.tool(TOOL.attach, { taskId: id, sessionId, target: TARGET.a.targetId, ...(stepId === undefined ? {} : { stepId }) })
  refusedWith(await attach(undefined), code.stepRequired)
  refusedWith(await attach(stepIdOf(t0, 'B')), code.stepNotOpen)
  assert.equal((await tb.read()).revision, revision, 'refusals write nothing')
  const out = await attach(stepIdOf(t0, 'A'))
  assert.deepEqual([out?.stepId, (await tb.task(id)).status, stepsOf(await tb.task(id)).A.sessions], [stepIdOf(t0, 'A'), STATUS.inProgress, [out.bindingId]], json(out))
  refusedWith(await attach(stepIdOf(t0, 'A'), await worker(tb)), code.alreadyStaffed)
  assert.deepEqual(stepsOf(await tb.task(id)).A.sessions, [out.bindingId])
})
row(world, 'TBPF-ST-01', 'step done and the gate', 'a new procedure task stays todo; taskboard_step done of a staffed step answers the task already gated (blocked / next_step) with the step done, the next stage open and no session; its session is stopped then released (outcome released, binding ended closed); wake.state next-step; attaching the next step lifts the gate; detaching that step\'s only session gates it again with no step change', async (tb) => {
  const id = await taskWith(tb, 'step done', [['A'], ['B']])
  assert.deepEqual([(await tb.task(id)).status, (await tb.task(id)).blockedReason ?? null], [STATUS.todo, null])
  const { s, bindingId } = await staff(tb, id, 'A')
  await tb.quiet()
  const from = await tb.call('coreBridgeCount')
  const out = await stepOk(tb, id, 'A', step.done)
  assertStates(out.task, { A: state.done, B: state.open })
  const entry = (out.sessions ?? []).find((x) => x.sessionId === s)
  assert.deepEqual([gated(out.task), out.task.procedure.stage, out.task.procedure.complete, out.task.sessions, entry?.outcome, entry?.bindingId], [true, 1, false, [], OWNER.outcome.released, bindingId], json(out))
  await stoppedThenReleased(tb, from, s)
  assert.equal((await tb.endedBinding(bindingId)).endReason, CLOSE_END.closed)
  await tb.quiet()
  assert.equal((await tb.task(id)).wake?.state, PROCEDURE.wakeState)
  const next = await staff(tb, id, 'B')
  const t2 = await tb.task(id)
  assert.deepEqual([t2.status, t2.blockedReason ?? null, stepsOf(t2).B.sessions], [STATUS.inProgress, null, [next.bindingId]])
  await tb.ok(TOOL.detach, { taskId: id, bindingId: next.bindingId })
  assertStates(await tb.taskWhen(id, gated, 'the open step lost its session'), { A: state.done, B: state.open })
})
row(world, 'TBPF-ST-02', 'parallel stage', 'Q4 with [A] → [P ‖ Q] → [Z]: the first attach (P) lifts the gate and lists Q unstaffed; P done while Q is unstaffed gates it again; attaching Q lifts it; Q done advances to Z, gated', async (tb) => {
  const id = await taskWith(tb, 'parallel', [['A'], ['P', 'Q'], ['Z']])
  await finish(tb, id, 'A')
  const p = await staff(tb, id, 'P')
  const t1 = await tb.task(id)
  assert.deepEqual([t1.status, p.out.unstaffed], [STATUS.inProgress, [stepIdOf(t1, 'Q')]], json(p.out))
  const pDone = await stepOk(tb, id, 'P', step.done)
  assert.ok(gated(pDone.task), 'the gate returns while Q is unstaffed')
  assertStates(pDone.task, { P: state.done, Q: state.open, Z: state.pending })
  await staff(tb, id, 'Q')
  assert.equal((await tb.task(id)).status, STATUS.inProgress)
  const qDone = await stepOk(tb, id, 'Q', step.done)
  assert.deepEqual([gated(qDone.task), qDone.task.procedure.stage], [true, 2])
  assertStates(qDone.task, { Q: state.done, Z: state.open })
})

row(world, 'TBPF-ST-03', 'completion', 'Q3: the last step done with a review payload enters awaiting_review with that review, complete, its session stopped then released; without one: in_progress, complete, no session, one wake at the next stop with the file-the-review text, then step done is PROCEDURE_COMPLETE, done by hand refused, a plain attach and awaiting_review with a review accepted', async (tb) => {
  const reviewed = await taskWith(tb, 'complete with review', [['A']])
  const { s } = await staff(tb, reviewed, 'A')
  const from = await tb.call('coreBridgeCount')
  await stepOk(tb, reviewed, 'A', step.done, { review: AUTHORED.review })
  const r = await tb.task(reviewed)
  assert.deepEqual([r.status, r.review?.whatToReview, r.procedure.complete, r.procedure.stage, r.sessions], [STATUS.awaitingReview, AUTHORED.review.whatToReview, true, 1, []], json(r))
  await stoppedThenReleased(tb, from, s)
  const id = await taskWith(tb, 'complete without review', [['A']])
  await finish(tb, id, 'A')
  const t = await tb.task(id)
  assert.deepEqual([t.status, t.procedure.complete, t.sessions], [STATUS.inProgress, true, []], json(t))
  await tb.quiet()
  const mark = await tb.noticeMark()
  await tb.ownerTurn()
  const wakes = await tb.wakesOf(id, mark)
  assert.ok(wakes.length === 1 && wakes[0].text.includes(PROCEDURE.wakeText.procedureComplete), json(wakes.map((n) => n.text)))
  refusedWith(await stepAct(tb, id, 'A', step.done), code.complete)
  assert.equal((await tb.tool(TOOL.update, { id, status: STATUS.done }))?.ok, false, 'Q5: no done by hand')
  await tb.attach(id, await worker(tb), TARGET.a.targetId)
  await tb.ok(TOOL.update, statusChange(id, STATUS.awaitingReview))
  assert.equal((await tb.task(id)).status, STATUS.awaitingReview)
})
row(world, 'TBPF-DT-02', 'incomplete', 'Q5 on an incomplete procedure task: → awaiting_review and → done by hand are PROCEDURE_INCOMPLETE with a hint naming the open step and write nothing; → dropped is allowed', async (tb) => {
  const id = await taskWith(tb, 'incomplete', [['A'], ['B']])
  await staff(tb, id, 'A')
  const [open, revision] = [stepIdOf(await tb.task(id), 'A'), (await tb.read()).revision]
  for (const to of [STATUS.awaitingReview, STATUS.done]) {
    const out = await tb.tool(TOOL.update, statusChange(id, to))
    refusedWith(out, code.incomplete)
    assert.ok(typeof out.hint === 'string' && json(out).includes(open), json(out))
  }
  assert.equal((await tb.read()).revision, revision, 'refusals write nothing')
  await tb.ok(TOOL.update, { id, status: STATUS.dropped })
})

row(world, 'TBPF-ST-05', 'skip and redo', 'taskboard_step refusals write and stop nothing (a plain task NO_PROCEDURE, an unknown step STEP_NOT_FOUND, a pending step STEP_NOT_OPEN, a wrong expectedVersion stale); skip of the staffed open step stops then releases its session, marks it skipped and advances (gated); redo of the done step before the current one rewinds to it (open, same id), the later steps pending, the current step\'s session stopped then released, gated', async (tb) => {
  const id = await taskWith(tb, 'skip', [['A'], ['B'], ['C']])
  const { s } = await staff(tb, id, 'A')
  const plain = await tb.addOne(FIXTURE.title('no procedure'))
  const t = await tb.task(id)
  const [revision, from] = [(await tb.read()).revision, await tb.call('coreBridgeCount')]
  refusedWith(await tb.tool(TOOL.step, { taskId: plain, stepId: stepIdOf(t, 'A'), action: step.done }), code.noProcedure)
  refusedWith(await tb.tool(TOOL.step, { taskId: id, stepId: MISSING_STEP, action: step.skip }), code.stepNotFound)
  refusedWith(await stepAct(tb, id, 'C', step.skip), code.stepNotOpen)
  refusedWith(await stepAct(tb, id, 'A', step.skip, { expectedVersion: t.version - 1 }), code.stale)
  assert.deepEqual([(await tb.read()).revision, await sessionOps(tb, from)], [revision, []], 'refusals write and stop nothing')
  const skipped = await stepOk(tb, id, 'A', step.skip, { expectedVersion: t.version })
  assertStates(skipped.task, { A: state.skipped, B: state.open, C: state.pending })
  assert.ok(gated(skipped.task))
  await stoppedThenReleased(tb, from, s)
  await finish(tb, id, 'B')
  const c = await staff(tb, id, 'C')
  const redoFrom = await tb.call('coreBridgeCount')
  const out = await stepOk(tb, id, 'B', step.redo)
  assertStates(out.task, { A: state.skipped, B: state.open, C: state.pending })
  assert.deepEqual([out.task.procedure.stage, stepIdOf(out.task, 'B'), gated(out.task)], [1, stepIdOf(t, 'B'), true])
  await stoppedThenReleased(tb, redoFrom, c.s)
})
row(world, 'TBPF-ST-07', 'revise', 'revise replaces only the stages after the current one (the current step keeps its id, state and session; new steps are pending ps_ steps); an invalid revise is invalid-input and changes nothing; the library procedure is untouched', async (tb) => {
  const lib = await createProcedure(tb, bodyOf('revise lib', [['A'], ['B'], ['C']]))
  const id = await procedureTask(tb, 'revise', lib.id)
  const { bindingId } = await staff(tb, id, 'A')
  const before = await tb.task(id)
  const revise = (stages) => tb.tool(TOOL.step, { taskId: id, action: step.revise, stages })
  refusedWith(await revise(stagesOf([['P0', 'P1', 'P2', 'P3', 'P4', 'P5']])), code.invalidInput)
  assert.deepEqual((await tb.task(id)).procedure, before.procedure, 'an invalid revise changes nothing')
  assert.equal((await revise(stagesOf([['X'], ['Y', 'W']])))?.ok, true)
  const t = await tb.task(id)
  assert.deepEqual([t.procedure.stages.map((s) => s.steps.map((x) => x.name)), stepIdOf(t, 'A'), stepsOf(t).A.state, stepsOf(t).A.sessions], [[['A'], ['X'], ['Y', 'W']], stepIdOf(before, 'A'), state.open, [bindingId]])
  for (const n of ['X', 'Y', 'W']) assert.ok(String(stepIdOf(t, n)).startsWith(PROCEDURE.stepPrefix) && stepsOf(t)[n].state === state.pending, n)
  const entry = (await listed(tb)).find((p) => p.id === lib.id)
  assert.deepEqual([entry?.version, entry?.stages?.map((s) => s.steps.map((x) => x.name))], [1, [['A'], ['B'], ['C']]])
})

row(world, 'TBPF-DT-03', 'review refusals', 'done of a review step: without a payload REVIEW_REQUIRED; with its session running REVIEW_SESSION_BUSY; with its target unreachable REVIEW_UNAVAILABLE; the step stays open, nothing stopped', async (tb) => {
  const id = await taskWith(tb, 'review refusals', [[reviewStep('R')], ['B']])
  const { s } = await staff(tb, id, 'R')
  const from = await tb.call('coreBridgeCount')
  refusedWith(await stepAct(tb, id, 'R', step.done), code.reviewRequired)
  await setWorker(tb, s, { running: true })
  await tb.taskWhen(id, (t) => sessionOf(t, s)?.state === SESSION_STATE.running, 'precondition: running')
  refusedWith(await stepAct(tb, id, 'R', step.done, STEP_REVIEW), code.reviewBusy)
  await setWorker(tb, s, { running: false })
  await tb.call('coreTargets', { targets: [failed(TARGET.a)] })
  try {
    await tb.taskWhen(id, (t) => sessionOf(t, s)?.state === SESSION_STATE.unknown, 'precondition: unknown')
    refusedWith(await stepAct(tb, id, 'R', step.done, STEP_REVIEW), code.reviewUnavailable)
  } finally { await tb.call('coreTargets', { targets: [connected(TARGET.a)] }) }
  assertStates(await tb.task(id), { R: state.open })
  assert.deepEqual(await sessionOps(tb, from), [])
})
row(world, 'TBPF-ST-08', 'step review approve', 'done of a review step with a payload: the step in review with its record, the task blocked / step_review, the session kept, nothing stopped, a Waiting-for-you row keyed by the record id, no wake at an owner stop; Approve with that reviewId marks the step done, stops then releases its session, advances (gated) and the row leaves', async (tb) => {
  const id = await taskWith(tb, 'step approve', [[reviewStep('R')], ['B']])
  const { s, bindingId } = await staff(tb, id, 'R')
  const from = await tb.call('coreBridgeCount')
  await stepOk(tb, id, 'R', step.done, STEP_REVIEW)
  const t = await tb.task(id)
  const record = stepsOf(t).R.review_record
  assert.deepEqual([inStepReview(t), stepsOf(t).R.state, record?.whatToReview, stepsOf(t).R.sessions, await sessionOps(tb, from)], [true, state.review, AUTHORED.review.whatToReview, [bindingId], []], json(t))
  const r = await waitingRow(tb, id)
  assert.deepEqual([r?.id, r?.taskId], [record.id, id])
  // PW (the lead, 2026-12-05): step_review waits on the owner and never wakes Fishball.
  await tb.quiet()
  const mark = await tb.noticeMark()
  await tb.ownerTurn()
  assert.deepEqual(await tb.wakesOf(id, mark), [], 'step_review never wakes')
  const approveFrom = await tb.call('coreBridgeCount')
  assert.equal((await approve(tb, { taskId: id, expectedVersion: t.version, reviewId: record.id })).status, ROUTE.status.ok)
  const after = await tb.task(id)
  assertStates(after, { R: state.done, B: state.open })
  assert.deepEqual([gated(after), stepsOf(after).R.review_record ?? null, after.sessions, await waitingRow(tb, id)], [true, null, [], undefined])
  await stoppedThenReleased(tb, approveFrom, s)
})
row(world, 'TBPF-ST-09', 'step review send back', 'Send back of a step review: the task todo with the step open and no record, the idle session still attached, nothing stopped, one wake keyed owner:<reviewId>, the row gone; a step review whose session runs again is superseded: in_progress, the step open without a record', async (tb) => {
  const id = await taskWith(tb, 'step send back', [[reviewStep('R')], ['B']])
  const { s, bindingId, recordId } = await inReview(tb, id, 'R')
  await tb.quiet()
  const [mark, from] = [await tb.noticeMark(), await tb.call('coreBridgeCount')]
  assert.equal((await tb.post(SEND_BACK.route, { taskId: id, reviewId: recordId, feedback: SEND_BACK.feedback('step') })).status, ROUTE.status.ok)
  await tb.quiet()
  const t = await tb.task(id)
  assertStates(t, { R: state.open, B: state.pending })
  assert.deepEqual([t.status, stepsOf(t).R.review_record ?? null, stepsOf(t).R.sessions, Boolean(sessionOf(t, s)), await sessionOps(tb, from), await waitingRow(tb, id)], [STATUS.todo, null, [bindingId], true, [], undefined], json(t))
  const wakes = await tb.wakes(mark)
  assert.ok(wakes.length === 1 && String(wakes[0].dedupeKey).endsWith(SEND_BACK.dedupeEnd(recordId)), json(wakes.map((n) => n.dedupeKey)))
  const other = await taskWith(tb, 'step superseded', [[reviewStep('R')], ['B']])
  const running = await inReview(tb, other, 'R')
  await setWorker(tb, running.s, { running: true })
  const superseded = await tb.taskWhen(other, (x) => x.status === STATUS.inProgress, 'the running session moves the task')
  assertStates(superseded, { R: state.open })
  assert.deepEqual([stepsOf(superseded).R.review_record ?? null, await waitingRow(tb, other)], [null, undefined])
})
row(world, 'TBPF-DT-04', 'review beside an unstaffed step', 'a review filed in a parallel stage whose sibling is open with no session: the gate takes precedence (blocked / next_step)', async (tb) => {
  const id = await taskWith(tb, 'review sibling', [[reviewStep('R'), 'P']])
  await staff(tb, id, 'R')
  await stepOk(tb, id, 'R', step.done, STEP_REVIEW)
  const t = await tb.task(id)
  assert.ok(gated(t), json(t))
  assertStates(t, { R: state.review, P: state.open })
})

row(world, 'TBPF-ST-13', 'authored hook', 'Q1: an authored time hook added on the gate (blocked → blocked) keeps next_step and the gate quiet at a stop while pending; once it resolves the next stop wakes it', async (tb) => {
  const { id } = await gatedTask(tb, 'gate hook')
  assert.equal((await tb.tool(TOOL.update, { id, status: STATUS.blocked, block: timedBlock() }))?.ok, true)
  assert.ok(gated(await tb.task(id)), 'blockedReason stays next_step')
  await tb.quiet()
  const mark = await tb.noticeMark()
  await tb.ownerTurn()
  assert.ok(!(await tb.task(id)).block?.unlockedAt, 'precondition: the hook is still pending')
  assert.deepEqual(await tb.wakesOf(id, mark), [], 'a pending hook keeps the gate quiet')
  assert.ok(await until(async () => Boolean((await tb.task(id)).block?.unlockedAt), HOOK_MS + WAIT.untilMs, WAIT.pollMs), 'the hook resolves')
  await tb.quiet()
  const next = await tb.noticeMark()
  await tb.ownerTurn()
  assert.equal((await tb.wakesOf(id, next)).length, 1, 'the resolved gate wakes again')
})
// R3 P2 (2026-12-06): a step in review waits on its owner; a time hook there would wake Fishball again and again.
row(world, 'R3-P2-step-review:', 'step_review', 'a time hook added (blocked → blocked) on a task blocked step_review is refused: the task, its block and the revision stay as they were', async (tb) => {
  const id = await taskWith(tb, 'hook on step review', [[reviewStep('R')], ['B']])
  await inReview(tb, id, 'R')
  await tb.quiet()
  const [before, revision] = [await tb.task(id), (await tb.read()).revision]
  assert.equal((await tb.tool(TOOL.update, { id, status: STATUS.blocked, block: timedBlock() }))?.ok, false, 'no hook on a step review')
  const after = await tb.task(id)
  assert.deepEqual([inStepReview(after), after.version, after.block ?? null, (await tb.read()).revision], [true, before.version, before.block ?? null, revision], json(after))
})

row(world, 'TBPF-ST-14', 'drop and reopen', 'the owner\'s Drop of a task with a step in review: dropped, the snapshot kept (steps, stage) with the review step open and no record; Reopen: todo with the same step states; attaching the open step starts it', async (tb) => {
  const id = await taskWith(tb, 'drop reopen', [['A'], [reviewStep('R')], ['B']])
  await finish(tb, id, 'A')
  await inReview(tb, id, 'R')
  const before = await tb.task(id)
  assert.equal((await drop(tb, await ownerBodyOf(tb, id))).status, ROUTE.status.ok)
  const dropped = await tb.task(id)
  assertStates(dropped, { A: state.done, R: state.open, B: state.pending }, 'after Drop')
  assert.deepEqual([dropped.status, dropped.procedure.stage, stepIdOf(dropped, 'R'), stepsOf(dropped).R.review_record ?? null], [STATUS.dropped, 1, stepIdOf(before, 'R'), null])
  assert.equal((await reopen(tb, await reopenBodyOf(tb, id))).status, ROUTE.status.ok)
  const reopened = await tb.task(id)
  assert.equal(reopened.status, STATUS.todo)
  assertStates(reopened, { A: state.done, R: state.open, B: state.pending }, 'after Reopen')
  await staff(tb, id, 'R')
  assert.equal((await tb.task(id)).status, STATUS.inProgress)
})
