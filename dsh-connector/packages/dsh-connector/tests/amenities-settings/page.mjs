/**
 * A scripted Plugins page for the Adapter + Watchdog settings part (client.amenities.js). No browser,
 * no React: the browser sandbox runs the part's chunk (or the connector's client.js, which requests
 * it); the React shim, `pageServices` (slots, locale) and DSH's own form primitives (primitives.mjs)
 * render it; the SDK's cordis Context applies the plugin with its declared `inject`. Scripted from
 * DSH's dsh-client-ui-settings contracts: `configForms` (describe() mirror, get(ns) ConfigForm,
 * whileServed as DSH implements it) and `settingsSchema` (rehydrate = new Schema(json), validate).
 * The Host is a model per namespace whose view (schema, value, base, user) is what DSH's own
 * dsh-settings serves for the member's real Config; a mutate checks the expected revision, applies
 * the ops to the user layer, re-validates with the Config, bumps the revision and re-serves.
 *
 * LIMIT: not React's reconciler and not a DOM; interactions call the rendered elements' handlers.
 */
import assert from 'node:assert/strict'
import fs from 'node:fs'
import path from 'node:path'
import { pathToFileURL } from 'node:url'
import { createBrowserSandbox } from 'dsh-connector-test-helpers/page/browser-sandbox'
import { byAttr, createReactShim, findAll, textOf } from 'dsh-connector-test-helpers/page/react-shim'
import { servedNamespace } from 'dsh-connector-test-helpers/dsh/settings-schema'
import { BOOT } from 'dsh-connector-test-helpers/page/boot'
import { FIBER, pageServices } from 'dsh-connector-test-helpers/page/services'
import { importInstance } from 'dsh-connector-test-helpers/sdk'
import { INSTANCE } from 'dsh-connector-test-helpers/legacy'
import { primitivesModule } from './primitives.mjs'
import { AMENITIES, CATALOG, OWNERS, PAGE, VIA } from './constants.mjs'

const settle = async () => { for (let i = 0; i < PAGE.settleRounds; i++) await new Promise((resolve) => setImmediate(resolve)) }
const sdkUrl = (sdk, ...parts) => pathToFileURL(path.join(PAGE.versionsDir, sdk, 'node_modules', ...parts)).href

/** A member row's real Config, bound to `sdk`. */
async function memberConfig(sdk, row) {
  const mod = await importInstance(sdk, path.relative(INSTANCE.dir, row.configModule))
  assert.ok(mod.Config, row.configModule + ' exports no Config')
  return mod.Config
}

/** The top-level fields of a serialized schema, in order: [{name, node}] (refs resolved). */
export function servedFields(json) {
  const root = json.refs[json.uid]
  const resolve = (uid) => { const node = structuredClone(json.refs[uid]); if (node.inner !== undefined) node.inner = resolve(node.inner); if (node.dict) node.dict = Object.fromEntries(Object.entries(node.dict).map(([k, v]) => [k, resolve(v)])); return node }
  return Object.entries(root.dict).map(([name, uid]) => ({ name, node: resolve(uid) }))
}

/** A copy of `user` with each `{op, path, value}` applied (set / unset at a path). */
function applied(user, ops) {
  const next = structuredClone(user)
  for (const op of ops) {
    const parent = op.path.slice(0, -1).reduce((node, key) => (node[key] ??= {}), next)
    if (op.op === PAGE.op.set) parent[op.path.at(-1)] = structuredClone(op.value)
    else delete parent[op.path.at(-1)]
  }
  return next
}

/** Runs one client file in the sandbox and returns the one ModuleLoader registration it made. */
function runClient(sandbox, file) {
  assert.ok(fs.existsSync(file), file + ' does not exist')
  const before = sandbox.registrations.length
  sandbox.run(fs.readFileSync(file, 'utf8'), file)
  const made = sandbox.registrations.slice(before)
  assert.equal(made.length, 1, path.basename(file) + ': __ModuleLoader__.load calls: ' + made.length)
  return made[0]
}

/**
 * The plugin the page applies, by `via`: the chunk's `amenitiesPart(owner.bundleId)` (VIA.part), or
 * the connector's client.js, which starts the part itself (VIA.entry). `definition` is the
 * registration the page loaded first.
 */
function loadPlugin(sandbox, require, via, owner) {
  if (via === VIA.entry) {
    const definition = runClient(sandbox, AMENITIES.entry)
    return { definition, plugin: definition.factory(require) }
  }
  const definition = runClient(sandbox, AMENITIES.chunk)
  const exports = definition.factory(require)
  assert.equal(typeof exports?.[AMENITIES.exportName], 'function', AMENITIES.chunkName + ' exports no ' + AMENITIES.exportName)
  return { definition, exports, plugin: exports[AMENITIES.exportName](owner.bundleId) }
}

