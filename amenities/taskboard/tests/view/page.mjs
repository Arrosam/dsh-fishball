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
import { BOUND, FIXTURE, HARNESS, HOOK, PAGE_STREAM, RIGHT_SIDEBAR, TASKBOARD } from './constants.mjs'

// ------------------------------------------------------------------------------- board data (C §3, §4)

/**
 * One TaskView (C §3; test data): no session, routine or activity unless given. `parent` is the n of
 * the parent task; `routine` the routine's gates (a full Routine view is filled in); `wake` the host's
 * wake view (default the state "due" for a waking status, else the status itself). Updated, NTW (the user,
 * 2026-12-02): only in_progress wakes; a todo task's default wake view is "not-actionable".
 */
export function task(n, { title = FIXTURE.title(n), status = 'todo', progress = 0, version = 1, parent = null, sessions = [], review, wake } = {}) {
  const idle = status === 'in_progress' ? FIXTURE.wakeDue : status === 'todo' ? FIXTURE.notActionable : status
  return {
    id: FIXTURE.id(n), parentId: parent === null ? null : FIXTURE.id(parent), title, note: '', status, progress, version, createdAt: n, updatedAt: n,
    sessions, wake: wake ?? { state: idle, reason: idle }, activity: [],
    ...(review ? { review } : {}),
  }
}
/** One attached session of a TaskView (C §3 TaskView.sessions; test data). */
export function session(sessionId, { state = 'idle', title = FIXTURE.sessionTitle(sessionId) } = {}) {
  return { bindingId: 'b-' + sessionId, targetId: FIXTURE.targetId, endpointEpoch: FIXTURE.epoch, sessionId, title, state }
}
/** The board view (C §4: taskboard_read's value plus updater and imported). */
export function board(tasks) {
  return { ok: true, revision: 1, timeZone: FIXTURE.timeZone, paused: null, targets: [], tasks, memos: [], updater: { model: null }, imported: null }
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

/**
 * The tab mounted on a scripted page with the page-stream stand-in, in the manager's session (or
 * `sessionId`), with DSH's `inputActions` owner prop (`quotes`: a quoteSpy, or null for none) and the
 * UI language `lang` (`hostRefs`: ref'd host elements get page DOM elements). `tab.answer(path, fn)` answers the tab's requests to `path` (recorded in
 * `tab.fetches()`); unanswered routes are 404.
 */
export async function boardTab(t, { sessionId = FIXTURE.manager, quotes = quoteSpy(), lang = 'en', hostRefs = false } = {}) {
  // hostRefs: a ref'd host element (the heading the Approve row watches) gets a page DOM element with focus().
  const w = createWorld({ lang, hostRefs, clients: [{ id: TASKBOARD.moduleId, file: exportPath(TASKBOARD.package, TASKBOARD.clientExport) }] })
  // The shared scripted renderer handles functions only. Adapt class rendering for markup and
  // action assertions; real layout, focus and animation need the browser regression environment.
  const create = w.React.createElement
  class Component { constructor(props) { this.props = props } }
  const adapters = new WeakMap()
  Object.assign(w.React, {
    Component, createRef: () => ({ current: null }),
    createElement(type, props, ...children) {
      if (type?.prototype instanceof Component) {
        const Class = type
        if (!adapters.has(Class)) adapters.set(Class, (props) => new Class(props).render())
        type = adapters.get(type)
      }
      return create(type, props, ...children)
    },
  })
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
  if (!body) throw new Error(TASKBOARD.moduleId + ' registered no ' + TASKBOARD.bodySlot + ' body: ' + JSON.stringify({ errors: w.errors.map(String), failures: w.failedFibers, console: w.console }))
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
    async submit(form) {
      if (!form?.props.onSubmit) throw new Error("no form to submit")
      form.props.onSubmit({ preventDefault() {} })
      await page.settled()
    },
    quotes,
    /** Lets pending answers and renders run (an answer released by the case). */
    settle: () => page.settled(),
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
 * its value is returned. The tab closes afterwards.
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
