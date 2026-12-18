/**
 * S03 world ops (child side of ../role-setup.test.mjs): role-separated session initialisation inside a
 * booted DSH with core (real Agents, presets, tool registries, session logs, the scripted model, the
 * real fishball-heartbeat member). Callers are real loader rows made by traced-receiver.mjs loadCaller,
 * so Cordis traces each call to that row's package name: `fishball-taskboard` is the board producer the
 * contract names, any other name is another plugin. Every fact is read from a public surface:
 * `fishballInstance` (manager.registerSetup / registerTaskSetup, taskSessions.create), the handles it
 * answers, DSH's agents registry, the model's request digests, session logs, DSH's logs and the wake
 * queue file core keeps under the profile home.
 *
 * S04 (2026-12-18): taskSessions.create takes {taskId, brief} (a cwd is ignored), binds the new Session through the
 * board's task port before it hands the brief over, and refuses with task-session-unavailable while no port is held.
 * So this world registers a stand-in board port (preset board state: it binds every task core asks it to, and answers
 * the lookups from those bindings) before its first create, gives every create a one-block harness brief unless the
 * case passes its own, and waits for that brief's first turn to end before answering, so a case's own turns and
 * counters start from an idle task Session.
 */
import fs from 'node:fs'
import path from 'node:path'
import { importRuntime } from 'fishball-test-helpers/runtime'
import { until } from 'fishball-test-helpers/wait'
import { CORE_WORLD } from '../support/core-world-names.mjs'
import { ops as coreOps } from '../support/core-world-ext.mjs'
import { loadCaller, rootContext } from './traced-receiver.mjs'
export { prepare, ready } from '../support/core-world-ext.mjs'

export const ROLE_WORLD = Object.freeze({
  board: 'fishball-taskboard',
  instance: CORE_WORLD.services.instance,
  heartbeatView: 'fishball/heartbeat-view',
  heartbeatRow: 'fishball-heartbeat',
  /** core's wake queue file under the profile home (as retire-reminders-world reads it). */
  wakeQueueGlob: '**/fishball_core_wake_queue.json',
  idle: 'idle', userKind: 'user', sessionEvent: 'session/event', turnEnd: 'turn/end',
  /** IPC stand-ins for values JSON cannot carry. */
  omit: Object.freeze({ request: 'request', taskId: 'taskId', brief: 'brief' }),
  /** S04: the harness brief of a create that names none (test data, one text block naming the task). */
  brief: (taskId) => [{ type: 'text', text: 'fbtest harness brief for task ' + JSON.stringify(taskId) }],
  fnKind: Object.freeze({ fixture: 'fixture', undefined: 'undefined', null: 'null', string: 'string', object: 'object' }),
  /** Receiver variants of a non-board call of taskSessions.create. */
  receiver: Object.freeze({ traced: 'traced', detached: 'detached', disposed: 'disposed', root: 'root' }),
  budget: Object.freeze({ turnMs: 60_000, settleMs: 15_000, pollMs: 25 }),
})
const W = ROLE_WORLD

const failureOf = (error) => ({ name: error?.name ?? null, code: error?.code ?? null, message: String(error?.message ?? error), isTypeError: error instanceof TypeError })

