/**
 * Oracle values and harness names of the system rows (a booted DSH with this package and a fake
 * Fishball core), each with its source:
 * - C §n: docs/plugins/fishball-taskboard.md (2026-11-29, task scopes), section n; C §3.1 P its
 *   "Precedence of refusals" paragraph;
 * - V3: the approved design docs/design/taskboard-v3/README.md and the lead's implementation contract of 2026-12-04
 *   (Projects, the manager tools' shapes, the v3 storage domain, Send back's decision table, project delete);
 * - CORE: fishball-core's published contracts (contracts/index.d.ts, events.d.ts, targets.d.ts, ui.d.ts)
 *   and the members the lead listed for the fake core (2026-11-29);
 * - DSH: the installed DSH's vocabulary (event types, the user cancel reason);
 * - RUN: the user's running rule of 2026-11-29 (R1, R4; C §2 "Session state"): a `sessions_list` summary
 *   carries `running` (the root turn runs) and `runningSubagents` (its direct subagents running now);
 *   the session is running when running is true or runningSubagents is an integer > 0 (DSH's sidebar
 *   spinner); a missing field reads 0, a negative or non-integer one does not count;
 * Test data and harness timing are marked as such. No implementation file was read.
 */
import path from 'node:path'

const PACKAGE_DIR = path.join(import.meta.dirname, '..', '..')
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
  taskClosed: 'TASK_CLOSED', alreadyBound: 'SESSION_ALREADY_BOUND',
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
/** TBP3 §1: two more host values, the step gate (next_step) and a step awaiting the owner (step_review). */
export const BLOCKED_REASON = Object.freeze({ routineExpired: 'routine_expired', waitingForOwner: 'waiting_for_owner', nextStep: 'next_step', stepReview: 'step_review' })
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
/**
 * C §5: the fixed per-entry instructions, verbatim. PW (the owner's persistent-wake decision of 2026-12-05, the lead's
 * wording of the same day): the todo entry, carried while an owner instruction (Reopen, Send back) stands, and the
 * entry of a blocked task whose hook resolved (it now wakes on its own).
 */
