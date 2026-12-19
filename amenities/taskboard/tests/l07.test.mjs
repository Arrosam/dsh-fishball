/**
 * L07 (重开已验收任务 / reopen an accepted task), the task board's half. Black box, written from the lead's L07
 * requirements and planned public contract only.
 *
 * Requirement facts restated:
 * - L07-1: the owner's reopen POST of an accepted/done task A that has its own committed taskSessionId and stored
 *   ownerWords calls core's board-only fishballInstance.taskSessions.reopen({taskId, sessionId}) once with A's original
 *   Session; only after it answers ok does the board commit: status in_progress, version + 1, generation + 1, the
 *   original taskSessionId and ownerWords/brief/note unchanged, old approval notes readable as history, and one owner
 *   instruction addressed to A's own task Session (core's boardQueue.enqueueForTask, never main) with the new delivery
 *   generation. A fresh submission (new review id) and fresh approval are required to close A again.
 * - L07-2: replaying the same reopen body does not deliver a second instruction; replaying the old approval decision is
 *   refused (task no longer awaiting review / review stale or replaced) and cannot complete the new round; a concurrent
 *   duplicate reopen commits one reopen and one instruction; a second reopen after a fresh approval advances the
 *   generation again on the same task Session.
 * - L07-3: when core's reopen answers ok:false with a typed non-empty code (log missing, failed, unavailable, closing,
 *   mismatch) or the capability is absent, the route refuses non-2xx with ok:false and commits nothing: the task stays
 *   done with the same version/generation/status, no session is created and no instruction is queued or delivered.
 * - Refusals of invalid owner input (missing/blank/multiline/overlong instruction, stale expectedVersion, open task,
 *   unknown task, missing taskSessionId) refuse explicitly before any core reopen call; every refusal changes nothing.
 *
 * Level: system, a booted DSH with this package and ./l07/fake-core-reopen.mjs (the C07 fake core plus a configurable
 * stand-in taskSessions.reopen at the core boundary; no board behaviour is faked). The cold-start and missing-session
 * rows use the board's real store and service (./s04a/world.mjs) over an in-memory domain that survives a cold start.
 */
import assert from 'node:assert/strict'
import path from 'node:path'
import { after, test } from 'node:test'
import { bootWorld, newHome, removeHome } from 'fishball-test-helpers/dsh-world'
import { until } from 'fishball-test-helpers/wait'
import { fakeCore, memoryDomain } from './s04a/world.mjs'
import { openStore } from '../src/store.js'
import { createService } from '../src/service.js'
import { row } from './system/cases.mjs'
import { CODE, FAKE_CORE, FIXTURE, OWNER, REVIEW_DECISION, ROUTE, STATUS, SUBJECT, TOOL, WAIT } from './system/constants.mjs'
import { activityHas, approve, bodyOf, refusedRoute, reopen, reopenBodyOf, unchanged } from './system/owner.mjs'
import { Taskboard, json } from './system/world.mjs'
import { WORK_BRIEF } from './work-brief.mjs'
import { L07 } from './l07/names.mjs'

const short = () => crypto.randomUUID().slice(0, 8)
const marker = (label) => 'fbtest-l07-' + label + '-' + short()
const text = (value) => ({ type: 'text', text: value })
const countIn = (haystack, needle) => String(haystack ?? '').split(needle).length - 1
const storedTask = (doc, id) => doc.tasks.find((task) => task.id === id)
const longOf = (n, unit = 'x') => unit.repeat(n)

let mainWorld
let mainHome
after(async () => { await mainWorld?.then((t) => t.w.stop()).catch(() => {}); removeHome(mainHome, 'tb-l07') })
const world = () => (mainWorld ??= (async () => {
  mainHome = newHome('tb-l07')
  const options = {
    packages: [SUBJECT.dir],
    env: { [FAKE_CORE.taskRolesEnv]: '1' },
    extension: path.join(import.meta.dirname, 'l07', 'ext.mjs'),
    overlay: [
      { insert: [{ id: FAKE_CORE.row, name: path.join(import.meta.dirname, 'l07', 'fake-core-reopen.mjs') }] },
      { id: SUBJECT.name, config: { taskSessions: true } },
    ],
  }
  const tb = new Taskboard(await bootWorld(mainHome, options))
  await tb.startManager()
  return tb
})())

/** A system row with the L07 stand-in state reset afterwards. */
function l07Row(id, part, title, fn) {
  row(world, id, part, title, async (tb) => {
    try { await fn(tb) } finally {
      await tb.call('l07ReopenReset'); await tb.call('c07Reset'); await tb.call('s04Script', { entries: [] })
      await tb.call('s04Release', {}); await tb.call('coreSessionOpsReset'); await tb.call('coreTaskRefuse', { value: false })
      await tb.call('coreBudget', { turns: 0 })
    }
  })
}

/** A card created by one owner turn, so the host stores the owner's words in ownerWords. */
async function ownerCreatesTask(tb, label, owner = L07.ownerWords) {
  const fields = { title: marker('task ' + label), goal: marker('goal ' + label), criteria: marker('criteria ' + label), background: marker('background ' + label), note: marker('note ' + label) }
  const callId = 'fbtest-l07-add-' + short()
  const args = { tasks: [{ ...fields, status: STATUS.inProgress }] }
  const out = await tb.call('scriptedTurn', { sessionId: tb.manager, scripts: [[{ tool: TOOL.add, id: callId, args }]], content: [text(owner)] })
  const result = out.results.find((r) => r.callId === callId)
  assert.ok(result, 'precondition: taskboard_add ran in the owner turn: ' + json(out))
  let parsed
  try { parsed = JSON.parse(result.text) } catch { assert.fail('taskboard_add result was not JSON: ' + result.text + ' calls=' + json(out.calls)) }
  assert.equal(parsed?.ok, true, 'precondition: taskboard_add succeeded: ' + json(parsed))
  const id = parsed.created[0].id
  await tb.quiet()
  return { id, fields, owner }
}

/**
 * An accepted (owner-approved) work task A with its own committed taskSessionId, ownerWords and old approval notes.
 * Answers the ids/body the L07 rows need.
 */
