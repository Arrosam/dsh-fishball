/**
 * Sidebar Project tree: structure, lines and indent, branch-time sort, auto / manual folding, keyboard and the hold
 * rule (the owner-approved requirements 1, 2, 4, 5, keyboard and hold, relayed by the lead on 2026-12-21; design
 * note docs/design/sidebar-project-tree-v2). Black-box rows written from the requirements and the DOM contract alone
 * (fishball-page/client.js is not read), over the live page of ./support/tree-page.mjs: fishball-page's real client
 * in LITE's Chromium on DSH's real sidebar frame, with scripted sessions list, Session status table and taskboard
 * frames. Expected orders and levels are derived here from the requirement's rules, never from the page.
 *
 * Techniques:
 * - EP: structure (levels, roots under Home and under p_default, main outside the tree, names / titles), lines;
 * - decision tables: which records get a row and where (archived, below an archived parent, without a session, starting /
 *   start-failed, p_default); the activity of a hidden child -> auto expanded / collapsed; Enter / Space by row kind;
 * - BVA: the indent step by deepest visible level 1, 4 | 5 | 6 | 7 | 8 | 9, 10; the 24-hour activity window
 *   (23.9 h / 24.1 h); a 9-level chain and a 120-character name;
 * - state transitions: live sort (lift within parents), no reorder on click / open / icon / rename / running,
 *   manual folding until the active state flips, reload forgets, opening inside folded branches; keyboard
 *   focus moves; the hold (pointer inside, keyboard inside, focus entered under the pointer) and release.
 */
import assert from 'node:assert/strict'
import { after } from 'node:test'
import { caseTest } from 'fishball-test-helpers/cases'
import { stopFrameEnvironment } from './package/narrow-frame.mjs'
import { SEED } from './project-icon/constants.mjs'
import { STATUS, TREE, ago, chain, channels, defaultProject, forest, node, pid, rowLabel, sid, treePage } from './support/tree-page.mjs'

after(stopFrameEnvironment)

const K = TREE.kind
const show = (v) => JSON.stringify(v)
/** The requirement's indent step (px) by the deepest visible level (1 = first level). */
const STEP = Object.freeze([[1, 12], [4, 12], [5, 9], [6, 7], [7, 6], [8, 5], [9, 4], [10, 4]])
/** Geometry tolerance (px, sub-pixel layout) and the neutral-gray limit (largest RGB channel spread). */
const PX = Object.freeze({ epsilon: 1, lineEpsilon: 2.5, graySpread: 12 })
/** Hours that are inside / outside the 24-hour activity window, and clearly old. */
const HOURS = Object.freeze({ inside: 23.9, outside: 24.1, old: 72 })
const LONG_NAME = 'A very long Project name that never fits in the sidebar row however wide the sidebar happens to be today'

/** A ready tree page, or a skipped case without Chromium. */
async function page(c, projects, options) {
  const p = await treePage(c, projects, options)
  if (!p) c.skip('no Chromium on this machine')
  return p
}
const byKey = (rows) => Object.fromEntries(rows.map((r) => [r.key, r]))
const visible = async (p) => byKey(await p.rows())
/** The visible Project rows' keys (pid) in order. */
const keys = (...names) => names.map(pid)
async function noErrors(p) { assert.deepEqual(await p.errors(), [], 'page errors') }

// ------------------------------------------------------------------------------------------------ 1. structure
caseTest('TREE-STRUCT-EP-01', 'levels', 'rows nest by parent_project_id in place at every depth: preorder rows with aria-level (1 = first level) and data-fishball-session-level (0-based); Home roots and p_default children are both first level; p_default has no row; main is a button (data-fishball-nav=fishball) before and outside ul[role=tree]; project rows are li[role=treeitem] inside it; name is the bare name, the accessible name the full project_path and the time shown (changed for the status lights, 2026-12-23: aria-label, no title; the time by the code review)', async (c) => {
  const ps = [defaultProject(), ...forest([
    node('a', { name: 'Alpha' }, [node('a1', { name: 'Alpha one' }, [node('a11', { name: 'Alpha deep' })]), node('a2', { name: 'Alpha two' })]),
    node('h', { name: 'Home child' }),
    node('d', { name: 'Under default', parent_project_id: TREE.defaultProject }),
  ])]
  const p = await page(c, ps, { activity: { [sid('a11')]: ago(1), [sid('a2')]: ago(2), [sid('h')]: ago(3), [sid('d')]: ago(4) } })
  if (!p) return
  const d = await p.describe()
  assert.equal(d.treeClass, true, 'ul[role=tree].fishball-sessions-list drawn')
  const [main, ...rest] = d.rows
  assert.equal(main.kind, K.main, 'main is the first row')
  assert.equal(main.tag, 'button')
  assert.equal(main.nav, 'fishball')
  assert.equal(main.inTree, false, 'main is outside the tree')
  assert.deepEqual(rest.map((r) => r.key), keys('a', 'a1', 'a11', 'a2', 'h', 'd'), 'preorder, branch-time order')
  const levels = { a: 1, a1: 2, a11: 3, a2: 2, h: 1, d: 1 }
  for (const r of rest) {
    const k = r.key.slice(TREE.idPrefix.length)
    const record = ps.find((x) => x.id === r.key)
    assert.equal(r.tag, 'li', k + ' tag')
    assert.equal(r.role, 'treeitem', k + ' role')
    assert.equal(r.inTree, true, k + ' inside the tree')
    assert.equal(r.level, String(levels[k]), k + ' aria-level')
    assert.equal(r.depth, String(levels[k] - 1), k + ' data-fishball-session-level')
    assert.equal(r.name, record.name, k + ' shows the bare name')
    assert.equal(r.label, rowLabel(record.project_path, { time: r.time?.text }), k + ' aria-label is the full path and the time')
    assert.equal(r.title, null, k + ' carries no title')
    assert.equal(r.kind, K.project, k + ' kind')
    assert.equal(r.session, record.projectSessionId, k + ' session')
  }
  assert.equal(d.rows.some((r) => r.key === TREE.defaultProject), false, 'p_default has no row')
  assert.equal(byKey(rest)[pid('a')].expanded, 'true')
  assert.equal(byKey(rest)[pid('a1')].expanded, 'true')
  for (const leaf of ['a11', 'a2', 'h', 'd']) assert.equal(byKey(rest)[pid(leaf)].expanded, null, leaf + ' has no aria-expanded')
  for (const r of rest) assert.ok(!/[/…›]/.test(r.name), 'no breadcrumb or ellipsis in ' + show(r.name))
  await noErrors(p)
})

