/**
 * MULTI-3 requirement F (PLAN-MULTI §6.4): DSH's real sidebar, restyled by fishball-page's CSS into
 * the narrow bottom bar, measured in a real headless Chromium (fishball-test-helpers/browser
 * `measure`). No product file is read.
 *
 * The document holds, in this order:
 * - DSH's page and theme sheets (fishball-test-helpers/browser `frontendStyles`, `themeSheets`);
 * - DSH's own layout and sidebar sheets: the CSS-module text the current DSH's dsh-client-ui-layout
 *   (AppFrame) and dsh-client-ui-sidebar (SidebarRoot) client bundles publish: since DSH 0.3.0 the
 *   registration's `meta().stylesheets` entry for the module, whose `text(context)` the renderer
 *   (dsh-client-ui-renderer's module styles) installs, and DSH's page stylesheets (dsh-web-frontend
 *   index.html's links);
 * - the rules fishball-page mounted while it ran in ../support/nav-page.mjs (its real client, unread);
 * - a frame written from DSH's own render code (AppFrame and SidebarRoot): the frame `div.<frame>`
 *   with `data-sidebar-collapsed` / `data-sidebar-drawer`, its `div.<sidebarCol>` holding the slot
 *   anchor `div[data-slot="sidebar"]` (renderer SlotOutlet, `display: contents`) and the sidebar root
 *   `div.<root>` (logo row, New Session, `nav.<panelList>` of panel rows, `div.<regionArea>` >
 *   `div[data-slot="sidebar.workspaces"]`, the footer and Settings seats); then the centre column, the
 *   rightbar column, the bottom row and the overlay layer. A DSH whose layout has the narrow drawer
 *   (DRAWER_LAYOUT: 0.2.2-rc.1 and later, below 768px) adds the drawer mask and, in drawer mode, the
 *   leading seat with the opener (`button[data-sidebar-opener]`). Class names are read from each
 *   bundle's own module map;
 * - `<html data-fishball-page>` when the row is on Fishball's page.
 */
import fs from 'node:fs'
import { dshPackageDir } from 'fishball-test-helpers/dsh'
import { createBrowserSandbox } from 'fishball-test-helpers/browser-sandbox'
import { frontendStyles, themeSheets } from 'fishball-test-helpers/browser'
import { HOOK, LABEL, SLOT, WORDMARK } from '../support/brand.mjs'
import { FRAME_LAYOUT as L } from './polish-constants.mjs'

const BUNDLE = Object.freeze({
  file: 'lib/client.js', encoding: 'utf8', drawerAttribute: 'data-sidebar-drawer',
  /** The tail of a module sheet's metadata key (its source path in the package, e.g. src/client/markdown/…). */
  sheet: (name) => `/${name}.module.css`,
  sandbox: Object.freeze({ lang: 'en', baseURI: 'http://127.0.0.1/' }),
})
const bundleFile = (pkg) => `${dshPackageDir(pkg)}/${BUNDLE.file}`
const bundle = (pkg) => fs.readFileSync(bundleFile(pkg), BUNDLE.encoding)
/** The bundle's own stylesheet metadata (its main registration, not a chunk). */
function stylesheets(pkg) {
  const page = createBrowserSandbox(BUNDLE.sandbox)
  page.runFile(bundleFile(pkg))
  return page.registrations.find((entry) => !entry.chunk)?.meta?.().stylesheets ?? {}
}
// No sheet read here references an asset; a DSH whose sheet starts to would need the renderer's resolver.
const NO_ASSETS = Object.freeze({ asset: (reference) => { throw new Error('unexpected asset in a DSH module sheet: ' + reference) } })
const cache = new Map()
/** Whether the current DSH's layout has the narrow drawer (its AppFrame writes `data-sidebar-drawer`). */
export const DRAWER_LAYOUT = bundle(L.layoutPkg).includes(BUNDLE.drawerAttribute)

