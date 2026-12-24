/**
 * Where the keyboard goes when a dialog of the Task board closes or an owner's write moves the board to another place, from the
 * requirements alone, in a real Chromium with the board hosted in the main DSH's iframe (view/live-board.mjs). The browser's own
 * rules are what these rows are about, so none is modelled but DFH-ST-04's activeElement (LEFT): everything outside an open modal dialog is inert and refuses focus(),
 * close() ends that and restores the focus natively, removing an open dialog restores nothing, and React runs a layout effect's
 * cleanup before it removes the nodes.
 * Techniques: decision table (which dialog x how it is closed), ST (press, go out, answer, frame), EP (which write and place).
 */
import assert from 'node:assert/strict'
import { after } from 'node:test'
import { BROWSER, chromeBinary } from 'fishball-test-helpers/browser'
import { caseTest } from 'fishball-test-helpers/cases'
import { AUTO_JUDGE, FIXTURE, HOME, Q } from './view/constants.mjs'
import { hostedBoard, stopLiveBoard } from './view/live-board.mjs'
import { task } from './view/page.mjs'
import { DEFAULT, LIBRARY, docs, release, shelf } from './view/project-sessions.mjs'
import { TBUI } from './view/tbui-constants.mjs'
import { tbuiFrame } from './view/tbui-page.mjs'

after(stopLiveBoard)
const action = (name) => '[data-fishball-action="' + name + '"]'
const field = (name) => '[data-fishball-field="' + name + '"]'
const opens = (hook, id) => '[' + hook + '="' + id + '"]'
const PROCEDURE_HOOK = 'data-fishball-procedure'
const ACTION = Object.freeze({
  archive: 'archive-project', confirmArchive: 'confirm-archive-project', title: 'rename-project', more: 'more-project',
  deleteProject: 'delete-project', confirmDelete: 'confirm-delete-project', cancel: 'cancel',
  procedures: 'procedures', create: 'new-procedure', save: 'save-procedure', deleteProcedure: 'delete-procedure', confirmDeleteProcedure: 'confirm-delete-procedure',
})
const ROUTE = Object.freeze({ archive: TBUI.route.archive, project: TBUI.route.delete, procedure: AUTO_JUDGE.route })
const heading = (name) => 'h2 "' + name + '"'
const PROJECTS = Object.freeze([DEFAULT, release, docs, shelf])
const frameOf = (revision = 1, projects = PROJECTS, procedures = [LIBRARY]) => ({ ...tbuiFrame([], projects, { revision, procedures }), managerSessionId: FIXTURE.manager })
const ok = (body) => ({ json: { ok: true, revision: 2, ...body } })
const destination = { id: TBUI.defaultId, project_path: TBUI.defaultName }
const previewOf = (project) => ok({ preview: { id: project.id, project_path: project.name, project_ids: [project.id], projects: 1, procedures: 0, tasks: 0, sessions: 0, destination, confirm_token: 'fbtest-token' } })
const deletedOf = (project) => ok({ deleted: { operation_id: 'fbtest-op', id: project.id, project_path: project.name, removed_project_ids: [project.id], task_ids: [], destination, sessions: [] } })

// ------------------------------------------------------------------------------- the presses that open each dialog or editor
const openArchive = (b) => b.click(action(ACTION.archive))
/** Delete asks the server for its preview first; the dialog shows it. */
async function askDelete(b, project) { await b.click(action(ACTION.deleteProject)); await b.ask('answer', ROUTE.project, previewOf(project)) }
async function deleteFromMenu(b, project) { await b.click(action(ACTION.more)); await askDelete(b, project) }
/** The page's sidebar is the one list of Projects: an archived one, or one with no session of its own, opens on main's board. */
const toProject = (project) => async (b) => { await b.goCompose(); await b.ask('openProject', project.id) }
const toShelf = toProject(shelf)
async function toEditor(b) { await b.click(action(ACTION.procedures)); await b.click(opens(PROCEDURE_HOOK, LIBRARY.id)) }
async function openProcedureDelete(b) { await toEditor(b); await b.click(action(ACTION.deleteProcedure)) }
const board = (c, sessionId) => hostedBoard(c, { sessionId, frame: frameOf() })
const noBrowser = (c) => { if (chromeBinary()) return false; c.skip(BROWSER.skipNoChrome); return true }

