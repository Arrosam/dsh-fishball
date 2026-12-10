/**
 * Fishball's ask cards, browser half (task F-ASKCARD; R-FB-11, R-UI-12; Q-U2; Q3 = A). A
 * package-local chunk of fishball-ui's client, beside client.js: DSH serves only flat
 * `client.<name>.js` chunks (the CLIENT_CHUNK rule, both SDKs). fishball-ui's client.js starts
 * `asksPart` as a sub-plugin. F-UI moved it here from core: the card store and its routes stay
 * core's (src/asks/), the drawing is fishball-ui's (R-FB-14).
 *
 * It runs only where fishball-ui runs beside core, the Fishball DSH (hosted child or standalone),
 * so the main DSH never shows a card (Q-U2). Inside it, a card is drawn in the manager's
 * conversation only: DSH's session-scoped `conversation.input.dock` list, above the composer, for
 * the session whose id the card stream names as the manager's. Every other session draws nothing.
 *
 * The state is the server half's (src/asks/): the stream route sends `{managerSessionId, cards}`.
 * The same dock includes amenity rows, which have their own decision paths and draw themselves
 * (`fishball.waiting.row`). Settled rows leave the dock.
 *
 * Only Fishball asks the user (the user, 2026-11-30): a managed session's question, plan review or
 * permission request is never a row. Fishball asks the user with its own card and answers the
 * session itself.
 *
 * Answering through the composer (the owner, 2026-12-09): a question opened from its row takes the
 * whole conversation page above DSH's own composer, which is its reply box. Opening it quotes the
 * question into the composer (DSH's Quote); an option only types its text there, to be edited at
 * will. Nothing is answered here: the user's own send is the answer, which core reads back from the
 * admitted message's quote (src/asks/composer-reply.js) and which then drops the row.
 */
