// Procedure steps as task-like units (the owner, m06828–m06870; docs/design/taskboard-procedure §0; TBPS-*): the task's
// status derived from its current steps, step blocks and their resolved hooks, an unstaffed step's persistent wake (the
// owner's correction of 2026-12-06: no wake limit, never blocked by the host), a quiet procedure task created blocked (v4:
// its procedure unopened), and the owner's decisions per review id (step and final). v4 §4: steps have no todo; an opened
// step with no session is in_progress ("Needs a session"), written "unstaffed" here.
// Step done / review / Drop / Reopen / PROCEDURE_INCOMPLETE: procedure-flow; the parallel wakes: procedure-parallel.
import assert from 'node:assert/strict'
import { until } from 'fishball-test-helpers/wait'
import { AUTHORED, PROCEDURE, ROUTE, SESSION_STATE, STATUS, TOOL, WAIT, WAKE_GAP_MS } from './system/constants.mjs'
import { inputs, refusedWith, row, setWorker } from './system/cases.mjs'
import { approve } from './system/owner.mjs'
import {
  STEP_REVIEW, assertStatuses, assertStepEntry, finish, inReview, reviewStep, staff, startedTask, stepIdOf, stepOk,
  stepsOf, taskWith,
} from './system/procedures.mjs'
import { stateIs } from './system/waiting.mjs'
import { json, sharedWorld } from './system/world.mjs'

const world = sharedWorld('tb-procedure-steps')
const { status, step } = PROCEDURE
/** Test data: [Prep] → [A ‖ B] → [Z]; the parallel stage is stage index 1. */
const STAGE = 1
const specOf = (a = 'A', b = 'B') => [['Prep'], [a, b], ['Z']]
/** §0 step block: the task's → blocked evidence (a reason and a hook) on one step. */
const blockStep = (tb, id, name, block = AUTHORED.block) => stepOk(tb, id, name, step.block, { block })
// Harness: a time hook that resolves well before the next owner turn (which first waits out the wake gap).
const SOON_MS = WAKE_GAP_MS / 10

/** v4: a row's step left as the stage opened it: in_progress with no session. */
const UNSTAFFED = 'unstaffed'
/** The status a row's step reads (an unstaffed step reads in_progress). */
const readsAs = (how) => (how === UNSTAFFED ? status.inProgress : how)
/** How a row brings one current step to a status (review needs a review step; done / skipped advance nothing alone). */
const TO = Object.freeze({
  [UNSTAFFED]: async () => {},
  [status.inProgress]: (tb, id, n) => staff(tb, id, n),
  [status.blocked]: async (tb, id, n) => { await staff(tb, id, n); await blockStep(tb, id, n) },
  [status.awaitingReview]: (tb, id, n) => inReview(tb, id, n),
  [status.done]: (tb, id, n) => finish(tb, id, n),
  [status.skipped]: (tb, id, n) => stepOk(tb, id, n, step.skip),
})
/** [A's status (or UNSTAFFED), B's, the task's derived status, or null: the stage advanced (Z in_progress, the task in_progress)]. */
const DERIVED = Object.freeze([
  [status.blocked, status.inProgress, STATUS.blocked],
  [status.blocked, UNSTAFFED, STATUS.blocked],
  [status.blocked, status.awaitingReview, STATUS.blocked],
  [status.awaitingReview, UNSTAFFED, STATUS.awaitingReview],
  [status.awaitingReview, status.inProgress, STATUS.awaitingReview],
  [UNSTAFFED, status.inProgress, STATUS.inProgress],
  [UNSTAFFED, status.done, STATUS.inProgress],
  [status.inProgress, status.done, STATUS.inProgress],
  [status.done, status.skipped, null],
])
row(world, 'TBPS-DT-02', 'derived status', '§0, v4 §4: blocked > awaiting_review > in_progress over the current steps (' + DERIVED.map(([a, b, t]) => a + ' + ' + b + ' → ' + (t ?? 'advance')).join('; ') + '): the task reads the highest, its blockedReason the blocked step\'s; all done / skipped opens the next stage in the same commit (its step in_progress with no session, the task in_progress)', async (tb) => {
  await inputs(DERIVED.map(([a, b, t]) => [a + ' + ' + b, a, b, t]), async (label, a, b, expected) => {
    const review = (s) => (s === status.awaitingReview ? reviewStep : (n) => n)
    const id = await startedTask(tb, label, specOf(review(a)('A'), review(b)('B')))
    // The higher-priority status last, so no row passes through an earlier advance.
    for (const [name, s] of [['B', b], ['A', a]]) await TO[s](tb, id, name)
    const t = await tb.task(id)
    if (expected === null) {
      assertStatuses(t, { A: readsAs(a), B: readsAs(b), Z: status.inProgress })
      assert.deepEqual([t.procedure.stage, t.status, stepsOf(t).Z.sessions], [STAGE + 1, STATUS.inProgress, []], 'advanced: ' + json(t))
      return
    }
    assertStatuses(t, { A: readsAs(a), B: readsAs(b), Z: status.pending })
    const blocked = Object.values(stepsOf(t)).find((s) => s.status === status.blocked)
    assert.deepEqual([t.procedure.stage, t.status, t.blockedReason ?? null], [STAGE, expected, blocked?.blockedReason ?? null], json(t))
  })
})

