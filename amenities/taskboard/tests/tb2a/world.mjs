/**
 * TB2a direct harness: boots the taskboard row (index.js) over a fake Cordis host and a fake
 * fishballInstance core / DSH surface. The board store and service are real; only core's
 * task/project session boundaries, the connector bridge and host setup callbacks are scripted.
 * Tests observe the registered main/project tools, prompts, page frame and port; the stored board
 * is read from the in-memory storage domain. No production implementation is restated as an oracle.
 */
import path from 'node:path'
import { createHash } from 'node:crypto'
import { FISHBALL_HOST } from 'fishball-shared/instance-follower'
import { rowModule } from 'fishball-test-helpers/bind'
import { emptyDoc } from '../../src/store.js'

export const TB2A = Object.freeze({
  pluginId: 'fishball-taskboard',
  defaultProjectId: 'p_default',
  defaultProjectName: 'Default Project',
  projectSessionPrefix: 'session-fishball-project-',
  taskSessionPrefix: 'session-fishball-task-',
  briefPrefix: 'fb_project_brief_',
  sessionSeparator: '\u0000',
  code: Object.freeze({
    invalidInput: 'invalid-input', projectNotFound: 'project-not-found',
    defaultProject: 'default-project', projectSessionUnavailable: 'project-session-unavailable',
    projectArchived: 'project-archived', projectNotOwned: 'project-not-owned', projectCreateMainOnly: 'project-create-main-only',
    taskNotInProject: 'task-not-in-project', projectNotAllowed: 'project-not-allowed',
    notFound: 'not-found', projectDeleting: 'project-deleting',
  }),
  tool: Object.freeze({
    read: 'taskboard_read', add: 'taskboard_add', update: 'taskboard_update', append: 'taskboard_append',
    attach: 'taskboard_attach', detach: 'taskboard_detach', procedure: 'taskboard_procedure', step: 'taskboard_step',
    project: 'taskboard_project', projectMessage: 'taskboard_project_message', task: 'taskboard_task', memo: 'taskboard_memo',
    watch: 'taskboard_watch',
    setProjectIcon: 'set_project_icon',
    projectExchange: 'taskboard_project_exchange', projectSearch: 'taskboard_project_search',
  }),
  status: Object.freeze({
    inProgress: 'in_progress', blocked: 'blocked', awaitingReview: 'awaiting_review', done: 'done', dropped: 'dropped', watching: 'watching',
  }),
  session: Object.freeze({
    handoff: Object.freeze({ reserved: 'reserved', bound: 'bound', queued: 'queued', admitted: 'admitted', failed: 'failed' }),
    status: Object.freeze({ starting: 'starting', active: 'active', startFailed: 'start-failed' }),
  }),
})

export const json = (value) => JSON.stringify(value)
export const clone = (value) => (value === undefined ? undefined : JSON.parse(JSON.stringify(value)))

export function reservedId(prefix, requestId, position = 0) {
  const digest = createHash('sha256').update(String(requestId) + TB2A.sessionSeparator + String(position)).digest('hex').slice(0, 32)
  return prefix + digest
}

export const pid = (n) => 'p_10000000-0000-4000-8000-' + String(n).padStart(12, '0')
export const tid = (n) => 't_20000000-0000-4000-8000-' + String(n).padStart(12, '0')
export const prid = (n) => 'pr_30000000-0000-4000-8000-' + String(n).padStart(12, '0')
export const mid = (n) => 'm_40000000-0000-4000-8000-' + String(n).padStart(12, '0')
export const bid = (n) => 'b_50000000-0000-4000-8000-' + String(n).padStart(12, '0')

/** A valid stored Project record. status defaults to active (with session + brief + queued handoff). */
export function projectRecord({ id, name, parent = null, icon = 'folder', status = TB2A.session.status.active, sessionId, requestId = 'hr_' + id }) {
  const base = { id, name, parent_project_id: parent, icon }
  if (status === 'legacy') return base
  const sid = sessionId ?? reservedId(TB2A.projectSessionPrefix, 'seed-project-' + id)
  const brief = {
    goal: 'fbtest goal ' + id, criteria: 'fbtest criteria ' + id, background: 'fbtest background ' + id,
    ownerWords: [], messageId: TB2A.briefPrefix + id, createdAt: 1,
  }
  const handoffState = status === TB2A.session.status.active ? TB2A.session.handoff.queued
    : status === TB2A.session.status.starting ? TB2A.session.handoff.reserved : TB2A.session.handoff.failed
  return {
    ...base, projectSessionId: sid, projectSessionStatus: status, brief,
    projectHandoff: { requestId, state: handoffState, ...(handoffState === TB2A.session.handoff.failed ? { lastError: 'fbtest-start-failure' } : {}) },
  }
}

