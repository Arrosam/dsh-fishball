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
import { isFolderName } from './task-handoff.js'
import { NOTICES, observeProducers } from '../wake-queue/notices.js'
import { wakeRefusal } from '../wake-queue/store.js'

export const TASK_SESSIONS = Object.freeze({
  member: 'taskSessions', create: 'taskSessions.create', reserve: 'taskSessions.reserve', ensure: 'taskSessions.ensure',
  withdrawInput: 'taskSessions.withdrawInput', restoreInput: 'taskSessions.restoreInput', archive: 'taskSessions.archive', reopen: 'taskSessions.reopen',
  services: Object.freeze({ agents: 'agents', workspaceRegistry: 'workspaceRegistry', archivedSessions: 'archivedSessionIds' }),
  registryArchive: 'archiveSession',
  /** L03: DSH's forced archive stops the task Session's own turn, jobs, subagents and active schedules; paused/ended schedules stay. */
  archiveOptions: Object.freeze({ stopActivity: true }),
  archiveError: Object.freeze({ unavailable: 'archive-unavailable', failed: 'archive-failed', unverified: 'archive-unverified' }),
})

/**
 * @param {object} ctx - core main's row context (caller tracing).
 * @param {{create(request: {taskId: string, brief: object[]}): Promise<{sessionId: string, handle: object}>,
 *   reserve(request: {requestId: string, position: number}): {sessionId: string},
 *   ensure(request: {taskId: string, sessionId: string, requestId: string, position: number, brief: object[]}): Promise<{sessionId: string, admitted: boolean, state: string}>,
 *   reopen(request: {taskId: string, sessionId: string}): Promise<{ok: true, taskId: string, sessionId: string} | {ok: false, code: string, taskId: string, sessionId: string}>}} handoff
 *   - task-handoff.js createTaskHandoff.
 * @param {(taskId: string) => number} [withdrawInput] - L00: suspends the task Session's pending inbox input for a
 *   whole-task close (main/index.js composes it with the gate/wake driver); default removes nothing.
 * @param {(taskId: string, restore: boolean) => number} [restoreInput] - L00: settles that suspension with the close's
 *   outcome: true restores same-generation foreign input on a refused/overtaken close, false discards it.
 *   L03 `archive`: board-only forced archive of the task's original Session through DSH's workspace registry.
 * @returns {Readonly<{reserve(request: {requestId: string, position: number}): {sessionId: string},
 *   create(request: {taskId: string, brief: object[]}): Promise<{sessionId: string, handle: object}>,
 *   ensure(request: {taskId: string, sessionId: string, requestId: string, position: number, brief: object[]}): Promise<{sessionId: string, admitted: boolean, state: string}>,
 *   withdrawInput(taskId: string): number, restoreInput(taskId: string, restore?: boolean): number,
 *   archive(request: {taskId: string, sessionId: string}): Promise<object>}>}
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
    /**
     * L07: controlled reopen of a closed task's original Session, after the board verified the owner's request and
     * before the board commits its new generation. Board-only (the traced caller must be the board producer). It
     * validates the board's closed, non-closing binding to this Session, unarchives only that id, and resumes the
     * original id through the task role at main's current model; it never creates a replacement Session.
     * @param {{taskId: string, sessionId: string}} request - the original committed task Session id, never a worker's.
     * @returns {Promise<{ok: true, taskId: string, sessionId: string}
     *   | {ok: false, code: string, taskId: string, sessionId: string}>}
     */
    async reopen(request) {
      boardCallerOf(ctx, member, this, TASK_SESSIONS.reopen)
      const taskId = request?.taskId
      const sessionId = request?.sessionId
      if (!isFolderName(taskId)) throw wakeRefusal(WAKE_REFUSAL.invalid)
      if (typeof sessionId !== 'string' || sessionId.trim() === '') throw wakeRefusal(WAKE_REFUSAL.invalid)
      return handoff.reopen({ taskId, sessionId })
    },
    /**
     * L03: archive one task's original Session with DSH's native archive, forcing activity to stop, then verify the
     * durable archive set names that same id. Resolution of archiveSession is not proof enough: a provider may reject
     * or the registry may not list the id, and the close must keep its incomplete stage instead of claiming success.
     * @param {{taskId: string, sessionId: string}} request - the original committed task Session id, never a worker's.
     * @returns {Promise<{ok: true, taskId: string, sessionId: string, archived: true}
     *   | {ok: false, code: string, taskId: string, sessionId: string}>}
     */
    async archive(request) {
      boardCallerOf(ctx, member, this, TASK_SESSIONS.archive)
      const taskId = request?.taskId
      const sessionId = request?.sessionId
      if (typeof taskId !== 'string' || taskId.trim() === '') throw wakeRefusal(WAKE_REFUSAL.invalid)
      if (typeof sessionId !== 'string' || sessionId.trim() === '') throw wakeRefusal(WAKE_REFUSAL.invalid)
      const refused = (code) => ({ ok: false, code, taskId, sessionId })
      let registry
      try { registry = ctx.get(TASK_SESSIONS.services.workspaceRegistry) } catch { registry = undefined }
      if (typeof registry?.[TASK_SESSIONS.registryArchive] !== 'function') return refused(TASK_SESSIONS.archiveError.unavailable)
      try { await registry[TASK_SESSIONS.registryArchive](sessionId, TASK_SESSIONS.archiveOptions) }
      catch { return refused(TASK_SESSIONS.archiveError.failed) }
      let archived = false
      try { archived = Array.isArray(registry[TASK_SESSIONS.services.archivedSessions]) && registry[TASK_SESSIONS.services.archivedSessions].includes(sessionId) }
      catch { archived = false }
      return archived ? { ok: true, taskId, sessionId, archived: true } : refused(TASK_SESSIONS.archiveError.unverified)
    },
  })
  return member
}
