// TBP3 procedure flow (docs/design/taskboard-procedure/README.md §0 steps as task-like units, §2, §5; Q3, Q5–Q7, Q11):
// each step on its own new session, a finished step's session stopped then released in the same commit as the next
// step's opening (v4: in_progress with no session), the step review loop (kind step), completion and the final review, skip / redo / revise, Drop / Reopen.
// The derived task status, step blocks, unstaffed-step wakes and parallel stages: procedure-steps and procedure-parallel.
import assert from 'node:assert/strict'
import { AUTHORED, CLOSE_END, FIXTURE, JUDGE, JUDGE_FIXTURE, OWNER, PROCEDURE, ROUTE, SEND_BACK, SESSION_STATE, STATUS, TARGET, TOOL, WAKE_ENTRY } from './system/constants.mjs'
import { inputs, refusedWith, row, sessionOf, setWorker, statusChange, worker } from './system/cases.mjs'
import { approve, assertStopThenRelease, bodyOf as ownerBodyOf, drop, ensureTaskSession, reopen, reopenBodyOf, sessionOps } from './system/owner.mjs'
import { connected, failed, json, sharedWorld } from './system/world.mjs'
import {
  STEP_REVIEW, assertStatuses, bodyOf, createProcedure, finish, taskWith, inReview, listed,
  procedureTask, reviewStep, stagesOf, staff, stepAct, stepIdOf, stepOf, stepOk, stepsOf, waitingRow,
} from './system/procedures.mjs'

const world = sharedWorld('tb-procedure-flow')
const { code, status, step } = PROCEDURE
/** Test data: a well-formed step ID no task holds. */
const MISSING_STEP = 'ps_00000000-0000-4000-8000-0000000000ff'
/** The session_stop / session_release calls of `s` since bridge index `from` are stop then release. */
const stoppedThenReleased = async (tb, from, s) => assertStopThenRelease(await sessionOps(tb, from, s), s)

