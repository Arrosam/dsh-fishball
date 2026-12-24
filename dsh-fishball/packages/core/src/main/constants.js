/**
 * Values of core's main row (task F-WIRE; design §5a.1, §6.3, §6.4; R-FB-02…14). Every value of the
 * modules it composes is that module's own; these are the row's: its id, its inject list, the DSH
 * names it reads, and its log lines.
 */
import { SEAM_BRAND, UI_INSTANCE } from 'fishball-shared/ui-seam'
import { WAKE_QUEUE } from '../../contracts/constants.js'
import { APPEARANCE, QUICK_ACCESS_FIELD, SETTINGS, TASK_MODEL_SETTING } from '../settings/constants.js'
import { CHECK_SESSION } from '../manager/check-constants.js'
import { PENDING_REQUESTS } from '../manager/pending-requests.js'
import { HIGH_RISK } from '../asks/high-risk.js'
import { TOOL_TEXT } from '../bridge/constants.js'
import { NOTICE_JOURNAL } from '../manager/journal-limits.js'

/** A group's dotted setting names (e.g. `TOOL_TEXT.setting`) as the nested key paths `valueAt` reads. */
const pathsOf = (setting) => Object.freeze(Object.fromEntries(Object.entries(setting).map(([key, dotted]) => [key, Object.freeze(dotted.split('.'))])))

