/**
 * U05's live page (DESIGN.md §41.4 rows 7 and 9): fishball-page's client, unread, in LITE's real Chromium on the
 * frame fixture (../package/narrow-frame.mjs), with DSH's real LocaleRuntime and the real shortcut service.
 *
 * Harness plumbing, not an oracle:
 * - React is ./deck-react.mjs. LITE's own React rebuilds the whole DOM on every render, which would recreate the
 *   status element and drop focus on any re-render; U05 asserts exactly those (no re-announcement, focus kept), so
 *   the page's React (and react-dom) is replaced before the page loads. LITE's own internals keep their closures.
 * - The page's slot occupants are rendered by this file into DSH's seats of the frame: `sidebar.workspaces` with
 *   DSH's owner props `wide` / `expandSidebar`, `settings.launcher` with SettingsLauncherOwnerProps; other slots
 *   with no props. Sidebar Project sessions (2026-12-20): the "Fishball" footer entry is gone; its return control,
 *   status and Retry are the main row of the page's Project sessions list ([data-fishball-sessions]; since the
 *   lower-half placement the page's `sidebar.footer.action` entry, mounted with SidebarFooterActionOwnerProps
 *   `{wide}`), and that list root is the unit the language swap moves ("the footer entry" below).
 *   A change of the frame's collapsed / drawer state remounts both (DSH draws the rail and the column as different
 *   subtrees), so a collapse to the rail and back is a remount.
 * - Primitives: Button is the one <button type=button>; Tooltip renders its child inside a display:contents
 *   <span data-fbtest-tooltip=label> so a case can read the label the page gives DSH's Tooltip; StateDot an
 *   aria-hidden dot.
 * - Locale: DSH's own LocaleRuntime (dsh-client-locale, the current SDK) over a scripted `locale` ConfigForm: the
 *   browser languages are `browser`; the form is loaded at start or, with `lateForm`, only when a case calls
 *   `u05.loadForm()` (DSH's first settings read arriving late; a write requested before it is published after it).
 *   DSH adds its extra languages as its apply does.
 *   `hash` puts Fishball's admission continuation (#lang=…) in this document's URL before the page loads.
 * - The observation is the browser's: each animation frame records running finite animations
 *   (document.getAnimations(): WAAPI, CSS transitions and animations) and computed opacity / transform / translate
 *   / scale / rotate deviations of the footer entry, the status, Retry and the Settings launcher, plus every
 *   [data-fishball-departure] layer. No private class name, timing or spring parameter is read.
 */
import { readFileSync } from 'node:fs'
import path from 'node:path'
import { DSH_RUNTIME } from 'fishball-test-helpers/dsh'
import { until } from 'fishball-test-helpers/wait'
import { createReact } from './deck-react.mjs'
import { liveFrame } from '../package/narrow-frame.mjs'
import { FRAME_LAYOUT as L } from '../package/polish-constants.mjs'

/** The requirement's vocabulary (DESIGN.md §41.4 rows 7 and 9; the page copy of task U05). */
export const U05 = Object.freeze({
  text: Object.freeze({
    en: Object.freeze({ back: 'Everything', settings: 'Settings', starting: 'Starting Fishball…', unavailable: 'Fishball session unavailable', failed: 'Fishball shortcut protection unavailable', pending: 'Preparing Fishball shortcut protection', retry: 'Retry' }),
    zh: Object.freeze({ back: 'Everything', settings: '设置', starting: '正在启动 Fishball…', unavailable: 'Fishball 会话不可用', failed: 'Fishball 快捷键保护不可用', pending: '正在准备 Fishball 快捷键保护', retry: '重试' }),
  }),
  kinds: Object.freeze({ starting: 'starting', unavailable: 'unavailable', failed: 'failed', pending: 'pending' }),
  hooks: Object.freeze({ status: 'data-fishball-nav-status', nav: 'data-fishball-nav', departure: 'data-fishball-departure', tooltip: 'data-fbtest-tooltip', slot: 'data-fbtest-slot', list: 'data-fishball-sessions' }),
  controls: Object.freeze({ fishball: 'fishball', retry: 'retry', settings: 'settings' }),
  slots: Object.freeze({ workspaces: 'sidebar.workspaces', footer: 'sidebar.footer.action', launcher: 'settings.launcher', chatNode: 'conversation.chat.node' }),
  frame: Object.freeze({ sidebar: '[data-slot="sidebar"]', conversation: '[data-slot="main.conversation"]', collapsed: 'data-sidebar-collapsed', drawer: 'data-sidebar-drawer' }),
  locale: Object.freeze({
    bundle: path.join(DSH_RUNTIME, '@deepseek-ai', 'dsh-client-locale', 'lib', 'client.js'),
    namespace: 'locale', fallback: 'en',
    /** Two of the languages DSH's locale plugin adds at startup (dsh-client-locale apply). */
    startup: Object.freeze([['ja', '日本語'], ['es', 'Español']]),
    ready: 'ready', loading: 'loading',
  }),
  primitives: '@deepseek-ai/dsh-client-ui-primitives',
  manager: 'session-fishball-case', other: 'session-other-case',
  /** The one native command the shortcut gate protects in these rows (its native default binding). */
  command: 'session.new',
  nativeBinding: Object.freeze({ code: 'KeyN', modifiers: Object.freeze(['primary', 'alt']) }),
  writeFailed: 'write-failed',
  /** Fishball's session route (fishball-core src/session/route.js) and its refusal while no manager can be served. */
  sessionRoute: '/api/fishball/session', unavailableStatus: 503,
  motion: Object.freeze({ normal: 'no-preference', reduced: 'reduce' }),
  /** Observation budgets, not expected durations. */
  budgetMs: 4000, quietFrames: 6, opacityEpsilon: 0.001, pointEpsilon: 1,
  identity: Object.freeze(['none', 'matrix(1, 0, 0, 1, 0, 0)', 'matrix3d(1, 0, 0, 0, 0, 1, 0, 0, 0, 0, 1, 0, 0, 0, 0, 1)']),
})

