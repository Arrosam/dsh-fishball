// V3 Projects (TBPV-*; docs/design/taskboard-v3/): completed roots, a Project's folders and sections (their motion: DISCLOSE TBM-ST-01), the fold, delete.
import assert from 'node:assert/strict'
import { caseTest } from 'fishball-test-helpers/cases'
import { findAll, textOf } from 'fishball-test-helpers/react-shim'
import { deferred } from 'fishball-test-helpers/wait'
import { DISCLOSE, HARNESS, HOOK, MOTION, Q, V3, V4 } from './constants.mjs'
import { DEFAULT_PROJECT, board, boardTab, pathOf, project, session, task, watchOf } from './page.mjs'
import { assertCloses, assertOpens, attrOn, classOn, completedCount, crumbs, current, norm, openCompleted, openCounts, pulseCounts, reducedMotion, summary, tally, truthy } from './board-readers.mjs'

const [H, C] = [V3.hook, V3.copy]
const P = Object.freeze((() => {
  const release = project('p_release', 'Release kit')
  const distribution = project('p_distribution', 'Distribution', release)
  const desktop = project('p_desktop', 'Desktop', distribution)
  const mac = project('p_mac', 'macOS', desktop)
  const spring = project('p_spring', 'Spring handoff')
  return {
    release, distribution, desktop, mac, spring,
    signing: project('p_signing', 'Signing', mac), graphics: project('p_graphics', 'Cover artwork', release),
    studio: project('p_studio', 'Studio notes'), empty: project('p_empty', 'Field research'), print: project('p_print', 'Print proofs', spring),
  }
})())
const PROJECTS = [DEFAULT_PROJECT, P.release, P.distribution, P.desktop, P.mac, P.signing, P.graphics, P.studio, P.empty, P.spring, P.print]
// v4: no To do; Release kit's direct tasks hold two watching ones, task 6 armed and task 7 fired (the section's first card).
const RELEASE_DIRECT = ['in_progress', 'blocked', 'awaiting_review', 'awaiting_review', 'watching', 'watching', 'done', 'dropped']
const DIRECT_MORE = Object.freeze({ 0: { sessions: [session('sessrel-fbtest-1', { state: 'running' })] }, 5: { watch: watchOf(7, { state: V4.state.fired }) } })
// The section toggled by TBPV-ST-02 / TBM-ST-01 and its card (task 7, the fired watching task).
const FOLD = Object.freeze({ status: 'watching', at: 6 })
function tasks(overrides = {}) {
  const rows = [
    [1, DEFAULT_PROJECT, 'in_progress'],
    ...RELEASE_DIRECT.map((status, i) => [2 + i, P.release, status, DIRECT_MORE[i] ?? {}]),
    [10, P.signing, 'in_progress'], [11, P.graphics, 'done'], [12, P.studio, 'in_progress'], [13, P.print, 'done'], [14, P.print, 'dropped'],
  ]
  return rows.map(([n, p, status, more = {}]) => task(n, { project: p, status, ...more, ...(overrides[n] ?? {}) }))
}
const frame = (overrides, revision = 1) => ({ ...board(tasks(overrides), PROJECTS), revision })
const scopeOf = (list, p) => list.filter((t) => t.project_path === pathOf(p) || t.project_path.startsWith(pathOf(p) + V3.separator))
const folders = (tab) => tab.byAttr(H.project).map((n) => n.props[H.project])
const summaryText = (tab) => norm(textOf(summary(tab) ?? { children: [] }))
const toggle = (tab) => tab.action(V3.action.toggleCompleted)[0]
const cards = (tab) => tab.byAttr(Q.hook.task).map((n) => n.props[Q.hook.task])
const previewOf = (target) => ({ id: target.id, project_path: pathOf(target), project_ids: [target.id], projects: 6, task_ids: [], tasks: 10, sessions: 3, destination: { id: V3.defaultId, project_path: V3.defaultName }, confirm_token: 'fbtest-token-' + target.id })
export const previewAnswer = (target) => ({ status: HARNESS.ok, json: { ok: true, revision: 1, preview: previewOf(target) } })
// TBUI: Delete is not a direct corner action; active Projects keep it in the overflow menu.
export async function openOverflowDelete(tab, what = 'Delete project') {
  const more = findAll(tab.tree(), (n) => n.tag === HOOK.button && n.props?.['aria-haspopup'] === 'menu' && !attrOn(n.props.hidden))[0]
  assert.ok(more, 'the Project overflow trigger')
  assert.equal(tab.action(V3.action.deleteProject).length, 0, 'Delete is not a direct Project action')
  await tab.press(more, 'Project overflow')
  const item = tab.action(V3.action.deleteProject)[0]
  assert.ok(item, 'Delete lives in the Project overflow menu')
  await tab.press(item, what)
}
// The tab at Project `open` (null: Home); `media` the page's matchMedia (board-readers reducedMotion), when given.
async function at(c, open, media) {
  const tab = await boardTab(c, { open, media })
  await tab.deliver(frame())
  return tab
}
export function registerProjectCases() {
  caseTest('TBPV-ST-01', 'close last → reopen', 'closing Studio notes\' last open task hides it (Show completed (2)) and the In progress numeral drops by one; reopening a task two levels below Spring handoff shows that root again without the toggle and the numerals count it; with no completed root left there is no toggle', async (c) => {
    const tab = await at(c, null)
    await tab.deliver(frame({ 12: { status: 'done' } }, 2))
    const seen = (root) => [pulseCounts(tab), folders(tab).includes(root.id), toggle(tab) && norm(textOf(toggle(tab)))]
    assert.deepEqual(seen(P.studio), [openCounts(tasks({ 12: { status: 'done' } })), false, C.toggle(false, 2)], 'closed: the numerals, the root hidden')
    await tab.deliver(frame({ 12: { status: 'done' }, 13: { status: 'in_progress' } }, 3))
    assert.deepEqual(seen(P.spring), [openCounts(tasks({ 12: { status: 'done' }, 13: { status: 'in_progress' } })), true, C.toggle(false, 1)], 'reopened: the numerals, the root back')
    await tab.deliver(frame({ 13: { status: 'in_progress' } }, 4))
    assert.deepEqual([toggle(tab), folders(tab).includes(P.studio.id)], [undefined, true], 'no completed root, no toggle')
  })
  caseTest('TBPV-EP-02', 'Project view', '(updated, TBUI) Release kit: the breadcrumb Home / Release kit, the overflow Delete (a primary Archive action, Delete inside the overflow), its child folders (completed Cover artwork included) before the status sections, and only its 8 direct tasks in the fixed section order; the summary counts its 10-task subtree as Project + subprojects', async (c) => {
    const tab = await at(c, null)
    // taskboard-project-entry: Release kit's Home tile enters its Project session; on main its page opens from a task row's Project path.
    await tab.openProject(P.release.id)
    assert.equal(current(tab), P.release.name)
    assert.ok(crumbs(tab).includes(V3.home), 'Home is a jump')
    assert.equal(tab.action(V3.action.deleteProject).length, 0, 'Delete is not a direct corner action')
    const more = findAll(tab.tree(), (n) => n.tag === HOOK.button && n.props?.['aria-haspopup'] === 'menu')[0]
    assert.ok(more, 'the overflow trigger')
    await tab.press(more, 'Project overflow')
    assert.equal(tab.action(V3.action.deleteProject).length, 1, 'Delete in the overflow')
    await tab.press(findAll(tab.tree(), (n) => n.tag === HOOK.button && n.props?.['aria-haspopup'] === 'menu')[0], 'Project overflow again')
    assert.deepEqual(folders(tab), [P.distribution.id, P.graphics.id], 'the direct child folders only')
    const all = tasks()
    assert.equal(tab.folder(P.graphics.id).props[HOOK.ariaLabel], P.graphics.name + ', ' + tally(scopeOf(all, P.graphics)))
    await openCompleted(tab)
    const direct = all.filter((t) => t.project_id === P.release.id).map((t) => t.id)
    assert.deepEqual([...cards(tab)].sort(), [...direct].sort(), 'only direct tasks, each once')
    const sections = tab.byAttr(H.section).map((n) => n.props[H.section])
    assert.deepEqual(sections, V3.order.filter((s) => RELEASE_DIRECT.includes(s)), 'the fixed section order')
    const order = tab.walk().map((e) => e.node)
    assert.ok(order.indexOf(tab.folder(P.graphics.id)) < order.indexOf(tab.byAttr(H.section)[0]), 'folders before sections')
    const text = summaryText(tab)
    assert.ok(text.includes(C.scope) && text.includes(tally(scopeOf(all, P.release))), 'the subtree summary: ' + text)
  })
  // Updated, DISCLOSE: reduced motion, where a fold is immediate (with motion the cards stay for the exit: TBM-ST-01).
  caseTest('TBPV-ST-02', 'sections', '(updated, DISCLOSE: reduced motion) open sections start expanded and closed ones collapsed, Done and Dropped counting the folder\'s own closed tasks; a section toggle folds and unfolds its cards', async (c) => {
    const tab = await at(c, P.release.id, reducedMotion)
    assert.equal(completedCount(tab), RELEASE_DIRECT.filter((s) => V3.closed.includes(s)).length, 'the Done and Dropped counts')
    for (const s of V3.order.filter((x) => RELEASE_DIRECT.includes(x))) {
      assert.equal(truthy(tab.byAttr(H.sectionToggle, s)[0]?.props[H.expanded]), !V3.closed.includes(s), s + ' disclosure')
    }
    await tab.press(tab.byAttr(H.sectionToggle, FOLD.status)[0], FOLD.status)
    assert.ok(!cards(tab).includes(tasks()[FOLD.at].id), 'folded')
    await tab.press(tab.byAttr(H.sectionToggle, FOLD.status)[0], FOLD.status + ' again')
    assert.ok(cards(tab).includes(tasks()[FOLD.at].id), 'unfolded')
  })
  // DISCLOSE: Release kit's Watching section (direct task 7) closed and opened by its toggle or its summary count (DT control × motion).
  const sectionDisclosure = (tab, attr) => {
    const regionId = () => tab.byAttr(H.sectionToggle, FOLD.status)[0]?.props[DISCLOSE.hook.controls]
    const region = () => tab.byAttr(DISCLOSE.hook.id, regionId())[0]
    return {
      what: FOLD.status + ' by [' + attr + ']', control: () => tab.byAttr(attr, FOLD.status)[0], region: () => [DISCLOSE.hook.id, regionId()],
      shown: () => cards(tab).includes(tasks()[FOLD.at].id),
      // The region stays (aria-controls names it), hidden and empty.
      closed: () => Boolean(region()) && attrOn(region().props[DISCLOSE.hook.hidden]) && tab.byAttr(Q.hook.task, undefined, [region()]).length === 0,
    }
  }
  for (const [label, attr] of [['section toggle', H.sectionToggle], ['summary count', DISCLOSE.hook.count]]) {
    for (const reduced of [false, true]) {
      caseTest('TBM-ST-01', label + (reduced ? ', reduced motion' : ''), 'Release kit\'s open sections are drawn with no motion class; its ' + label + ' closes Watching (aria-expanded false at once; ' + (reduced ? 'the cards gone at once, never ' + MOTION.cls.collapse : 'the cards kept wearing ' + MOTION.cls.collapse + ', then the region hidden and empty but present') + ') and opens it again (' + (reduced ? 'shown' : 'wearing ' + MOTION.cls.expand) + ')', async (c) => {
        const tab = await at(c, P.release.id, reduced ? reducedMotion : undefined)
        const d = sectionDisclosure(tab, attr)
        await tab.settle()
        const open = V3.order.filter((s) => RELEASE_DIRECT.includes(s) && !V3.closed.includes(s))
        const moving = open.filter((s) => [MOTION.cls.expand, MOTION.cls.collapse].some((cls) => classOn(tab, DISCLOSE.hook.id, tab.byAttr(H.sectionToggle, s)[0]?.props[DISCLOSE.hook.controls], cls)))
        assert.deepEqual(moving, [], 'sections drawn open on first draw wear no motion class')
        await assertCloses(tab, d, () => tab.press(d.control(), d.what), reduced)
        await assertOpens(tab, d, () => tab.press(d.control(), d.what), reduced)
      })
    }
  }
  for (const [label, p, omitted] of [['depth 2', P.distribution, []], ['depth 3', P.desktop, [P.release]]]) {
    caseTest('TBPV-BVA-02', label, (omitted.length ? 'a ' + label + ' path collapses ' + omitted.map((x) => x.name).join(', ') + ' behind "…"; Home, the parent and the current folder stay; the list jumps to an omitted level' : 'a ' + label + ' path shows every level, no "…"'), async (c) => {
      const tab = await at(c, p.id)
      assert.equal(current(tab), p.name)
      assert.ok(crumbs(tab).includes(V3.home) && crumbs(tab).includes(p.parent.id), 'Home and the parent are jumps: ' + JSON.stringify(crumbs(tab)))
      const more = tab.action(V3.action.ancestors)[0]
      if (!omitted.length) { assert.equal(more, undefined, 'no ellipsis'); return }
      assert.equal(String(more.props[H.expanded]), 'false')
      for (const o of omitted) assert.ok(!crumbs(tab).includes(o.id), o.name + ' is collapsed')
      await tab.press(more, '…')
      assert.equal(String(tab.action(V3.action.ancestors)[0].props[H.expanded]), 'true')
      assert.deepEqual(crumbs(tab).filter((id) => omitted.some((o) => o.id === id)), omitted.map((o) => o.id), 'the omitted levels in order')
      await tab.press(tab.byAttr(H.crumb, omitted.at(-1).id)[0], omitted.at(-1).name)
      assert.equal(current(tab), omitted.at(-1).name, 'jumped')
    })
  }
  const DELETE_ROWS = [
    ['a root', P.release, null, []],
    ['a nested folder, one failed and one unknown session', P.desktop, P.distribution, ['failed', 'released', 'unknown', 'stopped']],
  ]
  for (const [label, target, landing, outcomes] of DELETE_ROWS) {
    caseTest('TBPV-ST-03', label, 'trash → the server\'s preview in a dialog (Delete <path>?, Projects / Tasks / Sessions / destination) → Cancel sends nothing → trash → Delete posts the token once → the outcome line → the next frame without the folder lands on ' + (landing ? 'its nearest surviving ancestor' : 'Home'), async (c) => {
      const tab = await at(c, target.id)
      const preview = previewOf(target)
      const sessions = outcomes.map((outcome, i) => ({ taskId: 't_fbtest_' + i, bindingId: 'b_fbtest_' + i, sessionId: 'session-' + i + 'abcdef-fbtest', targetId: 't-fbtestviewaaaaaaaa', outcome }))
      const calls = []
      tab.answer(V3.route, (call) => {
        calls.push(call.json())
        return call.json()?.confirm_token
          ? { status: HARNESS.ok, json: { ok: true, revision: 2, deleted: { operation_id: 'fbtest-op', id: target.id, project_path: preview.project_path, removed_project_ids: [target.id], task_ids: [], destination: preview.destination, sessions } } }
          : { status: HARNESS.ok, json: { ok: true, revision: 1, preview } }
      })
      await openOverflowDelete(tab)
      assert.deepEqual(calls, [{ id: target.id }], 'the trash asks the server for the preview')
      const dialog = () => tab.byAttr(H.deleteDialog)[0]
      assert.ok(dialog(), 'the dialog opens')
      const text = norm(textOf(dialog()))
      assert.ok(text.includes(C.deleteTitle) && pathOf(target).split(V3.separator).every((name) => text.includes(name)), 'the title names the path: ' + text)
      for (const [row, value] of [[C.rows.projects, 6], [C.rows.tasks, 10], [C.rows.sessions, 3], [C.rows.destination, V3.defaultName]]) assert.ok(text.includes(row) && text.includes(String(value)), row + ' ' + value + ': ' + text)
      await tab.press(tab.action(V3.action.cancel, [dialog()])[0], 'Cancel')
      assert.equal(dialog(), undefined, 'cancelled')
      assert.equal(calls.length, 1, 'Cancel sends nothing')
      await openOverflowDelete(tab, 'trash again')
      await tab.press(tab.action(V3.action.confirmDelete, [dialog()])[0], 'Delete project')
      assert.deepEqual(calls.at(-1), { id: target.id, confirm_token: preview.confirm_token })
      assert.equal(calls.filter((x) => x.confirm_token).length, 1, 'one confirm')
      const unstopped = sessions.filter((s) => C.unstopped.includes(s.outcome)).map((s) => Q.copy.shortId(s.sessionId))
      const line = unstopped.length ? C.deletedUnstopped(target.name, unstopped) : C.deleted(target.name)
      const lines = [...tab.lines(Q.role.status), ...tab.lines(Q.role.alert)].map(norm)
      assert.ok(lines.includes(norm(line)), 'the outcome line "' + line + '": ' + JSON.stringify(lines))
      const removed = new Set([target.id])
      for (const p of PROJECTS) if (p.parent && removed.has(p.parent.id)) removed.add(p.id)
      const left = PROJECTS.filter((p) => !removed.has(p.id))
      await tab.deliver({ ...board(tasks().filter((t) => !removed.has(t.project_id)), left), revision: 3 })
      if (landing) assert.equal(current(tab), landing.name, 'the nearest surviving ancestor')
      else assert.ok(folders(tab).includes(P.studio.id) && cards(tab).length === 0, 'Home')
    })
  }
  caseTest('R3-P2-preview', 'answered after a move', '(updated, taskboard-project-entry: the other Project is Release kit, which a task row\'s Project path opens on main) trash on Studio notes, then Release kit opened before the preview answers: the late answer opens no delete dialog and no Delete there; back on Studio notes no dialog either; a fresh trash previews Studio notes again and Delete confirms Studio notes\' token', async (c) => {
    const [a, b] = [P.studio, P.release]
    const tab = await at(c, a.id)
    const late = deferred()
    const calls = []
    tab.answer(V3.route, (call) => {
      calls.push(call.json())
      if (calls.length === 1) return late.promise
      return call.json()?.confirm_token ? { status: HARNESS.ok, json: { ok: false, code: 'stale' } } : previewAnswer(a)
    })
    const dialogs = () => [tab.byAttr(H.deleteDialog).length, tab.action(V3.action.confirmDelete).length]
    await openOverflowDelete(tab, 'trash on ' + a.name)
    await tab.openProject(b.id)
    assert.equal(current(tab), b.name, 'precondition: on ' + b.name)
    late.resolve(previewAnswer(a))
    await tab.settle()
    assert.deepEqual(dialogs(), [0, 0], 'no delete dialog and no Delete on ' + b.name)
    await tab.openProject(a.id)
    assert.deepEqual(dialogs(), [0, 0], 'back on ' + a.name + ': the stale preview is not shown')
    await openOverflowDelete(tab, 'trash on ' + a.name + ' again')
    assert.equal(tab.byAttr(H.deleteDialog)[0]?.props[H.deleteDialog], a.id, 'the fresh preview\'s dialog is ' + a.name + '\'s')
    await tab.press(tab.action(V3.action.confirmDelete)[0], 'Delete project')
    assert.deepEqual(calls, [{ id: a.id }, { id: a.id }, { id: a.id, confirm_token: previewOf(a).confirm_token }], 'only ' + a.name + ' is previewed and confirmed')
  })
}