/** Asks of the board service to open these Projects' pages on main. */
const pagesOf = (...names) => names.map((k) => ({ sessionId: TREE.main, projectId: pid(k) }))

caseTest('TREE-ELIG-DT-01', 'decision table', 'every Project that is not archived has a row of kind project (changed by the owner, 2026-12-24): one below an archived parent hangs from its nearest non-archived ancestor, else the first level; one without its own session (null / blank id, any status but active / starting / start-failed), with children or none, is an ordinary row without data-fishball-session, state, light or time; starting / start-failed rows keep their state and word; none is aria-disabled; an archived one and p_default have no row', async (c) => {
  const ps = [defaultProject(), ...forest([
    node('arch', { archived: true }, [node('archkid')]),
    node('live', {}, [node('livearch', { archived: true }, [node('deeparch', { archived: true }, [node('orphan')])]), node('livekid')]),
    node('none', { projectSessionId: null }, [node('nonekid')]),
    node('blank', { projectSessionId: '   ' }),
    node('stopped', { projectSessionStatus: 'stopped' }),
    node('start', { projectSessionStatus: TREE.projectStatus.starting }),
    node('fail', { projectSessionStatus: TREE.projectStatus.failed }),
  ])]
  const p = await page(c, ps, { activity: { [sid('livekid')]: ago(1), [sid('orphan')]: ago(2), [sid('nonekid')]: ago(3) } })
  if (!p) return
  const [, ...shown] = await p.rows()
  const levels = [['live', 1], ['livekid', 2], ['orphan', 2], ['none', 1], ['nonekid', 2], ['archkid', 1], ['blank', 1], ['stopped', 1], ['start', 1], ['fail', 1]]
  assert.deepEqual(shown.map((r) => [r.key, r.level]), levels.map(([k, level]) => [pid(k), String(level)]))
  for (const r of shown) assert.deepEqual([r.kind, r.ariaDisabled], [K.project, null], r.key)
  const rows = byKey(shown)
  for (const k of ['blank', 'stopped']) {
    const r = rows[pid(k)]
    assert.deepEqual([r.session, r.state, r.signal, r.time, r.expanded, r.text], [null, null, null, null, null, 'Project ' + k], k)
  }
  assert.deepEqual([rows[pid('none')].session, rows[pid('none')].state, rows[pid('none')].time?.kind], [null, null, TREE.inherited], 'none: only its child\'s time')
  for (const [k, state, word] of [['start', 'starting', TREE.copy.en.starting], ['fail', 'start-failed', TREE.copy.en.failed]]) {
    const r = rows[pid(k)]
    assert.equal(r.state, state, k + ' state')
    assert.ok(r.text.includes(word), k + ' word: ' + show(r.text))
  }
  await noErrors(p)
})

caseTest('TREE-PAGE-UC-01', 'a parent without a session', 'pressing the row of a Project that never had a session opens its page (the board service, once, on main) and shows main, without folding its children; only its triangle, Left and Right fold and unfold it, opening nothing', async (c) => {
  const p = await page(c, forest([node('g', { projectSessionId: null }, [node('g1')])]), { activity: { [sid('g1')]: ago(1) } })
  if (!p) return
  await p.click(pid('g1'))
  assert.equal(await p.current(), sid('g1'), 'precondition: its child is shown')
  const expanded = async (value, what) => assert.deepEqual([(await p.row(pid('g'))).expanded, Boolean(await p.row(pid('g1')))], [String(value), value], what)
  await p.click(pid('g'), 'twistie')
  await expanded(false, 'folded by the triangle')
  await p.focus(pid('g'))
  await p.key('right')
  await expanded(true, 'unfolded by Right')
  await p.key('left')
  await expanded(false, 'folded by Left')
  await p.click(pid('g'), 'twistie')
  assert.deepEqual([await p.boardOpens(), await p.current()], [[], sid('g1')], 'folding opened something')
  await p.click(pid('g'))
  await expanded(true, 'pressing the row leaves it unfolded')
  assert.deepEqual(await p.boardOpens(), pagesOf('g'))
  assert.equal(await p.current(), TREE.main)
  await noErrors(p)
})

