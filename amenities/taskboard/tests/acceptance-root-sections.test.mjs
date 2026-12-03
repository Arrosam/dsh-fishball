// Selective Task Board v2: section membership follows the root's own status.
// This mounts the native client export in a scripted DSH page; no live browser or private client calls.
import assert from 'node:assert/strict'
import { test } from 'node:test'
import { textOf } from 'fishball-test-helpers/react-shim'
import { FIXTURE, Q } from './view/constants.mjs'
import { board, boardTab, task } from './view/page.mjs'

const STATUS = Q.hook.status
const SECTION = 'data-fishball-status-section'
const TOGGLE = 'data-fishball-section-toggle'
const ORDER = ['in_progress', 'blocked', 'awaiting_review', 'watching', 'todo', 'done', 'dropped']
const LABEL = { ...Q.label, done: 'Done', dropped: 'Dropped' }
const TREE = Object.freeze({ root: 1, child: 2, grandchild: 3, other: 4 })
const taskRow = (tab, n) => tab.byAttr(Q.hook.task, FIXTURE.id(n))

function section(tab, status, count) {
  const label = LABEL[status]
  const group = tab.byAttr(SECTION, status)
  assert.equal(group.length, 1, 'one section for ' + label)
  const matches = tab.buttons(group).filter((button) =>
    [button.props['aria-label'], textOf(button)].some((text) => text?.replace(/\s+/g, '').trim() === (label + '(' + count + ')').replace(/\s+/g, '')))
  assert.equal(matches.length, 1, 'one root-count disclosure for ' + label + ' (' + count + ')')
  assert.ok(['true', 'false'].includes(String(matches[0].props[Q.hook.expanded])), label + ' has a disclosure state')
  return matches[0]
}

function assertRow(tab, n, status, parent) {
  const rows = taskRow(tab, n)
  assert.equal(rows.length, 1, 'each visible task renders once: ' + n)
  const [row] = rows
  const nested = tab.byAttr(Q.hook.task, undefined, row.children)
  const own = tab.byAttr(STATUS, status, [row]).some((chip) =>
    !nested.some((child) => tab.byAttr(STATUS, status, [child]).includes(chip)))
  assert.ok(own, 'the task shows its own status: ' + n + ' / ' + status)
  if (parent !== undefined) assert.ok(tab.byAttr(Q.hook.task, FIXTURE.id(n), taskRow(tab, parent)).includes(row), 'child stays below its real parent')
}

test('TBPICK-TREE-DT: closed root with open descendants belongs only to its own section', async (t) => {
  const { root, child, grandchild, other } = TREE
  for (const [rootStatus, otherStatus] of [['done', 'dropped'], ['dropped', 'done']]) {
    await t.test(rootStatus, async (c) => {
      const tab = await boardTab(c)
      await tab.deliver(board([task(root, { status: rootStatus }), task(child, { parent: root, status: 'blocked' }),
        task(grandchild, { parent: child, status: 'todo' }), task(other, { status: otherStatus })]))
      assert.equal(String(section(tab, rootStatus, 1).props[Q.hook.expanded]), 'true', 'open descendants keep the closed root visible')
      assert.equal(String(section(tab, otherStatus, 1).props[Q.hook.expanded]), 'false', 'closed-only section defaults to folded')
      assertRow(tab, root, rootStatus)
      assertRow(tab, child, 'blocked', root)
      assertRow(tab, grandchild, 'todo', child)
      for (const status of ['blocked', 'todo']) {
        const region = tab.byAttr(SECTION, status)
        assert.equal(tab.byAttr(Q.hook.task, undefined, region).length, 0, 'descendant-only section never duplicates nested work')
      }
      await tab.press(section(tab, rootStatus, 1))
      assert.equal(taskRow(tab, root).length + taskRow(tab, child).length + taskRow(tab, grandchild).length, 0,
        'folding a root section folds its whole subtree, not just equal-status cards')
      await tab.press(section(tab, otherStatus, 1))
      assertRow(tab, other, otherStatus)
    })
  }
})

test('TBPICK-TREE-ST: changing a child status neither moves nor hides its parent', async (t) => {
  const { root, child, other } = TREE
  const tab = await boardTab(t)
  const frame = (status, revision) => ({ ...board([task(root, { status: 'in_progress' }),
    task(child, { parent: root, status }), task(other, { status: 'blocked' })]), revision })
  for (const [index, status] of ['blocked', 'awaiting_review', 'done'].entries()) {
    await tab.deliver(frame(status, index + 1))
    assert.equal(String(section(tab, 'in_progress', 1).props[Q.hook.expanded]), 'true')
    section(tab, 'blocked', 1) // Even when the child is blocked, the count is one root.
    assertRow(tab, root, 'in_progress')
    assertRow(tab, child, status, root)
    assertRow(tab, other, 'blocked')
  }
  await tab.press(section(tab, 'blocked', 1))
  assert.equal(taskRow(tab, other).length, 0)
  assertRow(tab, root, 'in_progress')
  assertRow(tab, child, 'done', root)
})

test('TBPICK-TREE-ORDER: status order and shared section/bar disclosures', async (t) => {
  const tab = await boardTab(t)
  const tasks = ORDER.map((status, index) => task(index + 1, { status })).reverse()
  await tab.deliver(board(tasks))
  assert.deepEqual(tab.byAttr(SECTION).map((node) => node.props[SECTION]), ORDER)
  const segments = () => tab.byAttr(Q.hook.segment)
  assert.deepEqual(segments().map((node) => node.props[Q.hook.segment]), ORDER.slice(0, -2), 'done and dropped are excluded from the stacked bar')
  for (const status of ORDER.slice(-2)) assert.equal(String(tab.byAttr(TOGGLE, status)[0]?.props[Q.hook.expanded]), 'false')
  const status = 'watching'
  const segment = () => tab.byAttr(Q.hook.segment, status)[0]
  const disclosure = () => tab.byAttr(TOGGLE, status)[0]
  assert.ok(disclosure()?.props['aria-controls'])
  assert.equal(segment()?.props['aria-controls'], disclosure().props['aria-controls'])
  await tab.press(segment(), 'Watching stacked bar')
  assert.equal(String(disclosure().props[Q.hook.expanded]), 'false')
  assert.equal(taskRow(tab, ORDER.indexOf(status) + 1).length, 0)
  await tab.press(disclosure(), 'Watching section disclosure')
  assert.equal(String(segment().props[Q.hook.expanded]), 'true')
  assertRow(tab, ORDER.indexOf(status) + 1, status)
})
