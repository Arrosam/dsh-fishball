/**
 * The stacked status bar inside Project pages (TBBAR-*; BAR in view/constants.mjs, the owner's requirements of 2026-12-06
 * relayed by the lead, change B; supersedes HOME Q1 for Project pages): the Project's sticky summary shows, between its
 * scope line and its counts, one bar of the open statuses counted over the Project and its descendants; a segment is the
 * count legend's twin — a disclosure button when the Project has direct tasks in that status, else a still span role img.
 * Home keeps its pulse and no bar (TBH-EP-01, TBQ-EP-02). Techniques: BVA (segments 0 / 1 / 5; counts 1 / 2), EP (direct vs
 * descendants only), DT (segment kind × direct tasks; motion × reduced motion), ST (a segment toggles its section).
 * Rendered rows measure widths and transitions in Chromium. The fixture is test data; counts come from page.mjs board().
 */
import assert from 'node:assert/strict'
import { caseTest } from 'fishball-test-helpers/cases'
import { contains, findAll, textOf } from 'fishball-test-helpers/react-shim'
import { BAR, BOUND, HOOK, THEME, V3 } from './constants.mjs'
import { DEFAULT_PROJECT, board, boardTab, inChromium, project, task } from './page.mjs'
import { motionProbe, reducedMotion } from './motion-cases.mjs'
import { legendOf, norm, sectionToggle, segments, show, summary, tr } from './board-readers.mjs'
import { tally } from './project-cases.mjs'

const B = BAR.hook

// ------------------------------------------------------------------------------- the fixture (test data)
const TOP = project('p_bar_top', 'Bar bench')
const KID = project('p_bar_kid', 'Bar drawer', TOP)
const PROJECTS = [DEFAULT_PROJECT, TOP, KID]
/** Tasks from [project, status] pairs, numbered in order. */
const tasksOf = (pairs) => pairs.map(([p, status], i) => task(i + 1, { project: p, status }))
/** The oracle: the open statuses with a non-zero count over Bar bench's subtree, in the bar's order, with their counts. */
const expectedSegments = (tasks) => BAR.order.map((s) => [s, tasks.filter((t) => t.status === s).length]).filter(([, n]) => n > 0)
/** BVA over the number of segments (0 / 1 / 5) and their counts (1 / 2); the subtree's own partition is TBBAR-DT-01. */
const ROWS = Object.freeze([
  ['every open status, 2/1/1/1/1', [[TOP, 'in_progress'], [TOP, 'in_progress'], [TOP, 'blocked'], [TOP, 'awaiting_review'], [TOP, 'watching'], [TOP, 'todo'], [TOP, 'done'], [TOP, 'dropped']]],
  ['one status only, 2', [[TOP, 'blocked'], [TOP, 'blocked']]],
  ['a single open task', [[TOP, 'todo'], [TOP, 'dropped']]],
  ['no open task', [[TOP, 'done'], [KID, 'dropped']]],
])
/** DT: blocked has direct tasks (one here, two in the child: "Blocked (3)"); to do only in the child. */
const MIXED = () => tasksOf([[TOP, 'blocked'], [KID, 'blocked'], [KID, 'blocked'], [KID, 'todo']])

// ------------------------------------------------------------------------------- readers
async function onTop(c, tasks, media) {
  const tab = await boardTab(c, { open: TOP.id, media })
  await tab.deliver(board(tasks, PROJECTS))
  return tab
}
const bars = (tab) => tab.byAttr(B.bar)
const segmentOf = (tab, status) => tab.byAttr(B.segment, status)[0]
const expanded = (node) => String(node?.props[B.expanded])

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
  if (expected.length === 0) { assert.ok(bars(tab).length <= 1, 'at most an empty bar'); return }
  const [bar, more] = bars(tab)
  assert.ok(bar && !more && contains(box, bar), 'one bar in the summary')
  assert.deepEqual([bar.props[B.role], bar.props[B.label]], [BAR.role.bar, BAR.label], 'the bar\'s role and name')
  assert.ok(segments(tab).every((n) => contains(bar, n)), 'every segment inside the bar')
  for (const [s, n] of expected) assert.equal(segmentOf(tab, s).props[B.label], BAR.name(s, n), s + ': the legend\'s name')
  const order = tab.walk().map((e) => e.node)
  const scope = findAll([box], (n) => (n.children ?? []).some((ch) => typeof ch === 'string' && norm(ch) === V3.copy.scope))[0]
  const firstLegend = tab.byAttr(B.legend, undefined, [box])[0]
  assert.ok(scope && firstLegend, 'the scope line and the counts are drawn')
  assert.ok(order.indexOf(scope) < order.indexOf(bar) && order.indexOf(bar) < order.indexOf(firstLegend), 'the bar between the scope line and the counts')
}

