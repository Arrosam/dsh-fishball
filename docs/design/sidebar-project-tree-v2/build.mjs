#!/usr/bin/env node
/**
 * Builds frame.html, the sidebar Project tree mockup (scheme 2, hanging lines), inside DSH's real sidebar chrome (design only).
 *
 * Everything but the new tree comes from the code that draws the sidebar today, read at build time:
 * - DSH's page and theme sheets, and the AppFrame, SidebarRoot, Button, StateDot, Tag and Tooltip CSS
 *   modules of the installed DSH (the same readers the core UI's Chromium layout tests use), with the
 *   class names those sheets define, and DSH's icon artwork for the document sprite;
 * - fishball-page's mounted rules (its real client, run in the test page harness), fishball-ui's
 *   brand and DSH-targets rules (their real clients), and the shared drawn-icon region;
 * - src/tree.css and src/tree.js: the proposed tree; src/scenes.js: mock data.
 *
 * Run from the repository: node docs/design/sidebar-project-tree-v2/build.mjs
 */
import fs from 'node:fs'
import path from 'node:path'
import { createHash } from 'node:crypto'
import { fileURLToPath } from 'node:url'

// The DSH the running Fishball uses. The helpers pick a DSH once, when they load (FBTEST_DSH_VERSION, else
// the launcher's, which can be another version), so it is named before they are imported.
process.env.FBTEST_DSH_VERSION ??= '0.3.0-rc.2'
const { frontendStyles, themeSheets } = await import('fishball-test-helpers/browser')
const { DSH_VERSION, dshPackageDir } = await import('fishball-test-helpers/dsh')
const { createBrowserSandbox } = await import('fishball-test-helpers/browser-sandbox')
const { cssModule } = await import('../../../dsh-fishball/packages/core/ui/tests/package/frame-layout.mjs')
const { navPage } = await import('../../../dsh-fishball/packages/core/ui/tests/support/nav-page.mjs')
const { PAGE_CLIENT } = await import('../../../dsh-fishball/packages/core/ui/tests/support/page-client.mjs')

const HERE = path.dirname(fileURLToPath(import.meta.url))
const ROOT = path.resolve(HERE, '../../..')
const UI = path.join(ROOT, 'dsh-fishball/packages/core/ui')
const BUILD = Object.freeze({
  out: path.join(HERE, 'frame.html'),
  src: Object.freeze({ css: path.join(HERE, 'src/tree.css'), scenes: path.join(HERE, 'src/scenes.js'), tree: path.join(HERE, 'src/tree.js') }),
  pageClient: path.join(UI, 'fishball-page/client.js'),
  drawnIcon: path.join(UI, 'src/drawn-icon.js'),
  drawnRegion: /\/\/ #region drawn-icon\n([\s\S]*?)\/\/ #endregion drawn-icon/,
  /** [package, CSS module, key in window.DSH.cls] */
  modules: Object.freeze([
    ['dsh-client-ui-layout', 'AppFrame', 'frame'], ['dsh-client-ui-sidebar', 'SidebarRoot', 'side'],
    ['dsh-client-ui-primitives', 'Button', 'button'], ['dsh-client-ui-primitives', 'StateDot', 'dot'],
    ['dsh-client-ui-primitives', 'Tag', 'tag'], ['dsh-client-ui-primitives', 'Tooltip', 'tooltip'],
  ]),
  /** fishball-ui chunks and the part each one exports. */
  parts: Object.freeze([['client.strip.js', 'stripPart'], ['client.brand.js', 'brandPart']]),
  /** The DSH packages whose CSS or artwork the page copies; their licence notices travel with it (MIT). */
  licensed: Object.freeze(['dsh-web-frontend', 'dsh-client-ui-theme', 'dsh-client-ui-layout', 'dsh-client-ui-sidebar', 'dsh-client-ui-primitives']),
  artwork: path.join('src', 'client', 'icons', 'artwork.ts'),
  glyphs: Object.freeze(['panel-left-outline', 'settings-outline', 'chevron-right-outline', 'triangle-right-fill', 'plugin-pinwheel-outline', 'clock-outline']),
  /** DSH's regular icon weight (artwork.ts ICON_REGULAR_STROKE) and the sprite's dropped root attributes (ui-theme icon-sprite.ts). */
  regularStroke: '1', dropped: Object.freeze(['width', 'height', 'xmlns', 'class', 'aria-hidden']),
  /** A CSS module class: a 6-character hash (a leading underscore before a digit), then the local name. */
  moduleClass: /\.(_?[A-Za-z0-9-][\w-]{5})_([a-z][A-Za-z0-9]*)/g,
  sandbox: Object.freeze({ lang: 'zh', baseURI: 'http://127.0.0.1/' }),
})

const read = (file) => fs.readFileSync(file, 'utf8')
const digest = (file) => createHash('sha256').update(fs.readFileSync(file)).digest('hex').slice(0, 12)

/** A CSS module's local names to the classes its sheet defines (read from the sheet itself). */
function classesOf(css) {
  const classes = {}
  for (const [, hash, name] of css.matchAll(BUILD.moduleClass)) classes[name] ??= hash + '_' + name
  return classes
}

/** A fishball-ui part's stylesheet: its real chunk run in the browser sandbox, its mountStyle call captured. */
function partCss(file, part) {
  const page = createBrowserSandbox(BUILD.sandbox)
  page.runFile(path.join(UI, file))
  const registration = page.registrations.find((entry) => entry.chunk === file)
  const inert = new Proxy(function () { return null }, { get: () => inert, apply: () => null })
  const sheets = []
  const kit = new Proxy({}, { get: (_, key) => (key === 'mountStyle' ? (id, text) => { sheets.push(text); return () => {} } : key === 'topic' ? {} : () => inert) })
  const ctx = new Proxy({}, { get: (_, key) => (key === 'effect' ? (effect) => { try { effect() } catch { /* only the style effect matters */ } } : inert) })
  registration.factory(() => inert)[part](kit).apply(ctx)
  if (sheets.length === 0) throw new Error(file + ' mounted no style')
  return sheets.join('\n')
}

