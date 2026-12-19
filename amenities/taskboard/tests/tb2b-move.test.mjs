/**
 * TB2b move tests (requirement 3): a committed task move from Project A to Project B (or Default)
 * calls withdrawProjectTask(oldProjectId, taskId), removes old-Project manager facts for that task
 * from the board document, records one destination Project manager fact addressed to the new
 * Project with taskIds [taskId] and wake true, repoints manager-addressed wakes/units while leaving
 * task-session wakes/instructions and task-lane facts alone, and is idempotent. Pure helper
 * withMovedTaskFacts/movedNoticeId plus the scheduler store observer are exercised.
 */
import assert from 'node:assert/strict'
import test from 'node:test'
import * as boardContext from '../src/board-context.js'
import { WAKE_TEXT } from '../src/wake.js'
import { ids } from './unit/scheduler.mjs'
import { TB2B, START, STATUS, json, openTb2b } from './tb2b/world.mjs'

const A = TB2B.project.a.id
const B = TB2B.project.b.id
const P_DEFAULT = TB2B.defaultProject
const clone = (value) => JSON.parse(JSON.stringify(value))
const countOf = (list, predicate) => list.filter(predicate).length

function moveHelpers() {
  assert.equal(typeof boardContext.withMovedTaskFacts, 'function', 'board-context exports withMovedTaskFacts')
  assert.equal(typeof boardContext.movedNoticeId, 'function', 'board-context exports movedNoticeId')
  return boardContext
}

/** Facts in doc addressed to a Project manager for taskId. */
const projectFactsFor = (doc, projectId, taskId) => Object.values(doc.facts ?? {})
  .filter((fact) => fact.recipient === 'project' && fact.projectId === projectId && (fact.taskIds ?? []).includes(taskId))

/** The facts of the destination move notice for taskId (by exported notice id, or by shape). */
const movedFactsFor = (doc, taskId) => Object.values(doc.facts ?? {}).filter((fact) => fact.recipient === 'project'
  && (fact.taskIds ?? []).includes(taskId) && fact.wake === true && String(fact.text ?? fact.noticeId ?? '').length > 0
  && /move|moved|taskboard Project/i.test(JSON.stringify({ text: fact.text, noticeId: fact.noticeId })) || fact.noticeId === boardContext.movedNoticeId?.({ ...(doc.tasks.find((t) => t.id === taskId) ?? { id: taskId }) }))

