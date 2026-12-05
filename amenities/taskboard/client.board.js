/**
 * The Task board tab itself (see client.js): styles, feed, screens and their wiring. A package-local
 * chunk of fishball-taskboard's client; client.js composes its `part`.
 */
window.__ModuleLoader__.load({
  id: 'fishball-taskboard',
  chunk: 'client.board.js',
  factory() {
    function part({ React, h, ui, BOARD, en, zh, S, HOOK }) {
      const {
        Button, Tooltip, IconChecklistOutlineRegular, IconArchiveOutlineRegular, IconRefreshOutlineRegular,
        IconChevronDownOutlineRegular, IconChevronRightOutlineRegular, IconCheckCircleFillRegular, IconCloseCircleFillRegular, IconSettingsOutlineRegular,
        IconCloseOutlineRegular, IconTrashOutlineRegular, IconPlusOutlineRegular, IconChevronLeftOutlineRegular,
      } = ui
      const mix = (color, share, base = 'transparent') => `color-mix(in srgb,${color} ${share},${base})`
      const layer = 'var(--dsw-alias-bg-layer-1)'
      /** The pane's own background (DSH paints the sidebar pane with it): darker than `layer` in the dark theme. */
      const page = 'var(--dsw-alias-bg-base)'
      /** A custom property read as a CSS value: each built `var(...)` comes from here. */
      const cssVar = (name) => `var(${name})`
      const accentVar = cssVar(BOARD.cssVar.accent)
      const toneVar = cssVar(BOARD.cssVar.tone)
      const warnVar = cssVar(BOARD.token.warn)
      const reviewVar = cssVar(BOARD.token.review)
      const secondaryVar = cssVar(BOARD.token.secondary)
      const successVar = cssVar(BOARD.token.success)
      /** Each status's colour, for its chip's dot and tint, its counts and numerals and a condensed row's mark. */
      const TONE = Object.freeze({
        todo: secondaryVar, in_progress: accentVar, blocked: warnVar, awaiting_review: reviewVar,
        watching: cssVar(BOARD.token.watching), done: successVar, dropped: cssVar(BOARD.token.tertiary),
      })
      /** Each session state's colour, for its badge: running is the accent, unknown a warning. */
      const SESSION_TONE = Object.freeze({ running: accentVar, waiting: warnVar, idle: secondaryVar, unknown: warnVar })
      /** Each procedure step state's colour, for its badge and its card row's edge. */
      const STEP_TONE = Object.freeze({
        pending: cssVar(BOARD.token.tertiary), open: accentVar, review: reviewVar, done: successVar, skipped: cssVar(BOARD.token.tertiary),
      })
      const statuses = [...BOARD.open, ...BOARD.closed]
      // A chip carries its own tone, so it reads right outside a task's row too (the procedure screens).
      const tones = statuses.map((status) => [HOOK.status, HOOK.count, HOOK.chip].map((hook) => `.${S.root} [${hook}="${status}"]`).join(',') + `{${BOARD.cssVar.tone}:${TONE[status]}}`)
      const sessionTones = Object.entries(SESSION_TONE).map(([state, tone]) => `.${S.root} [${HOOK.sessionState}="${state}"]{${BOARD.cssVar.tone}:${tone}}`)
      const stepTones = Object.entries(STEP_TONE).map(([state, tone]) => `.${S.root} [${HOOK.stepState}="${state}"]{${BOARD.cssVar.tone}:${tone}}`)
      const condensedOf = (status) => `.${S.condensed}[${HOOK.status}="${status}"]`
      const focusRing = 'outline:var(--dsw-focus-ring-width) solid var(--dsw-focus-ring-color,var(--dsw-alias-state-business-primary));outline-offset:1px'
      const css = [
        `.${S.root}{${BOARD.cssVar.accent}:${BOARD.accent.fishball};position:relative;display:flex;flex-direction:column;gap:12px;padding:${BOARD.panePx}px;height:100%;box-sizing:border-box;overflow:auto;overflow-x:hidden;overflow-anchor:none;font:var(--dsw-font-xs-13);color:var(--dsw-alias-label-primary)}`,
        `[${BOARD.accent.brandAttribute}="${BOARD.accent.deepseek}"] .${S.root}{${BOARD.cssVar.accent}:${cssVar(BOARD.accent.business)}}`,
        ...tones,
        ...sessionTones,
        ...stepTones,
        // Only the tab's own native controls: DSH's Buttons keep their own focus style.
        `${[S.toggle, S.link, S.groupToggle, S.select, S.quote, S.input, S.count, S.pulseTile, S.rowTitle, S.rowPath, S.tile, S.crumb, S.ancestor, S.folder, S.reveal].map((name) => `.${name}:focus-visible`).join(',')},.${S.root} summary:focus-visible{${focusRing}}`,
        `.${S.screen}{display:flex;flex-direction:column;gap:12px;min-width:0;overflow-wrap:anywhere}`,
        `.${S.screen} :is(h3,p){margin:0}`,
        `.${S.bar}{display:flex;align-items:center;gap:8px;flex-wrap:wrap}`,
        `.${S.heading}{margin:0;font:var(--dsw-font-s-strong-14);flex:1;min-width:0}`,
        // A screen's header: the heading and the corner control, which never wraps and sits at the top
        // right, so a screen switch never moves it.
        `.${S.top}{display:flex;align-items:center;gap:8px;min-width:0}`,
        `.${S.corner}{flex:none;align-self:flex-start;display:inline-flex}`,
        `.${S.srOnly}{position:absolute;width:1px;height:1px;overflow:hidden;clip-path:inset(50%);white-space:nowrap}`,
        `:is(.${S.corner},.${S.slot}) button{color:var(--dsw-alias-label-tertiary)}`,
        `:is(.${S.corner},.${S.slot}) button:hover,:is(.${S.corner},.${S.slot}) button:focus-visible{color:var(--dsw-alias-label-primary)}`,
        `.${S.heading}:focus{outline:none}`,
        `.${S.subheading}{font:var(--dsw-font-xs-strong-13)}`,
        `.${S.section}{display:flex;flex-direction:column;gap:8px;padding:10px 12px;border:1px solid var(--dsw-alias-border-l2);border-radius:var(--dsw-radius-md);background:${layer};min-width:0}`,
        // A Project's summary: the scope, its total and its open counts (no bar).
        `.${S.summary}{display:flex;flex-direction:column;gap:6px;padding:8px 10px;border:1px solid var(--dsw-alias-border-l2);border-radius:var(--dsw-radius-md);background:${mix(accentVar, BOARD.mix.summary, layer)}}`,
        `.${S.counts}{display:flex;flex-wrap:wrap;gap:2px 10px;font:var(--dsw-font-xxs-12);color:var(--dsw-alias-label-secondary)}`,
        `.${S.count}{display:inline-flex;align-items:center;gap:4px;white-space:nowrap;padding:0;border:0;background:none;color:inherit;font:inherit;cursor:pointer}`,
        `.${S.count}::before{content:"";width:6px;height:6px;border-radius:50%;background:${toneVar}}`,
        `.${S.count} strong{font:var(--dsw-font-xxs-strong-12);color:var(--dsw-alias-label-primary)}`,
        `.${S.summary} span.${S.count}{cursor:default}`,
        `.${S.scope},.${S.sectionBar}{display:flex;align-items:center;justify-content:space-between;gap:8px;flex-wrap:wrap}`,
        `.${S.scope} strong,.${S.sectionBar} h3{font:var(--dsw-font-xs-strong-13)}`,
        `:is(.${S.scope} small,.${S.tally},.${S.reveal}){font:var(--dsw-font-xxs-12);font-variant-numeric:tabular-nums;color:var(--dsw-alias-label-secondary)}`,
        `.${S.clean}{display:flex;align-items:center;gap:10px;color:var(--dsw-alias-label-primary);font:var(--dsw-font-xs-strong-13)}`,
        `.${S.fish}{flex:none;width:${BOARD.fishPx}px;height:${BOARD.fishPx}px}`,
        `.${S.list}{display:flex;flex-direction:column;gap:6px;margin:0;padding:0;list-style:none;min-width:0}`,
        `.${S.list}>li{display:flex;flex-direction:column;gap:6px;min-width:0}`,
        // One opaque sticky unit inside the board's own scrollport: breadcrumb and summary, growing as
        // its text wraps (no second sticky offset). It spans the pane's padding so cards pass under it.
        // The "Quoted" tip: a small label just above where the quote was asked for; it never takes a click.
        `.${S.quoteTip}{position:absolute;z-index:5;transform:translate(-50%,calc(-100% - ${BOARD.quoteTip.gapPx}px));padding:3px 8px;border-radius:var(--dsw-radius-xs);background:var(--dsw-alias-label-primary);color:${layer};font:var(--dsw-font-xxs-strong-12);white-space:nowrap;pointer-events:none}`,
        // A screen's title bar and its band stay at the top as one opaque unit, set off from the content by
        // one line: a child screen's (Back, directory, tools) and Home's cockpit (which takes the pane's own
        // background below: the owner, 2026-12-06, wants no tint of its own there).
        `:is(.${S.sticky},.${S.cockpit}){position:sticky;top:calc(-1*${BOARD.panePx}px);z-index:2;display:grid;gap:8px;margin:calc(-1*${BOARD.panePx}px) calc(-1*${BOARD.panePx}px) 0;padding:${BOARD.panePx}px ${BOARD.panePx}px 10px;background:${layer};border-bottom:1px solid var(--dsw-alias-border-l2)}`,
        `.${S.crumbs}{flex:1;display:flex;align-items:center;gap:2px;min-width:0;font:var(--dsw-font-xs-strong-13)}`,
        `:is(.${S.crumb},.${S.current}){min-width:0;padding:2px 4px;overflow:hidden;white-space:nowrap;text-overflow:ellipsis;border-radius:var(--dsw-radius-xs)}`,
        // In a narrow bar an ancestor gives way first: the current level (the heading) keeps the rest.
        // Only the directory's own levels: the "…" toggle and its list size to their content.
        `.${S.crumbs}>.${S.crumb}{flex:0 ${BOARD.crumbGive} auto;min-width:${BOARD.crumbMinEm}em;max-width:${BOARD.crumbShare}}`,
        `.${S.crumbs} .${S.current}{flex:1 1 auto;min-width:${BOARD.currentShare};font:var(--dsw-font-s-strong-14)}`,
        `:is(.${S.crumb},.${S.ancestor},.${S.folder},.${S.reveal}){border:0;background:none;font:inherit;color:inherit;cursor:pointer}`,
        `.${S.crumb},.${S.separator}{color:var(--dsw-alias-label-secondary)}`,
        // Home's crumb is the Fishball mark, as Home's title bar is: it reads as the way back to the overview.
        `.${S.crumbs} .${S.homeCrumb}{flex:none;display:inline-grid;place-items:center;color:${accentVar}}`,
        `.${S.current}:focus{outline:none}`,
        `.${S.more}{position:relative;flex:none}`,
        // The list's own display would beat the hidden attribute: a folded path showed it open.
        `.${S.ancestors}[hidden]{display:none}`,
        `.${S.ancestors}{position:absolute;top:100%;left:0;z-index:3;display:grid;min-width:145px;max-height:45vh;overflow:auto;margin:0;padding:4px;list-style:none;border:1px solid var(--dsw-alias-border-l2);border-radius:var(--dsw-radius-sm);background:${layer};box-shadow:0 4px 16px rgba(0,0,0,.14)}`,
        `.${S.ancestor}{display:flex;width:100%;padding:6px 8px;text-align:start;border-radius:var(--dsw-radius-xs)}`,
        `:is(.${S.crumb},.${S.ancestor},.${S.folder},.${S.reveal}):hover{background:var(--dsw-alias-interactive-bg-hover);color:var(--dsw-alias-label-primary)}`,
        `.${S.headingIcon}{flex:none;display:grid;place-items:center;width:26px;height:26px;border-radius:var(--dsw-radius-sm);background:${mix(accentVar, BOARD.mix.headingIcon)};color:${accentVar}}`,
        `.${S.folders}{display:grid;gap:6px}`,
        `.${S.reveal}{padding:3px 6px;border-radius:var(--dsw-radius-xs)}`,
        `.${S.reveal}[aria-pressed="true"]{background:var(--dsw-alias-interactive-bg-hover);color:var(--dsw-alias-label-primary)}`,
        `.${S.folder}{display:flex;align-items:center;gap:10px;width:100%;padding:8px 10px;text-align:start;border:1px solid var(--dsw-alias-border-l2);border-radius:var(--dsw-radius-md);background:${layer}}`,
        `.${S.folderIcon}{flex:none;display:grid;place-items:center;width:30px;height:30px;border:1px solid var(--dsw-alias-border-l2);border-radius:var(--dsw-radius-sm);color:var(--dsw-alias-label-secondary)}`,
        `.${S.grow}{flex:1;min-width:0;display:grid;gap:1px}`,
        `.${S.grow} strong{font:var(--dsw-font-xs-strong-13);overflow-wrap:anywhere}`,
        `.${S.ahead}{flex:none;display:inline-flex;color:var(--dsw-alias-label-secondary)}`,
        `dialog.${S.dialog}{display:grid;gap:15px;width:min(355px,calc(100% - 24px));padding:18px;border:1px solid var(--dsw-alias-border-l2);border-radius:var(--dsw-radius-md);background:${layer};color:var(--dsw-alias-label-primary);box-shadow:0 12px 40px rgba(0,0,0,.2)}`,
        `dialog.${S.dialog}:not([open]){display:none}`,
        `dialog.${S.dialog}::backdrop{background:rgba(22,19,27,.24)}`,
        `.${S.dialogHead}{display:flex;align-items:center;gap:8px;color:var(--dsw-alias-state-error-primary)}`,
        `.${S.dialogHead} h3{margin:0;font:var(--dsw-font-s-strong-14);color:var(--dsw-alias-label-primary);overflow-wrap:anywhere}`,
        `.${S.dialog} dl{display:grid;grid-template-columns:1fr auto;gap:7px 12px;margin:0;font:var(--dsw-font-xs-13)}`,
        `.${S.dialog} dt{color:var(--dsw-alias-label-secondary)}`,
        `.${S.dialog} dd{margin:0;text-align:end}`,
        `.${S.dialogActions}{display:flex;justify-content:flex-end;gap:8px;padding-top:12px;border-top:1px solid var(--dsw-alias-border-l2)}`,
        `.${S.dialogActions} .${S.danger}{background:var(--dsw-alias-state-error-primary);border-color:var(--dsw-alias-state-error-primary);color:#fff}`,
        // A card quotes its task when its plain parts are clicked (TaskCard): it reads as one target.
        `.${S.card}{display:flex;flex-direction:column;gap:6px;padding:10px 12px;border:1px solid var(--dsw-alias-border-l2);border-radius:var(--dsw-radius-md);background:${layer};min-width:0;cursor:pointer}`,
        `:is(.${S.card}:not(.${S.memo}),.${S.line}):hover{background:${mix(accentVar, BOARD.mix.hover, layer)}}`,
        `.${S.head}{display:flex;align-items:flex-start;gap:6px;min-width:0}`,
        // The quote button is the card's title with the quote mark at its right edge, the card's top right.
        `.${S.quote}{flex:1;min-width:0;display:flex;align-items:flex-start;gap:6px;padding:0;border:0;background:none;color:inherit;font:var(--dsw-font-xs-strong-13);text-align:start;cursor:pointer}`,
        `.${S.title}{flex:1;min-width:0;overflow-wrap:anywhere}`,
        `.${S.quoteMark}{flex:none;display:inline-flex;color:var(--dsw-alias-label-tertiary)}`,
        `:is(.${S.card},.${S.line}):hover .${S.quoteMark},.${S.quote}:focus-visible .${S.quoteMark}{color:${accentVar}}`,
        `.${S.chip}{flex-shrink:0;display:inline-flex;align-items:center;gap:5px;height:20px;padding:0 8px;border-radius:var(--dsw-radius-xl);background:${mix(toneVar, BOARD.mix.chip)};font:var(--dsw-font-xxs-12);color:var(--dsw-alias-label-secondary);white-space:nowrap}`,
        `.${S.chip}::before{content:"";width:6px;height:6px;border-radius:50%;background:${toneVar}}`,
        `.${S.meta}{display:flex;align-items:center;gap:8px;min-width:0;flex-wrap:wrap;font:var(--dsw-font-xxs-12);color:var(--dsw-alias-label-secondary)}`,
        `.${S.slot}{margin-inline-start:auto;flex:none;display:inline-flex}`,
        // An awaiting-review card's Approve sits immediately left of Drop (the approved design); the pair
        // takes the trailing place, so Drop keeps its usual slot.
        `.${S.owners}{margin-inline-start:auto;flex:none;display:inline-flex;align-items:center;gap:4px}`,
        `.${S.owners}>.${S.slot}{margin-inline-start:0}`,
        `.${S.root} .${S.approve}{flex:none;height:${BOARD.slotPx}px;padding:0 10px;border-color:${mix(reviewVar, BOARD.mix.reviewBorder)};background:${layer};color:${mix(reviewVar, BOARD.mix.approveText, 'var(--dsw-alias-label-primary)')};font:var(--dsw-font-xxs-strong-12)}`,
        `.${S.root} .${S.approve}:hover{background:${mix(reviewVar, BOARD.mix.approveHover, layer)}}`,
        `.${S.slot} button{box-sizing:border-box;width:${BOARD.slotPx}px;height:${BOARD.slotPx}px;min-width:${BOARD.slotPx}px;padding:0;display:inline-flex;align-items:center;justify-content:center}`,
        `.${S.slot} svg{flex:none}`,
        `.${S.mirror}{display:inline-flex;transform:scaleX(-1)}`,
        `.${S.running}{font:var(--dsw-font-xxs-strong-12);color:var(--dsw-alias-label-primary)}`,
        `.${S.running}::before{content:"";display:inline-block;width:6px;height:6px;margin-inline-end:6px;border-radius:50%;background:${accentVar}}`,
        `.${S.noteBox}{display:flex;flex-direction:column;align-items:flex-start;gap:2px;min-width:0}`,
        `.${S.note}{margin:0;white-space:pre-wrap;overflow-wrap:anywhere;font:var(--dsw-font-xxs-12);color:var(--dsw-alias-label-secondary)}`,
        `.${S.clamp}{display:-webkit-box;-webkit-box-orient:vertical;-webkit-line-clamp:2;overflow:hidden}`,
        `.${S.link}{padding:0;border:0;background:none;font:var(--dsw-font-xxs-strong-12);color:var(--dsw-alias-label-primary);cursor:pointer}`,
        `.${S.toggle}{flex-shrink:0;display:inline-flex;align-items:center;justify-content:center;width:20px;height:20px;padding:0;border:0;border-radius:var(--dsw-radius-xs);background:none;color:var(--dsw-alias-label-tertiary);cursor:pointer}`,
        `.${S.toggle}:hover{background:var(--dsw-alias-interactive-bg-hover)}`,
        `.${S.chevron}{display:inline-flex;flex-shrink:0;color:var(--dsw-alias-label-tertiary);transition:transform .15s}`,
        `[aria-expanded="false"]>.${S.chevron}{transform:rotate(-90deg)}`,
        `@media (prefers-reduced-motion:reduce){.${S.chevron}{transition:none}}`,
        // A closed task condensed to one line (the user, 2026-11-22: "condensing, not folding"): done glows green, dropped is grey.
        `li.${S.condensed}{gap:0;border:1px solid var(--dsw-alias-border-l2);border-radius:var(--dsw-radius-sm);background:${layer}}`,
        `${condensedOf(BOARD.done)}{border-color:${mix(toneVar, BOARD.mix.glowBorder)};background:${mix(toneVar, BOARD.mix.doneFill, layer)};box-shadow:0 0 0 3px ${mix(toneVar, BOARD.mix.glowRing)},0 0 10px ${mix(toneVar, BOARD.mix.glowRing)}}`,
        `${condensedOf(BOARD.dropped)}{background:transparent}`,
        // A task awaiting review is open (a full card) and waits on the owner: its card wears its own tone's edge and tint.
        `li[${HOOK.status}="${BOARD.awaitingReview}"]>.${S.card}{border-color:${mix(toneVar, BOARD.mix.reviewBorder)};background:${mix(toneVar, BOARD.mix.reviewFill, layer)}}`,
        `${condensedOf(BOARD.dropped)} .${S.title}{color:var(--dsw-alias-label-tertiary);text-decoration:line-through}`,
        `.${S.line}{display:flex;align-items:center;gap:8px;width:100%;box-sizing:border-box;min-width:0;padding:5px 10px;cursor:pointer;border-radius:inherit}`,
        `.${S.line} .${S.quote}{align-items:center;font:var(--dsw-font-xs-13)}`,
        `.${S.line} .${S.title}{white-space:nowrap;overflow:hidden;text-overflow:ellipsis}`,
        `.${S.mark}{display:inline-flex;flex-shrink:0;color:${toneVar}}`,
        `.${S.details}{display:flex;flex-direction:column;gap:6px;padding:0 10px 8px}`,
        `.${S.confirm}{display:flex;align-items:center;gap:8px;flex-wrap:wrap;cursor:auto}`,
        `.${S.details} .${S.confirm}{padding-top:6px}`,
        `.${S.reviewBody}{display:grid;gap:8px;min-width:0}`,
        `.${S.reviewFact}{margin:0;white-space:pre-wrap;overflow-wrap:anywhere}`,
        `.${S.reviewActions}{display:flex;gap:8px;flex-wrap:wrap;justify-content:flex-end}`,
        `.${S.reviewBody} textarea{width:100%;min-height:58px;padding:6px 8px;resize:vertical}`,
        `.${S.input}{flex:1;min-width:120px;height:28px;box-sizing:border-box;padding:0 8px;font:var(--dsw-font-xxs-12);color:inherit;background:${layer};border:1px solid var(--dsw-alias-border-l3);border-radius:var(--dsw-radius-sm)}`,
        `.${S.group}{display:flex;flex-direction:column;gap:6px}`,
        `.${S.groupToggle}{align-self:flex-start;display:inline-flex;align-items:center;gap:4px;padding:2px 4px 2px 0;border:0;background:none;font:var(--dsw-font-xxs-strong-12);color:var(--dsw-alias-label-secondary);cursor:pointer}`,
        `.${S.memo}{cursor:auto;background:${mix(accentVar, BOARD.mix.memo, layer)};box-shadow:inset 3px 0 0 ${accentVar}}`,
        `.${S.memoText}{margin:0;white-space:pre-wrap;overflow-wrap:anywhere}`,
        // Attached sessions hang off the title on a connector line (the approved mock).
        `.${S.sessions}{display:flex;flex-direction:column;gap:3px;margin:0 0 0 5px;padding:0 0 0 12px;list-style:none;border-inline-start:1px solid var(--dsw-alias-border-l3)}`,
        `.${S.session}{display:flex;align-items:center;flex-wrap:wrap;gap:6px;min-width:0;font:var(--dsw-font-xxs-12);color:var(--dsw-alias-label-secondary)}`,
        `.${S.shortId}{font-family:var(--dsw-font-mono);color:var(--dsw-alias-label-tertiary)}`,
        `.${S.badge}{display:inline-flex;align-items:center;height:18px;padding:0 6px;border:1px solid ${mix(toneVar, BOARD.mix.badge, 'var(--dsw-alias-border-l3)')};border-radius:var(--dsw-radius-xs);font:var(--dsw-font-xxs-12);color:var(--dsw-alias-label-secondary);white-space:nowrap}`,
        `.${S.notice}{margin:0;font:var(--dsw-font-xxs-12);color:var(--dsw-alias-label-secondary)}`,
        `.${S.error}{margin:0;padding:6px 10px;border-radius:var(--dsw-radius-sm);background:${mix('var(--dsw-alias-state-error-primary)', BOARD.mix.error)};font:var(--dsw-font-xxs-12);color:var(--dsw-alias-state-error-primary)}`,
        `.${S.select}{height:28px;max-width:100%;font:inherit;color:inherit;background:${layer};border:1px solid var(--dsw-alias-border-l3);border-radius:var(--dsw-radius-sm);padding:0 6px}`,
        `.${S.empty}{margin:0;padding:16px 12px;text-align:center;border:1px dashed var(--dsw-alias-border-l3);border-radius:var(--dsw-radius-md);color:var(--dsw-alias-label-tertiary)}`,
        // Procedures (the approved mock, docs/design/taskboard-procedure): badges, the card's current stage, the flowchart.
        `.${S.stepBadge}{display:inline-flex;align-items:center;gap:3px;height:18px;padding:0 6px;border-radius:var(--dsw-radius-xs);border:1px solid ${mix(toneVar, BOARD.mix.badge, 'var(--dsw-alias-border-l3)')};font:var(--dsw-font-xxs-12);color:var(--dsw-alias-label-secondary);white-space:nowrap;justify-self:start}`,
        `.${S.stepBadge} svg{color:${toneVar}}`,
        `.${S.loop}{display:inline-flex;flex:none;color:${reviewVar}}`,
        `.${S.cardProc}{display:grid;gap:6px;min-width:0}`,
        `.${S.procHead}{display:flex;align-items:center;gap:6px;min-width:0;font:var(--dsw-font-xxs-12);color:var(--dsw-alias-label-secondary)}`,
        `.${S.procHead} .${S.grow}{overflow-wrap:anywhere}`,
        `.${S.cardSteps}{display:grid;gap:6px;margin:0;padding:0;list-style:none}`,
        `.${S.cardStep}{display:grid;gap:3px;padding:6px 8px;border-radius:var(--dsw-radius-sm);border:1px solid var(--dsw-alias-border-l2);border-inline-start:3px solid ${toneVar}}`,
        // The head wraps rather than squeezing the step's name when its badge and Approve take the row.
        `.${S.cardStepHead}{display:flex;align-items:center;flex-wrap:wrap;gap:6px;min-width:0}`,
        `.${S.stepName}{flex:1 1 ${BOARD.stepNameEm}em;min-width:0;font:var(--dsw-font-xxs-strong-12);overflow-wrap:anywhere}`,
        `.${S.cardStep} .${S.sessions},.${S.stepNode} .${S.sessions}{margin:0}`,
        `.${S.noSession}{color:var(--dsw-alias-label-tertiary)}`,
        `.${S.flow}{display:grid;gap:0;margin:0;padding:0;list-style:none}`,
        `.${S.stage}{display:grid;gap:6px;padding:8px;border:1px solid var(--dsw-alias-border-l2);border-radius:var(--dsw-radius-md);background:${layer}}`,
        `.${S.stage}[${HOOK.parallel}]{border-style:dashed}`,
        `.${S.stage}[${HOOK.current}]{border:1.5px solid ${accentVar};box-shadow:0 0 0 3px ${mix(accentVar, BOARD.mix.glowRing)}}`,
        `.${S.flowView} .${S.stage}:not([${HOOK.parallel}]):not([${HOOK.current}]){padding:0;border-color:transparent;background:none}`,
        `.${S.parallel}{font:var(--dsw-font-xxs-strong-12);color:var(--dsw-alias-label-tertiary)}`,
        `.${S.stageSteps}{display:flex;flex-wrap:wrap;gap:6px}`,
        `.${S.stepNode}{flex:1 1 150px;min-width:0;display:grid;align-content:start;gap:5px;padding:8px;border:1px solid var(--dsw-alias-border-l3);border-radius:var(--dsw-radius-sm);background:${layer}}`,
        `.${S.stepNode}[${HOOK.stepState}="pending"]{opacity:.6}`,
        `.${S.stepNode}[${HOOK.stepState}="skipped"] strong{text-decoration:line-through;color:var(--dsw-alias-label-tertiary)}`,
        `.${S.stepTop}{display:flex;align-items:center;gap:6px;min-width:0}`,
        `.${S.stepTop} strong{flex:1;min-width:0;font:var(--dsw-font-xs-strong-13);overflow-wrap:anywhere}`,
        `.${S.stepNode} summary{font:var(--dsw-font-xxs-12);color:var(--dsw-alias-label-secondary);cursor:pointer}`,
        `.${S.check}{display:inline-flex;align-items:center;gap:6px;font:var(--dsw-font-xxs-12);color:var(--dsw-alias-label-secondary);cursor:pointer}`,
        `.${S.area}{width:100%;height:56px;padding:6px 8px;margin-top:4px;resize:vertical}`,
        `.${S.invalid}{border-color:var(--dsw-alias-state-error-primary)}`,
        `.${S.stageTools}{display:flex;align-items:center;gap:2px;flex-wrap:wrap}`,
        `.${S.stageTools}>:first-child{margin-inline-end:auto}`,
        `.${S.connector}{position:relative;display:grid;place-items:center;height:28px;color:var(--dsw-alias-label-tertiary)}`,
        `.${S.endNode}{display:flex;justify-content:center}`,
        `.${S.field}{display:grid;gap:4px;font:var(--dsw-font-xxs-strong-12);color:var(--dsw-alias-label-secondary)}`,
        `.${S.grid}{display:grid;gap:8px;min-width:0}`,
        // Home: the cockpit band (sticky, as a Project's breadcrumb unit is), its pulse numerals (no bar), the zones and the Project tiles.
        `.${S.root}{container-type:inline-size}`,
        `.${S.cockpit}{gap:12px;padding-bottom:14px;background:${page}}`,
        `.${S.cockpit} .${S.heading}{font:var(--dsw-font-s-strong-14);font-size:${BOARD.homePx.title}px}`,
        `.${S.cockpit} .${S.headingIcon}{background:${accentVar};color:${BOARD.cockpit.ink}}`,
        `.${S.pulse}{display:grid;grid-template-columns:repeat(${BOARD.open.length},minmax(0,1fr));gap:6px}`,
        `.${S.pulseTile}{display:grid;align-content:start;justify-items:start;gap:2px;min-width:0;padding:8px 8px 7px;text-align:start;border-radius:var(--dsw-radius-sm);border:1px solid var(--dsw-alias-border-l2);border-top:3px solid ${toneVar};background:none;color:inherit;font:inherit;cursor:pointer}`,
        `.${S.pulseTile} strong{font:var(--dsw-font-s-strong-14);font-size:${BOARD.homePx.numeral}px;line-height:${BOARD.homePx.numeralLine}px;font-variant-numeric:tabular-nums}`,
        `.${S.pulseTile} span{font:var(--dsw-font-xxs-12);color:var(--dsw-alias-label-secondary);overflow-wrap:anywhere}`,
        `.${S.pulseTile}[aria-pressed="true"]{background:${mix(toneVar, BOARD.cockpit.pressed)};border-color:${toneVar}}`,
        `.${S.pulseTile}[aria-disabled="true"]{opacity:.4;cursor:default}`,
        `.${S.zone}{display:grid;gap:6px;min-width:0}`,
        `.${S.zoneHead}{display:flex;align-items:center;gap:6px;min-width:0}`,
        `.${S.zoneHead} h3{margin:0;font:var(--dsw-font-xs-strong-13)}`,
        // The heading's tools (Show completed, the filter's ×) sit at its far end.
        `.${S.zoneHead}>:not(h3):not(.${S.zoneCount}){margin-inline-start:auto}`,
        `:is(.${S.zoneCount},.${S.needBadge}){display:inline-grid;place-items:center;box-sizing:border-box;font:var(--dsw-font-xxs-strong-12)}`,
        `.${S.zoneCount}{min-width:${BOARD.homePx.zoneCount}px;height:${BOARD.homePx.zoneCount}px;padding:0 5px;border-radius:${BOARD.homePx.zoneCount / 2}px;background:var(--dsw-alias-interactive-bg-hover)}`,
        `.${S.needBadge}{min-width:${BOARD.homePx.needBadge}px;height:${BOARD.homePx.needBadge}px;padding:0 6px;border-radius:${BOARD.homePx.needBadge / 2}px;background:${reviewVar};color:${BOARD.cockpit.ink}}`,
        `.${S.zone}[${HOOK.zone}="${BOARD.zone.needs}"]{padding:10px;border-radius:var(--dsw-radius-md);border:1px solid ${mix(reviewVar, BOARD.mix.reviewBorder)};background:${mix(reviewVar, BOARD.mix.reviewFill, layer)}}`,
        `.${S.zone}[${HOOK.zone}="${BOARD.zone.needs}"] .${S.zoneCount}{background:${reviewVar};color:${BOARD.cockpit.ink}}`,
        `.${S.homeList}{display:grid;gap:4px;margin:0;padding:0;list-style:none}`,
        `.${S.homeRow}{display:flex;align-items:center;gap:8px;min-width:0;padding:6px 8px;border-radius:var(--dsw-radius-sm);border:1px solid var(--dsw-alias-border-l2);background:${layer}}`,
        `.${S.rowDot}{flex:none;width:8px;height:8px;border-radius:50%;background:${toneVar}}`,
        `:is(.${S.rowTitle},.${S.rowPath}){max-width:100%;padding:0;border:0;background:none;color:inherit;text-align:start;cursor:pointer;overflow:hidden;white-space:nowrap;text-overflow:ellipsis}`,
        `.${S.rowTitle}{font:var(--dsw-font-xs-strong-13)}`,
        `:is(.${S.rowTitle},.${S.rowPath}):hover{text-decoration:underline}`,
        `.${S.rowMeta}{display:flex;align-items:center;gap:6px;min-width:0;font:var(--dsw-font-xxs-12);color:var(--dsw-alias-label-secondary)}`,
        `.${S.rowMeta}>*+*::before{content:"·";margin-inline-end:6px;color:var(--dsw-alias-label-tertiary)}`,
        `.${S.rowPath}{display:inline-flex;align-items:center;gap:4px;flex:0 1 auto;min-width:0;font:inherit;color:inherit}`,
        `.${S.rowState}{flex:none;max-width:${BOARD.rowStateShare};overflow:hidden;white-space:nowrap;text-overflow:ellipsis;color:var(--dsw-alias-label-primary)}`,
        `.${S.tiles}{display:grid;grid-template-columns:repeat(${BOARD.grid.tiles},minmax(0,1fr));gap:8px;margin:0;padding:0;list-style:none}`,
        `.${S.tile}{width:100%;height:100%;box-sizing:border-box;display:grid;align-content:start;gap:6px;padding:10px;text-align:start;border-radius:var(--dsw-radius-md);border:1px solid var(--dsw-alias-border-l2);background:${layer};color:inherit;font:inherit;cursor:pointer}`,
        `.${S.tile}:hover{border-color:${mix(accentVar, BOARD.mix.glowBorder, 'var(--dsw-alias-border-l2)')}}`,
        `.${S.tile}[${HOOK.completed}]{opacity:.6}`,
        `.${S.proceduresTile}{border-style:dashed;background:transparent}`,
        `.${S.tileHead}{display:flex;align-items:center;gap:8px;min-width:0}`,
        `.${S.tileHead} strong{flex:1;min-width:0;font:var(--dsw-font-xs-strong-13);overflow-wrap:anywhere}`,
        `.${S.tileCounts}{display:flex;flex-wrap:wrap;gap:2px 8px}`,
        `.${S.tileSub}{font:var(--dsw-font-xxs-12);color:var(--dsw-alias-label-tertiary);overflow:hidden;white-space:nowrap;text-overflow:ellipsis}`,
        `@container (max-width:${BOARD.grid.narrowPx}px){.${S.tiles}{grid-template-columns:1fr}.${S.pulse}{grid-template-columns:repeat(${BOARD.grid.narrowPulse},minmax(0,1fr))}}`,
      ].join('')
      const url = (path) => new URL(path, document.baseURI)
      /** The browser's IANA zone, sent on each read so the board's day is the owner's (§6). */
      const zonePath = (path) => {
        const zone = Intl.DateTimeFormat().resolvedOptions().timeZone
        return zone ? path + BOARD.zoneQuery + encodeURIComponent(zone) : path
      }
      /** A field that may be missing or broken on a frame, read as a list. */
      const list = (value) => (Array.isArray(value) ? value : [])
      // A frame that is not a board keeps the last good one, so the tab never draws a broken board.
      const isBoard = (value) => value !== null && typeof value === 'object' && Array.isArray(value.tasks) && Array.isArray(value.memos)

      /** Same-origin board requests; status 0 when no answer came. Never throws. */
      async function request(path, payload, signal) {
        try {
          const write = payload === undefined ? {} : { method: 'POST', headers: { 'content-type': 'application/json' }, body: JSON.stringify(payload) }
          const response = await fetch(url(path), { credentials: 'same-origin', cache: 'no-store', signal, ...write })
          return { status: response.status, body: await response.json().catch(() => null) }
        } catch { return { status: 0, body: null } }
      }

      // What the feed holds with no subscriber: nothing of an earlier subscription's board survives it.
      const FEED_START = Object.freeze({ board: undefined, lost: false, closed: false, unavailable: false })
      /**
       * The one board as the page holds it: `{board, lost, closed, unavailable}`, shared by every
       * mounted tab and header entry, and held only while one is mounted.
       *
       * Opening reads the board once (GET with the owner's zone: that read is what stores the zone, and it
       * draws the board before a first frame), then follows it. On the Fishball page the board is a topic
       * of core's one page stream (`BOARD.pageStream`): a browser holds at most 6 HTTP/1.1 connections per
       * host, shared by every tab, and DSH's own calls queue behind open streams, so an amenity adds a
       * topic, never a connection (the user, 2026-11-21). When that service is absent, the row's own SSE
       * route is opened instead; EventSource retries by itself and a valid frame clears `lost`.
       */
      function createFeed(ctx) {
        let state = FEED_START
        const listeners = new Set()
        let leave
        const set = (next) => { state = { ...state, ...next }; listeners.forEach((listener) => listener()) }
        // `false` refuses the frame on the page connection, so its health does not clear the tab's notice.
        const take = (board) => {
          if (!isBoard(board)) return false
          set({ board, lost: false, closed: false, unavailable: false })
          return true
        }
        function ownSource(takeFrame) {
          const source = new EventSource(url(zonePath(BOARD.route.events)), { withCredentials: true })
          source.onmessage = (event) => { try { takeFrame(JSON.parse(event.data)) } catch { set({ lost: true }) } }
          source.onerror = () => set({ lost: true, closed: source.readyState === EventSource.CLOSED })
          return () => source.close()
        }
        // The frame names the manager beside the board; it wins over the board's own copy.
        const pageBoard = (frame) => (isBoard(frame?.board) && frame.managerSessionId !== undefined ? { ...frame.board, managerSessionId: frame.managerSessionId } : frame?.board)
        function open() {
          const abort = new AbortController()
          // What this subscription hears is dropped once it is left: a sink may still deliver after its
          // unsubscribe, and nothing of a left subscription may reach the next one.
          const own = (handle) => (value) => !abort.signal.aborted && handle(value)
          // Only a frame of this subscription supersedes its opening read: the read is then older news. A
          // board left from an earlier subscription never does (it may be another manager's, or the core
          // may have gone: the read's answer, a 503 included, is what the tab shows).
          let framed = false
          const takeFrame = own((board) => {
            const taken = take(board)
            framed ||= taken
            return taken
          })
          void request(zonePath(BOARD.route.board), undefined, abort.signal).then(own(({ body }) => {
            if (framed || take(body)) return
            set({ unavailable: body?.code === BOARD.code.unavailable })
          }))
          const shared = ctx.get(BOARD.pageStream.client)
          const leaveSource = typeof shared?.subscribe === 'function'
            ? shared.subscribe(BOARD.pageStream.topic, {
              frame: (frame) => takeFrame(pageBoard(frame)),
              health: own((word) => set({ lost: word !== BOARD.health.live, closed: word === BOARD.health.closed })),
            })
            : ownSource(takeFrame)
          return () => { abort.abort(); leaveSource?.() }
        }
        return {
          get: () => state,
          subscribe(listener) {
            listeners.add(listener)
            leave ??= open()
            return () => {
              listeners.delete(listener)
              if (listeners.size > 0) return
              leave?.()
              leave = undefined
              // The last subscriber gone, the snapshot goes too (§4: the board is drawn only on the
              // manager's conversation, and the next mount may be another one, or the manager may change).
              state = FEED_START
            }
          },
        }
      }

      /** The active language, re-rendering on its change (copy and dates follow it). */
      const useLanguage = (ctx) => React.useSyncExternalStore((listener) => ctx.locale.subscribe(listener), () => ctx.locale.getLocale().active)
      const useFeed = (feed) => React.useSyncExternalStore(feed.subscribe, feed.get)

      /**
       * The board's clock: an instant in the board's zone, as a time when it is on the board's today
       * (server `now`), else with its date. A zone or language Intl does not know falls back to the
       * browser's own rather than breaking the tab.
       */
      function clockOf(board, language) {
        const make = (options) => {
          try { return new Intl.DateTimeFormat(language, { ...options, timeZone: board.timeZone }) } catch { return new Intl.DateTimeFormat(undefined, options) }
        }
        const day = make(BOARD.clock.day)
        const time = make(BOARD.clock.time)
        const dated = make(BOARD.clock.dated)
        const today = Number.isFinite(board.now) ? day.format(board.now) : undefined
        return (at) => (Number.isFinite(at) ? (day.format(at) === today ? time : dated).format(at) : undefined)
      }

      /**
       * A review decision's refusal, naming its actual reason (the task's status now, a newer review, or
       * the session that runs, waits or could not be reached), from the host's answer fields.
       */
      const REVIEW_REFUSAL = Object.freeze({
        [BOARD.code.reviewStatusChanged]: (t, body) => t('reviewStatusChanged', { status: statusText(t, body.status) }),
        [BOARD.code.reviewReplaced]: (t) => t('reviewReplaced'),
        [BOARD.code.reviewSessionBusy]: (t, body) => t('reviewSessionBusy', { session: shortIdOf(body.sessionId), state: vocabText(t, BOARD.vocab.session, body.state) }),
        [BOARD.code.reviewUnavailable]: (t, body) => t('reviewUnavailable', { session: shortIdOf(body.sessionId) }),
      })
      /** A close's (Drop's, Approve's) sessions that could not be stopped or released (the owner's line names them). */
      // A close answers its sessions beside the task; a Project deletion inside its receipt.
      const failedOf = (body) => list(body?.sessions ?? body?.deleted?.sessions).filter((session) => BOARD.failedOutcomes.includes(session.outcome)).map((session) => shortIdOf(session.sessionId))
      /**
       * The outcome line of any write, from the route's answer: `copy.done` names its success copy,
       * `copy.unstopped` (a close's) the one naming sessions it could not stop.
       */
      function outcomeOf(t, { status, body }, copy, vars) {
        if (status === BOARD.http.ok && body?.ok === true) {
          const failed = failedOf(body)
          return failed.length > 0 && copy.unstopped ? { text: t(copy.unstopped, { ...vars, sessions: failed.join(BOARD.listSeparator) }), done: true, error: true } : { text: t(copy.done, vars), done: true }
        }
        const code = body?.code
        const refusal = REVIEW_REFUSAL[code]?.(t, body)
        // An unreachable worker is a verification failure to retry, not a changed review: no stale refresh.
        if (code === BOARD.code.reviewUnavailable) return { text: refusal, error: true }
        if (code === BOARD.code.stale || refusal) {
          const changed = refusal ?? t(copy.stale ?? 'changed')
          return { text: list(body?.sessions).length > 0 ? joinText(changed, t('staleCleanup')) : changed, error: true, stale: true }
        }
        if (code === BOARD.code.unavailable) return { text: t('unavailable'), error: true }
        if (typeof code === 'string') return { text: t('refused', { code, hint: body.hint ?? '' }), error: true, field: body.field }
        return { text: t('failed'), error: true }
      }

      /**
       * One write at a time for a screen; its outcome line stays until the next write or screen. `say`
       * shows a line that is no write's (the quote's answer), in the same place.
       */
      function useWrite(t) {
        const [busy, setBusy] = React.useState(false)
        const [outcome, setOutcome] = React.useState(undefined)
        const send = async (path, payload, copy, vars) => {
          setBusy(true)
          setOutcome(undefined)
          const result = outcomeOf(t, await request(path, payload), copy, vars)
          setBusy(false)
          setOutcome(result)
          return result
        }
        return { busy, outcome, send, say: setOutcome, clear: () => setOutcome(undefined) }
      }

      const isOpen = (task) => BOARD.open.includes(task.status)
      const openOf = (counts) => BOARD.open.reduce((sum, status) => sum + (counts?.[status] ?? 0), 0)
      const totalOf = (counts) => statuses.reduce((sum, status) => sum + (counts?.[status] ?? 0), 0)
      /** A folder whose whole subtree has tasks and all of them are closed (hidden at Home until requested). */
      const isCompleted = (project) => totalOf(project.subtree) > 0 && openOf(project.subtree) === 0
      /** The open statuses with a count in `counts`, in BOARD.open's order. */
      const openStatusesOf = (counts) => BOARD.open.filter((status) => counts?.[status] > 0)
      /**
       * The view's reading of the board's Projects (the host's preorder with subtree counts): each by ID,
       * its children, and its path from Home, walked by parent ID (iteratively: no depth limit).
       */
      function forestOf(projects) {
        const byId = new Map(projects.map((project) => [project.id, project]))
        const children = new Map()
        for (const project of projects) children.set(project.parent_project_id, [...(children.get(project.parent_project_id) ?? []), project])
        const path = (id) => {
          const levels = []
          for (let project = byId.get(id); project; project = byId.get(project.parent_project_id)) levels.unshift(project)
          return levels
        }
        return { byId, children: (id) => children.get(id) ?? [], path }
      }

      /** A server vocabulary value as copy; a value without copy is shown as given (`fallback` overrides). */
      const vocabText = (t, prefix, value, fallback = value) => (Object.hasOwn(en, prefix + value) ? t(prefix + value) : fallback)
      const statusText = (t, status) => vocabText(t, BOARD.vocab.status, status)
      // A DSH session id may begin with its kind ("session-…"): drop that word so the short id tells sessions apart.
      const shortIdOf = (sessionId) => BOARD.shortId.prefix + String(sessionId).replace(BOARD.shortId.kind, '').slice(0, BOARD.shortId.length)
      /** Class names joined, the empty ones left out. */
      const classes = (...names) => names.filter(Boolean).join(BOARD.classSeparator)
      const joinText = (...parts) => parts.filter(Boolean).join(BOARD.textSeparator)
      /** A label and its number as one phrase ("Needs you · 2"). */
      const countLabel = (label, n) => joinText(label, String(n))
      /** A control that opens a Project: its hook and the jump by ID (a folder row, a tile). */
      const projectTarget = (view, project) => ({ [HOOK.project]: project.id, onClick: () => view.navigate(project.id) })
      const button = (label, onClick, props) => h(Button, { ...BOARD.button, onClick, ...props }, label)
      const iconButton = (label, Icon, onClick, extra) => h(Tooltip, { ...BOARD.tooltip, label }, h(Button, { ...BOARD.button, 'aria-label': label, onClick, ...extra }, h(Icon, { size: BOARD.icon })))
      /**
       * The screen header's corner control, icon-only and quiet until hovered: the board's settings gear,
       * and on the settings screen the way back in exactly the same spot and size (the user, 2026-11-29:
       * after a click the eyes stay where they clicked, so the way back must appear right there).
       */
      const Corner = ({ children }) => h('span', { className: S.corner }, children)
      const cornerButton = (label, Icon, onClick, action) => iconButton(label, Icon, onClick, { [HOOK.action]: action })
      const chevron = () => h('span', { className: S.chevron, 'aria-hidden': true }, h(IconChevronDownOutlineRegular, { size: BOARD.smallIcon }))
      /** A native disclosure button: `open` is its aria-expanded; the chevron turns with it (sheet). */
      const disclosure = ({ open, label, ...props }, ...children) =>
        h(BOARD.native.button, { type: BOARD.button.type, 'aria-expanded': open, 'aria-label': label, ...props }, ...children)

      /** A task's one status chip: awaiting review is a status of its own, so there is no second tag. */
      const Chip = ({ t, status }) => h('span', { className: S.chip, [HOOK.chip]: status }, statusText(t, status))
      /** A line for the user: an error is an alert, anything else a polite status. */
      const Notice = ({ text, error = false, extra }) => h('p', { className: error ? S.error : S.notice, role: error ? 'alert' : 'status', ...extra }, text)
      const Empty = ({ t }) => h('p', { className: S.empty, [HOOK.empty]: true }, t('empty'))
      /** A titled block of a screen. */
      const Section = ({ title, extra, children }) => h('section', { className: S.section, ...extra }, h('h3', { className: S.subheading }, title), children)

      /** The smiling fish of Fishball's onboarding welcome (BOARD.fish). */
      const Fish = ({ size } = {}) => h('svg', { className: size ? undefined : S.fish, width: size, height: size, viewBox: BOARD.fish.viewBox, 'aria-hidden': true, [HOOK.fish]: true },
        h('path', { d: BOARD.fish.body, fill: BOARD.fish.fill }),
        h('path', { d: BOARD.fish.smileEye, fill: BOARD.accent.fishball }))
      /** The quote mark at a card's top right: what activating the card does. */
      const QuoteGlyph = () => h('span', { className: S.quoteMark, 'aria-hidden': true },
        h('svg', { width: BOARD.smallIcon, height: BOARD.smallIcon, viewBox: BOARD.quoteGlyph.viewBox, fill: 'none' },
          h('path', { d: BOARD.quoteGlyph.path, stroke: 'currentColor', strokeWidth: BOARD.quoteGlyph.stroke, strokeLinejoin: 'round' })))

      /**
       * Every screen's frame: its heading (focused when the screen opens, so a keyboard or screen-reader
       * user lands on it), its corner control (`corner`: the board's settings gear, or `back`: the close
       * button the settings screen puts in that same corner) and its outcome and connection lines. The
       * header never wraps the corner: it stays at the top right on every screen. Home's title bar is the
       * fish and the title inside the cockpit band (docs/design/taskboard-home); every other screen's is
       * Back and its directory (`trail`: the levels above it, `title` its own), the owner, 2026-12-05:
       * "子级页面里改为显示返回按钮和 directory 导航". That bar stays at the top with its `band` (a
       * Project's summary) as one sticky unit.
       */
      function Screen({ t, title, back, trail, corner, band, focus, headingRef, lines, extra, children }) {
        const own = React.useRef(null)
        // The board passes its own ref, so an action that removes the focused control can move focus here.
        const heading = headingRef ?? own
        React.useEffect(() => { if (focus) heading.current?.focus({ preventScroll: true }) }, [])
        const top = back
          ? h('div', { className: S.top },
            iconButton(back.label, IconChevronLeftOutlineRegular, back.onClick, { [HOOK.action]: BOARD.action.back }),
            h(Crumbs, { t, trail, title, headingRef: heading }), corner ?? null)
          : h('div', { className: S.top },
            h('span', { className: S.headingIcon, 'aria-hidden': true }, h(Fish, { size: BOARD.headingIconPx })),
            h('h2', { className: S.heading, tabIndex: -1, ref: heading }, title), corner ?? null)
        return h('section', { className: S.screen, 'aria-label': title, ...extra },
          h('header', { className: back ? S.sticky : S.cockpit, [HOOK.sticky]: true }, top, band),
          lines.filter(Boolean).map((line, index) => h(Notice, { key: index, ...line })),
          children)
      }

      /**
       * A child screen's directory: its levels from Home (the fish mark) to itself, each a jump. A path of
       * more than BOARD.shortPath levels keeps Home, the parent and itself and folds the rest behind "…",
       * whose list names them in order; in a narrow bar the parent gives way first, so the current level
       * (the screen's heading) always shows. `trail`: `[{key, name, home?, onOpen}]`, Home first.
       */
      function Crumbs({ t, trail, title, headingRef }) {
        const [open, setOpen] = React.useState(false)
        const menu = React.useRef(null)
        const menuId = React.useId()
        React.useEffect(() => {
          if (!open) return undefined
          // A press outside the "…" list closes it, as Escape does.
          const close = (event) => { if (!menu.current?.contains(event.target)) setOpen(false) }
          document.addEventListener('pointerdown', close)
          return () => document.removeEventListener('pointerdown', close)
        }, [open])
        const folded = trail.length + 1 > BOARD.shortPath ? trail.slice(1, -1) : []
        const jump = (level, className) => h(BOARD.native.button, {
          key: level.key, type: BOARD.button.type, className, title: level.name, [HOOK.crumb]: level.key, onClick: level.onOpen,
          ...(level.home ? { 'aria-label': level.name } : {}),
        }, level.home ? h(Fish, { size: BOARD.smallIcon }) : level.name)
        // A separator's key is the level's after it, marked so it never collides with that level's own.
        const separator = (key) => h('span', { key: BOARD.pathSeparator + key, className: S.separator, 'aria-hidden': true }, BOARD.pathSeparator)
        const parts = trail.filter((level) => !folded.includes(level)).flatMap((level, index) => [
          index > 0 ? separator(level.key) : null,
          jump(level, classes(S.crumb, level.home && S.homeCrumb)),
          index === 0 && folded.length > 0 ? [separator(BOARD.crumbKey.more), h('span', { key: BOARD.crumbKey.more, className: S.more, ref: menu },
            h(BOARD.native.button, {
              type: BOARD.button.type, className: S.crumb, 'aria-label': t('earlierProjects'), title: t('earlierProjects'),
              'aria-expanded': open, 'aria-controls': menuId, [HOOK.action]: BOARD.action.ancestors, onClick: () => setOpen(!open),
            }, BOARD.ellipsis),
            h('ul', { className: S.ancestors, id: menuId, hidden: !open }, folded.map((level) => h('li', { key: level.key }, jump(level, S.ancestor)))))] : null,
        ])
        const onKeyDown = (event) => {
          if (event.key !== BOARD.key.escape || !open) return
          event.preventDefault()
          setOpen(false)
        }
        return h('nav', { className: S.crumbs, 'aria-label': t('projectPath'), [HOOK.breadcrumb]: true, onKeyDown },
          parts, trail.length > 0 ? separator(BOARD.crumbKey.current) : null,
          h('h2', { className: classes(S.heading, S.current), tabIndex: -1, 'aria-current': 'page', title, ref: headingRef }, title))
      }

      const codePoints = (text) => [...text].length
      /**
       * Past the host's bound for an owner's required text, counted as the host counts it: trimmed, in
       * code points. Never HTML maxlength: it counts UTF-16 units, so an astral character counts twice and
       * a line the host accepts could not be typed or pasted whole.
       */
      const overChars = (text, maxChars) => codePoints(text.trim()) > maxChars
      /** An owner's required text the host takes: not blank and within its bound. */
      const sendable = (text, maxChars) => text.trim() !== '' && !overChars(text, maxChars)
      /** A muted note; a long one (BOARD.note) is clamped behind Show more / Show less. */
      function Note({ id, text, view }) {
        if (!text) return null
        const long = codePoints(text) > BOARD.note.clampChars || text.includes(BOARD.note.lineBreak)
        const open = view.flipped(BOARD.flip.note + id)
        return h('div', { className: S.noteBox },
          h('p', { className: classes(S.note, long && !open && S.clamp), [HOOK.note]: true }, text),
          long ? disclosure({ className: S.link, open, onClick: () => view.flip(BOARD.flip.note + id) }, view.t(open ? 'showLess' : 'showMore')) : null)
      }

      /** One attached (or unassigned) session: short id, its title (untrusted: plain text) and state. */
      const SessionRow = ({ t, session }) => h('li', { className: S.session, [HOOK.sessionRow]: session.sessionId },
        h('code', { className: S.shortId }, shortIdOf(session.sessionId)),
        h('span', null, session.title || t('untitledSession')),
        h('span', { className: S.badge, [HOOK.sessionState]: session.state }, vocabText(t, BOARD.vocab.session, session.state)))
      /** Sessions on the connector line. */
      const SessionList = ({ t, sessions, label }) => (sessions.length > 0
        ? h('ul', { className: S.sessions, 'aria-label': label }, sessions.map((session) => h(SessionRow, { key: session.bindingId ?? session.sessionId, t, session })))
        : null)

      /** A task's wake line; nothing for a state without copy (running, not-actionable). */
      const wakeText = (t, wake, clock) => (wake?.state === BOARD.wakeState.waiting && Number.isFinite(wake.nextAt)
        ? t('wake.next', { time: clock(wake.nextAt) })
        : vocabText(t, BOARD.vocab.wake, wake?.state, null))
      const runningText = (t, n) => (n === 1 ? t('running1') : t('runningN', { n }))
      /** The attached sessions this snapshot confirms running (idle and unknown never count). */
      const runningOf = (task) => list(task.sessions).filter((session) => session.state === BOARD.running).length

      /**
       * What keeps a task going, replacing the old "Waiting: session running": "2 sessions running" while
       * any runs, else the host's wake line. "Waiting for you" stays beside running work, since a
       * waiting session holds the task blocked whatever else runs; so does an unconfirmed delivery.
       */
      const BESIDE_RUNNING = Object.freeze([BOARD.wakeState.waitingForOwner])
      function WakeMeta({ t, task, clock }) {
        const running = runningOf(task)
        const wakeShown = running === 0 || BESIDE_RUNNING.includes(task.wake?.state)
        const wake = wakeShown ? wakeText(t, task.wake, clock) : null
        if (running === 0 && !wake && !task.wake?.delivery) return null
        return h('div', { className: S.meta },
          running > 0 ? h('span', { className: S.running, [HOOK.running]: running }, runningText(t, running)) : null,
          wake ? h('span', { [HOOK.wake]: task.wake.state }, wake) : null,
          task.wake?.delivery ? h('span', { [HOOK.delivery]: task.wake.delivery }, t('deliveryUnconfirmed')) : null)
      }

      /** The quote a card puts in Fishball's composer: one JSON object, the full id and the title as shown. */
      const quoteTextOf = (task) => JSON.stringify({ id: task.id, title: task.title })
      /**
       * Whether a click on a card's plain parts quotes it: not when it landed on one of the card's own
       * controls (they act for themselves) and not when it ends a text selection.
       */
      function quotesOnClick(event) {
        if (event.target?.closest?.(BOARD.interactive)) return false
        const selection = globalThis.getSelection?.()
        const selecting = selection && !selection.isCollapsed && selection.toString().trim() !== ''
        // Only a selection made in this card holds the quote back; one elsewhere (the chat) does not.
        return !(selecting && event.currentTarget?.contains?.(selection.anchorNode))
      }
      /**
       * The card's one large target: its title as a native button with the quote mark at its right
       * (Enter and Space quote too). The rest of the card forwards a plain click to it (`onClick` of
       * the card); its other controls are siblings, never inside this button.
       */
      const QuoteButton = ({ task, view }) => h(BOARD.native.button, {
        type: BOARD.button.type, className: S.quote, [HOOK.quote]: task.id, [HOOK.title]: true,
        'aria-label': view.t('quoteTask', { title: task.title }), title: view.t('quoteTask', { title: task.title }),
        onClick: (event) => view.quote(task, event),
      }, h('span', { className: S.title }, task.title), h(QuoteGlyph))
      const cardClick = (task, view) => (event) => { if (quotesOnClick(event)) view.quote(task, event) }
      /**
       * Where the "Quoted" tip shows, in the board's scrolled content (its root, the containing block): just
       * above a pointer's click, else above the activated control (a key press has no pointer).
       */
      function tipAt(root, event) {
        const pointer = event?.detail > 0
        const control = event?.currentTarget ?? root?.ownerDocument.activeElement
        if (!root) return { x: 0, y: 0 }
        const box = root.getBoundingClientRect()
        const rect = pointer ? null : control?.getBoundingClientRect?.()
        const x = pointer ? event.clientX : rect ? rect.left + rect.width / 2 : box.left
        const y = pointer ? event.clientY : rect ? rect.top : box.top
        return { x: x - box.left + root.scrollLeft, y: y - box.top + root.scrollTop }
      }

      /**
       * Reopen's glyph, the approved "Reverse loop" (amenities/taskboard/docs/proposals/reopen-icon/, B,
       * the user's choice of 2026-11-30): DSH's own regular Refresh artwork mirrored, so it turns back
       * (counter-clockwise) and no longer shares Drop's tray silhouette. Mirroring the DSH icon rather than
       * copying its path keeps its size and 1-unit stroke DSH's.
       */
      const ReopenGlyph = ({ size }) => h('span', { className: S.mirror, 'aria-hidden': true }, h(IconRefreshOutlineRegular, { size }))
      const isPending = (view, task, kind) => view.pending?.taskId === task.id && view.pending.kind === kind.name
      const OWNER_CONTROLS = Object.freeze({
        [BOARD.owner.drop.name]: Object.freeze({ label: 'dropTask', Icon: IconArchiveOutlineRegular, action: BOARD.action.drop }),
        [BOARD.owner.reopen.name]: Object.freeze({ label: 'reopenTask', Icon: ReopenGlyph, action: BOARD.action.reopen }),
        cancel: Object.freeze({ label: 'cancel', Icon: IconCloseOutlineRegular, action: BOARD.action.cancel }),
      })

      /**
       * The owner's action on a card (Drop on an open task, Reopen on a closed one): a quiet icon button
       * that, once pressed, becomes Cancel in the very same slot (the user's rule: the way back sits
       * where the control was). The confirmation it opens takes the focus; Cancel stays under the pointer.
       */
      function OwnerSlot({ task, kind, view }) {
        const pending = isPending(view, task, kind)
        const { label, Icon, action } = pending ? OWNER_CONTROLS.cancel : OWNER_CONTROLS[kind.name]
        return h('span', { className: S.slot }, iconButton(view.t(label), Icon, () => view.setPending(pending ? undefined : { taskId: task.id, kind: kind.name }), { [HOOK.action]: action, disabled: view.busy }))
      }

      /** Escape closes an open confirmation, as its Cancel does. */
      const closeOnEscape = (view) => (event) => { if (event.key === BOARD.key.escape) { event.preventDefault(); view.setPending(undefined) } }
      /** Drop's short confirmation under the card's facts. */
      function DropConfirm({ task, view }) {
        const ref = React.useRef(null)
        React.useLayoutEffect(() => { ref.current?.querySelector(marked(HOOK.action))?.focus({ preventScroll: true }) }, [])
        return h('div', { ref, className: S.confirm, [HOOK.confirm]: BOARD.owner.drop.name, onKeyDown: closeOnEscape(view) },
          h('span', { className: S.note }, view.t('dropConfirm')),
          button(view.t('confirmDrop'), () => view.act(BOARD.owner.drop, task), { variant: BOARD.variant.primary, disabled: view.busy, [HOOK.action]: BOARD.action.confirmDrop }))
      }

      /**
       * Reopen's one line for Fishball, required (the user, 2026-11-30; the host refuses a blank one):
       * Reopen stays disabled until it holds text within the host's bound; a line past it is marked
       * invalid, as the procedure editor marks a refused field. Enter confirms, Escape closes it as Cancel does.
       */
      function ReopenConfirm({ task, view }) {
        const [text, setText] = React.useState('')
        const ready = sendable(text, BOARD.instructionChars)
        const over = overChars(text, BOARD.instructionChars)
        const confirm = () => { if (ready) view.act(BOARD.owner.reopen, task, { instruction: text }) }
        // The field takes both keys itself: Enter confirms, Escape cancels (as Drop's confirmation does).
        const onKeyDown = (event) => { if (event.key === BOARD.key.enter) { event.preventDefault(); confirm() } else closeOnEscape(view)(event) }
        return h('div', { className: S.confirm, [HOOK.confirm]: BOARD.owner.reopen.name },
          h('input', {
            type: BOARD.native.text, className: classes(S.input, over && S.invalid), 'aria-invalid': over || undefined, [HOOK.reopenInput]: true, value: text, autoFocus: true,
            placeholder: view.t('reopenPlaceholder'), 'aria-label': view.t('reopenPlaceholder'), disabled: view.busy,
            onChange: (event) => setText(event.target.value), onKeyDown,
          }),
          button(view.t('confirmReopen'), confirm, { variant: BOARD.variant.primary, disabled: view.busy || !ready, [HOOK.action]: BOARD.action.confirmReopen }))
      }

      /**
       * Approve (the approved design, docs/proposals/taskboard-approve/): a labeled native button,
       * outside the title's quote button, so the card's click guard (BOARD.interactive) never quotes on
       * it and the composer draft is untouched. One click, no confirmation, no note.
       */
      const ApproveButton = ({ view, title, onApprove, action }) => button(view.t('approve'), onApprove, {
        variant: BOARD.variant.outline, className: S.approve, 'aria-label': view.t('approveTask', { title }),
        disabled: view.busy, [HOOK.action]: action,
      })
      /** Approve of a task's own review, and of one step's review (the same route, by the step's review ID). */
      const TaskApprove = ({ view, task }) => h(ApproveButton, { view, title: task.title, onApprove: () => view.approve(task), action: BOARD.action.approve })
      const StepApprove = ({ view, task, step }) => h(ApproveButton, { view, title: step.name, onApprove: () => view.approveStep(task, step), action: BOARD.action.approveStep })
      /** The owner's controls of an open card: Approve immediately left of Drop on a task awaiting review; else Drop alone. */
      const OwnerActions = ({ task, kind, view }) => (task.status === BOARD.awaitingReview
        ? h('span', { className: S.owners }, h(TaskApprove, { task, view }), h(OwnerSlot, { task, kind, view }))
        : h(OwnerSlot, { task, kind, view }))

      /**
       * Shared card facts, kept as siblings for the full card and the expanded condensed row. A
       * procedure step's sessions are listed under their step (CardProcedure), so only the others here.
       */
      const taskFacts = (task, view, sessions) => {
        const { t } = view
        return [h(SessionList, { t, sessions: sessions.filter((session) => !session.stepId), label: t('sessionsOf', { title: task.title }) }), h(Note, { id: task.id, text: task.note, view })]
      }

      const StepBadge = ({ t, state }) => h('span', { className: S.stepBadge, [HOOK.stepState]: state },
        state === BOARD.procedure.step.done ? h(Glyph, { glyph: BOARD.tickGlyph, size: BOARD.glyphPx.step }) : null, vocabText(t, BOARD.vocab.step, state))
      /** A step that ends in the owner's review: the loop mark of the approved mock. */
      const LoopMark = ({ t }) => h('span', { className: S.loop, role: 'img', title: t('ownerReview'), 'aria-label': t('ownerReview') }, h(Glyph, { glyph: BOARD.loopGlyph, size: BOARD.glyphPx.loop }))
      /** A step's sessions, or "No session". */
      const StepSessions = ({ t, sessions, step }) => (sessions.length > 0
        ? h(SessionList, { t, sessions, label: t('sessionsOf', { title: step.name }) })
        : h('ul', { className: S.sessions }, h('li', { className: classes(S.session, S.noSession) }, t('noSession'))))
      const sessionsOfStep = (task, step) => list(task.sessions).filter((session) => list(step.sessions).includes(session.bindingId))
      const isStepReview = (step) => step.state === BOARD.procedure.step.review && step.review_record

      /**
       * A procedure task's card: the procedure's name with the way to its flow, then its current stage
       * only, one row per step with its state, its sessions and, while it awaits the owner, Approve. No
       * counter, bar or percentage (the approved design).
       */
      function CardProcedure({ task, view }) {
        const { t } = view
        const { procedure } = task
        const steps = currentStepsOf(task)
        return h('div', { className: S.cardProc, [HOOK.procedure]: task.id },
          h('div', { className: S.procHead }, h(Glyph, { glyph: BOARD.flowGlyph, size: BOARD.smallIcon }), h('span', { className: S.grow }, procedure.name),
            h(BOARD.native.button, { type: BOARD.button.type, className: S.link, [HOOK.action]: BOARD.action.taskProcedure, onClick: () => view.openFlow(task.id) }, t('procedure'))),
          steps.length > 0 ? h('ul', { className: S.cardSteps }, steps.map((step) => h('li', { key: step.id, className: S.cardStep, [HOOK.step]: step.id, [HOOK.stepState]: step.state },
            h('div', { className: S.cardStepHead },
              h('span', { className: S.stepName }, step.name), step.review ? h(LoopMark, { t }) : null, h(StepBadge, { t, state: step.state }),
              isStepReview(step) ? h(StepApprove, { view, task, step }) : null),
            h(StepSessions, { t, sessions: sessionsOfStep(task, step), step })))) : null)
      }

      /** A task as the view draws it: a full card while open, condensed to one line once closed. */
      const TaskNode = ({ task, view }) => h(isOpen(task) ? FullRow : CondensedRow, { task, view })

      /**
       * A full card: title (quoting it), status and the owner's Drop (with Approve while it awaits
       * review); what keeps it going (running sessions or the wake); its sessions; its note.
       */
      function FullRow({ task, view }) {
        const { t } = view
        return h('li', { [HOOK.task]: task.id, [HOOK.status]: task.status },
          h('div', { className: S.card, onClick: cardClick(task, view) },
            h('div', { className: S.head }, h(QuoteButton, { task, view })),
            h('div', { className: S.meta }, h(Chip, { t, status: task.status }), h(OwnerActions, { task, kind: BOARD.owner.drop, view })),
            isPending(view, task, BOARD.owner.drop) ? h(DropConfirm, { task, view }) : null,
            h(WakeMeta, { t, task, clock: view.clock }),
            task.procedure ? h(CardProcedure, { task, view }) : null,
            ...taskFacts(task, view, list(task.sessions))))
      }

      /**
       * A closed task condensed to one line: a mark, the title (quoting it), the status, its details
       * disclosure and Reopen; done glows green, dropped is grey. Its note hides behind the disclosure.
       */
      function CondensedRow({ task, view }) {
        const { t } = view
        const sessions = list(task.sessions)
        const hasDetails = Boolean(task.note) || sessions.length > 0
        const open = view.flipped(BOARD.flip.details + task.id)
        const Mark = task.status === BOARD.done ? IconCheckCircleFillRegular : IconCloseCircleFillRegular
        return h('li', { className: S.condensed, [HOOK.task]: task.id, [HOOK.status]: task.status, [HOOK.condensed]: true },
          h('div', { className: S.line, onClick: cardClick(task, view) },
            h('span', { className: S.mark, 'aria-hidden': true }, h(Mark, { size: BOARD.smallIcon })),
            h(QuoteButton, { task, view }),
            h(Chip, { t, status: task.status }),
            hasDetails ? disclosure({ className: S.toggle, open, label: t('showDetails'), onClick: () => view.flip(BOARD.flip.details + task.id) }, chevron()) : null,
            h(OwnerSlot, { task, kind: BOARD.owner.reopen, view })),
          isPending(view, task, BOARD.owner.reopen) ? h('div', { className: S.details }, h(ReopenConfirm, { task, view })) : null,
          hasDetails && open ? h('div', { className: S.details, [HOOK.details]: true }, ...taskFacts(task, view, sessions)) : null)
      }

      const countText = (t, status, n) => t('statusSection', { status: statusText(t, status), n })
      const tallyText = (t, counts) => {
        const n = totalOf(counts)
        return t(n === 1 ? 'tally1' : 'tallyN', { n, open: openOf(counts) })
      }
      const sectionControls = (view, status) => ({
        open: view.sectionOpen(status), 'aria-controls': view.sectionId(status), onClick: () => view.toggleSection(status),
      })

      /**
       * A Project's sticky summary (this Project with its descendants): its label and total, then its open
       * counts per status, with no bar (the owner removed every bar). A count controls a status section
       * only when this Project has direct tasks in that status; a descendants-only count is plain data.
       */
      function Summary({ view, counts, direct }) {
        const { t } = view
        const shown = openStatusesOf(counts)
        const count = (status) => {
          const label = countText(t, status, counts[status])
          const props = { key: status, className: S.count, [HOOK.count]: status }
          const body = [h('strong', { key: status }, counts[status]), statusText(t, status)]
          return direct.some((task) => task.status === status)
            ? disclosure({ ...sectionControls(view, status), label, ...props }, ...body)
            : h('span', { title: label, 'aria-label': label, role: 'img', ...props }, ...body)
        }
        return h('div', { className: S.summary, [HOOK.summary]: true },
          h('div', { className: S.scope }, h('strong', null, t('projectScope')), h('small', null, tallyText(t, counts))),
          shown.length > 0 ? h('div', { className: S.counts }, shown.map(count)) : null)
      }

      /** The direct tasks' sections in status order; each heading counts direct tasks only. */
      function StatusSections({ view, tasks }) {
        return statuses.map((status) => [status, tasks.filter((task) => task.status === status)]).filter(([, rows]) => rows.length > 0).map(([status, rows]) => {
          const label = countText(view.t, status, rows.length)
          const controls = sectionControls(view, status)
          return h('section', { key: status, className: S.group, [HOOK.section]: status, 'aria-label': label },
            h('h3', null, disclosure({ ...controls, className: S.groupToggle, [HOOK.sectionToggle]: status }, chevron(), label)),
            h('div', { id: view.sectionId(status), hidden: !controls.open }, controls.open
              ? h('ul', { className: S.list }, rows.map((task) => h(TaskNode, { key: task.id, task, view })))
              : null))
        })
      }

      /** A stroked glyph of the approved mocks (`glyph`: one of BOARD's `*Glyph` records). */
      const Glyph = ({ glyph, size = glyph.size }) => h('svg', { width: size, height: size, viewBox: glyph.viewBox, fill: 'none', 'aria-hidden': true },
        glyph.paths.map((d) => h('path', { key: d, d, stroke: 'currentColor', strokeWidth: glyph.stroke, strokeLinecap: 'round', strokeLinejoin: 'round' })))
      /** A glyph as an Icon component (`{size}`), for iconButton. */
      const glyphIcon = (glyph) => ({ size }) => h(Glyph, { glyph, size })
      const FlowIcon = glyphIcon(BOARD.flowGlyph)
      const UpIcon = glyphIcon(BOARD.upGlyph)
      const DownIcon = glyphIcon(BOARD.downGlyph)

      /** A Project page's child Projects as rows, each with its subtree's counts (Home shows tiles instead). */
      function FolderRows({ view, children }) {
        const { t } = view
        if (children.length === 0) return null
        return h('div', { className: S.folders },
          h('div', { className: S.sectionBar }, h('h3', null, t('projects'))),
          h('ul', { className: S.list }, children.map((project) => h('li', { key: project.id },
            h(BOARD.native.button, {
              type: BOARD.button.type, className: S.folder, 'aria-label': project.name + BOARD.listSeparator + tallyText(t, project.subtree), ...projectTarget(view, project),
            },
            h('span', { className: S.folderIcon }, h(Glyph, { glyph: BOARD.folderGlyph })),
            h('span', { className: S.grow }, h('strong', null, project.name), h('span', { className: S.tally }, tallyText(t, project.subtree))),
            h('span', { className: S.ahead, 'aria-hidden': true }, h(IconChevronRightOutlineRegular, { size: BOARD.smallIcon })))))))
      }

      // ---- Home: the cockpit (docs/design/taskboard-home) ------------------------------------------

      /** Where a task's procedure stands now: its current stage's steps (none once complete or without one). */
      const currentStepsOf = (task) => (task.procedure && !task.procedure.complete ? task.procedure.stages[task.procedure.stage].steps : [])
      const stepReviewsOf = (task) => currentStepsOf(task).filter(isStepReview)
      /** A block that asks the owner a question still unanswered (its userFeedback hook not resolved). */
      const isAsking = (task) => task.status === BOARD.blocked && task.block?.hook?.kind === BOARD.feedbackHook && task.block.unlockedAt == null
      /**
       * What only the owner can move on a task (Home's Needs you), one entry per decision or wait: its
       * review and each step review (with Approve), a session waiting for the owner, a question.
       */
      function needsOf(view, task) {
        const { t } = view
        return [
          ...(task.status === BOARD.awaitingReview ? [{ key: task.status, state: statusText(t, task.status), action: h(TaskApprove, { view, task }) }] : []),
          ...stepReviewsOf(task).map((step) => ({ key: step.id, state: t('stepReviewOf', { step: step.name }), action: h(StepApprove, { view, task, step }) })),
          ...(task.wake?.state === BOARD.wakeState.waitingForOwner ? [{ key: task.wake.state, state: vocabText(t, BOARD.vocab.wake, task.wake.state) }] : []),
          ...(isAsking(task) ? [{ key: BOARD.feedbackHook, state: t('question') }] : []),
        ]
      }
      /** What keeps an open task going, or what it waits on, in one phrase. */
      const liveState = (view, task) => (runningOf(task) > 0 ? runningText(view.t, runningOf(task)) : wakeText(view.t, task.wake, view.clock))

      /**
       * The cockpit's numerals: one per open status, no bar; pressing one narrows Home to that status across
       * every Project. A zero stays in the keyboard order (aria-disabled), and a pressed one can always be released.
       */
      function Pulse({ view, counts }) {
        const { t } = view
        return h('div', { className: S.pulse, role: 'group', 'aria-label': t('openByStatus') }, BOARD.open.map((status) => {
          const n = counts?.[status] ?? 0
          const pressed = view.filter === status
          return h(BOARD.native.button, {
            key: status, type: BOARD.button.type, className: S.pulseTile, [HOOK.status]: status, [HOOK.pulse]: status,
            'aria-pressed': pressed, 'aria-disabled': n === 0 && !pressed, 'aria-label': countText(t, status, n),
            onClick: () => { if (n > 0 || pressed) view.setFilter(pressed ? undefined : status) },
          }, h('strong', null, n), h('span', null, statusText(t, status)))
        }))
      }

      /** A task on Home: two lines, never a card. Its title quotes it, its path opens its Project; only the owner's action sits at the end. */
      function HomeRow({ view, task, state, action }) {
        const { t } = view
        return h('li', { className: S.homeRow, [HOOK.status]: task.status, [HOOK.homeRow]: task.id },
          h('span', { className: S.rowDot, 'aria-hidden': true }),
          h('span', { className: S.grow },
            h(BOARD.native.button, { type: BOARD.button.type, className: S.rowTitle, title: t('quoteTask', { title: task.title }), [HOOK.quote]: task.id, onClick: (event) => view.quote(task, event) }, task.title),
            h('span', { className: S.rowMeta },
              h(BOARD.native.button, { type: BOARD.button.type, className: S.rowPath, title: joinText(t('projectPath'), task.project_path), onClick: () => view.navigate(task.project_id) },
                h(Glyph, { glyph: BOARD.folderGlyph, size: BOARD.glyphPx.step }), task.project_path),
              state ? h('span', { className: S.rowState }, state) : null)),
          action ?? null)
      }

      /**
       * One of Home's zones: its heading (with its count) and `tools` beside it, then its content. `attrs`
       * are the zone's own hooks (the unassigned sessions keep theirs).
       */
      const Zone = ({ zone, title, count, tools, attrs, children }) => h('section', { className: S.zone, [HOOK.zone]: zone, 'aria-label': title, ...attrs },
        h('div', { className: S.zoneHead }, h('h3', null, title), count === undefined ? null : h('span', { className: S.zoneCount }, count), tools), children)
      const rowsZone = (zone, title, rows) => (rows.length > 0 ? h(Zone, { key: zone, zone, title, count: rows.length }, h('ul', { className: S.homeList }, rows)) : null)

      /** "Show completed (N)" / "Hide completed (N)": the Project tiles whose whole subtree is closed. */
      const CompletedToggle = ({ view, hidden }) => (hidden > 0 ? h(BOARD.native.button, {
        type: BOARD.button.type, className: S.reveal, 'aria-pressed': view.showCompleted, [HOOK.action]: BOARD.action.toggleCompleted,
        onClick: () => view.setShowCompleted(!view.showCompleted),
      }, view.t(view.showCompleted ? 'hideCompleted' : 'showCompleted', { n: hidden })) : null)

      /** One Home tile: a glyph, a name, an optional badge, then its lines. `label` names the whole tile for screen readers. */
      const Tile = ({ glyph, name, badge, label, className, attrs, onClick, children }) => h('li', null, h(BOARD.native.button, {
        type: BOARD.button.type, className: classes(S.tile, className), 'aria-label': label, onClick, ...attrs,
      }, h('span', { className: S.tileHead }, h('span', { className: S.folderIcon }, h(Glyph, { glyph, size: BOARD.folderGlyph.size })), h('strong', null, name), badge), children))
      /** Names joined on one quiet line (a tile's child folders or procedures). */
      const NamesLine = ({ items }) => (items.length > 0 ? h('span', { className: S.tileSub }, items.map((item) => item.name).join(BOARD.textSeparator)) : null)

      /** A root Project's tile: its open counts (dot and number), its child folders and how many of its tasks need the owner. */
      function ProjectTile({ view, project, needs }) {
        const { t } = view
        const children = view.forest.children(project.id)
        const shown = openStatusesOf(project.subtree)
        return h(Tile, {
          glyph: BOARD.folderGlyph, name: project.name, attrs: { ...projectTarget(view, project), [HOOK.completed]: isCompleted(project) || undefined },
          label: joinText(project.name, tallyText(t, project.subtree), needs > 0 ? countLabel(t('needsYou'), needs) : null, children.map((child) => child.name).join(BOARD.listSeparator)),
          badge: needs > 0 ? h('span', { className: S.needBadge, 'aria-hidden': true, [HOOK.needs]: needs }, needs) : null,
        },
        shown.length > 0
          ? h('span', { className: S.tileCounts }, shown.map((status) => h('span', { key: status, className: S.count, [HOOK.count]: status, title: countText(t, status, project.subtree[status]) }, h('strong', null, project.subtree[status]))))
          : h('span', { className: S.tally }, tallyText(t, project.subtree)),
        h(NamesLine, { items: children }))
      }

      /** The global procedures' tile ends the Project grid: it opens Home's procedure library. */
      const ProceduresTile = ({ view, procedures }) => h(Tile, {
        glyph: BOARD.flowGlyph, name: view.t('globalProcedures'), className: S.proceduresTile, onClick: view.openProcedures,
        label: countLabel(view.t('globalProcedures'), procedures.length), attrs: { [HOOK.action]: BOARD.action.proceduresTile },
        badge: h('span', { className: S.zoneCount, 'aria-hidden': true }, procedures.length),
      }, h(NamesLine, { items: procedures }))

      /**
       * Home's body: with a pulse numeral pressed, every open task in that status (with the owner's
       * Approve where it applies); else the zones in order (Needs you, Running, Blocked), the root
       * Projects as tiles (those with something that needs the owner first, then by open count, then by
       * name; completed ones on request), the global procedures, the unassigned sessions and the memos.
       */
      function Home({ view, board }) {
        const { t } = view
        const open = board.tasks.filter(isOpen)
        const needs = new Map(open.map((task) => [task, needsOf(view, task)]))
        const row = (task, state, action, key = task.id) => h(HomeRow, { key, view, task, state, action })
        // Every decision a task waits on, each Approve named by its own review: sibling step reviews of one
        // stage can wait at once, and a filtered row must not hide any of them.
        const actionsOf = (task) => needs.get(task).filter((item) => item.action).map((item) => h(React.Fragment, { key: item.key }, item.action))
        if (view.filter) {
          const rows = open.filter((task) => task.status === view.filter).map((task) => row(task, liveState(view, task), actionsOf(task)))
          const clear = iconButton(t('back'), IconCloseOutlineRegular, () => view.setFilter(undefined), { [HOOK.action]: BOARD.action.clearFilter })
          return h(Zone, { zone: BOARD.zone.filter, title: statusText(t, view.filter), count: rows.length, tools: clear },
            rows.length > 0 ? h('ul', { className: S.homeList }, rows) : h(Empty, { t }))
        }
        // A Project's tile counts what needs the owner anywhere in its subtree.
        const needy = new Map()
        for (const [task, items] of needs) for (const level of view.forest.path(task.project_id)) needy.set(level.id, (needy.get(level.id) ?? 0) + items.length)
        const roots = view.forest.children(BOARD.home)
        const tiles = roots.filter((project) => view.showCompleted || !isCompleted(project))
          .toSorted((a, b) => (needy.get(b.id) ?? 0) - (needy.get(a.id) ?? 0) || openOf(b.subtree) - openOf(a.subtree) || a.name.localeCompare(b.name))
        const unassigned = list(board.unassigned)
        return [
          open.length === 0 ? h('div', { key: BOARD.zone.clean, className: S.clean, [HOOK.clean]: true }, h(Fish), h('span', null, t('clean'))) : null,
          rowsZone(BOARD.zone.needs, t('needsYou'), [...needs].flatMap(([task, items]) => items.map((item) => row(task, item.state, item.action, task.id + item.key)))),
          rowsZone(BOARD.zone.running, t('runningZone'), open.filter((task) => runningOf(task) > 0).map((task) => row(task, liveState(view, task)))),
          rowsZone(BOARD.zone.blocked, statusText(t, BOARD.blocked), open.filter((task) => task.status === BOARD.blocked && needs.get(task).length === 0).map((task) => row(task, liveState(view, task)))),
          h(Zone, { key: BOARD.zone.projects, zone: BOARD.zone.projects, title: t('projects'), tools: h(CompletedToggle, { view, hidden: roots.filter(isCompleted).length }) },
            h('ul', { className: S.tiles }, tiles.map((project) => h(ProjectTile, { key: project.id, view, project, needs: needy.get(project.id) ?? 0 })),
              h(ProceduresTile, { key: BOARD.action.proceduresTile, view, procedures: list(board.procedures).filter((item) => item.project_id === null) }))),
          unassigned.length > 0
            ? h(Zone, { key: BOARD.zone.unassigned, zone: BOARD.zone.unassigned, title: t('unassigned'), attrs: { [HOOK.unassigned]: true } }, h(SessionList, { t, sessions: unassigned, label: t('unassigned') }))
            : null,
          h(Zone, { key: BOARD.zone.memos, zone: BOARD.zone.memos, title: t('memos') }, board.memos.length === 0 ? h(Empty, { t }) : h('ul', { className: S.list },
            board.memos.map((memo) => h('li', { key: memo.id, className: classes(S.card, S.memo), [HOOK.memo]: memo.id }, h('p', { className: S.memoText }, memo.text))))),
        ]
      }

      /**
       * A deletion's modal confirmation: its title, the facts the owner confirms (label key, value) and
       * the destructive button. Cancel and Escape change nothing.
       */
      function DeleteDialog({ t, titleId, title, facts, confirm, onConfirm, onCancel, busy, hook }) {
        const ref = React.useRef(null)
        React.useLayoutEffect(() => {
          const dialog = ref.current
          // Modal where the browser offers it (focus stays inside, the board stays put underneath).
          if (typeof dialog?.showModal === 'function') { if (!dialog.open) dialog.showModal() } else dialog?.setAttribute('open', '')
          dialog?.querySelector(marked(HOOK.action))?.focus({ preventScroll: true })
        }, [])
        return h('dialog', {
          ref, className: S.dialog, ...hook, 'aria-labelledby': titleId,
          onCancel: (event) => { event.preventDefault(); onCancel() },
        },
        h('div', { className: S.dialogHead }, h(IconTrashOutlineRegular, { size: BOARD.icon }), h('h3', { id: titleId }, title)),
        h('dl', null, facts.map(([label, value]) => h(React.Fragment, { key: label }, h('dt', null, t(label)), h('dd', null, value)))),
        h('div', { className: S.dialogActions },
          button(t('cancel'), onCancel, { variant: BOARD.variant.outline, [HOOK.action]: BOARD.action.cancel }),
          button(t(confirm.label), onConfirm, { variant: BOARD.variant.primary, className: S.danger, disabled: busy, [HOOK.action]: confirm.action })))
      }

      /**
       * Delete project's confirmation with the server preview's facts (the same the manager tool
       * shows): Projects removed, tasks dropped, sessions stopped and released, procedures removed (only
       * when there are any), and where the tasks go.
       */
      const ProjectDeleteDialog = ({ view, preview }) => h(DeleteDialog, {
        t: view.t, titleId: view.dialogTitleId, title: view.t('deleteTitle', { path: preview.project_path }), busy: view.busy,
        facts: [['projectsToDelete', preview.projects], ['tasksToDrop', preview.tasks], ['sessionsToStop', preview.sessions],
          ...(preview.procedures > 0 ? [['proceduresToDelete', preview.procedures]] : []), ['taskDestination', preview.destination.project_path]],
        confirm: { label: 'deleteProject', action: BOARD.action.confirmDelete }, onConfirm: view.confirmDelete, onCancel: () => view.setDeleting(undefined),
        hook: { [HOOK.deleteDialog]: preview.id },
      })

      // ---- Settings ------------------------------------------------------------------------------

      const modelKey = (model) => (model ? JSON.stringify([model.provider, model.model]) : BOARD.offModel)
      const modelText = (model) => [model.providerName ?? model.provider, model.name ?? model.model].join(BOARD.routeSeparator)

      /** Fishball's own DSH models the updater may use, read when the settings screen opens. */
      function useModels() {
        const [models, setModels] = React.useState(undefined)
        React.useEffect(() => {
          const abort = new AbortController()
          void request(BOARD.route.models, undefined, abort.signal).then(({ status, body }) => {
            if (abort.signal.aborted) return
            setModels(status === BOARD.http.ok && body?.ok === true && Array.isArray(body.models) ? { list: body.models } : { failed: true })
          })
          return () => abort.abort()
        }, [])
        return models
      }

      /** The settings screen: the auto-update model with its privacy note and the Stop pause. */
      function Settings({ t, board, write, back, trail, lines }) {
        const models = useModels()
        const id = React.useId()
        const choices = new Map(list(models?.list).map((model) => [modelKey(model), model]))
        const current = board.updater?.model ?? null
        const key = modelKey(current)
        const setting = (payload) => void write.send(BOARD.route.settings, payload, BOARD.settingCopy)
        const pick = (event) => {
          const model = choices.get(event.target.value)
          setting({ updaterModel: model ? { provider: model.provider, model: model.model } : null })
        }
        const settingButton = (label, payload, action) =>
          h('div', null, button(t(label), () => setting(payload), { variant: BOARD.variant.primary, disabled: write.busy, [HOOK.action]: action }))
        return h(Screen, { t, title: t('settings'), back, trail, focus: true, lines, extra: { [HOOK.settings]: true } },
          // The section's heading names the picker; the label only ties it to the select (no second heading).
          h(Section, { title: t('updaterModel') },
            h('label', { htmlFor: id, className: S.srOnly }, t('updaterModel')),
            h('select', { id, className: S.select, value: key, disabled: write.busy || models === undefined, onChange: pick, [HOOK.model]: true },
              h('option', { value: BOARD.offModel }, t('updaterOff')),
              // A saved model no longer offered still shows what is saved, but cannot be re-picked.
              current && !choices.has(key) ? h('option', { value: key, disabled: true }, modelText(current)) : null,
              [...choices].map(([value, model]) => h('option', { key: value, value }, modelText(model)))),
            models?.failed ? h(Notice, { text: t('modelsFailed'), error: true }) : null,
            h('p', { className: S.note }, t('updaterPrivacy'))),
          board.paused
            ? h(Section, { title: t('wake.paused'), extra: { [HOOK.paused]: board.paused.reason } },
              h(Notice, { text: t('paused') }),
              settingButton('resume', { resume: true }, BOARD.action.resume))
            : null)
      }

      // ---- Procedures ----------------------------------------------------------------------------

      /** A procedure's one-line outline: its steps' names, parallel ones joined, stages in order (data, not copy). */
      const outlineOf = (stages) => stages.map((stage) => stage.steps.map((step) => step.name).join(BOARD.procedure.outline.parallel)).join(BOARD.procedure.outline.next)
      const stagesText = (t, n) => (n === 1 ? t('stages1') : t('stagesN', { n }))
      /** A Project's path from Home as one label (a procedure's scope). */
      const pathText = (forest, id) => forest.path(id).map((project) => project.name).join(BOARD.routeSeparator)
      const plusLabel = (label) => [h(IconPlusOutlineRegular, { key: 'icon', size: BOARD.smallIcon }), label]

      /**
       * The flowchart the editor and a task's procedure share (the approved mock): stages top to bottom,
       * parallel steps side by side, then the fixed end node Awaiting review. `stepOf(step, stage, index)`
       * draws a step; `edit` adds each stage's tools and the insert control between stages.
       */
      function Flow({ t, stages, current, stepOf, edit }) {
        const arrow = (key) => h('li', { key, className: S.connector, 'aria-hidden': true }, h(Glyph, { glyph: BOARD.downGlyph, size: BOARD.smallIcon }))
        const between = (index) => (edit ? edit.connector(index) : index > 0 ? arrow('arrow-' + index) : null)
        return h('ol', { className: classes(S.flow, !edit && S.flowView), [HOOK.flow]: true },
          stages.flatMap((stage, index) => [
            between(index),
            h('li', {
              key: 'stage-' + (stage.key ?? index), className: S.stage, [HOOK.stage]: index,
              [HOOK.current]: index === current || undefined, [HOOK.parallel]: stage.steps.length > 1 || undefined,
            },
            stage.steps.length > 1 ? h('span', { className: S.parallel }, t('parallel')) : null,
            h('div', { className: S.stageSteps }, stage.steps.map((step, at) => stepOf(step, index, at))),
            edit ? edit.tools(index) : null),
          ]),
          edit ? edit.connector(stages.length) : arrow('arrow-end'),
          h('li', { key: 'end', className: S.endNode }, h(Chip, { t, status: BOARD.awaitingReview })))
      }

      /** A task's own procedure, read-only: done steps ticked, the current stage outlined, pending muted, skipped struck through. */
      function TaskFlow({ t, task, back, trail, lines }) {
        const { procedure } = task
        const stepOf = (step) => {
          const sessions = sessionsOfStep(task, step)
          return h('div', { key: step.id, className: S.stepNode, [HOOK.step]: step.id, [HOOK.stepState]: step.state },
            h('div', { className: S.stepTop }, h('strong', null, step.name), step.review ? h(LoopMark, { t }) : null),
            h(StepBadge, { t, state: step.state }),
            sessions.length > 0 ? h(SessionList, { t, sessions, label: t('sessionsOf', { title: step.name }) }) : null)
        }
        return h(Screen, { t, title: task.title, back, trail, focus: true, lines, extra: { [HOOK.procedure]: task.id } },
          h('div', { className: S.procHead }, h(Chip, { t, status: task.status }), h(Glyph, { glyph: BOARD.flowGlyph, size: BOARD.smallIcon }), h('span', { className: S.grow }, procedure.name)),
          h(Flow, { t, stages: procedure.stages, current: procedure.complete ? undefined : procedure.stage, stepOf }))
      }

      /**
       * The procedures a location offers: at Home the global library; in a Project its own, then each
       * ancestor's and the global ones (the owner, Q2: they are inherited), each group labelled by its
       * scope. A row opens the editor in its procedure's own scope; New adds one to the location's scope.
       */
      function ProcedureLibrary({ t, board, forest, scope, title, open, back, trail, lines }) {
        const pathOf = (id) => pathText(forest, id)
        const home = scope === BOARD.home
        const groups = [...(home ? [] : forest.path(scope).reverse().map((project) => ({ id: project.id, label: pathOf(project.id) }))), { id: null, label: t('global') }]
        const library = list(board.procedures)
        return h(Screen, { t, title, back, trail, focus: true, lines },
          groups.map((group, index) => {
            const items = library.filter((item) => item.project_id === group.id)
            if (index > 0 && items.length === 0) return null
            return h('div', { key: String(group.id), className: S.folders },
              h('div', { className: S.sectionBar }, h('h3', null, group.label),
                index === 0 ? button(plusLabel(t('newProcedure')), () => open({ project_id: group.id }), { variant: BOARD.variant.outline, [HOOK.action]: BOARD.action.newProcedure }) : null),
              items.length === 0 ? h(Empty, { t }) : h('ul', { className: S.list }, items.map((item) => h('li', { key: item.id },
                h(BOARD.native.button, { type: BOARD.button.type, className: S.folder, [HOOK.procedure]: item.id, onClick: () => open(item) },
                  h('span', { className: S.folderIcon }, h(Glyph, { glyph: BOARD.flowGlyph, size: BOARD.folderGlyph.size })),
                  h('span', { className: S.grow }, h('strong', null, item.name), h('span', { className: S.tally }, joinText(stagesText(t, item.stages.length), outlineOf(item.stages)))),
                  h('span', { className: S.ahead, 'aria-hidden': true }, h(IconChevronRightOutlineRegular, { size: BOARD.smallIcon })))))))
          }))
      }

      // The editor's draft: stages and steps carry a local key, so a moved or removed one keeps its inputs.
      let draftKey = 0
      const keyed = (item) => ({ ...item, key: ++draftKey })
      const blankStep = () => keyed({ name: '', instruction: '', review: false })
      /** An editable copy of a library record, or a new one in `project_id`'s scope (null: global). */
      const draftOf = (item) => ({
        id: item.id, project_id: item.project_id ?? null, version: item.version, name: item.name ?? '',
        // `shown`: the instruction starts open when it has text; editing it never folds it.
        stages: item.stages ? item.stages.map((stage) => keyed({ steps: stage.steps.map((step) => keyed({ ...step, shown: step.instruction !== '' })) })) : [keyed({ steps: [blankStep()] })],
      })
      const stagesOut = (stages) => stages.map((stage) => ({ steps: stage.steps.map(({ name, instruction, review }) => ({ name, instruction, review })) }))
      /** The host's refusal field of one step's input (procedures.js normalizeStages). */
      const stepField = (stage, index, key) => 'stages[' + stage + '].steps[' + index + '].' + key

      /**
       * The flowchart editor: the name, then each stage with its parallel steps (name, owner review,
       * instruction) and its tools. The host validates; its refusal marks the field it names.
       */
      function ProcedureEditor({ t, draft, setDraft, busy, invalidField, back, trail, save, remove, lines }) {
        const limits = BOARD.procedure
        const change = (fn) => setDraft((current) => { const next = structuredClone(current); fn(next); return next })
        const input = (field, value, label, onChange, className) => ({
          className: classes(S.input, className, invalidField === field && S.invalid), 'aria-invalid': invalidField === field || undefined, [HOOK.field]: field,
          value, 'aria-label': label, placeholder: label, disabled: busy, onChange: (event) => onChange(event.target.value),
        })
        const stepOf = (step, stage, index) => h('div', { key: step.key, className: S.stepNode },
          h('div', { className: S.stepTop },
            h('input', { type: BOARD.native.text, ...input(stepField(stage, index, 'name'), step.name, t('stepName'), (value) => change((next) => { next.stages[stage].steps[index].name = value })) }),
            draft.stages[stage].steps.length > 1
              ? iconButton(t('removeStep'), IconCloseOutlineRegular, () => change((next) => next.stages[stage].steps.splice(index, 1)), { disabled: busy, [HOOK.action]: BOARD.action.removeStep })
              : null),
          h('label', { className: S.check },
            h('input', { type: BOARD.native.checkbox, checked: step.review, disabled: busy, onChange: (event) => change((next) => { next.stages[stage].steps[index].review = event.target.checked }) }),
            h('span', { className: S.loop }, h(Glyph, { glyph: BOARD.loopGlyph, size: BOARD.glyphPx.loop })), t('ownerReview')),
          h('details', { open: step.shown || undefined }, h('summary', null, t('instruction')),
            h('textarea', input(stepField(stage, index, 'instruction'), step.instruction, t('instruction'), (value) => change((next) => { next.stages[stage].steps[index].instruction = value }), S.area))))
        const moveStage = (from, to) => change((next) => next.stages.splice(to, 0, ...next.stages.splice(from, 1)))
        const tools = (stage) => h('div', { className: S.stageTools },
          button(plusLabel(t('addStep')), () => change((next) => next.stages[stage].steps.push(blankStep())), {
            variant: BOARD.variant.outline, disabled: busy || draft.stages[stage].steps.length >= limits.steps, [HOOK.action]: BOARD.action.addStep,
          }),
          iconButton(t('moveUp'), UpIcon, () => moveStage(stage, stage - 1), { disabled: busy || stage === 0, [HOOK.action]: BOARD.action.moveUp }),
          iconButton(t('moveDown'), DownIcon, () => moveStage(stage, stage + 1), { disabled: busy || stage === draft.stages.length - 1, [HOOK.action]: BOARD.action.moveDown }),
          iconButton(t('removeStage'), IconTrashOutlineRegular, () => change((next) => next.stages.splice(stage, 1)), { disabled: busy || draft.stages.length === 1, [HOOK.action]: BOARD.action.removeStage }))
        const connector = (at) => h('li', { key: 'add-' + at, className: S.connector },
          iconButton(t('addStage'), IconPlusOutlineRegular, () => change((next) => next.stages.splice(at, 0, keyed({ steps: [blankStep()] }))), {
            disabled: busy || draft.stages.length >= limits.stages, [HOOK.action]: BOARD.action.addStage,
          }))
        return h(Screen, { t, title: t(draft.id ? 'editProcedure' : 'newProcedure'), back, trail, focus: true, lines, extra: { [HOOK.editor]: draft.id ?? '' } },
          h('div', { className: S.grid },
            h('label', { className: S.field }, h('span', null, t('procedureName')),
              h('input', { type: BOARD.native.text, ...input('name', draft.name, t('procedureName'), (value) => change((next) => { next.name = value })) }))),
          h(Flow, { t, stages: draft.stages, stepOf, edit: { tools, connector } }),
          h('div', { className: S.dialogActions },
            draft.id ? button(t('deleteProcedure'), remove, { variant: BOARD.variant.outline, disabled: busy, [HOOK.action]: BOARD.action.deleteProcedure }) : null,
            h('span', { className: S.grow }),
            button(t('cancel'), back.onClick, { variant: BOARD.variant.outline, disabled: busy, [HOOK.action]: BOARD.action.cancel }),
            button(t('save'), save, { variant: BOARD.variant.primary, disabled: busy, [HOOK.action]: BOARD.action.saveProcedure })))
      }

      // ---- The tab -------------------------------------------------------------------------------

      const marked = (hook) => '[' + hook + ']'
      const attr = (node, hook) => node?.getAttribute(hook)
      const visibleNodes = (root, ...hooks) => [...root.querySelectorAll(hooks.map(marked).join(','))].filter((node) => node.getClientRects().length > 0)
      const markedBy = (root, hook, value) => visibleNodes(root, hook).find((node) => attr(node, hook) === value)
      const markOf = (node) => {
        const hook = node.hasAttribute(HOOK.task) ? HOOK.task : HOOK.sectionToggle
        return { hook, value: attr(node, hook) }
      }
      const taskStates = (board) => new Map(board.tasks.map(({ id, status, project_id: projectId }) => [id, status + ':' + projectId]))
      const rowFace = (node) => node.hasAttribute(HOOK.task) ? node.firstElementChild : node
      const sectionOf = (node) => attr(node?.closest(marked(HOOK.section)), HOOK.section)
      const inPort = (rect, port) => rect.bottom > port.top && rect.top < port.bottom
      /** The part of the scrollport below the sticky unit: rows under it are not visible anchors. */
      const viewOf = (root, rect) => {
        const sticky = root.querySelector(marked(HOOK.sticky))
        return { top: Math.max(rect.top, sticky?.getBoundingClientRect().bottom ?? rect.top), bottom: rect.bottom }
      }
      const motionOf = (root) => globalThis.matchMedia?.(BOARD.motion.query).matches !== true && typeof root.animate === 'function'
      const motionOptions = { duration: BOARD.motion.durationMs, easing: BOARD.motion.easing }

      /** Only the scrollport knows its real pre-commit geometry, including a user's latest real scroll. */
      class BoardPane extends React.Component {
        // The board's scroll root: the owner's ref when given (ManagerBoard reads its offset and places the quote tip).
        root = this.props.rootRef ?? React.createRef()
        animations = new Map()
        writeFocus = null

        rememberWriteFocus(task) {
          const root = this.root.current
          const active = root?.ownerDocument.activeElement
          // A card, or a Home row: either may leave the view when the write lands.
          const row = active?.closest(marked(HOOK.task)) ?? active?.closest(marked(HOOK.homeRow))
          if (row && root.contains(row) && (attr(row, HOOK.task) ?? attr(row, HOOK.homeRow)) === task.id) this.writeFocus = { id: task.id, status: sectionOf(row) }
        }

        getSnapshotBeforeUpdate(previous) {
          const root = this.root.current
          // A move to another place owns the offset: the one Back returns to, else the top (ManagerBoard visit).
          if (previous.place !== this.props.place) return { jump: this.props.restore.current ?? 0 }
          if (!root || !this.props.active || !previous.active || root.clientHeight === 0) return null
          const before = taskStates(previous.board)
          const next = taskStates(this.props.board)
          const changed = new Set()
          for (const [id, state] of next) if (state !== before.get(id)) changed.add(id)
          for (const id of before.keys()) if (!next.has(id)) changed.add(id)
          const motion = motionOf(root)
          if (changed.size > 0 || !motion) this.stopMotion()
          const rect = root.getBoundingClientRect()
          const port = viewOf(root, rect)
          const rows = visibleNodes(root, HOOK.task, HOOK.sectionToggle).map((node) => ({ ...markOf(node), node, rect: rowFace(node).getBoundingClientRect() }))
          const visible = rows.filter((row) => inPort(row.rect, port))
          const focused = root.ownerDocument.activeElement
          const active = root.contains(focused) ? focused : null
          const status = sectionOf(active) ?? attr(active, HOOK.count)
          const animate = changed.size > 0 && motion
          if (animate) for (const row of visible) {
            if (row.hook !== HOOK.task || !changed.has(row.value)) continue
            // Snapshot only the task's own face; its separately rendered descendants must not move twice.
            row.exit = row.node.cloneNode(false)
            row.exit.append(rowFace(row.node).cloneNode(true))
          }
          return { rows, visible, rect, port, active, status, offset: root.scrollTop, animate, changed }
        }

        stopMotion() {
          for (const animation of this.animations.values()) animation.cancel()
          this.animations.clear()
        }

        componentWillUnmount() { this.stopMotion() }

        componentDidUpdate(_previous, _state, snapshot) {
          const root = this.root.current
          if (!snapshot) return
          if (snapshot.jump !== undefined) {
            this.props.restore.current = undefined
            if (root) root.scrollTop = snapshot.jump
            return
          }
          const { rows, visible, rect, active, status, offset } = snapshot
          const live = new Map(visibleNodes(root, HOOK.task, HOOK.sectionToggle).map((node) => {
            const { hook, value } = markOf(node)
            return [JSON.stringify([hook, value]), node]
          }))
          const now = ({ hook, value }) => live.get(JSON.stringify([hook, value]))
          // A task that moved under another heading is not a usable anchor even when still visible.
          const stable = (row) => {
            const element = now(row)
            return element === row.node && (row.hook !== HOOK.task || (!snapshot.changed.has(row.value) && !this.animations.has(rowFace(element))))
          }
          const nearest = rows.filter((row) => row.hook === HOOK.sectionToggle).sort((a, b) => Math.abs(a.rect.top - rect.top) - Math.abs(b.rect.top - rect.top))
          const anchor = visible.find(stable) ?? nearest.find(stable)
          const target = anchor ? root.scrollTop + rowFace(now(anchor)).getBoundingClientRect().top - anchor.rect.top : offset
          root.scrollTop = Math.max(0, Math.min(target, root.scrollHeight - root.clientHeight))
          const focused = root.ownerDocument.activeElement
          // A write disables its action while waiting, so native focus may blur before the live move.
          const movedWriteFocus = this.writeFocus && snapshot.changed.has(this.writeFocus.id) ? this.writeFocus : null
          if (movedWriteFocus) this.writeFocus = null
          if (!active && movedWriteFocus && focused === root.ownerDocument.body) {
            this.focusFallback(root, movedWriteFocus.status)
          } else if (active && (!root.contains(active) || active.getClientRects().length === 0) && (focused === root.ownerDocument.body || focused === active)) {
            const quote = attr(active, HOOK.quote)
            const sameControl = quote ? markedBy(root, HOOK.quote, quote) : undefined
            this.focusFallback(root, status, sameControl)
          }
          if (snapshot.animate) this.animateChanges(root, snapshot, now)
        }

        focusFallback(root, status, control) {
          const target = control ?? (status ? markedBy(root, HOOK.sectionToggle, status) : undefined) ?? this.props.heading.current
          target?.focus({ preventScroll: true })
        }

        animateChanges(root, snapshot, now) {
          const { changed, rows, rect, port } = snapshot
          const before = new Map(rows.filter(({ hook }) => hook === HOOK.task).map((row) => [row.value, row]))
          const play = (node, frames) => this.playMotion(node, frames)
          for (const id of changed) {
            const old = before.get(id)
            const row = now({ hook: HOOK.task, value: id })
            if (row) {
              const node = rowFace(row)
              const current = node.getBoundingClientRect()
              if (old && inPort(old.rect, port) && inPort(current, port)) {
                const delta = old.rect.top - current.top
                if (delta) play(node, [{ transform: 'translateY(' + delta + 'px)' }, { transform: 'none' }])
              } else if (inPort(current, port)) {
                play(node, [{ opacity: 0, transform: 'translateY(' + BOARD.motion.entryPx + 'px)' }, { opacity: 1, transform: 'none' }])
              } else if (old?.exit) this.animateExit(root, old, rect)
            } else if (old?.exit) this.animateExit(root, old, rect)
          }
        }

        playMotion(node, frames) {
          const animation = node.animate(frames, motionOptions)
          this.animations.set(node, animation)
          const clear = () => { if (this.animations.get(node) === animation) this.animations.delete(node) }
          void animation.finished.then(clear, clear)
          return animation
        }

        animateExit(root, { exit, rect }, port) {
          // The outgoing picture is inert and lives outside React's managed board children.
          const layer = root.ownerDocument.createElement('div')
          layer.inert = true
          layer.setAttribute('aria-hidden', 'true')
          Object.assign(layer.style, { position: 'absolute', insetInline: '0', top: root.scrollTop + 'px', height: root.clientHeight + 'px', overflow: 'hidden', pointerEvents: 'none' })
          // Remove identity hooks and any copied form IDs from the visual-only clone.
          exit.removeAttribute(HOOK.task)
          for (const hook of [HOOK.quote, HOOK.action, HOOK.confirm, HOOK.reopenInput, 'id']) {
            for (const node of exit.querySelectorAll(marked(hook))) node.removeAttribute(hook)
          }
          Object.assign(exit.style, { position: 'absolute', top: rect.top - port.top + 'px', left: rect.left - port.left + 'px', width: rect.width + 'px', margin: '0', listStyle: 'none' })
          layer.append(exit)
          root.append(layer)
          const animation = this.playMotion(exit, [{ opacity: 1 }, { opacity: 0 }])
          void animation.finished.then(() => layer.remove(), () => layer.remove())
        }

        render() { return h(Root, { mode: BOARD.mode.view, rootRef: this.root }, this.props.children) }
      }

      /**
       * The manager's board: the board and settings screens, the view's disclosures, and the owner's one
       * pending action (Drop's confirmation or Reopen's line, one card at a time). `inputActions` is DSH's
       * session composer action face (the slot's standard prop): a card's quote goes in through it,
       * exactly as DSH's own selection Quote does, so DSH keeps the draft, its undo and its persistence,
       * and serializes the quote's text as a Markdown blockquote when the owner sends.
       */
      function ManagerBoard({ t, board, lost, closed, language, inputActions }) {
        const [screen, setScreen] = React.useState(BOARD.screen.board)
        // Focus moves to a screen's heading on every switch, but not when the tab first mounts.
        const [moved, setMoved] = React.useState(false)
        const [flips, setFlips] = React.useState(() => new Set())
        const [pending, setPending] = React.useState(undefined)
        const id = React.useId()
        const [sections, setSections] = React.useState(() => new Map())
        const [location, setLocation] = React.useState(BOARD.home)
        const [showCompleted, setShowCompleted] = React.useState(false)
        // The brief "Quoted" tip: where it shows in the board's content (`{x, y}`), until BOARD.quoteTip.ms pass.
        const [tip, setTip] = React.useState(undefined)
        React.useEffect(() => {
          if (!tip) return undefined
          const timer = setTimeout(() => setTip(undefined), BOARD.quoteTip.ms)
          return () => clearTimeout(timer)
        }, [tip])
        // Home's pressed pulse numeral: the open status it lists across every Project (none: the zones).
        const [homeFilter, setHomeFilter] = React.useState(undefined)
        const [deleting, setDeleting] = React.useState(undefined)
        // The procedure screens: the library's location, the editor's draft (with the field the host
        // refused and its delete confirmation) and the task whose flow is open.
        const [procedureScope, setProcedureScope] = React.useState(BOARD.home)
        const [draft, setDraft] = React.useState(undefined)
        const [invalidField, setInvalidField] = React.useState(undefined)
        const [removing, setRemoving] = React.useState(false)
        const [flowTaskId, setFlowTaskId] = React.useState(undefined)
        const forest = React.useMemo(() => forestOf(list(board.projects)), [board.projects])
        const write = useWrite(t)
        const heading = React.useRef(null)
        const pane = React.useRef(null)
        // Each place's last scroll offset (a board location or a screen): Back returns to it where it was left.
        const scrolls = React.useRef(new Map())
        const scrollRoot = React.useRef(null)
        const restore = React.useRef(undefined)
        // The open folder's ancestors as last drawn: if it is deleted, the view moves to the nearest survivor.
        const trail = React.useRef([])
        const here = location === BOARD.home || forest.byId.has(location) ? location : trail.current.findLast((ancestor) => forest.byId.has(ancestor)) ?? BOARD.home
        const path = here === BOARD.home ? [] : forest.path(here)
        trail.current = path.map((project) => project.id)
        const clock = React.useMemo(() => clockOf(board, language), [board.timeZone, board.now, language])
        const navigated = React.useRef(false)
        // Counts the owner's moves: an answer asked for at one place is dropped once the owner has moved on
        // (even back to it), so a slow Delete-project preview never opens, or confirms, at another folder.
        const moves = React.useRef(0)
        React.useLayoutEffect(() => {
          if (!navigated.current) return
          navigated.current = false
          heading.current?.focus({ preventScroll: true })
        }, [screen, here])
        const placeOf = (name, at) => (name === BOARD.screen.board ? JSON.stringify([name, at]) : name)
        /**
         * Every move between places (a screen, or a board location `at`): it keeps the place it leaves
         * scrolled where it was, and a move `back` returns to the target's own offset; any other opens at
         * the top. The outcome line stays only for a move that reports it (`keepOutcome`).
         */
        const visit = ({ name = BOARD.screen.board, at = here, back = false, keepOutcome = false }) => {
          const root = scrollRoot.current
          moves.current += 1
          if (root) scrolls.current.set(placeOf(screen, here), root.scrollTop)
          restore.current = back ? scrolls.current.get(placeOf(name, at)) ?? 0 : 0
          if (pane.current) pane.current.writeFocus = null
          if (name !== screen) { setScreen(name); setMoved(true) }
          if (at !== here) { navigated.current = true; setLocation(at); setHomeFilter(undefined) }
          setPending(undefined)
          if (!keepOutcome) write.clear()
        }
        const go = (name, back = false) => visit({ name, back })
        /** The directory's levels from Home to Project `at` (Home alone for Home), each opening its board place. */
        const trailTo = (at) => [
          { key: BOARD.homeCrumb, name: t('home'), home: true, onOpen: () => visit({ at: BOARD.home, back: true }) },
          ...(at === BOARD.home ? [] : forest.path(at).map((project) => ({ key: project.id, name: project.name, onOpen: () => visit({ at: project.id, back: true }) }))),
        ]
        const lines = [lost ? { text: closed ? t('closed') : t('lost') } : null, write.outcome ? { text: write.outcome.text, error: write.outcome.error } : null]
        // Each screen is keyed by its name, so switching remounts its frame and its heading takes the focus.
        const framed = (content) => h(BoardPane, { ref: pane, rootRef: scrollRoot, place: placeOf(screen, here), restore, active: screen === BOARD.screen.board, board, heading }, content,
          tip ? h('div', { className: S.quoteTip, role: 'status', [HOOK.quoteTip]: true, style: { left: tip.x, top: tip.y } }, t('quotedTip')) : null)
        // A screen's Back returns to the board place it was opened from, as that place was left.
        const toBoard = { label: t('back'), onClick: () => go(BOARD.screen.board, true) }
        if (screen === BOARD.screen.settings) return framed(h(Settings, { key: screen, t, board, write, back: toBoard, trail: trailTo(BOARD.home), lines }))
        const toLibrary = { label: t('back'), onClick: () => go(BOARD.screen.procedures, true) }
        const openDraft = (item) => { setDraft(draftOf(item)); setInvalidField(undefined); setRemoving(false); go(BOARD.screen.editor) }
        // A finished library write returns to the list with its outcome line.
        const toLibraryWith = (result) => { go(BOARD.screen.procedures, true); write.say(result) }
        // A deleted Project's library falls back to Home's, so New never lands in a scope it does not name.
        const libraryScope = procedureScope === BOARD.home || forest.byId.has(procedureScope) ? procedureScope : BOARD.home
        const libraryTitle = t(libraryScope === BOARD.home ? 'globalProcedures' : 'procedures')
        if (screen === BOARD.screen.procedures) {
          return framed(h(ProcedureLibrary, { key: screen, t, board, forest, scope: libraryScope, title: libraryTitle, open: openDraft, back: toBoard, trail: trailTo(libraryScope), lines }))
        }
        if (screen === BOARD.screen.editor && draft) {
          const title = { title: draft.name.trim() }
          const save = async () => {
            const fields = { name: draft.name, stages: stagesOut(draft.stages) }
            const payload = draft.id
              ? { action: BOARD.procedure.action.update, id: draft.id, expectedVersion: draft.version, ...fields }
              : { action: BOARD.procedure.action.create, ...(draft.project_id === null ? {} : { project_id: draft.project_id }), ...fields }
            const result = await write.send(BOARD.route.procedure, payload, BOARD.owner.saveProcedure, title)
            if (result.done) toLibraryWith(result)
            else setInvalidField(result.field)
          }
          const remove = async () => {
            const result = await write.send(BOARD.route.procedure, { action: BOARD.procedure.action.delete, id: draft.id }, BOARD.owner.deleteProcedure, { title: saved?.name ?? draft.name })
            setRemoving(false)
            if (result.done) toLibraryWith(result)
          }
          // The dialog names the saved procedure, not the draft's edited name.
          const saved = list(board.procedures).find((item) => item.id === draft.id)
          return framed(h(React.Fragment, { key: screen },
            // An edit clears the host's last refusal mark: it named the draft as it was saved.
            h(ProcedureEditor, {
              t, draft, setDraft: (next) => { setInvalidField(undefined); setDraft(next) }, busy: write.busy, invalidField, back: toLibrary, save, remove: () => setRemoving(true), lines,
              trail: [...trailTo(libraryScope), { key: BOARD.screen.procedures, name: libraryTitle, onOpen: toLibrary.onClick }],
            }),
            removing ? h(DeleteDialog, {
              t, titleId: id + '-delete-procedure', title: t('deleteNamed', { name: saved?.name ?? draft.name }), facts: [['tasksUsing', saved?.tasks_using ?? 0]], busy: write.busy,
              confirm: { label: 'deleteProcedure', action: BOARD.action.confirmDeleteProcedure }, onConfirm: remove, onCancel: () => setRemoving(false),
              hook: { [HOOK.deleteDialog]: draft.id },
            }) : null))
        }
        const flowTask = board.tasks.find((task) => task.id === flowTaskId)
        if (screen === BOARD.screen.flow && flowTask?.procedure) return framed(h(TaskFlow, { key: screen, t, task: flowTask, back: toBoard, trail: trailTo(flowTask.project_id), lines }))
        /**
         * Quote one task into the composer. DSH's answer is authoritative: a refusal (a locked or busy
         * composer) changes nothing and says so. Nothing is sent and the task is not touched.
         */
        const quote = (task, event) => {
          const text = quoteTextOf(task)
          let accepted = false
          try { accepted = inputActions?.insertQuote?.(text, { label: t('quoteLabel'), title: task.title, detail: task.id, body: text }) === true } catch { accepted = false }
          // A quote that went in says so beside the pointer, briefly (the owner, 2026-12-05: the outcome
          // line was easy to miss); a refusal stays an outcome line.
          if (accepted) { write.clear(); setTip(tipAt(scrollRoot.current, event)) } else write.say({ text: t('quoteRefused'), error: true })
        }
        /**
         * One owner write; its outcome line names the task (or `title`, a step's name). `fields` are the
         * write's own (Reopen's instruction, a decision's review ID). Answers whether it was done.
         */
        const act = async (kind, task, fields = {}, title = task.title) => {
          pane.current?.rememberWriteFocus(task)
          const { done } = await write.send(BOARD.route[kind.route], taskDecision(task, fields), kind, { title })
          if (done) setPending(undefined)
          else if (pane.current?.writeFocus?.id === task.id) pane.current.writeFocus = null
          return done
        }
        const approve = (task) => act(BOARD.owner.approve, task, { reviewId: task.review?.id })
        // A step review's Approve on its card: the same route as the waiting row's, by the step's review ID.
        const approveStep = (task, step) => act(BOARD.owner.approveStep, task, { reviewId: step.review_record.id }, step.name)
        // A deletion moves the view itself and keeps its outcome line; the owner's own navigation clears it.
        /** Open a board location: a folder, a tile, a row's path (forward, from the top). */
        const navigate = (projectId) => visit({ at: projectId })
        const sectionKey = (status) => JSON.stringify([here, status])
        // Open statuses start expanded, closed ones folded; each folder keeps its own choice.
        const sectionOpen = (status) => sections.get(sectionKey(status)) ?? BOARD.open.includes(status)
        /** Delete project: the server's preview first, then the dialog; its confirm posts the preview's token. */
        const deleteRequest = (payload) => write.send(BOARD.route.projectDelete, payload, BOARD.owner.deleteProject, { title: path.at(-1)?.name })
        const previewDelete = async () => {
          const asked = moves.current
          const { status, body } = await request(BOARD.route.projectDelete, { id: here })
          if (moves.current !== asked) return
          if (status === BOARD.http.ok && body?.ok === true) { write.clear(); setDeleting(body.preview) } else write.say(outcomeOf(t, { status, body }, BOARD.owner.deleteProject, {}))
        }
        const confirmDelete = async () => {
          const preview = deleting
          const { done } = await deleteRequest({ id: preview.id, confirm_token: preview.confirm_token })
          setDeleting(undefined)
          if (done) visit({ at: forest.byId.get(preview.id)?.parent_project_id ?? BOARD.home, back: true, keepOutcome: true })
        }
        const view = {
          t, clock, pending, busy: write.busy, quote, act, approve, approveStep, location: here, defaultProjectId: board.defaultProjectId, forest,
          filter: homeFilter, setFilter: setHomeFilter,
          openProcedures: () => { setProcedureScope(here); go(BOARD.screen.procedures) },
          openFlow: (taskId) => { setFlowTaskId(taskId); go(BOARD.screen.flow) },
          navigate, showCompleted, setShowCompleted,
          previewDelete, confirmDelete, setDeleting, dialogTitleId: id + '-delete',
          sectionOpen, sectionId: (status) => id + '-' + status,
          toggleSection: (status) => setSections((current) => new Map(current).set(sectionKey(status), !sectionOpen(status))),
          setPending: (next) => { setPending(next); write.clear() },
          flipped: (key) => flips.has(key),
          flip: (key) => setFlips((current) => { const next = new Set(current); if (!next.delete(key)) next.add(key); return next }),
        }
        const settings = cornerButton(t('boardSettings'), IconSettingsOutlineRegular, () => go(BOARD.screen.settings), BOARD.action.settings)
        const frame = { key: screen, t, focus: moved, headingRef: heading, lines }
        // Home is the cockpit (docs/design/taskboard-home): its band, the procedures beside settings, no breadcrumb.
        if (here === BOARD.home) {
          return framed(h(Screen, {
            ...frame, title: t('title'), band: h(Pulse, { view, counts: board.home }),
            corner: h(Corner, null, cornerButton(t('procedures'), FlowIcon, view.openProcedures, BOARD.action.procedures), settings),
          }, h(Home, { view, board })))
        }
        const direct = board.tasks.filter((task) => task.project_id === here)
        const children = forest.children(here)
        const project = forest.byId.get(here)
        // A Project's title bar: Back to its parent level, its directory, then its own tools (never Default's
        // delete). The board's settings stay on Home's bar, so a narrow bar keeps room for the directory.
        return framed(h(Screen, {
          ...frame, title: project.name, trail: trailTo(project.parent_project_id ?? BOARD.home),
          back: { label: t('back'), onClick: () => visit({ at: project.parent_project_id ?? BOARD.home, back: true }) },
          band: h(Summary, { view, counts: project.subtree, direct }),
          corner: h(Corner, null,
            cornerButton(t('procedures'), FlowIcon, view.openProcedures, BOARD.action.procedures),
            here === board.defaultProjectId ? null : iconButton(t('deleteProject'), IconTrashOutlineRegular, previewDelete, { [HOOK.action]: BOARD.action.deleteProject, disabled: write.busy })),
        },
        h(FolderRows, { view, children }),
        h(StatusSections, { view, tasks: direct }),
        children.length === 0 && direct.length === 0 ? h(Empty, { t }) : null,
        deleting ? h(ProjectDeleteDialog, { view, preview: deleting }) : null))
      }

      /** The board's root, wearing its mode for the page's own parts and tests. */
      const Root = ({ mode, rootRef, children }) => h('div', { ref: rootRef, className: S.root, [HOOK.root]: mode }, children)

      function makeTab(ctx, feed) {
        const t = ctx.locale.bind(BOARD.locale)
        /**
         * The tab on one session: the board itself only on the manager's conversation, a short note on
         * any other (the board's data is never drawn there). `inputActions` is that session's composer.
         */
        return function TaskboardTab({ sessionId, inputActions }) {
          const language = useLanguage(ctx)
          const { board, lost, closed, unavailable } = useFeed(feed)
          if (board === undefined) return h(Root, { mode: BOARD.mode.view }, h(Notice, { text: unavailable ? t('unavailable') : lost ? t(closed ? 'closed' : 'lost') : t('loading') }))
          if (board.managerSessionId !== sessionId) return h(Root, { mode: BOARD.mode.view }, h(Notice, { text: t('foreign'), extra: { [HOOK.foreign]: true } }))
          return h(ManagerBoard, { t, board, lost, closed, language, inputActions })
        }
      }

      function makeHeaderEntry(ctx, feed) {
        const t = ctx.locale.bind(BOARD.locale)
        /**
         * The checklist button, only on the manager's conversation: it needs the board's
         * `managerSessionId`, so a mounted entry holds the board feed like a mounted tab does.
         */
        return function TaskboardEntry({ sessionId }) {
          useLanguage(ctx)
          const { board } = useFeed(feed)
          if (board === undefined || board.managerSessionId !== sessionId) return null
          return iconButton(t('open'), IconChecklistOutlineRegular, () => ctx.sidebarRight.openTab(BOARD.kind))
        }
      }

      const taskDecision = ({ id, version }, fields) => ({ taskId: id, expectedVersion: version, ...fields })

      function makeReviewRow(ctx, t) {
        return function TaskReview({ row, stale, expanded, refresh }) {
          useLanguage(ctx)
          const write = useWrite(t)
          const [editing, setEditing] = React.useState(false)
          const [feedback, setFeedback] = React.useState('')
          const decided = React.useRef(false)
          const pressing = React.useRef(false)
          const review = row.review
          if (!review?.id || !expanded) return null
          const blocked = stale || decided.current || write.busy
          const submit = async (kind, fields) => {
            if (blocked || pressing.current) return
            pressing.current = true
            try {
              // Send back decides by the review ID alone; Approve also names the task version it saw.
              const payload = kind === BOARD.owner.sendBack
                ? { taskId: row.taskId, reviewId: review.id, ...fields }
                : taskDecision({ id: row.taskId, version: row.version }, { reviewId: review.id, ...fields })
              const result = await write.send(BOARD.route[kind.route], payload, kind, { title: row.title })
              if (result.done) decided.current = true
              else if (result.stale) refresh?.()
            } finally { pressing.current = false }
          }
          const fact = (label, text) => h('p', { className: S.reviewFact }, h('strong', null, t(label)), h('br'), text)
          const cancel = () => { setEditing(false); setFeedback(''); write.clear() }
          const canSend = sendable(feedback, BOARD.feedbackChars)
          return h('div', { className: S.reviewBody, 'data-fishball-task-review': review.id },
            fact('whatToReview', review.whatToReview),
            fact('howToVerify', review.howToVerify),
            // The current roster, refreshed in place on attach, detach and state changes (same row, same draft).
            h(SessionList, { t, sessions: list(row.sessions), label: t('sessionsOf', { title: row.title }) }),
            editing && h('textarea', {
              className: S.input, autoFocus: true, value: feedback, disabled: blocked, 'aria-label': t('reviewFeedback'),
              placeholder: t('reviewFeedback'), onChange: (event) => setFeedback(event.target.value),
              onKeyDown: (event) => { if (event.key === BOARD.key.escape && !blocked) { event.preventDefault(); cancel() } },
            }),
            h('div', { className: S.reviewActions }, editing ? [
              button(t('cancel'), cancel, { key: BOARD.action.cancel, disabled: blocked }),
              button(t('sendBack'), () => { if (canSend) void submit(BOARD.owner.sendBack, { feedback }) }, {
                key: BOARD.action.confirmSendBack, [HOOK.action]: BOARD.action.confirmSendBack, variant: BOARD.variant.primary, disabled: blocked || !canSend,
              }),
            ] : [
              button(t('sendBack'), () => { setEditing(true); write.clear() }, { key: BOARD.action.sendBack, [HOOK.action]: BOARD.action.sendBack, disabled: blocked }),
              button(t('approve'), () => void submit(BOARD.owner.approve), {
                key: BOARD.action.approve, [HOOK.action]: BOARD.action.approve, variant: BOARD.variant.primary, disabled: blocked,
              }),
            ]),
            !write.outcome?.done && write.outcome?.error && h(Notice, { text: write.outcome.text, error: true }))
        }
      }

      function apply(ctx) {
        const t = ctx.locale.bind(BOARD.locale)
        const feed = createFeed(ctx)
        ctx.effect(() => ctx.locale.register(BOARD.locale, { en, zh }), BOARD.name + ': dictionaries')
        ctx.effect(() => {
          const style = document.createElement('style')
          style.id = BOARD.styleId
          style.textContent = css
          document.head.appendChild(style)
          return () => style.remove()
        }, BOARD.name + ': styles')
        // A page type: opened by kind, one per pane, recognising no resource address. `keepMounted`: the
        // disclosures and a half-typed Reopen line live in the body's state, so hiding the column or
        // docking must not unmount it (§4).
        ctx.effect(() => ctx.sidebarRightTabs.register({
          id: BOARD.name, kind: BOARD.kind, keepMounted: true, title: () => t('title'),
          guide: [{ id: BOARD.guide.id, order: BOARD.guide.order, title: () => t('title'), description: () => t('guideDescription'), icon: IconChecklistOutlineRegular }],
        }), BOARD.name + ': tab type')
        ctx.effect(() => ctx.slots.inject(BOARD.tabSlot, () => ctx.slots.register({ name: BOARD.tabSlot, key: BOARD.name, locale: BOARD.locale }, makeTab(ctx, feed))), BOARD.name + ': tab body')
        ctx.effect(() => ctx.slots.inject(BOARD.header.slot, () => ctx.slots.register({
          name: BOARD.header.slot, id: BOARD.header.id, order: BOARD.header.order, locale: BOARD.locale,
        }, makeHeaderEntry(ctx, feed))), BOARD.name + ': header entry')
        ctx.effect(() => ctx.slots.inject(BOARD.waitingSlot, () => ctx.slots.register({
          name: BOARD.waitingSlot, id: BOARD.name, locale: BOARD.locale,
        }, makeReviewRow(ctx, t))), BOARD.name + ': chat review row')
      }
      return { apply }
    }
    return { part }
  },
})
