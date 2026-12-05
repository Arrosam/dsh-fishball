/**
 * The Task board tab, drawn from fishball-taskboard's real browser half (its published ./client export),
 * at two observation levels over the SAME tab (adapted from the removed view harness of 32160546):
 * - scripted (structure and interaction): the client alone in fishball-test-helpers/scripted-page, with
 *   the right sidebar's two services recorded and a stand-in for fishball-ui's `fishballPageStream`
 *   (DESIGN §34: `subscribe(topic, {frame, health})`), on which the board arrives as C §4's page-stream
 *   frame `{managerSessionId, board}` under topic `fishball-taskboard`. The tab is mounted in the
 *   manager's session (the slot's `sessionId` owner prop). Presses call the drawn element's handlers;
 * - rendered (layout and colour): the drawn tree written out by fishball-test-helpers/browser
 *   `documentOf` (DSH's page styles, its theme sheets, then the sheets the tab mounted), laid out in
 *   the shared headless Chromium inside a test-owned wrapper of a fixed width. A probe runs in the page;
 *   CSS.forcePseudoState forces :hover / :focus-visible; Page.captureScreenshot writes evidence.
 * DSH's icons, drawn by the stand-in as a bare <svg>, are written with DSH's own default size, as the
 * real components render them (otherwise Chromium lays an svg out at 300×150).
 * Limitation: DSH's Button is a stand-in (a plain <button>), so only the tab's own sheets and DSH's page
 * and theme sheets style it; the real Button's module CSS is not on the page.
 * Nothing of the implementation is read: the hooks are the requirements' public markup.
 */
import fs from 'node:fs'
import path from 'node:path'
import { BROWSER, documentOf, sharedBrowser } from 'fishball-test-helpers/browser'
import { STAND_IN, frontendAssets } from 'fishball-test-helpers/dsh-primitives'
import { exportPath } from 'fishball-test-helpers/packages'
import { findAll, textOf, walk } from 'fishball-test-helpers/react-shim'
import { createWorld, loadPage } from 'fishball-test-helpers/scripted-page'
import { BOUND, FIXTURE, HARNESS, HOOK, MOTION, PAGE_STREAM, RIGHT_SIDEBAR, TASKBOARD, V3 } from './constants.mjs'

// ------------------------------------------------------------------------------- board data (C §3, §4)

/** V3: one Project of the fixture (test data); `parent` is another fixture Project or null (a root). */
export const project = (id, name, parent = null) => Object.freeze({ id, name, parent })
export const DEFAULT_PROJECT = project(V3.defaultId, V3.defaultName)
/** A fixture Project's path from Home: its ancestors' names and its own, joined by '/'. */
export const pathOf = (p) => (p.parent ? pathOf(p.parent) + V3.separator : '') + p.name

/**
 * One TaskView (C §3; test data): no session, routine or activity unless given; V3: in `project` (default the
 * Default Project), with no parent or progress. `routine` the routine's gates (a full Routine view is filled in);
 * `wake` the host's wake view (default the state "due" for a waking status, else the status itself). Updated, NTW
 * (the user, 2026-12-02): only in_progress wakes; a todo task's default wake view is "not-actionable".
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

function tabInfo(React) {
  const id = FIXTURE.tabId
  const info = {
    sidebar: { expanded: true, fullscreen: false },
    panel: { id: id + '-pane', isFloating: false },
    tab: {
      id, kind: TASKBOARD.moduleId, contentId: id + '-content', visible: true,
      navigation: { address: id + '-content', params: undefined, revision: 0 },
      signal: new AbortController().signal,
      actions: { bindCommands: () => () => {}, openResource() {}, openTab() {}, close() {} },
    },
  }
  return () => React.useSyncExternalStore(() => () => {}, () => info)
}

/**
 * A recording stand-in for DSH's session-scoped `inputActions` (dsh-client-ui-conversation
 * contract/input.ts InputActions): `insertQuote(text, summary?)` is recorded and answers `answer`
 * (true: the composer accepted it). Only the member the tab may use is real.
 */
