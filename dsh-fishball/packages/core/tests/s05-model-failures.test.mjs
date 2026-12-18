/**
 * S05 (restart a task's own lane) — repeated task model failures, advancing time and a bystander task with an unresolved
 * feedback block must never add main wakeups/turns or stop task-lane delivery; fishball-core only.
 * Derived from the split task's requirements; core's src is a black box. World: ./s05/fixture.mjs (real booted DSH 0.3,
 * taskboard row disabled, task port a preset stand-in, real task Sessions/logs and scripted model, hard restarts).
 *
 * Requirements restated (core-observable part):
 * - Repeated model failures on a task lane while the clock advances (across core's activation retry window) add no main
 *   todos, turns or requests; waiting for each task turn/end and for the lane to settle must not time out.
 * - Another task that keeps an unresolved feedback block (the board therefore does not nudge it) is never woken here and
 *   main stays untouched; no scanner, poll or failure threshold abandons the task lane: after several consecutive failed
 *   turns a further board fact for that task is still delivered once and runs, never routed to main.
 */
import assert from 'node:assert/strict'
import { setTimeout as sleep } from 'node:timers/promises'
import { test } from 'node:test'
import {
  S, TEST_OPTIONS, assertMainUntouched, boardEvent, briefAdmissionCount, countIn, createTask, ensureMain, json,
  liveSessions, logOf, mainSnapshot, marker, ordinaryUsers, requestsOf, setup, userMessagesWith, waitLog,
} from './s05/fixture.mjs'

const FAILURES = 4
/** Harness wait past the wake driver's documented activation retry interval (5 s): lets any retry/poll surface. */
const RETRY_WINDOW_MS = 5_500
const FAILURE_GAP_MS = 200

