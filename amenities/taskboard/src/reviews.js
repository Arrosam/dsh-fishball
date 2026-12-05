/**
 * The current review of a task awaiting it (its structured payload on the task) and the owner's
 * decision rule. The owner decides a particular review, not the roster of workers that filed it
 * (docs/design/taskboard-v3 "Send back"): the review ID is the decision token, and only the task
 * leaving awaiting_review, a newer review, or a current worker running or waiting refuses it.
 */
import { extraKey, invalid, isRecord, refusal, taskText } from './input.js'
import { SESSION_STATE, STATUS } from './constants/statuses.js'
import { CODE } from './constants/transitions.js'
import { activeBindings } from './bindings.js'
import { stepReviewOf, stepReviews } from './procedure-snapshot.js'

export const REVIEW = Object.freeze({
  idPrefix: 'review:',
  fields: Object.freeze(['whatToReview', 'howToVerify']),
  text: Object.freeze({ min: 1, max: 2000 }), feedback: Object.freeze({ min: 1, max: 500 }),
  approved: 'Review approved', sentBack: 'Review sent back',
  notice: (task, action, detail, feedback) => [
    'Task board: ' + action + ' ' + JSON.stringify(task.title) + ' (task ' + task.id + '). ' + detail,
    feedback === undefined ? undefined : 'Owner’s reason or question (quoted): ' + JSON.stringify(feedback),
  ].filter(Boolean).join('\n'),
  approvedDetail: 'Task is done. This is information only; no further work is requested.',
  sentBackDetail: 'Task is todo again. Address the owner’s reason or question. No worker was started.',
  /** A procedure step's review (the owner, Q8): the same row and decisions, scoped to the step. */
  step: Object.freeze({
    approved: 'Step review approved', sentBack: 'Step review sent back',
    approvedDetail: (step) => `Step ${step.id} ${JSON.stringify(step.name)} is done. This is information only.`,
    sentBackDetail: (step) => `Step ${step.id} ${JSON.stringify(step.name)} is open again and the task is todo. Address the owner’s reason or question. No worker was started.`,
  }),
})

export function normalizeReview(value, at, newId) {
  if (!isRecord(value) || extraKey(value, REVIEW.fields)) invalid('review')
  const text = Object.fromEntries(REVIEW.fields.map((field) => [field, taskText(value[field], REVIEW.text, 'review.' + field)]))
  return { id: newId(REVIEW.idPrefix), createdAt: at, ...text }
}

/** The public copy of the task's pending review, or undefined when it awaits none. */
export function reviewOf(task) {
  if (task?.status !== STATUS.awaitingReview || !task.review) return undefined
  const { id, whatToReview, howToVerify } = task.review
  return { id, whatToReview, howToVerify }
}

const sessionOf = ({ sessionId, targetId }) => ({ sessionId, targetId })
/**
 * Why the current workers keep a review from being filed or decided, or undefined when none runs or
 * waits and every state is known. A running or waiting worker is a definite refusal and wins over
 * an unknown one, which is a verification failure naming the unreachable session.
 */
export function workersRefusal(sessions) {
  const busy = sessions.find(({ state }) => state === SESSION_STATE.running || state === SESSION_STATE.waiting)
  if (busy) return refusal(CODE.reviewSessionBusy, undefined, undefined, { ...sessionOf(busy), state: busy.state })
  const unknown = sessions.find(({ state }) => state !== SESSION_STATE.idle)
  return unknown && refusal(CODE.reviewUnavailable, undefined, undefined, sessionOf(unknown))
}

/**
 * Why a decision on `reviewId` cannot apply to the task now (its actual reason), or undefined. A
 * running or waiting worker is named first: the host's own rule then moves the task out of review,
 * so that worker, not the status it forced, is the reason the owner needs.
 */
export function decisionRefusal(task, reviewId, sessions) {
  // A step review is decided against that step's own workers; its siblings may keep working.
  const step = stepReviewOf(task, reviewId)
  const workers = workersRefusal(step ? sessions.filter((session) => session.stepId === step.id) : sessions)
  if (workers?.code === CODE.reviewSessionBusy) return workers
  if (!step && task.status !== STATUS.awaitingReview) return refusal(CODE.reviewStatusChanged, undefined, undefined, { status: task.status })
  if (!step && task.review?.id !== reviewId) return refusal(CODE.reviewReplaced, 'reviewId')
  return workers
}

/**
 * The chat waiting panel's review rows, with each row's current roster. Rows are republished on any
 * board or session-state change that changes them (a detach of the last worker, an idle attach,
 * inventory reconciliation), keyed by the review ID so the panel keeps the owner's typed feedback.
 */
export function reviewProvider({ store, onBoard, stateOf }) {
  const list = () => {
    const doc = store.read()
    const row = (task, review, bindings, step) => ({
      id: review.id, taskId: task.id, title: task.title, version: task.version, review, ...(step ? { step } : {}),
      sessions: bindings.map((binding) => ({ bindingId: binding.bindingId, sessionId: binding.sessionId, title: binding.title, state: stateOf(binding) })),
    })
    return doc.tasks.flatMap((task) => {
      const review = reviewOf(task)
      const bindings = activeBindings(doc, task.id)
      return [
        ...(review ? [row(task, review, bindings)] : []),
        ...stepReviews(task).map(({ id, name, review_record: { id: reviewId, whatToReview, howToVerify } }) => row(
          task, { id: reviewId, whatToReview, howToVerify }, bindings.filter((binding) => binding.stepId === id), { id, name })),
      ]
    })
  }
  return {
    list,
    onChange: (fn) => {
      let last = JSON.stringify(list())
      return onBoard(() => {
        const next = JSON.stringify(list())
        if (next === last) return
        last = next
        fn()
      })
    },
  }
}
