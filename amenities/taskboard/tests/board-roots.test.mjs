// Every conversation's task board is rooted at its own Project and drawn as a tree (owner decisions 2026-12-20/22),
// black box over the rendered Task board tab. Main: Default Project is the root node and every top-level Project is
// drawn beneath it, for display only. A Project session: the board of that Project with its sub-Projects beneath, no way
// above it, everything counted over its subtree, the owner's actions through the existing routes. EP / DT / BVA / ST.
import assert from 'node:assert/strict'
import { after } from 'node:test'
import { stopBrowser } from 'fishball-test-helpers/browser'
import { caseTest } from 'fishball-test-helpers/cases'
import { findAll } from 'fishball-test-helpers/react-shim'
import { BOUND, HOME, HOOK, Q, THEME, V3 } from './view/constants.mjs'
import { boardTab, inChromium, task } from './view/page.mjs'
import { TBUI } from './view/tbui-constants.mjs'
import { callShape, callsTo, installPageView, tbuiFrame, tbuiProject } from './view/tbui-page.mjs'
import { show, visibleText } from './view/tbui-readers.mjs'
import { actionIn, evidence, hasClass, rowOf, summary, tally, tileIds, zoneOf } from './view/board-readers.mjs'

const BRANCH = 'ul.fb-tb-branch'
const DEFAULT = tbuiProject(TBUI.defaultId, TBUI.defaultName, { isDefault: true })
const alpha = tbuiProject('p_roots_alpha', 'Alpha lab')
const kid = tbuiProject('p_roots_kid', 'Kid bench', { parent: alpha })
const grand = tbuiProject('p_roots_grand', 'Grand shelf', { parent: kid })
const sister = tbuiProject('p_roots_sister', 'Sister yard', { parent: alpha })
const beta = tbuiProject('p_roots_beta', 'Beta bench')
/** A Project whose stored parent is Default itself. */
const under = tbuiProject('p_roots_under', 'Under dock', { parent: DEFAULT })
const ALL = [DEFAULT, alpha, kid, grand, sister, beta, under]
const TASKS = [
  task(1, { project: DEFAULT, status: 'in_progress' }), task(2, { project: alpha, status: 'in_progress' }), task(3, { project: kid, status: 'in_progress' }),
  task(4, { project: grand, status: 'blocked' }), task(5, { project: beta, status: 'in_progress' }), task(6, { project: kid, status: 'done' }),
]

async function board(c, { sessionId, projects = ALL, tasks = TASKS } = {}) {
  const tab = await boardTab(c, { open: null, ...(sessionId ? { sessionId } : {}) })
  installPageView(tab)
  await tab.deliver(tbuiFrame(tasks, projects))
  return tab
}
/** The Projects zone's tree: {id: [ids in the list beside that tile in its item]}, the first level under ''. */
function treeOf(tab) {
  const tiles = (list) => [...list.children].map((item) => {
    const [tile, branch] = item.children
    return [String(tile.props[V3.hook.project]), branch ? tiles(branch) : []]
  })
  const [list] = findAll([zoneOf(tab, HOME.zone.projects)], (n) => n.tag === 'ul')
  return tiles(list)
}

after(stopBrowser)

caseTest('ROOTS-DT-01', 'main: Default is the root node', 'On main the Projects tree has one root node, Default Project, and every other top-level Project (stored parent null or Default) beneath it, each once; a deeper sub-Project is no node of its own', async (c) => {
  const tab = await board(c)
  const tree = treeOf(tab)
  assert.equal(tree.length, 1, 'one root: ' + show(tree))
  assert.equal(tree[0][0], DEFAULT.id)
  assert.deepEqual(tree[0][1].map(([id]) => id).sort(), [alpha.id, beta.id, under.id].sort())
  assert.ok(tree[0][1].every(([, below]) => below.length === 0), 'one level beneath the root')
  assert.equal(new Set(tileIds(tab)).size, tileIds(tab).length, 'no Project twice')
})

caseTest('ROOTS-BVA-01', 'no other Project / all completed', 'Default alone → the root node with nothing beneath it; every other top-level Project completed → still the root node, Show completed draws them beneath it; a completed Default is still drawn', async (c) => {
  const alone = await board(c, { projects: [DEFAULT], tasks: [] })
  assert.deepEqual(treeOf(alone), [[DEFAULT.id, []]])
  const done = await board(c, { projects: [DEFAULT, beta], tasks: [task(1, { project: beta, status: 'done' }), task(2, { project: DEFAULT, status: 'done' })] })
  assert.deepEqual(treeOf(done), [[DEFAULT.id, []]])
  await done.press(done.action(V3.action.toggleCompleted)[0], 'Show completed')
  assert.deepEqual(treeOf(done), [[DEFAULT.id, [[beta.id, []]]]])
})

