// The actual Task Board decision component, mounted as the Waiting for you child slot.
import assert from 'node:assert/strict'
import test from 'node:test'
import { edit, findAll, textOf } from 'fishball-test-helpers/react-shim'
import { loadPage } from 'fishball-test-helpers/scripted-page'
import { AP, Q } from './constants.mjs'
import { taskboardWorld } from './world.mjs'

const SLOT = 'fishball.waiting.row'
const REVIEW = Object.freeze({ id: 'review-fbtest-panel', whatToReview: 'Check totals', resultSummary: 'Totals reconciled' })
const ROW = Object.freeze({ source: 'fishball-taskboard', title: 'Reconcile transfers', id: REVIEW.id, taskId: 'fbtest-review-task', version: 3, review: REVIEW })
const UI = Object.freeze({ approve: 'Approve', reject: 'Reject', sendBack: 'Send back', what: 'What to review', result: 'Result summary' })
const DECISION = Object.freeze({ approve: '/api/fishball-taskboard/approve', reject: '/api/fishball-taskboard/send-back', stale: 'REVIEW_STALE' })
const BODY = Object.freeze({ taskId: ROW.taskId, reviewId: REVIEW.id, expectedVersion: ROW.version })
const FEEDBACK = 'The totals differ.\nCheck the second transfer.'
const CLEAN = Object.freeze({ json: { ok: true } })
const FAILED_WORKER = 'unclean-worker-session'
const CLEANUP_WARNING = Object.freeze({ level: 'error', detail: /could not be stopped/i })

async function row(t, route, reply, { refreshedRow } = {}) {
  const calls = []
  const notices = []
  let current = ROW
  let refreshes = 0
  // Capture the real row's output at the host composer boundary; it isn't part of the row's DOM.
  const composer = { notify: (...args) => notices.push(args) }
  const conversation = { input: { for: () => composer } }
  const sessions = { scope: () => ({ get: (name) => name === 'conversation' ? conversation : undefined }) }
  const world = taskboardWorld({ pageStream: { subscribe: () => () => {} }, services: { sessions } })
  world.route(route, (call) => { calls.push(call.json()); return reply }, { method: 'POST' })
  const page = await loadPage(t, world)
  const entry = world.entries(SLOT).find(({ options }) => options.id === ROW.source)
  assert.ok(entry, 'Task Board contributes its actions to the Waiting for you slot')
  const refresh = () => {
    refreshes += 1
    current = refreshedRow
    world.shim.rerender()
  }
  await page.mount(ROW.id, () => world.renderEntry(entry, {
    row: current, stale: false, expanded: true, ...(refreshedRow ? { refresh } : {}),
  }))
  const tree = () => world.shim.treeOf(ROW.id)
  const first = (tag) => findAll(tree(), (node) => node.tag === tag)[0]
  return {
    calls, notices, first, refreshes: () => refreshes, press: page.press, text: () => tree().map(textOf).join(' '),
    button: (label) => findAll(tree(), (node) => node.tag === 'button' && textOf(node).trim() === label)[0],
    async type(value) { const field = first('textarea'); assert.ok(field, 'Reject opens free text'); edit(field, value); await page.settled() },
    async submit() { const form = first('form'); assert.ok(form?.props.onSubmit, 'Reject opens a form'); form.props.onSubmit({ preventDefault() {}, stopPropagation() {} }); await page.settled() },
    async reject() { await page.press(this.button(UI.reject)) },
  }
}

export function registerReviewPanelCases() {
  test('Waiting review shows details and Approve submits the displayed versions without a chat success echo', async (t) => {
    const panel = await row(t, DECISION.approve, CLEAN)
    for (const value of [UI.what, UI.result, REVIEW.whatToReview, REVIEW.resultSummary]) assert.ok(panel.text().includes(value), value)
    assert.deepEqual(panel.calls, [], 'rendering a review does not decide it')
    await panel.press(panel.button(UI.approve))
    assert.deepEqual(panel.calls, [BODY])
    assert.deepEqual(panel.notices, [], 'clean approval leaves the composer clear')
  })

  test('Waiting review Send back submits feedback without a chat success echo', async (t) => {
    const panel = await row(t, DECISION.reject, CLEAN)
    await panel.reject()
    await panel.type(FEEDBACK)
    await panel.submit()
    assert.deepEqual(panel.calls, [{ ...BODY, feedback: FEEDBACK }])
    assert.deepEqual(panel.notices, [], 'successful send-back leaves the composer clear')
  })

  test('Waiting review approval still warns in chat if a worker could not be stopped', async (t) => {
    const panel = await row(t, DECISION.approve, { json: { ok: true, sessions: [{ sessionId: FAILED_WORKER, outcome: AP.outcome.failed }] } })
    await panel.press(panel.button(UI.approve))
    assert.deepEqual(panel.calls, [BODY])
    assert.equal(panel.notices.length, 1, 'only the cleanup warning reaches the composer')
    const [[level, text]] = panel.notices
    assert.equal(level, CLEANUP_WARNING.level)
    assert.match(text, CLEANUP_WARNING.detail)
    assert.ok(text.includes(Q.copy.shortId(FAILED_WORKER)), 'the warning identifies the affected worker')
  })

  test('Waiting review panel Reject refreshes a stale review without clearing the required feedback draft', async (t) => {
    const resultSummary = 'A second reconciliation is complete'
    const refreshedRow = { ...ROW, version: ROW.version + 1, review: { ...REVIEW, resultSummary } }
    const panel = await row(t, DECISION.reject, { status: 409, json: { ok: false, code: DECISION.stale } }, { refreshedRow })
    await panel.reject()
    assert.ok(panel.first('textarea'), 'Reject opens the send-back editor')
    assert.deepEqual(panel.calls, [], 'opening the editor is not a decision')
    for (const blank of ['', '   ']) {
      await panel.type(blank)
      assert.equal(panel.button(UI.sendBack)?.props.disabled, true)
      await panel.submit()
      assert.deepEqual(panel.calls, [])
    }
    assert.equal(panel.refreshes(), 0, 'opening or editing the form does not refresh the asks feed')
    await panel.type(FEEDBACK)
    await panel.submit()
    assert.deepEqual(panel.calls, [{ ...BODY, feedback: FEEDBACK }], 'the stale request is not replayed automatically')
    assert.equal(panel.refreshes(), 1, 'a stale review refusal requests one asks feed refresh')
    assert.ok(panel.text().includes(resultSummary), 'the slot displays the refreshed review')
    assert.equal(panel.first('textarea')?.props.value, FEEDBACK, 'the refreshed row keeps the owner feedback draft')
  })
}
