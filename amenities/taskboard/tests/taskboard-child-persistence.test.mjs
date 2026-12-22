// Child Project board persistence and the Back button (taskboard-child-persistence, task t_e9a1064b, Scheme B), written
// from the owner-approved requirements alone (black-box over the rendered Task board tab, its conversation-header
// checklist entry and DSH's right-sidebar controller double): every entry into a Project session opens its board once
// (A1-A9), a Project session's own board offers Back to its parent's session instead of Open Project session (B1-B7),
// Home tiles are unchanged (C), and every entry shows the session's board at its root although DSH keeps a visited tab
// body mounted while its session is off screen (D: R1-R8, `scene` with `kept`). EP / BVA / DT / ST.
import assert from 'node:assert/strict'
import { caseTest } from 'fishball-test-helpers/cases'
import { findAll, textOf } from 'fishball-test-helpers/react-shim'
import { deferred, sleep } from 'fishball-test-helpers/wait'
import { DIR, FIXTURE, HARNESS, HOME, V3 } from './view/constants.mjs'
import { boardTab, task } from './view/page.mjs'
import { TBUI } from './view/tbui-constants.mjs'
import { callShape, callsTo, installPageView, mountHeaderEntry, okJson, patchedFrame, refused, tbuiFrame, tbuiProject } from './view/tbui-page.mjs'
import { accessibleName, formFields, inputValue, norm, show, truthy } from './view/tbui-readers.mjs'
import { parentsOf, sectionToggle, tilesOf, zoneOf } from './view/board-readers.mjs'
import { cascadeOf } from './view/css-cascade.mjs'

/** The requirement's contract (page kind, hooks, classes, copy); test data, not read from the client. */
const TCP = Object.freeze({
  kind: 'fishball-taskboard',
  /** Every way a sidebar controller could be asked to show something; only openTab(kind) is allowed (A8). */
  openers: Object.freeze(['openTab', 'openResource', 'openContent', 'open', 'reveal']),
  hook: Object.freeze({ action: 'data-fishball-action', backTarget: 'data-fishball-back-target', projectLine: 'data-fishball-project-line', foreign: 'data-fishball-foreign' }),
  action: Object.freeze({ back: 'back-session', open: 'open-project-session', retryStart: 'retry-start' }),
  cls: Object.freeze({ backLabel: 'fb-tb-back-label' }),
  chevronLeft: /chevron.?left/i,
  copy: Object.freeze({
    en: Object.freeze({
      backTo: (name) => 'Back to ' + name, main: 'Main session',
      unavailable: 'Not done: this Project session is not available right now.',
      starting: (name) => name + '’s Project session is starting. Open it again once it is ready.',
      startFailed: (name) => name + '’s Project session has not started. Retry start, then open it.',
      noSession: (name) => 'Not done: ' + name + ' has no Project session to open.',
      retry: 'Retry', retryStart: 'Retry start',
    }),
    zh: Object.freeze({ backTo: (name) => '返回' + name, main: '主会话', unavailable: '未完成：该项目会话当前不可用。' }),
  }),
  sid: Object.freeze({ foreign: 'session-fbtest-tcp-foreign' }),
  /** BVA: a parent name far longer than the strip (the visible label ellipsizes, the title keeps it whole). */
  longName: 'Release engineering shelf with a very long Project name that cannot fit in the narrow task board strip at all',
  missingParent: 'p_tcp_gone',
  /** What the owner typed over the procedure's name (R8). */
  draftName: 'fbtest tcp half-typed name',
  /** R3: the first entry, and two later ones. */
  rounds: Object.freeze([1, 2, 3]),
  /** L1-L4: the strip hook, the narrow-board breakpoint (inclusive) with the widths around it, a usual width, Home's title gap. */
  strip: Object.freeze({
    hook: 'data-fishball-project-strip', archive: 'archive-project',
    narrow: Object.freeze([379, 380]), wide: Object.freeze([381, 480]), homeGapPx: 12,
  }),
  /** L2's BVA on the parent's name: short, about as long as the slot, far longer, one unbroken word, CJK. */
  parentNames: Object.freeze({
    short: 'A', 'about the slot': 'Desktop release', 'very long': 'Release engineering shelf with a very long Project name that cannot fit in the narrow task board strip at all',
    'long unbroken': 'releaseengineeringshelfwithoutasinglebreakopportunityanywhereinitsname', CJK: '桌面版发布与文档站点以及接口示例的年度整理项目',
  }),
})

// ------------------------------------------------------------------------------- the fixture (test data)
const DEFAULT = tbuiProject(TBUI.defaultId, TBUI.defaultName, { isDefault: true, icon: 'folder' })
const release = tbuiProject('p_tcp_release', 'release', { icon: 'rocket', running: true })
const docs = tbuiProject('p_tcp_docs', 'docs', { parent: release, icon: 'book' })
const api = tbuiProject('p_tcp_api', 'api', { parent: docs, icon: 'flag' })
const notes = tbuiProject('p_tcp_notes', 'notes', { parent: DEFAULT, icon: 'wrench' })
const orphan = tbuiProject('p_tcp_orphan', 'orphan', { icon: 'flask' })
const startBay = tbuiProject('p_tcp_start', 'Starting bay', { icon: 'book', status: 'starting' })
const startKid = tbuiProject('p_tcp_start_kid', 'Start kid', { parent: startBay })
const failBay = tbuiProject('p_tcp_fail', 'Failed bay', { icon: 'wrench', status: 'start-failed' })
const failKid = tbuiProject('p_tcp_fail_kid', 'Fail kid', { parent: failBay })
const shelf = tbuiProject('p_tcp_shelf', 'Shelf', { icon: 'flag', archived: true })
const shelfKid = tbuiProject('p_tcp_shelf_kid', 'Shelf kid', { parent: shelf })
const bare = tbuiProject('p_tcp_bare', 'Bare bay', { icon: 'flask', legacy: true })
const bareKid = tbuiProject('p_tcp_bare_kid', 'Bare kid', { parent: bare })
const longParent = tbuiProject('p_tcp_long', TCP.longName, { icon: 'book' })
const longKid = tbuiProject('p_tcp_long_kid', 'Long kid', { parent: longParent })
const ALL = [DEFAULT, release, docs, api, notes, orphan, startBay, startKid, failBay, failKid, shelf, shelfKid, bare, bareKid, longParent, longKid]
/** One open task in each of release, docs and api, so main's board reaches their places through a task row. */
const TASKS = () => [task(1, { project: release }), task(2, { project: docs }), task(3, { project: api })]
/** The board frame; orphan's parent points at a Project the board does not hold. */
function frameOf(revision = 1, { more = [], procedures = [], projects = [] } = {}) {
  const frame = tbuiFrame([...TASKS(), ...more], [...ALL, ...projects], { revision, procedures })
  return { ...frame, projects: frame.projects.map((p) => (p.id === orphan.id ? { ...p, parent_project_id: TCP.missingParent } : p)) }
}
/** A closed task of docs, so its page has a Done section. */
const DONE = task(4, { project: docs, status: V3.closed[0] })
/** One global procedure, listed by every board's library. */
const LIBRARY = Object.freeze({ id: 'pr_tcp_library', project_id: null, name: 'fbtest tcp procedure', version: 1, createdAt: 1, updatedAt: 1, scope: null, tasks_using: 0, stages: [{ steps: [{ name: 'fbtest step', instruction: '', review: false, autoJudge: '' }] }] })
const verified = (sid) => (call) => ({ status: TBUI.http.ok, json: { ok: true, projectId: new URL(call.url).searchParams.get('projectId'), sessionId: sid } })

// ------------------------------------------------------------------------------- DSH's right-sidebar controller double
/**
 * sidebarRight as DSH offers it: openTab(kind) plus the other openers (recorded, so any non-openTab call is seen) and,
 * unless `mounted` is false, the observable `mounted` {subscribe, getSnapshot} answering the on-screen session.
 */
function sidebarDouble({ mounted = true, onScreen } = {}) {
  const listeners = new Set()
  const state = { onScreen, calls: [], collapsed: new Set() }
  const service = Object.fromEntries(TCP.openers.map((name) => [name, (...args) => { state.calls.push([name, ...args]); state.collapsed.delete(state.onScreen) }]))
  if (mounted) service.mounted = { subscribe(listener) { listeners.add(listener); return () => { listeners.delete(listener) } }, getSnapshot: () => state.onScreen }
  return {
    service, state,
    opens: () => state.calls.filter(([name]) => name === 'openTab').length,
    /** The on-screen session changes (DSH switches the conversation). */
    show(sessionId) { state.onScreen = sessionId; for (const listener of [...listeners]) listener() },
    /** A notification with the snapshot unchanged. */
    ping() { for (const listener of [...listeners]) listener() },
    /** The owner collapses `sessionId`'s column (any open expands the on-screen session's again). */
    collapse(sessionId) { state.collapsed.add(sessionId) },
    /** Where `sessionId`'s kept tab body is (page.mjs keepSession). */
    placeOf: (sessionId) => ({ onScreen: state.onScreen === sessionId, expanded: !state.collapsed.has(sessionId) }),
  }
}

