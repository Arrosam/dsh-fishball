/**
 * Completion reviews (host-contract.md §四.4): no write entrance (a board tool, a nested add, a
 * judge patch, the old Fishball auto-update) may set done or 100% directly; it only files a review.
 * The session's own model is the executor and the judge reads its reply, so neither may confirm a
 * review: only the board's owner (the user, in the UI) confirms. The model may reject one.
 *
 * One state per task (the user, 2026-11-29: "a task is either awaiting review or in progress; only
 * after the review is it done"): filing a review moves its task to awaiting_review in the same
 * commit and keeps the status and progress it had before; confirming makes it done; rejecting
 * puts the kept status and progress back. A pending review exists exactly while its task is
 * awaiting_review (pruneReviews drops one whose task the owner moved on).
 * Pure: the caller supplies the time.
 */
import { createHash } from 'node:crypto'
import { CODE, LIMITS, STATUS } from './constants.js'
import { isAwaitingReview, isReviewable, refusal, withRevision } from './board.js'

export const REVIEW_BY = Object.freeze({ judge: 'judge', tool: 'tool', legacy: 'legacy' })
export const REVIEW_DECISION = Object.freeze({ confirm: 'confirm', reject: 'reject' })
const FIRST_VERSION = 1
const ARGS = Object.freeze(['reviewId', 'expectedReviewVersion', 'baseRevision', 'decision'])
const HASH = Object.freeze({ algorithm: 'sha256', encoding: 'hex', idChars: 32, prefix: 'r_' })
/** A review's internal record of its task before filing; never shown (publicReviews). */
const BEFORE = 'before'

const stale = () => { throw refusal(CODE.stale) }
const invalid = (field) => { throw refusal(CODE.invalidInput, field) }

/** The completion fields of a change, or undefined when it reports no completion. */
export function completionOf(fields) {
  const suggestion = {}
  if (fields.status === STATUS.done) suggestion.status = STATUS.done
  if (fields.progress === LIMITS.progress.max) suggestion.progress = LIMITS.progress.max
  return Object.keys(suggestion).length > 0 ? suggestion : undefined
}

/** What a reject puts back: the task's status and progress before its review was filed. */
const beforeReview = (task) => ({ status: task.status, progress: task.progress })

/** The task moved to awaiting review at `at`. */
const awaiting = (task, at) => ({ ...task, status: STATUS.awaitingReview, updatedAt: at })

/**
 * File one review per proposal and move its task to awaiting_review. Only an open task that is not
 * already awaiting review (todo, in progress, blocked) can be filed for; a proposal for any other
 * task (gone, closed, already awaiting) is skipped and files nothing. The returned board has the same revision: the caller commits the filing
 * with its own write as one revision step (board.js withRevision).
 * @returns {{board, reviews}}
 */
export function fileReviews(reviews, board, proposals, { by, at, key }) {
  let tasks = board.tasks
  let next = reviews
  for (const { taskId, suggestion, evidence } of proposals) {
    const index = tasks.findIndex((task) => task.id === taskId)
    if (index < 0 || !isReviewable(tasks[index])) continue
    const task = tasks[index]
    const reviewId = HASH.prefix + createHash(HASH.algorithm).update(JSON.stringify([key, taskId])).digest(HASH.encoding).slice(0, HASH.idChars)
    next = [...next.filter((review) => review.taskId !== taskId), {
      reviewId, reviewVersion: FIRST_VERSION, taskId, proposedBy: by, suggestion,
      ...(evidence === undefined ? {} : { evidence }), createdAt: at, [BEFORE]: beforeReview(task),
    }]
    tasks = tasks.with(index, awaiting(task, at))
  }
  return { board: tasks === board.tasks ? board : { ...board, tasks }, reviews: next }
}

/** Pending reviews as the read tool and the UI show them (without the internal record). */
export const publicReviews = (reviews) => reviews.map(({ [BEFORE]: _before, ...review }) => review)

