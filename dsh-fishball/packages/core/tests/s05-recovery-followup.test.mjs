/**
 * S05 (restart a task's own lane) — restart recovery follow-up and the core lane's recoverable decision, fishball-core only.
 * Derived from the split task's requirements; core's src is a black box. World: ./s05/fixture.mjs (real booted DSH 0.3,
 * taskboard row disabled, task port a preset stand-in, real task Sessions, logs and scripted model, hard restarts).
 *
 * Requirements restated (core-observable part):
 * - S05-C3: after a restart with no pending queue item and nobody executing, an eligible/unattended task can get exactly
 *   one recovery follow-up task fact on its original Session: core's board queue capability open().taskRecoverable(taskId)
 *   answers true for that cold, bound, open, quiet lane, and the one board-enqueued follow-up fact is delivered there
 *   once. A task whose Agent is live/executing, that has a pending queue item, is closed, or is unbound/unknown is not
 *   recoverable. Core does not by itself enqueue or activate anything until the board queues the fact. Main gets no
 *   wakeups/turns; another task's lane stays untouched. A pending context-only record (wake:false, class 'context') is
 *   not a trigger: it does not make a cold quiet lane unrecoverable, and rides along when the recovery fact is taken.
 *   (Board-side status eligibility such as unresolved feedback block, awaiting_review or the user-stopped latch is
 *   evaluated by fishball-taskboard from its own document, not observable in core's task port.)
 */
import assert from 'node:assert/strict'
import { setTimeout as sleep } from 'node:timers/promises'
import { test } from 'node:test'
import { decodeWakeSource } from 'fishball-shared/wake-source'
import {
  S, TEST_OPTIONS, assertMainUntouched, boardEvent, briefAdmissionCount, briefAdmissions, countIn, createTask,
  ensureMain, json, liveSessions, logOf, mainSnapshot, marker, ordinaryUsers, requestsOf, setup, textOf, userMessagesWith,
  waitFor, waitLog,
} from './s05/fixture.mjs'

const recoverableOf = async (w, taskId) => {
  const out = await w.call('s05TaskRecoverable', { taskId })
  assert.equal(out?.ok, true, 'harness: boardQueue.open().taskRecoverable answered: ' + json(out))
  assert.equal(typeof out.value, 'boolean', 'taskRecoverable answers a boolean: ' + json(out))
  return out.value
}

