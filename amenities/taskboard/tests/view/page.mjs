// The Task board tab from the published ./client: scripted in fishball-test-helpers/scripted-page, rendered in shared Chromium.
import fs from 'node:fs'
import path from 'node:path'
import { BROWSER, documentOf, sharedBrowser } from 'fishball-test-helpers/browser'
import { STAND_IN, iconProps } from 'fishball-test-helpers/dsh-primitives'
import { exportPath } from 'fishball-test-helpers/packages'
import { findAll, textOf, walk } from 'fishball-test-helpers/react-shim'
import { createWorld, loadPage } from 'fishball-test-helpers/scripted-page'
import { BOUND, FIXTURE, HARNESS, HOME, HOOK, MOTION, PAGE_STREAM, RIGHT_SIDEBAR, SHARE, TASKBOARD, V3, V4 } from './constants.mjs'

export const project = (id, name, parent = null) => Object.freeze({ id, name, parent })
export const DEFAULT_PROJECT = project(V3.defaultId, V3.defaultName)
/**
 * The Default tile returns to main instead of opening Default's place (taskboard-project-entry), so on main Default's
 * page is reached only through an open task row's Project path. A fixture with no open Default task gets a passing
 * frame carrying this harness-only open task, is walked in by its row path, then gets its own frame back.
 */
const DEFAULT_ENTRY = Object.freeze({ anchor: 9_901 })
export const pathOf = (p) => (p.parent ? pathOf(p.parent) + V3.separator : '') + p.name
// C §3 TaskView test data; the default wake view (NTW): "due" for in_progress, else the status. v4: no todo, so a task is
// in_progress unless given a status; status watching makes a watching-kind task (kind is listed on every task) with an
// armed watch (watchOf) unless `watch` is given; a closed watching task passes kind: 'watching'.
export function task(n, { title = FIXTURE.title(n), status = 'in_progress', kind = status === V4.kind.watching ? V4.kind.watching : V4.kind.work, version = 1, sessions = [], routine, wake, project: p = DEFAULT_PROJECT, ...more } = {}) {
  const idle = status === 'in_progress' ? FIXTURE.wakeDue : status
  return {
    id: FIXTURE.id(n), kind, project_id: p.id, project_path: pathOf(p), title, note: '', status, version, createdAt: n, updatedAt: n,
    sessions, wake: wake ?? { state: idle, reason: idle }, activity: [],
    ...(kind === V4.kind.watching && status === V4.kind.watching ? { watch: watchOf(n) } : {}),
    ...more,
    ...(routine === undefined ? {} : { routine: { maxWakesPerDay: null, minIntervalSeconds: null, durationSeconds: null, startAt: 1, expiresAt: null, period: 1, today: { date: FIXTURE.today, used: 0, limit: routine.maxWakesPerDay ?? null }, ...routine } }),
  }
}
/** A watching task's old watch as the board's view gives it (docs/design/simple-watch; test data): armed with a due time, or fired. */
export function watchOf(n, { state = V4.state.armed, title = FIXTURE.hookTitle(n), at = FIXTURE.watchAt } = {}) {
  return { model: 'old', state, title, kind: 'timer', ...(state === V4.state.fired ? { firedAt: at } : { dueAt: at }) }
}
/** A watch with a prompt as the board's view gives it (test data): running, or `state` fired. */
export function promptWatchOf({ state = V4.state.armed, at = FIXTURE.watchAt } = {}) {
  return { model: 'prompt', id: 'wa_fbtest', prompt: 'fbtest look at the page', everyMinutes: 60, state, turnsPerDay: 24, ...(state === V4.state.fired ? { firedAt: at, lastCheck: { at }, found: { text: 'fbtest it is there', at } } : { nextCheckAt: at, lastCheck: null, found: null }) }
}
export function session(sessionId, { state = 'idle', title = FIXTURE.sessionTitle(sessionId) } = {}) {
  return { bindingId: 'b-' + sessionId, targetId: FIXTURE.targetId, endpointEpoch: FIXTURE.epoch, sessionId, title, state }
}
function projectEntries(projects, tasks) {
  const all = projects.some((p) => p.id === V3.defaultId) ? projects : [DEFAULT_PROJECT, ...projects]
  const byId = new Map(all.map((p) => [p.id, p]))
  const within = (outer, inner) => { for (let at = inner; at; at = at.parent) if (at.id === outer.id) return true; return false }
  const tally = (keep) => Object.fromEntries(V3.order.map((s) => [s, tasks.filter((t) => t.status === s && keep(t)).length]))
  return all.map((p) => ({
    id: p.id, name: p.name, parent_project_id: p.parent?.id ?? null, project_path: pathOf(p),
    ...(p.projectSessionId ? { projectSessionId: p.projectSessionId, projectSessionStatus: p.projectSessionStatus ?? null } : {}),
    direct: tally((t) => t.project_id === p.id), subtree: tally((t) => within(p, byId.get(t.project_id))),
  }))
}
export function board(tasks, projects = []) {
  const home = Object.fromEntries(V3.order.map((s) => [s, tasks.filter((t) => t.status === s).length]))
  return { ok: true, revision: 1, timeZone: FIXTURE.timeZone, paused: null, targets: [], tasks, memos: [], updater: { model: null }, defaultProjectId: V3.defaultId, projects: projectEntries(projects, tasks), home, procedures: [] }
}
const has = (n, name, value) => n.props?.[name] !== undefined && n.props[name] !== false && (value === undefined || String(n.props[name]) === String(value))
/**
 * Where the tab bodies are: `of(sessionId)` answers a session's {onScreen, expanded} (DSH's `tab.visible` needs both), and
 * `subscribe` tells of a change. By default every body is displayed.
 */
