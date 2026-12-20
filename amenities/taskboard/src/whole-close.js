/**
 * L09: serializable whole-task close intents shared by the live close and startup recovery. A decision is written
 * into the durable closing marker before any stop, so a restarted board applies the original decision, activity,
 * completion fact and notice from persisted data alone — never from a process anomaly or a fresh user action.
 */
import { APPROVE, CLOSE_SOURCE } from './constants/closes.js'
import { ACTIVITY } from './constants/presentation.js'
import { COMPLETION, SCHEDULE } from './constants/scheduling.js'
import { isClosed, STATUS } from './constants/statuses.js'
import { CODE } from './constants/transitions.js'
import { checkVersion } from './input.js'
import { updateTask } from './board.js'
import { REVIEW, decisionRefusal } from './reviews.js'
import { finalApprovalRefusal } from './rules.js'
import { managerAddress, withActivity, withChange, withNotice, withStatus, withTasks } from './tasks.js'
import { completionFact } from './wake.js'

/** The whole-task decisions whose apply/record/notice can be reconstructed from the persisted intent. */
export const CLOSE_INTENT = Object.freeze({
  toolUpdate: 'tool-update',
})

export const ownerDropIntent = (args) => Object.freeze({
  kind: CLOSE_SOURCE.ownerDrop, taskId: args.taskId, expectedVersion: args.expectedVersion,
})
export const ownerApproveIntent = (args, decision) => Object.freeze({
  kind: CLOSE_SOURCE.ownerApprove, taskId: args.taskId, expectedVersion: args.expectedVersion, reviewId: args.reviewId,
  decision: Object.freeze({
    action: decision.action, detail: decision.detail, feedback: decision.feedback,
    closed: decision.closed,
  }),
})
/** Only the fields the update tool validated; undefined arguments are omitted as JSON persistence omits them. */
export const toolUpdateIntent = (args) => Object.freeze({
  kind: CLOSE_INTENT.toolUpdate, taskId: args.id,
  args: Object.freeze(Object.fromEntries(Object.entries(args).filter(([, value]) => value !== undefined))),
})

/**
 * The review decision's one fact and activity line (owner.js send-back and approve, whole-close.js recovery).
 * Manager-level review facts (final approval completion, step-approval information context) go only to the
 * task's owning Project manager, even when the task has its own Session; the task Session is told only its own
 * instructions (send-back). The address is derived from the committed task again here, so a recovered close
 * re-creates the identical fact under the same `owner:<reviewId>` key.
 */
export function recordDecision(doc, { taskId, reviewId }, { action, detail, feedback, wake = true, ...cause }, at) {
  const task = doc.tasks.find((item) => item.id === taskId)
  const next = withActivity(doc, taskId, ACTIVITY.review, feedback === undefined ? action : action + ': ' + feedback, at)
  const { recipient, projectId, manager, ...rest } = cause
  // Callers name manager-level review facts explicitly (final completion, step-approval information); a recovered
  // close's intent predates the marker but is always a completion (closed:true).
  const managerLevel = manager === true || rest.closed === true
  const address = managerLevel ? managerAddress(task) : {
    ...(recipient === undefined ? {} : { recipient }),
    ...(projectId === undefined ? {} : { projectId }),
  }
  return withNotice(next, {
    noticeId: SCHEDULE.notice.owner + reviewId, taskIds: [taskId], reviewId, ...rest, ...address,
    ...(rest.closed ? { [COMPLETION.pending]: true } : {}),
    // A send-back's own words, for the wake-loop guard's owner card (tasks.js withNotice keeps them off the fact).
    ...(rest.instruction && feedback !== undefined ? { ownerWords: feedback } : {}),
    text: cause.closed ? completionFact(task) : REVIEW.notice(task, action, detail, feedback), wake,
  })
}

/** L04: only the approval's own fully recorded close (after any required archive verified) releases its completion fact. */
export function settleCompletion(doc, taskId, reviewId) {
  const noticeId = SCHEDULE.notice.owner + reviewId
  const fact = doc.facts?.[noticeId]
  if (fact?.[COMPLETION.pending] !== true || fact.taskIds?.[0] !== taskId || doc.wakes?.[taskId]?.approval !== noticeId) return doc
  const { [COMPLETION.pending]: _pending, ...settled } = fact
  return { ...doc, facts: { ...doc.facts, [noticeId]: settled } }
}
/**
 * L09: a displaced approval journal names its own original review id; when recovery finally records that close it
 * settles that fact even if a later close of the same task (e.g. its Project deletion) has since cleared the task's
 * current approval wake marker. The fact key and task id still pin it to this one approved decision.
 */
export function settleRecoveredCompletion(doc, taskId, reviewId) {
  const noticeId = SCHEDULE.notice.owner + reviewId
  const fact = doc.facts?.[noticeId]
  if (fact?.[COMPLETION.pending] !== true || fact.taskIds?.[0] !== taskId) return doc
  const { [COMPLETION.pending]: _pending, ...settled } = fact
  return { ...doc, facts: { ...doc.facts, [noticeId]: settled } }
}
/** Legacy approval journals predate the stored review id: settle only the task's current pending approval fact. */
export function settlePendingCompletion(doc, taskId) {
  const noticeId = doc.wakes?.[taskId]?.approval
  const fact = noticeId === undefined ? undefined : doc.facts?.[noticeId]
  if (fact?.[COMPLETION.pending] !== true || fact.taskIds?.[0] !== taskId) return doc
  const { [COMPLETION.pending]: _pending, ...settled } = fact
  return { ...doc, facts: { ...doc.facts, [noticeId]: settled } }
}

/**
 * Apply the persisted whole-task decision inside the detach commit, exactly as the live caller's change did:
 * undefined means the task changed meanwhile (overtaken: cleanup stands, the task keeps its status). A stale
 * expected version is an overtaken close; any other error from the update tool is also a refused commit (the
 * live closeApplying catches and rethrows after recording cleanup).
 */
export function applyCloseIntent(doc, intent, at, { newId }) {
  if (intent?.kind === CLOSE_SOURCE.ownerDrop) {
    const task = doc.tasks.find((item) => item.id === intent.taskId)
    if (task === undefined || isClosed(task)) return undefined
    try { checkVersion(task, intent.expectedVersion) } catch (error) { if (error?.code === CODE.stale) return undefined; throw error }
    return withStatus(doc, task, STATUS.dropped, at)
  }
  if (intent?.kind === CLOSE_SOURCE.ownerApprove) {
    const task = doc.tasks.find((item) => item.id === intent.taskId)
    if (task === undefined) return undefined
    const refused = decisionRefusal(task, intent.reviewId, []) || finalApprovalRefusal(task, STATUS.done, APPROVE.hint.procedureIncomplete)
    if (refused || task.status !== STATUS.awaitingReview) return undefined
    try { checkVersion(task, intent.expectedVersion) } catch (error) { if (error?.code === CODE.stale) return undefined; throw error }
    const { whatToReview, howToVerify } = task.review
    const next = withChange(doc, task, { status: STATUS.done, approvedReview: { whatToReview, howToVerify } }, at)
    return recordDecision(next, { taskId: intent.taskId, reviewId: intent.reviewId }, intent.decision, at)
  }
  if (intent?.kind === CLOSE_INTENT.toolUpdate) {
    try {
      const applied = updateTask(doc, intent.args, at, () => [], { newId })
      return withTasks(applied.doc.tasks, { at })
    } catch { return undefined }
  }
  return undefined
}
