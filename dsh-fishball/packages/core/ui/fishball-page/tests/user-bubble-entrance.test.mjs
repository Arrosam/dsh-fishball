// U03: exercise the shipped page, not a second implementation of its live-input policy.
import assert from 'node:assert/strict'
import { test } from 'node:test'
import { readFileSync } from 'node:fs'
import { runInNewContext } from 'node:vm'

const HOST = Object.freeze({
  module: 'fishball-page', primitives: '@deepseek-ai/dsh-client-ui-primitives', lang: 'en', ready: 'ready',
  localeForm: 'locale', loading: 'loading',
  baseURI: 'http://fishball-child.test/', route: '/api/fishball/session', notFound: 404,
  manager: 'session-a', other: 'session-b', slot: 'conversation.chat.node', steering: 'steering',
  conversation: 'main.conversation',
  splice: 'agent/inbox/spliced', nextStep: 'next-step', html: 'html', head: 'head', body: 'body',
  session: 'data-fishball-session', data: 'data-',
  input: 'input-message', user: 'user', type: 'user/message', record: 'event', text: 'text',
  replace: 'replace', prepend: 'prepend', append: 'append', mutation: 'childList',
  div: 'div', editor: 'textarea', edit: 'input', region: 'chat', elementNode: 1,
  bubble: 'data-message-bubble', interaction: 'data-text-interaction-source',
  reduced: '(prefers-reduced-motion: reduce)', frameMs: 16, settleFrames: 60, scrollTop: 123,
})
// Already-protected native commands let the real page open the conversation.
const SHORTCUTS = Object.freeze({
  'session.new': 'F13', 'session.search': 'F14', 'session.fork': 'F15', 'session.archive': 'F16',
  'workspace.add': 'F17', 'session.rename': 'F18',
})
const CASE = Object.freeze({
  same: 'Please check again.', marker: 'U03 — only this new row', historySize: 128,
  owner: { kind: HOST.user }, hidden: { kind: 'fishball-event', events: [] },
  notice: { kind: 'fishball-notice', form: 'plugin', pluginId: 'fishball-heartbeat' },
  wake: { kind: 'fishball-wake', version: 1, items: [
    { seq: 1, origin: 'board', key: 'status', legacy: false, class: 'ordinary', source: 'fishball-taskboard' },
  ] },
})

function message(seq, text = CASE.same, source = CASE.owner) {
  const data = { id: `owner-${seq}`, role: HOST.user, source, content: [{ type: HOST.text, text }] }
  return { type: HOST.record, event: { type: HOST.type, seq, time: seq, surfaceOp: HOST.append, data } }
}

// rc.2 messageDefinition → conversationContextKey → ChatNodeSeat (not a list index).
const keyOf = ({ event }) => `${HOST.input.length}:${HOST.input}${event.data.id}`

// SessionEventWindow publishes each delta synchronously, independently of the viewport commit.
function feed(initial, more) {
  const listeners = new Set()
  let snapshot
  function publish(kind, entries, window, hasMore) {
    snapshot = { revision: (snapshot?.revision ?? 0) + 1, entries: window, change: { kind, entries }, hasMore }
    for (const fn of [...listeners]) fn()
  }
  const replace = (entries, hasMore = false) => publish(HOST.replace, entries, entries, hasMore)
  replace(initial, more)
  return {
    getSnapshot: () => snapshot,
    subscribe(fn) { listeners.add(fn); return () => listeners.delete(fn) },
    append(entry) { publish(HOST.append, [entry], [...snapshot.entries, entry], snapshot.hasMore) },
    prepend(entries) { publish(HOST.prepend, entries, [...entries, ...snapshot.entries], false) },
    replace,
  }
}

