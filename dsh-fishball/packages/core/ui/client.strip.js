/**
 * Fishball's DSH targets in the sidebar, browser half (MULTI-3; PLAN-MULTI §6.1, D03, Q01, Q08, Q09,
 * Q12; first the chat-top status strip, F-WIRE). A package-local chunk of fishball-ui's client (DSH
 * serves only flat `client.<name>.js` chunks, CLIENT_CHUNK, both SDKs); client.js starts `stripPart`.
 *
 * It draws what fishball-ui's Node row serves (src/status/route.js: `targetsView` of core's status
 * snapshot, one SSE frame per change) as the content of DSH's own `sidebar.workspaces` slot, at a
 * stronger priority than DSH's workspace browser and fishball-page's fail-closed Empty occupant, so
 * the sidebar keeps its native owner, shell, toggle, rail and drawer and only its content region is
 * Fishball's (PLAN-MULTI §6.1). There is no chat-top card any more (D03).
 *
 * The whole list is one line until it is opened (the owner, 2026-12-25): a button with the title and the
 * most urgent state among the targets (`summaryOf`), or, in the rail, one dot. Folded when the page loads,
 * then as last left while the page lives, as the targets' own rows. fishball-page gives the height this frees
 * to the Project sessions (`folded` below); opened, the two share the sidebar as before.
 *
 * Every target is a row: its name as plain text (D06; never HTML), or Q01's placeholder, and its
 * state's dot and badge. Every row is collapsed when the page loads. Pressing one expands its running
 * sessions and its details inline in the sidebar, no modal (Q08), until it is pressed again; the other
 * rows stay as they are. Expanding is a view selection only (Q09): it sends nothing and sets no
 * routing default. The details hold why, the address (the URL is shown only here, Q01), the
 * contributed-tool count with zero shown, the live-name capability, the target's control (Connect /
 * Cancel), Retry when failed, its pairing warning and choices, and a way to core's settings page,
 * where targets are added, removed and edited. Every press names the stable `targetId` (core's
 * `SEAM_TARGETS.route`). Connect opens the approval page in a new tab with no link back to this
 * page, and also shows it as a link (a browser may block an open after an await unnoticed).
 *
 * Under an expanded target's row (the owner, 2026-12-24), its running managed sessions (`targetsView`
 * `sessions`: the sessions this Fishball started or was handed on that DSH, while they run): each a running dot and its title as plain text (D06). The list is named by its
 * heading for assistive technology only, as DSH's sidebar nests sessions under a workspace without
 * a caption. The items are not controls: the session lives on the remote DSH, so there is nothing
 * here to open. The list goes once no session runs, and while the stream is not live (it would be
 * a stale claim that something runs).
 *
 * In the rail (collapsed sidebar) the list is one dot per target, which expands the sidebar to that
 * target. A lost stream (kit HEALTH) keeps the rows readable, drops the cached states and controls,
 * and shows the kit's notice with Reconnect.
 *
 * A live change of a target's state (row 12, DESIGN §41.4 Q4, U09) replaces its label once in place
 * with the ask deck's drop-in spring (kit `useStateSwap`): the row's dot and badge, or the rail's
 * dot. Rows are keyed by `targetId`, so the row, its button, its details and the selection stay
 * what they were; the replacement sends nothing and selects nothing.
 */