test('S05-C3 an unattended task after restart answers recoverable and receives the board\'s one recovery follow-up fact on its original Session; nobody else is activated, main untouched', TEST_OPTIONS, async (t) => {
  const w = await setup(t)
  const mainId = await ensureMain(w)
  const mainBefore = await mainSnapshot(w, mainId)
  assert.deepEqual(await w.call('s05BoardReady'), { ok: true })
  const a = await createTask(w, 'recovery')
  const b = await createTask(w, 'bystander')
  const briefA = briefAdmissions(await logOf(w, a.sessionId), a.taskId)[0]
  const aHistoryBeforeRestart = await logOf(w, a.sessionId)

  // Restart with no pending item and nobody executing; the board restores its committed bindings.
  await w.hardRestart()
  assert.deepEqual(await w.call('s05BoardReady'), { ok: true })
  assert.deepEqual(await w.call('s05RestorePort', {
    sessions: { [a.taskId]: a.sessionId, [b.taskId]: b.sessionId },
    open: { [a.taskId]: true, [b.taskId]: true }, generation: { [a.taskId]: 1, [b.taskId]: 1 },
  }), { ok: true })
  // model.requests is per process; snapshot this fresh process's counts before the recovery fact.
  const aRequestCountBefore = (await requestsOf(w, a.sessionId)).length
  const bRequestsBefore = (await requestsOf(w, b.sessionId)).length
  assert.equal(aRequestCountBefore, 0, 'precondition: no post-restart model request yet for A')
  const queueState = await w.call('s05QueueState')
  assert.deepEqual((queueState?.pending ?? []).filter((record) => record.target?.sessionId === a.sessionId || record.target?.sessionId === b.sessionId), [], 'precondition: no pending item for either task lane')
  assert.deepEqual((queueState?.awaitingRequests ?? []).filter((entry) => entry.target?.sessionId === a.sessionId || entry.target?.sessionId === b.sessionId), [], 'precondition: no continuation awaiting for either task lane')

  // Cold idle lanes: not activated by core; the eligible/unattended task answers recoverable.
  const liveBefore = await liveSessions(w)
  assert.ok(!liveBefore.includes(a.sessionId) && !liveBefore.includes(b.sessionId), 'no task Session is live after restart: ' + json(liveBefore))
  assert.ok(!liveBefore.includes(mainId), 'main was not activated by the restart: ' + json(liveBefore))
  assert.equal(await recoverableOf(w, a.taskId), true, 'the cold, bound, open, quiet task lane is recoverable')
  assert.equal(await recoverableOf(w, b.taskId), true, 'the other cold, bound, open, quiet task lane is recoverable too')
  await sleep(S.budget.quietMs)
  const quietEvents = await logOf(w, a.sessionId)
  assert.deepEqual(quietEvents.map((event) => event.type), aHistoryBeforeRestart.map((event) => event.type), 'core enqueues no recovery fact by itself: history unchanged')
  assert.equal(briefAdmissionCount(quietEvents, a.taskId), 1, 'core enqueues no recovery fact by itself: the original brief remains the only input')
  assert.equal((await requestsOf(w, a.sessionId)).length, aRequestCountBefore, 'core starts no model turn without a queued fact')
  assert.ok(!(await liveSessions(w)).includes(a.sessionId), 'core does not resume an idle task on its own')
  await assertMainUntouched(w, mainId, mainBefore, 'S05-C3 before the board fact')

  // The board queues its one recovery follow-up task fact on the task's lane; core delivers it to the original Session once.
  const followUp = marker('recovery-follow-up')
  const followEvent = boardEvent(followUp, { summary: 'Task board: recovery follow-up ' + followUp })
  assert.deepEqual(await w.call('s05EnqueueForTask', { taskId: a.taskId, events: followEvent }), { ok: true })
  await waitLog(w, a.sessionId, (events) => {
    const admitted = userMessagesWith(events, followUp)
    return admitted.length === 1 && events.some((event) => event.type === S.turnEnd && event.seq > admitted[0].seq)
  }, 'the recovery follow-up fact reached the original task Session and its turn completed')
  await waitFor(() => w.call('idle', { sessionId: a.sessionId }), 'task Agent idle after the recovery follow-up')

  // Give the lane time to settle: no automatic second fact, no duplicate delivery.
  await sleep(S.budget.quietMs)
  const eventsA = await logOf(w, a.sessionId)
  assert.equal(userMessagesWith(eventsA, followUp).length, 1, 'exactly one recovery follow-up fact admitted on the original Session')
  const factEvent = userMessagesWith(eventsA, followUp)[0]
  assert.equal(decodeWakeSource(factEvent.data).some((item) => item.key === followUp && item.origin === 'board'), true, 'the admitted follow-up is the board task fact')
  assert.equal(briefAdmissionCount(eventsA, a.taskId), 1, 'the first brief remains once in history')
  assert.equal(briefAdmissions(eventsA, a.taskId)[0].seq, briefA.seq, 'the same brief event, never resent')
  assert.equal(textOf(briefAdmissions(eventsA, a.taskId)[0].data.content), textOf(briefA.data.content), 'brief content unchanged')
  const requestsA = await requestsOf(w, a.sessionId, aRequestCountBefore)
  assert.ok(requestsA.length >= 1, 'the resumed task ran a model turn for the follow-up')
  for (const [index, request] of requestsA.entries()) {
    assert.equal(countIn(request.texts, a.briefMark), 1, 'recovery request ' + index + ': brief once')
    assert.equal(countIn(request.texts, followUp), 1, 'recovery request ' + index + ': the one follow-up fact once')
  }
  assert.equal(userMessagesWith(eventsA, followUp).length, 1, 'no second recovery follow-up was added')
  const queueAfter = await w.call('s05QueueState')
  assert.deepEqual((queueAfter?.pending ?? []).filter((record) => record.key === followUp), [], 'the recovery fact is no longer pending')
  assert.deepEqual((queueAfter?.awaitingRequests ?? []).filter((entry) => entry.target?.sessionId === a.sessionId), [], 'the recovery request is finished')

  // The other task's lane and main stayed untouched; the original Session id was reused.
  const eventsB = await logOf(w, b.sessionId)
  assert.equal(ordinaryUsers(eventsB).length, 1, 'the bystander task history holds only its brief')
  assert.equal(briefAdmissionCount(eventsB, b.taskId), 1, 'bystander brief once')
  assert.equal((await requestsOf(w, b.sessionId)).length, bRequestsBefore, 'bystander task ran no new request')
  const liveAfter = await liveSessions(w)
  assert.ok(liveAfter.includes(a.sessionId), 'the original task Session is live for the recovery follow-up')
  assert.ok(!liveAfter.includes(b.sessionId), 'the bystander task was not resumed')
  assert.ok(!liveAfter.includes(mainId), 'main was not activated by the recovery follow-up')
  const taskSessions = (await w.call('s05PersistedSessions')).filter((session) => session.agentPreset === S.taskPreset)
  assert.deepEqual(taskSessions.map((session) => session.id).sort(), [a.sessionId, b.sessionId].sort(), 'no replacement task Session was created')
  await assertMainUntouched(w, mainId, mainBefore, 'S05-C3')
})