// Only the host is synthetic: native attribute selectors, tree operations and list mutations.
class Element extends EventTarget {
  static ELEMENT_NODE = HOST.elementNode
  nodeType = Element.ELEMENT_NODE
  children = []
  style = {}
  attributes = new Map()
  constructor(tag) {
    super()
    this.tagName = tag.toUpperCase()
    this.dataset = new Proxy({}, {
      get: (_, key) => this.getAttribute(dataName(key)) ?? undefined,
      set: (_, key, value) => { this.setAttribute(dataName(key), value); return true },
    })
  }
  get isConnected() { return this.tagName === HOST.html.toUpperCase() || Boolean(this.parentElement?.isConnected) }
  get parentNode() { return this.parentElement }
  setAttribute(key, value) { this.attributes.set(key, String(value)) }
  getAttribute(key) { return this.attributes.get(key) ?? null }
  hasAttribute(key) { return this.attributes.has(key) }
  removeAttribute(key) { this.attributes.delete(key) }
  toggleAttribute(key, on = !this.hasAttribute(key)) { if (on) this.setAttribute(key, ''); else this.removeAttribute(key) }
  append(...nodes) { for (const node of nodes) { node.parentElement = this; this.children.push(node) } }
  appendChild(node) { this.append(node); return node }
  remove() {
    if (this.parentElement) this.parentElement.children = this.parentElement.children.filter((node) => node !== this)
    this.parentElement = null
  }
  contains(node) { return node === this || this.children.some((child) => child.contains(node)) }
  matches(selector) {
    return selector.split(',').some((part) => {
      const scope = part.trim().split(/\s+|\s*>\s*/)
      const leaf = scope.pop()
      if (scope.length && !this.parentElement?.closest(scope.join(' '))) return false
      const attrs = [...leaf.matchAll(/\[([\w-]+)(?:=["']([^"']*)["'])?\]/g)]
      return attrs.length && attrs.every(([, name, value]) => value === undefined ? this.hasAttribute(name) : this.getAttribute(name) === value)
    })
  }
  closest(selector) { return this.matches(selector) ? this : this.parentElement?.closest(selector) ?? null }
  querySelectorAll(selector) {
    return this.children.flatMap((child) => [child, ...child.querySelectorAll(selector)]).filter((node) => node.matches(selector))
  }
  querySelector(selector) { return this.querySelectorAll(selector)[0] ?? null }
}
const dataName = (key) => HOST.data + key.replace(/[A-Z]/g, (letter) => '-' + letter.toLowerCase())
const settle = () => new Promise((resolve) => setImmediate(resolve))

function viewport(window) {
  const document = new Element(HOST.html)
  window.document = document
  const createElement = (tag) => new Element(tag)
  Object.assign(document, { documentElement: document, createElement, head: createElement(HOST.head), body: createElement(HOST.body),
    baseURI: HOST.baseURI, lang: HOST.lang, adoptedStyleSheets: [] })
  document.append(document.head, document.body)
  const main = createElement(HOST.div)
  main.dataset.slot = HOST.conversation
  document.body.append(main)
  const content = createElement(HOST.div)
  Object.assign(content.dataset, { conversationContent: '', conversationRegion: HOST.region, conversationSession: HOST.manager })
  const scroll = createElement(HOST.div)
  scroll.dataset.conversationScroll = ''
  scroll.scrollTop = HOST.scrollTop
  const editor = createElement(HOST.editor)
  content.append(scroll, editor)
  main.append(content)
  document.activeElement = editor
  const observers = new Set()
  window.MutationObserver = class {
    constructor(callback) { this.callback = callback; this.targets = new Map() }
    observe(target, options) { this.targets.set(target, options); if (options.childList) observers.add(this) }
    disconnect() { observers.delete(this); this.targets.clear() }
  }
  const commit = (addedNodes, removedNodes) => {
    for (const node of removedNodes) node.remove()
    scroll.append(...addedNodes)
    for (const observer of [...observers]) {
      for (const [root, options] of observer.targets) {
        if (!options.childList || !(root === scroll || (options.subtree && (root === document || root.contains(scroll))))) continue
        observer.callback([{ type: HOST.mutation, target: scroll, addedNodes, removedNodes }], observer)
        break
      }
    }
  }
  return { content, scroll, editor, commit }
}

