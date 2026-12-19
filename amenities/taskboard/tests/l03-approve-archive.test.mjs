/**
 * L03 (approval closes execution resources), the task board's half. Black box, written from the lead's L03
 * requirements and planned public contract only.
 *
 * Requirement facts restated:
 * - L03-1: an awaiting_review task with its own committed taskSessionId and an attached idle work session: the
 *   owner's Approve at the right expectedVersion/reviewId makes it done, keeps whatToReview/howToVerify readable
 *   (L01) and its taskSessionId unchanged; the worker is stopped (connector session_stop) before its binding is
 *   detached (endedAt/endReason closed) and released (session_release); the close journal records the archive
 *   phase 'archiving' with outcome 'pending' before the archive call and calls fishballInstance.taskSessions.archive
 *   for the committed original taskSessionId; a success answer clears doc.closing and resolves with
 *   archive:{sessionId, outcome:'archived'}. The response includes that archive result.
 * - L03-2: approving only a step review, or submitting a stale approval (wrong expectedVersion or a replaced
 *   reviewId), never archives the whole task Session, leaves task B and its bindings untouched and starts no
 *   whole-task close journal/archive.
 * - Failure stage: an archive answer that is not ok (archive-failed / archive-unverified) rejects the approval with
 *   TASK_ARCHIVE_INCOMPLETE and leaves doc.closing in phase 'archive-failed' with archive outcome 'failed', the
 *   original sessionId and the already-completed session outcomes preserved. L09: startup close recovery over a
 *   pending/failed approval archive journal with a working core resumes the missing archive, clears the journal,
 *   keeps the task done with its original taskSessionId and settles its pending completion fact once under the
 *   original owner:<reviewId> key; repeated recovery archives and notifies nothing again.
 *
 * Level: system, a booted DSH with this package and ./l03/fake-core-archive.mjs (the C07 fake core plus a configurable
 * stand-in taskSessions.archive at the core boundary; no board behaviour is faked). The close recovery rows use the
 * board's real store and service (../s04a/world.mjs) over the documents the approval flow produced.
 */
import assert from 'node:assert/strict'
import path from 'node:path'
import { after, test } from 'node:test'
import { bootWorld, newHome, removeHome } from 'fishball-test-helpers/dsh-world'
import { until } from 'fishball-test-helpers/wait'
import { openBoard, memoryDomain } from './s04a/world.mjs'
import { row, inputs, statusChange, worker } from './system/cases.mjs'
import { CODE, FAKE_CORE, FIXTURE, REVIEW_DECISION, ROUTE, SEND_BACK, STATUS, SUBJECT, TARGET, TOOL, WAIT } from './system/constants.mjs'
import { approve, approveBodyOf, sessionOps } from './system/owner.mjs'
import { inReview, reviewStep, stepsOf, taskWith } from './system/procedures.mjs'
import { answerReview } from './system/waiting.mjs'
import { Taskboard, json } from './system/world.mjs'
import { L03_BOARD as L } from './l03/names.mjs'

const STOP = FAKE_CORE.sessionStop
const RELEASE = FAKE_CORE.sessionRelease
const REVIEW = Object.freeze({ whatToReview: 'L03 what to review', howToVerify: 'L03 how to verify' })

function l03Options() {
  return {
    packages: [SUBJECT.dir],
    extension: path.join(import.meta.dirname, 'l03', 'ext.mjs'),
    overlay: [
      { insert: [{ id: FAKE_CORE.row, name: path.join(import.meta.dirname, 'l03', 'fake-core-archive.mjs') }] },
      { id: SUBJECT.name, config: { taskSessions: true } },
    ],
  }
}

/** One booted world for the rows that end with a cleared close; its archive stand-in defaults to ok. */
let mainWorld
let mainHome
after(async () => { await mainWorld?.then((t) => t.w.stop()).catch(() => {}); removeHome(mainHome, 'tb-l03') })
const world = () => (mainWorld ??= (async () => {
  mainHome = newHome('tb-l03')
  const tb = new Taskboard(await bootWorld(mainHome, l03Options()))
  await tb.startManager()
  return tb
})())

