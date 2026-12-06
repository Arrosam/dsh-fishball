/**
 * The owner's task decisions (the user, 2026-11-30; docs/design/taskboard-v3 "Send back"): Drop an
 * open task, Approve one awaiting review (or a step review), Send back a review, Reopen a done or
 * dropped one. Nothing else on the board is the owner's to write. Drop and Approve run through the
 * shared close (close.js); a review decision is verified against freshly refreshed workers.
 */
import { APPROVE, END_REASON, OWNER } from './constants/closes.js'
import { ACTIVITY, TEXT } from './constants/presentation.js'
import { PROCEDURE } from './constants/procedures.js'
import { SCHEDULE } from './constants/scheduling.js'
import { SESSION_STATE, STATUS } from './constants/statuses.js'
import { CODE, TRANSITION_CODE } from './constants/transitions.js'
import { checkVersion, codePoints, invalid, isRecord, refusalValue, revisedTask, taskText, transitionError } from './input.js'
import { activeBindings, sessionsOf, settleProcedure, withActivity, withNotice, withStatus, withTask } from './tasks.js'
import { closeNotice, isClosed, stepCloseNotice } from './close.js'
import { OWNER_TEXT, wakeEntry } from './wake.js'
import { newId, sessionsOut, taskAt, taskIn } from './board-context.js'
import { REVIEW, decisionRefusal } from './reviews.js'
import { approvedStep, sentBackStep, stepReviewOf } from './procedures.js'

const ALLOWED = Object.freeze({ drop: Object.freeze([STATUS.dropped]), approve: Object.freeze([STATUS.done]), reopen: Object.freeze([STATUS.todo]) })

/** `{taskId, expectedVersion, ...}`; Send back decides by its review ID and needs no version (`versioned` false). */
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

/** A status the owner's action cannot leave from, as the tools' transition refusal with the owner's own hint. */
const notAllowed = (task, to, hint, code = TRANSITION_CODE.notAllowed) => transitionError({
  ok: false, code, taskId: task.id, from: task.status, to: to[0], allowed: [], hint,
})

/**
 * The parts in which the owner's closes differ: the connector's reason and the attachments' end
 * reason; `from(task)`, whether the task may be closed so (checked before any stop and again in the
 * commit: a task Fishball changed meanwhile keeps its status, `overtaken`); `to`, `hint`: its refusal;
 * the owner's activity line and Fishball's one notice (never a wake).
 */
const OWNER_CLOSE_KIND = Object.freeze({
  drop: Object.freeze({
    reason: OWNER.reason, endReason: END_REASON.dropped, from: (task) => !isClosed(task), to: ALLOWED.drop, hint: OWNER.hint.closed,
    activity: OWNER_TEXT.dropActivity, notice: OWNER_TEXT.dropNotice, overtaken: OWNER_TEXT.dropOvertaken,
  }),
  // Approve decides a review, so it is checked like Send back (a running or waiting worker refuses it) plus the version.
  approve: Object.freeze({
    reason: APPROVE.reason, endReason: END_REASON.closed, from: (task) => task.status === STATUS.awaitingReview, to: ALLOWED.approve, hint: APPROVE.hint.notAwaiting,
    activity: OWNER_TEXT.approveActivity, overtaken: OWNER_TEXT.approveOvertaken,
  }),
  // A step review's Approve (the owner, Q8): the same route and checks, but it ends the step, not the task.
  approveStep: Object.freeze({
    reason: PROCEDURE.reason, endReason: END_REASON.closed, to: ALLOWED.approve, hint: APPROVE.hint.stepNotInReview,
    activity: OWNER_TEXT.stepApproveActivity, overtaken: OWNER_TEXT.approveOvertaken,
  }),
})

/**
 * One owner close of a task at the version the owner saw. Variants override only what they select
 * (`target`), what they apply (`apply`, `selector`) and Fishball's notice of a settled close
 * (`settledNotice`); the version checks, the refusal, the activity line and the overtaken notice are this base's.
 */
