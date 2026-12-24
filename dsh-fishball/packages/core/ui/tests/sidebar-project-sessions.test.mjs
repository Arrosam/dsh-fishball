/**
 * Sidebar Project sessions (docs/design/sidebar-project-sessions, the approved design; requirements B and C as the
 * lead relayed them, 2026-12-20). Black-box rows written from the requirements alone, over the package's existing
 * component harnesses:
 * - fishball-page (B): support/nav-page.mjs runs the real classic fishball-page client in its browser sandbox with
 *   the real ShortcutsService; this file adds recording shell services (sessions list with projectionsBySession and
 *   refreshProjections, uiSession, uiWorkspace, ctx.provide) and a scripted client service 'fishballPageStream'
 *   whose 'fishball-taskboard' member receives the frames a case delivers. The page's 'sidebar.footer.action' entry
 *   (the list) is mounted with DSH's owner props {wide} (SidebarFooterActionOwnerProps); its 'sidebar.workspaces'
 *   Empty shadow with {wide, expandSidebar}. The page's clock is a fixed Date (no real time).
 * - fishball-ui's strip (C): support/ui-page.mjs runs fishball-ui's real client and chunks in the scripted DSH page;
 *   the 'fishballPageView' service is a stand-in that still offers an old-style SessionList member, recording any call.
 * - Place (sidebar lower half, owner 2026-12-20, DESIGN.md §42.9 "Place"): the list is fishball-page's entry
 *   'fishball-page.sessions' of DSH's 'sidebar.footer.action' list, no longer a 'sidebar.workspaces' occupant at -1.5;
 *   the page's mounted CSS gives DSH's sidebar foot (the child holding sidebar.settings) a fixed 50% while it holds
 *   the list, makes its actions region the column the list fills, and hides the list in the narrow bottom bar. The
 *   rules are read as text in the sandbox (incl. a browser without :has()), and measured in a real Chromium over
 *   DSH's real sidebar sheets (package/frame-layout.mjs's frame).
 *
 * Sidebar Project tree (owner requirements, 2026-12-21; the tree's own rows are sidebar-project-tree / -state /
 * -icons.test.mjs): Project rows are li[role=treeitem] (roving tabindex) inside ul[role=tree]; the shown
 * name is the bare name (title the project_path); order is the per-parent branch-time sort; the rail shows main and
 * first-level Projects only. Rows here that contradicted those were changed (SPS-ELIG-DT-01/02, SPS-ATTR-EP-01,
 * SPS-NAME-BVA-01, SPS-RAIL-EP-01, SPS-KEY-EP-01); the page's sessionStatus service is a scripted empty table.
 *
 * Status lights (owner requirements, 2026-12-23; sidebar-status-lights.test.mjs): a row's full path moved from title to
 * aria-label, which also carries the state word or the time shown (SPS-TIME-*; SPS-ATTR-EP-01, SPS-NAME-BVA-01, SPS-ELIG-DT-02, SPS-OPEN-DT-01).
 *
 * Every Project that is not archived is listed and opens (the owner, 2026-12-24): its active session, else its page on
 * main's board (SPS-ELIG-DT-01/02, SPS-PAGE-DT-01, SPS-PAGE-ST-01, SPS-RAIL-EP-01).
 *
 * Techniques:
 * - EP: slot registrations (footer entry id, no -1.5 occupant, no SessionList service member); CSS support of :has()
 *   (supported / not); foot content (the list / none) and page mark (on / off) for the 50% split; list root (wide / rail, en / zh); row attributes; names and titles; rail rows;
 * - decision tables: which Projects get a row (Default, archived, session id null / blank, status x running,
 *   parent / child); main-row status (starting / unavailable / failed / pending / healthy) -> status hook and
 *   Retry; open failures (throws / rejects / not shown / not listed) -> unchanged view and an Unavailable mark;
 * - BVA: the time label across the day boundaries (now, midnight, yesterday's first and last instant, 2 and 6
 *   days, 7 days, 1 January, the previous year), in en and zh and over a year change; duplicate names;
 * - state transitions: loading -> frame -> empty -> rows -> stale / closed / malformed (rows kept); activity
 *   changes reordering live; clicks never reordering; the current row across main -> project -> task -> main;
 *   unavailable -> Retry -> healthy; Unavailable mark -> successful open clears it; frame-driven syncProjects.
 */
import assert from 'node:assert/strict'
import { caseTest } from 'fishball-test-helpers/cases'
import { findAll, textOf } from 'fishball-test-helpers/react-shim'
import { until } from 'fishball-test-helpers/wait'
import { navPage } from './support/nav-page.mjs'
import { sidebarPage } from './support/b-sidebar.mjs'
import { FIXTURE, SIDEBAR, frameOf as targetsFrameOf, targetView } from './support/b-targets.mjs'
import { rowLabel } from './support/tree-page.mjs'
import { U09, stripFrame } from './support/target-strip-motion.mjs'
import { uiPage } from './support/ui-page.mjs'
import { after } from 'node:test'
import { BROWSER, chromeBinary, measure, stopBrowser } from 'fishball-test-helpers/browser'
import { cssModule, frameDocument } from './package/frame-layout.mjs'
import { hostState } from './package/narrow-frame.mjs'
import { FRAME_LAYOUT as FRAME } from './package/polish-constants.mjs'
import { targetFrame } from './package/target-address.mjs'

// ------------------------------------------------------------------------------------------------ vocabulary
/** The requirement's hooks, slots and services. */
const H = Object.freeze({
  list: 'data-fishball-sessions', empty: 'data-fishball-sessions-empty', kind: 'data-fishball-session-kind',
  session: 'data-fishball-session', project: 'data-fishball-project', state: 'data-fishball-session-state',
  time: 'data-fishball-session-time', signal: 'data-fishball-session-signal', nav: 'data-fishball-nav', status: 'data-fishball-nav-status',
  current: 'aria-current', label: 'aria-label', title: 'title', pressed: 'aria-pressed',
  targets: 'data-fishball-targets', target: 'data-fishball-target',
})
const VIEW = Object.freeze({ list: 'list', rail: 'rail' })
const KIND = Object.freeze({ main: 'main', project: 'project' })
/** The tree's roles and hooks (Sidebar Project tree DOM contract). */
const TREE_DOM = Object.freeze({ tree: 'tree', item: 'treeitem', li: 'li', ul: 'ul', disabled: 'aria-disabled', twistie: 'data-fishball-twistie' })
const NAV_WORD = Object.freeze({ fishball: 'fishball', retry: 'retry' })
const STATE = Object.freeze({ starting: 'starting', startFailed: 'start-failed', unavailable: 'unavailable' })
const SLOT = Object.freeze({
  workspaces: 'sidebar.workspaces', footer: 'sidebar.footer.action', launcher: 'settings.launcher',
  /** The list's entry id in DSH's footer action list; the retired placement's priority in sidebar.workspaces. */
  listId: 'fishball-page.sessions', retiredListPriority: -1.5, shadowPriority: -1, stripPriority: -2,
})
/** The fishballPageView members that stay (the list is no longer one of them). */
const VIEW_MEMBERS = Object.freeze(['openTask', 'syncTasks', 'openProjectSession', 'syncProjects', 'onProjects', 'viewTarget'])
const SERVICE = Object.freeze({ view: 'fishballPageView', stream: 'fishballPageStream', topic: 'fishball-taskboard', list: 'SessionList', board: 'fishballTaskboardView' })
const HEALTH = Object.freeze({ live: 'live', stale: 'stale', closed: 'closed' })
const PROJECT_STATUS = Object.freeze({ active: 'active', starting: 'starting', failed: 'start-failed' })
const ACTIVITY_KEY = 'fishballLastMessageAt'
const DEFAULT_PROJECT = 'p_default'
const COPY = Object.freeze({
  en: Object.freeze({ list: 'Project sessions', main: 'Everything', starting: 'Starting', failed: 'Start failed', unavailable: 'Unavailable', empty: 'No Project sessions yet', yesterday: 'Yesterday', archived: 'Archived Projects', search: 'Search archived Projects', noArchived: 'No archived Projects found' }),
  zh: Object.freeze({ list: '项目会话', main: 'Everything', starting: '启动中', failed: '启动失败', unavailable: '不可用', empty: '暂无项目会话', yesterday: '昨天', archived: '已归档的项目', search: '搜索已归档的项目', noArchived: '没有找到已归档的项目' }),
})
const LANGS = Object.freeze(['en', 'zh'])

// ------------------------------------------------------------------------------------------------ fixtures
const MAIN = 'session-fbtest-sps-main'
const PREFIX = 'session-fishball-project-'
const sid = (key) => PREFIX + 'sps-' + key
const TASK = Object.freeze({ taskId: 't_fbtest_sps_a', sessionId: 'session-fbtest-sps-task-a' })
/** Activity markers for projectionsBySession: no entry for the session, an entry without the value. */
const NO_ENTRY = Symbol('no projection entry')
const NO_VALUE = Symbol('entry without the value')
/** The page's fixed "now": Sunday 20 December 2026, 15:30 local time. */
const NOW = new Date(2026, 11, 20, 15, 30, 0, 0).getTime()
const MINUTE = 60_000
const show = (v) => JSON.stringify(v, (_k, x) => (typeof x === 'symbol' ? String(x) : x))

/** One taskboard Project record as the stream frame carries it (requirement B). */
function project(key, name, overrides = {}) {
  return {
    id: 'p_sps_' + key, name, parent_project_id: null, project_path: name, icon: 'folder',
    projectSessionId: sid(key), projectSessionStatus: PROJECT_STATUS.active, archived: false, running: false,
    ...overrides,
  }
}
/** One taskboard frame. */
const frameOf = (projects) => ({ managerSessionId: MAIN, board: { tasks: [] }, projects, projectSessions: {} })

function store(initial) {
  let value = initial
  const listeners = new Set()
  return { getSnapshot: () => value, subscribe(fn) { listeners.add(fn); return () => listeners.delete(fn) }, set(next) { value = next; for (const fn of [...listeners]) fn() } }
}
function feed() {
  const snapshot = { revision: 1, entries: [], change: { kind: 'append', entries: [] }, hasMore: false }
  return { getSnapshot: () => snapshot, subscribe: () => () => {} }
}
/** DSH's sessions list snapshot: listed ids and the projection values by session (activity). */
function catalog(listed, activity) {
  const projectionsBySession = {}
  for (const [id, value] of Object.entries(activity)) {
    if (value === NO_ENTRY) continue
    projectionsBySession[id] = { asOfSeq: 1, values: value === NO_VALUE ? {} : { [ACTIVITY_KEY]: value }, meta: {} }
  }
  return {
    ids: [...listed], phase: 'ready', projectionsBySession,
    byId: Object.fromEntries(listed.map((id) => [id, { id, displayTitle: id, running: false, blank: false, updatedAt: 0, retainedBy: {} }])),
  }
}
/**
 * The page's clock: it starts at now and runs on with real time (a frozen clock would stall the page's own timing);
 * a case lasts seconds, so every label boundary below stays minutes away. Every other construction is the real Date's.
 */
function fixedDate(now) {
  const offset = now - Date.now()
  const current = () => Date.now() + offset
  return class FixedDate extends Date {
    constructor(...args) { if (args.length === 0) super(current()); else super(...args) }
    static now() { return current() }
  }
}
const jsonResponse = (value, status = 200) => new Response(JSON.stringify(value), { status, headers: { 'content-type': 'application/json' } })
const never = () => new Promise(() => {})

