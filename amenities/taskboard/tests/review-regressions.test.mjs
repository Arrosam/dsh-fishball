// Regressions of the taskboard code review (2026-12-12, relayed by the lead; TBRR-A-*), written failing-first from the
// lead's requirements, not the implementation: a FINAL review (task-level awaiting_review with {whatToReview,
// howToVerify}) needs the task's procedure, if any, complete (every stage ended), at submission (taskboard_update) and at
// the owner's Approve; step reviews stay independent; Send back and dropping stay allowed. Unit-integration rows over the
// board's own services (v4-support.mjs: the real store, service and scheduler) — the surfaces behind taskboard_update,
// taskboard_step, taskboard_attach and the owner's Approve / Send back / Drop routes. "A board written by a previous
// build" is the stored document written directly and opened by a new world (the strict reader, no service write).
// Techniques: a decision table (procedure state × task state → refused or accepted), boundary values on "every stage
// ended" (one step left / the last step done or skipped), state transitions (submit → approve / send back / drop).
import assert from 'node:assert/strict'
import test from 'node:test'
import { BLOCK, PROCEDURE, REVIEW, STATUS, START, answer, json, refused, stepNamed, stepsOf, v4World } from './v4-support.mjs'

/** The lead's requirement [A]: the refusal code of an incomplete procedure. */
const INCOMPLETE = 'PROCEDURE_INCOMPLETE'
/** C §9: a step that has ended (its stage ends when every step has). */
const ENDED = Object.freeze(['done', 'skipped'])
const PENDING = 'pending'
/** C §5: a final review's kind. */
const FINAL = 'final'
/** Test data: Send back's feedback. */
const FEEDBACK = 'fbtest rr send back'
/** Test data: a hook instant that has passed after one tick of DUE_MS. */
const DUE_MS = 60_000
const FILE = Object.freeze({ status: STATUS.awaitingReview, review: REVIEW })

/** The current stage's unfinished steps as the refusal lists them: [{id, status}]. */
function unfinished(task) {
  const stage = task.procedure.stages[task.procedure.stage] ?? { steps: [] }
  return stage.steps.filter((s) => !ENDED.includes(s.status)).map(({ id, status }) => ({ id, status }))
}
const byId = (a, b) => a.id.localeCompare(b.id)
/** PROCEDURE_INCOMPLETE listing exactly the unfinished current-stage steps; nothing written to the task. */
function assertIncomplete(w, out, before, label) {
  refused(out, INCOMPLETE)
  assert.deepEqual([...(out.steps ?? [])].sort(byId), unfinished(before).sort(byId), label + ': the unfinished current-stage steps: ' + json(out))
  const after = w.task(before.id)
  assert.deepEqual([after.status, after.version, after.review ?? null], [before.status, before.version, before.review ?? null], label + ': nothing written: ' + json(after))
}
/** taskboard_step on the named step. */
const stepTool = (w, id, name, action, extra = {}) => answer(() => w.service.step({ taskId: id, stepId: stepNamed(w.task(id), name).id, action, ...extra }))
async function stepOk(w, id, name, action, extra) {
  const out = await stepTool(w, id, name, action, extra)
  assert.equal(out?.ok, true, 'precondition: step ' + name + ' ' + action + ': ' + json(out))
  await w.tick()
}
/** A session attached to the named step, then that step done (extra: its review). */
async function finishStep(w, id, name, extra) {
  await w.attach(id, { stepId: stepNamed(w.task(id), name).id })
  await stepOk(w, id, name, 'done', extra)
}
const approve = (w, id, reviewId = w.task(id).review?.id) => answer(() => w.service.approve({ taskId: id, expectedVersion: w.task(id).version, reviewId }))
const sendBack = (w, id, reviewId = w.task(id).review?.id) => answer(() => w.service.sendBack({ taskId: id, reviewId, feedback: FEEDBACK }))
const ownerDrop = (w, id) => answer(() => w.service.drop({ taskId: id, expectedVersion: w.task(id).version }))
const isoIn = (w, ms) => new Date(w.now() + ms).toISOString()