/** A valid stored task record with optional fields passed through. */
export function taskRecord({ id, projectId = TB2A.defaultProjectId, title = 'fbtest task ' + id, status = TB2A.status.inProgress, ...rest }) {
  return {
    id, version: 1, createdAt: 1, updatedAt: 1, kind: 'work', project_id: projectId, title,
    goal: 'fbtest goal ' + id, criteria: 'fbtest criteria ' + id, background: 'fbtest background ' + id,
    status, ownerWords: [], ...rest,
  }
}

/** Initial board with the real empty document plus the given fixtures (projects excludes Default; it is always first). */
export function makeDoc({ projects = [], tasks = [], procedures = [], memos = [], bindings = [], ...extra } = {}) {
  const base = emptyDoc()
  return {
    ...base, ...extra,
    projects: [base.projects[0], ...projects.map(clone)],
    tasks: tasks.map(clone), procedures: procedures.map(clone), memos: memos.map(clone), bindings: bindings.map(clone),
  }
}

export function procedureRecord({ id, projectId = null, name = 'fbtest procedure ' + id, stages = [{ steps: [{ name: 'A' }] }] }) {
  return { id, project_id: projectId, name, stages: clone(stages), version: 1, createdAt: 1, updatedAt: 1 }
}

const STAMP = Object.freeze({ at: 1 })
const QUEUE_PORTS = Object.freeze({
  migration: { async importSource({ collect, cleanup }) { const { quarantined } = await collect(); await cleanup({ mapping: [], quarantined }) } },
  journal: () => false, pendingOwned: () => false,
})

function fakeScope(agent) {
  const tools = new Map()
  const sections = []
  const contexts = []
  const handlers = []
  const effects = []
  const scope = {
    agent,
    tools: { register(definition) { tools.set(definition?.name, definition); return () => {} } },
    systemPrompt: {
      getSectionOrder: () => 0,
      section(spec) { sections.push(spec); return () => {} },
      context(spec) { contexts.push(spec); return () => {} },
    },
    on(name, fn) { handlers.push({ name, fn }); return () => {} },
    effect(fn) { const dispose = fn(); if (typeof dispose === 'function') effects.push(dispose); return dispose },
    logger: () => ({ warn() {}, error() {}, info() {}, debug() {} }),
  }
  return { scope, tools, sections, contexts, handlers, effects }
}

/** One registration in list; its disposer withdraws it (core withdrawn, or the row gone). */
function registerIn(list, entry) {
  list.push(entry)
  return () => { const at = list.indexOf(entry); if (at >= 0) list.splice(at, 1) }
}

async function waitFor(predicate, label, timeoutMs = 4000) {
  const start = Date.now()
  while (Date.now() - start < timeoutMs) {
    if (predicate()) return true
    await new Promise((resolve) => setTimeout(resolve, 5))
  }
  throw new Error('tb2a harness timed out waiting for ' + label)
}

/**
 * Boot the row over a fake host and fake core (`extend(instance, state)` answers the instance to publish, with a case's
 * own core members). `disk` (../script-watch/world.mjs storedBoard) keeps the board in a real profile home instead of
 * memory; `attaches` false does not wait for a board that is expected to stay unavailable. `archived` names the Project
 * sessions DSH holds as archived from the start, and makes its archive readable then (workspaceRegistry); `language` is DSH's
 * language preference (undefined: no settings service). Exposes:
 *  - doc(), revision(), writes (domain snapshots), warnings
 *  - core.calls: projectSessions/taskSessions/bridge/queue records
 *  - mainInfo/projectInfo(projectId): registered tools, prompt sections/contexts
 *  - callMain/callProject: execute registered tools as the setup agent with a host exec
 *  - planEnsure/planTaskEnsure/planMessage, archiveProject, runningProject, addTarget/listSession
 */
