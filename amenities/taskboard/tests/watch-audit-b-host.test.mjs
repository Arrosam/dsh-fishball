// Minor 6 coordinator schedule.history waits and Minor 8 real DSH schedule fake shapes.
import assert from 'node:assert/strict'
import { test } from 'node:test'

import { activeWatch, clone, coordinatorHarness, makeWatchInput, NOW } from './watch-slice-a/helpers.mjs'
import { WATCH_FINISH_REFUSAL } from '../src/watch/finish-contract.js'
import { pinnedFixtureDefinitions } from './watch-audit-b-fixtures.mjs'

const json = (value) => JSON.stringify(value)

function installLiveHealthy(h) {
  const services = {
    mcpManager: { list: () => [{ name: 'watch-fixture', configured: true, status: { state: 'connected', connectedAt: 1 } }] },
    tools: { getAll: () => pinnedFixtureDefinitions() },
  }
  const originalGet = h.ctx.get.bind(h.ctx)
  h.ctx.get = (name) => (Object.hasOwn(services, name) ? services[name] : originalGet(name))
  Object.assign(h.ctx, services)
}

/** Make the shared fake schedule behave like the real DSH ScheduleService for shapes under test. */
function useRealScheduleShapes(h) {
  const editRequests = []
  h.schedule.view = async (request, callsLength) => {
    void callsLength
    const id = request?.id ?? request
    const record = h.records.get(id)
    return record ? clone(record) : { id, code: 'schedule_not_found' }
  }
  h.schedule.edit = async (request) => {
    editRequests.push(clone(request))
    const record = h.records.get(request.id)
    if (!record) return { id: request.id, code: 'schedule_not_found' }
    if (request.expectedUpdatedAt !== undefined && (record.updatedAt ?? null) !== request.expectedUpdatedAt) {
      return { id: request.id, code: 'schedule_conflict' }
    }
    if (request.action === 'delete') {
      h.records.delete(request.id)
      return { id: request.id, deleted: true }
    }
    const patch = request.patch ?? {}
    const next = { ...record, ...clone(patch), updatedAt: 'u' + (editRequests.length + 1) }
    if (patch.timing) next.rrule = patch.timing.rrule
    if (patch.active === false) next.status = 'paused'
    if (patch.active === true) next.status = 'active'
    h.records.set(record.id, next)
    return clone(next)
  }
  return { editRequests }
}

test('Minor 6 coordinator: hung schedule.history is abortable and does not hang finish', { timeout: 10000 }, async (t) => {
  const h = await coordinatorHarness(t, { coordinatorOptions: { receiptAttempts: 1, receiptDelayMs: 0, receiptMaxDelayMs: 0 } })
  installLiveHealthy(h)
  const a = await activeWatch(h)
  h.schedule.history = () => new Promise(() => {})
  const controller = new AbortController()
  const timer = setTimeout(() => controller.abort(new Error('test abort')), 30)
  const started = Date.now()
  const result = await h.coordinator.finish({
    ...a.request({ status: 'none', coverage: ['slack:fixture'] }),
    signal: controller.signal,
  })
  clearTimeout(timer)
  const elapsed = Date.now() - started
  assert.equal(result?.ok, false, 'aborted hung history refuses: ' + json(result))
  assert.equal(result.code, WATCH_FINISH_REFUSAL.receiptPending, 'receipt pending while unverified')
  assert.equal(result.retryable, true)
  assert.ok(elapsed < 1500, 'coordinator aborts hung history promptly: ' + elapsed + 'ms')
  assert.equal(h.watch(a.taskId).runs.length, 0, 'no run committed for aborted hung history')
  assert.equal(h.delivered.length, 0)
})

test('Minor 6 coordinator: hung schedule.history is timeout bounded and finish settles without a run', { timeout: 12000 }, async (t) => {
  const h = await coordinatorHarness(t, { coordinatorOptions: { receiptAttempts: 1, receiptDelayMs: 0, receiptMaxDelayMs: 0 } })
  installLiveHealthy(h)
  const a = await activeWatch(h)
  h.schedule.history = () => new Promise(() => {})
  const started = Date.now()
  const result = await h.coordinator.finish(a.request({ status: 'none', coverage: ['slack:fixture'] }))
  const elapsed = Date.now() - started
  assert.equal(result?.ok, false, 'hung history times out with refusal: ' + json(result))
  assert.ok([WATCH_FINISH_REFUSAL.receiptPending, 'unavailable'].includes(result.code),
    'timeout refusal is clear and retryable/unavailable: ' + json(result))
  assert.ok(elapsed < 8000, 'coordinator timeout bounds hung history: ' + elapsed + 'ms')
  assert.equal(h.watch(a.taskId).runs.length, 0, 'no run committed on timeout')
  assert.equal(h.delivered.length, 0)
})

