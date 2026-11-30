/**
 * The owner's task actions on the board (the user, 2026-11-30): Drop an open task, Approve one
 * awaiting review (docs/proposals/taskboard-approve/), Reopen a done or dropped one. Nothing else on
 * the board is the owner's to write: tasks, notes, statuses and routines are Fishball's, set through
 * its tools. Pure: the caller passes the clock and ids; Drop and Approve run through the shared close
 * (close.js, service.js closeTask), which stops, detaches and releases the sessions.
 */
import { ACTIVITY, APPROVE, CODE, END_REASON, LIMITS, OWNER, STATUS, TRANSITION_CODE } from './constants.js'
import { codePoints, isRecord, refusal, revisedTask, transitionError } from './board.js'
import { closeBindings, sessionsOf, withActivity, withTasks } from './tasks.js'
import { isClosed } from './close.js'
import { usedOn } from './routine.js'
import { OWNER_TEXT, wakeEntry } from './wake.js'

const invalid = (field) => { throw refusal(CODE.invalidInput, field) }
const ALLOWED = Object.freeze({ drop: Object.freeze([STATUS.dropped]), approve: Object.freeze([STATUS.done]), reopen: Object.freeze([STATUS.todo]) })

/** The owner's request `{taskId, expectedVersion, ...}` checked as a record with these two fields. */
export function ownerArgs(body) {
  if (!isRecord(body)) invalid()
  if (typeof body.taskId !== 'string') invalid('taskId')
  if (!Number.isSafeInteger(body.expectedVersion)) invalid('expectedVersion')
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
  if (task.version !== expectedVersion) throw refusal(CODE.stale, 'expectedVersion')
  return task
}

/**
 * A status the owner's action cannot leave from, in the shape of the tools' transition refusal, with
 * a hint the owner can follow on the board (OWNER.hint), not the tools' status moves.
 */
const notAllowed = (task, to, hint, code = TRANSITION_CODE.notAllowed) => transitionError({
  ok: false, code, taskId: task.id, from: task.status, to: to[0], allowed: [], hint,
})

/** The task's status set to `status` on `doc` (whose attachments the shared close already closed). */
const withStatus = (doc, task, status, at) => withTasks(doc, doc.tasks.with(doc.tasks.indexOf(task), revisedTask(task, { status }, at)), { at })

/**
 * The owner's two closes (the user, 2026-11-30: a task that becomes done or dropped by any path has
 * its sessions stopped, detached and released; one shared with another open task is only detached),
 * each one shared close (close.js, service.js ownerClose) that differs only in these parts:
 * - `reason`, `endReason`: the connector's stop/release reason and the attachments' end reason;
 * - `from(task)`: whether the task may be closed so (checked before any stop, and again in the
 *   commit: a task Fishball changed meanwhile keeps its status, `overtaken`); `to`, `hint`: its refusal;
 * - `activity`, `notice`, `overtaken`: the owner's activity line and Fishball's one notice (never
 *   a wake), both naming what was done to each session.
 */
const OWNER_CLOSE_KIND = Object.freeze({
  drop: Object.freeze({
    reason: OWNER.reason, endReason: END_REASON.dropped, from: (task) => !isClosed(task), to: ALLOWED.drop, hint: OWNER.hint.closed,
    activity: OWNER_TEXT.dropActivity, notice: OWNER_TEXT.dropNotice, overtaken: OWNER_TEXT.dropOvertaken,
  }),
  // Approve (the approved design, docs/proposals/taskboard-approve/): only an awaiting_review task, to
  // done, Fishball told once that it is information only. Not refused while a session runs or waits:
  // closing is allowed under every lock (C §3.1), and the close stops that session first.
  approve: Object.freeze({
    reason: APPROVE.reason, endReason: END_REASON.closed, from: (task) => task.status === STATUS.awaitingReview, to: ALLOWED.approve, hint: APPROVE.hint.notAwaiting,
    activity: OWNER_TEXT.approveActivity, notice: OWNER_TEXT.approveNotice, overtaken: OWNER_TEXT.approveOvertaken,
  }),
})

