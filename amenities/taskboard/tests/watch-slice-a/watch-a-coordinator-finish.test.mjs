// Watch slice A coordinator finish flows: receipts, dedupe, notifications, stop/pause, pending retries, overlap.
import assert from 'node:assert/strict'
import { test } from 'node:test'
import { fingerprintReply } from '../../src/watch/dedupe.js'
import { activeWatch, clone, coordinatorHarness, foundResult, makeWatchInput, NOW, SCHEDULED_AT } from './helpers.mjs'

const replyFingerprint = fingerprintReply(foundResult().reply)
const eventOf = (delivered) => delivered[0].event
const oneDeliveryReportId = (h) => {
  assert.equal(h.delivered.length, 1, 'exactly one notification delivered: ' + JSON.stringify(h.delivered))
  const event = eventOf(h.delivered)
  assert.equal(event.key, event.payloadRef.reportId, 'event key is the stable reportId')
  assert.match(event.payloadRef.reportId, /^wn_/)
  return event.payloadRef.reportId
}

test('finish waits for a matching history receipt and returns retryable receipt-pending while empty/mismatched', async (t) => {
  const h = await coordinatorHarness(t)
  const a = await activeWatch(h)
  h.setHistory({ records: [] })
  h.clearCalls()
  const pending = await h.coordinator.finish(a.request(foundResult()))
  assert.deepEqual(pending, { ok: false, code: 'receipt-pending', retryable: true })
  assert.ok(h.callsOf('history').length >= 1, 'history was consulted')
  assert.equal(h.watch(a.taskId).runs.length, 0, 'no run committed before receipt match')
  assert.equal(h.delivered.length, 0)
  assert.equal(h.watch(a.taskId).lifecycle.state, 'active')
  for (const [label, receipt] of [
    ['wrong session', { ...a.receipt, targetSessionId: 'other-session' }],
    ['wrong message id', { ...a.receipt, messageId: 'other-message' }],
    ['wrong occurrence', { ...a.receipt, scheduledAt: '2026-12-24T20:15:00.000Z' }],
  ]) {
    h.setHistory({ records: [receipt] })
    const refused = await h.coordinator.finish(a.request(foundResult()))
    assert.equal(refused.ok, false, label)
    assert.ok(refused.code === 'receipt-pending' || refused.code === 'invalid', label + ': unexpected refusal ' + JSON.stringify(refused))
    if (refused.code === 'receipt-pending') assert.equal(refused.retryable, true, label)
  }
  assert.equal(h.watch(a.taskId).runs.length, 0)
  assert.equal(h.watch(a.taskId).firstReplyAt, undefined)
})