/** Text nodes below a node, trimmed, non-empty. */
const texts = (node) => (typeof node === 'string' ? [node.trim()].filter(Boolean) : (node?.children ?? []).flatMap(texts))
const below = (node) => (node ? findAll([node], () => true) : [])
const truthy = (value) => value !== undefined && value !== null && value !== false
/** A row of the list: main's (or a rail) button, or a tree item, carrying the kind hook. */
const isRow = (n) => n.props?.[H.kind] !== undefined && (n.tag === 'button' || (n.tag === TREE_DOM.li && n.props.role === TREE_DOM.item))
/** A row a user cannot activate: a native disabled button or an aria-disabled tree item. */
const isDisabled = (row) => row.props.disabled === true || String(row.props[TREE_DOM.disabled]) === 'true'
/** The node a click on the row reaches: the row's own handler, else the first one inside it outside the triangle. */
function clickTarget(row) {
  if (typeof row.props.onClick === 'function') return row
  const twisties = below(row).filter((n) => n.props?.[TREE_DOM.twistie] !== undefined).flatMap(below)
  return below(row).find((n) => typeof n.props?.onClick === 'function' && !twisties.includes(n)) ?? row
}

/**
 * One Fishball page with the sidebar list mounted (owner props {wide, expandSidebar}). Options: lang, wide,
 * listed (session ids DSH lists), activity ({sessionId: epoch | null | NO_ENTRY | NO_VALUE}), openHandler
 * ((id, state) => ...; default: shows a listed id, throws for an unlisted one, as DSH does), session (the
 * /api/fishball/session answer), nav (more navPage options), now (the page clock).
 */
async function sessionsPage(c, { lang = 'en', wide = true, listed = [MAIN], activity = {}, openHandler, session, nav = {}, now = NOW } = {}) {
  const state = {
    opens: [], provided: new Map(), current: store({ key: null }), listed: [...listed], activity: { ...activity },
    refreshes: [], subs: [], expands: 0, boardOpens: [], rootOpens: [], bindings: new Map(), lastFrame: {}, health: HEALTH.live, React: null, openHandler: openHandler ?? null,
    /** DSH's Session status table (ctx.uiSession.sessionStatus): empty here. */
    status: store(new Map()),
  }
  state.list = store(catalog(state.listed, state.activity))
  const defaultOpen = (id, own) => {
    if (!own.list.getSnapshot().ids.includes(id)) throw new Error('unknown session')
    own.current.set({ key: id })
  }
  // As fishball-ui's real service: a member joining gets its topic's last frame at once and a non-live health.
  const stream = {
    subscribe(topic, member) {
      const sub = { topic, member, live: true }
      state.subs.push(sub)
      if (Object.hasOwn(state.lastFrame, topic)) member.frame(state.lastFrame[topic])
      if (state.health !== HEALTH.live) member.health?.(state.health)
      return () => { sub.live = false }
    },
  }
  const page = await navPage(c, {
    lang, ...nav,
    session: session ?? (() => jsonResponse({ sessionId: MAIN })),
    owner: { [SLOT.footer]: { wide }, [SLOT.workspaces]: { wide, expandSidebar() { state.expands += 1 } } },
    react(React) { state.React = React },
    prepare(pageArg, ctx) {
      pageArg.sandbox.Date = fixedDate(now)
      ctx.provide = (name, service) => {
        state.provided.set(name, service)
        return () => { if (state.provided.get(name) === service) state.provided.delete(name) }
      }
      ctx.sessions = {
        // One stable binding per session: a fresh snapshot on every read would re-render forever.
        list: state.list, binding: (id) => { if (!state.bindings.has(id)) state.bindings.set(id, { sessionId: id, eventSource: feed() }); return state.bindings.get(id) },
        refreshProjections(id) { state.refreshes.push(id); return Promise.resolve() },
        async archive() {}, async fork() {}, async create() {},
      }
      ctx.uiSession = { adapter: { current: state.current }, sessionStatus: { getSnapshot: state.status.getSnapshot, subscribe: state.status.subscribe, async mark() {} } }
      ctx.uiWorkspace = {
        openSession(id) { state.opens.push(id); return (state.openHandler ?? defaultOpen)(id, state) },
        async archiveSession() {}, async startSession() {}, async forkSession() {},
      }
      const services = { [SERVICE.stream]: stream, [SERVICE.board]: { openProject(target) { state.boardOpens.push({ ...target }) }, openRoot(target) { state.rootOpens.push({ ...target }) } } }
      ctx.get = (name) => (Object.hasOwn(services, name) ? services[name] : ctx[name])
      nav.prepare?.(pageArg, ctx, state)
    },
  })
  const liveSubs = () => state.subs.filter((s) => s.live && s.topic === SERVICE.topic)
  const tp = {
    page, state,
    view: () => state.provided.get(SERVICE.view),
    current: () => state.current.getSnapshot().key,
    settle: () => page.settle(),
    /** The page's list roots ([data-fishball-sessions]). */
    // page.nodes() composes a fresh tree on each call: compare node identities only within one snapshot (all).
    roots: (all = page.nodes()) => all.filter((n) => n.props?.[H.list] !== undefined),
    root(all = page.nodes()) { const found = tp.roots(all); assert.equal(found.length, 1, 'one Project sessions list is drawn: ' + found.length); return found[0] },
    /** Rows of the list in order. */
    rows: () => below(tp.root()).filter(isRow),
    keyOf: (row) => (row.props[H.kind] === KIND.main ? KIND.main : row.props[H.project]),
    order: () => tp.rows().map(tp.keyOf),
    row: (key) => tp.rows().find((r) => tp.keyOf(r) === key),
    mainRow: () => tp.row(KIND.main),
    projectRow: (p) => tp.row(p.id),
    timeOf(row) { const node = below(row).find((n) => n.props?.[H.time] !== undefined); return node ? textOf(node).trim() : undefined },
    currentKeys: () => tp.rows().filter((r) => String(r.props[H.current]) === 'true').map(tp.keyOf),
    statusNodes: (all = page.nodes()) => all.filter((n) => n.props?.[H.status] !== undefined),
    retry: (all = page.nodes()) => all.find((n) => n.tag === 'button' && n.props?.[H.nav] === NAV_WORD.retry),
    /** The archive toggle beside the heading, and the archived list's text box (undefined when not drawn). */
    archiveToggle: () => below(tp.root()).find((n) => n.tag === 'button' && n.props?.[H.pressed] !== undefined),
    search: () => below(tp.root()).find((n) => n.tag === 'input'),
    async type(value) { tp.search().props.onChange({ target: { value } }); await page.settle() },
    empty: () => page.nodes().filter((n) => n.props?.[H.empty] !== undefined),
    async deliver(frame) {
      const subs = liveSubs()
      assert.ok(subs.length > 0, 'the page subscribes fishballPageStream "' + SERVICE.topic + '" (no live member)')
      state.lastFrame[SERVICE.topic] = frame
      const was = state.health
      state.health = HEALTH.live
      // A frame makes the connection live again for its readers (the real service tells live unless refused).
      for (const s of subs) if (s.member.frame(frame) !== false && was !== HEALTH.live) s.member.health?.(HEALTH.live)
      await page.settle()
    },
    async health(word) { state.health = word; for (const s of liveSubs()) s.member.health?.(word); await page.settle() },
    /** A new message: the session's projection value changes in DSH's sessions list. */
    async setActivity(id, value) { state.activity[id] = value; state.list.set(catalog(state.listed, state.activity)); await page.settle() },
    async setListed(ids) { state.listed = [...ids]; state.list.set(catalog(state.listed, state.activity)); await page.settle() },
    async press(node) { assert.ok(node, 'nothing to press'); await page.press(isRow(node) ? clickTarget(node) : node); await page.settle() },
    async setWide(isWide) { await page.setOwner(SLOT.footer, { wide: isWide }) },
    /** The nodes one registration drew (nav-page.mjs keys each mounted root name:(id ?? mounts so far)). */
    drawnBy(name, predicate = () => true) {
      const at = page.log.registrations.filter((r) => r.name !== 'conversation.chat.node')
      return at.flatMap((r, i) => (r.name === name && predicate(r) ? below({ children: page.shim.treeOf(r.name + ':' + (r.id ?? i)) }) : []))
    },
  }
  return tp
}
/** Wait until the page opened main (its first lookup), with no page error. */
async function settled(tp, what = 'main shown') {
  const ok = await until(async () => { await tp.settle(); return tp.current() === MAIN }, 2000, 10)
  assert.ok(ok, 'timed out: ' + what + ' (current ' + show(tp.current()) + ')')
  await tp.settle()
  assert.deepEqual(tp.page.log.errors, [], 'page errors')
}
/** A ready page with the projects delivered. */
async function readyPage(c, projects, options = {}) {
  const listed = options.listed ?? [MAIN, TASK.sessionId, ...projects.map((p) => p.projectSessionId).filter((x) => typeof x === 'string' && x.trim() !== '')]
  const tp = await sessionsPage(c, { ...options, listed })
  await settled(tp)
  await tp.deliver(frameOf(projects))
  return tp
}
const viewTarget = (tp) => { const v = tp.view(); return typeof v?.viewTarget === 'function' ? v.viewTarget() : v?.viewTarget ?? null }

// ------------------------------------------------------------------------------------------------ B: slots and service
caseTest('SPS-SLOT-EP-01', 'registrations', 'the page registers its list as the sidebar.footer.action entry fishball-page.sessions (no priority), keeps its settings.launcher, registers only its Empty shadow (-1) in sidebar.workspaces (no -1.5 list occupant), and its fishballPageView has no SessionList member', async (c) => {
  const tp = await sessionsPage(c)
  await settled(tp)
  const regs = tp.page.log.registrations
  assert.deepEqual(regs.filter((r) => r.name === SLOT.footer).map((r) => ({ id: r.id, priority: r.priority })), [{ id: SLOT.listId, priority: undefined }], 'one footer action entry')
  assert.ok(regs.some((r) => r.name === SLOT.launcher), 'the Settings launcher is registered')
  const priorities = regs.filter((r) => r.name === SLOT.workspaces).map((r) => r.priority)
  assert.deepEqual(priorities, [SLOT.shadowPriority], 'sidebar.workspaces holds only the Empty shadow: ' + show(priorities))
  assert.ok(!priorities.includes(SLOT.retiredListPriority), 'the retired -1.5 list occupant')
  const view = tp.view()
  assert.ok(view, 'fishballPageView is provided')
  assert.equal(SERVICE.list in view, false, 'fishballPageView still exposes SessionList')
  for (const name of VIEW_MEMBERS) assert.ok(name in view, 'fishballPageView keeps ' + name)
  const all = tp.page.nodes()
  const inList = below(tp.root(all))
  const outside = all.filter((n) => n.tag === 'button' && n.props?.[H.nav] === NAV_WORD.fishball && !inList.includes(n))
  assert.deepEqual(outside.map((n) => n.props[H.label] ?? textOf(n)), [], 'a Fishball button outside the list')
})

for (const [label, wide, word] of [['wide', true, VIEW.list], ['rail', false, VIEW.rail]]) {
  caseTest('SPS-SLOT-EP-02', label, label + ': the list root [data-fishball-sessions=' + word + '] is drawn by the sidebar.footer.action entry fishball-page.sessions (owner props {wide:' + wide + '}); nothing the page put in sidebar.workspaces draws a list, row or button', async (c) => {
    const tp = await readyPage(c, [project('a', 'Alpha')], { wide })
    const fromFooter = tp.drawnBy(SLOT.footer, (r) => r.id === SLOT.listId)
    const roots = fromFooter.filter((n) => n.props?.[H.list] !== undefined)
    assert.deepEqual(roots.map((n) => n.props[H.list]), [word], 'the footer entry draws the list')
    assert.deepEqual(below(roots[0]).filter(isRow).map(tp.keyOf), [KIND.main, 'p_sps_a'], 'its rows')
    const fromWorkspaces = tp.drawnBy(SLOT.workspaces)
    assert.deepEqual(fromWorkspaces.filter((n) => n.props?.[H.list] !== undefined || n.props?.[H.kind] !== undefined || n.tag === 'button').map((n) => n.tag), [], 'sidebar.workspaces draws a list part')
    assert.equal(tp.roots().length, 1, 'one list in the whole page')
  })
}

