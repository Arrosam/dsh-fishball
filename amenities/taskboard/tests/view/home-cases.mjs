/**
 * The Task board Home cockpit (TBH-*; docs/design/taskboard-home/README.md with the owner's answers Q1–Q7 and the lead's
 * public hooks of 2026-12-05, view/constants.mjs HOME): Home is no folder — no breadcrumb, the pulse numerals in the
 * sticky header, the zones Needs you / Running / Blocked of two-line task rows (never cards), Project tiles ordered
 * needs first, then open count, then name, and no status bar anywhere; a Project page keeps its breadcrumb and counts.
 * Techniques: EP (cockpit vs Project page; the zone of each kind of task), DT (needs-you conditions × zone; Approve per
 * row kind, Q2), ST (pulse pressed → filter → cleared / released), BVA (tile order ties; a zero numeral).
 * The fixture is test data; its counts come from page.mjs board(). Nothing of the implementation is read.
 */
import assert from 'node:assert/strict'
import { caseTest } from 'fishball-test-helpers/cases'
import { contains, findAll, textOf } from 'fishball-test-helpers/react-shim'
import { AP, BOUND, FIXTURE, HOME, MOTION, THEME, V3, ZONE } from './constants.mjs'
import { DEFAULT_PROJECT, board, boardTab, inChromium, project, session, task } from './page.mjs'
import { clickBubbling } from './approve-cases.mjs'
import { tr } from './board-readers.mjs'
import { hasClass, soon } from './motion-cases.mjs'

const H = HOME.hook
const id = FIXTURE.id
const show = (v) => JSON.stringify(v)
const truthy = (v) => v === true || v === 'true'
const sorted = (list) => [...list].sort()

// ------------------------------------------------------------------------------- readers (shared with project-cases)
/** The pulse numeral of `status`, and its count (the <strong> text). */
export const pulseOf = (tab, status) => tab.byAttr(H.pulse, status)[0]
export function pulseCount(tab, status) {
  const node = pulseOf(tab, status)
  const strong = node && findAll([node], (n) => n.tag === H.strong)[0]
  return strong ? Number(textOf(strong).trim()) : undefined
}
/** Every pulse count by open status (undefined where no numeral is drawn). */
export const pulseCounts = (tab) => Object.fromEntries(HOME.pulse.map((s) => [s, pulseCount(tab, s)]))
export const zoneOf = (tab, name) => tab.byAttr(H.zone, name)[0]
/** The task ids of the Home rows inside zone `name` ([] when the zone is not drawn). */
export const rowsIn = (tab, name) => { const z = zoneOf(tab, name); return z ? tab.byAttr(H.row, undefined, [z]).map((n) => n.props[H.row]) : [] }
/** The Project tiles in the projects zone, in drawn order. */
export const tilesOf = (tab) => { const z = zoneOf(tab, HOME.zone.projects); return z ? tab.byAttr(V3.hook.project, undefined, [z]) : [] }
export const tileIds = (tab) => tilesOf(tab).map((n) => n.props[V3.hook.project])
const tile = (tab, pid) => tilesOf(tab).find((n) => n.props[V3.hook.project] === pid)
const rowOf = (tab, n) => tab.byAttr(H.row, id(n))[0]
const actionsIn = (node, name) => findAll([node], (n) => n.props?.['data-fishball-action'] === name)
/** The open-task numbers of a frame by status (the pulse's oracle). */
const OPEN = new Set(HOME.pulse)
const countsOf = (tasks) => Object.fromEntries(HOME.pulse.map((s) => [s, tasks.filter((t) => t.status === s && OPEN.has(t.status)).length]))
/** Q1: no status bar and no segment on the current screen. */
export function assertNoBar(tab, where) {
  assert.deepEqual([tab.byAttr(H.statusBar).length, tab.byAttr(H.segment).length], [0, 0], where + ': no status bar or segment')
}

