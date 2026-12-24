/** DSH's, fishball-core's and the connector's names this row reads; its routes, tools and prompt section. */
import { FISHBALL_HOST } from 'fishball-shared/instance-follower'
export const NAMESPACE = 'fishball-taskboard'

export const TOOL = Object.freeze({
  read: 'taskboard_read',
  add: 'taskboard_add',
  update: 'taskboard_update',
  writeWatchHook: 'taskboard_write_watch_hook',
  memo: 'taskboard_memo',
  project: 'taskboard_project',
  /** The manager's tool for one task's own Session (start, message, answer, escalate, stop, resume; project-entries.js). */
  task: 'taskboard_task',
  /** A Task asking its Project manager (task-entries.js). */
  askProject: 'taskboard_ask_project',
  attach: 'taskboard_attach',
  detach: 'taskboard_detach',
  procedure: 'taskboard_procedure',
  step: 'taskboard_step',
  /** The task role's read of its own card only (split task B02, task-entries.js). */
  readOwn: 'taskboard_read_own',
  /** The task role's block of its own card with one time or dependency hook (split task B03, task-entries.js). */
  blockOwn: 'taskboard_block_own',
  /** The task role's submission of its own card for the owner's final acceptance (split task L02, task-entries.js). */
  submitOwn: 'taskboard_submit_own',
  /** The task role's arm of its own watching card with a definition it submits (split task A02, task-entries.js). */
  watchOwn: 'taskboard_watch_own',
  /** Append one ordered requirement addition to a card (split task B06). */
  append: 'taskboard_append',
  /** A task appending one ordered requirement addition to its own card only (split task B06, task-entries.js). */
  appendOwn: 'taskboard_append_own',
  /** A task publishing its latest report on its own card only (split task U12, task-entries.js). */
  reportOwn: 'taskboard_report_own',
  /** A task's own Session giving its task up: told to its manager, never a close (failures.js). */
  giveUpOwn: 'taskboard_give_up_own',
  /** Main's and a Project session's self-drawn icon for its own Project (docs/project-icon.md); the owner-approved name. */
  setProjectIcon: 'set_project_icon',
  /** Main's and a Project session's question to a related Project, and the search of those (project-exchange.js). */
  projectExchange: 'taskboard_project_exchange',
  projectSearch: 'taskboard_project_search',
})

/** The guide's prompt section, right after the persona prefix (past core's private-skills section). */
export const GUIDE = Object.freeze({ sectionName: NAMESPACE, anchor: 'DEPLOYMENT_PERSONA_PREFIX', offset: 2 })

/** The UI's routes; the browser half restates them (a chunk imports no module). */
export const ROUTE = Object.freeze({
  board: '/api/fishball-taskboard/board',
  events: '/api/fishball-taskboard/events',
  settings: '/api/fishball-taskboard/settings',
  /** The owner's only task writes (the user, 2026-11-30); everything else is Fishball's, through its tools. */
  drop: '/api/fishball-taskboard/drop',
  approve: '/api/fishball-taskboard/approve',
  sendBack: '/api/fishball-taskboard/send-back',
  reopen: '/api/fishball-taskboard/reopen',
  /** U13a: the owner's first formal message in a closed task session opens it through the formal reopen. */
  reopenMessage: '/api/fishball-taskboard/reopen-message',
  projectDelete: '/api/fishball-taskboard/project/delete',
  /** PS1 owner Project lifecycle routes (project-icon and project-session use the design's names). */
  projectIcon: '/api/fishball-taskboard/project-icon',
  projectRename: '/api/fishball-taskboard/project/rename',
  projectArchive: '/api/fishball-taskboard/project/archive',
  projectUnarchive: '/api/fishball-taskboard/project/unarchive',
  projectStart: '/api/fishball-taskboard/project/start',
  projectSession: '/api/fishball-taskboard/project-session',
  procedure: '/api/fishball-taskboard/procedure',
  models: '/api/fishball-taskboard/models',
  /** The owner page's report navigation lookup (split task U13): one card's current task-session binding. */
  taskSession: '/api/fishball-taskboard/task-session',
  /** An emptied board's or Project's next steps, for main's or that Project's own page only (its session id and the language it shows). */
  suggestions: '/api/fishball-taskboard/suggestions',
  /** One question between two Projects with its answer, for its row in both conversations. */
  projectExchange: '/api/fishball-taskboard/project-exchange',
  exchangeIdParam: 'id',
  sessionIdParam: 'sessionId',
  languageParam: 'lang',
  taskIdParam: 'taskId',
  projectIdParam: 'projectId',
  zoneParam: 'tz',
  get: 'GET',
  post: 'POST',
  requestBody: 'buffered',
  status: Object.freeze({ ok: 200, badRequest: 400, notFound: 404, conflict: 409, unavailable: 503 }),
  json: Object.freeze({ 'content-type': 'application/json', 'cache-control': 'no-store' }),
  eventStream: Object.freeze({ 'content-type': 'text/event-stream; charset=utf-8', 'cache-control': 'no-store', connection: 'keep-alive' }),
  frame: (json) => `data: ${json}\n\n`,
  abort: 'abort',
  /** The settings route's body keys (exactly one per POST). */
  settingKeys: Object.freeze({ updaterModel: 'updaterModel', resume: 'resume' }),
})

