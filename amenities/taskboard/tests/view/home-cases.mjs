// The Home cockpit (TBH-*; docs/design/taskboard-home/): pulse, zones (capped with a peek: ZONE), the numeral listing its
// status with every click on a zone pressing its numeral (SHARE), tiles.
import assert from 'node:assert/strict'
import { caseTest } from 'fishball-test-helpers/cases'
import { contains, findAll, textOf } from 'fishball-test-helpers/react-shim'
import { AP, BOUND, FIXTURE, HOME, HOOK, MOTION, Q, SHARE, THEME, V3, ZONE } from './constants.mjs'
import { DEFAULT_PROJECT, board, boardTab, inChromium, project, session, task } from './page.mjs'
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
const OWNER_WAIT = Object.freeze({ wake: Object.freeze({ state: 'waiting-for-owner', reason: 'waiting-for-owner' }), session: 'waiting' })
/** Needs you rows that are not awaiting_review: a userFeedback question, a blocked task or an in_progress session waiting for the owner; an in_progress task with no session (no zone). */
const LONE = Object.freeze({
  question: (n, more = {}) => task(n, { ...more, status: 'blocked', block: { id: 'k_fbtest' + n, reason: 'fbtest ask the owner', hook: { kind: 'userFeedback', question: { question: 'fbtest which source?' } }, createdAt: 1 } }),
  ownerWait: (n, more = {}) => task(n, { ...more, status: 'blocked', blockedReason: 'waiting_for_owner', wake: OWNER_WAIT.wake, sessions: [session(FIXTURE.sessionId(n), { state: OWNER_WAIT.session })] }),
  sessionWait: (n, more = {}) => task(n, { ...more, status: 'in_progress', wake: OWNER_WAIT.wake, sessions: [session(FIXTURE.sessionId(n), { state: OWNER_WAIT.session })] }),
  idle: (n, more = {}) => task(n, { ...more, status: 'in_progress' }),
})
function homeTasks({ watching = true } = {}) {
  const busy = [12, 13, 14, 15, 16].map((n) => task(n, { project: P.busy }))
  return [
    task(1, { status: 'awaiting_review', review: { id: TASK_REVIEW_ID, ...REVIEW } }),
    // §0 (the owner, 2026-12-06): a step in review makes its task awaiting_review (derived); a blocked step blocks it.
    task(2, { project: P.beta, status: 'awaiting_review', procedure: flow([{ ...STEP, status: 'awaiting_review', reviewId: STEP_REVIEW_ID }]) }),
    LONE.ownerWait(3, { project: P.gamma }),
    LONE.question(4, { project: P.gamma }),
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
// Default is main's root node (owner, Q9, 2026-12-22): drawn first, the other top-level Projects beneath it by need.
const TILE_ORDER = [DEFAULT_PROJECT.id, P.gamma.id, P.alpha.id, P.busy.id, P.zeta.id]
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


// ------------------------------------------------------------------------------- SHARE: one trigger (the owner, 2026-12-06 / 12-09)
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
/** A status Home lists by its numeral (in the filter section): the only group there is; `title` per language. */
const statusGroup = (status) => Object.freeze({ label: 'the ' + status + ' numeral', key: status, section: HOME.zone.filter, hook: Object.freeze({ [S.groupKey.status]: status }), control: (tab) => pulseOf(tab, status) })
const titleOf = (group, lang = 'en') => S.title[lang][group.key]
/** A section's own heading controls: its buttons outside its list items, the × left out (a hook-free reading: R1 names none for a listed status). */
function headsOf(section) {
  if (!section) return []
  const inItems = new Set(findAll([section], (n) => n.tag === Z.item).flatMap((li) => findAll([li], () => true)))
  return findAll([section], (n) => n.tag === HOOK.button && !inItems.has(n) && n.props?.[HOOK.action] !== HOME.action.clearFilter)
}
const headingIn = (tab, zone) => headsOf(zoneOf(tab, zone))[0]
const sectionRows = (tab, section) => (section ? tab.byAttr(H.row, undefined, [section]) : [])
const firstRow = (tab, section) => sectionRows(tab, section)[0]
const rowPath = (row) => findAll([row], (n) => String(n.props?.className ?? '').split(/\s+/).includes(S.css.rowPath))[0]
/** The parts of a zone a plain click can hit (the owner, 2026-12-09: each calls its numeral's click); a peek part needs more than ZONE.rows rows. */
const PART = Object.freeze({
  heading: Object.freeze({ label: 'heading', target: (tab, section) => headsOf(section)[0] }),
  background: Object.freeze({ label: 'background', target: (tab, section) => section }),
  rowArea: Object.freeze({ label: 'row\'s plain area', target: (tab, section) => firstRow(tab, section) }),
  peek: Object.freeze({ label: 'peek row', peek: true, target: (tab, section) => tab.byAttr(Z.peek, undefined, [section])[0] }),
  peekTitle: Object.freeze({ label: 'peek row\'s title', peek: true, target: (tab, section) => tab.byAttr(Q.hook.quote, undefined, tab.byAttr(Z.peek, undefined, [section]))[0] }),
})
/** A zone's part as a trigger: no group of its own, a click on it presses the numeral of S.presses[zone] (`group`). */
const zoneTrigger = (zone, part = PART.heading) => Object.freeze({
  label: 'the ' + zone + ' ' + part.label, zone, group: statusGroup(S.presses[zone]),
  control: (tab) => { const z = zoneOf(tab, zone); return z ? part.target(tab, z) : undefined },
})
/** The group a trigger lists: a zone part's numeral's, or a numeral's own. */
const groupOf = (trigger) => trigger.group ?? trigger
/** Presses the group's control (failing when there is none to press). */
async function pressGroup(tab, group, what = group.label) {
  const control = group.control(tab)
  assert.ok(control, what + ': a control to press')
  await tab.press(control, what)
}
/** A pointer click on the trigger's control, bubbling through its ancestors as a browser's does (one click, one toggle). */
async function clickTrigger(tab, trigger) {
  const control = trigger.control(tab)
  assert.ok(control, trigger.label + ': a control to click')
  await clickAt(tab, control)
}
/** Activates a trigger: a numeral by a press, a zone's part by a bubbling pointer click. */
const act = (tab, trigger) => (trigger.zone ? clickTrigger(tab, trigger) : pressGroup(tab, trigger))
/** Item 5 (the owner, 2026-12-09): every group hook drawn names one status, never a zone. */
function assertStatusHooks(tab, what) {
  const keys = (n) => { try { return Object.keys(JSON.parse(n.props[S.hook.group])) } catch { return null } }
  const other = tab.byAttr(S.hook.group).map(keys).filter((k) => !(k?.length === 1 && k[0] === S.groupKey.status))
  assert.deepEqual(other, [], what + ': only {status} group hooks')
}
/** R1: one native button, aria-pressed `pressed`, aria-disabled `disabled`, no aria-expanded, reading the title; a zone's keeps expand-zone. */
function assertHeading(heads, { title, pressed, disabled = false, zone }, what) {
  const [head, more] = heads
  assert.ok(head && !more, what + ': one heading control, got ' + show(heads.map((n) => n.props)))
  const flag = (on) => (on ? S.state.on : S.state.off)
  assert.deepEqual([head.tag, pressedOf(head), head.props[S.hook.expanded], String(head.props[S.hook.disabled] ?? S.state.off), norm(textOf(head))], [HOOK.button, flag(pressed), undefined, flag(disabled), title],
    what + ': [tag, aria-pressed, aria-disabled, aria-expanded, text] ' + show(head.props))
  if (zone) assert.equal(head.props[HOOK.action], HOME.action.expandZone, what + ': the expand-zone hook')
}
/**
 * R2 at rest: every numeral unpressed, aria-disabled exactly at 0; every shown zone's heading reads its title and wears its
 * numeral's state (group hook, aria-pressed, aria-disabled, focusable); no ×; only {status} hooks.
 */
function assertAtRest(tab, what, lang = 'en') {
  for (const s of HOME.pulse) {
    const n = pulseOf(tab, s)
    assert.deepEqual([pressedOf(n), String(n?.props[S.hook.disabled] ?? S.state.off)], [S.state.off, pulseCount(tab, s) === 0 ? S.state.on : S.state.off], what + ': the ' + s + ' numeral ' + show(n?.props))
  }
  for (const z of ZONE.capped.filter((name) => zoneOf(tab, name))) {
    const status = S.presses[z]
    assertHeading(headsOf(zoneOf(tab, z)), { title: S.title[lang][z], pressed: false, disabled: pulseCount(tab, status) === 0, zone: true }, what + ': the ' + z + ' heading')
    assert.deepEqual(triggerState(headingIn(tab, z)), triggerState(pulseOf(tab, status)), what + ': the ' + z + ' heading wears the ' + status + ' numeral\'s state ' + show(headingIn(tab, z)?.props))
  }
  assert.equal(tab.action(HOME.action.clearFilter).length, 0, what + ': no ×')
  assertStatusHooks(tab, what)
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
 * R3: Home lists the status `group` alone: the filter section, no zone, tile, memo or unassigned session; its heading the
 * status's pressed button; its numeral alone pressed; every row of `all` (when given), no peek, the count of its rows (and the
 * Empty line at 0); the × at the heading's end; the pulse kept; only {status} hooks.
 */
function assertListed(tab, group, all, what, lang = 'en') {
  assert.deepEqual(zonesDrawn(tab), [group.section], what + ': that status alone, no zone')
  const section = zoneOf(tab, group.section)
  assert.deepEqual([tab.byAttr(V3.hook.project).length, tab.byAttr(H.memo).length, tab.byAttr(H.unassigned).length], [0, 0, 0], what + ': no tile, memo or unassigned session')
  assertHeading(headsOf(section), { title: titleOf(group, lang), pressed: true }, what + ': its heading')
  assert.deepEqual(HOME.pulse.map((s) => pressedOf(pulseOf(tab, s))), HOME.pulse.map((s) => (s === group.key ? S.state.on : S.state.off)), what + ': its numeral alone pressed')
  const rows = sectionRows(tab, section).map((n) => n.props[H.row])
  if (all) assert.deepEqual(sorted(rows), sorted(all), what + ': every row')
  assert.equal(tab.byAttr(Z.peek, undefined, [section]).length, 0, what + ': no peek')
  assert.match(norm(labelText(section)), countPattern(rows.length), what + ': the count of its rows')
  if (rows.length === 0) assert.ok(norm(textOf(section)).includes(S.empty[lang]), what + ': the Empty line: ' + norm(textOf(section)))
  assertClear(tab, section, lang, what)
  assert.deepEqual(HOME.pulse.filter((s) => !pulseOf(tab, s)), [], what + ': the pulse numerals stay')
  assertStatusHooks(tab, what)
  return section
}
/** R10: a listed Home's outcome. */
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
const idsOf = (tasks, status) => tasks.filter((t) => t.status === status).map((t) => t.id)
/**
 * Test data: zone rows unlike their numeral's tasks, each capped zone with a peek: Needs you 4 rows (2 awaiting_review, 2
 * blocked needing the owner), Running 3 of 10 in_progress tasks, Blocked 3 of 5 blocked tasks.
 */
const distinctTasks = () => [...homeTasks(), ...zoneTasks({ running: ZONE.rows, blocked: 1 })]

/** R10: `trigger` lists its status (then `whileListed()`); × releases it; triggered again, its numeral releases it: both back to `rest`. */
async function listAndRelease(tab, trigger, all, rest, whileListed = () => {}) {
  const group = groupOf(trigger)
  await act(tab, trigger)
  assertListed(tab, group, all, trigger.label)
  whileListed()
  const shape = listedShape(tab)
  await clearFilter(tab)
  assertZonesBack(tab, rest, trigger.label + ', then ×')
  await act(tab, trigger)
  await pressGroup(tab, group, trigger.label + ', then ' + group.label)
  assertZonesBack(tab, rest, trigger.label + ', then ' + group.label)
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
  caseTest('TBH-EP-01', 'cockpit vs Project page', '(updated, ZONE, BAR, v4) Home: no breadcrumb, the sticky header holds the four pulse numerals with their counts, the zones in order (needs, running, blocked, projects, memos) with the memo, no Global procedures tile (the corner Procedures button instead), no task card, no unassigned section, no status bar or progress measure; a Project page (updated, taskboard-project-entry: opened from a task row\'s Project path, a tile now entering its Project session): the breadcrumb and the summary counts, no pulse, no zone (its status bar: TBBAR-*)', async (c) => {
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
    await tab.openProject(P.alpha.id)
    assert.ok(tab.byAttr(V3.hook.breadcrumb).length >= 1, 'the Project page keeps its breadcrumb')
    assert.ok(tab.byAttr(H.count).length >= 1, 'and its summary counts')
    assert.deepEqual([tab.byAttr(H.pulse).length, tab.byAttr(H.zone).length], [0, 0], 'no pulse and no zone on a Project page')
  })
  caseTest('TBH-DT-01', 'zones', '(updated, SHARE 2026-12-09: a zone lists no rows of its own any more, so each open task is read alone on Home) Needs you holds the awaiting_review task, the step in review, the session waiting for the owner and the unresolved userFeedback block; Running the task with a running session; Blocked the blocked step and the pending time hook; (v4) in_progress tasks with no session and watching tasks are in no zone; Approve only on the awaiting_review row and Approve step only on the step-review row (Q2), each posting its task and review id; a row\'s title quotes its task', async (c) => {
    const where = {}
    for (const t of homeTasks().filter((t) => !V3.closed.includes(t.status))) {
      const tab = await home(c, [t])
      const row = tab.byAttr(H.row, t.id)[0]
      where[t.id] = [ZONE.capped.find((z) => rowsIn(tab, z).includes(t.id)) ?? null, row ? [actionsIn(row, AP.action).length, actionsIn(row, HOME.action.approveStep).length] : null]
    }
    const inZone = (zone) => sorted(Object.keys(where).filter((rid) => where[rid][0] === zone))
    assert.deepEqual([inZone(HOME.zone.needs), inZone(HOME.zone.running), inZone(HOME.zone.blocked)], [sorted(NEEDS), RUNNING, sorted(BLOCKED)], 'Needs you, Running, Blocked: ' + show(where))
    for (const n of ELSEWHERE) assert.equal(where[id(n)]?.[0], null, id(n) + ' is in no zone')
    assert.deepEqual([1, 2, 3, 4, 5, 6, 7].map((n) => where[id(n)][1]), [[1, 0], [0, 1], [0, 0], [0, 0], [0, 0], [0, 0], [0, 0]], 'Approve per row')
    const tab = await home(c, homeTasks().filter((t) => [id(1), id(2)].includes(t.id)))
    const quote = findAll([rowOf(tab, 2)], (n) => n.props?.[Q.hook.quote] !== undefined)[0]
    await tab.press(quote, 'the title of row 2')
    assert.equal(tab.quotes.calls.length, 1, 'one quote: ' + show(tab.quotes.calls))
    assert.ok(tab.quotes.calls[0].text.includes(id(2)), 'the quote names the task: ' + tab.quotes.calls[0].text)
    const calls = []
    tab.answer(AP.route, approveAnswer(calls, homeTasks()[0]))
    await tab.press(actionsIn(rowOf(tab, 1), AP.action)[0], 'Approve')
    await tab.press(actionsIn(rowOf(tab, 2), HOME.action.approveStep)[0], 'Approve step')
    assert.deepEqual(calls.map((b) => [b?.taskId, b?.reviewId]), [[id(1), TASK_REVIEW_ID], [id(2), STEP_REVIEW_ID]], show(calls))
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

  // ================================================================ ZONE: capped zones and the peek (clicking them: SHARE below)
  for (const k of S.rows.filter((n) => n > 0)) {
    caseTest('TBH-BVA-02', k + ' rows', '(updated, SHARE: a click on a zone presses its numeral, TBH-SHARE-*) with ' + k + ' row(s) in each of Needs you, Running and Blocked, each zone draws at most ' + ZONE.rows + ' rows and its heading counts ' + k + '; from ' + (ZONE.rows + 1) + ' rows one inert, aria-hidden peek li of the next row (no row hook), last in the list', async (c) => {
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


  // ================================================================ SHARE: the numeral is the one trigger (the owner, 2026-12-06;
  // 2026-12-09: a zone has no listing of its own, every click on it calls its numeral's click: S.presses).
  caseTest('TBH-SHARE-BVA-01', 'controls at rest', '(updated, 2026-12-09) R1 / R2 with ' + S.rows.join(', ') + ' rows in each of Needs you, Running and Blocked (its numeral counting as many): a zone of 0 rows is not shown; every shown zone\'s heading is one native button (expand-zone) reading its title, aria-pressed false, no aria-expanded, wearing exactly its numeral\'s state, at ' + (ZONE.rows - 1) + ' and ' + ZONE.rows + ' rows too; each numeral is a native button, aria-pressed false, aria-disabled true at 0 and enabled otherwise', async (c) => {
    await inputs(S.rows.map((k) => [k + ' rows', k]), async (label, k) => {
      const { tab } = await zonesHome(c, k)
      assert.deepEqual(ZONE.capped.filter((z) => zoneOf(tab, z)), k ? ZONE.capped : [], 'the zones shown')
      assert.deepEqual(HOME.pulse.map((s) => pulseOf(tab, s)?.tag), HOME.pulse.map(() => HOOK.button), 'the numerals are native buttons')
      assertAtRest(tab, label)
    })
  })
  caseTest('TBH-SHARE-BVA-02', 'zone heading per zone size', '(rewritten, 2026-12-09) R2–R4 for each of Needs you, Running and Blocked with ' + S.rows.filter((k) => k > 0).join(', ') + ' rows (its numeral counting the same tasks): a click on its heading presses its numeral (Awaiting review, In progress, Blocked): that status listed alone in the filter section (its pressed heading reading the status, every task, its count, no peek, the × at the heading\'s end, that numeral alone pressed, no zone); × or the numeral pressed again returns the zones as at rest', async (c) => {
    const table = ZONE.capped.flatMap((zone) => S.rows.filter((k) => k > 0).map((k) => [zone + ' with ' + k, zone, k]))
    await inputs(table, async (label, zone, k) => {
      const { tab } = await zonesHome(c, k)
      await listAndRelease(tab, zoneTrigger(zone), zoneIds(zone, k), zonesShape(tab))
    })
  })
  /** R5 inputs: the plain parts of a zone and a row's own controls (with the effect each has: [quotes, approves, a Project page]). */
  const PLAIN = Object.freeze([PART.background, PART.rowArea, PART.peek, PART.peekTitle])
  const ROW_CONTROLS = Object.freeze([
    Object.freeze({ label: 'a row title', effect: [1, 0, false], target: (tab, section) => tab.byAttr(Q.hook.quote, undefined, [firstRow(tab, section)])[0] }),
    Object.freeze({ label: 'a row\'s Project path', effect: [0, 0, true], target: (tab, section) => rowPath(firstRow(tab, section)) }),
    Object.freeze({ label: 'a row\'s Approve', effect: [0, 1, false], zones: Object.freeze([HOME.zone.needs]), target: (tab, section) => actionsIn(firstRow(tab, section), AP.action)[0] }),
  ])
  const NO_EFFECT = Object.freeze([0, 0, false])
  const sized = (parts) => ZONE.capped.flatMap((zone) => S.rows.filter((k) => k > 0).flatMap((k) => parts
    .filter((p) => (!p.peek || k > ZONE.rows) && (!p.zones || p.zones.includes(zone))).map((p) => [zone + ' with ' + k + ', ' + p.label, zone, k, p])))
  const R5 = Object.freeze([
    Object.freeze({ row: 'unlisted plain part', listed: false, parts: PLAIN, says: 'on an unlisted zone\'s plain parts (background, a row\'s plain area, the peek row, its title) presses the zone\'s numeral like its heading (its status listed), no quote, no approve' }),
    Object.freeze({ row: 'unlisted row control', listed: false, parts: ROW_CONTROLS, says: 'on a row\'s own control (title quotes, path opens the Project, Approve approves) acts for itself and presses no numeral' }),
    Object.freeze({ row: 'listed plain part', listed: true, parts: Object.freeze([PART.background]), says: 'on the background of the status a zone listed changes nothing' }),
    Object.freeze({ row: 'listed row control', listed: true, parts: ROW_CONTROLS, says: 'on a listed row\'s own control acts for itself; the status stays listed (or the Project opens)' }),
  ])
  for (const part of R5) {
    caseTest('TBH-SHARE-DT-01', part.row, '(updated, 2026-12-09) R5 with ' + S.rows.filter((k) => k > 0).join(', ') + ' rows in each zone: a click ' + part.says, async (c) => {
      await inputs(sized(part.parts), async (label, zone, k, p) => {
        const { tab, approves } = await zonesHome(c, k)
        const trigger = zoneTrigger(zone)
        const group = groupOf(trigger)
        if (part.listed) await act(tab, trigger)
        const before = listedShape(tab)
        await clickAt(tab, p.target(tab, zoneOf(tab, part.listed ? group.section : zone)))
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
  const G = Object.freeze({ blocked: statusGroup('blocked'), inProgress: statusGroup('in_progress'), review: statusGroup('awaiting_review'), zero: statusGroup('watching') })
  /** Each zone's heading as a trigger. */
  const ZT = Object.freeze(Object.fromEntries(ZONE.capped.map((z) => [z, zoneTrigger(z)])))
  const listed = (group) => Object.freeze({ group, all: idsOf(ST_TASKS, group.key) })
  const L = Object.freeze({ blocked: listed(G.blocked), inProgress: listed(G.inProgress), review: listed(G.review) })
  const press = (trigger) => (tab) => act(tab, trigger)
  const pressListedHeading = (tab) => tab.press(headsOf(tab.byAttr(H.zone)[0])[0], 'the listed heading')
  const openRowProject = (tab) => clickAt(tab, rowPath(firstRow(tab, tab.byAttr(H.zone)[0])))
  const TRANSITIONS = Object.freeze([
    ['numeral, the same numeral', [[press(G.blocked), L.blocked], [press(G.blocked), REST]]],
    ['numeral, ×', [[press(G.blocked), L.blocked], [clearFilter, REST]]],
    ['numeral, the listed status\'s heading', [[press(G.blocked), L.blocked], [pressListedHeading, REST]]],
    ['Needs you heading (4 rows, 2 awaiting review), the Awaiting review numeral', [[press(ZT.needs), L.review], [press(G.review), REST]]],
    ['Needs you heading, ×', [[press(ZT.needs), L.review], [clearFilter, REST]]],
    ['Running heading (1 row, more in progress), the listed heading', [[press(ZT.running), L.inProgress], [pressListedHeading, REST]]],
    ['Blocked heading (2 rows, 4 blocked), the Blocked numeral', [[press(ZT.blocked), L.blocked], [press(G.blocked), REST]]],
    ['Needs you heading, the In progress numeral, ×', [[press(ZT.needs), L.review], [press(G.inProgress), L.inProgress], [clearFilter, REST]]],
    ['numeral, another numeral, that numeral again', [[press(G.blocked), L.blocked], [press(G.inProgress), L.inProgress], [press(G.inProgress), REST]]],
    ['a 0 numeral at rest', [[press(G.zero), REST]]],
    ['numeral, a 0 numeral', [[press(G.blocked), L.blocked], [press(G.zero), L.blocked]]],
    ['Needs you heading, a 0 numeral', [[press(ZT.needs), L.review], [press(G.zero), L.review]]],
    ['numeral, a row\'s Project, Home', [[press(G.blocked), L.blocked], [openRowProject, PROJECT_PAGE], [toHome, REST]]],
    ['Needs you heading, a row\'s Project, Home', [[press(ZT.needs), L.review], [openRowProject, PROJECT_PAGE], [toHome, REST]]],
  ])
  /** Runs each transition row of `table` from the ST_TASKS zones: each step's act, then its expected state. */
  const runTransitions = (c, table) => inputs(table, async (label, steps) => {
    const tab = await home(c, ST_TASKS)
    const rest = zonesShape(tab)
    for (const [i, [step, expect]] of steps.entries()) {
      const what = label + ', step ' + (i + 1)
      await step(tab)
      if (expect === REST) assertZonesBack(tab, rest, what)
      else if (expect === PROJECT_PAGE) assert.ok(onProject(tab), what + ': the Project page')
      else assertListed(tab, expect.group, expect.all, what)
    }
  })
  caseTest('TBH-SHARE-ST-01', 'transitions', '(updated, 2026-12-09) R2 / R4 from the zones: listed by a numeral or by a zone heading (which presses Awaiting review, In progress or Blocked and lists that status, not the zone\'s rows), the numeral again, the ×, or the listed status\'s own heading returns the zones as at rest (capped, the peek, tiles and memos, nothing pressed); another non-zero numeral lists its status instead; a 0 numeral (aria-disabled) changes nothing at rest or listed; a row\'s Project then Home shows the zones', (c) => runTransitions(c, TRANSITIONS))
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
  /**
   * R6 inputs: [label, setup steps, the pressed control, where focus lands, its aria-pressed then]. Where focus lands after a
   * zone's own heading is pressed is not specified (the lead, 2026-12-09): no row asserts it.
   */
  const FOCUS = Object.freeze([
    ['a numeral', [], (tab) => pulseOf(tab, G.blocked.key), (tab) => pulseOf(tab, G.blocked.key), S.state.on],
    ['the numeral a zone heading pressed', [press(ZT.needs)], (tab) => pulseOf(tab, G.review.key), (tab) => pulseOf(tab, G.review.key), S.state.off],
    ['a listed status\'s heading', [press(G.blocked)], (tab) => headsOf(tab.byAttr(H.zone)[0])[0], (tab) => pulseOf(tab, G.blocked.key), S.state.off],
    ['the heading of a status a zone listed', [press(ZT.blocked)], (tab) => headsOf(tab.byAttr(H.zone)[0])[0], (tab) => pulseOf(tab, G.blocked.key), S.state.off],
    ['× of a listed status', [press(G.blocked)], clearOf, homeHeading, undefined],
    ['× of a status a zone listed', [press(ZT.needs)], clearOf, homeHeading, undefined],
  ])
  caseTest('TBH-SHARE-ST-03', 'focus', '(updated, 2026-12-09) R6 with a page element per drawn node (document.activeElement; a click focusing the pressed button first, as Chromium does): a numeral keeps focus, also releasing what a zone heading listed; a listed status\'s heading moves focus to its numeral, also when a zone listed it; × moves focus to Home\'s screen heading (h2) on both paths', async (c) => {
    await inputs(FOCUS, async (label, setup, control, lands, pressed) => {
      const tab = await home(c, homeTasks(), { dom: true })
      for (const step of setup) await step(tab)
      const node = control(tab)
      assert.ok(tab.elementOf(node), label + ': the control\'s page element')
      tab.elementOf(node).focus()
      await tab.press(node, label)
      assert.equal(pressedOf(lands(tab)), pressed, label + ': where focus lands, aria-pressed')
      assertFocus(tab, lands(tab), label)
    })
  })
  // ================================================================ one trigger (the owner, 2026-12-09): a zone's heading, body
  // and peek, the listed status's heading and the × all call the numeral's click: toggle when it has tasks or is listed.
  // Clicks here bubble through the drawn ancestors (clickAt), as a browser's do, so one press must toggle exactly once.
  const click = (trigger) => (tab) => clickTrigger(tab, trigger)
  const clickListedHeading = (tab) => clickAt(tab, headsOf(tab.byAttr(H.zone)[0])[0])
  const clickClear = (tab) => clickAt(tab, clearOf(tab))
  caseTest('TBH-SHARE-EP-03', 'trigger attributes at rest', '(updated, 2026-12-09) with the watching numeral at 0: every numeral carries its group hook {status}, aria-pressed false, aria-disabled true only at 0, and stays focusable (no disabled attribute, no negative tabIndex); every zone heading carries its numeral\'s hook (Needs you {status: awaiting_review}, Running {status: in_progress}, Blocked {status: blocked}; never {zone}) and exactly its numeral\'s attributes', async (c) => {
    const tab = await home(c, ST_TASKS)
    for (const s of HOME.pulse) assert.deepEqual(triggerState(pulseOf(tab, s)), triggerOf(statusGroup(s), false, pulseCount(tab, s) === 0), 'the ' + s + ' numeral ' + show(pulseOf(tab, s)?.props))
    for (const z of ZONE.capped) {
      assert.deepEqual(triggerState(headingIn(tab, z)), triggerOf(groupOf(ZT[z]), false, false), 'the ' + z + ' heading ' + show(headingIn(tab, z)?.props))
      assert.deepEqual(triggerState(headingIn(tab, z)), triggerState(pulseOf(tab, S.presses[z])), 'the ' + z + ' heading as its numeral')
    }
  })
  const ONE_TOGGLE = Object.freeze([
    ['Needs you heading, the Awaiting review numeral', [[click(ZT.needs), L.review], [click(G.review), REST]]],
    ['Running heading, ×', [[click(ZT.running), L.inProgress], [clickClear, REST]]],
    ['Blocked heading, the listed heading', [[click(ZT.blocked), L.blocked], [clickListedHeading, REST]]],
    ['Needs you background, the listed heading', [[click(zoneTrigger(HOME.zone.needs, PART.background)), L.review], [clickListedHeading, REST]]],
    ['Needs you peek row, ×', [[click(zoneTrigger(HOME.zone.needs, PART.peek)), L.review], [clickClear, REST]]],
    ['Needs you row\'s plain area, the Awaiting review numeral', [[click(zoneTrigger(HOME.zone.needs, PART.rowArea)), L.review], [click(G.review), REST]]],
    ['Running background, the In progress numeral', [[click(zoneTrigger(HOME.zone.running, PART.background)), L.inProgress], [click(G.inProgress), REST]]],
    ['Blocked row\'s plain area, ×', [[click(zoneTrigger(HOME.zone.blocked, PART.rowArea)), L.blocked], [clickClear, REST]]],
    ['a numeral, the same numeral', [[click(G.inProgress), L.inProgress], [click(G.inProgress), REST]]],
    ['a 0 numeral at rest', [[click(G.zero), REST]]],
    ['numeral, the listed status\'s heading', [[click(G.blocked), L.blocked], [clickListedHeading, REST]]],
    ['numeral, ×', [[click(G.blocked), L.blocked], [clickClear, REST]]],
  ])
  caseTest('TBH-SHARE-ST-04', 'one press, one toggle', '(updated, 2026-12-09) state transitions with each click bubbling through its ancestors as in a browser: a zone\'s heading, background, peek row or a row\'s plain area presses its numeral exactly once (its status listed, not list-then-release), and the numeral, the listed heading or × releases it; a numeral lists and releases; a 0 numeral does nothing', (c) => runTransitions(c, ONE_TOGGLE))
  /** DT inputs: the trigger kinds of a zone's status, its count (1, many, 0 by a frame after listing) and the release. */
  const TRIGGER_KINDS = Object.freeze([
    ['its numeral', (zone) => statusGroup(S.presses[zone])],
    ['its zone\'s heading', (zone) => zoneTrigger(zone)],
    ['its zone\'s background', (zone) => zoneTrigger(zone, PART.background)],
  ])
  const COUNTS = Object.freeze([
    Object.freeze({ label: '1 task', tasks: () => zoneTasks({ needs: 1, running: 1, blocked: 1 }), emptied: false }),
    Object.freeze({ label: 'many tasks', tasks: homeTasks, emptied: false }),
    Object.freeze({ label: '0 (emptied after listing)', tasks: homeTasks, emptied: true }),
  ])
  const RELEASES_BY = Object.freeze([
    ['its numeral', (group) => click(group)],
    ['the listed heading', () => clickListedHeading],
    ['the ×', () => clickClear],
  ])
  const TRIGGER_TABLE = ZONE.capped.flatMap((zone) => TRIGGER_KINDS.flatMap(([kind, make]) => COUNTS.flatMap((count) => RELEASES_BY.map(([how, release]) => {
    const trigger = make(zone)
    return [S.presses[zone] + ' by ' + kind + ', ' + count.label + ', released by ' + how, trigger, count, release(groupOf(trigger))]
  }))))
  caseTest('TBH-SHARE-DT-04', 'one trigger rule', '(rewritten, 2026-12-09) decision table zone status (awaiting_review / in_progress / blocked) × trigger (its numeral, its zone\'s heading, its zone\'s background) × count (1, many, 0 by a frame after listing) × release (the numeral, the listed heading, ×), clicks bubbling: listed, the status\'s heading is pressed, not aria-disabled, focusable, with {status}, and its numeral carries exactly the same attributes, at 0 too; any release returns the zones at rest, the numeral unpressed and aria-disabled only at 0, each zone heading wearing its numeral\'s state; triggered again, a status with tasks lists again while a 0 one does nothing (a zone left with no rows is not shown)', async (c) => {
    await inputs(TRIGGER_TABLE, async (label, trigger, count, release) => {
      const tasks = count.tasks()
      const group = groupOf(trigger)
      const tab = await home(c, tasks)
      await click(trigger)(tab)
      if (count.emptied) await tab.deliver(homeFrame(tasks.filter((t) => t.status !== group.key), 2))
      const rows = count.emptied ? [] : idsOf(tasks, group.key)
      assertListed(tab, group, rows, label + ': listed')
      const head = headsOf(zoneOf(tab, group.section))[0]
      assert.deepEqual(triggerState(head), triggerOf(group, true, count.emptied), label + ': the listed heading ' + show(head?.props))
      assert.deepEqual(triggerState(pulseOf(tab, group.key)), triggerState(head), label + ': the numeral as its listed heading')
      await release(tab)
      assertAtRest(tab, label + ': released')
      assert.deepEqual(triggerState(pulseOf(tab, group.key)), triggerOf(group, false, count.emptied), label + ': the numeral released')
      if (!trigger.control(tab)) return assert.ok(count.emptied && trigger.zone, label + ': only a zone left with no rows is gone')
      const rest = zonesShape(tab)
      await click(trigger)(tab)
      if (!count.emptied) return assertListed(tab, group, rows, label + ': listed again')
      assertZonesBack(tab, rest, label + ': a 0 trigger does nothing')
    })
  })
  /** Each zone's parts, each as a trigger. */
  const ZONE_VS_NUMERAL = ZONE.capped.flatMap((zone) => Object.values(PART).map((part) => [zone + ' ' + part.label, zoneTrigger(zone, part)]))
  /** On the distinct fixture: `trigger` acted on, the outcome read (the listed section, every numeral's and the listed heading's state and text), then × back to the zones at rest. */
  async function outcomeOf(c, trigger) {
    const tasks = distinctTasks()
    const tab = await home(c, tasks)
    const rest = zonesShape(tab)
    const group = groupOf(trigger)
    await act(tab, trigger)
    const section = assertListed(tab, group, idsOf(tasks, group.key), trigger.label)
    const heading = headsOf(section)[0]
    const shape = { listed: listedShape(tab), numerals: HOME.pulse.map((s) => triggerState(pulseOf(tab, s))), heading: [norm(textOf(heading)), triggerState(heading)] }
    await clearFilter(tab)
    assertZonesBack(tab, rest, trigger.label + ', then ×')
    return { shape, rest }
  }
  caseTest('TBH-SHARE-DT-02', 'zone vs numeral', '(rewritten, 2026-12-09: no zone listing; was "numeral vs heading") on a fixture whose zone rows differ from their numeral\'s tasks (Needs you 4 rows vs 2 awaiting_review; Running 3 rows vs 10 in_progress; Blocked 3 rows vs 5 blocked), each zone with a peek: a click on any part of Needs you, Running or Blocked (heading, background, a row\'s plain area, peek row, its title) produces exactly what pressing Awaiting review, In progress or Blocked does: the same listed section (status title, pressed heading, ×, every task of that status across Projects in order, Approve per row, no peek, ' + MOTION.cls.enter + ', count, no tile or memo), the same numerals\' state (that one pressed) and × returns the same zones at rest; the tasks listed are not the zone\'s rows; Approve stays on the awaiting_review row (Q2)', async (c) => {
    await inputs(ZONE_VS_NUMERAL, async (label, trigger) => {
      const group = groupOf(trigger)
      const byNumeral = await outcomeOf(c, group)
      const byZone = await outcomeOf(c, trigger)
      assert.deepEqual(byZone, byNumeral, label + ': as the ' + group.key + ' numeral')
      const zoneRows = sorted([...byZone.rest.rows[trigger.zone], ...byZone.rest.peeks[trigger.zone]])
      assert.notDeepEqual(sorted(byZone.shape.listed.rows), zoneRows, label + ': the status\'s tasks, not the zone\'s rows')
      const { rows, approves } = byZone.shape.listed
      if (group.key === S.approves) assert.equal(approves[rows.indexOf(id(1))], 1, label + ': Approve on the awaiting_review row (Q2): ' + show({ rows, approves }))
    })
  })
  /** A zone holding rows while its numeral counts 0, 1 or more: [label, zone, tasks, the numeral's count]. */
  const MAPPED = Object.freeze([
    ['Needs you holding a userFeedback question only', HOME.zone.needs, [LONE.question(501)], 0],
    ['Needs you holding a blocked task waiting for the owner only', HOME.zone.needs, [LONE.ownerWait(502)], 0],
    ['Needs you holding an in_progress task whose session waits for the owner only', HOME.zone.needs, [LONE.sessionWait(503)], 0],
    ['Needs you holding one awaiting_review task and a question', HOME.zone.needs, [ZONE_TASK.needs(504), LONE.question(505)], 1],
    ['Needs you on the zones fixture', HOME.zone.needs, homeTasks(), 2],
    ['Running holding its one in_progress task', HOME.zone.running, [ZONE_TASK.running(506)], 1],
    ['Running holding one of two in_progress tasks (the other without a session)', HOME.zone.running, [ZONE_TASK.running(507), LONE.idle(508)], 2],
    ['Blocked holding its one blocked task', HOME.zone.blocked, [ZONE_TASK.blocked(509)], 1],
    ['Blocked with a blocked question in Needs you', HOME.zone.blocked, [ZONE_TASK.blocked(510), LONE.question(511)], 2],
  ])
  const MAPPED_TABLE = MAPPED.flatMap(([label, zone, tasks, count]) => [PART.heading, PART.background, PART.rowArea]
    .map((part) => [label + ' (' + S.presses[zone] + ' ' + count + '), its ' + part.label, zoneTrigger(zone, part), tasks, count]))
  caseTest('TBH-SHARE-DT-05', 'a zone by its numeral\'s count', 'decision table zone × its numeral\'s count (0 while the zone has rows: Needs you holding only a question, a blocked task or an in_progress session waiting for the owner; 1; more, some of them in another zone or none) × part (heading, background, a row\'s plain area): the heading wears its numeral\'s state (aria-disabled true exactly at 0, {status}); at 0 a click does nothing (the zones as at rest, nothing pressed); otherwise it lists every task of the numeral\'s status, not the zone\'s rows', async (c) => {
    await inputs(MAPPED_TABLE, async (label, trigger, tasks, count) => {
      const group = groupOf(trigger)
      const tab = await home(c, tasks)
      assert.ok(rowsIn(tab, trigger.zone).length > 0, label + ': the zone holds a row')
      assert.equal(pulseCount(tab, group.key), count, label + ': the numeral\'s count')
      assertAtRest(tab, label + ': at rest')
      assert.deepEqual(triggerState(headingIn(tab, trigger.zone)), triggerOf(group, false, count === 0), label + ': the heading ' + show(headingIn(tab, trigger.zone)?.props))
      const rest = zonesShape(tab)
      await act(tab, trigger)
      if (count > 0) return assertListed(tab, group, idsOf(tasks, group.key), label)
      assertZonesBack(tab, rest, label + ': nothing happens')
    })
  })
  caseTest('TBH-SHARE-ST-05', 'a zone\'s numeral filling and emptying', 'Needs you holding a question only: its heading aria-disabled and a click on it does nothing; a frame adding an awaiting_review task: the heading enabled, a click lists that task under Awaiting review (its numeral pressed); a frame removing it while listed: the Empty line, the numeral reading 0 still pressed and not disabled; the listed heading releases it: the zones at rest, the Needs you heading aria-disabled again and a click on it does nothing', async (c) => {
    const [question, review] = [LONE.question(521), ZONE_TASK.needs(522)]
    const trigger = ZT.needs
    const group = groupOf(trigger)
    const heading = (tab) => triggerState(headingIn(tab, trigger.zone))
    const tab = await home(c, [question])
    const inert0 = async (what) => {
      assertAtRest(tab, what)
      assert.deepEqual(heading(tab), triggerOf(group, false, true), what + ': the heading aria-disabled')
      const rest = zonesShape(tab)
      await act(tab, trigger)
      assertZonesBack(tab, rest, what + ', clicked: nothing happens')
    }
    await inert0('a question only')
    await tab.deliver(homeFrame([question, review], 2))
    assertAtRest(tab, 'an awaiting_review task added')
    assert.deepEqual(heading(tab), triggerOf(group, false, false), 'the heading enabled')
    await act(tab, trigger)
    assertListed(tab, group, [review.id], 'listed by the heading')
    await tab.deliver(homeFrame([question], 3))
    assertListed(tab, group, [], 'emptied while listed')
    assert.deepEqual(triggerState(pulseOf(tab, group.key)), triggerOf(group, true, true), 'the numeral at 0, still pressed')
    await clickListedHeading(tab)
    await inert0('released')
  })
  caseTest('TBH-SHARE-EP-01', 'copy', '(updated, 2026-12-09) R9 in ' + S.langs.join(' and ') + ': each zone heading reads its title, each numeral is labelled "<status> (<n>)" (zh "<status>（<n>）"); listed by any numeral or zone heading, its heading reads the status\'s title and the × is labelled ' + show(Object.values(S.back)), async (c) => {
    const tasks = homeTasks()
    await inputs(S.langs.map((l) => [l, l]), async (label, lang) => {
      const tab = await home(c, tasks, { lang })
      assertAtRest(tab, label, lang)
      for (const s of HOME.pulse) assert.equal(pulseOf(tab, s)?.props[S.hook.label], S.countLabel[lang](S.title[lang][s], idsOf(tasks, s).length), label + ': the ' + s + ' numeral\'s label')
      for (const trigger of [...HOME.pulse.map((s) => statusGroup(s)), ...Object.values(ZT)]) {
        await act(tab, trigger)
        assertListed(tab, groupOf(trigger), idsOf(tasks, groupOf(trigger).key), label + ', ' + trigger.label, lang)
        await clearFilter(tab)
      }
    })
  })
  /** R7 / R8 inputs: a numeral pressed by itself and by its zone's heading. */
  const PATHS = Object.freeze([['the Blocked numeral', G.blocked], ['the Needs you heading', ZT.needs]])
  tr('TBH-SHARE-EP-02', 'pressed look', '(updated, 2026-12-09) R7 rendered at ' + BOUND.tabPx + ' px (light): a numeral pressed by itself or by its zone\'s heading: its computed background differs from its unpressed one and is not transparent', async (c) => {
    await inputs(PATHS, async (label, trigger) => {
      const tab = await home(c)
      const sel = selectorOf(H.pulse, groupOf(trigger).key)
      const background = () => inChromium(tab, { theme: THEME.light, width: BOUND.tabPx }, (page) => page.evaluate(backgroundProbe, sel))
      const unpressed = await background()
      await act(tab, trigger)
      const pressed = await background()
      assert.ok(pressed !== null && pressed !== unpressed && !S.transparent.includes(pressed), label + ': ' + show({ unpressed, pressed }))
    })
  })
  // DISCLOSE / SHARE R8: listing and releasing re-draw Home's sections wearing fb-tb-enter, on both paths and both releases.
  const RELEASES = Object.freeze([['×', clearFilter], ['its numeral again', (tab, trigger) => pressGroup(tab, groupOf(trigger))]])
  const MOTION_PATHS = PATHS.flatMap(([label, trigger]) => RELEASES.map(([how, release]) => [label + ', ' + how, trigger, release]))
  caseTest('TBM-ST-04', 'list and release', '(updated, SHARE R8, 2026-12-09) Home listed by the Blocked numeral or by the Needs you heading (pressing Awaiting review): the one section drawn wears ' + MOTION.cls.enter + '; × or the numeral pressed again draws the zones back, each wearing ' + MOTION.cls.enter, async (c) => {
    await inputs(MOTION_PATHS, async (label, trigger, release) => {
      const tab = await home(c)
      const still = () => zonesDrawn(tab).filter((z) => !classOn(tab, H.zone, z, MOTION.cls.enter))
      await act(tab, trigger)
      assert.ok(await soon(tab, () => zonesDrawn(tab).length === 1 && still().length === 0), label + ': the listed section enters: ' + show({ zones: zonesDrawn(tab), still: still() }))
      await release(tab, trigger)
      assert.ok(await soon(tab, () => zonesDrawn(tab).length > 1 && still().length === 0), label + ': the zones drawn back enter: ' + show({ zones: zonesDrawn(tab), still: still() }))
    })
  })
  tr('TBH-SHARE-DT-03', 'reduced motion', 'R8 rendered with prefers-reduced-motion: reduce: Home listed by the Blocked numeral or by the Needs you heading, and its zones after ×, run no animation', async (c) => {
    await inputs(PATHS, async (label, trigger) => {
      const tab = await home(c, homeTasks(), { media: reducedMotion })
      const running = () => inChromium(tab, { theme: THEME.light, width: BOUND.tabPx, reducedMotion: true }, (page) => page.evaluate(() => document.getAnimations().length))
      await act(tab, trigger)
      assert.equal(await running(), 0, label + ': listed')
      await clearFilter(tab)
      assert.equal(await running(), 0, label + ': released')
    })
  })
}
