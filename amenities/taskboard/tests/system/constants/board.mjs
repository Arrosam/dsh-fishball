/**
 * The board's contract surface (C §2–§4, §6; V3): the package, its tools and routes, task statuses and the status
 * table, refusal codes, the stored domain, the view keys and the routine / expiry vocabulary. Sources as in
 * ../constants.mjs. No implementation file was read.
 */
import path from 'node:path'

/** This file sits in tests/system/constants/, three levels below the package. */
const PACKAGE_DIR = path.join(import.meta.dirname, '..', '..', '..')
export const SUBJECT = Object.freeze({ dir: PACKAGE_DIR, name: 'fishball-taskboard' })
/** C §3; V3: taskboard_project. */
export const TOOL = Object.freeze({
  read: 'taskboard_read', add: 'taskboard_add', update: 'taskboard_update', memo: 'taskboard_memo',
  attach: 'taskboard_attach', detach: 'taskboard_detach', project: 'taskboard_project',
  /** PS1/TB2a: main's guarded coordinator message to a non-Default Project session. */
  projectMessage: 'taskboard_project_message',
  /** TBP3 (the lead's implementation decisions, 2026-12-05): the procedure library and the step tool. */
  procedure: 'taskboard_procedure', step: 'taskboard_step',
  /** B06 (the lead's requirements, 2026-12-19): one ordered requirement addition appended to a card's brief. */
  append: 'taskboard_append',
  /** PS1-WORKER (the owner, 2026-12-22): the manager's one tool on a task's own session (start, message, answer, escalate, stop, resume). */
  task: 'taskboard_task',
  /** PS1/TB2a: no longer mounted on main; kept for the rows asserting its absence or the Project refusal. */
  writeWatchHook: 'taskboard_write_watch_hook',
  /** Watch redesign: manager owner-intent tools mounted for main and Project sessions. */
  watchPause: 'taskboard_watch_pause', watchResume: 'taskboard_watch_resume', watchConvert: 'taskboard_watch_convert',
  /** Main's and a Project session's questions to related Projects and the search of those (2026-12-24). */
  projectExchange: 'taskboard_project_exchange', projectSearch: 'taskboard_project_search',
})
/** Main's mounted tools (TB2a + Watch redesign's pause/resume/convert; taskboard_project_message replaces taskboard_write_watch_hook). */
export const TOOLS = Object.freeze(Object.values(TOOL).filter((name) => name !== TOOL.writeWatchHook))
export const AUTHORED = Object.freeze({
  block: Object.freeze({ reason: 'Wait for the fixture deadline', hook: Object.freeze({ kind: 'time', at: '2099-01-01T00:00:00Z' }) }),
  review: Object.freeze({ whatToReview: 'Inspect the synthetic results', howToVerify: 'Compare the report totals' }),
})
/**
 * Updated, Task Board v4 (docs/design/taskboard-v4, "Owner's final answers" 2026-12-09; "v4" below): todo is gone, and
 * watching is the open status of a watching task only.
 */
export const STATUS = Object.freeze({ inProgress: 'in_progress', watching: 'watching', blocked: 'blocked', awaitingReview: 'awaiting_review', done: 'done', dropped: 'dropped' })
/** v4: the removed status (taskboard_update refuses it invalid-input on status; taskboard_add INITIAL_STATUS_NOT_ALLOWED). */
export const RETIRED_STATUS = Object.freeze({ todo: 'todo' })
/** v4: the two task kinds; every task lists its kind (a stored task without kind reads as work). */
export const KIND = Object.freeze({ work: 'work', watching: 'watching' })
/**
 * v4 §3 and the lead's precise requirements: taskboard_add's initial statuses and the fields its whole-batch refusals name.
 */
