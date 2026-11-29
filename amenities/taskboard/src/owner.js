/**
 * The owner's two task actions on the board (the user, 2026-11-30): Drop an open task, Reopen a
 * done or dropped one. Nothing else on the board is the owner's to write: tasks, notes, statuses and
 * routines are Fishball's, set through its tools. Pure: the caller passes the clock and ids; the
 * Drop runs through the shared close (close.js, service.js closeTask), which stops, detaches and releases the sessions.
 */
import { ACTIVITY, CODE, END_REASON, LIMITS, OWNER, STATUS, TRANSITION_CODE } from './constants.js'
import { codePoints, isRecord, refusal, revisedTask, transitionError } from './board.js'
import { closeBindings, sessionsOf, withActivity, withTasks } from './tasks.js'
import { isClosed } from './close.js'
import { usedOn } from './routine.js'
import { OWNER_TEXT, wakeEntry } from './wake.js'

const invalid = (field) => { throw refusal(CODE.invalidInput, field) }
const ALLOWED = Object.freeze({ drop: Object.freeze([STATUS.dropped]), reopen: Object.freeze([STATUS.todo]) })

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

/**
 * The owner's answer when Fishball closed the task while the drop stopped its sessions: the usual
 * refusal, carrying what was done to the sessions (`sessions`), which stands.
 */
export function overtakenRefusal(task, sessions) {
  // Tasks are never deleted (no hard delete since 2026-11-30), so the task is still on the board.
  return transitionError({ ...notAllowed(task, ALLOWED.drop, OWNER.hint.closed).transition, sessions })
}

/** Drop applies to an open task only. */
export function assertDroppable(task) {
  if (isClosed(task)) throw notAllowed(task, ALLOWED.drop, OWNER.hint.closed)
}

/**
 * The Drop's status change in the shared close (close.js closeCommit), on the document whose
 * attachments are already closed: dropped, or undefined when Fishball closed the task meanwhile (it
 * keeps its status). The owner's activity line follows once the sessions' outcomes are known.
 */
export function dropChange(doc, taskId, at) {
  const task = doc.tasks.find((item) => item.id === taskId)
  if (isClosed(task)) return undefined
  return withTasks(doc, doc.tasks.with(doc.tasks.indexOf(task), revisedTask(task, { status: STATUS.dropped }, at)), { at })
}

/** The Drop's one notice (never a wake: a dropped task is not to be continued), or what was done for an overtaken one. */
export const dropNotice = ({ before, results, overtaken }) => (overtaken ? results.length > 0 && OWNER_TEXT.dropOvertaken(before, results) : OWNER_TEXT.dropNotice(before, results)) || undefined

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