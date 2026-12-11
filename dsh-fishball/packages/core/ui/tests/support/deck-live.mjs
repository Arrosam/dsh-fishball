/**
 * The question deck's live Chromium page (owner-approved design v9): fishball-ui's real entry
 * (client.js) and its real asks chunks (client.asks.js and every client.asks-*.js it loads with
 * require.async) in LITE's child document (./lite-env.mjs, ./lite-harness.js), on DSH's page and theme
 * styles, fed `asks` frames on the page connection through the helpers' EventSource stand-in.
 *
 * Harness plumbing, not an oracle:
 * - React is ./deck-react.mjs (DOM kept across renders, so hover, focus, typing and transitions are a
 *   browser's); LITE's own React still runs the fishball-page client, whose slots are inert here;
 * - DSH's conversation column is modelled minimally: a [data-conversation-scroll] column holding the
 *   transcript, the `conversation.input.dock` seat and the composer seat. The composer seat shows a
 *   stand-in of DSH's own composer (a textarea showing the session's input draft; typing in it edits the
 *   draft) unless a `conversation.composer` chain entry is registered whose `select(owner)` matches the
 *   current session (recorded so a case can see that none is); dock entries render with
 *   `{sessionId, renderSlot, inputActions, useInput, t}` (DSH's SessionStandardProps input face), and
 *   `renderSlot(key, owner)` renders every entry of the child slot `key` with the owner props;
 * - the session input (DSH's InputState / InputActions, approach D 2026-12-11) is a scripted model:
 *   `{draft, draftRev, phase, occurrences, attachmentIds}` (attachmentIds: the ids a case attaches; cleared with an
 *   accepted send); `submit()` (DSH's own Send) only counts its calls; (occurrences: reference chips `{offset, length, …}` a case sets);
 *   `useInput(selector)` subscribes with useSyncExternalStore; `captureInsertion()` answers
 *   `{start, end, draftRev}` (the caret at the draft's end; a case may skew its draftRev so that only a
 *   write using the rendered draftRev passes the guard);
 *   `insertText(text, span)` applies only when span.draftRev is current, phase is 'plain' and
 *   0 ≤ start ≤ end ≤ draft length (DSH's revision guard; false otherwise), bumps draftRev, moves the reference
 *   chips after the replaced span with the text, and every call is recorded; a case edits the draft as the user would and scripts DSH's send phases
 *   (`sending`, then `plain` with the draft cleared on acceptance or kept on refusal);
 *   `noInput: true` mounts the dock without the input face (a host without it);
 * - a case may register a recording `fishball.waiting.row` occupant (`rowSlot`), as the Task Board does;
 * - the primitives are stand-ins drawn with the same React: Button (<button type=button>), Tag
 *   (<span data-tone>), Tooltip (its child), StateDot, icons (<svg aria-hidden>), MarkdownText (a <div> of
 *   the text it is given); any other primitive a chunk reads is a <span> wrapper and is logged;
 * - the locale service keeps the dictionaries a part registers and answers in LITE's active language;
 * - `fetch` of the answer route is answered by the case (`reply`, or held until `release()`), and every
 *   call is recorded with the URL as the page wrote it.
 * Pointer input is DevTools Input (trusted); geometry is Chromium's own layout.
 */
import { mkdirSync, readFileSync, readdirSync, writeFileSync } from 'node:fs'
import path from 'node:path'
import { fileURLToPath } from 'node:url'
import { BROWSER, frontendStyles, themeSheets } from 'fishball-test-helpers/browser'
import { liteDictionaries, startLiteEnvironment } from './lite-env.mjs'
import { UI } from './ui-page.mjs'

export const DECK_LIVE = Object.freeze({
  routes: Object.freeze({ entry: '/ui-entry.js', events: '/fixture/events.mjs', css: '/fixture/dsh.css', react: '/fixture/deck-react.mjs' }),
  /** Every asks chunk fishball-ui ships (client.asks.js and its client.asks-<part>.js siblings). */
  asksChunk: /^client\.asks(?:-[\w-]+)?\.js$/,
  eventSource: fileURLToPath(import.meta.resolve('fishball-test-helpers/event-source')),
  react: path.join(import.meta.dirname, 'deck-react.mjs'),
  primitives: '@deepseek-ai/dsh-client-ui-primitives',
  manager: 'fbtest-deck-manager', other: 'fbtest-deck-other',
  slot: Object.freeze({ dock: 'conversation.input.dock', composer: 'conversation.composer', row: 'fishball.waiting.row' }),
  phase: Object.freeze({ plain: 'plain', sending: 'sending' }),
  stream: 'api/fishball/page/events', topic: 'asks', answerRoute: 'api/fishball/asks/answer',
  ids: Object.freeze({ scroll: 'fbtest-conversation', dock: 'fbtest-dock-seat', composer: 'fbtest-composer-seat', transcript: 'fbtest-transcript' }),
  /** The column's default box (CSS px) and the tab's viewport. */
  width: 760, height: 720, viewport: Object.freeze({ width: 1200, height: 900 }),
  budgetMs: 3000, pollMs: 15,
  rowProbe: 'fbtest-row-probe',
})

