/**
 * L06 (放弃后关闭执行资源 / closing a dropped task's execution resources), fishball-core's half.
 * Black box, written from the lead's L06 requirements only.
 *
 * Requirement facts restated:
 * - taskSessions.stopActivity(taskId) (board-only; a foreign caller or an empty task id is wake-invalid with no
 *   side effect): a live running task Agent is cancelled with the hook reason (kind 'hook', inbox not kept) and awaited
 *   idle -> {ok:true, taskId, sessionId, stopped:true}; an idle Agent -> stopped:false; a cold/no Session ->
 *   sessionId:null, stopped:false; no new turn starts.
 * - taskSessions.archiveTask(taskId) (board-only; empty task id wake-invalid): clears this task Session's
 *   generation's (delivery {taskId, generation}) pending wake records and awaitingRequest continuation (other
 *   tasks/generations/main untouched), calls DSH workspaceRegistry.archiveSession(sessionId, {stopActivity:true}),
 *   and reports archived:true only when archivedSessionIds actually contains the id; a failed or omitted archive is
 *   attempted:true archived:false with code; no registry is attempted:false archived:false with code; a task
 *   without a Session is sessionId:null attempted:false. After cleanup a replay of the same source/key cannot
 *   re-enqueue or start A and its awaitingRequest is finished.
 * - A late card answer after taskCards.withdrawTask (called while the task still owns its Session) is refused
 *   expired, queues/wakes nothing, and the task archive remains.
 *
 * Level: system. A booted DSH with core (../l00/world.mjs + ./l06/ext.mjs): real wake queue, driver, task
 * Sessions, Agents, DSH workspaceRegistry; a mutable stand-in board port presets standing; the board producer is
 * loaded through the real traced receiver; model requests are held by the scripted model to create a real
 * awaitingRequest continuation. Every observed value is a public service result, the durable queue snapshot, a
 * Session log/model request digest or DSH's archive set.
 */
import assert from 'node:assert/strict'
import path from 'node:path'
import { randomUUID } from 'node:crypto'
import { setTimeout as sleep } from 'node:timers/promises'
import { after, before, test } from 'node:test'
import { JsonSseProbe } from 'fishball-test-helpers/sse-wire'
import { until } from 'fishball-test-helpers/wait'
import { bootCore } from './support/core-world.mjs'
import { L00 } from './l00/names.mjs'

const OPTIONS = Object.freeze({ timeout: L00.budget.testMs })
const D = L00.dsh
const json = JSON.stringify
const marker = (label) => 'l06:' + label + ':' + randomUUID()
const FAIL = Object.freeze({ boundMs: 90_000, notFound: 't_l06_no_such_task', mainNotifier: 'fbtest-legacy-notifier' })
const H = {}
before(async () => {
  H.h = await bootCore(undefined, {
    extension: path.join(import.meta.dirname, 'l06', 'ext.mjs'),
    overlay: [L00.boardOff],
    profileConfig: { wake: { quietWindowSeconds: L00.quietWindowSeconds } },
  })
  H.M = (await H.h.call('ensure')).id
  assert.ok(H.M, 'harness: main is active')
})
after(async () => H.h?.stop())

const call = (op, args) => H.h.call(op, args)
const standing = (taskId) => call('l00Standing', { taskId })
const observe = async (ids) => Object.fromEntries((await call('l00Observe', { sessionIds: ids })).map((o) => [o.sessionId, o]))
const requestsOf = (sessionId, from = 0) => call('requests', { sessionId, from })
const timelineOf = (sessionId, marks) => call('l00Timeline', { sessionId, marks })
const carrying = (requests, mark) => requests.filter((r) => json(r).includes(mark))
const boardInput = (taskId, key, summary = 'board fact ' + key, wake = true) => ({ source: L00.board, key, wake, summary, payloadRef: { taskId } })
const enqueue = (taskId, input) => call('l00Enqueue', { taskId, events: input })
const queueState = async () => (await call('l00QueueState')).state
const refusalCode = (out) => out?.error?.code ?? out?.threw?.code ?? null

