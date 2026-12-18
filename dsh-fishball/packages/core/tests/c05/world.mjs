/**
 * C05 world ops (child side of ../c05-silent-history-system.test.mjs, booted DSH with core): C02's system world ops
 * (../c02/sys-world.mjs: C01's task Sessions made by the board's taskSessions.create, card calls, core's ops) plus:
 * - `c05Port`: the stand-in board port (preset, unrelated to the behaviour under test): bindTaskSession, T03's lookups,
 *   Q04's taskStanding (generation 1, open) and, by `mode`, R6's taskTitle answering from a title table (null for an id
 *   the table lacks), answering undefined, or absent. Bindings and titles are handed back in after a restart, since
 *   the port lives in this process. `c05SetTitle` renames a card in the table (the board's title edit).
 * - read-only observers of main: `c05Records` (the C05 plugin records in a Session's durable log, with their append
 *   time; reading the log never opens the Session's Agent), `c05Natives` (the
 *   native copy messages: user/message with the copy source kind), `c05Main` (turn starts, request count, Agent status
 *   and inbox), `c05Query` (fishballInstance.manager.answerCopies over the live Agent's session) and `c05OwnerInput`
 *   (fishballInstance.manager.ownerInputBlocks of one turn). Nothing here writes a copy record or message.
 */
import { CORE_WORLD } from '../support/core-world-names.mjs'
import { ops as c02Ops } from '../c02/sys-world.mjs'
import { C05 } from './names.mjs'
export { prepare, ready } from '../support/core-world-ext.mjs'

const D = C05.dsh
const textOf = (content) => (Array.isArray(content) ? content.map((b) => b?.text ?? '').join('\n') : String(content ?? ''))
const messageView = (m) => ({ id: m?.id ?? null, role: m?.role ?? null, source: m?.source ?? null, text: textOf(m?.content) })
const thrown = (error) => ({ thrown: String(error?.message ?? error) })

export function ops(input) {
  const { ctx, world, model } = input
  const base = c02Ops(input)
  const instance = () => ctx.get(CORE_WORLD.services.instance)
  const state = { bindings: new Map(), titles: {}, withdraw: null }

  function makePort(mode) {
    const { bindings } = state
    const port = {
      async check() { return { ok: true } },
      async attach() { return { ok: true, bindingId: C05.bindingId } },
      async bindTaskSession({ taskId, taskSessionId }) { bindings.set(taskId, taskSessionId); return { ok: true, revision: bindings.size } },
      taskSessionIdFor: (taskId) => bindings.get(taskId) ?? null,
      taskIdForSession(sessionId) { for (const [taskId, owner] of bindings) if (owner === sessionId) return taskId; return null },
      taskStanding: (taskId) => (bindings.has(taskId) ? { taskSessionId: bindings.get(taskId), generation: C05.generation, open: true } : null),
    }
    if (mode === C05.titleMode.table) port.taskTitle = (taskId) => (Object.hasOwn(state.titles, taskId) ? state.titles[taskId] : null)
    if (mode === C05.titleMode.undefined) port.taskTitle = () => undefined
    return port
  }
  /** Session events of the durable log (DSH's persistence after a flush). */
  const events = (sessionId) => world.logEvents(sessionId)

  return {
    ...base,
    /** Withdraws any held port, then registers the stand-in over `bindings` ({taskId: sessionId}) and `titles` ({taskId: title}). */
    async c05Port({ mode, bindings = {}, titles = {} }) {
      await base.portWithdraw?.()
      state.withdraw?.()
      for (const [taskId, sessionId] of Object.entries(bindings)) state.bindings.set(taskId, sessionId)
      state.titles = { ...titles }
      try { state.withdraw = instance().taskPort.register(makePort(mode)) } catch (error) { return { ok: false, error: String(error?.message ?? error) } }
      return { ok: true }
    },
    c05SetTitle({ taskId, title }) { state.titles[taskId] = title; return true },
    /** The C05 plugin records of `sessionId`'s durable log: {seq, ignorable, data}. */
    async c05Records({ sessionId }) {
      return (await events(sessionId)).filter((e) => e.type === C05.record.type).map((e) => ({ seq: e.seq, time: e.time, ignorable: e.ignorable === true, data: e.data }))
    },
    /** The native copy messages of `sessionId`'s durable log (user/message whose source kind is the copy's): {seq, data}. */
    async c05Natives({ sessionId }) {
      return (await events(sessionId)).filter((e) => e.type === D.userMessage && (e.data?.source?.kind === C05.native.sourceKind || String(e.data?.id ?? '').startsWith(C05.native.idPrefix))).map((e) => ({ seq: e.seq, data: e.data }))
    },
    /** Main's turn starts ({seq, turn}), its model request count so far, and (live Agent only) status and inbox. */
    async c05Main({ sessionId }) {
      const log = await events(sessionId)
      const agent = ctx.agents.get(sessionId)
      return {
        turns: log.filter((e) => e.type === D.turnStart).map((e) => ({ seq: e.seq, turn: e.data?.turn ?? null })),
        requests: model.requests.filter((r) => r.sessionId === sessionId).length,
        live: Boolean(agent), status: agent?.status ?? null,
        nextTurn: (agent?.inbox?.nextTurn ?? []).map(messageView), nextStep: (agent?.inbox?.nextStep ?? []).map(messageView),
      }
    },
    /** R2: fishballInstance.manager.answerCopies over the live Agent's session of `sessionId`. */
    async c05Query({ sessionId }) {
      const agent = await world.agentOf(sessionId)
      try { return { value: await instance().manager.answerCopies(agent.session) } } catch (error) { return thrown(error) }
    },
    /** R5: fishballInstance.manager.ownerInputBlocks of `turn` over the live Agent's session of `sessionId`. */
    async c05OwnerInput({ sessionId, turn }) {
      const agent = await world.agentOf(sessionId)
      try { return { value: await instance().manager.ownerInputBlocks(agent.session, turn) } } catch (error) { return thrown(error) }
    },
  }
}
