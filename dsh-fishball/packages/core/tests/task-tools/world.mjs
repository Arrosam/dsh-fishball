/**
 * S02 world ops (child side of ../task-tools.test.mjs): one harmless COUNTING tool registered through
 * `fishballInstance.taskTools.register(agent.ctx.tools, definition)` in each session's own Agent scope,
 * one task port this world registers through `fishballInstance.taskPort.register` (the preset binding
 * state), and the three execution paths a call can take:
 * - `step`: the scripted model calls the tool in a real turn (DSH's ToolStep);
 * - `native`: DSH's step-less `agent.ctx.tools.execute` (the native execution entry);
 * - `definition`: the registered definition's own `execute(args, exec)`, as DSH resolves it for the Agent.
 * Counters kept apart: `attempts` (calls the harness made, guard level) and the business counters the
 * handler alone moves: `handler` entries, `writes` to a per-task document (its todo), `connector`
 * calls on a spy link, `wakes` on a spy enqueue. The guard itself is never mocked.
 */
import { randomUUID } from 'node:crypto'
import { importRuntime } from 'fishball-test-helpers/runtime'
import { CORE_WORLD } from '../support/core-world-names.mjs'
import { ops as coreOps } from '../support/core-world-ext.mjs'
export { prepare, ready } from '../support/core-world-ext.mjs'

import { TOOL_WORLD } from './names.mjs'
export { TOOL_WORLD }

const W = TOOL_WORLD

/** The tool's own parameters (author spec): one required and one optional property, besides the guard's. */
const PARAMETERS = Object.freeze({
  note: Object.freeze({ type: 'string', description: 'A note the probe writes into the task document', required: true }),
  detail: Object.freeze({ type: 'string', description: 'Optional detail' }),
})

const textOf = (content) => (Array.isArray(content) ? content.map((b) => b?.text ?? '').join('\n') : null)

