/**
 * Core's settings page in fishball-test-helpers' scripted DSH page: core's real client.js (which loads the
 * page chunk client.settings.js and the settings kit client.settings-kit.js) alone, applied by the current
 * DSH's own Cordis. This file adds what the page reads from DSH and from core's routes:
 * - core's namespace (core: null serves nothing), DSH's default-model namespace (`agent-default-model`,
 *   served with `dshDefault` as its value/base/user; the model control reads and writes it), and, for a
 *   hosted child, the instance's child-side row
 *   namespace (dsh-instance-child), listed in configForms.describe() as DSH 0.2.2-rc.3 lists namespaces
 *   (rows {ns, ...});
 * - remote.models.catalog (CATALOG) and DSH's plugin manager (remote.pluginManager: listBundles,
 *   listPlugins, setBundleEnabled, setPluginEnabled; every call recorded in world.manager.calls);
 * - core's routes: the target list (world.targets: a list of views, or a function answering
 *   {status, json} or a promise of one), every target POST (world.answers[route](body), default {ok: true}),
 *   POST api/fishball/exposure/test (default reachable), and the
 *   hosted routes GET api/dsh-instance-child/launch (world.launch) and POST .../restart;
 * - DSH's renderer outlet for an entry's declared child slots (renderSlot), so the add-on slots render.
 *
 * Handles: openPlugin() (Plugins → fishball-core), openWindow() (Settings → Fishball), and finders over the
 * rendered tree (tabs, cards, fields by their label, visibility under the kit's collapses).
 */
import { importBound } from 'fishball-test-helpers/bind'
import { remoteMethod } from 'fishball-test-helpers/remote-method'
import { createWorld, loadPage, settle } from 'fishball-test-helpers/scripted-page'
import { findAll, textOf, walk } from 'fishball-test-helpers/react-shim'
import { until } from 'fishball-test-helpers/wait'
import { CATALOG, CORE, DSH, FIXTURE, HARNESS, MARK, ROUTE, SUBJECT, TARGET } from './constants.mjs'

export { settle, textOf }

/** A value as the oracles' messages print it. */
export const show = (v) => JSON.stringify(v)
export const CORE_CLIENT = Object.freeze({ id: CORE.moduleId, file: SUBJECT.coreClient })
/** Core's real row Config: every write to core's namespace meets DSH's own rule for it (scripted-page `configs`). */
const CORE_CONFIGS = Object.freeze({ [CORE.namespace]: (await importBound(SUBJECT.config)).Config })
const ok = (json) => ({ status: ROUTE.ok, json })

/** DSH's plugin manager face (dsh-plugin-manager BundleInfo / PluginInfo records), answering the world's lists. */
function pluginManager(world) {
  const record = (name, args, value = {}) => { world.manager.calls.push({ name, args }); return { ok: true, value } }
  return {
    listBundles: remoteMethod('listBundles', 1, () => record('listBundles', [], world.manager.bundles)),
    listPlugins: remoteMethod('listPlugins', 0, () => record('listPlugins', [], world.manager.plugins)),
    setBundleEnabled: remoteMethod('setBundleEnabled', 2, (...args) => record('setBundleEnabled', args)),
    setPluginEnabled: remoteMethod('setPluginEnabled', 2, (...args) => record('setPluginEnabled', args, { application: 'applied' })),
  }
}

/**
 * The scripted React stand-in (dsh-test-support react-shim) has Children.toArray but not Children.map, which
 * the kit uses; React's own map calls fn for each flattened child.
 */
function completeReact(React) {
  React.Children.map ??= (children, fn) => (children === null || children === undefined ? children : React.Children.toArray(children).map(fn))
}

/** DSH 0.2.2-rc.3's configForms.describe(): namespaces as a list of rows, read live. */
function listedNamespaces(world) {
  const configForms = world.services.configForms
  const describe = configForms.describe()
  const face = {
    ...describe,
    getSnapshot: () => ({ status: DSH.status.ready, view: { namespaces: [...world.namespaces].map(([ns, state]) => ({ ns, ...state })), writable: true, hasDocument: true }, error: null }),
  }
  configForms.describe = () => face
}

