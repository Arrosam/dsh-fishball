/**
 * TB2b test harness: the board's real store, service and scheduler over an in-memory domain, with a
 * scripted core boundary that records project-lane publications (enqueueForProject), task-lane
 * publications (enqueueForTask), main wakes (manager.enqueueWake) and move withdrawal callbacks.
 * Fixtures are test data only; expectations live in the tb2b-*.test.mjs rows.
 */
import assert from 'node:assert/strict'
import { setImmediate } from 'node:timers/promises'
import { createScheduler } from '../../src/scheduler.js'
import { createService } from '../../src/service.js'
import { bindProjectRuntime } from '../../src/project-handoff.js'
import { emptyDoc } from '../../src/store.js'
import { WORK_BRIEF } from '../work-brief.mjs'
import { SESSION_STATE, START, STATUS, WITHDRAWING_CORE, answer, json, memoryBoardStore } from '../v4-support.mjs'
import { ids, importFacts, wakeHost } from '../unit/scheduler.mjs'
import { PROJECT } from '../../src/constants/projects.js'

export { answer, json, START, STATUS }

export const TB2B = Object.freeze({
  main: 'session-fbtest-tb2b-main',
  caps: Object.freeze({ openTasks: 500, closedTasks: 500, watchHooks: 500 }),
  target: Object.freeze({ targetId: 't-fbtesttb2baaaaaaaaaa', endpointEpoch: 'e-fbtesttb2baaaaaaaaaa', name: 'fbtest-tb2b' }),
  project: Object.freeze({
    a: Object.freeze({ id: 'p_aaaaaaaa-aaaa-4aaa-8aaa-aaaaaaaaaaaa', name: 'fbtest Project A', sessionId: 'session-fishball-project-a' }),
    b: Object.freeze({ id: 'p_bbbbbbbb-bbbb-4bbb-8bbb-bbbbbbbbbbbb', name: 'fbtest Project B', sessionId: 'session-fishball-project-b' }),
    child: Object.freeze({ id: 'p_cccccccc-cccc-4ccc-8ccc-cccccccccccc', name: 'fbtest Project Child', sessionId: 'session-fishball-project-child' }),
  }),
  defaultProject: PROJECT.defaultId,
  review: (label = 'tb2b') => ({ whatToReview: 'fbtest what to review ' + label, howToVerify: 'fbtest how to verify ' + label }),
  title: (label) => 'fbtest tb2b ' + label,
  taskSession: (label) => 'session-fbtest-tb2b-task-' + label,
  worker: (label) => 'session-fbtest-tb2b-worker-' + label,
})

const clone = (value) => (value === undefined || value === null ? value : JSON.parse(JSON.stringify(value)))

/** A valid stored Project record with a bound, active Project Session (or Default). */
export function projectRecord({ id, name, sessionId, parent = null }) {
  const base = { id, name, parent_project_id: parent, icon: 'folder' }
  if (sessionId === undefined) return base
  return {
    ...base,
    projectSessionId: sessionId,
    projectSessionStatus: 'active',
    brief: { goal: 'fbtest goal', criteria: 'fbtest criteria', background: 'fbtest background', ownerWords: [], messageId: 'fb_project_brief_' + id, createdAt: 1 },
    projectHandoff: { requestId: 'fbtest-req-' + id, state: 'admitted' },
  }
}

/** The board document with Default plus the given non-default Projects (id/name/sessionId/parent). */
export function docWithProjects(projects = [TB2B.project.a, TB2B.project.b, TB2B.project.child]) {
  const base = emptyDoc()
  return {
    ...base,
    projects: [...base.projects, ...projects.map((project) => projectRecord({
      ...project,
      parent: project.parent ?? (project === TB2B.project.child ? TB2B.project.a.id : null),
      sessionId: project.sessionId ?? 'session-fishball-project-' + project.name.replace(/[^a-z0-9]+/gi, '-').toLowerCase(),
    }))],
  }
}

const projectMapOf = (doc) => new Map(doc.projects.map((project) => [project.id, project]))
const completed = (sessionId, seq, taskId, projectId) => ({ sessionId, seq, outcome: 'completed', ...(taskId === undefined ? {} : { taskId }), ...(projectId === undefined ? {} : { projectId }) })

