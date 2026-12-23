/**
 * The host's status rules (contract §3.1; the user, 2026-11-29 and 2026-11-30; Task Board v4). Pure: the
 * caller passes the task and the observed state of each of its active attached sessions.
 * - done and dropped are closed: no session state moves them; only a manual change leaves them.
 * - A waiting session forces an open work unit to blocked (waiting_for_owner); waiting beats running. When
 *   none waits and none is unknown, that block returns to in_progress. Unknown moves nothing.
 *   Except (split task C04): a unit whose pending hook waits for the owner's decision (userFeedback) keeps that block
 *   and its hook while a session waits and after it returns to idle, so the owner's question is never lost to it.
 * - Otherwise a running session forces an open work unit to in_progress. Nobody sets in_progress by hand.
 * - A watching task's sessions never move its status (it is watching or dropped, the owner 2026-12-09).
 * - A manual change follows its kind's MANUAL_TARGETS; while a session waits or runs on a work task only
 *   closing is allowed (it stops and detaches every session first, close.js), and in_progress leaves by hand
 *   to an open status only when no session is unknown either. An allowed change applies at once.
 */
import { BLOCKED_REASON, CLOSED_STATUSES, isWatching, SESSION_STATE, STATUS, taskKind } from './constants/statuses.js'
import { MANUAL_TARGETS, TRANSITION_CODE, TRANSITION_HINT } from './constants/transitions.js'
import { anyIn, runsProcedure } from './tasks.js'
import { isIncomplete, unendedSteps } from './procedures.js'
import { HOOK, pendingHook } from './blocks.js'

const inState = (sessions, state) => sessions.filter((session) => session.state === state)
const isOpen = (task) => !CLOSED_STATUSES.includes(task.status)
/** A unit whose status its sessions force: an open task or step, never a watching task. */
const hostDriven = (unit) => isOpen(unit) && !isWatching(unit)
export const blockedForWaiting = (task) => task.status === STATUS.blocked && task.blockedReason === BLOCKED_REASON.waitingForOwner
/** A unit waiting for the owner's decision (a pending userFeedback hook): a waiting session never replaces that block (C04). */
const awaitsOwnerAnswer = (unit) => pendingHook(unit)?.kind === HOOK.feedback
export const forcedBlocked = (task, sessions) => hostDriven(task) && !blockedForWaiting(task) && !awaitsOwnerAnswer(task)
  && anyIn(sessions, SESSION_STATE.waiting)
/**
 * A host-held wait ends when no session waits and none is unknown. A task may re-block over that hold (the same-status
 * write keeps its waiting_for_owner reason): a pending owner question it filed so stays when the wait ends (C04).
 */
export const waitEnded = (task, sessions) => blockedForWaiting(task) && !awaitsOwnerAnswer(task)
  && !anyIn(sessions, SESSION_STATE.waiting) && !anyIn(sessions, SESSION_STATE.unknown)

/**
 * A unit whose manager escalated its request to the owner (exchanges.js): other work of the task may go on, so a running
 * session does not lift this block while the owner's question is pending.
 */
const escalated = (unit) => awaitsOwnerAnswer(unit) && unit.block.escalates !== undefined
export const forcedInProgress = (task, sessions) => hostDriven(task) && task.status !== STATUS.inProgress && !escalated(task)
  && anyIn(sessions, SESSION_STATE.running) && !anyIn(sessions, SESSION_STATE.waiting)

/** A task whose own status follows its procedure's steps: a work task running one (a watching task's never does). */
export const followsSteps = (task) => runsProcedure(task) && !isWatching(task)

const FORCING_LOCKS = Object.freeze([
  Object.freeze({ state: SESSION_STATE.waiting, code: TRANSITION_CODE.waitingForOwner }),
  Object.freeze({ state: SESSION_STATE.running, code: TRANSITION_CODE.stillRunning }),
])

