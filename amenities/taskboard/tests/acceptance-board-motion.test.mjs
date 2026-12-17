// U10: real manager tab and stream. The scripted DOM exposes marks, not CSS playback or pixel anchoring.
import assert from 'node:assert/strict'
import { test } from 'node:test'
import { AP, BAR, DISCLOSE, FIXTURE, HARNESS, HOOK, MOTION, Q, V3, V4, ZONE } from './view/constants.mjs'
import { actionIn, attrOn, id, openCompleted, quoteOf, reducedMotion, rowOf, sectionToggle, segments, soon } from './view/board-readers.mjs'
import { board, boardTab, project, task } from './view/page.mjs'

const A = 1, B = 2, C = 3
const SCROLL = Object.freeze({ scrollTop: 240, clientHeight: HARNESS.viewportHeight, scrollHeight: HARNESS.viewportHeight * HARNESS.contentScreens })
const OTHER = project('p_u10_other', 'Second project')
const FRAME = Object.freeze({ initial: 1, status: 2, moved: 3 })
const ACTIVE = 'in_progress', BLOCKED = 'blocked', DROPPED = 'dropped'
const frame = (revision, tasks) => ({ ...board(tasks, [OTHER]), revision })
const exits = (tab) => tab.world.dom.body.getElementsByClassName(MOTION.cls.exit)
const root = (tab) => tab.elementOf(tab.byAttr(HOOK.root)[0])

// Read actual membership through the disclosure's controlled region, independently of the summary counts.
function assertOpenGroups(tab, groups) {
  const expected = Object.entries(groups)
  assert.deepEqual(tab.byAttr(V3.hook.section).map((node) => node.props[V3.hook.section]), Object.keys(groups))
  assert.deepEqual(segments(tab).map(({ props }) => [props[BAR.hook.segment], Number(props[BAR.hook.count])]),
    expected.map(([status, tasks]) => [status, tasks.length]), 'current project counts')
  for (const [status, tasks] of expected) {
    const region = sectionToggle(tab, status).props[DISCLOSE.hook.controls]
    const rows = tab.byAttr(Q.hook.task, undefined, tab.byAttr(DISCLOSE.hook.id, region))
    assert.deepEqual(rows.map((row) => row.props[Q.hook.task]).sort(), tasks.map(id).sort(), status)
    for (const row of rows) {
      assert.equal(row.props[Q.hook.status], status)
      const [drop] = actionIn(row, Q.action.drop)
      assert.ok(drop && !drop.props.disabled, 'one usable Drop per open task')
    }
  }
  const count = Object.values(groups).flat().length
  assert.equal(tab.byAttr(Q.hook.task).length, count, 'no duplicate task outside its section')
  assert.equal(tab.action(Q.action.drop).length, count, 'no extra Drop')
  assert.equal(tab.action(AP.action).length + tab.action(Q.action.reopen).length, 0)
}

function assertQuiet(tab) {
  assert.equal(exits(tab).length, 0, 'no task exit layer')
  for (const row of tab.byAttr(Q.hook.task)) {
    const { classList } = tab.elementOf(row)
    assert.ok(!classList.contains(MOTION.cls.recolor) && !classList.contains(MOTION.cls.enter),
      'no fresh status or entrance on ' + row.props[Q.hook.task])
  }
}