/** One CSS module of a DSH client bundle: its class map and the sheet it publishes. */
export function cssModule(pkg, name) {
  const key = pkg + '|' + name
  if (cache.has(key)) return cache.get(key)
  const source = bundle(pkg)
  const map = new RegExp(`\\b${name}_module_css_default\\s*=\\s*(\\{[^}]*\\})`).exec(source)
  const sheet = Object.entries(stylesheets(pkg)).find(([key]) => key.endsWith(BUNDLE.sheet(name)))?.[1]
  if (!map || !sheet) throw new Error(`no ${name} CSS module in ${pkg} of the current DSH`)
  const classes = Object.fromEntries([...map[1].matchAll(/"([\w-]+)"\s*:\s*["\`]([^"\`]+)["\`]/g)].map((m) => [m[1], m[2]]))
  const out = Object.freeze({ classes, css: sheet.text(NO_ASSETS) })
  cache.set(key, out)
  return out
}

const esc = (text) => String(text).replace(/&/g, '&amp;').replace(/</g, '&lt;').replace(/"/g, '&quot;')

/** AppFrame's drawer column width at `viewport`: the default preference, leaving the drawer edge gap. */
// Both also run in the live frame's page (narrow-frame.mjs), which passes FRAME_LAYOUT as `dims`.
export const drawerWidth = (viewport, dims = L) => Math.min(dims.wideWidth, Math.max(0, viewport - dims.drawerEdgeGap))
/** AppFrame's first grid track: 0 for a drawer (the column floats), else the rail or the wide column. */
export const sidebarTrack = ({ drawer, collapsed }, dims = L) => drawer ? dims.drawerTrack : collapsed ? dims.railWidth : dims.wideWidth
/** SidebarRoot's own root attributes (null: not rendered): role, aria-modal, aria-label, tabindex of a drawer. */
export const sidebarRootAttrs = ({ drawer, collapsed }, dims = L) => ({
  role: drawer ? dims.sidebarRoot.role : null,
  'data-shortcut-modal': drawer ? dims.sidebarRoot.shortcutModal : null,
  'aria-modal': drawer && !collapsed ? dims.sidebarRoot.modal : null,
  'aria-label': drawer ? dims.sidebarRoot.label : null,
  tabindex: drawer ? dims.sidebarRoot.tabIndex : null,
})

/**
 * The frame's HTML. `panels`: [{id, label}]; `collapsed` / `drawer` the layout's own attributes
 * (rc.1 sets `drawer` below 768px); `mark` whether `<html data-fishball-page>` is set; `viewport`
 * the width a drawer column is sized for. As in 0.3.0's AppFrame, a frame that starts with a closed
 * drawer starts `data-sidebar-instant`, and an open drawer makes the other columns inert.
 */
export function frameDocument({ panels, collapsed, drawer = false, mark, pageRules, viewport, workspaces = `<section ${L.workspacesHook}>targets</section>` }) {
  const frame = cssModule(L.layoutPkg, L.frameModule).classes
  const side = cssModule(L.sidebarPkg, L.sidebarModule).classes
  const slot = (key, inner = '') => `<div data-slot="${key}" style="display:contents">${inner}</div>`
  const rows = panels.map(({ id, label }) => `<button type="button" class="${side.panelRow}" aria-label="${esc(label)}" ${L.panelHook}="${esc(id)}"><span class="${side.panelGlyph}" aria-hidden="true">${slot(L.slot.panellist, `<svg ${L.iconHook}="${esc(id)}" width="18" height="18" viewBox="0 0 18 18"><rect width="18" height="18"/></svg>`)}</span></button>`).join('')
  // A drawer always renders wide identity, even while closed. A settled rc.5 rail instead
  // unmounts the wide control; templates let the live host switch without replacing nav actions.
  const wide = drawer || !collapsed
  const brand = `<button type="button" data-fbtest-wide-brand ${HOOK.control} aria-label="${LABEL.brand}" class="${side.brand} ${side.wide}"><span class="${side.brandIdentity}" aria-hidden="true"><span class="${side.brandMark}">${slot(SLOT.mark, `<svg ${HOOK.mark} width="24" height="24"></svg>`)}</span><span class="${side.brandName}">${slot(SLOT.name, `<span ${HOOK.name}>${WORDMARK.text}</span>`)}</span></span></button>`
  const newSession = `<button type="button" class="${side.newSession}" ${L.newSessionHook} aria-label="New session"><span>+</span></button>`
  const railMark = `<span class="${side.railMark}" aria-hidden="true">${slot(L.slot.brandMark, '<svg width="24" height="24"></svg>')}</span>`
  const rootAttrs = Object.entries(sidebarRootAttrs({ drawer, collapsed })).filter(([, v]) => v !== null).map(([k, v]) => ` ${k}="${esc(v)}"`).join('')
  const root = `<div${rootAttrs} class="${side.root}${collapsed && !drawer ? ' ' + side.collapsed : ''}" data-fbtest-collapse-class="${side.collapsed}" data-fbtest-fade-class="${side.fading}">`
    + `<div class="${side.logoRow}">${wide ? brand : ''}<button type="button" class="${side.iconButton} ${side.toggle}" data-fbtest-toggle${DRAWER_LAYOUT ? ' data-sidebar-toggle' : ''} aria-label="toggle">${wide ? '' : railMark}<svg width="18" height="18"></svg></button></div>`
    // DSH 0.2.2-rc.5's SidebarRoot wraps New Session in `div.<newSessionRow>` (flex: none); earlier ones render the button alone.
    + (side.newSessionRow ? `<div class="${side.newSessionRow}">${newSession}</div>` : newSession)
    + `<nav class="${side.panelList}" aria-label="Global panels">${rows}</nav>`
    + `<div class="${side.regionArea}">${slot(L.slot.workspaces, workspaces)}</div>`
    + `<div class="${side.footArea}"><div class="${side.footerActions}">${slot(L.slot.footer, '')}</div><div class="${side.settingsArea}">${slot(L.slot.settings, `<button type="button" class="fishball-settings-launcher" ${L.settingsHook} aria-label="Settings">S</button>`)}</div></div>`
    + '</div>'
  const attrs = [collapsed ? 'data-sidebar-collapsed' : '', drawer ? 'data-sidebar-drawer' : '', drawer && collapsed ? 'data-sidebar-instant' : ''].filter(Boolean).join(' ')
  const behind = drawer && !collapsed ? ' inert' : ''
  const opener = drawer ? `<div class="${frame.leadingSeat}" data-shell-leading${behind}><button type="button" data-sidebar-opener aria-label="Open sidebar">≡</button></div>` : ''
  const mask = drawer && frame.drawerMask ? `<div class="${frame.drawerMask}" data-sidebar-mask aria-hidden="true"></div>` : ''
  const columnWidth = drawer && viewport !== undefined ? ` style="width:${drawerWidth(viewport)}px"` : ''
  const body = `<div style="height:100vh"><div class="${frame.frame}" ${attrs} style="grid-template-columns:${sidebarTrack({ drawer, collapsed })}px minmax(0px,1fr) minmax(0px,0px)">`
    + mask
    + `<div class="${frame.sidebarCol}"${columnWidth} ${drawer && collapsed ? 'inert' : ''}>${slot(L.slot.sidebar, root)}</div>`
    + `<div class="${frame.centerCol}" data-fbtest-center${behind}>${slot(L.slot.main, slot(L.slot.conversation, `<div ${L.conversationHook} style="height:100%">conversation</div>`))}</div>`
    + `<div class="${frame.rightbarCol}" data-rightbar-col${behind}></div>`
    + `<div class="${frame.bottomRow}" data-shell-bottom${behind}></div>`
    + `<div class="${frame.overlayLayer}" data-shell-overlay></div>`
    + opener
    + '</div></div>'
  // DSH's theme sheets define the tokens AppFrame's sheet uses (--ds-transition-duration-slow,
  // --ds-ease-in-out …); without them the native drawer's transition is invalid and never runs.
  const sheets = [...frontendStyles().sheets, ...themeSheets(), cssModule(L.layoutPkg, L.frameModule).css, cssModule(L.sidebarPkg, L.sidebarModule).css, ...pageRules]
  return `<!doctype html><html${mark ? ' data-fishball-page' : ''}><head><meta charset="utf-8">${sheets.map((css) => `<style>${css}</style>`).join('')}</head><body style="margin:0">${body}</body></html>`
}

/**
 * The page-side probe (runs in Chromium): geometry and computed style of the sidebar column, the
 * panel rows, their icons, the settings seat, the workspaces region, the native opener and the
 * conversation; whether the panel list overflows and scrolls horizontally.
 */
export const LAYOUT_PROBE = String(function probe(arg) {
  const box = (el) => { if (!el) return null; const r = el.getBoundingClientRect(); const s = getComputedStyle(el); return { x: r.x, y: r.y, w: r.width, h: r.height, display: s.display, visibility: s.visibility, position: s.position } }
  const shown = (el) => { if (!el) return false; const r = el.getBoundingClientRect(); const s = getComputedStyle(el); return r.width > 0 && r.height > 0 && s.visibility !== 'hidden' && s.display !== 'none' && !el.closest('[inert]') }
  const seatButton = (key) => { const el = document.querySelector(`[data-slot="${key}"] button`); return { shown: shown(el), ...box(el) } }
  const col = document.querySelector('[data-slot="sidebar"]')?.parentElement
  const rows = [...document.querySelectorAll(`[${arg.panelHook}]`)]
  const scroller = (() => { for (let at = rows[0]?.parentElement; at && at !== document.body; at = at.parentElement) { const s = getComputedStyle(at); if (['auto', 'scroll'].includes(s.overflowX) && at.scrollWidth > at.clientWidth) return at } return null })()
  const scrolled = (() => {
    if (!scroller) return null
    const start = scroller.scrollLeft, last = rows.at(-1), before = last.getBoundingClientRect().x
    scroller.scrollLeft = scroller.scrollWidth
    const delta = before - last.getBoundingClientRect().x
    scroller.scrollLeft = start // observe overflow without perturbing later hit-testing / transitions
    return delta
  })()
  return {
    viewport: { w: innerWidth, h: innerHeight },
    column: box(col),
    rows: rows.map((r) => ({ id: r.getAttribute(arg.panelHook), shown: shown(r), ...box(r) })),
    icons: [...document.querySelectorAll(`[${arg.iconHook}]`)].map((i) => ({ id: i.getAttribute(arg.iconHook), shown: shown(i) })),
    settings: seatButton('sidebar.settings'),
    footer: seatButton('sidebar.footer.action'),
    wideBrand: { shown: shown(col?.querySelector('[data-fbtest-wide-brand]')), ...box(col?.querySelector('[data-fbtest-wide-brand]')) },
    toggle: { shown: shown(col?.querySelector('[data-fbtest-toggle]')), ...box(col?.querySelector('[data-fbtest-toggle]')) },
    workspaces: shown(document.querySelector(`[${arg.workspacesHook}]`)),
    opener: shown(document.querySelector('[data-sidebar-opener]')),
    conversation: box(document.querySelector(`[${arg.conversationHook}]`)),
    frame: box(document.querySelector('[data-slot="sidebar"]')?.parentElement?.parentElement),
    rightbar: (() => { const el = document.querySelector('[data-rightbar-col]'); return el ? { ...box(el), gridColumnStart: getComputedStyle(el).gridColumnStart } : null })(),
    inert: [...document.querySelectorAll('[inert]')].map((el) => el.className),
    rowsOverflow: Boolean(scroller),
    scrolledBy: scrolled,
  }
})