async function acceptedTask(tb, label) {
  const made = await ownerCreatesTask(tb, label)
  const own = await tb.call('s04Bound', { taskId: made.id })
  assert.equal(typeof own, 'string', 'precondition: the card has its own task Session: ' + json(own))
  await tb.ok(TOOL.update, { id: made.id, status: STATUS.awaitingReview, review: L07.review.old })
  const awaiting = await tb.task(made.id)
  assert.deepEqual([awaiting.status, typeof awaiting.review?.id], [STATUS.awaitingReview, 'string'], 'precondition: awaiting review: ' + json(awaiting))
  const approveBody = { taskId: made.id, expectedVersion: awaiting.version, reviewId: awaiting.review.id }
  const r = await approve(tb, approveBody)
  assert.equal(r.status, ROUTE.status.ok, 'precondition: owner approval: ' + r.text)
  assert.equal(r.json?.ok, true, 'precondition: approval ok: ' + r.text)
  await tb.quiet()
  const done = await tb.task(made.id)
  assert.equal(done.status, STATUS.done, 'precondition: accepted task done: ' + json(done))
  assert.deepEqual(done.ownerWords, [text(made.owner)], 'precondition: ownerWords stored: ' + json(done.ownerWords))
  assert.deepEqual(done.approvedReview, L07.review.old, 'precondition: old approval notes readable: ' + json(done.approvedReview))
  assert.equal(storedTask(await tb.storedBoard(), made.id).taskSessionId, own, 'precondition: committed taskSessionId stored')
  return { ...made, own, reviewId: awaiting.review.id, approveBody, before: done }
}

const queueSince = async (tb, from) => (await tb.call('coreTaskQueue', { from }))
/** The lane record of taskId whose key is event.key. */
async function laneRecordOf(tb, taskId, key) {
  return (await tb.call('coreTaskLane', { taskId })).find((record) => record.key === key)
}
/** One task-lane publication of taskId since from carrying instruction once; answers {calls, event, record}. */
async function assertOneInstruction(tb, from, taskId, sessionId, generation, instruction, label) {
  const calls = await queueSince(tb, from)
  assert.equal(calls.length, 1, label + ': one task-lane publication: ' + json(calls))
  assert.equal(calls[0].taskId, taskId, label + ': directed to task A: ' + json(calls[0]))
  assert.equal(calls[0].events.length, 1, label + ': one instruction fact: ' + json(calls[0].events))
  const [event] = calls[0].events
  assert.equal(event.source, SUBJECT.name, label + ': produced by the board: ' + json(event))
  assert.equal(event.wake, true, label + ': a waking instruction: ' + json(event))
  assert.equal(countIn(event.summary, instruction), 1, label + ': the fact summary carries the instruction once: ' + json(event))
  const record = await laneRecordOf(tb, taskId, event.key)
  assert.ok(record, label + ': the record exists on task A\'s lane: ' + json(event.key))
  assert.equal(record.wake, true, label + ': waking on A\'s lane: ' + json(record))
  assert.deepEqual(record.target, { kind: FAKE_CORE.wake.taskLane, sessionId }, label + ': addressed to A\'s own task Session: ' + json(record.target))
  assert.deepEqual(record.delivery, { taskId, generation }, label + ': stamped with the reopened delivery identity: ' + json(record.delivery))
  assert.equal(record.current, true, label + ': current on the reopened task: ' + json(record))
  assert.equal(record.obsolete, false, label + ': not obsolete: ' + json(record))
  assert.equal(countIn(record.text, instruction), 1, label + ': rendered instruction once: ' + json(record.text))
  return { calls, event, record }
}

