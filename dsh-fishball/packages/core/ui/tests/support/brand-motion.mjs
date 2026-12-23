/**
 * U08 (DESIGN.md §41.4 Q4 row 11, task U08 品牌（11）): the brand page of ./brand-shell.mjs (fishball-ui's real client
 * and chunks, unread, in the scripted DSH page over the scripted sidebar shell) with the harness plumbing a motion row
 * needs. Nothing here is an oracle of the brand's motion; it only lets a case see what a browser would show.
 *
 * - a deterministic clock: the page's performance.now, requestAnimationFrame / cancelAnimationFrame and its timers
 *   (setTimeout / setInterval) are virtual and advance only through `advance(ms)` (one frame per `frameMs`); a
 *   callback that throws is recorded as a page error (a browser reports it and runs the other callbacks);
 * - browser-like inline styles on the page's elements (./fake-dom keeps a plain object): `style.transform = …`,
 *   `setProperty`, `removeProperty`, `getPropertyValue`, `cssText`; an unset property reads '' as in a browser.
 *   Every inline style write and every attribute change is logged with the element and the virtual time, so a
 *   case counts replacements by the swapping attribute being ADDED (absent → present), as a MutationObserver
 *   with attributeFilter would, and reads the light's transform over the frames;
 * - `isConnected` (not removed), a zero `getBoundingClientRect` and `getComputedStyle` (the inline style: there is
 *   no layout or cascade in node) where ./fake-dom has none;
 * - DSH's sessions list as DSH serves it (dsh-api-session-controller SessionListState: `{ids, byId, phase,
 *   projectionsBySession}`; `phase` is 'pending' until the first successful pull, then 'ready', monotone), starting
 *   'pending' before any script runs.
 *
 * Limitation (reported, not faked): ./fake-dom keeps one element per render path, so a mark that unmounts and
 * mounts again at the SAME place (wide → rail → wide, or the shell unmounted and mounted again) gets the old
 * element back, with attributes and inline styles the page itself set on it; a browser would create a fresh one.
 * Rows therefore judge a remount at a NEW place (the rail) for left-over state, and at a reused place only by
 * what is written after the remount.
 */
import { findAll } from 'fishball-test-helpers/react-shim'
import { BRAND_FIXTURE, HOOK } from './brand.mjs'
import { brandPage } from './brand-shell.mjs'

export const U08 = Object.freeze({
  /** The requirement's hooks: the mark's status light (its value the state) and the replacement in progress. */
  light: 'data-fishball-logo-light',
  swapping: 'data-fishball-logo-swapping',
  /** The continuous working animation's class on the art span (the whale's 'swim' is retired with the DeepSeek theme, 2026-12-21). */
  wag: Object.freeze({ fishball: 'fb-brand-wag' }),
  /** DSH's SessionListPhase. */
  phase: Object.freeze({ pending: 'pending', ready: 'ready' }),
  /** The status text per UI language (the requirement's words). */
  text: Object.freeze({
    en: Object.freeze({ idle: 'Connected', working: 'Working', offline: 'Offline', attention: (n) => `Waiting for you (${n})` }),
    zh: Object.freeze({ idle: '已连接', working: '工作中', offline: '离线', attention: (n) => `等你处理（${n}）` }),
  }),
  /** The four brand states (data-fishball-logo-state and the light's value). */
  state: Object.freeze({ idle: 'idle', working: 'working', attention: 'attention', offline: 'offline' }),
  /** The page connection's two topics the brand reads (ROUTE in ./brand.mjs names their routes). */
  topic: Object.freeze({ asks: 'asks', strip: 'strip' }),
  /** The three inputs of the brand state, by the order rows deliver them in. */
  input: Object.freeze({ asks: 'asks', strip: 'strip', sessions: 'sessions' }),
  /** DSH's UI languages the rows switch between. */
  lang: Object.freeze({ en: 'en', zh: 'zh' }),
  /** Activation keys as a keydown names them. */
  key: Object.freeze({ enter: 'Enter', space: ' ' }),
  /** The inline style property the replacement moves. */
  prop: Object.freeze({ transform: 'transform' }),
  /** Raw text in a strip frame's place that is valid JSON but not a strip frame. */
  notStrip: 'null',
  /** StateDot's word per state (the light's colour). */
  dot: Object.freeze({ idle: 'done', working: 'ongoing', attention: 'warning', offline: 'error' }),
  /**
   * Observation steps and budgets of the virtual clock, not expected durations: the replacement is the question
   * card's spring (~520 ms); `settleMs` is a budget it must end within, `midMs` a point well inside it.
   */
  clock: Object.freeze({ startMs: 1000, frameMs: 16, settleMs: 2000, midMs: 160, spinsPerFrame: 3, dueRounds: 20 }),
  /** Another session in DSH's list (not the manager). */
  otherSession: 'fbtest-u08-other-session',
})

const spin = () => new Promise((resolve) => setImmediate(resolve))
const camel = (name) => (name.startsWith('--') ? name : name.replace(/-(\w)/g, (_m, c) => c.toUpperCase()))
const kebab = (name) => (name.startsWith('--') ? name : name.replace(/[A-Z]/g, (c) => '-' + c.toLowerCase()))

