/**
 * W02 world ops (child side of ../w02-stale-target.test.mjs). On top of the W01 world (../work-tools/world.mjs: the
 * work-session tools mounted through `fishballInstance.taskTools.mountWork(agent.ctx.tools)` and the two call paths),
 * this file registers its own board stand-in through `fishballInstance.taskPort.register` so that any of the port's
 * answers (check, attach, workSession) can be HELD until the parent releases it: the pause points of W02 (between core's
 * query and its dispatch, between the start's answer and the attach). It also creates task Sessions the way the board does
 * (`fishballInstance.taskSessions.create` by a traced `fishball-taskboard` row) for the wiring row.
 *
 * The stand-in is preset board state, never core's behaviour under test: it keeps the task-session bindings (S02's guard
 * reads them), a table of work bindings `attach` adds, and answers `workSession` from that table with the W01 rule (an
 * active binding of that task to exactly that worker on exactly that target epoch; no steps are used in W02). Every port
 * call is logged in order with its arguments and time; connector calls are counted in the parent on the fake targets.
 */
import { until } from 'fishball-test-helpers/wait'
import { CORE_WORLD } from '../support/core-world-names.mjs'
import { loadCaller, rootContext } from '../manager/traced-receiver.mjs'
import { ops as workOps } from '../work-tools/world.mjs'
import { W02_WORLD } from './names.mjs'
export { prepare, ready } from '../work-tools/world.mjs'

const W = W02_WORLD
const clone = (value) => (value === undefined ? null : JSON.parse(JSON.stringify(value)))
const failureOf = (error) => ({ name: error?.name ?? null, code: error?.code ?? null, message: String(error?.message ?? error) })