/** fishball-page's mounted rules, from its real client in the page harness (zh, a wide window). */
async function pageRules() {
  // The harness resolves fishball-page through node_modules, which may belong to another checkout:
  // refuse to build from rules that are not this checkout's.
  if (digest(PAGE_CLIENT) !== digest(BUILD.pageClient)) {
    throw new Error('the harness loads ' + PAGE_CLIENT + ', which differs from this checkout\'s fishball-page client; build from a checkout whose node_modules resolve to it')
  }
  const cleanups = []
  const page = await navPage({ after: (fn) => cleanups.push(fn) }, { lang: 'zh' })
  const rules = page.styles()
  for (const cleanup of cleanups.reverse()) await cleanup()
  return rules
}

/** One comment per distinct licence text of the copied DSH packages, naming the packages it covers. */
function licences() {
  const texts = new Map()
  for (const pkg of BUILD.licensed) {
    const text = read(path.join(dshPackageDir(pkg), 'LICENSE')).trim()
    texts.set(text, [...(texts.get(text) ?? []), '@deepseek-ai/' + pkg])
  }
  return [...texts].map(([text, pkgs]) => '<!-- ' + pkgs.join(', ') + ' (DSH ' + DSH_VERSION + '):\n' + text.replaceAll('--', '- -') + '\n-->').join('\n')
}

/** DSH's icon sprite for the glyphs the mockup draws: one symbol per glyph, as ui-theme mounts it. */
function sprite() {
  const artwork = read(path.join(dshPackageDir('dsh-client-ui-primitives'), BUILD.artwork))
  const symbols = BUILD.glyphs.map((glyph) => {
    const line = artwork.split('\n').find((text) => text.trimStart().startsWith("'" + glyph + "':"))
    const markup = line && /(<svg[\s\S]*?<\/svg>)/.exec(line)?.[1]
    if (!markup) throw new Error('no artwork for ' + glyph)
    const svg = markup.replaceAll('${strokeWidth}', BUILD.regularStroke)
    const [, attrs, body] = /^<svg([^>]*)>([\s\S]*)<\/svg>$/.exec(svg)
    const kept = [...attrs.matchAll(/([\w:-]+)="([^"]*)"/g)].filter(([, name]) => !BUILD.dropped.includes(name)).map(([all]) => all).join(' ')
    return '<symbol id="dsw-icon-' + glyph + '-regular" ' + kept + '>' + body + '</symbol>'
  })
  return '<svg aria-hidden="true" data-dsh-icon-sprite="" style="position: absolute; width: 0; height: 0; overflow: hidden">' + symbols.join('') + '</svg>'
}

async function main() {
  const dsh = [...frontendStyles().sheets, ...themeSheets()]
  const modules = BUILD.modules.map(([pkg, name, key]) => ({ key, name, css: cssModule(pkg, name).css }))
  const cls = Object.fromEntries(modules.map(({ key, css }) => [key, classesOf(css)]))
  const page = await pageRules()
  const parts = BUILD.parts.map(([file, part]) => ({ file, css: partCss(file, part) }))
  const region = BUILD.drawnRegion.exec(read(BUILD.drawnIcon))?.[1]
  if (!region) throw new Error('no drawn-icon region in ' + BUILD.drawnIcon)
  const style = (src, css) => '<style data-src="' + src + '">\n' + css + '\n</style>'
  const html = [
    '<!doctype html>',
    '<html lang="zh-CN" data-fishball-page data-fishball-session>',
    '<head>',
    '<meta charset="utf-8">',
    '<meta name="viewport" content="width=device-width, initial-scale=1">',
    '<title>侧栏项目树 · 挂线树 · 交互稿</title>',
    '<!-- Generated by build.mjs; do not edit. The DSH ' + DSH_VERSION + ' client CSS and icon artwork below are copied under the licences that follow; the Fishball rules come from this repository. -->',
    licences(),
    ...dsh.map((css, index) => style('dsh:page-' + index, css)),
    ...modules.map(({ name, css }) => style('dsh:' + name, css)),
    // One sheet per rule: the page inserts each rule on its own (CSSOM), so one the browser rejects
    // must not swallow the rules after it.
    ...page.map((rule, index) => style('fishball-page#' + index, rule)),
    ...parts.map(({ file, css }) => style('fishball-ui:' + file, css)),
    style('design:tree', read(BUILD.src.css)),
    '</head>',
    '<body>',
    sprite(),
    '<div id="root"></div>',
    '<script>window.DSH = ' + JSON.stringify({ version: DSH_VERSION, cls }) + '</script>',
    '<script>\n' + region + 'window.DRAWN_KIT = { DRAWN_ICON, drawnIconOf, drawnKey, drawnSeedOf, drawnIconView }\n</script>',
    '<script>\n' + read(BUILD.src.scenes) + '</script>',
    '<script>\n' + read(BUILD.src.tree) + '</script>',
    '</body>',
    '</html>',
    '',
  ].join('\n')
  fs.writeFileSync(BUILD.out, html)
  console.log('DSH ' + DSH_VERSION + ': wrote ' + path.relative(ROOT, BUILD.out) + ' (' + Math.round(html.length / 1024) + ' KiB)')
}

await main()
process.exit(0)