export async function indexWorld(t, { doc: initialDoc = makeDoc(), mainSessionId = 'session-tb2a-main', targets = [], ownerWordsByTurn = {}, config = { taskSessions: true }, extend = (base) => base, disk, attaches = true, archived, language } = {}) {
  const row = await rowModule(path.join(import.meta.dirname, '..', '..', 'index.js'))
  const state = {
    doc: disk ? disk.read() : { ...clone(initialDoc), reset: STAMP, migration: { from: null, ...STAMP } },
    writes: [], warnings: [], logs: [], callSeq: 0,
    mainSessionId,
    mainSetups: [], taskSetups: [], projectSetups: [],
    routes: new Map(), registeredPorts: [], intercepts: [], mainWakes: [], bridgeCalls: [], toolEvents: new Map(), ownerWordsByTurn: clone(ownerWordsByTurn), ownerInputCalls: [],
    targets: clone(targets), listed: new Map(),
    projectCalls: { reserve: [], ensure: [], archive: [], unarchive: [], standing: [], archived: [], message: [] },
    taskCalls: { reserve: [], ensure: [], create: [], archive: [], reopen: [], withdrawInput: [], restoreInput: [] },
    queueCalls: { setSource: [], enqueueForTask: [], enqueueForProject: [], withdrawProjectTask: [] },
    listeners: { turnEnd: [], taskTurnEnd: [], projectTurnEnd: [], targetsChange: [] },
    ensurePlan: null, taskEnsurePlan: null, messagePlan: null,
    archivedProjects: new Set(archived), runningProjects: new Set(), runningSessions: new Set(), page: undefined,
  }
  /** The tool/call events of one session's log. */
  const logOf = (sessionId) => { if (!state.toolEvents.has(sessionId)) state.toolEvents.set(sessionId, []); return state.toolEvents.get(sessionId) }
  const domain = {
    global: { get: () => state.doc, set: async (next) => { disk?.write(next); state.doc = next; state.writes.push(next) } },
    close() {},
  }
  const mainAgent = {
    id: mainSessionId,
    session: {
      id: mainSessionId,
      inheritedEventCount: 0,
      snapshotEvents: () => [],
      readEvents: async () => logOf(mainSessionId),
    },
  }
  const core = { state, mainAgent }
  const base = {
    apiVersion: FISHBALL_HOST.apiVersion,
    manager: {
      sessionId: () => state.mainSessionId,
      enqueueWake: async (input) => { state.mainWakes.push(clone(input)) },
      onTurnEnd: (fn) => { state.listeners.turnEnd.push(fn); return () => {} },
      ownerInputBlocks: async (_session, turn) => { state.ownerInputCalls.push({ turn }); return clone(state.ownerWordsByTurn[turn] ?? []) },
      registerSetup: (pluginId, fn) => { return registerIn(state.mainSetups, { pluginId, fn }) },
      registerTaskSetup: (pluginId, fn) => { return registerIn(state.taskSetups, { pluginId, fn }) },
      registerProjectSetup: (pluginId, fn) => { return registerIn(state.projectSetups, { pluginId, fn }) },
    },
    // Recorded so a row can offer an event to the board's interceptor as core would (PS1-WORKER B4); never answered here.
    events: { intercept: (registration, handler) => registerIn(state.intercepts, { registration, handler }), observeTurnFinished: () => () => {} },
    boardQueue: {
      open: async () => QUEUE_PORTS,
      setSource: (view) => { state.queueCalls.setSource.push(view) },
      enqueueForTask: async (taskId, event) => { state.queueCalls.enqueueForTask.push(clone({ taskId, event })); return { ok: true } },
      enqueueForProject: async (projectId, events, taskId) => { state.queueCalls.enqueueForProject.push(clone({ projectId, events, taskId })); return { ok: true } },
      withdrawProjectTask: async (projectId, taskId) => { state.queueCalls.withdrawProjectTask.push({ projectId, taskId }); return { ok: true } },
      onTaskTurnEnd: (fn) => { state.listeners.taskTurnEnd.push(fn); return () => {} },
      onProjectTurnEnd: (fn) => { state.listeners.projectTurnEnd.push(fn); return () => {} },
    },
    taskPort: {
      register: (port) => registerIn(state.registeredPorts, port),
    },
    taskCards: { withdrawTask: async (taskId) => ({ ok: true, taskId, cards: [] }) },
    taskTools: { register: (agentTools, definition) => agentTools.register(definition) },
    taskSessions: {
      reserve: (request) => {
        state.taskCalls.reserve.push({ request: clone(request), argCount: arguments.length })
        return { sessionId: reservedId(TB2A.taskSessionPrefix, request?.requestId, request?.position ?? 0) }
      },
      async ensure(request) {
        state.taskCalls.ensure.push({ request: clone(request), argCount: arguments.length, bound: null })
        const call = state.taskCalls.ensure.at(-1)
        const spec = (typeof state.taskEnsurePlan === 'function' ? state.taskEnsurePlan(request) : null) ?? {}
        if (spec.wait) await spec.wait
        if (spec.reject) throw Object.assign(new Error('fbtest task ensure rejected'), { code: spec.reject })
        const port = state.registeredPorts.at(-1)
        if (spec.bind !== false && typeof port?.bindTaskSession === 'function') {
          const bound = await port.bindTaskSession({ taskId: request.taskId, taskSessionId: request.sessionId })
          call.bound = clone(bound)
          if (bound?.ok !== true) throw Object.assign(new Error('fbtest task bind refused'), { code: bound?.code ?? 'task-session-unavailable' })
        }
        if (spec.waitAfterBind) await spec.waitAfterBind
        if (spec.afterBindReject) throw Object.assign(new Error('fbtest task ensure rejected after bind'), { code: spec.afterBindReject })
        if (spec.admitted && typeof port?.briefAdmitted === 'function') await port.briefAdmitted({ taskId: request.taskId, sessionId: request.sessionId, messageId: 'fb_brief_' + request.taskId })
        return { sessionId: request.sessionId, admitted: spec.admitted === true, state: spec.admitted === true ? 'admitted' : 'queued' }
      },
      async create(request) {
        state.taskCalls.create.push({ request: clone(request), argCount: arguments.length })
        return { sessionId: reservedId(TB2A.taskSessionPrefix, request?.requestId ?? 'create', request?.position ?? 0), handle: { dispose() {} } }
      },
      async archive(request) { state.taskCalls.archive.push(clone(request)); return { ok: true, taskId: request?.taskId, sessionId: request?.sessionId, archived: true } },
      async reopen(request) { state.taskCalls.reopen.push(clone(request)); return { ok: true, taskId: request?.taskId, sessionId: request?.sessionId } },
      withdrawInput: () => 0, restoreInput: () => 0,
    },
    projectSessions: {
      reserve: (request) => {
        state.projectCalls.reserve.push({ request: clone(request), argCount: arguments.length })
        return { sessionId: reservedId(TB2A.projectSessionPrefix, request?.requestId, request?.position ?? 0) }
      },
      async ensure(request) {
        state.projectCalls.ensure.push({ request: clone(request), argCount: arguments.length, bound: null })
        const call = state.projectCalls.ensure.at(-1)
        const spec = (typeof state.ensurePlan === 'function' ? state.ensurePlan(request) : null) ?? {}
        if (spec.wait) await spec.wait
        if (spec.reject) throw Object.assign(new Error('fbtest project ensure rejected'), { code: spec.reject })
        const port = state.registeredPorts.at(-1)
        if (spec.bind !== false && typeof port?.bindProjectSession === 'function') {
          const bound = await port.bindProjectSession({ projectId: request.projectId, projectSessionId: request.sessionId })
          call.bound = clone(bound)
          if (bound?.ok !== true) throw Object.assign(new Error('fbtest project bind refused'), { code: bound?.code ?? 'project-session-unavailable' })
        }
        if (spec.waitAfterBind) await spec.waitAfterBind
        if (spec.afterBindReject) throw Object.assign(new Error('fbtest project ensure rejected after bind'), { code: spec.afterBindReject })
        if (spec.briefAdmitted && typeof port?.projectBriefAdmitted === 'function') {
          call.briefAdmitted = clone(await port.projectBriefAdmitted({ projectId: request.projectId, sessionId: request.sessionId, messageId: TB2A.briefPrefix + request.projectId }))
        }
        const admitted = spec.admitted === true
        return { sessionId: request.sessionId, admitted, state: admitted ? 'admitted' : 'queued' }
      },
      async archive(request) {
        state.projectCalls.archive.push({ request: clone(request), argCount: arguments.length })
        for (const id of request?.projectSessionIds ?? []) state.archivedProjects.add(id)
        return { ok: true, projectId: request?.projectId, sessions: clone(request?.projectSessionIds ?? []) }
      },
      async unarchive(request) {
        state.projectCalls.unarchive.push({ request: clone(request), argCount: arguments.length })
        for (const id of request?.projectSessionIds ?? []) state.archivedProjects.delete(id)
        return { ok: true, projectId: request?.projectId, sessions: clone(request?.projectSessionIds ?? []) }
      },
      standing(projectId) {
        state.projectCalls.standing.push({ projectId })
        const port = state.registeredPorts.at(-1)
        const base = typeof port?.projectStanding === 'function' ? port.projectStanding(projectId) : null
        if (base === null || base === undefined) return state.runningProjects.has(projectId) ? { projectId, running: true } : null
        return { ...base, running: state.runningProjects.has(projectId) }
      },
      archived(projectId) {
        state.projectCalls.archived.push({ projectId })
        const port = state.registeredPorts.at(-1)
        const sessionId = typeof port?.projectSessionIdFor === 'function' ? port.projectSessionIdFor(projectId) : null
        return state.archivedProjects.has(projectId) || (typeof sessionId === 'string' && state.archivedProjects.has(sessionId))
      },
      async message(request) {
        state.projectCalls.message.push({ request: clone(request), argCount: arguments.length })
        const spec = typeof state.messagePlan === 'function' ? await state.messagePlan(request) : undefined
        if (spec !== undefined) return clone(spec)
        const port = state.registeredPorts.at(-1)
        const sessionId = typeof port?.projectSessionIdFor === 'function' ? port.projectSessionIdFor(request.projectId) : null
        return { ok: true, projectId: request.projectId, sessionId, state: 'queued' }
      },
    },
    ui: {
      targets: {
        list: () => ({ targets: state.targets.map((target) => ({ ...target, state: target.state ?? 'connected' })) }),
        onChange: (fn) => { state.listeners.targetsChange.push(fn); return () => {} },
      },
    },
    bridge: (_namespace, bridgeArgs, bridgeContext) => ({
      call: async (method, payload) => {
        state.bridgeCalls.push({ method, args: clone(bridgeArgs), context: clone(bridgeContext), payload: clone(payload) })
        if (method === 'sessions_list') return { ok: true, sessions: clone(state.listed.get(bridgeContext?.targetId ?? payload?.targetId) ?? []) }
        return { ok: true }
      },
    }),
    page: { register: (topic, spec) => { state.page = { topic, spec }; return () => {} } },
  }
  const instance = extend(base, state)
  /** One opening of the stored board; once its row closed it, it reads and writes no more, as DSH's storage domain. */
  const openDomain = () => {
    let closed = false
    const open = () => { if (closed) throw Object.assign(new Error('fbtest domain is closed'), { code: 'closed' }) }
    return { global: { get: () => { open(); return domain.global.get() }, set: async (next) => { open(); return domain.global.set(next) } }, close() { closed = true; domain.close() } }
  }
  const listeners = []
  const effects = []
  let provided = instance
  /** Every line the row logs, with how many board writes stood by then; `warnings` holds the warnings and errors alone. */
  const log = (level) => (...line) => {
    state.logs.push({ level, line, writes: state.writes.length })
    if (level === 'warn' || level === 'error') state.warnings.push(line)
  }
  /** DSH services only the cases that name them have. */
  const services = {
    ...(language === undefined ? {} : { settings: { describe: () => [{ ns: 'locale', value: { preference: language } }] } }),
    ...(archived === undefined ? {} : {
      workspaceRegistry: { get archivedSessionIds() { return [...state.archivedProjects] } },
      agents: { get: (id) => (state.runningSessions.has(id) ? { status: 'running' } : undefined) },
    }),
  }
  const ctx = {
    logger: () => ({ warn: log('warn'), error: log('error'), info: log('info'), debug: log('debug') }),
    storage: { domain: { open: async () => openDomain() } },
    connection: { fetch: { register: (entry) => { state.routes.set(entry.methods[0] + ' ' + entry.path, entry.fetch); return () => {} } } },
    get: (name) => (name === FISHBALL_HOST.service ? provided : name === 'profileContext' && disk ? { home: disk.home } : services[name]),
    on: (name, fn) => { listeners.push({ name, fn }); return () => {} },
    effect: (fn) => { const dispose = fn(); if (typeof dispose === 'function') effects.push(dispose); return dispose },
  }
  const stopRow = () => { for (const dispose of effects.splice(0).reverse()) { try { dispose() } catch { /* cleanup */ } } listeners.splice(0) }
  const provideCore = (next) => {
    provided = next
    for (const { name, fn } of [...listeners]) if (name === FISHBALL_HOST.serviceEvent) fn(FISHBALL_HOST.service)
  }
  t.after(stopRow)
  const applyPromise = row.apply(ctx, config)
  await applyPromise
  if (attaches) await waitFor(() => state.mainSetups.length > 0 && state.page !== undefined, 'the board attach (main setup + page topic)')
  core.instance = instance
  /** A host event, as Cordis tells the row. */
  const hostEmit = (name, ...args) => { for (const item of [...listeners]) if (item.name === name) item.fn(...args) }

  const w = {
    row, state, core, instance, domain, hostEmit,
    /** Core publishes next (undefined: core is gone, as when Fishball stops or reloads). */
    provide(next) { w._mainInfo = undefined; provideCore(next) }, warnings: state.warnings,
    doc: () => state.doc,
    revision: () => state.doc.revision,
    writes: () => state.writes,
    mainAgent,
    projectCalls: state.projectCalls, taskCalls: state.taskCalls, queueCalls: state.queueCalls, bridgeCalls: state.bridgeCalls,
    ownerInputCalls: state.ownerInputCalls,
    seed(mutate) {
      const next = clone(state.doc)
      mutate(next)
      state.doc = next
      return state.doc
    },
    planEnsure(fn) { state.ensurePlan = fn; return true },
    planTaskEnsure(fn) { state.taskEnsurePlan = fn; return true },
    planMessage(fn) { state.messagePlan = fn; return true },
    archiveProject(id) { state.archivedProjects.add(id); return true },
    runningProject(id, value = true) { if (value) state.runningProjects.add(id); else state.runningProjects.delete(id); return true },
    /** Core's row unloads: the fishballInstance service disappears (Cordis announces it). */
    removeCore() { provideCore(undefined) },
    /** Core's row loads again: a new fishballInstance over the same fake core. */
    reloadCore() { provideCore({ ...instance }) },
    /** Fishball stops: the board row is disposed. */
    stopRow,
    /** The disposed row is applied again over the same stored board and core, as DSH does when a plugin is reloaded. */
    async applyRow(nextConfig = config) {
      w._mainInfo = undefined
      await row.apply(ctx, nextConfig)
      await waitFor(() => state.mainSetups.length > 0, 'the board attach')
    },
    addTarget(target) { state.targets.push(clone(target)); return target },
    /** Core's connected-targets change notification (the board refreshes its targets on it). */
    refreshTargets() { for (const fn of state.listeners.targetsChange) fn(); return state.listeners.targetsChange.length },
    listSession(targetId, session) { state.listed.set(targetId, [...(state.listed.get(targetId) ?? []), clone(session)]); return session },
    /**
     * With `turn`, the call is in its session's log, as DSH logs a model's call: once for one call id, however often it runs,
     * unless the model `askedAgain` under the same id (a model server may repeat its ids).
     */
    makeExec(agent, { callId, rootCallId, turn, ownerWords, askedAgain = false, signal = new AbortController().signal } = {}) {
      const omitCallId = callId === null
      const id = omitCallId ? undefined : (callId ?? ('call-tb2a-' + (++state.callSeq)))
      if (turn !== undefined) {
        const log = logOf(agent.session.id)
        const logged = rootCallId ?? id
        if (askedAgain || !log.some((event) => event.data.callId === logged)) log.push({ type: 'tool/call', seq: log.length, data: { callId: logged, turn } })
        if (ownerWords !== undefined) state.ownerWordsByTurn[turn] = clone(ownerWords)
      }
      return { ...(id === undefined ? {} : { callId: id }), ...(rootCallId === undefined ? {} : { rootCallId }), agent, signal }
    },
    async runSetup(setup, agent, identity) {
      const info = fakeScope(agent)
      let error
      try { await setup.fn(info.scope, agent, identity) } catch (thrown) { error = thrown }
      return { ...info, error, agent, identity }
    },
    async mainInfo() {
      if (w._mainInfo) return w._mainInfo
      const setup = state.mainSetups[0]
      if (!setup) return undefined
      w._mainInfo = await w.runSetup(setup, mainAgent, { role: 'main', sessionId: mainAgent.id })
      return w._mainInfo
    },
    /** The own tools of `taskId`'s task Session, as every registered task setup mounts them. */
    async taskInfo(taskId, sessionId) {
      const agent = { id: sessionId, session: { id: sessionId, inheritedEventCount: 0, snapshotEvents: () => [], readEvents: async () => logOf(sessionId) } }
      const identity = { role: 'task', sessionId, taskId }
      const info = fakeScope(agent)
      for (const setup of state.taskSetups) await setup.fn(info.scope, agent, identity)
      return { ...info, agent, identity }
    },
    async projectInfo(projectId, { identity, agent } = {}) {
      const project = state.doc.projects.find((item) => item.id === projectId)
      const agentId = agent?.id ?? project?.projectSessionId ?? ('session-fishball-project-agent-' + projectId)
      const projectAgent = agent ?? {
        id: agentId,
        session: { id: agentId, inheritedEventCount: 0, snapshotEvents: () => [], readEvents: async () => logOf(agentId) },
      }
      const base = fakeScope(projectAgent)
      let error
      for (const setup of state.projectSetups) {
        try { await setup.fn(base.scope, projectAgent, identity === undefined ? { role: 'project', sessionId: projectAgent.id, projectId } : identity) } catch (thrown) { error = thrown }
      }
      return { ...base, error, agent: projectAgent, identity: identity === undefined ? { role: 'project', sessionId: projectAgent.id, projectId } : identity }
    },
    async callMain(name, args, opts = {}) {
      const info = await w.mainInfo()
      const tool = info?.tools.get(name)
      if (!tool) return { ok: false, __missing: true, code: 'fbtest-missing-tool', name }
      const exec = w.makeExec(mainAgent, opts)
      return executeTool(tool, args, exec)
    },
    async callProject(info, name, args, opts = {}) {
      const tool = info?.tools.get(name)
      if (!tool) return { ok: false, __missing: true, code: 'fbtest-missing-tool', name }
      const exec = w.makeExec(opts.agent ?? info.agent, { ...opts, callId: opts.callId })
      // Project tools take no ownerWords extraction; still record tool/call when opts.turn is supplied.
      return executeTool(tool, args, exec)
    },
  }
  return w
}