row(world, 'TBPS-DT-03', 'step block', '§0 block {stepId, block}: on a pending step (a later stage) STEP_NOT_OPEN (nothing written); from in_progress the step blocked with its block and the task blocked; its time hook resolves with the step still blocked, and the next stop wakes that step with its session and the blocked instruction; only its session running returns it (and the task) to in_progress', async (tb) => {
  const id = await startedTask(tb, 'step block', [['Prep'], ['A'], ['Z']])
  const revision = (await tb.read()).revision
  refusedWith(await tb.tool(TOOL.step, { taskId: id, stepId: stepIdOf(await tb.task(id), 'Z'), action: step.block, block: AUTHORED.block }), PROCEDURE.code.stepNotOpen)
  assert.equal((await tb.read()).revision, revision, 'the refusal writes nothing')
  const { s } = await staff(tb, id, 'A')
  const hook = { kind: AUTHORED.block.hook.kind, at: Date.now() + SOON_MS }
  const out = await blockStep(tb, id, 'A', { reason: AUTHORED.block.reason, hook })
  assertStatuses(out.task, { A: status.blocked })
  assert.deepEqual([out.task.status, stepsOf(out.task).A.block?.reason], [STATUS.blocked, AUTHORED.block.reason], json(out.task))
  assert.ok(await until(async () => Boolean(stepsOf(await tb.task(id)).A.block?.unlockedAt), SOON_MS + WAIT.untilMs, WAIT.pollMs), 'the hook resolves')
  const t = await tb.task(id)
  assertStatuses(t, { A: status.blocked }, 'still blocked once resolved')
  await tb.quiet()
  const mark = await tb.noticeMark()
  await tb.ownerTurn()
  const wakes = await tb.wakesOf(id, mark)
  assert.equal(wakes.length, 1, json(wakes.map((n) => n.text)))
  assertStepEntry(wakes[0], t, 'A', [s])
  await setWorker(tb, s, { running: true })
  // The host applies session-driven statuses at its next evaluation (as for tasks): wait for the outcome.
  await tb.taskWhen(id, (x) => stateIs(s, SESSION_STATE.running)(x) && stepsOf(x).A.status === status.inProgress && x.status === STATUS.inProgress, 'a running session lifts the step block (A and the task in_progress)')
})