/** DSH's renderer: an entry that declares child slots gets renderSlot(name, ownerProps, {only, fallback}). */
function childOutlets(world) {
  const renderEntry = world.renderEntry
  world.renderEntry = (entry, props) => {
    const children = entry.options.children
    if (!children) return renderEntry(entry, props)
    return renderEntry(entry, {
      renderSlot(name, owner, { only, fallback = null } = {}) {
        if (!Object.hasOwn(children, name)) throw new Error('renderSlot of an undeclared child slot ' + name)
        const entries = world.entries(name).filter(({ options }) => only === undefined || options.id === only)
          .sort((a, b) => (a.options.order ?? 0) - (b.options.order ?? 0))
        return entries.length ? entries.map((child) => world.renderEntry(child, owner)) : fallback
      },
      ...props,
    })
  }
}

/** core's routes and the hosted child's routes, answered from the world (see the file comment). */
function coreRoutes(world) {
  const answer = (rel, fallback) => (call) => (world.answers[rel] ?? fallback)(call.json(), call)
  world.route(ROUTE.targets.list, () => {
    if (world.targets === undefined) return { status: TARGET.http.notFound, text: '' }
    return typeof world.targets === 'function' ? world.targets() : ok({ version: TARGET.snapshotVersion, targets: world.targets })
  }, { method: ROUTE.get })
  for (const rel of Object.values(ROUTE.targets).filter((p) => p !== ROUTE.targets.list)) world.route(rel, answer(rel, () => ok({ ok: true })), { method: ROUTE.post })
  world.route(ROUTE.exposureTest, answer(ROUTE.exposureTest, () => ok({ ok: true, result: 'reachable' })), { method: ROUTE.post })
  world.route(ROUTE.launch, () => (world.launch === undefined ? { status: TARGET.http.notFound, text: '' } : ok(world.launch)), { method: ROUTE.get })
  world.route(ROUTE.restart, answer(ROUTE.restart, () => ok({ ok: true })), { method: ROUTE.post })
}

/**
 * One page world (not loaded yet).
 * @param options.core core's namespace value, or null for "not served" (default {}).
 * @param options.hosted serve the instance's child-side row (a hosted child) when true.
 * @param options.services more page services by name (fishball-ui's `fishballPageStream`, …), provided after DSH's.
 * @param options.* anything createWorld takes (lang, navigation, …).
 */
const DEFAULT_MODEL = Object.freeze({ provider: CATALOG.groups[0].id, model: CATALOG.groups[0].models[0].id })

export function settingsWorld({ core = {}, hosted = false, dshDefault = DEFAULT_MODEL, services = {}, ...options } = {}) {
  const world = createWorld({
    base: FIXTURE.base, modal: true, hostRefs: true,
    remoteModels: { async catalog() { return { ok: true, value: CATALOG } } },
    configs: CORE_CONFIGS, ...options, clients: [CORE_CLIENT],
    services: { [DSH.pluginManager]: {}, ...services },
  })
  completeReact(world.React)
  world.manager = { bundles: [], plugins: [], calls: [] }
  world.services[DSH.pluginManager] = pluginManager(world)
  // The page reaches the plugin manager as the Cordis service remote.pluginManager, not as a member of the
  // scripted remote (whose generic namespaces answer {ok: false}).
  const remote = world.services.remote
  world.services.remote = new Proxy(remote, { get: (target, key, receiver) => (key === 'pluginManager' ? undefined : Reflect.get(target, key, receiver)) })
  listedNamespaces(world)
  childOutlets(world)
  world.targets = undefined
  world.answers = {}
  world.launch = undefined
  coreRoutes(world)
  if (core !== null) world.serve(CORE.namespace, core, { revision: FIXTURE.revision })
  if (hosted) world.serve(DSH.hostedNamespace, { targetUrl: FIXTURE.parentUrl })
  if (dshDefault !== null) world.serve(DSH.defaultModelNamespace, dshDefault, { base: dshDefault, user: dshDefault, revision: FIXTURE.revision })
  return world
}

/** Every rendered node's parent (string children skipped). */
function parentsOf(nodes) {
  const parents = new Map()
  for (const { node, parent } of walk(nodes)) parents.set(node, parent)
  return parents
}

