// The task board's fields under an input method (Chinese, Japanese), from the requirement only: the Enter that takes a candidate and the
// Escape that drops the candidates belong to the input method, so the field neither sends nor closes; the next Enter or Escape is its own.
// EP: how a browser tells (isComposing; Safari by keyCode 229 alone) x each field; core's inputs hold to the same rule.
import assert from 'node:assert/strict'
import { caseTest } from 'fishball-test-helpers/cases'
import { P, actionIn, inputOf, onBoard, openCompleted, rowOf } from './view/board-readers.mjs'
import { Q } from './view/constants.mjs'
import { boardTab } from './view/page.mjs'
import { TBUI } from './view/tbui-constants.mjs'
import { callsTo, installPageView, okJson, tbuiFrame, tbuiProject } from './view/tbui-page.mjs'
import { briefFields, inputValue, openBrief, renameInput } from './view/tbui-readers.mjs'

const HALF = 'fbtest ni hao'
const TAKEN = Object.freeze([{ nativeEvent: { isComposing: true }, keyCode: 229 }, { nativeEvent: { isComposing: false }, keyCode: 229 }, { nativeEvent: { isComposing: true } }])
const OWN = Object.freeze({ nativeEvent: { isComposing: false }, keyCode: 13 })
/** Each key the input method takes changes nothing of `field()` and sends nothing; the field's own Enter then sends `sent()` once. */
async function assertKeys(tab, field, sent) {
  for (const more of TAKEN) for (const key of ['Enter', 'Escape']) {
    await tab.keyBubbling(field(), key, more)
    assert.deepEqual([sent(), field() && inputValue(field())], [0, HALF], key + ' ' + JSON.stringify(more))
  }
  await tab.keyBubbling(field(), 'Enter', OWN)
  assert.equal(sent(), 1, 'its own Enter')
}

caseTest('TB-IME-01', 'reopen line', 'Reopen\'s line waits for the input method', async (c) => {
  const t1 = P(1, 'done', { version: 4 })
  const tab = await onBoard(c, [t1])
  const calls = []
  tab.answer(Q.route.reopen, (call) => { calls.push(call); return okJson({ task: { ...t1, status: 'in_progress', version: 5 } }) })
  await openCompleted(tab)
  await tab.press(actionIn(rowOf(tab, 1), Q.action.reopen)[0], 'reopen')
  await tab.type(inputOf(tab, 1), HALF)
  await assertKeys(tab, () => inputOf(tab, 1), () => calls.length)
})

const page = async (c, project) => {
  const tab = await boardTab(c, { open: null })
  installPageView(tab)
  await tab.deliver(tbuiFrame([], [tbuiProject(TBUI.defaultId, TBUI.defaultName, { isDefault: true }), project]))
  await tab.openProject(project.id)
  return tab
}
caseTest('TB-IME-02', 'Project name', 'the name editor waits for the input method', async (c) => {
  const project = tbuiProject('p_ime', 'Ime lab')
  const tab = await page(c, project)
  tab.answer(TBUI.route.rename, () => okJson({ project: { ...project, name: HALF } }))
  await tab.press(tab.action('rename-project')[0], 'the name')
  await tab.type(await renameInput(tab, project), HALF)
  const field = () => tab.walk().map(({ node }) => node).find((node) => node.tag === 'input' && inputValue(node) === HALF)
  await assertKeys(tab, field, () => callsTo(tab, TBUI.route.rename).length)
})
caseTest('TB-IME-03', 'brief goal', 'the goal of Start with brief waits for the input method', async (c) => {
  const project = tbuiProject('p_ime_legacy', 'Ime legacy', { legacy: true })
  const tab = await page(c, project)
  tab.answer(TBUI.route.start, () => okJson({ project: { ...project, projectSessionId: 'session-fishball-project-ime', projectSessionStatus: 'starting' } }))
  await openBrief(tab)
  for (const [key, text] of [['criteria', 'fbtest c'], ['background', 'fbtest b'], ['goal', HALF]]) await tab.type(briefFields(tab)[key], text)
  await assertKeys(tab, () => briefFields(tab).goal, () => callsTo(tab, TBUI.route.start).length)
})