/**
 * One page: the Task board tab mounted on `onScreen` (or main), the header entry mounted for `onScreen`, the page view
 * service (unless `service` is false) and the first frame (unless `deliver` is false). `kept`: sessions are visited as
 * under keepMounted (`visit`) instead of one body remounted per session (`arrive`); `dom`: page elements, for focus.
 */
async function scene(c, { onScreen, frame = frameOf(), deliver = true, mounted = true, service = true, lang = 'en', kept = false, dom = false } = {}) {
  const sidebar = sidebarDouble({ mounted, onScreen })
  const tab = await boardTab(c, { open: null, lang, sessionId: onScreen ?? FIXTURE.manager, sidebarRight: sidebar.service, dom })
  const pageView = service ? installPageView(tab) : null
  const s = { tab, pageView, sidebar, header: onScreen && !kept ? mountHeaderEntry(tab, onScreen) : null, headers: new Map() }
  if (kept) { await tab.unmount(); await visit(s, onScreen) }
  await tab.settle()
  if (deliver) await tab.deliver(frame)
  return s
}
/**
 * DSH brings session `sid` on screen: its header entry mounted and its column's tab body drawn for it. `screen-first`
 * switches the on-screen session before mounting; `mount-first` mounts the entry and body, then switches.
 */
async function arrive(s, sid, order = 'screen-first') {
  s.header?.unmount()
  if (order === 'screen-first') { s.sidebar.show(sid); await s.tab.settle() }
  await s.tab.remount(sid)
  s.header = sid ? mountHeaderEntry(s.tab, sid) : null
  if (order === 'mount-first') s.sidebar.show(sid)
  await s.tab.settle()
}
/**
 * DSH brings session `sid` on screen under keepMounted: only the on-screen session changes. Its own tab body and header
 * entry are mounted on the first visit and stay mounted (off screen) ever after, so its board keeps its React state.
 */
async function visit(s, sid) {
  s.sidebar.show(sid)
  await s.tab.keepSession(sid, () => s.sidebar.placeOf(sid))
  if (!s.headers.has(sid)) s.headers.set(sid, mountHeaderEntry(s.tab, sid))
  await s.tab.settle()
}
/** Press `control`, which must open Project `to`'s session and nothing else; DSH then brings that session on screen. */
async function enterBy(s, control, to, label) {
  s.tab.answer(TBUI.route.session, verified(to.projectSessionId))
  const opened = s.pageView.openCalls.length
  await s.tab.press(control, label)
  assert.deepEqual(s.pageView.openCalls.slice(opened).map((call) => call.projectId), [to.id], label + ' opens ' + to.name + '\'s session, once')
  await visit(s, to.projectSessionId)
}
const tileOf = (s, p) => tilesOf(s.tab).find((n) => String(n.props?.[V3.hook.project]) === p.id)
const libraryRow = (s) => s.tab.byAttr(DIR.procedure, LIBRARY.id)[0]
/** The board's Procedures button, then its library. */
async function openLibrary(s) {
  await s.tab.press(s.tab.action(DIR.action.procedures)[0], 'Procedures')
  assert.ok(libraryRow(s), 'the procedure library')
}
const inBoardBack = (s) => s.tab.press(s.tab.action(DIR.action.back)[0], 'the board\'s own Back')
const draftField = (s) => formFields(s.tab).find((n) => inputValue(n) === TCP.draftName)
/** The editor of LIBRARY from the board on screen, its name half-typed and unsaved. */
async function startDraft(s) {
  await openLibrary(s)
  await s.tab.press(libraryRow(s), 'the procedure')
  await s.tab.type(formFields(s.tab).find((n) => inputValue(n) === LIBRARY.name), TCP.draftName)
  assert.ok(draftField(s), 'the draft is in the editor')
}
/** Main's board is at its top: Home, no level above it. */
function assertHome(s, label) {
  assert.ok(onHome(s.tab), label + ': main shows Home, but the board shows ' + show(placeOf(s.tab)))
  assert.equal(s.tab.byAttr(V3.hook.breadcrumb).length, 0, label + ': no directory on Home')
}
/** Notes' session (parent Default) → its Back, which returns to main → main on screen. */
async function backToMain(s) {
  await visit(s, notes.projectSessionId)
  const returned = s.pageView.backCalls
  await pressBack(s, 'Back to main')
  assert.equal(s.pageView.backCalls, returned + 1, 'one return to main')
  await visit(s, FIXTURE.manager)
}
/** Press the board rows of `chain` in turn: each browses the board in place. */
async function browse(s, ...chain) {
  for (const p of chain) {
    await s.tab.press(s.tab.folder(p.id), p.name + ' row')
    assertPlace(s, browsedAt(p), 'after the ' + p.name + ' row')
  }
}

// ------------------------------------------------------------------------------- readers
const classesOf = (n) => String(n?.props?.className ?? '').split(/\s+/).filter(Boolean)
const heading = (tab) => norm(textOf(findAll(tab.tree(), (n) => n.tag === 'h2')[0] ?? { children: [] }))
const backs = (tab) => tab.action(TCP.action.back)
const opensOf = (tab) => tab.action(TCP.action.open)
const projectLines = (tab) => tab.byAttr(TCP.hook.projectLine)
const lineText = (tab) => norm(projectLines(tab).map(textOf).join(' '))
const lineButton = (tab, label) => findAll(projectLines(tab), (n) => n.tag === 'button' && accessibleName(tab, n) === label)[0]
const lookups = (tab, from = 0) => callsTo(tab, TBUI.route.session, from)
const lookupIds = (tab, from = 0) => lookups(tab, from).map((call) => new URL(call.url).searchParams.get('projectId'))
const onHome = (tab) => Boolean(zoneOf(tab, HOME.zone.projects))
/** Every sidebar call so far was openTab('fishball-taskboard'), and there were `n` of them. */
function assertOpens(s, n, label) {
  assert.deepEqual(s.sidebar.state.calls, Array(n).fill(['openTab', TCP.kind]), label + ': ' + n + ' openTab(' + TCP.kind + ') and no other sidebar call: ' + show(s.sidebar.state.calls))
}
function assertClean(tab, label) {
  assert.deepEqual([tab.world.errors, tab.world.failedFibers], [[], []], label + ': no page error or failed fiber')
}
/** What the on-screen board shows: its current level, and the session buttons it offers. */
const placeOf = (tab) => ({ board: heading(tab), back: backs(tab).map((n) => accessibleName(tab, n)), open: opensOf(tab).map((n) => accessibleName(tab, n)) })
/** Session board of `p` at its own Project: Back to its direct parent (none for a root Project), no Open. */
const rootOf = (p) => ({ board: p.name, back: p.parent ? [TCP.copy.en.backTo(p.parent.id === DEFAULT.id ? TCP.copy.en.main : p.parent.name)] : [], open: [] })
/** A board browsed in place to `p`, which is not its session's own Project. */
const browsedAt = (p) => ({ board: p.name, back: [], open: [TBUI.label.openSession] })
const assertPlace = (s, place, label) => assert.deepEqual(placeOf(s.tab), place, label + ': the board shows ' + show(placeOf(s.tab)) + ', expected ' + show(place))
// ------------------------------------------------------------------------------- the Project strip's declared layout (L1-L4)
/** What decides where a box and its items go (declared values: the harness has no layout engine here). */
const LAYOUT = Object.freeze(['display', 'flex-direction', 'flex-wrap', 'justify-content', 'align-items', 'align-self', 'order', 'row-gap', 'column-gap', 'flex-grow', 'flex-shrink', 'flex-basis', 'width', 'min-width', 'max-width', 'height', 'box-sizing',
  ...['margin', 'padding'].flatMap((box) => ['top', 'right', 'bottom', 'left'].map((side) => box + '-' + side))])
const layoutOf = (css, node) => Object.fromEntries(LAYOUT.map((name) => [name, css(node, name) ?? null]))
const PX = /^\d+(\.\d+)?px$/
const FULL = '100%'
const childrenOf = (node) => node.children.filter((n) => typeof n !== 'string')
/** From `node` up to, not including, `top`. */
function pathUp(parents, node, top) { const out = []; for (let at = node; at !== top; at = parents.get(at)) { assert.ok(at, 'inside its container'); out.push(at) } return out }
/** The nearest element holding both nodes. */
function holderOf(parents, a, b) { const above = new Set(); for (let at = a; at; at = parents.get(at)) above.add(at); let at = b; while (at && !above.has(at)) at = parents.get(at); return at }
/**
 * The strip on screen with the board `width` px wide: the strip, the actions box (what holds the session button and
 * Archive) and the slot (the actions' item that is, or holds, the session button).
 */