export function quoteSpy(answer = true) {
  const spy = { calls: [], answer }
  spy.actions = Object.freeze({ insertQuote(text, summary) { spy.calls.push(summary === undefined ? { text } : { text, summary: structuredClone(summary) }); return spy.answer } })
  return spy
}
/** TIP: an insertQuote that records the call, then throws (test data): a refusal like false. */
export function throwingQuoteSpy() {
  const spy = quoteSpy()
  spy.actions = Object.freeze({ insertQuote(text, summary) { spy.calls.push({ text, summary }); throw new Error('fbtest composer refused') } })
  return spy
}

/**
 * The tab mounted on a scripted page with the page-stream stand-in, in the manager's session (or
 * `sessionId`), with DSH's `inputActions` owner prop (`quotes`: a quoteSpy, or null for none) and the
 * UI language `lang` (`hostRefs`: ref'd host elements get page DOM elements). `tab.answer(path, fn)` answers the tab's requests to `path` (recorded in
 * `tab.fetches()`); unanswered routes are 404. V3: Home shows no task card, so after the first frame the tab opens the
 * Project `open` (default the Default Project; null stays at Home) by pressing its folder rows from Home.
 */
export async function boardTab(t, { sessionId = FIXTURE.manager, quotes = quoteSpy(), lang = 'en', hostRefs = true, open = V3.defaultId, media } = {}) {
  // hostRefs: a ref'd host element (the heading the Approve row watches) gets a page DOM element with focus().
  const w = createWorld({ lang, hostRefs, clients: [{ id: TASKBOARD.moduleId, file: exportPath(TASKBOARD.package, TASKBOARD.clientExport) }] })
  // MOTION: what the page's matchMedia answers ((query) => boolean; the reduced-motion rows), when given.
  if (media) w.media = media
  if (hostRefs) {
    const element = w.dom.Element.prototype
    Object.defineProperty(element, 'ownerDocument', { get: () => w.document })
    // The scripted page has no layout engine; a zero-sized DOMRect still exercises lifecycle without fake layout.
    element.getBoundingClientRect ??= () => ({ x: 0, y: 0, top: 0, bottom: 0, left: 0, right: 0, width: 0, height: 0 })
  }
  // The sandbox document's addEventListener is a no-op; record its listeners so a case can fire a document event (DIR:
  // a press outside the ancestors list, Escape) as a browser delivers it to the page's document listeners.
  const documentListeners = new Map()
  w.onDocument = (doc) => {
    doc.addEventListener = (type, fn) => { documentListeners.set(type, [...(documentListeners.get(type) ?? []), fn]) }
    doc.removeEventListener = (type, fn) => { documentListeners.set(type, (documentListeners.get(type) ?? []).filter((f) => f !== fn)) }
  }
  // Browser facts the sandbox window lacks: a viewport size (the rendered rows' tab width × viewport height) and an
  // animation frame that does run (the sandbox's requestAnimationFrame never calls back). Harness only.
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
    /** R3: the tab unmounted (its pane closed or the conversation left); the page, its client and its feed stay loaded. */
    async unmount() { await page.unmount(FIXTURE.mountKey) },
    /** R3: the tab mounted again in conversation `id` (default the manager's) with no frame delivered: only its own read decides. */
    async remount(id = sessionId) { await page.mount(FIXTURE.mountKey, () => w.renderEntry(body, { ...owner, sessionId: id })) },
    /** R3: a page-stream frame arriving late on the subscriptions the tab already left (never on a live one). */
    async lateFrame(view) {
      for (const s of subscribers.filter((x) => x.gone && x.topic === TASKBOARD.topic)) s.sink.frame?.({ managerSessionId: FIXTURE.manager, board: view })
      await page.settled()
    },
    /** V3: the folder row button of Project `id` on the current screen, if drawn. */
    folder: (id) => tab.byAttr(V3.hook.project, id)[0],
    /**
     * V3: navigates from Home to Project `id` through its ancestors' folder rows (revealing completed roots when the
     * root is hidden). Harness navigation; the rows that test navigation press the controls themselves.
     */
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
    mode: () => tab.root()?.props[HOOK.root],
    byAttr: (name, value, nodes = tree()) => findAll(nodes, (n) => has(n, name, value)),
    action: (name, nodes = tree()) => tab.byAttr(HOOK.action, name, nodes),
    buttons: (nodes = tree()) => findAll(nodes, (n) => n.tag === HOOK.button),
    /** Every element with its parent, document order. */
    walk: () => [...walk(tree())],
    async press(node, what = 'control') {
      if (!node) throw new Error('no ' + what + ' to press')
      node.props.onClick?.({ preventDefault() {}, stopPropagation() {}, currentTarget: node, target: node })
      await page.settled()
    },
    /** Pointer over a node (its onMouseEnter, as the Tooltip stand-in listens). */
    async hover(node) { node.props.onMouseEnter?.({ currentTarget: node, target: node }); await page.settled() },
    /** A key pressed in a focused node (its onKeyDown, then onKeyUp; a key event with `key`). */
    async key(node, key) {
      if (!node) throw new Error('no node for key ' + key)
      const event = { key, code: key, preventDefault() {}, stopPropagation() {}, currentTarget: node, target: node, nativeEvent: { isComposing: false } }
      node.props.onKeyDown?.(event)
      node.props.onKeyUp?.(event)
      await page.settled()
    },
    /**
     * A key pressed with focus in `node`, bubbling as in the DOM: onKeyDown of `node`, then of each
     * ancestor up to the tab's root, until a handler calls stopPropagation.
     */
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
    /** Lets pending answers and renders run (an answer released by the case). */
    settle: () => page.settled(),
    /** Fires a document event (type, props) to the page's document listeners, then lets renders run. */
    async dispatchDocument(type, props = {}) {
      const event = { type, ...props, preventDefault() {}, stopPropagation() {} }
      for (const fn of [...(documentListeners.get(type) ?? [])]) (typeof fn === 'function' ? fn : fn.handleEvent.bind(fn))(event)
      await page.settled()
    },
    answer(path, fn) { answers.set(path, fn) },
    fetches: () => w.fetches,
    /** Text-bearing `role` nodes (status / alert lines). */
    lines: (role) => findAll(tree(), (n) => n.props?.role === role && textOf(n).trim() !== '').map((n) => textOf(n).trim()),
    /** The child-index path of `node` from the tab's root (its slot in the tree). */
    pathOf(node) {
      const find = (nodes, at) => {
        for (let i = 0; i < nodes.length; i += 1) {
          const n = nodes[i]
          if (n === node) return [...at, i]
          if (typeof n !== 'string') { const p = find(n.children ?? [], [...at, i]); if (p) return p }
        }
        return null
      }
      return find(tree(), [])
    },
  }
  return tab
}