test('finish found new reply: ignores spoofed ids, stores run/reply/firstReplyAt, notifies once, pauses Host schedule and stops', async (t) => {
  const h = await coordinatorHarness(t)
  const a = await activeWatch(h, { extra: { title: 'Reply from Mia about the venue' } })
  h.clearCalls()
  const spoofResult = {
    ...foundResult(),
    watchId: 'w_spoofed', runId: 'wr_spoofed', scheduleId: 'schedule-spoofed', occurrenceAt: '1999-01-01T00:00:00.000Z', sessionId: 'session-spoofed',
  }
  const req = a.request(spoofResult)
  req.watchId = 'w_spoofed'
  req.runId = 'wr_spoofed'
  const ack = await h.coordinator.finish(req)
  assert.equal(ack.ok, true, JSON.stringify(ack))
  assert.equal(ack.watchId, a.watchId, 'real watch id is used, never spoofed args')
  assert.equal(ack.taskId, a.taskId)
  assert.notEqual(ack.watchId, 'w_spoofed')
  assert.notEqual(ack.runId, 'wr_spoofed')
  assert.match(ack.runId, /^wr_/)
  assert.deepEqual(ack.identity, { scheduleId: a.scheduleId, occurrenceAt: SCHEDULED_AT, key: req.identity.key })
  assert.equal(ack.outcome, 'found')
  assert.deepEqual(ack.stop, { state: 'stopped', reason: 'reply_received' })

  const watch = h.watch(a.taskId)
  assert.deepEqual(watch.lifecycle, { state: 'stopped', reason: 'reply_received', changedAt: NOW })
  assert.equal(watch.firstReplyAt, NOW)
  assert.equal(watch.runs.length, 1)
  const run = watch.runs[0]
  assert.equal(run.runId, ack.runId)
  assert.equal(run.occurrenceAt, Date.parse(SCHEDULED_AT))
  assert.equal(run.deliveredAt, Date.parse(a.receipt.deliveredAt))
  assert.equal(run.sessionId, 'sess-1')
  assert.equal(run.completedAt, NOW)
  assert.equal(run.state, 'succeeded')
  assert.equal(run.outcome, 'found')
  assert.equal(run.reason, null)
  assert.equal(run.reply.fingerprint, replyFingerprint)
  assert.deepEqual({ source: run.reply.source, conversation: run.reply.conversation, sender: run.reply.sender, receivedAt: run.reply.receivedAt, excerpt: run.reply.excerpt, evidence: run.reply.evidence }, foundResult().reply)
  assert.deepEqual(watch.lastRun, run)
  assert.deepEqual(watch.pending, {})
  assert.deepEqual(watch.notified, [{ fingerprint: replyFingerprint, runId: run.runId, at: NOW }])
  assert.deepEqual(watch.hostSchedule, { scheduleId: a.scheduleId })

  const edits = h.callsOf('edit')
  assert.equal(edits.length, 1, 'one self-pause edit')
  assert.equal(edits[0].length, 1, 'pause edit has one argument, no actorSessionId')
  assert.deepEqual(edits[0][0], { id: a.scheduleId, action: 'update', patch: { active: false }, expectedUpdatedAt: 'u1' })

  const reportId = oneDeliveryReportId(h)
  if (h.delivered[0].channel === 'project') assert.equal(h.delivered[0].projectId, 'p_default', 'Default Project routes through the Default Project lane')
  const event = eventOf(h.delivered)
  assert.equal(event.source, 'fishball-taskboard')
  assert.equal(event.wake, true)
  assert.equal(event.payloadRef.reportId, reportId)
  assert.deepEqual(event.payloadRef.taskIds, [a.taskId])
  assert.equal(event.payloadRef.projectId, 'p_default')
  for (const part of ['Reply from Mia about the venue', 'gmail:personal', 'Subject: Re: Offsite venue options', 'Mia Chen <mia@example.com>', 'The Harbour Room is available', 'message-id:<venue-1@example.com>']) {
    assert.ok(String(event.summary).includes(part), 'report summary includes ' + part + ': ' + event.summary)
  }
  assert.match(String(event.summary), /reply_received|stopped/i, 'report says the watch stopped')
})

test('finish routing: default Project uses main when no project lane exists; non-default Project uses enqueueForProject', async (t) => {
  {
    const h = await coordinatorHarness(t, { noProject: true })
    const a = await activeWatch(h)
    const ack = await h.coordinator.finish(a.request(foundResult()))
    assert.equal(ack.ok, true, JSON.stringify(ack))
    assert.equal(h.delivered.length, 1)
    assert.equal(h.delivered[0].channel, 'main')
    assert.equal(h.delivered[0].projectId, null)
    const event = eventOf(h.delivered)
    assert.equal(event.payloadRef.projectId, 'p_default')
  }
  {
    const h = await coordinatorHarness(t)
    await h.seedProject('p_other', 'Other Project')
    const a = await activeWatch(h, { extra: { project: 'p_other', title: 'Project watch' } })
    assert.equal(h.task(a.taskId).project_id, 'p_other')
    const ack = await h.coordinator.finish(a.request(foundResult()))
    assert.equal(ack.ok, true, JSON.stringify(ack))
    assert.equal(h.delivered.length, 1)
    assert.equal(h.delivered[0].channel, 'project')
    assert.equal(h.delivered[0].projectId, 'p_other')
    const event = eventOf(h.delivered)
    assert.equal(event.payloadRef.projectId, 'p_other')
    assert.deepEqual(event.payloadRef.taskIds, [a.taskId])
  }
})