for (const lang of LANGS) {
  caseTest('SPS-ROOT-EP-01', 'wide ' + lang, '(' + lang + ') wide: one root [data-fishball-sessions="list"] labelled ' + show(COPY[lang].list) + ' with the caption text', async (c) => {
    const tp = await readyPage(c, [project('a', 'Alpha')], { lang })
    const root = tp.root()
    assert.equal(root.props[H.list], VIEW.list)
    assert.equal(root.props[H.label], COPY[lang].list, 'aria-label')
    assert.ok(textOf(root).includes(COPY[lang].list), 'caption text: ' + show(texts(root)))
  })
  caseTest('SPS-ROOT-EP-01', 'rail ' + lang, '(' + lang + ') rail (wide false): one root [data-fishball-sessions="rail"] labelled ' + show(COPY[lang].list), async (c) => {
    const tp = await readyPage(c, [project('a', 'Alpha')], { lang, wide: false })
    const root = tp.root()
    assert.equal(root.props[H.list], VIEW.rail)
    assert.equal(root.props[H.label], COPY[lang].list, 'aria-label')
  })
}

// ------------------------------------------------------------------------------------------------ B: main row
for (const lang of LANGS) {
  caseTest('SPS-MAIN-EP-01', lang, '(' + lang + ') the main row is the first row, exactly once, labelled ' + show(COPY[lang].main) + ', a button with kind main, data-fishball-nav="fishball" and data-fishball-session=<main id>, even when every Project is newer', async (c) => {
    const newer = [project('a', 'Alpha'), project('b', 'Beta')]
    const tp = await readyPage(c, newer, { lang, activity: { [MAIN]: NOW - 300 * MINUTE, [sid('a')]: NOW - MINUTE, [sid('b')]: NOW - 2 * MINUTE } })
    const rows = tp.rows()
    const mains = rows.filter((r) => r.props[H.kind] === KIND.main)
    assert.equal(mains.length, 1, 'one main row')
    assert.equal(rows[0], mains[0], 'main is first: ' + show(tp.order()))
    assert.equal(mains[0].tag, 'button')
    assert.equal(mains[0].props[H.nav], NAV_WORD.fishball)
    assert.equal(mains[0].props[H.session], MAIN)
    assert.ok(textOf(mains[0]).includes(COPY[lang].main), 'main label: ' + show(texts(mains[0])))
    assert.deepEqual(tp.order(), [KIND.main, 'p_sps_a', 'p_sps_b'])
  })
}

caseTest('SPS-MAIN-UC-01', 'return to main', 'pressing the main row while a Project session is shown opens main (uiWorkspace.openSession(main)) and marks it current; pressing it while main is shown opens nothing', async (c) => {
  const a = project('a', 'Alpha')
  const tp = await readyPage(c, [a])
  await tp.press(tp.projectRow(a))
  assert.equal(tp.current(), a.projectSessionId, 'precondition: Alpha shown')
  await tp.press(tp.mainRow())
  assert.equal(tp.state.opens.at(-1), MAIN, 'openSession(main)')
  assert.equal(tp.current(), MAIN, 'main shown')
  assert.deepEqual(tp.currentKeys(), [KIND.main])
  const opens = tp.state.opens.length
  await tp.press(tp.mainRow())
  assert.equal(tp.state.opens.length, opens, 'pressing main while main is shown opened a session')
  assert.equal(tp.current(), MAIN)
})

caseTest('SPS-MAIN-UC-02', 'main\'s board to its top', 'pressing the main row, from a Project session and with main shown, asks the board service each time to put main\'s board back at its top (openRoot {sessionId: <main id>}); opening a Project does not', async (c) => {
  const a = project('a', 'Alpha')
  const tp = await readyPage(c, [a])
  await tp.press(tp.projectRow(a))
  assert.deepEqual(tp.state.rootOpens, [], 'a Project opened')
  await tp.press(tp.mainRow())
  assert.equal(tp.current(), MAIN, 'main shown')
  assert.deepEqual(tp.state.rootOpens, [{ sessionId: MAIN }], 'from Alpha')
  await tp.press(tp.mainRow())
  assert.deepEqual(tp.state.rootOpens, [{ sessionId: MAIN }, { sessionId: MAIN }], 'with main shown')
  assert.deepEqual([tp.state.boardOpens, tp.page.log.errors], [[], []])
})

/** Main-row status decision table: how the page starts -> the status word and whether Retry follows. */
const STATUS_ROWS = Object.freeze([
  Object.freeze({ row: 'first lookup pending', word: 'starting', retry: false, options: { session: () => never() } }),
  Object.freeze({ row: 'lookup refused (503)', word: 'unavailable', retry: true, options: { session: () => jsonResponse({ code: 'MANAGER_UNAVAILABLE' }, 503) } }),
  Object.freeze({ row: 'main cannot be opened', word: 'unavailable', retry: true, options: { openHandler: () => { throw new Error('unknown session') } } }),
  Object.freeze({ row: 'shortcut protection failed', word: 'failed', retry: true, options: { nav: { failEdits: true } } }),
  Object.freeze({ row: 'shortcut protection pending', word: 'pending', retry: true, options: { nav: { holdConfig: true } } }),
])
for (const { row, word, retry, options } of STATUS_ROWS) {
  caseTest('SPS-MAIN-DT-01', row, row + ' -> one [data-fishball-nav-status=' + word + '] role=status inside the Project sessions list' + (retry ? ', then a Retry button inside it' : ', no Retry'), async (c) => {
    const tp = await sessionsPage(c, options)
    const shown = await until(async () => { await tp.settle(); return tp.statusNodes().some((n) => n.props[H.status] === word) }, 2000, 10)
    assert.ok(shown, 'status ' + word + ' shown: ' + show(tp.statusNodes().map((n) => n.props[H.status])))
    const all = tp.page.nodes()
    const statuses = tp.statusNodes(all)
    assert.equal(statuses.length, 1, 'one status element')
    assert.equal(statuses[0].props.role, 'status')
    const inList = below(tp.root(all))
    assert.ok(inList.includes(statuses[0]), 'the status is drawn in the Project sessions list (the main row area)')
    assert.ok(tp.mainRow(), 'the main row is drawn')
    assert.equal(tp.order()[0], KIND.main, 'main stays first')
    if (retry) {
      assert.ok(tp.retry(all), 'a Retry button')
      assert.ok(inList.includes(tp.retry(all)), 'Retry is in the list')
    } else assert.equal(tp.retry(), undefined, 'no Retry while starting')
    if (word === 'starting') assert.equal(tp.mainRow().props[H.session], undefined, 'no main id before the lookup answers')
    assert.deepEqual(tp.page.log.errors, [])
  })
}
caseTest('SPS-MAIN-DT-01', 'healthy', 'protected and healthy: no status element and no Retry', async (c) => {
  const tp = await readyPage(c, [project('a', 'Alpha')])
  assert.deepEqual(tp.statusNodes().map((n) => n.props[H.status]), [])
  assert.equal(tp.retry(), undefined)
})

caseTest('SPS-MAIN-ST-01', 'unavailable -> Retry -> healthy', 'a refused first lookup shows unavailable with Retry in the list; Retry looks the session up again; once it answers, main opens and the status and Retry go', async (c) => {
  let fail = true
  const tp = await sessionsPage(c, { session: () => (fail ? jsonResponse({ code: 'MANAGER_UNAVAILABLE' }, 503) : jsonResponse({ sessionId: MAIN })) })
  const shown = await until(async () => { await tp.settle(); return tp.statusNodes().some((n) => n.props[H.status] === 'unavailable') }, 2000, 10)
  assert.ok(shown, 'precondition: unavailable')
  fail = false
  const before = tp.page.log.sessionRequests.length
  await tp.press(tp.retry())
  const back = await until(async () => { await tp.settle(); return tp.current() === MAIN }, 2000, 10)
  assert.ok(tp.page.log.sessionRequests.length > before, 'Retry looked the session up again')
  assert.ok(back, 'main opened after Retry')
  assert.deepEqual(tp.statusNodes().map((n) => n.props[H.status]), [], 'status gone')
  assert.equal(tp.retry(), undefined, 'Retry gone')
  assert.equal(tp.mainRow().props[H.session], MAIN)
})

caseTest('SPS-MAIN-ST-02', 'starting -> known', 'while the first lookup is pending the main row has no session id and the status is starting; when it answers the main row carries data-fishball-session=<main id> and no status', async (c) => {
  let answer
  const tp = await sessionsPage(c, { session: () => new Promise((resolve) => { answer = resolve }) })
  await until(async () => { await tp.settle(); return typeof answer === 'function' }, 2000, 10)
  assert.equal(tp.mainRow()?.props[H.session], undefined)
  assert.deepEqual(tp.statusNodes().map((n) => n.props[H.status]), ['starting'])
  answer(jsonResponse({ sessionId: MAIN }))
  await settled(tp)
  assert.equal(tp.mainRow().props[H.session], MAIN)
  assert.deepEqual(tp.statusNodes(), [])
})

// ------------------------------------------------------------------------------------------------ B: which Projects
caseTest('SPS-ELIG-DT-01', 'decision table', 'rows: Default never, archived never, every other Project (changed by the owner, 2026-12-24): active (running or idle) with its session; session id null / empty / blank or another status as an ordinary row without a session, state word, time or light; starting and start-failed too; a child nests under its parent (the tree requirement, 2026-12-21: its recent message keeps the branch open and lifts it); rows without times keep the frame order', async (c) => {
  const parent = project('idle', 'Idle')
  const projects = [
    project('default', 'Default', { id: DEFAULT_PROJECT }),
    project('archived', 'Archived', { archived: true }),
    project('nullsid', 'NullSid', { projectSessionId: null }),
    project('emptysid', 'EmptySid', { projectSessionId: '' }),
    project('blanksid', 'BlankSid', { projectSessionId: '   ' }),
    project('running', 'Running', { running: true }),
    parent,
    project('starting', 'Starting one', { projectSessionStatus: PROJECT_STATUS.starting }),
    project('failed', 'Failed one', { projectSessionStatus: PROJECT_STATUS.failed }),
    project('nullstatus', 'NullStatus', { projectSessionStatus: null }),
    project('stopped', 'Stopped', { projectSessionStatus: 'stopped' }),
    project('upper', 'Upper', { projectSessionStatus: 'ACTIVE' }),
    project('nostatus', 'NoStatus', { projectSessionStatus: undefined }),
    project('child', 'Child', { parent_project_id: parent.id, project_path: 'Idle/Child' }),
    project('archstart', 'ArchivedStarting', { archived: true, projectSessionStatus: PROJECT_STATUS.starting }),
  ]
  const tp = await readyPage(c, projects, { activity: { [sid('child')]: NOW - 10 * MINUTE } })
  const without = ['nullsid', 'emptysid', 'blanksid', 'nullstatus', 'stopped', 'upper', 'nostatus']
  assert.deepEqual(tp.order(), [KIND.main, ...['idle', 'child', 'nullsid', 'emptysid', 'blanksid', 'running', 'starting', 'failed', 'nullstatus', 'stopped', 'upper', 'nostatus'].map((key) => 'p_sps_' + key)])
  for (const key of without) {
    const row = tp.row('p_sps_' + key)
    assert.deepEqual([row.props[H.kind], row.props[H.session], row.props[H.state], row.props[H.signal], tp.timeOf(row)], [KIND.project, undefined, undefined, undefined, undefined], key)
    assert.equal(row.props[H.label], rowLabel(projects.find((p) => p.id === tp.keyOf(row)).project_path), key + ' says its name alone')
    assert.ok(!isDisabled(row), key + ' is clickable')
  }
  for (const key of ['running', 'idle', 'child']) {
    const row = tp.row('p_sps_' + key)
    assert.equal(row.props[H.kind], KIND.project, key + ' kind')
    assert.equal(row.props[H.session], sid(key), key + ' session')
    assert.ok(!isDisabled(row), key + ' is clickable')
    assert.equal(row.props[H.state], undefined, key + ' carries no state')
  }
  assert.equal(tp.rows().filter((r) => r.props[H.session] === TASK.sessionId).length, 0, 'no task session row')
})

