// Re-audit fix H (B7 through the real core queue path): a Watch report is enqueued through core's real board
// input conversion, real wake-queue recipients and real wake queue, vetted by the real board source view,
// and remains deliverable after the watched task is moved and dropped before its queue record is taken.
import assert from 'node:assert/strict'
import path from 'node:path'
import { test } from 'node:test'
import { importBound } from 'fishball-test-helpers/bind'
import { createWatchCoordinator } from '../src/watch/coordinator.js'
import { bindWatchRuntime } from '../src/watch/service.js'
import {
  clone, FIXTURE_MANIFESTS, foundResult, fixtureLiveToolDefinitions, liveMcpManager, makeWatchInput, SCHEDULED_AT,
} from './watch-slice-a/helpers.mjs'
import { ok } from './watch-reaudit-fix-helpers.mjs'
import { TB2B, answer, openTb2b } from './tb2b/world.mjs'

const WORKTREE = path.resolve(import.meta.dirname, '..', '..', '..')
const CORE_SRC = path.join(WORKTREE, 'dsh-fishball', 'packages', 'core', 'src')
const loadCore = (file) => importBound(path.join(CORE_SRC, file))

const { createWakeRecipients } = await loadCore('wake-queue/recipients.js')
const { MAIN_TARGET, projectTarget } = await loadCore('wake-queue/store.js')
const { emptyQueueState } = await loadCore('wake-queue/store.js')
const { createWakeQueue } = await loadCore('wake-queue/queue.js')
const { wakeInputOf } = await loadCore('wake-queue/notices.js')

/** A real core wake queue over an in-memory durable-state holder (same commit/reducer contract as openWakeStore). */
function memoryWakeQueue(now) {
  let state = emptyQueueState()
  const store = {
    read: () => state,
    async commit(reduce) {
      const result = reduce(state)
      if (result?.state !== undefined) state = result.state
      return result?.value
    },
    async close() {},
  }
  return createWakeQueue({ store, now, delaySeconds: () => 0 })
}

function boardToCoreInput(event) {
  // Same public input derivation core's boardQueue.enqueueForProject applies before recipients stamp target/delivery.
  return wakeInputOf(event, { caller: 'fishball-taskboard', member: 'boardQueue.enqueueForProject' })
}

