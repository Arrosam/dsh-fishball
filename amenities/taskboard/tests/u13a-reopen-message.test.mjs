/**
 * U13a task board owner reopen-and-deliver route (POST /api/fishball-taskboard/reopen-message).
 * Black box, derived only from the split task U13a requirements and the agreed interface contract; the fake
 * core is the L07 stand-in that records taskSessions.reopen calls, and the board's stored document and view
 * are the observables. Production sources are not read.
 *
 * Restated contract facts:
 * - Body { taskId, sessionId, expectedVersion, message, submissionId }; message follows the formal Reopen
 *   instruction rules (trimmed single line, 1..500 code points, invalid field 'instruction'); submissionId is
 *   nonblank and at most 128 code points (invalid field 'submissionId').
 * - A closed (done or dropped) bound task at expectedVersion, with sessionId equal to its committed
 *   taskSessionId, reopens first through the core controlled reopen (same original Session, generation + 1)
 *   and delivers the message as the sole instruction once to that Session, with no main wake; success is
 *   { ok:true, revision, task, submissionId, noticeId:'reopen:<taskId>:<expectedVersion>' } and a receipt in
 *   the stored board doc ownerReopens array.
 * - Replaying the same submissionId with the identical payload returns the same success and makes no
 *   further core call/write/delivery; reusing it with a different payload is 409 stale with no side effect.
 * - Failure (core refusal, throw/reject, missing capability) is 503 TASK_REOPEN_FAILED with sessionId and
 *   reason, writes no receipt, keeps the card closed and creates no replacement session; a failed
 *   submissionId may be retried and fails again while broken.
 * - Open tasks, mismatched session bindings, unbound closed tasks and malformed input are refused before
 *   any core reopen; an older board doc without ownerReopens remains valid; ownerReopens keeps 64 newest.
 *
 * Techniques: EP/BVA (message length 1/500/501 code points including emoji, submissionId 128/129, versions,
 * body shapes), decision table (closure x binding x version x submission state), state transitions
 * (closed -> reopened -> replays/second send; failure -> retry -> recovery; generation 2 -> 3 obsolescence).
 */
import assert from 'node:assert/strict'
import path from 'node:path'
import { after } from 'node:test'
import { bootWorld, newHome, removeHome } from 'fishball-test-helpers/dsh-world'
import { until } from 'fishball-test-helpers/wait'
import { row } from './system/cases.mjs'
import { APPROVE, AUTHORED, CODE, DSH, FAKE_CORE, FIXTURE, OWNER, ROUTE, STATUS, SUBJECT, TOOL, WAIT, unique } from './system/constants.mjs'
import { activityHas, approve, drop, refusedRoute } from './system/owner.mjs'
import { Taskboard, json, pick } from './system/world.mjs'
import { L07 } from './l07/names.mjs'

const U13A = Object.freeze({
  route: '/api/fishball-taskboard/reopen-message',
  taskSessionRoute: '/api/fishball-taskboard/task-session',
  status: Object.freeze({ ok: 200, badRequest: 400, notFound: 404, conflict: 409, unavailable: 503 }),
  code: Object.freeze({
    invalidInput: 'invalid-input', stale: 'stale', notFound: 'not-found',
    reopenFailed: 'TASK_REOPEN_FAILED', sessionUnavailable: 'TASK_SESSION_UNAVAILABLE',
    notAllowed: 'STATUS_TRANSITION_NOT_ALLOWED',
  }),
  field: Object.freeze({ instruction: 'instruction', submissionId: 'submissionId', taskId: 'taskId', expectedVersion: 'expectedVersion', sessionId: 'sessionId' }),
  instructionMax: 500, submissionMax: 128,
  emoji: '🐟',
  generation: Object.freeze({ first: 1, reopened: 2, again: 3 }),
  receiptCap: 64,
  copy: Object.freeze({ notice: (taskId, version) => 'reopen:' + taskId + ':' + version }),
})

const short = () => crypto.randomUUID().slice(0, 8)
const marker = (label) => 'fbtest u13a ' + label + ' ' + unique()
const submission = (label) => 'fbtest-u13a-sub-' + label + '-' + unique()
const storedTask = (doc, id) => doc.tasks.find((task) => task.id === id)
const postReopenMessage = (tb, body) => tb.post(U13A.route, body)

let sharedWorld
let sharedHome
after(async () => { await sharedWorld?.then((t) => t.w.stop()).catch(() => {}); removeHome(sharedHome, 'tb-u13a') })
const world = () => (sharedWorld ??= (async () => {
  sharedHome = newHome('tb-u13a')
  const options = {
    packages: [SUBJECT.dir],
    env: { [FAKE_CORE.taskRolesEnv]: '1' },
    extension: path.join(import.meta.dirname, 'u13a', 'ext.mjs'),
    overlay: [
      { insert: [{ id: FAKE_CORE.row, name: path.join(import.meta.dirname, 'l07', 'fake-core-reopen.mjs') }] },
      { id: SUBJECT.name, config: { taskSessions: true } },
    ],
  }
  const tb = new Taskboard(await bootWorld(sharedHome, options))
  await tb.startManager()
  return tb
})())

function u13aRow(id, part, title, fn) {
  row(world, id, part, title, async (tb) => {
    try { await fn(tb) } finally {
      await tb.call('l07ReopenReset')
      await tb.call('c07Reset')
      await tb.call('s04Script', { entries: [] })
      await tb.call('s04Release', {})
      await tb.call('coreSessionOpsReset')
      await tb.call('coreTaskRefuse', { value: false })
      await tb.call('coreBudget', { turns: 0 })
    }
  })
}

/** A bound in_progress work task created in an owner turn (so ownerWords are stored). */
async function ownTask(tb, label) {
  const title = FIXTURE.title('u13a ' + label)
  const item = {
    title, status: STATUS.inProgress,
    goal: marker('goal ' + label), criteria: marker('criteria ' + label),
    background: marker('background ' + label), note: marker('note ' + label),
  }
  const callId = 'fbtest-u13a-add-' + short()
  const ownerWords = marker('owner words ' + label)
  const out = await tb.call('scriptedTurn', {
    sessionId: tb.manager,
    scripts: [[{ tool: TOOL.add, id: callId, args: { tasks: [item] } }]],
    content: [{ type: DSH.textBlock, text: ownerWords }],
  })
  const result = out.results.find((r) => r.callId === callId)
  assert.ok(result, 'precondition: taskboard_add ran: ' + json(out))
  const value = JSON.parse(result.text)
  assert.equal(value?.ok, true, 'precondition: taskboard_add succeeded: ' + result.text)
  const id = value.created[0].id
  const own = await tb.call('s04Bound', { taskId: id })
  assert.equal(typeof own, 'string', 'precondition: the task has its own committed task Session: ' + json(own))
  assert.ok(own.trim() !== '', 'precondition: non-blank task Session')
  return { id, own, title, item }
}

