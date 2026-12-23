/**
 * F06 world ops (child side of ../own-schedules.test.mjs), on top of the S02 world (../task-tools/world.mjs:
 * core's ops plus the preset task port this world registers through `fishballInstance.taskPort.register`).
 *
 * - `spyInstall`: an OBSERVING spy on DSH's real `ctx.schedule` (create/list/catalog/view/edit): each call is
 *   recorded with whether core's shipped source (packages/core/src) is on its stack, then goes on to the real
 *   service unchanged. The oracle's own reads use the unwrapped methods and are never recorded.
 * - `snapshot`: DSH's native catalog, core's `fishball_core_schedules.owners` table and the live session ids.
 * - `expectedView` / `expectedList`: what the contract says the tools answer, computed from the native records
 *   (bookkeeping removed, scheduledAtLocal by dsh-schedule's own formatScheduleLocalTime, native list order).
 * - `ownCall`: one call of any tool by a session on a path: `step` (scripted model turn), `native`
 *   (`agent.ctx.tools.execute`) or `definition` (the definition DSH resolves for the Agent, its own execute).
 * - `nativeCreate` / `nativeEdit`: seeding straight through ctx.schedule, as a Remote or other plugin could.
 * - `createTask` / `releaseTask`: a task Session made the S03/S04 way, `fishballInstance.taskSessions.create({taskId,
 *   brief})` called from a loader row named fishball-taskboard (the board producer; manager/traced-receiver.mjs
 *   loadCaller), so core's task role setup runs for it; `handle.dispose()` releases it. The real board stays off in this
 *   world. S04: core binds the new Session through the port held now (the parent registers the S02 preset port first)
 *   and hands it the brief, which starts its first turn; createTask waits until that turn ended and the Agent is idle.
 * - `mountNative` / `unmount`: DSH's stock schedule tools mounted Agent-locally.
 */
import fs from 'node:fs'
import path from 'node:path'
import { randomUUID } from 'node:crypto'
import { pathToFileURL } from 'node:url'
import { importRuntime } from 'fishball-test-helpers/runtime'
import { until } from 'fishball-test-helpers/wait'
import { CORE_WORLD } from '../support/core-world-names.mjs'
import { loadCaller, rootContext } from '../manager/traced-receiver.mjs'
import { ops as taskToolOps } from '../task-tools/world.mjs'
import { OWN } from './names.mjs'
export { prepare, ready } from '../support/core-world-ext.mjs'

const CORE_SRC = fs.realpathSync(path.join(import.meta.dirname, '..', '..', 'src'))
/** Core's shipped source as a stack frame names it (a path or a file URL). */
const CORE_MARKS = Object.freeze([CORE_SRC + path.sep, pathToFileURL(CORE_SRC).href + '/'])

const textOf = (content) => (Array.isArray(content) ? content.map((b) => b?.text ?? '').join('\n') : null)
const parse = (text) => { try { return JSON.parse(text) } catch { return null } }
const signal = () => new AbortController().signal

/** Whether the current call stack passes through core's shipped source. */
function fromCore() {
  const limit = Error.stackTraceLimit
  Error.stackTraceLimit = OWN.stackFrames
  try {
    const stack = new Error().stack ?? ''
    return CORE_MARKS.some((mark) => stack.includes(mark))
  } finally { Error.stackTraceLimit = limit }
}