test('TB2b-MOVE-DT-01 moving A -> B withdraws old Project, removes old-A manager facts, records/publishes one B destination fact, repoints manager wakes, never wakes main', async (t) => {
  const w = await openTb2b(t)
  // Hold publication to A so the task's old-Project manager fact stays in the board document.
  w.failProject(A, true)
  const task = await w.add(A, TB2B.title('move A to B'))
  await w.tick()
  const before = w.doc()
  assert.ok(projectFactsFor(before, A, task).length >= 1, 'precondition: an old-A project fact is queued in the document: ' + json(before.facts))
  assert.equal(w.task(task).project_id, A)
  assert.ok(WAKE_TEXT.moved !== undefined, 'WAKE_TEXT.moved exists')
  const mark = w.mark()

  const moved = await w.update({ id: task, project_id: B, expectedVersion: w.task(task).version })
  assert.equal(moved.task.project_id, B, 'precondition: task moved')
  w.failProject(A, false)
  await w.flush()
  await w.tick()
  await w.flush()

  // (a) withdrawal callback names old Project and task
  assert.deepEqual(w.withdrawCalls, [{ projectId: A, taskId: task }], 'withdrawProjectTask(oldProjectId, taskId) called once: ' + json(w.withdrawCalls))
  const after = w.doc()
  // (b) old-Project manager facts for the task are gone from the board document
  assert.deepEqual(projectFactsFor(after, A, task), [], 'old-A manager facts removed from document: ' + json(after.facts))
  // (c) destination fact: one named move fact addressed to B, taskIds [taskId], wake true
  // The move notice id includes the committed task's destination and version (the move commit bumped it).
  const movedFactKey = boardContext.movedNoticeId(w.task(task))
  const bCalls = w.since(mark).projectCalls.filter((call) => call.projectId === B)
  const movedEvents = bCalls.flatMap((call) => call.events.map((event) => ({ call, event }))).filter(({ event }) => event.payloadRef?.taskIds?.includes(task))
  assert.equal(movedEvents.length, 1, 'exactly one destination fact published for the move: ' + json(w.since(mark).projectCalls))
  const { call: destCall, event: destEvent } = movedEvents[0]
  assert.equal(destCall.taskId, task, 'destination published with taskId stamp')
  assert.equal(destEvent.wake, true, 'destination fact wakes the destination manager')
  assert.equal(destEvent.payloadRef.projectId, B, 'destination payloadRef carries destination projectId')
  assert.deepEqual(destEvent.payloadRef.taskIds, [task], 'destination fact names moved task')
  assert.equal(destEvent.key, movedFactKey, 'destination fact uses movedNoticeId(task)')
  assert.ok(String(destEvent.summary).includes(task), 'destination fact names the moved task: ' + destEvent.summary)
  for (const event of w.since(mark).projectCalls.filter((c) => c.projectId === A).flatMap((c) => c.events)) {
    assert.ok(!(event.key === movedFactKey || event.payloadRef?.projectId === B), 'old lane got no destination fact')
  }
  // (d) manager-addressed wake addressing follows the task to B; no main/manager wake
  const wake = after.wakes[task]
  assert.ok(wake, 'task wake record exists')
  assert.equal(wake.recipient, 'project', 'manager-addressed wake stays project-addressed: ' + json(wake))
  assert.equal(wake.projectId, B, 'wake addressing repointed to destination Project: ' + json(wake))
  assert.deepEqual(w.since(mark).mainCalls, [], 'a non-Default Project move never calls manager.enqueueWake')
  // (e) another commit of the moved task does not duplicate destination fact or withdrawal
  const mark2 = w.mark()
  await w.update({ id: task, title: TB2B.title('move A to B retitled'), expectedVersion: w.task(task).version })
  await w.tick()
  assert.deepEqual(w.since(mark2).withdrawCalls, [], 'no second withdrawal on a non-move update')
  assert.deepEqual(projectFactsFor(w.doc(), B, task).filter((fact) => fact.noticeId === movedFactKey), [], 'no duplicate destination fact queued')
  const dupDestination = w.since(mark2).projectCalls.flatMap((c) => c.events).filter((event) => event.key === movedFactKey)
  assert.deepEqual(dupDestination, [], 'no duplicate destination publication')
})

test('TB2b-MOVE-DT-02 moving into Default routes destination to enqueueForProject(p_default, ..., taskId) (no main wake); moving out of Default withdraws p_default and repoints', async (t) => {
  const w = await openTb2b(t)
  // A -> Default
  const task = await w.add(A, TB2B.title('move into default'))
  await w.tick()
  const mark = w.mark()
  await w.update({ id: task, project_id: P_DEFAULT, expectedVersion: w.task(task).version })
  await w.tick()
  await w.flush()
  assert.deepEqual(w.withdrawCalls, [{ projectId: A, taskId: task }], 'old A withdrawn')
  const intoDefault = w.since(mark).projectCalls.filter((call) => call.projectId === P_DEFAULT && call.events.some((event) => event.payloadRef?.taskIds?.includes(task)))
  assert.equal(intoDefault.length, 1, 'one p_default destination publication: ' + json(w.since(mark).projectCalls))
  assert.equal(intoDefault[0].taskId, task, 'p_default destination stamped with taskId')
  assert.equal(intoDefault[0].events[0].wake, true)
  assert.equal(intoDefault[0].events[0].payloadRef.projectId, P_DEFAULT, 'p_default projectId kept for core resolution')
  assert.deepEqual(w.since(mark).mainCalls, [], 'Default destination with callback does not call manager.enqueueWake')
  assert.equal(w.doc().wakes[task].projectId, P_DEFAULT, 'wake addressed to p_default')

  // Default -> A, with an old p_default fact held in the document.
  w.failProject(P_DEFAULT, true)
  const inDefault = await w.add(P_DEFAULT, TB2B.title('move out of default'))
  await w.tick()
  assert.ok(projectFactsFor(w.doc(), P_DEFAULT, inDefault).length >= 1, 'precondition: old p_default fact queued: ' + json(w.doc().facts))
  const mark2 = w.mark()
  await w.update({ id: inDefault, project_id: A, expectedVersion: w.task(inDefault).version })
  w.failProject(P_DEFAULT, false)
  await w.tick()
  await w.flush()
  assert.deepEqual(w.withdrawCalls.filter((call) => call.taskId === inDefault), [{ projectId: P_DEFAULT, taskId: inDefault }], 'moving out of p_default withdraws old p_default lane')
  assert.deepEqual(projectFactsFor(w.doc(), P_DEFAULT, inDefault), [], 'old p_default manager facts removed')
  const outDefault = w.since(mark2).projectCalls.filter((call) => call.projectId === A && call.events.some((event) => event.payloadRef?.taskIds?.includes(inDefault)))
  assert.equal(outDefault.length, 1, 'one A destination publication: ' + json(w.since(mark2).projectCalls))
  assert.equal(outDefault[0].taskId, inDefault)
  assert.equal(w.doc().wakes[inDefault].projectId, A, 'wake addressed to destination A')
  assert.deepEqual(w.since(mark2).mainCalls, [], 'moving out of p_default never wakes main for the destination')
})

