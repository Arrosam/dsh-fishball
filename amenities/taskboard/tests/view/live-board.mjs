/**
 * The Task board hosted in another page, in the shared headless Chromium (harness only): the board's shipped client files, unread, on
 * the React and the primitives the DSH under test ships, inside an iframe of another origin, as the main DSH hosts Fishball's page.
 * Focus, keys, clicks and frames are the browser's own. Stand-ins: DSH's shell (slots, locale, the on-screen session, the right
 * sidebar) and the routes (a request waits until the case answers it). After the independent review's own page (2026-12-23).
 */
import fs from 'node:fs'
import path from 'node:path'
import { DSH_STYLES, frontendStyles, startEnvironment, themeSheets } from 'fishball-test-helpers/browser'
import { dshPackageDir } from 'fishball-test-helpers/dsh'
import { exportPath } from 'fishball-test-helpers/packages'
import { until } from 'fishball-test-helpers/wait'
import { HOME, HOOK, TASKBOARD } from './constants.mjs'

const SIZE = Object.freeze({ width: 600, height: 900, frameWidth: 460, frameHeight: 820, inputHeight: 40 })
const BUDGET_MS = 5000
const OUTER_INPUT = 'fbtest-outer-input'
const CHILD = 'fbtest-hosted'
const DARK = 'dark'
/** DSH's composer in the hosted page, a contenteditable text box under the board. */
const COMPOSER = 'fbtest-composer'
const CLIENT = /^client(\.[\w-]+)?\.js$/
const DIRS = Object.freeze({
  react: path.join(dshPackageDir('dsh-client-ui-react'), 'lib'), primitives: path.join(dshPackageDir('dsh-client-ui-primitives'), 'lib'),
  board: path.dirname(exportPath(TASKBOARD.package, TASKBOARD.clientExport)),
})
/** The primitives' own chunks its entry needs; its many syntax grammars are left out. */
const PRIMITIVES = Object.freeze(['client.rolldown-runtime.js', 'client.json.js', 'client.shellscript.js', 'client.typescript.js', 'client.js'])
const scripts = () => Object.entries(DIRS).flatMap(([kind, dir]) => (kind === 'primitives' ? PRIMITIVES : fs.readdirSync(dir).filter((name) => CLIENT.test(name))).map((name) => '/' + kind + '/' + name))