caseTest('TREE-TWISTIE-UC-01', 'triangle vs row', 'clicking the triangle of a project row with children only folds / unfolds it (twistie closed / open, aria-expanded false / true), never opens; clicking the row opens its session and marks it aria-current', async (c) => {
  const p = await page(c, forest([node('a', {}, [node('a1')])]), { activity: { [sid('a1')]: ago(1) } })
  if (!p) return
  let a = await p.row(pid('a'))
  assert.equal(a.twistie, TREE.twistie.open)
  await p.click(pid('a'), 'twistie')
  a = await p.row(pid('a'))
  assert.equal(a.twistie, TREE.twistie.closed, 'triangle closed')
  assert.equal(a.expanded, 'false')
  assert.equal(await p.row(pid('a1')), undefined, 'child hidden')
  assert.ok(!(await p.opens()).includes(sid('a')), 'the triangle opened the session')
  await p.click(pid('a'), 'twistie')
  assert.equal((await p.row(pid('a'))).expanded, 'true', 'unfolded')
  assert.equal(await p.current(), TREE.main)
  const leaf = await p.row(pid('a1'))
  assert.equal(leaf.twistie, TREE.twistie.none, 'a leaf triangle is none')
  await p.click(pid('a'))
  assert.equal(await p.current(), sid('a'), 'the row opened its session')
  assert.equal((await p.row(pid('a'))).current, 'true')
  assert.equal((await p.row(pid('a'))).expanded, 'true', 'opening did not fold')
})

caseTest('TREE-NAME-BVA-01', 'long name, 9 levels', 'a 120-character name is the whole name in the DOM, cut by CSS only (no ellipsis character; text-overflow / overflow clips it); a 9-level chain is drawn in place in the same list (no drill-in), every level a treeitem with its own aria-level', async (c) => {
  const deep = chain('n', 9, {})
  const ps = forest([node('long', { name: LONG_NAME }), deep])
  const p = await page(c, ps, { activity: { [sid('long')]: ago(1), [sid('n9')]: ago(2) } })
  if (!p) return
  const rows = await visible(p)
  const long = rows[pid('long')]
  assert.equal(long.name, LONG_NAME, 'the full name is kept')
  assert.equal(long.label, rowLabel(LONG_NAME, { time: long.time?.text }), 'the full name is in the accessible name (changed for the status lights, 2026-12-23: no title)')
  assert.ok(!long.name.includes('…'), 'no ellipsis character')
  assert.ok(long.nameCut.scroll > long.nameCut.client && long.nameCut.overflow !== 'visible', 'the name is clipped by CSS: ' + show(long.nameCut))
  for (let level = 1; level <= 9; level += 1) {
    const r = rows[pid('n' + level)]
    assert.ok(r, 'level ' + level + ' drawn in place')
    assert.equal(r.level, String(level), 'level ' + level + ' aria-level')
  }
  assert.deepEqual((await p.order()).filter((k) => k.startsWith(pid('n'))), Array.from({ length: 9 }, (_x, i) => pid('n' + (i + 1))), 'one list, preorder')
})

// ------------------------------------------------------------------------------------------------ 2. lines and indent
for (const [deepest, step] of STEP) {
  caseTest('TREE-STEP-BVA-01', 'deepest ' + deepest, 'deepest visible level ' + deepest + ' -> data-fishball-tree-step=' + step + ' on the tree, and each level is indented by exactly ' + step + 'px (triangle x of child - parent), for every row of the tree', async (c) => {
    const p = await page(c, forest([chain('s', deepest, {}), node('x')]), { activity: { [sid('s' + deepest)]: ago(1), [sid('x')]: ago(2) } })
    if (!p) return
    const d = await p.describe()
    assert.equal(d.step, String(step), 'step attribute')
    const names = Array.from({ length: deepest }, (_x, i) => pid('s' + (i + 1)))
    const g = await p.call('geometry', [...names, pid('x')])
    for (let i = 1; i < names.length; i += 1) {
      const shift = g[names[i]].twistie.x - g[names[i - 1]].twistie.x
      assert.ok(Math.abs(shift - step) <= PX.epsilon, 'level ' + (i + 1) + ' indent ' + shift + ', expected ' + step)
    }
    assert.ok(Math.abs(g[pid('x')].twistie.x - g[names[0]].twistie.x) <= PX.epsilon, 'first-level rows share one x')
  })
}

caseTest('TREE-STEP-ST-01', 'collapse / expand', 'a 6-level tree (step 7): folding level 5 makes 5 the deepest visible level -> the whole tree steps 9px at once; unfolding it -> 7px again', async (c) => {
  const p = await page(c, forest([chain('s', 6, {})]), { activity: { [sid('s6')]: ago(1) } })
  if (!p) return
  const names = Array.from({ length: 6 }, (_x, i) => pid('s' + (i + 1)))
  const indents = async (n) => { const g = await p.call('geometry', names.slice(0, n)); return names.slice(1, n).map((k, i) => g[k].twistie.x - g[names[i]].twistie.x) }
  assert.equal((await p.describe()).step, '7')
  await p.click(pid('s5'), 'twistie')
  assert.equal(await p.row(pid('s6')), undefined, 'level 6 hidden')
  assert.equal((await p.describe()).step, '9', 'step after folding level 5')
  for (const shift of await indents(5)) assert.ok(Math.abs(shift - 9) <= PX.epsilon, 'indent ' + shift + ' after folding')
  await p.click(pid('s5'), 'twistie')
  assert.equal((await p.describe()).step, '7', 'step after unfolding')
  for (const shift of await indents(6)) assert.ok(Math.abs(shift - 7) <= PX.epsilon, 'indent ' + shift + ' after unfolding')
})

