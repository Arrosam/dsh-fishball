/**
 * Completion reviews (host-contract.md §四.4): no write entrance (a board tool, a nested add, a
 * judge patch, the old Fishball auto-update) may set done or 100% directly; it only files a review.
 * The session's own model is the executor and the judge reads its reply, so neither may confirm a
 * review: only the board's owner (the user, in the UI) confirms. The model may reject one.
 * Pure: the caller supplies the time.
 */
import { createHash } from 'node:crypto'
import { CODE, LIMITS, STATUS } from './constants.js'
import { isUnfinished, refusal } from './board.js'

export const REVIEW_BY = Object.freeze({ judge: 'judge', tool: 'tool', legacy: 'legacy' })
export const REVIEW_DECISION = Object.freeze({ confirm: 'confirm', reject: 'reject' })
const FIRST_VERSION = 1
const ARGS = Object.freeze(['reviewId', 'expectedReviewVersion', 'baseRevision', 'decision'])
const HASH = Object.freeze({ algorithm: 'sha256', encoding: 'hex', idChars: 32, prefix: 'r_' })

const stale = () => { throw refusal(CODE.stale) }
const invalid = (field) => { throw refusal(CODE.invalidInput, field) }

/** The completion fields of a change, or undefined when it reports no completion. */
export function completionOf(fields) {
  const suggestion = {}
  if (fields.status === STATUS.done) suggestion.status = STATUS.done
  if (fields.progress === LIMITS.progress.max) suggestion.progress = LIMITS.progress.max
  return Object.keys(suggestion).length > 0 ? suggestion : undefined
}

/** File one pending review per task; a task's newer proposal replaces its older pending one. */
export function fileReviews(reviews, board, proposals, { by, at, key }) {
  const tasks = new Map(board.tasks.map((task) => [task.id, task]))
  let next = reviews
  for (const { taskId, suggestion, evidence } of proposals) {
    const task = tasks.get(taskId)
    if (!task) continue
    const reviewId = HASH.prefix + createHash(HASH.algorithm).update(JSON.stringify([key, taskId])).digest(HASH.encoding).slice(0, HASH.idChars)
    next = [...next.filter((review) => review.taskId !== taskId), {
      reviewId, reviewVersion: FIRST_VERSION, taskId, proposedBy: by, suggestion,
      ...(evidence === undefined ? {} : { evidence }), createdAt: at,
      // Confirming applies only to the task as it was reviewed: any later change is not consent.
      snapshot: { updatedAt: task.updatedAt, title: task.title, note: task.note, status: task.status, progress: task.progress, parentId: task.parentId },
    }]
  }
  return next
}

/** Pending reviews as the read tool and the UI show them (without the internal snapshot). */
export const publicReviews = (reviews) => reviews.map(({ snapshot, ...review }) => review)

/**
 * Resolve one review: `decision` is 'confirm' (owner only) or 'reject'. Confirming writes the
 * suggested fields; a review whose task moved since it was filed is stale and cannot be confirmed.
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
  if (decision === REVIEW_DECISION.reject) return { board, reviews: remaining, reviewId }
  if (!owner) throw refusal(CODE.selfReview, 'decision')
  const index = board.tasks.findIndex((task) => task.id === review.taskId)
  const task = board.tasks[index]
  if (!task || Object.entries(review.snapshot).some(([name, value]) => task[name] !== value)) stale()
  const written = { ...task, ...review.suggestion, updatedAt: at }
  return { board: { ...board, tasks: board.tasks.with(index, written), revision: board.revision + 1 }, reviews: remaining, reviewId }
}

/** Drop reviews whose task is gone or closed (a closed task has nothing left to confirm). */
export function pruneReviews(reviews, board) {
  const tasks = new Map(board.tasks.map((task) => [task.id, task]))
  const kept = reviews.filter((review) => tasks.has(review.taskId) && isUnfinished(tasks.get(review.taskId)))
  return kept.length === reviews.length ? reviews : kept
}