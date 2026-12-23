/**
 * L11 test harness (区分放弃来源): the board's real store, service and scheduler over an in-memory storage domain,
 * with an injected clock, mocked timers and a fake core boundary. Main's wake queue is the published core contract
 * (manager.enqueueWake: one record per key, ordered hand-over by the board's registered source view); the task-session
 * and bridge members restate the contracts the existing L04/L06/B04 service rows use. No DSH profile is touched.
 */
import assert from 'node:assert/strict'
import { setImmediate } from 'node:timers/promises'
import { WAKE_ORIGIN, wakeClassOf } from 'fishball-shared/wake-source'
import { createScheduler } from '../../src/scheduler.js'
import { createService } from '../../src/service.js'
import { bindProjectRuntime } from '../../src/project-handoff.js'
import { asMain } from '../main-caller.mjs'
import { WORK_BRIEF } from '../work-brief.mjs'
import { projectSessionsDouble, projectSessionsState } from '../ps1/fake-project-sessions.mjs'
import { SESSION_STATE, START, STATUS, answer, json, memoryBoardStore } from '../v4-support.mjs'
import { ids, importFacts } from '../unit/scheduler.mjs'

export const L11 = Object.freeze({
  source: 'fishball-taskboard',
  target: Object.freeze({ targetId: 't-fbtest-l11', endpointEpoch: 'e-fbtest-l11', name: 'fbtest-l11' }),
  manager: 'fbtest-l11-manager',
  caps: Object.freeze({ openTasks: 500, closedTasks: 500, watchHooks: 500 }),
  bridgeCode: 'fbtest-l11-bridge-refused',
  bridgeThrown: 'fbtest l11 bridge failed',
  ownerDropText: 'owner dropped',
  markers: Object.freeze(['instruction', 'closed', 'approval', 'completionPending']),
  approvalMarkers: Object.freeze(['Review approved', 'Task is done', 'information only']),
})

const clone = (value) => (value === undefined || value === null ? null : JSON.parse(JSON.stringify(value)))
const yields = 10
const timersEnabled = new WeakSet()
async function flushMicrotasks() { for (let i = 0; i < yields; i += 1) await setImmediate() }

/** Core's main queue, restated from core's published wake contract: per-key records, handed once through the board's view. */
export function fakeMainQueue(now) {
  let view
  let seq = 0
  const main = { open: true, refuse: false, calls: [], records: new Map(), handed: [] }
  const core = { main, view: () => view }
  const record = (event) => ({
    ...event, origin: WAKE_ORIGIN.board, seq: ++seq, class: wakeClassOf(WAKE_ORIGIN.board, event.wake), timeMs: now(),
  })
  function drain() {
    if (!view || !main.open) return
    const batch = []
    for (const item of main.records.values()) {
      if (item.handed) continue
      if (view.isObsolete(item)) { item.handed = 'discarded'; void view.settle(item, 'discarded'); continue }
      if (!view.isCurrent(item)) continue
      batch.push(item)
    }
    if (!batch.length) return
    main.handed.push({
      keys: batch.map((item) => item.key), wake: batch.some((item) => item.wake === true),
      text: batch.flatMap((item) => view.present(item, batch)).map((part) => part.text).join('\n'),
    })
    for (const item of batch) { item.handed = 'admitted'; void view.settle(item, 'admitted') }
  }
  core.drain = drain
  core.changed = (next) => { view = next; drain() }
  core.manager = {
    async enqueueWake(input) {
      const events = structuredClone([input].flat())
      main.calls.push(events)
      if (main.refuse) throw Object.assign(new Error('fbtest l11 wake refused'), { code: 'fbtest-l11-refused' })
      for (const event of events) if (!main.records.has(event.key)) main.records.set(event.key, record(event))
      queueMicrotask(drain)
    },
    onTurnEnd: () => () => {},
    sessionId: () => L11.manager,
  }
  return core
}

