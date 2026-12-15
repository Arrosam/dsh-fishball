/**
 * In-process worlds for the fishball-heartbeat suites, built from the current DSH's real cordis,
 * cordis-plugin-loader, dsh-session and dsh-llm (read only, fishball-test-helpers/dsh importDsh): no
 * DSH process is launched.
 * - `SessionLog` writes host-shaped records into a real dsh-session Session as dsh-agent-loop and
 *   dsh-compaction-basic do: turns (turn/start, the step's claim of pending input, step/start,
 *   user/messages, step/end, turn/end), agent/inbox/spliced (inject next-step, followup next-turn),
 *   an idle or in-turn compaction (start, summary, checkpoint message, end) and plugin records.
 *   `openLog(t)` gives one over a bare SessionStore, for the pure fold (src/turns.js).
 * - `labFor(t)`: the fake clock (MockTimers on setTimeout and Date; real time passes only in `settle`
 *   and `until`, which spin on setImmediate) and one home (fishball-test-helpers/temp-dirs) shared
 *   by every world of the lab, so a restart keeps the saved focus.
 * - `lab.open(options)`: a world whose root context carries `tools` (a recording GLOBAL registry,
 *   which must stay empty), `profileContext`, DSH's real SessionStore, optionally `appReady`, and per
 *   case the compaction seam (`tokenMeter`, `agentPresets.serviceFor(agent, 'compaction')`, a
 *   host-plane `compaction`). The fake core (`fishballInstance`, apiVersion 2 unless the case says
 *   otherwise) is provided by its own fiber; its X2 `manager.registerSetup(pluginId, fn)` runs fn as a
 *   fiber of the manager agent's context with a fiber-owned `tools.register`, and `manager.notify`
 *   records each call and answers queued, rejects, or is held until `w.refuseHeld()`; with `autoTurn`
 *   it then runs the heartbeat turn real core starts. `w.load(config)` mounts index.js as one Loader
 *   row (fishball-test-helpers/bind rowModule), so a config change is a real Loader update.
 * Everything observed is public: notify calls (tagged with the fake core's generation), the manager
 * scope's tools, the global registry, log records, files under the home, compactNow calls.
 */
import assert from 'node:assert/strict'
import { randomUUID } from 'node:crypto'
import fs from 'node:fs'
import path from 'node:path'
import { performance } from 'node:perf_hooks'
import { rowModule } from 'fishball-test-helpers/bind'
import { importDsh } from 'fishball-test-helpers/dsh'
import { TempDirsHelper } from 'fishball-test-helpers/temp-dirs'
import { settleFor, spin } from 'fishball-test-helpers/wait'
import { COMPACT, DSH, FIXTURE, HEARTBEAT, SOURCE, TIME, WAIT } from './constants.mjs'

const SERVICE = DSH.services
const EVENT = DSH.event
const json = (value) => JSON.stringify(value)
const OWN_SERVICE_PREFIX = 'fishball'
/** How the fake core answers notify: queued at once, rejected at once, or held until the case refuses it. */
export const NOTIFY_MODE = Object.freeze({ queued: 'queued', reject: 'reject', held: 'held' })

/** Real-time pause that lets the row's async work run while mocked timers stand still. */
export const settle = (ms = WAIT.settleMs) => settleFor(ms)
/**
 * Spins (setImmediate, never mocked) until `predicate()` holds, in real time (performance.now: Date
 * is mocked). Not the helpers' `until`: that one sleeps on setTimeout, which MockTimers stop here.
 */
export async function until(predicate, ms = WAIT.untilMs) {
  const start = performance.now()
  while (!predicate()) {
    if (performance.now() - start > ms) return false
    await spin()
  }
  // A little more time, so a second (wrong) effect of the same cause is seen too.
  await settle()
  return true
}

/** The current DSH's modules every world needs, imported once. */
const host = () => Promise.all([importDsh(DSH.cordis), importDsh(DSH.loader), importDsh(DSH.store), importDsh(DSH.llm)])