export async function executeTool(tool, args, exec) {
  try { return await tool.execute(args, exec) } catch (error) {
    return { ok: false, code: error?.code ?? error?.name ?? 'fbtest-threw', ...(error?.field === undefined ? {} : { field: error.field }), __error: String(error?.stack ?? error) }
  }
}

export function evaluateContexts(info, args = {}) {
  const signal = new AbortController().signal
  return info.contexts.map((context) => {
    let value
    try { value = typeof context.text === 'function' ? context.text({ signal, ...args }) : context.text } catch (error) { value = 'fbtest-context-error:' + String(error?.stack ?? error) }
    return { name: context.name, text: typeof value === 'string' ? value : String(value) }
  })
}

export function guideText(info) {
  return info.sections.map((section) => String(section.text ?? '')).join('\n')
}

/** Frame projectSessions mapping in either supported form (object sessionId->projectId or list of entries). */
export function frameProjectSessions(frame, sessionId) {
  const mapping = frame?.projectSessions
  if (mapping && !Array.isArray(mapping) && typeof mapping === 'object' && typeof mapping[sessionId] === 'string') return mapping[sessionId]
  if (Array.isArray(mapping)) {
    const hit = mapping.find((item) => item && (item.sessionId === sessionId || item.projectSessionId === sessionId))
    return hit?.projectId ?? null
  }
  return null
}

export function frameProjects(frame) {
  if (Array.isArray(frame?.projects)) return frame.projects
  if (Array.isArray(frame?.board?.projects)) return frame.board.projects
  return []
}
