/** The manual status table and the board's refusal codes with their recovery hints (contract §3.1). */
import { NO_WATCH_SOURCE } from './watch-sources.js'
import { STATUS, TASK_KIND } from './statuses.js'
import { TEXT } from './presentation.js'
import { TOOL } from './host.js'

/**
 * How a task gets staffed, in the words the guides, the tools, the wakes and the hints share (approved PS1-ADVISOR report,
 * 2026-12-22): a manager (main for Default Project, a Project session for its own) starts the task's own session, which
 * alone starts work sessions. taskboard_attach stays for handing over a session that already exists.
 */
export const TASK_START_TEXT = Object.freeze({
  rule: `Engineering work is led by the task's own task session: ${TOOL.task} {action: "start", taskId} gives a task one, and only it starts, briefs and redirects work sessions (its session_start requires taskId, plus stepId for a procedure step, and attaches the session). You have no tool to start or message a work session. Use ${TOOL.attach} only to hand an existing session that is not yet on a task over to it.`,
  /** Staff the task: its manager gives it a task session. */
  lead: `start its task session with ${TOOL.task} {action: "start", taskId}`,
  /** Hand over a session that already exists; `args`, if any, the attach's own ("with its stepId"). */
  existing: (args) => `${TOOL.attach} an existing session not yet on the task${args ? ' ' + args : ''}`,
})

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
  + `; a watching task: ${tableText(MANUAL_TARGETS[TASK_KIND.watching])} (only its own task session re-arms it with ${TOOL.watchOwn})`

