/**
 * L03 test-only stand-in for core's board-only fishballInstance.taskSessions.archive({taskId, sessionId})
 * (planned contract): records each call and the simulated archived Session, answers
 * {ok:true, taskId, sessionId, archived:true}. Also offers the optional withdrawInput/restoreInput no-ops so a
 * stand-in taskSessions object satisfies the whole-task close contract as existing fake cores do.
 */
export function archiveStandIn() {
  const calls = []
  const archived = new Set()
  const taskSessions = Object.freeze({
    async archive(request) {
      const taskId = request?.taskId
      const sessionId = request?.sessionId
      calls.push({ taskId, sessionId, at: Date.now() })
      if (typeof sessionId === 'string') archived.add(sessionId)
      return { ok: true, taskId, sessionId, archived: true }
    },
    withdrawInput: () => 0,
    restoreInput: () => 0,
  })
  return { taskSessions, calls, archived }
}
