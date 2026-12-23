/** The Task board's one style sheet (`css`), built from the resources' class names, hooks and tokens. A part of client.js. */
window.__ModuleLoader__.load({
  id: 'fishball-taskboard',
  chunk: 'client.style.js',
  factory() {
    function part({ BOARD, S, HOOK, statuses }) {
      const mix = (color, share, base = 'transparent') => `color-mix(in srgb,${color} ${share},${base})`
      const layer = 'var(--dsw-alias-bg-layer-1)'
      /** The pane's own background (DSH paints the sidebar pane with it): darker than `layer` in the dark theme. */
      const page = 'var(--dsw-alias-bg-base)'
      /** A custom property read as a CSS value (with `fallback` while it is unset): each built `var(...)` comes from here. */
      const cssVar = (name, fallback) => (fallback === undefined ? `var(${name})` : `var(${name},${fallback})`)
      const accentVar = cssVar(BOARD.cssVar.accent)
      const accentTextVar = cssVar(BOARD.cssVar.accentText)
      const toneVar = cssVar(BOARD.cssVar.tone)
      // Main's theme colour: the root takes the one fishball-page publishes on <html> (the owner's choice in core's
      // settings, docs/project-icon.md "Main theme colour"); Fishball magenta stands in where no page publishes one, and
      // DSH's neutral label grey while the page still waits for the owner's saved look, so no default colour flashes.
      const themeVar = cssVar(BOARD.cssVar.theme, BOARD.accent.fishball)
      /**
       * The hover rule (docs/project-icon.md): a hovered button draws no new element, border, outline, ring, shadow or
       * image layer; Main's theme colour at 30% is mixed into its own background colour, so it keeps its radius and
       * border and therefore its exact shape. One rule for the Project tile and the Project page avatar.
       */
      const themeHoverOn = (background) => mix(themeVar, BOARD.mix.themeHover, background)
      /** The Project page avatar's own background: its accent tint (a coloured seat paints its seat surface instead). */
      const avatarFace = mix(accentVar, BOARD.mix.headingIcon)
      const SEAT = BOARD.projectIcons.seatPx
      const DRAWN = BOARD.drawnIcon
      /**
       * The seat of a coloured drawn icon: each palette key sets its surface and ink for the light and dark theme with
       * `light-dark()`, which follows the root `color-scheme` DSH's theme presenter sets (as DSH's own styles do).
       */
      const paletteRules = Object.entries(DRAWN.palette).map(([key, tone]) => `.${S.root} [${HOOK.iconColor}="${key}"]{`
        + `${BOARD.cssVar.seatSurface}:light-dark(${tone.light.surface},${tone.dark.surface});${BOARD.cssVar.seatInk}:light-dark(${tone.light.ink},${tone.dark.ink})}`)
      /** A coloured drawn icon's seat (paletteRules): its surface and ink. */
      const colouredSeat = `border-color:transparent;background-color:${cssVar(BOARD.cssVar.seatSurface)};color:${cssVar(BOARD.cssVar.seatInk)}`
      /** With a colour the glyph sits at the share of its seat the contract names. */
      const seatGlyph = (seat) => `width:${seat * DRAWN.glyphShare}px;height:${seat * DRAWN.glyphShare}px`
      const warnVar = cssVar(BOARD.token.warn)
      const reviewVar = cssVar(BOARD.token.review)
      const secondaryVar = cssVar(BOARD.token.secondary)
      const successVar = cssVar(BOARD.token.success)
      const errorVar = cssVar(BOARD.token.error)
      /** Scheduled Watch chips/card tones: active business, paused warn, stopped success, legacy muted, starting warn, error error. */
      const WATCH_TONE = Object.freeze({
        active: cssVar(BOARD.token.watching), paused: warnVar, stopped: successVar,
        legacy: cssVar(BOARD.token.tertiary), starting: warnVar, error: errorVar,
      })
      /** Each status's colour, for its chip's dot and tint, its counts and numerals and a condensed row's mark. */
      const TONE = Object.freeze({
        in_progress: accentVar, blocked: warnVar, awaiting_review: reviewVar,
        watching: cssVar(BOARD.token.watching), done: successVar, dropped: cssVar(BOARD.token.tertiary),
        // A watching task's Fired chip (the owner, 2026-12-09): the accent, as work that needs Fishball now.
        [BOARD.fired]: accentVar,
      })
      /** Each session state's colour, for its badge: running is the accent, unknown a warning. */
      const SESSION_TONE = Object.freeze({ running: accentVar, waiting: warnVar, idle: secondaryVar, unknown: warnVar })
      /** Each procedure step status's colour, for its badge and its card row's edge: a task status's, or its own pending and skipped. */
      const STEP_TONE = Object.freeze({ ...TONE, pending: cssVar(BOARD.token.tertiary), skipped: cssVar(BOARD.token.tertiary) })
      /** Each Project session chip state's colour (text always names the state too). */
      const PROJECT_TONE = Object.freeze({
        [BOARD.projectState.starting]: warnVar, [BOARD.projectState.startFailed]: cssVar(BOARD.token.error),
        [BOARD.projectState.running]: accentVar, [BOARD.projectState.active]: accentVar, [BOARD.projectState.idle]: secondaryVar,
        [BOARD.projectState.archived]: cssVar(BOARD.token.tertiary), [BOARD.projectState.unavailable]: warnVar,
      })

      /** Each value's tone for the elements wearing it under `hooks`. A chip carries its own tone, so it reads right outside a task's row too. */
      const toneRules = (hooks, table) => Object.entries(table).map(([value, tone]) => hooks.map((hook) => `.${S.root} [${hook}="${value}"]`).join(',') + `{${BOARD.cssVar.tone}:${tone}}`)
      const condensedOf = (status) => `.${S.condensed}[${HOOK.status}="${status}"]`
      const M = BOARD.motion
      /**
       * The board's shared motions (BOARD.motion), CSS only: each class names its own keyframes. A move slides
       * from `fromY` and a recolor animates the registered status colour from `fromTone` (both set by the
       * scrollport); a row that moves and recolours wears both. Enter slides by `translate`, so it composes
       * with a positioning transform (the "Quoted" tip's). Changes of colour or state (a status, a pressed or
       * hovered control, a chevron turning) transition over the change token. Reduced motion turns all off.
       */
      const CHANGING = [
        ...[HOOK.status, HOOK.chip, HOOK.count, HOOK.sessionState, HOOK.stepState, HOOK.watchTone, HOOK.watchOpen].map((hook) => `.${S.root} [${hook}]`),
        ...[S.card, S.line, S.homeRow, S.tile, S.pulseTile, S.folder, S.crumb, S.ancestor, S.reveal, S.zoneToggle, S.toggle, S.chevron, S.quote, S.quoteMark, S.quoteBox, S.count, S.rowTitle, S.rowPath, S.currentQuote, S.link, S.groupToggle].map((name) => '.' + name),
      ]
      const motionCss = [
        `@property ${BOARD.cssVar.tone}{syntax:'<color>';inherits:true;initial-value:transparent}`,
        `@keyframes ${S.enter}{from{opacity:0;translate:0 ${M.entryPx}px}}`,
        `@keyframes ${S.exit}{to{opacity:0}}`,
        // Opening and closing regions grow from and shrink to no height (keywords interpolate: the board's
        // root allows it), clipped only while they move so a glow or focus ring is never cut afterwards.
        `.${S.root}{interpolate-size:allow-keywords}`,
        `@keyframes ${S.expand}{from{height:0;padding-block:0;opacity:0;overflow:hidden}to{overflow:hidden}}`,
        `@keyframes ${S.collapse}{from{overflow:hidden}to{height:0;padding-block:0;opacity:0;overflow:hidden}}`,
        `.${S.expand}{animation:${S.expand} ${M.enter.ms}ms ${M.enter.easing}}`,
        `.${S.collapse}{animation:${S.collapse} ${M.exit.ms}ms ${M.exit.easing} forwards}`,
        // A native disclosure (a procedure step's instruction) opens and closes the same way.
        `.${S.root} details::details-content{block-size:0;opacity:0;overflow:clip;transition:block-size ${M.exit.ms}ms ${M.exit.easing},opacity ${M.exit.ms}ms ${M.exit.easing},content-visibility ${M.exit.ms}ms ${M.exit.easing} allow-discrete}`,
        `.${S.root} details[open]::details-content{block-size:auto;opacity:1;transition-duration:${M.enter.ms}ms;transition-timing-function:${M.enter.easing}}`,
        `@keyframes ${S.move}{from{transform:translateY(var(${M.fromY}))}}`,
        // One timeline even when React replaced the row. The chip normally declares its own tone.
        `@keyframes ${S.recolor}{from{transform:translateY(var(${M.fromY}));${BOARD.cssVar.tone}:var(${M.fromTone})}}`,
        `.${S.root} .${S.recolor} [${HOOK.chip}]{${BOARD.cssVar.tone}:inherit;transition:none}`,
        `.${S.enter}{animation:${S.enter} ${M.enter.ms}ms ${M.enter.easing} backwards}`,
        `.${S.exit}{animation:${S.exit} ${M.exit.ms}ms ${M.exit.easing} forwards}`,
        `li.${S.exit}:not(.${S.homeRow}){animation-duration:${M.surface.ms}ms;animation-timing-function:${M.surface.easing}}`,
        `.${S.move}{animation:${S.move} ${M.move.ms}ms ${M.move.easing}}`,
        `.${S.recolor}{animation:${S.recolor} ${M.change.ms}ms}`,
        `:is([${HOOK.task}], [${HOOK.sectionToggle}]).${S.recolor}{animation-duration:${M.surface.ms}ms;animation-timing-function:${M.surface.easing}}`,
        `.${S.groupToggle}.${S.recolor}{${BOARD.cssVar.tone}:var(--dsw-alias-label-secondary);color:${toneVar};transition:none}`,
        `:is(${CHANGING.join(',')}){transition-property:${BOARD.cssVar.tone},background-color,border-color,color,opacity,box-shadow,transform;transition-duration:${M.change.ms}ms}`,
        // Important: the reduced-motion choice beats every motion rule above, whatever its specificity.
        `@media ${M.query}{.${S.root},.${S.root} *{animation:none!important;transition:none!important}}`,
      ]
      const focusRing = 'outline:var(--dsw-focus-ring-width) solid var(--dsw-focus-ring-color,var(--dsw-alias-state-business-primary));outline-offset:1px'
      const css = [
        `.${S.root}{${BOARD.cssVar.theme}:${cssVar(BOARD.cssVar.pageTheme)};${BOARD.cssVar.accent}:${BOARD.accent.fishball};${BOARD.cssVar.accentText}:${mix(accentVar, BOARD.mix.accentText, 'var(--dsw-alias-label-primary)')};position:relative;display:flex;flex-direction:column;gap:12px;padding:${BOARD.panePx}px;height:100%;box-sizing:border-box;overflow:auto;overflow-x:hidden;overflow-anchor:none;font:var(--dsw-font-xs-13);color:var(--dsw-alias-label-primary)}`,
        `[${BOARD.pageHook.root}]:not([${BOARD.pageHook.look}]) .${S.root}{${BOARD.cssVar.theme}:${cssVar(BOARD.token.tertiary)}}`,
        ...toneRules([HOOK.status, HOOK.count, HOOK.segment, HOOK.chip], Object.fromEntries([...statuses, BOARD.fired].map((status) => [status, TONE[status]]))),
        ...toneRules([HOOK.sessionState], SESSION_TONE),
        ...toneRules([HOOK.stepState], STEP_TONE),
        ...toneRules([HOOK.projectState], PROJECT_TONE),
        ...toneRules([HOOK.watchTone], WATCH_TONE),
        // Only the tab's own native controls: DSH's Buttons keep their own focus style.
        `${[S.toggle, S.link, S.groupToggle, S.select, S.quote, S.input, S.segment, S.count, S.pulseTile, S.zoneToggle, S.rowTitle, S.rowPath, S.currentQuote, S.tile, S.crumb, S.ancestor, S.folder, S.reveal, S.judgeMark, S.projectAvatar, S.projectName, S.projectOption, S.menuItem, S.archivedToggle, S.watchRunLink, S.suggestion].map((name) => `.${name}:focus-visible`).join(',')},.${S.root} summary:focus-visible{${focusRing}}`,
        `.${S.screen}{display:flex;flex-direction:column;gap:12px;min-width:0;overflow-wrap:anywhere}`,
        `.${S.screen} :is(h3,p){margin:0}`,
        `.${S.heading}{margin:0;font:var(--dsw-font-s-strong-14);flex:1;min-width:0}`,
        // A screen's header: the corner control never wraps and sits at the top right, so a screen switch never moves it.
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
        `:is(.${S.count},.${S.chip})::before{content:"";width:6px;height:6px;border-radius:50%;background:${toneVar}}`,
        `.${S.count} strong{font:var(--dsw-font-xxs-strong-12);color:var(--dsw-alias-label-primary)}`,
        // The v3 stacked bar of the Project's open tasks (restored, the owner, 2026-12-06): each segment's share is
        // its count; a count change resizes it over the move token and a new segment grows in from nothing.
        `.${S.stack}{display:flex;height:8px;border-radius:var(--dsw-radius-xs);overflow:hidden;background:var(--dsw-alias-border-l2)}`,
        `.${S.segment}{display:block;flex:1 1 0;min-width:0;height:100%;padding:0;border:0;background:${toneVar};cursor:pointer;transition:flex-grow ${BOARD.motion.move.ms}ms ${BOARD.motion.move.easing}}`,
        `@starting-style{.${S.segment}{flex-grow:0}}`,
        `.${S.segment}:focus-visible{outline-offset:-2px}`,
        `.${S.segment}+.${S.segment}{box-shadow:inset 1px 0 0 ${layer}}`,
        `.${S.summary} :is(span.${S.count},span.${S.segment}){cursor:default}`,
        `.${S.scope},.${S.sectionBar}{display:flex;align-items:center;justify-content:space-between;gap:8px;flex-wrap:wrap}`,
        `.${S.scope} strong,.${S.sectionBar} h3{font:var(--dsw-font-xs-strong-13)}`,
        `:is(.${S.scope} small,.${S.tally},.${S.reveal}){font:var(--dsw-font-xxs-12);font-variant-numeric:tabular-nums;color:var(--dsw-alias-label-secondary)}`,
        `.${S.list}{display:flex;flex-direction:column;gap:6px;margin:0;padding:0;list-style:none;min-width:0}`,
        `.${S.list}>li{display:flex;flex-direction:column;gap:6px;min-width:0}`,
        // The "Quoted" tip: a small label just above where the quote was asked for; it never takes a click.
        `.${S.quoteTip}{position:absolute;z-index:5;transform:translate(-50%,calc(-100% - ${BOARD.quoteTip.gapPx}px));padding:3px 8px;border-radius:var(--dsw-radius-xs);background:var(--dsw-alias-label-primary);color:${layer};font:var(--dsw-font-xxs-strong-12);white-space:nowrap;pointer-events:none}`,
        `.${S.quoteTip}.${S.tipBelow}{transform:translate(-50%,${BOARD.quoteTip.gapPx}px)}`,
        // A screen's title bar and band: one opaque sticky unit spanning the pane's padding, set off by one line (Home's
        // cockpit takes the pane's own background below: the owner, 2026-12-06, wants no tint of its own there).
        `:is(.${S.sticky},.${S.cockpit}){position:sticky;top:calc(-1*${BOARD.panePx}px);z-index:2;display:grid;gap:8px;margin:calc(-1*${BOARD.panePx}px) calc(-1*${BOARD.panePx}px) 0;padding:${BOARD.panePx}px ${BOARD.panePx}px 10px;background:${layer};border-bottom:1px solid var(--dsw-alias-border-l2)}`,
        `.${S.crumbs}{flex:1;display:flex;align-items:center;gap:2px;min-width:0;font:var(--dsw-font-xs-strong-13)}`,
        `:is(.${S.crumb},.${S.current}){min-width:0;padding:2px 4px;overflow:hidden;white-space:nowrap;text-overflow:ellipsis;border-radius:var(--dsw-radius-xs)}`,
        // In a narrow bar an ancestor gives way first (the "…" toggle and its list size to their content).
        `.${S.crumbs}>.${S.crumb}{flex:0 ${BOARD.crumbGive} auto;min-width:${BOARD.crumbMinEm}em;max-width:${BOARD.crumbShare}}`,
        `.${S.crumbs} .${S.current}{flex:1 1 auto;min-width:${BOARD.currentShare};font:var(--dsw-font-s-strong-14)}`,
        `:is(.${S.crumb},.${S.ancestor},.${S.folder},.${S.reveal}){border:0;background:none;font:inherit;color:inherit;cursor:pointer}`,
        `.${S.crumb},.${S.separator}{color:var(--dsw-alias-label-secondary)}`,
        // Home's crumb is the Fishball mark, as Home's title bar is: it reads as the way back to the overview.
        `.${S.crumbs} .${S.homeCrumb}{flex:none;display:inline-grid;place-items:center;color:${accentVar}}`,
        `.${S.current}:focus{outline:none}`,
        `.${S.more}{position:relative;flex:none}`,
        // A part's own display would beat the hidden attribute (a folded path showed its list open; a closed
        // region kept its flex box): hidden always hides inside the board.
        `.${S.root} [hidden]{display:none}`,
        `.${S.ancestors}{position:absolute;top:100%;left:0;z-index:3;display:grid;min-width:145px;max-height:45vh;overflow:auto;margin:0;padding:4px;list-style:none;border:1px solid var(--dsw-alias-border-l2);border-radius:var(--dsw-radius-sm);background:${layer};box-shadow:0 4px 16px rgba(0,0,0,.14)}`,
        `.${S.ancestor}{display:flex;width:100%;padding:6px 8px;text-align:start;border-radius:var(--dsw-radius-xs)}`,
        `:is(.${S.crumb},.${S.ancestor},.${S.folder},.${S.reveal}):hover{background:var(--dsw-alias-interactive-bg-hover);color:var(--dsw-alias-label-primary)}`,
        `.${S.headingIcon}{flex:none;display:grid;place-items:center;width:${SEAT.heading}px;height:${SEAT.heading}px;border-radius:var(--dsw-radius-sm);background:${mix(accentVar, BOARD.mix.headingIcon)};color:${accentVar}}`,
        `.${S.folders}{display:grid;gap:6px}`,
        `.${S.reveal}{padding:3px 6px;border-radius:var(--dsw-radius-xs)}`,
        `:is(.${S.reveal},.${S.zoneToggle})[aria-pressed="true"]{background:var(--dsw-alias-interactive-bg-hover);color:var(--dsw-alias-label-primary)}`,
        `.${S.folder}{display:flex;align-items:center;gap:10px;width:100%;padding:8px 10px;text-align:start;border:1px solid var(--dsw-alias-border-l2);border-radius:var(--dsw-radius-md);background:${layer}}`,
        `.${S.folderIcon}{flex:none;display:grid;place-items:center;box-sizing:border-box;width:${SEAT.folder}px;height:${SEAT.folder}px;border:1px solid var(--dsw-alias-border-l2);border-radius:var(--dsw-radius-sm);color:var(--dsw-alias-label-secondary)}`,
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
        `.${S.meta}{display:flex;align-items:center;gap:8px;min-width:0;flex-wrap:wrap;font:var(--dsw-font-xxs-12);color:var(--dsw-alias-label-secondary)}`,
        `.${S.slot}{margin-inline-start:auto;flex:none;display:inline-flex}`,
        // An awaiting-review card's Approve sits immediately left of Drop, the pair in the trailing place (approved design).
        `.${S.owners}{margin-inline-start:auto;flex:none;display:inline-flex;align-items:center;gap:4px}`,
        `.${S.owners}>.${S.slot}{margin-inline-start:0}`,
        `.${S.root} .${S.approve}{flex:none;height:${BOARD.slotPx}px;padding:0 10px;border-color:${mix(reviewVar, BOARD.mix.reviewBorder)};background:${layer};color:${mix(reviewVar, BOARD.mix.approveText, 'var(--dsw-alias-label-primary)')};font:var(--dsw-font-xxs-strong-12)}`,
        `.${S.root} .${S.approve}:hover{background:${mix(reviewVar, BOARD.mix.approveHover, layer)}}`,
        `.${S.slot} button{box-sizing:border-box;width:${BOARD.slotPx}px;height:${BOARD.slotPx}px;min-width:${BOARD.slotPx}px;padding:0;display:inline-flex;align-items:center;justify-content:center}`,
        `.${S.slot} svg{flex:none}`,
        `.${S.mirror}{display:inline-flex;transform:scaleX(-1)}`,
        `.${S.running}{font:var(--dsw-font-xxs-strong-12);color:var(--dsw-alias-label-primary)}`,
        `.${S.running}::before{content:"";display:inline-block;width:6px;height:6px;margin-inline-end:6px;border-radius:50%;background:${accentVar}}`,
        `.${S.leadFailure}{color:${errorVar}}`,
        `.${S.noteBox}{display:flex;flex-direction:column;align-items:flex-start;gap:2px;min-width:0}`,
        `.${S.note}{margin:0;white-space:pre-wrap;overflow-wrap:anywhere;font:var(--dsw-font-xxs-12);color:var(--dsw-alias-label-secondary)}`,
        `.${S.clamp}{display:-webkit-box;-webkit-box-orient:vertical;-webkit-line-clamp:2;overflow:hidden}`,
        // The latest published report: distinct from the note, shown even when there is no note.
        `.${S.reportBox}{display:flex;flex-direction:column;align-items:flex-start;gap:2px;min-width:0;width:100%;padding:0;border:0;border-radius:var(--dsw-radius-xs);background:none;font:inherit;color:inherit;text-align:left;cursor:pointer}`,
        `.${S.reportBox}:hover{background:var(--dsw-alias-interactive-bg-hover)}`,
        `.${S.reportLabel}{font:var(--dsw-font-xxs-strong-12);color:var(--dsw-alias-label-secondary)}`,
        `.${S.report}{display:block;margin:0;white-space:pre-wrap;overflow-wrap:anywhere;font:var(--dsw-font-xxs-12);color:var(--dsw-alias-label-primary)}`,
        `.${S.link}{padding:0;border:0;background:none;font:var(--dsw-font-xxs-strong-12);color:var(--dsw-alias-label-primary);cursor:pointer}`,
        `.${S.toggle}{flex-shrink:0;display:inline-flex;align-items:center;justify-content:center;width:20px;height:20px;padding:0;border:0;border-radius:var(--dsw-radius-xs);background:none;color:var(--dsw-alias-label-tertiary);cursor:pointer}`,
        `.${S.toggle}:hover{background:var(--dsw-alias-interactive-bg-hover)}`,
        `.${S.chevron}{display:inline-flex;flex-shrink:0;color:var(--dsw-alias-label-tertiary)}`,
        `[aria-expanded="false"]>.${S.chevron}{transform:rotate(-90deg)}`,
        // A closed task condensed to one line (the user, 2026-11-22: "condensing, not folding"): done glows green, dropped is grey.
        `li.${S.condensed}{gap:0;border:1px solid var(--dsw-alias-border-l2);border-radius:var(--dsw-radius-sm);background:${layer}}`,
        `${condensedOf(BOARD.done)}{border-color:${mix(toneVar, BOARD.mix.glowBorder)};background:${mix(toneVar, BOARD.mix.doneFill, layer)};box-shadow:0 0 0 3px ${mix(toneVar, BOARD.mix.glowRing)},0 0 10px ${mix(toneVar, BOARD.mix.glowRing)}}`,
        `${condensedOf(BOARD.dropped)}{background:transparent}`,
        // A task awaiting review is open (a full card) and waits on the owner: its card wears its own tone's edge and tint.
        `li[${HOOK.status}="${BOARD.awaitingReview}"]>.${S.card}{border-color:${mix(toneVar, BOARD.mix.reviewBorder)};background:${mix(toneVar, BOARD.mix.reviewFill, layer)}}`,
        `${condensedOf(BOARD.dropped)} .${S.title}{color:var(--dsw-alias-label-tertiary);text-decoration:line-through}`,
        `.${S.line}{display:flex;align-items:center;gap:8px;width:100%;box-sizing:border-box;min-width:0;padding:5px 10px;cursor:pointer;border-radius:inherit}`,
        `.${S.line} .${S.quote}{align-items:center;font:var(--dsw-font-xs-13)}`,
        `:is(.${S.line},.${S.currentQuote}) .${S.title}{white-space:nowrap;overflow:hidden;text-overflow:ellipsis}`,
        `.${S.mark}{display:inline-flex;flex-shrink:0;color:${toneVar}}`,
        `.${S.details}{display:flex;flex-direction:column;gap:6px;padding:0 10px 8px}`,
        `.${S.confirm}{display:flex;align-items:center;gap:8px;flex-wrap:wrap;cursor:auto}`,
        `.${S.details} .${S.confirm}{padding-top:6px}`,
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
        // A watching task's eye badge, in the Watching tone wherever it sits.
        `.${S.watchBadge}{gap:3px;${BOARD.cssVar.tone}:${cssVar(BOARD.token.watching)}}`,
        `.${S.watchBadge} svg{color:${toneVar}}`,
        `.${S.loop}{display:inline-flex;flex:none;color:${reviewVar}}`,
        // The auto-judge scale (procedure-loops mock): the flow's mark opens the owner's text in place; the editor's field counts code points.
        `.${S.judge}{display:inline-block;vertical-align:-2px;margin-inline-end:4px;color:${accentVar}}`,
        `.${S.judgeMark}{display:inline-grid;place-items:center;flex:none;width:20px;height:20px;padding:0;border:0;border-radius:var(--dsw-radius-xs);background:none;color:${accentVar};cursor:pointer}`,
        `.${S.judgeMark}:is(:hover,[aria-expanded=true]){background:${mix(accentVar, BOARD.mix.judgeMark)}}`,
        `.${S.judgeText}{margin:0;padding:4px 8px;border-inline-start:2px solid ${accentVar};font:var(--dsw-font-xxs-12);color:var(--dsw-alias-label-secondary);white-space:pre-wrap;overflow-wrap:anywhere}`,
        `.${S.charCount}{display:block;text-align:end;font:var(--dsw-font-xxs-12);font-variant-numeric:tabular-nums;color:var(--dsw-alias-label-tertiary)}`,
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
        // Main's mark while fishball-page is there: its published tile, light or dark, or an empty seat until the look is
        // known; the fish keeps its size but stays unseen (kit MainMark).
        `.${S.mainMark}{flex:none;display:grid;place-items:center}`,
        `[${BOARD.pageHook.root}] .${S.root} .${S.mainMark}{background:none}`,
        `[${BOARD.pageHook.root}] .${S.root} .${S.mainMark}>svg{visibility:hidden}`,
        `[${BOARD.pageHook.root}][${BOARD.pageHook.look}] .${S.root} .${S.mainMark}{background:${cssVar(BOARD.pageTile.light)} center/contain no-repeat}`,
        `[${BOARD.pageHook.root}][${BOARD.pageHook.look}] ${BOARD.pageTile.darkMode} .${S.root} .${S.mainMark}{background-image:${cssVar(BOARD.pageTile.dark)}}`,
        // A Project's own icon there: bare, or on its colour (the coloured seat rule below).
        `.${S.cockpit} .${S.projectMark}:not([${HOOK.iconColor}]){background:none;color:var(--dsw-alias-label-secondary)}`,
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
        // A Home row's title and path, and the directory's current level, are quiet text buttons (the first and last quote).
        `:is(.${S.rowTitle},.${S.rowPath},.${S.currentQuote}){max-width:100%;padding:0;border:0;background:none;font:inherit;color:inherit;text-align:start;cursor:pointer;overflow:hidden;white-space:nowrap;text-overflow:ellipsis}`,
        `.${S.rowTitle}{font:var(--dsw-font-xs-strong-13)}`,
        `:is(.${S.rowTitle},.${S.rowPath},.${S.currentQuote}):hover{text-decoration:underline}`,
        // The directory's current Project quotes it: its name in the accent's text colour, the quote mark boxed beside it.
        `.${S.currentQuote}{display:inline-flex;align-items:center;gap:6px;color:${accentTextVar}}`,
        `.${S.quoteBox}{flex:none;display:inline-grid;place-items:center;box-sizing:border-box;width:${BOARD.quoteBoxPx}px;height:${BOARD.quoteBoxPx}px;border:1px solid ${mix(accentVar, BOARD.mix.glowBorder)};border-radius:var(--dsw-radius-xs);background:${mix(accentVar, BOARD.mix.headingIcon)};color:${accentTextVar}}`,
        `.${S.currentQuote}:hover .${S.quoteBox}{background:${mix(accentVar, BOARD.mix.chip)}}`,
        `.${S.currentQuote}:active .${S.quoteBox}{background:${mix(accentVar, BOARD.cockpit.pressed)}}`,
        `.${S.rowMeta}{display:flex;align-items:center;gap:6px;min-width:0;font:var(--dsw-font-xxs-12);color:var(--dsw-alias-label-secondary)}`,
        `.${S.rowMeta}>*+*::before{content:"·";margin-inline-end:6px;color:var(--dsw-alias-label-tertiary)}`,
        `.${S.rowPath}{display:inline-flex;align-items:center;gap:4px;flex:0 1 auto;min-width:0;font:inherit;color:inherit}`,
        // A zone's next row peeks as a top crop of a full row: the grid's fractional row is that share of the
        // row's own height and clips it, while the crop box (allowed to shrink) leaves the row at its full
        // height, so its padding, text and controls sit exactly as in a full row (the owner, 2026-12-06).
        `.${S.peek}{display:grid;grid-template-rows:${BOARD.peekShare};overflow:hidden;mask-image:linear-gradient(#000,transparent)}`,
        `.${S.peekCrop}{min-height:0}`,
        `.${S.zone}:has(>.${S.zoneHead} .${S.zoneToggle}[aria-pressed="false"]){cursor:pointer}`,
        `.${S.zoneToggle}{display:inline-flex;align-items:center;gap:4px;margin:-2px -6px;padding:2px 6px;border:0;border-radius:var(--dsw-radius-xs);background:none;color:inherit;font:inherit;cursor:pointer}`,
        `.${S.rowState}{flex:none;max-width:${BOARD.rowStateShare};overflow:hidden;white-space:nowrap;text-overflow:ellipsis;color:var(--dsw-alias-label-primary)}`,
        // The emptied board's next steps: each is one whole-row quote button in the Home row's frame; its title wraps, never cut.
        `.${S.suggestion}{display:flex;align-items:center;gap:8px;width:100%;box-sizing:border-box;min-height:36px;padding:6px 8px;text-align:start;overflow-wrap:anywhere;border-radius:var(--dsw-radius-sm);border:1px solid var(--dsw-alias-border-l2);background-color:${layer};color:inherit;font:inherit;cursor:pointer}`,
        `.${S.suggestion}:hover{background-color:${themeHoverOn(layer)}}`,
        `.${S.suggestion} .${S.quoteMark}{color:${accentTextVar}}`,
        `.${S.source}{flex:none;max-width:32%;box-sizing:border-box;padding:1px 6px;border-radius:var(--dsw-radius-xs);background:var(--dsw-alias-interactive-bg-hover);font:var(--dsw-font-xxs-strong-12)}`,
        `.${S.nextStatus}{display:flex;align-items:center;gap:8px;padding-block:4px;color:var(--dsw-alias-label-secondary)}`,
        `.${S.nextStatus} span{flex:none;display:inline-flex}`,
        `.${S.failedMark}{color:${errorVar}}`,
        `@keyframes ${S.spin}{to{rotate:1turn}}`,
        `.${S.spin}{animation:${S.spin} ${M.spin.ms}ms ${M.spin.easing} infinite}`,
        `.${S.tiles}{display:grid;grid-template-columns:repeat(${BOARD.grid.tiles},minmax(0,1fr));gap:8px;margin:0;padding:0;list-style:none}`,
        `.${S.tile}{width:100%;height:100%;box-sizing:border-box;display:grid;align-content:start;gap:6px;padding:10px;text-align:start;border-radius:var(--dsw-radius-md);border:1px solid var(--dsw-alias-border-l2);background:${layer};color:inherit;font:inherit;cursor:pointer}`,
        // A tile's hover face (owner decision on t_c2c8b057): Main's theme colour at 30% mixed into the tile's own background
        // colour, no image layer or overlay element; the brand accent (--fb-tb-accent) stays out of it.
        `.${S.tile}:hover{background:${themeHoverOn(layer)}}`,
        `.${S.tile}[${HOOK.completed}]{opacity:.6}`,
        `.${S.tileHead}{display:flex;align-items:center;gap:8px;min-width:0}`,
        `.${S.tileHead} strong{flex:1;min-width:0;font:var(--dsw-font-xs-strong-13);overflow-wrap:anywhere}`,
        `.${S.tileCounts}{display:flex;flex-wrap:wrap;gap:2px 8px}`,
        `.${S.tileSub}{font:var(--dsw-font-xxs-12);color:var(--dsw-alias-label-tertiary);overflow:hidden;white-space:nowrap;text-overflow:ellipsis}`,
        // PS1 Project header: icon avatar + live name + state chip + session/lifecycle actions, the icon picker, archived banner.
        `.${S.projectHeader}{display:grid;gap:8px;min-width:0}`,
        `.${S.projectStrip},.${S.projectMeta}{display:flex;align-items:center;flex-wrap:wrap;gap:8px;min-width:0;padding:8px 10px;border:1px solid var(--dsw-alias-border-l2);border-radius:var(--dsw-radius-md);background:${layer}}`,
        `.${S.projectAvatar}{flex:none;display:inline-grid;place-items:center;box-sizing:border-box;width:${SEAT.avatar}px;height:${SEAT.avatar}px;padding:0;border:1px solid ${mix(accentVar, BOARD.mix.glowBorder)};border-radius:50%;background:${avatarFace};color:${accentTextVar};cursor:pointer}`,
        // The avatar's hover face is the tile's mix over its own background: the accent tint, or a coloured seat's
        // surface (the [iconColor] rule below sets that colour, so its hover names it and outranks it).
        `.${S.projectAvatar}:hover{background-color:${themeHoverOn(avatarFace)}}`,
        `.${S.projectAvatar}[${HOOK.iconColor}]:hover{background-color:${themeHoverOn(cssVar(BOARD.cssVar.seatSurface))}}`,
        ...paletteRules,
        `:is(.${S.folderIcon},.${S.projectAvatar})[${HOOK.iconColor}]{${colouredSeat}}`,
        `.${S.cockpit} .${S.projectMark}[${HOOK.iconColor}]{${colouredSeat}}`,
        `.${S.folderIcon}[${HOOK.iconColor}]>.${S.projectIcon}{${seatGlyph(SEAT.folder)}}`,
        `.${S.projectMark}[${HOOK.iconColor}]>.${S.projectIcon}{${seatGlyph(SEAT.heading)}}`,
        `.${S.projectAvatar}[${HOOK.iconColor}]>.${S.projectIcon}{${seatGlyph(SEAT.avatar)}}`,
        `.${S.projectIcon}{display:block;flex:none}`,
        // A name's own width before the actions share its row: where both do not fit, the actions wrap under it whole.
        `.${S.projectIdentity}{flex:1 1 ${BOARD.projectNamePx}px;min-width:0;display:flex;align-items:center;flex-wrap:wrap;gap:6px}`,
        `.${S.projectName}{max-width:100%;padding:0;border:0;background:none;font:var(--dsw-font-xs-strong-13);color:inherit;text-align:start;overflow-wrap:anywhere;cursor:pointer}`,
        `.${S.projectName}:hover{text-decoration:underline}`,
        `.${S.projectState}{flex:none;display:inline-flex;align-items:center;gap:5px;height:20px;padding:0 8px;border-radius:var(--dsw-radius-xl);background:${mix(toneVar, BOARD.mix.chip)};font:var(--dsw-font-xxs-12);color:var(--dsw-alias-label-secondary);white-space:nowrap}`,
        `.${S.projectState}::before{content:"";width:6px;height:6px;border-radius:50%;background:${toneVar}}`,
        `.${S.projectActions}{display:flex;align-items:center;flex-wrap:wrap;gap:4px;margin-inline-start:auto;min-width:0}`,
        // Open and Back share one fixed seat (docs/design/taskboard-child-persistence), so the strip lays out alike with
        // either and neither moves its neighbours; a long parent name ellipsizes inside it (its title holds the whole).
        `.${S.sessionSlot}{flex:none;box-sizing:border-box;width:${BOARD.sessionSlotPx}px;overflow:hidden;white-space:nowrap}`,
        `.${S.sessionSlot}>svg{flex:none}`,
        // Back while its lookup is under way: DSH's Button draws only the native disabled state, which would drop the focus.
        `.${S.sessionSlot}[aria-disabled="true"]{opacity:.4;cursor:not-allowed}`,
        `.${S.backLabel}{min-width:0;overflow:hidden;white-space:nowrap;text-overflow:ellipsis}`,
        // A Project session's root heads its strip with the browsing page's gap, not Home's: the strip keeps its height on the page.
        `.${S.cockpit}:has(>.${S.projectHeader}){gap:8px}`,
        // Likewise its title stays one line, as the directory's is; the strip under it shows the whole name.
        `.${S.cockpit}:has(>.${S.projectHeader}) .${S.heading}{overflow:hidden;white-space:nowrap;text-overflow:ellipsis}`,
        `.${S.projectMore}{position:relative;display:inline-flex}`,
        `.${S.projectMenu}{position:absolute;top:100%;inset-inline-end:0;z-index:4;display:grid;gap:2px;min-width:150px;margin:2px 0 0;padding:4px;border:1px solid var(--dsw-alias-border-l2);border-radius:var(--dsw-radius-sm);background:${layer};box-shadow:0 4px 16px rgba(0,0,0,.14)}`,
        `.${S.menuItem}{display:flex;align-items:center;gap:6px;width:100%;padding:6px 8px;border:0;border-radius:var(--dsw-radius-xs);background:none;font:inherit;color:var(--dsw-alias-state-error-primary);text-align:start;cursor:pointer}`,
        `.${S.menuItem}:hover{background:${mix(cssVar(BOARD.token.error), BOARD.mix.error)}}`,
        `.${S.projectRename}{display:flex;align-items:center;flex-wrap:wrap;gap:4px;min-width:0;max-width:100%}`,
        `.${S.projectRename} .${S.input}{min-width:110px;max-width:100%}`,
        `.${S.projectPicker}{flex:1 0 100%;display:grid;gap:6px;min-width:0;padding-top:6px;border-top:1px solid var(--dsw-alias-border-l2)}`,
        `.${S.projectOptions}{display:flex;flex-wrap:wrap;gap:4px}`,
        `.${S.projectOption}{display:inline-flex;align-items:center;gap:4px;padding:4px 8px;border:1px solid var(--dsw-alias-border-l2);border-radius:var(--dsw-radius-sm);background:${layer};color:inherit;font:var(--dsw-font-xxs-12);cursor:pointer}`,
        `.${S.projectOption}:not([aria-current]):hover{background:var(--dsw-alias-interactive-bg-hover)}`,
        // The current self-drawn icon reads as the pressed choice but is no button.
        `.${S.projectOption}[aria-current]{cursor:default}`,
        `.${S.projectOption}:is([aria-pressed="true"],[aria-current]){border-color:${accentVar};background:${mix(accentVar, BOARD.mix.headingIcon)};color:${accentTextVar}}`,
        `.${S.projectLine}{display:flex;align-items:center;flex-wrap:wrap;gap:6px;min-width:0;flex:1 0 100%}`,
        `.${S.projectLine} .${S.notice},.${S.projectLine} .${S.error}{flex:1;min-width:0}`,
        // Home's failed Project on its own line, so a long name is cut without pushing the sentence or Retry away.
        `.${S.projectLineName}{display:block;overflow:hidden;white-space:nowrap;text-overflow:ellipsis}`,
        `.${S.archivedBanner}{display:flex;flex-direction:column;gap:8px;min-width:0;padding:10px 12px;border:1px solid ${mix(warnVar, BOARD.mix.reviewBorder)};border-radius:var(--dsw-radius-md);background:${mix(warnVar, BOARD.mix.summary, layer)}}`,
        `.${S.archivedText}{margin:0;font:var(--dsw-font-xs-strong-13)}`,
        `.${S.unarchiveForm}{display:flex;align-items:center;flex-wrap:wrap;gap:6px;min-width:0}`,
        `.${S.unarchiveForm} .${S.input}{min-width:140px}`,
        `.${S.archivedDanger}{display:flex;justify-content:flex-end}`,
        `.${S.archivedDanger} button{color:var(--dsw-alias-state-error-primary)}`,
        `.${S.briefForm}{flex:1 0 100%;display:grid;gap:6px;min-width:0;padding-top:6px;border-top:1px solid var(--dsw-alias-border-l2)}`,
        `.${S.briefField}{display:grid;gap:3px;min-width:0;font:var(--dsw-font-xxs-strong-12);color:var(--dsw-alias-label-secondary)}`,
        `.${S.briefField} .${S.input}{min-width:0;width:100%}`,
        `.${S.briefArea}{box-sizing:border-box;width:100%;min-height:56px;padding:6px 8px;resize:vertical;font:var(--dsw-font-xxs-12);color:inherit;background:${layer};border:1px solid var(--dsw-alias-border-l3);border-radius:var(--dsw-radius-sm)}`,
        `.${S.dialogText}{margin:0;font:var(--dsw-font-xs-13);color:var(--dsw-alias-label-secondary)}`,
        `.${S.archiveHead}{color:var(--dsw-alias-label-secondary)}`,
        // Home Project tiles: each list item holds its one tile button (no shortcut or icon overlay, no reserved end space),
        // and the board's root also the branch of the tiles beneath it, across the grid's whole width.
        `li.${S.tileWrap}{display:grid;gap:8px;min-width:0}`,
        `li.${S.tileWrap}:has(>.${S.branch}){grid-column:1/-1}`,
        // A tree branch: a Project's children hang from one line under it (main's root tile, a Project page's sub-Projects).
        `ul.${S.branch}{margin-inline-start:${BOARD.branchPx.line}px;padding-inline-start:${BOARD.branchPx.indent}px;border-inline-start:1px solid var(--dsw-alias-border-l2)}`,
        `.${S.tileArchived} .${S.tileHead} strong{color:var(--dsw-alias-label-secondary)}`,
        `.${S.archivedSection}{display:grid;gap:6px;min-width:0}`,
        `.${S.archivedToggle}{align-self:flex-start;display:inline-flex;align-items:center;gap:4px;padding:3px 6px;border:0;border-radius:var(--dsw-radius-xs);background:none;color:var(--dsw-alias-label-secondary);font:var(--dsw-font-xxs-strong-12);cursor:pointer}`,
        `.${S.archivedToggle}:hover{background:var(--dsw-alias-interactive-bg-hover);color:var(--dsw-alias-label-primary)}`,
        `.${S.archivedTiles}{margin-top:2px}`,
        // Scheduled Watch checks (docs/design/watch-redesign): the card's state lines, muted paused/stopped tone and the read-only detail panel.
        `.${S.watchCard}{gap:5px}`,
        `.${S.watchCard}[${HOOK.watchOpen}="true"]{border-color:${mix(toneVar, BOARD.mix.glowBorder, 'var(--dsw-alias-border-l2)')};box-shadow:0 0 0 2px ${mix(toneVar, BOARD.mix.glowRing)}}`,
        `.${S.watchCard}[${HOOK.watchTone}="paused"],.${S.watchCard}[${HOOK.watchTone}="stopped"]{background:${mix(toneVar, BOARD.mix.memo, layer)};opacity:.88}`,
        `.${S.watchTop}{display:flex;align-items:flex-start;gap:8px;min-width:0}`,
        `.${S.watchTitleRow}{display:flex;align-items:center;gap:6px;flex-wrap:wrap;min-width:0;flex:1}`,
        `.${S.watchTitleRow} .${S.quote}{flex:0 1 auto}`,
        `.${S.watchChip}{flex:none}`,
        `.${S.watchLine}{display:flex;align-items:center;gap:5px;flex-wrap:wrap;margin:0;font:var(--dsw-font-xxs-12);color:var(--dsw-alias-label-secondary);overflow-wrap:anywhere}`,
        `.${S.watchSub}{margin:0;font:var(--dsw-font-xxs-12);color:var(--dsw-alias-label-tertiary)}`,
        `.${S.watchPending}{margin:0;font:var(--dsw-font-xxs-strong-12);color:var(--dsw-alias-state-warn-primary)}`,
        `.${S.watchActions}{display:flex;align-items:center;gap:4px;flex-wrap:wrap;margin-inline-start:auto;flex:none}`,
        `.${S.watchPanelWrap}{display:grid;min-width:0}`,
        `.${S.watchPanel}{display:grid;gap:12px;padding:12px;border:1px solid var(--dsw-alias-border-l2);border-radius:var(--dsw-radius-md);background:${mix(accentVar, BOARD.mix.reviewFill, layer)};min-width:0;cursor:auto}`,
        `.${S.watchPanel} :is(h3,p){margin:0}`,
        `.${S.watchPanelTop}{display:flex;align-items:flex-start;justify-content:space-between;gap:8px;flex-wrap:wrap}`,
        `.${S.watchPanelTitle}{font:var(--dsw-font-s-strong-14);overflow-wrap:anywhere}`,
        `.${S.watchPanelSub}{margin-top:2px;font:var(--dsw-font-xxs-12);color:var(--dsw-alias-label-secondary)}`,
        `.${S.watchPanelActions}{display:flex;align-items:center;gap:6px;flex-wrap:wrap}`,
        `.${S.watchPanelActions}>.${S.slot}{margin-inline-start:0}`,
        `.${S.watchFields}{display:grid;grid-template-columns:repeat(2,minmax(0,1fr));gap:8px}`,
        `.${S.watchField}{display:grid;gap:4px;min-width:0;padding:8px 10px;border:1px solid var(--dsw-alias-border-l2);border-radius:var(--dsw-radius-sm);background:${layer}}`,
        `.${S.watchFieldWide}{grid-column:1/-1}`,
        `.${S.watchLabel}{font:var(--dsw-font-xxs-strong-12);color:var(--dsw-alias-label-secondary)}`,
        `.${S.watchValue}{font:var(--dsw-font-xxs-12);color:var(--dsw-alias-label-primary);white-space:pre-wrap;overflow-wrap:anywhere}`,
        `.${S.watchChips}{display:flex;flex-wrap:wrap;gap:4px}`,
        `.${S.watchSourceChip}{display:inline-flex;align-items:center;gap:4px;padding:2px 6px;border:1px solid var(--dsw-alias-border-l2);border-radius:var(--dsw-radius-xs);font:var(--dsw-font-xxs-12);color:var(--dsw-alias-label-primary)}`,
        `.${S.watchSourceChip}[data-selected="true"]{border-color:${mix(accentVar, BOARD.mix.glowBorder, 'var(--dsw-alias-border-l2)')}}`,
        `.${S.watchSourceOk} .${S.watchSourceHealth}{color:${mix(successVar, '70%', 'var(--dsw-alias-label-primary)')}}`,
        `.${S.watchSourceBad} .${S.watchSourceHealth}{color:var(--dsw-alias-state-warn-primary)}`,
        `.${S.watchStopRow}{display:flex;flex-wrap:wrap;gap:5px}`,
        `.${S.watchStopTag}{display:inline-flex;align-items:center;gap:4px;padding:3px 7px;border:1px solid ${mix(cssVar(BOARD.token.watching), BOARD.mix.reviewBorder, 'var(--dsw-alias-border-l2)')};border-radius:var(--dsw-radius-sm);background:${mix(cssVar(BOARD.token.watching), BOARD.mix.summary, layer)};font:var(--dsw-font-xxs-12)}`,
        `.${S.watchStopTag}::before{font-size:11px;line-height:1}`,
        `.${S.watchStopMet}{border-color:${mix(successVar, BOARD.mix.glowBorder, 'var(--dsw-alias-border-l2)')}}`,
        `.${S.watchStopMet}::before{content:"${BOARD.watch.stopMark.met}";color:${mix(successVar, '70%', 'var(--dsw-alias-label-primary)')}}`,
        `.${S.watchStopUnmet}{background:${layer}}`,
        `.${S.watchStopUnmet}::before{content:"${BOARD.watch.stopMark.unmet}";color:var(--dsw-alias-label-tertiary)}`,
        `.${S.watchSectionHead}{display:flex;align-items:center;justify-content:space-between;gap:8px;flex-wrap:wrap}`,
        `.${S.watchSectionHead} h3{margin:0;font:var(--dsw-font-xxs-strong-12);color:var(--dsw-alias-label-secondary)}`,
        `.${S.watchPill}{display:inline-flex;align-items:center;gap:4px;padding:2px 7px;border:1px solid var(--dsw-alias-border-l2);border-radius:var(--dsw-radius-xl);font:var(--dsw-font-xxs-12);color:var(--dsw-alias-label-secondary)}`,
        `.${S.watchRuns}{display:grid;gap:4px;margin:0;padding:0;list-style:none}`,
        `.${S.watchRun}{display:grid;grid-template-columns:56px 88px minmax(0,1fr);gap:8px;align-items:start;padding:5px 8px;border:1px solid var(--dsw-alias-border-l2);border-radius:var(--dsw-radius-sm);background:${layer};font:var(--dsw-font-xxs-12)}`,
        `.${S.watchRunTime}{color:var(--dsw-alias-label-tertiary);font-variant-numeric:tabular-nums}`,
        `.${S.watchRunOutcome}{font-weight:600;color:var(--dsw-alias-label-secondary)}`,
        `[${HOOK.watchOutcome}="found"] .${S.watchRunOutcome}{color:${mix(successVar, '70%', 'var(--dsw-alias-label-primary)')}}`,
        `[${HOOK.watchOutcome}="error"] .${S.watchRunOutcome}{color:${errorVar}}`,
        `[${HOOK.watchOutcome}="none"] .${S.watchRunOutcome},[${HOOK.watchOutcome}="duplicate"] .${S.watchRunOutcome}{color:var(--dsw-alias-label-tertiary)}`,
        `.${S.watchRunNote}{min-width:0;overflow-wrap:anywhere;color:var(--dsw-alias-label-secondary)}`,
        `.${S.watchRunExcerpt}{margin:0;color:var(--dsw-alias-label-primary)}`,
        `.${S.watchRunMeta}{margin-top:2px;color:var(--dsw-alias-label-tertiary)}`,
        `.${S.watchRunLink}{color:${accentTextVar};text-decoration:underline;overflow-wrap:anywhere}`,
        `.${S.watchEmpty}{margin:0;padding:8px;border:1px dashed var(--dsw-alias-border-l3);border-radius:var(--dsw-radius-sm);font:var(--dsw-font-xxs-12);color:var(--dsw-alias-label-tertiary)}`,
        `.${S.watchFoot}{display:flex;justify-content:space-between;gap:8px;flex-wrap:wrap;font:var(--dsw-font-xxs-12);color:var(--dsw-alias-label-tertiary)}`,
        ...motionCss,
        `@container (max-width:${BOARD.grid.narrowPx}px){.${S.tiles}{grid-template-columns:1fr}.${S.pulse}{grid-template-columns:repeat(${BOARD.grid.narrowPulse},minmax(0,1fr))}}`,
        `@container (max-width:${BOARD.watch.narrowPx}px){.${S.watchFields}{grid-template-columns:1fr}.${S.watchFieldWide}{grid-column:auto}.${S.watchRun}{grid-template-columns:52px 76px minmax(0,1fr)}}`,
      ].join('')
      return { css }
    }
    return { part }
  },
})
