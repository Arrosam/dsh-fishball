/**
 * The host's status rules (contract §3.1; proposal "Status transitions: one host rule table", as
 * changed by the user's decision of 2026-11-29). Pure: the caller passes the task and the observed
 * state of each of its ACTIVE attached sessions; nothing here reads storage, a clock or a model.
 *
 * - A running attached session forces in_progress (forcedInProgress); nobody sets it by hand.
 * - todo leaves only by attach (to in_progress) or by hand to blocked / dropped.
 * - in_progress leaves by hand only when no attached session runs or is unknown, never back to todo.
 * - While any attached session runs, no manual change is allowed from any status: the host is about
 *   to force (or already holds) in_progress, so a change would be undone at once.
 * - blocked / awaiting_review / done / dropped may go to any other status except in_progress.
 * The same rules serve every manual change (Fishball's tools; the owner's Reopen checks the running
 * lock too); an allowed change applies at once (no change waits for a confirmation; the user, 2026-11-29).
 */
import {
  IN_PROGRESS_MANUAL_TARGETS, SESSION_STATE, STATUS, STATUSES, TODO_MANUAL_TARGETS, TRANSITION_CODE, TRANSITION_HINT,
} from './constants.js'
import { anyIn } from './tasks.js'

const inState = (sessions, state) => sessions.filter((session) => session.state === state)

/** Whether an attached session's running state must move this task to in_progress now (rule 1). */
export const forcedInProgress = (task, sessions) => task.status !== STATUS.inProgress && anyIn(sessions, SESSION_STATE.running)

/**
 * Why the status cannot be changed by hand now, or undefined: a running session locks any status
 * (rule 1 holds in_progress); an unknown one locks only in_progress (unknown never moves a task).
 */
function lockOf(task, sessions) {
  const running = inState(sessions, SESSION_STATE.running)
  if (running.length > 0) return { code: TRANSITION_CODE.stillRunning, sessions: running }
  if (task.status === STATUS.inProgress && anyIn(sessions, SESSION_STATE.unknown)) return { code: TRANSITION_CODE.stateUnknown }
  return undefined
}

/** The in_progress lock as the board view shows it (`{code, hint}`), or undefined. */
export function lockView(task, sessions) {
  const lock = lockOf(task, sessions)
  return lock && { code: lock.code, hint: TRANSITION_HINT[lock.code] }
}

/** The statuses a manual change may pick now, the current one excluded; never in_progress (rule 2). */
export function allowedTargets(task, sessions) {
  if (lockOf(task, sessions)) return []
  if (task.status === STATUS.todo) return [...TODO_MANUAL_TARGETS]
  if (task.status === STATUS.inProgress) return [...IN_PROGRESS_MANUAL_TARGETS]
  return STATUSES.filter((status) => status !== task.status && status !== STATUS.inProgress)
}

/** The refusal code of a manual change that allowedTargets does not offer. */
function codeOf(task, to, sessions) {
  if (to === STATUS.inProgress) return task.status === STATUS.todo ? TRANSITION_CODE.startViaAttach : TRANSITION_CODE.inProgressViaRunning
  return lockOf(task, sessions)?.code ?? TRANSITION_CODE.notAllowed
}

/**
 * The refusal of a manual status change, or undefined when it is allowed (writing the current
 * status is a no-op, never refused).
 * @param {{task: {id: string, status: string}, to: string, sessions: {bindingId: string, sessionId: string, state: string}[]}} change
 * @returns {undefined | {ok: false, code, taskId, from, to, allowed, hint, sessions?}}
 */
export function transitionRefusal({ task, to, sessions }) {
  if (to === task.status) return undefined
  const allowed = allowedTargets(task, sessions)
  if (allowed.includes(to)) return undefined
  const code = codeOf(task, to, sessions)
  const running = code === TRANSITION_CODE.stillRunning ? inState(sessions, SESSION_STATE.running) : undefined
  return {
    ok: false, code, taskId: task.id, from: task.status, to, allowed, hint: TRANSITION_HINT[code],
    ...(running ? { sessions: running.map(({ bindingId, sessionId }) => ({ bindingId, sessionId })) } : {}),
  }
}