window.__ModuleLoader__.load({
  id: 'fishball-ui',
  chunk: 'client.asks.js',
  factory(require) {
    const React = require('react')
    const h = React.createElement

    const ASKS_UI = Object.freeze({
      name: 'fishball-ui: asks',
      locale: 'fishball-asks',
      slot: 'conversation.input.dock',
      id: 'fishball-asks',
      rowSlot: 'fishball.waiting.row',
      reviewSource: 'fishball-taskboard',
      // Before DSH's own docks in this slot (todo 0, goal 10, queue 20, both SDKs), so an open card
      // is the first thing above the composer.
      order: -10,
      // V1 capped the entire pile at 45vh to leave the composer and transcript usable.
      pileHeight: '45vh',
      ownSessionLabel: 'Fishball',
      badgeMax: 99,
      summarySeparator: ' · ',
      // Before an option's text when the composer already holds an answer (an earlier option or typed text).
      choiceSeparator: ', ',
      // The middle dot between a row's session and title, and in the meta line.
      dot: '·',
      stageSeparator: '/', wordSeparator: ' ', labelSeparator: ': ',
      /**
       * The whole pile folds to its heading (the user, 2026-11-28: collapsed by default). The choice
       * is kept in sessionStorage so remounts (switching conversations) and reloads in the same tab
       * keep it; a new tab starts folded. Stored as `pileOpenValue` when open, removed when folded.
       */
      pileOpenKey: 'fishball-asks:pile-open',
      pileOpenValue: '1',
      /**
       * An opened question takes the whole page (the owner, 2026-12-09): the pile fills DSH's
       * conversation scrollport except the rest of the composer seat below it (the composer itself),
       * less `gapPx` at the top. `scrollport` and `seat` are DSH's own hooks (ui-conversation
       * ConversationContent, both SDKs); `attribute` marks the pile while it does.
       */
      full: Object.freeze({ attribute: 'data-fishball-asks-full', scrollport: '[data-conversation-scroll]', seat: '[data-composer-seat]', gapPx: 8 }),
      /**
       * DSH's Quote as its draft and sent message carry it (ui-primitives `formatQuoteText`, restated:
       * a chunk imports no package module): each line of the text behind `> `. The page compares the
       * draft with it to tell whether the composer still quotes the question; core's
       * src/asks/composer-reply.js reads the same form back from the sent message.
       */
      // `after`: the space DSH's editor puts after an inserted quote (ui-conversation runtime insertQuote).
      quote: Object.freeze({ prefix: '> ', marker: '>', after: ' ', lineEnd: /\r\n?/g, newline: '\n' }),
      /**
       * DSH's composer submit phases (ui-conversation InputState.phase, restated): a message is
       * `sending` until the Host accepts or refuses it, then `plain` again; an accepted one has left
       * the draft (DSH clears it), a refused one is still there.
       */
      inputPhase: Object.freeze({ sending: 'sending', plain: 'plain' }),
      // A question the user sent an answer to, until the card stream drops it (core settles it once DSH admits the message).
      sentAttribute: 'data-fishball-ask-sent',
      // A row arriving while the pile is folded rings the dot twice (one ring each); the phase
      // words alternate so a second arrival replays it.
      ringMs: 800,
      rings: 2,
      arrivalPhases: Object.freeze(['a', 'b']),
      arrivalAnimation: 'fb-ask-ring',
      // Core's card state, restated because fishball-ui imports nothing of core (Q-G2): CARD_STATE.
      // The cards arrive on the page stream's `asks` topic.
      openState: 'open',
      // Core's QUESTION_CARD.approveFlag (restated): the option that approves one high-risk request.
      approveFlag: 'approve',
      // A card's `kind` (core's QUESTION_CARD.kind): Fishball's own question card, the only kind drawn.
      questionKind: 'question',
      /**
       * The visual refresh (the user approved docs/proposals/asks-visual-refresh, revision 2,
       * 2026-11-29): the panel reads as part of DSH's composer stack. Attention is the amber frame
       * and dot only; a pressed option is DSH's choice blue (an edge and a `pickWash` fill), never
       * amber, which already means "waiting". `indent` is the one text column: a 12px inset, the
       * 20px glyph seat and an 8px gap. One motion curve, `fast` for colour and `fold` for folding.
       */
      look: Object.freeze({
        frame: '--dsw-alias-state-warn-primary', pick: '--dsw-alias-state-business-primary', pickWash: '10%',
        review: '--dsw-alias-state-done-primary', reviewWash: '12%',
        indent: '40px', headHeight: '40px', rowHeight: '36px',
        ease: 'cubic-bezier(.2,.8,.2,1)', fast: '120ms', fold: '220ms',
        // Reduced motion: an arrival is a steady amber tint of the heading instead of the ringing dot.
        arrivalTint: '14%',
      }),
      css: Object.freeze({
        id: 'fishball-asks-style', root: 'fb-asks', pileHead: 'fb-ask-pile-head', pileToggle: 'fb-ask-pile-toggle',
        beacon: 'fb-ask-beacon', count: 'fb-ask-count', peek: 'fb-ask-peek', chevron: 'fb-ask-chevron',
        fold: 'fb-ask-fold', scroll: 'fb-ask-scroll', rows: 'fb-ask-rows',
        card: 'fb-ask-card', meta: 'fb-ask-meta', glyph: 'fb-ask-glyph', request: 'fb-ask-request',
        body: 'fb-ask-body', from: 'fb-ask-from', kind: 'fb-ask-kind', time: 'fb-ask-time',
        lead: 'fb-ask-lead', question: 'fb-ask-question', detail: 'fb-ask-detail',
        fields: 'fb-ask-fields', options: 'fb-ask-options', option: 'fb-ask-option', approves: 'fb-ask-approves',
      }),
      /**
       * R-FIX-FUI: the Intl locale a card's time is written in, per page language (kit `useLang`), as
       * DSH's own schedule copy names one per language; the browser's time zone is kept.
       */
      timeLocale: Object.freeze({ en: 'en', zh: 'zh-CN' }),
    })

    const en = {
      waiting: 'Waiting for you',
      'header.question': 'Question',
      'header.review': 'Task review', 'header.stepReview': 'Review stage',
      'question.approves': 'Choosing this approves one high-risk request',
      'question.pick.one': 'Pick one',
      'question.pick.any': 'Pick any',
    }
    const zh = {
      waiting: '等你处理',
      'header.question': '问题',
      'header.review': '任务复核', 'header.stepReview': '复核阶段',
      'question.approves': '选择此项即批准一个高风险请求',
      'question.pick.one': '单选',
      'question.pick.any': '多选',
    }

    /**
     * The row glyphs of the refresh (16px line icons): waiting and open. Each is a list of SVG elements.
     */
    const GLYPH = Object.freeze({
      waiting: [['circle', { cx: 8, cy: 8, r: 5.75 }]],
      open: [['circle', { cx: 8, cy: 8, r: 5.75 }], ['circle', { cx: 8, cy: 8, r: 2.5, fill: 'currentColor', stroke: 'none' }]],
      chevron: [['path', { d: 'M4.5 6.25 8 9.75l3.5-3.5' }]],
      // Sent: the answer left the composer; the row stays until core settles it.
      sent: [['circle', { cx: 8, cy: 8, r: 5.75, fill: 'currentColor', fillOpacity: 0.16 }], ['path', { d: 'm5.6 8.1 1.7 1.7 3.2-3.5' }]],
      review: [['rect', { x: 3.5, y: 2.5, width: 9, height: 11, rx: 1.5 }], ['path', { d: 'm5.5 8 1.7 1.7 3.3-3.4' }]],
      // The approving option's marker: a shield (the removed permission rows' glyph, restored here).
      approves: [['path', { d: 'M8 1.9 12.9 3.7v3.7c0 3-2 5.3-4.9 6.7-2.9-1.4-4.9-3.7-4.9-6.7V3.7z' }], ['path', { d: 'M8 5.4v3' }], ['circle', { cx: 8, cy: 10.4, r: 0.4, fill: 'currentColor' }]],
    })
    // The glyph names chosen by state.
    const GLYPH_NAME = Object.freeze({ waiting: 'waiting', open: 'open', sent: 'sent', chevron: 'chevron', approves: 'approves', review: 'review' })
    const SVG = Object.freeze({ viewBox: '0 0 16 16', fill: 'none', stroke: 'currentColor', strokeWidth: 1.4, strokeLinecap: 'round', strokeLinejoin: 'round', 'aria-hidden': true })
    const Icon = ({ name, className }) => h('svg', { ...SVG, className }, GLYPH[name].map(([tag, props], index) => h(tag, { key: index, ...props })))

    const L = ASKS_UI.look
    const C = ASKS_UI.css
    const F = ASKS_UI.full
    const focusRing = 'outline:var(--dsw-focus-ring-width) solid var(--dsw-focus-ring-color, var(--dsw-alias-state-business-primary));outline-offset:-2px'
    const motion = (...properties) => 'transition:' + properties.map((property) => property + ' ' + L.fast + ' ' + L.ease).join(',')
    const css = [
      // The composer's own surface (its fill and panel shadow), a radius one step below its xl, and a
      // thin amber frame: the pile is drawn only while it has rows, so the frame means "something waits".
      `.${C.root}{display:flex;flex-direction:column;max-height:${ASKS_UI.pileHeight};box-sizing:border-box;overflow:hidden;border:1px solid var(${L.frame});border-radius:var(--dsw-radius-lg);background:var(--dsw-specific-input-major);box-shadow:var(--dsw-elevation-panel);color:var(--dsw-alias-label-secondary);font:var(--dsw-font-xs-13)}`,
      `.${C.root} *,.${C.root} *::before,.${C.root} *::after{box-sizing:border-box}`,
      // An opened question takes the page (its height is set by useFullPage); the other rows step aside.
      `.${C.root}[${F.attribute}]{max-height:none}`,
      `.${C.root}[${F.attribute}] .${C.card}:not([data-fishball-ask-expanded]){display:none}`,
      `.${C.root}[${F.attribute}] .${C.card}::before{display:none}`,
      // Heading: no fill; a hairline below it only while open. Folded, the pile is this one line.
      `.${C.pileHead}{flex:none;margin:0;font:inherit}`,
      `.${C.root}[data-fishball-asks-open] .${C.pileHead}{box-shadow:inset 0 -.5px 0 var(--dsw-alias-border-l2)}`,
      `.${C.pileToggle}{display:flex;align-items:center;gap:8px;width:100%;height:${L.headHeight};padding:0 12px 0 16px;border:0;background:none;color:var(--dsw-alias-label-primary);font:var(--dsw-font-xs-strong-13);text-align:start;cursor:pointer;${motion('background-color')}}`,
      `.${C.pileToggle}:hover,.${C.meta}:hover{background:var(--dsw-alias-interactive-bg-hover)}`,
      `.${C.pileToggle}:focus-visible,.${C.meta}:focus-visible{${focusRing}}`,
      `.${C.beacon}{position:relative;flex:none;width:7px;height:7px;border-radius:50%;background:var(${L.frame})}`,
      `.${C.beacon}::after{content:'';position:absolute;inset:0;border-radius:inherit;background:var(${L.frame});opacity:0}`,
      ...ASKS_UI.arrivalPhases.flatMap((phase) => [
        `@keyframes ${ASKS_UI.arrivalAnimation}-${phase}{from{transform:scale(1);opacity:.55}to{transform:scale(3.2);opacity:0}}`,
        `[data-fishball-asks-arrived="${phase}"] .${C.beacon}::after{animation:${ASKS_UI.arrivalAnimation}-${phase} ${ASKS_UI.ringMs}ms ${L.ease} ${ASKS_UI.rings}}`,
      ]),
      // The count in secondary ink, not the mock's tertiary: tertiary is 3.7:1 on the light surface,
      // below the 4.5:1 the count text must reach (RESHOOT-ASKBADGE); secondary is 5.8:1 light, 8.0:1 dark.
      `.${C.count}{flex:none;color:var(--dsw-alias-label-secondary);font-weight:400;font-variant-numeric:tabular-nums}`,
      // Folded, the waiting titles as one quiet line, so the folded pile says what waits.
      `.${C.peek}{flex:1;min-width:0;overflow:hidden;text-overflow:ellipsis;white-space:nowrap;color:var(--dsw-alias-label-tertiary);font:var(--dsw-font-xxs-12)}`,
      `.${C.root}[data-fishball-asks-open] .${C.peek}{visibility:hidden}`,
      `.${C.chevron}{flex:none;width:16px;height:16px;margin-inline-start:auto;color:var(--dsw-alias-label-tertiary);transition:transform ${L.fold} ${L.ease}}`,
      `[aria-expanded="true"]>.${C.chevron}{transform:rotate(180deg)}`,
      // The rows scroll below the heading.
      `.${C.fold}{display:flex;flex-direction:column;flex:1 1 auto;min-height:0}`,
      `.${C.fold}[hidden]{display:none}`,
      `.${C.scroll}{flex:1 1 auto;min-height:0;overflow-y:auto;overscroll-behavior:contain;padding:4px 0}`,
      // One row: hairlines start at the text column, so the glyph column stays clean.
      `.${C.card}{position:relative}`,
      `.${C.card}+.${C.card}::before{content:'';position:absolute;top:0;left:${L.indent};right:12px;border-top:.5px solid var(--dsw-alias-border-l2)}`,
      `.${C.meta}{display:flex;align-items:center;gap:8px;width:100%;height:${L.rowHeight};padding:0 12px;border:0;background:none;color:inherit;font:inherit;text-align:start;cursor:pointer;${motion('background-color')}}`,
      `.${C.glyph}{flex:none;display:grid;place-items:center;width:20px;height:20px;color:var(--dsw-alias-label-tertiary)}`,
      `.${C.glyph} svg{width:16px;height:16px}`,
      `.${C.card}[data-fishball-ask-expanded] .${C.glyph}{color:var(--dsw-alias-label-primary)}`,
      `.${C.request}{flex:1;min-width:0;overflow:hidden;text-overflow:ellipsis;white-space:nowrap;color:var(--dsw-alias-label-tertiary)}`,
      `.${C.request} b{font-weight:500;color:var(--dsw-alias-label-primary)}`,
      `.${C.request} i{font-style:normal;padding:0 5px;opacity:.6}`,
      `.${C.card}[data-fishball-waiting-source="${ASKS_UI.reviewSource}"]{background:color-mix(in srgb,var(${L.review}) ${L.reviewWash},transparent)}`,
      `.${C.card}[data-fishball-waiting-source="${ASKS_UI.reviewSource}"] .${C.glyph}{color:var(${L.review})}`,
      // An open row has no tile: its body hangs from the text column on the panel surface.
      `.${C.body}{display:grid;gap:12px;padding:2px 16px 16px ${L.indent}}`,
      `.${C.body}[hidden]{display:none}`,
      `.${C.from}{display:flex;align-items:baseline;flex-wrap:wrap;gap:0 6px;margin-bottom:-6px;color:var(--dsw-alias-label-tertiary);font:var(--dsw-font-xxs-12)}`,
      `.${C.kind}{font-weight:500;color:var(--dsw-alias-label-secondary)}`,
      `.${C.time}{margin-inline-start:auto;white-space:nowrap;font-variant-numeric:tabular-nums}`,
      `.${C.fields}{display:grid;gap:12px;min-width:0;margin:0;padding:0;border:0}`,
      // A rendered legend sits outside the fieldset's grid, so it carries the grid's gap itself.
      `.${C.lead}{display:grid;gap:2px;padding:0}`,
      `legend.${C.lead}{margin-bottom:12px}`,
      `.${C.question}{display:block;margin:0;white-space:pre-wrap;overflow-wrap:anywhere;color:var(--dsw-alias-label-primary);font:var(--dsw-font-s-strong-14)}`,
      `.${C.detail}{display:block;margin:0;white-space:pre-wrap;color:var(--dsw-alias-label-tertiary);font:var(--dsw-font-xxs-12)}`,
      `.${C.detail} b{font-weight:500;color:var(--dsw-alias-label-secondary)}`,
      // Options are bordered boxes with no radio or checkbox marker: pressing one only types its text
      // into the composer, so nothing stays picked; the press itself shows in DSH's choice blue.
      `.${C.options}{display:grid;gap:6px}`,
      `.${C.option}{position:relative;display:grid;gap:1px;width:100%;min-height:${L.rowHeight};padding:7px 12px;border:0;border-radius:var(--dsw-radius-sm);background:none;box-shadow:inset 0 0 0 .5px var(--dsw-alias-border-l3);color:inherit;font:inherit;text-align:start;cursor:pointer;overflow-wrap:anywhere;${motion('background-color', 'box-shadow')}}`,
      `.${C.option}:hover{background:var(--dsw-alias-interactive-bg-hover);box-shadow:inset 0 0 0 .5px var(--dsw-alias-border-l4)}`,
      `.${C.option}:active{background:color-mix(in srgb,var(${L.pick}) ${L.pickWash},transparent);box-shadow:inset 0 0 0 1px var(${L.pick})}`,
      `.${C.option}:focus-visible{outline:var(--dsw-focus-ring-width) solid var(${L.pick});outline-offset:2px}`,
      `.${C.option}:disabled{cursor:default}`,
      `.${C.option} b{font:var(--dsw-font-xs-13);color:var(--dsw-alias-label-primary)}`,
      `.${C.option} span{font:var(--dsw-font-xxs-12);color:var(--dsw-alias-label-tertiary)}`,
      // The approving option's marker: one quiet line in the warning ink, its shield inline.
      `.${C.option} .${C.approves}{display:inline-flex;align-items:center;gap:4px;color:var(--dsw-alias-state-warn-label)}`,
      `.${C.approves} svg{flex:none;width:12px;height:12px}`,
      // Reduced motion: nothing moves; an arrival is a steady amber tint of the heading instead.
      `@media (prefers-reduced-motion:reduce){.${C.root},.${C.root} *{transition-duration:0ms !important;animation:none !important}[data-fishball-asks-arrived] .${C.pileToggle}{background:color-mix(in srgb,var(${L.frame}) ${L.arrivalTint},transparent)}}`,
    ].join('')

    /**
     * Core's `asks` topic of the page stream (kit `topicStream`, the page's one connection: EventSource
     * retries by itself, and the kit marks the cached cards stale meanwhile, R-FIX-FUI), shared by
     * every mounted dock. A frame that is not the topic's shape keeps the last good snapshot.
     */
    // Until the first frame: no cards known yet.
    const NO_FRAME = Object.freeze({ managerSessionId: null, cards: Object.freeze([]) })
    const cardStream = (kit) => kit.topicStream({
      topic: kit.topic.asks,
      valid: (next) => next !== null && typeof next === 'object' && Array.isArray(next.cards),
      initial: NO_FRAME,
    })

    /**
     * A question's fieldset `legend`: the question and its quiet subtitle. Its lines are spans (a
     * legend holds phrasing content only), drawn as blocks.
     */
    function Lead({ question, detail }) {
      return h('legend', { className: C.lead },
        h('span', { className: C.question }, question),
        detail ? h('span', { className: C.detail }, detail) : null)
    }

    // An open card the dock draws: Fishball's own question card (no other kind is ever a row).
    const isOpenQuestion = (card) => card.state === ASKS_UI.openState && card.kind === ASKS_UI.questionKind
    // One call's identity: its cardId.
    const cardKeyOf = (card) => card.cardId
    // Question IDs are only unique within one call. Keep row identity scoped to it.
    const rowsOf = (card) => card.questions.map((question) => ({ card, question, key: JSON.stringify([cardKeyOf(card), question.id]) }))
    /**
     * A row's title: its header, else the question text, since a generic "Question" title would
     * leave collapsed rows indistinguishable.
     */
    const titleOf = ({ question, contributed }) => (contributed ? contributed.title : question.header?.trim() || question.question)
    /** A task board review's row label; a step's names its stage and itself, "Review stage n/N: <step>" (the owner, 2026-12-06). */
    const reviewLabel = (t, step) => (step
      ? t('header.stepReview') + ASKS_UI.wordSeparator + step.stage + ASKS_UI.stageSeparator + step.stages + ASKS_UI.labelSeparator + step.name
      : t('header.review'))
    const contributedRows = (rows) => (Array.isArray(rows) ? rows : [])
      .filter((row) => typeof row?.id === 'string' && typeof row.source === 'string' && typeof row.title === 'string')
      .map((contributed) => ({ contributed, key: JSON.stringify([contributed.source, contributed.id]) }))

    const Q_ = ASKS_UI.quote
    /** Text with DSH's line endings (\n). */
    const normal = (text) => text.replace(Q_.lineEnd, Q_.newline)
    /** A question's text as DSH's Quote writes it into the draft (ASKS_UI.quote). */
    const quoteTextOf = (question) => normal(question.question).split(Q_.newline).map((line) => Q_.prefix + line).join(Q_.newline)
    /**
     * Where the question's quote sits in the draft, or -1. DSH writes a quote from a line start and
     * follows it with a space, after which the user's own text continues ON THE SAME LINE (the bug
     * found on dev-1, 2026-12-10: a whole-line match missed the quote once anything followed it, so
     * an option press quoted the question a second time). So the quote must start a line and end the
     * draft, its line, or meet that space.
     */
    function quoteAt(draft, question) {
      const quote = quoteTextOf(question)
      for (let at = draft.indexOf(quote); at >= 0; at = draft.indexOf(quote, at + 1)) {
        const after = draft.charAt(at + quote.length)
        if ((at === 0 || draft[at - 1] === Q_.newline) && (after === '' || after === Q_.newline || after === Q_.after)) return at
      }
      return -1
    }
    /**
     * The draft's end in DSH's span coordinates, where every chip counts as one character: the
     * clipboard draft's length less each chip's extra length. Known only when the draft's chips are
     * this question's quote (at `at`, which must have been found) and reference chips: any other
     * line in quote form may be another Quote chip of unknown extent, and then this answers undefined.
     */
    function spanEnd(draft, at, quoteText, chips) {
      if (at < 0) return undefined
      let lineStart = 0
      for (const line of draft.split(Q_.newline)) {
        if (line.startsWith(Q_.marker) && (lineStart < at || lineStart > at + quoteText.length)) return undefined
        lineStart += line.length + Q_.newline.length
      }
      return draft.length - (quoteText.length - 1) - chips.reduce((sum, { length }) => sum + length - 1, 0)
    }
    /** A call into DSH's input face: its answer, or false when it refused or threw (a draft being sent is read-only). */
    const tryInput = (call) => { try { return call() !== false } catch { return false } }

    /**
     * DSH's own composer as an opened question's reply box (the owner, 2026-12-09), through the
     * session input face every session slot receives (`inputActions`, `useInput`; ui-conversation
     * SessionStandardProps, as the task board's quote uses it). Nothing is sent from here: the
     * user's own send is the answer. Each edit goes through DSH's revision guard, so a draft that
     * changed meanwhile, or one being sent, refuses it and stays as it is.
     */
    function useComposer(inputActions, useInput, t) {
      // DSH's standard session props; a host or harness without them gets a dock that cannot edit the
      // draft (tryInput) instead of no dock. The prop's presence never changes, so the hook order holds.
      const draft = normal(useInput ? useInput((state) => state.draft) : '')
      // Reference chips (clipboard offsets), so the draft's end is known to be a chip or plain text (pick).
      const chips = useInput ? useInput((state) => state.occurrences) : []
      // The submit phase, so the dock sees the user's own send of the reply (OpenAsks).
      const phase = useInput ? useInput((state) => state.phase) : ASKS_UI.inputPhase.plain
      /** Quotes an opened question into the draft (DSH's Quote) unless it already does; whether the draft now quotes it. */
      const quote = (row) => quoteAt(draft, row.question) >= 0
        || tryInput(() => inputActions.insertQuote(row.question.question, { label: t('header.question'), title: titleOf(row), body: row.question.question }))
      return Object.freeze({
        phase,
        draft,
        /** Whether the draft quotes this question. */
        quotes: (question) => quoteAt(draft, question) >= 0,
        quote,
        /**
         * On closing a question: a draft that is still just its quote is cleared, so the quote cannot
         * make a later, unrelated message its answer. A draft with anything else is the user's and stays.
         */
        release(row) { if (draft.trim() === quoteTextOf(row.question).trim()) tryInput(() => inputActions.setDraft('')) },
        /**
         * An option pressed: its text is added at the end of the draft (the owner, 2026-12-10: decided
         * for the end). A range the user selected is not replaced: the text goes right after it. A
         * separator goes first when the draft holds text besides quotes. If the question is no longer
         * quoted and cannot be quoted again (a draft being sent), nothing is typed: an unquoted text
         * could never answer it. It answers nothing by itself.
         *
         * Two DSH behaviours seen on dev-1 shape where it goes:
         * - after an insertText, DSH still reports the caret where it was before it (right after the
         *   quote), so a second option went between the quote and the first; the end is therefore
         *   computed from the draft (`spanEnd`) whenever the draft is known to hold only this
         *   question's quote and reference chips, and DSH's caret is used only otherwise;
         * - DSH maps the draft's very end to the end of its last block by its own child count, which
         *   lands before text that follows a quote chip; so when the draft ends in plain text, its
         *   last character is replaced by itself plus the option text: an offset inside text maps exactly.
         */
        pick(row, label) {
          const quoteText = quoteTextOf(row.question)
          const at = quoteAt(draft, row.question)
          const rest = at < 0 ? draft : draft.slice(0, at) + draft.slice(at + quoteText.length)
          const answered = rest.split(Q_.newline).some((line) => line.trim() !== '' && !line.startsWith(Q_.marker))
          if (!quote(row)) return
          const text = (answered ? ASKS_UI.choiceSeparator : '') + label
          // The draft's end is plain text unless a chip ends it: this question's quote with nothing
          // after it, another quote (a last line in quote form that is not this quote's last line
          // continued by text), or a reference chip. Rewriting a chip's last character would replace
          // the whole chip, so those take the plain end insertion.
          const quoteEnd = at < 0 ? -1 : at + quoteText.length
          const lastLineStart = draft.lastIndexOf(Q_.newline) + 1
          const continuesQuote = quoteEnd >= 0 && lastLineStart <= quoteEnd && draft.length > quoteEnd
          const otherQuoteEnds = draft.startsWith(Q_.marker, lastLineStart) && !continuesQuote
          const plainEnd = draft !== '' && quoteEnd !== draft.length && !otherQuoteEnds
            && !chips.some(({ offset, length }) => offset + length === draft.length)
          tryInput(() => {
            const { start, end: caret, draftRev } = inputActions.captureInsertion()
            const end = start === caret ? spanEnd(draft, at, quoteText, chips) ?? caret : caret
            return start === caret && plainEnd && end > 0
              ? inputActions.insertText(draft.slice(-1) + text, { start: end - 1, end, draftRev })
              : inputActions.insertText(text, { start: end, end, draftRev })
          })
        },
      })
    }
    /**
     * While `full`, the pile's height fills DSH's scrollport except the rest of the composer seat
     * (the composer below it), measured again whenever either changes size. The new height is set in
     * the next frame, not inside the observer's callback: it resizes the observed seat itself, which
     * in the same frame would raise ResizeObserver's loop error.
     */
    function useFullPage(ref, full) {
      React.useLayoutEffect(() => {
        const root = ref.current
        const port = root?.closest(F.scrollport)
        const seat = root?.closest(F.seat)
        if (!full || !root || !port || !seat) return undefined
        const fit = () => {
          const height = port.clientHeight - (seat.offsetHeight - root.offsetHeight) - F.gapPx
          root.style.height = Math.max(0, height) + 'px'
        }
        let frame = 0
        const later = () => { cancelAnimationFrame(frame); frame = requestAnimationFrame(fit) }
        fit()
        const observer = typeof ResizeObserver === 'function' ? new ResizeObserver(later) : undefined
        observer?.observe(port)
        observer?.observe(seat)
        return () => { observer?.disconnect(); cancelAnimationFrame(frame); root.style.height = '' }
      }, [full])
    }

    /** An opened question: its lead and its options, each of which only types its text into the composer. */
    function QuestionFields({ question, locked, pick, t }) {
      const group = React.useId()
      const multi = question.multi_select === true
      const pickLabel = t(multi ? 'question.pick.any' : 'question.pick.one')
      const options = question.options ?? []
      // "Pick one / Pick any" leads the subtitle of a question with options, then its own detail.
      const detail = options.length === 0 ? question.detail
        : h(React.Fragment, null, h('b', null, pickLabel), question.detail == null ? null : ASKS_UI.summarySeparator + question.detail)
      return h('fieldset', { className: C.fields, disabled: locked },
        h(Lead, { question: question.question, detail }),
        options.length === 0 ? null : h('div', { className: C.options, role: 'group', 'aria-label': pickLabel },
          options.map(({ label, description, [ASKS_UI.approveFlag]: approves }, index) => {
            const descriptionId = description ? group + '-description-' + index : undefined
            return h('button', { key: label, type: 'button', className: C.option, 'aria-describedby': descriptionId, onClick: () => pick(label) },
              h('b', null, label),
              descriptionId && h('span', { id: descriptionId }, description),
              // The user must see that this choice authorises a high-risk request (the user, 2026-11-30).
              approves === true && h('span', { className: C.approves, 'data-fishball-ask-approves': true }, h(Icon, { name: GLYPH_NAME.approves }), t('question.approves')))
          })))
    }

    // sessionStorage can be absent or throw (privacy modes, sandboxed frames): the pile then just
    // starts folded, which is the default behaviour anyway.
    function readSession(key) {
      try { return globalThis.sessionStorage?.getItem(key) ?? null } catch { return null }
    }
    function writeSession(key, value) {
      try {
        if (value === null) globalThis.sessionStorage?.removeItem(key)
        else globalThis.sessionStorage?.setItem(key, value)
      } catch { /* kept in memory only */ }
    }
    const readPileOpen = () => readSession(ASKS_UI.pileOpenKey) === ASKS_UI.pileOpenValue
    const writePileOpen = (open) => writeSession(ASKS_UI.pileOpenKey, open ? ASKS_UI.pileOpenValue : null)

    /**
     * Whether a row arrived while the pile is folded, true while the dot rings (`ringMs` × `rings`); its value
     * alternates between two words so a second arrival replays the tint. Called by the always-mounted
     * dock (not the pile, which unmounts at zero rows), so the first row into an empty pile counts.
     * Never an arrival: the rows of the first live frame, of a newly shown conversation (`scope`),
     * or a removal. An open pile shows the row itself.
     */
    function useArrival(scope, rows, live, pileOpen) {
      const seen = React.useRef(null)
      // 0 = no highlight; each arrival bumps it, which restarts the timer below.
      const [pulse, setPulse] = React.useState(0)
      React.useEffect(() => {
        const keys = new Set(rows.map(({ key }) => key))
        const previous = seen.current
        seen.current = { scope, keys, live }
        const fresh = previous?.scope === scope && previous.live && live && [...keys].some((key) => !previous.keys.has(key))
        if (fresh && !pileOpen) setPulse((count) => count + 1)
      })
      React.useEffect(() => { if (pileOpen) setPulse(0) }, [pileOpen])
      React.useEffect(() => {
        if (pulse === 0) return undefined
        const timer = setTimeout(() => setPulse(0), ASKS_UI.ringMs * ASKS_UI.rings)
        return () => clearTimeout(timer)
      }, [pulse])
      return pulse === 0 ? undefined : ASKS_UI.arrivalPhases[pulse % ASKS_UI.arrivalPhases.length]
    }

    function makeDock(ctx, stream, kit) {
      function WaitingRow({ row, expanded, toggle, label, glyph, attributes, children }) {
        const panelId = React.useId()
        const title = titleOf(row)
        return h('div', { className: C.card, 'data-fishball-ask-expanded': expanded || undefined, ...attributes },
          h('button', {
            className: C.meta, type: 'button', 'aria-expanded': expanded, 'aria-controls': panelId,
            onClick: toggle,
          },
          h('span', { className: C.glyph }, h(Icon, { name: glyph })),
          h('span', { className: C.request, title: label ? label + ASKS_UI.summarySeparator + title : title },
            label, label && h('i', { 'aria-hidden': true }, ASKS_UI.dot), h('b', null, title)),
          h(Icon, { name: GLYPH_NAME.chevron, className: C.chevron })),
          h('div', { className: C.body, id: panelId, hidden: !expanded }, children))
      }

      function AskRow({ row, expanded, toggle, t, stale, lang, composer, sent }) {
        const { card, question } = row
        const session = ASKS_UI.ownSessionLabel
        return h(WaitingRow, {
          row, expanded, toggle, label: session,
          glyph: sent ? GLYPH_NAME.sent : expanded ? GLYPH_NAME.open : GLYPH_NAME.waiting,
          attributes: {
            'data-fishball-ask': cardKeyOf(card), 'data-fishball-ask-question': question.id,
            'data-fishball-ask-state': card.state, 'data-fishball-ask-kind': ASKS_UI.questionKind,
            [ASKS_UI.sentAttribute]: sent || undefined,
          },
        }, expanded && h('div', { className: C.from },
          h('span', { className: C.kind }, t('header.question')),
          h('span', { 'aria-hidden': true }, ASKS_UI.dot), h('span', null, session),
          h('time', { className: C.time }, new Date(card.askedAt).toLocaleString(ASKS_UI.timeLocale[lang]))),
        expanded && h(QuestionFields, { question, locked: stale, t, pick: (label) => composer.pick(row, label) }))
      }

      function OpenAsks({ rows, t, lang, health, pileOpen, togglePile, arrived, renderSlot, composer }) {
        const rowsId = React.useId()
        const rootRef = React.useRef(null)
        // The one opened row, if it is still listed (an answered or withdrawn question leaves). An
        // amenity's row alone in the pile starts open, as every lone row did before (its look is
        // unchanged); a question never opens by itself, since opening it takes the page and quotes it.
        const [opened, setOpened] = React.useState(() => (rows.length === 1 && rows[0].contributed ? rows[0].key : null))
        // As before for those rows: entering multi-row mode collapses the open row (a question the
        // user opened stays open: closing it under them would drop the page they reply from).
        const [multiple, setMultiple] = React.useState(rows.length > 1)
        if (multiple !== rows.length > 1) {
          setMultiple(rows.length > 1)
          if (rows.length > 1 && rows.find((row) => row.key === opened)?.contributed) setOpened(null)
        }
        const open = rows.find((row) => row.key === opened)
        const stale = health !== kit.HEALTH.live
        // An opened question takes the page; an amenity's row opens in place, as before.
        const full = pileOpen && open?.question !== undefined
        useFullPage(rootRef, full)
        /**
         * Opening a question quotes it into the composer, the reply box; closing it releases a quote
         * the user added nothing to. Only the user's press does either, never a frame.
         */
        const toggle = (row) => {
          const closing = row.key === open?.key
          if (open?.question !== undefined && (closing || !stale)) composer.release(open)
          if (!closing && row.question !== undefined && !stale) composer.quote(row)
          setOpened(closing ? null : row.key)
        }
        /**
         * The owner, 2026-12-10: the user's own send of the reply counts as answering, and the page
         * moves on to the next question. The send is DSH's own (the composer's Send or Enter, with
         * every composer plugin in its pipeline); the dock only watches DSH's submit phase. A
         * `sending` phase while the open question's quote is in the draft, followed by `plain` with
         * the quote gone (DSH cleared the accepted draft), is that question's answer sent: it is
         * marked sent and the next question opens, quoted. A refused send keeps the draft and the
         * question. Core still settles the card only once DSH admits the message (composer-reply.js).
         */
        const [sent, setSent] = React.useState(() => new Set())
        const sending = React.useRef(null)
        // The draft first seen `plain` after that send while it still quoted the question.
        const afterSend = React.useRef(null)
        // The question the page moved on to; it is quoted once DSH has cleared the sent draft.
        const advanced = React.useRef(null)
        // The open question as last drawn, so its leaving the pile (settled or withdrawn) advances too.
        const lastOpen = React.useRef(null)
        const nextAfter = (row, done) => {
          const waiting = rows.filter((other) => other.question !== undefined && other.key !== row.key && !done.has(other.key))
          return waiting.find((other) => cardKeyOf(other.card) === cardKeyOf(row.card)) ?? waiting[0]
        }
        const advance = (row, done) => {
          const next = nextAfter(row, done)
          advanced.current = next?.key ?? null
          setOpened(next?.key ?? null)
        }
        React.useEffect(() => {
          const P = ASKS_UI.inputPhase
          if (composer.phase === P.sending) {
            if (open?.question !== undefined && composer.quotes(open.question)) { sending.current = open; afterSend.current = null }
            return
          }
          const row = sending.current
          if (composer.phase !== P.plain || row === null) return
          // DSH may publish `plain` a moment before it clears the accepted draft: while the quote is
          // still there, wait for the next draft. A refused send keeps the draft until the user edits
          // it, which ends the wait.
          if (composer.quotes(row.question)) {
            if (afterSend.current === null) afterSend.current = composer.draft
            else if (afterSend.current !== composer.draft) { sending.current = null; afterSend.current = null }
            return
          }
          sending.current = null
          afterSend.current = null
          const done = new Set(sent).add(row.key)
          setSent(done)
          if (opened === row.key) advance(row, done)
        }, [composer.phase, composer.draft])
        React.useEffect(() => {
          if (open !== undefined) { lastOpen.current = open; return }
          const left = lastOpen.current
          lastOpen.current = null
          if (left?.question !== undefined && opened === left.key) advance(left, sent)
        })
        // Quote the question moved on to once the sent draft is gone (DSH clears it after the phase settles).
        React.useEffect(() => {
          const next = advanced.current
          if (next === null || next !== open?.key || composer.phase !== ASKS_UI.inputPhase.plain) return
          if (rows.some((row) => row.question !== undefined && sent.has(row.key) && composer.quotes(row.question))) return
          advanced.current = null
          if (!stale) composer.quote(open)
        })
        // Folded, the heading names what waits: the row titles as one quiet line.
        const peek = rows.map(titleOf).join(ASKS_UI.summarySeparator)
        return h('section', {
          ref: rootRef, className: [kit.css.dock, C.root].join(' '), 'aria-label': t('waiting'), 'data-fishball-asks': true,
          'data-fishball-asks-open': pileOpen || undefined, [F.attribute]: full || undefined,
          'data-fishball-asks-stale': stale ? health : undefined, 'data-fishball-asks-arrived': arrived,
        },
          h('h2', { className: C.pileHead },
            h('button', {
              className: C.pileToggle, type: 'button', 'aria-expanded': pileOpen, 'aria-controls': rowsId,
              // Focus the toggle itself (Safari does not on click), so folding never leaves focus
              // inside the rows it hides.
              'data-fishball-asks-toggle': true, onClick: (event) => { event.currentTarget.focus(); togglePile() },
            },
            h('span', { className: C.beacon, 'aria-hidden': true }),
            t('waiting'),
            h('span', { className: C.count, 'data-fishball-asks-count': rows.length },
              rows.length > ASKS_UI.badgeMax ? ASKS_UI.badgeMax + '+' : rows.length),
            h('span', { className: C.peek, 'aria-hidden': true }, peek),
            h(Icon, { name: GLYPH_NAME.chevron, className: C.chevron }))),
          // Outside the folded region: a stale stream is worth seeing even with the pile folded.
          stale ? h(kit.StreamNotice, { health, lang }) : null,
          h('div', { id: rowsId, className: C.fold, hidden: !pileOpen, 'data-fishball-asks-rows': true },
            h('div', { className: C.scroll },
              rows.map((row) => {
                const expanded = row.key === open?.key
                const props = { key: row.key, row, expanded, toggle: () => toggle(row) }
                return row.contributed
                  ? h(WaitingRow, {
                    ...props, glyph: GLYPH_NAME.review,
                    label: row.contributed.source === ASKS_UI.reviewSource ? reviewLabel(t, row.contributed.step) : undefined,
                    attributes: { 'data-fishball-waiting-source': row.contributed.source },
                  },
                    renderSlot?.(ASKS_UI.rowSlot, { row: row.contributed, stale, expanded: expanded && pileOpen, refresh: stream.refresh }, { only: row.contributed.source }))
                  : h(AskRow, { ...props, t, stale, lang, composer, sent: sent.has(row.key) })
              }))))
      }

      // The slot's t prop re-renders the dock when the locale changes.
      return function FishballAsks({ sessionId, t, renderSlot, inputActions, useInput }) {
        const lang = kit.useLang(ctx)
        const { frame, health } = React.useSyncExternalStore(stream.subscribe, stream.get)
        const { managerSessionId, cards } = frame
        const composer = useComposer(inputActions, useInput, t)
        // Only Fishball's own conversation shows cards. Settled cards stay in history, not the dock.
        const own = Boolean(sessionId) && sessionId === managerSessionId
        const rows = own ? [...cards.filter((card) => isOpenQuestion(card) && card.sessionId === sessionId).flatMap(rowsOf), ...contributedRows(frame.rows)] : []
        // The pile's fold and arrival state live here, above the pile, which unmounts at zero rows.
        const [pileOpen, setPileOpen] = React.useState(readPileOpen)
        const togglePile = () => { const next = !pileOpen; setPileOpen(next); writePileOpen(next) }
        const arrived = useArrival(own ? sessionId : null, rows, health === kit.HEALTH.live, pileOpen)
        return rows.length ? h(OpenAsks, { key: sessionId, rows, t, lang, health, pileOpen, togglePile, arrived, renderSlot, composer }) : null
      }
    }

    /** The part as a client plugin over fishball-ui's kit (client.js `kit`). */
    function asksPart(kit) {
      function apply(ctx) {
        const stream = cardStream(kit)
        ctx.effect(() => ctx.locale.register(ASKS_UI.locale, { en, zh }), 'fishball asks: dictionaries')
        ctx.effect(() => kit.mountStyle(C.id, css), 'fishball asks: styles')
        ctx.effect(() => ctx.slots.inject(ASKS_UI.slot, () => ctx.slots.register({
          name: ASKS_UI.slot, id: ASKS_UI.id, order: ASKS_UI.order, locale: ASKS_UI.locale,
          inject: (sessionId) => ({ sessionId }),
          children: { [ASKS_UI.rowSlot]: { kind: 'list', scope: 'session' } },
        }, makeDock(ctx, stream, kit))), 'fishball asks: card dock')
      }
      return Object.freeze({ name: ASKS_UI.name, inject: ['slots', 'locale'], apply })
    }

    return { asksPart }
  },
})
