import { importRuntime } from 'fishball-test-helpers/runtime'
import { CORE_WORLD } from '../support/core-world-names.mjs'
import { ops as coreOps } from '../support/core-world-ext.mjs'
export { prepare, ready } from '../support/core-world-ext.mjs'

const FIXTURE = Object.freeze({ order: 'TOOL_SESSION_QUERY', callType: 'tool-call', source: 'runtime' })

export function ops(input) {
  const { ctx, world, model } = input
  const mounts = new Map()
  const calls = []
  async function unmount({ key }) {
    for (const dispose of mounts.get(key)) await dispose()
    mounts.delete(key)
  }
  return {
    ...coreOps(input),
    async mount({ sessionId, probes, key }) {
      const { defineTool } = await importRuntime(CORE_WORLD.tools)
      const scope = sessionId ? (await world.agentOf(sessionId)).ctx : ctx
      const disposers = probes.map(({ name, marker, guide, section, shared }) => scope.tools.register(defineTool({
        name, description: marker, parameters: {},
        guidance: { section, text: shared ? names => guide + JSON.stringify(names) : guide, order: FIXTURE.order },
        output: { schema: { type: 'string' }, render: (_args, text) => [{ type: 'text', text }] },
        execute: (_args, { toolStep }) => {
          calls.push({ marker, step: Boolean(toolStep) })
          return marker
        },
      })))
      mounts.set(key, disposers)
    },
    unmount,
    async disposeDuringAssembly({ sessionId, key }) {
      const { ctx } = await world.agentOf(sessionId)
      const off = ctx.on('system-prompt/assemble', async (_assembly, _context, next) => {
        off()
        await unmount({ key })
        return next()
      })
      const [request] = await world.turn(sessionId)
      return { system: request.system, disposed: !mounts.has(key) }
    },
    seedSkill({ skill }) { ctx.skills.register({ ...skill, source: FIXTURE.source }) },
    async exercise({ sessionId, names }) {
      const agent = await world.agentOf(sessionId)
      const start = model.requests.length
      const [, next] = await world.turn(sessionId, [names.map(tool => ({ tool, args: {} }))])
      const first = model.requests.slice(start).find(request => request.sessionId === sessionId)
      // Exercise live resolution separately: no declaration snapshot, same agent and arguments.
      const batch = await agent.ctx.tools.execute({
        agent, signal: new AbortController().signal,
        calls: names.map(name => ({ type: FIXTURE.callType, id: crypto.randomUUID(), name, arguments: JSON.stringify({}) })),
      })
      return {
        declarations: first.tools, system: first.system,
        step: next.last.filter(message => message.role === CORE_WORLD.toolRole).slice(-names.length),
        direct: batch.results.map(({ result }) => result), calls: calls.splice(0),
      }
    },
  }
}
