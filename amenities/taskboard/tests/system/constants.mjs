/**
 * Oracle values and harness names of the system rows (a booted DSH with this package and a fake
 * Fishball core), each with its source:
 * - C §n: docs/plugins/fishball-taskboard.md (2026-11-29, task scopes), section n; C §3.1 P its
 *   "Precedence of refusals" paragraph;
 * - CUT: docs/proposals/task-scopes/cutover.md;
 * - CORE: fishball-core's published contracts (contracts/index.d.ts, events.d.ts, targets.d.ts, ui.d.ts)
 *   and the members the lead listed for the fake core (2026-11-29);
 * - DSH: the installed DSH's vocabulary (event types, the user cancel reason);
 * - RUN: the user's running rule of 2026-11-29 (R1, R4; C §2 "Session state"): a `sessions_list` summary
 *   carries `running` (the root turn runs) and `runningSubagents` (its direct subagents running now);
 *   the session is running when running is true or runningSubagents is an integer > 0 (DSH's sidebar
 *   spinner); a missing field reads 0, a negative or non-integer one does not count;
 * - OLD: this package at commit 32160546 (the general per-session board), booted from git to write real
 *   old data; its tools and the global v1 layout of the original board (the old tests' LEGACY seed).
 * Test data and harness timing are marked as such. No implementation file was read.
 */
import path from 'node:path'

const PACKAGE_DIR = path.join(import.meta.dirname, '..', '..')
export const SUBJECT = Object.freeze({ dir: PACKAGE_DIR, name: 'fishball-taskboard' })

/** C §3 (and OLD's taskboard_read/_add/_update/_memo for the cutover's first boot). */
export const TOOL = Object.freeze({
  read: 'taskboard_read', add: 'taskboard_add', update: 'taskboard_update', memo: 'taskboard_memo',
  attach: 'taskboard_attach', detach: 'taskboard_detach', reminder: 'taskboard_reminder',
  watchGrant: 'taskboard_watch_grant', watchCancel: 'taskboard_watch_cancel',
})
export const TOOLS = Object.freeze(Object.values(TOOL))
export const STATUS = Object.freeze({ todo: 'todo', inProgress: 'in_progress', blocked: 'blocked', watching: 'watching', awaitingReview: 'awaiting_review', done: 'done', dropped: 'dropped' })
/** C §2; WAIT (2026-11-30): 'waiting' (pendingInteraction true), never running at the same time. */
export const SESSION_STATE = Object.freeze({ running: 'running', waiting: 'waiting', idle: 'idle', unknown: 'unknown' })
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
  taskClosed: 'TASK_CLOSED',
})
/**
 * ST31 (the user, 2026-11-30: "As soon as a task enters done or dropped, automatically detach ALL its sessions, even if
 * they are still running. Stop the ones that can be stopped before detaching. Detaching also releases them"; C §3.1;
 * the lead's update of the same day): the closing targets, and the endReason of a binding a close ended (Fishball's
 * update and the start-up sweep: closed; the owner's Drop: dropped).
 */
export const CLOSING = Object.freeze(['done', 'dropped'])
export const CLOSE_END = Object.freeze({ closed: 'closed', dropped: 'dropped' })
/** C §2 Binding.endReason, Task.blockedReason. */
export const END_REASON = Object.freeze({ detached: 'detached', released: 'released' })
export const BLOCKED_REASON = Object.freeze({ routineExpired: 'routine_expired', waitingForOwner: 'waiting_for_owner' })
/**
 * WAIT: the user's decisions of 2026-11-30 (relayed by the lead, W1–W9): the refusal while a session
 * waits, the board view's wake states, and the activity line of a status change ('<from> → <to>').
 */
export const WAITING = Object.freeze({
  code: 'SESSIONS_WAITING_FOR_OWNER',
  wakeState: 'waiting-for-owner', expiredState: 'expired',
  transition: (from, to) => from + ' → ' + to,
})
/**
 * The user's status table of 2026-11-30 (C §3.1): Fishball's manual targets per status when no lock applies, the
 * open statuses (which carry the session locks and the host's moves) and the closed ones (never moved by sessions).
 * Updated by the user's table of 2026-11-30 (later revision): todo leaves by hand only to dropped (no todo → blocked);
 * the host's moves (a waiting session blocks a todo task, attach / running start it) are unchanged.
 */
