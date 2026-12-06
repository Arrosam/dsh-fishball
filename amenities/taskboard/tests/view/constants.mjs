/**
 * Oracle values and harness names of the Task board tab's corner rows (TBV-*; tests/USE-CASES.md
 * "View: the header corner"). Sources:
 * - U1–U7: the user's requirements of 2026-11-29, relayed by the lead (the settings gear, the way back
 *   in the same spot, quiet until hovered);
 * - C §4: docs/plugins/fishball-taskboard.md §4 (the tab on the Fishball manager's conversation, the
 *   settings screen, the page-stream topic `fishball-taskboard` with frame {managerSessionId, board},
 *   the board view = taskboard_read's value plus updater and imported; C §3 TaskView);
 * - DESIGN §34 Browser: the client service `fishballPageStream` (`subscribe(topic, {frame, health})`),
 *   the amenities' way in (fishball-shared/ui-seam SEAM_PAGE_STREAM.client);
 * - DSH: the right sidebar's services and slot (dsh-client-ui-sidebar-right).
 * Test data and harness values are marked. No implementation file was read.
 */
import { SEAM_PAGE_STREAM } from 'fishball-shared/ui-seam'

/** C §4: the package, its browser half (published ./client), its tab slot and its page-stream topic. */
export const TASKBOARD = Object.freeze({
  package: 'fishball-taskboard',
  clientExport: './client',
  moduleId: 'fishball-taskboard',
  bodySlot: 'sidebar.right.pane.tab',
  topic: 'fishball-taskboard',
  /** C §4 routes the settings screen reads (models for the auto-update picker). */
  models: '/api/fishball-taskboard/models',
})

/** DESIGN §34: fishball-ui's browser carrier service; its subscriber gets `frame` calls. */
export const PAGE_STREAM = Object.freeze({ client: SEAM_PAGE_STREAM.client })

/** DSH's right sidebar services the browser half injects (dsh-client-ui-sidebar-right). */
export const RIGHT_SIDEBAR = Object.freeze({ controller: 'sidebarRight', tabs: 'sidebarRightTabs' })

/** The public markup U1–U6 name. */
export const HOOK = Object.freeze({
  root: 'data-fishball-taskboard',
  mode: Object.freeze({ view: 'view', edit: 'edit' }),
  action: 'data-fishball-action',
  settingsAction: 'settings',
  backAction: 'back',
  editAction: 'edit',
  settingsScreen: 'data-fishball-settings',
  summary: 'data-fishball-taskboard-summary',
  task: 'data-fishball-task',
  title: 'data-fishball-title',
  updaterModel: 'data-fishball-updater-model',
  review: 'data-fishball-review',
  ariaLabel: 'aria-label',
  tooltipRole: 'tooltip',
  svg: 'svg',
  button: 'button',
  heading: 'h2',
})

/** English copy U1–U6 name. */
export const COPY = Object.freeze({
  settings: 'Task board settings',
  /** Updated, DIR (the owner, 2026-12-05): every child screen's way back is "Back" (was "Back to task board"). */
  back: 'Back',
  /** U1: text buttons that must not exist on the board screen (U6: the judge text nowhere in settings). */
  forbiddenButtons: Object.freeze(['Settings', 'Turn-end judge']),
  judge: 'Turn-end judge',
  /** U2: a back control is anything labelled or reading like a way back (test's reading of "only back control"). */
  backWord: /\bback\b/i,
})

/** Numeric bounds of U3/U7 and the widths the rendered rows use. */
export const BOUND = Object.freeze({
  /** U3: "same x, y, width and height within 1px". */
  samePx: 1,
  /** U3: "right edge within a few px of the screen's right edge" (test's reading of "a few": 4 CSS px). */
  cornerPx: 4,
  /** U3/U7 and the evidence: a usual right sidebar tab (360) and the narrow one (320), CSS px. */
  tabPx: 360,
  narrowPx: 320,
  widths: Object.freeze([360, 320]),
  /** Colour channels compared within half an 8-bit step. */
  channel: 0.5 / 255,
})