/** The page's virtual time: frames and timers run only when a case advances it (shared with ./target-strip-motion.mjs). */
export function virtualClock() {
  const clock = { now: U08.clock.startMs, nextId: 1, rafs: new Map(), timers: new Map(), errors: [] }
  const run = (fn, ...args) => { try { fn(...args) } catch (error) { clock.errors.push(String(error?.stack ?? error)) } }
  const schedule = (fn, ms, args, every) => { const id = clock.nextId++; clock.timers.set(id, { fn, args, at: clock.now + Math.max(0, Number(ms) || 0), every }); return id }
  clock.install = (sandbox) => {
    sandbox.performance = { now: () => clock.now, timeOrigin: 0 }
    sandbox.requestAnimationFrame = (fn) => { const id = clock.nextId++; clock.rafs.set(id, fn); return id }
    sandbox.cancelAnimationFrame = (id) => { clock.rafs.delete(id) }
    sandbox.setTimeout = (fn, ms, ...args) => schedule(fn, ms, args, undefined)
    sandbox.clearTimeout = (id) => { clock.timers.delete(id) }
    sandbox.setInterval = (fn, ms, ...args) => schedule(fn, ms, args, Math.max(1, Number(ms) || 0))
    sandbox.clearInterval = (id) => { clock.timers.delete(id) }
    sandbox.getComputedStyle = (element) => element.style
  }
  /** Run every timer due now (timers a due timer schedules for now run too, within a bound). */
  clock.due = () => {
    for (let round = 0; round < U08.clock.dueRounds; round++) {
      const due = [...clock.timers].filter(([, timer]) => timer.at <= clock.now).sort((a, b) => a[1].at - b[1].at)
      if (due.length === 0) return
      for (const [id, timer] of due) {
        if (!clock.timers.has(id)) continue
        if (timer.every) timer.at = clock.now + timer.every
        else clock.timers.delete(id)
        run(timer.fn, ...timer.args)
      }
    }
  }
  /** Moves time by `ms` at once: each timer due on the way runs at its own time, no frame does. */
  clock.tick = (ms) => {
    const end = clock.now + ms
    for (;;) {
      const next = Math.min(...[...clock.timers.values()].map((timer) => timer.at))
      if (next > end) break
      clock.now = Math.max(clock.now, next)
      clock.due()
    }
    clock.now = end
  }
  /** One frame: time moves one frame, the frame's callbacks run, then the timers now due. */
  clock.frame = () => {
    clock.now += U08.clock.frameMs
    const callbacks = [...clock.rafs.values()]
    clock.rafs.clear()
    for (const fn of callbacks) run(fn, clock.now)
    clock.due()
  }
  return clock
}

/** A browser-like CSSStyleDeclaration over one element whose every write is logged. */
function styleDeclaration(element, write) {
  const values = new Map()
  const put = (name, value) => {
    const key = camel(String(name))
    const text = value === null || value === undefined ? '' : String(value)
    if (text === '') values.delete(key)
    else values.set(key, text)
    write(element, key, text)
  }
  const api = {
    setProperty: (name, value) => put(name, value),
    removeProperty: (name) => { const old = values.get(camel(String(name))) ?? ''; put(name, ''); return old },
    getPropertyValue: (name) => values.get(camel(String(name))) ?? '',
    get cssText() { return [...values].map(([k, v]) => kebab(k) + ': ' + v + ';').join(' ') },
    set cssText(text) {
      for (const key of [...values.keys()]) put(key, '')
      for (const part of String(text).split(';')) { const at = part.indexOf(':'); if (at > 0) put(part.slice(0, at).trim(), part.slice(at + 1).trim()) }
    },
    get length() { return values.size },
  }
  return new Proxy(api, {
    get(target, key) {
      if (key in target) return Reflect.get(target, key)
      return typeof key === 'string' ? values.get(key) ?? '' : undefined
    },
    set(target, key, value) {
      if (key === 'cssText') { target.cssText = value; return true }
      put(key, value)
      return true
    },
  })
}

/** Log every attribute change and inline style write on the page's elements (before any script runs; shared with ./target-strip-motion.mjs). */
export function instrument(dom, log, clock) {
  const proto = dom.Element.prototype
  const set = proto.setAttribute
  const remove = proto.removeAttribute
  proto.setAttribute = function setAttribute(name, value) {
    const had = this.hasAttribute(name)
    set.call(this, name, value)
    log.attrs.push({ el: this, name, had, value: String(value), at: clock.now })
  }
  proto.removeAttribute = function removeAttribute(name) {
    const had = this.hasAttribute(name)
    remove.call(this, name)
    if (had) log.attrs.push({ el: this, name, had, value: null, at: clock.now })
  }
  const styles = new WeakMap()
  const write = (el, prop, value) => log.styles.push({ el, prop, value, light: el.hasAttribute(U08.light), at: clock.now })
  Object.defineProperty(proto, 'style', {
    configurable: true,
    get() { if (!styles.has(this)) styles.set(this, styleDeclaration(this, write)); return styles.get(this) },
    // ./fake-dom's constructor assigns `{}` and its hostRef assigns React's style prop: both are writes, as React's are.
    set(value) { if (value && typeof value === 'object') Object.assign(this.style, value) },
  })
  if (!('isConnected' in proto)) Object.defineProperty(proto, 'isConnected', { configurable: true, get() { return !this.removed } })
  if (!proto.getBoundingClientRect) proto.getBoundingClientRect = () => ({ x: 0, y: 0, top: 0, left: 0, right: 0, bottom: 0, width: 0, height: 0 })
}

