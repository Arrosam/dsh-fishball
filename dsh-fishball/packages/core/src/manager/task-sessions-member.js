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
  withdrawInput: 'taskSessions.withdrawInput', restoreInput: 'taskSessions.restoreInput', archive: 'taskSessions.archive',
  runCheck: 'taskSessions.runCheck', stopActivity: 'taskSessions.stopActivity', archiveTask: 'taskSessions.archiveTask', reopen: 'taskSessions.reopen',
  services: Object.freeze({ agents: 'agents', workspaceRegistry: 'workspaceRegistry', archivedSessions: 'archivedSessionIds' }),
  registryArchive: 'archiveSession',
  /** L03/L06: DSH's forced archive stops the task Session's own turn, jobs, subagents and active schedules; paused/ended schedules stay. */
  archiveOptions: Object.freeze({ stopActivity: true }),
  archiveError: Object.freeze({ unavailable: 'archive-unavailable', failed: 'archive-failed', unverified: 'archive-unverified' }),
  /** L07/L08: why a controlled owner reopen could not restore the original task Session. */
  reopenError: Object.freeze({
    unavailable: 'task-reopen-unavailable', mismatch: 'task-reopen-mismatch', logMissing: 'task-reopen-log-missing',
    logUnavailable: 'task-reopen-log-unavailable', logUnreadable: 'task-reopen-log-unreadable',
    archiveFailed: 'task-reopen-unarchive-failed', resumeFailed: 'task-reopen-resume-failed',
    /** The Session's turn from before the close has not ended (a tool that never returns); the owner may try again later. */
    stillRunning: 'task-reopen-still-running',
  }),
  /** L06: the hook cancel cause a closing task's live turn is stopped with (never the user's Stop). */
  cancel: Object.freeze({ kind: 'hook', reason: 'fishball-task-close' }),
  agent: Object.freeze({ running: 'running' }),
  /**
   * How long a stop waits for the cancelled turn to end (ms), and the code it answers then. A tool of that turn may never
   * return, and the board's one close queue waits for this answer.
   */
  stopWaitMs: 30_000,
  stopTimeout: 'task-stop-timeout',
})

/** The no-op lifecycle when the member is composed without task-session close controls (tests, older rows). */
const NO_LIFECYCLE = Object.freeze({
  stopActivity(taskId) { return Object.freeze({ ok: true, taskId, sessionId: null, stopped: false }) },
  archiveTask(taskId) {
    return Object.freeze({
      ok: true, taskId, sessionId: null, generation: TASK_SESSION.firstGeneration,
      cleared: Object.freeze({ pending: 0, continuation: false }),
      archive: Object.freeze({ attempted: false, archived: false, code: TASK_SESSIONS.archiveError.unavailable }),
    })
  },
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
 * @param {{stopActivity?: (taskId: string) => Promise<object>, archiveTask?: (taskId: string) => Promise<object>}} [lifecycle]
 *   - L06: main/index.js's task-session close controls: stop the bound original Session's live running turn, and
 *   retire this generation's task wakes/continuation then force-archive that Session. Defaults are no-ops that report
 *   nothing stopped and an un-attempted archive.
 *   L08 `reopen(request)` on the same lifecycle is main/index.js's controlled owner reopen; without it the optional
 *   `reopen` member is not exposed, so an older composition keeps the board's legacy reopen.
 *   L03 `archive`: board-only forced archive of the task's original Session through DSH's workspace registry.
 *   `runCheck(request)` on the same lifecycle is one check of a watch in a Session of its own (check-session.js); optional like `reopen`.
 *   An optional `retireWakes(taskId)` on the same lifecycle retires the task generation's wakes before the L03 archive.
 * @returns {Readonly<{reserve(request: {requestId: string, position: number}): {sessionId: string},
 *   create(request: {taskId: string, brief: object[]}): Promise<{sessionId: string, handle: object}>,
 *   ensure(request: {taskId: string, sessionId: string, requestId: string, position: number, brief: object[]}): Promise<{sessionId: string, admitted: boolean, state: string}>,
 *   withdrawInput(taskId: string): number, restoreInput(taskId: string, restore?: boolean): number,
 *   stopActivity(taskId: string): Promise<{ok: true, taskId: string, sessionId: string|null, stopped: boolean}>,
 *   archiveTask(taskId: string): Promise<{ok: true, taskId: string, sessionId: string|null, generation: number,
 *     cleared: {pending: number, continuation: boolean}, archive: {attempted: boolean, archived: boolean, code?: string}}>,
 *   reopen?(request: {taskId: string, sessionId: string, generation: number}): Promise<{ok: true, taskId: string, sessionId: string, generation: number} | {ok: false, taskId: string, sessionId: string, code: string}>,
 *   archive(request: {taskId: string, sessionId: string}): Promise<object>}>}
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
  const retireWakes = typeof lifecycle?.retireWakes === 'function' ? (taskId) => lifecycle.retireWakes(taskId) : undefined
  const reopen = typeof lifecycle?.reopen === 'function' ? (request) => lifecycle.reopen(request) : undefined
  const runCheck = typeof lifecycle?.runCheck === 'function' ? (request) => lifecycle.runCheck(request) : undefined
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
    /**
     * L08: board-only controlled owner reopen of a closed task's original Session: unarchive it and explicitly load
     * that same ID under a new generation, or fail without creating a replacement. The board commits the new
     * status/generation only after `{ok: true}` so ordinary delivery stays closed while restoration is in doubt.
     */
    ...(runCheck === undefined ? {} : {
      /** One check of a watch, in a Session of its own; board-only. It answers its outcome and rejects only a bad caller or request. */
      async runCheck(request) {
        boardCallerOf(ctx, member, this, TASK_SESSIONS.runCheck)
        const { taskId, text, signal } = request ?? {}
        if (typeof taskId !== 'string' || taskId.trim() === '' || typeof text !== 'string' || text.trim() === '') throw wakeRefusal(WAKE_REFUSAL.invalid)
        return runCheck({ taskId, text, signal })
      },
    }),
    ...(reopen === undefined ? {} : {
      async reopen(request) {
        boardCallerOf(ctx, member, this, TASK_SESSIONS.reopen)
        const taskId = request?.taskId
        const sessionId = request?.sessionId
        const generation = request?.generation
        if (typeof taskId !== 'string' || taskId.trim() === '') throw wakeRefusal(WAKE_REFUSAL.invalid)
        if (typeof sessionId !== 'string' || sessionId.trim() === '') throw wakeRefusal(WAKE_REFUSAL.invalid)
        if (!Number.isSafeInteger(generation) || generation < TASK_SESSION.firstGeneration) throw wakeRefusal(WAKE_REFUSAL.invalid)
        return reopen({ taskId, sessionId, generation })
      },
    }),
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
      if (retireWakes !== undefined) {
        try { await retireWakes(taskId) } catch { /* the archive still proceeds; closing/archived admission refuses old wakes */ }
      }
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