// DSH 0.3 prepares a session over validated data before entering it in the live store.
async function sessionFactory(ctx, SessionStore) {
  const [{ checkSessionLog }, { ArraySessionData, SessionDataService }] = await Promise.all([
    importDsh(DSH.session), importDsh(DSH.data),
  ])
  await ctx.plugin(SessionDataService)
  await ctx.plugin(SessionStore)
  return (seed) => {
    const log = checkSessionLog(seed?.id ?? randomUUID(), undefined, seed?.events, undefined, 'snapshot')
    const data = new ArraySessionData(log, ctx.sessionData)
    const session = ctx.sessions.prepare(data, { mode: seed ? 'restore' : 'create' })
    ctx.sessions.enter(session)
    ctx.sessions.announce(session)
    return session
  }
}

/** dsh-agent-loop Inbox.claim: all of next-step, then one queued turn. */
const CLAIM = Object.freeze([[DSH.inbox.nextStep, Infinity], [DSH.inbox.nextTurn, 1]])
/** A fresh compaction identity (DSH uses a UUID: worlds resuming one log never repeat one). */
const newCompactionId = () => COMPACT.idPrefix + randomUUID()

/** Host-shaped records of one manager log (see the file comment). All writes are synchronous. */
export class SessionLog {
  /** `heartbeatText()` is the text a heartbeat-sourced message carries. */
  constructor(session, { createUserMessage, appendPluginRecord }, heartbeatText = () => HEARTBEAT.name) {
    Object.assign(this, { session, createUserMessage, appendPluginRecord, heartbeatText })
  }

  events() { return this.session.snapshotEvents() }
  append(type, data, surface) { return this.session.append(type, data, surface) }
  /** The highest turn number opened (0 for none): a resumed log continues it. */
  lastTurn() { return Math.max(0, ...this.events().filter((e) => e.type === EVENT.turnStart).map((e) => e.data.turn)) }

  /** The pending-input lists folded from the log's agent/inbox/spliced records (dsh-agent-loop's inbox fold). */
  pending() {
    const pending = { [DSH.inbox.nextStep]: [], [DSH.inbox.nextTurn]: [] }
    for (const e of this.events()) {
      if (e.type === EVENT.inboxSpliced) pending[e.data.target] = pending[e.data.target].toSpliced(e.data.start, e.data.removedCount ?? 0, ...e.data.inserted)
    }
    return pending
  }

  /** One user-role message from `source`. */
  message(source) {
    const text = source === SOURCE.heartbeat ? this.heartbeatText() : FIXTURE.ascii
    return this.createUserMessage({ content: [{ type: DSH.textBlock, text }], source: { ...source } })
  }

  /** One agent/inbox/spliced appending `inserted` (messages that may already exist) to `target`; returns them. */
  splice(inserted, target = DSH.inbox.nextStep) {
    this.append(EVENT.inboxSpliced, { target, start: this.pending()[target].length, inserted })
    return inserted
  }

  /** agent.inject (next-step) or followup (next-turn): one new message per source, in one splice. */
  inject(sources, target) { return this.splice(sources.map((s) => this.message(s)), target) }

  /** Logs one step's claim of the pending input (a removing splice per list); returns the claimed messages. */
  claim() {
    const pending = this.pending()
    const claimed = []
    for (const [target, most] of CLAIM) {
      const taken = pending[target].slice(0, most)
      if (taken.length === 0) continue
      this.append(EVENT.inboxSpliced, { target, start: 0, removedCount: taken.length, inserted: [] })
      claimed.push(...taken)
    }
    return claimed
  }

