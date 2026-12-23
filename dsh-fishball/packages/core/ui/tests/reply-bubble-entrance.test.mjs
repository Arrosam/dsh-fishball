/**
 * U02 (回复气泡入场（1）) acceptance and boundary tests.
 * Exercises real fishball-page/client.js against DSH's real ConversationNodeAssembler and a
 * SessionEventSource matching DSH's SessionEventWindow contract, plus headless Chromium layout
 * and reduced-motion checks when Chrome is available.
 */
import assert from 'node:assert/strict'
import fs from 'node:fs'
import { test } from 'node:test'
import { createBrowserSandbox } from 'fishball-test-helpers/browser-sandbox'
import { chromeBinary, sharedBrowser, stopBrowser } from 'fishball-test-helpers/browser'
import { createReactShim, fakePrimitives, findAll, textOf } from 'fishball-test-helpers/react-shim'
import { NS, stored } from './main-appearance/constants.mjs'
import { PAGE_CLIENT } from './support/page-client.mjs'
import { realUserText } from './support/user-text-sdk.mjs'

const CASE = Object.freeze({
  moduleId: 'fishball-page',
  baseURI: 'http://fishball-child.test/',
  sessionRoute: '/api/fishball/session',
  chatSlot: 'conversation.chat.node',
  target: 'chat',
  kind: 'fishball-message',
  bubbleAttr: 'data-fishball-message',
  sentAttr: 'data-fishball-sent',
  finalAttr: 'data-fishball-final-step',
  textSourceAttr: 'data-text-interaction-source',
  enteringAttr: 'data-fishball-entering',
  reducedQuery: '(prefers-reduced-motion: reduce)',
  sessionA: 'session-manager-a',
  sessionB: 'session-manager-b',
  otherSession: 'session-other',
  panelId: 'fishball-taskboard',
  boundaryVersion: 1,
  toolName: 'message_user',
  deliveryMeta: 'fishballMessage',
  /** DSH answers a ConfigForm for every namespace; only the locale form (its saved preference) and, in the scripted page, core's (main's saved look) are loaded. */
  configForms: Object.freeze({ locale: 'locale', ready: 'ready', loading: 'loading' }),
  events: Object.freeze({
    turnStart: 'turn/start',
    turnEnd: 'turn/end',
    assistant: 'assistant/message',
    toolCall: 'tool/call',
    toolResult: 'tool/result',
    ptcDispatch: 'tool/ptc-dispatch',
    directReply: 'plugin:fishball/direct-reply',
  }),
  motion: Object.freeze({
    midMs: 120,
    settleMs: 500,
    stepMs: 20,
    allowedStyleProps: Object.freeze(['opacity', 'transform']),
  }),
  copy: Object.freeze({
    oldSent: 'Historical active send.',
    oldDirect: 'Historical selected reply.',
    newSent: 'Fresh active send.',
    newPtc: 'Fresh PTC send.',
    candidateDraft: 'Draft assistant reply waiting for selection.',
    selectedReply: 'Selected direct reply body.',
    identical: 'Identical status update.',
    reconnectNew: 'Reply after reconnect replace.',
    prependedOld: 'Older paged send.',
    sessionBReply: 'Reply inside session B.',
    failedSend: 'Failed send should stay hidden.',
    blankSend: '   ',
  }),
})

function observableStore(initial) {
  let value = initial
  const listeners = new Set()
  return {
    getSnapshot: () => value,
    subscribe(listener) { listeners.add(listener); return () => listeners.delete(listener) },
    set(next) { value = next; for (const listener of [...listeners]) listener() },
  }
}

/** Minimal SessionEventSource matching DSH MutableSessionEventSource semantics. */
function createEventSource(initialEntries = []) {
  const listeners = new Set()
  let entries = [...initialEntries]
  let revision = 0
  let snapshot = { entries, hasMore: false, revision, change: { kind: 'replace', entries } }
  const publish = (hasMore, change) => {
    revision += 1
    snapshot = { entries: [...entries], hasMore, revision, change }
    for (const listener of [...listeners]) listener()
  }
  return {
    getSnapshot: () => snapshot,
    subscribe(listener) { listeners.add(listener); return () => listeners.delete(listener) },
    replace(next, hasMore = false) { entries = [...next]; publish(hasMore, { kind: 'replace', entries: [...next] }) },
    prepend(older, hasMore = false) { entries = [...older, ...entries]; publish(hasMore, { kind: 'prepend', entries: [...older] }) },
    append(entry) { entries = [...entries, entry]; publish(snapshot.hasMore, { kind: 'append', entries: [entry] }) },
    settleAssistant(attemptId, entry) {
      if (entry) entries = [...entries, entry]
      publish(snapshot.hasMore, { kind: 'settle-assistant', attemptId, ...(entry ? { entry } : {}) })
    },
  }
}

function journalWriter(startSeq = 0) {
  let seq = startSeq
  const next = (type, data, extra = {}) => ({ type: 'event', event: { type, seq: ++seq, time: seq, data, ...extra } })
  const text = (value) => ({ type: 'text', text: value })
  return {
    turnStart: (turn) => next(CASE.events.turnStart, { turn }),
    turnEnd: (turn) => next(CASE.events.turnEnd, { turn, reason: { kind: 'completed' } }),
    sentResult: (turn, body, { surfaceOp = 'append', isError = false, callId = 'call-' + (seq + 1) } = {}) => next(CASE.events.toolResult, {
      turn, step: 1,
      message: { id: 'res-' + callId, role: 'tool', toolCallId: callId, source: { callId }, isError, content: [text(JSON.stringify({ shown: !isError }))] },
      ...(body === undefined ? {} : { meta: { [CASE.deliveryMeta]: body } }),
    }, { surfaceOp }),
    sentPtc: (turn, body, { isError = false, subCallId = 'ptc:' + (seq + 1) } = {}) => next(CASE.events.ptcDispatch, {
      turn, rootCallId: 'prog', parentCallId: 'prog', subCallId, name: CASE.toolName, isError,
      content: [text(JSON.stringify({ shown: !isError }))],
      ...(body === undefined ? {} : { meta: { [CASE.deliveryMeta]: body } }),
    }),
    assistant: (turn, step, body) => next(CASE.events.assistant, {
      turn, step, stream: [],
      message: { id: 'asst-' + turn + '-' + step, role: 'assistant', content: [text(body)] },
    }, { surfaceOp: 'append' }),
    directReply: (turn, assistantSeq) => next(CASE.events.directReply, { turn, assistantSeq }),
    legacyCall: (turn, body) => next(CASE.events.toolCall, {
      turn, step: 1, name: CASE.toolName, callId: 'legacy-' + turn, arguments: JSON.stringify({ message: body }),
    }),
  }
}