/** The two themes of fishball-test-helpers/browser documentOf: light is `body`, dark `body[data-ds-dark-theme]`. */
export const THEME = Object.freeze({ light: Object.freeze({ id: 'light', dark: false }), dark: Object.freeze({ id: 'dark', dark: true }) })

/** CDP pseudo states U7 forces on the gear (CSS.forcePseudoState). */
export const PSEUDO = Object.freeze(['hover', 'focus-visible'])

/** Test data. */
export const FIXTURE = Object.freeze({
  id: (n) => 't_00000000-0000-4000-8000-' + String(n).padStart(12, '0'),
  title: (n) => 'fbtest-corner task ' + n,
  /** A long title of ordinary words (the detail heading at the narrow width). */
  longTitle: 'fbtest-corner a task title long enough to wrap the detail heading over several lines in a narrow tab',
  /** The Fishball manager's session, the tab's own session (C §4: the tab on the manager's conversation). */
  manager: 'session-fbtest-corner-manager',
  mountKey: 'fbtest-corner-board',
  tabId: 'fbtest-corner-tab',
  tabAttr: 'data-fbtest-tab',
  timeZone: 'Pacific/Auckland',
  models: Object.freeze([Object.freeze({ provider: 'fbtest-provider', model: 'fbtest-model', providerName: 'Fbtest Provider', name: 'Fbtest Model' })]),
  /** Q rows: a wake state that wakes now, the board's local day, the target of attached sessions. */
  wakeDue: 'due', notActionable: 'not-actionable', today: '2026-11-30', targetId: 't-fbtestviewaaaaaaaa', epoch: 'e-fbtestviewaaaaaaaa',
  sessionTitle: (sessionId) => 'fbtest worker ' + sessionId,
  sessionId: (n) => 'sess' + n + 'abcdef-fbtest-view-' + n,
  otherSession: 'session-fbtest-not-the-manager',
  /** A title JSON must escape (quotes, a backslash, angle brackets, a line break). */
  hostileTitle: 'fbtest "quoted" \\ back <b>bold</b>\nnext line',
})

/** Owner-action conflict copy: a changed task (the ordinary stale). */
export const STALE_COPY = Object.freeze({
  task: 'Not done: this task changed meanwhile. Check it and try again.',
})
/**
 * V3 review decisions (the lead, 2026-12-04; REVIEW_STALE is gone): each refusal says its cause; `label` is the status's
 * localized name, `id` the session's short id.
 */
export const REVIEW_COPY = Object.freeze({
  statusChanged: (label) => 'Not done: the task is now ' + label + '.',
  replaced: 'Not done: a newer review was filed.',
  running: (id) => 'Not done: session ' + id + ' is running.',
  waiting: (id) => 'Not done: session ' + id + ' is waiting for you.',
  unavailable: (id) => 'Not done: session ' + id + ' could not be reached. Try again once it is available.',
})

/**
 * Q: the read-only board, task quotes, owner Drop / Reopen (the lead's requirements of 2026-11-30, A–F;
 * C §4 as updated for them). The public markup and the English copy they name.
 */
