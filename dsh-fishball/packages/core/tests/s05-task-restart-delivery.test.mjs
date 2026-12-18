/**
 * S05 (restart a task's own lane) — delivery and continuation cases, fishball-core only.
 * Derived from the split task's requirements; core's src is a black box. World: ../s05/fixture.mjs, a real booted DSH 0.3
 * over a throwaway home with core (taskboard row disabled, its task port a preset stand-in), real task Sessions created
 * as the board creates them, real Session persistence/logs, the scripted model and hard process restarts over one home.
 *
 * Requirements restated:
 * - S05-C1: a due pending queue item for a task lane survives a restart: the task's original Session ID is resumed and
 *   receives the pending item exactly once; its first brief (fb_brief_<taskId>) remains once in history and is never
 *   resent; main never serves task wakes.
 * - S05-C2: a wake admitted in the task Session history but with no durable model progress (no assistant/message,
 *   assistant/attempt, or live non-interrupted turn/end after admission) is continued on restart with a queue
 *   continuation/resume input, not by resending the original wake message; the original marker stays once in history
 *   and model input; main has no turn/request/wake; a later restart adds nothing.
 */
import assert from 'node:assert/strict'
import { setTimeout as sleep } from 'node:timers/promises'
import { test } from 'node:test'
import { decodeWakeSource } from 'fishball-shared/wake-source'
import {
  S, TEST_OPTIONS, assertMainUntouched, assistantProgressAfter, boardEvent, briefAdmissionCount, briefAdmissions,
  countIn, createTask, ensureMain, json, liveSessions, logOf, mainSnapshot, marker, requestsOf, setup, textOf, turnEndsAfter,
  userMessagesWith, waitFor, waitLog,
} from './s05/fixture.mjs'

const wakeItemsOf = (event) => decodeWakeSource(event.data)
const assertOnlyTaskRecords = (queue, key, sessionId, where) => {
  const mentioning = [...(queue?.pending ?? []), ...(queue?.terminal ?? []), ...(queue?.settled ?? [])].filter((record) => json(record).includes(key))
  assert.ok(mentioning.length > 0, where + ': the queue recorded the fact: ' + json(queue))
  for (const record of mentioning) {
    assert.equal(record.target?.kind, 'task', where + ': no queue record on main: ' + json(record))
    assert.equal(record.target?.sessionId, sessionId, where + ': queue record on the task\'s own lane: ' + json(record))
  }
}