// ================================================================ a dialog closed without its write
const IN_DIALOG = 'keydown in the dialog'
/** The ways out: [label, the presses, what the page hears of an Escape]. With nothing focused the browser's own cancel event is the only word of it. */
const WAYS = Object.freeze({
  cancel: ['Cancel clicked', (b) => b.click('dialog ' + action(ACTION.cancel)), []],
  enter: ['Enter on Cancel', (b) => b.enter(), []],
  escape: ['Escape on a button', (b) => b.escape()],
  native: ['Escape with no button focused', async (b) => { await b.ask('blur'); await b.escape() }, ['keydown outside it', 'cancel']],
})
/** The dialogs: [label, the session, the presses that open it, the control that must have the focus after, whether Enter there opens it again, the ways out]. */
const DIALOGS = Object.freeze([
  ['Archive', release.projectSessionId, openArchive, ACTION.archive, [WAYS.cancel, WAYS.enter, WAYS.escape, WAYS.native]],
  ['Delete of an archived Project', FIXTURE.manager, async (b) => { await toShelf(b); await askDelete(b, shelf) }, ACTION.deleteProject, [WAYS.cancel, WAYS.escape]],
  ['Delete of a Project from its menu', release.projectSessionId, (b) => deleteFromMenu(b, release), ACTION.more, [WAYS.cancel, WAYS.escape]],
  ['Delete of a procedure', FIXTURE.manager, openProcedureDelete, ACTION.deleteProcedure, [WAYS.cancel, WAYS.escape]],
])
for (const [label, sessionId, open, trigger, ways] of DIALOGS) {
  for (const [way, leave, hears] of ways) {
    caseTest('DFH-DT-01', label + ', ' + way, label + ' dialog x ' + way + ' → the dialog is gone, nothing is sent and the keyboard is on ' + trigger, async (c) => {
      if (noBrowser(c)) return
      const b = await board(c, sessionId)
      await open(b)
      assert.equal(await b.ask('dialogOpen'), true, 'precondition: the modal dialog is open')
      const sent = await b.ask('sent')
      await leave(b)
      const heard = await b.ask('heard')
      if (hears) assert.deepEqual(heard, hears, 'precondition: how the page heard the way out')
      else assert.equal(heard[0], IN_DIALOG, 'precondition: Escape is pressed in the dialog')
      assert.deepEqual({ open: await b.ask('dialogOpen'), sent: await b.ask('sent') - sent, focus: await b.ask('focusName') }, { open: false, sent: 0, focus: trigger })
    })
  }
}

