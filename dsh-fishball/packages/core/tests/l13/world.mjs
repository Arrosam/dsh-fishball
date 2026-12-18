/**
 * L13 core world ops (child side of ../l13-completed-record-privacy.test.mjs): the U13b prompt-context op over
 * core's real DSH world with fishball-core and its declared fishball-taskboard dependency, plus read-only
 * observations for archived Sessions, their durable logs and prompt assembly, and an observing spy over the DSH
 * boundaries that could unarchive/resume/archive a Session. Nothing of the product behaviour is faked or restated.
 */
import { ops as u13bOps } from '../u13b/world.mjs'
export { prepare, ready } from '../support/core-world-ext.mjs'

const clone = (value) => { try { return value === undefined ? null : JSON.parse(JSON.stringify(value)) } catch { return String(value) } }

export function ops(input) {
  const { ctx, world, model } = input
  const base = u13bOps(input)
  const state = { calls: [], originals: {}, installed: {} }
  const record = (op, args) => state.calls.push({ op, args: clone(args), at: Date.now() })
  const registry = () => ctx.get('workspaceRegistry')
  const requests = (sessionId) => (Array.isArray(model?.requests) ? model.requests : []).filter((r) => r.sessionId === sessionId)
  return {
    ...base,
    /** Observing spy on workspaceRegistry.archiveSession/unarchiveSession, agents.resume, sessionController.resolveAgent. */
    l13SpyInstall() {
      const reg = registry()
      for (const method of ['archiveSession', 'unarchiveSession']) {
        if (reg && typeof reg[method] === 'function' && !state.originals['workspaceRegistry.' + method]) {
          const original = reg[method].bind(reg)
          state.originals['workspaceRegistry.' + method] = original
          reg[method] = function (...args) { record('workspaceRegistry.' + method, args); return original.apply(reg, args) }
          state.installed['workspaceRegistry.' + method] = true
        }
      }
      const agents = ctx.agents
      if (agents && typeof agents.resume === 'function' && !state.originals['agents.resume']) {
        try {
          const original = agents.resume.bind(agents)
          state.originals['agents.resume'] = original
          agents.resume = function (...args) { record('agents.resume', args); return original.apply(agents, args) }
          state.installed['agents.resume'] = true
        } catch (error) { state.installed['agents.resume'] = 'error: ' + String(error?.message ?? error) }
      }
      const controller = ctx.sessionController
      if (controller && typeof controller.resolveAgent === 'function' && !state.originals['sessionController.resolveAgent']) {
        try {
          const original = controller.resolveAgent.bind(controller)
          state.originals['sessionController.resolveAgent'] = original
          controller.resolveAgent = function (...args) { record('sessionController.resolveAgent', args); return original.apply(controller, args) }
          state.installed['sessionController.resolveAgent'] = true
        } catch (error) { state.installed['sessionController.resolveAgent'] = 'error: ' + String(error?.message ?? error) }
      }
      return { installed: { ...state.installed }, registry: Boolean(reg) }
    },
    l13SpyCalls: ({ from = 0 } = {}) => state.calls.slice(from),
    l13SpyCount: () => state.calls.length,
    l13SpyReset() { state.calls = []; return true },
    l13Archived: () => [...ctx.workspaceRegistry.archivedSessionIds],
    /** A Session's live Agent (ctx.agents.get, never resolved), inbox lengths and model-request count. */
    l13Observe({ sessionId }) {
      const agent = ctx.agents.get(sessionId)
      return {
        live: Boolean(agent), status: agent?.status ?? null,
        nextTurn: (agent?.inbox?.nextTurn ?? []).length, nextStep: (agent?.inbox?.nextStep ?? []).length,
        requests: requests(sessionId).length,
      }
    },
    l13Agents: () => ctx.agents.list().map((x) => x.session?.id ?? x.id),
    async l13LogCount({ sessionId }) { return (await world.logEvents(sessionId)).length },
    async l13LogHas({ sessionId, mark }) { return JSON.stringify(await world.logEvents(sessionId)).includes(mark) },
    /** The system-prompt sections and dynamic contexts DSH assembles for the Session's scope. */
    async l13Prompt({ sessionId }) {
      const assembled = await ctx.get('systemPrompt').assemble({ scope: await world.agentOf(sessionId) })
      return {
        sections: (assembled.sections ?? []).map((s) => ({ name: s.name, text: s.text })),
        contexts: (assembled.contexts ?? []).map((c) => ({ name: c.name, text: c.text })),
      }
    },
    l13RequestCount: ({ sessionId }) => requests(sessionId).length,
  }
}