/** Page-side, before any script: DSH's module table. */
function installLoader() {
  const table = new Map()
  const made = new Map()
  const provides = new Map()
  window.__ModuleLoader__ = { load(entry) { table.set(entry.chunk ? entry.id + '/' + entry.chunk : entry.id, entry); for (const [name, get] of Object.entries(entry.provides ?? {})) provides.set(name, { get, id: entry.id }) } }
  const store = (value) => { const fns = new Set(); return { getSnapshot: () => value, subscribe(fn) { fns.add(fn); return () => fns.delete(fn) }, set(next) { value = next; for (const fn of [...fns]) fn() } } }
  const own = { '@deepseek-ai/dsh-client-store': { createSnapshotStore: store, notifySubscribers: (fns) => { for (const fn of [...fns]) fn() } } }
  const take = (key) => { if (!made.has(key)) { const entry = table.get(key); if (!entry) throw new Error('no module ' + key); made.set(key, entry.factory(requireOf(entry.id))) } return made.get(key) }
  function requireOf(id) {
    const require = (spec) => {
      if (spec.startsWith('./')) return take(id + '/' + spec.slice(2))
      const name = spec.replace(/\/client$/, '')
      if (own[name]) return own[name]
      if (provides.has(spec)) { const found = provides.get(spec); return found.get(requireOf(found.id)) }
      return take(name)
    }
    require.async = async (spec) => require(spec)
    require.asset = (reference) => reference
    return require
  }
  Object.assign(window, { hostRequire: requireOf('fbtest'), hostStore: store, hostModules: table })
}
/** Page-side: the board of session `sessionId` fed `frame`, and `hosted`, what the case drives it with (asked by the outer page's messages). */
async function bootBoard({ sessionId, frame }, board) {
  const React = hostRequire('react')
  const { createRoot } = hostRequire('react-dom/client')
  for (const entry of hostModules.values()) for (const sheet of Object.values(entry.meta?.().stylesheets ?? {})) document.head.append(Object.assign(document.createElement('style'), { textContent: typeof sheet.text === 'function' ? sheet.text({ asset: (x) => x }) : sheet.text }))
  const nameOf = (at) => at.getAttribute('data-fishball-action') ?? (at.matches('h1,h2,h3,button') ? at.localName + ' "' + at.textContent.trim() + '"' : at.localName)
  // Every focus() that took effect while the page had no focus of its own, and what an Escape was heard as.
  const takenAway = []
  const heard = []
  const nativeFocus = HTMLElement.prototype.focus
  HTMLElement.prototype.focus = function focus(...args) { const away = !document.hasFocus(); nativeFocus.apply(this, args); if (away && document.activeElement === this) takenAway.push(nameOf(this)) }
  addEventListener('keydown', (event) => { if (event.key === 'Escape') heard.push(event.target.closest('dialog') ? 'keydown in the dialog' : 'keydown outside it') }, true)
  addEventListener('cancel', () => heard.push('cancel'), true)
  const calls = []
  window.fetch = (input) => {
    const path = new URL(String(input), document.baseURI).pathname
    if (path.endsWith('/board')) return Promise.resolve(Response.json(frame))
    return new Promise((resolve) => calls.push({ path, answer: ({ status = 200, json }) => resolve(Response.json(json, { status })) }))
  }
  const tables = new Map()
  const translate = (ns, key, params) => { const text = tables.get(ns)?.en?.[key] ?? key; return params ? text.replace(/\{(\w+)\}/g, (all, name) => (name in params ? String(params[name]) : all)) : text }
  const nothing = () => () => {}
  const slots = new Map()
  const sinks = new Set()
  const services = {
    fishballPageView: { back() {}, openTask: () => true, openProjectSession: () => true, syncTasks() {}, syncProjects() {} },
    fishballPageStream: { subscribe(_topic, sink) { sinks.add(sink); sink.health?.('live'); return () => sinks.delete(sink) } },
  }
  const ctx = {
    get: (name) => services[name], provide: (name, value) => { services[name] = value }, logger: { warn() {} }, effect: (fn) => { fn() }, plugin: (plugin) => plugin.apply(ctx),
    locale: { register: (ns, table) => { tables.set(ns, table); return () => {} }, bind: (ns) => (key, params) => translate(ns, key, params), getLocale: () => ({ active: 'en' }), subscribe: nothing },
    slots: { inject: (_name, fn) => fn(), register: (options, Component) => { slots.set(options.name, Component); return () => {} } },
    sidebarRight: { mounted: hostStore(sessionId), isExpanded: () => true, openTab() {}, tabsIn: () => [] }, sidebarRightTabs: { register: nothing },
  }
  hostRequire(board.module).apply(ctx)
  while (!slots.has(board.slot) || !slots.has(board.header)) await new Promise((resolve) => setTimeout(resolve, 5))
  const Body = slots.get(board.slot)
  const displayed = hostStore(true)
  const useTabInfo = () => ({ tab: { visible: React.useSyncExternalStore(displayed.subscribe, displayed.getSnapshot) } })
  createRoot(document.getElementById('board')).render(React.createElement(Body, { sessionId, inputActions: { insertQuote: () => true }, useTabInfo }))
  // The header's button serves each entry into the session; undrawn here, its effects run all the same.
  const Header = slots.get(board.header)
  createRoot(document.createElement('div')).render(React.createElement(Header, { sessionId }))
  await new Promise((resolve) => setTimeout(resolve, 50))
  for (const sink of sinks) sink.frame({ managerSessionId: frame.managerSessionId, board: frame })
  const parts = () => ({ root: document.querySelector('#board [' + board.root + ']'), sticky: document.querySelector('#board [' + board.sticky + ']') })
  const waiting = (path) => calls.filter((call) => call.path === path && !call.done)
  window.hosted = {
    ready: () => Boolean(document.querySelector('#board h2')),
    answer(path, value) { const [call] = waiting(path); if (!call) throw new Error('nothing waits at ' + path); call.done = true; call.answer(value); return true },
    deliver(next) { frame = next; for (const sink of sinks) sink.frame({ managerSessionId: next.managerSessionId, board: next }); return true },
    /** The owner shows another tab of the column, or this one again: DSH keeps the body mounted, undrawn. */
    display(on) { document.getElementById('board').style.display = on ? 'flex' : 'none'; displayed.set(on); return true },
    /** What the page's sidebar asks for: the board of main shows this Project's place. */
    openProject(projectId) { services.fishballTaskboardView.openProject({ sessionId, projectId }); return true },
    waiting: (path) => waiting(path).length, sent: () => calls.length, count: (path) => calls.filter((call) => call.path === path).length,
    /** A text box's text and whether it has the focus. */
    textOf: (selector) => { const el = document.querySelector(selector); return { text: el.textContent.replaceAll('\u00a0', ' '), focused: document.activeElement === el } },
    /** The focused control's action name, else its tag. */
    focused: () => { const at = document.activeElement; return at.getAttribute('data-fishball-action') ?? at.localName },
    /** The focused control's action name, else its tag, a heading's or a button's with its text. */
    focusName: () => nameOf(document.activeElement),
    takenAway: () => takenAway, heard: () => heard, blur: () => document.activeElement.blur(),
    /**
     * A browser that follows the HTML standard: a frame's document keeps its own activeElement while the outer page has the focus, until
     * that element goes. Chromium forgets it (body) as soon as the focus leaves the frame. Everything else stays the browser's.
     */
    keepActive() {
      const kept = document.activeElement
      const native = Object.getOwnPropertyDescriptor(Document.prototype, 'activeElement').get
      Object.defineProperty(document, 'activeElement', { configurable: true, get() { const at = native.call(document); return at === document.body && kept.isConnected && !document.hasFocus() ? kept : at } })
      return true
    },
    /** The place on screen, as its section is named, and whether a dialog is open there. */
    place: () => document.querySelector('#board section[aria-label]')?.getAttribute('aria-label') ?? null,
    dialogOpen: () => document.querySelector('dialog')?.matches(':modal') === true,
    dialogTitles: () => [...document.querySelectorAll('dialog[open] h3')].map((node) => node.textContent),
    /** The centre of the first drawn `selector`, scrolled into view. */
    centre(selector) { const el = [...document.querySelectorAll(selector)].find((node) => node.getClientRects().length); if (!el) return null; el.scrollIntoView({ block: 'nearest' }); const r = el.getBoundingClientRect(); return [r.x + r.width / 2, r.y + r.height / 2] },
    /** Where the board is: its scroll offset and end, and the visible part of its scroll area (`top`: the header's lower edge). */
    pane() { const { root, sticky } = parts(); const box = root.getBoundingClientRect(); return { offset: root.scrollTop, end: root.scrollHeight - root.clientHeight, top: sticky.getBoundingClientRect().bottom, bottom: box.top + root.clientHeight } },
    /** Every drawn element matching `selector`, where it is on screen now (nothing is scrolled); `name` is the first of the attributes `hooks` it has. */
    boxes: (selector, ...hooks) => [...document.querySelectorAll('#board :is(' + selector + ')')].filter((node) => node.getClientRects().length).map((node) => { const { top, bottom } = node.getBoundingClientRect(); return { name: hooks.map((hook) => node.getAttribute(hook)).find((value) => value !== null) ?? null, top, bottom } }),
    valueOf: (selector) => document.querySelector('#board ' + selector).value,
    /** The middle of the first `selector` as it stands (nothing is scrolled), and whether that element is what is on top there. */
    spot(selector) { const el = document.querySelector('#board ' + selector); const r = el.getBoundingClientRect(); const [x, y] = [r.x + r.width / 2, r.y + r.height / 2]; const at = document.elementFromPoint(x, y); return { x, y, onTop: at !== null && el.contains(at) } },
    scrollTo(offset) { parts().root.scrollTop = offset; return true },
    /** The owner makes the board's pane this many CSS px high. */
    height(px) { document.getElementById('board').style.height = px + 'px'; return true },
    /** Waits until no motion that ends still runs and the board has stopped scrolling. */
    async still() {
      const { root } = parts()
      const running = () => document.getAnimations().filter((one) => one.playState === 'running' && one.effect.getComputedTiming().endTime !== Infinity)
      for (let offset; running().length || offset !== root.scrollTop;) { offset = root.scrollTop; await Promise.allSettled(running().map((one) => one.finished)); for (let n = 0; n < 2; n++) await new Promise(requestAnimationFrame) }
      return true
    },
  }
  return true
}
/** `dark`: as DSH marks it, on the body (fishball-test-helpers/browser documentOf). */
const hostedPage = (dark) => ['<!doctype html><html lang="en"><head><meta charset="utf-8"><base href="/">', ...[...frontendStyles().sheets, ...themeSheets()].map((css) => '<style>' + css + '</style>'),
  '</head><body' + (dark ? ' ' + DSH_STYLES.darkAttribute : '') + ' style="margin:0"><div id="board" style="height:' + (SIZE.frameHeight - SIZE.inputHeight) + 'px;display:flex;flex-direction:column;position:relative"></div><div id="' + COMPOSER + '" contenteditable role="textbox" style="height:' + SIZE.inputHeight + 'px;white-space:pre-wrap"></div><script>(' + installLoader + ')()</script>',
  ...scripts().map((src) => '<script src="' + src + '"></script>'),
  '<script>const boot = ' + bootBoard + '; addEventListener("message", async ({ data, source }) => { if (!data?.ask) return; const [name, args] = data.ask; const out = name === "loaded" ? true : name === "boot" ? await boot(...args) : await hosted[name](...args); source.postMessage({ id: data.id, out }, "*") }); parent.postMessage({ loaded: true }, "*")</script></body></html>'].join('')
