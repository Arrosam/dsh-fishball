/**
 * The one close (the user, 2026-11-30: a task entering done or dropped has every session stopped,
 * detached and released, even while it runs), also for one ended procedure step's sessions (`select`).
 * Every closer goes through closeTask, one at a time, each planning from what the previous committed.
 */
import { isDeepStrictEqual } from 'node:util'
import { CLOSE, CLOSE_SOURCE, CLOSING, END_REASON, SESSION_OUTCOME, TASK_ARCHIVE, TASK_ARCHIVE_CODE, TASK_SESSION_CODE, TASK_SESSION_OUTCOME } from './constants/closes.js'
import { HOST, NAMESPACE } from './constants/host.js'
import { ACTIVITY } from './constants/presentation.js'
import { SCHEDULE } from './constants/scheduling.js'
import { isClosed, STATUS } from './constants/statuses.js'
import { CODE } from './constants/transitions.js'
import { isRecord, nonblank, refusal } from './input.js'
import { activeBindings, closeBindings, hasTaskSession, managerAddress, sessionKey, settleProcedure, withActivity, withNotice } from './tasks.js'
import { newId } from './board-context.js'
import { TASK_SESSION } from './constants/persistence.js'
import { PROJECT } from './constants/projects.js'
import { claimOf } from './projects.js'
import { serialQueue } from './store.js'
import { CLOSE_INTENT, applyCloseIntent, settlePendingCompletion, settleRecoveredCompletion } from './whole-close.js'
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
/** L09: whether a persisted whole-task close intent is one this recovery can apply (an unknown/malformed intent stays unfinished). */
const validCloseIntent = (intent, taskId) => isRecord(intent) && intent.taskId === taskId && (
  (intent.kind === CLOSE_SOURCE.ownerDrop && Number.isSafeInteger(intent.expectedVersion))
  || (intent.kind === CLOSE_SOURCE.ownerApprove && Number.isSafeInteger(intent.expectedVersion) && typeof intent.reviewId === 'string'
    && intent.reviewId !== '' && isRecord(intent.decision) && intent.decision.closed === true
    && typeof intent.decision.action === 'string' && typeof intent.decision.detail === 'string'
    && (intent.decision.feedback === undefined || typeof intent.decision.feedback === 'string'))
  || (intent.kind === CLOSE_INTENT.toolUpdate && isRecord(intent.args))
)
/**
 * L09: the durable early marker, written after qualification and before the first asynchronous stop, replaced by the
 * effective journal in closeCommit. It carries the original task identity, identity/generation, trusted source, the
 * serializable decision intent, the stable notice key and the stage progress so a restart can finish the same close.
 */
