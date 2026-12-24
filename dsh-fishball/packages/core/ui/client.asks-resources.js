/**
 * The ask deck's resources (docs/design/question-card-redesign, v9, approved 2026-12-10): every
 * constant, layout and motion value, and the copy. A part of client.asks.js; each later part reads
 * them from the kit. Values marked "mockup" are copied from mockup-v9.html, the approved design.
 */
window.__ModuleLoader__.load({
  id: 'fishball-ui',
  chunk: 'client.asks-resources.js',
  factory() {
    function part() {
      const ASKS_UI = Object.freeze({
        // Entry keys are JSON arrays; the empty string cannot be a card.
        home: '', skipIndex: null,
        locale: 'fishball-asks',
        // The words DSH's MarkdownText needs for its code-block toolbar and footnotes: its `labels` prop is required
        // (a fenced code block reads labels.code, footnotes labels.footnotes; without them the render throws and DSH's
        // dock drops the deck). DSH's common dictionary (dsh-client-locale) owns these keys, as DSH's own callers and
        // fishball-page MESSAGE.labels read them.
        markdown: Object.freeze({
          locale: 'common', copy: 'copy', copied: 'copied', code: 'codeBlock.title', wrap: 'codeBlock.wrap', unwrap: 'codeBlock.unwrap', footnotes: 'markdown.footnotes',
        }),
        // The closed pile: DSH's session-scoped dock above the composer, before DSH's own docks there
        // (todo 0, goal 10, queue 20, both SDKs).
        dock: Object.freeze({ slot: 'conversation.input.dock', id: 'fishball-asks', order: -10 }),
        // The open deck draws in the same dock, its window lying over the conversation above it; DSH's own
        // composer stays visible below it as the one input (the owner, 2026-12-11).
        // An amenity may contribute its own decision row through this child slot.
        rowSlot: 'fishball.waiting.row',
        // The projected question source of Task Board reviews (fishball-taskboard src/panels.js REVIEW_SOURCE):
        // a review is a question card like any other (the owner, 2026-12-11), only its tag says Review.
        reviewSource: 'fishball-taskboard:review',
        // The conversation's scroll body (dsh-client-ui-conversation): the window reaches from its top
        // edge (the page header's bottom) down to the composer seat (v5 ①).
        scrollBody: '[data-conversation-scroll]',
        // Core's card vocabulary, restated (fishball-ui imports nothing of core, Q-G2).
        openState: 'open',
        questionKind: 'question',
        approveFlag: 'approve',
        // Q10 viewer scope vocabulary (core question-shape.js viewerScopeOf): main sees all cards, a Project
        // conversation sees its own Project and descendant Projects, a task conversation has no deck.
        viewerScope: Object.freeze({
          kind: 'kind', all: 'all', subtree: 'subtree', none: 'none', projectId: 'projectId', projectIds: 'projectIds',
          role: 'role', roleMain: 'main', roleProject: 'project', roleTask: 'task',
          // Optional Project scope metadata on the global asks frame (Q10): `projects` entries carry id,
          // parent_project_id and projectSessionId; `viewers` maps a viewing session id to its scope;
          // `projectSessions` maps a Project session id to its Project id. The client never guesses a Project
          // from cards alone; core/board wiring must supply the mapping.
          frame: Object.freeze({ viewers: 'viewers', projects: 'projects', projectSessions: 'projectSessions', scope: 'scope' }),
          field: Object.freeze({ id: 'id', sessionId: 'sessionId', projectSessionId: 'projectSessionId', projectId: 'projectId', projectIds: 'projectIds', parentProjectId: 'parent_project_id' }),
          // PS1-WORKER (owner, 2026-12-20): each `projects` entry also carries its display name and icon id, its session's
          // start status and whether DSH archived that session (core ASK_FRAME), so a card names its Project by name and
          // icon and offers to open its Project session only when that session is active and not archived.
          project: Object.freeze({ name: 'name', icon: 'icon', status: 'projectSessionStatus', archived: 'archived', active: 'active' }),
        }),
        // The Fishball page's view service (fishball-page PAGE.service): it opens a verified Project session
        // (openProjectSession), knows the live Project records the board synced (projectRecord) and draws a Project's
        // icon (projectIcon: self-drawn and coloured ones included), so the deck neither restates the icon set nor opens
        // a session itself.
        pageView: 'fishballPageView',
        // Core's two general answer rules (QUESTION_CARD.choiceRequiredFlag / needsNoteFlag): a question whose answer
        // must pick an option (text alone is held back), an option that is sent only with text beside it.
        choiceRequiredFlag: 'choiceRequired',
        needsNoteFlag: 'needsNote',
        // The answer field core requires on an approving answer: the owner clicked that option (QUESTION_CARD.clickedFlag).
        clickedFlag: 'clicked',
        /**
         * The invisible mark a single-choice pick puts in DSH's composer (the owner, 2026-12-15: 「单选选项会给消息框注入一个
         * 不可见 0 宽字符，通过这个字符来判断选项，只要这个字符在就生效」), core QUESTION_CARD.composerMark restated. It makes the
         * draft non-blank, so DSH's own Send button takes an answer that is only a choice; while it is in the draft the
         * option stays selected, and deleting it clears the selection. Only an option that needs no note puts it there
         * (the owner's second ruling, 2026-12-15: accepting is a bare choice, rejecting needs text): a needsNote option
         * (a review's Send back, an approval's rejection) is selected without it, so DSH's Send stays off until text is
         * typed, and on a choiceRequired question any send without it is that rejection (client.asks-model.js rejectionOf). U+2060 WORD JOINER, not U+200B: DSH's editor
         * (Lexical) uses U+200B as its IME composition sentinel on Chromium and strips a trailing one when a composition
         * ends, which would drop or fake a selection. JS trim() keeps it, as DSH's blank check does. Every answer and
         * every send to the chat is built from the draft without it (client.asks-model.js plainOf).
         */
        choiceMark: '\u2060',
        // Why a send is held back (client.asks-model.js heldOf): the card says so, the draft stays.
        held: Object.freeze({ blank: 'blank', choice: 'choice', note: 'note' }),
        // A notice question's mark (core QUESTION_CARD.notice.flag): a question with no options; only Skip shows.
        noticeFlag: 'notice',
        // A given-back answer's refusal reason (core QUESTION_CARD.refusedReason).
        refusedReason: 'reason',
        // The request a question's approve option authorises (core QUESTION_CARD.requestField).
        requestField: 'request',
        /**
         * An approval card's request (contracts/ask-card.d.ts ApprovalCardRequest): the part marks, when an argument is cut
         * (PLAN §5: more than `lines` lines, else more than `chars` code points), and why Allow is not offered.
         */
        approval: Object.freeze({
          masked: 'masked', danger: 'danger', low: 'low', high: 'high',
          preview: Object.freeze({ lines: 3, headLines: 2, chars: 180, headChars: 120, tailChars: 60, unit: Object.freeze({ lines: 'lines', chars: 'chars' }) }),
          undelivered: 'rejection-undelivered',
          // How long a card is in front before Allow can be chosen, in ms.
          settleMs: 500,
          held: Object.freeze({ ended: 'ended', incomplete: 'incomplete', hidden: 'hidden', review: 'review' }),
        }),
        // Core's published answer route (ASK_ROUTE.answer, page-relative) and its body field: one POST per
        // captured answer, `{cards: [{cardId, answers: [{id, selected, custom?}]}]}`, one card, one question.
        answer: 'api/fishball/asks/answer',
        deckClose: 'api/fishball/asks/deck-close',
        submissionWords: 4,
        http: Object.freeze({ ok: 200, refusals: Object.freeze([400, 404, 409]) }),
        cardsField: 'cards',
        // The composer's attachments ride with the answer (the owner, 2026-12-11: answering a card is DSH's native
        // composer experience, images included): the body's field for them, in DSH's command-attachment wire shape
        // (SubmitAttachment), which DSH's conversation service (`conversation`) serializes from the draft's ids.
        attachmentsField: 'attachments',
        // Beside it, the conversation whose composer uploaded them, when that is not the card's own (core resolves them there).
        uploadSessionField: 'uploadSessionId',
        conversation: 'conversation',
        /**
         * Storage keys. sessionStorage: the deck's open state and order (together they say which card is expanded),
         * adopted returns. localStorage, per conversation like DSH's own composer draft (`dsh.conversation.<id>`, M2):
         * the card that conversation's composer draft is bound to and the other cards' kept drafts (M1, 2026-12-12).
         */
        storage: Object.freeze({
          open: 'fishball-asks:open', openValue: '1', order: 'fishball-asks:order', adopted: 'fishball-asks:returned',
          // Per viewing conversation (main or Project session) so one conversation's expanded card/order/returned drafts
          // never leak into another while both controllers live in one tab.
          openOf: (sessionId) => 'fishball-asks:open.' + sessionId,
          orderOf: (sessionId) => 'fishball-asks:order.' + sessionId,
          adoptedOf: (sessionId) => 'fishball-asks:returned.' + sessionId,
          draftsOf: (sessionId) => 'fishball-asks:drafts.' + sessionId,
          pendingOf: (sessionId) => 'fishball-asks:pending.' + sessionId,
          // How a stored draft's command chip token must be spelled (DSH's stored-draft check, draft.ts snapshotSchema).
          command: /^\/\S/u,
          // The appearances DSH's stored-draft check allows a reference chip (draft.ts referenceSchema).
          appearances: Object.freeze(['session', 'file', 'folder']),
        }),
        /**
         * DSH's native composer (dsh-client-ui-conversation InputBar, keymap.ts), read only to intercept a send
         * while a card is expanded (the owner, 2026-12-11: the user types into DSH's composer; a send then answers
         * the expanded card and is never a chat message). DSH offers no public send hook, so the deck listens on
         * the composer card in the capture phase, before DSH's editor (Lexical) and Send button see the event.
         * `card`/`editor`: InputBar's data attributes; `send`: how the primary action is found (R3-H1): by its place,
         * the last `button` of InputBar's control row (the composer card's last element child, after the editor),
         * which also carries `mark` (aria-busy). The mark alone is no identity: DSH's image previews in the composer
         * (ComposerAttachments) carry aria-busy too, and a click on one is never a send. The primary shows Stop instead
         * only while the draft is empty or DSH's composer is locked, and neither is taken as a send; `locked`/`lockedValue`: the editor's mark while DSH's composer is locked; `menuPick`: DSH's
         * candidate menu with a highlighted row (input-trigger MenuView), where Enter picks that row and does not
         * send; `composing`: the editor's IME mark, and `imeGraceMs` DSH's window after a composition ends in
         * which Safari's late closing Enter still belongs to the IME (keymap.ts). `history`: the undo and redo
         * gestures DSH's editor (Lexical's history: Mod+Z, Mod+Shift+Z, Ctrl+Y, and the beforeinput history types the
         * Edit menu sends), which the deck holds back where they would cross into another card's draft (M1).
         */
        composer: Object.freeze({
          card: '[data-composer-card]', paste: 'paste', clipboardOut: Object.freeze(['copy', 'cut']), plainText: 'text/plain', html: 'text/html', editor: '[data-composer-input]', send: Object.freeze({ button: 'button', mark: 'aria-busy', description: 'aria-description' }),
          locked: 'aria-disabled', lockedValue: 'true',
          menuPick: '[data-trigger-menu] [role="listbox"][aria-activedescendant]', composing: 'data-composer-composing', imeGraceMs: 10,
          enter: 'Enter', altGraph: 'AltGraph', keydown: 'keydown', click: 'click', pointerDown: 'pointerdown', pointerUp: 'pointerup', compositionEnd: 'compositionend',
          // Where Escape edits text (the deck never closes on it there); contenteditable is read from isContentEditable.
          editable: 'input,textarea,select,[role="textbox"],[role="combobox"]',
          escape: 'Escape', overlay: '[data-trigger-menu],[role="menu"],[role="listbox"],[role="dialog"][aria-modal="true"],dialog[open]',
          history: Object.freeze({ mergeMs: 1000, undoKey: 'z', redoKey: 'y', beforeInput: 'beforeinput', undoInput: 'historyUndo', redoInput: 'historyRedo' }),
        }),
        // DSH's composer submit phases (InputState.phase) in which DSH itself would take a send.
        inputPhase: Object.freeze({ plain: 'plain', claimed: 'claimed' }),
        /** How the composer text maps to options (v2 ④): a multi-select pick lists its labels with this separator. */
        choiceSeparator: ', ',
        // Image markers in a card's context (owner, 2026-12-10): `![caption](image:n)`, n counted from 1.
        // The same grammar core validates (QUESTION_IMAGE.reference): an image or a plain link, spaces allowed.
        imageMarker: /!?\[([^\]\n]*)\]\(\s*image:(\d+)\s*\)/g,
        imageBase: 1,
        /**
         * Card kinds (v3 ⑤): the tag word and the colour token of each. The owner, 2026-12-13: questions yellow,
         * notices blue; an approval is red, being high-risk (its options already carry the shield).
         */
        kinds: Object.freeze({ ask: 'ask', notice: 'notice', approval: 'approval', review: 'review' }),
        kindInk: Object.freeze({ ask: '--dsw-alias-state-warn-primary', notice: '--dsw-alias-state-business-primary', approval: '--dsw-alias-state-error-primary', review: '--dsw-alias-state-done-primary' }),
        timeLocale: Object.freeze({ en: 'en', zh: 'zh-CN' }),
        // Below this container width the deck uses its narrow layout (v4 ①, the mockup's 600px).
        narrowPx: 600,
        badgeMax: 99,
        // How an entry left the front: answered (its border flashes as it slides) or skipped (it only slides).
        exit: Object.freeze({ answer: 'answer', skip: 'skip' }),
        // The last answered card while its copy drops and the window waits to close (client.asks-deck.js).
        hidden: 'hidden',
        // The front card's scroll area, found again on a copy of it (the drop keeps its scroll position).
        scrollHook: 'data-fishball-deck-scroll',
        // The views' hook attributes (no styling, nothing the CSS reads: DECK_ATTR has those): what the
        // deck looks up again (the image viewer), and stable handles for the tests and the lab.
        hook: Object.freeze({
          pile: 'data-fishball-asks', stale: 'data-fishball-asks-stale', toggle: 'data-fishball-asks-toggle', pileCount: 'data-fishball-asks-count',
          deck: 'data-fishball-deck', queued: 'data-fishball-deck-queued', retry: 'data-fishball-deck-retry',
          card: 'data-fishball-deck-card', front: 'data-fishball-deck-front', context: 'data-fishball-deck-context', detail: 'data-fishball-deck-detail',
          option: 'data-fishball-deck-option', skip: 'data-fishball-deck-skip', viewer: 'data-fishball-deck-viewer',
          pickWarning: 'data-fishball-deck-pick-warning',
          // On the sheet while it slides open (its contents move inside it, client.asks-motion.js slideOpen).
          opening: 'data-fishball-deck-opening',
          refused: 'data-fishball-deck-refused',
          // Why an approval's or a review's send is held back: text with no option on a choiceRequired question, a needsNote option without text.
          choiceNeeded: 'data-fishball-deck-choice-needed', noteNeeded: 'data-fishball-deck-note-needed',
          // The chip naming a task's card's task (its value the task id).
          task: 'data-fishball-deck-task',
          // An approval card: its request's facts, the warning, one argument, the session's reason, why it cannot be allowed,
          // the marks in an argument, and the review of a long one. `rejects` is set on DSH's own Send button.
          approval: 'data-fishball-deck-approval', risk: 'data-fishball-deck-risk', field: 'data-fishball-deck-field', reason: 'data-fishball-deck-reason',
          approvalState: 'data-fishball-deck-approval-state', danger: 'data-fishball-deck-danger', masked: 'data-fishball-deck-masked', code: 'data-fishball-deck-code',
          expand: 'data-fishball-deck-expand', reviewed: 'data-fishball-deck-reviewed', rejects: 'data-fishball-deck-rejects',
          // The chip naming a Project-issued card's Project (its value the project id, an attribute only: the chip shows
          // the Project's name and icon). `projectOpen` marks the chip that is a button opening that Project's session.
          project: 'data-fishball-deck-project', projectOpen: 'data-fishball-deck-project-open',
        }),
        // Overflow beyond this many px is rounding, not "more above/below" (the fades at the card's edges).
        moreEpsilonPx: 2,
        // An IME confirms a candidate with an Enter whose keyCode is 229 (DSH keymap.ts's guard too).
        imeKeyCode: 229,
        icon: Object.freeze({ size: 16, shieldSize: 12, stroke: 1.6,
          // The Project chip's icon: a palette tile, or a bare glyph, inside the chip's 20px height.
          project: Object.freeze({ seat: 16, glyph: 12 }) }),
      })

      /**
       * The folder stack (mockup LAYOUT). step: how far each card behind rises above the one in front.
       * Paired (two tabs per row, v4 ①) only when two tabs of pairMinTab fit; then each card rises half
       * a step and its tab sits on the side opposite the one in front. inset/stagger: px per depth.
       */
      const LAYOUT = Object.freeze({
        step: 38, pairMinTab: 220, maxBack: Object.freeze({ pair: 4, single: 3 }),
        wide: Object.freeze({ side: 16, inset: 12, stagger: 22 }),
        narrow: Object.freeze({ side: 8, inset: 6, stagger: 12 }),
        side: Object.freeze({ left: 'left', right: 'right' }),
        // The fill of each card behind, as a share of the card colour mixed into the window's (v3 ⑥), by depth.
        backSurfacePercent: Object.freeze([82, 60, 40]),
        // The window's height cap (the owner, 2026-12-11: on a 4K or portrait screen a full-height deck is hard to
        // read): at most a comfortable reading height; a longer card scrolls inside it. The owner, 2026-12-12: the
        // card's maximum height was too low, raise it by 50% (720px × 1.5).
        maxSheetPx: 1080,
        // How many times in a row, within one task, the window measures again before the paint because its own last
        // measure changed the page's layout (client.asks-deck.js): it settles in one; the cap only stops a layout that
        // flips back and forth from looping (the observers then measure one task later, as before).
        settleMeasures: 3,
        /**
         * The expanded question card's frame runs on under DSH's composer (the owner, 2026-12-12: the composer reads
         * as part of the card): the card is this much wider than the composer card on each side, and the frame
         * closes this far below the composer card's bottom edge.
         */
        underFrame: Object.freeze({ outsetPx: 6 }),
        // Shared with the real pile, tab and the SVG path that grows between them.
        cardRadiusPx: 14, tabRadiusPx: 11, barRadiusPx: 12, miniRadiusPx: 5, edgePx: 1,
      })

      // The pick tooltip's two timings, and the two moments derived from them once for the CSS and the deck alike:
      // when its fade-out starts (`outAtMs`) and when it has gone (`visibleMs`).
      const TIP_TIMES = Object.freeze({ fadeMs: 200, holdMs: 1800 })
      const TIP = Object.freeze({ ...TIP_TIMES, outAtMs: TIP_TIMES.fadeMs + TIP_TIMES.holdMs, visibleMs: 2 * TIP_TIMES.fadeMs + TIP_TIMES.holdMs })
      /** Motion (mockup MOTION, v8 timings). Springs are damped oscillators. */
      const MOTION = Object.freeze({
        // Sleeve (question-card-wrap v3). All milestones are absolute offsets from the gesture.
        open: Object.freeze({ ms: 500, riseMs: 200, settleMs: 400, sleeveMs: 460, apexPx: 18, liftPx: 10,
          sealFromMs: 440, textMs: 70, tabFromMs: 200, tabMs: 250, contentFromMs: 60, contentMs: 260 }),
        close: Object.freeze({ ms: 380, sealMs: 40, sleeveFromMs: 20, slideMs: 170, contentFromMs: 180,
          contentMs: 300, tabMs: 220, textFromMs: 290 }),
        push: Object.freeze({ ms: 640, zeta: 0.58, hz: 2.7 }),
        cross: Object.freeze({ ms: 640, zeta: 0.86, hz: 2.4 }),
        enter: Object.freeze({ ms: 640, zeta: 0.84, hz: 2.1, dy: 26, fadeFor: 0.24, afterOut: 0.55 }),
        surface: Object.freeze({ ms: 420, zeta: 0.9, hz: 3.2, dy: 16, fadeFor: 0.12, afterOut: 0.5 }),
        pop: Object.freeze({ ms: 520, zeta: 0.45, hz: 3.2, dy: 14 }),
        /**
         * The answered card's border flash in green (the owner, 2026-12-11: 「卡片边框先轻微闪一下绿光；再用现有的切换标签动画，
         * 把这张问题卡片滑下去」; later the same day: the slide starts together with the flash, not after it).
         */
        // `peakAt`: the share of `ms` at which the ring is strongest, `peakPercent` of its colour (--fb-flash) mixed in then.
        flash: Object.freeze({ ms: 520, peakAt: 0.25, peakPercent: 45, ink: (percent) => 'color-mix(in srgb,var(--fb-flash) ' + percent + '%,transparent)' }),
        /**
         * The pick tooltip (the owner, 2026-12-11): it fades in, holds, then fades out, fade-in and fade-out
         * EXACTLY equal (one value, `fadeMs`, serves both). A second click on the same option overwrites the
         * typed text only while it is still visible: `fadeMs + holdMs + fadeMs` from the first click.
         */
        tip: TIP,
        slideOut: Object.freeze({ ms: 180, past: 48, fadeFrom: 0.6 }),
        dropChain: Object.freeze({ stagger: 45, minSteps: 2, targetAfter: 0.55 }),
        closeAfterLast: 220,
        // Below these a FLIP delta is rounding, not a move.
        epsilonPx: 0.5, epsilonScale: 0.002,
        // A sliding-out copy sits above the live layers; the one in front paints over the ones behind it.
        slideZ: 30,
        // rAF does not run in a background window, so a timer races it (mockup `tick`).
        tickMs: 20,
        reducedQuery: '(prefers-reduced-motion: reduce)',
        msPerSecond: 1000,
        // A motion change: a rotation (switch, answer, skip, send) that the window plays once.
        kind: Object.freeze({ rotate: 'rotate' }),
      })

      /** v9 ①: hovering a card behind lifts the WHOLE card (tab and body) this far, straight up. */
      const HOVER = Object.freeze({ ms: 180, lift: 6 })
      /**
       * A hovered option's highlight, laid over whatever background the option has (the owner, 2026-12-24): black in the
       * light theme, white in the dark one. At these strengths both move the card's lightness by about the same step (L* 7).
       * `darkTheme`: DSH's dark-palette hook (dsh-client-ui-theme sets it on body).
       */
      const OPTION_HOVER_LAYER = Object.freeze({ light: 'rgb(0 0 0 / .08)', dark: 'rgb(255 255 255 / .08)', darkTheme: 'body[data-ds-dark-theme]' })
      /** v9 ②: an image in a card is capped at this height (px), wide / narrow; the viewer shows it whole. */
      const IMAGE = Object.freeze({ maxH: Object.freeze({ wide: 260, narrow: 200 }) })

      // The pick tooltip's words, the owner's literal string in every language (2026-12-11).
      const PICK_CLEARS = '再次点击以覆盖已输入文本'
      const SKIP_CLEARS = 'click again to skip'
      // An approval card's title is the system's, by the tool asked for; core's own words on the card are not shown.
      const RUN = Object.freeze({ en: 'Run command', zh: '执行命令' })
      const CHANGE = Object.freeze({ en: 'Change files', zh: '修改文件' })
      const READ = Object.freeze({ en: 'Read files', zh: '读取文件' })
      const TOOL_TITLES = Object.freeze({ __proto__: null, bash: RUN, pwsh: RUN, terminal_send: RUN, write: CHANGE, edit: CHANGE, apply_patch: CHANGE, read: READ, read_image: READ, glob: READ })
      /** An approval's words, with those for a refused send (core's `reason`): the card's own words wherever it says the same. */
      const approvalWords = ({ unreadable, unsupported, ...words }) => {
        const { ended, incomplete, hidden, undelivered } = words.held
        return Object.freeze({ ...words, refused: { [ASKS_UI.approval.undelivered]: undelivered, 'request-ended': ended, 'request-changed': ended, 'request-moved': ended,
          'request-incomplete': incomplete, 'request-hidden': hidden, 'request-unreadable': unreadable, 'request-unsupported': unsupported } })
      }
      const en = {
        waiting: 'Waiting for you',
        open: 'Open the questions',
        skip: 'Skip',
        pickAny: 'Pick any',
        pickClears: PICK_CLEARS, skipClears: SKIP_CLEARS,
        chooseOne: (labels) => 'Choose ' + labels.join(' or '),
        needsNote: (label) => '“' + label + '” needs text',
        'kind.ask': 'Question', 'kind.notice': 'Notice', 'kind.approval': 'Approval', 'kind.review': 'Review',
        approval: approvalWords({
          needed: 'Approval needed', highRisk: 'High risk', dsh: 'DSH', session: 'Session', access: 'Access', directory: 'Directory', unknown: 'Unknown',
          title: (tool) => TOOL_TITLES[tool]?.en ?? 'Use a tool', fields: { command: 'Command', input: 'Changes', file_path: 'Path', path: 'Path', content: 'Content' },
          extra: 'Argument named by session', options: { 'Allow once': 'Allow once', Reject: 'Reject' }, reasonRequired: 'Reason required', reviewRequired: 'Review required',
          reason: 'Reason · Written by session, unverified', masked: '⟦credential masked⟧', sendRejection: 'Send rejection',
          shown: (shown, total, unit) => shown + ' / ' + total + ' ' + { lines: 'lines', chars: 'characters' }[unit],
          expand: 'Show all', collapse: 'Collapse', reviewed: 'I reviewed all details',
          held: { ended: 'Expired · New request needed', incomplete: 'Incomplete arguments · Ask session to resubmit', hidden: 'The masked part may be what runs · Ask session to pass the credential another way',
            undelivered: 'Rejection not delivered · The request may still be waiting' },
          labels: { 'full-access': 'Full access', 'recursive-delete': 'Recursive deletion', delete: 'Deletion', overwrite: 'Overwrite', publish: 'Publish', upload: 'Upload', system: 'System change', credential: 'Credential use', unknown: 'Risk unknown' },
          unreadable: 'Request unreadable now · Try again later', unsupported: 'That DSH needs an update',
        }),
        queued: (count) => count + (count === 1 ? ' reply queued' : ' replies queued'),
        retry: 'Retry', closing: 'Finishing round…',
        uncertain: 'Answer not confirmed.', closeFailed: 'Round not closed.',
        refresh: 'Refresh to answer these questions.',
        review: 'Task review',
        task: 'Task',
        // PS1-WORKER (owner, 2026-12-20): a Project is named by its name, never its id; `projectUnnamed` only while the
        // frame has not named it yet. `openProject` is the accessible name of the chip that opens its Project session.
        projectUnnamed: 'Project',
        openProject: (name) => 'Open the Project session of ' + name,
        // DSH's composer placeholder while an answer sent from it is posted (its block reason; H2).
        posting: 'Sending your answer…',
      }
      const zh = {
        waiting: '等你处理',
        open: '打开问题',
        skip: '跳过',
        pickAny: '多选',
        pickClears: PICK_CLEARS, skipClears: SKIP_CLEARS,
        chooseOne: (labels) => '选择' + labels.join('或'),
        needsNote: (label) => '「' + label + '」需填写文字',
        'kind.ask': '问题', 'kind.notice': '通知', 'kind.approval': '审批', 'kind.review': '复核',
        approval: approvalWords({
          needed: '待批准', highRisk: '高危', dsh: 'DSH', session: '目标会话', access: '权限', directory: '工作目录', unknown: '未知',
          title: (tool) => TOOL_TITLES[tool]?.zh ?? '使用工具', fields: { command: '命令', input: '改动', file_path: '路径', path: '路径', content: '内容' },
          extra: '会话给出的参数', options: { 'Allow once': '允许一次', Reject: '拒绝' }, reasonRequired: '需填写原因', reviewRequired: '待核对全文',
          reason: '申请理由 · 会话写的，未经核实', masked: '⟦凭据已遮盖⟧', sendRejection: '发送拒绝',
          shown: (shown, total, unit) => shown + ' / ' + total + ' ' + { lines: '行', chars: '字符' }[unit],
          expand: '展开全部', collapse: '收起', reviewed: '已核对全部内容',
          held: { ended: '已失效 · 需要重新申请', incomplete: '参数不完整 · 请会话重新申请', hidden: '遮盖处可能是要执行的内容 · 请会话换方式传凭据',
            undelivered: '拒绝未送达 · 请求可能仍在等待' },
          labels: { 'full-access': '完全访问权限', 'recursive-delete': '递归删除', delete: '删除', overwrite: '覆盖', publish: '发布', upload: '上传', system: '改系统', credential: '使用凭据', unknown: '风险未明' },
          unreadable: '暂时读不到请求 · 稍后再试', unsupported: '该 DSH 需要更新',
        }),
        queued: (count) => count + ' 条回复待发送',
        retry: '重试', closing: '正在结束本轮…',
        uncertain: '回答未确认。', closeFailed: '本轮未结束。',
        refresh: '请刷新后回答这些问题。',
        review: '任务复核',
        task: '任务',
        projectUnnamed: '项目',
        openProject: (name) => '打开项目「' + name + '」的会话',
        posting: '正在发送回答…',
      }
      return { ASKS_UI, LAYOUT, MOTION, HOVER, OPTION_HOVER_LAYER, IMAGE, COPY: Object.freeze({ en, zh }) }
    }
    return { part }
  },
})