test('S05-C3b taskRecoverable is false for a live/executing task, a task with a pending waking item, a closed task and an unbound/unknown task; true for a cold quiet open task', TEST_OPTIONS, async (t) => {
  // A long quiet window keeps the pending item due in the future across the restart, so the pending record is observed cold.
  const w = await setup(t, { quietWindowSeconds: 60 })
  const mainId = await ensureMain(w)
  const mainBefore = await mainSnapshot(w, mainId)
  assert.deepEqual(await w.call('s05BoardReady'), { ok: true })
  const a = await createTask(w, 'busy-pending')
  const b = await createTask(w, 'quiet-open')

  // With agents live (and A executing), neither lane is restart-recoverable.
  assert.equal(await recoverableOf(w, a.taskId), false, 'a live task Agent is not unattended')
  assert.equal(await recoverableOf(w, b.taskId), false, 'even an idle live task Agent is not unattended')
  const manual = marker('busy-turn')
  await w.call('startTurn', { sessionId: a.sessionId, holdAt: 1, text: manual })
  await waitFor(async () => (await w.call('held', { sessionId: a.sessionId })) === true, 'the task turn is held at the model request')
  const pendingKey = marker('pending-future')
  assert.deepEqual(await w.call('s05EnqueueForTask', { taskId: a.taskId, events: boardEvent(pendingKey) }), { ok: true })
  await waitFor(async () => (await w.call('s05QueueState'))?.pending?.some((record) => record.key === pendingKey && record.target?.sessionId === a.sessionId), 'the item is pending on A\'s lane')
  assert.equal(await recoverableOf(w, a.taskId), false, 'an executing/pending lane is not recoverable')

  // Hard restart while A's turn is held and the pending item is still in the future.
  await w.hardRestart()
  assert.deepEqual(await w.call('s05BoardReady'), { ok: true })
  // No port restored yet: the binding cannot be read, so nothing is recoverable.
  assert.equal(await recoverableOf(w, a.taskId), false, 'without the board port/binding a task is not recoverable')
  assert.deepEqual(await w.call('s05RestorePort', {
    sessions: { [a.taskId]: a.sessionId, [b.taskId]: b.sessionId },
    open: { [a.taskId]: true, [b.taskId]: true }, generation: { [a.taskId]: 1, [b.taskId]: 1 },
  }), { ok: true })

  // B is cold, bound, open and quiet: recoverable. A is cold and open too, but its pending item owns the lane.
  assert.equal(await recoverableOf(w, b.taskId), true, 'a cold, bound, open, quiet task lane is recoverable')
  assert.equal(await recoverableOf(w, a.taskId), false, 'a pending item on the task lane makes it not recoverable, even when not yet due')
  await sleep(S.budget.quietMs)
  assert.equal(userMessagesWith(await logOf(w, a.sessionId), pendingKey).length, 0, 'the future-due pending item was not delivered early')
  assert.ok(!(await liveSessions(w)).includes(a.sessionId), 'A was not resumed for its not-yet-due item')

  // Closed (done/dropped) task standing is not recoverable; reopening makes the same quiet lane recoverable again.
  await w.call('s05SetTaskOpen', { taskId: b.taskId, open: false })
  assert.equal(await recoverableOf(w, b.taskId), false, 'a closed task is not recoverable')
  assert.equal(await recoverableOf(w, a.taskId), false, 'A remains not recoverable')
  await w.call('s05SetTaskOpen', { taskId: b.taskId, open: true })
  assert.equal(await recoverableOf(w, b.taskId), true, 'a reopened quiet open task is recoverable')

  // Unknown, blank and non-string task ids are not recoverable and never fall back to main.
  for (const taskId of ['t_s05_unknown_' + Date.now(), '', '   ', null]) {
    assert.equal(await recoverableOf(w, taskId), false, 'task id ' + json(taskId) + ' is not recoverable')
  }
  assert.ok(!(await liveSessions(w)).includes(mainId), 'main was never activated by recovery queries or the restart')
  await assertMainUntouched(w, mainId, mainBefore, 'S05-C3b')
})

