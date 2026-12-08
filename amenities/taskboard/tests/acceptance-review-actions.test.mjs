// Draw the Task Board's published waiting-row slot with the same owner props the waiting panel uses.
import assert from 'node:assert/strict'
import { test } from 'node:test'
import { byAttr, edit, findAll, press, textOf } from 'fishball-test-helpers/react-shim'
import { HOOK, TASKBOARD } from './view/constants.mjs'
import { boardTab } from './view/page.mjs'

const UI = Object.freeze({ slot: 'fishball.waiting.row', sendBack: '/api/fishball-taskboard/send-back', approve: '/api/fishball-taskboard/approve',
  action: Object.freeze({ approve: 'approve', sendBack: 'send-back', confirm: 'confirm-send-back' }), method: 'POST', ok: 200,
  feedback: 'Why was the last fixture row excluded?', taskId: 't_fbtest_1', reviewId: 'r_fbtest_1', version: 4,
  title: 'Check synthetic reconciliation', what: 'Inspect the fixtures', how: 'Compare both report totals',
  /** Task Board v4 §7: Send back's field hint (the task goes back to In progress, no longer To do). */
  placeholder: 'Reason or question for Fishball (the task goes back to In progress)' })

for (const decision of ['sendBack', 'approve']) {
  test('TBPICK-REVIEW-UI: ' + decision + ' uses the exact displayed review identity', async (t) => {
    const tab = await boardTab(t)
    const { world } = tab
    tab.answer(UI[decision], () => ({ status: UI.ok, json: { ok: true } }))
    const entry = world.entries(UI.slot).find(({ options }) => options.id === TASKBOARD.moduleId)
    assert.ok(entry, 'Task Board registers the waiting row action slot')
    const row = { id: UI.reviewId, source: TASKBOARD.moduleId, taskId: UI.taskId, title: UI.title, version: UI.version,
      review: { id: UI.reviewId, whatToReview: UI.what, howToVerify: UI.how } }
    world.shim.mount(UI.slot, () => world.renderEntry(entry, { row, expanded: true, stale: false, refresh() {} }))
    await tab.settle()
    const tree = () => world.shim.treeOf(UI.slot)
    const action = (name) => byAttr(tree(), HOOK.action, UI.action[name])[0]
    const calls = () => tab.fetches().filter(({ path, method }) => path === UI[decision] && method === UI.method).map((call) => call.json())
    const shown = tree().map(textOf).join(' ')
    assert.ok(shown.includes(UI.what) && shown.includes(UI.how), 'the review is shown: ' + shown)
    press(action(decision))
    await tab.settle()
    if (decision === 'sendBack') {
      const field = findAll(tree(), (n) => n.tag === 'textarea')[0]
      assert.ok(field, 'Send back opens a free-text field for a reason or question')
      assert.equal(field.props.placeholder, UI.placeholder, 'the v4 field hint')
      assert.ok(action('confirm')?.props.disabled, 'blank feedback is not actionable')
      assert.deepEqual(calls(), [])
      edit(field, UI.feedback)
      await tab.settle()
      press(action('confirm'))
      await tab.settle()
    }
    // V3: Approve keeps {taskId, expectedVersion, reviewId}; Send back needs only {taskId, reviewId, feedback} (an
    // expectedVersion, if the client still sends one, is ignored by the route and not compared here).
    const sent = calls().map(({ expectedVersion, ...rest }) => (decision === 'sendBack' ? rest : { expectedVersion, ...rest }))
    assert.deepEqual(sent, [decision === 'sendBack' ? { taskId: UI.taskId, reviewId: UI.reviewId, feedback: UI.feedback } : { taskId: UI.taskId, reviewId: UI.reviewId, expectedVersion: UI.version }])
  })
}