async function dropTask(tb, id) {
  const before = await tb.task(id)
  const r = await drop(tb, { taskId: id, expectedVersion: before.version })
  assert.equal(r.status, U13A.status.ok, 'precondition: owner Drop succeeds: ' + r.text)
  assert.equal(r.json?.ok, true, 'precondition: Drop answer: ' + r.text)
  const dropped = await tb.task(id)
  assert.equal(dropped.status, STATUS.dropped, 'precondition: dropped: ' + json(dropped))
  return dropped
}

async function droppedTask(tb, label) {
  const made = await ownTask(tb, label)
  const dropped = await dropTask(tb, made.id)
  return { ...made, dropped }
}

async function acceptedTask(tb, label) {
  const made = await ownTask(tb, label)
  await tb.ok(TOOL.update, { id: made.id, status: STATUS.awaitingReview, review: L07.review.old })
  const awaiting = await tb.task(made.id)
  assert.deepEqual([awaiting.status, typeof awaiting.review?.id], [STATUS.awaitingReview, 'string'], 'precondition: awaiting review: ' + json(awaiting))
  const r = await approve(tb, { taskId: made.id, expectedVersion: awaiting.version, reviewId: awaiting.review.id })
  assert.equal(r.status, U13A.status.ok, 'precondition: owner approval succeeds: ' + r.text)
  assert.equal(r.json?.ok, true, 'precondition: approval ok: ' + r.text)
  const done = await tb.task(made.id)
  assert.match(json(done), new RegExp(L07.review.old.whatToReview), 'precondition: old approval note stored')
  assert.equal(done.status, STATUS.done, 'precondition: accepted task done: ' + json(done))
  await tb.quiet()
  return { ...made, done }
}

const receiptOf = (doc, submissionId) => (Array.isArray(doc.ownerReopens) ? doc.ownerReopens.find((item) => item.submissionId === submissionId) : undefined)
/** The stored document without the board's transient derived facts (delivered/cleared asynchronously by the scheduler). */
const stableDoc = (doc) => { const { facts, ...rest } = doc; return rest }
const hasReceipt = (doc, submissionId) => receiptOf(doc, submissionId) !== undefined
const clone = (value) => JSON.parse(JSON.stringify(value))

/** One successful POST's answers, stored receipt, core reopen call and single task-addressed instruction. */
async function assertReopenSuccess(tb, {
  taskId, own, expectedVersion, message, submissionId, generation, coreFrom, queueFrom, noticeMark,
}) {
  const trimmed = String(message).trim()
  const noticeId = U13A.copy.notice(taskId, expectedVersion)
  const r = await postReopenMessage(tb, { taskId, sessionId: own, expectedVersion, message, submissionId })
  assert.equal(r.status, U13A.status.ok, 'reopen-message succeeds: ' + r.text)
  assert.equal(r.json?.ok, true, 'success ok: ' + r.text)
  assert.equal(typeof r.json?.revision, 'number', 'success revision is a number: ' + r.text)
  assert.equal(r.json?.submissionId, submissionId, 'success echoes submissionId: ' + r.text)
  assert.equal(r.json?.noticeId, noticeId, 'success noticeId is deterministic: ' + r.text)
  assert.equal(r.json?.task?.id, taskId, 'success task id: ' + r.text)
  assert.equal(r.json?.task?.status, STATUS.inProgress, 'success task is open in_progress: ' + r.text)
  assert.equal(r.json?.task?.version, expectedVersion + 1, 'success task version + 1: ' + r.text)
  assert.equal((await tb.read()).revision, r.json.revision, 'answer revision is the new board revision')
  const viewTask = (await tb.board()).tasks.find((task) => task.id === taskId)
  assert.deepEqual(r.json.task, viewTask, 'success task is the updated board task view')

  const after = await tb.task(taskId)
  assert.deepEqual([after.status, after.version], [STATUS.inProgress, expectedVersion + 1], 'card reopened at version + 1: ' + json({ status: after.status, version: after.version }))
  assert.ok(activityHas(after, OWNER.reopenedLine(trimmed), OWNER.ownerKind), 'owner reopen activity line carries the trimmed message: ' + json(after.activity))
  if (after.kind === 'watching') assert.equal(after.watch, null, 'a watching reopened card has no arm')

  const doc = await tb.storedBoard()
  const stored = storedTask(doc, taskId)
  assert.equal(stored.taskSessionId, own, 'original taskSessionId kept')
  assert.equal(stored.generation, generation, 'stored generation advanced to ' + generation)
  assert.equal(stored.status, STATUS.inProgress, 'stored task is open')
  assert.ok(Array.isArray(doc.ownerReopens), 'ownerReopens array persisted on the board doc')
  const receipt = receiptOf(doc, submissionId)
  assert.ok(receipt, 'durable receipt for ' + submissionId + ': ' + json(doc.ownerReopens))
  assert.deepEqual(pick(receipt, ['submissionId', 'taskId', 'sessionId', 'expectedVersion', 'instruction', 'noticeId']), {
    submissionId, taskId, sessionId: own, expectedVersion, instruction: trimmed, noticeId,
  }, 'receipt fields: ' + json(receipt))

  const calls = await tb.call('l07ReopenCalls', { from: coreFrom })
  assert.equal(calls.length, 1, 'exactly one core taskSessions.reopen call: ' + json(calls))
  const call = calls[0]
  assert.equal(call.argCount, 1, 'reopen called with one request object')
  assert.deepEqual(call.request, { taskId, sessionId: own, generation: generation - 1 }, 'core reopen names the original Session and its closed generation: ' + json(call.request))
  assert.equal(call.bound, own, 'board still binds the original Session when core is called')
  assert.deepEqual(pick(call.standing ?? {}, ['taskSessionId', 'generation', 'open']), { taskSessionId: own, generation: generation - 1, open: false }, 'core called while the card is closed in the old generation: ' + json(call.standing))
  assert.deepEqual(pick(call.answer ?? {}, ['ok', 'taskId', 'sessionId', 'generation']), { ok: true, taskId, sessionId: own, generation }, 'core answered ok at the new generation: ' + json(call.answer))

  await until(async () => (await tb.call('coreTaskQueue', { from: queueFrom })).some((item) => item.taskId === taskId && (item.events ?? []).some((event) => event.payloadRef?.instruction === true)), WAIT.untilMs, WAIT.pollMs)
  const queue = (await tb.call('coreTaskQueue', { from: queueFrom })).filter((item) => item.taskId === taskId)
  assert.equal(queue.length, 1, 'one task-lane publication for the reopened task: ' + json(queue))
  const [pub] = queue
  assert.equal(pub.events.length, 1, 'one instruction fact: ' + json(pub.events))
  const [event] = pub.events
  assert.equal(event.source, SUBJECT.name, 'instruction produced by the board: ' + json(event))
  assert.equal(event.wake, true, 'instruction is a waking fact: ' + json(event))
  assert.equal(event.payloadRef?.instruction, true, 'fact is an instruction: ' + json(event))
  assert.equal(String(event.summary).split(trimmed).length - 1, 1, 'fact summary carries the message once: ' + event.summary)
  const lane = (await tb.call('coreTaskLane', { taskId })).find((record) => record.key === event.key)
  assert.ok(lane, 'lane record exists for the instruction key')
  assert.equal(lane.wake, true, 'lane record wakes: ' + json(lane))
  assert.deepEqual(lane.target, { kind: FAKE_CORE.wake.taskLane, sessionId: own }, 'instruction addressed to the same original Task Session: ' + json(lane.target))
  assert.deepEqual(lane.delivery, { taskId, generation }, 'instruction stamped with the reopened generation: ' + json(lane.delivery))
  assert.deepEqual([lane.current, lane.obsolete], [true, false], 'new instruction is current and not obsolete: ' + json({ current: lane.current, obsolete: lane.obsolete }))
  assert.equal(String(lane.text).split(trimmed).length - 1, 1, 'lane text carries the message once')
  const mainWakes = (await tb.call('coreNotices', { from: noticeMark })).filter((n) => n.wake === true && json(n).includes(taskId))
  assert.deepEqual(mainWakes.map((n) => n.dedupeKey), [], 'instruction never wakes main: ' + json(mainWakes))
  return { r, receipt, event, lane }
}

