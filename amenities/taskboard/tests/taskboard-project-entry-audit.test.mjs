// Project entry audit (taskboard-project-entry, the lead's audit requirements R1-R4), written from the requirements alone
// (black-box over the rendered Task board tab, reusing the PTE harness): a stale Project-session lookup never switches the
// page after the owner moved on (Default tile, archived tile, session switch, unmount); one scope rule keeps the
// procedure library, the editor (gated on its draft's owning Project) and a task's flow inside a Project session board's root; blank session ids never
// match; a Home tile's Retry start keeps offering itself after a failed retry. EP / BVA / DT / ST.
import assert from 'node:assert/strict'
import { caseTest } from 'fishball-test-helpers/cases'
import { findAll, textOf } from 'fishball-test-helpers/react-shim'
import { deferred } from 'fishball-test-helpers/wait'
import { DIR, FIXTURE, HOME, HOOK, PAGE_STREAM, V3 } from './view/constants.mjs'
import { boardTab, task } from './view/page.mjs'
import { TBUI } from './view/tbui-constants.mjs'
import { callShape, callsTo, installPageView, refused, tbuiFrame, tbuiProject } from './view/tbui-page.mjs'
import { archivedDisclosure, activate, inputValue, norm, projectEntryNode, show, visibleText } from './view/tbui-readers.mjs'
import { crumbs, tilesOf, zoneOf } from './view/board-readers.mjs'

/** The requirements' contract (hooks, actions, copy); test data, not read from the client. */
const AU = Object.freeze({
  hook: Object.freeze({
    foreign: 'data-fishball-foreign', projectLine: 'data-fishball-project-line', editor: 'data-fishball-procedure-editor',
    step: 'data-fishball-step', field: 'data-fishball-field',
  }),
  field: Object.freeze({ name: 'name' }),
  action: Object.freeze({ retryStart: 'retry-start', newProcedure: 'new-procedure', saveProcedure: 'save-procedure' }),
  copy: Object.freeze({
    draftLeft: 'Not saved: this procedure\'s Project moved out of this board, so the open draft was closed.',
    retryStart: 'Retry start', procedures: 'Procedures',
  }),
  role: Object.freeze({ alert: 'alert', status: 'status' }),
  header: Object.freeze({ slot: 'conversation.session.header.actions', id: 'fishball-taskboard' }),
  route: Object.freeze({ procedure: '/api/fishball-taskboard/procedure' }),
  sid: Object.freeze({ alpha: 'session-fbtest-au-alpha-verified', other: 'session-fbtest-au-someone-else' }),
})

// ------------------------------------------------------------------------------- the fixture (test data)
const DEFAULT = tbuiProject(TBUI.defaultId, TBUI.defaultName, { isDefault: true, icon: 'folder' })
const alpha = tbuiProject('p_au_alpha', 'Alpha audit', { icon: 'rocket', running: true })
const beta = tbuiProject('p_au_beta', 'Beta audit', { icon: 'flag' })
const kid = tbuiProject('p_au_kid', 'Kid audit', { parent: alpha, icon: 'book' })
const failed = tbuiProject('p_au_failed', 'Failed audit', { icon: 'wrench', status: 'start-failed' })
const archived = tbuiProject('p_au_archived', 'Archived audit', { icon: 'flag', archived: true })
const ALL = [DEFAULT, alpha, beta, kid, failed, archived]
/** One procedure per scope: global, Alpha, Kid, Beta. */
const proc = (id, p) => ({ id, project_id: p?.id ?? null, name: 'fbtest ' + id, version: 1, createdAt: 1, updatedAt: 1, scope: null, tasks_using: 0, stages: [{ steps: [{ name: 'fbtest step', instruction: '', review: false, autoJudge: '' }] }] })
const PROC = Object.freeze({ global: proc('pr_au_global'), alpha: proc('pr_au_alpha', alpha), kid: proc('pr_au_kid', kid), beta: proc('pr_au_beta', beta) })
const FLOW_TASK = 1
const flowTask = () => task(FLOW_TASK, {
  project: kid, status: 'in_progress',
  procedure: { source: null, name: 'fbtest audit flow', stage: 0, complete: false, stages: [{ steps: [{ id: 'ps_au_flow', name: 'fbtest audit step', instruction: '', autoJudge: '', review: false, status: 'in_progress', sessions: [] }] }] },
})
const frameOf = (projects = ALL, tasks = [flowTask()], procedures = Object.values(PROC)) => tbuiFrame(tasks, projects, { procedures })

