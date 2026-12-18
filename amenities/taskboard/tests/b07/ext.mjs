/**
 * B07 world ops (child side of ../b07-step-workflow.test.mjs): the system rows' ops plus:
 * - core's taskSessions.create as real core does: a new real DSH session, bound through the board's port, its task
 *   setups run on its Agent; every request/create recorded (b07TaskSessions);
 * - the board's taskPort (check / attach / taskSessionIdFor) called on that same registered port;
 * - one task Session's durable log summary (types, user text, tool calls) for continuity checks;
 * - the fake core's taskCards.isOpen table (file one card question open/closed; list every isOpen call).
 */
import { ops as systemOps } from '../system/ext.mjs'
import { FAKE_CORE, STORE } from '../system/constants.mjs'

const core = () => globalThis[FAKE_CORE.stateKey]
const b07 = () => {
  const state = (core().b07 ??= {})
  state.calls ??= []
  state.cards ??= new Map()
  state.isOpenCalls ??= []
  return state
}
const textOf = (content) => (Array.isArray(content) ? content.map((b) => b?.text ?? '').join('') : String(content ?? ''))

export const ops = (input) => {
  const { world } = input
  const base = systemOps(input)
  const state = b07()
  state.create = async (request) => {
    const call = { request, at: Date.now(), sessionId: null, bind: null }
    state.calls.push(call)
    try {
      const created = await input.ctx.sessionController.create({ cwd: world.cwd })
      call.sessionId = created.sessionId
      const bound = await core().taskPort?.bindTaskSession({ taskId: request.taskId, taskSessionId: created.sessionId })
      call.bind = bound === undefined ? null : JSON.parse(JSON.stringify(bound))
      if (bound?.ok !== true) throw Object.assign(new Error('fbtest B07 bind refused'), { code: bound?.code })
      const agent = await world.agentOf(created.sessionId)
      await core().api.runTaskSetups(agent, request.taskId)
      return { sessionId: created.sessionId, handle: Object.freeze({ dispose() {} }) }
    } catch (error) {
      call.error = { name: error?.name ?? null, code: error?.code ?? null, message: String(error?.message ?? error) }
      throw error
    }
  }
  return {
    ...base,
    /** Every taskSessions.create call: {request, sessionId, bind, error?, at}. */
    b07TaskSessions: () => state.calls,
    /** Files (open true) or closes (false) one card question in the fake taskCards table. */
    b07FileCard({ sessionId, taskId, cardId, questionId, open = true }) {
      state.cards.set(JSON.stringify([sessionId, taskId, cardId, questionId]), open === true)
      return true
    },
    /** Every taskCards.isOpen call recorded so far, by value. */
    b07IsOpenCalls: () => state.isOpenCalls,
    /**
     * Test precondition only (as system/ext.mjs boardSeedArm): seeds one step of a task with a pending main-style
     * projected userFeedback block {id, reason, hook {kind, requestId, question}} in the stored board's one domain.
     */
    async b07SeedStepBlock({ taskId, stepId, reason, question }) {
      const domain = input.ctx.storage.domain.get(STORE.domain)
      const doc = domain.global.get()
      const next = structuredClone(doc)
      const task = next.tasks.find((item) => item.id === taskId)
      const step = task?.procedure?.stages?.flatMap((s) => s.steps).find((item) => item.id === stepId)
      if (!step) throw new Error('fbtest B07 seed: no step ' + stepId)
      const blockId = 'block:b07seed-' + Date.now()
      step.status = 'blocked'
      step.block = { id: blockId, reason, hook: { kind: 'userFeedback', requestId: blockId, question } }
      await domain.global.set({ ...next, revision: doc.revision + 1 })
      core().api.targetsChanged()
      return { ok: true, blockId }
    },
    /** The bound task Session of taskId through the board's port (null: none). */
    b07TaskSessionOf: ({ taskId }) => core().taskPort?.taskSessionIdFor?.(taskId) ?? null,
    /** The board's taskPort.check(args) awaited: its refusal value or {ok: true}; never rejects. */
    b07PortCheck: ({ args }) => core().taskPort.check(args).catch((error) => ({ threw: String(error?.message ?? error) })),
    /** The board's taskPort.attach(args) awaited: its refusal value or {ok: true, bindingId}; never rejects. */
    b07PortAttach: ({ args }) => core().taskPort.attach(args).catch((error) => ({ threw: String(error?.message ?? error) })),
    /** One DSH session's durable log summary: count, event types, user message texts, tool/call names, tool/result errors. */
    async b07History({ sessionId }) {
      const events = await world.logEvents(sessionId)
      return {
        count: events.length,
        types: events.map((e) => e.type),
        userTexts: events.filter((e) => e.type === 'user/message').map((e) => textOf(e.data?.content)),
        toolCalls: events.filter((e) => e.type === 'tool/call').map((e) => ({ callId: e.data?.callId ?? null, name: e.data?.name ?? null })),
        toolResults: events.filter((e) => e.type === 'tool/result').map((e) => ({ callId: e.data?.message?.toolCallId ?? null, isError: e.data?.message?.isError === true })),
      }
    },
  }
}