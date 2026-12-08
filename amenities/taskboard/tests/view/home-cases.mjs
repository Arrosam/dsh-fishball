// The Home cockpit (TBH-*; docs/design/taskboard-home/): pulse, zones (capped with a peek: ZONE), the numeral and the zone
// heading listing their group with one shared behaviour (SHARE), tiles.
import assert from 'node:assert/strict'
import { caseTest } from 'fishball-test-helpers/cases'
import { contains, findAll, textOf } from 'fishball-test-helpers/react-shim'
import { AP, BOUND, FIXTURE, HOME, HOOK, MOTION, Q, SHARE, THEME, V3, ZONE } from './constants.mjs'
import { DEFAULT_PROJECT, board, boardTab, inChromium, pathOf, project, session, task } from './page.mjs'
import { POINTER, attrOn, classOn, clickBubbling, id, norm, openCounts, parentsOf, pulseCount, pulseCounts, pulseOf, reducedMotion, show, soon, tileIds, tilesOf, tr, truthy, zoneOf } from './board-readers.mjs'
import { inputs } from '../system/cases.mjs'

const H = HOME.hook
const sorted = (list) => [...list].sort()
const rowsIn = (tab, name) => { const z = zoneOf(tab, name); return z ? tab.byAttr(H.row, undefined, [z]).map((n) => n.props[H.row]) : [] }
const tile = (tab, pid) => tilesOf(tab).find((n) => n.props[V3.hook.project] === pid)
const rowOf = (tab, n) => tab.byAttr(H.row, id(n))[0]
const actionsIn = (node, name) => findAll([node], (n) => n.props?.['data-fishball-action'] === name)
// Q1 and V3: Home draws no status bar, segment, meter, progress bar, average or percentage (a Project page's bar: BAR).
function assertNoProgress(tab, where) {
  assert.deepEqual([tab.byAttr(Q.hook.statusBar).length, tab.byAttr(Q.hook.segment).length], [0, 0], where + ': no status bar or segment')
  assert.deepEqual(tab.all().filter((n) => V3.copy.goneRoles.includes(n.props?.role) || n.props?.[Q.hook.average] !== undefined).map((n) => n.tag), [], where + ': no meter')
  assert.ok(!V3.copy.gone.test(tab.text()), where + ': no average or percentage: ' + norm(tab.text()).slice(0, 300))
}
const P = Object.freeze((() => {
  const alpha = project('p_alpha', 'Alpha lab')
  return {
    alpha, beta: project('p_beta', 'Beta bench', alpha), gamma: project('p_gamma', 'Gamma desk'),
    busy: project('p_busy', 'Busy yard'), zeta: project('p_zeta', 'Zeta shelf'), archive: project('p_archive', 'Archive box'),
  }
})())
const PROJECTS = [DEFAULT_PROJECT, P.alpha, P.beta, P.gamma, P.busy, P.zeta, P.archive]
const REVIEW = Object.freeze({ whatToReview: 'fbtest check the cut', howToVerify: 'fbtest compare the totals', createdAt: 1 })
const [TASK_REVIEW_ID, STEP_REVIEW_ID] = ['r_fbtest_task1', 'r_fbtest_step2']
const flow = (steps) => ({
  source: null, name: 'fbtest flow', stage: 0, complete: false,
  stages: [{ steps: steps.map(({ reviewId, ...s }) => ({ ...s, instruction: '', review: Boolean(reviewId), sessions: [], ...(s.status === 'awaiting_review' ? { review_record: { id: reviewId, kind: 'step', ...REVIEW } } : {}) })) }],
})
const STEP = Object.freeze({ id: 'ps_fbtest_step', name: 'fbtest step' })
function homeTasks({ watching = true } = {}) {
  const busy = [12, 13, 14, 15, 16].map((n) => task(n, { project: P.busy }))
  return [
    task(1, { status: 'awaiting_review', review: { id: TASK_REVIEW_ID, ...REVIEW } }),
    // §0 (the owner, 2026-12-06): a step in review makes its task awaiting_review (derived); a blocked step blocks it.
    task(2, { project: P.beta, status: 'awaiting_review', procedure: flow([{ ...STEP, status: 'awaiting_review', reviewId: STEP_REVIEW_ID }]) }),
    task(3, { project: P.gamma, status: 'blocked', blockedReason: 'waiting_for_owner', wake: { state: 'waiting-for-owner', reason: 'waiting-for-owner' }, sessions: [session(FIXTURE.sessionId(3), { state: 'waiting' })] }),
    task(4, { project: P.gamma, status: 'blocked', block: { id: 'k_fbtest4', reason: 'fbtest ask the owner', hook: { kind: 'userFeedback', question: { question: 'fbtest which source?' } }, createdAt: 1 } }),
    task(5, { project: P.alpha, status: 'in_progress', sessions: [session(FIXTURE.sessionId(5), { state: 'running' })] }),
    task(6, { status: 'blocked', procedure: flow([{ ...STEP, status: 'blocked', block: { id: 'k_fbtest6', reason: 'fbtest wait for the deadline', hook: { kind: 'time', at: '2099-01-01T00:00:00Z' }, createdAt: 1 } }]) }),
    task(7, { project: P.gamma, status: 'blocked', block: { id: 'k_fbtest7', reason: 'fbtest wait for the deadline', hook: { kind: 'time', at: '2099-01-01T00:00:00Z' }, createdAt: 1 } }),
    task(8, { project: P.alpha }),
    ...(watching ? [task(9, { status: 'watching' })] : []),
    task(10, { project: P.archive, status: 'done' }),
    task(11, { project: P.gamma }),
    ...busy,
  ]
}
const [NEEDS, RUNNING, BLOCKED] = [[1, 2, 3, 4], [5], [6, 7]].map((ns) => ns.map(id))
const ELSEWHERE = Object.freeze([8, 9, 11, 12])
const TILE_ORDER = [P.gamma.id, P.alpha.id, DEFAULT_PROJECT.id, P.busy.id, P.zeta.id]
const NEEDS_BADGE = Object.freeze({ [P.gamma.id]: 2, [P.alpha.id]: 1, [DEFAULT_PROJECT.id]: 1 })
const SIBLINGS = Object.freeze([
  Object.freeze({ id: 'ps_fbtest_r3_first', name: 'fbtest R3 first check', reviewId: 'r_fbtest_r3_first' }),
  Object.freeze({ id: 'ps_fbtest_r3_second', name: 'fbtest R3 second check', reviewId: 'r_fbtest_r3_second' }),
])
const siblingsTask = (statuses) => task(20, { project: P.beta, status: 'awaiting_review', procedure: flow(SIBLINGS.map((s, i) => ({ ...s, status: statuses[i] }))) })
/** Home on one frame of `tasks` (default the zones fixture) with the PROJECTS tiles and one memo; `options` boardTab's (lang, media). */
async function home(c, tasks = homeTasks(), options = {}) {
  const tab = await boardTab(c, { open: null, ...options })
  await tab.deliver(homeFrame(tasks))
  return tab
}
/** A board frame of `tasks` with the PROJECTS and one memo. */
const homeFrame = (tasks, revision = 1) => ({ ...board(tasks, PROJECTS), revision, memos: [{ id: 'm_fbtest', text: 'fbtest memo', createdAt: 1, updatedAt: 1 }] })
const approveAnswer = (calls, done) => (call) => { calls.push(call.json()); return { status: 200, json: { ok: true, revision: 2, task: { ...done, status: 'done', version: 2 }, sessions: [] } } }


