/**
 * The sidebar Project tree's live page (the owner-approved tree requirements 1-9 with the keyboard and hold rules,
 * relayed by the lead on 2026-12-21; design note docs/design/sidebar-project-tree-v2): fishball-page's client,
 * unread, in LITE's real Chromium on DSH's real sidebar frame (../package/narrow-frame.mjs liveFrame), with the
 * DOM-keeping test React (./deck-react.mjs) so focus, hover and pointer state survive re-renders.
 *
 * Harness plumbing, not an oracle (every service has DSH's public shape; values are scripted per case):
 * - `ctx.sessions`: the sessions list snapshot (ids, byId[id].running, projectionsBySession[id] {values, state, error}
 *   with fishballLastMessageAt and fishballReplyFailed; an unchanged session keeps its entry's identity, an unchanged
 *   list its snapshot's), `binding`, and `refreshProjections` as DSH's session manager runs it: recorded, one read in
 *   flight per session, none once 'ready', state idle -> loading -> ready (or the scripted end) with the stored values;
 * - `ctx.uiSession`: `adapter.current` and `sessionStatus` (dsh-client-ui-session-status UiSessionStatus:
 *   getSnapshot() -> Map<sessionId, {running, pendingInteraction, completionUnread, completionFailed}>, subscribe);
 * - `ctx.uiWorkspace.openSession(id)`: shows a listed id, rejects an unlisted one (as DSH does), recorded;
 * - `ctx.get('fishballPageStream')` / `ctx.fishballPageStream`: fishball-ui's page stream (client.js pageStream): the
 *   members of a topic get its frames (and the last one on joining) and the connection's health; a member's
 *   `health` is called unconditionally, a frame's answer (`false` = refused) is reported to the case. The topics a
 *   case feeds are 'fishball-taskboard' (Projects) and 'asks' (Fishball's cards, status lights 2026-12-23);
 * - `ctx.provide`: records the page's services (fishballPageView);
 * - `ctx.get('fishballTaskboardView')`: the task board's service; the Projects it is asked to open are recorded;
 * - `ctx.configForms`: LITE's, with core's settings form ('fishball-core') holding the main session's `appearance` a
 *   case saves (none saved at the start: Fishball's magenta);
 * - the locale: LITE's `bind(ns)(key)` over `dicts`; the 'workspace' table holds DSH's own compact waiting
 *   words read from the current DSH's dsh-client-ui-workspace bundle (./lite-env.mjs nativeDictionary), which a row
 *   no longer shows (status lights, 2026-12-23): they stay so that a row that did would be seen;
 * - DSH's slots are mounted into the frame's seats with DSH's owner props (`sidebar.footer.action` {wide});
 *   a collapse / drawer change of the frame remounts them (DSH draws the rail and the column as different trees);
 * - primitives: Button the one <button type=button>; Tooltip its anchor child, cloned as DSH's does, carrying the label
 *   it would show in data-fbtest-tooltip and its hover and focus delays (none given: no attribute); StateDot an aria-hidden span carrying
 *   data-state (and the className it is given), while ongoing DSH's own loader: its parts, inline sizes and stylesheet
 *   (dsh-client-ui-primitives StateDot.tsx and .module.css of the current DSH).
 * Pointer 'inside' is a native pointerenter / pointerleave dispatched on ul[role=tree] (the requirement's own
 * definition); keys are trusted DevTools key presses on the focused element; hover is a trusted mouse move.
 */
import { readFileSync } from 'node:fs'
import { runtimeFile } from 'fishball-test-helpers/runtime'
import { until } from 'fishball-test-helpers/wait'
import { createReact } from './deck-react.mjs'
import { nativeDictionary } from './lite-env.mjs'
import { iconProps } from 'fishball-test-helpers/dsh-primitives'
import { cssModule } from '../package/frame-layout.mjs'
import { liveFrame } from '../package/narrow-frame.mjs'
import { FRAME_LAYOUT as L } from '../package/polish-constants.mjs'

/** The requirement's vocabulary: hooks of the DOM contract, services, words, keys. */
export const TREE = Object.freeze({
  hooks: Object.freeze({
    list: 'data-fishball-sessions', kind: 'data-fishball-session-kind', project: 'data-fishball-project', session: 'data-fishball-session',
    state: 'data-fishball-session-state', level: 'data-fishball-session-level', signal: 'data-fishball-session-signal',
    unread: 'data-fishball-session-unread', lane: 'data-fishball-session-lane', twistie: 'data-fishball-twistie',
    time: 'data-fishball-session-time', waiting: 'data-fishball-session-waiting', held: 'data-fishball-session-held',
    heldLight: 'data-fishball-held-light', heldRunning: 'data-fishball-held-running', heldCount: 'data-fishball-held-count', currentInside: 'data-fishball-current-inside',
    lines: 'data-fishball-tree-lines', line: 'data-fishball-tree-line', hook: 'data-fishball-tree-hook', step: 'data-fishball-tree-step',
    icon: 'data-fishball-session-icon', preset: 'data-fishball-preset', tile: 'data-fishball-drawn-tile', badge: 'data-fishball-session-badge',
    nav: 'data-fishball-nav', navStatus: 'data-fishball-nav-status', seatBadge: 'data-fishball-seat-badge', name: 'fishball-session-name', tip: 'data-fbtest-tooltip', tipDelay: 'data-fbtest-tooltip-delay', tipFocusDelay: 'data-fbtest-tooltip-focus-delay', treeList: 'fishball-sessions-list', slot: 'data-fbtest-slot', themeVar: '--fishball-theme',
  }),
  view: Object.freeze({ list: 'list', rail: 'rail' }),
  kind: Object.freeze({ main: 'main', project: 'project' }),
  twistie: Object.freeze({ open: 'open', closed: 'closed', none: 'none' }),
  signal: Object.freeze({ warning: 'warning', ongoing: 'ongoing', done: 'done', error: 'error' }),
  inherited: 'inherited',
  combo: Object.freeze({ drawnColor: 'drawn-color', drawn: 'drawn', color: 'color', preset: 'preset' }),
  projectStatus: Object.freeze({ active: 'active', starting: 'starting', failed: 'start-failed' }),
  pending: Object.freeze({ approval: 'approval', planReview: 'plan-review', question: 'question' }),
  /** The waiting kind -> DSH's compact word key (namespace 'workspace'). */
  waitingKey: Object.freeze({ approval: 'status.compact.approval', 'plan-review': 'status.compact.planReview', question: 'status.compact.answer' }),
  waitingNamespace: 'workspace', waitingPackage: 'dsh-client-ui-workspace',
  copy: Object.freeze({
    en: Object.freeze({ list: 'Project sessions', main: 'Everything', starting: 'Starting', failed: 'Start failed' }),
    zh: Object.freeze({ list: '项目会话', main: 'Everything', starting: '启动中', failed: '启动失败' }),
  }),
  defaultProject: 'p_default', activityKey: 'fishballLastMessageAt', failedKey: 'fishballReplyFailed', defaultTheme: '#EC0A6E',
  main: 'session-fishball-case',
  idPrefix: 'p_tree_', sessionPrefix: 'session-fishball-project-tree-',
  service: Object.freeze({ stream: 'fishballPageStream', topic: 'fishball-taskboard', asks: 'asks', view: 'fishballPageView', board: 'fishballTaskboardView', status: 'uiSession.sessionStatus' }),
  /** The page stream's health words and a projection read's states (DSH SessionProjectionSnapshot). */
  health: Object.freeze({ live: 'live', stale: 'stale', closed: 'closed' }),
  load: Object.freeze({ idle: 'idle', loading: 'loading', ready: 'ready', error: 'error', migration: 'migration-required' }),
  /** The page's own lookup of main (GET / POST /api/fishball/session): answered, answered with
   *  no session (a restarted DSH that has not opened main yet), refused, unreachable, unanswered. */
  lookup: Object.freeze({ route: '/api/fishball/session', ok: 'ok', none: 'none', refused: 'refused', unreachable: 'unreachable', held: 'held', refusedStatus: 503, refusedCode: 'MANAGER_UNAVAILABLE' }),
  core: Object.freeze({ namespace: 'fishball-core', field: 'appearance' }),
  slots: Object.freeze({ workspaces: 'sidebar.workspaces', footer: 'sidebar.footer.action', launcher: 'settings.launcher', chatNode: 'conversation.chat.node' }),
  frame: Object.freeze({ sidebar: '[data-slot=sidebar]', collapsed: 'data-sidebar-collapsed', drawer: 'data-sidebar-drawer' }),
  primitives: '@deepseek-ai/dsh-client-ui-primitives', primitivesPackage: 'dsh-client-ui-primitives', icons: Object.freeze(['IconRefreshOutlineRegular']),
  /** Trusted key presses (DevTools Input.dispatchKeyEvent); Enter and Space carry their character. */
  keys: Object.freeze({
    up: Object.freeze({ key: 'ArrowUp', code: 'ArrowUp', keyCode: 38 }), down: Object.freeze({ key: 'ArrowDown', code: 'ArrowDown', keyCode: 40 }),
    left: Object.freeze({ key: 'ArrowLeft', code: 'ArrowLeft', keyCode: 37 }), right: Object.freeze({ key: 'ArrowRight', code: 'ArrowRight', keyCode: 39 }),
    home: Object.freeze({ key: 'Home', code: 'Home', keyCode: 36 }), end: Object.freeze({ key: 'End', code: 'End', keyCode: 35 }),
    enter: Object.freeze({ key: 'Enter', code: 'Enter', keyCode: 13, text: String.fromCharCode(13) }), space: Object.freeze({ key: ' ', code: 'Space', keyCode: 32, text: ' ' }),
  }),
  hourMs: 3_600_000, minuteMs: 60_000,
  /** Observation budget for a condition, not an expected duration. */
  budgetMs: 4000,
})