/**
 * Gives the tab root's page element ([data-fishball-taskboard]) a browser's layout facts: its box at `origin` (default
 * the viewport origin, as the rendered rows lay it out), `width` × HARNESS.viewportHeight (clientWidth / clientHeight), and a browser's
 * scrollTop (a write of a non-finite or negative value reads 0) with scrollTo. Answers the element. Harness only.
 */
export function layoutRoot(tab, width = BOUND.tabPx, origin = { left: 0, top: 0 }) {
  const roots = tab.world.dom.hosted().filter((e) => e.getAttribute(HOOK.root) !== null)
  if (roots.length !== 1) throw new Error('expected one page element for the tab root, found ' + roots.length)
  const [root] = roots
  let top = 0
  const height = HARNESS.viewportHeight
  Object.defineProperty(root, 'scrollTop', { configurable: true, get: () => top, set: (v) => { const n = Number(v); top = Number.isFinite(n) && n > 0 ? n : 0 } })
  Object.assign(root, {
    clientWidth: width, clientHeight: height, offsetWidth: width, offsetHeight: height, scrollLeft: 0,
    // Test data: content taller than the viewport, so a restored offset is within the scroll range.
    scrollWidth: width, scrollHeight: height * HARNESS.contentScreens,
    getBoundingClientRect: () => ({ x: origin.left, y: origin.top, left: origin.left, top: origin.top, width, height, right: origin.left + width, bottom: origin.top + height }),
    scrollTo(x, y) { root.scrollTop = typeof x === 'object' && x !== null ? x.top ?? root.scrollTop : y },
  })
  return root
}

