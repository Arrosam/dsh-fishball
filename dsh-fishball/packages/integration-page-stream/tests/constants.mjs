/**
 * Values of the page-stream rows. Sources: DESIGN §34 (the user, 2026-11-21: one connection for every
 * Fishball page stream, a constant count), fishball-shared's published ui-seam SEAM_PAGE_STREAM (route,
 * apiVersion, fields, built-in topics), fishball-taskboard's README and docs/plugins/fishball-taskboard.md
 * (its topic while bound, its routes), fishball-core's published contracts (FISHBALL_MODEL), the old
 * fishball-ui.connections requirements R1–R8 (2026-11-22, the image-loop fix) and DSH's public markup.
 * Harness budgets are marked.
 */
import { keyFor } from 'fishball-test-helpers/browser'
import { FAKE, FAKE_MODELS } from 'fishball-test-helpers/fake-llm'
import { FISHBALL_MODEL } from 'fishball-core/contracts'
import { SEAM_PAGE_STREAM } from 'fishball-shared/ui-seam'
import { NAMES } from './support/names.mjs'

export const CARRIER = Object.freeze({
  path: SEAM_PAGE_STREAM.route,
  langParam: SEAM_PAGE_STREAM.langParameter,
  tzParam: SEAM_PAGE_STREAM.zoneParameter,
  /** R1: the per-view routes that still exist for other readers; the Fishball page never opens them. */
  retired: Object.freeze(['/api/fishball/strip', '/api/fishball/asks/events', '/api/fishball-taskboard/events']),
  fishballRoutes: /\/api\/fishball/,
})
/**
 * R2: on the Fishball page, one Fishball connection beside DSH's own live channel. DSH 0.3 retired its
 * /plugins/events EventSource; its channel is now the dsh-client-connection WebSocket, so the origin's
 * only EventSource is the carrier and DSH's channel is counted among the page's WebSockets.
 */
export const COUNT = Object.freeze({ fishball: SEAM_PAGE_STREAM.perPage, origin: 1, dshSocketsMin: 1, topics: Object.freeze([0, 1, 5]) })
export const TOPIC = Object.freeze({
  asks: SEAM_PAGE_STREAM.topic.asks,
  strip: SEAM_PAGE_STREAM.topic.strip,
  taskboard: NAMES.taskboardTopic,
  fake: (i) => 'fbtest-topic-' + i,
  wireKeys: Object.freeze([SEAM_PAGE_STREAM.field.frame, SEAM_PAGE_STREAM.field.topic].sort()),
  service: NAMES.instance,
  apiVersion: SEAM_PAGE_STREAM.apiVersion,
  /** R3's malformed arguments (EP). */
  badTopics: Object.freeze([['empty', ''], ['number', 7], ['null', null]]),
  badProviders: Object.freeze(['none', 'null', 'string', 'noFrame', 'noOnChange', 'frameNotFn']),
  /** Any provider name outside world-ext's malformed shapes is a well-formed provider. */
  validProvider: 'ok',
  typeError: 'TypeError',
})
/** The topic sets a carrier sends at open: core's built-ins, with the bound taskboard, with one fake amenity topic. */
const BASE_TOPICS = Object.freeze([TOPIC.asks, TOPIC.strip].sort())
const BUILT_IN_TOPICS = Object.freeze([...BASE_TOPICS, TOPIC.taskboard].sort())
export const TOPICS = Object.freeze({ base: BASE_TOPICS, builtIn: BUILT_IN_TOPICS, open: Object.freeze([...BUILT_IN_TOPICS, TOPIC.fake(0)].sort()) })
/** The carrier languages the rows open (the strip is drawn in each). */
export const LANG = Object.freeze({ en: 'en', zh: 'zh' })
export const TASKBOARD = Object.freeze({
  board: '/api/fishball-taskboard/board',
  /** The board route's query that stores the owner's zone (docs/plugins/fishball-taskboard.md §4). */
  zoneParam: 'tz',
  /**
   * The board is read-only to the owner since e3c8ceaa (no POST board): a task is added by Fishball's
   * own tool (docs/plugins/fishball-taskboard.md §3, taskboard_add {tasks:[{title, status, block?}]}).
   * Since Task Board v4 (9cd23c91) a new task needs a creation status, in_progress or blocked. The task
   * is blocked on a time hook far in the future: an in_progress task without a session wakes Fishball
   * after every turn, and each wake rewrites the board's activity, so the board would never settle on
   * one view for the frame-equals-GET check.
   */
  addTool: 'taskboard_add',
  addArgs: (title) => ({ tasks: [{ title, status: 'blocked', block: { reason: 'fbtest-ps waits', hook: { kind: 'time', at: '2099-01-01T00:00:00Z' } } }] }),
  title: 'fbtest-ps task',
  /** A board view field that is the host's clock at the read, so two reads never agree on it. */
  clock: 'now',
})
/** Fishball's model for the scenario: a routable selection the scripted model serves (core's published path). */
export const MODEL = Object.freeze({ namespace: NAMES.coreNamespace, path: FISHBALL_MODEL.path, routable: Object.freeze({ provider: FAKE.provider, model: FAKE_MODELS.b }) })
export const SESSION_ROUTE = '/api/fishball/session'
export const NO_WARNING = Object.freeze({ prefix: 'fishball-ui: more live streams open than its connection budget allows', word: /connection budget/i })

