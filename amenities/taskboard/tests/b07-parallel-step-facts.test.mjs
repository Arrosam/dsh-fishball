/**
 * B07-3: an unbound step of a parallel current stage emits only a step fact to its owning task Session, never a
 * parent-task unattended nudge; staffing the sibling without completing the first step emits no new unattended fact;
 * redoing the step increments its run and invalidates the prior run's fact while the new run's unbound step derives
 * a fresh fact to the task Session. Written from the handoff requirements only (black box). Unit level: the real
 * board row (index.js apply), real store/derive/publisher/scheduler, the task-lane harness's fake core recording
 * manager.enqueueWake and boardQueue.enqueueForTask calls and lane records (./task-lane/world.mjs).
 */
import assert from 'node:assert/strict'
import test from 'node:test'
import { LANE_DATA, iso, laneWorld, settle } from './task-lane/world.mjs'
import { BLOCK, PROCEDURE, SESSION_STATE, START, STATUS, json } from './v4-support.mjs'

const B07 = Object.freeze({
  producer: 'fishball-taskboard',
  step: Object.freeze({ one: 'fbtest-b07-step-one', two: 'fbtest-b07-step-two' }),
  worker: Object.freeze({ one: 'session-fbtest-b07-worker-one', two: 'session-fbtest-b07-worker-two' }),
  farMs: 30 * 24 * 3_600_000,
  parentReason: 'no session is attached',
  stepReason: 'no session',
  redoNote: 'fbtest b07 redo the unbound step',
})

const stepNamed = (card, name) => {
  const found = (card?.procedure?.stages ?? []).flatMap((s) => s.steps).find((s) => s.name === name)
  assert.ok(found, 'step ' + name + ' reads on the card: ' + json(card?.procedure))
  return found
}
const stepIdOf = (card, name) => stepNamed(card, name).id
const unitsOf = (record) => record?.payloadRef?.units ?? []
/** Assert a record is a step fact of taskId's own Session for exactly the named step, never a parent/task-wide nudge. */
function assertStepFact(w, record, { taskId, taskSession, stepId, label }) {
  assert.equal(record.wake, true, label + ': waking fact: ' + json(record))
  assert.equal(record.source, B07.producer, label + ': from the board')
  assert.equal(record.target?.kind, 'task', label + ': addressed to the task lane: ' + json(record.target))
  assert.equal(record.target?.sessionId, taskSession, label + ': to the owning task Session: ' + json(record.target))
  assert.deepEqual(record.delivery, { taskId, generation: record.delivery?.generation }, label + ': delivery names task A: ' + json(record.delivery))
  assert.ok(Number.isInteger(record.delivery?.generation) && record.delivery.generation >= 1, label + ': delivery generation')
  assert.deepEqual(record.payloadRef?.taskIds, [taskId], label + ': payload names only A: ' + json(record.payloadRef))
  const units = unitsOf(record)
  assert.equal(units.length, 1, label + ': exactly one unit: ' + json(record.payloadRef))
  assert.equal(units[0].id, stepId, label + ': the unit is the unbound step: ' + json(units[0]))
  assert.equal(typeof units[0].edge, 'string', label + ': a current edge: ' + json(units[0]))
  assert.ok(!json(record.payloadRef).includes(B07.parentReason), label + ': not a parent-task reason')
}
function assertNoParentRecord(records, label) {
  for (const record of records) {
    for (const unit of unitsOf(record)) assert.ok(typeof unit.id === 'string' && unit.id.length > 0, label + ': every unit is a step unit, no parent task unit: ' + json(record))
  }
}
/** Two bound tasks, both quiet (blocked on a far hook); A has a parallel two-step procedure, both steps unbound and unopened. */
async function seed(w) {
  const b = await w.add('B bystander', { status: STATUS.blocked, block: BLOCK.time(iso(START + B07.farMs)) })
  const a = await w.add('A parallel', { status: STATUS.blocked, block: BLOCK.time(iso(START + B07.farMs)), procedure: PROCEDURE([[B07.step.one, B07.step.two]]) })
  const aSession = w.core.sessionOf(a)
  const bSession = w.core.sessionOf(b)
  assert.ok(aSession && bSession, 'precondition: both cards have their own task Session')
  assert.deepEqual([w.laneOf(a), w.laneOf(b), w.core.main.calls.length], [[], [], 0], 'precondition: a quiet seed before the stage opens')
  const card = await w.card(a)
  const one = stepIdOf(card, B07.step.one)
  const two = stepIdOf(card, B07.step.two)
  return { a, b, aSession, bSession, one, two }
}
/** Opens stage 1 by binding step 1 to a running work session; answers the one new fact of unbound step 2. */
async function openWithStep1Running(w, scene, mark) {
  await w.attach(scene.a, B07.worker.one, SESSION_STATE.running, { stepId: scene.one })
  await w.observeTargets()
  const s = w.since(mark)
  assert.deepEqual(s.mainEvents, [], 'never manager.enqueueWake for A: ' + json(s.mainEvents))
  assert.deepEqual(s.lane(scene.b), [], 'task B gets nothing')
  const facts = s.lane(scene.a)
  assert.equal(facts.length, 1, 'exactly one new fact on A\'s lane: ' + json(facts.map((r) => ({ key: r.key, payloadRef: r.payloadRef }))))
  assertStepFact(w, facts[0], { taskId: scene.a, taskSession: scene.aSession, stepId: scene.two, label: 'unbound step 2' })
  const text = w.present(facts[0])
  assert.ok(text.includes(scene.two) && text.includes(B07.step.two), 'the fact names step 2: ' + text)
  assert.ok(!text.includes(scene.one) && !text.includes(B07.step.one), 'it does not name the staffed running step 1: ' + text)
  assert.ok(text.includes(B07.stepReason), 'it gives the step\'s no-session reason: ' + text)
  assert.ok(!text.includes(B07.parentReason), 'it is not a parent-task unattended notice: ' + text)
  assert.equal(w.core.view.isCurrent(facts[0]), true, 'the step fact is current')
  return facts[0]
}