const FOREGROUND = Object.freeze({ onScreen: true, expanded: true })
const DISPLAYED = Object.freeze({ of: () => FOREGROUND, subscribe: () => () => {} })
function tabInfo(React, place, sessionId) {
  const [id, content] = [FIXTURE.tabId, FIXTURE.tabId + '-content']
  const signal = new AbortController().signal
  const infoAt = (expanded, visible) => ({
    sidebar: { expanded, fullscreen: false }, panel: { id: id + '-pane', isFloating: false },
    tab: {
      id, kind: TASKBOARD.moduleId, contentId: content, visible, navigation: { address: content, params: undefined, revision: 0 },
      signal, actions: { bindCommands: () => () => {}, openResource() {}, openTab() {}, close() {} },
    },
  })
  // One stable snapshot per state, as useSyncExternalStore requires.
  const infos = new Map([true, false].flatMap((expanded) => [true, false].map((visible) => [expanded + '/' + visible, infoAt(expanded, visible)])))
  return () => React.useSyncExternalStore(place.subscribe, () => { const { onScreen, expanded } = place.of(sessionId); return infos.get(expanded + '/' + (onScreen && expanded)) })
}
export function quoteSpy(answer = true) {
  const spy = { calls: [], answer }
  spy.actions = Object.freeze({ insertQuote(text, summary) { spy.calls.push(summary === undefined ? { text } : { text, summary: structuredClone(summary) }); return spy.answer } })
  return spy
}
// TIP: an insertQuote that records the call, then throws (test data): a refusal like false.
export function throwingQuoteSpy() {
  const spy = quoteSpy()
  spy.actions = Object.freeze({ insertQuote(text, summary) { spy.calls.push({ text, summary }); throw new Error('fbtest composer refused') } })
  return spy
}
/**
 * SHARE R6 (focus): with `dom`, every drawn host node gets a page element at each commit, before effects run (its render
 * slot keeps it as React keeps a DOM node; one no longer drawn is removed, losing focus), in drawn order under the body,
 * so a page's DOM queries and focus moves act on the drawn tab. The document's activeElement is the one focused, connected
 * element, else the body; getClientRects is empty for an element outside the document or under [hidden], as in a browser.
 */