/** Tracked host element recording every style write and attribute toggle on a bubble wrapper. */
function trackedElement(tag) {
  const attrs = new Map()
  const styleBacking = {}
  const styleWrites = []
  const style = new Proxy(styleBacking, {
    set(target, prop, value) {
      target[prop] = value
      styleWrites.push({ prop: String(prop), value })
      return true
    },
  })
  return {
    tagName: tag.toUpperCase(),
    style,
    styleWrites,
    attrs,
    setAttribute(name, value) { attrs.set(name, String(value)) },
    removeAttribute(name) { attrs.delete(name) },
    hasAttribute(name) { return attrs.has(name) },
    getAttribute(name) { return attrs.has(name) ? attrs.get(name) : null },
    contains: () => false,
    getBoundingClientRect: () => ({ x: 0, y: 0, width: 320, height: 48 }),
    focus() {},
    blur() {},
    addEventListener() {},
    removeEventListener() {},
  }
}

/**
 * Mount real fishball-page/client.js with deterministic clock/rAF/timers, real DSH
 * ConversationNodeAssembler, persistent React chat list, and tracked bubble host elements.
 */
async function createEntranceHarness(t, {
  initialSessionId = CASE.sessionA,
  boundary = { version: CASE.boundaryVersion, sessionId: CASE.sessionA, afterSeq: 0, lastLegacyTurn: 0 },
  reduced = false,
  initialEntries = [],
  sessionHandler,
} = {}) {
  let now = 1000
  let nextRafId = 1
  let nextTimerId = 1
  const pendingRafs = new Map()
  const pendingTimers = new Map()
  const cancelledRafs = []
  const cancelledTimers = []
  const scheduledRafCount = { total: 0 }

  let markdownMounts = 0
  let markdownUnmounts = 0
  let markdownRenders = 0

  const elementsBySlot = new Map()
  const elementRecords = []
  const hostRef = (at, tag, props) => {
    const existing = elementsBySlot.get(at)
    const el = existing?.el ?? trackedElement(tag)
    if (!existing) elementRecords.push({ at, el })
    if (existing?.ref === props.ref) return
    elementsBySlot.set(at, { el, ref: props.ref })
    if (typeof props.ref === 'function') props.ref(el)
    else if (props.ref && typeof props.ref === 'object') props.ref.current = el
  }

  const shim = createReactShim({ stale() {}, hostRef })
  const { React } = shim

  const MarkdownText = function TrackedMarkdownText({ text }) {
    markdownRenders += 1
    React.useEffect(() => {
      markdownMounts += 1
      return () => { markdownUnmounts += 1 }
    }, [])
    return React.createElement('span', { 'data-markdown-body': '' }, text)
  }

  let activeSessionId = initialSessionId
  let activeBoundary = boundary
  const eventSources = new Map([[initialSessionId, createEventSource(initialEntries)]])
  const bindings = new Map()
  const bindingOf = (id) => {
    if (!eventSources.has(id)) eventSources.set(id, createEventSource([]))
    if (!bindings.has(id)) bindings.set(id, { sessionId: id, eventSource: eventSources.get(id) })
    return bindings.get(id)
  }

  const currentSession = observableStore({ key: initialSessionId })
  const panelInfo = observableStore({ activePanelId: null })
  const sessionsList = observableStore({ byId: { [initialSessionId]: { id: initialSessionId } } })
  const localeStore = observableStore({ active: 'en', revision: 0 })

  const sandbox = createBrowserSandbox({
    lang: 'en',
    baseURI: CASE.baseURI,
    media: (query) => query === CASE.reducedQuery && reduced,
    fetch: async (input, init) => {
      const url = new URL(String(input?.url ?? input), CASE.baseURI)
      if (url.pathname !== CASE.sessionRoute) return new Response('', { status: 404 })
      if (sessionHandler) return sessionHandler(String(init?.method ?? 'GET').toUpperCase())
      return Response.json({ sessionId: activeSessionId, directReply: activeBoundary })
    },
  })
  sandbox.sandbox.performance = { now: () => now }
  sandbox.sandbox.CSS = { supports: () => true }
  sandbox.sandbox.Node = { ELEMENT_NODE: 1 }
  sandbox.sandbox.requestAnimationFrame = (cb) => {
    scheduledRafCount.total += 1
    const id = nextRafId++
    pendingRafs.set(id, cb)
    return id
  }
  sandbox.sandbox.cancelAnimationFrame = (id) => {
    if (pendingRafs.delete(id)) cancelledRafs.push(id)
  }
  sandbox.sandbox.setTimeout = (cb, ms = 0) => {
    const id = nextTimerId++
    pendingTimers.set(id, { cb, at: now + ms })
    return id
  }
  sandbox.sandbox.clearTimeout = (id) => {
    if (pendingTimers.delete(id)) cancelledTimers.push(id)
  }

  const chatRenderers = new Map()
  const definitions = []
  const effects = []
  const ctx = {
    effect(fn) { const out = fn(); effects.push(out); return out },
    slots: {
      register(options, Component) {
        if (options.name === CASE.chatSlot) {
          chatRenderers.set(options.key, { Component, inject: options.inject })
          return () => chatRenderers.delete(options.key)
        }
        return () => {}
      },
      inject(_name, fn) { const out = fn(); return () => { if (typeof out === 'function') out() } },
      entries: () => [],
      subscribe: () => () => {},
      getVersion: () => 0,
    },
    layout: {
      panelInfo,
      selectPanel(id) { panelInfo.set({ activePanelId: id }) },
      toggleSidebar() {},
    },
    uiWorkspace: {
      async openSession(id) { currentSession.set({ key: id }) },
      async archiveSession() {},
      async startSession() {},
      async forkSession() {},
    },
    // Sidebar Project tree (2026-12-21): DSH's Session status table the page injects, empty here.
    uiSession: { adapter: { current: currentSession }, sessionStatus: (() => { const none = new Map(); return { getSnapshot: () => none, subscribe: () => () => {}, async mark() {} } })() },
    uiConversation: {
      events: {
        register(definition) { definitions.push(definition); return () => {} },
      },
      userText: { register: () => () => {} },
    },
    sessions: {
      list: sessionsList,
      binding: (id) => bindingOf(id),
    },
    locale: {
      bind: () => (key) => key,
      subscribe: (listener) => localeStore.subscribe(listener),
      getLocale: () => localeStore.getSnapshot(),
      setLocale(lang) { localeStore.set({ active: lang, revision: localeStore.getSnapshot().revision + 1 }) },
    },
    // Main's look is saved, so the page never waits for the strip's drawing (a 2 s timer): any timer is the entrance's.
    configForms: { get: (namespace) => {
      const loaded = { [CASE.configForms.locale]: { preference: localeStore.getSnapshot().active }, [NS]: stored('fishball', 'magenta') }
      return observableStore(Object.hasOwn(loaded, namespace) ? { status: CASE.configForms.ready, value: loaded[namespace] } : { status: CASE.configForms.loading })
    } },
    shortcuts: {
      catalog: observableStore({ entries: [] }),
      config: observableStore({ status: 'ready', value: { revision: 1, overrides: {} } }),
      setBinding: async () => ({ status: 'saved' }),
    },
  }

  sandbox.run(fs.readFileSync(PAGE_CLIENT, 'utf8'), PAGE_CLIENT)
  const registration = sandbox.registrations.find((r) => r.id === CASE.moduleId)
  const primitives = fakePrimitives(React)
  const plugin = registration.factory((spec) => {
    if (spec === 'react') return React
    if (spec === '@deepseek-ai/dsh-client-ui-primitives') {
      return new Proxy(primitives, { get: (target, key) => (key === 'MarkdownText' ? MarkdownText : target[key]) })
    }
    throw new Error('unexpected require: ' + spec)
  })
  plugin.apply(ctx)

  const settle = async () => {
    for (let i = 0; i < 6; i += 1) await new Promise((resolve) => setImmediate(resolve))
  }
  await settle()

  // Build real DSH ConversationNodeAssembler per session
  const { sdk: DSH } = realUserText()
  const assemblers = new Map()
  const assemblerFor = (sessionId) => {
    if (assemblers.has(sessionId)) return assemblers.get(sessionId)
    const registry = new DSH.ConversationEventRegistry({ effect: (mount) => mount() })
    for (const def of definitions) registry.register(def)
    const visible = new Map()
    const collect = (nodes) => { for (const node of nodes) visible.set(node.key, node); return [...visible.values()] }
    const view = { target: CASE.target, create: () => ({ empty: [], replace: ({ nodes }) => { visible.clear(); return collect(nodes) }, apply: ({ upserts }) => collect(upserts) }) }
    const assembler = new DSH.ConversationNodeAssembler(registry, { entries: () => [view] }, { entries: () => [], forTarget: () => undefined })
    assembler.activateTarget(CASE.target)
    const source = bindingOf(sessionId).eventSource
    const initial = source.getSnapshot()
    if (initial.entries.length > 0) { assembler.replaceWindow(initial.entries, initial.hasMore); assembler.flush() }
    const unsub = source.subscribe(() => {
      const snap = source.getSnapshot()
      if (snap.change.kind === 'replace') assembler.replaceWindow(snap.entries, snap.hasMore)
      else if (snap.change.kind === 'prepend') assembler.prepend(snap.change.entries, snap.hasMore)
      else if (snap.change.kind === 'append') { for (const entry of snap.change.entries) assembler.append(entry) }
      else if (snap.change.kind === 'settle-assistant') assembler.settleAssistant(snap.change.attemptId, snap.change.entry)
      assembler.flush()
    })
    const rec = {
      assembler,
      unsub,
      nodes: () => [...visible.values()].filter((n) => n.kind === CASE.kind && n.visibility !== 'hidden'),
    }
    assemblers.set(sessionId, rec)
    return rec
  }
  assemblerFor(initialSessionId)

  let chatMounted = false
  let mountedSession = initialSessionId
  let translateTag = 'en'
  const rootKey = 'chat-list'

  const renderChat = () => {
    if (!chatMounted) return
    const nodes = assemblerFor(mountedSession).nodes()
    const slot = chatRenderers.get(CASE.kind)
    const tFn = (key) => translateTag + ':' + key
    shim.mount(rootKey, () => nodes.map((node) => React.createElement(slot.Component, {
      key: node.key, ...slot.inject?.(mountedSession), node, t: tFn,
    })))
  }

  const mountChat = (sessionId = activeSessionId) => {
    chatMounted = true
    mountedSession = sessionId
    renderChat()
  }
  const unmountChat = () => {
    chatMounted = false
    elementsBySlot.clear()
    shim.unmountRoot(rootKey)
  }

  const advanceMs = (deltaMs, stepMs = CASE.motion.stepMs) => {
    const target = now + deltaMs
    while (now < target) {
      now = Math.min(target, now + stepMs)
      const rafs = [...pendingRafs.entries()]
      pendingRafs.clear()
      for (const [, cb] of rafs) cb(now)
      for (const [id, timer] of [...pendingTimers.entries()]) {
        if (timer.at <= now && pendingTimers.delete(id)) timer.cb()
      }
    }
  }

  const bubbleElementForKey = (nodeKey) => {
    const rendered = shim.treeOf(rootKey)
    const match = findAll(rendered, (n) => Object.hasOwn(n.props ?? {}, CASE.bubbleAttr))
    const byIndex = [...elementsBySlot.entries()].filter(([at]) => at.includes(JSON.stringify(nodeKey)) || at.includes(nodeKey))
    return { renderedBubbles: match, el: byIndex.at(-1)?.[1]?.el ?? null }
  }

  const entranceStartsFor = (el) => {
    if (!el) return 0
    return el.styleWrites.filter((w) => w.prop === 'opacity' && w.value === '0').length
  }

  t.after(() => {
    unmountChat()
    for (const rec of assemblers.values()) rec.unsub()
    for (const dispose of effects.splice(0).reverse()) if (typeof dispose === 'function') dispose()
    sandbox.clearTimers()
  })

  return {
    settle,
    sourceOf: (id = activeSessionId) => bindingOf(id).eventSource,
    nodesOf: (id = activeSessionId) => assemblerFor(id).nodes(),
    mountChat,
    unmountChat,
    renderChat,
    setTranslateTag(tag) { translateTag = tag; renderChat() },
    setReduced(flag) { reduced = flag; sandbox.setMedia((q) => q === CASE.reducedQuery && reduced) },
    setActiveSession(id, nextBoundary) {
      activeSessionId = id
      activeBoundary = nextBoundary
      sessionsList.set({ byId: { ...sessionsList.getSnapshot().byId, [id]: { id } } })
      currentSession.set({ key: id })
      assemblerFor(id)
    },
    switchViewSession(id) { currentSession.set({ key: id }) },
    selectPanel(id) { panelInfo.set({ activePanelId: id }) },
    advanceMs,
    bubbleElementForKey,
    entranceStartsFor,
    allElements: () => [...elementsBySlot.values()].map((v) => v.el),
    pendingCounts: () => ({ rafs: pendingRafs.size, timers: pendingTimers.size }),
    cancelledCounts: () => ({ rafs: cancelledRafs.length, timers: cancelledTimers.length }),
    scheduledRafTotal: () => scheduledRafCount.total,
    markdownStats: () => ({ mounts: markdownMounts, unmounts: markdownUnmounts, renders: markdownRenders }),
    tree: () => shim.treeOf(rootKey),
  }
}