/** DSH's own compact waiting words, en and zh, from the current DSH's workspace bundle. */
export const WAITING_WORDS = Object.freeze(Object.values(TREE.waitingKey).reduce((acc, key) => {
  const one = nativeDictionary(TREE.waitingPackage, key)
  return { en: { ...acc.en, ...one.en }, zh: { ...acc.zh, ...one.zh } }
}, { en: {}, zh: {} }))

// ------------------------------------------------------------------------------------------------ the accessible name
/** A session's four facts in the lights' priority order, the light each shows and its word (status lights, R1 / R11). */
export const FACTS = Object.freeze(['running', 'failed', 'answer', 'unread'])
export const LIGHT = Object.freeze({ running: TREE.signal.ongoing, failed: TREE.signal.error, answer: TREE.signal.warning, unread: TREE.signal.done })
export const FACT_WORDS = Object.freeze({
  en: Object.freeze({ running: 'Replying', failed: 'Reply failed', answer: 'Needs an answer', unread: 'Unread' }),
  zh: Object.freeze({ running: '回复中', failed: '回复失败', answer: '待答复', unread: '未读' }),
})
/**
 * A Project's name in an accessible name or tooltip: between FIRST STRONG ISOLATE and POP DIRECTIONAL ISOLATE, so its
 * direction never turns the words around it; the isolate characters it holds itself are dropped, all others stay.
 */
const ISOLATE = Object.freeze({ first: '\u2068', pop: '\u2069', all: /[\u2066-\u2069]/g })
const isolated = (name) => ISOLATE.first + name.replace(ISOLATE.all, '') + ISOLATE.pop
/** The path of a row's own Project, each name isolated; main's label is Fishball's own word. */
const isolatedPath = (path, lang) => (path === TREE.copy[lang].main ? path : path.split('/').map(isolated).join('/'))
/** The sentence naming the child Projects in one state, by how many there are: up to `listed` names, then how many more. */
const CHILD_NAMES = Object.freeze({ listed: 3 })
export const childSentence = Object.freeze({
  en: (names, word) => (names.length === 1 ? 'Child Project “' + isolated(names[0]) + '”'
    : 'Child Projects ' + names.slice(0, CHILD_NAMES.listed).map((name) => '“' + isolated(name) + '”').join(', ') + (names.length > CHILD_NAMES.listed ? ' and ' + (names.length - CHILD_NAMES.listed) + ' more' : '')) + ': ' + word,
  zh: (names, word) => '子项目' + names.slice(0, CHILD_NAMES.listed).map((name) => '「' + isolated(name) + '」').join('、') + (names.length > CHILD_NAMES.listed ? '等 ' + names.length + ' 个' : '') + '：' + word,
})
/** The sentences a folded parent's name already had for its hidden sessions. */
const HELD_WORDS = Object.freeze({
  en: Object.freeze({ count: (n) => n + ' to check in folded Projects', running: 'A session is running in folded Projects' }),
  zh: Object.freeze({ count: (n) => '折叠的子项目中 ' + n + ' 个待查看', running: '折叠的子项目中有进行中的会话' }),
})
/**
 * A row's accessible name (and its tooltip): the full path (each name isolated), the state word or else the time the row shows (`time`, null
 * for none; the code review, 2026-12-23), every true fact of its own session
 * in priority order, then one sentence per state it repeats for child Projects (`kids` {fact: [names]}, status lights
 * R16), then a folded parent's hidden-session sentences, joined by ' · '.
 */
export const rowLabel = (path, { state, time, facts = [], kids = {}, held = {} } = {}, lang = 'en') => [
  isolatedPath(path, lang), state ?? time, ...FACTS.filter((f) => facts.includes(f)).map((f) => FACT_WORDS[lang][f]),
  ...FACTS.filter((f) => kids[f]?.length).map((f) => childSentence[lang](kids[f], FACT_WORDS[lang][f])),
  held.count ? HELD_WORDS[lang].count(held.count) : null, held.running ? HELD_WORDS[lang].running : null,
].filter(Boolean).join(' · ')

// ------------------------------------------------------------------------------------------------ fixtures
export const pid = (key) => TREE.idPrefix + key
export const sid = (key) => TREE.sessionPrefix + key
/** Epoch ms `hours` before now (the page and the test share this machine's clock). */
export const ago = (hours) => Date.now() - hours * TREE.hourMs

/**
 * One tree node: `node(key, overrides, children)`. Overrides are record fields (name, icon, drawnIcon, iconColor,
 * iconRevision, projectSessionStatus, projectSessionId, archived; parent_project_id on a root, e.g. 'p_default').
 */
export const node = (key, overrides = {}, children = []) => ({ key, overrides, children })
/**
 * The board's project records for `roots` in preorder (board order): ids p_tree_<key>, session ids per key,
 * parent_project_id from the nesting (null for a root unless it names one), project_path the names joined by '/'.
 */