// ------------------------------------------------------------------------------- the fixture (test data)
const P = Object.freeze((() => {
  const alpha = project('p_alpha', 'Alpha lab')
  return {
    alpha, beta: project('p_beta', 'Beta bench', alpha), gamma: project('p_gamma', 'Gamma desk'),
    busy: project('p_busy', 'Busy yard'), zeta: project('p_zeta', 'Zeta shelf'), archive: project('p_archive', 'Archive box'),
  }
})())
const PROJECTS = [DEFAULT_PROJECT, P.alpha, P.beta, P.gamma, P.busy, P.zeta, P.archive]
const REVIEW = Object.freeze({ whatToReview: 'fbtest check the cut', howToVerify: 'fbtest compare the totals', createdAt: 1 })
const TASK_REVIEW_ID = 'r_fbtest_task1'
const STEP_REVIEW_ID = 'r_fbtest_step2'
/** A one-step procedure snapshot whose step is in `state` (review: with its record). */
const procedureIn = (state) => ({
  source: null, name: 'fbtest flow', stage: 0, complete: false,
  stages: [{ steps: [{ id: 'ps_fbtest_' + state, name: 'fbtest step', instruction: '', review: state === 'review', state, sessions: [], ...(state === 'review' ? { review_record: { id: STEP_REVIEW_ID, ...REVIEW } } : {}) }] }],
})
/**
 * Needs you: 1 awaiting_review (task review), 2 a step in review (step_review), 3 a session waiting for the owner,
 * 4 an unresolved userFeedback block. Running: 5. Blocked zone: 6 the step gate, 7 a pending time hook. In no zone:
 * 8, 11–16 todo, 9 watching. 10 done (Archive box is a completed root).
 */
function homeTasks({ watching = true } = {}) {
  const busy = [12, 13, 14, 15, 16].map((n) => task(n, { project: P.busy }))
  return [
    task(1, { status: 'awaiting_review', review: { id: TASK_REVIEW_ID, ...REVIEW } }),
    task(2, { project: P.beta, status: 'blocked', blockedReason: 'step_review', procedure: procedureIn('review') }),
    task(3, { project: P.gamma, status: 'blocked', blockedReason: 'waiting_for_owner', wake: { state: 'waiting-for-owner', reason: 'waiting-for-owner' }, sessions: [session(FIXTURE.sessionId(3), { state: 'waiting' })] }),
    task(4, { project: P.gamma, status: 'blocked', block: { id: 'k_fbtest4', reason: 'fbtest ask the owner', hook: { kind: 'userFeedback', question: { question: 'fbtest which source?' } }, createdAt: 1 } }),
    task(5, { project: P.alpha, status: 'in_progress', sessions: [session(FIXTURE.sessionId(5), { state: 'running' })] }),
    task(6, { status: 'blocked', blockedReason: 'next_step', procedure: procedureIn('open'), wake: { state: 'next-step', reason: 'next-step' } }),
    task(7, { project: P.gamma, status: 'blocked', block: { id: 'k_fbtest7', reason: 'fbtest wait for the deadline', hook: { kind: 'time', at: '2099-01-01T00:00:00Z' }, createdAt: 1 } }),
    task(8, { project: P.alpha }),
    ...(watching ? [task(9, { status: 'watching' })] : []),
    task(10, { project: P.archive, status: 'done' }),
    task(11, { project: P.gamma }),
    ...busy,
  ]
}
const NEEDS = [1, 2, 3, 4].map(id)
const RUNNING = [5].map(id)
const BLOCKED = [6, 7].map(id)
/** Task numbers in no zone. */
const ELSEWHERE = Object.freeze([8, 9, 11, 12])
/**
 * Q4: tiles needing the owner first (Gamma desk 2 needs / 4 open, Alpha lab 1 / 3, Default 1 / 3: the tie broken by
 * name), then Busy yard (5 open, more than any needs tile, no needs), then Zeta shelf (empty); Archive box is hidden.
 */
