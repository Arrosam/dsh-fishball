/**
 * S05 (resume a task's own Session after a restart), the taskboard package's scheduler seam. The real store,
 * service and scheduler over an in-memory domain that survives a restart, with core's side as a scripted boundary
 * double: main's queue (manager.enqueueWake), directed task lanes (enqueueForTask), the board's wake source
 * (isCurrent/isObsolete/present/settle) and core's lane-quiet query (taskRecovery).
 *
 * A restart is a disposal of the scheduler and a fresh one over the same persisted store and host, as the row does
 * on a new binding: the fresh board captures the stored wake admissions as inherited from the previous binding.
 */
import assert from 'node:assert/strict'
import { setImmediate } from 'node:timers/promises'
import { addTasks } from '../../src/board.js'
import { createScheduler } from '../../src/scheduler.js'
import { createService } from '../../src/service.js'
import { emptyDoc } from '../../src/store.js'
import { WORK_BRIEF } from '../work-brief.mjs'
import { SESSION_STATE, START, STATUS, WITHDRAWING_CORE, answer, json, memoryBoardStore } from '../v4-support.mjs'
import { ids, completed, importFacts, wakeHost } from '../unit/scheduler.mjs'

export const S05 = Object.freeze({
  manager: 'session-fbtest-s05-manager',
  taskSession: (n) => 'session-fbtest-s05-task-' + n,
  worker: (name) => 'session-fbtest-s05-worker-' + name,
  title: (name) => 'fbtest s05 ' + name,
  target: Object.freeze({ targetId: 't-fbtest05aaaaaaaaaa', endpointEpoch: 'e-fbtest05aaaaaaaaaa', name: 'fbtest-s05' }),
  yields: 40,
  cap: Object.freeze({ openTasks: 500, closedTasks: 500, watchHooks: 500 }),
})
const clone = (value) => JSON.parse(JSON.stringify(value))
export const iso = (ms) => new Date(ms).toISOString()
export async function settle() { for (let i = 0; i < S05.yields; i += 1) await setImmediate() }

/**
 * Open the board world with one bound task per title (each in_progress, its own original Session). A first derived
 * evaluation creates each task-addressed wake and settles it admitted, so the persisted document has an inherited
 * admission on every task's lane and no pending item.
 */
