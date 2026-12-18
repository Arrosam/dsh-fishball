/**
 * C08 task-card system world ops (child side of ../c08-task-card-system.test.mjs): C04's system ops (real task
 * Sessions from the board's taskSessions.create, card calls, task port, task log) plus ownerInputFor: the owner-words
 * extraction of the task Session turn that admitted the answer wake carrying `marker`.
 */
import { CORE_WORLD } from '../support/core-world-names.mjs'
import { ops as c04Ops } from '../c04/sys-world.mjs'
export { prepare, ready } from '../support/core-world-ext.mjs'

export function ops(input) {
  const { ctx, world } = input
  const instance = () => ctx.get(CORE_WORLD.services.instance)
  const base = c04Ops(input)
  return {
    ...base,
    /** ownerInputBlocks(session, turn) of the task Session's turn holding the wake with `marker`. */
    async ownerInputFor({ sessionId, marker }) {
      const agent = await world.agentOf(sessionId)
      const events = await world.logEvents(sessionId)
      const index = events.findLastIndex((event) => event.type === CORE_WORLD.userMessage && JSON.stringify(event.data ?? {}).includes(marker))
      if (index < 0) return { found: false }
      const start = events.slice(0, index + 1).findLast((event) => event.type === 'turn/start')
      if (!start || start.data?.turn === undefined) return { found: true, turn: null, blocks: [] }
      const blocks = await instance().manager.ownerInputBlocks(agent.session, start.data.turn)
      return { found: true, turn: start.data.turn, blocks, source: events[index].data?.source ?? null }
    },
  }
}
