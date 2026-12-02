// Samuel's open-only stacked bar: mixed snapshots test the denominator; closed-only
// snapshots test the zero-open boundary. Closed history stays accessible in both.
import assert from 'node:assert/strict'
import test from 'node:test'
import { textOf } from 'fishball-test-helpers/react-shim'
import { STATUS } from './system/constants.mjs'
import { HOOK, Q } from './view/constants.mjs'
import { embedBoard, embedText } from './view/embed-page.mjs'
import { board, boardTab, task } from './view/page.mjs'

const UI = Object.freeze({
  label: { ...Q.label, [STATUS.watching]: 'Watching', [STATUS.done]: 'Done', [STATUS.dropped]: 'Dropped' },
  nativeSection: 'data-fishball-status-section', nativeToggle: 'data-fishball-section-toggle',
  embedSegment: '.segment[data-status]', embedStatus: 'data-status', embedHistory: 'details.group', embedHeading: 'summary',
  percent: 100,
})
const H = Q.hook
const CLOSED = [task(1, { status: STATUS.done }), task(2, { status: STATUS.dropped }), task(3, { status: STATUS.dropped })]
const OPEN = [task(4), task(5), task(6, { status: STATUS.blocked }), task(7, { status: STATUS.watching })]
const MIXED_COUNTS = [[STATUS.blocked, 1], [STATUS.watching, 1], [STATUS.todo, 2]]
const CASES = [
  { name: 'mixed board', tasks: [...CLOSED, ...OPEN], counts: MIXED_COUNTS },
  { name: 'closed-only board', tasks: CLOSED, counts: [] },
]
const countLabel = (status, count) => UI.label[status] + ' (' + count + ')'
const compact = (text) => text.replace(/s+/g, '')

async function assertNativeHistory(tab) {
  for (const status of Q.closed) {
    const tasks = CLOSED.filter((entry) => entry.status === status)
    const [toggle] = tab.byAttr(UI.nativeToggle, status)
    assert.ok(toggle, UI.label[status] + ' has a separate history disclosure')
    assert.equal(textOf(toggle).trim(), countLabel(status, tasks.length))
    if (String(toggle.props[H.expanded]) !== 'true') await tab.press(toggle)
    const section = tab.byAttr(UI.nativeSection, status)
    assert.equal(section.length, 1)
    for (const entry of tasks) {
      assert.equal(tab.byAttr(HOOK.task, entry.id, section).length, 1, entry.title + ' remains in its history section')
    }
  }
}

function assertEmbedHistory(root) {
  const groups = root.querySelectorAll(UI.embedHistory)
  for (const status of Q.closed) {
    const tasks = CLOSED.filter((entry) => entry.status === status)
    const label = countLabel(status, tasks.length)
    const history = groups.filter((group) => embedText(group.querySelector(UI.embedHeading)) === label)
    assert.equal(history.length, 1, label + ' has a separate history disclosure')
    for (const entry of tasks) {
      assert.ok(embedText(history[0]).includes(entry.title), entry.title + ' remains in its history section')
    }
  }
}

for (const { name, tasks, counts } of CASES) {
  const openTotal = counts.reduce((sum, [, count]) => sum + count, 0)
  test('native ' + name + ': only open tasks count in the top bar, with closed history retained', async (t) => {
    const tab = await boardTab(t)
    await tab.deliver(board(tasks))
    await assertNativeHistory(tab)

    const summary = tab.byAttr(HOOK.summary)
    assert.equal(summary.length, 1)
    const segments = tab.byAttr(H.segment, undefined, tab.byAttr(H.statusBar, undefined, summary))
    assert.deepEqual(segments.map((node) => [node.props[H.segment], Number(node.props[H.count])]), counts, 'stacked segment counts')
    for (const [index, [status, count]] of counts.entries()) {
      const width = segments[index].props.style?.width
      const percent = UI.percent * count / openTotal
      assert.ok(width?.endsWith('%') && Math.abs(parseFloat(width) - percent) <= Q.widthSumTolerance,
        UI.label[status] + ' width from open tasks only: expected ' + percent + '%, got ' + width)
    }
    const legend = tab.byAttr(H.legend, undefined, summary)
    assert.deepEqual(legend.map((node) => [node.props[H.legend], compact(textOf(node))]),
      counts.map(([status, count]) => [status, compact(count + UI.label[status])]), 'open-only legend counts')
  })

  test('embedded ' + name + ': only open tasks count in the top bar, with closed history retained', async () => {
    const root = await embedBoard(tasks)
    assertEmbedHistory(root)

    const segments = root.querySelectorAll(UI.embedSegment)
    assert.deepEqual(segments.map((node) => [node.getAttribute(UI.embedStatus), embedText(node)]),
      counts.map(([status, count]) => [status, countLabel(status, count)]), 'stacked segment counts')
    // The standalone frame expresses the open-task shares as relative flex weights, not percentages.
    const weights = segments.map((node) => Number(node.style.flexGrow))
    const totalWeight = weights.reduce((sum, weight) => sum + weight, 0)
    assert.deepEqual(weights.map((weight) => weight / totalWeight), counts.map(([, count]) => count / openTotal), 'open-only flex proportions')
  })
}
