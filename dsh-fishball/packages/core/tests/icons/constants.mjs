/**
 * Oracle values of the package-icon rows (PI-*). They come from the requirement the lead relayed
 * (2026-11-21: every amenities package gets a plugin icon), the ICON-SET criteria (the user,
 * 2026-11-18) and DSH's own manifest-icon reader, dsh-app-boot src/package-meta.ts (iconOf /
 * readPluginMeta), never from an implementation:
 * - each package declares a manifest "icon" naming an existing SVG under the package, listed in
 *   its "files" so it ships;
 * - DSH accepts it: a relative path with no URL scheme, inside the manifest's directory after
 *   realpath, a regular file of at most 256 KiB, embedded as a base64 data URL;
 * - it is a valid SVG (well-formed XML, an <svg> root with a viewBox) that renders in an <img> on
 *   light and dark themes, so it depends on no currentColor and no external reference, and runs
 *   no script;
 * - every icon draws the ICON-SET base (fishball-core's icon is the family reference) with its own
 *   glyph; icons are distinct per package; the libraries declare none.
 * Ported from the deleted fishball-amenities' tests/icons and fishball-integration-amenities' family
 * rows (2026-12-05): core bundles the members, so their icons and core's are this package's concern.
 */

export const ID = Object.freeze({
  manifest: 'PI-EP-01', shipped: 'PI-EP-02', meta: 'PI-EP-03', svg: 'PI-EP-04', contained: 'PI-EP-05', distinct: 'PI-EP-06',
  render: 'PI-RENDER-01', library: 'PI-DT-01', lint: 'PI-DT-02', visible: 'PI-DT-03', size: 'PI-BVA-01', family: 'PI-CONSIST',
})

/** DSH's manifest-icon rule (package-meta.ts iconOf), the SVG case of it, and npm's `files` forms. */
export const RULE = Object.freeze({
  field: 'icon',
  files: 'files',
  manifest: 'package.json',
  extension: '.svg',
  dataPrefix: 'data:image/svg+xml;base64,',
  /** MAX_ICON_BYTES: 256 KiB, inclusive ("exceeds" refuses only a larger file). */
  maxBytes: 256 * 1024,
  /** A URL scheme, which DSH refuses as "must be a relative file path". */
  scheme: /^[A-Za-z][A-Za-z\d+.-]*:/u,
  negated: '!',
  dotSlash: './',
  slash: '/',
  anyBelow: '/**',
})

/** A valid SVG document an <img> renders. */
export const SVG = Object.freeze({
  root: 'svg',
  namespace: 'http://www.w3.org/2000/svg',
  xmlnsAttr: 'xmlns',
  viewBox: 'viewBox',
  viewBoxNumbers: 4,
  listSeparator: /[\s,]+/u,
  qualified: ':',
})

