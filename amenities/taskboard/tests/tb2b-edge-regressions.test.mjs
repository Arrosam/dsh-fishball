/**
 * TB2b edge regressions from independent review (requirements received 2026-12-19):
 * 1) A non-waking Project context fact (step-approval information or dependencyChanged context) that is
 *    recorded while a scheduler hold is active must stay pending (not current, NOT obsolete) across
 *    the hold and be delivered once after release to the owning Project lane, never main. Contrast:
 *    a whole-task close journal or deletion claim makes generic Project wake facts obsolete (the
 *    closed/final-completion contrast is also covered by tb2b-stale-suppression ST-02).
 * 2) When a task's project_id moved in a commit while an old-Project fact is still in doc.facts
 *    (transitional before the move helper/withdraw), the publisher must never hand the old fact to
 *    the old lane - including p_default -> main fallback without a delivery stamp. A waking old-
 *    Project fact is dropped/cleaned and only the destination move fact is queued. Non-waking
 *    Project context facts and standing manager-addressed owner instructions follow the task to
 *    the destination re-addressed instead of being dropped.
 */
import assert from 'node:assert/strict'
import test from 'node:test'
import * as boardContext from '../src/board-context.js'
import { SCHEDULE } from '../src/constants/scheduling.js'
import { WAKE_TEXT } from '../src/wake.js'
import { TB2B, STATUS, START, json, openTb2b } from './tb2b/world.mjs'

const A = TB2B.project.a.id
const B = TB2B.project.b.id
const P_DEFAULT = TB2B.defaultProject
const completionKey = (reviewId) => SCHEDULE.notice.owner + reviewId
const flatten = (calls) => calls.flatMap((call) => (Array.isArray(call) ? call : [call]))
const eventsOf = (calls) => calls.flatMap((call) => call.events ?? [])
const recordsFor = (w, projectId, taskId) => [...w.projectRecords.values()]
  .filter((record) => record.delivery.projectId === projectId && record.delivery.taskId === taskId)

test('TB2b-EDGE-HOLD-01 a step-approval information fact recorded while the task is held stays pending (not obsolete) and is delivered once to the owning Project after release, never main', async (t) => {
  const w = await openTb2b(t)
  const procedure = { name: 'fbtest edge step procedure', stages: [{ steps: [{ name: 'R1', review: true }, { name: 'R2', review: true }] }] }
  const task = await w.add(A, TB2B.title('held step approval'), { procedure })
  const steps = w.task(task).procedure.stages[0].steps
  const reviews = {}
  for (const step of steps) {
    await w.attach(task, TB2B.worker('edge-step-' + step.name), { stepId: step.id })
    const filed = await w.step({ taskId: task, stepId: step.id, action: 'done', review: TB2B.review('edge-step-' + step.name) })
    assert.equal(filed?.ok, true, 'precondition: step review filed for ' + step.name + ': ' + json(filed))
    reviews[step.name] = w.task(task).procedure.stages[0].steps.find((item) => item.id === step.id).review_record.id
  }
  await w.tick()
  await w.flush()
  const key = completionKey(reviews.R1)
  assert.equal(typeof w.scheduler.hold, 'function', 'precondition: scheduler exposes hold')
  const release = w.scheduler.hold(task) // the task hold a step close applies while the fact is recorded
  try {
    const mark = w.mark()
    const out = await w.approve(task, reviews.R1)
    assert.equal(out?.ok, true, 'precondition: step approval accepted while the hold is active: ' + json(out))
    await w.flush()
    const record = recordsFor(w, A, task).find((item) => item.key === key)
    assert.ok(record, 'step-approval fact is queued on the owning Project A while held: ' + json(w.projectCalls))
    assert.equal(record.wake, false, 'step-approval information fact is non-waking')
    assert.equal(record.handed, undefined, 'not delivered while the scheduler hold is active')
    assert.equal(w.viewOf().isCurrent(record), false, 'projection does not treat it as current during the hold')
    assert.equal(w.viewOf().isObsolete(record), false, 'projection must NOT treat a held non-waking Project context fact as obsolete: ' + json(record))
    assert.equal(w.projectHanded.some((item) => item.key === key), false, 'nothing handed to Project A while held')
    assert.deepEqual(eventsOf(w.since(mark).mainCalls).filter((event) => event.key === key), [], 'held fact never sent to main')
    release()
    await w.flush()
    await w.tick()
    await w.flush()
    const delivered = w.projectHanded.filter((item) => item.key === key)
    assert.equal(delivered.length, 1, 'delivered exactly once after the hold is released: ' + json(delivered))
    assert.deepEqual([delivered[0].projectId, delivered[0].taskId, delivered[0].wake], [A, task, false], 'delivered to owning Project A as non-waking task-stamped info')
    assert.deepEqual(eventsOf(w.since(mark).mainCalls).filter((event) => event.key === key), [], 'released info fact never wakes main')
    assert.equal(w.doc().facts?.[key] ?? undefined, undefined, 'delivered fact is cleaned from doc.facts')
    assert.equal(w.task(task).status, STATUS.awaitingReview, 'task still awaits the owner after one step approval')
  } finally { release() }
})

