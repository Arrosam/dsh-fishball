// The stacked status bar inside Project pages (TBBAR-*; BAR, the owner, 2026-12-06; Home keeps none: TBH-EP-01, TBQ-EP-02):
// segments over the subtree's open work statuses, a segment the count legend's twin; widths and motion rendered in Chromium.
// v4 (the owner's answer 5, 2026-12-09): watching tasks are in no segment (none hatched) yet the counts legend lists Watching.
import assert from 'node:assert/strict'
import { caseTest } from 'fishball-test-helpers/cases'
import { contains, findAll, textOf } from 'fishball-test-helpers/react-shim'
import { BAR, BOUND, HOOK, Q, THEME, V3, V4 } from './constants.mjs'
import { DEFAULT_PROJECT, board, boardTab, inChromium, project, task, watchOf } from './page.mjs'
import { legendOf, motionProbe, norm, reducedMotion, sectionToggle, segments, show, summary, tally, tr } from './board-readers.mjs'

const B = BAR.hook

// ------------------------------------------------------------------------------- the fixture (test data)
// taskboard-project-entry: Bar bench has its own Project session, whose board (rooted at it) shows its page when no
// open task row leads there on main (the 'no open task' row).
const TOP = Object.freeze({ ...project('p_bar_top', 'Bar bench'), projectSessionId: 'session-fbtest-bar-top', projectSessionStatus: 'active' })
const KID = project('p_bar_kid', 'Bar drawer', TOP)
const PROJECTS = [DEFAULT_PROJECT, TOP, KID]
/** Tasks from [project, status] pairs, numbered in order. */
const tasksOf = (pairs) => pairs.map(([p, status, more = {}], i) => task(i + 1, { project: p, status, ...more }))
const FIRED = Object.freeze({ watch: watchOf(0, { state: V4.state.fired }) })
/** The oracle: the open statuses with a non-zero count over Bar bench's subtree, in the bar's order, with their counts. */
const expectedSegments = (tasks) => BAR.order.map((s) => [s, tasks.filter((t) => t.status === s).length]).filter(([, n]) => n > 0)
/**
 * BVA over the number of segments (0 / 1 / 3) and their counts (1 / 2); the subtree's own partition is TBBAR-DT-01. EP of
 * watching (v4): with work segments, alone (armed and fired: no segment at all) and none.
 */
const ROWS = Object.freeze([
  ['every open status, 2/1/1 and 2 watching', [[TOP, 'in_progress'], [TOP, 'in_progress'], [TOP, 'blocked'], [TOP, 'awaiting_review'], [TOP, 'watching'], [KID, 'watching', FIRED], [TOP, 'done'], [TOP, 'dropped']]],
  ['one status only, 2', [[TOP, 'blocked'], [TOP, 'blocked']]],
  ['a single open task', [[TOP, 'awaiting_review'], [TOP, 'dropped']]],
  ['watching only, armed and fired', [[TOP, 'watching'], [TOP, 'watching', FIRED], [TOP, 'done']]],
  ['no open task', [[TOP, 'done'], [KID, 'dropped', { kind: V4.kind.watching }]]],
])
/** DT: blocked has direct tasks (one here, two in the child: "Blocked (3)"); awaiting review only in the child. */
const MIXED = () => tasksOf([[TOP, 'blocked'], [KID, 'blocked'], [KID, 'blocked'], [KID, 'awaiting_review']])

// ------------------------------------------------------------------------------- readers
async function onTop(c, tasks, media) {
  const tab = await boardTab(c, { open: TOP.id, media })
  await tab.deliver(board(tasks, PROJECTS))
  return tab
}
const bars = (tab) => tab.byAttr(B.bar)
const segmentOf = (tab, status) => tab.byAttr(B.segment, status)[0]
const expanded = (node) => String(node?.props[B.expanded])