export async function s05World(t, { tasks = [{}], taskRecovery = () => true } = {}) {
  const newId = ids()
  const states = {}
  let at = START
  const store = await memoryBoardStore(emptyDoc(), () => S05.cap)
  const notices = []
  const mainCalls = []
  const host = wakeHost(notices, { attempts: mainCalls, now: () => at, taskSessionOf: (taskId) => store.read().tasks.find((task) => task.id === taskId)?.taskSessionId })
  const stateOf = (binding) => states[binding.sessionId] ?? SESSION_STATE.idle
  await importFacts(store, stateOf, host.manager)
  // Added before the scheduler binds the facts derivation: no unbound fact is derived for main.
  await store.change((doc) => ({ doc: addTasks(doc, { tasks: tasks.map((spec) => ({ ...WORK_BRIEF, title: S05.title('task'), status: STATUS.inProgress, ...spec })) }, START, newId).doc }))
  const taskIds = store.read().tasks.map((task) => task.id)
  const gate = { recovery: taskRecovery, refuse: () => false }
  const taskAttempts = []
  async function enqueueForTask(taskId, event) {
    taskAttempts.push(clone(event))
    if (gate.refuse(taskAttempts.length, taskId, event) === true) throw Object.assign(new Error('fbtest s05 task lane refused'), { code: 'fbtest-s05-refused' })
    return host.enqueueForTask(taskId, event)
  }
  let scheduler
  const schedulerRef = {
    evaluate: (...args) => scheduler ? scheduler.evaluate(...args) : Promise.resolve(),
    hold: (id) => scheduler ? scheduler.hold(id) : (() => {}),
    dispose: () => {},
  }
  const sessions = Object.freeze({
    targets: () => [{ ...S05.target, state: 'connected' }], listed: () => [], refresh: async () => true,
    stateOf: () => SESSION_STATE.idle, memberTitle: () => 'fbtest worker', complete: () => true,
  })
  const service = createService({ store, sessions, stateOf, scheduler: schedulerRef, instance: () => WITHDRAWING_CORE, model: { has: async () => false }, now: () => at, limits: () => S05.cap, taskSessions: () => true })
  // Every task gets its own original Session before the board derives anything for it.
  for (const [index, taskId] of taskIds.entries()) {
    const out = await service.taskPort.bindTaskSession({ taskId, taskSessionId: S05.taskSession(index + 1) })
    assert.equal(out?.ok, true, 'precondition: bind ' + taskId + ': ' + json(out))
  }
  const make = () => createScheduler({
    store, now: () => at, newId, stateOf, manager: host.manager, enqueueForTask, changed: host.changed,
    taskRecovery: (taskId) => gate.recovery(taskId), logger: { warn: () => {} }, runPoll: async () => false,
  })
  scheduler = make()
  t.after(() => scheduler.dispose())
  await settle()
  const w = {
    store, service, taskIds, notices, mainCalls, taskAttempts, states, gate, newId,
    doc: () => store.read(),
    task: (id = taskIds[0]) => store.read().tasks.find((task) => task.id === id),
    now: () => at,
    advance: (ms) => { at += ms },
    async evaluate() { await scheduler.evaluate(); await settle() },
    async startup() { await scheduler.evaluate(); await settle() },
    /** Replace the scheduler over the same persisted store (a host/binding restart), optionally after a stored-doc change. */
    async restart(mutate) {
      scheduler.dispose()
      if (typeof mutate === 'function') await store.change((doc) => ({ doc: mutate(doc) }))
      scheduler = make()
      await settle()
    },
    async attach(taskId, sessionId, state = SESSION_STATE.idle) {
      states[sessionId] = state
      const out = await answer(() => service.attach({ taskId, sessionId, target: S05.target.targetId }))
      assert.equal(out?.ok, true, 'precondition: attach ' + sessionId + ': ' + json(out))
      await settle()
      return sessionId
    },
    setState(sessionId, state) { states[sessionId] = state },
    /** The owner's Stop of the task's own turn (a non-waking context notice latches its lane). */
    async stop(taskId) {
      const task = w.task(taskId)
      await scheduler.evaluate({ taskId, sessionId: task.taskSessionId, seq: 9000 + taskIds.indexOf(taskId), outcome: 'stopped' })
      await settle()
    },
    mark() { return { laneCalls: host.laneCalls.length, laneRecords: host.laneRecords.length, mainCalls: mainCalls.length, taskAttempts: taskAttempts.length, notices: notices.length } },
    since(mark) {
      const calls = host.laneCalls.slice(mark.laneCalls)
      const records = host.laneRecords.slice(mark.laneRecords)
      const attempts = taskAttempts.slice(mark.taskAttempts)
      const main = mainCalls.slice(mark.mainCalls)
      return {
        calls, records, attempts, main,
        notices: notices.slice(mark.notices),
        wakingRecords: records.filter((record) => record.wake === true),
        wakingCalls: calls.filter((call) => call.events.some((event) => event.wake === true)),
      }
    },
    laneOf: host.laneOf, laneCalls: host.laneCalls, laneRecords: host.laneRecords,
    wakeRecords: (id) => host.laneOf(id).filter((record) => record.wake === true),
    present: host.present, isCurrent: host.isCurrent, isObsolete: host.isObsolete,
    async settle(record, outcome = 'admitted') { await host.settle(record, outcome); await settle() },
  }
  // The first derived edge for every bound task, handed to its own Session and admitted there.
  await scheduler.evaluate(completed(1))
  await settle()
  for (const taskId of taskIds) {
    const initial = host.laneOf(taskId).filter((record) => record.wake === true)
    assert.equal(initial.length, 1, 'precondition: one initial task-addressed wake for ' + taskId + ': ' + json(host.laneCalls))
    assert.equal(host.isCurrent(initial[0]), true, 'precondition: the initial wake is current: ' + json(initial[0]))
    await host.settle(initial[0], 'admitted')
  }
  await settle()
  for (const taskId of taskIds) {
    const wake = store.read().wakes[taskId]
    assert.ok(wake?.edge && wake.recipient === 'task' && wake.admission !== undefined && wake.pendingKey === undefined,
      'precondition: inherited admitted task-addressed wake, no pending item: ' + json(wake))
  }
  assert.deepEqual(mainCalls, [], 'precondition: main heard nothing during task-lane setup')
  return w
}
