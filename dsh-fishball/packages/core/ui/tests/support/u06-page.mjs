/**
 * U06 (DESIGN.md §41.4 row 10, owner decisions D1–D4 of 2026-12-18): the real fishball-page client, unread, on
 * ./nav-page.mjs (the current DSH's real shortcut service, so the page's gate reaches protection and the conversation
 * is shown), DSH's real ConversationNodeAssembler over a SessionEventSource with DSH's event-window contract
 * (dsh-api-session-controller contract/events.ts: replace / prepend / append), and a DSH-shaped shell in the page's
 * document: the native scroll container [data-conversation-scroll] holding the chat root (data-chat-following-tail
 * while DSH follows the bottom), and the composer seat holding DSH's contenteditable composer input.
 *
 * Harness plumbing, not an oracle:
 * - a deterministic clock: performance.now, requestAnimationFrame and timers are virtual and advance only through
 *   `advance(ms)`;
 * - every change a script makes to the shell (scroll position, composer text / attributes / focus / selection,
 *   window scrolling) is recorded in `changes()`; the owner's and DSH's own actions run `quiet` and are not;
 * - each chat mount is a new React root, so a remount gets new bubble elements, as a browser's DOM does;
 * - bubble elements log every inline style write; an entrance start is a change from rest (no inline opacity below
 *   1, no inline transform) to displaced, so no private value, timing or spring parameter is read;
 * - MarkdownText (DSH's primitive the bubble renders its body with) counts mounts and unmounts per text, so a
 *   bubble that disappears even for one render is seen.
 */
import assert from 'node:assert/strict'
import { createEvent } from 'fishball-test-helpers/fake-dom'
import { deferred, findAll, textOf } from 'fishball-test-helpers/react-shim'
import { NAV_PAGE, navPage } from './nav-page.mjs'
import { realUserText } from './user-text-sdk.mjs'

export const U06 = Object.freeze({
  manager: NAV_PAGE.manager, other: NAV_PAGE.other, panel: 'fishball-taskboard',
  target: 'chat', kind: 'fishball-message', bubble: 'data-fishball-message', chatSlot: NAV_PAGE.slot.chatNode,
  /** The page's mark of a protected gate over the shown manager conversation (LITE's protectedMarker). */
  protectedMarker: 'data-fishball-session',
  reducedQuery: '(prefers-reduced-motion: reduce)',
  get: 'GET',
  boundaryVersion: 1,
  delivery: 'fishballMessage',
  events: Object.freeze({ start: 'turn/start', end: 'turn/end', assistant: 'assistant/message', result: 'tool/result', marker: 'plugin:fishball/direct-reply' }),
  shell: Object.freeze({
    scroll: 'data-conversation-scroll', followingTail: 'data-chat-following-tail', region: 'data-conversation-region',
    chatRegion: 'chat', composerRegion: 'composer', seat: 'data-composer-seat', input: 'data-composer-input',
    viewport: Object.freeze({ width: 720, height: 600, contentHeight: 4000 }),
  }),
  chatRoot: 'u06-chat-',
  /** Observation steps and budgets of the virtual clock, not expected durations. */
  clock: Object.freeze({ startMs: 1000, frameMs: 16, settleMs: 3000 }),
  rest: Object.freeze({ opacity: Object.freeze(['', '1']), transform: Object.freeze(['', 'none']) }),
  /** What changes an element, the selection or the window (D1: Fishball's motion does none of these to DSH's shell). */
  mutators: Object.freeze({
    element: Object.freeze(['setAttribute', 'removeAttribute', 'toggleAttribute', 'append', 'appendChild', 'prepend', 'insertBefore', 'removeChild',
      'replaceChildren', 'replaceWith', 'before', 'after', 'remove', 'insertAdjacentElement', 'insertAdjacentHTML', 'insertAdjacentText',
      'focus', 'blur', 'click', 'dispatchEvent', 'scroll', 'scrollTo', 'scrollBy', 'scrollIntoView', 'scrollIntoViewIfNeeded',
      'setSelectionRange', 'setRangeText', 'select', 'animate']),
    properties: Object.freeze(['scrollTop', 'scrollLeft', 'textContent', 'innerHTML', 'innerText', 'value', 'contentEditable', 'tabIndex', 'hidden', 'inert', 'className', 'id']),
    selection: Object.freeze(['addRange', 'collapse', 'collapseToEnd', 'collapseToStart', 'deleteFromDocument', 'empty', 'extend', 'modify',
      'removeAllRanges', 'removeRange', 'selectAllChildren', 'setBaseAndExtent', 'setPosition']),
    /** On bubbles only scrolling and focus are DSH's (a bubble may animate its own inline style and attributes). */
    bubble: Object.freeze(['scroll', 'scrollTo', 'scrollBy', 'scrollIntoView', 'scrollIntoViewIfNeeded', 'focus']),
    bubbleProperties: Object.freeze(['scrollTop', 'scrollLeft']),
    window: Object.freeze(['scroll', 'scrollTo', 'scrollBy']),
  }),
})