test('TB2b-EDGE-HOLD-02 a non-waking dependencyChanged Project context fact stays pending across a transient hold and is delivered once after release, never main', async (t) => {
  const w = await openTb2b(t)
  const dependency = await w.add(A, TB2B.title('held dependency provider'))
  const waiting = await w.add(A, TB2B.title('held dependency waiter'), {
    status: STATUS.blocked,
    block: { reason: 'fbtest wait for dependency', hook: { kind: 'dependency', taskId: dependency } },
  })
  await w.tick()
  await w.flush()
  const blockId = w.task(waiting).block.id
  const release = w.scheduler.hold(waiting)
  try {
    const mark = w.mark()
    // in_progress -> awaiting_review does not meet the dependency; it emits the silent dependencyChanged context.
    await w.update({ id: dependency, status: STATUS.awaitingReview, review: TB2B.review('dependency') })
    await w.flush()
    const record = recordsFor(w, A, waiting).find((item) => item.wake === false && item.payloadRef?.blockId === blockId)
    assert.ok(record, 'precondition: dependencyChanged context fact queued on Project A: ' + json(w.projectCalls))
    assert.equal(record.handed, undefined, 'context fact not delivered during the transient hold')
    assert.equal(w.viewOf().isCurrent(record), false, 'context fact is not current while held')
    assert.equal(w.viewOf().isObsolete(record), false, 'held dependencyChanged context fact is not obsolete: ' + json(record))
    assert.equal(w.projectHanded.some((item) => item.key === record.key), false, 'context fact not handed while held')
    release()
    await w.flush()
    await w.tick()
    await w.flush()
    const delivered = w.projectHanded.filter((item) => item.key === record.key)
    assert.equal(delivered.length, 1, 'dependencyChanged context delivered once after release: ' + json(delivered))
    assert.deepEqual([delivered[0].projectId, delivered[0].taskId, delivered[0].wake], [A, waiting, false], 'context goes to owning Project A, non-waking, task-stamped')
    assert.deepEqual(eventsOf(w.since(mark).mainCalls).filter((event) => event.key === record.key), [], 'dependencyChanged context never wakes main')
    assert.equal(w.doc().facts?.[record.key] ?? undefined, undefined, 'context fact cleaned after delivery')
    assert.equal(w.task(waiting).block.unlockedAt ?? undefined, undefined, 'dependency still unmet (context did not unlock)')
  } finally { release() }
})

