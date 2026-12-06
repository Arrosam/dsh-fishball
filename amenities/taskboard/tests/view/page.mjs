/**
 * The Task board tab drawn from fishball-taskboard's published ./client, at two observation levels over the same tab:
 * - scripted (structure and interaction): the client alone in fishball-test-helpers/scripted-page, with the right
 *   sidebar's services recorded and a stand-in for fishball-ui's page stream (DESIGN §34: subscribe(topic, {frame,
 *   health})), on which the board arrives as C §4's frame {managerSessionId, board}; presses call the drawn handlers;
 * - rendered (layout and colour): the drawn tree written out by fishball-test-helpers/browser documentOf (DSH's page and
 *   theme sheets, then the tab's), laid out in the shared headless Chromium in a wrapper of a fixed width. DSH's icons
 *   are written at DSH's own default size, as the real components render them (Chromium would lay a bare svg out at
 *   300×150). Limitation: DSH's Button is a plain <button> stand-in, so its module CSS is not on the page.
 */
import fs from 'node:fs'
import path from 'node:path'
import { BROWSER, documentOf, sharedBrowser } from 'fishball-test-helpers/browser'
import { STAND_IN, frontendAssets } from 'fishball-test-helpers/dsh-primitives'
import { exportPath } from 'fishball-test-helpers/packages'
import { findAll, textOf, walk } from 'fishball-test-helpers/react-shim'
import { createWorld, loadPage } from 'fishball-test-helpers/scripted-page'
import { BOUND, FIXTURE, HARNESS, HOOK, PAGE_STREAM, RIGHT_SIDEBAR, TASKBOARD, V3 } from './constants.mjs'

// ------------------------------------------------------------------------------- board data (C §3, §4)

/** V3: one Project of the fixture (test data); `parent` is another fixture Project or null (a root). */
export const project = (id, name, parent = null) => Object.freeze({ id, name, parent })
export const DEFAULT_PROJECT = project(V3.defaultId, V3.defaultName)
/** A fixture Project's path from Home: its ancestors' names and its own, joined by '/'. */
export const pathOf = (p) => (p.parent ? pathOf(p.parent) + V3.separator : '') + p.name

/**
 * One TaskView (C §3; test data) in `project` (default the Default Project); `routine` its gates (a full Routine view is
 * filled in); `wake` the host's view (NTW, 2026-12-02: "due" for in_progress, "not-actionable" for todo, else the status).
 */
export function task(n, { title = FIXTURE.title(n), status = 'todo', version = 1, sessions = [], routine, wake, project: p = DEFAULT_PROJECT, ...more } = {}) {
  const idle = status === 'in_progress' ? FIXTURE.wakeDue : status === 'todo' ? FIXTURE.notActionable : status
  return {
    id: FIXTURE.id(n), project_id: p.id, project_path: pathOf(p), title, note: '', status, version, createdAt: n, updatedAt: n,
    sessions, wake: wake ?? { state: idle, reason: idle }, activity: [],
    // Other TaskView members as given (blockedReason, block, review, procedure; test data).
    ...more,
    ...(routine === undefined ? {} : { routine: { maxWakesPerDay: null, minIntervalSeconds: null, durationSeconds: null, startAt: 1, expiresAt: null, period: 1, today: { date: FIXTURE.today, used: 0, limit: routine.maxWakesPerDay ?? null }, ...routine } }),
  }
}
/** One attached session of a TaskView (C §3 TaskView.sessions; test data). */
export function session(sessionId, { state = 'idle', title = FIXTURE.sessionTitle(sessionId) } = {}) {
  return { bindingId: 'b-' + sessionId, targetId: FIXTURE.targetId, endpointEpoch: FIXTURE.epoch, sessionId, title, state }
}
/**
 * V3: the list entries of `projects` (given in preorder; the Default Project first when absent) with each one's direct
 * and subtree task counts by status, as the board view carries them (test data, counted here from `tasks`).
 */
function projectEntries(projects, tasks) {
  const all = projects.some((p) => p.id === V3.defaultId) ? projects : [DEFAULT_PROJECT, ...projects]
  const byId = new Map(all.map((p) => [p.id, p]))
  const within = (outer, inner) => { for (let at = inner; at; at = at.parent) if (at.id === outer.id) return true; return false }
  const tally = (keep) => Object.fromEntries(V3.order.map((s) => [s, tasks.filter((t) => t.status === s && keep(t)).length]))
  return all.map((p) => ({
    id: p.id, name: p.name, parent_project_id: p.parent?.id ?? null, project_path: pathOf(p),
    direct: tally((t) => t.project_id === p.id), subtree: tally((t) => within(p, byId.get(t.project_id))),
  }))
}
/** V3: counts by status over every task (the Home scope, hidden roots included). */
const homeCounts = (tasks) => Object.fromEntries(V3.order.map((s) => [s, tasks.filter((t) => t.status === s).length]))
/**
 * The board view (C §4: taskboard_read's value plus updater; V3: defaultProjectId, projects and the Home scope's counts;
 * TBP3: the procedure library, empty here).
 */
