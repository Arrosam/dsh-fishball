/**
 * TB2b owner facts routing tests (requirement 4): final approval completion, step approval information,
 * send-back instruction and reopen instruction are addressed to the owning Project manager for
 * manager-level facts (even when the task has its own Session), and to the task Session where the
 * requirement keeps them task-owned. Default p_default routes to main through enqueueForProject when
 * wired (or the transitional manager.enqueueWake fallback), never a dual copy. Whole-close recovery
 * preserves the pending completion marker, settles once and publishes once to the owning Project.
 *
 * By design there is no give-up / abnormal-exit failure notice fact (owner decision, 2026-12-20): a task
 * that errors or ends abnormally leaves its sessions idle and the idle follow-up already wakes its owner.
 * No failure fact is expected here; completion remains the only approval manager fact.
 */
import assert from 'node:assert/strict'
import test from 'node:test'
import { setImmediate } from 'node:timers/promises'
import { COMPLETION, SCHEDULE } from '../src/constants/scheduling.js'
import { STATUS, TB2B, json, openTb2b } from './tb2b/world.mjs'
import { ids } from './unit/scheduler.mjs'

const A = TB2B.project.a.id
const P_DEFAULT = TB2B.defaultProject
const completionKey = (reviewId) => SCHEDULE.notice.owner + reviewId
const flatten = (calls) => calls.flatMap((call) => (Array.isArray(call) ? call : [call]))

/** Calls on Project lanes for one event key. */
const projectCallsFor = (calls, key) => calls.filter((call) => call.events.some((event) => event.key === key))
const projectEventsFor = (calls, key) => calls.flatMap((call) => call.events.filter((event) => event.key === key).map((event) => ({ call, event })))

test('TB2b-OWNER-DT-01 final approval completion in a non-Default Project goes to its Project manager whether or not the task has its own Session; no main or task-lane copy', async (t) => {
  const w = await openTb2b(t)
  const plain = await w.add(A, TB2B.title('approve plain'))
  const bound = await w.add(A, TB2B.title('approve bound'))
  await w.bindTask(bound, TB2B.taskSession('approve-bound'))
  const plainReview = await w.fileReview(plain)
  const boundReview = await w.fileReview(bound)
  await w.tick()
  await w.flush()
  const mark = w.mark()

  for (const [label, taskId, reviewId] of [['unbound', plain, plainReview], ['own task Session', bound, boundReview]]) {
    const before = w.mark()
    const out = await w.approve(taskId, reviewId)
    assert.equal(out?.ok, true, label + ': approve succeeds: ' + json(out))
    await w.flush()
    await w.tick()
    await w.flush()
    const key = completionKey(reviewId)
    const since = w.since(before)
    const events = projectEventsFor(since.projectCalls, key)
    assert.equal(events.length, 1, label + ': one completion event on Project lane A: ' + json(since.projectCalls))
    const { call, event } = events[0]
    assert.deepEqual([call.projectId, call.taskId], [A, null], label + ': closed completion routed to owning Project A with project-level taskId null stamp')
    assert.equal(event.wake, true, label + ': completion fact wakes the Project manager')
    assert.equal(event.source, 'fishball-taskboard')
    assert.equal(event.payloadRef.projectId, A, label + ': payloadRef projectId A')
    assert.deepEqual(event.payloadRef.taskIds, [taskId], label + ': payloadRef taskIds')
    assert.equal(event.payloadRef.closed, true, label + ': completion fact marked closed: ' + json(event))
    assert.ok(String(event.summary).includes(taskId), label + ': completion names its task')
    assert.deepEqual(since.mainCalls, [], label + ': never a main copy')
    assert.deepEqual(since.laneCalls, [], label + ': approval completion is manager-level, never task lane')
    const fact = w.task(taskId)
    assert.equal(fact.status, STATUS.done, label + ': task done')
    assert.equal(w.doc().facts?.[key] ?? undefined, undefined, label + ': published completion fact cleared')
  }
  assert.deepEqual(w.since(mark).mainCalls, [], 'no main wake for any non-Default approval')
})

