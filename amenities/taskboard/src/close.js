/**
 * The one way a task becomes done or dropped, and the same sequence for the sessions of one ended
 * procedure step (`select`; docs/design/taskboard-procedure §2.2). The user, 2026-11-30: "As soon as a task enters done
 * or dropped, automatically detach ALL its sessions, even if they are still running. Stop the ones
 * that can be stopped before detaching. Detaching also releases them from Fishball at the same time."
 * Every closer goes through here: Fishball's taskboard_update, the owner's Drop (and Approve), and a
 * Project deletion (one close per task). Pure:
 * service.js closeTask stops the sessions, commits `closeCommit` (detach and status in one write),
 * releases them, then commits `closeRecord` (what was done to each, and Fishball's notice). So a
 * closed task never keeps an attachment, whatever a stop or release did.
 */
import { CLOSED_STATUSES, SESSION_OUTCOME } from './constants.js'
import { activeBindings, closeBindings, settleProcedure } from './tasks.js'
import { CLOSE_TEXT } from './wake.js'

export const isClosed = (task) => CLOSED_STATUSES.includes(task.status)

/** Every binding of the closing task: a task close ends them all; a step close (`select`) only its step's. */
const ALL = () => true
/**
 * The task's active attachments `select` picks, each stopped and given back to the owner: a session
 * has at most one live binding on the board, so none also serves another task.
 */
export const closePlan = (doc, taskId, select = ALL) => activeBindings(doc, taskId).filter(select)

const UNTOLD = Object.freeze([SESSION_OUTCOME.released, SESSION_OUTCOME.detached])
/** Whether a session was not both stopped and released, or the close was overtaken with sessions handled: Fishball must hear of it. */
export const worthTelling = ({ results, overtaken }) => (overtaken && results.length > 0)
  || results.some(({ outcome }) => !UNTOLD.includes(outcome))
/** Fishball's notice of a task close, or of a step close, only when worth telling. */
export const closeNotice = (closed) => (worthTelling(closed) ? CLOSE_TEXT.notice(closed) : undefined)
export const stepCloseNotice = (closed) => (worthTelling(closed) ? CLOSE_TEXT.stepNotice(closed) : undefined)

/**
 * The close's first commit, after the stops: every active attachment of the task closed
 * (`endReason`), then the closer's own status change on that document. Never refuses: the stops
 * already happened, so the attachments close even when the closer's change no longer applies.
 * @param close.change(doc, at) - `{doc, ...extra}`, or undefined when it no longer applies (`overtaken`:
 *   someone else closed or changed the task meanwhile; its status is kept)
 * @returns {{doc, before, detached: binding[], overtaken: boolean, extra: object}}
 */
export function closeCommit(doc, { taskId, endReason, at, change, select = ALL }) {
  const before = doc.tasks.find((item) => item.id === taskId)
  const detached = closePlan(doc, taskId, select)
  const next = closeBindings(doc, (binding) => detached.includes(binding), endReason, at)
  const changed = before === undefined ? undefined : change(next, at)
  // The closed bindings may have staffed a procedure step: its hold applies in this same commit.
  if (changed === undefined) return { doc: settleProcedure(next, taskId, at), before, detached, overtaken: true, extra: {} }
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
