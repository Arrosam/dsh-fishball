// Home's "Show completed (N)" (docs/design/taskboard-v3/README.md, Scope; dsh-fishball/docs/plugins/fishball-taskboard.md,
// Projects as tiles), written from the approved rule alone, black-box over the rendered Task board tab: Home lists root
// Projects; a root is behind the toggle iff its whole subtree has a task and all of them are done or dropped, whatever its
// Project sessions' start state; archived Projects and their descendants count for nothing. EP / BVA / DT / ST.
// Owner decided 2026-12-23: a completed root whose only remaining descendants are task-less child Projects is folded (HCS-DT-06).
import assert from 'node:assert/strict'
import { caseTest } from 'fishball-test-helpers/cases'
import { findAll, textOf } from 'fishball-test-helpers/react-shim'
import { HOME, Q, V3 } from './view/constants.mjs'
import { boardTab, task } from './view/page.mjs'
import { TBUI } from './view/tbui-constants.mjs'
import { patchedFrame, tbuiFrame, tbuiProject } from './view/tbui-page.mjs'
import { archivedDisclosure, norm, show, truthy, visibleText } from './view/tbui-readers.mjs'
import { tileIds, tilesOf } from './view/board-readers.mjs'

const [DONE, DROPPED] = V3.closed
const [OPEN] = Q.open
const REVIEW = 'awaiting_review'
const START = Object.freeze({ active: 'active', starting: 'starting', failed: 'start-failed' })
/** BVA on where the open task is: one, two, three and four levels under the root. */
const DEPTHS = Object.freeze([1, 2, 3, 4])

// ------------------------------------------------------------------------------- the fixture (test data)
const DEFAULT = tbuiProject(TBUI.defaultId, TBUI.defaultName, { isDefault: true })
const CHAIN_NAMES = Object.freeze(['Harbour', 'Quay', 'Jetty', 'Mooring', 'Buoy'])
/** A root and one Project per level under it; `of(level)` answers more options of that level's Project. */
const chainOf = (levels, of = () => ({}), top = tbuiProject('p_hcs_0', CHAIN_NAMES[0], of(0))) => CHAIN_NAMES.slice(1, levels + 1)
  .reduce((chain, name, i) => [...chain, tbuiProject('p_hcs_' + (i + 1), name, { parent: chain.at(-1), ...of(i + 1) })], [top])
/** Roots beside the tested one: one with an open task, two completed. */
const busy = tbuiProject('p_hcs_busy', 'Busy pier')
const past = tbuiProject('p_hcs_past', 'Past pier')
const older = tbuiProject('p_hcs_older', 'Older pier')
const BUSY = Object.freeze([busy, [OPEN]])
const PAST = Object.freeze([past, [DONE]])
const OLDER = Object.freeze([older, [DROPPED]])
const review = (n) => ({ id: 'r_fbtest_hcs_' + n, whatToReview: 'fbtest review', howToVerify: 'fbtest verify', createdAt: 1 })
/** A board frame from rows [Project, its direct tasks' statuses]; Default is empty unless it has a row. */
function frameOf(rows, revision = 1) {
  const tasks = rows.flatMap(([project, statuses]) => statuses.map((status) => ({ project, status })))
    .map(({ project, status }, i) => task(i + 1, { project, status, ...(status === REVIEW ? { review: review(i + 1) } : {}) }))
  const projects = rows.map(([project]) => project)
  return tbuiFrame(tasks, projects.includes(DEFAULT) ? projects : [DEFAULT, ...projects], { revision })
}
/** `chain` with every level holding one closed task (done and dropped in turn), except `over`'s levels. */
const closedChain = (chain, over = {}) => chain.map((project, level) => [project, over[level] ?? [V3.closed[level % V3.closed.length]]])

