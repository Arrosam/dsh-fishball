// WATCH-FIX3 direct regression: duplicate/overlap checks precede pending-full backpressure in the
// notification finish path, so a full pending queue never turns an already-notified/duplicate or
// overlapping reply into a pending-full refusal.
// Expectations come from docs/design/watch-redesign/AUDIT-REAUDIT2.md (commit 046706e24), not the fix.
import assert from 'node:assert/strict'
import { createHash } from 'node:crypto'
import { test } from 'node:test'
import { WATCH_LIMITS } from '../src/watch/constants.js'
import { fingerprintReply } from '../src/watch/dedupe.js'
import {
  activeWatch, clone, coordinatorHarness, foundResult, makeWatchInput, ok, pendingReportIds, NOW,
} from './watch-reaudit-fix-helpers.mjs'
import { SOURCE, recordsFor } from './watch-fix3-helpers.mjs'

const LIMIT = WATCH_LIMITS.pendingNotifications
const DUP_RECORD = Object.freeze({
  message_id: 'msg-dup',
  thread_id: 'thread-dup',
  provider_message_id: 'alt-dup',
  subject: 'Re: Offsite venue options',
  from: 'Mia Chen <mia@example.com>',
  date: '2026-12-19T08:12:00.000Z',
  conversation: 'Re: Offsite venue options',
})
const DUP_REPLY = Object.freeze({
  source: SOURCE,
  conversation: 'Re: Offsite venue options',
  sender: 'Mia Chen <mia@example.com>',
  receivedAt: '2026-12-19T08:12:00.000Z',
  excerpt: 'Duplicate reply excerpt',
  evidence: 'message id: msg-dup',
})
const DUP_FINGERPRINT = fingerprintReply(DUP_REPLY, 'msg-dup')

function seedIntent(template, index, overrides = {}) {
  const intent = clone(template)
  intent.reportId = overrides.reportId ?? 'wn_fix3_seed_' + index
  intent.fingerprint = overrides.fingerprint
    ?? 'sha256:' + createHash('sha256').update('watch-fix3-queue-seed-' + index).digest('hex')
  intent.runId = overrides.runId ?? 'wr_fix3_seed_' + index
  intent.at = (template.at ?? NOW) + index
  if (intent.event) {
    intent.event = clone(intent.event)
    intent.event.key = intent.reportId
    intent.event.payloadRef = { ...(intent.event.payloadRef ?? {}), reportId: intent.reportId }
  }
  return intent
}

/** Create a real pending-intent template, then fill the persisted queue to the configured limit. */
async function fullQueueHarness(t, { queueFingerprint, notifiedFingerprint } = {}) {
  let failEnqueue = true
  const h = await coordinatorHarness(t, { enqueueFailAt: () => failEnqueue })
  const a = await activeWatch(h, {
    input: makeWatchInput({ stop: { notAfter: { date: '2026-12-31' } } }),
  })
  h.setClock(Date.parse('2026-12-24T20:01:00.000Z'))
  const seedReply = {
    source: SOURCE,
    conversation: 'Seed thread for queued report',
    sender: 'Seed Sender <seed@example.com>',
    receivedAt: '2026-12-19T07:00:00.000Z',
    excerpt: 'Seed queued report excerpt',
    evidence: 'Seen in the source',
  }
  const seedAck = await h.coordinator.finish(a.request(foundResult(seedReply)))
  ok(seedAck, 'precondition: seed found finish queues a real pending intent while enqueue fails')
  assert.equal(seedAck.outcome, 'found')
  const seededWatch = h.watch(a.taskId)
  assert.equal(pendingReportIds(seededWatch).length, 1, 'precondition: one pending intent exists')
  const template = clone(seededWatch.pending.notifications[0])
  assert.ok(template?.event, 'precondition: real pending intent carries an immutable event snapshot')
  const queue = []
  for (let index = 0; index < LIMIT; index += 1) {
    const overrides = index === 0 && queueFingerprint !== undefined
      ? { fingerprint: queueFingerprint, reportId: 'wn_fix3_duplicate_pending' }
      : {}
    queue.push(seedIntent(template, index, overrides))
  }
  await h.seedDocChange((doc) => ({
    ...doc,
    tasks: doc.tasks.map((task) => (task.id === a.taskId
      ? {
        ...task,
        watch: {
          ...task.watch,
          ...(notifiedFingerprint === undefined ? {} : { notified: [{ fingerprint: notifiedFingerprint, runId: 'wr_fix3_prior', at: NOW }] }),
          pending: { ...(task.watch.pending ?? {}), notifications: queue },
        },
      }
      : task)),
  }))
  assert.equal(h.watch(a.taskId).pending.notifications.length, LIMIT, 'precondition: pending queue is at the limit')
  return { h, a, template, queue, setFailEnqueue: (value) => { failEnqueue = value } }
}

