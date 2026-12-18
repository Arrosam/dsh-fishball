// Regressions of the taskboard code review (2026-12-12, relayed by the lead; TBRR-C-*), written failing-first from the
// lead's requirement, not the implementation: a watching task's procedure is its reaction; it opens when the watch fires
// (run 1). A re-arm while the reaction is still in flight keeps it. When the next arm fires, a finished reaction is reset
// and its first stage opens again (run 2, a first-stage step accepts an attach), while a reaction still in flight at the
// fire is preserved. Covered: finishing between the re-arm and the fire by step done, step skip and the owner's Approve
// of a review step, each re-armed by the watching task's own Session (taskboard_watch_own; updated, A02 2026-12-19: main's
// taskboard_update (watching + watch) and taskboard_write_watch_hook {taskId} no longer arm, so the card is bound to its
// own task Session and re-arms itself; its first arm is seeded, ./watch-seed.mjs);
// the already-working path (finished before the re-arm); a reaction still in flight at the fire. Unit-integration rows
// over the board's own services (v4-support.mjs). Techniques: state transitions (armed → fired → in flight → re-armed →
// finished → fired), a decision table (finish action × re-arm surface), boundary on "finished" (in flight at the fire).
import assert from 'node:assert/strict'
import path from 'node:path'
import test from 'node:test'
import { importBound } from 'fishball-test-helpers/bind'
import { HOOK_DEF, REVIEW, STATUS, WATCH_STATE, answer, json, stepNamed, stepsOf, v4World } from './v4-support.mjs'

// The task table module imports DSH's own packages (peers), so it is imported bound to the current DSH like the row.
const { taskEntries } = await importBound(path.join(import.meta.dirname, '..', 'src', 'task-entries.js'))
/** A02: the own watch tool of a watching task's own task Session (test data: its session id and call id). */
const OWN = Object.freeze({ watch: 'taskboard_watch_own', role: 'task', session: (id) => 'session-fbtest-rr-' + id, callId: 'fbtest-rr-call' })

/** C §9: a step's run counts its openings (absent: 1). */
const runOf = (step) => step.run ?? 1
const PENDING = 'pending'
const ENDED = Object.freeze(['done', 'skipped'])
/** Test data: the timer of every arm (the re-arm's hook too) and the reaction [R] → [S] (R a review step on demand). */
const DELAY_MS = 60_000
const reaction = (review = false) => ({ name: 'fbtest rr reaction', stages: [{ steps: [{ name: 'R', review }] }, { steps: [{ name: 'S' }] }] })

const stepTool = (w, id, name, action, extra = {}) => answer(() => w.service.step({ taskId: id, stepId: stepNamed(w.task(id), name).id, action, ...extra }))
async function stepOk(w, id, name, action, extra) {
  const out = await stepTool(w, id, name, action, extra)
  assert.equal(out?.ok, true, 'precondition: step ' + name + ' ' + action + ': ' + json(out))
  await w.tick()
}
const attachStep = (w, id, name) => w.attach(id, { stepId: stepNamed(w.task(id), name).id })
/** The next DELAY_MS: the current arm fires. */
async function fire(w, id) {
  const armId = w.task(id).watch.id
  await w.tick(DELAY_MS)
  const watch = w.task(id).watch
  assert.deepEqual([watch.id, watch.state], [armId, WATCH_STATE.fired], 'the arm fired: ' + json(watch))
}
/** A watching task whose reaction opened at the first fire (run 1), with a session working on R. */
async function reacting(t, review = false) {
  const w = await v4World(t)
  const id = await w.watching('fbtest rr reaction task', HOOK_DEF.timer('fbtest rr reaction hook', DELAY_MS), { procedure: reaction(review) })
  const bound = await w.service.taskPort.bindTaskSession({ taskId: id, taskSessionId: OWN.session(id) })
  assert.equal(bound?.ok, true, 'precondition: bound to its own task Session: ' + json(bound))
  assert.ok(stepsOf(w.task(id)).every((s) => s.status === PENDING), 'precondition: unopened while armed')
  await fire(w, id)
  const r = stepNamed(w.task(id), 'R')
  assert.deepEqual([r.status, runOf(r), stepNamed(w.task(id), 'S').status], [STATUS.inProgress, 1, PENDING], 'the fire opened run 1: ' + json(w.task(id).procedure))
  const session = await attachStep(w, id, 'R')
  return { w, id, session }
}