// ================================================================= L07-TB-1: reopen accepted task after (board) restart, fresh acceptance
l07Row('L07-TB-1', 'accepted reopen', 'owner reopen POST of an accepted task with its own committed taskSessionId and ownerWords: core taskSessions.reopen({taskId, sessionId, generation: 1}) is called once with the original Session while the board still reports the task closed in generation 1; success commits in_progress, version + 1, generation 2, the same taskSessionId, ownerWords/brief/note and old approval activity + notes unchanged as history, and one owner instruction on A\'s own task lane (never main) stamped generation 2; replaying the reopen body or the old approval is refused without a second instruction; a fresh submission and fresh approval are required (old approval cannot complete the new round); a second reopen after that fresh approval advances to generation 3 on the same Session', async (tb) => {
  const t = await acceptedTask(tb, 'accepted reopen')
  const before = t.before
  const storedBefore = storedTask(await tb.storedBoard(), t.id)
  assert.equal(storedBefore.generation ?? L07.generation.first, L07.generation.first, 'precondition: first generation')
  const [queueFrom, noticeMark, coreFrom] = [await tb.call('coreTaskQueueCount'), await tb.noticeMark(), await tb.call('l07ReopenCount')]
  const instruction = L07.instruction.first
  const reopenBody = { taskId: t.id, expectedVersion: before.version, instruction }

  const r = await reopen(tb, reopenBody)
  assert.equal(r.status, ROUTE.status.ok, 'reopen route succeeds: ' + r.text)
  assert.deepEqual([r.json?.ok, typeof r.json?.revision, r.json?.task?.id, r.json?.task?.status], [true, 'number', t.id, STATUS.inProgress], 'reopen answer: ' + r.text)
  assert.equal(r.json.revision, (await tb.read()).revision, 'the answer revision is the board revision')

  const after = await tb.task(t.id)
  assert.deepEqual([after.status, after.version], [STATUS.inProgress, before.version + 1], 'reopened in_progress at version + 1: ' + json({ status: after.status, version: after.version, before: before.version }))
  for (const key of ['title', 'goal', 'criteria', 'background', 'note']) assert.equal(after[key], before[key], key + ' unchanged')
  assert.deepEqual(after.ownerWords, before.ownerWords, 'ownerWords deep-equal unchanged: ' + json(after.ownerWords))
  assert.deepEqual(after.activity.slice(-before.activity.length), before.activity, 'the old activity (including the approval line) is retained as history suffix (newest first)')
  assert.ok(activityHas(after, OWNER.reopenedLine(instruction), OWNER.ownerKind), 'owner reopen line: ' + json(after.activity))
  assert.equal(json(after).includes(L07.review.old.whatToReview), true, 'old approval note whatToReview retained as history: ' + json(after))
  assert.equal(json(after).includes(L07.review.old.howToVerify), true, 'old approval note howToVerify retained as history: ' + json(after))

  const storedAfter = storedTask(await tb.storedBoard(), t.id)
  assert.equal(storedAfter.taskSessionId, t.own, 'the committed taskSessionId is the same original id')
  assert.equal(storedAfter.generation, L07.generation.reopened, 'generation advanced by one: ' + json(storedAfter.generation))

  const standing = await tb.call('l00Standing', { taskId: t.id })
  assert.deepEqual([standing?.taskSessionId, standing?.generation, standing?.open, standing?.closing === true], [t.own, L07.generation.reopened, true, false], 'taskStanding after reopen: ' + json(standing))

  const calls = await tb.call('l07ReopenCalls', { from: coreFrom })
  assert.equal(calls.length, 1, 'exactly one core reopen call: ' + json(calls))
  assert.deepEqual(calls[0].request, { taskId: t.id, sessionId: t.own, generation: L07.generation.first }, 'core reopen request names the original committed Session and its closed generation')
  assert.equal(calls[0].argCount, 1, 'reopen called with one request object')
  assert.equal(calls[0].bound, t.own, 'the board still binds the original Session when core is called')
  assert.deepEqual([calls[0].standing?.taskSessionId, calls[0].standing?.generation, calls[0].standing?.open], [t.own, L07.generation.first, false], 'core is called while the board still reports the task closed in generation 1: ' + json(calls[0].standing))
  assert.deepEqual(calls[0].answer, { ok: true, taskId: t.id, sessionId: t.own, generation: L07.generation.reopened }, 'the stand-in answered success with generation + 1: ' + json(calls[0].answer))

  await assertOneInstruction(tb, queueFrom, t.id, t.own, L07.generation.reopened, instruction, 'L07-TB-1 reopen')
  const mainWakes = (await tb.call('coreNotices', { from: noticeMark })).filter((n) => n.wake === true && json(n).includes(t.id))
  assert.deepEqual(mainWakes.map((n) => n.dedupeKey), [], 'the instruction goes to A\'s own task lane, never waking main: ' + json(mainWakes))

  // --- replaying the same reopen body: refused, no second core call or instruction
  const beforeReplay = await tb.task(t.id)
  const replayQueue = await tb.call('coreTaskQueueCount')
  const replay = await reopen(tb, reopenBody)
  assert.equal(replay.status >= 200 && replay.status < 300, false, 'replaying the same reopen body must not succeed: ' + replay.status + ' ' + replay.text)
  assert.deepEqual([replay.json?.ok, typeof replay.json?.code, replay.json?.code.length > 0], [false, 'string', true], 'replay is an explicit refusal: ' + replay.text)
  assert.equal(await tb.call('l07ReopenCount'), coreFrom + 1, 'replay calls core reopen no second time')
  assert.equal(await tb.call('coreTaskQueueCount'), replayQueue, 'replay queues no second instruction')
  assert.deepEqual([(await tb.task(t.id)).status, (await tb.task(t.id)).version], [STATUS.inProgress, beforeReplay.version], 'replay changes nothing')

  // --- replaying the old approval decision: refused before the fresh round, and it cannot complete the new round
  const oldApproveExact = await approve(tb, t.approveBody)
  assert.equal(oldApproveExact.status >= 200 && oldApproveExact.status < 300, false, 'exact old approval body is refused: ' + oldApproveExact.status + ' ' + oldApproveExact.text)
  assert.equal(oldApproveExact.json?.ok, false, 'old approval refusal ok:false: ' + oldApproveExact.text)
  const currentForOld = await tb.task(t.id)
  const oldApproveNow = await approve(tb, { taskId: t.id, expectedVersion: currentForOld.version, reviewId: t.reviewId })
  refusedRoute(oldApproveNow, ROUTE.status.conflict, REVIEW_DECISION.statusChanged)
  assert.equal(oldApproveNow.json?.status, STATUS.inProgress, 'the refusal names the reopened status: ' + oldApproveNow.text)
  const stillOpen = await tb.task(t.id)
  assert.deepEqual([stillOpen.status, stillOpen.version], [STATUS.inProgress, currentForOld.version], 'the old approval cannot complete the reopened task')

  // --- a fresh submission (new review id) and fresh approval are required
  await tb.ok(TOOL.update, { id: t.id, status: STATUS.awaitingReview, review: L07.review.fresh })
  const submitted = await tb.task(t.id)
  assert.deepEqual([submitted.status, typeof submitted.review?.id], [STATUS.awaitingReview, 'string'], 'precondition: fresh submission awaiting review: ' + json(submitted))
  assert.notEqual(submitted.review.id, t.reviewId, 'the fresh submission has a new review id')
  const staleReview = await approve(tb, { taskId: t.id, expectedVersion: submitted.version, reviewId: t.reviewId })
  refusedRoute(staleReview, ROUTE.status.conflict, REVIEW_DECISION.replaced)
  assert.equal((await tb.task(t.id)).status, STATUS.awaitingReview, 'the old review id cannot complete the new round: ' + json(await tb.task(t.id)))
  const freshApprove = await approve(tb, { taskId: t.id, expectedVersion: submitted.version, reviewId: submitted.review.id })
  assert.equal(freshApprove.status, ROUTE.status.ok, 'fresh approval succeeds: ' + freshApprove.text)
  assert.equal(freshApprove.json?.ok, true, 'fresh approval ok')
  const completed = await tb.task(t.id)
  assert.equal(completed.status, STATUS.done, 'the fresh approval completes the task again')
  const standingDone = await tb.call('l00Standing', { taskId: t.id })
  assert.deepEqual([standingDone?.taskSessionId, standingDone?.generation, standingDone?.open], [t.own, L07.generation.reopened, false], 'fresh approval keeps the same Session and generation 2, closed')

  // Replaying the original reopen body after the fresh approval adds no instruction either.
  const replayAfterDone = await reopen(tb, reopenBody)
  assert.equal(replayAfterDone.status >= 200 && replayAfterDone.status < 300, false, 'old reopen body remains refused after the fresh approval: ' + replayAfterDone.status + ' ' + replayAfterDone.text)
  assert.equal(await tb.call('l07ReopenCount'), coreFrom + 1, 'no core reopen from the old body after fresh approval')

  // --- a second reopen after the fresh approval advances the generation again on the same Session
  const beforeSecond = await tb.task(t.id)
  const [queueFrom2, coreFrom2] = [await tb.call('coreTaskQueueCount'), await tb.call('l07ReopenCount')]
  const secondBody = { taskId: t.id, expectedVersion: beforeSecond.version, instruction: L07.instruction.second }
  const r2 = await reopen(tb, secondBody)
  assert.equal(r2.status, ROUTE.status.ok, 'second reopen succeeds: ' + r2.text)
  assert.deepEqual([r2.json?.ok, r2.json?.task?.status], [true, STATUS.inProgress], 'second reopen answer: ' + r2.text)
  const second = await tb.task(t.id)
  assert.deepEqual([second.status, second.version], [STATUS.inProgress, beforeSecond.version + 1], 'second reopen in_progress at version + 1')
  const storedSecond = storedTask(await tb.storedBoard(), t.id)
  assert.equal(storedSecond.taskSessionId, t.own, 'second reopen keeps the same original Session')
  assert.equal(storedSecond.generation, L07.generation.again, 'second reopen advances generation again (3): ' + json(storedSecond.generation))
  const standing2 = await tb.call('l00Standing', { taskId: t.id })
  assert.deepEqual([standing2?.taskSessionId, standing2?.generation, standing2?.open], [t.own, L07.generation.again, true], 'taskStanding after the second reopen: ' + json(standing2))
  const calls2 = await tb.call('l07ReopenCalls', { from: coreFrom + 1 })
  assert.equal(calls2.length, 1, 'one core reopen call for the second reopen: ' + json(calls2))
  assert.deepEqual(calls2[0].request, { taskId: t.id, sessionId: t.own, generation: L07.generation.reopened }, 'second reopen names the same original Session and its closed generation 2')
  assert.deepEqual(calls2[0].answer, { ok: true, taskId: t.id, sessionId: t.own, generation: L07.generation.again }, 'second reopen answered generation 3: ' + json(calls2[0].answer))
  await assertOneInstruction(tb, queueFrom2, t.id, t.own, L07.generation.again, L07.instruction.second, 'L07-TB-1 second reopen')
})

