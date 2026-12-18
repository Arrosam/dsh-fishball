/**
 * L03 core world ops (child side of ../l03-archive.test.mjs): the L00 real-DSH world (a booted DSH with core and
 * its real storage, wake queue, driver, task Sessions, Agents, scheduler and workspace archive registry; the real
 * board stays off) plus observation/failure switches for the board-only taskSessions.archive member:
 * - l03Archive: call fishballInstance.taskSessions.archive by a traced row (the board producer or another plugin),
 *   a detached member, or core's service seen from the harness context;
 * - l03SpyInstall/l03SpyCalls: an observing spy on the real workspaceRegistry.archiveSession (each call goes on to
 *   the real registry unchanged);
 * - l03RegistryMode: failure injection at the registry boundary only (real, throw, noop, missing);
 * - l03OwnCall/l03ScheduleSpy/l03ScheduleCalls: the task's own native schedule tool calls and an observing spy on
 *   DSH's schedule service mutating methods;
 * - l03ScheduleCatalog: DSH's native catalog. Harness only; nothing of core's archive behaviour is faked.
 */
import { ops as l00Ops } from '../l00/world.mjs'
import { loadCaller, rootContext } from '../manager/traced-receiver.mjs'
import { CORE_WORLD } from '../support/core-world-names.mjs'
import { L03 } from './names.mjs'
export { prepare, ready } from '../support/core-world-ext.mjs'

const clone = (value) => (value === undefined || value === null ? null : JSON.parse(JSON.stringify(value)))
const failureOf = (error) => ({ name: error?.name ?? null, code: error?.code ?? null, message: String(error?.message ?? error).slice(0, 400) })
const parse = (text) => { try { return JSON.parse(text) } catch { return null } }
const textOf = (content) => (Array.isArray(content) ? content.map((b) => b?.text ?? '').join('\n') : String(content ?? ''))

export function ops(input) {
  const { ctx } = input
  const base = l00Ops(input)
  const rows = new Map()
  const rowOf = (name) => { if (!rows.has(name)) rows.set(name, rootContext(ctx).then((root) => loadCaller(root, name))); return rows.get(name) }
  const state = { realArchive: null, spied: null, spyCalls: [], scheduleCalls: [], scheduleOriginals: null }
  const registry = () => ctx.get('workspaceRegistry')

  return {
    ...base,
    /** taskSessions.archive(request) by `caller` reached `how`: {value} resolved, {error} rejected/threw, {missing} no member. */
    async l03Archive({ caller = L03.board, how = 'member', request }) {
      const member = how === 'root' ? ctx.get(CORE_WORLD.services.instance)?.[L03.member] : (await rowOf(caller)).instance[L03.member]
      const method = member?.[L03.method]
      if (typeof method !== 'function') return { missing: true }
      try {
        const value = how === 'detached' ? await method(request) : await member[L03.method](request)
        return { value: clone(value) }
      } catch (error) { return { error: failureOf(error) } }
    },
    /** Observing spy on the real workspaceRegistry.archiveSession: record (sessionId, options) then call the real one. */
    l03SpyInstall() {
      const reg = registry()
      if (!reg || typeof reg.archiveSession !== 'function') return { present: false }
      if (!state.realArchive) state.realArchive = reg.archiveSession.bind(reg)
      state.spied = function spied(sessionId, options) {
        state.spyCalls.push({ sessionId, options: clone(options), argCount: arguments.length, at: Date.now() })
        return state.realArchive.apply(reg, arguments)
      }
      reg.archiveSession = state.spied
      return { present: true }
    },
    l03SpyCalls: ({ from = 0 } = {}) => state.spyCalls.slice(from),
    l03SpyReset() { state.spyCalls = []; return true },
    /** Failure injection at the registry boundary: 'real' | 'throw' | 'noop' | 'missing'. */
    l03RegistryMode({ mode }) {
      const reg = registry()
      if (!reg) return { present: false }
      if (!state.realArchive) state.realArchive = reg.archiveSession.bind(reg)
      const restore = () => { reg.archiveSession = state.spied ?? state.realArchive }
      if (mode === 'real') restore()
      else if (mode === 'throw') reg.archiveSession = async () => { throw Object.assign(new Error('fbtest l03 archive failed'), { name: 'Error' }) }
      else if (mode === 'noop') reg.archiveSession = async () => {}
      else if (mode === 'missing') reg.archiveSession = undefined
      else return { present: true, unknownMode: mode }
      return { present: true, mode }
    },
    /** One call of a task's own tool by the session's own Agent on DSH's native tool entry. */
    async l03OwnCall({ sessionId, name, args }) {
      const agent = await input.world.agentOf(sessionId)
      const batch = await agent.ctx.tools.execute({
        agent, signal: new AbortController().signal,
        calls: [{ type: 'tool-call', id: crypto.randomUUID(), name, arguments: JSON.stringify(args) }],
      })
      const [{ result }] = batch.results
      const text = textOf(result.content)
      return { isError: Boolean(result.isError), text, value: parse(text) }
    },
    l03ScheduleCatalog: async () => clone(await ctx.get(L03.scheduleService).catalog()),
    l03ScheduleView: async ({ id }) => clone(await ctx.get(L03.scheduleService).view({ id })),
    /** Observing spy on DSH's mutating schedule methods; every call goes on to the real service. */
    l03ScheduleSpy() {
      const service = ctx.get(L03.scheduleService)
      if (!service) return { present: false }
      state.scheduleOriginals ??= {}
      for (const method of L03.scheduleWrites) {
        if (state.scheduleOriginals[method]) continue
        const original = service[method]
        state.scheduleOriginals[method] = original.bind(service)
        service[method] = function spiedSchedule(...args) {
          state.scheduleCalls.push({ method, at: Date.now() })
          return original.apply(this, args)
        }
      }
      return { present: true }
    },
    l03ScheduleCalls: ({ from = 0 } = {}) => state.scheduleCalls.slice(from),
    l03ScheduleCallCount: () => state.scheduleCalls.length,
  }
}
