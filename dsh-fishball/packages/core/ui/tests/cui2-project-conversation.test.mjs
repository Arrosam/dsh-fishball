/**
 * CUI2 — the Fishball page's Project conversation presentation and openProjectSession, written from the
 * CUI2 requirements alone over the existing fishball-page component harness (support/nav-page.mjs: the real
 * classic fishball-page client, the real ShortcutsService over in-memory storage, scripted session route and
 * recording shell services).
 *
 * Areas:
 * - the fishballPageView client service: openTask, syncTasks, openProjectSession, syncProjects, viewTarget;
 *   validation and refusal, sync/async/throwing/not-shown openSession doubles, stale pending async, restore
 *   of the prior approved target, clearing on return-to-main and dispose;
 * - page view/readiness: main, task, project, none; ready only for the shown approved target behind a protected
 *   gate; mainView remains main-only; task view unchanged;
 * - visibility/process hiding/rail anchor scope and active-session EventSource watching/bubble entrance baseline
 *   for main and approved Project conversations, not task view;
 * - custom fishball-message / direct-reply bubbles against each active session's own direct-reply cutover
 *   boundary from GET /api/fishball/session (main) and GET /api/fishball/session?sessionId=<projectSessionId>
 *   (Project), failing closed for absent/malformed/503/mismatched boundaries while sent-phase bubbles identify
 *   themselves;
 * - sender presentation: live Project name and icon in the existing Fishball avatar/name seat, six built-in
 *   icon ids with distinct rendering and folder fallback, live syncProjects metadata, blank name safely kept,
 *   a shown Project that disappears returns to main, main sender preserved and no Project-only layout or guessed
 *   owner-row CSS hiding;
 * - PS1-WORKER (owner, 2026-12-20): projectRecord (live {name, icon} from the records last synced) and projectIcon (the
 *   Project's icon drawn as the page draws it, self-drawn included; folder for an unknown id), which the ask deck's Project chip reads.
 *
 * Browser rows skip where no Chromium binary exists, as the existing contrast/avatar rows do.
 */
import assert from 'node:assert/strict'
import { after } from 'node:test'
import { caseTest } from 'fishball-test-helpers/cases'
import { findAll, textOf } from 'fishball-test-helpers/react-shim'
import { deferred, until } from 'fishball-test-helpers/wait'
import { ICON, MALICIOUS } from './project-icon/constants.mjs'
import { AVATAR } from './support/brand.mjs'
import { evaluateHtml, hasChrome, stopMotionBrowser } from './brand/motion.mjs'
import { NAV_PAGE, navPage } from './support/nav-page.mjs'
import { realUserText } from './support/user-text-sdk.mjs'

after(stopMotionBrowser)

const SERVICE = 'fishballPageView'
const HOOK = Object.freeze({
  ready: 'data-fishball-session', mainView: 'data-fishball-main-view', root: 'data-fishball-page',
  nav: 'data-fishball-nav', status: 'data-fishball-nav-status',
})
const PAGE_VIEW = Object.freeze({ main: 'main', task: 'task', project: 'project', none: 'none' })
const MAIN = 'session-fbtest-cui2-main'
const PROJECT = Object.freeze({
  a: 'session-fishball-project-cui2-a', b: 'session-fishball-project-cui2-b',
  c: 'session-fishball-project-cui2-c', d: 'session-fishball-project-cui2-d',
})
const PROJECT_PREFIX = 'session-fishball-project-'
const TASK = Object.freeze({ a: 'session-fbtest-cui2-task-a', b: 'session-fbtest-cui2-task-b' })
const OTHER = 'session-fbtest-cui2-other'
const ICONS = Object.freeze(['folder', 'flag', 'rocket', 'book', 'wrench', 'flask'])
const CUTOVER = Object.freeze({ version: 1, afterSeq: 0, lastLegacyTurn: 0 })
const F = Object.freeze({
  target: 'chat', kind: 'fishball-message', bubble: 'data-fishball-message',
  sent: 'data-fishball-sent', final: 'data-fishball-final-step', entering: 'data-fishball-entering',
  textSource: 'data-text-interaction-source', tool: 'message_user', meta: 'fishballMessage',
  event: Object.freeze({
    start: 'turn/start', end: 'turn/end', assistant: 'assistant/message', call: 'tool/call',
    result: 'tool/result', programResult: 'tool/ptc-dispatch', marker: 'plugin:fishball/direct-reply',
  }),
})
const COPY = Object.freeze({
  legacy: 'fbtest CUI2 legacy bubble', sent: 'fbtest CUI2 sent bubble', direct: 'fbtest CUI2 direct bubble',
  failed: 'Fishball shortcut protection unavailable', pending: 'Preparing Fishball shortcut protection',
})

const jsonResponse = (value, status = 200) => new Response(JSON.stringify(value), { status, headers: { 'content-type': 'application/json' } })
const boundaryOf = (sessionId, afterSeq = 0, lastLegacyTurn = 0) => ({ version: CUTOVER.version, sessionId, afterSeq, lastLegacyTurn })

function store(initial) {
  let value = initial
  const listeners = new Set()
  return {
    getSnapshot: () => value,
    subscribe(fn) { listeners.add(fn); return () => listeners.delete(fn) },
    set(next) { value = next; for (const fn of [...listeners]) fn() },
    get listeners() { return listeners.size },
  }
}
function catalog(ids) {
  return {
    ids: [...ids], phase: 'ready', projectionsBySession: {},
    byId: Object.fromEntries(ids.map((id) => [id, { id, displayTitle: id, running: false, blank: false, updatedAt: 0, retainedBy: {} }])),
  }
}
/** Session event source with DSH's replace/prepend/append snapshot contract and observable listeners. */
function eventSource(initial = []) {
  const listeners = new Set()
  let entries = [...initial]
  let revision = 0
  let snapshot = { entries, hasMore: false, revision, change: { kind: 'replace', entries } }
  const publish = (change, nextEntries = entries) => {
    revision += 1
    snapshot = { entries: [...nextEntries], hasMore: false, revision, change }
    for (const listener of [...listeners]) listener()
  }
  return {
    getSnapshot: () => snapshot,
    subscribe(listener) { listeners.add(listener); return () => listeners.delete(listener) },
    listenerCount: () => listeners.size,
    replace(next) { entries = [...next]; publish({ kind: 'replace', entries: [...next] }) },
    prepend(older) { entries = [...older, ...entries]; publish({ kind: 'prepend', entries: [...older] }) },
    append(...added) { for (const entry of added) { entries = [...entries, entry]; publish({ kind: 'append', entries: [entry] }) } },
  }
}
function journalWriter(startSeq = 0) {
  let seq = startSeq
  return (type, data, extra = {}) => ({ type: 'event', event: { type, seq: ++seq, time: seq, data, ...extra } })
}
function sentEvent(seq, turn, text) {
  const callId = 'call-cui2-' + seq
  return { type: 'event', event: {
    type: F.event.result, seq, time: seq, surfaceOp: 'append',
    data: {
      turn, step: 1,
      message: { id: 'res-cui2-' + seq, role: 'tool', toolCallId: callId, source: { callId }, isError: false,
        content: [{ type: 'text', text: JSON.stringify({ shown: true }) }] },
      meta: { [F.meta]: text },
    },
  } }
}
/** A transcript with one legacy call (seq 2), one sent result (seq 3) and one selected direct reply (seq 5, turn 2). */
function boundaryTranscript() {
  const record = journalWriter(0)
  const text = (value) => ({ type: 'text', text: value })
  const start1 = record(F.event.start, { turn: 1 })
  const legacy = record(F.event.call, { turn: 1, step: 1, name: F.tool, callId: 'call-cui2-legacy', arguments: JSON.stringify({ message: COPY.legacy }) })
  const sent = record(F.event.result, {
    turn: 1, step: 1,
    message: { id: 'res-cui2-sent', role: 'tool', toolCallId: 'call-cui2-sent', source: { callId: 'call-cui2-sent' }, isError: false,
      content: [text(JSON.stringify({ shown: true }))] },
    meta: { [F.meta]: COPY.sent },
  }, { surfaceOp: 'append' })
  const start2 = record(F.event.start, { turn: 2 })
  const assistant = record(F.event.assistant, { turn: 2, step: 1, stream: [], message: { id: 'assistant-cui2-2', role: 'assistant', content: [text(COPY.direct)] } }, { surfaceOp: 'append' })
  const marker = record(F.event.marker, { turn: 2, assistantSeq: assistant.event.seq }, { ignorable: true })
  return Object.freeze({ entries: Object.freeze([start1, legacy, sent, start2, assistant, marker]), legacySeq: legacy.event.seq, sentSeq: sent.event.seq, directSeq: assistant.event.seq })
}

