/**
 * Fishball's logo in DSH's sidebar brand row (LOGO-BUTTON): the V1 mechanism, on V3's page.
 *
 * V1 filled DSH's `sidebar.brand.mark` / `sidebar.brand.name` slots at priority -1 and took over
 * the enclosing shell button's click; DSH's shell still owns that button (its New Session handler
 * and its `aria-label`), so the click is captured before the shell's and the label is written back
 * after each shell re-render (the reason V1 added its MutationObserver, 524aa33a). The difference
 * from V1 is only the state source and the page: this is Fishball's page in the hosted child, where
 * fishball-page hides New Session and this logo is the way back to the one manager session.
 *
 * State (no new server state):
 * - the page stream's `strip` topic (fishball-ui's status view, kit `topicStream`): core on/off and
 *   main's latest drawing (a candidate icon);
 * - core's settings form (`configForms`): the main session's chosen icon and theme colour
 *   (MAIN_APPEARANCE, docs/design/main-session-appearance), followed live;
 * - its `asks` topic (core's cards): the one manager session id and the open cards;
 *   both on the page's one connection, which the sidebar targets and the ask dock read too;
 * - `ctx.sessions.list`: the manager's live `running` flag (working or idle).
 * A lost asks stream, core off, or no manager session yet is offline (the strip only carries
 * presentation, so its own health does not claim a disconnection). An open card is "needs
 * attention": the V1 count pill, 99+. Working is what animates: the icon wags. The mark is the
 * chosen icon on a tile of the theme colour; the wordmark and its tag stay Fishball's, the tag's hard
 * shadow in the theme colour. `prefers-reduced-motion` keeps the still
 * state. The wide button's accessible name is "Fishball"; the status is its description and a
 * visually hidden text node. The rail renders only the mark, inside the shell's collapse/expand
 * button: that button keeps its own label and click, so the rail still expands, and only the
 * expanded brand row is Fishball's control.
 *
 * A live change of that state (row 11, DESIGN §41.4 Q4, U08) replaces the status light once with the
 * ask deck's own drop-in spring (`pop`, loaded from the deck's resource and motion chunks, so the
 * brand moves as the cards do). Loading is not a change: the first state once all three inputs have
 * arrived is the baseline, and a remounted mark adopts what it finds. Reduced motion shows the end
 * state at once.
 *
 * It registers only while fishball-page's mark is on `<html>` (kit `whilePage`), so another DSH that
 * merely has fishball-ui keeps DSH's own brand. It is a package-local chunk because DSH serves only
 * flat `client.<name>.js` files beside a package's `client.js` (CLIENT_CHUNK, both SDKs).
 */