function stripAt(s, width) {
  const css = cascadeOf(s.tab, width)
  const parents = parentsOf(s.tab)
  const [strip, ...more] = s.tab.byAttr(TCP.strip.hook)
  const [button, ...others] = [...backs(s.tab), ...opensOf(s.tab)]
  const [archive] = s.tab.action(TCP.strip.archive)
  assert.ok(strip && button && archive && !more.length && !others.length, 'one strip with one session button and Archive')
  const actions = holderOf(parents, button, archive)
  assert.ok(actions !== strip && pathUp(parents, actions, strip).length === 1, 'the actions are one item of the strip')
  return { css, parents, strip, actions, button, archive, slot: pathUp(parents, button, actions).at(-1) }
}
/** The slot's size in the actions row, and what could grow or shrink it. */
function slotOf({ css, slot }) {
  const basis = css(slot, 'flex-basis')
  return { size: basis === 'auto' ? css(slot, 'width') : basis, grow: css(slot, 'flex-grow'), shrink: css(slot, 'flex-shrink') }
}
function assertFixed(slot, label) {
  assert.ok(PX.test(slot.size) && Number(slot.grow) === 0 && Number(slot.shrink) === 0, label + '\'s slot is not a fixed px length that neither grows nor shrinks: ' + show(slot))
}
/** Open Project session as DSH's Button sizes itself: nothing of the board's declares its box. */
const NATURAL = Object.freeze({
  'flex-grow': '0', 'flex-shrink': '1', 'flex-basis': 'auto', width: 'auto', 'min-width': 'auto', 'max-width': 'none', height: 'auto', order: '0', 'align-self': 'auto',
  'overflow-x': 'visible', 'overflow-y': 'visible', 'white-space': 'normal',
})
const declared = (css, node, names) => Object.fromEntries(names.map((name) => [name, css(node, name)]))
/** How a text is laid on its line: ONE_LINE, or PLAIN (it wraps, nothing is cut). */
const LINE = Object.freeze(['white-space', 'overflow-x', 'text-overflow'])
const ONE_LINE = Object.freeze({ 'white-space': 'nowrap', 'overflow-x': 'hidden', 'text-overflow': 'ellipsis' })
const PLAIN = Object.freeze({ 'white-space': 'normal', 'overflow-x': 'visible', 'text-overflow': 'clip' })
/** The innermost element under `root` (itself included) whose whole text is `text`. */
const holding = (root, text) => findAll([root], (n) => norm(textOf(n)) === text).at(-1)
/** The title row's h2 text `name`: how its line is laid, and whether each box up to the row can be narrower than it. */
function titleLine(s, width, name) {
  const css = cascadeOf(s.tab, width)
  const parents = parentsOf(s.tab)
  const [h2] = findAll(s.tab.tree(), (n) => n.tag === 'h2')
  const text = holding(h2, name)
  assert.ok(text, 'the title holds the whole name: ' + show(norm(textOf(h2))))
  const row = pathUp(parents, h2, s.tab.byAttr(HOME.hook.sticky)[0]).at(-1)
  const boxes = pathUp(parents, text, row)
  return { row: css(row, 'flex-wrap'), line: declared(css, text, LINE), canShrink: boxes.every((n) => css(n, 'flex-shrink') !== '0' && (css(n, 'overflow-x') !== 'visible' || Number.parseFloat(css(n, 'min-width')) === 0)) }
}
/** The px between the title row and `next` (default: whatever the header draws under it): the header's gap and the boxes' own edges. */
function titleGap(s, width, next) {
  const css = cascadeOf(s.tab, width)
  const parents = parentsOf(s.tab)
  const [h2] = findAll(s.tab.tree(), (n) => n.tag === 'h2')
  const header = s.tab.byAttr(HOME.hook.sticky)[0]
  const title = pathUp(parents, h2, header).at(-1)
  const below = childrenOf(header)[childrenOf(header).indexOf(title) + 1]
  const boxes = pathUp(parents, next ?? below, header)
  assert.equal(boxes.at(-1), below, 'nothing is drawn between them')
  const [, ...around] = boxes
  const px = [css(header, 'row-gap'), css(title, 'margin-bottom'), css(title, 'padding-bottom'), ...boxes.map((n) => css(n, 'margin-top')), ...around.map((n) => css(n, 'padding-top'))]
  assert.ok(px.every((v) => v === '0' || PX.test(v)), 'px lengths: ' + show(px))
  return px.reduce((sum, v) => sum + Number.parseFloat(v), 0)
}
/** Back did nothing on the page: no back(), no Project session opened, still `p`'s own board. */
function assertStayed(s, p, label, opened = 0) {
  if (s.pageView) {
    assert.equal(s.pageView.backCalls, 0, label + ': no back()')
    assert.equal(s.pageView.openCalls.length, opened, label + ': openProjectSession calls')
  }
  assert.equal(heading(s.tab), p.name, label + ': still ' + p.name + '\'s board')
}
/** Press `p`'s Back on its own board (it must be there and enabled). */
async function pressBack(s, label = 'Back') {
  const [button] = backs(s.tab)
  assert.ok(button, label + ': a back-session button')
  await s.tab.press(button, label)
}

