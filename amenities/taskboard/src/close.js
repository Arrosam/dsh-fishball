/**
 * The one close (the user, 2026-11-30: a task entering done or dropped has every session stopped,
 * detached and released, even while it runs), also for one ended procedure step's sessions (`select`).
 * Every closer goes through closeTask, one at a time, each planning from what the previous committed.
 */
import { CLOSING, END_REASON, SESSION_OUTCOME, TASK_ARCHIVE, TASK_ARCHIVE_CODE, TASK_SESSION_CODE, TASK_SESSION_OUTCOME } from './constants/closes.js'
import { HOST, NAMESPACE } from './constants/host.js'
import { SCHEDULE } from './constants/scheduling.js'
import { isClosed } from './constants/statuses.js'
import { CODE } from './constants/transitions.js'
import { nonblank, refusal } from './input.js'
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
const markClosing = (doc, taskId, identity, at, source) => ({
  ...doc,
  closing: { taskId, step: false, overtaken: false, sessions: [], phase: CLOSING.phase.closing, ...(source === undefined ? {} : { source }), ...identity, at },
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
const journalOf = ({ taskId, select, handled, stopped, overtaken, source, identity, taskSession }) => {
  const journal = {
    taskId, step: select !== ALL, overtaken,
    sessions: handled.map((binding) => sessionOut(binding, stopOutcome(stopped, binding) ?? SESSION_OUTCOME.unknown)),
  }
  if (source !== undefined) journal.source = source
  if (identity !== undefined) { journal.taskSessionId = identity.taskSessionId; journal.generation = identity.generation }
  if (taskSession !== undefined) journal.taskSession = taskSession
  return journal
}
const journaled = (doc, bindingId, outcome) => (doc.closing ? {
  ...doc, closing: { ...doc.closing, sessions: doc.closing.sessions.map((item) => (item.bindingId === bindingId ? { ...item, outcome } : item)) },
} : doc)
const journaledTask = (doc, patch) => (doc.closing?.taskSession === undefined ? doc : {
  ...doc, closing: { ...doc.closing, taskSession: { ...doc.closing.taskSession, ...patch } },
})

/**
 * The detach commit, after the stops; it never refuses. `change` answers undefined when it no longer
 * applies (`overtaken`: the task keeps its status). `handled` adds planned bindings another write ended
 * during the stops: this close still owns them, so they are released and reported too.
 */
function closeCommit(doc, { taskId, endReason, noticePrefix, at, change, select = ALL, planned = [], stopped = new Map(), source, identity, taskSession, archiveSessionId }) {
  const before = doc.tasks.find((item) => item.id === taskId)
  const detached = closePlan(doc, taskId, select)
  const next = closeBindings(doc, (binding) => detached.includes(binding), endReason, at)
  const handled = [...detached, ...planned.filter((binding) => !detached.some((item) => item.bindingId === binding.bindingId))]
  const changed = before === undefined ? undefined : change(next, at)
  const overtaken = changed === undefined
  // The closed bindings may have staffed a procedure step: its hold applies in this same commit.
  const { doc: closed, ...extra } = overtaken ? { doc: settleProcedure(next, taskId, at) } : changed
  const closing = journalOf({
    taskId, select, handled, stopped, overtaken, source,
    identity: select === ALL ? identity : undefined, taskSession: select === ALL ? taskSession : undefined,
  })
  // Recovery must identify the same close. An owner Drop is recorded even with no failed releases: its
  // original status and title cannot be reconstructed from the closed task, and closeRecord (L11) uses
  // this committed marker to wake main once for the owner's own successful Drop.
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

function closeRecord(doc, { taskId, before, results, overtaken, at, record, notice }) {
  // L11: only a successful owner Drop wakes main. closeCommit writes the drop marker only for a
  // non-overtaken owner Drop, so a tool close, other close, overtaken request or cleanup exception
  // stays non-waking context; task text and tool arguments never select the origin.
  const ownerDrop = doc.closing.drop !== undefined
  const next = { ...record(doc, { results, overtaken, at }), closing: null }
  const text = before && notice({ before, task: next.tasks.find((item) => item.id === taskId), results, overtaken })
  if (!text) return next
  // Pre-queue close journals did not have a notice ID.
  const noticeId = doc.closing.noticeId ?? newId(SCHEDULE.notice.close)
  return withNotice(next, { noticeId, taskIds: [], text, wake: ownerDrop })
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

/**
 * L06: stop the task's own Session activity through core's board-only `taskSessions.stopActivity`, before its cards
 * are withdrawn. A refusal or a failure is recorded on the close (`failed`) rather than inventing an outcome; an older
 * core without the member leaves it `unknown` (its admission gates still refuse old input).
 * @returns {Promise<{outcome: string, code?: string}|undefined>} undefined for a task without its own Session.
 */
async function stopTaskSession(instance, taskId, identity) {
  if (!nonblank(identity?.taskSessionId)) return undefined
  const member = instance()?.[HOST.taskSessions]
  if (typeof member?.stopActivity !== 'function') return { outcome: TASK_SESSION_OUTCOME.unknown }
  try {
    const answer = await member.stopActivity(taskId)
    if (answer?.ok !== true) return { outcome: TASK_SESSION_OUTCOME.failed, ...(nonblank(answer?.code) ? { code: answer.code } : {}) }
    // A bound task whose Session has no live Agent (cold) or no running activity has nothing to stop: `idle`.
    // `unbound` is only for a task with no committed task Session, which never calls this helper.
    if (answer.sessionId === null) return { outcome: TASK_SESSION_OUTCOME.idle }
    if (answer.sessionId !== identity.taskSessionId) return { outcome: TASK_SESSION_OUTCOME.failed, code: TASK_SESSION_CODE.mismatch }
    return { outcome: answer.stopped === true ? TASK_SESSION_OUTCOME.stopped : TASK_SESSION_OUTCOME.idle }
  } catch (error) {
    return { outcome: TASK_SESSION_OUTCOME.failed, ...(nonblank(error?.code) ? { code: error.code } : {}) }
  }
}

/**
 * L06: after a whole-task close stands (its detach commit), core retires this generation's task wakes and continuation
 * and force-archives the original task Session. The answer is kept as reported: `archived` is true only when core read
 * the Session id in DSH's archive list, and a failed or absent member is never recorded as archived.
 */
async function closeTaskSessionResources(instance, taskId, identity) {
  const unavailable = () => ({ cleared: { pending: 0, continuation: false }, archive: { attempted: false, archived: false, code: TASK_ARCHIVE_CODE.unavailable } })
  const member = instance()?.[HOST.taskSessions]
  if (typeof member?.archiveTask !== 'function') return unavailable()
  try {
    const answer = await member.archiveTask(taskId)
    const cleared = {
      pending: Number.isSafeInteger(answer?.cleared?.pending) && answer.cleared.pending >= 0 ? answer.cleared.pending : 0,
      continuation: answer?.cleared?.continuation === true,
    }
    if (answer?.ok !== true) {
      return { cleared, archive: { attempted: answer?.archive?.attempted === true, archived: false, code: nonblank(answer?.code) ? answer.code : TASK_ARCHIVE_CODE.failed } }
    }
    if ((answer.sessionId !== null && answer.sessionId !== identity.taskSessionId) || (answer.generation !== undefined && answer.generation !== identity.generation)) {
      return { cleared, archive: { attempted: answer?.archive?.attempted === true, archived: false, code: TASK_ARCHIVE_CODE.mismatch } }
    }
    const archive = { attempted: answer?.archive?.attempted === true, archived: answer?.archive?.archived === true }
    if (nonblank(answer?.archive?.code)) archive.code = answer.archive.code
    else if (archive.attempted && !archive.archived) archive.code = TASK_ARCHIVE_CODE.failed
    return { cleared, archive }
  } catch (error) {
    return { cleared: { pending: 0, continuation: false }, archive: { attempted: true, archived: false, ...(nonblank(error?.code) ? { code: error.code } : { code: TASK_ARCHIVE_CODE.failed }) } }
  }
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
   *    cards), its task Session's inbox is suspended (withdrawInput; L00), its current activity stopped (stopActivity;
   *    L06), and its open cards withdrawn (withdrawCards; C07), durable before anything below unbinds;
   * 2. each attached work session is stopped (its turn, subagents and background jobs);
   * 3. one commit detaches every attachment and applies `change` (closeCommit), journaling the plan, the trusted
   *    `source` and the task-session cleanup so far;
   * 4. each stopped work session is released (only after its detach, so the release's unlisting never
   *    closes the binding under another reason);
   * 5. when the close stands, core retires this generation's task wakes and force-archives the original task
   *    Session (archiveTask; L06), journaled apart from the work-session outcomes;
   * 6. one commit records what was done to each (`record`) and the `notice` to Fishball.
   * The task is held meanwhile (scheduler.hold). Nothing is stopped while the board cannot be written,
   * or for a claimed task unless this is its Project deletion's own close (`operationId`).
   * @returns {Promise<{ok, revision, results, overtaken, withdrawal?, taskSession?, ...extra}>} `extra`: what `change`
   *   returned beside its doc; `withdrawal`: core's answer for the task's cards (withdrawCards), when it was asked;
   *   `taskSession`: the whole-task close's task-session stop/cleared/archive record (L06)
   */
  const closeTask = (close) => enqueue(() => closeNow(close))
  async function closeNow({ taskId, check, reason, endReason, noticePrefix, change, record = (doc) => doc, notice, ownerApproval, operationId, select, source }) {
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
    let identity
    let taskSession
    try {
      if (select === undefined) {
        closingTasks.set(taskId, closeIdentity(board.read().tasks.find((task) => task.id === taskId)))
        marked = true
        await board.change((doc) => {
          const task = doc.tasks.find((item) => item.id === taskId)
          if (task === undefined) return { operationId }
          // Take the identity inside the writer: a bind committed while this marker queued must be the one stopped/archived.
          identity = closeIdentity(task)
          closingTasks.set(taskId, identity)
          return { doc: markClosing(doc, taskId, identity, board.now(), source), operationId }
        })
      }
      // L03 approval closes archive their task Session through the staged L03 path; L06 abandonment closes use the
      // taskSession stop/retire/archive record. Both share the marker, inbox suspension, card withdrawal and work plan.
      const abandonment = select === undefined && ownerApproval !== true
      let withdrawal
      let taskStop
      if (select === undefined) {
        // L00: suspend the task Session's pending inbox input before the first stop (handed queue work returns to pending;
        // parked foreign input is held and restored by restoreInput below when the close refuses or is overtaken).
        // Older cores have no member; the admission gates still refuse old input.
        try { await instance()?.[HOST.taskSessions]?.withdrawInput?.(taskId) } catch { /* fail-closed gates still apply */ }
        // L06: stop the task's own running activity while its binding still stands; only then withdraw its open cards,
        // so nothing running can file a new card between the withdrawal and the detach commit (C07 keeps ownership).
        if (abandonment) {
          taskStop = await stopTaskSession(instance, taskId, identity)
          taskSession = {
            sessionId: nonblank(identity?.taskSessionId) ? identity.taskSessionId : null,
            generation: identity?.generation ?? TASK_SESSION.firstGeneration,
            stop: nonblank(identity?.taskSessionId) ? (taskStop?.outcome ?? TASK_SESSION_OUTCOME.unknown) : TASK_SESSION_OUTCOME.unbound,
            ...(nonblank(taskStop?.code) ? { stopCode: taskStop.code } : {}),
            cleared: { pending: 0, continuation: false },
            archive: { attempted: false, archived: false },
          }
        } else {
          // L03 approval: stop any live task turn before withdrawing cards when the newer core offers it; the staged
          // archive below still force-stops whatever remains through DSH's native archive.
          await stopTaskSession(instance, taskId, identity)
        }
        withdrawal = await withdrawCards(instance, board.read().tasks.find((task) => task.id === taskId))
      }
      const plan = closePlan(board.read(), taskId, select)
      for (const binding of plan) closingSessions.add(sessionKey(binding))
      const stopped = new Map()
      for (const binding of plan) stopped.set(binding.bindingId, await controlSession(instance, binding, HOST.sessionStop, reason))
      let closed
      await board.change((doc) => {
        const archivable = ownerApproval === true && select === undefined && nonblank(identity?.taskSessionId)
        closed = closeCommit(doc, {
          taskId, endReason, noticePrefix, at: board.now(), change, select, planned: plan, stopped,
          source, identity: select === undefined ? identity : undefined,
          taskSession: abandonment ? taskSession : undefined,
          archiveSessionId: archivable ? identity.taskSessionId : undefined,
        })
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
      if (!closed.overtaken && abandonment && taskSession !== undefined && nonblank(identity?.taskSessionId)) {
        // L06: only a close that stands retires this generation's wakes and archives the original task Session.
        const archived = await closeTaskSessionResources(instance, taskId, identity)
        taskSession = { ...taskSession, cleared: archived.cleared, archive: archived.archive }
        await board.change((doc) => ({ doc: journaledTask(doc, { cleared: archived.cleared, archive: archived.archive }) })).catch(() => {})
      }
      const { overtaken, before, extra } = closed
      const done = await board.write((doc, at) => ({ doc: closeRecord(doc, { taskId, before, results, overtaken, at, record, notice }), operationId }))
      if (select === undefined) {
        // L00: an overtaken close returns the task open in the same generation, so input suspended by withdrawInput
        // is restored; a close that stands discards it.
        try { await instance()?.[HOST.taskSessions]?.restoreInput?.(taskId, overtaken) } catch { /* fail-closed gates still apply */ }
      }
      return {
        ...extra, ok: true, revision: done.revision, results, overtaken,
        ...(withdrawal === undefined ? {} : { withdrawal }),
        ...(archive === undefined ? {} : { archive }),
        ...(taskSession === undefined ? {} : { taskSession }),
      }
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