async function freshPair(label) {
  const taskA = 't_l06_' + label + '_A'
  const taskB = 't_l06_' + label + '_B'
  const { tasks } = await call('setup', { taskIds: [taskA, taskB] })
  assert.equal(typeof tasks[taskA], 'string', 'harness: task A Session')
  assert.equal(typeof tasks[taskB], 'string', 'harness: task B Session')
  return { taskA, taskB, A: tasks[taskA], B: tasks[taskB] }
}
async function freshOne(label) {
  const taskA = 't_l06_' + label + '_A'
  const { tasks } = await call('setup', { taskIds: [taskA] })
  return { taskA, A: tasks[taskA] }
}
/** Waits until a board wake marker is admitted into the session log and reaches a model request. */
async function waitDelivered(sessionId, mark) {
  const ok = await until(async () => {
    const timeline = await timelineOf(sessionId, [mark])
    return timeline.some((e) => e.type === D.userMessage && e.marks.includes(mark)) && carrying(await requestsOf(sessionId), mark).length > 0
  }, L00.budget.deliverMs, L00.budget.pollMs)
  assert.ok(ok, 'harness: marker delivered: ' + mark)
}
/** Runs archiveTask with DSH's registry stand-in `mode`, restoring the real registry afterwards. */
async function archiveWithRegistry(mode, taskId) {
  const patched = await call('l06Registry', { mode })
  assert.equal(patched?.ok, true, 'harness: registry patch: ' + json(patched))
  try { return await call('l06ArchiveTask', { taskId }) } finally { await call('l06Registry', { mode: 'restore' }) }
}

// ================================================================= L06-C1: stopActivity lifecycle (ST/EP)
test('L06-C1 stopActivity: an idle live task Session answers stopped:false; a running one is cancelled with the hook reason (inbox not kept), awaited idle and answers stopped:true without starting a new turn; a cold/unknown task answers sessionId:null stopped:false', OPTIONS, async (t) => {
  const { taskA, A } = await freshPair('c1')
  const base = (await observe([A]))[A]
  const baseStarts = (await timelineOf(A, [])).filter((e) => e.type === D.turnStart).length
  const idle = await call('l06StopActivity', { taskId: taskA })
  assert.deepEqual(idle, { value: { ok: true, taskId: taskA, sessionId: A, stopped: false } }, 'idle Agent: ' + json(idle))
  const afterIdle = (await observe([A]))[A]
  assert.deepEqual([afterIdle.status, afterIdle.live, afterIdle.requests], [D.idle, true, base.requests], 'idle stop changed nothing')

  const busy = marker('busy-turn')
  await call('startTurn', { sessionId: A, holdAt: 1, text: busy })
  assert.ok(await until(() => call('held', { sessionId: A }), L00.budget.deliverMs, L00.budget.pollMs), 'precondition: A\'s model request is held (running)')
  const parked = marker('parked-inbox')
  const injected = await call('l00AgentInput', { sessionId: A, marker: parked, how: 'followup' })
  assert.equal(injected.invoked, true, 'precondition: parked input in the running Agent\'s inbox: ' + json(injected))
  const running = (await observe([A]))[A]
  assert.equal(running.status, 'running', 'precondition: A is running: ' + json(running))
  assert.ok([...running.nextTurn, ...running.nextStep].some((m) => m.text.includes(parked)), 'precondition: parked item sits in the inbox: ' + json(running))
  const pending = call('l06StopActivity', { taskId: taskA })
  await sleep(250)
  assert.equal(await call('release', { sessionId: A }), true, 'harness: let the held request finish after the hook cancellation')
  const stopped = await pending
  assert.deepEqual(stopped, { value: { ok: true, taskId: taskA, sessionId: A, stopped: true } }, 'running Agent: ' + json(stopped))
  const afterStop = (await observe([A]))[A]
  assert.equal(afterStop.status, D.idle, 'A is idle after stopActivity: ' + json(afterStop))
  assert.ok(![...afterStop.nextTurn, ...afterStop.nextStep].some((m) => m.text.includes(parked)), 'the cancelled turn did not keep its inbox: ' + json(afterStop))
  const timeline = await timelineOf(A, [busy, parked])
  const log = await call('logEvents', { sessionId: A })
  const lastEnd = log.filter((e) => e.type === D.turnEnd).at(-1)
  assert.deepEqual([lastEnd?.data?.reason?.kind, lastEnd?.data?.reason?.reason?.kind], ['aborted', 'hook'], 'the cancelled turn ended with the hook cancel cause: ' + json(lastEnd?.data?.reason))
  assert.equal(timeline.filter((e) => e.type === D.userMessage && e.marks.includes(parked)).length, 0, 'the parked input was never admitted')
  assert.deepEqual(carrying(await requestsOf(A), parked), [], 'no model request carries the parked input')
  assert.equal(timeline.filter((e) => e.type === D.turnStart).length, baseStarts + 1, 'stopActivity started no new turn')

  const disposed = await call('l00Dispose', { sessionId: A })
  assert.deepEqual([disposed.disposed, disposed.live], [true, false], 'precondition: A is cold')
  const cold = await call('l06StopActivity', { taskId: taskA })
  assert.deepEqual(cold, { value: { ok: true, taskId: taskA, sessionId: null, stopped: false } }, 'cold task Session: ' + json(cold))
  assert.equal(await call('l00Live', { sessionId: A }), false, 'stopActivity activated no cold Session')
  const unknown = await call('l06StopActivity', { taskId: FAIL.notFound })
  assert.deepEqual(unknown, { value: { ok: true, taskId: FAIL.notFound, sessionId: null, stopped: false } }, 'no task Session: ' + json(unknown))
  assert.equal((await timelineOf(A, [])).filter((e) => e.type === D.turnStart).length, baseStarts + 1, 'no cold/unknown call started a turn')
})

