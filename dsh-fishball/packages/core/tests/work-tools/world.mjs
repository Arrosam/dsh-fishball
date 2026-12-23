/**
 * W01 world ops (child side of ../work-tools.test.mjs): a task scope's work-session tools mounted through
 * `fishballInstance.taskTools.mountWork(agent.ctx.tools)` in each session's own Agent scope, the board
 * stand-in core holds (one port registered through `fishballInstance.taskPort.register`), and the two
 * execution paths of a call: DSH's native `agent.ctx.tools.execute`, and the resolved definition's own
 * `execute(args, exec)`.
 *
 * The port is the preset board state, never core's behaviour: it keeps the task-session bindings
 * (taskIdForSession, S02's guard reads them) and a table of work bindings that `attach` adds and the
 * harness's `detach` ends (the board's detach). Its `workSession` restates the board's answer from the
 * W01 requirement (board port, item 4), so core's own part, what it asks and whether it calls the connector,
 * is what the parent observes. Every port call is logged in order with its arguments and time; the parent
 * compares those with the fake connector's own call log (connector calls are counted in the parent, on the
 * fake target, never here).
 */
import { CORE_WORLD } from '../support/core-world-names.mjs'
import { ops as coreOps } from '../support/core-world-ext.mjs'
import { WORK_WORLD } from './names.mjs'
export { prepare, ready } from '../support/core-world-ext.mjs'
export { WORK_WORLD }

const W = WORK_WORLD
/** The board's refusal words (requirement item 4; core's contracts TASK_WORK is checked against them in the parent). */
const NOT_BOUND = 'WORK_SESSION_NOT_BOUND'
const FIELD = Object.freeze({ sessionId: 'sessionId', stepId: 'stepId' })

const textOf = (content) => (Array.isArray(content) ? content.map((b) => b?.text ?? '').join('\n') : null)
const parsed = (text) => { try { return JSON.parse(text) } catch { return text } }
const clone = (value) => (value === undefined ? undefined : JSON.parse(JSON.stringify(value)))