test('TB2b-OWNER-DT-02 Default Project final approval reaches main only through p_default -> enqueueForProject when wired; transitional fallback uses manager.enqueueWake; no dual copy', async (t) => {
  // Wired core: p_default via enqueueForProject, no manager.enqueueWake.
  const wired = await openTb2b(t)
  const a = await wired.add(P_DEFAULT, TB2B.title('approve default wired'))
  const ra = await wired.fileReview(a)
  await wired.tick()
  await wired.flush()
  const markWired = wired.mark()
  assert.equal((await wired.approve(a, ra))?.ok, true, 'approve default task')
  await wired.flush()
  await wired.tick()
  const wiredEvents = projectEventsFor(wired.since(markWired).projectCalls, completionKey(ra))
  assert.equal(wiredEvents.length, 1, 'one p_default completion event: ' + json(wired.since(markWired).projectCalls))
  assert.deepEqual([wiredEvents[0].call.projectId, wiredEvents[0].call.taskId], [P_DEFAULT, null], 'p_default closed completion uses project-level taskId null stamp')
  assert.equal(wiredEvents[0].event.payloadRef.projectId, P_DEFAULT, 'p_default projectId kept for core resolution')
  assert.deepEqual(wired.since(markWired).mainCalls, [], 'wired p_default never calls manager.enqueueWake')

  // Transitional core without enqueueForProject: p_default falls back to main wake.
  const legacy = await openTb2b(t, { withProjectCallback: false })
  const b = await legacy.add(P_DEFAULT, TB2B.title('approve default legacy'))
  const rb = await legacy.fileReview(b)
  await legacy.tick()
  await legacy.flush()
  const markLegacy = legacy.mark()
  assert.equal((await legacy.approve(b, rb))?.ok, true, 'approve default task on transitional wiring')
  await legacy.flush()
  await legacy.tick()
  const mainEvents = flatten(legacy.since(markLegacy).mainCalls).filter((event) => event.key === completionKey(rb))
  assert.equal(mainEvents.length, 1, 'transitional p_default completion wakes main once: ' + json(legacy.since(markLegacy).mainCalls))
  assert.equal(mainEvents[0].payloadRef.projectId, P_DEFAULT, 'p_default projectId kept')
  assert.deepEqual(legacy.since(markLegacy).projectCalls, [], 'no project-lane call without callback')
})

test('TB2b-OWNER-DT-03 step approval information fact is non-waking and addressed to owning Project manager', async (t) => {
  const w = await openTb2b(t)
  const procedure = { name: 'fbtest tb2b step procedure', stages: [{ steps: [{ name: 'R1', review: true }, { name: 'R2', review: true }] }] }
  const task = await w.add(A, TB2B.title('step approve'), { procedure })
  const steps = w.task(task).procedure.stages[0].steps
  const reviewIds = {}
  for (const step of steps) {
    await w.attach(task, TB2B.worker('step-' + step.name), { stepId: step.id })
    const filed = await w.step({ taskId: task, stepId: step.id, action: 'done', review: TB2B.review('step-' + step.name) })
    assert.equal(filed?.ok, true, 'precondition: step review filed for ' + step.name + ': ' + json(filed))
    reviewIds[step.name] = w.task(task).procedure.stages[0].steps.find((item) => item.id === step.id).review_record.id
  }
  await w.tick()
  await w.flush()
  const mark = w.mark()
  const reviewId = reviewIds.R1
  const out = await w.approve(task, reviewId)
  assert.equal(out?.ok, true, 'step approval accepted: ' + json(out))
  assert.equal(w.task(task).status, STATUS.awaitingReview, 'precondition: task still awaits the owner after one step approval')
  await w.flush()
  await w.tick()
  await w.flush()
  const key = completionKey(reviewId)
  const since = w.since(mark)
  const events = projectEventsFor(since.projectCalls, key)
  assert.equal(events.length, 1, 'one step-approval information fact on Project A: ' + json(since.projectCalls))
  const { call, event } = events[0]
  assert.deepEqual([call.projectId, call.taskId], [A, task], 'routed to owning Project A with task stamp')
  assert.equal(event.wake, false, 'step approval information fact does not wake: ' + json(event))
  assert.equal(event.payloadRef.projectId, A)
  assert.deepEqual(event.payloadRef.taskIds, [task])
  assert.deepEqual(since.mainCalls, [], 'step approval never wakes main')
  assert.deepEqual(since.laneCalls, [], 'step approval information is manager-level')
})

