/**
 * World ops of ../manager-native-wake.test.mjs: ../f06a/world.mjs (DSH's real scheduler) plus
 * - `managerId`: X1 as core publishes it now (null when absent), activating nothing;
 * - `callAs`: one tool call by a live Session's own Agent, outside a model step; answers the result's text.
 */
import { randomUUID } from 'node:crypto'
import { CORE_WORLD } from '../support/core-world-names.mjs'
import { ops as f06aOps } from '../f06a/world.mjs'
export { prepare, ready } from '../f06a/world.mjs'

export function ops(input) {
  const { ctx } = input
  return {
    ...f06aOps(input),
    managerId: () => ctx.get(CORE_WORLD.services.instance)?.manager?.sessionId?.() ?? null,
    async callAs({ sessionId, name, args = {} }) {
      const agent = ctx.agents.get(sessionId)
      const batch = await agent.ctx.tools.execute({ agent, signal: new AbortController().signal, calls: [{ type: 'tool-call', id: randomUUID(), name, arguments: JSON.stringify(args) }] })
      const { content } = batch.results[0].result
      return Array.isArray(content) ? content.map((block) => block?.text ?? '').join('\n') : String(content ?? '')
    },
  }
}
