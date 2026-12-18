/**
 * The one close (the user, 2026-11-30: a task entering done or dropped has every session stopped,
 * detached and released, even while it runs), also for one ended procedure step's sessions (`select`).
 * Every closer goes through closeTask, one at a time, each planning from what the previous committed.
 */
import { CLOSING, END_REASON, SESSION_OUTCOME, TASK_ARCHIVE } from './constants/closes.js'
import { HOST, NAMESPACE } from './constants/host.js'
import { COMPLETION, SCHEDULE } from './constants/scheduling.js'
import { isClosed } from './constants/statuses.js'
import { CODE } from './constants/transitions.js'
import { refusal } from './input.js'
import { activeBindings, closeBindings, hasTaskSession, sessionKey, settleProcedure, withNotice } from './tasks.js'
import { newId } from './board-context.js'
import { TASK_SESSION } from './constants/persistence.js'
import { claimOf } from './projects.js'
import { serialQueue } from './store.js'
import { CLOSE_TEXT, OWNER_TEXT } from './wake.js'

export { isClosed }
const ALL = () => true
const closePlan = (doc, taskId, select = ALL) => activeBindings(doc, taskId).filter(select)
/** The task's Session binding and generation at this moment: the identity a whole-task close covers (L00). */
const closeIdentity = (task) => ({
  taskSessionId: task?.taskSessionId ?? null,
  generation: task?.[TASK_SESSION.generationField] ?? TASK_SESSION.firstGeneration,
})
/** Whether a close mark names this binding and generation; a journal written before L00 recorded neither and covers any. */
const coversIdentity = (mark, identity) => (mark.taskSessionId === undefined || mark.taskSessionId === identity.taskSessionId)
  && (mark.generation === undefined || mark.generation === identity.generation)
/** `doc.closing` when it is a whole-task close of the task's current binding and generation (a step's close is not one). */
const closingJournal = (doc, taskId, identity) => (doc.closing?.taskId === taskId && doc.closing.step !== true && coversIdentity(doc.closing, identity) ? doc.closing : undefined)
/** The durable early marker: written after qualification and before the first asynchronous stop, replaced by the journal in closeCommit. */
const markClosing = (doc, taskId, identity, at) => ({
  ...doc,
  closing: { taskId, step: false, overtaken: false, sessions: [], phase: CLOSING.phase.closing, ...identity, at },
})
const clearEarlyClosing = (doc, taskId) => (doc.closing?.taskId === taskId && doc.closing.phase === CLOSING.phase.closing ? { ...doc, closing: null } : doc)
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
function closeCommit(doc, { taskId, endReason, noticePrefix, at, change, select = ALL, planned = [], stopped = new Map(), archiveSessionId }) {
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
  if (!overtaken && archiveSessionId !== undefined) {
    closing.archive = { sessionId: archiveSessionId, outcome: TASK_ARCHIVE.outcome.pending }
  }
  return { doc: { ...closed, closing }, before, handled, overtaken, extra }
}

/** L03: the journal's archive stage for an approved task Session; pending/failed stay visible to recovery. */
const archiveJournal = (doc, taskId) => (doc.closing?.taskId === taskId && doc.closing.archive !== undefined ? doc.closing : undefined)
const journalArchive = (doc, taskId, archive, phase) => {
  const current = archiveJournal(doc, taskId)
  if (current === undefined) return doc
  const { phase: _phase, ...closing } = current
  return { ...doc, closing: { ...closing, ...(phase === undefined ? {} : { phase }), archive } }
}
const archivePhase = (doc, taskId, phase) => {
  const current = archiveJournal(doc, taskId)
  return current === undefined ? doc : { ...doc, closing: { ...current, phase } }
}
/** A normal close journal is reported once after a restart only when no task Session archive is still pending/failed. */
const archiveSettled = (journal) => journal.archive === undefined || journal.archive.outcome === TASK_ARCHIVE.outcome.archived

