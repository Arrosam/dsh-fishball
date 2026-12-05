// TBP3 procedure flow (docs/design/taskboard-procedure/README.md §2, §2.6, §5; the owner's answers Q1, Q3–Q8, Q11; the
// lead's fixed names of 2026-12-05): a procedure task moves one step at a time, each step on its own new session.
// Attach codes; a finished step's session stopped then released with the task gated (blocked / next_step) in the same
// commit; attaching lifts the gate; a parallel stage's gate (Q4); the owner-review loop of a step through the
// Waiting-for-you row, Approve and Send back (Q8), superseded by a running session; completion with and without a
// review payload (Q3); PROCEDURE_INCOMPLETE and no done by hand (Q5); skip, redo / rewind and revise with session
// cleanup (Q6, Q7); the gate's wakes once per settled stop, quiet after a notice-only stop, paused by the owner's Stop,
// deferred by an authored hook (Q1); Drop / Reopen keep the snapshot and reset a step review. Techniques: ST (step
// states × actions, stage advance), DT (the gate predicate; step refusals), EP (review vs non-review steps). No
// implementation file was read.
import assert from 'node:assert/strict'
import { until } from 'fishball-test-helpers/wait'
import { AUTHORED, CLOSE_END, FIXTURE, OWNER, PROCEDURE, ROUTE, SEND_BACK, SESSION_STATE, STATUS, TARGET, TOOL, WAIT, WAKE_ENTRY, WAKE_GAP_MS } from './system/constants.mjs'
import { refusedWith, row, sessionOf, setWorker, statusChange, worker } from './system/cases.mjs'
import { approve, assertStopThenRelease, bodyOf as ownerBodyOf, drop, reopen, reopenBodyOf, sessionOps } from './system/owner.mjs'
import { connected, failed, json, sharedWorld } from './system/world.mjs'
import {
  STEP_REVIEW, assertStates, bodyOf, createProcedure, endedBinding, finish, gated, inReview, inStepReview, listed,
  procedureTask, reviewStep, stagesOf, staff, stepAct, stepIdOf, stepOk, stepsOf, waitingRow, wakesOf,
} from './system/procedures.mjs'

const world = sharedWorld('tb-procedure-flow')
const { code, state, step } = PROCEDURE
const { released } = OWNER.outcome
/** Test data: a well-formed step ID no task holds. */
const MISSING_STEP = 'ps_00000000-0000-4000-8000-0000000000ff'
/**
 * Harness timing: an authored time hook far enough ahead that one owner turn settles before it fires (PW: an owner turn
 * first waits out the wake gap, up to WAKE_GAP_MS + WAIT.gapMarginMs), and the wait for it to fire.
 */
const HOOK_MS = WAKE_GAP_MS * 2
const HOOK_WAIT_MS = HOOK_MS + WAIT.untilMs
/** A todo task with an inline procedure of `spec` (see procedures.mjs stagesOf); answers its id. */
const taskWith = (tb, label, spec) => procedureTask(tb, label, bodyOf(label, spec))
const sendBack = (tb, body) => tb.post(SEND_BACK.route, body)
/** The session_stop / session_release calls of `s` since bridge index `from` are stop then release. */
const stoppedThenReleased = async (tb, from, s) => assertStopThenRelease(await sessionOps(tb, from, s), s)
/** A gated task: [A] done, the single-step stage [B] open with no session. Answers {id, task}. */
/** §2.6: a gate wake's entry: the head (blocked), the next-step text and the open step B's "no session" line. */
function assertGateEntry(notice, id, task) {
  for (const part of [WAKE_ENTRY.head(id, task.title, STATUS.blocked), PROCEDURE.wakeText.nextStep, PROCEDURE.noSessionLine(stepIdOf(task, 'B'), 'B', state.open)]) {
    assert.ok(notice.text.includes(part), 'the wake carries ' + json(part) + ': ' + notice.text)
  }
}
async function gatedTask(tb, label) {
  const id = await taskWith(tb, label, [['A'], ['B']])
  await finish(tb, id, 'A')
  const task = await tb.task(id)
  assert.ok(gated(task), 'precondition: gated: ' + json(task))
  return { id, task }
}