  /**
   * Opens a turn; unless `sources` is null (an empty turn) it claims, enters a step and admits; with `toolCall` (a tool
   * name) the step then makes that one tool call (dsh-session 'tool/call'). Returns its `end(reason)`.
   */
  begin(sources, { toolCall } = {}) {
    const turn = this.lastTurn() + 1
    this.append(EVENT.turnStart, { turn })
    if (sources !== null) {
      const claimed = this.claim()
      this.append(EVENT.stepStart, { turn, step: 1 })
      for (const message of [...claimed, ...sources.map((s) => this.message(s))]) this.append(EVENT.userMessage, message, DSH.surface)
      if (toolCall !== undefined) this.append(EVENT.toolCall, { turn, step: 1, callId: FIXTURE.callIdPrefix + turn, name: toolCall, arguments: FIXTURE.toolArguments })
    }
    return (reason = DSH.endReason.completed) => {
      if (sources !== null) this.append(EVENT.stepEnd, { turn, step: 1 })
      return this.append(EVENT.turnEnd, { turn, reason })
    }
  }

  turn(sources, reason, options) { return this.begin(sources, options)(reason) }

  /** Closes the turn a resumed log left open (step/end when it entered a step, then turn/end). */
  closeOpenTurn(reason = DSH.endReason.completed) {
    const events = this.events()
    const turn = this.lastTurn()
    if (events.slice(events.findLastIndex((e) => e.type === EVENT.turnStart)).some((e) => e.type === EVENT.stepStart)) this.append(EVENT.stepEnd, { turn, step: 1 })
    this.append(EVENT.turnEnd, { turn, reason })
  }

  /**
   * DSH's compaction records in dsh-compaction-basic's order: start, summary, the compact-checkpoint
   * user/message, end. `sourceCommandId` is /compact's; `inTurn` places it inside the open turn;
   * `endCompactionId` (a test value only) closes with another id, so the end matches no start.
   */
  compaction({ compactionId = newCompactionId(), sourceCommandId, inTurn = false, endCompactionId = compactionId } = {}) {
    const command = sourceCommandId === undefined ? {} : { sourceCommandId }
    const lifecycle = { compactionId, ...command, turn: inTurn ? this.lastTurn() : null }
    const start = this.append(COMPACT.event.start, lifecycle)
    const summary = this.append(COMPACT.event.summary, { compactionId, ...command, summary: [], shadowedRange: { start: 0, end: 0 }, shadowedSeqs: [], shadowedTokenCount: FIXTURE.shadowedTokens, provider: FIXTURE.compactionProvider, model: FIXTURE.compactionModel })
    const checkpoint = this.createUserMessage({ content: [{ type: DSH.textBlock, text: FIXTURE.checkpointText }], source: { kind: COMPACT.checkpointKind, compactionId, ...command } })
    this.append(EVENT.userMessage, checkpoint, DSH.surface)
    const end = this.append(COMPACT.event.end, { ...lifecycle, compactionId: endCompactionId })
    return { compactionId, start, summary, end }
  }

  /** A non-turn plugin record (an event core holds and has not delivered in a turn). */
  record(type = FIXTURE.pendingRecord) { this.appendPluginRecord(this.session, type, { fbtest: true }) }
}

/** A SessionLog over a fresh session of a bare SessionStore (no row, no clock), closed by `t`'s cleanup. */
export async function openLog(t) {
  const [{ Context }, , { SessionStore, appendPluginRecord }, { createUserMessage }] = await host()
  const ctx = new Context()
  const createSession = await sessionFactory(ctx, SessionStore)
  t.after(() => ctx.fiber.dispose())
  return new SessionLog(createSession(), { createUserMessage, appendPluginRecord })
}

/** A registry with DSH's `register(definition) → dispose` shape that keeps what is registered. */
function recordingRegistry() {
  const tools = new Map()
  const register = (definition) => {
    tools.set(definition.name, definition)
    return () => { if (tools.get(definition.name) === definition) tools.delete(definition.name) }
  }
  return { tools, register }
}

/** The service names a row's `inject` declares (a list, or cordis' object form). */
const injectNames = (inject) => (inject === undefined ? [] : Array.isArray(inject) ? inject : Object.keys(inject))
/** Services a case decides to provide or leave out: load() never stubs them. */
const CASE_SERVICES = new Set(Object.values(COMPACT.services))