// ================================================================= L07-TB-2: invalid owner reopen input refuses before any core side effect
l07Row('L07-TB-2', 'refusals', 'invalid owner reopen input on an accepted own-Session task - instruction missing/null/empty/blank/overlong/multiline/non-string, stale expectedVersion (version - 1, version + 1, 0, -1), malformed expectedVersion (missing, null, MAX_SAFE_INTEGER + 1), an open task and an unknown task - is refused with its documented status/code/field before any core reopen call, with no instruction queued and the board and task unchanged', async (tb) => {
  const t = await acceptedTask(tb, 'refusal subject')
  const ownOpen = await ownerCreatesTask(tb, 'open own task')
  const ownSession = await tb.call('s04Bound', { taskId: ownOpen.id })
  assert.equal(typeof ownSession, 'string', 'precondition: open task has its own Session')
  const unknownId = FIXTURE.oldId(999)
  const badInstructions = Object.freeze([
    ['501 code points', { instruction: longOf(L07.instructionMax + 1) }],
    ['501 emoji (1002 UTF-16 units)', { instruction: longOf(L07.instructionMax + 1, L07.emoji) }],
    ['a line feed inside', { instruction: 'fbtest a\nb' }],
    ['a carriage return inside', { instruction: 'fbtest a\rb' }],
    ['a number', { instruction: 42 }],
    ['absent', {}], ['null', { instruction: null }], ['empty', { instruction: '' }], ['blank', { instruction: '   ' }],
  ])
  const assertNoSideEffect = async (label, r, status, code, field) => {
    if (status !== undefined) {
      assert.equal(r.status, status, label + ': HTTP status: ' + r.text)
      assert.deepEqual([r.json?.ok, r.json?.code], [false, code], label + ': refusal code: ' + r.text)
      if (field !== undefined && r.json?.field !== undefined) assert.equal(r.json.field, field, label + ': refusal field: ' + r.text)
    } else {
      assert.equal(r.status >= 200 && r.status < 300, false, label + ': refused: ' + r.status + ' ' + r.text)
      assert.deepEqual([r.json?.ok, typeof r.json?.code, r.json?.code.length > 0], [false, 'string', true], label + ': explicit refusal: ' + r.text)
    }
    assert.equal(await tb.call('l07ReopenCount'), coreFrom, label + ': no core reopen call')
    assert.equal(await tb.call('coreTaskQueueCount'), queueFrom, label + ': no instruction queued')
  }
  let [coreFrom, queueFrom] = [await tb.call('l07ReopenCount'), await tb.call('coreTaskQueueCount')]
  const beforeBoard = await tb.read()
  await (async () => {
    for (const [label, extra] of badInstructions) {
      const r = await reopen(tb, await bodyOf(tb, t.id, extra))
      await assertNoSideEffect('bad instruction ' + label, r, ROUTE.status.badRequest, CODE.invalidInput, OWNER.field.instruction)
      await unchanged(tb, beforeBoard, t.id)
    }
    for (const [label, at] of [['version - 1', t.before.version - 1], ['version + 1', t.before.version + 1], ['0', 0], ['-1', -1]]) {
      const r = await reopen(tb, await bodyOf(tb, t.id, { expectedVersion: at, instruction: L07.instruction.first }))
      await assertNoSideEffect('stale ' + label, r, ROUTE.status.conflict, CODE.stale)
      await unchanged(tb, beforeBoard, t.id)
    }
    // Missing/blank expectedVersion and malformed body fields: 400 invalid-input.
    for (const [label, body] of [
      ['expectedVersion missing', { taskId: t.id, instruction: L07.instruction.first }],
      ['expectedVersion null', { taskId: t.id, expectedVersion: null, instruction: L07.instruction.first }],
      ['expectedVersion MAX_SAFE_INTEGER + 1', { taskId: t.id, expectedVersion: Number.MAX_SAFE_INTEGER + 1, instruction: L07.instruction.first }],
      ['taskId missing', { expectedVersion: t.before.version, instruction: L07.instruction.first }],
      ['taskId number', { taskId: 42, expectedVersion: t.before.version, instruction: L07.instruction.first }],
      ['body null', null], ['body array', []],
    ]) {
      const r = await reopen(tb, body)
      assert.equal(r.status, ROUTE.status.badRequest, label + ': bad request: ' + r.text)
      assert.deepEqual([r.json?.ok, r.json?.code], [false, CODE.invalidInput], label + ': invalid-input: ' + r.text)
      assert.equal(await tb.call('l07ReopenCount'), coreFrom, label + ': no core reopen call')
      assert.equal(await tb.call('coreTaskQueueCount'), queueFrom, label + ': no instruction queued')
      await unchanged(tb, beforeBoard, t.id)
    }
    // Open task (in_progress own-Session task) and unknown task id.
    const openR = await reopen(tb, await reopenBodyOf(tb, ownOpen.id, { instruction: L07.instruction.first }))
    await assertNoSideEffect('open task', openR, ROUTE.status.conflict, CODE.notAllowed)
    const unknownR = await reopen(tb, { taskId: unknownId, expectedVersion: 1, instruction: L07.instruction.first })
    await assertNoSideEffect('unknown task', unknownR, ROUTE.status.notFound, CODE.notFound)
  })()
})

