/**
 * The owner's only task writes (the user, 2026-11-30): Drop, Approve (a task or step review), Send back
 * and Reopen. Drop and Approve run through the shared close; a review decision is verified against
 * freshly refreshed workers.
 */
import { APPROVE, END_REASON, OWNER } from './constants/closes.js'
import { HOST } from './constants/host.js'
import { TASK_SESSION } from './constants/persistence.js'
import { ACTIVITY, TEXT } from './constants/presentation.js'
import { PROCEDURE } from './constants/procedures.js'
import { COMPLETION, FACT_RECIPIENT, SCHEDULE } from './constants/scheduling.js'
import { isWatching, SESSION_STATE, STATUS } from './constants/statuses.js'
import { CODE, TRANSITION_CODE } from './constants/transitions.js'
import { finalApprovalRefusal } from './rules.js'
import { checkVersion, codePoints, invalid, isRecord, refusal, refusalValue, revisedTask, taskText, transitionError } from './input.js'
import { activeBindings, factAddress, hasTaskSession, settleProcedure, withActivity, withChange, withNotice, withStatus, withTask } from './tasks.js'
import { closeNotice, isClosed, stepCloseNotice } from './close.js'
import { completionFact, OWNER_TEXT } from './wake.js'
import { newId, sessionsOut, taskAt, taskIn } from './board-context.js'
import { REVIEW, decisionRefusal } from './reviews.js'
import { approvedStep, sentBackStep, stepReviewOf } from './procedures.js'

const ALLOWED = Object.freeze({ drop: Object.freeze([STATUS.dropped]), approve: Object.freeze([STATUS.done]) })
/**
 * What a Reopen makes of a closed task (Task Board v4): work goes back to in_progress; a watching task to watching
 * with no arm, so it wakes Fishball with the instruction until it re-arms or drops it.
 */
const reopenedChange = (task) => (isWatching(task) ? { status: STATUS.watching, watch: undefined } : { status: STATUS.inProgress })
function ownerArgs(body, versioned = true) {
  if (!isRecord(body)) invalid()
  if (typeof body.taskId !== 'string') invalid('taskId')
  if (versioned && !Number.isSafeInteger(body.expectedVersion)) invalid('expectedVersion')
  return body
}
const reviewIdOf = (args) => {
  if (typeof args.reviewId !== 'string' || !args.reviewId) invalid('reviewId')
  return args.reviewId
}

/** The Reopen's required line (a reopen must say why and how to go on): trimmed, one line of 1–OWNER.instructionChars code points. */
function instructionOf(value) {
  if (typeof value !== 'string') invalid('instruction')
  const text = value.trim()
  if (text === '' || OWNER.lineBreak.test(text) || codePoints(text) > OWNER.instructionChars) invalid('instruction')
  return text
}

const notAllowed = (task, to, hint, code = TRANSITION_CODE.notAllowed) => transitionError({
  ok: false, code, taskId: task.id, from: task.status, to: to[0], allowed: [], hint,
})

/** The parts in which the owner's closes differ; `from(task)` is checked before any stop and again in the commit. */
const OWNER_CLOSE_KIND = Object.freeze({
  drop: Object.freeze({
    reason: OWNER.reason, endReason: END_REASON.dropped, from: (task) => !isClosed(task), to: ALLOWED.drop, hint: OWNER.hint.closed,
    activity: OWNER_TEXT.dropActivity, notice: OWNER_TEXT.dropNotice, overtaken: OWNER_TEXT.dropOvertaken,
  }),
  // Approve decides a review, so it is checked like Send back (a running or waiting worker refuses it) plus the version.
  approve: Object.freeze({
    reason: APPROVE.reason, endReason: END_REASON.closed, from: (task) => task.status === STATUS.awaitingReview, to: ALLOWED.approve, hint: APPROVE.hint.notAwaiting,
    procedureHint: APPROVE.hint.procedureIncomplete, activity: OWNER_TEXT.approveActivity, overtaken: OWNER_TEXT.approveOvertaken,
  }),
  // A step review's Approve (the owner, Q8): the same route and checks, but it ends the step, not the task.
  approveStep: Object.freeze({
    reason: PROCEDURE.reason, endReason: END_REASON.closed, to: ALLOWED.approve, hint: APPROVE.hint.stepNotInReview,
    activity: OWNER_TEXT.stepApproveActivity, overtaken: OWNER_TEXT.approveOvertaken,
  }),
})

