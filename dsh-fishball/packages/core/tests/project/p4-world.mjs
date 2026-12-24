/**
 * P4 fake-DSH world: the real fishball-core main row and session route mounted in an
 * in-process DSH (tests/manager/ptc-host.mjs), a scripted multi-model adapter, and a shared
 * in-memory board port stand-in. No real DSH home, no browser, no lab.
 */
import assert from 'node:assert/strict'
import { createHash, randomUUID } from 'node:crypto'
import path from 'node:path'
import { pathToFileURL } from 'node:url'
import { readdir, stat } from 'node:fs/promises'
import { SEAM_PAGE_STREAM } from 'fishball-shared/ui-seam'
import { sseEvents } from 'fishball-test-helpers/sse-wire'
import { until } from 'fishball-test-helpers/wait'
import { ManagerHostWorld, executeTool } from '../manager/ptc-host.mjs'
import { installLoader, loadCaller } from '../manager/traced-receiver.mjs'

export const P4 = Object.freeze({
  provider: 'p4-fake',
  models: Object.freeze({ a: 'p4-model-a', b: 'p4-model-b', c: 'p4-model-c' }),
  preset: 'fishball-project',
  prefix: 'session-fishball-project-',
  defaultProject: 'p_default',
  mainCaller: 'fbtest-p4-main',
  board: 'fishball-taskboard',
  other: 'fbtest-p4-other',
  userSource: Object.freeze({ kind: 'user' }),
  briefPrefix: 'fb_project_brief_',
  briefSource: 'fishball-project-brief',
  projectMessageSource: 'fishball-project-message',
  route: '/api/fishball/session',
  answerRoute: '/api/fishball/asks/answer',
  deckCloseRoute: '/api/fishball/asks/deck-close',
  eventsRoute: '/api/fishball/asks/events',
  textBlock: 'text',
  idle: 'idle',
  reply: 'P4 fake reply.',
  wait: Object.freeze({ ms: 20_000, pollMs: 20, quietMs: 250 }),
})
export const json = (value) => JSON.stringify(value)
export const reservedProjectSessionId = (requestId, position) =>
  P4.prefix + createHash('sha256').update(requestId + '\u0000' + String(position)).digest('hex').slice(0, 32)

/** One model adapter over P4.models; records every conversation request's selection and surface. */
function createModelState() {
  return { requests: [], selection: { provider: P4.provider, model: P4.models.a }, hook: undefined, revision: 0 }
}