export function ops(input) {
  const { ctx, world } = input
  const base = workOps(input)
  const instance = () => ctx.get(CORE_WORLD.services.instance)
  const state = { log: [], sessions: new Map(), work: [], bindings: 0, withdraw: null, attachScript: [], gates: new Map(), waiting: new Map() }
  const record = (method, args) => state.log.push({ method, args: clone(args), at: Date.now() })

  /** While the parent holds `method`, a call waits here (after it was logged) until released. */
  async function gate(method) {
    const held = state.gates.get(method)
    if (!held) return
    state.waiting.set(method, (state.waiting.get(method) ?? 0) + 1)
    try { await held.promise } finally { state.waiting.set(method, state.waiting.get(method) - 1) }
  }
  function workAnswer({ taskId, targetId, endpointEpoch, sessionId }) {
    const binding = state.work.find((b) => b.active && b.taskId === taskId && b.targetId === targetId && b.endpointEpoch === endpointEpoch && b.sessionId === sessionId)
    return binding ? { ok: true, bindingId: binding.bindingId, stepId: null } : { ok: false, ...W.notBound }
  }
  const port = {
    async check(args) { record(W.method.check, args); await gate(W.method.check); return { ok: true } },
    async attach(args) {
      record(W.method.attach, args)
      await gate(W.method.attach)
      const refusal = state.attachScript.shift()
      if (refusal) return refusal
      const bindingId = W.bindingPrefix + ++state.bindings
      state.work.push({ bindingId, taskId: args.taskId, stepId: args.stepId ?? null, targetId: args.targetId, endpointEpoch: args.endpointEpoch, sessionId: args.sessionId, active: true })
      return { ok: true, bindingId }
    },
    async workSession(args) { record(W.method.workSession, args); await gate(W.method.workSession); return workAnswer(args) },
    async bindTaskSession({ taskId, taskSessionId }) { state.sessions.set(taskId, taskSessionId); return { ok: true, revision: state.sessions.size } },
    taskSessionIdFor(taskId) { return state.sessions.get(taskId) ?? null },
    taskIdForSession(sessionId) {
      record(W.method.lookup, sessionId)
      for (const [taskId, owner] of state.sessions) if (owner === sessionId) return taskId
      return null
    },
  }

  /** Task Sessions created by the board producer (handles kept for disposal). */
  const handles = new Map()
  let boardRow
  const board = async () => (boardRow ??= loadCaller(await rootContext(ctx), W.board))

  return {
    ...base,
    /** Registers this world's stand-in (seeded with {taskId: sessionId} task-session bindings); the W01 port is never registered. */
    async w02PortRegister({ sessions = {} }) {
      state.withdraw?.()
      for (const [taskId, taskSessionId] of Object.entries(sessions)) await port.bindTaskSession({ taskId, taskSessionId })
      try { state.withdraw = instance().taskPort.register(port) } catch (error) { return { ok: false, error: failureOf(error) } }
      return { ok: true }
    },
    /** The next attach answers these refusals, one each. */
    w02ScriptAttach({ refusals }) { state.attachScript = [...refusals]; return true },
    w02Hold({ method }) { state.gates.set(method, Promise.withResolvers()); return true },
    /** Calls of `method` waiting at the gate now. */
    w02Waiting: ({ method }) => state.waiting.get(method) ?? 0,
    w02Release({ method }) { const held = state.gates.get(method); state.gates.delete(method); held?.resolve(); return Boolean(held) },
    w02Log: () => state.log,
    w02ClearLog() { state.log = []; return true },
    w02Board: () => state.work.map((b) => ({ ...b })),
    /** A work binding as the board holds it (e.g. on an epoch the parent names). */
    w02Seed({ binding }) { const bindingId = W.bindingPrefix + ++state.bindings; state.work.push({ stepId: null, active: true, ...binding, bindingId }); return bindingId },
    /**
     * fishballInstance.taskSessions.create({taskId, brief}) by the traced board row (S04: core binds the new Session through
     * this world's port, then hands it the brief, which starts its first turn); waits until that turn ended and the Agent
     * is idle, so the case starts from a quiet task. Answers the session id or the failure.
     */
    async w02CreateTask({ taskId }) {
      try {
        const out = await (await board()).instance.taskSessions.create({ taskId, brief: W.brief(taskId) })
        handles.set(out.sessionId, out.handle)
        await until(async () => (await world.logEvents(out.sessionId)).some((e) => e.type === W.turnEnd), W.budget.turnMs, W.budget.pollMs)
        await world.whenIdle(out.handle.agent)
        return { ok: true, sessionId: out.sessionId }
      } catch (error) { return { ok: false, error: failureOf(error) } }
    },
    /** handle.dispose() of a created task Session; answers whether its Agent is still live. */
    async w02DisposeTask({ sessionId }) {
      const handle = handles.get(sessionId)
      handles.delete(sessionId)
      try { await handle?.dispose() } catch (error) { return { ok: false, error: failureOf(error) } }
      return { ok: true, live: ctx.agents.get(sessionId) !== undefined }
    },
    /** The tool names a live Agent resolves (no Agent: null). */
    w02ToolNames({ sessionId }) { const agent = ctx.agents.get(sessionId); return agent ? agent.ctx.tools.getAll(agent).map((t) => t.name) : null },
    w02Agent: async ({ sessionId }) => Boolean(await world.agentOf(sessionId)),
    /**
     * Subscribes to fishballInstance.ui.targets.onChange and logs, for every published snapshot, the target's epoch
     * (null when the target is absent) and state, in publication order. Replaces any earlier watch.
     */
    w02WatchTargets({ targetId }) {
      state.unwatch?.()
      state.published = []
      state.unwatch = instance().ui.targets.onChange((snapshot) => {
        const entry = snapshot?.targets?.find((t) => t.targetId === targetId)
        state.published.push({ endpointEpoch: entry?.endpointEpoch ?? null, state: entry?.state ?? null, at: Date.now() })
      })
      return true
    },
    w02Published: () => state.published ?? [],
    w02Unwatch() { state.unwatch?.(); state.unwatch = null; return true },
  }
}
