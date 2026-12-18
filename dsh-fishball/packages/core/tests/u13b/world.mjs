/** U13b world ops: c05 ops plus the prompt registry contexts of a session (main's dynamic context). */
import { ops as c05Ops } from '../c05/world.mjs'
export { prepare, ready } from '../support/core-world-ext.mjs'
export function ops(input) {
  const { ctx, world } = input
  return {
    ...c05Ops(input),
    async promptContexts({ sessionId }) {
      const assembled = await ctx.get('systemPrompt').assemble({ scope: await world.agentOf(sessionId) })
      return (assembled.contexts ?? []).map((c) => ({ name: c.name, text: c.text }))
    },
  }
}