row(world, 'TBPF-EP-01', 'attach codes', 'attach to an incomplete procedure task: no stepId is STEP_REQUIRED, a pending step STEP_NOT_OPEN (neither writes); (v4) an open step (in_progress with no session, as is the task) is staffed, answers its stepId and lists the binding under the step; a second session on it is STEP_ALREADY_STAFFED', async (tb) => {
  const id = await taskWith(tb, 'attach codes', [['A'], ['B']])
  const t0 = await tb.task(id)
  const [revision, s] = [(await tb.read()).revision, await worker(tb)]
  const attach = (stepId, sessionId = s) => tb.tool(TOOL.attach, { taskId: id, sessionId, target: TARGET.a.targetId, ...(stepId === undefined ? {} : { stepId }) })
  refusedWith(await attach(undefined), code.stepRequired)
  refusedWith(await attach(stepIdOf(t0, 'B')), code.stepNotOpen)
  assert.equal((await tb.read()).revision, revision, 'refusals write nothing')
  const out = await attach(stepIdOf(t0, 'A'))
  const t1 = await tb.task(id)
  assert.deepEqual([out?.stepId, t1.status, stepsOf(t1).A.status, stepsOf(t1).A.sessions], [stepIdOf(t0, 'A'), STATUS.inProgress, status.inProgress, [out.bindingId]], json(out))
  refusedWith(await attach(stepIdOf(t0, 'A'), await worker(tb)), code.alreadyStaffed)
  assert.deepEqual(stepsOf(await tb.task(id)).A.sessions, [out.bindingId])
})
row(world, 'TBPF-ST-01', 'step done', '(v4 §4) a new procedure task created in_progress opens stage 1: its first step in_progress with no session; taskboard_step done of a staffed step answers it done at once (never awaiting_review) with its workers, the next stage\'s step in_progress with no session, the task in_progress (derived) with no session; its session is stopped then released (outcome released, binding ended closed); attaching the next step keeps it and the task in_progress; detaching that step\'s only session leaves both in_progress, unattended', async (tb) => {
  const id = await taskWith(tb, 'step done', [['A'], ['B']])
  const t0 = await tb.task(id)
  assert.deepEqual([t0.status, t0.blockedReason ?? null, stepsOf(t0).A.status, stepsOf(t0).A.sessions], [STATUS.inProgress, null, status.inProgress, []])
  const { s, bindingId } = await staff(tb, id, 'A')
  await tb.quiet()
  const from = await tb.call('coreBridgeCount')
  const out = await stepOk(tb, id, 'A', step.done)
  assertStatuses(out.task, { A: status.done, B: status.inProgress })
  const entry = (out.sessions ?? []).find((x) => x.sessionId === s)
  assert.deepEqual([out.task.status, out.task.procedure.stage, out.task.procedure.complete, out.task.sessions, stepsOf(out.task).A.workers, entry?.outcome, entry?.bindingId], [STATUS.inProgress, 1, false, [], [s], OWNER.outcome.released, bindingId], json(out))
  await stoppedThenReleased(tb, from, s)
  assert.equal((await tb.endedBinding(bindingId)).endReason, CLOSE_END.closed)
  const next = await staff(tb, id, 'B')
  const t2 = await tb.task(id)
  assert.deepEqual([t2.status, stepsOf(t2).B.status, stepsOf(t2).B.sessions], [STATUS.inProgress, status.inProgress, [next.bindingId]])
  await tb.ok(TOOL.detach, { taskId: id, bindingId: next.bindingId })
  const t3 = await tb.task(id)
  assert.deepEqual([t3.status, stepsOf(t3).B.status, stepsOf(t3).B.sessions], [STATUS.inProgress, status.inProgress, []], 'a step whose session ends stays in_progress, unattended')
})
row(world, 'TBPF-ST-03', 'completion', 'Q3 (updated, §0): the last step done with a review payload enters awaiting_review with that review (kind final), complete, its session stopped then released; without one: in_progress, complete, no session, one wake at the next stop with the file-the-review text, then step done is PROCEDURE_COMPLETE, done by hand refused, a plain attach and awaiting_review with a review accepted (kind final)', async (tb) => {
  const reviewed = await taskWith(tb, 'complete with review', [['A']])
  const { s } = await staff(tb, reviewed, 'A')
  const from = await tb.call('coreBridgeCount')
  await stepOk(tb, reviewed, 'A', step.done, { review: AUTHORED.review })
  const r = await tb.task(reviewed)
  assert.deepEqual([r.status, r.review?.whatToReview, r.review?.kind, r.procedure.complete, r.procedure.stage, r.sessions], [STATUS.awaitingReview, AUTHORED.review.whatToReview, PROCEDURE.reviewKind.final, true, 1, []], json(r))
  await stoppedThenReleased(tb, from, s)
  const id = await taskWith(tb, 'complete without review', [['A']])
  await finish(tb, id, 'A')
  const t = await tb.task(id)
  assert.deepEqual([t.status, t.procedure.complete, t.sessions], [STATUS.inProgress, true, []], json(t))
  await tb.quiet()
  const mark = await tb.noticeMark()
  await tb.ownerTurn()
  const wakes = await tb.wakesOf(id, mark)
  assert.equal(wakes.length, 1, json(wakes.map((n) => n.text)))
  // The wake prompt optimization: the task's one entry has its Why and an option filing the review (awaiting_review).
  const [entry = []] = WAKE_ENTRY.ofTask(wakes[0].text, id)
  assert.ok(WAKE_ENTRY.why(entry) && WAKE_ENTRY.optionLines(entry).some((line) => line.includes(PROCEDURE.completeReviewStatus)), 'the file-the-review entry: ' + wakes[0].text)
  refusedWith(await stepAct(tb, id, 'A', step.done), code.complete)
  assert.equal((await tb.tool(TOOL.update, { id, status: STATUS.done }))?.ok, false, 'Q5: no done by hand')
  await tb.attach(id, await worker(tb), TARGET.a.targetId)
  await tb.ok(TOOL.update, statusChange(id, STATUS.awaitingReview))
  const filed = await tb.task(id)
  assert.deepEqual([filed.status, filed.review?.kind], [STATUS.awaitingReview, PROCEDURE.reviewKind.final])
})
/** §0: while the procedure runs, every manual status but dropped is PROCEDURE_INCOMPLETE (blocks included; v4: watching is no work status). */
const MANUAL = Object.freeze([STATUS.blocked, STATUS.awaitingReview, STATUS.done])
row(world, 'TBPF-DT-02', 'incomplete', '(updated, §0) Q5 on a running procedure task (its step in_progress): taskboard_update to ' + MANUAL.join(' / ') + ' is PROCEDURE_INCOMPLETE with allowed [dropped] and a hint, and writes nothing; → dropped is allowed', async (tb) => {
  const id = await taskWith(tb, 'incomplete', [['A'], ['B']])
  await staff(tb, id, 'A')
  const revision = (await tb.read()).revision
  await inputs(MANUAL.map((to) => [to]), async (to) => {
    const out = await tb.tool(TOOL.update, statusChange(id, to))
    refusedWith(out, code.incomplete)
    assert.deepEqual([out.allowed, typeof out.hint], [[STATUS.dropped], 'string'], json(out))
  })
  assert.equal((await tb.read()).revision, revision, 'refusals write nothing')
  await tb.ok(TOOL.update, { id, status: STATUS.dropped })
})