/** v4: the counts legend lists every non-zero open status, Watching included, each with its count and label. */
function assertLegend(tab, tasks) {
  const box = summary(tab)
  const listed = Q.open.filter((s) => tasks.some((t) => t.status === s))
  assert.deepEqual(tab.byAttr(B.legend, undefined, [box]).map((n) => n.props[B.legend]).filter((s) => Q.open.includes(s)), listed, 'the counts legend in order')
  for (const s of listed) {
    const text = norm(textOf(legendOf(tab, s)))
    assert.ok(text.includes(Q.label[s]) && text.includes(String(tasks.filter((t) => t.status === s).length)), 'legend ' + s + ': ' + text)
  }
}
/** B1: the bar of `tasks` in Bar bench's summary (none, or an empty one, when nothing is open), and no percentage. */
function assertBar(tab, tasks) {
  const box = summary(tab)
  assert.ok(box, 'the Project summary')
  const text = norm(textOf(box))
  assert.ok(text.includes(V3.copy.scope) && text.includes(tally(tasks)), 'the scope and tally: ' + text)
  assert.ok(!BAR.percent.test(norm(tab.text())), 'no percentage anywhere: ' + text)
  const expected = expectedSegments(tasks)
  const drawn = segments(tab).map((n) => [n.props[B.segment], Number(n.props[B.count])])
  assert.deepEqual(drawn, expected, 'the segments in order with their counts')
  if (expected.length === 0) { assert.ok(bars(tab).length <= 1, 'at most an empty bar'); assertLegend(tab, tasks); return }
  const [bar, more] = bars(tab)
  assert.ok(bar && !more && contains(box, bar), 'one bar in the summary')
  assert.deepEqual([bar.props[B.role], bar.props[B.label]], [BAR.role.bar, BAR.label], 'the bar\'s role and name')
  assert.ok(segments(tab).every((n) => contains(bar, n)), 'every segment inside the bar')
  for (const [s, n] of expected) assert.equal(segmentOf(tab, s).props[B.label], BAR.name(s, n), s + ': the legend\'s name')
  assertLegend(tab, tasks)
  const order = tab.walk().map((e) => e.node)
  const scope = findAll([box], (n) => (n.children ?? []).some((ch) => typeof ch === 'string' && norm(ch) === V3.copy.scope))[0]
  const firstLegend = tab.byAttr(B.legend, undefined, [box])[0]
  assert.ok(scope && firstLegend, 'the scope line and the counts are drawn')
  assert.ok(order.indexOf(scope) < order.indexOf(bar) && order.indexOf(bar) < order.indexOf(firstLegend), 'the bar between the scope line and the counts')
}