/** Fresh world per failure partition, torn down after each case. */
async function withFreshWorld(label, fn) {
  const home = newHome('tb-l03-' + label)
  let tb
  try { tb = new Taskboard(await bootWorld(home, l03Options())) } catch (error) {
    removeHome(home, 'tb-l03-' + label)
    throw error
  }
  try {
    await tb.startManager()
    return await fn(tb)
  } finally {
    await tb.call('l03ArchiveReset').catch(() => {})
    await tb.w.stop().catch(() => {})
    removeHome(home, 'tb-l03-' + label)
  }
}

function l03Row(id, part, title, fn) {
  row(world, id, part, title, async (tb) => {
    try { await fn(tb) } finally {
      await tb.call('l03ArchiveReset')
      await tb.call('s04Script', { entries: [] }); await tb.call('s04Release', {})
      await tb.call('c07Reset'); await tb.call('coreSessionOpsReset')
    }
  })
}

/** An awaiting_review task with its own Session (handoff bound) and one idle attached worker. */
async function ownReviewTask(tb, label, review = REVIEW) {
  const id = await tb.addOne(FIXTURE.title(label))
  const own = await tb.call('s04Bound', { taskId: id })
  assert.equal(typeof own, 'string', 'precondition: the task has its own Session: ' + json(own))
  const s = await worker(tb, { pendingInteraction: false })
  const { bindingId } = await tb.attach(id, s, TARGET.a.targetId)
  await tb.ok(TOOL.update, { id, ...statusChange(id, STATUS.awaitingReview), review })
  const before = await tb.task(id)
  assert.deepEqual([before.status, before.review?.id, before.sessions.length], [STATUS.awaitingReview, before.review?.id, 1], 'precondition: awaiting_review with its review and worker: ' + json(before))
  assert.equal(typeof before.review?.id, 'string', 'precondition: a review id')
  return { id, own, s, bindingId, before }
}

/** The stored board document's task row for id. */
const storedTask = (doc, id) => doc.tasks.find((t) => t.id === id)
const storedBinding = (doc, bindingId) => doc.bindings.find((b) => b.bindingId === bindingId)

/** A boundary core double for the in-process close recovery check; records archive calls and never fakes a board. */
function recoveryCore() {
  const calls = []
  const state = {}
  const archive = async (request) => {
    calls.push({ ...request })
    return { ok: true, taskId: request?.taskId, sessionId: request?.sessionId, archived: true }
  }
  const taskSessions = Object.freeze({
    reserve: () => ({ sessionId: 'session-fbtest-l03-recovery' }),
    create: async () => ({ sessionId: 'session-fbtest-l03-recovery', handle: { dispose: async () => {} } }),
    ensure: async (request) => ({ sessionId: request.sessionId, admitted: false, state: 'queued' }),
    archive,
    withdrawInput: () => 0,
    restoreInput: () => 0,
  })
  const instance = Object.freeze({
    taskSessions,
    taskCards: Object.freeze({ withdrawTask: async (request) => ({ ok: true, taskId: request?.taskId ?? request, cards: [] }) }),
  })
  return { state, instance, calls }
}

