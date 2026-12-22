/**
 * L09 test harness (recover an interrupted close): the board's real store, service and scheduler over an
 * in-memory storage domain, with core's taskSessions / taskCards / bridge boundary as a scripted stand-in.
 * A restart opens a fresh store and service over the persisted board document (a structuredClone of
 * store.read()) while the fake core's durable state (archived Session ids, task cards, withdrawn input)
 * survives in an explicit CoreState. No production source is stubbed and no DSH profile is touched.
 */
import assert from 'node:assert/strict'
import { setImmediate } from 'node:timers/promises'
import { createScheduler } from '../../src/scheduler.js'
import { createService } from '../../src/service.js'
import { emptyDoc } from '../../src/store.js'
import { bindProjectRuntime } from '../../src/project-handoff.js'
import { asMain } from '../main-caller.mjs'
import { WORK_BRIEF } from '../work-brief.mjs'
import { projectSessionsDouble, projectSessionsState } from '../ps1/fake-project-sessions.mjs'
import { SESSION_STATE, START, STATUS, answer, json, memoryBoardStore } from '../v4-support.mjs'
import { ids, importFacts, wakeHost } from '../unit/scheduler.mjs'

export { answer, json }

/** Test data: the manager, fake target, fixture names and valid Session ids. */
export const L09 = Object.freeze({
  manager: 'session-fbtest-l09-manager',
  caps: Object.freeze({ openTasks: 500, closedTasks: 500, watchHooks: 500 }),
  target: Object.freeze({ targetId: 't-fbtest09aaaaaaaaaa', endpointEpoch: 'e-fbtest09aaaaaaaaaa', name: 'fbtest-l09' }),
  title: (label) => 'L09 task ' + label,
  taskSession: (label) => 'session-fbtest-l09-task-' + label,
  worker: (label) => 'session-fbtest-l09-worker-' + label,
  review: (label) => ({ whatToReview: 'L09 what to review ' + label, howToVerify: 'L09 how to verify ' + label }),
  card: (label) => ({ id: 'card-fbtest-l09-' + label, questionId: 'question-fbtest-l09-' + label, question: 'L09 card ' + label }),
})

const clone = (value) => (value === undefined || value === null ? value : JSON.parse(JSON.stringify(value)))
/** How a fake core member answers: ok, in flight forever (a force quit), a refusal, an unverified answer or absent. */
export const CORE_MODE = Object.freeze({
  ok: 'ok', hold: 'hold', holdAfterWithdraw: 'hold-after-withdraw',
  fail: 'fail', unverified: 'unverified', unarchived: 'unarchived', absent: 'absent', throw: 'throw',
})

/** Durable state a restart keeps: archived Session ids and task cards the core already withdrew. */
export function createCoreState() {
  return {
    archived: new Set(),
    archiveApplied: [],
    cards: new Map(),
    inputWithdrawn: new Set(),
    port: undefined,
    projectArchived: new Set(),
  }
}

/**
 * The fake fishballInstance core. Each open world gets its own member object and call log; the durable
 * effects live in `state`. `options` are read at call time so a row can switch a member to hold/fail after setup.
 */