/**
 * Resolve one review: `decision` is 'confirm' (owner only) or 'reject'. Confirming makes the task
 * done (with 100% when that was suggested); rejecting returns it to its status and progress before
 * the review. Either is one board revision. A review whose task is no longer awaiting review is
 * stale and cannot be confirmed.
 * @returns {{board, reviews, reviewId}} the next board and review list.
 */
export function resolveReview(board, reviews, args, { at, owner }) {
  if (args === null || typeof args !== 'object' || Object.keys(args).some((key) => !ARGS.includes(key))) invalid()
  const { reviewId, expectedReviewVersion, baseRevision, decision } = args
  if (typeof reviewId !== 'string') invalid('reviewId')
  if (!Number.isSafeInteger(expectedReviewVersion)) invalid('expectedReviewVersion')
  if (!Number.isSafeInteger(baseRevision)) invalid('baseRevision')
  if (!Object.values(REVIEW_DECISION).includes(decision)) invalid('decision')
  const review = reviews.find((item) => item.reviewId === reviewId)
  if (!review) throw refusal(CODE.notFound, 'reviewId')
  if (review.reviewVersion !== expectedReviewVersion || baseRevision !== board.revision) stale()
  const remaining = reviews.filter((item) => item !== review)
  if (decision === REVIEW_DECISION.confirm && !owner) throw refusal(CODE.selfReview, 'decision')
  const index = board.tasks.findIndex((task) => task.id === review.taskId)
  const task = board.tasks[index]
  const waiting = task !== undefined && isAwaitingReview(task)
  if (decision === REVIEW_DECISION.confirm && !waiting) stale()
  // A reject of a review whose task already moved on only withdraws it (pruneReviews' case).
  if (!waiting) return { board, reviews: remaining, reviewId }
  const fields = decision === REVIEW_DECISION.confirm
    ? { status: STATUS.done, progress: review.suggestion.progress ?? task.progress }
    : review[BEFORE]
  const written = { ...task, ...fields, updatedAt: at }
  return { board: withRevision(board, { ...board, tasks: board.tasks.with(index, written) }), reviews: remaining, reviewId }
}

/** Drop reviews whose task is gone or no longer awaiting review (the owner moved it on). */
export function pruneReviews(reviews, board) {
  const tasks = new Map(board.tasks.map((task) => [task.id, task]))
  const kept = reviews.filter((review) => tasks.has(review.taskId) && isAwaitingReview(tasks.get(review.taskId)))
  return kept.length === reviews.length ? reviews : kept
}

/** Whether an old review's task is still the task as it was reviewed (the old confirm rule). */
const unchangedSince = (review, task) => review.snapshot === undefined || Object.entries(review.snapshot).every(([name, value]) => task[name] === value)

/**
 * A row stored before awaiting_review existed (its reviews carry the old `snapshot`, no `before`):
 * each review of an open task moves that task to awaiting_review, keeping its current status and
 * progress for a reject. A review that could not have been confirmed under the old rules is
 * dropped instead: its task is gone or closed, or changed since the review was filed ("any later
 * change is not consent"), so migrating never makes changed work confirmable. A row with no such
 * review is returned as it is, so running this again changes nothing.
 * @returns the same row, or the converted one (one more board revision when a task moved).
 */
export function awaitStoredReviews(row, at) {
  const old = row.reviews.filter((review) => !Object.hasOwn(review, BEFORE))
  if (old.length === 0) return row
  let tasks = row.board.tasks
  const converted = []
  for (const { snapshot: _snapshot, ...review } of old) {
    const index = tasks.findIndex((task) => task.id === review.taskId)
    const task = tasks[index]
    if (task === undefined || !isReviewable(task) || !unchangedSince({ snapshot: _snapshot }, task)) continue
    converted.push({ ...review, [BEFORE]: beforeReview(task) })
    tasks = tasks.with(index, awaiting(task, at))
  }
  const board = withRevision(row.board, tasks === row.board.tasks ? row.board : { ...row.board, tasks })
  const kept = row.reviews.filter((review) => Object.hasOwn(review, BEFORE))
  return { ...row, board, reviews: pruneReviews([...kept, ...converted], board) }
}