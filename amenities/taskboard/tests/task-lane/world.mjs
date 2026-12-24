/**
 * The task-lane world: the board row (index.js apply) over a fake Cordis context and a fake core, with Date and the row's
 * timers mocked. Shared by b05-task-lane-nudges.test.mjs (where it was written; see its header for the requirements the
 * fake restates) and c04-own-question-block.test.mjs. The fake core restates core's contracts only: main's queue
 * (manager.enqueueWake, manager.onTurnEnd), the task lanes (boardQueue.enqueueForTask, refusing an unbound task
 * wake-invalid), boardQueue.onTaskTurnEnd (B05), taskSessions.create (binds through the board's own port, then runs the
 * task setups), the role setups, the targets and the bridge's sessions_list, and on request (C04) taskCards.isOpen over
 * a card table the case fills and the waiting registry. A lane record is handed to its task Session at the start of
 * that Session's next turn (settled 'admitted' through the board's view when current, 'discarded' when obsolete), as
 * core's driver does.
 */
import assert from 'node:assert/strict'
import { setImmediate } from 'node:timers/promises'
import { FISHBALL_HOST } from 'fishball-shared/instance-follower'
import { WAKE_ORIGIN, wakeClassOf } from 'fishball-shared/wake-source'
import { QUEUE_PORTS, row } from '../row-host.mjs'
import { emptyDoc } from '../../src/store.js'
import { WORK_BRIEF } from '../work-brief.mjs'
import { START, STATUS, json } from '../v4-support.mjs'
import { archiveStandIn } from '../l03/archive-standin.mjs'
import { seedLegacyWatching } from '../watch-seed.mjs'

/** The board's and core's published names the lane world relies on (restated from B05, 2026-12-19). */
export const LANE = Object.freeze({
  producer: 'fishball-taskboard',
  outcome: Object.freeze({ completed: 'completed', stopped: 'stopped', teardown: 'teardown', interrupted: 'interrupted' }),
  pausedState: 'paused',
  role: Object.freeze({ main: 'main', task: 'task' }),
  settled: Object.freeze({ admitted: 'admitted', discarded: 'discarded', dismissed: 'dismissed' }),
  invalid: 'wake-invalid',
  sessionEvent: 'session/event', userMessage: 'user/message', ownerKind: 'user',
  route: Object.freeze({ board: '/api/fishball-taskboard/board', settings: '/api/fishball-taskboard/settings' }),
  tool: Object.freeze({ add: 'taskboard_add', update: 'taskboard_update', read: 'taskboard_read', readOwn: 'taskboard_read_own' }),
  /** core's card-answer items name core as their source (any nonblank producer string decodes). */
  coreSource: 'fishball-core',
})
/** Test data and harness switches of the lane world only. */
export const LANE_DATA = Object.freeze({
  mockApis: Object.freeze(['Date', 'setTimeout', 'setInterval']),
  yields: 40,
  stamp: Object.freeze({ at: 1 }),
  main: 'session-fbtest-b05-main',
  foreign: 'session-fbtest-b05-foreign',
  taskSession: (n) => 'session-fbtest-b05-task-' + n,
  worker: (name) => 'session-fbtest-b05-worker-' + name,
  title: (name) => 'fbtest b05 ' + name,
  targets: Object.freeze({
    x: Object.freeze({ targetId: 't-fbtestb05xxxxxxxxxx', endpointEpoch: 'e-fbtestb05xxxxxxxxxx', name: 'fbtest-b05-x' }),
    y: Object.freeze({ targetId: 't-fbtestb05yyyyyyyyyy', endpointEpoch: 'e-fbtestb05yyyyyyyyyy', name: 'fbtest-b05-y' }),
  }),
  connected: 'connected', disconnected: 'failed',
  state: Object.freeze({ running: 'running', waiting: 'waiting', idle: 'idle', unknown: 'unknown' }),
})

export async function settle() { for (let i = 0; i < LANE_DATA.yields; i += 1) await setImmediate() }
export const iso = (ms) => new Date(ms).toISOString()
export const names = (value, id) => json(value).includes(id)
/** C04: the fake card table's key of one card question (any shape; a malformed one matches no filed question). */
const cardKey = (args) => json(args !== null && typeof args === 'object' ? [args.sessionId, args.taskId, args.cardId, args.questionId] : [args])

