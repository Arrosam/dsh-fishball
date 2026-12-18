/**
 * B05 "区分无人执行与等待" / avoid idle wake loops (split task B05), the board's half. Written from the lead's requirements
 * of 2026-12-19 (B1–B8 below) alone: index.js and src/ are black boxes; only the row's apply and core's published
 * members (contracts index.d.ts, restated here as a fake core) are used.
 *
 * Requirement facts restated:
 * - B1 A task with its own Session, in_progress and unattended (no work session, or only idle ones) gets exactly one
 *   follow-up board fact through boardQueue.enqueueForTask(A, …) when its OWN Session ends a turn 'completed' (never
 *   manager.enqueueWake, never task B). The same turn end observed again adds none; every later completed A turn end
 *   (new seq) while A is still unattended adds exactly one more.
 * - B2 No follow-up when any of the unit's work sessions is running, waiting or unknown (each beside an idle one); when
 *   A is blocked on a future time hook (also short of the release) or an unmet dependency; awaiting_review; done; dropped.
 * - B3 A procedure task with two parallel due steps, one staffed by a running session and one without a session: the
 *   follow-up names only the unstaffed step. A step whose session waits makes neither itself nor its task nudge.
 * - B4 Main's and B's completed turn ends do not nudge A again; a turn end naming A but another sessionId gives A
 *   nothing; 'interrupted' and 'teardown' give no follow-up and no stop; repeated error turns notify nobody.
 * - B5 A's own 'stopped' turn end latches a stop for A only: A's records are held (isCurrent false, not obsolete, also
 *   a nudge queued before it), no follow-up while stopped, nothing restarts A (clock, B's / main's turn ends, the same
 *   stop again, re-attach, restart over the same store); durable; main and B unaffected; fenced synchronously.
 * - B6 Only the owner's admitted message typed in A's own Session or an admitted card answer on A's lane lifts it; then
 *   the held records are current again and completed A turn ends nudge again. A message to main, main's Resume route,
 *   Fishball's own wake message in A's Session, an owner message in B's Session do not; an owner message in A's Session
 *   does not lift main's board-wide pause.
 * - B7 A's card reads wake state 'paused' while A is stopped (the board's view and taskboard_read_own).
 * - B8 The task Session itself never counts as A's work session, even when a binding of A names it as a worker.
 * - Unchanged: main's own follow-ups for main-addressed tasks; main's Stop pauses the board; a core without
 *   onTaskTurnEnd still binds.
 *
 * Techniques: EP (worker state running / waiting / unknown / idle; task status; outcome; message source), BVA (clock at
 * hook.at − 1; one, two, three consecutive completed turn ends), decision tables (sessionId matches × outcome; lifting
 * message × Session), state transitions (unattended → told → nudged per turn → stopped → held across clock, turn ends,
 * re-attach, restart → lifted → nudged again).
 *
 * Level: unit, the real row (index.js apply) over a fake Cordis context and a fake core, with Date and the row's timers
 * mocked. The fake core restates core's contracts only: main's queue (manager.enqueueWake, manager.onTurnEnd), the task
 * lanes (boardQueue.enqueueForTask, refusing an unbound task wake-invalid), boardQueue.onTaskTurnEnd (B05),
 * taskSessions.create (binds through the board's own port, then runs the task setups), the role setups, the targets
 * and the bridge's sessions_list. A lane record is handed to its task Session at the start of that Session's next turn
 * (settled 'admitted' through the board's view when current, 'discarded' when obsolete), as core's driver does.
 */
import assert from 'node:assert/strict'
import test from 'node:test'
import { setImmediate } from 'node:timers/promises'
import { FISHBALL_HOST } from 'fishball-shared/instance-follower'
import { WAKE_CLASS, WAKE_ORIGIN, decodeWakeSource, wakeClassOf, wakeSource } from 'fishball-shared/wake-source'
import { QUEUE_PORTS, row } from './row-host.mjs'
import { emptyDoc } from '../src/store.js'
import { WORK_BRIEF } from './work-brief.mjs'
import { BLOCK, PROCEDURE, REVIEW, START, STATUS, WITHDRAWING_CORE, json } from './v4-support.mjs'