test('finish duplicate: same run identity is refused with duplicate; repeated fingerprint on another occurrence is recorded duplicate without notification', async (t) => {
  const h = await coordinatorHarness(t)
  const a = await activeWatch(h, { input: makeWatchInput({ stop: { notAfter: { date: '2026-12-31' } } }) })
  const first = await h.coordinator.finish(a.request(foundResult()))
  assert.equal(first.ok, true, JSON.stringify(first))
  assert.equal(first.outcome, 'found')
  assert.equal(first.stop, null, 'reply stop not configured')
  assert.equal(h.delivered.length, 1)
  assert.equal(h.watch(a.taskId).runs.length, 1)
  const again = await h.coordinator.finish(a.request(foundResult()))
  assert.deepEqual(again, { ok: false, code: 'duplicate' })
  assert.equal(h.watch(a.taskId).runs.length, 1, 'duplicate identity adds no run')
  assert.equal(h.delivered.length, 1)

  const laterOccurrence = '2026-12-24T21:00:00.000Z'
  h.setHistory({ records: [{ scheduledAt: laterOccurrence, deliveredAt: '2026-12-24T21:00:05.000Z', messageId: 'msg-2', targetSessionId: 'sess-2' }] })
  const dup = await h.coordinator.finish(a.request(foundResult(), { occurrenceAt: laterOccurrence, messageId: 'msg-2', sessionId: 'sess-2' }))
  assert.equal(dup.ok, true, JSON.stringify(dup))
  assert.equal(dup.outcome, 'duplicate')
  assert.equal(dup.stop, null)
  const watch = h.watch(a.taskId)
  assert.equal(watch.runs.length, 2)
  assert.equal(watch.lastRun.outcome, 'duplicate')
  assert.equal(watch.lastRun.state, 'succeeded')
  assert.equal(watch.lastRun.reason, 'duplicate')
  assert.equal(watch.notified.length, 1, 'ledger not extended for duplicate')
  assert.equal(watch.firstReplyAt, NOW, 'firstReplyAt unchanged')
  assert.equal(h.delivered.length, 1, 'no second notification for duplicate fingerprint')
  assert.equal(h.callsOf('edit').length, 0, 'duplicate does not trigger stop pause')
})

test('finish none is silent: run none recorded, no notification, no dependency/firstReplyAt and no stop edit', async (t) => {
  const h = await coordinatorHarness(t)
  const a = await activeWatch(h)
  h.clearCalls()
  const ack = await h.coordinator.finish(a.request({ status: 'none', coverage: ['gmail:personal'] }))
  assert.equal(ack.ok, true, JSON.stringify(ack))
  assert.equal(ack.outcome, 'none')
  assert.equal(ack.stop, null)
  const watch = h.watch(a.taskId)
  assert.equal(watch.runs.length, 1)
  assert.equal(watch.lastRun.state, 'succeeded')
  assert.equal(watch.lastRun.outcome, 'none')
  assert.equal(watch.lastRun.reason, null)
  assert.equal(watch.firstReplyAt, undefined)
  assert.deepEqual(watch.notified, [])
  assert.deepEqual(watch.pending, {})
  assert.equal(h.delivered.length, 0, 'none wakes nobody')
  assert.equal(h.callsOf('edit').length, 0, 'none does not pause the schedule')
  assert.equal(watch.lifecycle.state, 'active')
})

test('finish unavailable is an error run: no notification, no firstReplyAt, lifecycle stays active', async (t) => {
  const h = await coordinatorHarness(t)
  const a = await activeWatch(h)
  h.clearCalls()
  const ack = await h.coordinator.finish(a.request({ status: 'unavailable', unavailable: ['gmail:personal'], reason: 'search tool unavailable' }))
  assert.equal(ack.ok, true, JSON.stringify(ack))
  assert.equal(ack.outcome, 'error')
  assert.equal(ack.stop, null)
  const watch = h.watch(a.taskId)
  assert.equal(watch.runs.length, 1)
  assert.equal(watch.lastRun.state, 'error')
  assert.equal(watch.lastRun.outcome, 'error')
  assert.match(String(watch.lastRun.reason), /source.?unavailable/i)
  assert.equal(watch.firstReplyAt, undefined)
  assert.deepEqual(watch.notified, [])
  assert.deepEqual(watch.pending, {})
  assert.equal(h.delivered.length, 0, 'error run is silent')
  assert.equal(h.callsOf('edit').length, 0)
  assert.equal(watch.lifecycle.state, 'active')
})

