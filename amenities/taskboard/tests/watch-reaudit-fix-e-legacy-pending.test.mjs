// Re-audit fix E: legacy single-slot pending.notification without event snapshot is snapshotted on first failed settle,
// retried byte-identically after mutable task changes, and legacy pending with no matching run is cleared without enqueue.
import assert from 'node:assert/strict'
import { test } from 'node:test'
import {
  activeWatch, clone, coordinatorHarness, foundResult, makeWatchInput, ok, pendingIntentsOf, NOW,
} from './watch-reaudit-fix-helpers.mjs'

test('E1 legacy pending.notification is snapshotted on failed settle and retry sends the same immutable event/reportId after rename/move/stop change', async (t) => {
  const coreEvents = []
  const core = new Map()
  let allow = false
  let attempts = 0
  const enqueueForProject = async (_projectId, events) => {
    attempts += 1
    if (!allow) throw new Error('queue unavailable')
    for (const event of [events].flat()) {
      const print = JSON.stringify({ summary: event.summary, payloadRef: event.payloadRef })
      const existing = core.get(event.key)
      if (existing !== undefined && existing.print !== print) {
        throw Object.assign(new Error('wake-conflict'), { code: 'wake-conflict' })
      }
      if (existing === undefined) core.set(event.key, { print, event: clone(event) })
      coreEvents.push(clone(event))
    }
  }
  const h = await coordinatorHarness(t, { coordinatorOptions: { enqueueForProject } })
  const a = await activeWatch(h, { input: makeWatchInput({ stop: { notAfter: { date: '2026-12-31' } } }) })
  const ack = await h.coordinator.finish(a.request(foundResult({
    evidence: 'message-id:<legacy-snapshot@example>', excerpt: 'LEGACY SNAPSHOT EXCERPT',
  })))
  ok(ack, 'precondition: found finish creates run + pending intent')
  assert.equal(ack.outcome, 'found')
  let watch = h.watch(a.taskId)
  assert.equal(pendingIntentsOf(watch).length, 1)
  assert.equal(coreEvents.length, 0, 'precondition: enqueue failed')
  const reportId = pendingIntentsOf(watch)[0].reportId
  const fingerprint = pendingIntentsOf(watch)[0].fingerprint
  assert.equal(typeof watch.runs[0]?.reply?.fingerprint, 'string')
  assert.equal(watch.runs[0].reply.fingerprint, fingerprint, 'precondition: matching run reply exists')
  const attemptsBeforeLegacy = attempts

  // Downgrade the stored intent to the legacy single-slot shape with no event snapshot and no notifications array.
  await h.seedDocChange((doc) => ({
    ...doc,
    tasks: doc.tasks.map((task) => (task.id === a.taskId
      ? { ...task, watch: { ...task.watch, pending: { notification: { reportId, fingerprint, at: NOW } } } }
      : task)),
  }))
  watch = h.watch(a.taskId)
  assert.equal(Array.isArray(watch.pending.notifications), false, 'precondition: no queue array in legacy stored shape')
  assert.deepEqual(Object.keys(watch.pending.notification).sort(), ['at', 'fingerprint', 'reportId'], 'precondition: legacy notification has no event snapshot')

  // First settle attempt still fails at enqueue, but must build and persist the immutable event snapshot.
  const firstSettle = await h.coordinator.reconcile()
  ok(firstSettle, 'first settle attempt with failing enqueue')
  assert.ok(attempts > attemptsBeforeLegacy, 'first settle attempted core enqueue')
  watch = h.watch(a.taskId)
  const snapshotted = pendingIntentsOf(watch)
  assert.equal(snapshotted.length, 1, 'legacy intent remains pending after failed delivery')
  assert.equal(snapshotted[0].reportId, reportId)
  assert.equal(snapshotted[0].fingerprint, fingerprint)
  assert.ok(snapshotted[0].event && typeof snapshotted[0].event === 'object', 'immutable event snapshot persisted into pending intent: ' + JSON.stringify(snapshotted[0]))
  const snapshot = clone(snapshotted[0].event)
  assert.equal(snapshot.key, reportId, 'snapshot event key is the stable reportId')
  assert.equal(snapshot.payloadRef?.reportId, reportId)
  assert.match(String(snapshot.summary), /LEGACY SNAPSHOT EXCERPT/)
  assert.equal(coreEvents.length, 0, 'nothing reached core while enqueue failing')
  assert.deepEqual(watch.notified, [])

  // Mutate the task title, owning Project, and stop rule after the snapshot exists.
  await h.seedProject('p_other', 'Other Project')
  await h.seedDocChange((doc) => ({
    ...doc,
    tasks: doc.tasks.map((task) => (task.id === a.taskId
      ? {
        ...task,
        title: 'Renamed after legacy snapshot',
        project_id: 'p_other',
        watch: { ...task.watch, stop: { notAfter: { date: '2027-01-05' } } },
      }
      : task)),
  }))
  assert.equal(h.task(a.taskId).title, 'Renamed after legacy snapshot')
  assert.equal(h.task(a.taskId).project_id, 'p_other')
  assert.deepEqual(h.watch(a.taskId).stop, { notAfter: { date: '2027-01-05' } })

  // Later successful settle/retry must resend the exact same event (same digest/print), same reportId, no wake-conflict.
  allow = true
  const retry = await h.coordinator.reconcile()
  ok(retry, 'retry settle after mutations')
  assert.equal(coreEvents.length, 1, 'core accepted the snapshotted report once')
  const deliveredEvent = coreEvents[0]
  assert.equal(deliveredEvent.key, reportId, 'same reportId sent to core')
  assert.equal(JSON.stringify(deliveredEvent), JSON.stringify(snapshot), 'retry sent the exact same immutable event payload')
  assert.equal(deliveredEvent.summary, snapshot.summary, 'summary byte-identical after rename/move/stop change')
  assert.deepEqual(deliveredEvent.payloadRef, snapshot.payloadRef, 'payloadRef byte-identical')
  assert.equal(core.size, 1, 'core dedupe holds one print for the reportId (no wake-conflict)')
  assert.equal(String(deliveredEvent.summary).includes('Renamed after legacy snapshot'), false, 'mutable title not rendered on retry')
  watch = h.watch(a.taskId)
  assert.equal(pendingIntentsOf(watch).length, 0, 'pending cleared after successful delivery')
  assert.equal(watch.pending?.notification, undefined)
  assert.equal(watch.pending?.notifications === undefined || watch.pending.notifications.length === 0, true)
  assert.equal(watch.notified.length, 1, 'notified ledger records the delivery')
  assert.equal(watch.notified[0].fingerprint, fingerprint)
  assert.equal(watch.notified[0].runId, watch.runs.find((run) => run.reply?.fingerprint === fingerprint)?.runId)
})