/** Load the world's page and add the settings handles. */
export async function loadSettings(t, world) {
  const page = await loadPage(t, world)
  const all = () => page.all()
  const one = (nodes, what) => {
    if (nodes.length !== 1) throw new Error('expected one ' + what + ', found ' + nodes.length)
    return nodes[0]
  }
  const handle = Object.assign(page, {
    /** Plugins → fishball-core (the bundle's configuration entry, view page). */
    openPlugin: () => page.openConfig(CORE.bundle, DSH.view.page),
    /** Settings → Fishball: the navigation entry DSH's Settings window lists, rendered with its close. */
    async openWindow() {
      const label = (entry) => (typeof entry.options.label === 'function' ? entry.options.label() : entry.options.label)
      const entry = one(world.entries(DSH.settingsSection).filter((e) => label(e) === DSH.settingsLabel), 'Settings entry ' + DSH.settingsLabel)
      world.closed = 0
      await page.mount(DSH.settingsSection, () => world.renderEntry(entry, { close: () => { world.closed += 1 } }))
    },
    coreValue: () => world.valueOf(CORE.namespace),
    /** DSH's default-model namespace value now (what the model/effort control read or wrote). */
    defaultModel: () => world.valueOf(DSH.defaultModelNamespace),
    tabs: () => page.byAttr(MARK.tab, undefined, all()),
    tab: (id) => one(page.byAttr(MARK.tab, id, all()), 'tab ' + id),
    async selectTab(id) { await page.press(handle.tab(id)) },
    activeTab: () => handle.tabs().filter((tab) => tab.props['aria-selected'] === true).map((tab) => tab.props[MARK.tab]),
    panel: () => one(page.byAttr(MARK.section, undefined, all()), 'section'),
    card: (k) => one(page.byAttr(MARK.card, k, all()), 'card ' + k),
    cards: (k) => page.byAttr(MARK.card, k, all()),
    within: (node, predicate) => findAll([node], predicate),
    /** The input a row's label names (label htmlFor → input id), inside node. */
    field(node, label) {
      const target = one(findAll([node], (n) => n.tag === 'label' && textOf(n) === label), 'label ' + label).props.htmlFor
      return one(findAll(all(), (n) => n.tag === 'input' && n.props.id === target), 'input of ' + label)
    },
    /** Whether node is shown: neither it nor an ancestor is hidden by aria-hidden (the kit's collapses). */
    shown(node) {
      const parents = parentsOf(all())
      if (!node || !parents.has(node)) return false
      for (let at = node; at; at = parents.get(at)) if (at.props['aria-hidden'] === true || at.props['aria-hidden'] === 'true') return false
      return true
    },
    /** The ✓ Saved tag shown in node (an announced status holding the word). */
    saved: (node) => findAll([node], (n) => n.props.role === 'status' && textOf(n).includes('✓')).some((n) => handle.shown(n)),
    /** The kit's dirty dot in a tab or a card. */
    dotted: (node) => findAll([node], (n) => String(n.props.className ?? '').split(' ').includes(MARK.dot)).length > 0,
    /** A shown element of node carrying mark, or undefined. */
    control: (node, mark) => findAll([node], (n) => n.props[mark] !== undefined && n.props[mark] !== false).find((n) => handle.shown(n)),
    /** The phrases shown under fields (role=alert with text) in node. */
    phrases: (node) => page.alerts([node]).map((n) => textOf(n).trim()),
    /** The ids of the page elements that received focus (the kit focuses the first invalid field on Save). */
    focused: () => world.dom.hosted().filter((element) => element.focused).map((element) => element.getAttribute('id')),
    async type(input, value) { await page.edit(input, value) },
    /** Every settings write, as {ns, ops}. */
    writes: () => world.mutations.map(({ ns, ops }) => ({ ns, ops })),
    /** The POST bodies one of core's routes received. */
    posts: (rel) => world.fetches.filter((f) => f.method === ROUTE.post && f.path === new URL(rel, FIXTURE.base).pathname).map((f) => f.json()),
    /** Harness wait: until predicate() holds after settling. */
    async until(predicate) { return until(async () => { await settle(); return predicate() }, HARNESS.waitMs, HARNESS.pollMs) },
  })
  return handle
}

/** A loaded page with the plugin page entry opened on tab (none: the first tab). */
export async function settingsPage(t, options = {}, tab) {
  const page = await loadSettings(t, settingsWorld(options))
  await page.openPlugin()
  if (tab) await page.selectTab(tab)
  return page
}

/** A set op and an unset op on a nested path. */
export const set = (path, value) => ({ op: DSH.op.set, path: [...path], value })
export const unset = (path) => ({ op: DSH.op.unset, path: [...path] })
