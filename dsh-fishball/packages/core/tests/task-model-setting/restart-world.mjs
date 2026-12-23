/**
 * Child-side ops of ../task-model-restart.test.mjs, over the task-model setting world (./world.mjs): the board's committed
 * rows restored after a restart, the board's one creation entry (taskSessions.reserve + ensure by a traced board row), and
 * an owner message to a Session no Agent is live for (resolved through DSH's session controller, as opening it does).
 * Harness only: nothing of core's model following is stubbed.
 */
import { loadCaller, rootContext } from '../manager/traced-receiver.mjs'
import { P4, briefBlocks, createBoard } from '../project/p4-world.mjs'
import { ops as settingOps } from './world.mjs'
export { prepare, ready } from './world.mjs'

export function ops(input) {
  const { ctx, model, world } = input
  const base = settingOps(input)
  const board = createBoard()
  let caller
  const instance = async () => (await (caller ??= loadCaller(await rootContext(ctx), P4.board))).instance
  const clone = (value) => JSON.parse(JSON.stringify(value))
  return {
    ...base,
    /** Registers the board with the rows an earlier run committed ({tasks, projects}, as trBoard answered them). */
    trPort({ tasks = [], projects = [] } = {}) {
      for (const row of tasks) board.state.tasks.set(row.taskId, row)
      for (const row of projects) board.state.projects.set(row.projectId, row)
      ctx.get('fishballInstance').taskPort.register(board.port)
      return true
    },
    trBoard: () => clone({ tasks: [...board.state.tasks.values()], projects: [...board.state.projects.values()] }),
    trCard({ taskId }) { board.seedTask(taskId); return true },
    async trReserve({ requestId, position = 0 }) { return (await instance()).taskSessions.reserve({ requestId, position }).sessionId },
    /** The board's creation entry; answers {ok, sessionId} or the failure. */
    async trEnsure({ taskId, sessionId, requestId, position = 0, text }) {
      try {
        const out = await (await instance()).taskSessions.ensure({ taskId, sessionId, requestId, position, brief: [{ type: 'text', text }] })
        return { ok: true, sessionId: out.sessionId }
      } catch (error) { return { ok: false, code: error?.code ?? null, message: String(error?.message ?? error) } }
    },
    async trProject({ projectId }) {
      const { sessionId, handoff } = board.seedProject(projectId)
      await (await instance()).projectSessions.ensure({ projectId, sessionId, requestId: handoff.requestId, position: 0, brief: briefBlocks(projectId) })
      return sessionId
    },
    trOpen: async ({ sessionId }) => { await world.agentOf(sessionId); return true },
    trLive: ({ sessionId }) => ctx.agents.get(sessionId) !== undefined,
    /** One owner turn, resuming the Session first when it is cold; as s07Turn. */
    async trTurn({ sessionId, text }) { await world.agentOf(sessionId); return base.s07Turn({ sessionId, text }) },
    /** Every conversation request of the Session at any adapter: the count, to prove no other provider was asked. */
    trRequests: ({ sessionId }) => model.requests.filter((request) => request.sessionId === sessionId).map((request) => ({ model: request.model ?? null, texts: request.texts })),
  }
}
