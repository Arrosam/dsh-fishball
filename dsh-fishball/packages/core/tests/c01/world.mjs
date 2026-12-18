/**
 * C01 world ops (child side of ../c01-card-issuers.test.mjs, booted DSH with core): Fishball's card tools by role.
 * Composes the S02 world (../task-tools/world.mjs: core's ops plus a preset task port registered through
 * `fishballInstance.taskPort.register`) and the F04a world (../manager/native-ask-world.mjs: DSH's native
 * ask_user_question service observed at its human end). Adds:
 * - `createTask`: a task Session made the S03/S04 way, `fishballInstance.taskSessions.create({taskId, brief})` called
 *   from a loader row named fishball-taskboard (the board producer), so core's task role setup runs for it. Since S04
 *   create needs a held port with bindTaskSession and hands the brief as the first ordinary input, which starts the
 *   task's first turn; createTask waits until that turn ended and the Agent is idle, so it never races a scripted turn;
 * - `cardCall`: one call of a card tool by a session on a path: `step` (scripted model turn), `native`
 *   (`agent.ctx.tools.execute`) or `definition` (the definition DSH resolves for the Agent, with taskId optionally an
 *   own getter or inherited, built here because IPC carries data only);
 * - `cardDeclared`: what one plain turn's first model request declares of the card tools and the native ask tool.
 * The user's pending view is core's own `ui.asks.list()` (core ops `askCards`).
 */
import { randomUUID } from 'node:crypto'
import { until } from 'fishball-test-helpers/wait'
import { CORE_WORLD } from '../support/core-world-names.mjs'
import { loadCaller, rootContext } from '../manager/traced-receiver.mjs'
import { ops as taskToolOps } from '../task-tools/world.mjs'
import { ops as nativeAskOps } from '../manager/native-ask-world.mjs'
import { C01 } from './names.mjs'
export { prepare, ready } from '../support/core-world-ext.mjs'

const textOf = (content) => (Array.isArray(content) ? content.map((b) => b?.text ?? '').join('\n') : null)
const parse = (text) => { try { return JSON.parse(text) } catch { return null } }
const signal = () => new AbortController().signal
const WANTED = new Set([C01.tools.ask, C01.tools.withdraw, C01.native])

/** `args` as given, or with taskId moved to an own getter or onto the prototype (`shape.taskId` its value). */
function shaped(args, shape) {
  const copy = structuredClone(args)
  if (!shape) return copy
  if (shape.kind === C01.argsShape.inherited) return Object.assign(Object.create({ [C01.argument]: shape.taskId }), copy)
  return Object.defineProperty(copy, C01.argument, { get: () => shape.taskId, enumerable: true, configurable: true })
}

export function ops(input) {
  const { ctx, world, model } = input
  const instance = () => ctx.get(CORE_WORLD.services.instance)
  const state = { board: null, handles: new Map() }

  async function viaStep(sessionId, name, args) {
    const callId = randomUUID()
    const from = model.requests.length
    await world.turn(sessionId, [[{ tool: name, args, id: callId }]])
    const requests = model.requests.slice(from).filter((r) => r.sessionId === sessionId)
    const result = requests[1]?.last.filter((m) => m.role === CORE_WORLD.toolRole).at(-1) ?? null
    const logged = (await world.logEvents(sessionId)).find((e) => e.type === C01.toolResultEvent && e.data?.message?.toolCallId === callId)
    return {
      via: C01.via.step, declared: requests[0]?.tools.some((t) => t.name === name) ?? false,
      isError: result?.isError ?? null, text: result?.text ?? null, info: logged?.data?.error ?? null, value: parse(result?.text),
    }
  }

  async function viaNative(agent, name, args) {
    const batch = await agent.ctx.tools.execute({ agent, signal: signal(), calls: [{ type: C01.callType, id: randomUUID(), name, arguments: JSON.stringify(args) }] })
    const [{ result }] = batch.results
    const text = textOf(result.content)
    return { via: C01.via.native, isError: Boolean(result.isError), text, info: result.error?.info ?? null, message: result.error?.message ?? null, value: parse(text) }
  }

  async function viaDefinition(agent, name, args, argsShape) {
    const definition = agent.ctx.tools.get(name, agent)
    if (!definition) return { via: C01.via.definition, resolved: false }
    try {
      return { via: C01.via.definition, resolved: true, threw: false, value: await definition.execute(shaped(args, argsShape), { agent, signal: signal() }) }
    } catch (error) {
      return { via: C01.via.definition, resolved: true, threw: true, name: error?.name ?? null, code: error?.code ?? null, message: String(error?.message ?? error) }
    }
  }

  return {
    ...taskToolOps(input),
    ...nativeAskOps(input),
    surfaceC01: () => ({
      taskSessions: typeof instance()?.taskSessions?.create, register: typeof instance()?.taskTools?.register,
      port: typeof instance()?.taskPort?.register, asks: typeof instance()?.ui?.asks?.list,
    }),
    /** A task Session through the board's taskSessions.create (S03 role setup, S04 brief); answers its id once idle. */
    async createTask({ taskId }) {
      state.board ??= loadCaller(await rootContext(ctx), C01.board)
      const { instance: board } = await state.board
      const { sessionId, handle } = await board.taskSessions.create({ taskId, brief: C01.brief(taskId) })
      state.handles.set(sessionId, handle)
      await until(async () => (await world.logEvents(sessionId)).some((e) => e.type === C01.turnEnd), C01.budget.turnMs, C01.budget.pollMs)
      await world.whenIdle(handle.agent)
      return { sessionId, live: ctx.agents.get(sessionId) === handle.agent }
    },
    /** One call of a card tool by `sessionId` on `via`. */
    async cardCall({ sessionId, via, name, args, argsShape }) {
      if (via === C01.via.step) return viaStep(sessionId, name, args)
      const agent = await world.agentOf(sessionId)
      if (via === C01.via.native) return viaNative(agent, name, args)
      return viaDefinition(agent, name, args, argsShape)
    },
    /** One plain turn: the card and native ask tools its first request declares (name, parameters) and DSH resolves. */
    async cardDeclared({ sessionId }) {
      const agent = await world.agentOf(sessionId)
      const from = model.requests.length
      await world.turn(sessionId)
      const first = model.requests.slice(from).find((r) => r.sessionId === sessionId)
      return {
        declared: (first?.tools ?? []).filter((t) => WANTED.has(t.name)).map((t) => ({ name: t.name, parameters: t.parameters })),
        resolved: [...WANTED].filter((name) => agent.ctx.tools.get(name, agent) !== undefined),
      }
    },
  }
}