caseTest('TREE-LINE-EP-01', 'hanging lines', 'every project row holds aria-hidden span[data-fishball-tree-lines]; each child hangs from its parent: one of its line / hook parts stands at the parent triangle centre x; every line part at every level has the same neutral gray border colour, never a project colour or the theme', async (c) => {
  const ps = forest([
    node('m', { iconColor: 'mint' }, [node('m1', { iconColor: 'violet' }, [node('m11', { iconColor: 'amber' })]), node('m2')]),
    node('v', { iconColor: 'violet' }, [node('v1', { iconColor: 'blue' })]),
  ])
  const p = await page(c, ps, { activity: { [sid('m11')]: ago(1), [sid('m2')]: ago(2), [sid('v1')]: ago(3) } })
  if (!p) return
  const parentOf = { m1: 'm', m11: 'm1', m2: 'm', v1: 'v' }
  const all = ['m', 'm1', 'm11', 'm2', 'v', 'v1'].map(pid)
  const g = await p.call('geometry', all)
  const colours = []
  for (const k of all) {
    assert.ok(g[k].lines, k + ' has span[data-fishball-tree-lines]')
    assert.equal(g[k].lines.hidden, 'true', k + ' lines are aria-hidden')
    for (const part of g[k].lines.parts) colours.push(...part.colors)
  }
  for (const [child, parent] of Object.entries(parentOf)) {
    const t = g[pid(parent)].twistie
    const centre = t.x + t.w / 2
    const parts = g[pid(child)].lines.parts
    assert.ok(parts.length > 0, child + ' draws a line part')
    assert.ok(parts.some((part) => Math.abs(part.rect.x + 0.5 - centre) <= PX.lineEpsilon), child + ' hangs from ' + parent + ' triangle centre ' + centre + ': ' + show(parts.map((x) => x.rect)))
  }
  assert.ok(colours.length > 0, 'line parts paint a border')
  assert.equal(new Set(colours).size, 1, 'one line colour at every level: ' + show([...new Set(colours)]))
  const rgb = channels(colours[0])
  assert.ok(rgb && Math.max(...rgb.slice(0, 3)) - Math.min(...rgb.slice(0, 3)) <= PX.graySpread, 'neutral gray: ' + colours[0])
  const accents = [...Object.values(SEED), TREE.defaultTheme]
  for (const accent of accents) {
    const resolved = await p.call('colour', accent)
    assert.notEqual(channels(colours[0]).slice(0, 3).map(Math.round).join(), channels(resolved).slice(0, 3).map(Math.round).join(), 'the line uses ' + accent)
  }
})

// ------------------------------------------------------------------------------------------------ 4. sort
caseTest('SORT-DT-01', 'branch time', 'siblings sort by the newest fishballLastMessageAt of their whole branch: a deep hot grandchild lifts its root to the top; a child never leaves its parent (an older child stays under a newer root); equal times keep board order; no time sorts last in board order; p_default children sort with Home roots', async (c) => {
  const ps = [defaultProject(), ...forest([
    node('z'), node('y'), node('x', {}, [node('x2'), node('x1')]), node('w'), node('v'), node('q', {}, [node('q1', {}, [node('q11')])]),
    node('u', { parent_project_id: TREE.defaultProject }),
  ])]
  const activity = { [sid('x')]: ago(50), [sid('x1')]: ago(0.5), [sid('x2')]: ago(10), [sid('y')]: ago(2), [sid('v')]: ago(2), [sid('q11')]: ago(0.25), [sid('u')]: ago(1) }
  const p = await page(c, ps, { activity })
  if (!p) return
  assert.deepEqual(await p.order(), keys('q', 'q1', 'q11', 'x', 'x1', 'x2', 'u', 'y', 'v', 'z', 'w'))
})

caseTest('SORT-TIME-EP-01', 'branch time shown', 'an expanded row whose branch time comes from a visible descendant shows that time marked data-fishball-session-time=inherited (same text as the descendant); the descendant\u2019s own time is unmarked; a folded row shows its branch time unmarked', async (c) => {
  const ps = forest([node('a', {}, [node('a1')]), node('b', {}, [node('b1')])])
  const p = await page(c, ps, { activity: { [sid('a')]: ago(50), [sid('a1')]: ago(1), [sid('b')]: ago(60), [sid('b1')]: ago(2) } })
  if (!p) return
  let rows = await visible(p)
  assert.equal(rows[pid('a')].time?.kind, TREE.inherited, 'a shows a1\u2019s time')
  assert.equal(rows[pid('a')].time.text, rows[pid('a1')].time.text)
  assert.equal(rows[pid('a1')].time.kind, '', 'a1 shows its own time')
  const b1Time = rows[pid('b1')].time.text
  await p.click(pid('b'), 'twistie')
  rows = await visible(p)
  assert.equal(rows[pid('b')].expanded, 'false', 'precondition: b folded')
  assert.equal(rows[pid('b')].time?.text, b1Time, 'folded b shows its branch time')
  assert.notEqual(rows[pid('b')].time.kind, TREE.inherited, 'a folded row time is not marked inherited')
})