export function board(tasks, projects = []) {
  return { ok: true, revision: 1, timeZone: FIXTURE.timeZone, paused: null, targets: [], tasks, memos: [], updater: { model: null }, defaultProjectId: V3.defaultId, projects: projectEntries(projects, tasks), home: homeCounts(tasks), procedures: [] }
}

// ------------------------------------------------------------------------------- the tab

const has = (n, name, value) => n.props?.[name] !== undefined && n.props[name] !== false && (value === undefined || String(n.props[name]) === String(value))

/** DSH's useTabInfo owner prop for the tab (dsh-client-ui-sidebar-right). */
function tabInfo(React) {
  const [id, content] = [FIXTURE.tabId, FIXTURE.tabId + '-content']
  const info = {
    sidebar: { expanded: true, fullscreen: false }, panel: { id: id + '-pane', isFloating: false },
    tab: {
      id, kind: TASKBOARD.moduleId, contentId: content, visible: true, navigation: { address: content, params: undefined, revision: 0 },
      signal: new AbortController().signal, actions: { bindCommands: () => () => {}, openResource() {}, openTab() {}, close() {} },
    },
  }
  return () => React.useSyncExternalStore(() => () => {}, () => info)
}

/** A recording stand-in for DSH's inputActions (InputActions.insertQuote(text, summary?) answers `answer`). */
export function quoteSpy(answer = true) {
  const spy = { calls: [], answer }
  spy.actions = Object.freeze({ insertQuote(text, summary) { spy.calls.push(summary === undefined ? { text } : { text, summary: structuredClone(summary) }); return spy.answer } })
  return spy
}

/**
 * The tab mounted on a scripted page in the manager's session (or `sessionId`) with DSH's inputActions (`quotes`: a
 * quoteSpy, or null) and UI language `lang`. `tab.answer(path, fn)` answers the tab's requests (recorded in
 * `tab.fetches()`; others are 404). Home shows no task card, so after the first frame the tab opens Project `open`
 * (default the Default Project; null stays at Home) through its folder rows.
 */
