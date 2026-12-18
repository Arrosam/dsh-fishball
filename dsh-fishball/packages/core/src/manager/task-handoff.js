/**
 * The handoff of a new board task to its own Session (DESIGN §41.1, split task S04): one call creates the
 * task's blank ordinary Session, binds the card to it and hands it the card's brief as its first ordinary
 * user message. The board calls it right after its add batch committed, once per created card, and each
 * call is independent of the others.
 *
 * Order matters: the binding is written before the brief is handed over, because the brief starts the task's
 * first turn and every task tool refuses a caller whose Session is not bound to the task (S02). A Session
 * that cannot be bound is disposed and gets no brief, so no unbound task runs.
 *
 * The brief is a plain follow-up (owner decision 2026-12-18), not a wake: it is the Session's first user
 * message, part of its ordinary, compactable history, never pinned in a system prompt or runtime context and
 * never re-sent by this module. Its source is Fishball's own kind, not DSH's `user`, so neither the direct-
 * channel registry (wake-queue/channels.js) nor owner-input extraction (owner-input.js) takes it for the
 * owner's words. `create` resolves once DSH queued it: it never waits for the turn it starts.
 * Recovery of an interrupted handoff is S04a's.
 */
import path from 'node:path'
import { freezeMessage } from '@deepseek-ai/dsh-llm'
import { fishballDirectoryOf } from './session.js'
import { TaskSessionError } from './task-session.js'
import { isTaskId } from './roles.js'
import { TASK_BRIEF } from '../../contracts/constants.js'

export const TASK_HANDOFF = Object.freeze({
  /** Each task's own working directory, `<home>/fishball/tasks/<taskId>` (owner decision 2026-12-18), beside main's. */
  folder: 'tasks',
  /** A user-role message; its id (one per task, so DSH refuses a second pending copy) and source are TASK_BRIEF's. */
  role: 'user',
  text: Object.freeze({
    prefix: 'fishball task handoff: ',
    taskId: 'taskId must be one non-blank path segment',
    brief: 'brief must be a non-empty array of content blocks',
    unavailable: 'Fishball cannot hand off a task: no task board port with bindTaskSession is registered.',
    home: 'Fishball cannot hand off a task: DSH\'s profile home is not available.',
    unbound: 'the task board did not bind the new task session',
    undelivered: 'the bound task session did not take its brief',
    disposeFailed: 'a task session that could not be bound was not disposed (%s)',
  }),
})

const usage = (text) => new TypeError(TASK_HANDOFF.text.prefix + text)

/** A task id names its own folder, so it must not climb out of or alias the tasks folder. */
const isFolderName = (taskId) => isTaskId(taskId) && path.basename(taskId) === taskId && taskId !== '.' && taskId !== '..' && !taskId.includes(path.win32.sep)

/** The bind refusal as a typed error: the board's own code when it gave one. */
function unbound(answer) {
  const code = answer?.ok === false && typeof answer.code === 'string' && answer.code !== '' ? answer.code : TASK_BRIEF.refusal.unbound
  return new TaskSessionError(code, TASK_HANDOFF.text.unbound)
}

/**
 * @param {object} ctx - the owning row's Cordis context; `profileContext` is read on each call.
 * @param {object} options
 * @param {{create(request: {cwd: string, taskId: string}): Promise<{sessionId: string, handle: object}>}} options.sessions -
 *   task-session.js `createTaskSessions`, composed with the task role's setup.
 * @param {() => object|undefined} options.port - the task board port core holds now (main/index.js).
 * @param {{warn: Function}} [options.logger]
 * @returns {Readonly<{create(request: {taskId: string, brief: object[]}): Promise<{sessionId: string, handle: object}>}>}
 *   `create` resolves once the Session exists, the held port bound the card to it and the brief was handed to it.
 *   It rejects with a TypeError for a `taskId` that is not one path segment or an empty or missing `brief` (before
 *   any Session exists); with TaskSessionError `task-session-unavailable` without the profile home, or without a
 *   held port that binds; with TaskSessionError carrying the port's refusal code (else `task-session-unbound`) when
 *   the bind fails; with TaskSessionError `task-brief-undelivered` when DSH refuses the brief after the bind;
 *   otherwise with the Session's own creation error. After a failed bind the new Agent is disposed and nothing is
 *   handed to it.
 */
export function createTaskHandoff(ctx, { sessions, port, logger }) {
  function tasksFolder() {
    const directory = fishballDirectoryOf(ctx)
    if (directory === undefined) throw new TaskSessionError(TASK_BRIEF.refusal.unavailable, TASK_HANDOFF.text.home)
    return path.join(directory, TASK_HANDOFF.folder)
  }

  /** The held port's bind, or a typed refusal; never a rejection of its own. */
  async function bind(taskId, taskSessionId) {
    const held = port()
    if (typeof held?.bindTaskSession !== 'function') return new TaskSessionError(TASK_BRIEF.refusal.unavailable, TASK_HANDOFF.text.unavailable)
    let answer
    try { answer = await held.bindTaskSession({ taskId, taskSessionId }) } catch { return unbound() }
    return answer?.ok === true ? undefined : unbound(answer)
  }

  async function create(request) {
    const taskId = request?.taskId
    const brief = request?.brief
    if (!isFolderName(taskId)) throw usage(TASK_HANDOFF.text.taskId)
    if (!Array.isArray(brief) || brief.length === 0) throw usage(TASK_HANDOFF.text.brief)
    const created = await sessions.create({ cwd: path.join(tasksFolder(), taskId), taskId })
    const refused = await bind(taskId, created.sessionId)
    if (refused) {
      // The refusal is what the caller needs; a failed teardown is only logged.
      await created.handle.dispose().catch((error) => logger?.warn(TASK_HANDOFF.text.disposeFailed, error?.code ?? error?.name))
      throw refused
    }
    // Handed over in the same continuation as the bind's answer. The bind's board write starts the board's own
    // evaluation, so a later producer that routes board wakes to task Sessions must keep the brief ahead of them.
    try {
      created.handle.agent.followup(freezeMessage({
        id: TASK_BRIEF.messageIdPrefix + taskId, role: TASK_HANDOFF.role, content: brief, source: { kind: TASK_BRIEF.sourceKind, taskId },
      }))
    } catch {
      // DSH refused it (the Agent was disposed meanwhile, or a copy is already pending). The card stays bound to the
      // Session; the typed code lets the board report it and recovery (S04a) find it.
      throw new TaskSessionError(TASK_BRIEF.refusal.undelivered, TASK_HANDOFF.text.undelivered)
    }
    return created
  }

  return Object.freeze({ create })
}