/** Core's taskSessions/taskCards/bridge boundary doubles, with switchable session_release / session_stop answers and holds. */
function coreInstance(controls) {
  const calls = { bridge: [], archive: [], withdrawInput: [], restoreInput: [], withdrawTask: [] }
  const holds = []
  controls.ps1 ??= projectSessionsState()
  const projectDouble = projectSessionsDouble({ getPort: () => controls.port, plans: controls.ps1, archived: controls.ps1.archived, held: controls.ps1.held })
  calls.project = projectDouble.calls
  const instance = Object.freeze({
    manager: Object.freeze({ sessionId: () => L11.manager }),
    bridge: () => Object.freeze({
      async call(op, args) {
        calls.bridge.push({ op, args: clone(args) })
        const mode = controls.bridge[op] ?? 'ok'
        if (controls.holdOp === op || mode === 'hold') await new Promise((resolve) => holds.push(resolve))
        if (mode === 'refuse') return { ok: false, code: L11.bridgeCode }
        if (mode === 'throw') throw new Error(L11.bridgeThrown)
        return { ok: true }
      },
    }),
    taskCards: Object.freeze({
      async withdrawTask(taskId) {
        calls.withdrawTask.push(taskId)
        return { ok: true, taskId, cards: [] }
      },
    }),
    taskSessions: Object.freeze({
      async archive(request) {
        calls.archive.push(clone(request))
        return { ok: true, taskId: request?.taskId, sessionId: request?.sessionId, archived: true }
      },
      withdrawInput(taskId) { calls.withdrawInput.push(taskId); return 0 },
      restoreInput(taskId, overtaken) { calls.restoreInput.push([taskId, overtaken]); return 0 },
    }),
    projectSessions: projectDouble.projectSessions,
  })
  return { instance, calls, holds, release() { for (const resolve of holds.splice(0)) resolve() } }
}

