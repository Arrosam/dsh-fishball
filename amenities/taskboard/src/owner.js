/**
 * The owner's task actions on the board (the user, 2026-11-30): Drop an open task, Approve one
 * awaiting review (docs/proposals/taskboard-approve/), Reopen a done or dropped one. Nothing else on
 * the board is the owner's to write: tasks, notes and statuses are Fishball's, set through
 * its tools. Pure: the caller passes the clock and ids; Drop and Approve run through the shared close
 * (close.js, service.js closeTask), which stops, detaches and releases the sessions.
 */
import { APPROVE, END_REASON, OWNER } from './constants/closes.js'
import { ACTIVITY } from './constants/presentation.js'
import { PROCEDURE } from './constants/procedures.js'
import { STATUS } from './constants/statuses.js'
import { CODE, TRANSITION_CODE } from './constants/transitions.js'
import { codePoints, invalid, isRecord, refusal, transitionError } from './input.js'
import { checkVersion, revisedTask } from './revision.js'
import { sessionsOf, settleProcedure, withActivity, withStatus } from './tasks.js'
import { closeNotice, isClosed, stepCloseNotice } from './close.js'
import { OWNER_TEXT, wakeEntry } from './wake.js'
import { stepReviewOf } from './procedure-snapshot.js'
import { approvedStep } from './procedure-transitions.js'

const ALLOWED = Object.freeze({ drop: Object.freeze([STATUS.dropped]), approve: Object.freeze([STATUS.done]), reopen: Object.freeze([STATUS.todo]) })

/**
 * The owner's request `{taskId, expectedVersion, ...}` checked as a record with these two fields;
 * Send back's `{taskId, reviewId, ...}` decides by its review ID and needs no version (`versioned` false).
 */
export function ownerArgs(body, versioned = true) {
  if (!isRecord(body)) invalid()
  if (typeof body.taskId !== 'string') invalid('taskId')
  if (versioned && !Number.isSafeInteger(body.expectedVersion)) invalid('expectedVersion')
  return body
}

/**
 * The Reopen's required line (the user, 2026-11-30: a reopen must say why and how to go on):
 * trimmed, not empty, one line of at most OWNER.instructionChars.
 */
export function instructionOf(value) {
  if (typeof value !== 'string') invalid('instruction')
  const text = value.trim()
  if (text === '' || OWNER.lineBreak.test(text) || codePoints(text) > OWNER.instructionChars) invalid('instruction')
  return text
}

/** The task the owner named at the version they saw, or the refusal (not found, stale). */
export function ownedTask(doc, { taskId, expectedVersion }) {
  const task = doc.tasks.find((item) => item.id === taskId)
  if (task === undefined) throw refusal(CODE.notFound, 'taskId')
  checkVersion(task, expectedVersion)
  return task
}

/**
 * A status the owner's action cannot leave from, in the shape of the tools' transition refusal, with
 * a hint the owner can follow on the board (OWNER.hint), not the tools' status moves.
 */
const notAllowed = (task, to, hint, code = TRANSITION_CODE.notAllowed) => transitionError({
  ok: false, code, taskId: task.id, from: task.status, to: to[0], allowed: [], hint,
})

/**
 * The owner's closes (the user, 2026-11-30: a task that becomes done or dropped by any path has its
 * sessions stopped, detached and released), each one shared close (close.js, service ownerClose) that
 * differs only in these parts:
 * - `reason`, `endReason`: the connector's stop/release reason and the attachments' end reason;
 * - `from(task)` (task closes): whether the task may be closed so (checked before any stop, and again in
 *   the commit: a task Fishball changed meanwhile keeps its status, `overtaken`); `to`, `hint`: its refusal;
 * - `activity`, `notice`, `overtaken`: the owner's activity line and Fishball's one notice (never
 *   a wake), both naming what was done to each session.
 */