/** A refused closed task stays closed, unwritten, unreceipted, with no new core call, queue or main wake. */
async function assertUnchangedClosed(tb, { taskId, own, status, version, docBefore, revisionBefore, coreBefore, queueBefore, submissionId, label, coreDelta = 0 }) {
  const after = await tb.task(taskId)
  assert.deepEqual([after.status, after.version], [status, version], label + ': card stays closed at its version: ' + json({ status: after.status, version: after.version }))
  const docAfter = await tb.storedBoard()
  assert.deepEqual(stableDoc(docAfter), stableDoc(docBefore), label + ': refused request writes nothing to the board doc')
  assert.equal((await tb.read()).revision, revisionBefore, label + ': board revision unchanged')
  assert.ok(!hasReceipt(docAfter, submissionId), label + ': no receipt written for ' + submissionId)
  const stored = storedTask(docAfter, taskId)
  if (stored) {
    assert.equal(stored.taskSessionId, own, label + ': taskSessionId unchanged')
    assert.equal(stored.generation ?? U13A.generation.first, U13A.generation.first, label + ': generation unchanged')
  }
  assert.equal((await tb.call('l07ReopenCount')) - coreBefore, coreDelta, label + ': core reopen call count delta')
  assert.equal(await tb.call('coreTaskQueueCount'), queueBefore, label + ': no instruction queued')
}

// ============================================================ U13A-RM-1: accepted (done) closed task
u13aRow('U13A-RM-1', 'accepted task reopen-message', 'an accepted task with its committed taskSessionId reopens through core taskSessions.reopen({taskId, sessionId, generation:1}) and delivers the trimmed message as the sole task-addressed instruction at generation 2; replaying the same submissionId with the trimmed-equivalent payload returns the same success and writes/calls/delivers nothing more', async (tb) => {
  const t = await acceptedTask(tb, 'accepted')
  const before = t.done
  assert.equal(storedTask(await tb.storedBoard(), t.id).taskSessionId, t.own, 'precondition: committed task Session stored')
  assert.equal(storedTask(await tb.storedBoard(), t.id).generation ?? U13A.generation.first, U13A.generation.first, 'precondition: generation 1')
  const [coreFrom, queueFrom, noticeMark] = [await tb.call('l07ReopenCount'), await tb.call('coreTaskQueueCount'), await tb.noticeMark()]
  const message = marker('accepted instruction')
  const padded = '  ' + message + '  '
  const submissionId = submission('accepted')
  const expectedVersion = before.version
  const { r, event } = await assertReopenSuccess(tb, {
    taskId: t.id, own: t.own, expectedVersion, message: padded, submissionId,
    generation: U13A.generation.reopened, coreFrom, queueFrom, noticeMark,
  })
  // History and owner answers are preserved.
  const card = await tb.task(t.id)
  assert.equal(json(card).includes(L07.review.old.whatToReview), true, 'old approval notes stay readable as history')
  const storedBeforeReplay = clone(await tb.storedBoard())
  const revisionBeforeReplay = (await tb.read()).revision
  const [coreBeforeReplay, queueBeforeReplay, noticeBeforeReplay] = [await tb.call('l07ReopenCount'), await tb.call('coreTaskQueueCount'), await tb.noticeMark()]
  // Identical payload after trimming: message is re-sent without the surrounding whitespace.
  const replay = await postReopenMessage(tb, { taskId: t.id, sessionId: t.own, expectedVersion, message, submissionId })
  assert.equal(replay.status, U13A.status.ok, 'replay returns 200 success: ' + replay.text)
  assert.deepEqual([replay.json?.ok, replay.json?.submissionId, replay.json?.noticeId, replay.json?.revision, replay.json?.task?.id, replay.json?.task?.status], [true, submissionId, r.json.noticeId, r.json.revision, t.id, STATUS.inProgress], 'replay returns the same success: ' + replay.text)
  assert.equal((await tb.read()).revision, revisionBeforeReplay, 'replay writes no board revision')
  assert.deepEqual(stableDoc(await tb.storedBoard()), stableDoc(storedBeforeReplay), 'replay writes nothing to the board doc')
  assert.equal(await tb.call('l07ReopenCount'), coreBeforeReplay, 'replay calls core reopen no second time')
  assert.equal(await tb.call('coreTaskQueueCount'), queueBeforeReplay, 'replay queues no second instruction')
  const replayNotices = (await tb.call('coreNotices', { from: noticeBeforeReplay })).filter((n) => n.wake === true && json(n).includes(t.id))
  assert.deepEqual(replayNotices.map((n) => n.dedupeKey), [], 'replay wakes no one about the task')
  // The one delivered fact is still the original message, once.
  assert.equal(String(event.summary).split(message).length - 1, 1, 'the sole instruction is the message once')
})

