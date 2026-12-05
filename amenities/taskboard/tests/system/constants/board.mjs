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
  attach: 'taskboard_attach', detach: 'taskboard_detach', writeWatchHook: 'taskboard_write_watch_hook', project: 'taskboard_project',
  /** TBP3 (the lead's implementation decisions, 2026-12-05): the procedure library and the step tool. */
  procedure: 'taskboard_procedure', step: 'taskboard_step',
})
export const TOOLS = Object.freeze(Object.values(TOOL))
export const AUTHORED = Object.freeze({
  block: Object.freeze({ reason: 'Wait for the fixture deadline', hook: Object.freeze({ kind: 'time', at: '2099-01-01T00:00:00Z' }) }),
  review: Object.freeze({ whatToReview: 'Inspect the synthetic results', howToVerify: 'Compare the report totals' }),
})
export const STATUS = Object.freeze({ todo: 'todo', inProgress: 'in_progress', watching: 'watching', blocked: 'blocked', awaitingReview: 'awaiting_review', done: 'done', dropped: 'dropped' })
/** C §3, §3.1, §4. */
export const CODE = Object.freeze({
  startViaAttach: 'START_VIA_ATTACH', inProgressViaRunning: 'IN_PROGRESS_VIA_RUNNING_SESSION',
  stillRunning: 'SESSIONS_STILL_RUNNING', stateUnknown: 'SESSION_STATE_UNKNOWN', notAllowed: 'STATUS_TRANSITION_NOT_ALLOWED',
  initialTodo: 'INITIAL_STATUS_MUST_BE_TODO', notManaged: 'SESSION_NOT_MANAGED', targetUnavailable: 'TARGET_UNAVAILABLE',
  targetAmbiguous: 'TARGET_AMBIGUOUS', stale: 'stale', unavailable: 'board-unavailable', invalidInput: 'invalid-input',
  /** WAIT W5 (2026-11-30). */
  waitingForOwner: 'SESSIONS_WAITING_FOR_OWNER',
  notFound: 'not-found',
  /** ST31 (the user, 2026-11-30; C §3.1): taskboard_attach to a done or dropped task. */
  taskClosed: 'TASK_CLOSED', alreadyBound: 'SESSION_ALREADY_BOUND',
})
/** TBP3 §1: two more host values, the step gate (next_step) and a step awaiting the owner (step_review). */
export const BLOCKED_REASON = Object.freeze({ routineExpired: 'routine_expired', waitingForOwner: 'waiting_for_owner', nextStep: 'next_step', stepReview: 'step_review' })
/**
 * The user's status table of 2026-11-30 (C §3.1): Fishball's manual targets per status when no lock applies, the
 * open statuses (which carry the session locks and the host's moves) and the closed ones (never moved by sessions).
 * Updated by the user's table of 2026-11-30 (later revision): todo leaves by hand only to dropped (no todo → blocked);
 * the host's moves (a waiting session blocks a todo task, attach / running start it) are unchanged.
 */
export const TABLE = Object.freeze({
  todo: Object.freeze(['watching', 'dropped']),
  in_progress: Object.freeze(['watching', 'blocked', 'awaiting_review', 'done', 'dropped']),
  watching: Object.freeze(['blocked', 'awaiting_review', 'done', 'dropped']),
  blocked: Object.freeze(['awaiting_review', 'done', 'dropped']),
  awaiting_review: Object.freeze(['dropped']),
  done: Object.freeze(['dropped']),
  dropped: Object.freeze(['done']),
})
/** The user's table (2026-11-30, later revision): the START_VIA_ATTACH hint's start. */
export const HINT = Object.freeze({ startViaAttach: 'From todo you may only set dropped.' })
export const OPEN_STATUSES = Object.freeze(['todo', 'in_progress', 'blocked', 'awaiting_review'])
export const CLOSED_STATUSES = Object.freeze(['done', 'dropped'])
/** C §6 (the user, 2026-11-30): the expiry notice's line for a status change, and for a status kept. */
const EXPIRED_SUFFIX = ' (routine expired; it no longer wakes you)'
export const EXPIRY = Object.freeze({
  suffix: EXPIRED_SUFFIX,
  changed: (from, to) => from + ' → ' + to + EXPIRED_SUFFIX,
  stays: (status) => 'stays ' + status + EXPIRED_SUFFIX,
})
/** C §4 routes and HTTP answers (C §3.1 P: transition refusals and stale are 409). */
export const ROUTE = Object.freeze({
  board: '/api/fishball-taskboard/board', routine: '/api/fishball-taskboard/routine',
  /** Q (the lead's requirements of 2026-11-30, E/F): the owner's Drop and Reopen. */
  drop: '/api/fishball-taskboard/drop', reopen: '/api/fishball-taskboard/reopen',
  settings: '/api/fishball-taskboard/settings', models: '/api/fishball-taskboard/models', events: '/api/fishball-taskboard/events',
  tzParam: 'tz', post: 'POST',
  status: Object.freeze({ ok: 200, badRequest: 400, notFound: 404, conflict: 409, unavailable: 503 }),
  /** 2xx: a route that answered success. */
  success: (status) => status >= 200 && status < 300,
})
/** C §4, V3: the board view's members beyond taskboard_read's; TBP3: the procedure library. */
export const BOARD_EXTRA_KEYS = Object.freeze(['updater', 'defaultProjectId', 'projects', 'home', 'procedures'])
export const POST_TASK_KEYS = Object.freeze(['id', 'title', 'note', 'status'])
export const POST_MEMO_KEYS = Object.freeze(['id', 'text'])
/** C §3 TaskView.wake.reason while a routine holds a task (065e4eaf contract change 7). */
export const WAKE_REASON = Object.freeze({ dailyLimit: 'daily-limit', minInterval: 'min-interval' })
/** C §4: request fields named in refusals. */
export const FIELD = Object.freeze({ expectedVersion: 'expectedVersion', to: 'to' })
/** Test data for routines in the system rows. */
export const ROUTINE = Object.freeze({ oneADay: 1, largeDaily: 1000, hourSeconds: 3600 })
/**
 * C §2, §3, §4 (e72c10de; the user, 2026-11-29: no review queue): the withdrawn review route and its old body
 * words (C §4 before e72c10de), and the view members that no longer exist.
 */
export const WITHDRAWN = Object.freeze({
  reviewRoute: '/api/fishball-taskboard/review', decision: 'confirm', reviewId: 'r_fbtest-withdrawn',
  readKey: 'reviews', taskKey: 'review',
})
/**
 * V3 (the lead's contract, "Storage / upgrade"): the v3 domain, the old board-owned domains a fresh v3 board deletes
 * once, and the shared per-session domain it never opens. Updated, TBP3 (Q10, the owner: destructive cutover): the
 * board lives in fishball_task_scopes_v3_1 and the v3 domain joins the retired ones.
 */
export const STORE = Object.freeze({
  domain: 'fishball_task_scopes_v3_1',
  oldDomains: Object.freeze(['fishball_task_scopes', 'fishball_task_scopes_v2', 'fishball_taskboard', 'fishball_task_scopes_v3']),
  shared: 'taskboard_sessions',
})
export const PLUGIN_ID = 'fishball-taskboard'