export function forest(roots) {
  const out = []
  const walk = (n, parent, path) => {
    const name = n.overrides.name ?? 'Project ' + n.key
    const fullPath = path ? path + '/' + name : name
    out.push({
      id: pid(n.key), name, parent_project_id: parent, project_path: fullPath, archived: false, icon: 'folder',
      projectSessionId: sid(n.key), projectSessionStatus: TREE.projectStatus.active, ...n.overrides,
      ...(parent === null ? {} : { parent_project_id: parent }),
    })
    for (const child of n.children) walk(child, pid(n.key), fullPath)
  }
  for (const root of roots) walk(root, root.overrides.parent_project_id ?? null, '')
  return out
}
/** The 'p_default' record (main's Project; it never gets a row). */
export const defaultProject = (overrides = {}) => ({ id: TREE.defaultProject, name: 'Default', parent_project_id: null, project_path: 'Default', archived: false, icon: 'folder', projectSessionId: TREE.main, projectSessionStatus: TREE.projectStatus.active, ...overrides })
/** A chain of `depth` nested nodes <prefix>1 > <prefix>2 > ... ; the deepest gets `leaf` overrides. */
export function chain(prefix, depth, leaf = {}) {
  let n = null
  for (let level = depth; level >= 1; level -= 1) n = node(prefix + level, level === depth ? leaf : {}, n ? [n] : [])
  return n
}

/** Status shorthands for `status` (running 'unknown' = undefined: the page then reads the sessions list). */
export const STATUS = Object.freeze({
  idle: Object.freeze({}),
  running: Object.freeze({ running: true }),
  unknown: Object.freeze({ running: 'unknown' }),
  unread: Object.freeze({ unread: true }),
  failed: Object.freeze({ unread: true, failed: true }),
  waiting: (kind = TREE.pending.approval) => Object.freeze({ pending: kind }),
})