// ================================================================= L06-C2: archiveTask clears this generation and force-archives
test('RV-C8-BVA stopActivity of a task Session whose Agent never becomes idle answers within a bound: ok:false with a code; released later, a stop answers as usual', OPTIONS, async () => {
  const { taskA, A } = await freshOne('bound')
  await call('startTurn', { sessionId: A, holdAt: 1, text: marker('never-idle') })
  assert.ok(await until(() => call('held', { sessionId: A }), L00.budget.deliverMs, L00.budget.pollMs), 'precondition: A\'s model request is held')
  const from = Date.now()
  // The model request ignores the cancellation, so the Agent stays busy for as long as it is held.
  const out = await Promise.race([call('l06StopActivity', { taskId: taskA }), sleep(FAIL.boundMs, 'no answer')])
  try {
    assert.notEqual(out, 'no answer', 'stopActivity did not answer within ' + FAIL.boundMs + ' ms')
    assert.equal((await observe([A]))[A].status, 'running', 'harness: A is still busy')
    assert.equal(out.value?.ok, false, 'after ' + (Date.now() - from) + ' ms: ' + json(out))
    assert.equal(typeof out.value.code, 'string', json(out))
    assert.ok(out.value.code.length > 0)
  } finally { await call('release', { sessionId: A }) }
  assert.ok(await until(async () => (await observe([A]))[A].status === D.idle, L00.budget.deliverMs, L00.budget.pollMs), 'A idles once released')
  assert.deepEqual(await call('l06StopActivity', { taskId: taskA }), { value: { ok: true, taskId: taskA, sessionId: A, stopped: false } })
})

