// Audit regression tests for the Watch coordinator: overlap ordering, B4 catalog fail-closed,
// B5 conversion crash/cleanup, B6 pending notification queue, M1-M5, M10 and minor 4-6.
import assert from 'node:assert/strict'
import { test } from 'node:test'
import { activeWatch, clone, coordinatorHarness, FIXTURE_MANIFESTS, foundResult, fixtureLiveToolDefinitions, makeWatchInput, NOW, SCHEDULED_AT } from './watch-slice-a/helpers.mjs'
import { WATCH_LIMITS } from '../src/watch/constants.js'
import { WATCH_FINISH_REFUSAL } from '../src/watch/finish-contract.js'
import { validateWatchInput } from '../src/watch/validation.js'
import { provideWatchHost } from '../src/watch/host-port.js'

const ok = (result, label) => assert.equal(result?.ok, true, label + ': ' + JSON.stringify(result))
const failed = (result, label) => assert.equal(result?.ok, false, label + ': ' + JSON.stringify(result))
const fpOf = (watch, index = 0) => watch.runs[index]?.reply?.fingerprint
const pendingQueue = (watch) => watch.pending?.notifications ?? []

async function overlapHarness(t) {
  const h = await coordinatorHarness(t)
  const a = await activeWatch(h, { input: makeWatchInput({ stop: { notAfter: { date: '2026-12-31' } } }) })
  const occOld = '2026-12-24T20:00:00.000Z'
  const occNew = '2026-12-24T20:15:00.000Z'
  const oldReceipt = { scheduledAt: occOld, deliveredAt: '2026-12-24T20:00:05.000Z', messageId: 'msg-old', targetSessionId: 'sess-old' }
  const newReceipt = { scheduledAt: occNew, deliveredAt: '2026-12-24T20:15:05.000Z', messageId: 'msg-new', targetSessionId: 'sess-new' }
  h.setHistory({ records: [oldReceipt, newReceipt] })
  const reqOld = a.request(foundResult({ evidence: 'message-id:<old@example>', excerpt: 'Old reply' }), { occurrenceAt: occOld, messageId: 'msg-old', sessionId: 'sess-old' })
  const reqNew = a.request(foundResult({ evidence: 'message-id:<new@example>', excerpt: 'New reply' }), { occurrenceAt: occNew, messageId: 'msg-new', sessionId: 'sess-new' })
  return { h, a, occOld, occNew, reqOld, reqNew }
}

function assertOldAuthoritative({ h, a, occOld, occNew, oldAck, newAck }) {
  assert.equal(oldAck.ok, true, 'old finish ack: ' + JSON.stringify(oldAck))
  assert.equal(oldAck.outcome, 'found', 'earlier occurrence O1 is authoritative')
  assert.equal(oldAck.stop, null)
  assert.equal(newAck.ok, true, 'new finish ack: ' + JSON.stringify(newAck))
  assert.equal(newAck.outcome, 'error', 'later occurrence O2 delivered while O1 ran is error/overlap')
  assert.equal(newAck.stop, null)
  const watch = h.watch(a.taskId)
  assert.equal(watch.runs.length, 2)
  assert.equal(watch.runs.filter((run) => run.outcome === 'found').length, 1)
  const overlap = watch.runs.find((run) => run.reason === 'overlap')
  assert.ok(overlap, 'overlap run recorded: ' + JSON.stringify(watch.runs))
  assert.equal(overlap.state, 'error')
  assert.equal(overlap.outcome, 'error')
  assert.equal(overlap.occurrenceAt, Date.parse(occNew), 'the later occurrence is the ignored overlap')
  assert.equal(h.delivered.length, 1, 'exactly one report delivered')
  assert.match(String(h.delivered[0].event.summary), /Old reply/)
  assert.doesNotMatch(String(h.delivered[0].event.summary), /New reply/)
  assert.equal(watch.notified.length, 1)
  const found = watch.runs.find((run) => run.outcome === 'found')
  assert.equal(watch.notified[0].fingerprint, found.reply.fingerprint)
}

test('overlap: O1 20:00 delivered then O2 20:15 delivered while O1 runs; O1 finishes first then O2 => O1 found + one report, O2 error/overlap', async (t) => {
  const { h, a, occOld, occNew, reqOld, reqNew } = await overlapHarness(t)
  h.setClock(Date.parse('2026-12-24T20:16:00.000Z'))
  const oldAck = await h.coordinator.finish(reqOld)
  assert.equal(oldAck.ok, true, JSON.stringify(oldAck))
  assert.equal(oldAck.outcome, 'found', 'O1 remains authoritative even though O2 was delivered at D2 20:15:05 before O1 completed at 20:16')
  h.setClock(Date.parse('2026-12-24T20:17:00.000Z'))
  const newAck = await h.coordinator.finish(reqNew)
  assertOldAuthoritative({ h, a, occOld, occNew, oldAck, newAck })
})

test('overlap reverse finish order: O2 finishes first while O1 still runs, then O1 finishes => O1 found + one report, O2 error/overlap', async (t) => {
  const { h, a, occOld, occNew, reqOld, reqNew } = await overlapHarness(t)
  h.setClock(Date.parse('2026-12-24T20:16:00.000Z'))
  const newAck = await h.coordinator.finish(reqNew)
  assert.equal(newAck.ok, true, JSON.stringify(newAck))
  assert.equal(newAck.outcome, 'error', 'later occurrence finishing first while earlier is still running is overlap, not found')
  assert.equal(h.delivered.length, 0, 'overlap finish sends nothing')
  h.setClock(Date.parse('2026-12-24T20:17:00.000Z'))
  const oldAck = await h.coordinator.finish(reqOld)
  assertOldAuthoritative({ h, a, occOld, occNew, oldAck, newAck })
})

test('B4 activation: catalog unavailable never calls schedule.create; card fails closed without duplicate marker', async (t) => {
  let catalogDown = true
  const h = await coordinatorHarness(t, {
    catalog: (entries) => { if (catalogDown) throw new Error('catalog unavailable'); return entries },
  })
  h.clearCalls()
  const out = await h.addWatch(makeWatchInput(), { title: 'Activation catalog down' })
  ok(out, 'card creation result')
  const id = out.created[0].id
  assert.equal(h.callsOf('create').length, 0, 'no Host schedule created while catalog is unavailable')
  assert.equal(h.records.size, 0)
  const watch = h.watch(id)
  assert.equal(watch.hostSchedule, undefined)
  assert.equal(watch.lifecycle.state, 'error', 'activation records an error/retry state instead of active')
  assert.ok(h.callsOf('catalog').length >= 1, 'catalog was consulted before create')
  catalogDown = false
  h.clearCalls()
  const rc = await h.coordinator.reconcile()
  ok(rc, 'reconcile after catalog recovers')
  assert.equal(h.callsOf('create').length <= 1, true, 'at most one create after recovery')
  assert.equal(h.records.size, 1, 'exactly one active marker schedule exists')
  assert.equal(h.watch(id).lifecycle.state, 'active')
})

