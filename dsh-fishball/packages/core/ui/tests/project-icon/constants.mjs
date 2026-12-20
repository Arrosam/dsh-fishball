/**
 * Vocabulary of fishball-ui's project-icon rows (README.md here), restated from the implementation contract
 * amenities/taskboard/docs/project-icon.md and the lead's relayed requirements (2026-12-20); never read from the
 * clients. Main's self-drawn icon reaches fishball-ui as core's strip frame `mainIcon`
 * (`{drawnIcon, iconColor, iconRevision}` or null); a Project's as its board record's three fields.
 */

/** The palette's seeds (tones[0]) and the Logo themes' own accents. */
export const SEED = Object.freeze({ mint: '#009579', blue: '#3974ed', amber: '#d78017', violet: '#8756cb' })
export const COLORS = Object.freeze(Object.keys(SEED))
export const THEME_ACCENT = Object.freeze({ fishball: '#EC0A6E', deepseek: '#4D6BFE' })

/** The brand part's hooks (sidebar mark / name) and the page's hooks (root and footer control). */
export const HOOK = Object.freeze({
  art: 'data-fishball-logo-art', drawn: 'drawn', accentVar: '--fb-brand-accent',
  mark: 'data-fishball-logo-mark', name: 'data-fishball-logo-name', theme: 'data-fishball-logo-theme',
  root: 'data-fishball-drawn-icon', rootColor: 'data-fishball-drawn-icon-color', rootRevision: 'data-fishball-drawn-icon-revision',
  mode: Object.freeze({ tile: 'tile', glyph: 'glyph' }),
  nav: 'data-fishball-nav', navValue: 'fishball', navDrawn: 'data-fishball-nav-drawn',
})

const circle = { tag: 'circle', attrs: { cx: '12', cy: '12', r: '8', fill: 'none', stroke: 'currentColor', 'stroke-width': '2' } }
const path = { tag: 'path', attrs: { d: 'M4 4 L20 20 Z', fill: 'currentColor', stroke: 'none' } }
/** One shape of each of the six tags with its geometry and the always-written paint. */
const SIX = [
  path, circle,
  { tag: 'rect', attrs: { x: '2', y: '2', width: '6', height: '6', rx: '1', ry: '1', fill: 'none', stroke: 'currentColor', 'stroke-linejoin': 'round' } },
  { tag: 'line', attrs: { x1: '0', y1: '0', x2: '24', y2: '24', fill: 'none', stroke: 'currentColor', 'stroke-linecap': 'round' } },
  { tag: 'polyline', attrs: { points: '1,1 5,9 9,1', fill: 'none', stroke: 'currentColor' } },
  { tag: 'polygon', attrs: { points: '12,2 22,22 2,22', fill: 'currentColor', stroke: 'none', 'fill-rule': 'evenodd' } },
]
const icon = (viewBox, shapes, iconColor, iconRevision) => ({ drawnIcon: { viewBox, shapes }, iconColor, iconRevision })
export const ICON = Object.freeze({
  /** With a colour (a tile) / without (a glyph) / every tag / the shape-count and size boundaries. */
  colored: (color = 'mint', revision = 1) => icon([0, 0, 24, 24], [circle], color, revision),
  glyph: (revision = 2) => icon([0, 0, 24, 24], [path, circle], null, revision),
  six: (revision = 3) => icon([0, 0, 24, 24], SIX, 'blue', revision),
  shapes: (count, revision = 4) => icon([0, 0, 24, 24], Array.from({ length: count }, () => circle), null, revision),
  sized: (size, revision = 5) => icon([0, 0, size, size], [circle], null, revision),
})

/** Payloads a drawer must never turn into nodes, markup or CSS: each falls back to the logo / no drawn icon. */
const valid = ICON.colored()
const withShape = (shape) => ({ ...valid, drawnIcon: { ...valid.drawnIcon, shapes: [shape] } })
const withAttr = (name, value) => withShape({ tag: 'circle', attrs: { ...circle.attrs, [name]: value } })
export const INJECTED = Object.freeze({ script: '<script', handler: 'onload', href: 'href', url: 'url(', marker: 'fbtestpwn' })
export const MALICIOUS = Object.freeze([
  ['a script tag', withShape({ tag: 'script', attrs: { fill: 'none', stroke: 'none' } })],
  ['a foreignObject', withShape({ tag: 'foreignObject', attrs: { fill: 'none', stroke: 'none' } })],
  ['an image with href', withShape({ tag: 'image', attrs: { href: 'https://fbtestpwn.example/x.png', fill: 'none', stroke: 'none' } })],
  ['an onload attribute', withAttr('onload', 'alert("fbtestpwn")')],
  ['an href attribute', withAttr('href', 'javascript:fbtestpwn()')],
  ['an xlink:href attribute', withAttr('xlink:href', '#fbtestpwn')],
  ['a style attribute', withAttr('style', 'background:url(https://fbtestpwn.example)')],
  ['a class attribute', withAttr('class', 'fbtestpwn')],
  ['fill url()', withAttr('fill', 'url(#fbtestpwn)')],
  ['stroke red', withAttr('stroke', 'red')],
  ['a geometry value with markup', withAttr('r', '8"/><script>fbtestpwn()</script><circle r="1')],
  ['a path d with url(', withShape({ tag: 'path', attrs: { d: 'M0 0 url(fbtestpwn)', fill: 'currentColor', stroke: 'none' } })],
  ['a path d with a quote', withShape({ tag: 'path', attrs: { d: 'M0 0" onload="fbtestpwn()', fill: 'currentColor', stroke: 'none' } })],
  ['a non-numeric viewBox', { ...valid, drawnIcon: { ...valid.drawnIcon, viewBox: ['0', '0', '24"><script>fbtestpwn()</script>', '24'] } }],
  ['a viewBox string', { ...valid, drawnIcon: { ...valid.drawnIcon, viewBox: '0 0 24 24' } }],
  ['a non-square viewBox', { ...valid, drawnIcon: { ...valid.drawnIcon, viewBox: [0, 0, 24, 12] } }],
  ['a viewBox size 513', ICON.sized(513)],
  ['65 shapes', ICON.shapes(65)],
  ['no shapes', ICON.shapes(0)],
  ['a nested child', withShape({ tag: 'g', attrs: { fill: 'none', stroke: 'none' } })],
  ['an attribute value not a string', withAttr('r', 8)],
])

/** Every shape tag a drawn glyph may contain, and the attribute names it may carry (React or SVG spelling). */
export const ALLOWED = Object.freeze({
  tags: Object.freeze(['svg', 'path', 'circle', 'rect', 'line', 'polyline', 'polygon']),
  shapeTags: Object.freeze(['path', 'circle', 'rect', 'line', 'polyline', 'polygon']),
})