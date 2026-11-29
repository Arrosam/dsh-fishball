/**
 * The host's status rules (contract §3.1; proposal "Status transitions: one host rule table", as
 * changed by the user's decisions of 2026-11-29 and 2026-11-30). Pure: the caller passes the task and
 * the observed state of each of its ACTIVE attached sessions; nothing here reads storage, a clock or a
 * model.
 *
 * - A waiting attached session (it waits on the owner) forces blocked with reason waiting_for_owner,
 *   from any status (forcedBlocked); waiting beats running, as DSH's warning dot beats its spinner.
 * - When no attached session waits and none is unknown, a task blocked for waiting returns to
 *   in_progress (waitEnded); the usual rules then apply. An unknown session moves nothing.
 * - Otherwise a running attached session forces in_progress (forcedInProgress); nobody sets it by hand.
 * - todo leaves only by attach (to in_progress) or by hand to blocked / dropped.
 * - in_progress leaves by hand only when no attached session runs or is unknown, never back to todo.
 * - While any attached session waits or runs, no manual change is allowed from any status: the host
 *   is about to force (or already holds) blocked or in_progress, so a change would be undone at once.
 * - blocked / awaiting_review / done / dropped may go to any other status except in_progress.
 * The same rules serve every manual change (Fishball's tools; the owner's Reopen checks the running
 * lock too); an allowed change applies at once (no change waits for a confirmation; the user, 2026-11-29).
 */
import {
  BLOCKED_REASON, IN_PROGRESS_MANUAL_TARGETS, SESSION_STATE, STATUS, STATUSES, TODO_MANUAL_TARGETS, TRANSITION_CODE, TRANSITION_HINT,
} from './constants.js'
import { anyIn } from './tasks.js'

const inState = (sessions, state) => sessions.filter((session) => session.state === state)
const blockedForWaiting = (task) => task.status === STATUS.blocked && task.blockedReason === BLOCKED_REASON.waitingForOwner

/** Whether a waiting attached session must block this task now, or give its block the waiting reason. */
export const forcedBlocked = (task, sessions) => !blockedForWaiting(task) && anyIn(sessions, SESSION_STATE.waiting)

/** Whether this task's waiting block ends now: no attached session waits, and none is unknown. */
export const waitEnded = (task, sessions) => blockedForWaiting(task)
  && !anyIn(sessions, SESSION_STATE.waiting) && !anyIn(sessions, SESSION_STATE.unknown)

/** Whether an attached session's running state must move this task to in_progress now (rule 1); a wait overrides it. */
export const forcedInProgress = (task, sessions) => task.status !== STATUS.inProgress
  && anyIn(sessions, SESSION_STATE.running) && !anyIn(sessions, SESSION_STATE.waiting)

/** The lock of each host-forcing session state, strongest first (waiting beats running). */
const FORCING_LOCKS = Object.freeze([
  Object.freeze({ state: SESSION_STATE.waiting, code: TRANSITION_CODE.waitingForOwner }),
  Object.freeze({ state: SESSION_STATE.running, code: TRANSITION_CODE.stillRunning }),
])

/**
 * Why the status cannot be changed by hand now, or undefined: a waiting or running session locks
 * any status (the host holds blocked or in_progress); an unknown one locks only in_progress (unknown
 * never moves a task).
 */
function lockOf(task, sessions) {
  for (const { state, code } of FORCING_LOCKS) {
    const holding = inState(sessions, state)
    if (holding.length > 0) return { code, sessions: holding }
  }
  if (task.status === STATUS.inProgress && anyIn(sessions, SESSION_STATE.unknown)) return { code: TRANSITION_CODE.stateUnknown }
  return undefined
}

/** The status lock as the board view shows it (`{code, hint}`), or undefined. */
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

/** The refusal code of a manual change that allowedTargets does not offer, and the sessions behind it. */
function lockedOf(task, to, sessions) {
  if (to === STATUS.inProgress) return { code: task.status === STATUS.todo ? TRANSITION_CODE.startViaAttach : TRANSITION_CODE.inProgressViaRunning }
  return lockOf(task, sessions) ?? { code: TRANSITION_CODE.notAllowed }
}

/**
 * The refusal of a manual status change, or undefined when it is allowed (writing the current
 * status is a no-op, never refused).
 * @param {{task: {id: string, status: string}, to: string, sessions: {bindingId: string, sessionId: string, state: string}[]}} change
 * @returns {undefined | {ok: false, code, taskId, from, to, allowed, hint, sessions?}} `sessions`: the
 *   waiting or running ones behind SESSIONS_WAITING_FOR_OWNER / SESSIONS_STILL_RUNNING
 */
export function transitionRefusal({ task, to, sessions }) {
  if (to === task.status) return undefined
  const allowed = allowedTargets(task, sessions)
  if (allowed.includes(to)) return undefined
  const { code, sessions: holding } = lockedOf(task, to, sessions)
  return {
    ok: false, code, taskId: task.id, from: task.status, to, allowed, hint: TRANSITION_HINT[code],
    ...(holding ? { sessions: holding.map(({ bindingId, sessionId }) => ({ bindingId, sessionId })) } : {}),
  }
}
