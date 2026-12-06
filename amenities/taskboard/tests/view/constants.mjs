/**
 * Oracle values and harness names of the Task board tab's view rows. Sources: U1–U7 (the user, 2026-11-29: the
 * settings gear, quiet until hovered); C §4 (docs/plugins/fishball-taskboard.md: the tab on the manager's conversation,
 * Settings, the page-stream topic and frame {managerSessionId, board}, the owner routes; C §3 TaskView); the lead's
 * requirements of 2026-11-30 (Q: the read-only board, quotes, Drop / Reopen; AP: Approve); V3 Projects (2026-12-04);
 * HOME, DIR and TIP (the owner, 2026-12-05); R3 (the independent review, 2026-12-06). Test data and harness values are
 * marked. No implementation file was read.
 */
import { SEAM_PAGE_STREAM } from 'fishball-shared/ui-seam'

/** C §4: the package, its browser half (published ./client), its tab slot, page-stream topic and Settings' models route. */
export const TASKBOARD = Object.freeze({
  package: 'fishball-taskboard', clientExport: './client', moduleId: 'fishball-taskboard', bodySlot: 'sidebar.right.pane.tab',
  topic: 'fishball-taskboard', models: '/api/fishball-taskboard/models',
})
/** DESIGN §34: fishball-ui's page-stream service; DSH's right sidebar services the browser half injects. */
export const PAGE_STREAM = Object.freeze({ client: SEAM_PAGE_STREAM.client })
export const RIGHT_SIDEBAR = Object.freeze({ controller: 'sidebarRight', tabs: 'sidebarRightTabs' })

/** U1–U6: the corner's and Settings' public markup. */
export const HOOK = Object.freeze({
  root: 'data-fishball-taskboard', action: 'data-fishball-action', settingsAction: 'settings', backAction: 'back',
  settingsScreen: 'data-fishball-settings', summary: 'data-fishball-taskboard-summary', updaterModel: 'data-fishball-updater-model',
  review: 'data-fishball-review', ariaLabel: 'aria-label', tooltipRole: 'tooltip', svg: 'svg', button: 'button', heading: 'h2',
})
/** U1–U6 English copy; DIR: every child screen's way back is "Back". */
export const COPY = Object.freeze({
  settings: 'Task board settings', back: 'Back', judge: 'Turn-end judge', resume: 'Resume', imported: 'Enable imported tasks',
  /** U1: text buttons that must not exist on the board screen. */
  forbiddenButtons: Object.freeze(['Settings', 'Turn-end judge']),
  /** U2: a back control is anything labelled or reading like a way back (test reading of "only back control"). */
  backWord: /\bback\b/i,
})
/** U3 / U7 bounds and the rendered rows' tab widths (a usual right sidebar tab and the narrow one), CSS px. */
export const BOUND = Object.freeze({
  samePx: 1,
  /** U3: "a few px" of the screen's edge (test reading: 4 CSS px). */
  cornerPx: 4,
  tabPx: 360, widths: Object.freeze([360, 320]),
  /** Colour channels compared within half an 8-bit step. */
  channel: 0.5 / 255,
})
/** fishball-test-helpers/browser documentOf's themes; U7's forced pseudo states. */
export const THEME = Object.freeze({ light: Object.freeze({ id: 'light', dark: false }), dark: Object.freeze({ id: 'dark', dark: true }) })
export const PSEUDO = Object.freeze(['hover', 'focus-visible'])

/** Test data. */
export const FIXTURE = Object.freeze({
  id: (n) => 't_00000000-0000-4000-8000-' + String(n).padStart(12, '0'),
  title: (n) => 'fbtest-corner task ' + n,
  /** The Fishball manager's session, the tab's own (C §4). */
  manager: 'session-fbtest-corner-manager', otherSession: 'session-fbtest-not-the-manager',
  mountKey: 'fbtest-corner-board', tabId: 'fbtest-corner-tab', tabAttr: 'data-fbtest-tab', timeZone: 'Pacific/Auckland',
  models: Object.freeze([Object.freeze({ provider: 'fbtest-provider', model: 'fbtest-model', providerName: 'Fbtest Provider', name: 'Fbtest Model' })]),
  wakeDue: 'due', notActionable: 'not-actionable', today: '2026-11-30', targetId: 't-fbtestviewaaaaaaaa', epoch: 'e-fbtestviewaaaaaaaa',
  sessionTitle: (sessionId) => 'fbtest worker ' + sessionId,
  sessionId: (n) => 'sess' + n + 'abcdef-fbtest-view-' + n,
  /** A title JSON must escape (quotes, a backslash, angle brackets, a line break). */
  hostileTitle: 'fbtest "quoted" \\ back <b>bold</b>\nnext line',
})
/** Harness only, never an oracle. */
export const HARNESS = Object.freeze({
  viewportHeight: 900,
  /** One animation frame of the scripted page (page.mjs gives the sandbox a requestAnimationFrame that runs). */
  frameMs: 16,
  /** page.mjs layoutRoot: the root's content height in viewports (room to scroll). */
  contentScreens: 10,
  notFound: 404, ok: 200, png: 'png',
  /** Opt-in evidence: PNGs are written only when this variable names a directory. */
  evidenceEnv: 'FBTEST_EVIDENCE_DIR',
  evidence: Object.freeze({ board: 'taskboard-board-light-360.png', settings: 'taskboard-settings-light-360.png', approve: 'approve-before.png' }),
})