const TILE_ORDER = [P.gamma.id, P.alpha.id, DEFAULT_PROJECT.id, P.busy.id, P.zeta.id]
const NEEDS_BADGE = Object.freeze({ [P.gamma.id]: 2, [P.alpha.id]: 1, [DEFAULT_PROJECT.id]: 1 })
/** R3-P2: two sibling steps of one stage, both with the owner's review pending in `states` order (test data). */
const SIBLINGS = Object.freeze([
  Object.freeze({ id: 'ps_fbtest_r3_first', name: 'fbtest R3 first check', reviewId: 'r_fbtest_r3_first' }),
  Object.freeze({ id: 'ps_fbtest_r3_second', name: 'fbtest R3 second check', reviewId: 'r_fbtest_r3_second' }),
])
const siblingsTask = (states) => task(20, {
  project: P.beta, status: 'blocked', blockedReason: 'step_review',
  procedure: {
    source: null, name: 'fbtest R3 flow', stage: 0, complete: false,
    stages: [{ steps: SIBLINGS.map((s, i) => ({ id: s.id, name: s.name, instruction: '', review: true, state: states[i], sessions: [], ...(states[i] === 'review' ? { review_record: { id: s.reviewId, ...REVIEW } } : {}) })) }],
  },
})
/** Home on one frame of `tasks` (default the zones fixture) with the PROJECTS tiles and one memo. */
async function home(c, tasks = homeTasks()) {
  const tab = await boardTab(c, { open: null })
  await tab.deliver({ ...board(tasks, PROJECTS), memos: [{ id: 'm_fbtest', text: 'fbtest memo', createdAt: 1, updatedAt: 1 }] })
  return tab
}

// ------------------------------------------------------------------------------- ZONE: capped zones (feature 1)
const Z = ZONE.hook
const norm = (s) => String(s).replace(/[\s\u00a0]+/g, ' ').trim()
const attrOn = (v) => v === true || v === '' || v === 'true'
const peeksIn = (tab, name) => { const z = zoneOf(tab, name); return z ? tab.byAttr(Z.peek, undefined, [z]) : [] }
const expandOf = (tab, name) => { const z = zoneOf(tab, name); return z ? tab.action(HOME.action.expandZone, [z])[0] : undefined }
const clearFilter = (tab) => tab.press(tab.action(HOME.action.clearFilter)[0], 'clear filter ×')
/** Every zone drawn, by its data-fishball-zone value, in order. */
const zonesDrawn = (tab) => tab.byAttr(H.zone).map((z) => z.props[H.zone])
/** A zone's own text with its list items left out: the heading and the count. */
const labelText = (node) => (typeof node === 'string' ? node : node.tag === Z.item ? ' ' : (node.children ?? []).map(labelText).join(' '))
const countPattern = (k) => new RegExp('(^|\\D)' + k + '(\\D|$)')
/**
 * Whether a drawn node is inert: its inert prop, or the inert attribute on its page element (a ref'd host element of the
 * scripted page, as a page sets it where React writes no inert property).
 */
const inert = (tab, node) => attrOn(node?.props?.[Z.inert]) || tab.world.dom.hosted().some((e) => e.hasAttribute?.(Z.inert) && e.getAttribute(Z.peek) !== null && e.getAttribute(Z.peek) === String(node.props[Z.peek] ?? '\u0000'))
const parentOf = (tab, node) => tab.walk().find((e) => e.node === node)?.parent
/** Test data: a pointer click's event members. */
const POINTER = Object.freeze({ detail: 1, clientX: 40, clientY: 40 })
/**
 * A pointer click as a browser delivers it: an inert subtree is not hit, so the click lands on the nearest ancestor outside
 * it and bubbles from there (approve-cases clickBubbling).
 */
async function clickAt(tab, node) {
  if (!node) throw new Error('nothing to click')
  const parents = new Map(tab.walk().map(({ node: n, parent }) => [n, parent]))
  let hit = node
  for (let at = node; at; at = parents.get(at)) if (attrOn(at.props?.[Z.inert])) hit = parents.get(at)
  await clickBubbling(tab, hit, POINTER)
}
/** The rows of zone `name` in its order, all of them (expanded first when it has an expand button, then back). */
async function allRows(tab, name, read = (rid) => rid) {
  const button = expandOf(tab, name)
  if (button) await tab.press(button, 'expand ' + name)
  const out = rowsIn(tab, name).map(read)
  if (button) await clearFilter(tab)
  return out
}
/** ZONE test data: the first task number of each capped zone's tasks. */
const ZONE_BASE = Object.freeze({ needs: 100, running: 200, blocked: 300 })
/** One task of each capped zone's kind: Needs you an awaiting_review, Running a running session, Blocked a pending time hook. */
const ZONE_TASK = Object.freeze({
  needs: (n) => task(n, { status: 'awaiting_review', review: { id: 'r_fbtest_' + n, ...REVIEW } }),
  running: (n) => task(n, { status: 'in_progress', sessions: [session(FIXTURE.sessionId(n), { state: 'running' })] }),
  blocked: (n) => task(n, { status: 'blocked', block: { id: 'k_fbtest' + n, reason: 'fbtest wait', hook: { kind: 'time', at: '2099-01-01T00:00:00Z' }, createdAt: 1 } }),
})
const zoneNumbers = (zone, k) => Array.from({ length: k }, (_, i) => ZONE_BASE[zone] + i + 1)
/** `counts` tasks in each capped zone (absent: none). */
const zoneTasks = (counts) => ZONE.capped.flatMap((z) => zoneNumbers(z, counts[z] ?? 0).map(ZONE_TASK[z]))
const zoneIds = (zone, k) => zoneNumbers(zone, k).map(id)
/**
 * A collapsed capped zone holding the task ids `all`: min(k, 2) rows of them, the full count k in its heading, and from
 * 3 rows on one peek li (another of them, inert, aria-hidden, no row hook, last in its list) and the native expand button
 * (aria-expanded false, the zone title); none of both below. Answers {rows, peek} when capped.
 */
