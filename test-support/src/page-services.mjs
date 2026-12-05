/**
 * The page services a scripted DSH page provides to client plugins, as DSH's renderer and locale
 * client expose them: `slots` (register / inject / entries, listed by slot `name`) and `locale`
 * (register / bind / getSnapshot / getLocale / subscribe / resolveText, and `setLang` to switch the
 * page language). Re-renders go through the React shim's `rerender`. A page that offers more
 * services (e.g. `layout`) spreads these and adds its own.
 *
 * Translation is DSH's rule: the active language, then `en`, then the key itself; `{name}` is
 * replaced from `params` when present.
 */

const LOCALE = Object.freeze({ fallback: 'en', placeholder: /\{(\w+)\}/g })

/**
 * @param shim - a createReactShim() instance (./react-shim).
 * @param lang - the page language.
 * @returns {{ slots, locale, entries: Map<string, {options, Component}[]>, setLang(next) }}
 */
export function pageServices(shim, lang) {
  const entries = new Map()
  const bump = () => shim.rerender()
  const slots = {
    register(options, Component) {
      const list = entries.get(options.name) ?? []
      entries.set(options.name, list)
      const entry = { options, Component }
      list.push(entry)
      bump()
      return () => { const at = list.indexOf(entry); if (at >= 0) { list.splice(at, 1); bump() } }
    },
    // The slot is always declared here, so the injection runs once and its effect is disposed with it.
    // An effect is a disposer or, from a generator callback, an iterable of disposers.
    inject(_name, callback) {
      const effect = callback()
      const disposers = typeof effect === 'function' ? [effect] : effect && typeof effect[Symbol.iterator] === 'function' ? [...effect] : []
      return () => { for (const dispose of disposers.reverse()) if (typeof dispose === 'function') dispose() }
    },
    entries: (name) => [...(entries.get(name) ?? [])],
    entriesOfSlot: (name) => [...(entries.get(name) ?? [])],
    subscribe: () => () => {},
    getVersion: () => 0,
  }
  const dictionaries = new Map()
  const listeners = new Set()
  const translate = (ns, key, params) => {
    const dicts = dictionaries.get(ns)
    const template = dicts?.[lang]?.[key] ?? dicts?.[LOCALE.fallback]?.[key] ?? key
    return params && typeof template === 'string' ? template.replace(LOCALE.placeholder, (m, name) => (name in params ? String(params[name]) : m)) : template
  }
  let snapshot = { active: lang, revision: 0 }
  const setLang = (next) => {
    if (next === lang) return
    lang = next
    snapshot = { active: lang, revision: snapshot.revision + 1 }
    for (const notify of [...listeners]) notify()
    bump()
  }
  const locale = {
    register(ns, dicts) { dictionaries.set(ns, dicts); bump(); return () => { if (dictionaries.get(ns) === dicts) dictionaries.delete(ns) } },
    bind: (ns) => (key, params) => translate(ns, key, params),
    getSnapshot: () => snapshot,
    getLocale: () => snapshot,
    subscribe: (fn) => { listeners.add(fn); return () => listeners.delete(fn) },
    resolveText: (text) => (typeof text === 'string' ? text : text?.[lang] ?? text?.[LOCALE.fallback]),
  }
  return { slots, locale, entries, setLang }
}