/** One owner close at the version the owner saw; variants override only `target`, `apply`, `selector`, `decisionBlock` and `settledNotice`. */
class VersionedClose {
  constructor(parts) { this.parts = parts }
  /** Only the owner's task Approve marks its commit, so the sidebar does not announce it back (store.js). */
  get ownerApproval() { return false }
  refusal(task, sessions) {
    const error = notAllowed(task, this.parts.to, this.parts.hint)
    return sessions === undefined ? error : transitionError({ ...error.transition, sessions })
  }
  check(doc, args) { return taskAt(doc, args.taskId, args.expectedVersion) }
  change(doc, task, args, at) {
    const target = this.target(task, args)
    if (!target) return undefined
    checkVersion(task, args.expectedVersion)
    return this.apply(doc, task, target, at)
  }
  selector() { return undefined }
  /** Why this decision cannot apply to `task` beyond the review's own rule (reviews.js decisionRefusal); checked before any stop and in the commit. */
  decisionBlock() { return undefined }
  record(doc, taskId, { results, overtaken, at }) {
    return overtaken ? doc : withActivity(doc, taskId, ACTIVITY.owner, this.parts.activity(results), at)
  }
  notice(closed) {
    if (!closed.overtaken) return this.settledNotice(closed)
    return (closed.results.length > 0 && this.parts.overtaken(closed.before, closed.results)) || undefined
  }
}

class TaskClose extends VersionedClose {
  target(task) { return this.parts.from(task) }
  apply(doc, task, _target, at) { return withStatus(doc, task, this.parts.to[0], at) }
}

/** Not a review decision: its own check refuses a task it cannot drop before any stop. */
class Drop extends TaskClose {
  check(doc, args) {
    const task = super.check(doc, args)
    if (!this.parts.from(task)) throw this.refusal(task)
    return task
  }
  settledNotice({ before, results }) { return this.parts.notice(before, results) }
}

/** The decision wakes Fishball; only a cleanup exception needs separate context. */
class TaskApproval extends TaskClose {
  get ownerApproval() { return true }
  apply(doc, task, _target, at) {
    // The writer has rechecked this review and version. Keep its text, never its decision token.
    const { whatToReview, howToVerify } = task.review
    return withChange(doc, task, { status: this.parts.to[0], approvedReview: { whatToReview, howToVerify } }, at)
  }
  /** A final review closes the task only after its procedure's last stage, even one filed before that was checked (step reviews are StepApproval's). */
  decisionBlock(task) {
    const refused = finalApprovalRefusal(task, this.parts.to[0], this.parts.procedureHint)
    return refused && transitionError(refused)
  }
  settledNotice(closed) { return closeNotice(closed) }
}

/** Only the step's sessions end and the procedure may advance (its gate or completion then wakes Fishball); the task stays open. */
class StepApproval extends VersionedClose {
  target(task, args) { return stepReviewOf(task, args.reviewId) }
  apply(doc, task, step, at) {
    const next = withTask(doc, task, revisedTask(task, { procedure: approvedStep(task.procedure, step.id, at) }, at))
    return settleProcedure(withActivity(next, task.id, ACTIVITY.step, PROCEDURE.activity(PROCEDURE.stepAction.done, step), at), task.id, at)
  }
  selector(doc, args) {
    const step = this.target(doc.tasks.find((task) => task.id === args.taskId), args)
    return (binding) => step !== undefined && binding.stepId === step.id
  }
  settledNotice(closed) { return stepCloseNotice(closed) }
}
const OWNER_CLOSE = Object.freeze({
  drop: new Drop(OWNER_CLOSE_KIND.drop), approve: new TaskApproval(OWNER_CLOSE_KIND.approve), approveStep: new StepApproval(OWNER_CLOSE_KIND.approveStep),
})

