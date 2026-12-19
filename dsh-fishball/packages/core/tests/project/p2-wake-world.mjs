/**
 * Shared test world for the P2 project-message wake tests. Built only from the public wake-queue
 * surface and the existing test harnesses (fake clock, fake DSH Agent, real DSH storage).
 */
import assert from 'node:assert/strict'
import { resolve } from 'node:path'
import { setImmediate } from 'node:timers/promises'
import { WAKE_ORIGIN } from 'fishball-shared/wake-source'
import { importBound } from 'fishball-test-helpers/bind'
import { TempDirsHelper } from 'fishball-test-helpers/temp-dirs'
import { storageContext } from '../identity/storage.mjs'

const load = (file) => importBound(resolve(import.meta.dirname, '../../src/wake-queue', file))
export const storeModule = await load('store.js')
export const queueModule = await load('queue.js')
export const messageModule = await load('message.js')
export const driverModule = await load('driver.js')
export const recipientsModule = await load('recipients.js')

export const { openWakeStore, MAIN_TARGET, WAKE_STORE, taskTarget } = storeModule
export const { createWakeQueue } = queueModule
export const { buildWakeMessage } = messageModule
export const { createWakeDriver, WAKE_DRIVER } = driverModule
export const { createWakeRecipients } = recipientsModule

export const CLOCK = Object.freeze({ start: 1_000, delaySeconds: 10, windowMs: 10_000, edgeMs: 1, stepMs: 2_000, flushLimit: 64, quietTurns: 2 })
export const SESSION = Object.freeze({ main: 'session-main', projectA: 'session-fishball-project-A', projectB: 'session-fishball-project-B', taskA: 'session-fishball-task-A' })
export const DSH = Object.freeze({
  status: 'agent/status', inboxClaimed: 'agent/inbox/claimed', preStep: 'agent/pre-step',
  sessionEvent: 'session/event', sessionFlush: 'session/flush',
  turnStart: 'turn/start', turnEnd: 'turn/end', userMessage: 'user/message',
  idle: 'idle', running: 'running', enterStep: 'enter', nextTurn: 'next-turn',
  completed: Object.freeze({ kind: 'completed' }), blocked: Object.freeze({ kind: 'blocked' }),
  ownerSource: Object.freeze({ kind: 'user' }),
})

export const isOwnerInput = (message) => message?.source?.kind === DSH.ownerSource.kind && message.source.principal === undefined

export function fakeClock(start = CLOCK.start) {
  let now = start
  let seq = 0
  const pending = new Map()
  const timers = Object.freeze({
    setTimeout(fn, ms = 0) {
      const id = ++seq
      pending.set(id, { id, fn, due: now + Math.max(0, Number(ms) || 0) })
      const handle = { id, unref: () => handle, ref: () => handle, hasRef: () => false }
      return handle
    },
    clearTimeout(handle) { pending.delete(handle?.id ?? handle) },
  })
  function fireDue() {
    const due = [...pending.values()].filter((entry) => entry.due <= now).sort((x, y) => x.due - y.due || x.id - y.id)
    let fired = 0
    for (const entry of due) if (pending.delete(entry.id)) { fired += 1; entry.fn() }
    return fired
  }
  async function flush() {
    let quiet = 0
    for (let i = 0; i < CLOCK.flushLimit; i += 1) {
      const fired = fireDue()
      await setImmediate()
      if (fired === 0 && fireDue() === 0) { quiet += 1; if (quiet >= CLOCK.quietTurns) return } else quiet = 0
    }
    assert.fail('fake clock did not reach quiescence')
  }
  return {
    timers, flush, now: () => now,
    scheduled: () => pending.size,
    async advanceTo(ms) { assert.ok(ms >= now, 'the clock never moves back'); now = ms; await flush() },
    async advance(ms) { now += ms; await flush() },
  }
}