// ------------------------------------------------------------------------------- DSH's icon sizes

const ICON = Object.freeze({
  prefix: 'Icon',
  bundle: /^index-[\w-]+\.js$/,
  exported: (name) => new RegExp('[{,]' + name + ':([\\w$]+)[,}]'),
  escape: (local) => local.replace(/\$/g, '\\$'),
})
const iconCache = new Map()
/**
 * DSH's own default size of icon `name` ({width, height}, CSS px), read from the current DSH's shipped
 * frontend bundle (0.2.2-rc.x: `local=M("<key>",…)` sized by the table entry `"<key>":{size:N, aspect?}`;
 * 0.2.1-rc.x: `Inner=({size:e=N,…})`). Copied from the removed harness of 32160546.
 */
function dshIconSize(name) {
  if (iconCache.has(name)) return iconCache.get(name)
  const dir = frontendAssets()
  const source = fs.readFileSync(path.join(dir, fs.readdirSync(dir).find((f) => ICON.bundle.test(f))), 'utf8')
  const local = source.match(ICON.exported(name))?.[1]
  if (!local) throw new Error(`the current DSH's bundle exports no ${name}`)
  const def = source.slice(source.search(new RegExp('[,;\\s]' + ICON.escape(local) + '='))).slice(0, 200)
  let size
  const table = def.match(/=M\("([^"]+)"/)
  if (table) {
    const entry = source.slice(source.indexOf('"' + table[1] + '":{')).slice(0, 300)
    const n = Number(entry.match(/size:(\d+)/)?.[1])
    const aspect = entry.match(/^[^}]*?aspect:\[(\d+),(\d+)\]/)
    size = { width: aspect ? (n * aspect[1]) / aspect[2] : n, height: n }
  } else {
    const inner = def.match(/jsxs?\(([\w$]+),/)?.[1]
    const at = inner && source.search(new RegExp('[,;\\s]' + ICON.escape(inner) + '=\\(\\{size:\\w=(\\d+)'))
    const n = at > 0 ? Number(source.slice(at).match(/size:\w=(\d+)/)[1]) : NaN
    size = { width: n, height: n }
  }
  if (!Number.isFinite(size.width) || !Number.isFinite(size.height)) throw new Error(`no default size for ${name} in the current DSH's bundle`)
  iconCache.set(name, size)
  return size
}

/** React's unitless style properties (the ones a layout uses). */
const UNITLESS = new Set(['opacity', 'zIndex', 'flex', 'flexGrow', 'flexShrink', 'order', 'lineHeight', 'fontWeight', 'zoom', 'lineClamp', 'WebkitLineClamp', 'aspectRatio'])
const STRINGIFIED = /^(aria|data)-/
/** The drawn tree as React DOM writes it (px units, stringified boolean aria/data), icons at DSH's size. */
function reactStyled(nodes) {
  return nodes.map((n) => {
    if (typeof n === 'string') return n
    const props = Object.fromEntries(Object.entries(n.props ?? {}).map(([k, v]) => [k, STRINGIFIED.test(k) && typeof v === 'boolean' ? String(v) : v]))
    const icon = n.tag === HOOK.svg && String(props[STAND_IN.primitive] ?? '').startsWith(ICON.prefix) ? props[STAND_IN.primitive] : null
    if (icon && props.width === undefined) Object.assign(props, dshIconSize(icon))
    const style = props.style
    if (style && typeof style === 'object') props.style = Object.fromEntries(Object.entries(style).filter(([, v]) => v !== undefined && v !== null && v !== false).map(([k, v]) => [k, typeof v === 'number' && v !== 0 && !UNITLESS.has(k) ? v + 'px' : v]))
    return { ...n, props, children: reactStyled(n.children ?? []) }
  })
}