// ================================================================ a finished write, with the page focused or the owner in the main DSH
const NAMED = Object.freeze({ ...LIBRARY, id: 'pr_fbtest_new', name: 'fbtest new flow' })
const editedLibrary = Object.freeze({ ...LIBRARY, version: 2, name: LIBRARY.name + ' b' })
const without = (project) => PROJECTS.filter((p) => p !== project)
/** The writes: [label, the session, the presses that send it, its route, its answer, the frame with the change, the place after the answer, what has the focus there when the page has it]. */
const WRITES = Object.freeze([
  ['Archive', release.projectSessionId, async (b) => { await openArchive(b); await b.click(action(ACTION.confirmArchive)) }, ROUTE.archive,
    ok({ projectId: release.id, sessions: [] }), frameOf(2, PROJECTS.map((p) => (p === release ? { ...p, archived: true } : p))), release.name, ACTION.title],
  ['(a) Delete of an archived Project, on main', FIXTURE.manager, async (b) => { await toShelf(b); await askDelete(b, shelf); await b.click(action(ACTION.confirmDelete)) }, ROUTE.project,
    deletedOf(shelf), frameOf(2, without(shelf)), DEFAULT.name, heading(DEFAULT.name)],
  ['(a) Delete of a child Project, on main', FIXTURE.manager, async (b) => { await toProject(docs)(b); await deleteFromMenu(b, docs); await b.click(action(ACTION.confirmDelete)) }, ROUTE.project,
    deletedOf(docs), frameOf(2, without(docs)), release.name, heading(release.name)],
  ['(a) Delete of a Project, on its own board', release.projectSessionId, async (b) => { await deleteFromMenu(b, release); await b.click(action(ACTION.confirmDelete)) }, ROUTE.project,
    deletedOf(release), frameOf(2, [DEFAULT, shelf]), release.name, ACTION.more],
  ['(b) Save of a new procedure', FIXTURE.manager, async (b) => { await b.click(action(ACTION.procedures)); await b.click(action(ACTION.create)); await b.click(field('name')); await b.type(NAMED.name); await b.click(action(ACTION.save)) }, ROUTE.procedure,
    ok({ procedure: NAMED }), frameOf(2, PROJECTS, [LIBRARY, NAMED]), HOME.libraryTitle, heading(HOME.libraryTitle)],
  ['(c) Save of an edited procedure', FIXTURE.manager, async (b) => { await toEditor(b); await b.click(field('name')); await b.type(' b'); await b.click(action(ACTION.save)) }, ROUTE.procedure,
    ok({ procedure: editedLibrary }), frameOf(2, PROJECTS, [editedLibrary]), HOME.libraryTitle, heading(HOME.libraryTitle)],
  ['(d) Delete of a procedure', FIXTURE.manager, async (b) => { await openProcedureDelete(b); await b.click(action(ACTION.confirmDeleteProcedure)) }, ROUTE.procedure,
    ok({ deleted: { id: LIBRARY.id } }), frameOf(2, PROJECTS, []), HOME.libraryTitle, heading(HOME.libraryTitle)],
])
for (const [label, sessionId, send, route, answer, next, place, inside] of WRITES) {
  const sent = async (c) => {
    const b = await board(c, sessionId)
    await send(b)
    assert.equal(await b.ask('waiting', route), 1, 'precondition: the write runs')
    return b
  }
  caseTest('DFH-ST-01', label + ', page focused', label + ' answered with the page focused → ' + place + ' is on screen and the focus is on ' + inside, async (c) => {
    if (noBrowser(c)) return
    const b = await sent(c)
    await b.ask('answer', route, answer)
    assert.deepEqual({ open: await b.ask('dialogOpen'), place: await b.ask('place'), focus: await b.ask('focusName') }, { open: false, place, focus: inside })
  })
  caseTest('DFH-ST-02', label + ', owner in the main DSH', label + ' confirmed, then the owner types in the main DSH before the answer → ' + place + ' is on screen, no focus() takes effect in the page and the outer box keeps the focus and every key', async (c) => {
    if (noBrowser(c)) return
    const b = await sent(c)
    await b.goOut()
    await b.type('a')
    await b.ask('answer', route, answer)
    const shown = await b.ask('place')
    await b.type('b')
    await b.ask('deliver', next)
    await b.type('c')
    assert.deepEqual({ place: shown, takenAway: await b.ask('takenAway'), outer: await b.outer() }, { place, takenAway: [], outer: { text: 'abc', focused: true } })
  })
}

// ================================================================ the focused control goes with a delete or a live update
const NOWHERE = 'body'
const cards = (revision, ...tasks) => ({ ...tbuiFrame(tasks, PROJECTS, { revision }), managerSessionId: FIXTURE.manager })
const card = (n, more) => task(n, { project: release, ...more })
const quote = opens(Q.hook.quote, FIXTURE.id(1))
const quoted = (b) => b.ask('textOf', quote)
/** What goes under the focus: [label, the first frame, the presses that put the focus there, whether it is there, what takes it away]. */
const GOING = Object.freeze([
  ['Cancel, of a Project delete under way', frameOf(), async (b) => { await deleteFromMenu(b, release); await b.click(action(ACTION.confirmDelete)); await b.tab() },
    async (b) => await b.ask('waiting', ROUTE.project) === 1 && await b.ask('focusName') === ACTION.cancel, (b) => b.ask('answer', ROUTE.project, deletedOf(release))],
  ['a card\'s button, the card removed', cards(1, card(1), card(2)), (b) => b.click(quote), async (b) => (await quoted(b)).focused, (b) => b.ask('deliver', cards(2, card(2)))],
  ['a card\'s button, the card moved', cards(1, card(1), card(2)), (b) => b.click(quote), async (b) => (await quoted(b)).focused, (b) => b.ask('deliver', cards(2, card(1, { status: 'blocked', version: 2 }), card(2)))],
])
/** What the frame's activeElement is once the owner has left it: Chromium's own body, or the control still (the HTML standard's, modelled). */
const LEFT = Object.freeze([['activeElement forgotten', async () => {}, () => NOWHERE], ['activeElement kept', (b) => b.ask('keepActive'), (name) => name]])
for (const [label, frame, focus, there, take] of GOING) {
  const focused = async (c) => {
    const b = await hostedBoard(c, { sessionId: release.projectSessionId, frame })
    await focus(b)
    assert.equal(await there(b), true, 'precondition: the focus is on ' + label)
    return b
  }
  caseTest('DFH-ST-03', label + ', page focused', 'the page focused on ' + label + ' → the focus does not end on nothing', async (c) => {
    if (noBrowser(c)) return
    const b = await focused(c)
    await take(b)
    assert.notEqual(await b.ask('focusName'), NOWHERE)
  })
  for (const [left, prepare, activeIn] of LEFT) {
    caseTest('DFH-ST-04', label + ', owner in the main DSH, ' + left, 'the page last focused on ' + label + ' (' + left + '), then the owner types in the main DSH → no focus() takes effect in the page and the outer box keeps the focus and every key', async (c) => {
      if (noBrowser(c)) return
      const b = await focused(c)
      const name = await b.ask('focusName')
      await prepare(b)
      await b.goOut()
      await b.type('a')
      assert.equal(await b.ask('focusName'), activeIn(name), 'precondition: the frame\'s activeElement')
      await take(b)
      await b.type('b')
      assert.deepEqual({ takenAway: await b.ask('takenAway'), outer: await b.outer() }, { takenAway: [], outer: { text: 'ab', focused: true } })
    })
  }
}