/**
 * Opens the page.
 * @param options.sdk - the SDK whose cordis applies the client plugin and whose dsh-settings serves.
 * @param options.owner - OWNERS row: the bundleId the part is started with (VIA.entry: the connector).
 * @param options.via - VIA.part (the chunk's export) or VIA.entry (the connector's client.js).
 * @param options.lang - 'en' or 'zh'.
 * @param options.served - the namespaces the Host serves at the start (default: every configurable row).
 * @param options.users - the starting user layer per namespace.
 * @param options.inherited - the composition layer DSH resolves each namespace's user layer over.
 * @param options.extend - per namespace, `(Schema, Config) => Config` replacing the served Config.
 */
export async function openAmenitiesPage(t, {
  sdk,
  owner = OWNERS.connector,
  via = VIA.part,
  lang = PAGE.lang.en,
  served = AMENITIES.rows.map((r) => r.id),
  users = {},
  inherited = {},
  extend = {},
  remoteSession = { modelCatalog: async () => ({ ok: true, value: CATALOG.default }) },
} = {}) {
  assert.ok(via === VIA.part || owner === OWNERS.connector, 'fixture: only the connector\'s client.js starts the part')
  const Schema = (await import(sdkUrl(sdk, '@deepseek-ai', 'schemastery', 'lib', 'index.mjs'))).default
  const { Context } = await import(sdkUrl(sdk, '@deepseek-ai', 'cordis', 'lib', 'index.js'))

  // ------------------------------------------------------------------ the Host model
  const hosts = new Map()
  async function hostOf(id) {
    if (hosts.has(id)) return hosts.get(id)
    const row = AMENITIES.rows.find((r) => r.id === id)
    let Config = row ? await memberConfig(sdk, row) : Schema.object({ [PAGE.otherField]: Schema.string().volatile() })
    if (extend[id]) Config = extend[id](Schema, Config)
    const host = { id, Config, user: structuredClone(users[id] ?? {}), revision: PAGE.firstRevision, status: undefined, refuse: 0, view: undefined, mutations: [] }
    host.reserve = async () => { host.view = await servedNamespace(sdk, { id, Config, raw: host.user, inherited: inherited[id] }) }
    await host.reserve()
    assert.ok(host.view, 'DSH serves no namespace for ' + id)
    hosts.set(id, host)
    return host
  }
  const servedSet = new Set()
  let writable = true
  let mirrorSnapshot
  const mirrorListeners = new Set()
  const formListeners = new Map()
  const snapshots = new Map()
  const shim = createReactShim({ stale() {} })
  function publish() {
    mirrorSnapshot = {
      status: 'ready', error: null,
      view: { writable, hasDocument: true, namespaces: [...servedSet].map((id) => ({ ...hosts.get(id).view, revision: hosts.get(id).revision })) },
    }
    snapshots.clear()
    for (const l of [...mirrorListeners]) l()
    for (const set of formListeners.values()) for (const l of [...set]) l()
    shim.rerender()
  }
  function formSnapshot(id) {
    if (!snapshots.has(id)) {
      const host = hosts.get(id)
      const view = servedSet.has(id) ? host?.view : undefined
      const status = host?.status ?? (view ? PAGE.status.ready : PAGE.status.unavailable)
      snapshots.set(id, Object.freeze({ status, value: view?.value, base: view?.base, user: view?.user, revision: host?.revision, writable }))
    }
    return snapshots.get(id)
  }
  async function mutate(id, ops, expected) {
    const host = hosts.get(id)
    const plain = JSON.parse(JSON.stringify(ops))
    host.mutations.push({ ops: plain, expected, liveRevision: host.revision })
    if (host.refuse > 0) { host.refuse -= 1; return false }
    if (!writable || !servedSet.has(id)) return false
    if (expected !== undefined && expected !== host.revision) return false
    const next = applied(host.user, plain)
    try { host.Config(next) } catch { return false }
    await commit(host, next)
    return true
  }
  /** Stores a new user layer, re-serves it at the next revision and publishes. */
  async function commit(host, user) {
    host.user = user
    await host.reserve()
    host.revision += 1
    publish()
  }
  const forms = new Map()
  const configForms = {
    describe: () => ({
      getSnapshot: () => mirrorSnapshot,
      subscribe: (fn) => { mirrorListeners.add(fn); return () => mirrorListeners.delete(fn) },
      ensure: async () => {},
      acceptView() {},
    }),
    get(id) {
      if (!forms.has(id)) {
        forms.set(id, {
          getSnapshot: () => formSnapshot(id),
          subscribe: (fn) => { const set = formListeners.get(id) ?? formListeners.set(id, new Set()).get(id); set.add(fn); return () => set.delete(fn) },
          mutate: (ops, expected) => mutate(id, ops, expected),
          set: (field, value) => mutate(id, [{ op: PAGE.op.set, path: [field], value }]),
          unset: (field) => mutate(id, [{ op: PAGE.op.unset, path: [field] }]),
        })
      }
      return forms.get(id)
    },
    // DSH's own whileServed (dsh-client-ui-settings config-form.ts), over this mirror.
    whileServed(namespaces, register) {
      let off
      const sync = () => {
        const now = new Set(mirrorSnapshot.view?.namespaces.map((v) => v.ns) ?? [])
        const watched = namespaces.some((ns) => now.has(ns))
        if (watched && off === undefined) off = register(now)
        else if (!watched && off !== undefined) { off(); off = undefined }
      }
      mirrorListeners.add(sync)
      sync()
      return () => { mirrorListeners.delete(sync); off?.(); off = undefined }
    },
  }
  const settingsSchema = {
    rehydrate: (json) => new Schema(json),
    validate(schema, draft) { try { schema(draft); return undefined } catch (error) { return error instanceof Error ? error.message : String(error) } },
  }
  for (const id of served) { await hostOf(id); servedSet.add(id) }
  publish()

  // ------------------------------------------------------------------ the page
  const errors = []
  const pageConsole = { ...console, error: (...a) => errors.push(a.map(String).join(' ')), warn: () => {}, log: () => {}, info: () => {}, debug: () => {} }
  const sandbox = createBrowserSandbox({ lang, baseURI: PAGE.baseURI, fetch: async () => new Response('', { status: 404 }), console: pageConsole })
  const { React } = shim
  const modules = { [PAGE.require.react]: React, [PAGE.require.primitives]: primitivesModule(React, PAGE.versionsDir) }
  const required = []
  const require = (spec) => {
    required.push(spec)
    if (!(spec in modules)) throw new Error('the client required ' + JSON.stringify(spec))
    return modules[spec]
  }
  const chunks = new Map()
  require.async = (spec) => {
    if (!chunks.has(spec)) chunks.set(spec, Promise.resolve().then(() => {
      const local = spec.startsWith('./') && spec.slice(2)
      assert.ok(local && BOOT.clientFile.test(local), 'expected a package-local client chunk: ' + spec)
      const chunk = runClient(sandbox, path.join(path.dirname(AMENITIES.entry), local))
      assert.deepEqual([chunk.id, chunk.chunk], [AMENITIES.loaderId, local], 'the chunk registers under the connector\'s id and its own name')
      return chunk.factory(require)
    }))
    return chunks.get(spec)
  }
  const { definition, exports, plugin } = loadPlugin(sandbox, require, via, owner)
  const services = pageServices(shim, lang)
  const registrations = []
  const slots = {
    ...services.slots,
    register(options, Component) {
      const record = { options, Component, disposed: false }
      registrations.push(record)
      const dispose = services.slots.register(options, Component)
      return () => { record.disposed = true; dispose() }
    },
  }
  const dictionaries = new Map()
  const locale = { ...services.locale, register(ns, dicts) { dictionaries.set(ns, dicts); return services.locale.register(ns, dicts) } }
  const root = new Context()
  root.provide('slots', slots)
  root.provide('locale', locale)
  root.provide('configForms', configForms)
  root.provide('settingsSchema', settingsSchema)
  if (remoteSession) root.provide('remote.session', remoteSession)
  const activeFibers = new Set()
  root.on('internal/status', (fiber) => {
    if (fiber.state === FIBER.active) activeFibers.add(fiber)
    if (fiber.state === FIBER.failed) errors.push('client fiber failed: ' + fiber.name)
  })
  const fiber = root.plugin(plugin.default ?? plugin)
  await settle()
  await Promise.all(chunks.values())
  await settle()
  // A split client declares the editor's service dependencies on its child fiber, not its loader.
  const injected = [...activeFibers].flatMap(({ inject }) => Object.keys(inject))

  let mounted = 0
  t.after(async () => {
    for (const key of shim.roots()) shim.unmountRoot(key)
    sandbox.clearTimers()
    await fiber.dispose?.()
  })
  const live = () => registrations.filter((r) => !r.disposed)
  const page = {
    owner, definition, exports, plugin, injected, required, errors, fiber, settle, dictionaries,
    /** The chunks the page requested (require.async specifiers). */
    chunks: () => [...chunks.keys()],
    host: (id) => hosts.get(id),
    /** This owner's Plugins row key of a member row. */
    rowKey: (rowId) => PAGE.rowKey(owner.bundleId, rowId),
    /** The owner's dictionary for `language` (undefined when the part registered none). */
    dictionary: (language = lang) => dictionaries.get(owner.locale)?.[language],
    /** The text the owner's dictionary gives `key` in `language` (undefined when absent). */
    text: (key, language = lang) => page.dictionary(language)?.[key],
    entries: (slot) => live().filter((r) => r.options.name === slot),
    /** A live entry of `slot` by its key (Plugins slots) or its id (the Fishball settings editor). */
    entry: (slot, key) => live().find((r) => r.options.name === slot && (r.options.key ?? r.options.id) === key),
    /** The Host starts or stops serving a namespace. */
    async serve(id, on = true) { if (on) { await hostOf(id); servedSet.add(id) } else servedSet.delete(id); publish(); await settle() },
    async setWritable(value) { writable = value; publish(); await settle() },
    async setStatus(id, status) { hosts.get(id).status = status; publish(); await settle() },
    /** Another editor (another tab) saves `ops` at the live revision. */
    async external(id, ops) { await commit(hosts.get(id), applied(hosts.get(id).user, ops)); await settle() },
    refuseNext(id) { hosts.get(id).refuse += 1 },
    /** Renders an entry in a new root, as the Plugins page opens it. */
    async open(slot, key, view = PAGE.view.page) {
      const entry = page.entry(slot, key)
      assert.ok(entry, `no live ${slot} entry with key ${key}; live: ${JSON.stringify(live().map((r) => [r.options.name, r.options.key ?? r.options.id]))}`)
      const id = 'root-' + ++mounted
      shim.mount(id, () => React.createElement(entry.Component, { view }))
      await settle()
      return viewOf(() => shim.treeOf(id), () => shim.unmountRoot(id))
    },
  }
  return page
}

