/**
 * The board's task-session capability (DESIGN §41.1, split tasks S03/S04): `fishballInstance.taskSessions`,
 * an additive apiVersion 2 member through which fishball-taskboard, a separate package, hands a new board
 * task to its one ordinary Session. The composition (main/index.js) builds the handoff (task-handoff.js) over
 * the factory with the task role's setup, so every Session made here is role-initialised once with the task id
 * the board preset, bound to that card and given its brief; no other plugin may create one (the owner's decision
 * 2026-12-18: board-only, as boardQueue).
 */
import { WAKE_REFUSAL } from 'fishball-shared/wake-source'
import { boardCallerOf } from '../wake-queue/board.js'
import { NOTICES, observeProducers } from '../wake-queue/notices.js'
import { wakeRefusal } from '../wake-queue/store.js'

export const TASK_SESSIONS = Object.freeze({
  member: 'taskSessions', create: 'taskSessions.create', reserve: 'taskSessions.reserve', ensure: 'taskSessions.ensure',
  withdrawInput: 'taskSessions.withdrawInput', restoreInput: 'taskSessions.restoreInput',
  services: Object.freeze({ agents: 'agents' }),
})

/**
 * @param {object} ctx - core main's row context (caller tracing).
 * @param {{create(request: {taskId: string, brief: object[]}): Promise<{sessionId: string, handle: object}>,
 *   reserve(request: {requestId: string, position: number}): {sessionId: string},
 *   ensure(request: {taskId: string, sessionId: string, requestId: string, position: number, brief: object[]}): Promise<{sessionId: string, admitted: boolean, state: string}>}} handoff
 *   - task-handoff.js createTaskHandoff.
 * @param {(taskId: string) => number} [withdrawInput] - L00: suspends the task Session's pending inbox input for a
 *   whole-task close (main/index.js composes it with the gate/wake driver); default removes nothing.
 * @param {(taskId: string, restore: boolean) => number} [restoreInput] - L00: settles that suspension with the close's
 *   outcome: true restores same-generation foreign input on a refused/overtaken close, false discards it.
 * @returns {Readonly<{reserve(request: {requestId: string, position: number}): {sessionId: string},
 *   create(request: {taskId: string, brief: object[]}): Promise<{sessionId: string, handle: object}>,
 *   ensure(request: {taskId: string, sessionId: string, requestId: string, position: number, brief: object[]}): Promise<{sessionId: string, admitted: boolean, state: string}>,
 *   withdrawInput(taskId: string): number, restoreInput(taskId: string, restore?: boolean): number}>}
 *   `create` authenticates its traced caller as the board producer (board.js boardCallerOf) and
 *   refuses anything else `wake-invalid` before any Session exists; it passes only `taskId` and `brief`
 *   on (core chooses the directory), and answers the handoff's result (the handle's `dispose()` releases the
 *   task) or rejection. `withdrawInput` and `restoreInput` are board-only too: a blank task id (or a non-boolean
 *   `restore`) is `wake-invalid`; they answer how many pending inbox messages were suspended/restored/discarded
 *   (0 for a cold or unknown task Session).
 */
export function createTaskSessionsMember(ctx, handoff, withdrawInput = () => 0, restoreInput = () => 0) {
  observeProducers(ctx)
  const member = Object.freeze({
    [NOTICES.tracker]: NOTICES.trackerOptions,
    /** S04a: the deterministic Session id of one item of a host request; pure, creates nothing. */
    reserve(request) {
      boardCallerOf(ctx, member, this, TASK_SESSIONS.reserve)
      return handoff.reserve({ requestId: request?.requestId, position: request?.position })
    },
    async create(request) {
      boardCallerOf(ctx, member, this, TASK_SESSIONS.create)
      return handoff.create({ taskId: request?.taskId, brief: request?.brief })
    },
    /** S04a: reentrant create/verify/bind/brief under the reserved Session id from actual store and history evidence. */
    async ensure(request) {
      boardCallerOf(ctx, member, this, TASK_SESSIONS.ensure)
      return handoff.ensure({
        taskId: request?.taskId, sessionId: request?.sessionId, requestId: request?.requestId,
        position: request?.position, brief: request?.brief,
      })
    },
    withdrawInput(taskId) {
      boardCallerOf(ctx, member, this, TASK_SESSIONS.withdrawInput)
      if (typeof taskId !== 'string' || taskId === '') throw wakeRefusal(WAKE_REFUSAL.invalid)
      return withdrawInput(taskId)
    },
    restoreInput(taskId, restore = true) {
      boardCallerOf(ctx, member, this, TASK_SESSIONS.restoreInput)
      if (typeof taskId !== 'string' || taskId === '') throw wakeRefusal(WAKE_REFUSAL.invalid)
      if (typeof restore !== 'boolean') throw wakeRefusal(WAKE_REFUSAL.invalid)
      return restoreInput(taskId, restore)
    },
  })
  return member
}
