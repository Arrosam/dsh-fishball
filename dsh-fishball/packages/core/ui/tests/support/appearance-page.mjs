/**
 * fishball-page with core's settings form and fishball-ui's page stream (main-session appearance, 2026-12-21; moved
 * here from project-icon/page.mjs's iconPage): fishball-page's real client in ./nav-page.mjs with
 * - core's ConfigForm `fishball-core` (`getSnapshot` / `subscribe`; `configure(value)` notifies live);
 * - a scripted `fishballPageStream` service (the seam's `subscribe(topic, {frame, health})`): the strip topic carries
 *   main's drawing candidate (`mainIcon`), the taskboard topic the Project records;
 * - the page view's session services (main, one Project session, extra `sessions`), `ctx.provide`;
 * - an <html> whose inline style keeps custom properties and whose attribute writes are recorded.
 * The Project sessions list (`sidebar.footer.action`) is mounted with the owner prop {wide}.
 */
import assert from 'node:assert/strict'
import { findAll } from 'fishball-test-helpers/react-shim'
import { AVATAR, FOOTER_LOGO } from './brand.mjs'
import { withFishLogo } from './brand-shell.mjs'
import { NAV_PAGE, navPage } from './nav-page.mjs'
import { SEAM_PAGE_STREAM } from './seam.mjs'
import { HOOK, NS } from '../main-appearance/constants.mjs'

export const VIEW_SERVICE = 'fishballPageView'
export const MAIN = NAV_PAGE.manager
export const PROJECT = Object.freeze({ id: 'p_fbtest_icon', session: 'session-fishball-project-fbtest-icon', name: 'Icon Project', icon: 'rocket' })
/** The taskboard topic of the page stream (the Project records) and the strip topic (main's candidate). */
export const TOPIC = Object.freeze({ strip: SEAM_PAGE_STREAM.topic.strip, taskboard: 'fishball-taskboard' })

/** The timers a browser has on window as well (nav-page.mjs). */
const PAGE_TIMERS = Object.freeze(['setTimeout', 'clearTimeout', 'setInterval', 'clearInterval'])

export function store(initial) {
  let value = initial
  const listeners = new Set()
  return { getSnapshot: () => value, subscribe(fn) { listeners.add(fn); return () => listeners.delete(fn) }, set(next) { value = next; for (const fn of [...listeners]) fn() }, get listeners() { return listeners.size } }
}
const catalog = (ids) => ({ ids: [...ids], phase: 'ready', projectionsBySession: {}, byId: Object.fromEntries(ids.map((id) => [id, { id, displayTitle: id, running: false, blank: false, updatedAt: 0, retainedBy: {} }])) })
const emptyEvents = () => { const snap = { entries: [], hasMore: false, revision: 0, change: { kind: 'replace', entries: [] } }; return { getSnapshot: () => snap, subscribe: () => () => {} } }

/** An <html> inline style that keeps custom properties (setProperty / removeProperty / getPropertyValue). */
export function inlineStyle() {
  const values = new Map()
  return {
    values,
    setProperty(name, value) { if (value === null || value === undefined || String(value) === '') values.delete(String(name)); else values.set(String(name), String(value)) },
    removeProperty(name) { const old = values.get(String(name)) ?? ''; values.delete(String(name)); return old },
    getPropertyValue: (name) => values.get(String(name)) ?? '',
    getPropertyPriority: () => '',
    /** The style as an attribute value (for a document laid out in a browser). */
    get cssText() { return [...values].map(([n, v]) => n + ': ' + v).join('; ') },
  }
}
/** Wraps an element's attribute writers so every written name is recorded in 'names'. */
export function recordWrites(element, names) {
  for (const method of ['setAttribute', 'removeAttribute', 'toggleAttribute']) {
    const own = element[method]?.bind(element)
    if (own) element[method] = (name, ...rest) => { names.add(name); return own(name, ...rest) }
  }
}

/**
 * fishball-ui's page stream service as the seam names it: `subscribe(topic, {frame, health}) → unsubscribe`; the last frame
 * per topic is replayed; `health(word)` tells every subscriber the carrier's health (HEALTH: live, stale, closed).
 */
