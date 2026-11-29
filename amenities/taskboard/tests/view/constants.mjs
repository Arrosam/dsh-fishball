/**
 * Oracle values of the fishball-taskboard view rows (USE-CASES.md beside this file). The only source
 * is the view requirements relayed by the lead (2026-11-22, .runtime/repro/VIEW-SPEC.md: B1, V1–V12,
 * E1–E2) and the lead's refinement of V6 (a condensed row is a toggle only when it has details), plus
 * the package's own routes and tab (docs/plugins/fishball-taskboard.md §2, §4). No implementation file
 * was read; every value is the requirement's own word or test data.
 */
import path from 'node:path'

/** fishball-taskboard's browser half, its tab and its routes (docs/plugins/fishball-taskboard.md §2, §4). */
export const TASKBOARD = Object.freeze({
  client: path.join(import.meta.dirname, '..', '..', 'client.js'),
  moduleId: 'fishball-taskboard',
  bodySlot: 'sidebar.right.pane.tab',
  board: '/api/fishball-taskboard/board',
  events: '/api/fishball-taskboard/events',
  /** SPEC 4: the per-session routes of the judge panel and the reviews; every request carries ?session=. */
  judge: '/api/fishball-taskboard/judge',
  settings: '/api/fishball-taskboard/judge/settings',
  resume: '/api/fishball-taskboard/judge/resume',
  review: '/api/fishball-taskboard/review',
  sessionParam: 'session',
  judgeEvent: 'judge',
})

/** DSH's right sidebar services the browser half injects (dsh-client-ui-sidebar-right): the controller and the tab-type registry. */
export const RIGHT_SIDEBAR = Object.freeze({ controller: 'sidebarRight', tabs: 'sidebarRightTabs' })

/** The two themes: light is `body`, dark `body[data-ds-dark-theme]` (fishball-test-helpers/browser documentOf `dark`). */
export const THEME = Object.freeze({
  light: Object.freeze({ id: 'light', dark: false }),
  dark: Object.freeze({ id: 'dark', dark: true }),
  all: () => [THEME.light, THEME.dark],
})

/**
 * Statuses, their English labels, and which are open (spec header), with AR 1 / AR 10 (the
 * awaiting-review change, the lead 2026-11-29): awaiting_review ("Awaiting review", zh "待复核") is
 * unfinished, drawn as a full row, and its chip replaces In progress while the review is pending.
 */
export const STATUS = Object.freeze({
  todo: 'todo', inProgress: 'in_progress', blocked: 'blocked', awaitingReview: 'awaiting_review', done: 'done', dropped: 'dropped',
  /** V1 / AR 1: the chip order (the status set's order). */
  order: Object.freeze(['todo', 'in_progress', 'blocked', 'awaiting_review', 'done', 'dropped']),
  /** Unfinished (AR 7): counted in the heading, drawn as full rows. */
  open: Object.freeze(['todo', 'in_progress', 'blocked', 'awaiting_review']),
  /** The open statuses whose row draws a progress bar (V2). */
  barred: Object.freeze(['todo', 'in_progress', 'blocked']),
  closed: Object.freeze(['done', 'dropped']),
  label: Object.freeze({ todo: 'To do', in_progress: 'In progress', blocked: 'Blocked', awaiting_review: 'Awaiting review', done: 'Done', dropped: 'Dropped' }),
  /** AR 1: the zh label of awaiting_review. */
  zhAwaiting: '待复核',
  zh: 'zh',
})

/** The public markup (spec "Public markup"): attribute names and selectors-as-props. */
export const HOOK = Object.freeze({
  root: 'data-fishball-taskboard',
  mode: Object.freeze({ view: 'view', edit: 'edit' }),
  task: 'data-fishball-task',
  status: 'data-status',
  condensed: 'data-condensed',
  chip: 'data-fishball-status',
  /** The lead's addition (2026-11-22): a task row's title element. */
  title: 'data-fishball-title',
  summary: 'data-fishball-taskboard-summary',
  count: 'data-fishball-count',
  overall: 'data-fishball-overall',
  completed: 'data-fishball-completed',
  note: 'data-fishball-note',
  details: 'data-fishball-task-details',
  memo: 'data-fishball-memo',
  empty: 'data-fishball-empty',
  progressbar: 'progressbar',
  /** SPEC 17: the judge panel, the review list's items and decision buttons, and a task's review tag. */
  judgePanel: 'data-fishball-judge-panel',
  reviewItem: 'data-fishball-review-item',
  reviewDecision: 'data-fishball-review-decision',
  /** AR 10: the old separate review tag; it no longer exists on task rows. */
  reviewTag: 'data-fishball-review',
  /** V2: the page brand attribute on <html>. */
  brandAttr: 'data-fishball-page-brand',
  brandDeepseek: 'deepseek',
})