// ============================================================ U13A-RM-2: dropped task
u13aRow('U13A-RM-2', 'dropped task reopen-message', 'a dropped task at expectedVersion with its own committed taskSessionId also reopens through core taskSessions.reopen and delivers the message once to that Session at generation 2; no second instruction or main wake is produced', async (tb) => {
  const t = await droppedTask(tb, 'dropped')
  const closed = t.dropped
  assert.equal(closed.status, STATUS.dropped, 'precondition: dropped')
  const [coreFrom, queueFrom, noticeMark] = [await tb.call('l07ReopenCount'), await tb.call('coreTaskQueueCount'), await tb.noticeMark()]
  const submissionId = submission('dropped')
  const message = marker('dropped instruction')
  await assertReopenSuccess(tb, {
    taskId: t.id, own: t.own, expectedVersion: closed.version, message, submissionId,
    generation: U13A.generation.reopened, coreFrom, queueFrom, noticeMark,
  })
})

// ============================================================ U13A-RM-3: second generation, old work not resumed
u13aRow('U13A-RM-3', 'second generation reopen-message', 'after a first reopened generation is dropped again, the next reopen-message advances the same original Session to generation 3, publishes only the new instruction as current, and marks the old generation instruction obsolete (old pending work does not resume)', async (tb) => {
  const t = await droppedTask(tb, 'second generation')
  const firstMessage = marker('first instruction')
  const firstSub = submission('gen2')
  const [core0, queue0, notice0] = [await tb.call('l07ReopenCount'), await tb.call('coreTaskQueueCount'), await tb.noticeMark()]
  const first = await assertReopenSuccess(tb, {
    taskId: t.id, own: t.own, expectedVersion: t.dropped.version, message: firstMessage, submissionId: firstSub,
    generation: U13A.generation.reopened, coreFrom: core0, queueFrom: queue0, noticeMark: notice0,
  })
  const open = await tb.task(t.id)
  const droppedAgain = await dropTask(tb, t.id)
  assert.equal(droppedAgain.status, STATUS.dropped, 'precondition: dropped again in generation 2')
  assert.ok(droppedAgain.version > open.version, 'precondition: drop advanced the version')
  const [core1, queue1, notice1] = [await tb.call('l07ReopenCount'), await tb.call('coreTaskQueueCount'), await tb.noticeMark()]
  const secondMessage = marker('second instruction')
  const secondSub = submission('gen3')
  const second = await assertReopenSuccess(tb, {
    taskId: t.id, own: t.own, expectedVersion: droppedAgain.version, message: secondMessage, submissionId: secondSub,
    generation: U13A.generation.again, coreFrom: core1, queueFrom: queue1, noticeMark: notice1,
  })
  assert.notEqual(second.r.json.noticeId, first.r.json.noticeId, 'noticeId follows the closed expectedVersion')
  const lane = await tb.call('coreTaskLane', { taskId: t.id })
  const oldRecord = lane.find((record) => record.key === first.event.key)
  assert.ok(oldRecord, 'old instruction record still exists as history')
  assert.deepEqual([oldRecord.current, oldRecord.obsolete], [false, true], 'old-generation instruction is obsolete/not current after the new reopen: ' + json({ current: oldRecord.current, obsolete: oldRecord.obsolete }))
  const newRecord = lane.find((record) => record.key === second.event.key)
  assert.deepEqual([newRecord.current, newRecord.obsolete, newRecord.delivery.generation], [true, false, U13A.generation.again], 'new instruction is the current generation 3 record')
  const publications = (await tb.call('coreTaskQueue', { from: queue0 })).filter((item) => item.taskId === t.id)
  assert.equal(publications.length, 2, 'exactly two reopen instructions were published over both generations: ' + json(publications.map((p) => p.events?.[0]?.summary)))
  assert.ok(publications.every((item) => (item.events ?? []).length === 1), 'each publication carries one instruction fact')
})

// ============================================================ U13A-RM-4: submission id conflict and replay rules
u13aRow('U13A-RM-4', 'submission reuse different payload', 'reusing a succeeded submissionId with a different message, expectedVersion, taskId or sessionId is refused 409 stale with no effect on either task, no core reopen, no write and no delivery', async (tb) => {
  const a = await droppedTask(tb, 'reuse A')
  const b = await droppedTask(tb, 'reuse B')
  const message = marker('reuse message')
  const submissionId = submission('reuse')
  const [core0, queue0, notice0] = [await tb.call('l07ReopenCount'), await tb.call('coreTaskQueueCount'), await tb.noticeMark()]
  await assertReopenSuccess(tb, {
    taskId: a.id, own: a.own, expectedVersion: a.dropped.version, message, submissionId,
    generation: U13A.generation.reopened, coreFrom: core0, queueFrom: queue0, noticeMark: notice0,
  })
  const docBefore = clone(await tb.storedBoard())
  const revisionBefore = (await tb.read()).revision
  const [coreBefore, queueBefore] = [await tb.call('l07ReopenCount'), await tb.call('coreTaskQueueCount')]
  const variants = [
    ['different message', { taskId: a.id, sessionId: a.own, expectedVersion: a.dropped.version, message: message + ' changed', submissionId }],
    ['different expectedVersion', { taskId: a.id, sessionId: a.own, expectedVersion: a.dropped.version + 1, message, submissionId }],
    ['different taskId', { taskId: b.id, sessionId: b.own, expectedVersion: b.dropped.version, message, submissionId }],
    ['different sessionId', { taskId: a.id, sessionId: b.own, expectedVersion: a.dropped.version, message, submissionId }],
  ]
  for (const [label, body] of variants) {
    const r = await postReopenMessage(tb, body)
    assert.equal(r.status, U13A.status.conflict, label + ': 409 conflict: ' + r.text)
    assert.equal(r.json?.ok, false, label + ': refused: ' + r.text)
    assert.equal(r.json?.code, U13A.code.stale, label + ': stale code: ' + r.text)
    if (r.json?.field !== undefined) assert.equal(typeof r.json.field, 'string', label + ': field names where the conflict is')
    assert.deepEqual(stableDoc(await tb.storedBoard()), stableDoc(docBefore), label + ': board doc unchanged')
    assert.equal((await tb.read()).revision, revisionBefore, label + ': revision unchanged')
    assert.equal(await tb.call('l07ReopenCount'), coreBefore, label + ': no new core reopen call')
    assert.equal(await tb.call('coreTaskQueueCount'), queueBefore, label + ': no new instruction')
    assert.equal((await tb.task(b.id)).status, STATUS.dropped, label + ': the other task stays closed')
  }
})

