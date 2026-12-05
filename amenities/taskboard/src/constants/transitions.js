/** The manual status table and the board's refusal codes with their recovery hints (contract §3.1). */
import { STATUS } from './statuses.js'
import { TEXT } from './presentation.js'

/**
 * The manual status table (the user, 2026-11-30): where Fishball may move a task by hand; nothing
 * else is allowed. Any status may become dropped; any but todo may become done; only in_progress and
 * blocked may become awaiting_review; only in_progress may become blocked (todo leaves only to
 * dropped by hand; the host starts it or blocks it for a wait). in_progress is
 * never set by hand: the host enters it (attach to a todo task, a running attached session, a wait's
 * end; rules.js). The owner's Reopen of a done or dropped task to todo is the owner's own write (owner.js).
 */
export const MANUAL_TARGETS = Object.freeze({
  [STATUS.todo]: Object.freeze([STATUS.watching, STATUS.dropped]),
  [STATUS.inProgress]: Object.freeze([STATUS.watching, STATUS.blocked, STATUS.awaitingReview, STATUS.done, STATUS.dropped]),
  [STATUS.watching]: Object.freeze([STATUS.blocked, STATUS.awaitingReview, STATUS.done, STATUS.dropped]),
  [STATUS.blocked]: Object.freeze([STATUS.awaitingReview, STATUS.done, STATUS.dropped]),
  [STATUS.awaitingReview]: Object.freeze([STATUS.dropped]),
  [STATUS.done]: Object.freeze([STATUS.dropped]),
  [STATUS.dropped]: Object.freeze([STATUS.done]),
})

/** MANUAL_TARGETS in words ("todo → dropped; …"), so the hint and the tool text never drift from it. */
export const MANUAL_TABLE_TEXT = Object.entries(MANUAL_TARGETS)
  .map(([from, targets]) => from + TEXT.arrow + [targets.slice(0, -1).join(', '), targets.at(-1)].filter(Boolean).join(' or ')).join('; ')

/** Refusal codes of the host's status rules (contract §3.1). */
export const TRANSITION_CODE = Object.freeze({
  startViaAttach: 'START_VIA_ATTACH',
  inProgressViaRunning: 'IN_PROGRESS_VIA_RUNNING_SESSION',
  stillRunning: 'SESSIONS_STILL_RUNNING',
  waitingForOwner: 'SESSIONS_WAITING_FOR_OWNER',
  stateUnknown: 'SESSION_STATE_UNKNOWN',
  notAllowed: 'STATUS_TRANSITION_NOT_ALLOWED',
  initialTodo: 'INITIAL_STATUS_MUST_BE_TODO',
  /** A procedure task reaches awaiting_review only after its last stage, and is never set done by hand. */
  procedureIncomplete: 'PROCEDURE_INCOMPLETE',
})
/** The recovery line each transition refusal carries. */
export const TRANSITION_HINT = Object.freeze({
  [TRANSITION_CODE.startViaAttach]: `To start a ${STATUS.todo} task now, use taskboard_attach; the host moves it to ${STATUS.inProgress}. To wait for a condition, arm a saved hook and set ${STATUS.watching}. You can also set ${STATUS.dropped}.`,
  [TRANSITION_CODE.inProgressViaRunning]: 'Nobody sets in_progress by hand: attach a session to this task and make it run (or prompt an attached one); a running attached session moves an open task to in_progress. A done or dropped task is never moved by its sessions; only the owner can reopen it (to todo).',
  [TRANSITION_CODE.stillRunning]: 'An attached session is still running, which keeps this task in_progress. Stop those sessions first (or wait until they finish), then change the status. Marking it done or dropped is allowed now: that stops, releases and detaches its sessions.',
  [TRANSITION_CODE.waitingForOwner]: 'An attached session is waiting for the owner (a question, plan review or permission), which keeps this task blocked. Once the owner answers, the task returns to in_progress by itself; then change the status if needed. Marking it done or dropped is allowed now: that stops, releases and detaches its sessions (withdrawing the pending question).',
  [TRANSITION_CODE.stateUnknown]: 'An attached session\'s state is unknown (its DSH is not connected). Wait until it is known, or detach it, then change the status. Marking it done or dropped is allowed now: its sessions are detached (one that cannot be reached is named in the result).',
  [TRANSITION_CODE.notAllowed]: 'Pick one of the allowed statuses. The table: ' + MANUAL_TABLE_TEXT + '. For rework on an awaiting_review task, prompt its attached session: once it runs, the task is in_progress again.',
  [TRANSITION_CODE.initialTodo]: 'New tasks start as todo; attach a session to start one.',
  [TRANSITION_CODE.procedureIncomplete]: 'This task follows a procedure. Finish its open steps with taskboard_step (done or skip); the last one may carry the review that moves it to awaiting_review. A procedure task is never set done by hand: the owner approves its review. You can always set dropped.',
})

export const CODE = Object.freeze({
  invalidInput: 'invalid-input',
  notFound: 'not-found',
  limitReached: 'limit-reached',
  unavailable: 'board-unavailable',
  stale: 'stale',
  /**
   * A review decision refused for its actual reason (docs/design/taskboard-v3 "Send back"): the task
   * left awaiting_review (`status` names where it is now), a newer review replaced it, or an attached
   * session runs or waits (`sessionId`, `state`). An unknown session state is a verification
   * failure (`reviewUnavailable` naming the session), never a stale review.
   */
  reviewStatusChanged: 'REVIEW_STATUS_CHANGED',
  reviewReplaced: 'REVIEW_REPLACED',
  reviewSessionBusy: 'REVIEW_SESSION_BUSY',
  reviewUnavailable: 'REVIEW_UNAVAILABLE',
  projectNotFound: 'PROJECT_NOT_FOUND',
  projectNameTaken: 'PROJECT_NAME_TAKEN',
  /** The Default Project is never deleted (enforced by ID, not by its display name). */
  defaultProject: 'DEFAULT_PROJECT',
  /** A write to a folder, task or binding that a Project deletion has claimed. */
  projectDeleting: 'PROJECT_DELETING',
  notManager: 'not-manager',
  watchAuthorUnavailable: 'WATCH_AUTHOR_UNAVAILABLE',
  watchNotWritten: 'WATCH_NOT_WRITTEN',
  dependencyCycle: 'DEPENDENCY_CYCLE',
  sessionNotManaged: 'SESSION_NOT_MANAGED',
  sessionAlreadyBound: 'SESSION_ALREADY_BOUND',
  targetUnavailable: 'TARGET_UNAVAILABLE',
  targetAmbiguous: 'TARGET_AMBIGUOUS',
  /** An attach to a done or dropped task: a closed task never has sessions (the user, 2026-11-30). */
  taskClosed: 'TASK_CLOSED',
  /** Procedures (docs/design/taskboard-procedure): the library, a task's steps and their attachments. */
  procedureNotFound: 'PROCEDURE_NOT_FOUND',
  procedureNameTaken: 'PROCEDURE_NAME_TAKEN',
  procedureStarted: 'PROCEDURE_STARTED',
  procedureComplete: 'PROCEDURE_COMPLETE',
  noProcedure: 'NO_PROCEDURE',
  stepNotFound: 'STEP_NOT_FOUND',
  stepNotOpen: 'STEP_NOT_OPEN',
  stepRequired: 'STEP_REQUIRED',
  stepAlreadyStaffed: 'STEP_ALREADY_STAFFED',
  reviewRequired: 'REVIEW_REQUIRED',
  ...TRANSITION_CODE,
})
