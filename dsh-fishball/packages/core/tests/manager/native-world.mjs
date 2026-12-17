import { importRuntime } from 'fishball-test-helpers/runtime'
import { CORE_WORLD } from '../support/core-world-names.mjs'
import { ops as coreOps, prepare, ready } from '../support/core-world-ext.mjs'

export { prepare, ready }

export function ops(input) {
  const { ctx } = input
  const calls = []
  const runtime = ctx.get('ptcRuntime')
  return {
    ...coreOps(input),
    async registerMarker({ sessionId, name, description, marker }) {
      const { defineTool } = await importRuntime(CORE_WORLD.tools)
      const { value, schema } = ctx.settings.describe().find(({ ns }) => ns === CORE_WORLD.core)
      ctx.agents.get(sessionId).ctx.tools.register(defineTool({
        name, description,
        parameters: { sample: { type: 'string', required: true } },
        output: { schema: { type: 'string' }, render: (_args, text) => [{ type: 'text', text }] },
        execute: ({ sample }, { agent }) => {
          calls.push({ sample, composedPreset: ctx.agentPresets.composedPreset(agent.ctx) })
          return marker + sample
        },
      }))
      return { value, schema, runtime: Boolean(runtime) }
    },
    firstDeclaration({ sessionId, name }) {
      const first = input.model.requests.find((request) => request.sessionId === sessionId)
      return first.tools.find((tool) => tool.name === name)
    },
    async markerCalls() {
      // rc.2 only admits this registration before the first run, even if process launch failed.
      if (runtime) await runtime.registerEnvironmentInitializer('')()
      return calls
    },
  }
}
