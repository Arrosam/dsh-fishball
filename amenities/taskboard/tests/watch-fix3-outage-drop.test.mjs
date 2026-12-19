// WATCH-FIX3 MODERATE catalog-outage regression: a crash-persisted dropped Watch with a pending
// notification must never deliver it, and the pending notification must be cleared from persisted
// store state regardless of Host catalog availability.
// Expectations come from docs/design/watch-redesign/AUDIT-REAUDIT2.md (commit 046706e24), not the fix.
import assert from 'node:assert/strict'
import { test } from 'node:test'
import {
  activeWatch, clone, coordinatorHarness, failed, foundResult, makeWatchInput, ok, pendingIntentsOf,
} from './watch-reaudit-fix-helpers.mjs'

async function crashPersistedDrop(t, { shape, catalogFailure }) {
  let failEnqueue = true
  let catalogDown = false
  const h = await coordinatorHarness(t, {
    enqueueFailAt: () => failEnqueue,
    catalog: (entries) => {
      if (!catalogDown) return entries
      if (catalogFailure === 'throw') throw new Error('catalog unavailable')
      if (catalogFailure === 'non-array') return null
      throw new Error('unknown catalog failure mode')
    },
  })
  const a = await activeWatch(h, {
    input: makeWatchInput({ stop: { notAfter: { date: '2026-12-31' } } }),
  })
  const ack = await h.coordinator.finish(a.request(foundResult({ excerpt: 'Pending report held across dropped-Watch outage' })))
  ok(ack, 'precondition: found finish queues a pending notification while enqueue fails')
  assert.equal(ack.outcome, 'found')
  const beforeDrop = h.watch(a.taskId)
  assert.equal(pendingIntentsOf(beforeDrop).length, 1, 'precondition: one pending notification on the crash-persisted Watch')
  assert.equal(h.delivered.length, 0, 'precondition: core has not received the report')
  failEnqueue = false

  // Simulate a crash after the board dropped the task but before onTaskChanged could cancel the
  // queued notification or pause the Host schedule: status is dropped, lifecycle/pending remain.
  await h.seedDocChange((doc) => ({
    ...doc,
    tasks: doc.tasks.map((task) => {
      if (task.id !== a.taskId) return task
      const pending = { ...(task.watch.pending ?? {}) }
      if (shape === 'legacy') {
        const intent = pending.notifications[0]
        delete pending.notifications
        pending.notification = { reportId: intent.reportId, fingerprint: intent.fingerprint, at: intent.at }
      }
      return { ...task, status: 'dropped', watch: { ...task.watch, pending } }
    }),
  }))
  const persisted = h.watch(a.taskId)
  assert.equal(h.task(a.taskId).status, 'dropped', 'precondition: task status dropped')
  assert.equal(persisted.lifecycle.state, 'active', 'precondition: crash left lifecycle active')
  assert.equal(pendingIntentsOf(persisted).length, 1, 'precondition: pending notification persisted')
  if (shape === 'legacy') {
    assert.equal(Array.isArray(persisted.pending.notifications), false, 'precondition: legacy single-slot shape')
    assert.ok(persisted.pending.notification, 'precondition: legacy pending.notification persisted')
  }
  return {
    h, a,
    watchId: beforeDrop.id,
    reportId: pendingIntentsOf(persisted)[0].reportId,
    setCatalogDown: (value) => { catalogDown = value },
  }
}

async function assertCancelledWithoutDelivery(t, fixture, label) {
  const { h, a, reportId } = fixture
  fixture.setCatalogDown(true)
  h.clearCalls()
  const rc = await h.coordinator.reconcile()
  failed(rc, label + ': reconcile reports catalog outage fail-closed')
  assert.equal(rc.code, 'watch-schedule-failed', label + ': catalog outage refusal code')
  assert.equal(h.delivered.length, 0, label + ': dropped Watch pending notification must not be delivered during outage')
  let watch = h.watch(a.taskId)
  assert.equal(pendingIntentsOf(watch).length, 0, label + ': pending notification cleared from persisted store state')
  assert.equal(watch.pending?.notification, undefined, label + ': legacy pending slot cleared')
  assert.equal(watch.pending?.notifications === undefined || watch.pending.notifications.length === 0, true, label + ': pending queue empty')
  assert.equal(pendingIntentsOf(watch).some((intent) => intent.reportId === reportId), false, label + ': exact held reportId no longer pending')
  assert.deepEqual(watch.notified, [], label + ': cancelled report not recorded as notified')
  assert.equal(watch.lifecycle.state, 'stopped', label + ': dropped Watch lifecycle stopped')
  assert.equal(watch.lifecycle.reason, 'dropped', label + ': dropped Watch stop reason preserved')

  // Catalog recovery must not resurrect or deliver the cancelled notification.
  fixture.setCatalogDown(false)
  const recovered = await h.coordinator.reconcile()
  ok(recovered, label + ': reconcile succeeds after catalog recovery')
  watch = h.watch(a.taskId)
  assert.equal(h.delivered.length, 0, label + ': cancelled report never delivered after catalog recovery')
  assert.equal(pendingIntentsOf(watch).length, 0, label + ': pending remains cleared after recovery')
  assert.deepEqual(watch.notified, [], label + ': notified remains empty after recovery')
}

test('FIX3-B4 outage: crash-persisted dropped Watch with queued pending.notifications + catalog throwing cancels notification and delivers nothing', async (t) => {
  const fixture = await crashPersistedDrop(t, { shape: 'queue', catalogFailure: 'throw' })
  await assertCancelledWithoutDelivery(t, fixture, 'queued throwing catalog')
})

test('FIX3-B4 outage: crash-persisted dropped Watch with legacy pending.notification + catalog returning non-array fails closed, cancels notification and delivers nothing', async (t) => {
  const fixture = await crashPersistedDrop(t, { shape: 'legacy', catalogFailure: 'non-array' })
  await assertCancelledWithoutDelivery(t, fixture, 'legacy non-array catalog')
})

test('FIX3-B4 dropped Watch cancellation holds when catalog is available: pending cleared, nothing delivered, Host paused', async (t) => {
  const { h, a, reportId } = await crashPersistedDrop(t, { shape: 'queue', catalogFailure: 'throw' })
  h.clearCalls()
  const rc = await h.coordinator.reconcile()
  ok(rc, 'reconcile with available catalog')
  assert.equal(h.delivered.length, 0, 'dropped Watch pending notification is not delivered even with catalog available')
  const watch = h.watch(a.taskId)
  assert.equal(pendingIntentsOf(watch).length, 0, 'pending notification cleared from persisted store state')
  assert.equal(pendingIntentsOf(watch).some((intent) => intent.reportId === reportId), false, 'exact held reportId no longer pending')
  assert.deepEqual(watch.notified, [], 'cancelled report not recorded as notified')
  assert.equal(watch.lifecycle.state, 'stopped', 'dropped Watch lifecycle stopped')
  assert.equal(watch.lifecycle.reason, 'dropped', 'dropped Watch stop reason preserved')
  assert.equal(h.records.get(a.scheduleId).status, 'paused', 'Host schedule paused for dropped Watch')
})