/** L09: recovery over a captured pending/failed approval journal with a working core completes its missing archive once. */
async function assertRecoveryCompletesArchive(t, doc, label, expected) {
  const before = doc.closing
  assert.ok(before, label + ': precondition: a close journal to recover')
  assert.equal(before.taskId, expected.taskId, label + ': precondition: journal names the approved task')
  assert.equal(before.archive?.sessionId, expected.taskSessionId, label + ': precondition: journal names the original taskSessionId')
  const key = 'owner:' + expected.reviewId
  const factBefore = doc.facts?.[key]
  const core = recoveryCore()
  const w = await openBoard(t, memoryDomain(JSON.parse(json(doc))), core)
  assert.equal(typeof w.service.recoverClose, 'function', 'the service exports recoverClose()')
  await w.service.recoverClose()
  const after = w.doc()
  assert.equal(core.calls.length, 1, label + ': recovery resumes the missing archive once: ' + json(core.calls))
  assert.deepEqual({ taskId: core.calls[0]?.taskId, sessionId: core.calls[0]?.sessionId }, { taskId: expected.taskId, sessionId: expected.taskSessionId }, label + ': recovery archive call names the original taskSessionId')
  assert.equal(after.closing ?? null, null, label + ': journal cleared after archive and record confirmed: ' + json(after.closing))
  const task = storedTask(after, expected.taskId)
  assert.ok(task, label + ': the task remains on the board')
  assert.equal(task.status, STATUS.done, label + ': task stays done: ' + json({ status: task.status }))
  assert.equal(task.taskSessionId, expected.taskSessionId, label + ': task keeps its original taskSessionId')
  assert.equal(task.generation ?? 1, 1, label + ': first generation remains implicit/unchanged')
  const fact = after.facts?.[key]
  if (factBefore !== undefined || fact !== undefined) {
    assert.ok(fact, label + ': original completion fact under owner:<reviewId> is present/settled: ' + key)
    assert.equal(fact.noticeId, key, label + ': completion fact keeps the original key: ' + json(fact))
    assert.notEqual(fact.completionPending, true, label + ': completion fact is settled (no longer pending): ' + json(fact))
    assert.equal(fact.wake, true, label + ': completion fact is waking: ' + json(fact))
    assert.ok((fact.taskIds ?? []).includes(expected.taskId), label + ': completion fact names the approved task: ' + json(fact))
  }
  const sameTaskFacts = Object.values(after.facts ?? {}).filter((item) => item.noticeId === key || (item.closed === true && (item.taskIds ?? []).includes(expected.taskId)))
  assert.ok(sameTaskFacts.length <= 1, label + ': at most one completion fact/notice for the original key: ' + json(sameTaskFacts))

  await w.service.recoverClose()
  const again = w.doc()
  assert.equal(core.calls.length, 1, label + ': repeated recoverClose does not archive again: ' + json(core.calls))
  assert.equal(again.closing ?? null, null, label + ': repeated recoverClose leaves the journal cleared')
  assert.deepEqual(storedTask(again, expected.taskId), task, label + ': repeated recoverClose leaves the task unchanged')
  assert.deepEqual(again.facts ?? {}, after.facts ?? {}, label + ': repeated recoverClose adds no duplicate completion fact/notice')
  return after
}