/** One owner close (`kind`: drop or approve) as the parts of service.js closeTask. */
class OwnerClose {
  constructor(kind) { this.kind = OWNER_CLOSE_KIND[kind] }
  get reason() { return this.kind.reason }
  get endReason() { return this.kind.endReason }
  /** The refusal of a task this close does not apply to, carrying `sessions` when they were already handled. */
  refusal(task, sessions) {
    const error = notAllowed(task, this.kind.to, this.kind.hint)
    return sessions === undefined ? error : transitionError({ ...error.transition, sessions })
  }
  /** Before any stop: the task the owner named, at the version they saw, that this close applies to. */
  check(doc, args) {
    const task = ownedTask(doc, args)
    if (!this.kind.from(task)) throw this.refusal(task)
  }
  /** The status change, on the document whose attachments are already closed; undefined when it no longer applies. */
  change(doc, taskId, at) {
    const task = doc.tasks.find((item) => item.id === taskId)
    return this.kind.from(task) ? withStatus(doc, task, this.kind.to[0], at) : undefined
  }
  /** The owner's activity line, once the sessions' outcomes are known; none for an overtaken close. */
  record(doc, taskId, { results, overtaken, at }) {
    return overtaken ? doc : withActivity(doc, taskId, ACTIVITY.owner, this.kind.activity(results), at)
  }
  /** Fishball's one notice, or what was done to the sessions of an overtaken close (none when it had none). */
  notice({ before, results, overtaken }) {
    return (overtaken ? results.length > 0 && this.kind.overtaken(before, results) : this.kind.notice(before, results)) || undefined
  }
}
export const OWNER_CLOSE = Object.freeze({ drop: new OwnerClose('drop'), approve: new OwnerClose('approve') })

/**
 * The Reopen's one commit: the done or dropped task back to todo (no session is attached), the
 * owner's line in its activity, and the owner's wake reserved at once. The wake is the owner's, not
 * the routine's: it is issued past the routine's gates but debited like any wake (today's count, the
 * next interval), and it starts the task's new episode, so the scheduler adds no second wake before
 * Fishball's next stop. A closed task has no attachments (close.js), so a reopened one starts with
 * no session, and no session can force it at once.
 * Accepted: an older multi-task wake still waiting in the outbox that names this task (kept because
 * another of its tasks is eligible) is still sent; its entry for this task is then stale beside the
 * owner's wake. Rewriting a reserved notice would break its dedupe key's one-text promise.
 */
export function reopenCommit(doc, { task, instruction, at, noticeId, stateOf, timeZone }) {
  if (!isClosed(task)) throw notAllowed(task, ALLOWED.reopen, OWNER.hint.open)
  // A closed task has no attachments (close.js); one left on a board saved before that rule is
  // detached here, so the reopened task starts with no session (its sweep stops and releases those).
  const cleared = closeBindings(doc, (binding) => binding.taskId === task.id, END_REASON.closed, at)
  const sessions = sessionsOf(cleared, task.id, stateOf)
  const index = cleared.tasks.indexOf(task)
  const reopened = revisedTask(task, { status: STATUS.todo }, at)
  let next = withTasks(cleared, cleared.tasks.with(index, reopened), { at })
  next = withActivity(next, task.id, ACTIVITY.owner, OWNER_TEXT.reopenActivity(instruction), at)
  next = withActivity(next, task.id, ACTIVITY.wake, noticeId, at)
  const wake = next.wakes[task.id] ?? { issued: [] }
  const issued = [...wake.issued, at].slice(-LIMITS.issued)
  const routine = next.routines[task.id]
  const usage = routine?.maxWakesPerDay ? { used: usedOn(issued, at, timeZone), limit: routine.maxWakesPerDay } : undefined
  const text = OWNER_TEXT.reopenNotice(wakeEntry({ task: reopened, sessions, usage }), instruction)
  // `owner`: kept until delivered while the task is open, even if it stops being eligible (the
  // scheduler's flush): the owner's instruction is not lost to an expired routine or a running session.
  const notice = { noticeId, taskIds: [task.id], text, wake: true, owner: true }
  // The last stop already seen (or held) is this wake's stop, so it does not wake the task a second time.
  const stopKey = next.heldStop ?? next.stops ?? wake.stopKey
  return {
    ...next, wakes: { ...next.wakes, [task.id]: { ...wake, issued, eligibleSince: at, ...(stopKey ? { stopKey } : {}) } },
    outbox: [...next.outbox, notice],
  }
}