test('TB2b-OWNER-DT-04 send-back instruction goes to own task Session when present, else owning Project manager (Default p_default included)', async (t) => {
  // Non-Default unbound -> owning Project A
  const w = await openTb2b(t)
  const unbound = await w.add(A, TB2B.title('send back unbound A'))
  const unboundReview = await w.fileReview(unbound)
  const bound = await w.add(A, TB2B.title('send back bound A'))
  await w.bindTask(bound, TB2B.taskSession('sendback-bound'))
  const boundReview = await w.fileReview(bound)
  const def = await w.add(P_DEFAULT, TB2B.title('send back default'))
  const defReview = await w.fileReview(def)
  await w.tick()
  await w.flush()

  // Unbound A -> project A
  let before = w.mark()
  const fb1 = 'fbtest sendback unbound A feedback'
  assert.equal((await w.sendBack(unbound, unboundReview, fb1))?.ok, true, 'send back unbound A')
  await w.flush()
  await w.tick()
  let since = w.since(before)
  let events = projectEventsFor(since.projectCalls, completionKey(unboundReview))
  assert.equal(events.length, 1, 'unbound A send back -> Project A: ' + json(since.projectCalls))
  assert.deepEqual([events[0].call.projectId, events[0].call.taskId], [A, unbound])
  assert.equal(events[0].event.wake, true)
  assert.equal(events[0].event.payloadRef.projectId, A)
  assert.equal(events[0].event.payloadRef.instruction, true, 'instruction fact marker kept')
  assert.ok(String(events[0].event.summary).includes(fb1), 'send-back fact carries owner feedback')
  assert.deepEqual(since.mainCalls, [], 'no main wake for non-Default unbound send back')
  assert.deepEqual(since.laneCalls, [], 'no task lane for unbound task')

  // Bound A -> own task Session only
  before = w.mark()
  const fb2 = 'fbtest sendback bound A feedback'
  assert.equal((await w.sendBack(bound, boundReview, fb2))?.ok, true, 'send back bound A')
  await w.flush()
  await w.tick()
  since = w.since(before)
  const lane = since.laneCalls.filter((call) => call.taskId === bound).flatMap((call) => call.events)
  assert.equal(lane.length, 1, 'bound A send back -> task lane once: ' + json(since.laneCalls))
  assert.equal(lane[0].key, completionKey(boundReview))
  assert.equal(lane[0].payloadRef.instruction, true)
  assert.ok(String(lane[0].summary).includes(fb2), 'task-lane instruction carries feedback')
  assert.deepEqual(projectEventsFor(since.projectCalls, completionKey(boundReview)), [], 'bound send back never goes to Project lane')
  assert.deepEqual(since.mainCalls, [], 'bound send back never wakes main')

  // Default unbound -> p_default (main resolution at call time), no manager.enqueueWake with callback
  before = w.mark()
  const fb3 = 'fbtest sendback default feedback'
  assert.equal((await w.sendBack(def, defReview, fb3))?.ok, true, 'send back default task')
  await w.flush()
  await w.tick()
  since = w.since(before)
  events = projectEventsFor(since.projectCalls, completionKey(defReview))
  assert.equal(events.length, 1, 'Default unbound send back -> p_default: ' + json(since.projectCalls))
  assert.deepEqual([events[0].call.projectId, events[0].call.taskId], [P_DEFAULT, def])
  assert.equal(events[0].event.payloadRef.projectId, P_DEFAULT)
  assert.deepEqual(since.mainCalls, [], 'Default send back with callback does not call manager.enqueueWake')
})

