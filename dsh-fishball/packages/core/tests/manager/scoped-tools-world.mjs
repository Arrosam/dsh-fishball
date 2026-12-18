import { importRuntime } from 'fishball-test-helpers/runtime'
import { CORE_WORLD } from '../support/core-world-names.mjs'
import { ops as coreOps } from '../support/core-world-ext.mjs'
export { prepare, ready } from '../support/core-world-ext.mjs'

const FIXTURE = Object.freeze({
  order: 'TOOL_SESSION_QUERY', callType: 'tool-call', source: 'runtime',
  registry: 'fishball-core/tool-registry', contextOrder: 'PLUGIN_CLIS', runtimeContext: 'runtime-context', userMessage: 'user/message',
})

export function ops(input) {
  const { ctx, world, model } = input
  const mounts = new Map()
  const calls = []
  async function unmount({ key }) {
    for (const dispose of mounts.get(key)) await dispose()
    mounts.delete(key)
  }
  const scopeOf = async sessionId => sessionId ? (await world.agentOf(sessionId)).ctx : ctx
  return {
    ...coreOps(input),
    async mount({ sessionId, probes, key }) {
      const { defineTool } = await importRuntime(CORE_WORLD.tools)
      const scope = await scopeOf(sessionId)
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
    /** A prompt section or runtime context under a provider's exact name, through DSH's own registry. */
    async contribute({ sessionId, key, sections = [], contexts = [] }) {
      const { systemPrompt } = await scopeOf(sessionId)
      mounts.set(key, [
        ...sections.map(({ name, order, text }) => systemPrompt.section({ name, order: systemPrompt.getSectionOrder(order), text })),
        ...contexts.map(({ name, text }) => systemPrompt.context({ name, order: systemPrompt.getContextOrder(FIXTURE.contextOrder), text })),
      ])
    },
    /** The Fishball root mounted Agent-locally on a live Agent, as the adopted-manager composition does. */
    async adoptRegistry({ sessionId, key }) {
      const { ctx: scope } = await world.agentOf(sessionId)
      const fork = scope.plugin(await import(FIXTURE.registry))
      await fork.await()
      mounts.set(key, [() => fork.dispose()])
    },
    /** The context names of the newest runtime-context snapshot DSH admitted to the session. */
    async contextNames({ sessionId }) {
      const events = await world.logEvents(sessionId)
      const snapshot = events.findLast(({ type, data }) => type === FIXTURE.userMessage && data?.source?.kind === FIXTURE.runtimeContext)
      return snapshot?.data.source.sections?.map(({ name }) => name) ?? null
    },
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
