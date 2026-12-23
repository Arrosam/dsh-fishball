/**
 * A task's incident: why nobody leads it any more, as one record (`wakes[taskId].failed`) and one waking notice to its
 * manager (its Project session; main for Default). Every cause goes through here, so a give-up, the end of its turn, a
 * failed start and reminders in vain never tell the same thing twice, and a move hands an unread notice on.
 * The record is `{noticeId, projectId, cause, code?, reason?, progress?, count?, steps?, told?, tried?, before?, unread?, again?}`;
 * `told`: the manager took the notice in; `before`: the reminders in vain a later failure stands in front of; `unread`: the
 * notice left the queue without being read, `again` times told anew.
 */
import { EXCHANGE_LIMIT, EXCHANGE_TEXT, TASK_ACTION } from './constants/exchanges.js'
import { FAILURE } from './constants/failures.js'
import { TOOL } from './constants/host.js'
import { SCHEDULE } from './constants/scheduling.js'
import { isClosed } from './constants/statuses.js'
import { CODE } from './constants/transitions.js'
import { codePoints, invalid, nonblank, refusal } from './input.js'
import { boundTask, managerAddress, withNotice, withTaskWake } from './tasks.js'
import { isManagerStopped, isOwnerStopped } from './wake.js'

const { cause: CAUSE } = FAILURE
export const incidentOf = (doc, taskId) => doc.wakes[taskId]?.failed
/** Whether the Session's last turn is what failed, so that running it again is a new try. A record from before causes is one. */
export const turnFailed = (doc, taskId) => [undefined, CAUSE.turn, CAUSE.closing].includes(incidentOf(doc, taskId)?.cause) && incidentOf(doc, taskId) !== undefined
export const gaveUp = (doc, taskId) => incidentOf(doc, taskId)?.cause === CAUSE.giveUp

/** `text` without paths and credentials: it goes to a card and to another session. */
export const masked = (text) => FAILURE.mask.reduce((result, { pattern, text: mask }) => result.replace(pattern, mask), text)

/** What the manager is told, as it is when read: a Stop made since changes what it can do. */
export function failureText(doc, task) {
  const recorded = incidentOf(doc, task.id)
  // A record from before causes is an abnormal turn end.
  const incident = { ...recorded, cause: recorded.cause ?? CAUSE.turn }
  const advice = isOwnerStopped(doc, task.id) ? EXCHANGE_TEXT.failure.ownerStopped
    : isManagerStopped(doc, task.id) ? EXCHANGE_TEXT.failure.managerStopped : EXCHANGE_TEXT.failure.advice[incident.cause]
  return `${EXCHANGE_TEXT.failure.what[incident.cause](task, incident)} ${advice}`
}

/**
 * Whether a turn that failed again is the failure the manager was already told of: the same error, and nobody tried anew
 * since (`triedAgain`). Every event of a worker starts a turn, so a used-up quota would otherwise tell it again and again.
 */
const sameFailure = (standing, incident) => incident.cause === CAUSE.turn && standing.cause === CAUSE.turn && standing.code === incident.code && standing.tried !== true
/** Its manager or the owner let the Session try again: another failure after that is news. */
export const triedAgain = (doc, taskId) => (incidentOf(doc, taskId) === undefined ? doc
  : withTaskWake(doc, taskId, (record) => ({ ...record, failed: { ...record.failed, tried: true } })))

/**
 * Records `incident` (`{cause, ...}`) of `task` and tells its manager once. A give-up stands until it is dealt with
 * (`handled`): what fails after it is the same matter. An older notice still unread is replaced, not added to.
 */
export function tellFailure(doc, task, noticeId, incident) {
  const standing = incidentOf(doc, task.id)
  if (standing?.projectId === task.project_id && (standing.cause === CAUSE.giveUp || sameFailure(standing, incident))) return doc
  // Reminders in vain must not take the place of a failure the manager still has to deal with either: they are told once it is over.
  if (incident.cause === CAUSE.unhandled && standing?.projectId === task.project_id && standing.cause !== CAUSE.unhandled && standing.cause !== CAUSE.giveUp) {
    return withTaskWake(doc, task.id, (record) => ({ ...record, failed: { ...standing, before: { ...incident, noticeId, projectId: task.project_id } } }))
  }
  // A passing error must not hide that the Session acts on no reminder: that stands again once a turn completes (`turnCompleted`).
  const before = incident.cause === CAUSE.unhandled || incident.cause === CAUSE.giveUp ? undefined : standing?.cause === CAUSE.unhandled ? standing : standing?.before
  const marked = withTaskWake(doc, task.id, (record) => ({ ...record, failed: { ...incident, ...(before === undefined ? {} : { before }), noticeId, projectId: task.project_id } }))
  const fact = { noticeId, taskIds: [task.id], wake: true, failure: incident.cause, text: failureText(marked, task), ...managerAddress(task) }
  // A board not bound to core's queue yet has no facts; withNotice keeps its old form whole.
  if (marked.facts === undefined) return withNotice(marked, fact)
  const others = Object.fromEntries(Object.entries(marked.facts).filter(([, item]) => item.failure === undefined || !item.taskIds?.includes(task.id)))
  return { ...marked, facts: { ...others, [noticeId]: fact } }
}