/** A manager boundary answer of the session route (fishball-core src/session/route.js shape). */
export const boundaryOf = (sessionId, afterSeq = 0, lastLegacyTurn = 0) => ({ version: U06.boundaryVersion, sessionId, afterSeq, lastLegacyTurn })

/** SessionEventSource with DSH's MutableSessionEventSource semantics (one change per publish). */
export function eventSource(initial = []) {
  const listeners = new Set()
  let entries = [...initial]
  let snapshot = { entries, hasMore: false, revision: 0, change: { kind: 'replace', entries } }
  const publish = (hasMore, change) => {
    snapshot = { entries: [...entries], hasMore, revision: snapshot.revision + 1, change }
    for (const listener of [...listeners]) listener()
  }
  return {
    getSnapshot: () => snapshot,
    subscribe(listener) { listeners.add(listener); return () => listeners.delete(listener) },
    replace(next, hasMore = false) { entries = [...next]; publish(hasMore, { kind: 'replace', entries: [...next] }) },
    /** Appends each entry as its own change, as DSH's MutableSessionEventSource.append publishes one entry per change. */
    append(...added) { for (const entry of added) { entries = [...entries, entry]; publish(snapshot.hasMore, { kind: 'append', entries: [entry] }) } },
    /** DSH's settle-assistant change: a streamed assistant attempt settles (optionally into a durable entry). */
    settleAssistant(attemptId, entry) {
      if (entry) entries = [...entries, entry]
      publish(snapshot.hasMore, { kind: 'settle-assistant', attemptId, ...(entry ? { entry } : {}) })
    },
  }
}

/** Journal entries of one Session (seq increases by one per entry). */
export function journal(startSeq = 0) {
  let seq = startSeq
  const E = U06.events
  const record = (type, data, extra = {}) => ({ type: 'event', event: { type, seq: ++seq, time: seq, data, ...extra } })
  const text = (value) => ({ type: 'text', text: value })
  const append = { surfaceOp: 'append' }
  const writer = {
    start: (turn) => record(E.start, { turn }),
    end: (turn) => record(E.end, { turn, reason: { kind: 'completed' } }),
    /** A successful message_user settlement carrying the delivered Markdown (one Fishball bubble). */
    send(turn, body) {
      const callId = 'u06-call-' + (seq + 1)
      return record(E.result, {
        turn, step: 1,
        message: { id: 'u06-result-' + callId, role: 'tool', toolCallId: callId, source: { callId }, isError: false, content: [text(JSON.stringify({ shown: true }))] },
        meta: { [U06.delivery]: body },
      }, append)
    },
    assistant: (turn, step, body) => record(E.assistant, { turn, step, stream: [], message: { id: 'u06-assistant-' + turn + '-' + step, role: 'assistant', content: [text(body)] } }, append),
    marker: (turn, assistantSeq) => record(E.marker, { turn, assistantSeq }, { ignorable: true }),
    /** A completed turn whose final assistant text is selected as a direct reply. */
    directTurn(turn, body) {
      const opening = writer.start(turn)
      const final = writer.assistant(turn, 1, body)
      return [opening, final, writer.end(turn), writer.marker(turn, final.event.seq)]
    },
    /** A completed turn of sends. */
    sendTurn: (turn, bodies) => [writer.start(turn), ...bodies.map((body) => writer.send(turn, body)), writer.end(turn)],
    lastSeq: () => seq,
  }
  return writer
}

const camel = (name) => String(name).replace(/-(\w)/g, (_m, c) => c.toUpperCase())
const kebab = (name) => String(name).replace(/[A-Z]/g, (c) => '-' + c.toLowerCase())

