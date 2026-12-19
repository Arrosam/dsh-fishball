// Re-audit fix A: reconcile under Host schedule.catalog outage still settles catalog-independent pending work,
// reports fail-closed watch-schedule-failed, skips marker cleanup, and resumes normal cleanup after recovery.
import assert from 'node:assert/strict'
import { test } from 'node:test'
import {
  activeWatch, clone, coordinatorHarness, failed, foundResult, makeWatchInput, markerLine, ok, pendingIntentsOf, SCHEDULED_AT,
} from './watch-reaudit-fix-helpers.mjs'

const catalogOutage = () => { throw new Error('catalog unavailable') }

test('A1 catalog outage: reconcile still delivers a pending notification, reports watch-schedule-failed, skips duplicate/orphan cleanup, then cleanup works after recovery', async (t) => {
  let catalogDown = false
  let failEnqueue = false
  const h = await coordinatorHarness(t, {
    catalog: (entries) => (catalogDown ? catalogOutage() : entries),
    enqueueFailAt: () => failEnqueue,
  })
  const a = await activeWatch(h, { input: makeWatchInput({ stop: { notAfter: { date: '2026-12-31' } } }) })

  // Queue one found report while core enqueue is failing, so it stays pending on the board.
  failEnqueue = true
  const ack = await h.coordinator.finish(a.request(foundResult({ excerpt: 'Queued during outage probe' })))
  ok(ack, 'precondition: found finish with held notification')
  assert.equal(ack.outcome, 'found')
  let watch = h.watch(a.taskId)
  assert.equal(pendingIntentsOf(watch).length, 1)
  const pendingIntent = clone(pendingIntentsOf(watch)[0])
  assert.equal(h.delivered.length, 0, 'precondition: core has not received the report')
  assert.deepEqual(watch.notified, [], 'precondition: not yet notified')

  // Seed a duplicate marker for the same watch and an orphan marker for no board watch.
  const committed = clone(h.records.get(a.scheduleId))
  h.records.set('schedule-dup-a1', { ...clone(committed), id: 'schedule-dup-a1', updatedAt: 'u9' })
  h.records.set('schedule-orphan-a1', {
    ...clone(committed), id: 'schedule-orphan-a1', updatedAt: 'u8',
    prompt: markerLine('w_orphan-reaudit') + '\norphan marker body',
  })

  catalogDown = true
  failEnqueue = false
  h.clearCalls()
  const rc = await h.coordinator.reconcile()
  failed(rc, 'reconcile with catalog unavailable')
  assert.equal(rc.code, 'watch-schedule-failed', 'catalog outage is fail-closed')
  assert.equal(h.delivered.length, 1, 'non-catalog pending notification was delivered to core during outage')
  assert.equal(h.delivered[0].projectId, 'p_default')
  assert.equal(h.delivered[0].taskId, null)
  assert.equal(h.delivered[0].event.key, pendingIntent.reportId, 'delivered with the original immutable reportId')
  watch = h.watch(a.taskId)
  assert.equal(pendingIntentsOf(watch).length, 0, 'delivered notification removed from pending')
  assert.equal(watch.notified.length, 1, 'delivered notification added to notified')
  assert.equal(watch.notified[0].fingerprint, pendingIntent.fingerprint)
  assert.equal(h.callsOf('edit').filter((args) => args[0]?.action === 'delete').length, 0, 'outage reconcile issues no marker deletes')
  assert.equal(h.records.has('schedule-dup-a1'), true, 'duplicate marker cleanup skipped while catalog is down')
  assert.equal(h.records.has('schedule-orphan-a1'), true, 'orphan marker cleanup skipped while catalog is down')
  assert.equal(h.records.has(a.scheduleId), true, 'committed marker remains intact')

  // Catalog recovers: a normal reconcile returns success and performs marker/duplicate/orphan cleanup.
  catalogDown = false
  h.clearCalls()
  const recovered = await h.coordinator.reconcile()
  ok(recovered, 'reconcile after catalog recovery')
  assert.equal(h.records.has('schedule-dup-a1'), false, 'duplicate marker deleted after recovery')
  assert.equal(h.records.has('schedule-orphan-a1'), false, 'orphan marker deleted after recovery')
  assert.equal(h.records.has(a.scheduleId), true, 'committed marker kept after recovery')
  assert.equal(h.delivered.length, 1, 'recovery does not redeliver the already delivered notification')
  assert.equal(h.watch(a.taskId).pending?.notifications === undefined || h.watch(a.taskId).pending.notifications.length === 0, true)
})

