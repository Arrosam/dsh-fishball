/** The manual status table and the board's refusal codes with their recovery hints (contract §3.1). */
import { STATUS, TASK_KIND } from './statuses.js'
import { TEXT } from './presentation.js'

/**
 * The manual status table per task kind (the user, 2026-11-30; Task Board v4, the owner 2026-12-09): where
 * Fishball may move a task by hand; in_progress is the host's. A same-status write (blocked → blocked with a
 * new hook, watching → watching with a new arm) is accepted apart from this table (rules.js).
 */
export const MANUAL_TARGETS = Object.freeze({
  [TASK_KIND.work]: Object.freeze({
    [STATUS.inProgress]: Object.freeze([STATUS.blocked, STATUS.awaitingReview, STATUS.done, STATUS.dropped]),
    [STATUS.blocked]: Object.freeze([STATUS.awaitingReview, STATUS.done, STATUS.dropped]),
    [STATUS.awaitingReview]: Object.freeze([STATUS.dropped]),
    [STATUS.done]: Object.freeze([STATUS.dropped]),
    [STATUS.dropped]: Object.freeze([STATUS.done]),
  }),
  [TASK_KIND.watching]: Object.freeze({
    [STATUS.watching]: Object.freeze([STATUS.dropped]),
    [STATUS.dropped]: Object.freeze([]),
  }),
})

/** One kind's table in words ("in_progress → blocked, …; …"); a status with no manual move is left out. */
const tableText = (table) => Object.entries(table).filter(([, targets]) => targets.length > 0)
  .map(([from, targets]) => from + TEXT.arrow + [targets.slice(0, -1).join(', '), targets.at(-1)].filter(Boolean).join(' or ')).join('; ')
/** MANUAL_TARGETS in words, so the hint and the tool text never drift from it. */
export const MANUAL_TABLE_TEXT = tableText(MANUAL_TARGETS[TASK_KIND.work])
  + `; a watching task: ${tableText(MANUAL_TARGETS[TASK_KIND.watching])}, or ${STATUS.watching} again with a new watch to re-arm it`

/** Refusal codes of the host's status rules (contract §3.1). */
export const TRANSITION_CODE = Object.freeze({
  inProgressViaRunning: 'IN_PROGRESS_VIA_RUNNING_SESSION',
  stillRunning: 'SESSIONS_STILL_RUNNING',
  waitingForOwner: 'SESSIONS_WAITING_FOR_OWNER',
  stateUnknown: 'SESSION_STATE_UNKNOWN',
  notAllowed: 'STATUS_TRANSITION_NOT_ALLOWED',
  /** taskboard_add (v4): the status is required and is in_progress or blocked; a watching task comes only from taskboard_write_watch_hook. */
  initialRequired: 'INITIAL_STATUS_REQUIRED',
  initialNotAllowed: 'INITIAL_STATUS_NOT_ALLOWED',
  taskKindWatching: 'TASK_KIND_WATCHING',
  /** A running procedure's task status follows its steps, and a final review waits for its last stage (unopened too); a complete one is never set done by hand. */
  procedureIncomplete: 'PROCEDURE_INCOMPLETE',
})
const CREATE_HINT = `Create a task ${STATUS.inProgress} only when you staff it in this turn (attach a session), else ${STATUS.blocked} with block {reason, hook}: "dependency" for order, "time" to revisit, "userFeedback" when the owner decides, or a dependency on a watching task for an outside event. There is no backlog status.`
/** The recovery line each transition refusal carries. */
export const TRANSITION_HINT = Object.freeze({
  [TRANSITION_CODE.inProgressViaRunning]: 'Nobody sets in_progress by hand: attach a session to this task and make it run (or prompt an attached one); a running attached session moves an open work task to in_progress. A done or dropped task is never moved by its sessions; only the owner can reopen it (to in_progress).',
  [TRANSITION_CODE.stillRunning]: 'An attached session is still running, which keeps this task in_progress. Stop those sessions first (or wait until they finish), then change the status. Marking it done or dropped is allowed now: that stops, releases and detaches its sessions.',
  [TRANSITION_CODE.waitingForOwner]: 'An attached session is waiting for the owner (a question, plan review or permission), which keeps this task blocked. Once the owner answers, the task returns to in_progress by itself; then change the status if needed. Marking it done or dropped is allowed now: that stops, releases and detaches its sessions (withdrawing the pending question).',
  [TRANSITION_CODE.stateUnknown]: 'An attached session\'s state is unknown (its DSH is not connected). Wait until it is known, or detach it, then change the status. Marking it done or dropped is allowed now: its sessions are detached (one that cannot be reached is named in the result).',
  [TRANSITION_CODE.notAllowed]: 'Pick one of the allowed statuses. The table: ' + MANUAL_TABLE_TEXT + '. For rework on an awaiting_review task, prompt its attached session: once it runs, the task is in_progress again.',
  [TRANSITION_CODE.initialRequired]: 'Give each new task a status. ' + CREATE_HINT,
  [TRANSITION_CODE.initialNotAllowed]: `A new task starts ${STATUS.inProgress} or ${STATUS.blocked}. ` + CREATE_HINT,
  [TRANSITION_CODE.taskKindWatching]: `A watching task is created only by taskboard_write_watch_hook {instruction, task}: a subagent writes its hook and the host creates the armed task in the same commit. It is watching or dropped; it is never blocked, in review or done.`,
  [TRANSITION_CODE.procedureIncomplete]: 'This task follows a procedure: its status follows its current steps until the last stage ends, and its final review waits for that end, even before the procedure opens. Change a step instead with taskboard_attach (stepId; attaching to a first-stage step opens an unopened procedure) or taskboard_step (done, skip, redo, block); the last done may carry the review that moves it to awaiting_review. A procedure task is never set done by hand: the owner approves its review. You can always set dropped.',
})
/** Statuses removed in v4, refused invalid-input on `status` with the replacement named. */
export const REMOVED_STATUS_HINT = Object.freeze({
  todo: 'todo was removed in Task Board v4 (no backlog status). ' + CREATE_HINT,
})

export const CODE = Object.freeze({
  invalidInput: 'invalid-input',
  notFound: 'not-found',
  limitReached: 'limit-reached',
  unavailable: 'board-unavailable',
  stale: 'stale',
  /** A review decision refused for its actual reason; an unknown session state is a verification failure, never a stale review. */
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