// ---------------------------------------------------------------------------------------------------- fake core

// Not awaitable and converting to '' (a member read as text), so the stand-in neither hangs nor throws.
const member = (key) => (typeof key === 'symbol' || key === 'then' ? undefined : key === 'toString' || key === 'valueOf' ? () => '' : inert)
/** A stand-in for any host member the fake does not model: every read, call or construction answers itself. */
const inert = new Proxy(function () {}, { get: (_, key) => member(key), apply: () => inert, construct: () => inert })
const withInert = (own) => new Proxy(own, { get: (target, key) => (key in target ? target[key] : member(key)) })

/** A session summary as the connector's sessions_list gives it, for an observed state. */
const summaryOf = (sessionId, state) => ({
  sessionId, title: 'fbtest b05 worker', workspaceId: null,
  running: state === LANE_DATA.state.running, runningSubagents: 0, pendingInteraction: state === LANE_DATA.state.waiting,
})

/**
 * Core's side. `taskTurnEnds` false: a core that predates boardQueue.onTaskTurnEnd (the member is absent).
 * `createSessions` false: taskSessions.create refuses, so the next added card stays main's (no own Session).
 */
function fakeCore({ taskTurnEnds = true, taskCards = true, waiting = false } = {}) {
  const archive = archiveStandIn()
  const core = {
    instance: undefined, view: undefined, port: undefined, createSessions: true, hostEmit: () => {}, archive,
    main: { calls: [], records: [] }, lanes: [], laneCalls: [],
    turnEnds: new Set(), taskTurnEnds: new Set(), setups: [], taskSetups: [], scopes: [], agents: new Map(),
    taskSessions: new Map(), sessionCount: 0, seq: 0, turns: new Map(),
    targets: new Map(Object.entries(LANE_DATA.targets).map(([key, t]) => [key, { ...t, state: LANE_DATA.connected }])),
    sessions: new Map(Object.keys(LANE_DATA.targets).map((key) => [key, new Map()])),
    targetListeners: new Set(), setupErrors: [],
    cards: new Map(), isOpenCalls: [], waitingProviders: new Map(),
  }
  const record = (event, extra) => ({ ...event, origin: WAKE_ORIGIN.board, seq: ++core.seq, class: wakeClassOf(WAKE_ORIGIN.board, event.wake), timeMs: Date.now(), handed: null, ...extra })
  function agentOf(sessionId) {
    if (!core.agents.has(sessionId)) {
      const session = withInert({ id: sessionId, inheritedEventCount: 0, readEvents: async () => [] })
      core.agents.set(sessionId, withInert({ id: sessionId, session }))
    }
    return core.agents.get(sessionId)
  }
  /** One setup run on one Session's Agent, in its own scope that records tools and listeners. */
  function runSetup(setup, sessionId, identity) {
    const entry = { agent: agentOf(sessionId), listeners: [], tools: new Map(), cleanups: [], live: true }
    entry.scope = withInert({
      tools: withInert({ register(definition) { entry.tools.set(definition.name, definition); return () => entry.tools.delete(definition.name) } }),
      on(name, fn) { const item = { name, fn }; entry.listeners.push(item); return () => { entry.listeners = entry.listeners.filter((x) => x !== item) } },
      effect(fn) { const cleanup = fn(); if (typeof cleanup === 'function') entry.cleanups.push(cleanup); return cleanup },
    })
    entry.dispose = () => {
      entry.live = false
      for (const cleanup of entry.cleanups.splice(0).reverse()) { try { cleanup() } catch { /* each cleanup runs */ } }
      entry.listeners = []
      entry.tools.clear()
    }
    setup.scopes.push(entry)
    core.scopes.push(entry)
    try {
      const out = setup.fn(entry.scope, entry.agent, Object.freeze(identity))
      if (typeof out?.then === 'function') out.then(undefined, (error) => core.setupErrors.push(error))
    } catch (error) { core.setupErrors.push(error) }
  }
  function registerIn(list, pluginId, fn, runOn) {
    const setup = { pluginId, fn, scopes: [] }
    list.push(setup)
    queueMicrotask(() => { if (list.includes(setup)) runOn(setup) })
    return () => {
      const at = list.indexOf(setup)
      if (at >= 0) list.splice(at, 1)
      for (const entry of setup.scopes.splice(0)) entry.dispose()
    }
  }
  const runMain = (setup) => runSetup(setup, LANE_DATA.main, { role: LANE.role.main, sessionId: LANE_DATA.main })
  const runTask = (setup, sessionId) => runSetup(setup, sessionId, { role: LANE.role.task, sessionId, taskId: core.taskSessions.get(sessionId) })
  const subscribe = (set) => (fn) => { set.add(fn); return () => set.delete(fn) }

  async function enqueueWake(input) {
    const events = structuredClone([input].flat())
    core.main.calls.push(events)
    for (const event of events) if (!core.main.records.some((r) => r.key === event.key)) core.main.records.push(record(event))
  }
  async function enqueueForTask(taskId, input) {
    const events = structuredClone([input].flat())
    const call = { taskId, events, receipt: 'queued' }
    core.laneCalls.push(call)
    const sessionId = core.port?.taskSessionIdFor(taskId) ?? null
    if (!sessionId) { call.receipt = LANE.invalid; throw Object.assign(new Error(LANE.invalid), { code: LANE.invalid }) }
    const generation = core.port.taskStanding?.(taskId)?.generation ?? 1
    for (const event of events) {
      if (core.lanes.some((r) => r.delivery.taskId === taskId && r.key === event.key)) continue
      core.lanes.push(record(event, { target: { kind: LANE.role.task, sessionId }, delivery: { taskId, generation } }))
    }
  }
  const view = () => ({
    version: 1,
    targets: [...core.targets.entries()].map(([key, t]) => ({
      targetId: t.targetId, endpointEpoch: t.endpointEpoch, serverName: t.name, name: t.name, kind: 'remote', state: t.state,
      runningSessions: t.state === LANE_DATA.connected ? [...core.sessions.get(key)].filter(([, s]) => s !== LANE_DATA.state.idle).map(([sessionId, state]) => ({ sessionId, title: 'fbtest b05 worker', state })) : null,
    })),
  })
  function bridge(_pluginId, operations, target) {
    const entry = () => [...core.targets.entries()].find(([, t]) => t.targetId === target?.targetId && t.endpointEpoch === target?.endpointEpoch)
    return Object.freeze({
      supports: (op) => operations.includes(op) && entry() !== undefined,
      async call(op) {
        const found = entry()
        if (!found) return { ok: false, code: 'unknown-target' }
        const [key, t] = found
        if (t.state !== LANE_DATA.connected) return { ok: false, code: 'disconnected' }
        if (op === 'sessions_list') return { ok: true, sessions: [...core.sessions.get(key)].map(([sessionId, state]) => summaryOf(sessionId, state)) }
        return { ok: true }
      },
    })
  }

  const boardQueue = {
    open: async () => QUEUE_PORTS,
    setSource(next) { core.view = next },
    enqueueForTask,
    ...(taskTurnEnds ? { onTaskTurnEnd(fn) { if (typeof fn !== 'function') throw new TypeError('fbtest: listener'); return subscribe(core.taskTurnEnds)(fn) } } : {}),
  }
  core.instance = {
    apiVersion: FISHBALL_HOST.apiVersion,
    manager: {
      enqueueWake, onTurnEnd: subscribe(core.turnEnds), sessionId: () => LANE_DATA.main, ownerInputBlocks: async () => [],
      registerSetup: (pluginId, fn) => registerIn(core.setups, pluginId, fn, runMain),
      registerTaskSetup: (pluginId, fn) => registerIn(core.taskSetups, pluginId, fn, (setup) => { for (const sessionId of core.taskSessions.keys()) runTask(setup, sessionId) }),
    },
    events: { intercept: () => () => {}, observeTurnFinished: () => () => {}, isCurrentWorkTurn: async () => true },
    boardQueue,
    taskPort: { register(port) { core.port = port; return () => { if (core.port === port) core.port = undefined } } },
    taskTools: { register: (tools, definition) => tools.register(definition) },
    /** CORE S04: creates the task's Session, binds it through the board's port, then runs the task setups on it. */
    taskSessions: {
      ...archive.taskSessions,
      create: async ({ taskId }) => ({ sessionId: await core.createTaskSessionFor(taskId) }),
    },
    ui: { targets: { list: view, onChange: subscribe(core.targetListeners) } },
    bridge,
    /**
     * Core's taskCards member (C04 isOpen and C07 withdrawTask): isOpen is restated from its requirement as a lookup in
     * the fake's card table (core.fileCard): true only for exactly the (sessionId, taskId, cardId, questionId) a case
     * filed open, and every call is recorded. withdrawTask answers `{ok: true}` as the other own-Session close fixtures
     * do (WITHDRAWING_CORE): the harness has no card table to withdraw from. A case without the member passes false.
     */
    ...(taskCards ? { taskCards: {
      isOpen(args) { core.isOpenCalls.push(structuredClone(args)); return core.cards.get(cardKey(args)) === true },
      withdrawTask: async (taskId) => ({ ok: true, taskId, cards: [] }),
    } } : {}),
    /** fishballInstance.waiting (contracts WaitingRowProvider): the providers the board registers, by source. */
    ...(waiting ? { waiting: { register(source, provider) { core.waitingProviders.set(source, provider); return () => { if (core.waitingProviders.get(source) === provider) core.waitingProviders.delete(source) } } } } : {}),
  }
  /** C04: files (open true) or closes (answered, queued, withdrawn or settled: false) one card question in the fake's table. */
  core.fileCard = (question, open = true) => { core.cards.set(cardKey(question), open) }
  /** Create and bind a task Session to an already stored card (the fake core's half of taskboard_add). */
  core.createTaskSessionFor = async (taskId) => {
    if (!core.createSessions) throw Object.assign(new Error('fbtest: no task Session'), { code: 'task-session-unavailable' })
    const sessionId = LANE_DATA.taskSession(++core.sessionCount)
    const bound = await core.port.bindTaskSession({ taskId, taskSessionId: sessionId })
    if (bound?.ok !== true) throw Object.assign(new Error('fbtest: bind'), { code: bound?.code })
    core.adoptTaskSession(taskId, sessionId)
    return sessionId
  }
  /** Register a pre-bound task Session for a stored fixture card and run the task setups, without a board write. */
  core.adoptTaskSession = (taskId, sessionId) => {
    core.taskSessions.set(sessionId, taskId)
    for (const setup of core.taskSetups) runTask(setup, sessionId)
  }
  /** C04: every question the board's waiting providers project into the owner's deck now. */
  core.projected = () => [...core.waitingProviders.values()].flatMap((provider) => provider.questions?.list?.() ?? [])

  core.sessionOf = (taskId) => core.port?.taskSessionIdFor(taskId) ?? null
  core.live = (sessionId) => core.scopes.filter((entry) => entry.live && entry.agent.id === sessionId)
  core.toolOf = (sessionId, name) => core.live(sessionId).map((entry) => ({ entry, definition: entry.tools.get(name) })).findLast((x) => x.definition)
  core.targetsChanged = () => { for (const fn of [...core.targetListeners]) fn(view()) }
  /** Hands the pending records of `records` that the board's view judges: obsolete discarded, current admitted. */
  async function hand(records) {
    const admitted = []
    for (const item of records) {
      if (item.handed || !core.view) continue
      if (core.view.isObsolete(item)) { item.handed = LANE.settled.discarded; await core.view.settle(item, LANE.settled.discarded); continue }
      if (!core.view.isCurrent(item)) continue
      item.handed = LANE.settled.admitted
      await core.view.settle(item, LANE.settled.admitted)
      admitted.push({ seq: item.seq, origin: item.origin, class: item.class, source: item.source, key: item.key })
    }
    return admitted
  }
  function fact(sessionId, outcome, admitted) {
    const turn = (core.turns.get(sessionId) ?? 0) + 1
    core.turns.set(sessionId, turn)
    const endedAtMs = Date.now()
    return { sessionId, turn, seq: ++core.seq, startedAtMs: endedAtMs, endedAtMs, outcome, admitted }
  }
  /** Core's report of one turn end of a task Session to every onTaskTurnEnd listener (synchronously, in order). */
  core.emitTask = (taskFact) => { for (const fn of [...core.taskTurnEnds]) fn(structuredClone(taskFact)) }
  core.emitMain = (mainFact) => { for (const fn of [...core.turnEnds]) fn(structuredClone(mainFact)) }
  /**
   * One turn of task `taskId`'s own Session ending with `outcome`: a completed turn first takes the lane's handable
   * records (admit); answers the fact as core reports it ({taskId, sessionId, turn, seq, startedAtMs, endedAtMs,
   * outcome, admitted}). `sessionId` overrides the Session the fact names (a turn end that is not A's own).
   */
  core.taskTurnFact = async (taskId, { outcome = LANE.outcome.completed, sessionId = core.sessionOf(taskId), admit = outcome === LANE.outcome.completed } = {}) => {
    const admitted = admit ? await hand(core.lanes.filter((r) => r.delivery.taskId === taskId)) : []
    return { taskId, ...fact(sessionId, outcome, admitted) }
  }
  core.mainTurnFact = async (outcome = LANE.outcome.completed) => fact(LANE_DATA.main, outcome, outcome === LANE.outcome.completed ? await hand(core.main.records) : [])
  /** A user/message admitted into Session `sessionId`, as DSH reports it to scopes on that Agent (and to the row). */
  core.message = (sessionId, data) => {
    const agent = agentOf(sessionId)
    const event = { type: LANE.userMessage, seq: ++core.seq, time: Date.now(), data }
    for (const entry of core.live(sessionId)) for (const item of [...entry.listeners]) if (item.name === LANE.sessionEvent) item.fn(agent.session, event)
    core.hostEmit(LANE.sessionEvent, agent.session, event)
  }
  return core
}