/** A TokenMeasurement-shaped answer (dsh-token-meter types) whose totalTokens is the case's value. */
const measurement = (session, tokens) => ({ logRevision: session.snapshotEvents().length, baseline: { kind: COMPACT.baselineKind, tokens }, surfaceDeltaTokens: 0, totalTokens: tokens, surfaceTokens: tokens, nodes: [] })

/** The compaction failure a throwing engine raises (dsh-compaction ManualCompactionError's shape). */
const compactionError = () => Object.assign(new Error(FIXTURE.compactionMessage), { name: COMPACT.errorName, code: COMPACT.errorCode })

/**
 * The fake meter, preset registry and engines of one world. `meter` {mode, tokens}; `compaction`
 * {preset, host, registry, result}: an engine in the preset group (read through serviceFor), one
 * on the host plane, whether the preset registry exists at all, and what compactNow does.
 */
function compactionSeam(ctx, { meter = {}, compaction = {} }, logOf) {
  const { mode: meterMode = COMPACT.meter.present } = meter
  const { preset = true, host = false, registry = true } = compaction
  const seam = { tokens: meter.tokens ?? 0, result: compaction.result ?? COMPACT.result.compacted, measures: [], calls: [] }
  if (meterMode !== COMPACT.meter.absent) {
    ctx.provide(COMPACT.services.tokenMeter, {
      measure(session) {
        seam.measures.push({ session, at: Date.now() })
        if (meterMode === COMPACT.meter.throws) throw Object.assign(new Error(FIXTURE.meterMessage), { code: FIXTURE.meterCode })
        return measurement(session, seam.tokens)
      },
    })
  }
  /** One successful idle compaction: DSH's standalone records (turn null) in the agent's log, and its result. */
  function compacted(agent) {
    const { compactionId, start, summary, end } = logOf(agent.session).compaction()
    return { compactionId, startSeq: start.seq, summarySeq: summary.seq, endSeq: end.seq, summary: [], shadowedRange: { start: 0, end: 0 }, shadowedSeqs: [0], shadowedTokenCount: FIXTURE.shadowedTokens }
  }
  const engine = (provider) => ({
    // Not async: the `throws` result must throw synchronously, as a broken engine might.
    compactNow(agent, signal) {
      seam.calls.push({ provider, agent, signal, abortedAtCall: signal?.aborted, at: Date.now() })
      switch (seam.result) {
        case COMPACT.result.throws: throw compactionError()
        case COMPACT.result.reject: return Promise.reject(compactionError())
        case COMPACT.result.nothing: return Promise.resolve(null)
        // Pending until the caller aborts; then rejected with the abort reason, as DSH's engine does.
        case COMPACT.result.hang: return new Promise((resolve, reject) => signal.addEventListener('abort', () => reject(signal.reason), { once: true }))
        default: return Promise.resolve(compacted(agent))
      }
    },
  })
  const presetEngine = preset ? engine(COMPACT.provider.preset) : undefined
  if (registry) ctx.provide(COMPACT.services.agentPresets, { serviceFor: (agent, name) => (name === COMPACT.services.compaction ? presetEngine : undefined) })
  if (host) ctx.provide(COMPACT.services.compaction, engine(COMPACT.provider.host))
  return seam
}

/** One lab per test: the fake clock, one home and every world opened over it, closed by `t`'s cleanup (worlds first, then the home). */
export async function labFor(t, { now = TIME.epochMs } = {}) {
  t.mock.timers.enable({ apis: ['setTimeout', 'Date'], now })
  const dirs = new TempDirsHelper()
  const home = path.join(dirs.make(FIXTURE.tempPrefix), FIXTURE.homeDir)
  fs.mkdirSync(home)
  const worlds = []
  t.after(async () => {
    for (const w of worlds) await w.close()
    dirs.removeAll()
  })
  const modules = await host()
  return {
    home,
    /** Moves the fake clock forward (fires due timers), then lets the row's async work run. */
    async tick(ms) { t.mock.timers.tick(ms); await settle() },
    /** Puts the fake clock at an absolute time without firing timers (a process restarted then, or the clock set back). */
    setTime: (ms) => t.mock.timers.setTime(ms),
    /** A late timer: Date jumps `ms` ahead while no timer runs, then the due timers run at once, with Date already past their due time. */
    async jump(ms) { t.mock.timers.setTime(Date.now() + ms); t.mock.timers.tick(0); await settle() },
    now: () => Date.now(),
    settle, until,
    async open(options = {}) {
      const w = await openWorld(modules, home, options)
      worlds.push(w)
      return w
    },
  }
}