export const PAGE = Object.freeze({
  root: '/', viewport: Object.freeze({ width: 1280, height: 900 }), eventSource: 'EventSource',
  /** Enter with its character, so the composer's keydown submits as a typed Enter would. */
  enter: Object.freeze({ ...keyFor('Enter'), text: '\r' }),
})
export const UI = Object.freeze({
  editor: '[data-composer-card] [contenteditable=true]', sending: '[data-sending]', fileInput: 'input[type=file]', composerImage: '[data-composer-card] img',
  sendLabel: 'Send message', pageMark: 'data-fishball-page', collapseRight: 'Collapse right sidebar',
  openTaskBoard: 'Open task board', taskBoard: '[data-fishball-taskboard]',
  previewContinue: /^(Continue|继续)$/, dialog: '[role=dialog]', noticeTries: 3,
  text: 'fbtest-ps send', imageText: 'fbtest-ps send with an image',
  png: 'iVBORw0KGgoAAAANSUhEUgAAAAEAAAABCAYAAAAfFcSJAAAADUlEQVR42mP8z8BQDwAEhQGAhKmMIQAAAABJRU5ErkJggg==', pngName: 'fbtest-ps.png', tempPrefix: 'fbtest-ps-', tempLeft: 'fbtest: a temp image folder was not removed: ',
})
/** Harness waits; sendMs is R7's "within a few seconds". */
export const BUDGET = Object.freeze({ sendMs: 5000, pageMs: 90000, uiMs: 20000, noticeMs: 750, quietMs: 1000, pollMs: 100, caseMs: 900000 })
/** The scripted page of the CONN-TB rows: DSH's right-sidebar contracts and the hooks of the two clients. */
export const TB_PAGE = Object.freeze({
  clientExport: './client', lang: 'en', notFound: 404, mountKey: 'fbtest-ps-board-', idPrefix: 'fbtest-ps-',
  right: Object.freeze({ controller: 'sidebarRight', tabs: 'sidebarRightTabs' }),
  bodySlot: 'sidebar.right.pane.tab',
  pageMark: 'data-fishball-page',
  client: SEAM_PAGE_STREAM.client,
  /** The taskboard's own standalone stream (docs/plugins/fishball-taskboard.md §4). */
  events: '/api/fishball-taskboard/events',
  /** The Fishball manager's session the tab is mounted on (fixture value). */
  manager: 'session-fbtest-ps-manager',
  /**
   * A frame of the page-stream topic: `{managerSessionId, board}` (docs/plugins/fishball-taskboard.md
   * §4, since d9c11f4d), the board as GET /api/fishball-taskboard/board answers it (fixture values).
   * The tab draws the board only on the manager's conversation.
   */
  frameOf: (titles, revision = 1) => ({
    managerSessionId: TB_PAGE.manager,
    board: {
      revision, memos: [], defaultProjectId: TB_PAGE.project.id,
      // Task board v3 (docs/design/taskboard-v3/README.md): every task lives in a Project; this fixture's live in
      // the Default Project, whose list entry counts them.
      projects: [{
        id: TB_PAGE.project.id, name: TB_PAGE.project.name, parent_project_id: null, project_path: TB_PAGE.project.name,
        direct: TB_PAGE.counts(titles.length), subtree: TB_PAGE.counts(titles.length),
      }],
      // The Home scope's counts (every task on the board), as GET board answers them.
      home: TB_PAGE.counts(titles.length),
      tasks: titles.map((title, i) => ({ id: 't_00000000-0000-4000-8000-00000000000' + i, project_id: TB_PAGE.project.id, project_path: TB_PAGE.project.name, title, note: '', status: 'in_progress', version: 1, createdAt: 1, updatedAt: 1 })),
    },
  }),
  /**
   * Task board v3: the reserved Default Project, its folder-row hook, and a count of every status. Task Board
   * v4 (9cd23c91) has no todo: the fixture's tasks are in_progress, the status a new work task starts in.
   */
  project: Object.freeze({ id: 'p_default', name: 'Default Project', hook: 'data-fishball-project' }),
  counts: (inProgress) => ({ in_progress: inProgress, blocked: 0, awaiting_review: 0, watching: 0, done: 0, dropped: 0 }),
  titles: Object.freeze({ first: 'fbtest-conn task first', second: 'fbtest-conn task second', hidden: 'fbtest-conn task while hidden' }),
  invalid: Object.freeze([['null', null], ['a string', 'fbtest-not-a-board']]),
})
export const HOME = Object.freeze({ stream: 'fbps' })
export const fakeFrame = (i, n = 0) => ({ fbtest: i, n })