// ============================================================ U13A-RM-5: failure, retry and recovery
const FAILURE_CASES = Object.freeze([
  ['capability absent', { member: L07.memberKind.absent, answer: { kind: L07.answer.ok } }, 0],
  ['reopen method absent', { member: L07.memberKind.noMethod, answer: { kind: L07.answer.ok } }, 0],
  ['reopen not a function', { member: L07.memberKind.notFunction, answer: { kind: L07.answer.ok } }, 0],
  ['core refuses log-missing', { member: L07.memberKind.present, answer: { kind: L07.answer.refuse, code: L07.coreCode.logMissing } }, 1],
  ['core refuses failed', { member: L07.memberKind.present, answer: { kind: L07.answer.refuse, code: L07.coreCode.failed } }, 1],
  ['core refuses unavailable', { member: L07.memberKind.present, answer: { kind: L07.answer.refuse, code: L07.coreCode.unavailable } }, 1],
  ['core refuses closing', { member: L07.memberKind.present, answer: { kind: L07.answer.refuse, code: L07.coreCode.closing } }, 1],
  ['core refuses mismatch', { member: L07.memberKind.present, answer: { kind: L07.answer.refuse, code: L07.coreCode.mismatch } }, 1],
  ['core rejects', { member: L07.memberKind.present, answer: { kind: L07.answer.reject, code: L07.coreCode.failed } }, 1],
  ['core throws', { member: L07.memberKind.present, answer: { kind: L07.answer.throw, code: L07.coreCode.failed } }, 1],
])

u13aRow('U13A-RM-5', 'failure leaves closed; retry recovers', 'every failed core reopen (missing capability, refusal codes, reject, throw) answers 503 TASK_REOPEN_FAILED with sessionId and reason, writes no receipt, keeps the task closed at generation 1 with no instruction, no main wake and no replacement session; retrying the same submissionId fails again while broken and succeeds once the core recovers', async (tb) => {
  const t = await droppedTask(tb, 'failure')
  const closed = t.dropped
  const submissionId = submission('failure')
  const message = marker('failure instruction')
  const noticeMark = await tb.noticeMark()
  const failures = []
  for (const [label, setting, coreDelta] of FAILURE_CASES) {
    const local = []
    await tb.call('l07SetReopen', setting)
    const docBefore = clone(await tb.storedBoard())
    const revisionBefore = (await tb.read()).revision
    const [coreBefore, queueBefore, createBefore] = [await tb.call('l07ReopenCount'), await tb.call('coreTaskQueueCount'), await tb.call('s04CallCount')]
    const r = await postReopenMessage(tb, { taskId: t.id, sessionId: t.own, expectedVersion: closed.version, message, submissionId })
    if (r.status !== U13A.status.unavailable) local.push('status ' + r.status + ' != 503')
    if (r.json?.ok !== false) local.push('ok is not false')
    if (r.json?.code !== U13A.code.reopenFailed) local.push('code ' + json(r.json?.code) + ' != TASK_REOPEN_FAILED')
    const reasonOk = typeof r.json?.reason === 'string' && r.json.reason.trim() !== ''
    if (!reasonOk) local.push('missing/empty reason')
    if (r.json?.sessionId !== t.own) local.push('missing/wrong sessionId (got ' + json(r.json?.sessionId) + ')')
    try {
      await assertUnchangedClosed(tb, { taskId: t.id, own: t.own, status: STATUS.dropped, version: closed.version, docBefore, revisionBefore, coreBefore, queueBefore, submissionId, label, coreDelta })
      if ((await tb.call('s04CallCount')) !== createBefore) local.push('s04 created a task Session')
    } catch (error) { local.push(String(error.message).split('\n')[0]) }
    if (local.length) failures.push(label + ': ' + json({ body: r.json }) + ' -> ' + local.join('; '))
  }
  assert.deepEqual(failures, [], 'every failure case answers TASK_REOPEN_FAILED with sessionId, reason and no side effects; violations: ' + failures.join(' | '))
  await tb.quiet()
  const wakes = (await tb.call('coreNotices', { from: noticeMark })).filter((n) => n.wake === true && json(n).includes(t.id))
  assert.deepEqual(wakes.map((n) => n.dedupeKey), [], 'failures never fall back to a main wake: ' + json(wakes))
  // Still broken: retrying the same submissionId fails again without bypassing closure.
  await tb.call('l07SetReopen', { member: L07.memberKind.present, answer: { kind: L07.answer.refuse, code: L07.coreCode.logMissing } })
  const brokenCore = await tb.call('l07ReopenCount')
  const retryBroken = await postReopenMessage(tb, { taskId: t.id, sessionId: t.own, expectedVersion: closed.version, message, submissionId })
  assert.equal(retryBroken.status, U13A.status.unavailable, 'retry while broken: 503: ' + retryBroken.text)
  assert.deepEqual([retryBroken.json?.ok, retryBroken.json?.code, retryBroken.json?.sessionId, typeof retryBroken.json?.reason], [false, U13A.code.reopenFailed, t.own, 'string'], 'retry refusal shape: ' + retryBroken.text)
  assert.equal((await tb.call('l07ReopenCount')) - brokenCore, 1, 'retry while broken attempts core reopen again')
  assert.equal((await tb.task(t.id)).status, STATUS.dropped, 'retry while broken keeps the card closed')
  assert.ok(!hasReceipt(await tb.storedBoard(), submissionId), 'failed retry writes no receipt')
  // Recovery: the same submissionId now succeeds, writes the receipt and delivers once.
  await tb.call('l07SetReopen', { member: L07.memberKind.present, answer: { kind: L07.answer.ok } })
  const [coreRecover, queueRecover, noticeRecover] = [await tb.call('l07ReopenCount'), await tb.call('coreTaskQueueCount'), await tb.noticeMark()]
  await assertReopenSuccess(tb, {
    taskId: t.id, own: t.own, expectedVersion: closed.version, message, submissionId,
    generation: U13A.generation.reopened, coreFrom: coreRecover, queueFrom: queueRecover, noticeMark: noticeRecover,
  })
})

