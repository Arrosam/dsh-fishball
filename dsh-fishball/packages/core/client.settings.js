/**
 * fishball-core's own settings page, browser half (task F-SETTINGS; requirements 1.34 item 4; R-FB-03 as amended
 * by 1.33 Q-B2). A package-local chunk of core's client (client.js starts `settingsPlugin(kit)` once this chunk
 * and the settings kit, client.settings-kit.js, are loaded).
 *
 * The settings redesign (docs/design/settings-redesign, approved 2026-12-06; contracts in IMPLEMENTATION.md):
 * one page, the same in both hosts (Fishball → Settings → Fishball, and Plugins → fishball-core), as five tabs:
 * - General: the DSH default model and effort Fishball follows, the task sessions' own model, the main session's appearance
 *   (icon and theme colour) with its sidebar preview, the identity (name, id);
 * - Connections: the DSH targets (MULTI-1: add, per target its URL, its own write-only token, Connect / Cancel /
 *   Retry, Remove; a URL change to another endpoint and a removal ask first, Q07), in a hosted child the Exposed
 *   URL with its Test and the Fishball port, the quick access URL and the client metadata URL, and the bounds on a
 *   target's own tool text (SEC-M1);
 * - Approvals & wake: the high-risk switch, the wake delay and the notice journal's limits;
 * - Add-ons: the cards other packages register into this page's add-on slot (heartbeat);
 * - Plugins: Fishball's own plugins with their switches.
 * Saving follows the kit's rule: switches, segmented controls and selects outside staged cards save at once
 * through DSH's own form (configForms); text and number fields are staged per card. A token goes to DSH's
 * credential store under its target's reference only; the targets go through core's target routes.
 */
