/**
 * L08 core world ops (child side of ../l08-reopen-task-session.test.mjs), over S07's task world
 * (../model-follow/world.mjs): the real Fishball task setup, model following and DSH session/archive/agents
 * services plus a mutable stand-in board port (binding, generation, open, closing), DSH's real workspace
 * registry archive/unarchive, the real wake queue/driver through the board producer's public boardQueue,
 * and observation spying on agents/workspaceRegistry and native schedule writes. Test data and harness
 * switches only; nothing of core's reopen is stubbed.
 */
import fs from 'node:fs'
import path from 'node:path'
import { randomUUID } from 'node:crypto'
import { importRuntime } from 'fishball-test-helpers/runtime'
import { loadCaller, rootContext } from '../manager/traced-receiver.mjs'
import { ops as modelOps } from '../model-follow/world.mjs'
import { L08_CORE } from './names.mjs'
export { prepare, ready } from '../support/core-world-ext.mjs'

const { createUserMessage } = await importRuntime('dsh-llm')
const clone = (value) => (value === undefined || value === null ? null : JSON.parse(JSON.stringify(value)))
const failureOf = (error) => ({ name: error?.name ?? null, code: error?.code ?? null, message: String(error?.message ?? error).slice(0, 400) })
const textOf = (content) => (Array.isArray(content) ? content.map((b) => b?.text ?? '').join('\n') : String(content ?? ''))
const VIEW = Object.freeze({
  isCurrent: () => true, isObsolete: () => false,
  present: (record) => [{ type: 'text', text: String(record?.summary ?? '') }],
  settle: async () => {},
})
const SESSION_DIR_PREFIX = 'session-'