export function ops(input) {
  const { ctx, model, world } = input
  const base = coreOps(input)
  /** Fixture callbacks: calls (with the identity they saw), cleanups run, registration disposers. */
  const record = { calls: [], cleanups: [] }
  const disposers = new Map()
  const callers = new Map()
  const handles = new Map()
  const liveCount = () => ctx.agents.list().length
  const managerId = () => ctx.get(W.instance)?.manager?.sessionId() ?? null

  /** One live loader row per package name (kept, so its registrations stay). */
  async function caller(pluginId) {
    if (!callers.has(pluginId)) callers.set(pluginId, loadCaller(await rootContext(ctx), pluginId))
    return callers.get(pluginId)
  }

  /** The recording callback: one tool on the scope (optional), an effect, a returned cleanup. */
  async function fixtureFn({ label, tool, throws }) {
    const { defineTool } = await importRuntime(CORE_WORLD.tools)
    return function setup(scope, live, identity) {
      const liveId = live?.id ?? null
      record.calls.push({
        label, liveId, argCount: arguments.length, at: record.calls.length,
        identity: identity === undefined ? null : { ...identity }, frozen: Object.isFrozen(identity),
        liveRegistered: ctx.agents.get(liveId) === live,
      })
      if (tool) scope.tools.register(defineTool({
        name: tool, description: 'S03 fixture probe ' + label, parameters: {},
        output: { schema: { type: 'string' }, render: (_args, text) => [{ type: 'text', text }] },
        execute: () => label + ':' + liveId,
      }))
      scope.effect(() => () => { record.cleanups.push({ label, liveId, kind: 'effect' }) })
      if (throws) throw new Error(throws)
      return () => { record.cleanups.push({ label, liveId, kind: 'returned' }) }
    }
  }

  /**
   * S04: the stand-in board port, registered once before the first create (core binds every new task through it). It
   * keeps {taskId → sessionId} as bindTaskSession sets them and answers the lookups from that table.
   */
  const bindings = new Map()
  let portHeld = false
  function ensurePort() {
    if (portHeld) return
    ctx.get(W.instance).taskPort.register({
      async bindTaskSession({ taskId, taskSessionId }) { bindings.set(taskId, taskSessionId); return { ok: true, revision: bindings.size } },
      taskSessionIdFor: (taskId) => bindings.get(taskId) ?? null,
      taskIdForSession(sessionId) { for (const [taskId, owner] of bindings) if (owner === sessionId) return taskId; return null },
    })
    portHeld = true
  }
  /** S04: the brief starts the task's first turn; waits until that turn ended and the Agent is idle again. */
  async function briefTurnEnded(agent) {
    const ended = await until(async () => (await world.logEvents(agent.id)).some((e) => e.type === W.turnEnd), W.budget.turnMs, W.budget.pollMs)
    if (!ended) throw new Error('the brief turn of ' + agent.id + ' did not end')
    await whenIdle(agent)
  }

  /** The settled outcome of one taskSessions.create(request) call (after its brief turn): never throws. */
  async function settle(call) {
    let pending
    try { pending = call() } catch (error) { return { sync: true, status: 'rejected', ...failureOf(error) } }
    try {
      const out = await pending
      const agent = out?.handle?.agent
      if (typeof out?.sessionId === 'string' && agent) { handles.set(out.sessionId, out.handle); await briefTurnEnded(agent) }
      return {
        sync: false, status: 'fulfilled', sessionId: out?.sessionId ?? null, keys: Object.keys(out ?? {}).sort(),
        agentId: agent?.id ?? null, registered: agent !== undefined && ctx.agents.get(out.sessionId) === agent,
        disposable: typeof out?.handle?.dispose === 'function',
      }
    } catch (error) { return { sync: false, status: 'rejected', ...failureOf(error) } }
  }

  /** The request: {taskId, brief} (the harness brief unless `brief` is given), `omit` dropping it or one member; cwd only when given. */
  const requestOf = ({ omit, cwd, taskId, brief }) => {
    if (omit === W.omit.request) return undefined
    const request = {}
    if (omit !== W.omit.taskId) request.taskId = taskId
    if (omit !== W.omit.brief) request.brief = brief === undefined ? W.brief(taskId) : brief
    if (cwd !== undefined) request.cwd = cwd
    return request
  }

  /** The create function a receiver variant reaches (traced row, detached, an unloaded row, the root instance). */
  async function createFn(pluginId, receiver) {
    ensurePort()
    if (receiver === W.receiver.root) { const root = ctx.get(W.instance); return (request) => root.taskSessions.create(request) }
    if (receiver === W.receiver.disposed) {
      const row = await loadCaller(await rootContext(ctx), pluginId)
      const members = row.instance.taskSessions
      await row.unload()
      return (request) => members.create(request)
    }
    const { instance } = await caller(pluginId)
    if (receiver === W.receiver.detached) { const { create } = instance.taskSessions; return (request) => create(request) }
    return (request) => instance.taskSessions.create(request)
  }

  const agentOf = (sessionId) => {
    const agent = ctx.agents.get(sessionId ?? managerId())
    if (!agent) throw new Error('no live Agent for ' + (sessionId ?? 'main'))
    return agent
  }
  const whenIdle = (agent, ms = W.budget.turnMs) => until(() => agent.status === W.idle, ms, W.budget.pollMs)
  const view = (r) => ({ model: r.model, system: r.system, tools: r.tools.map((t) => t.name), last: r.last })

  /** One owner turn on a live Agent (main when sessionId is omitted); its model requests and turn ends. */
  async function turnOn({ sessionId, text, scripts = [] }) {
    const { createUserMessage } = await importRuntime(CORE_WORLD.llm)
    const agent = agentOf(sessionId)
    const id = agent.session.id
    await whenIdle(agent)
    if (scripts.length) model.queue(id, ...scripts)
    const from = model.requests.length
    const ends = []
    const stop = ctx.on(W.sessionEvent, (session, event) => { if (session.id === id && event.type === W.turnEnd) ends.push(event.data?.reason ?? null) })
    try {
      agent.steer(createUserMessage({ content: [{ type: 'text', text }], source: { kind: W.userKind } }))
      await until(() => ends.length > 0, W.budget.turnMs, W.budget.pollMs)
      const idle = Boolean(await whenIdle(agent))
      return { sessionId: id, idle, ends, requests: model.requests.slice(from).filter((r) => r.sessionId === id).map(view) }
    } finally { stop() }
  }

  async function wakeQueueText() {
    const home = ctx.profileContext.home
    const files = await Array.fromAsync(fs.promises.glob(W.wakeQueueGlob, { cwd: home }))
    return files.map((file) => { try { return fs.readFileSync(path.join(home, file), CORE_WORLD.encoding) } catch { return '' } }).join('\n')
  }

  return {
    ...base,
    liveCount,
    liveIds: () => ctx.agents.list().map((a) => a.id),
    /**
     * `caller` registers a recording callback through manager.registerSetup (role main) or
     * registerTaskSetup (role task) under the id `as` (default: its own name); `fnKind` swaps the
     * callback for a non-function. Answers {ok, disposer} or the thrown failure.
     */
    async register({ caller: pluginId, as = pluginId, role, label, tool, throws, fnKind = W.fnKind.fixture }) {
      const { instance } = await caller(pluginId)
      const fnOf = { [W.fnKind.fixture]: () => fixtureFn({ label, tool, throws }), [W.fnKind.undefined]: () => undefined, [W.fnKind.null]: () => null, [W.fnKind.string]: () => label, [W.fnKind.object]: () => ({}) }
      const fn = await fnOf[fnKind]()
      const method = role === 'task' ? 'registerTaskSetup' : 'registerSetup'
      try {
        const off = instance.manager[method](as, fn)
        if (typeof off === 'function') disposers.set(label, off)
        return { ok: true, disposer: typeof off }
      } catch (error) { return { ok: false, ...failureOf(error) } }
    },
    async withdraw({ label }) { const off = disposers.get(label); disposers.delete(label); await off?.(); return typeof off === 'function' },
    async unloadCaller({ caller: pluginId }) { const row = await callers.get(pluginId); callers.delete(pluginId); await row?.unload(); return Boolean(row) },
    calls: ({ label } = {}) => record.calls.filter((c) => label === undefined || c.label === label),
    cleanups: ({ label } = {}) => record.cleanups.filter((c) => label === undefined || c.label === label),
    /**
     * `count` concurrent taskSessions.create calls by `caller` (default the board) through `receiver`;
     * `taskIds[i]` (or `taskId`) is the i-th call's task id, `omit` drops the request or one field, `brief` replaces
     * the harness brief and `cwd` (ignored by S04's create) is sent only when given.
     */
    async createTasks({ caller: pluginId = W.board, receiver = W.receiver.traced, count = 1, cwd, taskId, taskIds, omit = null, brief }) {
      const create = await createFn(pluginId, receiver)
      const before = liveCount()
      const results = await Promise.all(Array.from({ length: count }, (_, i) => settle(() => create(requestOf({ omit, cwd, brief, taskId: taskIds ? taskIds[i] : taskId })))))
      return { before, after: liveCount(), results }
    },
    /** main's activation (ensureSession) and board creates started together, all awaited. */
    async initialiseTogether({ taskIds }) {
      const create = await createFn(W.board, W.receiver.traced)
      const mainBefore = managerId()
      const [mainId, ...results] = await Promise.all([base.ensure().then((r) => r.id), ...taskIds.map((taskId) => settle(() => create(requestOf({ taskId }))))])
      return { mainBefore, mainId, results }
    },
    /** handle.dispose() of a created task, `times` times; answers each call's failure (or null). */
    async releaseTask({ sessionId, times = 1 }) {
      const handle = handles.get(sessionId)
      const out = []
      for (let i = 0; i < times; i++) { try { await handle.dispose(); out.push(null) } catch (error) { out.push(failureOf(error)) } }
      return { results: out, live: ctx.agents.get(sessionId) !== undefined }
    },
    turnOn,
    async heartbeatView({ sessionId }) {
      const agent = agentOf(sessionId)
      const v = agent.ctx.bail(W.heartbeatView, agent)
      return { present: v !== undefined && v !== null, isCurrent: typeof v?.isCurrent }
    },
    /** The text of core's wake queue file(s), polled every pollMs for `ms`: which of the strings `ids` ever appeared. */
    async watchQueue({ ids, ms }) {
      const seen = new Set()
      const end = Date.now() + ms
      while (Date.now() < end) {
        const text = await wakeQueueText()
        for (const id of ids) if (text.includes(id)) seen.add(id)
        await new Promise((resolve) => setTimeout(resolve, W.budget.pollMs))
      }
      return { seen: [...seen], files: (await wakeQueueText()).length > 0 }
    },
    /** Rewrites the home patch's heartbeat row and lets DSH reconcile it (its config editor's path). */
    async setHeartbeat({ config }) {
      const file = path.join(fs.realpathSync(process.env.DSH_HOME), CORE_WORLD.patchFile)
      fs.writeFileSync(file, JSON.stringify([{ id: W.heartbeatRow, config }]))
      const { loadProfileDirectory, readProfilePatches, reconcileProfilePatches } = await importRuntime(CORE_WORLD.appBoot)
      const { Context } = await importRuntime('cordis')
      const context = ctx.profileContext
      await reconcileProfilePatches(ctx[Context.root], readProfilePatches(CORE_WORLD.dshName, context, loadProfileDirectory(CORE_WORLD.dshName, context.dir, context.installAnchor)), CORE_WORLD.dshName, [W.heartbeatRow])
      return Boolean(await until(() => ctx.settings.describe().find((r) => String(r.ns) === W.heartbeatRow)?.value?.intervalSeconds === config.intervalSeconds, W.budget.settleMs, W.budget.pollMs))
    },
  }
}