/** One L11 board world. bridge: { session_stop?: 'ok'|'refuse'|'throw', session_release?: ... }. */
export async function boardWorld(t, { stop = 'ok', release = 'ok', doc } = {}) {
  if (!timersEnabled.has(t)) { t.mock.timers.enable({ apis: ['setTimeout'] }); timersEnabled.add(t) }
  const newId = ids()
  const store = await memoryBoardStore(doc)
  let at = START
  const states = {}
  const stateOf = (binding) => states[binding.sessionId] ?? SESSION_STATE.idle
  const core = fakeMainQueue(() => at)
  const controls = { bridge: { session_stop: stop, session_release: release }, holdOp: undefined }
  const coreDouble = coreInstance(controls)
  await importFacts(store, stateOf, core.manager)
  const scheduler = createScheduler({
    store, stateOf, manager: core.manager, enqueueForTask: async () => {}, changed: core.changed,
    now: () => at, newId, logger: { warn: () => {} }, runPoll: async () => false,
  })
  t.after(() => scheduler.dispose())
  const sessions = Object.freeze({
    targets: () => [{ ...L11.target, state: 'connected' }],
    listed: () => [],
    refresh: async () => true,
    stateOf: () => SESSION_STATE.idle,
    memberTitle: (_targetId, _epoch, sessionId) => 'fbtest worker ' + sessionId,
    complete: () => true,
  })
  const service = createService({
    store, sessions, stateOf, scheduler, instance: () => coreDouble.instance,
    model: { has: async () => false }, now: () => at, limits: () => L11.caps,
    taskSessions: () => true,
  })
  controls.port = service.taskPort
  // TB1 keeps service.js frozen: project-service/project-handoff resolve core through this module runtime.
  bindProjectRuntime({
    core: () => coreDouble.instance,
    agents: () => ({ get: () => undefined }),
    archivedIds: () => [...controls.ps1.archived],
  })
  const commits = []
  store.onChange((after) => commits.push(after))
  let sessionOrdinal = 0
  const w = {
    store, service, scheduler, core, controls, coreDouble, commits, states, newId,
    now: () => at,
    task: (id) => store.read().tasks.find((task) => task.id === id),
    view: (id) => service.view({ taskIds: [id] }).tasks[0],
    doc: () => store.read(),
    async flush() { await flushMicrotasks() },
    async tick(ms = 0) {
      if (ms) { at += ms; t.mock.timers.tick(ms) }
      await scheduler.evaluate()
      await flushMicrotasks()
      await scheduler.evaluate()
      await flushMicrotasks()
      core.drain()
      await flushMicrotasks()
    },
    mark() {
      return {
        calls: core.main.calls.length, handed: core.main.handed.length,
        commits: commits.length, bridge: coreDouble.calls.bridge.length,
      }
    },
    eventsSince(mark) {
      const events = []
      for (const batch of core.main.calls.slice(mark.calls)) events.push(...batch)
      return events
    },
    handedSince: (mark) => core.main.handed.slice(mark.handed),
    factsSince(mark) {
      const byKey = new Map()
      for (const doc of commits.slice(mark.commits)) {
        for (const fact of Object.values(doc.facts ?? {})) byKey.set(fact.noticeId, clone(fact))
      }
      for (const fact of Object.values(store.read().facts ?? {})) byKey.set(fact.noticeId, clone(fact))
      return [...byKey.values()]
    },
    closingsSince(mark) {
      const closings = []
      for (const doc of commits.slice(mark.commits)) if (doc.closing) closings.push(clone(doc.closing))
      if (store.read().closing) closings.push(clone(store.read().closing))
      return closings
    },
    async waitHeld() {
      for (let i = 0; i < 1000 && coreDouble.holds.length === 0; i += 1) await setImmediate()
      assert.ok(coreDouble.holds.length > 0, 'precondition: the bridge op is in flight')
    },
    pendingWaking(key) {
      return [...core.main.records.values()].filter((record) => record.wake === true && record.handed === undefined
        && (key === undefined || record.key === key || record.payloadRef?.taskIds?.includes(key)))
    },
    handoversOf(mark, key) {
      return w.handedSince(mark).filter((batch) => batch.keys.includes(key))
    },
    project: (args) => service.project(args, asMain(coreDouble.instance, args)),
    async add(title, extra = {}, project) {
      const out = await answer(() => service.add({
        ...(project === undefined ? {} : { project }),
        tasks: [{ ...WORK_BRIEF, title, status: STATUS.inProgress, ...extra }],
      }))
      assert.equal(out?.ok, true, 'precondition: add ' + title + ': ' + json(out))
      await w.tick()
      return out.created[0].id
    },
    async attach(taskId, sessionId = 'session-fbtest-l11-worker-' + ++sessionOrdinal, extra = {}) {
      const out = await answer(() => service.attach({ taskId, sessionId, target: L11.target.targetId, ...extra }))
      assert.equal(out?.ok, true, 'precondition: attach ' + sessionId + ' to ' + taskId + ': ' + json(out))
      await w.tick()
      return out.bindingId
    },
    async update(args) {
      return answer(() => service.update(args))
    },
    async drop(taskId, extra = {}) {
      const task = w.task(taskId)
      return answer(() => service.drop({ taskId, expectedVersion: task.version, ...extra }))
    },
    /**
     * Runs a close with the bridge op held in flight, records the durable close journal while it is held, then lets the
     * op finish. Answers { result, journal }; result is the service's answer (refusals are returned, not thrown).
     */
    async heldClose(holdOp, start) {
      controls.holdOp = holdOp
      let settled = false
      let outcome
      const pending = Promise.resolve().then(start).then((value) => { outcome = { value }; return value }, (error) => { outcome = { error }; throw error })
        .finally(() => { settled = true })
      pending.catch(() => {})
      for (let i = 0; i < 1000 && !settled && coreDouble.holds.length === 0; i += 1) await setImmediate()
      const journal = coreDouble.holds.length > 0 ? clone(store.read().closing) : null
      controls.holdOp = undefined
      coreDouble.release()
      await pending.catch(() => {})
      await w.tick()
      if (outcome?.error) throw outcome.error
      return { result: outcome?.value, journal }
    },
    /** Drops every open task quietly and drains, so one world can run several cases. */
    async clearTasks() {
      for (const task of store.read().tasks.filter((item) => item.status !== STATUS.done && item.status !== STATUS.dropped)) {
        const bindings = store.read().bindings.filter((b) => b.taskId === task.id && b.endedAt === null)
        for (const binding of bindings) await answer(() => service.detach({ taskId: task.id, bindingId: binding.bindingId }))
        await answer(() => service.update({ id: task.id, status: STATUS.dropped }))
      }
      await w.tick()
    },
  }
  return w
}

export { answer, json }