function nativeRow(entry) {
  const key = keyOf(entry)
  const div = () => new Element(HOST.div)
  const seat = div(), slot = div(), row = div(), content = div(), bubble = div()
  Object.assign(seat.dataset, { chatFlowKind: entry.kind ?? HOST.user, chatFlowKey: key, chatNodeKey: key, chatAnchorKey: key })
  slot.dataset.slot = HOST.slot
  bubble.setAttribute(HOST.bubble, '')
  bubble.setAttribute(HOST.interaction, '')
  bubble.textContent = entry.event.data.content[0].text
  seat.append(slot); slot.append(row); row.append(content); content.append(bubble)
  return { seat, bubble, key }
}

function store(value) {
  const listeners = new Set()
  return {
    subscribe(fn) { listeners.add(fn); return () => listeners.delete(fn) },
    getSnapshot: () => value,
    set(next) { value = next; for (const fn of [...listeners]) fn() },
  }
}

// Same public browser module, Cordis and session surfaces as the reply bubble tests.
function mountPage(host, bindings, sessionId) {
  const modules = { react: { memo: (fn) => fn }, [HOST.primitives]: new Proxy({}, { get: () => ({ width: 24, height: 24 }) }) }
  const registration = host.registrations.find(({ id }) => id === HOST.module)
  const page = registration.factory((name) => {
    assert.ok(name in modules, `Unexpected page dependency ${name}`)
    return modules[name]
  })
  const current = store({ key: sessionId })
  const locale = store({ active: HOST.lang, revision: 0 })
  const effects = []
  const register = () => () => {}
  const byId = Object.fromEntries([...bindings.keys()].map((id) => [id, { id }]))
  page.apply({
    effect(fn) { const cleanup = fn(); effects.push(cleanup); return cleanup },
    slots: { register, inject: (_, fn) => fn() ?? register(), entries: () => [], subscribe: register, getVersion: () => 0 },
    uiSession: { adapter: { current } },
    uiWorkspace: { async openSession(key) { current.set({ key }) }, async archiveSession() {}, async startSession() {}, async forkSession() {} },
    sessions: { list: store({ byId }), binding: (id) => bindings.get(id) },
    uiConversation: { events: { register }, userText: { register } },
    layout: { panelInfo: store({ activePanelId: null }), selectPanel() {}, toggleSidebar() {} },
    locale: { bind: () => (key) => key, subscribe: locale.subscribe, getLocale: locale.getSnapshot, setLocale() {} },
    shortcuts: {
      catalog: store(Object.entries(SHORTCUTS).map(([id, code]) => ({ id, binding: { code, modifiers: ['control', 'alt', 'shift', 'meta'] } }))),
      config: store({ status: HOST.ready, revision: 1 }),
      describeBinding: (binding) => ({ binding, conflicts: [], issue: null }),
    },
    // DSH answers a ConfigForm for every namespace; only the locale form is loaded (its saved preference).
    configForms: { get: (namespace) => store(namespace === HOST.localeForm
      ? { status: HOST.ready, value: { preference: HOST.lang } } : { status: HOST.loading }) },
  })
  return () => { for (const cleanup of effects.reverse()) if (typeof cleanup === 'function') cleanup() }
}