// ================================================================= attach (DT)
row(world, 'TBPF-EP-01', 'attach codes', 'attach to an incomplete procedure task: no stepId is STEP_REQUIRED, a pending step STEP_NOT_OPEN (neither writes); an open step starts the task (todo → in_progress), answers its stepId and lists the binding under the step; a second session on that step is STEP_ALREADY_STAFFED', async (tb) => {
  const id = await taskWith(tb, 'attach codes', [['A'], ['B']])
  const t0 = await tb.task(id)
  const [revision, s] = [(await tb.read()).revision, await worker(tb)]
  const attach = (stepId, sessionId = s) => tb.tool(TOOL.attach, { taskId: id, sessionId, target: TARGET.a.targetId, ...(stepId === undefined ? {} : { stepId }) })
  refusedWith(await attach(undefined), code.stepRequired)
  refusedWith(await attach(stepIdOf(t0, 'B')), code.stepNotOpen)
  assert.equal((await tb.read()).revision, revision, 'refusals write nothing')
  const out = await attach(stepIdOf(t0, 'A'))
  assert.deepEqual([out?.ok, out?.stepId], [true, stepIdOf(t0, 'A')], json(out))
  const t1 = await tb.task(id)
  assert.equal(t1.status, STATUS.inProgress)
  assert.deepEqual(stepsOf(t1).A.sessions, [out.bindingId])
  refusedWith(await attach(stepIdOf(t0, 'A'), await worker(tb)), code.alreadyStaffed)
  assert.deepEqual(stepsOf(await tb.task(id)).A.sessions, [out.bindingId], 'still one session on the step')
})

// ================================================================= step done and the gate (ST)
row(world, 'TBPF-ST-01', 'step done', 'taskboard_step done of a staffed non-review step: the answer\'s task is already blocked / next_step with the step done, the next stage open (stage 1) and no session; its session is stopped then released (outcome released) and its binding ends closed; wake.state next-step; attaching the next step lifts the gate', async (tb) => {
  const id = await taskWith(tb, 'step done', [['A'], ['B']])
  const { s, bindingId } = await staff(tb, id, 'A')
  await tb.quiet()
  const from = await tb.call('coreBridgeCount')
  const out = await stepOk(tb, id, 'A', step.done)
  assert.ok(gated(out.task), 'gated in the done commit: ' + json(out.task))
  assertStates(out.task, { A: state.done, B: state.open })
  assert.deepEqual([out.task.procedure.stage, out.task.procedure.complete, out.task.sessions], [1, false, []], json(out.task))
  const entry = (out.sessions ?? []).find((x) => x.sessionId === s)
  assert.deepEqual([entry?.outcome, entry?.bindingId], [released, bindingId], json(out.sessions))
  await stoppedThenReleased(tb, from, s)
  assert.equal((await endedBinding(tb, bindingId)).endReason, CLOSE_END.closed)
  await tb.quiet()
  const t = await tb.task(id)
  assert.deepEqual([gated(t), t.wake?.state], [true, PROCEDURE.wakeState], json(t))
  const next = await staff(tb, id, 'B')
  const t2 = await tb.task(id)
  assert.deepEqual([t2.status, t2.blockedReason ?? null, stepsOf(t2).B.sessions], [STATUS.inProgress, null, [next.bindingId]], json(t2))
})
row(world, 'TBPF-DT-01', 'gate predicate', 'the gate: a new procedure task stays todo (not from Todo); staffed in_progress is not gated; detaching the only session of the open step gates it (blocked / next_step) with no step state change', async (tb) => {
  const id = await taskWith(tb, 'predicate', [['A'], ['B']])
  const t0 = await tb.task(id)
  assert.deepEqual([t0.status, t0.blockedReason ?? null], [STATUS.todo, null], json(t0))
  const { bindingId } = await staff(tb, id, 'A')
  assert.equal((await tb.task(id)).status, STATUS.inProgress)
  await tb.ok(TOOL.detach, { taskId: id, bindingId })
  const t = await tb.taskWhen(id, gated, 'the gate applies when the open step loses its session')
  assertStates(t, { A: state.open, B: state.pending })
})
row(world, 'TBPF-ST-02', 'parallel stage', 'Q4 with [A] → [P ‖ Q] → [Z]: after A the task is gated; the first attach (P) lifts it and lists Q unstaffed; P done while Q is still unstaffed gates it again; attaching Q lifts it; Q done advances to Z, gated', async (tb) => {
  const id = await taskWith(tb, 'parallel', [['A'], ['P', 'Q'], ['Z']])
  await finish(tb, id, 'A')
  assert.ok(gated(await tb.task(id)), 'gated after A')
  const p = await staff(tb, id, 'P')
  const t1 = await tb.task(id)
  assert.equal(t1.status, STATUS.inProgress, 'the first attach in the stage lifts the gate')
  assert.deepEqual(p.out.unstaffed, [stepIdOf(t1, 'Q')], json(p.out))
  const pDone = await stepOk(tb, id, 'P', step.done)
  assert.ok(gated(pDone.task), 'the gate returns while Q is unstaffed: ' + json(pDone.task))
  assertStates(pDone.task, { P: state.done, Q: state.open, Z: state.pending })
  await staff(tb, id, 'Q')
  assert.equal((await tb.task(id)).status, STATUS.inProgress)
  const qDone = await stepOk(tb, id, 'Q', step.done)
  assert.ok(gated(qDone.task), json(qDone.task))
  assertStates(qDone.task, { Q: state.done, Z: state.open })
  assert.equal(qDone.task.procedure.stage, 2)
})

