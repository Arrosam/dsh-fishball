/**
 * A self-drawn icon as Fishball's browser parts draw it (task t_c2c8b057; contract
 * amenities/taskboard/docs/project-icon.md "Stored / published shape", "Palette"): the one
 * client-side whitelist, its normalised form and the palette tile, shared by every browser part that
 * draws one: fishball-ui's sidebar brand, fishball-page, core's settings card and, in a connected DSH, the
 * connector's shell, and by core's own look (scripts/client-stamps.mjs LOOK_CLIENTS).
 *
 * Those are classic browser modules, which can import no package module, and core imports nothing of
 * fishball-ui, so the region below is copied into each of them verbatim by `node scripts/client-stamps.mjs` (repository root), and
 * the root tests/drawn-icon-region.test.mjs fails while a copy differs: edit it here only, then run
 * the script. This module exports the same names for tests.
 *
 * The board holds the icon to the strict SVG whitelist before it is stored; every drawer still
 * re-validates what it receives before creating any SVG node or serialising any markup, and a tag,
 * attribute name or value outside this whitelist drops the whole icon (the caller's built-in icon
 * or logo then applies). Presentation (where the icon sits, its sizes, its CSS hooks) stays with each
 * caller; only the whitelist, the normalised value, the palette and the tile are here.
 */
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

export { DRAWN_ICON, drawnColorOf, drawnIconOf, drawnKey, drawnSeedOf, drawnTileRules, drawnIconView }