export function ops(input) {
  const { ctx, world, model } = input
  const instance = () => ctx.get(CORE_WORLD.services.instance)
  const state = {
    log: [], sessions: new Map(), work: [], mounts: new Map(), withdraw: null, port: null,
    script: { check: [], attach: [], work: undefined }, hold: null, bindings: 0,
  }
  const record = (method, args) => state.log.push({ method, args: clone(args) ?? null, at: Date.now() })

  /**
   * The board's work-binding answer, as the requirement states it (board port, item 4, with the owner's N3 step rule of
   * 2026-12-18): a step-bound binding needs exactly its stepId (absent, null or another is a stepId refusal); a binding
   * without a step accepts stepId absent or null and refuses any string.
   */
  function workAnswer(args) {
    const { taskId, stepId, targetId, endpointEpoch, sessionId } = args
    const binding = state.work.find((b) => b.active && b.taskId === taskId && b.targetId === targetId && b.endpointEpoch === endpointEpoch && b.sessionId === sessionId)
    if (!binding) return { ok: false, code: NOT_BOUND, field: FIELD.sessionId }
    const given = stepId === undefined ? null : stepId
    if (given !== binding.stepId) return { ok: false, code: NOT_BOUND, field: FIELD.stepId }
    return { ok: true, bindingId: binding.bindingId, stepId: binding.stepId }
  }

  function makePort(kind) {
    const port = {
      async check(args) { record(W.method.check, args); return state.script.check.shift() ?? { ok: true } },
      async attach(args) {
        record(W.method.attach, args)
        const refusal = state.script.attach.shift()
        if (refusal) return refusal
        const bindingId = W.bindingPrefix + ++state.bindings
        state.work.push({ bindingId, taskId: args.taskId, stepId: args.stepId ?? null, targetId: args.targetId, endpointEpoch: args.endpointEpoch, sessionId: args.sessionId, active: true })
        return { ok: true, bindingId }
      },
      async bindTaskSession({ taskId, taskSessionId }) { state.sessions.set(taskId, taskSessionId); return { ok: true, revision: state.sessions.size } },
      taskSessionIdFor(taskId) { return state.sessions.get(taskId) ?? null },
      taskIdForSession(sessionId) {
        record(W.method.lookup, sessionId)
        for (const [taskId, owner] of state.sessions) if (owner === sessionId) return taskId
        return null
      },
    }
    if (kind === W.port.noWork) return port
    port.workOwner = ({ targetId, endpointEpoch, sessionId } = {}) => {
      const b = state.work.find((x) => x.active && x.targetId === targetId && x.endpointEpoch === endpointEpoch && x.sessionId === sessionId)
      return b ? { taskId: b.taskId, stepId: b.stepId, bindingId: b.bindingId } : null
    }
    port.workSession = (args) => {
      record(W.method.workSession, args)
      if (kind === W.port.throws) throw new Error(W.portFailure)
      if (kind === W.port.rejects) return Promise.reject(new Error(W.portFailure))
      if (kind === W.port.scripted) return Promise.resolve(state.script.work)
      if (kind === W.port.hold) return state.hold.promise.then(() => workAnswer(args))
      return Promise.resolve(workAnswer(args))
    }
    return port
  }

  async function execOf(kind, agent, otherSessionId) {
    if (kind === W.exec.other) return { agent: await world.agentOf(otherSessionId), signal: new AbortController().signal }
    return { agent, signal: new AbortController().signal }
  }
  const names = (agent) => agent.ctx.tools.getAll(agent).map((t) => t.name)

  return {
    ...coreOps(input),
    surface: () => ({ mountWork: typeof instance()?.taskTools?.mountWork, register: typeof instance()?.taskTools?.register, taskPort: typeof instance()?.taskPort?.register }),
    /** Every tool name the session's Agent resolves now. */
    async toolNames({ sessionId }) { return names(await world.agentOf(sessionId)) },
    /** mountWork into the session's own Agent scope: the names before and after, and the disposer's type. */
    async mount({ sessionId }) {
      const agent = await world.agentOf(sessionId)
      const before = names(agent)
      try {
        const dispose = instance().taskTools.mountWork(agent.ctx.tools)
        if (typeof dispose === 'function') state.mounts.set(sessionId, dispose)
        return { ok: true, dispose: typeof dispose, before, after: names(agent) }
      } catch (error) { return { ok: false, error: world.errorInfo(error), before, after: names(agent) } }
    },
    async unmount({ sessionId }) {
      const dispose = state.mounts.get(sessionId)
      state.mounts.delete(sessionId)
      if (dispose) await dispose()
      return names(await world.agentOf(sessionId))
    },
    /** The named tools as DSH resolves them for the Agent (parameters, description). */
    async resolved({ sessionId, toolNames }) {
      const agent = await world.agentOf(sessionId)
      return Object.fromEntries(toolNames.map((name) => {
        const t = agent.ctx.tools.get(name, agent)
        return [name, t ? { parameters: t.parameters, description: t.description } : null]
      }))
    },
    /** The tools of the session's first model request in one turn (what the model is offered). */
    async declared({ sessionId }) {
      const before = model.requests.length
      await world.turn(sessionId)
      const first = model.requests.slice(before).find((r) => r.sessionId === sessionId)
      return first?.tools.map((t) => ({ name: t.name, parameters: t.parameters })) ?? []
    },
    /** Register the board stand-in of `kind` seeded with task-session bindings ({taskId: sessionId}). */
    async portRegister({ kind = W.port.full, sessions = {} }) {
      state.withdraw?.()
      const port = makePort(kind)
      for (const [taskId, taskSessionId] of Object.entries(sessions)) await port.bindTaskSession({ taskId, taskSessionId })
      try { state.withdraw = instance().taskPort.register(port) } catch (error) { return { ok: false, error: world.errorInfo(error) } }
      state.port = port
      return { ok: true }
    },
    portWithdraw() { state.withdraw?.(); state.withdraw = null; state.port = null; return true },
    /** One-shot answers: the next check / attach answers these (refusals); the scripted port's workSession answer. */
    script({ check = [], attach = [], work }) { state.script = { check: [...check], attach: [...attach], work }; return true },
    /** The scripted kind's answer may be undefined, which IPC cannot carry. */
    scriptUndefined() { state.script.work = undefined; return true },
    hold() { state.hold = Promise.withResolvers(); return true },
    release() { state.hold?.resolve(); return true },
    /** The board's detach of one work binding (ended, never active again). */
    detach({ bindingId }) { const b = state.work.find((x) => x.bindingId === bindingId); if (b) b.active = false; return Boolean(b) },
    /** A work binding added as the board holds it (e.g. on a target epoch the harness names). */
    seedWork({ binding }) { const bindingId = W.bindingPrefix + ++state.bindings; state.work.push({ stepId: null, active: true, ...binding, bindingId }); return bindingId },
    board: () => state.work.map((b) => ({ ...b })),
    portLog: () => state.log,
    clearLog() { state.log = []; return true },
    /** One call of tool `name` by `sessionId` on `via`. */
    async call({ sessionId, name, via, args, exec: execKind = W.exec.own, otherSessionId }) {
      const agent = await world.agentOf(sessionId)
      if (via === W.via.native) {
        const batch = await agent.ctx.tools.execute({
          agent, signal: new AbortController().signal,
          calls: [{ type: W.callType, id: crypto.randomUUID(), name, arguments: JSON.stringify(args) }],
        })
        const [{ result }] = batch.results
        const text = textOf(result.content)
        return { via, isError: Boolean(result.isError), info: result.error?.info ?? null, message: result.error?.message ?? null, value: parsed(text) }
      }
      const definition = agent.ctx.tools.get(name, agent)
      if (!definition) return { via, resolved: false }
      try {
        const value = await definition.execute(structuredClone(args), await execOf(execKind, agent, otherSessionId))
        return { via, resolved: true, threw: false, value }
      } catch (error) {
        return { via, resolved: true, threw: true, name: error?.name ?? null, code: error?.code ?? null, message: String(error?.message ?? error) }
      }
    },
  }
}