export function pageStream() {
  const subscribers = new Set()
  const last = new Map()
  return {
    service: { subscribe(topic, handlers) { const one = { topic, handlers }; subscribers.add(one); if (last.has(topic)) handlers.frame(last.get(topic)); return () => subscribers.delete(one) } },
    deliver(topic, frame) { last.set(topic, frame); for (const one of [...subscribers]) if (one.topic === topic) one.handlers.frame(frame) },
    health(word) { for (const one of [...subscribers]) one.handlers.health?.(word) },
    get count() { return subscribers.size },
  }
}
/** Serves `stream` (pageStream()) on a scripted page context, as a Cordis client context does. */
export function servePageStream(ctx, stream) {
  // inject: the callback runs on a scope where the service is present.
  ctx.inject = (names, fn) => {
    const effects = []
    const inner = { ...ctx, get: (name) => (name === SEAM_PAGE_STREAM.client ? stream.service : undefined), effect(f) { const out = f(); effects.push(out); return out } }
    fn(inner)
    return { dispose() { for (const out of effects.splice(0)) { if (typeof out === 'function') out(); else out?.dispose?.() } } }
  }
  // The page's own scope reads the stream service too (the Project sessions list), as a Cordis context's get does.
  const own = ctx.get
  ctx.get = (name) => (name === SEAM_PAGE_STREAM.client ? stream.service : own ? own.call(ctx, name) : ctx[name])
}
/** A page stream whose first strip frame says main has no drawing: a page on it never waits for the strip. */
export function noDrawingStream() {
  const stream = pageStream()
  stream.deliver(TOPIC.strip, stripFrame(null))
  return stream
}
/**
 * DSH's settings read behind core's form, not answered yet (dsh-client-ui-settings settings-mirror.ts, config-form.ts,
 * 0.3.0-rc.2): the form stays 'loading' until the read holds a view; a read that fails leaves it so and shows only in
 * `describe()`. `forms(native)` is appearancePage's `forms` option; `describe: false` gives one
 * without that method, as an older face.
 */
export function settingsRead({ describe = true } = {}) {
  const mirror = store({ status: 'loading', view: undefined, error: null })
  const form = store({ status: 'loading', value: undefined, base: undefined, user: undefined, revision: undefined, writable: false })
  // The form derives from the read before any later listener hears of it, as DSH's does (it subscribes when made).
  mirror.subscribe(() => {
    const { view } = mirror.getSnapshot()
    if (view === undefined) return
    const row = view.namespaces.find((one) => one.ns === NS)
    if (row === undefined) form.set({ ...form.getSnapshot(), status: 'unavailable', writable: true })
    // A section the form cannot decode keeps its last status and value.
    else if (row.value !== null) form.set({ status: AVATAR.form.ready, value: row.value, base: {}, user: row.value, revision: row.revision, writable: true })
  })
  const answer = (namespaces) => mirror.set({ status: 'ready', view: { namespaces, writable: true, hasDocument: true }, error: null })
  return {
    form, mirror,
    forms: (native) => ({ get: (id) => (id === NS ? form : native.get(id)), ...(describe ? { describe: () => mirror } : {}) }),
    /** The Host answers with core's section `value` (null: one the form cannot decode). */
    answer: (value) => answer([{ ns: NS, value, revision: AVATAR.form.revision }]),
    /** The Host answers, but serves no core namespace. */
    unserved: () => answer([]),
    fail: () => mirror.set({ status: 'idle', view: undefined, error: 'fbtest: settings read failed' }),
    /** The read starts over: it and the form are loading again, without a value. */
    reload() { mirror.set({ status: 'loading', view: undefined, error: null }); form.set({ ...form.getSnapshot(), status: 'loading', value: undefined }) },
  }
}
/** A strip frame with main's candidate and any other fields (`mainIconBoard`; without it the frame is an older core's). */
export const stripFrame = (mainIcon, fields = {}) => ({ on: true, mainIcon, ...fields })
/** PROJECT's synced board record (name, built-in icon, no drawn-icon fields unless given). */
export const projectRecord = (fields = {}) => ({ id: PROJECT.id, name: PROJECT.name, icon: PROJECT.icon, projectSessionId: PROJECT.session, ...fields })
/** Syncs PROJECT's record with `fields`, then opens its conversation on page `p`. */
export async function openProject(p, fields) {
  const record = projectRecord(fields)
  await p.view().syncProjects([record])
  const opened = await p.view().openProjectSession({ projectId: record.id, sessionId: record.projectSessionId, name: record.name, icon: record.icon })
  await p.page.settle()
  assert.equal(opened, true, 'openProjectSession refused')
}
/** A taskboard frame carrying Project records. */
export const taskboardFrame = (projects) => ({ managerSessionId: MAIN, board: { tasks: [] }, projects, projectSessions: {} })

/**
 * One Fishball page. Options: `settings` core's form value (undefined: a served form with no value yet), `mainIcon`
 * the first strip frame's candidate (no strip frame when undefined), `sessions` more listed session ids (a task
 * session), `wide` the Project sessions list's owner prop, `projects` a first taskboard frame's Project records,
 * `forms(native)` the page's whole `configForms` instead of the served form (settingsRead().forms, or a broken face),
 * `clock` a virtual clock the page's timers run on (./brand-motion.mjs virtualClock; `tick` moves it).
 */