test('L06-C2 archiveTask: clears the task Session\'s generation-1 pending records and awaitingRequest continuation, leaves task B / generation 2 / main untouched, calls DSH archiveSession(sessionId, {stopActivity:true}), archives when listed, and an old wake replay cannot re-enqueue or restart A', OPTIONS, async (t) => {
  const { taskA, taskB, A, B } = await freshPair('c2')
  const baseA = (await observe([A]))[A]
  try {
    // B closing holds its gen-1 board record pending.
    const closingB = await call('l00SetStanding', { taskId: taskB, open: false, closing: true })
    assert.deepEqual([closingB.open, closingB.closing], [false, true], 'precondition: B closing')
    const bKey = marker('b-gen1-pending')
    assert.deepEqual(await enqueue(taskB, boardInput(taskB, bKey, 'B pending ' + bKey)), { ok: true }, 'B pending record enqueued')

    // Main turn held: its wake is admitted and its awaitingRequest continuation is live.
    const mainMark = marker('main-notice')
    assert.equal(await call('l06HoldNextModel', { sessionId: H.M }), true)
    await call('managerNotify', { pluginId: FAIL.mainNotifier, dedupeKey: mainMark, text: 'l06 main notice ' + mainMark, wake: true })
    assert.ok(await until(() => call('held', { sessionId: H.M }), L00.budget.deliverMs, L00.budget.pollMs), 'precondition: main model request held')
    assert.ok(await until(async () => ((await queueState())?.awaitingRequests ?? []).some((entry) => entry.target?.kind === 'main'), L00.budget.deliverMs, L00.budget.pollMs), 'precondition: main awaitingRequest continuation exists')

    // A is open and running (held model request), so its admitted wake leaves a continuation.
    const aWakeKey = marker('a-wake-admitted')
    assert.equal(await call('l06HoldNextModel', { sessionId: A }), true)
    assert.deepEqual(await enqueue(taskA, boardInput(taskA, aWakeKey, 'A wake ' + aWakeKey)), { ok: true }, 'A wake enqueued while open')
    assert.ok(await until(() => call('held', { sessionId: A }), L00.budget.deliverMs, L00.budget.pollMs), 'precondition: A model request held')
    assert.ok(await until(async () => ((await queueState())?.awaitingRequests ?? []).some((entry) => entry.target?.sessionId === A && entry.request?.delivery?.taskId === taskA && entry.request?.delivery?.generation === L00.generation.first), L00.budget.deliverMs, L00.budget.pollMs), 'precondition: A gen-1 awaitingRequest continuation exists')

    // A closing holds its lane; two gen-1 records are pending; a gen-2 record is also pending.
    await call('l00SetStanding', { taskId: taskA, open: false, closing: true })
    const aPending1 = marker('a-gen1-pending-1')
    const aPending2 = marker('a-gen1-pending-2')
    assert.deepEqual(await enqueue(taskA, boardInput(taskA, aPending1, 'A pending 1 ' + aPending1)), { ok: true }, 'A gen-1 pending 1')
    assert.deepEqual(await enqueue(taskA, boardInput(taskA, aPending2, 'A pending 2 ' + aPending2)), { ok: true }, 'A gen-1 pending 2')
    await call('l00SetStanding', { taskId: taskA, generation: L00.generation.reopened, open: false, closing: true })
    const aGen2Key = marker('a-gen2-pending')
    assert.deepEqual(await enqueue(taskA, boardInput(taskA, aGen2Key, 'A gen2 pending ' + aGen2Key)), { ok: true }, 'A gen-2 pending')
    await call('l00SetStanding', { taskId: taskA, generation: L00.generation.first, open: false, closing: true })

    const before = await queueState()
    assert.ok(before !== null, 'queue snapshot readable')
    const sameDelivery = (record) => record.delivery?.taskId === taskA && record.delivery?.generation === L00.generation.first
    const targetPending = before.pending.filter(sameDelivery)
    assert.deepEqual(targetPending.map((r) => r.key).sort(), [aPending1, aPending2].sort(), 'precondition: two gen-1 pending records for A: ' + json(targetPending.map((r) => [r.key, r.delivery])))
    const otherPending = before.pending.filter((r) => !sameDelivery(r))
    const otherAwaiting = before.awaitingRequests.filter((entry) => entry.target?.sessionId !== A)
    assert.ok(otherAwaiting.some((entry) => entry.target?.kind === 'main'), 'precondition: main awaitingRequest included')
    assert.ok(before.pending.some((r) => r.key === bKey), 'precondition: B pending record included')

    await call('l06ArchiveCallsClear')
    assert.equal((await call('l06Registry', { mode: 'pass' }))?.ok, true, 'harness: registry spy installed')
    const archival = call('l06ArchiveTask', { taskId: taskA })
    await sleep(350)
    assert.equal(await call('release', { sessionId: A }), true, 'harness: let the running request finish while DSH archives with stopActivity')
    const out = await archival
    assert.ok(out?.value !== undefined, 'archiveTask resolves: ' + json(out))
    const result = out.value
    assert.equal(result.ok, true, 'ok: ' + json(result))
    assert.deepEqual([result.taskId, result.sessionId, result.generation], [taskA, A, L00.generation.first], 'identity: ' + json(result))
    assert.deepEqual(result.cleared, { pending: targetPending.length, continuation: true }, 'cleared counts: ' + json(result.cleared))
    assert.deepEqual([result.archive?.attempted, result.archive?.archived], [true, true], 'archive succeeded: ' + json(result.archive))
    assert.ok(!result.archive.code, 'a successful archive carries no code: ' + json(result.archive))
    assert.ok((await call('l00Archived')).includes(A), 'DSH archivedSessionIds actually lists A')
    assert.ok(!(await call('l00Archived')).includes(B), 'B is not archived')
    const registryCalls = await call('l06ArchiveCalls')
    assert.deepEqual(registryCalls.at(-1)?.sessionId, A, 'archiveSession called for A')
    assert.deepEqual(registryCalls.at(-1)?.options, { stopActivity: true }, 'archiveSession options: ' + json(registryCalls.at(-1)))

    const after = await queueState()
    assert.deepEqual(after.pending.filter(sameDelivery), [], 'no gen-1 pending record of A remains')
    assert.deepEqual(after.pending.filter((r) => !sameDelivery(r)), otherPending, 'other tasks/generations/main pending records unchanged')
    assert.deepEqual(after.awaitingRequests.filter((entry) => entry.target?.sessionId === A), [], 'A\'s awaitingRequest continuation is cleared')
    assert.deepEqual(after.awaitingRequests.filter((entry) => entry.target?.sessionId !== A), otherAwaiting, 'main\'s and B\'s awaitingRequest entries untouched')
    assert.ok(after.pending.some((r) => r.key === aGen2Key), 'A gen-2 pending record remains: ' + json(after.pending.map((r) => [r.key, r.delivery])))

    // Replay the cleared wake's source/key after the task is closed and archived.
    await call('l00SetStanding', { taskId: taskA, open: false, closing: false })
    const replayRequests = (await requestsOf(A)).length
    const replayStarts = (await timelineOf(A, [])).filter((e) => e.type === D.turnStart).length
    const replay = await enqueue(taskA, boardInput(taskA, aPending1, 'A pending 1 ' + aPending1))
    t.diagnostic('L06-C2 replay result: ' + json(replay))
    await sleep(L00.budget.settleMs)
    const afterReplay = await queueState()
    assert.deepEqual(afterReplay.pending.filter((r) => r.key === aPending1), [], 'old wake replay is not re-enqueued in pending')
    assert.deepEqual(afterReplay.awaitingRequests.filter((entry) => entry.target?.sessionId === A), [], 'awaitingRequest stays finished after replay')
    assert.equal((await requestsOf(A)).length, replayRequests, 'old wake replay starts no model request on A')
    assert.equal((await timelineOf(A, [])).filter((e) => e.type === D.turnStart).length, replayStarts, 'old wake replay starts no turn on A')
    assert.deepEqual(carrying(await requestsOf(A), aPending1), [], 'no request carries the replayed marker')
    assert.ok((await call('l00Archived')).includes(A), 'A stays archived after the refused replay')
  } finally {
    await call('l06Registry', { mode: 'restore' }).catch(() => {})
    await call('release', { sessionId: A }).catch(() => {})
    await call('release', { sessionId: H.M }).catch(() => {})
    await until(async () => (await observe([H.M]))[H.M]?.status === D.idle, L00.budget.deliverMs, L00.budget.pollMs)
  }
})

