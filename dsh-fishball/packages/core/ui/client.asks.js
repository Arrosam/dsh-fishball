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
 * Batched answers (the user, 2026-11-29: one answer message saves Fishball turns and tokens; and
 * 2026-11-30: panel-wide, and ONE message for all cards): Confirm or Skip only marks the answer
 * (shown on the row, editable, and Undo removes it) and moves to the panel's first unmarked
 * question, whichever card it belongs to, including one that arrived meanwhile. Once every question
 * in the panel is marked (so at once when the panel holds just one), the marks are sent: all of
 * Fishball's own cards in ONE request, which core delivers as ONE Fishball message grouped by cardId,
 * and each managed session's card in its own request (its answer goes to that session, not to
 * Fishball; core collects partial sends until the connector's batch is complete). The pile's bottom
 * "Send answered questions" sends what is marked so far the same way; the rest stay pending.
 *
 * Permission actions keep the approval wording of the earlier Fishball page (en and zh).
 */
window.__ModuleLoader__.load({
  id: 'fishball-ui',
  chunk: 'client.asks.js',
  factory(require) {
    const React = require('react')
    const { Button } = require('@deepseek-ai/dsh-client-ui-primitives')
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
      ownSessionLabel: 'Fishball',
      badgeMax: 99,
      summarySeparator: ' · ',
      // Between a marked row's given choices (as core's answer summary writes them).
      choiceSeparator: ', ',
      // The middle dot between a row's session and title, and in the meta line.
      dot: '·',
      /**
       * The whole pile folds to its heading (the user, 2026-11-28: collapsed by default). The choice
       * is kept in sessionStorage so remounts (switching conversations) and reloads in the same tab
       * keep it; a new tab starts folded. Stored as `pileOpenValue` when open, removed when folded.
       */
      pileOpenKey: 'fishball-asks:pile-open',
      pileOpenValue: '1',
      /** The marked, unsent answers (markStore), kept in sessionStorage like the fold. */
      markedKey: 'fishball-asks:marked',
      /**
       * The returned answers already turned into marks (`markStore.adopt`), as [cardKey, questionId,
       * returnedAt] keys in sessionStorage: a return is marked once, so an Undo of it stays undone.
       */
      adoptedKey: 'fishball-asks:returned',
      // `data-fishball-ask-marked` of a row and its label's key suffix.
      markState: Object.freeze({ answered: 'answered', skipped: 'skipped' }),
      /**
       * The press key of the one request that sends every own card's marks (`sendMarks`): every own
       * row locks, and its refusal shows, under this one key. Distinct from cardPressKeyOf's
       * JSON-array keys and from a permission row's handle.
       */
      ownSendKey: 'fishball-asks:own-send',
      /**
       * The answer "Send answered questions" gives each unanswered question of a managed card it
       * sends (the user, 2026-11-30, decision 2 option B): the session's ask_user_question call
       * ends only with an answer for every question, so the answered ones reach the session now and
       * these tell its model to ask again. Model-facing, so one language, the user's wording.
       */
      notAnsweredYet: 'not answered yet — ask again later',
      // Core's one-request body for Fishball's own cards (ASK_ROUTE.cardsField): `{cards: [{cardId, answers}]}`.
      cardsField: 'cards',
      /**
       * The visual refresh (the user approved docs/proposals/asks-visual-refresh, revision 2,
       * 2026-11-29): the panel reads as part of DSH's composer stack. Attention is the amber frame
       * and dot only; a picked option is DSH's choice blue (an edge and a `pickWash` fill), never
       * amber, which already means "waiting". `indent` is the one text column: a 12px inset, the
       * 20px glyph seat and an 8px gap. One motion curve, `fast` for colour and `fold` for folding.
       */
      look: Object.freeze({
        frame: '--dsw-alias-state-warn-primary', pick: '--dsw-alias-state-business-primary', pickWash: '10%',
        done: '--dsw-alias-state-success-primary', warnLabel: '--dsw-alias-state-warn-label',
        thumb: '--dsw-alias-scrollbar-bg-l2', thumbHover: '--dsw-alias-scrollbar-hover-l2',
        indent: '40px', headHeight: '40px', rowHeight: '36px', footHeight: '44px',
        ease: 'cubic-bezier(.2,.8,.2,1)', fast: '120ms', fold: '220ms',
        // Reduced motion: an arrival is a steady amber tint of the heading instead of the ringing dot.
        arrivalTint: '14%',
      }),
      /**
       * Every answer box (the user, 2026-11-29, and the refresh): two lines tall when empty, growing
       * line by line to `maxLines`, then scrolling inside under an overlay thumb (the native bar is
       * hidden). `line` and `pad` are its line height and vertical padding in px.
       */
      box: Object.freeze({ rows: 1, minLines: 2, maxLines: 4, line: 20, pad: 8, thumbInset: 4, thumbMin: 18, idleMs: 900 }),
      // The textarea's attributes while its text overflows the cap, and while its thumb shows (useGrowingBox).
      scrollable: 'data-fishball-ask-scrollable',
      scrollbarShown: 'data-fishball-ask-scrollbar',
      // Overflow up to this many pixels is line-height rounding, not another line: no thumb for it.
      roundingPx: 1,
      // A row arriving while the pile is folded rings the dot twice (one ring each); the phase
      // words alternate so a second arrival replays it.
      ringMs: 800,
      rings: 2,
      arrivalPhases: Object.freeze(['a', 'b']),
      arrivalAnimation: 'fb-ask-ring',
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
      // DSH Button variants: the main action, a quiet action (Skip), a bordered secondary (Reject, the footer).
      button: Object.freeze({ main: 'primary', quiet: 'ghost', other: 'outline' }),
      css: Object.freeze({
        id: 'fishball-asks-style', root: 'fb-asks', pileHead: 'fb-ask-pile-head', pileToggle: 'fb-ask-pile-toggle',
        beacon: 'fb-ask-beacon', count: 'fb-ask-count', peek: 'fb-ask-peek', chevron: 'fb-ask-chevron',
        fold: 'fb-ask-fold', scroll: 'fb-ask-scroll', rows: 'fb-ask-rows',
        card: 'fb-ask-card', meta: 'fb-ask-meta', glyph: 'fb-ask-glyph', request: 'fb-ask-request', given: 'fb-ask-given',
        hidden: 'fb-ask-visually-hidden', body: 'fb-ask-body', from: 'fb-ask-from', kind: 'fb-ask-kind', source: 'fb-ask-source', time: 'fb-ask-time',
        lead: 'fb-ask-lead', question: 'fb-ask-question', detail: 'fb-ask-detail', label: 'fb-ask-label', quote: 'fb-ask-quote',
        fields: 'fb-ask-fields', options: 'fb-ask-options', option: 'fb-ask-option',
        text: 'fb-ask-text', reason: 'fb-ask-reason', thumb: 'fb-ask-thumb', sheet: 'fb-ask-sheet',
        actions: 'fb-ask-actions', error: 'fb-ask-error', send: 'fb-ask-send', pips: 'fb-ask-pips',
      }),
      // K1's ARGUMENTS_STATUS word for whole arguments (core's AskCard.argumentsStatus, ask-card.d.ts).
      argumentsComplete: 'complete',
      /**
       * UI-FIX-F: the answer boxes' placeholder ink. DSH's own input placeholder token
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
      'plan.hint': 'Typing feedback turns Approve off — send it with Reject.',
      'question.custom': 'Your own answer (optional)',
      'question.skip': 'Skip',
      'question.submit': 'Confirm',
      'question.undo': 'Undo',
      'question.pick.one': 'Pick one',
      'question.pick.any': 'Pick any',
      'question.skipped': 'Skipped',
      'question.sendAnswered': 'Send answered questions',
      'question.sendRefused': 'Nothing was sent: Fishball refused these answers as a whole. Your answers are kept; check the rows and send again.',
      'question.progress': 'Questions answered',
    }
    const zh = {
      waiting: '等你处理',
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
      'plan.hint': '填写反馈后无法批准，请用“拒绝”发送反馈。',
      'question.custom': '你自己的回答（可选）',
      'question.skip': '跳过',
      'question.submit': '确认',
      'question.undo': '撤销',
      'question.pick.one': '单选',
      'question.pick.any': '多选',
      'question.skipped': '已跳过',
      'question.sendAnswered': '发送已回答的问题',
      'question.sendRefused': '没有发送任何回答：Fishball 整体拒绝了这些回答。你的回答已保留，请检查后重新发送。',
      'question.progress': '已回答的问题',
    }

    /**
     * The row glyphs of the refresh (16px line icons): waiting, open, answered, skipped, and a
     * permission, a managed session's question and a plan review. Each is a list of SVG elements.
     */
    const GLYPH = Object.freeze({
      waiting: [['circle', { cx: 8, cy: 8, r: 5.75 }]],
      open: [['circle', { cx: 8, cy: 8, r: 5.75 }], ['circle', { cx: 8, cy: 8, r: 2.5, fill: 'currentColor', stroke: 'none' }]],
      answered: [['circle', { cx: 8, cy: 8, r: 5.75, fill: 'currentColor', fillOpacity: 0.16 }], ['path', { d: 'm5.6 8.1 1.7 1.7 3.2-3.5' }]],
      skipped: [['circle', { cx: 8, cy: 8, r: 5.75 }], ['path', { d: 'M4 12 12 4' }]],
      permission: [['path', { d: 'M8 1.9 12.9 3.7v3.7c0 3-2 5.3-4.9 6.7-2.9-1.4-4.9-3.7-4.9-6.7V3.7z' }], ['path', { d: 'M8 5.4v3' }], ['circle', { cx: 8, cy: 10.4, r: 0.4, fill: 'currentColor' }]],
      'managed-question': [['path', { d: 'M2.75 4.75a2.5 2.5 0 0 1 2.5-2.5h5.5a2.5 2.5 0 0 1 2.5 2.5v3.5a2.5 2.5 0 0 1-2.5 2.5H7l-3 2.6v-2.7a2.5 2.5 0 0 1-1.25-2.4z' }]],
      'plan-review': [['rect', { x: 3, y: 2, width: 10, height: 12, rx: 2.25 }], ['path', { d: 'M5.75 5.5h4.5M5.75 8h4.5M5.75 10.5h2.5' }]],
      chevron: [['path', { d: 'M4.5 6.25 8 9.75l3.5-3.5' }]],
    })
    // The glyph names chosen by state (a marked row uses its markState word, a target's row its kind).
    const GLYPH_NAME = Object.freeze({ waiting: 'waiting', open: 'open', chevron: 'chevron' })
    const SVG = Object.freeze({ viewBox: '0 0 16 16', fill: 'none', stroke: 'currentColor', strokeWidth: 1.4, strokeLinecap: 'round', strokeLinejoin: 'round', 'aria-hidden': true })
    const Icon = ({ name, className }) => h('svg', { ...SVG, className }, GLYPH[name].map(([tag, props], index) => h(tag, { key: index, ...props })))

    const L = ASKS_UI.look
    const C = ASKS_UI.css
    const B = ASKS_UI.box
    const focusRing = 'outline:var(--dsw-focus-ring-width) solid var(--dsw-focus-ring-color, var(--dsw-alias-state-business-primary));outline-offset:-2px'
    const motion = (...properties) => 'transition:' + properties.map((property) => property + ' ' + L.fast + ' ' + L.ease).join(',')
    const css = [
      // The composer's own surface (its fill and panel shadow), a radius one step below its xl, and a
      // thin amber frame: the pile is drawn only while it has rows, so the frame means "something waits".
      `.${C.root}{display:flex;flex-direction:column;max-height:${ASKS_UI.pileHeight};box-sizing:border-box;overflow:hidden;border:1px solid var(${L.frame});border-radius:var(--dsw-radius-lg);background:var(--dsw-specific-input-major);box-shadow:var(--dsw-elevation-panel);color:var(--dsw-alias-label-secondary);font:var(--dsw-font-xs-13)}`,
      `.${C.root} *,.${C.root} *::before,.${C.root} *::after{box-sizing:border-box}`,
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
      // Rows and the footer: the rows scroll between the heading and the footer.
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
      `.${C.card}[data-fishball-ask-marked="answered"] .${C.glyph}{color:var(${L.done})}`,
      `.${C.request}{flex:1;min-width:0;overflow:hidden;text-overflow:ellipsis;white-space:nowrap;color:var(--dsw-alias-label-tertiary)}`,
      `.${C.request} b{font-weight:500;color:var(--dsw-alias-label-primary)}`,
      `.${C.request} i{font-style:normal;padding:0 5px;opacity:.6}`,
      // A marked row: its title drops to secondary ink and the given answer shows on the right.
      `.${C.card}[data-fishball-ask-marked] .${C.request} b{font-weight:400;color:var(--dsw-alias-label-secondary)}`,
      `.${C.given}{flex:0 1 auto;max-width:45%;overflow:hidden;text-overflow:ellipsis;white-space:nowrap;color:var(--dsw-alias-label-tertiary);font:var(--dsw-font-xxs-12)}`,
      // An open row has no tile: its body hangs from the text column on the panel surface.
      `.${C.body}{display:grid;gap:12px;padding:2px 16px 16px ${L.indent}}`,
      `.${C.body}[hidden]{display:none}`,
      `.${C.from}{display:flex;align-items:baseline;flex-wrap:wrap;gap:0 6px;margin-bottom:-6px;color:var(--dsw-alias-label-tertiary);font:var(--dsw-font-xxs-12)}`,
      `.${C.kind}{font-weight:500;color:var(--dsw-alias-label-secondary)}`,
      `.${C.kind}[data-tone="warn"]{color:var(${L.warnLabel})}`,
      `.${C.source}{min-width:0;max-width:100%;overflow:hidden;text-overflow:ellipsis;white-space:nowrap;unicode-bidi:plaintext}`,
      `.${C.time}{margin-inline-start:auto;white-space:nowrap;font-variant-numeric:tabular-nums}`,
      `.${C.hidden}{position:absolute;width:1px;height:1px;margin:-1px;padding:0;overflow:hidden;clip:rect(0 0 0 0);white-space:nowrap;border:0}`,
      `.${C.fields}{display:grid;gap:12px;min-width:0;margin:0;padding:0;border:0}`,
      // A rendered legend sits outside the fieldset's grid, so it carries the grid's gap itself.
      `.${C.lead}{display:grid;gap:2px;padding:0}`,
      `legend.${C.lead}{margin-bottom:12px}`,
      `.${C.question}{display:block;margin:0;white-space:pre-wrap;overflow-wrap:anywhere;color:var(--dsw-alias-label-primary);font:var(--dsw-font-s-strong-14)}`,
      `.${C.detail}{display:block;margin:0;white-space:pre-wrap;color:var(--dsw-alias-label-tertiary);font:var(--dsw-font-xxs-12)}`,
      `.${C.detail} b{font-weight:500;color:var(--dsw-alias-label-secondary)}`,
      `.${C.label}{margin:0 0 4px;color:var(--dsw-alias-label-tertiary);font:var(--dsw-font-xxs-strong-12)}`,
      `.${C.quote}{margin:0;color:var(--dsw-alias-label-secondary)}`,
      `.${C.quote} b{display:block;color:var(--dsw-alias-label-tertiary);font:var(--dsw-font-xxs-strong-12)}`,
      // Options have no radio or checkbox marker: a bordered box, and a picked one in DSH's choice
      // blue (a 1px edge, a wash and a 500 label) so edge, fill and weight carry the state together.
      // The native input still fills the box, transparent, for keyboard and screen-reader semantics.
      `.${C.options}{display:grid;gap:6px}`,
      `.${C.option}{position:relative;display:grid;gap:1px;min-height:${L.rowHeight};padding:7px 12px;border-radius:var(--dsw-radius-sm);box-shadow:inset 0 0 0 .5px var(--dsw-alias-border-l3);cursor:pointer;overflow-wrap:anywhere;${motion('background-color', 'box-shadow')}}`,
      `.${C.option}:hover{background:var(--dsw-alias-interactive-bg-hover);box-shadow:inset 0 0 0 .5px var(--dsw-alias-border-l4)}`,
      `.${C.option} input{position:absolute;inset:0;width:100%;height:100%;margin:0;opacity:0;cursor:pointer}`,
      `.${C.option}:has(input:focus-visible){outline:var(--dsw-focus-ring-width) solid var(${L.pick});outline-offset:2px}`,
      `.${C.option} b{font:var(--dsw-font-xs-13);color:var(--dsw-alias-label-primary)}`,
      `.${C.option} span{font:var(--dsw-font-xxs-12);color:var(--dsw-alias-label-tertiary)}`,
      `.${C.option}[data-selected]{background:color-mix(in srgb,var(${L.pick}) ${L.pickWash},transparent);box-shadow:inset 0 0 0 1px var(${L.pick})}`,
      `.${C.option}[data-selected] b{font-weight:500}`,
      `.${C.option}[data-selected] span{color:var(--dsw-alias-label-secondary)}`,
      // Answer boxes: a minLines floor, growing to maxLines, then scrolling inside (wrapped, never
      // sideways) under an overlay thumb; the native bar is hidden in every browser.
      `.${C.text}{position:relative;border-radius:var(--dsw-radius-sm);background:var(--dsw-alias-bg-layer-3);box-shadow:inset 0 0 0 .5px var(--dsw-alias-border-l4);${motion('box-shadow')}}`,
      `.${C.text}:hover{box-shadow:inset 0 0 0 1px var(--dsw-alias-border-l3)}`,
      `.${C.text}:has(textarea:focus-visible){outline:var(--dsw-focus-ring-width) solid var(${L.pick});outline-offset:2px}`,
      `.${C.reason}{display:block;width:100%;margin:0;padding:${B.pad}px 16px ${B.pad}px 12px;border:0;outline:0;resize:none;background:none;color:var(--dsw-alias-label-primary);font:var(--dsw-font-xs-13);line-height:${B.line}px;min-height:${B.minLines * B.line + 2 * B.pad}px;max-height:${B.maxLines * B.line + 2 * B.pad}px;overflow-x:hidden;overflow-y:hidden;overflow-wrap:anywhere;scrollbar-width:none}`,
      `.${C.reason}[${ASKS_UI.scrollable}]{overflow-y:auto}`,
      `.${C.reason}::-webkit-scrollbar{display:none}`,
      `.${C.reason}::placeholder{color:var(${ASKS_UI.placeholderInk});opacity:1}`,
      `.${C.thumb}{position:absolute;top:0;right:3px;width:5px;border-radius:999px;background:var(${L.thumb});opacity:0;pointer-events:none;transition:opacity 300ms ease,width ${L.fast} ${L.ease}}`,
      // Only a box that overflows has a thumb to show: one that shrank back keeps a stale thumb style.
      `.${C.text}:has(>[${ASKS_UI.scrollable}][${ASKS_UI.scrollbarShown}]) .${C.thumb}{opacity:1;transition-duration:${L.fast}}`,
      `.${C.text}:hover:has(>[${ASKS_UI.scrollable}]) .${C.thumb}{width:7px;background:var(${L.thumbHover})}`,
      `.${C.actions}{display:flex;align-items:center;justify-content:flex-end;flex-wrap:wrap;gap:8px;margin-top:-2px}`,
      // Permission arguments stay code (monospace); a plan reads as prose in the same quiet sheet.
      `.${C.sheet}{margin:0;max-height:10.5em;overflow:auto;padding:8px 12px;border-radius:var(--dsw-radius-sm);background:var(--dsw-alias-bg-module-platform);color:var(--dsw-alias-label-secondary);font:12px/18px var(--ds-font-family-code, monospace);white-space:pre-wrap;overflow-wrap:anywhere}`,
      `.${C.sheet}[data-prose]{max-height:200px;padding:10px 12px;font:var(--dsw-font-xs-13);color:var(--dsw-alias-label-primary)}`,
      `.${C.error}{margin:0;color:var(--dsw-alias-state-error-primary);font:var(--dsw-font-xxs-12)}`,
      // The footer: the progress pips and Send answered questions, below the scrolling rows.
      `.${C.send}{flex:none;display:flex;align-items:center;flex-wrap:wrap;gap:10px;min-height:${L.footHeight};padding:8px 12px 8px 16px;box-shadow:inset 0 .5px 0 var(--dsw-alias-border-l2)}`,
      `.${C.send}>.${C.error}{flex-basis:100%;order:-1}`,
      `.${C.pips}{display:flex;gap:3px;margin-inline-end:auto}`,
      `.${C.pips} i{width:12px;height:3px;border-radius:2px;background:var(--dsw-alias-border-l3);transition:background-color ${L.fold} ${L.ease}}`,
      `.${C.pips} i[data-done]{background:var(${L.done})}`,
      // Reduced motion: nothing moves; an arrival is a steady amber tint of the heading instead.
      `@media (prefers-reduced-motion:reduce){.${C.root},.${C.root} *{transition-duration:0ms !important;animation:none !important}[data-fishball-asks-arrived] .${C.pileToggle}{background:color-mix(in srgb,var(${L.frame}) ${L.arrivalTint},transparent)}}`,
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
     * An answer box's height follows its text (CSS holds it between minLines and maxLines, then it
     * scrolls), measured again on each value and whenever its width changes: rewrapping changes the
     * height, and a box first drawn inside the folded pile has no size until the pile opens. The
     * overlay thumb is placed from the scroll ratio, and shows while the pointer is over the box or
     * it scrolls (until `idleMs` after the last scroll), as an attribute the CSS reads.
     */
    function useGrowingBox(value) {
      const ref = React.useRef(null)
      const thumb = React.useRef(null)
      const place = React.useCallback(() => {
        const box = ref.current
        if (!box || !thumb.current) return
        const { scrollHeight, clientHeight, scrollTop } = box
        if (scrollHeight - clientHeight <= ASKS_UI.roundingPx) return
        const track = clientHeight - 2 * B.thumbInset
        const size = Math.max(B.thumbMin, track * clientHeight / scrollHeight)
        thumb.current.style.height = size + 'px'
        thumb.current.style.transform = 'translateY(' + (B.thumbInset + (track - size) * scrollTop / (scrollHeight - clientHeight)) + 'px)'
      }, [])
      const fit = React.useCallback(() => {
        const box = ref.current
        if (!box || box.clientWidth === 0) return
        box.style.height = 'auto'
        box.style.height = box.scrollHeight + 'px'
        box.toggleAttribute(ASKS_UI.scrollable, box.scrollHeight - box.clientHeight > ASKS_UI.roundingPx)
        place()
      }, [place])
      React.useLayoutEffect(fit, [value, fit])
      React.useEffect(() => {
        const box = ref.current
        if (!box || typeof ResizeObserver !== 'function') return undefined
        let width = box.clientWidth
        const observer = new ResizeObserver(() => { if (box.clientWidth !== width) { width = box.clientWidth; fit() } })
        observer.observe(box)
        return () => observer.disconnect()
      }, [fit])
      const state = React.useRef({ over: false, scrolling: false, idle: undefined })
      React.useEffect(() => () => clearTimeout(state.current.idle), [])
      const show = (patch) => {
        Object.assign(state.current, patch)
        ref.current?.toggleAttribute(ASKS_UI.scrollbarShown, state.current.over || state.current.scrolling)
      }
      const onScroll = () => {
        place()
        clearTimeout(state.current.idle)
        show({ scrolling: true, idle: setTimeout(() => show({ scrolling: false }), B.idleMs) })
      }
      return { box: { ref, onScroll, onPointerEnter: () => show({ over: true }), onPointerLeave: () => show({ over: false }) }, thumb }
    }

    /** A reason, feedback or answer box: grows with its text (useGrowingBox) under an overlay thumb. */
    function AnswerText({ label, value, locked, onChange, maxLength }) {
      const { box, thumb } = useGrowingBox(value)
      return h('div', { className: C.text },
        h('textarea', {
          ...box, className: C.reason, rows: B.rows, value, placeholder: label, 'aria-label': label,
          disabled: locked, maxLength, onChange: (event) => onChange(event.target.value),
        }),
        h('span', { ref: thumb, className: C.thumb, 'aria-hidden': true }))
    }

    // `buttonRef` is passed on as the ref of DSH's Button, which forwards it to its <button>
    // (ui-primitives `forwardRef`); a plain prop, since a function component never receives `ref`.
    function AskAction({ children, buttonRef, ...props }) {
      return h(Button, { ref: buttonRef, type: 'button', size: 'sm', variant: ASKS_UI.button.other, ...props }, children)
    }

    /**
     * A body's question and its quiet subtitle. As a fieldset's `legend` its lines are spans (a
     * legend holds phrasing content only), drawn as blocks.
     */
    function Lead({ question, detail, as = 'div' }) {
      const line = as === 'legend' ? 'span' : 'p'
      return h(as, { className: C.lead },
        h(line, { className: C.question }, question),
        detail ? h(line, { className: C.detail }, detail) : null)
    }

    // The main action last, as DSH's own cards place it.
    const mainLast = (choices) => [...choices].sort((a, b) => Number(a === ASKS_UI.allowChoice) - Number(b === ASKS_UI.allowChoice))

    function PermissionBody({ card, expanded, locked, send, t }) {
      const [reason, setReason] = React.useState('')
      if (!expanded) return null
      return h(React.Fragment, null,
        h(Lead, { question: card.question }),
        // Plain text children: React escapes the target's question, arguments and reason.
        card.arguments == null ? null : h('div', { 'data-fishball-ask-arguments': true },
          h('p', { className: C.label }, t('detail.arguments')),
          h('pre', { className: C.sheet }, card.arguments)),
        card.reason == null ? null : h('p', { className: C.quote, 'data-fishball-ask-reason': true }, h('b', null, t('detail.reason')), card.reason),
        card.argumentsStatus != null && card.argumentsStatus !== ASKS_UI.argumentsComplete
          ? h('p', { className: C.detail, 'data-fishball-ask-incomplete': true }, t('detail.incomplete')) : null,
        h(AnswerText, { label: t('reason'), value: reason, locked, onChange: setReason }),
        h('div', { className: C.actions }, mainLast(card.choices).map((choice) => h(AskAction, {
          key: choice, variant: choice === ASKS_UI.allowChoice ? ASKS_UI.button.main : ASKS_UI.button.other, disabled: locked,
          'data-fishball-ask-choice': choice, onClick: () => send({ [ASKS_UI.handleField]: card.handle, choice, text: reason }),
        }, t('choice.' + choice)))))
    }

    const emptyDraft = Object.freeze({ selected: Object.freeze([]), custom: '' })
    // A mark as a row's draft, and a key comparing drafts as a mark stores them (custom trimmed).
    const draftOf = (item) => ({ selected: item.selected, custom: item.custom ?? emptyDraft.custom })
    const draftKeyOf = (item) => { const { selected, custom } = draftOf(item); return JSON.stringify([selected, custom.trim()]) }

    function QuestionFields({ question, draft, locked, update, t, maxLength }) {
      const group = React.useId()
      const multi = question.multi_select === true
      const pick = t(multi ? 'question.pick.any' : 'question.pick.one')
      const options = question.options ?? []
      // "Pick one / Pick any" leads the subtitle of a question with options, then its own detail.
      const detail = options.length === 0 ? question.detail
        : h(React.Fragment, null, h('b', null, pick), question.detail == null ? null : ASKS_UI.summarySeparator + question.detail)
      return h('fieldset', { className: C.fields, disabled: locked },
        h(Lead, { as: 'legend', question: question.question, detail }),
        options.length === 0 ? null : h('div', { className: C.options, role: multi ? 'group' : 'radiogroup', 'aria-label': pick },
          options.map(({ label, description }, index) => {
            const descriptionId = description ? group + '-description-' + index : undefined
            const picked = draft.selected.includes(label)
            const choose = (event) => {
              const selected = !multi ? [label] : event.target.checked
                ? [...draft.selected, label] : draft.selected.filter((item) => item !== label)
              update({ selected, custom: multi ? draft.custom : '' })
            }
            return h('label', { key: label, className: C.option, 'data-selected': picked || undefined },
              h('input', {
                type: multi ? 'checkbox' : 'radio', name: group, value: label, checked: picked,
                'aria-label': label, 'aria-describedby': descriptionId, onChange: choose,
              }),
              h('b', null, label),
              descriptionId && h('span', { id: descriptionId }, description))
          })),
        // Like DSH's question tool, typing replaces a radio answer but can accompany checked options.
        h(AnswerText, {
          label: t('question.custom'), value: draft.custom, locked, maxLength,
          onChange: (custom) => update({ selected: multi ? draft.selected : emptyDraft.selected, custom }),
        }))
    }

    function QuestionBody({ card, question, expanded, locked, answer, unmark, mark, t }) {
      // A marked answer (a reload included) is the draft the row reopens with, so it can be changed.
      const [draft, setDraft] = React.useState(() => (mark ? draftOf(mark) : emptyDraft))
      // A mark that arrives while the row is mounted (an answer DSH did not deliver, given back
      // marked: markStore.adopt) becomes the draft too. Undo (no mark) keeps the draft as it is.
      // Only a mark that differs from the draft re-renders: a Confirm or Skip from this row already
      // matches it, and an extra render here would rebuild the row after the jump moved focus.
      const markKey = mark ? draftKeyOf(mark) : undefined
      React.useEffect(() => { if (mark && draftKeyOf(draft) !== markKey) setDraft(draftOf(mark)) }, [markKey])
      const { selected, custom } = draft
      const answerText = custom.trim()
      const canSend = selected.length > 0 || answerText !== ''
      // Undo removes its own button, so focus is moved once the row has re-rendered without the
      // mark: to Confirm, or to Skip when the kept draft is empty (an undone Skip) and Confirm is
      // disabled. `undone` counts presses so each one moves it; decided from the draft, not the DOM.
      const confirmRef = React.useRef(null)
      const skipRef = React.useRef(null)
      const [undone, setUndone] = React.useState(0)
      React.useEffect(() => {
        if (undone > 0) (canSend ? confirmRef : skipRef).current?.focus()
      }, [undone])
      if (!expanded) return null
      const post = (item) => answer({ id: question.id, ...item })
      return h(React.Fragment, null,
        h(QuestionFields, { question, draft, locked, update: setDraft, t, maxLength: isQuestion(card) ? undefined : ASKS_UI.managedTextMaxChars }),
        // Skip is the skip wire shape (no selection and no text), whatever the draft holds. Both
        // buttons mark the answer; the panel sends once every question is marked (OpenAsks
        // `answerRow`). Undo, on a marked answer not sent yet, makes the question pending again.
        h('div', { className: C.actions },
          // Undo keeps the typed draft to edit (the user may only want to change it).
          mark && !locked ? h(AskAction, {
            variant: ASKS_UI.button.quiet, 'data-fishball-ask-undo': true,
            onClick: () => { unmark(); setUndone((count) => count + 1) },
          }, t('question.undo')) : null,
          h(AskAction, { buttonRef: skipRef, variant: ASKS_UI.button.quiet, disabled: locked, onClick: () => post({ selected: [...emptyDraft.selected] }) }, t('question.skip')),
          h(AskAction, { buttonRef: confirmRef, variant: ASKS_UI.button.main, disabled: locked || !canSend, onClick: () => post({ selected, ...(answerText ? { custom: answerText } : {}) }) }, t('question.submit'))))
    }

    /**
     * A plan review (one question: the plan as its detail). Approve sends `approve` alone (the
     * connector refuses feedback beside it), so it is disabled while feedback is typed rather than
     * dropping it, and the subtitle says so; Reject keeps the session planning, with the feedback.
     */
    function PlanBody({ card, question, expanded, locked, send, t }) {
      const [feedback, setFeedback] = React.useState('')
      if (!expanded) return null
      const target = answerTarget(card)
      const choice = ASKS_UI.planChoice
      return h(React.Fragment, null,
        h(Lead, { question: question.question, detail: t('plan.hint') }),
        question.detail == null ? null : h('div', { className: C.sheet, 'data-prose': true, 'data-fishball-ask-plan': true }, question.detail),
        h(AnswerText, { label: t('plan.feedback'), value: feedback, locked, onChange: setFeedback, maxLength: ASKS_UI.managedTextMaxChars }),
        h('div', { className: C.actions },
          h(AskAction, { variant: ASKS_UI.button.other, disabled: locked, 'data-fishball-ask-choice': choice.reject, onClick: () => send({ ...target, approve: false, feedback }) }, t('plan.reject')),
          h(AskAction, { variant: ASKS_UI.button.main, disabled: locked || feedback.trim() !== '', 'data-fishball-ask-choice': choice.approve, onClick: () => send({ ...target, approve: true }) }, t('plan.approve'))))
    }

    const isQuestion = (card) => card.kind === ASKS_UI.kind.question
    const isPlanReview = (card) => card.kind === ASKS_UI.kind.planReview
    // Fishball's own question cards answer by cardId; every target's card by its opaque handle.
    const answerTarget = (card) => (isQuestion(card) ? { cardId: card.cardId } : { [ASKS_UI.handleField]: card.handle })
    const bodyOf = (card, question) => {
      if (!question) return PermissionBody
      return isPlanReview(card) ? PlanBody : QuestionBody
    }
    /**
     * One call's identity: Fishball's own card by cardId, a managed one by its handle and offer. A
     * re-offer keeps the handle but may change its questions (core resets the collected answers), so
     * its marks, rows and press must not carry over from the replaced offer.
     */
    const cardKeyOf = (card) => card.cardId ?? JSON.stringify([card.handle, card.offerId])
    // Question IDs are only unique within one call. Keep row, draft and press identity scoped to it.
    const rowsOf = (card) => Array.isArray(card.questions)
      ? card.questions.map((question) => ({ card, question, key: JSON.stringify([cardKeyOf(card), question.id]) }))
      : [{ card, key: card.handle }]
    // A card whose question rows batch their answers (Fishball's own and managed questions); a plan
    // review is one row that acts at once, as a permission does.
    const isBatched = (card) => Array.isArray(card.questions) && !isPlanReview(card)
    // A batched card's sends are one press per card, so every row of it locks while one is in flight.
    const cardPressKeyOf = (card) => JSON.stringify([cardKeyOf(card)])
    // The press a batched card's rows send under: one shared by every own card (they go in one request).
    const sendKeyOf = (card) => (isQuestion(card) ? ASKS_UI.ownSendKey : cardPressKeyOf(card))
    /**
     * A row's title: its header, else the question text (always so for a permission), since a generic
     * "Question" / "Permission" title would leave collapsed rows indistinguishable.
     */
    const titleOf = ({ card, question }) => question?.header?.trim() || (question ?? card).question
    // A mark still fits its question when every picked label is still one of its options.
    const fits = (question, item) => item.selected.every((label) => question.options?.some((option) => option.label === label))
    const isSkipItem = ({ selected, custom }) => selected.length === 0 && !custom
    const markStateOf = (item) => (isSkipItem(item) ? ASKS_UI.markState.skipped : ASKS_UI.markState.answered)
    const isAnswerItem = (item) => item !== null && typeof item === 'object' && typeof item.id === 'string'
      && Array.isArray(item.selected) && item.selected.every((label) => typeof label === 'string')
      && (item.custom === undefined || typeof item.custom === 'string') && (item.sent === undefined || item.sent === true)
    // A mark's wire answer: `sent` is the store's own flag, never posted.
    const wireOf = ({ sent, ...item }) => item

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

    /** The adopted return keys (`ASKS_UI.adoptedKey`), strings only. */
    function readAdopted() {
      try {
        const stored = JSON.parse(readSession(ASKS_UI.adoptedKey) ?? '[]')
        return Array.isArray(stored) ? stored.filter((key) => typeof key === 'string') : []
      } catch { return [] }
    }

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
     * with none. A mark of a question no longer pending, or whose picks are no longer its options, is
     * ignored by `of` and pruned by `keep`. An accepted send flags its marks `sent` instead of
     * dropping them: until the next frame drops those questions, the card still lists them, and they
     * must count as answered (and stay locked) without being sent again.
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
      const of = (card, all = marks) => card.questions.flatMap((question) => {
        const item = all[cardKeyOf(card)]?.[question.id]
        return item && fits(question, item) ? [item] : []
      })
      return Object.freeze({
        get: () => marks,
        subscribe(listener) { listeners.add(listener); return () => listeners.delete(listener) },
        /** A card's marks of its pending questions, in question order (of the snapshot `all`, else the current marks). */
        of,
        /** The marks of `of` not sent yet, as wire answers. */
        unsent: (card, all = marks) => of(card, all).filter((item) => !item.sent).map(wireOf),
        mark(card, item) { set({ ...marks, [cardKeyOf(card)]: { ...marks[cardKeyOf(card)], [item.id]: item } }) },
        /** Removes a card's mark of question `id` (Undo). */
        unmark(card, id) {
          const items = Object.entries(marks[cardKeyOf(card)] ?? {}).filter(([question]) => question !== id)
          set({ ...without(cardKeyOf(card)), ...(items.length ? { [cardKeyOf(card)]: Object.fromEntries(items) } : {}) })
        },
        /** Flags a card's marks of `ids` as sent (after the answer was accepted), adding `extra` items (the footer's fillers) in the same write. */
        sent(card, ids, extra = []) {
          const current = { ...marks[cardKeyOf(card)], ...Object.fromEntries(extra.map((item) => [item.id, item])) }
          const items = Object.entries(current).map(([id, item]) => [id, ids.includes(id) ? { ...item, sent: true } : item])
          set({ ...without(cardKeyOf(card)), [cardKeyOf(card)]: Object.fromEntries(items) })
        },
        /**
         * Marks the answers DSH did not deliver (`card.returnedAnswers`, the user, 2026-11-30: they
         * come back pre-filled and marked, so one press of the footer sends them again). Each return
         * once (its `returnedAt`); it replaces that question's mark, which was flagged sent.
         */
        adopt(cards) {
          const adopted = new Set(readAdopted())
          const current = cards.flatMap((card) => (card.returnedAnswers ?? []).map((item) => ({ card, item, key: JSON.stringify([cardKeyOf(card), item.id, item.returnedAt]) })))
          const fresh = current.filter(({ key }) => !adopted.has(key))
          // Only the returns the frame still lists are remembered, so the stored list never grows past them.
          const kept = current.map(({ key }) => key)
          if (kept.length !== adopted.size || fresh.length > 0) writeSession(ASKS_UI.adoptedKey, kept.length ? JSON.stringify(kept) : null)
          if (fresh.length === 0) return
          let next = marks
          for (const { card, item: { returnedAt, ...answer } } of fresh) next = { ...next, [cardKeyOf(card)]: { ...next[cardKeyOf(card)], [answer.id]: answer } }
          set(next)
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

    function makeDock(ctx, stream, kit, presses, marks) {
      /**
       * One answer POST under press `key`. A stale frame may still show a settled card, so the
       * callers post nothing until the stream is live. Resolves to whether the answer was accepted.
       */
      async function post(key, body, lang) {
        if (presses.get(key).sending) return false
        const { answer, stale } = await presses.run(key, () => kit.press(ASKS_UI.answer, body),
          (reply) => ({ refused: kit.refusalText(reply, lang) }))
        return !stale && kit.refusalText(answer, lang) === null
      }

      /**
       * Sends the batched `cards`' unsent marks: every own card in ONE request (core delivers it to
       * Fishball as one message, all or nothing), and each managed card in its own request (to its
       * session). Accepted marks are flagged sent (markStore); a refused send keeps its marks.
       * `fillOf(card, items)` adds answers for a managed card's unmarked questions (the footer's
       * `notAnsweredYet`); once accepted they are recorded as sent marks too, so those rows stay
       * locked until the frame drops the answered card.
       */
      function sendMarks(cards, lang, fillOf = () => []) {
        const pending = cards.map((card) => ({ card, items: marks.unsent(card) })).filter(({ items }) => items.length > 0)
        // One request under `pressKey` for the `parts` it answers; flags them sent once accepted.
        const send = (pressKey, body, parts) => void post(pressKey, body, lang).then((sent) => {
          if (!sent) return
          for (const { card, items, filled = [] } of parts) marks.sent(card, [...items, ...filled].map(({ id }) => id), filled)
        })
        const own = pending.filter(({ card }) => isQuestion(card))
        if (own.length > 0) send(ASKS_UI.ownSendKey, { [ASKS_UI.cardsField]: own.map(({ card, items }) => ({ cardId: card.cardId, answers: items })) }, own)
        for (const { card, items } of pending.filter(({ card: other }) => !isQuestion(other))) {
          const filled = fillOf(card, items)
          send(cardPressKeyOf(card), { ...answerTarget(card), answers: [...items, ...filled] }, [{ card, items, filled }])
        }
      }

      // A managed card's unmarked questions, answered "not answered yet" (the footer, decision 2 B).
      const notAnsweredOf = (card) => card.questions
        .filter(({ id }) => !marks.of(card).some((mark) => mark.id === id))
        .map(({ id }) => ({ id, selected: [], custom: ASKS_UI.notAnsweredYet }))

      // A send's refusal for one press key, beside the bottom button. The one send of every own card
      // is all or nothing (the user, 2026-11-30, decision 3), so it says first that nothing went.
      function SendRefusal({ pressKey, t, lang }) {
        const { refused } = kit.usePress(presses, pressKey)
        if (refused === null) return null
        const text = pressKey === ASKS_UI.ownSendKey ? kit.joinSentences(lang, t('question.sendRefused'), refused) : refused
        return h('p', { className: C.error, role: 'alert' }, text)
      }

      /** What a marked row shows on its right: the given answer, or "Skipped". */
      const givenOf = (item, t) => (isSkipItem(item) ? t('question.skipped') : [...item.selected, ...(item.custom ? [item.custom] : [])].join(ASKS_UI.choiceSeparator))

      function AskRow({ row: { card, question, key }, expanded, toggle, t, stale, lang, answerRow, jump }) {
        const panelId = React.useId()
        const toggleRef = React.useRef(null)
        // Press state outlives the dock: remounts cannot unlock an in-flight answer. A batched card's
        // rows share their send's press (every own card's one, or the managed card's), since one
        // request answers several of them.
        const pressKey = isBatched(card) ? sendKeyOf(card) : key
        // A batched row's send is panel-wide (it may answer cards whose rows are folded), so its
        // refusal is shown once, beside the footer (SendRefusal), never only in whichever row is
        // open; a permission or plan review row shows its own refusal here.
        const { sending, refused: lastRefusal } = kit.usePress(presses, pressKey)
        const refused = isBatched(card) ? null : lastRefusal
        const marked = React.useSyncExternalStore(marks.subscribe, () => (question ? marks.of(card).find(({ id }) => id === question.id) : undefined))
        const markState = marked ? markStateOf(marked) : undefined
        // A sent answer waits for the frame that drops its row; it cannot be changed meanwhile.
        const locked = sending || stale || marked?.sent === true
        const send = (body) => (stale ? undefined : post(pressKey, body, lang))
        // A jump to this row (`jump` counts them): show its top and put focus on its title button.
        React.useEffect(() => {
          if (!jump) return
          // Only the pile's own scroller moves (scrollIntoView would also scroll the transcript and page).
          const row = toggleRef.current
          const scroller = row?.closest('.' + C.scroll)
          if (row && scroller) scroller.scrollTop += row.getBoundingClientRect().top - scroller.getBoundingClientRect().top
          row?.focus({ preventScroll: true })
        }, [jump])
        const kind = card.kind ?? ASKS_UI.kind.permission
        // The collapsed row shows only this title line; the question text appears once expanded.
        const header = titleOf({ card, question })
        // A target's card names its session; only Fishball's own cards have no source.
        const session = card.sessionTitle ?? (card.source ? card.sessionId : ASKS_UI.ownSessionLabel)
        const request = session + ASKS_UI.summarySeparator + header
        const source = card.source?.name ?? t('dsh.unnamed')
        // A marked row (any batched card) shows its progress, an open row that it is open; otherwise
        // Fishball's own question waits, and a target's row shows what it is.
        const glyph = markState ?? (expanded ? GLYPH_NAME.open : (isQuestion(card) ? GLYPH_NAME.waiting : kind))
        const dot = h('span', { 'aria-hidden': true }, ASKS_UI.dot)
        return h('div', {
          className: C.card,
          'data-fishball-ask': card.handle,
          'data-fishball-ask-question': question?.id,
          'data-fishball-ask-state': card.state, 'data-fishball-ask-kind': kind,
          'data-fishball-ask-marked': markState,
          'data-fishball-ask-expanded': expanded || undefined,
        },
        h('button', {
          ref: toggleRef, className: C.meta, type: 'button', 'aria-expanded': expanded, 'aria-controls': panelId,
          onClick: toggle,
        },
        h('span', { className: C.glyph }, h(Icon, { name: glyph })),
        // No per-row count: a row holds exactly one question or one permission request.
        h('span', { className: C.request, title: request }, session, h('i', { 'aria-hidden': true }, ASKS_UI.dot), h('b', null, header)),
        marked && h('span', { className: C.given }, givenOf(marked, t)),
        h(Icon, { name: GLYPH_NAME.chevron, className: C.chevron })),
        h('div', { className: C.body, id: panelId, hidden: !expanded },
          expanded && h('div', { className: C.from },
            h('span', { className: C.kind, 'data-tone': kind === ASKS_UI.kind.permission ? 'warn' : undefined }, t('header.' + kind)),
            card.source && h(React.Fragment, null, dot, h('span', { className: C.source, title: source, 'data-fishball-ask-source': card.source?.targetId },
              h('span', { className: C.hidden }, t('dsh')), source)),
            dot, h('span', null, session),
            h('time', { className: C.time }, new Date(card.askedAt).toLocaleString(ASKS_UI.timeLocale[lang]))),
          // Keep the draft owner mounted while removing collapsed controls from the tab order.
          h(bodyOf(card, question), { card, question, expanded, locked, send, t, mark: marked, answer: (item) => answerRow(card, item), unmark: () => marks.unmark(card, question.id) }),
          expanded && refused !== null ? h('p', { className: C.error, role: 'alert' }, refused) : null))
      }

      /** One pip per pending question of the pile's batched cards; marked ones are done. */
      function Progress({ cards, all, t }) {
        const pips = cards.flatMap((card) => {
          const done = new Set(marks.of(card, all).map(({ id }) => id))
          return rowsOf(card).map(({ question, key }) => ({ key, done: done.has(question.id) }))
        })
        const done = pips.filter((pip) => pip.done).length
        return h('span', { className: C.pips, role: 'progressbar', 'aria-label': t('question.progress'), 'aria-valuemin': 0, 'aria-valuemax': pips.length, 'aria-valuenow': done },
          pips.map((pip) => h('i', { key: pip.key, 'data-done': pip.done || undefined })))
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
        const markedCards = batched.filter((card) => marks.unsent(card, allMarks).length > 0)
        // The distinct sends of the batched cards (one for every own card, one per managed card).
        const sendKeys = [...new Set(batched.map(sendKeyOf))]
        // The pile's question rows (of batched cards) with no mark yet, top to bottom.
        const unmarkedRows = () => rows.filter(({ card, question }) => isBatched(card) && !marks.of(card).some(({ id }) => id === question.id))
        /**
         * A question row's Confirm or Skip (the user, 2026-11-29; reworked 2026-11-30: "send only
         * after ALL waiting questions are answered or skipped", as ONE message). The answer is only
         * marked. Fishball's own cards are sent together (one message) once every own question in
         * the panel is marked, a question that arrives mid-answer included; a managed-session
         * question row does not hold that message back, since its answer goes to its own session.
         * Managed rows keep staging's rule: they are sent once every question row in the panel is
         * marked. Then, or otherwise, the panel's first unmarked question opens, whichever card.
         */
        const answerRow = (card, item) => {
          if (stale) return
          marks.mark(card, item)
          const unmarked = unmarkedRows()
          if (unmarked.length === 0) sendMarks(batched, lang)
          else if (isQuestion(card) && !unmarked.some((row) => isQuestion(row.card))) sendMarks(batched.filter(isQuestion), lang)
          const next = unmarked[0]
          if (next === undefined) return
          setAccordion({ multiple, expanded: next.key })
          setJump(({ count }) => ({ key: next.key, count: count + 1 }))
        }
        // The pile's bottom button (the user, 2026-11-30, decision 2): what is marked so far; a managed
        // card it sends answers its unmarked questions "not answered yet", since its call needs all.
        const sendMarked = () => { if (!stale) sendMarks(batched, lang, notAnsweredOf) }
        // One bottom press at a time: it stays disabled while any send is in flight.
        const anySending = React.useSyncExternalStore(presses.subscribe, () => sendKeys.some((pressKey) => presses.get(pressKey).sending))
        // Folded, the heading names what waits: the row titles as one quiet line.
        const peek = rows.map(titleOf).join(ASKS_UI.summarySeparator)
        return h('section', {
          className: [kit.css.dock, C.root].join(' '), 'aria-label': t('waiting'), 'data-fishball-asks': true,
          'data-fishball-asks-open': pileOpen || undefined,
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
          // Rows stay mounted while the pile is folded, so typed drafts survive folding it.
          h('div', { id: rowsId, className: C.fold, hidden: !pileOpen, 'data-fishball-asks-rows': true },
            h('div', { className: C.scroll },
              rows.map((row) => h(AskRow, {
                key: row.key, row, t, stale, lang, expanded: expanded === row.key, answerRow,
                jump: jump.key === row.key ? jump.count : 0,
                toggle: () => setAccordion({ multiple, expanded: expanded === row.key ? null : row.key }),
              }))),
            // The footer only where answers batch: the progress pips and the send of what is marked.
            batched.length === 0 ? null : h('div', { className: C.send },
              // Only a send whose marks are still unsent shows its refusal: the shared own-card key
              // would otherwise keep an old card's refusal beside cards filed later.
              [...new Set(markedCards.map(sendKeyOf))].map((pressKey) => h(SendRefusal, { key: pressKey, pressKey, t, lang })),
              h(Progress, { cards: batched, all: allMarks, t }),
              h(AskAction, {
                variant: ASKS_UI.button.other, 'data-fishball-asks-send': true, onClick: sendMarked,
                disabled: stale || anySending || markedCards.length === 0,
              }, t('question.sendAnswered')))))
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
        // judged by a live frame that names the manager only: a stale one, none yet, or one sent
        // while core's manager is not ready (it lists no own card then) may omit a card still open.
        React.useEffect(() => {
          if (health !== kit.HEALTH.live || frame === NO_FRAME || managerSessionId == null) return
          const open = cards.filter((card) => card.state === ASKS_UI.openState && isBatched(card))
          marks.keep(open)
          marks.adopt(open)
        }, [cards, health, frame, managerSessionId])
        return rows.length ? h(OpenAsks, { key: sessionId, rows, t, lang, health, pileOpen, togglePile, arrived }) : null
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
        }, makeDock(ctx, stream, kit, kit.pressStore(), markStore()))), 'fishball asks: card dock')
      }
      return Object.freeze({ name: ASKS_UI.name, inject: ['slots', 'locale'], apply })
    }

    return { asksPart }
  },
})