/**
 * A task's review payload and the owner's decision rule (docs/design/taskboard-v3 "Send back"): the
 * review ID is the decision token; only the task leaving awaiting_review, a newer review, or a current
 * worker running or waiting refuses it.
 */
import { extraKey, invalid, isRecord, refusal, taskText } from './input.js'
import { SESSION_STATE, STATUS } from './constants/statuses.js'
import { TOOL } from './constants/host.js'
import { CODE } from './constants/transitions.js'
import { stepReviewOf } from './procedures.js'

export const REVIEW = Object.freeze({
  idPrefix: 'review:',
  /** What a review decides (the owner, 2026-12-06): one procedure step, or the task's final result. */
  kind: Object.freeze({ step: 'step', final: 'final' }),
  fields: Object.freeze(['whatToReview', 'howToVerify']),
  text: Object.freeze({ min: 1, max: 2000 }),
  /** The owner's typed review-card answer (Accept note or Send back reason): non-blank, with no length cap. */
  feedback: Object.freeze({ min: 1 }),
  approved: 'Review approved', sentBack: 'Review sent back',
  notice: (task, action, detail, feedback) => [
    'Task board: ' + action + ' ' + JSON.stringify(task.title) + ' (task ' + task.id + '). ' + detail,
    feedback === undefined ? undefined : 'Owner’s reason or question (quoted): ' + JSON.stringify(feedback),
  ].filter(Boolean).join('\n'),
  approvedDetail: 'Task is done. This is information only; no further work is requested.',
  sentBackDetail: 'Task is in_progress again; its idle sessions stay attached. Address the owner’s reason or question: prompt a session, attach one, or change the status.',
  /** The same decision read by the task’s own session (P01): only its own task-callable steps. */
  sentBackDetailTask: `Task is in_progress again; continue the work and submit it again with ${TOOL.submitOwn}. Address the owner’s reason or question.`,
  /** A procedure step's review (the owner, Q8): the same row and decisions, scoped to the step. */
  step: Object.freeze({
    approved: 'Step review approved', sentBack: 'Step review sent back',
    approvedDetail: (step) => `Step ${step.id} ${JSON.stringify(step.name)} is done. This is information only.`,
    sentBackDetail: (step) => `Step ${step.id} ${JSON.stringify(step.name)} is in_progress again; its idle session stays attached. Address the owner’s reason or question.`,
    sentBackDetailTask: (step) => `Step ${step.id} ${JSON.stringify(step.name)} is in_progress again; continue the work and mark it done with ${TOOL.step}, starting a work session with session_start and its stepId if needed. Address the owner’s reason or question.`,
  }),
})

export function normalizeReview(value, at, newId, kind = REVIEW.kind.final) {
  if (!isRecord(value) || extraKey(value, REVIEW.fields)) invalid('review')
  const text = Object.fromEntries(REVIEW.fields.map((field) => [field, taskText(value[field], REVIEW.text, 'review.' + field)]))
  return { id: newId(REVIEW.idPrefix), kind, createdAt: at, ...text }
}

export function reviewOf(task) {
  if (task?.status !== STATUS.awaitingReview || !task.review) return undefined
  const { id, kind, whatToReview, howToVerify } = task.review
  return { id, kind, whatToReview, howToVerify }
}

const sessionOf = ({ sessionId, targetId }) => ({ sessionId, targetId })
/** Why the workers keep a review from being filed or decided: a running or waiting one wins over an unknown one (a verification failure). */
export function workersRefusal(sessions) {
  const busy = sessions.find(({ state }) => state === SESSION_STATE.running || state === SESSION_STATE.waiting)
  if (busy) return refusal(CODE.reviewSessionBusy, undefined, undefined, { ...sessionOf(busy), state: busy.state })
  const unknown = sessions.find(({ state }) => state !== SESSION_STATE.idle)
  return unknown && refusal(CODE.reviewUnavailable, undefined, undefined, sessionOf(unknown))
}

/** Why a decision on `reviewId` cannot apply now; a busy worker is named before the status it forced. */
export function decisionRefusal(task, reviewId, sessions) {
  // A step review is decided against that step's own workers; its siblings may keep working.
  const step = stepReviewOf(task, reviewId)
  const workers = workersRefusal(step ? sessions.filter((session) => session.stepId === step.id) : sessions)
  if (workers?.code === CODE.reviewSessionBusy) return workers
  // reviewOf is the same final-review identity appendTask invalidates on an addition (L10): a task whose status
  // left awaiting_review, or whose final review was replaced/closed, refuses the old decision token here.
  const review = reviewOf(task)
  if (!step && task.status !== STATUS.awaitingReview) return refusal(CODE.reviewStatusChanged, undefined, undefined, { status: task.status })
  if (!step && review?.id !== reviewId) return refusal(CODE.reviewReplaced, 'reviewId')
  return workers
}