/** The B05 oracle (the lead's requirements, 2026-12-19) and core's published names it relies on. */
const B05 = Object.freeze({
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
/** Test data and harness switches only. */
const DATA = Object.freeze({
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
  step: Object.freeze({ staffed: 'fbtest-b05-step-staffed', unstaffed: 'fbtest-b05-step-unstaffed', waiting: 'fbtest-b05-step-waiting', running: 'fbtest-b05-step-running' }),
  hookMs: 120_000, laterMs: 3_600_000, farMs: 30 * 24 * 3_600_000,
  repeats: 3,
  text: Object.freeze({ owner: 'fbtest b05 owner words', wake: 'fbtest b05 board wake', card: 'fbtest b05 card answer' }),
  key: Object.freeze({ wake: 'fbtest-b05-wake-key', card: 'fbtest-b05-card-key' }),
})

async function settle() { for (let i = 0; i < DATA.yields; i += 1) await setImmediate() }
const iso = (ms) => new Date(ms).toISOString()
const names = (value, id) => json(value).includes(id)

// ---------------------------------------------------------------------------------------------------- fake core

// Not awaitable and converting to '' (a member read as text), so the stand-in neither hangs nor throws.
const member = (key) => (typeof key === 'symbol' || key === 'then' ? undefined : key === 'toString' || key === 'valueOf' ? () => '' : inert)
/** A stand-in for any host member the fake does not model: every read, call or construction answers itself. */
const inert = new Proxy(function () {}, { get: (_, key) => member(key), apply: () => inert, construct: () => inert })
const withInert = (own) => new Proxy(own, { get: (target, key) => (key in target ? target[key] : member(key)) })

/** A session summary as the connector's sessions_list gives it, for an observed state. */
const summaryOf = (sessionId, state) => ({
  sessionId, title: 'fbtest b05 worker', workspaceId: null,
  running: state === DATA.state.running, runningSubagents: 0, pendingInteraction: state === DATA.state.waiting,
})
const message = (content, source) => ({ id: 'fbtest-b05-message-' + Math.random().toString(36).slice(2), role: 'user', content, source })
/** The owner typing in a Session (DSH's typed message: source kind user, no principal). */
const ownerMessage = () => message([{ type: 'text', text: DATA.text.owner }], { kind: B05.ownerKind })
/** Fishball's own board wake handed into a Session (core's composite wake source, a board item). */
const boardWakeMessage = () => message([{ type: 'text', text: DATA.text.wake }], wakeSource([{ seq: 1, origin: WAKE_ORIGIN.board, class: wakeClassOf(WAKE_ORIGIN.board, true), source: B05.producer, key: DATA.key.wake, blocks: [0, 1] }]))
/** An admitted card answer (core's composite wake source, a card-answer item covering its block). */
const cardAnswerMessage = () => message([{ type: 'text', text: DATA.text.card }], wakeSource([{ seq: 1, origin: WAKE_ORIGIN.cardAnswer, class: wakeClassOf(WAKE_ORIGIN.cardAnswer, false), source: B05.coreSource, key: DATA.key.card, blocks: [0, 1] }]))

/**
 * Core's side. `taskTurnEnds` false: a core that predates boardQueue.onTaskTurnEnd (the member is absent).
 * `createSessions` false: taskSessions.create refuses, so the next added card stays main's (no own Session).
 */
function fakeCore({ taskTurnEnds = true } = {}) {
  const core = {
    instance: undefined, view: undefined, port: undefined, createSessions: true, hostEmit: () => {},
    main: { calls: [], records: [] }, lanes: [], laneCalls: [],
    turnEnds: new Set(), taskTurnEnds: new Set(), setups: [], taskSetups: [], scopes: [], agents: new Map(),
    taskSessions: new Map(), sessionCount: 0, seq: 0, turns: new Map(),
    targets: new Map(Object.entries(DATA.targets).map(([key, t]) => [key, { ...t, state: DATA.connected }])),
    sessions: new Map(Object.keys(DATA.targets).map((key) => [key, new Map()])),
    targetListeners: new Set(), setupErrors: [],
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
  const runMain = (setup) => runSetup(setup, DATA.main, { role: B05.role.main, sessionId: DATA.main })
  const runTask = (setup, sessionId) => runSetup(setup, sessionId, { role: B05.role.task, sessionId, taskId: core.taskSessions.get(sessionId) })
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
    if (!sessionId) { call.receipt = B05.invalid; throw Object.assign(new Error(B05.invalid), { code: B05.invalid }) }
    const generation = core.port.taskStanding?.(taskId)?.generation ?? 1
    for (const event of events) {
      if (core.lanes.some((r) => r.delivery.taskId === taskId && r.key === event.key)) continue
      core.lanes.push(record(event, { target: { kind: B05.role.task, sessionId }, delivery: { taskId, generation } }))
    }
  }
  const view = () => ({
    version: 1,
    targets: [...core.targets.entries()].map(([key, t]) => ({
      targetId: t.targetId, endpointEpoch: t.endpointEpoch, serverName: t.name, name: t.name, kind: 'remote', state: t.state,
      runningSessions: t.state === DATA.connected ? [...core.sessions.get(key)].filter(([, s]) => s !== DATA.state.idle).map(([sessionId, state]) => ({ sessionId, title: 'fbtest b05 worker', state })) : null,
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
        if (t.state !== DATA.connected) return { ok: false, code: 'disconnected' }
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
      enqueueWake, onTurnEnd: subscribe(core.turnEnds), sessionId: () => DATA.main, ownerInputBlocks: async () => [],
      registerSetup: (pluginId, fn) => registerIn(core.setups, pluginId, fn, runMain),
      registerTaskSetup: (pluginId, fn) => registerIn(core.taskSetups, pluginId, fn, (setup) => { for (const sessionId of core.taskSessions.keys()) runTask(setup, sessionId) }),
    },
    events: { intercept: () => () => {}, observeTurnFinished: () => () => {}, isCurrentWorkTurn: async () => true },
    boardQueue,
    taskPort: { register(port) { core.port = port; return () => { if (core.port === port) core.port = undefined } } },
    taskTools: { register: (tools, definition) => tools.register(definition) },
    // C07: a whole task's close withdraws its cards through core first; this harness's core answers that it did.
    taskCards: WITHDRAWING_CORE.taskCards,
    /** CORE S04: creates the task's Session, binds it through the board's port, then runs the task setups on it. */
    taskSessions: {
      async create({ taskId }) {
        if (!core.createSessions) throw Object.assign(new Error('fbtest: no task Session'), { code: 'task-session-unavailable' })
        const sessionId = DATA.taskSession(++core.sessionCount)
        const bound = await core.port.bindTaskSession({ taskId, taskSessionId: sessionId })
        if (bound?.ok !== true) throw Object.assign(new Error('fbtest: bind'), { code: bound?.code })
        core.taskSessions.set(sessionId, taskId)
        for (const setup of core.taskSetups) runTask(setup, sessionId)
        return { sessionId }
      },
    },
    ui: { targets: { list: view, onChange: subscribe(core.targetListeners) } },
    bridge,
  }

  core.sessionOf = (taskId) => core.port?.taskSessionIdFor(taskId) ?? null
  core.live = (sessionId) => core.scopes.filter((entry) => entry.live && entry.agent.id === sessionId)
  core.toolOf = (sessionId, name) => core.live(sessionId).map((entry) => ({ entry, definition: entry.tools.get(name) })).findLast((x) => x.definition)
  core.targetsChanged = () => { for (const fn of [...core.targetListeners]) fn(view()) }
  /** Hands the pending records of `records` that the board's view judges: obsolete discarded, current admitted. */
  async function hand(records) {
    const admitted = []
    for (const item of records) {
      if (item.handed || !core.view) continue
      if (core.view.isObsolete(item)) { item.handed = B05.settled.discarded; await core.view.settle(item, B05.settled.discarded); continue }
      if (!core.view.isCurrent(item)) continue
      item.handed = B05.settled.admitted
      await core.view.settle(item, B05.settled.admitted)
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
  core.taskTurnFact = async (taskId, { outcome = B05.outcome.completed, sessionId = core.sessionOf(taskId), admit = outcome === B05.outcome.completed } = {}) => {
    const admitted = admit ? await hand(core.lanes.filter((r) => r.delivery.taskId === taskId)) : []
    return { taskId, ...fact(sessionId, outcome, admitted) }
  }
  core.mainTurnFact = async (outcome = B05.outcome.completed) => fact(DATA.main, outcome, outcome === B05.outcome.completed ? await hand(core.main.records) : [])
  /** A user/message admitted into Session `sessionId`, as DSH reports it to scopes on that Agent (and to the row). */
  core.message = (sessionId, data) => {
    const agent = agentOf(sessionId)
    const event = { type: B05.userMessage, seq: ++core.seq, time: Date.now(), data }
    for (const entry of core.live(sessionId)) for (const item of [...entry.listeners]) if (item.name === B05.sessionEvent) item.fn(agent.session, event)
    core.hostEmit(B05.sessionEvent, agent.session, event)
  }
  return core
}

// ------------------------------------------------------------------------------------------- the row over a host

/**
 * The board's storage domain, kept across mounts (a host restart keeps it), and one mount of the row over a fake
 * Cordis context bound to `core`. `provide(next)` is core publishing (undefined: core gone).
 */
function boardDomain() {
  const domain = { doc: { ...emptyDoc(), reset: DATA.stamp, migration: { from: null, ...DATA.stamp } } }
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
    await row.apply(m.ctx, {})
    await settle()
    return m
  }
  return { mount, stored: () => domain.doc }
}

/** One board world: the row mounted over a fake core on a mocked clock at START. */
async function b05World(t, { taskTurnEnds = true } = {}) {
  t.mock.timers.enable({ apis: DATA.mockApis, now: START })
  const core = fakeCore({ taskTurnEnds })
  const domain = boardDomain()
  const held = { mount: await domain.mount(core) }
  t.after(() => held.mount.dispose())
  let calls = 0
  const w = {
    core, domain,
    get mount() { return held.mount },
    async tool(name, args, sessionId = DATA.main) {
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
        const out = await w.ok(B05.tool.add, { tasks: [{ ...WORK_BRIEF, title: DATA.title(name), status: STATUS.inProgress, ...extra }] })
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
    async connect(target, connected) { core.targets.get(target).state = connected ? DATA.connected : DATA.disconnected; await w.observeTargets() },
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
    board: () => w.request('GET', B05.route.board),
    async card(id) { return (await w.board()).tasks.find((task) => task.id === id) },
    async readOwn(id) {
      const sessionId = core.sessionOf(id)
      const found = core.toolOf(sessionId, B05.tool.readOwn)
      assert.ok(found, 'harness: ' + B05.tool.readOwn + ' registered on ' + sessionId)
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
const show = (s) => json({ lanes: s.lanes.map((r) => ({ taskId: r.delivery.taskId, key: r.key, wake: r.wake, payloadRef: r.payloadRef })), main: s.mainEvents.map((e) => ({ key: e.key, wake: e.wake, payloadRef: e.payloadRef })) })

/** Exactly one new waking board record on the lane of id, to id's own Session; answers it. */
function oneFollowUp(w, s, id, label) {
  const list = s.waking(id)
  assert.equal(list.length, 1, label + ': exactly one follow-up on the lane of ' + id + ': ' + show(s))
  const [item] = list
  assert.equal(item.source, B05.producer, label + ': from the board: ' + json(item))
  assert.equal(item.target.sessionId, w.core.sessionOf(id), label + ': to its own Session: ' + json(item))
  assert.ok(names(item.payloadRef, id), label + ': it names the task: ' + json(item))
  return item
}
function noFollowUp(s, id, label) { assert.deepEqual(s.waking(id).map((r) => r.key), [], label + ': no follow-up for ' + id + ': ' + show(s)) }
function mainNothingAbout(s, id, label) { assert.deepEqual(s.mainAbout(id), [], label + ': main hears nothing of ' + id + ': ' + show(s)) }
/** No directed publication to a task outside allowed since the mark. */
function onlyLanes(s, allowed, label) { assert.deepEqual(s.lanes.filter((r) => !allowed.includes(r.delivery.taskId)).map((r) => r.delivery.taskId), [], label + ': no record on another lane: ' + show(s)) }

/** A bound, in_progress card with no worker that was already told once (B04) and whose first notice A's turn took. */
async function toldTask(w, name, extra) {
  const id = await w.add(name, extra)
  assert.ok(w.laneOf(id).some((r) => r.wake === true), 'precondition (B04): ' + name + ' was told once on its own lane: ' + json(w.core.lanes))
  return id
}
/** A quiet bound bystander: blocked on a far time hook, with its own Session. */
const bystander = (w, name = 'B bystander') => w.add(name, { status: STATUS.blocked, block: BLOCK.time(iso(START + DATA.farMs)) })

/** A's waking records are held by its stop: neither current nor obsolete (they wait, they are not dropped). */
function held(w, records, label) {
  assert.ok(records.length > 0, label + ': precondition: records to judge')
  for (const item of records) assert.deepEqual([w.core.view.isCurrent(item), w.core.view.isObsolete(item)], [false, false], label + ': held (not current, not obsolete): ' + json(item))
}
/** The non-waking board records on A's lane (the stop notice is one). */
const contextOf = (w, a) => w.laneOf(a).filter((r) => r.wake === false)
/**
 * A stopped: its waking records held, its one stop notice still current and still alone, its card paused, and a
 * completed turn end of its Session (one that took no board record: taking the notice would lift the stop) derives no
 * follow-up.
 */
async function stillStopped(w, a, records, notice, label) {
  held(w, records, label)
  assert.equal(w.core.view.isCurrent(notice), true, label + ': the stop notice stays current: ' + json(notice))
  assert.deepEqual(contextOf(w, a).filter((r) => !r.handed).map((r) => r.key), [notice.key], label + ': still exactly one stop notice on A\'s lane')
  assert.equal((await w.card(a)).wake?.state, B05.pausedState, label + ': A\'s card reads paused')
  const m = w.mark()
  await w.taskTurn(a, { admit: false })
  noFollowUp(w.since(m), a, label + ': A\'s completed turn end while stopped')
}
/**
 * A's own Session's turn ends stopped (the owner's Stop; the turn took no board record): answers the fact and the one
 * non-waking stop notice it queued on A's lane (B5a).
 */
async function stopA(w, a) {
  const m = w.mark()
  const fact = await w.taskTurn(a, { outcome: B05.outcome.stopped })
  const s = w.since(m)
  noFollowUp(s, a, 'the stop')
  const notices = s.lane(a).filter((r) => r.wake === false)
  assert.equal(notices.length, 1, 'the stop queues exactly one non-waking notice on A\'s lane: ' + show(s))
  return { fact, notice: notices[0] }
}

// --------------------------------------------------------------------------------------------- B1: the follow-up

test('B05-1 (ST, BVA 1/2/3 turn ends): unattended A with its own Session: each completed turn end of A\'s own Session gives exactly one follow-up on A\'s lane, to A\'s Session; the same turn end observed again gives none; main and the quiet bound B get nothing', async (t) => {
  const w = await b05World(t)
  const a = await toldTask(w, 'A unattended')
  const b = await bystander(w)
  const keys = []
  for (let i = 1; i <= DATA.repeats; i += 1) {
    const m = w.mark()
    const f = await w.taskTurn(a)
    assert.ok(f.admitted.length >= 1, 'precondition: A\'s turn took its pending notice: ' + json(f))
    let s = w.since(m)
    const item = oneFollowUp(w, s, a, 'completed turn end ' + i)
    assert.ok(!keys.includes(item.key), 'a new fact per turn end: ' + json(keys))
    keys.push(item.key)
    onlyLanes(s, [a], 'turn end ' + i)
    assert.deepEqual(s.lane(b), [], 'B gets nothing')
    assert.deepEqual(s.mainEvents, [], 'turn end ' + i + ': no manager.enqueueWake: ' + show(s))
    await w.replayTask(f)
    await w.replayTask(f)
    s = w.since(m)
    assert.deepEqual(s.waking(a).map((r) => r.key), [item.key], 'turn end ' + i + ' observed again: no second fact: ' + show(s))
  }
})

test('B05-1b (EP only idle workers): A with two idle work sessions is unattended: one follow-up per completed turn end of its own Session; never main', async (t) => {
  const w = await b05World(t)
  const a = await w.add('A idle workers')
  await w.attach(a, DATA.worker('a1'), DATA.state.idle)
  await w.attach(a, DATA.worker('a2'), DATA.state.idle, { target: 'y' })
  for (let i = 1; i <= 2; i += 1) {
    const m = w.mark()
    await w.taskTurn(a)
    const s = w.since(m)
    oneFollowUp(w, s, a, 'idle workers, turn end ' + i)
    mainNothingAbout(s, a, 'idle workers')
  }
})

test('B05-1c (presentation): A\'s follow-up is handed to A\'s own Session at its next turn and names A', async (t) => {
  const w = await b05World(t)
  const a = await toldTask(w, 'A presented')
  const m = w.mark()
  await w.taskTurn(a)
  const item = oneFollowUp(w, w.since(m), a, 'follow-up')
  assert.equal(w.core.view.isCurrent(item), true, 'the follow-up is current for A\'s lane')
  assert.ok(w.present(item).includes(a), 'its text names A: ' + w.present(item))
  const next = await w.taskTurn(a)
  assert.ok(next.admitted.some((x) => x.key === item.key), 'A\'s next turn takes it: ' + json(next))
})

// ------------------------------------------------------------------------------------- B2: attended or not due

for (const [label, state, setup] of [
  ['running', DATA.state.running, async (w, a, worker) => w.attach(a, worker, DATA.state.running, { target: 'y' })],
  ['waiting', DATA.state.waiting, async (w, a, worker) => w.attach(a, worker, DATA.state.waiting, { target: 'y' })],
  ['unknown', DATA.state.unknown, async (w, a, worker) => { await w.attach(a, worker, DATA.state.idle, { target: 'y' }); await w.connect('y', false) }],
]) {
  test('B05-2 (EP worker ' + label + ' beside an idle one; ST back to all idle): A\'s completed turn ends give no follow-up while one work session is ' + label + '; once every one is idle, a completed turn end gives one again', async (t) => {
    const w = await b05World(t)
    const a = await w.add('A ' + label)
    await w.attach(a, DATA.worker('idle'), DATA.state.idle)
    const worker = DATA.worker(label)
    await setup(w, a, worker)
    const m = w.mark()
    for (let i = 0; i < 2; i += 1) await w.taskTurn(a)
    let s = w.since(m)
    noFollowUp(s, a, 'a work session ' + label)
    mainNothingAbout(s, a, label)
    // Control: the same card with every work session idle again is nudged at its next completed turn end.
    if (state === DATA.state.unknown) await w.connect('y', true)
    await w.setState(worker, DATA.state.idle, 'y')
    await w.taskTurn(a)
    const m2 = w.mark()
    await w.taskTurn(a)
    s = w.since(m2)
    oneFollowUp(w, s, a, 'control: all idle again')
  })
}

test('B05-2 (BVA time hook): A blocked on a time hook: no follow-up at its completed turn ends now and at hook.at − 1 ms; control: at hook.at the block releases and the next completed turn end gives one', async (t) => {
  const w = await b05World(t)
  const hookAt = START + DATA.hookMs
  const a = await w.add('A time', { status: STATUS.blocked, block: BLOCK.time(iso(hookAt)) })
  const m = w.mark()
  await w.taskTurn(a)
  await w.advance(DATA.hookMs - 1)
  assert.equal(Date.now(), hookAt - 1, 'test data: 1 ms before the release')
  await w.taskTurn(a)
  await w.taskTurn(a)
  let s = w.since(m)
  noFollowUp(s, a, 'blocked on a pending time hook')
  assert.deepEqual(s.lane(a), [], 'nothing at all on A\'s lane before the release: ' + show(s))
  await w.advance(1)
  await w.taskTurn(a)
  const m2 = w.mark()
  await w.taskTurn(a)
  s = w.since(m2)
  oneFollowUp(w, s, a, 'control: released')
})

test('B05-2 (EP dependency): A blocked on unfinished D: no follow-up at A\'s completed turn ends (also later on the clock); control: once D is done, A\'s next completed turn end gives one', async (t) => {
  const w = await b05World(t)
  const d = await w.add('D')
  const a = await w.add('A after D', { status: STATUS.blocked, block: BLOCK.dependency(d) })
  const m = w.mark()
  await w.taskTurn(a)
  await w.advance(DATA.laterMs)
  await w.taskTurn(a)
  noFollowUp(w.since(m), a, 'blocked on unfinished D')
  await w.ok(B05.tool.update, { id: d, status: STATUS.done })
  await w.taskTurn(a)
  const m2 = w.mark()
  await w.taskTurn(a)
  oneFollowUp(w, w.since(m2), a, 'control: D done')
})

for (const [label, change] of [
  ['awaiting_review', { status: STATUS.awaitingReview, review: REVIEW }],
  ['done', { status: STATUS.done }],
  ['dropped', { status: STATUS.dropped }],
]) {
  test('B05-2 (EP status ' + label + '): A with its own Session, once ' + label + ', gets no follow-up at its completed turn ends', async (t) => {
    const w = await b05World(t)
    const a = await toldTask(w, 'A ' + label)
    await w.ok(B05.tool.update, { id: a, ...change })
    assert.equal((await w.card(a)).status, change.status, 'precondition: A is ' + label)
    const sessionId = DATA.taskSession(1)
    assert.equal(w.core.taskSessions.get(sessionId), a, 'harness: A\'s Session')
    const m = w.mark()
    for (let i = 0; i < 2; i += 1) await w.taskTurn(a, { sessionId })
    const s = w.since(m)
    noFollowUp(s, a, label)
    mainNothingAbout(s, a, label)
  })
}

// ---------------------------------------------------------------------------------------- B3: procedure steps

/** The id of the step named `name` anywhere in a card view. */
function stepIdOf(card, name) {
  const found = []
  const walk = (value) => {
    if (Array.isArray(value)) { for (const v of value) walk(v); return }
    if (value === null || typeof value !== 'object') return
    if (value.name === name && typeof value.id === 'string') found.push(value.id)
    for (const v of Object.values(value)) walk(v)
  }
  walk(card?.procedure)
  assert.equal(new Set(found).size, 1, 'harness: one step named ' + name + ': ' + json(card?.procedure))
  return found[0]
}

test('B05-3 (EP step units): A\'s procedure has two parallel due steps, one staffed by a running session and one with none: the follow-up at A\'s completed turn end names only the unstaffed step', async (t) => {
  const w = await b05World(t)
  const a = await w.add('A steps', { procedure: PROCEDURE([[DATA.step.staffed, DATA.step.unstaffed]]) })
  const staffed = stepIdOf(await w.card(a), DATA.step.staffed)
  await w.attach(a, DATA.worker('staffed'), DATA.state.running, { stepId: staffed })
  await w.taskTurn(a)
  const m = w.mark()
  await w.taskTurn(a)
  const s = w.since(m)
  const item = oneFollowUp(w, s, a, 'one staffed, one unstaffed step')
  const text = w.present(item)
  assert.ok(text.includes(DATA.step.unstaffed), 'it names the unstaffed step: ' + text)
  assert.ok(!text.includes(DATA.step.staffed), 'it does not name the staffed (running) step: ' + text)
  mainNothingAbout(s, a, 'steps')
})

test('B05-3b (EP waiting step): A\'s parallel steps: one whose session waits, one whose session runs: no follow-up for A or either step at A\'s completed turn ends', async (t) => {
  const w = await b05World(t)
  const a = await w.add('A waiting step', { procedure: PROCEDURE([[DATA.step.waiting, DATA.step.running]]) })
  const card = await w.card(a)
  await w.attach(a, DATA.worker('step-running'), DATA.state.running, { stepId: stepIdOf(card, DATA.step.running) })
  await w.attach(a, DATA.worker('step-waiting'), DATA.state.waiting, { stepId: stepIdOf(card, DATA.step.waiting), target: 'y' })
  const m = w.mark()
  for (let i = 0; i < 2; i += 1) await w.taskTurn(a)
  const s = w.since(m)
  noFollowUp(s, a, 'a waiting step beside a running one')
  mainNothingAbout(s, a, 'waiting step')
})

// --------------------------------------------------------------------------------- B4: turn ends not A's own

test('B05-4 (EP whose turn end): A already told: main\'s and B\'s completed turn ends give A no follow-up; B\'s own turn end nudges only B', async (t) => {
  const w = await b05World(t)
  const a = await toldTask(w, 'A told')
  const b = await toldTask(w, 'B told')
  const m = w.mark()
  for (let i = 0; i < 2; i += 1) await w.mainTurn()
  let s = w.since(m)
  noFollowUp(s, a, 'main\'s completed turn ends')
  mainNothingAbout(s, a, 'main\'s turn ends')
  await w.taskTurn(b)
  s = w.since(m)
  noFollowUp(s, a, 'B\'s completed turn end')
  oneFollowUp(w, s, b, 'B\'s own turn end')
  onlyLanes(s, [b], 'B\'s turn end')
})

test('B05-4 (DT sessionId × outcome): a turn end reported for A whose sessionId is not A\'s bound Session gives A nothing: completed → no follow-up, stopped → no stop', async (t) => {
  const w = await b05World(t)
  const a = await toldTask(w, 'A foreign')
  await w.taskTurn(a)
  const pending = w.laneOf(a).filter((r) => !r.handed && r.wake)
  assert.ok(pending.length && pending.every((r) => w.core.view.isCurrent(r)), 'precondition: A has a current pending follow-up: ' + json(w.laneOf(a)))
  const m = w.mark()
  await w.taskTurn(a, { sessionId: DATA.foreign, admit: false })
  noFollowUp(w.since(m), a, 'a completed turn end of another Session')
  await w.taskTurn(a, { sessionId: DATA.foreign, outcome: B05.outcome.stopped })
  for (const item of pending) assert.equal(w.core.view.isCurrent(item), true, 'a stopped turn end of another Session stops nothing: ' + json(item))
  assert.notEqual((await w.card(a)).wake?.state, B05.pausedState, 'A\'s card is not paused')
})

for (const outcome of [B05.outcome.interrupted, B05.outcome.teardown]) {
  test('B05-4 (EP outcome ' + outcome + ', repeated): A\'s own turn ends with outcome ' + outcome + ' give no follow-up, no notification anywhere and no stop; a later completed turn end still nudges', async (t) => {
    const w = await b05World(t)
    const a = await toldTask(w, 'A ' + outcome)
    await w.taskTurn(a)
    const pending = w.laneOf(a).filter((r) => !r.handed && r.wake)
    const m = w.mark()
    for (let i = 0; i < DATA.repeats; i += 1) await w.taskTurn(a, { outcome })
    const s = w.since(m)
    assert.deepEqual([s.lanes, s.mainEvents], [[], []], outcome + ' turn ends: no notification at all: ' + show(s))
    for (const item of pending) assert.equal(w.core.view.isCurrent(item), true, outcome + ' stops nothing: ' + json(item))
    assert.notEqual((await w.card(a)).wake?.state, B05.pausedState, 'A\'s card is not paused')
    const m2 = w.mark()
    await w.taskTurn(a)
    oneFollowUp(w, w.since(m2), a, 'control: a completed turn end after them')
  })
}

// ---------------------------------------------------------------------------------------- B5–B7: A's own stop

/**
 * A, B (each told, own Session) and C (main's, no own Session); A's first completed turn end queued its follow-up, left
 * pending (A's Session has not started another turn): the nudge queued before the stop.
 */
async function stopScene(w) {
  const a = await toldTask(w, 'A stops')
  const b = await toldTask(w, 'B keeps going')
  const c = await w.add('C main', {}, { ownSession: false })
  await w.taskTurn(a)
  const pending = w.laneOf(a).filter((r) => !r.handed && r.wake === true)
  assert.ok(pending.length > 0 && pending.every((r) => w.core.view.isCurrent(r)), 'precondition: A\'s queued nudge is current: ' + json(w.laneOf(a)))
  assert.ok(w.mainRecordOf(c) && w.core.view.isCurrent(w.mainRecordOf(c)), 'precondition: C\'s fact is on main and current: ' + json(w.core.main.records))
  return { a, b, c, pending }
}

test('B05-5 (ST stop fence): A\'s own stopped turn end holds A\'s queued nudge synchronously, before any write commits; B\'s and main\'s records stay current', async (t) => {
  const w = await b05World(t)
  const { a, b, c, pending } = await stopScene(w)
  const bPending = w.laneOf(b).filter((r) => !r.handed)
  const f = await w.core.taskTurnFact(a, { outcome: B05.outcome.stopped })
  w.core.emitTask(f)
  // No await between the report and this check: the fence must already stand.
  for (const item of pending) assert.equal(w.core.view.isCurrent(item), false, 'held at once: ' + json(item))
  await settle()
  held(w, pending, 'after the stop')
  for (const item of bPending) assert.equal(w.core.view.isCurrent(item), true, 'B\'s record stays current: ' + json(item))
  assert.equal(w.core.view.isCurrent(w.mainRecordOf(c)), true, 'main\'s record (C) stays current')
  const board = await w.board()
  assert.equal(board.paused ?? null, null, 'main\'s board is not paused by A\'s stop: ' + json(board.paused))
})

test('B05-5a (stop notice): A\'s stop queues exactly one non-waking board fact on A\'s own lane, to A\'s Session, current despite the stop, telling A its turn was stopped; replaying the stop queues no second one; main and B get nothing', async (t) => {
  const w = await b05World(t)
  const { a, b } = await stopScene(w)
  const m = w.mark()
  const { fact, notice } = await stopA(w, a)
  assert.equal(notice.source, B05.producer, 'from the board: ' + json(notice))
  assert.equal(notice.class, WAKE_CLASS.context, 'a context record (it does not wake A by itself): ' + json(notice))
  assert.equal(notice.target.sessionId, w.core.sessionOf(a), 'to A\'s own Session: ' + json(notice))
  assert.ok(names(notice.payloadRef, a), 'it concerns A: ' + json(notice))
  assert.equal(w.core.view.isCurrent(notice), true, 'current despite the stop')
  assert.match(w.present(notice), /stop/i, 'it tells A its turn was stopped: ' + w.present(notice))
  await w.replayTask(fact)
  await w.replayTask(fact)
  const s = w.since(m)
  assert.deepEqual(s.lane(a).map((r) => r.key), [notice.key], 'the same stop again: no second notice: ' + show(s))
  onlyLanes(s, [a], 'the stop')
  assert.deepEqual(s.lane(b), [], 'B gets nothing')
  assert.deepEqual(s.mainEvents, [], 'no manager.enqueueWake: ' + show(s))
})

test('B05-5 (ST stopped holds): after A\'s own stop nothing restarts A: its completed turn ends, the clock, B\'s and main\'s completed turn ends, the same stop again, a re-attach and a restart over the same store; B and main keep their nudges', async (t) => {
  const w = await b05World(t)
  const { a, b, c, pending } = await stopScene(w)
  const { fact: stop, notice } = await stopA(w, a)
  await stillStopped(w, a, pending, notice, 'stopped')
  await w.advance(DATA.laterMs)
  await stillStopped(w, a, pending, notice, 'an hour later')
  let m = w.mark()
  await w.taskTurn(b)
  let s = w.since(m)
  oneFollowUp(w, s, b, 'B still gets its nudge')
  noFollowUp(s, a, 'B\'s turn end')
  await stillStopped(w, a, pending, notice, 'after B\'s turn end')
  m = w.mark()
  await w.mainTurn()
  s = w.since(m)
  assert.ok(s.mainAbout(c).length >= 1, 'main still follows up on its own task C: ' + show(s))
  noFollowUp(s, a, 'main\'s turn end')
  mainNothingAbout(s, a, 'main\'s turn end')
  await stillStopped(w, a, pending, notice, 'after main\'s turn end')
  await w.replayTask(stop)
  await stillStopped(w, a, pending, notice, 'the same stop observed again')
  await w.reattach()
  await stillStopped(w, a, pending, notice, 'after a re-attach')
  await w.restart()
  await stillStopped(w, a, pending, notice, 'after a restart over the same store')
  assert.equal(w.core.taskTurnEnds.size, 1, 'harness: one subscription after the restart')
  m = w.mark()
  await w.taskTurn(b)
  oneFollowUp(w, w.since(m), b, 'B after the restart')
})

test('B05-5 (durable): A\'s stop is in the stored board document: the row restarted over the stored document still holds A', async (t) => {
  const w = await b05World(t)
  const { a, pending } = await stopScene(w)
  const before = json(w.domain.stored())
  const { notice } = await stopA(w, a)
  assert.notEqual(json(w.domain.stored()), before, 'the stop changed the stored document')
  await w.restart()
  await stillStopped(w, a, pending, notice, 'restarted')
})

test('B05-7 (view): while A is stopped its card reads wake state paused on the board, in taskboard_read and in taskboard_read_own; B\'s does not; after the lift A\'s does not', async (t) => {
  const w = await b05World(t)
  const { a, b } = await stopScene(w)
  assert.notEqual((await w.card(a)).wake?.state, B05.pausedState, 'control: not paused before')
  await stopA(w, a)
  assert.equal((await w.card(a)).wake?.state, B05.pausedState, 'board view')
  assert.equal((await w.readOwn(a)).wake?.state, B05.pausedState, 'taskboard_read_own')
  const read = await w.ok(B05.tool.read, { taskIds: [a, b] })
  assert.equal(read.tasks.find((x) => x.id === a).wake?.state, B05.pausedState, 'taskboard_read')
  assert.notEqual((await w.card(b)).wake?.state, B05.pausedState, 'B is not paused')
  await w.say(w.core.sessionOf(a), ownerMessage())
  assert.notEqual((await w.card(a)).wake?.state, B05.pausedState, 'lifted: not paused')
})

// --------------------------------------------------------------------------------------------- B6: the lift

/** After a lift: A's held records are current again and, from the next completed turn end on, A is nudged again. */
async function lifted(w, a, pending, label) {
  for (const item of pending) assert.equal(w.core.view.isCurrent(item), true, label + ': current again: ' + json(item))
  assert.notEqual((await w.card(a)).wake?.state, B05.pausedState, label + ': A\'s card is not paused')
  await w.taskTurn(a)
  const m = w.mark()
  await w.taskTurn(a)
  oneFollowUp(w, w.since(m), a, label + ': nudged again after the lift')
}

for (const [label, make] of [['the owner\'s message typed in A\'s Session', ownerMessage], ['an admitted card answer on A\'s lane', cardAnswerMessage]]) {
  test('B05-6 (DT lift: ' + label + '): it lifts A\'s stop: A\'s held records are current again and the next completed turn end nudges A again', async (t) => {
    const w = await b05World(t)
    const { a, pending } = await stopScene(w)
    await stopA(w, a)
    held(w, pending, 'stopped')
    await w.say(w.core.sessionOf(a), make())
    await lifted(w, a, pending, label)
  })
}

test('B05-6a (ST lift: the stop notice admitted): A\'s Session takes the stop notice (settled admitted on A\'s lane): the stop lifts; held records current again; later completed turn ends nudge A', async (t) => {
  const w = await b05World(t)
  const { a, pending } = await stopScene(w)
  const { notice } = await stopA(w, a)
  assert.equal(w.core.view.isCurrent(notice), true, 'precondition: the notice is current')
  notice.handed = B05.settled.admitted
  await w.core.view.settle(notice, B05.settled.admitted)
  await settle()
  await lifted(w, a, pending, 'the stop notice admitted')
})

test('B05-6b (ST no lift: the stop notice dismissed): a dismissed settlement of the stop notice leaves A stopped', async (t) => {
  const w = await b05World(t)
  const { a, pending } = await stopScene(w)
  const { notice } = await stopA(w, a)
  notice.handed = B05.settled.dismissed
  await w.core.view.settle(notice, B05.settled.dismissed)
  await settle()
  held(w, pending, 'the notice dismissed')
  assert.equal((await w.card(a)).wake?.state, B05.pausedState, 'A\'s card still reads paused')
  const m = w.mark()
  await w.taskTurn(a, { admit: false })
  noFollowUp(w.since(m), a, 'A\'s completed turn end after the dismissal')
})

test('B05-6 (DT no lift): a message to main, main\'s Resume route, Fishball\'s own wake in A\'s Session and the owner\'s message in B\'s Session leave A stopped', async (t) => {
  const w = await b05World(t)
  const { a, b, pending } = await stopScene(w)
  const { notice } = await stopA(w, a)
  await w.say(DATA.main, ownerMessage())
  await stillStopped(w, a, pending, notice, 'the owner\'s message to main')
  const resumed = await w.request('POST', B05.route.settings, { resume: true })
  assert.equal(resumed?.ok, true, 'precondition: the Resume route answers ok: ' + json(resumed))
  await stillStopped(w, a, pending, notice, 'main\'s Resume route')
  await w.say(w.core.sessionOf(a), boardWakeMessage())
  await stillStopped(w, a, pending, notice, 'Fishball\'s own wake message in A\'s Session')
  assert.equal(decodeWakeSource(ownerMessage())[0]?.origin, WAKE_ORIGIN.owner, 'test data: the owner message decodes as the owner\'s')
  await w.say(w.core.sessionOf(b), ownerMessage())
  await stillStopped(w, a, pending, notice, 'the owner\'s message in B\'s Session')
})

test('B05-6 (DT converse): main\'s Stop pauses the whole board; the owner\'s message in A\'s Session does not lift that pause; the owner\'s message to main does', async (t) => {
  const w = await b05World(t)
  const { a, c } = await stopScene(w)
  await w.mainTurn(B05.outcome.stopped)
  let board = await w.board()
  assert.ok(board.paused, 'main\'s Stop pauses the board: ' + json(board.paused))
  const mainItem = w.mainRecordOf(c)
  assert.equal(w.core.view.isCurrent(mainItem), false, 'main\'s record is held by the pause')
  await w.say(w.core.sessionOf(a), ownerMessage())
  board = await w.board()
  assert.ok(board.paused, 'still paused after the owner\'s message in A\'s Session: ' + json(board.paused))
  assert.equal(w.core.view.isCurrent(mainItem), false, 'main\'s record still held')
  await w.say(DATA.main, ownerMessage())
  board = await w.board()
  assert.equal(board.paused ?? null, null, 'control: the owner\'s message to main resumes the board')
  assert.equal(w.core.view.isCurrent(mainItem), true, 'control: main\'s record current again')
})

// --------------------------------------------------------------------------------- B8: the task Session itself

for (const [label, state, after] of [
  ['running', DATA.state.running, async () => {}],
  ['waiting', DATA.state.waiting, async () => {}],
  ['unknown', DATA.state.idle, async (w) => w.connect('x', false)],
]) {
  test('B05-8 (EP self-binding ' + label + '): a binding of A naming A\'s own task Session as a worker, observed ' + label + ', does not make A attended: each completed turn end still nudges A', async (t) => {
    const w = await b05World(t)
    const a = await toldTask(w, 'A self ' + label)
    const own = w.core.sessionOf(a)
    await w.attach(a, own, state)
    await after(w)
    for (let i = 1; i <= 2; i += 1) {
      const m = w.mark()
      await w.taskTurn(a)
      const s = w.since(m)
      const card = await w.card(a)
      oneFollowUp(w, s, a, 'self-binding ' + label + ', turn end ' + i + ' (A ' + card.status + ', wake ' + json(card.wake) + ')')
      mainNothingAbout(s, a, 'self-binding')
    }
  })
}

// ------------------------------------------------------------------------------------- unchanged, wiring, older core

test('B05-main (regression): a card without its own Session keeps main\'s follow-ups at main\'s completed turn ends (new keys each), never on a task lane', async (t) => {
  const w = await b05World(t)
  const c = await w.add('C main only', {}, { ownSession: false })
  const m = w.mark()
  const keys = new Set()
  for (let i = 0; i < 2; i += 1) {
    const before = w.mark()
    await w.mainTurn()
    const about = w.since(before).mainAbout(c)
    assert.ok(about.length >= 1 && about.every((e) => e.wake === true), 'main follows up on C: ' + show(w.since(before)))
    for (const e of about) keys.add(e.key)
  }
  assert.ok(keys.size >= 2, 'new keys per turn end: ' + json([...keys]))
  assert.deepEqual(w.since(m).lane(c), [], 'never on a task lane')
})

test('B05-wiring (C1 board side): with core\'s onTaskTurnEnd the row subscribes exactly once per binding; a re-attach replaces it; disposing the row withdraws it', async (t) => {
  const w = await b05World(t)
  assert.equal(w.core.taskTurnEnds.size, 1, 'subscribed once')
  await w.reattach()
  assert.equal(w.core.taskTurnEnds.size, 1, 'one subscription after a re-attach')
  w.mount.provide(undefined)
  await settle()
  assert.equal(w.core.taskTurnEnds.size, 0, 'core gone: withdrawn')
  w.mount.provide(w.core.instance)
  await settle()
  w.mount.dispose()
  await settle()
  assert.equal(w.core.taskTurnEnds.size, 0, 'row disposed: withdrawn')
})

test('B05-older-core (EP core without onTaskTurnEnd): the board still binds: main\'s tools work, a new bound card is told once on its own lane (B04) and nothing fails', async (t) => {
  const w = await b05World(t, { taskTurnEnds: false })
  assert.equal(w.core.instance.boardQueue.onTaskTurnEnd, undefined, 'harness: the member is absent')
  const a = await toldTask(w, 'A older core')
  const m = w.mark()
  await w.mainTurn()
  mainNothingAbout(w.since(m), a, 'main\'s turn end')
  assert.deepEqual(w.core.setupErrors.map((e) => e?.message ?? String(e)), [], 'no setup failed')
})