/** The re-arm surfaces: [label, rearm(w, id)]. Updated, A02: the one surface left is the task's own Session. */
const REARM = Object.freeze([
  ['taskboard_watch_own (its own Session)', async (w, id) => {
    const agent = Object.freeze({ id: OWN.session(id) })
    const entry = taskEntries({ service: w.service, agent, identity: { role: OWN.role, sessionId: agent.id, taskId: id } }).find((e) => e.name === OWN.watch)
    const out = await entry.execute({ taskId: id, hook: HOOK_DEF.timer('fbtest rr rearm hook', DELAY_MS) }, { callId: OWN.callId, rootCallId: OWN.callId, agent, signal: new AbortController().signal })
    assert.equal(out?.ok, true, 'precondition: re-armed: ' + json(out))
  }],
])
/** A re-arm, asserting the in-flight reaction is kept (R in_progress, run 1, its session still bound to it). */
async function rearmInFlight(w, id, rearm, session) {
  const before = w.task(id).watch.id
  await rearm(w, id)
  const task = w.task(id)
  assert.deepEqual([task.status, task.watch.state, task.watch.id !== before], [STATUS.watching, WATCH_STATE.armed, true], 'a new arm: ' + json(task.watch))
  const r = stepNamed(task, 'R')
  assert.deepEqual([r.status, runOf(r)], [STATUS.inProgress, 1], 'the in-flight reaction is kept: ' + json(task.procedure))
  const bound = w.doc().bindings.filter((b) => b.taskId === id && b.endedAt === null && b.sessionId === session)
  assert.deepEqual(bound.map((b) => b.stepId), [r.id], 'its session stays on R')
}
/** The ways to finish the reaction: [label, needs a review step, finish(w, id)]. */
const FINISH = Object.freeze([
  ['step done', false, async (w, id) => {
    await stepOk(w, id, 'R', 'done')
    await attachStep(w, id, 'S')
    await stepOk(w, id, 'S', 'done')
  }],
  ['step skip', false, async (w, id) => {
    await stepOk(w, id, 'R', 'skip')
    await stepOk(w, id, 'S', 'skip')
  }],
  ['the owner\'s Approve of a review step', true, async (w, id) => {
    await stepOk(w, id, 'R', 'done', { review: REVIEW })
    const reviewId = stepNamed(w.task(id), 'R').review_record?.id
    assert.ok(reviewId, 'precondition: R awaits the owner: ' + json(stepNamed(w.task(id), 'R')))
    const out = await answer(() => w.service.approve({ taskId: id, expectedVersion: w.task(id).version, reviewId }))
    assert.equal(out?.ok, true, 'precondition: approved: ' + json(out))
    await w.tick()
    await stepOk(w, id, 'S', 'skip')
  }],
])
function assertFinished(w, id) {
  const task = w.task(id)
  assert.ok(stepsOf(task).every((s) => ENDED.includes(s.status)), 'precondition: the reaction finished: ' + json(task.procedure))
  assert.equal(task.status, STATUS.watching, 'a watching task\'s status never follows its steps')
}
/** At the fire a finished reaction is reset and its first stage opens: run 2, S pending, an attach to R accepted. */
async function assertReopened(w, id) {
  const task = w.task(id)
  const [r, s] = [stepNamed(task, 'R'), stepNamed(task, 'S')]
  assert.deepEqual([task.status, r.status, runOf(r), s.status], [STATUS.watching, STATUS.inProgress, 2, PENDING], 'run 2 opened: ' + json(task.procedure))
  const out = await w.attachTool(id, { stepId: r.id })
  assert.equal(out?.ok, true, 'an attach to a first-stage step works: ' + json(out))
}

test('TBRR-C-DT-01: re-armed while the reaction is in flight (kept), the reaction then finished (' + FINISH.map(([l]) => l).join(' / ') + '), the next fire resets it and opens its first stage: run 2, an attach to R accepted (never PROCEDURE_COMPLETE); for each re-arm surface (' + REARM.map(([l]) => l).join(' / ') + ')', async (t) => {
  for (const [finishLabel, review, finish] of FINISH) {
    for (const [rearmLabel, rearm] of REARM) {
      await t.test(finishLabel + ', re-armed by ' + rearmLabel, async (t) => {
        const { w, id, session } = await reacting(t, review)
        await rearmInFlight(w, id, rearm, session)
        await finish(w, id)
        assertFinished(w, id)
        assert.equal(w.task(id).watch.state, WATCH_STATE.armed, 'precondition: still armed')
        await fire(w, id)
        await assertReopened(w, id)
      })
    }
  }
})

test('TBRR-C-ST-01: the already-working path: the reaction finished before the re-arm, then the fire opens run 2 (an attach to R accepted)', async (t) => {
  for (const [rearmLabel, rearm] of REARM) {
    await t.test(rearmLabel, async (t) => {
      const { w, id } = await reacting(t)
      await FINISH[0][2](w, id)
      assertFinished(w, id)
      await rearm(w, id)
      assert.equal(w.task(id).watch.state, WATCH_STATE.armed)
      await fire(w, id)
      await assertReopened(w, id)
    })
  }
})

test('TBRR-C-ST-02: a reaction still in flight when the next arm fires is preserved, not reset: R stays in_progress at run 1 with its session bound, S pending; finishing it afterwards and the fire after the next re-arm opens run 2', async (t) => {
  for (const [rearmLabel, rearm] of REARM) {
    await t.test(rearmLabel, async (t) => {
      const { w, id, session } = await reacting(t)
      await rearmInFlight(w, id, rearm, session)
      await fire(w, id)
      const task = w.task(id)
      const r = stepNamed(task, 'R')
      assert.deepEqual([r.status, runOf(r), stepNamed(task, 'S').status], [STATUS.inProgress, 1, PENDING], 'preserved: ' + json(task.procedure))
      const bound = w.doc().bindings.filter((b) => b.taskId === id && b.endedAt === null && b.sessionId === session)
      assert.deepEqual(bound.map((b) => b.stepId), [r.id], 'its session stays on R')
      await FINISH[0][2](w, id)
      assertFinished(w, id)
      await rearm(w, id)
      await fire(w, id)
      await assertReopened(w, id)
    })
  }
})
