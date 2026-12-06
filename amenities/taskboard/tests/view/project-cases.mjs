/**
 * V3 Projects on the Task board tab (TBPV-*; docs/design/taskboard-v3/README.md "Board behaviour" and "Acceptance
 * criteria", the approved mockup index.html / board.js / screens, the lead's contract "UI"): Home lists root folders
 * and no task card, hides completed roots behind Show completed (N) without changing the header counts, a Project
 * shows its child folders and only its direct tasks by status with a subtree summary, the breadcrumb collapses long
 * paths behind "…", the trash opens a dialog of the server's preview facts and Delete confirms with its token, and no
 * progress measure is drawn anywhere. Techniques: EP (Home / Project / Default), BVA (path depth 2 / 3 / 5, completed
 * roots 0 / 1 / 2), ST (close last → hidden → reopen → shown; trash → cancel → trash → delete → nearest ancestor).
 * The fixture mirrors the mockup's (test data); its counts come from page.mjs board().
 */
import assert from 'node:assert/strict'
import { caseTest } from 'fishball-test-helpers/cases'
import { findAll, textOf } from 'fishball-test-helpers/react-shim'
import { DISCLOSE, HARNESS, HOME, HOOK, MOTION, Q, V3 } from './constants.mjs'
import { DEFAULT_PROJECT, board, boardTab, pathOf, project, session, task } from './page.mjs'
import { pulseCounts, tileIds } from './home-cases.mjs'
import { deferred } from 'fishball-test-helpers/wait'
import { assertCloses, assertOpens, classOn, reducedMotion } from './motion-cases.mjs'

const H = V3.hook
const C = V3.copy
const norm = (s) => String(s).replace(/[\s\u00a0]+/g, ' ').trim()
const truthy = (v) => v === true || v === 'true'

// ------------------------------------------------------------------------------- the fixture (test data)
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
/** Preorder: each parent before its children, siblings in creation order. */
const PROJECTS = [DEFAULT_PROJECT, P.release, P.distribution, P.desktop, P.mac, P.signing, P.graphics, P.studio, P.empty, P.spring, P.print]
const RELEASE_DIRECT = ['in_progress', 'blocked', 'awaiting_review', 'awaiting_review', 'watching', 'todo', 'done', 'dropped']
/** `overrides` maps a task number to other options (a status change between frames). */
function tasks(overrides = {}) {
  const rows = [
    [1, DEFAULT_PROJECT, 'todo'],
    ...RELEASE_DIRECT.map((status, i) => [2 + i, P.release, status, i === 0 ? { sessions: [session('sessrel-fbtest-1', { state: 'running' })] } : {}]),
    [10, P.signing, 'in_progress'], [11, P.graphics, 'done'], [12, P.studio, 'todo'], [13, P.print, 'done'], [14, P.print, 'dropped'],
  ]
  return rows.map(([n, p, status, more = {}]) => task(n, { project: p, status, ...more, ...(overrides[n] ?? {}) }))
}
const frame = (overrides, revision = 1) => ({ ...board(tasks(overrides), PROJECTS), revision })
const OPEN = new Set(['in_progress', 'blocked', 'awaiting_review', 'watching', 'todo'])
/** The tally line of a list of tasks: all and unfinished (V3 copy). */
export const tally = (list) => C.tally(list.length, list.filter((t) => OPEN.has(t.status)).length)
/** The fixture tasks within Project `p`'s subtree. */
const scopeOf = (list, p) => list.filter((t) => t.project_path === pathOf(p) || t.project_path.startsWith(pathOf(p) + V3.separator))

