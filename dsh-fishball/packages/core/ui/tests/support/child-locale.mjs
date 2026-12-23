/**
 * fishball-page as a child document of the main DSH: DSH's real LocaleRuntime over a scripted `locale` form (`settings`), in a
 * browser tab whose address and session history outlive the document (`browserTab`), so a case can refresh it.
 */
import assert from 'node:assert/strict'
import fs from 'node:fs'
import path from 'node:path'
import { EventEmitter } from 'node:events'
import { dshPackageDir } from 'fishball-test-helpers/dsh'
import { until } from 'fishball-test-helpers/wait'
import { NAV_PAGE, navPage } from './nav-page.mjs'
import { NAV } from '../package/polish-constants.mjs'

const SDK_LOCALE = Object.freeze({ id: '@deepseek-ai/dsh-client-locale', name: 'dsh-client-locale', file: 'lib/client.js' })
const BUDGET_MS = 2000
export const [en, zh] = NAV_PAGE.langs

/** A native write may be requested before the first read. This schedule delivers the first
 * read late, before pending write acknowledgements; neither the read nor a write is a UI oracle. */
export function settings(saved, loading) {
  const changes = new EventEmitter()
  const writes = []
  let release
  const writeAck = new Promise((resolve) => { release = resolve })
  let snapshot = { status: 'loading', writable: false }
  function publish(preference) {
    const value = { preference }
    snapshot = { status: 'ready', value, user: value, base: {}, revision: (snapshot.revision ?? 0) + 1, writable: true }
    changes.emit('change')
  }
  function loaded() { publish(saved); release() }
  if (!loading) loaded()
  return {
    loaded, writes,
    /** The document that read this setting is gone; what it had asked to write still arrives. */
    closed: () => changes.removeAllListeners(),
    form: {
      getSnapshot: () => snapshot,
      subscribe(fn) { changes.on('change', fn); return () => changes.off('change', fn) },
      async set(field, value) { assert.equal(field, 'preference'); writes.push(value); await writeAck; publish(value); return true },
    },
  }
}

/** One child document of `tab` (its address and history, `browserTab`) over the saved setting `pref`; `languages`: the browser's own, when given. */
export async function openChild(t, tab, pref, languages) {
  let locale
  const logged = []
  const page = await navPage(t, { lang: en, prepare(page, ctx) {
    const { sandbox, window } = page
    const parent = { postMessage() {} }
    const { location, history } = tab
    Object.defineProperty(page.document, 'location', { get: () => location })
    Object.defineProperty(page.document, 'baseURI', { get: () => tab.base })
    page.sandbox.console = new Proxy(console, { get: (own, level) => (typeof own[level] === 'function' ? (...args) => { logged.push(args.map(String).join(' ')) } : own[level]) })
    for (const target of [sandbox, window]) Object.assign(target, { self: window, parent, top: parent, location, history })
    tab.hashChanged = () => page.dispatchWindow('hashchange')

    const events = new EventEmitter()
    ctx.on = (event, fn) => { events.on(event, fn); return () => events.off(event, fn) }
    ctx.emit = events.emit.bind(events)
    ctx.configForms = { get: (ns) => ns === 'locale' ? pref.form : undefined }
    const file = path.join(dshPackageDir(SDK_LOCALE.name), SDK_LOCALE.file)
    page.run(fs.readFileSync(file, 'utf8'), file)
    // LocaleRuntime itself does not need the Language settings row's rendering modules.
    const { LocaleRuntime } = page.registrations.find((r) => r.id === SDK_LOCALE.id).factory(() => ({}))
    locale = ctx.locale = new LocaleRuntime(ctx, pref.form, languages && { languages })
    // The SDK's locale plugin keeps the rendered document's language in sync with its runtime.
    const sync = () => { page.document.documentElement.lang = locale.getLocale().active }
    ctx.effect(() => locale.subscribe(sync)); sync()
  } })
  const label = () => page.nodes().find((n) => n.tag === 'button' && n.props.className?.split(' ').includes(NAV.launcherClass))?.props['aria-label']
  async function displays(lang) {
    const expected = NAV.labels[lang].settings
    assert.ok(await until(() => locale.getLocale().active === lang && label() === expected, BUDGET_MS),
      `expected child ${lang}/${expected}; got ${locale.getLocale().active}/${label()}`)
    assert.deepEqual(page.log.errors, [])
  }
  /** The owner refreshes: this document goes, a new one opens at the address as it is now, over the same saved setting. */
  async function refresh() { await page.unmount(); pref.closed(); return openChild(t, tab, pref, languages) }
  return { displays, locale, logged, settle: page.settle, replace: page.replace, unmount: page.unmount, refresh }
}

/**
 * A tab at `href`, as a browser keeps one: `location` (WHATWG URL) and `history`, whose relative URLs resolve against the document's
 * base as in a browser, not against the address. `entries` counts the history entries; a write to `location` adds one, or loads. One
 * that changes the fragment alone tells the open document (`hashChanged`), as opening a link in the tab that shows its page does.
 */
export function browserTab(href, state = null) {
  let url = new URL(href)
  const base = new URL('/', url).href
  const tab = { base, entries: 1, loads: 0, href: () => url.href, state: () => state }
  function go(next, adds) {
    const to = new URL(next, base)
    const [was, now] = [url, to].map((at) => at.href.split('#')[0])
    if (to.href === url.href) return
    url = to
    state = null
    if (adds) tab.entries += 1
    if (was !== now) tab.loads += 1
    else tab.hashChanged?.()
  }
  const parts = Object.fromEntries(['origin', 'protocol', 'host', 'hostname', 'port'].map((part) => [part, { get: () => url[part], enumerable: true }]))
  const written = Object.fromEntries(['pathname', 'search', 'hash'].map((part) => [part, { get: () => url[part], set(value) { const next = new URL(url); next[part] = value; go(next, true) }, enumerable: true }]))
  tab.location = Object.defineProperties({ assign: (next) => go(next, true), replace: (next) => go(next, false), toString: () => url.href }, { ...parts, ...written, href: { get: () => url.href, set: (next) => go(next, true), enumerable: true } })
  const put = (adds) => (data, _title, next) => { state = structuredClone(data); if (next !== undefined && next !== null) url = new URL(next, base); if (adds) tab.entries += 1 }
  tab.history = { get state() { return state }, get length() { return tab.entries }, replaceState: put(false), pushState: put(true) }
  return tab
}
/** The main DSH's frame opened at `#view=chat&lang=<lang>`. */
export const framedTab = (lang) => browserTab(NAV_PAGE.baseURI + '#' + new URLSearchParams({ view: 'chat', lang }))