// ---------------------------------------------------------------- submission: refused while the procedure is incomplete
/**
 * [label, make(w): answers the task id in the state under test]. Every row: taskboard_update {status: awaiting_review,
 * review} → PROCEDURE_INCOMPLETE with the unfinished current-stage steps, nothing written.
 */
const INCOMPLETE_SUBMISSIONS = Object.freeze([
  ['unopened: created blocked on a future time hook, one pending step, no session', (w) => w.addOne('fbtest rr time', { status: STATUS.blocked, block: BLOCK.time(), procedure: PROCEDURE([['A']]) })],
  ['unopened: created blocked on a dependency (an open work task)', async (w) => {
    const source = await w.addOne('fbtest rr source')
    return w.addOne('fbtest rr dep', { status: STATUS.blocked, block: BLOCK.dependency(source), procedure: PROCEDURE([['A']]) })
  }],
  ['unopened: its time hook resolved (unlocked in place), no session attached yet', async (w) => {
    const id = await w.addOne('fbtest rr time resolved', { status: STATUS.blocked, block: BLOCK.time(isoIn(w, DUE_MS)), procedure: PROCEDURE([['A']]) })
    await w.tick(DUE_MS + 1000)
    assert.ok(w.task(id).block?.unlockedAt != null, 'precondition: the hook resolved: ' + json(w.task(id).block))
    return id
  }],
  ['unopened: its dependency resolved (the source done), no session attached yet', async (w) => {
    const source = await w.addOne('fbtest rr resolved source')
    const id = await w.addOne('fbtest rr dep resolved', { status: STATUS.blocked, block: BLOCK.dependency(source), procedure: PROCEDURE([['A', 'B']]) })
    await w.ok({ id: source, status: STATUS.done })
    await w.tick()
    assert.ok(w.task(id).block?.unlockedAt != null, 'precondition: the dependency resolved: ' + json(w.task(id).block))
    return id
  }],
  ['running: stage 1 open, two unstaffed steps', (w) => w.addOne('fbtest rr running', { status: STATUS.inProgress, procedure: PROCEDURE([['A', 'B'], ['C']]) })],
  ['running: a parallel stage with A done and B still open (only B listed)', async (w) => {
    const id = await w.addOne('fbtest rr parallel', { status: STATUS.inProgress, procedure: PROCEDURE([['A', 'B'], ['C']]) })
    await finishStep(w, id, 'A')
    return id
  }],
  ['running: one step left (stage 1 ended, the last stage\'s only step open)', async (w) => {
    const id = await w.addOne('fbtest rr one left', { status: STATUS.inProgress, procedure: PROCEDURE([['A', 'B'], ['C']]) })
    await finishStep(w, id, 'A')
    await stepOk(w, id, 'B', 'skip')
    assert.equal(stepNamed(w.task(id), 'C').status, STATUS.inProgress, 'precondition: the last stage is open')
    return id
  }],
])
test('TBRR-A-DT-01: a final review on a work task whose procedure is not complete is refused PROCEDURE_INCOMPLETE (the unfinished current-stage steps listed, nothing written): ' + INCOMPLETE_SUBMISSIONS.map(([l]) => l).join('; '), async (t) => {
  for (const [label, make] of INCOMPLETE_SUBMISSIONS) {
    await t.test(label, async (t) => {
      const w = await v4World(t)
      const id = await make(w)
      const before = w.task(id)
      assertIncomplete(w, await w.update({ id, ...FILE }), before, label)
      // A refused review never reaches the owner.
      assert.notEqual(w.task(id).status, STATUS.awaitingReview, label)
    })
  }
})

/** A board written by a previous build: the stored document with patch applied to task id, opened by a new world. */
async function previousBuild(t, w, id, patch) {
  const doc = structuredClone(w.doc())
  patch(doc.tasks.find((x) => x.id === id))
  return v4World(t, { doc })
}
/** Stored patches: a final review filed on an incomplete procedure (the previous build accepted it); in_progress unopened. */
function storedReview(task) {
  delete task.block
  task.status = STATUS.awaitingReview
  task.review = { id: 'review:fbtest-rr-' + task.id, kind: FINAL, createdAt: START, ...REVIEW }
}
function storedInProgress(task) {
  delete task.block
  task.status = STATUS.inProgress
}