const web = (binding) => ({ 'web:macos': binding, 'web:windows': binding })
/** The native command LITE registers, so the page's gate has one binding to protect. */
export const GATE_COMMANDS = Object.freeze([Object.freeze({ id: U05.command, defaults: web(U05.nativeBinding) })])

/** Runs in the child realm before the page loads (LITE prepareShell). */
function prepareU05(args, spec, createReact, localeEntry) {
  const { ctx, platform } = args
  const lite = window.__lite
  const fail = (error) => lite.log.errors.push('fbtest react: ' + String(error?.stack ?? error))
  const R = createReact({ onError: fail })
  const h = R.React.createElement
  Object.assign(platform('react'), R.React)
  Object.assign(platform('react-dom'), R.ReactDOM)
  const primitives = platform(spec.primitives)
  primitives.Button = ({ variant: _variant, size: _size, ...props }) => h('button', { type: 'button', ...props })
  primitives.Tooltip = ({ label, children }) => h('span', { [spec.hooks.tooltip]: typeof label === 'string' ? label : '', style: { display: 'contents' } }, children)
  primitives.StateDot = ({ state }) => h('span', { 'data-state': state, 'aria-hidden': 'true' })

  // --- DSH's locale: its own runtime over the `locale` form --------------------------------------
  const { LocaleRuntime } = localeEntry.factory(() => ({}))
  const formListeners = new Set()
  const loaded = (preference, revision) => {
    const value = preference === null ? {} : { preference }
    return { status: spec.locale.ready, writable: true, value, user: value, base: {}, revision }
  }
  let formSnapshot = spec.lateForm ? { status: spec.locale.loading, writable: false } : loaded(spec.saved, 1)
  const publishForm = (preference) => { formSnapshot = loaded(preference, (formSnapshot.revision ?? 0) + 1); for (const fn of [...formListeners]) fn() }
  // A write requested before the first read is acknowledged (published) only after that read, as in
  // ./package/embed-locale-cases.mjs: the late first read never overwrites a choice made before it.
  let read = !spec.lateForm
  const queuedWrites = []
  const form = {
    getSnapshot: () => formSnapshot,
    subscribe(fn) { formListeners.add(fn); return () => formListeners.delete(fn) },
    async set(_field, value) { if (read) publishForm(value); else queuedWrites.push(value); return true },
  }
  const loadForm = () => { publishForm(spec.saved); read = true; for (const value of queuedWrites.splice(0)) publishForm(value) }
  const unserved = Object.freeze({ getSnapshot: () => ({ status: spec.locale.loading, writable: false }), subscribe: () => () => {} })
  const locale = new LocaleRuntime({ effect: (fn) => fn(), emit() {} }, form, { languages: spec.browser, preference: null })
  for (const [id, label] of spec.locale.startup) locale.addLanguage({ id, label, fallback: spec.locale.fallback })
  ctx.locale = locale
  ctx.configForms = { get: (namespace) => (namespace === spec.locale.namespace ? form : unserved) }
  if (spec.hash) history.replaceState(null, '', location.pathname + location.search + spec.hash)
  // Fishball's session route (LITE answers it) refuses the next `sessionFailures` requests with a 503, as the
  // producer does while no manager can be served; `u05.failSession(n)` refuses n more later.
  const session = { failures: spec.sessionFailures }
  const answer = window.fetch
  window.fetch = (input, init) => {
    if (new URL(String(input), document.baseURI).pathname === spec.sessionRoute && session.failures > 0) {
      session.failures--
      return Promise.resolve(new Response(null, { status: spec.unavailableStatus }))
    }
    return answer(input, init)
  }

  // --- DSH's seats -----------------------------------------------------------------------------------
  const frame = document.querySelector(spec.frame.sidebar).parentElement.parentElement
  const wide = () => frame.hasAttribute(spec.frame.drawer) || !frame.hasAttribute(spec.frame.collapsed)
  const owners = {
    [spec.slots.workspaces]: () => ({ wide: wide(), expandSidebar() {} }),
    [spec.slots.footer]: () => ({ wide: wide() }),
    [spec.slots.launcher]: () => ({ wide: wide(), settingsOpen: false, openSettings: () => { lite.log.openSettings++ }, openOnboarding() {} }),
  }
  const mounted = new Set()
  const mountEntry = (entry) => {
    const holder = document.createElement('div')
    holder.setAttribute(spec.hooks.slot, entry.options.name)
    holder.style.display = 'contents'
    lite.seatFor(entry.options.name).appendChild(holder)
    const props = owners[entry.options.name] ?? (() => ({}))
    entry.holder = holder
    entry.root = R.createRootOf(holder, () => h(entry.Component, props()))
  }
  const unmountEntry = (entry) => { entry.root.unmount(); entry.holder.remove() }
  ctx.slots = {
    register(options, Component) {
      if (options.name === spec.slots.chatNode) return () => {}
      const entry = { options, Component }
      mounted.add(entry)
      mountEntry(entry)
      return () => { if (mounted.delete(entry)) unmountEntry(entry) }
    },
    inject(_name, fn) { const out = fn(); return () => { if (typeof out === 'function') out() } },
    entries: () => [], subscribe: () => () => {}, getVersion: () => 0,
  }
  const remount = () => { for (const entry of mounted) if (owners[entry.options.name]) { unmountEntry(entry); mountEntry(entry) } }
  let lastWide = wide()
  new MutationObserver(() => { if (wide() !== lastWide) { lastWide = wide(); remount() } })
    .observe(frame, { attributes: true, attributeFilter: [spec.frame.collapsed, spec.frame.drawer] })

  // --- observation -----------------------------------------------------------------------------------
  const ids = new WeakMap()
  let nextId = 0
  const idOf = (el) => { if (!el) return null; if (!ids.has(el)) ids.set(el, ++nextId); return ids.get(el) }
  const q = (selector) => document.querySelector(selector)
  const nav = (kind) => q('[' + spec.hooks.nav + '="' + kind + '"]')
  const holderOf = (slot) => q('[' + spec.hooks.slot + '="' + slot + '"]')
  const off = (el) => {
    const s = getComputedStyle(el)
    return parseFloat(s.opacity) < 1 - spec.opacityEpsilon || [s.transform, s.translate, s.scale, s.rotate].some((v) => v && !spec.identity.includes(v))
  }
  /** A deviation on `el` or an ancestor below `stop` (exclusive). */
  const chainOff = (el, stop) => { for (let n = el; n && n !== stop; n = n.parentElement) if (off(n)) return true; return false }
  const running = () => document.getAnimations().filter((a) => {
    const timing = a.effect?.getComputedTiming?.()
    return a.effect?.target && a.playState === 'running' && timing && Number.isFinite(timing.endTime) && timing.endTime > 0
  })
  /** The footer entry's successor: the Project sessions list root, whose main row holds the Fishball control. */
  const listRoot = () => q('[' + spec.hooks.list + ']')
  const labelOf = (el) => el?.getAttribute('aria-label') ?? null
  /** The return control's accessible name: its aria-label (rail) or its text (the wide row's name). */
  const nameOf = (el) => (el ? el.getAttribute('aria-label') ?? el.textContent.trim() : null)
  /** What a live region announces: its text without aria-hidden parts (the wide row's short visible status word). */
  const spoken = (el) => { if (!el) return null; const copy = el.cloneNode(true); for (const n of copy.querySelectorAll('[aria-hidden="true"]')) n.remove(); return copy.textContent.trim() }
  const tooltipOf = (el) => el?.parentElement?.closest('[' + spec.hooks.tooltip + ']')?.getAttribute(spec.hooks.tooltip) ?? null
  const visibleStatuses = () => [...document.querySelectorAll('[role="status"]')].filter((el) => !el.closest('[aria-hidden="true"]')).length
  const centre = (el) => { const r = el.getBoundingClientRect(); return [r.x + r.width / 2, r.y + r.height / 2] }
  const rectOf = (el) => { const r = el.getBoundingClientRect(); return { x: r.x, y: r.y, w: r.width, h: r.height } }
  const departureSeen = new Map()
  function snapshot() {
    const anims = running()
    const launcherHolder = holderOf(spec.slots.launcher)
    const fishball = nav(spec.controls.fishball)
    const root = listRoot()
    const status = q('[' + spec.hooks.status + ']')
    const retry = nav(spec.controls.retry)
    const launcher = nav(spec.controls.settings)
    const departures = [...document.querySelectorAll('[' + spec.hooks.departure + ']')]
    for (const layer of departures) if (!departureSeen.has(layer)) {
      departureSeen.set(layer, { id: idOf(layer), hidden: layer.getAttribute('aria-hidden'), inert: Boolean(layer.closest('[inert]')),
        pointer: getComputedStyle(layer).pointerEvents, rect: rectOf(layer) })
    }
    // Own motion of one part: its own deviation (or an ancestor's below `stop`), or an animation on it, inside it, or
    // on an ancestor below `stop`.
    const own = (el, stop) => Boolean(el) && (chainOff(el, stop) || anims.some(({ effect: { target } }) => target !== stop && (el.contains(target) || (target.contains(el) && (!stop || stop.contains(target))))))
    const statusOwn = [status, retry].some((el) => own(el, root))
    const footerUnit = Boolean(root) && (off(root) || anims.some(({ effect: { target } }) => target === root))
    const launcherMoving = Boolean(launcher) && (chainOff(launcher, launcherHolder) || anims.some(({ effect: { target } }) => launcherHolder?.contains(target)))
    let retryHit = null
    if (retry && departures.length) { const hit = document.elementFromPoint(...centre(retry)); retryHit = Boolean(hit && retry.contains(hit)) }
    return {
      t: performance.now(),
      footer: footerUnit, status: statusOwn, launcher: launcherMoving, fishball: own(fishball, root), departures: departures.length,
      departureIds: departures.map(idOf),
      moving: anims.length > 0 || footerUnit || statusOwn || launcherMoving || own(fishball, root),
      kind: status?.getAttribute(spec.hooks.status) ?? null, statusId: idOf(status), statusText: spoken(status), statusTooltip: tooltipOf(status),
      retryId: idOf(retry), retryLabel: labelOf(retry), retryTooltip: tooltipOf(retry),
      fishballId: idOf(fishball), fishballLabel: nameOf(fishball), launcherId: idOf(launcher), launcherLabel: labelOf(launcher),
      liveStatuses: visibleStatuses(), focus: idOf(document.activeElement), retryHit,
      conversation: idOf(q(spec.frame.conversation)),
    }
  }
  const frames = []
  const sample = () => {
    // From before the page loads, so a load's every frame is observed.
    frames.push(snapshot())
    requestAnimationFrame(sample)
  }
  requestAnimationFrame(sample)
  const activations = []
  document.addEventListener('click', (event) => { if (event.target.closest?.('[' + spec.hooks.nav + '="' + spec.controls.retry + '"]')) activations.push({ moving: frames.at(-1)?.moving ?? false }) }, true)
  const keydowns = []
  document.addEventListener('keydown', (event) => keydowns.push({ key: event.key, on: event.target?.getAttribute?.(spec.hooks.nav) ?? null, moving: frames.at(-1)?.moving ?? false }), true)
  let from = 0
  window.u05 = {
    locale, form,
    loadForm,
    failSession: (count) => { session.failures = count; return true },
    mark() { from = frames.length; return true },
    /** Frames since the last mark, once `quietFrames` consecutive frames show no motion (the end state). */
    async collect() {
      const deadline = performance.now() + spec.budgetMs
      for (let quiet = 0; quiet < spec.quietFrames;) {
        await new Promise(requestAnimationFrame)
        if (performance.now() > deadline) throw new Error('motion never settled')
        quiet = frames.at(-1)?.moving ? 0 : quiet + 1
      }
      const out = frames.slice(from)
      from = frames.length
      return out
    },
    now: snapshot,
    departures: () => [...departureSeen.values()],
    focus(kind) { const el = nav(kind); el?.focus(); return Boolean(el) && document.activeElement === el },
    centre: (kind) => { const el = nav(kind); return el ? centre(el) : null },
    statusRect: () => { const el = q('[' + spec.hooks.status + ']'); return el ? rectOf(el) : null },
    /** Inline motion styles left on the footer entry, status, Retry and launcher (and their ancestors in the seats). */
    inlineLeft() {
      const parts = [nav(spec.controls.fishball), q('[' + spec.hooks.status + ']'), nav(spec.controls.retry), nav(spec.controls.settings)].filter(Boolean)
      const holders = [listRoot()?.closest('[' + spec.hooks.slot + ']'), holderOf(spec.slots.launcher)]
      const left = []
      for (const el of parts) for (let n = el; n && !holders.includes(n); n = n.parentElement) {
        for (const name of ['opacity', 'transform', 'translate', 'scale']) if (n.style.getPropertyValue(name)) left.push(name + ':' + n.style.getPropertyValue(name))
      }
      return left
    },
    activations, keydowns,
  }
}