export function createFakeCore(state, spec = {}) {
  const options = {
    archive: { mode: CORE_MODE.ok, ...(spec.archive ?? {}) },
    archiveTask: { mode: CORE_MODE.ok, ...(spec.archiveTask ?? {}) },
    withdrawTask: { mode: CORE_MODE.ok, ...(spec.withdrawTask ?? {}) },
    stopActivity: { mode: CORE_MODE.ok, ...(spec.stopActivity ?? {}) },
    bridge: { holdOps: [], ...(spec.bridge ?? {}) },
    reopen: { mode: 'unexpected', ...(spec.reopen ?? {}) },
  }
  const calls = { archive: [], archiveTask: [], withdrawTask: [], withdrawInput: [], restoreInput: [], stopActivity: [], bridge: [], reopen: [] }
  const projectPlans = projectSessionsState()
  const projectDouble = projectSessionsDouble({ getPort: () => state.port, plans: projectPlans, archived: state.projectArchived, held: projectPlans.held })
  calls.project = projectDouble.calls
  const recordArchived = (taskId, sessionId) => {
    if (typeof sessionId === 'string') {
      state.archived.add(sessionId)
      state.archiveApplied.push({ taskId, sessionId })
    }
  }
  const standingOf = (taskId) => state.port?.taskStanding?.(taskId) ?? null

  async function archive(request) {
    const taskId = request?.taskId
    const sessionId = request?.sessionId
    const mode = options.archive.mode
    calls.archive.push({ taskId, sessionId, mode })
    if (mode === CORE_MODE.hold) return new Promise(() => {})
    if (mode === CORE_MODE.throw) throw Object.assign(new Error('fbtest l09 archive failed'), { code: options.archive.code ?? 'archive-failed' })
    if (mode === CORE_MODE.fail) return { ok: false, code: options.archive.code ?? 'archive-failed', taskId, sessionId }
    if (mode === CORE_MODE.unverified) return { ok: false, code: options.archive.code ?? 'archive-unverified', taskId, sessionId }
    if (mode === CORE_MODE.unarchived) return { ok: true, taskId, sessionId, archived: false }
    recordArchived(taskId, sessionId)
    return { ok: true, taskId, sessionId, archived: true }
  }

  async function archiveTask(taskId) {
    const standing = standingOf(taskId)
    const mode = options.archiveTask.mode
    calls.archiveTask.push({ taskId, sessionId: standing?.taskSessionId ?? null, generation: standing?.generation ?? null, mode })
    if (mode === CORE_MODE.hold) return new Promise(() => {})
    if (mode === CORE_MODE.throw) throw Object.assign(new Error('fbtest l09 archiveTask failed'), { code: options.archiveTask.code ?? 'archive-failed' })
    if (mode === CORE_MODE.fail) return { ok: false, code: options.archiveTask.code ?? 'archive-failed', taskId }
    const base = {
      ok: true, taskId, sessionId: standing?.taskSessionId ?? null, generation: standing?.generation ?? 1,
      cleared: { pending: 0, continuation: false },
    }
    if (mode === CORE_MODE.unverified || mode === CORE_MODE.unarchived) {
      return { ...base, archive: { attempted: true, archived: false, code: options.archiveTask.code ?? 'archive-failed' } }
    }
    recordArchived(taskId, base.sessionId)
    return { ...base, archive: { attempted: true, archived: true } }
  }

  function withdrawTask(taskId) {
    const cards = state.cards.get(taskId) ?? []
    const withdrawn = []
    for (const card of cards) {
      if (card.status === 'open') { card.status = 'withdrawn'; withdrawn.push(card.id) }
    }
    calls.withdrawTask.push({ taskId, withdrew: withdrawn })
    const mode = options.withdrawTask.mode
    if (mode === CORE_MODE.holdAfterWithdraw) return new Promise(() => {})
    if (mode === CORE_MODE.fail) return Promise.resolve({ ok: false, code: 'fbtest-l09-withdraw-refused', taskId })
    return Promise.resolve({ ok: true, taskId, cards: clone(cards) })
  }

  function withdrawInput(taskId) {
    calls.withdrawInput.push(taskId)
    state.inputWithdrawn.add(taskId)
    return 0
  }

  function restoreInput(taskId, overtaken) {
    calls.restoreInput.push({ taskId, overtaken: overtaken === true })
    return 0
  }

  function stopActivity(taskId) {
    const standing = standingOf(taskId)
    calls.stopActivity.push({ taskId })
    return Promise.resolve({ ok: true, taskId, sessionId: standing?.taskSessionId ?? null, stopped: false })
  }

  const taskSessions = {}
  if (options.archive.mode !== CORE_MODE.absent) taskSessions.archive = archive
  if (options.archiveTask.mode !== CORE_MODE.absent) taskSessions.archiveTask = archiveTask
  if (options.stopActivity.mode !== CORE_MODE.absent) taskSessions.stopActivity = stopActivity
  taskSessions.withdrawInput = withdrawInput
  taskSessions.restoreInput = restoreInput
  taskSessions.reopen = async (request) => {
    calls.reopen.push(clone(request))
    if (options.reopen.mode !== 'ok') return { ok: false, code: 'fbtest-l09-unexpected-reopen' }
    return {
      ok: true, taskId: request?.taskId, sessionId: request?.sessionId,
      generation: typeof request?.generation === 'number' ? request.generation + 1 : 2,
    }
  }

  const taskCards = Object.freeze({ withdrawTask })
  const bridgeHolds = []
  const bridge = () => Object.freeze({
    async call(op, args) {
      calls.bridge.push({ op, args: clone(args) })
      if (Array.isArray(options.bridge.holdOps) && options.bridge.holdOps.includes(op)) {
        await new Promise((resolve) => { bridgeHolds.push(resolve) })
      }
      return { ok: true }
    },
  })
  const instance = Object.freeze({
    manager: Object.freeze({ sessionId: () => L09.manager }),
    bridge,
    taskCards,
    taskSessions: Object.freeze(taskSessions),
    projectSessions: projectDouble.projectSessions,
  })
  return {
    instance, calls, options, state,
    releaseProjectHeld() { return projectDouble.release() },
    releaseBridge() { for (const resolve of bridgeHolds.splice(0)) resolve() },
  }
}

