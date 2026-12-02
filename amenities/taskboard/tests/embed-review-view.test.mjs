import assert from 'node:assert/strict'
import test from 'node:test'
import { embedBoard, embedText as text } from './view/embed-page.mjs'

const REVIEW = Object.freeze({ id: 'fbtest-review', whatToReview: 'Check all transfer amounts', resultSummary: 'Reconciliation completed' })
const TASKS = Object.freeze([
  { id: 'fbtest-pending', title: 'Reconcile incoming transfers', status: 'awaiting_review', version: 3, review: REVIEW },
  { id: 'fbtest-done', title: 'Reconcile outgoing transfers', status: 'done', version: 4 },
])
const DECISION = /\b(approve|reject|send back)\b/i

test('embedded Task Board shows awaiting-review status and Drop/Reopen, not inline review', async () => {
  const root = await embedBoard(TASKS)
  const labels = root.querySelectorAll('button').map(text)
  assert.ok(labels.includes('Awaiting review (1)'), 'the compact status still counts the review task: ' + text(root))
  assert.ok(text(root).includes(TASKS[0].title), 'the task itself is still on the board')
  assert.ok(labels.includes('Drop task') && labels.includes('Reopen task'))
  assert.deepEqual(labels.filter((label) => DECISION.test(label)), [], 'review decisions belong in chat only')
  for (const value of [REVIEW.whatToReview, REVIEW.resultSummary]) assert.ok(!text(root).includes(value), value + ' belongs in chat only')
})