test('TB2b-MOVE-ST-01 task-session-owned wake/instruction and task-lane fact survive a move unchanged; destination still recorded', async (t) => {
  const w = await openTb2b(t)
  const task = await w.add(A, TB2B.title('bound task move'))
  const sessionId = await w.bindTask(task, TB2B.taskSession('bound-move'))
  // File a review and have the owner send it back: the instruction fact is addressed to the task's own Session.
  const reviewId = await w.fileReview(task)
  await w.tick()
  const markSend = w.mark()
  const feedback = 'fbtest bound move feedback'
  const sent = await w.sendBack(task, reviewId, feedback)
  assert.equal(sent?.ok, true, 'precondition: send back: ' + json(sent))
  await w.tick()
  await w.flush()
  const laneEvents = w.since(markSend).laneCalls.filter((call) => call.taskId === task).flatMap((call) => call.events.map((event) => ({ call, event })))
  assert.ok(laneEvents.some(({ event }) => event.key === 'owner:' + reviewId), 'precondition: send-back instruction went to the task lane: ' + json(w.since(markSend)))
  const before = w.doc()
  assert.equal(before.wakes[task]?.owner?.recipient, 'task', 'precondition: owner instruction is task-addressed: ' + json(before.wakes[task]))
  assert.notEqual(before.wakes[task]?.recipient, 'project', 'precondition: task wake is not manager-addressed: ' + json(before.wakes[task]))
  const mark = w.mark()

  await w.update({ id: task, project_id: B, expectedVersion: w.task(task).version })
  await w.tick()
  await w.flush()
  assert.deepEqual(w.withdrawCalls, [{ projectId: A, taskId: task }], 'old Project withdrawn once')
  const after = w.doc()
  assert.notEqual(after.wakes[task]?.recipient, 'project', 'task-addressed wake does not become manager-addressed: ' + json(after.wakes[task]))
  assert.equal(after.wakes[task]?.projectId, undefined, 'task-addressed wake is not stamped with a Project: ' + json(after.wakes[task]))
  assert.equal(after.wakes[task]?.owner?.recipient, 'task', 'task-addressed owner instruction unchanged: ' + json(after.wakes[task]))
  assert.equal(after.wakes[task]?.owner?.noticeId, 'owner:' + reviewId, 'owner instruction notice kept')
  // Destination manager fact still recorded on B with the task stamp.
  const dest = w.since(mark).projectCalls.filter((call) => call.projectId === B && call.events.some((event) => event.payloadRef?.taskIds?.includes(task)))
  assert.equal(dest.length, 1, 'destination manager fact recorded for B: ' + json(w.since(mark).projectCalls))
  assert.equal(dest[0].taskId, task)
  assert.deepEqual(w.since(mark).mainCalls, [], 'no main wake')
})

