/** Structured payload for the current review, kept on the existing task in the v1 board store. */
import { extraKey, invalid, isRecord, taskText } from './board.js'
import { STATUS } from './constants.js'

export const REVIEW = Object.freeze({
  idPrefix: 'review:', legacyPrefix: 'legacy-review:',
  fields: Object.freeze(['whatToReview', 'howToVerify']),
  text: Object.freeze({ min: 1, max: 2000 }), feedback: Object.freeze({ min: 1, max: 500 }),
  missingSummary: 'No result summary was recorded.',
  approved: 'Review approved', sentBack: 'Review sent back',
  notice: (task, action, detail, feedback) => [
    'Task board: ' + action + ' ' + JSON.stringify(task.title) + ' (task ' + task.id + '). ' + detail,
    feedback === undefined ? undefined : 'Owner’s reason or question (quoted): ' + JSON.stringify(feedback),
  ].filter(Boolean).join('\n'),
  approvedDetail: 'Task is done. This is information only; no further work is requested.',
  sentBackDetail: 'Task is todo again. Address the owner’s reason or question. No worker was started.',
})

export function normalizeReview(value, at, newId) {
  if (!isRecord(value) || extraKey(value, REVIEW.fields)) invalid('review')
  const text = Object.fromEntries(REVIEW.fields.map((field) => [field, taskText(value[field], REVIEW.text, 'review.' + field)]))
  return { id: newId(REVIEW.idPrefix), createdAt: at, ...text }
}

/** Public copy excludes the captured binding IDs. Old tasks get a stable row but no invented result. */
export function reviewOf(task) {
  if (task?.status !== STATUS.awaitingReview) return undefined
  if (!task.review?.id) return {
    id: REVIEW.legacyPrefix + task.id + ':' + task.version, whatToReview: task.note?.trim() || task.title,
    resultSummary: REVIEW.missingSummary, legacy: true, approvalBlocked: true,
  }
  // A result summary was accepted before verification instructions were required. Preserve it
  // as a result, not as invented instructions for how to verify that result.
  const { id, whatToReview, howToVerify, resultSummary } = task.review
  return { id, whatToReview, ...(howToVerify === undefined ? { resultSummary } : { howToVerify }) }
}

export function reviewProvider(store) {
  return {
    list: () => store.read().tasks.flatMap((task) => {
      const review = reviewOf(task)
      return review ? [{ id: review.id, taskId: task.id, title: task.title, version: task.version, review }] : []
    }),
    onChange: (fn) => store.onChange((after, before) => { if (after.tasks !== before.tasks) fn() }),
  }
}