/** In-memory board port implementing both Project and task session members. */
export function createBoard({ projects = {}, tasks = {} } = {}) {
  const state = {
    revision: 0,
    projects: new Map(Object.entries(projects).map(([id, row]) => [id, structuredClone({ projectId: id, ...row })])),
    tasks: new Map(Object.entries(tasks).map(([id, row]) => [id, structuredClone({ taskId: id, generation: 1, open: true, closing: false, ...row })])),
    calls: [],
  }
  const record = (name, args) => state.calls.push({ name, args: structuredClone(args ?? null) })
  const sessionOf = (row) => row?.sessionId ?? row?.projectSessionId ?? null
  const projectOfSession = (sessionId) => {
    for (const [projectId, row] of state.projects) if (sessionOf(row) === sessionId) return projectId
    return null
  }
  const port = {
    projectHandoffState(projectId) {
      record('projectHandoffState', { projectId })
      const row = state.projects.get(projectId)
      return row ? structuredClone(row) : null
    },
    async bindProjectSession({ projectId, projectSessionId } = {}) {
      record('bindProjectSession', { projectId, projectSessionId })
      const row = state.projects.get(projectId)
      if (!row) return { ok: false, code: 'project-not-found', field: 'projectId' }
      if (row.sessionId !== projectSessionId) return { ok: false, code: 'project-session-mismatch', field: 'projectSessionId' }
      if (row.bound === true) return { ok: true, revision: state.revision }
      row.bound = true
      row.handoff = { ...(row.handoff ?? {}), state: 'bound' }
      state.revision += 1
      return { ok: true, revision: state.revision }
    },
    async projectBriefAdmitted({ projectId, sessionId, messageId } = {}) {
      record('projectBriefAdmitted', { projectId, sessionId, messageId })
      const row = state.projects.get(projectId)
      if (!row) return { ok: false, code: 'project-not-found', field: 'projectId' }
      if (row.sessionId !== sessionId) return { ok: false, code: 'project-session-mismatch', field: 'sessionId' }
      if (row.messageId !== messageId) return { ok: false, code: 'project-session-mismatch', field: 'messageId' }
      if (row.handoff?.state === 'admitted') return { ok: true, settled: false }
      row.bound = true
      row.status = 'active'
      row.handoff = { ...(row.handoff ?? {}), state: 'admitted' }
      state.revision += 1
      return { ok: true, settled: true }
    },
    projectSessionIdFor(projectId) { return sessionOf(state.projects.get(projectId)) },
    projectIdForSession(sessionId) { return projectOfSession(sessionId) },
    projectStanding(projectId) {
      const row = state.projects.get(projectId)
      if (!row) return null
      return { projectId, projectSessionId: sessionOf(row), status: row.status, handoff: row.handoff ?? null }
    },
    async bindTaskSession({ taskId, taskSessionId } = {}) {
      record('bindTaskSession', { taskId, taskSessionId })
      const row = state.tasks.get(taskId)
      if (!row) return { ok: false, code: 'task-not-found', field: 'taskId' }
      if (row.taskSessionId && row.taskSessionId !== taskSessionId) return { ok: false, code: 'SESSION_ALREADY_BOUND', field: 'taskSessionId' }
      if (!row.taskSessionId) { row.taskSessionId = taskSessionId; state.revision += 1 }
      return { ok: true, revision: state.revision }
    },
    taskSessionIdFor(taskId) { return state.tasks.get(taskId)?.taskSessionId ?? null },
    taskIdForSession(sessionId) {
      for (const [taskId, row] of state.tasks) if (row.taskSessionId === sessionId) return taskId
      return null
    },
    taskStanding(taskId) {
      const row = state.tasks.get(taskId)
      if (!row) return null
      return {
        taskSessionId: row.taskSessionId ?? null, generation: row.generation ?? 1,
        open: row.open !== false, closing: row.closing === true,
        ...(row.stopped === undefined ? {} : { stopped: row.stopped }),
      }
    },
    taskProjectId(taskId) {
      const row = state.tasks.get(taskId)
      return row ? (row.projectId ?? P4.defaultProject) : null
    },
    taskTitle(taskId) { return state.tasks.get(taskId)?.title ?? null },
    async briefAdmitted({ taskId, sessionId, messageId } = {}) {
      record('briefAdmitted', { taskId, sessionId, messageId })
      const row = state.tasks.get(taskId)
      if (!row) return { ok: false, code: 'task-not-found' }
      if (row.taskSessionId !== sessionId) return { ok: true, settled: false }
      row.briefAdmitted = true
      return { ok: true, settled: true }
    },
    async feedbackAnswered(args) {
      record('feedbackAnswered', args)
      return { ok: true, resolved: true }
    },
  }
  const seedProject = (projectId, { requestId = 'req-' + projectId, position = 0, status = 'starting', state: handoffState = 'reserved', brief } = {}) => {
    const sessionId = reservedProjectSessionId(requestId, position)
    const row = {
      projectId, sessionId, status, bound: false,
      handoff: { requestId, state: handoffState },
      messageId: P4.briefPrefix + projectId,
      ...(brief === undefined ? {} : { brief }),
    }
    state.projects.set(projectId, row)
    return structuredClone(row)
  }
  const seedTask = (taskId, { taskSessionId = null, projectId = P4.defaultProject, title = 'P4 task', generation = 1, open = true, closing = false } = {}) => {
    const row = { taskId, taskSessionId, projectId, title, generation, open, closing }
    state.tasks.set(taskId, row)
    return structuredClone(row)
  }
  return { port, state, seedProject, seedTask, projectOfSession }
}

export const briefBlocks = (projectId) => [
  { type: P4.textBlock, text: 'Goal: deliver ' + projectId },
  { type: P4.textBlock, text: 'Criteria: tests pass' },
  { type: P4.textBlock, text: 'Background: P4 integration' },
]