// ================================================================ a dialog that an answer opens (Delete project's preview)
/** The boards a Project is deleted on: [label, the session, the way to its page, the press that asks for its preview, the Project, the control that has the focus after Escape]. */
const ASKED = Object.freeze([
  ['a Project from its menu', release.projectSessionId, async () => {}, async (b) => { await b.click(action(ACTION.more)); await b.click(action(ACTION.deleteProject)) }, release, ACTION.more],
  ['an archived Project', FIXTURE.manager, toShelf, (b) => b.click(action(ACTION.deleteProject)), shelf, ACTION.deleteProject],
])
const BACK = Object.freeze([['a click', (b) => b.goCompose()], ['Tab', (b) => b.tab()]])
const asked = async (c, sessionId, arrive, ask) => {
  const b = await board(c, sessionId)
  await arrive(b)
  await ask(b)
  assert.equal(await b.ask('waiting', ROUTE.project), 1, 'precondition: the preview is asked for')
  return b
}
for (const [label, sessionId, arrive, ask, project, trigger] of ASKED) {
  for (const [way, back] of BACK) {
    caseTest('DFH-ST-05', label + ', back with ' + way, 'Delete of ' + label + ' pressed, then the owner types in the main DSH before the preview arrives → the outer box keeps the focus and every key and the confirmation is dropped, also back with ' + way + '; Delete pressed again opens it with the focus on Cancel; Escape returns the focus', async (c) => {
      if (noBrowser(c)) return
      const b = await asked(c, sessionId, arrive, ask)
      await b.goOut()
      await b.type('a')
      await b.ask('answer', ROUTE.project, previewOf(project))
      await b.type('b')
      assert.deepEqual({ open: await b.ask('dialogOpen'), takenAway: await b.ask('takenAway'), outer: await b.outer() }, { open: false, takenAway: [], outer: { text: 'ab', focused: true } })
      await back(b)
      assert.equal(await b.ask('dialogOpen'), false, 'back')
      await ask(b)
      await b.ask('answer', ROUTE.project, previewOf(project))
      assert.deepEqual({ open: await b.ask('dialogOpen'), focus: await b.ask('focusName') }, { open: true, focus: ACTION.cancel })
      await b.escape()
      assert.deepEqual({ open: await b.ask('dialogOpen'), focus: await b.ask('focusName') }, { open: false, focus: trigger })
    })
  }
  caseTest('DFH-ST-06', label + ', another tab of the column', 'Delete of ' + label + ' pressed; the column shows another tab → no dialog opens, the page still takes clicks and keys, and showing the board again opens nothing', async (c) => {
    if (noBrowser(c)) return
    const b = await asked(c, sessionId, arrive, ask)
    await b.ask('display', false)
    await b.ask('answer', ROUTE.project, previewOf(project))
    await b.goCompose()
    await b.type('a')
    assert.deepEqual({ open: await b.ask('dialogOpen'), composer: await b.composer() }, { open: false, composer: { text: 'a', focused: true } })
    await b.ask('display', true)
    assert.equal(await b.ask('dialogOpen'), false)
  })
}
/** The click that brings the owner back does something else: [label, the session, the way to the page, what is clicked, the title of the dialog open then, the way back]. */
const goBack = (b) => b.click(action('back'))
for (const [label, sessionId, arrive, press, dialog, leave] of [
  ['another Project in the sidebar', FIXTURE.manager, toProject(release), toProject(docs), null, toProject(release)],
  ['Procedures', release.projectSessionId, async () => {}, (b) => b.click(action(ACTION.procedures)), null, goBack],
  ['Archive', release.projectSessionId, async () => {}, (b) => b.click(action(ACTION.archive)), 'Archive', (b) => b.escape()],
]) {
  caseTest('DFH-ST-09', label, 'Delete of a Project pressed, its preview arrives while the owner is in the main DSH; the click that brings them back is on ' + label + ' → no Delete confirmation, there or later', async (c) => {
    if (noBrowser(c)) return
    const [, , , ask, project] = ASKED[0]
    const b = await asked(c, sessionId, arrive, ask)
    await b.goOut()
    await b.ask('answer', ROUTE.project, previewOf(project))
    await press(b)
    const titles = await b.ask('dialogTitles')
    assert.equal(titles.length, dialog ? 1 : 0, JSON.stringify(titles))
    if (dialog) assert.ok(titles[0].startsWith(dialog), titles[0])
    await leave(b)
    assert.deepEqual(await b.ask('dialogTitles'), [], 'back on the page')
  })
}

