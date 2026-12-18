/**
 * The one close (the user, 2026-11-30: a task entering done or dropped has every session stopped,
 * detached and released, even while it runs), also for one ended procedure step's sessions (`select`).
 * Every closer goes through closeTask, one at a time, each planning from what the previous committed.
 */
import { END_REASON, SESSION_OUTCOME } from './constants/closes.js'
import { HOST, NAMESPACE } from './constants/host.js'
import { SCHEDULE } from './constants/scheduling.js'
import { isClosed } from './constants/statuses.js'
import { CODE } from './constants/transitions.js'
import { refusal } from './input.js'
import { activeBindings, closeBindings, hasTaskSession, sessionKey, settleProcedure, withNotice } from './tasks.js'
import { newId } from './board-context.js'
import { claimOf } from './projects.js'
import { serialQueue } from './store.js'
import { CLOSE_TEXT, OWNER_TEXT } from './wake.js'

export { isClosed }
const ALL = () => true
const closePlan = (doc, taskId, select = ALL) => activeBindings(doc, taskId).filter(select)
export const sessionOut = (binding, outcome) => ({ taskId: binding.taskId, bindingId: binding.bindingId, sessionId: binding.sessionId, targetId: binding.targetId, outcome })

/** What the stops left for `binding`: detached (never planned), failed (its stop failed), or undefined (stopped: the release decides). */
const stopOutcome = (stopped, binding) => {
  if (!stopped.has(binding.bindingId)) return SESSION_OUTCOME.detached
  return stopped.get(binding.bindingId) ? undefined : SESSION_OUTCOME.failed
}

const UNTOLD = Object.freeze([SESSION_OUTCOME.released, SESSION_OUTCOME.detached])
/** Fishball hears of a close only for a session not both stopped and released, or an overtaken close that handled sessions. */
const worthTelling = ({ results, overtaken }) => (overtaken && results.length > 0) || results.some(({ outcome }) => !UNTOLD.includes(outcome))
export const closeNotice = (closed) => (worthTelling(closed) ? CLOSE_TEXT.notice(closed) : undefined)
export const stepCloseNotice = (closed) => (worthTelling(closed) ? CLOSE_TEXT.stepNotice(closed) : undefined)

/** The close's journal (`doc.closing`) between its two commits; a session awaiting its release reads `unknown`, never repeated. */
const journalOf = ({ taskId, select, handled, stopped, overtaken }) => ({
  taskId, step: select !== ALL, overtaken,
  sessions: handled.map((binding) => sessionOut(binding, stopOutcome(stopped, binding) ?? SESSION_OUTCOME.unknown)),
})
const journaled = (doc, bindingId, outcome) => (doc.closing ? {
  ...doc, closing: { ...doc.closing, sessions: doc.closing.sessions.map((item) => (item.bindingId === bindingId ? { ...item, outcome } : item)) },
} : doc)

/**
 * The detach commit, after the stops; it never refuses. `change` answers undefined when it no longer
 * applies (`overtaken`: the task keeps its status). `handled` adds planned bindings another write ended
 * during the stops: this close still owns them, so they are released and reported too.
 */
function closeCommit(doc, { taskId, endReason, noticePrefix, at, change, select = ALL, planned = [], stopped = new Map() }) {
  const before = doc.tasks.find((item) => item.id === taskId)
  const detached = closePlan(doc, taskId, select)
  const next = closeBindings(doc, (binding) => detached.includes(binding), endReason, at)
  const handled = [...detached, ...planned.filter((binding) => !detached.some((item) => item.bindingId === binding.bindingId))]
  const changed = before === undefined ? undefined : change(next, at)
  const overtaken = changed === undefined
  // The closed bindings may have staffed a procedure step: its hold applies in this same commit.
  const { doc: closed, ...extra } = overtaken ? { doc: settleProcedure(next, taskId, at) } : changed
  const closing = journalOf({ taskId, select, handled, stopped, overtaken })
  // Recovery must identify the same close. An owner Drop is context even with no failed releases,
  // and its original status and title cannot be reconstructed from the closed task.
  closing.noticeId = newId(noticePrefix)
  if (!overtaken && endReason === END_REASON.dropped && noticePrefix === SCHEDULE.notice.owner) {
    closing.drop = { id: taskId, title: before.title, status: before.status }
  }
  return { doc: { ...closed, closing }, before, handled, overtaken, extra }
}