test('TBRR-A-DT-02: re-filing (and filing from a stored state) counts as a submission: a task already awaiting_review — by its review step (derived), or by a stored final review on an unopened procedure — and a stored in_progress task with an unopened procedure are refused PROCEDURE_INCOMPLETE; nothing written', async (t) => {
  await t.test('awaiting_review by a review step: re-filing a final review', async (t) => {
    const w = await v4World(t)
    const id = await w.addOne('fbtest rr refile step', { status: STATUS.inProgress, procedure: { name: 'fbtest rr', stages: [{ steps: [{ name: 'R', review: true }] }, { steps: [{ name: 'N' }] }] } })
    await finishStep(w, id, 'R', { review: REVIEW })
    const before = w.task(id)
    assert.deepEqual([before.status, stepNamed(before, 'R').status], [STATUS.awaitingReview, STATUS.awaitingReview], 'precondition: ' + json(before))
    assertIncomplete(w, await w.update({ id, ...FILE }), before, 'step review')
    assert.ok(stepNamed(w.task(id), 'R').review_record?.id, 'the step review is kept')
  })
  for (const [label, patch, procedure] of [
    ['a stored final review on an unopened procedure: re-filing', storedReview, PROCEDURE([['A']])],
    ['a stored in_progress task with an unopened procedure (no session): filing', storedInProgress, PROCEDURE([['A', 'B']])],
  ]) {
    await t.test(label, async (t) => {
      const w0 = await v4World(t)
      const id = await w0.addOne('fbtest rr stored', { status: STATUS.blocked, block: BLOCK.time(), procedure })
      const w = await previousBuild(t, w0, id, patch)
      const before = w.task(id)
      assert.ok(stepsOf(before).every((s) => s.status === PENDING), 'precondition: unopened: ' + json(before.procedure))
      assertIncomplete(w, await w.update({ id, ...FILE }), before, label)
    })
  }
})

// ---------------------------------------------------------------- submission: still accepted
test('TBRR-A-DT-03: a final review is still accepted without a procedure, and once the procedure is complete (its last step done, or skipped): awaiting_review with the review (kind final)', async (t) => {
  for (const [label, make] of [
    ['no procedure', (w) => w.addOne('fbtest rr plain')],
    ['the last step done without a review (complete, in_progress)', async (w) => {
      const id = await w.addOne('fbtest rr done', { status: STATUS.inProgress, procedure: PROCEDURE([['A'], ['B']]) })
      await finishStep(w, id, 'A')
      await finishStep(w, id, 'B')
      return id
    }],
    ['the last step skipped (complete)', async (w) => {
      const id = await w.addOne('fbtest rr skipped', { status: STATUS.inProgress, procedure: PROCEDURE([['A'], ['B']]) })
      await finishStep(w, id, 'A')
      await stepOk(w, id, 'B', 'skip')
      return id
    }],
  ]) {
    await t.test(label, async (t) => {
      const w = await v4World(t)
      const id = await make(w)
      assert.ok(stepsOf(w.task(id)).every((s) => ENDED.includes(s.status)), 'precondition: complete: ' + json(w.task(id).procedure))
      assert.equal(w.task(id).status, STATUS.inProgress, 'precondition')
      const out = await w.update({ id, ...FILE })
      assert.equal(out?.ok, true, json(out))
      const task = w.task(id)
      assert.deepEqual([task.status, task.review?.kind, task.review?.whatToReview, task.review?.howToVerify], [STATUS.awaitingReview, FINAL, REVIEW.whatToReview, REVIEW.howToVerify], json(task))
    })
  }
})
test('TBRR-A-ST-01: the last step done carrying a final review still moves the task to awaiting_review with that review (kind final); the earlier stage\'s done files no final review', async (t) => {
  const w = await v4World(t)
  const id = await w.addOne('fbtest rr last', { status: STATUS.inProgress, procedure: PROCEDURE([['A'], ['B']]) })
  await finishStep(w, id, 'A')
  assert.equal(w.task(id).review, undefined, 'no final review before the last stage')
  await finishStep(w, id, 'B', { review: REVIEW })
  const task = w.task(id)
  assert.deepEqual([task.status, task.review?.kind, task.review?.whatToReview], [STATUS.awaitingReview, FINAL, REVIEW.whatToReview], json(task))
  assert.ok(stepsOf(task).every((s) => ENDED.includes(s.status)), 'complete: ' + json(task.procedure))
})

