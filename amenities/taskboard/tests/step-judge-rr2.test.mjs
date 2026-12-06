// Regressions of the step judge's interleavings (review round 2, 2026-12-07; the reviewer's probes RR2-A…E, H): a redo
// that would undo the owner's review goes to Fishball, parallel steps keep their verdicts (a refused one is tried again), the close queue never waits on
// the host's turn check, a skipped round leaves no old handoff, and no judge line is written for a verdict not applied.
import assert from 'node:assert/strict'
import { until } from 'fishball-test-helpers/wait'
import { FAKE_CORE, FIXTURE, JUDGE, JUDGE_FIXTURE, MODEL, PROCEDURE, ROUTE, STATUS, WAIT } from './system/constants.mjs'
import { row } from './system/cases.mjs'
import { approve, bodyOf as ownerBodyOf, drop } from './system/owner.mjs'
import { json, sharedWorld } from './system/world.mjs'
import { STEP_REVIEW, finish, inReview, reviewStep, staff, stepAct, stepOf, stepOk, stepsOf, taskWith } from './system/procedures.mjs'
import { assertHandoff, handedOff, judgeLines, judgedStep, keyOf, reply, returnWith, sessionReturn, setModel, skipLines, verdictOf } from './system/judge.mjs'

const world = sharedWorld('tb-step-judge-rr2')
const { step } = PROCEDURE
const { verdict: V, skip: SKIP } = JUDGE
const X = JUDGE_FIXTURE
/** Test data: an owner Drop answered within this is not waiting behind the judge's 30 s current-turn check. */
const PROMPT_MS = JUDGE.deadlineMs / 6
const heldAtLeast = (tb, n) => until(async () => (await tb.call('judgeHeld')) >= n, WAIT.untilMs, WAIT.pollMs)
const brief = (task) => json(Object.fromEntries(Object.entries(stepsOf(task)).map(([n, s]) => [n, [s.status, s.decision ?? null, s.handoff ?? null]])))

/** A done verdict of session `s`'s return held in flight; answers {returned} (the return's promise) once the request is held. */
async function heldDone(tb, s, note) {
  await tb.quiet()
  await tb.call('judgeAnswers', { answers: [reply(verdictOf(V.done, note), { hold: true })] })
  const returned = sessionReturn(tb, s)
  assert.ok(await heldAtLeast(tb, 1), 'precondition: the request is in flight')
  return { returned }
}

// ---------------------------------------------------------------- P1: an owner's review is Fishball's
row(world, 'TBJ-RR2-01', 'P1 redo never undoes a review', 'the owner (2026-12-07): a redo verdict whose target is an owner-review step (approved), or whose rewind passes an approved review step, is handed to Fishball with its target; the approval stands', async (tb) => {
  await setModel(tb, MODEL)
  for (const [label, spec, before, target] of [
    ['target review', [[reviewStep('R')], [stepOf('A', { autoJudge: X.autoJudge('rr2 c1') })], ['Z']], [], 'R'],
    ['rewind past review', [['P'], [reviewStep('R')], [stepOf('A', { autoJudge: X.autoJudge('rr2 c2') })], ['Z']], ['P'], 'P'],
  ]) {
    const id = await taskWith(tb, label, spec)
    for (const name of before) await finish(tb, id, name)
    const { recordId } = await inReview(tb, id, 'R')
    assert.equal((await approve(tb, { taskId: id, expectedVersion: (await tb.task(id)).version, reviewId: recordId })).status, ROUTE.status.ok, 'precondition: R approved')
    const a = await staff(tb, id, 'A')
    await tb.quiet()
    const note = X.note(label)
    await returnWith(tb, a.s, [reply(verdictOf(V.redo, note, keyOf(target)))])
    const t = await handedOff(tb, id, 'A')
    assertHandoff(t, 'A', V.redo, note, stepsOf(t)[target].id)
    assert.deepEqual([stepsOf(t).R.status, stepsOf(t).R.decision], [STATUS.done, PROCEDURE.decision.approved], label + ': the approval stands: ' + brief(t))
  }
})