/**
 * Open the board over `doc` (default empty) with a shared durable core `state`. A restart calls this again
 * with a snapshot of the previous world's `doc()` and the same `state`, with fresh core options.
 */
export async function openL09(t, { doc = emptyDoc(), state = createCoreState(), options = {}, taskRecovery = () => true } = {}) {
  const newId = ids()
  const store = await memoryBoardStore(clone(doc), () => L09.caps)
  let at = START
  const notices = []
  const mainCalls = []
  const gate = { refuse: () => false }
  const stateOf = () => SESSION_STATE.idle
  const host = wakeHost(notices, {
    attempts: mainCalls,
    refuse: (attempt) => gate.refuse(attempt),
    now: () => at,
    taskSessionOf: (taskId) => store.read().tasks.find((task) => task.id === taskId)?.taskSessionId,
    taskGenerationOf: (taskId) => store.read().tasks.find((task) => task.id === taskId)?.generation ?? 1,
  })
  await importFacts(store, stateOf, host.manager)
  const scheduler = createScheduler({
    store, now: () => at, newId, stateOf,
    manager: host.manager, enqueueForTask: host.enqueueForTask, changed: host.changed,
    taskRecovery: (taskId) => taskRecovery(taskId), logger: { warn: () => {} }, runPoll: async () => false,
  })
  const core = createFakeCore(state, options)
  const sessions = Object.freeze({
    targets: () => [{ ...L09.target, state: 'connected' }],
    listed: () => [], refresh: async () => true,
    stateOf: () => SESSION_STATE.idle, memberTitle: () => 'fbtest worker', complete: () => true,
  })
  const service = createService({
    store, sessions, stateOf, scheduler, instance: () => core.instance,
    model: { has: async () => false }, now: () => at, limits: () => L09.caps,
    taskSessions: () => true,
  })
  state.port = service.taskPort
  // TB1 keeps service.js frozen: project-service/project-handoff resolve core through this module runtime.
  state.projectArchived ??= new Set()
  bindProjectRuntime({
    core: () => core.instance,
    agents: () => ({ get: () => undefined }),
    archivedIds: () => [...state.projectArchived],
  })

  const flush = async (yields = 20) => { for (let i = 0; i < yields; i += 1) await setImmediate() }
  const findTask = (taskId) => store.read().tasks.find((task) => task.id === taskId)
  let disposed = false
  const w = {
    store, service, scheduler, core, state, host, notices, mainCalls, gate, newId, target: L09.target,
    now: () => at,
    advance: (ms) => { at += ms },
    doc: () => store.read(),
    task: findTask,
    view: (taskId) => service.view({ taskIds: [taskId] }).tasks[0],
    standing: (taskId) => service.taskPort.taskStanding(taskId),
    flush,
    async settle() { await flush(40) },
    async tick(ms = 0) {
      if (ms) at += ms
      await scheduler.evaluate()
      await flush()
      await scheduler.evaluate()
      await flush()
    },
    async evaluateStop(seq) { await scheduler.evaluate(completed(seq)); await flush() },
    mark() { return { main: mainCalls.length, notices: notices.length, lane: host.laneCalls.length, laneRecords: host.laneRecords.length } },
    since(mark) {
      return {
        main: mainCalls.slice(mark.main),
        notices: notices.slice(mark.notices),
        laneCalls: host.laneCalls.slice(mark.lane),
        laneRecords: host.laneRecords.slice(mark.laneRecords),
      }
    },
    async add(title, extra = {}, project) {
      const out = await answer(() => service.add({
        ...(project === undefined ? {} : { project }),
        tasks: [{ ...WORK_BRIEF, title, status: STATUS.inProgress, ...extra }],
      }))
      assert.equal(out?.ok, true, 'precondition: add ' + title + ': ' + json(out))
      await flush()
      return out.created[0].id
    },
    async bindTask(taskId, sessionId) {
      const out = await service.taskPort.bindTaskSession({ taskId, taskSessionId: sessionId })
      assert.equal(out?.ok, true, 'precondition: bind task Session ' + sessionId + ' to ' + taskId + ': ' + json(out))
      await flush()
      return sessionId
    },
    async attach(taskId, sessionId, extra = {}) {
      const out = await answer(() => service.attach({ taskId, sessionId, target: L09.target.targetId, ...extra }))
      assert.equal(out?.ok, true, 'precondition: attach ' + sessionId + ' to ' + taskId + ': ' + json(out))
      await w.tick()
      return out.bindingId
    },
    update(args) { return answer(() => service.update(args)) },
    async fileReview(taskId, review) {
      const out = await w.update({ id: taskId, status: STATUS.awaitingReview, review })
      assert.equal(out?.ok, true, 'precondition: file review on ' + taskId + ': ' + json(out))
      const reviewId = findTask(taskId)?.review?.id
      assert.equal(typeof reviewId, 'string', 'precondition: review id exists')
      return reviewId
    },
    approve(taskId, reviewId) {
      const task = findTask(taskId)
      return answer(() => service.approve({ taskId, expectedVersion: task.version, reviewId }))
    },
    drop(taskId) {
      const task = findTask(taskId)
      return answer(() => service.drop({ taskId, expectedVersion: task.version }))
    },
    step(args) { return answer(() => service.step(args)) },
    project(args) { return answer(() => service.project(args, asMain(core.instance, args))) },
    deleteProject(args) { return answer(() => service.deleteProject(args)) },
    async recoverClose() { await service.recoverClose(); await flush() },
    async recoverDeletion() { await service.recoverDeletion(); await flush() },
    seedCards(taskId, cards = [L09.card(taskId)]) {
      state.cards.set(taskId, cards.map((card) => ({ ...card, status: 'open' })))
    },
    cardsOf(taskId) { return clone(state.cards.get(taskId) ?? []) },
    async waitForCall(kind, taskId) {
      for (let i = 0; i < 1000; i += 1) {
        const calls = core.calls[kind].filter((call) => taskId === undefined || call.taskId === taskId)
        if (calls.length > 0) return calls.at(-1)
        await setImmediate()
      }
      throw new Error('fbtest l09: no ' + kind + ' call for ' + taskId)
    },
    async waitForBridge(op) {
      for (let i = 0; i < 1000; i += 1) {
        const call = core.calls.bridge.find((item) => item.op === op)
        if (call !== undefined) return call
        await setImmediate()
      }
      throw new Error('fbtest l09: no bridge call ' + op)
    },
    releaseBridge() { core.releaseBridge() },
    dispose() {
      if (disposed) return
      disposed = true
      try { scheduler.dispose() } catch { /* disposed */ }
      try { store.close?.() } catch { /* memory store */ }
    },
  }
  t.after(() => w.dispose())
  return w
}

/** All main wake attempts as flat board events, whether core received a single event or a batch. */
export function wakeEvents(attempts) {
  return attempts.map((input) => (Array.isArray(input) ? input : [input])).flat()
}

/** A completed Fishball turn end (one new stop key) for scheduler.evaluate. */
export function completed(seq) { return { sessionId: L09.manager, seq, outcome: 'completed' } }