test('B4 convert: catalog unavailable refuses conversion and never creates a second/orphan schedule', async (t) => {
  const base = await coordinatorHarness(t)
  const workId = await base.addWork('Legacy convert catalog')
  const doc = clone(base.doc())
  const card = doc.tasks.find((task) => task.id === workId)
  Object.assign(card, {
    kind: 'watching', status: 'watching', title: 'Legacy convert catalog', note: 'keep',
    watch: { id: 'wa_legacy', hookId: 'wh_legacy', title: 'Legacy timer', kind: 'timer', state: 'armed', dueAt: NOW + 60_000 },
  })
  doc.watchHooks = [{ id: 'wh_legacy', title: 'Legacy timer', kind: 'timer', delayMs: 60_000 }]
  let catalogDown = true
  const h = await coordinatorHarness(t, { doc, catalog: (entries) => { if (catalogDown) throw new Error('catalog unavailable'); return entries } })
  const beforeTask = clone(h.task(workId))
  const beforeHooks = clone(h.doc().watchHooks)
  const out = await h.convert({ id: workId, watch: makeWatchInput() })
  failed(out, 'convert with catalog down')
  assert.equal(out.code, 'watch-schedule-failed')
  assert.equal(h.callsOf('create').length, 0, 'catalog unavailable never creates a Host schedule')
  assert.equal(h.records.size, 0)
  assert.deepEqual(h.task(workId), beforeTask, 'legacy card unchanged on refusal')
  assert.deepEqual(h.doc().watchHooks, beforeHooks)
})

test('B4 reconcile/finish/inspect with catalog unavailable fail closed; existing single marker never duplicates', async (t) => {
  let catalogDown = false
  const h = await coordinatorHarness(t, {
    catalog: (entries) => { if (catalogDown) throw new Error('catalog unavailable'); return entries },
  })
  const out = await h.addWatch(makeWatchInput(), { title: 'Catalog down reconcile' })
  ok(out, 'precondition add watch')
  const id = out.created[0].id
  const task = h.task(id)
  const scheduleId = task.watch.hostSchedule.scheduleId
  const watchId = task.watch.id
  await h.seedDocChange((doc) => ({
    ...doc,
    tasks: doc.tasks.map((entry) => (entry.id === id
      ? { ...entry, watch: { ...entry.watch, hostSchedule: undefined, lifecycle: { state: 'starting', reason: 'created', changedAt: 1 } } }
      : entry)),
  }))
  const before = clone(h.task(id))
  catalogDown = true
  h.clearCalls()
  const reconciled = await h.coordinator.reconcile()
  failed(reconciled, 'reconcile with catalog unavailable')
  assert.equal(h.callsOf('create').length, 0, 'never creates when catalog unavailable')
  assert.equal(h.records.size, 1, 'still exactly one Host schedule')
  assert.equal(h.records.get(scheduleId).status, 'active')
  assert.deepEqual(h.task(id), before, 'board untouched by failed reconcile')
  assert.equal(h.watch(id).hostSchedule, undefined)

  const request = {
    identity: { scheduleId, occurrenceAt: SCHEDULED_AT, key: JSON.stringify([scheduleId, SCHEDULED_AT]) },
    sessionId: 'sess-1', messageId: 'msg-1', result: foundResult(),
  }
  h.setHistory({ records: [{ scheduledAt: SCHEDULED_AT, deliveredAt: '2026-12-24T20:00:05.000Z', messageId: 'msg-1', targetSessionId: 'sess-1' }] })
  const finished = await h.coordinator.finish(request)
  failed(finished, 'finish with catalog unavailable')
  assert.equal(h.watch(id).runs.length, 0, 'refused finish commits no run')
  assert.equal(h.delivered.length, 0)
  const inspected = await h.coordinator.inspect({ scheduleId })
  failed(inspected, 'inspect by scheduleId with catalog unavailable')
  assert.equal(h.callsOf('create').length, 0, 'finish/inspect never call create')
  assert.equal(h.records.size, 1)

  catalogDown = false
  h.clearCalls()
  const recovered = await h.coordinator.reconcile()
  ok(recovered, 'reconcile after catalog recovery')
  assert.equal(h.callsOf('create').length, 0, 'existing marker adopted without create')
  assert.deepEqual(h.watch(id).hostSchedule, { scheduleId }, 'committed schedule id bound')
  assert.equal(h.watch(id).lifecycle.state, 'active')
  assert.equal(h.records.size, 1, 'never a duplicate active marker')
  assert.equal(h.watch(id).id, watchId)
})

test('B4 reconcile duplicate-marker schedules: extras beyond the committed id are deleted silently (one arg, no actorSessionId) or leave deterministic error', async (t) => {
  const h = await coordinatorHarness(t)
  const out = await h.addWatch(makeWatchInput(), { title: 'Duplicate markers' })
  ok(out, 'precondition add watch')
  const id = out.created[0].id
  const watch = h.watch(id)
  const committedId = watch.hostSchedule.scheduleId
  const committed = clone(h.records.get(committedId))
  const marker = committed.prompt.split('\n')[0]
  assert.equal(marker, '[fishball-watch] watch_id=' + watch.id)
  const duplicate = { ...committed, id: 'schedule-duplicate', updatedAt: 'u9' }
  h.records.set(duplicate.id, duplicate)
  const foreign = { ...committed, id: 'schedule-foreign', prompt: 'not a fishball watch prompt', updatedAt: 'u9' }
  h.records.set(foreign.id, foreign)
  h.clearCalls()
  const rc = await h.coordinator.reconcile()
  ok(rc, 'reconcile duplicate markers')
  assert.equal(h.callsOf('create').length, 0, 'duplicate marker cleanup never creates')
  if (h.records.has('schedule-duplicate')) {
    assert.equal(h.watch(id).lifecycle.state, 'error', 'an undeleted duplicate must surface deterministic error, never silent active duplicate')
  } else {
    const deletes = h.callsOf('edit').filter((args) => args[0]?.action === 'delete')
    const dupDelete = deletes.find((args) => args[0]?.id === 'schedule-duplicate')
    assert.ok(dupDelete, 'duplicate marker schedule deleted: ' + JSON.stringify(h.callsOf('edit')))
    assert.equal(dupDelete.length, 1, 'delete edit takes one argument')
    assert.equal(Object.hasOwn(dupDelete[0], 'actorSessionId'), false, 'delete is silent (no actorSessionId)')
    assert.equal(dupDelete[0].expectedUpdatedAt, 'u9')
  }
  assert.equal(h.records.has(committedId), true, 'committed schedule kept')
  assert.equal(h.records.get(committedId).status, 'active')
  assert.equal(h.records.has('schedule-foreign'), true, 'non-Fishball schedule never touched')
  assert.equal(h.records.has('schedule-duplicate') && h.records.get('schedule-duplicate').status === 'active', false, 'no second active marker remains')
})

test('B5 conversion persists a durable starting intent with stable watch.id before Host create', async (t) => {
  const base = await coordinatorHarness(t)
  const workId = await base.addWork('Legacy durable intent')
  const doc = clone(base.doc())
  const card = doc.tasks.find((task) => task.id === workId)
  Object.assign(card, {
    kind: 'watching', status: 'watching', title: 'Legacy durable intent', note: 'keep',
    watch: { id: 'wa_legacy', hookId: 'wh_legacy', title: 'Legacy timer', kind: 'timer', state: 'armed', dueAt: NOW + 60_000 },
  })
  doc.watchHooks = [{ id: 'wh_legacy', title: 'Legacy timer', kind: 'timer', delayMs: 60_000 }]
  const h = await coordinatorHarness(t, { doc })
  let atCreate = null
  const originalCreate = h.schedule.create.bind(h.schedule)
  h.schedule.create = async (...args) => {
    atCreate = clone(h.doc())
    return originalCreate(...args)
  }
  const out = await h.convert({ id: workId, watch: makeWatchInput() })
  ok(out, 'convert succeeds')
  assert.ok(atCreate, 'create was called')
  const created = h.records.get(h.watch(workId).hostSchedule.scheduleId)
  const marker = created.prompt.split('\n')[0]
  assert.match(marker, /^\[fishball-watch\] watch_id=w_/)
  const watchId = marker.split('watch_id=')[1]
  assert.equal(h.watch(workId).id, watchId, 'final converted watch id is the stable intent id')
  const during = JSON.stringify(atCreate)
  assert.ok(during.includes(watchId), 'durable conversion intent with stable watch.id persisted in board doc before Host create: ' + during.slice(0, 500))
  assert.ok(atCreate.watchConversions && atCreate.watchConversions[watchId], 'watchConversions intent exists during Host create')
  assert.equal(atCreate.watchConversions[watchId].taskId, workId)
  assert.equal(atCreate.watchConversions[watchId].scheduleId, undefined, 'intent persisted before schedule id was known')
  assert.equal(h.doc().watchConversions?.[watchId], undefined, 'intent cleared after successful conversion commit')
})