/** English copy the requirements name. */
export const COPY = Object.freeze({
  heading: (n) => 'Tasks · ' + n + ' unfinished',
  percent: (p) => p + '%',
  overall: (d, e) => d + ' of ' + e + ' done',
  completed: (n) => 'Completed (' + n + ')',
  collapse: 'Collapse subtasks',
  expand: 'Expand subtasks',
  more: 'Show more',
  less: 'Show less',
  empty: 'Nothing yet.',
  edit: 'Edit',
  save: 'Save',
  cancel: 'Cancel',
  addTask: 'Add task',
  addMemo: 'Add memo',
  addSubtask: 'Add subtask',
  deleteTask: 'Delete task and its subtasks',
  deleteMemo: 'Delete memo',
  fields: Object.freeze(['Title', 'Status', 'Progress (%)', 'Note']),
  saved: 'Saved; Fishball was told what changed.',
  /** DOC §5: a save of a session that is not the Fishball manager ("the tab says 'Saved.'"). */
  savedPlain: 'Saved.',
  unchanged: 'Nothing changed.',
  /** The lead's answer (2026-11-22): the stale save's exact text. */
  stale: 'Not saved: the board changed meanwhile. Your draft is kept; Reload to start again from the current board.',
  changedMeanwhile: 'changed while you were editing',
  reload: 'Reload',
  /** DOC §4 / SPEC 17: the judge screen's button and its parts. */
  judgeOpen: 'Turn-end judge',
  resume: 'Resume',
  confirm: 'Confirm',
  reject: 'Reject',
  /** DOC §8: the privacy note's verbatim opening and its cost sentence. */
  privacy: 'When on, at each eligible turn end this sends this turn\'s final reply and this session\'s complete task tree',
  privacyCost: 'Each judgment is a separate model call and costs usage even when it does not wake the session.',
})

/** SPEC 4: a GET judge body (test data in the requirement's shape). */
export const JUDGE_BODY = Object.freeze({
  models: Object.freeze([Object.freeze({ provider: 'fbtest-provider', model: 'fbtest-model-a', providerName: 'Fbtest Provider', name: 'Fbtest Model A' }), Object.freeze({ provider: 'fbtest-provider', model: 'fbtest-model-b', providerName: 'Fbtest Provider', name: 'Fbtest Model B' })]),
  missing: 'fbtest-gate-missing-item',
  pauseReason: 'stall',
  /** test data: a pause latched at this epoch time. */
  pausedAt: 1,
  stall: Object.freeze({ count: 2, limit: 3 }),
  view: (sessionId, extra = {}) => ({
    ok: true, sessionId, global: { enabled: true }, session: { enabled: true, route: 'follow' }, models: JUDGE_BODY.models, mode: 'automatic',
    gates: { goal: { ok: true, missing: [] }, humanFirst: { ok: true, missing: [] } }, pause: null, stall: { count: 0, limit: 3 }, intent: null, last: null, ...extra,
  }),
})

/** Colours the requirements name (V2, V4): the default Fishball accent and DSH tokens. */
export const COLOUR = Object.freeze({
  /** V2: Fishball's accent by default, magenta #EC0A6E, as Chromium computes it. */
  accent: Object.freeze({ r: 0xEC, g: 0x0A, b: 0x6E }),
  business: '--dsw-alias-state-business-primary',
  warn: '--dsw-alias-state-warn-primary',
  success: '--dsw-alias-state-success-primary',
  tertiary: '--dsw-alias-label-tertiary',
})

/** Numeric bounds of the requirements. */
export const BOUND = Object.freeze({
  /** B1: the progress values measured. */
  progress: Object.freeze([0, 1, 40, 99, 100]),
  /** B1: width tolerance (px) and height tolerance (px). */
  widthPx: 1,
  heightPx: 0.5,
  /** V9: a note longer than this many code points is clamped. */
  noteCodePoints: 120,
  /** V12: the narrow tab width (CSS px). */
  narrowPx: 280,
  /** The tab width of the other rendered rows (a usual right sidebar, test choice). */
  tabPx: 360,
  /** Channel comparison of two computed colours: within half an 8-bit step. */
  channel: 0.5 / 255,
})

/** Test data. */
export const FIXTURE = Object.freeze({
  /** A task id t_<uuid> for index n (test data). */
  id: (n) => 't_00000000-0000-4000-8000-' + String(n).padStart(12, '0'),
  memoId: (n) => 'm_00000000-0000-4000-8000-' + String(n).padStart(12, '0'),
  title: (n) => 'fbtest-view task ' + n,
  /** A long unbreakable word (V12). */
  longWord: (n) => 'fbtestlongword'.repeat(Math.ceil(n / 14)).slice(0, n),
  /** The wrapper the rendered rows lay the tab out in (test-owned). */
  tabAttr: 'data-fbtest-tab',
  mountKey: 'fbtest-board',
  /** The sessions the tab is mounted in (test data). */
  sessionId: 'session-fbtest-view-a',
  otherSessionId: 'session-fbtest-view-b',
  review: (n, taskN) => ({ reviewId: 'r_fbtest_' + n, reviewVersion: 1, taskId: FIXTURE.id(taskN), proposedBy: 'judge', suggestion: { status: 'done' }, createdAt: 1 }),
  /** The right sidebar tab's test-owned ids (useTabInfo). */
  tabId: (n) => 'fbtest-tab-' + n,
})

/** Harness only, never an oracle: the rendered page's height, the answer to a request no case scripted. */
export const HARNESS = Object.freeze({ viewportHeight: 900, notFound: 404 })