test('finish refuses source-not-selected, coverage-incomplete, invalid, unknown-watch, paused and stopped states without committing a run', async (t) => {
  {
    const h = await coordinatorHarness(t, { coordinatorOptions: { sourceHealth: (id) => (id.startsWith('gmail:') ? 'available' : 'unavailable') } })
    const a = await activeWatch(h, { input: makeWatchInput({ lookIn: { sources: ['gmail:personal', 'gmail:work'], guidance: 'Search both' } }) })
    const sourceRefused = await h.coordinator.finish(a.request(foundResult({ source: 'slack:workspace' })))
    assert.equal(sourceRefused.ok, false)
    assert.equal(sourceRefused.code, 'source-not-selected')
    assert.equal(sourceRefused.field, 'result.reply.source')
    const coverageRefused = await h.coordinator.finish(a.request({ status: 'none', coverage: ['gmail:personal'] }))
    assert.equal(coverageRefused.ok, false)
    assert.equal(coverageRefused.code, 'coverage-incomplete')
    assert.equal(coverageRefused.field, 'result.coverage')
    const extraCoverage = await h.coordinator.finish(a.request({ status: 'none', coverage: ['gmail:personal', 'gmail:work', 'slack:workspace'] }))
    assert.equal(extraCoverage.ok, false)
    assert.equal(extraCoverage.code, 'source-not-selected')
    for (const malformed of [{ status: 'bogus' }, { status: 'none', coverage: [] }]) {
      const refused = await h.coordinator.finish(a.request(malformed))
      assert.equal(refused.ok, false)
      assert.equal(refused.code, 'invalid')
    }
    assert.equal(h.watch(a.taskId).runs.length, 0, 'refused finishes commit no run')
    assert.equal(h.delivered.length, 0)
    assert.equal(h.watch(a.taskId).lifecycle.state, 'active')

    const unknown = await h.coordinator.finish(a.request(foundResult(), { scheduleId: 'schedule-unknown' }))
    assert.deepEqual(unknown, { ok: false, code: 'unknown-watch' })
    assert.equal(h.watch(a.taskId).runs.length, 0)
  }
  for (const [label, expectedCode] of [['paused', 'paused'], ['stopped', 'stopped']]) {
    const h = await coordinatorHarness(t)
    const a = await activeWatch(h)
    assert.equal((await h.pause(a.taskId)).ok, true)
    if (label === 'stopped') {
      assert.equal((await h.resume(a.taskId)).ok, true)
      const stopAck = await h.coordinator.finish(a.request(foundResult()))
      assert.equal(stopAck.ok, true, JSON.stringify(stopAck))
      const nextOccurrence = '2026-12-24T21:00:00.000Z'
      h.setHistory({ records: [{ scheduledAt: nextOccurrence, deliveredAt: '2026-12-24T21:00:05.000Z', messageId: 'msg-2', targetSessionId: 'sess-2' }] })
      const refused = await h.coordinator.finish(a.request({ status: 'none', coverage: ['gmail:personal'] }, { occurrenceAt: nextOccurrence, messageId: 'msg-2', sessionId: 'sess-2' }))
      assert.equal(refused.ok, false, label)
      assert.equal(refused.code, expectedCode, label)
      assert.equal(h.watch(a.taskId).runs.length, 1, 'stopped finish adds no run')
    } else {
      const refused = await h.coordinator.finish(a.request(foundResult()))
      assert.equal(refused.ok, false, label)
      assert.equal(refused.code, expectedCode, label)
      assert.equal(h.watch(a.taskId).runs.length, 0)
    }
  }
})

test('finish notification enqueue failure keeps pending.notifications queue entry and reconcile retries the same reportId once', async (t) => {
  const h = await coordinatorHarness(t, { enqueueFailAt: (attempt) => attempt === 1 })
  const a = await activeWatch(h)
  const ack = await h.coordinator.finish(a.request(foundResult()))
  assert.equal(ack.ok, true, JSON.stringify(ack))
  assert.equal(ack.outcome, 'found')
  assert.equal(h.delivered.length, 0, 'failed enqueue delivered nothing')
  const watch = h.watch(a.taskId)
  assert.equal(Array.isArray(watch.pending.notifications), true, 'pending.notifications is a FIFO queue')
  assert.equal(watch.pending.notifications.length, 1)
  assert.equal(watch.pending.notifications[0].reportId.startsWith('wn_'), true)
  assert.equal(watch.pending.notifications[0].fingerprint, replyFingerprint)
  assert.equal(watch.pending.notifications[0].at, NOW)
  assert.equal(watch.runs.length, 1, 'run is committed even while notification is pending')
  assert.equal(watch.firstReplyAt, NOW)
  assert.deepEqual(watch.notified, [], 'notified ledger is only recorded after enqueue acceptance')
  const reportId = watch.pending.notifications[0].reportId

  const rc = await h.coordinator.reconcile()
  assert.equal(rc.ok, true, JSON.stringify(rc))
  assert.equal(h.delivered.length, 1, 'pending report retried and delivered once')
  assert.equal(eventOf(h.delivered).key, reportId, 'retry uses the same reportId')
  assert.equal(eventOf(h.delivered).payloadRef.reportId, reportId)
  const after = h.watch(a.taskId)
  assert.deepEqual(after.pending, {})
  assert.deepEqual(after.lifecycle, { state: 'stopped', reason: 'reply_received', changedAt: NOW })
  assert.equal(after.notified.length, 1)
  assert.equal(after.notified[0].fingerprint, replyFingerprint)
  const again = await h.coordinator.reconcile()
  assert.equal(again.ok, true)
  assert.equal(h.delivered.length, 1, 'a second reconcile does not re-notify')
})