// ------------------------------------------------------------------------------- ZONE: capped zones (the owner, 2026-12-06)
const Z = ZONE.hook
const peeksIn = (tab, name) => { const z = zoneOf(tab, name); return z ? tab.byAttr(Z.peek, undefined, [z]) : [] }
const expandOf = (tab, name) => { const z = zoneOf(tab, name); return z ? tab.action(HOME.action.expandZone, [z])[0] : undefined }
const clearFilter = (tab) => tab.press(tab.action(HOME.action.clearFilter)[0], 'clear filter ×')
const zonesDrawn = (tab) => tab.byAttr(H.zone).map((z) => z.props[H.zone])
/** A zone's own text with its list items left out: the heading and the count. */
const labelText = (node) => (typeof node === 'string' ? node : node.tag === Z.item ? ' ' : (node.children ?? []).map(labelText).join(' '))
const countPattern = (k) => new RegExp('(^|\\D)' + k + '(\\D|$)')
/** Inert: its inert prop, or the inert attribute on its page element (a page sets it where React writes no inert property). */
const inert = (tab, node) => attrOn(node?.props?.[Z.inert]) || tab.world.dom.hosted().some((e) => e.hasAttribute?.(Z.inert) && e.getAttribute(Z.peek) !== null && e.getAttribute(Z.peek) === String(node.props[Z.peek] ?? '\u0000'))
/** A pointer click as a browser delivers it: an inert subtree is not hit, so it lands on the nearest ancestor outside it. */
async function clickAt(tab, node) {
  if (!node) throw new Error('nothing to click')
  const parents = parentsOf(tab)
  let hit = node
  for (let at = node; at; at = parents.get(at)) if (attrOn(at.props?.[Z.inert])) hit = parents.get(at)
  await clickBubbling(tab, hit, POINTER)
}
/** The rows of zone `name` in its order, all of them (listed by its heading first when it has one, then back). */
async function allRows(tab, name, read = (rid) => rid) {
  const button = expandOf(tab, name)
  if (button) await tab.press(button, 'list ' + name)
  const out = rowsIn(tab, name).map(read)
  if (button) await clearFilter(tab)
  return out
}
/** Test data: each capped zone's first task number and one task of its kind (awaiting_review, a running session, a time hook). */
const ZONE_BASE = Object.freeze({ needs: 100, running: 200, blocked: 300 })
const ZONE_TASK = Object.freeze({
  needs: (n) => task(n, { status: 'awaiting_review', review: { id: 'r_fbtest_' + n, ...REVIEW } }),
  running: (n) => task(n, { status: 'in_progress', sessions: [session(FIXTURE.sessionId(n), { state: 'running' })] }),
  blocked: (n) => task(n, { status: 'blocked', block: { id: 'k_fbtest' + n, reason: 'fbtest wait', hook: { kind: 'time', at: '2099-01-01T00:00:00Z' }, createdAt: 1 } }),
})
const zoneNumbers = (zone, k) => Array.from({ length: k }, (_, i) => ZONE_BASE[zone] + i + 1)
const zoneTasks = (counts) => ZONE.capped.flatMap((z) => zoneNumbers(z, counts[z] ?? 0).map(ZONE_TASK[z]))
const zoneIds = (zone, k) => zoneNumbers(zone, k).map(id)
/** Home with `k` rows in each of Needs you, Running and Blocked, and the Approve calls it posts. */
async function zonesHome(c, k) {
  const tab = await home(c, zoneTasks(Object.fromEntries(ZONE.capped.map((z) => [z, k]))))
  const approves = []
  tab.answer(AP.route, approveAnswer(approves, ZONE_TASK.needs(ZONE_BASE.needs + 1)))
  return { tab, approves }
}
/**
 * A capped zone at rest holding the task ids `all`: min(k, rows) of them, the full count in its heading; above `rows` one
 * peek li (another of them, inert, aria-hidden, no row hook, last in its list), none below. Answers {rows, peek} when capped.
 */
function assertCapped(tab, zone, all) {
  const what = zone + ' with ' + all.length
  const rows = rowsIn(tab, zone)
  assert.equal(rows.length, Math.min(all.length, ZONE.rows), what + ': rows ' + show(rows))
  assert.ok(rows.every((r) => all.includes(r)), what + ': rows of the zone ' + show(rows))
  assert.match(norm(labelText(zoneOf(tab, zone))), countPattern(all.length), what + ': the heading shows the full count')
  const [peek, more] = peeksIn(tab, zone)
  if (all.length <= ZONE.rows) {
    assert.equal(peek, undefined, what + ': no peek')
    return null
  }
  assert.ok(peek && !more, what + ': one peek')
  const peeked = peek.props[Z.peek]
  assert.ok(all.includes(peeked) && !rows.includes(peeked), what + ': the peek is a further row of the zone: ' + peeked)
  assert.deepEqual([peek.tag, peek.props[H.row], String(peek.props[Z.hidden]), inert(tab, peek)], [Z.item, undefined, 'true', true], what + ': the peek li ' + show(peek.props))
  const items = (parentsOf(tab).get(peek)?.children ?? []).filter((n) => typeof n !== 'string' && n.tag === Z.item)
  assert.equal(items.at(-1), peek, what + ': the peek is its list\'s last item')
  return { rows, peek: peeked }
}

// ------------------------------------------------------------------------------- SHARE: one behaviour (the owner, 2026-12-06)
const S = SHARE
const pressedOf = (node) => (node?.props?.[S.hook.pressed] === undefined ? undefined : String(node.props[S.hook.pressed]))
/** A numeral's or heading's trigger attributes: its group hook parsed, aria-pressed, aria-disabled, focusable (no disabled attribute, no negative tabIndex). */
function triggerState(node) {
  let group
  try { group = JSON.parse(node?.props?.[S.hook.group]) } catch { group = undefined }
  const props = node?.props ?? {}
  return { group, pressed: pressedOf(node), ariaDisabled: String(props[S.hook.disabled] ?? S.state.off), focusable: Boolean(node) && !attrOn(props[S.hook.nativeDisabled]) && !(Number(props[S.hook.tabIndex]) < 0) }
}
/** The trigger attributes `group`'s control carries: aria-pressed = listed, aria-disabled = empty and not listed, always focusable. */
const triggerOf = (group, listed, empty) => ({ group: group.hook, pressed: listed ? S.state.on : S.state.off, ariaDisabled: empty && !listed ? S.state.on : S.state.off, focusable: true })
/** A group Home lists: a status (by its numeral, in the filter section) or a row zone (by its heading); `title` per language. */
const statusGroup = (status) => Object.freeze({ label: 'the ' + status + ' numeral', key: status, section: HOME.zone.filter, hook: Object.freeze({ [S.groupKey.status]: status }), control: (tab) => pulseOf(tab, status) })
const zoneGroup = (zone) => Object.freeze({ label: 'the ' + zone + ' heading', key: zone, section: zone, zone, hook: Object.freeze({ [S.groupKey.zone]: zone }), control: (tab) => headingIn(tab, zone) })
const titleOf = (group, lang = 'en') => S.title[lang][group.key]
/** A section's own heading controls: its buttons outside its list items, the × left out (a hook-free reading: R1 names none for a listed status). */
function headsOf(section) {
  if (!section) return []
  const inItems = new Set(findAll([section], (n) => n.tag === Z.item).flatMap((li) => findAll([li], () => true)))
  return findAll([section], (n) => n.tag === HOOK.button && !inItems.has(n) && n.props?.[HOOK.action] !== HOME.action.clearFilter)
}
const headingIn = (tab, zone) => headsOf(zoneOf(tab, zone))[0]
const sectionRows = (tab, section) => (section ? tab.byAttr(H.row, undefined, [section]) : [])
/** Presses the group's control (failing when there is none to press). */
async function pressGroup(tab, group, what = group.label) {
  const control = group.control(tab)
  assert.ok(control, what + ': a control to press')
  await tab.press(control, what)
}
/** R1: one native button, aria-pressed `pressed`, no aria-expanded, never disabled, reading the title; a zone's keeps expand-zone. */
function assertHeading(heads, { title, pressed, zone }, what) {
  const [head, more] = heads
  assert.ok(head && !more, what + ': one heading control, got ' + show(heads.map((n) => n.props)))
  const off = S.state.off
  assert.deepEqual([head.tag, pressedOf(head), head.props[S.hook.expanded], String(head.props[S.hook.disabled] ?? off), norm(textOf(head))], [HOOK.button, pressed ? S.state.on : off, undefined, off, title],
    what + ': [tag, aria-pressed, aria-expanded, aria-disabled, text] ' + show(head.props))
  if (zone) assert.equal(head.props[HOOK.action], HOME.action.expandZone, what + ': the expand-zone hook')
}
/** R2 at rest: every numeral unpressed, enabled when non-zero and aria-disabled at 0; every shown zone's heading unpressed; no ×. */
function assertAtRest(tab, what, lang = 'en') {
  for (const s of HOME.pulse) {
    const n = pulseOf(tab, s)
    assert.deepEqual([pressedOf(n), String(n?.props[S.hook.disabled] ?? S.state.off)], [S.state.off, pulseCount(tab, s) === 0 ? S.state.on : S.state.off], what + ': the ' + s + ' numeral ' + show(n?.props))
  }
  for (const z of ZONE.capped.filter((name) => zoneOf(tab, name))) assertHeading(headsOf(zoneOf(tab, z)), { title: titleOf(zoneGroup(z), lang), pressed: false, zone: true }, what + ': the ' + z + ' heading')
  assert.equal(tab.action(HOME.action.clearFilter).length, 0, what + ': no ×')
}
/** R3: the × (the Back label) is one, the last control of the heading's row. */
function assertClear(tab, section, lang, what) {
  const [x, more] = tab.action(HOME.action.clearFilter)
  assert.ok(x && !more && contains(section, x), what + ': one × in the listed section')
  const row = parentsOf(tab).get(x)
  const kids = (row?.children ?? []).filter((n) => typeof n !== 'string')
  assert.ok(kids.at(-1) === x && headsOf(section).some((h) => contains(row, h)), what + ': the × ends the heading\'s row')
  assert.equal(x.props[S.hook.label], S.back[lang], what + ': the ×\'s label')
}
/**
 * R3: Home lists `group` alone: one section, no tile, memo or unassigned session; its heading the group's pressed button;
 * every row of `all` (when given), no peek, the count of its rows (and the Empty line at 0); the × at the heading's end; the pulse kept.
 */