function assertCapped(tab, zone, all) {
  const what = zone + ' with ' + all.length
  const rows = rowsIn(tab, zone)
  assert.equal(rows.length, Math.min(all.length, ZONE.rows), what + ': rows ' + show(rows))
  assert.ok(rows.every((r) => all.includes(r)), what + ': rows of the zone ' + show(rows))
  assert.match(norm(labelText(zoneOf(tab, zone))), countPattern(all.length), what + ': the heading shows the full count')
  const [peek, more] = peeksIn(tab, zone)
  const button = expandOf(tab, zone)
  if (all.length <= ZONE.rows) {
    assert.deepEqual([Boolean(peek), Boolean(button)], [false, false], what + ': no peek and no expand button')
    return null
  }
  assert.ok(peek && !more, what + ': one peek')
  const peeked = peek.props[Z.peek]
  assert.ok(all.includes(peeked) && !rows.includes(peeked), what + ': the peek is a further row of the zone: ' + peeked)
  assert.deepEqual([peek.tag, peek.props[H.row], String(peek.props[Z.hidden]), inert(tab, peek)], [Z.item, undefined, 'true', true], what + ': the peek li ' + show(peek.props))
  const items = (parentOf(tab, peek)?.children ?? []).filter((n) => typeof n !== 'string' && n.tag === Z.item)
  assert.equal(items.at(-1), peek, what + ': the peek is its list\'s last item')
  assert.ok(button, what + ': the expand button')
  assert.deepEqual([button.tag, String(button.props[Z.expanded])], ['button', 'false'], what + ': a native button, aria-expanded false')
  assert.ok(norm(textOf(button)).includes(ZONE.title[zone]), what + ': the button reads the zone title: ' + norm(textOf(button)))
  return { rows, peek: peeked }
}
/**
 * Home expanded to capped zone `zone`: that zone alone (no other zone, tile, memo or unassigned session), every row of
 * `all` (in the zone's order: the collapsed rows, then the peeked one), no peek, aria-expanded true, the ×, the pulse kept.
 */
function assertExpanded(tab, zone, all, collapsed) {
  const rows = rowsIn(tab, zone)
  assert.deepEqual(sorted(rows), sorted(all), zone + ' expanded: every row')
  if (collapsed) assert.deepEqual(rows.slice(0, ZONE.rows + 1), [...collapsed.rows, collapsed.peek], zone + ': the zone order (the drawn rows, then the peeked one)')
  assert.deepEqual([zonesDrawn(tab), peeksIn(tab, zone).length], [[zone], 0], zone + ' expanded: only the zone, no peek')
  assert.deepEqual([tab.byAttr(V3.hook.project).length, tab.byAttr(H.memo).length, tab.byAttr(H.unassigned).length], [0, 0, 0], 'no tile, memo or unassigned session')
  assert.equal(String(expandOf(tab, zone)?.props[Z.expanded]), 'true', zone + ': aria-expanded true')
  assert.equal(tab.action(HOME.action.clearFilter).length, 1, 'the clear-filter ×')
  assert.ok(HOME.pulse.every((s) => pulseOf(tab, s)), 'the pulse numerals stay')
}

