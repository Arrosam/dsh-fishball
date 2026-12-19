// Re-audit fix D: bounded pending.notifications FIFO refuses overflow with pending-full instead of dropping the oldest.
import assert from 'node:assert/strict'
import { createHash } from 'node:crypto'
import { test } from 'node:test'
import { WATCH_LIMITS } from '../src/watch/constants.js'
import { WATCH_FINISH_REFUSAL } from '../src/watch/finish-contract.js'
import {
  activeWatch, clone, coordinatorHarness, foundResult, makeWatchInput, ok, pendingReportIds, SCHEDULED_AT,
} from './watch-reaudit-fix-helpers.mjs'

const LIMIT = WATCH_LIMITS.pendingNotifications

function seedQueue(h, taskId, count, template) {
  const queue = []
  for (let index = 0; index < count; index += 1) {
    const reportId = h.newId('wn_')
    const intent = clone(template)
    intent.reportId = reportId
    intent.fingerprint = 'sha256:' + createHash('sha256').update('reaudit-seed-' + index).digest('hex')
    intent.runId = 'wr_seed_' + index
    intent.at = template.at + index
    if (intent.event) {
      intent.event = clone(intent.event)
      intent.event.key = reportId
      intent.event.payloadRef = { ...(intent.event.payloadRef ?? {}), reportId }
    }
    queue.push(intent)
  }
  return h.seedDocChange((doc) => ({
    ...doc,
    tasks: doc.tasks.map((task) => (task.id === taskId
      ? { ...task, watch: { ...task.watch, pending: { ...(task.watch.pending ?? {}), notifications: queue } } }
      : task)),
  })).then(() => queue)
}

async function queuedWatch(t, { seed = LIMIT } = {}) {
  const attempts = []
  let accept = 0
  const enqueueForProject = async (projectId, events, taskId) => {
    attempts.push({ projectId, events: clone(events), taskId })
    if (accept <= 0) throw new Error('queue unavailable')
    accept -= 1
  }
  const h = await coordinatorHarness(t, { coordinatorOptions: { enqueueForProject } })
  const a = await activeWatch(h, { input: makeWatchInput({ stop: { notAfter: { date: '2026-12-31' } } }) })
  const firstAck = await h.coordinator.finish(a.request(foundResult({
    evidence: 'message-id:<reaudit-seed@example>', excerpt: 'Seed pending report excerpt',
  })))
  ok(firstAck, 'precondition: first found finish with failing enqueue')
  assert.equal(firstAck.outcome, 'found')
  const firstWatch = h.watch(a.taskId)
  const template = clone(firstWatch.pending.notifications[0])
  assert.ok(template?.event, 'precondition: real stored pending intent carries event snapshot')
  const queue = seed === 1 ? [template] : await seedQueue(h, a.taskId, seed, template)
  return { h, a, attempts, template, seededQueue: queue, setAccept: (value) => { accept = value }, runCount: () => h.watch(a.taskId).runs.length }
}

function newOccurrenceRequest(a, occurrenceAt, messageId, sessionId, evidence, excerpt) {
  return a.request(foundResult({ evidence, excerpt }), { occurrenceAt, messageId, sessionId })
}