/** One real main-row + session-route boot over the installed SDK with a throwaway home. */
export class P4World extends ManagerHostWorld {
  static tempPrefix = 'fbtest-p4-'
  static callBudgetMs = 30_000

  hostOptions(options, scope) {
    scope.routes = new Map()
    const registerFetch = ({ path: routePath, methods, fetch }) => {
      const keys = (methods ?? ['GET']).map((method) => method + ' ' + routePath)
      for (const key of keys) scope.routes.set(key, fetch)
      return () => keys.forEach((key) => scope.routes.delete(key))
    }
    return { ...super.hostOptions(options), registerFetch }
  }

  async mount({ ctx }, options = {}, scope) {
    const modelState = createModelState()
    if (options.model !== undefined) modelState.selection.model = options.model
    const { LlmAdapter } = await this.sdk.host('dsh-llm')
    const { default: DefaultModel } = await this.sdk.host('dsh-agent-default-model')
    const infoOf = (id) => ({ provider: P4.provider, id, name: id, inputModalities: ['text', 'image'] })
    class Adapter extends LlmAdapter {
      providerInfo(id) { return { id, name: id } }
      async listModels() { return Object.values(P4.models).map(infoOf) }
      async resolveModel(_provider, id) { return infoOf(id) }
      async prepareCall(_provider, id) { return { model: infoOf(id), stream: (req) => this.stream(req) } }
      async *stream(req) {
        const tools = Array.isArray(req.tools) ? req.tools.map((tool) => tool?.name ?? tool?.function?.name ?? String(tool)) : []
        const record = {
          sessionId: req.sessionId ?? null, provider: req.provider ?? null, model: req.model ?? null,
          reasoningEffort: req.reasoningEffort ?? null, system: req.system ?? '', tools,
          messages: JSON.stringify(req.messages ?? []),
          text: JSON.stringify(req.messages ?? []), at: Date.now(),
        }
        modelState.requests.push(record)
        const hook = modelState.hook ?? options.onRequest
        const answer = hook === undefined ? undefined : await hook(record, req)
        if (answer === 'aborted' || req.signal?.aborted) return
        // `calls` [{name, args}]: one assistant message making those tool calls at once.
        if (Array.isArray(answer?.calls)) {
          for (const [index, call] of answer.calls.entries()) {
            yield { type: 'block-start', index, blockType: 'tool-call' }
            yield { type: 'block-end', index, block: { type: 'tool-call', id: 'fbtest-call-' + randomUUID(), name: call.name, arguments: JSON.stringify(call.args) } }
          }
          yield { type: 'finish', reason: { kind: 'tool-calls' } }
          return
        }
        const text = typeof answer?.text === 'string' ? answer.text : P4.reply
        yield { type: 'block-start', index: 0, blockType: 'text' }
        yield { type: 'block-end', index: 0, block: { type: 'text', text } }
        yield { type: 'finish', reason: { kind: 'stop' } }
      }
    }
    ctx.llm.registerAdapter([P4.provider], new Adapter())
    await ctx.plugin(DefaultModel, { provider: P4.provider, model: modelState.selection.model }).await()
    const defaultModel = ctx.agentDefaultModel
    defaultModel.currentSelection = () => ({ ...modelState.selection })
    const rootModules = {
      fishball: await import('../../src/tool-registry.js'),
      'fishball-task': await import('../../src/task-tool-registry.js'),
      'fishball-project': await import('../../src/project-tool-registry.js'),
    }
    const fsModule = await this.sdk.host('dsh-tool-fs')
    const presetOfCtx = new WeakMap()
    ctx.provide('agentPresets', {
      defaultId: 'fishball',
      async resolve(id) {
        const presetId = id ?? 'fishball'
        if (!Object.hasOwn(rootModules, presetId)) throw new Error('unknown preset ' + presetId)
        return { id: presetId }
      },
      async mount(agentCtx, presetId) {
        presetOfCtx.set(agentCtx, presetId)
        await agentCtx.plugin(rootModules[presetId])
        const fsConfig = presetId === 'fishball-task'
          ? { read: true, readImage: true, write: true, edit: false }
          : { read: true, readImage: true, write: false, edit: false }
        await agentCtx.plugin(fsModule, fsConfig)
        return { id: presetId }
      },
      composedPreset: (agentCtx) => presetOfCtx.get(agentCtx) ?? null,
      presetForSession: (session) => session?.header?.agentPreset ?? null,
    })
    const providers = []
    ctx.provide('skills', {
      registerProvider(fn) {
        const control = { signal: new AbortController().signal, invalidate: () => {} }
        const provider = fn(control)
        const entry = { provider, invalidate: control.invalidate }
        providers.push(entry)
        return () => { const index = providers.indexOf(entry); if (index >= 0) providers.splice(index, 1) }
      },
    })
    const attachmentCalls = []
    ctx.provide('attachments', {
      async admitPromptContent(parts) {
        attachmentCalls.push(structuredClone(parts))
        return parts.map((part, index) => ({ type: 'text', text: (part.name ?? 'attachment') + ' admitted #' + index }))
      },
      isAttachmentError: () => false,
    })
    await installLoader(ctx)
    let mainRow
    if (options.loaderRow === true) {
      // As a profile row, so a config edit goes through DSH's own volatile update (`mainRow.update({config})`).
      const id = await ctx.loader.create({ name: new URL('../../src/main/index.js', import.meta.url).href, config: options.mainConfig ?? {} })
      await ctx.loader.await()
      mainRow = ctx.loader.resolve(id)
    } else {
      mainRow = ctx.plugin(this.main, options.mainConfig ?? {})
      await mainRow.await()
    }
    const routeFile = path.join(import.meta.dirname, '..', '..', 'src', 'session', 'route.js')
    const routeId = await ctx.loader.create({ name: pathToFileURL(routeFile).href })
    await ctx.loader.await()
    const routeRow = ctx.loader.resolve(routeId)
    const boardCaller = await loadCaller(ctx, P4.board)
    const instance = boardCaller.instance
    // The board owns a source view so board-origin wakes render and deliver; the archive/held checks still apply.
    instance.boardQueue?.setSource?.({
      isCurrent: () => true, isObsolete: () => false,
      present: (record) => [{ type: P4.textBlock, text: record.summary }],
      settle: async () => {},
    })
    const { renderPrompt } = await this.sdk.host('dsh-system-prompt')
    const { assembleContextFor } = await this.sdk.host('dsh-agent')
    const systemOf = async (agent) => renderPrompt(await agent.ctx.systemPrompt.assemble(assembleContextFor(agent)))
    let withdrawPort
    if (options.board !== undefined) withdrawPort = instance.taskPort.register(options.board.port ?? options.board)
    const setModel = (model, reasoningEffort) => {
      modelState.selection = { provider: P4.provider, model, ...(reasoningEffort === undefined ? {} : { reasoningEffort }) }
      modelState.revision += 1
      ctx.emit('settings/document-updated', 'agent-default-model', modelState.revision)
      ctx.emit('loader/volatile-update', [['provider'], ['model']])
      return { ...modelState.selection }
    }
    const http = async (method, routePath, { body, query } = {}) => {
      const fetch = scope.routes.get(method + ' ' + routePath)
      assert.equal(typeof fetch, 'function', 'route not registered: ' + method + ' ' + routePath + '; have ' + [...scope.routes.keys()].join(', '))
      const suffix = query === undefined ? '' : '?' + query
      const response = await fetch(new Request('http://127.0.0.1' + routePath + suffix, {
        method, signal: AbortSignal.timeout(this.constructor.callBudgetMs),
        ...(body === undefined ? {} : { headers: { 'content-type': 'application/json' }, body: JSON.stringify(body) }),
      }))
      const text = await response.text()
      let parsed
      try { parsed = JSON.parse(text) } catch { parsed = undefined }
      return { status: response.status, json: parsed, text }
    }
    return {
      ctx, sdk: this.sdk, home: this.home, main: this.main, instance, boardCaller, instanceCaller: boardCaller,
      modelState, requests: modelState.requests, attachmentCalls, routes: scope.routes, setModel, http, providers,
      mainRow, routeRow, withdrawPort,
      caller: (name) => loadCaller(ctx, name), systemOf,
      toolsOf: (agent) => ctx.tools.getAll(agent).map((tool) => tool.name),
      registerPort: (port) => instance.taskPort.register(port),
      mainAgent: () => ctx.agents.get(instance.manager.sessionId()),
    }
  }
}