export function createOwnerService({ board, inventory, closes, sessionsFor, taskOut, instance = () => undefined }) {
  /** Refresh the decided task's live workers until the set is stable, then check the decision (a failed refresh: unknown). */
  async function verifyDecision(args) {
    const refreshed = new Map()
    const epochsOf = (doc) => new Map(activeBindings(doc, args.taskId).map((binding) => [TEXT.epochKey(binding.targetId, binding.endpointEpoch), binding]))
    for (let epochs = epochsOf(board.read()); [...epochs.keys()].some((key) => !refreshed.has(key)); epochs = epochsOf(board.read())) {
      await Promise.all([...epochs].filter(([key]) => !refreshed.has(key)).map(async ([key, { targetId, endpointEpoch }]) => {
        refreshed.set(key, await inventory.refresh(targetId, endpointEpoch))
      }))
    }
    const doc = board.read()
    const task = taskIn(doc, args.taskId)
    const current = sessionsFor(doc)(task.id).map((session) => refreshed.get(TEXT.epochKey(session.targetId, session.endpointEpoch)) ? session : { ...session, state: SESSION_STATE.unknown })
    const refused = decisionRefusal(task, args.reviewId, current)
    if (refused) throw refused
  }

  /** The review identifies one decision. Commit its fact with the status, even while the manager is busy. */
  function recordDecision(doc, { taskId, reviewId }, { action, detail, feedback, wake = true, ...cause }, at) {
    const task = taskIn(doc, taskId)
    const next = withActivity(doc, taskId, ACTIVITY.review, feedback === undefined ? action : action + ': ' + feedback, at)
    return withNotice(next, {
      noticeId: SCHEDULE.notice.owner + reviewId, taskIds: [taskId], reviewId, ...cause,
      ...(cause.closed ? { [COMPLETION.pending]: true } : {}),
      // L04: a final approval records its completion fact for main; send-back and step approval keep the
      // review-decision notice, and submit-only records no owner fact at all.
      text: cause.closed ? completionFact(task) : REVIEW.notice(task, action, detail, feedback), wake,
    })
  }

  /** L04: only the approval's own fully recorded close (after any required archive verified) releases its completion fact. */
  function settleCompletion(doc, taskId, reviewId) {
    const noticeId = SCHEDULE.notice.owner + reviewId
    const fact = doc.facts?.[noticeId]
    if (fact?.[COMPLETION.pending] !== true || fact.taskIds?.[0] !== taskId || doc.wakes?.[taskId]?.approval !== noticeId) return doc
    const { [COMPLETION.pending]: _pending, ...settled } = fact
    return { ...doc, facts: { ...doc.facts, [noticeId]: settled } }
  }

  /** Drop or Approve (`decision`: a review decision) as the shared close; the answer names what was done to each session. */
  async function ownerClose(close, args, decision) {
    let refused
    const done = await closes.closeTask({
      taskId: args.taskId, reason: close.parts.reason, endReason: close.parts.endReason, noticePrefix: SCHEDULE.notice.owner,
      ownerApproval: close.ownerApproval, select: close.selector(board.read(), args),
      check: async (doc) => {
        if (!decision) return close.check(doc, args)
        await verifyDecision(args)
        // The board may have changed during the refresh: check the version against the current one.
        const task = close.check(board.read(), args)
        const blocked = close.decisionBlock(task)
        if (blocked) throw blocked
        return task
      },
      change: (doc, at) => {
        // The stops may take time. Recheck this task in the writer, not the board revision.
        const task = taskIn(doc, args.taskId)
        refused = decision && (decisionRefusal(task, args.reviewId, []) || close.decisionBlock(task))
        if (refused) return undefined
        try {
          const next = close.change(doc, task, args, at)
          return next && { doc: decision ? recordDecision(next, args, decision, at) : next }
        } catch (error) {
          if (error.code !== CODE.stale) throw error
          // Keep cleanup for sessions already stopped, without changing the task's status.
          refused = error
          return undefined
        }
      },
      record: (doc, outcome) => {
        const recorded = close.record(doc, args.taskId, outcome)
        return decision?.closed ? settleCompletion(recorded, args.taskId, args.reviewId) : recorded
      },
      notice: (closed) => close.notice(closed),
    })
    const sessions = sessionsOut(done.results)
    const task = taskOut(args.taskId)
    // The task changed while its sessions were stopped: the owner hears why it kept its status.
    if (done.overtaken) {
      if (!refused) throw close.refusal(task, sessions)
      throw sessions.length ? transitionError({ ...refusalValue(refused), sessions }) : refused
    }
    return { ok: true, revision: done.revision, task, sessions, ...(done.archive === undefined ? {} : { archive: done.archive }) }
  }

  function approve(body) {
    const args = ownerArgs(body)
    reviewIdOf(args)
    const feedback = args.feedback === undefined ? undefined : taskText(args.feedback, REVIEW.feedback, 'feedback')
    const step = stepReviewOf(board.read().tasks.find((task) => task.id === args.taskId), args.reviewId)
    // Not a task close: Fishball hears it once, as information; the gate or completion wakes it.
    if (step) return ownerClose(OWNER_CLOSE.approveStep, args, { action: REVIEW.step.approved, detail: REVIEW.step.approvedDetail(step), stepId: step.id, feedback, wake: false })
    return ownerClose(OWNER_CLOSE.approve, args, { action: REVIEW.approved, detail: REVIEW.approvedDetail, feedback, closed: true, recipient: FACT_RECIPIENT.main })
  }

  /**
   * Send back by review ID (no version): in_progress, review closed and one owner instruction in one commit; idle workers
   * stay attached. The instruction's fact is keyed by this review (`owner:<reviewId>`), so a refiled review is a new
   * decision and this one's id is then refused (decisionRefusal) and queues nothing. Split task L02: a task with its own
   * Session is told alone (FACT_RECIPIENT.task: core's queue for that Session; main gets no wake); a task without one
   * keeps telling main, as its work returns do (W03).
   */
  async function sendBack(body) {
    const args = ownerArgs(body, false)
    reviewIdOf(args)
    const feedback = taskText(args.feedback, REVIEW.feedback, 'feedback')
    await verifyDecision(args)
    const result = await board.write((doc, at) => {
      const task = taskIn(doc, args.taskId)
      const refused = decisionRefusal(task, args.reviewId, sessionsFor(doc)(task.id))
      if (refused) throw refused
      // A step review sent back returns that step to in_progress, as a task Send back does the task; the task's status follows.
      const step = stepReviewOf(task, args.reviewId)
      const next = step
        ? settleProcedure(withTask(doc, task, revisedTask(task, { procedure: sentBackStep(task.procedure, step.id) }, at)), task.id, at)
        : withStatus(doc, task, STATUS.inProgress, at)
      const decision = step
        ? { action: REVIEW.step.sentBack, detail: REVIEW.step.sentBackDetail(step), stepId: step.id }
        : { action: REVIEW.sentBack, detail: REVIEW.sentBackDetail }
      const recipient = factAddress(task)
      return { doc: recordDecision(next, args, { ...decision, feedback, instruction: true, ...recipient }, at) }
    })
    return { ...result, task: taskOut(args.taskId) }
  }

  const reopenFailure = (sessionId, answer, reason = typeof answer?.code === 'string' && answer.code !== '' ? answer.code : OWNER.reopenFailure) =>
    refusal(CODE.taskReopenFailed, 'taskId', undefined, { sessionId, reason })

  /**
   * L07: the owner's Reopen of a closed task resumes its original task Session first (core's board-only
   * taskSessions.reopen: unarchive and explicit resume by id, no replacement); only that success commits the board's
   * new generation, status and one instruction fact addressed to that same task Session. A failed resume leaves the
   * task closed at the same version/generation with no new instruction. Old approval notes stay as history; the new
   * round still needs a fresh submission and approval.
   */
  async function reopen(body) {
    const args = ownerArgs(body)
    const instruction = instructionOf(args.instruction)
    // Validate the owner request against persisted state before any external side effect.
    const checked = taskAt(board.read(), args.taskId, args.expectedVersion)
    if (!isClosed(checked)) throw notAllowed(checked, [reopenedChange(checked).status], OWNER.hint.open)
    if (!hasTaskSession(checked)) throw refusal(CODE.taskSessionUnavailable, 'taskId')
    const sessionId = checked.taskSessionId
    const sessions = instance()?.[HOST.taskSessions]
    if (typeof sessions?.reopen !== 'function') throw reopenFailure(sessionId, undefined, OWNER.reopenUnavailable)
    let answer
    try { answer = await sessions.reopen({ taskId: checked.id, sessionId }) } catch { answer = undefined }
    if (answer?.ok !== true || answer.taskId !== checked.id || answer.sessionId !== sessionId) throw reopenFailure(sessionId, answer)
    const done = await board.write((doc, at) => {
      const task = taskAt(doc, args.taskId, args.expectedVersion)
      if (!isClosed(task)) throw notAllowed(task, [reopenedChange(task).status], OWNER.hint.open)
      if (task.taskSessionId !== sessionId) throw reopenFailure(sessionId, undefined, OWNER.reopenBindingChanged)
      const generation = (task[TASK_SESSION.generationField] ?? TASK_SESSION.firstGeneration) + 1
      let next = withChange(doc, task, { ...reopenedChange(task), [TASK_SESSION.generationField]: generation }, at)
      // Old-generation wake/admission state must not carry into the reopened generation.
      const wakes = { ...(next.wakes ?? {}) }
      delete wakes[task.id]
      next = { ...next, wakes }
      const reopened = next.tasks.find((item) => item.id === task.id)
      next = withActivity(next, task.id, ACTIVITY.owner, OWNER_TEXT.reopenActivity(instruction), at)
      const text = OWNER_TEXT.reopenNotice(reopened, instruction)
      return { doc: withNotice(next, {
        noticeId: newId(SCHEDULE.notice.wake), taskIds: [task.id], text, wake: true, instruction: true,
        repeatText: OWNER_TEXT.reopenInstruction(instruction), recipient: FACT_RECIPIENT.task,
      }) }
    })
    return { ...done, task: taskOut(args.taskId) }
  }

  return Object.freeze({ drop: (body) => ownerClose(OWNER_CLOSE.drop, ownerArgs(body)), approve, sendBack, reopen })
}