// ================================================================ a dialog closed by a refusal, or after its button went
const refusedWrite = Object.freeze({ status: 409, json: { ok: false, code: 'fbtest-refused' } })
for (const [label, sessionId, send, route, trigger] of [
  ['Archive', release.projectSessionId, async (b) => { await openArchive(b); await b.click(action(ACTION.confirmArchive)) }, ROUTE.archive, ACTION.archive],
  ['Delete of a procedure', FIXTURE.manager, async (b) => { await openProcedureDelete(b); await b.click(action(ACTION.confirmDeleteProcedure)) }, ROUTE.procedure, ACTION.deleteProcedure],
  ['Delete of a Project', release.projectSessionId, async (b) => { await deleteFromMenu(b, release); await b.click(action(ACTION.confirmDelete)) }, ROUTE.project, ACTION.more],
]) {
  caseTest('DFH-ST-07', label + ', refused', label + ' confirmed and refused with the page focused → the dialog is gone and the focus is on ' + trigger, async (c) => {
    if (noBrowser(c)) return
    const b = await board(c, sessionId)
    await send(b)
    await b.ask('answer', route, refusedWrite)
    assert.deepEqual({ open: await b.ask('dialogOpen'), focus: await b.ask('focusName') }, { open: false, focus: trigger })
  })
}
for (const [way, leave] of [WAYS.cancel, WAYS.escape]) {
  caseTest('DFH-ST-08', 'Archive, archived elsewhere, ' + way, 'the Archive dialog is open and the Project is archived in another tab, so its button goes; ' + way + ' → the focus is on the board\'s heading', async (c) => {
    if (noBrowser(c)) return
    const b = await board(c, release.projectSessionId)
    await openArchive(b)
    await b.ask('deliver', frameOf(2, PROJECTS.map((p) => (p === release ? { ...p, archived: true } : p))))
    await leave(b)
    assert.deepEqual({ open: await b.ask('dialogOpen'), focus: await b.ask('focusName') }, { open: false, focus: heading(release.name) })
  })
}

// ================================================================ a dialog closed while its write runs, or behind a hidden board
for (const [label, sessionId, open, confirm, title] of [
  ['Archive', release.projectSessionId, openArchive, ACTION.confirmArchive, release.name],
  ['Delete of a procedure', FIXTURE.manager, openProcedureDelete, ACTION.confirmDeleteProcedure, null],
]) {
  caseTest('DFH-ST-10', label, label + ' confirmed, then Cancel while it runs: the button that opened the dialog is disabled → the focus is on the heading, not on nothing', async (c) => {
    if (noBrowser(c)) return
    const b = await board(c, sessionId)
    await open(b)
    await b.click(action(confirm))
    await b.click('dialog ' + action(ACTION.cancel))
    const focus = await b.ask('focusName')
    assert.equal(await b.ask('dialogOpen'), false)
    if (title) assert.equal(focus, heading(title))
    else assert.match(focus, /^h2 /)
  })
  caseTest('DFH-ST-11', label, 'the ' + label + ' dialog is open and the board goes out of sight (the column collapsed by its shortcut) → the dialog closes, the page takes clicks and keys at once, and showing the board again opens nothing', async (c) => {
    if (noBrowser(c)) return
    const b = await board(c, sessionId)
    await open(b)
    await b.ask('display', false)
    assert.equal(await b.ask('dialogOpen'), false)
    await b.goCompose()
    await b.type('a')
    assert.deepEqual(await b.composer(), { text: 'a', focused: true })
    await b.ask('display', true)
    assert.equal(await b.ask('dialogOpen'), false)
  })
}