/** DSH's and fishball-core's names this row reads. */
export const HOST = Object.freeze({
  /**
   * Fishball core: looked up, never injected (R-FB-06). Its service name, api version, service event
   * and app-ready name come from fishball-shared's one copy, so this row follows core's version bump
   * instead of silently never attaching; then core's page stream member and topic.
   */
  ...FISHBALL_HOST,
  pageMember: 'page', pageTopic: NAMESPACE,
  llm: 'llm', profileContext: 'profileContext',
  /** DSH's default model, which main opens on (fishball-core src/model/selection.js). */
  defaultModel: 'agentDefaultModel',
  /** DSH host services the scheduled Watch coordinator reads (looked up lazily, never injected). */
  schedule: 'schedule', agentPresets: 'agentPresets', workingDirectory: 'workingDirectory',
  /** Live MCP connection statuses and registered tool definitions the Watch source health reads at call time. */
  mcpManager: 'mcpManager', tools: 'tools',
  sessionEvent: 'session/event', agentStatus: 'agent/status',
  turnStart: 'turn/start', turnEnd: 'turn/end', userMessage: 'user/message', compactionEnd: 'compaction/end',
  /** DSH logs each model-requested call as `tool/call` {turn, callId} before running it. */
  toolCall: 'tool/call',
  settledAttempt: Object.freeze(['assistant/message', 'assistant/attempt']),
  assistantStream: 'agent/assistant-stream', streamStart: 'start',
  running: 'running', idle: 'idle',
  /** A turn the owner stopped: `turn/end` reason aborted with the Stop button's cause. */
  aborted: 'aborted', humanCancel: 'user',
  /** A turn the host itself cut: aborted by its disposal, or interrupted after a crash. */
  hostCancel: 'disposed', interrupted: 'interrupted',
  /** The owner's own words in the manager session (dsh-llm MessageSourceMap.user). */
  humanSource: 'user',
  /** The connector's turn-finished event and tools (fishball-core contracts MCP). */
  turnFinished: 'turn-finished', sessionsList: 'sessions_list', listLimit: 100, listLimitArgument: 'limit',
  sessionStop: 'session_stop', sessionRelease: 'session_release',
  /** fishball-core's own question card tool, named in a board wake's options. */
  askUser: 'ask_user',
  /** fishball-core's board-only card member (core src/asks/task-cards.js TASK_CARDS.member): a closing task's cards withdrawn (C07). */
  taskCards: 'taskCards',
  /** fishball-core's board-only task-session member (core src/manager/task-sessions-member.js TASK_SESSIONS.member): L00 input suspension. */
  taskSessions: 'taskSessions',
  /** PS1 core fishballInstance board-only Project-session capability and DSH agent/archive lookups. */
  projectSessions: 'projectSessions',
  workspaceRegistry: 'workspaceRegistry',
  /** DSH's archive events: after a session was archived, and before one leaves the archive. */
  sessionArchived: 'workspace/session-archived', sessionUnarchiving: 'workspace/session-unarchiving',
  /** DSH's live agent service: Project session running state is read from its live Agent. */
  agents: 'agents',
  outcomeCompleted: 'completed', targetConnected: 'connected',
  sessionIdPattern: /^[A-Za-z0-9_.:-]{1,256}$/,
  /** The page stream's query parameter for the reader's IANA zone (fishball-shared SEAM_PAGE_STREAM.zoneParameter). */
  zoneParam: 'tz', urlBase: 'http://localhost',
  /** How long the pinnable model list is reused (each entry is a prepared call). */
  modelsCacheMs: 60000,
  /**
   * DSH's settings service (looked up, never injected) and the event it emits when a namespace's form changes
   * (`settings/document-updated`, with the namespace). The owner's UI language is DSH's own Settings → Language
   * preference: the profile entry `locale` (dsh-client-locale's LOCALE_SETTINGS_NAMESPACE), field `preference`
   * (LOCALE_PREFERENCE_FIELD); `chinese` is DSH's Chinese locale id (LOCALE_IDS), matched as DSH matches ids, case-insensitively.
   */
  settings: 'settings', settingsUpdated: 'settings/document-updated',
  localeSetting: Object.freeze({ ns: 'locale', field: 'preference', chinese: 'zh' }),
  /**
   * fishball-core's role setups (contracts index.d.ts `SessionIdentity`): the role in the identity core hands each
   * setup callback, and the task role's own task id argument, which core's guarded registration requires on every
   * task call (contracts constants.js `TASK_TOOL.argument`).
   */
  role: Object.freeze({ main: 'main', project: 'project', task: 'task' }),
  taskIdArgument: 'taskId',
})