window.__ModuleLoader__.load({
  id: 'fishball-ui',
  chunk: 'client.strip.js',
  factory(require) {
    const React = require('react')
    const { Button, Checkbox, StateDot, Tag, Tooltip, IconChevronDownOutlineRegular, IconChevronRightOutlineRegular, IconRefreshOutlineRegular, IconSlidersTwoOutlineRegular } = require('@deepseek-ai/dsh-client-ui-primitives')
    const h = React.createElement

    /**
     * The connected badge's ink (UI-FIX-F), DSH tokens only: half the success colour, half the
     * theme's primary label, 5.7:1 (light) / 6.8:1 (dark) on the badge, as the old strip measured.
     */
    const SUCCESS_INK = 'color-mix(in srgb,var(--dsw-alias-state-success-primary) 50%,var(--dsw-alias-label-primary))'
    const TARGETS_UI = Object.freeze({
      name: 'fishball-ui: targets',
      slot: 'sidebar.workspaces',
      /**
       * Stronger (lower) than DSH's workspace browser (0) and fishball-page's Empty shadow (-1, its
       * `PAGE.priority`), so the list wins while this part runs and the page's Empty takes the slot
       * back, never the native browser, when it stops (PLAN-MULTI §6.1).
       */
      priority: -2,
      // Core's target routes (`SEAM_TARGETS.route`), page-relative; restated: a chunk imports no
      // module. The list's own view is the page stream's `strip` topic (kit `topicStream`).
      route: Object.freeze({
        connect: 'api/fishball/targets/connect', cancel: 'api/fishball/targets/cancel', retry: 'api/fishball/targets/retry',
        pairing: 'api/fishball/targets/pairing', targetIdField: 'targetId',
      }),
      // `SEAM_STATUS.control` and the `approval-url` ConnectBegin outcome (K3a connect.d.ts).
      action: Object.freeze({ connect: 'connect', cancel: 'cancel' }),
      approvalOutcome: 'approval-url',
      webSchemes: Object.freeze(['https:', 'http:']),
      open: Object.freeze({ target: '_blank', features: 'noopener', rel: 'noopener noreferrer' }),
      /** A rail dot's name: the target's shown name and its state, for the tooltip and assistive technology. */
      railLabel: (name, badge) => `${name} · ${badge}`,
      /** A pairing press's key: the target and its current warning (`pairingView` `key`). */
      pairingPressKey: (targetId, warningKey) => JSON.stringify([targetId, warningKey]),
      css: Object.freeze({
        id: 'fishball-targets-style', root: 'fb-targets', head: 'fb-targets-head', list: 'fb-targets-list', item: 'fb-target',
        row: 'fb-target-row', name: 'fb-target-name', badge: 'fb-target-badge', chevron: 'fb-target-chevron', details: 'fb-target-details',
        line: 'fb-target-line', label: 'fb-target-label', url: 'fb-target-url', actions: 'fb-target-actions', link: 'fb-target-link',
        notice: 'fb-targets-notice', empty: 'fb-targets-empty', rail: 'fb-targets-rail', dot: 'fb-targets-dot', pairing: 'fb-target-pairing', error: 'fb-target-error',
        sessions: 'fb-target-sessions', session: 'fb-target-session', sessionTitle: 'fb-target-session-title', sessionDot: 'fb-target-session-dot',
        look: 'fb-target-look', fold: 'fb-targets-fold', title: 'fb-targets-title', summary: 'fb-targets-summary', body: 'fb-targets-body',
      }),
      /** On the list's element while it is one line; fishball-page's sidebar split reads it (SIDEBAR `targetsFolded`, restated there). */
      folded: 'data-fishball-targets-folded',
      /**
       * What the line says, the first that is true of some target: a warning waits for the owner, then the states
       * (`SEAM_TARGETS.state`) from the most to the least urgent. `share`: how many of the targets it is true of.
       */
      summary: Object.freeze({
        waiting: 'waiting', order: Object.freeze(['failed', 'connecting', 'not-set', 'connected']),
        tone: Object.freeze({ tag: 'warning', dot: 'warning', ink: null }), attribute: 'data-fishball-targets-summary',
        text: (word, count, total) => (total > 1 ? `${word} ${count}/${total}` : word),
        label: (title, text) => (text === null ? title : `${title} · ${text}`),
      }),
      /**
       * Opening and folding the list: the sidebar's two halves move to their new share on the live-change spring
       * (DESIGN §41.4; fishball-page SURFACE, restated), the content fading in or out with them. `leaving` keeps the
       * content drawn until it is gone.
       */
      foldMotion: Object.freeze({
        ms: 420, zeta: 0.9, hz: 3.2, samples: 42, msPerSecond: 1000, dyPx: 8, leaving: 'data-fishball-targets-leaving',
        sidebar: '[data-slot="sidebar"]>*', region: ':has([data-slot="sidebar.workspaces"])', foot: ':has([data-slot="sidebar.settings"])',
      }),
      /**
       * A listed session's StateDot by its state (`SEAM_TARGETS.sessionState`, restated), as DSH's own
       * session row draws it (dsh-client-ui-workspace Rows.tsx `sessionStatuses`): running spins
       * (`ongoing`); waiting on the owner is the amber `warning` dot, never a spinner.
       */
      sessionDot: Object.freeze({ running: 'ongoing', waiting: 'warning' }),
      sessionStateAttribute: 'data-fishball-target-session-state',
      /**
       * Each public state's look (`SEAM_TARGETS.state`): DSH's Tag tone and StateDot state, and the
       * badge ink where DSH's Tag tone alone is too faint (UI-FIX-F). An unknown state draws failed,
       * as `targetsView` itself does; a lost stream draws the quiet `stale` look, which claims nothing.
       */
      tone: Object.freeze({
        connected: Object.freeze({ tag: 'success', dot: 'done', ink: SUCCESS_INK }),
        connecting: Object.freeze({ tag: 'info', dot: 'ongoing', ink: null }),
        failed: Object.freeze({ tag: 'danger', dot: 'error', ink: null }),
        'not-set': Object.freeze({ tag: 'neutral', dot: 'idle', ink: null }),
      }),
      staleTone: Object.freeze({ tag: 'outline', dot: 'idle', ink: null }),
      fallbackTone: 'failed',
      /** `SEAM_TARGETS.state.connecting`: the one state in which an approval link belongs to a live attempt. */
      connectingState: 'connecting',
      tooltip: Object.freeze({ side: 'right', portal: true }),
      // Connect is the details' call to action; Cancel only backs out of an attempt.
      buttonVariant: Object.freeze({ connect: 'primary', cancel: 'outline' }),
      icon: 14,
      /** The list's heading before any frame arrived (`targetsView`'s `title`, src/status/text.js; restated). */
      title: Object.freeze({ en: 'DSH targets', zh: 'DSH 目标' }),
      /**
       * A label's state replacement (U09): the marker a target's element (its list item, or its rail
       * dot) carries while the replacement plays, so each one is countable; the deck motion's effect.
       */
      swap: Object.freeze({ attribute: 'data-fishball-target-swapping', motion: 'fishball-ui: targets: motion' }),
    })
    const inkRule = (state, ink) => `:is(.${TARGETS_UI.css.item}[data-fishball-target-state="${state}"],.${TARGETS_UI.css.summary}[${TARGETS_UI.summary.attribute}="${state}"]) .${TARGETS_UI.css.badge}{color:${ink};box-shadow:inset 0 0 0 1px ${ink}}`
    const C = TARGETS_UI.css
    // DSH's own sidebar geometry (dsh-client-ui-sidebar): 36px rows, md radius, the hover fill, the
    // tertiary section caption; DSH tokens only, so both themes follow.
    const css = [
      // At most one sidebar viewport tall (DSH's scroll region is a size container), as DSH's own workspace
      // section: the region's grid row is sized by its content, so without a cap this list never overflows
      // itself. No overscroll containment: past the list's ends the panels above it scroll.
      `.${C.root}{display:flex;flex-direction:column;flex:none;max-height:100cqh;box-sizing:border-box;overflow-y:auto;padding:4px 0 8px}`,
      `.${C.head}{display:flex;flex:none;padding:0 8px 0 4px}`,
      `.${C.fold}{display:flex;align-items:center;gap:8px;width:100%;min-width:0;min-height:36px;box-sizing:border-box;padding:6px 8px;border:none;border-radius:var(--dsw-radius-md);background:none;font:var(--dsw-font-xxs-strong-12);color:var(--dsw-alias-label-tertiary);text-align:left;cursor:pointer}`,
      `.${C.fold}:hover{background:var(--dsw-alias-interactive-bg-hover)}`,
      `.${C.fold}:focus-visible{outline:var(--dsw-focus-ring-width) solid var(--dsw-focus-ring-color,var(--dsw-alias-state-business-primary));outline-offset:-2px}`,
      `.${C.title}{flex:1;min-width:0;overflow:hidden;text-overflow:ellipsis;white-space:nowrap}`,
      `.${C.summary}{display:inline-flex;align-items:center;gap:8px;flex:none;font-variant-numeric:tabular-nums}`,
      `.${C.root}[${TARGETS_UI.folded}]{padding-bottom:4px}`,
      `.${C.body}{display:flex;flex-direction:column;flex:none;min-width:0}`,
      `.${C.root}[${TARGETS_UI.folded}]:not([${TARGETS_UI.foldMotion.leaving}])>.${C.body}{display:none}`,
      `.${C.list}{display:flex;flex-direction:column;gap:2px;flex:none;padding:0 8px 0 4px;margin:0;list-style:none}`,
      `.${C.item}{border-radius:var(--dsw-radius-md);min-width:0}`,
      `.${C.item}[data-open]{background:var(--dsw-alias-interactive-bg-hover)}`,
      `.${C.row}{display:flex;align-items:center;gap:8px;width:100%;min-height:36px;box-sizing:border-box;padding:6px 8px;border:none;border-radius:var(--dsw-radius-md);background:none;color:var(--dsw-alias-label-primary);font:var(--dsw-font-s-14);text-align:left;cursor:pointer}`,
      `.${C.row}:hover{background:var(--dsw-alias-interactive-bg-hover)}`,
      `.${C.row}:focus-visible{outline:var(--dsw-focus-ring-width) solid var(--dsw-focus-ring-color,var(--dsw-alias-state-business-primary));outline-offset:-2px}`,
      // A long, RTL or Unicode name is cut visually; its full text stays its accessible name and title.
      `.${C.name}{flex:1;min-width:0;overflow:hidden;text-overflow:ellipsis;white-space:nowrap;unicode-bidi:plaintext}`,
      `.${C.name}[data-placeholder]{color:var(--dsw-alias-label-secondary);font-style:italic}`,
      // A moving part of a label (U09): a box of its own, as a transform moves no inline box.
      `.${C.look}{display:inline-flex;align-items:center;flex:none}`,
      `.${C.chevron}{flex:none;display:inline-flex;color:var(--dsw-alias-label-tertiary)}`,
      `.${C.details}{display:grid;gap:6px;padding:2px 10px 10px 26px;font:var(--dsw-font-xxs-12);color:var(--dsw-alias-label-secondary)}`,
      `.${C.line}{margin:0;overflow-wrap:anywhere}`,
      `.${C.label}{margin:0;font:var(--dsw-font-xxs-strong-12);color:var(--dsw-alias-label-tertiary)}`,
      `.${C.url}{margin:0;padding:4px 6px;border-radius:var(--dsw-radius-sm);background:var(--dsw-alias-bg-module-platform);font-family:var(--ds-font-family-code,monospace);min-width:0;overflow:hidden;text-overflow:ellipsis;white-space:nowrap}`,
      `.${C.actions}{display:flex;align-items:center;flex-wrap:wrap;gap:6px;padding-top:2px}`,
      `.${C.link}{color:var(--dsw-alias-link);text-decoration:none}`,
      `.${C.link}:hover{text-decoration:underline}`,
      // A target's running sessions: indented under its row as the details are, one quiet line each.
      `.${C.sessions}{display:grid;gap:2px;margin:0;padding:0 10px 6px 26px;list-style:none}`,
      `.${C.session}{display:flex;align-items:center;gap:8px;min-width:0;min-height:24px;font:var(--dsw-font-xs-13);color:var(--dsw-alias-label-secondary)}`,
      `.${C.sessionDot}{display:inline-flex;flex:none}`,
      `.${C.sessionTitle}{flex:1;min-width:0;overflow:hidden;text-overflow:ellipsis;white-space:nowrap;unicode-bidi:plaintext}`,
      `.${C.pairing}{display:grid;gap:6px;padding:8px;border-radius:var(--dsw-radius-sm);background:var(--dsw-alias-state-warn-tertiary);color:var(--dsw-alias-label-secondary)}`,
      `.${C.error}{margin:0;color:var(--dsw-alias-state-error-primary)}`,
      `.${C.notice}{display:grid;gap:4px;margin:0 8px 6px 4px;padding:8px 10px;border-radius:var(--dsw-radius-md);background:var(--dsw-alias-state-warn-tertiary);font:var(--dsw-font-xxs-12);color:var(--dsw-alias-label-secondary)}`,
      `.${C.notice}>p{margin:0}`,
      `.${C.empty}{display:grid;justify-items:start;gap:8px;margin:2px 8px 0 4px;padding:10px 12px;border-radius:var(--dsw-radius-md);border:.5px dashed var(--dsw-alias-border-l3);font:var(--dsw-font-xxs-12);color:var(--dsw-alias-label-secondary)}`,
      `.${C.empty}>p{margin:0}`,
      `.${C.body}>[data-fishball-stream-notice]{margin:0 8px 6px 4px;border-radius:var(--dsw-radius-md)}`,
      // The rail: one 36px cell per target, as DSH's own rail rows.
      `.${C.rail}{display:flex;flex-direction:column;align-items:center;gap:12px;overflow-y:auto;min-height:0;padding:4px 0}`,
      `.${C.dot}{display:inline-flex;align-items:center;justify-content:center;width:36px;height:36px;border:none;border-radius:var(--dsw-radius-md);background:none;cursor:pointer}`,
      `.${C.dot}:hover{background:var(--dsw-alias-interactive-bg-hover)}`,
      ...Object.entries(TARGETS_UI.tone).filter(([, tone]) => tone.ink !== null).map(([state, tone]) => inkRule(state, tone.ink)),
    ].join('')
    /**
     * The `strip` topic for every mounted list (kit `topicStream`, R-FIX-FUI health), on the page's
     * one connection, drawn in the page's language (`use`).
     */
    const targetsStream = (kit) => kit.topicStream({
      topic: kit.topic.strip,
      valid: (next) => next !== null && typeof next === 'object' && Array.isArray(next.targets) && Array.isArray(next.notices),
    })

    /** One press on core's target route `path` with `{targetId, ...fields}` (kit `press`: `{status, body}`). */
    const post = (kit, path, targetId, fields = {}) => kit.press(path, { [TARGETS_UI.route.targetIdField]: targetId, ...fields })
    /** Connect's approval URL from its answer, web addresses only (defence in depth), else undefined. */
    function approvalUrlOf(answer) {
      if (answer?.outcome !== TARGETS_UI.approvalOutcome || typeof answer.url !== 'string' || !URL.canParse(answer.url)) return undefined
      return TARGETS_UI.webSchemes.includes(new URL(answer.url).protocol) ? answer.url : undefined
    }

    const toneOf = (target, live) => (live ? TARGETS_UI.tone[target.state] ?? TARGETS_UI.tone[TARGETS_UI.fallbackTone] : TARGETS_UI.staleTone)
    /**
     * Row 12 (U09): one label replacement per live change of `target`'s own state, by its stable id
     * (the caller is keyed by `targetId`, never by position or label text). Only a live frame counts:
     * a stale stream's placeholder look is never a state and never the baseline, so coming back with
     * the last live state plays nothing and with another state plays once. A re-sent frame, a
     * language change (the badge word follows the state) and any other field leave `state` as it is.
     * `labelMotion` is the list's `{allowed, cardMotion}`; `marker` carries the swapping attribute.
     */
    const useLabelSwap = (kit, labelMotion, target, live, marker, moving) => kit.useStateSwap({
      value: target?.state ?? null, ready: live && target != null, allowed: labelMotion.allowed, cardMotion: labelMotion.cardMotion,
      marker, moving, attribute: TARGETS_UI.swap.attribute,
    })
    /** A target's shown name: the server's resolved name as text, or Q01's placeholder. */
    const shownName = (target) => target.name ?? target.placeholder

    /**
     * One target's pairing: the warning lines, the box (Continue only once ticked, R-ID-07) and the
     * choices. Keyed by the warning (`pairingView` `key`), so a new warning starts unticked and with
     * no failure (R-FIX-FUI); its press state is the part's (`presses`, keyed by the target and that
     * warning), so a remount keeps it locked.
     */
    function Pairing({ kit, lang, presses, targetId, view, locked: streamLocked }) {
      const [ticked, setTicked] = React.useState(false)
      const pressKey = TARGETS_UI.pairingPressKey(targetId, view.key)
      const { sending, refused } = kit.usePress(presses.pairing, pressKey)
      const locked = sending || streamLocked
      // The pairing's own sentence first (R-FIX-FUI), then why core refused it.
      const press = (choice) => presses.pairing.run(pressKey, () => post(kit, TARGETS_UI.route.pairing, targetId, { choice, confirmed: ticked }),
        (answer) => { const why = kit.refusalText(answer, lang); return { refused: why === null ? null : kit.joinSentences(lang, view.failed, why) } })
      return h('div', { className: C.pairing, 'data-fishball-pairing': view.state },
        h('p', { className: C.label }, view.title),
        view.lines.map((line) => h('p', { key: line.kind, className: C.line, 'data-fishball-pairing-line': line.kind }, line.text)),
        view.confirm === null ? null : h('div', { 'data-fishball-pairing-confirm': true },
          h(Checkbox, { checked: ticked, disabled: locked, label: view.confirm, onChange: (on) => setTicked(on === true) })),
        view.choices.length === 0 ? null : h('div', { className: C.actions },
          view.choices.map((entry, index) => h(Button, {
            key: entry.choice, type: 'button', size: 'sm', variant: index === 0 ? 'primary' : 'outline',
            disabled: locked || (entry.needsConfirm && !ticked), 'data-fishball-pairing-choice': entry.choice,
            onClick: () => void press(entry.choice),
          }, entry.label))),
        refused === null ? null : h('p', { className: C.error, role: 'alert', 'data-fishball-pairing-failed': true }, refused))
    }

    /**
     * One target's inline details (Q08). `live` false locks every control, and the pairing warning
     * stays readable under the stream notice (R-FIX-FUI: what was asked stays readable).
     */
    function Details({ ctx, kit, lang, presses, target, words, live, id }) {
      const { sending, refused, approvalUrl } = kit.usePress(presses.target, target.targetId)
      const locked = sending || !live
      const act = async (path) => {
        const { answer, stale } = await presses.target.run(target.targetId, () => post(kit, path, target.targetId),
          (reply) => ({ refused: kit.refusalText(reply, lang), approvalUrl: approvalUrlOf(reply.body) }))
        // Only the latest press opens its approval page (R-FIX-FUI F5/F6), also across a remount.
        const url = stale ? undefined : approvalUrlOf(answer.body)
        if (url !== undefined) window.open(url, TARGETS_UI.open.target, TARGETS_UI.open.features)
      }
      const control = live ? target.control : null
      const lines = live ? target.lines : []
      return h('div', { className: C.details, id, 'data-fishball-target-details': target.targetId },
        lines.map((line) => h('p', { key: line.kind, className: C.line, 'data-fishball-target-line': line.kind }, line.text)),
        h('p', { className: C.label }, words.address),
        h('p', { className: C.url, title: target.url, 'data-fishball-target-url': true }, target.url),
        target.pairing.lines.length > 0 ? h(Pairing, { key: target.pairing.key, kit, lang, presses, targetId: target.targetId, view: target.pairing, locked: !live }) : null,
        h('div', { className: C.actions },
          control === null ? null : h(Button, {
            type: 'button', size: 'sm', variant: TARGETS_UI.buttonVariant[control.action], disabled: locked,
            'data-fishball-target-control': control.action, onClick: () => void act(control.action === TARGETS_UI.action.connect ? TARGETS_UI.route.connect : TARGETS_UI.route.cancel),
          }, control.label),
          live && target.retry !== null ? h(Button, {
            type: 'button', size: 'sm', variant: 'outline', disabled: locked, 'data-fishball-target-retry': true, onClick: () => void act(TARGETS_UI.route.retry),
          }, h(IconRefreshOutlineRegular, { size: TARGETS_UI.icon }), target.retry) : null,
          settingsButton(ctx, kit, words.settings, 'ghost')),
        approvalUrl == null || control?.action !== TARGETS_UI.action.cancel || target.state !== TARGETS_UI.connectingState ? null
          : h('a', { className: C.link, href: approvalUrl, title: approvalUrl, target: TARGETS_UI.open.target, rel: TARGETS_UI.open.rel, 'data-fishball-target-approval': true }, words.openApproval),
        refused === null ? null : h('p', { className: C.error, role: 'alert', 'data-fishball-target-refused': true }, refused))
    }

    /**
     * A target's running and waiting managed sessions under its row (the module header): text only,
     * no control. The dot carries the state's words as its text alternative, so colour and motion
     * are not the only signal.
     */
    function Sessions({ target, words }) {
      return h('ul', { className: C.sessions, 'aria-label': words.sessions, 'data-fishball-target-sessions': target.targetId },
        target.sessions.map((session) => h('li', { key: session.sessionId, className: C.session, 'data-fishball-target-session': session.sessionId, [TARGETS_UI.sessionStateAttribute]: session.state },
          h('span', { className: C.sessionDot, role: 'img', 'aria-label': words[session.state], title: words[session.state] },
            h(StateDot, { state: TARGETS_UI.sessionDot[session.state] ?? TARGETS_UI.sessionDot.running })),
          // Plain text children: React escapes them, so a markup-looking title is shown as it is (D06).
          h('span', { className: C.sessionTitle, title: session.title }, session.title))))
    }

    /**
     * One target: its row (name, dot, badge) and, while open, its running sessions if the stream is
     * live and its details (Q08: inline, no modal).
     */
    function Target({ ctx, kit, lang, presses, target, words, live, staleBadge, open, onToggle, labelMotion }) {
      const tone = toneOf(target, live)
      const name = shownName(target)
      const detailsId = React.useId()
      const item = React.useRef(null)
      const dot = React.useRef(null)
      const badge = React.useRef(null)
      useLabelSwap(kit, labelMotion, target, live, item, [dot, badge])
      return h('li', {
        ref: item, className: C.item, 'data-fishball-target': target.targetId, 'data-fishball-target-state': live ? target.state : undefined,
        'data-fishball-target-kind': target.kind, 'data-open': open ? '' : undefined,
      },
        h('button', { type: 'button', className: C.row, 'aria-expanded': open, 'aria-controls': open ? detailsId : undefined, title: name, onClick: onToggle },
          h('span', { className: C.chevron, 'aria-hidden': 'true' }, h(open ? IconChevronDownOutlineRegular : IconChevronRightOutlineRegular, { size: TARGETS_UI.icon })),
          h('span', { ref: dot, className: C.look }, h(StateDot, { state: tone.dot })),
          // Plain text children: React escapes them, so a markup-looking name is shown as it is (D06).
          h('span', { className: C.name, 'data-fishball-target-name': true, 'data-placeholder': target.name === null ? '' : undefined }, name),
          h('span', { ref: badge, className: C.look }, h(Tag, { tone: tone.tag, className: C.badge }, h('span', { 'data-fishball-target-badge': true }, live ? target.badge : staleBadge)))),
        open && live && target.sessions?.length > 0 ? h(Sessions, { target, words }) : null,
        open ? h(Details, { ctx, kit, lang, presses, target, words, live, id: detailsId }) : null)
    }

    /**
     * Which targets are open: a view selection only (Q09), never sent anywhere. Held by
     * the part, not the component, because DSH remounts the sidebar's content between its rail,
     * its wide column and rc.1's drawer, and a rail dot opens its target in the wide list.
     */
    function selection() {
      let current = new Set()
      const change = (edit) => { current = new Set(current); edit(current); for (const listener of [...listeners]) listener() }
      const listeners = new Set()
      return Object.freeze({
        get: () => current,
        open: (targetId) => change((ids) => ids.add(targetId)),
        toggle: (targetId) => change((ids) => { if (!ids.delete(targetId)) ids.add(targetId) }),
        subscribe(listener) { listeners.add(listener); return () => listeners.delete(listener) },
      })
    }

    /** Whether the list is one line: page memory, held by the part for the same remounts as `selection`. */
    function foldState() {
      let folded = true
      const listeners = new Set()
      return Object.freeze({
        get: () => folded,
        set(next) { folded = next; for (const listener of [...listeners]) listener() },
        subscribe(listener) { listeners.add(listener); return () => listeners.delete(listener) },
      })
    }

    /**
     * What the folded list says of its targets (TARGETS_UI.summary): `{key, tone, text}`, `text` null when only the
     * dot speaks; null when there is nothing to tell (no target and no notice, or no frame yet). A lost stream claims
     * no state, only that it is lost.
     */
    function summaryOf(view, live, staleBadge) {
      const S = TARGETS_UI.summary
      const targets = view?.targets ?? []
      if (!live) return { key: null, tone: TARGETS_UI.staleTone, text: staleBadge }
      const said = (key, tone, word, count) => ({ key, tone, text: S.text(word, count, targets.length) })
      const waiting = targets.filter((target) => target.pairing.lines.length > 0)
      if (waiting.length > 0) return said(S.waiting, S.tone, view.words.waiting, waiting.length)
      if (view?.notices.length > 0) return { key: S.waiting, tone: S.tone, text: null }
      if (targets.length === 0) return null
      const stateOf = (target) => (S.order.includes(target.state) ? target.state : TARGETS_UI.fallbackTone)
      const state = S.order.find((candidate) => targets.some((target) => stateOf(target) === candidate))
      const same = targets.filter((target) => stateOf(target) === state)
      return said(state, TARGETS_UI.tone[state], same[0].badge, same.length)
    }

    /** The live-change spring as a CSS easing (fishball-page springEase). */
    const foldEase = () => {
      const { ms, zeta, hz, samples, msPerSecond } = TARGETS_UI.foldMotion
      const w = 2 * Math.PI * hz
      const wd = w * Math.sqrt(1 - zeta * zeta)
      const at = (t) => 1 - Math.exp(-zeta * w * t) * (Math.cos(wd * t) + zeta * w / wd * Math.sin(wd * t))
      return `linear(${Array.from({ length: samples + 1 }, (_, i) => (i === samples ? 1 : at(i / samples * ms / msPerSecond)).toFixed(4)).join(',')})`
    }
    /**
     * Folds and opens the list in motion. `toggle` remembers the foot's height before the change; after the render
     * the foot springs from there to its new one, the region above taking what is left, and the content fades. A
     * newer press goes on from where the halves are. No motion under reduced motion, nor where DSH's sidebar is not
     * found: the end state shows at once.
     */
    function useFoldMotion({ folded, allowed, root, body, change }) {
      const from = React.useRef(null)
      const playing = React.useRef([])
      const halves = () => {
        const M = TARGETS_UI.foldMotion
        const sidebar = root.current?.closest?.(M.sidebar)
        const [region, foot] = [M.region, M.foot].map((selector) => Array.from(sidebar?.children ?? []).find((child) => child.matches(selector)))
        return region && foot ? { region, foot } : null
      }
      const halt = () => { for (const animation of playing.current.splice(0)) animation.cancel(); root.current?.removeAttribute(TARGETS_UI.foldMotion.leaving) }
      React.useLayoutEffect(() => {
        const start = from.current
        from.current = null
        if (start === null) return
        halt()
        const parts = allowed ? halves() : null
        if (parts === null || typeof parts.foot.animate !== 'function') return
        const M = TARGETS_UI.foldMotion
        const end = parts.foot.getBoundingClientRect().height
        if (folded) root.current.setAttribute(M.leaving, '')
        const timing = { duration: M.ms, easing: foldEase() }
        const basis = (px) => ({ flexGrow: 0, flexShrink: 0, flexBasis: px + 'px' })
        const fill = { flexGrow: 1, flexShrink: 1, flexBasis: '0px' }
        const away = { opacity: 0, transform: `translateY(${-M.dyPx}px)` }
        const here = { opacity: 1, transform: 'none' }
        const all = [
          parts.foot.animate([basis(start), basis(end)], timing),
          parts.region.animate([fill, fill], timing),
          body.current.animate(folded ? [here, away] : [away, here], timing),
        ]
        playing.current = all
        all[0].onfinish = () => { if (playing.current === all) halt() }
      }, [folded])
      React.useLayoutEffect(() => { if (!allowed) halt() }, [allowed])
      React.useLayoutEffect(() => halt, [])
      return () => { from.current = halves()?.foot.getBoundingClientRect().height ?? null; if (root.current) root.current.scrollTop = 0; change() }
    }

    /**
     * One rail dot: the target's look under its name (`label`, the tooltip and accessible name), or,
     * with no `target`, the list's own dot. A target's dot replaces its look as its list row does.
     */
    function RailDot({ kit, labelMotion, target, live, label, state, onClick }) {
      const button = React.useRef(null)
      const look = React.useRef(null)
      useLabelSwap(kit, labelMotion, target, live, button, [look])
      return h(Tooltip, { ...TARGETS_UI.tooltip, label },
        h('button', { ref: button, type: 'button', className: C.dot, 'aria-label': label, 'data-fishball-target': target?.targetId, onClick },
          h('span', { ref: look, className: C.look }, h(StateDot, { state }))))
    }

    /** The settings entry, where targets are added, removed and edited (core's settings page). */
    const settingsButton = (ctx, kit, label, variant) => h(Button, { type: 'button', size: 'sm', variant, 'data-fishball-target-settings': true, onClick: () => kit.openCoreSettings(ctx) },
      h(IconSlidersTwoOutlineRegular, { size: TARGETS_UI.icon }), label)

    function makeList(ctx, stream, kit, selected, fold, presses, cardMotion) {
      return function FishballTargets({ wide, expandSidebar, useSectionScroller }) {
        // DSH's wheel hand-off between the panels above and this list (dsh-client-ui-sidebar SectionScroller).
        const scroller = useSectionScroller?.()
        const lang = kit.useLang(ctx)
        React.useEffect(() => { stream.use(lang) }, [lang])
        const { frame: view, health } = React.useSyncExternalStore(stream.subscribe, stream.get)
        const openIds = React.useSyncExternalStore(selected.subscribe, selected.get)
        const labelMotion = Object.freeze({ allowed: kit.useMotionAllowed(), cardMotion })
        const live = health === kit.HEALTH.live
        const targets = view?.targets ?? []
        const staleBadge = kit.staleText(lang)
        const folded = React.useSyncExternalStore(fold.subscribe, fold.get)
        const title = view?.title ?? TARGETS_UI.title[lang] ?? TARGETS_UI.title.en
        const summary = summaryOf(view, live, staleBadge)
        const root = React.useRef(null)
        // The list's element for the fold's motion and for DSH's wheel hand-off.
        const bind = scroller?.bindScrollerRef
        const bindRoot = React.useCallback((element) => { root.current = element; bind?.(element) }, [bind])
        const body = React.useRef(null)
        const look = React.useRef(null)
        const bodyId = React.useId()
        const label = TARGETS_UI.summary.label(title, summary?.text ?? null)
        const toggle = useFoldMotion({ folded, allowed: labelMotion.allowed, root, body, change: () => fold.set(!fold.get()) })
        // A change of what the line says replaces it once, as a target's own label (`useLabelSwap`).
        kit.useStateSwap({ value: summary?.key ?? null, ready: live && folded && summary !== null, allowed: labelMotion.allowed, cardMotion, marker: root, moving: [look], attribute: TARGETS_UI.swap.attribute })
        if (!wide && folded) {
          // The folded list in the rail: one dot, which opens the list in the widened sidebar.
          return h('div', { ref: root, className: C.rail, 'data-fishball-targets': 'rail', [TARGETS_UI.folded]: '' },
            h(Tooltip, { ...TARGETS_UI.tooltip, label },
              h('button', { type: 'button', className: C.dot, 'aria-label': label, [TARGETS_UI.summary.attribute]: summary?.key ?? '', onClick: () => { fold.set(false); expandSidebar() } },
                h('span', { ref: look, className: C.look }, h(StateDot, { state: (summary?.tone ?? TARGETS_UI.tone['not-set']).dot })))))
        }
        if (!wide) {
          // The rail: one dot per target; pressing one widens the sidebar onto that target. With no
          // target, one dot for the list itself, so the rail still says where targets are.
          return h('div', { className: C.rail, 'data-fishball-targets': 'rail' },
            targets.length === 0 && view?.empty != null
              ? h(RailDot, { kit, labelMotion, target: null, live, label: view.empty, state: TARGETS_UI.tone['not-set'].dot, onClick: () => expandSidebar() }) : null,
            targets.map((target) => h(RailDot, {
              key: target.targetId, kit, labelMotion, target, live,
              label: TARGETS_UI.railLabel(shownName(target), live ? target.badge : staleBadge), state: toneOf(target, live).dot,
              onClick: () => { selected.open(target.targetId); expandSidebar() },
            })))
        }
        return h('section', { ref: bindRoot, className: C.root, 'data-fishball-targets': 'list', [TARGETS_UI.folded]: folded ? '' : undefined, 'data-fishball-targets-stale': live ? undefined : health, 'aria-label': title },
          h('div', { className: C.head }, h('button', { type: 'button', className: C.fold, 'data-fishball-targets-fold': '', 'aria-expanded': !folded, 'aria-controls': bodyId, 'aria-label': folded ? label : title, onClick: toggle },
            h('span', { className: C.chevron, 'aria-hidden': 'true' }, h(folded ? IconChevronRightOutlineRegular : IconChevronDownOutlineRegular, { size: TARGETS_UI.icon })),
            h('span', { className: C.title }, title),
            !folded || summary === null ? null : h('span', { ref: look, className: C.summary, [TARGETS_UI.summary.attribute]: summary.key ?? '' },
              h(StateDot, { state: summary.tone.dot }),
              summary.text === null ? null : h(Tag, { tone: summary.tone.tag, className: C.badge }, summary.text)))),
          h('div', { ref: body, id: bodyId, className: C.body },
            h(kit.StreamNotice, { health, lang }),
            view !== null && view.notices.length > 0 ? h('div', { className: C.notice, role: 'status', 'data-fishball-targets-notices': true },
              view.notices.map((line) => h('p', { key: line.kind, 'data-fishball-targets-notice': line.kind }, line.text))) : null,
            // No target yet (standalone first run): say so and lead to where targets are added.
            view?.empty == null ? null : h('div', { className: C.empty, 'data-fishball-targets-empty': true },
              h('p', null, view.empty),
              settingsButton(ctx, kit, view.words.settings, 'outline')),
            targets.length === 0 ? null : h('ul', { className: C.list },
              targets.map((target) => h(Target, {
                key: target.targetId, ctx, kit, lang, presses, target, words: view.words, live, staleBadge, labelMotion,
                open: openIds.has(target.targetId), onToggle: () => selected.toggle(target.targetId),
              })))))
      }
    }

    /** The part as a client plugin over fishball-ui's kit (client.js `kit`). */
    function stripPart(kit) {
      function apply(ctx) {
        const stream = targetsStream(kit)
        const selected = selection()
        const fold = foldState()
        // Press state per target, held by the part so a remount keeps it (kit `pressStore`).
        const presses = Object.freeze({ target: kit.pressStore(), pairing: kit.pressStore() })
        ctx.effect(() => kit.mountStyle(C.id, css), TARGETS_UI.name + ': styles')
        // The deck's motion for the labels' replacements (TARGETS_UI.swap), filled once its chunks load.
        const cardMotion = kit.cardMotion(ctx, TARGETS_UI.swap.motion)
        const List = makeList(ctx, stream, kit, selected, fold, presses, cardMotion)
        ctx.effect(() => kit.whilePage(() => ctx.slots.inject(TARGETS_UI.slot, () => ctx.slots.register({ name: TARGETS_UI.slot, priority: TARGETS_UI.priority }, List))), TARGETS_UI.name + ': sidebar list')
      }
      return Object.freeze({ name: TARGETS_UI.name, inject: ['slots', 'layout', 'locale'], apply })
    }

    return { stripPart }
  },
})
