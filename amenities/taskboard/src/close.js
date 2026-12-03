/**
 * The one way a task becomes done or dropped (the user, 2026-11-30): "As soon as a task enters done
 * or dropped, automatically detach ALL its sessions, even if they are still running. Stop the ones
 * that can be stopped before detaching. Detaching also releases them from Fishball at the same time."
 * Every closer goes through here: Fishball's taskboard_update, the owner's Drop (and Approve), and the
 * host's sweep of a closed task that still has attachments (a board saved before this rule). Pure:
 * service.js closeTask stops the sessions, commits `closeCommit` (detach and status in one write),
 * releases them, then commits `closeRecord` (what was done to each, and Fishball's notice). So a
 * closed task never keeps an attachment, whatever a stop or release did.
 */
import { CLOSED_STATUSES, SESSION_OUTCOME } from './constants.js'
import { activeBindings, closeBindings, sameSession } from './tasks.js'

export const isClosed = (task) => CLOSED_STATUSES.includes(task.status)

/**
 * Each active attachment of the task, and whether closing stops and releases its session: a session
 * that also serves another open task is only detached, so that task's work goes on (kept from the
 * owner's Drop, the user 2026-11-30); every other one is stopped and given back to the owner.
 */
export function closePlan(doc, taskId) {
  const open = new Set(doc.tasks.filter((task) => !isClosed(task) && task.id !== taskId).map((task) => task.id))
  const others = activeBindings(doc).filter((binding) => open.has(binding.taskId))
  return activeBindings(doc, taskId).map((binding) => ({ binding, release: !binding.requiresReattach && !others.some((other) => sameSession(other, binding)) }))
}

/** Whether a session was not both stopped and released, or the close was overtaken with sessions handled: Fishball must hear of it. */
export const worthTelling = ({ results, overtaken }) => (overtaken && results.length > 0)
  || results.some(({ outcome }) => outcome === SESSION_OUTCOME.failed || outcome === SESSION_OUTCOME.stopped)

/**
 * The close's first commit, after the stops: every active attachment of the task closed
 * (`endReason`), then the closer's own status change on that document. Never refuses: the stops
 * already happened, so the attachments close even when the closer's change no longer applies.
 * @param close.change(doc, at) - `{doc, ...extra}`, or undefined when it no longer applies (`overtaken`:
 *   someone else closed or changed the task meanwhile; its status is kept)
 * @returns {{doc, before, detached: binding[], overtaken: boolean, extra: object}}
 */
export function closeCommit(doc, { taskId, endReason, at, change }) {
  const before = doc.tasks.find((item) => item.id === taskId)
  const detached = activeBindings(doc, taskId)
  const next = closeBindings(doc, (binding) => binding.taskId === taskId, endReason, at)
  const changed = before === undefined ? undefined : change(next, at)
  if (changed === undefined) return { doc: next, before, detached, overtaken: true, extra: {} }
  const { doc: closed, ...extra } = changed
  return { doc: closed, before, detached, overtaken: false, extra }
}

/**
 * The close's second commit, after the releases: the closer's record of what was done to each
 * session (`record`, e.g. the owner's activity line) and its notice to Fishball (never a wake).
 * @param close.record(doc, {results, overtaken, at}) - the document with the closer's record
 * @param close.notice({before, task, results, overtaken}) - the notice text, or undefined for none
 */
export function closeRecord(doc, { taskId, before, results, overtaken, at, record, notice, noticeId }) {
  const next = record(doc, { results, overtaken, at })
  const text = before && notice({ before, task: next.tasks.find((item) => item.id === taskId), results, overtaken })
  return text ? { ...next, outbox: [...next.outbox, { noticeId, taskIds: [], text, wake: false }] } : next
}