/** Q: the read-only board, task quotes, owner Drop / Reopen (the lead's requirements of 2026-11-30, A–F; C §4). */
export const Q = Object.freeze({
  /** B: open statuses in their fixed order. */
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
    /** B (the user, 2026-11-30): the Reopen line's placeholder; its confirm is disabled while the line is blank. */
    reopenPlaceholder: 'Why reopen / how to continue (required)',
    blank: Object.freeze(['', '   ']),
    instruction: 'fbtest keep going',
    running: (n) => (n === 1 ? '1 session running' : n + ' sessions running'),
    wake: Object.freeze({ due: 'Wakes Fishball', waiting: 'Next wake', unknown: 'State unknown' }),
    /** WAIT (2026-11-30): the wake state while an attached session waits, and its line. */
    waitingForOwner: Object.freeze({ state: 'waiting-for-owner', session: 'waiting', text: 'Waiting for you' }),
    /** A: text that must appear nowhere. */
    gone: Object.freeze(['No limit', 'Waiting: session running']),
    sessionState: Object.freeze({ running: 'running', idle: 'idle', unknown: 'unknown' }),
    /** V3 (the lead, 2026-12-04): a leading kind word ("session-") is dropped before the six characters. */
    shortId: (sessionId) => 'S-' + sessionId.replace(/^[a-z]+-/, '').slice(0, 6),
    /** Owner-action conflict copy: a changed task. */
    stale: 'Not done: this task changed meanwhile. Check it and try again.',
  }),
  /** A: actions of the removed screens and modes. */
  removedActions: Object.freeze(['edit', 'add', 'delete', 'save', 'remove-routine', 'renew-routine', 'save-routine']),
  route: Object.freeze({ drop: '/api/fishball-taskboard/drop', reopen: '/api/fishball-taskboard/reopen', board: '/api/fishball-taskboard/board', post: 'POST' }),
  key: Object.freeze({ enter: 'Enter', escape: 'Escape' }),
})
/**
 * The Reopen glyph (the user, 2026-11-30, docs/proposals/reopen-icon/ "B · Reverse loop"): DSH's Refresh glyph mirrored
 * at 16 px in an aria-hidden wrapper, not the retired Unarchive tray; Drop keeps Archive, Cancel keeps Close. The names
 * are DSH's Icon* exports as the stand-ins write them (fishball-test-helpers/dsh-primitives STAND_IN.primitive).
 */
export const GLYPH = Object.freeze({
  prefix: 'Icon', reopen: 'IconRefreshOutlineRegular', retired: 'IconUnarchiveOutlineRegular', drop: 'IconArchiveOutlineRegular',
  cancel: 'IconCloseOutlineRegular', px: 16,
})
/**
 * AP: the owner's Approve (C §4; docs/proposals/taskboard-approve/ board.html; the lead, 2026-11-30): markup, DSH's
 * Button variant, the route and the copy, verbatim.
 */