export const withP4 = (t, scenario) => P4World.run(t, scenario)

export const briefCount = (events) => events.filter((e) => e.type === 'user/message' && e.data?.source?.kind === P4.briefSource).length
export const briefEvents = (events) => events.filter((e) => e.type === 'user/message' && e.data?.source?.kind === P4.briefSource)
export const userEvents = (events) => events.filter((e) => e.type === 'user/message')
export const projectMessageEvents = (events) => events.filter((e) => e.type === 'user/message' && e.data?.source?.kind === P4.projectMessageSource)
export const eventsOfType = (events, type) => events.filter((e) => e.type === type)

export async function readLog(w, sessionId) {
  const agent = w.ctx.agents.get(sessionId)
  if (agent !== undefined) { try { await w.ctx.sessions?.flush?.(agent.session) } catch { /* not flushed yet */ } }
  const handle = await w.ctx.sessionPersistence.open(sessionId, 'read')
  try { return (await handle.read()).events ?? [] } finally { await handle.close() }
}

export async function waitFor(fn, { label = 'condition', ms = P4.wait.ms, pollMs = P4.wait.pollMs } = {}) {
  let last
  const ok = await until(async () => { try { last = await fn(); return Boolean(last) } catch { last = undefined; return false } }, ms, pollMs)
  if (!ok) assert.fail('timed out waiting for ' + label + ': last=' + json(last))
  return last
}

