/**
 * Oracle values of the family icon rows. They come from the requirement the lead relayed (2026-11-21:
 * every amenities package gets a plugin icon), the ICON-SET criteria (the user, 2026-11-18) and DSH's
 * own manifest-icon reader, dsh-app-boot src/package-meta.ts (iconOf / readPluginMeta), never from an
 * implementation:
 * - a package declares a manifest "icon" naming an existing SVG under the package, listed in its
 *   "files" so it ships; DSH accepts a relative path with no URL scheme, inside the manifest's folder
 *   after realpath, a regular file of at most 256 KiB, embedded as a base64 data URL;
 * - it is a valid SVG (well-formed XML, an <svg> root with a viewBox) that renders in an <img> on
 *   light and dark themes, so it depends on no currentColor and no external reference, and runs no script;
 * - every icon keeps the family base and draws its own glyph in the badge; icons are distinct per package.
 * The per-amenity rows, their shape against ICON-SET and the oracles' BVA rows are fishball-amenities' own.
 */

export const ID = Object.freeze({
  manifest: 'PI-EP-01', shipped: 'PI-EP-02', meta: 'PI-EP-03', svg: 'PI-EP-04', contained: 'PI-EP-05', distinct: 'PI-EP-06',
  render: 'PI-RENDER-01', family: 'PI-CONSIST',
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
 * against that background.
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
  minContrast: 3,
  channels: 4,
  channelMax: 255,
})

/** DSH's metadata reader (dsh-app-boot's built entry exports readPluginMeta) and the XML parser DSH ships. */
export const READER = Object.freeze({ package: 'dsh-app-boot', saxes: 'saxes' })

/** Throwaway folders: the resolution roots DSH reads from. Under the run's TMPDIR. */
export const TEMP = Object.freeze({ prefix: 'fbtest-package-icons-', modules: 'node_modules' })