// ------------------------------------------------------------------------------------------- the row over a host

/**
 * The board's storage domain, kept across mounts (a host restart keeps it), and one mount of the row over a fake
 * Cordis context bound to `core`. `provide(next)` is core publishing (undefined: core gone).
 */
function boardDomain() {
  const domain = { doc: { ...emptyDoc(), reset: LANE_DATA.stamp, migration: { from: null, ...LANE_DATA.stamp } } }
  async function mount(core) {
    const m = { listeners: [], effects: [], routes: new Map(), warnings: [] }
    let instance = core.instance
    const storage = { global: { get: () => domain.doc, set: async (next) => { domain.doc = next } }, close: () => {} }
    m.ctx = {
      logger: () => ({ warn: (...line) => m.warnings.push(line), error: (...line) => m.warnings.push(line), info: () => {}, debug: () => {} }),
      storage: { domain: { open: async () => storage } },
      connection: { fetch: { register(entry) { const key = entry.methods[0] + ' ' + entry.path; m.routes.set(key, entry.fetch); return () => m.routes.delete(key) } } },
      get: (name) => (name === FISHBALL_HOST.service ? instance : undefined),
      on(name, fn) { const item = { name, fn }; m.listeners.push(item); return () => { m.listeners = m.listeners.filter((x) => x !== item) } },
      effect(fn) { const dispose = fn(); if (typeof dispose === 'function') m.effects.push(dispose); return dispose },
    }
    m.emit = (name, ...args) => { for (const item of [...m.listeners]) if (item.name === name) item.fn(...args) }
    m.provide = (next) => { instance = next; m.emit(FISHBALL_HOST.serviceEvent, FISHBALL_HOST.service) }
    m.dispose = () => { for (const dispose of m.effects.splice(0).reverse()) { try { dispose() } catch { /* each runs */ } } }
    core.hostEmit = m.emit
    await row.apply(m.ctx, { taskSessions: true })
    await settle()
    return m
  }
  return { mount, stored: () => domain.doc, set: (next) => { domain.doc = next } }
}

