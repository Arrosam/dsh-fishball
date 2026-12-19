/**
 * TB2b stale Project-lane fact suppression tests (requirement 3): a queued record addressed to a
 * Project manager is obsolete and never delivered when its task no longer belongs to that Project,
 * or when the task is closed/closing - except a final completion fact for a done task, which stays
 * current until admitted. A Project archived in DSH adds no board-side filter/withdrawal: the board
 * still hands the Project lane fact to core (core standing holds/suppresses it).
 */
import assert from 'node:assert/strict'
import test from 'node:test'
import { TB2B, STATUS, json, openTb2b } from './tb2b/world.mjs'

const A = TB2B.project.a.id
const B = TB2B.project.b.id
const completionKey = (reviewId) => 'owner:' + reviewId

function pendingRecordOf(w, { projectId, taskId, key }) {
  return [...w.projectRecords.values()].find((record) => record.delivery.projectId === projectId
    && (key === undefined ? record.delivery.taskId === taskId : record.key === key)
    && (taskId === undefined || record.payloadRef?.taskIds?.includes(taskId)))
}

test('TB2b-STALE-ST-01 queued old-Project fact for a moved task becomes obsolete, is not current and is discarded without delivery', async (t) => {
  const w = await openTb2b(t, { holdProjects: [A] })
  const task = await w.add(A, TB2B.title('stale move'))
  await w.tick()
  await w.flush()
  const old = pendingRecordOf(w, { projectId: A, taskId: task })
  assert.ok(old, 'precondition: a task fact is queued on Project A\'s lane: ' + json([...w.projectRecords.values()].map((r) => r.delivery)))
  assert.equal(old.handed, undefined, 'precondition: held by Project A lane')
  assert.equal(w.viewOf().isCurrent(old), true, 'precondition: current while task still belongs to A')
  assert.equal(w.viewOf().isObsolete(old), false, 'precondition: not obsolete while task still belongs to A')

  await w.update({ id: task, project_id: B, expectedVersion: w.task(task).version })
  await w.tick()
  await w.flush()
  assert.equal(w.viewOf().isCurrent(old), false, 'old Project record is not current after the move')
  assert.equal(w.viewOf().isObsolete(old), true, 'old Project record is obsolete after the move: ' + json(old))

  w.holdProject(A, false)
  await w.flush()
  await w.tick()
  await w.flush()
  assert.equal(old.handed, 'discarded', 'old record settled discarded, not admitted')
  assert.equal(w.projectHanded.some((item) => item.key === old.key && item.projectId === A), false, 'old record never handed to old Project manager')
})