/** What an <img> never reaches or never runs (the requirement: no currentColor, no external reference, no script). */
export const CONTAINED = Object.freeze({
  script: 'script',
  eventAttr: /^on/iu,
  currentColor: /currentcolor/iu,
  /** Compared by local name, so xlink:href is href too. */
  hrefAttrs: Object.freeze(['href']),
  cssUrl: /url\(\s*(['"]?)([^'")]*)\1\s*\)/giu,
  cssImport: /@import/iu,
  stylesheet: /<\?xml-stylesheet/iu,
  comment: /<!--[\s\S]*?-->/gu,
  /** References that stay inside the document: a fragment, or bytes embedded in it. */
  local: Object.freeze(['#', 'data:']),
})

/** The FishMark both the sidebar fish and every package icon draw (ICON-SET criteria 1 and 3). */
const FISH = Object.freeze({
  body: 'M7.4 16.6 L7.4 9.9 L11.3 5.6 L18.4 5.6 L18.4 12.7 L14.1 16.6 Z M7.4 16.6 L2.6 21.4 L7.4 21.4 Z',
  eye: 'M14.6 7.4 h2 v2 h-2 Z',
})

/** The shared base and the badge of every package icon, in drawing order (ICON-SET criterion 3). */
export const ICON = Object.freeze({
  tile: Object.freeze({ tag: 'rect', width: 24, height: 24, rx: 5, fill: '#101010' }),
  body: Object.freeze({ tag: 'path', d: FISH.body, fill: '#F2F2EE' }),
  eye: Object.freeze({ tag: 'path', d: FISH.eye, fill: '#EC0A6E' }),
  ring: Object.freeze({ tag: 'circle', cx: 17.6, cy: 17.6, r: 6.2, fill: '#101010' }),
  chip: Object.freeze({ tag: 'circle', cx: 17.6, cy: 17.6, r: 5, fill: '#F2F2EE' }),
  glyph: Object.freeze({ tag: 'g', transform: 'translate(14.08 14.08) scale(0.44)', stroke: '#101010' }),
  /** The six top-level drawing elements in order: the fish first, then the badge in front of it. */
  order: Object.freeze(['tile', 'body', 'eye', 'ring', 'chip', 'glyph']),
  /** The numeric attributes compared as numbers (so `5` and `5.0` are one value). */
  numeric: Object.freeze(['width', 'height', 'rx', 'cx', 'cy', 'r']),
})

/**
 * The ICON-SET badge: a glyph group (framed by its transform and stroke) of paths. An empty or blank
 * path draws nothing, so it is no glyph of its own.
 */
export const GLYPH = Object.freeze({
  group: 'g',
  path: 'path',
  frame: Object.freeze(['transform', 'stroke']),
  none: 'the badge draws no glyph',
  blank: 'a glyph path has no path data',
})

/**
 * The browser check. The page background is CSS `Canvas` under the emulated scheme (Chromium:
 * white light, near-black dark), the surface an <img> sits on when no theme paints one.
 * Visible means at least one drawn pixel reaches WCAG 2.1 SC 1.4.11's 3:1 non-text contrast
 * (fishball-test-helpers/wcag WCAG.shape) against that background.
 */
export const RENDER = Object.freeze({
  schemes: Object.freeze(['light', 'dark']),
  media: 'prefers-color-scheme',
  colorScheme: 'light dark',
  /** The requirement names no area, so a row asserts only that the icon shows at all. */
  minVisiblePixels: 1,
  background: 'Canvas',
  canvasPx: 48,
  viewport: Object.freeze({ width: 200, height: 200 }),
  /** getImageData's RGBA stride and channel maximum. */
  channels: 4,
  channelMax: 255,
})

/** DSH's metadata reader (dsh-app-boot's built entry exports readPluginMeta) and the XML parser DSH ships. */
export const READER = Object.freeze({ package: 'dsh-app-boot', saxes: 'saxes' })

/** Throwaway folders: the resolution roots DSH reads from. Under the run's TMPDIR. */
export const TEMP = Object.freeze({ prefix: 'fbtest-package-icons-', modules: 'node_modules' })

/** PI-BVA-01: synthetic packages whose icon is exactly n bytes, read by DSH's reader. */
export const SIZE = Object.freeze({
  svg: Object.freeze({ head: '<svg xmlns="http://www.w3.org/2000/svg" viewBox="0 0 1 1"><!--', tail: '--></svg>', pad: ' ' }),
  namePrefix: 'fbtest-icon-size-',
  file: './icon.svg',
  /** DSH's refusal names the limit. */
  refusal: /256 KiB/u,
  rows: Object.freeze([
    { partition: 'max - 1 byte', bytes: RULE.maxBytes - 1, accepted: true },
    { partition: 'exactly max (256 KiB)', bytes: RULE.maxBytes, accepted: true },
    { partition: 'max + 1 byte', bytes: RULE.maxBytes + 1, accepted: false },
  ].map(Object.freeze)),
})

/** PI-DT-02: the self-contained rule over synthetic SVGs (its own oracle check). */
const doc = (body) => '<svg xmlns="http://www.w3.org/2000/svg" xmlns:xlink="http://www.w3.org/1999/xlink" viewBox="0 0 24 24">' + body + '</svg>'
export const LINT = Object.freeze([
  { partition: 'fixed hex fills', svg: doc('<rect width="24" height="24" fill="#101010"/>'), flagged: false },
  { partition: 'a currentColor comment only', svg: doc('<!-- currentColor never reaches an img --><path d="M0 0h1" stroke="#000"/>'), flagged: false },
  { partition: 'fill="currentColor"', svg: doc('<path d="M0 0h1" fill="currentColor"/>'), flagged: true },
  { partition: 'style with currentcolor', svg: doc('<path d="M0 0h1" style="stroke: currentcolor"/>'), flagged: true },
  { partition: '<style> sheet with currentColor', svg: doc('<style>path { fill: currentColor }</style><path d="M0 0h1"/>'), flagged: true },
  { partition: '<script>', svg: doc('<script>void 0</script>'), flagged: true },
  { partition: 'event handler attribute', svg: doc('<rect width="1" height="1" onload="void 0"/>'), flagged: true },
  { partition: 'href to http', svg: doc('<image href="https://example.invalid/a.png" width="1" height="1"/>'), flagged: true },
  { partition: 'xlink:href to file', svg: doc('<use xlink:href="file:///tmp/a.svg#a"/>'), flagged: true },
  { partition: 'href to a relative file', svg: doc('<use href="other.svg#a"/>'), flagged: true },
  { partition: 'href to a fragment', svg: doc('<defs><path id="a" d="M0 0h1"/></defs><use href="#a"/>'), flagged: false },
  { partition: 'href to embedded data', svg: doc('<image href="data:image/png;base64,AA==" width="1" height="1"/>'), flagged: false },
  { partition: 'fill url(#gradient)', svg: doc('<defs><linearGradient id="g"/></defs><rect width="1" height="1" fill="url(#g)"/>'), flagged: false },
  { partition: 'fill url(http…)', svg: doc('<rect width="1" height="1" fill="url(http://example.invalid/g.svg#g)"/>'), flagged: true },
  { partition: '<style> @import', svg: doc('<style>@import url(theme.css);</style>'), flagged: true },
  { partition: 'xml-stylesheet instruction', svg: '<?xml-stylesheet href="theme.css"?>' + doc('<path d="M0 0h1"/>'), flagged: true },
].map(Object.freeze))

/**
 * PI-DT-03: the visibility measure over controls, one per scheme × outcome cell: a black mark reads
 * on light and not on dark, a white mark the reverse.
 */
const mark = (fill) => '<svg xmlns="http://www.w3.org/2000/svg" width="24" height="24" viewBox="0 0 24 24"><rect width="24" height="24" fill="' + fill + '"/></svg>'
export const VISIBLE = Object.freeze([
  { partition: 'black mark', svg: mark('#000000'), light: true, dark: false },
  { partition: 'white mark', svg: mark('#FFFFFF'), light: false, dark: true },
].map(Object.freeze))

/** PI-CONSIST glyph oracle: no glyph group, no path, missing / empty / blank data, drawn data (alone and beside a blank one). */
export const GLYPH_ORACLE = Object.freeze([
  { paths: null, drawn: false },
  { paths: '', drawn: false },
  { paths: '<path/>', drawn: false },
  { paths: '<path d=""/>', drawn: false },
  { paths: '<path d=" "/>', drawn: false },
  { paths: '<path d="M1 1H2"/><path d=""/>', drawn: false },
  { paths: '<path d="M1 1H2"/>', drawn: true },
].map(Object.freeze))
