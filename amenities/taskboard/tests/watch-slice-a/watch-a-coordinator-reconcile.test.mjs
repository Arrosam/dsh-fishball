// Watch slice A reconcile and inspection tests: read-only inspect, schedule/changed re-read, marker binding, orphan/lost/ended/date.
import assert from 'node:assert/strict'
import { setImmediate } from 'node:timers/promises'
import { test } from 'node:test'
import { v4World, answer } from '../v4-support.mjs'
import { attachWatchCoordinator } from '../../src/watch/coordinator-hook.js'
import { activeWatch, clone, coordinatorHarness, FIXTURE_MANIFESTS, fixtureLiveToolDefinitions, liveMcpManager, makeWatchInput, NOW, SCHEDULED_AT } from './helpers.mjs'

test('inspect is read-only, queries by taskId/watchId/scheduleId, and returns null detail for unknown/empty queries', async (t) => {
  const h = await coordinatorHarness(t)
  const out = await h.addWatch(makeWatchInput(), { title: 'Inspect me' })
  const id = out.created[0].id
  const task = h.task(id)
  const beforeDoc = clone(h.doc())
  h.clearCalls()
  const byTask = await h.coordinator.inspect({ taskId: id })
  const byWatch = await h.coordinator.inspect({ watchId: task.watch.id })
  const bySchedule = await h.coordinator.inspect({ scheduleId: task.watch.hostSchedule.scheduleId })
  assert.equal(byTask.ok, true, JSON.stringify(byTask))
  assert.equal(byTask.detail.model, 'scheduled')
  assert.equal(byTask.detail.watchId, task.watch.id)
  assert.equal(byTask.detail.statusChip, 'active')
  assert.equal(byTask.detail.cadence.nextCheckAt, Date.parse(SCHEDULED_AT))
  assert.deepEqual(byWatch, byTask)
  assert.deepEqual(bySchedule, byTask)
  assert.deepEqual(await h.coordinator.inspect({ taskId: 't_missing' }), { ok: true, detail: null })
  assert.deepEqual(await h.coordinator.inspect({}), { ok: true, detail: null })
  assert.deepEqual(h.doc(), beforeDoc, 'inspect changes no board data/revision')
  assert.equal(h.delivered.length, 0)
  assert.equal(h.callsOf('create').length, 0)
  assert.equal(h.callsOf('edit').length, 0)
  assert.ok(h.callsOf('view').length >= 3)
})

test('schedule/changed listener re-reads catalog, view and history (payload-less event)', async (t) => {
  const world = await v4World(t)
  const calls = []
  const records = new Map()
  let createCount = 0
  const schedule = {
    async create(...args) {
      const request = args[0]
      const id = 'schedule-' + (++createCount)
      const record = { id, kind: 'rrule', title: request.title, prompt: request.prompt, rrule: request.timing.rrule, scheduledAt: SCHEDULED_AT, updatedAt: 'u1', status: 'active', target: request.target }
      records.set(id, record)
      return clone(record)
    },
    async catalog() { calls.push('catalog'); return [...records.values()].map(clone) },
    async view(...args) { calls.push('view'); const record = records.get(args[0]?.id); return record ? clone(record) : null },
    async edit(...args) { calls.push('edit'); const record = records.get(args[0]?.id); const next = { ...record, ...args[0].patch, updatedAt: 'u2' }; records.set(record.id, next); return clone(next) },
    async history(...args) { calls.push('history'); return { records: [] } },
  }
  const listeners = {}
  const ctx = {
    get(key) {
      if (key === 'schedule') return schedule
      if (key === 'agentPresets') return { async resolve(name) { return { id: name } } }
      if (key === 'workingDirectory') return '/tmp/fishball-watch-cwd'
      if (key === 'mcpManager') return liveMcpManager({ connected: true })
      if (key === 'tools') return { getAll: () => fixtureLiveToolDefinitions() }
    },
    on(event, fn) { listeners[event] = fn; return () => { delete listeners[event] } },
  }
  const hook = attachWatchCoordinator({
    ctx, store: world.store, service: world.service, manifests: FIXTURE_MANIFESTS,
    manager: { async enqueueWake() {} }, enqueueForProject: async () => {},
    now: () => NOW, newId: world.newId, logger: { warn() {}, info() {}, error() {} }, sweepMs: 0,
  })
  t.after(() => hook?.dispose?.())
  assert.equal(typeof listeners['schedule/changed'], 'function', 'attach registers schedule/changed listener')
  const out = await answer(() => world.service.add({ tasks: [{ title: 'Listener watch', kind: 'watching', status: 'watching', watch: makeWatchInput() }] }))
  assert.equal(out.ok, true, JSON.stringify(out))
  calls.length = 0
  listeners['schedule/changed']()
  for (let i = 0; i < 6; i += 1) await setImmediate()
  assert.ok(calls.includes('catalog'), 're-read catalog: ' + JSON.stringify(calls))
  assert.ok(calls.includes('view'), 're-read view: ' + JSON.stringify(calls))
  assert.ok(calls.includes('history'), 're-read history: ' + JSON.stringify(calls))
})