test('B5 conversion crash after schedule.create + failed schedule delete keeps intent; retry uses same watchId and leaves no ownerless active marker', async (t) => {
  const base = await coordinatorHarness(t)
  const workId = await base.addWork('Legacy crash convert')
  const doc = clone(base.doc())
  const card = doc.tasks.find((task) => task.id === workId)
  Object.assign(card, {
    kind: 'watching', status: 'watching', title: 'Legacy crash convert', note: 'keep',
    watch: { id: 'wa_legacy', hookId: 'wh_legacy', title: 'Legacy timer', kind: 'timer', state: 'armed', dueAt: NOW + 60_000 },
  })
  doc.watchHooks = [{ id: 'wh_legacy', title: 'Legacy timer', kind: 'timer', delayMs: 60_000 }]
  let failDeletes = true
  const h = await coordinatorHarness(t, { doc, editFailAt: (_attempt, request) => failDeletes && request?.action === 'delete' })
  const expectedVersion = h.task(workId).version
  const originalCreate = h.schedule.create.bind(h.schedule)
  let bumped = false
  h.schedule.create = async (...args) => {
    const created = await originalCreate(...args)
    if (!bumped) {
      bumped = true
      await h.seedDocChange((current) => ({
        ...current,
        tasks: current.tasks.map((task) => task.id === workId ? { ...task, version: task.version + 1 } : task),
      }))
    }
    return created
  }
  const failedConvert = await h.convert({ id: workId, watch: makeWatchInput(), expectedVersion })
  failed(failedConvert, 'convert with stale board commit and failed delete')
  const orphan = [...h.records.values()][0]
  assert.ok(orphan, 'orphan Host schedule remains after failed delete')
  const watchId = orphan.prompt.split('\n')[0].split('watch_id=')[1]
  assert.match(watchId, /^w_/)
  assert.equal(h.task(workId).watch.schema, undefined, 'legacy task not converted')
  assert.ok(JSON.stringify(h.doc()).includes(watchId), 'conversion intent kept for cleanup/retry')
  assert.equal(h.task(workId).watch.hostSchedule, undefined)

  failDeletes = false
  h.clearCalls()
  const retried = await h.convert({ id: workId, watch: makeWatchInput(), expectedVersion: h.task(workId).version })
  ok(retried, 'retry conversion')
  const converted = h.watch(workId)
  assert.equal(converted.schema, 2)
  assert.equal(converted.id, watchId, 'retry reuses the exact stable watchId')
  assert.ok(converted.hostSchedule?.scheduleId, 'converted task owns a Host schedule')
  assert.equal(h.records.size, 1, 'exactly one active Host schedule remains (no duplicate/orphan)')
  const [only] = [...h.records.values()]
  assert.equal(only.id, converted.hostSchedule.scheduleId)
  assert.equal(only.prompt.split('\n')[0], '[fishball-watch] watch_id=' + watchId)
  assert.equal(h.doc().watchConversions?.[watchId], undefined, 'conversion intent cleared after retry success')
})

test('B5 reconcile deletes Fishball-marker orphan schedules with no board owner, retries on delete failure, and never touches foreign schedules', async (t) => {
  const h = await coordinatorHarness(t)
  const out = await h.addWatch(makeWatchInput(), { title: 'Owned watch' })
  ok(out, 'precondition add watch')
  const ownedId = h.watch(out.created[0].id).hostSchedule.scheduleId
  const template = clone(h.records.get(ownedId))
  const orphan = { ...template, id: 'schedule-orphan', prompt: '[fishball-watch] watch_id=w_orphan123\nrest of prompt', updatedAt: 'u1', status: 'active' }
  const foreign = { ...template, id: 'schedule-foreign', prompt: 'someone else schedule', updatedAt: 'u1', status: 'active' }
  h.records.set(orphan.id, orphan)
  h.records.set(foreign.id, foreign)
  let failDeletes = true
  const originalEdit = h.schedule.edit.bind(h.schedule)
  h.schedule.edit = async (...args) => {
    const request = args[0] ?? {}
    if (failDeletes && request.action === 'delete') {
      h.calls.push({ method: 'edit', args: clone(args) })
      throw new Error('schedule backend unavailable')
    }
    return originalEdit(...args)
  }
  const first = await h.coordinator.reconcile()
  ok(first, 'first reconcile tolerates delete failure')
  assert.equal(h.records.has('schedule-orphan'), true, 'orphan remains while delete fails')
  assert.equal(h.records.has(ownedId), true)
  assert.equal(h.records.has('schedule-foreign'), true)
  failDeletes = false
  h.clearCalls()
  const second = await h.coordinator.reconcile()
  ok(second, 'second reconcile retries delete')
  assert.equal(h.records.has('schedule-orphan'), false, 'orphan Fishball-marker schedule deleted on retry')
  const deletes = h.callsOf('edit').filter((args) => args[0]?.action === 'delete')
  const orphanDelete = deletes.find((args) => args[0]?.id === 'schedule-orphan')
  assert.ok(orphanDelete, 'delete call recorded for orphan: ' + JSON.stringify(h.callsOf('edit')))
  assert.equal(orphanDelete.length, 1, 'delete edit is one-argument/silent')
  assert.equal(Object.hasOwn(orphanDelete[0], 'actorSessionId'), false)
  assert.equal(h.records.has(ownedId), true, 'owned schedule kept')
  assert.equal(h.records.has('schedule-foreign'), true, 'non-Fishball schedule untouched')
  assert.equal(h.watch(out.created[0].id).lifecycle.state, 'active', 'owned watch unaffected')
})

