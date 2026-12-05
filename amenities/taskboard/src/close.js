/**
 * The one way a task becomes done or dropped, and the same sequence for the sessions of one ended
 * procedure step (`select`; docs/design/taskboard-procedure §2.2). The user, 2026-11-30: "As soon as a task enters done
 * or dropped, automatically detach ALL its sessions, even if they are still running. Stop the ones
 * that can be stopped before detaching. Detaching also releases them from Fishball at the same time."
 * Every closer goes through here: Fishball's taskboard_update, the owner's Drop (and Approve), and a
 * Project deletion (one close per task). Pure:
 * close-service.js closeTask stops the sessions, commits `closeCommit` (detach and status in one write),
 * releases them, then commits `closeRecord` (what was done to each, and Fishball's notice). So a
 * closed task never keeps an attachment, whatever a stop or release did.
 */
import { SESSION_OUTCOME } from './constants/closes.js'
import { CLOSED_STATUSES } from './constants/statuses.js'
import { activeBindings } from './bindings.js'
import { closeBindings, settleProcedure } from './tasks.js'
import { CLOSE_TEXT } from './wake.js'

export const isClosed = (task) => CLOSED_STATUSES.includes(task.status)

/** Every binding of the closing task: a task close ends them all; a step close (`select`) only its step's. */
const ALL = () => true
/**
 * The task's active attachments `select` picks, each stopped and given back to the owner: a session
 * has at most one live binding on the board, so none also serves another task.
 */
export const closePlan = (doc, taskId, select = ALL) => activeBindings(doc, taskId).filter(select)

/** One session's outcome as a close reports it (a tool's `sessions`, a deletion receipt, the close journal). */
export const sessionOut = (binding, outcome) => ({ taskId: binding.taskId, bindingId: binding.bindingId, sessionId: binding.sessionId, targetId: binding.targetId, outcome })

/**
 * What the stops left for `binding` before any release: `detached` (not planned, so never stopped),
 * `failed` (its stop failed), or undefined (stopped: its release decides released or stopped).
 */
export const stopOutcome = (stopped, binding) => {
  if (!stopped.has(binding.bindingId)) return SESSION_OUTCOME.detached
  return stopped.get(binding.bindingId) ? undefined : SESSION_OUTCOME.failed
}

const UNTOLD = Object.freeze([SESSION_OUTCOME.released, SESSION_OUTCOME.detached])
/** Whether a session was not both stopped and released, or the close was overtaken with sessions handled: Fishball must hear of it. */
export const worthTelling = ({ results, overtaken }) => (overtaken && results.length > 0)
  || results.some(({ outcome }) => !UNTOLD.includes(outcome))
/** Fishball's notice of a task close, or of a step close, only when worth telling. */
export const closeNotice = (closed) => (worthTelling(closed) ? CLOSE_TEXT.notice(closed) : undefined)
export const stepCloseNotice = (closed) => (worthTelling(closed) ? CLOSE_TEXT.stepNotice(closed) : undefined)

/**
 * The close's journal (`doc.closing`), written by its detach commit and cleared by its record commit:
 * the planned bindings and what to report for each if a restart interrupts the close in between. A
 * session still awaiting its release reads `unknown`: the release may or may not have happened, and
 * recovery never repeats it (closeRecovery). Closes run one at a time, so one journal suffices.
 */
const journalOf = ({ taskId, select, handled, stopped, overtaken }) => ({
  taskId, step: select !== ALL, overtaken,
  sessions: handled.map((binding) => sessionOut(binding, stopOutcome(stopped, binding) ?? SESSION_OUTCOME.unknown)),
})

/** The journal with one session's outcome settled (its release answered), so a restart reports what is known. */
export const journaled = (doc, bindingId, outcome) => (doc.closing ? {
  ...doc, closing: { ...doc.closing, sessions: doc.closing.sessions.map((item) => (item.bindingId === bindingId ? { ...item, outcome } : item)) },
} : doc)

/**
 * The close's first commit, after the stops: every active attachment of the task closed
 * (`endReason`), then the closer's own status change on that document, and the close's journal.
 * Never refuses: the stops already happened, so the attachments close even when the closer's change
 * no longer applies.
 * @param close.change(doc, at) - `{doc, ...extra}`, or undefined when it no longer applies (`overtaken`:
 *   someone else closed or changed the task meanwhile; its status is kept)
 * @param close.planned - the bindings the close planned (and stopped, `stopped`: bindingId → stop succeeded)
 * @returns {{doc, before, handled: binding[], overtaken: boolean, extra: object}} `handled`: every session the
 *   close reports (and releases when stopped): those it detached now and the planned ones already ended
 */
export function closeCommit(doc, { taskId, endReason, at, change, select = ALL, planned = [], stopped = new Map() }) {
  const before = doc.tasks.find((item) => item.id === taskId)
  const detached = closePlan(doc, taskId, select)
  const next = closeBindings(doc, (binding) => detached.includes(binding), endReason, at)
  // A planned binding another write ended during the stops (a detach) was still stopped by this close,
  // which owns its session until the release (close-service.js `owns`): it is released and reported too.
  const handled = [...detached, ...planned.filter((binding) => !detached.some((item) => item.bindingId === binding.bindingId))]
  const changed = before === undefined ? undefined : change(next, at)
  const overtaken = changed === undefined
  // The closed bindings may have staffed a procedure step: its hold applies in this same commit.
  const { doc: closed, ...extra } = overtaken ? { doc: settleProcedure(next, taskId, at) } : changed
  const closing = journalOf({ taskId, select, handled, stopped, overtaken })
  return { doc: { ...closed, closing }, before, handled, overtaken, extra }
}

/**
 * The close's second commit, after the releases: the closer's record of what was done to each
 * session (`record`, e.g. the owner's activity line) and its notice to Fishball (never a wake).
 * @param close.record(doc, {results, overtaken, at}) - the document with the closer's record
 * @param close.notice({before, task, results, overtaken}) - the notice text, or undefined for none
 */
export function closeRecord(doc, { taskId, before, results, overtaken, at, record, notice, noticeId }) {
  const next = { ...record(doc, { results, overtaken, at }), closing: null }
  const text = before && notice({ before, task: next.tasks.find((item) => item.id === taskId), results, overtaken })
  return text ? { ...next, outbox: [...next.outbox, { noticeId, taskIds: [], text, wake: false }] } : next
}

/**
 * A close a restart interrupted between its two commits (`doc.closing`): its journaled outcomes are
 * recorded once, with Fishball's notice of a task or step close naming them. No stop or release is
 * repeated: an uncertain remote effect is reported (`unknown`), never replayed. The closer's own
 * record (e.g. the owner's activity line) belonged to a request that is gone.
 */
export function closeRecovery(doc, { at, noticeId }) {
  const journal = doc.closing
  if (!journal) return doc
  const task = doc.tasks.find((item) => item.id === journal.taskId)
  const results = journal.sessions.map(({ outcome, ...binding }) => ({ binding, outcome }))
  return closeRecord(doc, {
    taskId: journal.taskId, before: task, results, overtaken: journal.overtaken, at, record: (same) => same,
    notice: journal.step ? stepCloseNotice : closeNotice, noticeId,
  })
}
