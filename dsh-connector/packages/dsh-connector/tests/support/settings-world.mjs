/**
 * The connector's settings pages in a scripted DSH page, shared by the settings-page and amenities-settings areas.
 * No browser: the connector's real client.js runs unread in a node:vm page (dsh-test-support browser-sandbox), loads
 * its real chunks (the settings kit, the members' cards, the Settings section shell, the marks part) through DSH's
 * module table (dsh-test-support client-graph), and is applied by the SDK's own Cordis.
 *
 * Scripted, on DSH's public client contracts:
 * - `slots`, `locale`, `layout` (dsh-connector-test-helpers page services);
 * - `configForms`: per served namespace a form `{status, value, revision, writable}`; `mutate(ops, revision)` is
 *   refused (false) on a stale revision, while not writable, or when the case says so (`refuseNext`); otherwise it
 *   applies the set / unset ops, bumps the revision and notifies. `whileServed` and `describe()` follow the served set;
 * - `remote.pluginManager` (listBundles, readBundleDetail) and `remote.models` (catalog);
 * - the primitives: dsh-test-support's DSH stand-ins (Modal, Tag, StateDot, Tooltip, Checkbox, Button) plus Switch
 *   (a role=switch button), SegmentedControl (a radiogroup of role=radio buttons) and Menu (its anchor, and while
 *   open a role=menu of role=menuitem buttons carrying `data-fbtest-menu-item`);
 * - the connector's settings routes, answered from the world: GET state (`entries` built from the token list and
 *   `world.pairs`, `approval`, `overrides`; a `phone` block only when a case sets `world.phone`), POST create (appends the item as the
 *   host does), GET notice, POST quick-access, POST phone/qr (ARCH §7.2, §7.3: 409 not-exposable unless the entry is
 *   a switched-on token; else ready with `WORLD.qr`'s svg for `world.phone.tunnel.hostname` while the tunnel is ready,
 *   not ready with the tunnel's {state, reason} otherwise; an exposed entry is tagged phone). `world.answers` override
 *   any answer (a promise: answered later; a Response: sent as it is, e.g. an unreadable body);
 * - `clock: true`: the page's setTimeout / setInterval run on a manual clock (`world.tick(ms)`), so a case drives the
 *   page's polls itself instead of waiting for them;
 * - the page's console (every level, `world.console`), localStorage / sessionStorage (`world.storage` records each
 *   write) and location (`world.location()`), so a case can show what a page never puts there;
 * - the clipboard (`world.clipboard`; `world.clipboardFails` makes writeText reject).
 *
 * LIMIT: the React shim, not React's reconciler; no DOM layout, no focus. Interactions call the elements' handlers.
 */
import assert from 'node:assert/strict'
import path from 'node:path'
import { createBrowserSandbox } from 'dsh-test-support/browser-sandbox'
import { applyPlugins, loadClients } from 'dsh-test-support/client-graph'
import { FRONTEND, frontendAssetsIn, primitivesFor } from 'dsh-test-support/primitives'
import { createReactShim, findAll, textOf, walk } from 'dsh-test-support/react-shim'
import { pageServices } from 'dsh-connector-test-helpers/page/services'
import { BOOT, runtimeOf } from 'dsh-connector-test-helpers/page/boot'
import { pathToFileURL } from 'node:url'
import { WORLD } from './settings-constants.mjs'
import { sleep } from 'dsh-connector-test-helpers/wait'

export { textOf }

const settleRounds = async (n = WORLD.settleRounds) => { for (let i = 0; i < n; i++) await new Promise((resolve) => setImmediate(resolve)) }

