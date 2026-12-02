// A pending review has a compact Task Board row; decisions live in Fishball chat.
import assert from 'node:assert/strict'
import test from 'node:test'
import { Q } from './constants.mjs'
import { board, boardTab, task } from './page.mjs'

const REVIEW = Object.freeze({ id: 'review-fbtest', whatToReview: 'Check totals', resultSummary: 'Totals reconciled' })
const STATUS = 'awaiting_review'
const DECISION = /\b(approve|reject|send back)\b/i

export function registerApproveCases() {
  test('Task Board: awaiting-review row shows compact status and Drop, not review details or decisions', async (t) => {
    const tab = await boardTab(t)
    const item = task(1, { status: STATUS, version: 3, review: REVIEW })
    await tab.deliver(board([item, task(2, { status: 'done' })]))
    const rows = tab.byAttr(Q.hook.task, item.id)
    assert.equal(rows.length, 1, 'the pending task still has one board row')
    assert.equal(rows[0].props[Q.hook.status], STATUS)
    assert.ok(tab.text(rows).includes(item.title))
    assert.ok(tab.text().includes(Q.label[STATUS]))
    assert.equal(tab.action(Q.action.drop, rows).length, 1, 'Drop still belongs on the pending task')
    await tab.press(tab.byAttr('data-fishball-section-toggle', 'done')[0], 'closed section')
    assert.equal(tab.action(Q.action.reopen).length, 1, 'Reopen still belongs on closed tasks')
    for (const value of [REVIEW.whatToReview, REVIEW.resultSummary]) assert.ok(!tab.text().includes(value), value + ' belongs in chat only')
    assert.deepEqual(tab.buttons().map((button) => tab.text([button]) + ' ' + (button.props['aria-label'] ?? '')).filter((label) => DECISION.test(label)), [])
  })
}