// ================================================================= completion (Q3, Q5)
row(world, 'TBPF-ST-03', 'last stage with review', 'done of the last step with a review payload: the task enters awaiting_review with that review, the procedure is complete (stage = stages.length) and the step\'s session is stopped then released', async (tb) => {
  const id = await taskWith(tb, 'complete with review', [['A']])
  const { s } = await staff(tb, id, 'A')
  const from = await tb.call('coreBridgeCount')
  await stepOk(tb, id, 'A', step.done, { review: AUTHORED.review })
  const t = await tb.task(id)
  assert.deepEqual([t.status, t.review?.whatToReview, t.review?.howToVerify, t.procedure.complete, t.procedure.stage, t.sessions], [STATUS.awaitingReview, AUTHORED.review.whatToReview, AUTHORED.review.howToVerify, true, 1, []], json(t))
  await stoppedThenReleased(tb, from, s)
})
row(world, 'TBPF-ST-04', 'last stage without review', 'done of the last step without a review payload: in_progress, complete, no session; the next stop wakes Fishball once with the fixed file-the-review text; step done is then PROCEDURE_COMPLETE; done by hand stays refused; a plain attach (no stepId) is accepted for rework; awaiting_review with a review is accepted', async (tb) => {
  const id = await taskWith(tb, 'complete without review', [['A']])
  await finish(tb, id, 'A')
  const t = await tb.task(id)
  assert.deepEqual([t.status, t.procedure.complete, t.procedure.stage, t.sessions], [STATUS.inProgress, true, 1, []], json(t))
  await tb.quiet()
  const mark = await tb.noticeMark()
  await tb.ownerTurn()
  const wakes = await wakesOf(tb, id, mark)
  assert.equal(wakes.length, 1, json(wakes.map((n) => n.text)))
  assert.ok(wakes[0].text.includes(PROCEDURE.wakeText.procedureComplete), wakes[0].text)
  refusedWith(await stepAct(tb, id, 'A', step.done), code.complete)
  const done = await tb.tool(TOOL.update, { id, status: STATUS.done })
  assert.equal(done?.ok, false, 'Q5: no done by hand on a procedure task: ' + json(done))
  assert.equal((await tb.task(id)).status, STATUS.inProgress)
  await tb.attach(id, await worker(tb), TARGET.a.targetId)
  await tb.ok(TOOL.update, statusChange(id, STATUS.awaitingReview))
  assert.equal((await tb.task(id)).status, STATUS.awaitingReview)
})
row(world, 'TBPF-DT-02', 'incomplete', 'Q5 on an incomplete procedure task in progress: → awaiting_review (with a review) and → done by hand are PROCEDURE_INCOMPLETE with a hint naming the open step and write nothing; → dropped is allowed', async (tb) => {
  const id = await taskWith(tb, 'incomplete', [['A'], ['B']])
  await staff(tb, id, 'A')
  const open = stepIdOf(await tb.task(id), 'A')
  const revision = (await tb.read()).revision
  for (const to of [STATUS.awaitingReview, STATUS.done]) {
    const out = await tb.tool(TOOL.update, statusChange(id, to))
    refusedWith(out, code.incomplete)
    assert.equal(typeof out.hint, 'string', 'a hint: ' + json(out))
    assert.ok(json(out).includes(open), 'names the open step ' + open + ': ' + json(out))
  }
  assert.equal((await tb.read()).revision, revision, 'refusals write nothing')
  await tb.ok(TOOL.update, { id, status: STATUS.dropped })
  assert.equal((await tb.task(id)).status, STATUS.dropped)
})