test('S05-C1 a due pending item for a task lane is delivered once to the resumed original Session after restart; brief stays once and is never resent; main untouched', TEST_OPTIONS, async (t) => {
  const w = await setup(t)
  const mainId = await ensureMain(w)
  const mainBefore = await mainSnapshot(w, mainId)
  assert.deepEqual(await w.call('s05BoardReady'), { ok: true }, 'harness: board queue open + source view')
  const { taskId, sessionId, briefMark } = await createTask(w, 'pending')
  assert.ok(sessionId.startsWith(S.taskSessionPrefix), 'harness: an ordinary task Session id: ' + sessionId)
  const header = await w.call('header', { sessionId })
  assert.equal(header?.agentPreset, S.taskPreset, 'task Session runs the task preset')
  assert.equal(header?.parentSession, undefined, 'no parent session')
  assert.equal(Boolean(await w.call('idle', { sessionId })), true, 'precondition: brief turn ended and Agent idle')
  const briefBefore = briefAdmissions(await logOf(w, sessionId), taskId)[0]
  assert.ok(briefBefore, 'precondition: brief admitted in history')

  // Hold a task turn so the due item queued now stays pending until the hard stop.
  const manualMark = marker('manual-turn')
  await w.call('startTurn', { sessionId, holdAt: 1, text: manualMark })
  await waitFor(async () => (await w.call('held', { sessionId })) === true, 'the task turn is held at the model request')
  const wakeKey = marker('pending-wake')
  assert.deepEqual(await w.call('s05EnqueueForTask', { taskId, events: boardEvent(wakeKey) }), { ok: true }, 'board queues the due fact on the bound task lane')
  const queued = await waitFor(async () => {
    const state = await w.call('s05QueueState')
    const record = (state?.pending ?? []).find((entry) => entry.key === wakeKey)
    return record ? { state, record } : undefined
  }, 'the due fact is durably pending for the task lane')
  assert.deepEqual(queued.record.target, { kind: 'task', sessionId }, 'record addresses the task\'s own Session, never main: ' + json(queued.record.target))
  assert.deepEqual(queued.record.delivery, { taskId, generation: 1 }, 'record stamped with the task delivery identity')
  assert.equal(userMessagesWith(await logOf(w, sessionId), wakeKey).length, 0, 'precondition: the pending item was not admitted before the stop')
  assert.equal(userMessagesWith(await logOf(w, mainId), wakeKey).length, 0, 'precondition: main never saw the item')

  // Hard stop and a fresh process over the same home; the board restores its committed binding and source view.
  await w.hardRestart()
  assert.deepEqual(await w.call('s05BoardReady'), { ok: true }, 'board source ready after restart')
  assert.deepEqual(await w.call('s05RestorePort', { sessions: { [taskId]: sessionId }, open: { [taskId]: true }, generation: { [taskId]: 1 } }), { ok: true }, 'harness: committed board binding restored')

  await waitLog(w, sessionId, (events) => {
    const admitted = userMessagesWith(events, wakeKey)
    return admitted.length === 1 && turnEndsAfter(events, admitted[0].seq).length >= 1
  }, 'the pending item reached the resumed task Session and its turn completed')
  await waitFor(() => w.call('idle', { sessionId }), 'task Agent idle after delivery')
  await sleep(S.budget.quietMs)
  const events = await logOf(w, sessionId)
  assert.equal(userMessagesWith(events, wakeKey).length, 1, 'pending item admitted exactly once: ' + json(userMessagesWith(events, wakeKey).map((event) => event.data?.id)))
  const wakeEvent = userMessagesWith(events, wakeKey)[0]
  assert.equal(wakeItemsOf(wakeEvent).some((item) => item.key === wakeKey), true, 'admitted message is the queue composite carrying the item')

  // The first brief remains exactly once, unchanged, and is never resent on resumption.
  const briefsAfter = briefAdmissions(events, taskId)
  assert.equal(briefsAfter.length, 1, 'exactly one fb_brief_<taskId> in history after restart')
  assert.equal(briefsAfter[0].seq, briefBefore.seq, 'the same admitted brief event, no second brief appended')
  assert.equal(textOf(briefsAfter[0].data.content), textOf(briefBefore.data.content), 'brief content unchanged')

  // The resumed Session is the original one and its first turn after restart shows brief once and the item once.
  // model.requests is per process, so the fresh process's requests start at 0.
  const requestsAfter = await requestsOf(w, sessionId)
  assert.ok(requestsAfter.length >= 1, 'the resumed task Session ran the model')
  for (const [index, request] of requestsAfter.entries()) {
    assert.equal(countIn(request.texts, briefMark), 1, 'request ' + index + ': brief appears once (never resent)')
    assert.equal(countIn(request.texts, wakeKey), 1, 'request ' + index + ': pending item appears once (never duplicated)')
  }
  const live = await liveSessions(w)
  assert.ok(live.includes(sessionId), 'the original task Session is the live Agent: ' + json(live))
  assert.ok(!live.includes(mainId), 'task delivery never activated main: ' + json(live))
  const persisted = await w.call('s05PersistedSessions')
  const taskSessions = persisted.filter((session) => session.agentPreset === S.taskPreset)
  assert.deepEqual(taskSessions.map((session) => session.id), [sessionId], 'no replacement task Session was created: ' + json(persisted))
  assert.equal((await w.call('header', { sessionId }))?.id, sessionId, 'same Session id persisted')
  const queueAfter = await w.call('s05QueueState')
  assertOnlyTaskRecords(queueAfter, wakeKey, sessionId, 'after delivery')
  await assertMainUntouched(w, mainId, mainBefore, 'S05-C1')

  // Another restart over the same home adds nothing (a fresh process starts with no model request).
  await w.hardRestart()
  assert.deepEqual(await w.call('s05BoardReady'), { ok: true })
  assert.deepEqual(await w.call('s05RestorePort', { sessions: { [taskId]: sessionId }, open: { [taskId]: true }, generation: { [taskId]: 1 } }), { ok: true })
  await sleep(S.budget.quietMs)
  const finalEvents = await logOf(w, sessionId)
  assert.equal(userMessagesWith(finalEvents, wakeKey).length, 1, 'a later restart sends the pending item no second time')
  assert.equal(briefAdmissionCount(finalEvents, taskId), 1, 'a later restart never resends the brief')
  assert.equal((await requestsOf(w, sessionId)).length, 0, 'a later restart adds no model request')
  assert.ok(!(await liveSessions(w)).includes(mainId), 'main still not activated after the later restart')
  await assertMainUntouched(w, mainId, mainBefore, 'S05-C1 after later restart')
})