test('TB2b-STALE-ST-02 a closed or closing task\'s generic Project fact is obsolete and not delivered; the final completion fact for a done task stays current and is delivered once', async (t) => {
  const w = await openTb2b(t, { holdProjects: [A] })
  // Closed by drop: old generic project fact becomes obsolete.
  const dropped = await w.add(A, TB2B.title('stale dropped'))
  await w.tick()
  await w.flush()
  const droppedRecord = pendingRecordOf(w, { projectId: A, taskId: dropped })
  assert.ok(droppedRecord, 'precondition: dropped task has a queued A fact')
  const dropOut = await w.drop(dropped)
  assert.equal(dropOut?.ok, true, 'precondition: drop succeeds: ' + json(dropOut))
  await w.tick()
  await w.flush()
  assert.equal(w.task(dropped).status, STATUS.dropped)
  assert.equal(w.viewOf().isObsolete(droppedRecord), true, 'closed task generic project fact is obsolete')
  assert.equal(w.viewOf().isCurrent(droppedRecord), false, 'closed task generic project fact is not current')

  // Closing journal: task still open but a close is in flight -> generic project fact not deliverable.
  const closing = await w.add(A, TB2B.title('stale closing'))
  await w.tick()
  await w.flush()
  const closingRecord = pendingRecordOf(w, { projectId: A, taskId: closing })
  assert.ok(closingRecord, 'precondition: closing task has a queued A fact')
  await w.store.change((doc) => ({ doc: { ...doc, closing: { taskId: closing, sessions: [], source: 'owner-drop', phase: 'closing', at: w.now() } } }))
  await w.flush()
  assert.equal(w.viewOf().isCurrent(closingRecord), false, 'closing task generic project fact is not current')
  assert.equal(w.viewOf().isObsolete(closingRecord), true, 'closing task generic project fact is obsolete')
  await w.store.change((doc) => ({ doc: { ...doc, closing: null } }))

  // Final approval completion fact (done task, closed:true): exception, stays current and is delivered once on admission.
  const done = await w.add(A, TB2B.title('completion exception'))
  const reviewId = await w.fileReview(done)
  await w.tick()
  await w.flush()
  const initialRecord = pendingRecordOf(w, { projectId: A, taskId: done })
  assert.ok(initialRecord, 'precondition: done task initial generic fact queued')
  const out = await w.approve(done, reviewId)
  assert.equal(out?.ok, true, 'precondition: approval succeeds: ' + json(out))
  await w.flush()
  await w.tick()
  await w.flush()
  const key = completionKey(reviewId)
  const completionRecord = pendingRecordOf(w, { projectId: A, taskId: done, key })
  assert.ok(completionRecord, 'completion record queued on Project A: ' + json([...w.projectRecords.values()].map((r) => r.key)))
  assert.equal(w.task(done).status, STATUS.done, 'task is done (closed)')
  assert.equal(w.viewOf().isObsolete(completionRecord), false, 'final completion fact for a done task is not obsolete')
  assert.equal(w.viewOf().isCurrent(completionRecord), true, 'final completion fact is current while pending: ' + json(completionRecord))
  assert.equal(w.viewOf().isObsolete(initialRecord), true, 'the same task\'s earlier generic fact becomes obsolete once closed')

  w.holdProject(A, false)
  await w.flush()
  await w.tick()
  await w.flush()
  const delivered = w.projectHanded.filter((item) => item.projectId === A && item.key === key)
  assert.equal(delivered.length, 1, 'only the completion fact is delivered for the done task: ' + json(delivered))
  assert.equal(delivered[0].key, key, 'delivered completion key owner:<reviewId> once')
  assert.equal(delivered[0].taskId, null, 'closed completion record carries the project-level null taskId stamp')
  assert.equal(delivered[0].wake, true)
  assert.equal(w.projectHanded.some((item) => item.projectId === A && item.key === initialRecord.key), false, 'earlier generic fact for the closed task was discarded, not delivered')
  assert.equal(w.projectHanded.some((item) => item.key === droppedRecord.key && item.projectId === A), false, 'dropped task fact was never delivered')
})

test('TB2b-STALE-EP-01 archived Project lane adds no board-side filter: the board still hands the Project fact to core, never main; core standing is what holds an archived lane', async (t) => {
  const w = await openTb2b(t, { holdProjects: [A] })
  w.archiveProject(A)
  assert.equal(w.archivedProjects.has(TB2B.project.a.sessionId), true, 'precondition: Project A session archived in DSH state')
  const task = await w.add(A, TB2B.title('archived project task'))
  await w.tick()
  await w.flush()
  const calls = w.projectCalls.filter((call) => call.projectId === A && call.events.some((event) => event.payloadRef?.taskIds?.includes(task)))
  assert.equal(calls.length, 1, 'board publishes to the archived Project lane (core holds it): ' + json(w.projectCalls))
  assert.equal(calls[0].taskId, task)
  assert.deepEqual(w.mainCalls, [], 'archived Project fact never falls back to main')
  // The held core record remains on the archived lane, not delivered/woken by the board; the fake
  // core keeps the lane held (its standing rejects admission of an archived Project Session).
  const record = pendingRecordOf(w, { projectId: A, taskId: task })
  assert.ok(record && record.handed === undefined, 'record stays queued on the suspended Project lane')
  await w.tick()
  await w.flush()
  assert.equal(record.handed, undefined, 'archived lane record is not admitted or woken while held')
  assert.equal(w.mainCalls.length, 0, 'archived Project task never wakes main')
  assert.equal(w.projectHanded.length, 0, 'nothing delivered on the suspended lane')
})