export const TABLE = Object.freeze({
  todo: Object.freeze(['dropped']),
  in_progress: Object.freeze(['blocked', 'watching', 'awaiting_review', 'done', 'dropped']),
  blocked: Object.freeze(['blocked', 'awaiting_review', 'done', 'dropped']),
  watching: Object.freeze(['watching', 'blocked', 'awaiting_review', 'done', 'dropped']),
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
/**
 * C §5: the fixed per-entry instructions, verbatim. NTW (the user, 2026-12-02: "todo tasks should not wake Fishball"):
 * the todo entry, carried only by the owner's Reopen wake.
 */
export const WAKE_TEXT = Object.freeze({
  todo: 'Attach a managed session to this task (taskboard_attach) to start it; the host moves it to in_progress on attach, and you cannot set in_progress yourself. A todo task does not wake you again. You may also mark it dropped.',
  inProgress: 'No attached session is running. Mark this task blocked, awaiting_review, done or dropped, or prompt its attached session(s) to continue (a running session keeps the task in_progress).',
  noAttachment: ' Attach a session first if continuing.',
})
/**
 * NTW (the user, 2026-12-02: "todo tasks should not wake Fishball"): a todo task never wakes Fishball, whatever its
 * routine; its view wake.state is not-actionable (held / expired / waiting-for-owner still take precedence); only an
 * in_progress task with no running / waiting / unknown session wakes (its view due when nothing gates it). The owner's
 * Reopen sends exactly one wake of its own. Fishball's guide and taskboard_set_routine's description say so (the
 * lead's texts of the same day, quoted verbatim in part).
 */
export const NTW = Object.freeze({
  wakeState: Object.freeze({ notActionable: 'not-actionable', due: 'due' }),
  guide: Object.freeze({
    wakes: 'The board wakes you for an in_progress task whose attached sessions are all stopped. A todo task never wakes you, with or without a routine',
    reopen: 'you are woken once with the user\'s instruction',
    /** The old wording, now gone. */
    oldWakes: 'for a todo or in_progress task',
  }),
  setRoutine: Object.freeze({ only: 'Only an in_progress task wakes you', todo: 'A todo task never wakes you, with or without a routine.' }),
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
/** C §4: the board view's members beyond taskboard_read's. */
export const BOARD_EXTRA_KEYS = Object.freeze(['updater', 'imported'])
export const POST_TASK_KEYS = Object.freeze(['id', 'parentId', 'title', 'note', 'status', 'progress'])
export const POST_MEMO_KEYS = Object.freeze(['id', 'text'])

/** CORE: the fake core's names (its row, service, apiVersion) and the K1/K3 vocabulary it serves. */
export const FAKE_CORE = Object.freeze({
  row: 'fbtest-fake-core', service: 'fishballInstance', apiVersion: 2, stateKey: '__fbtestTaskScopesCore',
  managerEnv: 'FBTEST_FAKE_CORE_MANAGER',
  receipt: Object.freeze({ queued: 'queued', held: 'held', duplicate: 'duplicate' }),
  noticeSource: Object.freeze({ kind: 'fishball-notice', form: 'plugin' }),
  sessionsList: 'sessions_list', unknownTarget: 'unknown-target', disconnected: 'disconnected',
  /** C §4 Drop: the per-target bridge operations the host calls, in this order, and the fake's answers (test data). */
  sessionStop: 'session_stop', sessionRelease: 'session_release',
  sessionOps: Object.freeze(['session_stop', 'session_release']),
  opAnswer: Object.freeze({ ok: 'ok', refuse: 'refuse', throw: 'throw', hold: 'hold' }),
  opRefused: 'fbtest-op-refused', opThrown: 'fbtest bridge threw on ',
  targetsVersion: 1, turnFinished: 'turn-finished', outcome: Object.freeze({ completed: 'completed', stopped: 'stopped' }),
  workPurpose: 'work', askOpen: 'open', textBlock: 'text', topic: 'fishball-taskboard',
  targetState: Object.freeze({ connected: 'connected', failed: 'failed' }),
  /** Test data the fake fills an event with; "fishball" names core's ordinary delivery. */
  /** CORE manager/service.js ExtensionError code a closed notice path throws. */
  refused: 'closed',
  mailbox: 'mbx-fbtest', assignment: 'asg-fbtest', digest: 'digest-fbtest', fishball: 'fishball', frameUrl: 'http://127.0.0.1/api/fishball/page/events',
})
/** Test data: the targets and remote sessions the fake connector reports. */
export const TARGET = Object.freeze({
  a: Object.freeze({ targetId: 't-fbtestaaaaaaaaaaaa', endpointEpoch: 'e-fbtestaaaaaaaaaaaa', name: 'fbtest-dsh-a' }),
  b: Object.freeze({ targetId: 't-fbtestbbbbbbbbbbbb', endpointEpoch: 'e-fbtestbbbbbbbbbbbb', name: 'fbtest-dsh-b' }),
})
/** DSH: the world's scripted provider/model (fishball-test-helpers/fake-llm FAKE) and DSH's user cancel. */
export const MODEL = Object.freeze({ provider: 'fishball-test', model: 'test-model' })
export const DSH = Object.freeze({ userKind: 'user', textBlock: 'text', turnEnd: 'turn/end', userMessage: 'user/message', storagesDir: 'storages', json: '.json' })
/** OLD: the original global board's domain and v1 layout; core's manager record. */
export const OLD = Object.freeze({
  rev: '32160546', here: '.', prefix: 'fbtest-old-taskboard-', maxBuffer: 1 << 28,
  globalDomain: 'fishball_taskboard', generalDomain: 'taskboard_sessions', v1: 1,
  recordDir: 'fishball', recordFile: 'chat.json',
})
/** Test data. */
let counter = 0
const unique = () => Date.now().toString(36) + '-' + (++counter)
export const FIXTURE = Object.freeze({
  title: (label) => 'fbtest ' + label + ' ' + unique(),
  remoteSession: () => 'session-fbtest-remote-' + unique(),
  remoteTitle: 'fbtest worker',
  reportText: (label) => 'fbtest report ' + label + ' ' + unique(),
  noteAppend: 'fbtest updater note',
  progress: 40, otherProgress: 70, fullProgress: 100, startProgress: 0, emptyText: '', prose: 'fbtest not json',
  humanText: 'fbtest owner message',
  eventId: () => 'evt-fbtest-' + unique(),
  turnId: () => 'turn-fbtest-' + unique(),
  assignmentId: 'asg-fbtest',
  routineSeconds: 1,
  /** CORE ask-card.d.ts: an open managed question card of the manager. */
  questionCard: (sessionId) => ({ kind: 'question', cardId: 'fbtest-card-' + unique(), handle: 'fbtest-handle-' + unique(), sessionId, questions: [], askedAt: Date.now(), state: 'open' }),
  tz: 'Pacific/Auckland', badTz: 'Not/AZone',
  oldTitle: (n) => 'fbtest old task ' + n, oldMemo: 'fbtest old memo', privateTitle: 'fbtest private board task',
  oldProgress: 30, stamp: Date.UTC(2026, 0, 1), oldRevision: 7,
  oldId: (n) => 't_00000000-0000-4000-8000-' + String(n).padStart(12, '0'),
  oldMemoId: 'm_00000000-0000-4000-8000-000000000001',
})
export const MS_PER_SECOND = 1000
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
 * C §8 (e72c10de) and the lead's R-C / R-D (2026-11-29): a pending review is applied to its task and
 * logged as one activity entry of kind 'review' starting 'pending review applied: ', listing
 * 'status <from> → <to>' / 'progress <from> → <to>', or 'kept'.
 */
export const APPLIED = Object.freeze({
  kind: 'review', prefix: 'pending review applied: ', kept: 'kept',
  status: (from, to) => 'status ' + from + ' → ' + to, progress: (from, to) => 'progress ' + from + ' → ' + to,
  /** The general board's (OLD) and the lead's suggestion of a filed done: done at 100. */
  suggestion: Object.freeze({ status: 'done', progress: 100 }),
  /** Test data: suggestion values the contract does not accept (an unknown status, progress over 100). */
  invalid: Object.freeze({ status: 'fbtest-not-a-status', progress: 150 }),
})
/** The task-scopes board's storage domain (C §2) and the legacy v2 envelope (CUT; the lead's R-C), test data shape. */
export const STORE = Object.freeze({ domain: 'fishball_task_scopes', v2: 2, pending: 'pending' })
export const PLUGIN_ID = 'fishball-taskboard'
/** RUN: the summary's field names (K1 sessions_list, the connector's runningSubagents). */
export const SUMMARY = Object.freeze({
  running: 'running', subagents: 'runningSubagents',
  /** WAIT (the user, 2026-11-30): the session waits on the owner; core's listed entry states (SEAM_TARGETS.sessionState). */
  pending: 'pendingInteraction', state: Object.freeze({ running: 'running', waiting: 'waiting' }),
})
/**
 * RUN / C §2: the state an attached session's summary gives (R4 d and its contrast rows).
 * `runningSubagents: undefined` is a summary without the field (an older connector).
 */
export const RUN_ROWS = Object.freeze([
  ['running false × runningSubagents 1 (subagents only)', false, 1, SESSION_STATE.running],
  ['running false × runningSubagents 2', false, 2, SESSION_STATE.running],
  ['running false × runningSubagents 0', false, 0, SESSION_STATE.idle],
  ['running false × runningSubagents missing', false, undefined, SESSION_STATE.idle],
  ['running false × runningSubagents -1', false, -1, SESSION_STATE.idle],
  ['running false × runningSubagents 0.5', false, 0.5, SESSION_STATE.idle],
  ['running false × runningSubagents "1"', false, '1', SESSION_STATE.idle],
  ['running true × runningSubagents 0', true, 0, SESSION_STATE.running],
  ['running true × runningSubagents 3', true, 3, SESSION_STATE.running],
  ['running true × runningSubagents missing', true, undefined, SESSION_STATE.running],
].map(([label, running, runningSubagents, state]) => Object.freeze({ label, running, runningSubagents, state })))
/**
 * C §7 (the 2026-11-29 rewrite, lines 234-250; the user: "a simple single-turn request that only updates
 * the task board"): the request's user JSON and its rows, the only accepted answer's keys, the bounds of
 * progress and noteAppend, and the fixed skip words of the task's activity.
 */
export const UPDATER = Object.freeze({
  requestKeys: Object.freeze(['report', 'tasks']),
  taskKeys: Object.freeze(['id', 'note', 'progress', 'status', 'title']),
  userRole: 'user',
  progressMin: 0, progressMax: 100, noteMaxChars: 400,
  skip: Object.freeze({ invalidOutput: 'invalid-output', stale: 'stale' }),
})
/** Test data of the updater rows (the scripted reply's tool call and error code; fake-llm step kinds). */
export const UPDATER_FIXTURE = Object.freeze({
  tool: 'taskboard_update', failCode: 'fbtest-updater-failure', maxTokens: 'max-tokens',
  /** A note of exactly n characters, unique per call. */
  noteOf: (n) => { const head = 'fbtest note ' + unique() + ' '; return (head + 'x'.repeat(Math.max(0, n - head.length))).slice(0, n) },
  blank: '   ', fence: '```json\n', fenceEnd: '\n```', around: 'fbtest here is the patch: ', extraKey: 'fbtestExtra',
  halfProgress: 50.5, stringProgress: '50',
})
/**
 * Q (the lead's requirements of 2026-11-30): the owner's Drop (E) and Reopen (F), and Fishball's guide (G).
 * - Drop's per-binding outcomes; the activity's owner kind and status line;
 * - Reopen's instruction bound (Unicode code points after trimming) and the reopen wake's parts;
 * - the guide section's name and the facts it must state.
 */
export const OWNER = Object.freeze({
  outcome: Object.freeze({ released: 'released', stopped: 'stopped', detached: 'detached', failed: 'failed' }),
  ownerKind: 'owner',
  statusLine: (from, to) => from + ' → ' + to,
  sessionKeys: Object.freeze(['bindingId', 'outcome', 'sessionId', 'targetId']),
  instructionMax: 500,
  /** B (the user, 2026-11-30): the reopen's activity line carries the instruction. */
  reopenedLine: (instruction) => 'reopened by the owner: ' + instruction,
  field: Object.freeze({ taskId: 'taskId', expectedVersion: 'expectedVersion', instruction: 'instruction' }),
  wakeProgress: (progress) => '(todo, ' + progress + '%)',
  /** The user's table (2026-11-30, later revision): the reopen wake's todo text ends so (was "blocked or dropped"). */
  reopenWakeEnd: 'You may also mark it dropped.', oldReopenWakeEnd: 'blocked or dropped',
  guideSection: 'fishball-taskboard',
  guide: Object.freeze([
    ['names taskboard_read', /taskboard_read/],
    ['speaks of quotes', /quot/i],
    ['names the id', /\bid\b/],
    ['names the title', /\btitle\b/i],
    ['speaks of dropping', /drop/i],
    ['speaks of reopening', /reopen/i],
  ]),
  /** Test data: an emoji is one code point and two UTF-16 units. */
  emoji: '🐟',
  instruction: (label) => 'fbtest continue ' + label + ' ' + unique(),
  hostileInstruction: 'fbtest say "hi" to <b>them</b> \\ now',
  lineBreaks: Object.freeze([['\n', 'a line feed'], ['\r', 'a carriage return']]),
  /** Test data: whitespace only (blank after trimming). */
  blank: '   ',
  /**
   * C §3.1 (the lead, 2026-11-30): the host's fixed text per close outcome, the same for every close (Drop, Approve,
   * Fishball's close), and the per-session line "session <sessionId> on <targetId>: <text>" the owner line and the
   * notice carry.
   */
  outcomeText: Object.freeze({
    released: 'stopped and released to the user',
    stopped: 'stopped, but it could not be released (it is no longer attached; it is still yours to manage)',
    detached: 'detached only (it still serves another open task, or was attached while the task closed)',
    failed: 'could not be stopped or released, so it may still be running; detached',
  }),
  sessionLine: (sessionId, targetId, outcome) => 'session ' + sessionId + ' on ' + targetId + ': ' + OWNER.outcomeText[outcome],
})
/** Code points of a string (an emoji counts once). */
export const codePoints = (s) => [...s].length

/** Harness timing only; never an oracle. */
export const WAIT = Object.freeze({ pollMs: 100, quietMs: 1500, untilMs: 20000, testMs: 240000, expiryMarginMs: 1500 })
/**
 * AP: the owner's Approve (C §3.1 "Approve", §4 Approve and its routes row; the approved design
 * docs/proposals/taskboard-approve/ on taskboard-approve-design @5227ccf1; the lead's requirements of 2026-11-30):
 * - its route (C §4 routes table);
 * - a refusal's fixed `to` (the target status of an approve);
 * - the task's owner activity line, verbatim;
 * - Fishball's one notice, verbatim, the title JSON-quoted;
 * - the line Fishball's guide (system prompt section fishball-taskboard) gains, verbatim (the lead's wording of
 *   2026-11-30, second revision).
 */
export const APPROVE = Object.freeze({
  route: '/api/fishball-taskboard/approve',
  to: 'done',
  ownerText: 'approved by the owner',
  notice: (title, id) => 'Task board: Owner approved ' + JSON.stringify(title) + ' (task ' + id + '). Task is done. This is information only; no further work is requested.',
  /**
   * C §3.1 Approve (the lead, 2026-11-30): with sessions, the owner line is "approved by the owner" then "; " and each
   * OWNER.sessionLine joined by "; "; the notice is its first line then "\n  · " and each line (none without a session).
   */
  ownerLine: (lines) => [APPROVE.ownerText, ...lines].join('; '),
  fullNotice: (title, id, lines) => [APPROVE.notice(title, id), ...lines].join('\n  · '),
  guideLine: '- Besides drop and reopen (below), the user can approve a task that is awaiting_review from the board: it becomes done and you are told once. That notice is information only; do not start more work on the task because of it.',
  /** Test data: a title JSON must escape (quotes, a backslash, markup). */
  hostileTitle: () => 'fbtest "approve" \\ <b>me</b> ' + unique(),
})
export const V2 = Object.freeze({
  lifecycle: 'session_lifecycle', cleanup: 'session_cleanup', generation: 'fbtest-generation',
  staleReview: 'REVIEW_STALE',
  block: Object.freeze({ reason: 'Waiting for more information', hook: Object.freeze({ kind: 'userFeedback' }) }),
  review: Object.freeze({ whatToReview: 'Check the totals', resultSummary: 'Reconciliation is complete' }),
})