test('Minor 8: real schedule.view missing shape {id,code:schedule_not_found} drives pause refusal and schedule_lost reconcile', async (t) => {
  const h = await coordinatorHarness(t)
  installLiveHealthy(h)
  const a = await activeWatch(h)
  useRealScheduleShapes(h)
  h.records.delete(a.scheduleId)

  const pauseOut = await h.pause(a.taskId)
  assert.equal(pauseOut.ok, false, 'pause refuses missing Host schedule: ' + json(pauseOut))
  assert.equal(pauseOut.code, 'schedule_not_found')
  assert.equal(h.watch(a.taskId).lifecycle.state, 'active', 'refused pause leaves lifecycle unchanged')

  const reconciled = await h.service.watch.reconcile()
  assert.equal(reconciled.ok, true, 'reconcile handles real missing view shape: ' + json(reconciled))
  assert.deepEqual(h.watch(a.taskId).lifecycle, { state: 'error', reason: 'schedule_lost', changedAt: NOW },
    'missing real Host schedule records schedule_lost error')
})

test('Minor 8: real schedule.edit honors expectedUpdatedAt conflict and returns {id,code:schedule_conflict} on pause', async (t) => {
  const h = await coordinatorHarness(t)
  installLiveHealthy(h)
  const a = await activeWatch(h)
  useRealScheduleShapes(h)
  const realView = h.schedule.view
  let servedStale = false
  h.schedule.view = async (request) => {
    const record = await realView(request)
    if (!servedStale && record?.id !== undefined) {
      servedStale = true
      return { ...record, updatedAt: 'stale-revision' }
    }
    return record
  }

  const pauseOut = await h.pause(a.taskId)
  assert.equal(pauseOut.ok, false, 'concurrent edit conflict refuses pause: ' + json(pauseOut))
  assert.equal(pauseOut.code, 'schedule_conflict')
  assert.equal(h.watch(a.taskId).lifecycle.state, 'active', 'conflict leaves lifecycle active')
  assert.equal(h.records.get(a.scheduleId).status, 'active', 'conflict leaves Host schedule active')
})

test('Minor 8: real schedule.edit action delete returns {id,deleted:true} and conversion rollback removes the created schedule', async (t) => {
  const base = await coordinatorHarness(t)
  const workId = await base.addWork('Legacy watch')
  const doc = clone(base.doc())
  const legacy = doc.tasks.find((task) => task.id === workId)
  Object.assign(legacy, {
    kind: 'watching', status: 'watching', title: 'Legacy watch', note: 'keep my note',
    watch: { id: 'wa_1', hookId: 'wh_1', title: 'Legacy timer', kind: 'timer', state: 'armed', dueAt: NOW + 60_000 },
  })
  doc.watchHooks = [{ id: 'wh_1', title: 'Legacy timer', kind: 'timer', delayMs: 60_000 }]
  const h = await coordinatorHarness(t, { doc })
  installLiveHealthy(h)
  const { editRequests } = useRealScheduleShapes(h)
  const realCreate = h.schedule.create.bind(h.schedule)
  let createdId
  h.schedule.create = async (...args) => {
    const entry = await realCreate(...args)
    createdId = entry.id
    await h.seedDocChange((current) => ({
      ...current,
      tasks: current.tasks.map((task) => task.id === workId ? { ...task, version: task.version + 1 } : task),
    }))
    return entry
  }
  const expectedVersion = h.task(workId).version
  const out = await h.convert({ id: workId, watch: makeWatchInput({ stop: { notAfter: { date: '2026-12-31' } } }), expectedVersion })
  assert.equal(out.ok, false, 'stale board commit fails conversion: ' + json(out))
  assert.equal(out.code, 'stale')
  const deletes = editRequests.filter((request) => request.action === 'delete')
  assert.equal(deletes.length, 1, 'rollback requests schedule delete')
  assert.equal(deletes[0].id, createdId, 'rollback deletes the schedule id created for the conversion')
  assert.equal(h.records.size, 0, 'real delete shape removed the rollback schedule record')
  assert.equal(h.task(workId).kind, 'watching')
  assert.equal(h.task(workId).watch.schema, undefined, 'legacy watch stays legacy after rollback')
  assert.equal(h.task(workId).watch.hookId, 'wh_1', 'legacy hook reference preserved')
})