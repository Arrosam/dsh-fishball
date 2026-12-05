/**
 * The one close queue (close.js; the user, 2026-11-30): every close of a task to done or dropped, and
 * of a procedure step's sessions, runs here one at a time, each planning from what the previous one
 * committed. It needs only the board Store (board-context.js), the SessionControl (session-control.js)
 * and the scheduler's hold.
 */
import { SESSION_OUTCOME } from './constants/closes.js'
import { SCHEDULE } from './constants/scheduling.js'
import { CODE } from './constants/transitions.js'
import { refusal } from './input.js'
import { sessionKey } from './bindings.js'
import { newId } from './board-context.js'
import { closeCommit, closePlan, closeRecord, closeRecovery, journaled, stopOutcome } from './close.js'
import { claimOf } from './projects.js'
import { serialQueue } from './serial.js'

/**
 * @param deps.board - the Store (board-context.js boardStore); deps.control - the SessionControl;
 *   deps.scheduler - its `hold(taskId)`.
 */
export function createCloseService({ board, control, scheduler }) {
  const enqueue = serialQueue()
  // A close still owns its worker until stop/release finishes, even after detachment.
  const closingSessions = new Set()

  /**
   * The one close of a task to done or dropped, for every closer: Fishball's update, the owner's Drop
   * and Approve, a Project deletion. In the user's order:
   * 1. `check(doc)` throws a refusal before anything is touched;
   * 2. each attached session is stopped (its turn, subagents and background jobs);
   * 3. one commit detaches every attachment and applies `change` (the status);
   * 4. each stopped session is released to the owner (only after its detach, so the release's
   *    unlisting never closes the binding under another reason);
   * 5. one commit records what was done to each (`record`) and the `notice` to Fishball.
   * Outcomes: released; stopped (release failed); failed (stop failed: it may still run, detached
   * anyway); detached (attached while the close ran). A planned session that another write detached
   * during its stop is still released and reported by this close (close.js closeCommit), and commit 3
   * journals every planned session (`doc.closing`) until commit 5, so a restart in between reports
   * them once (recover) instead of losing them. The task is held meanwhile (scheduler.hold: no
   * wake, no host-forced status, no expiry), so the stops cannot move it under the closer. Closes run
   * one at a time (`enqueue`), each planning from what the previous committed; nothing is stopped
   * while the board cannot be written, or for a task a Project deletion has claimed unless this close
   * is that deletion's own (`operationId`).
   * @param close - `{taskId, check(doc), reason, endReason, noticePrefix, change(doc, at), record(doc, {results, overtaken, at}), notice(args), ownerApproval?, operationId?, select?}`
   *   `select(binding)`: only these of the task's bindings are stopped, detached and released (a procedure step's)
   * @returns {Promise<{ok, revision, results, overtaken, ...extra}>} `extra`: what `change` returned beside its doc
   */
  const closeTask = (close) => enqueue(() => closeNow(close))
  async function closeNow({ taskId, check, reason, endReason, noticePrefix, change, record = (doc) => doc, notice, ownerApproval, operationId, select }) {
    if (!board.canWrite()) throw refusal(CODE.unavailable)
    const current = board.read()
    if (claimOf(current)?.tasks.has(taskId) && current.deletion.operation_id !== operationId) throw refusal(CODE.projectDeleting)
    await check(board.read())
    const unhold = scheduler.hold(taskId)
    try {
      const plan = closePlan(board.read(), taskId, select)
      for (const binding of plan) closingSessions.add(sessionKey(binding))
      const stopped = new Map()
      for (const binding of plan) stopped.set(binding.bindingId, await control.stop(binding, reason))
      let closed
      await board.change((doc) => {
        closed = closeCommit(doc, { taskId, endReason, at: board.now(), change, select, planned: plan, stopped })
        // Only this owner's successful Approve commit suppresses its sidebar edge. While the
        // sessions are stopping, a different write can still move the task and must be observed.
        return { doc: closed.doc, ownerApprovedTaskId: ownerApproval && !closed.overtaken ? taskId : undefined, operationId }
      })
      const results = []
      for (const binding of closed.handled) {
        let outcome = stopOutcome(stopped, binding)
        if (outcome === undefined) {
          outcome = await control.release(binding, reason) ? SESSION_OUTCOME.released : SESSION_OUTCOME.stopped
          // Journal the answered release before the next one; a failed write only leaves it reported unknown.
          await board.change((doc) => ({ doc: journaled(doc, binding.bindingId, outcome) })).catch(() => {})
        }
        results.push({ binding, outcome })
      }
      const { overtaken, before, extra } = closed
      const done = await board.write((doc, at) => ({ doc: closeRecord(doc, { taskId, before, results, overtaken, at, record, notice, noticeId: newId(noticePrefix) }), operationId }))
      return { ...extra, ok: true, revision: done.revision, results, overtaken }
    } finally {
      // Closes are serialized, so nothing else can own a reservation here.
      closingSessions.clear()
      unhold()
    }
  }

  /**
   * A close by Fishball's own tool write `apply(doc, at)` (`{doc, ...}`, or a thrown refusal): checked
   * before any stop and applied again in the detach commit. The task is held meanwhile, so only a
   * change by someone else (a Drop, another tool call) can refuse it there; then only the sessions'
   * handling stands (told to Fishball) and that refusal is thrown.
   */
  async function closeApplying({ apply, ...close }) {
    let refused
    const done = await closeTask({
      ...close,
      check: (doc) => { apply(doc, board.now()) },
      change: (doc, at) => {
        try { return apply(doc, at) } catch (error) { refused = error; return undefined }
      },
    })
    if (refused) throw refused
    return done
  }

  /**
   * A close a restart interrupted after its detach commit (`doc.closing`) is reported once, queued
   * before any new close could overwrite its journal (close.js closeRecovery: no stop or release is
   * repeated). A Project deletion's own close is left to that deletion's recovery, which reports it in
   * its receipt (project-service.js recordDeleted) when it closes the task again.
   */
  const recover = () => enqueue(async () => {
    if (!board.read().closing) return
    await board.write((doc, at) => (doc.closing && !claimOf(doc)?.tasks.has(doc.closing.taskId)
      ? { doc: closeRecovery(doc, { at, noticeId: newId(SCHEDULE.notice.close) }) } : {}))
  })

  return Object.freeze({
    closeTask, closeApplying, recover,
    /** Run `work` on the close queue (a Project deletion's claim: no close is between its stop and its commit). */
    enqueue,
    /** Whether a running close still owns this session (an attach must not take it). */
    owns: (binding) => closingSessions.has(sessionKey(binding)),
  })
}
