/**
 * A small React for the question deck's live Chromium page (harness plumbing, not an oracle). LITE's
 * minimal React (./lite-harness.js) rebuilds the whole DOM on every render, which loses focus, the
 * pointer's hover target, a textarea's caret and running CSS transitions. The deck's requirements are
 * about exactly those (a card lifted under the pointer, typing into the composer copy, Enter to capture),
 * so this one keeps DOM nodes across renders the way React does: function components with hooks,
 * keyed/positional reconciliation that reuses host elements, controlled inputs, refs (React 19: `ref`
 * is a prop of function components; forwardRef passes it as the second argument), context, portals,
 * layout effects before passive ones, children first. A setState batches into one microtask render of
 * its root. Event props map to native listeners with React's names (onChange of a text field is
 * `input`, onFocus/onBlur bubble as focusin/focusout, onDoubleClick is dblclick); the handler gets the
 * native event with `nativeEvent` pointing at itself. Served to the child page as an ES module.
 */
export function createReact({ onError = (error) => console.error(error) } = {}) {
  const ELEMENT = Symbol.for('react.element')
  const Fragment = Symbol.for('react.fragment')
  const PORTAL = Symbol.for('react.portal')
  const FORWARD = Symbol.for('react.forward_ref')
  const PROVIDER = Symbol.for('react.provider')
  const CONSUMER = Symbol.for('react.consumer')
  const SVG = 'http://www.w3.org/2000/svg'
  const UNITLESS = new Set(['opacity', 'zIndex', 'flex', 'flexGrow', 'flexShrink', 'fontWeight', 'lineHeight', 'order', 'zoom', 'scale', 'columnCount', 'gridRow', 'gridColumn', 'tabSize', 'widows', 'orphans', 'fillOpacity', 'strokeOpacity', 'aspectRatio', 'animationIterationCount', 'WebkitLineClamp', 'lineClamp'])
  const BOOLEAN_ATTRS = new Set(['disabled', 'hidden', 'readOnly', 'required', 'multiple', 'open', 'selected', 'noValidate', 'formNoValidate', 'allowFullScreen', 'async', 'defer', 'loop', 'muted', 'playsInline', 'controls', 'default', 'inert', 'reversed', 'itemScope'])
  const EVENT_NAME = { onDoubleClick: 'dblclick', onFocus: 'focusin', onBlur: 'focusout' }
  const kebab = (name) => name.replace(/[A-Z]/g, (c) => '-' + c.toLowerCase())

  function createElement(type, config, ...children) {
    const props = {}
    let key = null
    let ref = null
    if (config) for (const name in config) {
      if (name === 'key') key = config.key == null ? null : String(config.key)
      else if (name === 'ref') ref = config.ref ?? null
      else props[name] = config[name]
    }
    if (children.length === 1) props.children = children[0]
    else if (children.length > 1) props.children = children
    if (type && type.defaultProps) for (const name in type.defaultProps) if (props[name] === undefined) props[name] = type.defaultProps[name]
    return { $$typeof: ELEMENT, type, props, key, ref }
  }
  function jsx(type, config, maybeKey) {
    const { key, ref, ...props } = config ?? {}
    const k = maybeKey !== undefined ? maybeKey : key
    return { $$typeof: ELEMENT, type, props, key: k == null ? null : String(k), ref: ref ?? null }
  }
  const isValidElement = (value) => !!value && typeof value === 'object' && value.$$typeof === ELEMENT
  function cloneElement(element, config, ...children) {
    const props = { ...element.props }
    let key = element.key
    let ref = element.ref
    if (config) for (const name in config) {
      if (name === 'key') key = config.key == null ? null : String(config.key)
      else if (name === 'ref') ref = config.ref
      else props[name] = config[name]
    }
    if (children.length === 1) props.children = children[0]
    else if (children.length > 1) props.children = children
    return { $$typeof: ELEMENT, type: element.type, props, key, ref }
  }
  const toArray = (children) => {
    const out = []
    const walk = (c) => { if (Array.isArray(c)) c.forEach(walk); else if (c !== null && c !== undefined && typeof c !== 'boolean') out.push(c) }
    walk(children)
    return out
  }
  const Children = {
    toArray, count: (c) => toArray(c).length, only: (c) => toArray(c)[0],
    map: (c, fn) => (c === null || c === undefined ? c : toArray(c).map(fn)),
    forEach: (c, fn) => { toArray(c).forEach(fn) },
  }
  const forwardRef = (render) => ({ $$typeof: FORWARD, render })
  const memo = (type) => type
  function createContext(defaultValue) {
    const context = { $$typeof: PROVIDER, _default: defaultValue }
    context.context = context
    context.Provider = { $$typeof: PROVIDER, context }
    context.Consumer = { $$typeof: CONSUMER, context }
    return context
  }
  const createPortal = (children, container, key) => ({ $$typeof: PORTAL, children, container, key: key == null ? null : String(key) })

  // --- hooks ---------------------------------------------------------------------------------------
  let current = null
  let hookIndex = 0
  let currentContexts = new Map()
  let ids = 0
  function cell(init) {
    const inst = current
    if (!inst) throw new Error('fbtest React: a hook outside a component')
    const at = hookIndex++
    if (inst.hooks.length <= at) inst.hooks.push(init())
    return inst.hooks[at]
  }
  const depsChanged = (a, b) => a === undefined || b === undefined || a.length !== b.length || a.some((v, i) => !Object.is(v, b[i]))
  const basicReducer = (state, action) => (typeof action === 'function' ? action(state) : action)
  function useReducer(reducer, arg, init) {
    const inst = current
    const c = cell(() => ({ value: init ? init(arg) : (reducer === basicReducer && typeof arg === 'function' ? arg() : arg) }))
    c.reducer = reducer
    if (!c.dispatch) c.dispatch = (action) => {
      const next = c.reducer(c.value, action)
      if (Object.is(next, c.value)) return
      c.value = next
      schedule(inst.root)
    }
    return [c.value, c.dispatch]
  }
  const useState = (initial) => useReducer(basicReducer, initial)
  const useRef = (initial) => cell(() => ({ current: initial }))
  function useMemo(fn, deps) {
    const c = cell(() => ({}))
    if (!c.done || deps === undefined || depsChanged(c.deps, deps)) { c.value = fn(); c.deps = deps; c.done = true }
    return c.value
  }
  const useCallback = (fn, deps) => useMemo(() => fn, deps)
  function effect(layout) {
    return (fn, deps) => {
      const inst = current
      const c = cell(() => ({ effect: true }))
      if (!c.ran || deps === undefined || depsChanged(c.deps, deps)) { c.deps = deps; c.ran = true; inst.pending.push({ c, fn, layout }) }
    }
  }
  const useEffect = effect(false)
  const useLayoutEffect = effect(true)
  function useImperativeHandle(ref, create, deps) {
    useLayoutEffect(() => {
      if (typeof ref === 'function') { ref(create()); return () => ref(null) }
      if (ref) { ref.current = create(); return () => { ref.current = null } }
      return undefined
    }, deps === undefined ? undefined : [...deps, ref])
  }
  function useSyncExternalStore(subscribe, getSnapshot) {
    const inst = current
    const c = cell(() => ({ effect: true }))
    c.getSnapshot = getSnapshot
    c.last = getSnapshot()
    if (c.subscribe !== subscribe) {
      c.unsubscribe?.()
      c.subscribe = subscribe
      const off = subscribe(() => { if (!Object.is(c.getSnapshot(), c.last)) schedule(inst.root) })
      c.unsubscribe = typeof off === 'function' ? off : undefined
      c.cleanup = () => c.unsubscribe?.()
    }
    return c.last
  }
  const useId = () => cell(() => ({ id: ':fb' + (++ids).toString(36) + ':' })).id
  function useContext(context) {
    const target = context.context ?? context
    return currentContexts.has(target) ? currentContexts.get(target) : target._default
  }
  const React = {
    createElement, cloneElement, isValidElement, Children, Fragment, StrictMode: Fragment, Suspense: Fragment, Profiler: Fragment,
    forwardRef, memo, createContext, createRef: () => ({ current: null }),
    useState, useReducer, useRef, useMemo, useCallback, useEffect, useLayoutEffect, useInsertionEffect: useLayoutEffect,
    useImperativeHandle, useSyncExternalStore, useId, useContext, use: (v) => (v && v.$$typeof === PROVIDER ? useContext(v) : v),
    useTransition: () => [false, (fn) => fn()], startTransition: (fn) => fn(), useDeferredValue: (v) => v, useDebugValue() {},
    useOptimistic: (v) => [v, () => {}], version: '19.0.0-fbtest',
  }
  React.default = React

  // --- reconciliation ------------------------------------------------------------------------------
  function flatten(node, path, out) {
    if (Array.isArray(node)) { node.forEach((child, i) => flatten(child, path + ':' + i, out)); return out }
    if (node === null || node === undefined || typeof node === 'boolean') return out
    const key = node && typeof node === 'object' && node.key != null ? '$' + node.key : path
    out.push({ node, key })
    return out
  }
  const kindOf = (node) => {
    if (typeof node === 'string' || typeof node === 'number' || typeof node === 'bigint') return 'text'
    if (node.$$typeof === PORTAL) return 'portal'
    const { type } = node
    if (typeof type === 'string') return 'host'
    if (type === Fragment) return 'frag'
    if (typeof type === 'function') return 'fn'
    if (type && type.$$typeof === FORWARD) return 'fn'
    if (type && type.$$typeof === PROVIDER) return 'provider'
    if (type && type.$$typeof === CONSUMER) return 'consumer'
    throw new Error('fbtest React: unsupported element type ' + String(type))
  }
  const sameType = (inst, node, kind) => inst.kind === kind && (kind === 'text' || (kind === 'portal' ? inst.container === node.container : inst.type === node.type))

  function reconcile(root, parentDom, old, children, contexts, svg) {
    const items = flatten(children, '', [])
    const byKey = new Map(old.map((inst) => [inst.key, inst]))
    const next = []
    for (const { node, key } of items) {
      const kind = kindOf(node)
      let inst = byKey.get(key)
      if (inst && sameType(inst, node, kind)) byKey.delete(key)
      else inst = null
      next.push(update(root, parentDom, inst, node, kind, key, contexts, svg))
    }
    for (const gone of byKey.values()) unmount(gone, true)
    return next
  }
  function update(root, parentDom, inst, node, kind, key, contexts, svg) {
    if (kind === 'text') {
      const text = String(node)
      if (!inst) inst = { kind, key, dom: document.createTextNode(text) }
      else if (inst.dom.data !== text) inst.dom.data = text
      return inst
    }
    if (kind === 'host') {
      const isSvg = svg || node.type === 'svg'
      const fresh = !inst
      if (fresh) inst = { kind, key, type: node.type, dom: isSvg ? document.createElementNS(SVG, node.type) : document.createElement(node.type), props: {}, children: [], svg: isSvg }
      const { props } = node
      updateProps(inst.dom, inst.props, props, isSvg)
      if (props.dangerouslySetInnerHTML) {
        const html = props.dangerouslySetInnerHTML.__html ?? ''
        if (inst.dom.innerHTML !== html) inst.dom.innerHTML = html
      } else if (!(node.type === 'textarea')) {
        inst.children = reconcile(root, inst.dom, inst.children, props.children, contexts, isSvg && node.type !== 'foreignObject')
        place(inst.dom, inst.children, true)
      }
      if (node.type === 'select' && props.value !== undefined) root.after.push(() => { inst.dom.value = props.value })
      if (fresh && props.autoFocus) root.after.push(() => inst.dom.focus())
      // Refs (object or callback) are attached once the tree is placed; a changed callback is told null first.
      if (inst.ref !== node.ref) {
        const before = inst.ref
        const dom = inst.dom
        inst.ref = node.ref
        root.refs.push(() => { setRef(before, null); setRef(node.ref, dom) })
      }
      inst.props = props
      return inst
    }
    if (kind === 'portal') {
      if (!inst) inst = { kind, key, container: node.container, children: [] }
      inst.children = reconcile(root, node.container, inst.children, node.children, contexts, false)
      place(node.container, inst.children, false)
      return inst
    }
    if (kind === 'frag') {
      if (!inst) inst = { kind, key, type: node.type, children: [] }
      inst.children = reconcile(root, parentDom, inst.children, node.props.children, contexts, svg)
      return inst
    }
    if (kind === 'provider') {
      if (!inst) inst = { kind, key, type: node.type, children: [] }
      const inner = new Map(contexts)
      inner.set(node.type.context, node.props.value)
      inst.children = reconcile(root, parentDom, inst.children, node.props.children, inner, svg)
      return inst
    }
    if (kind === 'consumer') {
      if (!inst) inst = { kind, key, type: node.type, children: [] }
      const target = node.type.context
      const value = contexts.has(target) ? contexts.get(target) : target._default
      inst.children = reconcile(root, parentDom, inst.children, node.props.children(value), contexts, svg)
      return inst
    }
    // A function component (or forwardRef): run it with its hooks, then its children, then queue its effects (children first).
    if (!inst) inst = { kind, key, type: node.type, hooks: [], children: [], root }
    inst.pending = []
    const saved = [current, hookIndex, currentContexts]
    current = inst
    hookIndex = 0
    currentContexts = contexts
    let out
    try {
      out = node.type.$$typeof === FORWARD ? node.type.render(node.props, node.ref) : node.type(node.ref ? { ...node.props, ref: node.ref } : node.props)
    } finally { [current, hookIndex, currentContexts] = saved }
    inst.children = reconcile(root, parentDom, inst.children, out, contexts, svg)
    root.effects.push(...inst.pending)
    inst.pending = []
    return inst
  }
  function setRef(ref, value) {
    if (typeof ref === 'function') ref(value)
    else if (ref && typeof ref === 'object') ref.current = value
  }
  /** The top-level DOM nodes an instance contributes to its parent element (portals contribute none). */
  function domsOf(list, out = []) {
    for (const inst of list) {
      if (inst.kind === 'host' || inst.kind === 'text') out.push(inst.dom)
      else if (inst.kind !== 'portal') domsOf(inst.children, out)
    }
    return out
  }
  /** Put the children's nodes in order; an owned element is exactly its children, a portal container only gains them. */
  function place(dom, list, owned) {
    const nodes = domsOf(list)
    if (!owned) { for (const node of nodes) if (node.parentNode !== dom) dom.appendChild(node); return }
    let at = dom.firstChild
    for (const node of nodes) {
      if (node === at) { at = at.nextSibling; continue }
      dom.insertBefore(node, at)
    }
  }
  function unmount(inst, removeDom) {
    if (inst.kind === 'host' || inst.kind === 'text') {
      if (inst.kind === 'host') { const ref = inst.ref; if (ref) setRef(ref, null); for (const child of inst.children) unmount(child, false) }
      if (removeDom) inst.dom.remove()
      return
    }
    if (inst.kind === 'portal') { for (const child of inst.children) unmount(child, true); return }
    for (const child of inst.children ?? []) unmount(child, removeDom)
    for (const c of inst.hooks ?? []) { try { c.cleanup?.() } catch (error) { onError(error) } c.cleanup = undefined }
  }
  function updateProps(dom, before, after, svg) {
    for (const name in before) if (!(name in after)) setProp(dom, name, undefined, before[name], svg)
    for (const name in after) if (before[name] !== after[name] || name === 'value' || name === 'checked') setProp(dom, name, after[name], before[name], svg)
  }
  function setProp(dom, name, value, old, svg) {
    if (name === 'children' || name === 'key' || name === 'ref' || name === 'dangerouslySetInnerHTML' || name === 'suppressHydrationWarning' || name === 'suppressContentEditableWarning') return
    if (/^on[A-Z]/.test(name)) {
      const capture = name.endsWith('Capture')
      const base = capture ? name.slice(0, -'Capture'.length) : name
      const tag = dom.tagName.toLowerCase()
      const textField = tag === 'textarea' || (tag === 'input' && !['checkbox', 'radio'].includes(dom.type))
      const type = base === 'onChange' ? (textField ? 'input' : 'change') : EVENT_NAME[base] ?? base.slice(2).toLowerCase()
      dom.__fbHandlers ??= {}
      dom.__fbHandlers[name] = typeof value === 'function' ? value : undefined
      dom.__fbBound ??= new Set()
      if (!dom.__fbBound.has(name)) {
        dom.__fbBound.add(name)
        dom.addEventListener(type, (event) => {
          const handler = dom.__fbHandlers[name]
          if (!handler) return
          if (!('nativeEvent' in event)) { event.nativeEvent = event; event.persist = () => {}; event.isPropagationStopped = () => event.cancelBubble; event.isDefaultPrevented = () => event.defaultPrevented }
          try { handler(event) } catch (error) { onError(error) }
        }, capture)
      }
      return
    }
    if (name === 'className' || name === 'class') { if (value == null || value === false) dom.removeAttribute('class'); else dom.setAttribute('class', String(value)); return }
    if (name === 'style') {
      if (typeof value === 'string') { dom.style.cssText = value; return }
      const prev = typeof old === 'object' && old ? old : {}
      const nextStyle = value ?? {}
      for (const k in prev) if (!(k in nextStyle)) dom.style.removeProperty(k.startsWith('--') ? k : kebab(k))
      for (const k in nextStyle) {
        const v = nextStyle[k]
        const prop = k.startsWith('--') ? k : kebab(k)
        if (v == null || v === false || v === '') dom.style.removeProperty(prop)
        else dom.style.setProperty(prop, typeof v === 'number' && v !== 0 && !UNITLESS.has(k) && !k.startsWith('--') ? v + 'px' : String(v))
      }
      return
    }
    if (name === 'value' && 'value' in dom && !svg) { const text = value == null ? '' : String(value); if (dom.value !== text) dom.value = text; return }
    if (name === 'defaultValue') { if (old === undefined && 'value' in dom) dom.value = value == null ? '' : String(value); return }
    if (name === 'checked' || name === 'defaultChecked') { if (name === 'checked' || old === undefined) dom.checked = !!value; return }
    if (name === 'autoFocus') return
    const attr = name === 'htmlFor' ? 'for' : svg && name !== 'viewBox' && name !== 'preserveAspectRatio' && /[A-Z]/.test(name) && !name.startsWith('aria') ? kebab(name) : name
    const typed = attr.startsWith('aria-') || attr.startsWith('data-')
    if (BOOLEAN_ATTRS.has(name)) { if (value) dom.setAttribute(attr, ''); else dom.removeAttribute(attr); return }
    if (value == null || typeof value === 'function' || typeof value === 'symbol') { dom.removeAttribute(attr); return }
    if (value === false && !typed) { dom.removeAttribute(attr); return }
    if (value === true && !typed) { dom.setAttribute(attr, ''); return }
    dom.setAttribute(attr, String(value))
  }

  // --- roots ---------------------------------------------------------------------------------------
  const dirty = new Set()
  let flushing = false
  function schedule(root) {
    if (!root || root.unmounted) return
    dirty.add(root)
    if (!flushing) { flushing = true; queueMicrotask(flush) }
  }
  function flush() {
    flushing = false
    let guard = 0
    while (dirty.size && guard++ < 50) for (const root of [...dirty]) { dirty.delete(root); render(root) }
  }
  function render(root) {
    if (root.unmounted) return
    root.effects = []
    root.refs = []
    root.after = []
    try {
      root.children = reconcile(root, root.container, root.children, root.element(), new Map(), false)
      place(root.container, root.children, true)
    } catch (error) { onError(error); return }
    for (const fn of root.refs) fn()
    for (const fn of root.after) fn()
    // Layout effects, then passive ones; each re-run cleans up its previous run first.
    for (const pass of [true, false]) for (const { c, fn, layout } of root.effects) {
      if (layout !== pass) continue
      try { c.cleanup?.(); const out = fn(); c.cleanup = typeof out === 'function' ? out : undefined } catch (error) { onError(error) }
    }
  }
  /** Render `element()` into `container` (owned); answers {rerender, unmount}. */
  function createRootOf(container, element) {
    const root = { container, element, children: [] }
    render(root)
    return {
      rerender: () => schedule(root),
      unmount() { root.unmounted = true; dirty.delete(root); for (const inst of root.children) unmount(inst, true) },
    }
  }
  const ReactDOM = {
    createPortal,
    flushSync(fn) { const out = fn?.(); flush(); return out },
    createRoot(container) {
      let handle = null
      return { render(element) { if (handle) handle.unmount(); handle = createRootOf(container, () => element) }, unmount() { handle?.unmount() } }
    },
  }
  ReactDOM.default = ReactDOM
  const jsxRuntime = { jsx, jsxs: jsx, jsxDEV: jsx, Fragment }
  return { React, ReactDOM, jsxRuntime, createRootOf, flush }
}