// ================================================================= skip, redo, revise (ST, DT)
row(world, 'TBPF-ST-05', 'skip', 'taskboard_step refusals write nothing and stop nothing (a plain task NO_PROCEDURE, an unknown step STEP_NOT_FOUND, a pending step STEP_NOT_OPEN, a wrong expectedVersion stale); skip of the staffed open step stops then releases its session, marks it skipped and advances the stage (gated)', async (tb) => {
  const id = await taskWith(tb, 'skip', [['A'], ['B'], ['C']])
  const { s } = await staff(tb, id, 'A')
  const plain = await tb.addOne(FIXTURE.title('no procedure'))
  const t = await tb.task(id)
  const [revision, from] = [(await tb.read()).revision, await tb.call('coreBridgeCount')]
  refusedWith(await tb.tool(TOOL.step, { taskId: plain, stepId: stepIdOf(t, 'A'), action: step.done }), code.noProcedure)
  refusedWith(await tb.tool(TOOL.step, { taskId: id, stepId: MISSING_STEP, action: step.skip }), code.stepNotFound)
  refusedWith(await stepAct(tb, id, 'C', step.skip), code.stepNotOpen)
  refusedWith(await stepAct(tb, id, 'A', step.skip, { expectedVersion: t.version - 1 }), code.stale)
  assert.equal((await tb.read()).revision, revision, 'refusals write nothing')
  assert.deepEqual(await sessionOps(tb, from), [], 'refusals stop nothing')
  const out = await stepOk(tb, id, 'A', step.skip, { expectedVersion: t.version })
  assertStates(out.task, { A: state.skipped, B: state.open, C: state.pending })
  assert.ok(gated(out.task), json(out.task))
  await stoppedThenReleased(tb, from, s)
})
row(world, 'TBPF-ST-06', 'redo rewinds', 'redo of a done step two stages back: stage rewinds to it (open, same id), the later steps become pending, the session of the then-current step is stopped then released, and the task is gated', async (tb) => {
  const id = await taskWith(tb, 'redo', [['A'], ['B'], ['C']])
  await finish(tb, id, 'A')
  await finish(tb, id, 'B')
  const { s } = await staff(tb, id, 'C')
  const before = await tb.task(id)
  const from = await tb.call('coreBridgeCount')
  const out = await stepOk(tb, id, 'A', step.redo)
  assertStates(out.task, { A: state.open, B: state.pending, C: state.pending })
  assert.deepEqual([out.task.procedure.stage, stepIdOf(out.task, 'A'), stepsOf(out.task).C.sessions], [0, stepIdOf(before, 'A'), []], json(out.task))
  assert.ok(gated(out.task), json(out.task))
  await stoppedThenReleased(tb, from, s)
})
row(world, 'TBPF-ST-07', 'revise', 'revise replaces only the stages after the current one in this task (the current step keeps its id, state and session; new steps are pending ps_ steps); an invalid revise (6 steps in a stage) is invalid-input and changes nothing; the library procedure is untouched', async (tb) => {
  const lib = await createProcedure(tb, bodyOf('revise lib', [['A'], ['B'], ['C']]))
  const id = await procedureTask(tb, 'revise', lib.id)
  const { bindingId } = await staff(tb, id, 'A')
  const before = await tb.task(id)
  const revise = (stages) => tb.tool(TOOL.step, { taskId: id, action: step.revise, stages })
  refusedWith(await revise(stagesOf([['P0', 'P1', 'P2', 'P3', 'P4', 'P5']])), code.invalidInput)
  assert.deepEqual((await tb.task(id)).procedure, before.procedure, 'an invalid revise changes nothing')
  const out = await revise(stagesOf([['X'], ['Y', 'W']]))
  assert.equal(out?.ok, true, json(out))
  const t = await tb.task(id)
  assert.deepEqual(t.procedure.stages.map((s) => s.steps.map((x) => x.name)), [['A'], ['X'], ['Y', 'W']], json(t.procedure))
  assert.deepEqual([stepIdOf(t, 'A'), stepsOf(t).A.state, stepsOf(t).A.sessions], [stepIdOf(before, 'A'), state.open, [bindingId]])
  for (const n of ['X', 'Y', 'W']) assert.ok(String(stepIdOf(t, n)).startsWith(PROCEDURE.stepPrefix) && stepsOf(t)[n].state === state.pending, n + ': ' + json(stepsOf(t)[n]))
  const entry = (await listed(tb)).find((p) => p.id === lib.id)
  assert.deepEqual([entry?.version, entry?.stages?.map((s) => s.steps.map((x) => x.name))], [1, [['A'], ['B'], ['C']]], json(entry))
})