/** Attribute-matching <html> for presentation snapshots: enumerable attributes and an inline style declaration. */
function capturedHtml(lang) {
  const attributes = new Map()
  const styleProps = new Map()
  const style = new Proxy({}, {
    get(_target, prop) {
      if (prop === 'setProperty') return (name, value) => {
        if (value === null || value === undefined || String(value) === '') styleProps.delete(String(name))
        else styleProps.set(String(name), String(value))
      }
      if (prop === 'removeProperty') return (name) => { const old = styleProps.get(String(name)) ?? ''; styleProps.delete(String(name)); return old }
      if (prop === 'getPropertyValue') return (name) => styleProps.get(String(name)) ?? ''
      if (prop === 'getPropertyPriority') return () => ''
      if (prop === 'cssText') return [...styleProps].map(([name, value]) => name + ': ' + value).join('; ')
      if (typeof prop === 'symbol') return undefined
      return styleProps.get(String(prop)) ?? ''
    },
    set(_target, prop, value) {
      if (prop === 'cssText') {
        styleProps.clear()
        for (const part of String(value).split(';')) {
          const at = part.indexOf(':')
          if (at > 0) styleProps.set(part.slice(0, at).trim(), part.slice(at + 1).trim())
        }
        return true
      }
      if (value === null || value === undefined || String(value) === '') styleProps.delete(String(prop))
      else styleProps.set(String(prop), String(value))
      return true
    },
    has(_target, prop) { return styleProps.has(String(prop)) },
    ownKeys() { return [...styleProps.keys()] },
    getOwnPropertyDescriptor(_target, prop) {
      return styleProps.has(String(prop)) ? { configurable: true, enumerable: true, value: styleProps.get(String(prop)) } : undefined
    },
  })
  return {
    lang, dataset: {}, style,
    getAttributeNames: () => [...attributes.keys()],
    hasAttribute: (name) => attributes.has(name),
    getAttribute: (name) => (attributes.has(name) ? attributes.get(name) : null),
    setAttribute: (name, value) => { attributes.set(String(name), String(value)) },
    removeAttribute: (name) => { attributes.delete(name) },
    toggleAttribute(name, force) {
      const on = force ?? !attributes.has(name)
      if (on) attributes.set(name, '')
      else attributes.delete(name)
      return on
    },
    matches(selector) {
      return String(selector).split(',').some((part) => {
        const one = part.trim()
        const pieces = [...one.matchAll(/(:not\()?\[([\w-]+)(?:="([^"]*)")?\]\)?/g)]
        if (pieces.length === 0 || pieces.map((m) => m[0]).join('') !== one.replace(/^html/, '')) return false
        return pieces.every(([, not, name, value]) => {
          const hit = attributes.has(name) && (value === undefined || attributes.get(name) === value)
          return not ? !hit : hit
        })
      })
    },
    closest() { return null }, contains() { return false }, addEventListener() {}, removeEventListener() {},
  }
}

function targetOfService(service) {
  if (!service) return null
  return typeof service.viewTarget === 'function' ? service.viewTarget() : service.viewTarget
}
function assertMain(tp, label) {
  assert.equal(tp.current(), tp.state.manager, label + ': displayed main')
  assert.equal(tp.ready(), true, label + ': ready')
  assert.equal(tp.mainView(), true, label + ': main-view')
  assert.equal(tp.target(), null, label + ': no approved target on main')
}
function assertProjectShown(tp, sessionId, label) {
  assert.equal(tp.current(), sessionId, label + ': displayed approved Project session')
  assert.equal(tp.ready(), true, label + ': ready')
  assert.equal(tp.mainView(), false, label + ': not main-view')
}
function assertTaskShown(tp, sessionId, label) {
  assert.equal(tp.current(), sessionId, label + ': displayed approved task session')
  assert.equal(tp.ready(), true, label + ': ready')
  assert.equal(tp.mainView(), false, label + ': not main-view')
}
function assertUnready(tp, label) {
  assert.equal(tp.ready(), false, label + ': not ready')
  assert.equal(tp.mainView(), false, label + ': not main-view')
}
function assertProjectTarget(target, expected, label) {
  assert.ok(target && typeof target === 'object', label + ': project target object')
  assert.equal(target.projectId, expected.projectId, label + ': projectId')
  assert.equal(target.sessionId, expected.sessionId, label + ': verified sessionId')
  if (expected.name !== undefined) assert.equal(target.name, expected.name, label + ': name')
  if (expected.icon !== undefined) assert.equal(target.icon, expected.icon, label + ': icon')
}
function footerButton(page) {
  return page.nodes().find((node) => node.tag === 'button' && node.props?.[HOOK.nav] === 'fishball')
}
function statusOf(page) {
  return page.nodes().filter((node) => node.props?.[HOOK.status] !== undefined).map((node) => node.props[HOOK.status])
}

/**
 * One Fishball page with controllable DSH shell services and a recording session route. The page's fetch is
 * wrapped so a case sees the exact URL/method/query of every /api/fishball/session request. Default openSession
 * shows synchronously; cases replace state.openHandler for promise/throw/reject/not-shown doubles.
 * htmlMode: 'default' (navPage's attribute-only HTML), 'captured' (enumerable attributes + inline style for
 * computed presentation rows), 'fake' (fake-dom <html> for MutationObserver/chat visibility rows).
 */
async function createPage(t, {
  manager = MAIN,
  listed = [MAIN, PROJECT.a, PROJECT.b, TASK.a, TASK.b, OTHER],
  bindings,
  htmlMode = 'default',
  sessionHandler,
  openHandler,
  mainBoundary = null,
  setupDom,
  prepare,
  nav = {},
} = {}) {
  const state = {
    manager, opens: [], provided: new Map(), current: store({ key: null }), list: store(catalog(listed)),
    bindings: new Map(), sessionCalls: [], mainBoundary, sessionHandler: sessionHandler ?? null,
    openHandler: openHandler ?? null, dom: null, document: null, sandbox: null, root: null,
    chatSlot: null, elements: new Map(), React: null, ctx: null, conversationBindings: null,
  }
  state.openHandler = openHandler ?? ((id, own) => { own.current.set({ key: id }); return undefined })
  const givenBindings = bindings ?? {}
  for (const id of listed) {
    const given = givenBindings[id]
    const source = given && typeof given.getSnapshot === 'function' ? given : eventSource(given ?? [])
    state.bindings.set(id, { sessionId: id, eventSource: source })
  }
  for (const [id, given] of Object.entries(givenBindings)) {
    if (state.bindings.has(id)) continue
    const source = given && typeof given.getSnapshot === 'function' ? given : eventSource(given ?? [])
    state.bindings.set(id, { sessionId: id, eventSource: source })
  }
  const ui = await navPage(t, {
    ...nav,
    primitives: { MarkdownText: ({ text }) => text, ...(nav.primitives ?? {}) },
    react(React) { state.React = React },
    element(at, tag) {
      const el = state.dom.createElement(tag)
      state.elements.set(at, el)
      return el
    },
    prepare(pageArg, ctx) {
      state.dom = pageArg.dom
      state.document = pageArg.document
      state.sandbox = pageArg.sandbox
      state.browser = pageArg
      state.ctx = ctx
      if (htmlMode === 'captured') {
        state.root = capturedHtml(pageArg.document.documentElement.lang || 'en')
        pageArg.document.documentElement = state.root
      } else if (htmlMode === 'fake') {
        pageArg.document.documentElement = pageArg.dom.html
        state.root = pageArg.dom.html
        const values = new Map()
        state.root.style = {
          setProperty(name, value) { if (String(value) === '') values.delete(String(name)); else values.set(String(name), String(value)) },
          removeProperty(name) { const old = values.get(String(name)) ?? ''; values.delete(String(name)); return old },
          getPropertyValue(name) { return values.get(String(name)) ?? '' },
          getPropertyPriority() { return '' },
          get cssText() { return [...values].map(([name, value]) => name + ': ' + value).join('; ') },
        }
      }
      const baseFetch = pageArg.sandbox.fetch
      pageArg.sandbox.fetch = async (input, init = {}) => {
        const url = new URL(String(input?.url ?? input), pageArg.document.baseURI)
        if (url.pathname === NAV_PAGE.sessionRoute) {
          const method = String(init?.method ?? input?.method ?? 'GET').toUpperCase()
          const call = {
            method, url: url.href, pathname: url.pathname, search: url.search,
            sessionId: url.searchParams.get('sessionId'), hasSessionId: url.searchParams.has('sessionId'),
          }
          state.sessionCalls.push(call)
          if (state.sessionHandler) return state.sessionHandler(method, url, state)
          if (call.hasSessionId) return jsonResponse({ sessionId: call.sessionId, directReply: null })
          return jsonResponse({ sessionId: state.manager, directReply: state.mainBoundary })
        }
        return baseFetch(input, init)
      }
      ctx.provide = (name, service) => {
        state.provided.set(name, service)
        return () => { if (state.provided.get(name) === service) state.provided.delete(name) }
      }
      ctx.sessions = { list: state.list, binding: (id) => state.bindings.get(id), async archive() {}, async fork() {}, async create() {} }
      ctx.uiSession = { adapter: { current: state.current } }
      ctx.uiWorkspace = {
        openSession(id) { state.opens.push(id); return state.openHandler(id, state) },
        async archiveSession() {}, async startSession() {}, async forkSession() {},
      }
      ctx.uiConversation.binding = (id) => state.conversationBindings?.(id)
      const originalRegister = ctx.slots.register
      ctx.slots.register = (options, Component) => {
        const off = originalRegister(options, Component)
        const slot = options.name === NAV_PAGE.slot.chatNode && options.key === F.kind ? { Component, inject: options.inject } : null
        if (slot) state.chatSlot = slot
        return () => { if (state.chatSlot === slot) state.chatSlot = null; if (typeof off === 'function') off(); else off?.dispose?.() }
      }
      if (setupDom) setupDom(state, ctx)
      prepare?.(pageArg, ctx, state)
    },
  })
  const view = () => state.provided.get(SERVICE)
  const handle = {
    ui, state, view,
    target: () => targetOfService(view()),
    ready: () => ui.html.hasAttribute(HOOK.ready),
    mainView: () => ui.html.hasAttribute(HOOK.mainView),
    current: () => state.current.getSnapshot().key,
    viewService: () => view(),
    async show(sessionId) { state.current.set({ key: sessionId }); await ui.settle() },
    async openTask(target) {
      assert.ok(typeof view()?.openTask === 'function', 'fishballPageView.openTask is provided')
      return await view().openTask(target)
    },
    async openProject(target) {
      const service = view()
      assert.ok(service && typeof service.openProjectSession === 'function', 'fishballPageView.openProjectSession is provided')
      return await service.openProjectSession(target)
    },
    async syncProjects(projects) {
      const service = view()
      assert.ok(service && typeof service.syncProjects === 'function', 'fishballPageView.syncProjects is provided')
      return await service.syncProjects(projects)
    },
    syncTasks(tasks) {
      const service = view()
      assert.ok(service && typeof service.syncTasks === 'function', 'fishballPageView.syncTasks is provided')
      return service.syncTasks(tasks)
    },
    async returnToMain() {
      const button = footerButton(ui)
      assert.ok(button, 'the explicit Fishball return-to-main control exists')
      await ui.press(button)
    },
  }
  return handle
}

async function settled(tp, label = 'the page settled') {
  const ok = await until(async () => {
    await tp.ui.settle()
    return tp.state.current.getSnapshot().key !== null || tp.state.sessionCalls.length > 0
  }, 2000, 10)
  assert.ok(ok, 'timed out: ' + label)
  await tp.ui.settle()
  assert.deepEqual(tp.ui.log.errors, [], label + ': page errors: ' + JSON.stringify(tp.ui.log.errors))
}
async function waitForSessionCall(tp, predicate, what) {
  const found = await until(async () => {
    await tp.ui.settle()
    return tp.state.sessionCalls.some(predicate)
  }, 2000, 10)
  assert.ok(found, 'timed out waiting for ' + what + ': calls ' + JSON.stringify(tp.state.sessionCalls))
  await tp.ui.settle()
}
/** Main focus refresh: dispatch window focus and wait for a new session route call (the page's existing refresh). */
async function refreshMain(tp) {
  const before = tp.state.sessionCalls.length
  tp.state.browser.dispatchWindow('focus')
  const found = await until(async () => { await tp.ui.settle(); return tp.state.sessionCalls.length > before }, 2000, 10)
  assert.ok(found, 'timed out waiting for the main refresh session call')
  await tp.ui.settle()
  return tp.state.sessionCalls.at(-1)
}

/** Real DSH ConversationNodeAssembler over the page's registered Definitions (as direct-reply.test.mjs). */
function chatFor(page) {
  const { sdk: DSH } = realUserText()
  const registry = new DSH.ConversationEventRegistry({ effect: (mount) => mount() })
  for (const { definition, disposed } of page.log.conversationDefinitions) if (!disposed) registry.register(definition)
  const visible = new Map()
  const collect = (nodes) => { for (const node of nodes) visible.set(node.key, node); return [...visible.values()] }
  const view = { target: F.target, create: () => ({
    empty: [],
    replace: ({ nodes }) => { visible.clear(); return collect(nodes) },
    apply: ({ upserts }) => collect(upserts),
  }) }
  const assembler = new DSH.ConversationNodeAssembler(registry, { entries: () => [view] }, { entries: () => [], forTarget: () => undefined })
  assembler.activateTarget(F.target)
  const nodes = () => [...visible.values()].filter((node) => node.kind === F.kind && node.visibility !== 'hidden')
  return {
    nodes,
    replace(entries, hasMore = false) { assembler.replaceWindow(entries, hasMore); assembler.flush() },
    append(entries) { for (const entry of entries) { assembler.append(entry); assembler.flush() } },
    prepend(entries) { assembler.prepend(entries, false); assembler.flush() },
  }
}
function nodeByText(nodes, text) {
  const node = nodes.find((candidate) => candidate.data?.text === text)
  assert.ok(node, 'assembled bubble node ' + JSON.stringify(text) + ' in ' + JSON.stringify(nodes.map((n) => n.data?.text)))
  return node
}
/** Render Nodes through the page's registered fishball-message slot as DSH does; returns visible bubbles. */
function renderedBubbles(page, nodes, sessionId) {
  const tree = page.renderChatNodes(nodes, sessionId)
  return findAll(tree, ({ props }) => props && Object.hasOwn(props, F.bubble)).map((node) => ({
    text: textOf(node),
    sent: Object.hasOwn(node.props, F.sent),
    final: Object.hasOwn(node.props, F.final),
    source: Object.hasOwn(node.props, F.textSource),
  }))
}
function textsOf(bubbles) { return bubbles.map((bubble) => bubble.text) }

/** A persistent chat root over the page's registered fishball-message slot; element refs reach fake-dom elements. */
function chatRoot(tp, rootKey) {
  let mountedNodes = []
  let mountedSession
  const ownedBy = (at, key) => {
    const from = at.indexOf('/' + key)
    return from >= 0 && [undefined, '/', ':'].includes(at[from + key.length + 1])
  }
  return {
    async show(nodes, sessionId) {
      const slot = tp.state.chatSlot
      assert.ok(slot, 'the fishball-message chat node slot is registered')
      mountedNodes = nodes
      mountedSession = sessionId
      tp.ui.shim.mount(rootKey, () => mountedNodes.map((node) => tp.state.React.createElement(slot.Component, {
        key: node.key, ...(slot.inject ? slot.inject(mountedSession) : {}), node, t: (key) => key,
      })))
      await tp.ui.settle()
    },
    elementFor(node) {
      const found = [...tp.state.elements.entries()].filter(([at]) => at.startsWith('root:' + rootKey + '/') && ownedBy(at, node.key))
      assert.ok(found.length > 0, 'rendered bubble element for ' + node.key + ' under ' + rootKey)
      return found.at(-1)[1]
    },
    unmount() { tp.ui.shim.unmountRoot(rootKey) },
  }
}
function assertAnimating(el, label) {
  assert.equal(el.hasAttribute(F.entering), true, label + ': bubble carries the live entrance marker')
  assert.notEqual(el.style.opacity ?? '', '', label + ': bubble is displaced from rest (opacity)')
  assert.notEqual(el.style.transform ?? '', '', label + ': bubble is displaced from rest (transform)')
}
function assertResting(el, label) {
  assert.equal(el.hasAttribute(F.entering), false, label + ': bubble carries no entrance marker')
  assert.equal(el.style.opacity ?? '', '', label + ': bubble opacity at rest')
  assert.equal(el.style.transform ?? '', '', label + ': bubble transform at rest')
}

function rootSnapshot(tp) {
  const root = tp.ui.html
  const names = typeof root.getAttributeNames === 'function' ? root.getAttributeNames() : []
  const attrs = Object.fromEntries(names.map((name) => [name, root.getAttribute(name)]))
  const style = root.style && typeof root.style.cssText === 'string' ? root.style.cssText : ''
  return { attrs, style, styles: tp.ui.styles() }
}
const escapeAttr = (value) => String(value).replace(/&/g, '&amp;').replace(/"/g, '&quot;').replace(/</g, '&lt;')
const TOKENS = ':root{' + [
  ['--dsw-alias-label-primary', 'rgb(11, 22, 33)'],
  ['--dsw-alias-label-tertiary', 'rgb(12, 23, 34)'],
  ['--dsw-alias-state-business-primary', 'rgb(44, 55, 66)'],
  ['--dsw-alias-bg-module-platform', 'rgb(77, 88, 99)'],
  ['--dsw-alias-border-l2', 'rgb(100, 110, 120)'],
  ['--dsw-specific-bubble', 'rgb(130, 140, 150)'],
  ['--dsw-radius-xs', '4px'], ['--dsw-radius-xl', '12px'],
  ['--dsw-font-xxs-strong-12', '700 12px sans-serif'],
  ['--dsw-font-xxs-12', '400 12px sans-serif'],
].map(([name, value]) => name + ':' + value).join(';') + '}'
function documentWith(snap, body) {
  const attrs = Object.entries(snap.attrs).map(([name, value]) => ' ' + name + '="' + escapeAttr(value) + '"').join('')
  const inline = snap.style ? ' style="' + escapeAttr(snap.style) + '"' : ''
  const sheets = snap.styles.map((text) => '<style>' + text + '</style>').join('')
  return '<!doctype html><html lang="en"' + attrs + inline + '><head><meta charset="utf-8"><style>' + TOKENS + '</style>' + sheets + '</head><body>' + body + '</body></html>'
}
const MESSAGE_ROW_FIXTURE = '<div data-fbtest-row="reply" data-chat-flow-kind="fishball-message" data-chat-turn="1">' +
  '<div data-slot="conversation.chat.node" style="display:contents"><div data-fishball-message=""><div><p>fbtest reply</p></div></div></div></div>'
const OWNER_ROW_FIXTURE = '<div data-fbtest-row="owner" data-chat-flow-kind="user" data-chat-turn="1">' +
  '<div data-slot="conversation.chat.node" style="display:contents"><div data-fbtest-bubble data-message-bubble="" class="fbtest_bubble"><div><p>owner text</p></div></div></div></div>'
const PRESENTATION_BODY = '<div data-slot="main.conversation">' + MESSAGE_ROW_FIXTURE + OWNER_ROW_FIXTURE + '</div>'
const VISIBILITY_BODY = '<div data-slot="main.conversation">' +
  '<div data-fbtest-row="process" data-chat-flow-kind="turn-process" data-chat-turn="1"><button data-turn-process="1">Show process</button></div>' +
  '<nav><button data-index="1" aria-describedby="tip1"></button><div id="tip1" role="tooltip">raw outline preview</div></nav>' +
  MESSAGE_ROW_FIXTURE + OWNER_ROW_FIXTURE + '</div>'

const PRESENTATION_PROBE = String(function probePresentation() {
  const decode = (value) => {
    const m = /url\("?(data:[^")]*)"?\)/.exec(value || '')
    if (!m) return null
    const url = m[1]
    const comma = url.indexOf(',')
    const body = url.slice(comma + 1)
    return /;base64$/.test(url.slice(0, comma)) ? atob(body) : decodeURIComponent(body)
  }
  const out = {}
  for (const el of document.querySelectorAll('[data-fbtest-row]')) {
    const before = getComputedStyle(el, '::before')
    const after = getComputedStyle(el, '::after')
    const own = getComputedStyle(el)
    const seat = el.querySelector('[data-fbtest-bubble], [data-fishball-message]')
    const inner = seat ? getComputedStyle(seat) : null
    const mask = [before.maskImage, before.webkitMaskImage].find((v) => v && v !== 'none') || 'none'
    out[el.dataset.fbtestRow] = {
      before: { content: before.content, mask, maskSvg: decode(mask), backgroundImage: before.backgroundImage, backgroundSvg: decode(before.backgroundImage),
        backgroundColor: before.backgroundColor, box: [before.position, before.left, before.top, before.width, before.height].join(' ') },
      after: { content: after.content, box: [after.position, after.top, after.left, after.color, after.font].join(' ') },
      row: [own.position, own.margin, own.padding, own.display, own.visibility].join(' '),
      bubble: inner && { backgroundColor: inner.backgroundColor, borderRadius: inner.borderRadius, padding: inner.padding, border: inner.borderTopWidth + ' ' + inner.borderTopStyle, boxShadow: inner.boxShadow },
      display: own.display, visibility: own.visibility,
    }
  }
  return out
})
const VISIBILITY_PROBE = String(function probeVisibility() {
  const row = (name) => document.querySelector('[data-fbtest-row="' + name + '"]')
  const process = getComputedStyle(row('process'))
  const preview = getComputedStyle(document.getElementById('tip1'))
  const reply = getComputedStyle(row('reply'))
  const owner = getComputedStyle(row('owner'))
  const ownerBefore = getComputedStyle(row('owner'), '::before')
  const ownerAfter = getComputedStyle(row('owner'), '::after')
  return {
    process: process.display, preview: preview.display, reply: reply.display, owner: owner.display,
    ownerVisibility: owner.visibility, ownerMask: ownerBefore.maskImage, ownerBeforeContent: ownerBefore.content, ownerAfterContent: ownerAfter.content,
  }
})
const unquote = (value) => {
  const text = String(value ?? '')
  const m = /^"([\s\S]*)"$/.exec(text)
  return m ? m[1].replace(/\\(["\\])/g, '$1') : text
}
const avatarSignature = (before) => JSON.stringify([
  before.content, before.mask, before.backgroundImage, before.backgroundSvg, before.maskSvg, before.backgroundColor,
])
const avatarPainted = (before) => before.mask !== 'none' || before.backgroundImage !== 'none' || before.maskSvg !== null || before.backgroundSvg !== null
const noneLike = (value) => value === 'none' || value === 'normal' || value === '""'

async function measurePresentation(snap) {
  return evaluateHtml(documentWith(snap, PRESENTATION_BODY), PRESENTATION_PROBE)
}
async function measureVisibility(snap) {
  return evaluateHtml(documentWith(snap, VISIBILITY_BODY), VISIBILITY_PROBE)
}

async function waitFor(tp, predicate, what) {
  const ok = await until(async () => { await tp.ui.settle(); return Boolean(predicate()) }, 2000, 10)
  assert.ok(ok, 'timed out waiting for ' + what)
  await tp.ui.settle()
}

// ============================================================================ 1. fishballPageView and openProjectSession
caseTest('CUI2-SERVICE-01', 'service face', 'fishballPageView exposes openTask, syncTasks, openProjectSession, syncProjects, back and viewTarget; on main viewTarget is null and target-less syncs change nothing', async (c) => {
  const tp = await createPage(c)
  await settled(tp)
  const service = tp.view()
  assert.ok(service && typeof service === 'object', 'fishballPageView is provided on mount')
  for (const name of ['openTask', 'syncTasks', 'openProjectSession', 'syncProjects', 'back']) assert.equal(typeof service[name], 'function', 'fishballPageView.' + name + ' is a function')
  assert.ok('viewTarget' in service, 'fishballPageView exposes viewTarget')
  assert.equal(tp.target(), null, 'viewTarget null on main')
  assertMain(tp, 'initial')
  tp.syncTasks([{ taskId: 't_cui2_untracked', sessionId: TASK.a, closed: true }])
  await tp.syncProjects([{ id: 'p_cui2_a', name: 'Alpha', icon: 'rocket', projectSessionId: PROJECT.a }])
  await tp.ui.settle()
  assert.equal(tp.target(), null, 'syncs with no approved target change nothing')
  assertMain(tp, 'after target-less syncs')
  assert.deepEqual(tp.state.opens, [MAIN], 'no extra navigation from target-less syncs')
})

caseTest('CUI2-OPEN-VALID-01', 'valid listed Project target', 'openProjectSession on a valid listed Project target calls openSession(projectSessionId) once, records the Project target apart from main, shows the page ready in project view (not main-view); returning to main clears the target and old project display is not approved', async (c) => {
  const tp = await createPage(c)
  await settled(tp)
  assertMain(tp, 'initial')
  const target = { projectId: 'p_cui2_a', sessionId: PROJECT.a, name: 'Alpha', icon: 'rocket' }
  const result = await tp.openProject(target)
  await tp.ui.settle()
  assert.equal(result, true, 'openProjectSession succeeds')
  assertProjectShown(tp, PROJECT.a, 'after opening project A')
  assertProjectTarget(tp.target(), target, 'project target recorded')
  assert.equal(tp.ui.html.hasAttribute(HOOK.root), true, 'the page root attribute remains')
  assert.deepEqual(tp.state.opens, [MAIN, PROJECT.a], 'manager selection then exactly one openSession(project)')
  assert.equal(tp.ui.log.errors.length, 0, 'no page errors')
  await tp.returnToMain()
  await settled(tp)
  assert.equal(tp.state.opens.at(-1), MAIN, 'return to main uses openSession(main)')
  assertMain(tp, 'after return to main')
  assert.equal(tp.target(), null, 'return to main clears the approved Project target')
  await tp.show(PROJECT.a)
  assertUnready(tp, 'old approved Project shown after return')
  assert.equal(tp.target(), null, 'old target does not revive')
  await tp.show(MAIN)
  assertMain(tp, 'main shown again')
  const opens = [...tp.state.opens]
  await tp.returnToMain()
  await settled(tp)
  assert.deepEqual(tp.state.opens, opens, 'returning while main is shown does not open again')
})

// taskboard-child-persistence (t_e9a1064b): back() is the main row's explicit return to main, offered on the service so a
// Project board whose parent is Default can go back to main.
caseTest('CUI2-BACK-01', 'back() returns to main', 'fishballPageView.back() from an approved Project view selects main (openSession(main) once), shows main and clears the Project target; called again while main is shown it opens nothing', async (c) => {
  const tp = await createPage(c)
  await settled(tp)
  const target = { projectId: 'p_cui2_a', sessionId: PROJECT.a, name: 'Alpha', icon: 'rocket' }
  assert.equal(await tp.openProject(target), true, 'precondition: Project A open')
  await tp.ui.settle()
  assertProjectShown(tp, PROJECT.a, 'precondition')
  await tp.view().back()
  await settled(tp)
  assert.deepEqual(tp.state.opens, [MAIN, PROJECT.a, MAIN], 'back() selects main once')
  assertMain(tp, 'after back()')
  assert.equal(tp.target(), null, 'back() clears the approved Project target')
  await tp.view().back()
  await settled(tp)
  assert.deepEqual(tp.state.opens, [MAIN, PROJECT.a, MAIN], 'back() while main is shown opens nothing')
  assertMain(tp, 'after a second back()')
})

caseTest('CUI2-OPEN-ASYNC-01', 'sync and promise openSession doubles', 'openProjectSession supports a promise-returning openSession that shows the session on resolve (page unready while pending), a synchronous openSession returning a resolved promise, and an openSession that resolves without showing the target (false, prior target restored)', async (c) => {
  const listed = [MAIN, PROJECT.a, PROJECT.b, PROJECT.c, TASK.a, OTHER]
  const held = deferred()
  const tp = await createPage(c, {
    listed,
    openHandler(id, own) {
      if (id === PROJECT.a) return held.promise.then(() => { own.current.set({ key: id }) })
      if (id === PROJECT.b) { own.current.set({ key: id }); return Promise.resolve() }
      if (id === PROJECT.c) return Promise.resolve(undefined)
      own.current.set({ key: id })
      return undefined
    },
  })
  await settled(tp)
  const pa = tp.openProject({ projectId: 'p_cui2_a', sessionId: PROJECT.a, name: 'Alpha', icon: 'rocket' })
  await tp.ui.settle()
  assert.equal(tp.current(), MAIN, 'pending open has not shown the Project session yet')
  assertUnready(tp, 'pending Project open does not leave main ready')
  held.resolve()
  assert.equal(await pa, true, 'promise openSession resolving after showing succeeds')
  await tp.ui.settle()
  assertProjectShown(tp, PROJECT.a, 'project A shown after promise resolution')
  assertProjectTarget(tp.target(), { projectId: 'p_cui2_a', sessionId: PROJECT.a, name: 'Alpha', icon: 'rocket' }, 'A target')
  // Synchronous show with a promise-returning openSession (already displayed after the sync call).
  const resultB = await tp.openProject({ projectId: 'p_cui2_b', sessionId: PROJECT.b, name: 'Beta', icon: 'flag' })
  await tp.ui.settle()
  assert.equal(resultB, true, 'sync-shown promise-returning open succeeds')
  assertProjectShown(tp, PROJECT.b, 'project B shown')
  assertProjectTarget(tp.target(), { projectId: 'p_cui2_b', sessionId: PROJECT.b, name: 'Beta', icon: 'flag' }, 'B target')
  // Resolves successfully but the target never appears on screen.
  const resultC = await tp.openProject({ projectId: 'p_cui2_c', sessionId: PROJECT.c, name: 'Gamma', icon: 'book' })
  await tp.ui.settle()
  assert.equal(resultC, false, 'an open that never shows the target fails')
  assert.equal(tp.current(), PROJECT.b, 'display stayed on prior target')
  assertProjectShown(tp, PROJECT.b, 'prior target B restored')
  assertProjectTarget(tp.target(), { projectId: 'p_cui2_b', sessionId: PROJECT.b, name: 'Beta', icon: 'flag' }, 'B restored after C not shown')
  assert.equal(tp.ui.log.errors.length, 0, 'no page errors')
})

caseTest('CUI2-OPEN-INVALID-01', 'invalid Project targets', 'missing/blank/non-string projectId or sessionId, non-prefixed session ids (main, task, arbitrary, near-prefix), unlisted prefixed sessions and a prefixed id equal to main are refused with false, no openSession and no state change from main or an approved Project view', async (c) => {
  const unlistedPrefixed = PROJECT_PREFIX + 'unlisted'
  const tp = await createPage(c, { listed: [MAIN, PROJECT.a, TASK.a, OTHER] })
  await settled(tp)
  assertMain(tp, 'initial')
  const invalid = [
    ['null target', null], ['undefined target', undefined], ['string target', 'x'], ['numeric target', 7], ['empty object', {}],
    ['missing projectId', { sessionId: PROJECT.a }], ['blank projectId', { projectId: '   ', sessionId: PROJECT.a }],
    ['empty projectId', { projectId: '', sessionId: PROJECT.a }], ['non-string projectId', { projectId: 42, sessionId: PROJECT.a }],
    ['null projectId', { projectId: null, sessionId: PROJECT.a }],
    ['missing sessionId', { projectId: 'p_cui2_a' }], ['blank sessionId', { projectId: 'p_cui2_a', sessionId: ' \t ' }],
    ['empty sessionId', { projectId: 'p_cui2_a', sessionId: '' }], ['null sessionId', { projectId: 'p_cui2_a', sessionId: null }],
    ['numeric sessionId', { projectId: 'p_cui2_a', sessionId: 7 }],
    ['main manager session id', { projectId: 'p_cui2_a', sessionId: MAIN }],
    ['task session id', { projectId: 'p_cui2_a', sessionId: TASK.a }],
    ['arbitrary session id', { projectId: 'p_cui2_a', sessionId: 'session-arbitrary' }],
    ['prefix without trailing dash', { projectId: 'p_cui2_a', sessionId: 'session-fishball-project' }],
    ['wrong prefix tail', { projectId: 'p_cui2_a', sessionId: 'session-fishball-projects-a' }],
    ['leading text before prefix', { projectId: 'p_cui2_a', sessionId: 'x-session-fishball-project-a' }],
    ['unlisted prefixed session', { projectId: 'p_cui2_a', sessionId: unlistedPrefixed }],
  ]
  for (const [label, target] of invalid) {
    const opensBefore = [...tp.state.opens]
    const result = await tp.openProject(target)
    await tp.ui.settle()
    assert.equal(result, false, label + ': refused')
    assert.deepEqual(tp.state.opens, opensBefore, label + ': no openSession call')
    assertMain(tp, label + ' from main')
  }
  assert.equal(await tp.openProject({ projectId: 'p_cui2_a', sessionId: PROJECT.a, name: 'Alpha', icon: 'rocket' }), true, 'precondition: valid project A open')
  await tp.ui.settle()
  assertProjectShown(tp, PROJECT.a, 'viewing project A')
  assertProjectTarget(tp.target(), { projectId: 'p_cui2_a', sessionId: PROJECT.a, name: 'Alpha', icon: 'rocket' }, 'A target')
  const opensAfterOpen = [...tp.state.opens]
  for (const [label, target] of invalid) {
    const result = await tp.openProject(target)
    await tp.ui.settle()
    assert.equal(result, false, label + ': refused from Project view')
    assert.deepEqual(tp.state.opens, opensAfterOpen, label + ': no openSession call or main fallback from Project view')
    assertProjectShown(tp, PROJECT.a, label + ' keeps project A displayed')
    assertProjectTarget(tp.target(), { projectId: 'p_cui2_a', sessionId: PROJECT.a, name: 'Alpha', icon: 'rocket' }, label + ' keeps A target')
  }
  // A prefixed id that is also main's manager id is refused even though prefix and listing pass.
  const prefixedMain = PROJECT_PREFIX + 'main'
  const tp2 = await createPage(c, { manager: prefixedMain, listed: [prefixedMain, PROJECT.a] })
  await settled(tp2)
  assertMain(tp2, 'prefixed main')
  const opensBefore = [...tp2.state.opens]
  assert.equal(await tp2.openProject({ projectId: 'p_cui2_a', sessionId: prefixedMain, name: 'Main', icon: 'folder' }), false, 'a Project-prefixed session equal to main manager id is refused')
  await tp2.ui.settle()
  assert.deepEqual(tp2.state.opens, opensBefore, 'no openSession for main-as-project')
  assertMain(tp2, 'still main')
  assert.equal(tp2.ui.log.errors.length, 0, 'no page errors')
})

caseTest('CUI2-OPEN-GATE-01', 'protection gate pending and failed', 'while shortcut protection is pending or failed openProjectSession refuses (false, no openSession, no target); after a pending gate releases a valid Project target opens, and a failed gate keeps refusing', async (c) => {
  const tp = await createPage(c, { nav: { holdConfig: true } })
  const pending = await until(async () => { await tp.ui.settle(); return statusOf(tp.ui).includes('pending') }, 2000, 10)
  assert.ok(pending, 'precondition: pending status shown: ' + JSON.stringify(statusOf(tp.ui)))
  assert.equal(tp.target(), null, 'no target while pending')
  assert.equal(await tp.openProject({ projectId: 'p_cui2_a', sessionId: PROJECT.a, name: 'Alpha', icon: 'rocket' }), false, 'refused while gate pending')
  await tp.ui.settle()
  assert.deepEqual(tp.state.opens, [], 'no openSession while pending')
  assert.equal(tp.target(), null, 'no target recorded while pending')
  await tp.ui.release()
  await settled(tp)
  assertMain(tp, 'after release')
  assert.equal(await tp.openProject({ projectId: 'p_cui2_a', sessionId: PROJECT.a, name: 'Alpha', icon: 'rocket' }), true, 'valid target opens once protected')
  await tp.ui.settle()
  assertProjectShown(tp, PROJECT.a, 'project A after gate release')
  assert.deepEqual(tp.state.opens, [MAIN, PROJECT.a], 'opens main then project A')

  const failed = await createPage(c, { nav: { failEdits: true } })
  const state = await until(async () => { await failed.ui.settle(); return statusOf(failed.ui).includes('failed') }, 2000, 10)
  assert.ok(state, 'precondition: failed status shown: ' + JSON.stringify(statusOf(failed.ui)))
  const refused = await failed.openProject({ projectId: 'p_cui2_a', sessionId: PROJECT.a, name: 'Alpha', icon: 'rocket' })
  await failed.ui.settle()
  assert.equal(refused, false, 'refused while gate failed')
  assert.deepEqual(failed.state.opens, [], 'no openSession while failed')
  assert.equal(failed.target(), null, 'no target recorded while failed')
  assert.equal(failed.ready(), false, 'not ready while gate failed')
  assert.deepEqual(failed.ui.log.errors, [], 'no page errors')
})

caseTest('CUI2-OPEN-FAIL-01', 'openSession failures restore prior target', 'a throwing, rejecting or not-shown openSession returns false with no throw, and leaves what was shown (main, or the previously shown Project with its target); when it left another session displayed, which no approved view covers, the page selects main', async (c) => {
  const listed = [MAIN, PROJECT.a, PROJECT.b, TASK.a, OTHER]
  let mode = 'show'
  const tp = await createPage(c, {
    listed,
    openHandler(id, own) {
      if (id === MAIN) { own.current.set({ key: id }); return undefined }
      if (mode === 'throw') throw new Error('fbtest: openSession threw')
      if (mode === 'reject') return Promise.reject(new Error('fbtest: openSession rejected'))
      if (mode === 'hide') return Promise.resolve(undefined)
      if (mode === 'showThenReject') { own.current.set({ key: id }); return Promise.reject(new Error('fbtest: rejected after showing')) }
      own.current.set({ key: id })
      return undefined
    },
  })
  await settled(tp)
  mode = 'throw'
  const fromMain = await tp.openProject({ projectId: 'p_cui2_a', sessionId: PROJECT.a, name: 'Alpha', icon: 'rocket' })
  await tp.ui.settle()
  assert.equal(fromMain, false, 'throwing open from main returns false')
  assertMain(tp, 'failed open from main leaves main ready')
  assert.equal(tp.target(), null, 'failed open from main records no target')
  mode = 'show'
  assert.equal(await tp.openProject({ projectId: 'p_cui2_a', sessionId: PROJECT.a, name: 'Alpha', icon: 'rocket' }), true, 'precondition: project A open')
  await tp.ui.settle()
  assertProjectShown(tp, PROJECT.a, 'A shown')
  for (const failureMode of ['throw', 'reject', 'hide']) {
    mode = failureMode
    const before = [...tp.state.opens]
    const result = await tp.openProject({ projectId: 'p_cui2_b', sessionId: PROJECT.b, name: 'Beta', icon: 'flag' })
    await tp.ui.settle()
    assert.equal(result, false, failureMode + ': returns false')
    assert.deepEqual(tp.state.opens, [...before, PROJECT.b], failureMode + ': openSession called once with B')
    assertProjectShown(tp, PROJECT.a, failureMode + ': prior target A stays shown')
    assertProjectTarget(tp.target(), { projectId: 'p_cui2_a', sessionId: PROJECT.a, name: 'Alpha', icon: 'rocket' }, failureMode + ': prior target A restored')
    await tp.show(PROJECT.b)
    assertUnready(tp, failureMode + ': failed B is not approved')
    assert.equal(tp.target()?.sessionId, PROJECT.a, failureMode + ': approved target still A after showing failed B')
    await tp.show(PROJECT.a)
  }
  // B is displayed although its open failed: no approved view, so the page would stay blank.
  mode = 'showThenReject'
  const before = [...tp.state.opens]
  assert.equal(await tp.openProject({ projectId: 'p_cui2_b', sessionId: PROJECT.b, name: 'Beta', icon: 'flag' }), false, 'a rejection after showing returns false')
  await tp.ui.settle()
  assertMain(tp, 'another session was left displayed')
  assert.deepEqual(tp.state.opens, [...before, PROJECT.b, MAIN], 'main is opened once after it')
  assert.equal(tp.ui.log.errors.length, 0, 'no page errors on failures')
})

caseTest('CUI2-OPEN-STALE-01', 'latest selection wins over pending async', 'a pending openSession for A cannot override a newer B when it rejects or resolves late; a pending Project open superseded by return-to-main cannot resurrect its target, and the page never falls back to main on its own', async (c) => {
  const listed = [MAIN, PROJECT.a, PROJECT.b, TASK.a, OTHER]
  // Stale rejection ignored, newer B stands.
  {
    let held = null
    const tp = await createPage(c, {
      listed,
      openHandler(id, own) {
        if (id === PROJECT.a && held) return held.promise.then(() => { own.current.set({ key: id }) })
        own.current.set({ key: id })
        return undefined
      },
    })
    await settled(tp)
    held = deferred()
    const pA = tp.openProject({ projectId: 'p_cui2_a', sessionId: PROJECT.a, name: 'Alpha', icon: 'rocket' })
    assert.equal(await tp.openProject({ projectId: 'p_cui2_b', sessionId: PROJECT.b, name: 'Beta', icon: 'flag' }), true, 'newer B open succeeds')
    await tp.ui.settle()
    assertProjectShown(tp, PROJECT.b, 'B shown after newer open')
    assertProjectTarget(tp.target(), { projectId: 'p_cui2_b', sessionId: PROJECT.b, name: 'Beta', icon: 'flag' }, 'B target')
    const opens = [...tp.state.opens]
    held.reject(new Error('fbtest: stale A rejected'))
    const staleResult = await pA.catch((error) => { throw new Error('stale rejection leaked out of openProjectSession: ' + error) })
    assert.equal(typeof staleResult, 'boolean', 'stale open settles with a boolean, never throws')
    await tp.ui.settle()
    assertProjectShown(tp, PROJECT.b, 'B approval survives stale A rejection')
    assert.deepEqual(tp.state.opens, opens, 'no extra openSession after stale rejection')
    await tp.show(PROJECT.a)
    assertUnready(tp, 'stale A display not approved')
    await tp.show(PROJECT.b)
    assertProjectShown(tp, PROJECT.b, 'B still approved')
    assert.equal(tp.ui.log.errors.length, 0, 'no page errors after stale rejection')
  }
  // Stale late resolve that changes the displayed session cannot become approved or replace B.
  {
    let held = null
    const tp = await createPage(c, {
      listed,
      openHandler(id, own) {
        if (id === PROJECT.a && held) return held.promise.then(() => { own.current.set({ key: id }) })
        own.current.set({ key: id })
        return undefined
      },
    })
    await settled(tp)
    held = deferred()
    const pA = tp.openProject({ projectId: 'p_cui2_a', sessionId: PROJECT.a, name: 'Alpha', icon: 'rocket' })
    assert.equal(await tp.openProject({ projectId: 'p_cui2_b', sessionId: PROJECT.b, name: 'Beta', icon: 'flag' }), true, 'newer B open succeeds')
    await tp.ui.settle()
    assertProjectShown(tp, PROJECT.b, 'B shown')
    held.resolve()
    await pA
    await tp.ui.settle()
    assert.equal(tp.current(), PROJECT.a, 'precondition: stale completion displayed A')
    assert.equal(tp.target()?.sessionId, PROJECT.b, 'approved target is still B')
    assertUnready(tp, 'stale A display is not approved')
    await tp.show(PROJECT.b)
    assertProjectShown(tp, PROJECT.b, 'B shown again is approved')
    assert.equal(tp.ui.log.errors.length, 0, 'no page errors after stale resolve')
  }
  // Pending Project open superseded by explicit return-to-main.
  {
    let held = null
    const tp = await createPage(c, {
      listed,
      openHandler(id, own) {
        if (id === PROJECT.a && held) return held.promise.then(() => { own.current.set({ key: id }) })
        own.current.set({ key: id })
        return undefined
      },
    })
    await settled(tp)
    held = deferred()
    const pA = tp.openProject({ projectId: 'p_cui2_a', sessionId: PROJECT.a, name: 'Alpha', icon: 'rocket' })
    await tp.ui.settle()
    const opensBefore = [...tp.state.opens]
    await tp.returnToMain()
    await settled(tp)
    assertMain(tp, 'return to main supersedes pending project open')
    assert.equal(tp.target(), null, 'pending target dropped by return to main')
    held.resolve()
    await pA
    await tp.ui.settle()
    assert.equal(tp.target(), null, 'late completion cannot restore superseded target')
    assert.deepEqual(tp.state.opens, opensBefore, 'superseded pending open did not add a fallback navigation')
    await tp.show(MAIN)
    assertMain(tp, 'main after superseded pending open')
    assert.equal(tp.ui.log.errors.length, 0, 'no page errors after superseded open')
  }
})

caseTest('CUI2-OPEN-DISPOSE-01', 'dispose clears target and refuses', 'unmounting the page clears the approved target and readiness marks; the retained service refuses openProjectSession with false and records no target', async (c) => {
  const tp = await createPage(c)
  await settled(tp)
  assert.equal(await tp.openProject({ projectId: 'p_cui2_a', sessionId: PROJECT.a, name: 'Alpha', icon: 'rocket' }), true, 'precondition: project A open')
  await tp.ui.settle()
  assertProjectShown(tp, PROJECT.a, 'A shown')
  const service = tp.view()
  await tp.ui.unmount()
  await tp.ui.settle()
  assert.equal(tp.ui.html.hasAttribute(HOOK.ready), false, 'ready attribute removed on dispose')
  assert.equal(tp.ui.html.hasAttribute(HOOK.mainView), false, 'main-view attribute removed on dispose')
  assert.equal(targetOfService(service), null, 'viewTarget cleared on dispose')
  const opens = [...tp.state.opens]
  const result = await service.openProjectSession({ projectId: 'p_cui2_b', sessionId: PROJECT.b, name: 'Beta', icon: 'flag' })
  await tp.ui.settle()
  assert.equal(result, false, 'disposed service refuses')
  assert.deepEqual(tp.state.opens, opens, 'no openSession after dispose')
  assert.equal(targetOfService(service), null, 'disposed service still exposes null target')
})

caseTest('CUI2-SUPERSEDE-TASK-01', 'Project and task targets supersede each other', 'openTask keeps its ready task view and syncTasks; opening a Project supersedes the task target and opening a task supersedes the Project target; syncProjects never replaces a task target; returning to main clears whichever target was approved', async (c) => {
  const listed = [MAIN, PROJECT.a, PROJECT.b, TASK.a, TASK.b, OTHER]
  const tp = await createPage(c, { listed })
  await settled(tp)
  const taskA = { taskId: 't_cui2_a', sessionId: TASK.a, version: 1, status: 'open', closed: false }
  assert.equal(await tp.openTask(taskA), true, 'open task A')
  await tp.ui.settle()
  assertTaskShown(tp, TASK.a, 'task A view')
  assert.equal(tp.target().taskId, taskA.taskId, 'viewTarget exposes task target taskId')
  assert.equal(tp.target().sessionId, TASK.a, 'viewTarget exposes task sessionId')
  assert.equal(tp.target().projectId, undefined, 'task target has no projectId')
  assert.equal(await tp.openProject({ projectId: 'p_cui2_a', sessionId: PROJECT.a, name: 'Alpha', icon: 'rocket' }), true, 'open project A')
  await tp.ui.settle()
  assertProjectShown(tp, PROJECT.a, 'project A view supersedes task')
  assert.equal(tp.target().projectId, 'p_cui2_a', 'project target active')
  assert.equal(tp.target().taskId, undefined, 'task target superseded')
  const taskB = { taskId: 't_cui2_b', sessionId: TASK.b, version: 1, status: 'open', closed: false }
  assert.equal(await tp.openTask(taskB), true, 'open task B')
  await tp.ui.settle()
  assertTaskShown(tp, TASK.b, 'task B supersedes project view')
  assert.equal(tp.target().taskId, taskB.taskId, 'task B target')
  assert.equal(tp.target().projectId, undefined, 'project target superseded')
  tp.syncTasks([{ taskId: taskB.taskId, closed: true, version: 2, status: 'done' }])
  await tp.ui.settle()
  assert.equal(tp.target().closed, true, 'syncTasks updates task closed')
  assert.equal(tp.target().version, 2, 'syncTasks updates task version')
  assert.equal(tp.target().status, 'done', 'syncTasks updates task status')
  await tp.syncProjects([{ id: 'p_cui2_a', name: 'Alpha', icon: 'rocket', projectSessionId: PROJECT.a }])
  await tp.ui.settle()
  assert.equal(tp.target().taskId, taskB.taskId, 'syncProjects leaves an active task target alone')
  await tp.returnToMain()
  await settled(tp)
  assertMain(tp, 'return from task')
  await tp.show(TASK.b)
  assertUnready(tp, 'old task display after return to main')
  await tp.returnToMain()
  await settled(tp)
  assertMain(tp, 'main again')
  assert.equal(tp.ui.log.errors.length, 0, 'no page errors')
})

caseTest('CUI2-VIEW-01', 'viewOf main/task/project/none', 'viewOf supports main, project, task and none: the page is ready only for the shown approved target behind the protected gate; mainView is main-only; drift to another session makes the page unready without dropping the approved Project target; showing main drops it; task readiness is unchanged', async (c) => {
  const listed = [MAIN, PROJECT.a, PROJECT.b, TASK.a, TASK.b, OTHER]
  const tp = await createPage(c, { listed })
  await settled(tp)
  assertMain(tp, 'initial main')
  assert.equal(await tp.openProject({ projectId: 'p_cui2_a', sessionId: PROJECT.a, name: 'Alpha', icon: 'rocket' }), true, 'open project A')
  await tp.ui.settle()
  assertProjectShown(tp, PROJECT.a, 'project A')
  for (const [label, shown] of [['another Project', PROJECT.b], ['a task', TASK.a], ['another listed session', OTHER], ['no session', null]]) {
    await tp.show(shown)
    assertUnready(tp, label + ' displayed')
    assert.equal(tp.target()?.sessionId, PROJECT.a, label + ': approved Project target remains A')
  }
  await tp.show(PROJECT.a)
  assertProjectShown(tp, PROJECT.a, 'approved project A shown again')
  await tp.show(MAIN)
  assertMain(tp, 'main shown directly drops approved target')
  assert.equal(tp.target(), null, 'project target dropped on main view')
  assert.equal(await tp.openTask({ taskId: 't_cui2_a', sessionId: TASK.a, version: 1, status: 'open', closed: false }), true, 'open task A')
  await tp.ui.settle()
  assertTaskShown(tp, TASK.a, 'task A view unchanged')
  await tp.show(OTHER)
  assertUnready(tp, 'task drift to other session')
  await tp.show(TASK.a)
  assertTaskShown(tp, TASK.a, 'task A shown again')
  await tp.show(MAIN)
  assertMain(tp, 'main shown after task')
  assert.equal(tp.ui.log.errors.length, 0, 'no page errors')
})

// ============================================================================ 2. visibility/process hiding/rail anchor scope
caseTest('CUI2-VISIBILITY-CSS-01', 'CSS scope main and Project, not task', 'in main and approved Project views the process rows and history preview tooltip inside main.conversation are hidden and reply/owner rows remain visible; in task view process and preview are not hidden; mainView is present only in main; owner rows stay bubble-only with no avatar/name pseudo content', async (c) => {
  if (!hasChrome()) { c.skip('no Chromium binary'); return }
  const tp = await createPage(c, { htmlMode: 'captured' })
  await settled(tp)
  const mainSnap = rootSnapshot(tp)
  const main = await measureVisibility(mainSnap)
  assert.equal(await tp.openProject({ projectId: 'p_cui2_a', sessionId: PROJECT.a, name: 'Alpha', icon: 'rocket' }), true, 'open project A')
  await tp.ui.settle()
  const projectSnap = rootSnapshot(tp)
  const project = await measureVisibility(projectSnap)
  assert.equal(await tp.openTask({ taskId: 't_cui2_a', sessionId: TASK.a, version: 1, status: 'open', closed: false }), true, 'open task A')
  await tp.ui.settle()
  const taskSnap = rootSnapshot(tp)
  const task = await measureVisibility(taskSnap)
  for (const [label, snap] of [['main', mainSnap], ['project', projectSnap], ['task', taskSnap]]) {
    assert.ok(Object.hasOwn(snap.attrs, HOOK.ready), label + ': ready attribute present')
  }
  assert.ok(Object.hasOwn(mainSnap.attrs, HOOK.mainView), 'main: mainView present')
  assert.equal(Object.hasOwn(projectSnap.attrs, HOOK.mainView), false, 'project: mainView absent')
  assert.equal(Object.hasOwn(taskSnap.attrs, HOOK.mainView), false, 'task: mainView absent')
  assert.equal(main.process, 'none', 'main: process hidden')
  assert.equal(main.preview, 'none', 'main: history preview hidden')
  assert.equal(project.process, 'none', 'project: process hidden')
  assert.equal(project.preview, 'none', 'project: history preview hidden')
  assert.notEqual(task.process, 'none', 'task: process not hidden')
  assert.notEqual(task.preview, 'none', 'task: history preview not hidden')
  assert.notEqual(main.reply, 'none', 'main: reply visible')
  assert.notEqual(project.reply, 'none', 'project: reply visible')
  for (const [label, measured] of [['main', main], ['project', project]]) {
    assert.notEqual(measured.owner, 'none', label + ': owner row visible')
    assert.equal(measured.ownerVisibility, 'visible', label + ': owner row visibility')
    assert.equal(measured.ownerMask, 'none', label + ': owner row has no avatar mask')
    assert.ok(noneLike(measured.ownerBeforeContent), label + ': owner row has no ::before content: ' + measured.ownerBeforeContent)
    assert.ok(noneLike(measured.ownerAfterContent), label + ': owner row has no name ::after: ' + measured.ownerAfterContent)
  }
})

function addFakeChatDom(state, { anchorKey, turn = '1', rail = true } = {}) {
  const dom = state.dom
  const main = dom.createElement('div')
  main.setAttribute('data-slot', 'main.conversation')
  const process = dom.createElement('div')
  process.setAttribute('data-chat-flow-kind', 'turn-process')
  process.setAttribute('data-chat-turn', turn)
  process.setAttribute('data-chat-node-key', anchorKey)
  const legacyEmpty = dom.createElement('div')
  legacyEmpty.setAttribute('data-chat-flow-kind', 'fishball-message')
  legacyEmpty.setAttribute('data-chat-turn', turn)
  const seat = dom.createElement('div')
  seat.setAttribute('data-chat-flow-kind', 'fishball-message')
  seat.setAttribute('data-chat-turn', turn)
  seat.setAttribute('data-chat-node-key', 'original-key')
  const bubble = dom.createElement('div')
  bubble.setAttribute('data-fishball-message', '')
  seat.append(bubble)
  main.append(process, legacyEmpty, seat)
  let mark = null
  let tooltip = null
  if (rail) {
    const nav = dom.createElement('nav')
    mark = dom.createElement('button')
    mark.setAttribute('data-index', '1')
    mark.setAttribute('aria-describedby', 'tip1')
    tooltip = dom.createElement('div')
    tooltip.id = 'tip1'
    tooltip.setAttribute('role', 'tooltip')
    tooltip.textContent = 'raw outline preview'
    const originalMatches = tooltip.matches.bind(tooltip)
    tooltip.matches = (selector) => selector === 'nav:has(button[data-index]) > [role="tooltip"]' ? true : originalMatches(selector)
    nav.append(mark, tooltip)
    main.append(nav)
    const originalQuery = main.querySelectorAll.bind(main)
    main.querySelectorAll = (selector) => selector === 'nav button[data-index][aria-describedby]'
      ? (mark.hasAttribute('aria-describedby') ? [mark] : [])
      : originalQuery(selector)
  }
  dom.body.append(main)
  state.fixture = { main, process, legacyEmpty, seat, bubble, mark, tooltip }
  return state.fixture
}
function conversationBindings(keys) {
  return (id) => {
    const anchorKey = keys[id]
    if (!anchorKey) return undefined
    return { target: (target) => target === F.target ? {
      getSnapshot: () => ({ navigation: { items: () => [{ turn: 1, anchorKey }] } }),
    } : undefined }
  }
}

caseTest('CUI2-VISIBILITY-JS-01', 'JS process hiding and rail anchors main/Project, not task', 'the page reconciliation hides process and empty legacy reply seats and aliases/cleans rail anchors in main and Project views, never in task view; the rail mark description is removed only in main/Project; switching main -> Project keeps them hidden and switching to task restores them', async (c) => {
  // Main view.
  {
    let tp
    tp = await createPage(c, {
      htmlMode: 'fake',
      setupDom(state) {
        addFakeChatDom(state, { anchorKey: 'main-anchor' })
        state.conversationBindings = conversationBindings({ [MAIN]: 'main-anchor' })
      },
    })
    await settled(tp)
    await waitFor(tp, () => tp.state.fixture.process.hasAttribute('hidden') && tp.state.fixture.mark.getAttribute('aria-describedby') === null, 'main chat reconciliation')
    assert.equal(tp.state.fixture.legacyEmpty.hasAttribute('hidden'), true, 'main: empty legacy reply seat hidden')
    assert.equal(tp.state.fixture.seat.getAttribute('data-chat-node-key'), 'main-anchor', 'main: reply seat adopts the rail anchor key')
    assert.deepEqual(tp.ui.log.errors, [], 'main: no page errors')
  }
  // Project view (fresh page) uses the approved Project session for the anchor lookup.
  {
    const tp = await createPage(c, {
      htmlMode: 'fake',
      setupDom(state) {
        addFakeChatDom(state, { anchorKey: 'proj-anchor' })
        state.conversationBindings = conversationBindings({ [MAIN]: 'main-anchor', [PROJECT.a]: 'proj-anchor' })
      },
    })
    await settled(tp)
    assert.equal(await tp.openProject({ projectId: 'p_cui2_a', sessionId: PROJECT.a, name: 'Alpha', icon: 'rocket' }), true, 'open project A')
    await tp.ui.settle()
    await waitFor(tp, () => tp.state.fixture.process.hasAttribute('hidden') && tp.state.fixture.seat.getAttribute('data-chat-node-key') === 'proj-anchor' && tp.state.fixture.mark.getAttribute('aria-describedby') === null, 'Project chat reconciliation')
    assert.equal(tp.state.fixture.legacyEmpty.hasAttribute('hidden'), true, 'Project: empty legacy reply seat hidden')
    assert.deepEqual(tp.ui.log.errors, [], 'Project: no page errors')
  }
  // Task view starts without ever showing main: gate protects and openTask shows the task session directly.
  {
    const heldMain = deferred()
    const tp = await createPage(c, {
      htmlMode: 'fake',
      listed: [MAIN, PROJECT.a, TASK.a, TASK.b, OTHER],
      openHandler(id, own) {
        if (id === MAIN) return heldMain.promise
        own.current.set({ key: id })
        return undefined
      },
      setupDom(state) {
        addFakeChatDom(state, { anchorKey: 'task-anchor' })
        state.conversationBindings = conversationBindings({ [MAIN]: 'main-anchor', [TASK.a]: 'task-anchor' })
      },
    })
    await settled(tp)
    await waitFor(tp, () => !statusOf(tp.ui).includes('pending') && !statusOf(tp.ui).includes('failed'), 'gate protected before task open')
    assert.equal(await tp.openTask({ taskId: 't_cui2_a', sessionId: TASK.a, version: 1, status: 'open', closed: false }), true, 'task opens without main ever shown')
    await tp.ui.settle()
    assertTaskShown(tp, TASK.a, 'task A view')
    await tp.ui.settle()
    assert.equal(tp.state.fixture.process.hasAttribute('hidden'), false, 'task: process seat not hidden')
    assert.equal(tp.state.fixture.legacyEmpty.hasAttribute('hidden'), false, 'task: empty legacy reply seat not hidden')
    assert.equal(tp.state.fixture.seat.getAttribute('data-chat-node-key'), 'original-key', 'task: reply seat anchor key untouched')
    assert.equal(tp.state.fixture.mark.getAttribute('aria-describedby'), 'tip1', 'task: rail mark description kept')
    assert.deepEqual(tp.ui.log.errors, [], 'task: no page errors')
  }
  // State transition main -> Project -> task.
  {
    const tp = await createPage(c, {
      htmlMode: 'fake',
      listed: [MAIN, PROJECT.a, TASK.a, TASK.b, OTHER],
      setupDom(state) {
        addFakeChatDom(state, { anchorKey: 'main-anchor' })
        state.conversationBindings = conversationBindings({ [MAIN]: 'main-anchor', [PROJECT.a]: 'main-anchor' })
      },
    })
    await settled(tp)
    await waitFor(tp, () => tp.state.fixture.process.hasAttribute('hidden'), 'main hiding before transition')
    assert.equal(await tp.openProject({ projectId: 'p_cui2_a', sessionId: PROJECT.a, name: 'Alpha', icon: 'rocket' }), true, 'open project A')
    await tp.ui.settle()
    await waitFor(tp, () => tp.state.fixture.process.hasAttribute('hidden') && tp.state.fixture.seat.getAttribute('data-chat-node-key') === 'main-anchor', 'Project view keeps processes hidden')
    assert.equal(await tp.openTask({ taskId: 't_cui2_a', sessionId: TASK.a, version: 1, status: 'open', closed: false }), true, 'open task A')
    await tp.ui.settle()
    await waitFor(tp, () => !tp.state.fixture.process.hasAttribute('hidden') && !tp.state.fixture.legacyEmpty.hasAttribute('hidden') && tp.state.fixture.seat.getAttribute('data-chat-node-key') === 'original-key', 'task view restores hidden seats and anchor key')
  }
})

// ============================================================================ 3. per-session direct-reply boundary and custom bubbles
function projectBoundaryTarget(index, fields = {}) {
  const projectId = fields.projectId ?? ('p_cui2_boundary_' + index)
  const sessionId = fields.sessionId ?? (PROJECT_PREFIX + 'cui2-boundary-' + index)
  return { projectId, sessionId, name: fields.name ?? ('Project ' + index), icon: fields.icon ?? 'folder' }
}

caseTest('CUI2-BOUNDARY-MAIN-01', 'main session route boundary as today', 'the main conversation uses the boundary from GET /api/fishball/session: valid boundary shows legacy sends with seq <= afterSeq and selected direct replies with turn > lastLegacyTurn and seq > afterSeq (BVA at equality), an initial absent or mismatched-session boundary hides ambiguous legacy/direct replies, and sent-phase bubbles always show', async (c) => {
  const tp = await createPage(c, { mainBoundary: boundaryOf(MAIN, 2, 1) })
  await settled(tp)
  const tr = boundaryTranscript()
  const chat = chatFor(tp.ui)
  chat.replace(tr.entries)
  const nodes = chat.nodes()
  const legacy = nodeByText(nodes, COPY.legacy)
  const sent = nodeByText(nodes, COPY.sent)
  const direct = nodeByText(nodes, COPY.direct)
  assert.equal(legacy.data.seq, tr.legacySeq, 'legacy seq')
  assert.equal(sent.data.seq, tr.sentSeq, 'sent seq')
  assert.equal(direct.data.seq, tr.directSeq, 'direct seq')
  const assertVisible = (label, visibleLegacy, visibleDirect) => {
    const bubbles = renderedBubbles(tp.ui, [legacy, sent, direct], MAIN)
    const texts = textsOf(bubbles)
    assert.equal(texts.includes(COPY.sent), true, label + ': sent-phase bubble always visible')
    assert.equal(bubbles.find((b) => b.text === COPY.sent).sent, true, label + ': sent-phase identifies itself')
    assert.equal(texts.includes(COPY.legacy), visibleLegacy, label + ': legacy visibility')
    assert.equal(texts.includes(COPY.direct), visibleDirect, label + ': direct visibility')
    if (visibleDirect) {
      const reply = bubbles.find((b) => b.text === COPY.direct)
      assert.equal(reply.final, true, label + ': direct reply carries the final marker')
      assert.equal(reply.sent, false, label + ': direct reply is not a sent-phase bubble')
    }
    if (visibleLegacy) {
      const reply = bubbles.find((b) => b.text === COPY.legacy)
      assert.equal(reply.final, false, label + ': legacy call is not final')
      assert.equal(reply.sent, false, label + ': legacy call is not sent-phase')
    }
  }
  assertVisible('initial afterSeq 2 / lastLegacyTurn 1', true, true)
  const initial = tp.state.sessionCalls.filter((call) => call.method === 'GET')
  assert.ok(initial.length >= 1 && initial.every((call) => call.hasSessionId === false), 'main GET /api/fishball/session carries no sessionId query')
  const refresh = async (next, label, visibleLegacy, visibleDirect) => {
    tp.state.mainBoundary = next
    const call = await refreshMain(tp)
    assert.equal(call.method, 'GET', label + ': refresh method')
    assert.equal(call.pathname, NAV_PAGE.sessionRoute, label + ': refresh path')
    assert.equal(call.hasSessionId, false, label + ': main refresh has no sessionId query')
    assertVisible(label, visibleLegacy, visibleDirect)
  }
  await refresh(boundaryOf(MAIN, 2, 1), 'legacy seq == afterSeq 2 visible', true, true)
  await refresh(boundaryOf(MAIN, 1, 1), 'legacy seq == afterSeq + 1 hidden', false, true)
  await refresh(boundaryOf(MAIN, 5, 1), 'direct seq == afterSeq 5 hidden', true, false)
  await refresh(boundaryOf(MAIN, 4, 1), 'direct seq == afterSeq + 1 visible', true, true)
  await refresh(boundaryOf(MAIN, 2, 2), 'direct turn == lastLegacyTurn 2 hidden', true, false)
  await refresh(boundaryOf(MAIN, 2, 0), 'direct turn > lastLegacyTurn 0 visible', true, true)
  await refresh(boundaryOf(MAIN, 0, 0), 'afterSeq 0 hides legacy, direct visible', false, true)
  assert.equal(tp.ui.log.errors.length, 0, 'no page errors')
  // Fresh pages: an initial absent or mismatched-session main boundary fails closed for ambiguous replies.
  for (const [label, initial] of [
    ['absent main boundary', null],
    ['mismatched-session main boundary', boundaryOf(PROJECT.a, 2, 1)],
  ]) {
    const fresh = await createPage(c, { mainBoundary: initial })
    await settled(fresh)
    const freshChat = chatFor(fresh.ui)
    freshChat.replace(tr.entries)
    const freshNodes = freshChat.nodes()
    const bubbles = renderedBubbles(fresh.ui, freshNodes, MAIN)
    assert.deepEqual(textsOf(bubbles), [COPY.sent], label + ': only the sent-phase bubble shows')
    assert.equal(bubbles[0].sent, true, label + ': sent-phase identifies itself')
  }
})

caseTest('CUI2-BOUNDARY-PROJECT-01', 'Project own boundary decision table', 'each approved Project conversation fetches its own GET /api/fishball/session?sessionId=<project session id> boundary and classifies legacy sends and selected direct replies against it: legacy seq <= afterSeq shows, direct replies need turn > lastLegacyTurn and seq > afterSeq, equality boundaries behave as today, and sent-phase bubbles always show', async (c) => {
  const rows = [
    ['legacy seq == afterSeq 2 visible', boundaryOf('SID', 2, 1), true, true],
    ['legacy seq == afterSeq + 1 hidden', boundaryOf('SID', 1, 1), false, true],
    ['direct seq == afterSeq 5 hidden', boundaryOf('SID', 5, 1), true, false],
    ['direct seq == afterSeq + 1 visible', boundaryOf('SID', 4, 1), true, true],
    ['direct turn == lastLegacyTurn 2 hidden', boundaryOf('SID', 2, 2), true, false],
    ['afterSeq 2 / lastLegacyTurn 0', boundaryOf('SID', 2, 0), true, true],
    ['afterSeq 6 hides direct, legacy visible', boundaryOf('SID', 6, 0), true, false],
    ['afterSeq 0 hides legacy, direct visible', boundaryOf('SID', 0, 0), false, true],
  ].map(([label, boundary, legacy, direct], index) => {
    const target = projectBoundaryTarget(index)
    return { label, target, boundary, legacy, direct }
  })
  const answers = new Map()
  const listed = [MAIN, ...rows.map((row) => row.target.sessionId), TASK.a, OTHER]
  const tp = await createPage(c, {
    listed,
    sessionHandler(method, url) {
      const sid = url.searchParams.get('sessionId')
      if (sid !== null) return jsonResponse({ sessionId: sid, directReply: answers.get(sid) })
      return jsonResponse({ sessionId: MAIN, directReply: null })
    },
  })
  await settled(tp)
  const tr = boundaryTranscript()
  const chat = chatFor(tp.ui)
  chat.replace(tr.entries)
  const nodes = chat.nodes()
  const legacy = nodeByText(nodes, COPY.legacy)
  const sent = nodeByText(nodes, COPY.sent)
  const direct = nodeByText(nodes, COPY.direct)
  for (const row of rows) {
    const { target, label } = row
    // Boundary answer is shaped for the requested session id.
    answers.set(target.sessionId, { ...row.boundary, sessionId: target.sessionId })
    assert.equal(await tp.openProject(target), true, label + ': valid project opens')
    await tp.ui.settle()
    await waitForSessionCall(tp, (call) => call.method === 'GET' && call.hasSessionId && call.sessionId === target.sessionId, label + ': project boundary fetch')
    assertProjectTarget(tp.target(), target, label + ': target recorded')
    const bubbles = renderedBubbles(tp.ui, [legacy, sent, direct], target.sessionId)
    const texts = textsOf(bubbles)
    assert.equal(bubbles.find((b) => b.text === COPY.sent)?.sent, true, label + ': sent bubble always visible and identifies itself')
    assert.equal(texts.includes(COPY.legacy), row.legacy, label + ': legacy visibility')
    assert.equal(texts.includes(COPY.direct), row.direct, label + ': direct visibility')
    if (row.direct) assert.equal(bubbles.find((b) => b.text === COPY.direct).final, true, label + ': direct reply final marker')
  }
  assert.equal(tp.ui.log.errors.length, 0, 'no page errors')
})

caseTest('CUI2-BOUNDARY-PROJECT-CLOSED-01', 'Project boundary absent/malformed/503/mismatched fails closed', 'an absent, null, malformed, wrong-session, non-OK, unparsable or network-failed project boundary hides legacy sends and selected direct replies for that Project conversation while sent-phase bubbles still show and the approved Project target remains displayed; every scenario also fetched the project session route with its sessionId', async (c) => {
  const scenarios = [
    ['absent directReply', (sid) => jsonResponse({ sessionId: sid })],
    ['null directReply', (sid) => jsonResponse({ sessionId: sid, directReply: null })],
    ['empty boundary object', (sid) => jsonResponse({ sessionId: sid, directReply: {} })],
    ['wrong version', (sid) => jsonResponse({ sessionId: sid, directReply: { ...boundaryOf(sid, 0, 0), version: 2 } })],
    ['boundary for main session', (sid) => jsonResponse({ sessionId: sid, directReply: boundaryOf(MAIN, 0, 0) })],
    ['boundary for another Project session', (sid) => jsonResponse({ sessionId: sid, directReply: boundaryOf(PROJECT_PREFIX + 'cui2-other', 0, 0) })],
    ['afterSeq string', (sid) => jsonResponse({ sessionId: sid, directReply: { ...boundaryOf(sid, 0, 0), afterSeq: '0' } })],
    ['afterSeq fractional', (sid) => jsonResponse({ sessionId: sid, directReply: { ...boundaryOf(sid, 0, 0), afterSeq: 1.5 } })],
    ['afterSeq missing', (sid) => jsonResponse({ sessionId: sid, directReply: { version: 1, sessionId: sid, lastLegacyTurn: 0 } })],
    ['lastLegacyTurn negative', (sid) => jsonResponse({ sessionId: sid, directReply: { ...boundaryOf(sid, 0, 0), lastLegacyTurn: -1 } })],
    ['lastLegacyTurn string', (sid) => jsonResponse({ sessionId: sid, directReply: { ...boundaryOf(sid, 0, 0), lastLegacyTurn: '0' } })],
    ['lastLegacyTurn missing', (sid) => jsonResponse({ sessionId: sid, directReply: { version: 1, sessionId: sid, afterSeq: 0 } })],
    ['response sessionId mismatch', (sid) => jsonResponse({ sessionId: PROJECT_PREFIX + 'cui2-other', directReply: boundaryOf(PROJECT_PREFIX + 'cui2-other', 0, 0) })],
    ['HTTP 503', () => new Response(JSON.stringify({ error: 'unavailable' }), { status: 503, headers: { 'content-type': 'application/json' } })],
    ['unparsable 200 body', () => new Response('not json', { status: 200, headers: { 'content-type': 'text/plain' } })],
    ['network rejection', () => Promise.reject(new TypeError('fbtest: network down'))],
  ]
  const entries = scenarios.map(([label, answer], index) => {
    const target = projectBoundaryTarget(index)
    return { label, answer, target }
  })
  const listed = [MAIN, ...entries.map((entry) => entry.target.sessionId), TASK.a, OTHER]
  const handlers = new Map()
  const tp = await createPage(c, {
    listed,
    sessionHandler(method, url) {
      const sid = url.searchParams.get('sessionId')
      if (sid !== null) return handlers.get(sid)(sid, method, url)
      return jsonResponse({ sessionId: MAIN, directReply: null })
    },
  })
  await settled(tp)
  const tr = boundaryTranscript()
  const chat = chatFor(tp.ui)
  chat.replace(tr.entries)
  const nodes = chat.nodes()
  for (const { label, answer, target } of entries) {
    handlers.set(target.sessionId, answer)
    assert.equal(await tp.openProject(target), true, label + ': valid target opens')
    await tp.ui.settle()
    await waitForSessionCall(tp, (call) => call.method === 'GET' && call.hasSessionId && call.sessionId === target.sessionId, label + ': project session fetch')
    assertProjectShown(tp, target.sessionId, label + ': project target remains displayed')
    assertProjectTarget(tp.target(), target, label + ': project target remains approved')
    const bubbles = renderedBubbles(tp.ui, nodes, target.sessionId)
    const texts = textsOf(bubbles)
    assert.equal(bubbles.find((b) => b.text === COPY.sent)?.sent, true, label + ': sent-phase bubble still shows and identifies itself')
    assert.equal(texts.includes(COPY.legacy), false, label + ': legacy bubble hidden fail-closed')
    assert.equal(texts.includes(COPY.direct), false, label + ': direct reply hidden fail-closed')
  }
  assert.equal(tp.ui.log.errors.length, 0, 'no page errors')
})

caseTest('CUI2-BOUNDARY-ISOLATION-01', 'Project and main boundaries are never shared', 'main and an approved Project keep separate cutover boundaries: a permissive Project boundary does not show main replies when main boundary hides them, and a permissive main boundary does not show Project replies when the Project boundary is absent/hiding; returning to main restores the main boundary result', async (c) => {
  const tr = boundaryTranscript()
  // main boundary hides everything; project boundary permissive.
  {
    const answers = new Map()
    const tp = await createPage(c, {
      mainBoundary: boundaryOf(MAIN, 1, 2),
      sessionHandler(method, url) {
        const sid = url.searchParams.get('sessionId')
        if (sid !== null) return jsonResponse({ sessionId: sid, directReply: answers.get(sid) })
        return jsonResponse({ sessionId: MAIN, directReply: boundaryOf(MAIN, 1, 2) })
      },
    })
    await settled(tp)
    answers.set(PROJECT.a, boundaryOf(PROJECT.a, 2, 1))
    const chat = chatFor(tp.ui)
    chat.replace(tr.entries)
    const nodes = chat.nodes()
    let mainTexts = textsOf(renderedBubbles(tp.ui, nodes, MAIN))
    assert.deepEqual(mainTexts, [COPY.sent], 'main boundary hides ambiguous legacy/direct from the start')
    assert.equal(await tp.openProject({ projectId: 'p_cui2_a', sessionId: PROJECT.a, name: 'Alpha', icon: 'rocket' }), true, 'open project A')
    await tp.ui.settle()
    await waitForSessionCall(tp, (call) => call.method === 'GET' && call.sessionId === PROJECT.a, 'project A boundary fetch')
    const projectTexts = textsOf(renderedBubbles(tp.ui, nodes, PROJECT.a))
    assert.deepEqual(new Set(projectTexts), new Set([COPY.legacy, COPY.sent, COPY.direct]), 'Project uses its permissive own boundary')
    await tp.returnToMain()
    await settled(tp)
    mainTexts = textsOf(renderedBubbles(tp.ui, nodes, MAIN))
    assert.deepEqual(mainTexts, [COPY.sent], 'main boundary remains hiding after return; Project boundary is not reused')
  }
  // main boundary permissive; project boundary hides everything.
  {
    const tp = await createPage(c, {
      mainBoundary: boundaryOf(MAIN, 2, 1),
      sessionHandler(method, url) {
        const sid = url.searchParams.get('sessionId')
        if (sid !== null) return jsonResponse({ sessionId: sid, directReply: boundaryOf(sid, 1, 2) })
        return jsonResponse({ sessionId: MAIN, directReply: boundaryOf(MAIN, 2, 1) })
      },
    })
    await settled(tp)
    const chat = chatFor(tp.ui)
    chat.replace(tr.entries)
    const nodes = chat.nodes()
    const initialMain = textsOf(renderedBubbles(tp.ui, nodes, MAIN))
    assert.deepEqual(new Set(initialMain), new Set([COPY.legacy, COPY.sent, COPY.direct]), 'main permissive boundary shows legacy and direct')
    assert.equal(await tp.openProject({ projectId: 'p_cui2_a', sessionId: PROJECT.a, name: 'Alpha', icon: 'rocket' }), true, 'open project A')
    await tp.ui.settle()
    await waitForSessionCall(tp, (call) => call.method === 'GET' && call.sessionId === PROJECT.a, 'project A boundary fetch')
    const projectTexts = textsOf(renderedBubbles(tp.ui, nodes, PROJECT.a))
    assert.deepEqual(projectTexts, [COPY.sent], 'Project hides ambiguous legacy/direct despite permissive main boundary')
    await tp.returnToMain()
    await settled(tp)
    const afterMain = textsOf(renderedBubbles(tp.ui, nodes, MAIN))
    assert.deepEqual(new Set(afterMain), new Set([COPY.legacy, COPY.sent, COPY.direct]), 'main boundary is restored after return')
    assert.equal(tp.ui.log.errors.length, 0, 'no page errors')
  }
})

caseTest('CUI2-BOUNDARY-REQUESTS-01', 'the project session route URL and method', 'main session route stays GET /api/fishball/session with no sessionId query; each approved Project target fetches GET /api/fishball/session?sessionId=<projectSessionId> only for the approved Project session; invalid targets, syncProjects metadata updates and main refreshes issue no project requests', async (c) => {
  const tp = await createPage(c)
  await settled(tp)
  const mainCalls = () => tp.state.sessionCalls.filter((call) => !call.hasSessionId)
  assert.ok(mainCalls().length >= 1, 'initial main session request recorded')
  for (const call of mainCalls()) {
    assert.equal(call.method, 'GET', 'main route method GET')
    assert.equal(call.pathname, NAV_PAGE.sessionRoute, 'main route path')
    assert.equal(call.sessionId, null, 'main request has no sessionId query')
  }
  const answer = (sid) => jsonResponse({ sessionId: sid, directReply: boundaryOf(sid, 0, 0) })
  tp.state.sessionHandler = (method, url) => {
    const sid = url.searchParams.get('sessionId')
    if (sid !== null) return answer(sid)
    return jsonResponse({ sessionId: MAIN, directReply: boundaryOf(MAIN, 0, 0) })
  }
  assert.equal(await tp.openProject({ projectId: 'p_cui2_a', sessionId: PROJECT.a, name: 'Alpha', icon: 'rocket' }), true, 'open project A')
  await tp.ui.settle()
  await waitForSessionCall(tp, (call) => call.sessionId === PROJECT.a, 'project A session request')
  const callA = tp.state.sessionCalls.find((call) => call.sessionId === PROJECT.a)
  assert.equal(callA.method, 'GET', 'project boundary method GET')
  assert.equal(callA.pathname, NAV_PAGE.sessionRoute, 'project boundary path')
  assert.equal(callA.hasSessionId, true, 'project request carries sessionId query')
  assert.deepEqual(new URL(callA.url).searchParams.getAll('sessionId'), [PROJECT.a], 'exact project session id query')
  assert.equal(new URL(callA.url).searchParams.toString(), 'sessionId=' + encodeURIComponent(PROJECT.a), 'query is only sessionId=<approved project session id>')
  const projectCallsBefore = tp.state.sessionCalls.filter((call) => call.hasSessionId).length
  assert.equal(await tp.openProject({ projectId: 'p_bad', sessionId: PROJECT_PREFIX + 'unlisted', name: 'Bad', icon: 'folder' }), false, 'invalid project target refused')
  await tp.ui.settle()
  assert.equal(tp.state.sessionCalls.filter((call) => call.hasSessionId).length, projectCallsBefore, 'invalid target issues no project session request')
  await tp.syncProjects([{ id: 'p_cui2_a', name: 'Alpha2', icon: 'flag', projectSessionId: PROJECT.a }])
  await tp.ui.settle()
  assert.equal(tp.state.sessionCalls.filter((call) => call.hasSessionId).length, projectCallsBefore, 'syncProjects issues no session request')
  assert.equal(await tp.openProject({ projectId: 'p_cui2_b', sessionId: PROJECT.b, name: 'Beta', icon: 'book' }), true, 'open project B')
  await tp.ui.settle()
  await waitForSessionCall(tp, (call) => call.sessionId === PROJECT.b, 'project B session request')
  const callB = tp.state.sessionCalls.find((call) => call.sessionId === PROJECT.b)
  assert.equal(callB.method, 'GET', 'project B boundary method GET')
  assert.deepEqual(new URL(callB.url).searchParams.getAll('sessionId'), [PROJECT.b], 'project B exact session id query')
  const projectCalls = tp.state.sessionCalls.filter((call) => call.hasSessionId).length
  await tp.returnToMain()
  await settled(tp)
  assert.equal(tp.state.sessionCalls.filter((call) => call.hasSessionId).length, projectCalls, 'return to main issues no project session request')
  const refreshed = await refreshMain(tp)
  assert.equal(refreshed.hasSessionId, false, 'main refresh has no sessionId query')
  assert.equal(refreshed.method, 'GET', 'main refresh method GET')
  assert.equal(tp.state.sessionCalls.filter((call) => call.hasSessionId).length, projectCalls, 'main refresh issues no project session request')
  assert.equal(tp.ui.log.errors.length, 0, 'no page errors')
})

caseTest('CUI2-BUBBLE-SENT-01', 'sent-phase bubbles identify themselves', 'sent-phase fishball-message bubbles show in the active main or approved Project conversation even when its direct-reply boundary is absent, carry data-fishball-sent and not data-fishball-final-step, while legacy and direct phases stay hidden without a matching boundary; with a valid Project boundary legacy/direct show and direct carries data-fishball-final-step', async (c) => {
  const tr = boundaryTranscript()
  const tp = await createPage(c, { mainBoundary: null })
  await settled(tp)
  const chat = chatFor(tp.ui)
  chat.replace(tr.entries)
  const nodes = chat.nodes()
  const legacy = nodeByText(nodes, COPY.legacy)
  const sent = nodeByText(nodes, COPY.sent)
  const direct = nodeByText(nodes, COPY.direct)
  const mainBubbles = renderedBubbles(tp.ui, nodes, MAIN)
  assert.deepEqual(textsOf(mainBubbles), [COPY.sent], 'main with absent boundary shows only the sent-phase bubble')
  assert.equal(mainBubbles[0].sent, true, 'main sent bubble identifies itself with the sent hook')
  assert.equal(mainBubbles[0].final, false, 'main sent bubble is not final')
  assert.equal(mainBubbles[0].source, true, 'bubble keeps text interaction source hook')
  assert.equal(await tp.openProject({ projectId: 'p_cui2_a', sessionId: PROJECT.a, name: 'Alpha', icon: 'rocket' }), true, 'open project A')
  await tp.ui.settle()
  await waitForSessionCall(tp, (call) => call.method === 'GET' && call.sessionId === PROJECT.a, 'project A boundary fetch')
  const projectBubbles = renderedBubbles(tp.ui, nodes, PROJECT.a)
  assert.deepEqual(textsOf(projectBubbles), [COPY.sent], 'project with absent boundary shows only sent bubble')
  assert.equal(projectBubbles[0].sent, true, 'project sent bubble identifies itself')
  assert.equal(projectBubbles[0].final, false, 'project sent bubble is not final')
  assert.deepEqual(textsOf(renderedBubbles(tp.ui, nodes, MAIN)), [], 'main session bubble hidden while Project view is active')
  // Project B with a valid boundary shows legacy and direct phases too.
  tp.state.sessionHandler = (method, url) => {
    const sid = url.searchParams.get('sessionId')
    if (sid !== null) return jsonResponse({ sessionId: sid, directReply: boundaryOf(sid, 2, 1) })
    return jsonResponse({ sessionId: MAIN, directReply: null })
  }
  assert.equal(await tp.openProject({ projectId: 'p_cui2_b', sessionId: PROJECT.b, name: 'Beta', icon: 'flag' }), true, 'open project B')
  await tp.ui.settle()
  await waitForSessionCall(tp, (call) => call.method === 'GET' && call.sessionId === PROJECT.b, 'project B boundary fetch')
  const withBoundary = renderedBubbles(tp.ui, [legacy, sent, direct], PROJECT.b)
  assert.deepEqual(new Set(textsOf(withBoundary)), new Set([COPY.legacy, COPY.sent, COPY.direct]), 'valid Project boundary shows all three phases')
  assert.equal(withBoundary.find((b) => b.text === COPY.sent).sent, true, 'sent hook in valid-boundary Project view')
  assert.equal(withBoundary.find((b) => b.text === COPY.direct).final, true, 'direct reply carries the final marker')
  assert.equal(withBoundary.find((b) => b.text === COPY.legacy).sent, false, 'legacy is not sent-phase')
  assert.equal(withBoundary.find((b) => b.text === COPY.legacy).final, false, 'legacy is not final')
  assert.equal(tp.ui.log.errors.length, 0, 'no page errors')
})

caseTest('CUI2-MANAGER-MESSAGE-SCOPE-01', 'ManagerMessage only active conversational session', 'custom fishball-message bubbles render only in the active conversational session: main in main view, the approved Project session in Project view; main nodes hide in Project view and Project/main/task/other nodes hide when their session is not active; a task target conversation never renders them', async (c) => {
  const tr = boundaryTranscript()
  const tp = await createPage(c, {
    sessionHandler(method, url) {
      const sid = url.searchParams.get('sessionId')
      if (sid !== null) return jsonResponse({ sessionId: sid, directReply: boundaryOf(sid, 2, 1) })
      return jsonResponse({ sessionId: MAIN, directReply: boundaryOf(MAIN, 2, 1) })
    },
  })
  await settled(tp)
  const chat = chatFor(tp.ui)
  chat.replace(tr.entries)
  const nodes = chat.nodes()
  const expected = [COPY.legacy, COPY.sent, COPY.direct]
  assert.deepEqual(new Set(textsOf(renderedBubbles(tp.ui, nodes, MAIN))), new Set(expected), 'main view shows main-session bubbles')
  for (const inactive of [PROJECT.a, TASK.a, OTHER]) {
    assert.deepEqual(textsOf(renderedBubbles(tp.ui, nodes, inactive)), [], inactive + ' bubbles hide in main view')
  }
  assert.equal(await tp.openProject({ projectId: 'p_cui2_a', sessionId: PROJECT.a, name: 'Alpha', icon: 'rocket' }), true, 'open project A')
  await tp.ui.settle()
  await waitForSessionCall(tp, (call) => call.method === 'GET' && call.sessionId === PROJECT.a, 'project A boundary fetch')
  assert.deepEqual(new Set(textsOf(renderedBubbles(tp.ui, nodes, PROJECT.a))), new Set(expected), 'Project view shows approved Project-session bubbles')
  for (const inactive of [MAIN, TASK.a, OTHER]) {
    assert.deepEqual(textsOf(renderedBubbles(tp.ui, nodes, inactive)), [], inactive + ' bubbles hide in Project view')
  }
  assert.equal(await tp.openTask({ taskId: 't_cui2_a', sessionId: TASK.a, version: 1, status: 'open', closed: false }), true, 'open task A')
  await tp.ui.settle()
  assertTaskShown(tp, TASK.a, 'task view shown')
  for (const inactive of [TASK.a, PROJECT.a, OTHER]) {
    assert.deepEqual(textsOf(renderedBubbles(tp.ui, nodes, inactive)), [], inactive + ' bubbles hide in task view')
  }
  assert.equal(tp.ui.log.errors.length, 0, 'no page errors')
})

// ============================================================================ 4. EventSource watching and bubble entrance baseline
caseTest('CUI2-ENTRANCE-01', 'active-session EventSource and bubble entrance baseline', 'EventSource watching follows the active conversational session: main for main view, the approved Project session for Project view, and the manager subscription for task view; pre-existing history is the baseline (no entrance animation) while a post-baseline append animates the new Project bubble once, and returning to main restores the main watch and baseline', async (c) => {
  const mainExisting = sentEvent(1, 1, 'fbtest CUI2 main existing')
  const projExisting = sentEvent(2, 1, 'fbtest CUI2 project existing')
  const mainSource = eventSource([mainExisting])
  const projSource = eventSource([projExisting])
  const taskSource = eventSource([])
  const projBSource = eventSource([])
  const otherSource = eventSource([])
  const tp = await createPage(c, {
    bindings: {
      [MAIN]: mainSource, [PROJECT.a]: projSource, [PROJECT.b]: projBSource,
      [TASK.a]: taskSource, [TASK.b]: eventSource([]), [OTHER]: otherSource,
    },
  })
  await settled(tp)
  assert.ok(mainSource.listenerCount() > 0, 'main view watches main session event source')
  assert.equal(projSource.listenerCount(), 0, 'main view does not watch project session event source')

  const mainChat = chatFor(tp.ui)
  mainChat.replace([mainExisting])
  const existingMain = nodeByText(mainChat.nodes(), 'fbtest CUI2 main existing')
  const projChat = chatFor(tp.ui)
  projChat.replace([projExisting])
  const existingProj = nodeByText(projChat.nodes(), 'fbtest CUI2 project existing')

  const mainRoot = chatRoot(tp, 'cui2-entrance-main')
  const projectRoot = chatRoot(tp, 'cui2-entrance-project')
  const backRoot = chatRoot(tp, 'cui2-entrance-back')
  c.after(() => { mainRoot.unmount(); projectRoot.unmount(); backRoot.unmount() })
  await mainRoot.show([existingMain], MAIN)
  assertResting(mainRoot.elementFor(existingMain), 'main baseline pre-existing bubble')

  assert.equal(await tp.openProject({ projectId: 'p_cui2_a', sessionId: PROJECT.a, name: 'Alpha', icon: 'rocket' }), true, 'open project A')
  await tp.ui.settle()
  assert.ok(projSource.listenerCount() > 0, 'Project view watches approved Project session event source')
  assert.equal(mainSource.listenerCount(), 0, 'Project view releases main session event source watch')
  await projectRoot.show([existingProj], PROJECT.a)
  assertResting(projectRoot.elementFor(existingProj), 'Project baseline pre-existing bubble')

  const projNew = sentEvent(30, 2, 'fbtest CUI2 project new')
  projSource.append(projNew)
  projChat.append([projNew])
  const newProjNode = nodeByText(projChat.nodes(), 'fbtest CUI2 project new')
  await projectRoot.show([existingProj, newProjNode], PROJECT.a)
  assertResting(projectRoot.elementFor(existingProj), 'Project pre-existing bubble stays at rest')
  assertAnimating(projectRoot.elementFor(newProjNode), 'Project post-baseline live bubble')

  // A main-session append while Project view is active is not watched by the page.
  const mainWhileProject = sentEvent(40, 2, 'fbtest CUI2 main while project')
  mainSource.append(mainWhileProject)
  mainChat.append([mainWhileProject])
  const whileNode = nodeByText(mainChat.nodes(), 'fbtest CUI2 main while project')
  assert.equal(mainSource.listenerCount(), 0, 'main event source stays unwatched in Project view')

  await tp.returnToMain()
  await settled(tp)
  assertMain(tp, 'return to main')
  assert.ok(mainSource.listenerCount() > 0, 'return to main restores main session event source watch')
  assert.equal(projSource.listenerCount(), 0, 'return to main releases Project event source watch')
  await backRoot.show([existingMain, whileNode], MAIN)
  assertResting(backRoot.elementFor(existingMain), 'main existing bubble at rest after return')
  assertResting(backRoot.elementFor(whileNode), 'main history that arrived while unwatched is baseline, not animated')
  const mainAfter = sentEvent(41, 3, 'fbtest CUI2 main after return')
  mainSource.append(mainAfter)
  mainChat.append([mainAfter])
  const afterNode = nodeByText(mainChat.nodes(), 'fbtest CUI2 main after return')
  await backRoot.show([existingMain, whileNode, afterNode], MAIN)
  assertAnimating(backRoot.elementFor(afterNode), 'main post-baseline live bubble after return')
  assertResting(backRoot.elementFor(whileNode), 'main earlier history node remains at rest')

  // Task view keeps the existing manager-history subscription (unchanged task behavior).
  assert.equal(await tp.openTask({ taskId: 't_cui2_a', sessionId: TASK.a, version: 1, status: 'open', closed: false }), true, 'open task A')
  await tp.ui.settle()
  assertTaskShown(tp, TASK.a, 'task view')
  assert.ok(mainSource.listenerCount() > 0, 'task view keeps main session event source watched as before')
  assert.equal(taskSource.listenerCount(), 0, 'task view does not switch EventSource watching to the task session')
  assert.equal(tp.ui.log.errors.length, 0, 'no page errors')
})

// ============================================================================ 5. sender presentation and syncProjects live metadata
caseTest('CUI2-SYNC-PROJECTS-01', 'live Project metadata updates', 'openProjectSession initial name/icon honors valid target metadata; syncProjects updates the approved Project target name/icon live from records without changing its verified session or calling openSession; blank names are ignored, unknown icons become folder, mismatched projectSessionId records do not alter the verified session, and unrelated records leave the target alone', async (c) => {
  const tp = await createPage(c)
  await settled(tp)
  const targetA = { projectId: 'p_cui2_a', sessionId: PROJECT.a, name: 'Alpha', icon: 'rocket' }
  assert.equal(await tp.openProject(targetA), true, 'open project A')
  await tp.ui.settle()
  assertProjectTarget(tp.target(), targetA, 'initial valid metadata honored')
  const opens = [...tp.state.opens]
  await tp.syncProjects([{ id: 'p_cui2_a', name: 'Beta', icon: 'flag', projectSessionId: PROJECT.a }])
  await tp.ui.settle()
  assertProjectTarget(tp.target(), { projectId: 'p_cui2_a', sessionId: PROJECT.a, name: 'Beta', icon: 'flag' }, 'live sync updates name and icon')
  assert.deepEqual(tp.state.opens, opens, 'syncProjects does not call openSession')
  assertProjectShown(tp, PROJECT.a, 'verified Project session unchanged')
  await tp.syncProjects([{ id: 'p_cui2_a', name: '   ', icon: 'book' }])
  await tp.ui.settle()
  assert.equal(tp.target().name, 'Beta', 'blank Project name is ignored and keeps the live name')
  assert.equal(tp.target().sessionId, PROJECT.a, 'blank name record keeps verified session')
  await tp.syncProjects([{ id: 'p_cui2_a', name: 'Gamma', icon: 'not-an-icon', projectSessionId: PROJECT.b }])
  await tp.ui.settle()
  assert.equal(tp.target().projectId, 'p_cui2_a', 'record id still matches target')
  assert.equal(tp.target().sessionId, PROJECT.a, 'mismatched projectSessionId does not change the verified session')
  assert.equal(tp.target().icon, 'folder', 'unknown icon falls back to folder')
  assertProjectShown(tp, PROJECT.a, 'still displayed on verified session A')
  assert.deepEqual(tp.state.opens, opens, 'no navigation from metadata sync')
  await tp.syncProjects([{ id: 'p_other', name: 'Other', icon: 'rocket', projectSessionId: PROJECT.b }, { id: 'p_cui2_a', name: 'Live', icon: 'book', projectSessionId: PROJECT.a }, null, {}])
  await tp.ui.settle()
  assert.equal(tp.target().projectId, 'p_cui2_a', 'unrelated or malformed records leave the target alone')
  assert.equal(tp.target().sessionId, PROJECT.a, 'unrelated records leave verified session alone')
  await tp.returnToMain()
  await settled(tp)
  assert.equal(await tp.openProject({ projectId: 'p_cui2_b', sessionId: PROJECT.b, name: 'Delta', icon: 'spaceship' }), true, 'open project B with invalid initial icon')
  await tp.ui.settle()
  assertProjectTarget(tp.target(), { projectId: 'p_cui2_b', sessionId: PROJECT.b, name: 'Delta', icon: 'folder' }, 'invalid initial icon defaults to folder')
  assert.equal(tp.ui.log.errors.length, 0, 'no page errors')
})

caseTest('CUI2-SYNC-DISAPPEAR-01', 'a shown Project disappears', 'syncProjects with a list that no longer carries the shown Project (deleted) returns to main, like an archived one: main opened once, no Project target; a later record does not bring it back; a list without a Project that is not shown changes nothing', async (c) => {
  const tp = await createPage(c)
  await settled(tp)
  const [alpha, beta] = [{ id: 'p_cui2_a', name: 'Alpha', icon: 'rocket', projectSessionId: PROJECT.a }, { id: 'p_cui2_b', name: 'Beta', icon: 'flag', projectSessionId: PROJECT.b }]
  await tp.syncProjects([alpha, beta])
  assert.equal(await tp.openProject({ projectId: 'p_cui2_a', sessionId: PROJECT.a, name: 'Alpha', icon: 'rocket' }), true, 'open project A')
  await tp.ui.settle()
  assertProjectShown(tp, PROJECT.a, 'A shown')
  const opens = [...tp.state.opens]
  await tp.syncProjects([alpha])
  await tp.ui.settle()
  assertProjectShown(tp, PROJECT.a, 'another Project disappeared')
  assert.deepEqual(tp.state.opens, opens, 'nothing opened for it')
  await tp.syncProjects([beta])
  await tp.ui.settle()
  assertMain(tp, 'the shown Project disappeared')
  assert.deepEqual(tp.state.opens, [...opens, MAIN], 'main opened once')
  await tp.syncProjects([alpha, beta])
  await tp.ui.settle()
  assertMain(tp, 'a later record does not bring it back')
  assert.deepEqual(tp.state.opens, [...opens, MAIN], 'and opens nothing')
  assert.equal(tp.ui.log.errors.length, 0, 'no page errors')
})
caseTest('CUI2-SYNC-DISAPPEAR-02', 'latest selection wins', 'A\'s open is still pending when the owner opens B: a list without A changes nothing of B; A\'s late end changes nothing either; a list without a Project whose open is still pending returns to main and its late end does not show it as approved', async (c) => {
  const pending = new Map()
  const tp = await createPage(c, { openHandler(id, own) { const held = pending.get(id); if (held) return held.promise; own.current.set({ key: id }); return undefined } })
  await settled(tp)
  const records = { a: { id: 'p_cui2_a', name: 'Alpha', projectSessionId: PROJECT.a }, b: { id: 'p_cui2_b', name: 'Beta', projectSessionId: PROJECT.b } }
  await tp.syncProjects([records.a, records.b])
  pending.set(PROJECT.a, deferred())
  const openingA = tp.openProject({ projectId: 'p_cui2_a', sessionId: PROJECT.a })
  await tp.ui.settle()
  assert.equal(await tp.openProject({ projectId: 'p_cui2_b', sessionId: PROJECT.b }), true, 'B opens')
  await tp.syncProjects([records.b])
  await tp.ui.settle()
  assertProjectShown(tp, PROJECT.b, 'A disappeared')
  pending.get(PROJECT.a).reject(new Error('fbtest: too late'))
  await openingA
  await tp.ui.settle()
  assertProjectShown(tp, PROJECT.b, 'A\'s late end')
  assert.equal(tp.target()?.projectId, 'p_cui2_b')
  await tp.syncProjects([records.a, records.b])
  pending.set(PROJECT.a, deferred())
  const again = tp.openProject({ projectId: 'p_cui2_a', sessionId: PROJECT.a })
  await tp.ui.settle()
  await tp.syncProjects([records.b])
  await tp.ui.settle()
  assertMain(tp, 'A disappeared while it was opening')
  pending.get(PROJECT.a).resolve()
  await again
  await tp.ui.settle()
  assertMain(tp, 'its late end')
  assert.equal(tp.ui.log.errors.length, 0, 'no page errors')
})
caseTest('CUI2-ONPROJECTS-01', 'followers of the records', 'fishballPageView.onProjects(listener) is called once after each syncProjects that brought a list, when projectRecord already answers from it; not for a call without a list; not after its unsubscribe, which leaves the others; unsubscribing twice is harmless', async (c) => {
  const tp = await createPage(c)
  await settled(tp)
  const service = tp.view()
  assert.equal(typeof service?.onProjects, 'function', 'fishballPageView.onProjects is a function')
  const heard = { one: [], two: [] }
  const off = service.onProjects(() => heard.one.push(service.projectRecord('p_cui2_a')?.name))
  service.onProjects(() => heard.two.push(service.projectRecord('p_cui2_a')?.archived))
  const alpha = { id: 'p_cui2_a', name: 'Alpha', icon: 'rocket', projectSessionId: PROJECT.a, archived: false }
  await tp.syncProjects([alpha])
  await tp.syncProjects([{ ...alpha, name: 'Alpha Two', archived: true }])
  assert.deepEqual(heard, { one: ['Alpha', 'Alpha Two'], two: [false, true] })
  for (const nothing of [undefined, null, 'x']) await tp.syncProjects(nothing)
  assert.deepEqual([heard.one.length, heard.two.length], [2, 2], 'no list, no call')
  off()
  off()
  await tp.syncProjects([alpha])
  assert.deepEqual([heard.one.length, heard.two], [2, [false, true, false]], 'only the other one')
})

// ============================================================================ the shown Project goes while main cannot be selected (final review, 15)
const GONE = Object.freeze({ alpha: { id: 'p_cui2_a', name: 'Alpha', projectSessionId: PROJECT.a }, beta: { id: 'p_cui2_b', name: 'Beta', projectSessionId: PROJECT.b } })
const LEAVES = Object.freeze({ deleted: [GONE.beta], archived: [{ ...GONE.alpha, archived: true }, GONE.beta] })
const SESSIONS = Object.freeze([MAIN, PROJECT.a, PROJECT.b, TASK.a, OTHER])
/** Why main cannot be selected: `block(tp, true)` begins it, `block(tp, false)` ends it. */
const BLOCKS = Object.freeze({
  'main is not in DSH\'s session list': (tp, on) => tp.state.list.set(catalog(SESSIONS.filter((id) => !on || id !== MAIN))),
  'the shortcut check runs again': (tp, on) => tp.holdShortcuts(on),
})
/** A page showing Project A, whose shortcut config can be loading again (`holdShortcuts`). */
async function pageShowingA(c) {
  let held = false
  const listeners = new Set()
  const tp = await createPage(c, {
    listed: SESSIONS,
    prepare(_page, ctx) {
      const { config, catalog: commands } = ctx.shortcuts
      const heard = (source) => (listener) => { listeners.add(listener); const off = source.subscribe(listener); return () => { listeners.delete(listener); off() } }
      ctx.shortcuts.config = { getSnapshot: () => (held ? { ...config.getSnapshot(), status: NAV_PAGE.loading } : config.getSnapshot()), subscribe: heard(config) }
      ctx.shortcuts.catalog = { getSnapshot: () => commands.getSnapshot(), subscribe: heard(commands) }
    },
  })
  tp.holdShortcuts = (on) => { held = on; for (const listener of [...listeners]) listener() }
  await settled(tp)
  await tp.syncProjects([GONE.alpha, GONE.beta])
  assert.equal(await tp.openProject({ projectId: GONE.alpha.id, sessionId: PROJECT.a }), true, 'harness: A opens')
  await tp.ui.settle()
  assertProjectShown(tp, PROJECT.a, 'harness: A')
  return tp
}
for (const [why, block] of Object.entries(BLOCKS)) for (const [how, records] of Object.entries(LEAVES)) caseTest('CUI2-SYNC-BLOCKED-01', how + ', ' + why, 'the shown Project is ' + how + ' while ' + why + ': nothing is opened and the Project is not approved any more; as soon as main can be selected the page shows it by itself, opened once', async (c) => {
  const tp = await pageShowingA(c)
  const opens = [...tp.state.opens]
  block(tp, true)
  await tp.ui.settle()
  await tp.syncProjects(records)
  await tp.ui.settle()
  assert.deepEqual(tp.state.opens, opens, 'nothing is opened while main cannot be')
  assert.equal(tp.target(), null, 'no Project target')
  assertUnready(tp, 'while main cannot be selected')
  block(tp, false)
  await until(async () => { await tp.ui.settle(); return tp.mainView() }, 2000, 10)
  assertMain(tp, 'main can be selected again')
  await tp.syncProjects(records)
  await tp.ui.settle()
  assert.deepEqual(tp.state.opens, [...opens, MAIN], 'main opened once')
  assert.equal(tp.ui.log.errors.length, 0, 'no page errors')
})
// Only while main is not listed: the page refuses every open while its shortcut check runs (CUI2-OPEN-GATE-01).
for (const [what, open, assertShown, sessionId] of [
  ['another Project', (tp) => tp.openProject({ projectId: GONE.beta.id, sessionId: PROJECT.b }), assertProjectShown, PROJECT.b],
  ['a task', (tp) => tp.openTask({ taskId: 't_cui2', sessionId: TASK.a }), assertTaskShown, TASK.a],
]) caseTest('CUI2-SYNC-BLOCKED-02', 'the owner opens ' + what + ' meanwhile', 'the shown Project is deleted while main is not in DSH\'s session list and the owner opens ' + what + ': it stays shown when main is listed again, main is not opened', async (c) => {
  const tp = await pageShowingA(c)
  const block = BLOCKS['main is not in DSH\'s session list']
  block(tp, true)
  await tp.syncProjects(LEAVES.deleted)
  await tp.ui.settle()
  assert.equal(await open(tp), true, 'the owner\'s choice opens')
  await tp.ui.settle()
  assertShown(tp, sessionId, 'chosen')
  const opens = [...tp.state.opens]
  block(tp, false)
  await tp.ui.settle()
  assertShown(tp, sessionId, 'main is listed again')
  assert.deepEqual(tp.state.opens, opens, 'main is not opened')
})

// ============================================================================ a DSH page the owner opened stays (joint review, B5)
const PANEL = 'fbtest-plugins'
/** The owner opens a DSH page beside the conversation (Plugins), or closes it (null). */
const ownerPanel = async (tp, id) => { tp.state.ctx.layout.selectPanel(id); await tp.ui.settle() }
const panelOf = (tp) => tp.state.ctx.layout.panelInfo.getSnapshot().activePanelId
/** The page keeps the owner's panel and opens nothing; once it is closed main is shown, opened once. */
async function mainAfterPanel(tp, opens) {
  assert.equal(panelOf(tp), PANEL, 'the panel stays open')
  assert.deepEqual(tp.state.opens, opens, 'main is not opened behind it')
  await ownerPanel(tp, null)
  assertMain(tp, 'the panel was closed')
  await ownerPanel(tp, PANEL)
  await ownerPanel(tp, null)
  assertMain(tp, 'another panel later')
  assert.deepEqual(tp.state.opens, [...opens, MAIN], 'main opened once')
  assert.equal(tp.ui.log.errors.length, 0, 'no page errors')
}
for (const [why, block] of Object.entries(BLOCKS)) caseTest('CUI2-SYNC-PANEL-01', why, 'the shown Project is deleted while ' + why + ' and the owner opens a DSH page: when main can be selected again the page stays and main is not opened; once the owner closes it main is shown, opened once', async (c) => {
  const tp = await pageShowingA(c)
  const opens = [...tp.state.opens]
  block(tp, true)
  await tp.syncProjects(LEAVES.deleted)
  await tp.ui.settle()
  await ownerPanel(tp, PANEL)
  block(tp, false)
  await tp.ui.settle()
  await tp.syncProjects(LEAVES.deleted)
  await tp.ui.settle()
  await mainAfterPanel(tp, opens)
})
for (const [how, records] of Object.entries(LEAVES)) caseTest('CUI2-SYNC-PANEL-02', how, 'a DSH page is open when the shown Project is ' + how + ', main selectable all the time: the page stays and main is not opened; once the owner closes it main is shown, opened once', async (c) => {
  const tp = await pageShowingA(c)
  const opens = [...tp.state.opens]
  await ownerPanel(tp, PANEL)
  await tp.syncProjects(records)
  await tp.ui.settle()
  assert.equal(tp.target(), null, 'no Project target')
  await mainAfterPanel(tp, opens)
})
caseTest('CUI2-SYNC-PANEL-03', 'the owner opens a Project instead', 'the shown Project is deleted behind an open DSH page and the owner opens another Project: that one is shown and the DSH page closed; main is not opened, nor when a DSH page is opened and closed later', async (c) => {
  const tp = await pageShowingA(c)
  const opens = [...tp.state.opens]
  await ownerPanel(tp, PANEL)
  await tp.syncProjects(LEAVES.deleted)
  await tp.ui.settle()
  assert.equal(await tp.openProject({ projectId: GONE.beta.id, sessionId: PROJECT.b }), true, 'B opens')
  await tp.ui.settle()
  assertProjectShown(tp, PROJECT.b, 'chosen')
  assert.equal(panelOf(tp), null, 'the DSH page is closed')
  await ownerPanel(tp, PANEL)
  await ownerPanel(tp, null)
  assertProjectShown(tp, PROJECT.b, 'after another DSH page')
  assert.deepEqual(tp.state.opens, [...opens, PROJECT.b], 'main is not opened')
})
caseTest('CUI2-SYNC-PANEL-04', 'an ordinary DSH page', 'a DSH page opened and closed over a shown Project, then over main: the same conversation is there again and nothing is opened', async (c) => {
  const tp = await pageShowingA(c)
  for (const [label, assertShown] of [['a shown Project', () => assertProjectShown(tp, PROJECT.a, 'a shown Project')], ['main', () => assertMain(tp, 'main')]]) {
    if (label === 'main') { await tp.returnToMain(); await tp.ui.settle() }
    assertShown()
    const opens = [...tp.state.opens]
    await ownerPanel(tp, PANEL)
    assert.equal(panelOf(tp), PANEL, label + ': it stays open')
    await ownerPanel(tp, null)
    assertShown()
    assert.deepEqual(tp.state.opens, opens, label + ': nothing is opened')
  }
})

// ============================================================================ an archived Project cannot be opened (W3)
/** What an open would change: the shown session, the panel, the approval, DSH's opens. */
const standing = (tp, panels) => ({ current: tp.current(), ready: tp.ready(), mainView: tp.mainView(), target: tp.target(), opens: [...tp.state.opens], panels: [...panels] })
for (const [how, archivedBy] of Object.entries({ 'the board\'s record': 'record', 'DSH\'s archived list alone': 'dsh' })) caseTest('CUI2-OPEN-ARCHIVED-01', how, 'openProjectSession of a Project archived by ' + how + ' answers false and changes nothing (shown session, panel, approval; DSH\'s openSession is not called), from main\'s, another Project\'s and a task\'s view; unarchived it opens', async (c) => {
  const panels = []
  const archived = store({ archivedSessionIds: [] })
  const tp = await createPage(c, {
    prepare(_page, ctx) {
      const { get } = ctx
      const workspaces = { list: archived }
      ctx.workspaces = workspaces
      ctx.get = (name) => (name === 'workspaces' ? workspaces : typeof get === 'function' ? get.call(ctx, name) : ctx[name])
      const { selectPanel } = ctx.layout
      ctx.layout.selectPanel = (...args) => { panels.push(args[0]); return selectPanel?.apply(ctx.layout, args) }
    },
  })
  await settled(tp)
  const records = (isArchived) => [
    { id: 'p_cui2_a', name: 'Alpha', projectSessionId: PROJECT.a, archived: false },
    { id: 'p_cui2_b', name: 'Beta', projectSessionId: PROJECT.b, archived: isArchived && archivedBy === 'record' },
  ]
  const archive = async (on) => {
    if (archivedBy === 'dsh') archived.set({ archivedSessionIds: on ? [PROJECT.b] : [] })
    await tp.syncProjects(records(on))
    await tp.ui.settle()
  }
  const target = { projectId: 'p_cui2_b', sessionId: PROJECT.b, name: 'Beta', icon: 'flag' }
  await archive(true)
  const views = {
    main: async () => {},
    'another Project': async () => assert.equal(await tp.openProject({ projectId: 'p_cui2_a', sessionId: PROJECT.a }), true),
    'a task': async () => assert.equal(await tp.openTask({ taskId: 't_cui2', sessionId: TASK.a }), true),
  }
  for (const [label, show] of Object.entries(views)) {
    await show()
    await tp.ui.settle()
    const before = standing(tp, panels)
    assert.equal(before.ready, true, 'harness: ' + label + ' is shown')
    assert.equal(await tp.openProject(target), false, label + ': refused')
    await tp.ui.settle()
    assert.deepEqual(standing(tp, panels), before, label + ': nothing changed')
  }
  await archive(false)
  assert.equal(await tp.openProject(target), true, 'unarchived')
  await tp.ui.settle()
  assertProjectShown(tp, PROJECT.b, 'unarchived')
  assert.equal(tp.ui.log.errors.length, 0, 'no page errors')
})

// ============================================================================ DSH drops its selection and shows nothing (W3)
const DROPS = Object.freeze({
  'throws': () => { throw new Error('fbtest: openSession threw') },
  'returns without showing it': () => undefined,
  'rejects': () => Promise.reject(new Error('fbtest: openSession rejected')),
  'resolves without showing it': () => Promise.resolve(),
  'rejects later': () => new Promise((_resolve, reject) => setTimeout(reject, 20, new Error('fbtest: openSession rejected later'))),
})
for (const [how, end] of Object.entries(DROPS)) caseTest('CUI2-OPEN-DROPPED-01', how, 'DSH drops its main selection while opening a Project and then ' + how + ', nothing is shown: openProjectSession answers false and the page shows main, never no view; from main\'s, another Project\'s and a task\'s view; the next open works', async (c) => {
  let dropping = false
  const tp = await createPage(c, {
    openHandler(id, own) {
      if (dropping && id === PROJECT.b) { own.current.set({ key: null }); return end() }
      own.current.set({ key: id })
      return undefined
    },
  })
  await settled(tp)
  const target = { projectId: 'p_cui2_b', sessionId: PROJECT.b, name: 'Beta', icon: 'flag' }
  for (const [label, show] of Object.entries({
    main: async () => {},
    'another Project': async () => assert.equal(await tp.openProject({ projectId: 'p_cui2_a', sessionId: PROJECT.a }), true),
    'a task': async () => assert.equal(await tp.openTask({ taskId: 't_cui2', sessionId: TASK.a }), true),
  })) {
    await show()
    await tp.ui.settle()
    dropping = true
    assert.equal(await tp.openProject(target), false, label + ': refused')
    await tp.ui.settle()
    dropping = false
    assertMain(tp, label)
  }
  assert.equal(await tp.openProject(target), true, 'the next open')
  await tp.ui.settle()
  assertProjectShown(tp, PROJECT.b, 'the next open')
  assert.equal(tp.ui.log.errors.length, 0, 'no page errors')
})
caseTest('CUI2-OPEN-DROPPED-02', 'latest selection wins', 'DSH drops its selection while opening A, still pending; the owner opens B; A then fails: B stays shown and main is not opened', async (c) => {
  const held = deferred()
  const tp = await createPage(c, { openHandler(id, own) { if (id === PROJECT.a) { own.current.set({ key: null }); return held.promise } own.current.set({ key: id }); return undefined } })
  await settled(tp)
  const openingA = tp.openProject({ projectId: 'p_cui2_a', sessionId: PROJECT.a })
  await tp.ui.settle()
  assert.equal(await tp.openProject({ projectId: 'p_cui2_b', sessionId: PROJECT.b }), true, 'B opens')
  const opens = [...tp.state.opens]
  held.reject(new Error('fbtest: too late'))
  await openingA
  await tp.ui.settle()
  assertProjectShown(tp, PROJECT.b, 'B')
  assert.deepEqual(tp.state.opens, opens, 'nothing else opened')
})

// ============================================================================ browser presentation rows
caseTest('CUI2-SENDER-BROWSER-01', 'Project sender name/icon in the existing Fishball seat', 'main keeps the Fishball name and fish avatar; an approved Project conversation shows its live Project name and icon in the same avatar/name seat, with the same row/bubble/avatar/name geometry (no Project-only layout); owner rows stay bubble-only with no avatar or name; syncProjects changes the name and icon drawing live without re-registering slots; returning to main restores the Fishball sender', async (c) => {
  if (!hasChrome()) { c.skip('no Chromium binary'); return }
  const tp = await createPage(c, { htmlMode: 'captured' })
  await settled(tp)
  const registrations = tp.ui.log.registrations.length
  assert.equal(tp.state.document.adoptedStyleSheets.length, 1, 'page styles live in the existing constructed stylesheet')
  const mainMeasured = await measurePresentation(rootSnapshot(tp))
  assert.equal(unquote(mainMeasured.reply.after.content), AVATAR.name, 'main sender name is Fishball')
  assert.ok(mainMeasured.reply.before.maskSvg && mainMeasured.reply.before.maskSvg.includes(AVATAR.fish.body), 'main avatar mask is the Fishball fish')
  assert.ok(mainMeasured.reply.before.backgroundSvg && mainMeasured.reply.before.backgroundSvg.includes(AVATAR.fish.eye), 'main avatar has the Fishball eye layer')
  assert.equal(noneLike(mainMeasured.owner.before.content), true, 'main owner row has no avatar ::before')
  assert.equal(mainMeasured.owner.before.mask, 'none', 'main owner row has no avatar mask')
  assert.ok(noneLike(mainMeasured.owner.after.content), 'main owner row has no name ::after')
  assert.notEqual(mainMeasured.owner.display, 'none', 'main owner row remains visible')

  assert.equal(await tp.openProject({ projectId: 'p_cui2_a', sessionId: PROJECT.a, name: 'Alpha', icon: 'rocket' }), true, 'open project A')
  await tp.ui.settle()
const alphaSnap = rootSnapshot(tp)
  const alphaMeasured = await measurePresentation(alphaSnap)
  assert.ok(unquote(alphaMeasured.reply.after.content).includes('Alpha'), 'Project name Alpha in the existing name seat: ' + JSON.stringify(alphaMeasured.reply.after.content) + ' attrs=' + JSON.stringify(alphaSnap.attrs) + ' style=' + JSON.stringify(alphaSnap.style) + ' before=' + JSON.stringify(alphaMeasured.reply.before))
  assert.notEqual(unquote(alphaMeasured.reply.after.content), unquote(mainMeasured.reply.after.content), 'Project name replaces the main sender name')
  assert.equal(avatarPainted(alphaMeasured.reply.before), true, 'Project icon paints the existing avatar seat')
  assert.notEqual(avatarSignature(alphaMeasured.reply.before), avatarSignature(mainMeasured.reply.before), 'Project icon drawing differs from the Fishball fish')
  // No Project-only layout: the same row and bubble seat geometry as main.
  assert.equal(alphaMeasured.reply.row, mainMeasured.reply.row, 'Project row geometry/display equals main')
  assert.equal(alphaMeasured.reply.before.box, mainMeasured.reply.before.box, 'Project avatar seat box equals main')
  assert.equal(alphaMeasured.reply.after.box, mainMeasured.reply.after.box, 'Project name seat box equals main')
  assert.deepEqual(alphaMeasured.reply.bubble, mainMeasured.reply.bubble, 'Project bubble style equals main')
  assert.deepEqual(alphaMeasured.owner, mainMeasured.owner, 'Project view leaves owner rows bubble-only and unchanged')
  assert.equal(tp.ui.log.registrations.length, registrations, 'opening Project registers no new slots')

  await tp.syncProjects([{ id: 'p_cui2_a', name: 'Beta', icon: 'flag', projectSessionId: PROJECT.a }])
  await tp.ui.settle()
  assertProjectTarget(tp.target(), { projectId: 'p_cui2_a', sessionId: PROJECT.a, name: 'Beta', icon: 'flag' }, 'live target metadata')
  const betaMeasured = await measurePresentation(rootSnapshot(tp))
  assert.ok(unquote(betaMeasured.reply.after.content).includes('Beta'), 'live Project name Beta in the existing name seat: ' + betaMeasured.reply.after.content)
  assert.notEqual(avatarSignature(betaMeasured.reply.before), avatarSignature(alphaMeasured.reply.before), 'live icon update changes the avatar drawing')
  assert.equal(betaMeasured.reply.row, mainMeasured.reply.row, 'live Project update keeps row geometry')
  assert.deepEqual(betaMeasured.reply.bubble, mainMeasured.reply.bubble, 'live Project update keeps bubble style')
  assert.equal(tp.ui.log.registrations.length, registrations, 'live Project update registers no new slots')

  await tp.returnToMain()
  await settled(tp)
  const backMeasured = await measurePresentation(rootSnapshot(tp))
  assert.equal(unquote(backMeasured.reply.after.content), AVATAR.name, 'returning to main restores Fishball sender name')
  assert.equal(avatarSignature(backMeasured.reply.before), avatarSignature(mainMeasured.reply.before), 'returning to main restores Fishball avatar drawing')
  assert.equal(tp.ui.log.errors.length, 0, 'no page errors')
})

// ============================================================================ owner rows stay bubble-only
// W13 regression boundary: in a Fishball conversation (main and approved Project) DSH's native owner
// row (user) and steering owner row draw only their bubble. The page adds no avatar seat, sender name or
// Owner/You identity label to them, keeps the existing owner bubble rule, and leaves the reply avatar/name
// seat intact. The reference row sits outside main.conversation, so it carries no page row rule; its
// computed style is the untouched baseline the owner and steering bubbles/rows must still match.
const OWNER_REGRESSION = Object.freeze({
  message: Object.freeze({ owner: 'fbtest user bubble text', steering: 'fbtest steering bubble text' }),
  row: Object.freeze({ owner: 'owner', steering: 'steering', reply: 'reply', reference: 'reference', plain: 'plain' }),
  labelPattern: /\b(?:owner|you)\b/i,
  rule: '[data-fishball-page] [data-slot="main.conversation"] [data-chat-flow-kind="user"] [class$="_bubble"]{background:var(--dsw-specific-bubble);box-shadow:inset 0 0 0 .5px var(--dsw-alias-border-l2)}',
})
const ownerRowFixture = (name, kind, text) =>
  '<div data-fbtest-row="' + name + '" data-chat-flow-kind="' + kind + '" data-chat-turn="1">' +
  '<div data-slot="conversation.chat.node" style="display:contents"><div data-fbtest-bubble data-message-bubble="" class="fbtest_bubble"><div><p>' + text + '</p></div></div></div></div>'
const OWNER_REGRESSION_BODY = '<div data-slot="main.conversation">' +
  MESSAGE_ROW_FIXTURE +
  ownerRowFixture(OWNER_REGRESSION.row.owner, 'user', OWNER_REGRESSION.message.owner) +
  ownerRowFixture(OWNER_REGRESSION.row.steering, 'steering', OWNER_REGRESSION.message.steering) +
  '</div>' +
  '<div data-fbtest-row="' + OWNER_REGRESSION.row.reference + '"><div data-fbtest-bubble class="fbtest_bubble" style="background:var(--dsw-specific-bubble);box-shadow:inset 0 0 0 .5px var(--dsw-alias-border-l2)"></div></div>' +
  '<div data-fbtest-row="' + OWNER_REGRESSION.row.plain + '"><div data-fbtest-bubble class="fbtest_bubble"></div></div>'
const OWNER_REGRESSION_PROBE = String(function probeOwnerRows() {
  const decode = (value) => {
    const m = /url\("?((?:data|https?):[^")]*)"?\)/.exec(value || '')
    if (!m || !m[1].startsWith('data:')) return null
    const url = m[1]
    const comma = url.indexOf(',')
    const body = url.slice(comma + 1)
    return /;base64$/.test(url.slice(0, comma)) ? atob(body) : decodeURIComponent(body)
  }
  const pseudo = (style) => {
    const mask = [style.maskImage, style.webkitMaskImage].find((v) => v && v !== 'none') || 'none'
    return {
      content: style.content, mask, maskSvg: decode(mask), backgroundImage: style.backgroundImage, backgroundSvg: decode(style.backgroundImage),
      backgroundColor: style.backgroundColor, box: [style.position, style.left, style.top, style.width, style.height].join(' '),
    }
  }
  const out = {}
  for (const el of document.querySelectorAll('[data-fbtest-row]')) {
    const own = getComputedStyle(el)
    const bubble = el.querySelector('[data-fbtest-bubble], [data-fishball-message]')
    const inner = bubble ? getComputedStyle(bubble) : null
    out[el.dataset.fbtestRow] = {
      before: pseudo(getComputedStyle(el, '::before')),
      after: pseudo(getComputedStyle(el, '::after')),
      row: { display: own.display, visibility: own.visibility, margin: own.margin, padding: own.padding },
      bubble: inner && {
        display: inner.display, visibility: inner.visibility, backgroundColor: inner.backgroundColor, boxShadow: inner.boxShadow,
        borderRadius: inner.borderRadius, padding: inner.padding, border: inner.borderTopWidth + ' ' + inner.borderTopStyle, color: inner.color,
      },
      text: (el.innerText ?? el.textContent ?? '').trim().replace(/\s+/g, ' '),
      ariaLabel: el.getAttribute('aria-label') || '',
      media: el.querySelectorAll('img, svg, [data-avatar], [class*="avatar"], [data-fishball-sender-name]').length,
    }
  }
  return out
})
const pseudoAbsent = (value) => value === 'none' || value === 'normal' || value === ''
const measureOwnerRows = (snap) => evaluateHtml(documentWith(snap, OWNER_REGRESSION_BODY), OWNER_REGRESSION_PROBE)

caseTest('CUI2-OWNER-BUBBLE-ONLY-01', 'owner rows stay bubble-only in main and Project', 'in main and an approved Project conversation the ordinary owner row and steering owner row show only their bubble: visible row and bubble, no ::before/::after content, avatar mask/background or reply margin/padding, no owner name or Owner/You label in pseudo content or row text/aria-label; the owner bubble background/box-shadow match the untouched reference (the existing owner rule) and the stylesheet still carries that exact rule; Fishball reply rows keep their fish avatar and Fishball name in main and Alpha/Project icon in Project', async (c) => {
  if (!hasChrome()) { c.skip('no Chromium binary'); return }
  const tp = await createPage(c, { htmlMode: 'captured' })
  await settled(tp)
  const assertOwnerRows = (label, measured) => {
    const reference = measured[OWNER_REGRESSION.row.reference]
    const plain = measured[OWNER_REGRESSION.row.plain]
    const reply = measured[OWNER_REGRESSION.row.reply]
    const keys = [
      [OWNER_REGRESSION.row.owner, OWNER_REGRESSION.message.owner],
      [OWNER_REGRESSION.row.steering, OWNER_REGRESSION.message.steering],
    ]
    for (const [key, expectedText] of keys) {
      const row = measured[key]
      const tag = label + ' ' + key
      assert.notEqual(row.row.display, 'none', tag + ': row visible')
      assert.equal(row.row.visibility, 'visible', tag + ': row visibility')
      assert.equal(row.row.margin, reference.row.margin, tag + ': no reply/owner margin rule')
      assert.equal(row.row.padding, reference.row.padding, tag + ': no reply/owner padding rule')
      assert.notEqual(row.row.margin + '|' + row.row.padding, reply.row.margin + '|' + reply.row.padding, tag + ': reply row rules did not widen to owner rows')
      for (const side of ['before', 'after']) {
        const pseudo = row[side]
        assert.ok(pseudoAbsent(pseudo.content), tag + ': no ::' + side + ' content, got ' + JSON.stringify(pseudo.content))
        assert.equal(pseudo.mask, 'none', tag + ': no ::' + side + ' avatar mask')
        assert.equal(pseudo.maskSvg, null, tag + ': no ::' + side + ' avatar SVG')
        assert.equal(pseudo.backgroundImage, 'none', tag + ': no ::' + side + ' avatar/name background')
        assert.equal(pseudo.backgroundSvg, null, tag + ': no ::' + side + ' background SVG')
        assert.equal(pseudo.backgroundColor, reference[side].backgroundColor, tag + ': no ::' + side + ' avatar seat background color')
        assert.equal(pseudo.box, reference[side].box, tag + ': ::' + side + ' seat geometry unchanged')
        assert.equal(OWNER_REGRESSION.labelPattern.test(unquote(pseudo.content)), false, tag + ': ::' + side + ' has no Owner/You label')
      }
      assert.equal(row.text.includes(expectedText), true, tag + ': bubble text renders')
      assert.equal(OWNER_REGRESSION.labelPattern.test(row.text), false, tag + ': no Owner/You label text: ' + row.text)
      assert.equal(OWNER_REGRESSION.labelPattern.test(row.ariaLabel), false, tag + ': no Owner/You aria-label: ' + row.ariaLabel)
      assert.equal(row.media, 0, tag + ': no avatar/name element added')
      assert.ok(row.bubble, tag + ': owner bubble present')
      assert.notEqual(row.bubble.display, 'none', tag + ': bubble visible')
      assert.equal(row.bubble.visibility, 'visible', tag + ': bubble visibility')
      // The existing page rule restyles only the ordinary owner row (OWNER.row = user); steering keeps DSH's base bubble.
      const styled = key === OWNER_REGRESSION.row.owner
      assert.deepEqual(row.bubble, (styled ? reference : plain).bubble, tag + ': owner bubble style unchanged (the exact existing OWNER.row rule for user rows, no style added to steering rows)')
    }
  }
  const assertReplyRow = (label, measured, expectedName, mainAvatar) => {
    const reply = measured[OWNER_REGRESSION.row.reply]
    assert.notEqual(reply.row.display, 'none', label + ': reply row visible')
    assert.equal(unquote(reply.after.content), expectedName, label + ': reply sender name')
    assert.equal(avatarPainted(reply.before), true, label + ': reply avatar seat painted')
    if (mainAvatar) assert.notEqual(avatarSignature(reply.before), avatarSignature(mainAvatar), label + ': Project icon differs from main fish')
    assert.equal(reply.media, 0, label + ': native reply avatar/name are pseudo-elements, not extra media')
  }

  const mainSnap = rootSnapshot(tp)
  assert.ok(mainSnap.styles.includes(OWNER_REGRESSION.rule), 'main stylesheet still carries the exact owner bubble rule')
  const mainMeasured = await measureOwnerRows(mainSnap)
  assertOwnerRows('main', mainMeasured)
  assertReplyRow('main', mainMeasured, AVATAR.name)

  assert.equal(await tp.openProject({ projectId: 'p_cui2_a', sessionId: PROJECT.a, name: 'Alpha', icon: 'rocket' }), true, 'open project A')
  await tp.ui.settle()
  const projectSnap = rootSnapshot(tp)
  assert.equal(Object.hasOwn(projectSnap.attrs, HOOK.mainView), false, 'project: not main view')
  assert.ok(projectSnap.styles.includes(OWNER_REGRESSION.rule), 'project stylesheet still carries the exact owner bubble rule')
  const projectMeasured = await measureOwnerRows(projectSnap)
  assertOwnerRows('project', projectMeasured)
  assertReplyRow('project', projectMeasured, 'Alpha', mainMeasured.reply.before)
  assert.equal(tp.ui.log.errors.length, 0, 'no page errors')
})

caseTest('CUI2-ICONS-BROWSER-01', 'six built-in Project icons and folder fallback', 'each of the six built-in Project icon ids folder/flag/rocket/book/wrench/flask renders a painted, mutually distinct Project icon in the existing avatar seat (distinct from the main Fishball avatar); missing, unknown, uppercase or non-string icons fall back to the folder drawing and target icon becomes folder', async (c) => {
  if (!hasChrome()) { c.skip('no Chromium binary'); return }
  const tp = await createPage(c, { htmlMode: 'captured' })
  await settled(tp)
  const mainSig = avatarSignature((await measurePresentation(rootSnapshot(tp))).reply.before)
  assert.equal(await tp.openProject({ projectId: 'p_cui2_a', sessionId: PROJECT.a, name: 'Icons', icon: 'folder' }), true, 'open project A')
  await tp.ui.settle()
  const folderSig = avatarSignature((await measurePresentation(rootSnapshot(tp))).reply.before)
  assert.notEqual(folderSig, mainSig, 'folder default icon differs from Fishball avatar')
  const signatures = {}
  for (const icon of ICONS) {
    await tp.syncProjects([{ id: 'p_cui2_a', name: 'Icons', icon, projectSessionId: PROJECT.a }])
    await tp.ui.settle()
    assert.equal(tp.target().icon, icon, icon + ': target icon accepted')
    const measured = await measurePresentation(rootSnapshot(tp))
    assert.equal(avatarPainted(measured.reply.before), true, icon + ': icon paints the avatar seat')
    signatures[icon] = avatarSignature(measured.reply.before)
    assert.notEqual(signatures[icon], mainSig, icon + ': icon differs from Fishball avatar')
  }
  assert.equal(new Set(Object.values(signatures)).size, ICONS.length, 'all six built-in icon ids render distinct drawings: ' + JSON.stringify(Object.keys(signatures)))
  for (const invalid of ['dragon', '', 'Folder', 'ROCKET', 7, null, undefined]) {
    const record = { id: 'p_cui2_a', name: 'Icons', projectSessionId: PROJECT.a }
    if (invalid !== undefined) record.icon = invalid
    await tp.syncProjects([record])
    await tp.ui.settle()
    assert.equal(tp.target().icon, 'folder', 'invalid icon ' + JSON.stringify(invalid) + ' normalizes to folder')
    const measured = await measurePresentation(rootSnapshot(tp))
    assert.equal(avatarSignature(measured.reply.before), folderSig, 'invalid icon ' + JSON.stringify(invalid) + ' renders the folder drawing')
    assert.ok(unquote(measured.reply.after.content).includes('Icons'), 'invalid icon keeps valid name')
  }
  await tp.returnToMain()
  await settled(tp)
  assert.equal(await tp.openProject({ projectId: 'p_cui2_b', sessionId: PROJECT.b, name: 'Second', icon: 'spaceship' }), true, 'open project B with invalid initial icon')
  await tp.ui.settle()
  assert.equal(tp.target().icon, 'folder', 'invalid initial target icon normalizes to folder')
  const secondMeasured = await measurePresentation(rootSnapshot(tp))
  assert.equal(avatarSignature(secondMeasured.reply.before), folderSig, 'invalid initial icon renders the folder drawing')
  assert.ok(unquote(secondMeasured.reply.after.content).includes('Second'), 'initial valid name honored in the name seat')
  assert.equal(tp.ui.log.errors.length, 0, 'no page errors')
})

// ============================================================================ 6. PS1-WORKER: projectRecord and projectIcon
// The owner (2026-12-20): the ask deck's Project chip shows the Project's name and built-in icon, read from this service.
const recordFields = (record) => (record === undefined ? undefined : { name: record?.name, icon: record?.icon, archived: record?.archived })
caseTest('CUI2-PS1-RECORD-01', 'live Project records from syncProjects', 'fishballPageView.projectRecord(projectId) answers undefined before any sync and for an unknown id; after syncProjects it answers the live {name, icon, archived} of the records last given (archived only for exactly true): a blank or empty name is null, a missing/unknown/miscased icon is folder; a later sync replaces the records (an id no longer listed answers undefined, a renamed one its new name and icon); it never navigates', async (c) => {
  const tp = await createPage(c)
  await settled(tp)
  const service = tp.view()
  assert.equal(typeof service?.projectRecord, 'function', 'fishballPageView.projectRecord is a function')
  assert.equal(service.projectRecord('p_cui2_a'), undefined, 'no record before any sync')
  await tp.syncProjects([
    { id: 'p_cui2_a', name: 'Alpha', icon: 'rocket', projectSessionId: PROJECT.a },
    { id: 'p_cui2_b', name: '   ', icon: 'dragon', projectSessionId: PROJECT.b },
    { id: 'p_cui2_c', name: 'Gamma', projectSessionId: PROJECT.c },
    { id: 'p_cui2_d', name: '', icon: 'FLAG', projectSessionId: null },
    { id: 'p_cui2_e', name: 'Epsilon', icon: 'flask', projectSessionId: PROJECT.d, projectSessionStatus: 'pending' },
    { id: 'p_cui2_f', name: 'Zeta', icon: 'book', projectSessionId: PROJECT.d, archived: true },
    { id: 'p_cui2_g', name: 'Eta', icon: 'book', projectSessionId: PROJECT.d, archived: 'yes' },
  ])
  await tp.ui.settle()
  const DT = [
    ['named, built-in icon', 'p_cui2_a', { name: 'Alpha', icon: 'rocket', archived: false }],
    ['blank name, unknown icon', 'p_cui2_b', { name: null, icon: 'folder', archived: false }],
    ['no icon', 'p_cui2_c', { name: 'Gamma', icon: 'folder', archived: false }],
    ['empty name, miscased icon', 'p_cui2_d', { name: null, icon: 'folder', archived: false }],
    ['a Project whose session is not active is still a record', 'p_cui2_e', { name: 'Epsilon', icon: 'flask', archived: false }],
    ['archived', 'p_cui2_f', { name: 'Zeta', icon: 'book', archived: true }],
    ['archived, not exactly true', 'p_cui2_g', { name: 'Eta', icon: 'book', archived: false }],
  ]
  for (const [label, id, expected] of DT) assert.deepEqual(recordFields(service.projectRecord(id)), expected, label + ' (' + id + ')')
  for (const unknown of ['p_cui2_unknown', '', null, undefined]) assert.equal(service.projectRecord(unknown), undefined, 'unknown id ' + JSON.stringify(unknown) + ' answers undefined')
  await tp.syncProjects([{ id: 'p_cui2_a', name: 'Alpha Renamed', icon: 'book', projectSessionId: PROJECT.a }])
  await tp.ui.settle()
  assert.deepEqual(recordFields(service.projectRecord('p_cui2_a')), { name: 'Alpha Renamed', icon: 'book', archived: false }, 'a later sync gives the live name and icon')
  assert.equal(service.projectRecord('p_cui2_c'), undefined, 'an id no longer listed answers undefined')
  assert.equal(tp.target(), null, 'records change no view target')
  assert.deepEqual(tp.state.opens, [MAIN], 'records open no session')
  assert.deepEqual(tp.ui.log.errors, [], 'no page errors')
})

/** What a `projectIcon` element draws: its palette tile's colour and size (null without a tile), the svg's size and shapes. */
function drawnFace(element) {
  assert.equal(typeof element?.type, 'function', 'a React element: ' + JSON.stringify(element))
  const root = element.type(element.props)
  const children = (node) => [node?.children ?? node?.props?.children ?? []].flat(Infinity).filter(Boolean)
  const tile = root.type === 'svg' ? null : root
  const svg = tile ? children(tile)[0] : root
  return {
    tile: tile && { color: /tone-(\w+)/.exec(tile.props.className)?.[1], width: tile.props.style.width },
    size: svg.props.width, viewBox: svg.props.viewBox, hidden: svg.props['aria-hidden'],
    shapes: children(svg).map((node) => node.type), d: children(svg)[0]?.props.d,
  }
}
/** The chip's own sizes are the deck's; any pair shows which one is used. */
const SIZES = Object.freeze({ seat: 18, glyph: 12 })
caseTest('CUI2-PS1-ICON-01', 'built-in Project icons', 'fishballPageView.projectIcon({id, icon}, {seat, glyph}) for a Project not synced draws the built-in icon named by `icon` as a bare aria-hidden glyph of the glyph size in a 24 × 24 box: six distinct paths for folder/flag/rocket/book/wrench/flask; an unknown, empty, miscased or non-string icon draws folder', async (c) => {
  const tp = await createPage(c)
  await settled(tp)
  const face = (icon) => drawnFace(tp.view().projectIcon({ id: 'p_cui2_unknown', icon }, SIZES))
  const paths = {}
  for (const icon of ICONS) {
    const drawn = face(icon)
    assert.deepEqual([drawn.tile, drawn.size, drawn.viewBox, drawn.hidden, drawn.shapes], [null, SIZES.glyph, '0 0 24 24', 'true', ['path']], icon)
    assert.match(drawn.d, /^M/i, icon + ': an SVG path')
    paths[icon] = drawn.d
  }
  assert.equal(new Set(Object.values(paths)).size, ICONS.length, 'six distinct built-in paths')
  for (const unknown of ['dragon', '', 'Folder', 'ROCKET', 7, null, undefined]) assert.equal(face(unknown).d, paths.folder, 'unknown icon ' + JSON.stringify(unknown) + ' draws folder')
  assert.deepEqual(tp.ui.log.errors, [], 'no page errors')
})

caseTest('CUI2-PS1-ICON-02', 'self-drawn Project icons', 'fishballPageView.projectIcon of a synced Project draws that Project\'s live look, whatever `icon` is passed: self-drawn + colour = the palette tile of the seat size with the drawn glyph at 2/3; self-drawn alone = the bare drawn glyph; colour alone = the tile with the built-in glyph; a drawn icon outside the whitelist = the built-in icon; a later sync that clears the drawing returns to the built-in icon', async (c) => {
  const tp = await createPage(c)
  await settled(tp)
  const colored = ICON.colored('mint', 1)
  const glyph = ICON.six(2)
  const [, hostile] = MALICIOUS[0]
  const record = (id, fields) => ({ id, name: id, icon: 'book', projectSessionId: PROJECT.a, ...fields })
  await tp.syncProjects([
    record('p_both', colored), record('p_glyph', { ...glyph, iconColor: null }), record('p_color', { iconColor: 'blue' }),
    record('p_bad', { ...hostile, iconColor: null }), record('p_plain', {}),
  ])
  await tp.ui.settle()
  const face = (id) => drawnFace(tp.view().projectIcon({ id, icon: 'flag' }, SIZES))
  const tags = (value) => value.drawnIcon.shapes.map((shape) => shape.tag)
  const tile = (color) => ({ color, width: SIZES.seat })
  const plain = face('p_plain')
  const row = (id) => { const { tile: seat, size, shapes } = face(id); return [seat, size, shapes] }
  assert.deepEqual(row('p_both'), [tile('mint'), SIZES.seat * 2 / 3, tags(colored)], 'drawn + colour')
  assert.deepEqual(row('p_glyph'), [null, SIZES.glyph, tags(glyph)], 'drawn alone')
  assert.deepEqual([...row('p_color'), face('p_color').d], [tile('blue'), SIZES.seat * 2 / 3, ['path'], plain.d], 'colour alone')
  assert.deepEqual(face('p_bad'), plain, 'outside the whitelist')
  assert.notEqual(plain.d, drawnFace(tp.view().projectIcon({ id: 'p_none', icon: 'flag' }, SIZES)).d, 'the live record\'s icon wins over the passed one')
  await tp.syncProjects([record('p_both', { drawnIcon: null, iconColor: null, iconRevision: 2 })])
  await tp.ui.settle()
  assert.deepEqual(face('p_both'), plain, 'cleared')
  assert.deepEqual(tp.ui.log.errors, [], 'no page errors')
})
