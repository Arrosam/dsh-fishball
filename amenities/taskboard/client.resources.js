/**
 * The Task board's resources: the row's constants as the browser needs them (`BOARD`) and the tab's
 * copy in English and Chinese (`en`, `zh`). A package-local chunk of fishball-taskboard's client;
 * client.js composes its `part`.
 */
window.__ModuleLoader__.load({
  id: 'fishball-taskboard',
  chunk: 'client.resources.js',
  factory() {
    function part({ entry }) {
      /** The row's constants as this chunk needs them (restated: a browser chunk imports no module). */
      const BOARD = Object.freeze({
        name: entry.name,
        locale: 'fishball-taskboard',
        kind: 'fishball-taskboard',
        waitingSlot: 'fishball.waiting.row',
        feedbackChars: 500,
        /**
         * The board's motion tokens (the owner, 2026-12-06): what appears, leaves, moves and changes colour or
         * state, as CSS (client.style.js, one class per motion); the scrollport only measures and adds the
         * classes. `fromY` and `fromTone` are the custom properties a move reads: where the row was and its
         * status colour then. Reduced motion turns every one off.
         */
        motion: Object.freeze({
          query: '(prefers-reduced-motion: reduce)',
          enter: Object.freeze({ ms: 160, easing: 'ease-out' }),
          exit: Object.freeze({ ms: 100, easing: 'ease-in' }),
          move: Object.freeze({ ms: 160, easing: 'ease-out' }),
          change: Object.freeze({ ms: 120 }),
          entryPx: 6,
          fromY: '--fb-tb-from-y', fromTone: '--fb-tb-from-tone',
        }),
        route: Object.freeze({
          board: 'api/fishball-taskboard/board', events: 'api/fishball-taskboard/events',
          settings: 'api/fishball-taskboard/settings', models: 'api/fishball-taskboard/models',
          drop: 'api/fishball-taskboard/drop', approve: 'api/fishball-taskboard/approve', reopen: 'api/fishball-taskboard/reopen',
          sendBack: 'api/fishball-taskboard/send-back', projectDelete: 'api/fishball-taskboard/project/delete',
          procedure: 'api/fishball-taskboard/procedure',
        }),
        /** Home in the view's navigation: no Project (the host's Projects at Home have no parent). */
        home: null,
        homeCrumb: 'home',
        /** The directory's own React keys beside its levels' IDs. */
        crumbKey: Object.freeze({ more: 'more', current: 'current' }),
        /** The "Quoted" tip: how long it shows (ms) and its gap above the pointer (px). */
        quoteTip: Object.freeze({ ms: 1500, gapPx: 8 }),
        /**
         * A narrow title bar: an ancestor takes at most `crumbShare` and shrinks `crumbGive` times faster
         * than the current level, down to `crumbMinEm` (an ellipsis); the current level keeps at least
         * `currentShare` of the directory.
         */
        crumbShare: '40%', crumbGive: 100, crumbMinEm: 1.5, currentShare: '40%',
        /** A breadcrumb longer than this many levels (Home included) folds its middle ancestors behind "…". */
        shortPath: 3,
        ellipsis: '…',
        /** The reads name the owner's IANA zone; the server keeps the last valid one as the board's day (§6). */
        zoneQuery: '?tz=',
        /**
         * Core's page stream (fishball-shared `SEAM_PAGE_STREAM`, restated): the browser service
         * fishball-ui provides, and the board's topic on it. Its frames are `{managerSessionId, board}`.
         */
        pageStream: Object.freeze({ client: 'fishballPageStream', topic: 'fishball-taskboard' }),
        health: Object.freeze({ live: 'live', closed: 'closed' }),
        /**
         * The open statuses in the counts' order (the approved design, 2026-11-30): what runs, what
         * is stuck, what waits on the owner, what is next. done and dropped are never counted there.
         */
        open: Object.freeze(['in_progress', 'blocked', 'awaiting_review', 'watching', 'todo']),
        closed: Object.freeze(['done', 'dropped']),
        blocked: 'blocked',
        awaitingReview: 'awaiting_review',
        /** A block whose hook asks the owner a question (the host's HOOK.feedback): Home lists it under Needs you. */
        feedbackHook: 'userFeedback',
        done: 'done',
        dropped: 'dropped',
        running: 'running',
        /**
         * The wake states the view acts on (TaskView.wake.state); waiting-for-owner stays
         * visible beside running sessions (a waiting session blocks the task even while another runs).
         */
        wakeState: Object.freeze({ waiting: 'waiting', waitingForOwner: 'waiting-for-owner' }),
        /** The Reopen line's bound, restated from the host (OWNER.instructionChars), in its unit: code points of the trimmed line. */
        instructionChars: 500,
        key: Object.freeze({ enter: 'Enter', escape: 'Escape' }),
        pathSeparator: '/',
        classSeparator: ' ',
        textSeparator: ' · ',
        listSeparator: ', ',
        /**
         * A close's outcomes for a session it could not stop or release, or whose stop or release a
         * restart interrupted (the host's SESSION_OUTCOME.failed and .unknown): the owner's line names them.
         */
        failedOutcomes: Object.freeze(['failed', 'unknown']),
        routeSeparator: ' / ',
        /** A session's short id: this prefix and the first characters of its id (the mock's `S-…`). */
        shortId: Object.freeze({ prefix: 'S-', length: 6, kind: /^[a-z]+[-_]/i }),
        code: Object.freeze({
          stale: 'stale', unavailable: 'board-unavailable', reviewUnavailable: 'REVIEW_UNAVAILABLE',
          reviewStatusChanged: 'REVIEW_STATUS_CHANGED', reviewReplaced: 'REVIEW_REPLACED', reviewSessionBusy: 'REVIEW_SESSION_BUSY',
        }),
        http: Object.freeze({ ok: 200 }),
        screen: Object.freeze({ board: 'board', settings: 'settings', procedures: 'procedures', editor: 'editor', flow: 'flow' }),
        /**
         * Home's cockpit (docs/design/taskboard-home): the light ink on the accent's fills (the fish mark, the
         * needs badge) and a pressed numeral's tone share. The band itself has no tint of its own, the owner,
         * 2026-12-06: "用普通的背景色，和主区划一条线分离就好" — it takes the pane's own background and a divider line.
         */
        cockpit: Object.freeze({ ink: '#fff', pressed: '30%' }),
        /** Home's zones (docs/design/taskboard-home), in their order: what needs the owner, what runs, what is stuck. */
        zone: Object.freeze({ needs: 'needs', running: 'running', blocked: 'blocked', filter: 'filter', projects: 'projects', unassigned: 'unassigned', memos: 'memos', clean: 'clean' }),
        /**
         * Home's grids (the design's Q7): tiles in two columns and one numeral per open status, then one
         * column and three per row in a board narrower than `px` (a container query on the board's root).
         */
        grid: Object.freeze({ tiles: 2, narrowPx: 380, narrowPulse: 3 }),
        /** Home's type and badge sizes (CSS px): the cockpit title, a numeral and its line, a zone count and a needs badge. */
        homePx: Object.freeze({ title: 16, numeral: 22, numeralLine: 26, zoneCount: 18, needBadge: 20 }),
        /** How much of a Home row the state may take before it ellipsizes. */
        rowStateShare: '60%',
        /**
         * Home's row zones (Needs you, Running, Blocked) show this many rows; the next one peeks at this
         * share of its height, and the zone expands into Home's filter of its own (the owner, 2026-12-06).
         */
        zoneRows: 2, peekShare: '0.5fr',
        /**
         * Procedures (docs/design/taskboard-procedure), restated from the host: step states, the
         * library's actions and bounds (the editor disables what the host would refuse), and the text of
         * a procedure's one-line outline (data, not copy: step names joined).
         */
        procedure: Object.freeze({
          step: Object.freeze({ pending: 'pending', open: 'open', review: 'review', done: 'done', skipped: 'skipped' }),
          action: Object.freeze({ create: 'create', update: 'update', delete: 'delete' }),
          stages: 20, steps: 5,
          outline: Object.freeze({ parallel: ' ‖ ', next: ' → ' }),
        }),
        /** The select value of "no auto-update model": the settings route takes it as `null`. */
        offModel: '',
        /** Intl options of the board's clock: a same-day time, or a date and time. */
        clock: Object.freeze({
          day: Object.freeze({ year: 'numeric', month: '2-digit', day: '2-digit' }),
          time: Object.freeze({ hour: '2-digit', minute: '2-digit' }),
          dated: Object.freeze({ month: 'short', day: 'numeric', hour: '2-digit', minute: '2-digit' }),
        }),
        header: Object.freeze({ slot: 'conversation.session.header.actions', id: 'fishball-taskboard', order: 92 }),
        tabSlot: 'sidebar.right.pane.tab',
        guide: Object.freeze({ id: 'board', order: 60 }),
        tooltip: Object.freeze({ side: 'bottom', align: 'end', portal: true }),
        button: Object.freeze({ type: 'button', size: 'sm', variant: 'ghost' }),
        variant: Object.freeze({ primary: 'primary', outline: 'outline' }),
        /** The view's own controls are native elements of these types. */
        native: Object.freeze({ button: 'button', text: 'text', checkbox: 'checkbox' }),
        icon: 16,
        /** The board pane's padding (CSS px): the sticky unit spans it so cards scroll under it. */
        panePx: 12,
        smallIcon: 14,
        /**
         * The owner's Drop / Reopen slot box (CSS px): the action and the Cancel that replaces it have this
         * one size whatever their icon, so the way back covers exactly the control that was pressed.
         */
        slotPx: 28,
        /** The board-clean fish's size (CSS px). */
        fishPx: 44,
        /** A note longer than this many code points, or with a line break, is clamped behind "Show more". */
        note: Object.freeze({ clampChars: 120, lineBreak: '\n' }),
        /** The quote glyph of the approved mock (DSH ships no quote icon), drawn at the card's top right. */
        quoteGlyph: Object.freeze({ viewBox: '0 0 24 24', path: 'M4 5h7v6l-4 6H4l3-6H4z M14 5h7v6l-4 6h-3l3-6h-3z', stroke: 1.6 }),
        /** The folder glyph of the approved v3 mock (DSH's own folder icons are open or filled). */
        folderGlyph: Object.freeze({ viewBox: '0 0 24 24', paths: Object.freeze(['M3 7a2 2 0 0 1 2-2h5l2 2.5h7a2 2 0 0 1 2 2V18a2 2 0 0 1-2 2H5a2 2 0 0 1-2-2Z', 'M3 10h18']), stroke: 1.5, size: 19 }),
        /** The approved procedure mock's glyphs DSH does not ship: the flow, the owner-review loop, a tick and the stage moves. */
        flowGlyph: Object.freeze({ viewBox: '0 0 24 24', stroke: 1.5, paths: Object.freeze([
          'M9.5 2.5h5a1.5 1.5 0 0 1 1.5 1.5v2a1.5 1.5 0 0 1-1.5 1.5h-5A1.5 1.5 0 0 1 8 6V4a1.5 1.5 0 0 1 1.5-1.5Z',
          'M4 16.5h5a1.5 1.5 0 0 1 1.5 1.5v2A1.5 1.5 0 0 1 9 21.5H4A1.5 1.5 0 0 1 2.5 20v-2A1.5 1.5 0 0 1 4 16.5Z',
          'M15 16.5h5a1.5 1.5 0 0 1 1.5 1.5v2a1.5 1.5 0 0 1-1.5 1.5h-5a1.5 1.5 0 0 1-1.5-1.5v-2a1.5 1.5 0 0 1 1.5-1.5Z',
          'M12 7.5v4.5M6.5 16.5V12h11v4.5',
        ]) }),
        loopGlyph: Object.freeze({ viewBox: '0 0 24 24', stroke: 1.6, paths: Object.freeze(['M20 12a8 8 0 0 1-14 5.3M4 12a8 8 0 0 1 14-5.3', 'M18.5 2.5v4.5H14M5.5 21.5V17H10']) }),
        tickGlyph: Object.freeze({ viewBox: '0 0 16 16', stroke: 1.6, paths: Object.freeze(['m3.5 8.5 3 3 6-7']) }),
        upGlyph: Object.freeze({ viewBox: '0 0 16 16', stroke: 1.4, paths: Object.freeze(['M8 13V3M4 7l4-4 4 4']) }),
        downGlyph: Object.freeze({ viewBox: '0 0 16 16', stroke: 1.4, paths: Object.freeze(['M8 3v10M4 9l4 4 4-4']) }),
        glyphPx: Object.freeze({ step: 12, loop: 13 }),
        /** A card step's name keeps at least this width (em) before its badge and Approve wrap below it. */
        stepNameEm: 8,
        headingIconPx: 18,
        /** The directory's quote box beside the current Project's name (CSS px). */
        quoteBoxPx: 20,
        /** What a click on a card's plain parts leaves to the control it landed on, or to an open confirmation (it never quotes then). */
        interactive: 'button,a,input,textarea,select,summary,label,[data-fishball-confirm]',
        styleId: 'fishball-taskboard-style',
        /**
         * The accent: Fishball's magenta (fishball-ui's brand `accent.fishball.color`), or DSH's own
         * accent while the Fishball page wears the DeepSeek brand. Only fills and marks use it, never
         * small text: #EC0A6E is 4.36:1 on white, under the 4.5:1 text minimum.
         */
        accent: Object.freeze({ fishball: '#EC0A6E', brandAttribute: 'data-fishball-page-brand', deepseek: 'deepseek', business: '--dsw-alias-state-business-primary' }),
        /**
         * The smiling fish of the instance's onboarding welcome (dsh-instance client.onboarding.js
         * `FISH_MARK`, hero view box and `smileEye`), restated: a browser chunk imports nothing, and the
         * board shows it when no open task is left (the user, 2026-11-30). Change both together.
         */
        fish: Object.freeze({
          viewBox: '1.6 4.6 17.8 17.8',
          body: 'M7.4 16.6 L7.4 9.9 L11.3 5.6 L18.4 5.6 L18.4 12.7 L14.1 16.6 Z M7.4 16.6 L2.6 21.4 L7.4 21.4 Z',
          smileEye: 'M15.0 6.9 L17.0 8.9 L16.4 9.5 L15.0 8.1 L13.6 9.5 L13.0 8.9 Z',
          fill: 'currentColor',
        }),
        /** `accentText`: the accent as small text, mixed toward the theme's primary label (mix.accentText) so it stays readable in light and dark. */
        cssVar: Object.freeze({ accent: '--fb-tb-accent', accentText: '--fb-tb-accent-text', tone: '--fb-tb-tone', fill: '--fb-tb-fill' }),
        token: Object.freeze({
          secondary: '--dsw-alias-label-secondary', tertiary: '--dsw-alias-label-tertiary',
          warn: '--dsw-alias-state-warn-primary', success: '--dsw-alias-state-success-primary',
          /** DSH's violet state colour: no other status uses it, so awaiting review reads apart from in progress (accent), blocked (amber) and done (green). */
          review: '--dsw-alias-state-done-primary', watching: '--dsw-alias-state-business-primary',
        }),
        /** View-only disclosure keys (never saved, reset when the tab remounts); each names a state flipped from its default. */
        flip: Object.freeze({ details: 'details:', note: 'note:' }),
        mix: Object.freeze({ headingIcon: '9%', chip: '14%', summary: '4%', memo: '5%', glowBorder: '55%', glowRing: '14%', doneFill: '6%', error: '8%', reviewBorder: '45%', reviewFill: '5%', badge: '45%', hover: '6%', approveText: '60%', approveHover: '8%', accentText: '70%' }),
        /** Locale key prefixes of the server's vocabularies; a value without copy is shown as given (or not at all, `wake.`). */
        vocab: Object.freeze({ status: 'status.', session: 'session.', wake: 'wake.', step: 'step.' }),
        /** The public hooks of the tab's markup (what tests and other parts may read). */
        hook: Object.freeze({
          root: 'data-fishball-taskboard', task: 'data-fishball-task', status: 'data-status', condensed: 'data-condensed', chip: 'data-fishball-status',
          title: 'data-fishball-title', summary: 'data-fishball-taskboard-summary', count: 'data-fishball-count',
          clean: 'data-fishball-board-clean', fish: 'data-fishball-fish', quote: 'data-fishball-quote', running: 'data-fishball-running',
          confirm: 'data-fishball-confirm', reopenInput: 'data-fishball-reopen-input',
          section: 'data-fishball-status-section', sectionToggle: 'data-fishball-section-toggle', note: 'data-fishball-note', details: 'data-fishball-task-details', memo: 'data-fishball-memo', empty: 'data-fishball-empty',
          foreign: 'data-fishball-foreign', sessionRow: 'data-fishball-session-row', sessionState: 'data-fishball-session-state',
          unassigned: 'data-fishball-unassigned', wake: 'data-fishball-wake', settings: 'data-fishball-settings',
          model: 'data-fishball-updater-model', paused: 'data-fishball-paused', action: 'data-fishball-action', delivery: 'data-fishball-delivery',
          sticky: 'data-fishball-sticky', project: 'data-fishball-project', breadcrumb: 'data-fishball-breadcrumb', crumb: 'data-fishball-crumb',
          deleteDialog: 'data-fishball-delete-dialog',
          procedure: 'data-fishball-procedure', step: 'data-fishball-step', stepState: 'data-fishball-step-state', stage: 'data-fishball-stage',
          editor: 'data-fishball-procedure-editor', flow: 'data-fishball-procedure-flow', field: 'data-fishball-field',
          current: 'data-current', parallel: 'data-parallel',
          quoteTip: 'data-fishball-quote-tip', zone: 'data-fishball-zone', homeRow: 'data-fishball-home-row', pulse: 'data-fishball-pulse', completed: 'data-fishball-completed', needs: 'data-fishball-needs',
          peek: 'data-fishball-peek',
          bar: 'data-fishball-status-bar', segment: 'data-fishball-segment', segmentCount: 'data-count',
        }),
        /** The board's root wears its mode: the board is read-only, so always `view`. */
        mode: Object.freeze({ view: 'view' }),
        /** The buttons that tests address (their hook values). */
        action: Object.freeze({
          resume: 'resume', settings: 'settings', back: 'back',
          toggleCompleted: 'toggle-completed', ancestors: 'ancestors', deleteProject: 'delete-project', confirmDelete: 'confirm-delete-project',
          drop: 'drop', confirmDrop: 'confirm-drop', approve: 'approve', reopen: 'reopen', confirmReopen: 'confirm-reopen', cancel: 'cancel',
          sendBack: 'send-back', confirmSendBack: 'confirm-send-back',
          procedures: 'procedures', newProcedure: 'new-procedure', openProcedure: 'open-procedure', saveProcedure: 'save-procedure',
          deleteProcedure: 'delete-procedure', confirmDeleteProcedure: 'confirm-delete-procedure', taskProcedure: 'task-procedure', approveStep: 'approve-step',
          expandZone: 'expand-zone', clearFilter: 'clear-filter',
          addStage: 'add-stage', addStep: 'add-step', moveUp: 'move-up', moveDown: 'move-down', removeStage: 'remove-stage', removeStep: 'remove-step',
        }),
        /**
         * The owner actions: the route each posts to, its success copy (given the task's `title`) and,
         * for the two that close a task (and so stop its sessions), the copy naming sessions that could
         * not be stopped.
         */
        owner: Object.freeze({
          drop: Object.freeze({ name: 'drop', route: 'drop', done: 'dropped', unstopped: 'droppedUnstopped' }),
          approve: Object.freeze({ name: 'approve', route: 'approve', done: 'approved', unstopped: 'approvedUnstopped' }),
          reopen: Object.freeze({ name: 'reopen', route: 'reopen', done: 'reopened' }),
          sendBack: Object.freeze({ name: 'sendBack', route: 'sendBack', done: 'sentBack' }),
          deleteProject: Object.freeze({ name: 'deleteProject', route: 'projectDelete', done: 'projectDeleted', unstopped: 'projectDeletedUnstopped', stale: 'projectChanged' }),
          approveStep: Object.freeze({ name: 'approveStep', route: 'approve', done: 'approved', unstopped: 'approvedUnstopped' }),
          saveProcedure: Object.freeze({ name: 'saveProcedure', route: 'procedure', done: 'procedureSaved' }),
          deleteProcedure: Object.freeze({ name: 'deleteProcedure', route: 'procedure', done: 'procedureDeleted' }),
        }),
        /** A settings write's success copy (in the owner actions' shape). */
        settingCopy: Object.freeze({ done: 'settingSaved' }),
        css: Object.freeze({
          root: 'fb-tb', heading: 'fb-tb-heading', list: 'fb-tb-list', head: 'fb-tb-head',
          card: 'fb-tb-card', title: 'fb-tb-title', memoText: 'fb-tb-memo-text', meta: 'fb-tb-meta', note: 'fb-tb-note', noteBox: 'fb-tb-note-box',
          clamp: 'fb-tb-clamp', link: 'fb-tb-link',
          chip: 'fb-tb-chip', summary: 'fb-tb-summary', counts: 'fb-tb-counts', count: 'fb-tb-count', scope: 'fb-tb-scope', tally: 'fb-tb-tally',
          sticky: 'fb-tb-sticky', homeCrumb: 'fb-tb-home-crumb', crumbs: 'fb-tb-crumbs', crumb: 'fb-tb-crumb', current: 'fb-tb-current', separator: 'fb-tb-separator',
          more: 'fb-tb-more', ancestors: 'fb-tb-ancestors', ancestor: 'fb-tb-ancestor', headingIcon: 'fb-tb-heading-icon',
          folders: 'fb-tb-folders', sectionBar: 'fb-tb-section-bar', reveal: 'fb-tb-reveal', folder: 'fb-tb-folder', folderIcon: 'fb-tb-folder-icon', grow: 'fb-tb-grow', ahead: 'fb-tb-ahead',
          dialog: 'fb-tb-dialog', dialogHead: 'fb-tb-dialog-head', dialogActions: 'fb-tb-dialog-actions', danger: 'fb-tb-danger',
          clean: 'fb-tb-clean', fish: 'fb-tb-fish',
          quote: 'fb-tb-quote', quoteMark: 'fb-tb-quote-mark', running: 'fb-tb-running', owners: 'fb-tb-owners', approve: 'fb-tb-approve', slot: 'fb-tb-slot', confirm: 'fb-tb-confirm', input: 'fb-tb-input',
          toggle: 'fb-tb-toggle', chevron: 'fb-tb-chevron', mirror: 'fb-tb-mirror', condensed: 'fb-tb-condensed', line: 'fb-tb-line', mark: 'fb-tb-mark', details: 'fb-tb-details',
          group: 'fb-tb-group', groupToggle: 'fb-tb-group-toggle', memo: 'fb-tb-memo', section: 'fb-tb-section', subheading: 'fb-tb-subheading',
          notice: 'fb-tb-notice', error: 'fb-tb-error', empty: 'fb-tb-empty', select: 'fb-tb-select',
          reviewBody: 'fb-tb-review', reviewFact: 'fb-tb-review-fact', reviewActions: 'fb-tb-review-actions',
          sessions: 'fb-tb-sessions', session: 'fb-tb-session', shortId: 'fb-tb-short-id', badge: 'fb-tb-badge',
          screen: 'fb-tb-screen', top: 'fb-tb-top', corner: 'fb-tb-corner', srOnly: 'fb-tb-sr-only',
          stepBadge: 'fb-tb-step-badge', loop: 'fb-tb-loop',
          cardProc: 'fb-tb-card-proc', procHead: 'fb-tb-proc-head', cardSteps: 'fb-tb-card-steps', cardStep: 'fb-tb-card-step', cardStepHead: 'fb-tb-card-step-head', stepName: 'fb-tb-step-name', noSession: 'fb-tb-no-session',
          flow: 'fb-tb-flow', flowView: 'fb-tb-flow-view', stage: 'fb-tb-stage', parallel: 'fb-tb-parallel', stageSteps: 'fb-tb-stage-steps', stepNode: 'fb-tb-step-node', stepTop: 'fb-tb-step-top',
          quoteTip: 'fb-tb-quote-tip', cockpit: 'fb-tb-cockpit', pulse: 'fb-tb-pulse', pulseTile: 'fb-tb-pulse-tile', zone: 'fb-tb-zone', zoneHead: 'fb-tb-zone-head', zoneCount: 'fb-tb-zone-count',
          homeList: 'fb-tb-home-list', homeRow: 'fb-tb-home-row', rowDot: 'fb-tb-row-dot', rowTitle: 'fb-tb-row-title', rowMeta: 'fb-tb-row-meta', rowPath: 'fb-tb-row-path', rowState: 'fb-tb-row-state',
          tiles: 'fb-tb-tiles', tile: 'fb-tb-tile', tileHead: 'fb-tb-tile-head', tileCounts: 'fb-tb-tile-counts', tileSub: 'fb-tb-tile-sub', needBadge: 'fb-tb-need-badge',
          zoneToggle: 'fb-tb-zone-toggle', peek: 'fb-tb-peek', peekCrop: 'fb-tb-peek-crop', quoteBox: 'fb-tb-quote-box', stack: 'fb-tb-stack', segment: 'fb-tb-segment', currentQuote: 'fb-tb-current-quote', tipBelow: 'fb-tb-tip-below',
          // The shared motions: each class names its own @keyframes.
          enter: 'fb-tb-enter', exit: 'fb-tb-exit', move: 'fb-tb-move', recolor: 'fb-tb-recolor', expand: 'fb-tb-expand', collapse: 'fb-tb-collapse',
          stageTools: 'fb-tb-stage-tools', connector: 'fb-tb-connector', endNode: 'fb-tb-end-node', field: 'fb-tb-field', area: 'fb-tb-area', check: 'fb-tb-check', invalid: 'fb-tb-invalid', grid: 'fb-tb-grid',
        }),
      })

      const en = {
        title: 'Task board',
        open: 'Open task board',
        guideDescription: "Fishball's tasks, the sessions working on them and when they wake Fishball.",
        foreign: 'The task board belongs to Fishball.',
        unavailable: 'The task board is unavailable: Fishball is not running here.',
        tasks: 'Tasks', memos: 'Memos',
        unfinished: '{n} unfinished',
        empty: 'Nothing yet.',
        statusSection: '{status} ({n})',
        showDetails: 'Show details',
        home: 'Home', projects: 'Projects', projectScope: 'Project + subprojects',
        needsYou: 'Needs you', runningZone: 'Running', question: 'Question', stepReviewOf: 'Step review: {step}', projectPath: 'Project path', earlierProjects: 'Earlier projects',
        tally1: '1 task · {open} unfinished', tallyN: '{n} tasks · {open} unfinished',
        showCompleted: 'Show completed ({n})', hideCompleted: 'Hide completed ({n})',
        deleteProject: 'Delete project', deleteTitle: 'Delete {path}?', projectsToDelete: 'Projects to delete', tasksToDrop: 'Tasks to drop',
        sessionsToStop: 'Sessions to stop and release', taskDestination: 'Task destination',
        projectDeleted: 'Project deleted: {title}.', projectDeletedUnstopped: 'Project deleted: {title}. These sessions could not be stopped or released and were only detached: {sessions}. Fishball has been told.', projectChanged: 'Not done: this project changed meanwhile. Check it and try again.',
        showMore: 'Show more', showLess: 'Show less',
        settings: 'Settings', boardSettings: 'Task board settings',
        'status.todo': 'To do', 'status.in_progress': 'In progress', 'status.blocked': 'Blocked', 'status.awaiting_review': 'Awaiting review', 'status.watching': 'Watching', 'status.done': 'Done', 'status.dropped': 'Dropped',
        loading: 'Loading…',
        lost: 'The board cannot be reached right now; retrying.',
        closed: 'The board cannot be reached. Reopen this tab to try again.',
        changed: 'Not done: this task changed meanwhile. Check it and try again.',
        reviewStatusChanged: 'Not done: the task is now {status}.', reviewReplaced: 'Not done: a newer review was filed.',
        reviewSessionBusy: 'Not done: session {session} is {state}.',
        staleCleanup: 'The task’s sessions were already detached; some may still be running.',
        refused: 'Refused ({code}). {hint}',
        failed: 'Not done: the board could not be written. Try again.',
        // The summary.
        openByStatus: 'Open tasks by status', clean: 'Well done, board clean',
        // A card.
        quoteTask: 'Quote {title} in Fishball chat', quoteLabel: 'Task', quotedTip: 'Quoted',
        quoteRefused: "Can't add a quote to this composer right now.",
        running1: '1 session running', runningN: '{n} sessions running',
        sessionsOf: 'Sessions attached to {title}', untitledSession: 'Untitled session',
        'session.running': 'running', 'session.waiting': 'waiting for you', 'session.idle': 'idle', 'session.unknown': 'unknown',
        unassigned: 'Unassigned sessions',
        'wake.due': 'Wakes Fishball', 'wake.next': 'Next wake {time}', 'wake.waiting': 'Waiting for the next opportunity',
        'wake.unknown': 'State unknown',
        'wake.waiting-for-owner': 'Waiting for you',
        'wake.paused': 'Paused by your Stop',
        deliveryUnconfirmed: 'Delivery to Fishball unconfirmed',
        // The owner's Drop, Approve and Reopen.
        cancel: 'Cancel',
        dropTask: 'Drop task', dropConfirm: 'Drop this task? Its sessions are stopped and handed back to you. It keeps its history.', confirmDrop: 'Drop',
        dropped: 'Task dropped.',
        droppedUnstopped: 'Task dropped. These sessions could not be stopped and were only detached: {sessions}. Fishball has been told.',
        reopenTask: 'Reopen task', reopenPlaceholder: 'Why reopen / how to continue (required)', confirmReopen: 'Reopen',
        reopened: 'Task reopened.',
        approve: 'Approve', approveTask: 'Approve {title}', approved: 'Approved: {title}.',
        sendBack: 'Send back', sentBack: 'Sent back: {title}.', reviewFeedback: 'Reason or question for Fishball',
        whatToReview: 'What to accept', howToVerify: 'How to verify',
        reviewUnavailable: 'Not done: session {session} could not be reached. Try again once it is available.',
        approvedUnstopped: 'Approved: {title}. These sessions could not be stopped and were only detached: {sessions}. Fishball has been told.',
        // Procedures.
        procedures: 'Procedures', globalProcedures: 'Global procedures', global: 'Global', newProcedure: 'New procedure', editProcedure: 'Edit procedure',
        procedureName: 'Name', stepName: 'Step name', instruction: 'Instruction', ownerReview: 'Owner review', parallel: 'Parallel',
        addStage: 'Add stage', addStep: 'Add parallel step', moveUp: 'Move up', moveDown: 'Move down', removeStage: 'Remove stage', removeStep: 'Remove step',
        save: 'Save', back: 'Back', deleteProcedure: 'Delete procedure', deleteNamed: 'Delete {name}?', tasksUsing: 'Tasks using it', proceduresToDelete: 'Procedures to delete',
        procedure: 'Procedure', noSession: 'No session', stages1: '1 stage', stagesN: '{n} stages',
        procedureSaved: 'Saved: {title}.', procedureDeleted: 'Deleted: {title}.',
        'step.pending': 'Pending', 'step.open': 'Open', 'step.review': 'Owner review', 'step.done': 'Done', 'step.skipped': 'Skipped',
        'wake.next-step': 'Needs a session',
        // Settings.
        updaterModel: 'Auto-update model', updaterOff: 'Off (no automatic updates)',
        updaterPrivacy: 'When on, each time a session attached to a task returns, its final report and the attached tasks’ titles, notes and status, and the procedure step (id and name) each task is bound to, are sent to this model. It only adds to notes; it never changes a status. Off: no request is made; Fishball is still woken.',
        modelsFailed: 'Could not load the models. Try again later.',
        settingSaved: 'Setting saved.',
        paused: 'Paused by your Stop: tasks do not wake Fishball until you send it a message or resume.', resume: 'Resume',
      }
      const zh = {
        title: '任务板',
        open: '打开任务板',
        guideDescription: 'Fishball 的任务、在做这些任务的会话，以及它们何时唤醒 Fishball。',
        foreign: '任务板属于 Fishball。',
        unavailable: '任务板不可用：此处没有运行 Fishball。',
        tasks: '任务', memos: '备忘',
        unfinished: '{n} 项未完成',
        empty: '还没有内容。',
        statusSection: '{status}（{n}）',
        showDetails: '显示详情',
        home: '首页', projects: '项目', projectScope: '项目及子项目',
        needsYou: '需要你处理', runningZone: '运行中', question: '问题', stepReviewOf: '步骤复核：{step}', projectPath: '项目路径', earlierProjects: '上层项目',
        tally1: '1 项任务 · {open} 项未完成', tallyN: '{n} 项任务 · {open} 项未完成',
        showCompleted: '显示已完成（{n}）', hideCompleted: '隐藏已完成（{n}）',
        deleteProject: '删除项目', deleteTitle: '删除 {path}？', projectsToDelete: '要删除的项目', tasksToDrop: '要放弃的任务',
        sessionsToStop: '要停止并交还的会话', taskDestination: '任务去向',
        projectDeleted: '项目已删除：{title}。', projectDeletedUnstopped: '项目已删除：{title}。以下会话无法停止或交还，仅已解除关联：{sessions}。已告知 Fishball。', projectChanged: '未完成：此项目已发生变化。请核对后重试。',
        showMore: '展开', showLess: '收起',
        settings: '设置', boardSettings: '任务板设置',
        'status.todo': '待办', 'status.in_progress': '进行中', 'status.blocked': '受阻', 'status.awaiting_review': '待复核', 'status.watching': '观察中', 'status.done': '已完成', 'status.dropped': '已放弃',
        loading: '正在载入…',
        lost: '暂时无法连接任务板，正在重试。',
        closed: '无法连接任务板。请重新打开此标签页重试。',
        changed: '未完成：此任务已发生变化。请核对后重试。',
        reviewStatusChanged: '未完成：任务现在是{status}。', reviewReplaced: '未完成：已有更新的复核请求。',
        reviewSessionBusy: '未完成：会话 {session} {state}。',
        staleCleanup: '任务的关联会话已解除关联；部分会话可能仍在运行。',
        refused: '被拒绝（{code}）。{hint}',
        failed: '未完成：无法写入任务板，请重试。',
        openByStatus: '按状态统计的未结束任务', clean: '干得好，任务板清空了',
        quoteTask: '在 Fishball 对话中引用 {title}', quoteLabel: '任务', quotedTip: '已引用',
        quoteRefused: '现在无法向此输入框添加引用。',
        running1: '1 个会话运行中', runningN: '{n} 个会话运行中',
        sessionsOf: '{title} 的关联会话', untitledSession: '无标题会话',
        'session.running': '运行中', 'session.waiting': '等待你处理', 'session.idle': '空闲', 'session.unknown': '未知',
        unassigned: '未分配的会话',
        'wake.due': '唤醒 Fishball', 'wake.next': '下次唤醒 {time}', 'wake.waiting': '等待下一次时机',
        'wake.unknown': '状态未知',
        'wake.waiting-for-owner': '等待你处理',
        'wake.paused': '已因你的停止而暂停',
        deliveryUnconfirmed: '未确认已送达 Fishball',
        cancel: '取消',
        dropTask: '放弃任务', dropConfirm: '放弃此任务？它的会话会被停止并交还给你。任务记录会保留。', confirmDrop: '放弃',
        dropped: '任务已放弃。',
        droppedUnstopped: '任务已放弃。以下会话无法停止，仅已解除关联：{sessions}。已告知 Fishball。',
        reopenTask: '重新打开任务', reopenPlaceholder: '为什么重新打开 / 如何继续（必填）', confirmReopen: '重新打开',
        reopened: '任务已重新打开。',
        approve: '批准', approveTask: '批准 {title}', approved: '已批准：{title}。',
        sendBack: '退回', sentBack: '已退回：{title}。', reviewFeedback: '给 Fishball 的理由或问题',
        whatToReview: '验收内容', howToVerify: '如何验证',
        reviewUnavailable: '未完成：无法连接会话 {session}。请在它可用后重试。',
        approvedUnstopped: '已批准：{title}。以下会话无法停止，仅已解除关联：{sessions}。已告知 Fishball。',
        procedures: '流程', globalProcedures: '全局流程', global: '全局', newProcedure: '新建流程', editProcedure: '编辑流程',
        procedureName: '名称', stepName: '步骤名称', instruction: '说明', ownerReview: '由你复核', parallel: '并行',
        addStage: '添加阶段', addStep: '添加并行步骤', moveUp: '上移', moveDown: '下移', removeStage: '移除阶段', removeStep: '移除步骤',
        save: '保存', back: '返回', deleteProcedure: '删除流程', deleteNamed: '删除 {name}？', tasksUsing: '使用它的任务', proceduresToDelete: '要删除的流程',
        procedure: '流程', noSession: '无会话', stages1: '1 个阶段', stagesN: '{n} 个阶段',
        procedureSaved: '已保存：{title}。', procedureDeleted: '已删除：{title}。',
        'step.pending': '待开始', 'step.open': '进行中', 'step.review': '待你复核', 'step.done': '已完成', 'step.skipped': '已跳过',
        'wake.next-step': '需要会话',
        updaterModel: '自动更新模型', updaterOff: '关闭（不自动更新）',
        updaterPrivacy: '开启后，每当关联到任务的会话返回，它的最终回报以及所关联任务的标题、备注和状态，以及每个任务绑定的流程步骤（编号和名称）会发送给此模型。它只追加备注，从不更改状态。关闭时不发出任何请求，Fishball 仍会被唤醒。',
        modelsFailed: '无法载入模型列表，请稍后重试。',
        settingSaved: '设置已保存。',
        paused: '已因你的停止而暂停：在你给 Fishball 发消息或恢复之前，任务不会唤醒它。', resume: '恢复',
      }
      return { BOARD, en, zh, S: BOARD.css, HOOK: BOARD.hook }
    }
    return { part }
  },
})