const outerPage = (child) => '<!doctype html><html><head><script>let loaded = false; addEventListener("message", ({ data }) => { if (data?.loaded) loaded = true }); window.ask = (name, args) => new Promise((resolve) => { const id = Math.random(); const on = ({ data }) => { if (data?.id !== id) return; removeEventListener("message", on); resolve(data.out) }; addEventListener("message", on); document.getElementById("' + CHILD + '").contentWindow.postMessage({ ask: [name, args], id }, "*") })</script></head>'
  + '<body style="margin:0"><input id="' + OUTER_INPUT + '" style="display:block;box-sizing:border-box;height:' + SIZE.inputHeight + 'px;width:300px"><iframe id="' + CHILD + '" style="display:block;border:0;width:' + SIZE.frameWidth + 'px;height:' + SIZE.frameHeight + 'px" src="' + child + '"></iframe></body></html>'
function serve(url) {
  const [, kind, name] = url.pathname.split('/')
  if (DIRS[kind]) return { body: fs.readFileSync(path.join(DIRS[kind], path.basename(name))), type: 'text/javascript' }
  if (url.pathname === '/outer') return { body: outerPage(url.searchParams.get('child')), type: 'text/html' }
  return url.pathname === '/' ? { body: hostedPage(url.searchParams.has(DARK)), type: 'text/html' } : undefined
}