row(world, 'TBPF-ST-05', 'skip and redo', 'taskboard_step refusals write and stop nothing (a plain task NO_PROCEDURE, an unknown step STEP_NOT_FOUND, a pending step STEP_NOT_OPEN, a wrong expectedVersion stale); (updated, §0) skip of the staffed step stops then releases its session, marks it skipped and advances (v4: the next step in_progress with no session, the task in_progress); redo of the done step before the current one rewinds to it (in_progress, same id), the later steps pending, the current step\'s session stopped then released, the task in_progress', async (tb) => {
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
  assertStatuses(skipped.task, { A: status.skipped, B: status.inProgress, C: status.pending })
  assert.deepEqual([skipped.task.status, stepsOf(skipped.task).B.sessions], [STATUS.inProgress, []])
  await stoppedThenReleased(tb, from, s)
  await finish(tb, id, 'B')
  const c = await staff(tb, id, 'C')
  const redoFrom = await tb.call('coreBridgeCount')
  const out = await stepOk(tb, id, 'B', step.redo)
  assertStatuses(out.task, { A: status.skipped, B: status.inProgress, C: status.pending })
  assert.deepEqual([out.task.procedure.stage, stepIdOf(out.task, 'B'), out.task.status, stepsOf(out.task).B.sessions], [1, stepIdOf(t, 'B'), STATUS.inProgress, []])
  await stoppedThenReleased(tb, redoFrom, c.s)
})
// The procedure auto-judge (2026-12-07, J §2): redo's optional note (trimmed, 0–1000 code points; refused on every other
// action), the information-only run count (absent reads 1), a stage's opening dropping old notes, and the rewind fix: a
// redo clears the owner's decision on its target and on every step it resets to pending.
const runAtMostOne = (s) => s.run === undefined || s.run === 1
row(world, 'TBPF-BVA-02', 'redo note', 'J §2: redo of A with note ' + ['1000 code points', 'padded', 'empty (drops the earlier note)', 'a note again', 'omitted (drops it)'].join(' / ') + ': A in_progress (v4), run +1 each time, the note stored trimmed or absent; 1001 code points, a number, null and an object are invalid-input field "note"; a note on done, skip, block and revise is invalid-input field "note"; no refusal writes anything', async (tb) => {
  const id = await taskWith(tb, 'redo note', [['A'], ['B']])
  await finish(tb, id, 'A')
  const max = JUDGE_FIXTURE.codePointsOf(JUDGE.redoNoteMax)
  const written = async (act) => {
    const revision = (await tb.read()).revision
    refusedWith(await act(), code.invalidInput, JUDGE.field.note)
    assert.equal((await tb.read()).revision, revision, 'nothing written')
  }
  await inputs([['1001 code points', max + OWNER.emoji], ['a number', 42], ['null', null], ['an object', {}]], (label, note) => written(() => stepAct(tb, id, 'A', step.redo, { note })))
  let run = stepsOf(await tb.task(id)).A.run ?? 1
  await inputs([
    ['1000 code points', { note: max }, max], ['padded', { note: '  fbtest note  ' }, 'fbtest note'],
    ['empty drops the earlier note', { note: '' }, undefined], ['a note again', { note: 'n' }, 'n'], ['omitted drops it', {}, undefined],
  ], async (label, extra, stored) => {
    const out = await stepOk(tb, id, 'A', step.redo, extra)
    run += 1
    const a = stepsOf(out.task).A
    assert.deepEqual([a.status, a.run, a.note], [status.inProgress, run, stored], json(a))
    await finish(tb, id, 'A')
  })
  await staff(tb, id, 'B')
  const note = { note: 'fbtest note' }
  await inputs([
    ['done', () => stepAct(tb, id, 'B', step.done, note)], ['skip', () => stepAct(tb, id, 'B', step.skip, note)],
    ['block', () => stepAct(tb, id, 'B', step.block, { block: AUTHORED.block, ...note })],
    ['revise', () => tb.tool(TOOL.step, { taskId: id, action: step.revise, stages: stagesOf([['X']]), ...note })],
  ], (label, act) => written(act))
})
row(world, 'TBPF-ST-15', 'run and notes', 'J §2 (ST): A (autoJudge) and B read run absent or 1, A\'s autoJudge as stored, B\'s ""; redo of in_progress B with a note: B in_progress (v4) with no session, run 2, the note, its session stopped then released; redo of A with a note: A in_progress, run 2, its note, B pending (run 2); attach keeps A\'s run; A done reopens B: in_progress, run 3, its old note gone; attach and block keep B\'s run', async (tb) => {
  const aj = JUDGE_FIXTURE.autoJudge('run')
  const id = await taskWith(tb, 'run', [[stepOf('A', { autoJudge: aj })], ['B']])
  const t0 = await tb.task(id)
  assert.deepEqual([runAtMostOne(stepsOf(t0).A), runAtMostOne(stepsOf(t0).B), stepsOf(t0).A.autoJudge, stepsOf(t0).B.autoJudge], [true, true, aj, ''], json(t0.procedure))
  await finish(tb, id, 'A')
  assert.ok(runAtMostOne(stepsOf(await tb.task(id)).B), 'B\'s first opening')
  const { s } = await staff(tb, id, 'B')
  const from = await tb.call('coreBridgeCount')
  const [nb, na] = [JUDGE_FIXTURE.note('B'), JUDGE_FIXTURE.note('A')]
  const b = stepsOf((await stepOk(tb, id, 'B', step.redo, { note: nb })).task).B
  assert.deepEqual([b.status, b.run, b.note, b.sessions], [status.inProgress, 2, nb, []])
  await stoppedThenReleased(tb, from, s)
  const rewound = (await stepOk(tb, id, 'A', step.redo, { note: na })).task
  assertStatuses(rewound, { A: status.inProgress, B: status.pending })
  assert.deepEqual([stepsOf(rewound).A.run, stepsOf(rewound).A.note, stepsOf(rewound).B.run], [2, na, 2])
  await staff(tb, id, 'A')
  assert.equal(stepsOf(await tb.task(id)).A.run, 2, 'attach keeps the run')
  const opened = (await stepOk(tb, id, 'A', step.done)).task
  assert.deepEqual([stepsOf(opened).B.status, stepsOf(opened).B.run, stepsOf(opened).B.note], [status.inProgress, 3, undefined], json(stepsOf(opened).B))
  await staff(tb, id, 'B')
  await stepOk(tb, id, 'B', step.block, { block: AUTHORED.block })
  assert.equal(stepsOf(await tb.task(id)).B.run, 3, 'attach and block keep the run')
})
row(world, 'TBPF-ST-16', 'rewind clears decisions', 'J §2 rewind fix: R and B approved (decision approved), Z in_progress (v4: opened); redo of R clears the decision on R and on B (reset to pending); R then needs a fresh step review and Approve: attach keeps run 2, Send back keeps run 2, its session running again and the review filed again (a new record) leave the stage until Approve, which records approved and opens B', async (tb) => {
  const id = await taskWith(tb, 'rewind', [[reviewStep('R')], [reviewStep('B')], ['Z']])
  for (const n of ['R', 'B']) {
    const { recordId } = await inReview(tb, id, n)
    assert.equal((await approve(tb, { taskId: id, expectedVersion: (await tb.task(id)).version, reviewId: recordId })).status, ROUTE.status.ok, 'Approve of ' + n)
  }
  const approved = await tb.task(id)
  assert.deepEqual([stepsOf(approved).R.decision, stepsOf(approved).B.decision, stepsOf(approved).Z.status], [PROCEDURE.decision.approved, PROCEDURE.decision.approved, status.inProgress])
  const out = await stepOk(tb, id, 'R', step.redo)
  assertStatuses(out.task, { R: status.inProgress, B: status.pending, Z: status.pending })
  assert.deepEqual([stepsOf(out.task).R.decision, stepsOf(out.task).B.decision, stepsOf(out.task).R.run], [undefined, undefined, 2], 'decisions cleared: ' + json(out.task.procedure))
  const first = await inReview(tb, id, 'R')
  assert.equal(stepsOf(first.task).R.run, 2, 'attach keeps the run')
  assert.equal((await tb.post(SEND_BACK.route, { taskId: id, reviewId: first.recordId, feedback: SEND_BACK.feedback('rewind') })).status, ROUTE.status.ok)
  const sent = await tb.task(id)
  assert.deepEqual([stepsOf(sent).R.status, stepsOf(sent).R.run], [status.inProgress, 2], 'v4: Send back gives in_progress and keeps the run')
  await setWorker(tb, first.s, { running: true })
  await tb.taskWhen(id, (x) => sessionOf(x, first.s)?.state === SESSION_STATE.running, 'R runs again')
  await setWorker(tb, first.s, { running: false })
  await tb.taskWhen(id, (x) => sessionOf(x, first.s)?.state === SESSION_STATE.idle, 'R idle')
  await stepOk(tb, id, 'R', step.done, STEP_REVIEW)
  const again = await tb.task(id)
  const record = stepsOf(again).R.review_record
  assertStatuses(again, { R: status.awaitingReview, B: status.pending })
  assert.ok(record?.id && record.id !== first.recordId, 'a fresh step review: ' + json(record))
  assert.equal((await approve(tb, { taskId: id, expectedVersion: again.version, reviewId: record.id })).status, ROUTE.status.ok)
  const done = await tb.task(id)
  assertStatuses(done, { R: status.done, B: status.inProgress })
  assert.deepEqual([stepsOf(done).R.decision, stepsOf(done).B.decision], [PROCEDURE.decision.approved, undefined])
})
row(world, 'TBPF-ST-07', 'revise', 'revise replaces only the stages after the current one (the current step keeps its id, status and session; new steps are pending ps_ steps); an invalid revise is invalid-input and changes nothing; the library procedure is untouched', async (tb) => {
  const lib = await createProcedure(tb, bodyOf('revise lib', [['A'], ['B'], ['C']]))
  const id = await procedureTask(tb, 'revise', lib.id)
  const { bindingId } = await staff(tb, id, 'A')
  const before = await tb.task(id)
  const revise = (stages) => tb.tool(TOOL.step, { taskId: id, action: step.revise, stages })
  refusedWith(await revise(stagesOf([['P0', 'P1', 'P2', 'P3', 'P4', 'P5']])), code.invalidInput)
  assert.deepEqual((await tb.task(id)).procedure, before.procedure, 'an invalid revise changes nothing')
  assert.equal((await revise(stagesOf([['X'], ['Y', 'W']])))?.ok, true)
  const t = await tb.task(id)
  assert.deepEqual([t.procedure.stages.map((s) => s.steps.map((x) => x.name)), stepIdOf(t, 'A'), stepsOf(t).A.status, stepsOf(t).A.sessions], [[['A'], ['X'], ['Y', 'W']], stepIdOf(before, 'A'), status.inProgress, [bindingId]])
  for (const n of ['X', 'Y', 'W']) assert.ok(String(stepIdOf(t, n)).startsWith(PROCEDURE.stepPrefix) && stepsOf(t)[n].status === status.pending, n)
  const entry = (await listed(tb)).find((p) => p.id === lib.id)
  assert.deepEqual([entry?.version, entry?.stages?.map((s) => s.steps.map((x) => x.name))], [1, [['A'], ['B'], ['C']]])
})