// Observe actual visual changes over frames, not an implementation-specific marker or eligibility set.
async function openChat(t, history = [], { more = false, reduced = false } = {}) {
  const manager = feed(history, more), other = feed([], false)
  const bindings = new Map([[HOST.manager, manager], [HOST.other, other]].map(
    ([sessionId, eventSource]) => [sessionId, { sessionId, eventSource }],
  ))
  const frames = new Map()
  let now = 0, id = 0, sessionId = HOST.manager
  const host = Object.assign(new EventTarget(), {
    registrations: [], Element, Node: Element, HTMLElement: Element, URL, Response, AbortController, setTimeout, clearTimeout, queueMicrotask,
    location: new URL(HOST.baseURI), navigator: { language: HOST.lang },
    matchMedia(query) { return { get matches() { return reduced && query === HOST.reduced }, addEventListener() {}, removeEventListener() {} } },
    fetch: async (input) => {
      const path = new URL(input?.url ?? input, HOST.baseURI).pathname
      if (path !== HOST.route) return new Response(null, { status: HOST.notFound })
      return Response.json({ sessionId, directReply: { version: 1, sessionId, afterSeq: 0, lastLegacyTurn: 0 } })
    },
  })
  host.window = host
  host.__ModuleLoader__ = { load: (entry) => host.registrations.push(entry) }
  const view = viewport(host)
  Object.assign(host.window, {
    CSSStyleSheet: class { cssRules = []; insertRule(rule) { this.cssRules.push(rule) } replaceSync() {} },
    CSS: { supports: () => true, escape: (key) => String(key) }, performance: { now: () => now },
    requestAnimationFrame(fn) { frames.set(++id, fn); return id },
    cancelAnimationFrame(key) { frames.delete(key) },
  })
  runInNewContext(readFileSync(new URL(import.meta.resolve('fishball-page/client')), 'utf8'), host)
  let dispose = mountPage(host, bindings, sessionId)
  t.after(() => dispose())
  await settle()
  assert.ok(host.document.hasAttribute(HOST.session), 'Fishball has opened its session')
  const starts = []
  let rows = []
  const sample = () => {
    for (const row of rows) {
      const { seat, bubble, key } = row
      const moving = Boolean(bubble.style.transform || (bubble.style.opacity && Number(bubble.style.opacity) < 1))
      if (moving && !row.moving) starts.push(key)
      row.moving = moving
      assert.deepEqual(seat.style, {}, 'the scroll anchor is not an animation layer')
      assert.ok(bubble.hasAttribute(HOST.interaction) && seat.contains(bubble), 'native text remains selectable')
    }
  }
  async function paint(...entries) {
    const removed = rows.map(({ seat }) => seat)
    rows = entries.map((entry) => nativeRow(entry))
    view.commit(rows.map(({ seat }) => seat), removed)
    await settle()
    sample()
    for (let n = 0; n < HOST.settleFrames && frames.size; n++) {
      now += HOST.frameMs
      for (const [key, fn] of [...frames]) if (frames.delete(key)) fn(now)
      sample()
    }
    assert.ok(rows.every((row) => !row.moving), 'motion reaches its end state')
    assert.equal(view.scroll.scrollTop, HOST.scrollTop)
    assert.equal(host.document.activeElement, view.editor)
    return rows.map(({ bubble }) => bubble)
  }
  return {
    manager, other, paint, starts, editor: view.editor,
    enableMotion() { reduced = false },
    async reload(next = sessionId) {
      sessionId = next
      view.content.dataset.conversationSession = sessionId
      dispose()
      dispose = mountPage(host, bindings, sessionId)
      await settle()
      assert.ok(host.document.hasAttribute(HOST.session), 'replacement session ready')
    },
  }
}

test('U03-1: two equal live inputs after long history enter once each, even across one viewport commit', async (t) => {
  const history = Array.from({ length: CASE.historySize }, (_, i) => message(i + 1))
  const chat = await openChat(t, history)
  await chat.paint(history.at(-1))
  assert.deepEqual(chat.starts, [])
  const first = message(history.length + 1), second = message(history.length + 2)
  chat.manager.append(first)
  chat.manager.append(second)
  // A previously unseen historical key becomes visible beside both fresh keys.
  const bubbles = await chat.paint(history[0], first, second)
  assert.deepEqual(chat.starts.sort(), [keyOf(first), keyOf(second)].sort())
  assert.deepEqual(bubbles.map((node) => node.textContent), [CASE.same, CASE.same, CASE.same])
})

