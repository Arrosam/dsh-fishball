/**
 * The connected look's vocabulary and oracles (appearance.test.mjs states the requirement): the nine icons, the eight
 * preset colours, the refused values and the tile's expected paint. Restated from the lead's requirements (2026-12-23)
 * and the approved main-session appearance design; no product value is read. Shared by the unit rows beside it, the
 * real DSH rows (../wire/appearance.test.mjs) and embed-UI's drawing and Chromium rows (../../ui/tests).
 */
import assert from 'node:assert/strict'
import { ICON, clearOf, coercible, iconOf, uncoerced, uncoercedColors } from './icon-support.mjs'

export const LOOK = Object.freeze({
  /** The public tool name the wire contract fixes, and its appearance refusal. */
  publicTool: 'embed-ui.identity.set',
  invalid: 'invalid-appearance',
  icons: Object.freeze(['fishball', 'chat', 'folder', 'flag', 'rocket', 'book', 'wrench', 'flask']),
  drawing: 'drawing',
  /** The fallbacks of a snapshot the shell cannot read (C8). */
  fallback: Object.freeze({ icon: 'fishball', color: 'magenta' }),
  /** Preset colour key to its accent. */
  colors: Object.freeze({
    magenta: '#ec0a6e', coral: '#de5946', amber: '#d78017', leaf: '#579538', mint: '#009579', blue: '#3974ed', violet: '#8756cb', slate: '#697991',
  }),
  black: '#000000', white: '#ffffff', custom: '#0891b2',
  /** The hex of the preset Blue: as a custom colour it is not that preset (another tile pair). */
  blueHex: '#3974ed',
})
export const COLOR_KEYS = Object.freeze(Object.keys(LOOK.colors))
/** The four drawing colours' own tile pairs: [seed, light surface, light ink, dark surface, dark ink]. */
export const PALETTE = Object.freeze({
  mint: Object.freeze(['#009579', '#c9f2e6', '#006452', '#123f38', '#7fe4c6']),
  blue: Object.freeze(['#3974ed', '#d8e7ff', '#2253b6', '#1d375e', '#a7caff']),
  amber: Object.freeze(['#d78017', '#ffebca', '#924700', '#513519', '#ffce82']),
  violet: Object.freeze(['#8756cb', '#eddefd', '#7136af', '#412858', '#dcb3ff']),
})

export const lookOf = (icon, color) => ({ icon, color })
/** A drawing at `revision` as a Fishball sends it beside an appearance: geometry without its own colour. */
export const drawingAt = (revision = ICON.revision.first, drawn = {}) => iconOf({ revision, iconColor: null }, drawn)
/** identity.set's arguments of a drawing in `color`, and of preset `icon` in `color` (`clear`: the board's versioned clear). */
export const drawn = (color, revision, geometry) => ({ icon: drawingAt(revision, geometry), appearance: lookOf(LOOK.drawing, color) })
export const preset = (icon, color, clear) => ({ icon: clear === undefined ? null : clearOf(clear), appearance: lookOf(icon, color) })

// ------------------------------------------------------------------------------------------- partitions

/** [label, colour sent, colour stored]. */
export const VALID_COLORS = Object.freeze([
  ...COLOR_KEYS.map((key) => ['preset ' + key, key, key]),
  ['the lowest hex', LOOK.black, LOOK.black],
  ['the highest hex', LOOK.white, LOOK.white],
  ['a lowercase hex', LOOK.custom, LOOK.custom],
  ['an uppercase hex', '#0891B2', LOOK.custom],
  ['a mixed-case hex', '#aBcDeF', '#abcdef'],
  ['the hex of preset Blue, still a hex', '#3974ED', LOOK.blueHex],
])
/** Names every object answers through its prototype. */
const PROTOTYPE = Object.freeze(['constructor', '__proto__', 'toString', 'hasOwnProperty'])
/** Values that are no string, though some of them print as a valid one. */
const notStrings = (valid) => [['a number', 1], ['null', null], ['true', true], ['a list of a valid one', [valid]], ['an object', { [valid]: valid }]]
/** Text that no icon or colour is; `hostile` marks where it would do harm as markup or CSS. */
export const INVALID_ICON_KEYS = Object.freeze([
  ...['Rocket', 'ROCKET', ' rocket', 'rocket ', 'rocket\n', '', 'custom', 'magenta', 'star', ...PROTOTYPE].map((v) => [JSON.stringify(v), v]),
  ['svg markup', '<svg onload="fbtestevil()"></svg>'],
  ['a script', '<script>fbtestevil</script>'],
  ['a URL', 'https://fbtestevil.example/icon.svg'],
  ['a data URL', 'data:image/svg+xml,fbtestevil'],
  ...notStrings('rocket'),
])
export const INVALID_COLOR_VALUES = Object.freeze([
  ...['#0af', '#0891b', '#0891b2f', '#0891b2ff', '0891b2', ' #0891b2', '#0891b2 ', '#0891b2\n', '#08 1b2', '#gg91b2', '#', '', 'Blue', 'BLUE', 'custom', 'rocket', 'red', 'transparent', 'currentColor', ...PROTOTYPE].map((v) => [JSON.stringify(v), v]),
  ['rgb()', 'rgb(8, 145, 178)'],
  ['var()', 'var(--fbtestevil)'],
  ['url()', 'url(https://fbtestevil.example/)'],
  ['a declaration', '#0891b2;background:url(fbtestevil)'],
  ...notStrings('blue'),
])
/** [label, appearance] that is an object, but not exactly {icon, color}. */
export const INVALID_SHAPES = Object.freeze([
  ['no keys', {}],
  ['icon only', { icon: 'rocket' }],
  ['color only', { color: 'violet' }],
  ['an extra key', { ...lookOf('rocket', 'violet'), fbtestExtra: true }],
  ['an extra label', { ...lookOf('rocket', 'violet'), label: 'Rocket' }],
  ['another spelling', { icon: 'rocket', colour: 'violet' }],
  ['an own __proto__ key', JSON.parse('{"icon":"rocket","color":"violet","__proto__":{}}')],
])
/** [label, appearance] that is no object: refused, never read as a call without an appearance. */
export const NOT_OBJECTS = Object.freeze([['null', null], ['a string', 'rocket'], ['a number', 1], ['true', true], ['a list', ['rocket', 'violet']], ['an empty list', []]])

