/**
 * K01 system world ops (child side of ../private-skill-roles-system.test.mjs), on top of the F06 world
 * (../own-schedules/world.mjs: core's ops, S02's preset task port, task Sessions made the S03 way through
 * `taskSessions.create`, and `ownCall` of any tool by a session on the step, native or definition path).
 *
 * - `skillRoot`: the private library's directory under this DSH's profile home.
 * - `spyInvalidation` / `invalidations`: an OBSERVING spy on DSH's real skill registry: its own `invalidateCache`
 *   is wrapped pass-through (it still runs) and its public skills/change notification counted.
 * - `skillDeclared`: one plain turn of a session: the private_skill_* tools its first request declares, its system
 *   text, and what DSH resolves and lists for the Agent.
 * - `hold` / `runHeld`: keep a definition DSH resolved for a session (and that Agent), then execute it later with
 *   an exec whose Agent is another session's or the held (possibly disposed) one.
 */
import { ops as ownOps } from '../own-schedules/world.mjs'
import path from 'node:path'
import { K01_WORLD as K } from './names.mjs'
export { prepare, ready } from '../support/core-world-ext.mjs'

const signal = () => new AbortController().signal

export function ops(input) {
  const { ctx, world, model } = input
  const state = { spy: null, held: new Map() }
  const counts = () => ({ ...state.spy })
  return {
    ...ownOps(input),
    skillRoot: () => path.join(ctx.profileContext.home, K.root),
    spyInvalidation() {
      if (!state.spy) {
        const registry = ctx.get(K.skills)
        const original = registry.invalidateCache
        state.spy = { calls: 0, changes: 0 }
        registry.invalidateCache = function observedInvalidateCache(...args) {
          state.spy.calls += 1
          return original.apply(this, args)
        }
        ctx.on(K.change, () => { state.spy.changes += 1 })
      }
      return counts()
    },
    invalidations: counts,
    async skillDeclared({ sessionId }) {
      const agent = await world.agentOf(sessionId)
      const from = model.requests.length
      await world.turn(sessionId)
      const first = model.requests.slice(from).find((r) => r.sessionId === sessionId)
      const mine = (name) => name.startsWith(K.prefix)
      return {
        declared: (first?.tools ?? []).filter((t) => mine(t.name)).map((t) => ({ name: t.name, description: t.description, parameters: t.parameters })),
        system: first?.system ?? '',
        resolved: agent.ctx.tools.getAll(agent).map((t) => t.name).filter(mine),
      }
    },
    async hold({ key, sessionId, name }) {
      const agent = await world.agentOf(sessionId)
      const definition = agent.ctx.tools.get(name, agent)
      state.held.set(key, { agent, definition })
      return definition !== undefined
    },
    async runHeld({ key, args, agentSessionId, agentKey }) {
      const { definition } = state.held.get(key)
      const agent = agentKey === undefined ? await world.agentOf(agentSessionId) : state.held.get(agentKey).agent
      try {
        return { threw: false, value: await definition.execute(args, { agent, signal: signal() }) }
      } catch (error) {
        return { threw: true, name: error?.name ?? null, code: error?.code ?? null, message: String(error?.message ?? error) }
      }
    },
  }
}