// ------------------------------------------------------------------------------- readers
const folders = (tab) => tab.byAttr(H.project).map((n) => n.props[H.project])
const summaryText = (tab) => norm(textOf(tab.byAttr(HOOK.summary)[0] ?? { children: [] }))
/** HOME: the cockpit's sticky header (the pulse numerals), which replaced Home's summary. */
const stickyText = (tab) => norm(textOf(tab.byAttr(HOME.hook.sticky)[0] ?? { children: [] }))
/** HOME: the pulse's oracle, the open tasks of a frame by status. */
const openCounts = (list) => Object.fromEntries(HOME.pulse.map((s) => [s, list.filter((t) => t.status === s).length]))
const toggle = (tab) => tab.action(V3.action.toggleCompleted)[0]
const cards = (tab) => tab.byAttr(Q.hook.task).map((n) => n.props[Q.hook.task])
/** The breadcrumb jumps the owner can see: a jump inside a `hidden` element (the closed "…" list) does not count. */
export function crumbs(tab) {
  const parents = new Map(tab.walk().map(({ node, parent }) => [node, parent]))
  const hidden = (n) => { for (let at = n; at; at = parents.get(at)) if (truthy(at.props?.hidden) || at.props?.hidden === '') return true; return false }
  return tab.byAttr(H.crumb).filter((n) => !hidden(n)).map((n) => n.props[H.crumb])
}
export const current = (tab) => norm(textOf(findAll(tab.byAttr(H.breadcrumb), (n) => n.props?.[H.current] === 'page')[0] ?? { children: [] }))
/** The server's delete preview of Project `target` (test data: 6 Projects, 10 tasks, 3 sessions, to Default). */
const previewOf = (target) => ({ id: target.id, project_path: pathOf(target), project_ids: [target.id], projects: 6, task_ids: [], tasks: 10, sessions: 3, destination: { id: V3.defaultId, project_path: V3.defaultName }, confirm_token: 'fbtest-token-' + target.id })
const previewAnswer = (target) => ({ status: HARNESS.ok, json: { ok: true, revision: 1, preview: previewOf(target) } })
async function home(c, overrides) {
  const tab = await boardTab(c, { open: null })
  await tab.deliver(frame(overrides))
  return tab
}
/** The tab on Project `p`; `media` the page's matchMedia (motion-cases reducedMotion), when given. */
async function inProject(c, p, media) {
  const tab = await boardTab(c, { open: p.id, media })
  await tab.deliver(frame())
  return tab
}