/** Why the status cannot be changed by hand now: a waiting or running session locks an open work task; an unknown one only in_progress. */
function lockOf(task, sessions) {
  if (!hostDriven(task)) return undefined
  for (const { state, code } of FORCING_LOCKS) {
    const holding = inState(sessions, state)
    if (holding.length > 0) return { code, sessions: holding }
  }
  if (task.status === STATUS.inProgress && anyIn(sessions, SESSION_STATE.unknown)) return { code: TRANSITION_CODE.stateUnknown }
  return undefined
}

export function lockView(task, sessions) {
  const lock = lockOf(task, sessions)
  return lock && { code: lock.code, hint: TRANSITION_HINT[lock.code] }
}

/** The current stage's unfinished steps, as a PROCEDURE_INCOMPLETE refusal names them. */
const openSteps = (task) => unendedSteps(task.procedure).map(({ id, status }) => ({ id, status }))
/**
 * Whether moving to `to` waits for the procedure's last stage: every move but dropped while it runs (the owner, m06870),
 * and a work task's final review while it is unfinished. An unopened procedure is unfinished too: its task acts as a
 * plain task for every other move, but its final review would close the procedure unrun (review 2026-12-12). A
 * watching task is never in review at all: its table refuses that as not allowed.
 */
const waitsForSteps = (task, to) => (followsSteps(task) ? to !== STATUS.dropped
  : to === STATUS.awaitingReview && !isWatching(task) && isIncomplete(task.procedure))
/** A work procedure task is never set done by hand either (Q5): the owner approves its review. */
const procedureRefuses = (task, to) => waitsForSteps(task, to) || (task.procedure !== undefined && to === STATUS.done)

export function allowedTargets(task, sessions) {
  const targets = MANUAL_TARGETS[taskKind(task)][task.status] ?? []
  return targets.filter((status) => !procedureRefuses(task, status) && (CLOSED_STATUSES.includes(status) || !lockOf(task, sessions)))
}

function lockedOf(task, to, sessions) {
  if (waitsForSteps(task, to)) return { code: TRANSITION_CODE.procedureIncomplete, steps: openSteps(task) }
  if (to === STATUS.inProgress && !isWatching(task)) return { code: TRANSITION_CODE.inProgressViaRunning }
  return lockOf(task, sessions) ?? { code: TRANSITION_CODE.notAllowed }
}

/** A status refusal's shape (contract §3.1): `hint` defaults to the code's recovery line for Fishball. */
function refusalOf(task, to, allowed, { code, sessions: holding, steps }, hint = TRANSITION_HINT[code]) {
  return {
    ok: false, code, taskId: task.id, from: task.status, to, allowed, hint,
    ...(holding ? { sessions: holding.map(({ bindingId, sessionId }) => ({ bindingId, sessionId })) } : {}),
    ...(steps ? { steps } : {}),
  }
}

export function transitionRefusal({ task, to, sessions }) {
  // A same-status write is a re-block or a re-arm (its payload replaces the old one), or a no-op. A running
  // procedure's own status is never set, not even to the one it has (refused, not ignored); nor is a final
  // review re-filed over an unfinished procedure.
  if (to === task.status && !waitsForSteps(task, to)) return undefined
  const allowed = allowedTargets(task, sessions)
  if (allowed.includes(to)) return undefined
  return refusalOf(task, to, allowed, lockedOf(task, to, sessions))
}

/**
 * Why the owner's Approve of `task`'s final review cannot close it: its procedure is unfinished. Filing one is refused
 * now, but a review stored by an earlier build may still be pending (review 2026-12-12). `to`: the status Approve sets;
 * `hint`: the owner's line.
 */
export const finalApprovalRefusal = (task, to, hint) => (isIncomplete(task.procedure)
  ? refusalOf(task, to, [], { code: TRANSITION_CODE.procedureIncomplete, steps: openSteps(task) }, hint) : undefined)