// ================================================================= L03-TB-1: whole-task approval archives the original task Session
l03Row('L03-TB-1', 'approve archives', 'owner Approve of an awaiting_review own-Session task with an idle attached worker: session_stop precedes detach (binding not ended while stop is held) and release; while archive is held the stored journal is phase archiving / outcome pending naming the committed taskSessionId and the completed released worker outcome; archive resolves ok -> 200 with archive:{sessionId, outcome:archived}, task done with approvedReview readable and its committed taskSessionId unchanged, binding ended closed, journal cleared, one archive call for the original id', async (tb) => {
  const t = await ownReviewTask(tb, 'L03 approve archives')
  await tb.quiet()
  const beforeDoc = await tb.storedBoard()
  assert.equal(storedTask(beforeDoc, t.id).taskSessionId, t.own, 'precondition: the committed task session identity is stored')
  const [bridgeFrom, archiveFrom] = [await tb.call('coreBridgeCount'), await tb.call('l03ArchiveCount')]
  await tb.call('l03SetArchive', { spec: { kind: L.answer.ok, hold: true } })
  await tb.call('coreSessionOps', { sessionId: t.s, answers: { [STOP]: FAKE_CORE.opAnswer.hold } })
  const pending = approve(tb, await approveBodyOf(tb, t.id))
  pending.catch(() => {})
  assert.ok(await until(async () => (await tb.call('coreSessionOpsHeld')) > 0, WAIT.untilMs, WAIT.pollMs), 'precondition: the close session_stop is in flight')

  // While stop is held: not yet detached, no release, no archive yet, still awaiting review on the journal's closing stage.
  const duringStop = await tb.storedBoard()
  const heldBinding = storedBinding(duringStop, t.bindingId)
  assert.equal(heldBinding.endedAt ?? null, null, 'the binding is not detached while its session_stop is in flight: ' + json(heldBinding))
  const stopOps = await sessionOps(tb, bridgeFrom, t.s)
  assert.deepEqual(stopOps.map((c) => c.op), [STOP], 'only session_stop was called while held: ' + json(stopOps))
  assert.equal(await tb.call('l03ArchiveCount'), archiveFrom, 'no archive call before the worker stops')
  assert.equal(storedTask(duringStop, t.id).status, STATUS.awaitingReview, 'the approval is not complete while stop is in flight')
  assert.equal(await tb.call('l03ArchiveHeld'), 0, 'no archive in flight before stop completes')

  // Let stop complete; the close detaches, releases the worker, then calls archive, which is held.
  await tb.call('coreSessionOps', { sessionId: t.s, answers: {} })
  await tb.call('coreSessionOpsRelease')
  assert.ok(await until(async () => (await tb.call('l03ArchiveHeld')) > 0, WAIT.untilMs, WAIT.pollMs), 'the close reaches the archive stage after stop/detach/release')

  const ops = await sessionOps(tb, bridgeFrom, t.s)
  assert.deepEqual(ops.map((c) => c.op), [STOP, RELEASE], 'stop then release of the worker: ' + json(ops))
  const archivingDoc = await tb.storedBoard()
  const ended = storedBinding(archivingDoc, t.bindingId)
  assert.equal(typeof ended.endedAt, 'number', 'after stop/release the worker binding is detached (endedAt set): ' + json(ended))
  assert.equal(ended.endReason, 'closed', 'the closed binding end reason: ' + json(ended))
  const journal = archivingDoc.closing
  assert.ok(journal, 'the close journal is present during the archive stage: ' + json(archivingDoc.closing))
  assert.equal(journal.phase, L.phase.archiving, 'journal phase archiving before the archive call: ' + json(journal))
  assert.equal(journal.archive?.sessionId, t.own, 'journal archive names the original task Session: ' + json(journal.archive))
  assert.equal(journal.archive?.outcome, L.outcome.pending, 'journal archive outcome pending before the call answers: ' + json(journal.archive))
  const releasedEntry = journal.sessions.find((item) => item.sessionId === t.s)
  assert.deepEqual([releasedEntry?.bindingId, releasedEntry?.outcome], [t.bindingId, 'released'], 'already-completed worker outcome kept in the journal: ' + json(journal.sessions))

  const calls = (await tb.call('l03ArchiveCalls', { from: archiveFrom }))
  assert.equal(calls.length, 1, 'one archive call: ' + json(calls))
  assert.equal(calls[0].request?.taskId, t.id, 'archive taskId is the approved task: ' + json(calls[0].request))
  assert.equal(calls[0].request?.sessionId, t.own, 'archive sessionId is the committed original taskSessionId: ' + json(calls[0].request))
  assert.equal(calls[0].bound, t.own, 'the board still binds the taskSessionId when archive is called')
  assert.notEqual((await tb.call('l03ArchiveCount')), undefined)

  // Let archive answer ok; the approval succeeds with the archive result and clears the journal.
  await tb.call('l03ArchiveRelease')
  const r = await pending
  assert.equal(r.status, ROUTE.status.ok, 'approve route answers success: ' + r.text)
  assert.equal(r.json?.ok, true, 'approve ok: ' + r.text)
  assert.deepEqual(r.json.archive, { sessionId: t.own, outcome: L.outcome.archived }, 'the approval response carries the archive result: ' + r.text)
  const after = await tb.task(t.id)
  assert.equal(after.status, STATUS.done, 'the task is done: ' + json({ status: after.status }))
  assert.deepEqual(after.approvedReview, REVIEW, 'L01: whatToReview/howToVerify stay readable after approval: ' + json(after.approvedReview))
  assert.deepEqual(r.json.sessions.map((x) => [x.bindingId, x.sessionId, x.outcome]), [[t.bindingId, t.s, 'released']], 'the close response reports the released worker: ' + json(r.json.sessions))
  const finalDoc = await tb.storedBoard()
  assert.equal(storedTask(finalDoc, t.id).taskSessionId, t.own, 'the committed taskSessionId is unchanged after approval')
  assert.equal(storedTask(finalDoc, t.id).status, STATUS.done, 'stored task done')
  assert.ok(finalDoc.closing == null, 'the close journal is cleared on success: ' + json(finalDoc.closing))
  assert.equal(await tb.call('l03ArchiveCount'), archiveFrom + 1, 'exactly one archive call for the approval')
})