export const INITIAL = Object.freeze({
  allowed: Object.freeze(['in_progress', 'blocked']),
  status: (i) => 'tasks[' + i + '].status',
  block: (i) => 'tasks[' + i + '].block',
  kind: (i) => 'tasks[' + i + '].kind',
  /** A batch-local dependency's item must name an earlier item. */
  item: (i) => 'tasks[' + i + '].block.hook.item',
  writeWatchHook: 'taskboard_write_watch_hook',
})
/** C §3, §3.1, §4. */
export const CODE = Object.freeze({
  inProgressViaRunning: 'IN_PROGRESS_VIA_RUNNING_SESSION',
  stillRunning: 'SESSIONS_STILL_RUNNING', stateUnknown: 'SESSION_STATE_UNKNOWN', notAllowed: 'STATUS_TRANSITION_NOT_ALLOWED',
  /** v4: START_VIA_ATTACH and INITIAL_STATUS_MUST_BE_TODO are gone; these replace them. */
  initialRequired: 'INITIAL_STATUS_REQUIRED', initialNotAllowed: 'INITIAL_STATUS_NOT_ALLOWED', taskKindWatching: 'TASK_KIND_WATCHING',
  notManaged: 'SESSION_NOT_MANAGED', targetUnavailable: 'TARGET_UNAVAILABLE',
  targetAmbiguous: 'TARGET_AMBIGUOUS', stale: 'stale', unavailable: 'board-unavailable', invalidInput: 'invalid-input',
  /** WAIT W5 (2026-11-30). */
  waitingForOwner: 'SESSIONS_WAITING_FOR_OWNER',
  notFound: 'not-found',
  /** ST31 (the user, 2026-11-30; C §3.1): taskboard_attach to a done or dropped task. */
  taskClosed: 'TASK_CLOSED', alreadyBound: 'SESSION_ALREADY_BOUND',
  /** A02 (the lead, 2026-12-19): only a watching card's own task Session may arm it; main's arming paths are refused. */
  taskNotOwned: 'task-not-owned',
  /** TB2a: scoped own-Project management refusals. */
  taskNotInProject: 'task-not-in-project', projectNotOwned: 'project-not-owned', projectNotAllowed: 'project-not-allowed',
})
/** TBP3 §0 (the owner, 2026-12-06): next_step and step_review are gone, and no host value replaces them. */
export const BLOCKED_REASON = Object.freeze({ routineExpired: 'routine_expired', waitingForOwner: 'waiting_for_owner' })
/**
 * The user's status table of 2026-11-30 (C §3.1): Fishball's manual targets per status when no lock applies, the
 * open statuses (which carry the session locks and the host's moves) and the closed ones (never moved by sessions).
 * Updated, v4 §1.1: a work task's table (no todo, no watching target); blocked may also be re-blocked in place
 * (blocked → blocked with a new block), which allowed does not list.
 */
export const TABLE = Object.freeze({
  in_progress: Object.freeze(['blocked', 'awaiting_review', 'done', 'dropped']),
  blocked: Object.freeze(['awaiting_review', 'done', 'dropped']),
  awaiting_review: Object.freeze(['dropped']),
  done: Object.freeze(['dropped']),
  dropped: Object.freeze(['done']),
})
/** v4 §1.2: a watching task's table: watching → dropped (watching → watching only as a re-arm with a watch); dropped → none. */
export const WATCH_TABLE = Object.freeze({
  watching: Object.freeze(['dropped']),
  dropped: Object.freeze([]),
})
/** A work task's open statuses (they carry the session locks and the host's moves). */
export const OPEN_STATUSES = Object.freeze(['in_progress', 'blocked', 'awaiting_review'])
export const CLOSED_STATUSES = Object.freeze(['done', 'dropped'])
/** C §4 routes and HTTP answers (C §3.1 P: transition refusals and stale are 409). */
export const ROUTE = Object.freeze({
  board: '/api/fishball-taskboard/board', routine: '/api/fishball-taskboard/routine',
  /** Q (the lead's requirements of 2026-11-30, E/F): the owner's Drop and Reopen. */
  drop: '/api/fishball-taskboard/drop', reopen: '/api/fishball-taskboard/reopen',
  settings: '/api/fishball-taskboard/settings', models: '/api/fishball-taskboard/models',
  tzParam: 'tz', post: 'POST',
  status: Object.freeze({ ok: 200, badRequest: 400, notFound: 404, conflict: 409, unavailable: 503 }),
  /** 2xx: a route that answered success. */
  success: (status) => status >= 200 && status < 300,
})
/** C §4, V3: the board view's members beyond taskboard_read's; TBP3: the procedure library. */
export const BOARD_EXTRA_KEYS = Object.freeze(['updater', 'defaultProjectId', 'projects', 'home', 'procedures'])
/** Test data for routines in the system rows. */
export const ROUTINE = Object.freeze({ oneADay: 1 })
/**
 * C §2, §3, §4 (e72c10de; the user, 2026-11-29: no review queue): the withdrawn review route and its old body
 * words (C §4 before e72c10de), and the view members that no longer exist.
 */
