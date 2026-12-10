/**
 * The ask deck's look (design v3–v9, mockup-v9.html's CSS on DSH's tokens): the closed pile line, the
 * answer window (sheet), the folder-tab stack, the front card, the composer copy (DSH's InputBar
 * values 1:1, dsh-client-ui-conversation InputBar.module.css), the image viewer and the narrow
 * layout. A part of client.asks.js; `DECK_CSS` are the class names, `deckCss` the sheet.
 */
window.__ModuleLoader__.load({
  id: 'fishball-ui',
  chunk: 'client.asks-style.js',
  factory() {
    function part({ ASKS_UI, LAYOUT, HOVER, IMAGE }) {
      const C = Object.freeze({
        id: 'fishball-asks-style', pile: 'fb-deck-pile', miniTabs: 'fb-deck-mini-tabs', dot: 'fb-deck-dot', count: 'fb-deck-count',
        peek: 'fb-deck-peek', done: 'fb-deck-done', chevron: 'fb-deck-chevron', sentLine: 'fb-deck-sent', tick: 'fb-deck-tick', wait: 'fb-deck-wait',
        seat: 'fb-deck-seat', sheet: 'fb-deck-sheet', head: 'fb-deck-head', hello: 'fb-deck-hello', gap: 'fb-deck-gap', early: 'fb-deck-early',
        earlyN: 'fb-deck-early-n', earlyLong: 'fb-deck-early-long', earlyShort: 'fb-deck-early-short', nav: 'fb-deck-nav', icon: 'fb-deck-icon',
        refusal: 'fb-deck-refusal', stack: 'fb-deck-stack', layer: 'fb-deck-layer', back: 'fb-deck-back', front: 'fb-deck-front',
        tab: 'fb-deck-tab', tag: 'fb-deck-tag', title: 'fb-deck-title', ok: 'fb-deck-ok', body: 'fb-deck-body', scrollWrap: 'fb-deck-scrollwrap',
        scroll: 'fb-deck-scroll', message: 'fb-deck-message', meta: 'fb-deck-meta', chips: 'fb-deck-chips', chip: 'fb-deck-chip',
        shield: 'fb-deck-shield', time: 'fb-deck-time', context: 'fb-deck-context', figure: 'fb-deck-figure', detail: 'fb-deck-detail',
        answer: 'fb-deck-answer', qLine: 'fb-deck-q-line', qText: 'fb-deck-q-text', qHint: 'fb-deck-q-hint', options: 'fb-deck-options',
        option: 'fb-deck-option', mark: 'fb-deck-mark', optBody: 'fb-deck-opt-body', approves: 'fb-deck-approves', foot: 'fb-deck-foot',
        state: 'fb-deck-state', pickWarning: 'fb-deck-pick-warning', ghostBtn: 'fb-deck-ghost-btn', ghost: 'fb-deck-ghost', flung: 'fb-deck-flung', stamp: 'fb-deck-stamp',
        ghosts: 'fb-deck-ghosts', flings: 'fb-deck-flings', viewer: 'fb-deck-viewer',
        cmpRoot: 'fb-cmp-root', cmpCard: 'fb-cmp-card', cmpScroll: 'fb-cmp-scroll', cmpInput: 'fb-cmp-input',
        cmpRow: 'fb-cmp-row', cmpPrimary: 'fb-cmp-primary', cmpFlash: 'fb-cmp-flash', cmpDock: 'fb-cmp-dock',
      })
      // Attributes the CSS reads (state, not styling): the window's layout and the stack's pairing,
      // a card's side and depth, the lifted card (v9 ①), a picked option, a stale/locked deck.
      const A = Object.freeze({
        narrow: 'data-fishball-deck-narrow', pair: 'data-fishball-deck-pair', side: 'data-fishball-deck-side', depth: 'data-fishball-deck-depth',
        kind: 'data-fishball-deck-kind', hover: 'data-fishball-deck-hover', more: 'data-fishball-deck-more', picked: 'data-fishball-deck-picked',
        multi: 'data-fishball-deck-multi', ok: 'data-fishball-deck-ok', skip: 'data-fishball-deck-skip', arrived: 'data-fishball-deck-arrived',
      })
      const kindRules = Object.entries(ASKS_UI.kindInk).map(([kind, ink]) => `[${A.kind}="${kind}"]{--fb-kind:var(${ink})}`)
      const backSurfaces = LAYOUT.backSurfacePercent.map((share, index) => `.${C.back}[${A.depth}="${index + 1}"]{--fb-surf:color-mix(in srgb,var(--fb-card) ${share}%,var(--fb-sheet))}`)
      const css = [
        // Surfaces (v3 ①): the window one step off the page, cards one step lighter than the window, and
        // an edge that differs from both, mixed from DSH's own tokens so both themes follow.
        `.${C.seat},.${C.pile}{--fb-sheet:color-mix(in srgb,var(--dsw-alias-bg-base) 94%,var(--dsw-alias-label-primary));--fb-card:var(--dsw-specific-input-major);--fb-edge-base:color-mix(in srgb,var(--dsw-alias-bg-base) 80%,var(--dsw-alias-label-primary));--fb-lift:var(--dsw-alias-bg-mask-1);--fb-ease:cubic-bezier(.2,0,0,1);--fb-t:180ms;--fb-ok:var(--dsw-alias-state-success-primary);--fb-hover-lift:${HOVER.lift}px;--fb-hover-ms:${HOVER.ms}ms;--fb-img-max:${IMAGE.maxH.wide}px}`,
        `.${C.seat} *,.${C.seat} *::before,.${C.seat} *::after,.${C.pile} *{box-sizing:border-box}`,
        ...kindRules,
        // The closed pile: one line above the composer, little folder tabs peeking above it.
        `.${C.pile}{position:relative;display:flex;align-items:center;gap:8px;width:100%;height:40px;margin:9px 0 0;padding:0 6px 0 8px;border:1px solid var(--fb-edge-base);border-radius:12px;background:var(--fb-card);box-shadow:var(--dsw-shadow-lv2);color:var(--dsw-alias-label-primary);font:var(--dsw-font-xs-strong-13);text-align:start;cursor:pointer}`,
        `.${C.pile}:hover{background:var(--dsw-alias-bg-layer-2)}`,
        `.${C.pile}:focus-visible{outline:var(--dsw-focus-ring-width) solid var(--dsw-alias-state-business-primary);outline-offset:2px}`,
        `.${C.miniTabs}{position:absolute;left:14px;top:-9px;display:flex;gap:4px}`,
        `.${C.miniTabs} i{width:34px;height:8px;border:1px solid color-mix(in srgb,var(--fb-kind) 55%,var(--fb-edge-base));border-bottom:0;border-radius:5px 5px 0 0;background:color-mix(in srgb,var(--fb-kind) 22%,var(--fb-card))}`,
        `.${C.count}{color:var(--dsw-alias-label-secondary);font-weight:400}`,
        `.${C.peek}{flex:1;min-width:0;overflow:hidden;text-overflow:ellipsis;white-space:nowrap;color:var(--dsw-alias-label-tertiary);font:var(--dsw-font-xxs-12)}`,
        `.${C.done}{flex:none;color:var(--fb-ok);font:var(--dsw-font-xxs-12);font-weight:500}`,
        `.${C.dot}{flex:none;width:7px;height:7px;border-radius:50%;background:var(--dsw-alias-state-warn-primary)}`,
        `.${C.chevron}{flex:none;display:grid;place-items:center;width:28px;height:28px;color:var(--dsw-alias-label-secondary)}`,
        `.${C.sentLine}{display:flex;align-items:center;gap:8px;min-width:0;height:32px;padding:0 8px;color:var(--dsw-alias-label-secondary);font:var(--dsw-font-xxs-12)}`,
        `.${C.tick}{display:grid;place-items:center;flex:none;width:16px;height:16px;border-radius:50%;background:var(--fb-ok);color:var(--dsw-alias-label-on-color);font-size:10px;font-weight:700}`,
        `.${C.wait}{display:inline-flex;align-items:center;gap:6px;color:var(--dsw-alias-label-tertiary)}`,
        `.${C.wait}::before{content:'';width:6px;height:6px;border-radius:50%;background:currentColor;animation:fb-deck-pulse 1.2s infinite}`,
        '@keyframes fb-deck-pulse{50%{opacity:.25}}',
        // The seat: the composer copy, with the window lying OVER the conversation above it (v4 ②, v5 ①).
        `.${C.seat}{position:relative;container-type:inline-size;display:flex;flex-direction:column}`,
        `.${C.sheet}{position:absolute;left:0;right:0;bottom:100%;z-index:1;display:flex;flex-direction:column;padding:0 var(--fb-side) 8px;background:var(--fb-sheet);box-shadow:0 -.5px 0 var(--dsw-alias-border-l2),0 -10px 24px -14px var(--fb-lift);color:var(--dsw-alias-label-primary);font:var(--dsw-font-xs-13)}`,
        `.${C.seat}{--fb-side:${LAYOUT.wide.side}px}`,
        // The window's content keeps the composer card's width (DSH's shared width axis), so the card and the
        // composer copy under it line up as in the design's frame, on any column width.
        `.${C.sheet}>*:not(.${C.viewer}){width:100%;max-width:var(--dsh-composer-card-max-width,100%);margin-inline:auto}`,
        `.${C.seat}[${A.narrow}]{--fb-side:${LAYOUT.narrow.side}px;--fb-img-max:${IMAGE.maxH.narrow}px}`,
        `.${C.head}{flex:none;display:flex;align-items:center;gap:8px;height:44px;padding:0 2px 0 6px;font:var(--dsw-font-xs-strong-13)}`,
        `.${C.hello}{display:inline-flex;align-items:center;gap:8px;min-width:0;overflow:hidden;text-overflow:ellipsis;white-space:nowrap}`,
        `.${C.hello}::before{content:'';flex:none;width:8px;height:8px;border-radius:50%;background:var(--dsw-alias-state-business-primary);box-shadow:0 0 0 3px color-mix(in srgb,var(--dsw-alias-state-business-primary) 22%,transparent);animation:fb-deck-breathe 2.4s ease-in-out infinite}`,
        '@keyframes fb-deck-breathe{50%{box-shadow:0 0 0 6px transparent}}',
        `.${C.gap}{flex:1}`,
        `.${C.early}{flex:none;display:inline-flex;align-items:center;gap:6px;height:28px;padding:0 12px;border:0;border-radius:999px;background:var(--fb-card);box-shadow:0 0 0 1px var(--fb-edge-base);color:var(--dsw-alias-label-primary);font:var(--dsw-font-xxs-12);font-weight:600;white-space:nowrap;cursor:pointer}`,
        `.${C.early}:hover:not(:disabled){background:var(--dsw-alias-interactive-bg-hover-solid)}`,
        `.${C.early}:disabled{opacity:.5;cursor:default}`,
        `.${C.earlyN}{display:grid;place-items:center;min-width:16px;height:16px;padding:0 4px;border-radius:8px;background:var(--fb-ok);color:var(--dsw-alias-label-on-color);font-size:11px}`,
        `.${C.earlyShort}{display:none}`,
        `.${C.seat}[${A.narrow}] .${C.earlyLong}{display:none}`,
        `.${C.seat}[${A.narrow}] .${C.earlyShort}{display:inline}`,
        // A fixed-width count: ‹ › never shift as it changes (v4 ④).
        `.${C.nav}{display:inline-flex;align-items:center;gap:2px;color:var(--dsw-alias-label-secondary);font:var(--dsw-font-xxs-12);font-weight:500;font-variant-numeric:tabular-nums;white-space:nowrap}`,
        `.${C.nav} .${C.count}{display:inline-block;min-width:46px;text-align:center;color:inherit}`,
        `.${C.icon}{flex:none;display:grid;place-items:center;width:28px;height:28px;padding:0;border:0;border-radius:var(--dsw-radius-sm);background:none;color:var(--dsw-alias-label-secondary);cursor:pointer}`,
        `.${C.icon}:hover:not(:disabled){background:var(--dsw-alias-interactive-bg-hover);color:var(--dsw-alias-label-primary)}`,
        `.${C.icon}:disabled{opacity:.35;cursor:default}`,
        `.${C.icon}:focus-visible,.${C.early}:focus-visible,.${C.option}:focus-visible,.${C.ghostBtn}:focus-visible{outline:var(--dsw-focus-ring-width) solid var(--dsw-alias-state-business-primary);outline-offset:1px}`,
        `.${C.refusal}{margin:0 6px 6px;color:var(--dsw-alias-state-error-primary);font:var(--dsw-font-xxs-12)}`,
        // The folder stack (v3 ⑥, v4 ①). Back layers take NO z-index, so they paint deepest-first by DOM order.
        `.${C.stack}{position:relative;flex:1 1 auto;display:flex;flex-direction:column;min-height:0}`,
        // THE HIT AREA (the owner's correction of the v9 mockup, 2026-12-10): a layer's box is wider than
        // its tab, so its empty band beside the tab must not catch the pointer (pointer-events:none). Only
        // the card itself, its tab and its body, is hoverable and clickable; the rest of the layer box lets
        // the pointer through to whatever is really drawn there.
        `.${C.layer}{--fb-surf:var(--fb-card);--fb-edge:color-mix(in srgb,var(--fb-kind) 42%,var(--fb-edge-base));display:flex;flex-direction:column;min-height:0;pointer-events:none}`,
        `.${C.layer}>.${C.tab},.${C.layer}>.${C.body}{pointer-events:auto}`,
        `.${C.tab}{position:relative;z-index:1;flex:none;align-self:flex-start;display:flex;align-items:center;gap:8px;max-width:calc(100% - 48px);min-height:30px;margin-bottom:-2px;padding:4px 14px 6px 6px;border:1px solid var(--fb-edge);border-bottom:0;border-radius:11px 11px 0 0;background:color-mix(in srgb,var(--fb-kind) 13%,var(--fb-surf));box-shadow:0 -5px 12px -8px var(--fb-lift)}`,
        `.${C.tag}{flex:none;height:20px;padding:0 8px;border-radius:6px;background:var(--fb-kind);color:var(--dsw-alias-bg-base);font-size:10.5px;font-weight:700;line-height:20px;letter-spacing:.04em;text-transform:uppercase}`,
        `.${C.title}{min-width:0;overflow:hidden;text-overflow:ellipsis;white-space:nowrap;color:var(--dsw-alias-label-secondary);font:var(--dsw-font-xs-strong-13)}`,
        `.${C.ok}{flex:none;color:var(--fb-ok);font-weight:600}`,
        `.${C.body}{position:relative;flex:1 1 auto;min-height:0;display:flex;flex-direction:column;border:1px solid var(--fb-edge);border-top:3px solid var(--fb-kind);border-radius:0 14px 14px 14px;background:var(--fb-surf);box-shadow:0 -7px 14px -9px var(--fb-lift)}`,
        `.${C.back}{position:absolute;bottom:0;cursor:pointer}`,
        `.${C.stack}:not([${A.pair}]) .${C.back} .${C.tab}{margin-left:calc(var(--fb-d) * var(--fb-stagger))}`,
        `.${C.stack}[${A.pair}] .${C.tab}{max-width:calc(50% - 5px)}`,
        `.${C.layer}[${A.side}="${LAYOUT.side.right}"]>.${C.tab}{align-self:flex-end}`,
        `.${C.layer}[${A.side}="${LAYOUT.side.right}"]>.${C.body}{border-radius:14px 0 14px 14px}`,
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
        `.${C.front}>.${C.body}{box-shadow:0 -8px 16px -10px var(--fb-lift),0 12px 30px -12px var(--fb-lift)}`,
        // v5 ②③: ONE scroll area holds the message and then the answer block. The message's auto margin
        // puts a short card's whole content, every description with the question, together at the bottom
        // (blank top; the owner, 2026-12-11: descriptions split top and bottom read as separate). A long
        // card has no free space, so the margin is 0 and the area scrolls from the top.
        `.${C.scrollWrap}{position:relative;flex:1 1 auto;min-height:0;display:flex;flex-direction:column}`,
        `.${C.scrollWrap}::after{content:'';position:absolute;left:1px;right:10px;bottom:0;height:30px;pointer-events:none;background:linear-gradient(transparent,var(--fb-surf));opacity:0;transition:opacity 160ms}`,
        `.${C.scrollWrap}[${A.more}]::after{opacity:1}`,
        `.${C.scroll}{flex:1 1 auto;min-height:0;overflow:auto;overscroll-behavior:contain;display:flex;flex-direction:column;scrollbar-width:thin}`,
        `.${C.scroll}>*{flex-shrink:0}`,
        `.${C.message}{margin-top:auto;display:flex;flex-direction:column;gap:10px;padding:12px 16px}`,
        `.${C.meta}{display:flex;align-items:flex-start;gap:8px}`,
        `.${C.chips}{flex:1;display:flex;flex-wrap:wrap;gap:4px 6px}`,
        `.${C.chip}{display:inline-flex;align-items:center;gap:4px;height:20px;padding:0 7px;border-radius:10px;background:var(--dsw-alias-interactive-bg-hover-solid);color:var(--dsw-alias-label-secondary);font:var(--dsw-font-xxs-12)}`,
        `.${C.chip}.${C.shield}{background:color-mix(in srgb,var(--dsw-alias-state-warn-primary) 16%,transparent);color:var(--dsw-alias-state-warn-label);font-weight:600}`,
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
        `.${C.answer}{display:grid;gap:8px;padding:10px 16px;border-top:1px solid color-mix(in srgb,var(--fb-edge) 55%,transparent);background:color-mix(in srgb,var(--fb-kind) 3%,var(--fb-surf));border-radius:0 0 13px 13px}`,
        `.${C.qLine}{display:flex;gap:8px;align-items:baseline}`,
        `.${C.qText}{flex:1;margin:0;white-space:pre-wrap;overflow-wrap:anywhere;font:var(--dsw-font-s-strong-14)}`,
        `.${C.qHint}{flex:none;color:var(--dsw-alias-label-tertiary);font:var(--dsw-font-xxs-12);font-variant-numeric:tabular-nums}`,
        `.${C.options}{display:grid;gap:6px}`,
        `.${C.option}{display:flex;gap:10px;align-items:flex-start;width:100%;min-height:40px;padding:8px 12px;border:0;border-radius:var(--dsw-radius-sm);background:var(--fb-card);box-shadow:inset 0 0 0 1px var(--dsw-alias-border-l3);text-align:start;color:var(--dsw-alias-label-primary);font:inherit;cursor:pointer;transition:background var(--fb-t),box-shadow var(--fb-t),transform 120ms var(--fb-ease)}`,
        `.${C.option}:hover:not(:disabled){background:var(--dsw-alias-interactive-bg-hover-solid);box-shadow:inset 0 0 0 1px var(--dsw-alias-border-l4)}`,
        `.${C.option}:active:not(:disabled){transform:scale(.985)}`,
        `.${C.option}:disabled{cursor:default;opacity:.6}`,
        `.${C.mark}{flex:none;width:16px;height:16px;margin-top:1px;border-radius:50%;box-shadow:inset 0 0 0 1.5px var(--dsw-alias-border-l4);transition:box-shadow var(--fb-t),background var(--fb-t)}`,
        `.${C.option}[${A.multi}] .${C.mark}{border-radius:4px}`,
        `.${C.option}[aria-checked=true]{background:color-mix(in srgb,var(--fb-kind) 10%,var(--fb-card));box-shadow:inset 0 0 0 1.5px var(--fb-kind)}`,
        `.${C.option}[aria-checked=true] .${C.mark}{box-shadow:inset 0 0 0 5px var(--fb-kind)}`,
        `.${C.option}[${A.multi}][aria-checked=true] .${C.mark}{background:var(--fb-kind) url("data:image/svg+xml,%3Csvg xmlns='http://www.w3.org/2000/svg' viewBox='0 0 16 16'%3E%3Cpath d='M4 8.5l2.5 2.5L12 5.5' fill='none' stroke='white' stroke-width='2' stroke-linecap='round' stroke-linejoin='round'/%3E%3C/svg%3E");box-shadow:none}`,
        `.${C.optBody}{display:grid;gap:2px;min-width:0}`,
        `.${C.optBody} b{font:var(--dsw-font-xs-strong-13)}`,
        `.${C.optBody} span{color:var(--dsw-alias-label-tertiary);font:var(--dsw-font-xxs-12)}`,
        `.${C.option}[aria-checked=true] .${C.optBody} span{color:var(--dsw-alias-label-secondary)}`,
        `.${C.optBody} .${C.approves}{display:inline-flex;align-items:center;gap:4px;color:var(--dsw-alias-state-warn-label);font-weight:600}`,
        // The bottom row is always present, so it keeps one height and Skip stays in one place (v4 ④).
        `.${C.pickWarning}{margin:6px 0 0;color:var(--dsw-alias-state-warn-primary);font:var(--dsw-font-xxs-12)}`,
        `.${C.foot}{display:flex;align-items:center;gap:8px;min-height:26px}`,
        `.${C.state}{flex:1;min-width:0;overflow:hidden;text-overflow:ellipsis;white-space:nowrap;color:var(--dsw-alias-label-tertiary);font:var(--dsw-font-xxs-12)}`,
        `.${C.state}[${A.ok}]{color:var(--fb-ok)}`,
        `.${C.ghostBtn}{height:26px;padding:0 12px;border:0;border-radius:var(--dsw-radius-sm);background:none;color:var(--dsw-alias-label-secondary);font:var(--dsw-font-xs-13);font-weight:500;cursor:pointer}`,
        `.${C.ghostBtn}:hover:not(:disabled){background:var(--dsw-alias-interactive-bg-hover)}`,
        // Exit copies (fling, drop): never part of the deck, never hit.
        `.${C.ghost}{pointer-events:none}`,
        `.${C.ghosts}{position:absolute;inset:0;pointer-events:none}`,
        `.${C.flings}{position:absolute;inset:0 0 auto;height:0;z-index:60;pointer-events:none}`,
        `.${C.flung}{transform-origin:50% 60%}`,
        `.${C.flung} .${C.body}{box-shadow:0 24px 48px -12px var(--fb-lift)}`,
        `.${C.stamp}{position:absolute;left:50%;top:38%;z-index:3;padding:6px 16px;border:3px solid var(--fb-ok);border-radius:10px;color:var(--fb-ok);background:color-mix(in srgb,var(--fb-ok) 12%,var(--fb-card));font-size:18px;font-weight:800;line-height:22px;letter-spacing:.08em;text-transform:uppercase;transform:translate(-50%,-50%) rotate(-10deg);box-shadow:0 6px 18px -6px var(--fb-lift)}`,
        `.${C.stamp}[${A.skip}]{border-color:var(--dsw-alias-label-tertiary);color:var(--dsw-alias-label-secondary);background:var(--dsw-alias-bg-layer-2)}`,
        // The composer copy: DSH's InputBar (InputBar.module.css), values 1:1, on the window's colour.
        `.${C.cmpRoot}{position:relative;z-index:2;display:flex;flex-direction:column;align-items:center;padding:0 var(--dsh-composer-side-clearance) 4px;background:var(--fb-sheet)}`,
        `.${C.cmpCard}{box-sizing:border-box;position:relative;display:flex;flex-direction:column;gap:12px;width:100%;max-width:var(--dsh-composer-card-max-width);padding-top:8px;border:0;--dsw-elevation-stroke-color:var(--dsw-alias-border-l2);border-radius:var(--dsw-radius-panel);background:var(--dsw-specific-input-major);box-shadow:var(--dsw-elevation-soft);font-size:var(--dsh-content-font-size,14px);line-height:calc(24px + var(--dsh-content-font-delta,0px))}`,
        '@media (pointer:coarse){.' + C.cmpCard + '{font-size:max(16px,var(--dsh-content-font-size,14px))}}',
        `.${C.cmpScroll}{max-height:var(--dsh-composer-text-max-height,336px);overflow-y:auto;margin-right:4px}`,
        `.${C.cmpInput}{display:block;box-sizing:border-box;width:100%;min-height:36px;margin:0;padding:4px 8px 0 14px;border:0;outline:none;resize:none;overflow:hidden;background:none;font-family:var(--dsw-font-family);font-size:inherit;line-height:inherit;white-space:pre-wrap;word-break:break-word;overflow-wrap:anywhere;color:var(--dsw-alias-label-primary);caret-color:var(--dsw-alias-state-business-primary)}`,
        // UI-FIX-F (kept): DSH's caption ink is under 4.5:1 on the input fill, so the copy's hint uses the
        // secondary label, as the old answer boxes did; typed text stays primary, so it still reads as a hint.
        `.${C.cmpInput}::placeholder{color:var(--dsw-alias-label-secondary);opacity:1}`,
        `.${C.cmpInput}:disabled{color:var(--dsw-alias-label-tertiary);cursor:not-allowed}`,
        `.${C.cmpRow}{display:flex;align-items:center;justify-content:flex-end;gap:12px;padding:2px 8px 6px;min-width:0}`,
        `.${C.cmpPrimary}{display:grid;place-items:center;flex:none;width:34px;height:34px;border:none;border-radius:999px;background:var(--dsw-alias-button-info-fill);color:var(--dsw-alias-label-on-color);cursor:pointer;transition:background-color 100ms ease;transform:translateY(-2px)}`,
        `.${C.cmpPrimary}:hover:not(:disabled){background:var(--dsw-alias-button-info-hover)}`,
        `.${C.cmpPrimary}:disabled{opacity:.4;cursor:default}`,
        `.${C.cmpDock}{min-height:22px;padding-top:4px}`,
        // A pick flashes the copy's edge in the question's kind colour: the option went INTO the composer.
        `.${C.cmpCard}.${C.cmpFlash}{animation:fb-cmp-flash 520ms var(--fb-ease)}`,
        '@keyframes fb-cmp-flash{25%{box-shadow:var(--dsw-elevation-soft),0 0 0 3px color-mix(in srgb,var(--fb-kind) 45%,transparent)}}',
        `@media (prefers-reduced-motion:reduce){.${C.seat} *,.${C.pile} *{transition-duration:0ms !important;animation:none !important}}`,
      ].join('')
      return { DECK_CSS: C, DECK_ATTR: A, deckCss: css }
    }
    return { part }
  },
})