export async function appearancePage(t, { settings = {}, mainIcon, sessions = [], wide = true, projects, forms, clock } = {}) {
  const stream = pageStream()
  if (mainIcon !== undefined) stream.deliver(TOPIC.strip, stripFrame(mainIcon))
  if (projects !== undefined) stream.deliver(TOPIC.taskboard, taskboardFrame(projects))
  const rootStyle = inlineStyle()
  const writes = new Set()
  const published = []
  const rows = []
  const provided = new Map()
  const current = store({ key: null })
  const snap = (value) => ({ status: AVATAR.form.ready, value, revision: AVATAR.form.revision, writable: true })
  const form = store(snap(settings))
  const page = await navPage(t, {
    react: withFishLogo,
    commit(tree) {
      const row = findAll(tree, (n) => n.tag === 'button' && String(n.props[FOOTER_LOGO.kindHook]) === FOOTER_LOGO.kind)[0]
      if (!row) return
      const drawn = { icon: row.props[HOOK.navIcon] ?? null, svgs: findAll([row], (n) => n.tag === 'svg').length }
      if (JSON.stringify(drawn) !== JSON.stringify(rows.at(-1))) rows.push(drawn)
    },
    owner: { [FOOTER_LOGO.slot]: { wide } },
    primitives: { FISH_LOGO_PATH: AVATAR.dshPath, FISH_LOGO_VIEWBOX: AVATAR.dshViewBox, MarkdownText: ({ text }) => text },
    prepare(sandbox, ctx) {
      if (clock) {
        clock.install(sandbox.sandbox)
        for (const name of PAGE_TIMERS) sandbox.window[name] = sandbox.sandbox[name]
      }
      sandbox.document.documentElement.style = rootStyle
      recordWrites(sandbox.document.documentElement, writes)
      for (const [target, method] of [[sandbox.document.documentElement, 'setAttribute'], [rootStyle, 'setProperty']]) {
        const own = target[method].bind(target)
        target[method] = (name, value, ...rest) => { published.push([name, value]); return own(name, value, ...rest) }
      }
      const native = ctx.configForms
      ctx.configForms = forms ? forms(native) : { get: (id) => (id === NS ? form : native.get(id)) }
      servePageStream(ctx, stream)
      ctx.provide = (name, service) => { provided.set(name, service); return () => { if (provided.get(name) === service) provided.delete(name) } }
      const listed = [MAIN, PROJECT.session, ...sessions]
      const list = store(catalog(listed))
      // One stable binding per session, as DSH keeps it (a new object per read would re-render without end).
      const bindings = new Map(listed.map((id) => [id, { sessionId: id, eventSource: emptyEvents() }]))
      ctx.sessions = { list, binding: (id) => bindings.get(id), refreshProjections: async () => {}, async archive() {}, async fork() {}, async create() {} }
      ctx.uiSession = { adapter: { current } }
      ctx.uiWorkspace = { openSession(id) { current.set({ key: id }) }, async archiveSession() {}, async startSession() {}, async forkSession() {} }
    },
  })
  assert.deepEqual(page.log.errors, [], 'page errors')
  const html = page.html
  /** The Project sessions list's main row (the return-to-main control, data-fishball-nav="fishball"). */
  const mainRow = () => {
    const buttons = page.nodes().filter((n) => n.tag === 'button' && String(n.props[FOOTER_LOGO.kindHook]) === FOOTER_LOGO.kind)
    assert.equal(buttons.length, 1, 'main-row buttons: ' + buttons.length)
    assert.equal(String(buttons[0].props[FOOTER_LOGO.hook]), FOOTER_LOGO.value, 'the main row carries ' + FOOTER_LOGO.hook + '="' + FOOTER_LOGO.value + '"')
    return buttons[0]
  }
  return {
    page, stream, html, rootStyle, form, mainRow, footer: mainRow,
    view: () => provided.get(VIEW_SERVICE),
    /** Every attribute name the page ever wrote on <html>. */
    htmlWrites: () => [...writes],
    /** Every [name, value] the page ever set on <html> (attributes and inline custom properties), in order. */
    published: (name) => published.filter(([one]) => one === name).map(([, value]) => value),
    /** <html>'s written attributes and inline style, for a document laid out in a browser (brand/avatar.mjs measureRows). */
    rootState: () => ({ attrs: [...writes].filter((n) => html.hasAttribute(n)).map((n) => [n, html.getAttribute(n)]), style: rootStyle.cssText }),
    styleValues: () => [...rootStyle.values.values()],
    rootVar: (name) => rootStyle.getPropertyValue(name),
    /** Main's candidate changes (a strip frame). */
    async strip(value, fields) { stream.deliver(TOPIC.strip, stripFrame(value, fields)); await page.settle() },
    /** The Project records change (a taskboard frame). */
    async projects(records) { stream.deliver(TOPIC.taskboard, taskboardFrame(records)); await page.settle() },
    /** How often the page set anything on <html>, the same value again included. */
    writeCount: () => published.length,
    /** Every icon the main row rendered ({icon: its hook or null, svgs}), without repeats, in order. */
    rows,
    /** The page stream's health changes (HEALTH). */
    async health(word) { stream.health(word); await page.settle() },
    /** The page's clock moves by `ms`. */
    async tick(ms) { clock.tick(ms); await page.settle() },
    /** Core's form value changes live (a form notification). */
    async configure(value) { form.set(snap(value)); await page.settle() },
    /** DSH unmounts the page. */
    unmount: () => page.unmount(),
  }
}
