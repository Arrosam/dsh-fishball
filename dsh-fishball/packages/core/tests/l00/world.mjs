/**
 * L00 world ops (child side of ../l00-closing-admission.test.mjs): a booted DSH with core and its REAL storage, wake
 * queue, driver, recipients, task Sessions, Agents, scheduler and workspace archive registry. The board is a stand-in
 * port whose taskStanding rows are mutable prerequisite state (generation, open, binding); the DSH archive set is DSH's
 * own workspaceRegistry. Every delivery/injection below is the product's real entry:
 * - task Sessions are created by the traced board producer's taskSessions.create({taskId, brief});
 * - board/work events, results and old-generation queued inputs enter through the board producer's real
 *   boardQueue.enqueueForTask(taskId, events);
 * - a native schedule is created by the task's own own_schedule_create call and fires on DSH's timer;
 * - a late card answer is answered through the owner's real HTTP routes;
 * - raw recovery attempts call DSH's own agents.resume, sessionController.resolveAgent (then an auto-resume-style
 *   followup) and a live Agent's followup/steer/inject;
 * - an item sitting in the next-turn inbox is inserted into the live busy Agent's inbox before the close.
 * Nothing here fakes admission, delivery, the scheduler or the Agents.
 */
import fs from 'node:fs'
import path from 'node:path'
import { randomUUID } from 'node:crypto'
import { importRuntime } from 'fishball-test-helpers/runtime'
import { until } from 'fishball-test-helpers/wait'
import { CORE_WORLD } from '../support/core-world-names.mjs'
import { ops as coreOps } from '../support/core-world-ext.mjs'
import { loadCaller, rootContext } from '../manager/traced-receiver.mjs'
import { L00 } from './names.mjs'
export { prepare, ready } from '../support/core-world-ext.mjs'

const D = L00.dsh
const { createUserMessage } = await importRuntime(CORE_WORLD.llm)
const clone = (value) => (value === undefined || value === null ? null : JSON.parse(JSON.stringify(value)))
const failureOf = (error) => ({ name: error?.name ?? null, code: error?.code ?? null, message: String(error?.message ?? error).slice(0, 400) })
const textOf = (content) => (Array.isArray(content) ? content.map((b) => b?.text ?? '').join('\n') : String(content ?? ''))
const parse = (text) => { try { return JSON.parse(text) } catch { return null } }
const messageView = (m) => ({ id: m.id ?? null, role: m.role ?? null, source: m.source ?? null, text: textOf(m.content) })
const VIEW = Object.freeze({
  isCurrent: () => true, isObsolete: () => false,
  present: (record) => [{ type: 'text', text: String(record?.summary ?? '') }],
  settle: async () => {},
})