test('B6 pending notifications FIFO: A pending then B found both deliver in order after recovery, no loss; duplicate checks inspect all pending', async (t) => {
  let failUntil = 3
  const h = await coordinatorHarness(t, { enqueueFailAt: (attempt) => attempt <= failUntil })
  const a = await activeWatch(h, { input: makeWatchInput({ stop: { notAfter: { date: '2026-12-31' } } }) })
  const replyA = foundResult({ evidence: 'message-id:<venue-a@example>', excerpt: 'Reply A excerpt' })
  const replyB = foundResult({ evidence: 'message-id:<venue-b@example>', excerpt: 'Reply B excerpt', sender: 'Mia Chen <mia@example.com>' })
  const ackA = await h.coordinator.finish(a.request(replyA))
  ok(ackA, 'finish A')
  assert.equal(ackA.outcome, 'found')
  let watch = h.watch(a.taskId)
  assert.ok(Array.isArray(watch.pending.notifications), 'pending.notifications is an array queue: ' + JSON.stringify(watch.pending))
  assert.equal(watch.pending.notifications.length, 1)
  const intentA = clone(watch.pending.notifications[0])
  assert.match(intentA.reportId, /^wn_/)
  assert.ok(intentA.event, 'immutable event snapshot stored with intent')
  assert.equal(h.delivered.length, 0, 'A held pending by failed enqueue')
  const occurrenceB = '2026-12-24T21:00:00.000Z'
  h.setHistory({ records: [{ scheduledAt: occurrenceB, deliveredAt: '2026-12-24T21:00:05.000Z', messageId: 'msg-b', targetSessionId: 'sess-b' }] })
  const ackB = await h.coordinator.finish(a.request(replyB, { occurrenceAt: occurrenceB, messageId: 'msg-b', sessionId: 'sess-b' }))
  ok(ackB, 'finish B')
  assert.equal(ackB.outcome, 'found')
  watch = h.watch(a.taskId)
  assert.equal(watch.pending.notifications.length, 2, 'both A and B pending, FIFO queue does not overwrite A')
  const reportIdB = watch.pending.notifications[1].reportId
  assert.deepEqual(watch.pending.notifications.map((intent) => intent.reportId), [intentA.reportId, reportIdB])
  assert.notEqual(watch.pending.notifications[0].fingerprint, watch.pending.notifications[1].fingerprint)
  assert.equal(h.delivered.length, 0)
  const occurrenceDup = '2026-12-24T22:00:00.000Z'
  h.setHistory({ records: [{ scheduledAt: occurrenceDup, deliveredAt: '2026-12-24T22:00:05.000Z', messageId: 'msg-dup', targetSessionId: 'sess-dup' }] })
  const dupAck = await h.coordinator.finish(a.request(replyA, { occurrenceAt: occurrenceDup, messageId: 'msg-dup', sessionId: 'sess-dup' }))
  ok(dupAck, 'duplicate A while pending')
  assert.equal(dupAck.outcome, 'duplicate')
  assert.equal(h.watch(a.taskId).pending.notifications.length, 2, 'duplicate adds no pending intent')

  failUntil = 0
  const rc = await h.coordinator.reconcile()
  ok(rc, 'reconcile drains pending queue')
  assert.equal(h.delivered.length, 2, 'both A and B delivered after recovery')
  assert.equal(h.delivered[0].event.key, intentA.reportId, 'A delivered first with its original reportId')
  assert.equal(h.delivered[1].event.key, reportIdB, 'B delivered second with its original reportId')
  assert.match(String(h.delivered[0].event.summary), /Reply A excerpt/)
  assert.match(String(h.delivered[1].event.summary), /Reply B excerpt/)
  const after = h.watch(a.taskId)
  assert.deepEqual(after.pending, {}, 'queue cleared after both accepted')
  assert.equal(after.notified.length, 2, 'notified ledger records both fingerprints')
  assert.deepEqual(after.notified.map((entry) => entry.fingerprint), [intentA.fingerprint, watch.runs.find((run) => run.reply?.fingerprint === after.notified[1].fingerprint) ? after.notified[1].fingerprint : after.notified[1].fingerprint])
  assert.deepEqual(after.notified.map((entry) => entry.fingerprint), [intentA.fingerprint, after.notified[1].fingerprint], 'notified preserves FIFO delivery order A then B')
})

test('B6 exact fingerprint resolution only: pending intent never falls back to an unrelated lastRun', async (t) => {
  const h = await coordinatorHarness(t, { enqueueFailAt: (attempt) => attempt === 1 })
  const a = await activeWatch(h, { input: makeWatchInput({ stop: { notAfter: { date: '2026-12-31' } } }) })
  const ack = await h.coordinator.finish(a.request(foundResult()))
  ok(ack, 'finish found with pending')
  const pending = clone(h.watch(a.taskId).pending.notifications[0])
  assert.equal(h.delivered.length, 0)
  const unrelatedRun = {
    runId: 'wr_unrelated', occurrenceAt: Date.parse(SCHEDULED_AT) - 3_600_000,
    deliveredAt: Date.parse(SCHEDULED_AT) - 3_595_000, sessionId: 'sess-other', completedAt: NOW,
    state: 'succeeded', outcome: 'found', reason: null,
    reply: { fingerprint: 'sha256:' + 'f'.repeat(64), source: 'slack:fixture', conversation: 'Unrelated', sender: 'Other', receivedAt: '', excerpt: 'UNRELATED EXCERPT', evidence: 'message-id:<unrelated@example>' },
  }
  await h.seedDocChange((doc) => ({
    ...doc,
    tasks: doc.tasks.map((task) => task.id === a.taskId ? {
      ...task,
      watch: {
        ...task.watch,
        runs: [clone(unrelatedRun)],
        lastRun: clone(unrelatedRun),
        pending: { notifications: [{ ...pending, event: undefined, fingerprint: 'sha256:' + 'e'.repeat(64) }] },
      },
    } : task),
  }))
  h.clearCalls()
  const rc = await h.coordinator.reconcile()
  ok(rc, 'reconcile with missing exact run')
  assert.equal(h.delivered.length, 0, 'never sends the unrelated lastRun reply under the pending reportId')
  const after = h.watch(a.taskId)
  assert.equal(pendingQueue(after).length, 0, 'unresolvable pending intent is cleared safely')
  assert.equal(after.notified.length, 0)
})

test('B6 bounded FIFO queue refuses pending-full at WATCH_LIMITS.pendingNotifications keeping all queued intents; after clearing, the next found finish succeeds', async (t) => {
  let failEnqueue = true
  const h = await coordinatorHarness(t, { enqueueFailAt: () => failEnqueue })
  const a = await activeWatch(h, { input: makeWatchInput({ stop: { notAfter: { date: '2026-12-31' } } }) })
  const limit = WATCH_LIMITS.pendingNotifications
  assert.equal(limit > 0, true)
  const start = Date.parse(SCHEDULED_AT)
  const receipts = []
  const finishAt = async (index) => {
    const occurrenceAt = new Date(start + index * 15 * 60_000).toISOString()
    const messageId = 'msg-cap-' + index
    const sessionId = 'sess-cap-' + index
    receipts.push({ scheduledAt: occurrenceAt, deliveredAt: new Date(start + index * 15 * 60_000 + 5000).toISOString(), messageId, targetSessionId: sessionId })
    h.setHistory({ records: receipts })
    h.setClock(start + index * 15 * 60_000 + 10_000)
    return h.coordinator.finish(a.request(foundResult({ evidence: 'message-id:<cap-' + index + '@example>', excerpt: 'Cap reply ' + index }), { occurrenceAt, messageId, sessionId }))
  }
  for (let index = 0; index < limit; index += 1) {
    const ack = await finishAt(index)
    ok(ack, 'cap finish ' + index)
    assert.equal(ack.outcome, 'found')
  }
  const atLimit = h.watch(a.taskId)
  assert.equal(pendingQueue(atLimit).length, limit, 'queue at the configured limit')
  const ids = pendingQueue(atLimit).map((intent) => intent.reportId)
  assert.equal(new Set(ids).size, limit, 'all queued intents distinct')
  assert.match(String(pendingQueue(atLimit)[0].event.summary), /Cap reply 0/)
  const runsAtLimit = atLimit.runs.length
  const overflowAck = await finishAt(limit)
  assert.equal(overflowAck.ok, false, 'overflow finish must be refused: ' + JSON.stringify(overflowAck))
  assert.equal(overflowAck.code, WATCH_FINISH_REFUSAL.pendingFull)
  assert.equal(overflowAck.code, 'pending-full')
  assert.equal(overflowAck.retryable, true)
  const afterOverflow = h.watch(a.taskId)
  assert.equal(pendingQueue(afterOverflow).length, limit, 'queue still bounded at the configured limit')
  assert.deepEqual(pendingQueue(afterOverflow).map((intent) => intent.reportId), ids, 'all existing intents kept in FIFO order; oldest intact')
  assert.match(String(pendingQueue(afterOverflow)[0].event.summary), /Cap reply 0/, 'oldest intent was not dropped')
  assert.equal(afterOverflow.runs.length, runsAtLimit, 'refused overflow records no new run')
  assert.deepEqual(afterOverflow.notified, [], 'refused overflow records no notified entry')
  assert.equal(h.delivered.length, 0)

  failEnqueue = false
  for (let sweep = 0; sweep < 5 && pendingQueue(h.watch(a.taskId)).length > 0; sweep += 1) {
    const cleared = await h.coordinator.reconcile()
    ok(cleared, 'reconcile clears queued notifications after core recovers')
  }
  assert.equal(pendingQueue(h.watch(a.taskId)).length, 0, 'queue cleared')
  assert.equal(h.delivered.length, limit)
  receipts.length = 0
  const nextAck = await finishAt(limit + 1)
  ok(nextAck, 'next found finish succeeds once queue has room')
  assert.equal(nextAck.outcome, 'found')
  assert.ok(h.watch(a.taskId).runs.some((run) => run.reply?.excerpt === 'Cap reply ' + (limit + 1)), 'accepted finish recorded its run in the bounded ledger')
  assert.equal(h.delivered.length, limit + 1)
})