// ============================================================ U13A-RM-6: open tasks and binding refusals
u13aRow('U13A-RM-6', 'open task refused', 'an open bound task (in_progress or awaiting_review) is refused with a 409 transition/stale conflict before any core reopen; it stays open at its version with no receipt, instruction or wake', async (tb) => {
  const open = await ownTask(tb, 'open in_progress')
  const review = await ownTask(tb, 'open awaiting review')
  await tb.ok(TOOL.update, { id: review.id, status: STATUS.awaitingReview, review: AUTHORED.review })
  for (const [label, task] of [['in_progress', open], ['awaiting_review', review]]) {
    const before = await tb.task(task.id)
    assert.ok([STATUS.inProgress, STATUS.awaitingReview].includes(before.status), label + ': precondition open')
    const docBefore = clone(await tb.storedBoard())
    const revisionBefore = (await tb.read()).revision
    const [coreBefore, queueBefore] = [await tb.call('l07ReopenCount'), await tb.call('coreTaskQueueCount')]
    const submissionId = submission('open-' + label)
    const r = await postReopenMessage(tb, { taskId: task.id, sessionId: task.own, expectedVersion: before.version, message: marker('open'), submissionId })
    assert.equal(r.status, U13A.status.conflict, label + ': 409 conflict: ' + r.text)
    assert.equal(r.json?.ok, false, label + ': refused: ' + r.text)
    assert.ok([U13A.code.stale, U13A.code.notAllowed].includes(r.json?.code), label + ': existing stale/transition code: ' + r.text)
    assert.deepEqual(stableDoc(await tb.storedBoard()), stableDoc(docBefore), label + ': board doc unchanged')
    assert.equal((await tb.read()).revision, revisionBefore, label + ': revision unchanged')
    assert.equal(await tb.call('l07ReopenCount'), coreBefore, label + ': no core reopen call')
    assert.equal(await tb.call('coreTaskQueueCount'), queueBefore, label + ': no instruction queued')
    assert.ok(!hasReceipt(await tb.storedBoard(), submissionId), label + ': no receipt')
    assert.equal((await tb.task(task.id)).status, before.status, label + ': task remains open at the same status')
  }
})

u13aRow('U13A-RM-7', 'binding mismatch and unbound task', 'a closed task given a sessionId other than its committed taskSessionId is refused 409 (stale field sessionId or equivalent) with no side effect; a closed task with no committed taskSessionId is 409 TASK_SESSION_UNAVAILABLE with no side effect and no default or replacement Session', async (tb) => {
  const a = await droppedTask(tb, 'mismatch A')
  const b = await droppedTask(tb, 'mismatch B')
  const docBefore = clone(await tb.storedBoard())
  const revisionBefore = (await tb.read()).revision
  const [coreBefore, queueBefore] = [await tb.call('l07ReopenCount'), await tb.call('coreTaskQueueCount')]
  for (const [label, sessionId] of [['another task session', b.own], ['main session', 'session-fbtest-u13a-main'], ['foreign session', 'session-fbtest-u13a-foreign']]) {
    const submissionId = submission('mismatch-' + label.replace(/\s+/g, '-'))
    const r = await postReopenMessage(tb, { taskId: a.id, sessionId, expectedVersion: a.dropped.version, message: marker('mismatch'), submissionId })
    assert.equal(r.status, U13A.status.conflict, label + ': 409: ' + r.text)
    assert.equal(r.json?.ok, false, label + ': refused: ' + r.text)
    assert.equal(typeof r.json?.code, 'string', label + ': typed refusal: ' + r.text)
    assert.ok(r.json.code.length > 0, label + ': non-empty code: ' + r.text)
    if (r.json?.field !== undefined) assert.equal(r.json.field, U13A.field.sessionId, label + ': field names sessionId: ' + r.text)
    assert.deepEqual(stableDoc(await tb.storedBoard()), stableDoc(docBefore), label + ': board doc unchanged')
    assert.equal((await tb.read()).revision, revisionBefore, label + ': revision unchanged')
    assert.equal(await tb.call('l07ReopenCount'), coreBefore, label + ': no core reopen call')
    assert.equal(await tb.call('coreTaskQueueCount'), queueBefore, label + ': no instruction queued')
    assert.ok(!hasReceipt(await tb.storedBoard(), submissionId), label + ': no receipt')
    assert.equal((await tb.task(a.id)).status, STATUS.dropped, label + ': card stays dropped')
  }
  // Closed task with no committed taskSessionId.
  const title = FIXTURE.title('u13a unbound')
  await tb.call('s04Script', { entries: [[title, { kind: 'reject', code: 'fbtest-u13a-unbound' }]] })
  try {
    const id = await tb.addBlocked(title)
    assert.equal(await tb.call('s04Bound', { taskId: id }), null, 'precondition: card has no task Session')
    const beforeClose = await tb.task(id)
    const closedR = await drop(tb, { taskId: id, expectedVersion: beforeClose.version })
    assert.equal(closedR.status, U13A.status.ok, 'precondition: unbound card dropped: ' + closedR.text)
    const closed = await tb.task(id)
    const docBeforeUnbound = clone(await tb.storedBoard())
    const revisionBeforeUnbound = (await tb.read()).revision
    const coreBeforeUnbound = await tb.call('l07ReopenCount')
    const queueBeforeUnbound = await tb.call('coreTaskQueueCount')
    const createBefore = await tb.call('s04CallCount')
    const submissionId = submission('unbound')
    const r = await postReopenMessage(tb, { taskId: id, sessionId: 'session-fbtest-u13a-given', expectedVersion: closed.version, message: marker('unbound'), submissionId })
    assert.equal(r.status, U13A.status.conflict, 'unbound closed task: 409: ' + r.text)
    assert.equal(r.json?.ok, false, 'unbound closed task refused: ' + r.text)
    assert.equal(r.json?.code, U13A.code.sessionUnavailable, 'unbound closed task TASK_SESSION_UNAVAILABLE: ' + r.text)
    assert.deepEqual(stableDoc(await tb.storedBoard()), stableDoc(docBeforeUnbound), 'unbound refusal writes nothing')
    assert.equal((await tb.read()).revision, revisionBeforeUnbound, 'unbound refusal keeps revision')
    assert.equal(await tb.call('l07ReopenCount'), coreBeforeUnbound, 'unbound task never calls core reopen')
    assert.equal(await tb.call('coreTaskQueueCount'), queueBeforeUnbound, 'unbound task queues no instruction')
    assert.equal(await tb.call('s04CallCount'), createBefore, 'unbound refusal creates no replacement Session')
    assert.ok(!hasReceipt(await tb.storedBoard(), submissionId), 'unbound refusal writes no receipt')
    assert.equal((await tb.task(id)).status, STATUS.dropped, 'unbound card stays dropped')
  } finally { await tb.call('s04Script', { entries: [] }) }
})