row(world, 'TBPF-DT-03', 'review refusals', 'done of a review step: without a payload REVIEW_REQUIRED; with its session running REVIEW_SESSION_BUSY; with its target unreachable REVIEW_UNAVAILABLE; the step stays in_progress, nothing stopped', async (tb) => {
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
  assertStatuses(await tb.task(id), { R: status.inProgress })
  assert.deepEqual(await sessionOps(tb, from), [])
})
row(world, 'TBPF-ST-08', 'step review approve', '(updated, §0) done of a review step with a payload: the step awaiting_review with its record (kind step), the task awaiting_review, the session kept, nothing stopped, a Waiting-for-you review card keyed by the record id, no wake at an owner stop; Approve with that reviewId marks the step done (decision approved, its workers), stops then releases its session, advances (v4: B in_progress with no session, the task in_progress) and the card leaves', async (tb) => {
  const id = await taskWith(tb, 'step approve', [[reviewStep('R')], ['B']])
  const { s, bindingId } = await staff(tb, id, 'R')
  const from = await tb.call('coreBridgeCount')
  await stepOk(tb, id, 'R', step.done, STEP_REVIEW)
  const t = await tb.task(id)
  const record = stepsOf(t).R.review_record
  assert.deepEqual([t.status, stepsOf(t).R.status, record?.whatToReview, record?.kind, stepsOf(t).R.sessions, await sessionOps(tb, from)], [STATUS.awaitingReview, status.awaitingReview, AUTHORED.review.whatToReview, PROCEDURE.reviewKind.step, [bindingId], []], json(t))
  const r = await waitingRow(tb, id)
  assert.deepEqual([r?.cardId, r?.question?.id, r?.question?.header], [record.id, record.id, t.title], 'the review card (REVIEW_CARD): ' + json(r))
  // A step awaiting the owner's review never wakes Fishball, like an awaiting_review task.
  await tb.quiet()
  const mark = await tb.noticeMark()
  await tb.ownerTurn()
  assert.deepEqual(await tb.wakesOf(id, mark), [], 'a step review never wakes')
  const approveFrom = await tb.call('coreBridgeCount')
  assert.equal((await approve(tb, { taskId: id, expectedVersion: t.version, reviewId: record.id })).status, ROUTE.status.ok)
  const after = await tb.task(id)
  assertStatuses(after, { R: status.done, B: status.inProgress })
  assert.deepEqual([after.status, stepsOf(after).R.review_record ?? null, stepsOf(after).R.decision, stepsOf(after).R.workers, after.sessions, await waitingRow(tb, id)], [STATUS.inProgress, null, PROCEDURE.decision.approved, [s], [], undefined])
  await stoppedThenReleased(tb, approveFrom, s)
})
row(world, 'TBPF-ST-09', 'step review send back', '(v4 §4) Send back of a step review: the step and the task in_progress with no record, the idle session still attached, nothing stopped, one wake keyed owner:<reviewId>, the card gone; a step review whose session runs again is superseded: the step and the task in_progress without a record', async (tb) => {
  const id = await taskWith(tb, 'step send back', [[reviewStep('R')], ['B']])
  const { s, bindingId, recordId } = await inReview(tb, id, 'R')
  await tb.quiet()
  const [mark, from] = [await tb.noticeMark(), await tb.call('coreBridgeCount')]
  assert.equal((await tb.post(SEND_BACK.route, { taskId: id, reviewId: recordId, feedback: SEND_BACK.feedback('step') })).status, ROUTE.status.ok)
  await tb.quiet()
  const t = await tb.task(id)
  assertStatuses(t, { R: status.inProgress, B: status.pending })
  assert.deepEqual([t.status, stepsOf(t).R.review_record ?? null, stepsOf(t).R.sessions, Boolean(sessionOf(t, s)), await sessionOps(tb, from), await waitingRow(tb, id)], [STATUS.inProgress, null, [bindingId], true, [], undefined], json(t))
  const wakes = await tb.wakes(mark)
  assert.ok(wakes.length === 1 && String(wakes[0].dedupeKey).endsWith(SEND_BACK.dedupeEnd(recordId)), json(wakes.map((n) => n.dedupeKey)))
  const other = await taskWith(tb, 'step superseded', [[reviewStep('R')], ['B']])
  const running = await inReview(tb, other, 'R')
  await setWorker(tb, running.s, { running: true })
  const superseded = await tb.taskWhen(other, (x) => x.status === STATUS.inProgress, 'the running session moves the task')
  assertStatuses(superseded, { R: status.inProgress })
  assert.deepEqual([stepsOf(superseded).R.review_record ?? null, await waitingRow(tb, other)], [null, undefined])
})