export function registerStatusBarCases() {
  // ================================================================ B1: the bar (BVA)
  for (const [label, pairs] of ROWS) {
    caseTest('TBBAR-BVA-01', label, 'Bar bench\'s summary: ' + (expectedSegments(tasksOf(pairs)).length ? 'one bar "' + BAR.label + '" (role ' + BAR.role.bar + ') between the scope line and the counts, one segment per non-zero open work status in the order ' + BAR.order.join(', ') + ' with data-count, named like the legend; no watching, done or dropped segment' : 'no segment (no bar, or an empty one) and the tally') + '; the counts legend lists every non-zero open status, Watching included; no percentage', async (c) => {
      const tasks = tasksOf(pairs)
      assertBar(await onTop(c, tasks), tasks)
    })
  }
  // ================================================================ B1, B2: subtree counts; segment kind (EP, DT)
  caseTest('TBBAR-DT-01', 'direct vs descendants only', 'Bar bench with 1 direct and 2 child blocked tasks and 1 child awaiting review: the bar counts the subtree (blocked 3, awaiting review 1); "' + BAR.name('blocked', 3) + '" is a native button with aria-expanded and the legend\'s aria-controls; "' + BAR.name('awaiting_review', 1) + '" (descendants only) is a span role ' + BAR.role.still + ' with no aria-expanded and no press handler', async (c) => {
    const tasks = MIXED()
    const tab = await onTop(c, tasks)
    assertBar(tab, tasks)
    const blocked = segmentOf(tab, 'blocked')
    assert.deepEqual([blocked.tag, expanded(blocked), blocked.props[B.controls]], [HOOK.button, expanded(legendOf(tab, 'blocked')), legendOf(tab, 'blocked').props[B.controls]], 'the blocked segment is the legend\'s twin disclosure')
    assert.ok(blocked.props[B.controls], 'it controls a section')
    const review = segmentOf(tab, 'awaiting_review')
    assert.deepEqual([review.tag, review.props[B.role], review.props[B.expanded], typeof review.props.onClick], ['span', BAR.role.still, undefined, 'undefined'], 'the awaiting review segment is still: ' + show(review.props))
  })
  caseTest('TBBAR-ST-01', 'segment toggles its section', 'reduced motion: pressing the blocked segment closes the Blocked section as its legend count does (section toggle, legend and segment aria-expanded false, the direct card gone); pressed again it opens it (all true, the card back)', async (c) => {
    const tab = await onTop(c, MIXED(), reducedMotion)
    const card = () => tab.byAttr(Q.hook.task, MIXED()[0].id).length === 1
    const state = () => [expanded(sectionToggle(tab, 'blocked')), expanded(legendOf(tab, 'blocked')), expanded(segmentOf(tab, 'blocked')), card()]
    assert.deepEqual(state(), ['true', 'true', 'true', true], 'open at rest')
    await tab.press(segmentOf(tab, 'blocked'), 'the blocked segment')
    assert.deepEqual(state(), ['false', 'false', 'false', false], 'closed by the segment')
    await tab.press(segmentOf(tab, 'blocked'), 'the blocked segment again')
    assert.deepEqual(state(), ['true', 'true', 'true', true], 'opened again')
  })

  // ================================================================ B1: proportional widths (rendered, BVA)
  const widthProbe = (sel) => [...document.querySelectorAll(sel)].map((el) => ({ status: el.getAttribute('data-fishball-segment'), count: Number(el.getAttribute('data-count')), width: el.getBoundingClientRect().width }))
  for (const [label, pairs] of [ROWS[0], ['thirds, 1 / 2', [[TOP, 'in_progress'], [KID, 'blocked'], [KID, 'blocked']]]]) {
    tr('TBBAR-BVA-02', label, 'rendered at ' + BOUND.tabPx + ' px: each segment\'s width per counted task is within ' + BAR.perTaskTolerance * 100 + ' % of the bar\'s mean (widths proportional to counts)', async (c) => {
      const tab = await onTop(c, tasksOf(pairs), reducedMotion)
      const drawn = await inChromium(tab, { theme: THEME.light, width: BOUND.tabPx, reducedMotion: true }, (page) => page.evaluate(widthProbe, '[' + B.segment + ']'))
      assert.equal(drawn.length, expectedSegments(tasksOf(pairs)).length, 'the segments drawn: ' + show(drawn))
      const perTask = drawn.map((s) => s.width / s.count)
      const mean = perTask.reduce((a, b) => a + b, 0) / perTask.length
      assert.ok(mean > 0 && perTask.every((w) => Math.abs(w - mean) <= mean * BAR.perTaskTolerance), 'px per task ' + show(perTask) + ': ' + show(drawn))
    })
  }

  // ================================================================ B4: motion (rendered, DT motion × reduced motion)
  for (const reduced of [false, true]) {
    tr('TBBAR-DT-02', reduced ? 'reduced motion' : 'motion', 'rendered: a segment ' + (reduced ? 'neither transitions nor animates under prefers-reduced-motion: reduce' : 'transitions its size over ' + BAR.transition.ms + ' ms ' + BAR.transition.easing), async (c) => {
      const tab = await onTop(c, MIXED(), reduced ? reducedMotion : undefined)
      const sel = '[' + B.segment + ']'
      const p = await inChromium(tab, { theme: THEME.light, width: BOUND.tabPx, reducedMotion: reduced }, (page) => page.evaluate(motionProbe, { classes: {}, controls: [sel] }))
      const entries = p.controls[sel]
      assert.ok(entries, 'a segment is drawn')
      if (reduced) assert.deepEqual(entries, [], 'no motion: ' + show(entries))
      else assert.ok(entries.some((e) => e.kind === 'transition' && BAR.transition.property.test(e.name) && e.ms === BAR.transition.ms && e.easing === BAR.transition.easing), 'a size transition: ' + show(entries))
    })
  }
}