// ================================================================= L06-C3: archive failure / omitted archive (DT)
test('L06-C3 archiveTask failure modes: archiveSession throwing or resolving without listing the session in archivedSessionIds returns attempted:true archived:false with a code and never claims archived:true; a later successful call archives', OPTIONS, async (t) => {
  const { taskA, A } = await freshOne('c3')
  for (const mode of ['throw', 'omit']) {
    await call('l06ArchiveCallsClear')
    const out = await archiveWithRegistry(mode, taskA)
    assert.ok(out?.value !== undefined, mode + ': archiveTask resolves: ' + json(out))
    const result = out.value
    assert.equal(result.ok, true, mode + ': ok true: ' + json(result))
    assert.deepEqual([result.taskId, result.sessionId, result.generation], [taskA, A, L00.generation.first], mode + ': identity: ' + json(result))
    assert.deepEqual([result.archive?.attempted, result.archive?.archived], [true, false], mode + ': attempted not archived: ' + json(result.archive))
    assert.ok(typeof result.archive?.code === 'string' && result.archive.code !== '', mode + ': failure carries a code: ' + json(result.archive))
    assert.ok(!(await call('l00Archived')).includes(A), mode + ': A is not archived')
    const calls = await call('l06ArchiveCalls')
    assert.equal(calls.length, 1, mode + ': one archiveSession call: ' + json(calls))
    assert.deepEqual([calls[0].sessionId, calls[0].options], [A, { stopActivity: true }], mode + ': archiveSession arguments: ' + json(calls[0]))
  }
  await call('l06Registry', { mode: 'pass' })
  try {
    const out = await call('l06ArchiveTask', { taskId: taskA })
    assert.deepEqual([out.value?.ok, out.value?.archive?.attempted, out.value?.archive?.archived], [true, true, true], 'a later successful archive: ' + json(out))
    assert.ok((await call('l00Archived')).includes(A), 'A is archived after recovery')
  } finally { await call('l06Registry', { mode: 'restore' }) }
})