export function eventBus() {
  const listeners = new Map()
  return {
    on(name, fn) { if (!listeners.has(name)) listeners.set(name, new Set()); listeners.get(name).add(fn); return () => listeners.get(name)?.delete(fn) },
    emit(name, ...args) { return Promise.all([...(listeners.get(name) ?? [])].map((fn) => fn(...args))) },
  }
}

export function agentScope() {
  const disposers = []
  let disposed = false
  return {
    effect(execute) { if (disposed) throw new Error('fbtest: effect on a disposed scope'); const dispose = execute(); disposers.push(dispose); return dispose },
    async dispose() { disposed = true; for (const dispose of disposers.splice(0).reverse()) await dispose?.() },
    get disposed() { return disposed },
  }
}

export function fakeAgent(id, clock, bus, { createdAt = clock.now(), log = [], busy = false, nextStep = [] } = {}) {
  const listeners = new Map()
  const events = [...log]
  let seq = events.length
  let turn = 0
  let isBusy = busy
  let inMaintenance = false
  let idleWaiters = []
  const session = { id, header: { createdAt }, snapshotEvents: () => [...events] }
  const nextTurn = []
  const stepQueue = [...nextStep]
  const local = (name) => [...(listeners.get(name) ?? [])]
  const emitLocal = (name, ...args) => Promise.all(local(name).map((fn) => fn(...args)))
  function releaseIdle() {
    if (isBusy || inMaintenance) return
    const waiters = idleWaiters
    idleWaiters = []
    for (const done of waiters) done()
  }
  const agent = {
    id, session, followups: [], requests: [], onMaintenance: undefined,
    get busy() { return isBusy },
    get status() { return isBusy ? DSH.running : DSH.idle },
    inbox: {
      nextTurn, nextStep: stepQueue,
      remove(messageId) {
        for (const queue of [nextTurn, stepQueue]) {
          const i = queue.findIndex((message) => message.id === messageId)
          if (i !== -1) { queue.splice(i, 1); return true }
        }
        return false
      },
    },
    ctx: {
      on(name, fn) {
        if (name === DSH.sessionEvent || name === DSH.sessionFlush) return bus.on(name, fn)
        if (!listeners.has(name)) listeners.set(name, new Set())
        listeners.get(name).add(fn)
        return () => listeners.get(name)?.delete(fn)
      },
    },
    runMaintenance(job) {
      if (isBusy || inMaintenance) throw new Error('fbtest: agent ' + id + ' is not idle')
      inMaintenance = true
      const hook = agent.onMaintenance
      agent.onMaintenance = undefined
      hook?.()
      return Promise.resolve().then(() => job(new AbortController().signal)).finally(() => { inMaintenance = false; releaseIdle() })
    },
    whenIdle() { return isBusy || inMaintenance ? new Promise((done) => idleWaiters.push(done)) : Promise.resolve() },
    send(message, target) { (target === DSH.nextTurn ? nextTurn : stepQueue).push(message); if (target === DSH.nextTurn) agent.followups.push(message) },
    followup(message) { nextTurn.push(message); agent.followups.push(message) },
    steer(message) { stepQueue.push(message) },
    inject(message) { stepQueue.push(message) },
    cancel() {},
    emit: emitLocal,
    setBusy() { isBusy = true; return emitLocal(DSH.status, { agent, status: DSH.running }) },
    setIdle() { isBusy = false; releaseIdle(); return emitLocal(DSH.status, { agent, status: DSH.idle }) },
    sessionEvent(type, data) {
      const entry = { type, seq: ++seq, time: clock.now(), data }
      events.push(entry)
      return bus.emit(DSH.sessionEvent, session, entry)
    },
    async claim(messages, { beforePreStep } = {}) {
      await agent.setBusy()
      turn += 1
      await agent.sessionEvent(DSH.turnStart, { turn })
      for (const message of messages) {
        agent.inbox.remove(message.id)
        await emitLocal(DSH.inboxClaimed, { agent, message, turn })
      }
      if (beforePreStep) await beforePreStep({ agent, messages, turn })
      const payload = { agent, messages, turn, step: 1, signal: new AbortController().signal }
      const chain = local(DSH.preStep)
      const next = (i) => i < chain.length ? chain[i](payload, () => next(i + 1)) : Promise.resolve({ kind: DSH.enterStep, messages })
      return next(0)
    },
    async admit(decision) {
      const admitted = decision?.kind === DSH.enterStep ? decision.messages : []
      agent.requests.push(admitted)
      for (const entry of admitted) await agent.sessionEvent(DSH.userMessage, entry)
      await bus.emit(DSH.sessionFlush, session)
      return admitted
    },
    async endTurn(reason = DSH.completed) { await agent.sessionEvent(DSH.turnEnd, { turn, reason }); await agent.setIdle() },
    async completeTurn(messages, options) { const decision = await agent.claim(messages, options); const admitted = await agent.admit(decision); await agent.endTurn(); return { decision, admitted } },
    async crashAfterAdmission(messages) { const decision = await agent.claim(messages); return { decision, admitted: await agent.admit(decision) } },
  }
  return agent
}