for (const lang of LANGS) {
  caseTest('SPS-ELIG-DT-02', lang, '(' + lang + ') starting and start-failed rows carry their state and read ' + show(COPY[lang].starting) + ' / ' + show(COPY[lang].failed) + ', and are not disabled (changed by the owner, 2026-12-24)', async (c) => {
    const s = project('starting', 'Booting', { projectSessionStatus: PROJECT_STATUS.starting })
    const f = project('failed', 'Broken', { projectSessionStatus: PROJECT_STATUS.failed })
    const tp = await readyPage(c, [s, f], { lang })
    const starting = tp.projectRow(s)
    const failed = tp.projectRow(f)
    assert.ok(!isDisabled(starting) && !isDisabled(failed), 'not disabled')
    assert.equal(starting.props[H.state], STATE.starting)
    assert.ok(textOf(starting).includes(COPY[lang].starting), 'starting text: ' + show(texts(starting)))
    assert.equal(failed.props[H.state], STATE.startFailed)
    assert.ok(textOf(failed).includes(COPY[lang].failed), 'start-failed text: ' + show(texts(failed)))
    assert.equal(starting.props[H.label], rowLabel(s.project_path, { state: COPY[lang].starting }), 'starting aria-label')
    assert.equal(failed.props[H.label], rowLabel(f.project_path, { state: COPY[lang].failed }), 'start-failed aria-label')
  })
}

/** A Project whose session DSH cannot show -> its page. */
const PAGE_ROWS = Object.freeze([
  ['never had a session', { projectSessionId: null, projectSessionStatus: null }],
  ['is starting', { projectSessionStatus: PROJECT_STATUS.starting }],
  ['failed to start', { projectSessionStatus: PROJECT_STATUS.failed }],
])
for (const [label, wide] of [['wide', true], ['rail', false]]) {
  caseTest('SPS-PAGE-DT-01', label, label + ': pressing a Project that never had a session, is starting or failed to start asks the board service to open it on main ({sessionId: <main id>, projectId}) once and shows main; its session is not opened, and the sidebar stays as wide as it was', async (c) => {
    const shown = project('a', 'Alpha')
    for (const [what, fields] of PAGE_ROWS) {
      const p = project('p', 'Paper', fields)
      const tp = await readyPage(c, [shown, p], { wide })
      await tp.press(tp.projectRow(shown))
      const before = tp.state.opens.length
      await tp.press(tp.projectRow(p))
      assert.deepEqual(tp.state.boardOpens, [{ sessionId: MAIN, projectId: p.id }], what)
      assert.deepEqual(tp.state.opens.slice(before), [MAIN], what + ': sessions opened by the press')
      assert.deepEqual(tp.currentKeys(), [KIND.main], what + ': main shown')
      assert.deepEqual([tp.state.expands, tp.page.log.toggles], [0, 0], what + ': the sidebar was widened')
      assert.deepEqual(tp.page.log.errors, [], what)
    }
  })
}

// Closing a panel makes DSH show the session behind it again; the board drops a request made before that.
caseTest('SPS-PAGE-ST-01', 'a DSH panel over another Project', 'with a DSH global panel open over another Project\'s session, pressing a Project that is archived, never had a session, is starting or failed to start asks the board service for its page once, only after the panel is closed; main ends on screen', async (c) => {
  const shown = project('a', 'Alpha')
  for (const [what, fields] of [['is archived', { archived: true }], ...PAGE_ROWS]) {
    const p = project('p', 'Paper', fields)
    const panelsAtAsk = []
    let layout
    const tp = await readyPage(c, [shown, p], { nav: { prepare(_page, ctx) {
      layout = ctx.layout
      const board = ctx.get(SERVICE.board)
      const { openProject } = board
      board.openProject = (target) => { panelsAtAsk.push(layout.panelInfo.getSnapshot().activePanelId); return openProject(target) }
    } } })
    await tp.press(tp.projectRow(shown))
    layout.selectPanel(SIDEBAR.pluginsPanel)
    await tp.settle()
    assert.deepEqual([tp.current(), layout.panelInfo.getSnapshot().activePanelId], [shown.projectSessionId, SIDEBAR.pluginsPanel], what + ': precondition: the panel over Alpha')
    if (p.archived) await tp.press(tp.archiveToggle())
    await tp.press(tp.projectRow(p))
    assert.deepEqual(tp.state.boardOpens, [{ sessionId: MAIN, projectId: p.id }], what)
    assert.deepEqual(panelsAtAsk, [null], what + ': the panel open when the board was asked')
    assert.deepEqual([tp.current(), layout.panelInfo.getSnapshot().activePanelId], [MAIN, null], what + ': main on screen')
    assert.deepEqual(tp.page.log.errors, [], what)
  }
})

caseTest('SPS-ATTR-EP-01', 'project row attributes', 'a project row is a tree item (li[role=treeitem] inside ul[role=tree]) with kind project, data-fishball-session=<projectSessionId>, data-fishball-project=<projectId>, the bare Project name as text and the full project_path as aria-label, no title (changed for the tree, 2026-12-21: no longer a <button>; for the status lights, 2026-12-23: aria-label instead of title)', async (c) => {
  const parent = project('handbook', 'Handbook')
  const p = project('docs', 'Docs', { parent_project_id: parent.id, project_path: 'Handbook/Docs' })
  const tp = await readyPage(c, [parent, p], { activity: { [sid('docs')]: NOW - MINUTE } })
  const row = tp.projectRow(p)
  assert.ok(row, 'the child row is shown (its branch is active)')
  assert.equal(row.tag, TREE_DOM.li)
  assert.equal(row.props.role, TREE_DOM.item)
  // One snapshot: page.nodes() composes fresh nodes on each call.
  const tree = below(tp.root(tp.page.nodes())).find((n) => n.tag === TREE_DOM.ul && n.props.role === TREE_DOM.tree)
  assert.ok(tree && below(tree).some((n) => isRow(n) && n.props[H.project] === p.id), 'the row is inside ul[role=tree]')
  assert.equal(row.props[H.kind], KIND.project)
  assert.equal(row.props[H.session], p.projectSessionId)
  assert.equal(row.props[H.project], p.id)
  assert.equal(row.props[H.label], rowLabel(p.project_path, { time: tp.timeOf(row) }), 'aria-label is the full path and the time')
  assert.equal(row.props[H.title], undefined, 'no title')
  assert.ok(textOf(row).includes('Docs'), 'name shown: ' + show(texts(row)))
  assert.ok(!textOf(row).includes('Handbook/Docs'), 'the name is not prefixed with its path')
})

// ------------------------------------------------------------------------------------------------ B: order and activity
caseTest('SPS-ORDER-DT-01', 'times', 'main first; then newest activity first; rows without a time after every timed row; equal times and the no-time group keep the frame order', async (c) => {
  const ps = ['a', 'b', 'c', 'd', 'e', 'f', 'g'].map((k) => project(k, 'Name ' + k))
  const activity = {
    [sid('a')]: NO_ENTRY, [sid('b')]: NOW - 100 * MINUTE, [sid('c')]: NOW - 10 * MINUTE, [sid('d')]: NOW - 10 * MINUTE,
    [sid('e')]: null, [sid('f')]: NOW - 50 * MINUTE, [sid('g')]: NO_VALUE, [MAIN]: NOW - MINUTE,
  }
  const tp = await readyPage(c, ps, { activity })
  assert.deepEqual(tp.order(), [KIND.main, 'p_sps_c', 'p_sps_d', 'p_sps_f', 'p_sps_b', 'p_sps_a', 'p_sps_e', 'p_sps_g'])
})

caseTest('SPS-ORDER-ST-01', 'live reorder, clicks never reorder', 'a new message (the projection value changes) moves that row up live; opening rows and returning to main never reorders or pins; a row that gains its first time joins the timed rows', async (c) => {
  const ps = ['a', 'b', 'c'].map((k) => project(k, 'Name ' + k))
  const tp = await readyPage(c, ps, { activity: { [sid('a')]: NOW - 30 * MINUTE, [sid('b')]: NOW - 20 * MINUTE, [sid('c')]: NO_ENTRY } })
  assert.deepEqual(tp.order(), [KIND.main, 'p_sps_b', 'p_sps_a', 'p_sps_c'], 'initial')
  await tp.setActivity(sid('a'), NOW - 5 * MINUTE)
  assert.deepEqual(tp.order(), [KIND.main, 'p_sps_a', 'p_sps_b', 'p_sps_c'], 'A got a new message')
  await tp.press(tp.row('p_sps_b'))
  assert.equal(tp.current(), sid('b'), 'precondition: B shown')
  assert.deepEqual(tp.order(), [KIND.main, 'p_sps_a', 'p_sps_b', 'p_sps_c'], 'opening B did not reorder')
  await tp.press(tp.row('p_sps_c'))
  assert.deepEqual(tp.order(), [KIND.main, 'p_sps_a', 'p_sps_b', 'p_sps_c'], 'opening C (no time) did not pin it')
  await tp.press(tp.mainRow())
  assert.deepEqual(tp.order(), [KIND.main, 'p_sps_a', 'p_sps_b', 'p_sps_c'], 'returning to main did not reorder')
  await tp.setActivity(sid('c'), NOW - 10 * MINUTE)
  assert.deepEqual(tp.order(), [KIND.main, 'p_sps_a', 'p_sps_c', 'p_sps_b'], 'C got its first time')
})

// A null value is the projection's own answer ("no message yet"), not an absent one: no refresh is required for it.
caseTest('SPS-ACT-EP-01', 'refresh absent values', 'for every shown session whose fishballLastMessageAt is absent (no projection entry, an entry without the value) the page calls ctx.sessions.refreshProjections(sessionId); main included', async (c) => {
  const ps = [project('noentry', 'NoEntry'), project('novalue', 'NoValue'), project('nullvalue', 'NullValue'), project('known', 'Known')]
  const tp = await readyPage(c, ps, { activity: { [sid('noentry')]: NO_ENTRY, [sid('novalue')]: NO_VALUE, [sid('nullvalue')]: null, [sid('known')]: NOW - MINUTE } })
  await until(async () => { await tp.settle(); return tp.state.refreshes.length >= 3 }, 1000, 10)
  for (const key of ['noentry', 'novalue']) assert.ok(tp.state.refreshes.includes(sid(key)), key + ' refreshed: ' + show(tp.state.refreshes))
  assert.ok(tp.state.refreshes.includes(MAIN), 'main (shown, no value) refreshed: ' + show(tp.state.refreshes))
})