// ================================================================= L06-C4: board-only / invalid inputs have no side effects
test('L06-C4 board-only and taskId boundaries: stopActivity and archiveTask reject an empty/non-string taskId and any non-board caller (root context or another plugin row) with wake-invalid and no side effect on a running task, its pending wake, the queue or the archive set', OPTIONS, async (t) => {
  const { taskA, A } = await freshPair('c4')
  try {
    const busy = marker('c4-busy')
    await call('startTurn', { sessionId: A, holdAt: 1, text: busy })
    assert.ok(await until(() => call('held', { sessionId: A }), L00.budget.deliverMs, L00.budget.pollMs), 'precondition: A running with held model request')
    const pendingKey = marker('c4-pending')
    assert.deepEqual(await enqueue(taskA, boardInput(taskA, pendingKey, 'c4 pending ' + pendingKey)), { ok: true }, 'precondition: pending record on A')
    const queueBefore = await queueState()
    const obsBefore = (await observe([A]))[A]
    const archivedBefore = await call('l00Archived')
    const turnsBefore = (await timelineOf(A, [])).filter((e) => e.type === D.turnStart).length
    const attempts = [
      ['stop empty taskId', () => call('l06StopActivity', { taskId: '' })],
      ['stop missing taskId', () => call('l06StopActivity', {})],
      ['stop null taskId', () => call('l06StopActivity', { taskId: null })],
      ['stop number taskId', () => call('l06StopActivity', { taskId: 42 })],
      ['archive empty taskId', () => call('l06ArchiveTask', { taskId: '' })],
      ['archive missing taskId', () => call('l06ArchiveTask', {})],
      ['archive null taskId', () => call('l06ArchiveTask', { taskId: null })],
      ['archive number taskId', () => call('l06ArchiveTask', { taskId: 42 })],
      ['stop root caller', () => call('l06StopActivity', { taskId: taskA, via: 'root' })],
      ['stop foreign caller', () => call('l06StopActivity', { taskId: taskA, via: 'foreign' })],
      ['archive root caller', () => call('l06ArchiveTask', { taskId: taskA, via: 'root' })],
      ['archive foreign caller', () => call('l06ArchiveTask', { taskId: taskA, via: 'foreign' })],
    ]
    for (const [label, attempt] of attempts) {
      const out = await attempt()
      assert.equal(refusalCode(out), 'wake-invalid', label + ': refused wake-invalid: ' + json(out))
      assert.equal(await call('held', { sessionId: A }), true, label + ': A\'s request is still held')
      const obsAfter = (await observe([A]))[A]
      assert.deepEqual([obsAfter.status, obsAfter.requests, obsAfter.live], [D.running ?? 'running', obsBefore.requests, true], label + ': A still running, no request/turn change: ' + json(obsAfter))
      assert.deepEqual(await queueState(), queueBefore, label + ': queue unchanged')
      assert.deepEqual(await call('l00Archived'), archivedBefore, label + ': archive set unchanged')
      assert.equal((await timelineOf(A, [])).filter((e) => e.type === D.turnStart).length, turnsBefore, label + ': no new turn')
    }
  } finally {
    await call('l00SetStanding', { taskId: taskA, open: false, closing: true }).catch(() => {})
    await call('stopTurn', { sessionId: A }).catch(() => {})
  }
})