// ================================================================= L03-TB-2: step approval never archives the whole task
l03Row('L03-TB-2', 'step approval', 'owner Approve of a procedure step review on a task with its own Session: the step is approved and done, the whole task Session is not archived, the taskSessionId binding and task remain open, and another own-Session task B with its idle worker is untouched (no archive call, no session op on B)', async (tb) => {
  const b = await ownReviewTask(tb, 'L03 step bystander B')
  const name = 'Review step'
  const id = await taskWith(tb, 'L03 step approve', [[reviewStep(name)], ['Next']])
  const ownA = await tb.call('s04Bound', { taskId: id })
  assert.equal(typeof ownA, 'string', 'precondition: task A has its own Session')
  const { recordId } = await inReview(tb, id, name)
  await tb.quiet()
  const [archiveFrom, bridgeFrom] = [await tb.call('l03ArchiveCount'), await tb.call('coreBridgeCount')]
  const beforeDoc = await tb.storedBoard()
  const beforeB = storedTask(beforeDoc, b.id)
  const beforeBWorker = storedBinding(beforeDoc, b.bindingId)
  assert.equal(storedTask(beforeDoc, id).taskSessionId, ownA, 'precondition: A has a committed taskSessionId')

  const r = await approve(tb, { taskId: id, expectedVersion: (await tb.task(id)).version, reviewId: recordId })
  assert.equal(r.status, ROUTE.status.ok, 'the step review is approved: ' + r.text)
  assert.equal(r.json?.ok, true, 'step approval ok: ' + r.text)
  assert.equal(r.json.archive, undefined, 'a step approval carries no task archive result: ' + r.text)
  const afterTask = await tb.task(id)
  assert.equal(afterTask.status, STATUS.inProgress, 'the task stays in_progress after its step review is approved: ' + afterTask.status)
  assert.deepEqual([stepsOf(afterTask)[name].status, stepsOf(afterTask)[name].decision], [STATUS.done, 'approved'], 'the step is approved and done: ' + json(stepsOf(afterTask)[name]))
  assert.equal(await tb.call('l03ArchiveCount'), archiveFrom, 'approving a step never calls taskSessions.archive')
  const afterDoc = await tb.storedBoard()
  assert.equal(storedTask(afterDoc, id).taskSessionId, ownA, 'the task Session identity is unchanged')
  assert.equal(await tb.call('s04Bound', { taskId: id }), ownA, 'the board still binds the task to its own Session')
  assert.ok(afterDoc.closing == null, 'a step approval never starts a whole-task close journal: ' + json(afterDoc.closing))

  assert.equal(storedTask(afterDoc, b.id).taskSessionId, b.own, 'B task Session identity unchanged')
  assert.deepEqual([storedTask(afterDoc, b.id).status, storedTask(afterDoc, b.id).version], [beforeB.status, beforeB.version], 'B task unchanged')
  assert.deepEqual(storedBinding(afterDoc, b.bindingId), beforeBWorker, 'B worker binding unchanged')
  assert.deepEqual(await sessionOps(tb, bridgeFrom, b.s), [], 'B worker got no session_stop/release')
})

