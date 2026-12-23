// Project sessions on the Task board (harness only): the contract data, the fixture Projects, the page (`scene`) with its
// right-sidebar double, and the readers shared by the taskboard-child-persistence, -entry-sidebar, -session-lookup and
// -strip-layout cases. Written from the requirements; no client implementation is read.
import assert from 'node:assert/strict'
import { findAll, textOf } from 'fishball-test-helpers/react-shim'
import { DIR, FIXTURE, HOME, V3 } from './constants.mjs'
import { boardTab, task } from './page.mjs'
import { TBUI } from './tbui-constants.mjs'
import { callsTo, installPageView, mountHeaderEntry, tbuiFrame, tbuiProject } from './tbui-page.mjs'
import { accessibleName, formFields, inputValue, norm, show } from './tbui-readers.mjs'
import { parentsOf, tilesOf, zoneOf } from './board-readers.mjs'
import { cascadeOf } from './css-cascade.mjs'

/** The requirement's contract (page kind, hooks, classes, copy); test data, not read from the client. */
export const TCP = Object.freeze({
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
export const DEFAULT = tbuiProject(TBUI.defaultId, TBUI.defaultName, { isDefault: true, icon: 'folder' })
export const release = tbuiProject('p_tcp_release', 'release', { icon: 'rocket', running: true })
export const docs = tbuiProject('p_tcp_docs', 'docs', { parent: release, icon: 'book' })
export const api = tbuiProject('p_tcp_api', 'api', { parent: docs, icon: 'flag' })
export const notes = tbuiProject('p_tcp_notes', 'notes', { parent: DEFAULT, icon: 'wrench' })
export const orphan = tbuiProject('p_tcp_orphan', 'orphan', { icon: 'flask' })
export const startBay = tbuiProject('p_tcp_start', 'Starting bay', { icon: 'book', status: 'starting' })
export const startKid = tbuiProject('p_tcp_start_kid', 'Start kid', { parent: startBay })
export const failBay = tbuiProject('p_tcp_fail', 'Failed bay', { icon: 'wrench', status: 'start-failed' })
export const failKid = tbuiProject('p_tcp_fail_kid', 'Fail kid', { parent: failBay })
export const shelf = tbuiProject('p_tcp_shelf', 'Shelf', { icon: 'flag', archived: true })
export const shelfKid = tbuiProject('p_tcp_shelf_kid', 'Shelf kid', { parent: shelf })
export const bare = tbuiProject('p_tcp_bare', 'Bare bay', { icon: 'flask', legacy: true })
export const bareKid = tbuiProject('p_tcp_bare_kid', 'Bare kid', { parent: bare })
export const longParent = tbuiProject('p_tcp_long', TCP.longName, { icon: 'book' })
export const longKid = tbuiProject('p_tcp_long_kid', 'Long kid', { parent: longParent })
export const ALL = [DEFAULT, release, docs, api, notes, orphan, startBay, startKid, failBay, failKid, shelf, shelfKid, bare, bareKid, longParent, longKid]
/** One open task in each of release, docs and api, so main's board reaches their places through a task row. */
export const TASKS = () => [task(1, { project: release }), task(2, { project: docs }), task(3, { project: api })]
/** The board frame; orphan's parent points at a Project the board does not hold. */
export function frameOf(revision = 1, { more = [], procedures = [], projects = [] } = {}) {
  const frame = tbuiFrame([...TASKS(), ...more], [...ALL, ...projects], { revision, procedures })
  return { ...frame, projects: frame.projects.map((p) => (p.id === orphan.id ? { ...p, parent_project_id: TCP.missingParent } : p)) }
}
/** A closed task of docs, so its page has a Done section. */
export const DONE = task(4, { project: docs, status: V3.closed[0] })
/** One global procedure, listed by every board's library. */
export const LIBRARY = Object.freeze({ id: 'pr_tcp_library', project_id: null, name: 'fbtest tcp procedure', version: 1, createdAt: 1, updatedAt: 1, scope: null, tasks_using: 0, stages: [{ steps: [{ name: 'fbtest step', instruction: '', review: false, autoJudge: '' }] }] })
export const verified = (sid) => (call) => ({ status: TBUI.http.ok, json: { ok: true, projectId: new URL(call.url).searchParams.get('projectId'), sessionId: sid } })

// ------------------------------------------------------------------------------- DSH's right-sidebar controller double
/**
 * sidebarRight as DSH offers it: openTab(kind) plus the other openers (recorded, so any non-openTab call is seen) and,
 * unless `mounted` is false, the observable `mounted` {subscribe, getSnapshot} answering the on-screen session. A
 * session's column starts collapsed, so its board is not displayed until something opens it; any open expands it.
 * DSH's own controller, for where a second board may appear: ./dsh-sidebar.mjs.
 */
export function sidebarDouble({ mounted = true, onScreen } = {}) {
  const listeners = new Set()
  const moved = new Set()
  const state = { onScreen, calls: [], expanded: new Set() }
  const place = (change) => { change(); for (const listener of [...moved]) listener() }
  const service = Object.fromEntries(TCP.openers.map((name) => [name, (...args) => { state.calls.push([name, ...args]); place(() => state.expanded.add(state.onScreen)) }]))
  if (mounted) service.mounted = { subscribe(listener) { listeners.add(listener); return () => { listeners.delete(listener) } }, getSnapshot: () => state.onScreen }
  return {
    service, state,
    opens: () => state.calls.filter(([name]) => name === 'openTab').length,
    /** The on-screen session changes (DSH switches the conversation). */
    show(sessionId) { state.onScreen = sessionId; for (const listener of [...listeners]) listener() },
    /** A notification with the snapshot unchanged. */
    ping() { for (const listener of [...listeners]) listener() },
    /** The owner collapses `sessionId`'s column (any open expands the on-screen session's again). */
    collapse(sessionId) { place(() => state.expanded.delete(sessionId)) },
    /** Where each session's tab body is (page.mjs `place`). */
    place: {
      of: (sessionId) => ({ onScreen: state.onScreen === sessionId, expanded: state.expanded.has(sessionId) }),
      subscribe(listener) { moved.add(listener); return () => { moved.delete(listener) } },
    },
    seat: (tab, sessionId) => tab.keepSession(sessionId),
  }
}

/**
 * One page: the Task board tab mounted on `onScreen` (or main), the header entry mounted for `onScreen`, the page view
 * service (unless `service` is false) and the first frame (unless `deliver` is false). `kept`: sessions are visited as
 * under keepMounted (`visit`) instead of one body remounted per session (`arrive`); `dom`: page elements, for focus;
 * `sidebar`: the right sidebar the page is given (./dsh-sidebar.mjs dshSidebar, else the double).
 */
export async function scene(c, { onScreen, frame = frameOf(), deliver = true, mounted = true, service = true, lang = 'en', kept = false, dom = false, sidebar = sidebarDouble({ mounted, onScreen }) } = {}) {
  const tab = await boardTab(c, { open: null, lang, sessionId: onScreen ?? FIXTURE.manager, sidebarRight: sidebar.service, sidebarTabs: sidebar.tabs, place: sidebar.place, dom })
  const pageView = service ? installPageView(tab) : null
  const s = { tab, pageView, sidebar, header: onScreen && !kept ? mountHeaderEntry(tab, onScreen) : null, headers: new Map() }
  if (kept) { await tab.unmount(); await visit(s, onScreen) }
  await tab.settle()
  if (deliver) await tab.deliver(frame)
  return s
}
/**
 * DSH brings session `sid` on screen: its header entry mounted and its column's tab body drawn for it. `screen-first`
 * switches the on-screen session before mounting; `mount-first` mounts the entry and body, then switches. The session's
 * column is collapsed on arrival: its freshly mounted board is not displayed yet.
 */
export async function arrive(s, sid, order = 'screen-first') {
  s.header?.unmount()
  s.sidebar.collapse(sid)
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
export async function visit(s, sid) {
  s.sidebar.show(sid)
  await s.sidebar.seat(s.tab, sid)
  if (!s.headers.has(sid)) s.headers.set(sid, mountHeaderEntry(s.tab, sid))
  await s.tab.settle()
}
/** No session is on screen (a global panel fills the main column). */
export async function leaveAll(s) { s.sidebar.show(undefined); await s.tab.settle() }
/** Press `control`, which must open Project `to`'s session and nothing else; DSH then brings that session on screen. */
export async function enterBy(s, control, to, label) {
  s.tab.answer(TBUI.route.session, verified(to.projectSessionId))
  const opened = s.pageView.openCalls.length
  await s.tab.press(control, label)
  assert.deepEqual(s.pageView.openCalls.slice(opened).map((call) => call.projectId), [to.id], label + ' opens ' + to.name + '\'s session, once')
  await visit(s, to.projectSessionId)
}
export const tileOf = (s, p) => tilesOf(s.tab).find((n) => String(n.props?.[V3.hook.project]) === p.id)
export const libraryRow = (s) => s.tab.byAttr(DIR.procedure, LIBRARY.id)[0]
/** The board's Procedures button, then its library. */
export async function openLibrary(s) {
  await s.tab.press(s.tab.action(DIR.action.procedures)[0], 'Procedures')
  assert.ok(libraryRow(s), 'the procedure library')
}
export const inBoardBack = (s) => s.tab.press(s.tab.action(DIR.action.back)[0], 'the board\'s own Back')
export const draftField = (s) => formFields(s.tab).find((n) => inputValue(n) === TCP.draftName)
/** The editor of LIBRARY from the board on screen, its name half-typed and unsaved. */
export async function startDraft(s) {
  await openLibrary(s)
  await s.tab.press(libraryRow(s), 'the procedure')
  await s.tab.type(formFields(s.tab).find((n) => inputValue(n) === LIBRARY.name), TCP.draftName)
  assert.ok(draftField(s), 'the draft is in the editor')
}
/** Main's board is at its top: Home, no level above it. */
export function assertHome(s, label) {
  assert.ok(onHome(s.tab), label + ': main shows Home, but the board shows ' + show(placeOf(s.tab)))
  assert.equal(s.tab.byAttr(V3.hook.breadcrumb).length, 0, label + ': no directory on Home')
}
/** Notes' session (parent Default) → its Back, which returns to main → main on screen. */
export async function backToMain(s) {
  await visit(s, notes.projectSessionId)
  const returned = s.pageView.backCalls
  await pressBack(s, 'Back to main')
  assert.equal(s.pageView.backCalls, returned + 1, 'one return to main')
  await visit(s, FIXTURE.manager)
}
/** Press the board rows of `chain` in turn: each browses the board in place. */
export async function browse(s, ...chain) {
  for (const p of chain) {
    await s.tab.press(s.tab.folder(p.id), p.name + ' row')
    assertPlace(s, browsedAt(p), 'after the ' + p.name + ' row')
  }
}

// ------------------------------------------------------------------------------- readers
export const classesOf = (n) => String(n?.props?.className ?? '').split(/\s+/).filter(Boolean)
export const heading = (tab) => norm(textOf(findAll(tab.tree(), (n) => n.tag === 'h2')[0] ?? { children: [] }))
export const backs = (tab) => tab.action(TCP.action.back)
export const opensOf = (tab) => tab.action(TCP.action.open)
export const projectLines = (tab) => tab.byAttr(TCP.hook.projectLine)
export const lineText = (tab) => norm(projectLines(tab).map(textOf).join(' '))
export const lineButton = (tab, label) => findAll(projectLines(tab), (n) => n.tag === 'button' && accessibleName(tab, n) === label)[0]
export const lookups = (tab, from = 0) => callsTo(tab, TBUI.route.session, from)
export const lookupIds = (tab, from = 0) => lookups(tab, from).map((call) => new URL(call.url).searchParams.get('projectId'))
export const onHome = (tab) => Boolean(zoneOf(tab, HOME.zone.projects))
/**
 * Every sidebar call so far was openTab('fishball-taskboard'), and there were `n` of them. A `replaceTab` naming the board's
 * own tab is the same request: DSH then reveals that tab where it is.
 */
export function assertOpens(s, n, label) {
  const calls = s.sidebar.state.calls.map(([name, kind, options, ...more]) => [name, kind, ...(options === undefined || show(options) === show({ replaceTab: FIXTURE.tabId }) ? [] : [options]), ...more])
  assert.deepEqual(calls, Array(n).fill(['openTab', TCP.kind]), label + ': ' + n + ' openTab(' + TCP.kind + ') and no other sidebar call: ' + show(s.sidebar.state.calls))
}
export function assertClean(tab, label) {
  assert.deepEqual([tab.world.errors, tab.world.failedFibers], [[], []], label + ': no page error or failed fiber')
}
/** What the on-screen board shows: its current level, and the session buttons it offers. */
export const placeOf = (tab) => ({ board: heading(tab), back: backs(tab).map((n) => accessibleName(tab, n)), open: opensOf(tab).map((n) => accessibleName(tab, n)) })
/** Session board of `p` at its own Project: Back to its direct parent (none for a root Project), no Open. */
export const rootOf = (p) => ({ board: p.name, back: p.parent ? [TCP.copy.en.backTo(p.parent.id === DEFAULT.id ? TCP.copy.en.main : p.parent.name)] : [], open: [] })
/** A board browsed in place to `p`, which is not its session's own Project. */
export const browsedAt = (p) => ({ board: p.name, back: [], open: [TBUI.label.openSession] })
export const assertPlace = (s, place, label) => assert.deepEqual(placeOf(s.tab), place, label + ': the board shows ' + show(placeOf(s.tab)) + ', expected ' + show(place))
// ------------------------------------------------------------------------------- the Project strip's declared layout (L1-L4)
/** What decides where a box and its items go (declared values: the harness has no layout engine here). */
export const LAYOUT = Object.freeze(['display', 'flex-direction', 'flex-wrap', 'justify-content', 'align-items', 'align-self', 'order', 'row-gap', 'column-gap', 'flex-grow', 'flex-shrink', 'flex-basis', 'width', 'min-width', 'max-width', 'height', 'box-sizing',
  ...['margin', 'padding'].flatMap((box) => ['top', 'right', 'bottom', 'left'].map((side) => box + '-' + side))])
export const layoutOf = (css, node) => Object.fromEntries(LAYOUT.map((name) => [name, css(node, name) ?? null]))
export const PX = /^\d+(\.\d+)?px$/
export const childrenOf = (node) => node.children.filter((n) => typeof n !== 'string')
/** From `node` up to, not including, `top`. */
export function pathUp(parents, node, top) { const out = []; for (let at = node; at !== top; at = parents.get(at)) { assert.ok(at, 'inside its container'); out.push(at) } return out }
/** The nearest element holding both nodes. */
export function holderOf(parents, a, b) { const above = new Set(); for (let at = a; at; at = parents.get(at)) above.add(at); let at = b; while (at && !above.has(at)) at = parents.get(at); return at }
/**
 * The strip on screen with the board `width` px wide: the strip, the actions box (what holds the session button and
 * Archive) and the slot (the actions' item that is, or holds, the session button).
 */
export function stripAt(s, width) {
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
export function slotOf({ css, slot }) {
  const basis = css(slot, 'flex-basis')
  return { size: basis === 'auto' ? css(slot, 'width') : basis, grow: css(slot, 'flex-grow'), shrink: css(slot, 'flex-shrink') }
}
export function assertFixed(slot, label) {
  assert.ok(PX.test(slot.size) && Number(slot.grow) === 0 && Number(slot.shrink) === 0, label + '\'s slot is not a fixed px length that neither grows nor shrinks: ' + show(slot))
}
export const declared = (css, node, names) => Object.fromEntries(names.map((name) => [name, css(node, name)]))
/** How a text is laid on its line: ONE_LINE, or PLAIN (it wraps, nothing is cut). */
export const LINE = Object.freeze(['white-space', 'overflow-x', 'text-overflow'])
export const ONE_LINE = Object.freeze({ 'white-space': 'nowrap', 'overflow-x': 'hidden', 'text-overflow': 'ellipsis' })
export const PLAIN = Object.freeze({ 'white-space': 'normal', 'overflow-x': 'visible', 'text-overflow': 'clip' })
/** The innermost element under `root` (itself included) whose whole text is `text`. */
export const holding = (root, text) => findAll([root], (n) => norm(textOf(n)) === text).at(-1)
/** The title row's h2 text `name`: how its line is laid, and whether each box up to the row can be narrower than it. */
export function titleLine(s, width, name) {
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
export function titleGap(s, width, next) {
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
export function assertStayed(s, p, label, opened = 0) {
  if (s.pageView) {
    assert.equal(s.pageView.backCalls, 0, label + ': no back()')
    assert.equal(s.pageView.openCalls.length, opened, label + ': openProjectSession calls')
  }
  assert.equal(heading(s.tab), p.name, label + ': still ' + p.name + '\'s board')
}
/** `node` does nothing when pressed but keeps the keyboard focus: aria-disabled, without the disabled attribute. */
export function assertInactive(node, label) {
  assert.deepEqual({ aria: String(node?.props['aria-disabled']), disabled: Boolean(node?.props.disabled) }, { aria: 'true', disabled: false }, label + ': aria-disabled="true" and no disabled attribute')
}
/** Press `p`'s Back on its own board (it must be there and enabled). */
export async function pressBack(s, label = 'Back') {
  const [button] = backs(s.tab)
  assert.ok(button, label + ': a back-session button')
  await s.tab.press(button, label)
}