test('M1 Owner Stop latch: report notification stays pending while Host schedule is still silently paused', async (t) => {
  const h = await coordinatorHarness(t)
  const a = await activeWatch(h)
  await h.seedDocChange((doc) => ({ ...doc, paused: { reason: 'owner-stop', at: NOW } }))
  const ack = await h.coordinator.finish(a.request(foundResult()))
  ok(ack, 'finish found under Stop latch')
  assert.equal(ack.outcome, 'found')
  let watch = h.watch(a.taskId)
  assert.equal(pendingQueue(watch).length, 1, 'report notification held pending')
  const reportId = pendingQueue(watch)[0].reportId
  assert.equal(h.delivered.length, 0, 'chat delivery held by Owner Stop')
  assert.deepEqual(watch.notified, [])
  assert.equal(watch.firstReplyAt, NOW)
  const edits = h.callsOf('edit')
  assert.ok(edits.length >= 1, 'Host schedule pause edit attempted despite Stop latch: ' + JSON.stringify(edits))
  const pauseEdit = edits.find((args) => args[0]?.patch?.active === false)
  assert.ok(pauseEdit, 'active:false edit issued')
  assert.equal(pauseEdit.length, 1, 'pause edit has one argument, no actorSessionId')
  assert.equal(pauseEdit[0].id, a.scheduleId)
  assert.equal(pauseEdit[0].expectedUpdatedAt, 'u1')
  assert.equal(h.records.get(a.scheduleId).status, 'paused', 'Host schedule actually paused while report pending')
  assert.equal(watch.pending.pause, undefined, 'pause intent cleared after Host ack; only notification remains held')

  h.clearCalls()
  const held = await h.coordinator.reconcile()
  ok(held, 'reconcile still holds notification')
  assert.equal(h.delivered.length, 0)
  assert.equal(pendingQueue(h.watch(a.taskId))[0].reportId, reportId)
  assert.equal(h.callsOf('edit').length, 0, 'reconcile does not re-edit already paused Host')
  await h.seedDocChange((doc) => ({ ...doc, paused: null }))
  const released = await h.coordinator.reconcile()
  ok(released, 'reconcile after unpause')
  assert.equal(h.delivered.length, 1, 'report delivered once after unpause')
  assert.equal(h.delivered[0].event.key, reportId)
  const after = h.watch(a.taskId)
  assert.deepEqual(after.pending, {})
  assert.deepEqual(after.lifecycle, { state: 'stopped', reason: 'reply_received', changedAt: NOW })
  assert.equal(after.notified.length, 1)
})

test('M2 retry reuses exact immutable report snapshot after crash-before-clear and task rename/move/stop change; same reportId/print accepted without wake-conflict', async (t) => {
  const coreEvents = []
  const core = new Map()
  let allowEnqueue = false
  const enqueueForProject = async (projectId, events) => {
    if (!allowEnqueue) throw new Error('queue unavailable')
    for (const event of [events].flat()) {
      const print = JSON.stringify({ summary: event.summary, payloadRef: event.payloadRef })
      const existing = core.get(event.key)
      if (existing !== undefined && existing.print !== print) throw Object.assign(new Error('wake-conflict'), { code: 'wake-conflict' })
      if (existing === undefined) core.set(event.key, { print, event: clone(event) })
      coreEvents.push(clone(event))
    }
  }
  const h = await coordinatorHarness(t, { coordinatorOptions: { enqueueForProject } })
  const a = await activeWatch(h, { input: makeWatchInput({ stop: { notAfter: { date: '2026-12-31' } } }) })
  const firstAck = await h.coordinator.finish(a.request(foundResult({ evidence: 'message-id:<snap@example>', excerpt: 'SNAPSHOT EXCERPT' })))
  ok(firstAck, 'first found finish queues the immutable snapshot')
  assert.equal(coreEvents.length, 0, 'failed enqueue stored the pending snapshot')
  let watch = h.watch(a.taskId)
  assert.equal(pendingQueue(watch).length, 1, 'pending intent exists before first accepted delivery')
  const pendingEntry = clone(pendingQueue(watch)[0])
  const reportId = pendingEntry.reportId
  assert.equal(watch.notified.length, 0)
  assert.equal(watch.runs.length, 1)

  // Recovery delivers the snapshot once; core now holds the durable report record.
  allowEnqueue = true
  const firstRecovery = await h.coordinator.reconcile()
  ok(firstRecovery, 'first delivery of pending report')
  assert.equal(coreEvents.length, 1, 'core accepted the first report once')
  const firstEvent = clone(coreEvents[0])
  assert.equal(core.size, 1)
  assert.equal(reportId, firstEvent.key)
  assert.equal(h.watch(a.taskId).notified.length, 1)
  // Simulate a crash after core accepted the report but before the board's clear-pending/notified commit landed:
  // restore the pre-clear pending snapshot and notified ledger from before that commit.
  await h.seedDocChange((doc) => ({
    ...doc,
    tasks: doc.tasks.map((task) => task.id === a.taskId ? {
      ...task,
      watch: { ...task.watch, pending: { ...(task.watch.pending ?? {}), notifications: [clone(pendingEntry)] }, notified: [] },
    } : task),
  }))
  watch = h.watch(a.taskId)
  assert.equal(pendingQueue(watch).length, 1, 'pre-clear pending snapshot restored')
  assert.equal(watch.notified.length, 0, 'notified ledger not cleared by crashed commit')

  await h.seedProject('p_other', 'Other Project')
  await h.seedDocChange((doc) => ({
    ...doc,
    tasks: doc.tasks.map((task) => task.id === a.taskId ? {
      ...task,
      title: 'Renamed after crash',
      project_id: 'p_other',
      watch: { ...task.watch, stop: { whenReplyReceived: true, notAfter: { date: '2026-12-31' } } },
    } : task),
  }))
  assert.equal(h.task(a.taskId).title, 'Renamed after crash')
  const rc = await h.coordinator.reconcile()
  ok(rc, 'reconcile retries pending report')
  assert.equal(coreEvents.length, 2, 'retry sent the report again under the same reportId')
  const retryEvent = coreEvents[1]
  assert.equal(retryEvent.key, reportId)
  assert.equal(retryEvent.summary, firstEvent.summary, 'retry summary is byte-identical to the original snapshot')
  assert.deepEqual(retryEvent.payloadRef, firstEvent.payloadRef, 'retry payloadRef is identical to the original snapshot')
  assert.equal(JSON.stringify(retryEvent), JSON.stringify(firstEvent), 'retry resends the exact same event (same print, no wake-conflict)')
  assert.match(String(retryEvent.summary), /SNAPSHOT EXCERPT/)
  assert.doesNotMatch(String(retryEvent.summary), /Renamed after crash/, 'mutable task title is not re-rendered into the retry report')
  assert.equal(core.size, 1, 'core dedupe by reportId sees the same print as one idempotent record')
  watch = h.watch(a.taskId)
  assert.deepEqual(watch.pending, {})
  assert.equal(watch.notified.length, 1)
})

