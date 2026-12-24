// Project entry audit (taskboard-project-entry, the lead's audit requirements R2, R3, R5), written from the requirements
// alone (black-box over the rendered Task board tab): on main's board the procedure library, the editor (gated on its
// draft's owning Project) and a task's flow follow their Project as it moves or goes; blank session ids never match a
// session. EP / BVA / DT / ST.
import assert from 'node:assert/strict'
import { caseTest } from 'fishball-test-helpers/cases'
import { findAll, textOf } from 'fishball-test-helpers/react-shim'
import { DIR, FIXTURE, HOME, HOOK, PAGE_STREAM, V3 } from './view/constants.mjs'
import { boardTab, task } from './view/page.mjs'
import { TBUI } from './view/tbui-constants.mjs'
import { installPageView, tbuiFrame, tbuiProject } from './view/tbui-page.mjs'
import { inputValue, norm, show, visibleText } from './view/tbui-readers.mjs'
import { onHome } from './view/board-readers.mjs'

/** The requirements' contract (hooks, actions, copy); test data, not read from the client. */
const AU = Object.freeze({
  hook: Object.freeze({
    foreign: 'data-fishball-foreign', editor: 'data-fishball-procedure-editor',
    step: 'data-fishball-step', field: 'data-fishball-field',
  }),
  field: Object.freeze({ name: 'name' }),
  action: Object.freeze({ newProcedure: 'new-procedure', saveProcedure: 'save-procedure' }),
  copy: Object.freeze({
    draftLeft: 'Not saved: this procedure\'s Project moved out of this board, so the open draft was closed.',
  }),
  role: Object.freeze({ alert: 'alert', status: 'status' }),
  header: Object.freeze({ slot: 'conversation.session.header.actions', id: 'fishball-taskboard' }),
  route: Object.freeze({ procedure: '/api/fishball-taskboard/procedure' }),
})

// ------------------------------------------------------------------------------- the fixture (test data)
const DEFAULT = tbuiProject(TBUI.defaultId, TBUI.defaultName, { isDefault: true, icon: 'folder' })
const alpha = tbuiProject('p_au_alpha', 'Alpha audit', { icon: 'rocket', running: true })
const beta = tbuiProject('p_au_beta', 'Beta audit', { icon: 'flag' })
const kid = tbuiProject('p_au_kid', 'Kid audit', { parent: alpha, icon: 'book' })
const ALL = [DEFAULT, alpha, beta, kid]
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
const alerts = (tab) => tab.lines(AU.role.alert).map(norm)
const heading = (tab) => norm(textOf(findAll(tab.tree() ?? [], (n) => n.tag === 'h2')[0] ?? { children: [] }))
const procIds = (tab) => tab.byAttr(DIR.procedure).map((n) => String(n.props[DIR.procedure]))
const editorShown = (tab) => tab.byAttr(AU.hook.editor).length > 0
const flowShown = (tab) => tab.byAttr(AU.hook.step).length > 0
const movedKid = (tab, parent) => ({ ...tab.view, revision: (tab.view.revision ?? 1) + 1, projects: tab.view.projects.map((p) => (p.id === kid.id ? { ...p, parent_project_id: parent.id, project_path: parent.name + V3.separator + kid.name } : p)) })