// ================================================================= L07-TB-3: present-core refusals commit nothing; older core falls back to legacy reopen
l07Row('L07-TB-3', 'core failures', 'when the present core taskSessions.reopen answers ok:false with each refusal code (log-missing, failed, unavailable, closing, mismatch), rejects or throws, the reopen route returns a non-2xx {ok:false, code} refusal and commits nothing: task stays done with the same version, generation 1, closed standing and taskSessionId, no instruction is queued and no main wake is issued; once core answers ok the same retry reopens and queues the instruction once. When the bound core instead lacks the reopen member (missing taskSessions, missing reopen, or non-function reopen), an accepted task keeps the staging legacy reopen fallback: no core reopen call, no task-lane instruction, status in_progress at version + 1 with the same taskSessionId and generation, owner line and one legacy main wake carrying the instruction', async (tb) => {
  const t = await acceptedTask(tb, 'core failure')
  const before = await tb.task(t.id)
  const standingBefore = await tb.call('l00Standing', { taskId: t.id })
  assert.deepEqual([standingBefore?.taskSessionId, standingBefore?.generation, standingBefore?.open], [t.own, L07.generation.first, false], 'precondition: closed in generation 1')
  const cases = Object.freeze([
    ...Object.values(L07.coreCode).map((code) => ['refuse ' + code, { member: L07.memberKind.present, answer: { kind: L07.answer.refuse, code } }]),
    ['core rejects', { member: L07.memberKind.present, answer: { kind: L07.answer.reject, code: L07.coreCode.failed } }],
    ['core throws', { member: L07.memberKind.present, answer: { kind: L07.answer.throw, code: L07.coreCode.failed } }],
  ])
  const body = { taskId: t.id, expectedVersion: before.version, instruction: L07.instruction.first }
  for (const [label, setup] of cases) {
    await tb.call('l07SetReopen', setup)
    const [coreFrom, queueFrom, noticeMark] = [await tb.call('l07ReopenCount'), await tb.call('coreTaskQueueCount'), await tb.noticeMark()]
    const r = await reopen(tb, body)
    assert.equal(r.status >= 200 && r.status < 300, false, label + ': route refuses non-2xx: ' + r.status + ' ' + r.text)
    assert.deepEqual([r.json?.ok, typeof r.json?.code, r.json?.code.length > 0], [false, 'string', true], label + ': refusal shape {ok:false, code}: ' + r.text)
    assert.equal(await tb.call('l07ReopenCount'), coreFrom + 1, label + ': core reopen called once')
    assert.equal(await tb.call('coreTaskQueueCount'), queueFrom, label + ': no instruction queued')
    const after = await tb.task(t.id)
    assert.deepEqual([after.status, after.version], [STATUS.done, before.version], label + ': task stays done at the same version: ' + json({ status: after.status, version: after.version }))
    assert.deepEqual(after.activity, before.activity, label + ': activity unchanged')
    const stored = storedTask(await tb.storedBoard(), t.id)
    assert.deepEqual([stored.taskSessionId, stored.generation ?? L07.generation.first], [t.own, L07.generation.first], label + ': taskSessionId and generation unchanged')
    const standing = await tb.call('l00Standing', { taskId: t.id })
    assert.deepEqual([standing?.taskSessionId, standing?.generation, standing?.open], [t.own, L07.generation.first, false], label + ': standing stays closed in generation 1')
    const wakes = (await tb.call('coreNotices', { from: noticeMark })).filter((n) => n.wake === true && json(n).includes(t.id))
    assert.deepEqual(wakes.map((n) => n.dedupeKey), [], label + ': no main wake on refusal')
  }
  // Older core without taskSessions.reopen: accepted bound task keeps the staging legacy main-wake reopen fallback.
  for (const [label, member] of [['capability absent', L07.memberKind.absent], ['reopen method absent', L07.memberKind.noMethod], ['reopen not a function', L07.memberKind.notFunction]]) {
    await tb.call('l07SetReopen', { member: L07.memberKind.present, answer: { kind: L07.answer.ok } })
    const legacy = await acceptedTask(tb, 'legacy ' + label)
    await tb.call('l07SetReopen', { member })
    const legacyBefore = await tb.task(legacy.id)
    const storedBefore = storedTask(await tb.storedBoard(), legacy.id)
    assert.equal(storedBefore.taskSessionId, legacy.own, label + ': precondition: committed taskSessionId')
    const [queueFrom, noticeMark, coreFrom] = [await tb.call('coreTaskQueueCount'), await tb.noticeMark(), await tb.call('l07ReopenCount')]
    const instruction = L07.instruction.first
    const r = await reopen(tb, { taskId: legacy.id, expectedVersion: legacyBefore.version, instruction })
    assert.equal(r.status, ROUTE.status.ok, label + ': legacy reopen succeeds: ' + r.text)
    assert.deepEqual([r.json?.ok, r.json?.task?.id, r.json?.task?.status], [true, legacy.id, STATUS.inProgress], label + ': legacy answer: ' + r.text)
    const after = await tb.task(legacy.id)
    assert.deepEqual([after.status, after.version], [STATUS.inProgress, legacyBefore.version + 1], label + ': in_progress at version + 1: ' + json({ status: after.status, version: after.version }))
    assert.ok(activityHas(after, OWNER.reopenedLine(instruction), OWNER.ownerKind), label + ': owner reopen line: ' + json(after.activity))
    const storedAfter = storedTask(await tb.storedBoard(), legacy.id)
    assert.deepEqual([storedAfter.taskSessionId, storedAfter.generation ?? L07.generation.first], [legacy.own, L07.generation.first], label + ': same taskSessionId and generation 1 (legacy path)')
    const standing = await tb.call('l00Standing', { taskId: legacy.id })
    assert.deepEqual([standing?.taskSessionId, standing?.generation, standing?.open], [legacy.own, L07.generation.first, true], label + ': standing open in generation 1: ' + json(standing))
    assert.equal(await tb.call('l07ReopenCount'), coreFrom, label + ': core reopen not called')
    const taskLaneInstructions = (await tb.call('coreTaskQueue', { from: queueFrom })).filter((c) => c.taskId === legacy.id && c.events.some((e) => String(e.summary).includes(JSON.stringify(instruction))))
    assert.equal(taskLaneInstructions.length, 0, label + ': no task-lane instruction: ' + json(taskLaneInstructions))
    await tb.quiet()
    const wakes = await tb.wakesOf(legacy.id, noticeMark)
    assert.equal(wakes.length, 1, label + ': one legacy main wake: ' + json(wakes.map((n) => n.text)))
    assert.ok(String(wakes[0].text).includes(JSON.stringify(instruction)), label + ': legacy main wake carries the instruction: ' + wakes[0].text)
  }
  // Positive control: core recovers and the same task reopens with one instruction.
  await tb.call('l07SetReopen', { member: L07.memberKind.present, answer: { kind: L07.answer.ok } })
  const [queueFrom, coreFrom] = [await tb.call('coreTaskQueueCount'), await tb.call('l07ReopenCount')]
  const ok = await reopen(tb, body)
  assert.equal(ok.status, ROUTE.status.ok, 'retry after core recovery succeeds: ' + ok.text)
  const after = await tb.task(t.id)
  assert.deepEqual([after.status, after.version], [STATUS.inProgress, before.version + 1], 'retry reopens in_progress at version + 1')
  assert.equal(storedTask(await tb.storedBoard(), t.id).generation, L07.generation.reopened, 'retry advances generation to 2')
  assert.equal(await tb.call('l07ReopenCount'), coreFrom + 1, 'one core reopen call on the retry')
  await assertOneInstruction(tb, queueFrom, t.id, t.own, L07.generation.reopened, L07.instruction.first, 'L07-TB-3 retry')
})