test('U02-1: after old bubbles load, one live active send (tool/result and PTC) enters once without duplicating text', async (t) => {
  const w = journalWriter()
  const oldSent = w.sentResult(1, CASE.copy.oldSent)
  const oldAsst = w.assistant(2, 1, CASE.copy.oldDirect)
  const oldReply = w.directReply(2, oldAsst.event.seq)
  const initialHistory = [w.turnStart(1), oldSent, w.turnEnd(1), w.turnStart(2), oldAsst, w.turnEnd(2), oldReply]

  const h = await createEntranceHarness(t, { initialEntries: initialHistory })
  h.mountChat()
  await h.settle()

  const oldNodes = h.nodesOf()
  assert.equal(oldNodes.length, 2, 'two historical bubbles mounted')
  for (const node of oldNodes) {
    const { el } = h.bubbleElementForKey(node.key)
    assert.equal(h.entranceStartsFor(el), 0, 'historical bubble must not animate: ' + node.id)
    assert.deepEqual(el.styleWrites, [], 'historical bubble receives zero style writes')
  }
  assert.equal(h.scheduledRafTotal(), 0, 'no rAF scheduled for baseline bubbles')

  // Live active send via tool/result
  const liveTurn = w.turnStart(3)
  const liveSent = w.sentResult(3, CASE.copy.newSent)
  h.sourceOf().append(liveTurn)
  h.sourceOf().append(liveSent)
  h.renderChat()

  const nodesAfterSent = h.nodesOf()
  assert.equal(nodesAfterSent.length, 3)
  const newNode = nodesAfterSent.find((n) => n.id === 'send:' + liveSent.event.seq)
  assert.ok(newNode, 'new sent node exists')
  const { el: newEl, renderedBubbles } = h.bubbleElementForKey(newNode.key)
  assert.equal(h.entranceStartsFor(newEl), 1, 'new active send starts entrance once')
  assert.equal(newEl.style.opacity, '0', 'frame 0 starts at opacity 0')
  assert.match(newEl.style.transform, /^translateY\([1-9]/, 'frame 0 starts shifted on Y')
  assert.equal(newEl.hasAttribute(CASE.enteringAttr), true, 'entering hook active mid-flight')

  // Verify old keys still have 0 starts
  for (const node of oldNodes) {
    const { el } = h.bubbleElementForKey(node.key)
    assert.equal(h.entranceStartsFor(el), 0, 'old bubble remains unanimated after live send')
  }

  // Verify no text duplication and text-interaction hook preserved
  const newBubbleNode = renderedBubbles.find((b) => Object.hasOwn(b.props, CASE.sentAttr) && textOf(b) === CASE.copy.newSent)
  assert.ok(newBubbleNode, 'bubble renders exact single copy of text')
  assert.equal(Object.hasOwn(newBubbleNode.props, CASE.textSourceAttr), true, 'text interaction hook intact')
  assert.equal(renderedBubbles.filter((b) => textOf(b) === CASE.copy.newSent).length, 1, 'no duplicate bubble or text')

  // Mid-flight progress and clean settle
  h.advanceMs(CASE.motion.midMs)
  assert.equal(newEl.styleWrites.every((w) => CASE.motion.allowedStyleProps.includes(w.prop)), true, 'only opacity and transform are animated')
  h.advanceMs(CASE.motion.settleMs)
  assert.equal(newEl.style.opacity, '', 'opacity cleared on settle')
  assert.equal(newEl.style.transform, '', 'transform cleared on settle')
  assert.equal(newEl.hasAttribute(CASE.enteringAttr), false, 'entering hook cleared on settle')
  assert.deepEqual(h.pendingCounts(), { rafs: 0, timers: 0 }, 'no leaked rAF or timers after settle')

  // Second partition: live active send via PTC dispatch result
  const livePtc = w.sentPtc(3, CASE.copy.newPtc)
  h.sourceOf().append(livePtc)
  h.renderChat()
  const ptcNode = h.nodesOf().find((n) => n.id === 'send:' + livePtc.event.seq)
  const { el: ptcEl } = h.bubbleElementForKey(ptcNode.key)
  assert.equal(h.entranceStartsFor(ptcEl), 1, 'live PTC send enters once through same path')
  h.advanceMs(CASE.motion.settleMs)
  assert.equal(ptcEl.style.opacity, '')
  assert.equal(ptcEl.style.transform, '')
})

test('U02-2: direct reply has zero entrance during assistant candidate phase, enters once on selection, and does not re-enter on re-render', async (t) => {
  const w = journalWriter()
  const h = await createEntranceHarness(t, { initialEntries: [] })
  h.sourceOf().replace([], false)
  h.mountChat()
  await h.settle()

  // Candidate phase: assistant/message via append AND via settle-assistant + turn/end
  h.sourceOf().append(w.turnStart(1))
  const draft1 = w.assistant(1, 1, CASE.copy.candidateDraft)
  h.sourceOf().settleAssistant('attempt-1', draft1)
  h.renderChat()
  assert.equal(h.nodesOf().length, 0, 'no visible bubble during candidate phase (settle-assistant)')
  assert.equal(h.scheduledRafTotal(), 0, 'zero animation starts during candidate phase')

  const finalAsst = w.assistant(1, 2, CASE.copy.selectedReply)
  h.sourceOf().append(finalAsst)
  h.sourceOf().append(w.turnEnd(1))
  h.renderChat()
  assert.equal(h.nodesOf().length, 0, 'still no visible bubble before plugin:fishball/direct-reply')
  assert.equal(h.scheduledRafTotal(), 0, 'zero animation starts before formal selection')

  // Formal selection arrives
  const selection = w.directReply(1, finalAsst.event.seq)
  h.sourceOf().append(selection)
  h.renderChat()

  const directNode = h.nodesOf().find((n) => n.id === 'reply:' + finalAsst.event.seq)
  assert.ok(directNode, 'selected direct reply becomes visible')
  const { el } = h.bubbleElementForKey(directNode.key)
  assert.equal(h.entranceStartsFor(el), 1, 'selected direct reply enters once')
  const mountsAtStart = h.markdownStats().mounts

  // Re-render mid-flight with locale/language change (t prop changes)
  h.setTranslateTag('zh')
  assert.equal(h.entranceStartsFor(el), 1, 'locale switch mid-flight does not restart entrance')
  assert.equal(h.markdownStats().mounts, mountsAtStart, 'MarkdownText is not remounted on locale switch')

  h.advanceMs(CASE.motion.settleMs)
  assert.equal(el.style.opacity, '')
  assert.equal(el.style.transform, '')

  // Re-render after settle (another language toggle + plain rerender)
  h.setTranslateTag('en')
  h.renderChat()
  assert.equal(h.entranceStartsFor(el), 1, 're-renders after settle never increment entrance count')
  assert.equal(h.markdownStats().unmounts, 0, 'MarkdownText never unmounted across re-renders')
})

test('U02-3: two independent identical-text sends enter once each; switching away/back and refreshing do not replay', async (t) => {
  const w = journalWriter()
  const h = await createEntranceHarness(t, { initialEntries: [] })
  h.sourceOf().replace([], false)
  h.mountChat()
  await h.settle()

  // First live send with identical text
  const s1 = w.sentResult(1, CASE.copy.identical)
  h.sourceOf().append(w.turnStart(1))
  h.sourceOf().append(s1)
  h.renderChat()
  const n1 = h.nodesOf().find((n) => n.id === 'send:' + s1.event.seq)
  const el1 = h.bubbleElementForKey(n1.key).el
  assert.equal(h.entranceStartsFor(el1), 1, 'first identical-text send enters once')
  h.advanceMs(CASE.motion.settleMs)

  // Second independent live send with the EXACT SAME text
  const s2 = w.sentResult(1, CASE.copy.identical)
  h.sourceOf().append(s2)
  h.sourceOf().append(w.turnEnd(1))
  h.renderChat()
  const n2 = h.nodesOf().find((n) => n.id === 'send:' + s2.event.seq)
  const el2 = h.bubbleElementForKey(n2.key).el
  assert.notEqual(n1.id, n2.id, 'identical text messages carry distinct stable keys')
  assert.equal(h.entranceStartsFor(el2), 1, 'second identical-text send enters once independently')
  assert.equal(h.entranceStartsFor(el1), 1, 'first send does not replay when second arrives')
  h.advanceMs(CASE.motion.settleMs)

  // Switch away to another session (unmount chat), then return (remount chat)
  h.unmountChat()
  h.switchViewSession(CASE.otherSession)
  h.switchViewSession(CASE.sessionA)
  h.mountChat()
  for (const node of [n1, n2]) {
    const remountedEl = h.bubbleElementForKey(node.key).el
    assert.equal(h.entranceStartsFor(remountedEl), 0, 'returning from another session does not replay: ' + node.id)
    assert.deepEqual(remountedEl.styleWrites, [], 'zero style writes on remount (no scroll jump)')
  }

  // Switch away to a panel (e.g. taskboard), receive a background send while away, return to chat
  h.unmountChat()
  h.selectPanel(CASE.panelId)
  const bgSent = w.sentResult(2, CASE.copy.identical)
  h.sourceOf().append(w.turnStart(2))
  h.sourceOf().append(bgSent)
  h.sourceOf().append(w.turnEnd(2))
  h.selectPanel(null)
  h.mountChat()
  for (const node of h.nodesOf()) {
    const el = h.bubbleElementForKey(node.key).el
    assert.equal(h.entranceStartsFor(el), 0, 'returning from panel starts from fresh baseline without replaying: ' + node.id)
  }

  // Full page refresh / reload with the same accumulated history
  const snapshotEntries = h.sourceOf().getSnapshot().entries
  const refreshed = await createEntranceHarness(t, { initialEntries: snapshotEntries })
  refreshed.mountChat()
  await refreshed.settle()
  assert.equal(refreshed.nodesOf().length, 3, 'all 3 identical-text sends restored after refresh')
  for (const node of refreshed.nodesOf()) {
    const el = refreshed.bubbleElementForKey(node.key).el
    assert.equal(refreshed.entranceStartsFor(el), 0, 'refreshed page plays zero animations on restored rows')
    assert.deepEqual(el.styleWrites, [], 'refreshed page writes zero inline styles')
  }
})

test('U02-4: whole history replaced on reconnect keeps old rows at end state and animates only the new reply', async (t) => {
  const w = journalWriter()
  const boundary = { version: CASE.boundaryVersion, sessionId: CASE.sessionA, afterSeq: 0, lastLegacyTurn: 0 }
  let pendingRefresh = null
  const h = await createEntranceHarness(t, {
    boundary,
    initialEntries: [],
    sessionHandler: () => {
      if (pendingRefresh) return pendingRefresh
      return Response.json({ sessionId: CASE.sessionA, directReply: boundary })
    },
  })

  const t1Start = w.turnStart(1)
  const t1Sent = w.sentResult(1, CASE.copy.oldSent)
  const t1End = w.turnEnd(1)
  const t2Start = w.turnStart(2)
  const t2Asst = w.assistant(2, 1, CASE.copy.oldDirect)
  const t2End = w.turnEnd(2)
  const t2Reply = w.directReply(2, t2Asst.event.seq)
  const baseEntries = [t1Start, t1Sent, t1End, t2Start, t2Asst, t2End, t2Reply]

  h.sourceOf().replace(baseEntries, false)
  h.mountChat()
  await h.settle()

  // Receive one live reply before reconnect
  const t3Start = w.turnStart(3)
  const liveBeforeReconnect = w.sentResult(3, CASE.copy.newSent)
  const t3End = w.turnEnd(3)
  const preReconnect = [...baseEntries, t3Start, liveBeforeReconnect, t3End]
  h.sourceOf().append(preReconnect.at(-3))
  h.sourceOf().append(liveBeforeReconnect)
  h.sourceOf().append(preReconnect.at(-1))
  h.renderChat()
  h.advanceMs(CASE.motion.settleMs)
  const preReconnectStarts = new Map(h.nodesOf().map((n) => [n.id, h.entranceStartsFor(h.bubbleElementForKey(n.key).el)]))
  assert.equal(preReconnectStarts.get('send:' + liveBeforeReconnect.event.seq), 1, 'live send before reconnect entered once')

  // Reconnect replaces the entire window; hold cutover refresh briefly to also exercise the async cutover race
  let resolveRefresh
  pendingRefresh = new Promise((resolve) => { resolveRefresh = resolve })
  h.sourceOf().replace(preReconnect, false)
  h.renderChat()
  await h.settle()

  // While cutover refresh is still in flight, a brand-new direct reply arrives via live append
  const newTurnStart = w.turnStart(4)
  const newAsst = w.assistant(4, 1, CASE.copy.reconnectNew)
  const newTurnEnd = w.turnEnd(4)
  const newReply = w.directReply(4, newAsst.event.seq)
  h.sourceOf().append(newTurnStart)
  h.sourceOf().append(newAsst)
  h.sourceOf().append(newTurnEnd)
  h.sourceOf().append(newReply)
  h.renderChat()

  // Cutover refresh now completes -> old direct reply remounts AND new direct reply mounts for the first time
  pendingRefresh = null
  resolveRefresh(Response.json({ sessionId: CASE.sessionA, directReply: boundary }))
  await h.settle()
  h.renderChat()

  const allNodes = h.nodesOf()
  assert.equal(allNodes.length, 4, '3 prior rows + 1 new post-reconnect reply')
  const newKeyId = 'reply:' + newAsst.event.seq
  for (const node of allNodes) {
    const el = h.bubbleElementForKey(node.key).el
    if (node.id === newKeyId) {
      assert.equal(h.entranceStartsFor(el), 1, 'only the new post-reconnect key enters once')
    } else {
      const priorStarts = preReconnectStarts.get(node.id) ?? 0
      assert.equal(h.entranceStartsFor(el), priorStarts, 'prior row stays at end state with zero new entrances after reconnect replace: ' + node.id)
      assert.equal(el.style.opacity ?? '', '', 'prior row opacity stays cleared: ' + node.id)
      assert.equal(el.style.transform ?? '', '', 'prior row transform stays cleared: ' + node.id)
    }
  }
  h.advanceMs(CASE.motion.settleMs)
  const settledEl = h.bubbleElementForKey(allNodes.find((n) => n.id === newKeyId).key).el
  assert.equal(settledEl.style.opacity, '')
  assert.equal(settledEl.style.transform, '')
})

test('U02-BVA: reduced motion skips animation and marks key shown; unmount mid-flight cancels frames and timers', async (t) => {
  // 1) Reduced motion
  const w1 = journalWriter()
  const hReduced = await createEntranceHarness(t, { reduced: true, initialEntries: [] })
  hReduced.sourceOf().replace([], false)
  hReduced.mountChat()
  await hReduced.settle()

  const rSent = w1.sentResult(1, CASE.copy.newSent)
  hReduced.sourceOf().append(w1.turnStart(1))
  hReduced.sourceOf().append(rSent)
  hReduced.renderChat()
  const rNode = hReduced.nodesOf().find((n) => n.id === 'send:' + rSent.event.seq)
  const rEl = hReduced.bubbleElementForKey(rNode.key).el
  assert.equal(hReduced.entranceStartsFor(rEl), 0, 'reduced motion does not start entrance animation')
  assert.deepEqual(rEl.styleWrites, [], 'reduced motion performs zero transient style writes')
  assert.equal(hReduced.scheduledRafTotal(), 0, 'reduced motion schedules zero rAF')

  // Turn off reduced motion and remount -> already recorded as shown, must not replay
  hReduced.setReduced(false)
  hReduced.unmountChat()
  hReduced.mountChat()
  const rElRemounted = hReduced.bubbleElementForKey(rNode.key).el
  assert.equal(hReduced.entranceStartsFor(rElRemounted), 0, 'key shown under reduced motion never replays after remount')

  // 2) Unmount mid-animation cancels pending rAF + fallback timer and clears styles
  const w2 = journalWriter()
  const hCancel = await createEntranceHarness(t, { reduced: false, initialEntries: [] })
  hCancel.sourceOf().replace([], false)
  hCancel.mountChat()
  await hCancel.settle()

  const cSent = w2.sentResult(1, CASE.copy.newSent)
  hCancel.sourceOf().append(w2.turnStart(1))
  hCancel.sourceOf().append(cSent)
  hCancel.renderChat()
  const cNode = hCancel.nodesOf().find((n) => n.id === 'send:' + cSent.event.seq)
  const cEl = hCancel.bubbleElementForKey(cNode.key).el
  assert.equal(hCancel.entranceStartsFor(cEl), 1, 'entrance started before unmount')
  assert.deepEqual(hCancel.pendingCounts(), { rafs: 1, timers: 1 }, 'both rAF and fallback timer pending mid-flight')

  hCancel.unmountChat()
  assert.deepEqual(hCancel.pendingCounts(), { rafs: 0, timers: 0 }, 'unmount cancels pending rAF and fallback timer')
  assert.equal(hCancel.cancelledCounts().rafs >= 1 && hCancel.cancelledCounts().timers >= 1, true, 'cancelAnimationFrame and clearTimeout called')
  assert.equal(cEl.style.opacity, '', 'unmount clears inline opacity')
  assert.equal(cEl.style.transform, '', 'unmount clears inline transform')
  assert.equal(cEl.hasAttribute(CASE.enteringAttr), false, 'unmount clears entering attribute')

  // Remounting after mid-flight cancellation must not replay
  hCancel.mountChat()
  const cElAfter = hCancel.bubbleElementForKey(cNode.key).el
  assert.equal(hCancel.entranceStartsFor(cElAfter), 0, 'cancelled bubble does not replay on remount')
})

test('U02-EP: history prepend, invalid/error/non-append results, and cross-session same-seq isolation', async (t) => {
  const w = journalWriter(10)
  const h = await createEntranceHarness(t, { initialEntries: [] })
  h.sourceOf().replace([], false)
  h.mountChat()
  await h.settle()

  // Prepend older history -> zero animations
  const olderWriter = journalWriter(0)
  const olderStart = olderWriter.turnStart(1)
  const olderSent = olderWriter.sentResult(1, CASE.copy.prependedOld)
  const olderEnd = olderWriter.turnEnd(1)
  h.sourceOf().prepend([olderStart, olderSent, olderEnd], false)
  h.renderChat()
  const oldNode = h.nodesOf().find((n) => n.id === 'send:' + olderSent.event.seq)
  assert.ok(oldNode)
  assert.equal(h.entranceStartsFor(h.bubbleElementForKey(oldNode.key).el), 0, 'prepended history never animates')

  // Failed / blank / non-append surface replacement -> zero bubbles, zero animations
  h.sourceOf().append(w.turnStart(2))
  h.sourceOf().append(w.sentResult(2, CASE.copy.failedSend, { isError: true }))
  h.sourceOf().append(w.sentResult(2, CASE.copy.blankSend))
  h.sourceOf().append(w.sentResult(2, CASE.copy.failedSend, { surfaceOp: 'replace' }))
  h.sourceOf().append(w.turnEnd(2))
  h.renderChat()
  assert.equal(h.nodesOf().length, 1, 'error, blank and non-append results publish no bubbles')
  assert.equal(h.scheduledRafTotal(), 0, 'zero animations for non-published results')

  // Cross-session isolation: switch to session B with same seq=2 as session A's olderSent
  const boundaryB = { version: CASE.boundaryVersion, sessionId: CASE.sessionB, afterSeq: 0, lastLegacyTurn: 0 }
  h.unmountChat()
  h.setActiveSession(CASE.sessionB, boundaryB)
  await h.settle()
  h.sourceOf(CASE.sessionB).replace([], false)
  h.mountChat(CASE.sessionB)
  await h.settle()

  const wb = journalWriter(0)
  h.sourceOf(CASE.sessionB).append(wb.turnStart(1))
  const bSent = wb.sentResult(1, CASE.copy.sessionBReply)
  assert.equal(bSent.event.seq, olderSent.event.seq, 'session B reuses the exact same durable seq as session A')
  h.sourceOf(CASE.sessionB).append(bSent)
  h.renderChat()
  const bNode = h.nodesOf(CASE.sessionB).find((n) => n.id === 'send:' + bSent.event.seq)
  assert.equal(h.entranceStartsFor(h.bubbleElementForKey(bNode.key).el), 1, 'same seq in a distinct session enters once independently')
  h.advanceMs(CASE.motion.settleMs)

  // Switch back to session A -> baseline rebuilt, no replay
  h.unmountChat()
  h.setActiveSession(CASE.sessionA, { version: CASE.boundaryVersion, sessionId: CASE.sessionA, afterSeq: 0, lastLegacyTurn: 0 })
  await h.settle()
  h.mountChat(CASE.sessionA)
  await h.settle()
  for (const node of h.nodesOf(CASE.sessionA)) {
    assert.equal(h.entranceStartsFor(h.bubbleElementForKey(node.key).el), 0, 'switching back to session A replays nothing')
  }
})

test('U02-BROWSER: real Chromium computes spring entrance, preserves single copy text, respects reduced motion, and keeps scrollTop stable on remount', { skip: !chromeBinary() }, async (t) => {
  t.after(() => stopBrowser())
  const { devtools } = await sharedBrowser()
  const runInChrome = async (reduced) => {
    const { targetId } = await devtools.send('Target.createTarget', { url: 'about:blank' })
    try {
      const { sessionId } = await devtools.send('Target.attachToTarget', { targetId, flatten: true })
      await devtools.send('Page.enable', {}, sessionId)
      await devtools.send('Emulation.setEmulatedMedia', {
        features: [{ name: 'prefers-reduced-motion', value: reduced ? 'reduce' : 'no-preference' }],
      }, sessionId)
      const { frameTree } = await devtools.send('Page.getFrameTree', {}, sessionId)
      const html = '<!doctype html><html><head><meta charset="utf-8"><base href="http://fishball-child.test/"><style>'
        + '#scroller{height:120px;overflow:auto;position:relative}'
        + '.spacer{height:300px}'
        + '[data-fishball-message]{padding:8px 14px}'
        + '</style></head><body><div id="scroller"><div class="spacer"></div><div id="slot"></div></div></body></html>'
      await devtools.send('Page.setDocumentContent', { frameId: frameTree.frame.id, html }, sessionId)

      const pageSource = fs.readFileSync(PAGE_CLIENT, 'utf8')
      const expr = `(async () => {
        const reg = []
        window.__ModuleLoader__ = { load: (entry) => reg.push(entry) }
        ${pageSource}
        const entry = reg.find((r) => r.id === 'fishball-page')
        const hooks = { effects: [], refs: [] }
        const fakeReact = {
          Fragment: Symbol('frag'),
          createElement: (type, props, ...children) => ({ type, props: props ?? {}, children }),
          useMemo: (fn) => fn(),
          useRef: (v) => { const r = { current: v }; hooks.refs.push(r); return r },
          useLayoutEffect: (fn) => { hooks.effects.push(fn) },
          useEffect: (fn) => { hooks.effects.push(fn) },
          useSyncExternalStore: (_s, get) => get(),
        }
        const primitives = new Proxy({ MarkdownText: ({ text }) => ({ type: 'span', props: {}, children: [text] }) }, {
          get: (t, k) => k in t ? t[k] : () => null,
        })
        const plugin = entry.factory((id) => id === 'react' ? fakeReact : primitives)
        const listeners = new Set()
        let entries = []
        let rev = 0
        let snap = { entries, hasMore: false, revision: rev, change: { kind: 'replace', entries } }
        const eventSource = {
          getSnapshot: () => snap,
          subscribe: (fn) => { listeners.add(fn); return () => listeners.delete(fn) },
          append: (e) => { entries = [...entries, e]; rev += 1; snap = { entries, hasMore: false, revision: rev, change: { kind: 'append', entries: [e] } }; listeners.forEach((fn) => fn()) },
        }
        const current = { getSnapshot: () => ({ key: 'sess-1' }), subscribe: () => () => {} }
        const list = { getSnapshot: () => ({ byId: { 'sess-1': { id: 'sess-1' } } }), subscribe: () => () => {} }
        const panelInfo = { getSnapshot: () => ({ activePanelId: null }), subscribe: () => () => {} }
        const origFetch = window.fetch
        window.fetch = async () => new Response(JSON.stringify({ sessionId: 'sess-1', directReply: { version: 1, sessionId: 'sess-1', afterSeq: 0, lastLegacyTurn: 0 } }), { status: 200, headers: { 'content-type': 'application/json' } })
        let ManagerMessage
        const disposers = []
        plugin.apply({
          effect: (fn) => { const d = fn(); disposers.push(d); return d },
          slots: {
            register: (opts, Comp) => { if (opts.name === 'conversation.chat.node' && opts.key === 'fishball-message') ManagerMessage = Comp; return () => {} },
            inject: (_n, fn) => fn(),
            entries: () => [], subscribe: () => () => {}, getVersion: () => 0,
          },
          layout: { panelInfo, selectPanel() {}, toggleSidebar() {} },
          uiWorkspace: { openSession: async () => {} },
          uiSession: { adapter: { current }, sessionStatus: (() => { const none = new Map(); return { getSnapshot: () => none, subscribe: () => () => {}, async mark() {} } })() },
          uiConversation: { events: { register: () => () => {} }, userText: { register: () => () => {} } },
          sessions: { list, binding: () => ({ sessionId: 'sess-1', eventSource }) },
          locale: { bind: () => (k) => k, subscribe: () => () => {}, getLocale: () => ({ active: 'en' }), setLocale() {} },
          configForms: { get: (ns) => {
            const snapshot = ns === ${JSON.stringify(CASE.configForms.locale)} ? { status: ${JSON.stringify(CASE.configForms.ready)}, value: { preference: 'en' } } : { status: ${JSON.stringify(CASE.configForms.loading)} }
            return { getSnapshot: () => snapshot, subscribe: () => () => {} }
          } },
          shortcuts: { catalog: { getSnapshot: () => ({ entries: [] }), subscribe: () => () => {} }, config: { getSnapshot: () => ({ status: 'ready', value: { revision: 1, overrides: {} } }), subscribe: () => () => {} }, setBinding: async () => ({ status: 'saved' }) },
        })
        await new Promise((r) => setTimeout(r, 20))

        // Append live sent event
        const sentEvent = { type: 'event', event: { type: 'tool/result', seq: 5, time: 5, surfaceOp: 'append', data: { turn: 1, step: 1, message: { isError: false }, meta: { fishballMessage: 'Hello browser bubble' } } } }
        eventSource.append(sentEvent)

        const mountOnce = () => {
          hooks.effects.length = 0
          hooks.refs.length = 0
          const vnode = ManagerMessage({ viewedSessionId: 'sess-1', node: { key: 'k:send:5', id: 'send:5', data: { text: 'Hello browser bubble', turn: 1, phase: 'sent', seq: 5 } }, t: (k) => k })
          const inner = vnode.type(vnode.props)
          const el = document.createElement('div')
          el.setAttribute('data-fishball-message', '')
          el.textContent = inner.children[0].props.text
          document.getElementById('slot').replaceChildren(el)
          hooks.refs[0].current = el
          const cleanups = hooks.effects.map((fn) => fn())
          return { el, cleanup: () => cleanups.forEach((c) => c?.()) }
        }

        const scroller = document.getElementById('scroller')
        scroller.scrollTop = 180
        const scrollBefore = scroller.scrollTop
        const first = mountOnce()
        const startOpacity = parseFloat(getComputedStyle(first.el).opacity)
        const startTransform = getComputedStyle(first.el).transform
        const textCount = first.el.textContent
        await new Promise((r) => setTimeout(r, 520))
        const endOpacity = parseFloat(getComputedStyle(first.el).opacity)
        const endTransform = getComputedStyle(first.el).transform
        const endInlineOpacity = first.el.style.opacity
        const endInlineTransform = first.el.style.transform
        const scrollAfterFirst = scroller.scrollTop

        // Unmount & remount old bubble: must not animate or shift scrollTop
        first.cleanup()
        const second = mountOnce()
        const remountOpacity = parseFloat(getComputedStyle(second.el).opacity)
        const remountTransform = getComputedStyle(second.el).transform
        const scrollAfterRemount = scroller.scrollTop
        second.cleanup()
        disposers.reverse().forEach((d) => d?.())
        window.fetch = origFetch
        return { startOpacity, startTransform, textCount, endOpacity, endTransform, endInlineOpacity, endInlineTransform, scrollBefore, scrollAfterFirst, remountOpacity, remountTransform, scrollAfterRemount }
      })()`
      const result = await devtools.send('Runtime.evaluate', { expression: expr, awaitPromise: true, returnByValue: true }, sessionId)
      if (result.exceptionDetails) throw new Error(result.exceptionDetails.exception?.description ?? result.exceptionDetails.text)
      return result.result.value
    } finally {
      await devtools.send('Target.closeTarget', { targetId }).catch(() => {})
    }
  }

  const normal = await runInChrome(false)
  assert.equal(normal.startOpacity, 0, 'normal motion starts at computed opacity 0')
  assert.notEqual(normal.startTransform, 'none', 'normal motion starts with translateY transform')
  assert.equal(normal.textCount, 'Hello browser bubble', 'single copy of bubble text')
  assert.equal(normal.endOpacity, 1, 'settles to computed opacity 1')
  assert.equal(normal.endTransform, 'none', 'settles to transform none')
  assert.equal(normal.endInlineOpacity, '', 'inline opacity cleared')
  assert.equal(normal.endInlineTransform, '', 'inline transform cleared')
  assert.equal(normal.remountOpacity, 1, 'remounted row stays at opacity 1')
  assert.equal(normal.remountTransform, 'none', 'remounted row has transform none')
  assert.equal(normal.scrollAfterFirst, normal.scrollBefore, 'entrance does not jump scrollTop')
  assert.equal(normal.scrollAfterRemount, normal.scrollBefore, 'remount does not jump scrollTop')

  const reduced = await runInChrome(true)
  assert.equal(reduced.startOpacity, 1, 'reduced motion starts directly at opacity 1')
  assert.equal(reduced.startTransform, 'none', 'reduced motion applies no transform')
  assert.equal(reduced.remountOpacity, 1)
  assert.equal(reduced.scrollAfterRemount, reduced.scrollBefore)
})