caseTest('SORT-ST-01', 'live lift', 'a new message lifts its branch within its own sibling list only: a child message moves its parent above its siblings (the child stays under it); a later root message moves that root to the top', async (c) => {
  const ps = forest([node('a'), node('b', {}, [node('b1'), node('b2')]), node('c')])
  const p = await page(c, ps, { activity: { [sid('a')]: ago(1), [sid('b')]: ago(5), [sid('b1')]: ago(6), [sid('b2')]: ago(5.5), [sid('c')]: ago(3) } })
  if (!p) return
  assert.deepEqual(await p.order(), keys('a', 'c', 'b', 'b2', 'b1'), 'initial')
  await p.activity({ [sid('b1')]: ago(0.1) })
  await p.settle()
  assert.deepEqual(await p.order(), keys('b', 'b1', 'b2', 'a', 'c'), 'b1 message lifts b1 in b and b to the top')
  await p.activity({ [sid('c')]: ago(0.05) })
  await p.settle()
  assert.deepEqual(await p.order(), keys('c', 'b', 'b1', 'b2', 'a'), 'c message lifts c')
})

caseTest('SORT-ST-02', 'no reorder', 'opening a row, returning to main, an icon change, a rename and a running-state change never reorder siblings', async (c) => {
  const ps = forest([node('a'), node('b'), node('c'), node('d', {}, [node('d1')])])
  const p = await page(c, ps, { activity: { [sid('a')]: ago(1), [sid('b')]: ago(2), [sid('c')]: ago(3), [sid('d')]: ago(4), [sid('d1')]: ago(4.5) } })
  if (!p) return
  const roots = async () => (await p.rows()).filter((r) => r.level === '1').map((r) => r.key)
  const expected = keys('a', 'b', 'c', 'd')
  assert.deepEqual(await roots(), expected, 'initial')
  await p.click(pid('c'))
  assert.equal(await p.current(), sid('c'), 'precondition: c opened')
  assert.deepEqual(await roots(), expected, 'after opening c')
  await p.click(TREE.kind.main)
  assert.deepEqual(await roots(), expected, 'after returning to main')
  const changed = ps.map((r) => (r.id === pid('d') ? { ...r, name: 'Aardvark renamed', project_path: 'Aardvark renamed' } : r.id === pid('b') ? { ...r, iconColor: 'violet', icon: 'rocket', iconRevision: 7 } : r))
  await p.deliver(changed)
  assert.deepEqual(await roots(), expected, 'after a rename and an icon change')
  await p.status({ [sid('c')]: STATUS.running, [sid('d')]: STATUS.running })
  assert.deepEqual(await roots(), expected, 'after running changes')
  await p.status({ [sid('c')]: null, [sid('d')]: null })
  assert.deepEqual(await roots(), expected, 'after running stops')
})

// ------------------------------------------------------------------------------------------------ 5. folding
/** Each parent's single child state -> whether the parent is auto-expanded. Parents themselves are old. */
const AUTO_ROWS = Object.freeze([
  Object.freeze({ key: 'idle', expanded: false, activity: () => ago(HOURS.old) }),
  Object.freeze({ key: 'notime', expanded: false }),
  Object.freeze({ key: 'run', expanded: true, status: STATUS.running }),
  Object.freeze({ key: 'approval', expanded: true, status: STATUS.waiting(TREE.pending.approval) }),
  Object.freeze({ key: 'question', expanded: true, status: STATUS.waiting(TREE.pending.question) }),
  Object.freeze({ key: 'otherwait', expanded: false, status: STATUS.waiting('permission') }),
  Object.freeze({ key: 'unread', expanded: true, status: STATUS.unread }),
  Object.freeze({ key: 'failed', expanded: true, status: STATUS.failed }),
  Object.freeze({ key: 'inside', expanded: true, activity: () => ago(HOURS.inside) }),
  Object.freeze({ key: 'outside', expanded: false, activity: () => ago(HOURS.outside) }),
])
caseTest('AUTO-DT-01', 'active child', 'a branch auto-expands when a descendant is active (running, waiting approval / plan-review / question, unread, failed-unread, a message within 24 h) and auto-collapses otherwise (idle, no time, a message older than 24 h, a pending interaction of another kind); a parent that is itself running with an idle child stays collapsed', async (c) => {
  const ps = forest([...AUTO_ROWS.map((r) => node(r.key, {}, [node(r.key + 'kid')])), node('ownrun', {}, [node('ownrunkid')])])
  const activity = { [sid('ownrun')]: ago(HOURS.old), [sid('ownrunkid')]: ago(HOURS.old) }
  const status = { [sid('ownrun')]: STATUS.running }
  for (const r of AUTO_ROWS) {
    activity[sid(r.key)] = ago(HOURS.old)
    if (r.activity) activity[sid(r.key + 'kid')] = r.activity()
    if (r.status) status[sid(r.key + 'kid')] = r.status
  }
  const p = await page(c, ps, { activity, status })
  if (!p) return
  const rows = await visible(p)
  const seen = [...AUTO_ROWS, { key: 'ownrun', expanded: false }].map((r) => [r.key, rows[pid(r.key)]?.expanded, Boolean(rows[pid(r.key + 'kid')])])
  assert.deepEqual(seen, [...AUTO_ROWS, { key: 'ownrun', expanded: false }].map((r) => [r.key, String(r.expanded), r.expanded]))
})

