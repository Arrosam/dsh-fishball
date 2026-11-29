/**
 * Shared oracle helpers of the fishball-taskboard row cases: refusals, unchanged boards, review
 * shapes and judge expectations. Each derives its expected value from constants.mjs (the
 * requirements), never from the implementation.
 */
import assert from 'node:assert/strict'
import test from 'node:test'
import { caseName } from 'fishball-test-helpers/cases'
import { CODE, FIELD, REVIEW, STATUS, WAIT } from './constants.mjs'

export const json = (value) => JSON.stringify(value)
export const sortedKeys = (value) => Object.keys(value ?? {}).sort()
export const pick = (value, keys) => Object.fromEntries(keys.filter((k) => Object.hasOwn(value, k)).map((k) => [k, value[k]]))
export const text = (n, ch) => ch.repeat(n)
const T = { timeout: WAIT.testMs }

/** One case on the current DSH: `<ID> <row> [DSH <version>] <title>`. */
export function row(id, part, title, fn) { test(caseName(id, part, title), T, fn) }

/** DOC §3: a refusal is {ok: false, code, field?}. */
export function refused(result, code, field) {
  assert.equal(result?.ok, false, 'refused: ' + json(result))
  assert.equal(result.code, code, 'code: ' + json(result))
  if (field instanceof RegExp) assert.match(String(result.field), field, 'field: ' + json(result))
  else if (field !== undefined) assert.equal(result.field, field, 'field: ' + json(result))
}

/** Runs fn and asserts the session's board (as GET sees it) did not change. */
export async function unchanged(tb, sessionId, fn) {
  const before = await tb.board(sessionId)
  const result = await fn()
  assert.deepEqual(await tb.board(sessionId), before, 'the board is unchanged')
  return result
}

/** SPEC 3: one pending review of taskId, filed by `by`, suggesting `suggestion`. */
export function assertReview(reviews, taskId, by, suggestion) {
  const found = reviews.filter((r) => r.taskId === taskId)
  assert.equal(found.length, 1, 'one pending review of ' + taskId + ': ' + json(reviews))
  const [review] = found
  for (const key of REVIEW.keys) assert.ok(Object.hasOwn(review, key), 'review has ' + key + ': ' + json(review))
  for (const key of Object.keys(review)) assert.ok(REVIEW.keys.includes(key) || REVIEW.optionalKeys.includes(key), 'review key ' + key + ' is not in the requirement: ' + json(review))
  assert.equal(review.proposedBy, by)
  assert.deepEqual(review.suggestion, suggestion)
  return review
}

export const byTitle = (board, title) => board.tasks.find((t) => t.title === title)
export const byId = (board, id) => board.tasks.find((t) => t.id === id)

/**
 * AR 2: a filed completion review — the task is awaiting_review with `progress` (left as it was), and
 * exactly one pending review of it (AR 2's invariant: a review exists exactly when its task awaits).
 */
export function assertAwaiting(board, taskId, by, suggestion, progress) {
  const task = byId(board, taskId)
  assert.deepEqual(pick(task ?? {}, ['status', 'progress']), { status: STATUS.awaitingReview, progress }, 'awaiting review, progress left as it was: ' + json(task))
  return assertReview(board.reviews, taskId, by, suggestion)
}
/** AR 2: the invariant on a whole board: the reviewed task ids are exactly the awaiting_review task ids. */
export function assertInvariant(board) {
  const awaiting = board.tasks.filter((t) => t.status === STATUS.awaitingReview).map((t) => t.id).sort()
  assert.deepEqual(board.reviews.map((r) => r.taskId).sort(), awaiting, 'a review exists exactly when its task is awaiting_review: ' + json({ reviews: board.reviews, awaiting }))
}
/** AR 5: an update of an awaiting_review task is refused awaiting-review, field id. */
export const refusedAwaiting = (result) => refused(result, CODE.awaitingReview, FIELD.id)