test('B07-3 (EP step unit): with step 1 bound to a running work session and step 2 unbound, only step 2\'s step fact is published to task A\'s own task Session (never main, never B, no parent-task unattended nudge); staffing step 2 without completing step 1 adds no new unattended fact or main nudge and makes the queued step fact no longer current', async (t) => {
  const w = await laneWorld(t)
  const scene = await seed(w)
  const mark = w.mark()
  const callsBefore = w.core.laneCalls.length
  const mainBefore = w.core.main.calls.length
  const fact = await openWithStep1Running(w, scene, mark)

  const calls = w.core.laneCalls.slice(callsBefore)
  assert.ok(calls.length >= 1 && calls.every((c) => c.taskId === scene.a), 'directed publication only to task A: ' + json(calls.map((c) => c.taskId)))
  for (const call of calls) {
    assert.equal(call.receipt, 'queued')
    for (const event of call.events) assertStepFact(w, { ...event, target: { kind: 'task', sessionId: scene.aSession }, delivery: { taskId: scene.a, generation: 1 }, source: event.source ?? B07.producer }, { taskId: scene.a, taskSession: scene.aSession, stepId: scene.two, label: 'queued event' })
  }
  assert.equal(w.core.main.calls.length, mainBefore, 'no main enqueueWake or notice')
  assertNoParentRecord(w.laneOf(scene.a), 'initial fact')
  const card1 = await w.card(scene.a)
  assert.deepEqual([card1.status, card1.procedure.stage], [STATUS.inProgress, 0], 'the stage stays current with one running step')
  assert.equal(stepNamed(card1, B07.step.one).status, 'in_progress')
  assert.equal(stepNamed(card1, B07.step.one).sessions.length, 1)
  assert.deepEqual(stepNamed(card1, B07.step.two).sessions, [])

  // Staff step 2 with a running work session, without completing step 1.
  const mark2 = w.mark()
  const callsBefore2 = w.core.laneCalls.length
  const mainBefore2 = w.core.main.calls.length
  await w.attach(scene.a, B07.worker.two, SESSION_STATE.running, { stepId: scene.two })
  await w.observeTargets()
  const s2 = w.since(mark2)
  assert.deepEqual(s2.lanes, [], 'no new fact on any lane after staffing step 2: ' + json(s2.lanes.map((r) => ({ key: r.key, payloadRef: r.payloadRef, delivery: r.delivery }))))
  assert.deepEqual(s2.mainEvents, [], 'no parent-task nudge / main event after staffing step 2: ' + json(s2.mainEvents))
  assert.equal(w.core.laneCalls.length, callsBefore2, 'no new directed publication after staffing step 2')
  assert.equal(w.core.main.calls.length, mainBefore2, 'no new main call after staffing step 2')
  assert.equal(w.core.view.isCurrent(fact), false, 'the previously queued step fact is no longer current once step 2 is staffed')
  assertNoParentRecord(w.laneOf(scene.a), 'after staffing step 2')
  assert.deepEqual(w.laneOf(scene.b), [], 'B gets nothing')
  const card2 = await w.card(scene.a)
  assert.deepEqual([card2.status, card2.procedure.stage], [STATUS.inProgress, 0], 'step 1 is not completed; the stage stays 0')
  assert.equal(stepNamed(card2, B07.step.one).status, 'in_progress')
  assert.equal(stepNamed(card2, B07.step.one).sessions.length, 1)
  assert.equal(stepNamed(card2, B07.step.two).status, 'in_progress')
  assert.equal(stepNamed(card2, B07.step.two).sessions.length, 1)
  assert.equal(w.core.sessionOf(scene.a), scene.aSession, 'A keeps the same task Session')
  await settle()
})

