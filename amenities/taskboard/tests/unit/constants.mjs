/**
 * Oracle values of the unit rows (rules.js, routine.js, wake.js), each with its source:
 * - C §n: docs/plugins/fishball-taskboard.md (2026-11-29 rewrite, task scopes), section n;
 * - C §3.1 P: its "Precedence of refusals" paragraph (the lead's answer of 2026-11-29, written into §3.1);
 * - API: the pure-module API the lead gave the test writer (src/constants.js, rules.js, routine.js,
 *   wake.js signatures and their documented results);
 * - PROP: docs/proposals/task-scopes/README.md (the 2/day + 6 h Auckland example, line 85; DST, line 136).
 * Test data is marked as such. No implementation file was read.
 */

/** C §2 / API src/constants.js STATUS. */
export const STATUS = Object.freeze({ todo: 'todo', inProgress: 'in_progress', blocked: 'blocked', watching: 'watching', awaitingReview: 'awaiting_review', done: 'done', dropped: 'dropped' })
export const STATUSES = Object.freeze(Object.values(STATUS))
/** C §2 "Session state" / API SESSION_STATE. */
/** WAIT (the user, 2026-11-30): SESSION_STATE.waiting = 'waiting'. */
export const SESSION_STATE = Object.freeze({ running: 'running', waiting: 'waiting', idle: 'idle', unknown: 'unknown' })
/** C §3, §3.1 / API TRANSITION_CODE. */
export const CODE = Object.freeze({
  startViaAttach: 'START_VIA_ATTACH',
  inProgressViaRunning: 'IN_PROGRESS_VIA_RUNNING_SESSION',
  stillRunning: 'SESSIONS_STILL_RUNNING',
  stateUnknown: 'SESSION_STATE_UNKNOWN',
  notAllowed: 'STATUS_TRANSITION_NOT_ALLOWED',
  initialTodo: 'INITIAL_STATUS_MUST_BE_TODO',
  /** WAIT W5 (2026-11-30): a manual status change while an attached session waits on the owner. */
  waitingForOwner: 'SESSIONS_WAITING_FOR_OWNER',
})

/**
 * The user's status table (2026-11-30, C §3.1): exactly the manual targets of each status (Fishball's
 * taskboard_update) when no lock applies; in_progress is never a manual target (rule 2). Updated by the user's
 * table of 2026-11-30 (later revision): todo leaves by hand only to dropped (no manual todo → blocked).
 */
export const TABLE = Object.freeze({
  [STATUS.todo]: Object.freeze([STATUS.dropped]),
  [STATUS.inProgress]: Object.freeze([STATUS.blocked, STATUS.watching, STATUS.awaitingReview, STATUS.done, STATUS.dropped]),
  [STATUS.blocked]: Object.freeze([STATUS.blocked, STATUS.awaitingReview, STATUS.done, STATUS.dropped]),
  [STATUS.watching]: Object.freeze([STATUS.watching, STATUS.blocked, STATUS.awaitingReview, STATUS.done, STATUS.dropped]),
  [STATUS.awaitingReview]: Object.freeze([STATUS.dropped]),
  [STATUS.done]: Object.freeze([STATUS.dropped]),
  [STATUS.dropped]: Object.freeze([STATUS.done]),
})
/** The user's table (2026-11-30, later revision): the start of the START_VIA_ATTACH refusal's hint. */
export const HINT = Object.freeze({ startViaAttach: 'From todo you may only set dropped.' })
/** C §3.1 (2026-11-30): open statuses carry the session locks; closed ones (done, dropped) have none. */
export const OPEN = Object.freeze([STATUS.todo, STATUS.inProgress, STATUS.blocked, STATUS.watching, STATUS.awaitingReview])
/**
 * ST31 (the user, 2026-11-30: "As soon as a task enters done or dropped, automatically detach ALL its sessions, even
 * if they are still running"; C §3.1 rule 4, precedence): the closing targets. A manual move to one the table lists is
 * never locked by a waiting, running or unknown session; under a lock `allowed` lists only these targets of the row.
 */
export const CLOSING = Object.freeze([STATUS.done, STATUS.dropped])

/** The decision table's session-state columns (C §2: none, idle, running, unknown, and mixes of them). */
const S = SESSION_STATE
export const SESSION_MIXES = Object.freeze({
  none: Object.freeze([]),
  idle: Object.freeze([S.idle]),
  running: Object.freeze([S.running]),
  unknown: Object.freeze([S.unknown]),
  waiting: Object.freeze([S.waiting]),
  'waiting+running': Object.freeze([S.waiting, S.running]),
  'idle+running': Object.freeze([S.idle, S.running]),
  'idle+unknown': Object.freeze([S.idle, S.unknown]),
  'running+unknown': Object.freeze([S.running, S.unknown]),
})
/** Test data: one active attached session per state of a mix ({bindingId, sessionId, state}, API). */
export const sessionsOf = (states) => states.map((state, i) => ({ bindingId: 'b_fbtest_' + i, sessionId: 'session-fbtest-' + i, state }))
export const TASK_ID = 't_00000000-0000-4000-8000-000000000001'
export const taskOf = (status, extra = {}) => ({ id: TASK_ID, parentId: null, title: 'fbtest task', note: '', status, progress: 0, version: 1, createdAt: 0, updatedAt: 0, ...extra })