const displaceClosing = (doc, closing, keepPrior) => {
  const prior = doc.closing
  const closings = Array.isArray(doc.closings) ? doc.closings : []
  const displaced = keepPrior && prior !== null && prior !== undefined
  return {
    ...doc,
    ...(displaced ? { closings: [...closings, prior] } : {}),
    closing,
  }
}
const markClosing = (doc, taskId, identity, at, source, { reason, noticeId, intent, before } = {}) => {
  // L09: never discard an unfinished journal unless it is this very Project-deletion close being resumed for the same
  // claimed task. Any other earlier journal (another operation on the same task included) is displaced into
  // `closings` so its archive/notice/completion obligation is still recovered independently.
  const prior = doc.closing
  const sameOperation = prior !== null && prior !== undefined && prior.taskId === taskId
    && source === CLOSE_SOURCE.projectDelete && prior.source === CLOSE_SOURCE.projectDelete
  const keepPrior = prior !== null && prior !== undefined && !sameOperation
  return displaceClosing(doc, {
    taskId, step: false, overtaken: false, sessions: [], phase: CLOSING.phase.closing,
    ...(source === undefined ? {} : { source }), ...identity, at,
    ...(reason === undefined ? {} : { reason }),
    ...(noticeId === undefined ? {} : { noticeId }),
    ...(before === undefined ? {} : { before }),
    ...(intent === undefined ? {} : { intent }),
    progress: {},
  }, keepPrior)
}
const earlyClosing = (doc, taskId) => (doc.closing?.taskId === taskId && doc.closing.phase === CLOSING.phase.closing ? doc.closing : undefined)
const journalProgress = (doc, taskId, patch) => {
  const closing = earlyClosing(doc, taskId)
  if (closing === undefined) return doc
  return { ...doc, closing: { ...closing, progress: { ...(closing.progress ?? {}), ...patch } } }
}
const journalWorkStop = (doc, taskId, bindingId, stop) => {
  const closing = earlyClosing(doc, taskId)
  if (closing === undefined || !Array.isArray(closing.progress?.work)) return doc
  return {
    ...doc,
    closing: { ...closing, progress: { ...closing.progress, work: closing.progress.work.map((item) => (item.binding?.bindingId === bindingId ? { ...item, stop } : item)) } },
  }
}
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
    sessions: handled.map((binding) => ({
      ...sessionOut(binding, stopOutcome(stopped, binding) ?? SESSION_OUTCOME.unknown),
      ...(typeof binding.endpointEpoch === 'string' ? { endpointEpoch: binding.endpointEpoch } : {}),
    })),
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
  const early = earlyClosing(doc, taskId)
  // Recovery must identify the same close. An owner Drop is recorded even with no failed releases: its
  // original status and title cannot be reconstructed from the closed task, and closeRecord (L11) uses
  // this committed marker to wake main once for the owner's own successful Drop.
  closing.noticeId = early?.noticeId ?? newId(noticePrefix)
  if (early?.reason !== undefined) closing.reason = early.reason
  if (early?.before !== undefined) closing.before = early.before
  if (early?.intent !== undefined) closing.intent = early.intent
  if (early?.progress?.cards !== undefined) closing.cards = early.progress.cards
  if (!overtaken && endReason === END_REASON.dropped && noticePrefix === SCHEDULE.notice.owner) {
    // PS1: the owning Project travels with the drop marker so an interrupted close's recovery addresses the
    // same Project lane even though the pre-close snapshot kept in the journal carries no Project.
    closing.drop = { id: taskId, title: before.title, status: before.status, projectId: before.project_id }
  }
  if (!overtaken && archiveSessionId !== undefined) {
    closing.archive = { sessionId: archiveSessionId, outcome: TASK_ARCHIVE.outcome.pending }
  }
  // A step close has no early marker of its own: displace an existing unfinished whole-task journal too, never
  // overwriting it (L09). The detach commit of a whole task already displaced another task's journal at markClosing.
  const keepPrior = select !== ALL && doc.closing !== null && doc.closing !== undefined
  const journalDoc = keepPrior ? displaceClosing(closed, closing, true) : { ...closed, closing }
  return { doc: journalDoc, before, handled, overtaken, extra }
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
  const task = next.tasks.find((item) => item.id === taskId)
  const text = before && notice({ before, task, results, overtaken })
  if (!text) return next
  // Pre-queue close journals did not have a notice ID.
  const noticeId = doc.closing.noticeId ?? newId(SCHEDULE.notice.close)
  // PS1: a successful owner Drop of a non-Default Project task is a manager-level fact of that owning Project,
  // never a main wake. The dropped task is already closed, so core's Project-lane task stamp refuses it; the fact
  // stays task-named but publishes as the Project's project-level record (`outcome: dropped`), the same stamping
  // rule as closed completion. A Default Project task keeps its existing waking main notice (main is the root
  // Project session and manager.enqueueWake delivers it), so Default Drops wake main exactly as before.
  const projectId = doc.closing.drop?.projectId ?? task?.project_id ?? before?.project_id
  const addressed = ownerDrop && nonblank(projectId) && projectId !== PROJECT.defaultId
  return withNotice(next, {
    noticeId, taskIds: addressed ? [taskId] : [], text, wake: ownerDrop,
    ...(addressed ? { ...managerAddress({ project_id: projectId }), outcome: STATUS.dropped } : {}),
  })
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
export async function controlSession(instance, binding, name, reason) {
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
export async function stopTaskSession(instance, taskId, identity) {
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
    if (live !== undefined && coversIdentity(live, identity)) return true
    const inJournal = (journal) => journal?.taskId === taskId && journal.step !== true && coversIdentity(journal, identity)
    return inJournal(doc.closing) || (Array.isArray(doc.closings) && doc.closings.some(inJournal))
  }

  /** L03 approval archive stage, shared by the live close and startup recovery: journal archiving, archive, verify, journal the answer. */
  async function archiveApproved(taskId, pending, operationId) {
    await board.change((doc) => ({ doc: archivePhase(doc, taskId, CLOSING.phase.archiving), operationId }))
    const answer = await archiveTaskSession(instance, taskId, pending.sessionId)
    if (answer?.ok === true && answer.sessionId === pending.sessionId && answer.archived === true) {
      const archive = { sessionId: pending.sessionId, outcome: TASK_ARCHIVE.outcome.archived }
      await board.change((doc) => ({ doc: journalArchive(doc, taskId, archive), operationId }))
      return { ok: true, archive }
    }
    const failed = { sessionId: pending.sessionId, outcome: TASK_ARCHIVE.outcome.failed, code: failureCode(answer) }
    try { await board.change((doc) => ({ doc: journalArchive(doc, taskId, failed, CLOSING.phase.archiveFailed), operationId })) } catch { /* the pending archive in the journal still marks the unfinished close */ }
    return { ok: false, archive: failed }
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
  /**
   * A close the task's own turn asks for (its step's; `signal`: that turn's cancellation). A whole-task close stops that very
   * turn and waits for it to end, so the call must not wait at the queue behind it: it leaves, refused and without effect,
   * once its turn is cancelled or its task starts closing.
   */
  const waitingOwn = new Map()
  function closeOwn(close, signal) {
    const { taskId } = close
    const refused = () => refusal(CODE.taskClosing, 'taskId', undefined, { hint: CLOSE_TEXT.taskClosing })
    if (signal?.aborted || closingTasks.has(taskId)) return Promise.reject(refused())
    let left = false
    const { promise: leaving, reject } = Promise.withResolvers()
    const leave = () => { left = true; reject(refused()) }
    if (!waitingOwn.has(taskId)) waitingOwn.set(taskId, new Set())
    const waiting = waitingOwn.get(taskId)
    const forget = () => { waiting.delete(leave); signal?.removeEventListener('abort', leave); if (waiting.size === 0) waitingOwn.delete(taskId) }
    waiting.add(leave)
    signal?.addEventListener('abort', leave, { once: true })
    const turn = enqueue(() => {
      if (left) return undefined
      // From here on it is this close's turn: it runs to its end like any other.
      forget()
      return closeNow(close)
    })
    turn.catch(() => {})
    return Promise.race([turn, leaving]).finally(forget)
  }
  async function closeNow({ taskId, check, reason, endReason, noticePrefix, change, record = (doc) => doc, notice, ownerApproval, operationId, select, source, intent }) {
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
    // L09: once cards are withdrawn or work sessions have been planned for stopping, the intent is irreversible: a
    // failure must leave the durable marker for startup recovery rather than clearing it and reopening the task.
    let stageStarted = false
    let identity
    let taskSession
    try {
      if (select === undefined) {
        closingTasks.set(taskId, closeIdentity(board.read().tasks.find((task) => task.id === taskId)))
        for (const leave of waitingOwn.get(taskId) ?? []) leave()
        marked = true
        await board.change((doc) => {
          const task = doc.tasks.find((item) => item.id === taskId)
          if (task === undefined) return { operationId }
          // Take the identity inside the writer: a bind committed while this marker queued must be the one stopped/archived.
          identity = closeIdentity(task)
          closingTasks.set(taskId, identity)
          return {
            doc: markClosing(doc, taskId, identity, board.now(), source, {
              reason, noticeId: newId(noticePrefix),
              intent: intent === undefined ? undefined : { ...intent, endReason, noticePrefix },
              before: { id: task.id, title: task.title, status: task.status },
            }),
            operationId,
          }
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
        if (select === undefined) await board.change((doc) => ({ doc: journalProgress(doc, taskId, { input: true }), operationId }))
        // L06: stop the task's own running activity while its binding still stands; only then withdraw its open cards,
        // so nothing running can file a new card between the withdrawal and the detach commit (C07 keeps ownership).
        taskStop = await stopTaskSession(instance, taskId, identity)
        const stopOutcomeValue = nonblank(identity?.taskSessionId) ? (taskStop?.outcome ?? TASK_SESSION_OUTCOME.unknown) : TASK_SESSION_OUTCOME.unbound
        const activity = { outcome: stopOutcomeValue, ...(nonblank(taskStop?.code) ? { code: taskStop.code } : {}) }
        if (abandonment) {
          taskSession = {
            sessionId: nonblank(identity?.taskSessionId) ? identity.taskSessionId : null,
            generation: identity?.generation ?? TASK_SESSION.firstGeneration,
            stop: stopOutcomeValue,
            ...(nonblank(taskStop?.code) ? { stopCode: taskStop.code } : {}),
            cleared: { pending: 0, continuation: false },
            archive: { attempted: false, archived: false },
          }
        }
        // L03 approval stops any live task turn before withdrawing cards too; the staged archive below force-stops
        // whatever remains through DSH's native archive. Journal the answered activity stop before the cards.
        await board.change((doc) => ({ doc: journalProgress(doc, taskId, { activity }), operationId }))
        withdrawal = await withdrawCards(instance, board.read().tasks.find((task) => task.id === taskId))
        if (withdrawal !== undefined) {
          stageStarted = true
          await board.change((doc) => ({ doc: journalProgress(doc, taskId, { cards: withdrawal.cards }), operationId }))
        }
      }
      const plan = closePlan(board.read(), taskId, select)
      for (const binding of plan) closingSessions.add(sessionKey(binding))
      const stopped = new Map()
      if (select === undefined) {
        // L09: persist the planned work bindings before the first stop, then each stop outcome, so recovery resumes
        // only missing stops and never repeats a recorded one.
        stageStarted = true
        await board.change((doc) => ({
          doc: journalProgress(doc, taskId, { work: plan.map((binding) => ({ binding, stop: null })) }), operationId,
        }))
      }
      for (const binding of plan) {
        const ok = await controlSession(instance, binding, HOST.sessionStop, reason)
        stopped.set(binding.bindingId, ok)
        if (select === undefined) await board.change((doc) => ({ doc: journalWorkStop(doc, taskId, binding.bindingId, ok), operationId }))
      }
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
        const archived = await archiveApproved(taskId, pending, operationId)
        if (!archived.ok) {
          // `code` stays the refusal's own code; the archive capability's failure code is a detail.
          throw refusal(CODE.archiveIncomplete, undefined, undefined, {
            sessionId: archived.archive.sessionId, outcome: archived.archive.outcome, archiveCode: archived.archive.code,
          })
        }
        archive = archived.archive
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
      if (marked && !committed && !stageStarted) {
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
  async function closeApplying({ apply, ready, own, ...close }) {
    let refused
    const closing = own === undefined ? closeTask : (request) => closeOwn(request, own.signal)
    const done = await closing({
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

  /** The current journal of taskId while its binding/generation still match the committed task (L09 verification). */
  function journalMatches(taskId) {
    const doc = board.read()
    const closing = doc.closing
    if (!closing || closing.taskId !== taskId || closing.step === true) return undefined
    const task = doc.tasks.find((item) => item.id === taskId)
    if (task === undefined || !coversIdentity(closing, closeIdentity(task))) return undefined
    return { doc, closing, task }
  }
  /** L09: resume an early in-progress marker before its detach commit, doing only the stages not yet recorded. */
  async function resumeEarly(taskId) {
    let state = journalMatches(taskId)
    if (!state || state.closing.phase !== CLOSING.phase.closing || state.closing.intent === undefined) return false
    const intent = state.closing.intent
    if (!validCloseIntent(intent, taskId)) return false
    const identity = closeIdentity(state.task)
    const writeProgress = async (patch) => {
      await board.change((doc) => ({ doc: journalProgress(doc, taskId, patch) }))
      const next = journalMatches(taskId)
      return next && next.closing.phase === CLOSING.phase.closing ? next : undefined
    }
    let closing = state.closing
    let task = state.task
    if (!closing.progress?.input) {
      try { await instance()?.[HOST.taskSessions]?.withdrawInput?.(taskId) } catch { /* fail-closed gates still apply */ }
      state = await writeProgress({ input: true })
      if (!state) return false
      closing = state.closing; task = state.task
    }
    if (closing.progress?.activity === undefined) {
      const stop = await stopTaskSession(instance, taskId, identity)
      const outcome = nonblank(identity.taskSessionId) ? (stop?.outcome ?? TASK_SESSION_OUTCOME.unknown) : TASK_SESSION_OUTCOME.unbound
      const activity = { outcome, ...(nonblank(stop?.code) ? { code: stop.code } : {}) }
      state = await writeProgress({ activity })
      if (!state) return false
      closing = state.closing; task = state.task
    }
    // 核对撤卡结果: repeat the idempotent core withdrawal while the board still binds the Session; only a confirmed ok
    // report confirms the cards are withdrawn. Anything else keeps the early marker for the next recovery.
    if (hasTaskSession(task)) {
      let withdrawal
      try { withdrawal = await withdrawCards(instance, task) } catch { return false }
      const stored = closing.progress?.cards
      if (stored === undefined) {
        state = await writeProgress({ cards: withdrawal.cards })
        if (!state) return false
        closing = state.closing; task = state.task
      }
    }
    // Persist the planned work bindings before the first stop; then record each answered stop.
    if (!Array.isArray(closing.progress?.work)) {
      const plan = closePlan(board.read(), taskId, ALL)
      state = await writeProgress({ work: plan.map((binding) => ({ binding, stop: null })) })
      if (!state) return false
      closing = state.closing
    }
    for (let index = 0; ; index += 1) {
      state = journalMatches(taskId)
      if (!state || state.closing.phase !== CLOSING.phase.closing) return false
      closing = state.closing
      const work = closing.progress?.work ?? []
      if (index >= work.length) break
      const entry = work[index]
      if (typeof entry.stop === 'boolean') continue
      const ok = await controlSession(instance, entry.binding, HOST.sessionStop, closing.reason ?? CLOSE.reason.fishball)
      await board.change((doc) => ({ doc: journalWorkStop(doc, taskId, entry.binding.bindingId, ok) }))
    }
    state = journalMatches(taskId)
    if (!state || state.closing.phase !== CLOSING.phase.closing) return false
    closing = state.closing
    const work = closing.progress?.work ?? []
    const stopped = new Map(work.map((entry) => [entry.binding.bindingId, entry.stop === true]))
    const planned = work.map((entry) => entry.binding)
    const approval = intent.kind === CLOSE_SOURCE.ownerApprove
    let taskSession
    if (!approval) {
      const activity = closing.progress?.activity ?? {}
      taskSession = {
        sessionId: nonblank(closing.taskSessionId) ? closing.taskSessionId : null,
        generation: closing.generation ?? TASK_SESSION.firstGeneration,
        stop: activity.outcome ?? (nonblank(closing.taskSessionId) ? TASK_SESSION_OUTCOME.unknown : TASK_SESSION_OUTCOME.unbound),
        ...(nonblank(activity.code) ? { stopCode: activity.code } : {}),
        cleared: { pending: 0, continuation: false },
        archive: { attempted: false, archived: false },
      }
    }
    let committed = false
    await board.change((doc, at) => {
      const current = doc.tasks.find((item) => item.id === taskId)
      if (current === undefined || !coversIdentity(closing, closeIdentity(current))) return {}
      const currentIdentity = closeIdentity(current)
      const change = (next, changeAt) => {
        const applied = applyCloseIntent(next, intent, changeAt, { newId })
        return applied === undefined ? undefined : { doc: applied }
      }
      const done = closeCommit(doc, {
        taskId, endReason: intent.endReason ?? END_REASON.closed, noticePrefix: intent.noticePrefix ?? SCHEDULE.notice.close,
        at, change, select: ALL, planned, stopped,
        source: closing.source ?? intent.kind, identity: currentIdentity,
        taskSession: approval ? undefined : taskSession,
        archiveSessionId: approval && nonblank(currentIdentity.taskSessionId) ? currentIdentity.taskSessionId : undefined,
      })
      committed = true
      return { doc: done.doc, ownerApprovedTaskId: approval && !done.overtaken ? taskId : undefined }
    })
    return committed
  }
  /** L09: finish an effective (post detach commit) close journal: missing releases, verified archive, completion fact and record. */
  async function resumeDetached(taskId) {
    let state = journalMatches(taskId)
    if (!state || state.closing.phase === CLOSING.phase.closing) return false
    let closing = state.closing
    const intent = closing.intent
    const identity = closeIdentity(state.task)
    // Any session whose release was still pending at the crash is reported as interrupted context under the original
    // notice key even when this recovery completes the release (L11: the interrupted cleanup is inspectable context).
    const interrupted = new Set((closing.sessions ?? []).filter((entry) => entry.outcome === SESSION_OUTCOME.unknown).map((entry) => entry.bindingId))
    // Verify the card withdrawal result again on the same bound Session before archiving (new intended closes only).
    if (intent !== undefined && hasTaskSession(state.task)) {
      let withdrawal
      try { withdrawal = await withdrawCards(instance, state.task) } catch { return false }
    }
    // Resume only releases that were still pending (`unknown`): a recorded stop or release is never repeated.
    for (let index = 0; ; index += 1) {
      state = journalMatches(taskId)
      if (!state || state.closing.phase === CLOSING.phase.closing) return false
      closing = state.closing
      const sessions = closing.sessions ?? []
      if (index >= sessions.length) break
      const entry = sessions[index]
      if (entry.outcome !== SESSION_OUTCOME.unknown || typeof entry.endpointEpoch !== 'string') continue
      const binding = { taskId: entry.taskId, bindingId: entry.bindingId, sessionId: entry.sessionId, targetId: entry.targetId, endpointEpoch: entry.endpointEpoch }
      const ok = await controlSession(instance, binding, HOST.sessionRelease, closing.reason ?? CLOSE.reason.fishball)
      const outcome = ok ? SESSION_OUTCOME.released : SESSION_OUTCOME.stopped
      await board.change((doc) => ({ doc: journaled(doc, entry.bindingId, outcome) }))
    }
    state = journalMatches(taskId)
    if (!state || state.closing.phase === CLOSING.phase.closing) return false
    closing = state.closing
    if (closing.archive !== undefined) {
      const pending = closing.archive
      if (pending.outcome === TASK_ARCHIVE.outcome.archived) {
        // 核对实际归档位: never trust the journal's outcome alone; ask core to verify the archive set again.
        const answer = await archiveTaskSession(instance, taskId, pending.sessionId)
        if (!(answer?.ok === true && answer.sessionId === pending.sessionId && answer.archived === true)) {
          const failed = { sessionId: pending.sessionId, outcome: TASK_ARCHIVE.outcome.failed, code: failureCode(answer) }
          try { await board.change((doc) => ({ doc: journalArchive(doc, taskId, failed, CLOSING.phase.archiveFailed) })) } catch { /* keep unfinished */ }
          return false
        }
      } else {
        const archived = await archiveApproved(taskId, pending)
        if (!archived.ok) return false
      }
    } else if (closing.overtaken !== true && nonblank(identity.taskSessionId) && closing.taskSession !== undefined && intent?.kind !== CLOSE_SOURCE.ownerApprove) {
      const archived = await closeTaskSessionResources(instance, taskId, identity)
      await board.change((doc) => {
        const current = doc.closing
        if (current?.taskSession === undefined) return {}
        const nextTaskSession = { ...current.taskSession, cleared: archived.cleared, archive: archived.archive }
        return isDeepStrictEqual(nextTaskSession, current.taskSession) ? {} : { doc: journaledTask(doc, { cleared: archived.cleared, archive: archived.archive }) }
      })
      if (archived.archive.archived !== true) return false
    }
    state = journalMatches(taskId)
    if (!state || state.closing.phase === CLOSING.phase.closing) return false
    closing = state.closing
    const intentNow = closing.intent
    const approvalSettled = closing.archive !== undefined || intentNow?.kind === CLOSE_SOURCE.ownerApprove
    const record = (doc, outcome) => {
      let recorded = doc
      if (intentNow?.kind === CLOSE_SOURCE.ownerDrop) {
        if (!outcome.overtaken) recorded = withActivity(recorded, taskId, ACTIVITY.owner, OWNER_TEXT.dropActivity(outcome.results), outcome.at)
      } else if (intentNow?.kind === CLOSE_SOURCE.ownerApprove) {
        if (!outcome.overtaken) recorded = withActivity(recorded, taskId, ACTIVITY.owner, OWNER_TEXT.approveActivity(outcome.results), outcome.at)
        recorded = settleRecoveredCompletion(recorded, taskId, intentNow.reviewId)
      }
      if (approvalSettled && intentNow?.kind !== CLOSE_SOURCE.ownerApprove) recorded = settlePendingCompletion(recorded, taskId)
      return recorded
    }
    const notice = (closed) => {
      const results = interrupted.size === 0 ? closed.results : closed.results.map((result) => (interrupted.has(result.binding.bindingId)
        ? { ...result, outcome: SESSION_OUTCOME.unknown } : result))
      const interruptedNotice = () => (interrupted.size === 0 ? undefined : closeNotice({ ...closed, results }))
      if (intentNow?.kind === CLOSE_SOURCE.ownerDrop) {
        if (!closed.overtaken) return OWNER_TEXT.dropNotice(closing.drop ?? closed.before, results)
        return closed.results.length > 0 ? OWNER_TEXT.dropOvertaken(closed.task, results) : undefined
      }
      if (intentNow?.kind === CLOSE_SOURCE.ownerApprove) {
        if (!closed.overtaken) return interruptedNotice() ?? closeNotice(closed)
        return closed.results.length > 0 ? OWNER_TEXT.approveOvertaken(closed.task, results) : undefined
      }
      if (intentNow !== undefined) return interruptedNotice() ?? closeNotice(closed)
      if (closing.drop !== undefined) return OWNER_TEXT.dropNotice(closing.drop, results)
      if (closing.step === true) return stepCloseNotice(closed)
      return interruptedNotice() ?? closeNotice(closed)
    }
    let recorded = false
    const overtaken = closing.overtaken === true
    await board.write((doc, at) => {
      const current = doc.closing
      if (!current || current.taskId !== taskId || current.step === true || current.phase === CLOSING.phase.closing) return {}
      const currentTask = doc.tasks.find((item) => item.id === taskId)
      if (currentTask === undefined || !coversIdentity(current, closeIdentity(currentTask))) return {}
      recorded = true
      return {
        doc: closeRecord(doc, {
          taskId, before: current.before ?? currentTask,
          results: current.sessions.map(({ outcome, ...binding }) => ({ binding, outcome })),
          overtaken: current.overtaken === true, at, record, notice,
        }),
      }
    })
    if (recorded) {
      // L00: an overtaken close returns the task open in the same generation, so input suspended by withdrawInput
      // is restored; a close that stands discards it.
      try { await instance()?.[HOST.taskSessions]?.restoreInput?.(taskId, overtaken) } catch { /* fail-closed gates still apply */ }
    }
    return recorded
  }
  // recoverOne: complete one unfinished close; a Project deletion's own and a step close keep their boundaries.
  // Recovery never infers an abandonment source from a crash and never reopens a card.
  async function recoverOne() {
    const doc = board.read()
    const closing = doc.closing
    if (!closing) return
    if (claimOf(doc)?.tasks.has(closing.taskId)) return
    if (closing.step === true) {
      // A step's close leaves the task open and never archives its Session: keep reporting it once as before.
      if (closing.phase === undefined && archiveSettled(closing)) {
        await board.write((doc, at) => (doc.closing && doc.closing.taskId === closing.taskId && doc.closing.step === true
          && doc.closing.phase === undefined && archiveSettled(doc.closing) ? { doc: closeRecovery(doc, at) } : {}))
      }
      return
    }
    const task = doc.tasks.find((item) => item.id === closing.taskId)
    if (task === undefined || !coversIdentity(closing, closeIdentity(task))) return
    const unhold = typeof scheduler.hold === 'function' ? scheduler.hold(closing.taskId) : () => {}
    try {
      let current = board.read().closing
      if (!current || current.taskId !== closing.taskId) return
      if (current.phase === CLOSING.phase.closing) {
        if (!await resumeEarly(closing.taskId)) return
      }
      await resumeDetached(closing.taskId)
    } finally { unhold() }
  }
  /** Move the oldest displaced unfinished journal into the closing slot once it is free, for its own recovery turn. */
  async function promoteNextPending() {
    let promoted = false
    await board.change((doc) => {
      if (doc.closing || !Array.isArray(doc.closings) || doc.closings.length === 0) return {}
      const [first, ...rest] = doc.closings
      const { closings: _closings, ...without } = doc
      promoted = true
      return { doc: rest.length === 0 ? { ...without, closing: first } : { ...without, closing: first, closings: rest } }
    })
    return promoted
  }
  /**
   * L09 startup recovery runs on the close queue before any new close. The current journal gets its turn first; once
   * the slot is free, each displaced journal (closings) is promoted and recovered independently. A journal that cannot
   * be confirmed stays in the slot untouched, and any other displaced journal remains durably stored for later.
   */
  const recover = () => enqueue(async () => {
    await recoverOne()
    while (!board.read().closing && Array.isArray(board.read().closings) && board.read().closings.length > 0) {
      if (!await promoteNextPending()) break
      if (board.read().closing?.taskId === undefined) break
      await recoverOne()
    }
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
