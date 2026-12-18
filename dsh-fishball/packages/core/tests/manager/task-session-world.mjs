/**
 * S01 world ops (child side of ../task-session.test.mjs): blank ordinary task sessions made by core's
 * createTaskSessions (src/manager/task-session.js, imported bound to this DSH, black box) inside the booted
 * DSH with core. The task factory gets the context of core's main row (`fishball-core/main`), the kind of
 * context the contract names; DSH's agents, agentPresets, compaction, session persistence and the
 * scripted model are the real ones. A service is made absent only by Cordis's own `isolate()` scope on
 * that row context (and supplied again with `provide()`), never by a fake.
 * Every fact is read from a public surface: the handle the factory returns, DSH's session headers and
 * logs, the preset registry, the scripted model's request digests and auxiliary calls, the profile home.
 */
import fs from 'node:fs'
import path from 'node:path'
import { importBound } from 'fishball-test-helpers/bind'
import { importRuntime } from 'fishball-test-helpers/runtime'
import { until } from 'fishball-test-helpers/wait'
import { CORE_WORLD } from '../support/core-world-names.mjs'
import { ops as coreOps } from '../support/core-world-ext.mjs'
export { prepare, ready } from '../support/core-world-ext.mjs'

export const TASK_WORLD = Object.freeze({
  module: path.join(import.meta.dirname, '..', '..', 'src', 'manager', 'task-session.js'),
  mainRow: CORE_WORLD.main,
  services: Object.freeze({ agents: 'agents', agentPresets: 'agentPresets', profileContext: 'profileContext' }),
  compaction: 'compaction', compactionModule: 'dsh-compaction-basic',
  /** The manager's durable record, under the profile home (requirement: <home>/fishball/chat.json). */
  record: Object.freeze(['fishball', 'chat.json']),
  nativeQuestion: 'user-questions/request', callType: 'tool-call', idle: 'idle', userKind: 'user',
  sessionEvent: 'session/event', turnEnd: 'turn/end',
  /** core main's heartbeat bail (src/main/index.js WAKE.heartbeatView), answered by fishball-heartbeat's attached view. */
  heartbeatView: 'fishball/heartbeat-view',
  /** The world's launch overlay (fishball-test-helpers dsh-world WORLD.overlay) and DSH's default-model row in it. */
  overlayFile: 'fbtest-world.overlay.yml', defaultModelRow: 'agent-default-model',
  /** IPC stand-ins for what model() answers when it answers no selection. */
  modelValue: Object.freeze({ undefined: '$undefined', null: '$null' }),
  /** IPC stand-ins for values JSON cannot carry. */
  omit: Object.freeze({ request: 'request', cwd: 'cwd', taskId: 'taskId' }),
  ctxKind: Object.freeze({ row: 'row', undefined: 'undefined', null: 'null', empty: 'empty', getNotFunction: 'get-not-function' }),
  optionsKind: Object.freeze({
    valid: 'valid', undefined: 'undefined', empty: 'empty', modelObject: 'model-object', modelString: 'model-string',
    noSetup: 'no-setup', setupObject: 'setup-object', setupString: 'setup-string',
  }),
  /** Q03: kinds of the `published` option (IPC stand-ins) and the value each passes. */
  publishedKind: Object.freeze({ omitted: 'omitted', undefined: 'undefined', function: 'function', null: 'null', string: 'string', object: 'object', number: 'number', boolean: 'boolean' }),
  publishedValue: Object.freeze({ undefined: () => undefined, function: () => () => {}, null: () => null, string: () => 'published', object: () => ({}), number: () => 1, boolean: () => true }),
  /** The task id a create sends when a case names none (S03: create requires one). */
  taskId: 'task-s01',
  budget: Object.freeze({ turnMs: 60_000, settleMs: 15_000, pollMs: 50 }),
})
const W = TASK_WORLD

/** What a case reads of one thrown or rejected value. */
const failureOf = (error, TaskSessionError) => ({
  name: error?.name ?? null, code: error?.code ?? null, message: String(error?.message ?? error),
  isTypeError: error instanceof TypeError, isError: error instanceof Error,
  isTaskSessionError: typeof TaskSessionError === 'function' && error instanceof TaskSessionError,
})