test('U03-2: cancelling a draft and scrolling out and back never replay a consumed key', async (t) => {
  const chat = await openChat(t)
  const first = message(1)
  chat.manager.append(first)
  const [original] = await chat.paint(first)
  assert.deepEqual(chat.starts, [keyOf(first)])
  const before = chat.manager.getSnapshot()
  for (const value of [CASE.same, '']) {
    chat.editor.value = value
    chat.editor.dispatchEvent(new Event(HOST.edit))
  }
  await chat.paint()
  const [remounted] = await chat.paint(first)
  assert.notEqual(remounted, original)
  assert.equal(chat.manager.getSnapshot(), before)
  assert.deepEqual(chat.starts, [keyOf(first)])
})

test('U03-3: refresh, replacement and an unseen older page stay still before the marked live input', async (t) => {
  const old = message(1), tail = message(2), restored = message(3), marked = message(4, CASE.marker)
  const chat = await openChat(t, [tail], { more: true })
  await chat.paint(tail)
  await chat.reload()
  chat.manager.replace([tail, restored], true)
  await chat.paint(restored)
  chat.manager.prepend([old])
  await chat.paint(old, tail)
  assert.deepEqual(chat.starts, [])
  chat.manager.append(marked)
  await chat.paint(restored, marked)
  assert.deepEqual(chat.starts, [keyOf(marked)])
})

test('U03-1 decision table: a user-shaped seat cannot promote a wake or hidden input to a live send', async (t) => {
  const chat = await openChat(t)
  const sources = [CASE.wake, CASE.hidden, CASE.notice, CASE.owner]
  for (const [i, source] of sources.entries()) {
    const entry = message(i + 1, CASE.same, source)
    chat.manager.append(entry)
    // Deliberately expose the same visual target even for normally hidden events to isolate admission.
    await chat.paint(entry)
    assert.deepEqual(chat.starts, source === CASE.owner ? [keyOf(entry)] : [], source.kind)
  }
})

test('U03-2: reduced motion consumes the first key; enabling motion only admits the next send', async (t) => {
  const chat = await openChat(t, [], { reduced: true })
  const quiet = message(1), live = message(2)
  chat.manager.append(quiet)
  await chat.paint(quiet)
  chat.enableMotion()
  await chat.paint(quiet)
  assert.deepEqual(chat.starts, [])
  chat.manager.append(live)
  await chat.paint(quiet, live)
  assert.deepEqual(chat.starts, [keyOf(live)])
})

test('U03-3: switching sessions isolates pending, historical and reused native keys', async (t) => {
  const chat = await openChat(t)
  const pending = message(1), shared = message(2)
  chat.manager.append(pending)
  chat.other.replace([pending])
  await chat.reload(HOST.other)
  chat.manager.append(shared)
  await chat.paint(pending)
  assert.deepEqual(chat.starts, [])
  chat.other.append(shared)
  await chat.paint(pending, shared)
  assert.deepEqual(chat.starts, [keyOf(shared)])
  await chat.reload(HOST.manager)
  await chat.paint(pending, shared)
  assert.deepEqual(chat.starts, [keyOf(shared)])
})

test('U03-1: next-step steering enters only upon durable admission and never on remount', async (t) => {
  const chat = await openChat(t)
  const entry = message(3)
  const splice = (seq, inserted, removedCount) => ({ type: HOST.record, event: {
    type: HOST.splice, seq, time: seq, data: { target: HOST.nextStep, start: 0, inserted, removedCount },
  } })
  chat.manager.append(splice(1, [entry.event.data], 0))
  chat.manager.append(splice(2, [], 1))
  await chat.paint()
  assert.deepEqual(chat.starts, [])
  chat.manager.append(entry)
  const steering = { ...entry, kind: HOST.steering }
  await chat.paint(steering)
  assert.deepEqual(chat.starts, [keyOf(entry)])
  await chat.paint(steering)
  assert.deepEqual(chat.starts, [keyOf(entry)])
})
