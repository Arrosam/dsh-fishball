/**
 * Vocabulary and oracles of fishball-ui's main-appearance rows (README.md here), restated from the lead's relayed
 * requirements "Main-session appearance" (2026-12-21) and the approved design
 * (docs/design/main-session-appearance); never read from src/main-appearance.js or the clients.
 */
import assert from 'node:assert/strict'

/** Core's settings namespace and the stored field. */
export const NS = 'fishball-core'
export const FIELD = 'appearance'

/** The eight preset icons, in order, and the drawing token. */
export const ICONS = Object.freeze(['fishball', 'chat', 'folder', 'flag', 'rocket', 'book', 'wrench', 'flask'])
export const DRAWING = 'drawing'
/** Every icon key the brand / page may show. */
export const SHOWN_ICONS = Object.freeze([...ICONS, DRAWING])

/** The eight preset colours, in order, as the requirement lists them (Custom is the ninth choice). */
export const COLORS = Object.freeze({
  magenta: '#EC0A6E', coral: '#DE5946', amber: '#D78017', leaf: '#579538',
  mint: '#009579', blue: '#3974ED', violet: '#8756CB', slate: '#697991',
})
export const COLOR_KEYS = Object.freeze(Object.keys(COLORS))
export const CUSTOM = 'custom'
/** The legacy default for brandStyle 'deepseek' with no colour stored and no drawing colour: shown as Custom. */
export const DEEPSEEK_HEX = '#4D6BFE'
/** The count pill keeps its own magenta, never the accent. */
export const PILL = 'rgb(212, 0, 99)'

/** The drawn-icon palette pairs used for the four drawing colours (matched by preset key only). */
export const PALETTE = Object.freeze({
  mint: Object.freeze({ light: Object.freeze({ surface: '#c9f2e6', ink: '#006452' }), dark: Object.freeze({ surface: '#123f38', ink: '#7fe4c6' }) }),
  blue: Object.freeze({ light: Object.freeze({ surface: '#d8e7ff', ink: '#2253b6' }), dark: Object.freeze({ surface: '#1d375e', ink: '#a7caff' }) }),
  amber: Object.freeze({ light: Object.freeze({ surface: '#ffebca', ink: '#924700' }), dark: Object.freeze({ surface: '#513519', ink: '#ffce82' }) }),
  violet: Object.freeze({ light: Object.freeze({ surface: '#eddefd', ink: '#7136af' }), dark: Object.freeze({ surface: '#412858', ink: '#dcb3ff' }) }),
})
/** Every other colour's tile: the accent mixed into each scheme's paper (16%) and text colour (40%). */
export const MIX = Object.freeze({
  surface: 16, ink: 40,
  light: Object.freeze({ paper: '#ffffff', text: '#1c2028' }),
  dark: Object.freeze({ paper: '#202226', text: '#f2f4fa' }),
})
export const SCHEMES = Object.freeze(['light', 'dark'])

/** The page and brand hooks the requirement names. */
export const HOOK = Object.freeze({
  art: 'data-fishball-logo-art', accent: 'data-fishball-logo-accent', tile: 'data-fishball-logo-tile',
  revision: 'data-fishball-logo-icon-revision', theme: 'data-fishball-logo-theme', accentVar: '--fb-brand-accent',
  mainIcon: 'data-fishball-main-icon', navIcon: 'data-fishball-nav-icon', navDrawn: 'data-fishball-nav-drawn',
  pageBrand: 'data-fishball-page-brand',
  drawn: Object.freeze(['data-fishball-drawn-icon', 'data-fishball-drawn-icon-color', 'data-fishball-drawn-icon-revision']),
  vars: Object.freeze({ theme: '--fishball-theme', eye: '--fishball-fish-eye', light: '--fishball-main-avatar-light', dark: '--fishball-main-avatar-dark', rowTintLight: '--fishball-row-tint-light', rowTintDark: '--fishball-row-tint-dark' }),
})
/** The fish's eye path (tag v0.1.0 assets/icon.svg) and the glyph / tile sizes. */
export const FISH_EYE = 'M14.6 7.4 h2 v2 h-2 Z'
/** `row`: the tile of the wide list's main row, larger than a Project's 20px (the owner, 2026-12-25), its glyph in the same proportion; every other tile, the icon rail's included, is `tile`. */
export const SIZE = Object.freeze({ tile: 24, glyph: 16, row: 26 })
const ROW_GLYPH = SIZE.row * SIZE.glyph / SIZE.tile
/** Of the main row's `nodes`: its view's glyph side (`side`; only the wide row draws a name) and how many of its svgs have it. */
export function rowGlyphs(nodes) {
  const side = nodes.some((n) => String(n.props.className).includes('fishball-session-name')) ? ROW_GLYPH : SIZE.glyph
  const count = nodes.filter((n) => n.tag === 'svg' && [n.props.width, n.props.height].every((value) => Math.abs(Number(value) - side) < 0.01)).length
  return { side, count }
}
/** The longest a look that depends on main's drawing waits for the first strip frame, from the settings being known (2026-12-23). */
export const STRIP_WAIT_MS = 2000
/**
 * The strip frame's `mainIconBoard` (2026-12-23): whether main's drawing, or null for none, is the board's word. A frame
 * without it is an older core's and counts as spoken. BOARD_WAIT_MS: the longest core says `awaited`.
 */