// ------------------------------------------------------------------------------- readers and steps
async function home(c, rows) {
  const tab = await boardTab(c, { open: null })
  await tab.deliver(frameOf(rows))
  return tab
}
const toggles = (tab) => tab.action(V3.action.toggleCompleted)
const tileOf = (tab, p) => tilesOf(tab).find((n) => n.props[V3.hook.project] === p.id)
const marked = (tab, p) => { const v = tileOf(tab, p)?.props[HOME.hook.completed]; return v !== undefined && v !== false }
/** The open counts a tile shows, by status. */
const countsOn = (tab, p) => Object.fromEntries(findAll([tileOf(tab, p)], (n) => n.props?.[HOME.hook.count] !== undefined).map((n) => [n.props[HOME.hook.count], Number(norm(textOf(n)).match(/\d+/)?.[0])]))
/** The toggle: its label and pressed state, none when no root is completed. */
function assertToggle(tab, n, label, shown = false) {
  assert.deepEqual(toggles(tab).map((b) => [norm(textOf(b)), truthy(b.props[V3.hook.pressed])]), n === 0 ? [] : [[V3.copy.toggle(shown, n), shown]], label + ': ' + n + ' completed root(s) behind the toggle')
}
/** `p` is an open tile, drawn without any press; `n` other roots are behind the toggle. */
function assertVisible(tab, p, label, n = 0) {
  assert.ok(tileOf(tab, p), label + ': the ' + p.name + ' tile is drawn; tiles: ' + show(tileIds(tab)))
  assert.ok(!marked(tab, p), label + ': not marked completed')
  assertToggle(tab, n, label)
}
/** `p` is behind the toggle, one of `n`. */
function assertFolded(tab, p, label, n = 1) {
  assert.equal(tileOf(tab, p), undefined, label + ': no ' + p.name + ' tile; tiles: ' + show(tileIds(tab)))
  assertToggle(tab, n, label)
}
/** Press the toggle: `p`'s completed tile shows; press again: it is hidden. */
async function assertRevealed(tab, p, label, n = 1) {
  assertFolded(tab, p, label, n)
  await tab.press(toggles(tab)[0], 'Show completed')
  assert.ok(tileOf(tab, p) && marked(tab, p), label + ': the completed tile is drawn once pressed; tiles: ' + show(tileIds(tab)))
  assertToggle(tab, n, label + ', pressed', true)
  await tab.press(toggles(tab)[0], 'Hide completed')
  assertFolded(tab, p, label + ', pressed again', n)
}