/** A mutable stand-in board port with tasks and Projects, read on every call. */
export function boardPort({ tasks = {}, projects = {}, omitTaskProjectId = false, omitProjectIdForSession = false } = {}) {
  const taskMap = new Map(Object.entries(tasks).map(([taskId, row]) => [taskId, { generation: 1, open: true, closing: false, ...row }]))
  const projectMap = new Map(Object.entries(projects))
  const sessionOf = (project) => project?.sessionId ?? project?.projectSessionId ?? null
  const port = {
    tasks: taskMap, projects: projectMap,
    taskSessionIdFor(taskId) { return taskMap.get(taskId)?.taskSessionId ?? null },
    taskIdForSession(sessionId) { for (const [taskId, row] of taskMap) if (row.taskSessionId === sessionId) return taskId; return null },
    taskStanding(taskId) {
      const row = taskMap.get(taskId)
      if (!row) return null
      return { taskSessionId: row.taskSessionId ?? null, generation: row.generation, open: row.open, closing: row.closing === true, ...(row.projectId === undefined ? {} : { projectId: row.projectId }) }
    },
    projectHandoffState(projectId) { const row = projectMap.get(projectId); return row ? structuredClone(row) : null },
    projectSessionIdFor(projectId) { return sessionOf(projectMap.get(projectId)) },
    projectIdForSession(sessionId) { for (const [projectId, row] of projectMap) if (sessionOf(row) === sessionId) return projectId; return null },
    projectStanding(projectId) {
      const row = projectMap.get(projectId)
      if (!row) return null
      return { projectId, projectSessionId: sessionOf(row), status: row.status, handoff: row.handoff ?? null,
        ...(row.bound === undefined ? {} : { bound: row.bound }), ...(row.messageId === undefined ? {} : { messageId: row.messageId }) }
    },
    setTask(taskId, change) { taskMap.set(taskId, { generation: 1, open: true, closing: false, ...taskMap.get(taskId), ...change }) },
    setProject(projectId, change) { projectMap.set(projectId, { ...projectMap.get(projectId), ...change }) },
    deleteProject(projectId) { projectMap.delete(projectId) },
    deleteTask(taskId) { taskMap.delete(taskId) },
  }
  if (omitTaskProjectId) delete port.taskProjectId
  else port.taskProjectId = (taskId) => taskMap.get(taskId)?.projectId ?? null
  if (omitProjectIdForSession) delete port.projectIdForSession
  return port
}