/** The three DSH controls the kit uses that dsh-test-support has no stand-in for. */
function controls(React) {
  const h = React.createElement
  return {
    Switch: ({ checked, label, disabled, onChange }) => h('button', { type: 'button', role: WORLD.role.switch, 'aria-checked': Boolean(checked), 'aria-label': label, disabled, onClick: () => onChange?.(!checked) }),
    SegmentedControl: ({ id, label, value, options = [], disabled, onChange }) => h('div', { id, role: WORLD.role.radiogroup, 'aria-label': label },
      options.map((o) => h('button', { key: o.value, type: 'button', role: WORLD.role.radio, 'aria-checked': o.value === value, disabled: disabled || o.disabled, onClick: () => onChange?.(o.value) }, o.label))),
    Menu: ({ open, anchor, items = [], onSelect, onClose }) => h(React.Fragment, null, anchor,
      open ? h('div', { role: WORLD.role.menu }, items.map((item) => h('button', { key: item.id, type: 'button', role: WORLD.role.menuitem, [WORLD.menuItem]: item.id, onClick: () => onSelect?.(item.id) }, item.label)),
        h('button', { type: 'button', [WORLD.menuClose]: true, onClick: () => onClose?.() })) : null),
  }
}

/** A copy of `value` with `{op, path, value}` ops applied. */
function applied(value, ops) {
  const next = structuredClone(value)
  for (const op of ops) {
    const parent = op.path.slice(0, -1).reduce((node, key) => (node[key] ??= {}), next)
    if (op.op === WORLD.op.set) parent[op.path.at(-1)] = structuredClone(op.value)
    else delete parent[op.path.at(-1)]
  }
  return next
}

/**
 * The state route's sidebar.name (the owner, 2026-12-10): the name the entry's sidebar button shows: the item's
 * displayName trimmed (blank = none) ▸ the pair's name ▸ null; null while unpaired and for a hosted pair whose name
 * the connector generated (`pair.nameGenerated`).
 */
const sidebarName = (item, pair, paired, hosted) => {
  if (!paired) return null
  return item.displayName?.trim() || (hosted && pair.nameGenerated ? null : pair.name ?? null)
}

/**
 * One state-route entry for a token item: unpaired unless `world.pairs[key]` says otherwise. A pair carrying its own
 * `sidebarName` key answers that sidebar.name verbatim instead: undefined drops the field (an older connector server
 * not yet restarted), a string is a stale name (one poll behind a save).
 */
export function stateEntry(item, pair = {}) {
  const paired = pair.paired ?? pair.id !== undefined
  const hosted = pair.hosted ?? false
  return {
    key: item.key, label: item.label, enabled: item.enabled, paired, id: pair.id ?? null, name: pair.name ?? null, lastSeenAt: null,
    connected: pair.connected ?? false, hosted, phone: pair.phone ?? false,
    sidebar: { show: item.sidebar !== false, url: pair.url ?? null, source: pair.source ?? (hosted ? WORLD.source.local : WORLD.source.none), name: Object.hasOwn(pair, 'sidebarName') ? pair.sidebarName : sidebarName(item, pair, paired, hosted) },
    agentUrl: pair.agentUrl ?? null, quickAccessOverride: pair.override ?? null,
  }
}

/** A Web Storage area that records every write as `{area, key, value}` in `log`. */
function recordingStorage(area, log) {
  const items = new Map()
  return {
    get length() { return items.size },
    key: (i) => [...items.keys()][i] ?? null,
    getItem: (key) => (items.has(String(key)) ? items.get(String(key)) : null),
    setItem(key, value) { log.push({ area, key: String(key), value: String(value) }); items.set(String(key), String(value)) },
    removeItem(key) { items.delete(String(key)) },
    clear() { items.clear() },
  }
}

/**
 * Replaces a page's timers with a manual clock: `advance(ms, settle)` runs every timer due within `ms` in time order
 * (an interval again every period), settling the page after each, then sets the clock to the end. Time is injected:
 * nothing fires until a case advances it.
 */
function useManualClock(sandbox) {
  let now = 0
  let ids = 0
  const timers = new Map()
  const add = (every) => (fn, ms, ...args) => {
    const period = Math.max(0, Number(ms) || 0)
    timers.set(++ids, { at: now + period, every: every ? Math.max(1, period) : 0, fn, args })
    return ids
  }
  const clear = (id) => { timers.delete(id) }
  Object.assign(sandbox, { setTimeout: add(false), setInterval: add(true), clearTimeout: clear, clearInterval: clear })
  return {
    now: () => now,
    async advance(ms, settle) {
      const end = now + ms
      for (let fired = 0; ; fired++) {
        assert.ok(fired < WORLD.clockGuard, 'the page keeps scheduling timers at once (a timer loop)')
        const due = [...timers].filter(([, timer]) => timer.at <= end).sort(([a, x], [b, y]) => x.at - y.at || a - b)[0]
        if (!due) break
        const [id, timer] = due
        now = timer.at
        if (timer.every) timer.at += timer.every
        else timers.delete(id)
        timer.fn(...timer.args)
        await settle()
      }
      now = end
      await settle()
    },
  }
}