// ---------------------------------------------------------------- P2-2: parallel steps keep their verdicts
row(world, 'TBJ-RR2-02', 'P2-2 parallel verdicts', 'the judge re-checks its own step, not the task version: two parallel steps judged done at once are both done; a done in flight while Fishball staffs the sibling is applied; a redo refused because a sibling entered review meanwhile is tried again and handed to Fishball; no skip line', async (tb) => {
  await setModel(tb, MODEL)
  const both = await taskWith(tb, 'both done', [[stepOf('A', { autoJudge: X.autoJudge('rr2 a') }), stepOf('B', { autoJudge: X.autoJudge('rr2 b') })], ['Z']])
  const [a, b] = [await staff(tb, both, 'A'), await staff(tb, both, 'B')]
  await tb.quiet()
  await tb.call('judgeAnswers', { answers: [reply(verdictOf(V.done, X.note('a')), { hold: true }), reply(verdictOf(V.done, X.note('b')), { hold: true })] })
  const returns = [sessionReturn(tb, a.s), sessionReturn(tb, b.s)]
  assert.ok(await heldAtLeast(tb, 2), 'precondition: both requests in flight')
  await tb.call('judgeRelease')
  await Promise.all(returns)
  await tb.quiet()
  let t = await tb.task(both)
  assert.deepEqual([stepsOf(t).A.status, stepsOf(t).B.status, skipLines(t)], [STATUS.done, STATUS.done, []], 'both done: ' + brief(t) + ' ' + json(t.activity))
  const sibling = await taskWith(tb, 'sibling staffed', [[stepOf('A', { autoJudge: X.autoJudge('rr2 s') }), 'B'], ['Z']])
  const sa = await staff(tb, sibling, 'A')
  const { returned } = await heldDone(tb, sa.s, X.note('sibling'))
  await staff(tb, sibling, 'B')
  await tb.call('judgeRelease')
  await returned
  await tb.quiet()
  t = await tb.task(sibling)
  assert.deepEqual([stepsOf(t).A.status, stepsOf(t).B.status, skipLines(t)], [STATUS.done, STATUS.inProgress, []], 'A done, B staffed: ' + brief(t) + ' ' + json(t.activity))
  // A redo of P queued behind C's held close; B's review, queued first, makes it Fishball's: tried again, handed off.
  const flip = await taskWith(tb, 'route flips', [['P'], [stepOf('A', { autoJudge: X.autoJudge('rr2 flip') }), reviewStep('B'), 'C'], ['Z']])
  await finish(tb, flip, 'P')
  const [fa, , fc] = [await staff(tb, flip, 'A'), await staff(tb, flip, 'B'), await staff(tb, flip, 'C')]
  await tb.quiet()
  const note = X.note('flip')
  await tb.call('judgeAnswers', { answers: [reply(verdictOf(V.redo, note, keyOf('P')), { hold: true })] })
  const flipped = sessionReturn(tb, fa.s)
  assert.ok(await heldAtLeast(tb, 1), 'precondition: the request is in flight')
  await tb.call('coreSessionOps', { sessionId: fc.s, answers: { [FAKE_CORE.sessionStop]: FAKE_CORE.opAnswer.hold } })
  try {
    const skipped = stepAct(tb, flip, 'C', step.skip)
    assert.ok(await until(async () => (await tb.call('coreSessionOpsHeld')) > 0, WAIT.untilMs, WAIT.pollMs), 'precondition: C\'s close holds the queue')
    const reviewed = stepAct(tb, flip, 'B', step.done, STEP_REVIEW)
    await tb.quiet()
    await tb.call('judgeRelease')
    await tb.quiet()
    await tb.call('coreSessionOpsRelease')
    assert.deepEqual([(await skipped)?.ok, (await reviewed)?.ok], [true, true], 'C skipped, B in review: ' + json(await reviewed))
  } finally { await tb.call('coreSessionOpsReset') }
  await flipped
  t = await handedOff(tb, flip, 'A')
  assertHandoff(t, 'A', V.redo, note, stepsOf(t).P.id)
  assert.deepEqual([stepsOf(t).P.status, stepsOf(t).B.status, skipLines(t)], [STATUS.done, STATUS.awaitingReview, []], brief(t))
})

