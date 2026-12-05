/**
 * The host's status rules (contract §3.1; proposal "Status transitions: one host rule table", as
 * changed by the user's decisions of 2026-11-29 and 2026-11-30). Pure: the caller passes the task and
 * the observed state of each of its ACTIVE attached sessions; nothing here reads storage, a clock or a
 * model.
 *
 * - done and dropped are closed: no attached session's state moves them (the user, 2026-11-30); only
 *   a manual change (Fishball's done ↔ dropped, or the owner's Reopen to todo) leaves them.
 * - A waiting attached session (it waits on the owner) forces an open task (todo, in_progress,
 *   blocked, awaiting_review) to blocked with reason waiting_for_owner (forcedBlocked); waiting beats
 *   running, as DSH's warning dot beats its spinner.
 * - When no attached session waits and none is unknown, a task blocked for waiting returns to
 *   in_progress (waitEnded); the usual rules then apply. An unknown session moves nothing.
 * - Otherwise a running attached session forces an open task to in_progress (forcedInProgress): a
 *   hand-set or expired block and awaiting_review (rework) included. Nobody sets in_progress by hand.
 * - A manual change follows MANUAL_TARGETS (constants.js) and nothing else.
 * - While any attached session of an open task waits or runs, no manual change to another open
 *   status is allowed: the host is about to force (or already holds) blocked or in_progress, so it
 *   would be undone at once. Closing (done, dropped) is always allowed: it stops and detaches every
 *   attached session first (close.js), so a closed task never has one.
 * - in_progress leaves by hand to an open status only when no attached session is unknown either.
 * The same rules serve every manual change (Fishball's tools); an allowed change applies at once (no change waits for a confirmation; the user, 2026-11-29).
 */
import { BLOCKED_REASON, CLOSED_STATUSES, SESSION_STATE, STATUS } from './constants/statuses.js'
import { MANUAL_TARGETS, TRANSITION_CODE, TRANSITION_HINT } from './constants/transitions.js'
import { anyIn } from './bindings.js'
import { currentSteps, isComplete } from './procedure-snapshot.js'

const inState = (sessions, state) => sessions.filter((session) => session.state === state)
/** Whether attached sessions may move this task's status: not done or dropped (the user, 2026-11-30). */
const isOpen = (task) => !CLOSED_STATUSES.includes(task.status)
/** Whether the host holds this task blocked for a wait (its end returns it to in_progress). */
export const blockedForWaiting = (task) => task.status === STATUS.blocked && task.blockedReason === BLOCKED_REASON.waitingForOwner

/** Whether a waiting attached session must block this open task now, or give its block the waiting reason. */
export const forcedBlocked = (task, sessions) => isOpen(task) && !blockedForWaiting(task) && anyIn(sessions, SESSION_STATE.waiting)

/** Whether this task's waiting block ends now: no attached session waits, and none is unknown. */
export const waitEnded = (task, sessions) => blockedForWaiting(task)
  && !anyIn(sessions, SESSION_STATE.waiting) && !anyIn(sessions, SESSION_STATE.unknown)

/** Whether an attached session's running state must move this open task to in_progress now (rule 1); a wait overrides it. */
export const forcedInProgress = (task, sessions) => isOpen(task) && task.status !== STATUS.inProgress
  && anyIn(sessions, SESSION_STATE.running) && !anyIn(sessions, SESSION_STATE.waiting)

/** The lock of each host-forcing session state, strongest first (waiting beats running). */
const FORCING_LOCKS = Object.freeze([
  Object.freeze({ state: SESSION_STATE.waiting, code: TRANSITION_CODE.waitingForOwner }),
  Object.freeze({ state: SESSION_STATE.running, code: TRANSITION_CODE.stillRunning }),
])

/**
 * Why the status cannot be changed by hand now, or undefined: a waiting or running session locks
 * an open task (the host holds blocked or in_progress); an unknown one locks only in_progress
 * (unknown never moves a task). A closed task is never locked: the host does not move it.
 */
