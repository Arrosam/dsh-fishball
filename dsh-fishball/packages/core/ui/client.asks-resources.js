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
        locale: 'fishball-asks',
        // The closed pile: DSH's session-scoped dock above the composer, before DSH's own docks there
        // (todo 0, goal 10, queue 20, both SDKs).
        dock: Object.freeze({ slot: 'conversation.input.dock', id: 'fishball-asks', order: -10 }),
        // The open deck draws in the same dock, its window lying over the conversation above it; DSH's own
        // composer stays visible below it as the one send port (approach D, the owner, 2026-12-11).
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
        // A given-back answer's refusal reason (core QUESTION_CARD.refusedReason), and the question field that
        // bounds a typed answer's length (a Task Board review's Send back reason: REVIEW_CARD.answerMaxField).
        refusedReason: 'reason',
        answerMaxField: 'maxLength',
        /**
         * sessionStorage keys: the deck's open state and order (together they say which card is expanded),
         * captured answers, per-question drafts, adopted returns, and the block last written to DSH's
         * composer with the block it stood for.
         */
        storage: Object.freeze({ open: 'fishball-asks:open', openValue: '1', order: 'fishball-asks:order', answers: 'fishball-asks:answers', drafts: 'fishball-asks:drafts', adopted: 'fishball-asks:returned', composer: 'fishball-asks:composer' }),
        /**
         * The answers' block in DSH's composer draft (approach D), core's QUESTION_CARD.composerAnswer
         * restated: per answered question a header line `[ask:<cardId>/<encoded question id>] <question>`
         * and the answer under it (`[skip]` for a skip), then `[/ask]`; the user's own text follows. While a
         * card is expanded its header is last and there is no `[/ask]`: what follows it is its answer.
         */
        composerBlock: Object.freeze({
          open: '[ask:', idSeparator: '/', close: ']', end: '[/ask]', skip: '[skip]', space: ' ', newline: '\n', cr: '\r',
          header: /^\[ask:([^\s/\]]+)\/([^\s\]]+)\](?:[ \t].*)?$/, spaces: /\s+/g, lineEnd: /\r\n?/g,
        }),
        // DSH's composer submit phases (InputState.phase): an ordinary message is `sending` until the Host
        // accepts or refuses it; the editor is read-only meanwhile.
        inputPhase: Object.freeze({ plain: 'plain', sending: 'sending' }),
        // How long a block may stay in the draft after DSH is `plain` again before the send counts as
        // refused (DSH clears an accepted draft just after publishing `plain`; dev-1, 6ee469284).
        sendSettleMs: 500,
        /** How the composer text maps to options (v2 ④): a multi-select pick lists its labels with this separator. */
        choiceSeparator: ', ',
        // Image markers in a card's context (owner, 2026-12-10): `![caption](image:n)`, n counted from 1.
        // The same grammar core validates (QUESTION_IMAGE.reference): an image or a plain link, spaces allowed.
        imageMarker: /!?\[([^\]\n]*)\]\(\s*image:(\d+)\s*\)/g,
        imageBase: 1,
        /** Card kinds (v3 ⑤): the tag word and the colour token of each. */
        kinds: Object.freeze({ ask: 'ask', approval: 'approval', review: 'review' }),
        kindInk: Object.freeze({ ask: '--dsw-alias-state-business-primary', approval: '--dsw-alias-state-warn-primary', review: '--dsw-alias-state-done-primary' }),
        timeLocale: Object.freeze({ en: 'en', zh: 'zh-CN' }),
        // Below this container width the deck uses its narrow layout (v4 ①, the mockup's 600px).
        narrowPx: 600,
        // The head's sent note stays this long (v4 ④: it replaces the head's title instead of adding a row).
        sentNoteMs: 2600,
        badgeMax: 99,
        // The mark of an answered card (its tab, the answer row, the pile's count).
        tick: '✓',
        // How an entry left the front: answered (its border flashes first) or skipped (it slides at once).
        exit: Object.freeze({ answer: 'answer', skip: 'skip' }),
        // The last answered card while its copy drops and the window waits to close (client.asks-deck.js).
        hidden: 'hidden',
        // The front card's scroll area, found again on a copy of it (the drop keeps its scroll position).
        scrollHook: 'data-fishball-deck-scroll',
        // The views' hook attributes (no styling, nothing the CSS reads: DECK_ATTR has those): what the
        // window looks up again (the count it pops), and stable handles for the tests and the lab.
        hook: Object.freeze({
          pile: 'data-fishball-asks', stale: 'data-fishball-asks-stale', toggle: 'data-fishball-asks-toggle', pileCount: 'data-fishball-asks-count',
          deck: 'data-fishball-deck', sent: 'data-fishball-deck-sent', prev: 'data-fishball-deck-prev',
          next: 'data-fishball-deck-next', count: 'data-fishball-deck-count', close: 'data-fishball-deck-close',
          card: 'data-fishball-deck-card', front: 'data-fishball-deck-front', context: 'data-fishball-deck-context', detail: 'data-fishball-deck-detail',
          option: 'data-fishball-deck-option', skip: 'data-fishball-deck-skip', viewer: 'data-fishball-deck-viewer',
          composer: 'data-fishball-deck-composer', send: 'data-fishball-deck-send', pickWarning: 'data-fishball-deck-pick-warning',
          notApproving: 'data-fishball-deck-not-approving', refused: 'data-fishball-deck-refused', tooLong: 'data-fishball-deck-too-long',
        }),
        // Overflow below this many px is rounding, not "more below" (the fade at the card's lower edge).
        moreEpsilonPx: 2,
        // Safari confirms an IME candidate with an Enter whose keyCode is 229 (InputBar's guard too).
        imeKeyCode: 229,
        icon: Object.freeze({ size: 16, navSize: 14, shieldSize: 12, stroke: 1.6 }),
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
      })

      /** Motion (mockup MOTION, v8 timings). Springs are damped oscillators. */
      const MOTION = Object.freeze({
        open: Object.freeze({ ms: 760, zeta: 0.72, hz: 2.0, past: 16 }),
        close: Object.freeze({ ms: 260 }),
        push: Object.freeze({ ms: 640, zeta: 0.58, hz: 2.7 }),
        cross: Object.freeze({ ms: 640, zeta: 0.86, hz: 2.4 }),
        enter: Object.freeze({ ms: 640, zeta: 0.84, hz: 2.1, dy: 26, fadeFor: 0.24, afterOut: 0.55 }),
        surface: Object.freeze({ ms: 420, zeta: 0.9, hz: 3.2, dy: 16, fadeFor: 0.12, afterOut: 0.5 }),
        pop: Object.freeze({ ms: 520, zeta: 0.45, hz: 3.2, dy: 14 }),
        /**
         * One edge flash (the composer copy's on a pick, the answered card's border in green before it slides
         * down; the owner, 2026-12-11: 「卡片边框先轻微闪一下绿光；再用现有的切换标签动画，把这张问题卡片滑下去」).
         * The answered card's slide waits this long, so it starts once the flash has played.
         */
        flash: Object.freeze({ ms: 520 }),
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
      /** v9 ②: an image in a card is capped at this height (px), wide / narrow; the viewer shows it whole. */
      const IMAGE = Object.freeze({ maxH: Object.freeze({ wide: 260, narrow: 200 }) })

      const en = {
        waiting: 'Waiting for you',
        open: 'Open the questions',
        close: 'Close',
        previous: 'Previous',
        next: 'Next',
        skip: 'Skip',
        answered: 'Answered',
        skipped: 'Skipped',
        pickAny: 'Pick any',
        pickClears: 'Selecting an option will clear the text you typed',
        notApproving: 'Typed text does not approve. To approve, pick the approving option.',
        tooLong: (max) => 'At most ' + max + ' characters.',
        'kind.ask': 'Question', 'kind.approval': 'Approval', 'kind.review': 'Review',
        highRisk: 'High risk',
        approves: 'Approves the high-risk action',
        placeholder: 'Type your answer, or pick an option',
        sendLabel: 'Confirm this answer',
        sent: (count) => 'Sent ' + count + (count === 1 ? ' answer' : ' answers'),
        waitingForFishball: 'waiting for Fishball',
        review: 'Task review',
      }
      const zh = {
        waiting: '等你处理',
        open: '打开问题',
        close: '关闭',
        previous: '上一个',
        next: '下一个',
        skip: '跳过',
        answered: '已回答',
        skipped: '已跳过',
        pickAny: '多选',
        pickClears: '选择选项会覆盖掉输入的文本',
        notApproving: '输入的文字不会批准该请求。要批准，请选择批准选项。',
        tooLong: (max) => '最多 ' + max + ' 字。',
        'kind.ask': '问题', 'kind.approval': '审批', 'kind.review': '复核',
        highRisk: '高风险',
        approves: '选择此项即批准该高风险操作',
        placeholder: '输入你的回答，或选择一个选项',
        sendLabel: '确认此回答',
        sent: (count) => '已发送 ' + count + ' 个回答',
        waitingForFishball: '等待 Fishball 读取',
        review: '任务复核',
      }
      return { ASKS_UI, LAYOUT, MOTION, HOVER, IMAGE, COPY: Object.freeze({ en, zh }) }
    }
    return { part }
  },
})