test('E2 legacy pending.notification with no matching run is cleared without enqueue', async (t) => {
  let attempts = 0
  const h = await coordinatorHarness(t, {
    coordinatorOptions: {
      enqueueForProject: async () => { attempts += 1; throw new Error('should not be called') },
    },
  })
  const out = await h.addWatch(makeWatchInput({ stop: { notAfter: { date: '2026-12-31' } } }), { title: 'Legacy missing run' })
  ok(out, 'precondition: add active watch')
  const id = out.created[0].id
  h.setHistory({ records: [] })
  const reportId = 'wn_legacy_missing'
  const fingerprint = 'sha256:' + 'e'.repeat(64)
  await h.seedDocChange((doc) => ({
    ...doc,
    tasks: doc.tasks.map((task) => (task.id === id
      ? { ...task, watch: { ...task.watch, runs: [], lastRun: undefined, notified: [], pending: { notification: { reportId, fingerprint, at: NOW } } } }
      : task)),
  }))
  assert.equal(Array.isArray(h.watch(id).pending.notifications), false)
  const attemptsBefore = attempts
  const rc = await h.coordinator.reconcile()
  ok(rc, 'reconcile clears unresolvable legacy pending')
  assert.equal(attempts, attemptsBefore, 'no enqueue attempted for legacy pending with no matching run')
  assert.equal(attempts, 0)
  const watch = h.watch(id)
  assert.equal(pendingIntentsOf(watch).length, 0, 'unresolvable legacy pending cleared')
  assert.equal(watch.pending?.notification, undefined)
  assert.equal(watch.notified.length, 0, 'nothing added to notified')
  assert.equal(watch.runs.length, 0, 'no run fabricated for missing match')
})