test('S05-C2 an admitted task wake with no durable model progress continues on restart with the queue resume input, never resending the original wake; main untouched; later restart adds nothing', TEST_OPTIONS, async (t) => {
  const w = await setup(t)
  const mainId = await ensureMain(w)
  const mainBefore = await mainSnapshot(w, mainId)
  assert.deepEqual(await w.call('s05BoardReady'), { ok: true })
  const { taskId, sessionId, briefMark } = await createTask(w, 'continuation')

  // The next model request of the task is held open: the wake is admitted in history, but the model never runs.
  assert.equal(await w.call('s05HoldNextRequest', { sessionId }), true)
  const wakeKey = marker('admitted-no-progress')
  assert.deepEqual(await w.call('s05EnqueueForTask', { taskId, events: boardEvent(wakeKey) }), { ok: true })
  const admitted = await waitLog(w, sessionId, (events) => userMessagesWith(events, wakeKey).length === 1, 'the wake was admitted in the task Session history')
  const admission = userMessagesWith(admitted, wakeKey)[0]
  const wakeMessageId = admission.data?.id
  assert.equal(typeof wakeMessageId, 'string', 'admitted wake has a composite message id')
  await waitFor(async () => {
    const state = await w.call('s05QueueState')
    return (state?.awaitingRequests ?? []).some((entry) => entry.request?.messageId === wakeMessageId
      && entry.target?.kind === 'task' && entry.target.sessionId === sessionId)
  }, 'the queue recorded the admitted step awaiting continuation')
  const atCrash = await logOf(w, sessionId)
  assert.deepEqual(assistantProgressAfter(atCrash, admission.seq), [], 'precondition: no assistant/message, assistant/attempt or live turn/end after admission')
  assert.equal(userMessagesWith(atCrash, wakeKey).length, 1, 'precondition: exactly one admitted original wake message')
  assert.equal((await requestsOf(w, sessionId)).some((request) => request.texts.includes(wakeKey)), false, 'precondition: the model never saw the wake before the stop')

  await w.hardRestart()
  assert.deepEqual(await w.call('s05BoardReady'), { ok: true })
  assert.deepEqual(await w.call('s05RestorePort', { sessions: { [taskId]: sessionId }, open: { [taskId]: true }, generation: { [taskId]: 1 } }), { ok: true })

  const resumeId = S.resumePrefix + wakeMessageId
  const resumed = await waitLog(w, sessionId, (events) => {
    const input = events.find((event) => event.type === S.userMessage && event.data?.id === resumeId)
    return input !== undefined && turnEndsAfter(events, input.seq).length >= 1
  }, 'the queue continuation/resume input was admitted and its turn completed')
  await waitFor(() => w.call('idle', { sessionId }), 'task Agent idle after the continuation')
  await sleep(S.budget.quietMs)
  const finalEvents = await logOf(w, sessionId)

  // The original wake body was never sent again: its id and its marker each occur once in history.
  assert.equal(finalEvents.filter((event) => event.type === S.userMessage && event.data?.id === wakeMessageId).length, 1, 'the original wake message id appears exactly once in history')
  assert.equal(userMessagesWith(finalEvents, wakeKey).length, 1, 'the original wake body appears exactly once in history')
  assert.equal(briefAdmissionCount(finalEvents, taskId), 1, 'the first brief remains once in history')
  // The continuation is a new queue input carrying the resume instruction, not a copy of the original wake.
  const resumes = finalEvents.filter((event) => event.type === S.userMessage && event.data?.id === resumeId)
  assert.equal(resumes.length, 1, 'exactly one queue continuation/resume input admitted')
  assert.equal(textOf(resumes[0].data.content), S.resumeText, 'continuation carries the resume instruction: ' + json(textOf(resumes[0].data.content)))
  assert.equal(textOf(resumes[0].data.content).includes(wakeKey), false, 'continuation input does not resend the original wake body')

  // The model request after restart continues the original request context: brief once, wake once, resume instruction once.
  // model.requests is per process, so the fresh process's requests start at 0.
  const requestsAfter = await requestsOf(w, sessionId)
  assert.ok(requestsAfter.length >= 1, 'the resumed Session executed the model after restart')
  for (const [index, request] of requestsAfter.entries()) {
    assert.equal(countIn(request.texts, briefMark), 1, 'request ' + index + ': brief once')
    assert.equal(countIn(request.texts, wakeKey), 1, 'request ' + index + ': original wake context once, not resent')
    assert.equal(countIn(request.texts, S.resumeText), 1, 'request ' + index + ': resume instruction once')
  }
  assert.ok(resumed.some((event) => event.type === S.userMessage && event.data?.id === resumeId), 'continuation event observed')

  const live = await liveSessions(w)
  assert.ok(live.includes(sessionId), 'original task Session resumed')
  assert.ok(!live.includes(mainId), 'main was not activated by the task continuation')
  const taskSessions = (await w.call('s05PersistedSessions')).filter((session) => session.agentPreset === S.taskPreset)
  assert.deepEqual(taskSessions.map((session) => session.id), [sessionId], 'no replacement task Session was created')
  await assertMainUntouched(w, mainId, mainBefore, 'S05-C2')
  await waitFor(async () => !(await w.call('s05QueueState'))?.awaitingRequests?.some((entry) => entry.request?.messageId === wakeMessageId), 'the continuation request is finished after durable model progress')

  // A later restart adds no input or request (a fresh process starts with no model request).
  await w.hardRestart()
  assert.deepEqual(await w.call('s05BoardReady'), { ok: true })
  assert.deepEqual(await w.call('s05RestorePort', { sessions: { [taskId]: sessionId }, open: { [taskId]: true }, generation: { [taskId]: 1 } }), { ok: true })
  await sleep(S.budget.quietMs)
  const later = await logOf(w, sessionId)
  assert.equal(userMessagesWith(later, wakeKey).length, 1, 'later restart does not resend the original wake')
  assert.equal(later.filter((event) => event.type === S.userMessage && event.data?.id === resumeId).length, 1, 'later restart does not resend the continuation')
  assert.equal(briefAdmissionCount(later, taskId), 1, 'later restart does not resend the brief')
  assert.equal((await requestsOf(w, sessionId)).length, 0, 'later restart starts no new model request')
  const laterLive = await liveSessions(w)
  assert.ok(!laterLive.includes(mainId), 'main not activated on the later restart')
  assert.ok(!laterLive.includes(sessionId), 'the cold task is not resumed without work')
  await assertMainUntouched(w, mainId, mainBefore, 'S05-C2 after later restart')
})