export const Q = Object.freeze({
  /** B: open statuses in their fixed order; done/dropped are never counted. */
  open: Object.freeze(['in_progress', 'blocked', 'awaiting_review', 'todo']),
  closed: Object.freeze(['done', 'dropped']),
  label: Object.freeze({ in_progress: 'In progress', blocked: 'Blocked', awaiting_review: 'Awaiting review', todo: 'To do' }),
  hook: Object.freeze({
    statusBar: 'data-fishball-status-bar', segment: 'data-fishball-segment', count: 'data-count',
    legend: 'data-fishball-count', average: 'data-fishball-average', clean: 'data-fishball-board-clean', fish: 'data-fishball-fish',
    task: 'data-fishball-task', status: 'data-status', quote: 'data-fishball-quote', limit: 'data-fishball-limit',
    running: 'data-fishball-running', sessionRow: 'data-fishball-session-row', sessionState: 'data-fishball-session-state',
    shared: 'data-fishball-shared', wake: 'data-fishball-wake', confirm: 'data-fishball-confirm', reopenInput: 'data-fishball-reopen-input',
    expanded: 'aria-expanded', valueNow: 'aria-valuenow', placeholder: 'placeholder',
  }),
  action: Object.freeze({ drop: 'drop', confirmDrop: 'confirm-drop', cancel: 'cancel', reopen: 'reopen', confirmReopen: 'confirm-reopen' }),
  role: Object.freeze({ meter: 'meter', status: 'status', alert: 'alert' }),
  copy: Object.freeze({
    clean: 'Well done, board clean',
    quoted: (title) => 'Quoted task: ' + title,
    quoteRefused: "Can't add a quote to this composer right now.",
    taskLabel: Object.freeze({ en: 'Task', zh: '任务' }),
    dropLabel: 'Drop task', reopenLabel: 'Reopen task',
    /** B (the user, 2026-11-30; C §4): the Reopen line's placeholder; its confirm is disabled while the line is blank. */
    reopenPlaceholder: 'Why reopen / how to continue (required)',
    blank: Object.freeze([['empty', ''], ['blank', '   ']]),
    instruction: 'fbtest keep going',
    completed: /^Completed \((\d+)\)$/,
    running: (n) => (n === 1 ? '1 session running' : n + ' sessions running'),
    wake: Object.freeze({ due: 'Wakes Fishball', waiting: 'Next wake', unknown: 'State unknown' }),
    /** C §3 TaskView.wake, §4 card (WAIT, 2026-11-30): the wake state while an attached session waits, and its line. */
    waitingForOwner: Object.freeze({ state: 'waiting-for-owner', session: 'waiting', text: 'Waiting for you' }),
    /** A: text that must appear nowhere. */
    gone: Object.freeze(['No limit', 'Waiting: session running']),
    sessionState: Object.freeze({ running: 'running', idle: 'idle', unknown: 'unknown' }),
    /** V3 (the lead, 2026-12-04): a leading kind word ("session-") is dropped before the six characters. */
    shortId: (sessionId) => 'S-' + sessionId.replace(/^[a-z]+-/, '').slice(0, 6),
  }),
  /** A: actions of the removed screens and modes. */
  removedActions: Object.freeze(['edit', 'add', 'delete', 'save', 'remove-routine', 'renew-routine', 'save-routine']),
  route: Object.freeze({ drop: '/api/fishball-taskboard/drop', reopen: '/api/fishball-taskboard/reopen', board: '/api/fishball-taskboard/board', post: 'POST' }),
  key: Object.freeze({ enter: 'Enter', escape: 'Escape' }),
  /** Harness tolerance of the segment widths' sum (percentage points) and of a slot's rendered box (px). */
  widthSumTolerance: 0.1,
})

/**
 * The Reopen glyph (the user's choice of 2026-11-30, design "B · Reverse loop", docs/proposals/reopen-icon/): Reopen
 * draws DSH's regular Refresh glyph mirrored horizontally at DSH's 16 px icon size, inside an aria-hidden wrapper,
 * instead of the retired Unarchive tray; Drop keeps the Archive tray; Reopen's Cancel keeps the Close glyph. The names
 * are DSH's Icon* exports, as the stand-ins write them (fishball-test-helpers/dsh-primitives STAND_IN.primitive).
 */
export const GLYPH = Object.freeze({
  prefix: 'Icon',
  reopen: 'IconRefreshOutlineRegular',
  retired: 'IconUnarchiveOutlineRegular',
  drop: 'IconArchiveOutlineRegular',
  cancel: 'IconCloseOutlineRegular',
  px: 16,
})