const LOCALE_SOURCE = () => readFileSync(U05.locale.bundle, 'utf8')
/** LITE's prepareShell: loads DSH's locale bundle (classic script) and the React, then prepareU05 with `spec`. */
function shellFor(spec) {
  return '(() => {\n'
    + 'const createReact = ' + String(createReact) + '\n'
    + 'const localeEntry = (() => { const loader = window.__ModuleLoader__; const previous = loader.load; let entry = null; loader.load = (e) => { entry = e }\n'
    + 'try {\n' + LOCALE_SOURCE() + '\n} finally { loader.load = previous }\nreturn entry })()\n'
    + 'return (args) => (' + String(prepareU05) + ')(args, ' + JSON.stringify(spec) + ', createReact, localeEntry)\n'
    + '})()'
}

/**
 * One live page. `browser` (DSH's browser languages), `saved` (the saved Language preference, null for none),
 * `lateForm`, `hash`; `motion`; `collapsed` (start in the rail); `sessionFailures` (session route refusals first); `start` (LITE start options: commands, faults,
 * holdSession, openFails, restoredSession). Null when no Chromium exists.
 */
export async function openU05(t, { browser = ['en'], saved = null, lateForm = false, hash = '', motion = U05.motion.normal, collapsed = false, sessionFailures = 0, start = {} } = {}) {
  const spec = { ...U05, browser, saved, lateForm, hash, sessionFailures }
  const live = await liveFrame(t, {
    motion, width: L.widths.desktop, collapsed,
    start: { restoredSession: U05.manager, ...start },
    prepareShell: shellFor(spec),
  })
  if (!live) return null
  const evaluate = (expression) => live.tab.evaluate(expression)
  return {
    ...live, evaluate,
    now: () => evaluate('u05.now()'),
    mark: () => evaluate('u05.mark()'),
    /** Frames since the last mark, after the motion settled; LITE saw no page error. */
    async collect() {
      const frames = await evaluate('u05.collect()')
      const errors = await evaluate('__lite.log.errors')
      if (errors.length) throw new Error('page errors: ' + errors.join('\n'))
      // In every row: whenever a departure layer and Retry coexist, Retry's centre hit-tests to Retry.
      const covered = frames.filter((frame) => frame.retryHit === false)
      if (covered.length) throw new Error('a departure layer intercepted Retry in ' + covered.length + ' frame(s)')
      return frames
    },
    /** Wait (bounded) until `predicate(u05.now())` holds; answers the snapshot. */
    async reach(predicate, what) {
      let last
      const ok = await until(async () => predicate(last = await evaluate('u05.now()')), U05.budgetMs)
      if (!ok) throw new Error('timed out waiting for ' + what + ': ' + JSON.stringify(last))
      // Let the frame recorder see the state (a held state stays; host steps can be faster than a frame).
      await evaluate('new Promise((resolve) => requestAnimationFrame(() => requestAnimationFrame(resolve)))')
      return last
    },
  }
}

/** Uninterrupted intervals in which `key` holds (one transition may move several parts together). */
export const intervals = (frames, key) => frames.filter((frame, i) => frame[key] && !frames[i - 1]?.[key]).length
/** How many times a value read from the frames changed (null → value counts; repeats do not). */
export const changes = (frames, read) => frames.reduce((n, frame, i) => n + (i > 0 && read(frame) !== read(frames[i - 1]) ? 1 : 0), 0)