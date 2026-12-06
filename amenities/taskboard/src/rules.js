/**
 * The host's status rules (contract §3.1; the user, 2026-11-29 and 2026-11-30). Pure: the caller passes
 * the task and the observed state of each of its active attached sessions.
 * - done and dropped are closed: no session state moves them; only a manual change leaves them.
 * - A waiting session forces an open task to blocked (waiting_for_owner); waiting beats running. When
 *   none waits and none is unknown, that block returns to in_progress. Unknown moves nothing.
 * - Otherwise a running session forces an open task to in_progress. Nobody sets in_progress by hand.
 * - A manual change follows MANUAL_TARGETS; while a session waits or runs only closing is allowed
 *   (it stops and detaches every session first, close.js), and in_progress leaves by hand to an open
 *   status only when no session is unknown either. An allowed change applies at once.
 */
import { BLOCKED_REASON, CLOSED_STATUSES, SESSION_STATE, STATUS } from './constants/statuses.js'
import { MANUAL_TARGETS, TRANSITION_CODE, TRANSITION_HINT } from './constants/transitions.js'
import { anyIn } from './tasks.js'
import { currentSteps, isComplete } from './procedures.js'

const inState = (sessions, state) => sessions.filter((session) => session.state === state)
const isOpen = (task) => !CLOSED_STATUSES.includes(task.status)
export const blockedForWaiting = (task) => task.status === STATUS.blocked && task.blockedReason === BLOCKED_REASON.waitingForOwner

export const forcedBlocked = (task, sessions) => isOpen(task) && !blockedForWaiting(task) && anyIn(sessions, SESSION_STATE.waiting)

export const waitEnded = (task, sessions) => blockedForWaiting(task)
  && !anyIn(sessions, SESSION_STATE.waiting) && !anyIn(sessions, SESSION_STATE.unknown)

export const forcedInProgress = (task, sessions) => isOpen(task) && task.status !== STATUS.inProgress
  && anyIn(sessions, SESSION_STATE.running) && !anyIn(sessions, SESSION_STATE.waiting)

/** The lock of each host-forcing session state, strongest first (waiting beats running). */
const FORCING_LOCKS = Object.freeze([
  Object.freeze({ state: SESSION_STATE.waiting, code: TRANSITION_CODE.waitingForOwner }),
  Object.freeze({ state: SESSION_STATE.running, code: TRANSITION_CODE.stillRunning }),
])

/** Why the status cannot be changed by hand now: a waiting or running session locks an open task; an unknown one only in_progress and watching. */
function lockOf(task, sessions, to) {
  if (!isOpen(task)) return undefined
  for (const { state, code } of FORCING_LOCKS) {
    const holding = inState(sessions, state)
    if (holding.length > 0) return { code, sessions: holding }
  }
  if ((task.status === STATUS.inProgress || task.status === STATUS.watching || to === STATUS.watching) && anyIn(sessions, SESSION_STATE.unknown)) return { code: TRANSITION_CODE.stateUnknown }
  return undefined
}

export function lockView(task, sessions) {
  const lock = lockOf(task, sessions)
  return lock && { code: lock.code, hint: TRANSITION_HINT[lock.code] }
}

/** A procedure task is never set done by hand, and awaiting_review only after its last stage (the owner, Q5). */
const procedureRefuses = (task, to) => task.procedure !== undefined
  && (to === STATUS.done || (to === STATUS.awaitingReview && !isComplete(task.procedure)))

/** The statuses a manual change may pick now; a session lock leaves only the closing targets. */
export function allowedTargets(task, sessions) {
  const targets = MANUAL_TARGETS[task.status]
  return targets.filter((status) => !procedureRefuses(task, status) && (CLOSED_STATUSES.includes(status) || !lockOf(task, sessions, status)))
}

function lockedOf(task, to, sessions) {
  if (to === STATUS.inProgress) return { code: task.status === STATUS.todo ? TRANSITION_CODE.startViaAttach : TRANSITION_CODE.inProgressViaRunning }
  if (procedureRefuses(task, to) && MANUAL_TARGETS[task.status].includes(to) && !isComplete(task.procedure)) {
    return { code: TRANSITION_CODE.procedureIncomplete, steps: currentSteps(task.procedure).map(({ id, state }) => ({ id, state })) }
  }
  return lockOf(task, sessions, to) ?? { code: TRANSITION_CODE.notAllowed }
}

/** The refusal of a manual status change `{ok: false, code, taskId, from, to, allowed, hint, sessions?, steps?}`, or undefined. */
export function transitionRefusal({ task, to, sessions }) {
  const rearming = to === STATUS.watching && task.status === STATUS.watching
  // blocked → blocked adds an authored hook (deferring a next_step gate). On a step_review hold it would
  // unlock into a wake that repeats while the owner has still to decide, so it is refused.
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
