/**
 * S04a world ops (child side of ../s04a-task-handoff-recovery.test.mjs): core's taskSessions.reserve/ensure through a
 * real traced board caller inside a booted DSH (real Agents, presets, session persistence and the scripted model),
 * plus a scriptable task-port stand-in registered through fishballInstance.taskPort.register. The port records each
 * bindTaskSession / briefAdmitted call (arguments, liveness, briefs in the log at bind, answers) and can answer as a
 * refusal, throw, reject, malformed value or hang, and can inject a later queued board record or a direct user input
 * into a task Session during a bind (the later instruction inserted during recovery). Facts are read only from DSH's
 * public surfaces: fishballInstance, ctx.agents, ctx.sessionPersistence, session logs and scripted model requests.
 */
import { importRuntime } from 'fishball-test-helpers/runtime'
import { until } from 'fishball-test-helpers/wait'
import { CORE_WORLD } from '../support/core-world-names.mjs'
import { loadCaller, rootContext } from './traced-receiver.mjs'
import { ops as coreOps } from '../support/core-world-ext.mjs'
export { prepare, ready } from '../support/core-world-ext.mjs'

export const S04A_WORLD = Object.freeze({
  board: 'fishball-taskboard',
  instance: CORE_WORLD.services.instance,
  briefKind: 'fishball-task-brief', briefPrefix: 'fb_brief_', userMessage: 'user/message', runtimeKind: 'runtime-context',
  userKind: 'user', idle: 'idle', preset: 'fishball-task',
  budget: Object.freeze({ ms: 25_000, pollMs: 25 }),
})
const W = S04A_WORLD
const clone = (value) => (value === undefined ? null : JSON.parse(JSON.stringify(value)))