/**
 * Options: `core` (the fake instance's apiVersion, or null for none), `appReady` (provide DSH's
 * ready service, fired by `w.ready()`), `managerLive` (false: the manager is created later by
 * `w.startManager()`), `notify` (NOTIFY_MODE), `autoTurn` (run the heartbeat turn after a queued
 * notice), `seedFrom` (`w.snapshot()` of an earlier world: this manager resumes that session), and
 * the compaction seam's `meter` and `compaction`.
 */
async function openWorld(modules, home, options) {
  const [{ Context }, { Loader }, { SessionStore, appendPluginRecord }, { createUserMessage }] = modules
  const { core = HEARTBEAT.apiVersion, appReady = false, managerLive = true, notify = NOTIFY_MODE.queued, autoTurn = false, seedFrom } = options
  const ctx = new Context()
  const logs = []
  // An idle gate: while held, live.whenIdle() stays pending (the agent is not idle yet).
  let idleGate
  ctx.logger.exporter({ levels: { default: DSH.allLevels }, export: (m) => logs.push({ name: m.name, type: m.type, text: m.args.map((a) => (typeof a === 'string' ? a : json(a))).join(' ') }) })
  const createSession = await sessionFactory(ctx, SessionStore)
  await ctx.plugin(Loader)
  const loader = ctx.loader
  const global = recordingRegistry()
  ctx.provide(SERVICE.tools, global)
  ctx.provide(SERVICE.profileContext, { name: FIXTURE.profileName, dir: home, home, cwd: home })
  const notices = []
  /** The settle functions of notify calls left pending (NOTIFY_MODE.held), oldest first. */
  const heldSends = []
  const logOf = (session) => new SessionLog(session, { createUserMessage, appendPluginRecord }, () => notices.at(-1)?.text ?? HEARTBEAT.name)
  const seam = compactionSeam(ctx, options, logOf)

  const readyListeners = new Set()
  let isReady = false
  if (appReady) {
    ctx.provide(SERVICE.appReady, {
      onReady(listener) {
        if (isReady) { listener(); return () => {} }
        readyListeners.add(listener)
        return () => readyListeners.delete(listener)
      },
    })
  }

  // The manager agent's context: a child of the root, so the row's agent-scoped 'session/event'
  // listener hears the store's appends, as an agent scope in DSH does.
  let agentBase
  await ctx.plugin({ name: 'fbtest-manager-agent', apply: (c) => { agentBase = c } })
  const scopeTools = new Map()
  const manager = { live: undefined, log: undefined, registrations: new Set(), setups: [] }

  /** One X2 setup fiber: fn(scope, live) with tools owned by the fiber. */
  function runSetup(registration) {
    const fiber = agentBase.plugin({
      name: 'fbtest-x2-' + registration.pluginId,
      apply(scope) {
        const register = (definition) => scope.effect(() => {
          scopeTools.set(definition.name, definition)
          return () => { if (scopeTools.get(definition.name) === definition) scopeTools.delete(definition.name) }
        })
        return registration.fn(scope.extend({ tools: { register } }), manager.live)
      },
    })
    registration.fibers.add(fiber)
  }
  function createManager() {
    const session = createSession(seedFrom)
    manager.live = { id: session.id, session, ctx: agentBase, whenIdle: () => idleGate?.promise ?? Promise.resolve() }
    manager.log = logOf(session)
  }
  if (managerLive) createManager()

  // fishball-taskboard's reaction: on the microtask after a manager compaction/end, inject its reminder.
  let compactionReaction
  ctx.on('session/event', (session, event) => {
    if (compactionReaction === undefined || session !== manager.live?.session || event.type !== COMPACT.event.end) return
    const { sources, target } = compactionReaction
    Promise.resolve().then(() => manager.log.inject(sources, target))
  })

  let generation = 0
  const makeInstance = (apiVersion, gen) => ({
    apiVersion,
    manager: {
      sessionId: () => manager.live?.id,
      registerSetup(pluginId, fn) {
        const registration = { pluginId, fn, fibers: new Set() }
        manager.registrations.add(registration)
        manager.setups.push(pluginId)
        if (manager.live) runSetup(registration)
        return () => {
          manager.registrations.delete(registration)
          for (const fiber of registration.fibers) fiber.dispose()
          registration.fibers.clear()
        }
      },
      async notify(input) {
        notices.push({ ...structuredClone(input), at: Date.now(), generation: gen })
        if (notify === NOTIFY_MODE.reject) throw new Error(FIXTURE.rejectMessage)
        if (notify === NOTIFY_MODE.held) return new Promise((resolve, reject) => heldSends.push({ resolve, reject }))
        // Real core appends the notice as a user/message and starts a turn; here, after the answer.
        if (autoTurn) Promise.resolve().then(() => manager.log.turn([SOURCE.heartbeat]))
        return { status: NOTIFY_MODE.queued }
      },
    },
  })
  let coreFiber
  async function provideCore(apiVersion) {
    const instance = makeInstance(apiVersion, ++generation)
    coreFiber = ctx.plugin({ name: 'fbtest-core', apply: (c) => c.provide(SERVICE.instance, instance) })
    await coreFiber
    await settle()
  }
  async function removeCore() {
    await coreFiber?.dispose()
    coreFiber = undefined
    await settle()
  }
  if (core !== null) await provideCore(core)

  /** Runs `then` through the Loader and lets the row settle. */
  const loaderStep = async (then) => { await then.catch(() => {}); await loader.await().catch(() => {}); await settle() }
  /** A log write followed by a settle, as a live loop would pause. */
  const written = async (write) => { const result = write(); await settle(); return result }
  let rowId
  let callSeq = 0
  // Every fiber state change (cordis 'internal/status'): a remount shows as states of the row's fiber, a live re-apply shows none.
  const statuses = []
  ctx.on('internal/status', (fiber) => { statuses.push({ fiber, state: fiber.state }) })
  const w = {
    ctx, logs, global, notices, scopeTools, manager, seam,
    /** compactNow calls, in order: {provider, agent, signal, abortedAtCall, at}; and token measurements. */
    get compactions() { return seam.calls },
    get measures() { return seam.measures },
    setCompactionResult(result) { seam.result = result },
    /** Rejects the oldest notify still held (NOTIFY_MODE.held), as core refusing a send it had not answered yet. */
    async refuseHeld() {
      const send = heldSends.shift()
      assert.ok(send, 'no notify is held')
      send.reject(new Error(FIXTURE.rejectMessage))
      await settle()
    },
    holdIdle() { let resolve; idleGate = { promise: new Promise((r) => { resolve = r }), resolve: () => resolve() } },
    async releaseIdle() { const gate = idleGate; idleGate = undefined; gate?.resolve(); await settle() },
    get session() { return manager.live?.session },
    get generation() { return generation },
    get live() { return manager.live },
    /** Mounts the row with `config`; the row's own errors stay in its fiber. */
    async load(config = {}) {
      const mod = await rowModule(HEARTBEAT.entry)
      for (const name of injectNames(mod.inject)) {
        if (!name.startsWith(OWN_SERVICE_PREFIX) && !CASE_SERVICES.has(name) && ctx.get(name) === undefined) ctx.provide(name, {})
      }
      loader.builtins[HEARTBEAT.name] = mod
      const created = loader.create({ name: DSH.builtinPrefix + HEARTBEAT.name, config })
      created.then((id) => { rowId = id }, () => {})
      await loaderStep(created)
    },
    /** A config change: the Loader reloads the row (invalid config may be refused by cordis). */
    configure: (config) => loaderStep(loader.update(rowId, { config })),
    disable: () => loaderStep(loader.update(rowId, { disabled: true })),
    active: () => loader.resolve(rowId)?.fiber?.state === DSH.fiberActive,
    /** The row's fiber, and the states it passed through since `from` (an index into the log). */
    fiber: () => loader.resolve(rowId)?.fiber,
    statusMark: () => statuses.length,
    rowStatuses: (from = 0) => statuses.slice(from).filter((s) => s.fiber === loader.resolve(rowId)?.fiber).map((s) => s.state),
    /** One whole turn on the manager (or another `log`); `sources` from TURN (null = no step). */
    turn: (sources, { reason, log = manager.log, toolCall } = {}) => written(() => log.turn(sources, reason, { toolCall })),
    /** Opens a turn left open; `await .end(reason)` closes it. */
    async beginTurn(sources, log = manager.log) {
      const end = await written(() => log.begin(sources))
      return { end: (reason) => written(() => end(reason)) }
    },
    /** A SessionLog over another session of the store (a managed worker, say). */
    otherLog: () => logOf(createSession()),
    inject: (sources, target) => written(() => manager.log.inject(sources, target)),
    /** One splice of messages that already exist (the same ids again). */
    reinject: (messages, target) => written(() => manager.log.splice(messages, target)),
    /** From now on, inject one message per source into `target` on the microtask after each manager compaction/end (fishball-taskboard). */
    afterCompaction(sources, target = DSH.inbox.nextStep) { compactionReaction = { sources, target } },
    pending: () => manager.log.pending(),
    /** DSH's compaction records written by someone other than the heartbeat (see SessionLog.compaction). */
    compactionRecord: (options) => written(() => manager.log.compaction(options)),
    pendingRecord: () => written(() => manager.log.record()),
    closeOpenTurn: (reason) => written(() => manager.log.closeOpenTurn(reason)),
    /** X2 create: the manager comes up after the row registered its setup. */
    async startManager() {
      createManager()
      for (const registration of manager.registrations) runSetup(registration)
      await settle()
    },
    provideCore, removeCore,
    /** Core disposes every X2 registration's fiber (its manager going away), the row's registration staying. */
    async disposeSetups() {
      for (const registration of manager.registrations) {
        for (const fiber of registration.fibers) fiber.dispose()
        registration.fibers.clear()
      }
      await settle()
    },
    /** Fires DSH's app ready (appReady option). */
    async ready() {
      isReady = true
      for (const listener of [...readyListeners]) listener()
      readyListeners.clear()
      await settle()
    },
    tool: () => scopeTools.get(HEARTBEAT.tool),
    /** One heartbeat_focus call as DSH runs it; `agent` defaults to the manager's live agent. A throw fails the case. */
    async call(args, agent = manager.live) {
      const definition = scopeTools.get(HEARTBEAT.tool)
      assert.ok(definition, `the manager scope has no ${HEARTBEAT.tool}`)
      const exec = { callId: FIXTURE.callIdPrefix + ++callSeq, name: HEARTBEAT.tool, arguments: args, agent, signal: new AbortController().signal, deferContext() {}, concludeTurn() {} }
      const result = await definition.execute(args, exec)
      await settle()
      return result
    },
    /** The manager session's id and log, for a later world to resume (`seedFrom`). */
    snapshot: () => ({ id: manager.live.id, events: manager.live.session.snapshotEvents() }),
    /** An agent of another session (a managed worker, say). */
    foreignAgent() { const session = createSession(); return { id: session.id, session } },
    linesWith: (needle) => logs.filter((l) => l.text.includes(needle)),
    warnings: () => logs.filter((l) => l.type === DSH.warn),
    /** Warning and error lines: what "logged as a failure" may be. */
    problems: () => logs.filter((l) => DSH.problemLevels.includes(l.type)),
    files: () => fs.readdirSync(home, { recursive: true }).sort(),
    async close() {
      if (w.closed) return
      w.closed = true
      await ctx.fiber.dispose()
    },
  }
  return w
}