// ================================================================= L07-TB-4: concurrent duplicate reopen commits once
l07Row('L07-TB-4', 'concurrent duplicate', 'two concurrent owner reopen POSTs with the same body while core\'s first reopen is held: exactly one succeeds and commits in_progress/version + 1/generation 2, the other is an explicit non-2xx refusal; the committed reopen called core taskSessions.reopen with the original taskSessionId, one instruction fact is queued and rendered once with generation 2, and nothing else changes', async (tb) => {
  const t = await acceptedTask(tb, 'concurrent duplicate')
  const before = await tb.task(t.id)
  const body = { taskId: t.id, expectedVersion: before.version, instruction: L07.instruction.first }
  const [coreFrom, queueFrom] = [await tb.call('l07ReopenCount'), await tb.call('coreTaskQueueCount')]
  await tb.call('l07SetReopen', { answer: { kind: L07.answer.ok, hold: true } })
  const first = reopen(tb, body)
  const second = reopen(tb, body)
  first.catch(() => {}); second.catch(() => {})
  assert.ok(await until(async () => (await tb.call('l07ReopenHeld')) > 0, WAIT.untilMs, WAIT.pollMs), 'precondition: the first core reopen call is in flight')
  await tb.call('l07ReopenRelease')
  const [r1, r2] = await Promise.all([first, second])
  const responses = [r1, r2]
  const successes = responses.filter((r) => r.status >= 200 && r.status < 300)
  const refusals = responses.filter((r) => !(r.status >= 200 && r.status < 300))
  assert.equal(successes.length, 1, 'exactly one concurrent reopen succeeds: ' + json(responses.map((r) => ({ status: r.status, json: r.json }))))
  assert.equal(refusals.length, 1, 'the duplicate is refused')
  assert.deepEqual([refusals[0].json?.ok, typeof refusals[0].json?.code, refusals[0].json?.code.length > 0], [false, 'string', true], 'duplicate refusal shape: ' + refusals[0].text)
  assert.equal(successes[0].json?.ok, true, 'winner answer ok: ' + successes[0].text)
  await tb.quiet()
  const after = await tb.task(t.id)
  assert.deepEqual([after.status, after.version], [STATUS.inProgress, before.version + 1], 'one committed reopen: in_progress at version + 1')
  const stored = storedTask(await tb.storedBoard(), t.id)
  assert.equal(stored.taskSessionId, t.own, 'original taskSessionId kept')
  assert.equal(stored.generation, L07.generation.reopened, 'generation advanced once to 2')
  const standing = await tb.call('l00Standing', { taskId: t.id })
  assert.deepEqual([standing?.taskSessionId, standing?.generation, standing?.open], [t.own, L07.generation.reopened, true], 'standing is reopened generation 2')
  const calls = await tb.call('l07ReopenCalls', { from: coreFrom })
  assert.ok(calls.length >= 1, 'the committed reopen called core taskSessions.reopen: ' + json(calls))
  for (const call of calls) assert.deepEqual(call.request, { taskId: t.id, sessionId: t.own, generation: L07.generation.first }, 'every core reopen call names the original Session and its closed generation: ' + json(calls))
  await assertOneInstruction(tb, queueFrom, t.id, t.own, L07.generation.reopened, L07.instruction.first, 'L07-TB-4')
})