test('reconcile binds a starting Watch to its catalog marker schedule without calling create again', async (t) => {
  const h = await coordinatorHarness(t)
  const out = await h.addWatch(makeWatchInput())
  const id = out.created[0].id
  const task = h.task(id)
  const scheduleId = task.watch.hostSchedule.scheduleId
  const watchId = task.watch.id
  await h.seedDocChange((doc) => ({
    ...doc,
    tasks: doc.tasks.map((entry) => (entry.id === id ? {
      ...entry,
      watch: { ...entry.watch, hostSchedule: undefined, lifecycle: { state: 'starting', reason: 'created', changedAt: 1 } },
    } : entry)),
  }))
  h.clearCalls()
  const rc = await h.coordinator.reconcile()
  assert.equal(rc.ok, true, JSON.stringify(rc))
  assert.equal(rc.checked >= 1, true)
  assert.equal(h.callsOf('create').length, 0, 'create not called when catalog has the marker')
  assert.ok(h.callsOf('catalog').length >= 1)
  const after = h.watch(id)
  assert.deepEqual(after.hostSchedule, { scheduleId })
  assert.deepEqual(after.lifecycle, { state: 'active', reason: 'created', changedAt: NOW })
  assert.equal(after.id, watchId)
  assert.equal(h.records.has(scheduleId), true)
})

test('reconcile adopts a marker orphan after create failure, only from the prompt first line, and never duplicates it', async (t) => {
  const h = await coordinatorHarness(t, { createFail: true })
  const out = await h.addWatch(makeWatchInput(), { title: 'Orphan watch' })
  assert.equal(out.ok, true, JSON.stringify(out))
  const id = out.created[0].id
  const watchId = h.watch(id).id
  assert.equal(h.watch(id).lifecycle.state, 'error')
  assert.equal(h.watch(id).lifecycle.reason, 'schedule_create_failed')
  assert.equal(h.watch(id).hostSchedule, undefined)
  const orphanRecord = (scheduleId, prompt) => ({
    id: scheduleId, kind: 'rrule', title: 'Orphan watch', prompt, rrule: 'DTSTART;TZID=UTC:20261224T090000\nRRULE:FREQ=DAILY;BYHOUR=9;BYMINUTE=0',
    scheduledAt: SCHEDULED_AT, updatedAt: 'u1', status: 'active', target: { kind: 'new', create: { cwd: '/tmp/x', agentPreset: 'fishball-watch' } },
  })
  const wrongPrompt = orphanRecord('schedule-wrong', '[fishball-watch] watch_id=w_someone_else\n[fishball-watch] watch_id=' + watchId)
  const validPrompt = orphanRecord('schedule-orphan-ok', '[fishball-watch] watch_id=' + watchId + '\nrest of prompt')
  h.records.set(wrongPrompt.id, wrongPrompt)
  h.records.set(validPrompt.id, validPrompt)
  h.clearCalls()
  const rc = await h.coordinator.reconcile()
  assert.equal(rc.ok, true, JSON.stringify(rc))
  assert.equal(h.callsOf('create').length, 0, 'orphan adopted, not re-created')
  assert.deepEqual(h.watch(id).hostSchedule, { scheduleId: 'schedule-orphan-ok' }, 'only first-line marker match is adopted')
  assert.deepEqual(h.watch(id).lifecycle, { state: 'active', reason: 'created', changedAt: NOW })
  const afterFirst = clone(h.watch(id))
  h.clearCalls()
  const rc2 = await h.coordinator.reconcile()
  assert.equal(rc2.ok, true)
  assert.equal(h.callsOf('create').length, 0)
  assert.deepEqual(h.watch(id).hostSchedule, afterFirst.hostSchedule, 'second reconcile does not duplicate or re-bind')
  assert.deepEqual(h.watch(id).lifecycle, afterFirst.lifecycle)
})

