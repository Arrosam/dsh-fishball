/** DSH's, fishball-core's and the connector's names this row reads; its routes, tools and prompt section. */
export const NAMESPACE = 'fishball-taskboard'

export const TOOL = Object.freeze({
  read: 'taskboard_read',
  add: 'taskboard_add',
  update: 'taskboard_update',
  writeWatchHook: 'taskboard_write_watch_hook',
  memo: 'taskboard_memo',
  project: 'taskboard_project',
  attach: 'taskboard_attach',
  detach: 'taskboard_detach',
  procedure: 'taskboard_procedure',
  step: 'taskboard_step',
})

/** The guide's prompt section, right after the persona prefix (past core's private-skills section). */
export const GUIDE = Object.freeze({ sectionName: NAMESPACE, anchor: 'DEPLOYMENT_PERSONA_PREFIX', offset: 2 })

/** The UI's routes; the browser half restates them (a chunk imports no module). */
export const ROUTE = Object.freeze({
  board: '/api/fishball-taskboard/board',
  events: '/api/fishball-taskboard/events',
  settings: '/api/fishball-taskboard/settings',
  /**
   * The owner's only task writes (the user, 2026-11-30): Drop an open task, Approve one awaiting
   * review (docs/proposals/taskboard-approve/), Reopen a closed one. Everything else (tasks, notes,
   * statuses) is Fishball's, through its tools.
   */
  drop: '/api/fishball-taskboard/drop',
  approve: '/api/fishball-taskboard/approve',
  sendBack: '/api/fishball-taskboard/send-back',
  reopen: '/api/fishball-taskboard/reopen',
  /** The owner's Project deletion: `{id}` previews, `{id, confirm_token}` commits (the manager tool's same service). */
  projectDelete: '/api/fishball-taskboard/project/delete',
  /** The owner's procedure library: `{action: 'create' | 'update' | 'delete', ...}` (the manager tool's same service). */
  procedure: '/api/fishball-taskboard/procedure',
  models: '/api/fishball-taskboard/models',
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
  /** Fishball core: looked up, never injected (R-FB-06); its page stream member and topic. */
  service: 'fishballInstance', apiVersion: 2, serviceEvent: 'internal/service', appReady: 'appReady',
  pageMember: 'page', pageTopic: NAMESPACE,
  llm: 'llm', profileContext: 'profileContext',
  sessionEvent: 'session/event', agentStatus: 'agent/status',
  turnStart: 'turn/start', turnEnd: 'turn/end', userMessage: 'user/message', compactionEnd: 'compaction/end',
  settledAttempt: Object.freeze(['assistant/message', 'assistant/attempt']),
  assistantStream: 'agent/assistant-stream', streamStart: 'start',
  running: 'running', idle: 'idle',
  /** A turn the owner stopped: `turn/end` reason aborted with the Stop button's cause. */
  aborted: 'aborted', humanCancel: 'user',
  /** A turn the host itself cut: aborted by its disposal (a stop or restart), or closed as interrupted after a crash. */
  hostCancel: 'disposed', interrupted: 'interrupted',
  /** The owner's own words in the manager session (dsh-llm MessageSourceMap.user). */
  humanSource: 'user',
  /** The connector's turn-finished event, its tools, and its work-turn provenance (fishball-core contracts MCP). */
  turnFinished: 'turn-finished', sessionsList: 'sessions_list', listLimit: 100, listLimitArgument: 'limit',
  /** The connector's tree stop and release (fishball-core contracts MCP.tools), which the owner's Drop calls through core's bridge. */
  sessionStop: 'session_stop', sessionRelease: 'session_release',
  outcomeCompleted: 'completed', targetConnected: 'connected',
  sessionIdPattern: /^[A-Za-z0-9_.:-]{1,256}$/,
  /** The page stream's query parameter for the reader's IANA zone (fishball-shared SEAM_PAGE_STREAM.zoneParameter). */
  zoneParam: 'tz', urlBase: 'http://localhost',
  /** How long the pinnable model list is reused (each entry is a prepared call). */
  modelsCacheMs: 60000,
})