test('M3 editing stopped Watch is refused watch-state-conflict unless explicitly resumed (stopped reply_received and date_reached ended)', async (t) => {
  {
    const h = await coordinatorHarness(t)
    const a = await activeWatch(h)
    const ack = await h.coordinator.finish(a.request(foundResult()))
    ok(ack, 'stop via reply')
    assert.equal(h.watch(a.taskId).lifecycle.state, 'stopped')
    const before = clone(h.task(a.taskId))
    h.clearCalls()
    const refusedTitle = await h.update({ id: a.taskId, title: 'Revive me' })
    failed(refusedTitle, 'edit stopped title')
    assert.equal(refusedTitle.code, 'watch-state-conflict')
    const refusedWatch = await h.update({ id: a.taskId, watch: makeWatchInput({ schedule: { frequency: { everyMinutes: 30 }, window: { start: '09:00', end: '11:00' }, timeZone: 'Pacific/Auckland' } }) })
    failed(refusedWatch, 'edit stopped watch')
    assert.equal(refusedWatch.code, 'watch-state-conflict')
    assert.equal(h.callsOf('edit').length, 0, 'stopped edit never reaches Host')
    assert.deepEqual(h.task(a.taskId), before, 'board unchanged by refused stopped edits')
  }
  {
    const h = await coordinatorHarness(t)
    const a = await activeWatch(h, { input: makeWatchInput({ stop: { whenReplyReceived: true, notAfter: { date: '2026-12-24' } } }) })
    h.setRecord(a.scheduleId, { status: 'ended' })
    const nextDay = Date.parse('2026-12-24T12:00:00Z')
    h.setClock(nextDay)
    h.advance(nextDay - NOW)
    const rc = await h.coordinator.reconcile()
    ok(rc, 'date stop reconcile')
    assert.deepEqual(h.watch(a.taskId).lifecycle, { state: 'stopped', reason: 'date_reached', changedAt: nextDay })
    const before = clone(h.task(a.taskId))
    h.clearCalls()
    const refused = await h.update({ id: a.taskId, watch: makeWatchInput({ schedule: { frequency: { everyMinutes: 30 }, window: { start: '09:00', end: '11:00' }, timeZone: 'Pacific/Auckland' }, stop: { whenReplyReceived: true, notAfter: { date: '2026-12-31' } } }) })
    failed(refused, 'edit stopped ended watch')
    assert.equal(refused.code, 'watch-state-conflict')
    assert.equal(h.callsOf('edit').length, 0, 'ended Host schedule not edited')
    assert.equal(h.records.get(a.scheduleId).status, 'ended', 'Host stays ended (never reactivated behind stopped lifecycle)')
    assert.deepEqual(h.task(a.taskId), before)
  }
})

test('M3 editing an active/paused Watch whose Host record is ended is rejected watch-state-conflict; reconcile repairs Host prompt/title/rrule drift from board definition', async (t) => {
  {
    const h = await coordinatorHarness(t)
    const a = await activeWatch(h)
    h.setRecord(a.scheduleId, { status: 'ended' })
    const before = clone(h.task(a.taskId))
    h.clearCalls()
    const refused = await h.update({ id: a.taskId, title: 'Do not revive' })
    failed(refused, 'edit with Host ended')
    assert.equal(refused.code, 'watch-state-conflict')
    assert.equal(h.callsOf('edit').length, 0)
    assert.equal(h.records.get(a.scheduleId).status, 'ended', 'Host ended status not reactivated by refused edit')
    assert.deepEqual(h.task(a.taskId), before)
  }
  {
    const h = await coordinatorHarness(t)
    const out = await h.addWatch(makeWatchInput({ stop: { whenReplyReceived: true, notAfter: { date: '2026-12-31' } } }), { title: 'Board title', note: 'board note' })
    ok(out, 'precondition add watch')
    const id = out.created[0].id
    const task = h.task(id)
    const watch = task.watch
    const scheduleId = watch.hostSchedule.scheduleId
    const original = clone(h.records.get(scheduleId))
    assert.match(original.prompt, /Board title/)
    assert.equal(original.title, 'Board title')
    h.setRecord(scheduleId, {
      title: 'Drifted host title',
      prompt: '[fishball-watch] watch_id=' + watch.id + '\ndrifted prompt body',
      rrule: 'DTSTART;TZID=Pacific/Auckland:20261224T090000\nRRULE:FREQ=DAILY;BYHOUR=9;BYMINUTE=0;UNTIL=20261230T105959Z',
    })
    h.clearCalls()
    const rc = await h.coordinator.reconcile()
    ok(rc, 'reconcile repairs drift')
    const repairs = h.callsOf('edit').filter((args) => args[0]?.action === 'update')
    assert.ok(repairs.length >= 1, 'drifted Host schedule edited back to board definition: ' + JSON.stringify(h.callsOf('edit')))
    const repair = repairs[0]
    assert.equal(repair.length, 1, 'repair edit is silent one-arg call')
    assert.equal(repair[0].id, scheduleId)
    assert.equal(repair[0].patch.title, 'Board title', 'title repaired from board task')
    assert.ok(String(repair[0].patch.prompt).includes('Board title') && String(repair[0].patch.prompt).includes('board note'), 'prompt repaired from board definition')
    assert.equal(repair[0].patch.prompt.split('\n')[0], '[fishball-watch] watch_id=' + watch.id)
    assert.ok(repair[0].patch.timing, 'timing drift repaired with compiled board cadence')
    assert.equal(repair[0].patch.timing.rrule, original.rrule, 'repaired rrule matches compiled board definition')
    const after = h.records.get(scheduleId)
    assert.equal(after.title, 'Board title')
    assert.equal(after.prompt, original.prompt)
    assert.equal(after.status, 'active')
    assert.equal(h.watch(id).lifecycle.state, 'active')
  }
})

test('M4 resume of an existing paused Host schedule runs preset precheck first; missing/broken preset refuses and leaves Host paused', async (t) => {
  for (const [label, breakPreset] of [
    ['missing preset', () => async () => { throw Object.assign(new Error('agent-preset/not-found'), { code: 'agent-preset/not-found' }) }],
    ['broken preset', () => async (name) => ({ id: name, broken: 'compile failed' })],
  ]) {
    const h = await coordinatorHarness(t)
    const out = await h.addWatch(makeWatchInput(), { title: 'Resume preset ' + label })
    ok(out, label + ': add watch')
    const id = out.created[0].id
    const scheduleId = h.watch(id).hostSchedule.scheduleId
    const paused = await h.pause(id)
    ok(paused, label + ': pause watch')
    assert.equal(h.records.get(scheduleId).status, 'paused')
    h.agentPresets.resolve = breakPreset()
    h.clearCalls()
    const refused = await h.resume(id)
    failed(refused, label + ': resume refused')
    assert.equal(refused.code, 'watch-preset-unavailable')
    assert.equal(refused.field, 'watch')
    assert.equal(h.callsOf('edit').length, 0, label + ': precheck refuses before any resume edit write')
    assert.equal(h.records.get(scheduleId).status, 'paused', label + ': Host remains paused')
    assert.deepEqual(h.watch(id).lifecycle, { state: 'paused', reason: 'owner', changedAt: NOW }, label + ': board remains paused')
  }
})