export const AP = Object.freeze({
  action: 'approve', owners: 'fb-tb-owners', notice: 'fb-tb-notice', variant: 'outline', route: '/api/fishball-taskboard/approve',
  label: Object.freeze({ en: 'Approve', zh: '批准' }),
  aria: (title) => 'Approve ' + title,
  approved: Object.freeze({ en: (title) => 'Approved: ' + title + '.', zh: (title) => '已批准：' + title + '。' }),
  /** The line (role alert) when the answer lists sessions with outcome failed: their short ids, in answer order. */
  approvedUnstopped: Object.freeze({
    en: (title, ids) => 'Approved: ' + title + '. These sessions could not be stopped and were only detached: ' + ids.join(', ') + '. Fishball has been told.',
    zh: (title, ids) => '已批准：' + title + '。以下会话无法停止，仅已解除关联：' + ids.join(', ') + '。已告知 Fishball。',
  }),
  /** C §3.1: the close outcomes an answer's session entry carries. */
  outcome: Object.freeze({ released: 'released', stopped: 'stopped', detached: 'detached', failed: 'failed' }),
  refused: (code, hint) => 'Refused (' + code + '). ' + hint,
  network: 'Not done: the board could not be written. Try again.',
  /** Controls the design rules out. */
  forbidden: /approve all|undo/i,
})
/** V3 review decisions (the lead, 2026-12-04): each refusal says its cause; `label` a status name, `id` a short id. */
export const REVIEW_COPY = Object.freeze({
  statusChanged: (label) => 'Not done: the task is now ' + label + '.',
  replaced: 'Not done: a newer review was filed.',
  running: (id) => 'Not done: session ' + id + ' is running.',
  waiting: (id) => 'Not done: session ' + id + ' is waiting for you.',
  unavailable: (id) => 'Not done: session ' + id + ' could not be reached. Try again once it is available.',
})
/**
 * V3 Projects (docs/design/taskboard-v3/, the lead's contract "UI", 2026-12-04): the Default Project, the folder rows,
 * breadcrumb, status sections and delete dialog, the copy the mockup draws.
 */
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
    /** A deletion's outcome line; `ids` the short ids of sessions whose outcome is in `unstopped`. */
    deleted: (name) => 'Project deleted: ' + name + '.',
    deletedUnstopped: (name, ids) => 'Project deleted: ' + name + '. These sessions could not be stopped or released and were only detached: ' + ids.join(', ') + '. Fishball has been told.',
    unstopped: Object.freeze(['failed', 'unknown']),
    rows: Object.freeze({ projects: 'Projects to delete', tasks: 'Tasks to drop', sessions: 'Sessions to stop and release', destination: 'Task destination' }),
    /** The removed progress measures; none may be drawn. */
    gone: /average|\d\s*%/i,
    goneRoles: Object.freeze(['meter', 'progressbar']),
  }),
  /** Section order: open expanded, closed collapsed. */
  order: Object.freeze(['in_progress', 'blocked', 'awaiting_review', 'watching', 'todo', 'done', 'dropped']),
  closed: Object.freeze(['done', 'dropped']),
  route: '/api/fishball-taskboard/project/delete',
})
/**
 * HOME: the cockpit (docs/design/taskboard-home/, the owner's Q1–Q7 and the lead's hooks of 2026-12-05): the sticky pulse
 * (one numeral per open status, aria-pressed filter), the zones in priority order, task rows, Project tiles.
 */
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
/**
 * DIR: the title bar and directory (the owner, 2026-12-05): Back and the directory nav on every child screen (Home as the
 * fish crumb, the current level the h2 with aria-current page); more than 3 levels fold behind "ancestors"; Project
 * corner tools; Back restores the place's scroll offset, a forward move opens at the top.
 */
export const DIR = Object.freeze({
  procedure: 'data-fishball-procedure',
  crumb: Object.freeze({ home: 'home', procedures: 'procedures' }),
  action: Object.freeze({ back: 'back', ancestors: 'ancestors', procedures: 'procedures', proceduresTile: 'procedures-tile', deleteProject: 'delete-project', settings: 'settings', taskProcedure: 'task-procedure' }),
  copy: Object.freeze({ title: 'Task board', back: 'Back', home: 'Home' }),
  page: 'page',
  key: Object.freeze({ escape: 'Escape' }),
  /** Outside presses a list may listen for (test reading of "a press outside"). */
  outsidePress: Object.freeze(['pointerdown', 'mousedown']),
})
/**
 * TIP (the owner, 2026-12-05): a successful quote's "Quoted" tip (role status) just above the pointer or the activated
 * control's centre, present at ~1.4 s and gone by ~1.6 s.
 */
export const TIP = Object.freeze({
  hook: 'data-fishball-quote-tip', role: 'status', text: Object.freeze({ en: 'Quoted', zh: '已引用' }), presentMs: 1400, goneMs: 1600,
  /** Test reading of "just above": the tip's bottom within this many px above the point (rendered). */
  abovePx: 48, slackPx: 2,
})
/**
 * R3 (the independent review, 2026-12-06): P1-4 a remounted tab draws only its own subscription's or read's board
 * (nextManager test data); P3 Reopen's instruction is 1–500 code points (C §3.1; an astral symbol is two UTF-16 units)
 * and the browser's input rules (harness model: maxlength counts UTF-16 units, type=text drops line breaks); P2 updater:
 * the privacy note names the bound procedure step, verbatim.
 */
export const R3 = Object.freeze({
  nextManager: 'session-fbtest-r3-next-manager',
  unavailable: Object.freeze({ status: 503, json: Object.freeze({ ok: false, code: 'board-unavailable' }) }),
  instructionMax: 500, astral: '🐟', lineBreaks: /[\r\n]/g, textInput: 'text',
  stepDisclosure: Object.freeze({ en: 'and the procedure step (id and name) each task is bound to', zh: '以及每个任务绑定的流程步骤（编号和名称）' }),
})