// ============================================================ U13A-RM-8: input validation and boundaries
u13aRow('U13A-RM-8', 'validation and boundaries', 'malformed taskId/expectedVersion/sessionId, invalid message (blank, multiline, 501 code points, non-string) and invalid submissionId (blank, 129 code points, non-string) are 400 invalid-input naming instruction/submissionId where required, an unknown task is 404 not-found; none calls core reopen or writes anything; a 1-code-point message and 500-code-point emoji message and a 128-code-point emoji submissionId are accepted', async (tb) => {
  const t = await droppedTask(tb, 'validation')
  const closed = t.dropped
  const base = { taskId: t.id, sessionId: t.own, expectedVersion: closed.version, message: marker('valid'), submissionId: submission('valid') }
  const docBefore = clone(await tb.storedBoard())
  const revisionBefore = (await tb.read()).revision
  const [coreBefore, queueBefore] = [await tb.call('l07ReopenCount'), await tb.call('coreTaskQueueCount')]
  const expectRefusal = async (label, body, { field, status = U13A.status.badRequest, statuses, code = U13A.code.invalidInput, codes, checkField = false } = {}) => {
    const r = await postReopenMessage(tb, body)
    if (statuses) assert.ok(statuses.includes(r.status), label + ': status ' + r.status + ' ' + r.text)
    else assert.equal(r.status, status, label + ': status ' + r.status + ' ' + r.text)
    assert.equal(r.json?.ok, false, label + ': refused: ' + r.text)
    if (codes) assert.ok(codes.includes(r.json?.code), label + ': code: ' + r.text)
    else if (code !== undefined) assert.equal(r.json?.code, code, label + ': code: ' + r.text)
    if (checkField) assert.equal(r.json?.field, field, label + ': field: ' + r.text)
    else if (field !== undefined && r.json?.field !== undefined) assert.equal(r.json.field, field, label + ': field when named: ' + r.text)
    assert.deepEqual(stableDoc(await tb.storedBoard()), stableDoc(docBefore), label + ': board doc unchanged')
    assert.equal((await tb.read()).revision, revisionBefore, label + ': revision unchanged')
    assert.equal(await tb.call('l07ReopenCount'), coreBefore, label + ': no core reopen call')
    assert.equal(await tb.call('coreTaskQueueCount'), queueBefore, label + ': no instruction queued')
  }
  for (const [label, body] of [['body null', null], ['body array', []], ['body string', 'fbtest']]) {
    await expectRefusal(label, body)
  }
  for (const [label, body] of [
    ['taskId missing', { ...base, taskId: undefined }], ['taskId number', { ...base, taskId: 42 }],
  ]) await expectRefusal(label, body, { field: U13A.field.taskId })
  // A blank taskId identifies no card: either invalid-input or not-found is a refusal naming taskId.
  for (const [label, body] of [
    ['taskId empty', { ...base, taskId: '' }], ['taskId whitespace', { ...base, taskId: '  \t ' }],
  ]) await expectRefusal(label, body, { field: U13A.field.taskId, statuses: [U13A.status.badRequest, U13A.status.notFound], codes: [U13A.code.invalidInput, U13A.code.notFound] })
  for (const [label, body] of [
    ['expectedVersion missing', { ...base, expectedVersion: undefined }], ['expectedVersion null', { ...base, expectedVersion: null }],
    ['expectedVersion float', { ...base, expectedVersion: 1.5 }], ['expectedVersion string', { ...base, expectedVersion: String(closed.version) }],
    ['expectedVersion MAX_SAFE_INTEGER + 1', { ...base, expectedVersion: Number.MAX_SAFE_INTEGER + 1 }],
  ]) await expectRefusal(label, body, { field: U13A.field.expectedVersion })
  for (const [label, body] of [
    ['sessionId missing', { ...base, sessionId: undefined }], ['sessionId empty', { ...base, sessionId: '' }],
    ['sessionId whitespace', { ...base, sessionId: ' \t ' }], ['sessionId number', { ...base, sessionId: 42 }],
  ]) await expectRefusal(label, body, { field: U13A.field.sessionId })
  for (const [label, body] of [
    ['message missing', { ...base, message: undefined }], ['message null', { ...base, message: null }],
    ['message number', { ...base, message: 42 }], ['message empty', { ...base, message: '' }],
    ['message blank', { ...base, message: '   ' }], ['message line break', { ...base, message: 'fbtest a\nb' }],
    ['message carriage return', { ...base, message: 'fbtest a\rb' }],
    ['message 501 code points', { ...base, message: 'x'.repeat(U13A.instructionMax + 1) }],
    ['message 501 emoji code points', { ...base, message: U13A.emoji.repeat(U13A.instructionMax + 1) }],
  ]) await expectRefusal(label, body, { field: U13A.field.instruction, checkField: true })
  for (const [label, body] of [
    ['submissionId missing', { ...base, submissionId: undefined }], ['submissionId null', { ...base, submissionId: null }],
    ['submissionId number', { ...base, submissionId: 42 }], ['submissionId empty', { ...base, submissionId: '' }],
    ['submissionId whitespace', { ...base, submissionId: '  \t ' }],
    ['submissionId 129 code points', { ...base, submissionId: 's'.repeat(U13A.submissionMax + 1) }],
    ['submissionId 129 emoji code points', { ...base, submissionId: U13A.emoji.repeat(U13A.submissionMax + 1) }],
  ]) await expectRefusal(label, body, { field: U13A.field.submissionId, checkField: true })
  // Unknown task: 404 not-found with no side effect.
  await expectRefusal('unknown task', { ...base, taskId: FIXTURE.oldId(991), submissionId: submission('unknown') }, { status: U13A.status.notFound, code: U13A.code.notFound })

  // Valid lower and upper boundaries (code points, emoji counted once).
  const lower = await droppedTask(tb, 'boundary lower')
  const [coreL, queueL, noticeL] = [await tb.call('l07ReopenCount'), await tb.call('coreTaskQueueCount'), await tb.noticeMark()]
  const one = await assertReopenSuccess(tb, {
    taskId: lower.id, own: lower.own, expectedVersion: lower.dropped.version, message: 'X', submissionId: 's',
    generation: U13A.generation.reopened, coreFrom: coreL, queueFrom: queueL, noticeMark: noticeL,
  })
  assert.equal(one.receipt.instruction, 'X', '1-code-point message accepted')
  assert.equal(one.receipt.submissionId, 's', '1-code-point submissionId accepted')
  const upper = await droppedTask(tb, 'boundary upper')
  const maxMessage = U13A.emoji.repeat(U13A.instructionMax)
  const maxSubmission = U13A.emoji.repeat(U13A.submissionMax)
  assert.equal([...maxMessage].length, U13A.instructionMax, 'precondition: 500 code points (emoji counted once)')
  assert.equal([...maxSubmission].length, U13A.submissionMax, 'precondition: 128 code points (emoji counted once)')
  const [coreU, queueU, noticeU] = [await tb.call('l07ReopenCount'), await tb.call('coreTaskQueueCount'), await tb.noticeMark()]
  const max = await assertReopenSuccess(tb, {
    taskId: upper.id, own: upper.own, expectedVersion: upper.dropped.version, message: maxMessage, submissionId: maxSubmission,
    generation: U13A.generation.reopened, coreFrom: coreU, queueFrom: queueU, noticeMark: noticeU,
  })
  assert.equal(max.receipt.instruction, maxMessage, '500-code-point message stored complete')
  assert.equal([...max.receipt.instruction].length, U13A.instructionMax, 'receipt instruction length 500')
  assert.equal(max.receipt.submissionId, maxSubmission, '128-code-point submissionId stored complete')
})