/** Refusal codes of the host's status rules (contract §3.1). */
export const TRANSITION_CODE = Object.freeze({
  inProgressViaRunning: 'IN_PROGRESS_VIA_RUNNING_SESSION',
  stillRunning: 'SESSIONS_STILL_RUNNING',
  waitingForOwner: 'SESSIONS_WAITING_FOR_OWNER',
  stateUnknown: 'SESSION_STATE_UNKNOWN',
  notAllowed: 'STATUS_TRANSITION_NOT_ALLOWED',
  /** taskboard_add (v4): the status is required and is one of its kind's (statuses.js INITIAL_STATUSES_BY_KIND). */
  initialRequired: 'INITIAL_STATUS_REQUIRED',
  initialNotAllowed: 'INITIAL_STATUS_NOT_ALLOWED',
  taskKindWatching: 'TASK_KIND_WATCHING',
  /** A running procedure's task status follows its steps, and a final review waits for its last stage (unopened too); a complete one is never set done by hand. */
  procedureIncomplete: 'PROCEDURE_INCOMPLETE',
})
const CREATE_HINT = `Create a task ${STATUS.inProgress} only when you staff it in this turn (${TASK_START_TEXT.lead}, or ${TASK_START_TEXT.existing()}), else ${STATUS.blocked} with block {reason, hook}: "dependency" for order, "time" to revisit, "userFeedback" when the owner decides, or "time" to check again for an outside event. There is no backlog status.`
/** The recovery line each transition refusal carries. */
export const TRANSITION_HINT = Object.freeze({
  [TRANSITION_CODE.inProgressViaRunning]: `Nobody sets in_progress by hand: ${TASK_START_TEXT.lead}, ${TASK_START_TEXT.existing('and make it run')}, or have it prompt an attached one; a running attached session moves an open work task to in_progress. A done or dropped task is never moved by its sessions; only the owner can reopen it (to in_progress).`,
  [TRANSITION_CODE.stillRunning]: 'An attached session is still running, which keeps this task in_progress. Stop those sessions first (or wait until they finish), then change the status. Marking it done or dropped is allowed now: that stops, releases and detaches its sessions.',
  [TRANSITION_CODE.waitingForOwner]: 'An attached session is waiting for the owner (a question, plan review or permission), which keeps this task blocked. Once the owner answers, the task returns to in_progress by itself; then change the status if needed. Marking it done or dropped is allowed now: that stops, releases and detaches its sessions (withdrawing the pending question).',
  [TRANSITION_CODE.stateUnknown]: 'An attached session\'s state is unknown (its DSH is not connected). Wait until it is known, or detach it, then change the status. Marking it done or dropped is allowed now: its sessions are detached (one that cannot be reached is named in the result).',
  [TRANSITION_CODE.notAllowed]: 'Pick one of the allowed statuses. The table: ' + MANUAL_TABLE_TEXT + '. For rework on an awaiting_review task, tell its task session: once one of its work sessions runs, the task is in_progress again.',
  [TRANSITION_CODE.initialRequired]: `Give each new task a status (a watching task, kind "${TASK_KIND.watching}": ${STATUS.watching}). ` + CREATE_HINT,
  [TRANSITION_CODE.initialNotAllowed]: `A new work task starts ${STATUS.inProgress} or ${STATUS.blocked}; a watching task (kind "${TASK_KIND.watching}") starts ${STATUS.watching}. ` + CREATE_HINT,
  [TRANSITION_CODE.taskKindWatching]: `Only a watching task takes a watch. ${NO_WATCH_SOURCE.rule} An existing watching task is watching or dropped; it is never blocked, in review or done. Only its own task session arms or re-arms its watch with ${TOOL.watchOwn}.`,
  [TRANSITION_CODE.procedureIncomplete]: `This task follows a procedure: its status follows its current steps until the last stage ends, and its final review waits for that end, even before the procedure opens. Change a step instead: staff it (${TASK_START_TEXT.lead}, which staffs its steps; staffing a first-stage step opens an unopened procedure) or taskboard_step (done, skip, redo, block); the last done may carry the review that moves it to awaiting_review. A procedure task is never set done by hand: the owner approves its review. You can always set dropped.`,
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
  /** A task's own step cannot skip or redo past an owner-review step; only the owner decides that review. */
  reviewOwnerOnly: 'OWNER_REVIEW_REQUIRED',
  /** PS1 canonical lowercase Project refusal codes (core contracts PROJECT_REFUSAL); legacy uppercase aliases map below. */
  projectNotFound: 'project-not-found',
  projectNameTaken: 'project-name-taken',
  /** The Default Project is never deleted or archived (enforced by ID, not by its display name). */
  defaultProject: 'default-project',
  /** A write to a folder, task or binding that a Project deletion has claimed. */
  projectDeleting: 'project-deleting',
  projectSessionUnavailable: 'project-session-unavailable',
  projectArchived: 'project-archived',
  projectNotOwned: 'project-not-owned',
  taskNotInProject: 'task-not-in-project',
  projectNotAllowed: 'project-not-allowed',
  /** A Project create by anyone but the live main session (owner, 2026-12-23). */
  projectCreateMainOnly: 'project-create-main-only',
  /** A Project deeper than PROJECT.maxDepth. */
  projectDepthLimit: 'project-depth-limit',
  /** A question to, or a search of, a Project that is neither an ancestor nor a descendant of the caller's (project-exchange.js). */
  projectNotRelated: 'project-not-related',
  /** A reclaim of a Project that still has open work (`reason`, `count`; project-reclaim.js). */
  projectOpenWork: 'project-open-work',
  notManager: 'not-manager',
  /**
   * set_project_icon (docs/project-icon.md): the owner-approved snake_case codes of the self-drawn icon tool. A refusal
   * changes neither the drawing nor the colour and publishes nothing.
   */
  invalidSvg: 'invalid_svg',
  svgTooLarge: 'too_large',
  invalidColor: 'invalid_color',
  iconForbidden: 'forbidden',
  iconWriteFailed: 'write_failed',
  /**
   * A task-role entry called by another Agent than the one it was set up for, or for another task than that
   * Session's own (task-entries.js); the same word as core's guard refusal, so a task reads one meaning either way.
   */
  taskNotOwned: 'task-not-owned',
  /** A task-role entry asked to set its own task done (the owner's approval) or dropped (a discard): never a task's. */
  selfCloseNotAllowed: 'SELF_CLOSE_NOT_ALLOWED',
  /** A new wait on a retired script watch, or a new trigger for one something still waits on (watch/retirement.js). */
  scriptWatchRetired: 'SCRIPT_WATCH_RETIRED',
  dependencyCycle: 'DEPENDENCY_CYCLE',
  /** A task's own block (B03) over its card's pending owner question, which only the owner's answer resolves. */
  ownerQuestionPending: 'OWNER_QUESTION_PENDING',
  /** A task's own userFeedback block (C04) naming a card question core does not hold open for that task's Session now. */
  questionNotOpen: 'QUESTION_NOT_OPEN',
  sessionNotManaged: 'SESSION_NOT_MANAGED',
  sessionAlreadyBound: 'SESSION_ALREADY_BOUND',
  /** Report navigation asked for a card whose current binding has no task Session (U13): never a fallback. */
  taskSessionUnavailable: 'TASK_SESSION_UNAVAILABLE',
  /** A Task's request to its manager (exchanges.js) that this task never filed, or that is already answered or escalated. */
  requestNotFound: 'REQUEST_NOT_FOUND',
  requestSettled: 'REQUEST_SETTLED',
  /** A work session's start on a task its manager or the owner stopped (service.js checkStartable). */
  taskStopped: 'TASK_STOPPED',
  /** The owner's Stop of the task stands: its manager's message or answer is refused, never queued (exchanges.js). */
  taskOwnerStopped: 'TASK_STOPPED_BY_OWNER',
  /** taskboard_task resume of a task its manager did not stop (it runs, or the owner stopped it). */
  notManagerStopped: 'NOT_STOPPED_BY_MANAGER',
  /** The task port's workSession (core contracts TASK_WORK.refusal.notBound): the worker is not an active binding of that task. */
  workSessionNotBound: 'WORK_SESSION_NOT_BOUND',
  targetUnavailable: 'TARGET_UNAVAILABLE',
  targetAmbiguous: 'TARGET_AMBIGUOUS',
  taskClosed: 'TASK_CLOSED',
  /** A task's own step call left the close queue: its turn was cancelled or its task is being closed (close.js closeOwn). */
  taskClosing: 'TASK_CLOSING',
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
  /** L03: the owner's approval closed the task but its task Session archive did not complete or verify. */
  archiveIncomplete: 'TASK_ARCHIVE_INCOMPLETE',
  /** L07/L08: the owner's reopen could not restore the closed task's original Session; the card stays closed. */
  reopenFailed: 'TASK_REOPEN_FAILED',
  /** Watch redesign (slice A): scheduled Watches are not work cards, and finish/tool refusals keep their own codes. */
  watchSourceUnavailable: 'watch-source-unavailable',
  watchPresetUnavailable: 'watch-preset-unavailable',
  watchNotScheduled: 'watch-not-scheduled',
  watchStopMet: 'watch-stop-met',
  watchStateConflict: 'watch-state-conflict',
  watchScheduleFailed: 'watch-schedule-failed',
  watchScheduleConflict: 'schedule_conflict',
  watchScheduleNotFound: 'schedule_not_found',
  watchNotAttachable: 'watch-not-attachable',
  watchNoTaskSession: 'watch-no-task-session',
  receiptPending: 'receipt-pending',
  unknownWatch: 'unknown-watch',
  paused: 'paused',
  stopped: 'stopped',
  duplicate: 'duplicate',
  invalid: 'invalid',
  sourceNotSelected: 'source-not-selected',
  coverageIncomplete: 'coverage-incomplete',
  ...TRANSITION_CODE,
})

/** Legacy uppercase board spellings still accepted at boundaries, mapped to their canonical lowercase code. */
export const LEGACY_PROJECT_CODES = Object.freeze({
  DEFAULT_PROJECT: 'default-project',
  PROJECT_DELETING: 'project-deleting',
  PROJECT_NOT_FOUND: 'project-not-found',
  PROJECT_NAME_TAKEN: 'project-name-taken',
})
/** Canonicalize a Project refusal code: legacy uppercase aliases map to lowercase, others pass through. */
export const canonicalProjectCode = (code) => LEGACY_PROJECT_CODES[code] ?? code

/** L07/L08/U13a: reason fallbacks core's reopenError names (task-sessions-member.js), for a failed controlled reopen. */
export const REOPEN_REASON = Object.freeze({
  unavailable: 'task-reopen-unavailable', mismatch: 'task-reopen-mismatch', resumeFailed: 'task-reopen-resume-failed',
})