export async function waitIdle(agent, label = 'agent idle', ms = P4.wait.ms) {
  const ok = await until(() => agent.status === P4.idle, ms, P4.wait.pollMs)
  assert.ok(ok, 'timed out waiting for ' + label + '; status=' + String(agent?.status))
  return agent
}

export async function callTool(agent, name, args, budgetMs = 20_000) {
  const { result } = await executeTool(agent, name, args, budgetMs)
  const text = (result.content ?? []).filter((block) => block.type === P4.textBlock).map((block) => block.text).join('\n')
  let value
  try { value = JSON.parse(text) } catch { value = undefined }
  return { isError: Boolean(result.isError), text, value }
}

/** First asks frame of a fresh page stream whose frame passes `accept`. */
export async function pageFrame(w, { accept = () => true, timeoutMs = 5_000 } = {}) {
  const fetch = w.routes.get('GET ' + SEAM_PAGE_STREAM.route)
  assert.equal(typeof fetch, 'function', 'page stream route is registered; have ' + [...w.routes.keys()].join(', '))
  const response = await fetch(new Request('http://127.0.0.1' + SEAM_PAGE_STREAM.route, { signal: AbortSignal.timeout(timeoutMs) }))
  assert.ok(response.ok, 'page stream refused: ' + response.status)
  const reader = response.body.getReader()
  const decoder = new TextDecoder()
  try {
    for (;;) {
      const { value, done } = await reader.read()
      assert.ok(!done, 'page stream closed before an asks frame')
      const data = decoder.decode(value).match(/^data: (.+)$/m)?.[1]
      if (data === undefined) continue
      const parsed = JSON.parse(data)
      if (parsed.topic === SEAM_PAGE_STREAM.topic.asks && accept(parsed.frame)) return parsed.frame
    }
  } finally { await reader.cancel().catch(() => {}) }
}

/**
 * One asks view left open, as a window keeps it: every asks frame its page stream receives, in order, in `frames`.
 * Resolves with the first one; closes with the test.
 */