test('B07-3-REDO (run-count/unit invalidation): redoing the unbound step increments its run; the prior run\'s fact becomes not current/obsolete and the new run\'s unbound step derives one fresh current step fact to the owning task Session, never main or B', async (t) => {
  const w = await laneWorld(t)
  const scene = await seed(w)
  const mark = w.mark()
  const fact1 = await openWithStep1Running(w, scene, mark)
  const run1 = stepNamed(await w.card(scene.a), B07.step.two).run ?? 1
  assert.equal(run1, 1, 'precondition: step 2 is in run 1')
  assert.equal(w.core.view.isCurrent(fact1), true)

  const mark2 = w.mark()
  const callsBefore = w.core.laneCalls.length
  const mainBefore = w.core.main.calls.length
  const redone = await w.tool('taskboard_step', { taskId: scene.a, stepId: scene.two, action: 'redo', note: B07.redoNote })
  assert.equal(redone?.ok, true, 'redo succeeds: ' + json(redone))
  await w.observeTargets()
  const card = await w.card(scene.a)
  const two = stepNamed(card, B07.step.two)
  assert.deepEqual([two.status, two.run, two.sessions], ['in_progress', 2, []], 'step 2 is in_progress at run 2 with no session: ' + json(two))
  assert.equal(card.procedure.stage, 0, 'the stage stays current')
  assert.equal(stepNamed(card, B07.step.one).sessions.length, 1, 'step 1 keeps its running session')

  const s2 = w.since(mark2)
  assert.deepEqual(s2.mainEvents, [], 'no main enqueueWake/parent nudge on redo: ' + json(s2.mainEvents))
  assert.deepEqual(s2.lane(scene.b), [], 'B gets nothing')
  const fresh = s2.lane(scene.a)
  assert.equal(fresh.length, 1, 'exactly one fresh fact on A\'s lane for the new run: ' + json(fresh.map((r) => ({ key: r.key, payloadRef: r.payloadRef }))))
  const fact2 = fresh[0]
  assert.notEqual(fact2.key, fact1.key, 'a fresh fact key/edge for the new run')
  assert.notEqual(unitsOf(fact2)[0]?.edge, unitsOf(fact1)[0]?.edge, 'a fresh unit edge for the new run')
  assertStepFact(w, fact2, { taskId: scene.a, taskSession: scene.aSession, stepId: scene.two, label: 'run 2 unbound step' })
  assert.equal(w.core.view.isCurrent(fact2), true, 'the new run\'s fact is current')
  assert.equal(w.core.view.isCurrent(fact1), false, 'the prior run\'s fact is no longer current')
  assert.equal(w.core.view.isObsolete(fact1), true, 'the prior run\'s fact is obsolete')
  const text = w.present(fact2)
  assert.ok(text.includes(scene.two) && text.includes(B07.step.two), 'the fresh fact names step 2: ' + text)
  assert.ok(!text.includes(scene.one) && !text.includes(B07.step.one), 'it does not name the staffed running step 1: ' + text)
  assert.ok(text.includes('run 2'), 'the fresh fact reflects run 2: ' + text)
  assert.ok(!text.includes(B07.parentReason), 'no parent-task unattended reason: ' + text)
  const calls = w.core.laneCalls.slice(callsBefore)
  assert.ok(calls.length >= 1 && calls.every((c) => c.taskId === scene.a && c.events.length >= 1 && c.events.every((e) => unitsOf(e).length === 1 && unitsOf(e)[0].id === scene.two)), 'new directed publications only name step 2 on A: ' + json(calls.map((c) => ({ taskId: c.taskId, units: c.events.flatMap((e) => unitsOf(e)) }))))
  assert.equal(w.core.main.calls.length, mainBefore, 'no main call after redo')
  assertNoParentRecord(w.laneOf(scene.a), 'after redo')
  assert.equal(w.core.sessionOf(scene.a), scene.aSession, 'A keeps the same task Session')
  await settle()
})