test('A2 catalog outage: pending Host pause intent is applied via view/edit active:false, and an Owner Stop latch keeps the notification pending', async (t) => {
  let catalogDown = false
  let failEnqueue = true
  let failPause = true
  const h = await coordinatorHarness(t, {
    catalog: (entries) => (catalogDown ? catalogOutage() : entries),
    enqueueFailAt: () => failEnqueue,
    editFailAt: (_attempt, request) => failPause && request?.action === 'update' && request?.patch?.active === false,
  })
  const a = await activeWatch(h, { input: makeWatchInput({ stop: { whenReplyReceived: true } }) })
  await h.seedDocChange((doc) => ({ ...doc, paused: { reason: 'owner-stop', at: doc.tasks[0]?.updatedAt ?? 1 } }))
  const ack = await h.coordinator.finish(a.request(foundResult({ excerpt: 'Owner Stop latch report' })))
  ok(ack, 'precondition: found finish under Stop latch')
  assert.equal(ack.outcome, 'found')
  let watch = h.watch(a.taskId)
  assert.equal(pendingIntentsOf(watch).length, 1, 'precondition: notification held pending')
  assert.ok(watch.pending?.pause, 'precondition: Host pause intent pending after failed edit')
  assert.equal(h.records.get(a.scheduleId).status, 'active', 'precondition: Host schedule still active')
  const reportId = pendingIntentsOf(watch)[0].reportId
  assert.equal(h.delivered.length, 0)

  // Catalog goes down; Host edit now succeeds. Reconcile must still settle the pause intent.
  catalogDown = true
  failPause = false
  h.clearCalls()
  const rc = await h.coordinator.reconcile()
  failed(rc, 'reconcile with catalog down + pending pause')
  assert.equal(rc.code, 'watch-schedule-failed')
  assert.ok(h.callsOf('view').some((args) => (args[0]?.id ?? args[0]) === a.scheduleId), 'pause resolution consulted schedule.view')
  const pauseEdits = h.callsOf('edit').filter((args) => args[0]?.patch?.active === false)
  assert.ok(pauseEdits.length >= 1, 'pause edit active:false issued during catalog outage: ' + JSON.stringify(h.callsOf('edit')))
  assert.equal(pauseEdits[0][0].id, a.scheduleId)
  assert.equal(h.records.get(a.scheduleId).status, 'paused', 'Host schedule paused during catalog outage')
  watch = h.watch(a.taskId)
  assert.equal(watch.pending?.pause, undefined, 'acknowledged pause intent cleared despite catalog outage')
  assert.equal(pendingIntentsOf(watch).length, 1, 'Owner Stop latch notification still pending')
  assert.equal(pendingIntentsOf(watch)[0].reportId, reportId)
  assert.deepEqual(watch.notified, [], 'held notification not marked notified')
  assert.equal(h.delivered.length, 0, 'held notification not delivered')
})