/**
 * One board world: the row mounted over a fake core on a mocked clock at START. `options` go to fakeCore: taskTurnEnds
 * and taskCards (default true), waiting (default false: the member is absent).
 */
export async function laneWorld(t, options = {}) {
  t.mock.timers.enable({ apis: LANE_DATA.mockApis, now: START })
  const core = fakeCore(options)
  const domain = boardDomain()
  const held = { mount: await domain.mount(core) }
  t.after(() => held.mount.dispose())
  let calls = 0
  const w = {
    core, domain,
    get mount() { return held.mount },
    async tool(name, args, sessionId = LANE_DATA.main) {
      const found = core.toolOf(sessionId, name)
      assert.ok(found, 'harness: ' + name + ' is registered on ' + sessionId + '; setup errors: ' + core.setupErrors.map((e) => e?.stack ?? e).join('\n'))
      const callId = 'fbtest-b05-call-' + ++calls
      const out = await found.definition.execute(args, { callId, rootCallId: callId, name, arguments: args, agent: found.entry.agent, signal: new AbortController().signal })
      await settle()
      return out
    },
    async ok(name, args) { const out = await w.tool(name, args); assert.equal(out?.ok, true, 'precondition: ' + name + ' ' + json(args) + ': ' + json(out)); return out },
    /** taskboard_add of one in_progress card (extra overrides); ownSession false: core cannot create its Session. */
    async add(name, extra = {}, { ownSession = true } = {}) {
      core.createSessions = ownSession
      try {
        // docs/design/simple-watch: legacy trigger cards are seeded as fixtures (taskboard_add takes only a watch with a prompt).
        if (extra.kind === 'watching' && extra.watch === undefined) {
          const seeded = seedLegacyWatching(w.domain.stored(), { ...WORK_BRIEF, title: LANE_DATA.title(name), ...extra }, { at: Date.now(), newId: (prefix) => prefix + 'laneseed-' + (++core.seq) })
          if (ownSession) {
            const sessionId = LANE_DATA.taskSession(++core.sessionCount)
            seeded.task.taskSessionId = sessionId
            core.adoptTaskSession(seeded.task.id, sessionId)
          }
          // Hold a quiet pre-arm edge so a scheduler pass between seeding and the test's own arm does not publish a
          // generic unarmed-watching wake; arming clears the edge before any fact is emitted.
          const hold = 'wake:seed-' + seeded.task.id
          seeded.doc = { ...seeded.doc, wakes: { ...seeded.doc.wakes, [seeded.task.id]: { edge: hold, recipient: 'task', pendingKey: hold, latest: hold } } }
          w.domain.set(seeded.doc)
          return seeded.task.id
        }
        const out = await w.ok(LANE.tool.add, { tasks: [{ ...WORK_BRIEF, title: LANE_DATA.title(name), status: STATUS.inProgress, ...extra }] })
        const id = out.created[0].id
        assert.equal(Boolean(core.sessionOf(id)), ownSession, 'precondition: ' + name + (ownSession ? ' has' : ' has no') + ' own Session: ' + json(out))
        return id
      } finally { core.createSessions = true }
    },
    /** A worker listed on target `target` in `state`, attached through the board's port (step `stepId`). */
    async attach(taskId, sessionId, state, { target = 'x', stepId } = {}) {
      core.sessions.get(target).set(sessionId, state)
      const t0 = core.targets.get(target)
      const out = await core.port.attach({ taskId, ...(stepId ? { stepId } : {}), targetId: t0.targetId, endpointEpoch: t0.endpointEpoch, sessionId })
      assert.equal(out?.ok, true, 'precondition: attach ' + sessionId + ' to ' + taskId + ': ' + json(out))
      await w.observeTargets()
    },
    async setState(sessionId, state, target = 'x') { core.sessions.get(target).set(sessionId, state); await w.observeTargets() },
    async connect(target, connected) { core.targets.get(target).state = connected ? LANE_DATA.connected : LANE_DATA.disconnected; await w.observeTargets() },
    async observeTargets() { core.targetsChanged(); await settle() },
    /** The clock and the row's timers move by ms. */
    async advance(ms) { t.mock.timers.tick(ms); await settle() },
    /** One turn end of task taskId's own Session (see fakeCore taskTurnFact); answers the fact as reported. */
    async taskTurn(taskId, options) { const f = await w.core.taskTurnFact(taskId, options); core.emitTask(f); await settle(); return f },
    async replayTask(f) { core.emitTask(f); await settle() },
    async mainTurn(outcome) { const f = await core.mainTurnFact(outcome); core.emitMain(f); await settle(); return f },
    async say(sessionId, data) { core.message(sessionId, data); await settle() },
    async request(method, route, body) {
      const fetch = held.mount.routes.get(method + ' ' + route)
      assert.ok(fetch, 'harness: route ' + method + ' ' + route)
      const response = await fetch(new Request('http://localhost' + route, body === undefined ? { method } : { method, body: JSON.stringify(body), headers: { 'content-type': 'application/json' } }))
      const value = await response.json()
      await settle()
      return value
    },
    board: () => w.request('GET', LANE.route.board),
    async card(id) { return (await w.board()).tasks.find((task) => task.id === id) },
    async readOwn(id) {
      const sessionId = core.sessionOf(id)
      const found = core.toolOf(sessionId, LANE.tool.readOwn)
      assert.ok(found, 'harness: ' + LANE.tool.readOwn + ' registered on ' + sessionId)
      const out = await found.definition.execute({ taskId: id }, { callId: 'fbtest-b05-own', agent: found.entry.agent, signal: new AbortController().signal })
      assert.equal(out?.ok, true, 'read_own: ' + json(out))
      return out.task
    },
    /** Core withdraws and republishes its instance (the row's binding is disposed and attached again). */
    async reattach() { held.mount.provide(undefined); await settle(); held.mount.provide(core.instance); await settle() },
    /** A host restart: the row is disposed and applied again over the same storage domain and core. */
    async restart() { held.mount.dispose(); await settle(); held.mount = await domain.mount(core) },
    mark: () => ({ lanes: core.lanes.length, main: core.main.calls.length, mainRecords: core.main.records.length }),
    since(m) {
      const lanes = core.lanes.slice(m.lanes)
      const mainEvents = core.main.calls.slice(m.main).flat()
      return {
        lanes, mainEvents,
        lane: (id) => lanes.filter((r) => r.delivery.taskId === id),
        waking: (id) => lanes.filter((r) => r.delivery.taskId === id && r.wake === true),
        mainAbout: (id) => mainEvents.filter((e) => names(e, id)),
      }
    },
    /** Every lane record of task id so far. */
    laneOf: (id) => core.lanes.filter((r) => r.delivery.taskId === id),
    /** The newest main record naming id. */
    mainRecordOf: (id) => core.main.records.findLast((r) => names(r.payloadRef, id)),
    present: (item) => core.view.present(item, [item]).map((part) => part.text).join('\n'),
  }
  return w
}