function assertListed(tab, group, all, what, lang = 'en') {
  assert.deepEqual(zonesDrawn(tab), [group.section], what + ': that group alone')
  const section = zoneOf(tab, group.section)
  assert.deepEqual([tab.byAttr(V3.hook.project).length, tab.byAttr(H.memo).length, tab.byAttr(H.unassigned).length], [0, 0, 0], what + ': no tile, memo or unassigned session')
  assertHeading(headsOf(section), { title: titleOf(group, lang), pressed: true, zone: group.zone }, what + ': its heading')
  const rows = sectionRows(tab, section).map((n) => n.props[H.row])
  if (all) assert.deepEqual(sorted(rows), sorted(all), what + ': every row')
  assert.equal(tab.byAttr(Z.peek, undefined, [section]).length, 0, what + ': no peek')
  assert.match(norm(labelText(section)), countPattern(rows.length), what + ': the count of its rows')
  if (rows.length === 0) assert.ok(norm(textOf(section)).includes(S.empty[lang]), what + ': the Empty line: ' + norm(textOf(section)))
  assertClear(tab, section, lang, what)
  assert.deepEqual(HOME.pulse.filter((s) => !pulseOf(tab, s)), [], what + ': the pulse numerals stay')
  return section
}
/** R10: a listed Home's outcome with the group's title and zone name left out. */
function listedShape(tab) {
  const sections = tab.byAttr(H.zone)
  const [section] = sections
  const rows = sectionRows(tab, section)
  const x = tab.action(HOME.action.clearFilter)
  const xRow = x[0] ? parentsOf(tab).get(x[0]) : undefined
  return {
    sections: sections.length,
    heads: headsOf(section).map((h) => [h.tag, pressedOf(h), h.props[S.hook.expanded] ?? null]),
    pressed: section ? findAll([section], (n) => pressedOf(n) === S.state.on).length : 0,
    clear: [x.length, Boolean(xRow) && (xRow.children ?? []).filter((n) => typeof n !== 'string').at(-1) === x[0]],
    rows: rows.map((n) => n.props[H.row]),
    approves: rows.map((r) => actionsIn(r, AP.action).length),
    peeks: section ? tab.byAttr(Z.peek, undefined, [section]).length : 0,
    enter: Boolean(section) && classOn(tab, H.zone, section.props[H.zone], MOTION.cls.enter),
    counted: Boolean(section) && countPattern(rows.length).test(norm(labelText(section))),
    elsewhere: [tileIds(tab).length, tab.byAttr(H.memo).length],
    pulse: HOME.pulse.filter((s) => pulseOf(tab, s)).length,
  }
}
/** R4: Home's zones as drawn: sections, rows, peeks, headings, numerals' pressed state, ×, tiles, memos. */
const zonesShape = (tab) => ({
  zones: zonesDrawn(tab),
  rows: Object.fromEntries(ZONE.capped.map((z) => [z, rowsIn(tab, z)])),
  peeks: Object.fromEntries(ZONE.capped.map((z) => [z, peeksIn(tab, z).map((p) => p.props[Z.peek])])),
  heads: Object.fromEntries(ZONE.capped.map((z) => [z, headsOf(zoneOf(tab, z)).map((h) => [h.tag, pressedOf(h)])])),
  numerals: Object.fromEntries(HOME.pulse.map((s) => [s, pressedOf(pulseOf(tab, s))])),
  clear: tab.action(HOME.action.clearFilter).length, tiles: tileIds(tab), memos: tab.byAttr(H.memo).length,
})
/** R4: Home is back to its zones exactly as `rest` (the zones shape at rest), nothing pressed. */
function assertZonesBack(tab, rest, what) {
  assert.deepEqual(zonesShape(tab), rest, what + ': the zones as at rest')
  assertAtRest(tab, what)
}
/** Not listed (R5 a row's own control): several sections, no filter, no ×, nothing pressed. */
function assertNotListed(tab, what) {
  assert.ok(zonesDrawn(tab).length > 1 && !zonesDrawn(tab).includes(HOME.zone.filter), what + ': the zones, not a list: ' + show(zonesDrawn(tab)))
  assert.deepEqual([tab.action(HOME.action.clearFilter).length, tab.all().filter((n) => pressedOf(n) === S.state.on).length], [0, 0], what + ': no ×, nothing pressed')
}
const onProject = (tab) => tab.byAttr(V3.hook.breadcrumb).length >= 1 && tab.byAttr(H.zone).length === 0
const toHome = (tab) => tab.press(tab.byAttr(V3.hook.crumb, V3.home)[0], 'the Home crumb')
const firstRow = (tab, section) => sectionRows(tab, section)[0]
const rowPath = (row) => findAll([row], (n) => String(n.props?.className ?? '').split(/\s+/).includes(S.css.rowPath))[0]

/** R10 test data: groups coincide (every in_progress task runs a session and nothing else does, no blocked task needs the owner, Needs you holds only awaiting_review tasks), spread over Projects. */
const COINCIDE = Object.freeze({ base: 400, step: 10, rows: ZONE.rows + 1, alone: 1, projects: Object.freeze([P.alpha, P.gamma, DEFAULT_PROJECT]) })
const COINCIDE_TASK = Object.freeze({ in_progress: ZONE_TASK.running, blocked: ZONE_TASK.blocked, awaiting_review: ZONE_TASK.needs, watching: (n) => task(n, { status: 'watching' }) })
function coincideTasks() {
  return HOME.pulse.flatMap((status, i) => Array.from({ length: S.coincide[status] ? COINCIDE.rows : COINCIDE.alone }, (_, j) => {
    const p = COINCIDE.projects[j % COINCIDE.projects.length]
    return { ...COINCIDE_TASK[status](COINCIDE.base + i * COINCIDE.step + j), project_id: p.id, project_path: pathOf(p) }
  }))
}
const idsOf = (tasks, status) => tasks.filter((t) => t.status === status).map((t) => t.id)
/** The coinciding fixture's rows of `group`: its status's tasks, or those of the status coinciding with its zone. */
const groupIds = (tasks, group) => idsOf(tasks, group.zone ? Object.keys(S.coincide).find((s) => S.coincide[s] === group.key) : group.key)