/** Harness only, never an oracle. */
export const HARNESS = Object.freeze({
  viewportHeight: 900,
  /** One animation frame of the scripted page (page.mjs gives the sandbox a requestAnimationFrame that runs). */
  frameMs: 16,
  /** page.mjs layoutRoot: the root's content height in viewports (test data: room to scroll). */
  contentScreens: 10,
  notFound: 404,
  ok: 200,
  /** Opt-in evidence: PNGs are written only when this variable names a directory. */
  evidenceEnv: 'FBTEST_EVIDENCE_DIR',
  evidence: Object.freeze({ board: 'taskboard-board-light-360.png', settings: 'taskboard-settings-light-360.png' }),
  png: 'png',
})
/**
 * AP: the owner's Approve (C §4 Approve; the approved design docs/proposals/taskboard-approve/ on
 * taskboard-approve-design @5227ccf1, board.html; the lead's requirements of 2026-11-30): the public markup, DSH's
 * Button variant, the route and the English / Chinese copy, verbatim; the opt-in evidence PNG names (harness).
 */
export const AP = Object.freeze({
  action: 'approve',
  /** The design's owner-controls container (board.html `span.owners`, as the client names it). */
  owners: 'fb-tb-owners',
  notice: 'fb-tb-notice',
  variant: 'outline',
  route: '/api/fishball-taskboard/approve',
  label: Object.freeze({ en: 'Approve', zh: '批准' }),
  aria: (title) => 'Approve ' + title,
  approved: Object.freeze({ en: (title) => 'Approved: ' + title + '.', zh: (title) => '已批准：' + title + '。' }),
  /**
   * C §4 Approve (the lead, 2026-11-30): the outcome line (role alert) when the answer lists a session with outcome
   * failed; `ids` are the failed sessions' short ids (Q.copy.shortId), in the answer's order, joined by ", " (test
   * reading). Drop's own line starts "Task dropped." instead (`droppedPrefix`).
   */
  approvedUnstopped: Object.freeze({
    en: (title, ids) => 'Approved: ' + title + '. These sessions could not be stopped and were only detached: ' + ids.join(', ') + '. Fishball has been told.',
    zh: (title, ids) => '已批准：' + title + '。以下会话无法停止，仅已解除关联：' + ids.join(', ') + '。已告知 Fishball。',
  }),
  droppedPrefix: 'Task dropped',
  /** C §3.1: the close outcomes an answer's session entry carries. */
  outcome: Object.freeze({ released: 'released', stopped: 'stopped', detached: 'detached', failed: 'failed' }),
  refused: (code, hint) => 'Refused (' + code + '). ' + hint,
  network: 'Not done: the board could not be written. Try again.',
  /** Controls the design rules out. */
  forbidden: /approve all|undo/i,
  evidence: Object.freeze({ before: 'approve-before.png', after: 'approve-after.png' }),
})
/**
 * V3 (docs/design/taskboard-v3/README.md "Board behaviour", the approved mockup board.js and the lead's contract "UI"):
 * the reserved Default Project, the public hooks of the folder rows, breadcrumb, completed toggle and delete dialog
 * (agreed with the lead, 2026-12-04), the English copy the mockup draws, and the path length that collapses the middle
 * ancestors (the mockup's shortPath: Home plus three levels or more).
 */