let environment
/** Stop the shared browser; for the file's after(). */
export async function stopLiveBoard() { await (await environment)?.stop(); environment = undefined }
/** The board of `sessionId` over `frame`, hosted, in the light theme or the `dark` one; null when no Chromium exists. */
export async function hostedBoard(c, { sessionId, frame, dark = false }) {
  environment ??= startEnvironment({ origins: { app: serve, outer: serve } })
  const env = await environment
  if (!env) return null
  const tab = await env.open('outer', '/outer?child=' + encodeURIComponent(env.origin('app') + '/' + (dark ? '?' + DARK : '')), { configure: (t) => t.resize(SIZE.width, SIZE.height) })
  c.after(() => tab.close?.())
  const settle = () => new Promise((resolve) => setTimeout(resolve, 60))
  const read = (name, ...args) => tab.call('(name, args) => window.ask(name, args)', name, args)
  const ask = async (name, ...args) => { const out = await read(name, ...args); await settle(); return out }
  if (!await until(() => tab.evaluate('loaded'), BUDGET_MS)) throw new Error('the hosted page did not load')
  await ask('boot', { sessionId, frame }, { module: TASKBOARD.moduleId, slot: TASKBOARD.bodySlot, header: TASKBOARD.headerSlot, root: HOOK.root, sticky: HOME.hook.sticky })
  if (!await until(() => ask('ready'), BUDGET_MS)) throw new Error('the board was not drawn')
  return {
    ask,
    /** `ask` with no pause after it, for what changes nothing. */
    read,
    /** A trusted click on `selector` of the hosted board. */
    async click(selector) {
      const at = await ask('centre', selector)
      if (!at) throw new Error('nothing to click at ' + selector)
      await tab.click(at[0], at[1] + SIZE.inputHeight)
      await settle()
    },
    /** A trusted click on `selector` where it is now: nothing is scrolled for it, and it must be on top there. */
    async press(selector) {
      const at = await read('spot', selector)
      if (!at.onTop) throw new Error('covered or out of view: ' + selector)
      await tab.click(at.x, at.y + SIZE.inputHeight)
      await settle()
    },
    /** A picture (PNG) of the whole outer page. */
    picture: () => tab.screenshot(),
    /** The owner goes to another window and comes back: minimised, headless Chromium answers document.hasFocus() false in every page. */
    async away(gone) {
      const { windowId } = await env.devtools.send('Browser.getWindowForTarget', { targetId: tab.targetId })
      await env.devtools.send('Browser.setWindowBounds', { windowId, bounds: { windowState: gone ? 'minimized' : 'normal' } })
      await settle()
      await settle()
    },
    /** The owner clicks into the outer page's input. */
    async goOut() { await tab.click(SIZE.inputHeight, SIZE.inputHeight / 2); await settle() },
    async type(text) { await tab.type(text); await settle() },
    async space() { await tab.press({ key: ' ', code: 'Space', keyCode: 32, text: ' ' }); await settle() },
    async enter() { await tab.press({ key: 'Enter', code: 'Enter', keyCode: 13, text: String.fromCharCode(13) }); await settle() },
    async tab() { await tab.press({ key: 'Tab', code: 'Tab', keyCode: 9 }); await settle() },
    async escape() { await tab.press({ key: 'Escape', code: 'Escape', keyCode: 27 }); await settle() },
    /** The owner clicks into the hosted page's composer. */
    async goCompose() { await this.click('#' + COMPOSER) },
    composer: () => ask('textOf', '#' + COMPOSER),
    outer: () => tab.evaluate('({ text: document.getElementById("' + OUTER_INPUT + '").value, focused: document.activeElement.id === "' + OUTER_INPUT + '" })'),
  }
}