// ================================================================= the step owner-review loop (Q8)
row(world, 'TBPF-DT-03', 'review refusals', 'done of a review step: without a payload REVIEW_REQUIRED; with its session running REVIEW_SESSION_BUSY; with its target unreachable REVIEW_UNAVAILABLE; each leaves the step open and stops nothing', async (tb) => {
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
  assert.deepEqual(await sessionOps(tb, from), [], 'nothing stopped')
})
row(world, 'TBPF-ST-08', 'step review approve', 'done of a review step with a payload: the step is in review with its record, the task blocked / step_review (not awaiting_review), the session kept and nothing stopped, a Waiting-for-you row keyed by the record id, no wake at an owner stop (PW); the owner\'s Approve with that reviewId marks the step done, stops then releases its session, advances to the next stage (gated) and the row leaves', async (tb) => {
  const id = await taskWith(tb, 'step approve', [[reviewStep('R')], ['B']])
  const { s, bindingId } = await staff(tb, id, 'R')
  const from = await tb.call('coreBridgeCount')
  await stepOk(tb, id, 'R', step.done, STEP_REVIEW)
  const t = await tb.task(id)
  const record = stepsOf(t).R.review_record
  assert.ok(inStepReview(t), json(t))
  assert.deepEqual([stepsOf(t).R.state, record?.whatToReview, record?.howToVerify, stepsOf(t).R.sessions], [state.review, AUTHORED.review.whatToReview, AUTHORED.review.howToVerify, [bindingId]], json(t.procedure))
  assert.deepEqual(await sessionOps(tb, from), [], 'a review step stops nothing')
  const r = await waitingRow(tb, id)
  assert.deepEqual([r?.id, r?.taskId], [record.id, id], json(r))
  // PW (the lead, 2026-12-05): step_review waits on the owner and never wakes Fishball, not even at an owner stop.
  await tb.quiet()
  const mark = await tb.noticeMark()
  await tb.ownerTurn()
  assert.deepEqual((await wakesOf(tb, id, mark)).map((n) => n.text), [], 'step_review never wakes')
  const approveFrom = await tb.call('coreBridgeCount')
  const answer = await approve(tb, { taskId: id, expectedVersion: t.version, reviewId: record.id })
  assert.equal(answer.status, ROUTE.status.ok, answer.text)
  const after = await tb.task(id)
  assert.ok(gated(after), json(after))
  assertStates(after, { R: state.done, B: state.open })
  assert.deepEqual([stepsOf(after).R.review_record ?? null, after.sessions], [null, []], json(after))
  await stoppedThenReleased(tb, approveFrom, s)
  assert.equal(await waitingRow(tb, id), undefined, 'the decided row leaves the panel')
})
row(world, 'TBPF-ST-09', 'step review send back', 'Send back of a step review: 200, the task todo with the step open and no record, the idle session still attached, nothing stopped, one wake keyed owner:<reviewId>; the row leaves', async (tb) => {
  const id = await taskWith(tb, 'step send back', [[reviewStep('R')], ['B']])
  const { s, bindingId, recordId } = await inReview(tb, id, 'R')
  await tb.quiet()
  const [mark, from] = [await tb.noticeMark(), await tb.call('coreBridgeCount')]
  const r = await sendBack(tb, { taskId: id, reviewId: recordId, feedback: SEND_BACK.feedback('step') })
  assert.equal(r.status, ROUTE.status.ok, r.text)
  await tb.quiet()
  const t = await tb.task(id)
  assert.equal(t.status, STATUS.todo)
  assertStates(t, { R: state.open, B: state.pending })
  assert.deepEqual([stepsOf(t).R.review_record ?? null, stepsOf(t).R.sessions, Boolean(sessionOf(t, s))], [null, [bindingId], true], json(t))
  assert.deepEqual(await sessionOps(tb, from), [], 'nothing stopped')
  const wakes = (await tb.notices(mark)).filter((n) => n.wake === true)
  assert.equal(wakes.length, 1, json(wakes.map((n) => [n.dedupeKey, n.text])))
  assert.ok(String(wakes[0].dedupeKey).endsWith(SEND_BACK.dedupeEnd(recordId)), wakes[0].dedupeKey)
  assert.equal(await waitingRow(tb, id), undefined)
})
row(world, 'TBPF-ST-10', 'running supersedes', 'a step review whose session runs again is superseded: the task in_progress, the step open without a record, the row gone', async (tb) => {
  const id = await taskWith(tb, 'step superseded', [[reviewStep('R')], ['B']])
  const { s } = await inReview(tb, id, 'R')
  await setWorker(tb, s, { running: true })
  const t = await tb.taskWhen(id, (x) => x.status === STATUS.inProgress, 'the running session moves the task')
  assertStates(t, { R: state.open })
  assert.equal(stepsOf(t).R.review_record ?? null, null, json(t.procedure))
  assert.equal(await waitingRow(tb, id), undefined)
})
row(world, 'TBPF-DT-04', 'review beside an unstaffed step', 'a review filed in a parallel stage whose sibling is open with no session: the gate takes precedence (blocked / next_step, not step_review)', async (tb) => {
  const id = await taskWith(tb, 'review sibling', [[reviewStep('R'), 'P']])
  await staff(tb, id, 'R')
  await stepOk(tb, id, 'R', step.done, STEP_REVIEW)
  const t = await tb.task(id)
  assert.ok(gated(t), json(t))
  assertStates(t, { R: state.review, P: state.open })
})