class VersionedClose {
  constructor(parts) { this.parts = parts }
  get reason() { return this.parts.reason }
  get endReason() { return this.parts.endReason }
  /** Only the owner's task Approve marks its commit, so the sidebar does not announce it back (store.js). */
  get ownerApproval() { return false }
  /** The refusal of a task this close does not apply to, carrying `sessions` when they were already handled. */
  refusal(task, sessions) {
    const error = notAllowed(task, this.parts.to, this.parts.hint)
    return sessions === undefined ? error : transitionError({ ...error.transition, sessions })
  }
  check(doc, args) { return taskAt(doc, args.taskId, args.expectedVersion) }
  /** Apply the close only if it still applies (`target`) to the same version after stopping the sessions. */
  change(doc, task, args, at) {
    const target = this.target(task, args)
    if (!target) return undefined
    checkVersion(task, args.expectedVersion)
    return this.apply(doc, task, target, at)
  }
  /** Every binding of the task (a task close). */
  selector() { return undefined }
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

/** Fishball hears of an approved task only for a session that could not be stopped or released. */
class TaskApproval extends TaskClose {
  get ownerApproval() { return true }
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

/**
 * @param deps.board - the Store; deps.inventory - `refresh(targetId, endpointEpoch)` (sessions.js);
 *   deps.closes - the close service; deps.sessionsFor(doc)(taskId); deps.stateOf; deps.taskOut(taskId).
 */
export function createOwnerService({ board, inventory, closes, sessionsFor, stateOf, taskOut }) {
  /**
   * Refresh the currently attached workers of the decided task, then check the decision against the
   * live set: a set that changed meanwhile is refreshed again, never compared with an earlier one; a
   * failed refresh matters only for a binding that is still live (its session is then unknown).
   */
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

  /** Reserve the decision's stable coordinator message in the same commit as the status (`wake`: a flag, or a rule on the decided task). */
  function recordDecision(doc, { taskId, reviewId }, { action, detail, feedback, closed, instruction, wake = true }, at) {
    const task = taskIn(doc, taskId)
    const next = withActivity(doc, taskId, ACTIVITY.review, feedback === undefined ? action : action + ': ' + feedback, at)
    return withNotice(next, {
      noticeId: SCHEDULE.notice.owner + reviewId, taskIds: [taskId],
      text: REVIEW.notice(task, action, detail, feedback), wake: typeof wake === 'function' ? wake(task) : wake, owner: true, ...(closed ? { closed: true } : {}), ...(instruction ? { instruction: true } : {}),
    })
  }

  /** Drop or Approve (`decision`: a review decision) as the shared close; the answer names what was done to each session. */
  async function ownerClose(close, args, decision) {
    let refused
    const done = await closes.closeTask({
      taskId: args.taskId, reason: close.reason, endReason: close.endReason, noticePrefix: SCHEDULE.notice.owner,
      ownerApproval: close.ownerApproval, select: close.selector(board.read(), args),
      check: async (doc) => {
        if (!decision) return close.check(doc, args)
        await verifyDecision(args)
        // The board may have changed during the refresh: check the version against the current one.
        return close.check(board.read(), args)
      },
      change: (doc, at) => {
        // The stops may take time. Recheck this task in the writer, not the board revision.
        const task = taskIn(doc, args.taskId)
        refused = decision && decisionRefusal(task, args.reviewId, [])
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
      record: (doc, outcome) => close.record(doc, args.taskId, outcome),
      notice: (closed) => close.notice(closed),
    })
    const sessions = sessionsOut(done.results)
    const task = taskOut(args.taskId)
    // The task changed while its sessions were stopped: the owner hears why it kept its status.
    if (done.overtaken) {
      if (!refused) throw close.refusal(task, sessions)
      throw sessions.length ? transitionError({ ...refusalValue(refused), sessions }) : refused
    }
    return { ok: true, revision: done.revision, task, sessions }
  }

  function approve(body) {
    const args = ownerArgs(body)
    reviewIdOf(args)
    const feedback = args.feedback === undefined ? undefined : taskText(args.feedback, REVIEW.feedback, 'feedback')
    const step = stepReviewOf(board.read().tasks.find((task) => task.id === args.taskId), args.reviewId)
    // Not a task close: Fishball hears it once, as information; the gate or completion wakes it. A
    // todo task (its review was filed while todo, after a Send back) has neither, so the notice wakes.
    if (step) return ownerClose(OWNER_CLOSE.approveStep, args, { action: REVIEW.step.approved, detail: REVIEW.step.approvedDetail(step), feedback, wake: (task) => task.status === STATUS.todo })
    return ownerClose(OWNER_CLOSE.approve, args, { action: REVIEW.approved, detail: REVIEW.approvedDetail, feedback, closed: true })
  }

  /**
   * Send back: the filed review ID is the decision token (no task version). Accepted with no worker
   * or only idle ones: Todo, the review closed, the feedback recorded and one owner instruction
   * reserved under the review ID, in one commit; idle workers stay attached and none is started.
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
      // A step review sent back reopens that step; the task returns to todo as a task Send back does.
      const step = stepReviewOf(task, args.reviewId)
      const reopened = step ? revisedTask(task, { procedure: sentBackStep(task.procedure, step.id) }, at) : task
      const next = withStatus(withTask(doc, task, reopened), reopened, STATUS.todo, at)
      const decision = step
        ? { action: REVIEW.step.sentBack, detail: REVIEW.step.sentBackDetail(step) }
        : { action: REVIEW.sentBack, detail: REVIEW.sentBackDetail }
      return { doc: recordDecision(next, args, { ...decision, feedback, instruction: true }, at) }
    })
    return { ...result, task: taskOut(args.taskId) }
  }

  /**
   * Reopen to passive Todo (a closed task has no sessions, so none is started); the owner's
   * instruction is delivered as an owner instruction (scheduler.js: not held for a new stop), then
   * repeated after each of Fishball's turns while the task stays todo.
   */
  async function reopen(body) {
    const args = ownerArgs(body)
    const instruction = instructionOf(args.instruction)
    const done = await board.write((doc, at) => {
      const task = taskAt(doc, args.taskId, args.expectedVersion)
      if (!isClosed(task)) throw notAllowed(task, ALLOWED.reopen, OWNER.hint.open)
      let next = withStatus(doc, task, STATUS.todo, at)
      const reopened = next.tasks[doc.tasks.indexOf(task)]
      next = withActivity(next, task.id, ACTIVITY.owner, OWNER_TEXT.reopenActivity(instruction), at)
      const text = OWNER_TEXT.reopenNotice(wakeEntry({ task: reopened, sessions: sessionsOf(next, task.id, stateOf) }), instruction)
      return { doc: withNotice(next, { noticeId: newId(SCHEDULE.notice.wake), taskIds: [task.id], text, wake: true, owner: true, instruction: true }) }
    })
    return { ...done, task: taskOut(args.taskId) }
  }

  return Object.freeze({ drop: (body) => ownerClose(OWNER_CLOSE.drop, ownerArgs(body)), approve, sendBack, reopen })
}