/** What the parties received, for messages. */
export const show = (s) => json({ lanes: s.lanes.map((r) => ({ taskId: r.delivery.taskId, key: r.key, wake: r.wake, payloadRef: r.payloadRef })), main: s.mainEvents.map((e) => ({ key: e.key, wake: e.wake, payloadRef: e.payloadRef })) })

/** Exactly one new waking board record on the lane of id, to id's own Session; answers it. */
export function oneFollowUp(w, s, id, label) {
  const list = s.waking(id)
  assert.equal(list.length, 1, label + ': exactly one follow-up on the lane of ' + id + ': ' + show(s))
  const [item] = list
  assert.equal(item.source, LANE.producer, label + ': from the board: ' + json(item))
  assert.equal(item.target.sessionId, w.core.sessionOf(id), label + ': to its own Session: ' + json(item))
  assert.ok(names(item.payloadRef, id), label + ': it names the task: ' + json(item))
  return item
}
export function noFollowUp(s, id, label) { assert.deepEqual(s.waking(id).map((r) => r.key), [], label + ': no follow-up for ' + id + ': ' + show(s)) }
export function mainNothingAbout(s, id, label) { assert.deepEqual(s.mainAbout(id), [], label + ': main hears nothing of ' + id + ': ' + show(s)) }
/** No directed publication to a task outside allowed since the mark. */
export function onlyLanes(s, allowed, label) { assert.deepEqual(s.lanes.filter((r) => !allowed.includes(r.delivery.taskId)).map((r) => r.delivery.taskId), [], label + ': no record on another lane: ' + show(s)) }

/** A bound, in_progress card with no worker that was already told once (B04) and whose first notice A's turn took. */
export async function toldTask(w, name, extra) {
  const id = await w.add(name, extra)
  assert.ok(w.laneOf(id).some((r) => r.wake === true), 'precondition (B04): ' + name + ' was told once on its own lane: ' + json(w.core.lanes))
  return id
}