test('TB2b-EDGE-CONTRAST-01 a deletion claim on the task makes a generic Project wake fact obsolete (unlike a transient hold); close journal/closed/completion contrast stays in ST-02', async (t) => {
  const w = await openTb2b(t, { holdProjects: [A] })
  const task = await w.add(A, TB2B.title('claimed task generic wake'))
  await w.tick()
  await w.flush()
  const record = recordsFor(w, A, task).find((item) => item.wake === true)
  assert.ok(record, 'precondition: generic Project wake fact queued: ' + json([...w.projectRecords.values()].map((r) => r.delivery)))
  assert.equal(w.viewOf().isCurrent(record), true, 'precondition: current while unclaimed')
  await w.store.change((doc) => ({
    doc: { ...doc, deletion: { operation_id: 'op-fbtest-claim', project_ids: [A], task_ids: [task] } },
  }))
  await w.flush()
  assert.equal(w.viewOf().isObsolete(record), true, 'a deletion claim on the task makes its generic Project wake fact obsolete')
  assert.equal(w.viewOf().isCurrent(record), false, 'claimed generic Project wake fact is not current')
})

test('TB2b-EDGE-MOVE-01 transitional move with an old-Project waking fact still in doc.facts: old fact is never handed to old lane or main, is cleaned, and only the destination move fact is queued', async (t) => {
  const w = await openTb2b(t)
  w.failProject(A, true)
  const task = await w.add(A, TB2B.title('transitional waking fact'))
  await w.tick()
  const oldEntry = Object.values(w.doc().facts ?? {}).find((fact) => fact.recipient === 'project'
    && fact.projectId === A && (fact.taskIds ?? []).includes(task) && fact.wake === true)
  assert.ok(oldEntry, 'precondition: old-A waking fact is still queued in doc.facts: ' + json(w.doc().facts))
  const oldKey = oldEntry.noticeId
  const mark = w.mark()
  w.failProject(A, false) // the old fact is now publishable; the commit moves the task before/around the helper write
  await w.update({ id: task, project_id: B, expectedVersion: w.task(task).version })
  await w.flush()
  await w.tick()
  await w.flush()
  const since = w.since(mark)
  assert.deepEqual(eventsOf(since.projectCalls.filter((call) => call.projectId === A)), [], 'old-Project fact must not be handed to old lane A: ' + json(since.projectCalls))
  assert.deepEqual(flatten(since.mainCalls).filter((event) => event.key === oldKey), [], 'old-Project fact never falls back to main')
  assert.equal(w.doc().facts?.[oldKey] ?? undefined, undefined, 'old-Project waking fact is cleaned from doc.facts')
  const moveKey = boardContext.movedNoticeId(w.task(task))
  const bEvents = eventsOf(since.projectCalls.filter((call) => call.projectId === B))
  assert.deepEqual([...new Set(bEvents.map((event) => event.key))], [moveKey], 'only the destination move fact is queued on the destination lane: ' + json(bEvents))
  assert.equal(bEvents.length, 1, 'destination move fact published once')
  const destCall = since.projectCalls.find((call) => call.projectId === B && call.events.some((event) => event.key === moveKey))
  assert.equal(destCall.taskId, task, 'destination move fact stamped with moved task')
  assert.deepEqual(since.mainCalls, [], 'no main wake from the transition')
})

