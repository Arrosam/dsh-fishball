/** Native modules serves classic script registrations, not raw ESM exports. */
window.__ModuleLoader__.load({
  id: 'fishball-page',
  factory(require) {
    const React = require('react')
    const h = React.createElement
    const { Button, Tooltip, StateDot, IconSettingsOutlineRegular, IconRefreshOutlineRegular, IconTriangleRightFillRegular, IconArchiveOutlineRegular, IconSearchOutlineRegular, MarkdownText, DisclosureRow } = require('@deepseek-ai/dsh-client-ui-primitives')
    const PAGE = Object.freeze({
      name: 'fishball-page', route: 'api/fishball/session', read: 'GET', ensure: 'POST',
      requestFailed: 'FISHBALL_SESSION_REQUEST_FAILED', invalidSession: 'FISHBALL_SESSION_INVALID',
      priority: -1,
      // `root` and `brandControl` are this package's own; fishball-ui restates them (client.js
      // kit.pageRoot, client.brand.js BRAND.controlAttribute) and the root `tests/client-constants-parity.test.mjs`
      // checks the copies.
      root: 'data-fishball-page', ready: 'data-fishball-session',
      /** Root attribute while the approved view is main (not an approved task session, U13). */
      mainView: 'data-fishball-main-view',
      /** Root attribute while the approved view is a Project conversation (PS1/CUI2). */
      projectView: 'data-fishball-project-view',
      /** The client service through which the task board asks the page to show a verified task/Project target (U13/PS1). */
      service: 'fishballPageView',
      view: Object.freeze({ main: 'main', task: 'task', project: 'project', none: 'none' }),
      /** The session route's optional conversation query (core src/session/route.js SESSION_ROUTE.sessionQuery). */
      sessionQuery: 'sessionId',
      reveal: 'data-fishball-reveal', navigation: 'navigation', restored: Object.freeze(['reload', 'back_forward']),
      hidden: 'data-fishball-hidden', label: 'aria-label',
      /**
       * Only the wide button contains the name slot; the mark alone also occurs in the rail toggle.
       * The brand chunk sets this attribute only while it owns the button's activation listeners.
       */
      brandControl: 'data-fishball-logo-control',
      brandName: '[data-slot="sidebar.brand.name"]',
      buttonTag: 'button',
      settingsSlot: 'settings.launcher', settingsButton: 'fishball-settings-launcher',
      // DSH's design-system Button for every page control (B4). The one exception is the Project
      // sessions list's rows (SIDEBAR), native buttons drawn as fishball-ui's target rows beside them.
      button: Object.freeze({ size: 'sm', variant: 'ghost' }),
      /**
       * UI-POLISH-F (the user: "我更乐意看到是按钮的图标"): the controls are DSH's own icons with the
       * name as aria-label and DSH's Tooltip, as DSH's collapsed sidebar rail draws its Settings
       * trigger. Settings and Retry use DSH's glyphs for the same destinations, exported by the
       * primitives in 0.2.1-rc.5 and 0.2.2-rc.1; the main session row draws the main session's appearance tile.
       * 16px in the wide column, 18px in the rail and bar, as DSH's own panel rows size theirs
       * (dsh-client-ui-sidebar).
       */
      icon: Object.freeze({ wide: 16, rail: 18 }),
      // The rail's tooltips open to its right, as DSH's own rail rows do; in the bottom bar, above it.
      // A wide session row already shows its name, so its tooltip waits (`row`) and does not flash along a moving pointer or arrow key.
      tooltip: Object.freeze({ rail: Object.freeze({ side: 'right', portal: true }), bar: Object.freeze({ side: 'top', portal: true }), row: Object.freeze({ delayMs: 500, focusDelayMs: 500 }) }),
      navKind: 'data-fishball-nav', statusKind: 'data-fishball-nav-status',
      /**
       * Narrow windows (PLAN-MULTI §6.4, the user: the bottom row "实际上就是侧边栏，只是被重度修改了
       * 样式"): DSH's real sidebar is restyled into a fixed 44px bar on the window's bottom edge, and
       * the conversation is lifted by that height (DSH's composer stats row reaches the edge there).
       * 480px is the narrow breakpoint DSH's chat CSS uses (dsh-client-ui-chat, both SDKs); 44px is
       * DSH's 36px rail rows plus 4px padding each side. The row overflows by horizontal scroll (the
       * user: no More menu). `sheetGutterPx`: an expanded sidebar leaves this much of the
       * conversation visible, as rc.1's drawer does (dsh-client-ui-layout `viewport - 48`). Windows
       * titlebar mode supplies caption controls instead of a collapsed rail on both SDKs.
       */
      hasSupport: 'selector(:has(a))',
      narrow: Object.freeze({ query: '(max-width: 480px)', clearancePx: 44, sheetGutterPx: 48, layer: 25, instant: 'data-fishball-narrow-instant', settleFrames: 2 }),
      css: Object.freeze({ iconButton: 'fishball-page-icon-button', rail: 'fishball-page-rail-button', status: 'fishball-page-status', row: 'fishball-page-row', hidden: 'fishball-page-visually-hidden', reopenError: 'fishball-page-reopen-error' }),
      // The active-locale prefix that selects TEXT.zh; every other language reads TEXT.en.
      chinese: 'zh',
      main: '[data-slot="main.conversation"]',
      /**
       * DSH's stable hooks for the restyle (both SDKs), never its hashed class names: the layout
       * frame is the parent of its `data-shell-bottom` seat and carries `data-sidebar-collapsed` /
       * `data-sidebar-drawer` (dsh-client-ui-layout AppFrame); the sidebar's root is the one child of
       * its slot anchor; its regions are the parents of their slot anchors (dsh-client-ui-sidebar).
       * rc.1 keeps rendering wide controls inside its closed, inert drawer. The bar borrows that
       * column only while mountDrawerBar can make it interactive; the opener itself is untouched.
       */
      hook: Object.freeze({
        frame: ':has(>[data-shell-bottom])', drawer: '[data-sidebar-drawer]', collapsed: '[data-sidebar-collapsed]',
        column: '>:has(>[data-slot="sidebar"])',
        sidebar: '[data-slot="sidebar"]>*', workspaces: ':has(>[data-slot="sidebar.workspaces"])',
        foot: ':has([data-slot="sidebar.settings"])', regions: ':has(>[data-slot="sidebar.footer.action"]),:has(>[data-slot="sidebar.settings"])',
        /** The foot's actions region (`sidebar.footer.action`), above its Settings seat. */
        footActions: ':has(>[data-slot="sidebar.footer.action"])',
        /** DSH's scroll region above the foot: the panels and the section list (fishball-ui's DSH targets). */
        upper: ':has([data-slot="sidebar.workspaces"])',
        handle: '[data-side="sidebar"]', mask: '[data-sidebar-mask]', instant: '[data-sidebar-instant]', windows: '[data-windows-titlebar]', centre: ':has([data-slot="main"])', rightbar: '[data-rightbar-col]',
      }),
      // Window focus re-reads the manager (GET only, never ensure); see refresh.
      reread: 'focus',
    })
    /**
     * U13a — the owner's first formal message in a closed task's session view. The page intercepts DSH's
     * composer send in the capture phase (DSH offers no public pre-send hook, as with the ask deck) and
     * hands the message to the task board's formal reopen route; DSH's native send must not also reach an
     * archived/reopened task session. The composer selectors restate asks-resources ASKS_UI.composer (DSH
     * dsh-client-ui-conversation InputBar/keymap), because this classic module loads no fishball-ui chunk.
     */
    const REOPEN = Object.freeze({
      slot: 'conversation.input.dock', id: 'fishball-page-task-reopen', order: 0,
      route: '/api/fishball-taskboard/reopen-message', method: 'POST', headers: Object.freeze({ 'content-type': 'application/json' }),
      /** The board's `reason` when the Session's turn from before the close has not ended (core TASK_SESSIONS.reopenError). */
      stillRunning: 'task-reopen-still-running',
      httpOk: 200, hook: 'data-fishball-reopen-error', keySeparator: '\u0000', imeKeyCode: 229,
      fallbackIdPrefix: 'submission-', fallbackRadix: 36, fallbackSlice: 2,
      pendingPrefix: 'fishball-page:reopen-pending:',
      phase: Object.freeze({ editable: Object.freeze(['plain', 'claimed']) }),
      composer: Object.freeze({
        card: '[data-composer-card]', editor: '[data-composer-input]', send: Object.freeze({ button: 'button', mark: 'aria-busy' }),
        locked: 'aria-disabled', lockedValue: 'true', menuPick: '[data-trigger-menu] [role="listbox"][aria-activedescendant]',
        composing: 'data-composer-composing', imeGraceMs: 10, enter: 'Enter', altGraph: 'AltGraph', keydown: 'keydown',
        click: 'click', compositionEnd: 'compositionend',
      }),
    })
    /**
     * The non-secret continuation PG-ORIGIN carries across native admission in the fragment
     * (dsh-instance's admission route, child-row.js with its constants.js TICKET.fragment; keep them
     * in step). Any other name or value is ignored, never acted on.
     */
    const SETTINGS_VIEW = 'settings'
    const CONTINUATION = Object.freeze({
      view: Object.freeze({ name: 'view', settings: SETTINGS_VIEW, values: Object.freeze([SETTINGS_VIEW]) }),
      lang: Object.freeze({ name: 'lang', values: Object.freeze(['zh', 'en']), settingsNamespace: 'locale' }),
      query: '?',
      separator: '&',
      changed: 'hashchange',
    })
    /**
     * LITE shortcut policy (v2-final-scope §4.3, the user's rule "全部设置到一个非常复杂的键位作为临时解决方案").
     * Every editable command that leaves the Fishball page, opens the sidebar navigation or
     * creates/opens/switches/archives a session gets its own very complex binding in the child's
     * own origin storage (`dsh.keybindings.v1`, isolated by PG-ORIGIN). Native validation rejects
     * one binding on two commands, so each command has a distinct key. IDs: ui-workspace and
     * ui-layout in 0.2.1-rc.5 and 0.2.2-rc.1. settings.open/shortcuts.open are allowed native
     * destinations and stay unchanged (LITE-EP-07).
     */
    const SHORTCUTS = Object.freeze({
      modifiers: Object.freeze(['control', 'alt', 'shift', 'meta']),
      remap: Object.freeze([
        Object.freeze({ id: 'session.new', code: 'F13' }),
        Object.freeze({ id: 'session.search', code: 'F14' }),
        Object.freeze({ id: 'session.fork', code: 'F15' }),
        Object.freeze({ id: 'session.archive', code: 'F16' }),
        Object.freeze({ id: 'workspace.add', code: 'F17' }),
        Object.freeze({ id: 'session.rename', code: 'F18' }),
        // MULTI-3: `sidebar.left.toggle` is no longer remapped: the sidebar is Fishball's target list
        // now (PLAN-MULTI §6.1), and its native toggle and shortcut open it.
      ]),
      edit: 'set',
      config: Object.freeze({ loading: 'loading', unreadable: 'unreadable' }),
      result: Object.freeze({ saved: 'saved', stale: 'stale', notReady: 'not-ready' }),
      // Gesture flags in the normalized binding's modifier vocabulary.
      gesture: Object.freeze({ control: 'ctrlKey', alt: 'altKey', shift: 'shiftKey', meta: 'metaKey' }),
      keydown: 'keydown',
    })
    /**
     * Native localized accessibility labels of launchers that leave the Fishball session, grouped
     * by the element they label, by SDK dictionary namespace (same keys in 0.2.1-rc.5 and
     * 0.2.2-rc.1). Matched exactly, never as an English substring, because dictionaries can
     * arrive late and follow the active language.
     */
    const LABELS = Object.freeze([
      Object.freeze({ selector: 'button', keys: Object.freeze([
        Object.freeze({ namespace: 'sidebar', key: 'session.new.label' }),
        // The reply's branch action: forkAt -> uiWorkspace.openSession.
        Object.freeze({ namespace: 'chat', key: 'message.branch' }),
        // The empty-session hero chip; its picker slot is shadowed (SHADOWED_SLOTS), and the chip is hidden.
        Object.freeze({ namespace: 'conversation', key: 'hero.chooseWorkspace' }),
      ]) }),
      // The conversation's top navigation, hidden whole; see mountRemovals.
      Object.freeze({ selector: 'nav[aria-label]', keys: Object.freeze([
        Object.freeze({ namespace: 'conversation', key: 'session.hierarchy' }),
      ]) }),
    ])
    /**
     * Slots shadowed by an empty occupant (A-lite §11.3, first-choice mechanism):
     * - the empty-session hero's workspace picker. Picking a workspace connects or creates another
     *   blank session and opens it (ui-workspace connectBlank -> replaceMain); the menu is portalled
     *   to the body, so hiding its wrapper would not hide it. Both the chip and the inert composer's
     *   "choose workspace" trigger only open this slot, so with the shadow neither can leave the session;
     * - MULTI-3: the sidebar's workspace/session browser (`sidebar.workspaces`). fishball-ui's target
     *   list takes the slot at a stronger priority; this shadow keeps it fail-closed (never the
     *   native browser) while fishball-ui's part is absent or unloads (PLAN-MULTI §6.1). It is
     *   registered before anything else, so it is the last thing released.
     */
    const SHADOWED_SLOTS = Object.freeze(['sidebar.workspaces', 'conversation.hero.workspace'])
    /** The page controls' `data-fishball-nav` hooks. */
    const NAV = Object.freeze({ settings: 'settings', fishball: 'fishball', retry: 'retry' })
    /** Gate states: pending waits for real native events, never for a timer. */
    const GATE = Object.freeze({ pending: 'pending', protected: 'protected', failed: 'failed' })
    /**
     * The navigation status kinds (`data-fishball-nav-status`), the DSH StateDot each shows and
     * whether Retry stands beside it. `starting`: the page's first session lookup has not answered
     * yet (the user, 2026-11-28: after "Start using Fishball" the page flashed "unavailable" with
     * Retry while that lookup's POST was still creating the session), so nothing has failed.
     */
    const NAV_STATUS = Object.freeze({
      starting: Object.freeze({ kind: 'starting', dot: 'ongoing', retry: false }),
      unavailable: Object.freeze({ kind: 'unavailable', dot: 'error', retry: true }),
      failed: Object.freeze({ kind: 'failed', dot: 'error', retry: true }),
      pending: Object.freeze({ kind: 'pending', dot: 'ongoing', retry: true }),
    })
    /** The main session row's status parts: the status and its Retry, which enter and leave together. */
    const STATUS_PARTS = `[${PAGE.statusKind}],[${PAGE.navKind}="${NAV.retry}"]`
    /**
     * The sidebar's "Project sessions" list (docs/design/sidebar-project-sessions, approved by the
     * owner 2026-12-20): the main session, always first and above the heading (its row is named "Everything",
     * the owner, 2026-12-25), then every active Project by its
     * last message, newest first. It replaces the "Fishball" entry beside Settings; its first row
     * takes over that return to main with the status and Retry. The list is that entry's successor
     * in DSH's own `sidebar.footer.action` list, so it shares the foot with Settings: the owner's
     * layout (2026-12-20) gives the list and Settings together a fixed `lowerShare` of the sidebar,
     * the foot, and leaves the rest (panels and fishball-ui's DSH targets, which keeps
     * `sidebar.workspaces` to itself) to the native scroll region above it. Each half scrolls on its
     * own. The list is the page's alone, independent of fishball-ui's targets part.
     */
    const SIDEBAR = Object.freeze({
      slot: 'sidebar.footer.action', id: 'fishball-page.sessions',
      /**
       * The foot's share of the sidebar's height while it holds the list (owner, 2026-12-20: the
       * Project sessions with Settings take a fixed half). A percentage of the sidebar root's
       * content box, whose height DSH fixes (`height:100%`); its equal top and bottom padding keep
       * the split at the half.
       */
      lowerShare: '50%',
      /**
       * On fishball-ui's DSH targets while they are one line (client.strip.js TARGETS_UI `folded`, restated): the half
       * above then keeps only its content's height, at most its old share, and the foot takes the rest (owner, 2026-12-25).
       */
      targetsFolded: '[data-fishball-targets-folded]',
      /**
       * The Project records: fishball-taskboard's topic (src/constants/host.js NAMESPACE) on the one
       * page stream fishball-ui provides (client.js PAGE_STREAM.client), and the frame's `projects`
       * field (taskboard index.js FRAME_FIELDS), restated: this classic module imports nothing. Read
       * here, so the list never needs the board open.
       */
      pageStream: 'fishballPageStream', topic: 'fishball-taskboard', projects: 'projects',
      /** The task board's client service that opens a Project's page on main's board and puts that board back at its top (taskboard client.resources.js BOARD.service), restated. */
      boardView: 'fishballTaskboardView',
      /**
       * Fishball's cards: core's topic on the same stream (fishball-shared SEAM_PAGE_STREAM.topic.asks) with every
       * issuer's open cards, each listing only its still pending questions (core src/asks/questions.js `list`,
       * CARD_STATE.open, QUESTION_CARD.kind), restated.
       */
      asks: Object.freeze({ topic: 'asks', open: 'open', question: 'question' }),
      /** Taskboard's Project session states (src/constants/projects.js PROJECT.session.status). */
      status: Object.freeze({ active: 'active', starting: 'starting', startFailed: 'start-failed' }),
      /**
       * Core's last-message-time projection (src/session/activity.js SESSION_ACTIVITY.key), read
       * from DSH's session list (`projectionsBySession`: only it carries each read's state). `loaded`:
       * the states of a finished read (DSH's SessionProjectionSnapshot), after which a session still
       * without a value has no message. A failed read is not asked again here: a read that keeps
       * failing would otherwise loop with the list change it publishes; DSH reads again on reconnect.
       */
      activityKey: 'fishballLastMessageAt',
      /** Core's reply-outcome projection beside it (REPLY_FAILED.key): true while the latest decided reply failed. */
      failedKey: 'fishballReplyFailed',
      loaded: Object.freeze(['ready', 'error', 'migration-required']),
      /** The states of a projection no read has asked for yet (none, or seeded by DSH's live frames only). */
      unread: Object.freeze([undefined, 'idle']),
      /** Row kinds and states (`data-fishball-session-kind`, `data-fishball-session-state`). */
      kind: Object.freeze({ main: 'main', project: 'project' }),
      unavailable: 'unavailable',
      /** A row's accessible name and tooltip (labelOf): its full path, then its state word and lights. */
      nameJoin: ' · ',
      /** The separator of a Project's path (taskboard PROJECT.separator), never part of a name. */
      pathJoin: '/',
      /**
       * Unicode's first-strong isolate around each Project name in that text, so a name with its own direction
       * marks (U+202E) turns nothing outside it; isolates inside a name could end ours early, so they are dropped.
       */
      isolate: Object.freeze({ open: '\u2068', close: '\u2069', inner: /[\u2066-\u2069]/g }),
      /** Calendar days back that still show a weekday; older times show a date (the design's 周四). */
      weekdayDays: 6,
      /** The Intl date formats of a row's time (activityLabel). */
      format: Object.freeze({
        clock: Object.freeze({ hour: '2-digit', minute: '2-digit', hourCycle: 'h23' }),
        weekday: Object.freeze({ weekday: 'short' }),
        date: Object.freeze({ month: 'numeric', day: 'numeric' }),
        fullDate: Object.freeze({ year: 'numeric', month: 'numeric', day: 'numeric' }),
      }),
      css: Object.freeze({
        root: 'fishball-sessions', head: 'fishball-sessions-head', main: 'fishball-sessions-main', list: 'fishball-sessions-list',
        row: 'fishball-session', icon: 'fishball-session-icon', name: 'fishball-session-name', meta: 'fishball-session-meta',
        empty: 'fishball-sessions-empty', search: 'fishball-sessions-search',
        // The tree (TREE).
        treeRow: 'fishball-tree-row', lines: 'fishball-tree-lines', line: 'fishball-tree-line', hook: 'fishball-tree-hook',
        lane: 'fishball-tree-lane', twistie: 'fishball-tree-twistie', seat: 'fishball-tree-seat', face: 'fishball-tree-face',
        activity: 'fishball-tree-activity', light: 'fishball-tree-light', held: 'fishball-tree-held', heldLights: 'fishball-tree-held-lights', heldLight: 'fishball-tree-held-light', heldRun: 'fishball-tree-held-run',
        heldCount: 'fishball-tree-held-count', badge: 'fishball-tree-badge',
      }),
      hook: Object.freeze({
        root: 'data-fishball-sessions', kind: 'data-fishball-session-kind', session: 'data-fishball-session', project: 'data-fishball-project',
        state: 'data-fishball-session-state', time: 'data-fishball-session-time', empty: 'data-fishball-sessions-empty',
        // The tree (TREE).
        step: 'data-fishball-tree-step', level: 'data-fishball-session-level', signal: 'data-fishball-session-signal',
        lane: 'data-fishball-session-lane', unread: 'data-fishball-session-unread', twistie: 'data-fishball-twistie',
        held: 'data-fishball-session-held', heldLight: 'data-fishball-held-light', heldRunning: 'data-fishball-held-running',
        heldCount: 'data-fishball-held-count', currentInside: 'data-fishball-current-inside', lines: 'data-fishball-tree-lines',
        line: 'data-fishball-tree-line', hookLine: 'data-fishball-tree-hook', icon: 'data-fishball-session-icon',
        preset: 'data-fishball-preset', badge: 'data-fishball-session-badge', seatBadge: 'data-fishball-seat-badge', dotState: 'data-state',
      }),
      view: Object.freeze({ list: 'list', rail: 'rail' }),
      /** A time that is a visible descendant's message (an expanded row's branch time), not the row's own. */
      inherited: 'inherited',
      twistie: Object.freeze({ open: 'open', closed: 'closed', none: 'none' }),
      /** The four icon looks (iconLookOf): a drawn glyph and/or a palette colour over the built-in glyph. */
      icon: Object.freeze({ drawnColor: 'drawn-color', drawn: 'drawn', color: 'color', preset: 'preset' }),
    })
    /**
     * The sidebar's Project tree, scheme 2 "hanging lines" (docs/design/sidebar-project-tree-v2, approved
     * by the owner 2026-12-21; its README is the rule book this follows): the Project sessions list drawn as
     * a tree in place, every child hung from its parent's triangle by one neutral line, each session's own
     * state in one leading column, and siblings ordered by their whole branch's last message.
     */
    const TREE = Object.freeze({
      /** The forest's root key: Home (`parent_project_id` null) and Default's children share the first level. */
      home: '',
      /**
       * Indent: one step for every level on screen, as wide as the budget allows for the deepest visible
       * level (12px down to four levels, then 9, 7, 6, 5 and from nine levels on 4px), so the deepest name
       * never gives up more than the budget whatever the depth.
       */
      indentBudgetPx: 36, stepMaxPx: 12, stepMinPx: 4,
      /**
       * Row geometry, px: start padding, the state lane (the same column at every level), the triangle
       * column and its gap; the triangle at DSH's workspace-tree size, its visible edge, and where a parent's
       * line drops under it (a hook ends 1px short of a triangle, so a 5px step still leaves a 4px corner).
       * Rows keep the list's 36px height and 2px gap: the lines run through the gap and join.
       */
      padPx: 4, lanePx: 12, twistiePx: 10, twistieGapPx: 2, triPx: 14, triEdgePx: 3, dropInsetPx: 3,
      rowPx: 36, gapPx: 2, elbowRadiusPx: 6, elbowEndGapPx: 2, hookShortPx: 1,
      /** Icon seat: a palette tile, or a bare glyph centred in it; the rail's are larger, as its other icons. */
      seatPx: 20, glyphPx: 16, railSeatPx: 24, railGlyphPx: 18, seatGapPx: 8,
      /**
       * The main session's wide row (the owner, 2026-12-25): taller than a Project's, with a larger tile and name.
       * The tile starts `seatShiftPx` before the Projects' icon column, so that all the names start at one x; `edgePx` is above the row and between it
       * and the line under it, `belowPx` between that line and what follows. The rail keeps its icon sizes.
       */
      main: Object.freeze({ rowPx: 44, seatPx: 26, seatShiftPx: 5, seatGapPx: 7, namePx: 15, edgePx: 6, belowPx: 4 }),
      /** The spinner a folded row shows for a hidden running session. */
      heldSpinPx: 12,
      /** A session counts as active for this long after its last message (owner, 2026-12-21). */
      activeWindowMs: 24 * 60 * 60 * 1000,
      /** A changed icon fades in (the design's redraw). */
      iconFadeMs: 180,
      /** Hover: this share of main's theme colour mixed into the row's own background (no second layer). */
      hoverMixPercent: 30,
      /**
       * How far a Custom colour may push that hover fill (hoverTintOf): every light's `outline` ink keeps `contrast`
       * with it, a little over WCAG's 3:1 for 8-bit rounding. `row` is the row fill nearest to the inks, the current
       * row's as DSH 0.3.0-rc.2 paints it (`--dsw-alias-interactive-bg-active` over the sidebar); a colour that goes too
       * far moves `toward` white or black by `step` until it fits. The presets already fit, so their hover is unchanged.
       */
      hoverLimit: Object.freeze({
        contrast: 3.05, step: 0.02, whole: 100, outline: Object.freeze(['running', 'failed', 'edge', 'unread']),
        light: Object.freeze({ row: '#e3e5e8', toward: '#ffffff', ink: 'ink' }), dark: Object.freeze({ row: '#3b3b3c', toward: '#000000', ink: 'inkDark' }),
      }),
      /** DSH StateDot states, one per session signal: a light's `data-state` and the tone of a folded row's count. */
      signal: Object.freeze({ waiting: 'warning', running: 'ongoing', unread: 'done', failed: 'error' }),
      /**
       * A session's own light (docs/design/sidebar-status-lights): `order` is the owner's priority, only the first
       * true fact is drawn, in one 12px slot. Each has its own shape, so none is told by colour alone; the inks keep
       * their contrast on every row fill (current, hovered) in both palettes. `cross` is the failed square's x.
       * `held`: the lights a folded row repeats for the sessions it hides, beside its spinner and count, which
       * already tell the others. `namesMax`: how many of those sessions' Projects a row's name lists.
       */
      light: Object.freeze({
        order: Object.freeze(['running', 'failed', 'waiting', 'unread']), held: Object.freeze(['failed', 'waiting']), namesMax: 3,
        px: 12, crossPx: 8, crossBox: '0 0 8 8', cross: 'M2 2l4 4m0-4L2 6', crossStroke: 1.6,
        var: (ink) => '--fishball-light-' + ink,
        ink: Object.freeze({ running: '#465264', failed: '#B51C36', cross: '#FFFFFF', waiting: '#FFCD32', edge: '#765000', unread: '#006F40' }),
        inkDark: Object.freeze({ running: '#D1D7E0', failed: '#FF858E', cross: '#360711', waiting: '#FFD455', edge: '#FFD455', unread: '#4DDF99' }),
      }),
      /** Which signal is most urgent in a branch (a folded row's count): what needs the owner first. */
      urgency: Object.freeze({ warning: 4, error: 3, done: 2 }),
      /** The kinds of DSH's own pending interactions that wait for the owner (DSH's session rows show only these). */
      waitingKinds: Object.freeze(['approval', 'plan-review', 'question']),
      /** The page's own hold (rule "上浮"): the native events that mark the pointer or the keyboard inside the list. */
      event: Object.freeze({ enter: 'pointerenter', leave: 'pointerleave', focusIn: 'focusin', focusOut: 'focusout', key: 'keydown' }),
      /** role=tree keys (the design's keyboard rules). */
      key: Object.freeze({ down: 'ArrowDown', up: 'ArrowUp', right: 'ArrowRight', left: 'ArrowLeft', home: 'Home', end: 'End', enter: 'Enter', space: ' ' }),
      role: Object.freeze({ tree: 'tree', item: 'treeitem' }),
      tabbable: 0, untabbable: -1,
      /** The list's custom properties: the hover tint (hoverTintOf), a row's own background, a row's content start, the line colour. */
      var: Object.freeze({ tint: '--fishball-row-tint', rowBg: '--fishball-row-bg', start: '--fishball-tree-start', line: '--fishball-tree-line' }),
      /** The rail badge's centre on the 24px seat, where the face is cut around the light's slot. */
      badgeCut: 'circle at 23px 2px,transparent 7.5px,#000 8px',
      /**
       * Narrow lists give up the time before the name (the 240px drawer): first on a folded row with the red or
       * yellow light of what it hides (also in the default 280px sidebar), then on any that shows what it hides.
       */
      narrow: Object.freeze({ lightsPx: 260, heldPx: 230, allPx: 200 }),
    })
    /** WCAG 2's relative luminance (sRGB channel weights and transfer curve) and contrast flare. */
    const WCAG = Object.freeze({ weights: Object.freeze([0.2126, 0.7152, 0.0722]), linearTo: 0.04045, linear: 12.92, offset: 0.055, gamma: 2.4, flare: 0.05, channelMax: 255 })
    /** The count of live page-copy substitutions (see mountLanguageSwaps). */
    const LANGUAGE_SWAPS = Object.freeze({ none: 0, step: 1 })
    /** DSH's turn group keeps Fishball's Markdown bubbles outside the process disclosure. */
    const MESSAGE = Object.freeze({
      tool: 'message_user', argument: 'message', meta: 'fishballMessage',
      kind: 'fishball-message', target: 'chat', groupTree: 'turn',
      visibility: Object.freeze({ visible: 'visible', hidden: 'hidden' }),
      event: Object.freeze({ direct: 'tool/call', program: 'tool/ptc-dispatch-start', result: 'tool/result',
        programResult: 'tool/ptc-dispatch', assistant: 'assistant/message', reply: 'plugin:fishball/direct-reply' }),
      directKey: seq => `reply:${seq}`, sendKey: seq => `send:${seq}`, final: 'data-fishball-final-step', cutoverVersion: 1,
      append: 'append', textBlock: 'text', paragraph: '\n\n', phase: Object.freeze({ legacy: 'legacy', sent: 'sent', direct: 'direct', unknown: 'unknown' }),
      role: Object.freeze({ start: 'start', update: 'update' }),
      unknownTool: 'UNKNOWN_TOOL', slot: 'conversation.chat.node', locale: 'chat',
      bubble: 'data-fishball-message', sent: 'data-fishball-sent', textInteractionSource: 'data-text-interaction-source',
      // After the call's own tool row: on a reloaded page that row also anchors at the `tool/call` seq
      // (no streamed delta is left), and a tie leaves the order to the engine. DSH places its own
      // synthetic rows the same way (ui-chat CHAT_SYNTHETIC_SEQ_OFFSETS, at most ±0.9).
      anchorOffset: 0.01,
      labels: Object.freeze({ copy: 'copy', copied: 'copied', code: 'codeBlock.title', wrap: 'codeBlock.wrap', unwrap: 'codeBlock.unwrap', footnotes: 'markdown.footnotes' }),
    })
    /**
     * The live-change spring (DESIGN.md §41.4): damped spring matching the ask deck's surface
     * float-in (client.asks-resources.js MOTION.surface). Shared by the bubble entrance (U02/U03,
     * outer bubble only so Markdown, selection and scroll anchoring stay untouched) and the page's
     * readiness, removal and drawer/sheet transitions (U04), and the main session row's status and language
     * substitutions (U05).
     */
    const SURFACE = Object.freeze({
      // Mirrors client.asks-resources.js MOTION.surface (this classic module cannot import fishball-ui chunks).
      ms: 420, zeta: 0.9, hz: 3.2, dyPx: 16, fadeForSeconds: 0.12,
      tickMs: 20, msPerSecond: 1000,
      minElapsedMs: 0, fullProgress: 1, fullOpacity: 1,
      reducedQuery: '(prefers-reduced-motion: reduce)', motionQuery: '(prefers-reduced-motion: no-preference)',
      // The float-in offset's unit; the fade is linear over fadeForSeconds, as the deck's float-in.
      transformUnit: 'px', fadeEasing: 'linear',
    })
    const BUBBLE_MOTION = Object.freeze({
      ...SURFACE,
      change: Object.freeze({ replace: 'replace', prepend: 'prepend', append: 'append' }),
      enteringAttr: 'data-fishball-entering',
      clearStyle: '',
    })
    /** SURFACE's float-in as Web Animation keyframes: the fade and the spring-eased rise. */
    const FLOAT_IN = Object.freeze({
      // The fade's length; an element still inside it has not really been seen yet.
      fadeMs: SURFACE.fadeForSeconds * SURFACE.msPerSecond,
      fade: Object.freeze([{ opacity: 0 }, { opacity: SURFACE.fullOpacity }]),
      rise: Object.freeze([{ transform: `translateY(${SURFACE.dyPx}${SURFACE.transformUnit})` }, { transform: `translateY(0${SURFACE.transformUnit})` }]),
    })
    // Classic page scripts cannot import fishball-shared/wake-source. Mirror only the v1
    // projection vocabulary and assembleWake's model-only context header (wake-queue/notices.js).
    const WAKE_INPUT = Object.freeze({
      source: 'fishball-wake', version: 1, kind: 'fishball-wake-input', groupTree: 'input',
      answer: 'card-answer', schedule: 'schedule', plugin: 'plugin', ordinary: 'ordinary', context: 'context',
      header: 'Fishball notice: the next item was recorded without waking you (no action is needed for it by itself):',
      beforeFirstSeq: -1, rangeLength: 2, blockSeparator: '',
      image: 'image', file: 'file', userContent: 'conversation.chat.user.content',
      scheduleLabel: 'message.trigger.schedule', pluginLabel: 'message.trigger.plugin',
      answerRow: 'data-fishball-answer', noticeBody: 'data-fishball-wake-text',
    })
    /**
     * One question between two Projects, one collapsed row in each conversation: the asking one from its tool result's
     * `meta` field, the asked one from the wake item that carries the same field. Restates fishball-taskboard's
     * src/constants/project-exchange.js EXCHANGE.meta and host.js ROUTE.projectExchange. `main`: Default Project, whose
     * session is main.
     */
    const EXCHANGE = Object.freeze({
      kind: 'fishball-project-exchange', meta: 'fishballExchange', main: 'p_default',
      route: id => `/api/fishball-taskboard/project-exchange?id=${encodeURIComponent(id)}`,
      // Main as one of the two, in both languages (owner, 2026-12-25: main itself is called Fishball).
      mainName: 'Fishball',
    })
    /**
     * The machine envelope at the end of a question-card answer (fishball-core src/asks/questions.js
     * replyText; the user, 2026-11-28: the chat must show the readable summary, Fishball still gets
     * {cards: [{cardId, answers}]}, or {cardId, answers} from older builds). This classic module can import no package module, so `separator` and `prefix`
     * restate their owner, core's `src/asks/constants.js` QUESTION_CARD.answerSummary.envelopeSeparator
     * and QUESTION_CARD.answerPrefix; the root `tests/client-constants-parity.test.mjs` checks they match. A DSH user-text rule (ui-conversation `userText`, both SDKs) gives the blank line
     * and the envelope an empty display, so the bubble shows only the summary while the message, its
     * copy action and the model keep the full text. The rule is client-wide (every conversation of
     * this child DSH) and sees only the text, so it hides only a trailing, parseable envelope:
     * anything else, the user's own words included, is drawn as typed.
     */
    const ANSWER_ENVELOPE = Object.freeze({
      id: 'fishball-page.answer-envelope', textNode: 'text', hiddenDisplay: '',
      separator: '\n\n', prefix: 'Fishball question card answer: ',
      // Before DSH's whitespace rules (trim 1000, collapse 1010), which can start on the same blank line.
      order: 500,
    })
    /** The seat DSH draws around one message Node (ChatNodeSeat's `data-chat-flow-kind`, both SDKs). */
    const MESSAGE_ROW = `[data-chat-flow-kind="${MESSAGE.kind}"]`
    const MESSAGE_BUBBLE = `[${MESSAGE.bubble}]`
    const OWNER = Object.freeze({
      source: 'user', definition: 'input-message', flowKey: 'data-chat-flow-key',
      row: '[data-chat-flow-kind="user"]', steering: '[data-chat-flow-kind="steering"]',
      bubble: '[data-message-bubble]', attachments: '[data-message-attachments]',
    })
    const OWNER_ROWS = `${OWNER.row},${OWNER.steering}`
    const OWNER_KEY = `${OWNER.definition.length}:${OWNER.definition}`
    // DSH can render a step as flat seats or inside a group with its own focusable header.
    // Fishball bubbles are turn-level siblings, never children of these process groups.
    const CHAT = Object.freeze({
      flowKind: 'data-chat-flow-kind', turnOf: 'data-chat-turn',
      process: '[data-chat-flow-kind="assistant-step"],[data-chat-flow-kind="tool-call"],[data-chat-flow-kind="turn-process"],[data-step-process],button[data-turn-process]',
      tail: '[data-chat-flow-kind="turn-tail"]',
      nodeKey: 'data-chat-node-key', tailActions: '[data-turn-tail] > [data-clock="end"]',
      railMark: 'nav button[data-index][aria-describedby]', railDescription: 'aria-describedby',
      preview: 'nav:has(button[data-index]) > [role="tooltip"]',
      hidden: 'hidden',
    })
    const HISTORY_PREVIEW = CHAT.preview
    const CHAT_RELEVANT = `${CHAT.process},${CHAT.tail},${CHAT.tailActions},${MESSAGE_ROW},${MESSAGE_BUBBLE},${CHAT.railMark},${HISTORY_PREVIEW},${OWNER_ROWS},${OWNER.bubble},${OWNER.attachments}`
    const CHAT_WATCHED = Object.freeze([CHAT.flowKind, OWNER.flowKey, CHAT.turnOf, CHAT.hidden, CHAT.nodeKey, CHAT.railDescription, PAGE.ready, PAGE.mainView, PAGE.projectView, MESSAGE.final, MESSAGE.sent])
    /**
     * The reply's avatar. The main conversation's is the main session's appearance tile (the chosen icon on the
     * theme colour's tile, docs/design/main-session-appearance), the same as the sidebar mark; task views keep
     * Fishball's fish, its body in the label colour and its eye in the theme colour. All are CSS masks or images
     * over data: URLs, which DSH's CSP admits for images (img-src data:, both SDKs); the mark is a pseudo-element
     * because the reply rows are native and the page only styles them.
     * `settings` is core's settings namespace (core's row id), read through DSH's own config form as core's settings
     * card writes it, so a saved choice reaches the page without a reload. The root page publishes the result:
     * `iconAttr` (the shown icon key), `themeVar` (the theme colour, which the task board's hover tint reads) and
     * `avatarVar` (each mode's tile, a data: URL) and `hoverVar` (each mode's tint of a hovered session row).
     */
    const AVATAR = Object.freeze({
      svg: (path, box, fill = '') => `<svg xmlns="http://www.w3.org/2000/svg" viewBox="0 0 ${box.width} ${box.height}"><path d="${path}"${fill && ` fill="${fill}"`}/></svg>`,
      url: (svg) => `url("data:image/svg+xml,${encodeURIComponent(svg)}")`,
      fish: Object.freeze({
        box: Object.freeze({ width: 24, height: 24 }),
        bodyColor: 'var(--dsw-alias-label-primary)',
      }),
      settings: 'fishball-core',
      iconAttr: 'data-fishball-main-icon',
      themeVar: '--fishball-theme',
      avatarVar: Object.freeze({ light: '--fishball-main-avatar-light', dark: '--fishball-main-avatar-dark' }),
      hoverVar: Object.freeze({ light: '--fishball-row-tint-light', dark: '--fishball-row-tint-dark' }),
      /** The sidebar's main row, naming the icon it shows. */
      navAttr: 'data-fishball-nav-icon',
      tile: 'fishball-page-appearance-tile',
      vars: Object.freeze({
        light: Object.freeze({ surface: '--fishball-page-appearance-light-surface', ink: '--fishball-page-appearance-light-ink' }),
        dark: Object.freeze({ surface: '--fishball-page-appearance-dark-surface', ink: '--fishball-page-appearance-dark-ink' }),
      }),
    })
    /**
     * PS1 Project conversation presentation (docs/design/project-session §4, CUI2). A Project
     * conversation reuses the main conversation's rows/bubbles/styles; only the avatar seat draws
     * the Project's built-in SVG icon and the sender name is the live Project name. This classic
     * module cannot import taskboard's PROJECT_ICONS (amenities/taskboard/src/constants/projects.js),
     * so the id list, SVG shapes and session prefix are restated here to match taskboard's
     * constants (the board owns Project records).
     * The page also never renders a user avatar or user name in any conversation (DSH already draws
     * owner rows bubble-only; no extra hiding CSS is added).
     */
    // Copied from fishball-ui's src/main-appearance.js by scripts/client-stamps.mjs: edit it there. It reads the
    // drawn-icon region below only inside its functions.
    // #region main-appearance
    /**
     * The main session's chosen icon and theme colour:
     * - `setting` / `field`: core's config field `appearance: {icon, color}`, both written in one save so the two never
     *   apply apart; `legacy`: the retired Logo setting (`brandStyle`), read only to show an unsaved owner's current
     *   look (its DeepSeek theme's blue becomes a Custom colour; its whale is gone);
     * - `icons`: the preset order; `drawing`: the icon key of main's latest valid drawing (set_project_icon), a
     *   candidate that never replaces a saved choice;
     * - `colors`: the presets; `magenta` is fishball-ui's BRAND.accent.fishball.color (the fish eye and the tag's
     *   hard shadow), not the count pill's darker #D40063; `hex`: what a Custom colour accepts, on the raw text;
     * - `scheme` / `mix`: a tile's surface and ink. The drawn-icon palette's four colours keep their own pairs
     *   (DRAWN_ICON.tones); every other colour is mixed into the mode's paper and text colour (the mockup's
     *   --paper / --ink and its 16% / 40% shares), so a very light or dark Custom colour still has a clear glyph;
     * - `tilePx`: the tile's side (the glyph is DRAWN_ICON.tile.glyph of it, the mockup's 16px on 24px);
     * - `glyphs`: each preset's shapes on the 24-unit grid, in the drawn icon's `{tag, attrs}` form (SVG names);
     *   an `accent` shape takes the accent as its fill (the fish's eye). Chat is outlined in the presets' weight
     *   so it stays readable at the sidebar's 16px.
     */
    const APPEARANCE_PAINT = Object.freeze({ ink: 'currentColor', none: 'none' })
    const appearanceFilled = (d) => Object.freeze({ tag: 'path', attrs: Object.freeze({ d, fill: APPEARANCE_PAINT.ink, stroke: APPEARANCE_PAINT.none }) })
    const MAIN_APPEARANCE = Object.freeze({
      setting: 'appearance',
      field: Object.freeze({ icon: 'icon', color: 'color' }),
      legacy: Object.freeze({ setting: 'brandStyle', deepseek: 'deepseek', deepseekColor: '#4D6BFE' }),
      icons: Object.freeze(['fishball', 'chat', 'folder', 'flag', 'rocket', 'book', 'wrench', 'flask']),
      defaultIcon: 'fishball',
      drawing: 'drawing',
      colors: Object.freeze({
        magenta: '#EC0A6E', coral: '#DE5946', amber: '#D78017', leaf: '#579538',
        mint: '#009579', blue: '#3974ED', violet: '#8756CB', slate: '#697991',
      }),
      defaultColor: 'magenta',
      custom: 'custom',
      hex: /^#(?:[0-9a-f]{3}|[0-9a-f]{6})$/i,
      /** A short hex's digit count (each digit doubles), the red, green and blue channels' order, and a channel's two digits in base 16. */
      shortHex: 3, channels: Object.freeze([0, 1, 2]), channelDigits: 2, radix: 16,
      scheme: Object.freeze({
        light: Object.freeze({ paper: '#ffffff', ink: '#1c2028' }),
        dark: Object.freeze({ paper: '#202226', ink: '#f2f4fa' }),
      }),
      mix: Object.freeze({ surface: 0.16, ink: 0.4 }),
      tilePx: 24,
      viewBox: Object.freeze([0, 0, 24, 24]),
      glyphs: Object.freeze({
        fishball: Object.freeze([
          appearanceFilled('M7.4 16.6 L7.4 9.9 L11.3 5.6 L18.4 5.6 L18.4 12.7 L14.1 16.6 Z M7.4 16.6 L2.6 21.4 L7.4 21.4 Z'),
          Object.freeze({ ...appearanceFilled('M14.6 7.4 h2 v2 h-2 Z'), accent: true }),
        ]),
        chat: Object.freeze([
          Object.freeze({ tag: 'path', attrs: Object.freeze({
            d: 'M6 4h12a3 3 0 0 1 3 3v7a3 3 0 0 1-3 3h-7l-6 4v-4.2A3 3 0 0 1 3 14V7a3 3 0 0 1 3-3Z',
            fill: APPEARANCE_PAINT.none, stroke: APPEARANCE_PAINT.ink, 'stroke-width': '2.4', 'stroke-linejoin': 'round',
          }) }),
          appearanceFilled('M7 9.5h2v2H7z M11 9.5h2v2h-2z M15 9.5h2v2h-2z'),
        ]),
        folder: Object.freeze([appearanceFilled('M3 6h6l2 2h10v10H3z')]),
        flag: Object.freeze([appearanceFilled('M5 3h2v18H5z M7.5 4h10l-2.2 3.5L17.5 11h-10z')]),
        rocket: Object.freeze([appearanceFilled('M12 2c2.8 2 4.2 5 4.2 8.2L19 13l-1.1 2.1-3.1-1H9.2l-3.1 1L5 13l2.8-2.8C7.8 7 9.2 4 12 2z M10.4 16h3.2l-.8 5h-1.6z')]),
        book: Object.freeze([appearanceFilled('M4 4h7v15H6a2 2 0 01-2-2z M13 4h7v13a2 2 0 01-2 2h-5z')]),
        wrench: Object.freeze([appearanceFilled('M14.5 3a5 5 0 00-4.9 6.3L3 15.9V21h5.1l6.6-6.6A5 5 0 0021 9.5l-2.8 2.8-2.7-.4-.4-2.7L17.9 6.4A5 5 0 0014.5 3z')]),
        flask: Object.freeze([appearanceFilled('M9 3h6v2h-1v4.2l4.2 7.4A2 2 0 0116.5 20h-9a2 2 0 01-1.7-3.4L10 9.2V5H9z M8.5 14h7l1.5 2.6a1 1 0 01-.9 1.4h-8.2a1 1 0 01-.9-1.4z')]),
      }),
    })
    /** Whether `text` is a Custom colour as typed: `#` and 3 or 6 hex digits, either case, nothing around it. */
    const isAppearanceHex = (text) => typeof text === 'string' && MAIN_APPEARANCE.hex.test(text)
    /** Whether `key` is one of `record`'s own names, as text: a list such as `['blue']` would be read as that name. */
    const appearanceNamed = (record, key) => typeof key === 'string' && Object.hasOwn(record, key)
    /** A colour token (a preset key or a Custom hex) as lowercase `#rrggbb`, or null for anything else. */
    function appearanceHexOf(color) {
      const hex = appearanceNamed(MAIN_APPEARANCE.colors, color) ? MAIN_APPEARANCE.colors[color] : isAppearanceHex(color) ? color : null
      if (hex === null) return null
      const digits = hex.slice(1).toLowerCase()
      return '#' + (digits.length === MAIN_APPEARANCE.shortHex ? [...digits].map((digit) => digit + digit).join('') : digits)
    }
    /** `a` mixed into `b` by `share` of `a`, channel by channel in sRGB (CSS color-mix in srgb); both `#rrggbb`. */
    function appearanceMix(a, b, share) {
      const channels = (hex) => MAIN_APPEARANCE.channels.map((index) => parseInt(hex.slice(1 + index * MAIN_APPEARANCE.channelDigits, 1 + (index + 1) * MAIN_APPEARANCE.channelDigits), MAIN_APPEARANCE.radix))
      const [from, to] = [channels(a), channels(b)]
      return '#' + from.map((value, index) => Math.round(value * share + to[index] * (1 - share))
        .toString(MAIN_APPEARANCE.radix).padStart(MAIN_APPEARANCE.channelDigits, '0')).join('')
    }
    /**
     * The chosen `{icon, color}` the settings card shows: core's stored `appearance` (`settings` is core's config
     * form value) field by field, else the owner's current look before this setting existed: main's drawing (`drawn`,
     * drawnIconOf's output, or null) with its palette colour, else the Logo setting's colour. A stored `drawing` stays
     * the choice while there is no drawing (only the look falls back, appearanceLookOf), so saving a colour then never
     * replaces it. Colour never follows the icon once one is stored.
     */
    function appearanceChoiceOf(settings, drawn) {
      const M = MAIN_APPEARANCE
      const stored = settings !== null && typeof settings === 'object' && settings[M.setting] !== null && typeof settings[M.setting] === 'object' ? settings[M.setting] : {}
      const icon = M.icons.includes(stored[M.field.icon]) || stored[M.field.icon] === M.drawing ? stored[M.field.icon] : drawn ? M.drawing : M.defaultIcon
      const color = appearanceHexOf(stored[M.field.color]) !== null ? stored[M.field.color]
        : appearanceNamed(M.colors, drawn?.color) ? drawn.color
          : settings?.[M.legacy.setting] === M.legacy.deepseek ? M.legacy.deepseekColor : M.defaultColor
      return Object.freeze({ icon, color })
    }
    /**
     * Whether main's drawing decides anything of `settings`' look: its icon is the drawing, or something is not saved, so
     * the drawing would give it (appearanceChoiceOf, asked with a drawing and without one).
     */
    function appearanceUsesDrawing(settings) {
      const withDrawing = appearanceChoiceOf(settings, { color: Object.keys(DRAWN_ICON.tones)[0] })
      return withDrawing.icon === MAIN_APPEARANCE.drawing || withDrawing.color !== appearanceChoiceOf(settings, null).color
    }
    /**
     * What a choice looks like: the icon shown (`drawing` only while a drawing exists), the accent (`#rrggbb`) and
     * the tile's surface and ink in each mode (MAIN_APPEARANCE `scheme` / `mix`, or the palette's own pair).
     */
    function appearanceLookOf(choice, drawn) {
      const M = MAIN_APPEARANCE
      const icon = choice.icon === M.drawing ? (drawn ? M.drawing : M.defaultIcon) : M.icons.includes(choice.icon) ? choice.icon : M.defaultIcon
      const accent = appearanceHexOf(choice.color) ?? appearanceHexOf(M.defaultColor)
      const tone = appearanceNamed(DRAWN_ICON.tones, choice.color) ? DRAWN_ICON.tones[choice.color] : null
      const pair = (scheme, at) => Object.freeze(tone ? { surface: tone[at.surface], ink: tone[at.ink] }
        : { surface: appearanceMix(accent, scheme.paper, M.mix.surface), ink: appearanceMix(accent, scheme.ink, M.mix.ink) })
      return Object.freeze({ icon, accent, light: pair(M.scheme.light, DRAWN_ICON.tone.light), dark: pair(M.scheme.dark, DRAWN_ICON.tone.dark) })
    }
    /** A look's glyph as `{viewBox, shapes}` (SVG attribute names): main's drawing, or the preset with the accent filled in. */
    function appearanceGlyphOf(look, drawn) {
      if (look.icon === MAIN_APPEARANCE.drawing && drawn) return Object.freeze({ viewBox: drawn.viewBox, shapes: drawn.shapes })
      const shapes = MAIN_APPEARANCE.glyphs[look.icon].map((shape) => (shape.accent ? { tag: shape.tag, attrs: { ...shape.attrs, fill: look.accent } } : shape))
      return Object.freeze({ viewBox: MAIN_APPEARANCE.viewBox, shapes })
    }
    /**
     * The tile's style rules: `.tileClass` paints `vars.surface` / `vars.ink` of the light mode, and DSH's dark
     * palette (DRAWN_ICON.dark) the dark pair; each tile sets the four variables (appearanceTileStyle).
     */
    function appearanceTileRules({ tileClass, vars }) {
      return [
        `.${tileClass}{display:inline-flex;align-items:center;justify-content:center;flex:none;border-radius:${DRAWN_ICON.tile.radiusCss};background:var(${vars.light.surface});color:var(${vars.light.ink})}`,
        `${DRAWN_ICON.dark} .${tileClass}{background:var(${vars.dark.surface});color:var(${vars.dark.ink})}`,
      ]
    }
    /** A tile's inline custom properties for `look` (the names in `vars`, as appearanceTileRules reads them). */
    const appearanceTileStyle = (look, vars) => ({
      [vars.light.surface]: look.light.surface, [vars.light.ink]: look.light.ink, [vars.dark.surface]: look.dark.surface, [vars.dark.ink]: look.dark.ink,
    })
    /** A glyph (`{viewBox, shapes}`) as a decorative React svg of `side` px, painted in its seat's colour (`h` is React.createElement; `rest` are the svg's own attributes). */
    const appearanceGlyphSvg = (h, glyph, side, rest) => h('svg', { width: side, height: side, viewBox: glyph.viewBox.join(' '), 'aria-hidden': 'true', focusable: 'false', ...rest },
      glyph.shapes.map(({ tag, attrs }, index) => h(tag, { key: index, ...Object.fromEntries(Object.entries(attrs).map(([name, value]) => [DRAWN_ICON.reactName[name] ?? name, value])) })))
    /**
     * The React tile: a `size` square (default MAIN_APPEARANCE.tilePx) in `tileClass` with the glyph at
     * DRAWN_ICON.tile.glyph of it in the tile's ink; `rest` are the tile's own attributes. Without a `look` (the
     * settings have not answered yet, appearanceSettings) it is an empty seat of the same size, so nothing moves later.
     */
    function appearanceTileView(h, { tileClass, vars }) {
      return function AppearanceTile({ look, drawn, size = MAIN_APPEARANCE.tilePx, style, ...rest }) {
        if (!look) return h('span', { style: { width: size, height: size } })
        return h('span', { className: tileClass, style: { width: size, height: size, ...appearanceTileStyle(look, vars), ...style }, ...rest },
          appearanceGlyphSvg(h, appearanceGlyphOf(look, drawn), size * DRAWN_ICON.tile.glyph))
      }
    }
    // #endregion main-appearance
    // #region appearance-settings
    /** DSH's ConfigFormSnapshot `status` before its first answer, and how long a look waits for its drawing. */
    const APPEARANCE_WAIT = Object.freeze({ formLoading: 'loading', drawingMs: 2000 })
    /**
     * Core's word in its strip `frame` for the board behind main's drawing (its MAIN_ICON.board): while one is `awaited`
     * (Fishball starts or stops) or `absent`, the frame's null is not "no drawing", so a reader keeps the drawing it
     * has; only `awaited` is worth waiting for. Any other word, or none (an older core), tells the drawing.
     */
    const APPEARANCE_BOARD = Object.freeze({ field: 'mainIconBoard', awaited: 'awaited', absent: 'absent' })
    const appearanceBoardAwaited = (frame) => frame?.[APPEARANCE_BOARD.field] === APPEARANCE_BOARD.awaited
    const appearanceDrawingTold = (frame) => !appearanceBoardAwaited(frame) && frame?.[APPEARANCE_BOARD.field] !== APPEARANCE_BOARD.absent
    /**
     * Core's settings (`namespace`) as the main session's look follows them on DSH's settings forms (`forms`,
     * `ctx.configForms`): the form's `snapshot()` (its `value` is appearanceChoiceOf's `settings`), `subscribe`, and
     * `waiting()`: whether a look shown now could be another one than the saved one, so a refresh shows none yet. It
     * never goes back to true. Two things are waited for:
     * - the settings' first answer. A form that is missing, a namespace the Host does not serve and a settings read that
     *   failed are not waited for: they read as nothing saved;
     * - then, only when the look uses it (appearanceUsesDrawing), main's drawing, which core's strip frame brings after
     *   the settings: `drawing` is `{heard, subscribe}`, `heard()` true once a frame told it or no board is awaited. At most
     *   APPEARANCE_WAIT.drawingMs from the settings' answer; the look without a drawing is shown then, and a later
     *   drawing still replaces it.
     */
    function appearanceSettings(forms, namespace, drawing) {
      let form
      let read
      try {
        form = forms?.get?.(namespace)
        read = forms?.describe?.()
      } catch { form = undefined }
      let answered = false
      let settled = false
      let timer
      const listeners = new Set()
      const settle = () => {
        settled = true
        for (const listener of [...listeners]) listener()
      }
      const follow = (source, listener) => (typeof source?.subscribe === 'function' ? source.subscribe(listener) : () => {})
      return Object.freeze({
        snapshot: () => form?.getSnapshot?.(),
        waiting() {
          // DSH leaves a form `loading` when the read behind it fails; only that read (`describe`) tells the two apart.
          const held = read?.getSnapshot?.()
          answered ||= form?.getSnapshot?.()?.status !== APPEARANCE_WAIT.formLoading || held === undefined || held.view !== undefined || held.error !== null
          if (settled || !answered) return !settled
          settled = drawing.heard() || !appearanceUsesDrawing(form?.getSnapshot?.()?.value)
          if (settled) clearTimeout(timer)
          else timer ??= setTimeout(settle, APPEARANCE_WAIT.drawingMs)
          return !settled
        },
        subscribe(listener) {
          listeners.add(listener)
          const stops = [follow(form, listener), follow(read, listener), follow(drawing, listener)]
          return () => {
            listeners.delete(listener)
            for (const stop of stops) stop()
            // The time runs on without a reader: the brand's mark leaves and comes back when the sidebar collapses.
          }
        },
      })
    }
    // #endregion appearance-settings
    const PROJECT_ICONS = Object.freeze(['folder', 'flag', 'rocket', 'book', 'wrench', 'flask'])
    const PROJECT = Object.freeze({
      defaultId: 'p_default',
      sessionPrefix: 'session-fishball-project-',
      defaultIcon: 'folder',
      /** Each built-in icon's one path: the main appearance's preset of the same name draws the same shape. */
      shapes: Object.freeze(Object.fromEntries(PROJECT_ICONS.map((id) => [id, MAIN_APPEARANCE.glyphs[id][0].attrs.d]))),
      box: Object.freeze({ width: 24, height: 24 }),
      /** A built-in icon drawn as a drawn-icon shape (the sidebar's iconLookOf): one path in the seat's colour. */
      presetShape: Object.freeze({ tag: 'path', paint: Object.freeze({ fill: 'currentColor', stroke: 'none' }) }),
      /** Root hooks for the Project sender name/icon (inherited by the shared Fishball row seat). */
      senderAttr: 'data-fishball-sender-name',
      iconAttr: 'data-fishball-project-icon',
      /** Root inline custom property carrying the quote CSS string of the live Project name. */
      senderVar: '--fishball-sender-name',
    })
    const projectIconOf = (icon) => (PROJECT_ICONS.includes(icon) ? icon : PROJECT.defaultIcon)
    /** Set or clear one root inline custom property across browsers and minimal DOM stubs. */
    function setRootStyle(root, name, value) {
      const style = root.style
      if (!style) return
      if (value === null) {
        if (typeof style.removeProperty === 'function') style.removeProperty(name)
        else style.cssText = ''
      } else if (typeof style.setProperty === 'function') style.setProperty(name, value)
      else style.cssText = `${name}: ${value}`
    }
    const cssStringOf = (value) => '"' + String(value).replace(/\\/g, '\\\\').replace(/"/g, '\\"').replace(/[\r\n]+/g, ' ') + '"'
    /**
     * Self-drawn icons (task t_c2c8b057; contract amenities/taskboard/docs/project-icon.md). A Project
     * record (board frame `projects[]`, handed over by syncProjects/openProjectSession) and core's strip
     * frame `mainIcon` carry `{drawnIcon, iconColor, iconRevision}`; drawnIconOf (the shared region
     * below) re-validates them before any SVG is drawn or serialised, so no received text ever reaches
     * markup or CSS unchecked. DRAWN holds only this page's presentation: where the icon is drawn and
     * the hooks it sets.
     */
    const DRAWN = Object.freeze({
      svgNs: 'http://www.w3.org/2000/svg',
      /** The mask glyph's ink: a mask reads only alpha, any opaque colour serves. */
      maskInk: '#000',
      /**
       * The root hooks while the shown Fishball conversation (main or a Project) has a drawn icon:
       * `attr` is `tile` (a colour) or `glyph` (none); the custom properties carry the serialised
       * data: URLs the avatar seat draws (the glyph mask, or the light/dark tile).
       */
      attr: 'data-fishball-drawn-icon', mode: Object.freeze({ tile: 'tile', glyph: 'glyph' }),
      colorAttr: 'data-fishball-drawn-icon-color', revisionAttr: 'data-fishball-drawn-icon-revision',
      /** A drawn tile's colour (DrawnIcon). */
      tileAttr: 'data-fishball-drawn-tile',
      glyphVar: '--fishball-drawn-glyph', tileVar: Object.freeze({ light: '--fishball-drawn-tile-light', dark: '--fishball-drawn-tile-dark' }),
      /** The fish's eye in every reply avatar that draws the fish (task views): the main session's theme colour. */
      eyeVar: '--fishball-fish-eye',
      css: Object.freeze({ tile: 'fishball-page-drawn-tile', tone: 'fishball-page-drawn-tone-', surface: '--fishball-page-drawn-surface', ink: '--fishball-page-drawn-ink' }),
      /** core's strip topic on fishball-ui's page stream service (client.js PAGE_STREAM `client` / `topic.strip`; fishball-shared SEAM_PAGE_STREAM), and its `HEALTH.closed`. */
      stream: Object.freeze({ client: 'fishballPageStream', topic: 'strip', field: 'mainIcon', closed: 'closed' }),
    })
    // Copied from fishball-ui's src/drawn-icon.js by scripts/client-stamps.mjs: edit it there.
    // #region drawn-icon
    /**
     * The drawn-icon whitelist and palette (the contract's restatement in the browser):
     * - `geometry`: each tag's geometry names (the board stores only those given; absent ones default as SVG does);
     * - `paint`: the paint every shape carries (`required`, so no seat depends on SVG's black default) or may carry;
     * - `value`: an attribute's keyword list or character pattern; any other attribute is a number (`number`);
     *   canonical numbers are JS String(Number) output, so an exponent may carry `+`;
     * - `tones`: the palette, `[seed, lightSurface, lightInk, darkSurface, darkInk]` (mockup `tones`), indexed by `tone`;
     * - `dark`: DSH's dark-palette hook (dsh-client-ui-theme sets `body[data-ds-dark-theme]`);
     * - `tile`: with a colour, a rounded tile (`radius` of its side) with the glyph at 2/3 of the seat (the mockup's
     *   16px glyph on a 24px tile);
     * - `reactName`: React's names for the hyphenated SVG attributes.
     */
    const DRAWN_ICON = Object.freeze({
      field: 'drawnIcon',
      viewBoxLength: 4, size: Object.freeze({ min: 1, max: 512 }), shapes: Object.freeze({ min: 1, max: 64 }),
      geometry: Object.freeze({
        path: Object.freeze(['d']),
        circle: Object.freeze(['cx', 'cy', 'r']),
        rect: Object.freeze(['x', 'y', 'width', 'height', 'rx', 'ry']),
        line: Object.freeze(['x1', 'y1', 'x2', 'y2']),
        polyline: Object.freeze(['points']),
        polygon: Object.freeze(['points']),
      }),
      paint: Object.freeze({ required: Object.freeze(['fill', 'stroke']), optional: Object.freeze(['stroke-width', 'stroke-linecap', 'stroke-linejoin', 'fill-rule']) }),
      value: Object.freeze({
        fill: Object.freeze(['currentColor', 'none']), stroke: Object.freeze(['currentColor', 'none']),
        'stroke-linecap': Object.freeze(['butt', 'round', 'square']), 'stroke-linejoin': Object.freeze(['miter', 'round', 'bevel']),
        'fill-rule': Object.freeze(['nonzero', 'evenodd']),
        d: /^[0-9+\-.eE ,MmLlHhVvCcSsQqTtAaZz]+$/, points: /^[0-9+\-.eE ,]+$/,
      }),
      number: /^[0-9+\-.eE]+$/,
      tones: Object.freeze({
        mint: Object.freeze(['#009579', '#c9f2e6', '#006452', '#123f38', '#7fe4c6']),
        blue: Object.freeze(['#3974ed', '#d8e7ff', '#2253b6', '#1d375e', '#a7caff']),
        amber: Object.freeze(['#d78017', '#ffebca', '#924700', '#513519', '#ffce82']),
        violet: Object.freeze(['#8756cb', '#eddefd', '#7136af', '#412858', '#dcb3ff']),
      }),
      tone: Object.freeze({ seed: 0, light: Object.freeze({ surface: 1, ink: 2 }), dark: Object.freeze({ surface: 3, ink: 4 }) }),
      dark: 'body[data-ds-dark-theme]',
      tile: Object.freeze({ glyph: 2 / 3, radius: 0.25, radiusCss: '25%' }),
      reactName: Object.freeze({ 'stroke-width': 'strokeWidth', 'stroke-linecap': 'strokeLinecap', 'stroke-linejoin': 'strokeLinejoin', 'fill-rule': 'fillRule' }),
      /** A drawn icon's revision before the first one (no revision received). */
      noRevision: 0,
    })
    const isDrawnRecord = (value) => value !== null && typeof value === 'object' && !Array.isArray(value)
    const drawnValueAllowed = (name, value) => {
      const rule = Object.hasOwn(DRAWN_ICON.value, name) ? DRAWN_ICON.value[name] : DRAWN_ICON.number
      return typeof value === 'string' && (Array.isArray(rule) ? rule.includes(value) : rule.test(value))
    }
    /** One canonical shape, re-validated (its SVG attribute names kept), or null when anything is outside the whitelist. */
    function drawnShapeOf(shape) {
      // A string only: `["circle"]` would name the same geometry and then break React.
      if (!isDrawnRecord(shape) || typeof shape.tag !== 'string' || !Object.hasOwn(DRAWN_ICON.geometry, shape.tag) || !isDrawnRecord(shape.attrs)) return null
      const allowed = new Set([...DRAWN_ICON.geometry[shape.tag], ...DRAWN_ICON.paint.required, ...DRAWN_ICON.paint.optional])
      const entries = Object.entries(shape.attrs)
      if (!entries.every(([name, value]) => allowed.has(name) && drawnValueAllowed(name, value))) return null
      if (!DRAWN_ICON.paint.required.every((name) => Object.hasOwn(shape.attrs, name))) return null
      return Object.freeze({ tag: shape.tag, attrs: Object.freeze(Object.fromEntries(entries)) })
    }
    /**
     * A record's `iconColor` when it names a palette colour, else null. On its own (no drawn glyph) it colours
     * the tile behind a caller's built-in glyph; drawnIconOf reads the same check for a drawn icon's colour.
     */
    const drawnColorOf = (source) => (isDrawnRecord(source) && typeof source.iconColor === 'string' && Object.hasOwn(DRAWN_ICON.tones, source.iconColor) ? source.iconColor : null)
    /**
     * `{drawnIcon, iconColor, iconRevision}` (a Project record or core's `mainIcon`) as the normalised
     * `{viewBox: [minX, minY, size, size], shapes, color, revision}`, or null: no icon, or one Fishball will not draw.
     */
    function drawnIconOf(source) {
      const icon = isDrawnRecord(source) ? source[DRAWN_ICON.field] : null
      if (!isDrawnRecord(icon) || !Array.isArray(icon.viewBox) || icon.viewBox.length !== DRAWN_ICON.viewBoxLength || !icon.viewBox.every(Number.isFinite)) return null
      const [, , width, height] = icon.viewBox
      if (width !== height || width < DRAWN_ICON.size.min || width > DRAWN_ICON.size.max) return null
      if (!Array.isArray(icon.shapes) || icon.shapes.length < DRAWN_ICON.shapes.min || icon.shapes.length > DRAWN_ICON.shapes.max) return null
      const shapes = icon.shapes.map(drawnShapeOf)
      if (shapes.includes(null)) return null
      return Object.freeze({
        viewBox: Object.freeze([...icon.viewBox]), shapes: Object.freeze(shapes),
        color: drawnColorOf(source),
        revision: Number.isSafeInteger(source.iconRevision) && source.iconRevision > DRAWN_ICON.noRevision ? source.iconRevision : DRAWN_ICON.noRevision,
      })
    }
    /** What makes two drawn icons look different (null for none): every successful set bumps the revision; the colour is compared too. */
    const drawnKey = (icon) => (icon === null || icon === undefined ? '' : `${icon.revision}:${icon.color ?? ''}`)
    /** The main colour's seed (the identity accent), or null without a coloured drawn icon. */
    const drawnSeedOf = (icon) => (icon?.color ? DRAWN_ICON.tones[icon.color][DRAWN_ICON.tone.seed] : null)
    /**
     * The tile's style rules: `.tileClass` (the rounded ground in `surfaceVar`, the glyph in `inkVar`) and one
     * `.toneClass<name>` per palette colour setting both variables, light or dark by DSH's palette.
     */
    function drawnTileRules({ tileClass, toneClass, surfaceVar, inkVar }) {
      const toneVars = (tone, at) => `${surfaceVar}:${tone[at.surface]};${inkVar}:${tone[at.ink]}`
      return [
        `.${tileClass}{display:inline-flex;align-items:center;justify-content:center;flex:none;border-radius:${DRAWN_ICON.tile.radiusCss};background:var(${surfaceVar});color:var(${inkVar})}`,
        ...Object.entries(DRAWN_ICON.tones).flatMap(([name, tone]) => [
          `.${toneClass}${name}{${toneVars(tone, DRAWN_ICON.tone.light)}}`,
          `${DRAWN_ICON.dark} .${toneClass}${name}{${toneVars(tone, DRAWN_ICON.tone.dark)}}`,
        ]),
      ]
    }
    /**
     * The React view of a normalised icon (`h` is React.createElement): the glyph in the seat's colour
     * (currentColor), or with a colour the palette tile (`tileClass`, `toneClass<color>`, and `tileAttr` set to
     * the colour when given) with the glyph at 2/3. Nodes come only from drawnIconOf's whitelisted shapes.
     */
    function drawnIconView(h, { tileClass, toneClass, tileAttr }) {
      const glyph = (icon, size) => h('svg', { width: size, height: size, viewBox: icon.viewBox.join(' '), 'aria-hidden': 'true', focusable: 'false' },
        icon.shapes.map(({ tag, attrs }, index) => h(tag, { key: index, ...Object.fromEntries(Object.entries(attrs).map(([name, value]) => [DRAWN_ICON.reactName[name] ?? name, value])) })))
      return function DrawnIcon({ icon, size }) {
        if (icon.color === null) return glyph(icon, size)
        return h('span', { className: `${tileClass} ${toneClass}${icon.color}`, style: { width: size, height: size }, ...(tileAttr ? { [tileAttr]: icon.color } : {}) },
          glyph(icon, size * DRAWN_ICON.tile.glyph))
      }
    }
    // #endregion drawn-icon
    const sameDrawn = (a, b) => drawnKey(a ?? null) === drawnKey(b ?? null)
    /** The glyph's shapes as SVG text: whitelisted names and values only (drawnIconOf), never other text. */
    const shapesText = (icon) => icon.shapes.map(({ tag, attrs }) => `<${tag}${Object.entries(attrs).map(([name, value]) => ` ${name}="${value}"`).join('')}/>`).join('')
    /**
     * The avatar seat's data: URLs: the glyph alone (a mask, painted in the label colour) or, with a
     * colour, the rounded tile in `scheme`'s surface with the glyph in its ink at 2/3 (a nested svg).
     */
    const glyphUrl = (icon) => AVATAR.url(`<svg xmlns="${DRAWN.svgNs}" viewBox="${icon.viewBox.join(' ')}" color="${DRAWN.maskInk}">${shapesText(icon)}</svg>`)
    /** A rounded tile in `surface` with `glyph` (`{viewBox, shapes}`) in `ink` at 2/3, as a data: URL; both colours are `#rrggbb`. */
    function tileSvgUrl(glyph, surface, ink) {
      const side = PROJECT.box.width
      const inner = side * DRAWN_ICON.tile.glyph
      const inset = (side - inner) / 2
      return AVATAR.url(`<svg xmlns="${DRAWN.svgNs}" viewBox="0 0 ${side} ${side}"><rect width="${side}" height="${side}" rx="${side * DRAWN_ICON.tile.radius}" fill="${surface}"/>`
        + `<svg x="${inset}" y="${inset}" width="${inner}" height="${inner}" viewBox="${glyph.viewBox.join(' ')}" color="${ink}">${shapesText(glyph)}</svg></svg>`)
    }
    /** A coloured drawn icon's palette tile in `scheme`. */
    const tileUrl = (icon, scheme) => tileSvgUrl(icon, DRAWN_ICON.tones[icon.color][DRAWN_ICON.tone[scheme].surface], DRAWN_ICON.tones[icon.color][DRAWN_ICON.tone[scheme].ink])
    /** The root hooks and data: URLs of the shown conversation's drawn icon (DRAWN.attr); null clears them. */
    function syncDrawn(root, icon) {
      if (icon === null) {
        for (const name of [DRAWN.attr, DRAWN.colorAttr, DRAWN.revisionAttr]) root.removeAttribute(name)
        for (const name of [DRAWN.glyphVar, DRAWN.tileVar.light, DRAWN.tileVar.dark]) setRootStyle(root, name, null)
        return
      }
      const tiled = icon.color !== null
      root.setAttribute(DRAWN.attr, tiled ? DRAWN.mode.tile : DRAWN.mode.glyph)
      root.setAttribute(DRAWN.revisionAttr, String(icon.revision))
      if (tiled) root.setAttribute(DRAWN.colorAttr, icon.color)
      else root.removeAttribute(DRAWN.colorAttr)
      setRootStyle(root, DRAWN.glyphVar, tiled ? null : glyphUrl(icon))
      for (const scheme of Object.keys(DRAWN.tileVar)) setRootStyle(root, DRAWN.tileVar[scheme], tiled ? tileUrl(icon, scheme) : null)
    }
    /** The fish's body and eye (the Fishball preset's shapes: the eye is its accent shape). */
    const fishPath = (accent) => MAIN_APPEARANCE.glyphs.fishball.find((shape) => Boolean(shape.accent) === accent).attrs.d
    /** WCAG's contrast ratio of two `#rrggbb` colours. */
    function contrastOf(a, b) {
      const W = WCAG
      const { channelDigits: digits, radix } = MAIN_APPEARANCE
      const luminance = (hex) => W.weights.reduce((sum, weight, index) => {
        const value = parseInt(hex.slice(1 + index * digits, 1 + (index + 1) * digits), radix) / W.channelMax
        return sum + weight * (value <= W.linearTo ? value / W.linear : ((value + W.offset) / (1 + W.offset)) ** W.gamma)
      }, 0)
      const [low, high] = [luminance(a), luminance(b)].sort((x, y) => x - y)
      return (high + W.flare) / (low + W.flare)
    }
    /** The colour a hovered row mixes in for the theme colour `accent` in `scheme`: `accent` itself unless a light would fade on that fill (TREE.hoverLimit). */
    function hoverTintOf(accent, scheme) {
      const limit = TREE.hoverLimit
      const { row, toward, ink } = limit[scheme]
      const fits = (tint) => limit.outline.every((name) => contrastOf(TREE.light[ink][name], appearanceMix(tint, row, TREE.hoverMixPercent / limit.whole)) >= limit.contrast)
      let tint = accent
      for (let share = limit.step; share < 1 && !fits(tint); share += limit.step) tint = appearanceMix(toward, accent, share)
      return tint
    }
    /**
     * Publishes the main session's look on <html> (AVATAR `iconAttr`, `themeVar`, `avatarVar`, `hoverVar`, DRAWN.eyeVar), or
     * clears it (null): the reply avatar, the fish eye and the task board's hover tint read it from there.
     */
    function syncAppearance(root, look, drawn) {
      if (look === null) {
        root.removeAttribute(AVATAR.iconAttr)
        for (const name of [AVATAR.themeVar, DRAWN.eyeVar, ...Object.values(AVATAR.avatarVar), ...Object.values(AVATAR.hoverVar)]) setRootStyle(root, name, null)
        return
      }
      root.setAttribute(AVATAR.iconAttr, look.icon)
      setRootStyle(root, AVATAR.themeVar, look.accent)
      setRootStyle(root, DRAWN.eyeVar, AVATAR.url(AVATAR.svg(fishPath(true), AVATAR.fish.box, look.accent)))
      const glyph = appearanceGlyphOf(look, drawn)
      for (const scheme of Object.keys(AVATAR.avatarVar)) setRootStyle(root, AVATAR.avatarVar[scheme], tileSvgUrl(glyph, look[scheme].surface, look[scheme].ink))
      for (const scheme of Object.keys(AVATAR.hoverVar)) setRootStyle(root, AVATAR.hoverVar[scheme], hoverTintOf(look.accent, scheme))
    }
    /**
     * A drawn icon as a page control's icon: the glyph in the control's colour, or with a colour the
     * palette tile (surface ground, ink glyph at 2/3; light/dark by DRAWN_ICON.dark).
     */
    const DrawnIcon = drawnIconView(h, { tileClass: DRAWN.css.tile, toneClass: DRAWN.css.tone, tileAttr: DRAWN.tileAttr })
    /** The main session row's icon: the appearance tile the sidebar mark draws, at the row's icon seat size (TREE `main.seatPx` / `railSeatPx`), as the Project tiles. */
    const AppearanceTile = appearanceTileView(h, { tileClass: AVATAR.tile, vars: AVATAR.vars })
    /**
     * The narrow sheet's dismissal and focus (the user, 2026-11-18, choice 8A): pointer/key events,
     * the first focusable control inside the sheet, and the key that closes it. rc.1's drawer has its
     * own mask, focus trap and Escape (dsh-client-ui-sidebar `useModalLayer`), so this applies only to
     * the restyle's sheet (a non-drawer frame); DSH's centre column is never made inert.
     */
    const SHEET = Object.freeze({
      pointerdown: 'pointerdown', click: 'click', keydown: 'keydown', escape: 'Escape',
      toggle: '[data-sidebar-toggle]',
      focusable: 'button:not([disabled]),[href],[tabindex]:not([tabindex="-1"])',
    })
    const REMOVAL = Object.freeze({
      tag: 'div', marker: 'data-fishball-departure', ariaHidden: 'aria-hidden', hiddenValue: 'true',
      // Above the conversation and the narrow bar; its own value, not tied to PAGE.narrow.layer.
      layer: 25, fill: 'forwards', change: 'change',
      visibility: Object.freeze({ checkOpacity: true, checkVisibilityCSS: true }),
      frames: Object.freeze([{ opacity: 1, scale: '1' }, { opacity: 0, scale: '0' }]),
    })
    const BRAND_ACTIVATION = Object.freeze({
      pointerEvents: Object.freeze(['click', 'pointerdown', 'pointerup']),
      keyEvents: Object.freeze(['keydown', 'keyup']), keys: Object.freeze(['Enter', ' ']),
    })
    /** In-frame navigation policy; see mountFrameGuard. */
    const FRAME = Object.freeze({
      navigate: 'navigate', click: 'click', anchor: 'a[href],area[href]', blank: '_blank', frame: 'iframe',
      features: 'noopener,noreferrer', web: Object.freeze(['http:', 'https:']),
      passTypes: Object.freeze(['reload', 'traverse']), primaryButton: 0,
    })
    const TEXT = Object.freeze({
      en: {
        settings: 'Settings',
        // The Project sessions list (SIDEBAR); `intl` dates its rows in the copy's own language.
        asked: (from, to) => `${from} asked ${to}`,
        sessions: 'Project sessions', mainRow: 'Everything', noSessions: 'No Project sessions yet', yesterday: 'Yesterday', intl: 'en',
        archived: 'Archived Projects', searchArchived: 'Search archived Projects', noArchived: 'No archived Projects found',
        // What a screen reader hears for a folded row's marks (TREE): its hidden sessions that ask for the owner, or run.
        inside: n => `${n} to check in folded Projects`, insideRunning: 'A session is running in folded Projects',
        // The lights' names (TREE.light), in a row's tooltip and accessible name.
        lights: { running: 'Replying', failed: 'Reply failed', waiting: 'Needs an answer', unread: 'Unread' },
        // A light of hidden child Projects: the first names, how many more, and the light's name.
        children: (names, more, light) => `${names.length + more > 1 ? 'Child Projects' : 'Child Project'} ${names.map(name => `“${name}”`).join(', ')}${more > 0 ? ` and ${more} more` : ''}: ${light}`,
        // A row's state word; the main row's long status stays its live region's text (navStatus).
        state: { starting: 'Starting', 'start-failed': 'Start failed', unavailable: 'Unavailable', failed: 'Unavailable', pending: 'Preparing' },
        starting: 'Starting Fishball…', unavailable: 'Fishball session unavailable', shortcuts: 'Fishball shortcut protection unavailable', pending: 'Preparing Fishball shortcut protection', retry: 'Retry', reopenFailed: 'Could not reopen this task. The message was not sent.', reopenStillRunning: 'Not reopened, and the message was not sent: what this session was doing before the task was closed has not ended yet. Try again in a while. If it never ends, restart DSH.', reopenAttachments: 'Remove attachments before sending the first message to a closed task.' },
      zh: {
        settings: '设置',
        asked: (from, to) => `${from}询问了${to}`,
        sessions: '项目会话', mainRow: 'Everything', noSessions: '暂无项目会话', yesterday: '昨天', intl: 'zh-CN',
        archived: '已归档的项目', searchArchived: '搜索已归档的项目', noArchived: '没有找到已归档的项目',
        inside: n => `折叠的子项目中 ${n} 个待查看`, insideRunning: '折叠的子项目中有进行中的会话',
        lights: { running: '回复中', failed: '回复失败', waiting: '待答复', unread: '未读' },
        children: (names, more, light) => `子项目${names.map(name => `「${name}」`).join('、')}${more > 0 ? `等 ${names.length + more} 个` : ''}：${light}`,
        state: { starting: '启动中', 'start-failed': '启动失败', unavailable: '不可用', failed: '不可用', pending: '准备中' },
        starting: '正在启动 Fishball…', unavailable: 'Fishball 会话不可用', shortcuts: 'Fishball 快捷键保护不可用', pending: '正在准备 Fishball 快捷键保护', retry: '重试', reopenFailed: '无法重开该任务，消息未发送。', reopenStillRunning: '没有重开，消息也未发送：这个会话在任务关闭前正在做的事还没有结束。请过一会儿再试；如果一直不结束，请重启 DSH。', reopenAttachments: '向已关闭任务发送首条消息前，请先移除附件。' },
    })

    /**
     * The narrow bottom bar (PLAN-MULTI §6.4): DSH's real sidebar column, restyled. Scoped to this
     * page and to `PAGE.narrow.query`, without touching the native open drawer, so DSH elsewhere and
     * every wider window look as DSH draws them. Collapsed (the native rail), the column is a fixed
     * 44px row on the bottom edge: the native toggle, every `sidebar.panellist` row with its own
     * icon and active state, and the foot (Settings) kept in view at the
     * row's end while the panels scroll between it and the toggle. Expanded, it is a sheet over
     * the conversation, leaving `sheetGutterPx` of it visible, with the target list.
     */
    function barRules(root) {
      const { hook, narrow } = PAGE
      const base = `${root}:not(${hook.windows}) ${hook.frame}`
      const frame = `${base}:not(${hook.drawer})`
      const closed = `${base}${hook.collapsed}`
      const bar = `${closed}${hook.column}`
      const rail = `${frame}${hook.collapsed}${hook.column} ${hook.sidebar}`
      const sheet = `${frame}:not(${hook.collapsed})${hook.column}`
      const drawer = `${closed}${hook.drawer}${hook.column}`
      const slide = `${base}${hook.drawer}:not(${hook.instant})`
      const drawerOpen = `${slide}:not(${hook.collapsed})${hook.column}`
      const drawerClosed = `${slide}${hook.collapsed}${hook.column}`
      const drawerRoot = `${drawer} ${hook.sidebar}`
      const each = (prefix, list) => list.split(',').map((one) => `${prefix}${one}`).join(',')
      const sidebar = `${bar} ${hook.sidebar}`
      return [
        // At this width DSH's rightbar never has a track (dsh-client-ui-layout computeColumns: the
        // centre's 400px minimum leaves under 300px), so these tracks are exact, not a guess; only the
        // sidebar's own track is given up, to the bar or the sheet above the conversation.
        `${frame}{grid-template-columns:0px minmax(0px,1fr) minmax(0px,0px)!important}`,
        // rc.5's columns have no grid areas: with the sidebar out of flow the centre and the rightbar
        // would auto-place one track early (the centre into the zero first track, the rightbar's
        // fullscreen panel off-screen), so both are pinned to their own tracks.
        `${frame}>${hook.centre}{grid-column:2;grid-row:1}`,
        `${frame}>${hook.rightbar}{grid-column:3;grid-row:1}`,
        `${root} ${hook.handle}{display:none}`,
        `${bar}{position:fixed;left:0;right:0;bottom:0;top:auto;height:${narrow.clearancePx}px;width:auto;z-index:${narrow.layer};box-sizing:border-box;border-right:none;border-top:.5px solid var(--dsw-alias-border-l3);background:var(--dsw-specific-sidebar-fill)}`,
        `${sidebar}{flex-direction:row!important;align-items:center;gap:4px;width:100%!important;height:${narrow.clearancePx}px!important;flex-shrink:0;margin-top:auto;padding:4px 0 4px 8px!important;overflow-x:auto;overflow-y:hidden;scrollbar-width:none;overscroll-behavior-x:contain}`,
        `${sidebar}>*{display:flex;flex-direction:row!important;align-items:center!important;flex:none!important;gap:4px!important;height:auto!important;margin:0!important;padding:0!important}`,
        // Keep focus scrolling native. If the entire row scrolls, Chromium considers a panel
        // behind the sticky foot visible and won't scroll it into view on Tab. Use the actual
        // panel nav as the scrollport, with the toggle and footer outside its clip.
        `${sidebar}>nav{flex:0 1 auto!important;min-width:0;overflow-x:auto;overflow-y:hidden;scrollbar-width:none;overscroll-behavior-x:contain}`,
        `${sidebar}>nav>button{flex:none}`,
        // The list lives in the sheet; the bar is navigation only.
        `${sidebar}>${hook.workspaces}{display:none!important}`,
        // So does the Project sessions list, though it sits in the foot the bar keeps for Settings.
        `${sidebar} .${SIDEBAR.css.root}{display:none!important}`,
        `${sidebar}>${hook.foot}{position:sticky;right:0;margin-left:auto!important;padding:0 8px!important;align-self:stretch;background:var(--dsw-specific-sidebar-fill);box-shadow:-.5px 0 0 var(--dsw-alias-border-l3)}`,
        `${each(`${sidebar} `, hook.regions)}{display:flex!important;flex-direction:row;align-items:center;gap:4px;width:auto!important}`,
        // The rail's toggle shows the brand mark until hovered; in the bar it shows DSH's own
        // open-sidebar glyph, its sibling, so it is not taken for this page's main session row.
        `${rail} button>span:has(>[data-slot="sidebar.brand.mark"]){display:none!important}`,
        `${rail} button>span:has(>[data-slot="sidebar.brand.mark"])~svg{display:inline!important}`,
        // rc.1 retains the wide identity in its drawer; rc.5 retains it until the collapse fade ends.
        // Hide it from layout and focus as soon as the bar closes. The mark-only toggle has no name slot.
        `${sidebar} :is(button,span):has(${PAGE.brandName}){display:none!important}`,
        `${closed} ${PAGE.main}>*{padding-bottom:${narrow.clearancePx}px;box-sizing:border-box}`,
        // Both narrow variants borrow the same column. Keep the bar at the bottom while
        // its backing shrinks; only the live controls change role, never a cloned sidebar.
        `${drawer}{width:100%!important;visibility:visible;transform:none}`,
        `${base}:not(${hook.collapsed})${hook.column}{height:100%;top:auto;bottom:0}`,
        `${bar}{display:flex;flex-direction:column;justify-content:flex-end}`,
        `${drawerRoot} :is(nav>button,[data-sidebar-toggle]){width:36px;height:36px;justify-content:center;gap:0;border-inline:0;padding:0}`,
        `${drawerRoot} nav>button>span[aria-hidden]+span{display:none}`,
        `${drawerRoot} :is(nav>button>span[aria-hidden]>[data-slot="sidebar.panellist"],[data-sidebar-toggle])>svg{width:18px;height:18px}`,
        `${sheet}{position:fixed;left:0;width:calc(100vw - ${narrow.sheetGutterPx}px);z-index:${narrow.layer};box-shadow:var(--dsw-elevation-panel)}`,
        `${sheet} ${hook.sidebar}{width:100%!important}`,
      ].map((rule) => `@media ${narrow.query}{${rule}}`).concat([
        // DSH's own drawer slide, retimed to the spring: the same properties and delayed visibility
        // as AppFrame.module.css, set on the column and mask only. Overriding DSH's --ds-* tokens
        // instead would leak through inheritance into the sidebar's own content transitions.
        // data-sidebar-instant (entering drawer mode closed) stays instant, as in DSH.
        `@media ${SURFACE.motionQuery}{${drawerOpen}{transition:transform ${springTiming}}${drawerClosed}{transition:transform ${springTiming},visibility 0s linear ${SURFACE.ms}ms}${base}${hook.drawer}>${hook.mask}{transition:opacity ${springTiming}}}`,
        // On the bar itself there is no offscreen transform to interpolate: its backing height moves.
        `@media ${narrow.query} and ${SURFACE.motionQuery}{${base}${hook.column}{transition:height ${springTiming}!important}}`,
        // A breakpoint crossing restyles the same column (bar, drawer, sheet); it is not an open or
        // close. As DSH keeps its own viewport updates instant, this cancels any running slide too.
        // DSH's own track easing (data-animating) can still be armed from a toggle whose grid
        // transition the narrow rules pinned, so the frame and its handle are included.
        `${each(`${root}[${narrow.instant}]:not(${hook.windows}) ${hook.frame}`, `,${hook.column}, ${hook.handle}`)}{transition:none!important}`,
      ])
    }

    // Browser CSSOM, not a style element: shipped precedent in both SDKs' sidebar-documentpreview
    // client.pdf.js:7749–7777. No nonce, eval, external asset, or CSP relaxation. Native boot itself
    // remains a separate CSP integration gate. MULTI-3: the sidebar is no longer hidden: it is
    // Fishball's target list (fishball-ui), with the workspace browser shadowed (SHADOWED_SLOTS), and
    // the narrow bottom bar (barRules).
    // Sample the same spring for CSS and Web Animations. CSS transitions reverse from their
    // current value without a second animation or a completion callback owning layout state.
    const samples = Math.ceil(SURFACE.ms / SURFACE.tickMs)
    const springEase = `linear(${Array.from({ length: samples + 1 }, (_, i) =>
      i === samples ? SURFACE.fullProgress : dampedSpring(i * SURFACE.ms / samples / SURFACE.msPerSecond, SURFACE)).join()})`
    const springTiming = `${SURFACE.ms}ms ${springEase}`
    /**
     * SURFACE's float-in on the elements as one motion, through Web Animations (as the removal
     * departure): no inline style and no page timer, so the shortcut gate's waits stay purely
     * event-driven, and cancelling returns the elements to the stylesheet at once. Only these
     * elements move: no remount, so focus, the live region and their children stay as they are.
     * Returns its stopper.
     */
    function floatIn(elements) {
      const animations = elements.filter(element => element?.animate).flatMap(element => [
        element.animate(FLOAT_IN.fade, { duration: FLOAT_IN.fadeMs, easing: SURFACE.fadeEasing }),
        element.animate(FLOAT_IN.rise, { duration: SURFACE.ms, easing: springEase }),
      ])
      return () => { for (const animation of animations) animation.cancel() }
    }
    /** Whether a node is actually painted for the owner, as a removal's departure requires. */
    const painted = node => node.checkVisibility?.(REMOVAL.visibility) && !document.hidden
    /**
     * One receding footprint over a box that was visible (row 5's removal motion, also the status
     * row's exit): never a copy of the label, icon or handler, and inert, aria-hidden and
     * pointer-events:none, so it never takes a click, focus or the reading order from what is under
     * it. Returns its stopper; `onEnd` runs when it finishes or is stopped.
     */
    function departFootprint(box, onEnd) {
      const layer = document.createElement(REMOVAL.tag)
      layer.inert = true
      layer.setAttribute(REMOVAL.marker, '')
      layer.setAttribute(REMOVAL.ariaHidden, REMOVAL.hiddenValue)
      Object.assign(layer.style, { left: `${box.left}px`, top: `${box.top}px`, width: `${box.width}px`, height: `${box.height}px` })
      document.body.append(layer)
      const animation = layer.animate(REMOVAL.frames, { duration: SURFACE.ms, easing: springEase, fill: REMOVAL.fill })
      const clear = () => { layer.remove(); onEnd?.() }
      animation.onfinish = clear
      return () => { animation.cancel(); clear() }
    }

    function mountStyles() {
      if (typeof CSSStyleSheet !== 'function' || !('adoptedStyleSheets' in document)) {
        throw new Error('FISHBALL_CONSTRUCTED_STYLESHEET_UNAVAILABLE')
      }
      const sheet = new CSSStyleSheet()
      const root = `[${PAGE.root}]`
      const message = `${PAGE.main} ${MESSAGE_ROW}`
      const avatarOf = `${message}::before`
      // Both main and Project conversations are Fishball conversations (task conversations are not).
      const fishballView = `:is([${PAGE.mainView}],[${PAGE.projectView}])`
      const { fish } = AVATAR
      const fishBody = AVATAR.url(AVATAR.svg(fishPath(false), fish.box))
      const fishEye = AVATAR.url(AVATAR.svg(fishPath(true), fish.box, MAIN_APPEARANCE.colors[MAIN_APPEARANCE.defaultColor]))
      const masked = (url) => `-webkit-mask:${url} center/contain no-repeat;mask:${url} center/contain no-repeat`
      const rules = [
        // Keep rc.1's native drawer opener in the shell's leading seat, also when the bar is
        // visible. Its New Session button is still a forbidden launcher (LABELS).
        `${root} [${PAGE.hidden}]{display:none!important}`,
        `${root} [${REMOVAL.marker}]{position:fixed;pointer-events:none;z-index:${REMOVAL.layer};border-radius:var(--dsw-radius-xs);background:var(--dsw-alias-border-l2)}`,
        `${root} [data-conversation-header-leading],${root} [data-slot="conversation.session.header.lineage"],${root} [data-slot="conversation.hero.workspace"]{display:none!important}`,
        // Slot anchors can be display:contents. Gate descendants too, including native children
        // with explicit visibility. Only the painted surface gets a one-way transition.
        `${root}:not([${PAGE.ready}]) ${PAGE.main},${root}:not([${PAGE.ready}]) ${PAGE.main} *{visibility:hidden!important;pointer-events:none!important}`,
        `${root}:not([${PAGE.ready}]) ${PAGE.main}>*{opacity:0!important;transition:none!important}`,
        `@media ${SURFACE.motionQuery}{${root}[${PAGE.ready}][${PAGE.reveal}] ${PAGE.main}>*{transition:opacity ${springTiming}}}`,
        // Keep even newly mounted and search-revealed rows out of layout before reconciliation.
        // Native footer actions use display:flex, which otherwise overrides the hidden attribute.
        `${root}[${PAGE.ready}]${fishballView} ${PAGE.main} :is(${CHAT.process},${CHAT.tailActions}[${CHAT.hidden}]){display:none!important}`,
        // DSH's turn outline carries raw previews outside the chat node projection. Keep the
        // rail and its accessible turn-number navigation, not its unfiltered tooltip.
        ...(CSS.supports(PAGE.hasSupport) ? [`${root}[${PAGE.ready}]${fishballView} ${PAGE.main} ${HISTORY_PREVIEW}{display:none!important}`] : []),
        // Square icon buttons: DSH's sm Button is 28px high; in the rail and the bar 36px, as DSH's
        // own rail rows. Restated, not shared, with fishball-ui's `fb-ui-icon-button` (client.js):
        // this page is its own package and loads no chunk of fishball-ui's client.
        `.${PAGE.css.iconButton}{width:28px;padding:0;color:var(--dsw-alias-label-secondary)}`,
        `.${PAGE.css.iconButton}:is([aria-expanded="true"],[aria-pressed="true"]){background:var(--dsw-alias-interactive-bg-active);color:var(--dsw-alias-label-primary)}`,
        // Every icon-only page control in the rail and the bar (Retry, the Settings launcher in
        // DSH's own settings seat) is 36px square, as DSH's own rail rows are.
        `.${PAGE.css.rail}{width:36px;height:36px;border-radius:var(--dsw-radius-md)}`,
        `.${PAGE.css.hidden}{position:absolute;width:1px;height:1px;margin:-1px;padding:0;overflow:hidden;clip:rect(0 0 0 0);white-space:nowrap;border:0}`,
        // A wide row: icon and name, as DSH's own panel rows and Settings trigger.
        `.${PAGE.css.row}{width:100%;justify-content:flex-start;gap:8px;height:36px;padding:0 8px;color:var(--dsw-alias-label-primary);font:var(--dsw-font-s-14)}`,
        `.${PAGE.css.status}{display:inline-flex;align-items:center;gap:6px;padding:0 4px;min-width:0;font:var(--dsw-font-xxs-12);color:var(--dsw-alias-label-secondary)}`,
        `.${PAGE.css.status}[${PAGE.statusKind}="unavailable"],.${PAGE.css.status}[${PAGE.statusKind}="failed"]{color:var(--dsw-alias-state-error-primary)}`,
        ...sessionRules(),
        // U13a: the first-message reopen refusal above the composer (kept in the dock, role=alert).
        `.${PAGE.css.reopenError}{margin:0 0 6px;padding:6px 12px;border-radius:var(--dsw-radius-xs);background:var(--dsw-alias-bg-module-platform);box-shadow:inset 0 0 0 .5px var(--dsw-alias-state-error-primary);color:var(--dsw-alias-state-error-primary);font:var(--dsw-font-xxs-12)}`,
        // The restyle needs `:has()`; a browser without it keeps DSH's own narrow layout rather than
        // failing the whole page on an unparsable rule.
        ...(CSS.supports(PAGE.hasSupport) ? [
          // Hide the unowned wide brand immediately, including replacement DOM before observers run.
          `${root} ${PAGE.buttonTag}:has(${PAGE.brandName}):not([${PAGE.brandControl}]){display:none!important}`,
          ...sessionFootRules(root),
          ...barRules(root),
        ] : []),
        `${root} [${WAKE_INPUT.answerRow}]{display:flex;flex-direction:column;align-items:flex-end}`,
        `${root} [${WAKE_INPUT.noticeBody}]{white-space:pre-wrap;overflow-wrap:anywhere}`,
        // Fishball's messages (MESSAGE): the mark (AVATAR) and the name above Fishball's bubble,
        // the user’s own bubble left as DSH draws it, with its thin stroke.
        `${root} ${message}{position:relative;margin:6px 12% 6px 0;padding:20px 0 0 36px}`,
        `${root} ${message}::after{content:"Fishball";position:absolute;top:0;left:36px;font:var(--dsw-font-xxs-strong-12);color:var(--dsw-alias-label-tertiary)}`,
        `${root} ${PAGE.main} ${OWNER.row} [class$="_bubble"]{background:var(--dsw-specific-bubble);box-shadow:inset 0 0 0 .5px var(--dsw-alias-border-l2)}`,
        `${root} ${avatarOf}{content:"";position:absolute;left:2px;top:22px;width:24px;height:24px}`,
        // Fishball's fish (task views), its eye the theme colour (DRAWN.eyeVar, syncAppearance), else magenta.
        `${root} ${avatarOf}{background:var(${DRAWN.eyeVar},${fishEye}) center/contain no-repeat ${fish.bodyColor};${masked(fishBody)}}`,
        // The main conversation: the main session's appearance tile, a picture of its own (no mask), by DSH's palette;
        // nothing until the look is published (mountAppearance).
        `${root}[${PAGE.mainView}]:not([${AVATAR.iconAttr}]) ${avatarOf}{background:none}`,
        `${root}[${PAGE.mainView}][${AVATAR.iconAttr}] ${avatarOf}{background:var(${AVATAR.avatarVar.light}) center/contain no-repeat;-webkit-mask:none;mask:none}`,
        `${root}[${PAGE.mainView}][${AVATAR.iconAttr}] ${DRAWN_ICON.dark} ${avatarOf}{background-image:var(${AVATAR.avatarVar.dark})}`,
        `${root} ${message}>[data-slot="conversation.chat.node"]>*{padding:8px 14px;border-radius:var(--dsw-radius-xs) var(--dsw-radius-xl) var(--dsw-radius-xl) var(--dsw-radius-xl);background:var(--dsw-alias-bg-module-platform);box-shadow:inset 0 0 0 .5px var(--dsw-alias-border-l2);min-width:0}`,
        // Project conversation (PS1/CUI2): the same Fishball row/bubble/avatar seat as main, with
        // only the sender name and built-in SVG icon replaced live by the page's approved Project
        // target. Main keeps the fixed "Fishball" label and its appearance tile above. No owner
        // identity is drawn or hidden here: DSH already renders owner rows bubble-only in every view.
        `${root}[${PAGE.projectView}] ${message}::after{content:var(${PROJECT.senderVar},"")}`,
        ...PROJECT_ICONS.map((id) => `${root}[${PAGE.projectView}][${PROJECT.iconAttr}="${id}"] ${avatarOf}{background:var(--dsw-alias-label-primary);${masked(AVATAR.url(AVATAR.svg(PROJECT.shapes[id], PROJECT.box, '#000')))}`),
        // A Project's self-drawn icon (DRAWN) in its view, over the built-in icon (the same seat; these
        // come later at equal or higher specificity; main's drawing shows through the appearance tile). Without a colour the glyph masks the label colour as the built-ins do; with one
        // the tile is a picture of its own (no mask), its light or dark variant by DSH's palette.
        `${root}${fishballView}[${DRAWN.attr}="${DRAWN.mode.glyph}"] ${avatarOf}{background:var(--dsw-alias-label-primary);${masked(`var(${DRAWN.glyphVar})`)}}`,
        `${root}${fishballView}[${DRAWN.attr}="${DRAWN.mode.tile}"] ${avatarOf}{background:var(${DRAWN.tileVar.light}) center/contain no-repeat;-webkit-mask:none;mask:none}`,
        `${root}${fishballView}[${DRAWN.attr}="${DRAWN.mode.tile}"] ${DRAWN_ICON.dark} ${avatarOf}{background-image:var(${DRAWN.tileVar.dark})}`,
        // A drawn icon as a page control's icon (DrawnIcon): the palette tile, light or dark.
        ...drawnTileRules({ tileClass: DRAWN.css.tile, toneClass: DRAWN.css.tone, surfaceVar: DRAWN.css.surface, inkVar: DRAWN.css.ink }),
        // The main session row's appearance tile, light or dark.
        ...appearanceTileRules({ tileClass: AVATAR.tile, vars: AVATAR.vars }),
        // Tables stay inside the bubble and scroll there (the user, 2026-11-28: wide tables were cut
        // off at the bubble's edge). DSH's wide-table wrapper (`.md-table-wide`) breaks out of the
        // column and, on hover-capable pointers, scrolls only while hovered (overflow-x hidden
        // otherwise), which hides the clipped columns; here it keeps to the bubble and always scrolls.
        `${root} ${PAGE.main} .md-table-wide{width:auto;max-width:100%;margin-left:0;padding-left:0;padding-bottom:0;overflow-x:auto}`,
      ]
      for (const rule of rules) sheet.insertRule(rule, sheet.cssRules.length)
      document.adoptedStyleSheets = [...document.adoptedStyleSheets, sheet]
      return () => { document.adoptedStyleSheets = document.adoptedStyleSheets.filter(value => value !== sheet) }
    }

    // Hide the LABELS launchers. No plugin's Remove control is hidden (v3-design §6.2: V2's Remove-
    // hiding is not revived; a removed set member is re-placed at the next start), so every child
    // plugin keeps its native uninstall. The conversation's
    // top navigation, the session-hierarchy nav, is hidden whole: its crumb buttons open other
    // sessions (ui-conversation open(id)) and in 0.2.2-rc.1 every crumb, the current title too, is
    // a tabIndex 0 context-menu trigger for Fork/Archive/Rename/Pin (ui-workspace session menus).
    function mountRemovals(ctx) {
      const marked = new Set()
      // Observation happens after layout. A launcher born forbidden (including a remount)
      // never earns an exit, even if it has a box during this mutation microtask.
      const visible = new WeakSet()
      const tracked = new Set()
      const exits = new Map()
      // Intersection is geometry only; paint is checked when the label is removed. An opacity or
      // visibility change (the readiness fade starts at 0) fires no later intersection entry.
      const visibility = typeof IntersectionObserver === 'function' ? new IntersectionObserver(entries => {
        for (const { target, intersectionRatio } of entries) {
          if (tracked.has(target) && intersectionRatio > 0) visible.add(target)
          else visible.delete(target)
        }
      }) : null
      // Never copy a newly forbidden label, icon or handler. Only the old footprint recedes;
      // the control itself leaves layout, hit testing and the accessibility tree immediately.
      function depart(node, box) {
        exits.set(node, departFootprint(box, () => exits.delete(node)))
      }
      const reduced = window.matchMedia(SURFACE.reducedQuery)
      const clearExits = () => { for (const stop of exits.values()) stop() }
      reduced.addEventListener(REMOVAL.change, clearExits)
      const text = ({ namespace, key }) => ctx.locale.bind(namespace)(key)
      function reconcile() {
        const next = new Set()
        const candidates = new Set()
        const ready = document.documentElement.hasAttribute(PAGE.ready)
        // One query per element kind, not per label: this runs on every observed mutation.
        for (const { selector, keys } of LABELS) {
          const labels = new Set(keys.map(text))
          for (const node of document.querySelectorAll(selector)) {
            // DSH can rewrite the label even while the brand still owns the click.
            if (labels.has(node.getAttribute(PAGE.label)) && !node.hasAttribute(PAGE.brandControl)) next.add(node)
            else if (visibility && (ready || !node.closest(PAGE.main))) candidates.add(node)
          }
        }
        const retiring = new Map()
        for (const node of next) {
          if (!visible.has(node) || reduced.matches || !painted(node)) continue
          retiring.set(node, node.getBoundingClientRect())
        }
        for (const node of tracked) if (!candidates.has(node)) {
          tracked.delete(node)
          visible.delete(node)
          visibility.unobserve(node)
        }
        for (const node of candidates) if (!tracked.has(node)) {
          tracked.add(node)
          visibility.observe(node)
        }
        for (const node of marked) if (!next.has(node)) {
          exits.get(node)?.()
          node.removeAttribute(PAGE.hidden)
        }
        for (const node of next) if (!marked.has(node)) node.setAttribute(PAGE.hidden, '')
        for (const [node, box] of retiring) depart(node, box)
        marked.clear()
        for (const node of next) marked.add(node)
        // MULTI-3: the rc.1 drawer is no longer forced closed: it is how the target list is reached
        // below 768px there (the user's choice, PLAN-MULTI §6.4).
      }
      const observer = new MutationObserver(reconcile)
      // visibility:hidden does not change intersection geometry. Start watching the main
      // controls only when the gate opens, not while their ancestor is still hidden.
      observer.observe(document.documentElement, { attributes: true, attributeFilter: [PAGE.ready] })
      observer.observe(document.body, { subtree: true, childList: true, characterData: true,
        attributes: true, attributeFilter: [PAGE.label, PAGE.brandControl] })
      const unsubscribe = ctx.locale.subscribe(reconcile)
      reconcile()
      // Even a synthetic click or a queued keyboard activation on a now-hidden button must not
      // bubble to DSH's startSession. The rail toggle has no name slot and is never intercepted.
      const blockUnownedBrand = (event) => {
        if (BRAND_ACTIVATION.keyEvents.includes(event.type) && !BRAND_ACTIVATION.keys.includes(event.key)) return
        // React delegates Text-targeted events to the parent element; capture must do the same.
        const target = event.target
        const button = (target?.closest ? target : target?.parentElement)?.closest?.(PAGE.buttonTag)
        if (!button?.querySelector?.(PAGE.brandName) || button.hasAttribute(PAGE.brandControl)) return
        event.preventDefault()
        event.stopImmediatePropagation()
      }
      const events = [...BRAND_ACTIVATION.pointerEvents, ...BRAND_ACTIVATION.keyEvents]
      for (const type of events) document.addEventListener(type, blockUnownedBrand, true)
      return () => {
        for (const type of events) document.removeEventListener(type, blockUnownedBrand, true)
        observer.disconnect()
        visibility?.disconnect()
        reduced.removeEventListener(REMOVAL.change, clearExits)
        clearExits()
        unsubscribe()
        for (const node of marked) node.removeAttribute(PAGE.hidden)
      }
    }

    /** Borrow the closed drawer's interactivity and dialog role, never its state or modal handlers.
     * React doesn't reapply an unchanged prop on resize/unload, so return it explicitly, but
     * only if the column still belongs to a CLOSED drawer (never strand an open drawer inert).
     */
    function mountDrawerBar(media, active) {
      const { hook } = PAGE
      const closed = `${hook.frame}${hook.drawer}${hook.collapsed}${hook.column}`
      const eligible = `[${PAGE.root}]:not(${hook.windows}) ${closed}`
      let leased = null
      let navigation = null
      const restoreRole = () => {
        // React removes the native role itself when leaving drawer mode.
        if (navigation?.getAttribute('role') === 'navigation' && navigation.closest(hook.drawer)) navigation.setAttribute('role', 'dialog')
        navigation = null
      }
      const restore = () => {
        restoreRole()
        if (leased?.matches(closed)) {
          if (leased.contains(document.activeElement)) leased.parentElement.querySelector('[data-sidebar-opener]')?.focus({ preventScroll: true })
          leased.inert = true
        }
        leased = null
      }
      const sync = () => {
        const next = media.matches ? document.querySelector(eligible) : null
        if (next !== leased) restore()
        if (next?.inert) {
          leased = next
          next.inert = false
        }
        active.set(leased !== null)
        const root = leased?.querySelector(hook.sidebar)
        if (root !== navigation) restoreRole()
        if (root?.getAttribute('role') === 'dialog') {
          navigation = root
          root.setAttribute('role', 'navigation')
        }
      }
      // React can mount/replace the frame after the page plugin. Ignore ordinary chat content
      // mutations as long as the leased column is connected; only layout attributes can end it.
      const observer = new MutationObserver(records => {
        if (!media.matches || (navigation?.isConnected && records.every(r => r.type === 'childList'))) return
        sync()
      })
      observer.observe(document.body, { subtree: true, childList: true, attributes: true,
        attributeFilter: ['data-sidebar-collapsed', 'data-sidebar-drawer', 'inert'] })
      media.addEventListener('change', sync)
      sync()
      return () => { observer.disconnect(); media.removeEventListener('change', sync); restore() }
    }

    /**
     * The narrow sheet (barRules: the expanded sidebar over the conversation on a narrow, non-drawer
     * frame): a press outside it (the conversation gutter) or Escape closes it through DSH's public
     * toggle, and focus moves into it when it opens. Nothing happens in any other layout.
     */
    function mountSheet(ctx, drawerBar) {
      const media = window.matchMedia(PAGE.narrow.query)
      // The same scope as barRules: without `:has()` support there is no sheet restyle to manage.
      if (!CSS.supports(PAGE.hasSupport)) return () => {}
      const frame = () => document.querySelector(PAGE.hook.frame)
      const column = () => document.querySelector(PAGE.hook.sidebar)?.closest(`${PAGE.hook.frame}>*`) ?? null
      const open = () => {
        const f = frame()
        return media.matches && !document.documentElement.matches(PAGE.hook.windows) && f !== null && !f.matches(PAGE.hook.drawer) && !f.matches(PAGE.hook.collapsed)
      }
      const close = () => { if (open()) ctx.layout.toggleSidebar() }
      // Only the gutter (the layout frame outside the sheet) closes it: a press in a portalled
      // surface the sheet opened (DSH's Settings dialog, a tooltip, a menu) lies outside the frame.
      // The press that closes the sheet is consumed: its click must not also act on the conversation
      // control under the gutter.
      let swallowClick = false
      const pointer = (event) => {
        // A press that ended without a click (a drag) must not swallow a later, unrelated click.
        swallowClick = false
        if (!open() || !frame()?.contains(event.target) || column()?.contains(event.target) !== false) return
        event.preventDefault()
        event.stopPropagation()
        swallowClick = true
        close()
      }
      const click = (event) => {
        if (!swallowClick) return
        swallowClick = false
        event.preventDefault()
        event.stopPropagation()
      }
      // Escape while focus is in the sheet (or nowhere), after DSH's own handlers: a dialog or menu
      // that handles its Escape first marks it handled, and the sheet stays.
      const key = (event) => {
        const focus = document.activeElement
        if (event.key !== SHEET.escape || event.isComposing || event.defaultPrevented || !open() || !(focus === document.body || column()?.contains(focus))) return
        event.preventDefault()
        close()
      }
      // Chromium leaves a partially visible panel clipped on Tab. Reveal only that button
      // in its own scrollport, without moving the page or intercepting the host's keys.
      const panel = `[${PAGE.root}]:not(${PAGE.hook.windows}) ${PAGE.hook.frame}${PAGE.hook.collapsed} ${PAGE.hook.sidebar}>nav>button`
      const reveal = ({ target }) => {
        if (!media.matches || !target.matches?.(panel)) return
        const nav = target.parentElement
        const box = target.getBoundingClientRect(), clip = nav.getBoundingClientRect()
        if (box.left < clip.left) nav.scrollLeft += box.left - clip.left
        else if (box.right > clip.right) nav.scrollLeft += box.right - clip.right
      }
      document.addEventListener('focusin', reveal)
      const releaseDrawerBar = mountDrawerBar(media, drawerBar)
      // Hold barRules' instant mark past the frame that restyles the column: a resize handler can
      // flush style before this change event, and the mark must also cover the following frame.
      let settle = 0
      const instant = () => {
        const root = document.documentElement
        root.setAttribute(PAGE.narrow.instant, '')
        cancelAnimationFrame(settle)
        const after = left => { settle = requestAnimationFrame(() => left > 1 ? after(left - 1) : root.removeAttribute(PAGE.narrow.instant)) }
        after(PAGE.narrow.settleFrames)
      }
      media.addEventListener('change', instant)
      let wasOpen = open()
      const syncSheet = () => {
        const now = open()
        if (now === wasOpen) return
        wasOpen = now
        // Respond to committed state, not a queued frame which can outlive a reversal.
        const col = column()
        if (!col || !media.matches || col.closest(PAGE.hook.drawer)) return
        if (now && col.contains(document.activeElement)) return
        if (!now && document.activeElement !== document.body && !col.contains(document.activeElement)) return
        const toggle = col.querySelector(SHEET.toggle) ?? col.querySelector(SHEET.focusable)
        toggle?.focus({ preventScroll: true })
      }
      const observer = new MutationObserver(syncSheet)
      media.addEventListener('change', syncSheet)
      observer.observe(document.body, { subtree: true, attributes: true, attributeFilter: ['data-sidebar-collapsed', 'data-sidebar-drawer'] })
      document.addEventListener(SHEET.pointerdown, pointer, true)
      document.addEventListener(SHEET.click, click, true)
      document.addEventListener(SHEET.keydown, key)
      return () => {
        observer.disconnect()
        media.removeEventListener('change', syncSheet)
        media.removeEventListener('change', instant)
        cancelAnimationFrame(settle)
        document.documentElement.removeAttribute(PAGE.narrow.instant)
        releaseDrawerBar()
        document.removeEventListener('focusin', reveal)
        document.removeEventListener(SHEET.pointerdown, pointer, true)
        document.removeEventListener(SHEET.click, click, true)
        document.removeEventListener(SHEET.keydown, key)
      }
    }

    /**
     * Keeps `appearance` (a cell of `{look, drawn}`) on the main session's look: its chosen icon and theme colour in
     * core's settings form (followed live) over main's drawing, the candidate (`mainIcon`, a cell), and publishes it
     * on <html> (syncAppearance) until disposed. The cell stays null while the look is not certain (the
     * appearance-settings region, with `drawing` for main's icon), so a refresh never shows the default look before
     * the saved one.
     */
    function mountAppearance(ctx, mainIcon, drawing, appearance) {
      const settings = appearanceSettings(ctx.configForms, AVATAR.settings, drawing)
      const sync = () => {
        if (settings.waiting()) return
        const drawn = mainIcon.get()
        const look = appearanceLookOf(appearanceChoiceOf(settings.snapshot()?.value, drawn), drawn)
        const current = appearance.get()
        if (current !== null && current.drawn === drawn && JSON.stringify(current.look) === JSON.stringify(look)) return
        appearance.set(Object.freeze({ look, drawn }))
        syncAppearance(document.documentElement, look, drawn)
      }
      sync()
      const stops = [settings.subscribe(sync), mainIcon.subscribe(sync)]
      return () => {
        for (const stop of stops) stop()
        syncAppearance(document.documentElement, null)
      }
    }

    /**
     * Keeps `cell` on main's self-drawn icon (drawnIconOf over core's strip frame `mainIcon`). The
     * strip topic arrives on fishball-ui's one page stream (DRAWN.stream), so this adds no connection;
     * the service is another plugin's, so it is awaited with `ctx.inject` and followed while it is
     * there. A lost stream keeps the last icon (presentation only); an older core without the field
     * reads none, and so does a DSH without fishball-ui (no drawing candidate then). `heard` (a cell) turns true
     * with the first frame that awaits no board, after `cell` has its icon, and when the stream has given up, so none
     * will come. A frame that does not tell the drawing (appearanceDrawingTold) leaves `cell` as it is.
     */
    function mountMainIcon(ctx, cell, heard) {
      const settle = () => { if (!heard.get()) heard.set(true) }
      const take = (frame) => {
        const next = appearanceDrawingTold(frame) ? drawnIconOf(isDrawnRecord(frame) ? frame[DRAWN.stream.field] : null) : cell.get()
        if (!sameDrawn(next, cell.get())) cell.set(next)
        if (!appearanceBoardAwaited(frame)) settle()
      }
      const health = (word) => { if (word === DRAWN.stream.closed) settle() }
      if (typeof ctx.inject !== 'function') return () => {}
      const fiber = ctx.inject([DRAWN.stream.client], (inner) => {
        inner.effect(() => inner.get(DRAWN.stream.client).subscribe(DRAWN.stream.topic, { frame: take, health }), PAGE.name + ': main icon')
      })
      return () => { void fiber.dispose() }
    }

    /** Direct calls record JSON text; a PTC dispatch records already normalized arguments. */
    function messageOf(args) {
      if (typeof args === 'string') {
        try { args = JSON.parse(args) } catch { return null }
      }
      const text = args?.[MESSAGE.argument]
      return typeof text === 'string' && text.trim() !== '' ? text : null
    }

    function phaseOf(cutover, turn) {
      if (cutover === null || !Number.isSafeInteger(turn) || turn < 1) return MESSAGE.phase.unknown
      return turn <= cutover.lastLegacyTurn ? MESSAGE.phase.legacy : MESSAGE.phase.direct
    }

    const blockTexts = blocks => blocks.filter(block => block?.type === MESSAGE.textBlock && typeof block.text === 'string')
      .map(block => block.text)

    function messageNode(context, { text, visibility, turn, phase, seq }) {
      if (text === null || context.start === undefined) return null
      const location = context.start.location
      const current = context.current.get(MESSAGE.target)
      if (current?.data.text === text && current.location === location && current.visibility === visibility) return current
      return {
        key: context.key, kind: MESSAGE.kind, id: context.id, target: MESSAGE.target,
        anchorSeq: phase === MESSAGE.phase.legacy ? seq + MESSAGE.anchorOffset : seq,
        location, visibility, groupTree: MESSAGE.groupTree,
        data: Object.freeze({ text, turn, phase, seq }),
      }
    }

    function sentText(data) {
      const text = data?.meta?.[MESSAGE.meta]
      return typeof text === 'string' && text.trim() !== '' ? text : null
    }

    // Surface replacements can copy tool metadata; they are model-only, not new sends.
    function isSentResult(event) {
      const { data } = event
      return event.surfaceOp === MESSAGE.append && data?.message?.isError !== true && sentText(data) !== null
    }
    function isSentProgramResult(event) {
      const { data } = event
      return data?.name === MESSAGE.tool && data.isError === false && sentText(data) !== null
    }
    function directReplySeq(event) {
      const seq = event.data?.assistantSeq
      return Number.isSafeInteger(seq) ? seq : null
    }
    /**
     * DSH rc.2 messageDefinition claims the admitted id, not the submission echo. Mirror
     * conversationContextKey(kind, id), which ChatNodeSeat exposes unchanged on user rows.
     * A next-step claim becomes a steering seat with the same durable key and bubble.
     */
    function publishedMessageKey(event) {
      if (!event) return null
      if (event.type === HIDDEN_INPUT.event && event.surfaceOp === MESSAGE.append
        && event.data?.source?.kind === OWNER.source && event.data.id != null) {
        return `${OWNER_KEY}${event.data.id}`
      }
      if (event.type === MESSAGE.event.result && isSentResult(event)) return MESSAGE.sendKey(event.seq)
      if (event.type === MESSAGE.event.programResult && isSentProgramResult(event)) return MESSAGE.sendKey(event.seq)
      if (event.type === MESSAGE.event.reply) { const seq = directReplySeq(event); return seq === null ? null : MESSAGE.directKey(seq) }
      return null
    }

    /**
     * Restored sends use the settlement itself: its metadata survives paging without the start.
     * Legacy calls keep start-based bubbles, with UNKNOWN_TOOL retracted. The native tool
     * Definition still consumes the events independently of Fishball’s presentation.
     */
    function messageDefinition() {
      const match = (event) => event.data?.name === MESSAGE.tool
        ? { id: String(event.data.subCallId ?? event.data.callId), role: MESSAGE.role.start }
        : null
      const sent = ({ seq }) => ({ id: MESSAGE.sendKey(seq), role: MESSAGE.role.start })
      return {
        kind: MESSAGE.kind,
        target: MESSAGE.target,
        match: {
          [MESSAGE.event.direct]: match,
          [MESSAGE.event.program]: match,
          [MESSAGE.event.result]: (event) => {
            if (isSentResult(event)) return sent(event)
            const { data } = event
            return data?.message?.isError === true && data.error?.code === MESSAGE.unknownTool
              && typeof data.message.toolCallId === 'string' ? { id: data.message.toolCallId, role: MESSAGE.role.update } : null
          },
          [MESSAGE.event.programResult]: (event) => isSentProgramResult(event) ? sent(event) : null,
          [MESSAGE.event.assistant]: ({ seq }) => ({ id: MESSAGE.directKey(seq), role: MESSAGE.role.start }),
          [MESSAGE.event.reply]: (event) => {
            const seq = directReplySeq(event)
            return seq === null ? null : { id: MESSAGE.directKey(seq), role: MESSAGE.role.update }
          },
        },
        // Pair the host's durable decision with the original assistant event. The marker has no
        // prose; a history window containing only one half cannot produce a reply. Suppress publish
        // until a marker arrives, not when intermediate assistant messages settle.
        start: (_context, match) => {
          const { event, location } = match
          if (event.type === MESSAGE.event.assistant) return { phase: MESSAGE.phase.direct, ready: false,
            seq: event.seq, turn: event.data.turn }
          const settled = event.type === MESSAGE.event.result || event.type === MESSAGE.event.programResult
          return { phase: settled ? MESSAGE.phase.sent : MESSAGE.phase.legacy, ready: true,
            text: settled ? sentText(event.data) : messageOf(event.data.arguments),
            seq: event.seq, turn: event.data.turn ?? location?.turn?.turn, visibility: MESSAGE.visibility.visible }
        },
        update: (context, { event }) => {
          const { state } = context
          if (state.phase === MESSAGE.phase.direct) return event.type === MESSAGE.event.reply && state.turn === event.data.turn
            ? { ...state, ready: true } : state
          return event.type === MESSAGE.event.result ? { ...state, visibility: MESSAGE.visibility.hidden } : state
        },
        publication: ({ event }) => event.type === MESSAGE.event.assistant ? 'none' : 'immediate',
        buildViewNode(context) {
          const { state } = context
          if (!state?.ready) return null
          if (state.phase !== MESSAGE.phase.direct) return messageNode(context, state)
          const blocks = context.start?.event.data.message?.content
          if (!Array.isArray(blocks)) return null
          const text = blockTexts(blocks).join(MESSAGE.paragraph)
          return text.trim() === '' ? null : messageNode(context, { ...state, text, visibility: MESSAGE.visibility.visible })
        },
      }
    }

    /**
     * Connector event messages kept out of the user-visible chat (the user, 2026-11-30: managed
     * sessions' questions, permission requests and reports reach the user only through Fishball's
     * own words). The events stay in Fishball's context; only DSH's row for them goes. DSH's chat
     * Definition `input-message` draws every `user/message` whose source is not the user as a
     * collapsed context row, or as an expandable "Request" header when it woke the turn
     * (dsh-client-ui-chat). A message is hidden when its `data.source` carries every field of one
     * `sources` pattern; this classic module can import no package module, so they restate their
     * owners' values, and the root `tests/client-constants-parity.test.mjs` checks each against its owner:
     * - `fishball-event`: core's contracts/constants.js MESSAGE.sourceKind, the event batch
     *   messages src/events/delivery.js builds;
     * - `fishball-notice` (core's src/manager/notice-source.js PLUGIN_NOTICE_SOURCE `kind`) from `fishball-core-pending-requests` (core's src/manager/pending-requests.js
     *   PENDING_REQUESTS.pluginId, taken from fishball-shared's wake-source.js WAKE_PRODUCER): core's turn-end reminder of undecided managed-session requests,
     *   sent through manager.notify, whose source is `{kind: 'fishball-notice', form: 'plugin', pluginId}`
     *   (src/manager/service.js noticeMessage);
     * - the amenities' notice senders, by `pluginId`: fishball-heartbeat's NAMESPACE
     *   (src/constants.js, taken from WAKE_PRODUCER), fishball-taskboard's NAMESPACE (src/constants/host.js).
     * Heartbeat and taskboard wakes are internal.
     * The user's own messages, card answers, reminders and other plugin notices keep DSH's rows.
     */
    const HIDDEN_INPUT = Object.freeze({
      kind: 'fishball-hidden-input', event: 'user/message',
      sources: Object.freeze([
        Object.freeze({ kind: 'fishball-event' }),
        ...['fishball-core-pending-requests', 'fishball-heartbeat', 'fishball-taskboard']
          .map(pluginId => Object.freeze({ kind: 'fishball-notice', pluginId })),
      ]),
      // A legacy hidden input has no presentation state.
      state: Object.freeze({}),
    })

    const isHiddenSource = (source) => HIDDEN_INPUT.sources.some((pattern) => Object.entries(pattern).every(([key, value]) => source?.[key] === value))

    const claimInput = data => ({ id: String(data.id), role: MESSAGE.role.start, exclusive: true })

    /**
     * Claims each hidden message on the chat target (`exclusive`, ui-conversation
     * ConversationMatchResult): DSH's `input-message` then never receives it and the chat fallback
     * does not run, so no row is drawn. It builds no Node at all, from the start: DSH throws when a
     * Definition withdraws a Node it once built. On a DSH without `exclusive` support the rows still
     * show (no failure). The turn retains its message_user bubbles.
     * Two Definitions claiming one event on one target make DSH throw: no other plugin may claim
     * these sources on `chat` (DSH's own user-question-reply claim is a different source kind).
     */
    function hiddenInputDefinition() {
      return {
        kind: HIDDEN_INPUT.kind,
        target: MESSAGE.target,
        match: {
          [HIDDEN_INPUT.event]: (event) => isHiddenSource(event.data?.source)
            ? claimInput(event.data)
            : null,
        },
        start: () => HIDDEN_INPUT.state,
        buildViewNode: () => null,
      }
    }

    // Claims are exclusive even for a newer or unreadable version: the host's generic input
    // and fallback rows would otherwise display the entire payload.
    function wakeInputDefinition() {
      return {
        kind: WAKE_INPUT.kind,
        target: MESSAGE.target,
        match: {
          [HIDDEN_INPUT.event]: ({ data, surfaceOp }) => surfaceOp === MESSAGE.append && data?.source?.kind === WAKE_INPUT.source
            ? claimInput(data) : null,
        },
        start: (_context, { event }) => projectWake(event.data),
        buildViewNode({ key, id, start, state }) {
          if (!state?.rows?.length) return null
          return {
            key, id, kind: WAKE_INPUT.kind, target: MESSAGE.target, anchorSeq: start.event.seq,
            location: start.location, visibility: MESSAGE.visibility.visible, groupTree: WAKE_INPUT.groupTree, data: state,
          }
        },
      }
    }

    function visibleWakeItem(item) {
      if (item.ref !== undefined && (!item.ref || typeof item.ref !== 'object' || Array.isArray(item.ref))) return false
      if (HIDDEN_INPUT.sources.some(pattern => pattern.pluginId === item.source)) return false
      switch (item.origin) {
        case WAKE_INPUT.answer: return item.class === WAKE_INPUT.context
        case WAKE_INPUT.schedule: return item.class === WAKE_INPUT.ordinary
        case WAKE_INPUT.plugin: return item.class === WAKE_INPUT.ordinary || item.class === WAKE_INPUT.context
        default: return false
      }
    }

    // Only copied display fields reach the Node (including its JSON fallback). Check every
    // half-open range in order: even a hidden item's blocks must not overlap a public one.
    function projectWake({ source, content }) {
      if (source.version !== WAKE_INPUT.version || !Array.isArray(source.items) || !Array.isArray(content)) return HIDDEN_INPUT.state
      const rows = []
      const summaries = []
      let previousSeq = WAKE_INPUT.beforeFirstSeq
      let end = 0
      let answers
      for (const item of source.items) {
        if (!Number.isSafeInteger(item?.seq) || item.seq <= previousSeq || typeof item.source !== 'string' || !item.source
          || typeof item.key !== 'string' || !item.key) return HIDDEN_INPUT.state
        previousSeq = item.seq
        if (item.blocks === undefined) continue
        if (!Array.isArray(item.blocks) || item.blocks.length !== WAKE_INPUT.rangeLength) return HIDDEN_INPUT.state
        const [start, next] = item.blocks
        if (!Number.isSafeInteger(start) || !Number.isSafeInteger(next) || start < end || next < start || next > content.length) return HIDDEN_INPUT.state
        end = next
        const exchange = item.ref?.[EXCHANGE.meta]
        if (exchange) rows.push({ seq: item.seq, exchange })
        if (!visibleWakeItem(item)) continue
        const blocks = content.slice(start, end)
        if (item.class === WAKE_INPUT.context && blocks[0]?.text === WAKE_INPUT.header) blocks.shift()
        const texts = blockTexts(blocks)
        if (item.origin === WAKE_INPUT.answer) {
          if (!answers) {
            answers = { seq: item.seq, origin: item.origin, attachments: [] }
            rows.push(answers)
          }
          // Remove each machine envelope before grouping, not just the last one.
          for (const summary of texts.map(answerSummary)) if (summary.trim()) summaries.push(summary)
          appendAttachments(answers.attachments, blocks)
        } else {
          const text = texts.join(WAKE_INPUT.blockSeparator)
          if (text.trim()) rows.push({ seq: item.seq, origin: item.origin, text })
        }
      }
      if (answers) answers.text = summaries.join(MESSAGE.paragraph)
      return { rows: rows.filter(row => row.text || row.attachments?.length || row.exchange) }
    }

    // DSH's UserContent factory needs only the answer's own admitted attachments.
    function appendAttachments(attachments, blocks) {
      for (const block of blocks) {
        if (block?.type === WAKE_INPUT.image && block.attachment) {
          attachments.push({ type: block.type, image: { attachment: block.attachment } })
        } else if (block?.type === WAKE_INPUT.file && block.attachment) {
          attachments.push({ type: block.type, file: block.attachment })
        }
      }
    }

    function WakeNotice({ row, t }) {
      const [open, setOpen] = React.useState(false)
      const label = row.origin === WAKE_INPUT.schedule ? WAKE_INPUT.scheduleLabel : WAKE_INPUT.pluginLabel
      return h(DisclosureRow, { title: t(label), open, expandable: true, expandOnRowClick: true, onToggle: () => setOpen(value => !value) },
        h('div', { [WAKE_INPUT.noticeBody]: '' }, row.text))
    }

    /** The asking conversation's row, at the result of the tool call that asked. */
    function exchangeDefinition() {
      const match = ({ data }) => (data?.meta?.[EXCHANGE.meta] ? { id: data.meta[EXCHANGE.meta].id, role: MESSAGE.role.start } : null)
      return {
        kind: EXCHANGE.kind,
        target: MESSAGE.target,
        match: { [MESSAGE.event.result]: match, [MESSAGE.event.programResult]: match },
        start: (_context, { event }) => event.data.meta[EXCHANGE.meta],
        buildViewNode: ({ key, id, start, state }) => ({
          key, id, kind: EXCHANGE.kind, target: MESSAGE.target, anchorSeq: start.event.seq,
          location: start.location, visibility: MESSAGE.visibility.visible, groupTree: MESSAGE.groupTree, data: state,
        }),
      }
    }

    /** Who asked whom; opened, the question and its answer as the board has them now. */
    function ExchangeRow({ exchange: { id, from, to }, text }) {
      const [open, setOpen] = React.useState(false)
      const [exchange, setExchange] = React.useState(null)
      const nameOf = project => (project.id === EXCHANGE.main ? EXCHANGE.mainName : project.name)
      React.useEffect(() => {
        if (!open) return
        void fetch(new URL(EXCHANGE.route(id), document.baseURI), { credentials: 'same-origin', cache: 'no-store' })
          .then(response => response.json()).then(body => setExchange(body.exchange ?? null))
      }, [open, id])
      const said = (project, words) => words === undefined ? null
        : h('div', { [WAKE_INPUT.noticeBody]: '' }, h('strong', null, nameOf(project)), '\n' + words)
      return h(DisclosureRow, { title: text.asked(nameOf(from), nameOf(to)), open, expandable: true, expandOnRowClick: true, onToggle: () => setOpen(value => !value) },
        exchange && said(from, exchange.question), exchange && said(to, exchange.answer))
    }

    function WakeInputView({ node, t, text, renderFactorySlot, loadImage }) {
      return node.data.rows.map(row => row.exchange ? h(ExchangeRow, { key: row.seq, exchange: row.exchange, text }) : row.origin === WAKE_INPUT.answer
        ? h('div', { key: row.seq, [WAKE_INPUT.answerRow]: '' }, renderFactorySlot(WAKE_INPUT.userContent, {
          content: { text: row.text, attachments: row.attachments, extraBlocks: [] }, facts: {}, interactive: true, loadImage,
        }))
        : h(WakeNotice, { key: row.seq, row, t }))
    }

    const nowMs = () => (typeof performance !== 'undefined' && typeof performance.now === 'function' ? performance.now() : Date.now())
    const reducedMotion = () => window.matchMedia?.(BUBBLE_MOTION.reducedQuery)?.matches === true
    /** Damped spring progress at t seconds (0 -> 1), matching client.asks-motion.js. */
    function dampedSpring(t, { zeta, hz }) {
      const w = 2 * Math.PI * hz
      const wd = w * Math.sqrt(1 - zeta * zeta)
      return 1 - Math.exp(-zeta * w * t) * (Math.cos(wd * t) + (zeta * w / wd) * Math.sin(wd * t))
    }
    /**
     * Run frame(seconds) for ms using rAF raced with a timer (so background windows settle),
     * calling done once at the end. Calling the stopper cancels pending frames/timers and runs onStop.
     */
    function runMotion(ms, frame, done, onStop) {
      const start = nowMs()
      let stopped = false
      let rafId = null
      let timerId = null
      const clearScheduled = () => {
        if (rafId !== null) { cancelAnimationFrame(rafId); rafId = null }
        if (timerId !== null) { clearTimeout(timerId); timerId = null }
      }
      const schedule = (callback) => {
        let fired = false
        const once = () => {
          if (fired || stopped) return
          fired = true
          clearScheduled()
          callback()
        }
        rafId = typeof requestAnimationFrame === 'function' ? requestAnimationFrame(once) : null
        if (!fired && !stopped) timerId = setTimeout(once, BUBBLE_MOTION.tickMs)
      }
      const step = () => {
        if (stopped) return
        const elapsed = Math.min(Math.max(BUBBLE_MOTION.minElapsedMs, nowMs() - start), ms)
        frame(elapsed / BUBBLE_MOTION.msPerSecond)
        if (elapsed < ms) schedule(step)
        else done()
      }
      step()
      return () => {
        if (stopped) return
        stopped = true
        clearScheduled()
        onStop()
      }
    }
    /** Animate only the outer bubble wrapper once; leave Markdown children untouched. */
    function animateBubbleEnter(element, onFinish) {
      if (!element?.style) return () => {}
      const finish = () => {
        element.style.opacity = BUBBLE_MOTION.clearStyle
        element.style.transform = BUBBLE_MOTION.clearStyle
        element.removeAttribute?.(BUBBLE_MOTION.enteringAttr)
        onFinish?.()
      }
      element.setAttribute?.(BUBBLE_MOTION.enteringAttr, BUBBLE_MOTION.clearStyle)
      return runMotion(BUBBLE_MOTION.ms, (t) => {
        const opacity = Math.min(BUBBLE_MOTION.fullOpacity, t / BUBBLE_MOTION.fadeForSeconds)
        const offset = BUBBLE_MOTION.dyPx * (BUBBLE_MOTION.fullProgress - dampedSpring(t, BUBBLE_MOTION))
        element.style.opacity = String(opacity)
        element.style.transform = `translateY(${offset}${BUBBLE_MOTION.transformUnit})`
      }, finish, finish)
    }
    /**
     * Per-session bubble entrance tracker: seeds a baseline from the history snapshot and rebuilds
     * it on session switch, view re-entry or eventSource replace, so only post-baseline live
     * publications (owner inputs, active sends and selected direct replies) enter once.
     */
    function createBubbleEntrance(ctx) {
      const sessions = new Map()
      const movingOwners = new Map()
      function stopOwners() {
        for (const stop of movingOwners.values()) stop()
      }
      let activeSession = null
      let activeSource
      let lastSnapshot
      const stateOf = (sessionId) => {
        let state = sessions.get(sessionId)
        if (!state) { state = { seen: new Set(), pending: new Set() }; sessions.set(sessionId, state) }
        return state
      }
      const seedBaseline = (sessionId, entries) => {
        stopOwners()
        const state = stateOf(sessionId)
        state.pending.clear()
        if (!Array.isArray(entries)) return
        for (const entry of entries) {
          const key = publishedMessageKey(entry?.event)
          if (key !== null) state.seen.add(key)
        }
      }
      function observe(sessionId, eventSource) {
        if (!sessionId || !eventSource) return
        const snapshot = eventSource.getSnapshot()
        if (!snapshot) return
        if (sessionId !== activeSession || eventSource !== activeSource) {
          activeSession = sessionId
          activeSource = eventSource
          lastSnapshot = snapshot
          seedBaseline(sessionId, snapshot.entries)
          return
        }
        if (snapshot === lastSnapshot) return
        lastSnapshot = snapshot
        const change = snapshot.change
        if (!change || change.kind === BUBBLE_MOTION.change.replace) {
          seedBaseline(sessionId, snapshot.entries)
          return
        }
        const state = stateOf(sessionId)
        if (change.kind === BUBBLE_MOTION.change.prepend) {
          for (const entry of change.entries ?? []) {
            const key = publishedMessageKey(entry?.event)
            if (key !== null) { state.pending.delete(key); state.seen.add(key) }
          }
          return
        }
        if (change.kind === BUBBLE_MOTION.change.append) {
          for (const entry of change.entries ?? []) {
            const key = publishedMessageKey(entry?.event)
            if (key !== null && !state.seen.has(key)) state.pending.add(key)
          }
        }
      }
      function resetBaseline(sessionId, eventSource) {
        if (!sessionId) return
        const state = stateOf(sessionId)
        state.pending.clear()
        const source = eventSource ?? ctx.sessions.binding?.(sessionId)?.eventSource
        if (!source) return
        const snapshot = source.getSnapshot()
        if (!snapshot) return
        if (sessionId === activeSession && source === activeSource) lastSnapshot = snapshot
        seedBaseline(sessionId, snapshot.entries)
      }
      function detach() { stopOwners(); activeSession = null; activeSource = undefined; lastSnapshot = undefined }
      function reconcileOwners(scope) {
        if (!scope) { stopOwners(); return }
        for (const [element, stop] of movingOwners) if (!scope.contains(element)) stop()
        const state = sessions.get(activeSession)
        if (!state || !Array.from(state.pending).some(key => key.startsWith(OWNER_KEY))) return
        for (const seat of scope.querySelectorAll(OWNER_ROWS)) {
          const key = seat.getAttribute(OWNER.flowKey)
          if (!state.pending.has(key)) continue
          const bubble = seat.querySelector(OWNER.bubble)
          // Attachment-only content has no bubble. Consume its key once the native stack mounts.
          if (!bubble && !seat.querySelector(OWNER.attachments)) continue
          const stop = enter(activeSession, key, bubble)
          if (stop) movingOwners.set(bubble, stop)
        }
      }
      function enter(sessionId, key, element) {
        if (!sessionId || !key) return undefined
        const source = ctx.sessions.binding?.(sessionId)?.eventSource
        if (source) observe(sessionId, source)
        const state = sessions.get(sessionId)
        if (!state || !state.pending.has(key)) return undefined
        state.pending.delete(key)
        state.seen.add(key)
        if (!element || reducedMotion()) return undefined
        return animateBubbleEnter(element, () => movingOwners.delete(element))
      }
      function dispose() { sessions.clear(); detach() }
      return Object.freeze({ observe, resetBaseline, detach, enter, reconcileOwners, dispose })
    }

    /** One message Node: Fishball's bubble around DSH's own Markdown, with the chat's labels. */
    function MessageNodeView({ node, t, fileMentions, sessionId, entrance }) {
      const bubbleRef = React.useRef(null)
      const messageKey = node.id ?? node.key
      React.useLayoutEffect(() => {
        const element = bubbleRef.current
        if (!element || !entrance || !sessionId || !messageKey) return undefined
        return entrance.enter(sessionId, messageKey, element)
      }, [entrance, sessionId, messageKey])
      const labels = React.useMemo(() => {
        const L = MESSAGE.labels
        return { code: { copyLabel: t(L.copy), copiedLabel: t(L.copied), toolbarLabels: { codeLabel: t(L.code), wrapLabel: t(L.wrap), unwrapLabel: t(L.unwrap) } }, footnotes: t(L.footnotes) }
      }, [t])
      // Opt this custom bubble into DSH's text interactions. DSH owns the quote pill,
      // composer insertion and Markdown serialization, just as for its native bubbles.
      // ChatView's MarkdownDelegateProvider resolves local image paths through DSH's file API.
      return h('div', { ref: bubbleRef, [MESSAGE.bubble]: '', [MESSAGE.textInteractionSource]: '',
        ...(node.data.phase === MESSAGE.phase.sent ? { [MESSAGE.sent]: '' } : {}),
        ...(node.data.phase === MESSAGE.phase.direct ? { [MESSAGE.final]: '' } : {}) }, h(MarkdownText, { text: node.data.text, labels, fileMentions }))
    }

    // DSH skips [hidden] rows when choosing scroll and paging anchors. Its own grouping
    // can remove hidden or set hidden="until-found"; leave host-owned attributes intact.
    function hideSeat(seat, owned) {
      if (seat.hasAttribute(CHAT.hidden)) return
      seat.setAttribute(CHAT.hidden, '')
      owned.add(seat)
    }
    function restoreSeat(seat, owned) {
      if (owned.delete(seat) && seat.getAttribute(CHAT.hidden) === '') seat.removeAttribute(CHAT.hidden)
    }

    const holdsChatRow = (node) => node.nodeType === Node.ELEMENT_NODE && (node.matches(CHAT_RELEVANT) || node.querySelector(CHAT_RELEVANT) !== null)
    function chatRecord(record) {
      if (record.type === 'attributes') return record.attributeName === PAGE.ready || record.attributeName === PAGE.mainView || record.attributeName === PAGE.projectView || record.attributeName === MESSAGE.final
        || record.target.matches(CHAT_RELEVANT)
      return [...record.addedNodes].some(holdsChatRow) || [...record.removedNodes].some(holdsChatRow)
    }

    function mountChatVisibility(ctx, manager, entrance, project) {
      const owned = new Set()
      const anchorAliases = new Map()
      const activeSession = () => document.documentElement.hasAttribute(PAGE.projectView) && project.get() !== null
        ? project.get().sessionId : manager.get()
      function reconcileAnchors(scope, sessionId, next) {
        const aliases = new Map()
        const replies = scope?.querySelectorAll(MESSAGE_BUBBLE)
        if (replies?.length && sessionId !== null && ctx.sessions.binding?.(sessionId)) {
          const chat = ctx.uiConversation.binding?.(sessionId)?.target?.(MESSAGE.target)?.getSnapshot()
          const anchors = new Map(chat?.navigation?.items().map(({ turn, anchorKey }) => [String(turn), anchorKey]))
          const hidden = new Set([...next].map(node => node.getAttribute(CHAT.nodeKey)))
          for (const reply of replies) {
            const seat = reply.closest(MESSAGE_ROW)
            const key = anchors.get(seat?.getAttribute(CHAT.turnOf))
            if (seat && hidden.delete(key)) aliases.set(seat, key)
          }
        }
        // A partial history window can anchor its rail mark to a hidden draft. Give that
        // lookup the first visible reply seat, without changing its exact reading/scroll key.
        for (const [seat, { original, alias }] of anchorAliases) {
          if (aliases.has(seat)) continue
          if (seat.getAttribute(CHAT.nodeKey) === alias) seat.setAttribute(CHAT.nodeKey, original)
          anchorAliases.delete(seat)
        }
        for (const [seat, alias] of aliases) {
          const key = seat.getAttribute(CHAT.nodeKey)
          if (key === null || key === alias) continue
          const prior = anchorAliases.get(seat)
          anchorAliases.set(seat, { original: key === prior?.alias ? prior.original : key, alias })
          seat.setAttribute(CHAT.nodeKey, alias)
        }
      }
      const descriptions = new WeakMap()
      function reconcile() {
        const root = document.documentElement
        const fishballView = root.hasAttribute(PAGE.mainView) || root.hasAttribute(PAGE.projectView)
        const scope = root.hasAttribute(PAGE.ready) && fishballView ? document.querySelector(PAGE.main) : null
        const next = new Set()
        if (scope !== null) {
          // Hidden tooltips can still supply accessible descriptions via IDREF. Drop only the
          // rail mark's reference to its raw outline preview, leaving keyboard navigation intact.
          for (const mark of scope.querySelectorAll(CHAT.railMark)) {
            const id = mark.getAttribute(CHAT.railDescription)
            const tooltip = document.getElementById(id)
            if (tooltip?.matches(HISTORY_PREVIEW)) {
              descriptions.set(mark, id)
              mark.removeAttribute(CHAT.railDescription)
            }
          }
          const turnOf = seat => seat?.getAttribute(CHAT.turnOf)
          for (const seat of scope.querySelectorAll(CHAT.process)) next.add(seat)
          // Legacy start candidates that render nothing must not leave avatars or paging anchors.
          for (const seat of scope.querySelectorAll(MESSAGE_ROW)) {
            if (!seat.querySelector(MESSAGE_BUBBLE)) next.add(seat)
          }
          const finals = new Set([...scope.querySelectorAll(`[${MESSAGE.final}]`)]
            .map(node => turnOf(node.closest(MESSAGE_ROW))))
          // DSH's footer falls back to older nonempty prose. Actions are valid only for the
          // released final (then it is also DSH's last nonempty response).
          for (const tail of scope.querySelectorAll(CHAT.tail)) {
            const turn = turnOf(tail)
            if (!finals.has(turn)) {
              // Leave the extension slot mounted for native action cards and deliverables.
              for (const actions of tail.querySelectorAll(CHAT.tailActions)) next.add(actions)
            }
          }
        }
        reconcileAnchors(scope, scope === null ? null : activeSession(), next)
        entrance.reconcileOwners(scope)
        for (const seat of owned) if (!next.has(seat)) restoreSeat(seat, owned)
        for (const seat of next) hideSeat(seat, owned)
      }
      const observer = new MutationObserver((records) => { if (records.some(chatRecord)) reconcile() })
      observer.observe(document.documentElement, { subtree: true, childList: true, attributes: true, attributeFilter: CHAT_WATCHED })
      const offProject = project.subscribe(reconcile)
      reconcile()
      return () => {
        observer.disconnect()
        offProject()
        for (const mark of document.querySelectorAll(`${PAGE.main} nav button[data-index]`)) {
          const id = descriptions.get(mark)
          if (id !== undefined && document.getElementById(id) && !mark.hasAttribute(CHAT.railDescription)) {
            mark.setAttribute(CHAT.railDescription, id)
          }
        }
        reconcileAnchors(null, null, new Set())
        for (const seat of owned) restoreSeat(seat, owned)
      }
    }

    // One card's part of an envelope: a string cardId and an answers array.
    const isCardAnswers = (value) => typeof value?.cardId === 'string' && Array.isArray(value.answers)
    /**
     * Whether `json` is a card answer's envelope body: `{cards: [{cardId, answers}]}` (one send, every
     * card answered in it; core since 2026-11-30), or the one-card `{cardId, answers}` of earlier
     * builds, still in older conversations' history.
     */
    function isAnswerEnvelope(json) {
      try {
        const value = JSON.parse(json)
        return isCardAnswers(value) || (Array.isArray(value?.cards) && value.cards.length > 0 && value.cards.every(isCardAnswers))
      } catch { return false }
    }

    const envelopeStart = text => text.lastIndexOf(ANSWER_ENVELOPE.separator + ANSWER_ENVELOPE.prefix)

    // The typed member is known to be an answer. Never publish even a damaged envelope;
    // the legacy rule below also sees ordinary user text and must verify its JSON instead.
    function answerSummary(text) {
      const start = envelopeStart(text)
      if (start >= 0) return text.slice(0, start)
      return text.startsWith(ANSWER_ENVELOPE.prefix) ? ANSWER_ENVELOPE.hiddenDisplay : text
    }

    /** The user-text rule that hides a trailing answer envelope (ANSWER_ENVELOPE). */
    const answerEnvelopeRule = Object.freeze({
      id: ANSWER_ENVELOPE.id,
      order: ANSWER_ENVELOPE.order,
      match(text, from) {
        const start = envelopeStart(text)
        if (start < from) return undefined
        const body = text.slice(start + ANSWER_ENVELOPE.separator.length + ANSWER_ENVELOPE.prefix.length)
        if (!isAnswerEnvelope(body)) return undefined
        return { id: ANSWER_ENVELOPE.textNode, start, end: text.length, data: { text: text.slice(start), display: ANSWER_ENVELOPE.hiddenDisplay } }
      },
    })

    /** The validated fragment continuation; an absent or unlisted value is null. */
    function readContinuation() {
      // The fragment body is a query string (`view=settings&lang=zh`); URL parses it as one.
      const query = new URL(CONTINUATION.query + window.location.hash.slice(1), document.baseURI).searchParams
      const pick = ({ name, values }) => {
        const value = query.get(name)
        return values.includes(value) ? value : null
      }
      return Object.freeze({ view: pick(CONTINUATION.view), lang: pick(CONTINUATION.lang) })
    }

    /**
     * Take the applied language out of the address: a refresh loads the address again, and would put the
     * link's language over a choice made in Settings since. The other members keep their exact text, as
     * the fragment may carry login data. The main DSH does not need it to stay: a language change there
     * opens a new document at a new address.
     */
    function forgetLinkLanguage() {
      const url = new URL(window.location.href)
      const isLanguage = member => new URL(CONTINUATION.query + member, document.baseURI).searchParams.has(CONTINUATION.lang.name)
      url.hash = url.hash.slice(1).split(CONTINUATION.separator).filter(member => !isLanguage(member)).join(CONTINUATION.separator)
      window.history.replaceState(window.history.state, '', url)
    }

    /**
     * Apply a link's language once, not as a permanent override of the child's Settings. The address itself says whether
     * a link is still to be applied: `lang` leaves it only once that is done, so a replacement mount takes over a pending
     * read. A link opened again in this tab changes the fragment alone, which loads no new document.
     */
    function applyLanguage(ctx, own) {
      // DSH starts with the browser language, then adopts the saved child preference from this
      // form. A match before that first read (e.g. browser en, saved zh) is only provisional.
      const form = ctx.configForms.get(CONTINUATION.lang.settingsNamespace)
      const follow = () => {
        const { lang } = readContinuation()
        if (lang === null) return
        const snapshot = ctx.locale.getLocale()
        if (snapshot.active !== lang && snapshot.locales.some(locale => locale.id === lang)) ctx.locale.setLocale(lang)
        if (formRead(form)) forgetLinkLanguage()
      }
      if (!formRead(form)) own(onFirstRead(form, follow))
      follow()
      window.addEventListener(CONTINUATION.changed, follow)
      own(() => window.removeEventListener(CONTINUATION.changed, follow))
      // Before that read, a change to another language than the link's is the owner's pick, newer than the link, unless
      // the list of languages changed with it: a language plugin can move the page to the browser's own first language.
      let last = ctx.locale.getLocale()
      own(ctx.locale.subscribe(() => {
        const before = last
        last = ctx.locale.getLocale()
        const picked = last.active !== before.active && last.locales === before.locales
        if (picked && !formRead(form) && ![null, last.active].includes(readContinuation().lang)) forgetLinkLanguage()
      }))
    }

    /**
     * Whether DSH has read a config form's value. Like DSH's own locale adoption (which returns
     * while the value is undefined), this waits for a value: should the locale form never load one,
     * the admission continuation stays provisional and no language swap is animated.
     */
    const formRead = form => form.getSnapshot().value !== undefined
    /** Call onRead once, at the first notification with a value; returns the unsubscriber. */
    function onFirstRead(form, onRead) {
      const unsubscribe = form.subscribe(() => {
        if (!formRead(form)) return
        unsubscribe()
        onRead()
      })
      return unsubscribe
    }

    // Producer contract (fishball-core src/session/route.js): document-relative, native cookie auth, no-store.
    // GET is a read-only lookup (null = no manager yet); POST ensures THE manager and must
    // return an ID. 503/auth/transport/malformed responses reject and never select a guessed
    // or stale session.
    async function requestSession(method, signal, sessionId) {
      const url = new URL(PAGE.route, document.baseURI)
      if (sessionId !== undefined) url.searchParams.set(PAGE.sessionQuery, sessionId)
      const response = await fetch(url, {
        method, credentials: 'same-origin', cache: 'no-store', signal,
      })
      if (!response.ok) throw new Error(PAGE.requestFailed)
      const body = await response.json()
      const id = body?.sessionId
      if (sessionId !== undefined) {
        // Per-session boundary lookup (P4 route): echo must be the exact requested session, else fail closed.
        if (id !== sessionId) throw new Error(PAGE.invalidSession)
      } else if (!(method === PAGE.read && id === null) && (typeof id !== 'string' || !id.trim())) throw new Error(PAGE.invalidSession)
      const boundary = body?.directReply
      const valid = typeof id === 'string' && boundary?.version === MESSAGE.cutoverVersion && boundary.sessionId === id
        && Number.isSafeInteger(boundary.afterSeq) && Number.isSafeInteger(boundary.lastLegacyTurn) && boundary.lastLegacyTurn >= 0
      return { id, boundary: valid ? boundary : null }
    }

    /** One observable value with change listeners; React reads it through useSyncExternalStore. */
    function createCell(initial) {
      let value = initial
      const listeners = new Set()
      return {
        get: () => value,
        set(next) { if (next === value) return; value = next; listeners.forEach(listener => listener()) },
        subscribe(listener) { listeners.add(listener); return () => listeners.delete(listener) },
        clear() { listeners.clear() },
      }
    }
    /**
     * Per-session direct-reply cutover boundaries (PS1/CUI2). Main and each Project conversation
     * keep their own boundary from the session route; none is synthesized from another session.
     * React subscribes through get(sessionId) so a new boundary re-renders only the affected view.
     */
    function createBoundaries() {
      const values = new Map()
      const listeners = new Set()
      const notify = () => { for (const listener of listeners) listener() }
      return {
        get: (sessionId) => (typeof sessionId === 'string' && sessionId !== '' ? values.get(sessionId) ?? null : null),
        set(sessionId, boundary) {
          if (typeof sessionId !== 'string' || sessionId === '') return
          const previous = values.get(sessionId) ?? null
          if (previous === boundary) return
          if (boundary === null) values.delete(sessionId)
          else values.set(sessionId, boundary)
          notify()
        },
        subscribe(listener) { listeners.add(listener); return () => listeners.delete(listener) },
        reset() { if (values.size === 0) return; values.clear(); notify() },
        clear() { listeners.clear(); values.clear() },
      }
    }
    /** The active Fishball conversational session of a viewed DSH session: main or approved Project, else null. */
    function conversationSessionOf(viewedSessionId, mainId, projectTarget, activeView) {
      if (activeView === PAGE.view.project) {
        const viewed = viewedSessionId === undefined ? projectTarget?.sessionId : viewedSessionId
        return projectTarget !== null && viewed === projectTarget.sessionId ? projectTarget.sessionId : null
      }
      if (activeView === PAGE.view.main) {
        if (viewedSessionId === undefined) return mainId
        return mainId !== null && viewedSessionId === mainId ? mainId : null
      }
      return null
    }

    // Normalized bindings (code-sorted, canonical modifier order), so field equality is binding
    // equality; null is "unbound" and equals only null.
    const sameBinding = (left, right) => left === null || right === null
      ? left === right
      : left.code === right.code && left.secondCode === right.secondCode && left.modifiers.join('+') === right.modifiers.join('+')

    /**
     * Child-only shortcut reconciliation through the public `shortcuts` service (LITE-UC-01,
     * DT-01..09, ST-01..03). Contract:
     * - start() is called only after the child's own session route answered at this document's
     *   origin, the proof that writes land in the isolated child origin (DT-01).
     * - One serialized runner; notifications during a run schedule exactly one rerun (ST-01).
     * - The desired binding is the distinct complex one when the native validator accepts it
     *   for this device; otherwise explicit null (Web Linux admits no such combination; there
     *   these commands have no default binding at all). No numeric "complexity" is invented.
     * - Satisfied commands are never edited, so a satisfied map costs zero writes (DT-04).
     * - saved/stale reread the live snapshot (DT-05/06); loading/not-ready wait for the next
     *   native catalog/config event (DT-02); unreadable/conflict/write-failed/throw fail the gate
     *   with Retry and no reset-all, direct storage write or rollback (DT-03/07/08/09).
     * - Gesture guard: until a relevant command is satisfied, a keydown exactly matching its
     *   current native binding is withheld from DSH's window-level dispatch. Only those
     *   gestures, never blanket Enter/Escape (EP-11). The guard is prevention before activation.
     */
    function mountShortcuts(ctx, gate) {
      const shortcuts = ctx.shortcuts
      let started = false
      let disposed = false
      let running = false
      // Requests that arrived during a run; a Retry outranks a plain notification.
      let rerun = false
      let retryQueued = false
      /** The native-normalized desired binding, or null when this device rejects or occupies it. */
      function desired(target) {
        const described = shortcuts.describeBinding({ code: target.code, modifiers: SHORTCUTS.modifiers })
        const free = described.conflicts.every(id => id === target.id)
        return described.issue === null && free ? described.binding : null
      }
      /** Registered relevant commands whose current binding differs from the desired one. */
      function unsatisfied() {
        const catalog = shortcuts.catalog.getSnapshot()
        return SHORTCUTS.remap.flatMap(target => {
          const entry = catalog.find(row => row.id === target.id)
          if (entry === undefined) return []
          const binding = desired(target)
          return sameBinding(entry.binding, binding) ? [] : [{ target, entry, binding }]
        })
      }
      async function reconcile() {
        // A command saved once and still unsatisfied would loop forever; that is a failure.
        const saved = new Set()
        for (;;) {
          if (disposed) return
          const config = shortcuts.config.getSnapshot()
          if (config.status === SHORTCUTS.config.unreadable) throw new Error(config.error ?? config.status)
          if (config.status === SHORTCUTS.config.loading) { gate.set(GATE.pending); return }
          const [next] = unsatisfied()
          if (next === undefined) { gate.set(GATE.protected); return }
          gate.set(GATE.pending)
          const result = await shortcuts.edit({ type: SHORTCUTS.edit, id: next.target.id, binding: next.binding }, config.revision)
          if (result.status === SHORTCUTS.result.notReady) return
          if (result.status === SHORTCUTS.result.saved) {
            if (saved.has(next.target.id)) throw new Error(result.status)
            saved.add(next.target.id)
          } else if (result.status !== SHORTCUTS.result.stale) throw new Error(result.status)
        }
      }
      function run() {
        running = true
        reconcile().catch(() => { if (!disposed) gate.set(GATE.failed) }).finally(() => {
          running = false
          const retried = retryQueued
          const notified = rerun
          retryQueued = false
          rerun = false
          if (retried) retry()
          else if (notified) schedule()
        })
      }
      // A failed gate holds unavailable (DT-08): only Retry reconciles again, so unrelated
      // catalog/config notifications neither write nor flip the status.
      function schedule() {
        if (!started || disposed) return
        if (running) { rerun = true; return }
        if (gate.get() !== GATE.failed) run()
      }
      function retry() {
        if (!started || disposed) return
        // Queued, not dropped, so a Retry pressed during a run that then fails still reruns.
        if (running) { retryQueued = true; return }
        gate.set(GATE.pending)
        run()
      }
      function matches(binding, event) {
        return binding !== null && binding.secondCode === undefined && binding.code === event.code &&
          Object.entries(SHORTCUTS.gesture).every(([modifier, flag]) => binding.modifiers.includes(modifier) === event[flag])
      }
      function guard(event) {
        if (unsatisfied().some(({ entry }) => matches(entry.binding, event))) {
          event.preventDefault()
          event.stopPropagation()
        }
      }
      // Capture on window runs before DSH's bubbling window listener and the target's handlers.
      window.addEventListener(SHORTCUTS.keydown, guard, true)
      // catalog and config share one native store, so one subscription sees both.
      const unsubscribe = shortcuts.catalog.subscribe(() => schedule())
      return {
        start() { started = true; schedule() },
        retry,
        dispose() {
          disposed = true
          unsubscribe()
          window.removeEventListener(SHORTCUTS.keydown, guard, true)
        },
      }
    }

    /**
     * Keep the child document on the Fishball page (rc.1 liveshare viewer and third-party child
     * plugins can navigate this frame). Prevention, not correction: an away navigation is
     * cancelled before it happens; a user-initiated web link opens in a new window instead, like
     * native chat links. Hash changes, downloads, reloads, history traversal and navigations to
     * this same document (they land on Fishball again) pass. The Navigation API covers script
     * `location` writes where the browser has it; the anchor click capture covers links in every
     * browser, including _top/_parent targets. Documented limits: script writes in browsers without
     * the Navigation API, and script writes to `top`/`parent` location, which this frame cannot veto.
     */
    function mountFrameGuard() {
      const here = () => new URL(window.location.href)
      const sameDocument = url => { const current = here(); return url.origin === current.origin && url.pathname === current.pathname && url.search === current.search }
      const openAside = url => { if (FRAME.web.includes(url.protocol)) window.open(url.href, FRAME.blank, FRAME.features) }
      // A new window, or a named frame inside this document, does not navigate this document.
      // Empty, _self, _top, _parent and unknown names navigate this document or the main DSH.
      const keepsTarget = target => target.toLowerCase() === FRAME.blank ||
        (target !== '' && [...document.getElementsByName(target)].some(node => node.localName === FRAME.frame))
      function navigate(event) {
        if (!event.cancelable || event.hashChange || typeof event.downloadRequest === 'string' || FRAME.passTypes.includes(event.navigationType)) return
        const url = new URL(event.destination.url)
        if (sameDocument(url)) return
        event.preventDefault()
        if (event.userInitiated) openAside(url)
      }
      function click(event) {
        if (event.defaultPrevented || event.button !== FRAME.primaryButton || event.metaKey || event.ctrlKey || event.shiftKey || event.altKey) return
        // HTML anchors only: an SVG <a> has no string href and DSH renders none as a link.
        const anchor = event.composedPath().find(node => node instanceof Element && node.matches(FRAME.anchor) && typeof node.href === 'string') ?? null
        if (anchor === null || anchor.hasAttribute('download') || keepsTarget(anchor.target)) return
        const url = new URL(anchor.href, document.baseURI)
        if (sameDocument(url)) return
        event.preventDefault()
        openAside(url)
      }
      const navigation = window.navigation
      navigation?.addEventListener(FRAME.navigate, navigate)
      document.addEventListener(FRAME.click, click, true)
      return () => {
        navigation?.removeEventListener(FRAME.navigate, navigate)
        document.removeEventListener(FRAME.click, click, true)
      }
    }

    /**
     * The manager session: lookup/ensure, the one intended selection and explicit return.
     * No drift correction and no archive cleanup (the user rejected both: "这个方案听起来就很不稳定。不要").
     * The assigned manager is opened once when it is known, the shortcut gate is protected and the
     * session list carries it, and again only when the user asks (the main session row, Retry). Whatever else the
     * main view shows is left alone; the conversation surface is simply not marked ready.
     * adapter.current is the public renderer-facing binding source in both versions; key is the ID.
     */
    function mountSession(ctx, manager, gate, shortcuts, boundaries, project, entrance, viewKind) {
      const abort = new AbortController()
      const source = ctx.uiSession.adapter.current
      // The owner-approved target being viewed when it is not main (U13): `{taskId, sessionId}` or null.
      // It is kept apart from `manager` (always main), so the task board and manager presentation never
      // treat a task session as the manager. Only a verified, listed session can be approved here.
      const approved = createCell(null)
      // PS1/CUI2: the approved Project conversation target (`{projectId, sessionId, name, icon, drawn}`,
      // `drawn` its validated self-drawn icon or null, drawnIconOf) is
      // likewise kept apart from `manager`, and from the task target: only one approved non-main
      // conversation can be shown at a time. Its verified session id is never changed by live sync.
      const approvedProject = project
      // Live Project records seen through syncProjects; used only to cross-check the bound session
      // when the board supplied a projectSessionId, and to seed live name/icon on open.
      let projectRecords = []
      const projectListeners = new Set()
      // The task target whose openSession has not yet been observed on screen; while one is in flight
      // the page stays unready instead of falling back to the main view.
      let opening = null
      let selectionGeneration = 0
      let disposed = false
      let lookup = null
      const boundaryLookups = new Map()
      const loadedBoundaries = new Set()
      let eventSource
      let eventSourceTarget = null
      let offEventSource
      let chatShown = false
      let historyGeneration = 0
      // The manager the one intended selection was made for; Retry clears it to select again.
      let selectedFor = null
      // Two owners: a successful lookup clears a lookup failure; a failed selection is cleared
      // only by the next selection or by the main view showing the manager (markReady): a failed
      // selection is about the main view, so once it shows the manager it no longer holds (B3).
      // That can follow any refresh, because each one re-marks. DSH can open or restore that Session itself, so the one
      // openSession can reject while the manager is on screen; that rejection is not shown.
      const lookupFailed = createCell(false)
      const selectFailed = createCell(false)
      // Whether any lookup has answered (either way). Until then a null manager means "not known
      // yet", not "unavailable": the page-open lookup can be mid-POST, creating the session.
      const answered = createCell(false)
      // Whether the page is ready (PAGE.ready): the manager shown behind a protected gate.
      const ready = createCell(false)
      const shows = target => source.getSnapshot().key === target
      const nonblank = value => typeof value === 'string' && value.trim() !== ''
      /** Which approved view the main surface currently shows: main, task, Project, or none. */
      function viewOf() {
        const shown = source.getSnapshot().key
        const task = approved.get()
        const projectTarget = approvedProject.get()
        const mainId = manager.get()
        if (opening !== null) {
          if (task !== null && task.sessionId === opening.sessionId && shown === task.sessionId) return PAGE.view.task
          if (projectTarget !== null && projectTarget.sessionId === opening.sessionId && shown === projectTarget.sessionId) return PAGE.view.project
          return PAGE.view.none
        }
        if (task !== null && shown === task.sessionId) return PAGE.view.task
        if (projectTarget !== null && shown === projectTarget.sessionId) return PAGE.view.project
        if (mainId !== null && shown === mainId) return PAGE.view.main
        return PAGE.view.none
      }
      /** The conversational session whose Fishball rows/history are currently shown (main or Project; task view keeps main). */
      function conversationSession() {
        const projectTarget = approvedProject.get()
        return viewOf() === PAGE.view.project && projectTarget !== null ? projectTarget.sessionId : manager.get()
      }
      /**
       * Live Project sender name/icon on the root (inherited by the shared Fishball name/avatar seat),
       * and the approved Project's self-drawn icon (over its built-in icon) in its view, none elsewhere (main's
       * look is the appearance tile, mountAppearance).
       */
      function syncPresentation() {
        const root = document.documentElement
        const view = viewOf()
        const target = view === PAGE.view.project ? approvedProject.get() : null
        syncDrawn(root, target?.drawn ?? null)
        if (target === null) {
          root.removeAttribute(PROJECT.iconAttr)
          root.removeAttribute(PROJECT.senderAttr)
          setRootStyle(root, PROJECT.senderVar, null)
          return
        }
        const name = nonblank(target.name) ? target.name : ''
        root.setAttribute(PROJECT.iconAttr, projectIconOf(target.icon))
        root.setAttribute(PROJECT.senderAttr, name)
        setRootStyle(root, PROJECT.senderVar, cssStringOf(name))
      }
      // Refresh/history restoration is a baseline, not a live switch back to Fishball.
      let restoring = PAGE.restored.includes(window.performance?.getEntriesByType?.(PAGE.navigation)[0]?.type)
      /**
       * openSession throws `unknown session` for an id the session list does not carry yet
       * (session-controller resolveTarget, both SDKs), and on a fresh child origin the route can
       * answer before the list arrives. So the selection waits for the listed manager, as the
       * rc.1 liveshare viewer does. Order with native startup restoration: the selectPanel(null)
       * below (and openSession's own) aborts a restoration already pending (layout
       * beginNavigation), and a later one sees the main reference set and stops, so the manager
       * stays on screen. Only the first selection waits here: once made, list changes never
       * select again (selectOnce), so they cannot undo the user's in-page navigation. The blank Session that
       * restoration may already have created stays (accepted in docs/planning/v2-lite.md).
       */
      const listed = target => ctx.sessions.list.getSnapshot().byId[target] !== undefined
      function select() {
        const target = manager.get()
        if (disposed || target === null || gate.get() !== GATE.protected || !listed(target)) return
        selectedFor = target
        selectFailed.set(false)
        // Explicit return to main: drop any approved task/Project target and supersede a pending selection.
        approved.set(null)
        approvedProject.set(null)
        opening = null
        selectionGeneration += 1
        const generation = selectionGeneration
        ctx.layout.selectPanel(null)
        // Fail closed immediately: the old Project/task view must not stay marked ready while
        // the main selection is pending, nor keep Project presentation after the target is cleared.
        mark()
        if (shows(target)) return
        Promise.resolve().then(() => {
          if (disposed || generation !== selectionGeneration) return
          return ctx.uiWorkspace.openSession(target)
        }).catch(() => { if (!disposed && generation === selectionGeneration && !shows(manager.get())) selectFailed.set(true) })
      }
      /**
       * Shared approved-target open flow for task and Project conversations: keeps the new target
       * unready while openSession is pending, reuses DSH's openSession synchronously or as a promise,
       * and restores the prior approval if the open throws/rejects/does not show its session.
       */
      function openApprovedTarget({ mine, sessionId, isMine, restore }) {
        // The owner's choice replaces a return to main that still waits (leaveProject).
        selectedFor = manager.get()
        selectionGeneration += 1
        const generation = selectionGeneration
        ctx.layout.selectPanel(null)
        const failed = () => {
          if (disposed || !isMine(generation)) return false
          restore()
          if (opening === mine) opening = null
          mark()
          // DSH may have dropped its own selection on the way: with nothing shown, main is, never a blank center.
          if (viewOf() === PAGE.view.none) { selectedFor = null; select() }
          return false
        }
        if (shows(sessionId)) {
          opening = null
        } else {
          opening = mine
          mark()
          let pending
          try {
            pending = ctx.uiWorkspace.openSession(sessionId)
          } catch {
            return failed()
          }
          // DSH's real openSession is synchronous; a test/renderer double may return a promise. Handle
          // both so a refusal never leaves the target approved or reports success.
          if (pending !== null && typeof pending === 'object' && typeof pending.then === 'function') {
            const stillMine = () => !disposed && isMine(generation)
            return Promise.resolve(pending).then(() => {
              if (disposed) return false
              if (!stillMine()) return true
              if (!shows(sessionId)) return failed()
              if (opening === mine) opening = null
              mark()
              return true
            }, () => {
              if (disposed) return false
              if (!stillMine()) return true
              return failed()
            })
          }
          if (!shows(sessionId)) return failed()
          opening = null
        }
        mark()
        return true
      }
      /**
       * Show a task session the owner chose from its report (U13, Q7). `target.taskId`/`sessionId` is
       * the board's verified current binding; the page does not locate it from titles, report text or
       * work sessions. Approval is recorded apart from `manager`; DSH's own `openSession` is reused.
       * An unlisted/unknown session, a closed gate or a target equal to main is refused and changes
       * nothing: there is no fallback to main. The latest selection wins over a pending async one.
       */
      function openTask(target) {
        const taskId = target?.taskId
        const sessionId = target?.sessionId
        if (disposed || gate.get() !== GATE.protected) return false
        const mainId = manager.get()
        if (!nonblank(taskId) || !nonblank(sessionId) || mainId === null || sessionId === mainId) return false
        if (!listed(sessionId)) return false
        const previous = approved.get()
        const previousProject = approvedProject.get()
        const mine = Object.freeze({
          taskId, sessionId, closed: target?.closed === true,
          ...(Number.isSafeInteger(target?.version) ? { version: target.version } : {}),
          ...(typeof target?.status === 'string' ? { status: target.status } : {}),
        })
        approved.set(mine)
        approvedProject.set(null)
        return openApprovedTarget({
          mine, sessionId,
          isMine: () => approved.get() === mine,
          restore: () => { approved.set(previous); approvedProject.set(previousProject) },
        })
      }
      /**
       * PS1/CUI2: show a Project session the owner chose from the Project strip/Home. `target` is the
       * board's verified `{projectId, sessionId}` lookup (plus optional live name/icon); the page validates
       * the reserved Project-session prefix, refuses main/Default/task/arbitrary/unlisted ids and records
       * the approved Project target apart from `manager`. Only `ctx.uiWorkspace.openSession` is reused;
       * a failed/superseded open restores the prior approval and returns false without falling back to main.
       */
      function openProjectSession(target) {
        const projectId = target?.projectId
        const sessionId = target?.sessionId
        if (disposed || gate.get() !== GATE.protected) return false
        const mainId = manager.get()
        if (!nonblank(projectId) || projectId === PROJECT.defaultId || !nonblank(sessionId) || mainId === null || sessionId === mainId) return false
        if (!sessionId.startsWith(PROJECT.sessionPrefix) || !listed(sessionId)) return false
        const known = projectRecords.find((item) => item?.id === projectId)
        if (known !== undefined && 'projectSessionId' in known && known.projectSessionId !== sessionId) return false
        // DSH lists an archived session but shows none for it.
        if (projectArchived({ projectId, sessionId })) return false
        const previous = approved.get()
        const previousProject = approvedProject.get()
        const mine = Object.freeze({
          projectId, sessionId,
          name: nonblank(target?.name) ? target.name : (nonblank(known?.name) ? known.name : ''),
          icon: PROJECT_ICONS.includes(target?.icon) ? target.icon : projectIconOf(known?.icon),
          // The board's target may carry the record's icon fields; otherwise the live record's apply.
          drawn: drawnIconOf(isDrawnRecord(target) && Object.hasOwn(target, DRAWN_ICON.field) ? target : known),
        })
        approved.set(null)
        approvedProject.set(mine)
        return openApprovedTarget({
          mine, sessionId,
          isMine: (generation) => generation === selectionGeneration && approvedProject.get()?.sessionId === sessionId,
          restore: () => { approvedProject.set(previousProject); approved.set(previous) },
        })
      }
      /** The first selection of a newly known manager; select() itself waits for protection. */
      function selectOnce() {
        const target = manager.get()
        // A DSH page the owner opened meanwhile stays; main is selected once it closes.
        if (target !== null && target !== selectedFor && !ctx.layout.panelInfo?.getSnapshot?.()?.activePanelId) select()
      }
      function watchHistory(target) {
        const next = target === null ? undefined : ctx.sessions.binding?.(target)?.eventSource
        if (next === eventSource && target === eventSourceTarget) return
        if (eventSource !== undefined) invalidateHistory()
        offEventSource?.()
        eventSource = next
        eventSourceTarget = target
        if (next !== undefined) entrance.observe(target, next)
        else entrance.detach()
        offEventSource = next?.subscribe(() => {
          entrance.observe(target, next)
          if (next.getSnapshot().change.kind === BUBBLE_MOTION.change.replace) rereadHistory()
        })
      }
      /**
       * The same Session's event window was replaced (DSH reopens it after a reconnect, buffers it
       * when the view is left, or rebaselines its assistant stream mid-turn). Row 10 (U06, the owner,
       * 2026-12-18: adopt what is already shown, respond only to later increments): the replies on
       * screen stay, because the boundary that selects them is one durable record per Session id
       * (core's direct-reply.js writes it once), so a replacement window of the same Session cannot
       * change it; clearing it here made every direct reply vanish until the re-read answered, and the
       * reader's place jump. The re-read still runs, and a response issued before the replacement is
       * dropped (historyGeneration), so only an answer for the new window is applied.
       */
      function rereadHistory() {
        historyGeneration += 1
        void (lookup ?? Promise.resolve()).then(() => refresh())
      }
      /** Another Session or event source: its replies must not be classified with this boundary. */
      function invalidateHistory() {
        // Boundaries are per Session: drop only the watched session's boundary, never another's.
        if (eventSourceTarget !== null) {
          boundaries.set(eventSourceTarget, null)
          loadedBoundaries.delete(eventSourceTarget)
        }
        rereadHistory()
      }
      /** Fetch one Project session's direct-reply boundary from the session route; fail closed to null. */
      function ensureProjectBoundary(sessionId) {
        if (disposed || !nonblank(sessionId) || loadedBoundaries.has(sessionId) || boundaryLookups.has(sessionId)) return
        const lookup = requestSession(PAGE.read, abort.signal, sessionId).then(value => {
          if (disposed) return
          const known = boundaries.get(sessionId)
          // Same row-10 rule as main: an unpublished (null) boundary for an already known Session keeps it.
          boundaries.set(sessionId, value.boundary ?? (known?.sessionId === sessionId ? known : null))
          loadedBoundaries.add(sessionId)
        }, () => {
          if (disposed) return
          boundaries.set(sessionId, null)
          loadedBoundaries.add(sessionId)
        }).finally(() => { boundaryLookups.delete(sessionId) })
        boundaryLookups.set(sessionId, lookup)
      }
      function syncViewVisibility() {
        const target = conversationSession()
        const activePanel = ctx.layout.panelInfo?.getSnapshot?.()?.activePanelId ?? null
        const nextShown = target !== null && shows(target) && gate.get() === GATE.protected && activePanel === null
        if (nextShown && !chatShown) entrance.resetBaseline(target, eventSource)
        chatShown = nextShown
      }
      /** Whether the approved Project's session is archived in the live board records or DSH's archive list. */
      function projectArchived(target) {
        if (projectRecords.some((item) => item?.id === target.projectId && item?.archived === true)) return true
        const archived = ctx.get?.('workspaces')?.list?.getSnapshot?.()?.archivedSessionIds
        return Array.isArray(archived) && archived.includes(target.sessionId)
      }
      /**
       * Leave an approved Project conversation that can no longer be shown (its Project was
       * archived or deleted, or DSH removed an archived session from the main view), returning
       * to main through the one intended selection. Clearing the target without selecting main
       * would leave viewOf() at none, which the page's readiness gate hides (a blank center).
       */
      function leaveProject() {
        const current = approvedProject.get()
        if (current === null) return false
        approvedProject.set(null)
        if (opening !== null && opening.projectId === current.projectId) opening = null
        // Main may not be selectable just now (shortcut check running, not listed): the next mark then selects it (selectOnce).
        selectedFor = null
        mark()
        return true
      }
      function markReady() {
        const approvedTarget = approvedProject.get()
        // DSH clears its main selection when the archived Project session was open; the approved
        // Project target must not survive that clear as an unready (blank) Fishball view.
        if (approvedTarget !== null && opening === null && !shows(approvedTarget.sessionId) && projectArchived(approvedTarget)) {
          leaveProject()
          return
        }
        const target = manager.get()
        const shown = target !== null && shows(target)
        if (shown) selectFailed.set(false)
        if (opening !== null && shows(opening.sessionId)) opening = null
        const view = viewOf()
        viewKind.set(view)
        const projectTarget = approvedProject.get()
        const historyTarget = view === PAGE.view.project && projectTarget !== null ? projectTarget.sessionId : target
        watchHistory(historyTarget)
        if (view === PAGE.view.main && opening === null) {
          if (approved.get() !== null) approved.set(null)
          if (projectTarget !== null) approvedProject.set(null)
        }
        if (view === PAGE.view.project && projectTarget !== null) ensureProjectBoundary(projectTarget.sessionId)
        const isReady = view !== PAGE.view.none && gate.get() === GATE.protected
        const root = document.documentElement
        root.toggleAttribute(PAGE.mainView, view === PAGE.view.main)
        root.toggleAttribute(PAGE.projectView, view === PAGE.view.project)
        syncPresentation()
        if (isReady !== root.hasAttribute(PAGE.ready)) {
          root.toggleAttribute(PAGE.reveal, isReady && !restoring)
          root.toggleAttribute(PAGE.ready, isReady)
          restoring = false
        }
        ready.set(isReady)
        syncViewVisibility()
      }
      /** Every manager, gate or main-view change: the pending first selection, then the ready mark. */
      function mark() {
        if (disposed) return
        selectOnce()
        markReady()
      }
      // User decision 7.A (2026-11-09): with no manager yet, ensure it so the native composer
      // has a real Session. Only the page-open lookup and an explicit Retry pass ensure; any
      // other refresh (sessions.list, focus) only re-reads, so an unavailable state (GET or
      // POST 503) waits for Retry instead of re-posting. ensure is a per-call argument, not
      // shared state, so a coalesced call can never leave an allowance for a later refresh.
      function refresh(ensure = false) {
        if (disposed) return Promise.resolve()
        if (lookup) return ensure ? lookup.then(() => refresh(true)) : lookup
        const currentProject = approvedProject.get()
        // A focus/list refresh re-reads the active Project boundary too, never another session's.
        if (currentProject !== null) loadedBoundaries.delete(currentProject.sessionId)
        const generation = historyGeneration
        lookup = requestSession(PAGE.read, abort.signal).then(value => {
          if (value.id !== null || !ensure || disposed) return value
          return requestSession(PAGE.ensure, abort.signal)
        }).then(value => {
          if (disposed || generation !== historyGeneration) return
          lookupFailed.set(false)
          // A successful answer from the child's own route proves this document is the
          // child's origin; only then may the child's shortcut preferences be written.
          shortcuts.start()
          // One frozen boundary per Session id (core's direct-reply.js): a null answer for the Session
          // whose boundary is already known means "not published yet" (the core row is still activating
          // after a reconnect), never "changed", so it must not hide the replies already shown (row 10).
          const known = boundaries.get(value.id)
          boundaries.set(value.id, value.boundary ?? (known?.sessionId === value.id ? known : null))
          manager.set(value.id)
          answered.set(true)
          mark()
        }, () => {
          if (!disposed && generation === historyGeneration) {
            lookupFailed.set(true)
            const current = manager.get()
            if (current !== null) boundaries.set(current, null)
            manager.set(null)
            answered.set(true)
            mark()
          }
        }).finally(() => { lookup = null })
        return lookup
      }
      // A list change can be the one that first carries the manager, so it also re-marks.
      const offPanel = ctx.layout.panelInfo?.subscribe?.(() => { selectOnce(); syncViewVisibility() })
      const unsubscribers = [source.subscribe(mark), gate.subscribe(mark), 
        ctx.sessions.list.subscribe(() => { mark(); void refresh() }), ...(typeof offPanel === 'function' ? [offPanel] : [])]
      // A listener wrapper: addEventListener would otherwise pass the Event as ensure.
      const reread = () => { void refresh() }
      window.addEventListener(PAGE.reread, reread)
      void refresh(true)
      mark()
      /** U13a: the live board moved an approved task target; an older frame never undoes a newer version. */
      function syncTasks(tasks) {
        const current = approved.get()
        if (current === null || !Array.isArray(tasks)) return
        const moved = tasks.find((task) => task?.taskId === current.taskId)
        if (moved === undefined) return
        const closed = moved.closed === true
        const version = Number.isSafeInteger(moved.version) ? moved.version : current.version
        const status = typeof moved.status === 'string' ? moved.status : current.status
        if (Number.isSafeInteger(current.version) && Number.isSafeInteger(version) && version < current.version) return
        if (closed === current.closed && version === current.version && status === current.status) return
        approved.set(Object.freeze({ ...current, closed, ...(version === undefined ? {} : { version }), ...(status === undefined ? {} : { status }) }))
      }
      /**
       * PS1/CUI2: live Project records from the board/frame update only the approved target's
       * displayed name/icon; the verified session id never changes. A missing or archived target
       * Project returns to main (its session cannot stay shown); a record naming another session cannot replace the verified session (see below).
       */
      function syncProjects(projects) {
        const list = Array.isArray(projects) ? projects
          : Array.isArray(projects?.projects) ? projects.projects
            : projects !== null && typeof projects === 'object' && typeof projects.id === 'string' ? [projects] : null
        if (list === null) return
        projectRecords = list
        for (const listener of [...projectListeners]) listener()
        const current = approvedProject.get()
        if (current === null) return
        const record = list.find((item) => item?.id === current.projectId)
        // A record naming another session cannot replace the verified session, so it only updates
        // the live display metadata below and leaves the approved session id untouched.
        if (record === undefined || record.archived === true) {
          leaveProject()
          return
        }
        const name = nonblank(record.name) ? record.name : current.name
        const icon = projectIconOf(record.icon)
        const drawn = drawnIconOf(record)
        if (name === current.name && icon === current.icon && sameDrawn(drawn, current.drawn)) return
        approvedProject.set(Object.freeze({ ...current, name, icon, drawn }))
        syncPresentation()
      }
      /** The board's own record of a Project as last synced (syncProjects), its drawn icon fields included, or undefined. */
      const boardRecord = (projectId) => projectRecords.find((item) => item?.id === projectId)
      /**
       * PS1-WORKER: the live `{name, icon, archived}` of a Project the board synced (syncProjects), or undefined: the ask deck names
       * a card's Project with it, so a rename or icon change shows on the chip without a new asks frame.
       */
      function projectRecord(projectId) {
        const record = boardRecord(projectId)
        return record === undefined ? undefined : Object.freeze({ name: nonblank(record.name) ? record.name : null, icon: projectIconOf(record.icon), archived: record.archived === true })
      }
      /** Calls `listener` after each new list of Project records; answers what ends that. */
      function onProjects(listener) {
        projectListeners.add(listener)
        return () => { projectListeners.delete(listener) }
      }
      /** The current approved non-main conversation target (Project or task), or null when none/main. */
      function viewTarget() {
        return approvedProject.get() ?? approved.get()
      }
      /** U13a: the first-message reopen committed; mark this approved target open with its new version/status. */
      function reopened(target, task) {
        const current = approved.get()
        if (current === null || current.taskId !== target.taskId || current.sessionId !== target.sessionId
          || current.version !== target.version || current.closed !== true) return false
        approved.set(Object.freeze({
          ...current, closed: false,
          ...(Number.isSafeInteger(task?.version) ? { version: task.version } : {}),
          ...(typeof task?.status === 'string' ? { status: task.status } : {}),
        }))
        return true
      }
      return {
        lookupFailed,
        selectFailed,
        answered,
        ready,
        retry() {
          shortcuts.retry()
          // Re-arm the selection only after the lookup answered, so it uses that answer, never
          // the previous manager. select() skips openSession when the main view already shows it.
          return refresh(true).then(() => { selectedFor = null; mark() })
        },
        back() {
          if (manager.get() !== null) { select(); return }
          // A transient route failure can leave main unknown while an approved task is shown; the explicit
          // return re-reads the manager (read-only, never ensure) and selects it once known; an unavailable
          // route waits for Retry as elsewhere on the page.
          void refresh().then(() => { selectedFor = null; mark() })
        },
        openTask,
        taskTarget: approved,
        syncTasks,
        openProjectSession,
        syncProjects,
        projectRecord,
        onProjects,
        boardRecord,
        viewTarget,
        reopened,
        dispose() {
          disposed = true
          abort.abort()
          unsubscribers.forEach(dispose => dispose())
          offEventSource?.()
          window.removeEventListener(PAGE.reread, reread)
          lookupFailed.clear()
          selectFailed.clear()
          answered.clear()
          ready.clear()
          boundaryLookups.clear()
          loadedBoundaries.clear()
          boundaries.reset()
          projectRecords = []
          approved.set(null)
          approvedProject.set(null)
          approved.clear()
          approvedProject.clear()
          viewKind.set(PAGE.view.none)
          document.documentElement.removeAttribute(PAGE.ready)
          document.documentElement.removeAttribute(PAGE.reveal)
          document.documentElement.removeAttribute(PAGE.mainView)
          document.documentElement.removeAttribute(PAGE.projectView)
          document.documentElement.removeAttribute(PROJECT.iconAttr)
          document.documentElement.removeAttribute(PROJECT.senderAttr)
          setRootStyle(document.documentElement, PROJECT.senderVar, null)
          syncDrawn(document.documentElement, null)
        },
      }
    }

    // Own-prefix event definition helper exported by the classic module for Fishball consumers.
    // render maps a native Definition context to a native ViewNode; it is not a React component.
    function recordDefinition(packageName, suffix, render) {
      const prefix = `plugin:${packageName}/`
      if (typeof packageName !== 'string' || !/^(?:@[a-z0-9._-]+\/)?[a-z0-9._-]+$/.test(packageName) ||
          typeof suffix !== 'string' || !suffix || typeof render !== 'function') throw new TypeError('INVALID_RECORD_DEFINITION')
      const type = suffix.startsWith('plugin:') ? suffix : prefix + suffix
      if (!type.startsWith(prefix) || type === prefix) throw new TypeError('FOREIGN_RECORD_PREFIX')
      return {
        kind: type, target: 'chat',
        match: event => event.type === type ? { id: String(event.seq), role: 'start' } : null,
        start: (_context, match) => match.event,
        update: context => context.state,
        buildViewNode: render,
      }
    }

    /** The page's own copy for a locale snapshot: TEXT.zh for Chinese, TEXT.en for every other language. */
    const pageText = snapshot => snapshot.active.startsWith(PAGE.chinese) ? TEXT.zh : TEXT.en
    /** The active language's copy; `locale` is one stable {subscribe, get} pair per apply. */
    function useText(locale) {
      return pageText(React.useSyncExternalStore(locale.subscribe, locale.get))
    }
    const COMPOSER = REOPEN.composer
    const NO_ATTACHMENT_IDS = Object.freeze([])
    /** One stable identity for one first-message submit; reused while the same draft retries after a lost response. */
    function newSubmissionId() {
      const crypto = globalThis.crypto
      if (typeof crypto?.randomUUID === 'function') return crypto.randomUUID()
      return REOPEN.fallbackIdPrefix + Date.now().toString(REOPEN.fallbackRadix) + '-' + Math.random().toString(REOPEN.fallbackRadix).slice(REOPEN.fallbackSlice)
    }
    /** Same-origin task board request; status 0 when no answer came, never throws. */
    async function requestReopen(payload) {
      try {
        const response = await fetch(new URL(REOPEN.route, document.baseURI), {
          method: REOPEN.method, credentials: 'same-origin', cache: 'no-store', headers: REOPEN.headers, body: JSON.stringify(payload),
        })
        return { status: response.status, body: await response.json().catch(() => null) }
      } catch {
        return { status: 0, body: null }
      }
    }
    // U13a: one unsettled first-message submission per task Session, kept across a dock remount (and reload)
    // so a lost HTTP response is reconciled against the server's receipt rather than re-sent natively.
    const pendingSubmissions = new Map()
    const isPendingSubmission = (value) => value !== null && typeof value === 'object'
      && typeof value.submissionId === 'string' && typeof value.taskId === 'string' && typeof value.sessionId === 'string'
      && Number.isSafeInteger(value.version) && typeof value.instruction === 'string'
    function pendingSubmissionOf(sessionId) {
      try {
        const raw = globalThis.sessionStorage?.getItem(REOPEN.pendingPrefix + sessionId)
        const parsed = raw ? JSON.parse(raw) : null
        if (isPendingSubmission(parsed) && parsed.sessionId === sessionId) return parsed
      } catch { /* storage unavailable or corrupt: fall back to memory */ }
      return pendingSubmissions.get(sessionId) ?? null
    }
    function savePendingSubmission(record) {
      pendingSubmissions.set(record.sessionId, record)
      try { globalThis.sessionStorage?.setItem(REOPEN.pendingPrefix + record.sessionId, JSON.stringify(record)) } catch { /* memory keeps it this session */ }
    }
    function clearPendingSubmission(sessionId) {
      pendingSubmissions.delete(sessionId)
      try { globalThis.sessionStorage?.removeItem(REOPEN.pendingPrefix + sessionId) } catch { /* nothing to clear */ }
    }
    /** DSH's composer card of the conversation the dock entry belongs to (the nearest one reachable from its seat). */
    function composerCardNear(anchor) {
      for (let box = anchor?.parentElement; box; box = box.parentElement) {
        const card = box.querySelector(COMPOSER.card)
        if (card) return card
      }
      return null
    }
    const lockedReopenEditor = (editor) => editor?.getAttribute(COMPOSER.locked) === COMPOSER.lockedValue
    /** DSH's primary composer action (Send, or Stop), found by its place and mark as the ask deck does. */
    function reopenPrimaryAction(card) {
      const row = card.lastElementChild
      if (!row || row.matches(COMPOSER.editor) || row.querySelector(COMPOSER.editor)) return null
      const buttons = row.querySelectorAll(COMPOSER.send.button)
      const last = buttons[buttons.length - 1]
      return last?.hasAttribute(COMPOSER.send.mark) ? last : null
    }
    /** Whether `event` is a keydown DSH's composer would take as a send (Enter, plain or with Ctrl/Cmd only; never an IME pick). */
    function isReopenSendKey(event, card, composedAt) {
      if (event.key !== COMPOSER.enter || event.shiftKey || event.altKey || event.getModifierState?.(COMPOSER.altGraph)
        || (event.ctrlKey && event.metaKey)) return false
      const editor = event.target instanceof Element ? event.target.closest(COMPOSER.editor) : null
      if (!editor || !card.contains(editor)) return false
      const composing = event.isComposing || event.keyCode === REOPEN.imeKeyCode || editor.hasAttribute(COMPOSER.composing)
        || Date.now() < composedAt + COMPOSER.imeGraceMs
      return !composing && card.querySelector(COMPOSER.menuPick) === null
    }
    /**
     * U13a: the dock seat that watches the viewed closed task target. While the approved target's session is the
     * one this composer belongs to and is closed, a formal send is captured before DSH sees it and posted to the
     * formal reopen route (message as instruction, one submission id per draft); a send in flight is swallowed.
     * Opening the task session or changing the draft never calls the route. On success the sent draft (still
     * unchanged) leaves DSH's composer and the target opens; a failure shows an alert and keeps the draft.
     */
    function makeTaskReopenDock(session, locale) {
      return function TaskReopenDock({ sessionId, inputActions, useInput }) {
        const target = useCell(session.taskTarget)
        const text = useText(locale)
        const rawDraft = useInput ? useInput((input) => input.draft) : ''
        const phase = useInput ? useInput((input) => input.phase) : null
        const rawIds = useInput ? useInput((input) => input.attachmentIds) : undefined
        const draft = typeof rawDraft === 'string' ? rawDraft : ''
        const attachmentIds = rawIds ?? NO_ATTACHMENT_IDS
        const editable = REOPEN.phase.editable.includes(phase)
        const sameTarget = target !== null && target.sessionId === sessionId
        const active = sameTarget && target.closed === true
        const targetKey = active
          ? [target.taskId, target.sessionId, target.version, target.status].join(REOPEN.keySeparator) : ''
        const [anchor, setAnchor] = React.useState(null)
        const [failure, setFailure] = React.useState(null)
        const [pending, setPending] = React.useState(() => pendingSubmissionOf(sessionId))
        const [busy, setBusy] = React.useState(false)
        const latest = React.useRef(null)
        latest.current = { target, sessionId, draft, editable, attachmentIds, pending, busy }
        const inFlight = React.useRef(false)
        const alive = React.useRef(true)
        const seenDraft = React.useRef(draft)
        const reconcileRef = React.useRef(null)
        // The guard stays on while a submission for this viewed task Session is unsettled, even if a live
        // board frame opened the target before the HTTP response or the response was lost: the draft must not
        // then reach DSH's native send (which would deliver it a second time).
        const guarding = sameTarget && (active || busy || pending !== null)
        React.useEffect(() => () => { alive.current = false }, [])
        React.useEffect(() => { setFailure(null) }, [targetKey])
        React.useEffect(() => {
          if (seenDraft.current === draft) return
          seenDraft.current = draft
          setFailure(null)
        }, [draft])
        const clearSentDraft = (submission) => {
          const after = latest.current
          if (after.sessionId !== submission.sessionId || after.draft !== submission.instruction || after.attachmentIds.length > 0) return
          inputActions.setDraft('')
        }
        /** One settled-or-unsettled submission attempt; replays the same submission id for a lost receipt. */
        const runSubmission = async (submission) => {
          if (inFlight.current) return
          inFlight.current = true
          setBusy(true)
          setFailure(null)
          const result = await requestReopen({
            taskId: submission.taskId, sessionId: submission.sessionId, expectedVersion: submission.version,
            message: submission.instruction, submissionId: submission.submissionId,
          })
          inFlight.current = false
          // A response after unmount leaves the durable pending record for the next mount to reconcile.
          if (!alive.current) return
          setBusy(false)
          if (result.status === REOPEN.httpOk && result.body?.ok === true) {
            clearPendingSubmission(sessionId)
            setPending(null)
            session.reopened({ taskId: submission.taskId, sessionId: submission.sessionId, version: submission.version, closed: true }, result.body.task)
            clearSentDraft(submission)
            setFailure(null)
          } else {
            // A definite refusal for an already-open target (no receipt of ours) settles the record so the
            // next send can take the native path; transient/network failures keep it for receipt replay.
            if (!active && result.status >= 400 && result.status < 500) {
              clearPendingSubmission(sessionId)
              setPending(null)
            }
            setFailure({ text: result.body?.reason === REOPEN.stillRunning ? text.reopenStillRunning : text.reopenFailed })
          }
        }
        // The live board opened the target while our submission is unsettled (response in flight or lost):
        // ask the route with the stored submission id; its receipt answers without reopening/delivering again.
        React.useEffect(() => {
          if (active || !sameTarget || pending === null || pending.sessionId !== sessionId || inFlight.current) return
          if (reconcileRef.current === pending.submissionId) return
          reconcileRef.current = pending.submissionId
          void runSubmission(pending)
        }, [active, sameTarget, targetKey, pending, sessionId])
        React.useEffect(() => {
          if (!guarding || !anchor || !inputActions || !useInput) return undefined
          const card = composerCardNear(anchor)
          if (!card) return undefined
          let composedAt = -Infinity
          const locked = () => lockedReopenEditor(card.querySelector(COMPOSER.editor))
          const stop = (event) => { event.preventDefault(); event.stopPropagation() }
          const submit = (event) => {
            stop(event)
            if (event.type === COMPOSER.keydown && event.repeat) return
            const now = latest.current
            if (locked() || !now.editable || !now.target || now.target.sessionId !== now.sessionId) return
            if (inFlight.current) return
            if (now.target.closed !== true) {
              if (now.pending !== null && now.pending.sessionId === now.sessionId) void runSubmission(now.pending)
              return
            }
            const instruction = now.draft
            if (now.attachmentIds.length > 0) { setFailure({ text: text.reopenAttachments }); return }
            if (instruction.trim() === '') return
            if (!Number.isSafeInteger(now.target.version)) { setFailure({ text: text.reopenFailed }); return }
            const current = now.target
            let submission = now.pending
            if (!submission || submission.taskId !== current.taskId || submission.sessionId !== current.sessionId
              || submission.version !== current.version || submission.instruction !== instruction) {
              submission = Object.freeze({
                submissionId: newSubmissionId(), taskId: current.taskId, sessionId: current.sessionId,
                version: current.version, instruction,
              })
              savePendingSubmission(submission)
              setPending(submission)
            }
            void runSubmission(submission)
          }
          const onKey = (event) => { if (isReopenSendKey(event, card, composedAt)) submit(event) }
          const onClick = (event) => {
            const send = reopenPrimaryAction(card)
            const now = latest.current
            if (send && event.target instanceof Node && send.contains(event.target) && !send.disabled
              && (now.draft.trim() !== '' || now.attachmentIds.length > 0)) submit(event)
          }
          const onComposed = () => { composedAt = Date.now() }
          card.addEventListener(COMPOSER.compositionEnd, onComposed, true)
          card.addEventListener(COMPOSER.keydown, onKey, true)
          card.addEventListener(COMPOSER.click, onClick, true)
          return () => {
            card.removeEventListener(COMPOSER.compositionEnd, onComposed, true)
            card.removeEventListener(COMPOSER.keydown, onKey, true)
            card.removeEventListener(COMPOSER.click, onClick, true)
          }
        }, [guarding, anchor, inputActions, useInput, targetKey, session, text])
        if (!guarding && !failure) return null
        return h(React.Fragment, null,
          guarding ? h('span', { ref: setAnchor, hidden: true }) : null,
          failure ? h('div', { role: 'alert', className: PAGE.css.reopenError, [REOPEN.hook]: true }, failure.text) : null)
      }
    }
    /**
     * Live substitutions of the page's own copy (row 9, U05): `swaps` counts the changes of that
     * copy (TEXT.zh <-> TEXT.en) the owner watches happen; a notification that keeps it (a dictionary
     * or catalog registration, en -> ja) is not one. Restoration is loading, not a change: DSH first
     * shows the browser language and adopts the saved preference when the `locale` form's first
     * value arrives, and applyLanguage applies the admission continuation in that same form
     * notification; both only move the baseline. Mount this after applyLanguage, so a continuation
     * it applies synchronously is the baseline too. A choice made before that first value arrives
     * cannot be told from restoration and is not animated either.
     */
    function mountLanguageSwaps(ctx) {
      const swaps = createCell(LANGUAGE_SWAPS.none)
      const form = ctx.configForms.get(CONTINUATION.lang.settingsNamespace)
      let restoring = !formRead(form)
      let copy = pageText(ctx.locale.getLocale())
      const stopLocale = ctx.locale.subscribe(() => {
        const next = pageText(ctx.locale.getLocale())
        if (next === copy) return
        copy = next
        if (!restoring) swaps.set(swaps.get() + LANGUAGE_SWAPS.step)
      })
      // DSH's adoption and applyLanguage's follow publish synchronously inside the form's first
      // notification with a value, in subscription order; ending restoration a microtask later
      // covers both whichever of the form's listeners runs first.
      const stopForm = restoring ? onFirstRead(form, () => queueMicrotask(() => { restoring = false })) : null
      return Object.freeze({ swaps, dispose: () => { stopLocale(); stopForm?.(); swaps.clear() } })
    }
    /** One stopper for several motions that make up one change. */
    const stopAll = stoppers => () => { for (const stop of stoppers) stop() }
    /**
     * After a commit in which `value` differs from the previous commit's, play(before) starts that
     * change's one motion and returns its stopper; a newer change or the unmount stops it, so a
     * stale frame never lands. The mount only records the baseline, so a remount (rail <-> column,
     * refresh) never replays a change, and under reduced motion nothing plays: the end state is
     * already drawn. `measure`, when given, runs during the render that brings the change, the only
     * point where a function component still sees the outgoing DOM attached (the role
     * getSnapshotBeforeUpdate has in a class); its result is play's `before`. `live` false marks
     * a commit that is still loading: a change counts only when the previous commit was already
     * live, so the commit that finishes loading only records the baseline.
     */
    function useLiveChange(value, play, { measure, live = true } = {}) {
      const last = React.useRef(null)
      const before = React.useRef(undefined)
      const stop = React.useRef(null)
      if (measure && last.current?.live && !Object.is(last.current.value, value)) before.current = measure()
      React.useLayoutEffect(() => {
        const previous = last.current
        last.current = { value, live }
        if (previous === null || !previous.live || Object.is(previous.value, value)) return
        stop.current?.()
        stop.current = reducedMotion() ? null : play(before.current)
        before.current = undefined
      }, [value, live])
      React.useLayoutEffect(() => () => stop.current?.(), [])
    }
    const useCell = cell => React.useSyncExternalStore(cell.subscribe, cell.get)
    /** The empty occupant of a shadowed slot. */
    const Empty = () => null
    /** Whether the manager's session cannot be shown (navStatus's `unavailable`). */
    const sessionUnavailable = ({ lookupFailed, selectFailed, assigned }) => lookupFailed || selectFailed || assigned === null
    /**
     * Row 7's load boundary (the owner, 2026-12-18: load-time settling is not a live change): the
     * statuses the page passes through while it loads (starting, pending, its first selection)
     * are not animated. `settled` turns true, once and for good, when the first lookup has
     * answered and the load has an outcome: the page is ready, the gate failed, or the session is
     * unavailable. Status changes after that are live, a later return to pending (e.g. a binding
     * reset) included. The first selection belongs to the load, so a protected page whose manager is
     * not yet on screen (the owner opened another session first) is still loading.
     */
    function mountStatusLoad(session, manager, gate) {
      const settled = createCell(false)
      const cells = [session.answered, session.ready, session.lookupFailed, session.selectFailed, manager, gate]
      let stops = []
      const stop = () => { for (const unsubscribe of stops.splice(0)) unsubscribe() }
      const check = () => {
        if (!session.answered.get()) return
        const unavailable = sessionUnavailable({ lookupFailed: session.lookupFailed.get(), selectFailed: session.selectFailed.get(), assigned: manager.get() })
        if (!session.ready.get() && gate.get() !== GATE.failed && !unavailable) return
        settled.set(true)
        stop()
      }
      stops = cells.map(cell => cell.subscribe(check))
      check()
      return Object.freeze({ settled, dispose: () => { stop(); settled.clear() } })
    }
    /**
     * The navigation status (`NAV_STATUS` kind and dot, and its text), or null when the page is
     * protected and needs none. A first lookup still in flight outranks everything (nothing has
     * failed yet); then session trouble outranks the shortcut gate; a known manager behind a
     * pending gate is shown as pending, never as a blank page.
     */
    function navStatus(text, { starting, unavailable, gate }) {
      if (starting) return { ...NAV_STATUS.starting, text: text.starting }
      if (unavailable) return { ...NAV_STATUS.unavailable, text: text.unavailable }
      if (gate === GATE.failed) return { ...NAV_STATUS.failed, text: text.shortcuts }
      if (gate === GATE.pending) return { ...NAV_STATUS.pending, text: text.pending }
      return null
    }

    /** A non-blank string. */
    const filled = value => typeof value === 'string' && value.trim() !== ''
    /**
     * A Project's own session state: one that opens (`active`), or one still starting or that failed to start;
     * null without a session. A row whose session does not open opens the Project's page instead (openProject).
     */
    const sessionStateOf = project => (filled(project.projectSessionId) && Object.values(SIDEBAR.status).includes(project.projectSessionStatus) ? project.projectSessionStatus : null)
    /**
     * The Project forest of the board's records (README "结构"): every Project that is not archived; first level =
     * Home's and Default's children (Default itself is the main session's row). Unarchive restores one Project alone, so
     * one below an archived parent hangs from its nearest shown ancestor. `children(key)` lists the children in board
     * order; `record(id)`, `parentOf(id)`.
     */
    function projectForest(projects) {
      const records = new Map((projects ?? []).filter(project => project !== null && typeof project === 'object' && filled(project.id)).map(project => [project.id, project]))
      const shown = id => id !== PROJECT.defaultId && records.has(id) && records.get(id).archived !== true
      const parentOf = id => {
        let parent = records.get(id)?.parent_project_id
        while (records.get(parent)?.archived === true) parent = records.get(parent).parent_project_id
        return shown(parent) ? parent : TREE.home
      }
      const kids = new Map()
      for (const id of [...records.keys()].filter(shown)) kids.set(parentOf(id), [...(kids.get(parentOf(id)) ?? []), id])
      return Object.freeze({ children: key => kids.get(key) ?? [], record: id => records.get(id), parentOf, has: shown })
    }
    /**
     * How a Project row shows its session (sessionStateOf): `unstarted` while it is starting or failed to start (it then says
     * so and draws no light of its own), and its state word, `unavailable` being a refused open.
     */
    function rowStateOf(sessionState, unavailable) {
      const unstarted = sessionState !== null && sessionState !== SIDEBAR.status.active
      return { unstarted, state: unstarted ? sessionState : sessionState !== null && unavailable ? SIDEBAR.unavailable : undefined }
    }
    /** The more urgent of two signals (TREE.urgency), either possibly null. */
    const urgent = (a, b) => (b !== null && (a === null || TREE.urgency[b] > TREE.urgency[a]) ? b : a)
    /** The later of two times, either possibly null. */
    const later = (a, b) => (b !== null && (a === null || b > a) ? b : a)
    /**
     * One session's facts, read as DSH's own session rows read them (dsh-client-ui-workspace): running from
     * the status table, else the session list, and never while DSH's own request waits (owner, 2026-12-23); `attention` what asks for the owner in DSH's own terms (waiting,
     * or an unread reply, red when its run failed), which a folded parent counts; `active` (README "折叠"):
     * running, any attention, a message within TREE.activeWindowMs, or on screen now. `lights` are the row's
     * own true facts in TREE.light's order, the first one drawn: the failure is core's projection, which stays
     * after the reply is read, and `asked` (askedSessions) adds Fishball's cards to DSH's own requests. Neither
     * moves `attention` or `active`: folds and a folded parent's count stay DSH's, and childLights repeats these beside it. `null` session: the
     * empty facts of a row without one.
     */
    function sessionFacts(sessionId, { list, statuses, asked, now, shown }) {
      if (sessionId === null) return NO_FACTS
      const status = statuses?.get?.(sessionId)
      const pending = TREE.waitingKinds.includes(status?.pendingInteraction?.kind)
      // DSH's own question, approval or plan review keeps its turn open, but the session only waits for the owner then.
      const running = (status?.running ?? list?.byId?.[sessionId]?.running) === true && !pending
      const unread = status?.completionUnread === true
      const attention = pending ? TREE.signal.waiting : unread ? (status.completionFailed === true ? TREE.signal.failed : TREE.signal.unread) : null
      const on = { running, failed: projectedOf(list, sessionId, SIDEBAR.failedKey) === true, waiting: pending || asked.has(sessionId), unread }
      const at = activityOf(list, sessionId)
      const current = sessionId === shown
      return Object.freeze({ at, unread, running, attention, lights: TREE.light.order.filter(light => on[light]), current,
        active: running || attention !== null || current || (at !== null && now - at < TREE.activeWindowMs) })
    }
    const NO_FACTS = Object.freeze({ at: null, unread: false, running: false, attention: null, lights: Object.freeze([]), current: false, active: false })
    /** The signal of a session's one drawn light, or undefined without one. */
    const lightOf = facts => TREE.signal[facts.lights[0]]
    /**
     * What a branch holds (the Project's own session with every descendant's, or the descendants' alone):
     * its latest message, whether anything is active or on screen, how many sessions run, how many ask for
     * the owner and the most urgent of those asks.
     */
    const EMPTY_BRANCH = Object.freeze({ latest: null, active: false, current: false, running: 0, asks: 0, tone: null })
    const branchOfFacts = facts => ({ latest: facts.at, active: facts.active, current: facts.current, running: Number(facts.running), asks: Number(facts.attention !== null), tone: facts.attention })
    const mergeBranches = (a, b) => ({ latest: later(a.latest, b.latest), active: a.active || b.active, current: a.current || b.current,
      running: a.running + b.running, asks: a.asks + b.asks, tone: urgent(a.tone, b.tone) })
    /**
     * The forest with each Project's facts: `facts(id)` its own session's, `below(id)` its descendants'
     * branch, `branch(id)` both (the time its siblings are sorted by, README "时间与排序"), and `sorted(key)`
     * the shown children newest branch first, no time last, equal times in board order.
     */
    function projectTree(forest, read) {
      const memo = fn => { const seen = new Map(); return id => { if (!seen.has(id)) seen.set(id, fn(id)); return seen.get(id) } }
      const facts = memo(id => { const record = forest.record(id); return sessionFacts(sessionStateOf(record) === null ? null : record.projectSessionId, read) })
      const below = memo(id => forest.children(id).map(child => branch(child)).reduce(mergeBranches, EMPTY_BRANCH))
      const branch = memo(id => mergeBranches(branchOfFacts(facts(id)), below(id)))
      const sorted = memo(key => forest.children(key).map((id, index) => ({ id, index, at: branch(id).latest }))
        .sort((a, b) => Number(a.at === null) - Number(b.at === null) || (b.at ?? 0) - (a.at ?? 0) || a.index - b.index).map(entry => entry.id))
      const ancestors = id => { const chain = []; for (let up = forest.parentOf(id); up !== TREE.home; up = forest.parentOf(up)) chain.unshift(up); return chain }
      return Object.freeze({ ...forest, facts, below, branch, sorted, ancestors })
    }
    /** The indent step of a tree whose deepest visible row is at `deepest` (0 = first level): TREE's budget shared by its levels, within bounds. */
    const stepFor = deepest => (deepest < 1 ? TREE.stepMaxPx : Math.max(TREE.stepMinPx, Math.min(TREE.stepMaxPx, Math.floor(TREE.indentBudgetPx / deepest))))
    /**
     * Every visible row, depth first: `order(key)` gives a parent's children in their shown order,
     * `isOpen(id)` whether a parent is unfolded. `rails[k]` says whether the ancestor at level k still has
     * siblings below this row, i.e. whether its parent's line keeps running through it.
     */
    function treeRows(tree, order, isOpen) {
      const rows = []
      const walk = (key, level, rails) => {
        const ids = order(key)
        ids.forEach((id, index) => {
          const has = tree.children(id).length > 0
          const open = has && isOpen(id)
          const last = index === ids.length - 1
          rows.push(Object.freeze({ id, level, has, open, last, rails, rank: index }))
          if (open) walk(id, level + 1, [...rails, !last])
        })
      }
      walk(TREE.home, 0, [])
      return rows
    }
    /** Every shown Project record of a forest or tree below `from`, depth first (folded branches included). */
    function recordsOf(tree, from = TREE.home) {
      const records = []
      const walk = key => { for (const id of tree.children(key)) { records.push(tree.record(id)); walk(id) } }
      walk(from)
      return records
    }
    /** A Project's name, or '' without one. */
    const nameOf = record => (typeof record.name === 'string' ? record.name : '')
    /**
     * The lights of every session below a Project, in TREE.light's order, each `{light, names}` with the names
     * of the Projects that show it: what an ancestor repeats for the rows it hides (a folded row, a rail icon).
     */
    function childLights(tree, id) {
      const records = recordsOf(tree, id)
      return TREE.light.order.map(light => ({ light, names: records.filter(record => tree.facts(record.id).lights.includes(light)).map(nameOf) })).filter(({ names }) => names.length > 0)
    }
    /** Where a row's own content starts at `level` (after the lane and the level's indent), px. */
    const startOf = (level, step) => TREE.padPx + TREE.lanePx + level * step
    /**
     * A tree row's lines as `{hook, style}` boxes in the row's own box (README "连线"): the lines of the
     * ancestors that still have siblings below it, its own hook from its parent's line (a corner into its
     * triangle, or across the empty triangle column to its icon), the parent's line on past it unless it
     * is the last child, and, when open, the start of its own line under its triangle. Every line runs
     * through the gap between rows, so the lines of consecutive rows join.
     */
    function treeLines(row, step) {
      const half = TREE.gapPx / 2
      const mid = TREE.rowPx / 2
      const drop = level => startOf(level, step) + TREE.dropInsetPx
      const line = (left, top) => ({ hook: false, style: { left, top, bottom: -half } })
      const lines = []
      for (let level = 0; level < row.level - 1; level += 1) if (row.rails[level + 1]) lines.push(line(drop(level), -half))
      if (row.level > 0) {
        const x = drop(row.level - 1)
        const end = startOf(row.level, step) + (row.has ? TREE.triEdgePx - TREE.hookShortPx : TREE.twistiePx + TREE.twistieGapPx - TREE.elbowEndGapPx)
        lines.push({ hook: true, style: { left: x, top: -half, height: mid + half, width: end - x, borderEndStartRadius: Math.min(TREE.elbowRadiusPx, end - x) } })
        if (!row.last) lines.push(line(x, mid))
      }
      if (row.open) lines.push(line(drop(row.level), mid + TREE.triPx / 2))
      return lines
    }
    /** Each built-in icon (PROJECT.shapes) as a drawn icon, so one view draws it alone or on a palette tile. */
    const PRESET_ICONS = Object.freeze(Object.fromEntries(PROJECT_ICONS.map(id => [id, Object.freeze({
      viewBox: Object.freeze([0, 0, PROJECT.box.width, PROJECT.box.height]),
      shapes: Object.freeze([Object.freeze({ tag: PROJECT.presetShape.tag, attrs: Object.freeze({ d: PROJECT.shapes[id], ...PROJECT.presetShape.paint }) })]),
    })])))
    /**
     * A Project's icon look (README "自定义图标"; contract amenities/taskboard/docs/project-icon.md), read
     * through the shared drawn-icon checks: drawn + colour = the palette tile (`seat`) with the drawn glyph
     * in its ink; drawn only = the drawn glyph (`glyph`), no tile; colour only = the tile with the built-in
     * glyph; neither = the built-in glyph. `key` changes with any of drawnIcon, iconColor, iconRevision or
     * the built-in icon, so the face redraws and fades in.
     */
    function iconLookOf(record, seat, glyph) {
      const drawn = drawnIconOf(record)
      const color = drawnColorOf(record)
      const preset = drawn === null ? projectIconOf(record.icon) : undefined
      const icon = drawn ?? Object.freeze({ ...PRESET_ICONS[preset], color, revision: DRAWN_ICON.noRevision })
      const I = SIDEBAR.icon
      const kind = drawn !== null ? (color !== null ? I.drawnColor : I.drawn) : (color !== null ? I.color : I.preset)
      return Object.freeze({ icon, kind, preset, size: color !== null ? seat : glyph, key: kind + ':' + drawnKey(icon) + ':' + (preset ?? '') })
    }
    /** The icon's fade on a redraw (TREE.iconFadeMs), through Web Animations as floatIn; returns its stopper. */
    function fadeIn(element) {
      const animation = element?.animate?.(FLOAT_IN.fade, { duration: TREE.iconFadeMs, easing: SURFACE.fadeEasing })
      return () => animation?.cancel()
    }
    /** One of core's projections of a session from DSH's session list, or undefined. */
    const projectedOf = (list, sessionId, key) => list?.projectionsBySession?.[sessionId]?.values?.[key]
    /** A session's last message time (core's projection), or null. */
    function activityOf(list, sessionId) {
      const value = projectedOf(list, sessionId, SIDEBAR.activityKey)
      return Number.isFinite(value) ? value : null
    }
    /**
     * Whether one of core's projections of a session is known: DSH holds its value (null before any
     * message, false without a failure), or a finished read came back without it.
     */
    const projectionKnown = (list, sessionId, key) => {
      const projection = list?.projectionsBySession?.[sessionId]
      return Object.hasOwn(projection?.values ?? {}, key) || SIDEBAR.loaded.includes(projection?.state)
    }
    /** The local midnight `daysBack` days before `ms`'s day, in epoch ms. */
    function startOfDay(ms, daysBack = 0) {
      const day = new Date(ms)
      return new Date(day.getFullYear(), day.getMonth(), day.getDate() - daysBack).getTime()
    }
    /**
     * A row's time as the design dates it: today the clock time, then "Yesterday", a weekday within
     * the week, a date this year, else a full date; formatted in the page copy's language.
     */
    function activityLabel(at, now, text) {
      const format = (options) => new Intl.DateTimeFormat(text.intl, options).format(new Date(at))
      if (at >= startOfDay(now)) return format(SIDEBAR.format.clock)
      if (at >= startOfDay(now, 1)) return text.yesterday
      if (at >= startOfDay(now, SIDEBAR.weekdayDays)) return format(SIDEBAR.format.weekday)
      return format(new Date(at).getFullYear() === new Date(now).getFullYear() ? SIDEBAR.format.date : SIDEBAR.format.fullDate)
    }
    /**
     * One view of a page-stream topic (SIDEBAR): null until the first frame `read` takes (loading is never
     * shown as empty), then what it read last; a frame it refuses (null) or a lost stream keeps that (README:
     * a failed read never empties the list). `stream` is fishball-ui's page stream service, or undefined
     * without it.
     */
    function topicFeed(stream, topic, read) {
      let value = null
      let leave
      const listeners = new Set()
      const member = Object.freeze({
        frame(frame) {
          const next = read(frame)
          if (next === null) return false
          value = next
          for (const listener of [...listeners]) listener()
          return true
        },
        health() {},
      })
      return Object.freeze({
        get: () => value,
        subscribe(listener) {
          listeners.add(listener)
          leave ??= stream?.subscribe?.(topic, member)
          return () => {
            listeners.delete(listener)
            if (listeners.size > 0) return
            leave?.()
            leave = undefined
          }
        },
      })
    }
    /** The board's Project records of a fishball-taskboard frame, or null. */
    const boardProjects = frame => (Array.isArray(frame?.[SIDEBAR.projects]) ? frame[SIDEBAR.projects] : null)
    /**
     * A reader of asks frames, null without their cards. After a DSH restart core names no main session until
     * something opens it again, though its cards are still listed; a frame that names none therefore keeps the
     * main session named last, so a page left open keeps main's lights.
     */
    function asksReader() {
      let main = null
      return (frame) => {
        if (!Array.isArray(frame?.cards)) return null
        if (filled(frame.managerSessionId)) main = frame.managerSessionId
        return { ...frame, managerSessionId: main }
      }
    }
    /**
     * The sessions a Fishball card waits on (TREE.light `waiting`), each card naming exactly one: main's and a
     * Project's own cards the session that asked, a task's card the Project its task is in now (task sessions
     * have no row). A card whose Project has no openable row (archived, not started) is main's, which can
     * answer every card. A card with nothing but notices asks for nothing, and contributed `rows` only inform.
     * `main` is the main session's id, or null while nothing names it.
     * `openable` are the active shown Project records, or null before the board's first frame: until then only
     * main's own cards can be placed.
     */
    function askedSessions(cards, main, openable) {
      const { open, question } = SIDEBAR.asks
      const asking = card => card?.state === open && card.kind === question && Array.isArray(card.questions) && card.questions.some(item => item?.notice !== true)
      const rowOf = card => openable.find(record => (typeof card.taskId === 'string' ? record.id === card.projectId : record.projectSessionId === card.sessionId))
      const sessionOf = card => (card.sessionId === main ? main : openable === null ? null : rowOf(card)?.projectSessionId ?? main)
      return new Set(cards.filter(asking).map(sessionOf).filter(filled))
    }
    /**
     * The sidebar's split while the foot holds the list (SIDEBAR `lowerShare`): the foot takes its
     * fixed share of DSH's sidebar column (a flex column), the native scroll region above it the
     * rest, so the upper half is capped by construction. The foot's actions region, a row in DSH,
     * becomes the column the list fills above Settings, which stays at the bottom. Scoped to the
     * foot that holds the list, so any other sidebar keeps DSH's own geometry; the narrow bar's
     * `flex:none!important` (barRules) keeps the bar's own row.
     */
    function sessionFootRules(root) {
      const { hook } = PAGE
      const foot = `${root} ${hook.sidebar}>${hook.foot}:has(.${SIDEBAR.css.root})`
      const folded = `${root} ${hook.sidebar}:has(${SIDEBAR.targetsFolded}):has(.${SIDEBAR.css.root})`
      return [
        `${foot}{flex:0 0 ${SIDEBAR.lowerShare};min-height:0}`,
        `${foot}>${hook.footActions}{flex:1 1 0;min-height:0;flex-direction:column}`,
        // One line of targets: DSH's scroll region is a size container, whose content would not count for its height.
        `${folded}>${hook.foot}:has(.${SIDEBAR.css.root}){flex:1 0 ${SIDEBAR.lowerShare}}`,
        `${folded}>${hook.upper}{flex:0 1 auto;min-height:0;container-type:normal}`,
        // The region now ends at that line, which DSH's fade over its last 24px (an empty overlay) would wash out.
        `${folded}>${hook.upper}>:empty{display:none}`,
      ]
    }

    /** The list's style rules (mountStyles), DSH's sidebar geometry as fishball-ui's target list draws it, and the tree (TREE). */
    function sessionRules() {
      const C = SIDEBAR.css
      const H = SIDEBAR.hook
      const V = TREE.var
      const M = TREE.main
      const rail = `.${C.root}[${H.root}="${SIDEBAR.view.rail}"]`
      const spinner = `[${H.dotState}="${TREE.signal.running}"]`
      const L = TREE.light
      const ink = name => `var(${L.var(name)})`
      const inks = palette => Object.entries(palette).map(([name, value]) => L.var(name) + ':' + value).join(';')
      const light = signal => `.${C.light}[${H.dotState}="${signal}"]`
      return [
        // The lower half of the sidebar: it fills the foot's actions region above Settings
        // (sessionFootRules) and scrolls its Project rows on its own. The line is a neutral grey at every
        // level: a Project's colour marks identity only (amenities/taskboard/docs/project-icon.md).
        `.${C.root}{display:flex;flex-direction:column;flex:1;min-height:0;margin:0 8px 0 4px;border-top:.5px solid var(--dsw-alias-border-l3);${V.line}:color-mix(in srgb,var(--dsw-alias-label-primary) 30%,transparent)}`,
        `.${C.root}{${inks(L.ink)};${V.tint}:var(${AVATAR.hoverVar.light})}`,
        `${DRAWN_ICON.dark} .${C.root}{${inks(L.inkDark)};${V.tint}:var(${AVATAR.hoverVar.dark})}`,
        `${rail}{align-items:center;margin:0;padding-top:4px}`,
        `.${C.head}{display:flex;align-items:center;justify-content:space-between;padding:6px 2px 2px 8px;font:var(--dsw-font-xxs-strong-12);color:var(--dsw-alias-label-tertiary)}`,
        // The main session stays in place at the top, above the heading, with a line under it; only the Project rows scroll.
        `.${C.main}{display:flex;flex-wrap:wrap;align-items:center;gap:2px;flex:none;min-width:0}`,
        `.${C.main}:not(:last-child){padding-bottom:${M.edgePx}px;margin-bottom:${M.belowPx}px;border-bottom:.5px solid var(--dsw-alias-border-l3)}`,
        `${rail} .${C.main}{flex-direction:column}`,
        `.${C.root}:not([${H.root}="${SIDEBAR.view.rail}"]) .${C.main}{margin-top:${M.edgePx}px}`,
        // Wide: the row, its status and Retry need more than the column's usual width together. The row and Retry share the first
        // line, Retry at its end; a status with a Retry (every one but `starting`) takes the next, under the name.
        `.${C.main}>.${C.treeRow}{flex:1 1 auto;width:auto}`,
        `.${C.main}>.${PAGE.css.row}{width:auto;margin-inline-start:auto}`,
        `.${C.main}>.${C.treeRow}~.${PAGE.css.status}:not([${PAGE.statusKind}="${NAV_STATUS.starting.kind}"]){order:1;flex-basis:100%;box-sizing:border-box;padding:0 4px 6px ${startOf(0, TREE.stepMaxPx) + TREE.twistiePx + TREE.twistieGapPx - M.seatShiftPx + M.seatPx + M.seatGapPx}px}`,
        `.${C.list}{display:flex;flex-direction:column;gap:${TREE.gapPx}px;flex:1;min-height:0;overflow-y:auto;overscroll-behavior:contain;margin:2px 0 0;padding:0 0 8px;list-style:none}`,
        `${rail} .${C.list}{align-items:center}`,
        `.${C.row}{${V.rowBg}:transparent;display:flex;align-items:center;gap:8px;width:100%;min-width:0;min-height:${TREE.rowPx}px;box-sizing:border-box;padding:6px 8px;border:none;border-radius:var(--dsw-radius-md);background:var(${V.rowBg});color:var(--dsw-alias-label-primary);font:var(--dsw-font-s-14);text-align:left;cursor:pointer}`,
        `${rail} .${C.row}{width:36px;height:36px;padding:0;justify-content:center}`,
        // Hover: the row's own background with main's theme colour (hoverTintOf) mixed in, never a second layer. Before the look is
        // published (syncAppearance) there is no theme colour: a row then takes DSH's hover fill, the current one keeps its own.
        `@media (hover:hover){[${AVATAR.iconAttr}] .${C.row}:hover{background:color-mix(in srgb,var(${V.tint}) ${TREE.hoverMixPercent}%,var(${V.rowBg}))}`
          + `:root:not([${AVATAR.iconAttr}]) .${C.row}:hover:not([aria-current="true"]){${V.rowBg}:var(--dsw-alias-interactive-bg-hover)}}`,
        `.${C.row}:focus-visible{outline:var(--dsw-focus-ring-width) solid var(--dsw-focus-ring-color,var(--dsw-alias-state-business-primary));outline-offset:-2px}`,
        // The current row: its fill, bold name and accent, beside aria-current.
        `.${C.row}[aria-current="true"]{${V.rowBg}:var(--dsw-alias-interactive-bg-active);color:var(--dsw-alias-state-business-primary);font-weight:600}`,
        `.${C.icon}{flex:none;display:inline-flex;color:var(--dsw-alias-label-secondary)}`,
        `.${C.row}[aria-current="true"] .${C.icon}{color:inherit}`,
        // A long, RTL or Unicode name is cut visually; its full path is in its tooltip and accessible name.
        `.${C.name}{flex:1;min-width:0;overflow:hidden;text-overflow:ellipsis;white-space:nowrap;unicode-bidi:plaintext}`,
        `.${C.meta}{flex:none;font:var(--dsw-font-xxs-12);color:var(--dsw-alias-label-tertiary)}`,
        `.${C.row}[${H.state}="${SIDEBAR.unavailable}"] .${C.meta}{color:var(--dsw-alias-state-error-primary)}`,
        `.${C.empty}{margin:0;padding:6px 8px 6px 32px;font:var(--dsw-font-xs-13);color:var(--dsw-alias-label-secondary)}`,
        // The archived list's search box, as DSH's own workspace search draws its open one.
        `.${C.search}{flex:none;display:flex;align-items:center;gap:6px;height:32px;margin:4px 4px 2px;padding:0 8px;box-sizing:border-box;border:.5px solid var(--dsw-alias-border-l4);border-radius:var(--dsw-radius-md);color:var(--dsw-alias-label-tertiary);cursor:text}`,
        `.${C.search} svg{flex:none}`,
        `.${C.search} input{flex:1;min-width:0;padding:0;border:none;outline:none;background:transparent;font:var(--dsw-font-xs-13);color:var(--dsw-alias-label-primary)}`,
        `.${C.search} input::placeholder{color:var(--dsw-alias-label-tertiary)}`,
        // Tree rows: [state lane][indent][triangle][gap][seat][name][time]; the start padding (set inline) is
        // the lane plus the level's indent.
        `.${C.list}[role="${TREE.role.tree}"]{container-type:inline-size}`,
        `.${C.treeRow}{position:relative;gap:0;height:${TREE.rowPx}px;padding-inline-start:var(${V.start})}`,
        `.${C.lines}{position:absolute;inset:0;pointer-events:none}`,
        `.${C.line}{position:absolute;width:0;border-inline-start:1px solid var(${V.line})}`,
        `.${C.hook}{position:absolute;box-sizing:border-box;border-inline-start:1px solid var(${V.line});border-block-end:1px solid var(${V.line})}`,
        // The state lane: the light's 12px slot at the same x on every level, kept while empty. Running is DSH's
        // loader with a 2px stroke (owner, 2026-12-21: DSH's own 1px tertiary ring reads as an empty circle);
        // marked important to outrank the custom properties StateDot writes inline.
        `.${C.lane}{position:absolute;inset-inline-start:${TREE.padPx}px;top:0;bottom:0;width:${TREE.lanePx}px;display:inline-flex;align-items:center;justify-content:center;pointer-events:none}`,
        `:is(.${C.lane},.${C.heldRun},.${C.badge}) ${spinner}{color:var(--dsw-alias-label-secondary);--dsh-state-dot-stroke:2px!important;--dsh-state-dot-inset:1px!important}`,
        `:is(.${C.lane},.${C.badge}) ${spinner}{color:${ink('running')};--dsh-state-dot-inset:0px!important}`,
        // The other lights (TREE.light): a circle, a rounded square with an x, a diamond. They keep their inks
        // where the system forces its own colours, which would otherwise erase a shape made of its background.
        `.${C.light}{flex:none;display:inline-flex;align-items:center;justify-content:center;box-sizing:border-box;forced-color-adjust:none}`,
        `${light(TREE.signal.unread)}{width:8px;height:8px;border-radius:50%;corner-shape:round;background:${ink('unread')}}`,
        `${light(TREE.signal.failed)}{width:10px;height:10px;border-radius:2.5px;background:${ink('failed')};color:${ink('cross')}}`,
        // 8.48px on its corner is 12px across.
        `${light(TREE.signal.waiting)}{width:8.48px;height:8.48px;transform:rotate(45deg);background:${ink('waiting')};border:1px solid ${ink('edge')}}`,
        // The triangle: DSH's workspace-tree triangle, a quarter turn when open; its hit area reaches past
        // the glyph without moving the layout. A folded branch holding the open session wears DSH's active tint.
        `.${C.twistie}{position:relative;flex:none;display:inline-flex;align-items:center;justify-content:center;width:${TREE.twistiePx}px;height:20px;margin-inline-end:${TREE.twistieGapPx}px;color:var(--dsw-alias-label-tertiary)}`,
        `.${C.twistie} svg{flex:none;transition:transform 150ms var(--ds-ease-in-out)}`,
        `.${C.twistie}:not([${H.twistie}="${SIDEBAR.twistie.none}"]){cursor:pointer}`,
        `.${C.twistie}:not([${H.twistie}="${SIDEBAR.twistie.none}"])::before{content:"";position:absolute;inset:-8px -8px -8px -10px}`,
        `.${C.twistie}[${H.twistie}="${SIDEBAR.twistie.open}"] svg{transform:rotate(90deg)}`,
        `@media (hover:hover){.${C.twistie}:not([${H.twistie}="${SIDEBAR.twistie.none}"]):hover{color:var(--dsw-alias-label-primary)}}`,
        `.${C.row}[${H.currentInside}] .${C.twistie}{color:var(--dsw-alias-state-business-primary)}`,
        // The icon seat: the palette tile or a bare glyph centred in it, so every name starts at one place.
        `.${C.seat}{position:relative;flex:none;display:inline-flex;align-items:center;justify-content:center;margin-inline-end:${TREE.seatGapPx}px}`,
        `.${C.main}>.${C.treeRow}{height:${M.rowPx}px}`,
        `.${C.main}>.${C.treeRow} .${C.name}{font-size:${M.namePx}px;font-weight:600}`,
        `.${C.main}>.${C.treeRow} .${C.seat}{margin-inline:${-M.seatShiftPx}px ${M.seatGapPx}px}`,
        `${rail} .${C.seat}{margin:0}`,
        `.${C.face}{display:inline-flex;align-items:center;justify-content:center;line-height:0}`,
        // Unread: the name in bold (the lane holds the dot), and the time when it is the row's own.
        `.${C.row}[${H.unread}] .${C.name}{font-weight:600}`,
        `.${C.activity}{flex:none;display:inline-flex;align-items:center;gap:6px;margin-inline-start:8px;font:var(--dsw-font-xxs-12);color:var(--dsw-alias-label-tertiary);font-variant-numeric:tabular-nums}`,
        `.${C.row}[${H.unread}] [${H.time}]:not([${H.time}="${SIDEBAR.inherited}"]){color:var(--dsw-alias-label-primary);font-weight:600}`,
        `[${H.time}="${SIDEBAR.inherited}"]{color:var(--dsw-alias-label-caption)}`,
        `.${C.row}[aria-current="true"] .${C.activity}{color:inherit}`,
        // What a folded branch hides: the hidden sessions' own red and yellow lights, a spinner while one runs, and
        // how many ask for the owner. The lights come first, so the spinner, the count and the time keep their places.
        `.${C.heldLights}{flex:none;display:inline-flex;gap:2px}`,
        `.${C.heldLight}{width:${L.px}px;height:${L.px}px;display:inline-flex;align-items:center;justify-content:center}`,
        `.${C.heldRun}{display:inline-flex;line-height:0}`,
        `.${C.heldCount}{--fishball-tone:var(--dsw-alias-state-success-primary);display:inline-flex;align-items:center;gap:4px;height:16px;padding:0 6px;border-radius:8px;box-sizing:border-box;font:600 11px/16px var(--dsw-font-family);color:var(--fishball-tone);background:color-mix(in srgb,var(--fishball-tone) 14%,transparent)}`,
        `.${C.heldCount}::before{content:"";width:6px;height:6px;border-radius:50%;background:currentColor}`,
        `.${C.heldCount}[${H.dotState}="${TREE.signal.waiting}"]{--fishball-tone:var(--dsw-alias-state-warn-primary)}`,
        `.${C.heldCount}[${H.dotState}="${TREE.signal.failed}"]{--fishball-tone:var(--dsw-alias-state-error-primary)}`,
        // The rail: each icon's light on its corner, the face cut around its slot so nothing
        // shows behind it on any fill; a first-level icon whose branch holds the open session wears DSH's fill.
        `.${C.badge}{position:absolute;top:-4px;right:-5px;width:${L.px}px;height:${L.px}px;display:inline-flex;align-items:center;justify-content:center;line-height:0}`,
        `${rail} .${C.face}{width:${TREE.railSeatPx}px;height:${TREE.railSeatPx}px}`,
        `.${C.seat}[${H.seatBadge}] .${C.face}{-webkit-mask:radial-gradient(${TREE.badgeCut});mask:radial-gradient(${TREE.badgeCut})}`,
        `${rail} .${C.row}[${H.currentInside}]:not([aria-current="true"]){${V.rowBg}:var(--dsw-alias-interactive-bg-hover)}`,
        `@container (max-width:${TREE.narrow.lightsPx}px){.${C.heldLights}~[${H.time}]{display:none}}`,
        `@container (max-width:${TREE.narrow.heldPx}px){[${H.held}]~[${H.time}]{display:none}}`,
        `@container (max-width:${TREE.narrow.allPx}px){.${C.treeRow} [${H.time}]{display:none}}`,
        `@media ${SURFACE.reducedQuery}{.${C.twistie} svg{transition:none}}`,
      ]
    }

    /**
     * Run `setup(own)`, where `own(dispose)` records each part's disposer right after the part is
     * mounted. Returns one disposer for every owned part, in reverse order. When setup throws
     * part-way, the parts already mounted are disposed before the error propagates: cordis then
     * marks the entry failed and its context inactive, and an observer, subscriber or listener
     * left behind would keep reading ctx.locale/ctx.layout and throw "in inactive context" on
     * every later event (B1).
     *
     * Every disposer runs even when one throws, or the parts after it in the loop would leak the
     * same way. The error that propagates is the setup's own, so cordis reports the real cause;
     * on teardown it is the first disposer's. Any other disposer error is rethrown on its own
     * microtask, which reaches the page's uncaught-error reporting without breaking the
     * unwinding. Not a cordis iterable effect: its dispose loop (both SDKs) stops at the first
     * throwing disposer and lets that error replace the setup error.
     */
    function mountAll(setup) {
      const disposers = []
      const disposeAll = () => {
        const errors = []
        for (const dispose of disposers.splice(0).reverse()) {
          try { dispose() } catch (error) { errors.push(error) }
        }
        return errors
      }
      const raise = (primary, others) => {
        for (const error of others) queueMicrotask(() => { throw error })
        throw primary
      }
      try {
        setup(dispose => { disposers.push(dispose) })
      } catch (error) {
        raise(error, disposeAll())
      }
      return () => {
        const errors = disposeAll()
        if (errors.length > 0) raise(errors[0], errors.slice(1))
      }
    }

    /** Whether the window is in the narrow bar range (`PAGE.narrow.query`), followed live. */
    function useNarrow() {
      const media = React.useMemo(() => window.matchMedia(PAGE.narrow.query), [])
      return React.useSyncExternalStore((listener) => { media.addEventListener('change', listener); return () => media.removeEventListener('change', listener) }, () => media.matches)
    }

    // Native conversation rows, composer, header actions and rightbar remain mounted: no
    // replacement chat engine or unsupported readonlySettings prop. Beyond CSS presentation the
    // page adds only the shortcut gate, the frame guard, the manager selection, empty occupants of
    // the shadowed slots, its Settings launcher and the sidebar's Project sessions list (SIDEBAR).
    // Hosted Frame Readiness v1. These classic clients ship separately; the wire values are
    // defined in the connector contract (dsh-fishball/docs/history/connector-contract.md §1.5) and
    // its receiver, dsh-connector's ui/src/client/client.shell.js FRAME_READY, restates them too: no
    // code export owns them (Fishball and the connector share no module), so
    // the root `tests/client-constants-parity.test.mjs` checks the two copies match. Never include location, session state or credentials.
    const FRAME_READY = Object.freeze({ type: 'fishball:frame-ready', version: 1 })
    const announcement = Symbol.for(FRAME_READY.type)
    function announceFrameReady() {
      const parent = window.parent
      if (!parent || parent === window || document[announcement]) return
      // The frame sends no referrer. Where the browser withholds ancestorOrigins, only the
      // identical public marker may use a wildcard, still sent solely to the immediate parent.
      const origin = window.location.ancestorOrigins?.[0]
      parent.postMessage(FRAME_READY, origin && origin !== 'null' ? origin : '*')
      document[announcement] = true // plugin re-application must not announce this document twice
    }

    function apply(ctx) {
      ctx.effect(() => mountAll(own => {
        // First, so it is released last: the native workspace browser never shows on this page,
        // also not while the styles or the rest of the page mount or unwind (PLAN-MULTI §6.1).
        const occupy = (name, Component) => ctx.slots.inject(name, () => ctx.slots.register({ name, priority: PAGE.priority }, Component))
        for (const name of SHADOWED_SLOTS) own(occupy(name, Empty))
        applyLanguage(ctx, own)
        const language = mountLanguageSwaps(ctx)
        own(language.dispose)
        own(mountStyles())
        // Main's self-drawn icon (null when none), a candidate for the main session's appearance.
        const mainIcon = createCell(null)
        own(mainIcon.clear)
        const iconHeard = createCell(false)
        own(iconHeard.clear)
        own(mountMainIcon(ctx, mainIcon, iconHeard))
        // Created before the main session row that reads it; mountAppearance keeps it on the saved look.
        const appearance = createCell(null)
        own(appearance.clear)
        own(mountAppearance(ctx, mainIcon, { heard: iconHeard.get, subscribe: iconHeard.subscribe }, appearance))
        // Keep the host-selected replies separate from DSH’s native process rows.
        const boundaries = createBoundaries()
        const manager = createCell(null)
        const approvedProject = createCell(null)
        const viewKind = createCell(PAGE.view.none)
        const entrance = createBubbleEntrance(ctx)
        own(boundaries.clear)
        own(approvedProject.clear)
        own(viewKind.clear)
        own(entrance.dispose)
        own(ctx.uiConversation.events.register(messageDefinition()))
        // Stable across renders, so React subscribes once; LocaleRuntime methods need `this`.
        const locale = { subscribe: listener => ctx.locale.subscribe(listener), get: () => ctx.locale.getLocale() }
        own(ctx.slots.inject(MESSAGE.slot, () => ctx.slots.register({ name: MESSAGE.slot, key: WAKE_INPUT.kind,
          locale: MESSAGE.locale }, props => h(WakeInputView, { ...props, text: useText(locale) }))))
        own(ctx.slots.inject(MESSAGE.slot, () => ctx.slots.register({ name: MESSAGE.slot, key: EXCHANGE.kind },
          ({ node }) => h(ExchangeRow, { exchange: node.data, text: useText(locale) }))))
        own(ctx.uiConversation.events.register(exchangeDefinition()))
        own(ctx.uiConversation.events.register(hiddenInputDefinition()))
        own(ctx.uiConversation.events.register(wakeInputDefinition()))
        function ManagerMessage(props) {
          const managerId = useCell(manager)
          const projectTarget = useCell(approvedProject)
          const activeView = useCell(viewKind)
          const sessionId = conversationSessionOf(props.viewedSessionId, managerId, projectTarget, activeView)
          const boundary = React.useSyncExternalStore(boundaries.subscribe, () => boundaries.get(sessionId))
          const { turn, phase, seq } = props.node.data
          if (managerId === null || sessionId === null || ((phase === MESSAGE.phase.sent || props.viewedSessionId !== undefined)
            && props.viewedSessionId !== sessionId)) return null
          // A successful settlement identifies itself; refreshing the cutoff for ambiguous legacy
          // calls and final markers must not temporarily hide a delivered send.
          if (phase !== MESSAGE.phase.sent && (!boundary || (phase === MESSAGE.phase.legacy
            ? seq > boundary.afterSeq : phaseOf(boundary, turn) !== MESSAGE.phase.direct || seq <= boundary.afterSeq))) return null
          const location = props.node.location?.turn
          const fileMentions = phase !== MESSAGE.phase.direct || location === undefined || typeof props.openFile !== 'function'
            ? undefined : ctx.get?.('chatFileMentions')?.forClosing({ turn: location, seq, openFile: props.openFile }, sessionId)
          return h(MessageNodeView, { ...props, fileMentions, sessionId, entrance })
        }
        own(ctx.slots.inject(MESSAGE.slot, () => ctx.slots.register({ name: MESSAGE.slot, key: MESSAGE.kind,
          locale: MESSAGE.locale, inject: viewedSessionId => ({ viewedSessionId }) }, ManagerMessage)))
        own(mountChatVisibility(ctx, manager, entrance, approvedProject))
        own(ctx.uiConversation.userText.register(answerEnvelopeRule))
        document.documentElement.setAttribute(PAGE.root, '')
        own(() => document.documentElement.removeAttribute(PAGE.root))
        const gate = createCell(GATE.pending)
        own(() => { manager.clear(); gate.clear() })
        const shortcuts = mountShortcuts(ctx, gate)
        own(shortcuts.dispose)
        const session = mountSession(ctx, manager, gate, shortcuts, boundaries, approvedProject, entrance, viewKind)
        own(session.dispose)
        // The task board's report entry asks the page for the verified target it may show (U13); the
        // page remains the only owner of DSH selection and of the approved-view projection. U13a adds
        // the live target sync and the closed-task first-send interception dock.
        const viewService = Object.freeze({
          openTask: target => session.openTask(target), syncTasks: tasks => session.syncTasks(tasks),
          openProjectSession: target => session.openProjectSession(target), syncProjects: projects => session.syncProjects(projects),
          viewTarget: () => session.viewTarget(),
          // PS1-WORKER: the ask deck's Project chip reads the live record here and has its icon drawn here, by the
          // sidebar rows' own rule (iconLookOf: self-drawn glyph and palette colour, else the built-in glyph), so the
          // icon set, its checks and its palette rules are not restated in the deck. `projectIcon` answers a React element:
          // the Project's live look, or `icon` (a built-in id) while the board has not synced that Project; `seat` and
          // `glyph` are the px of a palette tile and of a bare glyph.
          projectRecord: projectId => session.projectRecord(projectId),
          onProjects: listener => session.onProjects(listener),
          projectIcon({ id, icon }, { seat, glyph }) {
            const look = iconLookOf(session.boardRecord(id) ?? { icon }, seat, glyph)
            return h(DrawnIcon, { icon: look.icon, size: look.size })
          },
        })
        const provide = typeof ctx.provide === 'function' ? ctx.provide.bind(ctx)
          : typeof ctx.reflect?.provide === 'function' ? (name, value) => ctx.reflect.provide(name, value) : null
        if (provide) own(provide(PAGE.service, viewService))
        own(ctx.slots.inject(REOPEN.slot, () => ctx.slots.register({
          name: REOPEN.slot, id: REOPEN.id, order: REOPEN.order, inject: sessionId => ({ sessionId }),
        }, makeTaskReopenDock(session, locale))))
        const statusLoad = mountStatusLoad(session, manager, gate)
        own(statusLoad.dispose)
        // The Project rows whose last open was refused; held here, not in a row, so a remount (rail <->
        // wide column, drawer) keeps the mark.
        const unopened = createCell(new Set())
        own(unopened.clear)
        // DSH's session list, for the rows' last message times; stable, so React subscribes once.
        const sessionList = { subscribe: listener => ctx.sessions.list.subscribe(listener), get: () => ctx.sessions.list.getSnapshot() }
        // DSH's session status table (running, waiting, unread) for the rows' lights; stable likewise.
        const sessionStatus = { subscribe: listener => ctx.uiSession.sessionStatus.subscribe(listener), get: () => ctx.uiSession.sessionStatus.getSnapshot() }
        // The tree's manual folds (README "折叠"): Project id -> {expanded, basis}, page memory only (never
        // persisted), held here so a remount (rail <-> wide column, drawer) keeps them.
        const folds = createCell(new Map())
        own(folds.clear)
        // The shown Project, and whether the tree still owes it an opening of its folded ancestors (README
        // "折叠"): owed when the shown Project changes, also while the rail is drawn, and paid once by the
        // tree, so a remount with the same session shown keeps a manual fold. Page memory only.
        const reveal = createCell(Object.freeze({ project: null, owed: false }))
        own(reveal.clear)
        own(mountRemovals(ctx))
        own(mountFrameGuard())
        const drawerBar = createCell(false)
        own(drawerBar.clear)
        own(mountSheet(ctx, drawerBar))
        /** Row 9: the element in `ref` floats in once per live substitution of the page's copy. */
        const useLanguageSwap = ref => useLiveChange(useCell(language.swaps), () => floatIn([ref.current]))
        /**
         * One page control in the sidebar, drawn as DSH draws the sidebar's own: in the wide column
         * a row with its icon and name; in the rail and the bar the icon alone, named by `label`
         * (aria-label) and shown in DSH's Tooltip. `kind` is its `data-fishball-nav` hook.
         */
        /** DSH's Tooltip naming a page control in the rail and the bar; off in the wide column, where the control shows its name (a session row turns it on). */
        const railTooltip = (narrow, wide, label, child, props) => h(Tooltip, { ...(narrow ? PAGE.tooltip.bar : PAGE.tooltip.rail), label, disabled: wide, ...props }, child)
        function PageControl({ wide, kind, label, Icon, shortcutKeys, className, controlRef, ...props }) {
          const narrow = useNarrow()
          const classes = [PAGE.css.iconButton, wide ? PAGE.css.row : PAGE.css.rail, className].filter(Boolean).join(' ')
          const button = h(Button, { ...PAGE.button, type: 'button', ...props, ref: controlRef, className: classes, [PAGE.navKind]: kind, 'aria-label': label },
            h(Icon, { size: wide ? PAGE.icon.wide : PAGE.icon.rail }), wide ? h('span', null, label) : null)
          return railTooltip(narrow, wide, label, button, { shortcutKeys })
        }
        /**
         * One row of the Project sessions list (SIDEBAR) drawn as a native button: the main session,
         * and in the rail each first-level Project. In the wide column: the state lane, an empty
         * triangle column (so main's light and icon stand in the tree's columns), the icon, name
         * and time or state word; in the rail its icon alone, with its light on the corner, or without one
         * `childLight`, that of the sessions the rail hides. Both are
         * named by `label` (labelOf: aria-label and DSH's Tooltip), so a row says there what its light
         * means and why it is unavailable. `aria-current` marks the view shown now. A native button, so Tab, Enter and Space work.
         */
        function SessionRow({ wide, kind, sessionId, projectId, name, label, icon, seatPx = TREE.seatPx, current, meta, state, navKind, navIcon, rowRef, onClick, light, childLight, unread, currentInside }) {
          const narrow = useNarrow()
          const { hook, css } = SIDEBAR
          const row = h('button', {
            ref: rowRef, type: 'button', className: wide ? css.row + ' ' + css.treeRow : css.row, onClick, 'aria-label': label,
            'aria-current': current ? 'true' : undefined, [hook.kind]: kind, [hook.session]: sessionId ?? undefined, [hook.project]: projectId,
            [hook.state]: state, [PAGE.navKind]: navKind, [AVATAR.navAttr]: navIcon,
            [hook.signal]: light, [hook.unread]: unread ? '' : undefined, [hook.currentInside]: currentInside ? '' : undefined,
            style: wide ? { [TREE.var.start]: startOf(0, TREE.stepMaxPx) + 'px' } : undefined,
          },
          wide ? h(Lane, { light }) : null,
          wide ? h(Twistie, { state: SIDEBAR.twistie.none }) : null,
          h(Seat, { size: wide ? seatPx : TREE.railSeatPx, badge: wide ? undefined : light ?? childLight }, icon),
          wide ? h('span', { className: css.name }, name) : null,
          wide ? meta : null)
          return railTooltip(narrow, wide, label, row, { disabled: false, ...(wide ? PAGE.tooltip.row : {}) })
        }
        /** A state word in place of the time (starting, start failed, unavailable). */
        const stateWord = (text, state) => h('span', { className: SIDEBAR.css.meta }, text.state[state])
        /** A row's time (a `time` element drawing `label`), dimmed when it is a visible descendant's message, or null. */
        function timeOf(at, label, inherited) {
          if (at === null) return null
          return h('time', { className: SIDEBAR.css.meta, dateTime: new Date(at).toISOString(), [SIDEBAR.hook.time]: inherited ? SIDEBAR.inherited : '' }, label)
        }
        /** A folded row's red and yellow lights for the sessions it hides (`below`: childLights), or nothing. */
        function HeldLights({ below }) {
          return below.length === 0 ? null : h('span', { className: SIDEBAR.css.heldLights },
            below.map(({ light }) => h('span', { key: light, className: SIDEBAR.css.heldLight, [SIDEBAR.hook.heldLight]: TREE.signal[light] }, h(Light, { signal: TREE.signal[light] }))))
        }
        /**
         * The right edge (README "状态"): on a folded row first what it hides (HeldLights, a spinner while a
         * hidden session runs, the count of hidden sessions that ask for the owner in the most urgent
         * colour), then the time, whatever the row's own light.
         */
        function Activity({ hidden, below = [], time }) {
          const { css, hook } = SIDEBAR
          const held = hidden !== null && (hidden.running > 0 || hidden.asks > 0)
          return h('span', { className: css.activity },
            h(HeldLights, { below }),
            held ? h('span', { [hook.held]: '' },
              hidden.running > 0 ? h('span', { className: css.heldRun, [hook.heldRunning]: '' }, h(StateDot, { state: TREE.signal.running, size: TREE.heldSpinPx })) : null,
              hidden.asks > 0 ? h('span', { className: css.heldCount, [hook.heldCount]: '', [hook.dotState]: hidden.tone }, String(hidden.asks)) : null) : null,
            time)
        }
        /** A Project name inside a longer text (SIDEBAR.isolate). */
        const isolated = name => SIDEBAR.isolate.open + name.replace(SIDEBAR.isolate.inner, '') + SIDEBAR.isolate.close
        /** A Project's full path, else its name, each name isolated. */
        const pathOf = record => (filled(record.project_path) ? record.project_path : nameOf(record)).split(SIDEBAR.pathJoin).map(isolated).join(SIDEBAR.pathJoin)
        /**
         * A row's accessible name and tooltip: its full path, its state word or else the time it shows (`time`,
         * also where a narrow list hides it), every true fact of its own session
         * (those its one light hides too), and what it hides: the lights of child Projects with their names
         * (`below`: childLights), and a folded row's count and spinner (`hidden`).
         */
        const labelOf = (text, path, { state, time, facts = NO_FACTS, below = [], hidden = null } = {}) => [path, text.state[state] ?? time, ...facts.lights.map(light => text.lights[light]),
          ...below.map(({ light, names }) => text.children(names.slice(0, TREE.light.namesMax).map(isolated), Math.max(0, names.length - TREE.light.namesMax), text.lights[light])),
          hidden?.asks > 0 ? text.inside(hidden.asks) : null, hidden?.running > 0 ? text.insideRunning : null].filter(Boolean).join(SIDEBAR.nameJoin)
        /** A session's light (TREE.light) by its signal: DSH's loader while running, else its own shape. */
        function Light({ signal }) {
          const L = TREE.light
          if (signal === TREE.signal.running) return h(StateDot, { state: signal, size: L.px })
          return h('span', { className: SIDEBAR.css.light, [SIDEBAR.hook.dotState]: signal }, signal === TREE.signal.failed
            ? h('svg', { width: L.crossPx, height: L.crossPx, viewBox: L.crossBox, fill: 'none', stroke: 'currentColor', strokeWidth: L.crossStroke, strokeLinecap: 'round' }, h('path', { d: L.cross })) : null)
        }
        /** The state lane: the session's own light at the row's start, the same place at every level. */
        function Lane({ light }) {
          return h('span', { className: SIDEBAR.css.lane, 'aria-hidden': 'true', [SIDEBAR.hook.lane]: '' }, light ? h(Light, { signal: light }) : null)
        }
        /** The triangle: DSH's tree triangle, or its empty column; pressing it only folds or unfolds. */
        function Twistie({ state, onToggle }) {
          const shown = state !== SIDEBAR.twistie.none
          return h('span', {
            className: SIDEBAR.css.twistie, 'aria-hidden': 'true', [SIDEBAR.hook.twistie]: state,
            onClick: shown && onToggle ? event => { event.stopPropagation(); onToggle() } : undefined,
          }, shown ? h(IconTriangleRightFillRegular, { size: TREE.triPx }) : null)
        }
        /** The icon seat, with the rail's light on its corner (the face is cut around it, so nothing shows behind it). */
        function Seat({ size, badge, children }) {
          const { css, hook } = SIDEBAR
          return h('span', { className: css.icon + ' ' + css.seat, 'aria-hidden': 'true', style: { width: size, height: size }, [hook.seatBadge]: badge ?? undefined },
            children,
            badge ? h('span', { className: css.badge, [hook.badge]: badge }, h(Light, { signal: badge })) : null)
        }
        /**
         * An icon face (iconLookOf): the drawn or built-in glyph, on the palette tile with a colour. A new
         * look (drawn icon, colour, revision or built-in) redraws at once and fades in.
         */
        function Face({ look }) {
          const ref = React.useRef(null)
          useLiveChange(look.key, () => fadeIn(ref.current))
          return h('span', { ref, className: SIDEBAR.css.face, [SIDEBAR.hook.icon]: look.kind, [SIDEBAR.hook.preset]: look.preset },
            h(DrawnIcon, { icon: look.icon, size: look.size }))
        }
        /** The lines of a tree row (treeLines) at the tree's step. */
        function Lines({ row, step }) {
          const { css, hook } = SIDEBAR
          return h('span', { className: css.lines, 'aria-hidden': 'true', [hook.lines]: '' },
            treeLines(row, step).map((line, index) => h('span', {
              key: index, className: line.hook ? css.hook : css.line, [line.hook ? hook.hookLine : hook.line]: '', style: line.style,
            })))
        }
        /**
         * The main session's row ("Everything"), always first, above the heading, and never scrolled away: back to the manager's
         * conversation (the "Fishball" entry it replaces), and, while the page is not protected,
         * its status and Retry beside it (in the rail below it).
         */
        function MainRow({ wide, text, current, facts, now }) {
          // Every hook runs on every render (no short-circuit between them).
          const lookupFailed = useCell(session.lookupFailed)
          const selectFailed = useCell(session.selectFailed)
          const assigned = useCell(manager)
          const answered = useCell(session.answered)
          const state = useCell(gate)
          const narrow = useNarrow()
          const shown = useCell(appearance)
          const settled = useCell(statusLoad.settled)
          const box = React.useRef(null)
          const status = navStatus(text, { starting: !answered, unavailable: sessionUnavailable({ lookupFailed, selectFailed, assigned }), gate: state })
          const parts = () => Array.from(box.current?.querySelectorAll(STATUS_PARTS) ?? [])
          // The footprint of the status the owner last saw, kept while its successor still fades in.
          const seen = React.useRef(null)
          // Row 7: a change of status kind or presence, never of its translated text. The new status
          // and Retry float in where they stand (from one kind to another the live region stays the
          // same node, so its new text is announced once, not re-inserted); a status that leaves
          // recedes as row 5's footprint, which takes no click. A status replaced again before it has
          // faded in was never really seen: the footprint stays the one the owner last saw (e.g. a
          // Retry that passes unavailable -> pending -> none within a frame recedes where
          // "unavailable" stood). Nothing plays while the page is still loading (mountStatusLoad).
          useLiveChange(status?.kind ?? null, (outgoing) => {
            const faint = seen.current !== null && nowMs() - seen.current.since < FLOAT_IN.fadeMs
            const boxes = faint ? seen.current.boxes : outgoing
            seen.current = status === null ? null : { boxes, since: nowMs() }
            return status !== null ? floatIn(parts()) : stopAll(boxes.map(box => departFootprint(box)))
          }, {
            measure: () => parts().filter(painted).map(part => part.getBoundingClientRect()),
            live: settled,
          })
          const time = wide && status === null && facts.at !== null ? activityLabel(facts.at, now, text) : undefined
          return h('div', { ref: box, className: SIDEBAR.css.main },
            h(SessionRow, {
              wide, kind: SIDEBAR.kind.main, sessionId: assigned, name: text.mainRow, label: labelOf(text, text.mainRow, { time, facts }), current, navKind: NAV.fishball,
              // The main session's appearance tile, as the sidebar mark draws it; the row's hook names the icon shown.
              navIcon: shown?.look.icon,
              // Its seat stays empty, at its size, until the look is certain (mountAppearance).
              seatPx: TREE.main.seatPx,
              icon: h('span', { className: SIDEBAR.css.face }, h(AppearanceTile, { ...shown, size: wide ? TREE.main.seatPx : TREE.railSeatPx })),
              meta: status === null ? h(Activity, { hidden: null, time: timeOf(facts.at, time, false) }) : null,
              light: lightOf(facts), unread: facts.unread,
              // Main's board returns to Default Project, a Project's page having no Back of its own (the owner, 2026-12-24).
              onClick: () => { session.back(); ctx.get?.(SIDEBAR.boardView)?.openRoot({ sessionId: assigned }) },
            }),
            status === null ? null : h(React.Fragment, null,
              // The status's live region holds its whole sentence for assistive technology (visually
              // hidden); the wide row shows its short word, the rail its dot with the sentence in DSH's
              // Tooltip. The region is not focusable; Retry beside it is the control.
              railTooltip(narrow, wide, status.text,
                h('span', { className: PAGE.css.status, role: 'status', title: wide ? status.text : undefined, [PAGE.statusKind]: status.kind },
                  h(StateDot, { state: status.dot }), wide ? h('span', { 'aria-hidden': 'true' }, text.state[status.kind]) : null,
                  h('span', { className: PAGE.css.hidden }, status.text))),
              status.retry ? h(PageControl, { wide, kind: NAV.retry, label: text.retry, Icon: IconRefreshOutlineRegular, onClick: () => session.retry() }) : null))
        }
        /**
         * One row of the tree (README "规则"): its lines, state lane, triangle, icon, name and right edge.
         * A row that rises among its siblings floats in where it lands (`floatIn`, none under reduced
         * motion); the rows it passes stay still, and `live` is false while the times still load. A
         * press opens the Project (openProject); only its triangle folds or unfolds.
         */
        function TreeRow({ tree, row, step, text, live, now, unavailable, tabbable, onToggle }) {
          const ref = React.useRef(null)
          const was = React.useRef(row.rank)
          useLiveChange(row.rank, () => (row.rank < was.current ? floatIn([ref.current]) : null), { live })
          React.useEffect(() => { was.current = row.rank })
          const { hook, css } = SIDEBAR
          const record = tree.record(row.id)
          const sessionState = sessionStateOf(record)
          const { unstarted, state } = rowStateOf(sessionState, unavailable)
          const facts = tree.facts(row.id)
          const folded = row.has && !row.open
          const hidden = folded ? tree.below(row.id) : null
          const below = folded ? childLights(tree, row.id).filter(({ light }) => TREE.light.held.includes(light)) : []
          const at = row.has ? tree.branch(row.id).latest : facts.at
          const time = at === null ? undefined : activityLabel(at, now, text)
          const toggle = () => onToggle(row.id, row.open)
          const light = lightOf(facts)
          const label = labelOf(text, pathOf(record), unstarted ? { state, below } : { state, time, facts, below, hidden })
          return h(Tooltip, { ...PAGE.tooltip.rail, ...PAGE.tooltip.row, label }, h('li', {
            ref, role: TREE.role.item, className: css.row + ' ' + css.treeRow, tabIndex: tabbable ? TREE.tabbable : TREE.untabbable,
            'aria-label': label,
            'aria-level': row.level + 1, 'aria-expanded': row.has ? String(row.open) : undefined,
            'aria-current': facts.current ? 'true' : undefined,
            [hook.kind]: SIDEBAR.kind.project, [hook.project]: row.id,
            [hook.session]: sessionState === null ? undefined : record.projectSessionId, [hook.state]: state, [hook.level]: row.level,
            [hook.signal]: unstarted ? undefined : light, [hook.unread]: !unstarted && facts.unread ? '' : undefined,
            [hook.currentInside]: folded && hidden.current ? '' : undefined,
            style: { [TREE.var.start]: startOf(row.level, step) + 'px' },
            onClick: () => openProject(record),
          },
          h(Lines, { row, step }),
          unstarted ? null : h(Lane, { light }),
          h(Twistie, { state: !row.has ? SIDEBAR.twistie.none : row.open ? SIDEBAR.twistie.open : SIDEBAR.twistie.closed, onToggle: toggle }),
          h(Seat, { size: TREE.seatPx }, h(Face, { look: iconLookOf(record, TREE.seatPx, TREE.glyphPx) })),
          // Chromium drops the ellipsis of a name that shrinks in place, so a changed right edge remounts it.
          h('span', { key: [...below.map(({ light }) => light), hidden?.running > 0, hidden?.asks].join(), className: css.name }, nameOf(record)),
          state !== undefined ? h('span', { className: css.activity }, h(HeldLights, { below }), stateWord(text, state))
            : h(Activity, { hidden, below, time: timeOf(at, time, row.open && at !== facts.at) })))
        }
        /**
         * Open a Project's page as a place on main's board, for one with no session DSH can show (none yet, not started,
         * archived): main is brought back first (a no-op while it is there), then the board is asked. Closing one of DSH's
         * global panels shows the session under it for a moment, and the board drops a request made before that.
         */
        function openPage(record) {
          const sessionId = manager.get()
          if (sessionId === null) return
          session.back()
          ctx.get?.(SIDEBAR.boardView)?.openProject({ sessionId, projectId: record.id })
        }
        /**
         * Open a Project: its session, else its page (openPage). A refused or failed open marks the row (`unopened`), a
         * success clears it.
         */
        function openProject(record) {
          if (sessionStateOf(record) !== SIDEBAR.status.active) return openPage(record)
          const sessionId = record.projectSessionId
          const settle = (opened) => {
            const next = new Set(unopened.get())
            if (opened) next.delete(sessionId)
            else next.add(sessionId)
            if (next.size !== unopened.get().size) unopened.set(next)
          }
          let result
          try {
            result = session.openProjectSession({ projectId: record.id, sessionId, name: nameOf(record), icon: projectIconOf(record.icon) })
          } catch {
            result = false
          }
          Promise.resolve(result).then(opened => settle(opened === true), () => settle(false))
        }
        // Held here, not in the list, so a remount (rail <-> wide column, drawer) keeps the main session it knows.
        const readAsks = asksReader()
        /**
         * What `read` takes of a page-stream topic, followed live (topicFeed). Re-read when fishball-ui's
         * stream service comes or goes (the page can mount before it).
         */
        function useTopic(topic, read) {
          const stream = ctx.get?.(SIDEBAR.pageStream)
          const feed = React.useMemo(() => topicFeed(stream, topic, read), [stream, topic, read])
          return React.useSyncExternalStore(feed.subscribe, feed.get)
        }
        /**
         * The board's Project records for the list, followed live; each new list also
         * reaches the page's own records (syncProjects), so an approved Project conversation follows
         * a rename or an archive with the board closed.
         */
        function useProjects() {
          const projects = useTopic(SIDEBAR.topic, boardProjects)
          React.useEffect(() => { if (projects !== null) session.syncProjects(projects) }, [projects])
          return projects
        }
        /**
         * Whether the pointer or the keyboard is inside `list` (README "上浮": rows keep their places, their
         * folds and the step until it leaves). The pointer counts from entering to leaving; the keyboard from
         * a key inside, or focus entering while the pointer is outside (Tab), until focus leaves the list, so
         * a mouse click's focus never holds the list after the pointer has gone.
         */
        function useHold(list) {
          const [held, setHeld] = React.useState(false)
          React.useEffect(() => {
            if (list === null) return undefined
            const inside = { pointer: false, keyboard: false }
            const sync = () => setHeld(inside.pointer || inside.keyboard)
            const E = TREE.event
            const on = {
              [E.enter]: () => { inside.pointer = true; sync() },
              [E.leave]: () => { inside.pointer = false; sync() },
              [E.key]: () => { inside.keyboard = true; sync() },
              [E.focusIn]: () => { if (!inside.pointer) { inside.keyboard = true; sync() } },
              [E.focusOut]: (event) => { if (!list.contains(event.relatedTarget)) { inside.keyboard = false; sync() } },
            }
            for (const [name, listener] of Object.entries(on)) list.addEventListener(name, listener)
            return () => {
              for (const [name, listener] of Object.entries(on)) list.removeEventListener(name, listener)
              setHeld(false)
            }
          }, [list])
          return held
        }
        /**
         * Open or fold state (README "折叠"): a branch with anything active below it opens, else folds; a
         * manual open or fold (`folds`, page memory only) wins until that branch's activity flips, and is
         * then dropped for good.
         */
        const openOf = (tree, manual) => (id) => {
          const basis = tree.below(id).active
          const override = manual.get(id)
          return override !== undefined && override.basis === basis ? override.expanded : basis
        }
        /** Set manual folds (`changes`: [id, expanded] pairs) against each branch's current activity. */
        function setFolds(tree, changes, held) {
          const next = new Map(folds.get())
          for (const [id, expanded] of changes) {
            next.set(id, { expanded, basis: tree.below(id).active })
            // A user's own fold shows at once, also while the list is held.
            held?.open.set(id, expanded)
          }
          folds.set(next)
        }
        /**
         * Drop for good each manual fold whose branch is gone or whose activity has flipped since it was
         * set (README "折叠"). The sidebar runs it at every draw, the rail's too, so a flip there is not
         * missed while the tree is not drawn.
         */
        function lapseFolds(tree) {
          const manual = folds.get()
          const stale = [...manual].filter(([id, override]) => !tree.has(id) || override.basis !== tree.below(id).active)
          if (stale.length === 0) return
          const next = new Map(manual)
          for (const [id] of stale) next.delete(id)
          folds.set(next)
        }
        /**
         * The tree list (README "规则"). While the list is held (useHold) a parent keeps the order and the
         * folds the owner last saw: rows that arrive join its end, rows that go leave; the newest order,
         * folds and step apply once at release. The step follows the deepest visible level.
         */
        function TreeList({ tree, text, live, now, failed }) {
          const [list, setList] = React.useState(null)
          const held = useHold(list)
          const [focused, setFocused] = React.useState(null)
          const manual = useCell(folds)
          const kept = React.useRef(null)
          const freshOpen = openOf(tree, manual)
          const order = held && kept.current ? (key) => {
            const ids = tree.sorted(key)
            const stay = (kept.current.order.get(key) ?? []).filter(id => ids.includes(id))
            return [...stay, ...ids.filter(id => !stay.includes(id))]
          } : tree.sorted
          const isOpen = held && kept.current ? (id) => (kept.current.open.has(id) ? kept.current.open.get(id) : freshOpen(id)) : freshOpen
          const seen = { order: new Map(), open: new Map(), step: TREE.stepMaxPx }
          const rows = treeRows(tree, (key) => { const ids = order(key); seen.order.set(key, ids); return ids }, (id) => { const open = isOpen(id); seen.open.set(id, open); return open })
          // The step follows the deepest row drawn, except while held: then it waits too, even for the user's own fold.
          seen.step = held && kept.current ? kept.current.step : stepFor(Math.max(0, ...rows.map(row => row.level)))
          React.useLayoutEffect(() => { if (!held || kept.current === null) kept.current = seen })
          const currentId = rows.find(row => tree.facts(row.id).current)?.id ?? null
          // A session opened from elsewhere (the board, a link) inside folded branches: open its folded
          // ancestors, once for each change of the shown Project (SessionList owes it), never at a remount.
          const due = useCell(reveal)
          React.useEffect(() => {
            if (!due.owed) return
            reveal.set(Object.freeze({ project: due.project, owed: false }))
            const closed = tree.ancestors(due.project).filter(id => !isOpen(id))
            if (closed.length > 0) setFolds(tree, closed.map(id => [id, true]), kept.current)
          }, [due])
          const step = seen.step
          const tabbableId = rows.some(row => row.id === focused) ? focused : currentId ?? rows[0]?.id
          const toggle = (id, open) => setFolds(tree, [[id, !open]], held ? kept.current : null)
          const byId = new Map(rows.map(row => [row.id, row]))
          const onKeyDown = (event) => {
            const items = Array.from(list?.querySelectorAll(`[role="${TREE.role.item}"]`) ?? [])
            const at = items.indexOf(document.activeElement)
            if (at < 0) return
            const item = items[at]
            const row = byId.get(item.getAttribute(SIDEBAR.hook.project))
            if (row === undefined) return
            const go = (next) => next?.focus()
            const K = TREE.key
            const parentItem = () => items.slice(0, at).reverse().find(other => byId.get(other.getAttribute(SIDEBAR.hook.project))?.level === row.level - 1)
            const keys = {
              [K.down]: () => go(items[at + 1]), [K.up]: () => go(items[at - 1]), [K.home]: () => go(items[0]), [K.end]: () => go(items.at(-1)),
              [K.right]: () => (row.has && !row.open ? toggle(row.id, false) : row.open ? go(items[at + 1]) : null),
              [K.left]: () => (row.open ? toggle(row.id, true) : go(parentItem())),
              [K.enter]: () => item.click(), [K.space]: () => item.click(),
            }
            if (!Object.hasOwn(keys, event.key)) return
            event.preventDefault()
            keys[event.key]()
          }
          return h('ul', {
            ref: setList, className: SIDEBAR.css.list, role: TREE.role.tree, 'aria-label': text.sessions, [SIDEBAR.hook.step]: step,
            onKeyDown, onFocus: (event) => { const id = event.target?.getAttribute?.(SIDEBAR.hook.project); if (id) setFocused(id) },
          }, rows.map(row => h(TreeRow, {
            key: row.id, tree, row, step, text, live, now, unavailable: failed.has(tree.record(row.id).projectSessionId),
            tabbable: row.id === tabbableId, onToggle: toggle,
          })))
        }
        /**
         * The rail (README "窄屏和图标栏"): main and the first-level Projects, each icon with its own session's
         * light on its corner, or without one the first of the sessions below it, which the rail never shows
         * as rows.
         */
        function RailList({ tree, text, failed }) {
          return h('ul', { className: SIDEBAR.css.list }, tree.sorted(TREE.home).map(id => {
            const record = tree.record(id)
            const sessionState = sessionStateOf(record)
            const { unstarted, state } = rowStateOf(sessionState, failed.has(record.projectSessionId))
            const facts = tree.facts(id)
            const below = childLights(tree, id)
            return h('li', { key: id }, h(SessionRow, {
              wide: false, kind: SIDEBAR.kind.project, sessionId: sessionState === null ? undefined : record.projectSessionId, projectId: id,
              name: nameOf(record), label: labelOf(text, pathOf(record), unstarted ? { state, below } : { state, facts, below }), current: facts.current, currentInside: tree.branch(id).current && !facts.current,
              state, light: unstarted ? undefined : lightOf(facts), childLight: TREE.signal[below[0]?.light],
              icon: h(Face, { look: iconLookOf(record, TREE.railSeatPx, TREE.railGlyphPx) }),
              onClick: () => openProject(record),
            }))
          }))
        }
        /** Every archived Project, at any level, in board order, under a box that filters them by name. */
        function ArchivedList({ projects, text }) {
          const { css, hook, kind } = SIDEBAR
          const [query, setQuery] = React.useState('')
          const wanted = query.trim().toLowerCase()
          const shown = projects.filter(record => record.archived === true && nameOf(record).toLowerCase().includes(wanted))
          return h(React.Fragment, null,
            h('label', { className: css.search }, h(IconSearchOutlineRegular, { size: PAGE.icon.wide }),
              h('input', { type: 'text', value: query, placeholder: text.searchArchived, 'aria-label': text.searchArchived, onChange: event => setQuery(event.target.value) })),
            shown.length === 0 ? h('p', { className: css.empty, [hook.empty]: '' }, text.noArchived)
              : h('ul', { className: css.list, 'aria-label': text.archived }, shown.map(record => h('li', { key: record.id }, h(SessionRow, {
                wide: true, kind: kind.project, projectId: record.id, name: nameOf(record), label: pathOf(record),
                icon: h(Face, { look: iconLookOf(record, TREE.seatPx, TREE.glyphPx) }), onClick: () => openPage(record),
              })))))
        }
        /**
         * The Project sessions list (SIDEBAR), in the sidebar's foot above Settings: main first, then the heading and
         * the Project tree (TREE), or in the rail main and the first level. The heading's archive button shows the
         * archived Projects (ArchivedList) in the tree's place.
         */
        function SessionList({ wide }) {
          const text = useText(locale)
          const list = React.useSyncExternalStore(sessionList.subscribe, sessionList.get)
          const statuses = React.useSyncExternalStore(sessionStatus.subscribe, sessionStatus.get)
          const projects = useProjects()
          const asks = useTopic(SIDEBAR.asks.topic, readAsks)
          const managerId = useCell(manager)
          const view = useCell(viewKind)
          const projectTarget = useCell(approvedProject)
          const failed = useCell(unopened)
          // Read at each render, with no timer of its own (the page keeps none): any list change, a new
          // message or a running state anywhere, redraws the labels against the current day. Known
          // limit: a sidebar with no change at all keeps a clock time past midnight, and a session's
          // 24-hour activity, until the next one.
          const now = Date.now()
          const root = React.useRef(null)
          const [archived, setArchived] = React.useState(false)
          useLanguageSwap(root)
          const shown = view === PAGE.view.main ? managerId : view === PAGE.view.project ? projectTarget?.sessionId ?? null : null
          const forest = projectForest(projects)
          // The main row's own session: while the page's lookup of it fails or finds none (a page left open over a
          // DSH restart), its lights are still true, so the one core named last (asksReader) stands in.
          const cardsMain = asks?.managerSessionId ?? managerId
          const mainId = filled(managerId) ? managerId : cardsMain
          const withSession = recordsOf(forest).filter(record => sessionStateOf(record) !== null)
          const openable = withSession.filter(record => sessionStateOf(record) === SIDEBAR.status.active)
          const read = { list, statuses, asked: askedSessions(asks?.cards ?? [], cardsMain, projects === null ? null : openable), now, shown }
          const tree = projectTree(forest, read)
          const top = tree.children(TREE.home)
          const dated = [mainId, ...withSession.map(record => record.projectSessionId)].filter(filled)
          // A session's time and reply outcome come with DSH's live projection frames once it is in memory;
          // a cold one is read once (DSH keeps the read and its live frames from then on), also one that cannot
          // be opened: a Project that failed to start still shows its failed reply on its ancestors (childLights).
          React.useEffect(() => {
            for (const sessionId of dated) {
              if (![SIDEBAR.activityKey, SIDEBAR.failedKey].every(key => projectionKnown(list, sessionId, key)) && SIDEBAR.unread.includes(list?.projectionsBySession?.[sessionId]?.state)) {
                void Promise.resolve(ctx.sessions.refreshProjections?.(sessionId)).catch(() => {})
              }
            }
          }, [list, dated.join()])
          const live = dated.every(sessionId => projectionKnown(list, sessionId, SIDEBAR.activityKey))
          // Manual folds lapse here, in the wide list and the rail alike; only once the Projects are known,
          // since a list not yet read is no sign that a branch has gone.
          React.useEffect(() => { if (projects !== null) lapseFolds(tree) })
          // Owe the tree a reveal when the shown Project changes; watched here, so a change while the
          // rail is drawn is still revealed when the tree comes back. Like the lapse above, only once the
          // Projects are known: before that no session maps to a Project, and recording that null would
          // make a remount's first Projects list look like a newly shown Project and reopen a manual fold.
          const current = view === PAGE.view.project ? shown : null
          const shownProject = current === null ? null : recordsOf(tree).find(record => record.projectSessionId === current)?.id ?? null
          const projectsKnown = projects !== null
          React.useEffect(() => {
            if (!projectsKnown) return
            if (shownProject !== reveal.get().project) reveal.set(Object.freeze({ project: shownProject, owed: shownProject !== null }))
          }, [shownProject, projectsKnown])
          return h('section', {
            ref: root, className: SIDEBAR.css.root, [SIDEBAR.hook.root]: wide ? SIDEBAR.view.list : SIDEBAR.view.rail, 'aria-label': text.sessions,
          },
          h(MainRow, { wide, text, current: view === PAGE.view.main, facts: sessionFacts(mainId, read), now }),
          wide ? h('div', { className: SIDEBAR.css.head }, text.sessions,
            h(Tooltip, { ...PAGE.tooltip.rail, label: text.archived }, h(Button, { ...PAGE.button, type: 'button', className: PAGE.css.iconButton, 'aria-label': text.archived, 'aria-pressed': archived, onClick: () => setArchived(!archived) },
              h(IconArchiveOutlineRegular, { size: PAGE.icon.wide })))) : null,
          !wide ? (top.length === 0 ? null : h(RailList, { tree, text, failed }))
            : projects === null ? null
              : archived ? h(ArchivedList, { projects, text })
                : top.length === 0 ? h('p', { className: SIDEBAR.css.empty, [SIDEBAR.hook.empty]: '' }, text.noSessions)
                  : h(TreeList, { tree, text, live, now, failed }))
        }
        // Consume the native launcher owner callback instead of inventing a global settings API: the
        // launcher draws in DSH's own settings seat in the sidebar's foot (wide row, rail, rc.1
        // drawer, the narrow bar), and the native settings modal/state and all settings contributions
        // stay owned. `view=settings` is not handled here: fishball-ui's entries part
        // (client.entries.js) opens core's own settings page for it, and its "DSH settings" header
        // entry presses this button, so the launcher must stay on the page. `settingsShortcut` is the
        // native owner prop (settings-general, both SDKs) the native trigger shows in its tooltip.
        function SettingsLauncher({ wide: ownerWide, openSettings, settingsOpen, settingsShortcut }) {
          const bar = useCell(drawerBar)
          const wide = ownerWide && !bar
          const text = useText(locale)
          const button = React.useRef(null)
          useLanguageSwap(button)
          return h(PageControl, { wide, kind: NAV.settings, label: text.settings, Icon: IconSettingsOutlineRegular, controlRef: button,
            shortcutKeys: settingsShortcut?.keys, className: PAGE.settingsButton, 'aria-keyshortcuts': settingsShortcut?.aria,
            'aria-haspopup': 'dialog', 'aria-expanded': settingsOpen, onClick: openSettings })
        }
        // Every page occupant (Settings launcher, shadowed slots) takes its single slot's seat at
        // PAGE.priority, through inject so the registration follows the slot's own lifetime.
        own(occupy(PAGE.settingsSlot, SettingsLauncher))
        // The Project sessions list, one entry of DSH's foot actions list (SIDEBAR).
        own(ctx.slots.inject(SIDEBAR.slot, () => ctx.slots.register({ name: SIDEBAR.slot, id: SIDEBAR.id }, SessionList)))
        announceFrameReady()
      }))
    }

    return {
      name: PAGE.name,
      // `uiSession.sessionStatus`: DSH's session status table (running, waiting, unread), read by the Project tree (TREE).
      inject: ['slots', 'layout', 'uiWorkspace', 'uiSession', 'uiSession.sessionStatus', 'uiConversation', 'sessions', 'locale', 'configForms', 'shortcuts'],
      apply,
      recordDefinition,
    }
  },
})