/** The kinds of top-level control, by the data attribute that marks each. */
const CONTROL_KINDS = Object.freeze([['model', PAGE.attr.model], ['setting', PAGE.attr.setting], ['list', PAGE.attr.list]])

/** Queries over one rendered root. */
function viewOf(tree, close) {
  const tagged = (tag) => (node) => findAll(node ? [node] : tree(), (n) => n.tag === tag)
  const role = (name) => () => findAll(tree(), (n) => n.props.role === name)
  const first = (attr) => (name) => byAttr(tree(), attr, name)[0]
  const v = {
    tree, close,
    text: () => textOf({ children: tree() }),
    /** The top-level controls in tree order: [{kind: 'model'|'setting'|'list', name}]. */
    controls: () => findAll(tree(), () => true).flatMap((n) => CONTROL_KINDS.filter(([, attr]) => n.props[attr] !== undefined).map(([kind, attr]) => ({ kind, name: n.props[attr] }))),
    model: first(PAGE.attr.model),
    select: first(PAGE.attr.modelSelect),
    setting: first(PAGE.attr.setting),
    list: first(PAGE.attr.list),
    selects: tagged('select'),
    options: tagged('option'),
    inputs: tagged('input'),
    buttons: tagged('button'),
    /** Buttons whose text is `label`, outside every list section unless `within` is given. */
    button(label, within) {
      const lists = byAttr(tree(), PAGE.attr.list)
      const inList = (b) => lists.some((l) => findAll([l], (n) => n === b).length > 0)
      return v.buttons(within).filter((b) => textOf(b).trim() === label && (within !== undefined || !inList(b)))
    },
    items: (name) => byAttr([v.list(name)], PAGE.attr.item),
    alerts: role('alert'),
    statuses: role('status'),
  }
  return v
}

/** A user's input into a text control (its onChange with the new value). */
export function type(node, value) {
  assert.ok(node, 'no control to type into')
  const event = { target: { value }, currentTarget: { value }, preventDefault() {}, stopPropagation() {} }
  ;(node.props.onChange ?? node.props.onInput)?.(event)
}
export function click(node) {
  assert.ok(node, 'no control to click')
  // A browser fires no click on a disabled button.
  if (node.props.disabled === true) return
  node.props.onClick?.({ preventDefault() {}, stopPropagation() {}, currentTarget: node, target: node })
}
export { textOf }
