// X1 (item D's gaps, the lead 2026-12-11): the review question provider registered by registerPanels (src/panels.js),
// driven directly with a stand-in owner service, for the refusals the system world cannot produce: the board unbound
// (owner() answers nothing), an approve refused stale, and other refusal codes. Expected reasons are D2's words
// (system/constants/owner.mjs REVIEW_CARD.refused), never the implementation's. Techniques: a decision table of the
// owner service (absent / approve throws a code) → the reason onAnswer's rejection carries; the control (approve
// resolves → onAnswer resolves). Wiring only: the board document is emptyDoc() with one awaiting_review task whose
// review comes from normalizeReview; every other registerPanels input is an inert stand-in (the store: read() and a silent onChange).
import assert from 'node:assert/strict'
import test from 'node:test'
import { panels, reviews, store } from './unit/subject.mjs'
import { REVIEW_CARD } from './system/constants.mjs'

/** Test data: one task awaiting its final review, and the review's own id. */
const FIX = Object.freeze({
  taskId: 't_fbtest_review', title: 'fbtest review task', version: 7, at: Date.UTC(2026, 11, 11, 3),
  reviewId: 'r_fbtest_unit', what: 'fbtest what to accept', how: 'fbtest how to verify', awaiting: 'awaiting_review',
  /** The refusal codes of the decision table (stale: core's CODE.stale; a known review code; an unknown one). */
  code: Object.freeze({ stale: 'stale', statusChanged: 'REVIEW_STATUS_CHANGED', unknown: 'SOMETHING_ELSE' }),
})
/** The board document holding the pending review (built with the board's own exports, so it is a valid document). */
function boardDoc() {
  const review = reviews.normalizeReview({ whatToReview: FIX.what, howToVerify: FIX.how }, FIX.at, () => FIX.reviewId)
  const task = { id: FIX.taskId, title: FIX.title, status: FIX.awaiting, version: FIX.version, createdAt: FIX.at, updatedAt: FIX.at, review }
  return { ...store.emptyDoc(), tasks: [task] }
}
/** registerPanels with `owner`; answers the review source's provider as registered (and checks it is the one card). */
function reviewProvider(owner) {
  const registered = new Map()
  const doc = boardDoc()
  const logger = { warn() {}, error() {}, info() {}, debug() {} }
  panels.registerPanels({
    instance: { waiting: { register(source, provider) { registered.set(source, provider); return () => registered.delete(source) } } },
    current: () => undefined, store: { read: () => doc, onChange: () => () => {} }, onBoard: () => () => {}, stateOf: () => undefined, now: () => FIX.at, logger, owner,
  })
  const provider = registered.get(REVIEW_CARD.source)
  assert.ok(provider?.questions, 'the review provider is registered under ' + REVIEW_CARD.source + ': ' + JSON.stringify([...registered.keys()]))
  assert.deepEqual(provider.questions.list().map((card) => card.cardId), [FIX.reviewId], 'precondition: the review is pending')
  return provider.questions
}
/** A refusal the owner service throws: an Error carrying `code`. */
const refusal = (code) => Object.assign(new Error('fbtest refused ' + code), { code })
const accept = { cardId: FIX.reviewId, questionId: FIX.reviewId, selected: [REVIEW_CARD.option.final] }
/** onAnswer's rejection carries exactly `reason` in REVIEW_CARD.refused.field. */
async function assertReason(questions, answer, reason, note) {
  await assert.rejects(questions.onAnswer(answer), (error) => {
    assert.equal(error?.[REVIEW_CARD.refused.field], reason, note + ': the reason: ' + JSON.stringify({ message: error?.message, code: error?.code, reason: error?.[REVIEW_CARD.refused.field] }))
    return true
  }, note + ': onAnswer rejects')
}

const ROWS = Object.freeze([
  ['the board unbound (owner() answers nothing)', () => undefined, REVIEW_CARD.refused.boardUnavailable],
  ['approve refused stale', () => ({ approve: async () => { throw refusal(FIX.code.stale) } }), REVIEW_CARD.refused.stale],
  ['approve refused ' + FIX.code.statusChanged, () => ({ approve: async () => { throw refusal(FIX.code.statusChanged) } }), REVIEW_CARD.refused.other(FIX.code.statusChanged)],
  ['approve refused ' + FIX.code.unknown + ' (an unknown code)', () => ({ approve: async () => { throw refusal(FIX.code.unknown) } }), REVIEW_CARD.refused.other(FIX.code.unknown)],
])
for (const [row, owner, reason] of ROWS) {
  test('RC-X1-DT-01 ' + row + ': D2: ' + REVIEW_CARD.option.final + ' on a pending review → onAnswer rejects with the reason "' + reason + '"', async () => {
    await assertReason(reviewProvider(owner), accept, reason, row)
  })
}
test('RC-X1-DT-01 control: D2: an owner service whose approve resolves → onAnswer resolves, approving that review at the task\'s version', async () => {
  const calls = []
  const questions = reviewProvider(() => ({ approve: async (args) => { calls.push(args) } }))
  await questions.onAnswer(accept)
  assert.equal(calls.length, 1, 'approved once: ' + JSON.stringify(calls))
  assert.deepEqual([calls[0].taskId, calls[0].reviewId, calls[0].expectedVersion], [FIX.taskId, FIX.reviewId, FIX.version])
})
test('RC-X1-DT-01 gone review: D2: a reply naming a review that is not pending resolves silently even with the board unbound', async () => {
  const questions = reviewProvider(() => undefined)
  await questions.onAnswer({ ...accept, cardId: 'r_fbtest_gone', questionId: 'r_fbtest_gone' })
})