// ------------------------------------------------------------------------------------------------ browser side
/** Runs in the child realm before the page loads (LITE prepareShell). */
function prepareTree(args, spec, createReact) {
  const { ctx, platform } = args
  const lite = window.__lite
  const R = createReact({ onError: (error) => lite.log.errors.push('fbtest react: ' + String(error?.stack ?? error)) })
  const h = R.React.createElement
  Object.assign(platform('react'), R.React)
  Object.assign(platform('react-dom'), R.ReactDOM)
  const primitives = platform(spec.primitives)
  primitives.Button = ({ variant: _variant, size: _size, ...props }) => h('button', { type: 'button', ...props })
  // DSH's Tooltip clones its one anchor element: an anchor that drops the injected props shows no tooltip in DSH either.
  primitives.Tooltip = ({ label, disabled, delayMs, focusDelayMs, children }) => {
    const anchor = Array.isArray(children) ? children[0] : children
    if (!R.React.isValidElement(anchor)) return anchor ?? null
    return R.React.cloneElement(anchor, { [spec.hooks.tip]: disabled ? undefined : typeof label === 'function' ? label() : label, [spec.hooks.tipDelay]: delayMs, [spec.hooks.tipFocusDelay]: focusDelayMs })
  }
  const dsh = (name) => spec.stateDot.prefix + name
  const loader = new CSSStyleSheet()
  loader.replaceSync(spec.stateDot.css)
  document.adoptedStyleSheets = [...document.adoptedStyleSheets, loader]
  primitives.StateDot = ({ state, className, size }) => {
    if (state !== spec.signal.ongoing) return h('span', { 'data-state': state, 'aria-hidden': 'true', className })
    const edge = size ?? 14
    const half = (side) => h('span', { className: dsh('spinnerClip'), 'data-side': side }, h('span', { className: dsh('spinnerArc') }))
    return h('span', { 'data-state': state, 'aria-hidden': 'true', className: [dsh('spinner'), className].filter(Boolean).join(' '), style: { width: edge, height: edge, '--dsh-state-dot-stroke': edge / 12 + 'px', '--dsh-state-dot-inset': edge / 16 + 'px' } },
      h('span', { className: dsh('spinnerTrack') }), h('span', { className: dsh('spinnerRotor') }, half('left'), half('right')))
  }
  if (spec.dsh) {
    // DSH's own Button, StateDot and Retry icon (ui-primitives Button.tsx, StateDot.tsx): their boxes and module sheets,
    // the sheets in place before the page mounts its own, as in DSH.
    const { button, dot, icons, sheets } = spec.dsh
    const names = (...list) => list.filter(Boolean).join(' ')
    for (const css of sheets) document.head.append(Object.assign(document.createElement('style'), { textContent: css }))
    primitives.Button = ({ variant = 'ghost', size = 'md', className, ...props }) => h('button', { type: 'button', ...props, className: names(button.button, button[variant], button[size], className) })
    primitives.StateDot = ({ state, size, className }) => {
      const edge = size ?? (state === 'ongoing' ? 14 : 10)
      return h('span', { 'data-state': state, 'aria-hidden': 'true', className: names(state === 'ongoing' ? dot.spinner : dot.dot, className), style: { width: edge, height: edge } })
    }
    for (const [name, natural] of Object.entries(icons)) primitives[name] = ({ size }) => h('svg', { width: size ?? natural.width, height: size ?? natural.height, 'aria-hidden': 'true' })
  }

  const store = (initial) => {
    let value = initial
    const listeners = new Set()
    return { getSnapshot: () => value, subscribe(fn) { listeners.add(fn); return () => { listeners.delete(fn) } }, set(next) { value = next; for (const fn of [...listeners]) fn() } }
  }
  const world = {
    listed: [spec.main], running: {}, opens: [], boardOpens: [], refreshes: [], provided: new Map(), subs: [], statuses: {},
    /** Projection values and read state by session; what a cold read finds in the log: {values, state}. */
    values: {}, loads: {}, stored: {}, reads: {},
    /** The page stream's last frame by topic and its health. */
    lastFrames: {}, health: spec.health.live,
  }
  /** `value`, or the previous object under `id` while it says the same (DSH keeps an unchanged entry's identity). */
  const stable = (cache) => (id, value) => {
    const text = JSON.stringify(value)
    if (cache.get(id)?.text !== text) cache.set(id, { text, value })
    return cache.get(id).value
  }
  const stableEntry = stable(new Map())
  const stablePending = stable(new Map())
  const catalog = () => {
    const projectionsBySession = {}
    for (const id of new Set([...Object.keys(world.values), ...Object.keys(world.loads)])) {
      const state = id in world.loads ? world.loads[id] : spec.load.idle
      projectionsBySession[id] = stableEntry(id, { values: { ...world.values[id] }, ...(state === null ? {} : { state }), error: null })
    }
    return {
      ids: [...world.listed], phase: 'ready', projectionsBySession,
      byId: Object.fromEntries(world.listed.map((id) => [id, { id, displayTitle: id, running: world.running[id] === true, blank: false, updatedAt: 0, retainedBy: {} }])),
    }
  }
  const list = store(catalog())
  let listText = JSON.stringify(list.getSnapshot())
  const publishList = () => { const next = catalog(); const text = JSON.stringify(next); if (text !== listText) { listText = text; list.set(next) } return true }
  const current = store({ key: spec.main })
  const statusOf = (id, p) => ({
    running: p.running === 'unknown' ? undefined : p.running === true,
    pendingInteraction: p.pending ? stablePending(id, { key: 'fbtest-' + id, kind: p.pending, sessionId: id }) : undefined,
    completionUnread: p.unread === true, completionFailed: p.failed === true,
  })
  const statusStore = store(new Map())
  const sessionStatus = { getSnapshot: () => statusStore.getSnapshot(), subscribe: (fn) => statusStore.subscribe(fn), async mark() {} }
  const feedSnapshot = { revision: 1, entries: [], change: { kind: 'append', entries: [] }, hasMore: false }
  const feed = { getSnapshot: () => feedSnapshot, subscribe: () => () => {} }
  const bindings = new Map()
  ctx.sessions = {
    list, async archive() {}, async fork() {}, async create() {},
    binding: (id) => { if (!bindings.has(id)) bindings.set(id, { sessionId: id, eventSource: feed }); return bindings.get(id) },
    refreshProjections(id) {
      world.refreshes.push(id)
      if (world.reads[id]) return world.reads[id]
      if (world.loads[id] === spec.load.ready) return Promise.resolve()
      world.loads[id] = spec.load.loading
      world.reads[id] = new Promise((resolve) => setTimeout(resolve, 0)).then(() => {
        delete world.reads[id]
        const found = world.stored[id] ?? {}
        world.values[id] = { ...world.values[id], ...found.values }
        world.loads[id] = found.state ?? spec.load.ready
        publishList()
      })
      publishList()
      return world.reads[id]
    },
  }
  // The page's lookup of main: LITE answers it (ok) unless the case says otherwise; a held one waits for the next word.
  const answerLookup = window.fetch.bind(window)
  world.lookup = spec.lookupAtStart
  world.heldLookups = []
  window.fetch = async (input, init) => {
    if (new URL(String(input?.url ?? input), document.baseURI).pathname !== spec.lookup.route) return answerLookup(input, init)
    if (world.lookup === spec.lookup.held) await new Promise((resolve) => world.heldLookups.push(resolve))
    if (world.lookup === spec.lookup.none) return new Response(JSON.stringify({ sessionId: null }), { status: 200, headers: { 'content-type': 'application/json' } })
    if (world.lookup === spec.lookup.unreachable) throw new TypeError('Failed to fetch')
    if (world.lookup === spec.lookup.refused) return new Response(JSON.stringify({ code: spec.lookup.refusedCode }), { status: spec.lookup.refusedStatus, headers: { 'content-type': 'application/json' } })
    return answerLookup(input, init)
  }
  ctx.uiSession = { adapter: { current }, sessionStatus }
  ctx.uiWorkspace = {
    async openSession(id) { world.opens.push(id); if (!world.listed.includes(id)) throw new Error('unknown session'); current.set({ key: id }) },
    async archiveSession() {}, async startSession() {}, async forkSession() {},
  }
  const stream = {
    subscribe(topic, member) {
      const sub = { topic, member, live: true }
      world.subs.push(sub)
      if (Object.hasOwn(world.lastFrames, topic)) member.frame(world.lastFrames[topic])
      if (world.health !== spec.health.live) member.health(world.health)
      return () => { sub.live = false }
    },
  }
  ctx[spec.service.stream] = stream
  const board = { openProject(target) { world.boardOpens.push({ ...target }) }, openRoot() {} }
  ctx.get = (name) => (name === spec.service.stream ? stream : name === spec.service.board ? board : name === spec.service.status ? sessionStatus : ctx[name])
  // `heldSettings`: DSH's one settings read is still unanswered (its forms loading) until answerSettings.
  const coreForm = store({ status: spec.heldSettings ? 'loading' : 'ready', writable: true, value: {}, base: {}, revision: 1 })
  const settingsRead = store(spec.heldSettings ? { view: undefined, error: null } : { view: {}, error: null })
  const nativeForms = ctx.configForms
  ctx.configForms = { get: (ns) => (ns === spec.core.namespace ? coreForm : nativeForms.get(ns)), describe: () => settingsRead }
  ctx.provide = (name, service) => { world.provided.set(name, service); return () => { if (world.provided.get(name) === service) world.provided.delete(name) } }

  // --- DSH's seats (owner props as DSH passes them; a collapse / drawer change remounts) ---------------
  const frame = document.querySelector(spec.frame.sidebar).parentElement.parentElement
  const wide = () => frame.hasAttribute(spec.frame.drawer) || !frame.hasAttribute(spec.frame.collapsed)
  const owners = {
    [spec.slots.workspaces]: () => ({ wide: wide(), expandSidebar() {} }),
    [spec.slots.footer]: () => ({ wide: wide() }),
    [spec.slots.launcher]: () => ({ wide: wide(), settingsOpen: false, openSettings() {}, openOnboarding() {} }),
  }
  const mounted = new Set()
  const mountEntry = (entry) => {
    const holder = document.createElement('div')
    holder.setAttribute(spec.hooks.slot, entry.options.name)
    holder.style.display = 'contents'
    lite.seatFor(entry.options.name).appendChild(holder)
    const props = owners[entry.options.name] ?? (() => ({}))
    entry.holder = holder
    entry.root = R.createRootOf(holder, () => h(entry.Component, props()))
  }
  const unmountEntry = (entry) => { entry.root.unmount(); entry.holder.remove() }
  ctx.slots = {
    register(options, Component) {
      if (options.name === spec.slots.chatNode) return () => {}
      const entry = { options, Component }
      mounted.add(entry)
      mountEntry(entry)
      return () => { if (mounted.delete(entry)) unmountEntry(entry) }
    },
    inject(_name, fn) { const out = fn(); return () => { if (typeof out === 'function') out() } },
    entries: () => [], subscribe: () => () => {}, getVersion: () => 0,
  }
  let lastWide = wide()
  new MutationObserver(() => {
    if (wide() === lastWide) return
    lastWide = wide()
    for (const entry of mounted) if (owners[entry.options.name]) { unmountEntry(entry); mountEntry(entry) }
  }).observe(frame, { attributes: true, attributeFilter: [spec.frame.collapsed, spec.frame.drawer] })

  // --- reading the list ---------------------------------------------------------------------------------
  const H = spec.hooks
  const section = () => document.querySelector('section[' + H.list + ']')
  const tree = () => section()?.querySelector('ul[role=tree]') ?? null
  const allRows = () => [...(section()?.querySelectorAll('[' + H.kind + ']') ?? [])]
  const keyOf = (el) => (el.getAttribute(H.kind) === spec.kind.main ? spec.kind.main : el.getAttribute(H.project))
  const shown = (el) => { const r = el.getBoundingClientRect(); return el.checkVisibility({ visibilityProperty: true }) && r.width > 0 && r.height > 0 }
  const rowOf = (key) => allRows().find((el) => keyOf(el) === key && shown(el)) ?? null
  /** Elements of `row` itself (not of a nested child row). */
  const own = (row, selector) => [...row.querySelectorAll(selector)].filter((n) => n.closest('[' + H.kind + ']') === row)
  const one = (row, selector) => own(row, selector)[0] ?? null
  const attr = (el, name) => (el ? el.getAttribute(name) : null)
  const rect = (el) => { if (!el) return null; const r = el.getBoundingClientRect(); return { x: r.x, y: r.y, w: r.width, h: r.height, right: r.right, bottom: r.bottom } }
  const iconOf = (row) => {
    const icon = one(row, '[' + H.icon + ']')
    if (!icon) return null
    const tile = icon.hasAttribute(H.tile) ? icon : icon.querySelector('[' + H.tile + ']')
    const svg = icon.querySelector('svg')
    return {
      combo: attr(icon, H.icon), preset: attr(icon, H.preset), tile: attr(tile, H.tile), tileRect: rect(tile),
      svgRect: rect(svg), svgColor: svg ? getComputedStyle(svg).color : null,
      shapes: svg ? [...svg.querySelectorAll('*')].map((n) => ({ tag: n.tagName.toLowerCase(), attrs: Object.fromEntries([...n.attributes].map((a) => [a.name, a.value])) })) : [],
      markup: icon.outerHTML,
    }
  }
  /** Text kept from sight but not from assistive technology (the 1px / clipped pattern). */
  const unseen = (el) => {
    const r = el.getBoundingClientRect()
    const s = getComputedStyle(el)
    return r.width <= 1 || r.height <= 1 || Boolean(s.clip && s.clip !== 'auto') || Boolean(s.clipPath && s.clipPath !== 'none')
  }
  /** Text nodes below `root` outside aria-hidden parts, each with its element. */
  const readableTexts = (root) => {
    const walker = document.createTreeWalker(root, NodeFilter.SHOW_TEXT)
    const out = []
    for (let n = walker.nextNode(); n; n = walker.nextNode()) if (n.data.trim() && !n.parentElement.closest('[aria-hidden=true]')) out.push({ text: n.data.trim(), el: n.parentElement })
    return out
  }
  /** What the DSH Tooltip around a row says (`name`: its label, a delay): its anchor is the row, or a wrapper holding this row alone. */
  const tipOf = (row, name = H.tip) => attr(row, name) ?? (row.parentElement.querySelectorAll('[' + H.kind + ']').length === 1 ? attr(row.parentElement, name) : null)
  const info = (row) => {
    const lane = one(row, '[' + H.lane + ']')
    const time = one(row, '[' + H.time + ']')
    const waiting = one(row, '[' + H.waiting + ']')
    const held = one(row, '[' + H.held + ']')
    const count = held?.querySelector('[' + H.heldCount + ']') ?? null
    const name = one(row, '.' + H.name)
    const badge = one(row, '[' + H.badge + ']')
    const iconSeat = one(row, '[' + H.icon + ']')
    return {
      key: keyOf(row), tag: row.tagName.toLowerCase(), role: attr(row, 'role'), kind: attr(row, H.kind),
      level: attr(row, 'aria-level'), depth: attr(row, H.level), expanded: attr(row, 'aria-expanded'), current: attr(row, 'aria-current'),
      ariaDisabled: attr(row, 'aria-disabled'), disabled: row.disabled === true, tabindex: attr(row, 'tabindex'),
      session: attr(row, H.session), project: attr(row, H.project), state: attr(row, H.state), signal: attr(row, H.signal),
      unread: row.hasAttribute(H.unread), currentInside: row.hasAttribute(H.currentInside), title: attr(row, 'title'), label: attr(row, 'aria-label'),
      nav: attr(row, H.nav), inTree: Boolean(tree()?.contains(row)),
      name: name ? name.textContent : null, nameWeight: name ? Number(getComputedStyle(name).fontWeight) : null,
      nameCut: name ? { overflow: getComputedStyle(name).overflowX, textOverflow: getComputedStyle(name).textOverflow, whiteSpace: getComputedStyle(name).whiteSpace, scroll: name.scrollWidth, client: name.clientWidth } : null,
      text: row.textContent.trim(),
      twistie: attr(one(row, '[' + H.twistie + ']'), H.twistie),
      lane: lane ? { dot: attr(lane.querySelector('[data-state]'), 'data-state'), marks: lane.querySelectorAll('[data-state]').length, svg: Boolean(lane.querySelector('[data-state] svg')), hidden: attr(lane, 'aria-hidden') } : null,
      tip: tipOf(row), tipDelays: [tipOf(row, H.tipDelay), tipOf(row, H.tipFocusDelay)], doubled: readableTexts(row).filter((t) => t.el.checkVisibility() && unseen(t.el) && t.el !== name).map((t) => t.text),
      time: time ? { text: time.textContent.trim(), kind: attr(time, H.time) } : null,
      waiting: waiting ? { kind: attr(waiting, H.waiting), text: waiting.textContent.trim() } : null,
      held: held ? {
        running: Boolean(held.querySelector('[' + H.heldRunning + ']')), count: count ? count.textContent.trim() : null, state: attr(count, 'data-state'),
        beforeTime: time ? Boolean(held.compareDocumentPosition(time) & Node.DOCUMENT_POSITION_FOLLOWING) : null,
        markup: held.outerHTML,
      } : null,
      heldLights: own(row, '[' + H.heldLight + ']').map((el) => ({ light: attr(el, H.heldLight), dot: attr(el.querySelector('[data-state]'), 'data-state'), svg: Boolean(el.querySelector('svg')) })),
      badge: attr(badge, H.badge), badges: own(row, '[' + H.badge + ']').length,
      seatBadge: attr(row.hasAttribute(H.seatBadge) ? row : one(row, '[' + H.seatBadge + ']'), H.seatBadge),
      badgeInSeat: badge && iconSeat ? iconSeat.parentElement.contains(badge) : null,
      icon: iconOf(row),
    }
  }
  const lineColors = (el) => {
    const s = getComputedStyle(el)
    return ['Top', 'Right', 'Bottom', 'Left'].filter((side) => parseFloat(s['border' + side + 'Width']) > 0 && s['border' + side + 'Style'] !== 'none').map((side) => s['border' + side + 'Color'])
  }
  const pointer = (type) => { const ul = tree(); if (!ul) return false; ul.dispatchEvent(new PointerEvent(type, { bubbles: false, pointerType: 'mouse' })); return true }
  const probeColour = (property, value) => {
    const probe = document.createElement('span')
    probe.style[property] = value
    ;(section() ?? document.body).appendChild(probe)
    const out = getComputedStyle(probe)[property]
    probe.remove()
    return out
  }
  /** One message of the page connection: live again, told to the topic's members; answers what each member said. */
  const sendFrame = (topic, value) => {
    world.lastFrames[topic] = value
    const was = world.health
    world.health = spec.health.live
    const live = world.subs.filter((s) => s.live)
    const answers = []
    for (const s of live.filter((x) => x.topic === topic)) {
      const answer = s.member.frame(value)
      answers.push(answer === undefined ? null : answer)
      if (answer !== false && was !== spec.health.live) s.member.health(spec.health.live)
    }
    if (was !== spec.health.live) for (const s of live.filter((x) => x.topic !== topic)) s.member.health(spec.health.live)
    return answers
  }
  window.__tree = {
    world,
    ready: () => attr(allRows().find((el) => el.getAttribute(H.kind) === spec.kind.main), H.session) === spec.main,
    /** The lookup's next answers; the page reads again as it does when its window gets focus. */
    setLookup(word) { world.lookup = word; for (const go of world.heldLookups.splice(0)) go(); lite.focusWindow(); return true },
    /** The main row's status word (starting, unavailable ...), or null while the page is healthy. */
    mainStatus: () => attr(section()?.querySelector('[' + H.navStatus + ']'), H.navStatus),
    deliver(frameValue) { sendFrame(spec.service.topic, frameValue); return true },
    send: sendFrame,
    tellHealth(word) { world.health = word; for (const s of world.subs) if (s.live) s.member.health(word); return true },
    topics: () => [...new Set(world.subs.filter((s) => s.live).map((s) => s.topic))].sort(),
    setListed(ids) { world.listed = [...ids]; return publishList() },
    /** One projection key by session; the ids in `absent` keep their entry without the key. */
    setValue(key, map, absent) {
      for (const [id, value] of Object.entries(map)) world.values[id] = { ...world.values[id], [key]: value }
      for (const id of absent) { world.values[id] = { ...world.values[id] }; delete world.values[id][key] }
      return publishList()
    },
    /** Whole projection entries {values, state} (state null: an entry without one). */
    setProjections(map) { for (const [id, entry] of Object.entries(map)) { world.values[id] = entry.values ?? {}; if ('state' in entry) world.loads[id] = entry.state } return publishList() },
    setStored(map) { Object.assign(world.stored, map); return true },
    refreshes: () => [...world.refreshes],
    setRunning(map) { Object.assign(world.running, map); return publishList() },
    setStatus(map) {
      const before = JSON.stringify(world.statuses)
      for (const [id, p] of Object.entries(map)) { if (p === null) delete world.statuses[id]; else world.statuses[id] = p }
      if (JSON.stringify(world.statuses) === before) return true
      statusStore.set(new Map(Object.entries(world.statuses).map(([id, p]) => [id, statusOf(id, p)])))
      return true
    },
    answerSettings(value) { settingsRead.set({ view: {}, error: null }); coreForm.set({ ...coreForm.getSnapshot(), status: 'ready', value }); return true },
    /** Save the main session's appearance ({icon, color}, or null for none) in core's settings form. */
    setAppearance(value) { const was = coreForm.getSnapshot(); coreForm.set({ ...was, value: value === null ? {} : { [spec.core.field]: value }, revision: was.revision + 1 }); return true },
    current: () => current.getSnapshot().key,
    opens: () => [...world.opens],
    boardOpens: () => [...world.boardOpens],
    async openProject(target) { const view = world.provided.get(spec.service.view); return view ? await view.openProjectSession(target) : 'no view' },
    describe() {
      const root = section()
      const ul = tree()
      return {
        view: attr(root, H.list), theme: root ? getComputedStyle(root).getPropertyValue(H.themeVar).trim() : null, ownTheme: root ? root.style.getPropertyValue(H.themeVar).trim() : null,
        step: attr(ul, H.step), treeClass: ul ? ul.classList.contains(H.treeList) : null,
        rows: allRows().filter(shown).map(info), errors: [...lite.log.errors],
      }
    },
    geometry(keys) {
      return Object.fromEntries(keys.map((key) => {
        const row = rowOf(key)
        if (!row) return [key, null]
        const lines = one(row, '[' + H.lines + ']')
        const parts = lines ? [...lines.querySelectorAll('[' + H.line + '],[' + H.hook + ']')] : []
        return [key, {
          row: rect(row), lane: rect(one(row, '[' + H.lane + ']')), twistie: rect(one(row, '[' + H.twistie + ']')), icon: rect(one(row, '[' + H.icon + ']')),
          name: rect(one(row, '.' + H.name)), time: rect(one(row, '[' + H.time + ']')), held: rect(one(row, '[' + H.held + ']')), heldRun: rect(one(row, '[' + H.heldRunning + ']')), heldCount: rect(one(row, '[' + H.heldCount + ']')),
          heldLights: own(row, '[' + H.heldLight + ']').map(rect),
          /** Seen text outside the name: the time, a count, a state word. */
          words: readableTexts(row).filter(({ el }) => !el.closest('.' + H.name) && shown(el) && !unseen(el)).map(({ text, el }) => ({ text, rect: rect(el) })),
          lines: lines ? { hidden: attr(lines, 'aria-hidden'), parts: parts.map((p) => ({ kind: p.hasAttribute(H.hook) ? 'hook' : 'line', rect: rect(p), colors: lineColors(p) })) } : null,
        }]
      }))
    },
    /** A click on part of a row: 'row' (the row itself), 'name' (its name, bubbling to the row) or 'twistie'. */
    click(key, part) {
      const row = rowOf(key)
      if (!row) return 'no row ' + key
      const target = part === 'twistie' ? one(row, '[' + H.twistie + ']') : part === 'name' ? one(row, '.' + H.name) : row
      if (!target) return 'no ' + part + ' in ' + key
      target.click()
      return true
    },
    focus(key) { const row = rowOf(key); if (!row) return false; row.focus(); return document.activeElement === row },
    /** Focus outside the tree: the main row, which is outside ul[role=tree]. */
    focusOutside() { const main = rowOf(spec.kind.main); main?.focus(); return Boolean(main) && document.activeElement === main },
    activeKey() { const el = document.activeElement?.closest?.('[' + H.kind + ']'); return el ? keyOf(el) : null },
    enter: () => pointer('pointerenter'),
    leave: () => pointer('pointerleave'),
    centre(key) { const row = rowOf(key); const el = row ? one(row, '.' + H.name) ?? row : null; if (!el) return null; const r = el.getBoundingClientRect(); return [r.x + r.width / 2, r.y + r.height / 2] },
    background(key) { const row = rowOf(key); return row ? getComputedStyle(row).backgroundColor : null },
    /** The row's background and those of everything it lies on, from the row outwards (what its fill is painted over). */
    ground(key) { const out = []; for (let n = rowOf(key); n; n = n.parentElement) out.push(getComputedStyle(n).backgroundColor); return out },
    /** How many elements below the row, how many paint a background, and the row's ::before / ::after backgrounds. */
    layers(key) {
      const row = rowOf(key)
      if (!row) return null
      const clear = (c) => c === 'rgba(0, 0, 0, 0)' || c === 'transparent'
      return {
        count: row.querySelectorAll('*').length,
        painted: [...row.querySelectorAll('*')].filter((el) => !clear(getComputedStyle(el).backgroundColor)).length,
        before: getComputedStyle(row, '::before').backgroundColor, after: getComputedStyle(row, '::after').backgroundColor,
      }
    },
    /** The computed background colour of a CSS colour expression, resolved inside the list section. */
    colour: (value) => probeColour('backgroundColor', value),
    /** The StateDot in a row's lane: its computed colour and DSH StateDot's stroke property. */
    laneDot(key) {
      const row = rowOf(key)
      const dot = row ? one(row, '[' + H.lane + ']')?.querySelector('[data-state]') : null
      if (!dot) return null
      const s = getComputedStyle(dot)
      return { color: s.color, stroke: s.getPropertyValue('--dsh-state-dot-stroke').trim() }
    },
    /** The tree's inline size (its container queries' width) in CSS px. */
    setTreeWidth(px) {
      const ul = tree()
      // What the container queries measure, read as they read it.
      const inner = () => { const probe = document.createElement('li'); Object.assign(probe.style, { position: 'absolute', width: '100cqi' }); ul.appendChild(probe); const w = probe.getBoundingClientRect().width; probe.remove(); return w }
      Object.assign(ul.style, { boxSizing: 'content-box', alignSelf: 'flex-start', minWidth: '0', width: px + 'px' })
      ul.style.width = 2 * px - inner() + 'px'
      return inner()
    },
    /** Show only one mark of a row (null: all again), its lane's, the one it repeats for `light` or a rail icon's ('badge'), and answer its box. */
    isolate(key, light) {
      for (const el of document.querySelectorAll('[data-fbtest-isolated]')) { el.style.visibility = ''; el.removeAttribute('data-fbtest-isolated') }
      if (key === null) return null
      const row = rowOf(key)
      const lane = one(row, light === 'badge' ? '[' + H.badge + ']' : light ? '[' + H.heldLight + '="' + light + '"]' : '[' + H.lane + ']')
      if (!lane) return null
      row.scrollIntoView({ block: 'center' })
      const set = (el, value) => { el.style.visibility = value; el.setAttribute('data-fbtest-isolated', '') }
      set(row, 'hidden')
      for (const el of row.querySelectorAll('*')) if (el.style.visibility !== '' || getComputedStyle(el).visibility === 'visible') set(el, 'hidden')
      for (const el of lane.querySelectorAll('[data-state], [data-state] *')) set(el, 'visible')
      return rect(lane)
    },
    /** Every style rule the document holds (adopted and <style> sheets, grouping rules flattened). */
    rules() {
      const out = []
      const walk = (rules, at) => { for (const rule of rules) { if (rule.selectorText) out.push({ at, selector: rule.selectorText, text: rule.cssText }); else if (rule.cssRules) walk(rule.cssRules, [...at, rule.conditionText ?? rule.media?.mediaText ?? '']) } }
      for (const sheet of [...document.adoptedStyleSheets, ...document.styleSheets]) { try { walk(sheet.cssRules, []) } catch { /* not readable */ } }
      return out
    },
    /** Visible text pieces of the list (not aria-hidden, not visually hidden), each with the hooks around it. */
    texts() {
      const root = section()
      if (!root) return []
      const out = []
      for (const { text, el } of readableTexts(root)) {
        if (!shown(el) || unseen(el)) continue
        const near = (selector) => Boolean(el.closest(selector))
        out.push({ text, inName: near('.' + H.name), inTime: near('[' + H.time + ']'), inWaiting: near('[' + H.waiting + ']'), inHeld: near('[' + H.held + ']'), inState: near('[' + H.state + ']') })
      }
      return out
    },
    /** The list section in the viewport: present, shown, on screen, inert, and whether its first tree row hit-tests to it. */
    panel() {
      const root = section()
      if (!root) return { present: false }
      const r = root.getBoundingClientRect()
      const first = tree()?.querySelector('[role=treeitem]')
      let hit = null
      if (first) { const fr = first.getBoundingClientRect(); const at = document.elementFromPoint(fr.x + fr.width / 2, fr.y + fr.height / 2); hit = Boolean(at && first.contains(at)) }
      return { present: true, view: attr(root, H.list), shown: shown(root), onScreen: r.right > 0 && r.left < innerWidth && r.bottom > 0 && r.top < innerHeight, inert: Boolean(root.closest('[inert]')), hit, rect: rect(root) }
    },
    toggleSidebar() { lite.toggleHost(); return true },
    darkTheme(on) { document.body.toggleAttribute('data-ds-dark-theme', on); return true },
  }
}