// ================================================================= L03-TB-3: stale approval (version / replaced reviewId) archives nothing
l03Row('L03-TB-3', 'stale approval', 'owner Approve of an own-Session awaiting_review task with a wrong expectedVersion (stale) or with a replaced/stale reviewId (REVIEW_REPLACED): refused, no archive call and no whole-task close journal, taskSessionId unchanged, task remains awaiting_review, and task B with its own Session and idle worker is untouched', async (tb) => {
  const b = await ownReviewTask(tb, 'L03 stale bystander B')
  await tb.quiet()
  let lastArchive = await tb.call('l03ArchiveCount')
  let lastBridge = await tb.call('coreBridgeCount')
  const beforeB = storedTask(await tb.storedBoard(), b.id)

  await inputs([
    ['wrong expectedVersion (version - 1)', (task, body) => ({ ...body, expectedVersion: task.version - 1 }), ROUTE.status.conflict, CODE.stale],
    ['wrong expectedVersion (version + 1)', (task, body) => ({ ...body, expectedVersion: task.version + 1 }), ROUTE.status.conflict, CODE.stale],
  ], async (label, mutate, status, code) => {
    const t = await ownReviewTask(tb, 'L03 stale ' + label)
    await tb.quiet()
    const body = mutate(t.before, await approveBodyOf(tb, t.id))
    const archiveBefore = await tb.call('l03ArchiveCount')
    const bridgeBefore = await tb.call('coreBridgeCount')
    const r = await approve(tb, body)
    assert.equal(r.status, status, label + ': stale approval status: ' + r.text)
    assert.deepEqual([r.json?.ok, r.json?.code], [false, code], label + ': stale approval refusal: ' + r.text)
    assert.equal(await tb.call('l03ArchiveCount'), archiveBefore, label + ': no archive call')
    assert.equal((await tb.task(t.id)).status, STATUS.awaitingReview, label + ': task stays awaiting_review')
    assert.equal(storedTask(await tb.storedBoard(), t.id).taskSessionId, t.own, label + ': taskSessionId unchanged')
    assert.ok((await tb.storedBoard()).closing == null, label + ': no close journal')
    assert.deepEqual(await sessionOps(tb, bridgeBefore, t.s), [], label + ': no worker session op')
  })
  lastArchive = await tb.call('l03ArchiveCount')
  lastBridge = await tb.call('coreBridgeCount')

  // A replaced review: submit r1, send back to in_progress, resubmit r2; approving with r1 is REVIEW_REPLACED.
  const t = await ownReviewTask(tb, 'L03 stale replaced review')
  await tb.quiet()
  const oldReviewId = t.before.review.id
  const sentBack = await tb.post(SEND_BACK.route, { taskId: t.id, reviewId: oldReviewId, feedback: 'L03 send back before resubmission', expectedVersion: t.before.version })
  assert.equal(sentBack.status, ROUTE.status.ok, 'precondition: send back succeeds: ' + sentBack.text)
  await tb.ok(TOOL.update, { id: t.id, status: STATUS.awaitingReview, review: { whatToReview: 'L03 replacement what', howToVerify: 'L03 replacement how' } })
  const now = await tb.task(t.id)
  assert.notEqual(now.review.id, oldReviewId, 'precondition: a new review id replaced the old one')
  const archiveBefore = await tb.call('l03ArchiveCount')
  const bridgeBefore = await tb.call('coreBridgeCount')
  const r = await approve(tb, { taskId: t.id, expectedVersion: now.version, reviewId: oldReviewId })
  assert.equal(r.status, ROUTE.status.conflict, 'replaced review id status: ' + r.text)
  assert.deepEqual([r.json?.ok, r.json?.code], [false, REVIEW_DECISION.replaced], 'replaced review id refused REVIEW_REPLACED: ' + r.text)
  assert.equal(await tb.call('l03ArchiveCount'), archiveBefore, 'no archive call for a stale review id')
  assert.equal((await tb.task(t.id)).status, STATUS.awaitingReview, 'task stays awaiting_review')
  assert.equal(storedTask(await tb.storedBoard(), t.id).taskSessionId, t.own, 'taskSessionId unchanged')
  assert.ok((await tb.storedBoard()).closing == null, 'no close journal for a stale review id')
  assert.deepEqual(await sessionOps(tb, bridgeBefore, t.s), [], 'no worker session op for a stale review id')

  // B never moved through any stale refusal.
  const afterDoc = await tb.storedBoard()
  assert.deepEqual(storedTask(afterDoc, b.id), beforeB, 'B task unchanged by stale approvals')
  assert.equal(storedBinding(afterDoc, b.bindingId).endedAt ?? null, null, 'B worker binding still active')
  assert.equal(await tb.call('l03ArchiveCount'), lastArchive + 0, 'no archive call from stale approvals')
  const allOps = await sessionOps(tb, lastBridge)
  assert.ok(!allOps.some((c) => c.args?.sessionId === b.s), 'B worker never stopped/released: ' + json(allOps))
})