test('M5 finish rejects a closed/dropped scheduled Watch even if lifecycle was left active (crash state)', async (t) => {
  const h = await coordinatorHarness(t)
  const a = await activeWatch(h, { input: makeWatchInput({ stop: { notAfter: { date: '2026-12-31' } } }) })
  await h.seedDocChange((doc) => ({
    ...doc,
    tasks: doc.tasks.map((task) => task.id === a.taskId ? { ...task, status: 'dropped' } : task),
  }))
  h.clearCalls()
  const refused = await h.coordinator.finish(a.request(foundResult()))
  failed(refused, 'finish on dropped task')
  assert.ok(typeof refused.code === 'string' && refused.code.length > 0)
  assert.equal(h.watch(a.taskId).runs.length, 0, 'no run committed for a closed task')
  assert.equal(h.watch(a.taskId).firstReplyAt, undefined)
  assert.equal(h.delivered.length, 0, 'no notification from closed task finish')
})

test('M5 drop without a committed hostSchedule resolves the marker schedule: pauses immediately when Host works, persists pause intent when Host edit fails and reconcile retries it, never revives the dropped card', async (t) => {
  // Host available at drop: the marker schedule is paused immediately (no active marker left behind).
  {
    const h = await coordinatorHarness(t)
    const out = await h.addWatch(makeWatchInput(), { title: 'Dropped unlinked watch' })
    ok(out, 'precondition add watch')
    const id = out.created[0].id
    const scheduleId = h.watch(id).hostSchedule.scheduleId
    await h.seedDocChange((doc) => ({
      ...doc,
      tasks: doc.tasks.map((task) => task.id === id ? {
        ...task,
        watch: { ...task.watch, hostSchedule: undefined, lifecycle: { state: 'active', reason: 'created', changedAt: NOW } },
      } : task),
    }))
    h.clearCalls()
    const dropped = await h.update({ id, status: 'dropped' })
    ok(dropped, 'drop scheduled watch without hostSchedule')
    assert.equal(h.task(id).status, 'dropped')
    const afterDrop = h.watch(id)
    assert.deepEqual(afterDrop.lifecycle, { state: 'stopped', reason: 'dropped', changedAt: NOW }, 'dropped lifecycle persisted')
    assert.equal(h.callsOf('create').length, 0, 'dropped watch never creates a new schedule')
    assert.notEqual(h.records.get(scheduleId).status, 'active', 'drop pauses the active marker schedule even without committed hostSchedule')
    assert.equal(afterDrop.pending?.pause, undefined, 'pause settled immediately when Host accepts the edit')
    const pauseEdits = h.callsOf('edit').filter((args) => args[0]?.patch?.active === false)
    assert.ok(pauseEdits.length >= 1, 'marker schedule paused via active:false: ' + JSON.stringify(h.callsOf('edit')))
    assert.equal(pauseEdits[0].length, 1, 'one-arg silent edit')
    assert.equal(Object.hasOwn(pauseEdits[0][0], 'actorSessionId'), false)
    const rc = await h.coordinator.reconcile()
    ok(rc, 'reconcile after drop')
    assert.equal(h.task(id).status, 'dropped')
    assert.deepEqual(h.watch(id).lifecycle, { state: 'stopped', reason: 'dropped', changedAt: NOW }, 'dropped card never revived active')
    assert.notEqual(h.records.get(scheduleId).status, 'active')
  }
  // Host edit failure during drop: pause intent stays durable (pending.pause) and reconcile retries it.
  {
    let failPause = true
    const h = await coordinatorHarness(t, {
      editFailAt: (_attempt, request) => failPause && request?.action === 'update' && request?.patch?.active === false,
    })
    const out = await h.addWatch(makeWatchInput(), { title: 'Dropped unlinked failing host' })
    ok(out, 'precondition add watch')
    const id = out.created[0].id
    const scheduleId = h.watch(id).hostSchedule.scheduleId
    await h.seedDocChange((doc) => ({
      ...doc,
      tasks: doc.tasks.map((task) => task.id === id ? {
        ...task,
        watch: { ...task.watch, hostSchedule: undefined, lifecycle: { state: 'active', reason: 'created', changedAt: NOW } },
      } : task),
    }))
    h.clearCalls()
    const dropped = await h.update({ id, status: 'dropped' })
    ok(dropped, 'drop scheduled watch whose Host pause edit fails')
    const afterDrop = h.watch(id)
    assert.deepEqual(afterDrop.lifecycle, { state: 'stopped', reason: 'dropped', changedAt: NOW })
    assert.equal(afterDrop.pending?.pause?.reason, 'dropped', 'pause intent persisted even without committed hostSchedule when Host edit fails')
    assert.equal(h.records.get(scheduleId).status, 'active', 'Host marker schedule still active after failed edit')
    failPause = false
    h.clearCalls()
    const rc = await h.coordinator.reconcile()
    ok(rc, 'reconcile retries persisted drop pause')
    assert.equal(h.callsOf('create').length, 0, 'reconcile never creates for dropped watch')
    assert.notEqual(h.records.get(scheduleId).status, 'active', 'retried pause stops Host marker schedule')
    const after = h.watch(id)
    assert.equal(h.task(id).status, 'dropped')
    assert.deepEqual(after.lifecycle, { state: 'stopped', reason: 'dropped', changedAt: NOW })
    assert.equal(after.pending?.pause, undefined, 'pending pause cleared after retried Host ack')
    const pauseEdits = h.callsOf('edit').filter((args) => args[0]?.patch?.active === false)
    assert.ok(pauseEdits.length >= 1, 'retry issued active:false edit: ' + JSON.stringify(h.callsOf('edit')))
    assert.equal(pauseEdits[0].length, 1, 'silent one-arg edit')
  }
})

test('M5 crash state: dropped task with lifecycle starting and an uncommitted active marker schedule is paused/stopped by reconcile, never adopted active', async (t) => {
  const h = await coordinatorHarness(t)
  const out = await h.addWatch(makeWatchInput(), { title: 'Dropped crash watch' })
  ok(out, 'precondition add watch')
  const id = out.created[0].id
  const scheduleId = h.watch(id).hostSchedule.scheduleId
  await h.seedDocChange((doc) => ({
    ...doc,
    tasks: doc.tasks.map((task) => task.id === id ? {
      ...task, status: 'dropped',
      watch: { ...task.watch, hostSchedule: undefined, lifecycle: { state: 'starting', reason: 'created', changedAt: 1 } },
    } : task),
  }))
  h.clearCalls()
  const rc = await h.coordinator.reconcile()
  ok(rc, 'reconcile dropped crash state')
  assert.equal(h.callsOf('create').length, 0, 'no create for dropped crash state')
  assert.equal(h.task(id).status, 'dropped')
  assert.equal(h.watch(id).lifecycle.state, 'stopped', 'dropped watch lifecycle stopped, never active')
  assert.equal(h.watch(id).lifecycle.reason, 'dropped')
  assert.notEqual(h.records.get(scheduleId).status, 'active', 'uncommitted active marker schedule paused/stopped')
})

test('M10 Host ended with future notAfter is schedule_lost/error (active and paused), not stopped/date_reached; date boundary still stops', async (t) => {
  for (const state of ['active', 'paused']) {
    const h = await coordinatorHarness(t)
    const a = await activeWatch(h, { input: makeWatchInput({ stop: { whenReplyReceived: true, notAfter: { date: '2026-12-31' } } }) })
    if (state === 'paused') { const p = await h.pause(a.taskId); ok(p, 'pause precondition') }
    h.setRecord(a.scheduleId, { status: 'ended' })
    const rc = await h.coordinator.reconcile()
    ok(rc, state + ': reconcile ended future date')
    const watch = h.watch(a.taskId)
    assert.equal(watch.lifecycle.state, 'error', state + ': ended with future notAfter is error, not stopped')
    assert.equal(watch.lifecycle.reason, 'schedule_lost', state + ': classified schedule_lost')
    assert.equal(h.delivered.length, 0)
  }
  {
    const h = await coordinatorHarness(t)
    const a = await activeWatch(h, { input: makeWatchInput({ stop: { whenReplyReceived: true, notAfter: { date: '2026-12-24' } } }) })
    h.setRecord(a.scheduleId, { status: 'ended' })
    const nextDay = Date.parse('2026-12-24T12:00:00Z')
    h.setClock(nextDay)
    const rc = await h.coordinator.reconcile()
    ok(rc, 'reconcile ended after date passed')
    assert.deepEqual(h.watch(a.taskId).lifecycle, { state: 'stopped', reason: 'date_reached', changedAt: nextDay })
  }
})