// ---------------------------------------------------------------- approval
/** A stored final review on task id (its procedure made by make) and a work task blocked on it by a dependency. */
async function storedWithDependent(t, make) {
  const w0 = await v4World(t)
  const id = await make(w0)
  const dependent = await w0.addOne('fbtest rr dependent', { status: STATUS.blocked, block: BLOCK.dependency(id) })
  const w = await previousBuild(t, w0, id, storedReview)
  assert.deepEqual([w.task(id).status, w.task(id).review?.kind], [STATUS.awaitingReview, FINAL], 'precondition: the stored review: ' + json(w.task(id)))
  return { w, id, dependent }
}
const STORED = Object.freeze({
  unopened: ['an unopened procedure (created blocked)', (w) => w.addOne('fbtest rr stored unopened', { status: STATUS.blocked, block: BLOCK.time(), procedure: PROCEDURE([['A']]) })],
  running: ['a running procedure (stage 1 open)', (w) => w.addOne('fbtest rr stored running', { status: STATUS.inProgress, procedure: PROCEDURE([['A', 'B'], ['C']]) })],
  oneLeft: ['a running procedure with one step left', async (w) => {
    const id = await w.addOne('fbtest rr stored one left', { status: STATUS.inProgress, procedure: PROCEDURE([['A'], ['B']]) })
    await finishStep(w, id, 'A')
    return id
  }],
})
test('TBRR-A-ST-02: the owner\'s Approve of a final review stored by a previous build on a task whose procedure is incomplete is refused PROCEDURE_INCOMPLETE: the task stays awaiting_review with its review (nothing written), is not done, and a task blocked on it by a dependency stays blocked and pending (not released), also after an evaluation and a stop', async (t) => {
  for (const [label, make] of Object.values(STORED)) {
    await t.test(label, async (t) => {
      const { w, id, dependent } = await storedWithDependent(t, make)
      const before = w.task(id)
      refused(await approve(w, id), INCOMPLETE)
      const task = w.task(id)
      assert.deepEqual([task.status, task.review?.id, task.version], [STATUS.awaitingReview, before.review.id, before.version], label + ': the refusal writes nothing: ' + json(task))
      const notReleased = (when) => {
        const dep = w.task(dependent)
        assert.deepEqual([dep.status, dep.block?.unlockedAt, dep.block?.resolution], [STATUS.blocked, undefined, undefined], label + ': not released ' + when + ': ' + json(dep.block))
      }
      notReleased('at the refusal')
      // Later evaluations may re-derive a running procedure's status (not this requirement); the task is still never done.
      await w.tick()
      await w.stop()
      assert.notEqual(w.task(id).status, STATUS.done, label + ': never done')
      notReleased('after an evaluation and a stop')
    })
  }
})
test('TBRR-A-ST-03: the owner\'s Send back of such a stored final review still works: in_progress, the review closed; the dependent stays blocked', async (t) => {
  for (const [label, make] of Object.values(STORED)) {
    await t.test(label, async (t) => {
      const { w, id, dependent } = await storedWithDependent(t, make)
      const out = await sendBack(w, id)
      assert.equal(out?.ok, true, json(out))
      const task = w.task(id)
      assert.deepEqual([task.status, task.review ?? null], [STATUS.inProgress, null], json(task))
      assert.deepEqual([w.task(dependent).status, w.task(dependent).block?.unlockedAt], [STATUS.blocked, undefined])
    })
  }
})
test('TBRR-A-ST-04: a final review filed by the last step done (complete procedure) is approved as before: done, and the task blocked on it by a dependency is released', async (t) => {
  const w = await v4World(t)
  const id = await w.addOne('fbtest rr approve complete', { status: STATUS.inProgress, procedure: PROCEDURE([['A']]) })
  const dependent = await w.addOne('fbtest rr approve dependent', { status: STATUS.blocked, block: BLOCK.dependency(id) })
  await finishStep(w, id, 'A', { review: REVIEW })
  assert.equal(w.task(id).status, STATUS.awaitingReview, 'precondition')
  const out = await approve(w, id)
  assert.equal(out?.ok, true, json(out))
  await w.tick()
  assert.equal(w.task(id).status, STATUS.done)
  const block = w.task(dependent).block
  assert.ok(block?.unlockedAt != null, 'released: ' + json(w.task(dependent)))
  assert.equal(block.resolution?.taskId, id, json(block))
})