export async function boardTab(t, { sessionId = FIXTURE.manager, quotes = quoteSpy(), lang = 'en', open = V3.defaultId } = {}) {
  // Ref'd host elements get page DOM elements (focus(); a zero DOMRect: the scripted page has no layout engine).
  const w = createWorld({ lang, hostRefs: true, clients: [{ id: TASKBOARD.moduleId, file: exportPath(TASKBOARD.package, TASKBOARD.clientExport) }] })
  Object.defineProperty(w.dom.Element.prototype, 'ownerDocument', { get: () => w.document })
  w.dom.Element.prototype.getBoundingClientRect ??= () => ({ x: 0, y: 0, top: 0, bottom: 0, left: 0, right: 0, width: 0, height: 0 })
  // The sandbox document's addEventListener is a no-op; record its listeners so a case can fire document events.
  const documentListeners = new Map()
  w.onDocument = (doc) => {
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
    [RIGHT_SIDEBAR.controller]: { openTab() {}, openResource() {} },
    [RIGHT_SIDEBAR.tabs]: { register() { return () => {} } },
    [PAGE_STREAM.client]: { subscribe(topic, sink) { const s = { topic, sink }; subscribers.push(s); return () => { s.gone = true } } },
  })
  w.provided.push(RIGHT_SIDEBAR.controller, RIGHT_SIDEBAR.tabs, PAGE_STREAM.client)
  w.fetchOther = (call) => (answers.get(call.path) ?? (() => ({ status: HARNESS.notFound, text: '' })))(call)
  const page = await loadPage(t, w)
  const body = w.entries(TASKBOARD.bodySlot).find((e) => e.options.key === TASKBOARD.moduleId)
  if (!body) throw new Error(TASKBOARD.moduleId + ' registered no ' + TASKBOARD.bodySlot + ' body: ' + JSON.stringify({ errors: w.errors, failedFibers: w.failedFibers }))
  const owner = { useTabInfo: tabInfo(w.React), sessionId, ...(quotes ? { inputActions: quotes.actions } : {}) }
  await page.mount(FIXTURE.mountKey, () => w.renderEntry(body, owner))
  const tree = () => w.shim.treeOf(FIXTURE.mountKey)
  const all = () => findAll(tree(), () => true)
  const tab = {
    world: w, tree, all,
    text: (nodes = tree()) => nodes.map(textOf).join(' '),
    sheets: () => w.page.styleTexts(),
    /** C §4: one page-stream frame {managerSessionId, board} to every live subscriber of the topic. */
    async deliver(view) {
      const live = subscribers.filter((s) => !s.gone && s.topic === TASKBOARD.topic)
      if (live.length === 0) throw new Error('the tab subscribed to no ' + PAGE_STREAM.client + ' topic ' + TASKBOARD.topic + '; topics: ' + JSON.stringify(subscribers.map((s) => s.topic)))
      for (const s of live) s.sink.frame?.({ managerSessionId: FIXTURE.manager, board: view })
      await page.settled()
      tab.view = view
      if (open !== null && !tab.opened && sessionId === FIXTURE.manager) { tab.opened = true; await tab.openProject(open) }
    },
    /** R3: unmount (the page, its client and its feed stay loaded); remount in conversation `id` with no frame delivered. */
    async unmount() { await page.unmount(FIXTURE.mountKey) },
    async remount(id = sessionId) { await page.mount(FIXTURE.mountKey, () => w.renderEntry(body, { ...owner, sessionId: id })) },
    /** R3: a page-stream frame arriving late on the subscriptions the tab already left. */
    async lateFrame(view) {
      for (const s of subscribers.filter((x) => x.gone && x.topic === TASKBOARD.topic)) s.sink.frame?.({ managerSessionId: FIXTURE.manager, board: view })
      await page.settled()
    },
    /** V3: the folder row button of Project `id` on the current screen, if drawn. */
    folder: (id) => tab.byAttr(V3.hook.project, id)[0],
    /** Harness navigation from Home to Project `id` through its ancestors' folder rows (Show completed when hidden). */
    async openProject(id) {
      const byId = new Map((tab.view?.projects ?? []).map((p) => [p.id, p]))
      const chain = []
      for (let at = byId.get(id); at; at = byId.get(at.parent_project_id)) chain.unshift(at.id)
      if (chain.length === 0) throw new Error('no Project ' + id + ' in the last frame')
      const home = tab.byAttr(V3.hook.crumb, V3.home)[0]
      if (home) await tab.press(home, 'Home')
      if (!tab.folder(chain[0])) await tab.press(tab.action(V3.action.toggleCompleted)[0], 'Show completed')
      for (const step of chain) await tab.press(tab.folder(step), 'folder ' + step)
    },
    root: () => all().find((n) => has(n, HOOK.root)),
    byAttr: (name, value, nodes = tree()) => findAll(nodes, (n) => has(n, name, value)),
    action: (name, nodes = tree()) => tab.byAttr(HOOK.action, name, nodes),
    buttons: (nodes = tree()) => findAll(nodes, (n) => n.tag === HOOK.button),
    walk: () => [...walk(tree())],
    async press(node, what = 'control') {
      if (!node) throw new Error('no ' + what + ' to press')
      node.props.onClick?.({ preventDefault() {}, stopPropagation() {}, currentTarget: node, target: node })
      await page.settled()
    },
    /** Pointer over a node (its onMouseEnter, as the Tooltip stand-in listens). */
    async hover(node) { node.props.onMouseEnter?.({ currentTarget: node, target: node }); await page.settled() },
    /** A key pressed with focus in `node`, its onKeyDown bubbling up the ancestors until one stops propagation. */
    async keyBubbling(node, key) {
      if (!node) throw new Error('no node for key ' + key)
      const parents = new Map(tab.walk().map(({ node: n, parent }) => [n, parent]))
      let stopped = false
      const event = { key, code: key, preventDefault() {}, stopPropagation() { stopped = true }, target: node, nativeEvent: { isComposing: false } }
      for (let at = node; at && !stopped; at = parents.get(at)) at.props.onKeyDown?.({ ...event, currentTarget: at })
      await page.settled()
    },
    /** Typing `value` into an input (its onChange / onInput with the new value). */
    async type(node, value) {
      if (!node) throw new Error('no input to type into')
      const target = { value }
      node.props.onChange?.({ target, currentTarget: target })
      node.props.onInput?.({ target, currentTarget: target })
      await page.settled()
    },
    quotes,
    settle: () => page.settled(),
    /** Fires an event (type, props) to the page's document listeners, then its window's, then lets renders run. */
    async dispatchDocument(type, props = {}) {
      const event = { type, ...props, preventDefault() {}, stopPropagation() {} }
      for (const fn of [...(documentListeners.get(type) ?? [])]) (typeof fn === 'function' ? fn : fn.handleEvent.bind(fn))(event)
      w.dispatchWindow(type, props)
      await page.settled()
    },
    answer(path, fn) { answers.set(path, fn) },
    fetches: () => w.fetches,
    /** Text-bearing `role` nodes (status / alert lines). */
    lines: (role) => findAll(tree(), (n) => n.props?.role === role && textOf(n).trim() !== '').map((n) => textOf(n).trim()),
  }
  return tab
}

