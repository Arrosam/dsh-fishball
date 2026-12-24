/**
 * A dialog that an answer opens, not a press: Delete project asks the server for its preview first, and by the answer the owner may
 * be typing in the main DSH window (Fishball is a frame of it) or have left the board's tab. From the requirements alone, over the
 * rendered board in DSH's own right sidebar (view/dsh-sidebar.mjs). Modelled here: whether the page has the keyboard, the window's
 * focus event and showModal(). The browser's own word on the same: dialog-focus-hosted.test.mjs.
 * Techniques: ST (press, go out or leave the tab, answer, come back), EP (the ways a board leaves the screen).
 */
import assert from 'node:assert/strict'
import { caseTest } from 'fishball-test-helpers/cases'
import { deferred, until } from 'fishball-test-helpers/wait'
import { DIR, FIXTURE, V3 } from './view/constants.mjs'
import { TBUI } from './view/tbui-constants.mjs'
import { activeElementIs, cancelIn, dialogs } from './view/tbui-readers.mjs'
import { openOverflowDelete, previewAnswer } from './view/project-cases.mjs'
import { dshSidebar } from './view/dsh-sidebar.mjs'
import { LIBRARY, docs, frameOf, openLibrary, release, scene } from './view/project-sessions.mjs'

/** Time for what the page does once the owner is back. */
const BACK_MS = 50
const SID = release.projectSessionId
/** The page's keyboard, as a browser has it: `opened` the modals opened, `takenAway` the focus() calls while the owner was outside. */
function keyboardOf(tab) {
  const { document } = tab.world
  const element = tab.world.dom.Element.prototype
  const listeners = new Set()
  const own = { here: true, opened: [], takenAway: [] }
  document.hasFocus = () => own.here
  document.defaultView = {
    addEventListener(type, fn) { if (type === 'focus') listeners.add(fn) },
    removeEventListener(type, fn) { if (type === 'focus') listeners.delete(fn) },
  }
  const { focus } = element
  element.focus = function (...args) { if (!own.here) own.takenAway.push(this.tagName); focus.apply(this, args) }
  element.showModal = function () { own.opened.push({ here: own.here, hidden: this.closest('[hidden]') !== null }); this.open = true }
  own.goOut = () => { own.here = false }
  own.comeBack = async () => { own.here = true; for (const fn of [...listeners]) { listeners.delete(fn); fn({ type: 'focus' }) } await until(() => own.opened.length > 0, BACK_MS); await tab.settle() }
  return own
}
/** `project`'s page, on release's own board or (`onMain`) main's, displayed in its session's column, with Delete project pressed and its preview held. */
async function asked(c, { project = release, onMain = false } = {}) {
  const sidebar = dshSidebar()
  const sid = onMain ? FIXTURE.manager : SID
  const s = await scene(c, { onScreen: sid, kept: true, dom: true, sidebar, frame: frameOf(1, { procedures: [LIBRARY] }) })
  if (onMain) await s.tab.openProject(project.id)
  assert.equal(sidebar.places(sid)[0]?.displayed, true, 'precondition: the board is displayed')
  const keyboard = keyboardOf(s.tab)
  let held
  const ask = async () => { held = deferred(); s.tab.answer(TBUI.route.delete, () => held.promise); await openOverflowDelete(s.tab) }
  await ask()
  return {
    ...s, sidebar, keyboard, ask,
    async answer() { held.resolve(previewAnswer(project)); await s.tab.settle() },
    dialogs: () => s.tab.byAttr(V3.hook.deleteDialog).length,
    onCancel: () => activeElementIs(s.tab, [cancelIn(s.tab, s.tab.byAttr(V3.hook.deleteDialog)[0])]),
  }
}
const IN_VIEW = Object.freeze({ here: true, hidden: false })

caseTest('DLT-ST-01', 'control: the owner stays', 'ST: Delete project, answered while the owner is on the board → the confirmation opens at once with the focus on Cancel', async (c) => {
  const r = await asked(c)
  await r.answer()
  assert.deepEqual([r.keyboard.opened, r.onCancel()], [[IN_VIEW], true])
})
caseTest('DLT-ST-02', 'the owner is in the main DSH', 'ST: Delete project, then the owner goes to the main DSH before the answer → the confirmation is dropped: no focus is taken and nothing opens, now or back in the page; Delete pressed again asks and opens it', async (c) => {
  const r = await asked(c)
  r.keyboard.goOut()
  await r.answer()
  assert.deepEqual([r.dialogs(), r.keyboard.opened, r.keyboard.takenAway], [0, [], []], 'the owner is outside')
  await r.keyboard.comeBack()
  assert.deepEqual([r.dialogs(), r.keyboard.opened], [0, []], 'back')
  await r.ask()
  await r.answer()
  assert.deepEqual([r.keyboard.opened, r.onCancel()], [[IN_VIEW], true], 'pressed again')
})