export function ops(input) {
  const { ctx, model, world } = input
  const base = modelOps(input)
  const instance = () => ctx.get('fishballInstance')
  const state = {
    port: null, withdrawPort: null, rows: new Map(), board: null, opened: false,
    foreign: null, spies: null, /** DSH's handle of each resumed session. */ resumed: new Map(), faults: {}, scheduleOriginals: null, scheduleCalls: [],
    hidden: new Map(), scheduleSpyInstalled: false,
  }
  const home = () => ctx.profileContext?.home ?? world.home
  const roots = () => [...new Set([home(), world.home].filter(Boolean))]

  function installPort() {
    if (state.port) return { ok: true, installed: false }
    const port = Object.freeze({
      async check() { return { ok: true } },
      async attach() { return { ok: true, bindingId: 'fbtest-l08-binding' } },
      async bindTaskSession({ taskId, taskSessionId }) {
        const row = state.rows.get(taskId)
        state.rows.set(taskId, {
          taskSessionId,
          generation: row?.generation ?? L08_CORE.generation.first,
          open: row?.open ?? true,
          closing: row?.closing ?? false,
        })
        return { ok: true, revision: state.rows.size }
      },
      taskSessionIdFor: (taskId) => state.rows.get(taskId)?.taskSessionId ?? null,
      taskIdForSession(sessionId) {
        for (const [taskId, row] of state.rows) if (row.taskSessionId === sessionId) return taskId
        return null
      },
      taskStanding(taskId) {
        const row = state.rows.get(taskId)
        return row ? clone(row) : null
      },
      async workSession() { return { ok: false, code: 'WORK_SESSION_NOT_BOUND', field: 'sessionId' } },
      workOwner: () => null,
    })
    state.port = port
    state.withdrawPort = instance().taskPort.register(port)
    return { ok: true, installed: true }
  }

  async function boardRow() {
    if (!state.board) state.board = await loadCaller(await rootContext(ctx), L08_CORE.board)
    return state.board
  }
  async function openBoard() {
    const row = await boardRow()
    if (!state.opened) {
      await row.instance.boardQueue.open()
      row.instance.boardQueue.setSource(VIEW)
      state.opened = true
    }
    return row
  }
  async function foreignRow() {
    if (!state.foreign) state.foreign = await loadCaller(await rootContext(ctx), L08_CORE.foreign)
    return state.foreign
  }
  async function callerOf(via) {
    if (via === 'board') return (await boardRow()).instance
    if (via === 'foreign') return (await foreignRow()).instance
    return instance()
  }
  async function invoke(member, args, via) {
    try {
      const owner = await callerOf(via)
      const holder = owner?.taskSessions
      const fn = holder?.[member]
      if (typeof fn !== 'function') return { missing: true }
      return { value: clone(await fn.apply(holder, args)) }
    } catch (error) { return { error: failureOf(error) } }
  }

  function walkDirs(root, predicate, found = []) {
    if (!root || !fs.existsSync(root)) return found
    for (const entry of fs.readdirSync(root, { withFileTypes: true })) {
      if (!entry.isDirectory()) continue
      const full = path.join(root, entry.name)
      if (predicate(entry.name, full)) found.push(full)
      walkDirs(full, predicate, found)
    }
    return found
  }
  function sessionDirs(sessionId) {
    const out = []
    for (const root of roots()) {
      for (const dir of walkDirs(root, (name) => name === sessionId)) if (!out.includes(dir)) out.push(dir)
    }
    return out
  }
  function allSessionIds() {
    const ids = new Set()
    for (const root of roots()) {
      for (const name of walkDirs(root, (part) => part.startsWith(SESSION_DIR_PREFIX))) {
        // The directory token is the encoded session id (safe ids are unchanged).
        ids.add(path.basename(name))
      }
    }
    return [...ids].sort()
  }
  function logFiles(dir) {
    const out = []
    for (const entry of fs.readdirSync(dir, { withFileTypes: true })) {
      if (entry.isFile() && (entry.name.endsWith('.jsonl') || entry.name.endsWith('.jsonl.zstd'))) out.push(path.join(dir, entry.name))
    }
    return out
  }
  async function hideSession(sessionId, hide = true) {
    if (hide) {
      const moved = []
      for (const dir of sessionDirs(sessionId)) {
        const to = dir + '.fbtest-l08-hidden-' + Date.now()
        fs.renameSync(dir, to)
        moved.push([dir, to])
      }
      state.hidden.set(sessionId, [...(state.hidden.get(sessionId) ?? []), ...moved])
      return { hidden: moved.length, paths: moved }
    }
    let restored = 0
    for (const [from, to] of (state.hidden.get(sessionId) ?? []).reverse()) {
      if (fs.existsSync(to) && !fs.existsSync(from)) { fs.renameSync(to, from); restored += 1 }
    }
    state.hidden.delete(sessionId)
    return { restored }
  }
  function corruptSession(sessionId) {
    let count = 0
    for (const dir of sessionDirs(sessionId)) {
      for (const file of logFiles(dir)) {
        fs.writeFileSync(file, 'fbtest L08 corrupt session log\n')
        count += 1
      }
    }
    return { corrupted: count }
  }
  async function queueFiles() {
    const files = await Array.fromAsync(fs.promises.glob('**/fishball_core_wake_queue.json', { cwd: home() }))
    return files.map((file) => fs.readFileSync(path.join(home(), file), 'utf8'))
  }

  function wrapMethod(target, method, label, summarize) {
    const original = target[method]
    if (typeof original !== 'function') return false
    target[method] = function spied(...args) {
      const call = { name: label, at: Date.now(), args: summarize ? summarize(args) : clone(args.map((arg) => (typeof arg === 'function' ? '[function]' : arg))) }
      state.spies.calls.push(call)
      const fault = state.faults[label]
      if (fault === 'throw') { call.fault = 'throw'; throw Object.assign(new Error('fbtest l08 ' + label + ' failed'), { code: 'fbtest-l08-' + label + '-failed' }) }
      if (fault === 'reject') {
        call.fault = 'reject'
        return Promise.reject(Object.assign(new Error('fbtest l08 ' + label + ' rejected'), { code: 'fbtest-l08-' + label + '-failed' }))
      }
      try {
        const answer = original.apply(this, args)
        if (answer && typeof answer.then === 'function') return answer.then((value) => { call.settled = true; if (label === 'agents.resume' && value?.agent) state.resumed.set(value.agent.id, value); return value }, (error) => { call.settled = true; call.error = failureOf(error); throw error })
        call.settled = true
        return answer
      } catch (error) { call.settled = true; call.error = failureOf(error); throw error }
    }
    return true
  }
  function installSpy() {
    if (state.spies) return { installed: false }
    const agents = ctx.get('agents')
    const registry = ctx.workspaceRegistry ?? ctx.get('workspaceRegistry')
    state.spies = { calls: [] }
    const wrapped = {
      create: wrapMethod(agents, 'create', 'agents.create', (args) => {
        const request = args[0] ?? {}
        return { sessionId: request.sessionId ?? null, hasSetup: typeof request.setup === 'function', meta: clone(request.meta ?? null), agentOptions: clone(request.agentOptions ?? null) }
      }),
      resume: wrapMethod(agents, 'resume', 'agents.resume', (args) => {
        const request = args[0] ?? {}
        return { resumeSessionId: request.resumeSessionId ?? null, hasSetup: typeof request.setup === 'function', agentOptions: clone(request.agentOptions ?? null) }
      }),
      archiveSession: registry ? wrapMethod(registry, 'archiveSession', 'registry.archiveSession', (args) => ({ sessionId: args[0] ?? null, options: clone(args[1] ?? null) })) : false,
      unarchiveSession: registry ? wrapMethod(registry, 'unarchiveSession', 'registry.unarchiveSession', (args) => ({ sessionId: args[0] ?? null, options: clone(args[1] ?? null) })) : false,
    }
    return { installed: true, ...wrapped, hasRegistry: Boolean(registry), hasUnarchive: typeof registry?.unarchiveSession === 'function' }
  }
  function installScheduleSpy() {
    if (state.scheduleSpyInstalled) return { installed: false }
    const service = ctx.get('schedule')
    if (!service) return { installed: false, present: false }
    state.scheduleOriginals = {}
    for (const method of ['create', 'edit', 'delete', 'remove', 'pause', 'resume']) {
      const original = service[method]
      if (typeof original !== 'function') continue
      state.scheduleOriginals[method] = original.bind(service)
      service[method] = function spied(...args) {
        state.scheduleCalls.push({ method, at: Date.now(), args: clone(args) })
        return original.apply(this, args)
      }
    }
    state.scheduleSpyInstalled = true
    return { installed: true, present: true, methods: Object.keys(state.scheduleOriginals) }
  }

  return {
    ...base,
    l08PortInstall: installPort,
    l08SetStanding({ taskId, open, generation, closing, taskSessionId } = {}) {
      const row = state.rows.get(taskId)
      if (!row) return { ok: false, error: 'no standing row for ' + taskId }
      if (open !== undefined) row.open = open
      if (generation !== undefined) row.generation = generation
      if (closing !== undefined) row.closing = closing
      if (taskSessionId !== undefined) row.taskSessionId = taskSessionId
      return { ok: true, standing: clone(row) }
    },
    l08Standing: ({ taskId }) => clone(state.rows.get(taskId) ?? null),
    async l08OpenBoard() { await openBoard(); return true },
    l08Call({ member, args = [], via = 'board' } = {}) { return invoke(member, args, via) },
    l08Reopen({ taskId, sessionId, generation, via = 'board' } = {}) {
      return invoke('reopen', [{ taskId, sessionId, generation }], via)
    },
    l08TaskSessionCall({ member, args = [], via = 'board' } = {}) { return invoke(member, args, via) },
    async l08TaskCardsCall({ member = 'withdrawTask', args = [], via = 'board' } = {}) {
      try {
        const owner = await callerOf(via)
        const holder = owner?.taskCards
        const fn = holder?.[member]
        if (typeof fn !== 'function') return { missing: true }
        return { value: clone(await fn.apply(holder, args)) }
      } catch (error) { return { error: failureOf(error) } }
    },
    l08Archived: () => [...ctx.workspaceRegistry.archivedSessionIds],
    async l08Archive({ sessionId, archived = true } = {}) {
      if (archived) await ctx.workspaceRegistry.archiveSession(sessionId, { stopActivity: true })
      else await ctx.workspaceRegistry.unarchiveSession(sessionId)
      return [...ctx.workspaceRegistry.archivedSessionIds]
    },
    l08LiveIds: () => ctx.agents.list().map((agent) => agent.id ?? agent.session?.id).filter(Boolean).sort(),
    l08Live: ({ sessionId }) => ctx.agents.get(sessionId) !== undefined,
    l08SessionIdsOnDisk: () => allSessionIds(),
    l08SessionDirs: ({ sessionId }) => sessionDirs(sessionId),
    l08HideSession: ({ sessionId, hide = true }) => hideSession(sessionId, hide),
    l08CorruptSession: ({ sessionId }) => corruptSession(sessionId),
    async l08Enqueue({ taskId, events } = {}) {
      try {
        const row = await openBoard()
        await row.instance.boardQueue.enqueueForTask(taskId, events)
        return { ok: true }
      } catch (error) { return { ok: false, error: failureOf(error) } }
    },
    async l08QueueState() {
      const texts = await queueFiles()
      const parsed = texts.length ? (() => { try { return JSON.parse(texts[0]) } catch { return null } })() : null
      const s = parsed?.global ?? null
      return {
        files: texts.length,
        state: s && { nextSeq: s.nextSeq, pending: s.pending ?? [], settled: s.settled ?? [], terminal: s.terminal ?? [], awaitingRequests: s.awaitingRequests ?? [] },
      }
    },
    l08SpyInstall: installSpy,
    l08SpyMark: () => state.spies?.calls.length ?? 0,
    l08SpyCalls: ({ from = 0 } = {}) => (state.spies?.calls ?? []).slice(from),
    l08Fault({ target, mode = null } = {}) {
      if (mode === null || mode === undefined) delete state.faults[target]
      else state.faults[target] = mode
      return { faults: clone(state.faults) }
    },
    l08ScheduleSpyInstall: installScheduleSpy,
    l08ScheduleMark: () => state.scheduleCalls.length,
    l08ScheduleCalls: ({ from = 0 } = {}) => state.scheduleCalls.slice(from),
    async l08ScheduleCatalog() {
      const service = ctx.get('schedule')
      if (!service) return null
      return clone(await service.catalog())
    },
    async l08OwnCall({ sessionId, name, args = {} } = {}) {
      const agent = await world.agentOf(sessionId)
      const batch = await agent.ctx.tools.execute({
        agent, signal: new AbortController().signal,
        calls: [{ type: 'tool-call', id: randomUUID(), name, arguments: JSON.stringify(args) }],
      })
      const [{ result }] = batch.results
      const text = textOf(result.content)
      let value = null
      try { value = JSON.parse(text) } catch { value = null }
      return { isError: Boolean(result.isError), text, value }
    },
    async l08UserMessages({ sessionId }) {
      const events = await world.logEvents(sessionId)
      return events.filter((event) => event.type === 'user/message').map((event) => ({
        id: event.data?.id ?? null,
        source: event.data?.source ?? null,
        content: clone(event.data?.content ?? null),
        text: textOf(event.data?.content),
      }))
    },
    /** The owner's words through DSH's own page channel: DSH opens a session that is not live. */
    async l08OwnerSays({ sessionId, text }) { await ctx.sessionController.prompt({ sessionId, requestId: randomUUID(), mode: 'queue', content: [{ type: 'text', text }] }, new AbortController().signal); return true },
    /** DSH's own copy of the session (opened by l08OwnerSays) is closed and, spoken to again, opened anew: another live copy under the same id. */
    async l08ReplaceLive({ sessionId, text }) {
      const old = ctx.agents.get(sessionId)
      const gone = state.resumed.get(sessionId).dispose()
      model.holds?.get(sessionId)?.()
      model.holds?.delete(sessionId)
      await gone
      await ctx.sessionController.prompt({ sessionId, requestId: randomUUID(), mode: 'queue', content: [{ type: 'text', text }] }, new AbortController().signal)
      return ctx.agents.get(sessionId) !== undefined && ctx.agents.get(sessionId) !== old
    },
    /** DSH closes its own copy of the session (opened by l08OwnerSays), whose teardown takes `ms`; answers at once, l08Closed when it is gone. */
    l08SlowClose({ sessionId, ms }) {
      ctx.agents.get(sessionId).ctx.effect(() => () => new Promise((resolve) => setTimeout(resolve, ms)), 'fbtest: a slow teardown')
      state.closing = state.resumed.get(sessionId).dispose()
      return true
    },
    async l08Closed({ sessionId }) { await state.closing; return ctx.agents.get(sessionId) === undefined },
    /** A live session of DSH under `sessionId` that is no task's (another folder, no brief), which the board's card names as its own. */
    async l08ForeignLive({ taskId, sessionId }) {
      const { agent } = await ctx.agents.create({ sessionId, meta: { cwd: home() } })
      state.rows.set(taskId, { taskSessionId: sessionId, generation: L08_CORE.generation.first, open: false, closing: false })
      return agent.id
    },
    l08HoldNextModel({ sessionId, at = 1 } = {}) {
      (model.holdNth ??= new Map()).set(sessionId, { at, seen: 0 })
      return true
    },
    l08AgentInput({ sessionId, marker, how = 'inject', sourceKind = 'user' } = {}) {
      const agent = ctx.agents.get(sessionId)
      if (!agent) return { live: false, invoked: false }
      try {
        agent[how](createUserMessage({ content: [{ type: 'text', text: marker }], source: { kind: sourceKind } }))
        return { live: true, invoked: true, how }
      } catch (error) { return { live: true, invoked: false, how, error: failureOf(error) } }
    },
    l08Flush({ sessionId } = {}) {
      const agent = ctx.agents.get(sessionId)
      if (!agent) return false
      return ctx.sessions.flush(agent.session)
    },
    async l08CardCall({ sessionId, name = 'ask_user', args } = {}) {
      const agent = await world.agentOf(sessionId)
      const definition = agent.ctx.tools.get(name, agent)
      if (!definition) return { resolved: false }
      try { return { resolved: true, threw: false, value: clone(await definition.execute(args, { agent, signal: new AbortController().signal })) } } catch (error) { return { resolved: true, threw: true, ...failureOf(error) } }
    },
  }
}