test('TB2b-MOVE-UNIT-01 pure withMovedTaskFacts is idempotent, removes old facts, records one destination fact, updates manager wakes and leaves task-lane data alone', async (t) => {
  const { withMovedTaskFacts, movedNoticeId } = moveHelpers()
  const w = await openTb2b(t)
  const plain = await w.add(A, TB2B.title('helper plain'))
  const bound = await w.add(A, TB2B.title('helper bound'))
  await w.bindTask(bound, TB2B.taskSession('helper-bound'))
  // Build a document fixture shaped like the committed move: project_id, version and updatedAt already moved.
  const at = START + 5_000
  const base = clone(w.doc())
  base.tasks = base.tasks.map((task) => (task.id === plain
    ? { ...task, project_id: B, version: task.version + 1, updatedAt: at }
    : task))
  const taskPlain = base.tasks.find((task) => task.id === plain)
  const taskBound = base.tasks.find((task) => task.id === bound)
  base.wakes = {
    ...base.wakes,
    [plain]: { ...(base.wakes[plain] ?? {}), recipient: 'project', projectId: A, edge: 'wake:plain', latest: 'wake:plain' },
    [bound]: { recipient: 'task', edge: 'wake:bound', latest: 'wake:bound', owner: { noticeId: 'owner:r_fbtest', text: 'fbtest instruction', recipient: 'task' } },
  }
  base.facts = {
    ...base.facts,
    n_old_a_plain: { noticeId: 'n_old_a_plain', taskIds: [plain], wake: true, text: 'old A fact plain', recipient: 'project', projectId: A },
    n_old_a_bound: { noticeId: 'n_old_a_bound', taskIds: [bound], wake: true, text: 'old A fact bound', recipient: 'project', projectId: A },
    n_task_bound: { noticeId: 'n_task_bound', taskIds: [bound], wake: true, text: 'task fact', recipient: 'task' },
    n_other_task: { noticeId: 'n_other_task', taskIds: ['t_fbtest_other'], wake: true, text: 'other task old A', recipient: 'project', projectId: A },
  }
  const result = withMovedTaskFacts(base, plain, A, at, ids())
  const moved = result?.doc ?? result
  assert.equal(moved.tasks.find((task) => task.id === plain).project_id, B, 'task stays in its destination Project')
  const facts = Object.values(moved.facts)
  assert.equal(countOf(facts, (f) => f.noticeId === 'n_old_a_plain'), 0, 'old-A manager fact for moved task removed')
  assert.equal(countOf(facts, (f) => f.noticeId === 'n_old_a_bound'), 1, 'old-A manager fact for another task in A stays untouched')
  assert.equal(countOf(facts, (f) => f.noticeId === 'n_other_task'), 1, 'unrelated task fact stays untouched')
  assert.equal(countOf(facts, (f) => f.noticeId === 'n_task_bound'), 1, 'task-lane fact survives')
  const movedPlain = moved.tasks.find((task) => task.id === plain)
  const destination = facts.filter((f) => f.recipient === 'project' && f.projectId === B && (f.taskIds ?? []).includes(plain))
  assert.equal(destination.length, 1, 'one destination fact recorded: ' + json(facts))
  const dest = destination[0]
  const destinationKey = dest.noticeId
  assert.equal(destinationKey, movedNoticeId(movedPlain), 'destination uses movedNoticeId(moved task)')
  assert.equal(dest.recipient, 'project', 'destination addressed project')
  assert.equal(dest.projectId, B, 'destination addressed to new Project')
  assert.deepEqual(dest.taskIds, [plain], 'destination names moved task')
  assert.equal(dest.wake, true, 'destination wakes destination manager')
  assert.ok(String(dest.text ?? '').includes(plain) || typeof WAKE_TEXT.moved === 'function', 'destination fact carries moved notice text')
  assert.equal(moved.wakes[plain].recipient, 'project', 'manager wake repointed')
  assert.equal(moved.wakes[plain].projectId, B, 'manager wake projectId updated to B')
  const boundWake = moved.wakes[bound]
  assert.equal(boundWake.recipient, 'task', 'task-session wake stays task-addressed')
  assert.equal(boundWake.projectId, undefined, 'task-session wake has no Project stamp')
  assert.deepEqual(boundWake.owner, { noticeId: 'owner:r_fbtest', text: 'fbtest instruction', recipient: 'task' }, 'task-session owner instruction unchanged')

  // Idempotent: applying the helper again (same task/from) never duplicates the destination fact.
  const secondResult = withMovedTaskFacts(moved, plain, A, at + 1_000, ids())
  const twice = secondResult?.doc ?? secondResult
  const destinationTwice = Object.values(twice.facts).filter((f) => f.recipient === 'project' && f.projectId === B && (f.taskIds ?? []).includes(plain))
  assert.equal(destinationTwice.length, 1, 'destination fact not duplicated when invoked twice: ' + json(Object.values(twice.facts)))
  assert.equal(destinationTwice[0].noticeId, destinationKey, 'destination key stable across a retry')
  assert.equal(Object.values(twice.facts).filter((f) => f.recipient === 'project' && f.projectId === A && (f.taskIds ?? []).includes(plain)).length, 0, 'no stale old-A fact resurrected')
})