caseTest('AUTO-ST-01', 'manual expand until flip', 'an auto-collapsed branch expanded by hand stays expanded across other updates; when its subtree turns active (child runs) auto resumes (expanded); when it turns inactive again (child stops) auto collapses it', async (c) => {
  const ps = forest([node('p', {}, [node('k')]), node('o')])
  const p = await page(c, ps, { activity: { [sid('p')]: ago(HOURS.old), [sid('k')]: ago(HOURS.old), [sid('o')]: ago(1) } })
  if (!p) return
  const state = async () => (await p.row(pid('p'))).expanded
  assert.equal(await state(), 'false', 'auto-collapsed')
  await p.click(pid('p'), 'twistie')
  assert.equal(await state(), 'true', 'expanded by hand')
  await p.activity({ [sid('o')]: ago(0.5) })
  await p.deliver(ps)
  assert.equal(await state(), 'true', 'manual expand kept across other updates')
  await p.status({ [sid('k')]: STATUS.running })
  assert.equal(await state(), 'true', 'active: expanded')
  await p.status({ [sid('k')]: null })
  assert.equal(await state(), 'false', 'inactive again: auto collapsed (manual expand void after the flip)')
})

caseTest('AUTO-ST-02', 'manual collapse until flip', 'an auto-expanded branch (child running) collapsed by hand stays collapsed while the child keeps running; after the child stops (inactive) and runs again (active) auto expands it', async (c) => {
  const ps = forest([node('p', {}, [node('k')])])
  const p = await page(c, ps, { activity: { [sid('p')]: ago(HOURS.old), [sid('k')]: ago(HOURS.old) }, status: { [sid('k')]: STATUS.running } })
  if (!p) return
  const state = async () => (await p.row(pid('p'))).expanded
  assert.equal(await state(), 'true', 'auto-expanded')
  await p.click(pid('p'), 'twistie')
  assert.equal(await state(), 'false', 'collapsed by hand')
  await p.deliver(ps)
  await p.status({ [sid('k')]: STATUS.running, [sid('p')]: STATUS.idle })
  assert.equal(await state(), 'false', 'manual collapse kept while still active')
  await p.status({ [sid('k')]: null })
  assert.equal(await state(), 'false', 'inactive: collapsed')
  await p.status({ [sid('k')]: STATUS.running })
  assert.equal(await state(), 'true', 'active again: auto expanded')
})

caseTest('AUTO-ST-03', 'reload forgets', 'a manual expand is not persisted: a reload (a new page on the same origin, storage kept) with the same data shows the branch auto-collapsed again', async (c) => {
  const ps = forest([node('p', {}, [node('k')])])
  const activity = { [sid('p')]: ago(HOURS.old), [sid('k')]: ago(HOURS.old) }
  const first = await page(c, ps, { activity })
  if (!first) return
  await first.click(pid('p'), 'twistie')
  assert.equal((await first.row(pid('p'))).expanded, 'true', 'precondition: expanded by hand')
  const second = await page(c, ps, { activity, keepStorage: true })
  assert.equal((await second.row(pid('p'))).expanded, 'false', 'the reload kept the manual expand')
})

caseTest('AUTO-UC-01', 'open inside folded branches', 'opening (fishballPageView.openProjectSession) a Project session three levels down in auto-collapsed branches expands its ancestors and marks it aria-current; folding its root by hand then marks the root data-fishball-current-inside', async (c) => {
  const ps = forest([node('r', {}, [node('m', {}, [node('l', { name: 'Leaf' })])]), node('o')])
  const p = await page(c, ps, { activity: { [sid('r')]: ago(HOURS.old), [sid('m')]: ago(HOURS.old), [sid('l')]: ago(HOURS.old), [sid('o')]: ago(1) } })
  if (!p) return
  assert.equal((await p.row(pid('r'))).expanded, 'false', 'precondition: folded')
  await p.openProject({ projectId: pid('l'), sessionId: sid('l'), name: 'Leaf', icon: 'folder' })
  assert.equal(await p.current(), sid('l'), 'precondition: opened')
  let rows = await visible(p)
  assert.equal(rows[pid('r')].expanded, 'true', 'root expanded')
  assert.equal(rows[pid('m')].expanded, 'true', 'middle expanded')
  assert.equal(rows[pid('l')]?.current, 'true', 'the opened row is shown and current')
  await p.click(pid('r'), 'twistie')
  rows = await visible(p)
  assert.equal(rows[pid('r')].expanded, 'false', 'folded by hand')
  assert.equal(rows[pid('r')].currentInside, true, 'root marks the open session inside')
  assert.equal(rows[pid('o')].currentInside, false, 'another root does not')
})

caseTest('AUTO-ST-04', 'remount keeps a manual fold', 'a session opened inside folded branches, its root then folded by hand: remounting the sidebar list (wide -> rail -> wide; each mount reads the Projects snapshot as null before the list arrives) with the same session shown and no activity flip keeps the root folded and marking the open session inside', async (c) => {
  const ps = forest([node('r', {}, [node('m', {}, [node('l', { name: 'Leaf' })])]), node('o')])
  const p = await page(c, ps, { activity: { [sid('r')]: ago(HOURS.old), [sid('m')]: ago(HOURS.old), [sid('l')]: ago(HOURS.old), [sid('o')]: ago(1) } })
  if (!p) return
  await p.openProject({ projectId: pid('l'), sessionId: sid('l'), name: 'Leaf', icon: 'folder' })
  assert.equal((await p.row(pid('r'))).expanded, 'true', 'precondition: opening revealed the root')
  await p.click(pid('r'), 'twistie')
  assert.equal((await p.row(pid('r'))).expanded, 'false', 'precondition: folded by hand')
  await p.toggleSidebar()
  assert.equal((await p.call('panel')).view, TREE.view.rail, 'precondition: remounted as the rail')
  await p.toggleSidebar()
  assert.equal((await p.call('panel')).view, TREE.view.list, 'precondition: remounted as the wide list')
  assert.equal(await p.current(), sid('l'), 'precondition: the same session is still shown')
  const rows = await visible(p)
  assert.equal(rows[pid('r')].expanded, 'false', 'the remount reopened the manual fold')
  assert.equal(rows[pid('r')].currentInside, true, 'the folded root still marks the open session inside')
  assert.equal(rows[pid('l')], undefined, 'the shown session stays hidden under the fold')
  await noErrors(p)
})