export const V3 = Object.freeze({
  defaultId: 'p_default', defaultName: 'Default Project', separator: '/',
  hook: Object.freeze({
    project: 'data-fishball-project', crumb: 'data-fishball-crumb', breadcrumb: 'data-fishball-breadcrumb',
    deleteDialog: 'data-fishball-delete-dialog', section: 'data-fishball-status-section', sectionToggle: 'data-fishball-section-toggle',
    current: 'aria-current', pressed: 'aria-pressed', expanded: 'aria-expanded',
  }),
  home: 'home',
  action: Object.freeze({ toggleCompleted: 'toggle-completed', ancestors: 'ancestors', deleteProject: 'delete-project', confirmDelete: 'confirm-delete-project', cancel: 'cancel' }),
  copy: Object.freeze({
    home: 'Home', projects: 'Projects', all: 'All projects', scope: 'Project + subprojects',
    tally: (n, m) => n + ' task' + (n === 1 ? '' : 's') + ' · ' + m + ' unfinished',
    toggle: (shown, n) => (shown ? 'Hide' : 'Show') + ' completed (' + n + ')',
    deleteTitle: 'Delete ', deleteLabel: 'Delete project',
    /** The lead (2026-12-04): a deletion's outcome line; `ids` the short ids of sessions whose outcome is in `unstopped`. */
    deleted: (name) => 'Project deleted: ' + name + '.',
    deletedUnstopped: (name, ids) => 'Project deleted: ' + name + '. These sessions could not be stopped or released and were only detached: ' + ids.join(', ') + '. Fishball has been told.',
    unstopped: Object.freeze(['failed', 'unknown']),
    rows: Object.freeze({ projects: 'Projects to delete', tasks: 'Tasks to drop', sessions: 'Sessions to stop and release', destination: 'Task destination' }),
    /** Words of the removed progress measures; none may be drawn. */
    gone: /average|\d\s*%/i,
    goneRoles: Object.freeze(['meter', 'progressbar']),
  }),
  /** Section order: open expanded, closed collapsed. */
  order: Object.freeze(['in_progress', 'blocked', 'awaiting_review', 'watching', 'todo', 'done', 'dropped']),
  closed: Object.freeze(['done', 'dropped']),
  /** Home plus this many levels or more collapse the middle ancestors. */
  collapseLevels: 3,
  route: '/api/fishball-taskboard/project/delete',
})
/**
 * HOME: the Home cockpit (docs/design/taskboard-home/README.md; the owner's answers Q1–Q7 and the lead's public hooks of
 * 2026-12-05): no breadcrumb; the sticky header holds one pulse numeral per open status (its strong text is the count,
 * aria-pressed; pressing lists every open task in that status across Projects in the filter zone, clear-filter returns);
 * zones in priority order (needs / running / blocked omitted when empty; projects and memos always); task rows with a
 * quoting title and Approve only for Awaiting review and Step review (Q2); Project tiles ordered needs first, then open
 * count, then name (Q4) with a needs badge; completed roots hidden until Show completed; no status bar anywhere (Q1).
 */
export const HOME = Object.freeze({
  hook: Object.freeze({
    sticky: 'data-fishball-sticky', pulse: 'data-fishball-pulse', zone: 'data-fishball-zone', row: 'data-fishball-home-row',
    completed: 'data-fishball-completed', needs: 'data-fishball-needs', memo: 'data-fishball-memo', unassigned: 'data-fishball-unassigned',
    count: 'data-fishball-count', statusBar: 'data-fishball-status-bar', segment: 'data-fishball-segment',
    pressed: 'aria-pressed', disabled: 'aria-disabled', strong: 'strong',
  }),
  zone: Object.freeze({ needs: 'needs', running: 'running', blocked: 'blocked', projects: 'projects', memos: 'memos', filter: 'filter' }),
  /** The zones' fixed order on Home (the design's "Body" row). */
  zoneOrder: Object.freeze(['needs', 'running', 'blocked', 'projects', 'memos']),
  /** ZONE: proceduresTile is the removed Global procedures tile (none may be drawn); procedures is Home's corner button. */
  action: Object.freeze({ clearFilter: 'clear-filter', approve: 'approve', approveStep: 'approve-step', proceduresTile: 'procedures-tile', procedures: 'procedures', toggleCompleted: 'toggle-completed', expandZone: 'expand-zone' }),
  /** The pulse: one numeral per open status. */
  pulse: Object.freeze(['in_progress', 'blocked', 'awaiting_review', 'watching', 'todo']),
  route: Object.freeze({ approve: '/api/fishball-taskboard/approve' }),
  /** ZONE: the procedure library's screen title, opened from Home's corner button. */
  libraryTitle: 'Global procedures',
})
/**
 * ZONE: Home's capped zones (the owner's requirement of 2026-12-06, relayed by the lead, feature 1): Needs you, Running
 * and Blocked each draw at most `rows` Home rows, the zone's count keeps the full number; from `rows` + 1 rows on, the
 * next row in the zone's order is drawn as one inert, aria-hidden peek li (no home-row hook) last in the list, about half
 * a row high, and the zone's heading is a native expand button (aria-expanded, its text the zone title). Expanding
 * filters Home to that zone with all its rows and the clear-filter ×.
 */