/**
 * Open one TB2b board: real store, service, scheduler and source view. Core is faked at the published
 * boundary only: main lane (manager.enqueueWake), task lanes (enqueueForTask), Project lanes
 * (enqueueForProject with per-record stamps), move withdrawal callback, taskSessions archive/reopen.
 */
export async function openTb2b(t, { projects, doc, withProjectCallback = true, holdProjects = [], refuseProjects = [], newId = ids(), taskRecovery } = {}) {
  const initial = doc ?? docWithProjects(projects)
  const store = await memoryBoardStore(clone(initial), () => TB2B.caps)
  let at = START
  // Core sequence numbers are durable and monotonic: a restarted world continues above every
  // admission/lastSeq already persisted in the snapshot, so a new admission never collides with
  // the inherited admission it is replacing (which would re-trigger recovery on the next derive).
  const persistedSeq = Math.max(0, ...Object.values(initial.wakes ?? {}).flatMap((wake) => [
    Number.isSafeInteger(wake?.admission) ? wake.admission : 0,
    Number.isSafeInteger(wake?.lastSeq) ? wake.lastSeq : 0,
  ]))
  let seq = persistedSeq
  const mainCalls = []
  const notices = []
  const projectCalls = []
  const withdrawCalls = []
  const projectRecords = new Map()
  const projectHanded = []
  const taskTurnEnds = new Map()
  const hold = new Set(holdProjects)
  const refuse = new Set(refuseProjects)
  const archivedProjects = new Set()
  const archiveCalls = []
  const archiveApplied = new Set()
  const archiveWaiters = []
  let archiveHeld = false
  const stateOf = () => SESSION_STATE.idle
  const taskSessionOf = (taskId) => store.read().tasks.find((task) => task.id === taskId)?.taskSessionId
  const base = wakeHost(notices, {
    attempts: mainCalls,
    now: () => at,
    taskSessionOf,
    taskGenerationOf: (taskId) => store.read().tasks.find((task) => task.id === taskId)?.generation ?? 1,
  })
  let view
  let draining = false
  let drainAgain = false
  const drainProjects = async () => {
    if (draining) { drainAgain = true; return }
    draining = true
    try {
      do {
        drainAgain = false
        if (!view) break
        for (const record of [...projectRecords.values()]) {
          if (record.handed) continue
          const projectId = record.delivery.projectId
          if (hold.has(projectId)) continue
          if (view.isObsolete(record)) {
            record.handed = 'discarded'
            await view.settle(record, 'discarded')
            continue
          }
          if (!view.isCurrent(record)) continue
          record.handed = 'admitted'
          projectHanded.push({
            projectId, taskId: record.delivery.taskId, key: record.key, wake: record.wake,
            target: clone(record.target), delivery: clone(record.delivery),
            text: view.present(record, [record]).map((part) => part.text).join('\n'),
          })
          await view.settle(record, 'admitted')
        }
      } while (drainAgain)
    } finally { draining = false }
  }
  const scheduleDrain = () => { queueMicrotask(() => { void drainProjects().catch(() => {}) }) }
  const enqueueForProject = async (projectId, input, taskId) => {
    const events = clone(Array.isArray(input) ? input : [input])
    const call = { projectId, events, taskId, seq: ++seq, at, outcome: null }
    projectCalls.push(call)
    if (refuse.has(projectId)) {
      call.outcome = 'refused'
      throw Object.assign(new Error('fbtest project lane unavailable'), { code: 'fbtest-project-lane-unavailable' })
    }
    const project = projectMapOf(store.read()).get(projectId)
    const target = projectId === PROJECT.defaultId
      ? { kind: 'main', sessionId: TB2B.main }
      : { kind: 'project', sessionId: project?.projectSessionId ?? null }
    const key = projectId + '\n' + String(taskId) + '\n'
    for (const event of events) {
      const id = key + event.key
      if (!projectRecords.has(id)) {
        projectRecords.set(id, {
          ...event, seq: ++seq, timeMs: at, target: clone(target),
          delivery: { projectId, taskId: taskId ?? null },
        })
      }
    }
    call.outcome = 'accepted'
    scheduleDrain()
  }
  const withdrawProjectTask = async (projectId, taskId) => {
    withdrawCalls.push({ projectId, taskId })
  }
  const coreInstance = Object.freeze({
    manager: Object.freeze({ sessionId: () => TB2B.main }),
    bridge: () => Object.freeze({ call: async () => ({ ok: true }) }),
    taskCards: WITHDRAWING_CORE.taskCards,
    taskSessions: {
      ...WITHDRAWING_CORE.taskSessions,
      async archive(request) {
        archiveCalls.push({ taskId: request?.taskId, sessionId: request?.sessionId })
        const finish = () => {
          if (typeof request?.sessionId === 'string') archiveApplied.add(request.sessionId)
          return { ok: true, taskId: request?.taskId, sessionId: request?.sessionId, archived: true }
        }
        if (archiveHeld) return new Promise((resolve) => { archiveWaiters.push(() => resolve(finish())) })
        return finish()
      },
      async reopen(request) {
        return { ok: true, taskId: request?.taskId, sessionId: request?.sessionId, generation: (request?.generation ?? 1) + 1 }
      },
    },
    projectSessions: Object.freeze({
      archived: (projectId) => {
        const project = projectMapOf(store.read()).get(projectId)
        return projectId !== PROJECT.defaultId && project?.projectSessionId != null && archivedProjects.has(project.projectSessionId)
      },
    }),
  })
  bindProjectRuntime({
    core: () => coreInstance,
    agents: () => ({ get: () => undefined }),
    archivedIds: () => [...archivedProjects],
  })
  await importFacts(store, stateOf, base.manager)
  const schedulerOptions = {
    store, stateOf, manager: base.manager, enqueueForTask: base.enqueueForTask,
    ...(withProjectCallback ? { enqueueForProject } : {}),
    withdrawProjectTask, changed(current) { view = current; base.changed(current); scheduleDrain() },
    now: () => at, newId, logger: { warn: () => {} }, runPoll: async () => false,
    ...(taskRecovery === undefined ? {} : { taskRecovery }),
  }
  let scheduler = createScheduler(schedulerOptions)
  t.after(() => { try { scheduler.dispose() } catch { /* disposed */ } })
  const forward = new Proxy({}, { get: (_, key) => { const value = scheduler[key]; return typeof value === 'function' ? value.bind(scheduler) : value } })
  const sessions = {
    targets: () => [{ ...TB2B.target, state: 'connected' }], listed: () => [], refresh: async () => true,
    stateOf: () => SESSION_STATE.idle, memberTitle: () => 'fbtest worker', complete: () => true,
  }
  const service = createService({ store, sessions, stateOf, scheduler: forward, instance: () => coreInstance, model: { has: async () => false }, now: () => at, limits: () => TB2B.caps, taskSessions: () => true })
  let stopSeq = 0
  let turnSeq = 0
  const flush = async (yields = 14) => { for (let i = 0; i < yields; i += 1) await setImmediate() }
  const w = {
    store, service, scheduler, core: coreInstance, notices, mainCalls, projectCalls, withdrawCalls,
    projectRecords, projectHanded, archivedProjects, archiveCalls, archiveApplied, newId,
    now: () => at,
    advance: (ms) => { at += ms },
    doc: () => store.read(),
    task: (taskId) => store.read().tasks.find((task) => task.id === taskId),
    project: (projectId) => projectMapOf(store.read()).get(projectId),
    viewOf: () => view,
    flush,
    tick(ms = 0) {
      if (ms) at += ms
      return (async () => {
        await scheduler.evaluate()
        await flush()
        await scheduler.evaluate()
        await flush()
        scheduleDrain()
        await flush()
      })()
    },
    async stop() {
      at += 30_000
      await scheduler.evaluate(completed(TB2B.main, ++stopSeq))
      await flush()
      await scheduler.evaluate()
      await flush()
      scheduleDrain()
      await flush()
    },
    async projectTurn(projectId, sessionId) {
      at += 30_000
      const sid = sessionId ?? (projectId === PROJECT.defaultId ? TB2B.main : w.project(projectId)?.projectSessionId)
      await scheduler.evaluate(completed(sid, ++turnSeq, undefined, projectId))
      await flush()
      await scheduler.evaluate()
      await flush()
      scheduleDrain()
      await flush()
    },
    async taskTurn(taskId, sessionId) {
      at += 30_000
      const sid = sessionId ?? w.task(taskId)?.taskSessionId
      await scheduler.evaluate(completed(sid, ++turnSeq, taskId))
      await flush()
      await scheduler.evaluate()
      await flush()
      scheduleDrain()
      await flush()
    },
    async add(projectId, title, extra = {}) {
      const out = await answer(() => service.add({ ...(projectId === undefined ? {} : { project: projectId }), tasks: [{ ...WORK_BRIEF, title, status: STATUS.inProgress, ...extra }] }))
      assert.equal(out?.ok, true, 'precondition: add ' + title + ': ' + json(out))
      await flush()
      return out.created[0].id
    },
    async bindTask(taskId, sessionId) {
      const out = await service.taskPort.bindTaskSession({ taskId, taskSessionId: sessionId })
      assert.equal(out?.ok, true, 'precondition: bind ' + taskId + ' -> ' + sessionId + ': ' + json(out))
      await flush()
      return sessionId
    },
    async update(args) {
      const out = await answer(() => service.update(args))
      assert.equal(out?.ok, true, 'precondition: update ' + json(args) + ': ' + json(out))
      await flush()
      return out
    },
    async attach(taskId, sessionId = TB2B.worker('default'), extra = {}) {
      const out = await answer(() => service.attach({ taskId, sessionId, target: TB2B.target.targetId, ...extra }))
      assert.equal(out?.ok, true, 'precondition: attach ' + sessionId + ': ' + json(out))
      await w.tick()
      return out.bindingId
    },
    async fileReview(taskId, review = TB2B.review(taskId)) {
      await w.update({ id: taskId, status: STATUS.awaitingReview, review })
      const reviewId = w.task(taskId)?.review?.id
      assert.equal(typeof reviewId, 'string', 'precondition: review id exists')
      return reviewId
    },
    approve(taskId, reviewId, extra = {}) {
      const task = w.task(taskId)
      return answer(() => service.approve({ taskId, expectedVersion: task.version, reviewId, ...extra }))
    },
    sendBack(taskId, reviewId, feedback = 'fbtest send back feedback') {
      return answer(() => service.sendBack({ taskId, reviewId, feedback }))
    },
    drop(taskId) {
      const task = w.task(taskId)
      return answer(() => service.drop({ taskId, expectedVersion: task.version }))
    },
    reopen(taskId, instruction = 'fbtest reopen instruction') {
      const task = w.task(taskId)
      return answer(() => service.reopen({ taskId, expectedVersion: task.version, instruction }))
    },
    step(args) { return answer(() => service.step(args)) },
    mark() {
      return {
        main: mainCalls.length, notices: notices.length, project: projectCalls.length,
        withdraw: withdrawCalls.length, handed: projectHanded.length,
        lane: base.laneCalls.length, laneRecords: base.laneRecords.length,
      }
    },
    since(mark) {
      return {
        mainCalls: mainCalls.slice(mark.main),
        notices: notices.slice(mark.notices),
        projectCalls: projectCalls.slice(mark.project),
        withdrawCalls: withdrawCalls.slice(mark.withdraw),
        projectHanded: projectHanded.slice(mark.handed),
        laneCalls: base.laneCalls.slice(mark.lane),
        laneRecords: base.laneRecords.slice(mark.laneRecords),
      }
    },
    holdProject(projectId, held = true) { if (held) hold.add(projectId); else hold.delete(projectId); scheduleDrain(); return true },
    failProject(projectId, fail = true) { if (fail) refuse.add(projectId); else refuse.delete(projectId); return true },
    archiveProject(projectId) { const project = w.project(projectId); if (project?.projectSessionId) archivedProjects.add(project.projectSessionId); return true },
    setArchiveHold(held) { archiveHeld = held; return true },
    releaseArchive() { for (const resolve of archiveWaiters.splice(0)) resolve(); return true },
    async recoverClose() { await service.recoverClose(); await flush(); await w.tick(); await flush() },
    snapshot: () => clone(store.read()),
    dispose() {
      if (w._disposed) return
      w._disposed = true
      try { scheduler.dispose() } catch { /* disposed */ }
      try { store.close?.() } catch { /* memory store */ }
    },
    laneOf: base.laneOf,
    isCurrent: base.isCurrent,
    isObsolete: base.isObsolete,
    settle: base.settle,
    present: base.present,
  }
  return w
}

/** The last event key of the given facts (events are board event objects). */
export const eventKeys = (calls) => calls.flatMap((call) => (call.events ?? []).map((event) => event.key))