export const BOARD = Object.freeze({ field: 'mainIconBoard', awaited: 'awaited', spoken: 'spoken', absent: 'absent' })
export const BOARD_WAIT_MS = 5000

// ------------------------------------------------------------------------------------------------ the oracle
const channels = (hex) => [1, 3, 5].map((at) => parseInt(hex.slice(at, at + 2), 16))
/** '#0AF' / '#00AAFF' → '#00aaff'. */
export function expand(hex) {
  const body = hex.slice(1).toLowerCase()
  return '#' + (body.length === 3 ? [...body].map((c) => c + c).join('') : body)
}
/** The accent of a colour token: a preset key's hex or the custom hex, as lowercase #rrggbb. */
export const accentOf = (color) => expand(Object.hasOwn(COLORS, color) ? COLORS[color] : color)
/** The exact (real) channels of `accent` mixed `percent`% into `base`; rounding happens in the product. */
export const mixExact = (accent, base, percent) => channels(accent).map((a, i) => (a * percent + channels(base)[i] * (100 - percent)) / 100)
/** The expected tile colours per scheme: { surface, ink }, each a hex string (palette) or exact channels (a mix). */
export function tileOf(color) {
  if (Object.hasOwn(PALETTE, color)) return PALETTE[color]
  const accent = accentOf(color)
  const scheme = (name) => ({ surface: mixExact(accent, MIX[name].paper, MIX.surface), ink: mixExact(accent, MIX[name].text, MIX.ink) })
  return { light: scheme('light'), dark: scheme('dark') }
}
/** One hex that is the lowercase #rrggbb whose channels are each within half a unit of the exact value (a .5 tie may go either way). */
export function hexNear(got, expected) {
  if (typeof expected === 'string') return got === expected
  if (typeof got !== 'string' || !/^#[0-9a-f]{6}$/.test(got)) return false
  return channels(got).every((v, i) => Math.abs(v - expected[i]) <= 0.5)
}
/** The rounded hex of an expected colour (for searching rendered text). */
export const hexOf = (expected) => (typeof expected === 'string' ? expected : '#' + expected.map((v) => Math.round(v).toString(16).padStart(2, '0')).join(''))
export function assertHex(got, expected, why) {
  assert.ok(hexNear(got, expected), why + ': expected ' + hexOf(expected) + ', got ' + JSON.stringify(got))
}

/** A data: URL's text (url("…") wrapper, percent-encoding or base64 undone); '' when the value holds none. */
export function dataText(value) {
  const match = /data:([^,]*),([^"')]*)/.exec(String(value ?? ''))
  if (!match) return ''
  if (/;base64$/i.test(match[1])) return Buffer.from(match[2], 'base64').toString('utf8')
  try { return decodeURIComponent(match[2]) } catch { return match[2] }
}
/** Whether a drawing's text holds a colour near `expected` (any #rrggbb / #rgb spelling or rgb() in it). */
export function holds(text, expected) {
  const lower = String(text).toLowerCase()
  const hexes = [...lower.matchAll(/#([0-9a-f]{6}|[0-9a-f]{3})(?![0-9a-f])/g)].map((m) => expand(m[0]))
  const rgbs = [...lower.matchAll(/rgba?\(\s*(\d+)\s*,\s*(\d+)\s*,\s*(\d+)/g)].map((m) => '#' + m.slice(1, 4).map((v) => Number(v).toString(16).padStart(2, '0')).join(''))
  return [...hexes, ...rgbs].some((hex) => hexNear(hex, expected))
}

/** A stored settings value with an appearance (and an optional legacy brandStyle). */
export const stored = (icon, color, extra = {}) => ({ ...extra, [FIELD]: { icon, color } })
