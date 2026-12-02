// Scripted client regression: review controls use the ID/version of the visible card.
import assert from 'node:assert/strict'
import test from 'node:test'
import { FIXTURE, HOOK } from './constants.mjs'
import { board, boardTab, task } from './page.mjs'

const REVIEW = Object.freeze({ id: 'review-fbtest', whatToReview: 'Check totals', resultSummary: 'Totals reconciled' })
const FORM = Object.freeze({ feedback: 'data-fishball-feedback-input', confirm: 'confirm-send-back' })
const SECTION = 'data-fishball-section-toggle'

export function registerApproveCases() {
  test('review card Approve sends the observed review ID and task version', async (t) => {
    const tab = await boardTab(t)
    const item = task(1, { status: 'awaiting_review', version: 3, review: REVIEW })
    await tab.deliver(board([item]))
    const approve = '/api/fishball-taskboard/approve'
    const bodies = []
    tab.answer(approve, (call) => {
      bodies.push(call.json())
      return { status: 200, json: { ok: true, revision: 2, task: { ...item, review: undefined, status: 'done', version: 4 }, sessions: [] } }
    })
    assert.ok(tab.text().includes(REVIEW.whatToReview) && tab.text().includes(REVIEW.resultSummary))
    await tab.press(tab.action('approve')[0])
    assert.deepEqual(bodies, [{ taskId: item.id, reviewId: REVIEW.id, expectedVersion: item.version }])
    await tab.deliver(board([{ ...item, review: undefined, status: 'done', version: 4 }]))
    assert.deepEqual(tab.byAttr(HOOK.review), [])
    const [done] = tab.byAttr(SECTION, 'done')
    assert.ok(done)
  })

  test('Send back requires feedback and preserves it if the displayed card goes stale', async (t) => {
    const tab = await boardTab(t)
    const item = task(1, { status: 'awaiting_review', version: 3, review: REVIEW })
    await tab.deliver(board([item]))
    const feedback = 'Please explain the discrepancy'
    const bodies = []
    tab.answer('/api/fishball-taskboard/send-back', (call) => {
      bodies.push(call.json())
      return { status: 409, json: { ok: false, code: 'REVIEW_STALE' } }
    })
    await tab.press(tab.action('send-back')[0])
    const field = () => tab.byAttr(FORM.feedback)[0]
    const form = () => tab.byAttr('data-fishball-confirm', FORM.confirm)[0]
    assert.equal(tab.action(FORM.confirm)[0].props.disabled, true)
    await tab.submit(form())
    assert.deepEqual(bodies, [])
    await tab.type(field(), feedback)
    await tab.submit(form())
    assert.deepEqual(bodies, [{ taskId: FIXTURE.id(1), reviewId: REVIEW.id, expectedVersion: item.version, feedback }])
    assert.equal(field().props.value, feedback)
    assert.ok(tab.lines('alert').length > 0)
  })
}