// ------------------------------------------------------------------------------------------------ B: time labels
const pad = (n) => String(n).padStart(2, '0')
const clockOf = (d) => pad(d.getHours()) + ':' + pad(d.getMinutes())
const fmt = (lang, options) => (d) => new Intl.DateTimeFormat(lang, options).format(d)
/** The expected label of each kind (the requirement's rule), per language. */
const LABEL = Object.freeze({
  clock: () => clockOf,
  yesterday: (lang) => () => COPY[lang].yesterday,
  weekday: (lang) => fmt(lang, { weekday: 'short' }),
  monthDay: (lang) => fmt(lang, { month: 'numeric', day: 'numeric' }),
  date: (lang) => fmt(lang, { year: 'numeric', month: 'numeric', day: 'numeric' }),
})
/** [row, local time, expected label kind] around now = Sunday 2026-12-20 15:30. */
const TIME_ROWS = Object.freeze([
  ['now', new Date(2026, 11, 20, 15, 30), 'clock'],
  ['today 09:05', new Date(2026, 11, 20, 9, 5), 'clock'],
  ['today 00:00', new Date(2026, 11, 20, 0, 0), 'clock'],
  ['yesterday 23:59:59', new Date(2026, 11, 19, 23, 59, 59), 'yesterday'],
  ['yesterday 00:00', new Date(2026, 11, 19, 0, 0), 'yesterday'],
  ['2 days 23:59', new Date(2026, 11, 18, 23, 59), 'weekday'],
  ['6 days 00:00', new Date(2026, 11, 14, 0, 0), 'weekday'],
  ['7 days 23:59', new Date(2026, 11, 13, 23, 59), 'monthDay'],
  ['1 January', new Date(2026, 0, 1, 0, 0), 'monthDay'],
  ['previous year 31 December 23:59', new Date(2025, 11, 31, 23, 59), 'date'],
])
async function assertTimeLabels(c, lang, rows, now) {
  const ps = rows.map((_r, i) => project('t' + i, 'Timed ' + i))
  const activity = Object.fromEntries(rows.map(([, d], i) => [sid('t' + i), d.getTime()]))
  const tp = await readyPage(c, ps, { lang, now, activity: { ...activity, [MAIN]: NO_ENTRY } })
  const seen = rows.map(([row, d, kind], i) => ({ row, label: tp.timeOf(tp.projectRow(ps[i])), name: tp.projectRow(ps[i]).props[H.label], expected: LABEL[kind](lang)(d) }))
  assert.deepEqual(seen.map((s) => [s.row, s.label]), seen.map((s) => [s.row, s.expected]))
  assert.deepEqual(seen.map((s) => [s.row, s.name]), seen.map((s, i) => [s.row, rowLabel(ps[i].project_path, { time: s.expected })]), 'the accessible name says the same time after the path')
  assert.equal(tp.timeOf(tp.mainRow()), undefined, 'main without a time has no time label')
}
for (const lang of LANGS) {
  caseTest('SPS-TIME-BVA-01', lang, '(' + lang + ') time labels at the day boundaries: today -> HH:mm, previous day -> ' + show(COPY[lang].yesterday) + ', 2..6 days -> short weekday, older this year -> month/day, another year -> year/month/day', async (c) => {
    await assertTimeLabels(c, lang, TIME_ROWS, NOW)
  })
  caseTest('SPS-TIME-BVA-02', lang, '(' + lang + ') over a year change (now 2027-01-03 10:00): 08:00 today, 2 January yesterday, 29 December (5 days) a weekday, 27 December (7 days) year/month/day', async (c) => {
    await assertTimeLabels(c, lang, [
      ['today 08:00', new Date(2027, 0, 3, 8, 0), 'clock'],
      ['yesterday', new Date(2027, 0, 2, 12, 0), 'yesterday'],
      ['5 days, last year', new Date(2026, 11, 29, 12, 0), 'weekday'],
      ['7 days, last year', new Date(2026, 11, 27, 12, 0), 'date'],
    ], new Date(2027, 0, 3, 10, 0).getTime())
  })
}
caseTest('SPS-TIME-EP-01', 'no time, main time', 'a row without a time has no [data-fishball-session-time]; main shows its own time label when its value is known', async (c) => {
  const ps = [project('none', 'None')]
  const tp = await readyPage(c, ps, { activity: { [sid('none')]: null, [MAIN]: new Date(2026, 11, 20, 14, 7).getTime() } })
  assert.equal(tp.timeOf(tp.projectRow(ps[0])), undefined)
  assert.equal(tp.timeOf(tp.mainRow()), '14:07')
  assert.equal(tp.mainRow().props[H.label], rowLabel(COPY.en.main, { time: '14:07' }), 'main\u2019s accessible name')
  assert.equal(tp.projectRow(ps[0]).props[H.label], rowLabel(ps[0].project_path), 'no time in the name without one')
})

// ------------------------------------------------------------------------------------------------ B: current row
caseTest('SPS-CURRENT-ST-01', 'main -> project -> task -> main', 'aria-current="true" marks main while main is shown, the project row while its approved Project session is shown, no row in a task view, and main again after returning', async (c) => {
  const a = project('a', 'Alpha')
  const b = project('b', 'Beta')
  const tp = await readyPage(c, [a, b])
  assert.deepEqual(tp.currentKeys(), [KIND.main], 'main shown')
  await tp.press(tp.projectRow(a))
  assert.equal(tp.current(), a.projectSessionId)
  assert.deepEqual(tp.currentKeys(), [a.id], 'Alpha shown')
  await tp.press(tp.projectRow(b))
  assert.deepEqual(tp.currentKeys(), [b.id], 'Beta shown')
  assert.equal(await tp.view().openTask(TASK), true, 'precondition: task view opens')
  await tp.settle()
  assert.equal(tp.current(), TASK.sessionId)
  assert.deepEqual(tp.currentKeys(), [], 'a task view marks no row')
  await tp.press(tp.mainRow())
  assert.deepEqual(tp.currentKeys(), [KIND.main], 'back on main')
})

// ------------------------------------------------------------------------------------------------ B: opening
caseTest('SPS-OPEN-UC-01', 'open an active row', 'pressing an active row opens exactly its projectSessionId through the page\'s openProjectSession: the approved target holds {projectId, sessionId, name, icon} of the record', async (c) => {
  const a = project('a', 'Alpha', { icon: 'rocket' })
  const tp = await readyPage(c, [project('b', 'Beta'), a])
  const before = tp.state.opens.length
  await tp.press(tp.projectRow(a))
  assert.deepEqual(tp.state.opens.slice(before), [a.projectSessionId], 'one openSession with the row\'s session id')
  assert.equal(tp.current(), a.projectSessionId)
  const target = viewTarget(tp)
  assert.equal(target?.projectId, a.id)
  assert.equal(target?.sessionId, a.projectSessionId)
  assert.equal(target?.name, a.name)
  assert.equal(target?.icon, a.icon)
})

const FAILURES = Object.freeze([
  ['throws', (id, own) => { if (id === sid('b')) throw new Error('fbtest: openSession threw'); own.current.set({ key: id }) }],
  ['rejects', (id, own) => { if (id === sid('b')) return Promise.reject(new Error('fbtest: openSession rejected')); own.current.set({ key: id }) }],
  ['resolves without showing it', (id, own) => { if (id === sid('b')) return Promise.resolve(); own.current.set({ key: id }) }],
  ['session not listed', null],
])
for (const lang of LANGS) {
  for (const [row, handler] of FAILURES) {
    caseTest('SPS-OPEN-DT-01', row + ' ' + lang, '(' + lang + ') an open that ' + row + ' keeps the current view (main, then a shown Project), marks that row data-fishball-session-state="unavailable" reading ' + show(COPY[lang].unavailable) + ' and still clickable; a later successful open clears the mark', async (c) => {
      const a = project('a', 'Alpha')
      const b = project('b', 'Beta')
      const listed = handler ? undefined : [MAIN, TASK.sessionId, a.projectSessionId]
      let failing = true
      const tp = await readyPage(c, [a, b], { lang, listed, openHandler: (id, own) => {
        if (failing && handler) return handler(id, own)
        if (!own.list.getSnapshot().ids.includes(id)) throw new Error('unknown session')
        own.current.set({ key: id })
      } })
      await tp.press(tp.projectRow(b))
      assert.equal(tp.current(), MAIN, 'main stays shown')
      assert.deepEqual(tp.currentKeys(), [KIND.main], 'main stays current')
      let mark = tp.projectRow(b)
      assert.equal(mark.props[H.state], STATE.unavailable, 'Beta marked unavailable')
      assert.ok(textOf(mark).includes(COPY[lang].unavailable), 'Unavailable text: ' + show(texts(mark)))
      assert.equal(mark.props[H.label], rowLabel(b.project_path, { state: COPY[lang].unavailable }), 'aria-label')
      assert.ok(!isDisabled(mark), 'still clickable')
      assert.equal(tp.projectRow(a).props[H.state], undefined, 'Alpha not marked')
      // From a shown Project: the failure keeps that Project shown and current.
      await tp.press(tp.projectRow(a))
      assert.equal(tp.current(), a.projectSessionId, 'precondition: Alpha shown')
      await tp.press(tp.projectRow(b))
      assert.equal(tp.current(), a.projectSessionId, 'Alpha stays shown')
      assert.deepEqual(tp.currentKeys(), [a.id], 'Alpha stays current')
      assert.equal(tp.projectRow(b).props[H.state], STATE.unavailable, 'Beta still marked')
      // The next try succeeds: the mark clears.
      failing = false
      if (!handler) await tp.setListed([MAIN, TASK.sessionId, a.projectSessionId, b.projectSessionId])
      await tp.press(tp.projectRow(b))
      assert.equal(tp.current(), b.projectSessionId, 'Beta opens on another try')
      mark = tp.projectRow(b)
      assert.notEqual(mark.props[H.state], STATE.unavailable, 'mark cleared')
      assert.ok(!textOf(mark).includes(COPY[lang].unavailable), 'Unavailable text gone')
      assert.deepEqual(tp.currentKeys(), [b.id])
      assert.deepEqual(tp.page.log.errors, [])
    })
  }
}

// ------------------------------------------------------------------------------------------------ archived Projects (owner, 2026-12-24)
/** Board order: an archived Project beside active ones, one under an active parent, one under an archived parent. */
const ARCHIVE = Object.freeze([
  project('a', 'Alpha'),
  project('a1', 'Beta Notes', { parent_project_id: 'p_sps_a', project_path: 'Alpha/Beta Notes', archived: true }),
  project('b', 'Gamma', { archived: true }),
  project('b1', 'Old notes', { parent_project_id: 'p_sps_b', project_path: 'Gamma/Old notes', archived: true }),
  project('c', 'Delta'),
])
const ACTIVE_ROWS = Object.freeze([KIND.main, 'p_sps_a', 'p_sps_c'])
const ARCHIVED_ROWS = Object.freeze([KIND.main, 'p_sps_a1', 'p_sps_b', 'p_sps_b1'])
for (const lang of LANGS) {
  caseTest('SPS-ARCHIVE-ST-01', lang, '(' + lang + ') the archive toggle ' + show(COPY[lang].archived) + ' is off with the active tree; pressed, it is on and the archived Projects of every level take the tree\'s place in board order after main; ' + show(COPY[lang].search) + ' filters them by name in any case, with ' + show(COPY[lang].noArchived) + ' for no match; pressed again, the active tree is back', async (c) => {
    // The last archived Project is the newest: the archived list keeps board order all the same.
    const tp = await readyPage(c, ARCHIVE, { lang, activity: { [sid('b1')]: NOW - MINUTE } })
    const toggle = () => [tp.archiveToggle()?.props[H.label], String(tp.archiveToggle()?.props[H.pressed])]
    assert.deepEqual(toggle(), [COPY[lang].archived, 'false'])
    assert.deepEqual(tp.order(), ACTIVE_ROWS)
    assert.equal(tp.search(), undefined, 'no search over the active tree')
    await tp.press(tp.archiveToggle())
    assert.deepEqual(toggle(), [COPY[lang].archived, 'true'])
    assert.deepEqual(tp.order(), ARCHIVED_ROWS)
    assert.equal(tp.search()?.props[H.label], COPY[lang].search)
    await tp.type('NOTES')
    assert.deepEqual(tp.order(), [KIND.main, 'p_sps_a1', 'p_sps_b1'], 'filtered by name')
    await tp.type('Alpha')
    assert.deepEqual(tp.order(), [KIND.main], 'neither an active Project nor a path matches')
    assert.deepEqual(tp.empty().map((n) => textOf(n).trim()), [COPY[lang].noArchived])
    await tp.press(tp.archiveToggle())
    assert.deepEqual(toggle(), [COPY[lang].archived, 'false'])
    assert.deepEqual(tp.order(), ACTIVE_ROWS)
    assert.equal(tp.search(), undefined, 'the search goes with the archived list')
    assert.deepEqual(tp.page.log.errors, [])
  })
}
for (const [from, opened] of [['main', []], ['a Project session', [MAIN]]]) {
  caseTest('SPS-ARCHIVE-UC-01', 'from ' + from, 'with ' + from + ' shown, pressing an archived Project asks the board service to open it on main ({sessionId: <main id>, projectId}) once and shows main; its own session is never opened', async (c) => {
    const tp = await readyPage(c, ARCHIVE)
    if (opened.length > 0) await tp.press(tp.row('p_sps_a'))
    await tp.press(tp.archiveToggle())
    const before = tp.state.opens.length
    await tp.press(tp.row('p_sps_b1'))
    assert.deepEqual(tp.state.boardOpens, [{ sessionId: MAIN, projectId: 'p_sps_b1' }])
    assert.equal(tp.current(), MAIN, 'main shown')
    assert.deepEqual(tp.currentKeys(), [KIND.main])
    assert.deepEqual(tp.state.opens.slice(before), opened, 'sessions opened by the press')
    assert.deepEqual(tp.page.log.errors, [])
  })
}