/** Test data: consecutive settled stops an unstaffed step keeps waking at (more than any bound). */
const STOPS = 4
row(world, 'TBPS-ST-06', 'unstaffed step persists', '§0 (the owner\'s correction, 2026-12-06: no wake limit), v4 §4: a started task\'s unstaffed step B (in_progress, no session) wakes at each of ' + STOPS + ' consecutive settled stops (>= ' + WAKE_GAP_MS + ' ms apart, a new key each, its own entry) and is never blocked by the host (B and the task stay in_progress); an attach staffs it (B and the task in_progress). A procedure task created blocked on a pending hook beside it keeps its procedure unopened and is never named', async (tb) => {
  const id = await startedTask(tb, 'unstaffed persists', [['Prep'], ['B']])
  const passive = await taskWith(tb, 'held', [['A', 'B']], { status: STATUS.blocked, block: AUTHORED.block })
  const t = await tb.task(id)
  await tb.quiet()
  const mark = await tb.noticeMark()
  for (let n = 1; n <= STOPS; n += 1) await tb.ownerTurn()
  const wakes = await tb.wakesOf(id, mark)
  assert.equal(wakes.length, STOPS, 'one wake per stop: ' + json(wakes.map((n) => n.text)))
  assert.equal(new Set(wakes.map((n) => n.dedupeKey)).size, STOPS, 'a new key each')
  for (const [i, n] of wakes.entries()) {
    assertStepEntry(n, t, 'B')
    if (i > 0) assert.ok(n.at - wakes[i - 1].at >= WAKE_GAP_MS, 'the gap apart')
  }
  assert.deepEqual(await tb.wakesOf(passive, mark), [], 'a blocked procedure task on a pending hook is quiet')
  assertStatuses(await tb.task(passive), { A: status.pending, B: status.pending }, 'its procedure stays unopened')
  const still = await tb.task(id)
  assert.deepEqual([stepsOf(still).B.status, stepsOf(still).B.blockedReason ?? null, still.status, still.blockedReason ?? null], [status.inProgress, null, STATUS.inProgress, null], 'never blocked by the host: ' + json(still))
  const { bindingId } = await staff(tb, id, 'B')
  const started = await tb.task(id)
  assert.deepEqual([stepsOf(started).B.status, stepsOf(started).B.sessions, started.status], [status.inProgress, [bindingId], STATUS.inProgress], json(started))
})

/** Approve of `name`'s review (`version`: the expectedVersion, default current); answers the route's answer. */
async function approveStep(tb, id, reviewId, version) {
  return approve(tb, { taskId: id, expectedVersion: version ?? (await tb.task(id)).version, reviewId })
}
/** A refused decision: not 200, ok false, and the board's revision unchanged. */
async function refusedDecision(tb, r, revision, label) {
  assert.ok(r.status !== ROUTE.status.ok && r.json?.ok === false, label + ' is refused: ' + r.status + ' ' + r.text)
  assert.equal((await tb.read()).revision, revision, label + ' changes nothing')
}
row(world, 'TBPS-ST-07', 'decisions by review id', '§0 with two sibling review steps in review (kind step, the task awaiting_review): Approve of A\'s reviewId ends A only (B keeps its review, the stage holds, the task not done); repeating it and a stale Approve of B are refused and change nothing; Approve of B advances (Z in_progress, v4); Z done with a review files the final one (kind final) and only its Approve makes the task done', async (tb) => {
  const id = await startedTask(tb, 'decisions', specOf(reviewStep('A'), reviewStep('B')))
  const a = await inReview(tb, id, 'A')
  await inReview(tb, id, 'B')
  const t = await tb.task(id)
  const recordB = stepsOf(t).B.review_record
  assert.deepEqual([t.status, stepsOf(t).A.review_record?.kind, recordB?.kind], [STATUS.awaitingReview, PROCEDURE.reviewKind.step, PROCEDURE.reviewKind.step], json(t))
  assert.equal((await approveStep(tb, id, a.recordId)).status, ROUTE.status.ok, 'Approve of A')
  const after = await tb.task(id)
  assertStatuses(after, { A: status.done, B: status.awaitingReview, Z: status.pending })
  assert.deepEqual([after.procedure.stage, stepsOf(after).B.review_record?.id, after.status], [STAGE, recordB.id, STATUS.awaitingReview], 'B and the stage untouched: ' + json(after))
  const revision = (await tb.read()).revision
  await refusedDecision(tb, await approveStep(tb, id, a.recordId), revision, 'a repeated Approve of A')
  await refusedDecision(tb, await approveStep(tb, id, recordB.id, t.version), revision, 'a stale Approve of B')
  assert.equal((await approveStep(tb, id, recordB.id)).status, ROUTE.status.ok, 'Approve of B')
  const next = await tb.task(id)
  assertStatuses(next, { A: status.done, B: status.done, Z: status.inProgress })
  assert.equal(next.procedure.stage, STAGE + 1)
  await staff(tb, id, 'Z')
  await stepOk(tb, id, 'Z', step.done, STEP_REVIEW)
  const final = await tb.task(id)
  assert.deepEqual([final.status, final.review?.kind, final.procedure.complete], [STATUS.awaitingReview, PROCEDURE.reviewKind.final, true], json(final))
  assert.equal((await approveStep(tb, id, final.review.id)).status, ROUTE.status.ok, 'Accept of the final review')
  assert.equal((await tb.task(id)).status, STATUS.done)
})