// ---------------------------------------------------------------- step reviews stay independent
/** Test data: [R (review) ‖ P] → [N]. */
const REVIEW_STEP = Object.freeze({ name: 'fbtest rr review step', stages: [{ steps: [{ name: 'R', review: true }, { name: 'P' }] }, { steps: [{ name: 'N' }] }] })
async function stepInReview(t) {
  const w = await v4World(t)
  const id = await w.addOne('fbtest rr step review', { status: STATUS.inProgress, procedure: REVIEW_STEP })
  await finishStep(w, id, 'R', { review: REVIEW })
  const r = stepNamed(w.task(id), 'R')
  assert.ok(r.status === STATUS.awaitingReview && r.review_record?.id, 'precondition: R awaits the owner: ' + json(r))
  return { w, id, reviewId: r.review_record.id }
}
test('TBRR-A-ST-05: a review step\'s review is decided while the procedure is incomplete: Approve ends that step (done) and the procedure advances (with P done, the next stage opens); Send back returns it to in_progress', async (t) => {
  await t.test('Approve', async (t) => {
    const { w, id, reviewId } = await stepInReview(t)
    const out = await approve(w, id, reviewId)
    assert.equal(out?.ok, true, json(out))
    await w.tick()
    assert.deepEqual([stepNamed(w.task(id), 'R').status, stepNamed(w.task(id), 'N').status], [STATUS.done, PENDING], 'R ended; P still open')
    await finishStep(w, id, 'P')
    assert.equal(stepNamed(w.task(id), 'N').status, STATUS.inProgress, 'the procedure advanced: ' + json(w.task(id).procedure))
    assert.notEqual(w.task(id).status, STATUS.done, 'a step approval never closes the task')
  })
  await t.test('Send back', async (t) => {
    const { w, id, reviewId } = await stepInReview(t)
    const out = await sendBack(w, id, reviewId)
    assert.equal(out?.ok, true, json(out))
    assert.deepEqual([stepNamed(w.task(id), 'R').status, w.task(id).status], [STATUS.inProgress, STATUS.inProgress], json(w.task(id).procedure))
  })
})

// ---------------------------------------------------------------- dropping stays allowed
test('TBRR-A-DT-04: dropping a task whose procedure is incomplete stays allowed, by Fishball (taskboard_update dropped) and by the owner\'s Drop: unopened, running, and a stored final review on an incomplete procedure', async (t) => {
  const fresh = (make) => async (t) => { const w = await v4World(t); return { w, id: await make(w) } }
  const MAKE = Object.freeze([
    ['unopened', fresh(STORED.unopened[1])],
    ['running', fresh(STORED.running[1])],
    ['a stored final review', (t) => storedWithDependent(t, STORED.unopened[1])],
  ])
  const BY = Object.freeze([
    ['Fishball', (w, id) => w.update({ id, status: STATUS.dropped })],
    ['the owner', (w, id) => ownerDrop(w, id)],
  ])
  for (const [state, make] of MAKE) {
    for (const [who, drop] of BY) {
      await t.test(who + ' drops ' + state, async (t) => {
        const { w, id } = await make(t)
        const out = await drop(w, id)
        assert.equal(out?.ok, true, json(out))
        assert.equal(w.task(id).status, STATUS.dropped)
      })
    }
  }
})