export function registerHomeCases() {
  caseTest('TBH-EP-01', 'cockpit vs Project page', '(updated, ZONE) Home: no breadcrumb, the sticky header holds the five pulse numerals with their counts, the zones in order (needs, running, blocked, projects, memos) with the memo, no Global procedures tile (the corner Procedures button instead), no task card, no unassigned section, no status bar; a Project page (a tile pressed): the breadcrumb and the summary counts, no pulse, no zone, no status bar', async (c) => {
    const tab = await home(c)
    assert.deepEqual(tab.byAttr(V3.hook.breadcrumb), [], 'Home has no breadcrumb')
    const sticky = tab.byAttr(H.sticky)[0]
    assert.ok(sticky, 'the sticky header')
    for (const s of HOME.pulse) assert.ok(pulseOf(tab, s) && contains(sticky, pulseOf(tab, s)), 'the ' + s + ' numeral sits in the sticky header')
    assert.deepEqual(pulseCounts(tab), countsOf(homeTasks()), 'the numerals count every open task')
    const order = tab.walk().map((e) => e.node)
    const zones = HOME.zoneOrder.map((z) => zoneOf(tab, z))
    assert.ok(zones.every(Boolean), 'every zone is drawn: ' + show(HOME.zoneOrder.map((z, i) => [z, Boolean(zones[i])])))
    assert.deepEqual(zones.map((z) => order.indexOf(z)), [...zones.map((z) => order.indexOf(z))].sort((a, b) => a - b), 'the zones in priority order')
    assert.ok(tab.byAttr(H.memo).length >= 1 && contains(zoneOf(tab, HOME.zone.memos), tab.byAttr(H.memo)[0]), 'the memo in the memos zone')
    assert.deepEqual([tab.action(HOME.action.proceduresTile).length, tab.action(HOME.action.procedures).length], [0, 1], 'ZONE: no Global procedures tile; Home\'s corner Procedures button')
    assert.deepEqual(tab.byAttr('data-fishball-task').map((n) => n.props['data-fishball-task']), [], 'Q5: no task card on Home')
    assert.deepEqual(tab.byAttr(H.unassigned), [], 'Q6: no unassigned section while there is none')
    assertNoBar(tab, 'Home')
    await tab.press(tile(tab, P.alpha.id), P.alpha.name)
    assert.ok(tab.byAttr(V3.hook.breadcrumb).length >= 1, 'the Project page keeps its breadcrumb')
    assert.ok(tab.byAttr(H.count).length >= 1, 'and its summary counts')
    assert.deepEqual([tab.byAttr(H.pulse).length, tab.byAttr(H.zone).length], [0, 0], 'no pulse and no zone on a Project page')
    assertNoBar(tab, 'a Project page')
  })
  caseTest('TBH-DT-01', 'zones', '(updated, ZONE: each zone read whole, expanded when capped) Needs you holds exactly the awaiting_review task, the step in review, the session waiting for the owner and the unresolved userFeedback block; Running the task with a running session; Blocked the step gate and the pending time hook; todo and watching tasks are in no zone; Approve only on the awaiting_review row and Approve step only on the step-review row (Q2); a row\'s title quotes its task', async (c) => {
    const tab = await home(c)
    const approves = (rid) => { const row = tab.byAttr(H.row, rid)[0]; return [rid, [actionsIn(row, HOME.action.approve).length, actionsIn(row, HOME.action.approveStep).length]] }
    const seen = {}
    for (const zone of ZONE.capped) seen[zone] = await allRows(tab, zone, approves)
    const ids = (zone) => seen[zone].map(([rid]) => rid)
    assert.deepEqual([sorted(ids(HOME.zone.needs)), ids(HOME.zone.running), sorted(ids(HOME.zone.blocked))], [sorted(NEEDS), RUNNING, sorted(BLOCKED)], 'Needs you, Running, Blocked')
    for (const n of ELSEWHERE) assert.ok(!Object.values(seen).flat().some(([rid]) => rid === id(n)), id(n) + ' is in no zone')
    const byRow = Object.fromEntries(Object.values(seen).flat())
    assert.deepEqual([1, 2, 3, 4, 5, 6, 7].map((n) => byRow[id(n)]), [[1, 0], [0, 1], [0, 0], [0, 0], [0, 0], [0, 0], [0, 0]], 'Approve per row')
    const first = rowsIn(tab, HOME.zone.needs)[0]
    const quote = findAll(tab.byAttr(H.row, first), (n) => n.props?.['data-fishball-quote'] !== undefined)[0]
    await tab.press(quote, 'the title of the first Needs you row')
    assert.equal(tab.quotes.calls.length, 1, 'one quote: ' + show(tab.quotes.calls))
    assert.ok(tab.quotes.calls[0].text.includes(first), 'the quote names the task: ' + tab.quotes.calls[0].text)
  })
  caseTest('TBH-UC-01', 'approve on Home', '(updated, ZONE: in the expanded Needs you) Approve on the awaiting_review row posts one approve with its task and review id; Approve step on the step-review row posts one approve with the step\'s review id', async (c) => {
    const tab = await home(c)
    const calls = []
    tab.answer(HOME.route.approve, (call) => { calls.push(call.json()); return { status: 200, json: { ok: true, revision: 2, task: { ...homeTasks()[0], status: 'done', version: 2 }, sessions: [] } } })
    await tab.press(expandOf(tab, HOME.zone.needs), 'expand Needs you')
    await tab.press(actionsIn(rowOf(tab, 1), HOME.action.approve)[0], 'Approve')
    await tab.press(actionsIn(rowOf(tab, 2), HOME.action.approveStep)[0], 'Approve step')
    assert.deepEqual(calls.map((b) => [b?.taskId, b?.reviewId]), [[id(1), TASK_REVIEW_ID], [id(2), STEP_REVIEW_ID]], show(calls))
  })
  caseTest('TBH-ST-01', 'pulse filter', 'pressing the Blocked numeral (aria-pressed true) lists every blocked task across Projects in the filter zone, Approve step kept on the step-review row; clear-filter returns to the zones; pressing the numeral twice releases it; a status with no task shows 0 and is aria-disabled', async (c) => {
    const tab = await home(c)
    const blocked = () => pulseOf(tab, 'blocked')
    assert.ok(!truthy(blocked().props[H.pressed]), 'not pressed at rest')
    await tab.press(blocked(), 'Blocked numeral')
    assert.ok(truthy(blocked().props[H.pressed]), 'pressed')
    const expected = homeTasks().filter((t) => t.status === 'blocked').map((t) => t.id)
    assert.deepEqual(sorted(rowsIn(tab, HOME.zone.filter)), sorted(expected), 'every blocked task, needs-you ones included')
    assert.equal(actionsIn(rowOf(tab, 2), HOME.action.approveStep).length, 1, 'Approve step on the filtered row')
    await tab.press(tab.action(HOME.action.clearFilter)[0], 'clear filter')
    assert.equal(zoneOf(tab, HOME.zone.filter), undefined, 'the filter is gone')
    assert.ok(zoneOf(tab, HOME.zone.needs) && !truthy(blocked().props[H.pressed]), 'the zones are back, the numeral released')
    await tab.press(blocked(), 'Blocked numeral')
    await tab.press(blocked(), 'Blocked numeral again')
    assert.deepEqual([zoneOf(tab, HOME.zone.filter), truthy(blocked().props[H.pressed])], [undefined, false], 'a second press releases it')
    await tab.deliver({ ...board(homeTasks({ watching: false }), PROJECTS), revision: 2 })
    assert.deepEqual([pulseCount(tab, 'watching'), String(pulseOf(tab, 'watching')?.props[H.disabled])], [0, 'true'], 'a zero numeral')
  })
  // R3-P2 (the independent review, relayed by the lead 2026-12-06): parallel decisions are each the owner's; a filtered
  // Home lists every step review's Approve by its step name, as Needs you does. ST: filter → approve the second → frame.
  caseTest('R3-P2-filter', 'sibling step reviews', 'with two sibling steps in review, the Blocked filter offers Approve step for each step by its name; approving the second posts only its review id; the next frame keeps the first one\'s Approve pending in the filter', async (c) => {
    const tab = await boardTab(c, { open: null })
    await tab.deliver(board([siblingsTask(['review', 'review'])], PROJECTS))
    const stepApproves = () => actionsIn(zoneOf(tab, HOME.zone.filter), HOME.action.approveStep)
    const labels = () => stepApproves().map((n) => n.props['aria-label']).sort()
    const calls = []
    tab.answer(HOME.route.approve, (call) => { calls.push(call.json()); return { status: 200, json: { ok: true, revision: 2, task: siblingsTask(['review', 'done']), sessions: [] } } })
    await tab.press(pulseOf(tab, 'blocked'), 'Blocked numeral')
    assert.deepEqual(labels(), SIBLINGS.map((s) => AP.aria(s.name)).sort(), 'one Approve step per sibling review, by name')
    const [first, second] = SIBLINGS
    await tab.press(stepApproves().find((n) => n.props['aria-label'] === AP.aria(second.name)), 'Approve ' + second.name)
    assert.deepEqual(calls.map((b) => [b?.taskId, b?.reviewId]), [[id(20), second.reviewId]], 'only the second step\'s decision: ' + show(calls))
    await tab.deliver({ ...board([siblingsTask(['review', 'done'])], PROJECTS), revision: 2 })
    assert.deepEqual(labels(), [AP.aria(first.name)], 'the first step\'s review is still pending')
  })
  caseTest('TBH-BVA-01', 'tiles', 'Q4: the root tiles order the ones needing the owner first (by open count, a tie by name) before a busier tile with no needs, then the empty one; each needing tile has its needs badge with the subtree count; the completed root is hidden until Show completed, then drawn with data-fishball-completed', async (c) => {
    const tab = await home(c)
    assert.deepEqual(tileIds(tab), TILE_ORDER, 'the tile order')
    for (const pid of TILE_ORDER) {
      const badge = findAll([tile(tab, pid)], (n) => n.props?.[H.needs] !== undefined)[0]
      const want = NEEDS_BADGE[pid]
      assert.deepEqual(badge ? [String(badge.props[H.needs]), textOf(badge).trim()] : null, want ? [String(want), String(want)] : null, 'the needs badge of ' + pid)
    }
    assert.ok(!tileIds(tab).includes(P.archive.id), 'the completed root is hidden')
    await tab.press(tab.action(HOME.action.toggleCompleted)[0], 'Show completed')
    const archive = tile(tab, P.archive.id)
    assert.ok(archive && archive.props[H.completed] !== undefined && archive.props[H.completed] !== false, 'the completed tile: ' + show(archive?.props))
  })

  // ================================================================ ZONE: capped zones, peek and expand (feature 1)
  for (const k of [ZONE.rows - 1, ZONE.rows, ZONE.rows + 1, ZONE.rows + 2]) {
    caseTest('TBH-BVA-02', k + ' rows', 'with ' + k + ' row(s) in each of Needs you, Running and Blocked, each zone draws at most ' + ZONE.rows + ' rows and its heading counts ' + k + '; from ' + (ZONE.rows + 1) + ' rows on one inert, aria-hidden peek li of the next row (no row hook), last in the list, and the expand button (aria-expanded false, the zone title); expanding shows every row in the zone\'s order (the drawn rows, then the peeked one)', async (c) => {
      const tab = await home(c, zoneTasks(Object.fromEntries(ZONE.capped.map((z) => [z, k]))))
      for (const zone of ZONE.capped) {
        const all = zoneIds(zone, k)
        const collapsed = assertCapped(tab, zone, all)
        if (!collapsed) continue
        await tab.press(expandOf(tab, zone), 'expand ' + zone)
        assertExpanded(tab, zone, all, collapsed)
        await clearFilter(tab)
      }
    })
  }
  caseTest('TBH-ST-02', 'expand and return', 'Needs you (4 rows) expanded by its heading button → × returns to the capped zones; expanded again → its heading button pressed again returns; expanded → a pulse numeral switches to that status filter; × returns to the capped zones', async (c) => {
    const tab = await home(c)
    const needs = HOME.zone.needs
    const collapsed = () => { const at = assertCapped(tab, needs, NEEDS); assert.deepEqual(zonesDrawn(tab), HOME.zoneOrder, 'the normal zones'); return at }
    const first = collapsed()
    await tab.press(expandOf(tab, needs), 'expand Needs you')
    assertExpanded(tab, needs, NEEDS, first)
    await clearFilter(tab)
    collapsed()
    await tab.press(expandOf(tab, needs), 'expand Needs you')
    await tab.press(expandOf(tab, needs), 'the expanded heading button')
    collapsed()
    await tab.press(expandOf(tab, needs), 'expand Needs you')
    await tab.press(pulseOf(tab, 'blocked'), 'Blocked numeral')
    const blocked = homeTasks().filter((t) => t.status === 'blocked').map((t) => t.id)
    assert.deepEqual([zonesDrawn(tab), sorted(rowsIn(tab, HOME.zone.filter))], [[HOME.zone.filter], sorted(blocked)], 'the Blocked status filter')
    await clearFilter(tab)
    collapsed()
  })
  // DISCLOSE A4 (change A): Home's zone expand and × re-draw the zones, each zone section wearing fb-tb-enter.
  caseTest('TBM-ST-04', 'zone expand and ×', 'Needs you (' + (ZONE.rows + 1) + ' rows) expanded: the one zone drawn wears ' + MOTION.cls.enter + '; × draws the normal zones back, each wearing ' + MOTION.cls.enter, async (c) => {
    const tab = await home(c, zoneTasks({ needs: ZONE.rows + 1 }))
    const still = () => zonesDrawn(tab).filter((z) => !hasClass(zoneOf(tab, z), MOTION.cls.enter))
    await tab.press(expandOf(tab, HOME.zone.needs), 'expand Needs you')
    assert.ok(await soon(tab, () => zonesDrawn(tab).length === 1 && still().length === 0), 'the expanded zone enters: ' + show({ zones: zonesDrawn(tab), still: still() }))
    await clearFilter(tab)
    assert.ok(await soon(tab, () => zonesDrawn(tab).length > 1 && still().length === 0), 'the zones drawn back enter: ' + show({ zones: zonesDrawn(tab), still: still() }))
  })
  /** DT inputs: what is clicked in Home with Needs you 3 rows, Running 2, Blocked 1; `expands`: Needs you expands. */
  const CLICKS = Object.freeze([
    { label: 'the peek', expands: true, target: (tab) => peeksIn(tab, HOME.zone.needs)[0] },
    { label: 'the peek\'s title', expands: true, target: (tab) => tab.byAttr('data-fishball-quote', undefined, peeksIn(tab, HOME.zone.needs))[0] },
    { label: 'the zone background', expands: true, target: (tab) => zoneOf(tab, HOME.zone.needs) },
    { label: 'the heading area', expands: true, target: (tab) => parentOf(tab, expandOf(tab, HOME.zone.needs)) },
    { label: 'a row title', expands: false, quotes: 1, target: (tab) => tab.byAttr('data-fishball-quote', undefined, tab.byAttr(H.row, rowsIn(tab, HOME.zone.needs)[0]))[0] },
    { label: 'a row\'s Approve', expands: false, approves: 1, target: (tab) => actionsIn(tab.byAttr(H.row, rowsIn(tab, HOME.zone.needs)[0])[0], HOME.action.approve)[0] },
    { label: 'a 2-row zone', expands: false, target: (tab) => zoneOf(tab, HOME.zone.running) },
  ])
  for (const input of CLICKS) {
    caseTest('TBH-DT-02', input.label, 'a click on ' + input.label + (input.expands ? ' expands Needs you (no quote, no approve)' : ' does not expand (' + (input.quotes ? 'it quotes its task' : input.approves ? 'it posts its Approve' : 'no expand button there') + ')'), async (c) => {
      const tab = await home(c, zoneTasks({ needs: ZONE.rows + 1, running: ZONE.rows, blocked: ZONE.rows - 1 }))
      const approves = []
      tab.answer(HOME.route.approve, (call) => { approves.push(call.json()); return { status: 200, json: { ok: true, revision: 2, task: { ...ZONE_TASK.needs(ZONE_BASE.needs + 1), status: 'done', version: 2 }, sessions: [] } } })
      const all = zoneIds(HOME.zone.needs, ZONE.rows + 1)
      const before = assertCapped(tab, HOME.zone.needs, all)
      assert.equal(expandOf(tab, HOME.zone.running), undefined, 'a 2-row zone has no expand button')
      await clickAt(tab, input.target(tab))
      assert.deepEqual([tab.quotes.calls.length, approves.length], [input.quotes ?? 0, input.approves ?? 0], 'quotes and approves: ' + show([tab.quotes.calls, approves]))
      if (input.expands) assertExpanded(tab, HOME.zone.needs, all, before)
      else assert.deepEqual([zonesDrawn(tab), tab.action(HOME.action.clearFilter).length], [HOME.zoneOrder, 0], 'not expanded: the normal zones, no ×')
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
}