test('A2b catalog outage: an ordinary pending Host pause intent (dropped watch whose earlier edit failed) is applied without catalog', async (t) => {
  let catalogDown = false
  let failPause = true
  const h = await coordinatorHarness(t, {
    catalog: (entries) => (catalogDown ? catalogOutage() : entries),
    editFailAt: (_attempt, request) => failPause && request?.action === 'update' && request?.patch?.active === false,
  })
  const out = await h.addWatch(makeWatchInput(), { title: 'Pending drop pause' })
  ok(out, 'precondition: add watch')
  const id = out.created[0].id
  const scheduleId = h.watch(id).hostSchedule.scheduleId
  const dropped = await h.update({ id, status: 'dropped' })
  ok(dropped, 'precondition: drop watch while Host pause edit fails')
  assert.ok(h.watch(id).pending?.pause, 'precondition: pause intent persisted')
  assert.equal(h.records.get(scheduleId).status, 'active')

  catalogDown = true
  failPause = false
  h.clearCalls()
  const rc = await h.coordinator.reconcile()
  failed(rc, 'reconcile with catalog down + pending drop pause')
  assert.equal(rc.code, 'watch-schedule-failed')
  assert.equal(h.records.get(scheduleId).status, 'paused', 'drop pause applied via active:false during catalog outage')
  const watch = h.watch(id)
  assert.equal(watch.pending?.pause, undefined, 'pause intent settled and cleared')
  assert.deepEqual(watch.lifecycle, { state: 'stopped', reason: 'dropped', changedAt: h.now() })
  assert.equal(h.callsOf('edit').filter((args) => args[0]?.action === 'delete').length, 0)
})

test('A3 catalog outage: interrupted delivery receipts from schedule.history are recorded as error/interrupted runs; retry is idempotent after recovery', async (t) => {
  let catalogDown = false
  const h = await coordinatorHarness(t, {
    catalog: (entries) => (catalogDown ? catalogOutage() : entries),
  })
  const a = await activeWatch(h, { input: makeWatchInput({ stop: { notAfter: { date: '2026-12-31' } } }) })
  const later = Date.parse(SCHEDULED_AT) + 15 * 60_000
  h.setClock(later)
  const deliveredAt = '2026-12-24T20:00:05.000Z'
  h.setHistory({
    records: [{ scheduledAt: SCHEDULED_AT, deliveredAt, messageId: 'msg-interrupted', targetSessionId: 'sess-interrupted' }],
  })
  catalogDown = true
  h.clearCalls()
  const rc = await h.coordinator.reconcile()
  failed(rc, 'reconcile with catalog unavailable + interrupted receipt')
  assert.equal(rc.code, 'watch-schedule-failed')
  assert.ok(h.callsOf('history').length >= 1, 'Host history consulted despite catalog outage')
  let watch = h.watch(a.taskId)
  const run = watch.runs.find((item) => item.occurrenceAt === Date.parse(SCHEDULED_AT))
  assert.ok(run, 'interrupted receipt recorded as a run during catalog outage: ' + JSON.stringify(watch.runs))
  assert.equal(run.state, 'error')
  assert.equal(run.outcome, 'error')
  assert.equal(run.reason, 'interrupted')
  assert.equal(run.deliveredAt, Date.parse(deliveredAt))
  assert.equal(run.sessionId, 'sess-interrupted')
  assert.equal(run.completedAt, later)

  catalogDown = false
  const recovered = await h.coordinator.reconcile()
  ok(recovered, 'reconcile after catalog recovers')
  watch = h.watch(a.taskId)
  assert.equal(watch.runs.filter((item) => item.reason === 'interrupted').length, 1, 'interrupted run not duplicated on recovery')
})

test('A4 synchronous catalog throw is also fail-closed: reconcile reports watch-schedule-failed and settles pending notification', async (t) => {
  let failEnqueue = false
  const h = await coordinatorHarness(t, { enqueueFailAt: () => failEnqueue })
  const a = await activeWatch(h, { input: makeWatchInput({ stop: { notAfter: { date: '2026-12-31' } } }) })
  failEnqueue = true
  const ack = await h.coordinator.finish(a.request(foundResult({ excerpt: 'Sync throw pending report' })))
  ok(ack, 'precondition: pending notification queued')
  failEnqueue = false
  h.schedule.catalog = () => { throw new Error('catalog throws synchronously') }
  const rc = await h.coordinator.reconcile()
  failed(rc, 'reconcile with synchronous catalog throw')
  assert.equal(rc.code, 'watch-schedule-failed')
  assert.equal(h.delivered.length, 1, 'pending notification still delivered during synchronous catalog throw')
  assert.equal(pendingIntentsOf(h.watch(a.taskId)).length, 0)
})