export function openWorldFixture(t, { port, standing, activate, activateMain, activateProject, withMain = true, recipients: recipientOptions = {} } = {}) {
  const dirs = new TempDirsHelper()
  const root = dirs.make('fbtest-p2-')
  const clock = fakeClock()
  const w = {
    clock, root, holder: { port, archived: new Set(), archivedFn: undefined }, settles: [], activations: [], mainActivations: [], warnings: [], life: undefined,
  }
  const archived = (sessionId) => (w.holder.archivedFn ?? ((id) => w.holder.archived.has(id)))(sessionId)
  async function close() {
    const life = w.life
    w.life = undefined
    if (!life) return
    try { life.driver.close() } finally { try { await life.queue.close() } finally { await life.storage.ctx.fiber.dispose() } }
  }
  t.after(async () => { try { await close() } finally { await dirs.remove(root) } })
  async function open(beforeStart) {
    const bus = eventBus()
    const storage = await storageContext(root)
    const store = await openWakeStore(storage.ctx, storage.helpers)
    const queue = createWakeQueue({ store, now: clock.now, delaySeconds: () => CLOCK.delaySeconds })
    const main = withMain ? fakeAgent(SESSION.main, clock, bus) : undefined
    const logger = Object.freeze({ debug() {}, info() {}, warn: (...args) => w.warnings.push(['warn', ...args]), error: (...args) => w.warnings.push(['error', ...args]) })
    let recipients
    const driver = createWakeDriver({
      queue, now: clock.now, timers: clock.timers, logger, isDirectInput: isOwnerInput,
      activate: (target) => {
        w.activations.push(target)
        return activate ? activate(target, w) : recipients.activate(target)
      },
      standing: standing ?? ((target) => recipients.standing(target)),
    })
    const options = {
      driver, queue, port: () => w.holder.port, logger, archived,
      activateMain: async () => { w.mainActivations.push(clock.now()); return activateMain ? activateMain(w) : main },
      ...(activateProject === undefined ? {} : { activateProject }),
      ...recipientOptions,
    }
    recipients = createWakeRecipients(options)
    driver.registerSource({
      origin: WAKE_ORIGIN.plugin, isCurrent: () => true,
      settle: (record, outcome, reason) => { w.settles.push({ key: record.key, target: record.target, kind: record.target.kind, outcome, reason: reason ?? null }) },
    })
    w.life = { storage, store, queue, driver, recipients, bus, main }
    if (main) { driver.prepare(main, MAIN_TARGET); driver.bind(main, MAIN_TARGET) }
    await beforeStart?.(w)
    await driver.start()
    await clock.flush()
    return w
  }
  Object.defineProperties(w, {
    queue: { get: () => w.life.queue }, driver: { get: () => w.life.driver }, recipients: { get: () => w.life.recipients },
    store: { get: () => w.life.store }, main: { get: () => w.life.main }, bus: { get: () => w.life.bus },
  })
  Object.assign(w, {
    agent: (id, opts) => fakeAgent(id, clock, w.life.bus, opts),
    task(id, { publish = true, prepare = true, ...opts } = {}) {
      const live = w.agent(id, opts)
      const scope = agentScope()
      if (prepare) w.recipients.prepareTask(scope, live)
      if (publish) w.recipients.publishTask(live)
      return { live, scope }
    },
    project(id, { publish = true, prepare = true, ...opts } = {}) {
      const live = w.agent(id, opts)
      const scope = agentScope()
      if (prepare) w.recipients.prepareProject(scope, live)
      if (publish) w.recipients.publishProject(live)
      return { live, scope }
    },
    async restart(beforeStart) { await close(); return open(beforeStart) },
  })
  w.ready = open()
  return w
}
export const openWorld = (t, options) => openWorldFixture(t, options).ready
export const dueAfter = (w) => w.clock.now() + CLOCK.windowMs
export const pendingKeys = (w, target) => w.queue.forTarget(target).pending().map(({ key }) => key)
export const storedKeys = (w, target) => w.store.read().pending.filter((r) => r.target.kind === target.kind && (r.target.sessionId ?? null) === (target.sessionId ?? null)).map(({ key }) => key)