export function registerTaskboardChildPersistence() {
  // ================================================================ A1 / A4 / A5: an entry by session kind
  const KINDS = [
    ['root Project (release)', release.projectSessionId, 1, 1],
    ['non-root Project (api, grandchild of release)', api.projectSessionId, 1, 1],
    ['Project whose parent is Default (notes)', notes.projectSessionId, 1, 1],
    ['a starting Project\'s session', startBay.projectSessionId, 1, 1],
    ['main (managerSessionId)', FIXTURE.manager, 0, 1],
    ['a foreign session', TCP.sid.foreign, 0, 0],
  ]
  for (const order of ['screen-first', 'mount-first']) {
    for (const [label, sid, opens, buttons] of KINDS) {
      caseTest('TCP-01', label + ' (' + order + ')', 'A1/A4/A5 DT (' + label + ', ' + order + '): with the board loaded and nothing on screen, the session comes on screen: openTab(' + TCP.kind + ') is called ' + opens + ' time(s) and nothing else; its header entry draws ' + buttons + ' checklist button(s)', async (c) => {
        const s = await scene(c)
        assertOpens(s, 0, 'nothing on screen')
        await arrive(s, sid, order)
        assertOpens(s, opens, label)
        assert.equal(s.header.buttons().length, buttons, 'header checklist buttons')
        if (buttons === 0) assert.equal(s.tab.byAttr(TCP.hook.foreign).length, 1, 'the foreign note in the tab')
        assertClean(s.tab, label)
      })
    }
  }

  // ================================================================ A2: at most one open per entry
  caseTest('TCP-02', 'staying in the session never re-opens', 'A2 ST on api\'s session after its entry opened the board once: new board frames, the tab body unmounted (column collapsed) and mounted again, the header entry remounted, a mounted notification with the same session and a repeated switch to the same session call openTab no more (still 1)', async (c) => {
    const s = await scene(c, { onScreen: api.projectSessionId })
    assertOpens(s, 1, 'entry')
    await s.tab.deliver(patchedFrame(s.tab, release.id, { running: false }, 2))
    await s.tab.deliver(patchedFrame(s.tab, api.id, { name: 'api' }, 3))
    assertOpens(s, 1, 'new frames')
    await s.tab.unmount()
    await s.tab.remount(api.projectSessionId)
    assertOpens(s, 1, 'tab body collapsed and expanded')
    s.header.unmount()
    s.header = mountHeaderEntry(s.tab, api.projectSessionId)
    await s.tab.settle()
    assertOpens(s, 1, 'header remounted')
    s.sidebar.ping()
    s.sidebar.show(api.projectSessionId)
    await s.tab.settle()
    assertOpens(s, 1, 'same-session notifications')
    assert.equal(heading(s.tab), api.name, 'still api\'s board')
    assertClean(s.tab, 'staying')
  })

  // ================================================================ A3 / A4 / A8: leaving and coming back
  caseTest('TCP-03', 'each new entry opens again; one board re-rooted', 'A3/A4/A8 ST: api → main → api → docs → api → foreign → api → nothing on screen → api: each Project entry adds one openTab (1, 1, 2, 3, 4, 4, 5, 5, 6), main and the foreign session add none; the one tab body shows api\'s board on api, docs\' on docs, Home on main and the foreign note elsewhere; every sidebar call is openTab(' + TCP.kind + ')', async (c) => {
    const s = await scene(c)
    const steps = [
      [api.projectSessionId, 1, () => assert.equal(heading(s.tab), api.name, 'api\'s board')],
      [FIXTURE.manager, 1, () => assert.ok(onHome(s.tab), 'main shows Home')],
      [api.projectSessionId, 2, () => assert.equal(heading(s.tab), api.name, 'api\'s board again')],
      [docs.projectSessionId, 3, () => assert.equal(heading(s.tab), docs.name, 'docs\' board')],
      [api.projectSessionId, 4, () => assert.equal(heading(s.tab), api.name, 'api\'s board after docs')],
      [TCP.sid.foreign, 4, () => assert.equal(s.tab.byAttr(TCP.hook.foreign).length, 1, 'the foreign note')],
      [api.projectSessionId, 5, () => assert.equal(heading(s.tab), api.name, 'api after the foreign session')],
      [undefined, 5, () => {}],
      [api.projectSessionId, 6, () => assert.equal(heading(s.tab), api.name, 'api after nothing on screen')],
    ]
    for (const [sid, opens, check] of steps) {
      if (sid === undefined) { s.header?.unmount(); s.header = null; s.sidebar.show(undefined); await s.tab.settle() } else await arrive(s, sid)
      assertOpens(s, opens, 'on ' + String(sid))
      check()
    }
    assertClean(s.tab, 'switching')
  })

  // ================================================================ A6: the board arrives after the session
  for (const [label, sid] of [['root Project', release.projectSessionId], ['non-root Project', api.projectSessionId]]) {
    caseTest('TCP-04', label, 'A6 ST (' + label + '): the session is on screen (tab body and header mounted) before any board frame: no openTab; the first frame opens it once; later frames do not open again', async (c) => {
      const s = await scene(c, { onScreen: sid, deliver: false })
      assertOpens(s, 0, 'before the board')
      await s.tab.deliver(frameOf(1))
      assertOpens(s, 1, 'the board arrived')
      await s.tab.deliver(frameOf(2))
      await s.tab.deliver(frameOf(3))
      assertOpens(s, 1, 'later frames')
    })
  }

  // ================================================================ A7: the header checklist re-opens in place
  for (const [label, sid, entryOpens] of [['api\'s Project session', api.projectSessionId, 1], ['main', FIXTURE.manager, 0]]) {
    caseTest('TCP-05', label, 'A7 EP (' + label + '): after the entry (' + entryOpens + ' auto-open), each press of the header checklist button calls openTab(' + TCP.kind + ') once more and nothing else', async (c) => {
      const s = await scene(c, { onScreen: sid })
      assertOpens(s, entryOpens, 'entry')
      const [checklist] = s.header.buttons()
      assert.ok(checklist, 'the checklist button')
      await s.tab.press(checklist, 'checklist')
      assertOpens(s, entryOpens + 1, 'first press')
      await s.tab.press(s.header.buttons()[0], 'checklist again')
      assertOpens(s, entryOpens + 2, 'second press')
    })
  }

  // ================================================================ A9: DSH without `mounted`
  caseTest('TCP-06', 'no mounted observable', 'A9: a sidebarRight without `mounted`: arriving on api\'s and release\'s Project sessions, frames and remounts call no openTab and throw nothing; the header checklist still opens the board when pressed', async (c) => {
    const s = await scene(c, { onScreen: api.projectSessionId, mounted: false })
    await s.tab.deliver(frameOf(2))
    await arrive(s, release.projectSessionId)
    await arrive(s, api.projectSessionId)
    assertOpens(s, 0, 'no auto-open')
    assert.equal(heading(s.tab), api.name, 'api\'s board still drawn')
    assertClean(s.tab, 'without mounted')
    await s.tab.press(s.header.buttons()[0], 'checklist')
    assertOpens(s, 1, 'the checklist still opens')
  })

  // ================================================================ B1-B3: the own place's strip
  const OWN = [
    ['grandchild api (parent docs)', api, docs, null],
    ['child docs (parent release)', docs, release, null],
    ['notes (parent Default)', notes, DEFAULT, 'main'],
    ['child of a starting Project', startKid, startBay, null],
    ['child of a start-failed Project', failKid, failBay, null],
    ['child of an archived Project', shelfKid, shelf, null],
    ['child of a sessionless (legacy) Project', bareKid, bare, null],
    ['root Project release', release, undefined, null],
    ['root Project starting bay', startBay, undefined, null],
    ['parent id naming no Project (orphan)', orphan, undefined, null],
  ]
  for (const lang of ['en', 'zh']) {
    for (const [label, own, parent, kind] of OWN) {
      const expected = parent === undefined ? null : TCP.copy[lang].backTo(kind === 'main' ? TCP.copy[lang].main : parent.name)
      caseTest('TCP-10', label + ' ' + lang, '(' + lang + ') B1-B3 DT (' + label + '): on ' + own.name + '\'s own Project-session board (rooted at it) there is no open-project-session button; ' + (expected ? 'one native back-session button with data-fishball-back-target=' + parent.id + ', aria-label and title "' + expected + '", a left chevron icon and a .' + TCP.cls.backLabel + ' label holding that text' : 'no back-session button'), async (c) => {
        const s = await scene(c, { onScreen: own.projectSessionId, lang })
        assert.equal(heading(s.tab), own.name, 'rooted at ' + own.name)
        assert.deepEqual(opensOf(s.tab), [], 'no Open Project session for the session\'s own Project')
        const found = backs(s.tab)
        if (!expected) { assert.deepEqual(found, [], 'no back-session'); return }
        assert.equal(found.length, 1, 'one back-session')
        const [button] = found
        assert.equal(button.tag, 'button', 'a native button')
        assert.equal(String(button.props[TCP.hook.backTarget]), parent.id, 'its target is the direct parent')
        assert.equal(button.props['aria-label'], expected, 'aria-label')
        assert.equal(button.props.title, expected, 'title')
        assert.ok(button.props.disabled !== true, 'enabled')
        assert.ok(findAll([button], (n) => n.tag === 'svg' && Object.values(n.props ?? {}).some((v) => typeof v === 'string' && TCP.chevronLeft.test(v))).length === 1, 'one left chevron icon')
        const labels = findAll([button], (n) => classesOf(n).includes(TCP.cls.backLabel))
        assert.equal(labels.length, 1, 'one visible label')
        assert.equal(norm(textOf(labels[0])), expected, 'the visible label text')
      })
    }
  }

  caseTest('TCP-11', 'long parent name', 'B2 BVA: a parent name far longer than the strip: the back button\'s title and aria-label carry the whole "Back to <name>"; its .' + TCP.cls.backLabel + ' label is styled to ellipsize (overflow hidden, text-overflow ellipsis, no wrapping)', async (c) => {
    const s = await scene(c, { onScreen: longKid.projectSessionId })
    const [button] = backs(s.tab)
    const expected = TCP.copy.en.backTo(TCP.longName)
    assert.deepEqual([button?.props.title, button?.props['aria-label']], [expected, expected], 'whole text in title and aria-label')
    const rules = [...s.tab.sheets().join('\n').matchAll(/([^{}]+)\{([^{}]*)\}/g)].filter(([, sel]) => sel.includes('.' + TCP.cls.backLabel)).map(([, , body]) => body.replace(/\s+/g, ''))
    const css = rules.join(';')
    assert.ok(css.includes('text-overflow:ellipsis'), 'text-overflow ellipsis: ' + show(rules))
    assert.ok(css.includes('overflow:hidden'), 'overflow hidden: ' + show(rules))
    assert.ok(css.includes('white-space:nowrap'), 'no wrapping: ' + show(rules))
  })

  caseTest('TCP-12', 'Open Project session elsewhere unchanged', 'B1/B3 EP: on docs\' own board, browsing into its child api\'s place shows api\'s open-project-session and no back-session; on main, Home has no back-session, and the docs and api places show open-project-session and no back-session', async (c) => {
    const s = await scene(c, { onScreen: docs.projectSessionId })
    await s.tab.press(s.tab.folder(api.id), 'api folder')
    assert.equal(heading(s.tab), api.name, 'api\'s place inside docs\' board')
    assert.equal(opensOf(s.tab).length, 1, 'Open Project session for the child place')
    assert.deepEqual(backs(s.tab), [], 'no back-session in a child place')
    await arrive(s, FIXTURE.manager)
    assert.ok(onHome(s.tab), 'main\'s Home')
    assert.deepEqual(backs(s.tab), [], 'no back-session on main\'s Home')
    for (const p of [docs, api]) {
      await s.tab.openProject(p.id)
      assert.equal(heading(s.tab), p.name, p.name + '\'s place on main')
      assert.equal(opensOf(s.tab).length, 1, p.name + ': Open Project session on main')
      assert.deepEqual(backs(s.tab), [], p.name + ': no back-session on main\'s board')
    }
  })

  // ================================================================ B4: Back to main
  caseTest('TCP-13', 'Back to main opens the board on that arrival only', 'B4/A4 ST from notes (parent Default): Back calls fishballPageView.back() once, with no lookup and no openProjectSession; the arrival on main that follows opens the board once (2 in all with notes\' entry); main then left for api (3) and entered again plainly adds no open (3)', async (c) => {
    const s = await scene(c, { onScreen: notes.projectSessionId })
    assertOpens(s, 1, 'notes entry')
    const from = s.tab.fetches().length
    await pressBack(s)
    assert.equal(s.pageView.backCalls, 1, 'back() once')
    assert.deepEqual(s.tab.fetches().slice(from).map((call) => call.path), [], 'no request')
    assert.deepEqual(s.pageView.openCalls, [], 'no openProjectSession')
    assertOpens(s, 1, 'nothing opened before the arrival')
    await arrive(s, FIXTURE.manager)
    assertOpens(s, 2, 'main arrival after Back opens the board')
    assert.ok(onHome(s.tab), 'main shows Home')
    await arrive(s, api.projectSessionId)
    assertOpens(s, 3, 'api entry')
    await arrive(s, FIXTURE.manager)
    assertOpens(s, 3, 'a plain main entry does not open')
  })

  const NO_BACK = [
    ['no page view service', (s) => s, 'en'],
    ['page view without back()', (s) => { delete s.tab.world.services[TBUI.pageService].back }, 'en'],
    ['back is not a function', (s) => { s.tab.world.services[TBUI.pageService].back = 'main' }, 'en'],
    ['page view without back() (zh)', (s) => { delete s.tab.world.services[TBUI.pageService].back }, 'zh'],
  ]
  for (const [label, strip, lang] of NO_BACK) {
    const copy = TCP.copy[lang].unavailable
    caseTest('TCP-14', label, 'B4 DT (' + label + '): Back on notes\' board switches nothing (no lookup, no openProjectSession, notes\' board stays) and the Project line [data-fishball-project-line] shows "' + copy + '" with a Retry button; the next main arrival does not open the board', async (c) => {
      const s = await scene(c, { onScreen: notes.projectSessionId, service: !label.startsWith('no page'), lang })
      strip(s)
      const from = s.tab.fetches().length
      await pressBack(s)
      assert.deepEqual(lookups(s.tab, from), [], 'no lookup')
      if (s.pageView) assert.deepEqual(s.pageView.openCalls, [], 'no openProjectSession')
      assert.equal(heading(s.tab), notes.name, 'notes\' board stays')
      assert.ok(lineText(s.tab).includes(copy), 'the unavailable line: ' + show(lineText(s.tab)))
      if (lang === 'en') assert.ok(lineButton(s.tab, TCP.copy.en.retry), 'a Retry button in the line')
      else assert.ok(findAll(projectLines(s.tab), (n) => n.tag === 'button').length >= 1, 'a Retry button in the line')
      assertClean(s.tab, label)
      await arrive(s, FIXTURE.manager)
      assertOpens(s, 1, 'only notes\' own entry opened')
    })
  }
  caseTest('TCP-14', 'Retry once back() exists', 'B4 ST: Back with no back() shows the unavailable line; once the page offers back(), the line\'s Retry calls it once', async (c) => {
    const s = await scene(c, { onScreen: notes.projectSessionId })
    const service = s.tab.world.services[TBUI.pageService]
    const back = service.back
    delete service.back
    await pressBack(s)
    assert.ok(lineText(s.tab).includes(TCP.copy.en.unavailable), 'the unavailable line')
    service.back = back
    await s.tab.press(lineButton(s.tab, TCP.copy.en.retry), 'Retry')
    assert.equal(s.pageView.backCalls, 1, 'Retry calls back() once')
  })

  // ================================================================ B5: Back to a non-Default parent, step by step
  caseTest('TCP-15', 'Back climbs the chain one parent at a time', 'B5/A1 ST api → docs → release: api\'s Back sends one GET project-session?projectId=docs and calls openProjectSession({projectId: docs, sessionId, name, icon}) (never release, main or back()); arriving on docs\' session opens its board (2), whose Back says "Back to release" and opens release the same way; release\'s board (3 opens) has neither back-session nor open-project-session', async (c) => {
    const s = await scene(c, { onScreen: api.projectSessionId })
    const climb = async (from, to) => {
      const [button] = backs(s.tab)
      assert.equal(button?.props['aria-label'], TCP.copy.en.backTo(to.name), from.name + ': Back to ' + to.name)
      s.tab.answer(TBUI.route.session, verified(to.projectSessionId))
      const at = s.tab.fetches().length
      const opened = s.pageView.openCalls.length
      await s.tab.press(button, from.name + ' Back')
      assert.deepEqual(s.tab.fetches().slice(at).map((call) => [call.method, call.path, new URL(call.url).search]), [['GET', TBUI.route.session, '?projectId=' + encodeURIComponent(to.id)]], from.name + ': one lookup for ' + to.name + ' and nothing else')
      assert.deepEqual(s.pageView.openCalls.slice(opened), [{ projectId: to.id, sessionId: to.projectSessionId, name: to.name, icon: to.icon }], from.name + ': opens ' + to.name)
      assert.equal(s.pageView.backCalls, 0, from.name + ': never back() to main')
      await arrive(s, to.projectSessionId)
      assert.equal(heading(s.tab), to.name, to.name + '\'s board')
    }
    assertOpens(s, 1, 'api entry')
    await climb(api, docs)
    assertOpens(s, 2, 'docs entry')
    await climb(docs, release)
    assertOpens(s, 3, 'release entry')
    assert.deepEqual([backs(s.tab).length, opensOf(s.tab).length], [0, 0], 'release (root): no Back, no Open')
    assert.deepEqual(lookupIds(s.tab), [docs.id, release.id], 'only the direct parents were looked up')
  })

  // ================================================================ B6: a parent that cannot be opened
  const STUCK = [
    ['starting parent', startKid, startBay, TCP.copy.en.starting(startBay.name), false],
    ['start-failed parent', failKid, failBay, TCP.copy.en.startFailed(failBay.name), true],
    ['archived parent', shelfKid, shelf, TCP.copy.en.noSession(shelf.name), false],
    ['sessionless (legacy) parent', bareKid, bare, TCP.copy.en.noSession(bare.name), false],
  ]
  for (const [label, own, parent, copy, retryStart] of STUCK) {
    caseTest('TCP-16', label, 'B6 DT (' + label + '): Back on ' + own.name + '\'s board sends no lookup, calls neither openProjectSession nor back(), stays, and the Project line shows "' + copy + '"' + (retryStart ? ' with a Retry start button that POSTs project/start {projectId: ' + parent.id + '}' : ' with no Retry start'), async (c) => {
      const s = await scene(c, { onScreen: own.projectSessionId })
      const from = s.tab.fetches().length
      await pressBack(s)
      assert.deepEqual(lookups(s.tab, from), [], 'no lookup')
      assertStayed(s, own, label)
      assert.ok(lineText(s.tab).includes(copy), 'the line: ' + show(lineText(s.tab)))
      const retry = lineButton(s.tab, TCP.copy.en.retryStart)
      assert.equal(Boolean(retry), retryStart, retryStart ? 'a Retry start button' : 'no Retry start')
      if (!retryStart) return
      s.tab.answer(TBUI.route.start, () => okJson({}))
      await s.tab.press(retry, 'Retry start')
      assert.deepEqual(callsTo(s.tab, TBUI.route.start, from).map(callShape), [{ method: 'POST', path: TBUI.route.start, body: { projectId: parent.id } }], 'one start POST for the parent')
      assert.deepEqual(lookups(s.tab, from), [], 'still no lookup')
    })
  }

  const FAILED = [
    ['server refusal with a code', () => refused(TBUI.code.sessionUnavailable), TBUI.code.sessionUnavailable, true],
    ['server 503 with a code', () => refused(TBUI.code.archived, TBUI.http.unavailable), TBUI.code.archived, true],
    ['mismatched projectId', () => ({ status: TBUI.http.ok, json: { ok: true, projectId: release.id, sessionId: release.projectSessionId } }), TCP.copy.en.unavailable, false],
    ['blank sessionId', () => ({ status: TBUI.http.ok, json: { ok: true, projectId: docs.id, sessionId: ' ' } }), TCP.copy.en.unavailable, false],
    ['network failure', () => 'reject', TCP.copy.en.unavailable, false],
    ['the page refuses to open (false)', verified(docs.projectSessionId), TCP.copy.en.unavailable, false],
  ]
  for (const [label, answer, expected, isCode] of FAILED) {
    const pageRefuses = label.startsWith('the page')
    caseTest('TCP-17', label, 'B6 DT (' + label + '): api\'s Back does one lookup for docs, opens ' + (pageRefuses ? 'only docs (refused by the page)' : 'nothing') + ', never release or main, stays on api\'s board and shows ' + (isCode ? 'the lowercase code ' + expected : '"' + expected + '"') + ' in the Project line with a Retry; Retry with a verified answer then opens docs', async (c) => {
      const s = await scene(c, { onScreen: api.projectSessionId })
      if (pageRefuses) s.pageView.openResult = false
      s.tab.answer(TBUI.route.session, answer)
      await pressBack(s)
      assert.deepEqual(lookupIds(s.tab), [docs.id], 'one lookup, for docs')
      assertStayed(s, api, label, pageRefuses ? 1 : 0)
      if (pageRefuses) assert.equal(s.pageView.openCalls[0].projectId, docs.id, 'the page was asked for docs only')
      const text = lineText(s.tab)
      assert.ok(text.includes(expected), 'the line: ' + show(text))
      if (isCode) assert.ok(!text.includes(expected.toUpperCase()), 'the code in lower case')
      const retry = lineButton(s.tab, TCP.copy.en.retry)
      assert.ok(retry, 'a Retry button in the line')
      s.pageView.openResult = true
      s.tab.answer(TBUI.route.session, verified(docs.projectSessionId))
      await s.tab.press(retry, 'Retry')
      assert.deepEqual(lookupIds(s.tab), [docs.id, docs.id], 'Retry looks docs up again')
      assert.deepEqual(s.pageView.openCalls.at(-1), { projectId: docs.id, sessionId: docs.projectSessionId, name: docs.name, icon: docs.icon }, 'and opens docs')
      assert.equal(s.pageView.backCalls, 0, 'never back() to main')
    })
  }

  // ================================================================ B7: one back open in flight
  caseTest('TCP-18', 'Back is disabled while its open is pending', 'B7 ST: while api\'s Back lookup is pending the button is disabled and a second press (and a direct second activation) starts no second lookup; the answer opens docs once; afterwards the button is enabled again', async (c) => {
    const s = await scene(c, { onScreen: api.projectSessionId })
    const pending = deferred()
    s.tab.answer(TBUI.route.session, () => pending.promise)
    await pressBack(s, 'first press')
    assert.equal(backs(s.tab)[0]?.props.disabled, true, 'disabled while pending')
    await pressBack(s, 'second press')
    const [button] = backs(s.tab)
    button.props.onClick?.({ preventDefault() {}, stopPropagation() {}, currentTarget: button, target: button })
    await s.tab.settle()
    assert.equal(lookups(s.tab).length, 1, 'one lookup while pending')
    assert.deepEqual(s.pageView.openCalls, [], 'nothing opened yet')
    pending.resolve({ status: TBUI.http.ok, json: { ok: true, projectId: docs.id, sessionId: docs.projectSessionId } })
    await s.tab.settle()
    assert.equal(s.pageView.openCalls.length, 1, 'opened once')
    assert.ok(backs(s.tab)[0]?.props.disabled !== true, 'enabled again')
  })

  // ================================================================ C: Home tiles unchanged
  caseTest('TCP-20', 'Home tiles unchanged', 'C regression on main\'s Home: no tile holds a back-session or open-project-session control; the release tile still does one lookup and opens its Project session (whose arrival then opens the board once); starting / start-failed (with Retry start) / sessionless tiles show their same lines', async (c) => {
    const s = await scene(c, { onScreen: FIXTURE.manager })
    const tile = (id) => tilesOf(s.tab).find((n) => String(n.props?.[V3.hook.project]) === id)
    for (const t of tilesOf(s.tab)) assert.deepEqual([...findAll([t], (n) => n.props?.[TCP.hook.action] === TCP.action.back || n.props?.[TCP.hook.action] === TCP.action.open)], [], String(t.props[V3.hook.project]) + ': no session control inside the tile')
    assert.deepEqual(backs(s.tab), [], 'no back-session on Home')
    s.tab.answer(TBUI.route.session, verified(release.projectSessionId))
    await s.tab.press(tile(release.id), 'release tile')
    assert.deepEqual(lookupIds(s.tab), [release.id], 'one lookup')
    assert.deepEqual(s.pageView.openCalls, [{ projectId: release.id, sessionId: release.projectSessionId, name: release.name, icon: release.icon }], 'the tile opens its Project session')
    const zoneLine = () => norm(s.tab.byAttr(TCP.hook.projectLine, undefined, [zoneOf(s.tab, HOME.zone.projects)]).map(textOf).join(' '))
    for (const [p, copy, retry] of [[startBay, TCP.copy.en.starting(startBay.name), false], [failBay, TCP.copy.en.startFailed(failBay.name), true], [bare, TCP.copy.en.noSession(bare.name), false]]) {
      await s.tab.press(tile(p.id), p.name + ' tile')
      assert.ok(zoneLine().startsWith(copy), p.name + ': ' + show(zoneLine()))
      assert.equal(s.tab.action(TCP.action.retryStart).length, retry ? 1 : 0, p.name + ': Retry start')
    }
    assert.deepEqual(lookupIds(s.tab), [release.id], 'stuck tiles look nothing up')
    await arrive(s, release.projectSessionId)
    assertOpens(s, 1, 'the Project session entry opens its board')
    assert.equal(heading(s.tab), release.name, 'release\'s board')
  })

  // ================================================================ D (R1-R8): an entry shows the board at its root, under keepMounted
  caseTest('TCP-30', 'Back climbs one level per press after browsing', 'R2 ST: docs\' session, its board browsed to api by the row, Open Project session → api\'s session; Back → docs\' session with docs\' board at docs ("Back to release", no Open Project session); the next Back → release\'s session, its board at release with no Back', async (c) => {
    const s = await scene(c, { onScreen: docs.projectSessionId, kept: true })
    assertPlace(s, rootOf(docs), 'docs\' session')
    await browse(s, api)
    await enterBy(s, opensOf(s.tab)[0], api, 'Open Project session')
    assertPlace(s, rootOf(api), 'api\'s session')
    await enterBy(s, backs(s.tab)[0], docs, 'Back from api')
    assertPlace(s, rootOf(docs), 'docs\' session after Back')
    await enterBy(s, backs(s.tab)[0], release, 'Back from docs')
    assertPlace(s, rootOf(release), 'release\'s session after the second Back')
    assertClean(s.tab, 'the climb')
  })

  // R1's places a board may have been left at (EP), each left and re-entered through the sidebar.
  const LEFT_AT = [
    ['a child of a non-root Project', docs, (s) => browse(s, api)],
    ['a child of a root Project', release, (s) => browse(s, docs)],
    ['a grandchild', release, (s) => browse(s, docs, api)],
    ['the procedure library', docs, openLibrary],
    ['the procedure library opened from a child', docs, async (s) => { await browse(s, api); await openLibrary(s) }],
    ['a child, the column then collapsed', docs, async (s) => { await browse(s, api); s.sidebar.collapse(docs.projectSessionId); await s.tab.settle() }],
  ]
  for (const [label, own, leave] of LEFT_AT) {
    caseTest('TCP-31', label, 'R1 EP (' + label + '): ' + own.name + '\'s board left there; main, then ' + own.name + '\'s session again: its board is at ' + own.name, async (c) => {
      const s = await scene(c, { onScreen: own.projectSessionId, kept: true, frame: frameOf(1, { procedures: [LIBRARY] }) })
      await leave(s)
      await visit(s, FIXTURE.manager)
      await visit(s, own.projectSessionId)
      assertPlace(s, rootOf(own), own.name + '\'s session entered again')
      assertClean(s.tab, label)
    })
  }

  // R1's ways into a session whose board was left at a child (EP). Each row ends with `own`'s session on screen.
  const sidebarFrom = (sid) => async (s, own) => { await visit(s, sid); await visit(s, own.projectSessionId) }
  const ROUTES = [
    ['Back from a child\'s session', docs, api, async (s, own) => { await visit(s, api.projectSessionId); await enterBy(s, backs(s.tab)[0], own, 'Back') }],
    ['Open Project session on the parent\'s board', docs, api, async (s, own) => { await visit(s, release.projectSessionId); await browse(s, own); await enterBy(s, opensOf(s.tab)[0], own, 'Open Project session') }],
    ['Open Project session on main\'s board', docs, api, async (s, own) => { await visit(s, FIXTURE.manager); await s.tab.openProject(own.id); await enterBy(s, opensOf(s.tab)[0], own, 'Open Project session') }],
    ['its Home tile', release, docs, async (s, own) => { await visit(s, FIXTURE.manager); await enterBy(s, tileOf(s, own), own, 'Home tile') }],
    ['the sidebar, from another Project\'s session', docs, api, sidebarFrom(notes.projectSessionId)],
    ['the sidebar, from a foreign session', docs, api, sidebarFrom(TCP.sid.foreign)],
    ['the sidebar, after no session was on screen', docs, api, async (s, own) => { s.sidebar.show(undefined); await s.tab.settle(); await visit(s, own.projectSessionId) }],
  ]
  for (const [label, own, child, enter] of ROUTES) {
    caseTest('TCP-32', label, 'R1 EP (' + label + '): ' + own.name + '\'s board left at ' + child.name + ', then ' + own.name + '\'s session entered by ' + label + ': its board is at ' + own.name, async (c) => {
      const s = await scene(c, { onScreen: own.projectSessionId, kept: true })
      await browse(s, child)
      await enter(s, own)
      assertPlace(s, rootOf(own), 'entered by ' + label)
      assertClean(s.tab, label)
    })
  }

  caseTest('TCP-33', 'the round trip repeated', 'R3 ST: release → (docs row, Open) docs → (api row, Open) api → (Back) docs → (Back) release, three times over in the same mounted boards: every session entered shows its board at its own Project, each time', async (c) => {
    const s = await scene(c, { onScreen: release.projectSessionId, kept: true })
    for (const round of TCP.rounds) {
      const step = async (control, to, what) => { await enterBy(s, control, to, what); assertPlace(s, rootOf(to), 'round ' + round + ', ' + what + ' to ' + to.name) }
      await browse(s, docs)
      await step(opensOf(s.tab)[0], docs, 'Open Project session')
      await browse(s, api)
      await step(opensOf(s.tab)[0], api, 'Open Project session')
      await step(backs(s.tab)[0], docs, 'Back')
      await step(backs(s.tab)[0], release, 'Back')
    }
    assertClean(s.tab, 'three round trips')
  })

  // R4: where main's board was left (EP: Home itself, a level below it, a deep level, a screen of Home).
  const MAIN_AT = [
    ['Home', async () => {}],
    ['docs\' place', (s) => s.tab.openProject(docs.id)],
    ['api\'s place', (s) => s.tab.openProject(api.id)],
    ['the procedure library', openLibrary],
  ]
  for (const [label, leave] of MAIN_AT) {
    caseTest('TCP-34', 'main left at ' + label, 'R4 ST (main\'s board left at ' + label + '): notes\' session, Back to Main session: main\'s board shows Home; the same again the second time', async (c) => {
      const s = await scene(c, { onScreen: FIXTURE.manager, kept: true, frame: frameOf(1, { procedures: [LIBRARY] }) })
      for (const time of ['first', 'second']) {
        await leave(s)
        await backToMain(s)
        assertHome(s, time + ' Back to main')
      }
      assertClean(s.tab, label)
    })
  }

  // R5: what is not an entry (EP), on docs' board browsed to api after a second entry.
  const collapse = async (s) => { s.sidebar.collapse(docs.projectSessionId); await visit(s, docs.projectSessionId) }
  const checklist = (s) => s.tab.press(s.headers.get(docs.projectSessionId).buttons()[0], 'the header checklist')
  const NOT_ENTRIES = [
    ['the header checklist pressed', checklist],
    ['the column collapsed and reopened by the checklist', async (s) => { await collapse(s); await checklist(s); await s.tab.settle() }],
    ['live board updates', async (s) => { await s.tab.deliver(patchedFrame(s.tab, release.id, { running: false })); await s.tab.deliver(patchedFrame(s.tab, docs.id, { running: true })) }],
    ['the on-screen session announced again', async (s) => { s.sidebar.ping(); await s.tab.settle() }],
  ]
  for (const [label, act] of NOT_ENTRIES) {
    caseTest('TCP-35', label, 'R5 EP (' + label + '): docs\' session entered a second time, its board then browsed to api: ' + label + ' leaves the board at api', async (c) => {
      const s = await scene(c, { onScreen: docs.projectSessionId, kept: true })
      await visit(s, FIXTURE.manager)
      await visit(s, docs.projectSessionId)
      await browse(s, api)
      await act(s)
      assertPlace(s, browsedAt(api), label)
      assertClean(s.tab, label)
    })
  }

  // R6: entries that put a board back to its root, and one that finds it there (EP).
  const FOCUS = [
    ['docs\' board left at api', docs.projectSessionId, (s) => browse(s, api), (s) => visit(s, docs.projectSessionId), (s) => assertPlace(s, rootOf(docs), 'entered')],
    ['docs\' board left at docs', docs.projectSessionId, async () => {}, (s) => visit(s, docs.projectSessionId), (s) => assertPlace(s, rootOf(docs), 'entered')],
    ['main\'s board left at docs, entered by Back', FIXTURE.manager, (s) => s.tab.openProject(docs.id), backToMain, (s) => assertHome(s, 'entered')],
  ]
  for (const [label, own, leave, enter, atRoot] of FOCUS) {
    caseTest('TCP-36', label, 'R6 ST (' + label + '): the conversation composer has the keyboard focus while the session comes on screen: the board is at its root and the composer still has the focus', async (c) => {
      const s = await scene(c, { onScreen: own, kept: true, dom: true })
      await leave(s)
      await visit(s, api.projectSessionId)
      const composer = s.tab.world.dom.createElement('textarea')
      s.tab.world.dom.body.append(composer)
      composer.focus()
      await enter(s)
      // A focus move may wait for an animation frame.
      await sleep(HARNESS.frameMs * 2)
      await s.tab.settle()
      atRoot(s)
      assert.ok(s.tab.activeElement() === composer, 'the composer keeps the focus; focused now: ' + s.tab.activeElement()?.localName + ' ' + show(Object.fromEntries(s.tab.activeElement()?.attributes ?? [])))
    })
  }

  caseTest('TCP-37', 'the disclosures at root are kept', 'R7 ST: docs\' board at docs, its Done section opened and its In progress section closed by the owner (each the opposite of how the board draws it at first); release\'s session, then docs\' again: still at docs, both sections as the owner left them', async (c) => {
    const s = await scene(c, { onScreen: docs.projectSessionId, kept: true, frame: frameOf(1, { more: [DONE] }) })
    const sections = () => [DONE.status, V3.order[0]].map((status) => truthy(sectionToggle(s.tab, status)?.props[V3.hook.expanded]))
    assert.deepEqual(sections(), [false, true], 'as drawn at first: Done closed, In progress open')
    for (const status of [DONE.status, V3.order[0]]) await s.tab.press(sectionToggle(s.tab, status), status + ' section')
    assert.deepEqual(sections(), [true, false], 'as the owner set them')
    await visit(s, release.projectSessionId)
    await visit(s, docs.projectSessionId)
    assertPlace(s, rootOf(docs), 'docs\' session entered again')
    assert.deepEqual(sections(), [true, false], 'Done open and In progress closed after the entry')
    assertClean(s.tab, 'the disclosures')
  })

  // R8: where the editor was opened from (EP) and how the session is entered again.
  const DRAFTS = [
    ['from docs\' own page', docs.projectSessionId, async () => {}, sidebarFrom(FIXTURE.manager), (s, why) => assertPlace(s, rootOf(docs), why)],
    ['from api\'s place on docs\' board', docs.projectSessionId, (s) => browse(s, api), sidebarFrom(FIXTURE.manager), (s, why) => assertPlace(s, rootOf(docs), why)],
    ['from docs\' place on main\'s board, main entered by Back', FIXTURE.manager, (s) => s.tab.openProject(docs.id), backToMain, assertHome],
  ]
  for (const [label, own, browseTo, enterAgain, atRoot] of DRAFTS) {
    caseTest('TCP-38', label, 'R8 ST (the editor opened ' + label + '): a half-typed procedure name is still in the open editor after the session is left and entered again; the board\'s own Back out of the editor (and its library) then leads to the board at its root', async (c) => {
      const s = await scene(c, { onScreen: own, kept: true, frame: frameOf(1, { procedures: [LIBRARY] }) })
      await browseTo(s)
      await startDraft(s)
      await enterAgain(s, docs)
      assert.ok(draftField(s), 'the draft is still in the editor; the board shows ' + show(placeOf(s.tab)))
      await inBoardBack(s)
      if (libraryRow(s)) await inBoardBack(s)
      atRoot(s, 'after leaving the editor')
      assertClean(s.tab, label)
    })
  }

  // ================================================================ E (L1-L4): the session button's one slot in the Project strip
  // One Project with either button: Back on its own session, Open Project session where a board above is browsed to it.
  const BOTH = [
    ['docs', docs, async (s) => { await visit(s, release.projectSessionId); await browse(s, docs) }],
    ['api', api, async (s) => { await visit(s, release.projectSessionId); await browse(s, docs, api) }],
    ['a child of a long-named Project', longKid, async (s) => { await visit(s, longParent.projectSessionId); await browse(s, longKid) }],
  ]
  const [NARROW, WIDE] = [TCP.strip.narrow.at(-1), TCP.strip.wide[0]]
  /** `read(s)` on `own`'s strip with Back, then with Open Project session. */
  async function withEither(c, own, browseTo, read, more = {}) {
    const s = await scene(c, { onScreen: own.projectSessionId, kept: true, frame: frameOf(1, more) })
    assert.equal(backs(s.tab).length, 1, 'Back on ' + own.name + '\'s own session')
    const back = read(s)
    await browseTo(s)
    assert.equal(opensOf(s.tab).length, 1, 'Open Project session where ' + own.name + ' is browsed')
    return { back, open: read(s) }
  }
  for (const [label, own, browseTo] of BOTH) {
    for (const width of TCP.strip.narrow) {
      caseTest('TCP-40', label + ', ' + width + ' px', '(corrected: the slot is shared above the breakpoint only) L1/L4 BVA (' + label + ', a ' + width + ' px board): Back keeps its slot of a fixed px length; Open Project session has the size DSH\'s Button gives itself, with nothing declared over it', async (c) => {
        const { back, open } = await withEither(c, own, browseTo, (s) => { const at = stripAt(s, width); return { slot: slotOf(at), box: declared(at.css, at.slot, Object.keys(NATURAL)), button: declared(at.css, at.button, Object.keys(NATURAL)) } })
        assertFixed(back.slot, 'Back')
        assert.deepEqual([open.box, open.button], [NATURAL, NATURAL], 'Open Project session\'s own size')
      })
    }
    for (const width of TCP.strip.wide) {
      caseTest('TCP-40', label + ', ' + width + ' px', 'L1 DT (' + label + ', a ' + width + ' px board): Back and Open Project session each sit in a slot of a fixed px length that neither grows nor shrinks, the same for both', async (c) => {
        const { back, open } = await withEither(c, own, browseTo, (s) => slotOf(stripAt(s, width)))
        assertFixed(back, 'Back')
        assertFixed(open, 'Open Project session')
        assert.deepEqual(back, open, 'the same slot')
      })
    }
    caseTest('TCP-41', label, 'L1 ST (' + label + ', a ' + WIDE + ' px board): the strip, its items and the actions row declare the same layout, item for item, with Back as with Open Project session', async (c) => {
      const { back, open } = await withEither(c, own, browseTo, (s) => {
        const { css, strip, actions, slot } = stripAt(s, WIDE)
        return { strip: layoutOf(css, strip), items: childrenOf(strip).map((n) => layoutOf(css, n)), actions: childrenOf(actions).map((n) => (n === slot ? 'the slot' : layoutOf(css, n))) }
      })
      assert.deepEqual(back, open)
    })
  }

  // L2: Back's label by the parent's name (BVA).
  const NAMED = Object.entries(TCP.parentNames).map(([label, name], i) => {
    const parent = tbuiProject('p_tcp_named_' + i, name)
    return { label, parent, kid: tbuiProject('p_tcp_named_kid_' + i, 'Named kid ' + i, { parent }) }
  })
  const onNamedKid = (c, { parent, kid }, lang = 'en') => scene(c, { onScreen: kid.projectSessionId, kept: true, lang, frame: frameOf(1, { projects: [parent, kid] }) })
  for (const named of NAMED) {
    for (const lang of ['en', 'zh']) {
      caseTest('TCP-42', named.label + ' ' + lang, '(' + lang + ') L2 BVA (parent name ' + named.label + '): the Back button\'s title and accessible name are the full "Back to <parent>"; its label holds the same full text on one line, cut with an ellipsis inside the slot; the chevron before it does not shrink', async (c) => {
        const s = await onNamedKid(c, named, lang)
        const full = TCP.copy[lang].backTo(named.parent.name)
        const { css, parents, button, slot } = stripAt(s, NARROW)
        assert.deepEqual([button.props.title, button.props['aria-label']], [full, full], 'title and accessible name')
        const label = findAll([button], (n) => n !== button && norm(textOf(n)) === full).at(-1)
        assert.ok(label, 'an element of the button holds the whole label')
        assert.deepEqual({ wrap: css(label, 'white-space'), cut: css(label, 'text-overflow') }, { wrap: 'nowrap', cut: 'ellipsis' }, 'one line with an ellipsis')
        assert.match(css(label, 'overflow-x'), /^(hidden|clip)$/, 'what does not fit is cut')
        // From the label up to the slot, a box must be able to be narrower than its text, or the label is never cut.
        for (const box of pathUp(parents, label, slot)) assert.ok(css(box, 'flex-shrink') !== '0' && (css(box, 'overflow-x') !== 'visible' || Number.parseFloat(css(box, 'min-width')) === 0), 'the label can be narrower than its text: ' + show(layoutOf(css, box)))
        const chevron = childrenOf(parents.get(label)).find((n) => findAll([n], (m) => m.tag === 'svg').length > 0)
        assert.ok(chevron, 'a chevron beside the label')
        assert.equal(css(chevron, 'flex-shrink'), '0', 'the chevron does not shrink')
      })
    }
  }
  caseTest('TCP-43', 'one slot for every parent name', 'L1/L2 BVA: on a narrow and a wide board the Back slot is the same fixed px length whatever the parent\'s name (' + NAMED.map((n) => n.label).join(', ') + ', and Main session)', async (c) => {
    const slotsIn = (s) => [NARROW, WIDE].map((width) => slotOf(stripAt(s, width)))
    const main = slotsIn(await scene(c, { onScreen: notes.projectSessionId, kept: true }))
    for (const slot of main) assertFixed(slot, 'Back to main')
    for (const named of NAMED) assert.deepEqual(slotsIn(await onNamedKid(c, named)), main, named.label + ': the same slot as Back to main')
  })

  // L3: the gap over the strip, by how the Project page was reached.
  for (const [label, own, browseTo] of BOTH) {
    caseTest('TCP-44', label, 'L3 EP (' + label + '): the gap between the title row and the Project strip is the same on its own session\'s root as where it is browsed, on a wide and a narrow board', async (c) => {
      const gaps = (s) => Object.fromEntries([WIDE, NARROW].map((width) => [width, titleGap(s, width, stripAt(s, width).strip)]))
      const { back, open } = await withEither(c, own, browseTo, gaps)
      assert.deepEqual(back, open, 'px over the strip by board width: own session ' + show(back) + ', browsed ' + show(open))
    })
  }
  caseTest('TCP-45', 'main\'s Home', 'L3 regression: main\'s Home keeps ' + TCP.strip.homeGapPx + ' px between its title row and what follows, on a wide and a narrow board', async (c) => {
    const s = await scene(c, { onScreen: FIXTURE.manager, kept: true })
    assert.ok(onHome(s.tab), 'main\'s Home')
    for (const width of [WIDE, NARROW]) assert.equal(titleGap(s, width), TCP.strip.homeGapPx, width + ' px board')
  })

  // L4: the narrow board (BVA around the breakpoint).
  /** Whether the actions take a whole row of the strip under the name, and where their items stand in it. */
  function rowOf({ css, parents, strip, actions, button, archive, slot }) {
    const items = childrenOf(actions)
    return {
      ownRow: css(strip, 'flex-wrap') === 'wrap' && [css(actions, 'flex-basis'), css(actions, 'width')].includes(FULL),
      underTheName: childrenOf(strip).at(-1) === actions && css(actions, 'order') === '0',
      toTheRight: /^(flex-end|end|right)$/.test(css(actions, 'justify-content')) && css(actions, 'flex-direction') === 'row',
      together: items.indexOf(pathUp(parents, archive, actions).at(-1)) - items.indexOf(slot) === 1 && !items.some((n) => [css(n, 'flex-basis'), css(n, 'width')].includes(FULL)),
    }
  }
  for (const own of [docs, longKid, notes]) {
    for (const width of TCP.strip.narrow) {
      caseTest('TCP-46', own.name + ', ' + width + ' px', 'L4 BVA (' + own.name + '\'s own session, a ' + width + ' px board): the actions take a whole row of the strip under the name, their items to the right, Back directly before Archive with neither taking a row of its own', async (c) => {
        const s = await scene(c, { onScreen: own.projectSessionId, kept: true })
        assert.deepEqual(rowOf(stripAt(s, width)), { ownRow: true, underTheName: true, toTheRight: true, together: true })
      })
    }
    caseTest('TCP-47', own.name, 'L4 BVA (' + own.name + '\'s own session): from ' + WIDE + ' px the actions do not take a row of their own by rule', async (c) => {
      const s = await scene(c, { onScreen: own.projectSessionId, kept: true })
      for (const width of TCP.strip.wide) assert.equal(rowOf(stripAt(s, width)).ownRow, false, width + ' px board')
    })
  }
  for (const [label, own, browseTo] of BOTH) {
    caseTest('TCP-48', label, 'L4 regression (' + label + ' browsed, Open Project session): the strip, its avatar and name and the actions box declare the same layout on a narrow board as on a wide one', async (c) => {
      const s = await scene(c, { onScreen: own.projectSessionId, kept: true })
      await browseTo(s)
      const at = (width) => { const { css, strip } = stripAt(s, width); return [strip, ...childrenOf(strip)].map((n) => layoutOf(css, n)) }
      for (const width of TCP.strip.narrow) assert.deepEqual(at(width), at(WIDE), width + ' px board')
    })
  }

  // The title row by the Project's own name (BVA: the names of L2), its root against the browsing page.
  for (const [label, name] of Object.entries(TCP.parentNames)) {
    const own = tbuiProject('p_tcp_titled', name, { parent: release })
    caseTest('TCP-49', label, 'title row BVA (own name ' + label + '): on the Project\'s own session, as where it is browsed, the title is the whole name on one line cut with an ellipsis, in a row that does not wrap, on a wide and a narrow board; the strip under it shows the whole name uncut', async (c) => {
      const { back, open } = await withEither(c, own, async (s) => { await visit(s, release.projectSessionId); await browse(s, own) }, (s) => [WIDE, NARROW].map((width) => {
        const { css, strip } = stripAt(s, width)
        const inStrip = holding(strip, name)
        assert.ok(inStrip, 'the strip shows the whole name')
        assert.deepEqual(declared(css, inStrip, LINE), PLAIN, 'the strip\'s name is not cut')
        return titleLine(s, width, name)
      }), { projects: [own] })
      const oneLine = { row: 'nowrap', line: ONE_LINE, canShrink: true }
      assert.deepEqual(open, [oneLine, oneLine], 'browsed')
      assert.deepEqual(back, [oneLine, oneLine], 'on its own session')
    })
  }
  caseTest('TCP-50', 'a root Project', 'title row EP: the session of a root Project with a very long name (no session button in its strip) has the same one-line title', async (c) => {
    const s = await scene(c, { onScreen: longParent.projectSessionId, kept: true })
    for (const width of [WIDE, NARROW]) assert.deepEqual(titleLine(s, width, longParent.name), { row: 'nowrap', line: ONE_LINE, canShrink: true }, width + ' px board')
  })
  caseTest('TCP-51', 'main\'s Home', 'title row regression: main\'s Home title is not cut: it wraps as before', async (c) => {
    const s = await scene(c, { onScreen: FIXTURE.manager, kept: true })
    assert.ok(onHome(s.tab), 'main\'s Home')
    for (const width of [WIDE, NARROW]) assert.deepEqual(titleLine(s, width, heading(s.tab)).line, PLAIN, width + ' px board')
  })
}

registerTaskboardChildPersistence()