// ---------------------------------------------------------------- P2-3: the close queue never waits on the host
row(world, 'TBJ-RR2-03', 'P2-3 queue not held by turn check', 'the judge\'s current-turn check after the model call runs before the close queue: while it is held, the owner\'s Drop answers at once; the late done is then stale', async (tb) => {
  await setModel(tb, MODEL)
  const f = await judgedStep(tb, 'queue', [[stepOf('A', { autoJudge: X.autoJudge('rr2 e') })], ['Z']])
  const { returned } = await heldDone(tb, f.s, X.note('queue'))
  await tb.call('coreCurrentWorkHold', { value: true })
  try {
    await tb.call('judgeRelease')
    assert.ok(await until(async () => (await tb.call('coreCurrentWorkHeld')) > 0, WAIT.untilMs, WAIT.pollMs), 'precondition: the check is held')
    const started = Date.now()
    const r = await drop(tb, await ownerBodyOf(tb, f.id))
    const ms = Date.now() - started
    assert.equal(r.status, ROUTE.status.ok, 'the Drop')
    assert.ok(ms < PROMPT_MS, 'the Drop did not wait for the judge: ' + ms + ' ms')
  } finally { await tb.call('coreCurrentWorkHold', { value: false }) }
  await returned
  await tb.quiet()
  const t = await tb.task(f.id)
  assert.ok(t.status === STATUS.dropped && stepsOf(t).A.status !== STATUS.done && skipLines(t).includes(SKIP.stale), json([t.status, brief(t), t.activity]))
})

// ---------------------------------------------------------------- P3-4: a new round drops the old handoff
row(world, 'TBJ-RR2-04', 'P3-4 no stale handoff', 'a handoff (unsure), then the next return of the step is skipped (truncated): the old handoff is gone from the step', async (tb) => {
  await setModel(tb, MODEL)
  const f = await judgedStep(tb, 'stale handoff', [[stepOf('A', { autoJudge: X.autoJudge('rr2 d') })], ['Z']])
  await returnWith(tb, f.s, [reply(verdictOf(V.unsure, X.note('old round')))])
  await handedOff(tb, f.id, 'A')
  await returnWith(tb, f.s, [], { message: { text: FIXTURE.reportText('cut'), truncated: true } })
  await tb.quiet()
  const t = await tb.task(f.id)
  assert.deepEqual([stepsOf(t).A.status, stepsOf(t).A.handoff, skipLines(t)], [STATUS.inProgress, undefined, [SKIP.truncated]], brief(t))
})

// ---------------------------------------------------------------- P3-5: a judge line only for what was applied
row(world, 'TBJ-RR2-05', 'P3-5 line after apply', 'a done in flight while Fishball redoes and re-staffs the step, or while the owner turns the model off: no step-judge line, only the skip (stale, off)', async (tb) => {
  await setModel(tb, MODEL)
  const f = await judgedStep(tb, 'late done', [[stepOf('A', { autoJudge: X.autoJudge('rr2 h') })], ['Z']])
  let { returned } = await heldDone(tb, f.s, X.note('late'))
  await stepOk(tb, f.id, 'A', step.redo, { note: X.note('fishball redo') })
  await staff(tb, f.id, 'A')
  await tb.call('judgeRelease')
  await returned
  await tb.quiet()
  let t = await tb.task(f.id)
  assert.deepEqual([stepsOf(t).A.status, judgeLines(t), skipLines(t)], [STATUS.inProgress, [], [SKIP.stale]], json(t.activity))
  const g = await judgedStep(tb, 'off done', [[stepOf('A', { autoJudge: X.autoJudge('rr2 off') })], ['Z']])
  ;({ returned } = await heldDone(tb, g.s, X.note('off')))
  await setModel(tb, null)
  await tb.call('judgeRelease')
  await returned
  await tb.quiet()
  t = await tb.task(g.id)
  assert.deepEqual([stepsOf(t).A.status, judgeLines(t), skipLines(t)], [STATUS.inProgress, [], [SKIP.off]], json(t.activity))
  await setModel(tb, MODEL)
})