/** What the owner does next inside Fishball: [label, the move, the way back to release's page, the dialogs it opens, on main's board]. */
const NEXT = Object.freeze([
  ['another Project\'s page', (r) => r.tab.openProject(docs.id), (r) => r.tab.openProject(release.id), 0, true],
  ['Procedures', (r) => openLibrary(r), (r) => r.tab.press(r.tab.action(DIR.action.back)[0], 'Back'), 0],
  ['the Archive dialog', (r) => r.tab.press(r.tab.action('archive-project')[0], 'Archive'), (r) => r.tab.press(cancelIn(r.tab, dialogs(r.tab)[0]), 'Cancel'), 1],
])
for (const [label, move, back, own, onMain] of NEXT) {
  for (const outside of [true, false]) {
    caseTest('DLT-ST-04', label + (outside ? ', by way of the main DSH' : ''), 'ST: Delete project, ' + (outside ? 'the preview arrives while the owner is in the main DSH, who comes back to ' : 'and before the preview arrives the owner goes to ') + label + ' → no Delete confirmation opens there, nor back on the Project\'s page', async (c) => {
      const r = await asked(c, { onMain })
      if (outside) { r.keyboard.goOut(); await r.answer(); await r.keyboard.comeBack() }
      await move(r)
      if (!outside) await r.answer()
      assert.deepEqual([r.dialogs(), dialogs(r.tab).length], [0, own], 'there')
      await back(r)
      assert.deepEqual([r.dialogs(), dialogs(r.tab).length], [0, 0], 'back on the page')
    })
  }
}
/** The Project's page goes by itself: its Project is deleted in another tab, and comes back (a frame of an older state). */
for (const first of ['the answer', 'the deletion']) {
  caseTest('DLT-ST-06', first + ' first', 'ST: Delete project on docs\' page, and docs is deleted elsewhere, ' + first + ' first → no confirmation is left where main\'s board goes, nor on docs\' own once it is there again', async (c) => {
    const r = await asked(c, { project: docs, onMain: true })
    const full = frameOf(2, { procedures: [LIBRARY] })
    const gone = () => r.tab.deliver({ ...full, projects: full.projects.filter((p) => p.id !== docs.id && p.parent_project_id !== docs.id), tasks: full.tasks.filter((t) => t.project_id === release.id) })
    if (first === 'the answer') { await r.answer(); await gone() } else { await gone(); await r.answer() }
    assert.equal(r.dialogs(), 0, 'where the board went')
    assert.equal(r.keyboard.opened.length, first === 'the answer' ? 1 : 0, 'opened on docs\' page alone')
    await r.tab.deliver({ ...full, revision: 3 })
    await r.tab.openProject(docs.id)
    assert.equal(r.dialogs(), 0, 'on docs\' page again')
  })
}

/** The ways the board leaves the screen in its own session, and back. */
const AWAY = Object.freeze([
  ['another tab of the column', (o) => o.openOther(), (o) => o.open()],
  ['the column collapsed', (o) => o.collapse(), (o) => o.expand()],
])
for (const [label, leave, back] of AWAY) {
  caseTest('DLT-ST-03', label, 'ST: Delete project, then ' + label + ' before the answer → no confirmation opens, now or back on the board; Delete pressed again asks and opens it', async (c) => {
    const r = await asked(c)
    leave(r.sidebar.owner)
    await r.tab.settle()
    assert.equal(r.sidebar.places(SID)[0].displayed, false, 'precondition: the board is not displayed')
    await r.answer()
    assert.deepEqual([r.dialogs(), r.keyboard.opened], [0, []], 'the late preview')
    back(r.sidebar.owner)
    await r.tab.settle()
    assert.deepEqual([r.dialogs(), r.keyboard.opened], [0, []], 'back on the board')
    await r.ask()
    await r.answer()
    assert.deepEqual([r.dialogs(), r.keyboard.opened], [1, [IN_VIEW]], 'pressed again')
  })
}
caseTest('DLT-ST-05', 'control: the board floats', 'ST control: the board moved to a floating panel before the answer is still displayed → its confirmation opens', async (c) => {
  const r = await asked(c)
  r.sidebar.owner.float(SID)
  await r.tab.settle()
  assert.equal(r.sidebar.places(SID)[0].displayed, true, 'precondition: displayed')
  await r.answer()
  assert.deepEqual([r.dialogs(), r.keyboard.opened], [1, [IN_VIEW]])
})

/** The dialogs a press opens on release's board: [label, the presses]. */
const PRESSED = Object.freeze([
  ['Archive', (s) => s.tab.press(s.tab.action('archive-project')[0], 'Archive')],
  ['Delete of a procedure', async (s) => { await openLibrary(s); await s.tab.press(s.tab.byAttr(DIR.procedure, LIBRARY.id)[0], 'the procedure'); await s.tab.press(s.tab.action('delete-procedure')[0], 'Delete') }],
])
for (const [label, open] of PRESSED) {
  for (const [way, leave, back] of AWAY) {
    caseTest('DLT-ST-07', label + ', ' + way, 'ST: the ' + label + ' dialog is open, then ' + way + ' → the dialog closes, stays closed back on the board, and sends nothing', async (c) => {
      const sidebar = dshSidebar()
      const s = await scene(c, { onScreen: SID, kept: true, dom: true, sidebar, frame: frameOf(1, { procedures: [LIBRARY] }) })
      keyboardOf(s.tab)
      await open(s)
      assert.equal(dialogs(s.tab).length, 1, 'precondition: open')
      const sent = s.tab.fetches().length
      leave(sidebar.owner)
      await s.tab.settle()
      assert.equal(s.tab.all().filter((n) => n.tag === 'dialog').length, 0, 'closed')
      back(sidebar.owner)
      await s.tab.settle()
      assert.deepEqual([s.tab.all().filter((n) => n.tag === 'dialog').length, s.tab.fetches().length], [0, sent])
    })
  }
}
