/**
 * S07 world ops (child side of ../task-model-follow.test.mjs), over S04's task world (../manager/task-brief-world.mjs:
 * the board stand-in port, first-turn and owner-turn ops) and core's world ops. What it adds reads public surfaces
 * only: board creates through `fishballInstance.taskSessions.create` by a real row named `fishball-taskboard` (handles
 * kept, so a case can dispose one), DSH's settings service, DSH's default-model selection, DSH's llm service (the
 * control request), session logs, and the reasoning provider's request records (./effort-llm.mjs `model.s07`).
 * Nothing of Fishball's model-following is stubbed.
 */
import { importRuntime } from 'fishball-test-helpers/runtime'
import { ops as briefOps } from '../manager/task-brief-world.mjs'
import { loadCaller, rootContext } from '../manager/traced-receiver.mjs'
import { CORE_WORLD } from '../support/core-world-names.mjs'
import { S07_WORLD } from './constants.mjs'
export { prepare, ready } from '../support/core-world-ext.mjs'

const W = S07_WORLD
const failureOf = (error) => ({ name: error?.name ?? null, code: error?.code ?? null, message: String(error?.message ?? error) })
/** An owner message (DSH's own message factory). */
async function userMessage(text) {
  const { createUserMessage } = await importRuntime(CORE_WORLD.llm)
  return createUserMessage({ content: [{ type: W.textType, text }], source: { kind: W.userKind } })
}
/** A promise with its resolver, and whether something waits on it. */
function gate() {
  const g = { waiting: 0, open: null }
  g.promise = new Promise((resolve) => { g.open = resolve })
  return g
}