export function registerProjectCases() {
  // ================================================================ Home (EP, BVA over the completed roots)
  // Updated, HOME (the owner's Home answers of 2026-12-05): roots are tiles ordered by Q4 (was creation order) and Home
  // has no breadcrumb or summary; the pulse numerals count every open task (TBH-EP-01).
  caseTest('TBPV-EP-01', 'Home', '(updated, HOME Q4) Home shows the visible root Projects (empty Field research included) as tiles: Release kit (two reviews need the owner) first, then Default Project and Studio notes (one open task each, by name), then Field research; no child folder, no task card, no breadcrumb; the numerals count every open task', async (c) => {
    const tab = await home(c)
    assert.deepEqual(cards(tab), [], 'no task card on Home')
    assert.deepEqual(tileIds(tab), [P.release, DEFAULT_PROJECT, P.studio, P.empty].map((p) => p.id), 'the visible roots in Q4 order')
    assert.deepEqual(tab.byAttr(H.breadcrumb), [], 'no breadcrumb on Home')
    assert.deepEqual(pulseCounts(tab), openCounts(tasks()), 'the numerals')
    assert.ok(norm(tab.text()).includes(C.projects), 'the Projects heading')
  })
  caseTest('TBPV-BVA-01', 'one completed root', '(updated, HOME: the header is the sticky pulse) a root whose whole subtree is done / dropped is hidden; "Show completed (1)" reveals it and becomes "Hide completed (1)"; the header text never changes', async (c) => {
    const tab = await home(c)
    const header = stickyText(tab)
    assert.ok(header !== '', 'precondition: the sticky header is drawn')
    assert.ok(!folders(tab).includes(P.spring.id), 'Spring handoff is hidden')
    assert.deepEqual([norm(textOf(toggle(tab))), String(toggle(tab).props[H.pressed])], [C.toggle(false, 1), 'false'])
    await tab.press(toggle(tab), 'Show completed')
    assert.ok(folders(tab).includes(P.spring.id), 'revealed')
    assert.deepEqual([norm(textOf(toggle(tab))), String(toggle(tab).props[H.pressed])], [C.toggle(true, 1), 'true'])
    assert.equal(stickyText(tab), header, 'the header counts are unchanged')
    await tab.press(toggle(tab), 'Hide completed')
    assert.equal(stickyText(tab), header)
    assert.ok(!folders(tab).includes(P.spring.id))
  })
  caseTest('TBPV-BVA-01', 'no completed root', 'with no completed root there is no Show completed toggle', async (c) => {
    const tab = await home(c, { 13: { status: 'todo' } })
    assert.equal(toggle(tab), undefined)
    assert.ok(folders(tab).includes(P.spring.id))
  })
  caseTest('TBPV-ST-01', 'close last → reopen', '(updated, HOME: the header is the pulse) closing Studio notes\' last open task hides it (Show completed (2)) and the To do numeral drops by one; reopening a task two levels below Spring handoff shows that root again without the toggle and the numerals count it', async (c) => {
    const tab = await home(c)
    await tab.deliver(frame({ 12: { status: 'done' } }, 2))
    assert.deepEqual(pulseCounts(tab), openCounts(tasks({ 12: { status: 'done' } })), 'the numerals after the close')
    assert.ok(!folders(tab).includes(P.studio.id), 'the completed root is hidden')
    assert.equal(norm(textOf(toggle(tab))), C.toggle(false, 2))
    await tab.deliver(frame({ 12: { status: 'done' }, 13: { status: 'todo' } }, 3))
    assert.ok(folders(tab).includes(P.spring.id), 'the reopened task\'s root reappears')
    assert.equal(norm(textOf(toggle(tab))), C.toggle(false, 1))
    assert.deepEqual(pulseCounts(tab), openCounts(tasks({ 12: { status: 'done' }, 13: { status: 'todo' } })), 'the numerals after the reopen')
  })

  // ================================================================ a Project (EP)
  caseTest('TBPV-EP-02', 'Project view', 'Release kit: the breadcrumb Home / Release kit, a trash, its child folders (completed Cover artwork included) before the status sections, and only its 8 direct tasks in the fixed section order; the summary counts its 10-task subtree as Project + subprojects', async (c) => {
    const tab = await home(c)
    await tab.press(tab.folder(P.release.id), 'Release kit')
    assert.equal(current(tab), P.release.name)
    assert.ok(crumbs(tab).includes(V3.home), 'Home is a jump')
    assert.equal(tab.action(V3.action.deleteProject).length, 1, 'the trash')
    assert.deepEqual(folders(tab), [P.distribution.id, P.graphics.id], 'the direct child folders only')
    const all = tasks()
    assert.equal(tab.folder(P.graphics.id).props[HOOK.ariaLabel], P.graphics.name + ', ' + tally(scopeOf(all, P.graphics)))
    await openClosed(tab)
    const direct = all.filter((t) => t.project_id === P.release.id).map((t) => t.id)
    assert.deepEqual([...cards(tab)].sort(), [...direct].sort(), 'only direct tasks, each once')
    const sections = tab.byAttr(H.section).map((n) => n.props[H.section])
    assert.deepEqual(sections, V3.order.filter((s) => RELEASE_DIRECT.includes(s)), 'the fixed section order')
    const order = tab.walk().map((e) => e.node)
    assert.ok(order.indexOf(tab.folder(P.graphics.id)) < order.indexOf(tab.byAttr(H.section)[0]), 'folders before sections')
    const text = summaryText(tab)
    assert.ok(text.includes(C.scope) && text.includes(tally(scopeOf(all, P.release))), 'the subtree summary: ' + text)
  })
  caseTest('TBPV-EP-03', 'Default', 'the Default Project has no trash; Home has none either', async (c) => {
    const tab = await inProject(c, DEFAULT_PROJECT)
    assert.equal(current(tab), DEFAULT_PROJECT.name)
    assert.deepEqual(tab.action(V3.action.deleteProject), [])
    await tab.press(tab.byAttr(H.crumb, V3.home)[0], 'Home')
    assert.deepEqual(tab.action(V3.action.deleteProject), [])
  })
  // Updated, DISCLOSE: run with reduced motion, where a fold is immediate (with motion the cards stay for the exit: TBM-ST-01).
  caseTest('TBPV-ST-02', 'sections', '(updated, DISCLOSE: reduced motion) open sections start expanded and closed ones collapsed; a section toggle folds and unfolds its cards', async (c) => {
    const tab = await inProject(c, P.release, reducedMotion)
    for (const s of V3.order.filter((x) => RELEASE_DIRECT.includes(x))) {
      assert.equal(truthy(tab.byAttr(H.sectionToggle, s)[0]?.props[H.expanded]), !V3.closed.includes(s), s + ' disclosure')
    }
    const todo = tab.byAttr(H.sectionToggle, 'todo')[0]
    await tab.press(todo, 'To do')
    assert.ok(!cards(tab).includes(tasks()[6].id), 'folded')
    await tab.press(tab.byAttr(H.sectionToggle, 'todo')[0], 'To do again')
    assert.ok(cards(tab).includes(tasks()[6].id), 'unfolded')
  })

  // ================================================================ DISCLOSE: a section's motion (ST; DT control × reduced motion)
  /** Release kit's To do section (direct task 7) as a disclosure opened and closed by `attr` (its toggle or its summary count). */
  const sectionDisclosure = (tab, attr) => {
    const status = 'todo'
    const card = tasks()[6].id
    const regionId = () => tab.byAttr(H.sectionToggle, status)[0]?.props[DISCLOSE.hook.controls]
    const region = () => tab.byAttr(DISCLOSE.hook.id, regionId())[0]
    const hidden = (n) => truthy(n.props[DISCLOSE.hook.hidden]) || n.props[DISCLOSE.hook.hidden] === ''
    return {
      what: status + ' by [' + attr + ']', control: () => tab.byAttr(attr, status)[0], region: () => [DISCLOSE.hook.id, regionId()],
      shown: () => cards(tab).includes(card),
      // The region stays (aria-controls names it), hidden and empty.
      closed: () => Boolean(region()) && hidden(region()) && tab.byAttr(Q.hook.task, undefined, [region()]).length === 0,
    }
  }
  for (const [label, attr] of [['section toggle', H.sectionToggle], ['summary count', DISCLOSE.hook.count]]) {
    for (const reduced of [false, true]) {
      caseTest('TBM-ST-01', label + (reduced ? ', reduced motion' : ''), 'Release kit\'s open sections are drawn with no motion class; its ' + label + ' closes To do (aria-expanded false at once; ' + (reduced ? 'the cards gone at once, never ' + MOTION.cls.collapse : 'the cards kept wearing ' + MOTION.cls.collapse + ', then the region hidden and empty but present') + ') and opens it again (' + (reduced ? 'shown' : 'wearing ' + MOTION.cls.expand) + ')', async (c) => {
        const tab = await inProject(c, P.release, reduced ? reducedMotion : undefined)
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

  // ================================================================ the breadcrumb (BVA over the depth)
  for (const [label, p, omitted] of [['depth 2', P.distribution, []], ['depth 3', P.desktop, [P.release]], ['depth 5', P.signing, [P.release, P.distribution, P.desktop]]]) {
    caseTest('TBPV-BVA-02', label, (omitted.length ? 'a ' + label + ' path collapses ' + omitted.map((x) => x.name).join(', ') + ' behind "…"; Home, the parent and the current folder stay; the list jumps to an omitted level' : 'a ' + label + ' path shows every level, no "…"'), async (c) => {
      const tab = await inProject(c, p)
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

  // ================================================================ delete (ST, DT over the receipt's outcomes)
  // The lead (2026-12-04): the answer's line is "Project deleted: <name>." and, when a session's outcome is failed or
  // unknown, names those sessions by short id (answer order) as only detached, Fishball told.
  const DELETE_ROWS = [
    ['a root', P.release, null, []],
    ['a nested folder, one failed and one unknown session', P.desktop, P.distribution, ['failed', 'released', 'unknown', 'stopped']],
  ]
  for (const [label, target, landing, outcomes] of DELETE_ROWS) {
    caseTest('TBPV-ST-03', label, 'trash → the server\'s preview in a dialog (Delete <path>?, Projects / Tasks / Sessions / destination) → Cancel sends nothing → trash → Delete posts the token once → the outcome line → the next frame without the folder lands on ' + (landing ? 'its nearest surviving ancestor' : 'Home'), async (c) => {
      const tab = await inProject(c, target)
      const preview = previewOf(target)
      const sessions = outcomes.map((outcome, i) => ({ taskId: 't_fbtest_' + i, bindingId: 'b_fbtest_' + i, sessionId: 'session-' + i + 'abcdef-fbtest', targetId: 't-fbtestviewaaaaaaaa', outcome }))
      const calls = []
      tab.answer(V3.route, (call) => {
        calls.push(call.json())
        return call.json()?.confirm_token
          ? { status: HARNESS.ok, json: { ok: true, revision: 2, deleted: { operation_id: 'fbtest-op', id: target.id, project_path: preview.project_path, removed_project_ids: [target.id], task_ids: [], destination: preview.destination, sessions } } }
          : { status: HARNESS.ok, json: { ok: true, revision: 1, preview } }
      })
      await tab.press(tab.action(V3.action.deleteProject)[0], 'trash')
      assert.deepEqual(calls, [{ id: target.id }], 'the trash asks the server for the preview')
      const dialog = () => tab.byAttr(H.deleteDialog)[0]
      assert.ok(dialog(), 'the dialog opens')
      const text = norm(textOf(dialog()))
      assert.ok(text.includes(C.deleteTitle) && pathOf(target).split(V3.separator).every((name) => text.includes(name)), 'the title names the path: ' + text)
      for (const [labelText, value] of [[C.rows.projects, 6], [C.rows.tasks, 10], [C.rows.sessions, 3], [C.rows.destination, V3.defaultName]]) {
        assert.ok(text.includes(labelText) && text.includes(String(value)), labelText + ' ' + value + ': ' + text)
      }
      await tab.press(tab.action(V3.action.cancel, [dialog()])[0], 'Cancel')
      assert.equal(dialog(), undefined, 'cancelled')
      assert.equal(calls.length, 1, 'Cancel sends nothing')
      await tab.press(tab.action(V3.action.deleteProject)[0], 'trash again')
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

  // R3-P2 (the independent review, relayed by the lead 2026-12-06): a preview belongs to the folder that asked for it.
  // A's preview answered after the owner moved to B opens no dialog on B (whose Delete would confirm A), and is not
  // kept for a later return to A; a fresh trash on A still previews and confirms A. ST: trash A → B → A's answer → A.
  caseTest('R3-P2-preview', 'answered after a move', 'trash on Studio notes, then Field research opened before the preview answers: the late answer opens no delete dialog and no Delete there; back on Studio notes no dialog either; a fresh trash previews Studio notes again and Delete confirms Studio notes\' token', async (c) => {
    const [a, b] = [P.studio, P.empty]
    const tab = await inProject(c, a)
    const late = deferred()
    const calls = []
    tab.answer(V3.route, (call) => {
      calls.push(call.json())
      if (calls.length === 1) return late.promise
      return call.json()?.confirm_token ? { status: HARNESS.ok, json: { ok: false, code: 'stale' } } : previewAnswer(a)
    })
    const dialogs = () => [tab.byAttr(H.deleteDialog).length, tab.action(V3.action.confirmDelete).length]
    await tab.press(tab.action(V3.action.deleteProject)[0], 'trash on ' + a.name)
    await tab.openProject(b.id)
    assert.equal(current(tab), b.name, 'precondition: on ' + b.name)
    late.resolve(previewAnswer(a))
    await tab.settle()
    assert.deepEqual(dialogs(), [0, 0], 'no delete dialog and no Delete on ' + b.name)
    await tab.openProject(a.id)
    assert.deepEqual(dialogs(), [0, 0], 'back on ' + a.name + ': the stale preview is not shown')
    await tab.press(tab.action(V3.action.deleteProject)[0], 'trash on ' + a.name + ' again')
    assert.equal(tab.byAttr(H.deleteDialog)[0]?.props[H.deleteDialog], a.id, 'the fresh preview\'s dialog is ' + a.name + '\'s')
    await tab.press(tab.action(V3.action.confirmDelete)[0], 'Delete project')
    assert.deepEqual(calls, [{ id: a.id }, { id: a.id }, { id: a.id, confirm_token: previewOf(a).confirm_token }], 'only ' + a.name + ' is previewed and confirmed')
  })

  // ================================================================ no progress measure (EP over the screens)
  caseTest('TBPV-EP-04', 'no progress', 'neither Home nor a Project draws a meter, a progress bar, an average or a percentage', async (c) => {
    const tab = await home(c)
    const check = (where) => {
      assert.deepEqual(tab.all().filter((n) => C.goneRoles.includes(n.props?.role) || n.props?.[Q.hook.average] !== undefined).map((n) => n.tag), [], where + ': no meter')
      assert.ok(!C.gone.test(tab.text()), where + ': no average or percentage: ' + norm(tab.text()).slice(0, 300))
    }
    check('Home')
    await tab.press(tab.folder(P.release.id), 'Release kit')
    await openClosed(tab)
    check('Release kit')
  })
}
/** Opens the collapsed closed sections of the current Project. */
async function openClosed(tab) {
  for (const s of V3.closed) {
    const t = tab.byAttr(H.sectionToggle, s)[0]
    if (t && !truthy(t.props[H.expanded])) await tab.press(t, s)
  }
}