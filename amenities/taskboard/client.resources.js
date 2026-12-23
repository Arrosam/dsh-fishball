/** The Task board's resources: the row's constants as the browser needs them (`BOARD`) and its en/zh copy (a part of client.js). */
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
          // Samples of the ask deck surface spring (ζ = 0.9, 3.2 Hz), settled at the last frame.
          surface: Object.freeze({ ms: 420, easing: 'linear(0,.1017,.2989,.4984,.6637,.7867,.8718,.9272,.9614,.9815,.9925,.998,1.0005,1.0014,1.0015,1.0013,1)' }),
          change: Object.freeze({ ms: 120 }),
          spin: Object.freeze({ ms: 1000, easing: 'linear' }),
          entryPx: 6,
          fromY: '--fb-tb-from-y', fromTone: '--fb-tb-from-tone',
        }),
        route: Object.freeze({
          board: 'api/fishball-taskboard/board', events: 'api/fishball-taskboard/events',
          settings: 'api/fishball-taskboard/settings', models: 'api/fishball-taskboard/models',
          drop: 'api/fishball-taskboard/drop', approve: 'api/fishball-taskboard/approve', reopen: 'api/fishball-taskboard/reopen',
          projectDelete: 'api/fishball-taskboard/project/delete',
          projectIcon: 'api/fishball-taskboard/project-icon', projectRename: 'api/fishball-taskboard/project/rename',
          projectArchive: 'api/fishball-taskboard/project/archive', projectUnarchive: 'api/fishball-taskboard/project/unarchive',
          projectSession: 'api/fishball-taskboard/project-session', projectStart: 'api/fishball-taskboard/project/start',
          procedure: 'api/fishball-taskboard/procedure',
          taskSession: 'api/fishball-taskboard/task-session',
          suggestions: 'api/fishball-taskboard/suggestions',
          watchPause: 'api/fishball-taskboard/watch/pause', watchResume: 'api/fishball-taskboard/watch/resume',
        }),
        /** The report and Project-session lookups' query keys (the host's ROUTE.*Param) and the page view service's client name. */
        taskSessionQuery: '?taskId=',
        projectSessionQuery: '?projectId=',
        /** The emptied board's next steps: its query (main's session, the language shown), how far its round got and the source without a Project. */
        suggestions: Object.freeze({
          query: ({ sessionId, language }) => '?' + new URLSearchParams({ sessionId, lang: language }),
          phase: Object.freeze({ loading: 'loading', ready: 'ready', none: 'none', failed: 'failed' }),
          memo: 'memo',
        }),
        /**
         * A quote's second line, its source, opens with `sourceMark`; what would break either of its two lines becomes a space.
         * `unseen` (src/constants/unseen.js UNSEEN, restated): a joiner or tag where it belongs, captured and kept, or a bidi,
         * zero-width or tag character or variation selector that could hide words from the owner, left out.
         */
        quote: Object.freeze({
          /** How a sent one is drawn: this rule claims it before DSH's own quote rule (order -10) does, and this slot draws it. */
          sent: Object.freeze({
            service: 'uiConversation', id: 'fishball-board-quote', order: -20, slot: 'conversation.user.text.node',
            block: /^(?: {0,3}>[^\n]*(?:\n|$))+/gmu, mark: /^ {0,3}> ?/, source: / · [tmp]_[\w-]+$/,
          }),
          sourceMark: '— ', lineBreaks: /[\p{Cc}\p{Zl}\p{Zp}]+/gu,
          unseen: /(\u{1F3F4}(?:\u{e0067}\u{e0062}\u{e0065}\u{e006e}\u{e0067}|\u{e0067}\u{e0062}\u{e0073}\u{e0063}\u{e0074}|\u{e0067}\u{e0062}\u{e0077}\u{e006c}\u{e0073})\u{E007F}|\p{Extended_Pictographic}[\uFE0E\uFE0F]?\p{Emoji_Modifier}?(?:\u200D\p{Extended_Pictographic}\uFE0F?\p{Emoji_Modifier}?)*|[0-9#*]\uFE0F\u20E3|(?<=[\p{L}\p{N}\p{M}])\u200C(?=\p{Script=Arabic})|(?<=[\u094d\u09cd\u0a4d\u0acd\u0b4d\u0bcd\u0c4d\u0ccd\u0d4d\u0dca])[\u200C\u200D]|(?<=\p{L})\u200D(?=[\u094d\u09cd\u0a4d\u0acd\u0b4d\u0bcd\u0c4d\u0ccd\u0d4d\u0dca])|\p{Unified_Ideograph}[\uFE00-\uFE02\u{E0100}-\u{E01EF}]|(?<=(?![\u180B-\u180F])\p{Script=Mongolian})[\u180B-\u180D\u180F])|[\u061C\u200B-\u200F\u202A-\u202E\u2060-\u206F\uFEFF\u{E0000}-\u{E007F}\p{Variation_Selector}]/gu,
        }),
        pageView: Object.freeze({ client: 'fishballPageView' }),
        /** Home in the view's navigation: no Project (the host's Projects at Home have no parent). */
        home: null,
        homeCrumb: 'home',
        crumbKey: Object.freeze({ more: 'more', current: 'current' }),
        /** The "Quoted" tip: how long it shows (ms) and its gap above the pointer (px). */
        quoteTip: Object.freeze({ ms: 1500, gapPx: 8 }),
        /** A narrow title bar: an ancestor takes at most `crumbShare`, shrinks `crumbGive` times faster than the current level down to `crumbMinEm`; the current level keeps `currentShare`. */
        crumbShare: '40%', crumbGive: 100, crumbMinEm: 1.5, currentShare: '40%',
        /** A breadcrumb longer than this many levels (Home included) folds its middle ancestors behind "…". */
        shortPath: 3,
        ellipsis: '…',
        /** The reads name the owner's IANA zone; the server keeps the last valid one as the board's day (§6). */
        zoneQuery: '?tz=',
        /** Core's page stream (fishball-shared `SEAM_PAGE_STREAM`, restated): fishball-ui's service and the board's topic; frames are `{managerSessionId, board}`. */
        pageStream: Object.freeze({ client: 'fishballPageStream', topic: 'fishball-taskboard' }),
        health: Object.freeze({ live: 'live', closed: 'closed' }),
        /**
         * The open statuses in the counts' order (Task Board v4, the owner 2026-12-09): what runs, is stuck, waits on the
         * owner, then the watching tasks (a kind of its own, counted apart). There is no To do.
         */
        open: Object.freeze(['in_progress', 'blocked', 'awaiting_review', 'watching']),
        closed: Object.freeze(['done', 'dropped']),
        /** The stacked bar's statuses: work only; watching tasks never enter it (the owner, 2026-12-09). */
        bar: Object.freeze(['in_progress', 'blocked', 'awaiting_review']),
        /** A watching task (the host's TASK_KIND.watching and STATUS.watching) and its arm's fired state, shown as its own chip. */
        watching: 'watching',
        fired: 'fired',
        /** A watching task with no arm (reopened by the owner): its watch line's state. */
        unarmed: 'unarmed',
        blocked: 'blocked',
        awaitingReview: 'awaiting_review',
        /** A block whose hook asks the owner a question (the host's HOOK.feedback): Home lists it under Needs you. */
        feedbackHook: 'userFeedback',
        done: 'done',
        dropped: 'dropped',
        running: 'running',
        wakeState: Object.freeze({ waiting: 'waiting', waitingForOwner: 'waiting-for-owner' }),
        /** The Reopen line's bound, restated from the host (OWNER.instructionChars), in its unit: code points of the trimmed line. */
        instructionChars: 500,
        key: Object.freeze({ enter: 'Enter', escape: 'Escape' }),
        pathSeparator: '/',
        classSeparator: ' ',
        textSeparator: ' · ',
        /** A count's copy key ends in its singular or plural form (`running1`, `runningN`). */
        plural: Object.freeze({ one: '1', many: 'N' }),
        listSeparator: ', ',
        /** A close's outcomes for a session it could not stop or release, or a restart interrupted (the host's SESSION_OUTCOME.failed, .unknown). */
        failedOutcomes: Object.freeze(['failed', 'unknown']),
        routeSeparator: ' / ',
        /** A session's short id: this prefix and the first characters of its id (the mock's `S-…`). */
        shortId: Object.freeze({ prefix: 'S-', length: 6, kind: /^[a-z]+[-_]/i }),
        /** The `reason` of a `reopenFailed` whose Session's earlier turn has not ended (core TASK_SESSIONS.reopenError). */
        reopenStillRunning: 'task-reopen-still-running',
        code: Object.freeze({
          reopenFailed: 'TASK_REOPEN_FAILED',
          projectOpenWork: 'project-open-work',
          stale: 'stale', unavailable: 'board-unavailable', reviewUnavailable: 'REVIEW_UNAVAILABLE',
          reviewStatusChanged: 'REVIEW_STATUS_CHANGED', reviewReplaced: 'REVIEW_REPLACED', reviewSessionBusy: 'REVIEW_SESSION_BUSY',
        }),
        http: Object.freeze({ ok: 200 }),
        /** A Project start's failed handoff: the codes safe to show (one lowercase token, never a path or message), and the host's own untyped code (PROJECT.run.failedCode) shown for any other. */
        handoff: Object.freeze({ code: /^[a-z][a-z0-9_-]{0,63}$/, failed: 'handoff-failed' }),
        screen: Object.freeze({ board: 'board', settings: 'settings', procedures: 'procedures', editor: 'editor', flow: 'flow' }),
        /** Home's cockpit (docs/design/taskboard-home): the light ink on accent fills and a pressed numeral's tone share. */
        cockpit: Object.freeze({ ink: '#fff', pressed: '30%' }),
        /** Home's zones (docs/design/taskboard-home), in their order: what needs the owner, what runs, what is stuck. */
        zone: Object.freeze({ needs: 'needs', running: 'running', blocked: 'blocked', filter: 'filter', projects: 'projects', unassigned: 'unassigned', memos: 'memos', next: 'next' }),
        /**
         * The top numeral a row zone presses (the owner, 2026-12-09): a zone has no click of its own and calls its numeral's,
         * so the numeral is highlighted and its status listed. The pairs are the zones' own statuses (Needs you is what awaits
         * review, Running what is in progress, Blocked what is blocked).
         */
        zoneStatus: Object.freeze({ needs: 'awaiting_review', running: 'in_progress', blocked: 'blocked' }),
        /** Home's grids (the design's Q7): two tile columns, then one column and three numerals per row below `narrowPx`. */
        grid: Object.freeze({ tiles: 2, narrowPx: 380, narrowPulse: 2 }),
        /** A Project's children drawn beneath it as a tree branch (CSS px): the line's inset, and the children's from the line. */
        branchPx: Object.freeze({ line: 10, indent: 12 }),
        /** Home's type and badge sizes (CSS px): the cockpit title, a numeral and its line, a zone count and a needs badge. */
        homePx: Object.freeze({ title: 16, numeral: 22, numeralLine: 26, zoneCount: 18, needBadge: 20 }),
        /** How much of a Home row the state may take before it ellipsizes. */
        rowStateShare: '60%',
        /**
         * Home's row zones (Needs you, Running, Blocked) show this many rows; the next one peeks at this
         * share of its height, and the zone expands into Home's filter of its own (the owner, 2026-12-06).
         */
        zoneRows: 2, peekShare: '0.5fr',
        /** Procedures, restated from the host: the library's actions and bounds (the editor disables what the host refuses), the outline's joiners. */
        procedure: Object.freeze({
          action: Object.freeze({ create: 'create', update: 'update', delete: 'delete' }),
          stages: 20, steps: 5,
          /** A step's auto-judge instructions, restated from PROCEDURE.autoJudgeChars, counted as "n / max" under its field. */
          autoJudgeChars: 1000, countSeparator: ' / ',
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
        tabTitleSlot: 'sidebar.right.pane.tab.title',
        guide: Object.freeze({ id: 'board', order: 60 }),
        tooltip: Object.freeze({ side: 'bottom', align: 'end', portal: true }),
        button: Object.freeze({ type: 'button', size: 'sm', variant: 'ghost' }),
        variant: Object.freeze({ primary: 'primary', outline: 'outline' }),
        native: Object.freeze({ button: 'button', text: 'text', checkbox: 'checkbox' }),
        icon: 16,
        /** The board pane's padding (CSS px): the sticky unit spans it so cards scroll under it. */
        panePx: 12,
        smallIcon: 14,
        /** The Project strip's one seat for Open Project session and Back: the design's 136px, widened for DSH's small button around the English Open (139px). */
        sessionSlotPx: 140,
        /** The width a Project's name and state keep in the strip before the actions wrap under them (CSS px). */
        projectNamePx: 160,
        /** The owner's Drop / Reopen slot (CSS px): the action and the Cancel replacing it share it, so the way back covers the pressed control. */
        slotPx: 28,
        /** A note longer than this many code points, or with a line break, is clamped behind "Show more". */
        note: Object.freeze({ clampChars: 120, lineBreak: '\n' }),
        /**
         * Scheduled Watch display rules (docs/design/watch-redesign, CONTRACT §1 read-model shape): the host already
         * bounds recent checks and sanitizes reasons; the browser restates the limit, bounds what it draws, and only
         * links evidence that is an http(s) URL so stored provider text can never become a script URL.
         */
        watch: Object.freeze({
          recentLimit: 20, reasonChars: 160, narrowPx: 420,
          evidenceHref: /^https?:\/\//i, rangeSeparator: '\u2013',
          stopMark: Object.freeze({ met: '\u2713', unmet: '\u25cb' }),
          models: Object.freeze({ scheduled: 'scheduled', legacy: 'legacy' }),
          statuses: Object.freeze({ active: 'active', paused: 'paused', stopped: 'stopped', legacy: 'legacy', starting: 'starting', error: 'error' }),
          outcomes: Object.freeze({ found: 'found', none: 'none', error: 'error', duplicate: 'duplicate' }),
          runStates: Object.freeze({ succeeded: 'succeeded', error: 'error' }),
          health: Object.freeze({ available: 'available', unavailable: 'unavailable', unclassified: 'unclassified', missing: 'missing' }),
          hookKinds: Object.freeze({ timer: 'timer', time: 'time', taskDone: 'taskDone', poll: 'poll' }),
          hookStates: Object.freeze({ armed: 'armed', fired: 'fired', none: 'none' }),
          stopKinds: Object.freeze({ replyReceived: 'reply_received', taskClosed: 'task_closed', dateReached: 'date_reached' }),
          reasons: Object.freeze({ dropped: 'dropped' }),
          fields: Object.freeze({ schedule: 'schedule', waitFor: 'waitFor', lookIn: 'lookIn', replyCriteria: 'replyCriteria', note: 'note', stopRules: 'stopRules', sources: 'sources', recentChecks: 'recentChecks', legacyTrigger: 'legacyTrigger' }),
        }),
        /** The quote glyph of the approved mock (DSH ships no quote icon), drawn at the card's top right. */
        quoteGlyph: Object.freeze({ viewBox: '0 0 24 24', path: 'M4 5h7v6l-4 6H4l3-6H4z M14 5h7v6l-4 6h-3l3-6h-3z', stroke: 1.6 }),
        /** The folder glyph of the approved v3 mock (DSH's own folder icons are open or filled). */
        folderGlyph: Object.freeze({ viewBox: '0 0 24 24', paths: Object.freeze(['M3 7a2 2 0 0 1 2-2h5l2 2.5h7a2 2 0 0 1 2 2V18a2 2 0 0 1-2 2H5a2 2 0 0 1-2-2Z', 'M3 10h18']), stroke: 1.5, size: 19 }),
        /**
         * PS1 built-in Project icons (docs/design/project-session §2.1/§7). A classic browser chunk cannot import
         * the host's PROJECT_ICONS or core's fishball-page copy, so the ids and SVG paths are restated here; the
         * bundle parity test and taskboard tests tie this copy to amenities/taskboard/src/constants/projects.js and
         * dsh-fishball/packages/core/ui/fishball-page/client.js PROJECT_ICONS / PROJECT.shapes (change all together).
         */
        projectIcons: Object.freeze({
          ids: Object.freeze(['folder', 'flag', 'rocket', 'book', 'wrench', 'flask']),
          default: 'folder',
          box: 24, size: 19, avatarPx: 28, pickerPx: 20,
          /** The seats a Project icon sits in (CSS px): the rounded box of a tile or folder row, the round avatar of the header. */
          seatPx: Object.freeze({ folder: 30, avatar: 36, heading: 26 }),
          /** The picker/label key of a Project whose self-drawn icon is shown (no built-in option is pressed then). */
          drawn: 'drawn',
          shapes: Object.freeze({
            folder: 'M3 6h6l2 2h10v10H3z',
            flag: 'M5 3h2v18H5z M7.5 4h10l-2.2 3.5L17.5 11h-10z',
            rocket: 'M12 2c2.8 2 4.2 5 4.2 8.2L19 13l-1.1 2.1-3.1-1H9.2l-3.1 1L5 13l2.8-2.8C7.8 7 9.2 4 12 2z M10.4 16h3.2l-.8 5h-1.6z',
            book: 'M4 4h7v15H6a2 2 0 01-2-2z M13 4h7v13a2 2 0 01-2 2h-5z',
            wrench: 'M14.5 3a5 5 0 00-4.9 6.3L3 15.9V21h5.1l6.6-6.6A5 5 0 0021 9.5l-2.8 2.8-2.7-.4-.4-2.7L17.9 6.4A5 5 0 0014.5 3z',
            flask: 'M9 3h6v2h-1v4.2l4.2 7.4A2 2 0 0116.5 20h-9a2 2 0 01-1.7-3.4L10 9.2V5H9z M8.5 14h7l1.5 2.6a1 1 0 01-.9 1.4h-8.2a1 1 0 01-.9-1.4z',
          }),
        }),
        /**
         * Self-drawn Project icons (docs/project-icon.md). The server stores only canonical shapes, but a browser must
         * still whitelist each tag, attribute name and the characters of each value before creating SVG nodes (never HTML/CSS
         * text). Restated from amenities/taskboard/src/constants/projects.js PROJECT_DRAWN (geometry, paint) and the
         * contract's palette (mockup `tones`, also restated by core's fishball-page and the connector): change together.
         * Canonical numbers are JS String(Number) output, so an exponent may carry "+".
         */
        drawnIcon: Object.freeze({
          geometry: Object.freeze({
            path: Object.freeze(['d']), circle: Object.freeze(['cx', 'cy', 'r']), rect: Object.freeze(['x', 'y', 'width', 'height', 'rx', 'ry']),
            line: Object.freeze(['x1', 'y1', 'x2', 'y2']), polyline: Object.freeze(['points']), polygon: Object.freeze(['points']),
          }),
          paint: Object.freeze({
            fill: Object.freeze(['currentColor', 'none']), stroke: Object.freeze(['currentColor', 'none']),
            'stroke-linecap': Object.freeze(['butt', 'round', 'square']), 'stroke-linejoin': Object.freeze(['miter', 'round', 'bevel']),
            'fill-rule': Object.freeze(['nonzero', 'evenodd']),
          }),
          strokeWidth: 'stroke-width',
          pathData: 'd',
          /** Value characters: numbers and lists of them; path data adds its command letters. */
          numberChars: /^[0-9+\-.eE ,]+$/,
          pathChars: /^[0-9+\-.eE ,MmLlHhVvCcSsQqTtAaZz]+$/,
          /** The canonical viewBox: [minX, minY, size, size]. */
          viewBoxLength: 4, viewBoxSeparator: ' ',
          /** The React names of the hyphenated SVG attributes (React warns on the hyphenated forms). */
          reactProp: Object.freeze({ 'stroke-width': 'strokeWidth', 'stroke-linecap': 'strokeLinecap', 'stroke-linejoin': 'strokeLinejoin', 'fill-rule': 'fillRule' }),
          /** With a colour the glyph takes this share of its seat (contract: 2/3). */
          glyphShare: 2 / 3,
          /** The palette: the seed (Main's theme colour) and each theme's seat surface and glyph ink. */
          palette: Object.freeze({
            mint: Object.freeze({ seed: '#009579', light: Object.freeze({ surface: '#c9f2e6', ink: '#006452' }), dark: Object.freeze({ surface: '#123f38', ink: '#7fe4c6' }) }),
            blue: Object.freeze({ seed: '#3974ed', light: Object.freeze({ surface: '#d8e7ff', ink: '#2253b6' }), dark: Object.freeze({ surface: '#1d375e', ink: '#a7caff' }) }),
            amber: Object.freeze({ seed: '#d78017', light: Object.freeze({ surface: '#ffebca', ink: '#924700' }), dark: Object.freeze({ surface: '#513519', ink: '#ffce82' }) }),
            violet: Object.freeze({ seed: '#8756cb', light: Object.freeze({ surface: '#eddefd', ink: '#7136af' }), dark: Object.freeze({ surface: '#412858', ink: '#dcb3ff' }) }),
          }),
        }),
        /** Project session lifecycle states the header chip can show (archived wins; active splits into running/idle). */
        projectState: Object.freeze({ starting: 'starting', active: 'active', startFailed: 'start-failed', running: 'running', idle: 'idle', archived: 'archived', unavailable: 'unavailable' }),
        /** Project name bound (the host's LIMITS.titleChars.max), counted in code points. */
        projectNameChars: 200,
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
        /** The procedure-loops mock's auto-judge mark: a small scale (DSH ships none). */
        judgeGlyph: Object.freeze({ viewBox: '0 0 24 24', stroke: 1.6, paths: Object.freeze(['M12 3.5v16M7.5 20h9M4.5 7h15', 'm4.5 7-2.5 6a2.5 2.5 0 0 0 5 0Zm15 0-2.5 6a2.5 2.5 0 0 0 5 0Z']) }),
        glyphPx: Object.freeze({ step: 12, loop: 13, judge: 13, judgeSummary: 11 }),
        /** A card step's name keeps at least this width (em) before its badge and Approve wrap below it. */
        stepNameEm: 8,
        headingIconPx: 18,
        /** The directory's quote box beside the current Project's name (CSS px). */
        quoteBoxPx: 20,
        /** What a click on a card's plain parts leaves to the control it landed on, or to an open confirmation (it never quotes then). */
        interactive: 'button,a,input,textarea,select,summary,label,[data-fishball-confirm]',
        styleId: 'fishball-taskboard-style',
        /** Log lines of the board's own failures (never shown to the owner). */
        log: Object.freeze({ entryOpen: 'fishball-taskboard: open on entry failed' }),
        /** Fishball's magenta (fishball-ui's brand). Fills and marks only: #EC0A6E is 4.36:1 on white, under the 4.5:1 text minimum. */
        accent: Object.freeze({ fishball: '#EC0A6E' }),
        /** The onboarding welcome's smiling fish (dsh-instance client.onboarding.js `FISH_MARK`, hero view box, `smileEye`), restated: change both together. */
        fish: Object.freeze({
          viewBox: '1.6 4.6 17.8 17.8',
          body: 'M7.4 16.6 L7.4 9.9 L11.3 5.6 L18.4 5.6 L18.4 12.7 L14.1 16.6 Z M7.4 16.6 L2.6 21.4 L7.4 21.4 Z',
          smileEye: 'M15.0 6.9 L17.0 8.9 L16.4 9.5 L15.0 8.1 L13.6 9.5 L13.0 8.9 Z',
          fill: 'currentColor',
        }),
        /**
         * `accentText`: the accent as small text, mixed toward the theme's primary label (mix.accentText) so it stays readable in light and dark.
         * `pageTheme`: Main's theme colour as fishball-page publishes it on <html> (its `--fishball-theme`, restated), which `theme` takes.
         */
        cssVar: Object.freeze({ pageTheme: '--fishball-theme', accent: '--fb-tb-accent', accentText: '--fb-tb-accent-text', tone: '--fb-tb-tone', fill: '--fb-tb-fill', theme: '--fb-tb-theme', seatSurface: '--fb-tb-seat-surface', seatInk: '--fb-tb-seat-ink' }),
        /** fishball-page's hooks on <html> (its PAGE.root and AVATAR.iconAttr, restated): the page is there, and it has published main's look. */
        pageHook: Object.freeze({ root: 'data-fishball-page', look: 'data-fishball-main-icon' }),
        /** Main's appearance tile as fishball-page draws and publishes it on <html> (its AVATAR.avatarVar, restated: a data: URL per mode), and DSH's dark-palette hook that picks one. */
        pageTile: Object.freeze({ light: '--fishball-main-avatar-light', dark: '--fishball-main-avatar-dark', darkMode: 'body[data-ds-dark-theme]' }),
        token: Object.freeze({
          secondary: '--dsw-alias-label-secondary', tertiary: '--dsw-alias-label-tertiary',
          warn: '--dsw-alias-state-warn-primary', success: '--dsw-alias-state-success-primary', error: '--dsw-alias-state-error-primary',
          /** DSH's violet state colour: no other status uses it, so awaiting review reads apart from in progress (accent), blocked (amber) and done (green). */
          review: '--dsw-alias-state-done-primary', watching: '--dsw-alias-state-business-primary',
        }),
        /** View-only disclosure keys (never saved, reset when the tab remounts); each names a state flipped from its default. */
        flip: Object.freeze({ details: 'details:', note: 'note:', archived: 'archived-projects', watch: 'watch:' }),
        // themeHover: the main session's theme colour (--fb-tb-theme, docs/project-icon.md "Main theme colour") at 30%,
        // mixed into the hovered button's own background colour: a Project tile's (t_c2c8b057) and the Project page
        // avatar's; no overlay element or image layer is stacked on either (the hover rule).
        mix: Object.freeze({ headingIcon: '9%', chip: '14%', summary: '4%', memo: '5%', glowBorder: '55%', glowRing: '14%', doneFill: '6%', error: '8%', reviewBorder: '45%', reviewFill: '5%', badge: '45%', hover: '6%', themeHover: '30%', approveText: '60%', approveHover: '8%', accentText: '70%', judgeMark: '12%' }),
        /** Locale key prefixes of the server's vocabularies; a value without copy is shown as given (or not at all, `wake.`). */
        vocab: Object.freeze({ status: 'status.', session: 'session.', wake: 'wake.', step: 'step.', next: 'next.' }),
        /** The public hooks of the tab's markup (what tests and other parts may read). */
        hook: Object.freeze({
          root: 'data-fishball-taskboard', task: 'data-fishball-task', status: 'data-status', condensed: 'data-condensed', chip: 'data-fishball-status',
          title: 'data-fishball-title', summary: 'data-fishball-taskboard-summary', count: 'data-fishball-count',
          suggestion: 'data-fishball-suggestion', fish: 'data-fishball-fish', quote: 'data-fishball-quote', running: 'data-fishball-running', leadFailure: 'data-fishball-lead-failure',
          confirm: 'data-fishball-confirm', reopenInput: 'data-fishball-reopen-input',
          section: 'data-fishball-status-section', sectionToggle: 'data-fishball-section-toggle', note: 'data-fishball-note', details: 'data-fishball-task-details', memo: 'data-fishball-memo', empty: 'data-fishball-empty',
          report: 'data-fishball-report', reportTask: 'data-fishball-report-task',
          foreign: 'data-fishball-foreign', sessionRow: 'data-fishball-session-row', sessionState: 'data-fishball-session-state',
          unassigned: 'data-fishball-unassigned', wake: 'data-fishball-wake', settings: 'data-fishball-settings',
          model: 'data-fishball-updater-model', paused: 'data-fishball-paused', action: 'data-fishball-action',
          sticky: 'data-fishball-sticky', project: 'data-fishball-project', breadcrumb: 'data-fishball-breadcrumb', crumb: 'data-fishball-crumb',
          deleteDialog: 'data-fishball-delete-dialog',
          procedure: 'data-fishball-procedure', step: 'data-fishball-step', stepState: 'data-fishball-step-state', stage: 'data-fishball-stage',
          editor: 'data-fishball-procedure-editor', flow: 'data-fishball-procedure-flow', field: 'data-fishball-field',
          judge: 'data-fishball-judge', judgeText: 'data-fishball-judge-text', charCount: 'data-fishball-char-count',
          current: 'data-current', parallel: 'data-parallel',
          quoteTip: 'data-fishball-quote-tip', zone: 'data-fishball-zone', homeRow: 'data-fishball-home-row', pulse: 'data-fishball-pulse', completed: 'data-fishball-completed', needs: 'data-fishball-needs',
          watchTone: 'data-fishball-watch-tone', watchOpen: 'data-fishball-watch-open', watchPanel: 'data-fishball-watch-panel',
          watchRuns: 'data-fishball-watch-runs', watchRun: 'data-fishball-watch-run', watchOutcome: 'data-fishball-watch-outcome', watchField: 'data-fishball-watch-field',
          peek: 'data-fishball-peek', group: 'data-fishball-group',
          bar: 'data-fishball-status-bar', segment: 'data-fishball-segment', segmentCount: 'data-count', watch: 'data-fishball-watch',
          projectStrip: 'data-fishball-project-strip', projectStartError: 'data-fishball-project-start-error', projectMeta: 'data-fishball-project-meta', projectState: 'data-fishball-project-state',
          projectName: 'data-fishball-project-name', projectNameInput: 'data-fishball-project-name-input', projectAvatar: 'data-fishball-project-avatar',
          projectGlyph: 'data-fishball-project-glyph', projectPicker: 'data-fishball-project-picker', iconOption: 'data-fishball-icon-option',
          projectLine: 'data-fishball-project-line', projectLineName: 'data-fishball-project-line-name', archiveDialog: 'data-fishball-archive-dialog', archivedBanner: 'data-fishball-archived-banner',
          unarchiveInput: 'data-fishball-unarchive-input', projectMenu: 'data-fishball-project-menu', startBrief: 'data-fishball-start-brief',
          archivedSection: 'data-fishball-archived-projects', archivedToggle: 'data-fishball-archived-toggle', archivedProject: 'data-fishball-archived-project',
          // Self-drawn icons and the theme: the seat of the icon (the box of a tile or folder row), its palette key, the drawn
          // SVG (its revision) and the picker's current drawn entry.
          projectSeat: 'data-fishball-project-seat', iconColor: 'data-fishball-icon-color', drawnIcon: 'data-fishball-drawn-icon',
          iconCurrent: 'data-fishball-icon-current',
          backTarget: 'data-fishball-back-target',
        }),
        /** The board's root wears its mode: the board is read-only, so always `view`. */
        mode: Object.freeze({ view: 'view' }),
        /** The buttons that tests address (their hook values). */
        action: Object.freeze({
          resume: 'resume', settings: 'settings', back: 'back',
          toggleCompleted: 'toggle-completed', ancestors: 'ancestors', deleteProject: 'delete-project', confirmDelete: 'confirm-delete-project',
          openProjectSession: 'open-project-session', backSession: 'back-session', enterProject: 'enter-project', changeIcon: 'change-icon', selectIcon: 'select-icon', renameProject: 'rename-project',
          saveProjectName: 'save-project-name', cancelProjectName: 'cancel-project-name', archiveProject: 'archive-project',
          confirmArchive: 'confirm-archive-project', unarchiveProject: 'unarchive-project', moreProject: 'more-project',
          startWithBrief: 'start-with-brief', confirmStartBrief: 'confirm-start-brief', retryStart: 'retry-start', retryProject: 'retry-project',
          toggleArchived: 'toggle-archived', watchDetails: 'watch-details', watchPause: 'watch-pause', watchResume: 'watch-resume', watchEdit: 'watch-edit', watchConvert: 'watch-convert',
          drop: 'drop', confirmDrop: 'confirm-drop', approve: 'approve', reopen: 'reopen', confirmReopen: 'confirm-reopen', cancel: 'cancel',
          procedures: 'procedures', newProcedure: 'new-procedure', openProcedure: 'open-procedure', saveProcedure: 'save-procedure',
          deleteProcedure: 'delete-procedure', confirmDeleteProcedure: 'confirm-delete-procedure', taskProcedure: 'task-procedure', approveStep: 'approve-step',
          expandZone: 'expand-zone', clearFilter: 'clear-filter',
          addStage: 'add-stage', addStep: 'add-step', moveUp: 'move-up', moveDown: 'move-down', removeStage: 'remove-stage', removeStep: 'remove-step',
        }),
        /** The owner actions: the route each posts to, its success copy (given `title`) and, for a close, the copy naming sessions it could not stop. */
        owner: Object.freeze({
          drop: Object.freeze({ name: 'drop', route: 'drop', done: 'dropped', unstopped: 'droppedUnstopped' }),
          approve: Object.freeze({ name: 'approve', route: 'approve', done: 'approved', unstopped: 'approvedUnstopped' }),
          reopen: Object.freeze({ name: 'reopen', route: 'reopen', done: 'reopened' }),
          deleteProject: Object.freeze({ name: 'deleteProject', route: 'projectDelete', done: 'projectDeleted', unstopped: 'projectDeletedUnstopped', stale: 'projectChanged' }),
          approveStep: Object.freeze({ name: 'approveStep', route: 'approve', done: 'approved', unstopped: 'approvedUnstopped' }),
          saveProcedure: Object.freeze({ name: 'saveProcedure', route: 'procedure', done: 'procedureSaved' }),
          deleteProcedure: Object.freeze({ name: 'deleteProcedure', route: 'procedure', done: 'procedureDeleted' }),
          watchPause: Object.freeze({ name: 'watchPause', route: 'watchPause', done: 'watchPausedDone', stale: 'changed' }),
          watchResume: Object.freeze({ name: 'watchResume', route: 'watchResume', done: 'watchResumedDone', stale: 'changed' }),
        }),
        settingCopy: Object.freeze({ done: 'settingSaved' }),
        css: Object.freeze({
          root: 'fb-tb', heading: 'fb-tb-heading', list: 'fb-tb-list', head: 'fb-tb-head',
          card: 'fb-tb-card', title: 'fb-tb-title', memoText: 'fb-tb-memo-text', meta: 'fb-tb-meta', note: 'fb-tb-note', noteBox: 'fb-tb-note-box',
          reportBox: 'fb-tb-report-box', reportLabel: 'fb-tb-report-label', report: 'fb-tb-report',
          clamp: 'fb-tb-clamp', link: 'fb-tb-link',
          chip: 'fb-tb-chip', summary: 'fb-tb-summary', counts: 'fb-tb-counts', count: 'fb-tb-count', scope: 'fb-tb-scope', tally: 'fb-tb-tally',
          sticky: 'fb-tb-sticky', homeCrumb: 'fb-tb-home-crumb', crumbs: 'fb-tb-crumbs', crumb: 'fb-tb-crumb', current: 'fb-tb-current', separator: 'fb-tb-separator',
          more: 'fb-tb-more', ancestors: 'fb-tb-ancestors', ancestor: 'fb-tb-ancestor', headingIcon: 'fb-tb-heading-icon', mainMark: 'fb-tb-main-mark', projectMark: 'fb-tb-project-mark',
          folders: 'fb-tb-folders', sectionBar: 'fb-tb-section-bar', reveal: 'fb-tb-reveal', folder: 'fb-tb-folder', folderIcon: 'fb-tb-folder-icon', grow: 'fb-tb-grow', ahead: 'fb-tb-ahead',
          dialog: 'fb-tb-dialog', dialogHead: 'fb-tb-dialog-head', dialogActions: 'fb-tb-dialog-actions', danger: 'fb-tb-danger',
          suggestion: 'fb-tb-suggestion', source: 'fb-tb-source', nextStatus: 'fb-tb-next-status', spin: 'fb-tb-spin', failedMark: 'fb-tb-failed-mark',
          quote: 'fb-tb-quote', quoteMark: 'fb-tb-quote-mark', running: 'fb-tb-running', leadFailure: 'fb-tb-lead-failure', owners: 'fb-tb-owners', approve: 'fb-tb-approve', slot: 'fb-tb-slot', confirm: 'fb-tb-confirm', input: 'fb-tb-input',
          toggle: 'fb-tb-toggle', chevron: 'fb-tb-chevron', mirror: 'fb-tb-mirror', condensed: 'fb-tb-condensed', line: 'fb-tb-line', mark: 'fb-tb-mark', details: 'fb-tb-details',
          group: 'fb-tb-group', groupToggle: 'fb-tb-group-toggle', memo: 'fb-tb-memo', section: 'fb-tb-section', subheading: 'fb-tb-subheading',
          notice: 'fb-tb-notice', error: 'fb-tb-error', empty: 'fb-tb-empty', select: 'fb-tb-select',
          sessions: 'fb-tb-sessions', session: 'fb-tb-session', shortId: 'fb-tb-short-id', badge: 'fb-tb-badge',
          screen: 'fb-tb-screen', top: 'fb-tb-top', corner: 'fb-tb-corner', srOnly: 'fb-tb-sr-only',
          stepBadge: 'fb-tb-step-badge', watchBadge: 'fb-tb-watch-badge', loop: 'fb-tb-loop', judge: 'fb-tb-judge', judgeMark: 'fb-tb-judge-mark', judgeText: 'fb-tb-judge-text', charCount: 'fb-tb-char-count',
          cardProc: 'fb-tb-card-proc', procHead: 'fb-tb-proc-head', cardSteps: 'fb-tb-card-steps', cardStep: 'fb-tb-card-step', cardStepHead: 'fb-tb-card-step-head', stepName: 'fb-tb-step-name', noSession: 'fb-tb-no-session',
          flow: 'fb-tb-flow', flowView: 'fb-tb-flow-view', stage: 'fb-tb-stage', parallel: 'fb-tb-parallel', stageSteps: 'fb-tb-stage-steps', stepNode: 'fb-tb-step-node', stepTop: 'fb-tb-step-top',
          quoteTip: 'fb-tb-quote-tip', cockpit: 'fb-tb-cockpit', pulse: 'fb-tb-pulse', pulseTile: 'fb-tb-pulse-tile', zone: 'fb-tb-zone', zoneHead: 'fb-tb-zone-head', zoneCount: 'fb-tb-zone-count',
          homeList: 'fb-tb-home-list', homeRow: 'fb-tb-home-row', rowDot: 'fb-tb-row-dot', rowTitle: 'fb-tb-row-title', rowMeta: 'fb-tb-row-meta', rowPath: 'fb-tb-row-path', rowState: 'fb-tb-row-state',
          tiles: 'fb-tb-tiles', tile: 'fb-tb-tile', tileHead: 'fb-tb-tile-head', tileCounts: 'fb-tb-tile-counts', tileSub: 'fb-tb-tile-sub', needBadge: 'fb-tb-need-badge',
          zoneToggle: 'fb-tb-zone-toggle', peek: 'fb-tb-peek', peekCrop: 'fb-tb-peek-crop', quoteBox: 'fb-tb-quote-box', stack: 'fb-tb-stack', segment: 'fb-tb-segment', currentQuote: 'fb-tb-current-quote', tipBelow: 'fb-tb-tip-below',
          // The shared motions: each class names its own @keyframes.
          enter: 'fb-tb-enter', exit: 'fb-tb-exit', move: 'fb-tb-move', recolor: 'fb-tb-recolor', expand: 'fb-tb-expand', collapse: 'fb-tb-collapse',
          stageTools: 'fb-tb-stage-tools', connector: 'fb-tb-connector', endNode: 'fb-tb-end-node', field: 'fb-tb-field', area: 'fb-tb-area', check: 'fb-tb-check', invalid: 'fb-tb-invalid', grid: 'fb-tb-grid',
          projectStrip: 'fb-tb-project-strip', projectMeta: 'fb-tb-project-meta', projectAvatar: 'fb-tb-project-avatar', projectIdentity: 'fb-tb-project-identity',
          projectName: 'fb-tb-project-name', projectState: 'fb-tb-project-state', projectActions: 'fb-tb-project-actions', projectMore: 'fb-tb-project-more',
          projectMenu: 'fb-tb-project-menu', menuItem: 'fb-tb-menu-item', projectPicker: 'fb-tb-project-picker', projectOptions: 'fb-tb-project-options',
          projectOption: 'fb-tb-project-option', projectIcon: 'fb-tb-project-icon', projectRename: 'fb-tb-project-rename', projectLine: 'fb-tb-project-line', projectLineName: 'fb-tb-project-line-name',
          archivedBanner: 'fb-tb-archived-banner', archivedText: 'fb-tb-archived-text', unarchiveForm: 'fb-tb-unarchive-form', archivedDanger: 'fb-tb-archived-danger',
          briefForm: 'fb-tb-brief-form', briefField: 'fb-tb-brief-field', briefArea: 'fb-tb-brief-area',
          tileWrap: 'fb-tb-tile-wrap', branch: 'fb-tb-branch', tileArchived: 'fb-tb-tile-archived',
          sessionSlot: 'fb-tb-session-slot', backLabel: 'fb-tb-back-label',
          archivedSection: 'fb-tb-archived-projects', archivedToggle: 'fb-tb-archived-toggle', archivedTiles: 'fb-tb-archived-tiles', archiveHead: 'fb-tb-archive-head', projectHeader: 'fb-tb-project-header',
          watchCard: 'fb-tb-watch-card', watchTop: 'fb-tb-watch-top', watchTitleRow: 'fb-tb-watch-title-row', watchLine: 'fb-tb-watch-line', watchSub: 'fb-tb-watch-sub', watchPending: 'fb-tb-watch-pending',
          watchActions: 'fb-tb-watch-actions', watchChip: 'fb-tb-watch-chip', watchMuted: 'fb-tb-watch-muted', watchPanelWrap: 'fb-tb-watch-panel-wrap',
          watchPanel: 'fb-tb-watch-panel', watchPanelTop: 'fb-tb-watch-panel-top', watchPanelTitle: 'fb-tb-watch-panel-title', watchPanelSub: 'fb-tb-watch-panel-sub', watchPanelActions: 'fb-tb-watch-panel-actions',
          watchFields: 'fb-tb-watch-fields', watchField: 'fb-tb-watch-field', watchFieldWide: 'fb-tb-watch-field-wide', watchLabel: 'fb-tb-watch-label', watchValue: 'fb-tb-watch-value',
          watchChips: 'fb-tb-watch-chips', watchSourceChip: 'fb-tb-watch-source-chip', watchSourceOk: 'fb-tb-watch-source-ok', watchSourceBad: 'fb-tb-watch-source-bad',
          watchSourceHealth: 'fb-tb-watch-source-health', watchStopRow: 'fb-tb-watch-stop-row', watchStopTag: 'fb-tb-watch-stop-tag', watchStopMet: 'fb-tb-watch-stop-met', watchStopUnmet: 'fb-tb-watch-stop-unmet',
          watchSectionHead: 'fb-tb-watch-section-head', watchPill: 'fb-tb-watch-pill', watchRuns: 'fb-tb-watch-runs', watchRun: 'fb-tb-watch-run', watchRunTime: 'fb-tb-watch-run-time',
          watchRunOutcome: 'fb-tb-watch-run-outcome', watchRunNote: 'fb-tb-watch-run-note', watchRunExcerpt: 'fb-tb-watch-run-excerpt', watchRunMeta: 'fb-tb-watch-run-meta', watchRunLink: 'fb-tb-watch-run-link',
          watchEmpty: 'fb-tb-watch-empty', watchFoot: 'fb-tb-watch-foot',
        }),
      })

      const en = {
        title: 'Task board', open: 'Open task board',
        guideDescription: "Fishball's tasks, the sessions working on them and when they wake Fishball.",
        foreign: 'The task board belongs to Fishball.', unavailable: 'The task board is unavailable: Fishball is not running here.',
        memos: 'Memos', empty: 'Nothing yet.', statusSection: '{status} ({n})', showDetails: 'Show details',
        home: 'Home', projects: 'Projects', projectScope: 'Project + subprojects',
        needsYou: 'Needs you', runningZone: 'Running', question: 'Question', stepReviewOf: 'Review stage {stage}/{stages}: {step}', stageOf: 'Stage {stage}/{stages}', accept: 'Accept', acceptTask: 'Accept {title}', projectPath: 'Project path', earlierProjects: 'Earlier projects',
        tally1: '1 task · {open} unfinished', tallyN: '{n} tasks · {open} unfinished',
        showCompleted: 'Show completed ({n})', hideCompleted: 'Hide completed ({n})',
        deleteProject: 'Delete project', deleteTitle: 'Delete {path}?', projectsToDelete: 'Projects to delete', tasksToDrop: 'Tasks to drop',
        sessionsToStop: 'Sessions to stop and release', taskDestination: 'Task destination',
        projectDeleted: 'Project deleted: {title}.', projectDeletedUnstopped: 'Project deleted: {title}. These sessions could not be stopped or released and were only detached: {sessions}. A notice is queued for Fishball.', projectChanged: 'Not done: this project changed meanwhile. Check it and try again.',
        // PS1 Project header, icons, lifecycle and Home archived list.
        projectSession: 'Project session', openProjectSession: 'Open Project session', openProjectSessionOf: 'Open Project session: {name}',
        backTo: 'Back to {name}', mainSession: 'Main session',
        changeProjectIcon: 'Change Project icon (current: {icon})', projectIconPicker: 'Project icon', projectIconOption: '{name} icon',
        enterStarting: '{name}’s Project session is starting. Open it again once it is ready.', enterStartFailed: '{name}’s Project session has not started. Retry start, then open it.', enterStartFailedReason: '{name}’s Project session has not started (reason: {code}). Retry start, then open it.',
        enterUnavailable: 'Not done: {name} has no Project session to open.',
        'projectIcon.folder': 'Folder', 'projectIcon.flag': 'Flag', 'projectIcon.rocket': 'Rocket', 'projectIcon.book': 'Book', 'projectIcon.wrench': 'Wrench', 'projectIcon.flask': 'Flask', 'projectIcon.drawn': 'Self-drawn',
        projectStartError: 'Reason: {code}.',
        'projectState.starting': 'Starting', 'projectState.active': 'Active', 'projectState.start-failed': 'Start failed', 'projectState.running': 'Running', 'projectState.idle': 'Idle', 'projectState.archived': 'Archived', 'projectState.unavailable': 'Unavailable',
        archiveProject: 'Archive project', archiveTitle: 'Archive project “{name}”?',
        'archiveOpen.projects': 'Not archived: it has sub-Projects that are not archived ({count}). Archive them first.', 'archiveOpen.tasks': 'Not archived: it has open tasks ({count}). Finish, drop or move them first.', 'archiveOpen.running': 'Not archived: its Project session is still working. Try again once it is idle.',
        archivedBanner: 'This Project is archived.', unarchiveProject: 'Unarchive project', unarchiveLabel: 'Optional instruction', unarchivePlaceholder: 'Optional instruction for the resumed session',
        renameProject: 'Rename project', renameProjectOf: 'Rename project: {name}', projectName: 'Project name',
        moreProjectActions: 'More project actions', retry: 'Retry', retryStart: 'Retry start', startWithBrief: 'Start with brief',
        briefGoal: 'Goal', briefCriteria: 'Acceptance criteria', briefBackground: 'Background', start: 'Start',
        openProjectUnavailable: 'Not done: this Project session is not available right now.', archivedCount: 'Archived ({n})',
        showMore: 'Show more', showLess: 'Show less', settings: 'Settings', boardSettings: 'Task board settings',
        reportLabel: 'Latest report',
        'status.in_progress': 'In progress', 'status.blocked': 'Blocked', 'status.awaiting_review': 'Awaiting review', 'status.watching': 'Watching', 'status.fired': 'Fired', 'status.done': 'Done', 'status.dropped': 'Dropped',
        // A watching task's card: its badge and what it watches for (the hook's title), armed or fired.
        watchBadge: 'Watch', watchNext: '{title} · next {time}', watchFired: 'Fired {time} · {title}', watchUnarmed: 'No armed watch',
        // Scheduled Watch checks (docs/design/watch-redesign): state chips, card lines, read-only detail and legacy conversion.
        watchDetails: 'Details', watchHideDetails: 'Hide details', watchPause: 'Pause', watchResume: 'Resume', watchStopped: 'Watch stopped',
        watchPausedDone: 'Watch paused.', watchResumedDone: 'Watch resumed.', watchEdit: 'Ask Fishball to edit', watchConvert: 'Convert in chat',
        'watchStatus.active': 'Active', 'watchStatus.paused': 'Paused', 'watchStatus.stopped': 'Stopped', 'watchStatus.legacy': 'Legacy', 'watchStatus.starting': 'Starting', 'watchStatus.error': 'Error',
        watchNextAt: 'next {time}', watchPausedSuffix: 'paused', watchStoppedSuffix: 'stopped', watchStoppedReason: 'stopped — {reason}', watchErrorSuffix: 'failed',
        watchLastCheck: 'Last check {time} · {result}', watchNoChecksYet: 'No checks yet',
        watchDeliveryHeld: 'Reply found — delivery held', watchStopPending: 'Stop pending',
        'watchResult.none': 'no reply', 'watchResult.found': 'reply found', 'watchResult.error': 'failed', 'watchResult.duplicate': 'duplicate',
        'watchReason.created': 'created', 'watchReason.owner': 'paused by owner', 'watchReason.reply_received': 'reply received', 'watchReason.task_closed': 'related task closed', 'watchReason.date_reached': 'date reached', 'watchReason.dropped': 'dropped by owner', 'watchReason.schedule_lost': 'schedule lost', 'watchReason.schedule_create_failed': 'schedule could not be created',
        watchLegacyLine: 'Old hook · {kind} · {state}', watchLegacyKeep: 'Legacy watches keep their old trigger until converted',
        'watchHookKind.timer': 'timer', 'watchHookKind.time': 'time', 'watchHookKind.taskDone': 'taskDone', 'watchHookKind.poll': 'poll',
        'watchHookState.armed': 'armed by its task session', 'watchHookState.fired': 'fired {time}', 'watchHookState.none': 'no armed watch',
        watchPanelAria: 'Watch details', watchLegacyPanelAria: 'Legacy Watch details', watchEveryRunNewSession: 'Each run is a new session',
        watchReadOnlyFoot: 'Read-only display · fields are edited in chat with Fishball', watchSilentFoot: 'Checks with no reply post nothing in chat',
        'watchDetail.starting': 'Starting — setting up the schedule', 'watchDetail.active': 'Active — fresh session at each scheduled time', 'watchDetail.paused': 'Paused by you — no checks run', 'watchDetail.stopped': 'Stopped — {reason}', 'watchDetail.error': 'Error — schedule unavailable', 'watchDetail.dropped': 'Dropped — schedule stopped',
        watchSchedule: 'Schedule', watchNextCheck: 'Next check: {time}', watchAfterResume: 'Next check: after Resume', watchStopWhen: 'Stop when', watchStopAny: 'any one is met', watchDetailStoppedNoReason: 'Stopped',
        watchWaitFor: 'Wait for', watchWhereToLook: 'Where to look', watchReplyCriteria: 'What counts as a reply', watchYourNote: 'Your note',
        watchConnectedSources: 'Connected sources', watchRecentChecks: 'Recent checks', watchNone: '—',
        'watchStop.reply_received': 'A reply is found', 'watchStop.task_closed': 'Related task closes', 'watchStop.date_reached': 'After {detail} (local date)', 'watchStop.date_reachedNoDetail': 'Stop date reached',
        'watchSource.available': 'Available', 'watchSource.unavailable': 'Unavailable', 'watchSource.unclassified': 'Unclassified', 'watchSource.missing': 'Missing', watchSourceSelected: 'selected', watchNoSources: 'No sources listed',
        'watchOutcome.none': 'No reply', 'watchOutcome.found': 'Reply found', 'watchOutcome.error': 'Failed', 'watchOutcome.duplicate': 'Duplicate', watchFailureFallback: 'Check failed',
        watchLegacySubtitle: 'Legacy watch — keeps its old trigger until converted', watchOldTrigger: 'Old trigger',
        watchLegacyWhyLabel: 'Why conversion is manual', watchLegacyWhy: 'The old hook has no check frequency, full instruction, reply criteria or stop condition. Fishball will ask for the missing fields.',
        watchLegacyStaysLabel: 'What stays on conversion', watchLegacyStays: 'This task, its Project, note, title and dependencies stay. The old hook stops and a scheduled Watch starts after you confirm the complete instruction in chat.',
        loading: 'Loading…', lost: 'The board cannot be reached right now; retrying.', closed: 'The board cannot be reached. Reopen this tab to try again.',
        changed: 'Not done: this task changed meanwhile. Check it and try again.',
        reviewStatusChanged: 'Not done: the task is now {status}.', reviewReplaced: 'Not done: a newer review was filed.',
        reviewSessionBusy: 'Not done: session {session} is {state}.',
        staleCleanup: 'The task’s sessions were already detached; some may still be running.',
        startNotDone: 'Not done: the Project session could not start ({code}). Try again.',
        refused: 'Refused ({code}). {hint}', failed: 'Not done: the board could not be written. Try again.',
        // The summary.
        openByStatus: 'Open tasks by status',
        // The emptied board's next steps.
        nextSteps: 'Next steps', 'next.loading': 'Generating suggestions…', 'next.none': 'No suggestions', 'next.failed': 'Couldn’t generate suggestions', memoSource: 'Memo',
        // A card.
        quoteTask: 'Quote {title} in Fishball chat', quoteLabel: 'Task', quoteProjectLabel: 'Project', quotedTip: 'Quoted',
        quoteRefused: "Can't add a quote to this composer right now.",
        openTaskUnavailable: 'Not done: this task session is not available right now.',
        draftLeftScope: "Not saved: this procedure's Project moved out of this board, so the open draft was closed.",
        running1: '1 session running', runningN: '{n} sessions running',
        'leadFailure.start': 'The task session could not start ({code}). Its manager can start it again.',
        'leadFailure.give-up': 'The task session gave the task up: {reason}. Its manager decides what happens next.',
        'leadFailure.unhandled': 'The task session was reminded {n} times without any progress and is not reminded any more. Its manager decides what happens next.',
        'leadFailure.turn': 'The task session’s last turn ended with an error{code}. Message it in the task’s view to retry; if it fails again, check the task session model in Settings.',
        sessionsOf: 'Sessions attached to {title}', untitledSession: 'Untitled session',
        'session.running': 'running', 'session.waiting': 'waiting for you', 'session.idle': 'idle', 'session.unknown': 'unknown', unassigned: 'Unassigned sessions',
        'wake.due': 'Wakes Fishball', 'wake.next': 'Next check {time}', 'wake.waiting': 'Waiting for the next opportunity', 'wake.answer': 'Waiting for your answer',
        'wake.unknown': 'State unknown', 'wake.waiting-for-owner': 'Waiting for you', 'wake.paused': 'Paused by your Stop',
        // The owner's Drop, Approve and Reopen.
        cancel: 'Cancel',
        dropTask: 'Drop task', dropConfirm: 'Drop this task? Its sessions are stopped and handed back to you. It keeps its history.', confirmDrop: 'Drop',
        dropped: 'Task dropped.', droppedUnstopped: 'Task dropped. These sessions could not be stopped and were only detached: {sessions}. A notice is queued for Fishball.',
        reopenTask: 'Reopen task', reopenPlaceholder: 'Why reopen / how to continue (required)', confirmReopen: 'Reopen', reopened: 'Task reopened.',
        reopenStillRunning: 'Not reopened: what this task’s session was doing before it was closed has not ended yet. Try again in a while. If it never ends, restart DSH.',
        approve: 'Approve', approveTask: 'Approve {title}', approved: 'Approved: {title}.', sendBack: 'Send back',
        reviewUnavailable: 'Not done: session {session} could not be reached. Try again once it is available.',
        approvedUnstopped: 'Approved: {title}. These sessions could not be stopped and were only detached: {sessions}. A notice is queued for Fishball.',
        // Procedures.
        procedures: 'Procedures', globalProcedures: 'Global procedures', global: 'Global', newProcedure: 'New procedure', editProcedure: 'Edit procedure',
        procedureName: 'Name', stepName: 'Step name', instruction: 'Instruction', autoJudge: 'Auto-judge instructions', ownerReview: 'Owner review', parallel: 'Parallel',
        addStage: 'Add stage', addStep: 'Add parallel step', moveUp: 'Move up', moveDown: 'Move down', removeStage: 'Remove stage', removeStep: 'Remove step',
        save: 'Save', back: 'Back', deleteProcedure: 'Delete procedure', deleteNamed: 'Delete {name}?', tasksUsing: 'Tasks using it', proceduresToDelete: 'Procedures to delete',
        procedure: 'Procedure', noSession: 'No session', stages1: '1 stage', stagesN: '{n} stages',
        procedureSaved: 'Saved: {title}.', procedureDeleted: 'Deleted: {title}.',
        'step.pending': 'Pending', 'step.skipped': 'Skipped',
        'wake.next-step': 'Needs a session',
        // Settings.
        updaterModel: 'Auto-update model', updaterOff: 'Off (no automatic updates)',
        updaterPrivacy: 'Used to update procedure steps that have auto-judge instructions.',
        modelsFailed: 'Could not load the models. Try again later.', settingSaved: 'Setting saved.',
        paused: 'Paused by your Stop: tasks do not wake Fishball until you send it a message or resume.', resume: 'Resume',
      }
      const zh = {
        title: '任务板', open: '打开任务板',
        guideDescription: 'Fishball 的任务、在做这些任务的会话，以及它们何时唤醒 Fishball。',
        foreign: '任务板属于 Fishball。', unavailable: '任务板不可用：此处没有运行 Fishball。',
        memos: '备忘', empty: '还没有内容。', statusSection: '{status}（{n}）', showDetails: '显示详情',
        home: '首页', projects: '项目', projectScope: '项目及子项目',
        needsYou: '需要你处理', runningZone: '运行中', question: '问题', stepReviewOf: '复核第 {stage}/{stages} 阶段：{step}', stageOf: '第 {stage}/{stages} 阶段', accept: '接受', acceptTask: '接受 {title}', projectPath: '项目路径', earlierProjects: '上层项目',
        tally1: '1 项任务 · {open} 项未完成', tallyN: '{n} 项任务 · {open} 项未完成',
        showCompleted: '显示已完成（{n}）', hideCompleted: '隐藏已完成（{n}）',
        deleteProject: '删除项目', deleteTitle: '删除 {path}？', projectsToDelete: '要删除的项目', tasksToDrop: '要放弃的任务',
        sessionsToStop: '要停止并交还的会话', taskDestination: '任务去向',
        projectDeleted: '项目已删除：{title}。', projectDeletedUnstopped: '项目已删除：{title}。以下会话无法停止或交还，仅已解除关联：{sessions}。给 Fishball 的通知已排队。', projectChanged: '未完成：此项目已发生变化。请核对后重试。',
        projectSession: '项目会话', openProjectSession: '打开项目会话', openProjectSessionOf: '打开项目会话：{name}',
        backTo: '返回{name}', mainSession: '主会话',
        changeProjectIcon: '更改项目图标（当前：{icon}）', projectIconPicker: '项目图标', projectIconOption: '{name}图标',
        enterStarting: '{name} 的项目会话正在启动，请稍候再进入。', enterStartFailed: '{name} 的项目会话尚未启动，请重试启动后再进入。', enterStartFailedReason: '{name} 的项目会话尚未启动（原因：{code}），请重试启动后再进入。',
        enterUnavailable: '未完成：{name} 没有可打开的项目会话。',
        'projectIcon.folder': '文件夹', 'projectIcon.flag': '旗帜', 'projectIcon.rocket': '火箭', 'projectIcon.book': '书本', 'projectIcon.wrench': '扳手', 'projectIcon.flask': '烧瓶', 'projectIcon.drawn': '自绘',
        projectStartError: '原因：{code}。',
        'projectState.starting': '启动中', 'projectState.active': '活跃', 'projectState.start-failed': '启动失败', 'projectState.running': '运行中', 'projectState.idle': '空闲', 'projectState.archived': '已归档', 'projectState.unavailable': '不可用',
        archiveProject: '归档项目', archiveTitle: '归档项目“{name}”？',
        'archiveOpen.projects': '未归档：还有 {count} 个子项目未归档，请先归档它们。', 'archiveOpen.tasks': '未归档：还有 {count} 个未结束的任务，请先完成、放弃或移走它们。', 'archiveOpen.running': '未归档：项目会话仍在工作，请等它空闲后再试。',
        archivedBanner: '此项目已归档。', unarchiveProject: '取消归档项目', unarchiveLabel: '可选指示', unarchivePlaceholder: '给恢复会话的可选指示',
        renameProject: '重命名项目', renameProjectOf: '重命名项目：{name}', projectName: '项目名称',
        moreProjectActions: '更多项目操作', retry: '重试', retryStart: '重试启动', startWithBrief: '用简报启动',
        briefGoal: '目标', briefCriteria: '验收标准', briefBackground: '背景', start: '启动',
        openProjectUnavailable: '未完成：该项目会话当前不可用。', archivedCount: '已归档（{n}）',
        showMore: '展开', showLess: '收起', settings: '设置', boardSettings: '任务板设置',
        reportLabel: '最新报告',
        'status.in_progress': '进行中', 'status.blocked': '受阻', 'status.awaiting_review': '待复核', 'status.watching': '观察中', 'status.fired': '已触发', 'status.done': '已完成', 'status.dropped': '已放弃',
        watchBadge: '观察', watchNext: '{title} · 下次 {time}', watchFired: '{time} 已触发 · {title}', watchUnarmed: '没有已布置的观察',
        watchDetails: '详情', watchHideDetails: '隐藏详情', watchPause: '暂停', watchResume: '恢复', watchStopped: '观察已停止',
        watchPausedDone: '观察已暂停。', watchResumedDone: '观察已恢复。', watchEdit: '请 Fishball 修改', watchConvert: '在对话中转换',
        'watchStatus.active': '活跃', 'watchStatus.paused': '已暂停', 'watchStatus.stopped': '已停止', 'watchStatus.legacy': '旧版', 'watchStatus.starting': '启动中', 'watchStatus.error': '出错',
        watchNextAt: '下次 {time}', watchPausedSuffix: '已暂停', watchStoppedSuffix: '已停止', watchStoppedReason: '已停止 — {reason}', watchErrorSuffix: '失败',
        watchLastCheck: '上次检查 {time} · {result}', watchNoChecksYet: '尚未检查',
        watchDeliveryHeld: '找到回复 — 发送暂缓', watchStopPending: '停止待完成',
        'watchResult.none': '无回复', 'watchResult.found': '找到回复', 'watchResult.error': '失败', 'watchResult.duplicate': '重复',
        'watchReason.created': '已创建', 'watchReason.owner': '由你暂停', 'watchReason.reply_received': '收到回复', 'watchReason.task_closed': '相关任务已关闭', 'watchReason.date_reached': '已到停止日期', 'watchReason.dropped': '已由你放弃', 'watchReason.schedule_lost': '计划丢失', 'watchReason.schedule_create_failed': '无法创建计划',
        watchLegacyLine: '旧触发器 · {kind} · {state}', watchLegacyKeep: '旧版观察在转换前保留原触发器',
        'watchHookKind.timer': 'timer', 'watchHookKind.time': 'time', 'watchHookKind.taskDone': 'taskDone', 'watchHookKind.poll': 'poll',
        'watchHookState.armed': '由任务会话布置', 'watchHookState.fired': '已于 {time} 触发', 'watchHookState.none': '未布置观察',
        watchPanelAria: '观察详情', watchLegacyPanelAria: '旧版观察详情', watchEveryRunNewSession: '每次运行都是新会话',
        watchReadOnlyFoot: '只读展示 · 字段请在对话中让 Fishball 修改', watchSilentFoot: '无回复的检查不会在对话中发消息',
        'watchDetail.starting': '启动中 — 正在设置计划', 'watchDetail.active': '活跃 — 按计划时间启动全新会话', 'watchDetail.paused': '已由你暂停 — 不会运行检查', 'watchDetail.stopped': '已停止 — {reason}', 'watchDetail.error': '出错 — 计划不可用', 'watchDetail.dropped': '已放弃 — 计划已停止',
        watchSchedule: '计划', watchNextCheck: '下次检查：{time}', watchAfterResume: '下次检查：恢复后', watchStopWhen: '满足任一条件时停止', watchStopAny: '满足任一即可', watchDetailStoppedNoReason: '已停止',
        watchWaitFor: '等待', watchWhereToLook: '在哪里查找', watchReplyCriteria: '什么算回复', watchYourNote: '你的备注',
        watchConnectedSources: '已连接来源', watchRecentChecks: '最近检查', watchNone: '—',
        'watchStop.reply_received': '找到回复', 'watchStop.task_closed': '相关任务关闭', 'watchStop.date_reached': '{detail} 之后（本地日期）', 'watchStop.date_reachedNoDetail': '已到停止日期',
        'watchSource.available': '可用', 'watchSource.unavailable': '不可用', 'watchSource.unclassified': '未分类', 'watchSource.missing': '缺失', watchSourceSelected: '已选择', watchNoSources: '未列出任何来源',
        'watchOutcome.none': '无回复', 'watchOutcome.found': '找到回复', 'watchOutcome.error': '失败', 'watchOutcome.duplicate': '重复', watchFailureFallback: '检查失败',
        watchLegacySubtitle: '旧版观察 — 转换前保留原触发器', watchOldTrigger: '原触发器',
        watchLegacyWhyLabel: '为什么需要手动转换', watchLegacyWhy: '原触发器没有检查频率、完整指令、回复标准或停止条件。Fishball 会询问缺失的字段。',
        watchLegacyStaysLabel: '转换时保留什么', watchLegacyStays: '此任务、其项目、备注、标题和依赖关系保持不变。确认完整指令后，旧触发器停止并开始按计划观察。',
        loading: '正在载入…', lost: '暂时无法连接任务板，正在重试。', closed: '无法连接任务板。请重新打开此标签页重试。',
        changed: '未完成：此任务已发生变化。请核对后重试。',
        reviewStatusChanged: '未完成：任务现在是{status}。', reviewReplaced: '未完成：已有更新的复核请求。',
        reviewSessionBusy: '未完成：会话 {session} {state}。',
        staleCleanup: '任务的关联会话已解除关联；部分会话可能仍在运行。',
        startNotDone: '未完成：项目会话无法启动（{code}），请重试。',
        refused: '被拒绝（{code}）。{hint}', failed: '未完成：无法写入任务板，请重试。',
        openByStatus: '按状态统计的未结束任务',
        nextSteps: '下一步', 'next.loading': '正在生成建议…', 'next.none': '暂无建议', 'next.failed': '建议生成失败', memoSource: '备忘',
        quoteTask: '在 Fishball 对话中引用 {title}', quoteLabel: '任务', quoteProjectLabel: '项目', quotedTip: '已引用',
        quoteRefused: '现在无法向此输入框添加引用。',
        openTaskUnavailable: '未完成：该任务会话当前不可用。',
        draftLeftScope: '未保存：该流程所属的项目已移出此看板，打开的草稿已关闭。',
        running1: '1 个会话运行中', runningN: '{n} 个会话运行中',
        'leadFailure.start': '任务会话未能启动（{code}）。可由它的经理重新启动。',
        'leadFailure.give-up': '任务会话已放弃这个任务：{reason}。由它的经理决定下一步。',
        'leadFailure.unhandled': '已提醒任务会话 {n} 次，仍没有进展，不再提醒。由它的经理决定下一步。',
        'leadFailure.turn': '任务会话的上一轮以错误结束{code}。在任务视图里给它发消息即可重试；如果仍然失败，请检查设置里的任务会话模型。',
        sessionsOf: '{title} 的关联会话', untitledSession: '无标题会话',
        'session.running': '运行中', 'session.waiting': '等待你处理', 'session.idle': '空闲', 'session.unknown': '未知', unassigned: '未分配的会话',
        'wake.due': '唤醒 Fishball', 'wake.next': '下次检查 {time}', 'wake.waiting': '等待下一次时机', 'wake.answer': '等待你回答',
        'wake.unknown': '状态未知', 'wake.waiting-for-owner': '等待你处理', 'wake.paused': '已因你的停止而暂停',
        cancel: '取消',
        dropTask: '放弃任务', dropConfirm: '放弃此任务？它的会话会被停止并交还给你。任务记录会保留。', confirmDrop: '放弃',
        dropped: '任务已放弃。', droppedUnstopped: '任务已放弃。以下会话无法停止，仅已解除关联：{sessions}。给 Fishball 的通知已排队。',
        reopenTask: '重新打开任务', reopenPlaceholder: '为什么重新打开 / 如何继续（必填）', confirmReopen: '重新打开', reopened: '任务已重新打开。',
        reopenStillRunning: '没有重新打开：这个任务的会话在关闭前正在做的事还没有结束。请过一会儿再试；如果一直不结束，请重启 DSH。',
        approve: '批准', approveTask: '批准 {title}', approved: '已批准：{title}。', sendBack: '退回',
        reviewUnavailable: '未完成：无法连接会话 {session}。请在它可用后重试。',
        approvedUnstopped: '已批准：{title}。以下会话无法停止，仅已解除关联：{sessions}。给 Fishball 的通知已排队。',
        procedures: '流程', globalProcedures: '全局流程', global: '全局', newProcedure: '新建流程', editProcedure: '编辑流程',
        procedureName: '名称', stepName: '步骤名称', instruction: '说明', autoJudge: '自动判断说明', ownerReview: '由你复核', parallel: '并行',
        addStage: '添加阶段', addStep: '添加并行步骤', moveUp: '上移', moveDown: '下移', removeStage: '移除阶段', removeStep: '移除步骤',
        save: '保存', back: '返回', deleteProcedure: '删除流程', deleteNamed: '删除 {name}？', tasksUsing: '使用它的任务', proceduresToDelete: '要删除的流程',
        procedure: '流程', noSession: '无会话', stages1: '1 个阶段', stagesN: '{n} 个阶段',
        procedureSaved: '已保存：{title}。', procedureDeleted: '已删除：{title}。',
        'step.pending': '待开始', 'step.skipped': '已跳过',
        'wake.next-step': '需要会话',
        updaterModel: '自动更新模型', updaterOff: '关闭（不自动更新）',
        updaterPrivacy: '用于更新带自动判断说明的流程步骤。',
        modelsFailed: '无法载入模型列表，请稍后重试。', settingSaved: '设置已保存。',
        paused: '已因你的停止而暂停：在你给 Fishball 发消息或恢复之前，任务不会唤醒它。', resume: '恢复',
      }
      return { BOARD, en, zh, S: BOARD.css, HOOK: BOARD.hook }
    }
    return { part }
  },
})