// ------------------------------------------------------------------------------- readers and steps
const tileOf = (tab, id) => tilesOf(tab).find((n) => String(n.props?.[V3.hook.project]) === id) ?? null
const projectsZone = (tab) => zoneOf(tab, HOME.zone.projects)
const zoneLines = (tab) => (projectsZone(tab) ? tab.byAttr(AU.hook.projectLine, undefined, [projectsZone(tab)]) : [])
const lookups = (tab) => callsTo(tab, TBUI.route.session)
const alerts = (tab) => tab.lines(AU.role.alert).map(norm)
const heading = (tab) => norm(textOf(findAll(tab.tree() ?? [], (n) => n.tag === 'h2')[0] ?? { children: [] }))
const procIds = (tab) => tab.byAttr(DIR.procedure).map((n) => String(n.props[DIR.procedure]))
const editorShown = (tab) => tab.byAttr(AU.hook.editor).length > 0
const flowShown = (tab) => tab.byAttr(AU.hook.step).length > 0
const movedKid = (tab, parent) => ({ ...tab.view, revision: (tab.view.revision ?? 1) + 1, projects: tab.view.projects.map((p) => (p.id === kid.id ? { ...p, parent_project_id: parent.id, project_path: parent.name + V3.separator + kid.name } : p)) })
const verifiedAnswer = (p, sid = AU.sid.alpha) => ({ status: TBUI.http.ok, json: { ok: true, projectId: p.id, sessionId: sid } })

async function mainTab(c, { frame = frameOf(), sessionId } = {}) {
  const tab = await boardTab(c, { open: null, ...(sessionId === undefined ? {} : { sessionId }) })
  const pageView = installPageView(tab)
  await tab.deliver(frame)
  return { tab, pageView }
}
/** Press Alpha's tile with its lookup held open; answers the lookup's deferred. */
async function pressHeld(tab) {
  const pending = deferred()
  tab.answer(TBUI.route.session, () => pending.promise)
  await tab.press(tileOf(tab, alpha.id), 'Alpha tile')
  assert.equal(lookups(tab).length, 1, 'one lookup in flight')
  return pending
}
/** The library's procedures corner button, then (optionally) its New button. */
const openLibrary = (tab) => tab.press(tab.action(DIR.action.procedures)[0], 'Procedures corner')
/** Press New then Save in the open library; answers the create body sent. */
async function newScope(tab) {
  const bodies = []
  tab.answer(AU.route.procedure, (call) => { bodies.push(call.json()); return { status: TBUI.http.ok, json: { ok: true, revision: 9, procedure: PROC.global } } })
  await tab.press(tab.action(AU.action.newProcedure)[0], 'New procedure')
  assert.ok(editorShown(tab), 'New opens the editor')
  await tab.type(tab.byAttr('data-fishball-field', 'name')[0], 'fbtest audit new')
  await tab.press(tab.action(AU.action.saveProcedure)[0], 'Save')
  assert.equal(bodies.length, 1, 'one create sent: ' + show(bodies))
  return bodies[0].project_id ?? null
}
/** The library is scoped at Alpha (the Project session's root): Alpha's and the global procedures, never Kid's or Beta's, no Kid or Beta in its directory or groups; one New (in its first group, Alpha's). */
async function assertAlphaLibrary(tab, label) {
  assert.ok(!editorShown(tab) && tab.action(AU.action.newProcedure).length === 1, label + ': the library shows')
  assert.deepEqual(procIds(tab).sort(), [PROC.alpha.id, PROC.global.id].sort(), label + ': Alpha\'s library lists')
  for (const p of [kid, beta]) {
    assert.ok(!crumbs(tab).includes(p.id), label + ': no ' + p.name + ' in the directory: ' + show(crumbs(tab)))
    assert.ok(!visibleText(tab).includes(p.name), label + ': no ' + p.name + ' on the screen: ' + show(visibleText(tab)))
  }
}

