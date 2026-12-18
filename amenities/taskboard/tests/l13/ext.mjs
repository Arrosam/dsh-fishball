/**
 * L13 world ops (child side of ../l13-main-record-read.test.mjs): the L06 world ops (fake core switches, calls and
 * stored board snapshot) plus the L13 recording proxy's calls and read-only observations of a session's durable
 * log, model requests and assembled prompt. Observation only; no product behaviour is restated.
 */
import { ops as l06Ops } from '../l06/ext.mjs'
import { state as coreState } from '../system/fake-core.mjs'
import { s04State } from '../s04/fake-core-sessions.mjs'

export const ops = (input) => {
  const { world, model } = input
  const base = l06Ops(input)
  const calls = () => coreState.l13?.calls ?? []
  const requestCount = (sessionId) => {
    const requests = model?.requests
    return Array.isArray(requests) ? requests.filter((r) => r.sessionId === sessionId).length : null
  }
  return {
    ...base,
    l13Calls: ({ from = 0 } = {}) => calls().slice(from),
    l13CallCount: () => calls().length,
    l13ResetCalls() { if (coreState.l13) coreState.l13.calls = []; return true },
    async l13LogCount({ sessionId }) { return (await world.logEvents(sessionId)).length },
    async l13LogHas({ sessionId, mark }) { return JSON.stringify(await world.logEvents(sessionId)).includes(mark) },
    l13RequestCount: ({ sessionId }) => requestCount(sessionId),
    /** Binds a real DSH task Session through the board's port and runs the task role setups (own tools registered). */
    async l13TaskSession({ sessionId, taskId }) {
      const port = s04State().port
      if (!port) return null
      coreState.taskPort = port
      const bound = await port.bindTaskSession({ taskId, taskSessionId: sessionId })
      await coreState.api.runTaskSetups(await world.agentOf(sessionId), taskId)
      return bound
    },
  }
}
