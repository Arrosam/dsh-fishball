/**
 * The owner's task actions on the board (the user, 2026-11-30): Drop an open task, Approve one
 * awaiting review (docs/proposals/taskboard-approve/), Reopen a done or dropped one. Nothing else on
 * the board is the owner's to write: tasks, notes, statuses and routines are Fishball's, set through
 * its tools. Pure: the caller passes the clock and ids; the
 * session stops and releases happen before `dropCommit` (service.js), so the commit records them.
 */
import { ACTIVITY, APPROVE, CLOSED_STATUSES, CODE, END_REASON, LIMITS, OWNER, SESSION_STATE, STATUS, TRANSITION_CODE } from './constants.js'
import { codePoints, isRecord, refusal, revisedTask, transitionError } from './board.js'
import { activeBindings, anyIn, closeBindings, sameSession, sessionsOf, withActivity, withTasks } from './tasks.js'
import { usedOn } from './routine.js'
import { lockView } from './rules.js'
import { OWNER_TEXT, wakeEntry } from './wake.js'

const invalid = (field) => { throw refusal(CODE.invalidInput, field) }
const isClosed = (task) => CLOSED_STATUSES.includes(task.status)
const ALLOWED = Object.freeze({ drop: Object.freeze([STATUS.dropped]), approve: Object.freeze([STATUS.done]), reopen: Object.freeze([STATUS.todo]) })

/** The owner's request `{taskId, expectedVersion, ...}` checked as a record with these two fields. */
export function ownerArgs(body) {
  if (!isRecord(body)) invalid()
  if (typeof body.taskId !== 'string') invalid('taskId')
  if (!Number.isSafeInteger(body.expectedVersion)) invalid('expectedVersion')
  return body
}

