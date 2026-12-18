/**
 * The deadline-hold suite's extension of the C-WIRE worker (worker.mjs ENV.extension). It keeps the
 * interactions extension whole (its fixture bundle with the session's own question card, presets and
 * ops) and adds a SIMULATION of DSH 0.3.0-rc.4's Host-side question deadline, because the installed
 * SDK (rc.2) has none. Nothing of the connector is touched; what is simulated is DSH's side only:
 * - `deadlineAsk`: what rc.4's `userQuestions.ask({agent, signal, questions, timeoutMs})` does: a fresh
 *   deadline id, the `user-questions/request` waterfall dispatched with `request.timeout = {id}` (and no
 *   `wait`), and an abort with a UserQuestionError `ASK_TIMED_OUT` after timeoutMs unless the id is
 *   held. The dispatch itself is rc.2's real `userQuestions.ask`, which passes extra request fields
 *   into the waterfall unchanged;
 * - `deadlineMode`: `userQuestions.holdTimeout(agent, id)` stubbed on the service's prototype: `hold`
 *   stops that agent's live deadline for good and answers true (false for an unknown, foreign or
 *   closed id), `false` always answers false, `throw` throws, `absent` removes it (rc.2's surface).
 *   Every call is recorded with the number of the session's cards open at that moment.
 */
import path from 'node:path'
import { pathToFileURL } from 'node:url'
import * as base from 'dsh-connector-test-helpers/connector-world/interactions-extension'
import { RUNTIME_ENV } from 'dsh-connector-test-helpers/dsh/fake-llm-constants'
import { DEADLINE } from './deadline-hold-constants.mjs'

export const bundles = base.bundles
export const overlayRows = base.overlayRows

export async function ops(deps) {
  const { ctx, errorInfo, plain, agentOf } = deps
  const own = await base.ops(deps)
  const { UserQuestionError } = await import(pathToFileURL(path.join(process.env[RUNTIME_ENV], '@deepseek-ai', 'dsh-user-questions', 'lib', 'index.js')).href)
  const cards = globalThis.__fbixFixtures.cards
  const cardCount = (sessionId) => cards.filter((c) => c.sessionId === sessionId).length
  const sim = { mode: DEADLINE.mode.absent, calls: [], deadlines: new Map(), seq: 0 }
  const proto = Object.getPrototypeOf(ctx.get(DEADLINE.service))
  const native = Object.getOwnPropertyDescriptor(proto, DEADLINE.method)

  function holdTimeout(agent, id) {
    const call = { agentId: agent?.id ?? null, id, cardsAtCall: cardCount(agent?.id), result: null, threw: null }
    sim.calls.push(call)
    if (sim.mode === DEADLINE.mode.throw) { call.threw = DEADLINE.throwCode; throw new UserQuestionError(DEADLINE.throwMessage, DEADLINE.throwCode) }
    const d = sim.deadlines.get(id)
    const held = sim.mode === DEADLINE.mode.hold && d !== undefined && !d.closed && d.agentId === agent?.id
    if (held) { clearTimeout(d.timer); d.held = true }
    call.result = held
    return held
  }
  function install(mode) {
    sim.mode = mode
    if (mode === DEADLINE.mode.absent) {
      if (native) Object.defineProperty(proto, DEADLINE.method, native)
      else delete proto[DEADLINE.method]
    } else Object.defineProperty(proto, DEADLINE.method, { value: holdTimeout, configurable: true, writable: true })
  }
  const view = (d) => ({ id: d.id, sessionId: d.agentId, cardsAtStart: d.cardsAtStart, held: d.held, fired: d.fired, settled: d.settled, answer: d.answer, error: d.error })

  return {
    ...own,
    /** Sets the stub's behaviour and clears the recorded calls; answers whether the service now has the method. */
    deadlineMode({ mode }) { install(mode); sim.calls.length = 0; return typeof ctx.get(DEADLINE.service)[DEADLINE.method] === 'function' },
    holdCalls: () => sim.calls,
    /** Asks `questions` for `sessionId` as rc.4 does (timeoutMs given) or with no deadline; does not wait. */
    async deadlineAsk({ sessionId, questions, timeoutMs }) {
      const agent = await agentOf(sessionId)
      const controller = new AbortController()
      const d = { id: DEADLINE.idPrefix + ++sim.seq, agentId: agent.id, cardsAtStart: cardCount(sessionId), held: false, fired: false, closed: false, settled: false, answer: null, error: null, controller }
      sim.deadlines.set(d.id, d)
      if (timeoutMs !== undefined) {
        d.timer = setTimeout(() => { d.fired = true; d.closed = true; controller.abort(new UserQuestionError(DEADLINE.timedOutMessage, DEADLINE.timedOutCode)) }, timeoutMs)
      }
      const request = { agent, signal: controller.signal, questions, ...(timeoutMs !== undefined ? { timeout: { id: d.id } } : {}) }
      ctx.get(DEADLINE.service).ask(request).then((a) => { d.answer = plain(a) }, (e) => { d.error = errorInfo(e) }).finally(() => { d.settled = true; d.closed = true; clearTimeout(d.timer) })
      return { id: d.id }
    },
    deadlineState: ({ id }) => view(sim.deadlines.get(id)),
    /** Ends a question a case leaves open (the caller's signal aborts). */
    deadlineEnd({ id }) { const d = sim.deadlines.get(id); clearTimeout(d?.timer); d?.controller.abort(); return Boolean(d) },
  }
}