async function mainTab(c, frame = frameOf()) {
  const tab = await boardTab(c, { open: null })
  installPageView(tab)
  await tab.deliver(frame)
  return tab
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
export function registerProjectEntryAudit() {
  // ================================================================ R2: one scope rule
  caseTest('PTE-AU-07', 'main control: library and flow stay', 'R2 control on main (Home root, everything in scope): Kid\'s library, then Kid moved under Beta: still Kid\'s library (Kid\'s procedure listed, New in Kid); Kid\'s task flow open, Kid moved back under Alpha: the flow stays', async (c) => {
    const tab = await mainTab(c)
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
    const tab = await mainTab(c)
    await tab.openProject(kid.id)
    await openLibrary(tab)
    assert.ok(procIds(tab).includes(PROC.kid.id), 'Kid\'s library')
    await tab.deliver(frameOf(ALL.filter((p) => p !== kid), [], Object.values(PROC).filter((p) => p !== PROC.kid)))
    assert.ok(visibleText(tab).includes(HOME.libraryTitle), 'Home\'s library title: ' + show(visibleText(tab)))
    assert.deepEqual(procIds(tab), [PROC.global.id], 'only the global procedure')
  })

  // After a fallback, New in the root's library opens a draft in the root's scope (not closed as out of scope).
  caseTest('PTE-AU-11', 'main, Kid deleted', 'R2 ST (Kid\'s library on main, then Kid deleted): in the fallback library, New opens the editor (no not-saved line) and Save creates in the global scope', async (c) => {
    const tab = await mainTab(c)
    await tab.openProject(kid.id)
    await openLibrary(tab)
    await tab.deliver(frameOf(ALL.filter((p) => p !== kid), [], Object.values(PROC).filter((p) => p !== PROC.kid)))
    assert.equal(await newScope(tab), null, 'New creates in the global scope')
    assert.ok(!alerts(tab).includes(AU.copy.draftLeft), 'no not-saved line: ' + show(alerts(tab)))
  })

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
        assert.ok(onHome(tab), 'Home')
        assert.equal(headerButtons.length, 1, 'one header button')
      } else {
        assert.equal(tab.byAttr(AU.hook.foreign).length, 1, 'the foreign note')
        assert.equal(tab.byAttr(HOOK.action).length, 0, 'no controls')
        assert.equal(headerButtons.length, 0, 'the header entry renders nothing')
      }
      w.shim.unmountRoot('au-header')
    })
  }

  // ================================================================ R5: the procedure editor is gated on the draft's owning Project
  // Alpha → Parent → Deep on main's board; one procedure per scope, opened in Deep's library.
  const sub = tbuiProject('p_au_sub', 'Parent audit', { parent: alpha, icon: 'book' })
  const deep = tbuiProject('p_au_deep', 'Deep audit', { parent: sub, icon: 'book' })
  const SUB_PROC = Object.freeze({ global: PROC.global, alpha: PROC.alpha, sub: proc('pr_au_sub', sub), deep: proc('pr_au_deep', deep) })
  const editedName = 'fbtest audit edited unsaved'
  const nameField = (tab) => tab.byAttr(AU.hook.field, AU.field.name)[0]
  /** Main's board at Deep's library (Deep's own, Parent's, Alpha's and global procedures), with `flow` open and its name edited (unsaved). */
  async function editInDeep(c, flow) {
    const tab = await mainTab(c, tbuiFrame([], [DEFAULT, alpha, sub, deep], { procedures: Object.values(SUB_PROC) }))
    await tab.openProject(deep.id)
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
  caseTest('PTE-AU-12', 'inherited draft whose owner left closes', 'R5 ST: on main, Parent\'s procedure opened in Deep\'s library and renamed (unsaved) → a frame makes Deep a direct child of Alpha, Parent gone: the editor is gone, the library shows (without Parent\'s procedure), the alert line says "' + AU.copy.draftLeft + '", no Save or name field is reachable and nothing was saved', async (c) => {
    const { tab, sent } = await editInDeep(c, SUB_PROC.sub)
    await tab.deliver(tbuiFrame([], [DEFAULT, alpha, { ...deep, parent: alpha }], { revision: 2, procedures: [SUB_PROC.global, SUB_PROC.alpha, SUB_PROC.deep] }))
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
    caseTest(id, label, 'R5 ST: on main, ' + flow.id + ' opened in Deep\'s library and renamed (unsaved) → a frame without Deep: the editor stays with the edited name and its Save, no not-saved line, nothing saved', async (c) => {
      const { tab, sent } = await editInDeep(c, flow)
      await tab.deliver(tbuiFrame([], [DEFAULT, alpha, sub], { revision: 2, procedures: [SUB_PROC.global, SUB_PROC.alpha, SUB_PROC.sub] }))
      assert.ok(editorShown(tab), 'the editor stays')
      assert.equal(inputValue(nameField(tab)), editedName, 'the unsaved name is kept')
      assert.equal(tab.action(AU.action.saveProcedure).length, 1, 'Save is still offered')
      assert.ok(!alerts(tab).includes(AU.copy.draftLeft), 'no not-saved line: ' + show(alerts(tab)))
      assert.deepEqual(sent, [], 'nothing saved')
    })
  }
}

registerProjectEntryAudit()