/** The optional Reopen line: trimmed, none when empty, one line of at most OWNER.instructionChars. */
export function instructionOf(value) {
  if (value === undefined || value === null) return undefined
  if (typeof value !== 'string') invalid('instruction')
  const text = value.trim()
  if (OWNER.lineBreak.test(text) || codePoints(text) > OWNER.instructionChars) invalid('instruction')
  return text === '' ? undefined : text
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
 * Each active attachment of the task, and what Drop does to its session: a session that also serves
 * another open task is only detached, so that task's work goes on; every other one is stopped and
 * given back to the owner (the user's decision, 2026-11-30).
 */
export function dropPlan(doc, taskId) {
  const open = new Set(doc.tasks.filter((task) => !isClosed(task) && task.id !== taskId).map((task) => task.id))
  const others = activeBindings(doc).filter((binding) => open.has(binding.taskId))
  return activeBindings(doc, taskId).map((binding) => ({ binding, release: !others.some((other) => sameSession(other, binding)) }))
}

/**
 * The Drop's one commit, after its sessions were handled: the task's attachments closed, its status
 * dropped, the owner's line in its activity and the one notice that tells Fishball (never a wake: a
 * dropped task is not to be continued). `results`: `{binding, outcome}` per planned attachment
 * (OWNER.outcome). Never refuses once the sessions were handled, so what was done to them is always
 * recorded and told:
 * - a session attached while the drop ran was not stopped: it is detached and listed as such;
 * - a task Fishball closed meanwhile keeps its status (its attachments still close, and Fishball is
 *   told what the drop did to them); `overtaken` says so to the owner.
 * @returns {{doc, results, overtaken: boolean}}
 */
export function dropCommit(doc, { taskId, results, at, noticeId }) {
  const task = doc.tasks.find((item) => item.id === taskId)
  const planned = new Set(results.map(({ binding }) => binding.bindingId))
  const all = [...results, ...activeBindings(doc, taskId).filter((binding) => !planned.has(binding.bindingId)).map((binding) => ({ binding, outcome: OWNER.outcome.detached }))]
  let next = closeBindings(doc, (binding) => binding.taskId === taskId, END_REASON.dropped, at)
  const overtaken = task === undefined || isClosed(task)
  if (!overtaken) {
    const index = next.tasks.findIndex((item) => item.id === taskId)
    next = withTasks(next, next.tasks.with(index, revisedTask(task, { status: STATUS.dropped }, at)), { at })
    next = withActivity(next, taskId, ACTIVITY.owner, OWNER_TEXT.dropActivity(all), at)
  }
  const text = overtaken ? task && all.length > 0 && OWNER_TEXT.dropOvertaken(task, all) : OWNER_TEXT.dropNotice(task, all)
  const outbox = text ? [...next.outbox, { noticeId, taskIds: [], text, wake: false }] : next.outbox
  return { doc: { ...next, outbox }, results: all, overtaken }
}

/**
 * The Approve's one commit (the approved design, docs/proposals/taskboard-approve/; called only
 * through service.js ownerCloseToDone): the awaiting_review task to done, the owner's line in its
 * activity, and one notice that tells Fishball (`wake: false`, like Drop's: information only, never a
 * request for more work). The manual status table is not consulted: this is the owner's own write,
 * as Drop and Reopen are. A version the owner did not see is refused stale before this (ownedTask).
 * The status is checked first, inside the commit: a task Fishball or the host moved meanwhile is
 * refused with what the owner can act on. Until the shared close path replaces it (ownerCloseToDone's
 * MERGE POINT), attachments are kept, and an attached session that already runs or waits refuses:
 * the host is about to move the task (the same lock as Fishball's manual changes, rules.js lockView).
 */
export function approveCommit(doc, { task, at, noticeId, stateOf }) {
  if (task.status !== STATUS.awaitingReview) throw notAllowed(task, ALLOWED.approve, APPROVE.hint.notAwaiting)
  const lock = lockView(task, sessionsOf(doc, task.id, stateOf))
  if (lock) throw notAllowed(task, ALLOWED.approve, APPROVE.hint.busy, lock.code)
  const index = doc.tasks.indexOf(task)
  let next = withTasks(doc, doc.tasks.with(index, revisedTask(task, { status: STATUS.done }, at)), { at })
  next = withActivity(next, task.id, ACTIVITY.owner, OWNER_TEXT.approveActivity, at)
  // No task ids: the scheduler's flush retires a notice whose tasks stopped being eligible, and a done
  // task never is; this notice must reach Fishball once all the same (as Drop's does).
  return { ...next, outbox: [...next.outbox, { noticeId, taskIds: [], text: OWNER_TEXT.approveNotice(task), wake: false }] }
}

/**
 * The Reopen's one commit: the done or dropped task back to todo (no session is attached), the
 * owner's line in its activity, and the owner's wake reserved at once. The wake is the owner's, not
 * the routine's: it is issued past the routine's gates but debited like any wake (today's count, the
 * next interval), and it starts the task's new episode, so the scheduler adds no second wake before
 * Fishball's next stop. Without a running session check a closed task could be reopened under a
 * session the host is about to force in_progress, so that is refused as for any manual change.
 * Accepted: an older multi-task wake still waiting in the outbox that names this task (kept because
 * another of its tasks is eligible) is still sent; its entry for this task is then stale beside the
 * owner's wake. Rewriting a reserved notice would break its dedupe key's one-text promise.
 */
export function reopenCommit(doc, { task, instruction, at, noticeId, stateOf, timeZone }) {
  if (!isClosed(task)) throw notAllowed(task, ALLOWED.reopen, OWNER.hint.open)
  const sessions = sessionsOf(doc, task.id, stateOf)
  if (anyIn(sessions, SESSION_STATE.running)) throw notAllowed(task, ALLOWED.reopen, OWNER.hint.running, TRANSITION_CODE.stillRunning)
  const index = doc.tasks.indexOf(task)
  const reopened = revisedTask(task, { status: STATUS.todo }, at)
  let next = withTasks(doc, doc.tasks.with(index, reopened), { at })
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
