/**
 * The page services a scripted DSH page provides to client plugins, as DSH's renderer and locale
 * client expose them: `slots` (register / inject / entries, listed by slot `name`) and `locale`
 * (register / bind / getSnapshot / getLocale / subscribe / resolveText), with `setLang` to switch
 * the page language. Re-renders go through the React shim's `rerender`.
 *
 * Translation is DSH's rule: the active language, then `en`, then the key itself; a key is an own
 * property of the dictionary or a dotted path into it; a non-text value answers the key; `{name}` is
 * replaced from `params` when present.
 *
 * Variation is by subclass (override and call super): where the active language lives (`state`, any
 * object with `lang`), what a language switch also does (`setLang`), what `getLocale` lists
 * (`localeInfo`), what a locale registration records (`registerLocale`). A page that offers more
 * services (e.g. `layout`) adds its own next to these.
 */
import { effectDisposer, idempotent } from './dispose.mjs'

export const LOCALE = Object.freeze({ fallback: 'en', placeholder: /\{(\w+)\}/g, pathSeparator: '.' })

export class PageServices {
  /**
   * @param shim - a createReactShim() instance (./react-shim).
   * @param state - holds the active language as `state.lang` (read and written here).
   */
  constructor(shim, state) {
    this.shim = shim
    this.state = state
    this.revision = 0
    /** Slot entries by slot name: `{options, Component}[]`. */
    this.entries = new Map()
    this.dictionaries = new Map()
    this.listeners = new Set()
    this.slots = {
      register: (options, Component) => this.registerEntry(options, Component),
      // The slot is always declared here, so the injection runs once and its effect is disposed with it
      // (a disposer or, from a generator callback, an iterable of disposers; disposed once).
      inject: (_name, callback) => effectDisposer(callback()),
      entries: (name) => [...(this.entries.get(name) ?? [])],
      entriesOfSlot: (name) => [...(this.entries.get(name) ?? [])],
      subscribe: () => () => {},
      getVersion: () => 0,
    }
    this.locale = {
      register: (ns, dicts) => this.registerLocale(ns, dicts),
      bind: (ns) => (key, params) => this.translate(ns, key, params),
      getSnapshot: () => this.localeSnapshot(),
      getLocale: () => this.localeInfo(),
      subscribe: (fn) => { this.listeners.add(fn); return () => this.listeners.delete(fn) },
      resolveText: (text) => (typeof text === 'string' ? text : text?.[this.state.lang] ?? text?.[LOCALE.fallback]),
    }
  }

  rerender() { this.shim.rerender() }

  /** List one slot entry; its disposer removes it once. */
  registerEntry(options, Component) {
    const list = this.entries.get(options.name) ?? []
    this.entries.set(options.name, list)
    const entry = { options, Component }
    list.push(entry)
    this.rerender()
    return idempotent(() => { const at = list.indexOf(entry); if (at >= 0) list.splice(at, 1); this.rerender() })
  }

  /** Register one namespace's dictionaries (`{[lang]: {key: text}}`); the disposer removes them once, unless replaced since. */
  registerLocale(ns, dicts) {
    this.dictionaries.set(ns, dicts)
    this.rerender()
    return idempotent(() => { if (this.dictionaries.get(ns) === dicts) this.dictionaries.delete(ns) })
  }

  /** A dictionary's value for `key`: an own property, else a dotted path. */
  lookup(dict, key) {
    if (dict && Object.hasOwn(dict, key)) return dict[key]
    return key.split(LOCALE.pathSeparator).reduce((value, part) => (value && typeof value === 'object' ? value[part] : undefined), dict)
  }

  translate(ns, key, params) {
    const dicts = this.dictionaries.get(ns)
    const template = this.lookup(dicts?.[this.state.lang], key) ?? this.lookup(dicts?.[LOCALE.fallback], key) ?? key
    if (typeof template !== 'string') return key
    return params ? template.replace(LOCALE.placeholder, (m, name) => (name in params ? String(params[name]) : m)) : template
  }

  localeSnapshot() { return { active: this.state.lang, revision: this.revision } }
  localeInfo() { return this.localeSnapshot() }

  /** Switch the page language: nothing when it is already active. */
  setLang(next) {
    if (next === this.state.lang) return
    this.changeLang(next)
  }

  /** The language changes: a new snapshot revision, subscribers told, one re-render. */
  changeLang(next) {
    this.state.lang = next
    this.revision += 1
    for (const notify of [...this.listeners]) notify()
    this.rerender()
  }
}

/**
 * The plain page services: `{slots, locale, entries, setLang}` over one PageServices.
 * @param shim - a createReactShim() instance (./react-shim).
 * @param lang - the page language.
 */
export function pageServices(shim, lang) {
  const services = new PageServices(shim, { lang })
  return { slots: services.slots, locale: services.locale, entries: services.entries, setLang: (next) => services.setLang(next) }
}