test('S05-C3c a pending context-only record on a cold task lane does not block taskRecoverable; one recovery fact activates the lane and is delivered merged with that context once, brief never resent, main untouched', TEST_OPTIONS, async (t) => {
  const w = await setup(t)
  const mainId = await ensureMain(w)
  const mainBefore = await mainSnapshot(w, mainId)
  assert.deepEqual(await w.call('s05BoardReady'), { ok: true })
  const a = await createTask(w, 'context-pending')
  const briefA = briefAdmissions(await logOf(w, a.sessionId), a.taskId)[0]

  // A silent board context record (wake:false -> class 'context') waits on the task lane. It has no trigger of its own,
  // so it stays pending without waking the live task or, after the restart, the cold lane.
  const contextKey = marker('pending-context')
  const contextEvent = boardEvent(contextKey, { wake: false, summary: 'Task board: silent context ' + contextKey })
  assert.deepEqual(await w.call('s05EnqueueForTask', { taskId: a.taskId, events: contextEvent }), { ok: true })
  const queued = await waitFor(async () => {
    const state = await w.call('s05QueueState')
    const record = (state?.pending ?? []).find((entry) => entry.key === contextKey)
    return record ? { state, record } : undefined
  }, 'the context-only record is durably pending on the task lane')
  assert.equal(queued.record.class, 'context', 'the record is context class (never a trigger): ' + json(queued.record))
  assert.deepEqual(queued.record.target, { kind: 'task', sessionId: a.sessionId }, 'context record only on the task lane')
  await sleep(S.budget.quietMs)
  assert.equal(userMessagesWith(await logOf(w, a.sessionId), contextKey).length, 0, 'precondition: a context-only record alone wakes nothing')

  // Cold restart; the board restores the binding and source view. Only the context record is pending on A's lane.
  await w.hardRestart()
  assert.deepEqual(await w.call('s05BoardReady'), { ok: true })
  assert.deepEqual(await w.call('s05RestorePort', {
    sessions: { [a.taskId]: a.sessionId }, open: { [a.taskId]: true }, generation: { [a.taskId]: 1 },
  }), { ok: true })
  const queueAfterRestart = await w.call('s05QueueState')
  const pendingA = (queueAfterRestart?.pending ?? []).filter((record) => record.target?.sessionId === a.sessionId)
  assert.deepEqual(pendingA.map((record) => [record.key, record.class]), [[contextKey, 'context']], 'precondition: the lane has only the pending context record: ' + json(pendingA))
  assert.deepEqual((queueAfterRestart?.awaitingRequests ?? []).filter((entry) => entry.target?.sessionId === a.sessionId), [], 'precondition: nothing awaits continuation')
  assert.equal(await recoverableOf(w, a.taskId), true, 'a pending context-only record does not make the cold quiet lane unrecoverable')
  await sleep(S.budget.quietMs)
  assert.ok(!(await liveSessions(w)).includes(a.sessionId), 'a context-only record alone does not resume the cold task')
  assert.ok(!(await liveSessions(w)).includes(mainId), 'main is not activated by the context record or the recovery query')
  assert.equal(userMessagesWith(await logOf(w, a.sessionId), contextKey).length, 0, 'the context record alone is not delivered after restart')
  assert.equal((await requestsOf(w, a.sessionId)).length, 0, 'the context record alone starts no model turn')
  await assertMainUntouched(w, mainId, mainBefore, 'S05-C3c before the recovery fact')

  // One enqueued recovery follow-up fact triggers the lane; it is taken together with the pending context in one message.
  const recoveryKey = marker('recovery-with-context')
  assert.deepEqual(await w.call('s05EnqueueForTask', { taskId: a.taskId, events: boardEvent(recoveryKey, { summary: 'Task board: recovery follow-up ' + recoveryKey }) }), { ok: true })
  await waitLog(w, a.sessionId, (events) => {
    const admitted = userMessagesWith(events, recoveryKey)
    return admitted.length === 1 && events.some((event) => event.type === S.turnEnd && event.seq > admitted[0].seq)
  }, 'the recovery fact activated the original task Session and its turn completed')
  await waitFor(() => w.call('idle', { sessionId: a.sessionId }), 'task Agent idle after the merged recovery turn')
  await sleep(S.budget.quietMs)
  const events = await logOf(w, a.sessionId)

  assert.equal(userMessagesWith(events, recoveryKey).length, 1, 'the recovery fact is admitted exactly once')
  assert.equal(userMessagesWith(events, contextKey).length, 1, 'the pending context record is admitted exactly once with the recovery')
  const recoveryEvent = userMessagesWith(events, recoveryKey)[0]
  const contextEventAdmitted = userMessagesWith(events, contextKey)[0]
  assert.equal(contextEventAdmitted.seq, recoveryEvent.seq, 'the context record rides in the same admitted composite message as the recovery fact')
  const items = decodeWakeSource(recoveryEvent.data)
  assert.deepEqual(items.map((item) => [item.key, item.class]).sort(), [[contextKey, 'context'], [recoveryKey, 'ordinary']].sort(), 'one composite carries the pending context and the recovery fact: ' + json(items))
  assert.equal(briefAdmissionCount(events, a.taskId), 1, 'the first brief remains once in history')
  assert.equal(briefAdmissions(events, a.taskId)[0].seq, briefA.seq, 'the same brief event, never resent')
  assert.equal(textOf(briefAdmissions(events, a.taskId)[0].data.content), textOf(briefA.data.content), 'brief content unchanged')

  const requests = await requestsOf(w, a.sessionId)
  assert.ok(requests.length >= 1, 'the resumed task ran a model turn for the merged message')
  for (const [index, request] of requests.entries()) {
    assert.equal(countIn(request.texts, a.briefMark), 1, 'request ' + index + ': brief once')
    assert.equal(countIn(request.texts, recoveryKey), 1, 'request ' + index + ': recovery fact once')
    assert.equal(countIn(request.texts, contextKey), 1, 'request ' + index + ': pending context once, carried by the same wake')
  }
  const queueFinal = await w.call('s05QueueState')
  const leftovers = (queueFinal?.pending ?? []).filter((record) => record.target?.sessionId === a.sessionId)
  assert.deepEqual(leftovers, [], 'neither the context record nor the recovery fact remains pending')
  assert.deepEqual((queueFinal?.awaitingRequests ?? []).filter((entry) => entry.target?.sessionId === a.sessionId), [], 'the merged recovery request is finished')
  const live = await liveSessions(w)
  assert.ok(live.includes(a.sessionId), 'the original task Session is the resumed live Agent')
  assert.ok(!live.includes(mainId), 'main was not activated by the merged delivery')
  const taskSessions = (await w.call('s05PersistedSessions')).filter((session) => session.agentPreset === S.taskPreset)
  assert.deepEqual(taskSessions.map((session) => session.id), [a.sessionId], 'no replacement task Session was created')
  await assertMainUntouched(w, mainId, mainBefore, 'S05-C3c final')
})
