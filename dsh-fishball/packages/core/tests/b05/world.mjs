/**
 * B05 world ops (child side of ../b05-task-turn-ends.test.mjs): the L02 world (./../l02/world.mjs over ../w03/world.mjs: the
 * board stand-in port, task Sessions created by the traced board row, the board's queue open and source view) plus
 * registrations of fishballInstance.boardQueue.onTaskTurnEnd by a chosen caller (the traced board row, another plugin's
 * traced row, the board's member detached from its instance, the service as the harness context sees it, or a board row
 * loaded only to be unloaded), each listener recording every fact it is given. Harness only: no expected value here.
 */
import { CORE_WORLD } from '../support/core-world-names.mjs'
import { loadCaller, rootContext } from '../manager/traced-receiver.mjs'
import { ops as l02Ops } from '../l02/world.mjs'
import { B05_WORLD } from './names.mjs'
export { prepare, ready } from '../l02/world.mjs'

const B = B05_WORLD
const failureOf = (error) => ({ name: error?.name ?? null, code: error?.code ?? null, message: String(error?.message ?? error) })
const clone = (value) => (value === undefined ? null : JSON.parse(JSON.stringify(value)))

export function ops(input) {
  const { ctx } = input
  const base = l02Ops(input)
  const rows = new Map()
  const rowOf = (name) => { if (!rows.has(name)) rows.set(name, rootContext(ctx).then((root) => loadCaller(root, name))); return rows.get(name) }
  /** label → {facts, unsubscribe} */
  const listeners = new Map()
  function listener(label, throwing) {
    const entry = { facts: [], unsubscribe: null }
    listeners.set(label, entry)
    return { entry, fn: (fact) => { entry.facts.push({ fact: clone(fact), at: Date.now() }); if (throwing) throw new Error(B.thrown) } }
  }
  async function queueOf(caller, how) {
    if (how === B.how.root) return ctx.get(CORE_WORLD.services.instance).boardQueue
    return (await rowOf(caller)).instance.boardQueue
  }
  /** The answer of one registration call: {ok, unsubscribe: typeof its return value} or the failure. */
  async function settled(call, entry) {
    try {
      const out = await call()
      if (entry) entry.unsubscribe = out
      return { ok: true, returns: typeof out }
    } catch (error) { return { ok: false, error: failureOf(error) } }
  }
  return {
    ...base,
    /** `caller` registers a recording listener under `label` reached `how` (B05_WORLD.how); `throwing` throws after recording. */
    async b05Subscribe({ label, caller = B.board, how = B.how.member, throwing = false }) {
      const queue = await queueOf(caller, how)
      if (typeof queue?.onTaskTurnEnd !== 'function') return { ok: false, error: { name: null, code: null, message: 'no onTaskTurnEnd member' } }
      const { entry, fn } = listener(label, throwing)
      if (how === B.how.detached) { const { onTaskTurnEnd } = queue; return settled(() => onTaskTurnEnd(fn), entry) }
      return settled(() => queue.onTaskTurnEnd(fn), entry)
    },
    /** The board registers `value` (B05_WORLD.notFunction names it) instead of a function. */
    async b05SubscribeValue({ kind }) {
      const queue = await queueOf(B.board, B.how.member)
      return settled(() => queue.onTaskTurnEnd(B.notFunction[kind]))
    },
    /** A board row loaded only for this: it registers `label`, then the row is unloaded (its context disposed). */
    async b05SubscribeThenUnload({ label }) {
      const row = await loadCaller(await rootContext(ctx), B.board)
      const { entry, fn } = listener(label, false)
      const out = await settled(() => row.instance.boardQueue.onTaskTurnEnd(fn), entry)
      await row.unload()
      return out
    },
    b05Unsubscribe({ label }) {
      const entry = listeners.get(label)
      if (typeof entry?.unsubscribe !== 'function') return false
      entry.unsubscribe()
      return true
    },
    b05Facts: ({ label }) => (listeners.get(label)?.facts ?? []).map((x) => ({ ...x })),
    /** The turn/end events of one Session's log: {seq, turn, reason}. */
    async b05TurnEnds({ sessionId }) { return (await input.world.logEvents(sessionId)).filter((e) => e.type === B.turnEnd).map((e) => ({ seq: e.seq, turn: e.data?.turn ?? null, reason: clone(e.data?.reason) })) },
  }
}