test('minor 4: validateWatchInput refuses a schedule with no remaining strictly future occurrence before any board/Host write (add and update)', async (t) => {
  const input = makeWatchInput({
    schedule: { frequency: { everyMinutes: 60 }, window: { start: '09:00', end: '21:00' }, timeZone: 'Pacific/Auckland' },
    stop: { notAfter: { date: '2026-12-24' } },
  })
  const context = {
    task: { id: 't_self' },
    doc: { tasks: [{ id: 't_self', kind: 'watching', status: 'watching' }] },
    manifests: FIXTURE_MANIFESTS,
    connectedMcpServerKeys: ['watch-fixture'],
    absentSourceKinds: ['slack', 'calendar'],
    tools: fixtureLiveToolDefinitions(),
  }
  const atLocal = (hhmmss) => Date.parse('2026-12-24T' + hhmmss + '+13:00')
  assert.equal(validateWatchInput(input, { ...context, now: atLocal('19:59:59') }).stop.notAfter.date, '2026-12-24')
  for (const [label, now] of [
    ['exactly last occurrence', atLocal('20:00:00')],
    ['after window end', atLocal('22:00:00')],
  ]) {
    let thrown
    try { validateWatchInput(input, { ...context, now }) } catch (error) { thrown = error }
    assert.ok(thrown, label + ': validation refuses no-future-occurrence schedule')
    assert.equal(thrown.code, 'invalid-input', label + ': code')
    assert.match(String(thrown.field), /^watch\.(stop\.notAfter\.date|schedule)/, label + ': field names schedule/stop boundary')
  }
  const afterWindow = Date.parse('2026-12-24T09:00:00Z')
  const h = await coordinatorHarness(t, { now: afterWindow })
  h.advance(afterWindow - NOW)
  const before = clone(h.doc())
  h.clearCalls()
  const refusedAdd = await h.addWatch(input, { title: 'No future occurrence' })
  assert.equal(refusedAdd.ok, false, JSON.stringify(refusedAdd))
  assert.equal(refusedAdd.code, 'invalid-input')
  assert.equal(h.doc().revision, before.revision, 'no board revision written')
  assert.deepEqual(h.doc().tasks, before.tasks)
  assert.equal(h.callsOf('create').length, 0, 'no Host schedule created')
  assert.equal(h.callsOf('resolve').length, 0, 'refused before preset/schedule activation')

  const h2 = await coordinatorHarness(t, { now: NOW })
  const added = await h2.addWatch(makeWatchInput(), { title: 'Existing valid watch' })
  ok(added, 'precondition add valid watch')
  const id = added.created[0].id
  const beforeTask = clone(h2.task(id))
  h2.setClock(afterWindow)
  h2.advance(afterWindow - NOW)
  h2.clearCalls()
  const refusedUpdate = await h2.update({ id, watch: input })
  failed(refusedUpdate, 'update to no-future schedule')
  assert.equal(refusedUpdate.code, 'invalid-input')
  assert.equal(h2.callsOf('edit').length, 0, 'no Host edit attempted')
  assert.deepEqual(h2.task(id), beforeTask, 'board watch definition unchanged')
})

test('minor 5: reconcile does not rewrite an identical schedule_lost lifecycle each sweep (stable changedAt and board revision)', async (t) => {
  const h = await coordinatorHarness(t)
  const a = await activeWatch(h, { input: makeWatchInput({ stop: { notAfter: { date: '2026-12-31' } } }) })
  h.records.delete(a.scheduleId)
  const rc1 = await h.coordinator.reconcile()
  ok(rc1, 'first reconcile marks schedule lost')
  const first = clone(h.watch(a.taskId).lifecycle)
  assert.equal(first.state, 'error')
  assert.equal(first.reason, 'schedule_lost')
  assert.equal(first.changedAt, NOW)
  const rev1 = h.doc().revision
  h.setClock(NOW + 120_000)
  h.clearCalls()
  const rc2 = await h.coordinator.reconcile()
  ok(rc2, 'second reconcile sweep')
  assert.deepEqual(h.watch(a.taskId).lifecycle, first, 'identical schedule_lost lifecycle not rewritten with a new changedAt')
  assert.equal(h.doc().revision, rev1, 'no board revision churn on repeated lost sweep')
  h.setClock(NOW + 240_000)
  const rc3 = await h.coordinator.reconcile()
  ok(rc3, 'third reconcile sweep')
  assert.deepEqual(h.watch(a.taskId).lifecycle, first)
  assert.equal(h.doc().revision, rev1)
})

test('minor 6: coordinator history wait is abortable/bounded on a hung history promise; host-port verifies receipt once and coordinator reuses it', async (t) => {
  {
    const h = await coordinatorHarness(t, { coordinatorOptions: { receiptAttempts: 3, receiptDelayMs: 1, historyTimeoutMs: 40 } })
    const a = await activeWatch(h)
    let historyCalls = 0
    h.schedule.history = () => { historyCalls += 1; return new Promise(() => {}) }
    const controller = new AbortController()
    const timer = setTimeout(() => controller.abort(new Error('owner cancelled')), 30)
    const request = { ...a.request(foundResult()), signal: controller.signal }
    let result
    try {
      result = await Promise.race([
        h.coordinator.finish(request),
        new Promise((_, reject) => setTimeout(() => reject(new Error('finish hung on history')), 800)),
      ])
    } finally { clearTimeout(timer) }
    assert.equal(result.ok, false, 'aborted receipt wait refuses: ' + JSON.stringify(result))
    assert.equal(result.code, 'receipt-pending')
    assert.equal(result.retryable, true)
    assert.equal(h.watch(a.taskId).runs.length, 0)
    assert.ok(historyCalls >= 1, 'history was consulted')
  }
  {
    const h = await coordinatorHarness(t, { coordinatorOptions: { receiptAttempts: 2, receiptDelayMs: 1, historyTimeoutMs: 25 } })
    const a = await activeWatch(h)
    h.schedule.history = () => new Promise(() => {})
    const started = Date.now()
    const result = await Promise.race([
      h.coordinator.finish(a.request(foundResult())),
      new Promise((_, reject) => setTimeout(() => reject(new Error('finish hung on history')), 800)),
    ])
    assert.ok(Date.now() - started < 700, 'bounded history timeout completed promptly')
    assert.equal(result.ok, false)
    assert.equal(result.code, 'receipt-pending')
  }
  {
    const h = await coordinatorHarness(t)
    const a = await activeWatch(h)
    const provided = []
    const ctx = {
      provide(name, value) { provided.push({ name, value }); return () => {} },
      get(name) { return name === 'schedule' ? h.schedule : undefined },
    }
    const dispose = provideWatchHost(ctx, { service: () => h.service })
    t.after(() => dispose?.())
    const port = provided.find((item) => item.name === 'fishballWatch')?.value
    assert.ok(port, 'host port provided')
    h.clearCalls()
    const ack = await port.finish(a.request(foundResult()))
    ok(ack, 'host port finish')
    assert.equal(ack.outcome, 'found')
    assert.equal(h.callsOf('history').length, 1, 'receipt verified exactly once via Host port, coordinator did not re-query history')
    assert.equal(h.delivered.length, 1)
  }
})