export function ops(input) {
  const { ctx, model, world } = input
  const base = briefOps(input)
  const records = () => model.s07?.calls ?? []
  /** The provider/model/effort of `sessionId`'s conversation requests from record index `from`. */
  const callsOf = (sessionId, from = 0) => records().slice(from).filter((c) => c.sessionId === sessionId).map(({ provider, model: id, effort }) => ({ provider, model: id, effort }))
  let board = null
  const handles = new Map()
  const agentOf = (sessionId) => handles.get(sessionId)?.agent ?? ctx.agents.get(sessionId)
  /** One board create; keeps the handle; never throws. */
  async function createTask({ taskId, text }) {
    board ??= loadCaller(await rootContext(ctx), W.board)
    const { instance } = await board
    try {
      const out = await instance.taskSessions.create({ taskId, brief: [{ type: W.textType, text }] })
      handles.set(out.sessionId, out.handle)
      return { ok: true, sessionId: out.sessionId }
    } catch (error) { return { ok: false, error: failureOf(error) } }
  }
  const pendingCreates = new Map()
  /** The gated board port (s07GatePort): binds wait until s07GateOpen; `bound` lists the task sessions waiting or bound. */
  const port = { gate: null, bindings: new Map(), withdraw: null, bound: [] }
  /** turn-stopping hooks by session (s07StopHook). */
  const hooks = new Map()
  /** agent/status and turn ends seen per session since s07Watch. */
  const watches = new Map()

  return {
    ...base,
    /** The record index now (a `from` for s07Calls). */
    s07Mark: () => records().length,
    s07Calls: ({ sessionId, from = 0 }) => callsOf(sessionId, from),
    /** One board create of {taskId, brief: [one text block]}; keeps the handle. */
    s07Create: createTask,
    /** Starts a board create under `key` without waiting for it (s07CreateSettle awaits it). */
    s07CreateStart({ key, taskId, text }) { pendingCreates.set(key, createTask({ taskId, text })); return true },
    async s07CreateSettle({ key }) { const out = await pendingCreates.get(key); pendingCreates.delete(key); return out },
    /**
     * Replaces S04's board stand-in port with one whose bindTaskSession waits until s07GateOpen (board state, not core's
     * behaviour): a create is then held after its Session exists and before its brief is delivered. `on: false`
     * withdraws it (the case then restores S04's port).
     */
    async s07GatePort({ on }) {
      port.withdraw?.()
      port.withdraw = null
      if (!on) return true
      await base.s04Port({ kind: W.portNone })
      port.gate = gate()
      port.withdraw = ctx.get(CORE_WORLD.services.instance).taskPort.register({
        taskSessionIdFor: (taskId) => port.bindings.get(taskId) ?? null,
        taskIdForSession(sessionId) { for (const [taskId, owner] of port.bindings) if (owner === sessionId) return taskId; return null },
        async bindTaskSession({ taskId, taskSessionId }) {
          port.bound.push(taskSessionId)
          port.gate.waiting++
          await port.gate.promise
          port.gate.waiting--
          port.bindings.set(taskId, taskSessionId)
          return { ok: true, revision: port.bindings.size }
        },
      })
      return true
    },
    s07GateState: () => ({ waiting: port.gate?.waiting ?? 0, bound: [...port.bound] }),
    s07GateOpen() { port.gate?.open(); return true },
    /** Queues an owner message as the session's next turn (DSH's followup), e.g. while a turn runs. */
    async s07Followup({ sessionId, text }) { agentOf(sessionId).followup(await userMessage(text)); return true },
    /**
     * One async 'agent/turn-stopping' listener on the session's Agent (`prepend`: before the listeners already there).
     * At its first call it waits until s07StopRelease when `wait`, then steers `text` once, so the loop runs another
     * step in the same turn; then it is removed.
     */
    async s07StopHook({ sessionId, wait, prepend, text }) {
      const agent = agentOf(sessionId)
      const message = await userMessage(text)
      const hook = { fired: 0, steered: false, gate: wait ? gate() : null, turn: null }
      const off = agent.ctx.on(W.turnStopping, async (payload) => {
        if (payload?.agent !== agent || hook.steered) return
        hook.fired++
        hook.turn = payload.turn
        if (hook.gate) { hook.gate.waiting++; await hook.gate.promise; hook.gate.waiting-- }
        hook.steered = true
        off()
        agent.steer(message)
      }, { prepend })
      hooks.set(sessionId, hook)
      return true
    },
    s07StopState: ({ sessionId }) => { const h = hooks.get(sessionId); return { fired: h.fired, waiting: h.gate?.waiting ?? 0, steered: h.steered, turn: h.turn } },
    s07StopRelease({ sessionId }) { hooks.get(sessionId).gate.open(); return true },
    /** Starts recording the session's agent/status changes and turn ends, in order. */
    s07Watch({ sessionId }) {
      const seen = []
      const agent = agentOf(sessionId)
      agent.ctx.on(W.agentStatus, (payload) => { if (payload?.agent === agent) seen.push(payload.status) })
      ctx.on(W.sessionEvent, (session, event) => { if (session.id === sessionId && event.type === W.turnEnd) seen.push(W.turnEnd) })
      watches.set(sessionId, seen)
      return true
    },
    s07Watched: ({ sessionId }) => watches.get(sessionId) ?? [],
    /** handle.dispose() of a created task; answers whether DSH still holds a live Agent for it. */
    async s07Dispose({ sessionId }) {
      await handles.get(sessionId).dispose()
      return { live: ctx.agents.get(sessionId) !== undefined }
    },
    s07Agent: ({ sessionId }) => { const agent = ctx.agents.get(sessionId); return { live: agent !== undefined, status: agent?.status ?? null } },
    /** One owner turn (scripts optional) on a live Agent, main or task; answers its turn ends and its requests' selections. */
    async s07Turn({ sessionId, text, scripts = [] }) {
      await world.whenIdle(agentOf(sessionId))
      const from = records().length
      if (scripts.length) model.queue(sessionId, ...scripts)
      const turn = await base.s04Turn({ sessionId, text })
      return { idle: turn.idle, ends: turn.ends, calls: callsOf(sessionId, from) }
    },
    /** The turn-end reasons in the session's durable log (also after its Agent is disposed). */
    async s07Ends({ sessionId }) { return (await world.logEvents(sessionId)).filter((e) => e.type === W.turnEnd).map((e) => e.data?.reason ?? null) },
    async s07EventCount({ sessionId }) { return (await world.logEvents(sessionId)).length },
    /** DSH's default-model selection (dsh-agent-default-model). */
    s07Default: () => ctx.agentDefaultModel.currentSelection(),
    /** DSH's default-model selection changed live (the world rewrites its pinned overlay row and reconciles). */
    async s07SetDefault({ selection }) { return world.ops.setDshDefaultModel({ selection }) },
    /** Sequential live default changes; answers the last live selection. */
    async s07SetDefaultMany({ selections }) {
      for (const selection of selections) await world.ops.setDshDefaultModel({ selection })
      return ctx.agentDefaultModel.currentSelection()
    },
    /** Core's stored settings row as DSH's settings service reports it (for the stale fishball-core.model check). */
    s07CoreRow() { const row = ctx.settings.describe().find((d) => String(d.ns) === W.settingsNamespace); return row === undefined ? null : { value: row.value ?? null, user: row.user ?? null } },
    /**
     * The control: one request DSH's own llm service prepares and sends for {provider, model} with no effort chosen
     * (no Fishball in the path); answers the selection it reached the adapter with.
     */
    async s07Control({ provider, model: id }) {
      const prepared = await ctx.llm.prepareCall({ provider, model: id })
      const sessionId = W.controlPrefix + crypto.randomUUID()
      const from = records().length
      const message = await userMessage(W.controlText)
      for await (const _chunk of prepared.stream({ ...prepared.config, messages: [message], sessionId })) { /* drained */ }
      return callsOf(sessionId, from)[0] ?? null
    },
    /** Arms (ms > 0) or disarms the provider's slow lookups (./effort-llm.mjs). */
    s07Slow({ ms }) { model.s07.slowMs = ms; model.s07.listDelayArmed = ms > 0; return true },
    /** Waits for the first answer of a provider that started cold; `now` lets it come at once. */
    async s07Answer({ now }) { if (now) model.s07.answer?.(); await model.s07.warm; return true },
    s07LogMark: () => world.logs.length,
    /** Error and warning log lines from index `from`. */
    s07Problems: ({ from }) => world.logs.slice(from).filter((l) => W.logTypes.includes(l.type)).map((l) => ({ name: l.name ?? null, type: l.type, text: String(l.text ?? '') })),
  }
}
