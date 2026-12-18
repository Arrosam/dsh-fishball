/**
 * Run fishball-page's client unread in LITE's real Chromium (../support/lite-env.mjs) on the frame
 * fixture (./frame-layout.mjs). Unlike a sheet snapshot this exercises live DOM effects (notably the
 * host's closed drawer starts inert). Host callbacks model native resize / toggle / panel selection;
 * this is not a boot of the DSH app.
 */
import { startLiteEnvironment } from '../support/lite-env.mjs'
import { DRAWER_LAYOUT, LAYOUT_PROBE, drawerWidth, frameDocument, sidebarRootAttrs, sidebarTrack } from './frame-layout.mjs'
import { FRAME_LAYOUT as L } from './polish-constants.mjs'

let environment
export async function stopFrameEnvironment() {
  await (await environment)?.stop()
  environment = null
}
const settleFrames = 'new Promise(resolve => requestAnimationFrame(() => requestAnimationFrame(resolve)))'
// Browser-side: resolve once no finite animation or transition (including a delayed one) has run
// for `quietFrames` consecutive frames. End states are read here, never after a fixed delay.
async function settleMotion({ quietFrames, budgetMs }) {
  const deadline = performance.now() + budgetMs
  for (let quiet = 0; quiet < quietFrames;) {
    await new Promise(requestAnimationFrame)
    if (performance.now() > deadline) throw new Error('motion never settled')
    const running = document.getAnimations().some(a => a.playState === 'running' && Number.isFinite(a.effect?.getComputedTiming().endTime))
    quiet = running ? 0 : quiet + 1
  }
  return true
}
/** The DSH layout state at `width` with the sidebar left as DSH opens it (a drawer below 768px where the layout has one; collapsed below 1024px). */
export const hostState = (width) => ({ drawer: DRAWER_LAYOUT && width < L.drawerBelow, collapsed: width < L.autoCollapseBelow })
export const frameProbeArg = Object.freeze({ panelHook: L.panelHook, iconHook: L.iconHook, settingsHook: L.settingsHook, workspacesHook: L.workspacesHook, conversationHook: L.conversationHook })
/** The native dictionaries the frame rows start LITE with: empty, the frame carries its own labels. */
const FRAME_DICTS = Object.freeze(Object.fromEntries(['sidebar', 'chat', 'conversation'].map((k) => [k, { en: {} }])))