export async function openAsks(t, w) {
  const stop = new AbortController()
  const response = await w.routes.get('GET ' + SEAM_PAGE_STREAM.route)(new Request('http://127.0.0.1' + SEAM_PAGE_STREAM.route, { signal: stop.signal }))
  assert.ok(response.ok, 'page stream refused: ' + response.status)
  const frames = []
  const reader = response.body.getReader()
  const pump = (async () => {
    const decoder = new TextDecoder()
    let buffer = ''
    for (;;) {
      const { value, done } = await reader.read()
      if (done) return
      const { data, rest } = sseEvents(buffer + decoder.decode(value, { stream: true }))
      buffer = rest
      for (const { topic, frame } of data.map((text) => JSON.parse(text))) if (topic === SEAM_PAGE_STREAM.topic.asks) frames.push(frame)
    }
  })().catch((error) => { if (!stop.signal.aborted) throw error })
  t.after(async () => { stop.abort(); await reader.cancel().catch(() => {}); await pump })
  await waitFor(() => frames.length > 0, { label: 'first asks frame of an open window' })
  return { frames }
}

/** Recursively lists paths under `root` (files and directories) whose basename ends with `suffix`. */
export async function findPaths(root, suffix) {
  const found = []
  async function walk(dir) {
    let entries
    try { entries = await readdir(dir, { withFileTypes: true }) } catch { return }
    for (const entry of entries) {
      const full = path.join(dir, entry.name)
      if (entry.name.includes(suffix)) found.push(full)
      if (entry.isDirectory()) await walk(full)
    }
  }
  await walk(root)
  return found
}

export async function logDirOf(w, sessionId) {
  const matches = await findPaths(path.join(w.home, 'sessions'), sessionId)
  const filtered = []
  for (const p of matches) { try { if ((await stat(p)).isDirectory()) filtered.push(p) } catch { /* gone */ } }
  return filtered[0]
}

export const expectedProjectMessageId = (projectSessionId, callerMessageId) => {
  const sha = (value) => createHash('sha256').update(value).digest('hex')
  const prefix = 'fbw_' + sha(projectSessionId).slice(0, 24) + '_'
  return prefix + sha(JSON.stringify(['project-message', callerMessageId])).slice(0, 24)
}

export const textBlock = (text) => ({ type: P4.textBlock, text })
export const turnsEnded = (agent) => agent.session.snapshotEvents().filter((event) => event.type === 'turn/end').length
export const wakeEvents = (events) => events.filter((event) => event.type === 'user/message' && event.data?.source?.kind === 'fishball-wake')

/** Main's Session, a Project's and a task's, each opened as the page and the board open it, first turn ended. */
export async function postMain(w) {
  const response = await w.http('POST', P4.route)
  assert.equal(response.status, 200, 'POST /api/fishball/session: ' + response.text)
  assert.equal(typeof response.json?.sessionId, 'string', 'POST answers the manager session: ' + response.text)
  return response.json
}

export async function ensureProject(w, board, projectId, { requestId = 'req-' + projectId, position = 0, brief = briefBlocks(projectId), wait = true } = {}) {
  const row = board.state.projects.get(projectId)
  assert.ok(row, 'harness: seeded project ' + projectId)
  const ps = w.boardCaller.instance.projectSessions
  const result = await ps.ensure({ projectId, sessionId: row.sessionId, requestId, position, brief })
  const sessionId = row.sessionId
  if (wait) {
    const agent = await waitFor(() => w.ctx.agents.get(sessionId), { label: 'live Project agent ' + projectId })
    const before = turnsEnded(agent)
    await waitFor(() => briefEvents(agent.session.snapshotEvents()).some((event) => event.data?.id === P4.briefPrefix + projectId), { label: 'brief admitted ' + projectId })
    await waitFor(() => turnsEnded(agent) > before, { label: 'brief turn end ' + projectId })
    await waitIdle(agent, 'brief turn idle ' + projectId)
    await waitFor(() => board.state.projects.get(projectId)?.handoff?.state === 'admitted', { label: 'projectBriefAdmitted ' + projectId })
  }
  return { sessionId, result }
}

export async function createTask(w, taskId, text = 'P4 task brief ' + taskId) {
  const out = await w.boardCaller.instance.taskSessions.create({ taskId, brief: [textBlock(text)] })
  const agent = await waitFor(() => w.ctx.agents.get(out.sessionId), { label: 'live task agent ' + taskId })
  await waitFor(() => agent.session.snapshotEvents().some((event) => event.type === 'turn/end'), { label: 'task brief turn end ' + taskId })
  await waitIdle(agent, 'task brief idle ' + taskId)
  return { sessionId: out.sessionId, agent }
}