function duplicateReceipt(occurrenceAt) {
  return {
    scheduledAt: occurrenceAt,
    deliveredAt: '2026-12-24T22:00:05.000Z',
    messageId: 'msg-schedule-dup',
    targetSessionId: 'sess-schedule-dup',
  }
}

test('FIX3-Q1 full queue + already-notified fingerprint: finish records duplicate outcome, not pending-full', async (t) => {
  const { h, a } = await fullQueueHarness(t, { notifiedFingerprint: DUP_FINGERPRINT })
  const dupOcc = '2026-12-24T22:00:00.000Z'
  h.setHistory({ records: [a.receipt, duplicateReceipt(dupOcc)] })
  h.setClock(Date.parse('2026-12-24T22:01:00.000Z'))
  const before = h.watch(a.taskId)
  assert.equal(before.notified.some((entry) => entry.fingerprint === DUP_FINGERPRINT), true, 'precondition: fingerprint already notified')
  const beforeIds = pendingReportIds(before)
  const beforeRuns = before.runs.length
  const ack = await h.coordinator.finish({
    ...a.request(foundResult(DUP_REPLY), { occurrenceAt: dupOcc, messageId: 'msg-schedule-dup', sessionId: 'sess-schedule-dup' }),
    providerRecords: recordsFor([DUP_RECORD]),
  })
  ok(ack, 'already-notified duplicate at full queue must not be refused pending-full: ' + JSON.stringify(ack))
  assert.notEqual(ack.code, 'pending-full', 'duplicate outcome must win over backpressure')
  assert.equal(ack.outcome, 'duplicate', 'already-notified fingerprint records duplicate outcome: ' + JSON.stringify(ack))
  const after = h.watch(a.taskId)
  assert.equal(after.pending.notifications.length, LIMIT, 'queue stays at the limit with no extra intent')
  assert.deepEqual(pendingReportIds(after), beforeIds, 'queued intents unchanged')
  assert.equal(after.runs.length, beforeRuns + 1, 'duplicate outcome run recorded')
  const run = after.runs.find((item) => item.occurrenceAt === Date.parse(dupOcc))
  assert.ok(run, 'duplicate run exists: ' + JSON.stringify(after.runs))
  assert.equal(run.state, 'succeeded')
  assert.equal(run.outcome, 'duplicate')
  assert.equal(run.reason, 'duplicate')
  assert.equal(run.reply?.fingerprint, DUP_FINGERPRINT, 'duplicate run carries the already-notified fingerprint')
  assert.deepEqual(after.notified, before.notified, 'notified ledger unchanged')
  assert.equal(h.delivered.length, 0, 'no report delivered for duplicate')
  assert.equal(pendingReportIds(after).includes(after.runs.at(-1)?.runId), false, 'no intent references the duplicate run')
})