export const MAIN = Object.freeze({
  /** The row id and Cordis plugin name: also its settings namespace (SETTINGS.namespace). */
  name: SETTINGS.namespace,
  /**
   * The DSH services the row cannot start without (both SDKs): `storageDomain` (dsh-storage-domain's
   * facility, `ctx.storage.domain`) for its tables, `credentials` and `authorization` the link's
   * (F-LINK-SAVE), `connection` the owner-only routes', `settings` the instance's target read,
   * `agents` / `tools` the manager's. Injecting them makes Cordis start the row only once they exist.
   * Read on use instead, because Fishball runs without them: `webServer` (only for the web callback;
   * a DSH without dsh-web-app's listener has no browser on another machine to serve), `llm`,
   * `agentDefaultModel` and `workspaceRegistry` (the manager session reads them as optional).
   */
  inject: Object.freeze(['agents', 'tools', 'credentials', 'authorization', 'storage', 'storageDomain', 'connection', 'settings']),
  /** DSH's web listener, read on use (above). */
  webServer: 'webServer',
  /** DSH's attachment store (dsh-attachment), read on use: the façade saves an image the model reads into it. */
  attachments: 'attachments',
  /** DSH's model service, read on use like `attachments` (see `inject`): whether the manager's model reads images. */
  llm: 'llm',
  /** DSH's upload service (dsh-client-file-upload), read on use: an answer's staged files resolve through it. */
  fileUploads: 'fileUploads',
  /**
   * DSH's workspace registry (dsh-workspace), read on use like `llm`, and its list of archived Session ids: a task
   * Session listed there takes no wake (Q04, wake-queue/recipients.js `archived`).
   */
  workspaceRegistry: 'workspaceRegistry',
  archivedSessions: 'archivedSessionIds',
  /**
   * `fishballInstance` (K3 `index.d.ts`, its name fishball-shared's `UI_INSTANCE.service`) and its
   * version: MULTI-0's 2 (`index.d.ts` `FishballInstance.apiVersion`: `ui`, `bridge` and `attention`
   * changed shape). Not `UI_INSTANCE.apiVersion`, which still reads 1 since R-FIX-FUI and which no
   * reader uses any more (MULTI-3 retired the pairing route); reported to MULTI-0.
   */
  service: UI_INSTANCE.service,
  apiVersion: 2,
  /** The setting paths the row follows, as nested key paths in its own config. */
  setting: Object.freeze({
    metadataUrl: Object.freeze(['connect', 'clientMetadataUrl']),
    id: Object.freeze(['identity', 'id']),
    name: Object.freeze(['identity', 'name']),
    quickAccessUrl: Object.freeze([QUICK_ACCESS_FIELD]),
    /** LOGO-BUTTON: the sidebar logo's theme (`SEAM_BRAND.setting`, a top-level scalar field). */
    brandStyle: Object.freeze([SEAM_BRAND.setting]),
    /** The main session's chosen icon and theme colour, one live object (config.js MAIN APPEARANCE). */
    appearance: Object.freeze([APPEARANCE.setting]),
    /** The task Sessions' own model, one nested path per field; absent follows main's model. */
    taskModel: Object.freeze(Object.fromEntries(TASK_MODEL_SETTING.fields.map((field) => [field, Object.freeze([TASK_MODEL_SETTING.name, field])]))),
    /** The high-risk approval gate (asks/high-risk.js); absent reads its default (on). */
    highRiskNeedsUser: HIGH_RISK.setting,
    /** The queue's single delay setting, read live for each ordinary wake. */
    wake: pathsOf({ quietWindowSeconds: WAKE_QUEUE.delay.setting }),
    /** The operator's grants for plugins that wake a task (config.js PLUGIN-WAKES). */
    pluginWakes: Object.freeze(['pluginWakes']),
    /** The owner's connected tools for watch checks (config.js CHECK-TOOLS). */
    checkTools: Object.freeze([CHECK_SESSION.setting]),
    /** SEC-M1: the bounds on a target's own tool text (`TOOL_TEXT.setting`'s dotted names). */
    toolText: pathsOf(TOOL_TEXT.setting),
    /** NOTICE-JOURNAL: the notify journal's limits, one nested path per field (manager/journal-limits.js). */
    noticeJournal: Object.freeze(Object.fromEntries(Object.keys(NOTICE_JOURNAL.defaults).map((key) => [key, Object.freeze([NOTICE_JOURNAL.setting, key])]))),
  }),
  /** DSH settings' path op that writes the generated id into `identity.id` (identity.js saveGeneratedId). */
  settingsOp: 'set',
  /** dsh-hmr's service and its private transaction store (identity.js outsideHmr). */
  hmr: Object.freeze({ service: 'hmr', transactionField: 'executing' }),
  /** DSH events: a volatile config change of a row (cordis-plugin-loader) and a settings document change (dsh-settings). */
  event: Object.freeze({ volatileUpdate: 'loader/volatile-update', settingsUpdated: 'settings/document-updated' }),
  /** The plugin id core's own manager-scope contributions register under (X2). */
  setupId: Object.freeze({
    bridge: 'fishball-core-bridge', questions: 'fishball-core-questions',
    message: 'fishball-core-message-user', pendingRequests: PENDING_REQUESTS.pluginId,
    /** Main's setup that hands main's next natural step the task answers copied into its log (C05). */
    answerCopies: 'fishball-core-answer-copies',
    /** The task-role setup (`registerTaskSetup`) that mounts a task Session's work-session tools. */
    work: 'fishball-core-work-sessions',
    /** The task-role setup that publishes the task Session's own turn ends to the board (B05, `boardQueue.onTaskTurnEnd`). */
    taskTurns: 'fishball-core-task-turns',
    /** The task-role setup that composes the task persona into each task Session (P01). */
    taskPersona: 'fishball-core-task-persona',
    /** The Project-role setup that composes the fixed Project persona into each Project Session (PS1). */
    projectPersona: 'fishball-core-project-persona',
    /** The Project-role setup that installs direct replies (message_user bubbles and the final-reply fallback). */
    projectReplies: 'fishball-core-project-direct-replies',
    /** The Project-role setup that mounts each Project Session's work-session tools for its own direct tasks. */
    projectWork: 'fishball-core-project-work-sessions',
    /** The Project-role setup that mounts message_user in each Project Session. */
    projectMessage: 'fishball-core-project-message-user',
    /** The Project-role setup that mounts the Project session's own Fishball card tools. */
    projectQuestions: 'fishball-core-project-questions',
    /** The Project-role setup that hands the Project's next natural step its silent task-answer copies (C05/PS1). */
    projectAnswerCopies: 'fishball-core-project-answer-copies',
    /** The Project-role setup that publishes each Project Session's own turn ends (PS1, `boardQueue.onProjectTurnEnd`). */
    projectTurns: 'fishball-core-project-turns',
  }),
  /**
   * Internal `fishballInstance` member the session route reads for a named conversation's direct-reply
   * boundary: main's attached manager or a live Project session composed by this row. Not a plugin seam.
   */
  sessionDirectReply: 'sessionDirectReply',
  /** The image input modality of a model (dsh-llm `inputModalities`, 0.2.2; absent = unknown, allowed, as the V2 image gate judged it). */
  imageModality: 'image',
  logger: 'fishball-core',
  text: Object.freeze({
    failed: '%s failed (%s)',
    recover: 'recovering the acceptance ledger',
    resume: 'resuming pending notices',
    taskTurnEnd: 'publishing a task turn end',
    taskResume: 'resuming a task session',
    startStore: 'recording a work-session start',
    startRecord: 'reading a stored work-session start (skipped)',
    projectTurnEnd: 'publishing a project turn end',
    projectResume: 'resuming a project session for an answer',
    /** PS1 diagnostics of a Project Session's composition (main/index.js ensureProjectComposed). */
    projectReplyFallback: 'installing a project session\'s reply fallback',
    projectCreated: 'agent/created for project session %s (source %s): project %s, board port %s',
    projectUnbound: 'project session %s is not composed: no board Project binding (board port %s); only its reply fallback runs',
    projectComposeFailed: 'composing project session %s failed (%s)',
    unresolved: 'unresolved',
    port: Object.freeze({ held: 'held', missing: 'missing' }),
    taskWakeRetire: 'retiring a closing task session\'s wakes',
    questionRecovery: 'recovering pending question replies',
    model: 'applying Fishball\'s model',
    id: 'applying Fishball\'s id setting',
    saveId: 'saving Fishball\'s generated id to its settings',
    /** The TypeError of a second `fishballInstance.taskPort.register` while a port is held. */
    taskPortHeld: 'fishball-core: a task port is already registered; withdraw it before registering another',
    /** The TypeError of `fishballInstance.taskTools.mountWork` without a DSH `tools` service (W01). */
    workToolsService: 'fishball-core: taskTools.mountWork needs a tools service with register(definition)',
  }),
})

/** The generated `identity.id`'s own storage domain (identity.js): one table, one record. */
export const IDENTITY_STORE = Object.freeze({
  domain: 'fishball_core_main',
  table: 'identity',
  version: 1,
  key: 'generated-id',
  /**
   * The per-install key of the façades' tool block markers (bridge/constants.js `MARKER`): generated at the first
   * start, kept here, never sent anywhere. Removing the record rotates every marker at the next start.
   */
  markerKey: 'tool-marker-key',
  markerKeyBytes: 32,
  markerKeyEncoding: 'base64url',
  malformed: 'fishball-core: malformed generated id record',
})