export function ops(input) {
  const { ctx, model, world } = input
  const base = coreOps(input)
  const pending = new Map()
  const callers = new Map()
  /** The traced board caller (named fishball-taskboard), its queue opened and its source view set so the driver can present/settle. */
  async function boardCaller() {
    if (!callers.has(W.board)) {
      const caller = await loadCaller(await rootContext(ctx), W.board)
      await caller.instance.boardQueue.open()
      caller.instance.boardQueue.setSource({
        isCurrent: () => true,
        isObsolete: () => false,
        present: (record) => [{ type: 'text', text: String(record?.summary ?? ('fbtest s04a record ' + (record?.key ?? ''))) }],
        settle: async () => {},
      })
      callers.set(W.board, caller)
    }
    return callers.get(W.board).instance
  }
  const port = {
    kind: 'none', code: null, field: undefined, value: undefined, hangTask: null,
    later: null, laterTask: null, direct: null, directTask: null,
    calls: [], briefAdmittedCalls: [], bindings: new Map(), hookErrors: [], seq: 0,
    withdraw: null, briefAdmittedMode: { ok: true, settled: true },
  }
  const briefsIn = async (sessionId) => {
    try {
      const events = await world.logEvents(sessionId)
      return events.filter((event) => event.type === W.userMessage && event.data?.source?.kind === W.briefKind).length
    } catch { return null }
  }
  const lookups = {
    taskSessionIdFor(taskId) { for (const [id, sessionId] of port.bindings) if (id === taskId) return sessionId; return null },
    taskIdForSession(sessionId) { for (const [taskId, id] of port.bindings) if (id === sessionId) return taskId; return null },
    taskStanding(taskId) {
      const taskSessionId = port.bindings.get(taskId) ?? null
      return { taskSessionId, generation: 1, open: true }
    },
  }
  async function bindTaskSession(args) {
    const call = {
      args: clone(args), argCount: arguments.length, seq: ++port.seq, kind: port.kind,
      taskId: args?.taskId ?? null, live: ctx.agents.get(args?.taskSessionId) !== undefined,
      briefsAtBind: null, result: null, laterQueued: false, directSteered: false, hookError: null,
    }
    port.calls.push(call)
    if (port.kind === 'throws') { call.result = 'throws'; throw new Error('fbtest s04a bindTaskSession threw') }
    if (port.kind === 'rejects') { call.result = 'rejects'; return Promise.reject(new Error('fbtest s04a bindTaskSession rejected')) }
    if (port.kind === 'refuse') { call.result = { ok: false, code: port.code, ...(port.field === undefined ? {} : { field: port.field }) }; return call.result }
    if (port.kind === 'malformed') { call.result = clone(port.value); return port.value }
    if (port.kind === 'hang' || port.hangTask === args?.taskId) { call.result = 'hung'; return new Promise(() => {}) }
    call.briefsAtBind = await briefsIn(args?.taskSessionId)
    port.bindings.set(args.taskId, args.taskSessionId)
    try {
      if (port.later && (port.laterTask === null || port.laterTask === args.taskId)) {
        const board = await boardCaller()
        const event = {
          source: W.board, key: port.later.key, wake: true,
          summary: 'fbtest s04a later instruction ' + port.later.marker, payloadRef: { key: port.later.key, marker: port.later.marker },
        }
        call.laterEvent = clone(event)
        await board.boardQueue.enqueueForTask(args.taskId, event)
        call.laterQueued = true
      }
      if (port.direct && (port.directTask === null || port.directTask === args.taskId)) {
        const agent = ctx.agents.get(args.taskSessionId) ?? await world.agentOf(args.taskSessionId)
        const { createUserMessage } = await importRuntime(CORE_WORLD.llm)
        call.directLive = Boolean(agent)
        agent.steer(createUserMessage({
          content: [{ type: 'text', text: 'fbtest s04a direct instruction ' + port.direct.marker }], source: { kind: W.userKind },
        }))
        call.directSteered = true
      }
    } catch (error) {
      call.hookError = { message: String(error?.message ?? error), code: error?.code ?? null }
      port.hookErrors.push(call.hookError)
    }
    call.result = { ok: true, revision: port.bindings.size }
    return call.result
  }
  function briefAdmitted(args) {
    const call = { args: clone(args), argCount: arguments.length, seq: ++port.seq, at: Date.now(), answer: null }
    port.briefAdmittedCalls.push(call)
    const answer = { ...port.briefAdmittedMode }
    call.answer = clone(answer)
    return Promise.resolve(answer)
  }
  const portObject = () => ({
    ...lookups,
    check: async () => ({ ok: true }),
    attach: async () => ({ ok: true, bindingId: 'b-fbtest-s04a' }),
    workSession: async () => ({ ok: true, bindingId: 'b-fbtest-s04a', stepId: null }),
    workOwner: () => null,
    taskTitle: () => null,
    bindTaskSession,
    briefAdmitted,
  })
  return {
    ...base,
    /** Configure and register the task-port stand-in (kind none withdraws it). */
    async s04aPort({ kind = 'ok', code = null, field, value, hangTask = null, later = null, laterTask = null, direct = null, directTask = null, briefAdmitted = null }) {
      if (kind === 'none') {
        port.kind = 'none'
        port.withdraw?.()
        port.withdraw = null
        return { ok: true }
      }
      Object.assign(port, { kind, code, field, value, hangTask, later, laterTask, direct, directTask })
      if (briefAdmitted) Object.assign(port.briefAdmittedMode, briefAdmitted)
      if (!port.withdraw) {
        try { port.withdraw = ctx.get(W.instance).taskPort.register(portObject()) } catch (error) {
          return { ok: false, error: { message: String(error?.message ?? error), code: error?.code ?? null } }
        }
      }
      return { ok: true }
    },
    s04aPortState: () => ({
      calls: clone(port.calls), briefAdmittedCalls: clone(port.briefAdmittedCalls), bindings: Object.fromEntries(port.bindings),
      hookErrors: clone(port.hookErrors), kind: port.kind,
    }),
    /** taskSessions.reserve({requestId, position}) through the traced board caller: records sync/thenable outcomes. */
    async s04aReserve({ requestId, position, caller: pluginId = W.board }) {
      try {
        let instance
        if (pluginId === W.board) instance = await boardCaller()
        else {
          if (!callers.has(pluginId)) callers.set(pluginId, await loadCaller(await rootContext(ctx), pluginId))
          instance = callers.get(pluginId).instance
        }
        const sessions = instance.taskSessions
        if (typeof sessions?.reserve !== 'function') return { status: 'rejected', code: 'NO_RESERVE', message: 'taskSessions.reserve is not a function' }
        const value = sessions.reserve({ requestId, position })
        return { status: 'fulfilled', thenable: typeof value?.then === 'function', value: clone(value) }
      } catch (error) { return { status: 'rejected', code: error?.code ?? null, name: error?.name ?? null, message: String(error?.message ?? error) } }
    },
    /** taskSessions.ensure(request) through the traced board caller; answers the settled outcome. */
    async s04aEnsure({ caller: pluginId = W.board, request }) {
      try {
        const instance = pluginId === W.board ? await boardCaller() : (callers.get(pluginId) ?? await loadCaller(await rootContext(ctx), pluginId))
        const sessions = (instance.instance ?? instance).taskSessions ?? instance.taskSessions
        if (typeof sessions?.ensure !== 'function') return { status: 'rejected', code: 'NO_ENSURE', message: 'taskSessions.ensure is not a function' }
        const value = await sessions.ensure(request)
        return { status: 'fulfilled', value: clone(value) }
      } catch (error) { return { status: 'rejected', code: error?.code ?? null, name: error?.name ?? null, message: String(error?.message ?? error) } }
    },
    /** Start an ensure without awaiting it (a process that will be killed mid-bind; settle later with s04aSettled). */
    async s04aEnsureStart({ key, request }) {
      const instance = await boardCaller()
      if (typeof instance.taskSessions?.ensure !== 'function') return { started: false, code: 'NO_ENSURE' }
      const run = Promise.resolve().then(() => instance.taskSessions.ensure(request)).then(
        (value) => ({ status: 'fulfilled', value: clone(value) }),
        (error) => ({ status: 'rejected', code: error?.code ?? null, message: String(error?.message ?? error) }),
      )
      pending.set(key, run)
      return { started: true }
    },
    async s04aSettled({ key }) { const out = await pending.get(key); pending.delete(key); return out },
    s04aRequestCount: () => model.requests.length,
    async s04aAgents() { return ctx.agents.list().map((agent) => ({ id: agent.id, status: agent.status })) },
    async s04aSessions() {
      const list = await ctx.sessionPersistence.list()
      return list.map((snapshot) => ({
        id: snapshot.header?.id ?? null, agentPreset: snapshot.header?.agentPreset ?? null, cwd: snapshot.header?.cwd ?? null,
        hasParent: Object.hasOwn(snapshot.header ?? {}, 'parentSession'),
      }))
    },
    async s04aIdle({ sessionId, ms = W.budget.ms }) {
      const agent = ctx.agents.get(sessionId) ?? await world.agentOf(sessionId)
      return Boolean(await until(() => agent.status === W.idle, ms, W.budget.pollMs))
    },
  }
}