/** Runs in the child realm (stringified): keeps the seams for probe.load. */
function prepareDeck(seams, spec) {
  // The page's own slot occupants are not subjects here.
  seams.ctx.slots.register = () => () => {}
  window.deckProbe = { seams, spec, log: { errors: [], requires: [], primitives: [] }, posts: [], rowProps: {}, composers: [], inserts: [], captures: 0, submits: 0 }
}

/** Runs in the child realm: builds the conversation column and loads fishball-ui's entry. */
async function loadDeck() {
  const probe = window.deckProbe
  const { seams: { ctx, platform }, spec } = probe
  // LITE's loader holds one pending script at a time; the asks part loads its chunks concurrently, so
  // each registration is matched to its own script (document.currentScript) here.
  const pending = new Map()
  const liteLoader = window.__ModuleLoader__
  window.__ModuleLoader__ = { load(entry) {
    const src = document.currentScript?.getAttribute('src')
    const resolve = src && pending.get(src)
    if (resolve) { pending.delete(src); resolve(entry) } else liteLoader.load(entry)
  } }
  const loadModule = (src) => new Promise((resolve, reject) => {
    pending.set(src, resolve)
    const script = document.createElement('script')
    script.src = src
    script.onload = () => { if (pending.get(src) === resolve) { pending.delete(src); reject(new Error('no module registered by ' + src)) } }
    script.onerror = () => reject(new Error('script failed ' + src))
    document.head.appendChild(script)
  })
  const error = (e) => { probe.log.errors.push(String(e?.stack ?? e)) }
  window.addEventListener('error', (e) => error(e.error ?? e.message))
  window.addEventListener('unhandledrejection', (e) => error(e.reason))
  for (const level of ['warn', 'error']) { const base = console[level].bind(console); console[level] = (...args) => { probe.log.errors.push(level + ': ' + args.map((a) => String(a?.stack ?? a)).join(' ')); base(...args) } }
  const { createReact } = await import(spec.routes.react)
  const R = createReact({ onError: error })
  const h = R.React.createElement
  probe.React = R

  // --- DSH's page styles, the column -----------------------------------------------------------
  const style = document.createElement('style')
  style.textContent = await (await fetch(spec.routes.css)).text()
  document.head.prepend(style)
  probe.dshSheets = document.styleSheets.length
  const column = document.createElement('div')
  column.id = spec.ids.scroll
  column.setAttribute('data-conversation-scroll', '')
  column.style.cssText = 'position:relative;box-sizing:border-box;margin:0;padding:0;overflow:auto;display:flex;flex-direction:column;width:' + spec.width + 'px;height:' + spec.height + 'px'
  const transcript = document.createElement('div')
  transcript.id = spec.ids.transcript
  transcript.style.cssText = 'flex:1 0 auto'
  transcript.textContent = 'fbtest transcript'
  const dockSeat = document.createElement('div')
  dockSeat.id = spec.ids.dock
  const composerSeat = document.createElement('div')
  composerSeat.id = spec.ids.composer
  column.append(transcript, dockSeat, composerSeat)
  document.body.style.margin = '0'
  document.body.prepend(column)

  // --- locale --------------------------------------------------------------------------------------
  const dicts = new Map()
  const lang = () => ctx.locale.getSnapshot().active
  const tableOf = (ns) => { const d = dicts.get(ns) ?? {}; const l = lang(); return d[l] ?? d[Object.keys(d).find((k) => k.startsWith(l)) ?? ''] ?? d.en ?? {} }
  const lookup = (dict, key) => (dict && Object.hasOwn(dict, key) ? dict[key] : key.split('.').reduce((v, part) => (v && typeof v === 'object' ? v[part] : undefined), dict))
  const word = (ns, key, params) => {
    let template = lookup(tableOf(ns), key)
    if (typeof template !== 'string') template = lookup(dicts.get(ns)?.en, key)
    if (typeof template !== 'string') return key
    return params ? template.replace(/\{(\w+)\}/g, (m, name) => (name in params ? String(params[name]) : m)) : template
  }
  const locale = {
    subscribe: (fn) => ctx.locale.subscribe(fn), getLocale: () => ctx.locale.getLocale(), getSnapshot: () => ctx.locale.getSnapshot(),
    register(ns, table) { dicts.set(ns, table); return () => dicts.delete(ns) }, bind: (ns) => (key, params) => word(ns, key, params),
    resolveText: (text) => (typeof text === 'string' ? text : text?.[lang()] ?? text?.en ?? ''),
  }
  probe.setLang = (id) => { ctx.locale.setLocale(id); rerender() }

  // --- primitives -----------------------------------------------------------------------------------
  const Button = ({ variant: _v, size: _s, tone: _t, icon: _i, loading: _l, ...props }) => h('button', { type: 'button', ...props })
  const Tag = ({ tone, className, children, ...rest }) => h('span', { 'data-tone': tone, className, ...rest }, children)
  const Tooltip = ({ children }) => (Array.isArray(children) ? children[0] : children) ?? null
  const StateDot = ({ state }) => h('span', { 'data-state': state, 'aria-hidden': 'true' })
  const Icon = () => h('svg', { 'aria-hidden': 'true', width: 16, height: 16 })
  const MarkdownText = ({ text, className }) => h('div', { 'data-fbtest-markdown': '', className }, String(text ?? ''))
  const known = { Button, Tag, Tooltip, StateDot, MarkdownText }
  const wrappers = new Map()
  const primitives = new Proxy(known, { get(target, key) {
    if (key in target) return target[key]
    if (typeof key !== 'string' || key === 'then' || key === '__esModule' || key === 'default') return undefined
    if (/^(Icon|FishLogo)/.test(key) || /Icon$/.test(key)) return Icon
    if (!/^[A-Z]/.test(key)) { probe.log.primitives.push(key); return undefined }
    probe.log.primitives.push(key)
    if (!wrappers.has(key)) wrappers.set(key, ({ children }) => h('span', { 'data-fbtest-primitive': key }, children))
    return wrappers.get(key)
  } })

  // --- slots -----------------------------------------------------------------------------------------
  const entries = new Map()
  const listOf = (name) => entries.get(name) ?? []
  probe.session = spec.session
  const tOf = (options) => (options.locale === undefined ? {} : { t: locale.bind(options.locale) })
  const injectedOf = (options, sessionId) => (typeof options.inject === 'function' ? options.inject(sessionId) ?? {} : {})
  const renderSlot = (key, owner = {}) => listOf(key).map(({ options, Component }) => h(Component, { key: options.id, ...tOf(options), ...owner }))
  // --- the session input (DSH's InputState and InputActions) ---------------------------------------------
  const input = { draft: '', draftRev: 0, phase: spec.phase.plain, occurrences: [], attachmentIds: [] }
  probe.captureSkew = 0
  const inputListeners = new Set()
  let inputSnapshot = Object.freeze({ ...input })
  const publish = () => { inputSnapshot = Object.freeze({ ...input }); for (const fn of [...inputListeners]) fn(); composerRoot?.rerender() }
  const subscribeInput = (fn) => { inputListeners.add(fn); return () => inputListeners.delete(fn) }
  const useInput = (selector) => R.React.useSyncExternalStore(subscribeInput, () => selector(inputSnapshot))
  const inputActions = Object.freeze({
    captureInsertion() { probe.captures += 1; return { start: input.draft.length, end: input.draft.length, draftRev: input.draftRev + probe.captureSkew } },
    insertText(text, span) {
      const ok = typeof text === 'string' && !!span && span.draftRev === input.draftRev && input.phase === spec.phase.plain
        && Number.isInteger(span.start) && Number.isInteger(span.end) && span.start >= 0 && span.start <= span.end && span.end <= input.draft.length
      probe.inserts.push({ text, span: span ? { start: span.start, end: span.end, draftRev: span.draftRev } : null, draftBefore: input.draft, rev: input.draftRev, phase: input.phase, ok })
      if (!ok) return false
      input.draft = input.draft.slice(0, span.start) + text + input.draft.slice(span.end)
      // Like DSH's reference chips, a chip after the replaced span moves with the text after it.
      const delta = text.length - (span.end - span.start)
      input.occurrences = input.occurrences.map((o) => (o.offset >= span.end ? { ...o, offset: o.offset + delta } : o))
      input.draftRev += 1
      publish()
      return true
    },
    insertQuote() { probe.log.errors.push('fbtest: insertQuote called'); return false },
    setDraft(text) { probe.log.errors.push('fbtest: setDraft called: ' + JSON.stringify(text)) },
    persistDraft() {}, addAttachments: () => false, removeAttachment() {}, pruneAttachments() {},
    // DSH's own Send: the deck must never call it (P3); every call is recorded.
    submit() { probe.submits += 1 },
  })
  probe.input = () => ({ ...input })
  /** The user edits DSH's composer: the whole draft becomes `text` (a new revision). */
  probe.setDraft = (text) => { input.draft = String(text); input.draftRev += 1; publish() }
  probe.setPhase = (phase) => { input.phase = phase; publish() }
  /** Reference chips in the draft (a new revision). */
  probe.setOccurrences = (list) => { input.occurrences = list; input.draftRev += 1; publish() }
  /** DSH ends a send: back to plain, the draft cleared when accepted, kept when refused. */
  probe.endSend = (accepted) => { input.phase = spec.phase.plain; if (accepted) { input.draft = ''; input.attachmentIds = []; input.draftRev += 1 } publish() }
  /** The user attaches files in DSH's composer: its ordered attachment ids. */
  probe.setAttachments = (ids) => { input.attachmentIds = [...ids]; publish() }
  const inputFace = () => (spec.noInput ? {} : { inputActions, useInput })

  const renderDock = () => {
    if (!probe.dockShown()) return null
    const out = listOf(spec.slot.dock).map(({ options, Component }) => h(Component, { key: options.id, ...tOf(options), ...injectedOf(options, probe.session), sessionId: probe.session, renderSlot, ...inputFace() }))
    return out.length ? out : null
  }
  const renderComposer = () => {
    const owner = { sessionId: probe.session, session: undefined, pendingInteraction: undefined }
    for (const { options, Component } of listOf(spec.slot.composer)) {
      const matched = typeof options.select === 'function' ? options.select(owner) : owner
      if (matched) return h(Component, { key: options.id, ...tOf(options), ...owner, matched, renderSlot })
    }
    return h('div', { 'data-fbtest-default-composer': '' }, h('textarea', { placeholder: 'fbtest default composer', rows: 2, value: input.draft, onChange: (event) => probe.setDraft(event.target.value) }))
  }
  probe.dockShown = () => !probe.dockHidden
  let composerRoot = null
  const dockRoot = R.createRootOf(dockSeat, renderDock)
  composerRoot = R.createRootOf(composerSeat, renderComposer)
  const rerender = () => { dockRoot.rerender(); composerRoot.rerender() }
  probe.switchSession = (id) => { probe.session = id; rerender() }
  const slots = {
    register(options, Component) {
      const record = { options, Component }
      entries.set(options.name, [...listOf(options.name), record])
      if (options.name === spec.slot.composer) probe.composers.push({ id: options.id, children: options.children ?? null })
      rerender()
      return () => { entries.set(options.name, listOf(options.name).filter((r) => r !== record)); rerender() }
    },
    inject(_name, fn) { const out = fn(); return () => { if (typeof out === 'function') out() } },
    entries: (name) => listOf(name),
  }
  probe.composerEntries = () => listOf(spec.slot.composer).map(({ options }) => ({ id: options.id, children: options.children ?? null, other: options.select?.({ sessionId: spec.other }) ?? null, mine: options.select?.({ sessionId: spec.manager }) ?? null }))
  probe.dockEntries = () => listOf(spec.slot.dock).map(({ options }) => ({ id: options.id, order: options.order ?? null, children: options.children ?? null }))
  probe.slotNames = () => [...entries.keys()].filter((name) => listOf(name).length > 0)
  if (spec.rowSlot) {
    const RowProbe = ({ row, stale, expanded, refresh }) => {
      probe.rowProps[row?.id] = { id: row?.id, title: row?.title, stale, expanded, refresh: typeof refresh }
      return h('div', { 'data-fbtest-row': row?.id ?? '' }, h('span', null, row?.title ?? ''), h('button', { type: 'button', 'data-fbtest-row-decide': '' }, 'fbtest decide'))
    }
    slots.register({ name: spec.slot.row, id: spec.rowProbe }, RowProbe)
  }

  // --- the answer route ---------------------------------------------------------------------------
  probe.reply = { status: 200, json: { ok: true } }
  const pageFetch = window.fetch
  window.fetch = async (input, init = {}) => {
    const url = new URL(String(input), document.baseURI)
    if (url.pathname.endsWith('/' + spec.answerRoute)) {
      let body = null
      try { body = JSON.parse(String(init.body)) } catch { body = String(init.body) }
      probe.posts.push({ written: String(input), method: String(init.method ?? 'GET').toUpperCase(), body })
      const reply = probe.reply
      const respond = () => new Response(JSON.stringify(reply.json), { status: reply.status, headers: { 'content-type': 'application/json' } })
      if (reply.hold) return new Promise((resolve) => { probe.release = () => resolve(respond()) })
      return respond()
    }
    return pageFetch(input, init)
  }

  // --- the page connection and fishball-ui's entry ---------------------------------------------------
  const { eventSourceClass } = await import(spec.routes.events)
  const sources = eventSourceClass()
  window.EventSource = sources.EventSource
  probe.deliver = (frame) => { for (const s of sources.live(spec.stream)) s.deliver({ topic: spec.topic, frame }) }
  probe.deliverRaw = (text) => { for (const s of sources.live(spec.stream)) s.deliverRaw('{"topic":' + JSON.stringify(spec.topic) + ',"frame":' + text + '}') }
  probe.fail = (closed) => { for (const s of sources.live(spec.stream)) s.fail({ closed }) }
  // Open streams: neither closed by the page nor left CLOSED by a terminal error.
  probe.streams = () => sources.live(spec.stream).filter((s) => !s.closed && s.readyState !== 2).length
  // Each plugin gets its own scope whose effects and slot registrations are released with it, as a Cordis
  // fiber's are; `probe.disposePlugin(name)` disposes one (and the plugins it started).
  const logger = { warn: (...args) => error('logger.warn: ' + args.map((a) => String(a?.stack ?? a)).join(' ')), error: (...args) => error('logger.error: ' + args.map((a) => String(a?.stack ?? a)).join(' ')), info() {}, debug() {} }
  probe.plugins = []
  const release = (out) => { try { if (typeof out === 'function') out(); else out?.dispose?.() } catch (e) { error(e) } }
  const makeScope = (owner) => {
    const disposers = []
    const scope = { ...ctx, locale, logger,
      effect(fn) { const out = fn(); disposers.push(out); return out },
      provide(name, value) { if (value !== undefined) scope[name] = value },
      set(name, value) { scope[name] = value; return () => { delete scope[name] } },
      get(name) { return scope[name] },
      slots: { ...slots, register(options, Component) { const off = slots.register(options, Component); disposers.push(off); return off } },
      plugin(plugin) {
        const child = makeScope(plugin?.name ?? null)
        disposers.push(() => child.dispose())
        const fork = { name: plugin?.name ?? null, dispose: () => child.dispose() }
        probe.plugins.push(fork)
        const out = (typeof plugin === 'function' ? plugin : plugin.apply)(child.scope)
        if (out && typeof out.then === 'function') out.catch(error)
        return fork
      },
    }
    return { scope, dispose() { for (const out of disposers.splice(0).reverse()) release(out) } }
  }
  const top = makeScope(null)
  const scope = top.scope
  probe.pluginNames = () => probe.plugins.map((p) => p.name)
  probe.disposePlugin = (pattern) => { const re = new RegExp(pattern); const hit = probe.plugins.filter((p) => re.test(String(p.name))); for (const p of hit) p.dispose(); return hit.map((p) => p.name) }
  probe.unmountDock = () => { probe.dockHidden = true; rerender() }
  probe.mountDock = () => { probe.dockHidden = false; rerender() }
  const inert = (file) => new Proxy({}, { get: (_t, key) => (key === 'then' ? undefined : () => ({ name: file, apply() {} })) })
  const require = Object.assign((name) => {
    if (name === 'react') return R.React
    if (name === 'react-dom' || name === 'react-dom/client') return R.ReactDOM
    if (name === 'react/jsx-runtime' || name === 'react/jsx-dev-runtime') return R.jsxRuntime
    if (name === spec.primitives) return primitives
    probe.log.requires.push(name)
    return platform(name)
  }, {
    asset: (s) => s,
    async: async (ref) => {
      const file = ref.replace(/^\.\//, '').replace(/[?#].*$/, '')
      probe.log.requires.push('async:' + ref)
      if (!spec.chunks.includes(file)) return inert(file)
      return (await loadModule('/' + file)).factory(require)
    },
  })
  const entry = (await loadModule(spec.routes.entry)).factory(require)
  await (entry.default ?? entry).apply(scope)
  return true
}

/** In the page: what the pile and the deck window show now (public hooks only). */
function deckState() {
  const q = (s, r = document) => r.querySelector(s)
  const qa = (s, r = document) => [...r.querySelectorAll(s)]
  const text = (el) => (el ? el.textContent.replace(/\s+/g, ' ').trim() : null)
  const shown = (el) => !!el && el.getClientRects().length > 0 && getComputedStyle(el).visibility !== 'hidden'
  const box = (el) => { if (!el) return null; const r = el.getBoundingClientRect(); return { x: r.x, y: r.y, width: r.width, height: r.height } }
  const pileEl = q('[data-fishball-asks]')
  const toggle = pileEl && q('[data-fishball-asks-toggle]', pileEl)
  const countEl = pileEl && q('[data-fishball-asks-count]', pileEl)
  const pile = pileEl ? {
    visible: shown(pileEl), text: text(pileEl), label: toggle?.getAttribute('aria-label') ?? null, toggleClass: toggle?.getAttribute('class') ?? null,
    count: countEl?.getAttribute('data-fishball-asks-count') ?? null, countText: text(countEl),
    dot: shown(q('.fb-deck-dot', pileEl)), done: shown(q('.fb-deck-done', pileEl)) ? text(q('.fb-deck-done', pileEl)) : null,
  } : null
  const root = q('[data-fishball-deck]')
  let deck = null
  if (root) {
    const front = q('[data-fishball-deck-front]', root)
    const area = q('[data-fishball-deck-composer] textarea', root)
    const send = q('[data-fishball-deck-send]', root)
    const early = q('[data-fishball-deck-early]', root)
    const skip = front && q('[data-fishball-deck-skip]', front)
    deck = {
      narrow: root.hasAttribute('data-fishball-deck-narrow'), box: box(root), text: text(root),
      count: text(q('[data-fishball-deck-count]', root)),
      prev: q('[data-fishball-deck-prev]', root)?.disabled ?? null, next: q('[data-fishball-deck-next]', root)?.disabled ?? null,
      early: shown(early) ? { text: text(early), n: text(q('.fb-deck-early-n', early)), disabled: early.disabled } : null,
      pair: !!q('.fb-deck-stack[data-fishball-deck-pair]', root),
      front: front ? {
        key: front.getAttribute('data-fishball-deck-card'), tag: text(q('.fb-deck-tag', front)), title: text(q('.fb-deck-title', front)),
        tab: text(q('.fb-deck-tab', front)), text: text(front), question: text(q('.fb-deck-q-text', front)),
        detail: text(q('[data-fishball-deck-detail]', front)), context: text(q('[data-fishball-deck-context]', front)),
        options: qa('[data-fishball-deck-option]', front).map((b) => ({ label: b.getAttribute('data-fishball-deck-option'), role: b.getAttribute('role'), checked: b.getAttribute('aria-checked'), disabled: b.disabled, text: text(b) })),
        skip: skip ? { disabled: skip.disabled } : null,
        rows: qa('[data-fbtest-row]', front).map((el) => el.getAttribute('data-fbtest-row')),
        warnings: qa('[data-fishball-deck-pick-warning]', front).filter(shown).map((el) => ({ text: text(el), role: el.getAttribute('role') })),
        notApproving: qa('[data-fishball-deck-not-approving]', front).filter(shown).map(text),
        // D3 / D4: the refusal reason line and the too-long line.
        refused: qa('[data-fishball-deck-refused]', front).filter(shown).map(text),
        tooLong: qa('[data-fishball-deck-too-long]', front).filter(shown).map(text),
        // E1: the footer status (.fb-deck-state) and its ok mark.
        status: (() => { const el = q('.fb-deck-state', front); return el ? { text: text(el), ok: el.hasAttribute('data-fishball-deck-ok') } : null })(),
        images: qa('figure.fb-deck-figure', front).map((f) => { const img = q('img', f); return { src: img?.getAttribute('src'), width: img?.getAttribute('width'), height: img?.getAttribute('height'), caption: text(q('figcaption', f)) } }),
      } : null,
      backs: qa('.fb-deck-layer.fb-deck-back', root).map((el) => ({ key: el.getAttribute('data-key'), depth: Number(el.getAttribute('data-fishball-deck-depth')), side: el.getAttribute('data-fishball-deck-side'), tab: text(q('.fb-deck-tab', el)), hover: el.hasAttribute('data-fishball-deck-hover') })).sort((a, b) => a.depth - b.depth),
      frontHover: !!front?.closest('[data-fishball-deck-hover]'),
      composer: area ? { value: area.value, placeholder: area.getAttribute('placeholder'), disabled: area.disabled || area.readOnly } : null,
      send: send ? { disabled: send.disabled, label: send.getAttribute('aria-label') } : null,
      alerts: qa('[role="alert"]', root).map(text),
      notice: q('[data-fishball-stream-notice]', root)?.getAttribute('data-fishball-stream-notice') ?? null,
    }
  }
  return {
    pile, deck,
    sent: qa('[data-fishball-deck-sent]').filter(shown).map((el) => ({ n: el.getAttribute('data-fishball-deck-sent'), text: text(el) })),
    viewer: shown(q('[data-fishball-deck-viewer]')),
    defaultComposer: !!q('[data-fbtest-default-composer]'),
    draft: window.deckProbe.input().draft,
    alerts: qa('[role="alert"]').map(text),
    notices: qa('[data-fishball-stream-notice]').map((el) => el.getAttribute('data-fishball-stream-notice')),
    storage: Object.fromEntries(['open', 'order', 'answers', 'drafts', 'returned'].map((k) => { try { return [k, window.sessionStorage?.getItem('fishball-asks:' + k) ?? null] } catch { return [k, null] } })),
    posts: window.deckProbe.posts.length,
    errors: window.deckProbe.log.errors,
  }
}

/** The DSH page styles and theme the deck is drawn on. */
const dshCss = () => [...frontendStyles().sheets, ...themeSheets()].join('\n')
const chunkFiles = () => readdirSync(UI.dir).filter((f) => DECK_LIVE.asksChunk.test(f))

/**
 * Start (once per file) the LITE environment; null without Chromium (`open` then throws: guard with chromeBinary()).
 * `open(t, options)` opens a fresh tab: { width, height, lang, session, rowSlot, noInput, beforeLoad (page source run before the entry) }.
 */
export function deckLive() {
  let started
  const scripts = {
    [DECK_LIVE.routes.entry]: () => readFileSync(UI.client, 'utf8'),
    [DECK_LIVE.routes.events]: () => readFileSync(DECK_LIVE.eventSource, 'utf8'),
    [DECK_LIVE.routes.react]: () => readFileSync(DECK_LIVE.react, 'utf8'),
    [DECK_LIVE.routes.css]: dshCss,
  }
  for (const file of chunkFiles()) scripts['/' + file] = () => readFileSync(UI.file(file), 'utf8')
  const env = () => (started ??= startLiteEnvironment({ scripts }))
  const tabs = new Set()
  const closeTab = async (tab) => { if (tabs.delete(tab)) await tab.close() }
  return {
    stop: async () => { for (const tab of [...tabs]) await closeTab(tab); await (await started)?.stop() },
    async open(t, options = {}) {
      const live = await env()
      if (!live) throw new Error('fbtest: no Chromium')
      const spec = { ...DECK_LIVE, chunks: chunkFiles(), width: options.width ?? DECK_LIVE.width, height: options.height ?? DECK_LIVE.height, session: options.session ?? DECK_LIVE.manager, rowSlot: !!options.rowSlot, noInput: !!options.noInput }
      const tab = await live.openChild()
      tabs.add(tab)
      t.after(() => closeTab(tab))
      await tab.resize(DECK_LIVE.viewport.width, DECK_LIVE.viewport.height)
      const run = (expression) => tab.evaluate(expression)
      const wait = async (expression, budget = DECK_LIVE.budgetMs) => run('(async()=>{ const end=performance.now()+' + budget + '; while(!(' + expression + ') && performance.now()<end) await new Promise(r=>setTimeout(r,' + DECK_LIVE.pollMs + ')); return !!(' + expression + ') })()')
      const boot = async () => {
        await run('__lite.start(' + JSON.stringify({ dicts: liteDictionaries(), locale: options.lang ?? 'en', restoredSession: spec.session, session: { sessionId: spec.session } }) + ', seams=>(' + prepareDeck + ')(seams,' + JSON.stringify(spec) + '))')
        if (options.beforeLoad) await run('(' + options.beforeLoad + ')()')
        await run('(' + loadDeck + ')()')
        await run('window.deckState = ' + deckState)
        if (!await wait('window.deckProbe.streams?.() > 0')) throw new Error('fbtest: the asks part opened no page stream: ' + JSON.stringify(await run('({ log: deckProbe.log, dock: deckProbe.dockEntries(), composers: deckProbe.composerEntries(), lite: __lite.log?.errors, seat: document.getElementById("fbtest-dock-seat")?.innerHTML.slice(0, 300) })')))
      }
      await boot()
      const settle = () => run('new Promise(r => requestAnimationFrame(() => requestAnimationFrame(() => setTimeout(() => r(true), 0))))')
      const send = (method, params) => live.devtools.send(method, params, tab.sessionId)
      const handle = {
        spec, tab, run, wait, settle,
        state: () => run('deckState()'),
        async deliver(frame) { await run('deckProbe.deliver(' + JSON.stringify(frame) + '), true'); await settle() },
        async deliverRaw(text) { await run('deckProbe.deliverRaw(' + JSON.stringify(text) + '), true'); await settle() },
        streams: () => run('deckProbe.streams()'),
        unmountDock: async () => { await run('deckProbe.unmountDock(), true'); await settle() },
        mountDock: async () => { await run('deckProbe.mountDock(), true'); await settle() },
        pluginNames: () => run('deckProbe.pluginNames()'),
        disposePlugin: async (pattern) => { const out = await run('deckProbe.disposePlugin(' + JSON.stringify(pattern) + ')'); await settle(); return out },
        async fail(closed) { await run('deckProbe.fail(' + JSON.stringify(!!closed) + '), true'); await settle() },
        /** Emulate the user's prefers-reduced-motion: reduce (DevTools media emulation). */
        async reduceMotion() { await send('Emulation.setEmulatedMedia', { features: [{ name: 'prefers-reduced-motion', value: 'reduce' }] }); await settle() },
        /** Trusted pointer input at viewport coordinates. */
        async move(x, y) { await send('Input.dispatchMouseEvent', { type: 'mouseMoved', x, y }); await settle() },
        async click(x, y) { await send('Input.dispatchMouseEvent', { type: 'mouseMoved', x, y }); await tab.click(x, y); await settle() },
        /** The centre of the first element matching `selector` (null when none or not laid out). */
        centre: (selector) => run('(() => { const el = document.querySelector(' + JSON.stringify(selector) + '); if (!el) return null; const r = el.getBoundingClientRect(); return r.width && r.height ? { x: r.x + r.width / 2, y: r.y + r.height / 2 } : null })()'),
        async clickOn(selector) {
          const at = await handle.centre(selector)
          if (!at) throw new Error('fbtest: nothing to click at ' + selector + ': ' + JSON.stringify(await handle.state()))
          await handle.click(at.x, at.y)
        },
        /** Focus the deck's composer copy and type `text` (trusted text input). */
        async type(text) {
          await run('(() => { const a = document.querySelector("[data-fishball-deck-composer] textarea"); a?.focus(); return !!a })()')
          await tab.type(text)
          await settle()
        },
        /** Replace the composer copy's text (select all, then trusted text input; empty deletes). */
        async replace(text) {
          await run('(() => { const a = document.querySelector("[data-fishball-deck-composer] textarea"); a.focus(); a.select(); return true })()')
          if (text === '') await tab.press({ key: 'Backspace', code: 'Backspace', keyCode: 8 })
          else await tab.type(text)
          await settle()
        },
        /** A trusted key press in the focused element: Enter, Shift+Enter, Escape. */
        async key(name, modifiers = []) {
          const keys = { Enter: { key: 'Enter', code: 'Enter', keyCode: 13, text: '\r' }, Escape: { key: 'Escape', code: 'Escape', keyCode: 27 } }
          await tab.press({ ...keys[name], modifiers })
          await settle()
        },
        posts: () => run('deckProbe.posts'),
        /** DSH's session input now: { draft, draftRev, phase }. */
        input: () => run('deckProbe.input()'),
        /** Every insertText call: { text, span, draftBefore, rev, phase, ok }. */
        inserts: () => run('deckProbe.inserts'),
        /** How many times DSH's submit() was called. */
        submits: () => run('deckProbe.submits'),
        /** The user attaches files in DSH's composer (attachment ids in the input state). */
        async setAttachments(ids) { await run('deckProbe.setAttachments(' + JSON.stringify(ids) + '), true'); await settle() },
        /** Whether DSH's composer stand-in can be typed in (neither disabled nor read-only). */
        composerEditable: () => run('(() => { const a = document.querySelector("[data-fbtest-default-composer] textarea"); return !!a && !a.disabled && !a.readOnly })()'),
        /** The user edits DSH's composer: the draft becomes `text`. */
        async setDraft(text) { await run('deckProbe.setDraft(' + JSON.stringify(text) + '), true'); await settle() },
        /** DSH's submit phase (`sending` while a message is admitted). */
        /** Reference chips in the draft: [{ offset, length }] (filled to DSH's Occurrence shape). */
        async setOccurrences(list) { await run('deckProbe.setOccurrences(' + JSON.stringify(list.map((o, i) => ({ occurrenceId: i + 1, source: 'fbtest', ref: 'fbtest-' + i, label: 'fbtest chip', ...o }))) + '), true'); await settle() },
        /** captureInsertion answers draftRev + `skew` from now on. */
        skewCapture: (skew) => run('deckProbe.captureSkew = ' + Number(skew) + ', true'),
        /** One sessionStorage item (null when absent or unreadable). */
        stored: (key) => run('(() => { try { return sessionStorage.getItem(' + JSON.stringify(key) + ') } catch { return null } })()'),
        async setPhase(phase) { await run('deckProbe.setPhase(' + JSON.stringify(phase) + '), true'); await settle() },
        /** DSH ends the send: plain again, the draft cleared (accepted) or kept (refused). */
        async endSend(accepted) { await run('deckProbe.endSend(' + JSON.stringify(!!accepted) + '), true'); await settle() },
        /** The user's Send from DSH's composer: sending, then plain with the draft cleared or kept. */
        async sendDraft(accepted = true) { await handle.setPhase(DECK_LIVE.phase.sending); await handle.endSend(accepted) },
        async reply(answer) { await run('deckProbe.reply = ' + JSON.stringify(answer) + ', true') },
        release: () => run('(deckProbe.release?.(), true)'),
        async openDeck() {
          await handle.clickOn('[data-fishball-asks-toggle]')
          if (!await wait('document.querySelector("[data-fishball-deck-front], [data-fishball-deck]")')) throw new Error('fbtest: the deck did not open: ' + JSON.stringify(await handle.state()))
          await settle()
        },
        async switchSession(id) { await run('deckProbe.switchSession(' + JSON.stringify(id) + '), true'); await settle() },
        async setLang(id) { await run('deckProbe.setLang(' + JSON.stringify(id) + '), true'); await settle() },
        /** A reload of the tab (sessionStorage survives), then the same set-up. */
        async reload() {
          await run('location.reload(), true').catch(() => {})
          await new Promise((resolve) => setTimeout(resolve, 200))
          const end = Date.now() + BROWSER.loadBudgetMs
          while (Date.now() < end && !await run('document.readyState === "complete" && typeof window.__lite === "object" && !window.deckProbe').catch(() => false)) await new Promise((resolve) => setTimeout(resolve, DECK_LIVE.pollMs))
          await boot()
        },
        errors: () => run('deckProbe.log.errors'),
        log: () => run('({ errors: deckProbe.log.errors, requires: deckProbe.log.requires, primitives: [...new Set(deckProbe.log.primitives)] })'),
        async screenshot(file) {
          const { data } = await send('Page.captureScreenshot', { format: 'png' })
          mkdirSync(path.dirname(file), { recursive: true })
          writeFileSync(file, Buffer.from(data, 'base64'))
          return file
        },
      }
      return handle
    },
  }
}

export { BROWSER }