export function registerProjectEntryAudit() {
  // ================================================================ R1: a stale Project entry never switches
  caseTest('PTE-AU-01', 'control: delayed answer opens once', 'R1 ST control: Alpha\'s held lookup, with no interleaving, answers OK late: openProjectSession({projectId, sessionId, name, icon}) exactly once, no alert line; a second press while in flight started no second lookup', async (c) => {
    const { tab, pageView } = await mainTab(c)
    const pending = await pressHeld(tab)
    await tab.press(tileOf(tab, alpha.id), 'Alpha tile again (in flight)')
    assert.equal(lookups(tab).length, 1, 'duplicate press: still one lookup')
    assert.equal(pageView.openCalls.length, 0, 'nothing opened before the answer')
    pending.resolve(verifiedAnswer(alpha))
    await tab.settle()
    assert.deepEqual(pageView.openCalls, [{ projectId: alpha.id, sessionId: AU.sid.alpha, name: alpha.name, icon: alpha.icon }], 'opened once')
    assert.deepEqual([alerts(tab), zoneLines(tab).length], [[], 0], 'no line')
  })

  // R1 decision table: what the owner does while the lookup is in flight.
  const SUPERSEDE = [
    ['(a) the Default tile', async (tab) => tab.press(tileOf(tab, DEFAULT.id), 'Default tile'), true],
    ['(b) an archived tile', async (tab) => { await activate(tab, archivedDisclosure(tab, 1), 'Archived (1)'); await tab.press(projectEntryNode(tab, archived), archived.name) }, true],
    ['(c) the tab re-rendered for another session', async (tab) => tab.remount(alpha.projectSessionId), true],
    ['(c) another session then main again', async (tab) => { await tab.remount(alpha.projectSessionId); await tab.remount(FIXTURE.manager) }, true],
    ['(c) the tab unmounted', async (tab) => tab.unmount(), false],
  ]
  for (const [label, interleave, mounted] of SUPERSEDE) {
    caseTest('PTE-AU-02', label, 'R1 ST: Alpha\'s held lookup, then ' + label + ', then the lookup answers OK: openProjectSession is never called and no error line appears' + (mounted ? '' : ' (nothing rendered)'), async (c) => {
      const { tab, pageView } = await mainTab(c)
      const pending = await pressHeld(tab)
      await interleave(tab)
      pending.resolve(verifiedAnswer(alpha))
      await tab.settle()
      assert.deepEqual(pageView.openCalls, [], 'no openProjectSession for the stale lookup')
      assert.equal(lookups(tab).length, 1, 'no further lookup')
      if (mounted) assert.deepEqual([alerts(tab), zoneLines(tab).length], [[], 0], 'no error line: ' + show(alerts(tab)))
      else assert.deepEqual(findAll(tab.tree() ?? [], (n) => n.props?.role === AU.role.alert), [], 'nothing drawn after unmount')
    })
  }
  caseTest('PTE-AU-03', 'after a superseded lookup, a fresh press opens', 'R1 ST: held lookup → Default tile → stale answer (no open) → press Alpha again: a new lookup whose OK answer opens exactly once', async (c) => {
    const { tab, pageView } = await mainTab(c)
    const pending = await pressHeld(tab)
    await tab.press(tileOf(tab, DEFAULT.id), 'Default tile')
    pending.resolve(verifiedAnswer(alpha))
    await tab.settle()
    assert.equal(pageView.openCalls.length, 0, 'stale: nothing opened')
    tab.answer(TBUI.route.session, () => verifiedAnswer(alpha))
    await tab.press(tileOf(tab, alpha.id), 'Alpha tile again')
    assert.equal(lookups(tab).length, 2, 'a new lookup')
    assert.deepEqual(pageView.openCalls.map((t) => [t.projectId, t.sessionId]), [[alpha.id, AU.sid.alpha]], 'opened once')
  })

  // ================================================================ R2: one scope rule on a Project session board
  /** Alpha's Project session board, at Kid's place. */
  async function atKidOnAlpha(c) {
    const { tab } = await mainTab(c, { sessionId: alpha.projectSessionId })
    assert.equal(heading(tab), alpha.name, 'rooted at Alpha')
    await tab.press(tab.folder(kid.id), 'Kid folder')
    assert.equal(heading(tab), kid.name, 'Kid\'s place')
    return tab
  }
  caseTest('PTE-AU-04', '(a) library falls back to the root', 'R2 ST (a): on Alpha\'s session, Kid\'s library (Kid\'s, Alpha\'s, global procedures; New in Kid) → a frame moves Kid under Beta: the library shows Alpha\'s scope (Alpha\'s and global procedures, no Kid or Beta in its directory or groups, one New)', async (c) => {
    const tab = await atKidOnAlpha(c)
    await openLibrary(tab)
    assert.deepEqual(procIds(tab).sort(), [PROC.kid.id, PROC.alpha.id, PROC.global.id].sort(), 'Kid\'s library before the move')
    await tab.deliver(movedKid(tab, beta))
    assert.ok(tab.view.projects.some((p) => p.id === kid.id), 'Kid still exists')
    await assertAlphaLibrary(tab, 'after the move')
  })
  caseTest('PTE-AU-05', '(b) open draft closes', 'R2 ST (b): on Alpha\'s session, Kid\'s library → New procedure (editor on a draft in Kid) → a frame moves Kid under Beta: the editor closes, Alpha\'s library shows, and an alert line says "' + AU.copy.draftLeft + '"; nothing was saved', async (c) => {
    const tab = await atKidOnAlpha(c)
    await openLibrary(tab)
    const sent = []
    tab.answer(AU.route.procedure, (call) => { sent.push(call.json()); return { status: TBUI.http.ok, json: { ok: true } } })
    await tab.press(tab.action(AU.action.newProcedure)[0], 'New procedure')
    assert.ok(editorShown(tab), 'the editor is open')
    await tab.deliver(movedKid(tab, beta))
    assert.ok(!editorShown(tab), 'the editor closed')
    assert.ok(alerts(tab).includes(AU.copy.draftLeft), 'the not-saved line: ' + show(alerts(tab)))
    assert.deepEqual(sent, [], 'nothing saved')
    await assertAlphaLibrary(tab, 'after the draft closed')
  })
  caseTest('PTE-AU-06', '(c) flow leaves', 'R2 ST (c): on Alpha\'s session, Kid\'s task flow open (its step drawn) → a frame moves Kid under Beta: the flow screen is gone and the board place (Alpha, the root) shows', async (c) => {
    const tab = await atKidOnAlpha(c)
    const link = findAll(tab.byAttr(DIR.procedure, FIXTURE.id(FLOW_TASK)), (n) => n.props?.[HOOK.action] === DIR.action.taskProcedure)[0]
    await tab.press(link, 'the task\'s Procedure link')
    assert.ok(flowShown(tab), 'the flow is open')
    await tab.deliver(movedKid(tab, beta))
    assert.ok(!flowShown(tab), 'the flow is no longer shown')
    assert.equal(heading(tab), alpha.name, 'the board place shows (Alpha)')
  })
  caseTest('PTE-AU-07', 'main control: library and flow stay', 'R2 control on main (Home root, everything in scope): Kid\'s library, then Kid moved under Beta: still Kid\'s library (Kid\'s procedure listed, New in Kid); Kid\'s task flow open, Kid moved back under Alpha: the flow stays', async (c) => {
    const { tab } = await mainTab(c)
    await tab.openProject(kid.id)
    assert.equal(heading(tab), kid.name, 'Kid\'s place on main')
    const link = () => findAll(tab.byAttr(DIR.procedure, FIXTURE.id(FLOW_TASK)), (n) => n.props?.[HOOK.action] === DIR.action.taskProcedure)[0]
    await tab.press(link(), 'the task\'s Procedure link')
    assert.ok(flowShown(tab), 'the flow is open')
    await tab.deliver(movedKid(tab, beta))
    assert.ok(flowShown(tab), 'the flow stays after the move on main')
    await tab.deliver(movedKid(tab, alpha))
    assert.ok(flowShown(tab), 'and after the move back')
    await tab.press(tab.action(DIR.action.back)[0], 'Back')
    assert.equal(heading(tab), kid.name, 'Back to Kid')
    await openLibrary(tab)
    await tab.deliver(movedKid(tab, beta))
    assert.ok(procIds(tab).includes(PROC.kid.id), 'Kid\'s library stays on main: ' + show(procIds(tab)))
    assert.ok(!procIds(tab).includes(PROC.alpha.id), 'no longer under Alpha: Alpha\'s procedure not inherited: ' + show(procIds(tab)))
    assert.equal(await newScope(tab), kid.id, 'New still creates in Kid')
  })
  caseTest('PTE-AU-08', 'main control: deleted Project falls back to Home', 'R2 control on main: Kid\'s library, then a frame without Kid (deleted, with its procedure): Home\'s global library (titled "' + HOME.libraryTitle + '", only the global procedure listed, New creates global)', async (c) => {
    const { tab } = await mainTab(c)
    await tab.openProject(kid.id)
    await openLibrary(tab)
    assert.ok(procIds(tab).includes(PROC.kid.id), 'Kid\'s library')
    await tab.deliver(frameOf(ALL.filter((p) => p !== kid), [], Object.values(PROC).filter((p) => p !== PROC.kid)))
    assert.ok(visibleText(tab).includes(HOME.libraryTitle), 'Home\'s library title: ' + show(visibleText(tab)))
    assert.deepEqual(procIds(tab), [PROC.global.id], 'only the global procedure')
  })

  // After a fallback, New in the root's library opens a draft in the root's scope (not closed as out of scope).
  const FALLBACKS = [
    ['Alpha\'s session, Kid moved under Beta', async (c) => { const tab = await atKidOnAlpha(c); await openLibrary(tab); await tab.deliver(movedKid(tab, beta)); return tab }, alpha.id],
    ['main, Kid deleted', async (c) => { const { tab } = await mainTab(c); await tab.openProject(kid.id); await openLibrary(tab); await tab.deliver(frameOf(ALL.filter((p) => p !== kid), [], Object.values(PROC).filter((p) => p !== PROC.kid))); return tab }, null],
  ]
  for (const [label, reach, scope] of FALLBACKS) {
    caseTest('PTE-AU-11', label, 'R2 ST (' + label + '): in the fallback library, New opens the editor (no not-saved line) and Save creates in ' + (scope ?? 'the global scope'), {}, async (c) => {
      const tab = await reach(c)
      assert.equal(await newScope(tab), scope, 'New creates in the fallback scope')
      assert.ok(!alerts(tab).includes(AU.copy.draftLeft), 'no not-saved line: ' + show(alerts(tab)))
    })
  }

  // ================================================================ R3: blank session ids never match
  const blankAlphaSession = (projects) => projects.map((p) => (p.id === alpha.id ? { ...p, projectSessionId: '' } : p))
  const NULLS = [
    ['tab null, manager null', null, null, false, null],
    ['tab undefined, manager undefined', undefined, undefined, false, null],
    ['tab "", manager ""', '', '', false, null],
    ['tab "", manager set, Alpha\'s projectSessionId ""', '', FIXTURE.manager, true, null],
    ['control: tab on main', FIXTURE.manager, FIXTURE.manager, false, 'home'],
  ]
  for (const [label, sid, manager, blankAlpha, root] of NULLS) {
    caseTest('PTE-AU-09', label, 'R3 DT (' + label + '): ' + (root ? 'the board (Home) and one header entry button' : 'the tab shows the foreign note (no board data) and the header entry renders nothing'), async (c) => {
      const tab = await boardTab(c, { open: null })
      const w = tab.world
      // The frame's managerSessionId and the tab's sessionId under test (undefined included), kept for the tab's life
      // (each render asks renderEntry again).
      const stream = w.services[PAGE_STREAM.client]
      const subscribe = stream.subscribe
      stream.subscribe = (topic, sink) => subscribe(topic, { ...sink, frame: (frame) => sink.frame?.({ ...frame, managerSessionId: manager }) })
      const render = w.renderEntry
      w.renderEntry = (entry, props) => render(entry, { ...props, sessionId: sid })
      await tab.unmount()
      await tab.remount()
      const frame = frameOf()
      await tab.deliver(blankAlpha ? { ...frame, projects: blankAlphaSession(frame.projects) } : frame)
      const entry = w.entries(AU.header.slot).find((e) => e.options.id === AU.header.id || e.options.key === AU.header.id)
      assert.ok(entry, 'the header entry is registered')
      w.shim.mount('au-header', () => render(entry, { sessionId: sid }))
      await tab.settle()
      const headerButtons = findAll(w.shim.treeOf('au-header') ?? [], (n) => n.tag === HOOK.button)
      if (root) {
        assert.ok(projectsZone(tab), 'Home')
        assert.equal(headerButtons.length, 1, 'one header button')
      } else {
        assert.equal(tab.byAttr(AU.hook.foreign).length, 1, 'the foreign note')
        assert.deepEqual([tab.byAttr(V3.hook.project).length, tab.byAttr(HOOK.action).length], [0, 0], 'no board data or controls')
        assert.equal(headerButtons.length, 0, 'the header entry renders nothing')
      }
      w.shim.unmountRoot('au-header')
    })
  }

  // ================================================================ R4: Retry start from a Home tile
  const RETRY_FAILS = [
    ['refused with a code', () => refused(TBUI.code.deleting)],
    ['503 with a code', () => refused(TBUI.code.sessionUnavailable, TBUI.http.unavailable)],
    ['ok false without code', () => ({ status: TBUI.http.ok, json: { ok: false } })],
    ['malformed body', () => ({ status: TBUI.http.ok, text: 'not json' })],
    ['network failure', () => 'reject'],
  ]
  for (const [label, answer] of RETRY_FAILS) {
    caseTest('PTE-AU-10', label, 'R4 ST (' + label + '): the Start failed tile\'s line offers a "' + AU.copy.retryStart + '" button [data-fishball-action=' + AU.action.retryStart + ']; it POSTs project/start with {projectId} only; the failed retry\'s new line still offers the same Retry start, which posts the same body again', async (c) => {
      const { tab } = await mainTab(c)
      await tab.press(tileOf(tab, failed.id), failed.name)
      const retry = () => {
        const [button, more] = tab.action(AU.action.retryStart, zoneLines(tab))
        assert.ok(button && !more, 'one Retry start in the line: ' + show(zoneLines(tab).map((n) => norm(textOf(n)))))
        assert.deepEqual([button.tag, norm(textOf(button))], ['button', AU.copy.retryStart], 'a native Retry start button')
        return button
      }
      tab.answer(TBUI.route.start, answer)
      const body = { method: 'POST', path: TBUI.route.start, body: { projectId: failed.id } }
      await tab.press(retry(), 'Retry start')
      assert.deepEqual(callsTo(tab, TBUI.route.start).map(callShape), [body], 'one start POST with {projectId} only')
      assert.ok(alerts(tab).length > 0, 'a failure line')
      await tab.press(retry(), 'Retry start after the failure')
      assert.deepEqual(callsTo(tab, TBUI.route.start).map(callShape), [body, body], 'the same body again')
      retry()
      assert.equal(lookups(tab).length, 0, 'no Project-session lookup')
    })
  }
  // ================================================================ R5: the procedure editor is gated on the draft's owning Project
  // Alpha → Parent → Deep (plus the separate root Beta) on Alpha's session; one procedure per scope, opened in Deep's library.
  const sub = tbuiProject('p_au_sub', 'Parent audit', { parent: alpha, icon: 'book' })
  const deep = tbuiProject('p_au_deep', 'Deep audit', { parent: sub, icon: 'book' })
  const SUB_PROC = Object.freeze({ global: PROC.global, alpha: PROC.alpha, sub: proc('pr_au_sub', sub), deep: proc('pr_au_deep', deep) })
  const editedName = 'fbtest audit edited unsaved'
  const nameField = (tab) => tab.byAttr(AU.hook.field, AU.field.name)[0]
  /** The frame after re-parenting: `moves` maps a Project id to its new parent; every project_path follows the new chain. */
  function reparented(tab, moves) {
    const parentOf = new Map(tab.view.projects.map((p) => [p.id, p.id in moves ? moves[p.id].id : p.parent_project_id]))
    const nameOf = new Map(tab.view.projects.map((p) => [p.id, p.name]))
    const pathOf = (id) => (parentOf.get(id) ? pathOf(parentOf.get(id)) + V3.separator : '') + nameOf.get(id)
    return { ...tab.view, revision: (tab.view.revision ?? 1) + 1, projects: tab.view.projects.map((p) => ({ ...p, parent_project_id: parentOf.get(p.id), project_path: pathOf(p.id) })) }
  }
  /** Alpha's session at Deep's library (Deep's own, Parent's, Alpha's and global procedures), with `flow` open and its name edited (unsaved). */
  async function editInDeep(c, flow) {
    const { tab } = await mainTab(c, { sessionId: alpha.projectSessionId, frame: tbuiFrame([], [DEFAULT, alpha, beta, sub, deep], { procedures: Object.values(SUB_PROC) }) })
    await tab.press(tab.folder(sub.id), 'Parent folder')
    await tab.press(tab.folder(deep.id), 'Deep folder')
    assert.equal(heading(tab), deep.name, 'Deep\'s place')
    await openLibrary(tab)
    assert.deepEqual(procIds(tab).sort(), Object.values(SUB_PROC).map((p) => p.id).sort(), 'Deep\'s library: own, each ancestor\'s and global procedures')
    const sent = []
    tab.answer(AU.route.procedure, (call) => { sent.push(call.json()); return { status: TBUI.http.ok, json: { ok: true } } })
    await tab.press(tab.byAttr(DIR.procedure, flow.id)[0], 'the procedure ' + flow.id)
    assert.ok(editorShown(tab), 'the editor is open on ' + flow.id)
    await tab.type(nameField(tab), editedName)
    assert.equal(inputValue(nameField(tab)), editedName, 'the name is edited')
    return { tab, sent }
  }
  caseTest('PTE-AU-12', 'inherited draft whose owner left closes', 'R5 ST: on Alpha\'s session, Parent\'s procedure opened in Deep\'s library and renamed (unsaved) → a frame makes Deep a direct child of Alpha and moves Parent under Beta: the editor is gone, the library shows (without Parent\'s procedure), the alert line says "' + AU.copy.draftLeft + '", no Save or name field is reachable and nothing was saved', async (c) => {
    const { tab, sent } = await editInDeep(c, SUB_PROC.sub)
    await tab.deliver(reparented(tab, { [deep.id]: alpha, [sub.id]: beta }))
    assert.ok(!editorShown(tab), 'the editor closed')
    assert.ok(alerts(tab).includes(AU.copy.draftLeft), 'the not-saved line: ' + show(alerts(tab)))
    assert.ok(tab.action(AU.action.newProcedure).length === 1, 'the library shows')
    assert.ok(!procIds(tab).includes(SUB_PROC.sub.id), 'Parent\'s procedure is no longer listed: ' + show(procIds(tab)))
    assert.deepEqual([tab.action(AU.action.saveProcedure).length, nameField(tab)], [0, undefined], 'no Save and no name field')
    assert.ok(!visibleText(tab).includes(editedName), 'the edited name is not shown')
    assert.deepEqual(sent, [], 'nothing saved')
  })
  // The draft's owner stays in scope while the library's Project (Deep) leaves: the editor keeps the unsaved edit.
  const STAYS = [
    ['PTE-AU-13', 'Alpha\'s draft stays when Deep leaves', SUB_PROC.alpha],
    ['PTE-AU-14', 'global draft stays when Deep leaves', SUB_PROC.global],
  ]
  for (const [id, label, flow] of STAYS) {
    caseTest(id, label, 'R5 ST: on Alpha\'s session, ' + flow.id + ' opened in Deep\'s library and renamed (unsaved) → a frame moves Deep under Beta: the editor stays with the edited name and its Save, no not-saved line, nothing saved', async (c) => {
      const { tab, sent } = await editInDeep(c, flow)
      await tab.deliver(reparented(tab, { [deep.id]: beta }))
      assert.ok(editorShown(tab), 'the editor stays')
      assert.equal(inputValue(nameField(tab)), editedName, 'the unsaved name is kept')
      assert.equal(tab.action(AU.action.saveProcedure).length, 1, 'Save is still offered')
      assert.ok(!alerts(tab).includes(AU.copy.draftLeft), 'no not-saved line: ' + show(alerts(tab)))
      assert.deepEqual(sent, [], 'nothing saved')
    })
  }
}

registerProjectEntryAudit()