/** R10: lists `group` and reads its shape (then `whileListed()`), releases by ×, lists it again and releases by a second press: both back to `rest`. */
async function listAndRelease(tab, group, all, rest, whileListed = () => {}) {
  await pressGroup(tab, group)
  assertListed(tab, group, all, group.label)
  whileListed()
  const shape = listedShape(tab)
  await clearFilter(tab)
  assertZonesBack(tab, rest, group.label + ', then ×')
  await pressGroup(tab, group)
  await pressGroup(tab, group, group.label + ' again')
  assertZonesBack(tab, rest, group.label + ' pressed twice')
  return shape
}

// R6: on Home with a page element per drawn node (page.mjs `dom`), a click first focuses the pressed button as Chromium does.
const describe = (e) => (e ? e.localName + show(Object.fromEntries(e.attributes)) : 'nothing')
/** The document's active element is `node`'s page element. */
function assertFocus(tab, node, what) {
  const [active, own] = [tab.activeElement(), tab.elementOf(node)]
  assert.ok(own && active === own, what + ': focused ' + describe(active) + ', expected ' + describe(own))
}
/** Page-side (plain source): the computed background colour of the first element matching the selector. */
const backgroundProbe = (sel) => { const el = document.querySelector(sel); return el ? getComputedStyle(el).backgroundColor : null }
const selectorOf = (attr, value) => '[' + attr + '="' + value + '"]'