export function ops(input) {
  const { ctx, world, model } = input
  const instance = () => ctx.get(CORE_WORLD.services.instance)
  const state = {
    attempts: 0, handler: [], writes: [], connector: [], wakes: [], docs: new Map(), pending: new Map(),
    registrations: new Map(), passedExec: null, port: null, withdraw: null, lookups: [],
  }
  /** The spy link the handler would call, and the spy wake enqueue. */
  const connector = { callTool: (name, args) => { state.connector.push({ name, args }); return { ok: true } } }
  const enqueueWake = (wake) => { state.wakes.push(wake); (state.pending.get(wake.taskId) ?? state.pending.set(wake.taskId, []).get(wake.taskId)).push(wake.id) }

  /** The business: only ever entered through the guard. */
  function business(args, exec) {
    const caller = exec?.agent?.id ?? null
    const entry = { caller, args: structuredClone(args), sameExec: exec === state.passedExec, hasAgent: Boolean(exec?.agent) }
    state.handler.push(entry)
    const doc = state.docs.get(args.taskId)
    if (doc) { doc.revision += 1; doc.todo = W.todo.done; doc.notes.push(args.note) }
    state.writes.push({ taskId: args.taskId, note: args.note })
    connector.callTool(W.connectorTool, { taskId: args.taskId })
    enqueueWake({ id: 'wake-' + randomUUID(), taskId: args.taskId })
    entry.value = W.tool + ':' + caller + ':' + args.taskId + ':' + state.handler.length
    return entry.value
  }

  let defineTool
  async function makeDefinition() {
    defineTool ??= (await importRuntime(CORE_WORLD.tools)).defineTool
    return defineTool({
      name: W.tool, description: W.description, parameters: PARAMETERS,
      output: { schema: { type: 'string' }, render: (_args, text) => [{ type: 'text', text }] },
      execute: (args, exec) => business(args, exec),
    })
  }

  /** A port over `bindings` (taskId → sessionId) of one shape; lookups recorded. */
  function makePort(kind) {
    const bindings = new Map()
    const port = {
      async check() { return { ok: true } },
      async attach() { return { ok: true, bindingId: 'fbtest-binding' } },
    }
    if (kind === W.port.noLookup) return { port, bindings }
    Object.assign(port, {
      async bindTaskSession({ taskId, taskSessionId }) { bindings.set(taskId, taskSessionId); return { ok: true, revision: bindings.size } },
      taskSessionIdFor(taskId) { return bindings.get(taskId) ?? null },
      // Q04: every bound task is open, in its first generation (core re-reads it before it admits input or a resume).
      taskStanding(taskId) { return bindings.has(taskId) ? { taskSessionId: bindings.get(taskId), generation: 1, open: true } : null },
      taskIdForSession(sessionId) {
        state.lookups.push(sessionId === undefined ? '$undefined' : sessionId)
        if (kind === W.port.throws) throw new Error(W.lookupFailure)
        for (const [taskId, owner] of bindings) if (owner === sessionId) return taskId
        return null
      },
    })
    return { port, bindings }
  }

  const counters = () => ({
    attempts: state.attempts, handler: state.handler.length, writes: state.writes.length,
    connector: state.connector.length, wakes: state.wakes.length,
  })
  const snapshot = () => ({
    docs: Object.fromEntries([...state.docs].map(([k, v]) => [k, structuredClone(v)])),
    pending: Object.fromEntries([...state.pending].map(([k, v]) => [k, [...v]])),
  })

  /** `args` as given, or with taskId moved to an own getter or onto the prototype (`shape.taskId` its value). */
  function shaped(args, shape) {
    if (!shape) return structuredClone(args)
    if (shape.kind === W.argsShape.inherited) return Object.assign(Object.create({ taskId: shape.taskId }), structuredClone(args))
    return Object.defineProperty(structuredClone(args), 'taskId', { get: () => shape.taskId, enumerable: true, configurable: true })
  }

  async function execOf(kind, agent, otherSessionId) {
    if (kind === W.exec.noAgent) return { signal: new AbortController().signal }
    if (kind === W.exec.agentWithoutId) return { agent: {}, signal: new AbortController().signal }
    if (kind === W.exec.other) return { agent: await world.agentOf(otherSessionId), signal: new AbortController().signal }
    return { agent, signal: new AbortController().signal }
  }

  return {
    ...coreOps(input),
    /** What the instance offers, before anything is registered. */
    surface: () => ({ taskTools: typeof instance()?.taskTools, register: typeof instance()?.taskTools?.register, taskPort: typeof instance()?.taskPort?.register }),
    /** Register the counting tool in each session's own Agent scope through taskTools.register. */
    async register({ sessionIds }) {
      const out = {}
      for (const sessionId of sessionIds) {
        const agent = await world.agentOf(sessionId)
        const definition = await makeDefinition()
        const before = structuredClone(definition.parameters)
        try {
          const dispose = instance().taskTools.register(agent.ctx.tools, definition)
          state.registrations.set(sessionId, dispose)
          out[sessionId] = { ok: true, dispose: typeof dispose, originalUnchanged: JSON.stringify(definition.parameters) === JSON.stringify(before), original: before }
        } catch (error) { out[sessionId] = { ok: false, error: world.errorInfo(error) } }
      }
      return out
    },
    async dispose({ sessionId }) { await state.registrations.get(sessionId)(); state.registrations.delete(sessionId); return true },
    /** One invalid definition registered into the session's scope: the throw, and whether the tool appeared. */
    async registerInvalid({ sessionId, kind, name }) {
      const agent = await world.agentOf(sessionId)
      const output = { schema: { type: 'string' }, render: () => [] }
      /** A definition complete but for its parameters (`absent` omits the key). */
      const withParameters = (parameters, absent = false) => ({ name, description: name, ...(absent ? {} : { parameters }), output, execute: () => name })
      const definitions = {
        [W.invalid.undefined]: undefined, [W.invalid.null]: null, [W.invalid.string]: name, [W.invalid.number]: 42,
        [W.invalid.parametersAbsent]: withParameters(undefined, true), [W.invalid.parametersNull]: withParameters(null),
        [W.invalid.parametersArray]: withParameters([]), [W.invalid.parametersString]: withParameters('object'),
        [W.invalid.noExecute]: { name, description: name, parameters: { type: 'object', properties: {} }, output: { schema: { type: 'string' }, render: () => [] } },
        [W.invalid.executeNotFunction]: { name, description: name, parameters: { type: 'object', properties: {} }, output: { schema: { type: 'string' }, render: () => [] }, execute: name },
      }
      let threw = null
      let dispose
      try { dispose = instance().taskTools.register(agent.ctx.tools, definitions[kind]) } catch (error) { threw = { isTypeError: error instanceof TypeError, ...world.errorInfo(error) } }
      // Read before any cleanup, so a wrongly accepted registration is seen.
      const present = agent.ctx.tools.getAll(agent).some((t) => t.name === name)
      if (typeof dispose === 'function') await dispose()
      return { threw, present }
    },
    /** Register a port of `kind` seeded with `bindings` ({taskId: sessionId}) through bindTaskSession. */
    async portRegister({ kind = W.port.full, bindings = {} }) {
      const { port, bindings: map } = makePort(kind)
      for (const [taskId, taskSessionId] of Object.entries(bindings)) {
        if (port.bindTaskSession) await port.bindTaskSession({ taskId, taskSessionId })
        else map.set(taskId, taskSessionId)
      }
      try { state.withdraw = instance().taskPort.register(port) } catch (error) { return { ok: false, error: world.errorInfo(error) } }
      state.port = port
      return { ok: true }
    },
    portWithdraw() { state.withdraw?.(); state.withdraw = null; state.port = null; return true },
    /** Clear the counters and seed each task's document (todo pending) and one pending wake. */
    reset({ tasks }) {
      Object.assign(state, { attempts: 0, handler: [], writes: [], connector: [], wakes: [], lookups: [] })
      state.docs = new Map(tasks.map((taskId) => [taskId, { revision: 1, todo: W.todo.pending, notes: [] }]))
      state.pending = new Map(tasks.map((taskId) => [taskId, ['seed-wake-' + taskId]]))
      return true
    },
    counters,
    business: snapshot,
    handled: () => state.handler,
    lookups: () => state.lookups,
    /** The counting tool as this session's model request declares it, and as DSH resolves it for the Agent. */
    async declaration({ sessionId }) {
      const agent = await world.agentOf(sessionId)
      const before = model.requests.length
      await world.turn(sessionId)
      const first = model.requests.slice(before).find((r) => r.sessionId === sessionId)
      const declared = first?.tools.filter((t) => t.name === W.tool) ?? []
      const resolved = agent.ctx.tools.get(W.tool, agent)
      return { declared: declared.map((t) => ({ description: t.description, parameters: t.parameters })), resolved: resolved ? { parameters: resolved.parameters } : null }
    },
    /** One call of the counting tool by `sessionId` on `via`; `exec` shapes the definition path's exec. */
    async call({ sessionId, via, args, exec: execKind = W.exec.own, otherSessionId, argsShape }) {
      state.attempts += 1
      const agent = await world.agentOf(sessionId)
      const callId = randomUUID()
      if (via === W.via.step) {
        const from = model.requests.length
        await world.turn(sessionId, [[{ tool: W.tool, args, id: callId }]])
        const requests = model.requests.slice(from).filter((r) => r.sessionId === sessionId)
        const result = requests[1]?.last.filter((m) => m.role === CORE_WORLD.toolRole).at(-1) ?? null
        // DSH logs the pipeline's structured identity (error.info) as the tool/result event's data.error.
        const logged = (await world.logEvents(sessionId)).find((e) => e.type === W.toolResultEvent && e.data?.message?.toolCallId === callId)
        return {
          via, declared: requests[0]?.tools.some((t) => t.name === W.tool) ?? false,
          isError: result?.isError ?? null, text: result?.text ?? null, info: logged?.data?.error ?? null,
        }
      }
      if (via === W.via.native) {
        const batch = await agent.ctx.tools.execute({
          agent, signal: new AbortController().signal,
          calls: [{ type: W.callType, id: callId, name: W.tool, arguments: JSON.stringify(args) }],
        })
        const [{ result }] = batch.results
        return { via, isError: Boolean(result.isError), text: textOf(result.content), info: result.error?.info ?? null, message: result.error?.message ?? null }
      }
      const definition = agent.ctx.tools.get(W.tool, agent)
      if (!definition) return { via, resolved: false }
      const exec = await execOf(execKind, agent, otherSessionId)
      state.passedExec = exec
      try {
        const value = await definition.execute(shaped(args, argsShape), exec)
        const entry = state.handler.at(-1)
        return { via, resolved: true, threw: false, value, identical: entry?.value === value }
      } catch (error) {
        return { via, resolved: true, threw: true, isError: error instanceof Error, name: error?.name ?? null, code: error?.code ?? null, message: String(error?.message ?? error) }
      } finally { state.passedExec = null }
    },
  }
}