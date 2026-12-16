/**
 * A real headless Chromium for browser rows, driven over the DevTools protocol on loopback only,
 * and the current DSH's page styles to load in it.
 *
 * - The browser: dsh-test-support's launcher (./chromium there) with `FBTEST_CHROME`, else the newest
 *   local Playwright headless shell; a fresh temp profile, the mock keychain and the basic password
 *   store, loopback DevTools only. `launchChromium()` answers null when no Chromium is installed, so a
 *   case can skip with BROWSER.skipNoChrome.
 * - Loopback origins: `startEnvironment({origins})` serves each origin's route table on its own port
 *   (distinct ports are distinct browser origins, so storage is really partitioned) and opens tabs.
 * - Measuring: `measure(html, fn, arg)` loads a document in a fresh tab of one shared browser and
 *   evaluates `fn(arg)` in it; `PROBE` is a colour probe for contrast rows (./wcag computes the ratio).
 * - DSH's styles: `frontendStyles()` (the stylesheets dsh-web-frontend's index.html links, in order,
 *   then the real Tag's module sheet when the page CSS lacks it),
 *   `themeSheets()` (dsh-client-ui-theme's own sheets, collected by running its plugin's sheet
 *   effects), and `documentOf({tree, sheets, dark})`, a document with DSH's styles, its theme, a
 *   page's own sheets and a ./react-shim tree written as HTML. Chromium resolves `var(--dsw-…)`,
 *   `color-mix()`, the cascade and `::placeholder` as DSH's page does, so rows need no CSS evaluator.
 */
import { readFileSync } from 'node:fs'
import path from 'node:path'
import { CHROMIUM, chromeBinary as chromeBinaryOf, launchChromium as launchWith, openTab } from 'dsh-test-support/chromium'
import { untilOrFail } from 'dsh-test-support/wait'
import { createBrowserSandbox } from './browser-sandbox.mjs'
import { LOOPBACK, LoopbackListener } from './loopback.mjs'
import { DSH_VERSION, dshPackageDir } from './dsh.mjs'
import { STAND_IN } from './dsh-primitives.mjs'
import { createReactShim, jsxRuntime } from './react-shim.mjs'

// The launcher, the DevTools client and tabs are dsh-test-support's (./chromium there), shared with
// the connector side; re-exported for existing imports.
export { Devtools, KEYS, attachTab, keyFor, openTab } from 'dsh-test-support/chromium'
import { attachTab } from 'dsh-test-support/chromium'

export const BROWSER = Object.freeze({
  env: 'FBTEST_CHROME',
  tempPrefix: 'fbtest-chrome-',
  loopback: LOOPBACK.ipv4,
  blank: CHROMIUM.blank,
  loadBudgetMs: 15000,
  pollMs: 20,
  /** Why a browser row is skipped (harness only). */
  skipNoChrome: 'no Chromium on this machine (set FBTEST_CHROME, or install the Playwright headless shell)',
  noStore: 'no-store',
  types: Object.freeze({ html: 'text/html', js: 'text/javascript', css: 'text/css', text: 'text/plain' }),
})

/** The Chromium binary: FBTEST_CHROME (null if it does not exist), else the newest Playwright headless shell, else null. */
export const chromeBinary = () => chromeBinaryOf(BROWSER.env)

/**
 * Start a bare headless Chromium: `{devtools, stop}`, or null when no Chromium binary exists. A
 * Chromium that exists but cannot start rejects after cleanup.
 */
export const launchChromium = () => launchWith({ env: BROWSER.env, tempPrefix: BROWSER.tempPrefix, pollMs: BROWSER.pollMs })

/** A content type from a file name (`.js`, `.mjs`, `.css`, `.html`), else text. */
const typeOf = (name) => (/\.m?js$/.test(name) ? BROWSER.types.js : /\.css$/.test(name) ? BROWSER.types.css : /(\.html?|\/)$/.test(name) ? BROWSER.types.html : BROWSER.types.text)