function lockOf(task, sessions, to) {
  if (!isOpen(task)) return undefined
  for (const { state, code } of FORCING_LOCKS) {
    const holding = inState(sessions, state)
    if (holding.length > 0) return { code, sessions: holding }
  }
  if ((task.status === STATUS.inProgress || task.status === STATUS.watching || to === STATUS.watching) && anyIn(sessions, SESSION_STATE.unknown)) return { code: TRANSITION_CODE.stateUnknown }
  return undefined
}

/** The status lock as the board view shows it (`{code, hint}`), or undefined. */
export function lockView(task, sessions) {
  const lock = lockOf(task, sessions)
  return lock && { code: lock.code, hint: TRANSITION_HINT[lock.code] }
}

/**
 * Whether a procedure task's manual move to `to` is refused (the design §2.5; the owner, Q5): done
 * never (its review is the owner's to approve), awaiting_review only once the last stage is complete.
 */
const procedureRefuses = (task, to) => task.procedure !== undefined
  && (to === STATUS.done || (to === STATUS.awaitingReview && !isComplete(task.procedure)))

/**
 * The statuses a manual change may pick now (MANUAL_TARGETS), the current one excluded; never
 * in_progress (rule 2). A session lock leaves only the closing targets: closing a task stops and
 * detaches its sessions (close.js; the user, 2026-11-30), so nothing would undo it.
 */
export function allowedTargets(task, sessions) {
  const targets = MANUAL_TARGETS[task.status]
  return targets.filter((status) => !procedureRefuses(task, status) && (CLOSED_STATUSES.includes(status) || !lockOf(task, sessions, status)))
}

/** The refusal code of a manual change that allowedTargets does not offer, and the sessions behind it. */
function lockedOf(task, to, sessions) {
  if (to === STATUS.inProgress) return { code: task.status === STATUS.todo ? TRANSITION_CODE.startViaAttach : TRANSITION_CODE.inProgressViaRunning }
  if (procedureRefuses(task, to) && MANUAL_TARGETS[task.status].includes(to) && !isComplete(task.procedure)) {
    return { code: TRANSITION_CODE.procedureIncomplete, steps: currentSteps(task.procedure).map(({ id, state }) => ({ id, state })) }
  }
  return lockOf(task, sessions, to) ?? { code: TRANSITION_CODE.notAllowed }
}

/**
 * The refusal of a manual status change, or undefined when it is allowed (writing the current
 * status is a no-op, never refused).
 * @param {{task: {id: string, status: string}, to: string, sessions: {bindingId: string, sessionId: string, state: string}[]}} change
 * @returns {undefined | {ok: false, code, taskId, from, to, allowed, hint, sessions?}} `sessions`: the
 *   waiting or running ones behind SESSIONS_WAITING_FOR_OWNER / SESSIONS_STILL_RUNNING
 */
export function transitionRefusal({ task, to, sessions }) {
  const rearming = to === STATUS.watching && task.status === STATUS.watching
  // blocked → blocked adds an authored hook, which defers a next_step gate (docs/design/taskboard-
  // procedure §2.5). A step_review hold waits on the owner and never wakes Fishball: a hook there
  // would unlock it into a wake that repeats while the owner has still to decide, so it is refused.
  const hookOnReview = to === STATUS.blocked && task.blockedReason === BLOCKED_REASON.stepReview
  if (to === task.status && !rearming && !hookOnReview) return undefined
  const allowed = allowedTargets(task, sessions)
  if (allowed.includes(to) || (rearming && !lockOf(task, sessions, to))) return undefined
  const { code, sessions: holding, steps } = lockedOf(task, to, sessions)
  return {
    ok: false, code, taskId: task.id, from: task.status, to, allowed, hint: TRANSITION_HINT[code],
    ...(holding ? { sessions: holding.map(({ bindingId, sessionId }) => ({ bindingId, sessionId })) } : {}),
    ...(steps ? { steps } : {}),
  }
}
