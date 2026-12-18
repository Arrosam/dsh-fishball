/**
 * C02 system world ops (child side of ../c02-closed-deck-system.test.mjs, booted DSH with core): C01's world ops (task
 * Sessions made by the board's taskSessions.create, card calls by path) plus a board port that also answers Q04's
 * taskStanding, registered through fishballInstance.taskPort.register, so core's task lanes can be stamped and checked.
 */
import { CORE_WORLD } from '../support/core-world-names.mjs'
import { ops as c01Ops } from '../c01/world.mjs'
export { prepare, ready } from '../support/core-world-ext.mjs'

export function ops(input) {
  const { ctx } = input
  const instance = () => ctx.get(CORE_WORLD.services.instance)
  const base = c01Ops(input)
  const state = { withdraw: null }
  return {
    ...base,
    /**
     * Withdraws any held port, then registers one over `bindings` ({taskId: sessionId}) with taskStanding (generation 1,
     * open). `sessionFor` ({taskId: sessionId|null}) skews the task-side reads only: taskSessionIdFor and taskStanding name
     * that Session while taskIdForSession still answers from `bindings` (N2's inconsistent board).
     */
    async portStanding({ bindings = {}, sessionFor = {} }) {
      await base.portWithdraw?.()
      state.withdraw?.()
      const map = new Map(Object.entries(bindings))
      const port = {
        async check() { return { ok: true } },
        async attach() { return { ok: true, bindingId: 'fbtest-c02-binding' } },
        async bindTaskSession({ taskId, taskSessionId }) { map.set(taskId, taskSessionId); return { ok: true, revision: map.size } },
        taskSessionIdFor: (taskId) => (Object.hasOwn(sessionFor, taskId) ? sessionFor[taskId] : map.get(taskId) ?? null),
        taskIdForSession(sessionId) { for (const [taskId, owner] of map) if (owner === sessionId) return taskId; return null },
        taskStanding: (taskId) => (map.has(taskId) ? { taskSessionId: port.taskSessionIdFor(taskId), generation: 1, open: true } : null),
      }
      try { state.withdraw = instance().taskPort.register(port) } catch (error) { return { ok: false, error: String(error?.message ?? error) } }
      return { ok: true }
    },
  }
}