// ------------------------------------------------------------------------------------------------ B: loading, empty, stale
for (const lang of LANGS) {
  caseTest('SPS-LOAD-ST-01', lang, '(' + lang + ') before any frame: main only, no empty hint (also when the stream goes stale); a frame with no eligible Project: the empty hint ' + show(COPY[lang].empty) + '; then rows replace it', async (c) => {
    const tp = await sessionsPage(c, { lang, listed: [MAIN, sid('a')] })
    await settled(tp)
    assert.deepEqual(tp.order(), [KIND.main], 'main only before a frame')
    assert.deepEqual(tp.empty(), [], 'no empty hint while loading')
    await tp.health(HEALTH.stale)
    assert.deepEqual(tp.empty(), [], 'no empty hint while loading and stale')
    await tp.health(HEALTH.live)
    await tp.deliver(frameOf([project('default', 'Default', { id: DEFAULT_PROJECT }), project('x', 'Gone', { archived: true })]))
    const hints = tp.empty()
    assert.equal(hints.length, 1, 'one empty hint')
    assert.ok(textOf(hints[0]).includes(COPY[lang].empty), 'empty text: ' + show(texts(hints[0])))
    assert.deepEqual(tp.order(), [KIND.main], 'still main only')
    await tp.deliver(frameOf([project('a', 'Alpha')]))
    assert.deepEqual(tp.order(), [KIND.main, 'p_sps_a'])
    assert.deepEqual(tp.empty(), [], 'hint gone with a row')
  })
}

caseTest('SPS-LOAD-ST-02', 'stale, closed, malformed keep rows', 'stream health stale and closed keep the last rows; malformed frames (projects null, a string, an object, missing; the frame null) are ignored and keep the last rows; a later valid frame applies', async (c) => {
  const tp = await readyPage(c, [project('a', 'Alpha'), project('b', 'Beta')])
  const rows = [KIND.main, 'p_sps_a', 'p_sps_b']
  assert.deepEqual(tp.order(), rows)
  for (const word of [HEALTH.stale, HEALTH.closed]) {
    await tp.health(word)
    assert.deepEqual(tp.order(), rows, word + ' keeps the rows')
    assert.deepEqual(tp.empty(), [], word + ' shows no empty hint')
  }
  await tp.health(HEALTH.live)
  for (const [label, frame] of [
    ['projects null', { ...frameOf([]), projects: null }], ['projects a string', { ...frameOf([]), projects: 'x' }],
    ['projects an object', { ...frameOf([]), projects: { a: project('z', 'Zed') } }], ['projects missing', { managerSessionId: MAIN, board: {} }],
    ['frame null', null],
  ]) {
    await tp.deliver(frame)
    assert.deepEqual(tp.order(), rows, label + ' kept the rows')
    assert.deepEqual(tp.empty(), [], label + ' shows no empty hint')
  }
  assert.deepEqual(tp.page.log.errors, [], 'no page errors')
  await tp.deliver(frameOf([project('c', 'Gamma')]))
  assert.deepEqual(tp.order(), [KIND.main, 'p_sps_c'], 'a later valid frame applies')
})

// ------------------------------------------------------------------------------------------------ B: names
caseTest('SPS-NAME-BVA-01', 'duplicate names', 'equal names show just the name (changed for the tree, 2026-12-21: no path-tail disambiguation; the parent row above tells them apart); aria-label is always the full path (changed for the status lights, 2026-12-23: it was the title)', async (c) => {
  const parents = ['Alpha', 'Beta'].map((n) => project(n.toLowerCase(), n))
  const ps = [
    ...parents,
    project('adocs', 'Docs', { project_path: 'Alpha/Docs', parent_project_id: parents[0].id }),
    project('bdocs', 'Docs', { project_path: 'Beta/Docs', parent_project_id: parents[1].id }),
  ]
  const tp = await readyPage(c, ps, { activity: { [sid('adocs')]: NOW - MINUTE, [sid('bdocs')]: NOW - 2 * MINUTE } })
  for (const key of ['adocs', 'bdocs']) {
    const row = tp.row('p_sps_' + key)
    assert.ok(row, key + ' shown')
    assert.ok(textOf(row).includes('Docs'), key + ' shows its name')
    assert.ok(!textOf(row).includes('/'), key + ' shows no path: ' + show(textOf(row)))
  }
  for (const p of ps) {
    assert.equal(tp.projectRow(p).props[H.label], rowLabel(p.project_path, { time: tp.timeOf(tp.projectRow(p)) }), p.id + ' aria-label')
    assert.equal(tp.projectRow(p).props[H.title], undefined, p.id + ' title')
  }
})

// ------------------------------------------------------------------------------------------------ B: rail and keyboard
for (const lang of LANGS) {
  caseTest('SPS-RAIL-EP-01', lang, '(' + lang + ') rail: main and the first-level rows only (changed for the tree, 2026-12-21: a child row is not in the rail), in the list order, as icon-only buttons (no text) named by aria-label (main ' + show(COPY[lang].main) + '), with the same data attributes and aria-current', async (c) => {
    const ps = [project('a', 'Alpha'), project('b', 'Beta'), project('s', 'Booting', { projectSessionStatus: PROJECT_STATUS.starting })]
    const child = project('k', 'Kid', { parent_project_id: ps[1].id, project_path: 'Beta/Kid' })
    const tp = await readyPage(c, [...ps, child], { lang, activity: { [sid('b')]: NOW - MINUTE, [sid('a')]: NOW - 2 * MINUTE, [sid('k')]: NOW - 3 * MINUTE } })
    const wideOrder = tp.order()
    assert.ok(wideOrder.includes(child.id), 'precondition: the child is shown in the list')
    await tp.setWide(false)
    assert.equal(tp.root().props[H.list], VIEW.rail)
    assert.deepEqual(tp.order(), wideOrder.filter((k) => k !== child.id), 'main and first-level rows, same order')
    const main = tp.mainRow()
    assert.equal(main.props[H.label], COPY[lang].main, 'main aria-label')
    assert.equal(main.props[H.nav], NAV_WORD.fishball)
    assert.equal(main.props[H.session], MAIN)
    for (const p of ps.slice(0, 2)) {
      const row = tp.projectRow(p)
      assert.equal(row.tag, 'button')
      assert.equal(row.props[H.label], rowLabel(p.name), p.id + ' aria-label')
      assert.deepEqual(texts(row), [], p.id + ' is icon-only')
      assert.equal(row.props[H.session], p.projectSessionId)
      assert.equal(row.props[H.project], p.id)
      assert.equal(row.props[H.kind], KIND.project)
    }
    assert.equal(tp.projectRow(ps[2]).props[H.state], STATE.starting)
    assert.ok(!isDisabled(tp.projectRow(ps[2])), 'starting is not disabled in the rail')
    assert.deepEqual(tp.currentKeys(), [KIND.main])
    await tp.press(tp.projectRow(ps[0]))
    assert.equal(tp.current(), ps[0].projectSessionId, 'a rail row opens its session')
    assert.deepEqual(tp.currentKeys(), [ps[0].id])
  })
}

caseTest('SPS-KEY-EP-01', 'roving tabindex', 'main is a native <button>; the Project rows are tree items with a roving tabindex: exactly one has tabIndex 0, every other -1 (changed for the tree, 2026-12-21: no longer native buttons)', async (c) => {
  const tp = await readyPage(c, [project('a', 'Alpha'), project('b', 'Beta'), project('s', 'Booting', { projectSessionStatus: PROJECT_STATUS.starting })])
  assert.equal(tp.mainRow().tag, 'button', 'main is a button')
  const items = tp.rows().filter((r) => r.props[H.kind] !== KIND.main)
  assert.equal(items.length, 3, 'rows drawn')
  for (const row of items) assert.equal(row.props.role, TREE_DOM.item, tp.keyOf(row) + ' is a tree item')
  const tabbable = items.filter((r) => Number(r.props.tabIndex) === 0)
  assert.equal(tabbable.length, 1, 'one row in the tab order: ' + show(items.map((r) => r.props.tabIndex)))
  for (const row of items.filter((r) => r !== tabbable[0])) assert.equal(Number(row.props.tabIndex), -1, tp.keyOf(row) + ' tabIndex')
})

// ------------------------------------------------------------------------------------------------ B: syncProjects from frames
caseTest('SPS-SYNC-UC-01', 'frames reach syncProjects', 'with the approved Project shown, a frame renaming it updates the approved target name (the board need not be open); a frame archiving it clears that target and drops its row', async (c) => {
  const a = project('a', 'Alpha', { icon: 'rocket' })
  const tp = await readyPage(c, [a])
  await tp.press(tp.projectRow(a))
  assert.equal(viewTarget(tp)?.name, 'Alpha', 'precondition: approved Alpha')
  await tp.deliver(frameOf([{ ...a, name: 'Alpha renamed', project_path: 'Alpha renamed' }]))
  assert.equal(viewTarget(tp)?.name, 'Alpha renamed', 'the approved target follows the frame')
  assert.ok(textOf(tp.projectRow(a)).includes('Alpha renamed'), 'the row shows the new name')
  await tp.deliver(frameOf([{ ...a, name: 'Alpha renamed', archived: true }]))
  assert.notEqual(viewTarget(tp)?.sessionId, a.projectSessionId, 'an archived Project is no longer the approved target')
  assert.equal(tp.projectRow(a), undefined, 'archived row dropped')
})

// ------------------------------------------------------------------------------------------------ C: fishball-ui strip
/** The wrapper class the retired strip+list placement drew around both. */
const RETIRED_WRAPPER = 'fb-sidebar'
const hasClass = (n, name) => typeof n.props?.className === 'string' && n.props.className.split(/\s+/).includes(name)
/**
 * fishball-ui's sidebar strip with an optional fishballPageView stand-in. With view 'component' the stand-in still
 * offers an old-style SessionList member; every render of it is recorded (the strip must never draw it).
 */
