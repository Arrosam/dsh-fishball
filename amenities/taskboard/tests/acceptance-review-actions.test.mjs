// Draw the Task Board's published client slot with the same owner props used by the waiting panel.
import assert from 'node:assert/strict'
import { test } from 'node:test'
import { exportPath } from 'fishball-test-helpers/packages'
import { byAttr, edit, findAll, press, textOf } from 'fishball-test-helpers/react-shim'
import { createWorld, loadPage } from 'fishball-test-helpers/scripted-page'
import { HOOK, RIGHT_SIDEBAR, TASKBOARD } from './view/constants.mjs'

const UI = Object.freeze({ slot: 'fishball.waiting.row', sendBack: '/api/fishball-taskboard/send-back', approve: '/api/fishball-taskboard/approve',
  action: Object.freeze({ approve: 'approve', sendBack: 'send-back', confirm: 'confirm-send-back' }), method: 'POST', ok: 200,
  feedback: 'Why was the last fixture row excluded?', taskId: 't_fbtest_1', reviewId: 'r_fbtest_1', version: 4,
  title: 'Check synthetic reconciliation', what: 'Inspect the fixtures', how: 'Compare both report totals' })

for (const decision of ['sendBack', 'approve']) {
  test('TBPICK-REVIEW-UI: ' + decision + ' uses the exact displayed review identity', async (t) => {
    const world = createWorld({ clients: [{ id: TASKBOARD.moduleId, file: exportPath(TASKBOARD.package, TASKBOARD.clientExport) }] })
    Object.assign(world.services, {
      [RIGHT_SIDEBAR.controller]: { openTab() {}, openResource() {} },
      [RIGHT_SIDEBAR.tabs]: { register() { return () => {} } },
    })
    world.provided.push(RIGHT_SIDEBAR.controller, RIGHT_SIDEBAR.tabs)
    world.route(UI[decision], () => ({ status: UI.ok, json: { ok: true } }), { method: UI.method })
    const page = await loadPage(t, world)
    const entry = world.entries(UI.slot).find(({ options }) => options.id === TASKBOARD.moduleId)
    assert.ok(entry, 'Task Board registers the waiting row action slot')
    const row = { id: UI.reviewId, source: TASKBOARD.moduleId, taskId: UI.taskId, title: UI.title, version: UI.version,
      review: { id: UI.reviewId, whatToReview: UI.what, howToVerify: UI.how } }
    await page.mount(UI.slot, () => world.renderEntry(entry, { row, expanded: true, stale: false, refresh() {} }))
    const tree = () => world.shim.treeOf(UI.slot)
    const action = (name) => byAttr(tree(), HOOK.action, UI.action[name])[0]
    const calls = () => world.fetches.filter(({ path, method }) => path === UI[decision] && method === UI.method).map((call) => call.json())
    assert.ok(tree().map(textOf).join(' ').includes(UI.what) && tree().map(textOf).join(' ').includes(UI.how))
    press(action(decision))
    await page.settled()
    if (decision === 'sendBack') {
      const field = findAll(tree(), (n) => n.tag === 'textarea')[0]
      assert.ok(field, 'Send back opens a free-text field for a reason or question')
      assert.ok(action('confirm')?.props.disabled, 'blank feedback is not actionable')
      assert.deepEqual(calls(), [])
      edit(field, UI.feedback)
      await page.settled()
      press(action('confirm'))
      await page.settled()
    }
    // V3: Approve keeps {taskId, expectedVersion, reviewId}; Send back needs only {taskId, reviewId, feedback} (an
    // expectedVersion, if the client still sends one, is ignored by the route and not compared here).
    const sent = calls().map(({ expectedVersion, ...rest }) => (decision === 'sendBack' ? rest : { expectedVersion, ...rest }))
    assert.deepEqual(sent, [decision === 'sendBack' ? { taskId: UI.taskId, reviewId: UI.reviewId, feedback: UI.feedback } : { taskId: UI.taskId, reviewId: UI.reviewId, expectedVersion: UI.version }])
  })
}