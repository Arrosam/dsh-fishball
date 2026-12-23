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
import { V3 } from './view/constants.mjs'
import { TBUI } from './view/tbui-constants.mjs'
import { activeElementIs, cancelIn } from './view/tbui-readers.mjs'
import { openOverflowDelete, previewAnswer } from './view/project-cases.mjs'
import { dshSidebar } from './view/dsh-sidebar.mjs'
import { release, scene } from './view/project-sessions.mjs'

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
/** release's own board, displayed in its session's column, with Delete project pressed and its preview held. */
async function asked(c) {
  const sidebar = dshSidebar()
  const s = await scene(c, { onScreen: SID, kept: true, dom: true, sidebar })
  assert.equal(sidebar.places(SID)[0]?.displayed, true, 'precondition: the board is displayed')
  const keyboard = keyboardOf(s.tab)
  let held
  const ask = async () => { held = deferred(); s.tab.answer(TBUI.route.delete, () => held.promise); await openOverflowDelete(s.tab) }
  await ask()
  return {
    ...s, sidebar, keyboard, ask,
    async answer() { held.resolve(previewAnswer(release)); await s.tab.settle() },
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
caseTest('DLT-ST-02', 'the owner is in the main DSH', 'ST: Delete project, then the owner goes to the main DSH before the answer → nothing opens over their typing and no focus is taken; back in the page, the confirmation opens with the focus on Cancel', async (c) => {
  const r = await asked(c)
  r.keyboard.goOut()
  await r.answer()
  assert.deepEqual([r.keyboard.opened, r.keyboard.takenAway], [[], []], 'the owner is outside')
  await r.keyboard.comeBack()
  assert.deepEqual([r.keyboard.opened, r.keyboard.takenAway, r.onCancel()], [[IN_VIEW], [], true], 'back')
})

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
  caseTest('DLT-ST-04', label, 'ST: the confirmation waits for the owner, who is in the main DSH; meanwhile ' + label + ' → coming back opens nothing', async (c) => {
    const r = await asked(c)
    r.keyboard.goOut()
    await r.answer()
    leave(r.sidebar.owner)
    await r.tab.settle()
    await r.keyboard.comeBack()
    assert.deepEqual([r.dialogs(), r.keyboard.opened], [0, []])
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