window.__ModuleLoader__.load({
  id: 'fishball-ui',
  chunk: 'client.brand.js',
  factory(require) {
    const React = require('react')
    const { StateDot } = require('@deepseek-ai/dsh-client-ui-primitives')
    const h = React.createElement

    /**
     * The brand's public values. `controlAttribute` is fishball-page's `PAGE.brandControl` and `settings`
     * core's settings namespace, restated because a browser chunk can import no package module (and Q-G2:
     * fishball-ui imports nothing of core; it only reads core's settings form by name). The root
     * `tests/client-constants-parity.test.mjs` checks them against their owners; the page's
     * own mark (`PAGE.root`) comes from the kit (`kit.pageRoot`, `kit.whilePage`).
     */
    const BRAND = Object.freeze({
      markSlot: 'sidebar.brand.mark',
      nameSlot: 'sidebar.brand.name',
      priority: -1,
      name: 'FISHBALL',
      tag: 'Deepseek Harness',
      accessibleName: 'Fishball',
      settings: 'fishball-core',
      /** DSH's ConfigFormSnapshot `status` words the brand reads (as core's settings kit FORM). */
      form: Object.freeze({ loading: 'loading', unavailable: 'unavailable' }),
      state: Object.freeze({ idle: 'idle', working: 'working', offline: 'offline', attention: 'attention' }),
      /** DSH's sessions list `phase` once its first pull has landed (SessionListPhase, monotone). */
      listReady: 'ready',
      card: Object.freeze({ open: 'open' }),
      /** The mark's status light, with DSH's own StateDot states (done / ongoing / warning / error). */
      light: Object.freeze({ idle: 'done', working: 'ongoing', attention: 'warning', offline: 'error' }),
      /** V1's count pill: the count up to `max`, then `${max}+`, so it stays narrow in the sidebar. */
      badgeMax: 99,
      badgeSuffix: '+',
      /** The attention copy's one placeholder (`text.attention`). */
      countPlaceholder: '{count}',
      /**
       * Fishball's accent (the fish's eye, the tag's hard shadow: MAIN_APPEARANCE `colors.magenta`, the
       * default theme colour) and its count pill's fill, which stays this darker magenta whatever the theme
       * colour: the pill reaches 4.5:1 with its white count, V1's magenta #EC0A6E only 4.36:1.
       */
      accent: Object.freeze({
        fishball: Object.freeze({ color: '#EC0A6E', badge: '#D40063' }),
      }),
      /** The custom properties the tag, the eye and the pill read; the mark and the name set the accent to the theme colour. */
      accentVar: '--fb-brand-accent',
      /** The accent while there is no look yet (appearanceSettings `waiting`): the tag then casts no shadow. */
      accentWaiting: 'transparent',
      badgeVar: '--fb-brand-badge-fill',
      size: 24,
      reducedMotionQuery: '(prefers-reduced-motion:reduce)',
      key: Object.freeze({ enter: 'Enter', space: ' ' }),
      /**
       * The light's state replacement (U08, kit `useStateSwap` over the deck's springs): the marker the
       * light carries while the replacement plays, so each one is countable.
       */
      swap: Object.freeze({ attribute: 'data-fishball-logo-swapping' }),
      /** The shell's own `aria-label` on the brand button is overwritten by each re-render; restored on teardown. */
      labelAttribute: 'aria-label',
      controlAttribute: 'data-fishball-logo-control', // fishball-page exposes the wide button only while captured.
      descriptionAttribute: 'aria-description',
      shortcutAttribute: 'aria-keyshortcuts',
      /** V1 had no title; a native title is the fallback where `aria-description` is not exposed. */
      titleAttribute: 'title',
      /** How many ancestors above the name to search for the shell's clipping box (V1's bound). */
      clipDepth: 4,
      css: Object.freeze({
        id: 'fishball-brand-style', mark: 'fb-brand-mark', art: 'fb-brand-art', wag: 'fb-brand-wag',
        light: 'fb-brand-light', badge: 'fb-brand-badge', name: 'fb-brand-name', word: 'fb-brand-word', tag: 'fb-brand-tag',
        hidden: 'fb-brand-hidden',
        face: 'fb-brand-face', fade: 'fb-brand-fade', tile: 'fb-brand-tile',
      }),
      classPrefix: 'fb-brand',
      animation: Object.freeze({
        wag: 'fb-brand-wag', seconds: 2.2, origin: '70% 40%',
        wagKeyframes: Object.freeze([[0, 'none'], [55, 'none'], [62, 'rotate(-14deg)'], [70, 'rotate(12deg)'], [78, 'rotate(-9deg)'], [86, 'rotate(5deg)'], [100, 'none']]),
      }),
      /**
       * V1's word logo and "Deepseek Harness" tag, restored exactly (V1 client.js WORDMARK and
       * BRAND_TAG, last at aa8e1d57; the user, 2026-11-20: "not identical to what it looks like in
       * V1"). The word keeps the shell's own name size (dsh-client-ui-sidebar .brandName, 18px) and
       * is lifted so the tag can cover its bottom edge without hiding the letters. The tag is a flat
       * sticker over the word's bottom-right corner: it takes no layout space, overhangs the shell's
       * 24px brand box (releaseClip opens it), swaps the sidebar's label colours so it reads on light
       * and dark themes, and spends the brand's one colour on its hard drop shadow. Both end on named
       * Latin faces: a bare `sans-serif` follows <html lang> and turned PingFang in Chinese (6dd51bf7).
       */
      latinFont: 'Helvetica,Arial,sans-serif',
      wordmark: Object.freeze({ family: '"Archivo","Helvetica Neue"', weight: 900, letterSpacing: '-0.5px', lineHeight: 1, lift: '-2px' }),
      sticker: Object.freeze({
        fontSize: '9px', lineHeight: '11px', fontWeight: 800, paddingX: '4px', radius: '1px', right: '-16px', bottom: '-9px',
        fill: 'var(--dsw-alias-label-primary)', textColor: 'var(--dsw-alias-label-primary-inverted)',
        ring: '0 0 0 1.5px var(--dsw-alias-label-primary-inverted)', shadowOffset: '2px 2px 0 1.5px',
      }),
      text: Object.freeze({
        en: { idle: 'Connected', working: 'Working', offline: 'Offline', attention: 'Waiting for you ({count})' },
        zh: { idle: '已连接', working: '工作中', offline: '离线', attention: '等你处理（{count}）' },
      }),
    })

    /**
     * Main's self-drawn icon (task t_c2c8b057; contract amenities/taskboard/docs/project-icon.md): core's
     * strip frame `mainIcon` (`{drawnIcon, iconColor, iconRevision}` or null), validated by drawnIconOf
     * (the shared region below). It is a candidate only: the mark draws it while the main session's chosen
     * icon is the drawing (appearanceChoiceOf), and its own colour never colours the mark once a theme colour
     * is chosen. DRAWN holds only the brand's presentation of the mark's face.
     */
    const DRAWN = Object.freeze({
      field: 'mainIcon',
      /** A changed face fades in briefly (the design's 短淡入); reduced motion shows it at once. */
      fade: Object.freeze({ name: 'fb-brand-fade', ms: 180 }),
      /** The tile's colours per mode (appearanceTileRules). */
      vars: Object.freeze({
        light: Object.freeze({ surface: '--fb-brand-light-surface', ink: '--fb-brand-light-ink' }),
        dark: Object.freeze({ surface: '--fb-brand-dark-surface', ink: '--fb-brand-dark-ink' }),
      }),
    })
    // Copied from src/drawn-icon.js by scripts/client-stamps.mjs: edit it there.
    // #region drawn-icon
    /**
     * The drawn-icon whitelist and palette (the contract's restatement in the browser):
     * - `geometry`: each tag's geometry names (the board stores only those given; absent ones default as SVG does);
     * - `paint`: the paint every shape carries (`required`, so no seat depends on SVG's black default) or may carry;
     * - `value`: an attribute's keyword list or character pattern; any other attribute is a number (`number`);
     *   canonical numbers are JS String(Number) output, so an exponent may carry `+`;
     * - `tones`: the palette, `[seed, lightSurface, lightInk, darkSurface, darkInk]` (mockup `tones`), indexed by `tone`;
     * - `dark`: DSH's dark-palette hook (dsh-client-ui-theme sets `body[data-ds-dark-theme]`);
     * - `tile`: with a colour, a rounded tile (`radius` of its side) with the glyph at 2/3 of the seat (the mockup's
     *   16px glyph on a 24px tile);
     * - `reactName`: React's names for the hyphenated SVG attributes.
     */
    const DRAWN_ICON = Object.freeze({
      field: 'drawnIcon',
      viewBoxLength: 4, size: Object.freeze({ min: 1, max: 512 }), shapes: Object.freeze({ min: 1, max: 64 }),
      geometry: Object.freeze({
        path: Object.freeze(['d']),
        circle: Object.freeze(['cx', 'cy', 'r']),
        rect: Object.freeze(['x', 'y', 'width', 'height', 'rx', 'ry']),
        line: Object.freeze(['x1', 'y1', 'x2', 'y2']),
        polyline: Object.freeze(['points']),
        polygon: Object.freeze(['points']),
      }),
      paint: Object.freeze({ required: Object.freeze(['fill', 'stroke']), optional: Object.freeze(['stroke-width', 'stroke-linecap', 'stroke-linejoin', 'fill-rule']) }),
      value: Object.freeze({
        fill: Object.freeze(['currentColor', 'none']), stroke: Object.freeze(['currentColor', 'none']),
        'stroke-linecap': Object.freeze(['butt', 'round', 'square']), 'stroke-linejoin': Object.freeze(['miter', 'round', 'bevel']),
        'fill-rule': Object.freeze(['nonzero', 'evenodd']),
        d: /^[0-9+\-.eE ,MmLlHhVvCcSsQqTtAaZz]+$/, points: /^[0-9+\-.eE ,]+$/,
      }),
      number: /^[0-9+\-.eE]+$/,
      tones: Object.freeze({
        mint: Object.freeze(['#009579', '#c9f2e6', '#006452', '#123f38', '#7fe4c6']),
        blue: Object.freeze(['#3974ed', '#d8e7ff', '#2253b6', '#1d375e', '#a7caff']),
        amber: Object.freeze(['#d78017', '#ffebca', '#924700', '#513519', '#ffce82']),
        violet: Object.freeze(['#8756cb', '#eddefd', '#7136af', '#412858', '#dcb3ff']),
      }),
      tone: Object.freeze({ seed: 0, light: Object.freeze({ surface: 1, ink: 2 }), dark: Object.freeze({ surface: 3, ink: 4 }) }),
      dark: 'body[data-ds-dark-theme]',
      tile: Object.freeze({ glyph: 2 / 3, radius: 0.25, radiusCss: '25%' }),
      reactName: Object.freeze({ 'stroke-width': 'strokeWidth', 'stroke-linecap': 'strokeLinecap', 'stroke-linejoin': 'strokeLinejoin', 'fill-rule': 'fillRule' }),
      /** A drawn icon's revision before the first one (no revision received). */
      noRevision: 0,
    })
    const isDrawnRecord = (value) => value !== null && typeof value === 'object' && !Array.isArray(value)
    const drawnValueAllowed = (name, value) => {
      const rule = Object.hasOwn(DRAWN_ICON.value, name) ? DRAWN_ICON.value[name] : DRAWN_ICON.number
      return typeof value === 'string' && (Array.isArray(rule) ? rule.includes(value) : rule.test(value))
    }
    /** One canonical shape, re-validated (its SVG attribute names kept), or null when anything is outside the whitelist. */
    function drawnShapeOf(shape) {
      // A string only: `["circle"]` would name the same geometry and then break React.
      if (!isDrawnRecord(shape) || typeof shape.tag !== 'string' || !Object.hasOwn(DRAWN_ICON.geometry, shape.tag) || !isDrawnRecord(shape.attrs)) return null
      const allowed = new Set([...DRAWN_ICON.geometry[shape.tag], ...DRAWN_ICON.paint.required, ...DRAWN_ICON.paint.optional])
      const entries = Object.entries(shape.attrs)
      if (!entries.every(([name, value]) => allowed.has(name) && drawnValueAllowed(name, value))) return null
      if (!DRAWN_ICON.paint.required.every((name) => Object.hasOwn(shape.attrs, name))) return null
      return Object.freeze({ tag: shape.tag, attrs: Object.freeze(Object.fromEntries(entries)) })
    }
    /**
     * A record's `iconColor` when it names a palette colour, else null. On its own (no drawn glyph) it colours
     * the tile behind a caller's built-in glyph; drawnIconOf reads the same check for a drawn icon's colour.
     */
    const drawnColorOf = (source) => (isDrawnRecord(source) && typeof source.iconColor === 'string' && Object.hasOwn(DRAWN_ICON.tones, source.iconColor) ? source.iconColor : null)
    /**
     * `{drawnIcon, iconColor, iconRevision}` (a Project record or core's `mainIcon`) as the normalised
     * `{viewBox: [minX, minY, size, size], shapes, color, revision}`, or null: no icon, or one Fishball will not draw.
     */
    function drawnIconOf(source) {
      const icon = isDrawnRecord(source) ? source[DRAWN_ICON.field] : null
      if (!isDrawnRecord(icon) || !Array.isArray(icon.viewBox) || icon.viewBox.length !== DRAWN_ICON.viewBoxLength || !icon.viewBox.every(Number.isFinite)) return null
      const [, , width, height] = icon.viewBox
      if (width !== height || width < DRAWN_ICON.size.min || width > DRAWN_ICON.size.max) return null
      if (!Array.isArray(icon.shapes) || icon.shapes.length < DRAWN_ICON.shapes.min || icon.shapes.length > DRAWN_ICON.shapes.max) return null
      const shapes = icon.shapes.map(drawnShapeOf)
      if (shapes.includes(null)) return null
      return Object.freeze({
        viewBox: Object.freeze([...icon.viewBox]), shapes: Object.freeze(shapes),
        color: drawnColorOf(source),
        revision: Number.isSafeInteger(source.iconRevision) && source.iconRevision > DRAWN_ICON.noRevision ? source.iconRevision : DRAWN_ICON.noRevision,
      })
    }
    /** What makes two drawn icons look different (null for none): every successful set bumps the revision; the colour is compared too. */
    const drawnKey = (icon) => (icon === null || icon === undefined ? '' : `${icon.revision}:${icon.color ?? ''}`)
    /** The main colour's seed (the identity accent), or null without a coloured drawn icon. */
    const drawnSeedOf = (icon) => (icon?.color ? DRAWN_ICON.tones[icon.color][DRAWN_ICON.tone.seed] : null)
    /**
     * The tile's style rules: `.tileClass` (the rounded ground in `surfaceVar`, the glyph in `inkVar`) and one
     * `.toneClass<name>` per palette colour setting both variables, light or dark by DSH's palette.
     */
    function drawnTileRules({ tileClass, toneClass, surfaceVar, inkVar }) {
      const toneVars = (tone, at) => `${surfaceVar}:${tone[at.surface]};${inkVar}:${tone[at.ink]}`
      return [
        `.${tileClass}{display:inline-flex;align-items:center;justify-content:center;flex:none;border-radius:${DRAWN_ICON.tile.radiusCss};background:var(${surfaceVar});color:var(${inkVar})}`,
        ...Object.entries(DRAWN_ICON.tones).flatMap(([name, tone]) => [
          `.${toneClass}${name}{${toneVars(tone, DRAWN_ICON.tone.light)}}`,
          `${DRAWN_ICON.dark} .${toneClass}${name}{${toneVars(tone, DRAWN_ICON.tone.dark)}}`,
        ]),
      ]
    }
    /**
     * The React view of a normalised icon (`h` is React.createElement): the glyph in the seat's colour
     * (currentColor), or with a colour the palette tile (`tileClass`, `toneClass<color>`, and `tileAttr` set to
     * the colour when given) with the glyph at 2/3. Nodes come only from drawnIconOf's whitelisted shapes.
     */
    function drawnIconView(h, { tileClass, toneClass, tileAttr }) {
      const glyph = (icon, size) => h('svg', { width: size, height: size, viewBox: icon.viewBox.join(' '), 'aria-hidden': 'true', focusable: 'false' },
        icon.shapes.map(({ tag, attrs }, index) => h(tag, { key: index, ...Object.fromEntries(Object.entries(attrs).map(([name, value]) => [DRAWN_ICON.reactName[name] ?? name, value])) })))
      return function DrawnIcon({ icon, size }) {
        if (icon.color === null) return glyph(icon, size)
        return h('span', { className: `${tileClass} ${toneClass}${icon.color}`, style: { width: size, height: size }, ...(tileAttr ? { [tileAttr]: icon.color } : {}) },
          glyph(icon, size * DRAWN_ICON.tile.glyph))
      }
    }
    // #endregion drawn-icon
    // Copied from src/main-appearance.js by scripts/client-stamps.mjs: edit it there.
    // #region main-appearance
    /**
     * The main session's chosen icon and theme colour:
     * - `setting` / `field`: core's config field `appearance: {icon, color}`, both written in one save so the two never
     *   apply apart; `legacy`: the retired Logo setting (`brandStyle`), read only to show an unsaved owner's current
     *   look (its DeepSeek theme's blue becomes a Custom colour; its whale is gone);
     * - `icons`: the preset order; `drawing`: the icon key of main's latest valid drawing (set_project_icon), a
     *   candidate that never replaces a saved choice;
     * - `colors`: the presets; `magenta` is fishball-ui's BRAND.accent.fishball.color (the fish eye and the tag's
     *   hard shadow), not the count pill's darker #D40063; `hex`: what a Custom colour accepts, on the raw text;
     * - `scheme` / `mix`: a tile's surface and ink. The drawn-icon palette's four colours keep their own pairs
     *   (DRAWN_ICON.tones); every other colour is mixed into the mode's paper and text colour (the mockup's
     *   --paper / --ink and its 16% / 40% shares), so a very light or dark Custom colour still has a clear glyph;
     * - `tilePx`: the tile's side (the glyph is DRAWN_ICON.tile.glyph of it, the mockup's 16px on 24px);
     * - `glyphs`: each preset's shapes on the 24-unit grid, in the drawn icon's `{tag, attrs}` form (SVG names);
     *   an `accent` shape takes the accent as its fill (the fish's eye). Chat is outlined in the presets' weight
     *   so it stays readable at the sidebar's 16px.
     */
    const APPEARANCE_PAINT = Object.freeze({ ink: 'currentColor', none: 'none' })
    const appearanceFilled = (d) => Object.freeze({ tag: 'path', attrs: Object.freeze({ d, fill: APPEARANCE_PAINT.ink, stroke: APPEARANCE_PAINT.none }) })
    const MAIN_APPEARANCE = Object.freeze({
      setting: 'appearance',
      field: Object.freeze({ icon: 'icon', color: 'color' }),
      legacy: Object.freeze({ setting: 'brandStyle', deepseek: 'deepseek', deepseekColor: '#4D6BFE' }),
      icons: Object.freeze(['fishball', 'chat', 'folder', 'flag', 'rocket', 'book', 'wrench', 'flask']),
      defaultIcon: 'fishball',
      drawing: 'drawing',
      colors: Object.freeze({
        magenta: '#EC0A6E', coral: '#DE5946', amber: '#D78017', leaf: '#579538',
        mint: '#009579', blue: '#3974ED', violet: '#8756CB', slate: '#697991',
      }),
      defaultColor: 'magenta',
      custom: 'custom',
      hex: /^#(?:[0-9a-f]{3}|[0-9a-f]{6})$/i,
      /** A short hex's digit count (each digit doubles), the red, green and blue channels' order, and a channel's two digits in base 16. */
      shortHex: 3, channels: Object.freeze([0, 1, 2]), channelDigits: 2, radix: 16,
      scheme: Object.freeze({
        light: Object.freeze({ paper: '#ffffff', ink: '#1c2028' }),
        dark: Object.freeze({ paper: '#202226', ink: '#f2f4fa' }),
      }),
      mix: Object.freeze({ surface: 0.16, ink: 0.4 }),
      tilePx: 24,
      viewBox: Object.freeze([0, 0, 24, 24]),
      glyphs: Object.freeze({
        fishball: Object.freeze([
          appearanceFilled('M7.4 16.6 L7.4 9.9 L11.3 5.6 L18.4 5.6 L18.4 12.7 L14.1 16.6 Z M7.4 16.6 L2.6 21.4 L7.4 21.4 Z'),
          Object.freeze({ ...appearanceFilled('M14.6 7.4 h2 v2 h-2 Z'), accent: true }),
        ]),
        chat: Object.freeze([
          Object.freeze({ tag: 'path', attrs: Object.freeze({
            d: 'M6 4h12a3 3 0 0 1 3 3v7a3 3 0 0 1-3 3h-7l-6 4v-4.2A3 3 0 0 1 3 14V7a3 3 0 0 1 3-3Z',
            fill: APPEARANCE_PAINT.none, stroke: APPEARANCE_PAINT.ink, 'stroke-width': '2.4', 'stroke-linejoin': 'round',
          }) }),
          appearanceFilled('M7 9.5h2v2H7z M11 9.5h2v2h-2z M15 9.5h2v2h-2z'),
        ]),
        folder: Object.freeze([appearanceFilled('M3 6h6l2 2h10v10H3z')]),
        flag: Object.freeze([appearanceFilled('M5 3h2v18H5z M7.5 4h10l-2.2 3.5L17.5 11h-10z')]),
        rocket: Object.freeze([appearanceFilled('M12 2c2.8 2 4.2 5 4.2 8.2L19 13l-1.1 2.1-3.1-1H9.2l-3.1 1L5 13l2.8-2.8C7.8 7 9.2 4 12 2z M10.4 16h3.2l-.8 5h-1.6z')]),
        book: Object.freeze([appearanceFilled('M4 4h7v15H6a2 2 0 01-2-2z M13 4h7v13a2 2 0 01-2 2h-5z')]),
        wrench: Object.freeze([appearanceFilled('M14.5 3a5 5 0 00-4.9 6.3L3 15.9V21h5.1l6.6-6.6A5 5 0 0021 9.5l-2.8 2.8-2.7-.4-.4-2.7L17.9 6.4A5 5 0 0014.5 3z')]),
        flask: Object.freeze([appearanceFilled('M9 3h6v2h-1v4.2l4.2 7.4A2 2 0 0116.5 20h-9a2 2 0 01-1.7-3.4L10 9.2V5H9z M8.5 14h7l1.5 2.6a1 1 0 01-.9 1.4h-8.2a1 1 0 01-.9-1.4z')]),
      }),
    })
    /** Whether `text` is a Custom colour as typed: `#` and 3 or 6 hex digits, either case, nothing around it. */
    const isAppearanceHex = (text) => typeof text === 'string' && MAIN_APPEARANCE.hex.test(text)
    /** Whether `key` is one of `record`'s own names, as text: a list such as `['blue']` would be read as that name. */
    const appearanceNamed = (record, key) => typeof key === 'string' && Object.hasOwn(record, key)
    /** A colour token (a preset key or a Custom hex) as lowercase `#rrggbb`, or null for anything else. */
    function appearanceHexOf(color) {
      const hex = appearanceNamed(MAIN_APPEARANCE.colors, color) ? MAIN_APPEARANCE.colors[color] : isAppearanceHex(color) ? color : null
      if (hex === null) return null
      const digits = hex.slice(1).toLowerCase()
      return '#' + (digits.length === MAIN_APPEARANCE.shortHex ? [...digits].map((digit) => digit + digit).join('') : digits)
    }
    /** `a` mixed into `b` by `share` of `a`, channel by channel in sRGB (CSS color-mix in srgb); both `#rrggbb`. */
    function appearanceMix(a, b, share) {
      const channels = (hex) => MAIN_APPEARANCE.channels.map((index) => parseInt(hex.slice(1 + index * MAIN_APPEARANCE.channelDigits, 1 + (index + 1) * MAIN_APPEARANCE.channelDigits), MAIN_APPEARANCE.radix))
      const [from, to] = [channels(a), channels(b)]
      return '#' + from.map((value, index) => Math.round(value * share + to[index] * (1 - share))
        .toString(MAIN_APPEARANCE.radix).padStart(MAIN_APPEARANCE.channelDigits, '0')).join('')
    }
    /**
     * The chosen `{icon, color}` the settings card shows: core's stored `appearance` (`settings` is core's config
     * form value) field by field, else the owner's current look before this setting existed: main's drawing (`drawn`,
     * drawnIconOf's output, or null) with its palette colour, else the Logo setting's colour. A stored `drawing` stays
     * the choice while there is no drawing (only the look falls back, appearanceLookOf), so saving a colour then never
     * replaces it. Colour never follows the icon once one is stored.
     */
    function appearanceChoiceOf(settings, drawn) {
      const M = MAIN_APPEARANCE
      const stored = settings !== null && typeof settings === 'object' && settings[M.setting] !== null && typeof settings[M.setting] === 'object' ? settings[M.setting] : {}
      const icon = M.icons.includes(stored[M.field.icon]) || stored[M.field.icon] === M.drawing ? stored[M.field.icon] : drawn ? M.drawing : M.defaultIcon
      const color = appearanceHexOf(stored[M.field.color]) !== null ? stored[M.field.color]
        : appearanceNamed(M.colors, drawn?.color) ? drawn.color
          : settings?.[M.legacy.setting] === M.legacy.deepseek ? M.legacy.deepseekColor : M.defaultColor
      return Object.freeze({ icon, color })
    }
    /**
     * Whether main's drawing decides anything of `settings`' look: its icon is the drawing, or something is not saved, so
     * the drawing would give it (appearanceChoiceOf, asked with a drawing and without one).
     */
    function appearanceUsesDrawing(settings) {
      const withDrawing = appearanceChoiceOf(settings, { color: Object.keys(DRAWN_ICON.tones)[0] })
      return withDrawing.icon === MAIN_APPEARANCE.drawing || withDrawing.color !== appearanceChoiceOf(settings, null).color
    }
    /**
     * What a choice looks like: the icon shown (`drawing` only while a drawing exists), the accent (`#rrggbb`) and
     * the tile's surface and ink in each mode (MAIN_APPEARANCE `scheme` / `mix`, or the palette's own pair).
     */
    function appearanceLookOf(choice, drawn) {
      const M = MAIN_APPEARANCE
      const icon = choice.icon === M.drawing ? (drawn ? M.drawing : M.defaultIcon) : M.icons.includes(choice.icon) ? choice.icon : M.defaultIcon
      const accent = appearanceHexOf(choice.color) ?? appearanceHexOf(M.defaultColor)
      const tone = appearanceNamed(DRAWN_ICON.tones, choice.color) ? DRAWN_ICON.tones[choice.color] : null
      const pair = (scheme, at) => Object.freeze(tone ? { surface: tone[at.surface], ink: tone[at.ink] }
        : { surface: appearanceMix(accent, scheme.paper, M.mix.surface), ink: appearanceMix(accent, scheme.ink, M.mix.ink) })
      return Object.freeze({ icon, accent, light: pair(M.scheme.light, DRAWN_ICON.tone.light), dark: pair(M.scheme.dark, DRAWN_ICON.tone.dark) })
    }
    /** A look's glyph as `{viewBox, shapes}` (SVG attribute names): main's drawing, or the preset with the accent filled in. */
    function appearanceGlyphOf(look, drawn) {
      if (look.icon === MAIN_APPEARANCE.drawing && drawn) return Object.freeze({ viewBox: drawn.viewBox, shapes: drawn.shapes })
      const shapes = MAIN_APPEARANCE.glyphs[look.icon].map((shape) => (shape.accent ? { tag: shape.tag, attrs: { ...shape.attrs, fill: look.accent } } : shape))
      return Object.freeze({ viewBox: MAIN_APPEARANCE.viewBox, shapes })
    }
    /**
     * The tile's style rules: `.tileClass` paints `vars.surface` / `vars.ink` of the light mode, and DSH's dark
     * palette (DRAWN_ICON.dark) the dark pair; each tile sets the four variables (appearanceTileStyle).
     */
    function appearanceTileRules({ tileClass, vars }) {
      return [
        `.${tileClass}{display:inline-flex;align-items:center;justify-content:center;flex:none;border-radius:${DRAWN_ICON.tile.radiusCss};background:var(${vars.light.surface});color:var(${vars.light.ink})}`,
        `${DRAWN_ICON.dark} .${tileClass}{background:var(${vars.dark.surface});color:var(${vars.dark.ink})}`,
      ]
    }
    /** A tile's inline custom properties for `look` (the names in `vars`, as appearanceTileRules reads them). */
    const appearanceTileStyle = (look, vars) => ({
      [vars.light.surface]: look.light.surface, [vars.light.ink]: look.light.ink, [vars.dark.surface]: look.dark.surface, [vars.dark.ink]: look.dark.ink,
    })
    /** A glyph (`{viewBox, shapes}`) as a decorative React svg of `side` px, painted in its seat's colour (`h` is React.createElement; `rest` are the svg's own attributes). */
    const appearanceGlyphSvg = (h, glyph, side, rest) => h('svg', { width: side, height: side, viewBox: glyph.viewBox.join(' '), 'aria-hidden': 'true', focusable: 'false', ...rest },
      glyph.shapes.map(({ tag, attrs }, index) => h(tag, { key: index, ...Object.fromEntries(Object.entries(attrs).map(([name, value]) => [DRAWN_ICON.reactName[name] ?? name, value])) })))
    /**
     * The React tile: a `size` square (default MAIN_APPEARANCE.tilePx) in `tileClass` with the glyph at
     * DRAWN_ICON.tile.glyph of it in the tile's ink; `rest` are the tile's own attributes. Without a `look` (the
     * settings have not answered yet, appearanceSettings) it is an empty seat of the same size, so nothing moves later.
     */
    function appearanceTileView(h, { tileClass, vars }) {
      return function AppearanceTile({ look, drawn, size = MAIN_APPEARANCE.tilePx, style, ...rest }) {
        if (!look) return h('span', { style: { width: size, height: size } })
        return h('span', { className: tileClass, style: { width: size, height: size, ...appearanceTileStyle(look, vars), ...style }, ...rest },
          appearanceGlyphSvg(h, appearanceGlyphOf(look, drawn), size * DRAWN_ICON.tile.glyph))
      }
    }
    // #endregion main-appearance

    // #region appearance-settings
    /** DSH's ConfigFormSnapshot `status` before its first answer, and how long a look waits for its drawing. */
    const APPEARANCE_WAIT = Object.freeze({ formLoading: 'loading', drawingMs: 2000 })
    /**
     * Core's word in its strip `frame` for the board behind main's drawing (its MAIN_ICON.board): while one is `awaited`
     * (Fishball starts or stops) or `absent`, the frame's null is not "no drawing", so a reader keeps the drawing it
     * has; only `awaited` is worth waiting for. Any other word, or none (an older core), tells the drawing.
     */
    const APPEARANCE_BOARD = Object.freeze({ field: 'mainIconBoard', awaited: 'awaited', absent: 'absent' })
    const appearanceBoardAwaited = (frame) => frame?.[APPEARANCE_BOARD.field] === APPEARANCE_BOARD.awaited
    const appearanceDrawingTold = (frame) => !appearanceBoardAwaited(frame) && frame?.[APPEARANCE_BOARD.field] !== APPEARANCE_BOARD.absent
    /**
     * Core's settings (`namespace`) as the main session's look follows them on DSH's settings forms (`forms`,
     * `ctx.configForms`): the form's `snapshot()` (its `value` is appearanceChoiceOf's `settings`), `subscribe`, and
     * `waiting()`: whether a look shown now could be another one than the saved one, so a refresh shows none yet. It
     * never goes back to true. Two things are waited for:
     * - the settings' first answer. A form that is missing, a namespace the Host does not serve and a settings read that
     *   failed are not waited for: they read as nothing saved;
     * - then, only when the look uses it (appearanceUsesDrawing), main's drawing, which core's strip frame brings after
     *   the settings: `drawing` is `{heard, subscribe}`, `heard()` true once a frame told it or no board is awaited. At most
     *   APPEARANCE_WAIT.drawingMs from the settings' answer; the look without a drawing is shown then, and a later
     *   drawing still replaces it.
     */
    function appearanceSettings(forms, namespace, drawing) {
      let form
      let read
      try {
        form = forms?.get?.(namespace)
        read = forms?.describe?.()
      } catch { form = undefined }
      let answered = false
      let settled = false
      let timer
      const listeners = new Set()
      const settle = () => {
        settled = true
        for (const listener of [...listeners]) listener()
      }
      const follow = (source, listener) => (typeof source?.subscribe === 'function' ? source.subscribe(listener) : () => {})
      return Object.freeze({
        snapshot: () => form?.getSnapshot?.(),
        waiting() {
          // DSH leaves a form `loading` when the read behind it fails; only that read (`describe`) tells the two apart.
          const held = read?.getSnapshot?.()
          answered ||= form?.getSnapshot?.()?.status !== APPEARANCE_WAIT.formLoading || held === undefined || held.view !== undefined || held.error !== null
          if (settled || !answered) return !settled
          settled = drawing.heard() || !appearanceUsesDrawing(form?.getSnapshot?.()?.value)
          if (settled) clearTimeout(timer)
          else timer ??= setTimeout(settle, APPEARANCE_WAIT.drawingMs)
          return !settled
        },
        subscribe(listener) {
          listeners.add(listener)
          const stops = [follow(form, listener), follow(read, listener), follow(drawing, listener)]
          return () => {
            listeners.delete(listener)
            for (const stop of stops) stop()
            // The time runs on without a reader: the brand's mark leaves and comes back when the sidebar collapses.
          }
        },
      })
    }
    // #endregion appearance-settings
    /**
     * Each topic's placeholder until its first valid frame; a frame that arrived is a different
     * (frozen) object, so identity tells "not heard yet" from a frame with the same values.
     */
    const INITIAL = Object.freeze({
      strip: Object.freeze({ on: null, [DRAWN.field]: null }),
      asks: Object.freeze({ managerSessionId: null, cards: Object.freeze([]) }),
    })

    const C = BRAND.css
    const badgeWord = (count) => (count > BRAND.badgeMax ? BRAND.badgeMax + BRAND.badgeSuffix : String(count))
    const statusText = (lang, state, count) => {
      const text = BRAND.text[lang] ?? BRAND.text.en
      return state === BRAND.state.attention ? text.attention.replace(BRAND.countPlaceholder, badgeWord(count)) : text[state]
    }

    /** The keyframes of one animation class, as data. */
    const keyframes = (name, frames) => `@keyframes ${name}{${frames.map(([at, transform]) => `${at}%{transform:${transform}}`).join('')}}`
    const css = [
      `.${C.mark}{position:relative;display:inline-flex;align-items:center;justify-content:center;width:${BRAND.size}px;height:${BRAND.size}px;flex:none;color:currentColor}`,
      `.${C.art}{display:inline-flex;line-height:0;transform-origin:${BRAND.animation.origin}}`,
      `.${C.art}.${C.wag}{animation:${BRAND.animation.wag} ${BRAND.animation.seconds}s ease-in-out infinite}`,
      // The light sits on the mark's corner, in a ring of the sidebar's ground so it separates on both themes.
      `.${C.light}{position:absolute;right:-2px;bottom:-2px;display:inline-flex;padding:1px;border-radius:999px;background:var(--dsw-specific-sidebar-fill,var(--dsw-alias-bg-layer-1))}`,
      // The tag and the pill read these; the mark and the name set the accent to the theme colour inline.
      `.${C.mark},.${C.name}{${BRAND.accentVar}:${BRAND.accent.fishball.color};${BRAND.badgeVar}:${BRAND.accent.fishball.badge}}`,
      `.${C.badge}{position:absolute;top:-6px;right:-8px;min-width:16px;height:16px;box-sizing:border-box;padding:0 4px;border-radius:8px;background:var(${BRAND.badgeVar});color:#fff;font:800 10px/16px sans-serif;text-align:center;box-shadow:0 0 0 2px var(--dsw-specific-sidebar-fill,var(--dsw-alias-bg-layer-1))}`,
      // V1's word logo (BRAND.wordmark): the shell's name size, lifted; the tag is placed against it.
      // The face sits on the name, as in V1, so the tag inherits the word's tracking instead of the
      // shell's wider .brandName letter-spacing; the tag then sets only its own font.
      `.${C.name}{position:relative;display:inline-block;top:${BRAND.wordmark.lift};font-family:${BRAND.wordmark.family},${BRAND.latinFont};font-weight:${BRAND.wordmark.weight};letter-spacing:${BRAND.wordmark.letterSpacing};line-height:${BRAND.wordmark.lineHeight};pointer-events:none}`,
      `.${C.word}{white-space:nowrap}`,
      // V1's sticker (BRAND.sticker), overlaid on the corner so it cannot push the sidebar controls.
      `.${C.tag}{position:absolute;right:${BRAND.sticker.right};bottom:${BRAND.sticker.bottom};padding:0 ${BRAND.sticker.paddingX};border-radius:${BRAND.sticker.radius};background:${BRAND.sticker.fill};color:${BRAND.sticker.textColor};font:${BRAND.sticker.fontWeight} ${BRAND.sticker.fontSize}/${BRAND.sticker.lineHeight} ${BRAND.latinFont};box-shadow:${BRAND.sticker.ring},${BRAND.sticker.shadowOffset} var(${BRAND.accentVar});white-space:nowrap;pointer-events:none}`,
      `.${C.hidden}{position:absolute;width:1px;height:1px;margin:-1px;padding:0;overflow:hidden;clip:rect(0 0 0 0);white-space:nowrap;border:0}`,
      keyframes(BRAND.animation.wag, BRAND.animation.wagKeyframes),
      // The art's face (the chosen icon's tile) inside the animated wrapper, so a fade
      // and the wag never share one element's animation.
      `.${C.face}{display:inline-flex;line-height:0}`,
      `.${C.face}.${C.fade}{animation:${DRAWN.fade.name} ${DRAWN.fade.ms}ms ease-out}`,
      `@keyframes ${DRAWN.fade.name}{from{opacity:0}}`,
      // The chosen icon on its theme-colour tile, its light or dark pair by DSH's palette.
      ...appearanceTileRules({ tileClass: C.tile, vars: DRAWN.vars }),
      `@media ${BRAND.reducedMotionQuery}{.${C.art}.${C.wag},.${C.face}.${C.fade}{animation:none}}`,
    ].join('')

    /**
     * The mark's face: the chosen icon on its theme-colour tile (the main-appearance region), the fish's eye in
     * the theme colour. A drawing's nodes come only from drawnIconOf.
     */
    const AppearanceTile = appearanceTileView(h, { tileClass: C.tile, vars: DRAWN.vars })

    /**
     * The shell clips the brand row to a 24px box; V1 opened the nearest clipping ancestor so the
     * tag and the badge overhang stay visible. Each occupant calls this: the name opens the box
     * around the word, the mark may already have opened the shell brand box, so the name's walk can
     * reach the shell's logo row and open that too; both are restored on unmount. The inline
     * `overflow` shorthand is saved and restored as a whole (the shell's current rules are
     * class-based, so no inline longhand is lost; revisit if DSH starts setting inline overflow-x/y).
     */
    function releaseClip(node) {
      if (typeof getComputedStyle !== 'function') return undefined
      let box = node?.parentElement
      for (let depth = 1; box && depth < BRAND.clipDepth && getComputedStyle(box).overflowX === 'visible'; depth += 1) box = box.parentElement
      if (!box || getComputedStyle(box).overflowX === 'visible') return undefined
      const previous = box.style.overflow
      box.style.overflow = 'visible'
      return () => { box.style.overflow = previous }
    }

    /**
     * One state read for both slots: the two live streams, the sessions list's manager row, and the
     * language. The state precedence is offline first (nothing claimed while the connection is
     * down), then a pending card, then a running turn, then idle. `working` stays a fact even while a
     * card is open, so the animation follows the turn, while the light follows the more important state.
     */
    function useBrandState(kit, ctx, sources) {
      const lang = kit.useLang(ctx)
      // The page stream in the page's language (the strip view is drawn in it).
      React.useEffect(() => { sources.strip.use(lang) }, [lang])
      // After `use`: these follow the strip too, and the first reader opens the connection in the language set by then.
      const settings = useCoreSettings(sources.settings)
      const strip = React.useSyncExternalStore(sources.strip.subscribe, sources.strip.get)
      const told = React.useSyncExternalStore(sources.strip.subscribe, sources.drawing)
      const asks = React.useSyncExternalStore(sources.asks.subscribe, sources.asks.get)
      const subscribe = React.useCallback((listener) => ctx.sessions.list.subscribe(listener), [])
      const sessions = React.useSyncExternalStore(subscribe, () => ctx.sessions.list.getSnapshot())
      // An empty id is "no manager yet", as core's route reports no manager; never a session to open.
      const asked = asks.frame.managerSessionId
      const managerId = typeof asked === 'string' && asked.trim() !== '' ? asked : null
      const cards = asks.frame.cards ?? []
      const open = cards.filter((card) => card.state === BRAND.card.open).length
      // The asks stream is the page's live link to core: its loss is the disconnection. The strip
      // only carries presentation (main's drawing and core's on/off), so a stale strip while asks still
      // answers does not make the session unreachable; only an explicit `on:false` (core reported
      // off) does, never merely a frame that has not arrived yet.
      const offline = asks.health !== kit.HEALTH.live || strip.frame.on === false || managerId === null
      const managerRow = managerId === null ? undefined : sessions?.byId?.[managerId]
      const working = !offline && managerRow?.running === true
      const listed = managerRow !== undefined
      const attention = !offline && open > 0
      const state = offline ? BRAND.state.offline : attention ? BRAND.state.attention : working ? BRAND.state.working : BRAND.state.idle
      // The main session's chosen icon and theme colour (none while the look is not certain: the settings, or the
      // drawing it uses, have not come); main's drawing is only its candidate icon.
      const drawn = drawnIconOf(told?.[DRAWN.field])
      const look = settings.waiting ? null : appearanceLookOf(appearanceChoiceOf(settings.value, drawn), drawn)
      // Whether every input has answered once, so `state` is no longer a loading placeholder (the
      // offline of a manager id not heard yet, the idle of a list not pulled yet). A topic has
      // answered with its first frame, or with a non-live health: a stream that fails at load has
      // the outcome offline. Monotone in practice (a frame never reverts, the list phase never steps
      // back). After a failure at load, any topic's frame makes the shared health live again, so
      // `ready` may dip until this topic's own frame; a mark keeps the baseline it already has. A
      // topic that never sends, or a list whose first pull never lands, leaves the brand still: no
      // replacement is better than replaying idle -> working once a late list arrives.
      const answered = (topic, initial) => topic.frame !== initial || topic.health !== kit.HEALTH.live
      const ready = answered(asks, INITIAL.asks) && answered(strip, INITIAL.strip) && settings.answered && sessions?.phase === BRAND.listReady
      return Object.freeze({
        state, working, listed, ready, count: attention ? open : 0, managerId, lang, drawn, look,
        status: statusText(lang, state, open),
      })
    }

    /**
     * Core's settings (appearanceSettings) as DSH's config form holds them, followed live: `value` (undefined while the
     * form is missing, loading or not served: the owner's current look then applies, appearanceChoiceOf), `waiting`,
     * whether no look may be shown yet, and `answered`, whether the form has settled (so the first look counts as the
     * loaded baseline, not a change; a failed read is neither waited for nor settled).
     */
    function useCoreSettings(settings) {
      const snapshot = React.useSyncExternalStore(settings.subscribe, settings.snapshot)
      const waiting = React.useSyncExternalStore(settings.subscribe, settings.waiting)
      const answered = snapshot === undefined || snapshot === null
        || (snapshot.status !== BRAND.form.loading && (snapshot.value !== undefined || snapshot.status === BRAND.form.unavailable))
      return { value: snapshot?.value, waiting, answered }
    }

    /** The theme colour as the accent the tag's hard shadow reads (BRAND.accentVar); no colour before there is a look. */
    const accentStyle = (mark) => ({ [BRAND.accentVar]: mark.look?.accent ?? BRAND.accentWaiting })

    /** The mark: art, status light and the V1 count pill; the animation follows the running turn. */
    function makeMark(kit, ctx, sources, cardMotion) {
      return function FishballBrandMark({ size }) {
        const mark = useBrandState(kit, ctx, sources)
        const motion = kit.useMotionAllowed()
        const ref = React.useRef(null)
        const light = React.useRef(null)
        React.useEffect(() => releaseClip(ref.current), [])
        // Row 11 (U08): one light replacement per live change of the computed state, never a new
        // priority of its own; `ready` makes the first loaded state the baseline. A re-published
        // snapshot, a count change within attention, a language or appearance change and the wag's cycles
        // leave `state` as it is and play nothing.
        kit.useStateSwap({ value: mark.state, ready: mark.ready, allowed: motion, cardMotion, marker: light, moving: [light], attribute: BRAND.swap.attribute })
        const animated = mark.working && motion
        const art = [C.art, animated ? C.wag : null].filter(Boolean).join(' ')
        // The face's identity: the chosen icon and theme colour, and a shown drawing's revision. A changed
        // face remounts (its key) and fades in; the first face seen once the state is ready is the
        // baseline, so loading and a remounted mark show what they find without a fade.
        // Without a look yet the face is an empty seat (AppearanceTile), and no baseline: the look that comes is the first.
        const drawing = mark.look?.icon === MAIN_APPEARANCE.drawing
        const face = `${mark.look?.icon}:${mark.look?.accent}:${drawing ? drawnKey(mark.drawn) : ''}`
        const baseline = React.useRef(null)
        if (!mark.ready || mark.look === null) baseline.current = null
        else baseline.current ??= face
        const fading = baseline.current !== null && face !== baseline.current
        const seat = size ?? BRAND.size
        return h('span', {
          className: C.mark, ref, style: accentStyle(mark),
          'data-fishball-logo-mark': true, 'data-fishball-logo-state': mark.state,
          'data-fishball-logo-art': mark.look?.icon, 'data-fishball-logo-accent': mark.look?.accent,
          'data-fishball-logo-icon-revision': drawing ? mark.drawn.revision : undefined,
        },
        h('span', { className: art },
          h('span', { key: face, className: fading ? `${C.face} ${C.fade}` : C.face, 'data-fishball-logo-art-fade': fading ? '' : undefined },
            h(AppearanceTile, { look: mark.look, drawn: mark.drawn, size: seat, 'data-fishball-logo-tile': true }))),
        h('span', { ref: light, className: C.light, 'aria-hidden': 'true', 'data-fishball-logo-light': mark.state }, h(StateDot, { state: BRAND.light[mark.state] })),
        mark.count > 0 ? h('span', { className: C.badge, 'data-fishball-logo-badge': true }, badgeWord(mark.count)) : null)
      }
    }

    /**
     * Open or focus the manager view. `true` when the view accepted it; a fresh child origin can
     * answer `unknown session` before the session list carries the id (fishball-page waits for that
     * list), so a refused attempt is kept as pending and retried when the list next carries it.
     */
    function activate(ctx, sessionId) {
      try { return Promise.resolve(ctx.uiWorkspace.openSession(sessionId)).then(() => true, () => false) } catch { return Promise.resolve(false) }
    }

    /**
     * The wordmark and its tag, and the expanded brand row's control: DSH's shell button gets
     * Fishball's accessible name and status description, restored after every re-render, and a
     * capture-phase activation that opens the one manager session instead of New Session. Enter and
     * Space are handled on keydown so the control works before any browser-generated click, and the
     * native click is always consumed: no manager means nothing happens, never a new session.
     */
    function makeName(kit, ctx, sources) {
      return function FishballBrandName() {
        const ref = React.useRef(null)
        const buttonRef = React.useRef(null)
        const opening = React.useRef(false)
        const pendingOpen = React.useRef(null)
        const mark = useBrandState(kit, ctx, sources)
        const latest = React.useRef(mark)
        latest.current = mark
        React.useEffect(() => releaseClip(ref.current), [])
        React.useEffect(() => {
          const button = ref.current?.closest('button')
          if (!button) return undefined
          buttonRef.current = button
          const previous = {
            label: button.getAttribute(BRAND.labelAttribute),
            description: button.getAttribute(BRAND.descriptionAttribute),
            shortcuts: button.getAttribute(BRAND.shortcutAttribute),
            title: button.getAttribute(BRAND.titleAttribute),
          }
          // DSH writes its own "New Session" label on every re-render (V1's fix, 524aa33a). Equal
          // labels are left alone, so the write cannot loop with this observer.
          const keep = () => {
            if (button.getAttribute(BRAND.labelAttribute) !== BRAND.accessibleName) button.setAttribute(BRAND.labelAttribute, BRAND.accessibleName)
            const wanted = latest.current.status
            if (button.getAttribute(BRAND.descriptionAttribute) !== wanted) button.setAttribute(BRAND.descriptionAttribute, wanted)
            if (button.getAttribute(BRAND.titleAttribute) !== wanted) button.setAttribute(BRAND.titleAttribute, wanted)
            // The shell's New Session shortcut hint would announce a command this button no longer runs.
            if (button.hasAttribute(BRAND.shortcutAttribute)) button.removeAttribute(BRAND.shortcutAttribute)
          }
          keep()
          const watch = new MutationObserver(keep)
          watch.observe(button, { attributes: true, attributeFilter: [BRAND.labelAttribute, BRAND.descriptionAttribute, BRAND.shortcutAttribute, BRAND.titleAttribute] })
          const open = () => {
            const sessionId = latest.current.managerId
            // No manager yet: consume the activation and create nothing. The one session is opened
            // only by its known id; New Session is never a fallback.
            if (sessionId === null) return
            // The manager may already be the current session while a panel (Plugins, a target's
            // details) covers it; closing the panel first is what makes this a focus, not only an open
            // (fishball-page's own back() does the same before its shown check).
            ctx.layout.selectPanel(null)
            const shown = ctx.uiSession?.adapter?.current?.getSnapshot?.()?.key
            if (shown === sessionId) { pendingOpen.current = null; return }
            if (opening.current) return
            opening.current = true
            pendingOpen.current = sessionId
            void activate(ctx, sessionId).then((ok) => {
              opening.current = false
              if (ok) pendingOpen.current = null
            })
          }
          const click = (event) => {
            event.preventDefault()
            event.stopPropagation()
            event.stopImmediatePropagation()
            open()
          }
          const keydown = (event) => {
            if (event.key !== BRAND.key.enter && event.key !== BRAND.key.space) return
            // Consume even a repeat so a held Space does not scroll; only the first press opens.
            event.preventDefault()
            event.stopPropagation()
            event.stopImmediatePropagation()
            if (event.repeat) return
            open()
          }
          button.addEventListener('click', click, true)
          button.addEventListener('keydown', keydown, true)
          button.setAttribute(BRAND.controlAttribute, '')
          return () => {
            button.removeAttribute(BRAND.controlAttribute)
            watch.disconnect()
            button.removeEventListener('click', click, true)
            button.removeEventListener('keydown', keydown, true)
            if (previous.label === null || previous.label === undefined) button.removeAttribute(BRAND.labelAttribute)
            else button.setAttribute(BRAND.labelAttribute, previous.label)
            if (previous.description === null || previous.description === undefined) button.removeAttribute(BRAND.descriptionAttribute)
            else button.setAttribute(BRAND.descriptionAttribute, previous.description)
            if (previous.shortcuts !== null && previous.shortcuts !== undefined) button.setAttribute(BRAND.shortcutAttribute, previous.shortcuts)
            if (previous.title === null || previous.title === undefined) button.removeAttribute(BRAND.titleAttribute)
            else button.setAttribute(BRAND.titleAttribute, previous.title)
            buttonRef.current = null
          }
        }, [])
        // The status is written again when it changes; the watcher's guard keeps it from looping.
        React.useEffect(() => {
          const button = buttonRef.current
          if (button && button.getAttribute(BRAND.descriptionAttribute) !== mark.status) button.setAttribute(BRAND.descriptionAttribute, mark.status)
        }, [mark.status])
        // A click before the session list carried the manager was refused; retry once the list does.
        React.useEffect(() => {
          const sessionId = pendingOpen.current
          if (sessionId === null || sessionId !== mark.managerId || !mark.listed || opening.current) return
          const shown = ctx.uiSession?.adapter?.current?.getSnapshot?.()?.key
          if (shown === sessionId) { pendingOpen.current = null; return }
          opening.current = true
          void activate(ctx, sessionId).then((ok) => {
            opening.current = false
            if (ok) pendingOpen.current = null
          })
        }, [mark.listed, mark.managerId])
        return h('span', { ref, className: C.name, style: accentStyle(mark), 'data-fishball-logo-name': true, 'data-fishball-logo-state': mark.state },
          h('span', { className: C.word, 'data-fishball-logo-word': true }, BRAND.name),
          h('span', { className: C.tag, 'data-fishball-logo-tag': true }, BRAND.tag),
          h('span', { className: C.hidden, 'data-fishball-logo-status': mark.state }, mark.status))
      }
    }

    /** The part as a client plugin over fishball-ui's kit (client.js `kit`). */
    function brandPart(kit) {
      function apply(ctx) {
        const strip = kit.topicStream({
          topic: kit.topic.strip,
          valid: (next) => next !== null && typeof next === 'object' && typeof next.on === 'boolean',
          initial: INITIAL.strip,
        })
        /** The last strip frame that told main's drawing (appearanceDrawingTold), or null before one. */
        let told = null
        const drawing = () => {
          const { frame } = strip.get()
          if (frame !== INITIAL.strip && appearanceDrawingTold(frame)) told = frame
          return told
        }
        const sources = Object.freeze({
          strip, drawing,
          asks: kit.topicStream({
            topic: kit.topic.asks,
            valid: (next) => next !== null && typeof next === 'object' && Array.isArray(next.cards),
            initial: INITIAL.asks,
          }),
          // One for every mount of the mark and the name, so a mark mounted again (the rail) never waits again.
          settings: appearanceSettings(ctx.configForms, BRAND.settings, {
            heard: () => {
              const { frame, health } = strip.get()
              return drawing() !== null || health === kit.HEALTH.closed || (frame !== INITIAL.strip && !appearanceBoardAwaited(frame))
            },
            subscribe: strip.subscribe,
          }),
        })
        // The deck's motion for the light's replacement (BRAND.swap), filled once its chunks load.
        const cardMotion = kit.cardMotion(ctx, BRAND.classPrefix + ': motion')
        const Mark = makeMark(kit, ctx, sources, cardMotion)
        const Name = makeName(kit, ctx, sources)
        ctx.effect(() => kit.mountStyle(C.id, css), BRAND.classPrefix + ': styles')
        ctx.effect(() => kit.whilePage((fail) => {
          // inject may return a waiting controller. Catch at registration, before the SDK can
          // retire just this slot and rethrow on a microtask, leaving the sibling live.
          const inject = (name, Component) => {
            let failed = false
            const stop = ctx.slots.inject(name, () => {
              if (failed) return
              try { return ctx.slots.register({ name, priority: BRAND.priority }, Component) }
              catch (error) { failed = true; fail(error) }
            })
            // The renderer records this declaration's effect *after* our callback returns. On a
            // deferred failure let it finish before stopping this controller, or that effect leaks.
            // The observer and the sibling still stop synchronously; no retry can register here.
            return () => { if (failed) queueMicrotask(stop); else stop() }
          }
          const disposeMark = inject(BRAND.markSlot, Mark)
          try {
            const disposeName = inject(BRAND.nameSlot, Name)
            return () => { try { disposeName() } finally { disposeMark() } }
          } catch (error) {
            disposeMark()
            throw error
          }
        }, error => ctx.logger?.warn?.(BRAND.classPrefix, error)), BRAND.classPrefix + ': brand slots')
      }
      return Object.freeze({ name: 'fishball-ui: brand', inject: ['slots', 'locale', 'sessions', 'uiSession', 'uiWorkspace', 'layout', 'configForms'], apply })
    }

    return { brandPart }
  },
})