for (const reduced of [false, true]) {
  test('U10: shift, move out, repeat, switch and remount — ' + (reduced ? 'reduced' : 'normal'), async (t) => {
    const tab = await boardTab(t, { dom: true, media: reduced ? reducedMotion : undefined })
    const blocked = task(A, { status: BLOCKED, version: 2 })
    const moved = task(B, { project: OTHER, version: 2 })
    const latest = frame(FRAME.moved, [blocked, moved, task(C)])
    const remaining = { [ACTIVE]: [C], [BLOCKED]: [A] }
    await tab.deliver(frame(FRAME.initial, [task(A), task(B), task(C)]))
    assertOpenGroups(tab, { [ACTIVE]: [A, B, C] })
    assertQuiet(tab)

    const viewport = Object.assign(root(tab), SCROLL)
    const neighbor = tab.elementOf(quoteOf(tab, C))
    neighbor.focus()
    const stable = () => {
      assert.ok(tab.activeElement() === neighbor && tab.elementOf(quoteOf(tab, C)) === neighbor, 'C retains focus')
      assert.ok(root(tab) === viewport && viewport.scrollTop === SCROLL.scrollTop, 'same scroll container and offset')
    }
    await tab.deliver(frame(FRAME.status, [blocked, task(B), task(C)]))
    assertOpenGroups(tab, { [ACTIVE]: [B, C], [BLOCKED]: [A] })
    assert.equal(exits(tab).length, 0, 'regrouping A is not removal')
    assert.ok(!tab.elementOf(rowOf(tab, A)).classList.contains(MOTION.cls.enter), 'A is not a new card')
    const updating = tab.byAttr(Q.hook.task).filter((row) => tab.elementOf(row).classList.contains(MOTION.cls.recolor))
    assert.ok(updating.length <= 1 && updating.every((row) => row.props[Q.hook.task] === id(A)), 'only A changed status')
    stable()
    if (reduced) assertQuiet(tab)

    await tab.deliver(latest)
    assertOpenGroups(tab, remaining)
    assert.equal(tab.byAttr(Q.hook.quote, id(B)).length, 0, 'B cannot be quoted even during exit')
    stable()
    if (reduced) assertQuiet(tab)
    // The scripted page has no layout engine. Check any emitted visual copy without manufacturing one.
    const layers = exits(tab)
    assert.ok(layers.length <= 1, 'at most one exit for B')
    for (const layer of layers) {
      assert.ok(layer.hasAttribute(ZONE.hook.inert) && attrOn(layer.getAttribute(ZONE.hook.hidden)))
    }
    assert.ok(await soon(tab, () => !exits(tab).length && !tab.elementOf(rowOf(tab, A)).classList.contains(MOTION.cls.recolor)), 'effects settle')
    stable()
    assert.equal(tab.text().includes(moved.title), false, 'no leftover B')

    await tab.deliver(structuredClone(latest))
    assertOpenGroups(tab, remaining)
    assertQuiet(tab)
    stable()
    const visit = async (projectId, groups) => {
      await tab.openProject(projectId)
      assertOpenGroups(tab, groups)
      assertQuiet(tab)
    }
    await visit(OTHER.id, { [ACTIVE]: [B] })
    await visit(V3.defaultId, remaining)
    await tab.unmount()
    tab.answer(Q.route.board, () => ({ status: HARNESS.ok, json: { ...latest, managerSessionId: FIXTURE.manager } }))
    await tab.remount()
    await visit(V3.defaultId, remaining)
  })
}

test('U10: last active task changes group, then closes into an expanded section without an exit', async (t) => {
  const tab = await boardTab(t, { dom: true })
  const closed = task(B, { status: DROPPED })
  await tab.deliver(frame(FRAME.initial, [task(A), closed]))
  await openCompleted(tab)
  await tab.deliver(frame(FRAME.status, [task(A, { status: BLOCKED, version: 2 }), closed]))
  assert.equal(sectionToggle(tab, ACTIVE), undefined)
  assert.equal(rowOf(tab, A).props[Q.hook.status], BLOCKED)
  assert.equal(exits(tab).length, 0)
  await tab.deliver(frame(FRAME.moved, [task(A, { status: DROPPED, version: 3 }), closed]))
  assert.equal(sectionToggle(tab, BLOCKED), undefined)
  assert.equal(exits(tab).length, 0, 'condensing is not removal')
  assert.equal(tab.byAttr(Q.hook.task, id(A)).length, 1)
  const row = rowOf(tab, A)
  assert.ok(attrOn(row.props[V4.hook.condensed]))
  assert.equal(row.props[Q.hook.status], DROPPED)
  assert.equal(tab.action(Q.action.drop).length, 0)
  assert.equal(actionIn(row, Q.action.reopen).length, 1)
})
