/**
 * The sidebar Project tree's live page (the owner-approved tree requirements 1-9 with the keyboard and hold rules,
 * relayed by the lead on 2026-12-21; design note docs/design/sidebar-project-tree-v2): fishball-page's client,
 * unread, in LITE's real Chromium on DSH's real sidebar frame (../package/narrow-frame.mjs liveFrame), with the
 * DOM-keeping test React (./deck-react.mjs) so focus, hover and pointer state survive re-renders.
 *
 * Harness plumbing, not an oracle (every service has DSH's public shape; values are scripted per case):
 * - `ctx.sessions`: the sessions list snapshot (ids, byId[id].running, projectionsBySession[id].values.
 *   fishballLastMessageAt), `binding`, a recording `refreshProjections`;
 * - `ctx.uiSession`: `adapter.current` and `sessionStatus` (dsh-client-ui-session-status UiSessionStatus:
 *   getSnapshot() -> Map<sessionId, {running, pendingInteraction, completionUnread, completionFailed}>, subscribe);
 * - `ctx.uiWorkspace.openSession(id)`: shows a listed id, rejects an unlisted one (as DSH does), recorded;
 * - `ctx.get('fishballPageStream')` / `ctx.fishballPageStream`: fishball-ui's page stream; its
 *   'fishball-taskboard' member gets the frames a case delivers (and the last one on joining);
 * - `ctx.provide`: records the page's services (fishballPageView);
 * - the locale: LITE's `bind(ns)(key)` over `dicts`; the 'workspace' table holds DSH's own compact waiting
 *   words read from the current DSH's dsh-client-ui-workspace bundle (./lite-env.mjs nativeDictionary);
 * - DSH's slots are mounted into the frame's seats with DSH's owner props (`sidebar.footer.action` {wide});
 *   a collapse / drawer change of the frame remounts them (DSH draws the rail and the column as different trees);
 * - primitives: Button the one <button type=button>; Tooltip its child; StateDot an aria-hidden span carrying
 *   data-state (and the className it is given).
 * Pointer 'inside' is a native pointerenter / pointerleave dispatched on ul[role=tree] (the requirement's own
 * definition); keys are trusted DevTools key presses on the focused element; hover is a trusted mouse move.
 */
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
    heldRunning: 'data-fishball-held-running', heldCount: 'data-fishball-held-count', currentInside: 'data-fishball-current-inside',
    lines: 'data-fishball-tree-lines', line: 'data-fishball-tree-line', hook: 'data-fishball-tree-hook', step: 'data-fishball-tree-step',
    icon: 'data-fishball-session-icon', preset: 'data-fishball-preset', tile: 'data-fishball-drawn-tile', badge: 'data-fishball-session-badge',
    nav: 'data-fishball-nav', name: 'fishball-session-name', treeList: 'fishball-sessions-list', slot: 'data-fbtest-slot', themeVar: '--fishball-theme',
  }),
  view: Object.freeze({ list: 'list', rail: 'rail' }),
  kind: Object.freeze({ main: 'main', project: 'project', group: 'group' }),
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
    en: Object.freeze({ list: 'Project sessions', main: 'Main session', starting: 'Starting', failed: 'Start failed' }),
    zh: Object.freeze({ list: '项目会话', main: '主会话', starting: '启动中', failed: '启动失败' }),
  }),
  defaultProject: 'p_default', activityKey: 'fishballLastMessageAt', defaultTheme: '#EC0A6E',
  main: 'session-fishball-case',
  idPrefix: 'p_tree_', sessionPrefix: 'session-fishball-project-tree-',
  service: Object.freeze({ stream: 'fishballPageStream', topic: 'fishball-taskboard', view: 'fishballPageView', status: 'uiSession.sessionStatus' }),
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
/** The waiting word a row shows for `kind` in `lang`. */
export const waitingWord = (kind, lang) => WAITING_WORDS[lang][TREE.waitingKey[kind]]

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
  primitives.Tooltip = ({ children }) => (Array.isArray(children) ? children[0] : children) ?? null
  primitives.StateDot = ({ state, className }) => h('span', { 'data-state': state, 'aria-hidden': 'true', className })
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
  const world = { listed: [spec.main], activity: {}, running: {}, opens: [], refreshes: [], provided: new Map(), subs: [], lastFrame: undefined, statuses: {} }
  const catalog = () => {
    const projectionsBySession = {}
    for (const [id, at] of Object.entries(world.activity)) projectionsBySession[id] = { asOfSeq: 1, values: at === null ? {} : { [spec.activityKey]: at }, meta: {} }
    return {
      ids: [...world.listed], phase: 'ready', projectionsBySession,
      byId: Object.fromEntries(world.listed.map((id) => [id, { id, displayTitle: id, running: world.running[id] === true, blank: false, updatedAt: 0, retainedBy: {} }])),
    }
  }
  const list = store(catalog())
  const current = store({ key: spec.main })
  const statusOf = (id, p) => ({
    running: p.running === 'unknown' ? undefined : p.running === true,
    pendingInteraction: p.pending ? { key: 'fbtest-' + id, kind: p.pending, sessionId: id } : undefined,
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
    refreshProjections(id) { world.refreshes.push(id); return Promise.resolve() },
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
      if (topic === spec.service.topic && world.lastFrame !== undefined) member.frame(world.lastFrame)
      return () => { sub.live = false }
    },
  }
  ctx[spec.service.stream] = stream
  ctx.get = (name) => (name === spec.service.stream ? stream : name === spec.service.status ? sessionStatus : ctx[name])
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
      lane: lane ? { dot: attr(lane.querySelector('[data-state]'), 'data-state') } : null,
      time: time ? { text: time.textContent.trim(), kind: attr(time, H.time) } : null,
      waiting: waiting ? { kind: attr(waiting, H.waiting), text: waiting.textContent.trim() } : null,
      held: held ? {
        running: Boolean(held.querySelector('[' + H.heldRunning + ']')), count: count ? count.textContent.trim() : null, state: attr(count, 'data-state'),
        beforeTime: time ? Boolean(held.compareDocumentPosition(time) & Node.DOCUMENT_POSITION_FOLLOWING) : null,
      } : null,
      badge: attr(badge, H.badge),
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
  window.__tree = {
    world,
    ready: () => attr(allRows().find((el) => el.getAttribute(H.kind) === spec.kind.main), H.session) === spec.main,
    deliver(frameValue) { world.lastFrame = frameValue; for (const s of world.subs) if (s.live && s.topic === spec.service.topic) s.member.frame(frameValue); return true },
    setListed(ids) { world.listed = [...ids]; list.set(catalog()); return true },
    setActivity(map) { for (const [id, at] of Object.entries(map)) world.activity[id] = at; list.set(catalog()); return true },
    setRunning(map) { Object.assign(world.running, map); list.set(catalog()); return true },
    setStatus(map) {
      for (const [id, p] of Object.entries(map)) { if (p === null) delete world.statuses[id]; else world.statuses[id] = p }
      statusStore.set(new Map(Object.entries(world.statuses).map(([id, p]) => [id, statusOf(id, p)])))
      return true
    },
    current: () => current.getSnapshot().key,
    opens: () => [...world.opens],
    async openProject(target) { const view = world.provided.get(spec.service.view); return view ? await view.openProjectSession(target) : 'no view' },
    describe() {
      const root = section()
      const ul = tree()
      return {
        view: attr(root, H.list), theme: root ? root.style.getPropertyValue(H.themeVar).trim() : null,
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
    /** The computed colour of each DSH label token (custom property names), resolved inside the list section. */
    labelTokens: (names) => names.map((name) => probeColour('color', 'var(' + name + ')')),
    /** The StateDot in a row's lane: its computed colour, DSH StateDot's stroke property, and the row name's colour. */
    laneDot(key) {
      const row = rowOf(key)
      const dot = row ? one(row, '[' + H.lane + ']')?.querySelector('[data-state]') : null
      if (!dot) return null
      const s = getComputedStyle(dot)
      return { color: s.color, stroke: s.getPropertyValue('--dsh-state-dot-stroke').trim(), nameColor: getComputedStyle(one(row, '.' + H.name)).color }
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
      const walker = document.createTreeWalker(root, NodeFilter.SHOW_TEXT)
      const out = []
      for (let n = walker.nextNode(); n; n = walker.nextNode()) {
        const text = n.data.trim()
        const el = n.parentElement
        if (!text || el.closest('[aria-hidden=true]') || !shown(el)) continue
        const r = el.getBoundingClientRect()
        const s = getComputedStyle(el)
        if (r.width <= 1 || r.height <= 1 || (s.clip && s.clip !== 'auto') || (s.clipPath && s.clipPath !== 'none')) continue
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

/** DSH's Button and StateDot class names with their module sheets, and the natural size of the page's Retry icon. */
function dshPrimitives() {
  const [button, dot] = ['Button', 'StateDot'].map((name) => cssModule(TREE.primitivesPackage, name))
  return { button: button.classes, dot: dot.classes, sheets: [button.css, dot.css], icons: Object.fromEntries(TREE.icons.map((name) => { const { width, height } = iconProps(name); return [name, { width, height }] })) }
}
/** LITE's prepareShell: the test React, then prepareTree with `spec`. */
const shellFor = (spec) => '(() => { const createReact = ' + String(createReact) + '; return (args) => (' + String(prepareTree) + ')(args, ' + JSON.stringify(spec) + ', createReact) })()'
/** LITE's native dictionaries: empty frame labels, and DSH's workspace words. */
const DICTS = Object.freeze({ sidebar: { en: {}, zh: {} }, chat: { en: {}, zh: {} }, conversation: { en: {}, zh: {} }, [TREE.waitingNamespace]: WAITING_WORDS })
const FRAMES = 'new Promise((resolve) => requestAnimationFrame(() => requestAnimationFrame(resolve)))'

/**
 * One live tree page, ready (main known). Options: `width` (viewport), `collapsed` (start in the rail; default as
 * DSH opens at that width), `lang` ('en' | 'zh'), `keepStorage` (a reload of the same origin: storage kept).
 * `start`: more LITE start options (session, holdSession, commands, faults); `awaitMain` false: a page that need not come
 * to know main; `dsh`: DSH's own Button, StateDot and Retry icon boxes with their sheets, for measured layout.
 * Null when no Chromium exists.
 */
export async function openTree(t, { width = L.widths.desktop, collapsed, lang = 'en', keepStorage = false, start = {}, awaitMain = true, dsh = false } = {}) {
  const live = await liveFrame(t, {
    width, ...(collapsed === undefined ? {} : { collapsed }),
    start: { locale: lang, dicts: DICTS, keepStorage, session: { sessionId: TREE.main }, ...start },
    prepareShell: shellFor(dsh ? { ...TREE, dsh: dshPrimitives() } : TREE),
  })
  if (!live) return null
  const call = (name, ...args) => live.tab.evaluate('__tree.' + name + '(' + args.map((a) => JSON.stringify(a) ?? 'undefined').join(',') + ')')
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
    /** {sessionId: epoch ms | null (an entry without the value)}. */
    async activity(map) { await call('setActivity', map); await handle.tick() },
    /** {sessionId: bool}: DSH's sessions list byId[id].running. */
    async running(map) { await call('setRunning', map); await handle.tick() },
    /** {sessionId: STATUS.* | null (no entry)}. */
    async status(map) { await call('setStatus', map); await handle.tick() },
    async click(key, part = 'name') { const done = await call('click', key, part); if (done !== true) throw new Error(String(done)); await handle.tick() },
    async enter() { await call('enter'); await handle.tick() },
    async leave() { await call('leave'); await handle.tick() },
    async focus(key) { const ok = await call('focus', key); await handle.tick(); return ok },
    async focusOutside() { const ok = await call('focusOutside'); await handle.tick(); return ok },
    async key(name) { await live.tab.press({ modifiers: [], ...TREE.keys[name] }); await handle.tick() },
    activeKey: () => call('activeKey'),
    current: () => call('current'),
    opens: () => call('opens'),
    async openProject(target) { const out = await call('openProject', target); await handle.tick(); return out },
    async hover(key) { const at = await call('centre', key); await live.send('Input.dispatchMouseEvent', { type: 'mouseMoved', x: at[0], y: at[1] }); await handle.tick() },
    async toggleSidebar() { await call('toggleSidebar'); await live.settle(); await handle.tick() },
    errors: () => live.tab.evaluate('__lite.log.errors'),
  }
  const ready = !awaitMain || await until(() => call('ready').catch(() => false), TREE.budgetMs)
  if (!ready) throw new Error('the page never knew main: ' + JSON.stringify(await call('describe').catch((e) => String(e))))
  return handle
}

/**
 * A ready page with `projects` delivered and the sessions list holding main and every project session.
 * `activity` {sessionId: epoch}, `running` {sessionId: bool} and `status` {sessionId: STATUS.*} are applied before
 * the frame. Null when no Chromium exists.
 */
export async function treePage(t, projects, { activity = {}, status = {}, running = {}, listed, ...options } = {}) {
  const p = await openTree(t, options)
  if (!p) return null
  await p.listed(listed ?? [TREE.main, ...projects.map((r) => r.projectSessionId).filter((id) => typeof id === 'string' && id.trim() !== '')])
  await p.activity(activity)
  await p.running(running)
  await p.status(status)
  await p.deliver(projects)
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