// ============================================================ U13A-RM-9: pre-U13a board doc and receipt cap
u13aRow('U13A-RM-9', 'old board doc and receipt cap', 'a stored board document without ownerReopens still loads and resolves its tasks, and a successful reopen-message writes the receipt array; after 65 successful submissions on one task only the 64 newest receipts remain, with the oldest evicted', async (tb) => {
  // Older board document with no ownerReopens field.
  const old = await droppedTask(tb, 'old board')
  const stripped = await tb.call('u13aStripOwnerReopens')
  assert.equal(stripped.had, true, 'precondition: board wrote an ownerReopens array before stripping')
  assert.equal(Object.hasOwn(await tb.storedBoard(), 'ownerReopens'), false, 'precondition: stored board doc has no ownerReopens field')
  const sessionLookup = await tb.w.request(U13A.taskSessionRoute + '?taskId=' + encodeURIComponent(old.id))
  assert.equal(sessionLookup.status, U13A.status.ok, 'old board doc still resolves the task-session lookup: ' + json(sessionLookup))
  assert.equal(sessionLookup.json?.ok, true, 'old board doc lookup ok')
  assert.equal((await tb.task(old.id)).status, STATUS.dropped, 'old board doc still loads its task')
  const [coreOld, queueOld, noticeOld] = [await tb.call('l07ReopenCount'), await tb.call('coreTaskQueueCount'), await tb.noticeMark()]
  const oldSub = submission('old-board')
  await assertReopenSuccess(tb, {
    taskId: old.id, own: old.own, expectedVersion: old.dropped.version, message: marker('old board message'), submissionId: oldSub,
    generation: U13A.generation.reopened, coreFrom: coreOld, queueFrom: queueOld, noticeMark: noticeOld,
  })
  const oldDoc = await tb.storedBoard()
  assert.equal(oldDoc.ownerReopens.length, 1, 'old board doc now carries its first receipt')
  assert.ok(hasReceipt(oldDoc, oldSub), 'new receipt written on the previously field-less doc')

  // Cap of 64 newest receipts: 65 more successes on one task through repeated Drop/Reopen cycles.
  const t = await droppedTask(tb, 'cap')
  const made = []
  let closed = t.dropped
  for (let i = 1; i <= 65; i += 1) {
    if (i > 1) closed = await dropTask(tb, t.id)
    const submissionId = submission('cap-' + i)
    const message = marker('cap message ' + i)
    const body = { taskId: t.id, sessionId: t.own, expectedVersion: closed.version, message, submissionId }
    const r = await postReopenMessage(tb, body)
    assert.equal(r.status, U13A.status.ok, 'cap cycle ' + i + ' succeeds: ' + r.text)
    assert.equal(r.json?.ok, true, 'cap cycle ' + i + ' ok')
    assert.equal(r.json?.noticeId, U13A.copy.notice(t.id, closed.version), 'cap cycle ' + i + ' noticeId')
    made.push({ submissionId, expectedVersion: closed.version, message, noticeId: r.json.noticeId })
  }
  const doc = await tb.storedBoard()
  assert.ok(Array.isArray(doc.ownerReopens), 'ownerReopens is an array')
  assert.equal(doc.ownerReopens.length, U13A.receiptCap, 'ownerReopens capped at 64: ' + doc.ownerReopens.length)
  const kept = new Set(doc.ownerReopens.map((item) => item.submissionId))
  assert.equal(kept.size, U13A.receiptCap, '64 distinct receipts kept')
  assert.ok(!kept.has(made[0].submissionId), 'oldest of the 65 is evicted')
  for (const item of made.slice(1)) assert.ok(kept.has(item.submissionId), 'newest receipt kept: ' + item.submissionId)
  const newest = made.at(-1)
  const receipt = receiptOf(doc, newest.submissionId)
  assert.deepEqual(pick(receipt, ['submissionId', 'taskId', 'sessionId', 'expectedVersion', 'instruction', 'noticeId']), {
    submissionId: newest.submissionId, taskId: t.id, sessionId: t.own, expectedVersion: newest.expectedVersion,
    instruction: newest.message, noticeId: newest.noticeId,
  }, 'newest receipt fields')
})
