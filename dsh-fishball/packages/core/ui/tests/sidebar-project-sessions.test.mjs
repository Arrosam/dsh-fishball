/**
 * Sidebar Project sessions (docs/design/sidebar-project-sessions, the approved design; requirements B and C as the
 * lead relayed them, 2026-12-20). Black-box rows written from the requirements alone, over the package's existing
 * component harnesses:
 * - fishball-page (B): support/nav-page.mjs runs the real classic fishball-page client in its browser sandbox with
 *   the real ShortcutsService; this file adds recording shell services (sessions list with projectionsBySession and
 *   refreshProjections, uiSession, uiWorkspace, ctx.provide) and a scripted client service 'fishballPageStream'
 *   whose 'fishball-taskboard' member receives the frames a case delivers. The page's 'sidebar.workspaces' occupants
 *   are mounted with DSH's owner props {wide, expandSidebar}. The page's clock is a fixed Date (no real time).
 * - fishball-ui's strip (C): support/ui-page.mjs runs fishball-ui's real client and chunks in the scripted DSH page;
 *   the 'fishballPageView' service is a stand-in whose SessionList records its props.
 *
 * Techniques:
 * - EP: slot registrations; list root (wide / rail, en / zh); row attributes; names and titles; rail rows;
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
import { SIDEBAR } from './support/b-targets.mjs'
import { U09, stripFrame } from './support/target-strip-motion.mjs'
import { uiPage } from './support/ui-page.mjs'

// ------------------------------------------------------------------------------------------------ vocabulary
/** The requirement's hooks, slots and services. */
const H = Object.freeze({
  list: 'data-fishball-sessions', empty: 'data-fishball-sessions-empty', kind: 'data-fishball-session-kind',
  session: 'data-fishball-session', project: 'data-fishball-project', state: 'data-fishball-session-state',
  time: 'data-fishball-session-time', nav: 'data-fishball-nav', status: 'data-fishball-nav-status',
  current: 'aria-current', label: 'aria-label', title: 'title',
  targets: 'data-fishball-targets', target: 'data-fishball-target',
})
const VIEW = Object.freeze({ list: 'list', rail: 'rail' })
const KIND = Object.freeze({ main: 'main', project: 'project' })
const NAV_WORD = Object.freeze({ fishball: 'fishball', retry: 'retry' })
const STATE = Object.freeze({ starting: 'starting', startFailed: 'start-failed', unavailable: 'unavailable' })
const SLOT = Object.freeze({
  workspaces: 'sidebar.workspaces', footer: 'sidebar.footer.action', launcher: 'settings.launcher',
  listPriority: -1.5, shadowPriority: -1,
})
const SERVICE = Object.freeze({ view: 'fishballPageView', stream: 'fishballPageStream', topic: 'fishball-taskboard', list: 'SessionList' })
const HEALTH = Object.freeze({ live: 'live', stale: 'stale', closed: 'closed' })
const PROJECT_STATUS = Object.freeze({ active: 'active', starting: 'starting', failed: 'start-failed' })
const ACTIVITY_KEY = 'fishballLastMessageAt'
const DEFAULT_PROJECT = 'p_default'
const COPY = Object.freeze({
  en: Object.freeze({ list: 'Project sessions', main: 'Main session', starting: 'Starting', failed: 'Start failed', unavailable: 'Unavailable', empty: 'No Project sessions yet', yesterday: 'Yesterday' }),
  zh: Object.freeze({ list: '项目会话', main: '主会话', starting: '启动中', failed: '启动失败', unavailable: '不可用', empty: '暂无项目会话', yesterday: '昨天' }),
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

/**
 * One Fishball page with the sidebar list mounted (owner props {wide, expandSidebar}). Options: lang, wide,
 * listed (session ids DSH lists), activity ({sessionId: epoch | null | NO_ENTRY | NO_VALUE}), openHandler
 * ((id, state) => ...; default: shows a listed id, throws for an unlisted one, as DSH does), session (the
 * /api/fishball/session answer), nav (more navPage options), now (the page clock).
 */
async function sessionsPage(c, { lang = 'en', wide = true, listed = [MAIN], activity = {}, openHandler, session, nav = {}, now = NOW } = {}) {
  const state = {
    opens: [], provided: new Map(), current: store({ key: null }), listed: [...listed], activity: { ...activity },
    refreshes: [], subs: [], expands: 0, bindings: new Map(), lastFrame: {}, health: HEALTH.live, React: null, openHandler: openHandler ?? null,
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
    owner: { [SLOT.workspaces]: { wide, expandSidebar() { state.expands += 1 } } },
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
      ctx.uiSession = { adapter: { current: state.current } }
      ctx.uiWorkspace = {
        openSession(id) { state.opens.push(id); return (state.openHandler ?? defaultOpen)(id, state) },
        async archiveSession() {}, async startSession() {}, async forkSession() {},
      }
      const services = { [SERVICE.stream]: stream }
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
    rows: () => below(tp.root()).filter((n) => n.tag === 'button' && n.props[H.kind] !== undefined),
    keyOf: (row) => (row.props[H.kind] === KIND.main ? KIND.main : row.props[H.project]),
    order: () => tp.rows().map(tp.keyOf),
    row: (key) => tp.rows().find((r) => tp.keyOf(r) === key),
    mainRow: () => tp.row(KIND.main),
    projectRow: (p) => tp.row(p.id),
    timeOf(row) { const node = below(row).find((n) => n.props?.[H.time] !== undefined); return node ? textOf(node).trim() : undefined },
    currentKeys: () => tp.rows().filter((r) => String(r.props[H.current]) === 'true').map(tp.keyOf),
    statusNodes: (all = page.nodes()) => all.filter((n) => n.props?.[H.status] !== undefined),
    retry: (all = page.nodes()) => all.find((n) => n.tag === 'button' && n.props?.[H.nav] === NAV_WORD.retry),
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
    async press(node) { assert.ok(node, 'nothing to press'); await page.press(node); await page.settle() },
    async setWide(isWide) { await page.setOwner(SLOT.workspaces, { wide: isWide }) },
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
caseTest('SPS-SLOT-EP-01', 'registrations', 'the page registers nothing in sidebar.footer.action, keeps its settings.launcher, registers its list in sidebar.workspaces at -1.5 beside the empty shadow at -1, and provides fishballPageView.SessionList', async (c) => {
  const tp = await sessionsPage(c)
  await settled(tp)
  const regs = tp.page.log.registrations
  assert.deepEqual(regs.filter((r) => r.name === SLOT.footer), [], 'the old footer entry is still registered')
  assert.ok(regs.some((r) => r.name === SLOT.launcher), 'the Settings launcher is registered')
  const priorities = regs.filter((r) => r.name === SLOT.workspaces).map((r) => r.priority)
  assert.ok(priorities.includes(SLOT.listPriority), 'a sidebar.workspaces occupant at -1.5: ' + show(priorities))
  assert.ok(priorities.includes(SLOT.shadowPriority), 'the empty shadow occupant at -1 stays: ' + show(priorities))
  assert.equal(typeof tp.view()?.[SERVICE.list], 'function', 'fishballPageView.SessionList is a component')
  const all = tp.page.nodes()
  const inList = below(tp.root(all))
  const outside = all.filter((n) => n.tag === 'button' && n.props?.[H.nav] === NAV_WORD.fishball && !inList.includes(n))
  assert.deepEqual(outside.map((n) => n.props[H.label] ?? textOf(n)), [], 'a Fishball button outside the list (the old footer)')
})

caseTest('SPS-SLOT-EP-02', 'service component', 'fishballPageView.SessionList mounted by another occupant with {wide:true} draws the same list root and rows as the page\'s own occupant', async (c) => {
  const tp = await readyPage(c, [project('a', 'Alpha')])
  const key = 'fbtest-sps-service-list'
  tp.page.shim.mount(key, () => tp.state.React.createElement(tp.view()[SERVICE.list], { wide: true, expandSidebar() {} }))
  await tp.settle()
  try {
    const nodes = findAll(tp.page.shim.treeOf(key), () => true)
    const root = nodes.find((n) => n.props?.[H.list] !== undefined)
    assert.equal(root?.props[H.list], VIEW.list, 'the service list root')
    const keys = below(root).filter((n) => n.tag === 'button' && n.props[H.kind] !== undefined).map((r) => (r.props[H.kind] === KIND.main ? KIND.main : r.props[H.project]))
    assert.deepEqual(keys, [KIND.main, 'p_sps_a'])
  } finally { tp.page.shim.unmountRoot(key) }
})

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
caseTest('SPS-ELIG-DT-01', 'decision table', 'rows: Default never, archived never, session id null / empty / blank never, active (running or idle) clickable, starting and start-failed disabled, any other status none; parent and child flat; frame order kept without times', async (c) => {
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
  const tp = await readyPage(c, projects)
  assert.deepEqual(tp.order(), [KIND.main, 'p_sps_running', 'p_sps_idle', 'p_sps_starting', 'p_sps_failed', 'p_sps_child'])
  for (const key of ['running', 'idle', 'child']) {
    const row = tp.row('p_sps_' + key)
    assert.equal(row.props[H.kind], KIND.project, key + ' kind')
    assert.equal(row.props[H.session], sid(key), key + ' session')
    assert.ok(!truthy(row.props.disabled), key + ' is clickable')
    assert.equal(row.props[H.state], undefined, key + ' carries no state')
  }
  assert.equal(tp.rows().filter((r) => r.props[H.session] === TASK.sessionId).length, 0, 'no task session row')
})

for (const lang of LANGS) {
  caseTest('SPS-ELIG-DT-02', lang, '(' + lang + ') starting and start-failed rows are disabled, carry their state and read ' + show(COPY[lang].starting) + ' / ' + show(COPY[lang].failed) + '; none of them was opened', async (c) => {
    const s = project('starting', 'Booting', { projectSessionStatus: PROJECT_STATUS.starting })
    const f = project('failed', 'Broken', { projectSessionStatus: PROJECT_STATUS.failed })
    const tp = await readyPage(c, [s, f], { lang })
    const starting = tp.projectRow(s)
    const failed = tp.projectRow(f)
    assert.equal(starting.props.disabled, true, 'starting disabled')
    assert.equal(starting.props[H.state], STATE.starting)
    assert.ok(textOf(starting).includes(COPY[lang].starting), 'starting text: ' + show(texts(starting)))
    assert.equal(failed.props.disabled, true, 'start-failed disabled')
    assert.equal(failed.props[H.state], STATE.startFailed)
    assert.ok(textOf(failed).includes(COPY[lang].failed), 'start-failed text: ' + show(texts(failed)))
    assert.ok(!tp.state.opens.includes(s.projectSessionId) && !tp.state.opens.includes(f.projectSessionId), 'a disabled row was opened')
  })
}

caseTest('SPS-ATTR-EP-01', 'project row attributes', 'a project row is a <button> with kind project, data-fishball-session=<projectSessionId>, data-fishball-project=<projectId>, the Project name as text and the full project_path as title', async (c) => {
  const p = project('docs', 'Docs', { parent_project_id: 'p_sps_parent', project_path: 'Handbook/Docs' })
  const tp = await readyPage(c, [p])
  const row = tp.projectRow(p)
  assert.equal(row.tag, 'button')
  assert.equal(row.props[H.kind], KIND.project)
  assert.equal(row.props[H.session], p.projectSessionId)
  assert.equal(row.props[H.project], p.id)
  assert.equal(row.props[H.title], p.project_path, 'title is the full path')
  assert.ok(textOf(row).includes('Docs'), 'name shown: ' + show(texts(row)))
  assert.ok(!textOf(row).includes('Handbook/Docs'), 'a unique name is not prefixed with its path')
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
  const seen = rows.map(([row, d, kind], i) => ({ row, label: tp.timeOf(tp.projectRow(ps[i])), expected: LABEL[kind](lang)(d) }))
  assert.deepEqual(seen.map((s) => [s.row, s.label]), seen.map((s) => [s.row, s.expected]))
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
      assert.ok(!truthy(mark.props.disabled), 'still clickable')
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
caseTest('SPS-NAME-BVA-01', 'duplicate names', 'equal names get the shortest distinguishing parent-path suffix (Alpha/Docs vs Beta/Docs; A/X/Notes vs B/X/Notes); unique names stay plain, an archived namesake does not count; title is always the full path', async (c) => {
  const ps = [
    project('adocs', 'Docs', { project_path: 'Alpha/Docs', parent_project_id: 'p_alpha' }),
    project('bdocs', 'Docs', { project_path: 'Beta/Docs', parent_project_id: 'p_beta' }),
    project('axnotes', 'Notes', { project_path: 'A/X/Notes', parent_project_id: 'p_ax' }),
    project('bxnotes', 'Notes', { project_path: 'B/X/Notes', parent_project_id: 'p_bx' }),
    project('solo', 'Solo', { project_path: 'Gamma/Solo', parent_project_id: 'p_gamma' }),
    project('unique', 'Unique', { project_path: 'New/Unique', parent_project_id: 'p_new' }),
    project('oldunique', 'Unique', { project_path: 'Old/Unique', parent_project_id: 'p_old', archived: true }),
  ]
  const tp = await readyPage(c, ps)
  const expected = { adocs: 'Alpha/Docs', bdocs: 'Beta/Docs', axnotes: 'A/X/Notes', bxnotes: 'B/X/Notes' }
  for (const [key, name] of Object.entries(expected)) {
    const row = tp.row('p_sps_' + key)
    assert.ok(textOf(row).includes(name), key + ' shows ' + name + ': ' + show(textOf(row)))
  }
  assert.ok(!textOf(tp.row('p_sps_solo')).includes('Gamma/'), 'a unique name has no prefix')
  assert.ok(textOf(tp.row('p_sps_solo')).includes('Solo'))
  assert.ok(textOf(tp.row('p_sps_unique')).includes('Unique'))
  assert.ok(!textOf(tp.row('p_sps_unique')).includes('New/'), 'an archived namesake does not force a prefix')
  for (const p of ps.filter((x) => !x.archived)) assert.equal(tp.projectRow(p).props[H.title], p.project_path, p.id + ' title')
})

// ------------------------------------------------------------------------------------------------ B: rail and keyboard
for (const lang of LANGS) {
  caseTest('SPS-RAIL-EP-01', lang, '(' + lang + ') rail: the same rows in the same order as icon-only buttons (no text) named by aria-label (main ' + show(COPY[lang].main) + '), with the same data attributes and aria-current', async (c) => {
    const ps = [project('a', 'Alpha'), project('b', 'Beta'), project('s', 'Booting', { projectSessionStatus: PROJECT_STATUS.starting })]
    const tp = await readyPage(c, ps, { lang, activity: { [sid('b')]: NOW - MINUTE, [sid('a')]: NOW - 2 * MINUTE } })
    const wideOrder = tp.order()
    await tp.setWide(false)
    assert.equal(tp.root().props[H.list], VIEW.rail)
    assert.deepEqual(tp.order(), wideOrder, 'same rows, same order')
    const main = tp.mainRow()
    assert.equal(main.props[H.label], COPY[lang].main, 'main aria-label')
    assert.equal(main.props[H.nav], NAV_WORD.fishball)
    assert.equal(main.props[H.session], MAIN)
    for (const p of ps.slice(0, 2)) {
      const row = tp.projectRow(p)
      assert.equal(row.tag, 'button')
      assert.equal(row.props[H.label], p.name, p.id + ' aria-label')
      assert.deepEqual(texts(row), [], p.id + ' is icon-only')
      assert.equal(row.props[H.session], p.projectSessionId)
      assert.equal(row.props[H.project], p.id)
      assert.equal(row.props[H.kind], KIND.project)
    }
    assert.equal(tp.projectRow(ps[2]).props.disabled, true, 'starting stays disabled in the rail')
    assert.deepEqual(tp.currentKeys(), [KIND.main])
    await tp.press(tp.projectRow(ps[0]))
    assert.equal(tp.current(), ps[0].projectSessionId, 'a rail row opens its session')
    assert.deepEqual(tp.currentKeys(), [ps[0].id])
  })
}

caseTest('SPS-KEY-EP-01', 'native buttons', 'every row is a native <button> (Tab focus, Enter / Space activate): none removed from the tab order (tabIndex -1)', async (c) => {
  const tp = await readyPage(c, [project('a', 'Alpha'), project('s', 'Booting', { projectSessionStatus: PROJECT_STATUS.starting })])
  const rowish = below(tp.root()).filter((n) => n.props?.[H.kind] !== undefined)
  assert.ok(rowish.length >= 3, 'rows drawn')
  for (const row of rowish) {
    assert.equal(row.tag, 'button', tp.keyOf(row) + ' is a button')
    assert.notEqual(Number(row.props.tabIndex ?? 0), -1, tp.keyOf(row) + ' tabIndex')
  }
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
/** fishball-ui's sidebar strip with an optional fishballPageView stand-in; its SessionList records its props. */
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
  const mount = async (wide) => {
    mounts += 1
    const key = 'fbtest-sps-strip-' + mounts
    await p.mount(key, SIDEBAR.slot, { wide, expandSidebar() {} })
    await p.deliver(SIDEBAR.streamTopic, await stripFrame([{ i: 0, state: U09.state.connected }, { i: 1, state: U09.state.failed }]))
    return findAll(p.world.shim.treeOf(key), () => true)
  }
  const errors = () => [...p.world.errors.map((e) => String(e?.stack ?? e)), ...p.world.failedFibers.map((f) => 'failed fiber ' + f)]
  return { p, seen, mount, errors }
}
for (const [label, wide, word] of [['wide', true, VIEW.list], ['rail', false, VIEW.rail]]) {
  caseTest('SPS-STRIP-EP-01', label, label + ': with fishballPageView.SessionList the strip occupant draws one target list [data-fishball-targets=' + word + '] first, then [data-fishball-sessions=' + word + '] below it, passing {wide, expandSidebar}', async (c) => {
    const s = await stripWith(c, { view: 'component' })
    const nodes = await s.mount(wide)
    const targets = nodes.filter((n) => n.props?.[H.targets] !== undefined)
    assert.equal(targets.length, 1, 'one target list (no second copy)')
    assert.equal(targets[0].props[H.targets], word)
    const sessions = nodes.filter((n) => n.props?.[H.list] !== undefined)
    assert.equal(sessions.length, 1, 'one Project sessions list')
    assert.equal(sessions[0].props[H.list], word, 'SessionList got wide=' + wide)
    const at = nodes.indexOf(sessions[0])
    const targetRows = nodes.filter((n) => n.props?.[H.target] !== undefined)
    assert.ok(targetRows.length > 0, 'the target rows are drawn')
    assert.ok(nodes.indexOf(targets[0]) < at && targetRows.every((n) => nodes.indexOf(n) < at), 'targets come first, then the sessions list')
    assert.ok(s.seen.length > 0 && s.seen.every((x) => x.wide === wide && x.expand === 'function'), 'SessionList props: ' + show(s.seen))
    assert.deepEqual(s.errors(), [])
  })
}
for (const [label, view] of [['no page service', undefined], ['SessionList missing', {}], ['SessionList not a component', { [SERVICE.list]: 'not a component' }]]) {
  caseTest('SPS-STRIP-EP-02', label, label + ': the strip draws only its target list, as before (wide and rail), with no error', async (c) => {
    const s = await stripWith(c, { view })
    for (const [wide, word] of [[true, VIEW.list], [false, VIEW.rail]]) {
      const nodes = await s.mount(wide)
      assert.deepEqual(nodes.filter((n) => n.props?.[H.targets] !== undefined).map((n) => n.props[H.targets]), [word])
      assert.deepEqual(nodes.filter((n) => n.props?.[H.list] !== undefined), [], 'no sessions list')
    }
    assert.deepEqual(s.errors(), [])
  })
}
