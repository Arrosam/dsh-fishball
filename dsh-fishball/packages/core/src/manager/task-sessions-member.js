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
import { TASK_SESSION } from './task-session.js'

export const TASK_SESSIONS = Object.freeze({
  member: 'taskSessions', create: 'taskSessions.create', reserve: 'taskSessions.reserve', ensure: 'taskSessions.ensure',
  withdrawInput: 'taskSessions.withdrawInput', restoreInput: 'taskSessions.restoreInput',
  stopActivity: 'taskSessions.stopActivity', archiveTask: 'taskSessions.archiveTask',
  services: Object.freeze({ agents: 'agents', workspaceRegistry: 'workspaceRegistry' }),
  /** L06: the hook cancel cause a closing task's live turn is stopped with (never the user's Stop). */
  cancel: Object.freeze({ kind: 'hook', reason: 'fishball-task-close' }),
  agent: Object.freeze({ running: 'running' }),
  /** DSH's native forced archive: the registry writes the archive and then asks providers to stop its work. */
  archive: Object.freeze({ stopActivity: true }),
  archiveCode: Object.freeze({ unavailable: 'archive-unavailable', failed: 'archive-failed', notArchived: 'not-archived' }),
})

/** The no-op lifecycle when the member is composed without task-session close controls (tests, older rows). */
const NO_LIFECYCLE = Object.freeze({
  stopActivity(taskId) { return Object.freeze({ ok: true, taskId, sessionId: null, stopped: false }) },
  archiveTask(taskId) {
    return Object.freeze({
      ok: true, taskId, sessionId: null, generation: TASK_SESSION.firstGeneration,
      cleared: Object.freeze({ pending: 0, continuation: false }),
      archive: Object.freeze({ attempted: false, archived: false, code: TASK_SESSIONS.archiveCode.unavailable }),
    })
  },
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
 * @param {{stopActivity?: (taskId: string) => Promise<object>, archiveTask?: (taskId: string) => Promise<object>}} [lifecycle]
 *   - L06: main/index.js's task-session close controls: stop the bound original Session's live running turn, and
 *   retire this generation's task wakes/continuation then force-archive that Session. Defaults are no-ops that report
 *   nothing stopped and an un-attempted archive.
 * @returns {Readonly<{reserve(request: {requestId: string, position: number}): {sessionId: string},
 *   create(request: {taskId: string, brief: object[]}): Promise<{sessionId: string, handle: object}>,
 *   ensure(request: {taskId: string, sessionId: string, requestId: string, position: number, brief: object[]}): Promise<{sessionId: string, admitted: boolean, state: string}>,
 *   withdrawInput(taskId: string): number, restoreInput(taskId: string, restore?: boolean): number,
 *   stopActivity(taskId: string): Promise<{ok: true, taskId: string, sessionId: string|null, stopped: boolean}>,
 *   archiveTask(taskId: string): Promise<{ok: true, taskId: string, sessionId: string|null, generation: number,
 *     cleared: {pending: number, continuation: boolean}, archive: {attempted: boolean, archived: boolean, code?: string}}>}>}
 *   `create` authenticates its traced caller as the board producer (board.js boardCallerOf) and
 *   refuses anything else `wake-invalid` before any Session exists; it passes only `taskId` and `brief`
 *   on (core chooses the directory), and answers the handoff's result (the handle's `dispose()` releases the
 *   task) or rejection. `withdrawInput` and `restoreInput` are board-only too: a blank task id (or a non-boolean
 *   `restore`) is `wake-invalid`; they answer how many pending inbox messages were suspended/restored/discarded
 *   (0 for a cold or unknown task Session). `stopActivity` and `archiveTask` are board-only and validate a non-blank
 *   task id (`wake-invalid` otherwise) before answering the lifecycle result unchanged.
 */
export function createTaskSessionsMember(ctx, handoff, withdrawInput = () => 0, restoreInput = () => 0, lifecycle = undefined) {
  observeProducers(ctx)
  const stopActivity = typeof lifecycle?.stopActivity === 'function'
    ? (taskId) => lifecycle.stopActivity(taskId) : (taskId) => NO_LIFECYCLE.stopActivity(taskId)
  const archiveTask = typeof lifecycle?.archiveTask === 'function'
    ? (taskId) => lifecycle.archiveTask(taskId) : (taskId) => NO_LIFECYCLE.archiveTask(taskId)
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
    /** L06: stop the task's own live turn (hook cancel, inbox discarded) before its cards are withdrawn. */
    async stopActivity(taskId) {
      boardCallerOf(ctx, member, this, TASK_SESSIONS.stopActivity)
      if (typeof taskId !== 'string' || taskId.trim() === '') throw wakeRefusal(WAKE_REFUSAL.invalid)
      return stopActivity(taskId)
    },
    /** L06: retire this generation's task wakes/continuation, then force-archive the original task Session. */
    async archiveTask(taskId) {
      boardCallerOf(ctx, member, this, TASK_SESSIONS.archiveTask)
      if (typeof taskId !== 'string' || taskId.trim() === '') throw wakeRefusal(WAKE_REFUSAL.invalid)
      return archiveTask(taskId)
    },
  })
  return member
}