export const ZONE = Object.freeze({
  capped: Object.freeze(['needs', 'running', 'blocked']),
  title: Object.freeze({ needs: 'Needs you', running: 'Running', blocked: 'Blocked' }),
  rows: 2,
  hook: Object.freeze({ peek: 'data-fishball-peek', hidden: 'aria-hidden', expanded: 'aria-expanded', inert: 'inert', item: 'li' }),
  /** Test reading of "about half a normal row": the peek's rendered height over a Home row's, within these bounds. */
  peekRatio: Object.freeze({ low: 0.3, high: 0.7 }),
})

/**
 * DIR: the title bar and directory (the owner, 2026-12-05, relayed by the lead): Home's title bar is the fish and
 * "Task board" in the cockpit band, with no breadcrumb; every child screen's title bar holds Back (aria-label "Back") and
 * the directory nav: Home as the fish mark only (crumb "home", aria-label "Home"), each ancestor as a crumb button (the
 * editor also a "procedures" crumb), then the current level as the screen's h2 with aria-current="page" (it takes focus
 * after a move). More than 3 levels (Home and the current included) keep Home, the parent and the current and fold the
 * rest behind "ancestors" (aria-expanded; Escape or a press outside closes the list). Project corner tools: Procedures
 * and Delete project (never on the Default Project); the Settings gear is on Home only. Back returns to the parent level
 * or to the place a screen was opened from and restores that place's scroll offset (read on leaving the
 * [data-fishball-taskboard] root, written back on arrival); a forward move opens at the top.
 */
export const DIR = Object.freeze({
  hook: Object.freeze({
    sticky: 'data-fishball-sticky', breadcrumb: 'data-fishball-breadcrumb', crumb: 'data-fishball-crumb', fish: 'data-fishball-fish',
    current: 'aria-current', expanded: 'aria-expanded', count: 'data-fishball-count', procedure: 'data-fishball-procedure',
    root: 'data-fishball-taskboard',
  }),
  crumb: Object.freeze({ home: 'home', procedures: 'procedures' }),
  action: Object.freeze({ back: 'back', ancestors: 'ancestors', procedures: 'procedures', proceduresTile: 'procedures-tile', deleteProject: 'delete-project', settings: 'settings', taskProcedure: 'task-procedure' }),
  copy: Object.freeze({ title: 'Task board', back: 'Back', home: 'Home', quoteTitle: (name) => 'Quote ' + name + ' in Fishball chat' }),
  page: 'page',
  /**
   * PQ: the directory bar quotes the current Project (the owner's requirement of 2026-12-06, relayed by the lead, feature
   * 2): a native button [data-fishball-quote=<project id>] in the current h2, its text the name, its title quoteTitle;
   * the quote is insertQuote(JSON {id, title}, {title, detail: id, body}) with no label (a task's carries 'Task').
   */
  quote: 'data-fishball-quote',
  /** More than this many levels, Home and the current included, fold the middle ones. */
  foldAbove: 3,
  key: Object.freeze({ escape: 'Escape' }),
  /** Outside presses a list may listen for (test reading of "a press outside"). */
  outsidePress: Object.freeze(['pointerdown', 'mousedown']),
})
/**
 * TIP: a successful quote's tip (the owner, 2026-12-05): no outcome line any more; [data-fishball-quote-tip] role status
 * "Quoted" (zh "已引用") just above the pointer (a pointer click, event.detail > 0) or above the activated control's centre
 * (a keyboard activation, detail 0), present at ~1.4 s and gone by ~1.6 s. A refused quote keeps the old error line and
 * shows no tip.
 */
