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

export function ops(input) {
  const { ctx, model, world } = input
  const base = briefOps(input)
  const records = () => model.s07?.calls ?? []
  /** The provider/model/effort of `sessionId`'s conversation requests from record index `from`. */
  const callsOf = (sessionId, from = 0) => records().slice(from).filter((c) => c.sessionId === sessionId).map(({ provider, model: id, effort }) => ({ provider, model: id, effort }))
  let board = null
  const handles = new Map()
  const agentOf = (sessionId) => handles.get(sessionId)?.agent ?? ctx.agents.get(sessionId)
  const opOf = (value) => (value === W.unset ? { op: W.op.unset, path: [...W.settingPath] } : { op: W.op.set, path: [...W.settingPath], value })

  return {
    ...base,
    /** The record index now (a `from` for s07Calls). */
    s07Mark: () => records().length,
    s07Calls: ({ sessionId, from = 0 }) => callsOf(sessionId, from),
    /** One board create of {taskId, brief: [one text block]}; keeps the handle. */
    async s07Create({ taskId, text }) {
      board ??= loadCaller(await rootContext(ctx), W.board)
      const { instance } = await board
      try {
        const out = await instance.taskSessions.create({ taskId, brief: [{ type: W.textType, text }] })
        handles.set(out.sessionId, out.handle)
        return { ok: true, sessionId: out.sessionId }
      } catch (error) { return { ok: false, error: failureOf(error) } }
    },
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
    /**
     * The control: one request DSH's own llm service prepares and sends for {provider, model} with no effort chosen
     * (no Fishball in the path); answers the selection it reached the adapter with.
     */
    async s07Control({ provider, model: id }) {
      const { createUserMessage } = await importRuntime(CORE_WORLD.llm)
      const prepared = await ctx.llm.prepareCall({ provider, model: id })
      const sessionId = W.controlPrefix + crypto.randomUUID()
      const from = records().length
      const message = createUserMessage({ content: [{ type: W.textType, text: W.controlText }], source: { kind: W.userKind } })
      for await (const _chunk of prepared.stream({ ...prepared.config, messages: [message], sessionId })) { /* drained */ }
      return callsOf(sessionId, from)[0] ?? null
    },
    /** Arms (ms > 0) or disarms the provider's slow lookups (./effort-llm.mjs). */
    s07Slow({ ms }) { model.s07.slowMs = ms; model.s07.listDelayArmed = ms > 0; return true },
    /**
     * Saves of core's model setting issued back to back, each started before the previous one settled (W.unset
     * unsets); answers each outcome and the saved value after all.
     */
    async s07SaveMany({ values }) {
      const runs = values.map((value) => ctx.settings.mutate(W.settingsNamespace, [opOf(value)]).then(() => ({ ok: true }), (error) => ({ ok: false, error: failureOf(error) })))
      const outcomes = await Promise.all(runs)
      const row = ctx.settings.describe().find((d) => String(d.ns) === W.settingsNamespace)
      const saved = row?.value?.[W.settingPath[0]]
      return { outcomes, saved: saved === undefined ? W.unset : saved }
    },
    s07LogMark: () => world.logs.length,
    /** Error and warning log lines from index `from`. */
    s07Problems: ({ from }) => world.logs.slice(from).filter((l) => W.logTypes.includes(l.type)).map((l) => ({ name: l.name ?? null, type: l.type, text: String(l.text ?? '') })),
  }
}
