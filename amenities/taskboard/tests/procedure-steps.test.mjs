// Procedure steps as task-like units (the owner, m06828–m06870; docs/design/taskboard-procedure §0; TBPS-*): the task's
// status derived from its current steps, step blocks and their resolved hooks, a todo step's persistent wake (the owner's
// correction of 2026-12-06: no wake limit, never blocked by the host), a passive never-attached procedure task, and the
// owner's decisions per review id (step and final).
// Step done / review / Drop / Reopen / PROCEDURE_INCOMPLETE: procedure-flow; the parallel wakes: procedure-parallel.
import assert from 'node:assert/strict'
import { until } from 'fishball-test-helpers/wait'
import { AUTHORED, CODE, PROCEDURE, ROUTE, SESSION_STATE, STATUS, TOOL, WAIT, WAKE_GAP_MS } from './system/constants.mjs'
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

/** How a row brings one current step to a status (review needs a review step; done / skipped advance nothing alone). */
const TO = Object.freeze({
  [status.todo]: async () => {},
  [status.inProgress]: (tb, id, n) => staff(tb, id, n),
  [status.blocked]: async (tb, id, n) => { await staff(tb, id, n); await blockStep(tb, id, n) },
  [status.awaitingReview]: (tb, id, n) => inReview(tb, id, n),
  [status.done]: (tb, id, n) => finish(tb, id, n),
  [status.skipped]: (tb, id, n) => stepOk(tb, id, n, step.skip),
})
/** [A's status, B's status, the task's derived status, or null: the stage advanced (Z todo, the task todo)]. */
const DERIVED = Object.freeze([
  [status.blocked, status.inProgress, STATUS.blocked],
  [status.blocked, status.awaitingReview, STATUS.blocked],
  [status.awaitingReview, status.todo, STATUS.awaitingReview],
  [status.awaitingReview, status.inProgress, STATUS.awaitingReview],
  [status.todo, status.inProgress, STATUS.todo],
  [status.todo, status.done, STATUS.todo],
  [status.inProgress, status.done, STATUS.inProgress],
  [status.done, status.skipped, null],
])
row(world, 'TBPS-DT-02', 'derived status', '§0: blocked > awaiting_review > todo > in_progress over the current steps (' + DERIVED.map(([a, b, t]) => a + ' + ' + b + ' → ' + (t ?? 'advance')).join('; ') + '): the task reads the highest, its blockedReason the blocked step\'s; all done / skipped opens the next stage in the same commit (its step todo, the task todo)', async (tb) => {
  await inputs(DERIVED.map(([a, b, t]) => [a + ' + ' + b, a, b, t]), async (label, a, b, expected) => {
    const review = (s) => (s === status.awaitingReview ? reviewStep : (n) => n)
    const id = await startedTask(tb, label, specOf(review(a)('A'), review(b)('B')))
    // The higher-priority status last, so no row passes through an earlier advance.
    for (const [name, s] of [['B', b], ['A', a]]) await TO[s](tb, id, name)
    const t = await tb.task(id)
    if (expected === null) {
      assertStatuses(t, { A: a, B: b, Z: status.todo })
      assert.deepEqual([t.procedure.stage, t.status], [STAGE + 1, STATUS.todo], 'advanced: ' + json(t))
      return
    }
    assertStatuses(t, { A: a, B: b, Z: status.pending })
    const blocked = Object.values(stepsOf(t)).find((s) => s.status === status.blocked)
    assert.deepEqual([t.procedure.stage, t.status, t.blockedReason ?? null], [STAGE, expected, blocked?.blockedReason ?? null], json(t))
  })
})

row(world, 'TBPS-DT-03', 'step block', '§0 block {stepId, block}: from a todo step STATUS_TRANSITION_NOT_ALLOWED (nothing written); from in_progress the step blocked with its block and the task blocked; its time hook resolves with the step still blocked, and the next stop wakes that step with its session and the blocked instruction; only its session running returns it (and the task) to in_progress', async (tb) => {
  const id = await startedTask(tb, 'step block', [['Prep'], ['A'], ['Z']])
  const revision = (await tb.read()).revision
  refusedWith(await tb.tool(TOOL.step, { taskId: id, stepId: stepIdOf(await tb.task(id), 'A'), action: step.block, block: AUTHORED.block }), CODE.notAllowed)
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

/** Test data: consecutive settled stops a todo step keeps waking at (more than any bound). */
const STOPS = 4
row(world, 'TBPS-ST-06', 'todo step persists', '§0 (the owner\'s correction, 2026-12-06: no wake limit): a started task\'s todo step B wakes at each of ' + STOPS + ' consecutive settled stops (>= ' + WAKE_GAP_MS + ' ms apart, a new key each, its own entry) and is never blocked by the host (B and the task stay todo); an attach starts it (B and the task in_progress). A never-attached procedure task beside it is a passive todo, never named', async (tb) => {
  const id = await startedTask(tb, 'todo persists', [['Prep'], ['B']])
  const passive = await taskWith(tb, 'passive', [['A', 'B']])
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
  assert.deepEqual(await tb.wakesOf(passive, mark), [], 'a never-attached procedure task is a passive todo')
  const still = await tb.task(id)
  assert.deepEqual([stepsOf(still).B.status, stepsOf(still).B.blockedReason ?? null, still.status, still.blockedReason ?? null], [status.todo, null, STATUS.todo, null], 'never blocked by the host: ' + json(still))
  await staff(tb, id, 'B')
  const started = await tb.task(id)
  assert.deepEqual([stepsOf(started).B.status, started.status], [status.inProgress, STATUS.inProgress], json(started))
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
row(world, 'TBPS-ST-07', 'decisions by review id', '§0 with two sibling review steps in review (kind step, the task awaiting_review): Approve of A\'s reviewId ends A only (B keeps its review, the stage holds, the task not done); repeating it and a stale Approve of B are refused and change nothing; Approve of B advances (Z todo); Z done with a review files the final one (kind final) and only its Approve makes the task done', async (tb) => {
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
  assertStatuses(next, { A: status.done, B: status.done, Z: status.todo })
  assert.equal(next.procedure.stage, STAGE + 1)
  await staff(tb, id, 'Z')
  await stepOk(tb, id, 'Z', step.done, STEP_REVIEW)
  const final = await tb.task(id)
  assert.deepEqual([final.status, final.review?.kind, final.procedure.complete], [STATUS.awaitingReview, PROCEDURE.reviewKind.final, true], json(final))
  assert.equal((await approveStep(tb, id, final.review.id)).status, ROUTE.status.ok, 'Accept of the final review')
  assert.equal((await tb.task(id)).status, STATUS.done)
})