// ================================================================= L06-C5: late card answer after withdraw
async function frame() {
  const probe = await JsonSseProbe.world(H.h, '/api/fishball/asks/events')
  try {
    assert.ok(await probe.wait((messages) => messages.length > 0, 10_000), 'a frame on the asks events route')
    return probe.messages[0]
  } finally { await probe.close() }
}
async function cardState(sessionId, cardId) {
  let last
  for (let i = 0; i < 30; i += 1) {
    const f = await frame()
    const card = f.cards.find((c) => c.cardId === cardId)
    const deck = (f.decks ?? []).find((d) => d.sessionId === sessionId)
    if (card && deck) return { cardId, version: card.version, deckId: deck.deckId }
    last = f
    await sleep(100)
  }
  assert.fail('harness: the card and round are listed: ' + json(last))
}
test('L06-C5 late card answer: the board withdraws A\'s card while the task still owns its Session, archives A, and a late answer from the old page is 409 expired, queues or wakes nothing and leaves the archive in place', OPTIONS, async (t) => {
  const { taskA, taskB, A, B } = await freshPair('c5')
  const question = marker('c5-question')
  const filed = await call('l00CardCall', { sessionId: A, args: { [L00.taskArgument]: taskA, questions: [{ id: L00.questionId, question }] } })
  assert.deepEqual([filed.resolved, filed.threw], [true, false], 'precondition: A files its card: ' + json(filed))
  const cardId = filed.value?.cardId
  assert.equal(typeof cardId, 'string', 'precondition: card id')
  const card = await cardState(A, cardId)
  const beforeWithdraw = await standing(taskA)
  assert.equal(beforeWithdraw?.taskSessionId, A, 'precondition: task owns its Session')
  const withdrawn = await call('l06WithdrawTask', { taskId: taskA })
  assert.ok(!withdrawn.missing && withdrawn.error === undefined && withdrawn.value?.ok === true, 'withdrawTask succeeds while ownership exists: ' + json(withdrawn))
  assert.equal((await standing(taskA))?.taskSessionId, A, 'task ownership remains after withdrawTask')
  const f = await frame()
  assert.equal(f.cards.some((c) => c.cardId === cardId), false, 'the withdrawn card is no longer listed: ' + json(f.cards))
  const archived = await call('l06ArchiveTask', { taskId: taskA })
  assert.deepEqual([archived.value?.ok, archived.value?.archive?.attempted, archived.value?.archive?.archived], [true, true, true], 'A archived: ' + json(archived))
  assert.ok((await call('l00Archived')).includes(A), 'A is in archivedSessionIds')

  const queueBefore = await queueState()
  const requestsBefore = (await requestsOf(A)).length
  const turnsBefore = (await timelineOf(A, [])).filter((e) => e.type === D.turnStart).length
  const noticesBefore = ((await call('l00QueueState', { marks: [] })).state?.terminal ?? []).length
  const late = marker('c5-late-answer')
  const body = { sessionId: A, deckId: card.deckId, submissionId: randomUUID(), cards: [{ cardId, version: card.version, answers: [{ id: L00.questionId, selected: [], custom: late }] }] }
  const answer = await H.h.request(L00.route.answer, { method: L00.route.post, body })
  assert.deepEqual({ status: answer.status, json: answer.json }, { status: L00.route.status.conflict, json: { ok: false, code: 'expired' } }, 'late card answer is 409 expired: ' + answer.text)
  await sleep(L00.budget.settleMs)
  const queueAfter = await queueState()
  assert.deepEqual([queueAfter.pending, queueAfter.awaitingRequests], [queueBefore.pending, queueBefore.awaitingRequests], 'the late answer queued nothing')
  assert.equal((queueAfter.terminal ?? []).length, noticesBefore, 'no terminal queue entry from the late answer')
  assert.equal((await requestsOf(A)).length, requestsBefore, 'no model request for the late answer')
  assert.equal((await timelineOf(A, [])).filter((e) => e.type === D.turnStart).length, turnsBefore, 'no turn for the late answer')
  const timeline = await timelineOf(A, [late])
  assert.equal(timeline.filter((e) => e.type === D.userMessage && e.marks.includes(late)).length, 0, 'A admits no late answer')
  assert.ok((await call('l00Archived')).includes(A), 'A remains archived after the refused late answer')
  assert.ok(!(await call('l00Archived')).includes(B), 'B remains unarchived')
})