// Browser-side: apply the host's own state changes without replacing the sidebar or its buttons.
// The state rules are 0.3.0's dsh-client-ui-layout (stores.ts toggleSidebar / setViewportWidth and
// AppFrame.tsx): below 1024px a toggle flips the narrow override, which only a crossing of 1024px or
// 768px drops; a toggle eases the tracks (data-animating) while a viewport change lands instantly;
// a drawer that closes from closed (entering drawer mode collapsed) is data-sidebar-instant.
// SidebarRoot's root attributes are written like React writes props: only the ones whose value
// changed, so a value the page set on the root survives until DSH's own value changes.
function mountFrame({ html, drawerTemplate, railTemplate, widths, dims, drawerLayout, hooks, collapseSettleMs, viewport: startWidth }, drawerWidth, sidebarTrack, sidebarRootAttrs) {
  const host = new DOMParser().parseFromString(html, 'text/html')
  document.head.append(...host.head.querySelectorAll('style'))
  document.body.replaceChildren(...host.body.children)
  document.body.style.margin = '0'
  const sidebar = document.querySelector('[data-slot="sidebar"]')
  const column = sidebar.parentElement
  const root = sidebar.firstElementChild
  const frame = column.parentElement
  const drawerFragment = new DOMParser().parseFromString(drawerTemplate, 'text/html')
  const railFragment = new DOMParser().parseFromString(railTemplate, 'text/html')
  const toggle = root.querySelector('[data-fbtest-toggle]'), brandSelector = '[data-fbtest-wide-brand]'
  const actions = '[data-sidebar-opener], [data-fbtest-toggle], [data-sidebar-mask]'
  const toggleAttr = 'data-sidebar-collapsed'
  const drawerAttr = 'data-sidebar-drawer'
  const instantAttr = 'data-sidebar-instant', animatingAttr = 'data-animating', tracks = 'grid-template-columns'
  // Columns AppFrame makes inert while the drawer is open (the leading seat is looked up live).
  const behind = ['[data-fbtest-center]', '[data-rightbar-col]', '[data-shell-bottom]', '[data-shell-leading]']
  let drawer = frame.hasAttribute(drawerAttr), collapsed = frame.hasAttribute(toggleAttr)
  let viewport = startWidth, instant = true
  let narrowExpanded = viewport < widths.collapse && !collapsed, wideCollapsed = viewport >= widths.collapse && collapsed
  let settleTimer, animatingTimer
  let rootAttrs = sidebarRootAttrs({ drawer, collapsed }, dims)
  const animate = (on) => {
    clearTimeout(animatingTimer)
    frame.toggleAttribute(animatingAttr, on)
    if (on) animatingTimer = setTimeout(() => animate(false), dims.animatingSettleMs)
  }
  frame.addEventListener('transitionend', event => { if (event.target === frame && event.propertyName === tracks) animate(false) })
  const endFade = () => {
    clearTimeout(settleTimer)
    settleTimer = undefined
    root.classList.remove(root.dataset.fbtestFadeClass)
    root.style.removeProperty('width')
  }
  const swapBrand = (nextDrawer, nextCollapsed) => {
    if ((drawer || !collapsed) === (nextDrawer || !nextCollapsed)) return
    if (nextDrawer || !nextCollapsed) {
      // An interrupted fade never mounted the rail mark. Keep the still-mounted wide brand.
      if (settleTimer !== undefined) endFade()
      else {
        toggle.querySelector('[data-slot="sidebar.brand.mark"]').parentElement.remove()
        toggle.before(drawerFragment.querySelector(brandSelector).cloneNode(true))
      }
    } else {
      const settleRail = () => {
        root.querySelector(brandSelector).remove()
        toggle.prepend(railFragment.querySelector('[data-fbtest-toggle] [data-slot="sidebar.brand.mark"]').parentElement.cloneNode(true))
        if (settleTimer !== undefined) endFade()
        root.classList.add(root.dataset.fbtestCollapseClass)
      }
      if (collapseSettleMs) {
        // AppFrame has collapsed, but rc.5 SidebarRoot keeps wide content and its last width.
        root.classList.add(root.dataset.fbtestFadeClass)
        root.style.width = `${widths.wide}px`
        settleTimer = setTimeout(settleRail, collapseSettleMs)
      } else settleRail()
    }
  }
  // One AppFrame render for the current store state.
  const render = () => {
    const nextDrawer = drawerLayout && viewport < widths.drawer
    const nextCollapsed = viewport < widths.collapse ? !narrowExpanded : wideCollapsed
    if (nextDrawer !== drawer || nextCollapsed !== collapsed) {
      swapBrand(nextDrawer, nextCollapsed)
      instant = nextDrawer && nextCollapsed && collapsed
      drawer = nextDrawer; collapsed = nextCollapsed
    }
    frame.toggleAttribute(drawerAttr, drawer); frame.toggleAttribute(toggleAttr, collapsed)
    frame.toggleAttribute(instantAttr, drawer && collapsed && instant)
    column.inert = drawer && collapsed
    if (drawer) column.style.width = `${drawerWidth(viewport, dims)}px`
    else column.style.removeProperty('width')
    const nextAttrs = sidebarRootAttrs({ drawer, collapsed }, dims)
    for (const [name, value] of Object.entries(nextAttrs)) {
      if (value === rootAttrs[name]) continue
      if (value === null) root.removeAttribute(name)
      else root.setAttribute(name, value)
    }
    rootAttrs = nextAttrs
    root.classList.toggle(root.dataset.fbtestCollapseClass, collapsed && !drawer && !root.classList.contains(root.dataset.fbtestFadeClass))
    frame.style.gridTemplateColumns = `${sidebarTrack({ drawer, collapsed }, dims)}px minmax(0px,1fr) minmax(0px,0px)`
    for (const selector of ['[data-sidebar-mask]', '[data-shell-leading]']) {
      const el = frame.querySelector(selector)
      if (drawer && !el) frame.appendChild(drawerFragment.querySelector(selector).cloneNode(true))
      if (!drawer) el?.remove()
    }
    for (const selector of behind) { const el = frame.querySelector(selector); if (el) el.inert = drawer && !collapsed }
  }
  window.__lite.toggleHost = () => {
    if (viewport < widths.collapse) narrowExpanded = !narrowExpanded
    else wideCollapsed = !wideCollapsed
    animate(true)
    render()
  }
  frame.addEventListener('click', event => {
    if (event.target.closest(actions)) window.__lite.toggleHost()
    const panel = event.target.closest(`[${hooks.panelHook}]`)
    if (panel) window.__lite.showPanel(panel.getAttribute(hooks.panelHook))
  })
  addEventListener('resize', () => {
    const crossed = (limit) => (viewport < limit) !== (innerWidth < limit)
    if (crossed(widths.collapse) || crossed(widths.drawer)) narrowExpanded = false
    viewport = innerWidth
    animate(false)
    render()
  })
  const seat = (name) => document.querySelector(`[data-slot="${name}"]`)
  // Render live slot contributions into their owner seats (including the real Fishball and Settings
  // buttons), not the stand-ins used by geometry-only controls. LITE also mounts a hero occupant.
  seat('sidebar.settings').replaceChildren()
  const hero = document.createElement('div'); hero.id = 'fb-hero-slot'; seat('main.conversation').appendChild(hero)
  const overlay = document.querySelector('[data-shell-overlay]'); overlay.id = 'fb-overlay'
  window.__lite.seatFor = name => name === 'settings.launcher' ? seat('sidebar.settings') : seat(name) ?? overlay
  window.__fbOriginalRows = [...sidebar.querySelectorAll(`[${hooks.panelHook}]`)]
}