function pageDom(w) {
  const byNode = new WeakMap()
  const mirrored = new Set()
  let active = null
  const connected = (el) => { for (let at = el; at; at = at.parentElement) if (at === w.dom.html) return !el.removed; return false }
  const hiddenUp = (el) => { for (let at = el; at; at = at.parentElement) if (at.hasAttribute(HOOK.hidden)) return true; return false }
  Object.assign(w.dom.Element.prototype, {
    // As in a browser, an element inside [hidden] (a kept session off screen) takes no focus.
    focus() { if (hiddenUp(this)) return; if (active) active.focused = false; active = this; this.focused = true },
    blur() { this.focused = false; if (active === this) active = null },
    getClientRects() { return connected(this) && !hiddenUp(this) ? [this.getBoundingClientRect()] : [] },
  })
  function place(nodes, parent, slotOf, seen) {
    const kids = []
    for (const node of nodes) {
      const path = typeof node === 'string' ? undefined : slotOf(node)
      if (path === undefined) continue
      w.dom.hostRef(path, node.tag, { ...node.props, ref: undefined })
      const el = w.dom.elementAt(path, node.tag)
      if (el.parentElement !== parent || el.removed) parent.append(el)
      byNode.set(node, el)
      seen.add(el)
      mirrored.add(el)
      kids.push(el)
      place(node.children ?? [], el, slotOf, seen)
    }
    parent.children = [...kids, ...parent.children.filter((c) => !mirrored.has(c))]
  }
  return {
    commit(tree, slotOf) {
      const seen = new Set()
      place(tree, w.dom.body, slotOf, seen)
      for (const el of mirrored) if (!seen.has(el) && !el.removed) { el.blur(); el.remove() }
    },
    document(doc) { Object.defineProperty(doc, 'activeElement', { configurable: true, get: () => (active && connected(active) ? active : doc.body) }) },
    elementOf: (node) => byNode.get(node) ?? null,
  }
}
// MOTION: `media` is what the page's matchMedia answers ((query) => boolean; the reduced-motion rows), when given.
// SHARE R6: `dom` gives every drawn node a page element (pageDom) for the focus rows.
// `sidebarRight`, `sidebarTabs`: the right-sidebar controller and tab registry DSH offers the page (default: bare
// stand-ins); `place`: where the bodies are drawn (DISPLAYED). DSH's own three: ./dsh-sidebar.mjs.
export async function boardTab(t, { sessionId = FIXTURE.manager, quotes = quoteSpy(), lang = 'en', open = V3.defaultId, media, dom = false, sidebarRight = { openTab() {}, openResource() {} }, sidebarTabs = { register() { return () => {} } }, place = DISPLAYED } = {}) {
  let mirror = null
  const w = createWorld({ lang, hostRefs: true, clients: [{ id: TASKBOARD.moduleId, file: exportPath(TASKBOARD.package, TASKBOARD.clientExport) }], ...(dom ? { shimOptions: { commit: (tree, slotOf) => mirror.commit(tree, slotOf) } } : {}) })
  if (dom) mirror = pageDom(w)
  if (media) w.media = media
  // Ref'd host elements get page DOM elements; the scripted page has no layout engine, so their DOMRect is zero.
  Object.defineProperty(w.dom.Element.prototype, 'ownerDocument', { get: () => w.document })
  w.dom.Element.prototype.getBoundingClientRect ??= () => ({ x: 0, y: 0, top: 0, bottom: 0, left: 0, right: 0, width: 0, height: 0 })
  // The sandbox document's addEventListener is a no-op: record listeners so a case can fire document events.
  const documentListeners = new Map()
  w.onDocument = (doc) => {
    mirror?.document(doc)
    doc.addEventListener = (type, fn) => { documentListeners.set(type, [...(documentListeners.get(type) ?? []), fn]) }
    doc.removeEventListener = (type, fn) => { documentListeners.set(type, (documentListeners.get(type) ?? []).filter((f) => f !== fn)) }
  }
  // Browser facts the sandbox lacks: a viewport size and an animation frame that does run.
  w.onSandbox = (sandbox) => {
    Object.assign(sandbox, { innerWidth: BOUND.tabPx, innerHeight: HARNESS.viewportHeight })
    sandbox.requestAnimationFrame = (fn) => sandbox.setTimeout(() => fn(Date.now()), HARNESS.frameMs)
    sandbox.cancelAnimationFrame = (id) => sandbox.clearTimeout(id)
  }
  Object.assign(w.dom.html, { clientWidth: BOUND.tabPx, clientHeight: HARNESS.viewportHeight })
  const answers = new Map([[TASKBOARD.models, () => ({ status: HARNESS.ok, json: { ok: true, models: FIXTURE.models } })]])
  const subscribers = []
  Object.assign(w.services, {
    [RIGHT_SIDEBAR.controller]: sidebarRight,
    [RIGHT_SIDEBAR.tabs]: sidebarTabs,
    [PAGE_STREAM.client]: { subscribe(topic, sink) { const s = { topic, sink }; subscribers.push(s); return () => { s.gone = true } } },
  })
  w.provided.push(RIGHT_SIDEBAR.controller, RIGHT_SIDEBAR.tabs, PAGE_STREAM.client)
  w.fetchOther = (call) => (answers.get(call.path) ?? (() => ({ status: HARNESS.notFound, text: '' })))(call)
  const page = await loadPage(t, w)
  const body = w.entries(TASKBOARD.bodySlot).find((e) => e.options.key === TASKBOARD.moduleId)
  if (!body) throw new Error(TASKBOARD.moduleId + ' registered no ' + TASKBOARD.bodySlot + ' body: ' + JSON.stringify({ errors: w.errors, failedFibers: w.failedFibers }))
  /** One session's board body, as an element; `more`: owner props over the harness's own (its useTabInfo). */
  const renderBody = (id, more) => w.renderEntry(body, { sessionId: id, ...(quotes ? { inputActions: quotes.actions } : {}), ...more })
  /** Mounts the one body of FIXTURE.mountKey for session `id`: another session's is another body, as in DSH. */
  async function mountBody(id) {
    const [useTabInfo, before, replacing] = [tabInfo(w.React, place, id), subscribers.length, w.shim.roots().includes(FIXTURE.mountKey)]
    await page.mount(FIXTURE.mountKey, () => w.React.createElement(w.React.Fragment, { key: id }, renderBody(id, { useTabInfo })))
    // Session after session on one page: the stream answers the new body's subscription with the topic's current frame. (A
    // case that unmounts first delivers its own frames.)
    if (replacing && tab?.view && subscribers.slice(before).some((s) => !s.gone && s.topic === TASKBOARD.topic)) await tab.deliver(tab.view)
  }
  let tab
  await mountBody(sessionId)
  /** The nodes the tab's readers look at (keepSession and readFrom move them). */
  let tree = () => w.shim.treeOf(FIXTURE.mountKey)
  const all = () => findAll(tree(), () => true)
  tab = {
    world: w, tree: () => tree(), all, renderBody,
    text: (nodes = tree()) => nodes.map(textOf).join(' '),
    sheets: () => w.page.styleTexts(),
    /** One page-stream frame of `view`, naming `manager` as main (null: core does not know main yet). */
    async deliver(view, { manager = FIXTURE.manager } = {}) {
      const live = subscribers.filter((s) => !s.gone && s.topic === TASKBOARD.topic)
      if (live.length === 0) throw new Error('the tab subscribed to no ' + PAGE_STREAM.client + ' topic ' + TASKBOARD.topic + '; topics: ' + JSON.stringify(subscribers.map((s) => s.topic)))
      for (const s of live) s.sink.frame?.({ managerSessionId: manager, board: view })
      await page.settled()
      tab.view = view
      if (open !== null && !tab.opened && sessionId === FIXTURE.manager) { tab.opened = true; await tab.openProject(open) }
    },
    async unmount() { await page.unmount(FIXTURE.mountKey) },
    remount: (id = sessionId) => mountBody(id),
    /** Point the tab's readers at the nodes `read()` answers. */
    readFrom(read) { tree = read },
    /**
     * DSH's keepMounted (dsh-client-ui-sidebar-right tab-registry, RightbarRoot): each session has its own right column,
     * and its visited tab body stays mounted, state kept, under a [hidden] wrapper while another session is on screen.
     * Mounts session `id`'s own body on its first visit only and points the tab's readers at it. Start from
     * `unmount()`, which removes boardTab's own single body.
     */
    async keepSession(id) {
      const seat = FIXTURE.mountKey + '-' + id
      tree = () => w.shim.treeOf(seat)
      if (w.shim.roots().includes(seat)) { w.shim.rerender(); return page.settled() }
      const useTabInfo = tabInfo(w.React, place, id)
      return page.mount(seat, () => w.React.createElement('div', { hidden: !place.of(id).onScreen }, renderBody(id, { useTabInfo })))
    },
    async lateFrame(view) {
      for (const s of subscribers.filter((x) => x.gone && x.topic === TASKBOARD.topic)) s.sink.frame?.({ managerSessionId: FIXTURE.manager, board: view })
      await page.settled()
    },
    folder: (id) => tab.byAttr(V3.hook.project, id)[0],
    /**
     * Open Project `id`'s board place. A Home tile of an open non-Default Project enters that Project's own Project session
     * (taskboard-project-entry), so on main the page of such a root is reached in-board through a task row's Project path
     * (a Home zone row, else its status's listing); when no open task of the chain has a row, its own Project session's
     * board (rooted at that Project) is mounted instead. The Default tile returns to main rather than opening a place
     * (taskboard-project-entry), so Default's page is reached the same in-board way, through a task row's Project
     * path; an archived root still opens from its tile.
     */
    async openProject(id) {
      const byId = new Map((tab.view?.projects ?? []).map((p) => [p.id, p]))
      const chain = []
      for (let at = byId.get(id); at; at = byId.get(at.parent_project_id)) chain.unshift(at.id)
      if (chain.length === 0) throw new Error('no Project ' + id + ' in the last frame')
      const home = tab.byAttr(V3.hook.crumb, V3.home)[0]
      if (home) await tab.press(home, 'Home')
      const root = byId.get(chain[0])
      if (root.archived === true) {
        if (!tab.folder(chain[0])) await tab.press(tab.action(V3.action.toggleCompleted)[0], 'Show completed')
        for (const step of chain) await tab.press(tab.folder(step), 'folder ' + step)
        return
      }
      let reached = await tab.viaRowPath(chain)
      if (reached < 0 && root.id === (tab.view?.defaultProjectId ?? V3.defaultId)) {
        const own = tab.view
        await tab.deliver({ ...own, tasks: [...own.tasks, task(DEFAULT_ENTRY.anchor, { project: project(root.id, root.name) })] })
        reached = await tab.viaRowPath(chain.slice(0, 1))
        await tab.deliver(own)
      }
      if (reached < 0) {
        if (typeof root.projectSessionId !== 'string') throw new Error('no in-board way into ' + root.id + ' on main: no open task row and no Project session')
        await tab.remount(root.projectSessionId)
        reached = 0
      }
      for (const step of chain.slice(reached + 1)) await tab.press(tab.folder(step), 'folder ' + step)
    },
    /** Back to main's Home: its crumb on main, else (a Project session's board has no Home) the tab remounted on main. */
    async goHome() {
      const home = tab.byAttr(V3.hook.crumb, V3.home)[0]
      if (home) return tab.press(home, 'Home')
      if (tab.byAttr(HOME.hook.zone, HOME.zone.projects).length > 0) return undefined
      return tab.remount(FIXTURE.manager)
    },
    /** From Home: press a task row's Project path into the deepest reachable level of `chain`; its index, or -1 when none. */
    async viaRowPath(chain) {
      const tasks = tab.view?.tasks ?? []
      const levelOf = (taskId) => chain.indexOf(tasks.find((t) => t.id === taskId)?.project_id)
      const pathIn = (row) => findAll([row], (n) => String(n.props?.className ?? '').split(/\s+/).includes(SHARE.css.rowPath))[0]
      const best = () => tab.byAttr(HOME.hook.row).map((row) => ({ row, level: levelOf(String(row.props[HOME.hook.row])) }))
        .filter((r) => r.level >= 0 && pathIn(r.row)).sort((a, b) => b.level - a.level)[0]
      const enter = async (hit) => { await tab.press(pathIn(hit.row), 'row Project path'); return hit.level }
      const atRest = best()
      if (atRest) return enter(atRest)
      const statuses = [...new Set(tasks.filter((t) => levelOf(t.id) >= 0).map((t) => t.status))].filter((s) => HOME.pulse.includes(s))
      for (const status of statuses) {
        const numeral = tab.byAttr(HOME.hook.pulse, status)[0]
        if (!numeral) continue
        await tab.press(numeral, status + ' numeral')
        const listed = best()
        if (listed) return enter(listed)
        await tab.press(tab.byAttr(HOME.hook.pulse, status)[0], status + ' numeral again')
      }
      return -1
    },
    byAttr: (name, value, nodes = tree()) => findAll(nodes, (n) => has(n, name, value)),
    action: (name, nodes = tree()) => tab.byAttr(HOOK.action, name, nodes),
    buttons: (nodes = tree()) => findAll(nodes, (n) => n.tag === HOOK.button),
    walk: () => [...walk(tree())],
    async press(node, what = 'control') {
      if (!node) throw new Error('no ' + what + ' to press')
      node.props.onClick?.({ preventDefault() {}, stopPropagation() {}, currentTarget: node, target: node })
      await page.settled()
    },
    async hover(node) { node.props.onMouseEnter?.({ currentTarget: node, target: node }); await page.settled() },
    async keyBubbling(node, key) {
      if (!node) throw new Error('no node for key ' + key)
      const parents = new Map(tab.walk().map(({ node: n, parent }) => [n, parent]))
      let stopped = false
      const event = { key, code: key, preventDefault() {}, stopPropagation() { stopped = true }, target: node, nativeEvent: { isComposing: false } }
      for (let at = node; at && !stopped; at = parents.get(at)) at.props.onKeyDown?.({ ...event, currentTarget: at })
      await page.settled()
    },
    async type(node, value) {
      if (!node) throw new Error('no input to type into')
      const target = { value }
      node.props.onChange?.({ target, currentTarget: target })
      node.props.onInput?.({ target, currentTarget: target })
      await page.settled()
    },
    quotes,
    settle: () => page.settled(),
    async dispatchDocument(type, props = {}) {
      const event = { type, ...props, preventDefault() {}, stopPropagation() {} }
      for (const fn of [...(documentListeners.get(type) ?? [])]) (typeof fn === 'function' ? fn : fn.handleEvent.bind(fn))(event)
      w.dispatchWindow(type, props)
      await page.settled()
    },
    answer(path, fn) { answers.set(path, fn) },
    /** With `dom` (pageDom): the page element of a drawn node, and the document's active element. */
    elementOf: (node) => mirror?.elementOf(node) ?? null,
    activeElement: () => w.document.activeElement,
    fetches: () => w.fetches,
    lines: (role) => findAll(tree(), (n) => n.props?.role === role && textOf(n).trim() !== '').map((n) => textOf(n).trim()),
  }
  return tab
}
/** The board's entry in the conversation header of `sessionId`, mounted beside the tab in the same page. */
export function mountHeader(tab, sessionId) {
  const entry = tab.world.entries(TASKBOARD.headerSlot).find((e) => [e.options.id, e.options.key].includes(TASKBOARD.moduleId))
  if (!entry) throw new Error('the task board registers no header entry: ' + JSON.stringify(tab.world.entries(TASKBOARD.headerSlot).map((e) => e.options)))
  const key = TASKBOARD.headerSlot + ':' + sessionId
  tab.world.shim.mount(key, () => tab.world.renderEntry(entry, { sessionId }))
  return {
    nodes: () => tab.world.shim.treeOf(key) ?? [],
    async unmount() { tab.world.shim.unmountRoot(key); await tab.settle() },
  }
}
export function layoutRoot(tab, width = BOUND.tabPx, origin = { left: 0, top: 0 }) {
  const [root, ...more] = tab.world.dom.hosted().filter((e) => e.getAttribute(HOOK.root) !== null)
  if (!root || more.length) throw new Error('expected one page element for the tab root')
  let top = 0
  const height = HARNESS.viewportHeight
  Object.defineProperty(root, 'scrollTop', { configurable: true, get: () => top, set: (v) => { const n = Number(v); top = Number.isFinite(n) && n > 0 ? n : 0 } })
  Object.assign(root, {
    clientWidth: width, clientHeight: height, offsetWidth: width, offsetHeight: height, scrollLeft: 0, scrollWidth: width, scrollHeight: height * HARNESS.contentScreens,
    getBoundingClientRect: () => ({ x: origin.left, y: origin.top, left: origin.left, top: origin.top, width, height, right: origin.left + width, bottom: origin.top + height }),
    scrollTo(x, y) { root.scrollTop = typeof x === 'object' && x !== null ? x.top ?? root.scrollTop : y },
  })
  return root
}
// DSH's default icon size from its frontend bundle (local=M("<key>") sized by "<key>":{size, aspect?}); a bare svg would lay out at 300×150.
const ICON = Object.freeze({ prefix: 'Icon' })
const iconCache = new Map()
function dshIconSize(name) {
  if (iconCache.has(name)) return iconCache.get(name)
  const { width, height } = iconProps(name)
  const size = { width, height }
  if (!Number.isFinite(size.width) || !Number.isFinite(size.height)) throw new Error('no default size for ' + name + ' in the current DSH bundle')
  iconCache.set(name, size)
  return size
}
const UNITLESS = new Set(['opacity', 'zIndex', 'flex', 'flexGrow', 'flexShrink', 'order', 'lineHeight', 'fontWeight', 'zoom', 'lineClamp', 'WebkitLineClamp', 'aspectRatio'])
function reactStyled(nodes) {
  return nodes.map((n) => {
    if (typeof n === 'string') return n
    const props = Object.fromEntries(Object.entries(n.props ?? {}).map(([k, v]) => [k, /^(aria|data)-/.test(k) && typeof v === 'boolean' ? String(v) : v]))
    const icon = n.tag === HOOK.svg && String(props[STAND_IN.primitive] ?? '').startsWith(ICON.prefix) ? props[STAND_IN.primitive] : null
    if (icon && props.width === undefined) Object.assign(props, dshIconSize(icon))
    const style = props.style
    if (style && typeof style === 'object') props.style = Object.fromEntries(Object.entries(style).filter(([, v]) => v !== undefined && v !== null && v !== false).map(([k, v]) => [k, typeof v === 'number' && v !== 0 && !UNITLESS.has(k) ? v + 'px' : v]))
    return { ...n, props, children: reactStyled(n.children ?? []) }
  })
}
// `reducedMotion` emulates prefers-reduced-motion: reduce (MOTION) before the document loads.
export async function inChromium(tab, { theme, width, reducedMotion = false }, steps) {
  const wrapper = { tag: 'div', props: { [FIXTURE.tabAttr]: '', style: { width: width + 'px' } }, children: reactStyled(tab.tree()) }
  const html = documentOf({ tree: [wrapper], sheets: tab.sheets(), dark: theme.dark })
  const { devtools } = await sharedBrowser()
  const { targetId } = await devtools.send('Target.createTarget', { url: BROWSER.blank })
  try {
    const { sessionId } = await devtools.send('Target.attachToTarget', { targetId, flatten: true })
    const send = (method, params = {}) => devtools.send(method, params, sessionId)
    await send('Emulation.setDeviceMetricsOverride', { width: width + BOUND.tabPx, height: HARNESS.viewportHeight, deviceScaleFactor: 1, mobile: false })
    await send('Page.enable')
    if (reducedMotion) await send('Emulation.setEmulatedMedia', { features: [MOTION.reduce.feature] })
    const { frameTree } = await send('Page.getFrameTree')
    await send('Page.setDocumentContent', { frameId: frameTree.frame.id, html })
    const page = {
      async evaluate(fn, arg) {
        const r = await send('Runtime.evaluate', { expression: '(' + String(fn) + ')(' + JSON.stringify(arg ?? null) + ')', awaitPromise: true, returnByValue: true })
        if (r.exceptionDetails) throw new Error('page evaluation failed: ' + (r.exceptionDetails.exception?.description ?? r.exceptionDetails.text))
        return r.result.value
      },
      box: (selector) => page.evaluate((sel) => { const el = document.querySelector(sel); if (!el) return null; const r = el.getBoundingClientRect(); return { left: r.left, right: r.right, top: r.top, bottom: r.bottom, width: r.width, height: r.height } }, selector),
      async forcePseudo(selector, states) {
        await send('DOM.enable'); await send('CSS.enable')
        const { root } = await send('DOM.getDocument', { depth: -1 })
        const { nodeId } = await send('DOM.querySelector', { nodeId: root.nodeId, selector })
        if (!nodeId) throw new Error('no element ' + selector + ' to force ' + states.join())
        await send('CSS.forcePseudoState', { nodeId, forcedPseudoClasses: states })
      },
      async screenshot(file) {
        const { left: x, top: y, width: w, height: h } = await page.box('[' + FIXTURE.tabAttr + ']')
        const { data } = await send('Page.captureScreenshot', { format: HARNESS.png, clip: { x, y, width: w, height: h, scale: 1 } })
        fs.mkdirSync(path.dirname(file), { recursive: true })
        fs.writeFileSync(file, Buffer.from(data, 'base64'))
      },
    }
    return await steps(page)
  } finally {
    await devtools.send('Target.closeTarget', { targetId }).catch(() => {})
  }
}
// DSH's theme plugin writes :root{color-scheme:dark} for its dark theme (dsh-client-ui-theme); documentOf only sets the
// body dark attribute, so light-dark() would never resolve dark. `themed` adds the same root rule for dark renders.
const DARK_ROOT = ':root{color-scheme:dark}'
export const themed = (tab, theme) => (theme.dark ? { tree: tab.tree, sheets: () => [...tab.sheets(), DARK_ROOT] } : tab)
