/**
 * The one close (the user, 2026-11-30: as soon as a task enters done or dropped, every attached
 * session is stopped, detached and released, even while it runs), and the same sequence for the
 * sessions of one ended procedure step (`select`). Every closer goes through closeTask: Fishball's
 * taskboard_update and taskboard_step, the owner's Drop and Approve, a Project deletion. Closes run one
 * at a time on one queue, each planning from what the previous one committed.
 */
import { SESSION_OUTCOME } from './constants/closes.js'
import { HOST, NAMESPACE } from './constants/host.js'
import { SCHEDULE } from './constants/scheduling.js'
import { CLOSED_STATUSES } from './constants/statuses.js'
import { CODE } from './constants/transitions.js'
import { refusal } from './input.js'
import { activeBindings, closeBindings, sessionKey, settleProcedure } from './tasks.js'
import { newId } from './board-context.js'
import { claimOf } from './projects.js'
import { serialQueue } from './store.js'
import { CLOSE_TEXT } from './wake.js'

export const isClosed = (task) => CLOSED_STATUSES.includes(task.status)

const ALL = () => true
/** The task's active attachments `select` picks: a session has one live binding, so none serves another task. */
const closePlan = (doc, taskId, select = ALL) => activeBindings(doc, taskId).filter(select)

/** One session's outcome as a close reports it (a tool's `sessions`, a deletion receipt, the close journal). */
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

/**
 * The close's journal (`doc.closing`), written by its detach commit and cleared by its record commit.
 * A session still awaiting its release reads `unknown`: it may or may not have happened, and
 * recovery never repeats it. Closes run one at a time, so one journal suffices.
 */
const journalOf = ({ taskId, select, handled, stopped, overtaken }) => ({
  taskId, step: select !== ALL, overtaken,
  sessions: handled.map((binding) => sessionOut(binding, stopOutcome(stopped, binding) ?? SESSION_OUTCOME.unknown)),
})
const journaled = (doc, bindingId, outcome) => (doc.closing ? {
  ...doc, closing: { ...doc.closing, sessions: doc.closing.sessions.map((item) => (item.bindingId === bindingId ? { ...item, outcome } : item)) },
} : doc)

/**
 * The detach commit, after the stops: the attachments close (`endReason`) and the closer's
 * `change(doc, at)` applies (`{doc, ...extra}`, or undefined when it no longer applies: `overtaken`,
 * the task keeps its status). It never refuses: the stops already happened. `handled`: the sessions
 * detached now plus planned ones another write ended during the stops (this close still owns those
 * until their release, so they are released and reported too).
 */
function closeCommit(doc, { taskId, endReason, at, change, select = ALL, planned = [], stopped = new Map() }) {
  const before = doc.tasks.find((item) => item.id === taskId)
  const detached = closePlan(doc, taskId, select)
  const next = closeBindings(doc, (binding) => detached.includes(binding), endReason, at)
  const handled = [...detached, ...planned.filter((binding) => !detached.some((item) => item.bindingId === binding.bindingId))]
  const changed = before === undefined ? undefined : change(next, at)
  const overtaken = changed === undefined
  // The closed bindings may have staffed a procedure step: its hold applies in this same commit.
  const { doc: closed, ...extra } = overtaken ? { doc: settleProcedure(next, taskId, at) } : changed
  const closing = journalOf({ taskId, select, handled, stopped, overtaken })
  return { doc: { ...closed, closing }, before, handled, overtaken, extra }
}

/** The record commit, after the releases: the closer's `record` and its `notice` to Fishball (never a wake). */
function closeRecord(doc, { taskId, before, results, overtaken, at, record, notice, noticeId }) {
  const next = { ...record(doc, { results, overtaken, at }), closing: null }
  const text = before && notice({ before, task: next.tasks.find((item) => item.id === taskId), results, overtaken })
  return text ? { ...next, outbox: [...next.outbox, { noticeId, taskIds: [], text, wake: false }] } : next
}

/**
 * A close a restart interrupted between its two commits: its journaled outcomes are recorded once,
 * with Fishball's notice. No stop or release is repeated; the closer's own record belonged to a gone request.
 */
function closeRecovery(doc, { at, noticeId }) {
  const journal = doc.closing
  const task = doc.tasks.find((item) => item.id === journal.taskId)
  const results = journal.sessions.map(({ outcome, ...binding }) => ({ binding, outcome }))
  return closeRecord(doc, {
    taskId: journal.taskId, before: task, results, overtaken: journal.overtaken, at, record: (same) => same,
    notice: journal.step ? stepCloseNotice : closeNotice, noticeId,
  })
}

/**
 * The connector's tree stop or release of one attached session, through core's per-target bridge
 * (`instance()`: the bound core). Never throws: a call that fails or cannot be made answers false.
 */
async function controlSession(instance, binding, name, reason) {
  try {
    const client = instance()?.bridge(NAMESPACE, [HOST.sessionStop, HOST.sessionRelease], { targetId: binding.targetId, endpointEpoch: binding.endpointEpoch })
    return (await client?.call(name, { sessionId: binding.sessionId, reason }))?.ok === true
  } catch { return false }
}

/** @param deps.board - the Store (board-context.js); deps.instance() - the bound core; deps.scheduler - its `hold(taskId)`. */
export function createCloseService({ board, instance, scheduler }) {
  const enqueue = serialQueue()
  // A close still owns its worker until stop/release finishes, even after detachment.
  const closingSessions = new Set()

  /**
   * The close, in the user's order:
   * 1. `check(doc)` throws a refusal before anything is touched;
   * 2. each attached session is stopped (its turn, subagents and background jobs);
   * 3. one commit detaches every attachment and applies `change` (closeCommit), journaling the plan;
   * 4. each stopped session is released (only after its detach, so the release's unlisting never
   *    closes the binding under another reason);
   * 5. one commit records what was done to each (`record`) and the `notice` to Fishball.
   * The task is held meanwhile (scheduler.hold: no wake, no host-forced status, no expiry). Nothing is
   * stopped while the board cannot be written, or for a task a Project deletion has claimed unless
   * this close is that deletion's own (`operationId`).
   * @param close - `{taskId, check(doc), reason, endReason, noticePrefix, change(doc, at), record?, notice, ownerApproval?, operationId?, select?}`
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
      for (const binding of plan) stopped.set(binding.bindingId, await controlSession(instance, binding, HOST.sessionStop, reason))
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
          outcome = await controlSession(instance, binding, HOST.sessionRelease, reason) ? SESSION_OUTCOME.released : SESSION_OUTCOME.stopped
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
   * A close by Fishball's own tool write `apply(doc, at)`: checked before any stop and applied again
   * in the detach commit. Only someone else's change meanwhile can refuse it there; then the sessions'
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
   * An interrupted close is reported once, queued before any new close could overwrite its journal.
   * A Project deletion's own close is left to that deletion's recovery (project-service.js recordDeleted).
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