export function registerHomeCases() {
  caseTest('TBH-EP-01', 'cockpit vs Project page', '(updated, ZONE, BAR, v4) Home: no breadcrumb, the sticky header holds the four pulse numerals with their counts, the zones in order (needs, running, blocked, projects, memos) with the memo, no Global procedures tile (the corner Procedures button instead), no task card, no unassigned section, no status bar or progress measure; a Project page (a tile pressed): the breadcrumb and the summary counts, no pulse, no zone (its status bar: TBBAR-*)', async (c) => {
    const tab = await home(c)
    assert.deepEqual(tab.byAttr(V3.hook.breadcrumb), [], 'Home has no breadcrumb')
    const sticky = tab.byAttr(H.sticky)[0]
    assert.ok(sticky, 'the sticky header')
    for (const s of HOME.pulse) assert.ok(pulseOf(tab, s) && contains(sticky, pulseOf(tab, s)), 'the ' + s + ' numeral sits in the sticky header')
    assert.deepEqual(pulseCounts(tab), openCounts(homeTasks()), 'the numerals count every open task')
    const order = tab.walk().map((e) => e.node)
    const zones = HOME.zoneOrder.map((z) => zoneOf(tab, z))
    assert.ok(zones.every(Boolean), 'every zone is drawn: ' + show(HOME.zoneOrder.map((z, i) => [z, Boolean(zones[i])])))
    assert.deepEqual(zones.map((z) => order.indexOf(z)), [...zones.map((z) => order.indexOf(z))].sort((a, b) => a - b), 'the zones in priority order')
    assert.ok(tab.byAttr(H.memo).length >= 1 && contains(zoneOf(tab, HOME.zone.memos), tab.byAttr(H.memo)[0]), 'the memo in the memos zone')
    assert.deepEqual([tab.action(HOME.action.proceduresTile).length, tab.action(HOME.action.procedures).length], [0, 1], 'ZONE: no Global procedures tile; Home\'s corner Procedures button')
    assert.deepEqual(tab.byAttr('data-fishball-task').map((n) => n.props['data-fishball-task']), [], 'Q5: no task card on Home')
    assert.deepEqual(tab.byAttr(H.unassigned), [], 'Q6: no unassigned section while there is none')
    assertNoProgress(tab, 'Home')
    await tab.press(tile(tab, P.alpha.id), P.alpha.name)
    assert.ok(tab.byAttr(V3.hook.breadcrumb).length >= 1, 'the Project page keeps its breadcrumb')
    assert.ok(tab.byAttr(H.count).length >= 1, 'and its summary counts')
    assert.deepEqual([tab.byAttr(H.pulse).length, tab.byAttr(H.zone).length], [0, 0], 'no pulse and no zone on a Project page')
  })
  caseTest('TBH-DT-01', 'zones', '(updated, ZONE: each zone read whole, expanded when capped) Needs you holds exactly the awaiting_review task, the step in review, the session waiting for the owner and the unresolved userFeedback block; Running the task with a running session; Blocked the blocked step and the pending time hook; (v4) in_progress tasks with no session and watching tasks are in no zone; Approve only on the awaiting_review row and Approve step only on the step-review row (Q2), each posting its task and review id (in the expanded Needs you); a row\'s title quotes its task', async (c) => {
    const tab = await home(c)
    const approves = (rid) => { const row = tab.byAttr(H.row, rid)[0]; return [rid, [actionsIn(row, AP.action).length, actionsIn(row, HOME.action.approveStep).length]] }
    const seen = {}
    for (const zone of ZONE.capped) seen[zone] = await allRows(tab, zone, approves)
    const ids = (zone) => seen[zone].map(([rid]) => rid)
    assert.deepEqual([sorted(ids(HOME.zone.needs)), ids(HOME.zone.running), sorted(ids(HOME.zone.blocked))], [sorted(NEEDS), RUNNING, sorted(BLOCKED)], 'Needs you, Running, Blocked')
    for (const n of ELSEWHERE) assert.ok(!Object.values(seen).flat().some(([rid]) => rid === id(n)), id(n) + ' is in no zone')
    const byRow = Object.fromEntries(Object.values(seen).flat())
    assert.deepEqual([1, 2, 3, 4, 5, 6, 7].map((n) => byRow[id(n)]), [[1, 0], [0, 1], [0, 0], [0, 0], [0, 0], [0, 0], [0, 0]], 'Approve per row')
    const calls = []
    tab.answer(AP.route, approveAnswer(calls, homeTasks()[0]))
    await tab.press(expandOf(tab, HOME.zone.needs), 'expand Needs you')
    await tab.press(actionsIn(rowOf(tab, 1), AP.action)[0], 'Approve')
    await tab.press(actionsIn(rowOf(tab, 2), HOME.action.approveStep)[0], 'Approve step')
    assert.deepEqual(calls.map((b) => [b?.taskId, b?.reviewId]), [[id(1), TASK_REVIEW_ID], [id(2), STEP_REVIEW_ID]], show(calls))
    const quote = findAll([rowOf(tab, 3)], (n) => n.props?.[Q.hook.quote] !== undefined)[0]
    await tab.press(quote, 'the title of row 3')
    assert.equal(tab.quotes.calls.length, 1, 'one quote: ' + show(tab.quotes.calls))
    assert.ok(tab.quotes.calls[0].text.includes(id(3)), 'the quote names the task: ' + tab.quotes.calls[0].text)
  })
  caseTest('TBH-ST-01', 'pulse filter', 'pressing the Blocked numeral (aria-pressed true) lists every blocked task across Projects in the filter zone; clear-filter returns to the zones; pressing the numeral twice releases it; a status with no task shows 0 and is aria-disabled', async (c) => {
    const tab = await home(c)
    const blocked = () => pulseOf(tab, 'blocked')
    assert.ok(!truthy(blocked().props[H.pressed]), 'not pressed at rest')
    await tab.press(blocked(), 'Blocked numeral')
    assert.ok(truthy(blocked().props[H.pressed]), 'pressed')
    const expected = homeTasks().filter((t) => t.status === 'blocked').map((t) => t.id)
    assert.deepEqual(sorted(rowsIn(tab, HOME.zone.filter)), sorted(expected), 'every blocked task, needs-you ones included')
    await clearFilter(tab)
    assert.equal(zoneOf(tab, HOME.zone.filter), undefined, 'the filter is gone')
    assert.ok(zoneOf(tab, HOME.zone.needs) && !truthy(blocked().props[H.pressed]), 'the zones are back, the numeral released')
    await tab.press(blocked(), 'Blocked numeral')
    await tab.press(blocked(), 'Blocked numeral again')
    assert.deepEqual([zoneOf(tab, HOME.zone.filter), truthy(blocked().props[H.pressed])], [undefined, false], 'a second press releases it')
    await tab.deliver({ ...board(homeTasks({ watching: false }), PROJECTS), revision: 2 })
    assert.deepEqual([pulseCount(tab, 'watching'), String(pulseOf(tab, 'watching')?.props[H.disabled])], [0, 'true'], 'a zero numeral')
  })
  caseTest('R3-P2-filter', 'sibling step reviews', '(updated, §0: the task awaiting_review) with two sibling steps in review, the Awaiting review filter offers Approve step for each step by its name; approving the second posts only its review id; the next frame keeps the first one\'s Approve pending in the filter', async (c) => {
    const tab = await boardTab(c, { open: null })
    await tab.deliver(board([siblingsTask(['awaiting_review', 'awaiting_review'])], PROJECTS))
    const stepApproves = () => actionsIn(zoneOf(tab, HOME.zone.filter), HOME.action.approveStep)
    const labels = () => stepApproves().map((n) => n.props['aria-label']).sort()
    const calls = []
    tab.answer(AP.route, (call) => { calls.push(call.json()); return { status: 200, json: { ok: true, revision: 2, task: siblingsTask(['awaiting_review', 'done']), sessions: [] } } })
    await tab.press(pulseOf(tab, 'awaiting_review'), 'Awaiting review numeral')
    assert.equal(stepApproves().length, SIBLINGS.length, 'one Approve step per sibling review')
    for (const s of SIBLINGS) assert.ok(labels().some((l) => String(l).includes(s.name)), 'an Approve step names ' + s.name + ': ' + show(labels()))
    const [first, second] = SIBLINGS
    await tab.press(stepApproves().find((n) => String(n.props['aria-label']).includes(second.name)), 'Approve ' + second.name)
    assert.deepEqual(calls.map((b) => [b?.taskId, b?.reviewId]), [[id(20), second.reviewId]], 'only the second step\'s decision: ' + show(calls))
    await tab.deliver({ ...board([siblingsTask(['awaiting_review', 'done'])], PROJECTS), revision: 2 })
    assert.ok(labels().length === 1 && String(labels()[0]).includes(first.name), 'the first step\'s review is still pending: ' + show(labels()))
  })
  caseTest('TBH-BVA-01', 'tiles', 'Q4: the root tiles order the ones needing the owner first (by open count, a tie by name) before a busier tile with no needs, then the empty one; each needing tile has its needs badge with the subtree count; the completed root is hidden until "Show completed (1)" (then "Hide completed (1)", aria-pressed) draws it with data-fishball-completed, the sticky header unchanged', async (c) => {
    const tab = await home(c)
    assert.deepEqual(tileIds(tab), TILE_ORDER, 'the tile order')
    for (const pid of TILE_ORDER) {
      const badge = findAll([tile(tab, pid)], (n) => n.props?.[H.needs] !== undefined)[0]
      const want = NEEDS_BADGE[pid]
      assert.deepEqual(badge ? [String(badge.props[H.needs]), textOf(badge).trim()] : null, want ? [String(want), String(want)] : null, 'the needs badge of ' + pid)
    }
    const toggle = () => tab.action(V3.action.toggleCompleted)[0]
    const shown = () => [tileIds(tab).includes(P.archive.id), norm(textOf(toggle())), String(toggle().props[V3.hook.pressed]), textOf(tab.byAttr(H.sticky)[0])]
    const [, , , header] = shown()
    assert.deepEqual(shown(), [false, V3.copy.toggle(false, 1), 'false', header], 'the completed root is hidden')
    await tab.press(toggle(), 'Show completed')
    assert.deepEqual(shown(), [true, V3.copy.toggle(true, 1), 'true', header], 'revealed, the header unchanged')
    const archive = tile(tab, P.archive.id)
    assert.ok(archive.props[H.completed] !== undefined && archive.props[H.completed] !== false, 'the completed tile: ' + show(archive?.props))
    await tab.press(toggle(), 'Hide completed')
    assert.deepEqual(shown(), [false, V3.copy.toggle(false, 1), 'false', header], 'hidden again')
  })

  // ================================================================ ZONE: capped zones and the peek (listing them: SHARE below)
  for (const k of S.rows.filter((n) => n > 0)) {
    caseTest('TBH-BVA-02', k + ' rows', '(updated, SHARE: the heading and the listing are TBH-SHARE-BVA-01 / BVA-02) with ' + k + ' row(s) in each of Needs you, Running and Blocked, each zone draws at most ' + ZONE.rows + ' rows and its heading counts ' + k + '; from ' + (ZONE.rows + 1) + ' rows one inert, aria-hidden peek li of the next row (no row hook), last in the list', async (c) => {
      const { tab } = await zonesHome(c, k)
      for (const zone of ZONE.capped) assertCapped(tab, zone, zoneIds(zone, k))
    })
  }
  tr('TBH-BVA-03', 'peek height', 'rendered at ' + BOUND.tabPx + ' px: the peek is drawn ' + ZONE.peekRatio.low + '–' + ZONE.peekRatio.high + ' of a Home row\'s height (about half, clipped)', async (c) => {
    const tab = await home(c, zoneTasks({ needs: ZONE.rows + 1 }))
    const probe = (sel) => {
      const zone = document.querySelector(sel.zone)
      const h = (el) => (el ? el.getBoundingClientRect().height : null)
      return { peek: h(zone?.querySelector(sel.peek)), row: h(zone?.querySelector(sel.row)) }
    }
    const sel = { zone: '[' + H.zone + '="' + HOME.zone.needs + '"]', peek: '[' + Z.peek + ']', row: '[' + H.row + ']' }
    const p = await inChromium(tab, { theme: THEME.light, width: BOUND.tabPx }, (page) => page.evaluate(probe, sel))
    assert.ok(p.peek > 0 && p.row > 0, 'both drawn: ' + show(p))
    const ratio = p.peek / p.row
    assert.ok(ratio >= ZONE.peekRatio.low && ratio <= ZONE.peekRatio.high, 'peek / row height ' + ratio.toFixed(2) + ': ' + show(p))
  })

  // ================================================================ SHARE: the numeral and the zone heading share one behaviour
  // (the owner, 2026-12-06; supersedes ZONE's disclosure heading, TBH-ST-02 and TBH-DT-02's "a 2-row zone does nothing")
  caseTest('TBH-SHARE-BVA-01', 'controls at rest', 'R1 / R2 with ' + S.rows.join(', ') + ' rows in each of Needs you, Running and Blocked: a zone of 0 rows is not shown; every shown zone\'s heading is one native button (expand-zone) reading its title with aria-pressed false, no aria-expanded, not disabled, at ' + (ZONE.rows - 1) + ' and ' + ZONE.rows + ' rows too; each numeral is a native button, aria-pressed false, aria-disabled true at 0 and enabled otherwise', async (c) => {
    await inputs(S.rows.map((k) => [k + ' rows', k]), async (label, k) => {
      const { tab } = await zonesHome(c, k)
      assert.deepEqual(ZONE.capped.filter((z) => zoneOf(tab, z)), k ? ZONE.capped : [], 'the zones shown')
      assert.deepEqual(HOME.pulse.map((s) => pulseOf(tab, s)?.tag), HOME.pulse.map(() => HOOK.button), 'the numerals are native buttons')
      assertAtRest(tab, label)
    })
  })
  caseTest('TBH-SHARE-BVA-02', 'heading per zone size', 'R2–R4 for each of Needs you, Running and Blocked with ' + S.rows.filter((k) => k > 0).join(', ') + ' rows: its heading lists that zone alone (its pressed heading, every row in the zone\'s order: the drawn rows, then the peeked one; its count, no peek, the × at the heading\'s end, the pulse kept); × or the heading pressed again returns the zones as at rest', async (c) => {
    const table = ZONE.capped.flatMap((zone) => S.rows.filter((k) => k > 0).map((k) => [zone + ' with ' + k, zone, k]))
    await inputs(table, async (label, zone, k) => {
      const { tab } = await zonesHome(c, k)
      const collapsed = [...rowsIn(tab, zone), ...peeksIn(tab, zone).map((p) => p.props[Z.peek])]
      await listAndRelease(tab, zoneGroup(zone), zoneIds(zone, k), zonesShape(tab), () => {
        assert.deepEqual(rowsIn(tab, zone).slice(0, collapsed.length), collapsed, label + ': the zone\'s order (the drawn rows, then the peeked one)')
      })
    })
  })
  /** R5 inputs: the plain parts of a zone and a row's own controls (with the effect each has: [quotes, approves, a Project page]). */
  const PLAIN = Object.freeze([
    Object.freeze({ label: 'the zone background', target: (tab, section) => section }),
    Object.freeze({ label: 'its peek row', peek: true, target: (tab, section) => tab.byAttr(Z.peek, undefined, [section])[0] }),
    Object.freeze({ label: 'its peek row\'s title', peek: true, target: (tab, section) => tab.byAttr(Q.hook.quote, undefined, tab.byAttr(Z.peek, undefined, [section]))[0] }),
  ])
  const ROW_CONTROLS = Object.freeze([
    Object.freeze({ label: 'a row title', effect: [1, 0, false], target: (tab, section) => tab.byAttr(Q.hook.quote, undefined, [firstRow(tab, section)])[0] }),
    Object.freeze({ label: 'a row\'s Project path', effect: [0, 0, true], target: (tab, section) => rowPath(firstRow(tab, section)) }),
    Object.freeze({ label: 'a row\'s Approve', effect: [0, 1, false], zones: Object.freeze([HOME.zone.needs]), target: (tab, section) => actionsIn(firstRow(tab, section), AP.action)[0] }),
  ])
  const NO_EFFECT = Object.freeze([0, 0, false])
  const sized = (parts) => ZONE.capped.flatMap((zone) => S.rows.filter((k) => k > 0).flatMap((k) => parts
    .filter((p) => (!p.peek || k > ZONE.rows) && (!p.zones || p.zones.includes(zone))).map((p) => [zone + ' with ' + k + ', ' + p.label, zone, k, p])))
  const R5 = Object.freeze([
    Object.freeze({ row: 'unlisted plain part', listed: false, parts: PLAIN, says: 'on an unlisted zone\'s plain parts (background, peek row, its title) lists that zone like its heading, no quote, no approve' }),
    Object.freeze({ row: 'unlisted row control', listed: false, parts: ROW_CONTROLS, says: 'on a row\'s own control (title quotes, path opens the Project, Approve approves) acts for itself and lists nothing' }),
    Object.freeze({ row: 'listed plain part', listed: true, parts: PLAIN.filter((p) => !p.peek), says: 'on a listed zone\'s background changes nothing' }),
    Object.freeze({ row: 'listed row control', listed: true, parts: ROW_CONTROLS, says: 'on a listed row\'s own control acts for itself; the zone stays listed (or the Project opens)' }),
  ])
  for (const part of R5) {
    caseTest('TBH-SHARE-DT-01', part.row, 'R5 with ' + S.rows.filter((k) => k > 0).join(', ') + ' rows in each zone: a click ' + part.says, async (c) => {
      await inputs(sized(part.parts), async (label, zone, k, p) => {
        const { tab, approves } = await zonesHome(c, k)
        const group = zoneGroup(zone)
        if (part.listed) await pressGroup(tab, group)
        const before = listedShape(tab)
        await clickAt(tab, p.target(tab, zoneOf(tab, zone)))
        const effect = p.effect ?? NO_EFFECT
        assert.deepEqual([tab.quotes.calls.length, approves.length, onProject(tab)], effect, label + ': [quotes, approves, a Project page]')
        if (effect[2]) return
        if (part.listed && !p.effect) assert.deepEqual(listedShape(tab), before, label + ': nothing changes')
        if (part.listed || !p.effect) assertListed(tab, group, p.effect ? undefined : zoneIds(zone, k), label)
        else assertNotListed(tab, label)
      })
    })
  }

  // R4 transitions on the zones fixture without the watching task (its numeral 0): each step's control, then the state.
  const ST_TASKS = homeTasks({ watching: false })
  const REST = Object.freeze({ rest: true })
  const PROJECT_PAGE = Object.freeze({ project: true })
  const G = Object.freeze({
    blocked: statusGroup('blocked'), inProgress: statusGroup('in_progress'), review: statusGroup('awaiting_review'), zero: statusGroup('watching'),
    needs: zoneGroup(HOME.zone.needs), running: zoneGroup(HOME.zone.running), blockedZone: zoneGroup(HOME.zone.blocked),
  })
  const listed = (group, all = idsOf(ST_TASKS, group.key)) => Object.freeze({ group, all })
  const L = Object.freeze({ blocked: listed(G.blocked), inProgress: listed(G.inProgress), review: listed(G.review), needs: listed(G.needs, NEEDS), running: listed(G.running, RUNNING), blockedZone: listed(G.blockedZone, BLOCKED) })
  const press = (group) => (tab) => pressGroup(tab, group)
  const pressListedHeading = (tab) => tab.press(headsOf(tab.byAttr(H.zone)[0])[0], 'the listed heading')
  const openRowProject = (tab) => clickAt(tab, rowPath(firstRow(tab, tab.byAttr(H.zone)[0])))
  const TRANSITIONS = Object.freeze([
    ['numeral, the same numeral', [[press(G.blocked), L.blocked], [press(G.blocked), REST]]],
    ['numeral, ×', [[press(G.blocked), L.blocked], [clearFilter, REST]]],
    ['numeral, the listed status\'s heading', [[press(G.blocked), L.blocked], [pressListedHeading, REST]]],
    ['Needs you heading (4 rows), the same heading', [[press(G.needs), L.needs], [press(G.needs), REST]]],
    ['Needs you heading, ×', [[press(G.needs), L.needs], [clearFilter, REST]]],
    ['Running heading (1 row), ×', [[press(G.running), L.running], [clearFilter, REST]]],
    ['Blocked heading (2 rows), the same heading', [[press(G.blockedZone), L.blockedZone], [press(G.blockedZone), REST]]],
    ['Needs you heading, the Awaiting review numeral, ×', [[press(G.needs), L.needs], [press(G.review), L.review], [clearFilter, REST]]],
    ['numeral, another numeral, that numeral again', [[press(G.blocked), L.blocked], [press(G.inProgress), L.inProgress], [press(G.inProgress), REST]]],
    ['a 0 numeral at rest', [[press(G.zero), REST]]],
    ['numeral, a 0 numeral', [[press(G.blocked), L.blocked], [press(G.zero), L.blocked]]],
    ['Needs you heading, a 0 numeral', [[press(G.needs), L.needs], [press(G.zero), L.needs]]],
    ['numeral, a row\'s Project, Home', [[press(G.blocked), L.blocked], [openRowProject, PROJECT_PAGE], [toHome, REST]]],
    ['Needs you heading, a row\'s Project, Home', [[press(G.needs), L.needs], [openRowProject, PROJECT_PAGE], [toHome, REST]]],
  ])
  /** Runs each transition row of `table` from the ST_TASKS zones: each step's act, then its expected state. */
  const runTransitions = (c, table) => inputs(table, async (label, steps) => {
    const tab = await home(c, ST_TASKS)
    const rest = zonesShape(tab)
    for (const [i, [act, expect]] of steps.entries()) {
      const what = label + ', step ' + (i + 1)
      await act(tab)
      if (expect === REST) assertZonesBack(tab, rest, what)
      else if (expect === PROJECT_PAGE) assert.ok(onProject(tab), what + ': the Project page')
      else assertListed(tab, expect.group, expect.all, what)
    }
  })
  caseTest('TBH-SHARE-ST-01', 'transitions', 'R2 / R4 from the zones: listed by a numeral or a heading (1, 2 and 4 rows), the same control again, the ×, or a listed status\'s own heading returns the zones as at rest (capped, the peek, tiles and memos, nothing pressed); another non-zero numeral lists its status instead; a 0 numeral (aria-disabled) changes nothing at rest or listed; a row\'s Project then Home shows the zones', (c) => runTransitions(c, TRANSITIONS))
  const unblocked = () => homeTasks().map((t) => (t.status === G.blocked.key ? { ...t, status: G.inProgress.key, version: 2, block: undefined, blockedReason: undefined, procedure: undefined } : t))
  const EMPTIED = Object.freeze([
    ['its numeral', press(G.blocked)],
    ['the ×', clearFilter],
    ['its heading', pressListedHeading],
  ])
  caseTest('TBH-SHARE-ST-02', 'a listed status emptied', 'R2 / R3: the Blocked numeral listed, then a frame with no blocked task: the list shows the Empty line, count 0, its pressed heading and the ×; the numeral reads 0, stays pressed and is not disabled; its numeral, the × or its heading releases it (the zones, nothing pressed, the 0 numeral aria-disabled)', async (c) => {
    await inputs(EMPTIED, async (label, release) => {
      const tab = await home(c)
      await pressGroup(tab, G.blocked)
      await tab.deliver(homeFrame(unblocked(), 2))
      assertListed(tab, G.blocked, [], label + ': emptied')
      const n = pulseOf(tab, G.blocked.key)
      assert.deepEqual([pulseCount(tab, G.blocked.key), pressedOf(n), String(n?.props[S.hook.disabled] ?? S.state.off)], [0, S.state.on, S.state.off], label + ': the pressed 0 numeral ' + show(n?.props))
      await release(tab)
      assert.ok(zonesDrawn(tab).length > 1 && !zonesDrawn(tab).includes(HOME.zone.filter), label + ': the zones back: ' + show(zonesDrawn(tab)))
      assertAtRest(tab, label + ': released')
    })
  })
  const homeHeading = (tab) => findAll(tab.byAttr(H.sticky), (n) => n.tag === HOOK.heading)[0]
  const clearOf = (tab) => tab.action(HOME.action.clearFilter)[0]
  /** R6 inputs: [label, setup steps, the pressed control, where focus lands, its aria-pressed then]. */
  const FOCUS = Object.freeze([
    ['a numeral', [], (tab) => pulseOf(tab, G.blocked.key), (tab) => pulseOf(tab, G.blocked.key), S.state.on],
    ['a zone heading', [], (tab) => headingIn(tab, G.needs.key), (tab) => headingIn(tab, G.needs.key), S.state.on],
    ['that zone heading again', [press(G.needs)], (tab) => headingIn(tab, G.needs.key), (tab) => headingIn(tab, G.needs.key), S.state.off],
    ['a listed status\'s heading', [press(G.blocked)], (tab) => headsOf(tab.byAttr(H.zone)[0])[0], (tab) => pulseOf(tab, G.blocked.key), S.state.off],
    ['× of a listed status', [press(G.blocked)], clearOf, homeHeading, undefined],
    ['× of a listed zone', [press(G.needs)], clearOf, homeHeading, undefined],
  ])
  caseTest('TBH-SHARE-ST-03', 'focus', 'R6 with a page element per drawn node (document.activeElement; a click focusing the pressed button first, as Chromium does): a numeral keeps focus; a zone heading\'s focus is on that zone\'s pressed heading, and pressed again on its heading in the zones; a listed status\'s heading moves focus to its numeral; × moves focus to Home\'s screen heading (h2) on both paths', async (c) => {
    await inputs(FOCUS, async (label, setup, control, lands, pressed) => {
      const tab = await home(c, homeTasks(), { dom: true })
      for (const act of setup) await act(tab)
      const node = control(tab)
      assert.ok(tab.elementOf(node), label + ': the control\'s page element')
      tab.elementOf(node).focus()
      await tab.press(node, label)
      assert.equal(pressedOf(lands(tab)), pressed, label + ': where focus lands, aria-pressed')
      assertFocus(tab, lands(tab), label)
    })
  })
  // ================================================================ one trigger (the owner, 2026-12-09): the numeral, a heading,
  // an unlisted zone's plain part and the × act through one rule: toggle the listing when the group has rows or is listed.
  // Clicks here bubble through the drawn ancestors (clickAt), as a browser's do, so one press must toggle exactly once.
  const click = (group) => (tab) => clickAt(tab, group.control(tab))
  const clickListedHeading = (tab) => clickAt(tab, headsOf(tab.byAttr(H.zone)[0])[0])
  const clickClear = (tab) => clickAt(tab, clearOf(tab))
  const [BACKGROUND, PEEK_ROW] = PLAIN
  const clickPart = (zone, part) => (tab) => clickAt(tab, part.target(tab, zoneOf(tab, zone)))
  caseTest('TBH-SHARE-EP-03', 'trigger attributes at rest', 'with the watching numeral at 0: every numeral carries its group hook {status}, aria-pressed false, aria-disabled true only at 0, and stays focusable (no disabled attribute, no negative tabIndex); every shown zone heading carries {zone}, aria-pressed false, aria-disabled false, focusable', async (c) => {
    const tab = await home(c, ST_TASKS)
    for (const s of HOME.pulse) assert.deepEqual(triggerState(pulseOf(tab, s)), triggerOf(statusGroup(s), false, pulseCount(tab, s) === 0), 'the ' + s + ' numeral ' + show(pulseOf(tab, s)?.props))
    for (const z of ZONE.capped) assert.deepEqual(triggerState(headingIn(tab, z)), triggerOf(zoneGroup(z), false, false), 'the ' + z + ' heading ' + show(headingIn(tab, z)?.props))
  })
  const ONE_TOGGLE = Object.freeze([
    ['Needs you heading (4 rows), the same heading', [[click(G.needs), L.needs], [click(G.needs), REST]]],
    ['Running heading (1 row), ×', [[click(G.running), L.running], [clickClear, REST]]],
    ['Blocked heading (2 rows), the same heading', [[click(G.blockedZone), L.blockedZone], [click(G.blockedZone), REST]]],
    ['Needs you background, its heading', [[clickPart(HOME.zone.needs, BACKGROUND), L.needs], [click(G.needs), REST]]],
    ['Needs you peek row, ×', [[clickPart(HOME.zone.needs, PEEK_ROW), L.needs], [clickClear, REST]]],
    ['Running background, its heading', [[clickPart(HOME.zone.running, BACKGROUND), L.running], [click(G.running), REST]]],
    ['a 1 numeral, the same numeral', [[click(G.inProgress), L.inProgress], [click(G.inProgress), REST]]],
    ['a 0 numeral at rest', [[click(G.zero), REST]]],
    ['numeral, the listed status\'s heading', [[click(G.blocked), L.blocked], [clickListedHeading, REST]]],
    ['numeral, ×', [[click(G.blocked), L.blocked], [clickClear, REST]]],
  ])
  caseTest('TBH-SHARE-ST-04', 'one press, one toggle', 'state transitions with each click bubbling through its ancestors as in a browser: an unlisted zone\'s heading lists it exactly once (not list-then-release) and pressed again, or the ×, releases it; its background or peek row lists it and its heading or × releases it; a numeral of 1 lists and releases; a 0 numeral does nothing; a numeral\'s listing is released by its listed heading or the ×', (c) => runTransitions(c, ONE_TOGGLE))
  /** DT inputs: a group listed by its own control, with rows (1 or more) or emptied by a frame after listing (count 0). */
  const withoutNeeds = () => homeTasks().filter((t) => !NEEDS.includes(t.id))
  const EMPTY_FRAME = Object.freeze({ [G.blocked.key]: unblocked, [G.needs.key]: withoutNeeds })
  const LISTINGS = Object.freeze([
    ['in_progress (1 task)', L.inProgress, false], ['blocked (4 tasks)', L.blocked, false], ['blocked emptied (0)', L.blocked, true],
    ['Needs you (4 rows)', L.needs, false], ['Running (1 row)', L.running, false], ['Needs you emptied (0)', L.needs, true],
  ])
  const RELEASES_BY = Object.freeze([
    Object.freeze({ label: 'its own control', act: click }),
    Object.freeze({ label: 'the listed heading', act: () => clickListedHeading, status: true }),
    Object.freeze({ label: 'the ×', act: () => clickClear }),
  ])
  const TRIGGER_TABLE = LISTINGS.flatMap(([label, listing, emptied]) => RELEASES_BY.filter((r) => !r.status || !listing.group.zone)
    .map((r) => [label + ', released by ' + r.label, listing, emptied, r.act(listing.group)]))
  caseTest('TBH-SHARE-DT-04', 'one trigger rule', 'decision table group × count (0 after listing, 1, more) × release (numeral, listed heading, ×; a zone: its heading, ×), clicks bubbling: listed, the heading is pressed, not aria-disabled, focusable, with the group hook ({status} or {zone}); a status\'s numeral carries exactly its listed heading\'s attributes, at 0 too; any release returns the zones at rest, the numeral unpressed and aria-disabled only at 0; clicked again, a group with rows lists again while an empty unlisted one does nothing (an emptied zone is not shown)', async (c) => {
    await inputs(TRIGGER_TABLE, async (label, { group, all }, emptied, release) => {
      const tab = await home(c)
      await click(group)(tab)
      if (emptied) await tab.deliver(homeFrame(EMPTY_FRAME[group.key](), 2))
      const rows = emptied ? [] : all
      assertListed(tab, group, rows, label + ': listed')
      const head = headsOf(zoneOf(tab, group.section))[0]
      assert.deepEqual(triggerState(head), triggerOf(group, true, emptied), label + ': the listed heading ' + show(head?.props))
      if (!group.zone) assert.deepEqual(triggerState(pulseOf(tab, group.key)), triggerState(head), label + ': the numeral as its listed heading')
      await release(tab)
      assertAtRest(tab, label + ': released')
      if (!group.zone) assert.deepEqual(triggerState(group.control(tab)), triggerOf(group, false, emptied), label + ': the numeral released')
      if (group.zone && emptied) return assert.equal(zoneOf(tab, group.zone), undefined, label + ': an empty unlisted zone is not shown')
      await click(group)(tab)
      if (!emptied) return assertListed(tab, group, rows, label + ': listed again')
      assertNotListed(tab, label + ': an empty unlisted numeral does nothing')
      assertAtRest(tab, label + ': still at rest')
    })
  })
  caseTest('TBH-SHARE-DT-02', 'numeral vs heading', 'R10 with coinciding groups (every in_progress task runs a session and nothing else does; no blocked task needs the owner; Needs you is the awaiting_review tasks, ' + COINCIDE.rows + ' each over Projects), for every open status: its numeral lists it (R3, Approve on every awaiting_review row); in_progress / Running, blocked / Blocked and awaiting_review / Needs you list the same outcome by numeral and by heading (sections, pressed heading, ×, row ids in order, Approve per row, no peek, ' + MOTION.cls.enter + ', count, no tile or memo, the pulse), title and zone name aside; × and a second press return the same zones as at rest on both paths; watching (no zone) by its numeral alone', async (c) => {
    const tasks = coincideTasks()
    await inputs(HOME.pulse.map((s) => [s, s]), async (label, status) => {
      const tab = await home(c, tasks)
      const rest = zonesShape(tab)
      assertAtRest(tab, label + ' at rest')
      const all = idsOf(tasks, status)
      const byNumeral = await listAndRelease(tab, statusGroup(status), all, rest)
      if (status === S.approves) assert.deepEqual(byNumeral.approves, all.map(() => 1), 'an Approve on every row')
      const zone = S.coincide[status]
      if (zone) assert.deepEqual(await listAndRelease(tab, zoneGroup(zone), all, rest), byNumeral, 'the ' + zone + ' heading lists as the numeral does')
    })
  })
  caseTest('TBH-SHARE-EP-01', 'copy', 'R9 in ' + S.langs.join(' and ') + ': each zone heading reads its title, each numeral is labelled "<status> (<n>)" (zh "<status>（<n>）"); listed by any numeral or heading, its heading reads that group\'s title and the × is labelled ' + show(Object.values(S.back)), async (c) => {
    const tasks = coincideTasks()
    await inputs(S.langs.map((l) => [l, l]), async (label, lang) => {
      const tab = await home(c, tasks, { lang })
      assertAtRest(tab, label, lang)
      for (const s of HOME.pulse) assert.equal(pulseOf(tab, s)?.props[S.hook.label], S.countLabel[lang](S.title[lang][s], idsOf(tasks, s).length), label + ': the ' + s + ' numeral\'s label')
      for (const group of [...HOME.pulse.map((s) => statusGroup(s)), ...ZONE.capped.map((z) => zoneGroup(z))]) {
        await pressGroup(tab, group)
        assertListed(tab, group, groupIds(tasks, group), label + ', ' + group.label, lang)
        await clearFilter(tab)
      }
    })
  })
  /** R7 / R8 inputs: one numeral and one zone heading; the selector of their control in the rendered page. */
  const PATHS = Object.freeze([
    ['the Blocked numeral', G.blocked, selectorOf(H.pulse, G.blocked.key)],
    ['the Needs you heading', G.needs, selectorOf(H.zone, G.needs.key) + ' ' + selectorOf(HOOK.action, HOME.action.expandZone)],
  ])
  tr('TBH-SHARE-EP-02', 'pressed look', 'R7 rendered at ' + BOUND.tabPx + ' px (light): a pressed numeral\'s and a pressed zone heading\'s computed background differ from their unpressed ones and are not transparent', async (c) => {
    await inputs(PATHS, async (label, group, sel) => {
      const tab = await home(c)
      const background = () => inChromium(tab, { theme: THEME.light, width: BOUND.tabPx }, (page) => page.evaluate(backgroundProbe, sel))
      const unpressed = await background()
      await pressGroup(tab, group)
      const pressed = await background()
      assert.ok(pressed !== null && pressed !== unpressed && !S.transparent.includes(pressed), label + ': ' + show({ unpressed, pressed }))
    })
  })
  // DISCLOSE / SHARE R8: listing and releasing re-draw Home's sections wearing fb-tb-enter, on both paths and both releases.
  const RELEASES = Object.freeze([['×', clearFilter], ['a second press', (tab, group) => pressGroup(tab, group)]])
  const MOTION_PATHS = PATHS.flatMap(([label, group]) => RELEASES.map(([how, release]) => [label + ', ' + how, group, release]))
  caseTest('TBM-ST-04', 'list and release', '(updated, SHARE R8) Home listed by the Blocked numeral or the Needs you heading: the one section drawn wears ' + MOTION.cls.enter + '; × or a second press draws the zones back, each wearing ' + MOTION.cls.enter, async (c) => {
    await inputs(MOTION_PATHS, async (label, group, release) => {
      const tab = await home(c)
      const still = () => zonesDrawn(tab).filter((z) => !classOn(tab, H.zone, z, MOTION.cls.enter))
      await pressGroup(tab, group)
      assert.ok(await soon(tab, () => zonesDrawn(tab).length === 1 && still().length === 0), label + ': the listed section enters: ' + show({ zones: zonesDrawn(tab), still: still() }))
      await release(tab, group)
      assert.ok(await soon(tab, () => zonesDrawn(tab).length > 1 && still().length === 0), label + ': the zones drawn back enter: ' + show({ zones: zonesDrawn(tab), still: still() }))
    })
  })
  tr('TBH-SHARE-DT-03', 'reduced motion', 'R8 rendered with prefers-reduced-motion: reduce: Home listed by the Blocked numeral or the Needs you heading, and its zones after ×, run no animation', async (c) => {
    await inputs(PATHS, async (label, group) => {
      const tab = await home(c, homeTasks(), { media: reducedMotion })
      const running = () => inChromium(tab, { theme: THEME.light, width: BOUND.tabPx, reducedMotion: true }, (page) => page.evaluate(() => document.getAnimations().length))
      await pressGroup(tab, group)
      assert.equal(await running(), 0, label + ': listed')
      await clearFilter(tab)
      assert.equal(await running(), 0, label + ': released')
    })
  })
}