test('finish pause failure keeps pending.pause and reconcile retries active:false without re-notifying', async (t) => {
  const h = await coordinatorHarness(t, { editFailAt: (attempt) => attempt === 1 })
  const a = await activeWatch(h)
  const ack = await h.coordinator.finish(a.request(foundResult()))
  assert.equal(ack.ok, true, JSON.stringify(ack))
  assert.equal(ack.outcome, 'found')
  assert.equal(h.delivered.length, 1, 'notification is delivered before the failed pause')
  const watch = h.watch(a.taskId)
  assert.equal(watch.pending.pause.reason, 'reply_received')
  assert.equal(watch.pending.pause.at, NOW)
  assert.equal(watch.lifecycle.state, 'active', 'lifecycle does not claim stopped until pause is acknowledged')
  assert.equal(watch.notified.length, 1)
  assert.equal(h.callsOf('edit').length, 1)

  const rc = await h.coordinator.reconcile()
  assert.equal(rc.ok, true, JSON.stringify(rc))
  const edits = h.callsOf('edit')
  assert.equal(edits.length, 2, 'pending pause edited again')
  assert.equal(edits[1].length, 1)
  assert.deepEqual(edits[1][0].patch, { active: false })
  const after = h.watch(a.taskId)
  assert.deepEqual(after.pending, {})
  assert.deepEqual(after.lifecycle, { state: 'stopped', reason: 'reply_received', changedAt: NOW })
  assert.equal(h.delivered.length, 1, 'pause retry does not send another report')
  assert.equal(after.notified.length, 1)
})

test('owner Stop latch holds the found report pending; reconcile after unpause delivers once and stops', async (t) => {
  const h = await coordinatorHarness(t)
  const a = await activeWatch(h)
  await h.seedDocChange((doc) => ({ ...doc, paused: { reason: 'owner-stop', at: NOW } }))
  const ack = await h.coordinator.finish(a.request(foundResult()))
  assert.equal(ack.ok, true, JSON.stringify(ack))
  assert.equal(ack.outcome, 'found')
  assert.equal(h.watch(a.taskId).pending.notifications[0].reportId.startsWith('wn_'), true)
  const reportId = h.watch(a.taskId).pending.notifications[0].reportId
  assert.equal(h.delivered.length, 0, 'owner Stop holds chat delivery')
  assert.deepEqual(h.watch(a.taskId).notified, [])
  assert.equal(h.watch(a.taskId).firstReplyAt, NOW)
  // M1: Host pause is decoupled from the held notification and still happens silently (active:false).
  const edits = h.callsOf('edit')
  assert.ok(edits.length >= 1, 'Host pause edit still issued while Stop latches delivery')
  assert.deepEqual(edits[0][0], { id: a.scheduleId, action: 'update', patch: { active: false }, expectedUpdatedAt: 'u1' })
  assert.equal(edits[0].length, 1, 'silent one-arg edit')
  assert.equal(h.records.get(a.scheduleId).status, 'paused')
  assert.equal(h.watch(a.taskId).pending.pause, undefined, 'pause intent cleared after Host ack')

  h.clearCalls()
  const held = await h.coordinator.reconcile()
  assert.equal(held.ok, true)
  assert.equal(h.delivered.length, 0, 'reconcile still holds while owner Stop is latched')
  assert.equal(h.watch(a.taskId).pending.notifications[0].reportId, reportId)
  assert.equal(h.callsOf('edit').length, 0, 'already paused Host is not edited again')

  await h.seedDocChange((doc) => ({ ...doc, paused: null }))
  const released = await h.coordinator.reconcile()
  assert.equal(released.ok, true, JSON.stringify(released))
  assert.equal(h.delivered.length, 1, 'report delivered once after unpause')
  assert.equal(eventOf(h.delivered).key, reportId, 'same stable reportId after release')
  const after = h.watch(a.taskId)
  assert.deepEqual(after.pending, {})
  assert.deepEqual(after.lifecycle, { state: 'stopped', reason: 'reply_received', changedAt: NOW })
  assert.equal(after.notified.length, 1)
  assert.equal(after.notified[0].fingerprint, replyFingerprint)
  assert.equal((await h.coordinator.reconcile()).ok, true)
  assert.equal(h.delivered.length, 1, 'no duplicate after release')
})