export const WITHDRAWN = Object.freeze({
  reviewRoute: '/api/fishball-taskboard/review', decision: 'confirm', reviewId: 'r_fbtest-withdrawn',
  readKey: 'reviews',
})
/**
 * Updated, v4 §6 and the lead's precise requirements: the board lives in fishball_task_scopes_v4; the v3.2 file is
 * never deleted (it is not retired): its first v4 start copies it to a byte-identical backup beside it.
 * Earlier: V3 (the lead's contract, "Storage / upgrade"): the v3 domain, the old board-owned domains a fresh v3 board deletes
 * once, and the shared per-session domain it never opens. Updated, TBP3 (Q10, the owner: destructive cutover): the
 * v3 domain joins the retired ones. Updated, procedure §0 (P1-A, the owner: no backward compatibility in alpha): the
 * board lives in fishball_task_scopes_v3_2 and staging's v3_1 (old step states) is retired too.
 */
export const STORE = Object.freeze({
  domain: 'fishball_task_scopes_v4',
  v32: 'fishball_task_scopes_v3_2',
  /** fishball_task_scopes_v3_2.pre-v4-<YYYYMMDDTHHMMSSZ>.json.bak */
  v32Backup: /^fishball_task_scopes_v3_2\.pre-v4-\d{8}T\d{6}Z\.json\.bak$/,
  oldDomains: Object.freeze(['fishball_task_scopes', 'fishball_task_scopes_v2', 'fishball_taskboard', 'fishball_task_scopes_v3', 'fishball_task_scopes_v3_1']),
  shared: 'taskboard_sessions',
})
export const PLUGIN_ID = 'fishball-taskboard'
/**
 * v4 §2 and the lead's precise requirements: taskboard_write_watch_hook's subagent outputs (test data, one per hook
 * kind, admitted by ext.mjs fakeWatchOutput), the arm and hook id prefixes, the arm states and the fire evidence.
 */
export const WATCH = Object.freeze({
  hookPrefix: 'wh_', armPrefix: 'wa_',
  state: Object.freeze({ armed: 'armed', fired: 'fired' }),
  /** Test data: a timer far enough away that it stays armed for a whole file. */
  armedOutput: (title) => ({ title, kind: 'timer', delayMs: 86_400_000 }),
  /** Test data: a timer that fires a moment after it is armed (the host's own deadline). */
  soonOutput: (title, delayMs = 1000) => ({ title, kind: 'timer', delayMs }),
  /** Test data: fires when its sourceTaskId is marked done. */
  doneOutput: (title) => ({ title, kind: 'taskDone' }),
  instruction: 'fbtest write a watch hook for the fixture',
  evidence: Object.freeze({ timer: 'the timer reached its deadline', done: (id) => 'task ' + id + ' was marked done', poll: 'the script check matched' }),
})