export function ops(input) {
  const { ctx, model, world } = input
  const base = coreOps(input)
  /** Every handle a factory answered, by session id (kept so a case can drive the session later). */
  const handles = new Map()
  let mod
  const load = async () => (mod ??= await importBound(W.module))
  const row = () => [...ctx.loader.entries()].find((e) => e.options?.name === W.mainRow && !e.disabled).fiber.ctx
  const liveCount = () => ctx.agents.list().length
  /** What model() answers for one IPC selection (a stand-in, or a {provider, model} object). */
  const selectionOf = (selection) => selection === W.modelValue.null ? null : selection === W.modelValue.undefined || selection === undefined ? undefined : selection
  const modelFn = (selection) => () => selectionOf(selection)
  /**
   * The S03 setup the factory requires: records each call (the agent, the task id, the arguments, the
   * preset composed on its scope, and whether create had already answered) and resolves.
   */
  const setups = []
  const answered = new Set()
  const setupFn = async function (agentCtx, agent, request) {
    setups.push({
      sessionId: agent?.id ?? null, argCount: arguments.length, request: request === undefined ? null : { ...request },
      composed: ctx.agentPresets.composedPreset(agentCtx) ?? null, answered: answered.has(agent?.id),
    })
  }
  const factoryOptions = (selection) => ({ model: modelFn(selection), setup: setupFn })

  /** The settled outcome of one create(request): never throws; records a synchronous throw apart. */
  async function settle(tasks, request) {
    const { TaskSessionError } = await load()
    let pending
    try { pending = tasks.create(request) } catch (error) { return { sync: true, status: 'rejected', ...failureOf(error, TaskSessionError) } }
    const thenable = typeof pending?.then === 'function'
    try {
      const handle = await pending
      const sessionId = handle?.sessionId
      if (typeof sessionId === 'string') answered.add(sessionId)
      if (typeof sessionId === 'string' && handle.handle?.agent) handles.set(sessionId, handle.handle)
      const agent = handle?.handle?.agent
      return {
        sync: false, thenable, status: 'fulfilled', sessionId: sessionId ?? null, keys: Object.keys(handle ?? {}).sort(),
        agentId: agent?.id ?? null, sessionOfAgent: agent?.session?.id ?? null,
        registered: agent !== undefined && ctx.agents.get(sessionId) === agent,
        disposable: typeof handle?.handle?.dispose === 'function',
      }
    } catch (error) { return { sync: false, thenable, status: 'rejected', ...failureOf(error, TaskSessionError) } }
  }

  /** A context whose `hidden` services are absent (Cordis isolate scopes on the row context). */
  const isolated = (hidden) => hidden.reduce((scope, name) => scope.isolate(name), row())

  const agentOf = (sessionId) => {
    const handle = handles.get(sessionId)
    if (!handle) throw new Error('no task handle for ' + sessionId)
    return handle.agent
  }
  const whenIdle = (agent, ms = W.budget.turnMs) => until(() => agent.status === W.idle, ms, W.budget.pollMs)

  /** One user turn on a task session's own agent; answers that session's model requests of the turn. */
  async function taskTurn({ sessionId, text, scripts = [], settleMs = W.budget.turnMs }) {
    const { createUserMessage } = await importRuntime(CORE_WORLD.llm)
    const agent = agentOf(sessionId)
    await whenIdle(agent)
    if (scripts.length) model.queue(sessionId, ...scripts)
    const from = model.requests.length
    // The turn's own end, so a turn that fails before any model request is reported at once.
    const ends = []
    const stop = ctx.on(W.sessionEvent, (session, event) => { if (session.id === sessionId && event.type === W.turnEnd) ends.push(event.data?.reason ?? null) })
    try {
      agent.steer(createUserMessage({ content: [{ type: 'text', text }], source: { kind: W.userKind } }))
      await until(() => ends.length > 0 || model.requests.slice(from).some((r) => r.sessionId === sessionId), W.budget.turnMs, W.budget.pollMs)
      const idle = Boolean(await whenIdle(agent, settleMs))
      if (!idle) { agent.cancel({ kind: W.userKind }); await whenIdle(agent) }
      return { idle, ends, requests: model.requests.slice(from).filter((r) => r.sessionId === sessionId) }
    } finally { stop() }
  }

  const nativePending = () => ctx.typertGateway.getPendingRemoteEvents().filter(({ event }) => event === W.nativeQuestion).map(({ agentId }) => String(agentId))
  const toolText = (result) => (result?.content ?? []).map((block) => block.text ?? '').join('\n')

  return {
    ...base,
    /** The module's public surface: export names, TASK_SESSION, TaskSessionError, one factory's shape. */
    async contract() {
      const m = await load()
      const tasks = m.createTaskSessions(row(), factoryOptions(null))
      return {
        exports: Object.keys(m).sort(),
        taskSession: { frozen: Object.isFrozen(m.TASK_SESSION), preset: m.TASK_SESSION?.preset ?? null },
        error: { isClass: typeof m.TaskSessionError === 'function', extendsError: m.TaskSessionError?.prototype instanceof Error },
        factory: { frozen: Object.isFrozen(tasks), keys: Object.keys(tasks).sort(), create: typeof tasks.create },
      }
    },
    /** createTaskSessions(ctx, options) for one ctx kind × options kind: a synchronous throw or a factory. */
    async factory({ ctxKind, optionsKind }) {
      const m = await load()
      const ctxOf = { [W.ctxKind.row]: () => row(), [W.ctxKind.undefined]: () => undefined, [W.ctxKind.null]: () => null, [W.ctxKind.empty]: () => ({}), [W.ctxKind.getNotFunction]: () => ({ get: W.services.agents }) }
      const optionsOf = {
        [W.optionsKind.valid]: () => factoryOptions(null), [W.optionsKind.undefined]: () => undefined, [W.optionsKind.empty]: () => ({}),
        [W.optionsKind.modelObject]: () => ({ model: {}, setup: setupFn }), [W.optionsKind.modelString]: () => ({ model: 'model', setup: setupFn }),
        [W.optionsKind.noSetup]: () => ({ model: modelFn(null) }), [W.optionsKind.setupObject]: () => ({ model: modelFn(null), setup: {} }),
        [W.optionsKind.setupString]: () => ({ model: modelFn(null), setup: 'setup' }),
      }
      try {
        const tasks = m.createTaskSessions(ctxOf[ctxKind](), optionsOf[optionsKind]())
        return { threw: false, create: typeof tasks?.create }
      } catch (error) { return { threw: true, ...failureOf(error, m.TaskSessionError) } }
    },
    /**
     * `count` concurrent create({cwd, taskId}) calls through ONE factory over the row context (minus
     * `hidden` services); `omit` drops the request, its cwd or its taskId. Answers each outcome, the live
     * Agent counts and the setup calls made meanwhile.
     */
    async create({ count = 1, cwd, taskId = W.taskId, omit = null, selection = W.modelValue.undefined, hidden = [] }) {
      const m = await load()
      const tasks = m.createTaskSessions(isolated(hidden), factoryOptions(selection))
      const request = omit === W.omit.request ? undefined : omit === W.omit.cwd ? { taskId } : omit === W.omit.taskId ? { cwd } : { cwd, taskId }
      const before = liveCount()
      const setupFrom = setups.length
      const results = await Promise.all(Array.from({ length: count }, () => settle(tasks, request)))
      return { before, after: liveCount(), results, setups: setups.slice(setupFrom) }
    },
    /**
     * One factory whose model() answers `selections[i]` while the i-th create runs (sequential creates):
     * whether main's current model is read per create.
     */
    async createSequence({ cwd, selections }) {
      const m = await load()
      const current = { value: undefined }
      const tasks = m.createTaskSessions(row(), { model: () => current.value, setup: setupFn })
      const results = []
      for (const selection of selections) {
        current.value = selectionOf(selection)
        results.push(await settle(tasks, { cwd, taskId: W.taskId }))
      }
      return results
    },
    /**
     * State transitions of one factory made while `service` is absent: create (absent) → provide it
     * in that scope → create → withdraw it → create.
     */
    async lateService({ service, cwd }) {
      const m = await load()
      const scope = isolated([service])
      const tasks = m.createTaskSessions(scope, factoryOptions(null))
      const step = async (label) => ({ label, before: liveCount(), outcome: await settle(tasks, { cwd, taskId: W.taskId }), after: liveCount() })
      const absent = await step('absent')
      const withdraw = scope.provide(service, row().get(service))
      const provided = await step('provided')
      await withdraw()
      const withdrawn = await step('withdrawn')
      return [absent, provided, withdrawn]
    },
    /**
     * Q03 `published` option: createTaskSessions(row, {model, setup, published}) with `published` one IPC kind
     * (W.publishedKind); answers whether the factory threw (and how) or was made.
     */
    async publishedFactory({ kind }) {
      const m = await load()
      const options = factoryOptions(null)
      if (kind !== W.publishedKind.omitted) options.published = W.publishedValue[kind]?.()
      try {
        const tasks = m.createTaskSessions(row(), options)
        return { threw: false, create: typeof tasks?.create }
      } catch (error) { return { threw: true, ...failureOf(error, m.TaskSessionError) } }
    },
    /**
     * Q03: `count` concurrent creates through ONE factory whose `published` records each call: the Agent's id, the
     * argument count, whether DSH's registry already holds that Agent, whether its setup already ran and whether
     * create had already answered. Answers the outcomes, the publications and, per created id, whether the
     * published Agent is the handle's Agent.
     */
    async createPublished({ count = 1, cwd, taskId = W.taskId, taskIds, omit = null }) {
      const m = await load()
      const publications = []
      const agents = new Map()
      const published = function (agent) {
        agents.set(agent?.id, agent)
        publications.push({
          sessionId: agent?.id ?? null, argCount: arguments.length, registered: agent !== undefined && ctx.agents.get(agent.id) === agent,
          setupRan: setups.some((s) => s.sessionId === agent?.id), answered: answered.has(agent?.id),
        })
      }
      const tasks = m.createTaskSessions(row(), { ...factoryOptions(null), published })
      const requestOf = (id) => omit === W.omit.request ? undefined : omit === W.omit.cwd ? { taskId: id } : omit === W.omit.taskId ? { cwd } : { cwd, taskId: id }
      const before = liveCount()
      const results = await Promise.all(Array.from({ length: count }, (_, i) => settle(tasks, requestOf(taskIds ? taskIds[i] : taskId))))
      const same = Object.fromEntries(results.filter((r) => r.status === 'fulfilled').map((r) => [r.sessionId, agents.get(r.sessionId) === handles.get(r.sessionId)?.agent]))
      return { before, after: liveCount(), results, publications, same }
    },
    taskTurn,
    /** The preset facts of a task session's live Agent and of the registry. */
    async presetFacts({ sessionId }) {
      const { BasicCompactionEngine } = await importRuntime(W.compactionModule)
      const agent = sessionId === undefined ? ctx.agents.get(base.managerId()) : agentOf(sessionId)
      const registry = ctx.agentPresets
      const engine = registry.serviceFor(agent, W.compaction)
      return {
        agentId: agent.id, sessionOfAgent: agent.session.id, registered: ctx.agents.get(agent.id) === agent,
        composed: registry.composedPreset(agent.ctx) ?? null, defaultId: registry.defaultId ?? null,
        compaction: { defined: engine !== undefined, basic: engine instanceof BasicCompactionEngine },
      }
    },
    /** One step-less tools.execute of `tool` on a task Agent; a call still waiting after the budget is aborted. */
    async direct({ sessionId, tool, args }) {
      const agent = agentOf(sessionId)
      const abort = new AbortController()
      const run = agent.ctx.tools.execute({ agent, signal: abort.signal, calls: [{ type: W.callType, id: 'fbtest-s01-' + crypto.randomUUID(), name: tool, arguments: JSON.stringify(args) }] })
      const timeout = Symbol('timeout')
      const value = await Promise.race([run, new Promise((resolve) => setTimeout(resolve, W.budget.settleMs, timeout))])
      if (value === timeout) { abort.abort(); run.catch(() => {}); return { settled: false, pending: nativePending() } }
      const [{ result }] = value.results
      return { settled: true, isError: Boolean(result.isError), text: toolText(result), pending: nativePending() }
    },
    /** The model calls `tool` in a turn of the task session (a ToolStep); a turn still running after the budget is stopped. */
    async stepCall({ sessionId, tool, args, text }) {
      const { idle, requests } = await taskTurn({ sessionId, text, scripts: [[{ tool, args }]], settleMs: W.budget.settleMs })
      const result = requests[1]?.last.filter((m) => m.role === CORE_WORLD.toolRole).at(-1) ?? null
      return { settled: idle, declared: requests[0]?.tools.map((t) => t.name) ?? null, isError: result?.isError ?? null, text: result?.text ?? null, pending: nativePending() }
    },
    /** The manager's durable record (base64 of its bytes, or null when absent) and where it lives. */
    record() {
      const file = path.join(ctx.get(W.services.profileContext).home, ...W.record)
      return { file, bytes: fs.existsSync(file) ? fs.readFileSync(file).toString('base64') : null }
    },
    fileFacts: ({ file }) => ({ exists: fs.existsSync(file), dir: fs.existsSync(file) && fs.statSync(file).isDirectory(), real: fs.existsSync(file) ? fs.realpathSync(file) : null }),
    mkdir({ dir }) { fs.mkdirSync(dir, { recursive: true }); return fs.realpathSync(dir) },
    symlink({ target, link }) { fs.mkdirSync(path.dirname(link), { recursive: true }); fs.symlinkSync(target, link); return fs.lstatSync(link).isSymbolicLink() },
    /** The heartbeat view core main asks for, on a task's Agent or (no sessionId) on main's. */
    heartbeatView({ sessionId }) {
      const agent = sessionId === undefined ? ctx.agents.get(base.managerId()) : agentOf(sessionId)
      const view = agent.ctx.bail(W.heartbeatView, agent)
      return { present: view !== undefined && view !== null, isCurrent: typeof view?.isCurrent }
    },
    /**
     * DSH's default model selection (agentDefaultModel). With `selection`, the world's launch overlay
     * (which pins the default row, so DSH's own saveSelection refuses) is rewritten and DSH reconciles
     * that row from disk, as it does after an overlay or config file edit; answers the live selection.
     */
    async defaultModel({ selection }) {
      if (selection !== undefined) {
        const file = path.join(world.home, W.overlayFile)
        const rows = JSON.parse(fs.readFileSync(file, CORE_WORLD.encoding))
        const row = rows.find((entry) => entry.id === W.defaultModelRow)
        row.config = { ...row.config, ...selection }
        fs.writeFileSync(file, JSON.stringify(rows, null, 2))
        const { loadProfileDirectory, readProfilePatches, reconcileProfilePatches } = await importRuntime(CORE_WORLD.appBoot)
        const { Context } = await importRuntime('cordis')
        const context = ctx.profileContext
        await reconcileProfilePatches(ctx[Context.root], readProfilePatches(CORE_WORLD.dshName, context, loadProfileDirectory(CORE_WORLD.dshName, context.dir, context.installAnchor)), CORE_WORLD.dshName, [W.defaultModelRow])
        await until(() => ctx.agentDefaultModel?.currentSelection().model === selection.model, W.budget.settleMs, W.budget.pollMs)
      }
      return ctx.agentDefaultModel.currentSelection()
    },
    /** An ordinary session made by DSH's own session controller (no explicit model), as the GUI's New session does. */
    async dshSession({ cwd }) { fs.mkdirSync(cwd, { recursive: true }); return (await ctx.sessionController.create({ cwd })).sessionId },
    /** Whether DSH's preset registry resolves `id` now (a rejection or a reported failure is unresolvable). */
    async presetResolves({ id }) {
      try { const preset = await ctx.agentPresets.resolve(id); return { resolves: !preset?.failure, failure: preset?.failure ?? null } } catch (error) { return { resolves: false, failure: world.errorInfo(error) } }
    },
    managerAgentId: () => ctx.agents.get(base.managerId())?.id ?? null,
  }
}
