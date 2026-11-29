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
 * The state is the server half's (src/asks/): the stream route sends `{managerSessionId, cards}`
 * and the answer route commits once. The same dock and accordion hold target permission cards and
 * the local manager's question batches. Permissions keep their opaque handle and choices; local
 * questions answer by cardId. Settled cards leave the dock.
 *
 * Batched answers (the user, 2026-11-29: one answer message saves Fishball turns and tokens): on a
 * card with one pending question, its Send answer or Skip sends at once. On a card with several,
 * they only mark the answer and move to the card's first unmarked question; the card sends itself,
 * as one request with every marked answer, once all are marked. The pile's bottom Send answer sends
 * what is marked so far, one request per card. Managed-session question rows follow the same rule
 * (core collects their partial sends until the connector's batch is complete).
 *
 * Permission actions keep the approval wording of the earlier Fishball page (en and zh).
 */
window.__ModuleLoader__.load({
  id: 'fishball-ui',
  chunk: 'client.asks.js',
  factory(require) {
    const React = require('react')
    const { Button, Tag } = require('@deepseek-ai/dsh-client-ui-primitives')
    const h = React.createElement

    const ASKS_UI = Object.freeze({
      name: 'fishball-ui: asks',
      locale: 'fishball-asks',
      slot: 'conversation.input.dock',
      id: 'fishball-asks',
      // Before DSH's own docks in this slot (todo 0, goal 10, queue 20, both SDKs), so an open card
      // is the first thing above the composer.
      order: -10,
      // V1 capped the entire pile at 45vh to leave the composer and transcript usable.
      pileHeight: '45vh',
      pileHeadingSpace: '38px',
      // The sticky bottom Send answer bar: its sm button (28px), 8px padding twice and its hairline.
      pileSendSpace: '45px',
      minQuestionCardHeight: '160px',
      ownSessionLabel: 'Fishball',
      pileFill: '--dsw-alias-bg-layer-1',
      badgeMax: 99,
      summarySeparator: ' · ',
      /**
       * The whole pile folds to its heading (the user, 2026-11-28: collapsed by default). The choice
       * is kept in sessionStorage so remounts (switching conversations) and reloads in the same tab
       * keep it; a new tab starts folded. Stored as `pileOpenValue` when open, removed when folded.
       */
      pileOpenKey: 'fishball-asks:pile-open',
      pileOpenValue: '1',
      /** The marked, unsent answers (markStore), kept in sessionStorage like the fold. */
      markedKey: 'fishball-asks:marked',
      // `data-fishball-ask-marked` of a row and its label's key suffix.
      markState: Object.freeze({ answered: 'answered', skipped: 'skipped' }),
      // A card with this many pending questions sends a row's answer at once (as before batching).
      singleQuestion: 1,
      // A jump to the next unmarked question brings its row's top into view (scroll-padding keeps it below the heading).
      focusScroll: 'start',
      /**
       * The question's free-text box (the user, 2026-11-29): one line when empty, growing up to
       * `growMaxLines` lines of text, then scrolling inside. `growChrome` is its vertical padding and
       * border (6px twice, .5px twice, the `reason` rule), added to the line height in max-height.
       */
      growRows: 1,
      growMaxLines: 4,
      growChrome: '13px',
      // The overlay scrollbar stays visible this long after the box's last scroll event.
      scrollIdleMs: 800,
      // The box's attributes while its scrollbar shows, and while its text overflows the cap (useGrowingBox).
      scrollbarShown: 'data-fishball-ask-scrollbar',
      scrollable: 'data-fishball-ask-scrollable',
      // Overflow up to this many pixels is line-height rounding, not a fifth line: the box does not scroll for it.
      roundingPx: 1,
      scrollbarInk: '--dsw-alias-label-tertiary',
      // A row arriving while the pile is folded tints the heading for this long (the user asked for
      // a brief signal instead of auto-expanding).
      arrivalHighlightMs: 1600,
      // Two keyframe names with the same frames: switching name is what makes CSS replay a tint.
      arrivalPhases: Object.freeze(['a', 'b']),
      arrivalAnimation: 'fb-ask-arrival',
      arrivalTint: '--dsw-alias-state-business-tertiary',
      /**
       * The amber frame of a pile that has rows (the user, 2026-11-29: a vivid yellow frame so it is
       * obvious something waits for an answer), DSH's warn tokens. The heading's fill is the warn
       * tertiary (amber-100 light, amber-900 dark): the primary label on it is 17.5:1 light and 14.8:1
       * dark. The count badge is warn primary (amber-500) in both themes, so its text is DSH's
       * darkest static ink in both (8.8:1); the theme's primary label would be 2.1:1 on it in dark.
       */
      frame: '--dsw-alias-state-warn-primary',
      frameWidth: '1.5px',
      headFill: '--dsw-alias-state-warn-tertiary',
      badgeFill: '--dsw-alias-state-warn-primary',
      badgeInk: '--dsw-static-neutral-bluish-1000',
      // Retain a few visible lines when chrome wraps at very short viewport heights.
      minQuestionListHeight: 'min(3lh, 20vh)',
      // Core's published answer route and card states, restated because fishball-ui imports nothing
      // of core (Q-G2): core's src/asks/constants.js ASK_ROUTE path without its leading `/`
      // (page-relative), and CARD_STATE. The cards arrive on the page stream's `asks` topic.
      answer: 'api/fishball/asks/answer',
      openState: 'open',
      /**
       * MULTI-0 (`SEAM_TARGETS.ask`, restated): the answer body names the card's opaque
       * target-qualified `handle`, never its raw `approvalId`, so two DSHs' equal ids are two cards
       * answered each through its own target (PLAN-MULTI §5).
       */
      handleField: 'handle',
      allowChoice: 'allow',
      // A plan review's two actions, as the rows' `data-fishball-ask-choice`.
      planChoice: Object.freeze({ approve: 'approve', reject: 'reject' }),
      /**
       * The connector's K1 PAYLOAD_LIMITS for a managed answer's text (`customChars`,
       * `feedbackChars`), restated (fishball-ui imports nothing of the connector): a longer text
       * would be refused `limit-exceeded` only once the call's last row sends.
       */
      managedTextMaxChars: 500,
      // A card's `kind` (core's AskCard): permissions carry none; `question` is Fishball's own card;
      // a managed session's question and plan review (core's MANAGED_CARD) answer by their handle.
      kind: Object.freeze({ permission: 'permission', question: 'question', managedQuestion: 'managed-question', planReview: 'plan-review' }),
      css: Object.freeze({
        pileHead: 'fb-ask-pile-head', pileToggle: 'fb-ask-pile-toggle', summary: 'fb-ask-summary', request: 'fb-ask-request', kind: 'fb-ask-kind',
        id: 'fishball-asks-style', root: 'fb-asks', card: 'fb-ask-card', meta: 'fb-ask-meta', chevron: 'fb-ask-chevron',
        source: 'fb-ask-source', hidden: 'fb-ask-visually-hidden', from: 'fb-ask-from', time: 'fb-ask-time', body: 'fb-ask-body', badge: 'fb-ask-badge',
        question: 'fb-ask-question', detail: 'fb-ask-detail', label: 'fb-ask-label', args: 'fb-ask-args', row: 'fb-ask-row', reason: 'fb-ask-reason', error: 'fb-ask-error',
        fields: 'fb-ask-fields', option: 'fb-ask-option', questionCard: 'fb-ask-question-card',
        questionList: 'fb-ask-question-list', grow: 'fb-ask-grow', mark: 'fb-ask-mark', send: 'fb-ask-send',
      }),
      // K1's ARGUMENTS_STATUS word for whole arguments (core's AskCard.argumentsStatus, ask-card.d.ts).
      argumentsComplete: 'complete',
      reasonRows: 2,
      /**
       * UI-FIX-F: the reason box's placeholder ink. DSH's own input placeholder token
       * (`--dsw-alias-label-dimmed`) is 1.26:1 on the box's layer-3 fill in both themes, so the hint
       * could not be read. The secondary label is 5.8:1 (light) and 8.0:1 (dark) there, past WCAG
       * AA's 4.5:1; tertiary would be 3.7:1 in light. Typed text stays primary, so it still reads as
       * a hint. The rule also sets `opacity:1`: a browser that dims placeholders by default (Firefox
       * draws them at 54%) would otherwise undo the ratio.
       */
      placeholderInk: '--dsw-alias-label-secondary',
      /**
       * R-FIX-FUI: the Intl locale a card's time is written in, per page language (kit `useLang`), as
       * DSH's own schedule copy names one per language; the browser's time zone is kept.
       */
      timeLocale: Object.freeze({ en: 'en', zh: 'zh-CN' }),
    })

    const en = {
      waiting: 'Waiting for you',
      from: 'From',
      dsh: 'DSH:',
      'dsh.unnamed': 'Name unavailable',
      'choice.allow': 'Allow once',
      'choice.reject': 'Reject',
      reason: 'Reason',
      'detail.arguments': 'Arguments',
      'detail.reason': 'The session\'s reason',
      'detail.incomplete': 'The arguments are incomplete, so this request can only be rejected.',
      'header.permission': 'Permission',
      'header.question': 'Question',
      'header.managed-question': 'Question',
      'header.plan-review': 'Plan review',
      'plan.approve': 'Approve',
      'plan.reject': 'Reject',
      'plan.feedback': 'Feedback (optional)',
      'question.custom': 'Your own answer (optional)',
      'question.skip': 'Skip',
      'question.submit': 'Send answer',
      'question.list': 'Questions',
      'question.marked.answered': 'Answered · not sent',
      'question.marked.skipped': 'Skipped · not sent',
    }
    const zh = {
      waiting: '等你处理',
      from: '来自',
      dsh: 'DSH：',
      'dsh.unnamed': '名字未知',
      'choice.allow': '允许一次',
      'choice.reject': '拒绝',
      reason: '理由',
      'detail.arguments': '参数',
      'detail.reason': '会话给出的理由',
      'detail.incomplete': '参数不完整，因此只能拒绝此请求。',
      'header.permission': '权限',
      'header.question': '问题',
      'header.managed-question': '问题',
      'header.plan-review': '计划审阅',
      'plan.approve': '批准',
      'plan.reject': '拒绝',
      'plan.feedback': '反馈（可选）',
      'question.custom': '你自己的回答（可选）',
      'question.skip': '跳过',
      'question.submit': '发送回答',
      'question.list': '问题列表',
      'question.marked.answered': '已回答 · 未发送',
      'question.marked.skipped': '已跳过 · 未发送',
    }

    const focusRing = 'outline:var(--dsw-focus-ring-width) solid var(--dsw-focus-ring-color, var(--dsw-alias-state-business-primary));outline-offset:-2px'
    const css = [
      // V1's capped surface with a sticky heading and hairline separators, framed in amber: the pile
      // is drawn only while it has rows, so the frame always means "something waits for you".
      `.${ASKS_UI.css.root}{max-height:${ASKS_UI.pileHeight};display:block;overflow:auto;overscroll-behavior:contain;border:${ASKS_UI.frameWidth} solid var(${ASKS_UI.frame});border-radius:var(--dsw-radius-lg);background:var(${ASKS_UI.pileFill});color:var(--dsw-alias-label-secondary);font-size:13px;line-height:1.5;scroll-padding-top:${ASKS_UI.pileHeadingSpace};scroll-padding-bottom:${ASKS_UI.pileSendSpace}}`,
      `.${ASKS_UI.css.pileHead}{position:sticky;top:0;z-index:1;margin:0;background:var(${ASKS_UI.headFill});color:var(--dsw-alias-label-primary);font:inherit;font-weight:600}`,
      // The heading is the pile's one toggle; its hairline separates it from the rows only when open.
      `.${ASKS_UI.css.pileToggle}{display:flex;align-items:center;gap:8px;width:100%;border:0;padding:8px 12px;background:none;color:inherit;font:inherit;text-align:start;cursor:pointer}`,
      `.${ASKS_UI.css.pileToggle}:hover{background:var(--dsw-alias-interactive-bg-hover)}`,
      `.${ASKS_UI.css.pileToggle}:focus-visible{${focusRing}}`,
      `.${ASKS_UI.css.pileToggle}[aria-expanded="true"]{border-bottom:${ASKS_UI.frameWidth} solid var(${ASKS_UI.frame})}`,
      `.${ASKS_UI.css.pileToggle} .${ASKS_UI.css.chevron}{margin-inline-start:auto}`,
      `.${ASKS_UI.css.pileToggle}[aria-expanded="true"] .${ASKS_UI.css.chevron}{transform:translateY(2px) rotate(225deg)}`,
      ...ASKS_UI.arrivalPhases.flatMap((phase) => [
        `@keyframes ${ASKS_UI.arrivalAnimation}-${phase}{from{background:var(${ASKS_UI.arrivalTint})}to{background:var(${ASKS_UI.headFill})}}`,
        `[data-fishball-asks-arrived="${phase}"] .${ASKS_UI.css.pileHead}{animation:${ASKS_UI.arrivalAnimation}-${phase} ${ASKS_UI.arrivalHighlightMs}ms ease-out}`,
      ]),
      // Reduced motion: the same signal as a steady tint for the highlight's duration, no fade.
      `@media (prefers-reduced-motion:reduce){[data-fishball-asks-arrived] .${ASKS_UI.css.pileHead}{animation:none;background:var(${ASKS_UI.arrivalTint})}}`,
      `.${ASKS_UI.css.badge}{padding:0 6px;border-radius:var(--dsw-radius-sm);background:var(${ASKS_UI.badgeFill});color:var(${ASKS_UI.badgeInk})}`,
      `.${ASKS_UI.css.card}+.${ASKS_UI.css.card}{border-top:.5px solid var(--dsw-alias-border-l2)}`,
      `.${ASKS_UI.css.meta}{display:flex;flex:none;align-items:center;gap:8px;width:100%;border:0;padding:8px 12px;background:none;color:inherit;font:inherit;text-align:start;cursor:pointer}`,
      `.${ASKS_UI.css.meta}:hover{background:var(--dsw-alias-interactive-bg-hover)}`,
      `.${ASKS_UI.css.meta}:focus-visible{${focusRing}}`,
      // A collapsed row is one title line, cut with an ellipsis; the full title is its tooltip.
      `.${ASKS_UI.css.summary}{display:grid;flex:1;min-width:0}`,
      `.${ASKS_UI.css.request}{overflow:hidden;text-overflow:ellipsis;white-space:nowrap;color:var(--dsw-alias-label-primary)}`,
      `.${ASKS_UI.css.chevron}{flex:none;width:6px;height:6px;margin-inline:4px;border:solid currentColor;border-width:0 1px 1px 0;transform:translateY(-2px) rotate(45deg)}`,
      `.${ASKS_UI.css.meta}[aria-expanded="true"] .${ASKS_UI.css.chevron}{transform:translateY(2px) rotate(225deg)}`,
      `.${ASKS_UI.css.from}{display:flex;align-items:center;flex-wrap:wrap;gap:8px;font:var(--dsw-font-xxs-12);color:var(--dsw-alias-label-secondary)}`,
      // A label read by assistive technology only ("DSH:" before the source name).
      `.${ASKS_UI.css.hidden}{position:absolute;width:1px;height:1px;margin:-1px;padding:0;overflow:hidden;clip:rect(0 0 0 0);white-space:nowrap;border:0}`,
      // Which DSH asks (MULTI-3): its name as text, cut visually with the full name as the title.
      `.${ASKS_UI.css.source}{min-width:0;max-width:100%;overflow:hidden;text-overflow:ellipsis;white-space:nowrap;unicode-bidi:plaintext;font:var(--dsw-font-xxs-strong-12);color:var(--dsw-alias-label-primary)}`,
      `.${ASKS_UI.css.time}{margin-left:auto;white-space:nowrap}`,
      `.${ASKS_UI.css.body}{display:grid;gap:6px;padding:0 12px 10px}`,
      // Reserve space for the pile's heading and its bottom Send answer bar, then the row's own
      // header and Submit, before allocating space to questions. Scrolling the outer dock alone
      // cannot reveal controls clipped by the card surface or covered by the sticky bar.
      `.${ASKS_UI.css.questionCard}{display:flex;flex-direction:column;max-height:min(${ASKS_UI.pileHeight}, max(${ASKS_UI.minQuestionCardHeight}, calc(${ASKS_UI.pileHeight} - ${ASKS_UI.pileHeadingSpace} - ${ASKS_UI.pileSendSpace})));overflow-y:auto}`,
      `.${ASKS_UI.css.questionCard}>.${ASKS_UI.css.body}{display:flex;flex-direction:column;min-height:0}`,
      `.${ASKS_UI.css.questionCard}>.${ASKS_UI.css.body}>:not(.${ASKS_UI.css.questionList}){flex:none}`,
      // If wrapped chrome leaves too little room, the card itself can scroll instead of clipping.
      `.${ASKS_UI.css.questionList}{display:grid;align-content:start;gap:12px;min-height:${ASKS_UI.minQuestionListHeight};overflow-y:auto}`,
      `.${ASKS_UI.css.questionList}:focus-visible{${focusRing}}`,
      `.${ASKS_UI.css.card}>.${ASKS_UI.css.body}[hidden]{display:none}`,
      `.${ASKS_UI.css.question}{margin:0;white-space:pre-wrap;overflow-wrap:anywhere;font:var(--dsw-font-s-strong-14);color:var(--dsw-alias-label-primary)}`,
      `.${ASKS_UI.css.fields}{display:grid;gap:8px;min-width:0;margin:0;padding:0;border:0}`,
      `.${ASKS_UI.css.fields} legend{margin-bottom:8px;padding:0}`,
      `.${ASKS_UI.css.option}{display:flex;align-items:baseline;gap:8px;overflow-wrap:anywhere}`,
      `.${ASKS_UI.css.detail}{margin:0;color:var(--dsw-alias-label-secondary);white-space:pre-wrap}`,
      `.${ASKS_UI.css.label}{margin:0 0 4px;font:var(--dsw-font-xxs-strong-12);color:var(--dsw-alias-label-tertiary)}`,
      // The arguments wrap at spaces first and split a token only when it is longer than the line
      // (`overflow-wrap:anywhere`, UI-FIX-F): `word-break:break-all` cut `--runInBand` mid-word at 390px.
      `.${ASKS_UI.css.args}{margin:0;max-height:12em;overflow:auto;padding:8px 10px;border-radius:var(--dsw-radius-sm);background:var(--dsw-alias-bg-module-platform);font:var(--dsw-font-xxs-12);font-family:var(--ds-font-family-code, monospace);color:var(--dsw-alias-label-secondary);white-space:pre-wrap;overflow-wrap:anywhere}`,
      `.${ASKS_UI.css.row}{display:flex;align-items:center;flex-wrap:wrap;gap:8px}`,
      // The input look of DSH's settings fields (SettingsValueField, both SDKs).
      `.${ASKS_UI.css.reason}{width:100%;box-sizing:border-box;resize:vertical;padding:6px 10px;border:.5px solid var(--dsw-alias-border-l4);border-radius:var(--dsw-radius-md);background:var(--dsw-alias-bg-layer-3);color:var(--dsw-alias-label-primary);font:var(--dsw-font-xs-13)}`,
      `.${ASKS_UI.css.reason}::placeholder{color:var(${ASKS_UI.placeholderInk});opacity:1}`,
      `.${ASKS_UI.css.reason}:focus-visible{${focusRing}}`,
      `.${ASKS_UI.css.error}{margin:0;color:var(--dsw-alias-state-error-primary)}`,
      // The growing box wraps (no horizontal scroll) and caps at growMaxLines (useGrowingBox decides
      // whether it scrolls). Its scrollbar is an overlay, transparent until the box shows it (hover or
      // a scroll). Chrome and Safari draw it with the WebKit pseudo-elements; Chrome ignores those once
      // a standard scrollbar property is set, and did not repaint on a scrollbar-color change (lab,
      // 2026-11-29), so the standard properties are only for browsers without them (Firefox).
      `.${ASKS_UI.css.grow}{resize:none;overflow-x:hidden;overflow-y:hidden;overflow-wrap:anywhere;max-height:calc(${ASKS_UI.growMaxLines}lh + ${ASKS_UI.growChrome})}`,
      `.${ASKS_UI.css.grow}[${ASKS_UI.scrollable}]{overflow-y:auto}`,
      `@supports not selector(::-webkit-scrollbar){.${ASKS_UI.css.grow}{scrollbar-width:thin;scrollbar-color:transparent transparent}.${ASKS_UI.css.grow}[${ASKS_UI.scrollbarShown}]{scrollbar-color:var(${ASKS_UI.scrollbarInk}) transparent}}`,
      `.${ASKS_UI.css.grow}::-webkit-scrollbar{width:6px;height:0;background:transparent}`,
      `.${ASKS_UI.css.grow}::-webkit-scrollbar-thumb{border-radius:3px;background:transparent}`,
      `.${ASKS_UI.css.grow}[${ASKS_UI.scrollbarShown}]::-webkit-scrollbar-thumb{background:var(${ASKS_UI.scrollbarInk})}`,
      `.${ASKS_UI.css.mark}{flex:none;font:var(--dsw-font-xxs-12);color:var(--dsw-alias-label-tertiary)}`,
      // The bottom Send answer stays reachable at the pile's foot while its rows scroll.
      `.${ASKS_UI.css.send}{position:sticky;bottom:0;display:flex;align-items:center;justify-content:flex-end;flex-wrap:wrap;gap:8px;padding:8px 12px;border-top:.5px solid var(--dsw-alias-border-l2);background:var(${ASKS_UI.pileFill})}`,
    ].join('')

    /**
     * Core's `asks` topic of the page stream (kit `topicStream`, the page's one connection: EventSource
     * retries by itself, and the kit marks the cached cards stale meanwhile, R-FIX-FUI), shared by
     * every mounted dock. A frame that is not the topic's shape keeps the last good snapshot.
     */
    // Until the first frame: no cards known yet, so stored marks must not be pruned against it.
    const NO_FRAME = Object.freeze({ managerSessionId: null, cards: Object.freeze([]) })
    const cardStream = (kit) => kit.topicStream({
      topic: kit.topic.asks,
      valid: (next) => next !== null && typeof next === 'object' && Array.isArray(next.cards),
      initial: NO_FRAME,
    })

    /**
     * The box's height follows its text (CSS caps it at growMaxLines, then it scrolls). Measured again
     * on each value and whenever its width changes: rewrapping changes the height, and a box first
     * drawn inside the folded pile (display:none) has no size until the pile opens.
     */
    function useGrowingBox(value) {
      const ref = React.useRef(null)
      const fit = React.useCallback(() => {
        const box = ref.current
        if (!box || box.clientWidth === 0) return
        box.style.height = 'auto'
        box.style.height = box.scrollHeight + box.offsetHeight - box.clientHeight + 'px'
        box.toggleAttribute(ASKS_UI.scrollable, box.scrollHeight - box.clientHeight > ASKS_UI.roundingPx)
      }, [])
      React.useLayoutEffect(fit, [value, fit])
      React.useEffect(() => {
        const box = ref.current
        if (!box || typeof ResizeObserver !== 'function') return undefined
        let width = box.clientWidth
        const observer = new ResizeObserver(() => { if (box.clientWidth !== width) { width = box.clientWidth; fit() } })
        observer.observe(box)
        return () => observer.disconnect()
      }, [fit])
      /**
       * The overlay scrollbar shows while the pointer is over the box or it scrolls (until a pause),
       * as an attribute the scrollbar rules read (see the `grow` rules).
       */
      const state = React.useRef({ over: false, scrolling: false, idle: undefined })
      React.useEffect(() => () => clearTimeout(state.current.idle), [])
      const show = (patch) => {
        Object.assign(state.current, patch)
        ref.current?.toggleAttribute(ASKS_UI.scrollbarShown, state.current.over || state.current.scrolling)
      }
      const onScroll = () => {
        clearTimeout(state.current.idle)
        show({ scrolling: true, idle: setTimeout(() => show({ scrolling: false }), ASKS_UI.scrollIdleMs) })
      }
      return { ref, onScroll, onPointerEnter: () => show({ over: true }), onPointerLeave: () => show({ over: false }) }
    }

    /**
     * A reason, feedback or answer box. `grow` (a question's own answer) makes it follow its text
     * (useGrowingBox); the others keep their fixed rows and manual resize.
     */
    function AnswerText({ label, value, locked, onChange, maxLength, grow = false }) {
      const growing = useGrowingBox(value)
      return h('textarea', {
        ...(grow ? growing : {}),
        className: grow ? ASKS_UI.css.reason + ' ' + ASKS_UI.css.grow : ASKS_UI.css.reason,
        rows: grow ? ASKS_UI.growRows : ASKS_UI.reasonRows, value, placeholder: label, 'aria-label': label,
        disabled: locked, maxLength, onChange: (event) => onChange(event.target.value),
      })
    }

    function AskAction({ children, ...props }) {
      return h(Button, { type: 'button', size: 'sm', variant: 'outline', ...props }, children)
    }

    function PermissionBody({ card, expanded, locked, send, t }) {
      const [reason, setReason] = React.useState('')
      if (!expanded) return null
      return h(React.Fragment, null,
        h('p', { className: ASKS_UI.css.question }, card.question),
        // Plain text children: React escapes the target's question, arguments and reason.
        card.arguments == null ? null : h('div', { 'data-fishball-ask-arguments': true },
          h('p', { className: ASKS_UI.css.label }, t('detail.arguments')),
          h('pre', { className: ASKS_UI.css.args }, card.arguments)),
        card.reason == null ? null : h('p', { className: ASKS_UI.css.detail, 'data-fishball-ask-reason': true }, t('detail.reason') + ': ' + card.reason),
        card.argumentsStatus != null && card.argumentsStatus !== ASKS_UI.argumentsComplete
          ? h('p', { className: ASKS_UI.css.detail, 'data-fishball-ask-incomplete': true }, t('detail.incomplete')) : null,
        h(AnswerText, { label: t('reason'), value: reason, locked, onChange: setReason }),
        h('div', { className: ASKS_UI.css.row }, card.choices.map((choice) => h(AskAction, {
          key: choice, variant: choice === ASKS_UI.allowChoice ? 'primary' : 'secondary', disabled: locked,
          'data-fishball-ask-choice': choice, onClick: () => send({ [ASKS_UI.handleField]: card.handle, choice, text: reason }),
        }, t('choice.' + choice)))))
    }

    const emptyDraft = Object.freeze({ selected: Object.freeze([]), custom: '' })

    function QuestionFields({ question, draft, locked, update, t, maxLength }) {
      const group = React.useId()
      const multi = question.multi_select === true
      return h('fieldset', { className: ASKS_UI.css.fields, disabled: locked },
        h('legend', { className: ASKS_UI.css.question }, question.question),
        question.detail == null ? null : h('p', { className: ASKS_UI.css.detail }, question.detail),
        question.options?.map(({ label, description }, index) => {
          const descriptionId = description ? group + '-description-' + index : undefined
          const choose = (event) => {
            const selected = !multi ? [label] : event.target.checked
              ? [...draft.selected, label] : draft.selected.filter((item) => item !== label)
            update({ selected, custom: multi ? draft.custom : '' })
          }
          return h('label', { key: label, className: ASKS_UI.css.option },
            h('input', {
              type: multi ? 'checkbox' : 'radio', name: group, value: label, checked: draft.selected.includes(label),
              'aria-label': label, 'aria-describedby': descriptionId, onChange: choose,
            }),
            h('span', null, label, descriptionId && h('span', { id: descriptionId, className: ASKS_UI.css.detail }, h('br'), description)))
        }),
        // Like DSH's question tool, typing replaces a radio answer but can accompany checked options.
        h(AnswerText, {
          label: t('question.custom'), value: draft.custom, locked, maxLength, grow: true,
          onChange: (custom) => update({ selected: multi ? draft.selected : emptyDraft.selected, custom }),
        }))
    }

    function QuestionBody({ card, question, expanded, locked, answer, mark, t }) {
      // A marked answer (a reload included) is the draft the row reopens with, so it can be changed.
      const [draft, setDraft] = React.useState(() => (mark ? { selected: mark.selected, custom: mark.custom ?? emptyDraft.custom } : emptyDraft))
      if (!expanded) return null
      const { selected, custom } = draft
      const answerText = custom.trim()
      const canSend = selected.length > 0 || answerText !== ''
      const post = (item) => answer({ id: question.id, ...item })
      return h(React.Fragment, null,
        h('div', { className: ASKS_UI.css.questionList, role: 'region', 'aria-label': t('question.list'), tabIndex: 0 },
          h(QuestionFields, { question, draft, locked, update: setDraft, t, maxLength: isQuestion(card) ? undefined : ASKS_UI.managedTextMaxChars })),
        // Skip is the skip wire shape (no selection and no text). Both buttons send at once on a
        // card's last pending question and only mark the answer otherwise (OpenAsks `answerRow`).
        h('div', { className: ASKS_UI.css.row },
          h(AskAction, { variant: 'primary', disabled: locked || !canSend, onClick: () => post({ selected, ...(answerText ? { custom: answerText } : {}) }) }, t('question.submit')),
          h(AskAction, { variant: 'secondary', disabled: locked, onClick: () => post({ selected: [...emptyDraft.selected] }) }, t('question.skip'))))
    }

    /**
     * A plan review (one question: the plan as its detail). Approve sends `approve` alone (the
     * connector refuses feedback beside it), so it is disabled while feedback is typed rather than
     * dropping it; Reject keeps the session planning, with the feedback.
     */
    function PlanBody({ card, question, expanded, locked, send, t }) {
      const [feedback, setFeedback] = React.useState('')
      if (!expanded) return null
      const target = answerTarget(card)
      const choice = ASKS_UI.planChoice
      return h(React.Fragment, null,
        h('p', { className: ASKS_UI.css.question }, question.question),
        question.detail == null ? null : h('pre', { className: ASKS_UI.css.args, 'data-fishball-ask-plan': true }, question.detail),
        h(AnswerText, { label: t('plan.feedback'), value: feedback, locked, onChange: setFeedback, maxLength: ASKS_UI.managedTextMaxChars }),
        h('div', { className: ASKS_UI.css.row },
          h(AskAction, { variant: 'primary', disabled: locked || feedback.trim() !== '', 'data-fishball-ask-choice': choice.approve, onClick: () => send({ ...target, approve: true }) }, t('plan.approve')),
          h(AskAction, { variant: 'secondary', disabled: locked, 'data-fishball-ask-choice': choice.reject, onClick: () => send({ ...target, approve: false, feedback }) }, t('plan.reject'))))
    }

    const isQuestion = (card) => card.kind === ASKS_UI.kind.question
    const isPlanReview = (card) => card.kind === ASKS_UI.kind.planReview
    // Fishball's own question cards answer by cardId; every target's card by its opaque handle.
    const answerTarget = (card) => (isQuestion(card) ? { cardId: card.cardId } : { [ASKS_UI.handleField]: card.handle })
    const bodyOf = (card, question) => {
      if (!question) return PermissionBody
      return isPlanReview(card) ? PlanBody : QuestionBody
    }
    // One call's identity: Fishball's own card by cardId, a managed one by its handle.
    const cardKeyOf = (card) => card.cardId ?? card.handle
    // Question IDs are only unique within one call. Keep row, draft and press identity scoped to it.
    const rowsOf = (card) => Array.isArray(card.questions)
      ? card.questions.map((question) => ({ card, question, key: JSON.stringify([cardKeyOf(card), question.id]) }))
      : [{ card, key: card.handle }]
    // A card whose question rows batch their answers (Fishball's own and managed questions); a plan
    // review is one row that acts at once, as a permission does.
    const isBatched = (card) => Array.isArray(card.questions) && !isPlanReview(card)
    // A batched card's sends are one press per card, so every row of it locks while one is in flight.
    const cardPressKeyOf = (card) => JSON.stringify([cardKeyOf(card)])
    const isSkipItem = ({ selected, custom }) => selected.length === 0 && !custom
    const markStateOf = (item) => (isSkipItem(item) ? ASKS_UI.markState.skipped : ASKS_UI.markState.answered)
    const isAnswerItem = (item) => item !== null && typeof item === 'object' && typeof item.id === 'string'
      && Array.isArray(item.selected) && item.selected.every((label) => typeof label === 'string')
      && (item.custom === undefined || typeof item.custom === 'string')

    // sessionStorage can be absent or throw (privacy modes, sandboxed frames): the pile then just
    // starts folded and marks last until the page goes, which is the default behaviour anyway.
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

    /** The stored marks `{[cardKey]: {[questionId]: item}}`, keeping only well-formed items. */
    function readMarks() {
      let stored
      try { stored = JSON.parse(readSession(ASKS_UI.markedKey) ?? '{}') } catch { stored = {} }
      if (stored === null || typeof stored !== 'object') return {}
      return Object.fromEntries(Object.entries(stored).flatMap(([card, items]) => {
        const kept = items !== null && typeof items === 'object' ? Object.entries(items).filter(([id, item]) => isAnswerItem(item) && item.id === id) : []
        return kept.length ? [[card, Object.fromEntries(kept)]] : []
      }))
    }

    /**
     * Answers marked but not sent yet, per card and question. Held by the part, not a component, and
     * mirrored in sessionStorage (the user, 2026-11-29: answers given but unsent should survive a
     * re-render or a reload), so a remount or a reload in the same tab keeps them; a new tab starts
     * with none. A mark of a question no longer pending is ignored by `of` and pruned by `keep`.
     */
    function markStore() {
      let marks = Object.freeze(readMarks())
      const listeners = new Set()
      const set = (next) => {
        marks = Object.freeze(next)
        writeSession(ASKS_UI.markedKey, Object.keys(next).length ? JSON.stringify(next) : null)
        for (const listener of [...listeners]) listener()
      }
      const without = (key) => Object.fromEntries(Object.entries(marks).filter(([card]) => card !== key))
      const of = (card, all = marks) => card.questions.flatMap(({ id }) => all[cardKeyOf(card)]?.[id] ?? [])
      return Object.freeze({
        get: () => marks,
        subscribe(listener) { listeners.add(listener); return () => listeners.delete(listener) },
        /** A card's marks of its pending questions, in question order (of the snapshot `all`, else the current marks). */
        of,
        mark(card, item) { set({ ...marks, [cardKeyOf(card)]: { ...marks[cardKeyOf(card)], [item.id]: item } }) },
        /** Drops a card's marks of `ids` (after they were sent). */
        clear(card, ids) {
          const kept = Object.entries(marks[cardKeyOf(card)] ?? {}).filter(([id]) => !ids.includes(id))
          set(kept.length ? { ...without(cardKeyOf(card)), [cardKeyOf(card)]: Object.fromEntries(kept) } : without(cardKeyOf(card)))
        },
        /** Keeps the marks of the batched `cards`' pending questions only. */
        keep(cards) {
          const next = Object.fromEntries(cards.flatMap((card) => {
            const items = of(card)
            return items.length ? [[cardKeyOf(card), Object.fromEntries(items.map((item) => [item.id, item]))]] : []
          }))
          if (JSON.stringify(next) !== JSON.stringify(marks)) set(next)
        },
      })
    }

    /**
     * Whether a row arrived while the pile is folded, true for `arrivalHighlightMs`; its value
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
        const timer = setTimeout(() => setPulse(0), ASKS_UI.arrivalHighlightMs)
        return () => clearTimeout(timer)
      }, [pulse])
      return pulse === 0 ? undefined : ASKS_UI.arrivalPhases[pulse % ASKS_UI.arrivalPhases.length]
    }

    function makeDock(ctx, stream, kit, presses, marks) {
      /**
       * One answer POST under press `key`; `fromBottom` records that the pile's bottom button sent
       * it, so its refusal is shown there too. A stale frame may still show a settled card, so the
       * callers post nothing until the stream is live. Resolves to whether the answer was accepted.
       */
      async function post(key, body, lang, fromBottom = false) {
        if (presses.get(key).sending) return false
        const { answer, stale } = await presses.run(key, () => kit.press(ASKS_UI.answer, body),
          (reply) => ({ refused: kit.refusalText(reply, lang), fromBottom }))
        return !stale && kit.refusalText(answer, lang) === null
      }

      /** Sends a batched card's `items` as one answer; accepted ones drop their marks. */
      async function sendCard(card, items, lang, fromBottom) {
        const sent = await post(cardPressKeyOf(card), { ...answerTarget(card), answers: items }, lang, fromBottom)
        if (sent) marks.clear(card, items.map(({ id }) => id))
      }

      // A bottom send's refusal for one card, beside the bottom button.
      function CardRefusal({ card }) {
        const { refused, fromBottom } = kit.usePress(presses, cardPressKeyOf(card))
        return fromBottom && refused !== null ? h('p', { className: ASKS_UI.css.error, role: 'alert' }, refused) : null
      }

      function AskRow({ row: { card, question, key }, expanded, toggle, t, stale, lang, answerRow, jump }) {
        const panelId = React.useId()
        const toggleRef = React.useRef(null)
        // Press state outlives the dock: remounts cannot unlock an in-flight answer. A batched card's
        // rows share their card's press, since one request answers several of them.
        const pressKey = isBatched(card) ? cardPressKeyOf(card) : key
        const { sending, refused } = kit.usePress(presses, pressKey)
        const marked = React.useSyncExternalStore(marks.subscribe, () => (question ? marks.get()[cardKeyOf(card)]?.[question.id] : undefined))
        const markState = marked ? markStateOf(marked) : undefined
        const locked = sending || stale
        const send = (body) => (stale ? undefined : post(pressKey, body, lang))
        // A jump to this row (`jump` counts them): show its top and put focus on its title button.
        React.useEffect(() => {
          if (!jump) return
          toggleRef.current?.scrollIntoView({ block: ASKS_UI.focusScroll })
          toggleRef.current?.focus({ preventScroll: true })
        }, [jump])
        const kind = card.kind ?? ASKS_UI.kind.permission
        // The collapsed row shows only this title line; the question text appears once expanded.
        // Without a header (always so for a permission) the question text itself names the row,
        // since a generic "Question"/"Permission" title would leave collapsed rows indistinguishable.
        const header = question?.header?.trim() || (question ?? card).question
        // A target's card names its session; only Fishball's own cards have no source.
        const session = card.sessionTitle ?? (card.source ? card.sessionId : ASKS_UI.ownSessionLabel)
        const request = session + ASKS_UI.summarySeparator + header
        const source = card.source?.name ?? t('dsh.unnamed')
        return h('div', {
          className: question ? ASKS_UI.css.card + ' ' + ASKS_UI.css.questionCard : ASKS_UI.css.card,
          'data-fishball-ask': card.handle,
          'data-fishball-ask-question': question?.id,
          'data-fishball-ask-state': card.state, 'data-fishball-ask-kind': kind,
          'data-fishball-ask-marked': markState,
        },
        h('button', {
          ref: toggleRef, className: ASKS_UI.css.meta, type: 'button', 'aria-expanded': expanded, 'aria-controls': panelId,
          onClick: toggle,
        },
        // No per-row count: a row holds exactly one question or one permission request.
        h('span', { className: ASKS_UI.css.summary },
          h('span', { className: ASKS_UI.css.request, title: request }, request)),
        markState && h('span', { className: ASKS_UI.css.mark }, t('question.marked.' + markState)),
        h('span', { className: ASKS_UI.css.chevron, 'aria-hidden': true })),
        h('div', { className: ASKS_UI.css.body, id: panelId, hidden: !expanded },
          expanded && h('div', { className: ASKS_UI.css.from },
            h(Tag, { tone: 'neutral', className: ASKS_UI.css.kind }, t('header.' + kind)),
            card.source && h('span', { className: ASKS_UI.css.source, title: source, 'data-fishball-ask-source': card.source?.targetId },
              h('span', { className: ASKS_UI.css.hidden }, t('dsh')), source),
            h('span', null, t('from') + ': ' + session),
            h('span', { className: ASKS_UI.css.time }, new Date(card.askedAt).toLocaleString(ASKS_UI.timeLocale[lang]))),
          // Keep the draft owner mounted while removing collapsed controls from the tab order.
          h(bodyOf(card, question), { card, question, expanded, locked, send, t, mark: marked, answer: (item) => answerRow(card, item) }),
          expanded && refused !== null ? h('p', { className: ASKS_UI.css.error, role: 'alert' }, refused) : null))
      }

      function OpenAsks({ rows, t, lang, health, pileOpen, togglePile, arrived }) {
        const rowsId = React.useId()
        const multiple = rows.length > 1
        const [accordion, setAccordion] = React.useState(() => ({ multiple, expanded: multiple ? null : rows[0].key }))
        const enteringMulti = multiple && !accordion.multiple
        const stillOpen = rows.some((row) => row.key === accordion.expanded)
        // Collapse on entry into multi-card mode, but keep the user's choice on subsequent arrivals.
        const expanded = !enteringMulti && stillOpen ? accordion.expanded : null
        if (multiple !== accordion.multiple || expanded !== accordion.expanded) setAccordion({ multiple, expanded })
        const stale = health !== kit.HEALTH.live
        // The latest jump to a card's next unmarked question: its row key and a count that replays it.
        const [jump, setJump] = React.useState({ key: null, count: 0 })
        const allMarks = React.useSyncExternalStore(marks.subscribe, marks.get)
        const batched = [...new Map(rows.filter(({ card }) => isBatched(card)).map(({ card }) => [cardKeyOf(card), card])).values()]
        const markedCards = batched.filter((card) => marks.of(card, allMarks).length > 0)
        /**
         * A question row's Send answer or Skip (the user, 2026-11-29). A card's only pending question
         * sends at once. Otherwise the answer is marked; once every pending question of the card is
         * marked, the card sends them as one answer, else the card's first unmarked question opens.
         */
        const answerRow = (card, item) => {
          if (stale) return
          if (card.questions.length === ASKS_UI.singleQuestion) { void sendCard(card, [item], lang, false); return }
          marks.mark(card, item)
          const marked = marks.of(card)
          const next = card.questions.find(({ id }) => !marked.some((answer) => answer.id === id))
          if (next === undefined) { void sendCard(card, marked, lang, false); return }
          const key = rowsOf(card).find(({ question }) => question.id === next.id).key
          setAccordion({ multiple, expanded: key })
          setJump(({ count }) => ({ key, count: count + 1 }))
        }
        // The pile's bottom Send answer: every card's marked answers so far, one request per card.
        const sendMarked = () => { if (!stale) for (const card of markedCards) void sendCard(card, marks.of(card), lang, true) }
        // One bottom press at a time: it stays disabled while any card's answer is in flight.
        const anySending = React.useSyncExternalStore(presses.subscribe, () => batched.some((card) => presses.get(cardPressKeyOf(card)).sending))
        return h('section', {
          className: [kit.css.dock, ASKS_UI.css.root].join(' '), 'aria-label': t('waiting'), 'data-fishball-asks': true,
          'data-fishball-asks-stale': stale ? health : undefined, 'data-fishball-asks-arrived': arrived,
        },
          h('h2', { className: ASKS_UI.css.pileHead },
            h('button', {
              className: ASKS_UI.css.pileToggle, type: 'button', 'aria-expanded': pileOpen, 'aria-controls': rowsId,
              // Focus the toggle itself (Safari does not on click), so folding never leaves focus
              // inside the rows it hides.
              'data-fishball-asks-toggle': true, onClick: (event) => { event.currentTarget.focus(); togglePile() },
            }, t('waiting'),
            h('span', { className: ASKS_UI.css.badge, 'data-fishball-asks-count': rows.length },
              rows.length > ASKS_UI.badgeMax ? ASKS_UI.badgeMax + '+' : rows.length),
            h('span', { className: ASKS_UI.css.chevron, 'aria-hidden': true }))),
          // Outside the folded region: a stale stream is worth seeing even with the pile folded.
          stale ? h(kit.StreamNotice, { health, lang }) : null,
          // Rows stay mounted while the pile is folded, so typed drafts survive folding it.
          h('div', { id: rowsId, hidden: !pileOpen, 'data-fishball-asks-rows': true },
            rows.map((row) => h(AskRow, {
              key: row.key, row, t, stale, lang, expanded: expanded === row.key, answerRow,
              jump: jump.key === row.key ? jump.count : 0,
              toggle: () => setAccordion({ multiple, expanded: expanded === row.key ? null : row.key }),
            })),
            batched.length === 0 ? null : h('div', { className: ASKS_UI.css.send },
              markedCards.map((card) => h(CardRefusal, { key: cardKeyOf(card), card })),
              h(AskAction, {
                variant: 'primary', 'data-fishball-asks-send': true, onClick: sendMarked,
                disabled: stale || anySending || markedCards.length === 0,
              }, t('question.submit')))))
      }

      // The slot's t prop re-renders the dock when the locale changes.
      return function FishballAsks({ sessionId, t }) {
        const lang = kit.useLang(ctx)
        const { frame, health } = React.useSyncExternalStore(stream.subscribe, stream.get)
        const { managerSessionId, cards } = frame
        // Only Fishball's own conversation shows cards. Settled cards stay in history, not the dock.
        const own = Boolean(sessionId) && sessionId === managerSessionId
        const rows = own ? cards.filter((card) => card.state === ASKS_UI.openState && (!isQuestion(card) || card.sessionId === sessionId)).flatMap(rowsOf) : []
        // The pile's fold and arrival state live here, above the pile, which unmounts at zero rows.
        const [pileOpen, setPileOpen] = React.useState(readPileOpen)
        const togglePile = () => { const next = !pileOpen; setPileOpen(next); writePileOpen(next) }
        const arrived = useArrival(own ? sessionId : null, rows, health === kit.HEALTH.live, pileOpen)
        // Marks of questions no longer pending (answered elsewhere, withdrawn, settled) are dropped,
        // judged by a live frame only: a stale one, or none yet, may not list a card still open.
        React.useEffect(() => {
          if (health === kit.HEALTH.live && frame !== NO_FRAME) marks.keep(cards.filter((card) => card.state === ASKS_UI.openState && isBatched(card)))
        }, [cards, health, frame])
        return rows.length ? h(OpenAsks, { key: sessionId, rows, t, lang, health, pileOpen, togglePile, arrived }) : null
      }
    }

    /** The part as a client plugin over fishball-ui's kit (client.js `kit`). */
    function asksPart(kit) {
      function apply(ctx) {
        const stream = cardStream(kit)
        ctx.effect(() => ctx.locale.register(ASKS_UI.locale, { en, zh }), 'fishball asks: dictionaries')
        ctx.effect(() => kit.mountStyle(ASKS_UI.css.id, css), 'fishball asks: styles')
        ctx.effect(() => ctx.slots.inject(ASKS_UI.slot, () => ctx.slots.register({
          name: ASKS_UI.slot, id: ASKS_UI.id, order: ASKS_UI.order, locale: ASKS_UI.locale,
          inject: (sessionId) => ({ sessionId }),
        }, makeDock(ctx, stream, kit, kit.pressStore(), markStore()))), 'fishball asks: card dock')
      }
      return Object.freeze({ name: ASKS_UI.name, inject: ['slots', 'locale'], apply })
    }

    return { asksPart }
  },
})