test('TB2b-OWNER-DT-05 reopen instruction: legacy task without task Session goes to owning Project manager (Default included); task with own Session goes to that Session', async (t) => {
  const w = await openTb2b(t)
  const legacyA = await w.add(A, TB2B.title('reopen legacy A'))
  const legacyDefault = await w.add(P_DEFAULT, TB2B.title('reopen legacy default'))
  const boundA = await w.add(A, TB2B.title('reopen bound A'))
  await w.bindTask(boundA, TB2B.taskSession('reopen-bound'))
  await w.tick()
  await w.flush()
  for (const id of [legacyA, legacyDefault, boundA]) {
    const dropped = await w.drop(id)
    assert.equal(dropped?.ok, true, 'precondition: drop ' + id + ': ' + json(dropped))
  }
  await w.tick()
  await w.flush()

  // Legacy A
  let before = w.mark()
  const instructionA = 'fbtest reopen instruction A'
  assert.equal((await w.reopen(legacyA, instructionA))?.ok, true, 'legacy A reopen')
  await w.flush()
  await w.tick()
  let since = w.since(before)
  let events = since.projectCalls.flatMap((call) => call.events.filter((event) => event.payloadRef?.instruction === true && event.payloadRef?.taskIds?.includes(legacyA)).map((event) => ({ call, event })))
  assert.equal(events.length, 1, 'legacy A reopen -> Project A manager: ' + json(since.projectCalls))
  assert.deepEqual([events[0].call.projectId, events[0].call.taskId], [A, legacyA])
  assert.equal(events[0].event.wake, true)
  assert.equal(events[0].event.payloadRef.projectId, A)
  assert.ok(String(events[0].event.summary).includes(instructionA), 'reopen instruction carries owner text')
  assert.deepEqual(since.mainCalls, [], 'legacy A reopen never wakes main')
  assert.deepEqual(since.laneCalls, [], 'legacy A task has no task lane')

  // Legacy Default -> p_default
  before = w.mark()
  const instructionD = 'fbtest reopen instruction default'
  assert.equal((await w.reopen(legacyDefault, instructionD))?.ok, true, 'legacy Default reopen')
  await w.flush()
  await w.tick()
  since = w.since(before)
  events = since.projectCalls.flatMap((call) => call.events.filter((event) => event.payloadRef?.instruction === true && event.payloadRef?.taskIds?.includes(legacyDefault)).map((event) => ({ call, event })))
  assert.equal(events.length, 1, 'legacy Default reopen -> p_default: ' + json(since.projectCalls))
  assert.deepEqual([events[0].call.projectId, events[0].call.taskId], [P_DEFAULT, legacyDefault])
  assert.equal(events[0].event.payloadRef.projectId, P_DEFAULT)
  assert.deepEqual(since.mainCalls, [], 'legacy Default reopen with callback does not call manager.enqueueWake')
  assert.deepEqual(since.laneCalls, [], 'legacy Default task has no task lane')

  // Bound A -> task Session
  before = w.mark()
  const instructionB = 'fbtest reopen instruction bound'
  assert.equal((await w.reopen(boundA, instructionB))?.ok, true, 'bound A reopen')
  await w.flush()
  await w.tick()
  since = w.since(before)
  const lane = since.laneCalls.filter((call) => call.taskId === boundA).flatMap((call) => call.events)
  assert.equal(lane.length, 1, 'bound A reopen -> own task lane once: ' + json(since.laneCalls))
  assert.equal(lane[0].payloadRef.instruction, true)
  assert.equal(lane[0].payloadRef.projectId ?? undefined, undefined, 'task-lane instruction carries no Project manager address')
  assert.ok(String(lane[0].summary).includes(instructionB), 'reopen instruction carries owner text on task lane')
  assert.deepEqual(since.projectCalls.filter((call) => call.events.some((event) => event.payloadRef?.taskIds?.includes(boundA))), [], 'bound reopen not sent to Project manager lane')
  assert.deepEqual(since.mainCalls, [], 'bound reopen never wakes main')
})