async function stripWith(c, { view } = {}) {
  const world = { React: null }
  const seen = []
  const services = {}
  if (view === 'component') {
    services[SERVICE.view] = {
      [SERVICE.list]: function FbtestSessionList(props) {
        seen.push({ wide: props.wide, expand: typeof props.expandSidebar })
        return world.React.createElement('section', { [H.list]: props.wide ? VIEW.list : VIEW.rail, 'data-fbtest-session-list': '' })
      },
    }
  } else if (view !== undefined) services[SERVICE.view] = view
  const p = await uiPage(c, { services, prepareWorld(w) { world.React = w.React; w.html.setAttribute(SIDEBAR.pageMark, '') } })
  let mounts = 0
  // The list loads as one line (owner, 2026-12-25): opened first, as these cases look at its rows.
  await p.mount('fbtest-sps-strip-open', SIDEBAR.slot, { wide: true, expandSidebar() {} })
  await p.press(findAll(p.world.shim.treeOf('fbtest-sps-strip-open'), (n) => n.props?.[SIDEBAR.foldHook] !== undefined)[0])
  await p.unmount('fbtest-sps-strip-open')
  const mount = async (wide, owner = {}) => {
    mounts += 1
    const key = 'fbtest-sps-strip-' + mounts
    await p.mount(key, SIDEBAR.slot, { wide, expandSidebar() {}, ...owner })
    await p.deliver(SIDEBAR.streamTopic, await stripFrame([{ i: 0, state: U09.state.connected }, { i: 1, state: U09.state.failed }]))
    return findAll(p.world.shim.treeOf(key), () => true)
  }
  const errors = () => [...p.world.errors.map((e) => String(e?.stack ?? e)), ...p.world.failedFibers.map((f) => 'failed fiber ' + f)]
  return { p, seen, mount, errors }
}
/** The strip draws exactly its one target list of 'word' with its rows, no Project sessions list and no retired wrapper. */
function assertTargetsOnly(nodes, word) {
  assert.deepEqual(nodes.filter((n) => n.props?.[H.targets] !== undefined).map((n) => n.props[H.targets]), [word], 'one target list')
  assert.ok(nodes.some((n) => n.props?.[H.target] !== undefined), 'the target rows are drawn')
  assert.deepEqual(nodes.filter((n) => n.props?.[H.list] !== undefined).map((n) => n.props[H.list]), [], 'a Project sessions list in the strip')
  assert.deepEqual(nodes.filter((n) => n.props?.[H.kind] !== undefined).map((n) => n.props[H.kind]), [], 'a session row in the strip')
  assert.deepEqual(nodes.filter((n) => hasClass(n, RETIRED_WRAPPER)).map((n) => n.tag), [], 'the retired ' + RETIRED_WRAPPER + ' wrapper')
}
for (const [label, wide, word] of [['wide', true, VIEW.list], ['rail', false, VIEW.rail]]) {
  caseTest('SPS-STRIP-EP-01', label, label + ': even with a fishballPageView offering a SessionList component, the strip (sidebar.workspaces at -2) draws only [data-fishball-targets=' + word + '] and never renders that SessionList (no duplicate entry point)', async (c) => {
    const s = await stripWith(c, { view: 'component' })
    assert.deepEqual(s.p.world.entries(SIDEBAR.slot).map((e) => e.options.priority), [SLOT.stripPriority], 'the strip\'s sidebar.workspaces occupant')
    assertTargetsOnly(await s.mount(wide), word)
    assert.deepEqual(s.seen, [], 'the strip rendered fishballPageView.SessionList')
    assert.deepEqual(s.errors(), [])
  })
}
for (const [label, view] of [['no page service', undefined], ['SessionList missing', {}], ['SessionList not a component', { [SERVICE.list]: 'not a component' }]]) {
  caseTest('SPS-STRIP-EP-02', label, label + ': the strip draws only its target list (wide and rail), with no error', async (c) => {
    const s = await stripWith(c, { view })
    for (const [wide, word] of [[true, VIEW.list], [false, VIEW.rail]]) assertTargetsOnly(await s.mount(wide), word)
    assert.deepEqual(s.errors(), [])
  })
}
caseTest('SPS-STRIP-ST-01', 'wide -> rail -> wide', 'with a SessionList-offering fishballPageView, re-mounting the strip wide -> rail -> wide keeps drawing the targets alone each time; SessionList is never rendered', async (c) => {
  const s = await stripWith(c, { view: 'component' })
  for (const [wide, word] of [[true, VIEW.list], [false, VIEW.rail], [true, VIEW.list]]) assertTargetsOnly(await s.mount(wide), word)
  assert.deepEqual(s.seen, [])
  assert.deepEqual(s.errors(), [])
})
// DSH's sidebar hands its workspaces occupant useSectionScroller() -> { bindScrollerRef } (SectionScroller, dsh-client-ui-sidebar).
caseTest('SPS-STRIP-EP-03', 'section scroller', 'wide: the element bound through useSectionScroller().bindScrollerRef is the DSH targets section itself; rail: nothing stays bound', async (c) => {
  const s = await stripWith(c)
  let bound = null
  const scroller = { bindScrollerRef: (element) => { bound = element } }
  // The React shim attaches no refs: hand every callback ref its own node, as React does on mount.
  const boundIn = async (wide) => {
    const nodes = await s.mount(wide, { useSectionScroller: () => scroller })
    assertTargetsOnly(nodes, wide ? VIEW.list : VIEW.rail)
    bound = null
    const refs = nodes.filter((n) => typeof n.props?.ref === 'function')
    for (const n of refs) n.props.ref(n)
    const held = bound
    for (const n of refs) n.props.ref(null)
    return held
  }
  assert.equal((await boundIn(true))?.props[H.targets], VIEW.list, 'wide: the bound element')
  assert.equal(await boundIn(false), null, 'rail: an element is bound')
  assert.deepEqual(s.errors(), [])
})