function closeRecord(doc, { taskId, before, results, overtaken, at, record, notice }) {
  const next = { ...record(doc, { results, overtaken, at }), closing: null }
  const text = before && notice({ before, task: next.tasks.find((item) => item.id === taskId), results, overtaken })
  if (!text) return next
  // Pre-queue close journals did not have a notice ID.
  const noticeId = doc.closing.noticeId ?? newId(SCHEDULE.notice.close)
  return withNotice(next, { noticeId, taskIds: [], text, wake: false })
}

/** A close a restart interrupted: its journal is reported once; no stop or release is repeated. */
function closeRecovery(doc, at) {
  const journal = doc.closing
  const task = doc.tasks.find((item) => item.id === journal.taskId)
  const results = journal.sessions.map(({ outcome, ...binding }) => ({ binding, outcome }))
  return closeRecord(doc, {
    taskId: journal.taskId, before: task, results, overtaken: journal.overtaken, at, record: (same) => same,
    notice: journal.drop ? () => OWNER_TEXT.dropNotice(journal.drop, results) : journal.step ? stepCloseNotice : closeNotice,
  })
}

/** The connector's tree stop or release of one session through core's per-target bridge; false when it fails. */
async function controlSession(instance, binding, name, reason) {
  try {
    const client = instance()?.bridge(NAMESPACE, [HOST.sessionStop, HOST.sessionRelease], { targetId: binding.targetId, endpointEpoch: binding.endpointEpoch })
    return (await client?.call(name, { sessionId: binding.sessionId, reason }))?.ok === true
  } catch { return false }
}

/**
 * C07: a whole task's open question cards withdrawn by core (`fishballInstance.taskCards`) while the board still binds
 * the task's Session, so a close never leaves a card that is only hidden from the list but still pending in core's store
 * (the binding is what lists it). A task without its own Session (hasTaskSession) filed no card, so core is not asked.
 * Core's answer is awaited and anything but `{ok: true}` (no core or member, a rejection, a refusal) refuses the close
 * `unavailable` before any stop: nothing was unbound, and a retry withdraws only what is still open.
 * @returns {Promise<object|undefined>} core's answer (`{ok, taskId, cards}`), or undefined when core was not asked.
 */
async function withdrawCards(instance, task) {
  if (!hasTaskSession(task)) return undefined
  let answer
  try { answer = await instance()?.[HOST.taskCards]?.withdrawTask(task.id) } catch { answer = undefined }
  if (answer?.ok !== true) throw refusal(CODE.unavailable)
  return answer
}