// ------------------------------------------------------------------------------- rendered

/**
 * The tab's current screen laid out in Chromium in a wrapper `width` CSS px wide. `steps(page)` runs
 * with `page.evaluate(fn, arg)`, `page.forcePseudo(selector, states)` and `page.screenshot(file)`;
 * its value is returned. The tab closes afterwards. `reducedMotion` emulates prefers-reduced-motion: reduce.
 */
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
    // MOTION: the reduced-motion rows emulate the owner's "reduce motion" setting before the document loads.
    if (reducedMotion) await send('Emulation.setEmulatedMedia', { features: [MOTION.reduce.feature] })
    const { frameTree } = await send('Page.getFrameTree')
    await send('Page.setDocumentContent', { frameId: frameTree.frame.id, html })
    const page = {
      async evaluate(fn, arg) {
        const r = await send('Runtime.evaluate', { expression: `(${String(fn)})(${JSON.stringify(arg ?? null)})`, awaitPromise: true, returnByValue: true })
        if (r.exceptionDetails) throw new Error('page evaluation failed: ' + (r.exceptionDetails.exception?.description ?? r.exceptionDetails.text))
        return r.result.value
      },
      /** CSS.forcePseudoState on the first element matching `selector` (empty `states` clears it). */
      async forcePseudo(selector, states) {
        await send('DOM.enable'); await send('CSS.enable')
        const { root } = await send('DOM.getDocument', { depth: -1 })
        const { nodeId } = await send('DOM.querySelector', { nodeId: root.nodeId, selector })
        if (!nodeId) throw new Error('no element ' + selector + ' to force ' + states.join())
        await send('CSS.forcePseudoState', { nodeId, forcedPseudoClasses: states })
      },
      /** A PNG of the wrapper (the tab) written to `file`. */
      async screenshot(file) {
        const box = await page.evaluate((sel) => { const r = document.querySelector(sel).getBoundingClientRect(); return { x: r.left, y: r.top, width: r.width, height: r.height } }, '[' + FIXTURE.tabAttr + ']')
        const { data } = await send('Page.captureScreenshot', { format: HARNESS.png, clip: { ...box, scale: 1 } })
        fs.mkdirSync(path.dirname(file), { recursive: true })
        fs.writeFileSync(file, Buffer.from(data, 'base64'))
        return file
      },
    }
    return await steps(page)
  } finally {
    await devtools.send('Target.closeTarget', { targetId }).catch(() => {})
  }
}

/**
 * Page-side probe (plain source): the corner control `[data-fishball-action=<arg.action>]`'s box, the
 * screen root's content box ([data-fishball-taskboard], padding and border excluded), the header row
 * (the nearest ancestor of the control that also holds the screen's h2) and that h2's box; the
 * control's computed colour and background.
 */
export function cornerProbe(arg) {
  const box = (el) => { const r = el.getBoundingClientRect(); return { left: r.left, right: r.right, top: r.top, bottom: r.bottom, width: r.width, height: r.height } }
  const el = document.querySelector('[data-fishball-action="' + arg.action + '"]')
  if (!el) return { missing: arg.action }
  const root = document.querySelector('[data-fishball-taskboard]')
  const rs = getComputedStyle(root)
  const rb = box(root)
  const content = {
    left: rb.left + parseFloat(rs.paddingLeft) + parseFloat(rs.borderLeftWidth),
    right: rb.right - parseFloat(rs.paddingRight) - parseFloat(rs.borderRightWidth),
    top: rb.top + parseFloat(rs.paddingTop) + parseFloat(rs.borderTopWidth),
  }
  let header = el.parentElement
  while (header && header !== root && !header.querySelector('h2')) header = header.parentElement
  const heading = header?.querySelector('h2')
  const s = getComputedStyle(el)
  return { control: box(el), root: content, header: header ? box(header) : null, heading: heading ? box(heading) : null, color: s.color, bg: s.backgroundColor }
}