// ------------------------------------------------------------------------------------------------ Place: the page's CSS (text)
/** The requirement's selector and declaration vocabulary (DESIGN.md §42.9 "Place"; owner spec item 4). */
const CSS_RULE = Object.freeze({
  pageScope: '[' + SIDEBAR.pageMark + ']',
  footHas: ':has([data-slot=sidebar.settings])',
  listHas: ':has(.fishball-sessions)',
  regionHas: ':has(>[data-slot=sidebar.footer.action])',
  root: '.fishball-sessions',
  scroller: '.fishball-sessions-list',
  narrow: /max-width:\s*480px/,
  hasProbe: ':has',
})
/** One declaration value as compared: lower case, single spaces, no space before !important. */
const normValue = (v) => String(v).trim().toLowerCase().replace(/\s+/g, ' ').replace(/\s*!\s*important/, '!important')
/** A selector as compared: no quotes, no whitespace (the attribute values here have none). */
const normSelector = (sel) => String(sel).replace(/["']/g, '').replace(/\s+/g, '')
/** Flat rules of CSS text: {at: [enclosing at-rule preludes], selectors: [normalized], decls: {prop: value}}. */
function parseRules(text) {
  const css = String(text).replace(/\/\*[\s\S]*?\*\//g, '')
  const out = []
  const walk = (body, at) => {
    let i = 0
    while (i < body.length) {
      const open = body.indexOf('{', i)
      if (open < 0) return
      const prelude = body.slice(i, open).trim()
      let depth = 1
      let j = open + 1
      while (j < body.length && depth > 0) { if (body[j] === '{') depth += 1; else if (body[j] === '}') depth -= 1; j += 1 }
      const inner = body.slice(open + 1, j - 1)
      if (prelude.startsWith('@')) walk(inner, [...at, prelude])
      else {
        const decls = {}
        for (const d of inner.split(';')) { const k = d.indexOf(':'); if (k > 0) decls[d.slice(0, k).trim().toLowerCase()] = normValue(d.slice(k + 1)) }
        out.push({ at, selectors: prelude.split(',').map(normSelector), decls })
      }
      i = j
    }
  }
  walk(css, [])
  return out
}
const inNarrow = (rule) => rule.at.some((p) => CSS_RULE.narrow.test(p))
const zero = (v) => ['0', '0px', '0%'].includes(v)
const flexOneOneZero = (v) => ['1 1 0', '1 1 0px', '1 1 0%'].includes(v)
const flexOne = (v) => ['1', '1 1 0', '1 1 0px', '1 1 0%'].includes(v)
/** The foot rules: the 50% foot and its actions-region column (outside the narrow query). */
const footRules = (rules) => rules.filter((r) => !inNarrow(r) && r.selectors.some((sel) => sel.includes(CSS_RULE.footHas) && sel.includes(CSS_RULE.listHas) && sel.includes(CSS_RULE.pageScope)))
const regionRules = (rules) => rules.filter((r) => !inNarrow(r) && r.selectors.some((sel) => sel.includes(CSS_RULE.regionHas) && sel.includes(CSS_RULE.pageScope)))
/** Declarations merged over every rule (outside the narrow query) whose selector ends with 'cls'. */
const declsFor = (rules, cls) => Object.assign({}, ...rules.filter((r) => !inNarrow(r) && r.selectors.some((sel) => sel.endsWith(cls))).map((r) => r.decls))
/** fishball-page's mounted rules, with CSS.supports answering 'hasSupport' for anything mentioning :has. */
async function pageRulesWith(c, hasSupport) {
  const page = await navPage(c, {
    prepare(pg) {
      const css = { supports: (...args) => hasSupport || !args.join(' ').includes(CSS_RULE.hasProbe), escape: (text) => String(text).replace(/[^\w-]/g, (ch) => '\\' + ch) }
      pg.sandbox.CSS = css
      pg.window.CSS = css
    },
  })
  assert.deepEqual(page.log.errors, [], 'page errors')
  return parseRules(page.styles().join('\n'))
}

caseTest('SPS-CSS-EP-01', ':has supported', 'with :has() support the page mounts: a page-scoped rule for DSH\'s sidebar foot (:has([data-slot="sidebar.settings"]) and :has(.fishball-sessions)) with flex: 0 0 50% and min-height: 0; a page-scoped rule for the foot\'s :has(>[data-slot="sidebar.footer.action"]) region with flex: 1 1 0, min-height: 0, flex-direction: column', async (c) => {
  const rules = await pageRulesWith(c, true)
  const foot = footRules(rules)
  assert.ok(foot.some((r) => r.decls.flex === '0 0 50%' && zero(r.decls['min-height'])), 'no foot rule with flex 0 0 50% and min-height 0: ' + show(foot))
  const region = regionRules(rules)
  assert.ok(region.some((r) => flexOneOneZero(r.decls.flex) && zero(r.decls['min-height']) && r.decls['flex-direction'] === 'column'), 'no actions-region column rule: ' + show(region))
})
caseTest('SPS-CSS-EP-02', ':has unsupported', 'without :has() support (CSS.supports(selector(:has(a))) false) none of the foot rules is emitted: no rule selects DSH\'s foot through :has([data-slot="sidebar.settings"]) or :has(>[data-slot="sidebar.footer.action"]); the list\'s own column and scroll rules stay', async (c) => {
  const rules = await pageRulesWith(c, false)
  const foot = rules.filter((r) => r.selectors.some((sel) => sel.includes(CSS_RULE.footHas) || sel.includes(CSS_RULE.regionHas)))
  assert.deepEqual(foot, [], 'foot rules without :has support')
  assert.equal(declsFor(rules, CSS_RULE.scroller)['overflow-y'] ?? declsFor(rules, CSS_RULE.scroller).overflow, 'auto', 'the list still scrolls on its own')
})
caseTest('SPS-CSS-EP-03', 'list column and own scroll', '.fishball-sessions keeps display: flex, flex-direction: column, flex: 1, min-height: 0; .fishball-sessions-list keeps overflow-y: auto', async (c) => {
  const rules = await pageRulesWith(c, true)
  const root = declsFor(rules, CSS_RULE.root)
  assert.equal(root.display, 'flex', show(root))
  assert.equal(root['flex-direction'], 'column', show(root))
  assert.ok(flexOne(root.flex), 'flex: ' + show(root))
  assert.ok(zero(root['min-height']), 'min-height: ' + show(root))
  const scroller = declsFor(rules, CSS_RULE.scroller)
  assert.equal(scroller['overflow-y'] ?? scroller.overflow, 'auto', show(scroller))
})
caseTest('SPS-CSS-EP-04', 'narrow bar hides the list', 'inside the narrow media query (max-width: 480px) a sidebar-scoped rule hides .fishball-sessions with display: none !important (the bottom bar shows no list)', async (c) => {
  const rules = await pageRulesWith(c, true)
  const hides = rules.filter((r) => inNarrow(r) && r.decls.display === 'none!important' && r.selectors.some((sel) => sel.endsWith(CSS_RULE.root) && sel.includes('sidebar')))
  assert.ok(hides.length > 0, 'no narrow rule hiding .fishball-sessions: ' + show(rules.filter(inNarrow).filter((r) => r.selectors.some((sel) => sel.includes(CSS_RULE.root)))))
})

// ------------------------------------------------------------------------------------------------ Place: measured in Chromium
/** Geometry tolerance in CSS px, row height of the stand-in list rows, and the row counts the BVA uses. */
const HALF = Object.freeze({
  epsilon: 1.5, rowPx: 32, viewport: 1280, narrow: 390,
  rows: Object.freeze({ one: 1, many: 60 }), targets: Object.freeze({ none: 0, many: 60 }),
})
const footerSlot = '<div data-slot="' + SLOT.footer + '" style="display:contents"></div>'
/** The list as the page draws it, for the frame: its root and its scroller (the rows are plain stand-ins). */
const listMarkup = (rows) => '<section class="fishball-sessions" ' + H.list + '="list" aria-label="Project sessions"><div>Project sessions</div><div class="fishball-sessions-list">'
  + Array.from({ length: rows }, (_x, i) => '<button type="button" style="display:block;width:100%;height:' + HALF.rowPx + 'px">Row ' + i + '</button>').join('') + '</div></section>'
const targetsMarkup = (n) => '<section ' + FRAME.workspacesHook + '>' + Array.from({ length: n }, (_x, i) => '<div style="height:' + HALF.rowPx + 'px">Target ' + i + '</div>').join('') + '</section>'
/** One frame of DSH's real sidebar with the page's rules; the footer action list holds the list when 'rows' is a number. */
async function halfFrame(c, { rows, targets = HALF.targets.none, mark = true, width = HALF.viewport, state = { collapsed: false, drawer: false } }) {
  const pageRules = (await navPage(c, { width })).styles()
  let html = frameDocument({ panels: FRAME.panels, ...state, mark, pageRules, viewport: width, workspaces: targetsMarkup(targets) })
  assert.ok(html.includes(footerSlot), 'the frame has DSH\'s footer action seat')
  if (rows !== undefined) html = html.replace(footerSlot, '<div data-slot="' + SLOT.footer + '" style="display:contents">' + listMarkup(rows) + '</div>')
  return measure(html, HALF_PROBE, { settings: FRAME.settingsHook, workspaces: FRAME.workspacesHook }, { width, height: FRAME.height })
}
/** Runs in Chromium: the sidebar root's content height, its foot, the list, Settings and DSH's upper region. */
const HALF_PROBE = String(function probe(arg) {
  const rect = (el) => { if (!el) return null; const r = el.getBoundingClientRect(); const s = getComputedStyle(el); return { y: r.y, h: r.height, bottom: r.bottom, display: s.display } }
  const root = document.querySelector('[data-slot="sidebar"]').firstElementChild
  const rs = getComputedStyle(root)
  const content = root.clientHeight - parseFloat(rs.paddingTop) - parseFloat(rs.paddingBottom)
  const foot = [...root.children].find((el) => el.querySelector('[data-slot="sidebar.settings"]'))
  const section = document.querySelector('.fishball-sessions')
  const list = document.querySelector('.fishball-sessions-list')
  const settings = document.querySelector('[' + arg.settings + ']')
  const region = [...root.children].find((el) => el.querySelector('[data-slot="sidebar.workspaces"]'))
  const out = { content, root: rect(root), foot: rect(foot), section: rect(section), settings: rect(settings), region: rect(region) }
  if (list) {
    out.list = { ...rect(list), scrollH: list.scrollHeight, clientH: list.clientHeight, overflowY: getComputedStyle(list).overflowY }
    list.scrollTop = list.scrollHeight
    out.listScrolled = list.scrollTop
    out.settingsAfter = rect(settings)
  }
  return out
})
const browserCase = (id, row, title, fn) => caseTest(id, row, title, async (c) => { if (!chromeBinary()) { c.skip(BROWSER.skipNoChrome); return } await fn(c) })
const near = (a, b) => Math.abs(a - b) <= HALF.epsilon
after(stopBrowser)

for (const [label, rows, targets] of [
  ['one row, no targets', HALF.rows.one, HALF.targets.none],
  ['many rows, no targets', HALF.rows.many, HALF.targets.none],
  ['one row, many targets', HALF.rows.one, HALF.targets.many],
  ['many rows, many targets', HALF.rows.many, HALF.targets.many],
]) {
  browserCase('SPS-HALF-BVA-01', label, label + ': on the Fishball page DSH\'s sidebar foot holding the list is a fixed half of the sidebar root\'s content height (not sized by its rows); DSH\'s region above ends at or above it; Settings sits inside the foot below the list', async (c) => {
    const r = await halfFrame(c, { rows, targets })
    assert.ok(r.foot && r.section && r.settings, 'parts drawn: ' + show(r))
    assert.ok(near(r.foot.h, r.content / 2), 'foot height ' + r.foot.h + ', half of ' + r.content + ' expected')
    assert.ok(r.region.bottom <= r.foot.y + HALF.epsilon, 'DSH\'s region overlaps the foot: ' + show({ region: r.region, foot: r.foot }))
    assert.ok(r.settings.bottom <= r.foot.bottom + HALF.epsilon && r.settings.y >= r.foot.y - HALF.epsilon, 'Settings is inside the foot: ' + show(r.settings))
    assert.ok(r.section.bottom <= r.settings.y + HALF.epsilon, 'the list is above Settings: ' + show({ section: r.section, settings: r.settings }))
  })
}
browserCase('SPS-HALF-ST-01', 'the list scrolls alone', 'many rows: the list scroller overflows with overflow-y auto and scrolls; scrolling it leaves the foot and Settings where they were', async (c) => {
  const r = await halfFrame(c, { rows: HALF.rows.many, targets: HALF.targets.many })
  assert.equal(r.list.overflowY, 'auto')
  assert.ok(r.list.scrollH > r.list.clientH, 'the rows overflow the list: ' + show(r.list))
  assert.ok(r.listScrolled > 0, 'the list did not scroll')
  assert.ok(near(r.settingsAfter.y, r.settings.y), 'Settings moved with the list: ' + show([r.settings, r.settingsAfter]))
  assert.ok(r.settings.bottom <= r.root.bottom + HALF.epsilon, 'Settings below the sidebar')
})
for (const [label, options] of [['no list in the foot', { rows: undefined }], ['not the Fishball page', { rows: HALF.rows.one, mark: false }]]) {
  browserCase('SPS-HALF-EP-01', label, label + ': DSH\'s foot is not given the half (it stays sized by its content)', async (c) => {
    const r = await halfFrame(c, { ...options, targets: HALF.targets.none })
    assert.ok(r.foot.h < r.content / 2 - HALF.rowPx, 'foot height ' + r.foot.h + ' of ' + r.content)
  })
}
browserCase('SPS-HALF-EP-02', 'narrow bottom bar', HALF.narrow + 'px (the bottom bar, the sidebar as DSH opens it there): the list is not shown in the bar', async (c) => {
  const r = await halfFrame(c, { rows: HALF.rows.many, width: HALF.narrow, state: hostState(HALF.narrow) })
  assert.ok(!r.section || r.section.display === 'none' || r.section.h === 0, 'the list shows in the bar: ' + show(r.section))
})

/** The DSH targets section in DSH's scroll region: two targets, `sessions` running tasks each; window heights in px. */
const TARGETS_SCROLL = Object.freeze({ sessions: 20, short: Object.freeze([480, 360]), item: 'data-fishball-target-session' })
/** frameDocument's frame with the scroll region DSH 0.3.0-rc.2's SidebarRoot draws around its panel list and workspaces. */
function withScrollRegion(html) {
  const side = cssModule(FRAME.sidebarPkg, FRAME.sidebarModule).classes
  const nav = '<nav class="' + side.panelList + '"'
  const foot = '<div class="' + side.footArea + '">'
  assert.ok(side.scrollRegion && side.scrollArea && html.includes(nav) && html.includes(foot), 'DSH\'s sidebar frame')
  return html.replace(nav, '<div class="' + side.scrollRegion + '"><div class="' + side.scrollArea + '" data-sidebar-scrollport>' + nav)
    .replace(foot, '</div><span class="' + side.scrollFade + '"></span></div>' + foot)
}
/** Runs in Chromium: the targets section and DSH's scroll region at rest, then its last row or button with both scrolled to their ends. */
const TARGETS_PROBE = String(function probe(arg) {
  const rect = (el) => { const r = el.getBoundingClientRect(); return { y: r.y, h: r.height, bottom: r.bottom } }
  const region = document.querySelector('[data-sidebar-scrollport]')
  const section = document.querySelector('[' + arg.targets + '="list"]')
  const style = getComputedStyle(section)
  const last = section.lastElementChild
  const out = {
    window: innerHeight, region: rect(region), overflowY: style.overflowY, scrollH: section.scrollHeight, clientH: section.clientHeight,
    section: rect(section), contentBottom: last.getBoundingClientRect().bottom + parseFloat(getComputedStyle(last).marginBottom) + parseFloat(style.paddingBottom) + parseFloat(style.borderBottomWidth),
    projects: rect(document.querySelector('.fishball-sessions')), settings: rect(document.querySelector('[' + arg.settings + ']')),
  }
  region.scrollTop = region.scrollHeight
  section.scrollTop = section.scrollHeight
  // Whichever the section draws last: a running task or a button of the target's details.
  const end = [...section.querySelectorAll('[' + arg.item + '], button')].at(-1)
  return { ...out, end: { region: rect(region), section: rect(section), last: rect(end) } }
})
browserCase('SPS-HALF-BVA-02', 'DSH targets scroll', TARGETS_SCROLL.short.join('px and ') + 'px high with two expanded targets of ' + TARGETS_SCROLL.sessions + ' running tasks: the DSH targets section scrolls itself (overflow-y auto) inside DSH\'s scroll region, its last row or button is reachable, and Project sessions and Settings keep their place; collapsed at ' + FRAME.height + 'px it does not overflow and is as tall as its content', async (c) => {
  const p = await sidebarPage(c)
  const pageRules = (await navPage(c, { width: HALF.viewport })).styles()
  const targets = [0, 1].map((i) => targetView(i, { runningSessions: Array.from({ length: TARGETS_SCROLL.sessions }, (_x, n) => ({ sessionId: FIXTURE.ids[i] + '-' + n, title: 'Task ' + n })) }))
  await p.deliver(await targetsFrameOf(targets))
  const at = (height) => {
    const html = withScrollRegion(targetFrame(p, pageRules)).replace(footerSlot, '<div data-slot="' + SLOT.footer + '" style="display:contents">' + listMarkup(HALF.rows.many) + '</div>')
    return measure(html, TARGETS_PROBE, { targets: H.targets, settings: FRAME.settingsHook, item: TARGETS_SCROLL.item }, { width: HALF.viewport, height })
  }

  const fits = await at(FRAME.height)
  assert.equal(fits.scrollH, fits.clientH, 'collapsed: the section overflows: ' + show(fits))
  assert.ok(near(fits.section.bottom, fits.contentBottom), 'collapsed: the section is not as tall as its content: ' + show(fits))

  for (const { name } of targets) await p.toggle(name)
  assert.equal(p.byHook(TARGETS_SCROLL.item).length, targets.length * TARGETS_SCROLL.sessions, 'precondition: every running task is drawn')
  for (const height of TARGETS_SCROLL.short) {
    const r = await at(height)
    const seen = height + 'px: ' + show(r)
    assert.equal(r.window, height, seen)
    assert.equal(r.overflowY, 'auto', seen)
    assert.ok(r.scrollH > r.clientH, 'the section has nothing to scroll, ' + seen)
    assert.ok(r.section.h <= r.region.h + HALF.epsilon, 'the section is taller than DSH\'s region, ' + seen)
    const { last } = r.end
    for (const view of [r.end.region, r.end.section]) {
      assert.ok(last.h > 0 && last.y >= view.y - HALF.epsilon && last.bottom <= view.bottom + HALF.epsilon, 'the end of the section cannot be reached, ' + seen)
    }
    assert.ok(r.region.bottom <= r.projects.y + HALF.epsilon, 'DSH\'s region overlaps Project sessions, ' + seen)
    assert.ok(r.settings.y >= 0 && r.settings.bottom <= r.window + HALF.epsilon, 'Settings is outside the window, ' + seen)
  }
})