// ================================================================= the gate's wakes (Q1)
// PW (the owner's persistent-wake decision of 2026-12-05, relayed by the lead): the gate is eligible like unattended
// in_progress and wakes after every completed Fishball turn, at least WAKE_GAP_MS after the previous wake (tb.ownerTurn
// waits out the gap). Updated: the old "a board-started turn does not repeat it" assertion is withdrawn (TBPF-ST-15).
row(world, 'TBPF-ST-11', 'gate wakes per stop', '(updated, PW) a gated task wakes Fishball once per settled owner stop (two turns, two wakes, two keys) with its entry head (blocked), the next-step text and the open step\'s "no session" line; once the step\'s session runs no stop wakes it', async (tb) => {
  const { id, task } = await gatedTask(tb, 'gate wakes')
  await tb.quiet()
  const keys = []
  for (let turn = 0; turn < 2; turn += 1) {
    const mark = await tb.noticeMark()
    await tb.ownerTurn()
    const wakes = await wakesOf(tb, id, mark)
    assert.equal(wakes.length, 1, 'turn ' + turn + ': ' + json(wakes.map((n) => n.text)))
    assertGateEntry(wakes[0], id, task)
    keys.push(wakes[0].dedupeKey)
  }
  assert.notEqual(keys[1], keys[0], 'a new dedupe key per stop')
  const { s } = await staff(tb, id, 'B', { running: true })
  await tb.taskWhen(id, (t) => t.status === STATUS.inProgress && sessionOf(t, s)?.state === SESSION_STATE.running, 'the next step runs')
  await tb.quiet()
  const later = await tb.noticeMark()
  await tb.ownerTurn()
  assert.deepEqual((await wakesOf(tb, id, later)).map((n) => n.text), [], 'a staffed running step no longer wakes')
})
row(world, 'TBPF-ST-15', 'gate repeats after a board turn', 'PW: the owner turn wakes the gated task and that wake starts a board turn; the board turn ends inside the gap, so the gate wakes again at the gap with a new key and the same entry (no notice-only exception); no third wake without another stop', async (tb) => {
  const { id, task } = await gatedTask(tb, 'gate board turn')
  await tb.quiet()
  const [ends, mark] = [(await tb.call('turnEnds', { sessionId: tb.manager })).length, await tb.noticeMark()]
  await tb.call('coreBudget', { turns: 1 })
  await tb.ownerTurn()
  await tb.wakesUntil(id, mark, 2)
  await tb.quiet()
  await tb.call('coreBudget', { turns: 0 })
  assert.equal((await tb.call('turnEnds', { sessionId: tb.manager })).length - ends, 2, 'precondition: the owner turn and one board-started turn settled')
  const wakes = await wakesOf(tb, id, mark)
  assert.equal(wakes.length, 2, 'one wake per stop: ' + json(wakes.map((n) => n.text)))
  assert.deepEqual(wakes.map((n) => n.startedTurn), [true, false], 'the first wake started the board turn; the second found no budget')
  assert.notEqual(wakes[1].dedupeKey, wakes[0].dedupeKey, 'a new dedupe key')
  for (const n of wakes) assertGateEntry(n, id, task)
})
row(world, 'TBPF-ST-12', 'owner stop', 'the owner\'s Stop pauses gate wakes: the stopped turn\'s stop wakes nothing for the gated task; the owner\'s next message wakes it once', async (tb) => {
  const { id } = await gatedTask(tb, 'gate paused')
  await tb.quiet()
  const mark = await tb.noticeMark()
  await tb.ownerStop()
  await tb.quiet()
  assert.ok((await tb.read()).paused, 'paused')
  assert.deepEqual((await wakesOf(tb, id, mark)).map((n) => n.text), [], 'no wake while paused')
  const next = await tb.noticeMark()
  await tb.ownerTurn()
  assert.equal((await wakesOf(tb, id, next)).length, 1)
})
row(world, 'TBPF-ST-13', 'authored hook', 'an authored time hook added on the gate (blocked → blocked) keeps blockedReason next_step and keeps the gate quiet at a stop while pending; once the hook resolves the next stop wakes it', async (tb) => {
  const { id } = await gatedTask(tb, 'gate hook')
  const out = await tb.tool(TOOL.update, { id, status: STATUS.blocked, block: { reason: AUTHORED.block.reason, hook: { kind: AUTHORED.block.hook.kind, at: Date.now() + HOOK_MS } } })
  assert.equal(out?.ok, true, 'blocked → blocked on the gate: ' + json(out))
  assert.ok(gated(await tb.task(id)), 'blockedReason stays next_step')
  await tb.quiet()
  const mark = await tb.noticeMark()
  await tb.ownerTurn()
  assert.ok(!(await tb.task(id)).block?.unlockedAt, 'precondition: the hook is still pending')
  assert.deepEqual((await wakesOf(tb, id, mark)).map((n) => n.text), [], 'a pending hook keeps the gate quiet')
  assert.ok(await until(async () => Boolean((await tb.task(id)).block?.unlockedAt), HOOK_WAIT_MS, WAIT.pollMs), 'the hook resolves')
  await tb.quiet()
  const next = await tb.noticeMark()
  await tb.ownerTurn()
  assert.equal((await wakesOf(tb, id, next)).length, 1, 'the resolved gate wakes again')
})

