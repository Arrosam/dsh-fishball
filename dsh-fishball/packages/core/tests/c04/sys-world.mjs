/**
 * C04 system world ops (child side of ../c04-task-cards-system.test.mjs, a booted DSH with core): C02's system ops
 * (C01's task Sessions made by the board's taskSessions.create, card calls by path) plus
 * - portC04: the one board port this world holds (taskSessionIdFor / taskIdForSession / taskStanding over the given
 *   bindings) whose feedbackAnswered answers per mode and records every call with taskCards.isOpen of its question at
 *   that moment; each registration gets a generation number;
 * - isOpen: fishballInstance.taskCards.isOpen as the board would call it (offered or not; its value or its throw);
 * - project: a waiting provider with one projected question (a projected, not a stored, card).
 */
import { CORE_WORLD } from '../support/core-world-names.mjs'
import { ops as c02Ops } from '../c02/sys-world.mjs'
import { C04 } from './names.mjs'
export { prepare, ready } from '../support/core-world-ext.mjs'

export function ops(input) {
  const { ctx } = input
  const instance = () => ctx.get(CORE_WORLD.services.instance)
  const base = c02Ops(input)
  const state = { withdraw: null, generation: 0, calls: [], projected: null }
  function openAt(args) { try { return instance()?.taskCards?.isOpen?.(args) ?? null } catch { return null } }
  return {
    ...base,
    /** Withdraws any held port, then registers one over bindings ({taskId: sessionId}) answering feedbackAnswered per mode. */
    async portC04({ bindings = {}, mode = C04.mode.ok }) {
      await base.portWithdraw?.()
      state.withdraw?.()
      state.withdraw = null
      const generation = ++state.generation
      const map = new Map(Object.entries(bindings))
      const port = {
        async check() { return { ok: true } },
        async attach() { return { ok: true, bindingId: 'fbtest-c04-binding' } },
        async bindTaskSession({ taskId, taskSessionId }) { map.set(taskId, taskSessionId); return { ok: true, revision: map.size } },
        taskSessionIdFor: (taskId) => map.get(taskId) ?? null,
        taskIdForSession(sessionId) { for (const [taskId, owner] of map) if (owner === sessionId) return taskId; return null },
        taskStanding: (taskId) => (map.has(taskId) ? { taskSessionId: map.get(taskId), generation: 1, open: true } : null),
      }
      if (mode !== C04.mode.absent) {
        port[C04.method] = async (args) => {
          state.calls.push({ generation, mode, args: structuredClone(args), open: openAt(args) })
          if (mode === C04.mode.reject) throw new Error(C04.rejection)
          return mode === C04.mode.refuse ? { ...C04.answer.refused } : { ...C04.answer.ok }
        }
      }
      try { state.withdraw = instance().taskPort.register(port) } catch (error) { return { ok: false, error: String(error?.message ?? error) } }
      return { ok: true, generation }
    },
    /** Every feedbackAnswered call this process recorded (generation, mode, args, open). */
    feedbackCalls: () => state.calls,
    /** taskCards.isOpen(args) ('undefined' passes no argument). */
    isOpen({ args, none = false }) {
      const cards = instance()?.taskCards
      if (typeof cards?.isOpen !== 'function') return { offered: false }
      try { return { offered: true, value: none ? cards.isOpen() : cards.isOpen(args) } } catch (error) { return { offered: true, threw: String(error?.message ?? error) } }
    },
    /** One projected owner question through fishballInstance.waiting (another source's live decision). */
    project({ question }) {
      state.projected?.()
      const provider = {
        list: () => [{ id: C04.projected.rowId, title: question.question }],
        onChange: () => () => {},
        questions: { list: () => [{ cardId: C04.projected.cardId, askedAt: Date.now(), question }], async onAnswer() {} },
      }
      state.projected = instance().waiting.register(C04.projected.source, provider)
      return true
    },
  }
}
