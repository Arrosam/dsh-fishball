// Oracle values and harness names of the view rows (test data and harness values marked; no implementation was read).
import { SEAM_PAGE_STREAM } from 'fishball-shared/ui-seam'

export const TASKBOARD = Object.freeze({
  package: 'fishball-taskboard', clientExport: './client', moduleId: 'fishball-taskboard', bodySlot: 'sidebar.right.pane.tab',
  topic: 'fishball-taskboard', models: '/api/fishball-taskboard/models',
})
export const PAGE_STREAM = Object.freeze({ client: SEAM_PAGE_STREAM.client })
export const RIGHT_SIDEBAR = Object.freeze({ controller: 'sidebarRight', tabs: 'sidebarRightTabs' })
export const HOOK = Object.freeze({
  root: 'data-fishball-taskboard', action: 'data-fishball-action', settingsAction: 'settings', backAction: 'back',
  settingsScreen: 'data-fishball-settings', summary: 'data-fishball-taskboard-summary', updaterModel: 'data-fishball-updater-model',
  review: 'data-fishball-review', ariaLabel: 'aria-label', tooltipRole: 'tooltip', svg: 'svg', button: 'button', heading: 'h2',
})
export const COPY = Object.freeze({
  settings: 'Task board settings', back: 'Back', judge: 'Turn-end judge', resume: 'Resume', imported: 'Enable imported tasks',
  forbiddenButtons: Object.freeze(['Settings', 'Turn-end judge']),
  backWord: /\bback\b/i,
})
// Test readings: U3's "a few px" = 4 CSS px; colours are equal within half an 8-bit step. Widths: a usual tab and a narrow one.
export const BOUND = Object.freeze({ samePx: 1, cornerPx: 4, tabPx: 360, widths: Object.freeze([360, 320]), channel: 0.5 / 255 })
export const THEME = Object.freeze({ light: Object.freeze({ id: 'light', dark: false }), dark: Object.freeze({ id: 'dark', dark: true }) })
export const PSEUDO = Object.freeze(['hover', 'focus-visible'])
export const FIXTURE = Object.freeze({
  id: (n) => 't_00000000-0000-4000-8000-' + String(n).padStart(12, '0'),
  title: (n) => 'fbtest-corner task ' + n,
  manager: 'session-fbtest-corner-manager', otherSession: 'session-fbtest-not-the-manager',
  mountKey: 'fbtest-corner-board', tabId: 'fbtest-corner-tab', tabAttr: 'data-fbtest-tab', timeZone: 'Pacific/Auckland',
  models: Object.freeze([Object.freeze({ provider: 'fbtest-provider', model: 'fbtest-model', providerName: 'Fbtest Provider', name: 'Fbtest Model' })]),
  wakeDue: 'due', notActionable: 'not-actionable', today: '2026-11-30', targetId: 't-fbtestviewaaaaaaaa', epoch: 'e-fbtestviewaaaaaaaa',
  sessionTitle: (sessionId) => 'fbtest worker ' + sessionId,
  sessionId: (n) => 'sess' + n + 'abcdef-fbtest-view-' + n,
  hostileTitle: 'fbtest "quoted" \\ back <b>bold</b>\nnext line',
})
export const HARNESS = Object.freeze({
  viewportHeight: 900, frameMs: 16, contentScreens: 10, notFound: 404, ok: 200, png: 'png',
  evidenceEnv: 'FBTEST_EVIDENCE_DIR',
  evidence: Object.freeze({ board: 'taskboard-board-light-360.png', settings: 'taskboard-settings-light-360.png', approve: 'approve-before.png' }),
})
export const Q = Object.freeze({
  open: Object.freeze(['in_progress', 'blocked', 'awaiting_review', 'todo']),
  closed: Object.freeze(['done', 'dropped']),
  label: Object.freeze({ in_progress: 'In progress', blocked: 'Blocked', awaiting_review: 'Awaiting review', todo: 'To do' }),
  hook: Object.freeze({
    statusBar: 'data-fishball-status-bar', segment: 'data-fishball-segment', legend: 'data-fishball-count', average: 'data-fishball-average',
    clean: 'data-fishball-board-clean', fish: 'data-fishball-fish', task: 'data-fishball-task', status: 'data-status',
    quote: 'data-fishball-quote', limit: 'data-fishball-limit', running: 'data-fishball-running', sessionRow: 'data-fishball-session-row',
    sessionState: 'data-fishball-session-state', wake: 'data-fishball-wake', confirm: 'data-fishball-confirm',
    reopenInput: 'data-fishball-reopen-input', placeholder: 'placeholder',
  }),
  action: Object.freeze({ drop: 'drop', confirmDrop: 'confirm-drop', cancel: 'cancel', reopen: 'reopen', confirmReopen: 'confirm-reopen' }),
  role: Object.freeze({ status: 'status', alert: 'alert' }),
  copy: Object.freeze({
    clean: 'Well done, board clean',
    quoted: (title) => 'Quoted task: ' + title,
    quoteRefused: "Can't add a quote to this composer right now.",
    taskLabel: Object.freeze({ en: 'Task', zh: '任务' }),
    dropLabel: 'Drop task', reopenLabel: 'Reopen task', dropped: 'Task dropped', reopened: 'Task reopened',
    reopenPlaceholder: 'Why reopen / how to continue (required)',
    blank: Object.freeze(['', '   ']),
    instruction: 'fbtest keep going',
    running: (n) => (n === 1 ? '1 session running' : n + ' sessions running'),
    wake: Object.freeze({ due: 'Wakes Fishball', waiting: 'Next wake', unknown: 'State unknown' }),
    waitingForOwner: Object.freeze({ state: 'waiting-for-owner', session: 'waiting', text: 'Waiting for you' }),
    gone: Object.freeze(['No limit', 'Waiting: session running']),
    sessionState: Object.freeze({ running: 'running', idle: 'idle', unknown: 'unknown' }),
    shortId: (sessionId) => 'S-' + sessionId.replace(/^[a-z]+-/, '').slice(0, 6),
    stale: 'Not done: this task changed meanwhile. Check it and try again.',
  }),
  removedActions: Object.freeze(['edit', 'add', 'delete', 'save', 'remove-routine', 'renew-routine', 'save-routine']),
  route: Object.freeze({ drop: '/api/fishball-taskboard/drop', reopen: '/api/fishball-taskboard/reopen', board: '/api/fishball-taskboard/board', post: 'POST' }),
  key: Object.freeze({ enter: 'Enter', escape: 'Escape' }),
})
export const GLYPH = Object.freeze({
  prefix: 'Icon', reopen: 'IconRefreshOutlineRegular', retired: 'IconUnarchiveOutlineRegular', drop: 'IconArchiveOutlineRegular',
  cancel: 'IconCloseOutlineRegular', px: 16,
})
export const AP = Object.freeze({
  action: 'approve', owners: 'fb-tb-owners', notice: 'fb-tb-notice', variant: 'outline', route: '/api/fishball-taskboard/approve',
  label: Object.freeze({ en: 'Approve', zh: '批准' }),
  aria: (title) => 'Approve ' + title,
  approved: Object.freeze({ en: (title) => 'Approved: ' + title + '.', zh: (title) => '已批准：' + title + '。' }),
  approvedUnstopped: Object.freeze({
    en: (title, ids) => 'Approved: ' + title + '. These sessions could not be stopped and were only detached: ' + ids.join(', ') + '. Fishball has been told.',
    zh: (title, ids) => '已批准：' + title + '。以下会话无法停止，仅已解除关联：' + ids.join(', ') + '。已告知 Fishball。',
  }),
  outcome: Object.freeze({ released: 'released', stopped: 'stopped', detached: 'detached', failed: 'failed' }),
  refused: (code, hint) => 'Refused (' + code + '). ' + hint,
  network: 'Not done: the board could not be written. Try again.',
  forbidden: /approve all|undo/i,
})
export const REVIEW_COPY = Object.freeze({
  statusChanged: (label) => 'Not done: the task is now ' + label + '.',
  replaced: 'Not done: a newer review was filed.',
  running: (id) => 'Not done: session ' + id + ' is running.',
  waiting: (id) => 'Not done: session ' + id + ' is waiting for you.',
  unavailable: (id) => 'Not done: session ' + id + ' could not be reached. Try again once it is available.',
})
export const V3 = Object.freeze({
  defaultId: 'p_default', defaultName: 'Default Project', separator: '/', home: 'home',
  hook: Object.freeze({
    project: 'data-fishball-project', crumb: 'data-fishball-crumb', breadcrumb: 'data-fishball-breadcrumb', deleteDialog: 'data-fishball-delete-dialog',
    section: 'data-fishball-status-section', sectionToggle: 'data-fishball-section-toggle', current: 'aria-current', pressed: 'aria-pressed', expanded: 'aria-expanded',
  }),
  action: Object.freeze({ toggleCompleted: 'toggle-completed', ancestors: 'ancestors', deleteProject: 'delete-project', confirmDelete: 'confirm-delete-project', cancel: 'cancel' }),
  copy: Object.freeze({
    scope: 'Project + subprojects',
    tally: (n, m) => n + ' task' + (n === 1 ? '' : 's') + ' · ' + m + ' unfinished',
    toggle: (shown, n) => (shown ? 'Hide' : 'Show') + ' completed (' + n + ')',
    deleteTitle: 'Delete ',
    deleted: (name) => 'Project deleted: ' + name + '.',
    deletedUnstopped: (name, ids) => 'Project deleted: ' + name + '. These sessions could not be stopped or released and were only detached: ' + ids.join(', ') + '. Fishball has been told.',
    unstopped: Object.freeze(['failed', 'unknown']),
    rows: Object.freeze({ projects: 'Projects to delete', tasks: 'Tasks to drop', sessions: 'Sessions to stop and release', destination: 'Task destination' }),
    gone: /average|\d\s*%/i,
    goneRoles: Object.freeze(['meter', 'progressbar']),
  }),
  order: Object.freeze(['in_progress', 'blocked', 'awaiting_review', 'watching', 'todo', 'done', 'dropped']),
  closed: Object.freeze(['done', 'dropped']),
  route: '/api/fishball-taskboard/project/delete',
})
export const HOME = Object.freeze({
  hook: Object.freeze({
    sticky: 'data-fishball-sticky', pulse: 'data-fishball-pulse', zone: 'data-fishball-zone', row: 'data-fishball-home-row',
    completed: 'data-fishball-completed', needs: 'data-fishball-needs', memo: 'data-fishball-memo', unassigned: 'data-fishball-unassigned',
    count: 'data-fishball-count', pressed: 'aria-pressed', disabled: 'aria-disabled', strong: 'strong',
  }),
  zone: Object.freeze({ needs: 'needs', running: 'running', blocked: 'blocked', projects: 'projects', memos: 'memos', filter: 'filter' }),
  zoneOrder: Object.freeze(['needs', 'running', 'blocked', 'projects', 'memos']),
  action: Object.freeze({ clearFilter: 'clear-filter', approveStep: 'approve-step', proceduresTile: 'procedures-tile' }),
  pulse: Object.freeze(['in_progress', 'blocked', 'awaiting_review', 'watching', 'todo']),
})
export const DIR = Object.freeze({
  procedure: 'data-fishball-procedure',
  crumb: Object.freeze({ home: 'home', procedures: 'procedures' }),
  action: Object.freeze({ back: 'back', ancestors: 'ancestors', procedures: 'procedures', proceduresTile: 'procedures-tile', deleteProject: 'delete-project', settings: 'settings', taskProcedure: 'task-procedure' }),
  copy: Object.freeze({ title: 'Task board', back: 'Back', home: 'Home' }),
  page: 'page',
  key: Object.freeze({ escape: 'Escape' }),
  outsidePress: Object.freeze(['pointerdown', 'mousedown']),
})
// Test reading of "just above": the tip's bottom within abovePx px above the point (rendered), slackPx tolerance.
export const TIP = Object.freeze({
  hook: 'data-fishball-quote-tip', role: 'status', text: Object.freeze({ en: 'Quoted', zh: '已引用' }), presentMs: 1400, goneMs: 1600,
  abovePx: 48, slackPx: 2,
})
export const R3 = Object.freeze({
  nextManager: 'session-fbtest-r3-next-manager',
  unavailable: Object.freeze({ status: 503, json: Object.freeze({ ok: false, code: 'board-unavailable' }) }),
  instructionMax: 500, astral: '🐟', lineBreaks: /[\r\n]/g, textInput: 'text',
  stepDisclosure: Object.freeze({ en: 'and the procedure step (id and name) each task is bound to', zh: '以及每个任务绑定的流程步骤（编号和名称）' }),
})