test('reconcile ended host schedule: future notAfter (active or paused) is error/schedule_lost; ended after the local date passed is date_reached; no notAfter is schedule_lost', async (t) => {
  {
    const h = await coordinatorHarness(t)
    const a = await activeWatch(h, { input: makeWatchInput({ stop: { whenReplyReceived: true, notAfter: { date: '2026-12-31' } } }) })
    h.setRecord(a.scheduleId, { status: 'ended' })
    const rc = await h.coordinator.reconcile()
    assert.equal(rc.ok, true, JSON.stringify(rc))
    // M10: the local stop date 2026-12-31 is still in the future (NOW is 2026-12-24), so an ended Host record is not date_reached.
    assert.deepEqual(h.watch(a.taskId).lifecycle, { state: 'error', reason: 'schedule_lost', changedAt: NOW })
    assert.equal(h.delivered.length, 0)
  }
  {
    const h = await coordinatorHarness(t)
    const a = await activeWatch(h, { input: makeWatchInput({ stop: { whenReplyReceived: true, notAfter: { date: '2026-12-24' } } }) })
    h.pause(a.taskId)
    h.setRecord(a.scheduleId, { status: 'ended' })
    const nextDay = Date.parse('2026-12-24T12:00:00Z') // 2026-12-25 01:00 Pacific/Auckland
    h.setClock(nextDay)
    const rc = await h.coordinator.reconcile()
    assert.equal(rc.ok, true, JSON.stringify(rc))
    assert.deepEqual(h.watch(a.taskId).lifecycle, { state: 'stopped', reason: 'date_reached', changedAt: nextDay })
    assert.equal(h.delivered.length, 0)
  }
  {
    const h = await coordinatorHarness(t)
    const a = await activeWatch(h, { input: makeWatchInput({ stop: { whenReplyReceived: true } }) })
    h.setRecord(a.scheduleId, { status: 'ended' })
    const rc = await h.coordinator.reconcile()
    assert.equal(rc.ok, true, JSON.stringify(rc))
    assert.deepEqual(h.watch(a.taskId).lifecycle, { state: 'error', reason: 'schedule_lost', changedAt: NOW })
    assert.equal(h.delivered.length, 0)
  }
})

test('reconcile pauses the Host schedule when the local notAfter date has passed while Host still active', async (t) => {
  const h = await coordinatorHarness(t)
  const a = await activeWatch(h, { input: makeWatchInput({ stop: { whenReplyReceived: true, notAfter: { date: '2026-12-24' } } }) })
  h.setClock(Date.parse('2026-12-24T12:00:00Z')) // 2026-12-25 01:00 in Pacific/Auckland
  h.clearCalls()
  const rc = await h.coordinator.reconcile()
  assert.equal(rc.ok, true, JSON.stringify(rc))
  assert.deepEqual(h.watch(a.taskId).lifecycle, { state: 'stopped', reason: 'date_reached', changedAt: Date.parse('2026-12-24T12:00:00Z') })
  const edits = h.callsOf('edit')
  assert.ok(edits.length >= 1, 'Host schedule is paused')
  const pauseEdit = edits.find((args) => args[0]?.patch?.active === false)
  assert.ok(pauseEdit, 'edit active:false present: ' + JSON.stringify(edits))
  assert.equal(pauseEdit[0].id, a.scheduleId)
  assert.equal(pauseEdit.length, 1, 'silent one-arg edit')
  assert.equal(h.delivered.length, 0)
})