test('D1 pending queue at limit=100: new found finish refuses pending-full, keeps all 100 oldest-first, records no run/notification; after one clears, next finish succeeds', async (t) => {
  assert.equal(LIMIT, 100)
  assert.equal(WATCH_FINISH_REFUSAL.pendingFull, 'pending-full')
  const { h, a, attempts, seededQueue, setAccept, runCount } = await queuedWatch(t)
  const watchAtLimit = h.watch(a.taskId)
  assert.equal(watchAtLimit.pending.notifications.length, LIMIT)
  const beforeIds = pendingReportIds(watchAtLimit)
  assert.deepEqual(beforeIds, seededQueue.map((intent) => intent.reportId))
  const beforeRuns = runCount()
  const beforeNotified = clone(watchAtLimit.notified)
  const beforeAttempts = attempts.length

  const occurrence = '2026-12-24T23:00:00.000Z'
  h.setClock(Date.parse(occurrence) + 10_000)
  h.setHistory({ records: [{ scheduledAt: occurrence, deliveredAt: '2026-12-24T23:00:05.000Z', messageId: 'msg-overflow', targetSessionId: 'sess-overflow' }] })
  const refused = await h.coordinator.finish(newOccurrenceRequest(
    a, occurrence, 'msg-overflow', 'sess-overflow', 'message-id:<overflow@example>', 'Overflow report excerpt',
  ))
  assert.equal(refused.ok, false, 'overflow finish refused: ' + JSON.stringify(refused))
  assert.equal(refused.code, 'pending-full')
  assert.equal(refused.code, WATCH_FINISH_REFUSAL.pendingFull)
  assert.equal(refused.retryable, true, 'pending-full is retryable')
  const afterOverflow = h.watch(a.taskId)
  assert.equal(afterOverflow.pending.notifications.length, LIMIT, 'queue still holds exactly the configured limit')
  assert.deepEqual(afterOverflow.pending.notifications, seededQueue, 'queue intents are unchanged (all 100, same FIFO order)')
  assert.deepEqual(pendingReportIds(afterOverflow), beforeIds, 'oldest reportId remains at the head')
  assert.equal(afterOverflow.runs.length, beforeRuns, 'refused finish records no new run')
  assert.deepEqual(afterOverflow.notified, beforeNotified, 'refused finish records no notified entry')
  assert.equal(attempts.length, beforeAttempts, 'refused finish does not attempt to enqueue a notification')
  assert.equal(afterOverflow.runs.some((run) => run.reply?.excerpt === 'Overflow report excerpt'), false)

  // Deliver exactly one queued intent, freeing one FIFO slot, then a new found finish is accepted.
  setAccept(1)
  h.setHistory({ records: [] })
  const attemptsBeforeDrain = attempts.length
  const drained = await h.coordinator.reconcile()
  ok(drained, 'reconcile delivers one queued intent')
  const afterOne = h.watch(a.taskId)
  assert.equal(afterOne.pending.notifications.length, LIMIT - 1, 'one queued intent delivered and cleared')
  assert.deepEqual(pendingReportIds(afterOne), beforeIds.slice(1), 'remaining intents retain FIFO order')
  assert.deepEqual(attempts[attemptsBeforeDrain].events.map((event) => event.key), [beforeIds[0]], 'the oldest report was the one delivered')
  assert.equal(afterOne.notified.length, 1)
  assert.equal(afterOne.notified[0].fingerprint, seededQueue[0].fingerprint)

  const nextOccurrence = '2026-12-24T23:30:00.000Z'
  h.setClock(Date.parse(nextOccurrence) + 10_000)
  h.setHistory({ records: [{ scheduledAt: nextOccurrence, deliveredAt: '2026-12-24T23:30:05.000Z', messageId: 'msg-after-room', targetSessionId: 'sess-after-room' }] })
  const accepted = await h.coordinator.finish(newOccurrenceRequest(
    a, nextOccurrence, 'msg-after-room', 'sess-after-room', 'message-id:<after-room@example>', 'Accepted after room excerpt',
  ))
  ok(accepted, 'found finish accepted when queue has room')
  assert.equal(accepted.outcome, 'found')
  const afterNext = h.watch(a.taskId)
  assert.equal(afterNext.pending.notifications.length, LIMIT, 'queue back at the limit')
  const nextIds = pendingReportIds(afterNext)
  assert.deepEqual(nextIds.slice(0, LIMIT - 1), beforeIds.slice(1), 'earlier remaining intents keep FIFO order')
  assert.equal(nextIds.length, LIMIT)
  assert.equal(nextIds.at(-1).startsWith('wn_'), true)
  assert.equal(afterNext.runs.length, beforeRuns + 1, 'accepted finish records its run')
  assert.ok(afterNext.runs.some((run) => run.reply?.excerpt === 'Accepted after room excerpt'))
})

test('D2 pending queue with room (99 queued): a non-duplicate found finish is accepted and appends its intent at the tail', async (t) => {
  const { h, a, seededQueue, runCount } = await queuedWatch(t, { seed: LIMIT - 1 })
  const beforeIds = pendingReportIds(h.watch(a.taskId))
  assert.equal(beforeIds.length, LIMIT - 1)
  const beforeRuns = runCount()
  const occurrence = '2026-12-24T23:00:00.000Z'
  h.setClock(Date.parse(occurrence) + 10_000)
  h.setHistory({ records: [{ scheduledAt: occurrence, deliveredAt: '2026-12-24T23:00:05.000Z', messageId: 'msg-room', targetSessionId: 'sess-room' }] })
  const ack = await h.coordinator.finish(newOccurrenceRequest(
    a, occurrence, 'msg-room', 'sess-room', 'message-id:<room@example>', 'Normal room report excerpt',
  ))
  ok(ack, 'found finish with room')
  assert.equal(ack.outcome, 'found')
  const watch = h.watch(a.taskId)
  assert.equal(watch.pending.notifications.length, LIMIT)
  const ids = pendingReportIds(watch)
  assert.deepEqual(ids.slice(0, LIMIT - 1), seededQueue.map((intent) => intent.reportId), 'existing FIFO intents preserved oldest-first')
  assert.equal(ids.at(-1).startsWith('wn_'), true)
  assert.notEqual(ids.at(-1), beforeIds.at(-1), 'new intent appended at tail')
  assert.equal(watch.runs.length, beforeRuns + 1, 'new run recorded')
  assert.ok(watch.runs.some((run) => run.reply?.excerpt === 'Normal room report excerpt'))
  assert.equal(watch.pending.notifications.at(-1).event.payloadRef.reportId, ids.at(-1), 'new intent event matches its reportId')
})
