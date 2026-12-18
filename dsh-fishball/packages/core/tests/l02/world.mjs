/**
 * L02 world ops (child side of ../l02-board-directed.test.mjs): the W03 world (../w03/world.mjs: the board stand-in port
 * registered through fishballInstance.taskPort.register, task Sessions created by the traced board row, the queue-file
 * watch and each Session's admitted wakes) plus calls of fishballInstance.boardQueue.enqueueForTask by a chosen caller
 * (the traced board row, another plugin's traced row, the board's member detached from its instance, or the service
 * as the harness extension's own context sees it), and the board row's queue open and source view. Harness only.
 */
import { until } from 'fishball-test-helpers/wait'
import { CORE_WORLD } from '../support/core-world-names.mjs'
import { loadCaller, rootContext } from '../manager/traced-receiver.mjs'
import { ops as w03Ops } from '../w03/world.mjs'
import { L02_WORLD } from './names.mjs'
export { prepare, ready } from '../w03/world.mjs'

const L = L02_WORLD
const failureOf = (error) => ({ name: error?.name ?? null, code: error?.code ?? null, message: String(error?.message ?? error) })
async function settled(fn) {
  try { await fn(); return { ok: true } } catch (error) { return { ok: false, error: failureOf(error) } }
}
/** The board's source view (preset state, not core's behaviour): everything current, nothing obsolete. */
const VIEW = Object.freeze({
  isCurrent: () => true, isObsolete: () => false,
  present: (record) => [{ type: L.textBlock, text: String(record?.summary ?? '') }],
  settle: async () => {},
})

export function ops(input) {
  const { ctx, world } = input
  const base = w03Ops(input)
  const rows = new Map()
  const rowOf = (name) => { if (!rows.has(name)) rows.set(name, rootContext(ctx).then((root) => loadCaller(root, name))); return rows.get(name) }
  const queueOf = async (name) => (await rowOf(name)).instance.boardQueue
  return {
    ...base,
    /**
     * S04: a task Session created as the board creates it (taskSessions.create({taskId, brief}) by the traced board row;
     * core binds it through the held stand-in port), answered once its brief's first turn ended and it is idle again.
     */
    async l02CreateTask({ taskId }) {
      try {
        const out = await (await rowOf(L.board)).instance.taskSessions.create({ taskId, brief: L.brief(taskId) })
        const agent = out.handle.agent
        const ended = await until(async () => (await world.logEvents(agent.id)).some((e) => e.type === L.turnEnd), L.turnMs, L.pollMs)
        if (!ended) return { ok: false, error: { message: 'the brief turn of ' + agent.id + ' did not end' } }
        await world.whenIdle(agent)
        return { ok: true, sessionId: out.sessionId }
      } catch (error) { return { ok: false, error: failureOf(error) } }
    },
    /** The traced board row opens its queue capability and registers its source view. */
    async l02BoardReady() {
      const queue = await queueOf(L.board)
      const opened = await settled(() => queue.open())
      return opened.ok ? settled(() => queue.setSource(VIEW)) : opened
    },
    /** enqueueForTask(taskId, events) by `caller` reached `how` (L02_WORLD.how); answers {ok} or the refusal. */
    async l02Enqueue({ caller = L.board, how = L.how.member, taskId, events }) {
      const queue = how === L.how.root ? ctx.get(CORE_WORLD.services.instance).boardQueue : await queueOf(caller)
      if (typeof queue?.enqueueForTask !== 'function') return { ok: false, error: { name: null, code: null, message: 'no enqueueForTask member' } }
      if (how === L.how.detached) { const { enqueueForTask } = queue; return settled(() => enqueueForTask(taskId, events)) }
      return settled(() => queue.enqueueForTask(taskId, events))
    },
  }
}