/** L04: only a close whose record commit is reached (after any required archive verified) releases its completion fact. */
function settleCompletionFacts(doc, taskId) {
  if (!doc.facts) return doc
  let changed = false
  const facts = {}
  for (const [noticeId, fact] of Object.entries(doc.facts)) {
    // Only this task's current approval may settle its completion fact; an older failed approval's fact keeps
    // waiting even if the task is later reopened and closed by another decision.
    if (fact[COMPLETION.pending] === true && fact.taskIds?.[0] === taskId && doc.wakes?.[taskId]?.approval === noticeId) {
      const { [COMPLETION.pending]: _pending, ...settled } = fact
      facts[noticeId] = settled
      changed = true
    } else facts[noticeId] = fact
  }
  return changed ? { ...doc, facts } : doc
}

function closeRecord(doc, { taskId, before, results, overtaken, at, record, notice }) {
  const next = { ...settleCompletionFacts(record(doc, { results, overtaken, at }), taskId), closing: null }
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

/** L03: core's board-only native archive of the original task Session; a missing capability is a failed stage, never success. */
const failureCode = (value) => (typeof value?.code === 'string' && value.code !== '' ? value.code : TASK_ARCHIVE.failure)
async function archiveTaskSession(instance, taskId, sessionId) {
  try {
    return await instance()?.[HOST.taskSessions]?.archive?.({ taskId, sessionId })
  } catch (error) {
    return { ok: false, code: failureCode(error) }
  }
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
  /** Whole-task closes whose qualification passed and whose first stop has not completed, by task: their identity, readable before the mark commits. */
  const closingTasks = new Map()
  /** Whether `taskId`'s current binding and generation are under a whole-task close now (early marker or close journal). */
  function closingFor(taskId, identity, doc = board.read()) {
    const live = closingTasks.get(taskId)
    return (live !== undefined && coversIdentity(live, identity)) || closingJournal(doc, taskId, identity) !== undefined
  }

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
    // L00: a whole task's close takes effect for delivery admission before its first asynchronous stop; a step's close
    // ends only that step's sessions and leaves the task open. The marker is durable before any session is stopped and is
    // cleared if the close refuses before its detach commit (an overtaken commit leaves its own completed journal).
    let marked = false
    let committed = false
    let taskSessionId = null
    try {
      if (select === undefined) {
        const identity = closeIdentity(board.read().tasks.find((task) => task.id === taskId))
        closingTasks.set(taskId, identity)
        marked = true
        await board.change((doc) => {
          const task = doc.tasks.find((item) => item.id === taskId)
          if (task === undefined) return { operationId }
          const identity = closeIdentity(task)
          taskSessionId = identity.taskSessionId
          return { doc: markClosing(doc, taskId, identity, board.now()), operationId }
        })
      }
      const withdrawal = select === undefined ? await withdrawCards(instance, board.read().tasks.find((task) => task.id === taskId)) : undefined
      if (select === undefined) {
        // L00: suspend the task Session's pending inbox input before the first stop (handed queue work returns to pending;
        // parked foreign input is held and restored by restoreInput below when the close refuses or is overtaken).
        // Older cores have no member; the admission gates still refuse old input.
        try { await instance()?.[HOST.taskSessions]?.withdrawInput?.(taskId) } catch { /* fail-closed gates still apply */ }
      }
      const plan = closePlan(board.read(), taskId, select)
      for (const binding of plan) closingSessions.add(sessionKey(binding))
      const stopped = new Map()
      for (const binding of plan) stopped.set(binding.bindingId, await controlSession(instance, binding, HOST.sessionStop, reason))
      let closed
      await board.change((doc) => {
        const archivable = ownerApproval === true && select === undefined && typeof taskSessionId === 'string' && taskSessionId !== ''
        closed = closeCommit(doc, { taskId, endReason, noticePrefix, at: board.now(), change, select, planned: plan, stopped, archiveSessionId: archivable ? taskSessionId : undefined })
        committed = true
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
      // L03: only a whole-task owner approval that actually applied archives its original task Session; an
      // overtaken close leaves the task open and never archives it. The journal marks the stage before the call and
      // keeps it on failure, so a rejected/unverified archive is never reported as a completed close.
      let archive
      if (closed.doc.closing?.archive !== undefined) {
        const pending = closed.doc.closing.archive
        await board.change((doc) => ({ doc: archivePhase(doc, taskId, CLOSING.phase.archiving), operationId }))
        const answer = await archiveTaskSession(instance, taskId, pending.sessionId)
        if (answer?.ok === true && answer.sessionId === pending.sessionId && answer.archived === true) {
          archive = { sessionId: pending.sessionId, outcome: TASK_ARCHIVE.outcome.archived }
          await board.change((doc) => ({ doc: journalArchive(doc, taskId, archive), operationId }))
        } else {
          const failed = {
            sessionId: pending.sessionId, outcome: TASK_ARCHIVE.outcome.failed,
            code: failureCode(answer),
          }
          try { await board.change((doc) => ({ doc: journalArchive(doc, taskId, failed, CLOSING.phase.archiveFailed), operationId })) } catch { /* the pending archive in the journal still marks the unfinished close */ }
          // `code` stays the refusal's own code; the archive capability's failure code is a detail.
          throw refusal(CODE.archiveIncomplete, undefined, undefined, {
            sessionId: failed.sessionId, outcome: failed.outcome, archiveCode: failed.code,
          })
        }
      }
      const { overtaken, before, extra } = closed
      const done = await board.write((doc, at) => ({ doc: closeRecord(doc, { taskId, before, results, overtaken, at, record, notice }), operationId }))
      if (select === undefined) {
        // L00: an overtaken close returns the task open in the same generation, so input suspended by withdrawInput
        // is restored; a close that stands discards it.
        try { await instance()?.[HOST.taskSessions]?.restoreInput?.(taskId, overtaken) } catch { /* fail-closed gates still apply */ }
      }
      return { ...extra, ok: true, revision: done.revision, results, overtaken, ...(withdrawal === undefined ? {} : { withdrawal }), ...(archive === undefined ? {} : { archive }) }
    } catch (error) {
      if (marked && !committed) {
        let cleared = false
        try { await board.change((doc) => ({ doc: clearEarlyClosing(doc, taskId), operationId })); cleared = true } catch { /* the store's own failure is reported by the close's error */ }
        // L00: a close refused before its detach commit leaves the task open in the same generation; restore the
        // suspended same-generation input it did not close.
        if (cleared && select === undefined) {
          try { await instance()?.[HOST.taskSessions]?.restoreInput?.(taskId, true) } catch { /* fail-closed gates still apply */ }
        }
      } else if (committed && select === undefined) {
        try { await instance()?.[HOST.taskSessions]?.restoreInput?.(taskId, false) } catch { /* fail-closed gates still apply */ }
      }
      throw error
    } finally {
      if (marked) closingTasks.delete(taskId)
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
    // An early marker written before the first stop, or an L03 archive left pending/failed, has an unfinished stage
    // to report; keep it (fail closed) rather than inventing a completed close: completing one belongs to L09.
    await board.write((doc, at) => (doc.closing && doc.closing.phase === undefined && archiveSettled(doc.closing) && !claimOf(doc)?.tasks.has(doc.closing.taskId)
      ? { doc: closeRecovery(doc, at) } : {}))
  })

  return Object.freeze({
    closeTask, closeApplying, recover,
    /** Run `work` on the close queue (a Project deletion's claim: no close is between its stop and its commit). */
    enqueue,
    /** Whether a running close still owns this session (an attach must not take it). */
    owns: (binding) => closingSessions.has(sessionKey(binding)),
    /** L00: whether this task's binding and generation are under a whole-task close now. */
    closingFor,
  })
}