/**
 * Opens the page world.
 * @param options.sdk - the SDK whose Cordis applies the plugins.
 * @param options.lang - the page language.
 * @param options.connector - the connector row's settings value (`tokens`, `approval`, limits…); null: not served.
 * @param options.members - `{[rowId]: value}` of the served member rows (dsh-connector-adapter; the retired dsh-connector-watchdog for compat rows).
 * @param options.pairs - `{[entryKey]: {id, name, nameGenerated, connected, hosted, url, source, agentUrl, override, sidebarName}}`.
 * @param options.bundles - what remote.pluginManager.listBundles answers.
 * @param options.phone - a state route phone block (`{tunnel: {state, reason, hostname, since, restarts}, cloudflaredSet}`; none by default), `world.phone` afterwards.
 * @param options.clock - true: the page's timers run on a manual clock (`world.tick(ms)`).
 */
export async function settingsWorld(t, { sdk, lang = WORLD.lang, connector = {}, members = {}, pairs = {}, overrides = [], bundles = [], readme = null, catalog = WORLD.catalog, phone, clock = false } = {}) {
  const shim = createReactShim({ stale() {} })
  const { React } = shim
  const world = {
    pairs: structuredClone(pairs), overrides: structuredClone(overrides), notice: null, answers: {},
    approval: { ...WORLD.approval }, phone: structuredClone(phone), fetches: [], mutations: [], errors: [], readmeCalls: 0,
    console: [], storage: [], clipboardFails: false,
  }

  // ---------------------------------------------------------------- the forms
  const forms = new Map()
  const listeners = new Set()
  const directory = new Set()
  const notify = () => { for (const fn of [...listeners]) fn(); for (const fn of [...directory]) fn(); shim.rerender() }
  const serve = (ns, value) => forms.set(ns, { value: structuredClone(value), revision: WORLD.revision, writable: true, refuse: 0 })
  if (connector !== null) serve(WORLD.ns.connector, connector)
  for (const [ns, value] of Object.entries(members)) serve(ns, value)
  const snapshotOf = (ns) => {
    const f = forms.get(ns)
    return f ? { status: WORLD.status.ready, value: f.value, revision: f.revision, writable: f.writable } : { status: WORLD.status.unavailable, value: undefined, revision: 0, writable: false }
  }
  async function mutate(ns, ops, expected) {
    const plain = JSON.parse(JSON.stringify(ops))
    const f = forms.get(ns)
    world.mutations.push({ ns, ops: plain, expected })
    if (!f || !f.writable || expected !== f.revision) return false
    if (f.refuse > 0) { f.refuse -= 1; return false }
    f.value = applied(f.value, plain)
    f.revision += 1
    notify()
    return true
  }
  // DSH's ConfigFormController is a class whose methods need `this` (a page must not pass them unbound).
  class Form {
    #ns
    constructor(ns) { this.#ns = ns }
    getSnapshot() { return snapshotOf(this.#ns) }
    subscribe(fn) { listeners.add(fn); return () => listeners.delete(fn) }
    mutate(ops, expected) { return mutate(this.#ns, ops, expected) }
  }
  const describeSnapshot = () => ({ status: WORLD.status.ready, error: null, view: { writable: true, hasDocument: true, namespaces: [...forms.keys()].map((ns) => ({ ns })) } })
  const configForms = {
    get: (ns) => new Form(ns),
    describe: () => ({ getSnapshot: describeSnapshot, subscribe: (fn) => { directory.add(fn); return () => directory.delete(fn) } }),
    whileServed(namespaces, register) {
      let off
      const sync = () => {
        const watched = namespaces.some((ns) => forms.has(ns))
        if (watched && off === undefined) off = register(new Set(forms.keys())) ?? (() => {})
        else if (!watched && off !== undefined) { off(); off = undefined }
      }
      directory.add(sync)
      sync()
      return () => { directory.delete(sync); off?.(); off = undefined }
    },
  }

  // ---------------------------------------------------------------- the routes
  const tokens = () => forms.get(WORLD.ns.connector)?.value?.[WORLD.tokensField] ?? []
  let made = 0
  const routes = {
    [WORLD.route.state]: () => ({ ok: true, entries: tokens().map((item) => stateEntry(item, world.pairs[item.key])), approval: world.approval, overrides: world.overrides, ...(world.phone === undefined ? {} : { phone: world.phone }) }),
    [WORLD.route.notice]: () => ({ ok: true, notice: world.notice }),
    [WORLD.route.create]: (body) => {
      const key = WORLD.createdKey(++made)
      const f = forms.get(WORLD.ns.connector)
      f.value = applied(f.value, [{ op: WORLD.op.set, path: [WORLD.tokensField], value: [...tokens(), { label: body.label, enabled: true, key }] }])
      f.revision += 1
      notify()
      return { ok: true, entryKey: key, label: body.label, value: WORLD.createdValue(made) }
    },
    [WORLD.route.quickAccess]: (body) => {
      world.pairs[body.entryKey] = { ...world.pairs[body.entryKey], override: body.url }
      return { ok: true }
    },
    [WORLD.route.phoneQr]: (body) => {
      const item = tokens().find((i) => i.key === body?.entryKey)
      if (!item || item.enabled === false || typeof body.value !== 'string' || body.value === '') return { ok: false, code: WORLD.qr.notExposable }
      world.pairs[item.key] = { ...world.pairs[item.key], phone: true }
      const tunnel = world.phone?.tunnel ?? WORLD.qr.offTunnel
      if (tunnel.state !== WORLD.qr.ready || !tunnel.hostname) return { ok: true, ready: false, tunnel: { state: tunnel.state, reason: tunnel.reason ?? null } }
      return { ok: true, ready: true, svg: WORLD.qr.svg(tunnel.hostname), hostname: tunnel.hostname, mcpUrl: WORLD.qr.mcpUrl(tunnel.hostname), dshName: WORLD.qr.dshName }
    },
  }
  async function pageFetch(input, init = {}) {
    const url = new URL(String(input instanceof Request ? input.url : input))
    const method = String(init.method ?? WORLD.get).toUpperCase()
    const body = init.body === undefined ? undefined : JSON.parse(String(init.body))
    world.fetches.push({ method, path: url.pathname, body, href: url.href, headers: JSON.stringify(Object.fromEntries(new Headers(init.headers ?? {}))) })
    // A case may answer later (a promise): the page then shows its pending state meanwhile.
    const answer = await (world.answers[url.pathname]?.(body) ?? routes[url.pathname]?.(body))
    if (answer === undefined) return new Response('', { status: WORLD.http.notFound })
    if (answer instanceof Response) return answer
    return new Response(JSON.stringify(answer), { status: answer.ok === false ? WORLD.http.conflict : WORLD.http.ok, headers: { 'content-type': WORLD.json } })
  }

  // ---------------------------------------------------------------- the page
  const said = (level) => (...a) => { world.console.push(level + ': ' + a.map(String).join(' ')); if (level === WORLD.consoleError) world.errors.push(a.map(String).join(' ')) }
  const pageConsole = { ...console, ...Object.fromEntries(WORLD.consoleLevels.map((level) => [level, said(level)])) }
  const page = createBrowserSandbox({ lang, baseURI: WORLD.baseURI, fetch: pageFetch, console: pageConsole })
  world.clipboard = []
  page.sandbox.navigator.clipboard = {
    writeText: async (text) => {
      if (world.clipboardFails) throw new Error(WORLD.clipboardRefusal)
      world.clipboard.push(text)
    },
  }
  for (const area of WORLD.storageAreas) page.sandbox[area] = recordingStorage(area, world.storage)
  if (clock) world.clock = useManualClock(page.sandbox)
  const assets = frontendAssetsIn(path.join(runtimeOf(sdk), '@deepseek-ai', FRONTEND.package))
  const platform = { [BOOT.platform.react]: React, [BOOT.platform.primitives]: primitivesFor(React, { assets, modal: true, extra: controls(React) }) }
  const loaded = loadClients(page, [{ id: WORLD.moduleId, file: WORLD.client }], { platform })
  const services = pageServices(shim, lang)
  const { Context } = await import(pathToFileURL(path.join(runtimeOf(sdk), BOOT.cordisEntry)).href)
  const root = new Context()
  for (const [name, value] of Object.entries({ slots: services.slots, locale: services.locale, layout: services.layout, configForms })) root.provide(name, value)
  root.provide(WORLD.service.plugins, {
    listBundles: async () => ({ ok: true, value: bundles }),
    readBundleDetail: async () => { world.readmeCalls += 1; return { ok: true, value: readme === null ? { status: WORLD.readmeMissing } : { status: WORLD.readmeFound, markdown: readme } } },
  })
  root.provide(WORLD.service.models, { catalog: async () => ({ ok: true, value: catalog }) })
  const plugins = applyPlugins(root, loaded.graph, loaded.table, world.errors)
  const settle = async () => { await loaded.settleChunks(settleRounds) }
  await settle()
  t.after(async () => {
    for (const key of shim.roots()) shim.unmountRoot(key)
    page.clearTimers()
    for (const p of plugins) await p.fiber.dispose?.()
  })

  let mounted = 0
  const entries = (slot) => services.slots.entries(slot)
  Object.assign(world, {
    React, settle, entries, services,
    form: (ns = WORLD.ns.connector) => snapshotOf(ns),
    tokens,
    location: () => page.sandbox.location.href,
    /** The scripted route's own answer (a case that delays or wraps it). */
    answerOf: (route, body) => routes[route](body),
    /** Another writer (another tab, the host) replaces the token list: the next state poll follows it. */
    async replaceTokens(list) {
      const f = forms.get(WORLD.ns.connector)
      f.value = applied(f.value, [{ op: WORLD.op.set, path: [WORLD.tokensField], value: list }])
      f.revision += 1
      notify()
      await settle()
    },
    /** `clock: true` only: advances the page's clock by `ms`, running each timer due on the way (settled after each). */
    async tick(ms) {
      assert.ok(world.clock, 'tick() needs a world opened with clock: true')
      await world.clock.advance(ms, settle)
    },
    writes: (ns = WORLD.ns.connector) => world.mutations.filter((m) => m.ns === ns),
    posts: (route) => world.fetches.filter((f) => f.method === WORLD.post && f.path === route).map((f) => f.body),
    reads: (route) => world.fetches.filter((f) => f.method === WORLD.get && f.path === route).length,
    refuseNext(ns = WORLD.ns.connector) { forms.get(ns).refuse += 1 },
    async setWritable(writable, ns = WORLD.ns.connector) { forms.get(ns).writable = writable; notify(); await settle() },
    async unserve(ns) { forms.delete(ns); notify(); await settle() },
    async serveAgain(ns, value) { serve(ns, value); notify(); await settle() },
    async setLang(next) { services.setLang(next); await settle() },
    /** Mounts one slot entry (found by `pick`) with `props`; answers its view. */
    async mount(slot, pick, props = {}) {
      const entry = entries(slot).find(pick)
      assert.ok(entry, 'no ' + slot + ' entry; live: ' + JSON.stringify(entries(slot).map((e) => e.options.key ?? e.options.id)))
      const key = 'root-' + ++mounted
      shim.mount(key, () => React.createElement(entry.Component, props))
      await settle()
      return viewOf(() => shim.treeOf(key), world)
    },
    /** Waits (a harness wait, never an oracle) until `predicate()` holds; answers its last value. */
    async until(predicate, ms = WORLD.waitMs) {
      const end = Date.now() + ms
      for (;;) {
        await settle()
        const value = predicate()
        if (value || Date.now() >= end) return value
        await sleep(WORLD.pollMs)
      }
    },
  })
  return world
}

/** Queries and interactions over one mounted root. */
function viewOf(tree, world) {
  const all = () => tree()
  const parents = () => new Map([...walk(all())].map(({ node, parent }) => [node, parent]))
  const one = (nodes, what) => { assert.equal(nodes.length, 1, what + ': ' + nodes.length); return nodes[0] }
  const within = (node) => (node ? [node] : all())
  const v = {
    tree: all,
    text: (node) => textOf({ children: within(node) }),
    find: (predicate, node) => findAll(within(node), predicate),
    byAttr: (name, value, node) => findAll(within(node), (n) => n.props[name] !== undefined && n.props[name] !== false && (value === undefined || String(n.props[name]) === String(value))),
    one,
    /** Whether `node` is shown: no ancestor folded away (aria-hidden, the kit's collapses). */
    shown(node) {
      const up = parents()
      if (!up.has(node)) return false
      for (let at = node; at; at = up.get(at)) if (at.props['aria-hidden'] === true || at.props['aria-hidden'] === 'true') return false
      return true
    },
    /** Shown buttons whose accessible name (aria-label, else text) is `name`; the kit's (i) tips (named after their row) excluded. */
    buttons: (name, node) => findAll(within(node), (n) => n.tag === 'button' && n.props[WORLD.mark.tip] === undefined && (n.props['aria-label'] ?? textOf(n).trim()) === name).filter((n) => v.shown(n)),
    button: (name, node) => one(v.buttons(name, node), 'buttons named ' + name),
    /** The text input a <label> names (htmlFor → id), or the one with that aria-label. */
    field(name, node) {
      const labelled = findAll(within(node), (n) => n.tag === 'label' && textOf(n).trim() === name).map((l) => l.props.htmlFor)
      return one(findAll(within(node), (n) => n.tag === 'input' && (labelled.includes(n.props.id) || n.props['aria-label'] === name)).filter((n) => v.shown(n)), 'fields named ' + name)
    },
    switches: (node) => findAll(within(node), (n) => n.props.role === WORLD.role.switch).filter((n) => v.shown(n)),
    switchNamed: (name, node) => one(v.switches(node).filter((n) => n.props['aria-label'] === name), 'switches named ' + name),
    alerts: (node) => findAll(within(node), (n) => n.props.role === WORLD.role.alert && textOf(n).trim() !== '').filter((n) => v.shown(n)).map((n) => textOf(n).trim()),
    /** A kit tab (data-settings-tab) and the open section. */
    tab: (id) => one(v.byAttr(WORLD.mark.tab, id), 'tab ' + id),
    tabs: () => v.byAttr(WORLD.mark.tab).map((n) => n.props[WORLD.mark.tab]),
    tabLabels: () => v.byAttr(WORLD.mark.tab).map((n) => textOf(n).trim()),
    section: () => one(v.byAttr(WORLD.mark.section), 'section').props[WORLD.mark.section],
    card: (k) => one(v.byAttr(WORLD.mark.card, k), 'card ' + k),
    cards: () => v.byAttr(WORLD.mark.card).map((n) => n.props[WORLD.mark.card]),
    /** The ✓ Saved tag shown in `node`. */
    saved: (node) => findAll([node], (n) => n.props.role === WORLD.role.status && textOf(n).includes(WORLD.savedMark)).some((n) => v.shown(n)),
    dotted: (node) => findAll([node], (n) => String(n.props.className ?? '').split(' ').includes(WORLD.dotClass)).length > 0,
    async press(node) {
      assert.ok(node, 'nothing to press')
      assert.notEqual(node.props.disabled, true, 'pressed a disabled control: ' + (node.props['aria-label'] ?? textOf(node)))
      node.props.onClick?.({ preventDefault() {}, stopPropagation() {}, currentTarget: node, target: node })
      await world.settle()
    },
    async type(node, value) {
      assert.ok(node, 'nothing to type into')
      node.props.onChange?.({ target: { value }, currentTarget: { value }, preventDefault() {} })
      await world.settle()
    },
    async blur(node) { node.props.onBlur?.({}); await world.settle() },
    async submit(node) { node.props.onSubmit?.({ preventDefault() {} }); await world.settle() },
    async selectTab(id) { await v.press(v.tab(id)) },
  }
  return v
}
