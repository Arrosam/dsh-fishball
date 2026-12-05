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
import { AP, FIXTURE, HOME, V3 } from './constants.mjs'
import { DEFAULT_PROJECT, board, boardTab, project, session, task } from './page.mjs'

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
async function home(c, options = {}) {
  const tab = await boardTab(c, { open: null, ...options })
  await tab.deliver({ ...board(homeTasks(), PROJECTS), memos: [{ id: 'm_fbtest', text: 'fbtest memo', createdAt: 1, updatedAt: 1 }] })
  return tab
}

export function registerHomeCases() {
  caseTest('TBH-EP-01', 'cockpit vs Project page', 'Home: no breadcrumb, the sticky header holds the five pulse numerals with their counts, the zones in order (needs, running, blocked, projects, memos) with the memo and the Global procedures tile, no task card, no unassigned section, no status bar; a Project page (a tile pressed): the breadcrumb and the summary counts, no pulse, no zone, no status bar', async (c) => {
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
    assert.equal(tab.action(HOME.action.proceduresTile).length, 1, 'the Global procedures tile')
    assert.deepEqual(tab.byAttr('data-fishball-task').map((n) => n.props['data-fishball-task']), [], 'Q5: no task card on Home')
    assert.deepEqual(tab.byAttr(H.unassigned), [], 'Q6: no unassigned section while there is none')
    assertNoBar(tab, 'Home')
    await tab.press(tile(tab, P.alpha.id), P.alpha.name)
    assert.ok(tab.byAttr(V3.hook.breadcrumb).length >= 1, 'the Project page keeps its breadcrumb')
    assert.ok(tab.byAttr(H.count).length >= 1, 'and its summary counts')
    assert.deepEqual([tab.byAttr(H.pulse).length, tab.byAttr(H.zone).length], [0, 0], 'no pulse and no zone on a Project page')
    assertNoBar(tab, 'a Project page')
  })
  caseTest('TBH-DT-01', 'zones', 'Needs you holds exactly the awaiting_review task, the step in review, the session waiting for the owner and the unresolved userFeedback block; Running the task with a running session; Blocked the step gate and the pending time hook; todo and watching tasks are in no zone; Approve only on the awaiting_review row and Approve step only on the step-review row (Q2); a row\'s title quotes its task', async (c) => {
    const tab = await home(c)
    assert.deepEqual(sorted(rowsIn(tab, HOME.zone.needs)), sorted(NEEDS), 'Needs you')
    assert.deepEqual(rowsIn(tab, HOME.zone.running), RUNNING, 'Running')
    assert.deepEqual(sorted(rowsIn(tab, HOME.zone.blocked)), sorted(BLOCKED), 'Blocked')
    for (const n of ELSEWHERE) assert.equal(rowOf(tab, n), undefined, id(n) + ' is in no zone')
    const approves = (n) => [actionsIn(rowOf(tab, n), HOME.action.approve).length, actionsIn(rowOf(tab, n), HOME.action.approveStep).length]
    assert.deepEqual([1, 2, 3, 4, 5, 6, 7].map(approves), [[1, 0], [0, 1], [0, 0], [0, 0], [0, 0], [0, 0], [0, 0]], 'Approve per row')
    const quote = findAll([rowOf(tab, 3)], (n) => n.props?.['data-fishball-quote'] !== undefined)[0]
    await tab.press(quote, 'the title of row 3')
    assert.equal(tab.quotes.calls.length, 1, 'one quote: ' + show(tab.quotes.calls))
    assert.ok(tab.quotes.calls[0].text.includes(id(3)), 'the quote names the task: ' + tab.quotes.calls[0].text)
  })
  caseTest('TBH-UC-01', 'approve on Home', 'Approve on the awaiting_review row posts one approve with its task and review id; Approve step on the step-review row posts one approve with the step\'s review id', async (c) => {
    const tab = await home(c)
    const calls = []
    tab.answer(HOME.route.approve, (call) => { calls.push(call.json()); return { status: 200, json: { ok: true, revision: 2, task: { ...homeTasks()[0], status: 'done', version: 2 }, sessions: [] } } })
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
}