// ================================================================= failure stage: archive failure rejects and preserves an incomplete journal
async function failureStage(t, code) {
  return withFreshWorld('fail-' + code, async (tb) => {
    const t0 = await ownReviewTask(tb, 'L03 archive ' + code)
    await tb.quiet()
    await tb.call('l03SetArchive', { spec: { kind: L.answer.refuse, code, hold: true } })
    const before = storedTask(await tb.storedBoard(), t0.id)
    const pending = approve(tb, await approveBodyOf(tb, t0.id))
    pending.catch(() => {})
    assert.ok(await until(async () => (await tb.call('l03ArchiveHeld')) > 0, WAIT.untilMs, WAIT.pollMs), code + ': precondition: the archive call is in flight')

    // Pending journal snapshot while archive is held (also proves archiving/pending is durable before the call answers).
    const pendingDoc = await tb.storedBoard()
    const journal = pendingDoc.closing
    assert.ok(journal, code + ': a close journal exists while archive is in flight: ' + json(pendingDoc.closing))
    assert.equal(journal.phase, L.phase.archiving, code + ': pending journal phase archiving: ' + json(journal))
    assert.equal(journal.archive?.sessionId, t0.own, code + ': pending journal archive sessionId is the original task Session')
    assert.equal(journal.archive?.outcome, L.outcome.pending, code + ': pending journal archive outcome pending')
    assert.equal(journal.sessions.find((x) => x.sessionId === t0.s)?.outcome, 'released', code + ': completed worker outcome already in the journal')
    await assertRecoveryCompletesArchive(t, pendingDoc, code + ' pending', { taskId: t0.id, taskSessionId: t0.own, reviewId: t0.before.review.id })

    // Let the failure answer: approval rejects TASK_ARCHIVE_INCOMPLETE and the journal keeps the failed stage.
    await tb.call('l03ArchiveRelease')
    const r = await pending
    assert.equal(r.status >= 200 && r.status < 300, false, code + ': the approval must not report success: ' + r.status + ' ' + r.text)
    assert.equal(r.json?.ok, false, code + ': approval is a refusal: ' + r.text)
    assert.equal(r.json?.code, L.code.archiveIncomplete, code + ': refusal code TASK_ARCHIVE_INCOMPLETE: ' + r.text)
    const failedDoc = await tb.storedBoard()
    const failedJournal = failedDoc.closing
    assert.ok(failedJournal, code + ': the incomplete close journal remains: ' + json(failedDoc.closing))
    assert.equal(failedJournal.phase, L.phase.archiveFailed, code + ': journal phase archive-failed: ' + json(failedJournal))
    assert.equal(failedJournal.archive?.sessionId, t0.own, code + ': journal keeps the original sessionId: ' + json(failedJournal.archive))
    assert.equal(failedJournal.archive?.outcome, L.outcome.failed, code + ': journal archive outcome failed: ' + json(failedJournal.archive))
    assert.equal(failedJournal.sessions.find((x) => x.sessionId === t0.s)?.outcome, 'released', code + ': completed session outcomes kept: ' + json(failedJournal.sessions))
    assert.equal(failedJournal.sessions.find((x) => x.sessionId === t0.s)?.bindingId, t0.bindingId, code + ': kept outcome keeps its binding')
    const afterTask = storedTask(failedDoc, t0.id)
    assert.equal(afterTask.taskSessionId, before.taskSessionId, code + ': taskSessionId unchanged')
    assert.equal(await tb.call('l03ArchiveCount'), 1, code + ': one archive call')
    await assertRecoveryCompletesArchive(t, failedDoc, code + ' failed', { taskId: t0.id, taskSessionId: t0.own, reviewId: t0.before.review.id })
  })
}

test('L03-TB-4 failure stage', { timeout: WAIT.testMs * 2 }, async (t) => {
  for (const code of [L.coreCode.failed, L.coreCode.unverified]) await failureStage(t, code)
})