export function createCloseService({ board, instance, scheduler }) {
  const enqueue = serialQueue()
  // A close still owns its worker until stop/release finishes, even after detachment.
  const closingSessions = new Set()

  /**
   * The close, in the user's order:
   * 1. `check(doc)` throws a refusal before anything is touched;
   *    then, for a whole task's close (no `select`: a step's close ends only that step's sessions and leaves the task's
   *    cards), its open cards are withdrawn and that is durable before anything below unbinds (withdrawCards; C07);
   * 2. each attached session is stopped (its turn, subagents and background jobs);
   * 3. one commit detaches every attachment and applies `change` (closeCommit), journaling the plan;
   * 4. each stopped session is released (only after its detach, so the release's unlisting never
   *    closes the binding under another reason);
   * 5. one commit records what was done to each (`record`) and the `notice` to Fishball.
   * The task is held meanwhile (scheduler.hold). Nothing is stopped while the board cannot be written,
   * or for a claimed task unless this is its Project deletion's own close (`operationId`).
   * @returns {Promise<{ok, revision, results, overtaken, withdrawal?, ...extra}>} `extra`: what `change` returned beside
   *   its doc; `withdrawal`: core's answer for the task's cards (withdrawCards), when it was asked
   */
  const closeTask = (close) => enqueue(() => closeNow(close))
  async function closeNow({ taskId, check, reason, endReason, noticePrefix, change, record = (doc) => doc, notice, ownerApproval, operationId, select }) {
    if (!board.canWrite()) throw refusal(CODE.unavailable)
    const current = board.read()
    if (claimOf(current)?.tasks.has(taskId) && current.deletion.operation_id !== operationId) throw refusal(CODE.projectDeleting)
    await check(board.read())
    const unhold = scheduler.hold(taskId)
    try {
      const withdrawal = select === undefined ? await withdrawCards(instance, board.read().tasks.find((task) => task.id === taskId)) : undefined
      const plan = closePlan(board.read(), taskId, select)
      for (const binding of plan) closingSessions.add(sessionKey(binding))
      const stopped = new Map()
      for (const binding of plan) stopped.set(binding.bindingId, await controlSession(instance, binding, HOST.sessionStop, reason))
      let closed
      await board.change((doc) => {
        closed = closeCommit(doc, { taskId, endReason, noticePrefix, at: board.now(), change, select, planned: plan, stopped })
        // Only this owner's successful Approve commit suppresses its sidebar edge. While the
        // sessions are stopping, a different write can still move the task and must be observed.
        return { doc: closed.doc, ownerApprovedTaskId: ownerApproval && !closed.overtaken ? taskId : undefined, operationId }
      })
      const results = []
      for (const binding of closed.handled) {
        let outcome = stopOutcome(stopped, binding)
        if (outcome === undefined) {
          outcome = await controlSession(instance, binding, HOST.sessionRelease, reason) ? SESSION_OUTCOME.released : SESSION_OUTCOME.stopped
          // Journal the answered release before the next one; a failed write only leaves it reported unknown.
          await board.change((doc) => ({ doc: journaled(doc, binding.bindingId, outcome) })).catch(() => {})
        }
        results.push({ binding, outcome })
      }
      const { overtaken, before, extra } = closed
      const done = await board.write((doc, at) => ({ doc: closeRecord(doc, { taskId, before, results, overtaken, at, record, notice }), operationId }))
      return { ...extra, ok: true, revision: done.revision, results, overtaken, ...(withdrawal === undefined ? {} : { withdrawal }) }
    } finally {
      // Closes are serialized, so nothing else can own a reservation here.
      closingSessions.clear()
      unhold()
    }
  }

  /** A close by a tool write `apply`: checked (after the optional synchronous `ready`: nothing waits in the queue) before any stop, applied again in the detach commit (a refusal there is thrown). */
  async function closeApplying({ apply, ready, ...close }) {
    let refused
    const done = await closeTask({
      ...close,
      check: () => {
        if (ready && !ready()) throw refusal(CODE.stale)
        apply(board.read(), board.now())
      },
      change: (doc, at) => {
        try { return apply(doc, at) } catch (error) { refused = error; return undefined }
      },
    })
    if (refused) throw refused
    return done
  }

  /** An interrupted close is reported before any new close; a Project deletion's own is left to its recovery. */
  const recover = () => enqueue(async () => {
    if (!board.read().closing) return
    await board.write((doc, at) => (doc.closing && !claimOf(doc)?.tasks.has(doc.closing.taskId)
      ? { doc: closeRecovery(doc, at) } : {}))
  })

  return Object.freeze({
    closeTask, closeApplying, recover,
    /** Run `work` on the close queue (a Project deletion's claim: no close is between its stop and its commit). */
    enqueue,
    /** Whether a running close still owns this session (an attach must not take it). */
    owns: (binding) => closingSessions.has(sessionKey(binding)),
  })
}