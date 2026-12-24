// Every conversation's task board is rooted at its own Project (owner decision 2026-12-20) and lists no Projects: the
// sidebar's list is the only one (owner, 2026-12-24). Black box over the rendered Task board tab. Main: Home. A Project
// session: the board of that Project, no way above it, everything counted over its subtree, the owner's actions through
// the existing routes. Any other session: a note. EP / DT / ST.
import assert from 'node:assert/strict'
import { caseTest } from 'fishball-test-helpers/cases'
import { findAll, textOf } from 'fishball-test-helpers/react-shim'
import { FIXTURE, HOME, HOOK, Q, V3 } from './view/constants.mjs'
import { boardTab, mountHeader, task } from './view/page.mjs'
import { TBUI } from './view/tbui-constants.mjs'
import { callShape, callsTo, installPageView, tbuiFrame, tbuiProject } from './view/tbui-page.mjs'
import { norm, visibleText } from './view/tbui-readers.mjs'
import { actionIn, onHome, openCounts, pulseCounts, rowOf, summary, tally } from './view/board-readers.mjs'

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

async function board(c, { sessionId, projects = ALL, tasks = TASKS, extra } = {}) {
  const tab = await boardTab(c, { open: null, ...(sessionId ? { sessionId } : {}) })
  installPageView(tab)
  await tab.deliver(tbuiFrame(tasks, projects, extra))
  return tab
}
const BACK = /\bback\b/i
const MEMOS = [{ id: 'm_roots', text: 'fbtest roots memo', createdAt: 1, updatedAt: 1 }]
const heading = (tab) => norm(textOf(findAll(tab.tree(), (n) => n.tag === 'h2')[0] ?? { children: [] }))
/** The board names a Project only on a task's Project path. */
const namesNone = (tab, projects, label) => { for (const p of projects) assert.ok(!visibleText(tab).includes(p.name), label + ': ' + p.name + ' is not listed') }

caseTest('ROOTS-EP-03', 'Home lists no Projects', 'Home with a Project tree, one of it completed and one archived, and no open task: no Project is named and no control but the numerals, corner tools and next steps is there; the numerals and the memos are; with open tasks the numerals count them all and the zones are Running, Blocked and Memos', async (c) => {
  const shelf = tbuiProject('p_roots_shelf', 'Shelf dock', { archived: true })
  const idle = await board(c, { projects: [...ALL, shelf], tasks: [TASKS[5]], extra: { memos: MEMOS } })
  assert.ok(onHome(idle), 'Home')
  namesNone(idle, [alpha, kid, grand, sister, beta, under, shelf], 'no open task')
  assert.ok(visibleText(idle).includes(MEMOS[0].text), 'the memo')
  const busy = await board(c, { extra: { memos: MEMOS } })
  assert.deepEqual(pulseCounts(busy), openCounts(TASKS), 'the numerals')
  assert.ok(!busy.byAttr(HOME.hook.zone).some((n) => n.props[HOME.hook.zone] === 'projects'), 'no Projects zone')
  namesNone(busy, [sister, under], 'with open tasks')
})

/** Session → root, the subtree's tasks. */
const PROJECT_TABS = [
  ['a top-level Project', alpha, [2, 3, 4, 6]],
  ['a child Project', kid, [3, 4, 6]],
  ['a leaf Project', grand, [4]],
]
for (const [label, root, numbers] of PROJECT_TABS) {
  caseTest('ROOTS-DT-02', label, 'The tab on ' + root.name + '\'s Project session shows ' + root.name + ' and its direct tasks; its summary counts its subtree alone; no other Project, its sub-Projects included, is named; there is no Back and no breadcrumb', async (c) => {
    const tab = await board(c, { sessionId: root.projectSessionId })
    assert.equal(heading(tab), root.name)
    namesNone(tab, ALL.filter((p) => p !== root), root.name + '\'s board')
    assert.deepEqual(tab.byAttr(Q.hook.task).map((n) => n.props[Q.hook.task]), TASKS.filter((t) => t.project_id === root.id && t.status !== 'done').map((t) => t.id), 'its open direct tasks')
    assert.ok(visibleText(tab, summary(tab)).includes(tally(TASKS.filter((_, at) => numbers.includes(at + 1)))), visibleText(tab, summary(tab)))
    assert.ok(!tab.buttons().some((n) => BACK.test([n.props[HOOK.ariaLabel], n.props[HOOK.action], textOf(n)].join(' '))), 'no Back')
    assert.equal(tab.byAttr(V3.hook.breadcrumb).length, 0, 'no breadcrumb')
  })
}

const FOREIGN = 'data-fishball-foreign'
const starting = tbuiProject('p_roots_starting', 'Starting bay', { status: 'starting' })
const failed = tbuiProject('p_roots_failed', 'Failed bay', { status: 'start-failed' })
const CLAIMED = 'session-fbtest-roots-default-claim'
const SESSIONS = [
  ['main', FIXTURE.manager, DEFAULT.name], ['an active Project\'s session', alpha.projectSessionId, alpha.name],
  ['a starting Project\'s session', starting.projectSessionId, starting.name], ['a start-failed Project\'s session', failed.projectSessionId, failed.name],
  ['some other session', FIXTURE.otherSession, null], ['a session Default claims', CLAIMED, null],
]
for (const [label, sessionId, root] of SESSIONS) {
  caseTest('ROOTS-DT-03', label, 'The Task board tab and the header checklist entry on ' + label + ': ' + (root ? 'the board headed ' + root + ' and one header button' : 'the foreign note, no controls and no header button'), async (c) => {
    const tab = await board(c, { sessionId, projects: [{ ...DEFAULT, projectSessionId: CLAIMED }, alpha, starting, failed] })
    const header = mountHeader(tab, sessionId)
    await tab.settle()
    if (root) assert.equal(heading(tab), root)
    else assert.deepEqual([tab.byAttr(FOREIGN).length, tab.byAttr(HOOK.action).length], [1, 0], 'the note alone')
    assert.equal(findAll(header.nodes(), (n) => n.tag === HOOK.button).length, root ? 1 : 0, 'header button')
  })
}

caseTest('ROOTS-ST-01', 'one tab, session after session', 'main left at a Project\'s page → Alpha\'s session → main → another session: each board starts at its own root, the last is the foreign note', async (c) => {
  const tab = await board(c)
  await tab.openProject(under.id)
  assert.equal(heading(tab), under.name)
  await tab.remount(alpha.projectSessionId)
  assert.equal(heading(tab), alpha.name)
  await tab.remount(FIXTURE.manager)
  assert.ok(onHome(tab), 'Home')
  await tab.remount(FIXTURE.otherSession)
  assert.equal(tab.byAttr(FOREIGN).length, 1)
})

caseTest('ROOTS-EP-02', 'owner actions inside a Project root', 'On Alpha\'s Project session the owner drops a direct task through the existing owner drop route with the task\'s id and version', async (c) => {
  const tab = await board(c, { sessionId: alpha.projectSessionId })
  await tab.press(actionIn(rowOf(tab, 2), Q.action.drop)[0], 'Drop')
  const from = tab.fetches().length
  await tab.press(actionIn(rowOf(tab, 2), Q.action.confirmDrop)[0], 'Confirm')
  const [call] = callsTo(tab, Q.route.drop, from)
  assert.deepEqual(callShape(call), { method: 'POST', path: Q.route.drop, body: { taskId: TASKS[1].id, expectedVersion: TASKS[1].version } })
})
