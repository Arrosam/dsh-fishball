/**
 * The transcript-facing DOM of the legacy page hosts (message-user-fold, message-user-ptc).
 * fishball-test-helpers/fake-dom reports attribute mutations only and keeps textContent as a plain
 * property; the reply fold needs childList records and text derived from children, so it stays local.
 */
// The shared browser sandbox intentionally has no DOM. Add just the transcript-facing DOM and
// batch mutations at a microtask checkpoint, including mutations made by the loaded page.
export function transcriptDom(browser, { lang, mainSlot, slotAttr }) {
  const observers = new Set()
  function record(mutation) {
    for (const observer of observers) {
      const { target, options } = observer
      if (target !== mutation.target && (!options.subtree || !target.contains(mutation.target))) continue
      if (!options[mutation.type] || (mutation.type === 'attributes' && options.attributeFilter
        && !options.attributeFilter.includes(mutation.attributeName))) continue
      const records = observer.records
      if (!records.length) queueMicrotask(() => { if (records.length) observer.callback(records.splice(0)) })
      records.push(mutation)
    }
  }
  class Element {
    nodeType = 1
    children = []
    parentElement = null
    constructor(tag, attrs = {}, text = '') { this.tag = tag; this.attrs = new Map(Object.entries(attrs)); this.text = text }
    get disabled() { return this.hasAttribute('disabled') }
    get textContent() { return this.text + this.children.map(node => node.textContent).join('') }
    getAttribute(name) { return this.attrs.get(name) ?? null }
    hasAttribute(name) { return this.attrs.has(name) }
    setAttribute(name, value) {
      this.attrs.set(name, String(value))
      record({ type: 'attributes', target: this, attributeName: name })
    }
    removeAttribute(name) {
      if (this.attrs.delete(name)) record({ type: 'attributes', target: this, attributeName: name })
    }
    toggleAttribute(name, on = !this.hasAttribute(name)) {
      if (on && !this.hasAttribute(name)) this.setAttribute(name, '')
      if (!on) this.removeAttribute(name)
      return on
    }
    contains(node) { return node === this || this.children.some(child => child.contains(node)) }
    matches(selectors) {
      return selectors.split(',').some(selector => {
        const part = selector.trim()
        const tag = part.match(/^[\w-]+/)?.[0]
        if (tag && tag !== this.tag) return false
        return [...part.matchAll(/\[([\w-]+)(?:="([^"]*)")?\]/g)].every(([, name, value]) =>
          value === undefined ? this.hasAttribute(name) : this.getAttribute(name) === value)
      })
    }
    querySelectorAll(selector) {
      return this.children.flatMap(child => [...child.matches(selector) ? [child] : [], ...child.querySelectorAll(selector)])
    }
    querySelector(selector) { return this.querySelectorAll(selector)[0] ?? null }
    insertBefore(node, before = null) {
      node.remove()
      this.children.splice(before === null ? this.children.length : this.children.indexOf(before), 0, node)
      node.parentElement = this
      record({ type: 'childList', target: this, addedNodes: [node], removedNodes: [] })
      return node
    }
    append(...nodes) { for (const node of nodes) this.insertBefore(node) }
    remove() {
      const parent = this.parentElement
      if (parent === null) return
      parent.children.splice(parent.children.indexOf(this), 1)
      this.parentElement = null
      record({ type: 'childList', target: parent, addedNodes: [], removedNodes: [this] })
    }
  }
  const html = new Element('html', { lang })
  html.lang = lang
  const body = new Element('body')
  const main = new Element('main', { [slotAttr]: mainSlot })
  html.append(body); body.append(main)
  Object.assign(browser.document, {
    documentElement: html, body, querySelector: html.querySelector.bind(html), querySelectorAll: html.querySelectorAll.bind(html),
  })
  Object.assign(browser.sandbox, {
    Node: { ELEMENT_NODE: 1 }, Element, CSS: { supports: () => false },
    MutationObserver: class {
      records = []
      constructor(callback) { this.callback = callback }
      observe(target, options) { Object.assign(this, { target, options }); observers.add(this) }
      disconnect() { this.records.length = 0; observers.delete(this) }
    },
  })
  browser.window.matchMedia = () => ({ matches: false })
  return { main, element: (tag, attrs, text) => new Element(tag, attrs, text) }
}