caseTest('ROOTS-EP-01', 'display only', 'Drawing Default as the root sends no write, and Default\'s tile counts only what its stored subtree holds: not the tasks of a Project whose stored parent is null', async (c) => {
  const tab = await board(c)
  const [root] = tab.byAttr(V3.hook.project, DEFAULT.id)
  const counts = findAll([root], (n) => n.props?.[HOME.hook.count] === 'in_progress')
  assert.equal(visibleText(tab, counts[0]), '1', 'Default\'s own task only')
  assert.deepEqual(tab.fetches().filter((call) => call.method === 'POST'), [], 'no write')
})

caseTest('ROOTS-UI-01', 'the branch is drawn beneath', 'In Chromium, on main every top-level tile lies below Default\'s tile and starts to its right, within the pane; on Alpha\'s session each sub-Project row lies below the summary, indented the same way', async (c) => {
  const main = await board(c)
  const project = await board(c, { sessionId: alpha.projectSessionId })
  const boxes = (tab, name, above, below) => inChromium(tab, { theme: THEME.light, width: BOUND.tabPx, reducedMotion: true }, async (page) => {
    const file = evidence('board-roots-' + name + '.png')
    if (file) await page.screenshot(file)
    return { pane: await page.box('[' + HOOK.root + ']'), above: await page.box(above), below: await Promise.all(below.map((p) => page.box(BRANCH + ' button[' + V3.hook.project + '="' + p.id + '"]'))) }
  })
  for (const [name, seen] of [
    ['main', await boxes(main, 'main', 'button[' + V3.hook.project + '="' + DEFAULT.id + '"]', [alpha, beta, under])],
    ['project', await boxes(project, 'project', '[' + HOOK.summary + ']', [kid, sister])],
  ]) {
    for (const box of seen.below) {
      assert.ok(box, name + ': drawn in the branch')
      assert.ok(box.top >= seen.above.bottom, name + ': below its parent: ' + show([box, seen.above]))
      assert.ok(box.left > seen.above.left, name + ': indented')
      assert.ok(box.right <= seen.pane.right, name + ': within the pane')
    }
  }
})

/** Session → root, direct sub-Projects, the subtree's tasks, and names that must not appear. */
const PROJECT_TABS = [
  ['a top-level Project', alpha, [kid, sister], [2, 3, 4, 6], [DEFAULT, beta, under]],
  ['a child Project', kid, [grand], [3, 4, 6], [DEFAULT, alpha, sister, beta, under]],
  ['a leaf Project', grand, [], [4], [DEFAULT, alpha, kid, sister, beta, under]],
]
for (const [label, root, children, numbers, hidden] of PROJECT_TABS) {
  caseTest('ROOTS-DT-02', label, 'The tab on ' + root.name + '\'s Project session shows ' + root.name + ' with its direct sub-Projects beneath; its summary counts its subtree alone; no ancestor, sibling, Default or Home is named or linked, and there is no Back or breadcrumb', async (c) => {
    const tab = await board(c, { sessionId: root.projectSessionId })
    const branch = findAll(tab.tree(), (n) => n.tag === 'ul' && hasClass(n, BRANCH.split('.')[1]))
    const folders = [...findAll(branch, (n) => n.props?.[V3.hook.project] !== undefined && n.tag === 'button')].map((n) => n.props[V3.hook.project])
    assert.deepEqual(folders.toSorted(), children.map((p) => p.id).toSorted())
    const text = visibleText(tab)
    assert.ok(text.includes(root.name))
    // The direct parent alone is named, on the way back to its session (docs/design/taskboard-child-persistence).
    for (const p of hidden) assert.equal(text.includes(p.name), p.id === root.parent?.id, p.name)
    assert.ok(visibleText(tab, summary(tab)).includes(tally(TASKS.filter((_, at) => numbers.includes(at + 1)))), visibleText(tab, summary(tab)))
    assert.deepEqual([tab.action('back').length, tab.byAttr(V3.hook.breadcrumb).length, zoneOf(tab, HOME.zone.projects)], [0, 0, undefined])
  })
}

caseTest('ROOTS-EP-02', 'owner actions inside a Project root', 'On Alpha\'s Project session the owner drops a direct task through the existing owner drop route with the task\'s id and version', async (c) => {
  const tab = await board(c, { sessionId: alpha.projectSessionId })
  await tab.press(actionIn(rowOf(tab, 2), Q.action.drop)[0], 'Drop')
  const from = tab.fetches().length
  await tab.press(actionIn(rowOf(tab, 2), Q.action.confirmDrop)[0], 'Confirm')
  const [call] = callsTo(tab, Q.route.drop, from)
  assert.deepEqual(callShape(call), { method: 'POST', path: Q.route.drop, body: { taskId: TASKS[1].id, expectedVersion: TASKS[1].version } })
})