/**
 * Start the browser and loopback origins. Returns null when no Chromium binary exists.
 * @param options.origins - `{name: routes}`; `routes` maps a pathname to `() => body` (string or
 *   Buffer; content type from the path) or `() => ({type, body, status})`, or is a function
 *   `(url) => that | undefined` (undefined answers 404). Every answer is `cache-control: no-store`.
 * @returns {{ devtools, origin(name), closedOrigin, openTab(url, options), open(name, path, options), stop() }}
 *   `closedOrigin` is a port that was free and is closed again: a navigation there never loads.
 *   `open` opens a tab on one origin and waits until its document is complete.
 */
export async function startEnvironment({ origins = {} } = {}) {
  if (!chromeBinary()) return null
  const servers = []
  let browser = null
  const stop = async () => {
    await browser?.stop()
    await Promise.all(servers.map((server) => server.close()))
  }
  try {
    const urls = {}
    for (const [name, routes] of Object.entries(origins)) {
      const server = new LoopbackListener(async (req, res) => {
        const url = new URL(req.url, 'http://' + req.headers.host)
        const route = typeof routes === 'function' ? () => routes(url) : routes[url.pathname]
        const answer = route ? await route(url) : undefined
        if (answer === undefined) { res.writeHead(404, { 'content-type': BROWSER.types.text }); res.end('not found'); return }
        const full = typeof answer === 'object' && !Buffer.isBuffer(answer) ? answer : { body: answer }
        res.writeHead(full.status ?? 200, { 'content-type': full.type ?? typeOf(url.pathname), 'cache-control': BROWSER.noStore })
        res.end(full.body)
      })
      servers.push(server)
      urls[name] = `http://${BROWSER.loopback}:${await server.listen()}`
    }
    browser = await launchChromium()
    // The binary vanished since the check above: as if none were installed.
    if (!browser) { await stop(); return null }
    const { devtools } = browser
    const closed = new LoopbackListener(() => {})
    const closedOrigin = `http://${BROWSER.loopback}:${await closed.listen()}`
    await closed.close()
    const origin = (name) => { if (!(name in urls)) throw new Error('no origin ' + name); return urls[name] }
    return {
      devtools, origin, closedOrigin,
      openTab: (url, options) => openTab(devtools, url, options),
      async open(name, pathname = '/', options) {
        const tab = await openTab(devtools, origin(name) + pathname, options)
        await untilOrFail(() => tab.evaluate('document.readyState === "complete"').catch(() => false), BROWSER.loadBudgetMs, name + pathname, BROWSER.pollMs)
        return tab
      },
      stop,
    }
  } catch (error) {
    await stop()
    throw error
  }
}

// ------------------------------------------------------------------------- measuring in one shared browser

let shared = null
/** One headless Chromium for a test file, started on first use; `stopBrowser` ends it. Rejects when none is installed. */
export function sharedBrowser() {
  shared ??= launchChromium().then((started) => {
    if (!started) throw new Error(BROWSER.skipNoChrome)
    return started
  })
  return shared
}
/** Stop the shared browser if a case started it (register as the file's `after` hook). */
export async function stopBrowser() {
  const started = await shared?.catch(() => null)
  shared = null
  await started?.stop()
}

/**
 * Load `html` in a fresh tab of the shared browser and evaluate `expression` (a function's source,
 * applied to `arg` as JSON) in it; the tab closes afterwards. Returns its JSON value.
 * `viewport` `{width, height}` (CSS px) is emulated before the document loads, so media queries see it.
 */
export async function measure(html, expression, arg, viewport) {
  return measureIn((await sharedBrowser()).devtools, html, expression, arg, viewport)
}

/** `measure` in a browser the caller already holds (a startEnvironment's `devtools`): no second Chromium. */
export async function measureIn(devtools, html, expression, arg, viewport) {
  const tab = await attachTab(devtools)
  try {
    if (viewport) await tab.resize(viewport.width, viewport.height)
    await devtools.send('Page.enable', {}, tab.sessionId)
    const { frameTree } = await devtools.send('Page.getFrameTree', {}, tab.sessionId)
    await devtools.send('Page.setDocumentContent', { frameId: frameTree.frame.id, html }, tab.sessionId)
    return await tab.call(expression, arg)
  } finally {
    await tab.close()
  }
}

// ------------------------------------------------------------------------- DSH's page styles