// ------------------------------------------------------------------------------------------------ keyboard
/** a (expanded: a1, a2), c (leaf), b (collapsed: b1) in that order. */
const KEY_TREE = Object.freeze({
  projects: forest([node('a', {}, [node('a1'), node('a2')]), node('b', {}, [node('b1')]), node('c')]),
  activity: () => ({ [sid('a')]: ago(1), [sid('a1')]: ago(1.5), [sid('a2')]: ago(2), [sid('b')]: ago(HOURS.old), [sid('b1')]: ago(HOURS.old + 1), [sid('c')]: ago(3) }),
})
async function keyPage(c, extra = []) {
  return page(c, [...KEY_TREE.projects, ...extra], { activity: KEY_TREE.activity() })
}
async function roving(p) {
  const rows = (await p.rows()).filter((r) => r.role === 'treeitem')
  return { zero: rows.filter((r) => r.tabindex === '0').map((r) => r.key), others: rows.filter((r) => r.tabindex !== '0' && r.tabindex !== '-1').map((r) => r.key) }
}
caseTest('KEY-NAV-ST-01', 'up / down / home / end', 'role=tree keyboard: exactly one treeitem has tabindex 0 (the rest -1); Down walks a -> a1 -> a2 -> c -> b, Up walks back, Home goes to the first row and End to the last; the focused row holds tabindex 0', async (c) => {
  const p = await keyPage(c)
  if (!p) return
  assert.deepEqual(await p.order(), keys('a', 'a1', 'a2', 'c', 'b'), 'precondition order')
  assert.equal((await roving(p)).zero.length, 1, 'one row in the tab order: ' + show(await roving(p)))
  assert.ok(await p.focus(pid('a')), 'a takes focus')
  const walk = [['down', 'a1'], ['down', 'a2'], ['down', 'c'], ['down', 'b'], ['up', 'c'], ['up', 'a2'], ['home', 'a'], ['end', 'b']]
  for (const [key, target] of walk) {
    await p.key(key)
    assert.equal(await p.activeKey(), pid(target), key + ' -> ' + target)
    const r = await roving(p)
    assert.deepEqual(r, { zero: [pid(target)], others: [] }, 'roving tabindex after ' + key)
  }
})

caseTest('KEY-EXPAND-ST-01', 'right / left', 'Right on a collapsed row expands it (focus stays), Right again moves to its first child; Left on a child moves to its parent, Left on an expanded row collapses it, Left on a collapsed first-level row does nothing; Right on a leaf does nothing', async (c) => {
  const p = await keyPage(c)
  if (!p) return
  await p.focus(pid('b'))
  await p.key('right')
  assert.equal((await p.row(pid('b'))).expanded, 'true', 'Right expanded b')
  assert.equal(await p.activeKey(), pid('b'), 'focus stays on b')
  await p.key('right')
  assert.equal(await p.activeKey(), pid('b1'), 'Right moved to the first child')
  await p.key('left')
  assert.equal(await p.activeKey(), pid('b'), 'Left moved to the parent')
  await p.key('left')
  assert.equal((await p.row(pid('b'))).expanded, 'false', 'Left collapsed b')
  assert.equal(await p.activeKey(), pid('b'))
  await p.key('left')
  assert.equal(await p.activeKey(), pid('b'), 'Left on a collapsed first-level row stays')
  assert.equal((await p.row(pid('b'))).expanded, 'false')
  await p.focus(pid('c'))
  await p.key('right')
  assert.equal(await p.activeKey(), pid('c'), 'Right on a leaf stays')
  assert.equal((await p.row(pid('c'))).expanded, null)
  await p.focus(pid('a2'))
  await p.key('left')
  assert.equal(await p.activeKey(), pid('a'), 'Left on a2 moves to a')
})

caseTest('KEY-OPEN-DT-01', 'Enter / Space by session', 'Enter and Space open the session of a Project that has an active one, and the page of one without a session or still starting, as a press does', async (c) => {
  const extra = forest([node('g', { projectSessionId: null }, [node('g1')]), node('s', { projectSessionStatus: TREE.projectStatus.starting })])
  const p = await page(c, [...KEY_TREE.projects, ...extra], { activity: { ...KEY_TREE.activity(), [sid('g1')]: ago(4), [sid('s')]: ago(5) } })
  if (!p) return
  await p.focus(pid('c'))
  await p.key('enter')
  assert.equal(await p.current(), sid('c'), 'Enter opened c')
  await p.focus(pid('a2'))
  await p.key('space')
  assert.equal(await p.current(), sid('a2'), 'Space opened a2')
  assert.deepEqual(await p.boardOpens(), [])
  for (const [key, name] of [['g', 'enter'], ['s', 'space']]) {
    await p.focus(pid(key))
    await p.key(name)
  }
  assert.deepEqual(await p.boardOpens(), pagesOf('g', 's'))
  assert.equal(await p.current(), TREE.main)
})

// ------------------------------------------------------------------------------------------------ hold
/** a, b, c leaves (1h, 2h, 3h): a message on c would lift it to the top. */
async function holdPage(c) {
  return page(c, forest([node('a'), node('b'), node('c')]), { activity: { [sid('a')]: ago(1), [sid('b')]: ago(2), [sid('c')]: ago(3) } })
}
const ABC = keys('a', 'b', 'c')
const CAB = keys('c', 'a', 'b')