test('FIX3-Q2 full queue + pending fingerprint duplicate: finish records duplicate outcome, not pending-full', async (t) => {
  const { h, a } = await fullQueueHarness(t, { queueFingerprint: DUP_FINGERPRINT })
  const dupOcc = '2026-12-24T22:00:00.000Z'
  h.setHistory({ records: [a.receipt, duplicateReceipt(dupOcc)] })
  h.setClock(Date.parse('2026-12-24T22:01:00.000Z'))
  const before = h.watch(a.taskId)
  assert.equal(before.pending.notifications.some((intent) => intent.fingerprint === DUP_FINGERPRINT), true, 'precondition: fingerprint already queued pending')
  const beforeIds = pendingReportIds(before)
  const beforeRuns = before.runs.length
  const ack = await h.coordinator.finish({
    ...a.request(foundResult(DUP_REPLY), { occurrenceAt: dupOcc, messageId: 'msg-schedule-dup', sessionId: 'sess-schedule-dup' }),
    providerRecords: recordsFor([DUP_RECORD]),
  })
  ok(ack, 'pending-duplicate at full queue must not be refused pending-full: ' + JSON.stringify(ack))
  assert.notEqual(ack.code, 'pending-full')
  assert.equal(ack.outcome, 'duplicate', 'pending fingerprint records duplicate outcome: ' + JSON.stringify(ack))
  const after = h.watch(a.taskId)
  assert.equal(after.pending.notifications.length, LIMIT, 'queue still full with no appended intent')
  assert.deepEqual(pendingReportIds(after), beforeIds, 'queued intents unchanged')
  assert.equal(after.runs.length, beforeRuns + 1, 'duplicate outcome run recorded')
  const run = after.runs.find((item) => item.occurrenceAt === Date.parse(dupOcc))
  assert.ok(run, 'duplicate run exists: ' + JSON.stringify(after.runs))
  assert.equal(run.outcome, 'duplicate')
  assert.equal(run.reason, 'duplicate')
  assert.equal(run.reply?.fingerprint, DUP_FINGERPRINT)
  assert.equal(h.delivered.length, 0, 'no report delivered for duplicate')
  assert.deepEqual(after.notified, [], 'notified ledger stays empty while enqueue fails')
})

test('FIX3-Q3 full queue + overlapping later occurrence: finish records error/overlap outcome, not pending-full', async (t) => {
  const { h, a } = await fullQueueHarness(t)
  const earlierOcc = '2026-12-24T21:00:00.000Z'
  const laterOcc = '2026-12-24T21:15:00.000Z'
  const earlierReceipt = {
    scheduledAt: earlierOcc,
    deliveredAt: '2026-12-24T21:00:05.000Z',
    messageId: 'msg-overlap-earlier',
    targetSessionId: 'sess-overlap-earlier',
  }
  const laterReceipt = {
    scheduledAt: laterOcc,
    deliveredAt: '2026-12-24T21:15:05.000Z',
    messageId: 'msg-overlap-later',
    targetSessionId: 'sess-overlap-later',
  }
  h.setHistory({ records: [a.receipt, earlierReceipt, laterReceipt] })
  h.setClock(Date.parse('2026-12-24T21:16:00.000Z'))
  const before = h.watch(a.taskId)
  const beforeIds = pendingReportIds(before)
  const beforeRuns = before.runs.length
  const laterReply = {
    source: SOURCE,
    conversation: 'Overlapping later thread',
    sender: 'Eve <eve@example.com>',
    receivedAt: '2026-12-19T10:00:00.000Z',
    excerpt: 'Later overlapping reply excerpt',
    evidence: 'Seen in the source',
  }
  const ack = await h.coordinator.finish(
    a.request(foundResult(laterReply), { occurrenceAt: laterOcc, messageId: 'msg-overlap-later', sessionId: 'sess-overlap-later' }),
  )
  ok(ack, 'overlapping later occurrence at full queue must not be refused pending-full: ' + JSON.stringify(ack))
  assert.notEqual(ack.code, 'pending-full')
  assert.equal(ack.outcome, 'error', 'overlapping later occurrence outcome is error: ' + JSON.stringify(ack))
  const after = h.watch(a.taskId)
  assert.equal(after.pending.notifications.length, LIMIT, 'queue stays full with no new intent for overlap')
  assert.deepEqual(pendingReportIds(after), beforeIds, 'queued intents unchanged')
  assert.equal(after.runs.length, beforeRuns + 1, 'overlap outcome run recorded')
  const overlap = after.runs.find((item) => item.occurrenceAt === Date.parse(laterOcc))
  assert.ok(overlap, 'overlap run exists: ' + JSON.stringify(after.runs))
  assert.equal(overlap.state, 'error')
  assert.equal(overlap.outcome, 'error')
  assert.equal(overlap.reason, 'overlap', 'later occurrence recorded with overlap reason')
  assert.equal(h.delivered.length, 0, 'overlap sends no notification')
})
