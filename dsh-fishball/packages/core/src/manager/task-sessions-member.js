/**
 * The board's task-session capability (DESIGN §41.1, split tasks S03/S04): `fishballInstance.taskSessions`,
 * an additive apiVersion 2 member through which fishball-taskboard, a separate package, hands a new board
 * task to its one ordinary Session. The composition (main/index.js) builds the handoff (task-handoff.js) over
 * the factory with the task role's setup, so every Session made here is role-initialised once with the task id
 * the board preset, bound to that card and given its brief; no other plugin may create one (the owner's decision
 * 2026-12-18: board-only, as boardQueue).
 */
import { boardCallerOf } from '../wake-queue/board.js'
import { NOTICES, observeProducers } from '../wake-queue/notices.js'

export const TASK_SESSIONS = Object.freeze({ member: 'taskSessions', create: 'taskSessions.create' })

/**
 * @param {object} ctx - core main's row context (caller tracing).
 * @param {{create(request: {taskId: string, brief: object[]}): Promise<{sessionId: string, handle: object}>}} handoff
 *   - task-handoff.js createTaskHandoff.
 * @returns {Readonly<{create(request: {taskId: string, brief: object[]}): Promise<{sessionId: string, handle: object}>}>}
 *   `create` authenticates its traced caller as the board producer (board.js boardCallerOf) and
 *   refuses anything else `wake-invalid` before any Session exists; it passes only `taskId` and `brief`
 *   on (core chooses the directory), and answers the handoff's result (the handle's `dispose()` releases the
 *   task) or rejection.
 */
export function createTaskSessionsMember(ctx, handoff) {
  observeProducers(ctx)
  const member = Object.freeze({
    [NOTICES.tracker]: NOTICES.trackerOptions,
    async create(request) {
      boardCallerOf(ctx, member, this, TASK_SESSIONS.create)
      // Not re-checked after creation: the handoff binds through the port held then, and disposes a Session it
      // cannot bind. Recovering a handoff a restart interrupted belongs to S04a/S05.
      return handoff.create({ taskId: request?.taskId, brief: request?.brief })
    },
  })
  return member
}