/** DSH's installed files these helpers read, and its theme's public shape. */
export const DSH_STYLES = Object.freeze({
  theme: Object.freeze({ package: 'dsh-client-ui-theme', file: path.join('lib', 'client.js') }),
  /** Since DSH 0.3.0 the real Tag's rules are a CSS module this package registers, not page CSS. */
  primitives: Object.freeze({ package: 'dsh-client-ui-primitives', file: path.join('lib', 'client.js') }),
  frontend: Object.freeze({ package: 'dsh-web-frontend', dist: 'dist', index: 'index.html' }),
  /** The stylesheet links of DSH's page, in document order. */
  stylesheetLink: /<link[^>]*rel="stylesheet"[^>]*href="([^"]+)"[^>]*>/g,
  /** DSH's Tag rule names its tones (`.<class>[data-tone=success]{…}`): the module class the real Tag renders. */
  tagClass: /\.([\w-]+)\[data-tone=success\]/,
  /** The label the theme gives each of its sheet effects (`ui-theme: <name> stylesheet`). */
  themeSheetLabel: /stylesheet$/,
  /** The light theme is `body`'s rules, the dark one `body[data-ds-dark-theme]`. */
  darkAttribute: 'data-ds-dark-theme',
  tagPrimitive: 'Tag',
  styleTag: 'style',
  lang: 'en',
  base: 'http://127.0.0.1/',
})

/**
 * The style context a sheet's text producer receives. DSH 0.3 registers each sheet's text as a
 * producer `(context) => css` (dsh-package-manifest ClientModuleStyleContext), resolved by the
 * renderer with its package-asset resolver; this sandbox has no asset route, so a reference resolves
 * to itself, as the client graph's `require.asset` does (dsh-test-support client-graph).
 */
const SHEET_CONTEXT = Object.freeze({ asset: (reference) => reference })
/**
 * One registered sheet's CSS. Older DSH registers the text itself; injecting a producer's source
 * instead makes the page drop the first rule, the light theme's token block.
 */
const sheetText = ({ text }) => (typeof text === 'function' ? text(SHEET_CONTEXT) : text)

/** The CSS of every sheet one DSH client package's main registration lists in its metadata, in order. */
function registeredSheets({ package: name, file }, version) {
  const page = createBrowserSandbox({ lang: DSH_STYLES.lang, baseURI: DSH_STYLES.base })
  page.runFile(path.join(dshPackageDir(name, version), file))
  const registration = page.registrations.find((entry) => !entry.chunk)
  return Object.values(registration.meta().stylesheets ?? {}).map(sheetText)
}

const themeCache = new Map()
/**
 * DSH publishes theme sheets in client registration metadata, not plugin effects.
 */
export function themeSheets(version = DSH_VERSION) {
  if (themeCache.has(version)) return themeCache.get(version)
  const sheets = Object.freeze(registeredSheets(DSH_STYLES.theme, version))
  if (sheets.length === 0) throw new Error('dsh-client-ui-theme mounted no sheet on DSH ' + version)
  themeCache.set(version, sheets)
  return sheets
}

const frontendCache = new Map()
const tagClassIn = (sheets) => sheets.map((css) => DSH_STYLES.tagClass.exec(css)?.[1]).find(Boolean) ?? null
/**
 * DSH's page stylesheets (dsh-web-frontend index.html's links, in order) and the real Tag's module
 * class (null if none). When the page CSS has no Tag rule (DSH 0.3.0 and later), the Tag's own module
 * sheet from dsh-client-ui-primitives follows them, as the renderer mounts it with the primitives, so a
 * Tag stand-in keeps both the real class and its rules.
 */
export function frontendStyles(version = DSH_VERSION) {
  if (frontendCache.has(version)) return frontendCache.get(version)
  const dist = path.join(dshPackageDir(DSH_STYLES.frontend.package, version), DSH_STYLES.frontend.dist)
  const html = readFileSync(path.join(dist, DSH_STYLES.frontend.index), 'utf8')
  const page = [...html.matchAll(DSH_STYLES.stylesheetLink)].map((m) => readFileSync(path.join(dist, m[1]), 'utf8'))
  const tagSheet = tagClassIn(page) ? [] : registeredSheets(DSH_STYLES.primitives, version).filter((css) => DSH_STYLES.tagClass.test(css))
  const sheets = Object.freeze([...page, ...tagSheet])
  const tagClass = tagClassIn(sheets)
  const styles = Object.freeze({ sheets, tagClass })
  frontendCache.set(version, styles)
  return styles
}