export function registerStatusBarCases() {
  // ================================================================ B1: the bar (BVA)
  for (const [label, pairs] of ROWS) {
    caseTest('TBBAR-BVA-01', label, 'Bar bench\'s summary: ' + (expectedSegments(tasksOf(pairs)).length ? 'one bar "' + BAR.label + '" (role ' + BAR.role.bar + ') between the scope line and the counts, one segment per non-zero open status in the order ' + BAR.order.join(', ') + ' with data-count, named like the legend; no done / dropped segment' : 'no segment (no bar, or an empty one) and the tally') + '; no percentage', async (c) => {
      const tasks = tasksOf(pairs)
      assertBar(await onTop(c, tasks), tasks)
    })
  }
  // ================================================================ B1, B2: subtree counts; segment kind (EP, DT)
  caseTest('TBBAR-DT-01', 'direct vs descendants only', 'Bar bench with 1 direct and 2 child blocked tasks and 1 child to do: the bar counts the subtree (blocked 3, to do 1); "' + BAR.name('blocked', 3) + '" is a native button with aria-expanded and the legend\'s aria-controls; "' + BAR.name('todo', 1) + '" (descendants only) is a span role ' + BAR.role.still + ' with no aria-expanded and no press handler', async (c) => {
    const tasks = MIXED()
    const tab = await onTop(c, tasks)
    assertBar(tab, tasks)
    const blocked = segmentOf(tab, 'blocked')
    assert.deepEqual([blocked.tag, expanded(blocked), blocked.props[B.controls]], [HOOK.button, expanded(legendOf(tab, 'blocked')), legendOf(tab, 'blocked').props[B.controls]], 'the blocked segment is the legend\'s twin disclosure')
    assert.ok(blocked.props[B.controls], 'it controls a section')
    const todo = segmentOf(tab, 'todo')
    assert.deepEqual([todo.tag, todo.props[B.role], todo.props[B.expanded], typeof todo.props.onClick], ['span', BAR.role.still, undefined, 'undefined'], 'the to do segment is still: ' + show(todo.props))
  })
  caseTest('TBBAR-ST-01', 'segment toggles its section', 'reduced motion: pressing the blocked segment closes the Blocked section as its legend count does (section toggle, legend and segment aria-expanded false, the direct card gone); pressed again it opens it (all true, the card back)', async (c) => {
    const tab = await onTop(c, MIXED(), reducedMotion)
    const card = () => tab.byAttr(HOOK.task, MIXED()[0].id).length === 1
    const state = () => [expanded(sectionToggle(tab, 'blocked')), expanded(legendOf(tab, 'blocked')), expanded(segmentOf(tab, 'blocked')), card()]
    assert.deepEqual(state(), ['true', 'true', 'true', true], 'open at rest')
    await tab.press(segmentOf(tab, 'blocked'), 'the blocked segment')
    assert.deepEqual(state(), ['false', 'false', 'false', false], 'closed by the segment')
    await tab.press(segmentOf(tab, 'blocked'), 'the blocked segment again')
    assert.deepEqual(state(), ['true', 'true', 'true', true], 'opened again')
  })

  // ================================================================ B1: proportional widths (rendered, BVA)
  const widthProbe = (sel) => [...document.querySelectorAll(sel)].map((el) => ({ status: el.getAttribute('data-fishball-segment'), count: Number(el.getAttribute('data-count')), width: el.getBoundingClientRect().width }))
  for (const [label, pairs] of [ROWS[0], ['thirds, 1 / 2', [[TOP, 'in_progress'], [KID, 'todo'], [KID, 'todo']]]]) {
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