export const WAKE_TEXT = Object.freeze({
  todo: 'Attach a managed session to this task (taskboard_attach) to start it; the host moves it to in_progress on attach, and you cannot set in_progress yourself. Until it leaves todo, the owner\'s instruction wakes you again after each of your turns. You may also mark it dropped.',
  blocked: 'Constraint lifted, task still blocked. Review the condition and move the task forward.',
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
  /** PW (the lead's guide wording of 2026-12-05, verbatim in part). */
  guide: Object.freeze({
    wakes: 'todo is passive: it is listed in your context and never starts a turn by itself, unless the user reopened it or sent it back (below).',
    persistent: 'Unattended in_progress work and a blocked task whose hook resolved wake you again after each of your turns until you resolve them',
    reopen: 'you are woken with the user\'s instruction (a reopen always has one) after each of your turns until it leaves todo',
    /** The old wordings, now gone. */
    oldWakes: 'for a todo or in_progress task',
    oldReopen: 'you are woken once with the user\'s instruction',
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
/** C §4, V3: the board view's members beyond taskboard_read's; TBP3: the procedure library. */
export const BOARD_EXTRA_KEYS = Object.freeze(['updater', 'defaultProjectId', 'projects', 'home', 'procedures'])
export const POST_TASK_KEYS = Object.freeze(['id', 'title', 'note', 'status'])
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
  /** ext.mjs coreWatch: which provider's onChange calls are counted. */
  watch: Object.freeze({ waiting: 'waiting', topic: 'topic' }),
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
/**
 * PW R2 (the owner, 2026-12-05, revised by the lead the same day): the stored turn/end reasons a manager setup reads.
 * completed, and a turn the host cut (aborted with cause disposed, or interrupted), are a settled stop; an error and the
 * owner's Stop (aborted with cause user, DSH.userKind) are not. `failure` is test data: the scripted model's error code.
 */
export const TURN_END = Object.freeze({ completed: 'completed', aborted: 'aborted', interrupted: 'interrupted', disposed: 'disposed', error: 'error', failure: 'fbtest-turn-failure' })
/** Test data. */
let counter = 0
const unique = () => Date.now().toString(36) + '-' + (++counter)
export const FIXTURE = Object.freeze({
  title: (label) => 'fbtest ' + label + ' ' + unique(),
  remoteSession: () => 'session-fbtest-remote-' + unique(),
  remoteTitle: 'fbtest worker',
  reportText: (label) => 'fbtest report ' + label + ' ' + unique(),
  noteAppend: 'fbtest updater note',
  emptyText: '', prose: 'fbtest not json',
  humanText: 'fbtest owner message',
  eventId: () => 'evt-fbtest-' + unique(),
  turnId: () => 'turn-fbtest-' + unique(),
  assignmentId: 'asg-fbtest',
  routineSeconds: 1,
  /** CORE ask-card.d.ts: an open managed question card of the manager. */
  questionCard: (sessionId) => ({ kind: 'question', cardId: 'fbtest-card-' + unique(), handle: 'fbtest-handle-' + unique(), sessionId, questions: [], askedAt: Date.now(), state: 'open' }),
  tz: 'Pacific/Auckland', badTz: 'Not/AZone',
  /** A well-formed task id no board holds (unknown-task rows). */
  oldId: (n) => 't_00000000-0000-4000-8000-' + String(n).padStart(12, '0'),
  memo: 'fbtest memo',
  /** V3: a unique Project name (no '/'). */
  name: (label) => 'fbtest ' + label + ' ' + unique(),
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
/** RUN: the summary's field names (K1 sessions_list, the connector's runningSubagents). */
export const SUMMARY = Object.freeze({
  running: 'running', subagents: 'runningSubagents',
  /** WAIT (the user, 2026-11-30): the session waits on the owner; core's listed entry states (SEAM_TARGETS.sessionState). */
  pending: 'pendingInteraction', state: Object.freeze({ running: 'running', waiting: 'waiting' }),
})
/**
 * C §2 "Session state", §3 Attach (the review of 2026-12-06, P1-3): the board reads one sessions_list page of at most
 * `pageLimit` managed sessions. A shorter answer lists every managed session, so one left out is not managed here; a
 * full page may leave sessions out, so their absence proves nothing and a session read earlier is no longer verified.
 */
export const INVENTORY = Object.freeze({ pageLimit: 100 })
/**
 * TBP3 §1 (taskboard_update sets a procedure only "before the task ever had a binding"; the review of 2026-12-06, P2):
 * the board keeps at most `closedBindings` closed bindings as history, oldest out first. Having been attached is a
 * fact of the task that this pruning must not erase.
 */
export const BINDING_HISTORY = Object.freeze({ closedBindings: 200 })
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
 * noteAppend, and the fixed skip words of the task's activity.
 */
export const UPDATER = Object.freeze({
  requestKeys: Object.freeze(['report', 'tasks']),
  /** V3: the request's task rows carry no progress. */
  taskKeys: Object.freeze(['id', 'note', 'status', 'title']),
  userRole: 'user',
  noteMaxChars: 400,
  skip: Object.freeze({ invalidOutput: 'invalid-output', stale: 'stale' }),
})
/** Test data of the updater rows (the scripted reply's tool call and error code; fake-llm step kinds). */
export const UPDATER_FIXTURE = Object.freeze({
  tool: 'taskboard_update', failCode: 'fbtest-updater-failure', maxTokens: 'max-tokens',
  /** A note of exactly n characters, unique per call. */
  noteOf: (n) => { const head = 'fbtest note ' + unique() + ' '; return (head + 'x'.repeat(Math.max(0, n - head.length))).slice(0, n) },
  blank: '   ', fence: '```json\n', fenceEnd: '\n```', around: 'fbtest here is the patch: ', extraKey: 'fbtestExtra',
  /** V3: progress in an answer row rejects the whole answer, whatever its value. */
  progressValues: Object.freeze([['0', 0], ['50', 50], ['null', null]]),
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
  field: Object.freeze({ taskId: 'taskId', expectedVersion: 'expectedVersion', instruction: 'instruction', reviewId: 'reviewId' }),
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

/**
 * PW R3 (the owner, 2026-12-05; SCHEDULE.wakeGapMs): the minimum time between two board wakes. A stop inside it defers
 * the wake to the gap's end. The harness waits out its remainder before an owner turn (world.mjs wakeGap).
 */
export const WAKE_GAP_MS = 30_000
/** Harness timing only; never an oracle. */
export const WAIT = Object.freeze({ pollMs: 100, quietMs: 1500, untilMs: 20000, testMs: 240000, expiryMarginMs: 1500, gapMarginMs: 2000 })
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
  /** V3 (the lead, 2026-12-04): reviewId is mandatory; test data for a task that has no review (any id is refused by status). */
  noReview: 'r_fbtest_none',
  ownerText: 'approved by the owner',
  notice: (title, id) => 'Task board: Owner approved ' + JSON.stringify(title) + ' (task ' + id + '). Task is done. This is information only; no further work is requested.',
  /**
   * C §3.1 Approve (the lead, 2026-11-30): with sessions, the owner line is "approved by the owner" then "; " and each
   * OWNER.sessionLine joined by "; "; the notice is its first line then "\n  · " and each line (none without a session).
   */
  ownerLine: (lines) => [APPROVE.ownerText, ...lines].join('; '),
  decisionNotice: (title, id) => 'Task board: Review approved ' + JSON.stringify(title) + ' (task ' + id + '). Task is done. This is information only; no further work is requested.',
  guideLine: '- Besides drop and reopen (below), the user can approve a task that is awaiting_review from the board: it becomes done and you are told once. That notice is information only; do not start more work on the task because of it.',
  /** Test data: a title JSON must escape (quotes, a backslash, markup). */
  hostileTitle: () => 'fbtest "approve" \\ <b>me</b> ' + unique(),
})
// ================================================================= V3: Projects (docs/design/taskboard-v3/README.md)
/**
 * V3 (the lead's contract, "Data model" and "Manager tools"): the reserved Default Project, the actions of
 * taskboard_project, its refusal codes and fields, the path separator, the name bound (code points after trimming), the
 * old-depth boundary (the removed task tree stopped at five levels) and the delete preview / receipt keys.
 */
export const PROJECT = Object.freeze({
  defaultId: 'p_default', defaultName: 'Default Project', idPrefix: 'p_', separator: '/', nameMax: 200,
  /** One level beyond the removed depth cap of five. */
  deepLevels: 7,
  action: Object.freeze({ create: 'create', rename: 'rename', list: 'list', delete: 'delete' }),
  /** C §3 Projects: `deleting` refuses a write to a member of a claimed deletion. */
  code: Object.freeze({ notFound: 'PROJECT_NOT_FOUND', nameTaken: 'PROJECT_NAME_TAKEN', isDefault: 'DEFAULT_PROJECT', deleting: 'PROJECT_DELETING' }),
  field: Object.freeze({
    name: 'name', parent: 'parent_project_id', id: 'id', project: 'project', projectId: 'project_id',
    token: 'confirm_token', action: 'action', title: 'title', status: 'status',
  }),
  entryKeys: Object.freeze(['direct', 'id', 'name', 'parent_project_id', 'project_path', 'subtree']),
  /** Updated, TBP3 §2.6: the preview also names the procedures owned by the subtree (procedure_ids, procedures count). */
  previewKeys: Object.freeze(['confirm_token', 'destination', 'id', 'procedure_ids', 'procedures', 'project_ids', 'project_path', 'projects', 'sessions', 'task_ids', 'tasks']),
  deletedKeys: Object.freeze(['destination', 'id', 'operation_id', 'project_path', 'removed_project_ids', 'sessions', 'task_ids']),
  outcomes: Object.freeze(['released', 'stopped', 'failed', 'detached', 'unknown']),
  route: '/api/fishball-taskboard/project/delete',
  /** Test data: a Project-ID spelling of the uuid kind, and a well-formed id no board holds. */
  uuidId: 'p_00000000-0000-4000-8000-000000000001',
  missingId: 'p_00000000-0000-4000-8000-0000000000ff',
  /** Test data: one name in NFD and the same name in NFC (equal after normalization). */
  nfd: 'Cafe\u0301', nfc: 'Caf\u00e9',
})
/** V3: the default destination every delete names. */
export const DEFAULT_DESTINATION = Object.freeze({ id: PROJECT.defaultId, project_path: PROJECT.defaultName })
/**
 * V3 ("Reject the old language at the tool boundary"): the removed keys and values the registered tools refuse with
 * invalid-input naming the key, even when null, zero or empty. [label, where, key, value]; `where` is top (the call's
 * own arguments) or item (taskboard_add's tasks[i]).
 */
export const REMOVED = Object.freeze({
  keys: Object.freeze(['parentId', 'subtasks', 'progress']),
  add: Object.freeze([
    ['parentId null', 'top', 'parentId', null], ['parentId a task id', 'top', 'parentId', 't_00000000-0000-4000-8000-000000000001'],
    ['subtasks []', 'top', 'subtasks', []], ['progress 0', 'top', 'progress', 0], ['progress null', 'top', 'progress', null],
    ['tasks[i].subtasks []', 'item', 'subtasks', []], ['tasks[i].parentId null', 'item', 'parentId', null],
    ['tasks[i].progress 0', 'item', 'progress', 0],
  ]),
  update: Object.freeze([['parentId null', 'parentId', null], ['progress 0', 'progress', 0], ['progress 100', 'progress', 100], ['subtasks []', 'subtasks', []]]),
  read: Object.freeze([['progress 0', 'progress', 0], ['parentId null', 'parentId', null]]),
  itemField: (i, key) => 'tasks[' + i + '].' + key,
})
/**
 * V3 Send back (the lead's contract, "Owner routes"): the route, the feedback bound (code points after trimming), the
 * refusal codes, the wake's dedupe-key ending and the waiting panel's source and row keys.
 */
/**
 * V3 (the lead, 2026-12-04): the refusals of an owner review decision, Send back's and Approve's alike (REVIEW_STALE is
 * gone; Approve's version mismatch is the ordinary stale).
 */
export const REVIEW_DECISION = Object.freeze({ statusChanged: 'REVIEW_STATUS_CHANGED', replaced: 'REVIEW_REPLACED', busy: 'REVIEW_SESSION_BUSY', unavailable: 'REVIEW_UNAVAILABLE' })
export const SEND_BACK = Object.freeze({
  route: '/api/fishball-taskboard/send-back',
  feedbackMax: 500, field: 'feedback',
  code: REVIEW_DECISION,
  dedupeEnd: (reviewId) => 'owner:' + reviewId,
  source: 'fishball-taskboard',
  rowKeys: Object.freeze(['id', 'review', 'sessions', 'taskId', 'title', 'version']),
  sessionKeys: Object.freeze(['bindingId', 'sessionId', 'state', 'title']),
  feedback: (label) => 'fbtest feedback ' + label + ' ' + unique(),
})
/**
 * V3 "Wakes": a wake entry's head, with no percent (the title JSON-quoted as before), and the sentences of the manager
 * guide (the lead's wording, verbatim) and the words it must no longer teach.
 */
export const WAKE_ENTRY = Object.freeze({ head: (id, title, status) => '- Task ' + id + ' ' + JSON.stringify(title) + ' (' + status + '):', percent: '%' })
export const GUIDE_V3 = Object.freeze({
  projects: 'Create a Project for a group of independent tasks. List Projects to find an ID or exact path; omit project to add to Default. Use a dependency hook when work must wait.',
  gone: Object.freeze([/subtask/i, /parentId/, /\bprogress\b/i, /\bchildren\b/i]),
})
// ================================================================= TBP3: procedures
/**
 * TBP3: the approved design docs/design/taskboard-procedure/README.md (§n) with the owner's answers to
 * OPEN-QUESTIONS.md (Q1–Q11, binding) and the lead's fixed names of 2026-12-05 (tools, owner route, codes, ID prefixes,
 * blockedReason values, the TaskView / board view members, wake.state next-step, the delete answer):
 * - the two tools' actions, the owner route, the step states and the library bounds (Q9);
 * - the refusal codes and fields; the delete answer's keys;
 * - the fixed wake instructions and the per-step wake line (§2.6, verbatim).
 */
export const PROCEDURE = Object.freeze({
  idPrefix: 'pr_', stepPrefix: 'ps_',
  route: '/api/fishball-taskboard/procedure',
  action: Object.freeze({ list: 'list', create: 'create', update: 'update', delete: 'delete' }),
  step: Object.freeze({ done: 'done', skip: 'skip', redo: 'redo', revise: 'revise' }),
  state: Object.freeze({ pending: 'pending', open: 'open', review: 'review', done: 'done', skipped: 'skipped' }),
  /** Q9: 1–20 stages, 1–5 steps per stage, names 1–200 code points, instruction 0–2000, 100 procedures per board. */
  limit: Object.freeze({ stages: 20, steps: 5, name: 200, instruction: 2000, perBoard: 100 }),
  code: Object.freeze({
    noProcedure: 'NO_PROCEDURE', stepNotFound: 'STEP_NOT_FOUND', stepNotOpen: 'STEP_NOT_OPEN', stepRequired: 'STEP_REQUIRED',
    alreadyStaffed: 'STEP_ALREADY_STAFFED', reviewRequired: 'REVIEW_REQUIRED', reviewBusy: 'REVIEW_SESSION_BUSY',
    reviewUnavailable: 'REVIEW_UNAVAILABLE', complete: 'PROCEDURE_COMPLETE', incomplete: 'PROCEDURE_INCOMPLETE',
    started: 'PROCEDURE_STARTED', notFound: 'PROCEDURE_NOT_FOUND', nameTaken: 'PROCEDURE_NAME_TAKEN',
    invalidInput: 'invalid-input', limitReached: 'limit-reached', stale: 'stale',
  }),
  field: Object.freeze({ name: 'name', stages: 'stages' }),
  /** §1 per-task snapshot / the lead: TaskView.procedure's members and a step view's (review_record only in review). */
  viewKeys: Object.freeze(['complete', 'name', 'source', 'stage', 'stages']),
  stepKeys: Object.freeze(['id', 'instruction', 'name', 'review', 'sessions', 'state']),
  sourceKeys: Object.freeze(['id', 'name', 'project_id', 'version']),
  /** The lead: delete answers {deleted: id, tasks_using: n}; list entries carry scope and tasks_using. */
  deleted: 'deleted', tasksUsing: 'tasks_using', scope: 'scope',
  wakeState: 'next-step',
  wakeText: Object.freeze({
    nextStep: 'A procedure step has no session. Attach a new managed session to each listed step (taskboard_attach with stepId), or skip or redo it with taskboard_step.',
    procedureComplete: 'Every procedure step is done. File the review: status awaiting_review with a review payload.',
  }),
  /** §2.6: a wake entry's line per current step, here the unstaffed form. */
  noSessionLine: (stepId, name, state) => '· step ' + stepId + ' ' + JSON.stringify(name) + ' (' + state + '): no session',
})