function descriptorOf(target, prop) {
  for (let at = target; at; at = Object.getPrototypeOf(at)) {
    const found = Object.getOwnPropertyDescriptor(at, prop)
    if (found) return found
  }
  return undefined
}

/** Wrap `methods` and `properties` of `target` so that each call or write reaches `note(name)` first. */
function instrument(target, methods, properties, note) {
  for (const name of methods) {
    const original = target[name]
    target[name] = function (...args) { note(name); return typeof original === 'function' ? original.apply(target, args) : undefined }
  }
  for (const name of properties) {
    const found = descriptorOf(target, name)
    let backing = found && 'value' in found ? found.value : undefined
    Object.defineProperty(target, name, {
      configurable: true, enumerable: true,
      get: found?.get ? () => found.get.call(target) : () => backing,
      set(value) { note(name); if (found?.set) found.set.call(target, value); else backing = value },
    })
  }
}

/** An inline style declaration that reports every write as `{prop, value}` (camelCase names). */
function styleLog(onWrite) {
  const values = {}
  const write = (prop, value) => { values[prop] = value === null || value === undefined ? '' : String(value); onWrite(prop, values[prop]) }
  const api = {
    setProperty: (name, value) => write(camel(name), value),
    removeProperty: (name) => { const old = values[camel(name)] ?? ''; write(camel(name), ''); return old },
    getPropertyValue: (name) => values[camel(name)] ?? '',
  }
  return new Proxy(values, {
    get(target, prop) {
      if (Object.hasOwn(api, prop)) return api[prop]
      if (prop === 'cssText') return Object.entries(target).filter(([, v]) => v !== '').map(([k, v]) => kebab(k) + ': ' + v).join('; ')
      return typeof prop === 'string' ? target[prop] ?? '' : undefined
    },
    set(target, prop, value) {
      if (prop === 'cssText') {
        for (const key of Object.keys(target)) write(key, '')
        for (const part of String(value).split(';')) { const [k, ...v] = part.split(':'); if (k.trim()) write(camel(k.trim()), v.join(':').trim()) }
        return true
      }
      write(String(prop), value)
      return true
    },
  })
}

const atRest = (style) => U06.rest.opacity.includes(style.opacity ?? '') && U06.rest.transform.includes(style.transform ?? '')

/** Entrance starts in a bubble's style log: each change from rest to displaced (by sequence number). */
export function entranceStarts(writes) {
  const style = {}
  const starts = []
  for (const { prop, value, seq } of writes) {
    const before = atRest(style)
    style[prop] = value
    if (before && !atRest(style)) starts.push(seq)
  }
  return starts
}

/**
 * One shown Fishball page. Options: `sources` (session id -> initial journal entries), `boundary` (the manager's
 * directReply answer), `reduced` (prefers-reduced-motion).
 */
