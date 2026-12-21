// B7: a Watch report event that core accepted stays deliverable through the real board-context
// source view after the watched task is moved or dropped; notification enqueue uses the durable
// project-level (taskId null) lane stamp.
import assert from 'node:assert/strict'
import { test } from 'node:test'
import { createWatchCoordinator } from '../src/watch/coordinator.js'
import { bindWatchRuntime } from '../src/watch/service.js'
import { clone, FIXTURE_MANIFESTS, foundResult, fixtureLiveToolDefinitions, liveMcpManager, makeWatchInput, NOW, SCHEDULED_AT } from './watch-slice-a/helpers.mjs'
import { TB2B, openTb2b } from './tb2b/world.mjs'

const ok = (result, label) => assert.equal(result?.ok, true, label + ': ' + JSON.stringify(result))

test('B7: actual Watch report event enqueued on the durable project lane remains current/deliverable in the real board source view after move and drop', async (t) => {
  const w = await openTb2b(t)
  let createCount = 0
  const records = new Map()
  const historyState = { records: [{ scheduledAt: SCHEDULED_AT, deliveredAt: '2026-12-24T20:00:05.000Z', messageId: 'msg-b7', targetSessionId: 'sess-b7' }] }
  const schedule = {
    async create(...args) {
      const request = args[0] ?? {}
      const id = 'schedule-' + (++createCount)
      const record = {
        id, kind: 'rrule', title: request.title, prompt: request.prompt, rrule: request.timing?.rrule,
        scheduledAt: SCHEDULED_AT, updatedAt: 'u1', status: 'active', target: clone(request.target),
        createdAt: '2026-12-24T00:00:00.000Z',
      }
      records.set(id, record)
      return clone(record)
    },
    async catalog() { return [...records.values()].map(clone) },
    async view(request) {
      const id = request?.id ?? request
      return records.has(id) ? clone(records.get(id)) : { id, code: 'schedule_not_found' }
    },
    async edit(request) {
      const record = records.get(request?.id)
      if (!record) return { id: request?.id, code: 'schedule_not_found' }
      if (request.expectedUpdatedAt !== undefined && request.expectedUpdatedAt !== (record.updatedAt ?? null)) {
        return { id: request.id, code: 'schedule_conflict' }
      }
      if (request.action === 'delete') { records.delete(request.id); return { id: request.id, deleted: true } }
      const next = { ...record, ...clone(request.patch ?? {}), updatedAt: 'u' + (records.size + 2) }
      if (request.patch?.timing) next.rrule = request.patch.timing.rrule
      if (request.patch?.active === false) next.status = 'paused'
      if (request.patch?.active === true) next.status = 'active'
      records.set(record.id, next)
      return clone(next)
    },
    async history(request) {
      void request
      return clone(historyState)
    },
  }
  const ctx = {
    get(key) {
      if (key === 'schedule') return schedule
      if (key === 'agentPresets') return { async resolve(name) { return { id: name } } }
      if (key === 'workingDirectory') return '/tmp/fishball-watch-b7'
      if (key === 'mcpManager') return liveMcpManager({ connected: true })
      if (key === 'tools') return { getAll: () => fixtureLiveToolDefinitions() }
      return undefined
    },
  }
  const enqueues = []
  const coordinator = createWatchCoordinator({
    ctx, store: w.store, service: w.service, manifests: FIXTURE_MANIFESTS,
    manager: { async enqueueWake() {} },
    enqueueForProject: async (projectId, events, taskId) => { enqueues.push({ projectId, events: clone(events), taskId }) },
    now: () => w.now(), newId: w.newId,
    logger: { warn() {}, info() {}, error() {}, debug() {} },
    sweepMs: 0, receiptAttempts: 1, receiptDelayMs: 0, receiptWaitMs: 0,
  })
  const unbind = bindWatchRuntime(w.service, coordinator)
  t.after(() => { unbind(); coordinator.dispose() })

  const addOut = await w.service.add({
    tasks: [{ title: 'Reply from Mia about the venue', kind: 'watching', status: 'watching', watch: makeWatchInput({ stop: { notAfter: { date: '2026-12-31' } } }) }],
  })
  ok(addOut, 'add scheduled watch through real board service')
  const taskId = addOut.created[0].id
  await w.flush()
  const task = w.task(taskId)
  assert.equal(task.watch.lifecycle.state, 'active')
  const scheduleId = task.watch.hostSchedule.scheduleId
  assert.equal(records.size, 1)

  const ack = await coordinator.finish({
    identity: { scheduleId, occurrenceAt: SCHEDULED_AT, key: JSON.stringify([scheduleId, SCHEDULED_AT]) },
    sessionId: 'sess-b7', messageId: 'msg-b7',
    result: foundResult({ excerpt: 'QUEUED REPORT EXCERPT' }),
  })
  ok(ack, 'finish found')
  assert.equal(enqueues.length, 1, 'one report enqueued to the owning project lane')
  assert.equal(enqueues[0].projectId, 'p_default', 'owning manager lane at enqueue time')
  assert.equal(enqueues[0].taskId, null, 'report is enqueued project-level/durable (taskId null, not a task-currency stamp)')
  const event = enqueues[0].events[0]
  assert.match(String(event.payloadRef.reportId), /^wn_/)
  assert.equal(event.key, event.payloadRef.reportId)
  const record = {
    ...clone(event), origin: 'board', seq: 1, timeMs: w.now(),
    target: { kind: 'main', sessionId: 'session-fishball-main' },
    delivery: { projectId: 'p_default', taskId: null },
  }
  const view = () => w.viewOf()
  const presentText = () => view().present(record, [record]).map((part) => part.text).join('\n')
  assert.ok(view(), 'real board-context source view is bound by scheduler')
  assert.equal(view().isCurrent(record), true, 'queued report is current while task is open')
  assert.equal(view().isObsolete(record), false)
  assert.ok(presentText().includes('QUEUED REPORT EXCERPT'), 'present renders the actual report text: ' + presentText().slice(0, 200))

  // Move the watched task to another Project after the report was queued.
  const moved = await w.update({ id: taskId, project_id: TB2B.project.a.id, expectedVersion: w.task(taskId).version })
  ok(moved, 'move watched task to another Project')
  assert.equal(w.task(taskId).project_id, TB2B.project.a.id)
  await w.flush()
  assert.equal(view().isCurrent(record), true, 'queued report remains current/deliverable after the task moves away from its owning lane')
  assert.equal(view().isObsolete(record), false, 'move never makes the already-queued report obsolete')
  assert.ok(presentText().includes('QUEUED REPORT EXCERPT'))

  // Owner drops the watched task after the report was queued.
  const dropped = await w.drop(taskId)
  ok(dropped, 'drop watched task')
  assert.equal(w.task(taskId).status, 'dropped')
  await w.flush()
  assert.equal(view().isCurrent(record), true, 'queued report remains current/deliverable after Drop/close')
  assert.equal(view().isObsolete(record), false, 'Drop never discards the already-queued report')
  assert.ok(presentText().includes('QUEUED REPORT EXCERPT'), 'manager still receives the report text after Drop')
  assert.equal(view().isCurrent(record) && !view().isObsolete(record), true, 'source view keeps the report ready for delivery independent of task currency')
  void NOW
})