/** How many of a documentOf document's sheets are DSH's (page styles, then theme): a page's own sheets follow them. */
export const dshSheetCount = (version = DSH_VERSION) => frontendStyles(version).sheets.length + themeSheets(version).length

const VOID = new Set(['input', 'img', 'br', 'hr', 'meta', 'link'])
const escapeText = (text) => String(text).replace(/&/g, '&amp;').replace(/</g, '&lt;').replace(/>/g, '&gt;')
const escapeAttr = (text) => escapeText(text).replace(/"/g, '&quot;')
const ATTR_NAME = Object.freeze({ className: 'class', htmlFor: 'for', tabIndex: 'tabindex' })
const kebab = (name) => name.replace(/[A-Z]/g, (c) => '-' + c.toLowerCase())

/**
 * One rendered host node (./react-shim) as HTML. A Tag stand-in (./dsh-primitives) gets the real
 * Tag's module class first, as DSH's Tag renders `clsx(tag, className)`.
 */
export function htmlOf(node, tagClass = frontendStyles().tagClass) {
  if (typeof node === 'string') return escapeText(node)
  const props = { ...node.props }
  if (props[STAND_IN.primitive] === DSH_STYLES.tagPrimitive) props.className = [tagClass, props.className].filter(Boolean).join(' ')
  let inner = (node.children ?? []).map((c) => htmlOf(c, tagClass)).join('')
  if (node.tag === 'textarea' && props.value !== undefined) { inner = escapeText(props.value); delete props.value }
  const attrs = Object.entries(props).flatMap(([name, value]) => {
    if (value === undefined || value === null || value === false || typeof value === 'function' || name === 'key' || name === 'ref') return []
    if (name === 'style' && typeof value === 'object') return [`style="${escapeAttr(Object.entries(value).map(([k, v]) => `${kebab(k)}:${v}`).join(';'))}"`]
    if (typeof value === 'object') return []
    const attr = ATTR_NAME[name] ?? name
    return [value === true ? attr : `${attr}="${escapeAttr(value)}"`]
  })
  const open = `<${node.tag}${attrs.length ? ' ' + attrs.join(' ') : ''}>`
  return VOID.has(node.tag) ? open : `${open}${inner}</${node.tag}>`
}

/**
 * The full document: DSH's page styles, DSH's theme sheets, then `sheets` (a page's own, mounted
 * after DSH's as a real page mounts them), and `tree` (host nodes) or `body` (HTML) in `<body>`,
 * dark when `dark` is set.
 */
export function documentOf({ tree = [], body = '', sheets = [], dark = false, version = DSH_VERSION } = {}) {
  const { sheets: page, tagClass } = frontendStyles(version)
  const styles = [...page, ...themeSheets(version), ...sheets].map((css) => `<style>${css}</style>`).join('')
  const content = tree.map((n) => htmlOf(n, tagClass)).join('') + body
  return `<!doctype html><html><head><meta charset="utf-8">${styles}</head><body${dark ? ' ' + DSH_STYLES.darkAttribute : ''}>${content}</body></html>`
}

/**
 * The page-side colour probe (runs in Chromium; plain source, no imports), for `measure(html, PROBE, arg)`:
 * - `target`: the measured element's selector; `tone` (optional): its closest ancestor-or-self that
 *   carries the colours; `behind`: 'parent' to read the element the tone sits on;
 * - `root`: every element from the target up to the first matching it is "measured";
 * - `ownSheetsFrom`: the index of the first sheet whose rules are read (`dshSheetCount()`);
 * - `notLiteral`: colour words that are not a hard-coded colour (transparent, currentcolor, …);
 * - `colours`: CSS colour expressions to resolve in the target's parent.
 * Returns the computed text and ::placeholder colours, the background layers from the target, the
 * tone and the behind element outwards (./wcag `backdrop` paints them), the tone's outlines (inset
 * box-shadows with a spread, borders with a width), every declaration of the read sheets' rules that
 * select a measured element with the hard-coded colours in its value, and the resolved expressions.
 * `{missing: selector}` when the target or tone is not found.
 */
export const PROBE = String(function probe(arg) {
  const css = (el, pseudo) => getComputedStyle(el, pseudo ?? null)
  const layers = (el) => { const out = []; for (let at = el; at; at = at.parentElement) out.push(css(at).backgroundColor); return out }
  const target = document.querySelector(arg.target)
  if (!target) return { missing: arg.target }
  const tone = arg.tone ? target.closest(arg.tone) : target
  if (!tone) return { missing: arg.tone }
  const behind = arg.behind === 'parent' ? tone.parentElement : null
  // Chromium serialises each box-shadow as "<colour> <x> <y> <blur> <spread> [inset]", comma separated at the top level.
  const shadows = (text) => {
    if (!text || text === 'none') return []
    const parts = []; let depth = 0; let part = ''
    for (const ch of text) { if (ch === '(') depth++; if (ch === ')') depth--; if (ch === ',' && depth === 0) { parts.push(part.trim()); part = '' } else part += ch }
    parts.push(part.trim())
    return parts.map((p) => { const close = p.indexOf(')'); return { colour: p.slice(0, close + 1), lengths: p.slice(close + 1).trim().split(/\s+/) } })
  }
  const outlines = shadows(css(tone).boxShadow).filter((s) => s.lengths.includes('inset') && parseFloat(s.lengths[3] ?? '0') > 0).map((s) => ({ kind: 'inset box-shadow', colour: s.colour }))
  for (const side of ['Top', 'Right', 'Bottom', 'Left']) {
    const s = css(tone)
    if (parseFloat(s['border' + side + 'Width']) > 0 && s['border' + side + 'Style'] !== 'none') outlines.push({ kind: 'border-' + side.toLowerCase(), colour: s['border' + side + 'Color'] })
  }
  const measured = []
  for (let at = target; at; at = at.parentElement) { measured.push(at); if (arg.root && at.matches(arg.root)) break }
  const literalsOf = (value) => {
    const bare = value.replace(/--[\w-]+/g, ' ')
    const found = [...bare.matchAll(/#[0-9a-f]{3,8}\b|\b(?:rgba?|hsla?|hwb|lab|lch|oklab|oklch|color)\(/gi)].map((m) => m[0])
    for (const word of bare.split(/[^\w-]+/)) if (word && !/^-?\d/.test(word) && !(arg.notLiteral ?? []).includes(word.toLowerCase()) && CSS.supports('color', word)) found.push(word)
    return found
  }
  const declarations = []
  const visit = (rules) => {
    for (const rule of rules) {
      if (rule.cssRules && !rule.selectorText) { visit(rule.cssRules); continue }
      if (!rule.selectorText) continue
      const plain = rule.selectorText.replace(/::?(placeholder|before|after|marker|selection)/g, '')
      let hit = false
      try { hit = measured.some((el) => el.matches(plain)) } catch { hit = false }
      if (!hit) continue
      // cssText keeps a shorthand whose value holds var() as written (its longhands read empty).
      for (const decl of rule.style.cssText.split(';').map((d) => d.trim()).filter(Boolean)) {
        const at = decl.indexOf(':')
        const value = decl.slice(at + 1).trim()
        declarations.push({ selector: rule.selectorText, property: decl.slice(0, at).trim(), value, literals: literalsOf(value) })
      }
    }
  }
  for (const sheet of [...document.styleSheets].slice(arg.ownSheetsFrom ?? 0)) visit(sheet.cssRules)
  const colours = {}
  for (const expression of arg.colours ?? []) {
    const el = document.createElement('span')
    el.style.color = expression
    target.parentElement.appendChild(el)
    colours[expression] = css(el).color
    el.remove()
  }
  const placeholder = css(target, '::placeholder')
  return {
    text: css(target).color,
    toneText: css(tone).color,
    placeholderAttr: target.getAttribute('placeholder'),
    shownText: target.textContent.trim(),
    placeholder: { colour: placeholder.color, opacity: Number(placeholder.opacity) },
    layers: layers(target),
    toneLayers: layers(tone),
    behindLayers: behind ? layers(behind) : null,
    outlines,
    declarations,
    colours,
  }
})