window.__ModuleLoader__.load({
  id: 'fishball-core',
  chunk: 'client.settings.js',
  factory(require) {
    const React = require('react')
    const { Modal, IconPlusOutlineRegular, IconRightUpOutlineRegular } = require('@deepseek-ai/dsh-client-ui-primitives')
    const h = React.createElement

    // Copied from fishball-ui's src/drawn-icon.js and src/main-appearance.js by scripts/client-stamps.mjs: edit them there.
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

    /**
     * Names this page shares with the Node side. A browser chunk cannot import core's Node modules, so each is
     * restated here from its one owner (keep them in step):
     * - `bundle`: core's bundle name (`GUARDS.bundleName`), the plugin page's slot key;
     * - `namespace`: core's row settings namespace (`SETTINGS.namespace`); nested paths as the row's Config;
     * - `tokenRef`: a target's token entry (MULTI-0 `TARGETS.credentials`, `HOSTED_IMPORT.credentialRef`);
     * - `targets`: `fishball-shared/ui-seam` `SEAM_TARGETS`; `connectState` / `configuration`: K3a `CONNECT`;
     * - `wake`: `contracts/constants.js` `WAKE_QUEUE.delay`; `highRisk`: src/asks/high-risk.js; `appearance`: src/settings/constants.js
     *   `APPEARANCE` (the main-appearance region's MAIN_APPEARANCE `setting`);
     * - `toolText`: src/bridge/constants.js `TOOL_TEXT`;
     * - `noticeJournal`: src/manager/journal-limits.js `NOTICE_JOURNAL`;
     * - `exposure`: the Quick access URL Test route (src/exposure/routes.js);
     * - `hosted`: the instance's child-side row namespace and its launch routes (IMPLEMENTATION.md, Instance).
     */
    const SHARED = Object.freeze({
      bundle: 'fishball-core',
      namespace: 'fishball-core',
      tokenRef: Object.freeze({ parentId: 'parent', parent: 'DSH_AGENT_TOKEN', prefix: 'FISHBALL_TARGET_TOKEN_', separator: '__', replaced: '-', replacement: '_' }),
      targets: Object.freeze({
        list: 'api/fishball/targets', connect: 'api/fishball/targets/connect', cancel: 'api/fishball/targets/cancel', retry: 'api/fishball/targets/retry',
        add: 'api/fishball/targets/add', remove: 'api/fishball/targets/remove', url: 'api/fishball/targets/url',
        targetIdField: 'targetId', fields: Object.freeze({ url: 'url', confirmed: 'confirmed' }),
        kind: Object.freeze({ parent: 'parent', remote: 'remote' }),
        state: Object.freeze({ connected: 'connected', connecting: 'connecting', failed: 'failed', notSet: 'not-set' }),
        refusal: Object.freeze({ unknownTarget: 'unknown-target', targetDuplicate: 'target-duplicate', targetReserved: 'target-reserved', confirmationRequired: 'confirmation-required' }),
        snapshotVersion: 1,
      }),
      linkCode: Object.freeze({ insecure: 'target-insecure', invalid: 'target-invalid' }),
      control: Object.freeze({ connect: 'connect', cancel: 'cancel' }),
      connectState: Object.freeze({ needsConfiguration: 'needs-configuration', needsAuthorization: 'needs-authorization', authorizing: 'authorizing', authorized: 'authorized', failed: 'failed' }),
      configuration: Object.freeze(['metadata-url-missing', 'metadata-url-not-https', 'metadata-url-root-path', 'not-a-connector', 'web-callback-insecure']),
      path: Object.freeze({
        clientMetadataUrl: Object.freeze(['connect', 'clientMetadataUrl']),
        identityName: Object.freeze(['identity', 'name']),
        identityId: Object.freeze(['identity', 'id']),
        quickAccessUrl: Object.freeze(['quickAccessUrl']),
        highRisk: Object.freeze(['approvals', 'highRiskNeedsUser']),
        appearanceIcon: Object.freeze([MAIN_APPEARANCE.setting, MAIN_APPEARANCE.field.icon]),
        appearanceColor: Object.freeze([MAIN_APPEARANCE.setting, MAIN_APPEARANCE.field.color]),
        /** src/settings/constants.js `TASK_MODEL_SETTING`; its fields are `defaultModel.fields`' names. */
        taskModel: Object.freeze(['taskModel']),
        wake: Object.freeze(['wake']),
        toolText: Object.freeze(['toolText']),
        checkTools: Object.freeze(['checkTools']),
        noticeJournal: Object.freeze(['noticeJournal']),
      }),
      highRiskDefault: true,
      wake: Object.freeze({
        delay: 'quietWindowSeconds', minSeconds: 0, maxSeconds: 2_147_483,
        defaults: Object.freeze({ quietWindowSeconds: 10 }),
      }),
      /** SEC-M1: src/bridge/constants.js `TOOL_TEXT` (its defaults, keep them in step; the smallest values are the n0 / n1 rules). */
      toolText: Object.freeze({
        descriptionChars: 'descriptionChars', schemaChars: 'schemaChars',
        defaults: Object.freeze({ descriptionChars: 2000, schemaChars: 8000 }),
      }),
      noticeJournal: Object.freeze({
        keys: 'keys', slackPercent: 'slackPercent', maxMiB: 'maxMiB',
        defaults: Object.freeze({ keys: 10000, slackPercent: 25, maxMiB: 128 }),
      }),
      /** src/manager/check-constants.js `CHECK_SESSION.route`: the connected tools' names, and what they all start with. */
      checkTools: 'api/fishball/check-tools', connectedPrefix: 'mcp__',
      exposure: Object.freeze({ test: 'api/fishball/exposure/test' }),
      /** DSH's own default-model settings row (dsh-base row id `agent-default-model`); Fishball follows it. */
      defaultModel: Object.freeze({ namespace: 'agent-default-model', fields: Object.freeze({ provider: 'provider', model: 'model', reasoningEffort: 'reasoningEffort' }) }),
      hosted: Object.freeze({
        namespace: 'dsh-instance-child', launch: 'api/dsh-instance-child/launch', restart: 'api/dsh-instance-child/restart',
        // The launch answer's field naming the --trusted-host this start passed, and the restart refusals with shipped words.
        trustedHost: 'trustedHost', refusals: Object.freeze(['busy', 'recovery-required']),
      }),
      /**
       * fishball-taskboard's public routes and row (amenities/taskboard src/constants.js ROUTE; restated, keep in
       * step). The task board's Add-ons card is drawn here, from its routes, so the task board package itself is
       * not changed by the redesign; its own gear screen keeps working.
       */
      taskboard: Object.freeze({
        row: 'fishball-taskboard', board: 'api/fishball-taskboard/board', models: 'api/fishball-taskboard/models', settings: 'api/fishball-taskboard/settings',
        modelKey: 'updaterModel',
      }),
    })
    /** The Connect control's own word for "no answer from the route" (not a `CONNECT.state`). */
    const CONNECT_UNAVAILABLE = 'unavailable'
    const PAGE = Object.freeze({
      locale: 'fishball-core-settings',
      kit: 'fishball-core-settings-kit',
      slot: Object.freeze({
        bundle: 'plugins.bundle.config', editor: 'fishball.settings.editor',
        // DSH child slots are named globally even when their parents are in different surfaces, so each host has its own.

      }),
      childSlot: Object.freeze({ kind: 'list', scope: 'root' }),
      editorOrder: 10,
      /** The task board card's place among the add-on cards (heartbeat 10). */
      taskboardOrder: 30,
      /** The design's empty choice of a feature model with no default (mockup.js sel(['—', …])). */
      noModel: '—',
      /** `plugins.bundle.config` names a summary view in its props contract; only `page` is rendered today. */
      summary: 'summary',
      mutate: Object.freeze({ set: 'set', unset: 'unset' }),
      request: Object.freeze({
        read: Object.freeze({ method: 'GET', credentials: 'same-origin', cache: 'no-store' }),
        post: Object.freeze({ method: 'POST', credentials: 'same-origin', cache: 'no-store', headers: Object.freeze({ 'content-type': 'application/json' }) }),
      }),
      connect: Object.freeze({
        outcome: Object.freeze({ authorized: 'authorized', approvalUrl: 'approval-url', needsConfiguration: 'needs-configuration' }),
        /** The approval page opens in a new tab with no link back (noopener); its URL is also shown as a link. */
        open: Object.freeze({ target: '_blank', features: 'noopener', rel: 'noopener noreferrer' }),
        reread: 'focus',
        unavailable: CONNECT_UNAVAILABLE,
      }),
      /** The most references one `remote.credentials.describe` takes (MAX_DESCRIBE_REFS, both SDKs). */
      describeBatch: 64,
      credentialChanged: 'credentials/reference-updated',
      targetTone: Object.freeze({ connected: 'ok', connecting: 'busy', failed: 'bad', 'not-set': 'idle' }),
      connectPrimary: Object.freeze([SHARED.connectState.needsAuthorization, SHARED.connectState.failed]),
      button: Object.freeze({ primary: 'primary', outline: 'outline', ghost: 'ghost', size: 'sm' }),
      icon: 14,
      section: Object.freeze({ general: 'general', connections: 'connections', approvals: 'approvals', addons: 'addons', plugins: 'plugins' }),
      testTone: Object.freeze({ reachable: 'ok', unreachable: 'bad', 'not-fishball': 'warn', 'blocks-framing': 'warn' }),
      /** The design's add-target placeholder (mockup.js addTargetPanel). */
      addPlaceholder: 'https://host/api/agent/mcp',
      tokenPlaceholder: '•••',
      /** The loopback names the child already admits (no --trusted-host needed). */
      loopback: Object.freeze(['localhost', '127.0.0.1', '[::1]']),
      remotePlugins: 'remote.pluginManager',
      navigation: 'pluginNavigation',
    })
    /** Shipped words this page still uses (refusals, confirmations, Connect alerts, target states). New words are the kit's. */
    const en = {
      'name.unavailable': 'Name unavailable',
      'state.connected': 'Connected', 'state.connecting': 'Connecting', 'state.failed': 'Failed', 'state.not-set': 'Not set',
      targetsUnavailable: 'The targets are not available right now.',
      'refusal.target-duplicate': 'That URL is already in the list.',
      'refusal.target-invalid': 'Not a valid MCP URL.',
      'refusal.target-insecure': 'Only a loopback URL may use http; use https.',
      'refusal.target-reserved': 'This target cannot be changed here.',
      'refusal.unknown-target': 'That target is no longer in the list.',
      'refusal.unknown': 'The change was not made ({code}).',
      removeTitle: 'Remove {name}?',
      removeText: 'Its waiting cards are voided and its saved token is deleted. Its history stays, read-only. Nothing is sent to the DSH.',
      urlTitle: 'Change the URL of {name}?',
      urlText: 'This is another endpoint: Fishball connects anew. Its waiting cards are voided and its saved token is deleted. Its history stays, read-only.',
      confirmRemove: 'Remove', confirmUrl: 'Change URL', close: 'Close', cancel: 'Cancel',
      'connect.unavailable': 'Connect is not available right now.',
      'connect.openApproval': 'Open the approval page',
      'config.metadata-url-missing': 'Set the client metadata URL first.',
      'config.metadata-url-not-https': 'The client metadata URL must use https.',
      'config.metadata-url-root-path': 'The client metadata URL needs a path, not just a host.',
      'config.not-a-connector': 'The target is not a DSH connector.',
      'config.web-callback-insecure': 'Connect from this address needs https.',
      'config.unknown': 'Connect needs configuration ({code}).',
      // dsh-instance's shipped restart refusals (client.status.js), restated: the child's restart route answers the same codes.
      'restartRefused.busy': 'A Fishball plugin change is still running. Wait for it, then restart.',
      'restartRefused.recovery-required': 'A failed plugin update left Fishball\'s plugin files unverified. Use Check for updates on Plugins → Fishball first.',
      // The main session's appearance card (docs/design/main-session-appearance).
      'appearance.title': 'Fishball appearance', 'appearance.iconLegend': 'Icon', 'appearance.colorLegend': 'Theme color', 'appearance.hex': 'Hex color',
      'appearance.hexInvalid': 'Invalid hex. Use #RGB or #RRGGBB.', 'appearance.preview': 'Sidebar preview',
      'appearance.projectSessions': 'Project sessions', 'appearance.mainSession': 'Everything', 'appearance.mainTime': '10:42',
      'appearance.sampleDesign': 'Design system and components', 'appearance.sampleDesignTime': '09:18',
      'appearance.sampleNotes': 'Research notes', 'appearance.sampleNotesTime': 'Mon', 'appearance.sampleLaunch': 'Launch plan', 'appearance.sampleLaunchTime': 'Fri',
      'appearance.icon.fishball': 'Fishball', 'appearance.icon.chat': 'Chat', 'appearance.icon.folder': 'Folder', 'appearance.icon.flag': 'Flag',
      'appearance.icon.rocket': 'Rocket', 'appearance.icon.book': 'Book', 'appearance.icon.wrench': 'Wrench', 'appearance.icon.flask': 'Flask', 'appearance.icon.drawing': 'Session drawing',
      'appearance.color.magenta': 'Magenta', 'appearance.color.coral': 'Coral', 'appearance.color.amber': 'Amber', 'appearance.color.leaf': 'Leaf', 'appearance.color.mint': 'Mint',
      'appearance.color.blue': 'Blue', 'appearance.color.violet': 'Violet', 'appearance.color.slate': 'Slate', 'appearance.color.custom': 'Custom',
      'appearance.clean': 'Up to date', 'appearance.dirty': 'Unsaved changes', 'appearance.saved': 'Saved', 'appearance.failed': 'Not saved. Try again.',
      'appearance.stale': 'Changed elsewhere. Check before saving.',
      saveFailed: 'The deployment did not accept these values; they were left for you to correct.',
    }
    const zh = {
      'name.unavailable': '名称不可用',
      'state.connected': '已连接', 'state.connecting': '连接中', 'state.failed': '失败', 'state.not-set': '未设置',
      targetsUnavailable: '目标现在不可用。',
      'refusal.target-duplicate': '这个地址已经在列表中。',
      'refusal.target-invalid': '不是有效的 MCP 地址。',
      'refusal.target-insecure': '只有本机地址可以使用 http；请使用 https。',
      'refusal.target-reserved': '这个目标不能在这里更改。',
      'refusal.unknown-target': '这个目标已经不在列表中。',
      'refusal.unknown': '没有完成更改（{code}）。',
      removeTitle: '移除 {name}？',
      removeText: '它等待中的卡片会作废，保存的 token 会删除。它的历史会保留，只读。不会向这个 DSH 发送任何内容。',
      urlTitle: '更改 {name} 的地址？',
      urlText: '这是另一个端点：Fishball 会重新连接。它等待中的卡片会作废，保存的 token 会删除。它的历史会保留，只读。',
      confirmRemove: '移除', confirmUrl: '更改地址', close: '关闭', cancel: '取消',
      'connect.unavailable': 'Connect 现在不可用。',
      'connect.openApproval': '打开授权页面',
      'config.metadata-url-missing': '请先设置客户端元数据地址。',
      'config.metadata-url-not-https': '客户端元数据地址必须使用 https。',
      'config.metadata-url-root-path': '客户端元数据地址需要路径，不能只有主机。',
      'config.not-a-connector': '目标不是 DSH connector。',
      'config.web-callback-insecure': '从这个地址使用 Connect 需要 https。',
      'config.unknown': 'Connect 需要先完成配置（{code}）。',
      'restartRefused.busy': 'Fishball 插件更改仍在进行。请等它结束后再重启。',
      'restartRefused.recovery-required': '一次失败的插件更新使 Fishball 的插件文件处于未验证状态。请先在“插件 → Fishball”中使用“检查更新”。',
      'appearance.title': 'Fishball 外观', 'appearance.iconLegend': '图标', 'appearance.colorLegend': '主题色', 'appearance.hex': '十六进制颜色',
      'appearance.hexInvalid': '无效的颜色值。请使用 #RGB 或 #RRGGBB。', 'appearance.preview': '侧栏预览',
      'appearance.projectSessions': '项目会话', 'appearance.mainSession': 'Everything', 'appearance.mainTime': '10:42',
      'appearance.sampleDesign': '设计系统与组件', 'appearance.sampleDesignTime': '09:18',
      'appearance.sampleNotes': '调研笔记', 'appearance.sampleNotesTime': '周一', 'appearance.sampleLaunch': '发布计划', 'appearance.sampleLaunchTime': '周五',
      'appearance.icon.fishball': 'Fishball', 'appearance.icon.chat': '对话', 'appearance.icon.folder': '文件夹', 'appearance.icon.flag': '旗帜',
      'appearance.icon.rocket': '火箭', 'appearance.icon.book': '书', 'appearance.icon.wrench': '扳手', 'appearance.icon.flask': '烧瓶', 'appearance.icon.drawing': '会话绘图',
      'appearance.color.magenta': '洋红', 'appearance.color.coral': '珊瑚红', 'appearance.color.amber': '琥珀', 'appearance.color.leaf': '叶绿', 'appearance.color.mint': '薄荷',
      'appearance.color.blue': '蓝', 'appearance.color.violet': '紫罗兰', 'appearance.color.slate': '岩灰', 'appearance.color.custom': '自定义',
      'appearance.clean': '已是最新', 'appearance.dirty': '有未保存的更改', 'appearance.saved': '已保存', 'appearance.failed': '未保存，请重试。',
      'appearance.stale': '已在别处更改，保存前请核对。',
      saveFailed: '部署没有接受这些值；它们已保留，供你修改。',
    }

    // ---------------------------------------------------------------- pure helpers

    const isObject = (node) => node !== null && typeof node === 'object'
    const at = (value, path) => path.reduce((node, key) => (isObject(node) ? node[key] : undefined), value)
    const text = (value) => (typeof value === 'string' ? value : value === undefined || value === null ? '' : String(value))
    /** One form op for a path: '' or undefined clears it (absent = the default). */
    const op = (path, value) => (value === '' || value === undefined ? { op: PAGE.mutate.unset, path: [...path] } : { op: PAGE.mutate.set, path: [...path], value })

    /** A target's token entry reference: the parent's import, or the target epoch's own. */
    const tokenRefOf = (target) => (target.targetId === SHARED.tokenRef.parentId ? SHARED.tokenRef.parent
      : (SHARED.tokenRef.prefix + target.targetId + SHARED.tokenRef.separator + target.endpointEpoch).split(SHARED.tokenRef.replaced).join(SHARED.tokenRef.replacement))

    /** One call of a page-relative route; `undefined` for no answer or a body that is no JSON object. */
    async function request(path, body) {
      try {
        const init = body === undefined ? PAGE.request.read : { ...PAGE.request.post, body: JSON.stringify(body) }
        const response = await fetch(new URL(path, document.baseURI), init)
        const answer = await response.json()
        return isObject(answer) ? answer : undefined
      } catch { return undefined }
    }

    async function remoteResult(call) {
      try {
        const answer = await call()
        return answer?.ok === true ? answer : undefined
      } catch { return undefined }
    }

    /** One Connect press's answer as `{notice, approvalUrl}` (pure; the caller opens the page). */
    function pressResult(answer) {
      const { outcome } = PAGE.connect
      if (answer?.outcome === outcome.authorized) return {}
      if (answer?.outcome === outcome.approvalUrl && typeof answer.url === 'string') return { approvalUrl: answer.url }
      return { notice: answer?.outcome === outcome.needsConfiguration && typeof answer.code === 'string' ? answer.code : PAGE.connect.unavailable }
    }

    /** The message of a refused target action (`{ok: false, code}`), or null for success. */
    function refusalText(t, result) {
      if (result?.ok === true) return null
      const code = typeof result?.code === 'string' ? result.code : PAGE.connect.unavailable
      if (code === PAGE.connect.unavailable) return t('targetsUnavailable')
      return [...Object.values(SHARED.targets.refusal), ...Object.values(SHARED.linkCode)].includes(code) ? t('refusal.' + code) : t('refusal.unknown', { code })
    }

    /** The Connect alert of one target: a press's own refusal first, else its status's configuration code. */
    function connectAlert(t, connect, notice) {
      const state = connect?.state ?? PAGE.connect.unavailable
      const code = notice ?? (state === SHARED.connectState.needsConfiguration ? connect.code : null)
      if (typeof code !== 'string') return null
      if (code === PAGE.connect.unavailable) return t('connect.unavailable')
      return SHARED.configuration.includes(code) ? t('config.' + code) : t('config.unknown', { code })
    }

    const statusKey = (connect) => JSON.stringify([connect?.state ?? CONNECT_UNAVAILABLE, connect?.code ?? null])

    // ---------------------------------------------------------------- data hooks

    /** A form's live snapshot. */
    const useForm = (form) => React.useSyncExternalStore((listener) => form.subscribe(listener), () => form.getSnapshot())

    /**
     * A page-relative GET, read on mount, on window focus and on `refresh()`; `undefined` while unanswered,
     * `null` when unavailable. Only the latest read publishes, and nothing settles after unmount.
     */
    function useRoute(path, accept, enabled = true) {
      const [snapshot, setSnapshot] = React.useState(undefined)
      const sequence = React.useRef(0)
      const mounted = React.useRef(true)
      const read = React.useCallback(async () => {
        if (!enabled) return
        const mine = ++sequence.current
        const answer = await request(path)
        if (!mounted.current || mine !== sequence.current) return
        setSnapshot(accept(answer) ? answer : null)
      }, [path, enabled])
      /** An action began: an older read never publishes over the action's own follow-up read. */
      const invalidate = React.useCallback(() => { ++sequence.current }, [])
      React.useEffect(() => {
        mounted.current = true
        void read()
        window.addEventListener(PAGE.connect.reread, read)
        return () => { mounted.current = false; window.removeEventListener(PAGE.connect.reread, read) }
      }, [read])
      return [snapshot, read, invalidate]
    }
    const isTargets = (answer) => answer?.version === SHARED.targets.snapshotVersion && Array.isArray(answer.targets)
    const isLaunch = isObject

    /**
     * The token entries' store: whether a token waits under each reference (DSH's describe, never the value),
     * and its write. A value lives only in its field's draft until saved, then goes to DSH's credential store
     * under that target's reference and nowhere else.
     */
    function tokenStore(credentials) {
      let state = Object.freeze({})
      let refs = Object.freeze([])
      let sequence = 0
      const listeners = new Set()
      const read = async () => {
        const mine = ++sequence
        const batches = []
        for (let index = 0; index < refs.length; index += PAGE.describeBatch) batches.push(refs.slice(index, index + PAGE.describeBatch))
        const answers = await Promise.all(batches.map((batch) => remoteResult(() => credentials.describe(batch))))
        if (mine !== sequence) return
        const views = Object.assign({}, ...answers.map((answer) => answer?.value ?? {}))
        state = Object.freeze(Object.fromEntries(refs.map((ref) => [ref, Object.freeze({ configured: views[ref]?.configured === true, writable: views[ref]?.writable !== false })])))
        listeners.forEach((listener) => listener())
      }
      return {
        get: () => state,
        subscribe: (listener) => { listeners.add(listener); return () => listeners.delete(listener) },
        track(next) {
          if (next.length === refs.length && next.every((ref, index) => ref === refs[index])) return
          refs = Object.freeze([...next])
          void read()
        },
        knows: (ref) => refs.includes(ref),
        read,
        async write(ref, value) {
          const written = (await remoteResult(() => credentials.set(ref, value))) !== undefined
          await read()
          return written
        },
      }
    }

    /** A confirmation in DSH's own Modal (Q07): `ask(dialog)` resolves true only after its confirm button. */
    function useConfirm(kit, t) {
      const [dialog, setDialog] = React.useState(null)
      const ask = (next) => new Promise((resolve) => setDialog({ ...next, resolve }))
      const close = (answer) => { dialog?.resolve(answer); setDialog(null) }
      const element = dialog === null ? null : h(ConfirmDialog, { kit, t, ...dialog, onCancel: () => close(false), onConfirm: () => close(true) })
      return [ask, element]
    }
    function ConfirmDialog({ kit, t, title, text: description, confirmLabel, onConfirm, onCancel }) {
      return h(Modal, {
        open: true, onClose: onCancel, title, closeLabel: t('close'), description,
        footer: h(React.Fragment, null,
          h(kit.Button, { variant: PAGE.button.outline, onClick: onCancel }, t('cancel')),
          h(kit.Button, { variant: PAGE.button.primary, onClick: onConfirm, 'data-fishball-confirm': true }, confirmLabel)),
      })
    }

    // ---------------------------------------------------------------- the page

    /** One DSH settings form, its values and card state; `write` saves nested paths through DSH at once. */
    function useConfigForm(ctx, kit, namespace) {
      const form = React.useMemo(() => ctx.configForms.get(namespace), [ctx, namespace])
      const snapshot = useForm(form)
      const state = kit.formCardState(snapshot)
      /** Writes several nested paths in one save; true when DSH accepted them. */
      const write = async (ops) => {
        try { return Boolean(await form.mutate(ops)) } catch { return false }
      }
      return { form, value: snapshot.value ?? {}, state, disabled: state !== undefined, write }
    }

    /** Everything a card needs: the kit, words, the form and its state. */
    function useCardContext(ctx, kit, t) {
      return { ctx, kit, t, ...useConfigForm(ctx, kit, SHARED.namespace) }
    }

    /** A card whose control saves at once, with its ✓ Saved and a failed-save line; `write` defaults to the card's own form. */
    function useImmediate(card, write = card.write) {
      const [saved, flash] = card.kit.useSavedFlash()
      const [accepted, setAccepted] = React.useState(null)
      const save = async (ops) => {
        // A second save can start before the previous Saved flash expires.
        setAccepted(null)
        const ok = await write(ops)
        setAccepted(ok)
        if (ok) flash()
        return ok
      }
      const error = accepted === false ? h(card.kit.FieldError, { text: card.t('saveFailed') }) : null
      return { saved: saved && accepted === true, save, error }
    }

    /** A staged card over plain text fields at nested paths (identity, links, advanced). */
    /** A card of staged text fields; a field's optional `Action` component sits beside its input (`{kit, staged, field}`). */
    function TextCard({ card, k, id, fields }) {
      const { kit, value } = card
      const staged = kit.useStaged({
        id, values: Object.fromEntries(fields.map((field) => [field.name, text(at(value, field.path))])),
        rules: Object.fromEntries(fields.map((field) => [field.name, field.rule])),
        save: async (draft) => (await card.write(fields.map((field) => op(field.path, draft[field.name])))) || { [fields[0].name]: card.t('saveFailed') },
      })
      return h(kit.Card, { k, state: card.state, dirty: staged.dirty, saved: staged.saved, footer: staged.footer },
        fields.map((field) => h(kit.StagedRow, { key: field.name, k: field.k, staged, field: field.name, inputProps: { disabled: card.disabled, placeholder: field.placeholder } },
          field.Action && h(field.Action, { kit, staged, field: field.name }))))
    }

    // ---- General

    /** A saved selection (DSH's default, the task-session model) as the model control's value, or undefined when incomplete. */
    function modelSelection(value) {
      const F = SHARED.defaultModel.fields
      if (!isObject(value) || typeof value[F.provider] !== 'string' || value[F.provider] === ''
        || typeof value[F.model] !== 'string' || value[F.model] === '') return undefined
      return { provider: value[F.provider], model: value[F.model],
        ...(typeof value[F.reasoningEffort] === 'string' && value[F.reasoningEffort] !== '' ? { reasoningEffort: value[F.reasoningEffort] } : {}) }
    }

    /** The form ops that save `selection` under `base`; undefined clears every field. */
    const selectionOps = (base, selection) => Object.values(SHARED.defaultModel.fields).map((field) => op([...base, field], selection?.[field]))

    function ModelCard({ card }) {
      const { ctx, kit, t } = card
      const model = useConfigForm(ctx, kit, SHARED.defaultModel.namespace)
      const immediate = useImmediate({ kit, t, write: model.write })
      const state = model.state ?? card.state
      return h(kit.Card, { k: 'fb.card.model', state, saved: immediate.saved },
        h(kit.ModelRows, { k: 'fb.model', effortKey: 'fb.effort', value: modelSelection(model.value), disabled: model.disabled || card.disabled,
          onChange: (selection) => { if (selection !== undefined) void immediate.save(selectionOps([], selection)) } }),
        immediate.error)
    }

    /**
     * What `selection` runs as in DSH's catalog: its words, and whether the catalog lacks the model or its effort.
     * The words follow core's rule: an unsupported effort is the model's default (manager/session.js effectiveSelection), but
     * the owner's `own` choice for tasks is shown as saved, since it runs as that or not at all.
     */
    function effectiveView(kit, catalog, selection, own) {
      const choice = kit.modelChoices(catalog.value).find((entry) => entry.value === kit.modelValue(selection))
      const reasoning = choice?.reasoning
      const effort = reasoning?.efforts.find((entry) => entry.id === selection.reasoningEffort)
      const saved = selection.reasoningEffort
      const known = catalog.status === kit.catalog.ready
      return {
        words: [choice?.label ?? selection.provider + ' / ' + selection.model,
          effort?.name ?? (choice && !(own && saved !== undefined) ? reasoning && kit.copy.word('modelDefault') : saved)].filter(Boolean).join(' · '),
        unavailable: known && choice === undefined,
        droppedEffort: choice !== undefined && saved !== undefined && effort === undefined ? saved : undefined,
      }
    }

    /**
     * The task sessions' own model: unset follows main (the DSH default). Below the rows, the model in use and where
     * it comes from; a saved model or effort DSH does not offer is named here, never silently replaced.
     */
    function TaskModelCard({ card }) {
      const { ctx, kit } = card
      const main = useConfigForm(ctx, kit, SHARED.defaultModel.namespace)
      const catalog = kit.useModelCatalog()
      const immediate = useImmediate(card)
      const own = modelSelection(at(card.value, SHARED.path.taskModel))
      const inherited = own === undefined
      const effective = own ?? modelSelection(main.value)
      const view = effective && effectiveView(kit, catalog, effective, !inherited)
      const save = (selection) => void immediate.save(selectionOps(SHARED.path.taskModel, selection))
      return h(kit.Card, { k: 'fb.card.taskModel', state: card.state, saved: immediate.saved, 'data-fishball-task-model': true },
        h(kit.ModelRows, { k: 'fb.taskModel', effortKey: 'fb.taskEffort', value: own, disabled: card.disabled, unsetLabel: kit.copy.word('followMain'),
          effortUnsetLabel: kit.copy.word('modelDefault'), groups: catalog.value?.groups ?? [], status: catalog.status, onChange: save }),
        h(kit.Line, null,
          h(kit.StateLine, { tone: view?.unavailable || (!inherited && view?.droppedEffort !== undefined) ? 'bad' : 'idle', 'data-fishball-task-model-effective': true }, kit.copy.word('modelInUse', { model: view?.words ?? kit.copy.word('notSet') })),
          h(kit.KitTag, { tone: inherited ? 'plain' : 'accent', 'data-fishball-task-model-source': true }, kit.copy.word(inherited ? 'fromMain' : 'fromHere')),
          inherited ? null : h(kit.Button, { type: 'button', size: PAGE.button.size, variant: PAGE.button.outline, disabled: card.disabled, onClick: () => save(undefined) }, kit.copy.word('resetToMain'))),
        h(kit.FieldError, { text: !inherited && view.unavailable ? kit.copy.word('taskModelUnavailable') : null }),
        h(kit.FieldError, { text: !inherited && view.droppedEffort !== undefined ? kit.copy.word('effortUnsupported', { effort: view.droppedEffort }) : null }),
        immediate.error)
    }

    // ---- The main session's appearance (docs/design/main-session-appearance)

    /**
     * The card's own values. \`stream\`: fishball-ui's page stream service and core's strip topic and field
     * (fishball-ui client.js PAGE_STREAM \`client\` / \`topic.strip\`; core's strip frame \`mainIcon\`), restated: the
     * card reads main's latest drawing from it while mounted (opening the page's one stream if no Fishball page has). \`brand\`: fishball-ui's
     * wordmark and tag (client.brand.js BRAND \`name\` / \`tag\`), restated for the preview. \`narrowPx\`: the
     * card width at and below which the pickers and the preview stack (the design's 665px), and \`compactPx\` the one
     * at and below which the options' type, spacing and dots shrink once more (the design's 380px). \`sample\`: the
     * preview's other Project rows (the mockup's), whose icons never follow the draft.
     */
    const LOOK = Object.freeze({
      stream: Object.freeze({ client: 'fishballPageStream', topic: 'strip', field: 'mainIcon' }),
      brand: Object.freeze({ name: 'FISHBALL', tag: 'Deepseek Harness' }),
      narrowPx: 665,
      compactPx: 380,
      sample: Object.freeze([Object.freeze({ icon: 'folder', key: 'sampleDesign' }), Object.freeze({ icon: 'book', key: 'sampleNotes' }), Object.freeze({ icon: 'flag', key: 'sampleLaunch' })]),
      status: Object.freeze({ clean: 'clean', dirty: 'dirty', saving: 'saving', saved: 'saved', failed: 'failed', stale: 'stale' }),
      /** Glyphs of the card's own marks: the chosen tick, the preview's sidebar toggle and a choice's glyph size. */
      tick: 'M5 12l5 5L20 6', panel: 'M5 4h14q2 0 2 2v12q0 2-2 2H5q-2 0-2-2V6q0-2 2-2ZM9 4v16',
      /** The key that picks a focused radio (KeyboardEvent `key`). */
      pickKey: ' ',
      choicePx: 26, rowPx: 18, mainTilePx: 26, tickPx: 10, swatchTickPx: 16, panelPx: 16,
      /** The mockup's stroke weights of the tick and the sidebar toggle, and the tick's ink on a filled swatch. */
      stroke: Object.freeze({ tick: 3, panel: 1.8 }), swatchInk: '#fff',
      css: Object.freeze({
        root: 'fb-ap', columns: 'fb-ap-columns', group: 'fb-ap-group', legend: 'fb-ap-legend', icons: 'fb-ap-icons', palette: 'fb-ap-palette',
        pickers: 'fb-ap-pickers', radio: 'fb-ap-radio', choice: 'fb-ap-choice', wide: 'fb-ap-wide', wideCell: 'fb-ap-wide-cell', swatch: 'fb-ap-swatch', custom: 'fb-ap-custom', dot: 'fb-ap-dot', tick: 'fb-ap-tick',
        editor: 'fb-ap-editor', hex: 'fb-ap-hex', error: 'fb-ap-error', figure: 'fb-ap-figure', caption: 'fb-ap-caption', summary: 'fb-ap-summary',
        stage: 'fb-ap-stage', sidebar: 'fb-ap-sidebar', brand: 'fb-ap-brand', word: 'fb-ap-word', tag: 'fb-ap-tag', panel: 'fb-ap-panel',
        head: 'fb-ap-head', lead: 'fb-ap-lead', row: 'fb-ap-row', main: 'fb-ap-main', name: 'fb-ap-name', time: 'fb-ap-time', tile: 'fb-ap-tile',
        foot: 'fb-ap-foot', status: 'fb-ap-status', controls: 'fb-ap-controls',
      }),
      /** The tile's colours per mode (appearanceTileRules), and the mode's own accent pair the choices read. */
      vars: Object.freeze({
        light: Object.freeze({ surface: '--fb-ap-light-surface', ink: '--fb-ap-light-ink' }),
        dark: Object.freeze({ surface: '--fb-ap-dark-surface', ink: '--fb-ap-dark-ink' }),
        accent: '--fb-ap-accent', surface: '--fb-ap-surface', ink: '--fb-ap-ink',
      }),
      /** The mockup's tints of the accent: a chosen option's fill and the preview stage's ground, dots and border. */
      share: Object.freeze({ chosen: '9%', stage: '7%', dots: '24%', stageBorder: '13%' }),
    })
    const LOOK_CSS = (() => {
      const { css: K, vars: V, share } = LOOK
      const accent = 'var(' + V.accent + ')'
      const mix = (color, amount, base) => 'color-mix(in srgb,' + color + ' ' + amount + ',' + base + ')'
      const narrowChoice = '.' + K.choice + ':not(.' + K.wide + ')'
      const focus = 'outline:var(--dsw-focus-ring-width,2px) solid var(--dsw-focus-ring-color,var(--dsw-alias-state-business-primary));outline-offset:2px'
      return [
        '.' + K.root + '{container-type:inline-size;' + V.surface + ':var(' + V.light.surface + ');' + V.ink + ':var(' + V.light.ink + ')}',
        DRAWN_ICON.dark + ' .' + K.root + '{' + V.surface + ':var(' + V.dark.surface + ');' + V.ink + ':var(' + V.dark.ink + ')}',
        '.' + K.columns + '{display:grid;grid-template-columns:minmax(0,1.2fr) minmax(0,1fr);gap:24px;min-width:0}',
        '.' + K.pickers + '{min-width:0}',
        '.' + K.group + '{min-width:0;margin:0;padding:0;border:0}',
        '.' + K.group + '+.' + K.group + '{margin-top:20px}',
        '.' + K.legend + '{margin-bottom:10px;padding:0;font:var(--dsw-font-xs-strong-13)}',
        '.' + K.icons + ',.' + K.palette + '{display:grid;gap:8px;grid-template-columns:repeat(4,minmax(0,1fr))}',
        '.' + K.palette + '{grid-template-columns:repeat(3,minmax(0,1fr))}',
        '.' + K.root + ' label{position:relative;min-width:0;cursor:pointer}',
        // Native radios stay in the tab order and take arrows and Space; only their look is the option's.
        '.' + K.radio + '{position:absolute;width:1px;height:1px;margin:0;opacity:0}',
        '.' + K.radio + ':focus-visible+span{' + focus + '}',
        '.' + K.choice + ',.' + K.swatch + '{display:flex;align-items:center;box-sizing:border-box;border:.5px solid var(--dsw-alias-border-l4);border-radius:var(--dsw-radius-lg,10px);color:var(--dsw-alias-label-secondary);font:var(--dsw-font-xxs-12)}',
        '.' + K.choice + '{flex-direction:column;justify-content:center;gap:5px;min-height:68px;padding:8px 2px;text-align:center}',
        '.' + K.choice + '>svg{color:var(--dsw-alias-label-primary)}',
        '.' + K.choice + '>span{max-width:100%;overflow-wrap:anywhere}',
        '.' + K.wideCell + '{grid-column:1/-1}',
        '.' + K.wide + '{flex-direction:row;justify-content:flex-start;gap:12px;min-height:48px;padding:8px 30px 8px 14px;text-align:left;font:var(--dsw-font-xs-strong-13)}',
        // A label may break inside its swatch rather than overflow it on the narrowest cards.
        '.' + K.swatch + '{gap:8px;min-height:40px;padding:6px 10px;font:var(--dsw-font-xs-13);color:var(--dsw-alias-label-primary);overflow-wrap:anywhere}',
        'label:hover>.' + K.choice + ',label:hover>.' + K.swatch + '{background:var(--dsw-alias-interactive-bg-hover)}',
        // Chosen: the text, the outline and the tick together, never colour alone.
        '.' + K.radio + ':checked+span{color:var(--dsw-alias-label-primary);background:' + mix(accent, share.chosen, 'var(--dsw-alias-settings-card-fill)') + ';border-color:var(' + V.ink + ');box-shadow:inset 0 0 0 .5px var(' + V.ink + ')}',
        '.' + K.radio + ':checked+.' + K.choice + '>svg{color:var(' + V.ink + ')}',
        '.' + K.radio + ':checked+.' + K.swatch + '{font:var(--dsw-font-xs-strong-13)}',
        '.' + K.tick + '{display:none;position:absolute;top:6px;right:6px;padding:2px;border-radius:50%;background:var(' + V.ink + ');color:var(--dsw-alias-settings-card-fill);line-height:0}',
        '.' + K.wide + '>.' + K.tick + '{top:calc(50% - 7px);right:12px}',
        '.' + K.radio + ':checked+.' + K.choice + '>.' + K.tick + '{display:block}',
        '.' + K.dot + '{display:grid;place-items:center;flex:none;width:22px;height:22px;border-radius:50%;box-shadow:inset 0 0 0 1px color-mix(in srgb,var(--dsw-alias-label-primary) 10%,transparent);color:' + LOOK.swatchInk + '}',
        '.' + K.dot + '>svg{display:none}',
        '.' + K.radio + ':checked+.' + K.swatch + '>.' + K.dot + '>svg{display:block}',
        // Custom's dot is any colour, white included, so its tick sits on the card's paper in the primary ink (the mockup's).
        // border-box keeps that backing inside the swatchTickPx box: content-box would add the padding and cover the compact dot.
        '.' + K.radio + ':checked+.' + K.custom + '>.' + K.dot + '>svg{box-sizing:border-box;padding:2px;border-radius:50%;background:var(--dsw-alias-settings-card-fill);color:var(--dsw-alias-label-primary)}',
        '.' + K.editor + '{display:flex;align-items:center;flex-wrap:wrap;gap:8px 12px;margin-top:12px}',
        '.' + K.hex + '{width:112px;font-family:var(--dsw-font-markdown-code-font-family,ui-monospace,monospace)}',
        '.' + K.error + '{margin:0;color:var(--dsw-alias-state-error-primary);font:var(--dsw-font-xxs-12)}',
        '.' + K.figure + '{display:flex;flex-direction:column;min-width:0;margin:0}',
        '.' + K.caption + '{display:flex;align-items:center;justify-content:space-between;flex-wrap:wrap;gap:8px;margin-bottom:10px;font:var(--dsw-font-xs-strong-13)}',
        '.' + K.summary + '{color:var(--dsw-alias-label-secondary);font:var(--dsw-font-xxs-12)}',
        '.' + K.stage + '{flex:1;display:grid;place-items:center;grid-template-columns:minmax(0,1fr);min-height:260px;box-sizing:border-box;padding:20px 16px;border-radius:var(--dsw-radius-lg,12px);'
          + 'background-color:' + mix(accent, share.stage, 'var(--dsw-alias-bg-layer-2)') + ';background-image:radial-gradient(' + mix(accent, share.dots, 'transparent') + ' .8px,transparent .9px);background-size:14px 14px;'
          + 'border:.5px solid ' + mix(accent, share.stageBorder, 'var(--dsw-alias-border-l2)') + '}',
        '.' + K.sidebar + '{width:min(100%,256px);box-sizing:border-box;padding:16px 10px 12px;border-radius:14px;background:var(--dsw-alias-bg-layer-1);box-shadow:0 10px 22px -8px rgba(0,0,0,.18),0 0 0 .5px var(--dsw-alias-border-l2)}',
        '.' + K.brand + '{display:flex;align-items:center;gap:10px;padding:0 8px 20px;border-bottom:.5px solid var(--dsw-alias-border-l2)}',
        '.' + K.panel + '{margin-left:auto;color:var(--dsw-alias-label-secondary)}',
        // fishball-ui's wordmark and sticker (client.brand.js BRAND.wordmark / sticker), its hard shadow the accent.
        '.' + K.word + '{position:relative;top:-2px;font:900 18px/1 "Archivo","Helvetica Neue",Helvetica,Arial,sans-serif;letter-spacing:-.5px;white-space:nowrap}',
        '.' + K.tag + '{position:absolute;right:-16px;bottom:-9px;padding:0 4px;border-radius:1px;background:var(--dsw-alias-label-primary);color:var(--dsw-alias-label-primary-inverted);font:800 9px/11px Helvetica,Arial,sans-serif;letter-spacing:0;white-space:nowrap;'
          + 'box-shadow:0 0 0 1.5px var(--dsw-alias-label-primary-inverted),2px 2px 0 1.5px ' + accent + '}',
        '.' + K.head + '{padding:14px 10px 6px;color:var(--dsw-alias-label-tertiary);font:var(--dsw-font-xxs-strong-12)}',
        '.' + K.row + '{display:flex;align-items:center;gap:9px;height:38px;padding:0 10px;color:var(--dsw-alias-label-secondary);font:var(--dsw-font-xs-13)}',
        '.' + K.lead + '{padding:6px 0;border-bottom:.5px solid var(--dsw-alias-border-l2)}',
        '.' + K.main + '{height:44px;border-radius:var(--dsw-radius-md);background:var(--dsw-alias-interactive-bg-active);color:var(--dsw-alias-label-primary);font:var(--dsw-font-xs-strong-13);font-size:15px}',
        '.' + K.name + '{flex:1;min-width:0;overflow:hidden;text-overflow:ellipsis;white-space:nowrap}',
        '.' + K.time + '{flex:none;color:var(--dsw-alias-label-tertiary);font:var(--dsw-font-xxs-12)}',
        ...appearanceTileRules({ tileClass: K.tile, vars: V }),
        '.' + K.foot + '{display:flex;align-items:center;flex-wrap:wrap;gap:10px;padding:10px 16px;border-top:.5px solid var(--dsw-alias-settings-card-stroke)}',
        '.' + K.status + '{color:var(--dsw-alias-label-secondary);font:var(--dsw-font-xxs-12)}',
        '.' + K.status + ':focus-visible{' + focus + '}',
        '.' + K.controls + '{display:flex;gap:8px;margin-left:auto}',
        // Narrow: pickers over the preview, and the preview keeps only the brand and the main session; the options'
        // type, spacing and glyphs shrink as the mockup's (index.html, 665px and 380px). The wide Session drawing row
        // keeps its own height, padding, type and tick (narrowChoice).
        '@container (max-width:' + LOOK.narrowPx + 'px){.' + K.columns + '{grid-template-columns:minmax(0,1fr);gap:18px}.' + K.stage + '{min-height:0;padding:14px}'
          + '.' + K.row + ':not(.' + K.main + '),.' + K.head + '{display:none}.' + K.lead + '{padding:8px 0 0;border-bottom:0}.' + K.icons + '{gap:6px}'
          + '.' + K.sidebar + '{padding:13px 8px 8px}.' + K.brand + '{padding-bottom:18px}.' + K.group + '+.' + K.group + '{margin-top:16px}'
          + narrowChoice + '{min-height:60px;padding:6px 0}.' + K.choice + '>svg{width:22px;height:22px}' + narrowChoice + '>.' + K.tick + '{top:3px;right:3px}'
          + '.' + K.swatch + '{gap:6px;padding-inline:7px;font:var(--dsw-font-xxs-12)}.' + K.radio + ':checked+.' + K.swatch + '{font:var(--dsw-font-xxs-strong-12)}}',
        '@container (max-width:' + LOOK.compactPx + 'px){' + narrowChoice + '{font:var(--dsw-font-xxxs-11)}.' + K.palette + '{gap:6px}.' + K.stage + '{padding:10px}.' + K.tick + '{padding:1px}.' + K.panel + '{display:none}'
          + '.' + K.swatch + '{gap:5px;padding:5px;font:var(--dsw-font-xxxs-11)}.' + K.radio + ':checked+.' + K.swatch + '{font:var(--dsw-font-xxxs-strong-11)}.' + K.dot + '{width:18px;height:18px}}',
      ].join('\n')
    })()
    const AppearanceTile = appearanceTileView(h, { tileClass: LOOK.css.tile, vars: LOOK.vars })
    const presetGlyph = (icon) => ({ viewBox: MAIN_APPEARANCE.viewBox, shapes: MAIN_APPEARANCE.glyphs[icon] })
    const Tick = ({ size }) => h('svg', { width: size, height: size, viewBox: MAIN_APPEARANCE.viewBox.join(' '), 'aria-hidden': 'true', focusable: 'false' },
      h('path', { d: LOOK.tick, fill: 'none', stroke: 'currentColor', strokeWidth: LOOK.stroke.tick, strokeLinecap: 'round', strokeLinejoin: 'round' }))

    /**
     * Main's latest valid drawing (the candidate), read from core's strip frame while the card is mounted; null
     * without one, and while fishball-ui's page stream is not there (no drawing row then).
     */
    function useMainDrawing(ctx) {
      const [drawn, setDrawn] = React.useState(null)
      React.useEffect(() => {
        if (typeof ctx.inject !== 'function') return undefined
        const { client, topic, field } = LOOK.stream
        const take = (frame) => {
          const next = drawnIconOf(isObject(frame) ? frame[field] : null)
          setDrawn((current) => (drawnKey(current) === drawnKey(next) ? current : next))
        }
        const fiber = ctx.inject([client], (inner) => {
          inner.effect(() => inner.get(client).subscribe(topic, { frame: take, health: () => {} }), PAGE.locale + ': main drawing')
        })
        return () => { void fiber.dispose() }
      }, [ctx])
      return drawn
    }

    const sameChoice = (a, b) => a.icon === b.icon && a.color === b.color
    const isPreset = (color) => Object.hasOwn(MAIN_APPEARANCE.colors, color)
    /** A saved choice as the card's draft: the icon, the chosen swatch (a preset or Custom) and the hex field's text. */
    const draftOf = (choice) => ({ icon: choice.icon, swatch: isPreset(choice.color) ? choice.color : MAIN_APPEARANCE.custom,
      hex: isPreset(choice.color) ? MAIN_APPEARANCE.colors[choice.color] : choice.color })
    const choiceOfDraft = (draft) => Object.freeze({ icon: draft.icon, color: draft.swatch === MAIN_APPEARANCE.custom ? draft.hex : draft.swatch })

    /**
     * The main session's icon and theme colour (README "设置 → 常规"): two native radio groups, Custom's hex field,
     * and a sidebar preview of the draft; Save writes both in one mutate, so a failure applies neither and keeps
     * the draft. The saved choice is appearanceChoiceOf (an owner who never saved sees the current look). An
     * clean draft (its values equal the saved choice's) follows the saved choice; a dirty one is never replaced, only
     * flagged when the saved choice changes or, while it shows Session drawing, main redraws (design README "图标与颜色的
     * 关系": the preview then shows the new drawing, and the owner is told to check it before saving). A chosen Session
     * drawing that is not the saved icon returns to the saved icon when main clears the drawing: there is nothing left
     * to choose. Clean is always that comparison, never whether the owner has edited. The card never reports to the page's dirty registry
     * (kit.useDirtyReport): the owner chose that leaving the settings editor with a dirty draft is not intercepted,
     * so the draft is simply dropped; the card's own dirty mark, status and Save / Discard are the warning.
     */
    function AppearanceCard({ card }) {
      const { ctx, kit, t } = card
      const drawn = useMainDrawing(ctx)
      const drawnId = drawnKey(drawn)
      const saved = appearanceChoiceOf(card.value, drawn)
      const [draft, setDraft] = React.useState(() => draftOf(saved))
      // What the last Save came to (clean: none since the last edit), and whether the draft's basis moved under it.
      // Two states: a conflict both moves the saved choice and fails the Save, and "try again" must not hide the
      // notice, or the next press overwrites the other side unread; nor may a notice release a running Save's lock.
      const [outcome, setOutcome] = React.useState(LOOK.status.clean)
      const [stale, setStale] = React.useState(false)
      const writing = outcome === LOOK.status.saving
      // The saved choice and drawing the draft was last compared with: a draft equal to that choice was clean before it moved.
      const basis = React.useRef({ saved, drawnId })
      // Whether the owner typed in the hex field since the draft was last reset (then Custom keeps that text).
      const typedHex = React.useRef(false)
      const lastValid = React.useRef(saved.color)
      const statusRef = React.useRef(null)
      const choice = choiceOfDraft(draft)
      const dirty = !sameChoice(choice, saved)
      const invalid = draft.swatch === MAIN_APPEARANCE.custom && !isAppearanceHex(draft.hex)
      React.useEffect(() => {
        const was = basis.current
        basis.current = { saved, drawnId }
        const onDrawing = draft.icon === MAIN_APPEARANCE.drawing
        const next = onDrawing && drawn === null ? { ...draft, icon: saved.icon } : draft
        if (sameChoice(choice, was.saved) || sameChoice(choiceOfDraft(next), saved)) {
          typedHex.current = false
          setDraft(draftOf(saved))
          setStale(false)
        } else {
          setDraft(next)
          if (onDrawing || !sameChoice(saved, was.saved)) setStale(true)
        }
      }, [saved.icon, saved.color, drawnId])
      if (!invalid) lastValid.current = choice.color
      const look = appearanceLookOf({ icon: choice.icon, color: lastValid.current }, drawn)
      const discard = () => {
        typedHex.current = false
        setDraft(draftOf(saved))
        setStale(false)
        setOutcome(LOOK.status.clean)
      }
      const edit = (change) => {
        const next = { ...draft, ...change }
        setDraft(next)
        setOutcome(LOOK.status.clean)
        // Back to the saved values is clean again: a stale notice no longer applies to a draft that changes nothing.
        if (sameChoice(choiceOfDraft(next), saved)) setStale(false)
      }
      const save = async () => {
        if (!dirty || invalid || writing) return
        setOutcome(LOOK.status.saving)
        const ok = await card.write([op(SHARED.path.appearanceIcon, choice.icon), op(SHARED.path.appearanceColor, choice.color)])
        if (ok) {
          // What was written, also when main cleared the drawing (and so the draft's icon) while it was on its way.
          setDraft(draftOf(choice))
          setStale(false)
        }
        setOutcome(ok ? LOOK.status.saved : LOOK.status.failed)
        // The pressed Save, now disabled, dropped the focus to the body. An owner who moved on meanwhile keeps theirs.
        if (document.activeElement === document.body) statusRef.current?.focus()
      }
      const status = writing ? outcome
        : dirty ? (stale ? LOOK.status.stale : outcome === LOOK.status.failed ? outcome : LOOK.status.dirty)
          : outcome === LOOK.status.saved ? outcome : LOOK.status.clean
      const statusText = writing ? kit.copy.word('saving') : t('appearance.' + status)
      const colorName = (color) => (isPreset(color) ? t('appearance.color.' + color) : color)
      const iconName = (icon) => t('appearance.icon.' + icon)
      const busy = card.disabled || writing
      const name = React.useId()
      const hexId = React.useId()
      const hexErrorId = hexId + '-error'
      const K = LOOK.css
      const icons = [...MAIN_APPEARANCE.icons, ...(drawn ? [MAIN_APPEARANCE.drawing] : [])]
      // Locked while a save runs, so no edit can land between the write and the saved value it is compared with.
      const radio = (group, value, checked, onChange, hook) => h('input', { type: 'radio', className: K.radio, name: name + group, value, checked, disabled: busy, onChange, ...hook })
      // The chosen option is the icon shown: a saved Session drawing without a drawing shows, and marks, the default.
      const iconOption = (icon) => {
        const wide = icon === MAIN_APPEARANCE.drawing
        const glyph = appearanceGlyphOf(appearanceLookOf({ icon, color: lastValid.current }, drawn), drawn)
        const choose = () => edit({ icon })
        // Shown only because the chosen drawing is missing: a checked radio fires no change, nor, in Chromium, a click
        // for Space. Bound only then, so an ordinary pick is one edit, and so is a Space that also clicks.
        const standIn = look.icon === icon && draft.icon !== icon
          ? { onClick: choose, onKeyDown: (event) => { if (event.key === LOOK.pickKey) choose() } } : {}
        return h('label', { key: icon, className: wide ? K.wideCell : undefined },
          radio('icon', icon, look.icon === icon, choose, { 'data-fishball-appearance-icon': icon, ...standIn }),
          h('span', { className: wide ? K.choice + ' ' + K.wide : K.choice },
            appearanceGlyphSvg(h, glyph, LOOK.choicePx), h('span', null, iconName(icon)), h('i', { className: K.tick }, h(Tick, { size: LOOK.tickPx }))))
      }
      const swatches = [...Object.keys(MAIN_APPEARANCE.colors), MAIN_APPEARANCE.custom]
      // Custom starts from the colour chosen before it, unless a Custom colour is saved or was typed in this draft.
      const pickSwatch = (swatch) => edit(swatch === MAIN_APPEARANCE.custom && draft.swatch !== MAIN_APPEARANCE.custom && !isAppearanceHex(saved.color) && !typedHex.current
        ? { swatch, hex: MAIN_APPEARANCE.colors[draft.swatch] } : { swatch })
      const swatchOption = (swatch) => {
        const custom = swatch === MAIN_APPEARANCE.custom
        const fill = custom ? (draft.swatch === swatch ? look.accent : 'conic-gradient(' + Object.values(MAIN_APPEARANCE.colors).join(',') + ')') : MAIN_APPEARANCE.colors[swatch]
        return h('label', { key: swatch },
          radio('color', swatch, draft.swatch === swatch, () => pickSwatch(swatch), { 'data-fishball-appearance-color': swatch, 'aria-controls': custom && draft.swatch === swatch ? hexId : undefined }),
          h('span', { className: custom ? K.swatch + ' ' + K.custom : K.swatch }, h('i', { className: K.dot, style: { background: fill } }, h(Tick, { size: LOOK.swatchTickPx })), t('appearance.color.' + swatch)))
      }
      const hexError = invalid ? t('appearance.hexInvalid') : null
      const sampleRow = ({ icon, key }) => h('div', { key, className: K.row, 'data-fishball-appearance-preview-row': icon },
        appearanceGlyphSvg(h, presetGlyph(icon), LOOK.rowPx), h('span', { className: K.name, title: t('appearance.' + key) }, t('appearance.' + key)),
        h('span', { className: K.time }, t('appearance.' + key + 'Time')))
      return h(kit.Card, {
        k: 'fb.card.appearance', title: t('appearance.title'), purpose: null, state: card.state, dirty,
        'data-fishball-appearance': true,
        footer: h('div', { className: K.foot },
          h('span', { ref: statusRef, tabIndex: -1, role: 'status', className: K.status, 'data-fishball-appearance-status': status }, statusText),
          h('div', { className: K.controls },
            h(kit.Button, { type: 'button', size: PAGE.button.size, variant: PAGE.button.outline, disabled: busy || !dirty, onClick: () => { discard(); statusRef.current?.focus() }, 'data-fishball-appearance-discard': true }, kit.copy.word('discard')),
            h(kit.Button, { type: 'button', size: PAGE.button.size, variant: PAGE.button.primary, disabled: busy || !dirty || invalid, onClick: () => void save(), 'data-fishball-appearance-save': true }, kit.copy.word('save')))),
      },
      h('div', { className: K.root, style: { [LOOK.vars.accent]: look.accent, ...appearanceTileStyle(look, LOOK.vars) } },
      h('style', null, LOOK_CSS),
      h('div', { className: K.columns },
        h('div', { className: K.pickers },
          h('fieldset', { className: K.group, 'data-fishball-appearance-icons': true },
            h('legend', { className: K.legend }, t('appearance.iconLegend')),
            h('div', { className: K.icons }, icons.map(iconOption))),
          h('fieldset', { className: K.group, 'data-fishball-appearance-colors': true },
            h('legend', { className: K.legend }, t('appearance.colorLegend')),
            h('div', { className: K.palette }, swatches.map(swatchOption)),
            draft.swatch !== MAIN_APPEARANCE.custom ? null : h('div', { className: K.editor },
              h('label', { htmlFor: hexId }, t('appearance.hex')),
              h(kit.TextInput, { id: hexId, className: K.hex, value: draft.hex, invalid, errorId: hexErrorId, disabled: busy, autoComplete: 'off', spellCheck: false,
                onChange: (event) => { typedHex.current = true; edit({ hex: event.target.value }) }, 'data-fishball-appearance-hex': true }),
              hexError === null ? null : h('p', { id: hexErrorId, className: K.error, role: 'alert', 'data-fishball-appearance-hex-error': true }, hexError)))),
        h('figure', { className: K.figure },
          h('figcaption', { className: K.caption }, t('appearance.preview'),
            h('span', { className: K.summary, 'aria-live': 'polite', 'data-fishball-appearance-summary': true }, iconName(look.icon) + ' · ' + colorName(lastValid.current))),
          h('div', { className: K.stage, 'data-fishball-appearance-preview': true, 'data-fishball-appearance-preview-icon': look.icon, 'data-fishball-appearance-preview-accent': look.accent },
            h('div', { className: K.sidebar, 'aria-hidden': 'true' },
              h('div', { className: K.brand },
                h(AppearanceTile, { look, drawn, 'data-fishball-appearance-preview-mark': true }),
                h('span', { className: K.word }, LOOK.brand.name, h('span', { className: K.tag, 'data-fishball-appearance-preview-tag': true }, LOOK.brand.tag)),
                h('svg', { className: K.panel, width: LOOK.panelPx, height: LOOK.panelPx, viewBox: MAIN_APPEARANCE.viewBox.join(' '), 'aria-hidden': 'true' },
                  h('path', { d: LOOK.panel, fill: 'none', stroke: 'currentColor', strokeWidth: LOOK.stroke.panel, strokeLinejoin: 'round' }))),
              // The sidebar's order (fishball-page SessionList): main's row, a line, then the heading and the Projects.
              h('div', { className: K.lead },
                h('div', { className: K.row + ' ' + K.main, 'data-fishball-appearance-preview-main': true },
                  h(AppearanceTile, { look, drawn, size: LOOK.mainTilePx }), h('span', { className: K.name }, t('appearance.mainSession')), h('span', { className: K.time }, t('appearance.mainTime')))),
              h('div', { className: K.head }, t('appearance.projectSessions')),
              LOOK.sample.map(sampleRow)))))))
    }

    function IdentityCard({ card }) {
      const { rules } = card.kit
      return h(TextCard, { card, k: 'fb.card.identity', id: 'fb.card.identity', fields: [
        { name: 'name', k: 'fb.name', path: SHARED.path.identityName },
        { name: 'id', k: 'fb.id', path: SHARED.path.identityId, rule: (value) => (value === '' ? '' : rules.id(value)) },
      ] })
    }

    // ---- Connections

    /**
     * The targets (PLAN-MULTI §3.1): "DSH targets" with Add DSH, then one card per target. The parent is
     * listed first, open, read-only and not removable; an added target's card folds open from its head.
     */
    function TargetsBlock({ card, targets, refresh, invalidate }) {
      const { ctx, kit, t } = card
      const [token] = React.useState(() => tokenStore(ctx.remote.credentials))
      React.useEffect(() => ctx.remote.$on(PAGE.credentialChanged, (ref) => { if (token.knows(ref)) void token.read() }), [ctx, token])
      const list = targets?.targets ?? []
      React.useEffect(() => { token.track(list.map(tokenRefOf)) }, [targets])
      React.useSyncExternalStore(token.subscribe, token.get)
      const [adding, setAdding] = React.useState(false)
      return h('div', { style: { display: 'grid', gap: '12px', minWidth: 0 }, 'data-fishball-targets': true },
        h(kit.Line, null,
          h('h3', { className: kit.css.title, style: { flex: '1 1 auto' } }, kit.copy.label('fb.card.targets')),
          h(kit.Button, { type: 'button', size: PAGE.button.size, variant: PAGE.button.outline, disabled: card.disabled, onClick: () => setAdding(true), 'data-fishball-target-add-open': true },
            h(IconPlusOutlineRegular, { size: PAGE.icon }), kit.copy.word('addDsh'))),
        h(AddTarget, { card, open: adding, close: () => setAdding(false), refresh, invalidate }),
        targets === null ? h(kit.Card, { k: 'fb.card.targets', state: kit.state.unavailable, onRetry: refresh })
          : targets === undefined ? h(kit.Card, { k: 'fb.card.targets', state: kit.state.loading })
            : list.length === 0 ? h(kit.Card, { k: 'fb.card.targets', purpose: null }, h(kit.Line, null, h('span', { className: kit.css.muted }, kit.copy.word('noTargets'))))
              : list.map((target) => h(TargetCard, { key: target.targetId + ':' + target.endpointEpoch, card, target, token, refresh, invalidate })))
    }

    /** Adding a target: a dashed panel that folds open under the header; Enter adds as the button does. */
    function AddTarget({ card, open, close, refresh, invalidate }) {
      const { kit, t } = card
      const [draft, setDraft] = React.useState('')
      const [error, setError] = React.useState(null)
      const input = React.useRef(null)
      const id = React.useId()
      React.useEffect(() => { if (open) input.current?.focus() }, [open])
      const cancel = () => { setDraft(''); setError(null); close() }
      const submit = async (event) => {
        event?.preventDefault()
        const failure = kit.rules.mcpUrl(draft.trim())
        if (failure) { setError(kit.copy.invalid(failure)); input.current?.focus(); return }
        invalidate()
        const result = await request(SHARED.targets.add, { [SHARED.targets.fields.url]: draft.trim() })
        setError(refusalText(t, result))
        if (result?.ok === true) cancel()
        await refresh()
      }
      return h(kit.Collapse, { open },
        h('form', { onSubmit: (event) => void submit(event), style: { display: 'grid', gap: '10px', padding: '12px 16px', border: '1px dashed var(--dsw-alias-border-l4)', borderRadius: 'var(--dsw-radius-xl)' }, 'data-fishball-target-add-form': true },
          h(kit.Line, null,
            h('div', { className: kit.css.grow }, h(kit.TextInput, { ref: input, id, value: draft, placeholder: PAGE.addPlaceholder, 'aria-label': kit.copy.label('fb.mcpUrl'), invalid: Boolean(error), errorId: id + '-error',
              disabled: card.disabled, onChange: (event) => { setDraft(event.target.value); setError(null) }, 'data-fishball-target-add-url': true })),
            h(kit.Button, { type: 'submit', size: PAGE.button.size, variant: PAGE.button.primary, disabled: card.disabled || draft.trim() === '', 'data-fishball-target-add': true }, kit.copy.word('add')),
            h(kit.Button, { type: 'button', size: PAGE.button.size, variant: PAGE.button.ghost, onClick: cancel }, kit.copy.word('cancel'))),
          h(kit.FieldError, { id: id + '-error', text: error })))
    }

    /**
     * One target's card: its server-supplied name (drawn as text) or the placeholder, its state, its MCP URL
     * (read-only with Copy for the parent; staged for an added target), its own write-only token (staged), and
     * Retry, Connect (or Cancel while authorizing) and Remove. Async ownership (R-FIX-FUI): nothing settles
     * after unmount, and only the latest Connect press opens its page and shows its notice.
     */
    function TargetCard({ card, target, token, refresh, invalidate }) {
      const { kit, t } = card
      const mounted = React.useRef(true)
      const pressed = React.useRef(0)
      React.useEffect(() => { mounted.current = true; return () => { mounted.current = false } }, [])
      const [view, setView] = React.useState({})
      const show = (update) => { if (mounted.current) setView(update) }
      const [open, setOpen] = React.useState(target.kind === SHARED.targets.kind.parent)
      const [ask, dialog] = useConfirm(kit, t)
      const parent = target.kind === SHARED.targets.kind.parent
      const ref = tokenRefOf(target)
      const credential = token.get()[ref] ?? { configured: false, writable: true }
      const name = target.name ?? t('name.unavailable')
      const call = async (path, body) => {
        invalidate()
        const result = await request(path, { [SHARED.targets.targetIdField]: target.targetId, ...body })
        await refresh()
        return result
      }
      /** A change that may need confirmation (Q07): asked, then sent again confirmed. A Cancel answers `cancelled`. */
      const confirmed = async (path, body, dialogWords) => {
        let result = await call(path, body)
        if (result?.code === SHARED.targets.refusal.confirmationRequired && mounted.current && await ask(dialogWords)) result = await call(path, { ...body, [SHARED.targets.fields.confirmed]: true })
        return result?.code === SHARED.targets.refusal.confirmationRequired ? { ok: true, cancelled: true } : result
      }
      const urlWords = { title: t('urlTitle', { name }), text: t('urlText'), confirmLabel: t('confirmUrl') }
      const removeWords = { title: t('removeTitle', { name }), text: t('removeText'), confirmLabel: t('confirmRemove') }
      const staged = kit.useStaged({
        id: 'target:' + target.targetId,
        values: parent ? { token: '' } : { url: target.url, token: '' },
        rules: parent ? {} : { url: kit.rules.mcpUrl },
        writeOnly: ['token'],
        save: async (draft) => {
          // The address first: changing it retires this epoch's token reference, so a new token goes under the new one.
          let tokenRef = ref
          if (!parent && draft.url !== target.url) {
            const result = await confirmed(SHARED.targets.url, { [SHARED.targets.fields.url]: draft.url }, urlWords)
            if (result?.cancelled) return false
            const refusal = refusalText(t, result)
            if (refusal) return { url: refusal }
            if (draft.token !== '') {
              const next = (await request(SHARED.targets.list))?.targets?.find(({ targetId }) => targetId === target.targetId)
              if (next === undefined) return { token: t('saveFailed') }
              tokenRef = tokenRefOf(next)
            }
          }
          return draft.token === '' || await token.write(tokenRef, draft.token) || { token: t('saveFailed') }
        },
      })
      const begin = async () => {
        invalidate()
        const mine = ++pressed.current
        const press = pressResult(await request(SHARED.targets.connect, { [SHARED.targets.targetIdField]: target.targetId }))
        if (!mounted.current || mine !== pressed.current) return
        if (press.approvalUrl !== undefined) window.open(press.approvalUrl, PAGE.connect.open.target, PAGE.connect.open.features)
        setView((current) => ({ ...current, notice: undefined, approvalUrl: undefined, basis: undefined, ...press }))
        await refresh()
      }
      const showRefusal = (result) => show((current) => ({ ...current, alert: refusalText(t, result) }))
      const act = async (path) => showRefusal(await call(path))
      // A press's notice lasts while the status it was shown against stays the same (R-FIX-FUI finding 6).
      const key = statusKey(target.connect)
      React.useEffect(() => {
        if (view.notice === undefined) return
        if (view.basis === undefined) setView((current) => ({ ...current, basis: key }))
        else if (view.basis !== key) setView((current) => ({ ...current, notice: undefined, basis: undefined }))
      }, [key, view.notice, view.basis])
      const connectState = target.connect?.state
      const alert = view.alert ?? connectAlert(t, target.connect, view.notice)
      const stateLine = h(kit.StateLine, { tone: PAGE.targetTone[target.state] ?? PAGE.targetTone.failed }, t('state.' + target.state))
      const button = (label, onClick, props = {}) => h(kit.Button, { type: 'button', size: PAGE.button.size, variant: PAGE.button.outline, onClick, ...props }, label)
      const actions = h(kit.Line, { style: { justifyContent: 'flex-end' } },
        parent ? null : h('span', { style: { marginRight: 'auto' } }, button(kit.copy.word('remove'), () => void confirmed(SHARED.targets.remove, {}, removeWords).then(showRefusal),
          { variant: PAGE.button.ghost, disabled: card.disabled, 'data-fishball-target-remove': true })),
        h('span', { className: kit.css.check }, button(kit.copy.label('fb.retry'), () => void act(SHARED.targets.retry), { 'data-fishball-target-retry': true }), h(kit.InfoTip, { k: 'fb.retry' })),
        target.control === SHARED.control.cancel
          ? button(t('cancel'), () => void act(SHARED.targets.cancel), { 'data-fishball-target-cancel': true })
          : h('span', { className: kit.css.check }, button(kit.copy.label('fb.connect'), () => void begin(), { variant: PAGE.connectPrimary.includes(connectState) ? PAGE.button.primary : PAGE.button.outline, 'data-fishball-connect-begin': true }),
            h(kit.InfoTip, { k: 'fb.connect' })))
      const body = [
        parent
          ? h(kit.Row, { key: 'url', k: 'fb.mcpUrl' }, h(kit.Line, null, h('span', { className: kit.css.mono + ' ' + kit.css.grow }, target.url), h(kit.CopyButton, { text: target.url })))
          : h(kit.StagedRow, { key: 'url', k: 'fb.mcpUrl', staged, field: 'url', inputProps: { disabled: card.disabled, 'data-fishball-target-url': true } }),
        h(kit.StagedRow, { key: 'token', k: 'fb.token', staged, field: 'token', inputProps: { type: 'password', autoComplete: 'off', placeholder: PAGE.tokenPlaceholder, disabled: card.disabled || !credential.writable, 'data-fishball-target-token': true } },
          h(kit.KitTag, { tone: credential.configured ? 'ok' : 'plain' }, credential.configured ? '✓' : kit.copy.word('notSet'))),
        h(React.Fragment, { key: 'actions' }, actions),
        view.approvalUrl === undefined || connectState !== SHARED.connectState.authorizing ? null
          : h('a', { key: 'approval', href: view.approvalUrl, target: PAGE.connect.open.target, rel: PAGE.connect.open.rel, style: { color: 'var(--dsw-alias-link)' }, 'data-fishball-connect-approval': true },
            t('connect.openApproval'), ' ', h(IconRightUpOutlineRegular, { size: PAGE.icon })),
        h(kit.FieldError, { key: 'alert', text: alert }),
      ]
      const tags = parent ? h(kit.KitTag, { tone: 'accent' }, kit.copy.word('thisDsh'))
        : h(React.Fragment, null,
          h('span', { className: kit.css.muted, style: { minWidth: 0, overflow: 'hidden', textOverflow: 'ellipsis', whiteSpace: 'nowrap', flex: '1 1 0' } }, open ? null : target.url))
      return h(kit.Card, {
        k: 'fb.card.targets', title: name, purpose: parent ? undefined : null, tags, end: stateLine, dirty: staged.dirty, saved: staged.saved,
        state: card.state === kit.state.readonly ? kit.state.readonly : undefined, footer: open ? staged.footer : null,
        'data-fishball-target': target.targetId, 'data-fishball-target-state': target.state,
        headProps: parent ? undefined : { role: 'button', tabIndex: 0, 'aria-expanded': open, style: { cursor: 'pointer' }, onClick: (event) => { if (!event.target.closest('button')) setOpen(!open) },
          onKeyDown: (event) => { if (event.key === 'Enter' || event.key === ' ') { event.preventDefault(); setOpen(!open) } } },
      }, parent ? body : h(kit.Collapse, { open }, h('div', { style: { display: 'grid', gap: '12px' } }, body)), dialog)
    }

    /**
     * The Quick access URL's Test (single sidebar URL; every profile) and its result, beside the field. The main DSH's
     * Fishball entry frames this URL, which may carry the owner's `?token=`; the Test route never probes the query.
     */
    function UrlTest({ kit, staged, field }) {
      const [test, setTest] = React.useState(null)
      const url = staged.draft[field].trim()
      React.useEffect(() => setTest(null), [url])
      const runTest = async () => {
        staged.blur(field)
        if (url === '' || kit.rules.webUrl(url)) return
        setTest(kit.state.busy)
        const answer = await request(SHARED.exposure.test, { url })
        setTest(answer?.ok === true && typeof answer.result === 'string' ? answer.result : 'unreachable')
      }
      return h(React.Fragment, null,
        h(kit.Button, { type: 'button', size: PAGE.button.size, variant: PAGE.button.outline, disabled: test === kit.state.busy || url === '', onClick: () => void runTest(), 'data-fishball-exposed-test': true }, kit.copy.word('test')),
        test === null ? null : test === kit.state.busy ? h(kit.StateLine, { tone: 'busy' }, kit.copy.word('testing'))
          : h(kit.KitTag, { tone: PAGE.testTone[test] ?? 'bad' }, kit.copy.test(test)))
    }

    function ConnectionsSection({ card }) {
      const [targets, refresh, invalidate] = useRoute(SHARED.targets.list, isTargets)
      return h(React.Fragment, null,
        h(TargetsBlock, { card, targets, refresh, invalidate }),
        h(TextCard, { card, k: 'fb.card.links', id: 'fb.card.links', fields: [
          { name: 'url', k: 'fb.quickAccessUrl', path: SHARED.path.quickAccessUrl, rule: card.kit.rules.webUrl, placeholder: card.kit.copy.word('notSet'), Action: UrlTest }] }),
        h(TextCard, { card, k: 'fb.card.advanced', id: 'fb.card.advanced', fields: [
          { name: 'url', k: 'fb.clientMetadataUrl', path: SHARED.path.clientMetadataUrl, rule: card.kit.rules.httpsUrl }] }))
    }

    // ---- Approvals & wake

    // rc.2 Switch already moves its thumb on aria-checked changes. Retiming that transform keeps
    // the snapshot as the sole trigger: no entrance on mount and no replay on a repeated value.
    // Sample the ask deck push spring (ζ .58, 2.7 Hz over 640 ms) at the shorter kit duration.
    const APPROVAL_MOTION = '[data-fishball-high-risk] [role=switch] > span{transition:transform var(--fbk-dur-3) linear(0,0.174,0.506,0.809,1.005,1.093,1.105,1.078,1.042,1.012,0.995,0.989,0.989,0.993,0.997,0.999,1)}'
      + '@media (prefers-reduced-motion:reduce){[data-fishball-high-risk] [role=switch] > span{transition:none}}'

    function ApprovalsCard({ card }) {
      const { kit } = card
      const immediate = useImmediate(card)
      const stored = at(card.value, SHARED.path.highRisk)
      const checked = typeof stored === 'boolean' ? stored : SHARED.highRiskDefault
      // Native disabled would blur the button. Ignore repeat activation until DSH settles
      // the mutation; keep checked (and therefore the thumb) on the actual form value.
      const writing = React.useRef(false)
      const toggle = async (on) => {
        if (writing.current || on === checked) return
        writing.current = true
        try { await immediate.save([op(SHARED.path.highRisk, on)]) }
        finally { writing.current = false }
      }
      return h(kit.Card, { k: 'fb.card.approvals', state: card.state, saved: immediate.saved, 'data-fishball-high-risk': true },
        h('style', null, APPROVAL_MOTION),
        h(kit.Row, { k: 'fb.highRisk' }, h(kit.Line, null, h(kit.Switch, { checked, label: kit.copy.label('fb.highRisk'), disabled: card.disabled, onChange: toggle }))),
        immediate.error)
    }

    /**
     * The connected tools checks of watches may use: one switch per tool that is connected now, and per named one that is not, so
     * that it can still be switched off. Names are never typed.
     */
    function CheckToolsCard({ card }) {
      const { kit } = card
      const immediate = useImmediate(card)
      const [connected] = useRoute(SHARED.checkTools, (answer) => Array.isArray(answer?.tools))
      const stored = at(card.value, SHARED.path.checkTools)
      const named = Array.isArray(stored) ? stored.filter((name) => typeof name === 'string' && name.startsWith(SHARED.connectedPrefix)) : []
      const now = connected?.tools ?? []
      const writing = React.useRef(false)
      const toggle = async (name, on) => {
        if (writing.current) return
        writing.current = true
        try { await immediate.save([op(SHARED.path.checkTools, on ? [...named, name] : named.filter((item) => item !== name))]) } finally { writing.current = false }
      }
      const names = [...new Set([...now, ...named])].sort()
      return h(kit.Card, { k: 'fb.card.checkTools', state: card.state, saved: immediate.saved, 'data-fishball-check-tools': true },
        names.map((name) => h(kit.Item, { key: name, name, 'data-fishball-check-tool': name,
          tags: connected && !now.includes(name) ? h(kit.KitTag, { tone: 'plain' }, kit.copy.word('notConnected')) : null,
          end: h(kit.Switch, { checked: named.includes(name), label: name, disabled: card.disabled, onChange: (on) => toggle(name, on) }) })),
        names.length === 0 && connected !== undefined ? h('span', { className: kit.css.muted }, kit.copy.word(connected === null ? 'unavailable' : 'noCheckTools')) : null,
        immediate.error)
    }

    /**
     * A staged card of whole-number settings under one nested path (the wake delay, the notice journal, SEC-M1's
     * tool text bounds): each field shows its stored value, or its default, which is also its placeholder; Save
     * writes them together.
     */
    function NumbersCard({ card, id, path, defaults, fields, dataset }) {
      const { kit } = card
      const stored = isObject(at(card.value, path)) ? at(card.value, path) : {}
      const numberOf = ({ name, rule }) => {
        const value = stored[name]
        return String(Number.isSafeInteger(value) && !rule(String(value)) ? value : defaults[name])
      }
      const names = fields.map((field) => field.name)
      const staged = kit.useStaged({
        id,
        values: Object.fromEntries(fields.map((field) => [field.name, numberOf(field)])),
        rules: Object.fromEntries(fields.map((field) => [field.name, field.rule])),
        save: async (draft) => (await card.write(names.map((name) => op([...path, name], Number(draft[name]))))) || { [names[0]]: card.t('saveFailed') },
      })
      return h(kit.Card, { k: id, state: card.state, dirty: staged.dirty, saved: staged.saved, footer: staged.footer, [dataset.card]: true },
        h(kit.Grid, null, fields.map((field) => h(kit.StagedField, { key: field.name, k: field.k, staged, field: field.name, input: kit.NumberInput,
          inputProps: { unit: field.unit, placeholder: String(defaults[field.name]), disabled: card.disabled, [dataset.field]: field.name } }))))
    }

    function WakeCard({ card }) {
      const W = SHARED.wake
      return h(NumbersCard, { card, id: 'fb.card.wake', path: SHARED.path.wake, defaults: W.defaults,
        dataset: { card: 'data-fishball-wake', field: 'data-fishball-wake-setting' },
        fields: [{ name: W.delay, k: 'fb.wakeDelay', rule: card.kit.rules.range(W.minSeconds, W.maxSeconds), unit: 's' }] })
    }

    /** The notify journal's limits (NOTICE-JOURNAL): its dedupe window, compaction slack and start-up read bound. */
    function JournalCard({ card }) {
      const J = SHARED.noticeJournal
      return h(NumbersCard, { card, id: 'fb.card.journal', path: SHARED.path.noticeJournal, defaults: J.defaults,
        dataset: { card: 'data-fishball-journal', field: 'data-fishball-journal-setting' },
        fields: [{ name: J.keys, k: 'fb.journalKeys', rule: card.kit.rules.n1 }, { name: J.slackPercent, k: 'fb.journalSlack', rule: card.kit.rules.n1, unit: '%' },
          { name: J.maxMiB, k: 'fb.journalMax', rule: card.kit.rules.n1, unit: 'MiB' }] })
    }

    /**
     * SEC-M1: the bounds on a target's own tool descriptions and input schemas before Fishball's model reads them
     * (src/bridge/index.js).
     */
    function ToolTextCard({ card }) {
      const T = SHARED.toolText
      return h(NumbersCard, { card, id: 'fb.card.toolText', path: SHARED.path.toolText, defaults: T.defaults,
        dataset: { card: 'data-fishball-tool-text', field: 'data-fishball-tool-text-setting' },
        fields: [{ name: T.descriptionChars, k: 'fb.descriptionChars', rule: card.kit.rules.n0 }, { name: T.schemaChars, k: 'fb.schemaChars', rule: card.kit.rules.n1 }] })
    }

    // ---- Plugins

    /**
     * Fishball's own plugins: the installed, non-official bundles, less those another enabled bundle carries. A
     * member that fishball-core depends on and whose rows core's patch inserts (heartbeat, task board;
     * DESIGN §36) is installed as a bundle of its own but switched off as one; switching that layer on would insert
     * the same row ids twice, which stops DSH's boot. Its switch is its add-on card's (a plugin row), not here.
     */
    function ownPlugins(bundles) {
      const carried = new Set(bundles.filter((bundle) => bundle.enabled).flatMap((bundle) => (bundle.rows ?? []).map((row) => row.rowId)))
      return bundles.filter((bundle) => bundle.installed && !bundle.official
        && (bundle.enabled || !(bundle.rows ?? []).length || !(bundle.rows ?? []).every((row) => carried.has(row.rowId))))
    }

    /** Fishball's own plugins: name, version, switch (core itself cannot be switched off from its own page). */
    function PluginsCard({ card }) {
      const { ctx, kit } = card
      const [bundles, setBundles] = React.useState(undefined)
      const read = React.useCallback(async () => {
        try {
          const answer = await ctx.get(PAGE.remotePlugins).listBundles({})
          setBundles(ownPlugins(answer?.ok === true ? answer.value : []))
        } catch { setBundles(null) }
      }, [])
      React.useEffect(() => { void read() }, [read])
      const [saved, flash] = kit.useSavedFlash()
      const [failed, setFailed] = React.useState(false)
      const toggle = async (name, on) => {
        setBundles((current) => current.map((bundle) => (bundle.name === name ? { ...bundle, enabled: on } : bundle)))
        let answer
        try { answer = await ctx.get(PAGE.remotePlugins).setBundleEnabled(name, on) } catch { answer = undefined }
        const ok = answer?.ok === true && answer.value?.application !== 'failed'
        setFailed(!ok)
        if (ok) flash()
        // The reread shows the real state either way.
        await read()
      }
      const open = (name) => ctx.get(PAGE.navigation)?.openBundle?.(name)
      return h(kit.Card, { k: 'fb.card.plugins', saved, state: bundles === undefined ? kit.state.loading : bundles === null ? kit.state.unavailable : undefined, onRetry: () => void read() },
        failed ? h(kit.FieldError, { text: card.t('saveFailed') }) : null,
        bundles?.length ? h('div', { className: kit.css.list, style: { margin: '0 -16px -16px' } },
          bundles.map((bundle) => h(kit.Item, {
            key: bundle.name, name: bundle.name, sub: bundle.version, 'data-fishball-plugin': bundle.name,
            tags: h(kit.Button, { type: 'button', size: PAGE.button.size, variant: PAGE.button.ghost, 'aria-label': bundle.name, onClick: () => open(bundle.name) }, h(IconRightUpOutlineRegular, { size: PAGE.icon })),
            end: bundle.name === SHARED.bundle ? h(kit.KitTag, { tone: 'plain' }, kit.copy.word('builtIn'))
              : h(kit.Switch, { checked: bundle.enabled, label: bundle.name, disabled: Boolean(bundle.readOnlyReason), onChange: (on) => void toggle(bundle.name, on) }),
          }))) : null)
    }

    // ---- Add-ons: the task board

    /**
     * The task board's add-on card: its row switch and its auto-update model (the board's own settings route,
     * which accepts only a model this DSH can call now). Drawn only while the task board row exists.
     */
    function TaskboardCard({ kit, t, requestRestart }) {
      const row = kit.usePluginRow(SHARED.taskboard.row)
      const ready = row.state === kit.state.ready
      const [board, reread, invalidate] = useRoute(SHARED.taskboard.board, isObject, ready)
      const [models] = useRoute(SHARED.taskboard.models, (answer) => answer?.ok === true && Array.isArray(answer.models), ready)
      const [saved, flash] = kit.useSavedFlash()
      const [failed, setFailed] = React.useState(false)
      if (row.state === kit.state.absent) return null
      const stored = (board?.updater ?? board?.board?.updater)?.model ?? undefined
      // The board lists one entry per model; as the kit's catalog groups: one group per provider.
      const groups = []
      for (const model of models?.models ?? []) {
        let group = groups.find((entry) => entry.id === model.provider)
        if (!group) groups.push(group = { id: model.provider, name: model.providerName ?? model.provider, models: [] })
        group.models.push({ id: model.model, name: model.name ?? model.model })
      }
      const pick = async (selection) => {
        invalidate()
        const answer = await request(SHARED.taskboard.settings, { [SHARED.taskboard.modelKey]: selection ? { provider: selection.provider, model: selection.model } : null })
        setFailed(answer?.ok !== true)
        if (answer?.ok === true) flash()
        // The select shows the board's stored model, so the save is visible only after the board is read again.
        await reread()
      }
      return h(kit.Card, { k: 'fb.card.taskboard', saved, state: ready ? undefined : kit.state.loading, 'data-fishball-addon': SHARED.taskboard.row,
        end: h(kit.AddonSwitch, { k: 'fb.card.taskboard', row, requestRestart }) },
      h(kit.ModelRows, { k: 'fb.tb.autoModel', value: stored, groups, unsetLabel: PAGE.noModel,
        status: models === undefined ? kit.catalog.loading : models === null ? kit.catalog.failed : kit.catalog.ready,
        disabled: row.enabled !== true, onChange: (selection) => void pick(selection) }),
      failed ? h(kit.FieldError, { text: t('saveFailed') }) : null)
    }

    // ---- the page

    /**
     * The trusted host a saved Quick access URL needs: its authority, unless it is a loopback name (the child admits those
     * already), else null. Compared with the launch's `trustedHost`: the child reads it only at start.
     */
    function trustedHostOf(url) {
      if (url === '') return null
      try {
        const parsed = new URL(url)
        return PAGE.loopback.includes(parsed.hostname) ? null : parsed.host
      } catch { return null }
    }

    /**
     * What this start differs in from the saved settings (hosted only): the Quick access URL's trusted host, which the
     * child reads only at start (a launch that does not report it, an older instance, is not compared).
     */
    function restartReasons(value, launch) {
      return Boolean(launch) && Object.hasOwn(launch, SHARED.hosted.trustedHost)
        && trustedHostOf(text(at(value, SHARED.path.quickAccessUrl))) !== (launch.trustedHost ?? null)
    }

    function FishballSettings({ ctx, kit, t, renderSlot, addonSlot }) {
      kit.useLanguage()
      const card = useCardContext(ctx, kit, t)
      const directory = React.useMemo(() => ctx.configForms.describe(), [ctx])
      const listing = React.useSyncExternalStore((listener) => directory.subscribe(listener), () => directory.getSnapshot())
      const hosted = listing.view?.namespaces?.some(({ ns }) => ns === SHARED.hosted.namespace) === true
      const [launch] = useRoute(SHARED.hosted.launch, isLaunch, hosted)
      const [restart, setRestart] = React.useState({ asked: false, running: false, refused: null })
      const restartNeeded = (hosted && restartReasons(card.value, launch)) || restart.asked
      const runRestart = async () => {
        setRestart({ asked: true, running: true, refused: null })
        const answer = await request(SHARED.hosted.restart, {})
        if (answer?.ok !== true) setRestart({ asked: true, running: false, refused: typeof answer?.code === 'string' ? answer.code : CONNECT_UNAVAILABLE })
      }
      // A refusal the instance names (a plugin change running, recovery needed) in its own shipped words; others say Unavailable.
      const refusal = restart.refused === null ? null : SHARED.hosted.refusals.includes(restart.refused) ? t('restartRefused.' + restart.refused) : kit.copy.word('unavailable')
      const bar = hosted ? h(React.Fragment, null,
        h(kit.RestartBar, { open: restartNeeded || restart.running, restarting: restart.running, onRestart: () => void runRestart() }),
        h(kit.FieldError, { text: refusal })) : null
      const S = PAGE.section
      const sections = [
        { id: S.general, key: 'fb.general', render: () => [h(ModelCard, { key: 'model', card }), h(TaskModelCard, { key: 'taskModel', card }), h(AppearanceCard, { key: 'appearance', card }), h(IdentityCard, { key: 'identity', card })] },
        { id: S.connections, key: 'fb.connections', render: () => [h(ConnectionsSection, { key: 'connections', card }), h(ToolTextCard, { key: 'toolText', card })] },
        { id: S.approvals, key: 'fb.approvals', render: () => [h(ApprovalsCard, { key: 'approvals', card }), h(CheckToolsCard, { key: 'checkTools', card }), h(WakeCard, { key: 'wake', card }), h(JournalCard, { key: 'journal', card })] },
        { id: S.addons, key: 'fb.addons', render: ({ registry }) => renderSlot?.(addonSlot, { registry, hosted, requestRestart: () => setRestart((current) => ({ ...current, asked: true })) }) ?? null },
        { id: S.plugins, key: 'fb.plugins', render: () => h(PluginsCard, { card }) },
      ]
      return h(kit.SettingsPage, { sections, label: kit.copy.word('settings'), before: bar, dataset: { 'data-fishball-core-settings': true } })
    }

    /** Registered while the Host serves core's namespace: a DSH without core's row shows no page. */
    const pagePlugin = (settingsKit) => Object.freeze({
      name: 'fishball-core-settings-page',
      inject: ['slots', 'locale', 'configForms', 'remote', 'remote.credentials'],
      apply(ctx) {
        const t = ctx.locale.bind(PAGE.locale)
        ctx.effect(() => ctx.locale.register(PAGE.locale, { en, zh }), 'fishball core settings: dictionaries')
        const kit = settingsKit(ctx, PAGE.kit)
        const [addonsSettings, addonsPlugin] = kit.addonSlots
        const page = (addonSlot) => ({ view, renderSlot }) => (view === PAGE.summary ? kit.copy.purpose('fb.general') : h(FishballSettings, { ctx, kit, t, renderSlot, addonSlot }))
        ctx.effect(() => ctx.configForms.whileServed([SHARED.namespace], () => {
          const bundle = ctx.slots.inject(PAGE.slot.bundle, () => ctx.slots.register({
            name: PAGE.slot.bundle, key: SHARED.bundle, locale: PAGE.locale,
            children: { [addonsPlugin]: PAGE.childSlot },
          }, page(addonsPlugin)))
          const editor = ctx.slots.inject(PAGE.slot.editor, () => ctx.slots.register({
            name: PAGE.slot.editor, id: SHARED.namespace, order: PAGE.editorOrder,
            label: () => kit.copy.word('settings'), locale: PAGE.locale,
            children: { [addonsSettings]: PAGE.childSlot },
          }, page(addonsSettings)))
          return () => { editor(); bundle() }
        }), 'fishball core settings: page')
        // The task board's card, in both add-on slots.
        ctx.effect(() => kit.registerAddon({ id: SHARED.taskboard.row, order: PAGE.taskboardOrder, locale: PAGE.locale, render: (props) => h(TaskboardCard, { kit, t, ...props }) }),
          'fishball core settings: task board card')
      },
    })

    return { settingsPlugin: (kitModule) => Object.freeze({ name: 'fishball-core-settings', inject: ['locale'], apply: (ctx) => { ctx.plugin(pagePlugin(kitModule.settingsKit)) } }) }
  },
})