// R3 P2 (the review of 2026-12-06): an authored hook may defer only the step gate (TBPF-ST-13 shows it defer, then
// wake). A step in review waits on its owner, so a time hook there is refused and installs nothing; installed, it
// would unlock and wake Fishball again and again while the owner decides. DT over the blockedReason.
const timedBlock = (at) => ({ reason: AUTHORED.block.reason, hook: { kind: AUTHORED.block.hook.kind, at } })
for (const [reason, prepare, accepted] of [
  ['next_step', async (tb) => (await gatedTask(tb, 'hook on gate')).id, true],
  ['step_review', async (tb) => {
    const id = await taskWith(tb, 'hook on step review', [[reviewStep('R')], ['B']])
    await inReview(tb, id, 'R')
    return id
  }, false],
]) {
  row(world, 'R3-P2-step-review:', reason, 'a time hook added (blocked → blocked) on a task blocked ' + reason + (accepted ? ' is accepted and keeps the gate' : ' is refused: the task, its block and the revision stay as they were'), async (tb) => {
    const id = await prepare(tb)
    await tb.quiet()
    const [before, revision] = [await tb.task(id), (await tb.read()).revision]
    const out = await tb.tool(TOOL.update, { id, status: STATUS.blocked, block: timedBlock(Date.now() + HOOK_MS) })
    const after = await tb.task(id)
    if (accepted) {
      assert.equal(out?.ok, true, json(out))
      assert.ok(gated(after) && after.block?.hook?.kind === AUTHORED.block.hook.kind, json(after))
      return
    }
    assert.equal(out?.ok, false, 'no hook on a step review: ' + json(out))
    assert.ok(inStepReview(after), json(after))
    assert.deepEqual([after.version, after.block ?? null, (await tb.read()).revision], [before.version, before.block ?? null, revision], json(after))
  })
}