row(world, 'TBPF-ST-14', 'drop and reopen', '(updated, §0) the owner\'s Drop of a task with a step in review: dropped, the snapshot kept (steps, stage) with the current unfinished step back to in_progress (v4) and no record, the done step kept; Reopen: in_progress with the same step statuses; attaching the open step staffs it (still in_progress)', async (tb) => {
  const id = await taskWith(tb, 'drop reopen', [['A'], [reviewStep('R')], ['B']])
  await ensureTaskSession(tb, id)
  await finish(tb, id, 'A')
  await inReview(tb, id, 'R')
  const before = await tb.task(id)
  assert.equal((await drop(tb, await ownerBodyOf(tb, id))).status, ROUTE.status.ok)
  const dropped = await tb.task(id)
  assertStatuses(dropped, { A: status.done, R: status.inProgress, B: status.pending }, 'after Drop')
  assert.deepEqual([dropped.status, dropped.procedure.stage, stepIdOf(dropped, 'R'), stepsOf(dropped).R.review_record ?? null], [STATUS.dropped, 1, stepIdOf(before, 'R'), null])
  assert.equal((await reopen(tb, await reopenBodyOf(tb, id))).status, ROUTE.status.ok)
  const reopened = await tb.task(id)
  assert.equal(reopened.status, STATUS.inProgress)
  assertStatuses(reopened, { A: status.done, R: status.inProgress, B: status.pending }, 'after Reopen')
  const { bindingId } = await staff(tb, id, 'R')
  assertStatuses(await tb.task(id), { R: status.inProgress })
  assert.deepEqual(stepsOf(await tb.task(id)).R.sessions, [bindingId])
  assert.equal((await tb.task(id)).status, STATUS.inProgress)
})