// ================================================================= L07-TB-S1: cold start keeps the committed Session and generation; reopen works
test('L07-TB-S1 cold start (real store + service over one memory domain): an accepted task keeps the same committed taskSessionId and generation 1 after a cold start; owner service reopen calls core taskSessions.reopen({taskId, sessionId, generation: 1}) once, commits in_progress/version + 1/generation 2 with ownerWords and old approval notes unchanged', async (t) => {
  const domain = memoryDomain()
  const core1 = serviceCore()
  const w1 = await openL07Board(t, domain, core1)
  const added = await w1.service.add({ tasks: [{ ...WORK_BRIEF, title: marker('cold accepted'), status: STATUS.inProgress }] })
  assert.equal(added?.ok, true, 'precondition: add: ' + json(added))
  const id = added.created[0].id
  const addedTask = w1.store.read().tasks.find((x) => x.id === id)
  const own = addedTask.taskSessionId
  assert.equal(typeof own, 'string', 'precondition: the handoff bound the original task Session: ' + json(addedTask))
  const filed = await serviceAnswer(() => w1.service.update({ id, status: STATUS.awaitingReview, review: L07.review.old }))
  assert.equal(filed?.ok, true, 'precondition: awaiting review: ' + json(filed))
  const awaiting = w1.store.read().tasks.find((x) => x.id === id)
  assert.equal(typeof awaiting.review?.id, 'string', 'precondition: review id')
  const approved = await serviceAnswer(() => w1.service.approve({ taskId: id, expectedVersion: awaiting.version, reviewId: awaiting.review.id }))
  assert.equal(approved?.ok, true, 'precondition: approval: ' + json(approved))
  const done = w1.store.read().tasks.find((x) => x.id === id)
  assert.deepEqual([done.status, done.taskSessionId, done.approvedReview], [STATUS.done, own, L07.review.old], 'precondition: accepted with the original Session and notes')
  // Close the first store: the same memory domain is the board's durable state for the cold start.
  w1.store.close()
  const core2 = serviceCore()
  const cold = await openL07Board(t, domain, core2)
  const before = cold.store.read().tasks.find((x) => x.id === id)
  assert.deepEqual([before.status, before.taskSessionId, before.generation ?? L07.generation.first, before.ownerWords], [STATUS.done, own, L07.generation.first, done.ownerWords], 'cold start preserves the task, original Session, generation and ownerWords')
  const standing = cold.service.taskPort.taskStanding(id)
  assert.deepEqual([standing?.taskSessionId, standing?.generation, standing?.open], [own, L07.generation.first, false], 'cold standing is closed in generation 1')
  const r = await serviceAnswer(() => cold.service.reopen({ taskId: id, expectedVersion: before.version, instruction: L07.instruction.first }))
  assert.equal(r?.ok, true, 'service reopen succeeds: ' + json(r))
  assert.deepEqual([r.task?.id, r.task?.status], [id, STATUS.inProgress], 'answer task reopened: ' + json(r.task))
  const after = cold.store.read().tasks.find((x) => x.id === id)
  assert.deepEqual([after.status, after.version, after.taskSessionId, after.generation], [STATUS.inProgress, before.version + 1, own, L07.generation.reopened], 'committed reopened state')
  assert.deepEqual(after.ownerWords, before.ownerWords, 'ownerWords unchanged')
  assert.equal(json(after).includes(L07.review.old.whatToReview), true, 'old approval note whatToReview retained')
  assert.equal(json(after).includes(L07.review.old.howToVerify), true, 'old approval note howToVerify retained')
  const standingAfter = cold.service.taskPort.taskStanding(id)
  assert.deepEqual([standingAfter?.taskSessionId, standingAfter?.generation, standingAfter?.open], [own, L07.generation.reopened, true], 'standing reopened generation 2')
  assert.equal(core2.calls.length, 1, 'one core reopen call: ' + json(core2.calls))
  assert.deepEqual(core2.calls[0].request, { taskId: id, sessionId: own, generation: L07.generation.first }, 'core reopened the original Session at its closed generation')
  assert.equal(core2.calls[0].argCount, 1, 'reopen called with one request object')
})

// ================================================================= L07-TB-S2: accepted task without a committed taskSessionId refuses explicitly
test('L07-TB-S2 an accepted task without a committed taskSessionId refuses owner reopen explicitly (ok:false with a non-empty code) before any core reopen call, creating no session or instruction and leaving the task done/version/generation unchanged', async (t) => {
  const core = serviceCore()
  const w = await openL07Board(t, memoryDomain(), core)
  core.setPlan(() => ({ reject: { code: 'task-session-unavailable' } }))
  const added = await w.service.add({ tasks: [{ ...WORK_BRIEF, title: marker('unbound accepted'), status: STATUS.inProgress }] })
  assert.equal(added?.ok, true, 'precondition: add: ' + json(added))
  assert.equal(added.created[0].handoff?.ok, false, 'precondition: the handoff failed, leaving the card unbound: ' + json(added))
  core.setPlan(() => ({}))
  const id = added.created[0].id
  const done = await serviceAnswer(() => w.service.update({ id, status: STATUS.done }))
  assert.equal(done?.ok, true, 'precondition: done: ' + json(done))
  const before = w.store.read().tasks.find((x) => x.id === id)
  assert.equal(before.taskSessionId ?? null, null, 'precondition: the task has no committed task Session')
  const r = await serviceAnswer(() => w.service.reopen({ taskId: id, expectedVersion: before.version, instruction: L07.instruction.first }))
  assert.equal(r?.ok, false, 'missing taskSessionId refuses explicitly: ' + json(r))
  assert.equal(typeof r.code, 'string', 'refusal is typed: ' + json(r))
  assert.ok(r.code.length > 0, 'refusal code is non-empty: ' + json(r))
  assert.equal(core.calls.length, 0, 'core reopen is never called without a committed Session')
  const after = w.store.read().tasks.find((x) => x.id === id)
  assert.deepEqual([after.status, after.version, after.taskSessionId ?? null, after.generation ?? L07.generation.first], [STATUS.done, before.version, null, L07.generation.first], 'the task is unchanged')
  assert.equal(w.store.read().tasks.length, 1, 'no replacement task or session is created')
})