/** [label, arguments] of looks whose icon or colour is not text though it converts to a valid one; `kinds` of `coercible`. */
export const uncoercedLooks = (kinds = ['sent']) => kinds.flatMap((kind) => [
  ...coercible[kind]('rocket').map(([label, icon]) => ['appearance.icon as ' + label, { icon: null, appearance: lookOf(icon, 'violet') }]),
  ...coercible[kind]('blue').map(([label, color]) => ['appearance.color as ' + label, preset('rocket', color)]),
  ...coercible[kind](LOOK.custom).map(([label, color]) => ['a hex appearance.color as ' + label, preset('rocket', color)]),
])
/** [label, arguments] of a drawing look whose icon carries such a value. */
export const uncoercedDrawings = (revision, kinds = ['sent']) => [
  ...uncoerced({ revision, iconColor: null }, kinds),
  ...uncoercedColors(kinds).map(([label, iconColor]) => ['iconColor as ' + label, iconOf({ iconColor, revision })]),
].map(([label, icon]) => [label, { icon, appearance: lookOf(LOOK.drawing, 'violet') }])

/**
 * The decision table of the payload beside the appearance (C1): only the drawing goes with geometry, and that without a
 * colour of its own; only a preset goes with null or a versioned clear. [label, arguments].
 */
export const MISMATCHES = Object.freeze([
  ['drawing with icon null', { icon: null, appearance: lookOf(LOOK.drawing, 'blue') }],
  ['drawing with a versioned clear', { icon: clearOf(ICON.clearing.b), appearance: lookOf(LOOK.drawing, 'blue') }],
  ['a drawing with a colour of its own', { icon: iconOf({ revision: ICON.clearing.b }), appearance: lookOf(LOOK.drawing, 'blue') }],
  ['a preset with geometry', { icon: drawingAt(ICON.clearing.b), appearance: lookOf('rocket', 'blue') }],
  ['a preset with coloured geometry', { icon: iconOf({ revision: ICON.clearing.b }), appearance: lookOf('fishball', 'magenta') }],
])

// ------------------------------------------------------------------------------------------- the tile's paint

/** Every other colour's tile: the accent mixed 16% into the scheme's paper and 40% into its text colour, per sRGB channel. */
const MIX = Object.freeze({
  surface: 0.16, ink: 0.4,
  light: Object.freeze({ paper: '#ffffff', text: '#1c2028' }),
  dark: Object.freeze({ paper: '#202226', text: '#f2f4fa' }),
})
export const SCHEMES = Object.freeze(['light', 'dark'])
const channels = (hex) => [1, 3, 5].map((at) => parseInt(hex.slice(at, at + 2), 16))
const mix = (accent, base, share) => channels(accent).map((a, i) => a * share + channels(base)[i] * (1 - share))
/** A stored colour's accent, #rrggbb. */
export const accentOf = (color) => (Object.hasOwn(LOOK.colors, color) ? LOOK.colors[color] : color)
/** The tile's exact channels in `scheme`: {surface, ink}. */
export function paintOf(color, scheme) {
  if (Object.hasOwn(PALETTE, color)) {
    const [, lightSurface, lightInk, darkSurface, darkInk] = PALETTE[color]
    const [surface, ink] = scheme === 'light' ? [lightSurface, lightInk] : [darkSurface, darkInk]
    return { surface: channels(surface), ink: channels(ink) }
  }
  const { paper, text } = MIX[scheme]
  return { surface: mix(accentOf(color), paper, MIX.surface), ink: mix(accentOf(color), text, MIX.ink) }
}
/** A computed `rgb(…)` equals the exact channels (each rounded either way at a tie); an alpha or another form fails. */
export function assertPaint(got, want, why) {
  const match = /^rgb\((\d+), (\d+), (\d+)\)$/.exec(String(got))
  const ok = match && match.slice(1).every((v, i) => Math.abs(Number(v) - want[i]) <= 0.5)
  assert.ok(ok, why + ': want about rgb(' + want.map((v) => Math.round(v)).join(', ') + '), got ' + got)
}
export const assertAccent = (got, color, why) => assertPaint(got, channels(accentOf(color)), why)