export const TIP = Object.freeze({
  hook: 'data-fishball-quote-tip', role: 'status',
  text: Object.freeze({ en: 'Quoted', zh: '已引用' }),
  /**
   * Updated, MOTION (feature 3): the tip stays ~1500 ms, then leaves with the 100 ms exit before it is removed, so it is
   * gone by stay + exit + harness slack (1700 ms); under reduced motion it is just removed (gone by reducedGoneMs).
   */
  presentMs: 1400, goneMs: 1700, reducedGoneMs: 1600,
  /** Harness: how often the tip is read while it leaves. */
  pollMs: 10,
  /** Test reading of "just above": the tip's bottom edge within this many px above the point (rendered rows). */
  abovePx: 48, slackPx: 2,
})
/**
 * MOTION: transition animations (the owner's requirements of 2026-12-06, relayed by the lead, feature 3): CSS only, shared
 * classes in the tab's one style element; tokens enter 160 ms ease-out, exit 100 ms ease-in, move 160 ms ease-out, change
 * (recolor and controls' colour / state) 120 ms; none animate under prefers-reduced-motion: reduce. Motion classes are
 * transient (removed when the animation ends).
 */
export const MOTION = Object.freeze({
  styleId: 'fishball-taskboard-style',
  /** DISCLOSE (the owner's requirements of 2026-12-06, relayed by the lead, change A): expand and collapse join the shared classes. */
  cls: Object.freeze({ enter: 'fb-tb-enter', exit: 'fb-tb-exit', move: 'fb-tb-move', recolor: 'fb-tb-recolor', expand: 'fb-tb-expand', collapse: 'fb-tb-collapse' }),
  token: Object.freeze({
    enter: Object.freeze({ ms: 160, easing: 'ease-out' }), exit: Object.freeze({ ms: 100, easing: 'ease-in' }),
    move: Object.freeze({ ms: 160, easing: 'ease-out' }), recolor: Object.freeze({ ms: 120 }),
    /** DISCLOSE: the named animations of the disclosures: expand with the enter token, collapse with the exit token. */
    expand: Object.freeze({ ms: 160, easing: 'ease-out', animation: 'fb-tb-expand' }), collapse: Object.freeze({ ms: 100, easing: 'ease-in', animation: 'fb-tb-collapse' }),
  }),
  controlMs: 120,
  /** Home's own controls whose colour / state changes transition (test reading: a pulse numeral and a row title). */
  controls: Object.freeze(['[data-fishball-pulse]', '[data-fishball-home-row] [data-fishball-quote]']),
  reduce: Object.freeze({ pattern: /prefers-reduced-motion\s*:\s*reduce/, feature: Object.freeze({ name: 'prefers-reduced-motion', value: 'reduce' }) }),
  /** Harness only: how long the scripted page may take to add a transient class (the longest token plus slack). */
  settleMs: 400,
})
/**
 * DISCLOSE: collapse / expand motion (the owner's requirements of 2026-12-06, relayed by the lead, change A). A Project's
 * status section (toggle or summary count button; its list region div#<aria-controls>), a condensed task's details
 * ([data-fishball-task-details]) and the directory's "…" list (ul#<aria-controls>) open wearing fb-tb-expand (grow from
 * height 0, opacity 0) — sections drawn open on first draw wear no motion class — and close with aria-expanded false at once
 * while the region keeps its content wearing fb-tb-collapse (shrink to height 0, opacity 0) for the exit; then the section
 * region is hidden and empty (still present: aria-controls names it), the details region removed, the list hidden. Under
 * reduced motion they close at once. Home's zone expand / × redraw the zones wearing fb-tb-enter.
 */
