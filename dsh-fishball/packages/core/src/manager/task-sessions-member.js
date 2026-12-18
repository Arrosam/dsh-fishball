/**
 * The board's task-session capability (DESIGN §41.1, split task S03): `fishballInstance.taskSessions`,
 * an additive apiVersion 2 member through which fishball-taskboard, a separate package, creates the
 * one ordinary Session of a board task. The composition (main/index.js) builds the factory with the
 * task role's setup, so every Session made here is role-initialised once with the task id the board
 * preset; no other plugin may create one (the owner's decision 2026-12-18: board-only, as boardQueue).
 */
import { WAKE_REFUSAL } from 'fishball-shared/wake-source'
import { BOARD_QUEUE } from '../wake-queue/board.js'
import { NOTICES, observeProducers, WakeRefusal, callerOf } from '../wake-queue/notices.js'

export const TASK_SESSIONS = Object.freeze({ member: 'taskSessions', create: 'taskSessions.create' })

/**
 * @param {object} ctx - core main's row context (caller tracing).
 * @param {{create(request: {cwd: string, taskId: string}): Promise<{sessionId: string, handle: object}>}} factory
 *   - task-session.js createTaskSessions, composed with the task role's setup.
 * @returns {Readonly<{create(request: {cwd: string, taskId: string}): Promise<{sessionId: string, handle: object}>}>}
 *   `create` authenticates its traced caller as the board producer (BOARD_QUEUE.producer) and
 *   refuses anything else `wake-invalid` before any Session exists; it passes only `cwd` and `taskId`
 *   on, and answers the factory's result (the handle's `dispose()` releases the task) or rejection.
 */
export function createTaskSessionsMember(ctx, factory) {
  observeProducers(ctx)
  const member = Object.freeze({
    [NOTICES.tracker]: NOTICES.trackerOptions,
    async create(request) {
      const { caller } = callerOf(ctx, member, this, TASK_SESSIONS.create)
      if (caller !== BOARD_QUEUE.producer) throw new WakeRefusal(WAKE_REFUSAL.invalid, TASK_SESSIONS.create)
      return factory.create({ cwd: request?.cwd, taskId: request?.taskId })
    },
  })
  return member
}