// ================================================================= L06-C6: archiveTask without a registry (EP)
test('L06-C6 archiveTask without workspaceRegistry: attempted:false archived:false with a code, no crash, and the task Session is not claimed archived', OPTIONS, async (t) => {
  const { taskA, A } = await freshOne('c6')
  try {
    const hidden = await call('l06HideRegistry', { hidden: true })
    t.diagnostic('L06-C6 hide registry: ' + json(hidden))
    assert.equal(hidden?.rootGetHas, false, 'harness: workspaceRegistry is hidden from the root context: ' + json(hidden))
    assert.equal(hidden?.coreGetHas, false, 'harness: workspaceRegistry is hidden from core\'s context: ' + json(hidden))
    const out = await call('l06ArchiveTask', { taskId: taskA })
    assert.ok(out?.value !== undefined, 'archiveTask resolves without a registry: ' + json(out))
    const result = out.value
    assert.equal(result.ok, true, 'ok: ' + json(result))
    assert.deepEqual([result.taskId, result.sessionId, result.generation], [taskA, A, L00.generation.first], 'identity: ' + json(result))
    assert.deepEqual([result.archive?.attempted, result.archive?.archived], [false, false], 'unattempted archive: ' + json(result.archive))
    assert.ok(typeof result.archive?.code === 'string' && result.archive.code !== '', 'unavailable archive carries a code: ' + json(result.archive))
    await call('l06HideRegistry', { hidden: false })
    assert.ok(!(await call('l00Archived')).includes(A), 'A is not archived without a registry')
  } finally {
    await call('l06HideRegistry', { hidden: false }).catch(() => {})
  }
})