export const DISCLOSE = Object.freeze({
  hook: Object.freeze({ details: 'data-fishball-task-details', controls: 'aria-controls', expanded: 'aria-expanded', hidden: 'hidden', id: 'id', count: 'data-fishball-count' }),
  /**
   * Test reading of "from / to height 0 and opacity 0" on the rendered region: its box height (px) and opacity within these
   * at the animation's start (expand) and at `endFraction` of its duration (collapse; harness: the last frame before it ends).
   */
  keyframe: Object.freeze({ px: 1, opacity: 0.05, endFraction: 0.999 }),
})
/**
 * R3: the independent review's regressions (relayed by the lead, 2026-12-06), from C §4 and the owner's requirements:
 * - P1-4: a remounted tab draws only what its own subscription or its own read says; a GET naming another manager, or
 *   503 `board-unavailable` (C §4 routes), shows no board; `nextManager` is test data (a later manager's session);
 * - P3: Reopen's instruction is one line of 1–500 code points after trimming (C §3.1, OWNER.instructionChars); an
 *   astral symbol is one code point and two UTF-16 units (test data); the browser's own input rules (harness model of the
 *   HTML standard): `maxlength` counts UTF-16 code units and a type=text value drops line breaks.
 */
export const R3 = Object.freeze({
  nextManager: 'session-fbtest-r3-next-manager',
  unavailable: Object.freeze({ status: 503, json: Object.freeze({ ok: false, code: 'board-unavailable' }) }),
  instructionMax: 500,
  astral: '🐟',
  lineBreaks: /[\r\n]/g,
  textInput: 'text',
  /**
   * P2 updater (the owner's decision of 2026-12-06, relayed by the lead): the auto-update model's privacy note adds the
   * bound procedure step to the list of what is sent, in these words, verbatim.
   */
  stepDisclosure: Object.freeze({ en: 'and the procedure step (id and name) each task is bound to', zh: '以及每个任务绑定的流程步骤（编号和名称）' }),
})
/**
 * BAR: the stacked status bar inside Project pages (the owner's requirements of 2026-12-06, relayed by the lead, change B;
 * supersedes HOME Q1 for Project pages, Home keeps none): in the Project summary between the scope line and the counts,
 * div[data-fishball-status-bar] role group "Open tasks by status", one segment per open status with a non-zero subtree count
 * in `order` (data-fishball-segment, data-count), widths proportional to the counts, no percentage. A segment is a native
 * disclosure button (aria-expanded, aria-controls) named like the count legend when the Project has direct tasks in that
 * status, else a span role img with the same name. Segments resize over the move token (160 ms ease-out); none under
 * reduced motion.
 */
export const BAR = Object.freeze({
  hook: Object.freeze({ bar: 'data-fishball-status-bar', segment: 'data-fishball-segment', count: 'data-count', legend: 'data-fishball-count', expanded: 'aria-expanded', controls: 'aria-controls', label: 'aria-label', role: 'role' }),
  role: Object.freeze({ bar: 'group', still: 'img' }),
  label: 'Open tasks by status',
  order: Object.freeze(['in_progress', 'blocked', 'awaiting_review', 'watching', 'todo']),
  statusLabel: Object.freeze({ in_progress: 'In progress', blocked: 'Blocked', awaiting_review: 'Awaiting review', watching: 'Watching', todo: 'To do' }),
  /** The count legend's name of a status, which a segment shares. */
  name: (status, n) => BAR.statusLabel[status] + ' (' + n + ')',
  percent: /\d\s*%/,
  transition: Object.freeze({ ms: 160, easing: 'ease-out', property: /^(all|width|inline-size|flex|flex-grow|flex-basis|min-width|max-width)$/ }),
  /** Test reading of "proportional": each segment's rendered px per counted task within this fraction of the bar's mean. */
  perTaskTolerance: 0.1,
})
