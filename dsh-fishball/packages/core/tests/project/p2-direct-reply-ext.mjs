/**
 * P2 child extension over core's world ops: steer a fully built raw/composite user message and
 * read ownerInputBlocks for the turn that admitted it.
 */
import { prepare, ready, ops as baseOps } from '../support/core-world-ext.mjs'
import { CORE_WORLD } from '../support/core-world-names.mjs'
import { importRuntime } from 'fishball-test-helpers/runtime'
export { prepare, ready }

export function ops(input) {
  const base = baseOps(input)
  const { ctx, world } = input
  return {
    ...base,
    async p2SteerMessage({ sessionId, source, content }) {
      const { createUserMessage } = await importRuntime(CORE_WORLD.llm)
      const agent = await world.agentOf(sessionId)
      agent.steer(createUserMessage({ source, content }))
    },
    async p2OwnerInputBlocks({ sessionId, turn }) {
      const agent = await world.agentOf(sessionId)
      const instance = ctx.get(CORE_WORLD.services.instance)
      return instance.manager.ownerInputBlocks(agent.session, turn)
    },
    async p2TurnOfUserText({ sessionId, marker }) {
      const log = await world.logEvents(sessionId)
      const message = log.filter((e) => e.type === CORE_WORLD.userMessage && JSON.stringify(e.data?.content ?? '').includes(marker)).at(-1)
      if (!message) return null
      const start = log.filter((e) => e.type === 'turn/start' && e.seq < message.seq).at(-1)
      return { turn: start?.data?.turn ?? null, source: message.data?.source ?? null }
    },
  }
}