test('TB2b-EDGE-MOVE-02 non-waking Project context fact and standing manager-addressed owner instruction follow the moved task to the destination re-addressed, never dropped or handed to the old lane', async (t) => {
  t.mock.timers.enable({ apis: ['setTimeout'] })
  const w = await openTb2b(t)
  w.failProject(A, true)
  // Dependency provider in B; waiter in A emits a dependencyChanged context when its dependency changes but stays unmet.
  const dependency = await w.add(B, TB2B.title('ctx dependency'))
  const contextTask = await w.add(A, TB2B.title('ctx task'), {
    status: STATUS.blocked,
    block: { reason: 'fbtest wait for dependency', hook: { kind: 'dependency', taskId: dependency } },
  })
  await w.tick()
  await w.update({ id: dependency, status: STATUS.awaitingReview, review: TB2B.review('ctx dependency') })
  await w.flush()
  const contextEntry = Object.values(w.doc().facts ?? {}).find((fact) => fact.recipient === 'project'
    && fact.projectId === A && (fact.taskIds ?? []).includes(contextTask) && fact.wake === false && fact.text === WAKE_TEXT.dependencyChanged)
  assert.ok(contextEntry, 'precondition: dependencyChanged context fact queued on old A: ' + json(w.doc().facts))
  // Standing manager-addressed owner instruction: unbound task in A sent back by the owner while A publication is held.
  const ownerTask = await w.add(A, TB2B.title('owner instruction task'))
  const ownerReview = await w.fileReview(ownerTask)
  const sent = await w.sendBack(ownerTask, ownerReview, 'fbtest edge move owner feedback')
  assert.equal(sent?.ok, true, 'precondition: owner send back accepted: ' + json(sent))
  await w.flush()
  const instructionKey = completionKey(ownerReview)
  const instructionEntry = w.doc().facts?.[instructionKey]
  assert.ok(instructionEntry && instructionEntry.instruction === true && instructionEntry.recipient === 'project' && instructionEntry.projectId === A,
    'precondition: standing manager-addressed owner instruction fact queued on old A: ' + json(w.doc().facts))
  w.failProject(A, false)
  await w.flush()
  const mark = w.mark()
  // Move both tasks A -> B before the durable publisher retry runs; the old facts are still in doc.facts
  // during the commits (transitional), so the helper/publisher must keep and re-address them to B.
  await w.update({ id: contextTask, project_id: B, expectedVersion: w.task(contextTask).version })
  await w.flush()
  await w.update({ id: ownerTask, project_id: B, expectedVersion: w.task(ownerTask).version })
  await w.flush()
  // Let the publisher's failed-publication retry fire now that the facts are re-addressed to the destination.
  t.mock.timers.tick(SCHEDULE.notifyRetry.firstMs + 1)
  await w.flush()
  await w.tick()
  await w.flush()
  const since = w.since(mark)

  // Old Project A must never receive the moved context or instruction facts.
  const oldLaneEvents = eventsOf(since.projectCalls.filter((call) => call.projectId === A))
  assert.deepEqual(oldLaneEvents.filter((event) => [contextEntry.noticeId, instructionKey].includes(event.key)), [], 'old Project A must not receive the moved context/instruction facts: ' + json(since.projectCalls))
  assert.deepEqual(oldLaneEvents.filter((event) => (event.payloadRef?.taskIds ?? []).some((id) => [contextTask, ownerTask].includes(id))), [], 'no old-Project fact for either moved task is handed to old Project A: ' + json(since.projectCalls))

  // 1) Non-waking dependencyChanged context follows contextTask to B re-addressed.
  const contextEvents = since.projectCalls.filter((call) => call.projectId === B)
    .flatMap((call) => (call.events ?? []).filter((event) => event.key === contextEntry.noticeId).map((event) => ({ call, event })))
  assert.equal(contextEvents.length, 1, 'non-waking context fact follows the task to destination Project B: ' + json(since.projectCalls))
  assert.equal(contextEvents[0].call.taskId, contextTask, 're-addressed context keeps taskId stamp')
  assert.equal(contextEvents[0].event.wake, false, 're-addressed context remains non-waking')
  assert.equal(contextEvents[0].event.payloadRef.projectId, B, 're-addressed context payloadRef projectId is destination B')
  assert.equal(contextEvents[0].event.key, contextEntry.noticeId, 're-addressed context keeps its original notice key')
  assert.equal(w.doc().facts?.[contextEntry.noticeId] ?? undefined, undefined, 'context fact cleaned after destination delivery')
  assert.deepEqual(flatten(since.mainCalls).filter((event) => event.key === contextEntry.noticeId), [], 'context never wakes main')

  // 2) Standing manager-addressed owner instruction follows ownerTask to B re-addressed.
  const instructionEvents = since.projectCalls.filter((call) => call.projectId === B)
    .flatMap((call) => (call.events ?? []).filter((event) => event.key === instructionKey).map((event) => ({ call, event })))
  assert.equal(instructionEvents.length, 1, 'standing owner instruction follows the task to destination Project B: ' + json(since.projectCalls))
  assert.equal(instructionEvents[0].call.taskId, ownerTask, 're-addressed instruction keeps taskId stamp')
  assert.equal(instructionEvents[0].event.wake, true, 're-addressed instruction still wakes destination manager')
  assert.equal(instructionEvents[0].event.payloadRef.instruction, true, 'instruction marker preserved')
  assert.equal(instructionEvents[0].event.payloadRef.projectId, B, 're-addressed instruction payloadRef projectId is destination B')
  assert.equal(instructionEvents[0].event.key, instructionKey, 're-addressed instruction keeps its owner:<reviewId> key')
  assert.equal(w.doc().facts?.[instructionKey] ?? undefined, undefined, 'instruction fact cleaned after destination delivery')
  assert.deepEqual(flatten(since.mainCalls).filter((event) => event.key === instructionKey), [], 'instruction never wakes main for non-Default destination')

  // Waking generic old-Project facts for the moved owner task are withdrawn (only its destination move fact and re-addressed instruction remain).
  const bLane = eventsOf(since.projectCalls.filter((call) => call.projectId === B))
  const contextKeys = [...new Set(bLane.filter((event) => (event.payloadRef?.taskIds ?? []).includes(contextTask)).map((event) => event.key))].sort()
  assert.deepEqual(contextKeys, [contextEntry.noticeId, boardContext.movedNoticeId(w.task(contextTask))].sort(), 'context task destination lane gets only re-addressed context + destination move fact: ' + json(bLane))
  const ownerKeys = [...new Set(bLane.filter((event) => (event.payloadRef?.taskIds ?? []).includes(ownerTask)).map((event) => event.key))].sort()
  assert.deepEqual(ownerKeys, [instructionKey, boardContext.movedNoticeId(w.task(ownerTask))].sort(), 'owner task destination lane gets only re-addressed standing instruction + destination move fact (waking old facts withdrawn): ' + json(bLane))
})

