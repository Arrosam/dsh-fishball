// Oracle values and harness names of the view rows (test data and harness values marked; no implementation was read).
import { SEAM_PAGE_STREAM } from 'fishball-shared/ui-seam'

export const TASKBOARD = Object.freeze({
  package: 'fishball-taskboard', clientExport: './client', moduleId: 'fishball-taskboard', bodySlot: 'sidebar.right.pane.tab',
  topic: 'fishball-taskboard', models: '/api/fishball-taskboard/models', headerSlot: 'conversation.session.header.actions',
  /** What a session that is neither main nor a bound Project session shows instead of the board. */
  foreign: 'The task board belongs to Fishball.',
})
export const PAGE_STREAM = Object.freeze({ client: SEAM_PAGE_STREAM.client })
export const RIGHT_SIDEBAR = Object.freeze({ controller: 'sidebarRight', tabs: 'sidebarRightTabs' })
export const HOOK = Object.freeze({
  root: 'data-fishball-taskboard', action: 'data-fishball-action', settingsAction: 'settings', backAction: 'back',
  settingsScreen: 'data-fishball-settings', summary: 'data-fishball-taskboard-summary', updaterModel: 'data-fishball-updater-model',
  review: 'data-fishball-review', ariaLabel: 'aria-label', tooltipRole: 'tooltip', svg: 'svg', button: 'button', heading: 'h2', hidden: 'hidden',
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
  wakeDue: 'due', today: '2026-11-30', targetId: 't-fbtestviewaaaaaaaa', epoch: 'e-fbtestviewaaaaaaaa',
  sessionTitle: (sessionId) => 'fbtest worker ' + sessionId,
  sessionId: (n) => 'sess' + n + 'abcdef-fbtest-view-' + n,
  hostileTitle: 'fbtest "quoted" \\ back <b>bold</b>\nnext line',
  hookTitle: (n) => 'fbtest watch hook ' + n, watchAt: Date.UTC(2026, 10, 30, 9),
})
export const HARNESS = Object.freeze({
  viewportHeight: 900, frameMs: 16, contentScreens: 10, notFound: 404, ok: 200, png: 'png',
  evidenceEnv: 'FBTEST_EVIDENCE_DIR',
  evidence: Object.freeze({ board: 'taskboard-board-light-360.png', settings: 'taskboard-settings-light-360.png', approve: 'approve-before.png' }),
})
export const Q = Object.freeze({
  // v4 (the owner, 2026-12-09): no To do; the open statuses are the three work ones and watching (a watching task's own).
  open: Object.freeze(['in_progress', 'blocked', 'awaiting_review', 'watching']),
  closed: Object.freeze(['done', 'dropped']),
  label: Object.freeze({ in_progress: 'In progress', blocked: 'Blocked', awaiting_review: 'Awaiting review', watching: 'Watching' }),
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
    // The removed celebration of an empty board (next steps, 2026-12-22): its hook above and these words must not appear.
    clean: Object.freeze(['Well done, board clean', '干得好，任务板清空了']),
    quoted: (title) => 'Quoted task: ' + title,
    quoteRefused: "Can't add a quote to this composer right now.",
    taskLabel: Object.freeze({ en: 'Task', zh: '任务' }), projectLabel: Object.freeze({ en: 'Project', zh: '项目' }),
    dropLabel: 'Drop task', reopenLabel: 'Reopen task', dropped: 'Task dropped', reopened: 'Task reopened',
    reopenPlaceholder: 'Why reopen / how to continue (required)',
    blank: Object.freeze(['', '   ']),
    instruction: 'fbtest keep going',
    running: (n) => (n === 1 ? '1 session running' : n + ' sessions running'),
    wake: Object.freeze({ due: 'Wakes Fishball', waiting: 'Next check', unknown: 'State unknown' }),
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
  // R10 (the hostile review, 2026-12-06): a final review (every plain task's too) reads Accept; a step review keeps Approve.
  label: Object.freeze({ en: 'Accept', zh: '接受' }),
  stepLabel: Object.freeze({ en: 'Approve', zh: '批准' }),
  // R10: a final review's control is named by its Accept label.
  aria: (title) => 'Accept ' + title,
  approved: Object.freeze({ en: (title) => 'Approved: ' + title + '.', zh: (title) => '已批准：' + title + '。' }),
  approvedUnstopped: Object.freeze({
    en: (title, ids) => 'Approved: ' + title + '. These sessions could not be stopped and were only detached: ' + ids.join(', ') + '. A notice is queued for Fishball.',
    zh: (title, ids) => '已批准：' + title + '。以下会话无法停止，仅已解除关联：' + ids.join(', ') + '。给 Fishball 的通知已排队。',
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
    deletedUnstopped: (name, ids) => 'Project deleted: ' + name + '. These sessions could not be stopped or released and were only detached: ' + ids.join(', ') + '. A notice is queued for Fishball.',
    unstopped: Object.freeze(['failed', 'unknown']),
    rows: Object.freeze({ projects: 'Projects to delete', tasks: 'Tasks to drop', sessions: 'Sessions to stop and release', destination: 'Task destination' }),
    gone: /average|\d\s*%/i,
    goneRoles: Object.freeze(['meter', 'progressbar']),
  }),
  order: Object.freeze(['in_progress', 'blocked', 'awaiting_review', 'watching', 'done', 'dropped']),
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
  // ZONE: proceduresTile is the removed Global procedures tile (none may be drawn); procedures is Home's corner button.
  action: Object.freeze({ clearFilter: 'clear-filter', approveStep: 'approve-step', proceduresTile: 'procedures-tile', procedures: 'procedures', expandZone: 'expand-zone' }),
  // v4: four numerals, Watching last (a number only); the To do numeral is gone.
  pulse: Object.freeze(['in_progress', 'blocked', 'awaiting_review', 'watching']),
  libraryTitle: 'Global procedures',
})
// ZONE (the owner, 2026-12-06): Needs you, Running and Blocked draw at most `rows` rows, the heading counts all; from rows + 1
// one inert aria-hidden peek li (no row hook) last, and a native expand button. Test reading of "a peek": rendered height ratio.
export const ZONE = Object.freeze({
  capped: Object.freeze(['needs', 'running', 'blocked']),
  title: Object.freeze({ needs: 'Needs you', running: 'Running', blocked: 'Blocked' }),
  rows: 2,
  hook: Object.freeze({ peek: 'data-fishball-peek', hidden: 'aria-hidden', expanded: V3.hook.expanded, inert: 'inert', item: 'li' }),
  peekRatio: Object.freeze({ low: 0.3, high: 0.7 }),
})
// SHARE (the owner, 2026-12-06): Home's pulse numeral lists its group (a status's open tasks across Projects, in the "filter"
// section). The owner, 2026-12-09: a zone has no listing of its own; every click on it (heading, body, peek) calls the click
// of its numeral (`presses`). Copy from the board's en / zh resources, unchanged by the decision; `transparent`: the computed
// values of no background (test reading of R7).
export const SHARE = Object.freeze({
  // The trigger unification (the owner, 2026-12-09): a numeral and a zone heading carry the numeral's group as JSON in
  // `group`, { status } (`groupKey`; the zone listing's { zone } is gone); an empty one stays focusable: no native
  // `disabled`, no negative `tabIndex`.
  hook: Object.freeze({ pressed: 'aria-pressed', expanded: ZONE.hook.expanded, disabled: 'aria-disabled', label: HOOK.ariaLabel, group: 'data-fishball-group', nativeDisabled: 'disabled', tabIndex: 'tabIndex' }),
  groupKey: Object.freeze({ status: 'status' }),
  // The owner, 2026-12-09: the numeral each zone's click presses.
  presses: Object.freeze({ needs: 'awaiting_review', running: 'in_progress', blocked: 'blocked' }),
  state: Object.freeze({ on: 'true', off: 'false' }),
  css: Object.freeze({ rowPath: 'fb-tb-row-path' }),
  langs: Object.freeze(['en', 'zh']),
  title: Object.freeze({
    en: Object.freeze({ ...Q.label, ...ZONE.title }),
    zh: Object.freeze({ in_progress: '进行中', blocked: '受阻', awaiting_review: '待复核', watching: '观察中', needs: '需要你处理', running: '运行中' }),
  }),
  back: Object.freeze({ en: 'Back', zh: '返回' }),
  countLabel: Object.freeze({ en: (title, n) => title + ' (' + n + ')', zh: (title, n) => title + '（' + n + '）' }),
  empty: Object.freeze({ en: 'Nothing yet.', zh: '还没有内容。' }),
  // Where Approve applies on a listed status's rows (Q2).
  approves: 'awaiting_review',
  // R2 / R5 boundaries: rows per zone around ZONE.rows (0: the zone is not shown).
  rows: Object.freeze([0, ZONE.rows - 1, ZONE.rows, ZONE.rows + 1, ZONE.rows + 2]),
  transparent: Object.freeze(['transparent', 'rgba(0, 0, 0, 0)']),
})
export const DIR = Object.freeze({
  procedure: 'data-fishball-procedure',
  crumb: Object.freeze({ home: 'home', procedures: 'procedures' }),
  action: Object.freeze({ back: 'back', ancestors: 'ancestors', procedures: 'procedures', deleteProject: 'delete-project', settings: 'settings', taskProcedure: 'task-procedure' }),
  copy: Object.freeze({ title: 'Task board', back: 'Back', home: 'Home', quoteTitle: (name) => 'Quote ' + name + ' in Fishball chat' }),
  page: 'page',
  key: Object.freeze({ escape: 'Escape' }),
  outsidePress: Object.freeze(['pointerdown', 'mousedown']),
})
// Test reading of "just above": the tip's bottom within abovePx px above the point (rendered), slackPx tolerance.
export const TIP = Object.freeze({
  hook: 'data-fishball-quote-tip', role: 'status', text: Object.freeze({ en: 'Quoted', zh: '已引用' }),
  // MOTION: the tip stays ~1500 ms then leaves with the 100 ms exit (gone by goneMs); reduced motion just removes it. pollMs: harness.
  presentMs: 1400, goneMs: 1700, reducedGoneMs: 1600, pollMs: 10,
  abovePx: 48, slackPx: 2,
})
// MOTION (the owner, 2026-12-06): shared CSS classes in the tab's one style element on the owner's tokens; expand / collapse
// are the disclosures' named animations; nothing animates under prefers-reduced-motion. settleMs: harness only.
export const MOTION = Object.freeze({
  styleId: 'fishball-taskboard-style',
  cls: Object.freeze({ enter: 'fb-tb-enter', exit: 'fb-tb-exit', move: 'fb-tb-move', recolor: 'fb-tb-recolor', expand: 'fb-tb-expand', collapse: 'fb-tb-collapse' }),
  token: Object.freeze({
    enter: Object.freeze({ ms: 160, easing: 'ease-out' }), exit: Object.freeze({ ms: 100, easing: 'ease-in' }),
    move: Object.freeze({ ms: 160, easing: 'ease-out' }), recolor: Object.freeze({ ms: 120 }),
    expand: Object.freeze({ ms: 160, easing: 'ease-out', animation: 'fb-tb-expand' }), collapse: Object.freeze({ ms: 100, easing: 'ease-in', animation: 'fb-tb-collapse' }),
  }),
  controlMs: 120,
  controls: Object.freeze(['[data-fishball-pulse]', '[data-fishball-home-row] [data-fishball-quote]']),
  reduce: Object.freeze({ pattern: /prefers-reduced-motion\s*:\s*reduce/, feature: Object.freeze({ name: 'prefers-reduced-motion', value: 'reduce' }) }),
  settleMs: 400,
})
// DISCLOSE (the owner, 2026-12-06): a section, a closed task's details and the "…" list open wearing fb-tb-expand and close
// at once (aria-expanded) while the region keeps its content wearing fb-tb-collapse. Test reading of "height 0, opacity 0".
export const DISCLOSE = Object.freeze({
  hook: Object.freeze({ details: 'data-fishball-task-details', controls: 'aria-controls', expanded: V3.hook.expanded, hidden: 'hidden', id: 'id', count: HOME.hook.count }),
  keyframe: Object.freeze({ px: 1, opacity: 0.05, endFraction: 0.999 }),
})
export const R3 = Object.freeze({
  nextManager: 'session-fbtest-r3-next-manager',
  unavailable: Object.freeze({ status: 503, json: Object.freeze({ ok: false, code: 'board-unavailable' }) }),
  instructionMax: 500, astral: '🐟', lineBreaks: /[\r\n]/g, textInput: 'text',
})
// The procedure auto-judge (the lead's requirements of 2026-12-07, J §7): the settings' one-sentence privacy note (the R3
// step disclosure it replaced is `oldDisclosure`), the editor's Auto-judge disclosure with its field and code-point counter,
// and the task flow's judge button and text.
export const AUTO_JUDGE = Object.freeze({
  privacy: Object.freeze({ en: 'Used to update procedure steps that have auto-judge instructions.', zh: '用于更新带自动判断说明的流程步骤。' }),
  oldDisclosure: Object.freeze({ en: 'and the procedure step (id and name) each task is bound to', zh: '以及每个任务绑定的流程步骤（编号和名称）' }),
  label: Object.freeze({ en: 'Auto-judge instructions', zh: '自动判断说明' }),
  field: (i, j) => 'stages[' + i + '].steps[' + j + '].autoJudge',
  counter: (n) => n + ' / 1000',
  hook: Object.freeze({ field: 'data-fishball-field', counter: 'data-fishball-char-count', judge: 'data-fishball-judge', judgeText: 'data-fishball-judge-text', invalid: 'aria-invalid', expanded: 'aria-expanded', placeholder: 'placeholder' }),
  tag: Object.freeze({ details: 'details', summary: 'summary', textarea: 'textarea', span: 'span', p: 'p' }),
  save: 'Save', route: '/api/fishball-taskboard/procedure',
})
// BAR (the owner, 2026-12-06; supersedes HOME Q1 for Project pages): one group "Open tasks by status" in the Project summary,
// a segment per non-zero open status in pulse order, named like its count legend: a disclosure button when the Project has
// direct tasks in that status, else a span role img; sizes move over the move token. Test reading of "proportional".
// v4 (the owner's answer 5, 2026-12-09): segments for in_progress, blocked and awaiting_review only; watching tasks are not
// in the bar (no hatched segment) while the counts legend still lists Watching.
export const BAR = Object.freeze({
  hook: Object.freeze({ bar: Q.hook.statusBar, segment: Q.hook.segment, legend: Q.hook.legend, count: 'data-count', expanded: V3.hook.expanded, controls: DISCLOSE.hook.controls, label: HOOK.ariaLabel, role: 'role' }),
  role: Object.freeze({ bar: 'group', still: 'img' }),
  label: 'Open tasks by status',
  order: Object.freeze(['in_progress', 'blocked', 'awaiting_review']),
  name: (status, n) => Q.label[status] + ' (' + n + ')',
  percent: /\d\s*%/,
  transition: Object.freeze({ ms: 160, easing: 'ease-out', property: /^(all|width|inline-size|flex|flex-grow|flex-basis|min-width|max-width)$/ }),
  perTaskTolerance: 0.1,
})
// Procedure §0 (the owner, 2026-12-06; the lead's copy): a step review's label, the final review's Approve, the card's
// procedure line and each step row [data-fishball-step=<id>] with its status chip. v4 removed the "· staffing" label.
export const PROCEDURE_COPY = Object.freeze({
  reviewStage: (n, of, step) => 'Review stage ' + n + '/' + of + ': ' + step,
  accept: 'Accept',
  stage: (n, of) => 'Stage ' + n + '/' + of,
  staffingSuffix: '· staffing',
  stepHook: 'data-fishball-step',
})
// Task Board v4 (docs/design/taskboard-v4, the owner's final answers of 2026-12-09): the watching kind's card (an eye "Watch"
// badge, a chip "Watching" or "Fired", a watch line), no To do anywhere (`todo`: the removed copy). Send back's field hint
// left with the waiting-panel review row (REVIEW_ROW).
export const V4 = Object.freeze({
  kind: Object.freeze({ work: 'work', watching: 'watching' }),
  state: Object.freeze({ armed: 'armed', fired: 'fired' }),
  hook: Object.freeze({ chip: 'data-fishball-status', watch: 'data-fishball-watch', condensed: 'data-condensed', placeholder: 'placeholder' }),
  chip: Object.freeze({ en: Object.freeze({ watching: 'Watching', fired: 'Fired' }), zh: Object.freeze({ watching: '观察中', fired: '已触发' }) }),
  badge: Object.freeze({ cls: 'fb-tb-watch-badge', text: 'Watch', icon: 'IconEyeOutlineRegular' }),
  // The watch line: "Fired <time> · <hook title>" once fired, "<hook title> · next <time>" while armed (time: the board's clock).
  line: Object.freeze({ fired: Object.freeze({ head: 'Fired ', tail: (title) => ' · ' + title }), armed: Object.freeze({ head: (title) => title + ' · next ' }) }),
  todo: Object.freeze({ status: 'todo', en: 'To do', zh: '待办' }),
})
// The owner's decision of 2026-12-11: a pending review is core's question card (the system rows of review-cards), so the
// client no longer contributes its review row (Send back / Approve) to the waiting panel's row slot.
export const REVIEW_ROW = Object.freeze({ slot: 'fishball.waiting.row' })