/**
 * Gives the tab root's page element a browser's layout facts: its box at `origin`, `width` × the viewport height, content
 * taller than the viewport, and a browser's scrollTop (a non-finite or negative write reads 0) with scrollTo.
 */
export function layoutRoot(tab, width = BOUND.tabPx, origin = { left: 0, top: 0 }) {
  const roots = tab.world.dom.hosted().filter((e) => e.getAttribute(HOOK.root) !== null)
  if (roots.length !== 1) throw new Error('expected one page element for the tab root, found ' + roots.length)
  const [root] = roots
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

// ------------------------------------------------------------------------------- rendered
const ICON = Object.freeze({ prefix: 'Icon', bundle: /^index-[\w-]+\.js$/, exported: (name) => new RegExp('[{,]' + name + ':([\\w$]+)[,}]') })
const iconCache = new Map()
/**
 * DSH's own default size of icon `name` ({width, height}, CSS px), read from the current DSH's frontend bundle
 * (0.2.2-rc.x: `local=M("<key>",…)` sized by the table entry `"<key>":{size:N, aspect?}`).
 */
function dshIconSize(name) {
  if (iconCache.has(name)) return iconCache.get(name)
  const dir = frontendAssets()
  const source = fs.readFileSync(path.join(dir, fs.readdirSync(dir).find((f) => ICON.bundle.test(f))), 'utf8')
  const local = source.match(ICON.exported(name))?.[1]
  if (!local) throw new Error('the current DSH bundle exports no ' + name)
  const key = source.slice(source.search(new RegExp('[,;\\s]' + local.replace(/\$/g, '\\$') + '='))).slice(0, 200).match(/=M\("([^"]+)"/)?.[1]
  const entry = key ? source.slice(source.indexOf('"' + key + '":{')).slice(0, 300) : ''
  const n = Number(entry.match(/size:(\d+)/)?.[1])
  const aspect = entry.match(/^[^}]*?aspect:\[(\d+),(\d+)\]/)
  const size = { width: aspect ? (n * aspect[1]) / aspect[2] : n, height: n }
  if (!Number.isFinite(size.width) || !Number.isFinite(size.height)) throw new Error('no default size for ' + name + ' in the current DSH bundle')
  iconCache.set(name, size)
  return size
}
/** React's unitless style properties (the ones a layout uses). */
const UNITLESS = new Set(['opacity', 'zIndex', 'flex', 'flexGrow', 'flexShrink', 'order', 'lineHeight', 'fontWeight', 'zoom', 'lineClamp', 'WebkitLineClamp', 'aspectRatio'])
/** The drawn tree as React DOM writes it (px units, stringified boolean aria/data), icons at DSH's size. */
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
/**
 * The tab's current screen laid out in Chromium in a wrapper `width` CSS px wide (light or dark `theme`). `steps(page)` runs
 * with page.evaluate(fn, arg) (plain-source fn), page.box(selector) (the first match's box or null),
 * page.forcePseudo(selector, states) (CSS.forcePseudoState) and page.screenshot(file); its value is returned.
 */
export async function inChromium(tab, { theme, width }, steps) {
  const wrapper = { tag: 'div', props: { [FIXTURE.tabAttr]: '', style: { width: width + 'px' } }, children: reactStyled(tab.tree()) }
  const html = documentOf({ tree: [wrapper], sheets: tab.sheets(), dark: theme.dark })
  const { devtools } = await sharedBrowser()
  const { targetId } = await devtools.send('Target.createTarget', { url: BROWSER.blank })
  try {
    const { sessionId } = await devtools.send('Target.attachToTarget', { targetId, flatten: true })
    const send = (method, params = {}) => devtools.send(method, params, sessionId)
    await send('Emulation.setDeviceMetricsOverride', { width: width + BOUND.tabPx, height: HARNESS.viewportHeight, deviceScaleFactor: 1, mobile: false })
    await send('Page.enable')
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