const OWNER_CLOSE_KIND = Object.freeze({
  drop: Object.freeze({
    reason: OWNER.reason, endReason: END_REASON.dropped, from: (task) => !isClosed(task), to: ALLOWED.drop, hint: OWNER.hint.closed,
    activity: OWNER_TEXT.dropActivity, notice: OWNER_TEXT.dropNotice, overtaken: OWNER_TEXT.dropOvertaken,
  }),
  // Approve (the approved design, docs/proposals/taskboard-approve/): only an awaiting_review task, to
  // done, Fishball told once that it is information only. It decides a review, so the review service
  // checks it like Send back (reviews.js decisionRefusal: a running or waiting worker refuses it) plus the version.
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
 * One owner close of a task at the version the owner saw, as the parts of the shared close
 * (close-service.js closeTask). Variants override only what they select (`target`), what they apply
 * (`apply`, `selector`) and Fishball's notice of a settled close (`settledNotice`); the version
 * checks, the refusal, the activity line and the overtaken notice are this base's.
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
  /** Before any stop: the task the owner named, at the version they saw. */
  check(doc, args) { return ownedTask(doc, args) }
  /** Apply the close only if it still applies (`target`) to the same version after stopping the sessions. */
  change(doc, task, args, at) {
    const target = this.target(task, args)
    if (!target) return undefined
    checkVersion(task, args.expectedVersion)
    return this.apply(doc, task, target, at)
  }
  /** Which of the task's bindings it stops and releases: every one (a task close). */
  selector() { return undefined }
  /** The owner's activity line, once the sessions' outcomes are known; none for an overtaken close. */
  record(doc, taskId, { results, overtaken, at }) {
    return overtaken ? doc : withActivity(doc, taskId, ACTIVITY.owner, this.parts.activity(results), at)
  }
  /** Fishball's one notice: what was done to the sessions of an overtaken close (none when it had none), else the settled one. */
  notice(closed) {
    if (!closed.overtaken) return this.settledNotice(closed)
    return (closed.results.length > 0 && this.parts.overtaken(closed.before, closed.results)) || undefined
  }
}

/** A close of the whole task to `parts.to`, while `parts.from(task)` holds. */
class TaskClose extends VersionedClose {
  target(task) { return this.parts.from(task) }
  apply(doc, task, _target, at) { return withStatus(doc, task, this.parts.to[0], at) }
}

/** The owner's Drop: not a review decision, so its own check refuses a task it cannot drop before any stop. */
class Drop extends TaskClose {
  check(doc, args) {
    const task = super.check(doc, args)
    if (!this.parts.from(task)) throw this.refusal(task)
    return task
  }
  settledNotice({ before, results }) { return this.parts.notice(before, results) }
}

/** The owner's Approve of a task review: Fishball hears only of a session that could not be stopped or released. */
class TaskApproval extends TaskClose {
  get ownerApproval() { return true }
  settledNotice(closed) { return closeNotice(closed) }
}

/**
 * The owner's Approve of a step review: the step's sessions only are stopped, detached and released, the
 * step is done and the procedure may advance (its gate or its completion then wakes Fishball); the task
 * stays open.
 */
class StepApproval extends VersionedClose {
  target(task, args) { return stepReviewOf(task, args.reviewId) }
  apply(doc, task, step, at) {
    const next = { ...doc, tasks: doc.tasks.with(doc.tasks.indexOf(task), revisedTask(task, { procedure: approvedStep(task.procedure, step.id, at) }, at)) }
    return settleProcedure(withActivity(next, task.id, ACTIVITY.step, PROCEDURE.activity(PROCEDURE.stepAction.done, step), at), task.id, at)
  }
  selector(doc, args) {
    const step = this.target(doc.tasks.find((task) => task.id === args.taskId), args)
    return (binding) => step !== undefined && binding.stepId === step.id
  }
  settledNotice(closed) { return stepCloseNotice(closed) }
}
export const OWNER_CLOSE = Object.freeze({
  drop: new Drop(OWNER_CLOSE_KIND.drop), approve: new TaskApproval(OWNER_CLOSE_KIND.approve), approveStep: new StepApproval(OWNER_CLOSE_KIND.approveStep),
})

/**
 * Reopen to passive Todo (a closed task has no sessions, so none is started); the owner's
 * instruction is delivered as an owner instruction (scheduler.js: not held for a new stop), then
 * repeated after each of Fishball's turns while the task stays todo.
 */
export function reopenCommit(doc, { task, instruction, at, noticeId, stateOf }) {
  if (!isClosed(task)) throw notAllowed(task, ALLOWED.reopen, OWNER.hint.open)
  let next = withStatus(doc, task, STATUS.todo, at)
  const reopened = next.tasks[doc.tasks.indexOf(task)]
  next = withActivity(next, task.id, ACTIVITY.owner, OWNER_TEXT.reopenActivity(instruction), at)
  const text = OWNER_TEXT.reopenNotice(wakeEntry({ task: reopened, sessions: sessionsOf(next, task.id, stateOf) }), instruction)
  const notice = { noticeId, taskIds: [task.id], text, wake: true, owner: true, instruction: true }
  return { ...next, outbox: [...next.outbox, notice] }
}