export function ops(input) {
  const { ctx, world, model } = input
  const instance = () => ctx.get(CORE_WORLD.services.instance)
  const state = { port: null, rows: new Map(), board: null, opened: false, handles: new Map(), resume: new Map(), contextText: new Map(), contextDisposers: new Map() }

  /** The mutable stand-in board port: preset prerequisite state, never an admission decision. */
  function registerPort() {
    if (state.port) return
    const port = {
      async check() { return { ok: true } },
      async attach() { return { ok: true, bindingId: 'fbtest-l00-binding' } },
      async bindTaskSession({ taskId, taskSessionId }) {
        const row = state.rows.get(taskId)
        state.rows.set(taskId, { taskSessionId, generation: row?.generation ?? L00.generation.first, open: row?.open ?? true, closing: row?.closing ?? false })
        return { ok: true, revision: state.rows.size }
      },
      taskSessionIdFor: (taskId) => state.rows.get(taskId)?.taskSessionId ?? null,
      taskIdForSession(sessionId) { for (const [taskId, row] of state.rows) if (row.taskSessionId === sessionId) return taskId; return null },
      taskStanding(taskId) {
        const row = state.rows.get(taskId)
        return row ? { taskSessionId: row.taskSessionId, generation: row.generation, open: row.open, closing: row.closing, ...(row.stopped === undefined ? {} : { stopped: row.stopped }) } : null
      },
      async workSession() { return { ok: false, code: 'WORK_SESSION_NOT_BOUND', field: 'sessionId' } },
      workOwner: () => null,
    }
    state.port = port
    state.withdrawPort = instance().taskPort.register(port)
  }

  const boardRow = async () => (state.board ??= await loadCaller(await rootContext(ctx), L00.board))
  async function openBoard() {
    const row = await boardRow()
    if (!state.opened) {
      await row.instance.boardQueue.open()
      row.instance.boardQueue.setSource(VIEW)
      state.opened = true
    }
    return row
  }

  async function createTask(taskId) {
    const row = await openBoard()
    const out = await row.instance.taskSessions.create({ taskId, brief: L00.brief(taskId) })
    state.handles.set(out.sessionId, out.handle)
    const ended = await until(async () => (await world.logEvents(out.sessionId)).some((e) => e.type === D.turnEnd), L00.budget.turnMs, L00.budget.pollMs)
    if (!ended) throw new Error('the brief turn of ' + out.sessionId + ' did not end')
    await world.whenIdle(out.handle.agent)
    return out.sessionId
  }

  async function queueFiles() {
    const home = ctx.profileContext.home
    const files = await Array.fromAsync(fs.promises.glob(L00.queueGlob, { cwd: home }))
    return files.map((file) => fs.readFileSync(path.join(home, file), D.encoding))
  }

  const autoResumeMessage = (text) => createUserMessage({ content: [{ type: 'text', text }], source: { kind: D.autoResumeSource } })

  return {
    ...coreOps(input),
    /** Main's id and one task Session per taskId (brief turn ended, idle), bound through the mutable port. */
    async setup({ taskIds }) {
      const { id: mainId } = await baseEnsure()
      registerPort()
      await openBoard()
      const tasks = {}
      for (const taskId of taskIds) tasks[taskId] = await createTask(taskId)
      return { mainId, tasks }
    },
    /** Preset board standing change: open and/or generation (and optionally the Session). */
    l00SetStanding({ taskId, open, generation, closing, taskSessionId, stopped }) {
      const row = state.rows.get(taskId)
      if (!row) throw new Error('no standing row for ' + taskId)
      if (open !== undefined) row.open = open
      if (generation !== undefined) row.generation = generation
      if (closing !== undefined) row.closing = closing
      if (stopped !== undefined) row.stopped = stopped
      if (taskSessionId !== undefined) row.taskSessionId = taskSessionId
      return clone(portStanding(taskId))
    },
    /** The board publishes a change of its view, as after any committed write (a resume). */
    async l00Changed() { (await openBoard()).instance.boardQueue.setSource(VIEW); return true },
    l00Standing: ({ taskId }) => clone(portStanding(taskId)),
    /** Register the stand-in port and preset one already-persisted task binding/standing (a restart's board state). */
    l00RegisterPort({ taskId, sessionId, generation = L00.generation.first, open = true, closing = false }) {
      registerPort()
      state.rows.set(taskId, { taskSessionId: sessionId, generation, open, closing })
      return clone(portStanding(taskId))
    },
    /** Insert a message into the live task Agent's inbox without waking it (an idle parked schedule notice/restored item). */
    l00Inject({ sessionId, marker, sourceKind = 'schedule' }) {
      const agent = ctx.agents.get(sessionId)
      if (!agent) return { live: false, injected: false }
      try {
        agent.inject(createUserMessage({ content: [{ type: 'text', text: marker }], source: { kind: sourceKind } }))
        return { live: true, injected: true }
      } catch (error) { return { live: true, injected: false, error: failureOf(error) } }
    },
    /** Flush a live Session's durable log (so a parked inbox splice is persisted for a later resume). */
    async l00Flush({ sessionId }) {
      const agent = ctx.agents.get(sessionId)
      if (!agent) return false
      return ctx.sessions.flush(agent.session)
    },
    /** Register a dynamic runtime-context contribution in the session's Agent scope (DSH systemPrompt.context). */
    l00ContextRegister({ sessionId, marker }) {
      const agent = ctx.agents.get(sessionId)
      if (!agent) return { live: false, registered: false }
      const service = agent.ctx.get?.('systemPrompt') ?? ctx.get('systemPrompt')
      if (!service || typeof service.context !== 'function') return { live: true, registered: false }
      state.contextText.set(sessionId, marker)
      const dispose = service.context({
        name: 'fbtest:l00-runtime', order: 9_000, interpolate: false, required: false,
        text: () => 'runtime context ' + (state.contextText.get(sessionId) ?? ''),
      })
      state.contextDisposers.set(sessionId, dispose)
      return { live: true, registered: true }
    },
    /** Change the dynamic runtime-context text so the next step's DSH pre-step inserts a new snapshot. */
    l00ContextSet({ sessionId, marker }) {
      state.contextText.set(sessionId, marker)
      return true
    },
    /** Insert a DSH runtime-context message for the current turn's continuation inbox (no wake). */
    l00InjectRuntime({ sessionId, marker }) {
      const agent = ctx.agents.get(sessionId)
      if (!agent) return { live: false, injected: false }
      try {
        agent.inject(createUserMessage({
          content: [{ type: 'text', text: marker }],
          source: { kind: 'runtime-context', form: 'snapshot', sections: [{ name: 'fbtest:l00-runtime', text: marker }] },
        }))
        return { live: true, injected: true }
      } catch (error) { return { live: true, injected: false, error: failureOf(error) } }
    },
    /** The board producer's L00 taskSessions.withdrawInput(taskId) (a whole-task close suspends pending inbox input). */
    async l00WithdrawInput({ taskId }) {
      try {
        const row = await boardRow()
        const member = row.instance.taskSessions?.withdrawInput
        if (typeof member !== 'function') return { missing: true }
        return { value: member.call(row.instance.taskSessions, taskId) }
      } catch (error) { return { error: failureOf(error) } }
    },
    /** The board producer's L00 taskSessions.restoreInput(taskId, restore) (resume or discard the suspended stash). */
    async l00RestoreInput({ taskId, restore }) {
      try {
        const row = await boardRow()
        const member = row.instance.taskSessions?.restoreInput
        if (typeof member !== 'function') return { missing: true }
        return { value: member.call(row.instance.taskSessions, taskId, restore) }
      } catch (error) { return { error: failureOf(error) } }
    },
    /** DSH's workspace archive set, and archiving/unarchiving one Session through DSH's registry. */
    l00Archived: () => [...ctx.workspaceRegistry.archivedSessionIds],
    async l00Archive({ sessionId, archived }) {
      if (archived) await ctx.workspaceRegistry.archiveSession(sessionId, { stopActivity: true })
      else await ctx.workspaceRegistry.unarchiveSession(sessionId)
      return [...ctx.workspaceRegistry.archivedSessionIds]
    },
    /** Dispose the task Session's creation handle (its Agent leaves the registry; the durable Session stays for resume). */
    async l00Dispose({ sessionId }) {
      const handle = state.handles.get(sessionId)
      if (!handle) return { disposed: false, live: Boolean(ctx.agents.get(sessionId)) }
      await handle.dispose()
      state.handles.delete(sessionId)
      await until(() => !ctx.agents.get(sessionId), L00.budget.deliverMs, L00.budget.pollMs)
      return { disposed: true, live: Boolean(ctx.agents.get(sessionId)) }
    },
    async l00DisposeToken({ token }) {
      const handle = state.resume.get(token)
      state.resume.delete(token)
      if (!handle) return { disposed: false }
      await handle.dispose?.()
      return { disposed: true }
    },
    l00Live: ({ sessionId }) => Boolean(ctx.agents.get(sessionId)),
    /** The board producer's real task-lane entry: enqueueForTask(taskId, events). */
    async l00Enqueue({ taskId, events }) {
      try {
        const row = await openBoard()
        await row.instance.boardQueue.enqueueForTask(taskId, events)
        return { ok: true }
      } catch (error) { return { ok: false, error: failureOf(error) } }
    },
    /** One own_schedule_create call by sessionId's own Agent on DSH's step-less native tool entry. */
    async l00OwnCreate({ sessionId, args }) {
      const agent = await world.agentOf(sessionId)
      const batch = await agent.ctx.tools.execute({
        agent, signal: new AbortController().signal,
        calls: [{ type: L00.callType, id: randomUUID(), name: L00.createTool, arguments: JSON.stringify(args) }],
      })
      const [{ result }] = batch.results
      const text = textOf(result.content)
      return { isError: Boolean(result.isError), text, value: parse(text) }
    },
    l00ScheduleView: ({ id }) => clone(ctx.get(L00.scheduleService).view({ id })),
    /** One call of a card tool by sessionId's own definition (files a task card). */
    async l00CardCall({ sessionId, name = L00.askTool, args }) {
      const agent = await world.agentOf(sessionId)
      const definition = agent.ctx.tools.get(name, agent)
      if (!definition) return { resolved: false }
      try { return { resolved: true, threw: false, value: clone(await definition.execute(args, { agent, signal: new AbortController().signal })) } } catch (error) {
        return { resolved: true, threw: true, ...failureOf(error) }
      }
    },
    /** Per-Session observation: live, status, model request count, inbox lists (not activating a Session). */
    l00Observe({ sessionIds }) {
      return sessionIds.map((sessionId) => {
        const agent = ctx.agents.get(sessionId)
        const requests = model.requests.filter((r) => r.sessionId === sessionId).length
        if (!agent) return { sessionId, live: false, status: null, requests, nextTurn: [], nextStep: [] }
        return {
          sessionId, live: true, status: agent.status, requests,
          nextTurn: (agent.inbox?.nextTurn ?? []).map(messageView),
          nextStep: (agent.inbox?.nextStep ?? []).map(messageView),
        }
      })
    },
    async l00Timeline({ sessionId, marks = [] }) {
      const events = await world.logEvents(sessionId)
      return events.flatMap((e) => {
        if (e.type === D.turnStart || e.type === D.turnEnd) return [{ type: e.type, id: e.type === D.turnEnd ? (e.data?.reason?.kind ?? null) : null }]
        if (e.type !== D.userMessage) return []
        const text = textOf(e.data?.content)
        return [{ type: e.type, id: e.data?.id ?? null, source: e.data?.source ?? null, text, marks: marks.filter((m) => text.includes(m) || JSON.stringify(e.data?.source ?? {}).includes(m)) }]
      })
    },
    async l00LogHolds({ sessionId, marks }) {
      const raw = JSON.stringify(await world.logEvents(sessionId))
      return Object.fromEntries(marks.map((m) => [m, raw.includes(m)]))
    },
    async l00QueueState({ marks = [] } = {}) {
      const texts = await queueFiles()
      const joined = texts.join('\n')
      const snapshot = texts.length ? parse(texts[0]) : null
      const s = snapshot?.global ?? null
      return {
        files: texts.length,
        state: s && { nextSeq: s.nextSeq, pending: s.pending, settled: s.settled, terminal: s.terminal, awaitingRequests: s.awaitingRequests },
        holds: Object.fromEntries(marks.map((m) => [m, joined.includes(m)])),
      }
    },
    /** Raw input on the live task Agent: followup, steer or inject (a direct owner/auto-resume style message). */
    l00AgentInput({ sessionId, marker, how = 'followup' }) {
      const agent = ctx.agents.get(sessionId)
      if (!agent) return { live: false, invoked: false }
      try {
        agent[how](createUserMessage({ content: [{ type: 'text', text: marker }], source: { kind: D.ownerSource } }))
        return { live: true, invoked: true, how, ok: true }
      } catch (error) { return { live: true, invoked: false, how, error: failureOf(error) } }
    },
    /**
     * DSH's raw agents.resume({resumeSessionId}) (the same call session-auto-resume ultimately makes), followed by a
     * session-auto-resume-style continuation followup when it produced an Agent. A created handle is kept under token
     * so the case can observe before disposing it.
     */
    async l00AgentsResume({ sessionId, continuation, token }) {
      const run = async () => {
        try {
          const handle = await ctx.agents.resume({ resumeSessionId: sessionId })
          state.resume.set(token, handle)
          const outcome = { ok: true, hasAgent: Boolean(handle?.agent) }
          let followup = null
          if (handle?.agent && continuation) {
            try { handle.agent.followup(autoResumeMessage(continuation)); followup = { ok: true } } catch (error) { followup = { ok: false, error: failureOf(error) } }
          }
          return { outcome, followup }
        } catch (error) { return { outcome: { ok: false, error: failureOf(error) }, followup: null } }
      }
      return typeof ctx.agents.withoutInitiator === 'function' ? ctx.agents.withoutInitiator(run) : run()
    },
    /** DSH sessionController.resolveAgent(sessionId) (cold activation), followed by an auto-resume-style followup. */
    async l00ResolveAgent({ sessionId, continuation }) {
      const run = async () => {
        try {
          const result = await ctx.sessionController.resolveAgent(sessionId)
          if (result && 'error' in result) return { outcome: { ok: false, error: failureOf(result.error) }, followup: null }
          const agent = result?.agent
          let followup = null
          if (agent && continuation) {
            try { agent.followup(autoResumeMessage(continuation)); followup = { ok: true } } catch (error) { followup = { ok: false, error: failureOf(error) } }
          }
          return { outcome: { ok: true, hasAgent: Boolean(agent) }, followup }
        } catch (error) { return { outcome: { ok: false, error: failureOf(error) }, followup: null } }
      }
      return typeof ctx.agents.withoutInitiator === 'function' ? ctx.agents.withoutInitiator(run) : run()
    },
  }

  function portStanding(taskId) {
    const row = state.rows.get(taskId)
    return row ? { taskSessionId: row.taskSessionId, generation: row.generation, open: row.open, closing: row.closing, ...(row.stopped === undefined ? {} : { stopped: row.stopped }) } : null
  }
  async function baseEnsure() { return coreOps(input).ensure() }
}