export function ops(input) {
  const { ctx, world, model } = input
  const instance = () => ctx.get(CORE_WORLD.services.instance)
  const schedule = () => ctx.get(OWN.service)
  const state = { originals: null, calls: [], mounts: new Map(), handles: new Map(), board: null, released: new Map() }
  /** A real service call the spy does not record (the oracle's own reads and seeds). */
  const native = (method, ...args) => (state.originals?.[method] ?? schedule()[method].bind(schedule()))(...args)

  let formatLocal
  /** A catalog entry as a schedule view: native fields without host bookkeeping, plus scheduledAtLocal. */
  async function viewOf(entry) {
    formatLocal ??= (await importRuntime(OWN.scheduleRuntime)).formatScheduleLocalTime
    const rest = { ...entry }
    for (const key of OWN.bookkeeping) delete rest[key]
    return { ...rest, scheduledAtLocal: formatLocal(entry, entry.scheduledAt) }
  }

  function owners() {
    try {
      const table = ctx.storageDomain?.get(OWN.storage.domain)?.table(OWN.storage.table)
      return table ? Object.fromEntries([...table.entries()].map(([k, v]) => [k, structuredClone(v)])) : null
    } catch { return null }
  }

  const failure = (error) => ({ name: error?.name ?? null, code: error?.code ?? null, message: String(error?.message ?? error) })

  async function viaStep(agent, sessionId, name, args) {
    const callId = randomUUID()
    const from = model.requests.length
    await world.turn(sessionId, [[{ tool: name, args, id: callId }]])
    const requests = model.requests.slice(from).filter((r) => r.sessionId === sessionId)
    const result = requests[1]?.last.filter((m) => m.role === CORE_WORLD.toolRole).at(-1) ?? null
    const logged = (await world.logEvents(sessionId)).find((e) => e.type === OWN.toolResultEvent && e.data?.message?.toolCallId === callId)
    return {
      via: OWN.via.step, declared: requests[0]?.tools.some((t) => t.name === name) ?? false,
      isError: result?.isError ?? null, text: result?.text ?? null, info: logged?.data?.error ?? null, value: parse(result?.text),
    }
  }

  async function viaNative(agent, name, args) {
    const batch = await agent.ctx.tools.execute({
      agent, signal: signal(),
      calls: [{ type: OWN.callType, id: randomUUID(), name, arguments: JSON.stringify(args) }],
    })
    const [{ result }] = batch.results
    const text = textOf(result.content)
    return { via: OWN.via.native, isError: Boolean(result.isError), text, info: result.error?.info ?? null, value: parse(text) }
  }

  async function viaDefinition(agent, name, args, kind) {
    const definition = agent.ctx.tools.get(name, agent)
    if (!definition) return { via: OWN.via.definition, resolved: false }
    const exec = kind === OWN.exec.noAgent ? { signal: signal() } : { agent, signal: signal() }
    try {
      return { via: OWN.via.definition, resolved: true, threw: false, value: await definition.execute(structuredClone(args), exec) }
    } catch (error) {
      return { via: OWN.via.definition, resolved: true, threw: true, ...failure(error) }
    }
  }

  const WANTED = new Set([...Object.values(OWN.tools), ...OWN.native])

  return {
    ...taskToolOps(input),
    surfaceF06: () => ({
      taskSchedules: typeof instance()?.taskSchedules, taskSessions: typeof instance()?.taskSessions?.create,
      register: typeof instance()?.taskTools?.register, port: typeof instance()?.taskPort?.register, schedule: Boolean(schedule()),
    }),
    /** A task Session through the board's taskSessions.create (S03 role setup); answers its id and agent facts. */
    async createTask({ taskId }) {
      state.board ??= loadCaller(await rootContext(ctx), OWN.board)
      const { instance: board } = await state.board
      const { sessionId, handle } = await board.taskSessions.create({ taskId, brief: OWN.brief(taskId) })
      state.handles.set(sessionId, handle)
      await until(async () => (await world.logEvents(sessionId)).some((e) => e.type === OWN.turnEnd), OWN.budget.turnMs, OWN.budget.pollMs)
      await world.whenIdle(handle.agent)
      const live = ctx.agents.get(sessionId)
      const resolved = await world.agentOf(sessionId)
      return { sessionId, live: live === handle.agent, sameAgent: resolved === handle.agent }
    },
    /**
     * handle.dispose() of a created task. Answers what the DISPOSED Agent object still resolves and runs of
     * `names` (a throw from its released scope counts as neither), and whether DSH still holds that Agent.
     */
    async releaseTask({ sessionId, names }) {
      const handle = state.handles.get(sessionId)
      const agent = handle.agent
      await handle.dispose()
      state.handles.delete(sessionId)
      const resolved = []
      const executed = []
      for (const name of names) {
        try { if (agent.ctx.tools.get(name, agent) !== undefined) resolved.push(name) } catch { /* released scope */ }
        try {
          const batch = await agent.ctx.tools.execute({ agent, signal: signal(), calls: [{ type: OWN.callType, id: randomUUID(), name, arguments: '{}' }] })
          if (!batch.results[0].result.isError) executed.push(name)
        } catch { /* released scope */ }
      }
      return { resolved, executed, stillLive: ctx.agents.get(sessionId) === agent }
    },
    spyInstall() {
      const service = schedule()
      if (!service) return { present: false }
      if (!state.originals) {
        state.originals = {}
        for (const method of OWN.spied) {
          const original = service[method]
          state.originals[method] = original.bind(service)
          service[method] = function spied(...args) {
            state.calls.push({ method, fromCore: fromCore() })
            return original.apply(this, args)
          }
        }
      }
      return { present: true }
    },
    /** The spy sees a call made through an Agent scope's own view of the service. */
    async spySelfCheck({ sessionId }) {
      const mark = state.calls.length
      await (await world.agentOf(sessionId)).ctx.get(OWN.service).catalog()
      return state.calls.slice(mark)
    },
    spyMark: () => state.calls.length,
    spySince: ({ mark }) => state.calls.slice(mark),
    async snapshot() {
      return { catalog: await native('catalog'), owners: owners(), live: ctx.agents.list().map((a) => a.session.id).sort() }
    },
    owners,
    nativeView: ({ id }) => native('view', { id }),
    async expectedView({ id }) {
      const entry = await native('view', { id })
      return 'code' in entry ? entry : viewOf(entry)
    },
    /** The contract's list for `sessionId` holding credentials for `owned`, from the native list's order. */
    async expectedList({ sessionId, owned, active, limit, offset }) {
      const page = await native('list', { limit: OWN.listAll, ...(active === undefined ? {} : { active }) })
      const mine = page.items.filter((e) => owned.includes(e.id) && e.target?.kind === 'session' && e.target.sessionId === sessionId)
      const items = await Promise.all(mine.slice(offset, offset + limit).map(viewOf))
      return { items, shown: items.length, total: mine.length, limit, offset }
    },
    async nativeCreate({ request, actor }) {
      try { return { value: await native('create', request, actor) } } catch (error) { return { error: failure(error) } }
    },
    async nativeEdit({ request, actor }) {
      try { return { value: await native('edit', request, actor) } } catch (error) { return { error: failure(error) } }
    },
    async ownCall({ sessionId, via, name, args, exec = OWN.exec.own }) {
      const agent = await world.agentOf(sessionId)
      if (via === OWN.via.step) return viaStep(agent, sessionId, name, args)
      if (via === OWN.via.native) return viaNative(agent, name, args)
      return viaDefinition(agent, name, args, exec)
    },
    /**
     * One plain turn: the schedule tools its first request declares (name, parameters), its system text, DSH's resolution.
     * `bound: false` (a task Session no task holds takes no input, so it has no turn): the tools DSH would declare, no text.
     */
    async schedDeclared({ sessionId, bound = true }) {
      const agent = await world.agentOf(sessionId)
      if (!bound) {
        const own = agent.ctx.tools.getAll(agent).filter((t) => WANTED.has(t.name))
        let refused = null
        try { await world.turn(sessionId) } catch (error) { refused = error?.code ?? String(error) }
        return { refused, declared: own.map((t) => ({ name: t.name, parameters: t.parameters })), system: null, resolved: [...WANTED].filter((name) => agent.ctx.tools.get(name, agent) !== undefined), listed: own.map((t) => t.name) }
      }
      const from = model.requests.length
      await world.turn(sessionId)
      const first = model.requests.slice(from).find((r) => r.sessionId === sessionId)
      return {
        declared: (first?.tools ?? []).filter((t) => WANTED.has(t.name)).map((t) => ({ name: t.name, parameters: t.parameters })),
        system: first?.system ?? '',
        resolved: [...WANTED].filter((name) => agent.ctx.tools.get(name, agent) !== undefined),
        listed: agent.ctx.tools.getAll(agent).map((t) => t.name).filter((name) => WANTED.has(name)),
      }
    },
    /** DSH's stock schedule tools mounted Agent-locally in the session (as a preset or plugin could). */
    async mountNative({ sessionId, key }) {
      const agent = await world.agentOf(sessionId)
      const fork = agent.ctx.plugin(await importRuntime(OWN.nativeRuntime))
      await fork.await()
      state.mounts.set(key, () => fork.dispose())
      return true
    },
    async unmount({ key }) {
      await state.mounts.get(key)?.()
      state.mounts.delete(key)
      return true
    },
  }
}