test('H B7 via real core queue: Watch report enqueued through real core board-input/recipients/queue stays pending and deliverable through core standing + board source view after task move and drop', async (t) => {
  const w = await openTb2b(t)
  await w.flush()
  await w.tick()
  await w.flush()
  const view = w.viewOf()
  assert.ok(view && typeof view.isCurrent === 'function', 'precondition: real board source view exists')

  const queue = memoryWakeQueue(() => w.now())
  const unregister = queue.registerSource(view)
  t.after(() => unregister?.())
  const retired = []
  const activations = []
  const driver = {
    retireDelivery(target, delivery, reason) {
      retired.push({ target, delivery, reason })
      return { pending: [], continuation: false }
    },
  }
  const recipients = createWakeRecipients({
    driver, queue, port: () => w.service.taskPort,
    activateMain: async () => { activations.push(MAIN_TARGET); return { kind: 'main' } },
    activateProject: async (target) => { activations.push(target); return { kind: 'project', target } },
    archived: () => false,
    logger: { warn() {}, error() {}, info() {}, debug() {} },
  })
  // Coordinator enqueueForProject -> core board input -> real recipients.enqueueForProject -> real wake queue.
  const enqueueForProject = async (projectId, events, taskId) => {
    const inputs = [events].flat().map(boardToCoreInput)
    return recipients.enqueueForProject(projectId, inputs, taskId)
  }

  let createCount = 0
  const records = new Map()
  const historyState = { records: [{ scheduledAt: SCHEDULED_AT, deliveredAt: '2026-12-24T20:00:05.000Z', messageId: 'msg-h-b7', targetSessionId: 'sess-h-b7' }] }
  const schedule = {
    async create(...args) {
      const request = args[0] ?? {}
      const id = 'schedule-h-' + (++createCount)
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
    async history() { return clone(historyState) },
  }
  const ctx = {
    get(key) {
      if (key === 'schedule') return schedule
      if (key === 'agentPresets') return { async resolve(name) { return { id: name } } }
      if (key === 'workingDirectory') return '/tmp/fishball-watch-reaudit-h'
      if (key === 'mcpManager') return liveMcpManager({ connected: true })
      if (key === 'tools') return { getAll: () => fixtureLiveToolDefinitions() }
      return undefined
    },
  }
  const coordinator = createWatchCoordinator({
    ctx, store: w.store, service: w.service, manifests: FIXTURE_MANIFESTS,
    manager: { async enqueueWake() {} },
    enqueueForProject,
    now: () => w.now(), newId: w.newId,
    logger: { warn() {}, info() {}, error() {}, debug() {} },
    sweepMs: 0, receiptAttempts: 1, receiptDelayMs: 0, receiptWaitMs: 0,
  })
  const unbind = bindWatchRuntime(w.service, coordinator)
  t.after(() => { unbind(); coordinator.dispose() })

  const A = TB2B.project.a.id
  const B = TB2B.project.b.id
  const addOut = await answer(() => w.service.add({
    project: A,
    tasks: [{
      title: 'Reply from Mia at Project A for B7 core queue', kind: 'watching', status: 'watching', note: 'watch note',
      watch: makeWatchInput({ stop: { notAfter: { date: '2026-12-31' } } }),
    }],
  }))
  ok(addOut, 'add scheduled watching task in Project A through real board service')
  const taskId = addOut.created[0].id
  await w.flush()
  const task = w.task(taskId)
  assert.equal(task.watch.lifecycle.state, 'active')
  const scheduleId = task.watch.hostSchedule.scheduleId
  assert.equal(records.size, 1)

  const ack = await coordinator.finish({
    identity: { scheduleId, occurrenceAt: SCHEDULED_AT, key: JSON.stringify([scheduleId, SCHEDULED_AT]) },
    sessionId: 'sess-h-b7', messageId: 'msg-h-b7',
    result: foundResult({ excerpt: 'H CORE QUEUE REPORT EXCERPT' }),
  })
  ok(ack, 'finish found queues Watch report through real core')
  assert.equal(ack.outcome, 'found')
  await w.flush()

  const targetA = projectTarget(w.project(A).projectSessionId)
  const laneA = queue.forTarget(targetA)
  const pendingA = laneA.pending()
  assert.equal(pendingA.length, 1, 'real core queue holds exactly the Watch report on Project A lane: ' + JSON.stringify(pendingA.map((r) => r.key)))
  const record = pendingA[0]
  assert.match(String(record.key), /^wn_/, 'queue record key is the Watch reportId')
  assert.equal(record.source, 'fishball-taskboard')
  assert.equal(record.payloadRef?.reportId, record.key)
  assert.equal(record.target.kind, 'project')
  assert.equal(record.target.sessionId, TB2B.project.a.sessionId, 'real recipients targeted Project A session')
  assert.deepEqual(record.delivery, { projectId: A, taskId: null }, 'real recipients stamped the durable project-level delivery stamp')
  assert.match(String(record.summary), /H CORE QUEUE REPORT EXCERPT/)
  assert.equal(queue.forTarget(MAIN_TARGET).pending().length, 0, 'non-Default report never queued on main')
  assert.equal(view.isCurrent(record), true, 'real board source view marks the queued report current')
  assert.equal(view.isObsolete(record), false)
  assert.match(view.present(record, [record]).map((part) => part.text).join('\n'), /H CORE QUEUE REPORT EXCERPT/)
  assert.equal(recipients.standing(targetA).accepts(record), true, 'real core Project A standing accepts the report record')
  assert.equal(recipients.standing(MAIN_TARGET).accepts(record), false, 'main standing rejects the non-Default Project record')

  // Move the watched task to another Project after the report is queued, before the queue record is taken.
  const moved = await w.update({ id: taskId, project_id: B, expectedVersion: w.task(taskId).version })
  ok(moved, 'move watched task A -> B')
  await w.flush()
  await w.tick()
  await w.flush()
  assert.equal(w.task(taskId).project_id, B)
  assert.ok(w.withdrawCalls.some((call) => call.projectId === A && call.taskId === taskId), 'board requested old-lane withdrawal for task-stamped facts')
  assert.equal(retired.some((item) => item.delivery?.taskId === taskId && item.delivery?.projectId === A), false, 'real core retireDelivery never retired the project-level Watch report')
  assert.equal(laneA.pending().some((item) => item.key === record.key), true, 'Watch report remains pending in real core queue after task move')
  assert.equal(view.isCurrent(record), true, 'report remains current through board source view after task move')
  assert.equal(view.isObsolete(record), false, 'report is never obsolete after task move')
  assert.match(view.present(record, [record]).map((part) => part.text).join('\n'), /H CORE QUEUE REPORT EXCERPT/)
  assert.equal(recipients.standing(targetA).accepts(record), true, 'real core standing still accepts the queued report after task move')

  // Drop/close the watched task before delivery.
  const dropped = await w.drop(taskId)
  ok(dropped, 'drop watched task')
  assert.equal(w.task(taskId).status, 'dropped')
  await w.flush()
  await w.tick()
  await w.flush()
  assert.equal(laneA.pending().some((item) => item.key === record.key), true, 'Watch report remains pending in real core queue after task drop/close')
  assert.equal(view.isCurrent(record), true, 'report remains current through board source view after task drop/close')
  assert.equal(view.isObsolete(record), false, 'report is never obsolete after task drop/close')
  assert.match(view.present(record, [record]).map((part) => part.text).join('\n'), /H CORE QUEUE REPORT EXCERPT/)
  assert.equal(recipients.standing(targetA).accepts(record), true, 'real core standing accepts the queued report after task drop/close')

  // The real queue itself takes the record under its registered board source view (deliverable, not merely stored).
  const taken = laneA.take()
  assert.ok(taken, 'real core queue take detaches the queued Watch report')
  assert.equal(taken.members.length, 1)
  assert.equal(taken.members[0].key, record.key)
  assert.match(String(taken.members[0].summary), /H CORE QUEUE REPORT EXCERPT/)
  assert.equal(taken.members[0].delivery.projectId, A)
  assert.equal(taken.members[0].delivery.taskId, null)
})