/**
 * DSH's sessions list snapshot: the manager's row (running or not; none when `running` is undefined) and any
 * `others` (ids of other sessions, not running).
 */
export function listSnapshot({ phase = U08.phase.ready, running, others = [] } = {}) {
  const rows = []
  if (running !== undefined) rows.push({ id: BRAND_FIXTURE.manager, running, blank: false })
  for (const id of others) rows.push({ id, running: false, blank: false })
  return { ids: rows.map((r) => r.id), byId: Object.fromEntries(rows.map((r) => [r.id, r])), phase, projectionsBySession: {} }
}

/**
 * The brand page with the virtual clock and the logs. `brandPage` options pass through (lang, reducedMotion,
 * openFails). The sessions list starts 'pending' (no pull yet).
 */
export async function u08Page(t, options = {}) {
  const clock = virtualClock()
  const log = { attrs: [], styles: [] }
  const p = await brandPage(t, {
    ...options,
    prepareWorld(w) {
      w.services.sessions.list.set(listSnapshot({ phase: U08.phase.pending }))
      w.onSandbox = (sandbox) => clock.install(sandbox)
      w.onDocument = (_document, dom) => instrument(dom, log, clock)
    },
  })
  const w = p.world
  let collapsed = false
  /** Page microtasks, chunk loads and the timers due now, without moving time. */
  const flush = async () => { await p.settle(); clock.due(); await p.settle() }
  const step = async (action) => { await action(); await flush() }
  const lights = () => w.dom.hosted().filter((el) => el.hasAttribute(U08.light))
  const control = () => (collapsed ? p.toggle() : p.button())
  const handle = Object.assign({}, p, {
    clock, log, flush, step,
    /** Every light element the page drew (old places included). */
    lights,
    /** The light element in the control the shell shows now (wide brand button or rail toggle). */
    light: () => lights().find((el) => el.closest('button') === control()) ?? null,
    /** The light's state as rendered (the React prop), whether or not it is a DOM element. */
    lightState: () => p.byHook(U08.light)[0]?.props[U08.light],
    markState: () => p.markRoot()?.props[HOOK.state],
    dot: () => p.stateDot(p.markRoot())?.props['data-state'],
    swapping: () => Boolean(handle.light()?.hasAttribute(U08.swapping)),
    transform: () => handle.light()?.style.transform ?? '',
    /** Replacements started since log position `from`: the swapping attribute added (absent → present) on a light. */
    adds: (from = 0) => log.attrs.slice(from).filter((r) => r.name === U08.swapping && !r.had),
    mark: () => ({ attrs: log.attrs.length, styles: log.styles.length }),
    /** Advance the page's time by `ms`, one frame at a time; `onFrame()` sees the page after each frame. */
    async advance(ms, onFrame) {
      const end = clock.now + ms
      while (clock.now < end) {
        clock.frame()
        for (let i = 0; i < U08.clock.spinsPerFrame; i++) await spin()
        clock.due()
        onFrame?.()
      }
      await flush()
    },
    rest: () => handle.advance(U08.clock.settleMs),
    /** The art span's classes in the mark (the working animation's class). */
    artClasses: () => findAll(p.markRoot() ? [p.markRoot()] : [], () => true).flatMap((n) => String(n.props.className ?? '').split(/\s+/)).filter(Boolean),
    badgeText: () => { const b = p.byHook(HOOK.badge)[0]; return b ? p.text(b) : undefined },
    description: () => p.button()?.getAttribute('aria-description') ?? null,
    title: () => p.button()?.getAttribute('title') ?? null,
    label: () => p.button()?.getAttribute('aria-label') ?? null,
    async setCollapsed(value) { collapsed = value; await p.setCollapsed(value); await flush() },
    async setSessions(snapshot) { await p.setSessions(snapshot); await flush() },
    async deliver(kind, frame) { await p.deliver(kind, frame); await flush() },
    async deliverRaw(kind, text) { await p.deliverRaw(kind, text); await flush() },
    async failConnection(closed) { await p.failConnection(closed); await flush() },
    async setReducedMotion(value) { await p.setReducedMotion(value); await flush() },
    async setLang(lang) { await p.ui.setLang(lang); await flush() },
    /** Every page error: thrown frame / timer callbacks, module errors and failed Cordis fibers. */
    errors: () => [...clock.errors, ...w.errors.map((e) => String(e?.stack ?? e?.message ?? e)), ...w.failedFibers.map((f) => 'failed fiber ' + f)],
  })
  return handle
}