export async function openU06(t, { sources: initialSources = {}, boundary = boundaryOf(U06.manager), reduced = false } = {}) {
  let seq = 0
  const next = () => ++seq
  const changes = []
  let quiet = 0
  const asOwner = (fn) => { quiet += 1; try { return fn() } finally { quiet -= 1 } }
  const note = (on) => (name) => { if (quiet === 0) changes.push({ seq: next(), on, name }) }

  // --- the virtual clock ------------------------------------------------------------------------
  const clock = { now: U06.clock.startMs, nextId: 1, rafs: new Map(), timers: new Map(), rafsScheduled: 0, timersMade: [] }
  const advance = (ms) => {
    const end = clock.now + ms
    while (clock.now < end) {
      clock.now = Math.min(end, clock.now + U06.clock.frameMs)
      const frame = [...clock.rafs.values()]
      clock.rafs.clear()
      for (const callback of frame) callback(clock.now)
      for (const [id, timer] of [...clock.timers]) if (timer.at <= clock.now && clock.timers.delete(id)) timer.fn(...timer.args)
    }
  }

  // --- the manager lookup (GET api/fishball/session) -------------------------------------------
  const lookup = { calls: [], hold: false, answer: { sessionId: U06.manager, directReply: boundary } }
  const respond = (body) => Response.json(body)
  const session = (method) => {
    if (method !== U06.get) return respond(lookup.answer)
    const call = { seq: next(), held: lookup.hold, ...deferred() }
    lookup.calls.push(call)
    if (!call.held) return respond(lookup.answer)
    return call.promise
  }

  // --- event sources and bindings --------------------------------------------------------------
  const sources = new Map(Object.entries(initialSources).map(([id, entries]) => [id, eventSource(entries)]))
  const sourceOf = (id) => { if (!sources.has(id)) sources.set(id, eventSource()); return sources.get(id) }

  // --- bubble elements and the MarkdownText body -------------------------------------------------
  const bubbles = []
  const markdown = new Map()
  const markdownOf = (text) => { if (!markdown.has(text)) markdown.set(text, { mounts: 0, unmounts: 0 }); return markdown.get(text) }
  let React
  function MarkdownText({ text }) {
    React.useEffect(() => { markdownOf(text).mounts += 1; return () => { markdownOf(text).unmounts += 1 } }, [text])
    return text
  }

  const shell = {}
  let dom
  const rect = (height) => () => ({ x: 0, y: 0, top: 0, left: 0, right: U06.shell.viewport.width, bottom: height, width: U06.shell.viewport.width, height })
  const focus = { current: null }
  const bubbleElement = (path, tag) => {
    if (!path.startsWith('root:' + U06.chatRoot)) return undefined
    const el = dom.createElement(tag)
    const writes = []
    el.style = styleLog((prop, value) => writes.push({ seq: next(), prop, value, at: clock.now }))
    el.getBoundingClientRect = rect(48)
    instrument(el, U06.mutators.bubble, U06.mutators.bubbleProperties, note('bubble'))
    const focusOf = el.focus
    el.focus = function () { focusOf.call(el); focus.current = el }
    asOwner(() => shell.chat.append(el))
    bubbles.push({ path, el, writes })
    return el
  }

  const chatSlots = new Map()
  const drawn = new Map()
  let ctxRef
  const page = await navPage(t, {
    session,
    element: bubbleElement,
    // A chat host path is on screen when the latest render drew it (stand-ins outlive their render, as in navPage).
    rendered: (at) => { if (at.startsWith('root:' + U06.chatRoot)) drawn.set(at, page.shim.renders()) },
    react(shimReact) { React = shimReact },
    primitives: { MarkdownText },
    prepare(sandboxPage, ctx) {
      ctxRef = ctx
      dom = sandboxPage.dom
      const w = sandboxPage.window
      w.performance = { now: () => clock.now, timeOrigin: 0 }
      w.requestAnimationFrame = (fn) => { const id = clock.nextId++; clock.rafsScheduled += 1; clock.rafs.set(id, fn); return id }
      w.cancelAnimationFrame = (id) => { clock.rafs.delete(id) }
      w.setTimeout = (fn, ms = 0, ...args) => { const id = clock.nextId++; clock.timers.set(id, { fn, args, at: clock.now + Number(ms || 0) }); clock.timersMade.push({ id, seq: next() }); return id }
      w.clearTimeout = (id) => { clock.timers.delete(id) }
      const media = w.matchMedia
      const reducedList = { media: U06.reducedQuery, onchange: null, get matches() { return reduced }, addEventListener() {}, removeEventListener() {}, addListener() {}, removeListener() {}, dispatchEvent: () => true }
      w.matchMedia = (query) => (String(query) === U06.reducedQuery ? reducedList : media(query))
      instrument(w, U06.mutators.window, [], note('window'))

      // DSH's shell: the scroll container with the chat root, and the composer seat with its input.
      const S = U06.shell
      const make = (attrs, height) => { const el = dom.createElement('div'); for (const [k, v] of Object.entries(attrs)) el.setAttribute(k, v); el.getBoundingClientRect = rect(height); return el }
      shell.scroller = make({ [S.scroll]: '' }, S.viewport.height)
      shell.chat = make({ [S.region]: S.chatRegion, [S.followingTail]: '' }, S.viewport.contentHeight)
      shell.seat = make({ [S.seat]: '', [S.region]: S.composerRegion }, 80)
      shell.composer = make({ [S.input]: '', contenteditable: 'true', role: 'textbox', 'aria-multiline': 'true' }, 40)
      shell.scroller.scrollHeight = S.viewport.contentHeight
      shell.scroller.clientHeight = S.viewport.height
      shell.scroller.scrollTop = S.viewport.contentHeight - S.viewport.height
      shell.scroller.scrollLeft = 0
      shell.scroller.append(shell.chat)
      shell.seat.append(shell.composer)
      dom.body.append(shell.scroller, shell.seat)
      for (const [name, el] of Object.entries(shell)) {
        instrument(el, U06.mutators.element, U06.mutators.properties, note(name))
        el.style = styleLog((prop) => note(name)('style.' + prop))
        const focusOf = el.focus
        el.focus = function () { focusOf.call(el); focus.current = el }
      }
      // The owner's caret in the composer; the page reads it through getSelection.
      shell.selection = { anchorNode: shell.composer, focusNode: shell.composer, anchorOffset: 0, focusOffset: 0, rangeCount: 1, isCollapsed: true, type: 'Caret',
        getRangeAt: () => ({ startContainer: shell.composer, endContainer: shell.composer }), toString: () => '' }
      instrument(shell.selection, U06.mutators.selection, [], note('selection'))
      w.getSelection = () => shell.selection
      sandboxPage.document.getSelection = () => shell.selection
      Object.defineProperty(sandboxPage.document, 'activeElement', { configurable: true, get: () => focus.current ?? dom.body, set: () => note('document')('activeElement') })

      const register = ctx.slots.register
      ctx.slots.register = (options, Component) => {
        const off = register(options, Component)
        if (options.name !== U06.chatSlot) return off
        const slot = { Component, inject: options.inject, alive: true }
        chatSlots.set(options.key, slot)
        return () => { slot.alive = false; if (chatSlots.get(options.key) === slot) chatSlots.delete(options.key); return off?.() }
      }
      // DSH answers the same binding object while its generation (event source) lives.
      const bindings = new WeakMap()
      ctx.sessions.binding = (id) => {
        const source = sourceOf(id)
        if (!bindings.has(source)) bindings.set(source, { sessionId: id, eventSource: source })
        return bindings.get(source)
      }
    },
  })

  // --- DSH's chat: the real assembler per source object, a persistent root per mount ---------------
  const { sdk: DSH } = realUserText()
  const assemblers = new Map()
  const chat = { root: null, sessionId: null, generation: 0 }
  const render = () => {
    if (!chat.root) return
    const nodes = assemblerFor(sourceOf(chat.sessionId)).nodes()
    page.shim.mount(chat.root, () => {
      const slot = chatSlots.get(U06.kind)
      if (!slot) return []
      return nodes.map((node) => React.createElement(slot.Component, { key: node.key, ...slot.inject?.(chat.sessionId), node, t: (key) => key }))
    })
  }
  function assemblerFor(source) {
    if (assemblers.has(source)) return assemblers.get(source)
    const registry = new DSH.ConversationEventRegistry({ effect: (mount) => mount() })
    for (const { definition, disposed } of page.log.conversationDefinitions) if (!disposed) registry.register(definition)
    const visible = new Map()
    const collect = (nodes) => { for (const node of nodes) visible.set(node.key, node); return [...visible.values()] }
    const view = { target: U06.target, create: () => ({ empty: [], replace: ({ nodes }) => { visible.clear(); return collect(nodes) }, apply: ({ upserts }) => collect(upserts) }) }
    const assembler = new DSH.ConversationNodeAssembler(registry, { entries: () => [view] }, { entries: () => [], forTarget: () => undefined })
    assembler.activateTarget(U06.target)
    const initial = source.getSnapshot()
    if (initial.entries.length > 0) { assembler.replaceWindow(initial.entries, initial.hasMore); assembler.flush() }
    // Subscribed after the page (the page bound this source first), as DSH's chat view renders after the change.
    const off = source.subscribe(() => {
      const { change, entries, hasMore } = source.getSnapshot()
      if (change.kind === 'replace') assembler.replaceWindow(entries, hasMore)
      else if (change.kind === 'prepend') assembler.prepend(change.entries, hasMore)
      else if (change.kind === 'settle-assistant') assembler.settleAssistant(change.attemptId, change.entry)
      else for (const entry of change.entries) assembler.append(entry)
      assembler.flush()
      if (chat.root && sourceOf(chat.sessionId) === source) render()
    })
    const rec = { nodes: () => [...visible.values()].filter((n) => n.kind === U06.kind && n.visibility !== 'hidden'), off }
    assemblers.set(source, rec)
    return rec
  }
  const mountChat = (sessionId = U06.manager) => {
    chat.generation += 1
    chat.root = U06.chatRoot + chat.generation
    chat.sessionId = sessionId
    render()
  }
  const unmountChat = () => {
    if (!chat.root) return
    const root = chat.root
    chat.root = null
    page.shim.unmountRoot(root)
  }
  t.after(() => { unmountChat(); for (const rec of assemblers.values()) rec.off() })

  /** Whether a render path lies under the node key's segment (`/<key>:<Component>/…`; send:2 is not send:21). */
  const ownedBy = (at, key) => { const from = at.indexOf('/' + key); if (from < 0) return false; return [undefined, '/', ':'].includes(at[from + key.length + 1]) }
  /** The rendered bubbles of the mounted chat, in order: `{key, text, el, inner, writes}`. */
  const shown = () => {
    if (!chat.root) return []
    const prefix = 'root:' + chat.root + '/'
    const mine = bubbles.filter((b) => b.path.startsWith(prefix) && drawn.get(b.path) === page.shim.renders())
    const nodes = assemblerFor(sourceOf(chat.sessionId)).nodes()
    const texts = findAll(page.shim.treeOf(chat.root), ({ props }) => Object.hasOwn(props, U06.bubble)).map(textOf)
    // A visible node whose component renders no bubble (e.g. a reply the page does not publish) is not shown.
    const rows = nodes.map((node) => ({ node, own: mine.filter((b) => ownedBy(b.path, node.key)).sort((a, b) => a.path.length - b.path.length) }))
      .filter(({ own }) => own.length > 0)
    assert.equal(rows.length, texts.length, 'fbtest: one rendered bubble per node with a bubble element')
    return rows.map(({ node, own }, index) => ({ key: node.key, id: node.id, text: texts[index], el: own[0].el, writes: own[0].writes, inner: own.slice(1) }))
  }
  const S = U06.shell
  const owner = {
    /** The owner focuses the composer and types (key events reach the composer and the page's document listeners). */
    type(text) {
      const prevented = []
      asOwner(() => {
        shell.composer.focus()
        for (const key of text) {
          for (const type of ['keydown', 'beforeinput', 'input', 'keyup']) {
            const event = createEvent(type, { key, code: 'Key' + key.toUpperCase(), data: key, inputType: 'insertText', isComposing: false, target: shell.composer })
            if (type === 'input') { shell.composer.textContent += key; shell.selection.anchorOffset = shell.selection.focusOffset = shell.composer.textContent.length }
            shell.composer.dispatchEvent(event)
            for (const { fn } of page.documentListeners(type)) fn(event)
            if (event.defaultPrevented) prevented.push(type + ':' + key)
          }
        }
      })
      return prevented
    },
    /** The owner scrolls up: DSH stops following the bottom. */
    scrollUp(top) {
      asOwner(() => {
        shell.scroller.scrollTop = top
        shell.chat.removeAttribute(S.followingTail)
        for (const type of ['wheel', 'scroll']) shell.scroller.dispatchEvent(createEvent(type, { deltaY: -top, bubbles: type === 'wheel' }))
      })
    },
  }
  return {
    page, shell, owner, lookup, changes: () => changes, clock, advance,
    settle: () => page.settle(),
    /** Advance the clock until any entrance is over, letting promises run. */
    async rest() { advance(U06.clock.settleMs); await page.settle() },
    protected: () => page.html.hasAttribute(U06.protectedMarker),
    activeElement: () => focus.current,
    sourceOf, mountChat, unmountChat, rerender: render, shown, markdownOf, bubbles: () => bubbles,
    texts: () => shown().map((b) => b.text),
    /** DSH binds a new event source object to `id` (a new binding generation). */
    rebind(id) { const fresh = eventSource(sourceOf(id).getSnapshot().entries); sources.set(id, fresh); return fresh },
    viewSession: async (id) => { page.drift(id); await page.settle() },
    selectPanel: async (id) => { ctxRef.layout.selectPanel(id); await page.settle() },
    chatSlotAlive: () => chatSlots.has(U06.kind),
    pendingFrames: () => clock.rafs.size,
    pendingTimer: (id) => clock.timers.has(id),
    seq: () => seq,
    gets: () => lookup.calls.length,
    /** Held lookups not answered yet, oldest first. */
    pending: () => lookup.calls.filter((call) => call.held && !call.answered),
    async answer(call, body) { call.answered = true; call.resolve(Response.json(body)); await page.settle() },
  }
}