test('TB2b-OWNER-ST-01 interrupted final approval keeps completion pending and unpublished; recovery settles once and publishes one completion to the owning Project, no duplicate on replay', async (t) => {
  const newId = ids()
  const first = await openTb2b(t, { newId })
  const task = await first.add(A, TB2B.title('recover completion A'))
  await first.bindTask(task, TB2B.taskSession('recover'))
  const reviewId = await first.fileReview(task)
  await first.tick()
  await first.flush()
  const key = completionKey(reviewId)
  first.setArchiveHold(true)
  const pending = first.approve(task, reviewId)
  pending.catch(() => {})
  let stuck = false
  for (let i = 0; i < 1000; i += 1) {
    await setImmediate()
    const doc = first.doc()
    if (doc.closing && doc.facts?.[key]) { stuck = true; break }
  }
  assert.equal(stuck, true, 'precondition: approval committed with an unfinished close journal and pending completion fact')
  const snap = first.snapshot()
  const factBefore = snap.facts[key]
  assert.equal(factBefore[COMPLETION.pending], true, 'completion fact carries completionPending marker while close unfinished: ' + json(factBefore))
  assert.equal(factBefore.recipient, 'project', 'pending completion already addressed to owning Project')
  assert.equal(factBefore.projectId, A, 'pending completion projectId A')
  assert.deepEqual(factBefore.taskIds, [task])
  assert.equal(factBefore.wake, true)
  const markBefore = first.mark()
  await first.flush()
  await first.tick()
  const beforePubs = first.since(markBefore)
  assert.deepEqual(beforePubs.projectCalls.filter((call) => call.events.some((event) => event.key === key)), [], 'pending completion is not published before archive completes')
  assert.deepEqual(beforePubs.mainCalls, [], 'pending completion is not sent to main')
  first.dispose()

  // Restart on the persisted document with a working archive: recovery settles and publishes exactly once.
  const second = await openTb2b(t, { doc: snap, newId })
  const mark = second.mark()
  await second.recoverClose()
  await second.flush()
  await second.tick()
  await second.flush()
  const after = second.doc()
  assert.equal(after.closing ?? null, null, 'recovery finished the close journal')
  assert.equal(after.tasks.find((item) => item.id === task).status, STATUS.done, 'task remains done')
  assert.equal(after.facts?.[key] ?? undefined, undefined, 'settled completion fact published and cleared')
  assert.equal(Object.values(after.facts ?? {}).some((item) => item[COMPLETION.pending] === true), false, 'no completionPending marker remains: ' + json(after.facts))
  const since = second.since(mark)
  const events = projectEventsFor(since.projectCalls, key)
  assert.equal(events.length, 1, 'recovery publishes one completion event to Project A: ' + json(since.projectCalls))
  assert.deepEqual([events[0].call.projectId, events[0].call.taskId], [A, null], 'recovered closed completion uses owning Project A with project-level taskId null stamp')
  assert.equal(events[0].event.wake, true)
  assert.equal(events[0].event.payloadRef.projectId, A)
  assert.deepEqual(events[0].event.payloadRef.taskIds, [task])
  assert.deepEqual(since.mainCalls, [], 'non-Default completion recovery never wakes main')
  assert.deepEqual(since.laneCalls, [], 'approval completion never uses task lane')

  // Replay recovery: idempotent, no second destination/completion publication.
  const mark2 = second.mark()
  await second.recoverClose()
  await second.flush()
  await second.tick()
  const replay = second.since(mark2)
  assert.deepEqual(replay.projectCalls.filter((call) => call.events.some((event) => event.key === key)), [], 'recovery replay publishes no second completion')
  assert.deepEqual(replay.mainCalls, [], 'recovery replay wakes nobody')
})