// ================================================================= Drop and Reopen (§2.5)
row(world, 'TBPF-ST-14', 'drop and reopen', 'the owner\'s Drop of a task with a step in review: dropped, the snapshot kept (same steps and stage) with the review step back to open and no record; Reopen: todo with the same step states; attaching the open step starts it', async (tb) => {
  const id = await taskWith(tb, 'drop reopen', [['A'], [reviewStep('R')], ['B']])
  await finish(tb, id, 'A')
  await inReview(tb, id, 'R')
  const before = await tb.task(id)
  assert.equal((await drop(tb, await ownerBodyOf(tb, id))).status, ROUTE.status.ok)
  const dropped = await tb.task(id)
  assert.equal(dropped.status, STATUS.dropped)
  assertStates(dropped, { A: state.done, R: state.open, B: state.pending }, 'after Drop')
  assert.deepEqual([dropped.procedure.stage, dropped.procedure.name, stepIdOf(dropped, 'R'), stepsOf(dropped).R.review_record ?? null], [1, before.procedure.name, stepIdOf(before, 'R'), null], json(dropped.procedure))
  assert.equal((await reopen(tb, await reopenBodyOf(tb, id))).status, ROUTE.status.ok)
  const reopened = await tb.task(id)
  assert.equal(reopened.status, STATUS.todo)
  assertStates(reopened, { A: state.done, R: state.open, B: state.pending }, 'after Reopen')
  await staff(tb, id, 'R')
  assert.equal((await tb.task(id)).status, STATUS.inProgress)
})