/** DSH's StateDot stylesheet with its module class names under one prefix, as a bundler would rename them. */
const STATE_DOT = Object.freeze({
  prefix: 'fbtest-dsh-',
  get css() { return readFileSync(runtimeFile('dsh-client-ui-primitives', 'src/client/StateDot.module.css'), 'utf8').replace(/\/\*[\s\S]*?\*\//g, '').replace(/\.(?=[a-z][A-Za-z]*[\s,:.)[{])/g, '.' + this.prefix) },
})
/** DSH's Button and StateDot class names with their module sheets, and the natural size of the page's Retry icon. */
function dshPrimitives() {
  const [button, dot] = ['Button', 'StateDot'].map((name) => cssModule(TREE.primitivesPackage, name))
  return { button: button.classes, dot: dot.classes, sheets: [button.css, dot.css], icons: Object.fromEntries(TREE.icons.map((name) => { const { width, height } = iconProps(name); return [name, { width, height }] })) }
}
/** LITE's prepareShell: the test React, then prepareTree with `spec`. */
const shellFor = (spec) => '(() => { const createReact = ' + String(createReact) + '; return (args) => (' + String(prepareTree) + ')(args, ' + JSON.stringify(spec) + ', createReact) })()'
/** LITE's native dictionaries: empty frame labels, and DSH's workspace words. */
const DICTS = Object.freeze({ sidebar: { en: {}, zh: {} }, chat: { en: {}, zh: {} }, conversation: { en: {}, zh: {} }, [TREE.waitingNamespace]: WAITING_WORDS })
/** The mark's picture: CSS px around the lane, the enlargement, and the channel distance that counts as painted. */
const MARK = Object.freeze({ marginPx: 1, scale: 16, painted: 24 })
/**
 * Runs in the page: the painted box of the picture in CSS px (relative to the lane), whether the points in each corner
 * at 12% and at 20% of that box are painted (a square: both; a circle: only 20%; a diamond: neither), whether its
 * centre is, and its most common colour.
 */
const MARK_PROBE = String(async function probe({ data, scale, marginPx, painted }) {
  const image = new Image()
  image.src = 'data:image/png;base64,' + data
  await image.decode()
  const canvas = Object.assign(document.createElement('canvas'), { width: image.width, height: image.height })
  const g = canvas.getContext('2d')
  g.drawImage(image, 0, 0)
  const px = g.getImageData(0, 0, image.width, image.height).data
  const at = (x, y) => { const i = (Math.round(y) * image.width + Math.round(x)) * 4; return [px[i], px[i + 1], px[i + 2]] }
  const ground = at(0, 0)
  const isPainted = (x, y) => at(x, y).some((v, i) => Math.abs(v - ground[i]) > painted)
  const box = { left: Infinity, top: Infinity, right: -1, bottom: -1 }
  const colours = new Map()
  for (let y = 0; y < image.height; y += 1) for (let x = 0; x < image.width; x += 1) {
    if (!isPainted(x, y)) continue
    box.left = Math.min(box.left, x); box.right = Math.max(box.right, x); box.top = Math.min(box.top, y); box.bottom = Math.max(box.bottom, y)
    const key = at(x, y).join()
    colours.set(key, (colours.get(key) ?? 0) + 1)
  }
  if (box.right < 0) return null
  const w = box.right - box.left
  const h = box.bottom - box.top
  const corners = (f) => [[f, f], [1 - f, f], [f, 1 - f], [1 - f, 1 - f]].map(([fx, fy]) => isPainted(box.left + fx * w, box.top + fy * h))
  return {
    w: w / scale, h: h / scale, x: box.left / scale - marginPx, y: box.top / scale - marginPx,
    outer: corners(0.12), inner: corners(0.2), centre: isPainted(box.left + w / 2, box.top + h / 2),
    colour: 'rgb(' + [...colours].sort((a, b) => b[1] - a[1])[0][0] + ')',
  }
})
const FRAMES = 'new Promise((resolve) => requestAnimationFrame(() => requestAnimationFrame(resolve)))'

/**
 * One live tree page, ready (main known). Options: `width` (viewport), `collapsed` (start in the rail; default as
 * DSH opens at that width), `lang` ('en' | 'zh'), `keepStorage` (a reload of the same origin: storage kept), `lookup`
 * (how the page's own lookup of main answers, TREE.lookup; other than ok, ready means its status is shown).
 * `heldSettings`: DSH's settings read stays unanswered until `answerSettings`.
 * `start`: more LITE start options (session, holdSession, commands, faults); `awaitMain` false: a page that need not come
 * to know main; `dsh`: DSH's own Button, StateDot and Retry icon boxes with their sheets, for measured layout.
 * Null when no Chromium exists.
 */
export async function openTree(t, { width = L.widths.desktop, collapsed, lang = 'en', keepStorage = false, lookup = TREE.lookup.ok, heldSettings = false, start = {}, awaitMain = true, dsh = false } = {}) {
  const live = await liveFrame(t, {
    width, ...(collapsed === undefined ? {} : { collapsed }),
    start: { locale: lang, dicts: DICTS, keepStorage, session: { sessionId: TREE.main }, ...start },
    prepareShell: shellFor({ ...TREE, stateDot: { prefix: STATE_DOT.prefix, css: STATE_DOT.css }, lookupAtStart: lookup, heldSettings, ...(dsh ? { dsh: dshPrimitives() } : {}) }),
  })
  if (!live) return null
  const call = (name, ...args) => live.tab.evaluate('__tree.' + name + '(' + args.map((a) => JSON.stringify(a) ?? 'undefined').join(',') + ')')
  /** One projection key by session; `absent` is the value that stands for "no such key". */
  const value = async (key, map, absent) => {
    const rows = Object.entries(map)
    await call('setValue', key, Object.fromEntries(rows.filter(([, v]) => v !== absent)), rows.filter(([, v]) => v === absent).map(([id]) => id))
    await handle.tick()
  }
  const handle = {
    ...live, call,
    /** Frames after the last change (renders are microtasks; the frames let layout and effects land). */
    async tick() { await live.tab.evaluate(FRAMES); await live.tab.evaluate(FRAMES) },
    async describe() { await handle.tick(); return call('describe') },
    /** Visible rows (main first when shown) in document order. */
    async rows() { return (await handle.describe()).rows },
    /** Keys of the visible Project rows in tree order (main excluded). */
    async order() { return (await handle.rows()).filter((r) => r.kind !== TREE.kind.main).map((r) => r.key) },
    async row(key) { return (await handle.rows()).find((r) => r.key === key) },
    async deliver(projects, extra = {}) { await call('deliver', { managerSessionId: TREE.main, board: { tasks: [] }, projects, projectSessions: {}, ...extra }); await handle.tick() },
    async listed(ids) { await call('setListed', ids); await handle.tick() },
    /** A topic's raw frame; answers what each member's frame() returned (false: refused). */
    async send(topic, frame) { const out = await call('send', topic, frame); await handle.tick(); return out },
    /** The 'asks' topic's frame with `cards` (and other members in `extra`); answers as send(). */
    asks: (cards, extra = {}) => handle.send(TREE.service.asks, { managerSessionId: TREE.main, cards, ...extra }),
    /** The page's lookup of main answers so from now on, and is asked again; waits for the row to say it (or be healthy). */
    async lookup(word) {
      await call('setLookup', word)
      const healthy = word === TREE.lookup.ok
      if (!await until(async () => ((await call('mainStatus')) === null) === healthy, TREE.budgetMs)) throw new Error('the main row never followed the lookup ' + word + ': ' + (await call('mainStatus')))
      await handle.tick()
    },
    mainStatus: () => call('mainStatus'),
    async health(word) { await call('tellHealth', word); await handle.tick() },
    /** {sessionId: epoch ms | null (an entry without the value)}. */
    async activity(map) { await value(TREE.activityKey, map, null) },
    /** {sessionId: the fishballReplyFailed value | undefined (an entry without it)}. */
    async failed(map) { await value(TREE.failedKey, map, undefined) },
    /** {sessionId: {values, state}}: whole projection entries as they are. */
    async projections(map) { await call('setProjections', map); await handle.tick() },
    refreshes: () => call('refreshes'),
    topics: () => call('topics'),
    /** The system's own colours (a high-contrast palette) in force or not. */
    async forcedColors(on) { await live.send('Emulation.setEmulatedMedia', { features: [{ name: 'forced-colors', value: on ? 'active' : 'none' }] }); await handle.tick() },
    /** A picture of a row's lane mark alone, of the one it repeats for `light` or of a rail icon's ('badge'), read back as MARK_PROBE answers it. */
    async mark(key, light) {
      const lane = await call('isolate', key, light)
      if (lane === null) return null
      try {
        const clip = { x: lane.x - MARK.marginPx, y: lane.y - MARK.marginPx, width: lane.w + 2 * MARK.marginPx, height: lane.h + 2 * MARK.marginPx, scale: MARK.scale }
        const { data } = await live.send('Page.captureScreenshot', { format: 'png', clip })
        return await live.tab.evaluate('(' + MARK_PROBE + ')(' + JSON.stringify({ data, ...MARK }) + ')')
      } finally { await call('isolate', null) }
    },
    /** {sessionId: bool}: DSH's sessions list byId[id].running. */
    async running(map) { await call('setRunning', map); await handle.tick() },
    /** {sessionId: STATUS.* | null (no entry)}. */
    async status(map) { await call('setStatus', map); await handle.tick() },
    /** DSH's settings read answers at last (openTree `heldSettings`), with `appearance` saved. */
    async answerSettings(appearance) { await call('answerSettings', { [TREE.core.field]: appearance }); await handle.tick() },
    /** The owner saves the main session's appearance, or null for nothing saved. */
    async appearance(value) { await call('setAppearance', value); await handle.tick() },
    async click(key, part = 'name') { const done = await call('click', key, part); if (done !== true) throw new Error(String(done)); await handle.tick() },
    async enter() { await call('enter'); await handle.tick() },
    async leave() { await call('leave'); await handle.tick() },
    async focus(key) { const ok = await call('focus', key); await handle.tick(); return ok },
    async focusOutside() { const ok = await call('focusOutside'); await handle.tick(); return ok },
    async key(name) { await live.tab.press({ modifiers: [], ...TREE.keys[name] }); await handle.tick() },
    activeKey: () => call('activeKey'),
    current: () => call('current'),
    opens: () => call('opens'),
    boardOpens: () => call('boardOpens'),
    async openProject(target) { const out = await call('openProject', target); await handle.tick(); return out },
    async hover(key) { const at = await call('centre', key); await live.send('Input.dispatchMouseEvent', { type: 'mouseMoved', x: at[0], y: at[1] }); await handle.tick() },
    async toggleSidebar() { await call('toggleSidebar'); await live.settle(); await handle.tick() },
    errors: () => live.tab.evaluate('__lite.log.errors'),
  }
  const isReady = () => (lookup === TREE.lookup.ok ? call('ready') : call('mainStatus').then((word) => word !== null)).catch(() => false)
  const ready = !awaitMain || await until(isReady, TREE.budgetMs)
  if (!ready) throw new Error('the page never ' + (lookup === TREE.lookup.ok ? 'knew main' : 'showed the lookup ' + lookup) + ': ' + JSON.stringify(await call('describe').catch((e) => String(e))))
  return handle
}

/**
 * A ready page with `projects` delivered and the sessions list holding main and every project session.
 * `activity` {sessionId: epoch}, `failed` {sessionId: fishballReplyFailed}, `running` {sessionId: bool} and `status`
 * {sessionId: STATUS.*} are applied before the frame; `stored` {sessionId: {values, state}} is what a cold projection
 * read finds, `projections` {sessionId: {values, state}} what the list already holds; `cards` are the asks topic's
 * first frame (after the Projects). Null when no Chromium exists.
 */
export async function treePage(t, projects, { activity = {}, failed = {}, status = {}, running = {}, stored = {}, projections = {}, cards, listed, ...options } = {}) {
  const p = await openTree(t, options)
  if (!p) return null
  await p.call('setStored', stored)
  await p.call('setProjections', projections)
  await p.listed(listed ?? [TREE.main, ...projects.map((r) => r.projectSessionId).filter((id) => typeof id === 'string' && id.trim() !== '')])
  await p.activity(activity)
  await p.failed(failed)
  await p.running(running)
  await p.status(status)
  await p.deliver(projects)
  if (cards) await p.asks(cards)
  await p.settle()
  return p
}

/** RGBA channels of a computed colour ('rgb(...)', 'rgba(...)' or 'color(srgb ...)'): 0-255 and alpha 0-1, else null. */
export function channels(colour) {
  const text = String(colour).trim()
  const nums = (text.match(/[0-9.]+(e-?[0-9]+)?/g) ?? []).map(Number)
  if (text.startsWith('color(srgb')) return [nums[0] * 255, nums[1] * 255, nums[2] * 255, nums.length > 3 ? nums[3] : 1]
  if (text.startsWith('rgb')) return [nums[0], nums[1], nums[2], nums.length > 3 ? nums[3] : 1]
  return null
}
/** '#rrggbb' -> [r, g, b]. */
export const hexChannels = (hex) => [1, 3, 5].map((i) => parseInt(hex.slice(i, i + 2), 16))
/** Whether two computed colours are the same within `tolerance` per channel (alpha scaled to 255). */
export function sameColour(a, b, tolerance = 2) {
  const x = channels(a)
  const y = channels(b)
  return Boolean(x && y) && x.every((v, i) => Math.abs(v * (i === 3 ? 255 : 1) - y[i] * (i === 3 ? 255 : 1)) <= tolerance)
}