// ================================================================= L07-TB-S3: older core falls back to legacy main-wake reopen
test('L07-TB-S3 when the bound core instance exposes no taskSessions.reopen (missing taskSessions or missing/non-function method), an accepted task with a committed taskSessionId keeps the staging legacy reopen fallback: no core reopen call, no task-lane instruction, owner reopen line, status in_progress at version + 1 with the same taskSessionId and generation 1, and one legacy main-addressed instruction notice; the missing-taskSessionId refusal is covered separately by S2', async (t) => {
  for (const shape of ['absent', 'no-method', 'not-function']) {
    const core = serviceCore()
    const w = await openL07Board(t, memoryDomain(), core)
    const added = await w.service.add({ tasks: [{ ...WORK_BRIEF, title: marker('no core ' + shape), status: STATUS.inProgress }] })
    assert.equal(added?.ok, true, shape + ': precondition add: ' + json(added))
    const id = added.created[0].id
    const addedTask = w.store.read().tasks.find((x) => x.id === id)
    const own = addedTask.taskSessionId
    assert.equal(typeof own, 'string', shape + ': precondition handoff bound a task Session: ' + json(addedTask))
    const done = await serviceAnswer(() => w.service.update({ id, status: STATUS.done }))
    assert.equal(done?.ok, true, shape + ': precondition done: ' + json(done))
    core.setShape(shape)
    const before = w.store.read().tasks.find((x) => x.id === id)
    const instruction = L07.instruction.first
    const r = await serviceAnswer(() => w.service.reopen({ taskId: id, expectedVersion: before.version, instruction }))
    assert.equal(r?.ok, true, shape + ': legacy reopen succeeds: ' + json(r))
    assert.deepEqual([r.task?.id, r.task?.status], [id, STATUS.inProgress], shape + ': answer is the reopened task: ' + json(r.task))
    const after = w.store.read().tasks.find((x) => x.id === id)
    assert.deepEqual([after.status, after.version, after.taskSessionId, after.generation ?? L07.generation.first], [STATUS.inProgress, before.version + 1, own, L07.generation.first], shape + ': committed legacy reopen state')
    assert.ok(activityHas(r.task, OWNER.reopenedLine(instruction), OWNER.ownerKind), shape + ': owner reopen line: ' + json(r.task?.activity))
    assert.equal(core.calls.length, 0, shape + ': core reopen not called')
    const doc = w.store.read()
    const notices = [...Object.values(doc.facts ?? {}), ...(doc.outbox ?? [])]
      .filter((notice) => Array.isArray(notice.taskIds) && notice.taskIds.includes(id) && notice.wake === true && notice.instruction === true)
    assert.equal(notices.length, 1, shape + ': one legacy instruction notice: ' + json(notices))
    assert.ok(String(notices[0].text).includes(JSON.stringify(instruction)), shape + ': legacy main wake carries the instruction: ' + notices[0].text)
    assert.equal(notices[0].recipient ?? null, null, shape + ': the legacy notice is main-addressed, not task-addressed: ' + json(notices[0]))
  }
})

// ================================================================= service stand-in (parent side, boundary only)
const SERVICE_CAPS = Object.freeze({ openTasks: 500, closedTasks: 500, watchHooks: 500 })
/** Real board store + service over one memory domain, with the close hold seam and the s04a fake core. */
async function openL07Board(t, domain, core, clock = { at: 1_000 }) {
  const ctx = { storage: { domain: { open: async () => domain.domain } } }
  const store = await openStore(ctx, { defineDomain: (spec) => spec, limits: () => SERVICE_CAPS })
  const idleSessions = Object.freeze({ targets: () => [], listed: () => [], refresh: async () => true, stateOf: () => 'idle', memberTitle: () => 'fbtest worker', complete: () => true })
  const scheduler = Object.freeze({ evaluate: async () => {}, dispose: () => {}, hold: () => () => {} })
  const service = createService({
    store, sessions: idleSessions, stateOf: () => 'idle', scheduler,
    instance: () => core.instance, model: { has: async () => false }, now: () => clock.at, limits: () => SERVICE_CAPS,
    cards: () => undefined, taskSessions: () => true,
  })
  core.state.port = service.taskPort
  t.after(() => { try { store.close() } catch { /* memory store */ } })
  return { store, service, core, clock, doc: () => store.read() }
}
/** A minimal core instance for the real board service: s04a's fake taskSessions plus a configurable reopen method. */
function serviceCore({ shape = 'present' } = {}) {
  const base = fakeCore()
  const baseSessions = base.instance.taskSessions
  const calls = []
  let answer = { kind: 'ok' }
  const holds = []
  const reopen = async function reopen(request) {
    calls.push({ request: JSON.parse(JSON.stringify(request ?? null)), argCount: arguments.length })
    if (answer.hold) await new Promise((resolve) => holds.push(resolve))
    if (answer.kind === 'refuse') return { ok: false, code: answer.code ?? L07.coreCode.failed, taskId: request?.taskId, sessionId: request?.sessionId }
    return { ok: true, taskId: request?.taskId, sessionId: request?.sessionId, generation: Number.isSafeInteger(request?.generation) ? request.generation + 1 : null }
  }
  const taskCards = Object.freeze({ withdrawTask: async (taskId) => ({ ok: true, taskId, cards: [] }) })
  const build = (which) => {
    let taskSessions
    if (which === 'no-method') taskSessions = Object.freeze({ ...baseSessions })
    else if (which === 'not-function') taskSessions = Object.freeze({ ...baseSessions, reopen: 'fbtest-not-a-function' })
    else if (which === 'absent') taskSessions = undefined
    else taskSessions = Object.freeze({ ...baseSessions, reopen })
    const value = { ...base.instance, taskCards }
    if (taskSessions === undefined) delete value.taskSessions
    else value.taskSessions = taskSessions
    return Object.freeze(value)
  }
  let instance = build(shape)
  return {
    state: base.state, calls,
    get instance() { return instance },
    setShape(next) { instance = build(next); return true },
    setAnswer(next) { answer = next; return true },
    setPlan(fn) { base.setPlan(fn); return true },
    release() { for (const resolve of holds.splice(0)) resolve(); return true },
  }
}
async function serviceAnswer(fn) {
  try { return await fn() } catch (error) { return { ok: false, code: error?.code ?? null, message: String(error?.message ?? error) } }
}