/** After a move: an incident the old manager had not taken in is told to the new one, once per move. */
export function readdressFailure(doc, task) {
  const incident = incidentOf(doc, task.id)
  if (incident === undefined || incident.projectId === task.project_id) return doc
  if (incident.told === true) return withTaskWake(doc, task.id, (record) => ({ ...record, failed: { ...incident, projectId: task.project_id } }))
  const { noticeId, projectId: _former, unread: _unread, again: _again, ...rest } = incident
  return tellFailure(doc, task, [noticeId, task.project_id, task.version].join(SCHEDULE.notice.separator), { ...rest, cause: rest.cause ?? CAUSE.turn })
}

/** The manager took the notice `key` in. */
export const failureRead = (doc, taskId, key) => (incidentOf(doc, taskId)?.noticeId !== key ? doc
  : withTaskWake(doc, taskId, (record) => ({ ...record, failed: { ...record.failed, told: true } })))
/** The notice `key` left the queue unread: the manager's turn was stopped first, or the task was being closed. */
export const failureUnread = (doc, taskId, key) => (incidentOf(doc, taskId)?.noticeId !== key || incidentOf(doc, taskId).told === true ? doc
  : withTaskWake(doc, taskId, (record) => ({ ...record, failed: { ...record.failed, unread: true } })))
/** `task`'s unread notice under a new key, a bounded number of times: the caller knows the task is open and stays so. */
export function tellAgain(doc, task) {
  const { unread, again = 0, noticeId, projectId: _projectId, ...incident } = incidentOf(doc, task.id) ?? {}
  if (unread !== true || again >= EXCHANGE_LIMIT.redeliveries) return doc
  const cleared = withTaskWake(doc, task.id, ({ failed: _failed, ...record }) => record)
  return tellFailure(cleared, task, [noticeId, again + 1].join(SCHEDULE.notice.separator), { ...incident, again: again + 1 })
}
/** `doc` without `taskId`'s incident when its cause is one of `causes` (default: any). */
export const failureOver = (doc, taskId, causes) => (incidentOf(doc, taskId) === undefined || (causes !== undefined && !causes.includes(incidentOf(doc, taskId).cause ?? CAUSE.turn))
  ? doc : withTaskWake(doc, taskId, ({ failed: _over, ...record }) => record))
/** The Session completed a turn, so it leads again; what it said by giving up or by not acting still stands. */
export function turnCompleted(doc, taskId) {
  const before = incidentOf(doc, taskId)?.before
  const over = failureOver(doc, taskId, [CAUSE.start, CAUSE.turn, CAUSE.closing])
  const task = doc.tasks.find((item) => item.id === taskId)
  if (over === doc || before === undefined || isClosed(task)) return over
  const { noticeId, told, ...incident } = before
  // Read already: it stands on the card alone. Unread: the failure's notice had taken its place, so it is told now.
  return told === true ? withTaskWake(over, taskId, (record) => ({ ...record, failed: before }))
    : tellFailure(over, task, [noticeId, SCHEDULE.notice.failed + 'after'].join(SCHEDULE.notice.separator), incident)
}
/** Reminders in vain no longer count against the task, whatever failed since. */
export const withoutBefore = (doc, taskId) => (incidentOf(doc, taskId)?.before === undefined ? doc
  : withTaskWake(doc, taskId, ({ failed: { before: _before, ...failed }, ...record }) => ({ ...record, failed })))
/** Somebody dealt with the task: its manager, the owner, or the Session itself going on. Reminders are normal again. */
export const handled = (doc, taskId) => triedAgain(withoutBefore(failureOver(doc, taskId, [CAUSE.giveUp, CAUSE.unhandled]), taskId), taskId)

/**
 * The Session `author` gives up its own task (owner, 2026-12-23): recorded and told at once; the card's status, steps and
 * workers stay as they are. `closing(task, doc)`: whether a whole-task close is in flight. A second one adds nothing.
 */
export function giveUp(doc, { taskId, reason, progress }, author, noticeId, closing) {
  for (const [field, text] of Object.entries({ reason, progress })) if (!nonblank(text) || codePoints(text) > FAILURE.chars) invalid(field)
  const task = doc.tasks.find((item) => item.id === taskId)
  if (task === undefined) throw refusal(CODE.notFound, 'taskId')
  if (isClosed(task) || closing(task, doc)) throw refusal(CODE.taskClosed, 'taskId')
  if (boundTask(doc, taskId, author) === undefined) throw refusal(CODE.taskNotOwned, 'taskId')
  return tellFailure(doc, task, noticeId, { cause: CAUSE.giveUp, reason: masked(reason), progress: masked(progress) })
}
