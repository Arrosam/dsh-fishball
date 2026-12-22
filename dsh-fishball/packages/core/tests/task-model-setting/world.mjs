/**
 * Task-session model setting: child-side ops of ../task-model-setting.test.mjs, over L08's world (S07's scripted
 * reasoning provider, DSH's real settings, agents and archive). It adds one in-memory board port that knows both
 * tasks and Projects (P4's), so a task Session and a Project Session live side by side. Harness only: nothing of
 * core's model following is stubbed.
 */
import { loadCaller, rootContext } from '../manager/traced-receiver.mjs'
import { ops as reopenOps } from '../l08/world.mjs'
import { P4, briefBlocks, createBoard } from '../project/p4-world.mjs'
export { prepare, ready } from '../support/core-world-ext.mjs'

export function ops(input) {
  const { ctx } = input
  const base = reopenOps(input)
  const board = createBoard()
  let caller
  const boardInstance = async () => (await (caller ??= loadCaller(await rootContext(ctx), P4.board))).instance
  return {
    ...base,
    tmPort() { ctx.get('fishballInstance').taskPort.register(board.port); return true },
    tmTask({ taskId, text }) { board.seedTask(taskId); return base.s07Create({ taskId, text }) },
    async tmProject({ projectId }) {
      const { sessionId, handoff } = board.seedProject(projectId)
      const { projectSessions } = await boardInstance()
      await projectSessions.ensure({ projectId, sessionId, requestId: handoff.requestId, position: 0, brief: briefBlocks(projectId) })
      return { sessionId }
    },
    /** The board's own commits around a close and a reopen (it opens the card only after core's reopen succeeded). */
    tmStanding({ taskId, ...standing }) { Object.assign(board.state.tasks.get(taskId), standing); return true },
  }
}