test('TB2b-EDGE-MOVE-03 stale p_default fact in doc.facts after the task moved out with no enqueueForProject callback must not fall back to main; it is cleaned', async (t) => {
  // Seed a snapshot where p_default's fact stayed queued while the task has already moved to Project A.
  const seed = await openTb2b(t)
  seed.failProject(P_DEFAULT, true)
  const task = await seed.add(P_DEFAULT, TB2B.title('stale p_default fallback'))
  await seed.tick()
  const oldEntry = Object.values(seed.doc().facts ?? {}).find((fact) => fact.recipient === 'project'
    && fact.projectId === P_DEFAULT && (fact.taskIds ?? []).includes(task) && fact.wake === true)
  assert.ok(oldEntry, 'precondition: old p_default fact queued in doc.facts: ' + json(seed.doc().facts))
  const snap = seed.snapshot()
  seed.dispose()
  snap.tasks = snap.tasks.map((item) => (item.id === task
    ? { ...item, project_id: A, version: item.version + 1, updatedAt: START + 5_000 }
    : item))
  // Transitional core wiring without enqueueForProject: p_default normally falls back to main through a delivery stamp;
  // this stale fact has no valid stamp for the moved task, so it must be dropped/cleaned instead of waking main.
  const w = await openTb2b(t, { doc: snap, withProjectCallback: false })
  await w.flush()
  assert.deepEqual(flatten(w.mainCalls).filter((event) => event.key === oldEntry.noticeId), [], 'stale old-Project p_default fact must not fall back to main: ' + json(w.mainCalls))
  assert.equal(w.doc().facts?.[oldEntry.noticeId] ?? undefined, undefined, 'stale old-Project fact is cleaned from doc.facts')
  assert.deepEqual(w.projectCalls.filter((call) => call.events.some((event) => event.key === oldEntry.noticeId)), [], 'no project lane handoff for stale fact without callback')
})
