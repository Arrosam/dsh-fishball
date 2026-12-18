/**
 * F04a world ops (child side of ../native-ask-scope.test.mjs): the native ask_user_question path as
 * DSH runs it. Two observation points:
 * - DSH's own pending native question: the user-questions/request waterfall request DSH's typert gateway
 *   holds for an owner client (`typertGateway.getPendingRemoteEvents()`, what the session controller
 *   reports as pending `question` input), by owning Agent.
 * - The human end: one answerer composed first on that waterfall (the seam DSH's UI and SDK answerers
 *   use). It records each request that reaches `ctx.userQuestions` (owner, questions), passes it on to
 *   DSH unchanged, and when the case answers it settles the request with that answer and withdraws
 *   the gateway's pending copy, as an owner client answering would.
 * The tool, its registry roots, the service and the gateway are DSH's and Fishball's real ones.
 */
import { randomUUID } from 'node:crypto'
import { importRuntime } from 'fishball-test-helpers/runtime'
import { until } from 'fishball-test-helpers/wait'
import { CORE_WORLD } from '../support/core-world-names.mjs'
import { ops as coreOps } from '../support/core-world-ext.mjs'
export { prepare, ready } from '../support/core-world-ext.mjs'

const NATIVE_ASK = Object.freeze({
  tool: 'ask_user_question', request: 'user-questions/request', callType: 'tool-call',
  via: Object.freeze({ step: 'step', direct: 'direct' }),
  state: Object.freeze({ pending: 'pending', answered: 'answered', aborted: 'aborted' }),
  answered: 'fbtest: answered by the human end',
  budget: Object.freeze({ waitMs: 15_000, pollMs: 50 }),
})

export function ops(input) {
  const { ctx, world, model } = input
  /** Every request the native service handed to the answerer, in arrival order. */
  const questions = []
  const answers = new Map()
  const calls = new Map()
  const mounts = new Map()
  const handled = []

  ctx.on(NATIVE_ASK.request, (request, next) => {
    const entry = {
      index: questions.length, state: NATIVE_ASK.state.pending,
      agentId: request.agent ? String(request.agent.id) : null,
      sessionId: request.agent ? String(request.agent.session.id) : null,
      origin: request.agent?.session.header.origin ?? null,
      questions: request.questions,
    }
    questions.push(entry)
    // DSH's later answerers see the same request object; this signal lets the human end withdraw them.
    const human = new AbortController()
    const caller = request.signal
    request.signal = caller ? AbortSignal.any([caller, human.signal]) : human.signal
    caller?.addEventListener('abort', () => { entry.state = NATIVE_ASK.state.aborted }, { once: true })
    const answer = Promise.withResolvers()
    answers.set(entry.index, (value) => {
      entry.state = NATIVE_ASK.state.answered
      answer.resolve(value)
      setImmediate(() => human.abort(new Error(NATIVE_ASK.answered)))
    })
    const delegated = next()
    delegated.catch(() => {})
    return Promise.race([answer.promise, delegated])
  }, { prepend: true, global: true })

  /** The owning Agent ids of DSH's own pending native questions (the gateway's held requests). */
  const nativePending = () => ctx.typertGateway.getPendingRemoteEvents().filter(({ event }) => event === NATIVE_ASK.request).map(({ agentId }) => String(agentId))

  const requestsFrom = (sessionId, from) => model.requests.slice(from).filter((r) => r.sessionId === sessionId)
  const toolText = (result) => result.content.map((block) => block.text ?? '').join('\n')

  /** One ask_user_question call, left running: the model's ToolStep in a turn, or step-less tools.execute. */
  async function begin({ sessionId, via, args }) {
    const agent = await world.agentOf(sessionId)
    const callId = randomUUID()
    const from = model.requests.length
    if (via === NATIVE_ASK.via.step) {
      await world.ops.startTurn({ sessionId, scripts: [[{ tool: NATIVE_ASK.tool, args, id: callId }]] })
      const settled = (async () => {
        await until(() => requestsFrom(sessionId, from).length > 0, NATIVE_ASK.budget.waitMs, NATIVE_ASK.budget.pollMs)
        return world.whenIdle(agent)
      })()
      calls.set(callId, { via, sessionId, from, settled })
    } else {
      const settled = agent.ctx.tools.execute({
        agent, signal: new AbortController().signal,
        calls: [{ type: NATIVE_ASK.callType, id: callId, name: NATIVE_ASK.tool, arguments: JSON.stringify(args) }],
      })
      calls.set(callId, { via, sessionId, from, settled })
    }
    return callId
  }

  /** The settled call: what its model request declared and the tool result each path returned. */
  async function finish({ callId }) {
    const call = calls.get(callId)
    const timeout = Symbol('timeout')
    const value = await Promise.race([call.settled, new Promise((resolve) => setTimeout(resolve, NATIVE_ASK.budget.waitMs, timeout))])
    if (value === timeout) return { settled: false }
    calls.delete(callId)
    if (call.via === NATIVE_ASK.via.direct) {
      const [{ result }] = value.results
      return { settled: true, isError: Boolean(result.isError), text: toolText(result) }
    }
    const [first, next] = requestsFrom(call.sessionId, call.from)
    const result = next?.last.filter((m) => m.role === CORE_WORLD.toolRole).at(-1) ?? null
    return {
      settled: true, declarations: first?.tools.map((t) => ({ name: t.name, description: t.description })) ?? null,
      isError: result?.isError ?? null, text: result?.text ?? null,
    }
  }

  return {
    ...coreOps(input),
    begin, finish,
    /** One complete call, for a path expected to settle without a human answer. */
    async attempt(args) { return finish({ callId: await begin(args) }) },
    questions: () => questions,
    nativePending,
    async waitNativePending({ count }) {
      await until(() => nativePending().length === count, NATIVE_ASK.budget.waitMs, NATIVE_ASK.budget.pollMs)
      return nativePending()
    },
    async waitQuestions({ count }) {
      await until(() => questions.length >= count, NATIVE_ASK.budget.waitMs, NATIVE_ASK.budget.pollMs)
      return questions
    },
    answer({ index, answer }) { answers.get(index)(answer); answers.delete(index); return true },
    /**
     * A late same-name ask_user_question: on one live Agent (Agent-local) when `sessionId` is given,
     * else on the host. Answers `{ok}` or the registration error DSH raised.
     */
    async define({ sessionId, key, description }) {
      const { defineTool } = await importRuntime(CORE_WORLD.tools)
      const scope = sessionId ? (await world.agentOf(sessionId)).ctx : ctx
      try {
        mounts.set(key, scope.tools.register(defineTool({
          name: NATIVE_ASK.tool, description, parameters: {},
          output: { schema: { type: 'string' }, render: (_args, text) => [{ type: 'text', text }] },
          execute: (_args, { toolStep }) => { handled.push({ key, step: Boolean(toolStep) }); return description },
        })))
      } catch (error) { return { ok: false, error: world.errorInfo(error) } }
      return { ok: true }
    },
    async undefine({ key }) { await mounts.get(key)(); mounts.delete(key); return true },
    handled: () => handled,
  }
}