test('S05-F repeated task model failures across the retry window add no main wakeups/turns and never suppress or duplicate the task lane; a bystander with an unresolved feedback block stays untouched', TEST_OPTIONS, async (t) => {
  const w = await setup(t)
  const mainId = await ensureMain(w)
  const mainBefore = await mainSnapshot(w, mainId)
  assert.deepEqual(await w.call('s05BoardReady'), { ok: true })
  const failing = await createTask(w, 'failing')
  const bystander = await createTask(w, 'feedback-blocked')
  const bystanderEventsBefore = await logOf(w, bystander.sessionId)

  // Restart cold: both tasks are unattended; the board's own document keeps the bystander's feedback block unresolved, so
  // the board never queues a recovery fact for it. Core's port still names its binding (blocked is an open task).
  await w.hardRestart()
  assert.deepEqual(await w.call('s05BoardReady'), { ok: true })
  assert.deepEqual(await w.call('s05RestorePort', {
    sessions: { [failing.taskId]: failing.sessionId, [bystander.taskId]: bystander.sessionId },
    open: { [failing.taskId]: true, [bystander.taskId]: true },
    generation: { [failing.taskId]: 1, [bystander.taskId]: 1 },
  }), { ok: true })
  // model.requests is per process: snapshot the fresh process's bystander request count before any fact.
  const bystanderRequestsBefore = (await requestsOf(w, bystander.sessionId)).length
  assert.equal(bystanderRequestsBefore, 0, 'precondition: fresh process has no bystander request yet')
  const coldLive = await liveSessions(w)
  assert.ok(!coldLive.includes(mainId) && !coldLive.includes(failing.sessionId) && !coldLive.includes(bystander.sessionId), 'nothing is live after the restart before a board fact: ' + json(coldLive))

  // Every wake turn of the failing task ends in a model error.
  assert.equal(await w.call('queue', { sessionId: failing.sessionId, scripts: Array.from({ length: FAILURES }, () => [{ fail: S.error.modelFailure }]) }), true)

  const startAt = await w.call('now')
  const failureKeys = []
  for (let i = 0; i < FAILURES; i += 1) {
    const key = marker('failure-' + i)
    failureKeys.push(key)
    assert.deepEqual(await w.call('s05EnqueueForTask', { taskId: failing.taskId, events: boardEvent(key) }), { ok: true }, 'fact ' + i + ' queued for the task lane')
    await waitLog(w, failing.sessionId, (events) => {
      const admitted = userMessagesWith(events, key)
      return admitted.length === 1 && events.some((event) => event.type === S.turnEnd && event.seq > admitted[0].seq)
    }, 'failure turn ' + i + ' admitted and ended on the task lane (waiting must not time out)')
    assert.equal(Boolean(await w.call('idle', { sessionId: failing.sessionId })), true, 'failure turn ' + i + ': Agent idle again')
    await assertMainUntouched(w, mainId, mainBefore, 'S05-F during failure ' + i)
    await sleep(FAILURE_GAP_MS)
  }
  const afterFailures = await logOf(w, failing.sessionId)
  for (const key of failureKeys) assert.equal(userMessagesWith(afterFailures, key).length, 1, 'failed fact ' + key + ' admitted exactly once')
  assert.equal(briefAdmissionCount(afterFailures, failing.taskId), 1, 'brief still once after repeated failures')

  // Advance across the retry window: no scanner/poll may start main work or resend a failed fact.
  await sleep(RETRY_WINDOW_MS)
  const settledEvents = await logOf(w, failing.sessionId)
  for (const key of failureKeys) assert.equal(userMessagesWith(settledEvents, key).length, 1, 'after the retry window ' + key + ' is still admitted once')
  assert.equal(ordinaryUsers(settledEvents).length, 1 + FAILURES, 'no unsolicited extra input after the failures: ' + json(ordinaryUsers(settledEvents).map((event) => event.data?.id)))
  assert.deepEqual((await requestsOf(w, failing.sessionId)).filter((request) => request.texts.includes(S.resumeText)), [], 'no continuation input was invented for a failed turn')
  const queueAfterFailures = await w.call('s05QueueState')
  assert.deepEqual((queueAfterFailures?.pending ?? []).filter((record) => failureKeys.includes(record.key)), [], 'no failed fact is still pending')
  assert.deepEqual((queueAfterFailures?.awaitingRequests ?? []).filter((entry) => entry.target?.sessionId === failing.sessionId), [], 'no continuation remains awaited after the failed turns ended')
  await assertMainUntouched(w, mainId, mainBefore, 'S05-F after retry window')
  const liveDuringFailures = await liveSessions(w)
  assert.ok(liveDuringFailures.includes(failing.sessionId), 'the task Agent remains live')
  assert.ok(!liveDuringFailures.includes(mainId), 'main was never activated during repeated task failures')
  assert.ok(!liveDuringFailures.includes(bystander.sessionId), 'the bystander task was never resumed')

  // No failure threshold/timeout gives up the lane: a further board fact is still delivered and runs.
  const finalKey = marker('after-repeated-failures')
  assert.deepEqual(await w.call('s05EnqueueForTask', { taskId: failing.taskId, events: boardEvent(finalKey) }), { ok: true })
  await waitLog(w, failing.sessionId, (events) => {
    const admitted = userMessagesWith(events, finalKey)
    return admitted.length === 1 && events.some((event) => event.type === S.turnEnd && event.seq > admitted[0].seq)
  }, 'the task lane still accepts and runs a fact after repeated model failures')
  assert.equal(Boolean(await w.call('idle', { sessionId: failing.sessionId })), true, 'Agent idle after the post-failure fact')
  const endAt = await w.call('now')
  assert.ok(endAt - startAt >= RETRY_WINDOW_MS, 'the cases advanced the real clock across the retry window: ' + json({ startAt, endAt }))

  await sleep(S.budget.quietMs)
  const finalEvents = await logOf(w, failing.sessionId)
  assert.equal(userMessagesWith(finalEvents, finalKey).length, 1, 'post-failure fact admitted exactly once')
  assert.equal(briefAdmissionCount(finalEvents, failing.taskId), 1, 'brief remains once')
  assert.equal(ordinaryUsers(finalEvents).length, 2 + FAILURES, 'only the brief, the failed facts and the one post-failure fact: ' + json(ordinaryUsers(finalEvents).map((event) => event.data?.id)))
  const finalRequests = await requestsOf(w, failing.sessionId)
  const lastRequest = finalRequests.at(-1)
  assert.ok(lastRequest, 'the post-failure fact ran the model')
  assert.equal(countIn(lastRequest.texts, finalKey), 1, 'post-failure request carries its fact once')
  assert.equal(countIn(lastRequest.texts, failing.briefMark), 1, 'post-failure request still carries the brief once')
  for (const key of failureKeys) assert.equal(countIn(lastRequest.texts, key), 1, 'post-failure request carries earlier failed fact ' + key + ' once, never duplicated')

  // Main and the feedback-blocked bystander stayed untouched; the task lane kept its own Session.
  const bystanderEventsAfter = await logOf(w, bystander.sessionId)
  assert.equal(ordinaryUsers(bystanderEventsAfter).length, ordinaryUsers(bystanderEventsBefore).length, 'bystander had no new input')
  assert.equal(briefAdmissionCount(bystanderEventsAfter, bystander.taskId), 1, 'bystander brief once')
  assert.equal((await requestsOf(w, bystander.sessionId)).length, bystanderRequestsBefore, 'bystander ran no new request')
  const finalLive = await liveSessions(w)
  assert.ok(finalLive.includes(failing.sessionId), 'failing task Session is live')
  assert.ok(!finalLive.includes(mainId), 'main is still not live')
  assert.ok(!finalLive.includes(bystander.sessionId), 'bystander is still cold')
  const taskSessions = (await w.call('s05PersistedSessions')).filter((session) => session.agentPreset === S.taskPreset)
  assert.deepEqual(taskSessions.map((session) => session.id).sort(), [failing.sessionId, bystander.sessionId].sort(), 'no replacement task Session was created')
  await assertMainUntouched(w, mainId, mainBefore, 'S05-F final')
})