/** A live frame tab at `width`, or null when no Chromium exists. */
export async function liveFrame(t, {
  width, panels = L.panels, collapsed = hostState(width).collapsed, collapseSettleMs = 0,
  drawerLayout = DRAWER_LAYOUT, motion, start = {}, prepareShell,
}) {
  environment ??= startLiteEnvironment()
  const env = await environment
  if (!env) return null
  const tab = await env.openChild()
  t.after(() => tab.close())
  const state = { drawer: drawerLayout && width < L.drawerBelow }
  /** A DevTools command on this tab (e.g. Input.imeSetComposition). */
  const send = (method, params) => env.devtools.send(method, params, tab.sessionId)
  /** The user's motion preference (prefers-reduced-motion), also mid-scenario. */
  const emulateMotion = (value) => send('Emulation.setEmulatedMedia', { features: [{ name: 'prefers-reduced-motion', value }] })
  if (motion) await emulateMotion(motion)
  const htmlFor = (s) => frameDocument({ panels, mark: false, pageRules: [], viewport: width, ...s })
  const html = htmlFor({ ...state, collapsed })
  await tab.resize(width, L.height)
  const fixture = { html, collapseSettleMs, railTemplate: htmlFor({ drawer: false, collapsed: true }), drawerTemplate: state.drawer ? html : htmlFor({ drawer: true, collapsed: true }),
    widths: { rail: L.railWidth, wide: L.wideWidth, drawer: L.drawerBelow, collapse: L.autoCollapseBelow }, dims: L, viewport: width, drawerLayout, hooks: frameProbeArg }
  await tab.evaluate(`window.__lite.mountHost = () => (${mountFrame})(${JSON.stringify(fixture)}, ${drawerWidth}, ${sidebarTrack}, ${sidebarRootAttrs}); true`)
  await tab.evaluate(`__lite.start(${JSON.stringify({ dicts: FRAME_DICTS, ...start })}, ${prepareShell})`)
  const probe = async () => {
    await tab.evaluate(settleFrames)
    return tab.evaluate(`(${LAYOUT_PROBE})(${JSON.stringify(frameProbeArg)})`)
  }
  async function click(selector) {
    const point = await tab.evaluate(`(() => { const el = document.querySelector(${JSON.stringify(selector)}); const r = el.getBoundingClientRect(); return [r.x + r.width / 2, r.y + r.height / 2] })()`)
    await tab.click(...point)
  }
  /** Wait until every transition the last action started (the page's or the host's) has ended. */
  const settle = () => tab.evaluate(`(${settleMotion})(${JSON.stringify(L.settle)})`)
  return { tab, probe, click, settle, send, emulateMotion, resize: (w) => tab.resize(w, L.height) }
}