test('finish overlapping later occurrence with a different reply is recorded as error/overlap with no extra notification; the earlier occurrence remains authoritative', async (t) => {
  const h = await coordinatorHarness(t)
  const a = await activeWatch(h, { input: makeWatchInput({ stop: { notAfter: { date: '2026-12-31' } } }) })
  const occNew = '2026-12-24T20:15:00.000Z'
  const occOld = '2026-12-24T20:00:00.000Z'
  const receiptNew = { scheduledAt: occNew, deliveredAt: '2026-12-24T20:15:05.000Z', messageId: 'msg-new', targetSessionId: 'sess-new' }
  const receiptOld = { scheduledAt: occOld, deliveredAt: '2026-12-24T20:00:05.000Z', messageId: 'msg-old', targetSessionId: 'sess-old' }
  h.setHistory({ records: [receiptNew, receiptOld] })
  const newAck = await h.coordinator.finish(a.request(foundResult({ evidence: 'message-id:<new@example>', excerpt: 'New reply' }), { occurrenceAt: occNew, messageId: 'msg-new', sessionId: 'sess-new' }))
  assert.equal(newAck.ok, true, JSON.stringify(newAck))
  assert.equal(newAck.outcome, 'error', 'later overlapping occurrence is ignored as error/overlap')
  assert.equal(h.delivered.length, 0, 'overlapping new finish sends no report')
  const oldAck = await h.coordinator.finish(a.request(foundResult({ evidence: 'message-id:<old@example>', excerpt: 'Old reply' }), { occurrenceAt: occOld, messageId: 'msg-old', sessionId: 'sess-old' }))
  assert.equal(oldAck.ok, true, JSON.stringify(oldAck))
  assert.equal(oldAck.outcome, 'found', 'earlier occurrence O1 is authoritative despite finishing second')
  assert.equal(oldAck.stop, null)
  const watch = h.watch(a.taskId)
  assert.equal(watch.runs.length, 2)
  assert.equal(watch.runs.filter((entry) => entry.outcome === 'found').length, 1)
  const overlap = watch.runs.find((entry) => entry.reason === 'overlap')
  assert.ok(overlap, 'stale occurrence recorded with reason overlap: ' + JSON.stringify(watch.runs))
  assert.equal(overlap.state, 'error')
  assert.equal(overlap.outcome, 'error')
  assert.equal(overlap.occurrenceAt, Date.parse(occNew))
  assert.equal(h.delivered.length, 1, 'only the authoritative old reply notified')
  assert.match(String(h.delivered[0].event.summary), /Old reply/)
  assert.equal(watch.notified.length, 1)
})

test('reconcile marks a delivered occurrence older than the run deadline as error/interrupted with no notification', async (t) => {
  const h = await coordinatorHarness(t)
  const a = await activeWatch(h, { input: makeWatchInput({ stop: { notAfter: { date: '2026-12-31' } } }) })
  h.setHistory({ records: [{ scheduledAt: '2026-12-23T20:00:00.000Z', deliveredAt: '2026-12-23T20:00:05.000Z', messageId: 'msg-old', targetSessionId: 'sess-old' }] })
  const rc = await h.coordinator.reconcile()
  assert.equal(rc.ok, true, JSON.stringify(rc))
  assert.equal(rc.checked >= 1, true)
  const watch = h.watch(a.taskId)
  assert.equal(watch.runs.length, 1)
  assert.equal(watch.lastRun.state, 'error')
  assert.equal(watch.lastRun.outcome, 'error')
  assert.equal(watch.lastRun.reason, 'interrupted')
  assert.equal(watch.lastRun.sessionId, 'sess-old')
  assert.equal(watch.lastRun.deliveredAt, Date.parse('2026-12-23T20:00:05.000Z'))
  assert.equal(watch.firstReplyAt, undefined)
  assert.deepEqual(watch.notified, [])
  assert.equal(h.delivered.length, 0)
  assert.equal(watch.lifecycle.state, 'active')
})