export function registerHomeCompletedSubtree() {
  // ================================================================ an open task somewhere under a completed root
  for (const depth of DEPTHS) {
    for (const status of Q.open) {
      caseTest('HCS-DT-01', status + ' ' + depth + ' level(s) down', 'BVA/DT (one ' + status + ' task ' + depth + ' level(s) under a root whose own tasks are all done or dropped, as are those of the levels between): the root\'s tile is drawn without a press and not as completed, names its child and shows ' + status + ' 1 and no other count; no toggle', async (c) => {
        const chain = chainOf(depth)
        const tab = await home(c, closedChain(chain, { 0: [DONE, DROPPED], [depth]: [status] }))
        const [root, child] = chain
        assertVisible(tab, root, 'open ' + depth + ' down')
        assert.ok(visibleText(tab, tileOf(tab, root)).includes(child.name), 'the tile names ' + child.name + ': ' + show(visibleText(tab, tileOf(tab, root))))
        assert.deepEqual(countsOn(tab, root), { [status]: 1 }, 'the tile\'s open count')
      })
    }
  }

  // ================================================================ live: the last open task closes, then reopens
  for (const depth of [0, DEPTHS[0], DEPTHS.at(-1)]) {
    for (const closed of V3.closed) {
      for (const [others, n] of [[[BUSY], 0], [[BUSY, PAST], 1]]) {
        caseTest('HCS-ST-01', 'depth ' + depth + ', ' + closed + ', N ' + n + ' → ' + (n + 1), 'ST (the last open task, ' + depth + ' level(s) down, goes ' + OPEN + ' → ' + closed + ' → ' + OPEN + ' in live updates, ' + n + ' other completed root(s)): the root is drawn, folds as N goes ' + n + ' → ' + (n + 1) + ', and is back without a press as N returns to ' + n + '; the other open root\'s tile stays as it was', async (c) => {
          const chain = chainOf(depth)
          const rows = (status) => [...closedChain(chain, { [depth]: [status] }), ...others]
          const tab = await home(c, rows(OPEN))
          const beside = visibleText(tab, tileOf(tab, busy))
          assertVisible(tab, chain[0], 'open', n)
          await tab.deliver(frameOf(rows(closed), 2))
          assertFolded(tab, chain[0], 'closed', n + 1)
          assert.equal(visibleText(tab, tileOf(tab, busy)), beside, 'the other root while folded')
          await tab.deliver(frameOf(rows(OPEN), 3))
          assertVisible(tab, chain[0], 'reopened', n)
          assert.equal(visibleText(tab, tileOf(tab, busy)), beside, 'the other root after the reopen')
        })
      }
    }
  }
  caseTest('HCS-ST-02', 'completed roots shown meanwhile', 'ST (Show completed pressed): the last open deep task closes: its root stays drawn, now as completed, and the label counts it; pressing hides both completed roots; the reopened one is back without a press', async (c) => {
    const chain = chainOf(DEPTHS[1])
    const rows = (status) => [...closedChain(chain, { [DEPTHS[1]]: [status] }), PAST]
    const tab = await home(c, rows(OPEN))
    await tab.press(toggles(tab)[0], 'Show completed')
    assertToggle(tab, 1, 'one shown', true)
    await tab.deliver(frameOf(rows(DONE), 2))
    assertToggle(tab, 2, 'two shown', true)
    assert.deepEqual([chain[0], past].map((p) => marked(tab, p)), [true, true], 'both drawn as completed')
    await tab.press(toggles(tab)[0], 'Hide completed')
    for (const p of [chain[0], past]) assertFolded(tab, p, 'pressed again', 2)
    await tab.deliver(frameOf(rows(OPEN), 3))
    assertVisible(tab, chain[0], 'reopened', 1)
  })

  // ================================================================ every task of the subtree closed
  const chain3 = chainOf(DEPTHS[2])
  const ALL_CLOSED = [
    ['one done task, no child', chain3.slice(0, 1), { 0: [DONE] }],
    ['one dropped task, no child', chain3.slice(0, 1), { 0: [DROPPED] }],
    ['all done on four levels', chain3, { 0: [DONE], 1: [DONE], 2: [DONE], 3: [DONE] }],
    ['all dropped on four levels', chain3, { 0: [DROPPED], 1: [DROPPED], 2: [DROPPED], 3: [DROPPED] }],
    ['done and dropped mixed on four levels', chain3, { 0: [DROPPED, DONE], 1: [DONE], 2: [DROPPED], 3: [DONE, DROPPED, DONE] }],
    ['the closed tasks only in the child', chain3.slice(0, 2), { 0: [], 1: [DONE, DROPPED] }],
  ]
  for (const [label, chain, over] of ALL_CLOSED) {
    caseTest('HCS-EP-01', label, 'EP/ST (' + label + '): the root is behind "' + V3.copy.toggle(false, 1) + '" (N counts the root, not its folders or tasks); pressing draws it as completed under "' + V3.copy.toggle(true, 1) + '", pressing again hides it', async (c) => {
      const tab = await home(c, [...closedChain(chain, over), BUSY])
      await assertRevealed(tab, chain[0], label)
    })
  }
  caseTest('HCS-BVA-01', 'three completed roots', 'BVA (N 3, one of them completed on four levels): one press shows all three beside the open root and the empty Default, the next hides all three', async (c) => {
    const tab = await home(c, [...closedChain(chain3), PAST, OLDER, BUSY])
    const completed = [chain3[0], past, older]
    for (const p of completed) await assertRevealed(tab, p, p.name, completed.length)
    assert.deepEqual(tileIds(tab).toSorted(), [DEFAULT.id, busy.id].toSorted(), 'the open root and Default stay')
  })

  // ================================================================ the Default Project as a root
  const defaultChain = chainOf(DEPTHS[1], undefined, DEFAULT)
  const DEFAULT_ROWS = [
    ['own tasks closed, open one level down', closedChain(defaultChain.slice(0, 2), { 1: [OPEN] }), true],
    ['own tasks closed, open two levels down', closedChain(defaultChain, { 2: [OPEN] }), true],
    ['no own task, open one level down', [[DEFAULT, []], [defaultChain[1], [OPEN]]], true],
    ['no task, no child', [[DEFAULT, []]], true],
    ['no task anywhere under it', defaultChain.map((p) => [p, []]), true],
    ['own tasks closed, no child', [[DEFAULT, [DONE, DROPPED]]], false],
    ['everything closed on three levels', closedChain(defaultChain), false],
  ]
  for (const [label, rows, visible] of DEFAULT_ROWS) {
    caseTest('HCS-DT-02', label, 'DT (Default Project, ' + label + '): its tile is ' + (visible ? 'drawn without a press' : 'behind the toggle, like any root'), async (c) => {
      const tab = await home(c, [...rows, BUSY])
      if (visible) assertVisible(tab, DEFAULT, label)
      // Default is the tree's root node (owner, 2026-12-20/22): always drawn, marked completed, never behind the toggle.
      else { assert.ok(tileOf(tab, DEFAULT) && marked(tab, DEFAULT), label + ': drawn as completed'); assertToggle(tab, rows.length > 1 ? 1 : 0, label) }
    })
  }
  caseTest('HCS-ST-03', 'Default live', 'ST (Default Project, the last open task two levels down closes and reopens in live updates): Default folds, then is back without a press', async (c) => {
    const rows = (status) => [...closedChain(defaultChain, { 2: [status] }), BUSY]
    const tab = await home(c, rows(OPEN))
    assertVisible(tab, DEFAULT, 'open')
    await tab.deliver(frameOf(rows(DROPPED), 2))
    assert.ok(tileOf(tab, DEFAULT) && marked(tab, DEFAULT), 'closed: drawn as completed'); assertToggle(tab, 1, 'closed')
    await tab.deliver(frameOf(rows(OPEN), 3))
    assertVisible(tab, DEFAULT, 'reopened')
  })

  // ================================================================ no task at all
  for (const levels of [0, ...DEPTHS.slice(0, 3)]) {
    caseTest('HCS-BVA-02', levels + ' level(s) of children', 'BVA (0 tasks in the whole tree, ' + levels + ' level(s) of children): the root stays drawn, no toggle', async (c) => {
      const chain = chainOf(levels)
      const tab = await home(c, chain.map((p) => [p, []]))
      assertVisible(tab, chain[0], 'empty tree')
    })
  }

  // ================================================================ archived Projects count for nothing
  const archivedAt = (at) => chainOf(DEPTHS[1], (level) => ({ archived: level === at }))
  const ARCHIVED = [
    ['an archived child has the only open task', archivedAt(1).slice(0, 2), { 1: [OPEN] }, false],
    ['a child of an archived child has the only open task', archivedAt(1), { 2: [OPEN] }, false],
    ['an archived grandchild has the only open task', archivedAt(2), { 2: [OPEN] }, false],
    ['the root has no task, its archived child closed ones', archivedAt(1).slice(0, 2), { 0: [] }, true],
    ['the root has no task, its archived child an open one', archivedAt(1).slice(0, 2), { 0: [], 1: [OPEN] }, true],
    ['the root has an open task, its archived child closed ones', archivedAt(1).slice(0, 2), { 0: [DONE, OPEN] }, true],
  ]
  for (const [label, chain, over, visible] of ARCHIVED) {
    caseTest('HCS-DT-03', label, 'DT (' + label + '): the root is ' + (visible ? 'drawn without a press' : 'behind the toggle'), async (c) => {
      const tab = await home(c, [...closedChain(chain, over), BUSY])
      if (visible) assertVisible(tab, chain[0], label)
      else await assertRevealed(tab, chain[0], label)
    })
  }
  caseTest('HCS-EP-02', 'archived child on an open root', 'EP: an open root with an archived child holding open tasks: the tile\'s counts leave those out and the tile does not name the child', async (c) => {
    const chain = archivedAt(1).slice(0, 2)
    const tab = await home(c, closedChain(chain, { 0: [OPEN], 1: [OPEN, Q.open[1]] }))
    assertVisible(tab, chain[0], 'open root')
    assert.deepEqual(countsOn(tab, chain[0]), { [OPEN]: 1 }, 'only the root\'s own open task')
    assert.ok(!visibleText(tab, tileOf(tab, chain[0])).includes(chain[1].name), 'the archived child is not named')
  })
  for (const [label, status] of [['closed tasks', DONE], ['an open task', OPEN]]) {
    caseTest('HCS-EP-03', 'archived root with ' + label, 'EP (an archived root with ' + label + ' beside one completed root): it is no tile, not even with the completed ones shown; it is listed under "' + TBUI.archivedDisclosure(1) + '"; the toggle counts only the other root', async (c) => {
      const [root, child] = chainOf(1, (level) => ({ archived: level === 0 }))
      const tab = await home(c, [[root, [status]], [child, [status]], PAST, BUSY])
      await assertRevealed(tab, past, 'beside an archived root')
      await tab.press(toggles(tab)[0], 'Show completed')
      assert.equal(tileOf(tab, root), undefined, 'the archived root is no tile')
      assert.equal(norm(textOf(archivedDisclosure(tab))), TBUI.archivedDisclosure(1), 'listed as archived')
    })
  }
  caseTest('HCS-ST-04', 'the child is archived, then unarchived', 'ST (a completed root whose child has the only open task; live updates): the child archived: the root folds; unarchived: the root is back without a press', async (c) => {
    const chain = chainOf(1)
    const tab = await home(c, [...closedChain(chain, { 1: [OPEN] }), BUSY])
    assertVisible(tab, chain[0], 'child not archived')
    await tab.deliver(patchedFrame(tab, chain[1].id, { archived: true }))
    assertFolded(tab, chain[0], 'child archived')
    await tab.deliver(patchedFrame(tab, chain[1].id, { archived: false }))
    assertVisible(tab, chain[0], 'child unarchived')
  })

  // ================================================================ a Project session's start state plays no part
  for (const level of [0, 1]) {
    for (const state of [START.failed, START.starting, START.active]) {
      for (const open of [true, false]) {
        const who = level === 0 ? 'the root' : 'its child'
        caseTest('HCS-DT-04', who + ' ' + state + ', ' + (open ? 'open' : 'all closed'), 'DT (' + who + ' is ' + state + '; the child\'s task is ' + (open ? 'open' : 'closed') + ', the root\'s are closed): the root is ' + (open ? 'drawn without a press, naming the child' : 'behind the toggle'), async (c) => {
          const chain = chainOf(1, (at) => (at === level ? { status: state } : {}))
          const tab = await home(c, [...closedChain(chain, open ? { 1: [OPEN] } : {}), BUSY])
          if (!open) { await assertRevealed(tab, chain[0], state); return }
          assertVisible(tab, chain[0], state)
          assert.ok(visibleText(tab, tileOf(tab, chain[0])).includes(chain[1].name), 'the child is named')
        })
      }
    }
  }

  // ================================================================ a completed root whose child Projects have no task
  // Owner 2026-12-23: when a root's tasks are all done or dropped and the only Projects left under it are child Projects
  // with no task at all, the root is folded like any completed root; one open or completed descendant task keeps the
  // rule for a non-empty subtree in force, so such a root is drawn as before.
  const EMPTY_CHILDREN = [
    ['parent done, child empty', DEPTHS[0], { 0: [DONE], 1: [] }, false],
    ['parent dropped, child and grandchild empty', DEPTHS[1], { 0: [DROPPED], 1: [], 2: [] }, false],
    ['parent done, child empty, grandchild done', DEPTHS[1], { 0: [DONE], 1: [], 2: [DONE] }, false],
    ['parent done, child empty, grandchild open', DEPTHS[1], { 0: [DONE], 1: [], 2: [OPEN] }, true],
    ['parent without a task, child empty', DEPTHS[0], { 0: [], 1: [] }, true],
  ]
  for (const [label, levels, over, visible] of EMPTY_CHILDREN) {
    caseTest('HCS-DT-06', label, 'DT (' + label + '): the root is ' + (visible ? 'drawn without a press' : 'behind the toggle'), async (c) => {
      const chain = chainOf(levels)
      const tab = await home(c, [...closedChain(chain, over), BUSY])
      if (visible) assertVisible(tab, chain[0], label)
      else await assertRevealed(tab, chain[0], label)
    })
  }

  // ================================================================ branches and other roots
  for (const [label, statuses, visible] of [['an open sibling branch', [DONE, OPEN], true], ['a completed sibling branch', [DONE, DROPPED], false]]) {
    caseTest('HCS-DT-05', label, 'DT (' + label + ' beside a completed branch of two levels): the root is ' + (visible ? 'drawn without a press, naming the open branch' : 'behind the toggle'), async (c) => {
      const chain = chainOf(DEPTHS[1])
      const branch = tbuiProject('p_hcs_branch', 'Branch dock', { parent: chain[0] })
      const tab = await home(c, [...closedChain(chain), [branch, statuses], BUSY])
      if (!visible) { await assertRevealed(tab, chain[0], label); return }
      assertVisible(tab, chain[0], label)
      assert.ok(visibleText(tab, tileOf(tab, chain[0])).includes(branch.name), 'the open branch is named')
      assert.deepEqual(countsOn(tab, chain[0]), { [OPEN]: 1 }, 'its open count')
    })
  }
  caseTest('HCS-EP-04', 'roots are judged apart', 'EP (a root open three levels down, a completed root, an open root, an empty root): only the completed one is behind the toggle', async (c) => {
    const empty = tbuiProject('p_hcs_empty', 'Empty pier')
    const tab = await home(c, [...closedChain(chain3, { 3: [OPEN] }), PAST, BUSY, [empty, []]])
    for (const p of [chain3[0], busy, empty, DEFAULT]) assertVisible(tab, p, p.name, 1)
    await assertRevealed(tab, past, past.name)
  })
}

registerHomeCompletedSubtree()