caseTest('HOLD-ST-01', 'pointer inside', 'while the pointer is inside the tree (pointerenter) a new message updates the row time but not its place; on pointerleave the order applies once', async (c) => {
  const p = await holdPage(c)
  if (!p) return
  const before = (await p.row(pid('c'))).time?.text
  await p.enter()
  await p.activity({ [sid('c')]: ago(0.01) })
  assert.deepEqual(await p.order(), ABC, 'reordered under the pointer')
  assert.notEqual((await p.row(pid('c'))).time?.text, before, 'the time did not update while held')
  await p.leave()
  await p.settle()
  assert.deepEqual(await p.order(), CAB, 'order after leaving')
})

caseTest('HOLD-ST-02', 'auto-expand and step held', 'while the pointer is inside, a hidden 5th-level session starting to run updates the folded row (held spinner) but neither auto-expands it nor changes the step; on leave the branch expands and the step becomes 9', async (c) => {
  const ps = forest([chain('k', 4, {}), chain('q', 5, {})])
  const activity = { [sid('k4')]: ago(1) }
  for (let i = 1; i <= 5; i += 1) activity[sid('q' + i)] = ago(HOURS.old + i)
  const p = await page(c, ps, { activity })
  if (!p) return
  assert.equal((await p.row(pid('q1'))).expanded, 'false', 'precondition: q folded')
  assert.equal((await p.describe()).step, '12', 'precondition: step 12')
  await p.enter()
  await p.status({ [sid('q5')]: STATUS.running })
  const q1 = await p.row(pid('q1'))
  assert.equal(q1.expanded, 'false', 'auto-expanded under the pointer')
  assert.equal((await p.describe()).step, '12', 'step changed under the pointer')
  assert.equal(q1.held?.running, true, 'the folded row did not show the hidden run while held')
  await p.leave()
  await p.settle()
  assert.equal((await p.row(pid('q1'))).expanded, 'true', 'expanded after leaving')
  assert.ok(await p.row(pid('q5')), 'q5 shown after leaving')
  assert.equal((await p.describe()).step, '9', 'step after leaving')
})

caseTest('HOLD-ST-03', 'keyboard inside', 'focus entering the tree while the pointer is outside holds the order; focus leaving the tree (to the main row) applies it', async (c) => {
  const p = await holdPage(c)
  if (!p) return
  assert.ok(await p.focus(pid('a')))
  await p.activity({ [sid('c')]: ago(0.01) })
  assert.deepEqual(await p.order(), ABC, 'reordered while focus is inside')
  assert.ok(await p.focusOutside(), 'precondition: focus left the tree')
  await p.settle()
  assert.deepEqual(await p.order(), CAB, 'order after focus left')
})

caseTest('HOLD-DT-01', 'keydown under the pointer', 'pointer inside, focus moved by a click (not keyboard inside), then a keydown inside (keyboard inside): after pointerleave the order is still held; it applies when focus leaves the tree', async (c) => {
  const p = await holdPage(c)
  if (!p) return
  await p.enter()
  await p.focus(pid('a'))
  await p.key('down')
  assert.equal(await p.activeKey(), pid('b'), 'precondition: keyboard moved focus')
  await p.activity({ [sid('c')]: ago(0.01) })
  await p.leave()
  assert.deepEqual(await p.order(), ABC, 'released while the keyboard is still inside')
  await p.focusOutside()
  await p.settle()
  assert.deepEqual(await p.order(), CAB, 'order after focus left')
})

caseTest('HOLD-DT-02', 'focus under the pointer', 'focus entering the tree while the pointer is inside is not keyboard inside: pointerleave applies the held order even though focus stays in the tree', async (c) => {
  const p = await holdPage(c)
  if (!p) return
  await p.enter()
  await p.focus(pid('a'))
  await p.activity({ [sid('c')]: ago(0.01) })
  assert.deepEqual(await p.order(), ABC, 'held under the pointer')
  await p.leave()
  await p.settle()
  assert.equal(await p.activeKey(), pid('a'), 'precondition: focus still in the tree')
  assert.deepEqual(await p.order(), CAB, 'the order did not apply when the pointer left')
})

caseTest('HOLD-ST-04', 'own toggle under the pointer', 'with the pointer inside, the user\u2019s own triangle click folds / unfolds at once; the step width (held) changes only after pointerleave; the manual fold stays after leaving', async (c) => {
  const p = await page(c, forest([chain('k', 5, {})]), { activity: { [sid('k5')]: ago(1) } })
  if (!p) return
  assert.equal((await p.describe()).step, '9', 'precondition: 5 levels')
  await p.enter()
  await p.click(pid('k4'), 'twistie')
  assert.equal((await p.row(pid('k4'))).expanded, 'false', 'the click folded at once')
  assert.equal(await p.row(pid('k5')), undefined, 'k5 hidden at once')
  assert.equal((await p.describe()).step, '9', 'the step changed under the pointer')
  await p.leave()
  await p.settle()
  assert.equal((await p.describe()).step, '12', 'step after leaving')
  assert.equal((await p.row(pid('k4'))).expanded, 'false', 'the manual fold stays')
  await p.enter()
  await p.click(pid('k4'), 'twistie')
  assert.equal((await p.row(pid('k4'))).expanded, 'true', 'the click unfolded at once')
  await p.leave()
})

