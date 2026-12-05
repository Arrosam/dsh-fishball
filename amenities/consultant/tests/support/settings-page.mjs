/**
 * The consultant's settings page (client.js) run unread in node:vm over fishball-test-helpers' React
 * shim, with fakes of the three host faces it reads: the row's config form (DSH's ConfigForm contract:
 * snapshot {status, value, writable}, set/unset answering whether the Host accepted the write), the
 * model catalog (remote.session.modelCatalog) and a locale whose t() answers the key followed by its
 * values, so a case asserts which message is shown without depending on copy.
 */
import fs from 'node:fs'
import path from 'node:path'
import vm from 'node:vm'
import { createReactShim, deferred, findAll, snapshotStore, textOf } from 'fishball-test-helpers/react-shim'
import { settle } from 'fishball-test-helpers/wait'

const CLIENT = path.resolve(import.meta.dirname, '..', '..', 'client.js')
export const PAGE = Object.freeze({ row: 'fishball-consultant', field: 'model', session: 'remote.session', react: 'react', root: 'page', status: 'status', alert: 'alert' })
export const FORM = Object.freeze({ loading: 'loading', ready: 'ready', unavailable: 'unavailable' })

/** The ModuleLoader definition client.js registers. */
export function clientModule() {
  let definition
  vm.runInNewContext(fs.readFileSync(CLIENT, 'utf8'), { window: { __ModuleLoader__: { load: (d) => { definition = d } } } })
  return definition
}

const t = (key, values) => [key, ...Object.values(values ?? {})].join(' ')
export const encode = (provider, model) => JSON.stringify([provider, model])

/**
 * One mounted page. form: the initial snapshot; answer: what set/unset resolve to (or a function
 * throwing); settings: the namespace editor variant. The catalog stays pending until resolveCatalog/
 * failCatalog. Every write is recorded in writes as ['set', field, value] or ['unset', field].
 */
export function openPage({ form = { status: FORM.ready, value: {}, writable: true }, answer = true, settings = false } = {}) {
  const shim = createReactShim()
  const { ConsultantConfig } = clientModule().factory((name) => name === PAGE.react ? shim.React : undefined)
  const store = snapshotStore(form)
  const writes = []
  const respond = async () => (typeof answer === 'function' ? answer() : answer)
  const configForm = {
    getSnapshot: store.getSnapshot, subscribe: store.subscribe,
    // Cloned into this realm: values built inside the vm page have that realm's Object prototype.
    set: (field, value) => { writes.push(['set', field, structuredClone(value)]); return respond() },
    unset: (field) => { writes.push(['unset', field]); return respond() },
  }
  const catalog = deferred()
  const locale = { subscribe: () => () => {}, getSnapshot: () => 'en', bind: () => t }
  const ctx = { locale, configForms: { get: () => configForm }, get: (name) => (name === PAGE.session ? { modelCatalog: () => catalog.promise } : undefined) }
  shim.mount(PAGE.root, () => shim.React.createElement(ConsultantConfig, { ctx, settings }))
  const tree = () => shim.tree()
  const selects = () => findAll(tree(), (n) => n.tag === 'select')
  const page = {
    writes, store,
    async resolveCatalog(value) { catalog.resolve({ ok: true, value }); await settle() },
    async failCatalog() { catalog.reject(new Error('catalog')); await settle() },
    async setForm(next) { store.set({ ...store.getSnapshot(), ...next }); await settle() },
    selects,
    /** [value, text, disabled] of every option of one select. */
    options: (select) => findAll(select.children, (n) => n.tag === 'option').map((o) => [o.props.value, textOf(o), Boolean(o.props.disabled)]),
    roles: (role) => findAll(tree(), (n) => n.props.role === role).map(textOf),
    text: () => tree().map(textOf).join(' '),
    async pick(select, value) { select.props.onChange({ target: { value } }); await settle() },
  }
  return page
}
