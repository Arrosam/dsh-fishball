/**
 * The ask deck's look (design v3–v9, mockup-v9.html's CSS on DSH's tokens): the closed pile line, the
 * answer window (sheet), the folder-tab stack, the front card, the pick tooltip, the image viewer and
 * the narrow layout. A part of client.asks.js; `DECK_CSS` are the class names, `deckCss` the sheet.
 */
window.__ModuleLoader__.load({
  id: 'fishball-ui',
  chunk: 'client.asks-style.js',
  factory() {
    function part({ ASKS_UI, LAYOUT, HOVER, OPTION_HOVER_LAYER, IMAGE, MOTION }) {
      const C = Object.freeze({
        id: 'fishball-asks-style', pile: 'fb-deck-pile', miniTabs: 'fb-deck-mini-tabs', dot: 'fb-deck-dot', count: 'fb-deck-count',
        peek: 'fb-deck-peek', chevron: 'fb-deck-chevron', sentLine: 'fb-deck-sent', tick: 'fb-deck-tick', wait: 'fb-deck-wait',
        label: 'fb-deck-label', seat: 'fb-deck-seat', sheet: 'fb-deck-sheet',
        stack: 'fb-deck-stack', layer: 'fb-deck-layer', back: 'fb-deck-back', front: 'fb-deck-front',
        tab: 'fb-deck-tab', tag: 'fb-deck-tag', title: 'fb-deck-title', body: 'fb-deck-body', scrollWrap: 'fb-deck-scrollwrap',
        scroll: 'fb-deck-scroll', message: 'fb-deck-message', meta: 'fb-deck-meta', chips: 'fb-deck-chips', chip: 'fb-deck-chip',
        shield: 'fb-deck-shield', time: 'fb-deck-time', context: 'fb-deck-context', figure: 'fb-deck-figure', detail: 'fb-deck-detail',
        answer: 'fb-deck-answer', qLine: 'fb-deck-q-line', qText: 'fb-deck-q-text', qHint: 'fb-deck-q-hint', options: 'fb-deck-options',
        optSeat: 'fb-deck-opt-seat', option: 'fb-deck-option', mark: 'fb-deck-mark', optBody: 'fb-deck-opt-body', optHint: 'fb-deck-opt-hint', foot: 'fb-deck-foot',
        warn: 'fb-deck-warn', tip: 'fb-deck-tip', ghostBtn: 'fb-deck-ghost-btn', ghost: 'fb-deck-ghost', flash: 'fb-deck-flash',
        ghosts: 'fb-deck-ghosts', viewer: 'fb-deck-viewer', under: 'fb-deck-under', origin: 'fb-deck-origin',
        project: 'fb-deck-project',
        risk: 'fb-deck-risk', facts: 'fb-deck-facts', ids: 'fb-deck-ids', fact: 'fb-deck-fact', call: 'fb-deck-call', danger: 'fb-deck-danger', masked: 'fb-deck-masked',
        code: 'fb-deck-code', reason: 'fb-deck-reason', link: 'fb-deck-link', confirm: 'fb-deck-confirm',
      })
      // Attributes the CSS reads (state, not styling): the window's layout and the stack's pairing,
      // a card's side and depth, the lifted card (v9 ①), a picked option, a stale/locked deck.
      const A = Object.freeze({
        narrow: 'data-fishball-deck-narrow', pair: 'data-fishball-deck-pair', side: 'data-fishball-deck-side', depth: 'data-fishball-deck-depth',
        kind: 'data-fishball-deck-kind', hover: 'data-fishball-deck-hover', more: 'data-fishball-deck-more', moreAbove: 'data-fishball-deck-more-above', picked: 'data-fishball-deck-picked',
        multi: 'data-fishball-deck-multi', arrived: 'data-fishball-deck-arrived', under: 'data-fishball-deck-under',
      })
      // A card's edge: its kind's colour mixed into the base edge (a layer's and its frame under the composer).
      const KIND_EDGE = 'color-mix(in srgb,var(--fb-kind) 42%,var(--fb-edge-base))'
      const LIVE_FRONT = `.${C.sheet}[${A.under}] .${C.front}:not(.${C.ghost})`
      const FRONT_LIFT = '0 -8px 16px -10px var(--fb-lift)'
      // The front card's scroll area fades at each edge with content hidden beyond it (the owner, 2026-12-14: the top
      // like the bottom). One fade, drawn per edge: its pseudo-element, the side it sits on and fades towards, and
      // the attribute the deck sets while content is hidden there (client.asks-deck.js markMore).
      const FADE_EDGES = Object.freeze([
        Object.freeze({ attr: A.moreAbove, pseudo: 'before', side: 'top' }),
        Object.freeze({ attr: A.more, pseudo: 'after', side: 'bottom' }),
      ])
      const fadeRules = FADE_EDGES.flatMap(({ attr, pseudo, side }) => [
        `.${C.scrollWrap}::${pseudo}{${side}:0;--fb-fade-to:${side}}`,
        `.${C.scrollWrap}[${attr}]::${pseudo}{opacity:1}`,
      ])
      const kindRules = Object.entries(ASKS_UI.kindInk).map(([kind, ink]) => `[${A.kind}="${kind}"]{--fb-kind:var(${ink})}`)
      const backSurfaces = LAYOUT.backSurfacePercent.map((share, index) => `.${C.back}[${A.depth}="${index + 1}"]{--fb-surf:color-mix(in srgb,var(--fb-card) ${share}%,var(--fb-sheet))}`)
      const css = [
        // Surfaces (v3 ①): the cards are one step lighter than the page, and an edge differs from both, mixed from
        // DSH's own tokens so both themes follow. `--fb-sheet` is the page colour the cards behind mix into; the
        // window (sheet) itself draws no background (the owner, 2026-12-13: the card is a floating layer over the
        // conversation, not a panel on a plate), so the transcript shows around the cards, which stay opaque.
        `.${C.seat},.${C.pile}{--fb-sheet:var(--dsw-alias-bg-base);--fb-card:var(--dsw-specific-input-major);--fb-edge-base:color-mix(in srgb,var(--dsw-alias-bg-base) 80%,var(--dsw-alias-label-primary));--fb-lift:var(--dsw-alias-bg-mask-1);--fb-ease:cubic-bezier(.2,0,0,1);--fb-t:180ms;--fb-ok:var(--dsw-alias-state-success-primary);--fb-hover-lift:${HOVER.lift}px;--fb-hover-ms:${HOVER.ms}ms;--fb-img-max:${IMAGE.maxH.wide}px}`,
        `.${C.seat} *,.${C.seat} *::before,.${C.seat} *::after,.${C.pile} *{box-sizing:border-box}`,
        ...kindRules,
        // The closed pile: one line above the composer, little folder tabs peeking above it. It is a grid
        // item of the dock (client.js `dock`), whose track would otherwise grow to the pile's unbroken text
        // (min-width:auto), pushing the line past the composer in a narrow column; min-width:0 keeps it
        // the dock's width, and its texts truncate inside it instead: the title first, then the label.
        `.${C.pile}{position:relative;display:flex;align-items:center;gap:8px;width:100%;min-width:0;height:40px;margin:9px 0 0;padding:0 6px 0 8px;border:1px solid var(--fb-edge-base);border-radius:${LAYOUT.barRadiusPx}px;background:var(--fb-card);box-shadow:var(--dsw-shadow-lv2);color:var(--dsw-alias-label-primary);font:var(--dsw-font-xs-strong-13);text-align:start;cursor:pointer}`,
        `.${C.pile}:hover{background:var(--dsw-alias-bg-layer-2)}`,
        `.${C.pile}:focus-visible{outline:var(--dsw-focus-ring-width) solid var(--dsw-alias-state-business-primary);outline-offset:2px}`,
        `.${C.miniTabs}{position:absolute;left:14px;top:-9px;display:flex;gap:4px}`,
        `.${C.miniTabs} i{width:34px;height:8px;border:1px solid color-mix(in srgb,var(--fb-kind) 55%,var(--fb-edge-base));border-bottom:0;border-radius:${LAYOUT.miniRadiusPx}px ${LAYOUT.miniRadiusPx}px 0 0;background:color-mix(in srgb,var(--fb-kind) 22%,var(--fb-card))}`,
        `.${C.count}{color:var(--dsw-alias-label-secondary);font-weight:400}`,
        `.${C.label},.${C.peek}{min-width:0;overflow:hidden;text-overflow:ellipsis;white-space:nowrap}`,
        `.${C.peek}{flex:1;color:var(--dsw-alias-label-tertiary);font:var(--dsw-font-xxs-12)}`,
        `.${C.dot}{flex:none;width:7px;height:7px;border-radius:50%;background:var(--dsw-alias-state-warn-primary)}`,
        `.${C.chevron}{flex:none;display:grid;place-items:center;width:28px;height:28px;color:var(--dsw-alias-label-secondary)}`,
        `.${C.sentLine}{display:flex;align-items:center;gap:8px;min-width:0;height:32px;padding:0 8px;color:var(--dsw-alias-label-secondary);font:var(--dsw-font-xxs-12)}`,
        `.${C.tick}{display:grid;place-items:center;flex:none;width:16px;height:16px;border-radius:50%;background:var(--fb-ok);color:var(--dsw-alias-label-on-color);font-size:10px;font-weight:700}`,
        `.${C.wait}{display:inline-flex;align-items:center;gap:6px;color:var(--dsw-alias-label-tertiary)}`,
        `.${C.wait}::before{content:'';width:6px;height:6px;border-radius:50%;background:currentColor;animation:fb-deck-pulse 1.2s infinite}`,
        '@keyframes fb-deck-pulse{50%{opacity:.25}}',
        // The open dock: the window lies OVER the conversation above DSH's composer (v4 ②, v5 ①).
        `.${C.seat}{position:relative;container-type:inline-size;display:flex;flex-direction:column}`,
        `.${C.sheet}{position:absolute;left:0;right:0;bottom:0;display:flex;flex-direction:column;padding:0 var(--fb-side) 8px;color:var(--dsw-alias-label-primary);font:var(--dsw-font-xs-13)}`,
        `.${C.seat}{--fb-side:${LAYOUT.wide.side}px;--fb-radius:${LAYOUT.cardRadiusPx}px}`,
        // The window's content keeps the composer card's width (DSH's shared width axis), so the card lines up
        // with DSH's composer below it, on any column width.
        `.${C.sheet}>*:not(.${C.viewer}){width:100%;max-width:var(--dsh-composer-card-max-width,100%);margin-inline:auto}`,
        `.${C.seat}[${A.narrow}]{--fb-side:${LAYOUT.narrow.side}px;--fb-img-max:${IMAGE.maxH.narrow}px}`,
        `.${C.option}:focus-visible,.${C.ghostBtn}:focus-visible{outline:var(--dsw-focus-ring-width) solid var(--dsw-alias-state-business-primary);outline-offset:1px}`,
        // The folder stack (v3 ⑥, v4 ①). Back layers take NO z-index, so they paint deepest-first by DOM order.
        `.${C.stack}{position:relative;flex:1 1 auto;display:flex;flex-direction:column;min-height:0}`,
        // THE HIT AREA (the owner's correction of the v9 mockup, 2026-12-10): a layer's box is wider than
        // its tab, so its empty band beside the tab must not catch the pointer (pointer-events:none). Only
        // the card itself, its tab and its body, is hoverable and clickable; the rest of the layer box lets
        // the pointer through to whatever is really drawn there.
        `.${C.layer}{--fb-surf:var(--fb-card);--fb-edge:${KIND_EDGE};display:flex;flex-direction:column;min-height:0;pointer-events:none}`,
        `.${C.layer}>.${C.tab},.${C.layer}>.${C.body}{pointer-events:auto}`,
        `.${C.tab}{position:relative;z-index:1;flex:none;align-self:flex-start;display:flex;align-items:center;gap:8px;max-width:calc(100% - 48px);min-height:30px;margin-bottom:-2px;padding:4px 14px 6px 6px;border:1px solid var(--fb-edge);border-bottom:0;border-radius:${LAYOUT.tabRadiusPx}px ${LAYOUT.tabRadiusPx}px 0 0;background:color-mix(in srgb,var(--fb-kind) 13%,var(--fb-surf));box-shadow:0 -5px 12px -8px var(--fb-lift)}`,
        `.${C.tag}{flex:none;height:20px;padding:0 8px;border-radius:6px;background:var(--fb-kind);color:var(--dsw-alias-bg-base);font-size:10.5px;font-weight:700;line-height:20px;letter-spacing:.04em;text-transform:uppercase}`,
        `.${C.title}{min-width:0;overflow:hidden;text-overflow:ellipsis;white-space:nowrap;color:var(--dsw-alias-label-secondary);font:var(--dsw-font-xs-strong-13)}`,
        `.${C.body}{position:relative;flex:1 1 auto;min-height:0;display:flex;flex-direction:column;border:1px solid var(--fb-edge);border-top:3px solid var(--fb-kind);border-radius:0 var(--fb-radius) var(--fb-radius) var(--fb-radius);background:var(--fb-surf);box-shadow:0 -7px 14px -9px var(--fb-lift)}`,
        `.${C.back}{position:absolute;bottom:0;cursor:pointer}`,
        `.${C.stack}:not([${A.pair}]) .${C.back} .${C.tab}{margin-left:calc(var(--fb-d) * var(--fb-stagger))}`,
        `.${C.stack}[${A.pair}] .${C.tab}{max-width:calc(50% - 5px)}`,
        `.${C.layer}[${A.side}="${LAYOUT.side.right}"]>.${C.tab}{align-self:flex-end}`,
        `.${C.layer}[${A.side}="${LAYOUT.side.right}"]>.${C.body}{border-radius:var(--fb-radius) 0 var(--fb-radius) var(--fb-radius)}`,
        ...backSurfaces,
        // v9 ①: the lifted card moves as ONE piece (tab and body), straight up; `translate` composes with
        // the deck's inline `transform` animations, so a hover never fights a push, drop or float.
        `.${C.back}{translate:0 0;transition:translate var(--fb-hover-ms) var(--fb-ease)}`,
        `.${C.back}[${A.hover}]{translate:0 calc(-1 * var(--fb-hover-lift))}`,
        `.${C.back}[${A.hover}]>.${C.tab}{box-shadow:0 -7px 14px -8px var(--fb-lift)}`,
        `.${C.back}[${A.hover}]>.${C.body}{box-shadow:0 -9px 16px -9px var(--fb-lift)}`,
        `.${C.back}[${A.hover}] .${C.title}{color:var(--dsw-alias-label-primary)}`,
        `.${C.back} .${C.tag}{opacity:.85}`,
        `.${C.front}{position:relative;z-index:20;flex:1 1 auto}`,
        `.${C.stack}:not([${A.pair}]) .${C.front}>.${C.tab}{max-width:calc(100% - 24px)}`,
        `.${C.front}>.${C.tab}{padding:5px 14px 7px 7px}`,
        `.${C.front} .${C.title}{white-space:normal;display:-webkit-box;-webkit-line-clamp:2;-webkit-box-orient:vertical;color:var(--dsw-alias-label-primary);font:var(--dsw-font-s-strong-14)}`,
        `.${C.front}>.${C.body}{box-shadow:${FRONT_LIFT},0 12px 30px -12px var(--fb-lift)}`,
        // v5 ②③: ONE scroll area holds the message and then the answer block. The message's auto margin
        // puts a short card's whole content, every description with the question, together at the bottom
        // (blank top; the owner, 2026-12-11: descriptions split top and bottom read as separate). A long
        // card has no free space, so the margin is 0 and the area scrolls from the top.
        `.${C.scrollWrap}{position:relative;flex:1 1 auto;min-height:0;display:flex;flex-direction:column}`,
        `.${C.scrollWrap}::before,.${C.scrollWrap}::after{content:'';position:absolute;left:1px;right:10px;height:30px;pointer-events:none;background:linear-gradient(to var(--fb-fade-to),transparent,var(--fb-surf));opacity:0;transition:opacity 160ms}`,
        ...fadeRules,
        `.${C.scroll}{flex:1 1 auto;min-height:0;overflow:auto;overscroll-behavior:contain;display:flex;flex-direction:column;scrollbar-width:thin}`,
        `.${C.scroll}>*{flex-shrink:0}`,
        `.${C.message}{margin-top:auto;display:flex;flex-direction:column;gap:10px;padding:12px 16px}`,
        `.${C.meta}{display:flex;align-items:flex-start;gap:8px}`,
        `.${C.chips}{flex:1;display:flex;flex-wrap:wrap;gap:4px 6px}`,
        `.${C.chip}{display:inline-flex;align-items:center;gap:4px;height:20px;padding:0 7px;border-radius:10px;background:var(--dsw-alias-interactive-bg-hover-solid);color:var(--dsw-alias-label-secondary);font:var(--dsw-font-xxs-12)}`,
        `.${C.chip}.${C.shield}{background:color-mix(in srgb,var(--dsw-alias-state-warn-primary) 16%,transparent);color:var(--dsw-alias-state-warn-label);font-weight:600}`,
        // A Project-issued card's issuer chip (Q10): a quiet tint of the same chip, distinct from a task id chip.
        `.${C.chip}.${C.project}{background:color-mix(in srgb,var(--dsw-alias-state-business-primary) 12%,transparent);color:var(--dsw-alias-label-secondary)}`,
        // PS1-WORKER: the same chip as a button (another Project's card opens that Project's session): no native button
        // chrome, a pointer, and the hover and focus marks of the deck's other controls.
        `button.${C.chip}.${C.project}{border:0;font:var(--dsw-font-xxs-12);cursor:pointer}`,
        `button.${C.chip}.${C.project}:hover{background:color-mix(in srgb,var(--dsw-alias-state-business-primary) 22%,transparent);color:var(--dsw-alias-label-primary)}`,
        `button.${C.chip}.${C.project}:focus-visible{outline:var(--dsw-focus-ring-width) solid var(--dsw-alias-state-business-primary);outline-offset:1px}`,
        `.${C.time}{flex:none;margin-inline-start:auto;padding-top:1px;color:var(--dsw-alias-label-tertiary);font:var(--dsw-font-xxs-12);font-variant-numeric:tabular-nums}`,
        `.${C.context},.${C.detail}{margin:0;padding:10px 12px;border-radius:var(--dsw-radius-sm);background:var(--dsw-specific-selector);color:var(--dsw-alias-label-secondary);font:var(--dsw-font-xs-13);overflow-wrap:anywhere}`,
        // v9 ②: an image is never wider than the card nor taller than the cap; its width/height attributes
        // reserve its box before it loads, so nothing jumps when it arrives.
        `.${C.figure}{margin:8px 0;display:flex;flex-direction:column;align-items:flex-start;gap:4px}`,
        `.${C.figure} button{display:block;max-width:100%;padding:0;border:0;background:none;cursor:zoom-in}`,
        `.${C.figure} img{display:block;width:auto;height:auto;max-width:100%;max-height:var(--fb-img-max);border-radius:6px;background:var(--dsw-alias-bg-layer-3);box-shadow:0 0 0 1px var(--dsw-alias-border-l3)}`,
        `.${C.figure} figcaption{color:var(--dsw-alias-label-tertiary);font:var(--dsw-font-xxs-12)}`,
        // The viewer fits the image whole inside the window, keeping its ratio. Its single grid cell is pinned to
        // the viewer's box (minmax(0,1fr)): with an auto track the img's max-height:100% has no definite height
        // to resolve against, so a taller-than-window image overflowed and was cut off.
        `.${C.viewer}{position:absolute;inset:0;z-index:90;display:grid;grid-template:minmax(0,1fr)/minmax(0,1fr);place-items:center;padding:24px;border:0;background:var(--dsw-alias-bg-mask-photo);cursor:zoom-out}`,
        `.${C.viewer} img{display:block;max-width:100%;max-height:100%;border-radius:8px;box-shadow:var(--dsw-shadow-lv3)}`,
        // One shrinkable column: a long unbroken line (a refusal reason, an option) must wrap inside the card,
        // never widen the block past it (dev-2, 2026-12-11: a 501-character reason pushed the options off the
        // card's right edge).
        `.${C.answer}{display:grid;grid-template-columns:minmax(0,1fr);gap:8px;padding:10px 16px;border-top:1px solid color-mix(in srgb,var(--fb-edge) 55%,transparent);background:color-mix(in srgb,var(--fb-kind) 3%,var(--fb-surf));border-radius:0 0 13px 13px}`,
        `.${C.qLine}{display:flex;gap:8px;align-items:baseline}`,
        `.${C.qText}{flex:1;margin:0;white-space:pre-wrap;overflow-wrap:anywhere;font:var(--dsw-font-s-strong-14)}`,
        `.${C.qHint}{flex:none;color:var(--dsw-alias-label-tertiary);font:var(--dsw-font-xxs-12);font-variant-numeric:tabular-nums}`,
        `.${C.options}{display:grid;gap:6px}`,
        `.${C.optSeat}{position:relative;min-width:0}`,
        // An option is two columns: a fixed seat for its selection mark at the button's start, then its text. The marks of
        // every option thus share one left edge (the owner, 2026-12-15: centring mark and text as ONE row put each mark at
        // a different x, a ragged diagonal), and the text is LEFT aligned right after the mark column (the owner, 2026-12-15,
        // "向左对齐"). His earlier "居中" meant VERTICAL centring (上下居中): align-items centres the mark and the text block
        // in the row, for a one-line and a wrapped label alike; nothing centres horizontally (option-centre.test.mjs). --fb-mark is the mark's side, --fb-mark-gap the space beside it.
        `.${C.option}{--fb-mark:16px;--fb-mark-gap:10px;display:grid;grid-template-columns:var(--fb-mark) minmax(0,1fr);column-gap:var(--fb-mark-gap);align-items:center;width:100%;min-height:40px;padding:8px 12px;border:0;border-radius:var(--dsw-radius-sm);background:var(--fb-card);box-shadow:inset 0 0 0 1px var(--dsw-alias-border-l3);text-align:start;color:var(--dsw-alias-label-primary);font:inherit;cursor:pointer;transition:background var(--fb-t),box-shadow var(--fb-t),transform 120ms var(--fb-ease)}`,
        // Hover adds a layer and replaces nothing: the option's own background and border (a picked one's kind colour) stay.
        `.${C.option}{--fb-option-hover:${OPTION_HOVER_LAYER.light}}`,
        `${OPTION_HOVER_LAYER.darkTheme} .${C.option}{--fb-option-hover:${OPTION_HOVER_LAYER.dark}}`,
        `.${C.option}:hover:not(:disabled){background-image:linear-gradient(var(--fb-option-hover),var(--fb-option-hover))}`,
        `.${C.option}:active:not(:disabled){transform:scale(.985)}`,
        `.${C.option}:disabled{cursor:default;opacity:.6}`,
        `.${C.mark}{width:var(--fb-mark);height:var(--fb-mark);border-radius:50%;box-shadow:inset 0 0 0 1.5px var(--dsw-alias-border-l4);transition:box-shadow var(--fb-t),background var(--fb-t)}`,
        `.${C.option}[${A.multi}] .${C.mark}{border-radius:4px}`,
        `.${C.option}[aria-checked=true]{background:color-mix(in srgb,var(--fb-kind) 10%,var(--fb-card));box-shadow:inset 0 0 0 1.5px var(--fb-kind)}`,
        `.${C.option}[aria-checked=true] .${C.mark}{box-shadow:inset 0 0 0 5px var(--fb-kind)}`,
        `.${C.option}[${A.multi}][aria-checked=true] .${C.mark}{background:var(--fb-kind) url("data:image/svg+xml,%3Csvg xmlns='http://www.w3.org/2000/svg' viewBox='0 0 16 16'%3E%3Cpath d='M4 8.5l2.5 2.5L12 5.5' fill='none' stroke='white' stroke-width='2' stroke-linecap='round' stroke-linejoin='round'/%3E%3C/svg%3E");box-shadow:none}`,
        // The label, the approval note and the description all start at the text column's start edge, every line flush
        // left. An unbroken line wraps inside the column rather than widening the row past the card.
        `.${C.optBody}{display:grid;gap:2px;justify-items:start;min-width:0;text-align:start;overflow-wrap:anywhere}`,
        `.${C.optBody} b{font:var(--dsw-font-xs-strong-13)}`,
        `.${C.optBody} span{color:var(--dsw-alias-label-tertiary);font:var(--dsw-font-xxs-12)}`,
        `.${C.option}[aria-checked=true] .${C.optBody} span{color:var(--dsw-alias-label-secondary)}`,
        // An approval's option says at its end edge what it still needs.
        `.${C.optBody}:has(>.${C.optHint}){display:flex;flex-wrap:wrap;align-items:baseline;gap:2px 8px}`,
        `.${C.optHint}{margin-inline-start:auto;color:var(--dsw-alias-label-secondary);font:var(--dsw-font-xxs-12)}`,
        // An approval card: the warning, the request's facts, one argument, the session's reason.
        `.${C.risk}{display:flex;flex-wrap:wrap;align-items:center;gap:4px 8px;padding:9px 12px;border:1px solid color-mix(in srgb,var(--fb-kind) 55%,var(--fb-edge-base));border-inline-start-width:4px;border-radius:var(--dsw-radius-sm);background:color-mix(in srgb,var(--fb-kind) 9%,var(--fb-surf));color:var(--fb-kind);font:var(--dsw-font-s-strong-14);overflow-wrap:anywhere}`,
        `.${C.risk} svg{flex:none}`,
        `.${C.risk} b{padding-inline-end:8px;border-inline-end:1px solid color-mix(in srgb,var(--fb-kind) 45%,transparent)}`,
        `.${C.facts}{display:grid;grid-template-columns:minmax(0,1fr);gap:9px;overflow-wrap:anywhere}`,
        `.${C.ids},.${C.fact},.${C.reason}{color:var(--dsw-alias-label-secondary);font:var(--dsw-font-xxs-12)}`,
        `.${C.ids}{display:flex;flex-wrap:wrap;gap:4px 16px}`,
        `.${C.ids} b{margin-inline-start:5px;color:var(--dsw-alias-label-primary);font-weight:500}`,
        `.${C.fact}{display:flex;align-items:baseline;gap:10px}`,
        `.${C.fact}>span{flex:none;min-width:60px;max-width:50%}`,
        `.${C.fact} code,.${C.call}{color:var(--dsw-alias-label-primary);font:13px/1.6 var(--ds-font-family-code,monospace);white-space:pre-wrap;overflow-wrap:anywhere;direction:ltr}`,
        // The characters in the order the shell reads them: right-to-left letters must not swap a command's words.
        // A session's title is prose and keeps its own direction.
        `.${C.fact} code bdi,.${C.call} bdi,.${C.ids}>:first-child bdi{direction:ltr;unicode-bidi:isolate-override}`,
        `.${C.fact} code{min-width:0}`,
        `.${C.call}{margin:5px 0 0;padding:9px 12px;border:1px solid var(--dsw-alias-border-l3);border-radius:var(--dsw-radius-sm);background:var(--dsw-specific-selector)}`,
        `.${C.danger}{background:color-mix(in srgb,var(--fb-kind) 14%,transparent);color:var(--fb-kind);font-weight:700;text-decoration:underline;text-underline-offset:3px}`,
        `.${C.masked},.${C.code}{padding:1px 4px;border-radius:4px;background:color-mix(in srgb,var(--dsw-alias-state-warn-primary) 18%,transparent);color:var(--dsw-alias-state-warn-label);font-weight:600}`,
        `.${C.code}{font-size:11px}`,
        `.${C.reason}{padding-inline-start:10px;border-inline-start:3px solid var(--dsw-alias-border-l3)}`,
        // Two lines at most; more scrolls inside, so a session's words never push the facts away.
        `.${C.reason}>div{margin-top:3px;max-height:3em;overflow:auto;color:var(--dsw-alias-label-primary);font-size:13px;line-height:1.5}`,
        `.${C.link}{justify-self:start;padding:4px 0;border:0;background:none;color:var(--dsw-alias-state-business-primary);font:var(--dsw-font-xs-strong-13);cursor:pointer}`,
        `.${C.link}:focus-visible{outline:var(--dsw-focus-ring-width) solid var(--dsw-alias-state-business-primary);outline-offset:2px}`,
        `.${C.confirm}{display:flex;align-items:center;gap:8px;min-height:32px;cursor:pointer}`,
        `.${C.confirm} input{width:16px;height:16px;margin:0;accent-color:var(--fb-kind)}`,
        // DSH's Send while it would reject (client.asks-deck.js useSendLabel): its icon gives way to the words.
        `${ASKS_UI.composer.card} [${ASKS_UI.hook.rejects}]{width:auto;min-width:max-content;padding:8px 18px;border-radius:999px}`,
        `[${ASKS_UI.hook.rejects}]>*{display:none}`,
        `[${ASKS_UI.hook.rejects}]::after{content:attr(${ASKS_UI.hook.rejects});font:var(--dsw-font-xs-strong-13);white-space:nowrap}`,
        `.${C.warn}{margin:6px 0 0;overflow-wrap:anywhere;color:var(--dsw-alias-state-warn-primary);font:var(--dsw-font-xxs-12)}`,
        // Skip sits at the block's end edge.
        `.${C.foot}{position:relative;display:flex;align-items:center;justify-content:flex-end;gap:8px;min-height:26px}`,
        // The pick tooltip (the owner, 2026-12-11): above its option's end edge, fading in and out over the SAME
        // duration (MOTION.tip.fadeMs serves both), the fade-out starting after the hold; it never takes the pointer.
        `.${C.tip}{position:absolute;right:8px;bottom:calc(100% + 4px);z-index:3;max-width:calc(100% - 16px);padding:4px 8px;border-radius:var(--dsw-radius-sm);background:var(--dsw-alias-label-primary);box-shadow:var(--dsw-shadow-lv2);color:var(--dsw-alias-bg-base);font:var(--dsw-font-xxs-12);pointer-events:none;animation:fb-deck-tip-in ${MOTION.tip.fadeMs}ms var(--fb-ease) both,fb-deck-tip-out ${MOTION.tip.fadeMs}ms var(--fb-ease) ${MOTION.tip.outAtMs}ms forwards}`,
        '@keyframes fb-deck-tip-in{from{opacity:0}to{opacity:1}}',
        '@keyframes fb-deck-tip-out{from{opacity:1}to{opacity:0}}',
        `.${C.ghostBtn}{height:26px;padding:0 12px;border:0;border-radius:var(--dsw-radius-sm);background:none;color:var(--dsw-alias-label-secondary);font:var(--dsw-font-xs-13);font-weight:500;cursor:pointer}`,
        `.${C.ghostBtn}:hover:not(:disabled){background:var(--dsw-alias-interactive-bg-hover)}`,
        // Exit copies (drops): never part of the deck, never hit.
        `.${C.ghost}{pointer-events:none}`,
        `.${C.ghosts}{position:absolute;inset:0;pointer-events:none}`,
        // The answered front card's border flashes soft green while it slides down (motion.flash drives its colour;
        // the owner, 2026-12-11). An outline ring, so it adds to whatever shadow the element has.
        `.${C.flash}{outline:3px solid transparent;outline-offset:0}`,
        `.${C.front}>.${C.body}{--fb-flash:var(--fb-ok)}`,
        // Keep the actual pile in flow: removing it would shift a vertically centred composer by half its height.
        // Keep the sleeve above the backs, but below the pile text and front card. Negative ranks put
        // visible tabs behind the transparent sheet for hit testing. Isolate these ranks from DSH's docks.
        `.${C.seat}{isolation:isolate}`,
        `[data-slot="${ASKS_UI.dock.slot}"]>.${C.seat}~*,[data-slot="${ASKS_UI.dock.slot}"]:has(>.${C.seat})~[data-slot]>*{z-index:0}`,
        `.${C.origin}{display:grid;position:relative;z-index:2;opacity:var(--fb-pile-text,0);pointer-events:none}`,
        `.${C.origin} .${C.pile}{border-color:transparent;box-shadow:none;background:none}`,
        `.${C.origin} .${C.miniTabs} i:first-child{visibility:hidden}`,
        `.${C.sheet}[${A.under}]{padding-bottom:0}`,
        `.${C.sheet}[${A.under}]>.${C.stack}{max-width:none;margin-inline:0;align-self:flex-start}`,
        `.${C.under}{position:absolute;top:100%;overflow:visible;z-index:1;pointer-events:none;fill:var(--fb-card);stroke:color-mix(in srgb,${KIND_EDGE} calc(var(--fb-morph)*100%),var(--fb-edge-base));stroke-width:${LAYOUT.edgePx}px;stroke-linejoin:round}`,
        `.${C.sheet}[${ASKS_UI.hook.opening}] .${C.back}{translate:0 var(--fb-backs);clip-path:inset(0 max(0px,var(--fb-side-clip) - var(--fb-inset)) var(--fb-back-clip) round 0 0 var(--fb-corner) var(--fb-corner));transition:none}`,
        `${LIVE_FRONT}{translate:0 var(--fb-rise)}`,
        `${LIVE_FRONT}>.${C.tab}{border-color:transparent;box-shadow:none;opacity:var(--fb-tab-text);background-clip:padding-box}`,
        `${LIVE_FRONT}>.${C.body}{border-inline-color:transparent;border-bottom:0;border-radius:0 var(--fb-radius) 0 0;background:none;box-shadow:none;opacity:var(--fb-content)}`,
        `${LIVE_FRONT} .${C.answer}{border-radius:0}`,
        // Only the contents move through the seat, never the sheet or SVG (which would add scroll overflow).
        `.${C.sheet}[${ASKS_UI.hook.opening}]{overflow-y:clip}`,
        `.${C.sheet}[${ASKS_UI.hook.opening}] .${C.front}{pointer-events:none;clip-path:inset(0 var(--fb-side-clip) var(--fb-bottom-clip) round 0 0 var(--fb-corner) var(--fb-corner))}`,
        // Let the painted Sleeve shield only the parts it actually covers. Back tabs and bodies
        // keep native rounded, translated and clipped hit regions throughout the motion.
        `.${C.seat}:has(>.${C.sheet}[${ASKS_UI.hook.opening}])>.${C.under}>path{pointer-events:visiblePainted}`,
        `.${C.sheet}[${ASKS_UI.hook.opening}] .${C.front}>*{pointer-events:none}`,
        `@media (prefers-reduced-motion:reduce){.${C.seat} *,.${C.pile} *{transition-duration:0ms !important;animation:none !important}}`,
      ].join('')
      return { DECK_CSS: C, DECK_ATTR: A, deckCss: css }
    }
    return { part }
  },
})
