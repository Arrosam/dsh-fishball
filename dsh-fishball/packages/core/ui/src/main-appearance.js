/**
 * The main session's appearance (docs/design/main-session-appearance, approved at a62f03d2): the icon and
 * theme colour the owner picks in core's settings (Settings → General), shared by core's settings card
 * (client.settings.js), fishball-ui's sidebar brand (client.brand.js), fishball-page (the main session row,
 * the main reply avatar, the fish eye and the theme colour it publishes for the task board) and, in a connected
 * DSH, the connector's sidebar entry and window header (client.shell.js). Core itself resolves the look it sends
 * there with these rules (src/main-icon/look.js, docs/design/connected-look).
 *
 * The four clients are classic browser modules, which can import no package module, and core imports nothing of
 * fishball-ui, so the main-appearance region below is copied into each of the five verbatim by `node scripts/client-stamps.mjs` (REGION_COPIES), and the
 * appearance-settings region into the brand and the page: edit them here only, then run the script. This module
 * exports the same names for tests. The regions read the drawn-icon region (DRAWN_ICON, drawnIconOf's output)
 * only inside their functions, so a target may place them before that region.
 */
import { DRAWN_ICON } from './drawn-icon.js'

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

export { MAIN_APPEARANCE, isAppearanceHex, appearanceHexOf, appearanceMix, appearanceChoiceOf, appearanceUsesDrawing, appearanceLookOf, appearanceGlyphOf, appearanceTileRules, appearanceTileStyle, appearanceGlyphSvg, appearanceTileView, APPEARANCE_BOARD, appearanceBoardAwaited, appearanceDrawingTold, appearanceSettings }
