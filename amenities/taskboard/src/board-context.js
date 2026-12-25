/** What the board services share: new IDs, the Store interface, and the task lookups and answer shapes. */
import { randomUUID } from 'node:crypto'
import { isDeepStrictEqual } from 'node:util'
import { TURN_OUTCOME, WAKE_CLASS, WAKE_ORIGIN, WAKE_PRODUCER } from 'fishball-shared/wake-source'
import { WAKE_NOTICE } from 'fishball-shared/wake-notice'
import { HOST } from './constants/host.js'
import { ID } from './constants/persistence.js'
import { PROJECT } from './constants/projects.js'
import { COMPLETION, FACT_RECIPIENT, PAUSE_REASON, SCHEDULE } from './constants/scheduling.js'
import { isClosed, isWatching, SESSION_STATE, STATUS } from './constants/statuses.js'
import { CODE } from './constants/transitions.js'
import { checkVersion, invalid, isRecord, refusal } from './input.js'
import { cancelClosedHandoffs, HANDOFF, handoffInFlight, markHandoffError, openHandoffOf, tellStartFailure } from './handoff.js'
import { FAILURE } from './constants/failures.js'
import { failureRead, failureText, failureUnread, tellAgain, gaveUp, handled, readdressFailure, tellFailure, turnCompleted } from './failures.js'
import { notStarted, projectTurnEnded, startFactCurrent, startRead, startText, startUnread, tellWaitingStarts } from './project-start.js'
import { claimOf } from './projects.js'
import { runOf } from './procedures.js'
import { followsSteps } from './rules.js'
import { anyIn, closingJournals, factAddress, hasTaskSession, managerAddress, unitOf, unitSessions, unitsOf, withWakeActivity, workersOf, boundTask, withNotice, withTaskWake } from './tasks.js'
import { awaitsManager, exchangeCurrent, readdressRequests, redeliver, retoldRequests, settleTelling, withdrawStranded } from './exchanges.js'
import { awaitsFishball, boardHead, boardNotice, boardTail, canRemind, completionFact, GROUP, isEligible, isManagerStopped, isOwnerStopped, isStopped, procedureStallEntry, WAKE_TEXT, wakeEntry, wokenUnits } from './wake.js'
import { backingOff, blockable, blocksNow, consumed, elapsed, handlingMark, judged, leadMark, remindedAgain, remindedOut, stallBlocked, stands, unjudged } from './stall.js'
import { isAtRest } from './project-suspend.js'
import { UNSET_LANGUAGE } from './language.js'
import { PROMPT_WATCH as WATCH } from './constants/prompt-watch.js'
import { ownWatchRecord, ownWatchSet, waitsForWatch } from './prompt-watch.js'
import { firedWatchNotice, readdressFires, watchNoticeCurrent } from './watches.js'
import { retiredNoticeCurrent, retiredNoticeText } from './watch/retirement.js'

export const newId = (prefix) => prefix + randomUUID()
export const taskIn = (doc, taskId) => {
  if (typeof taskId !== 'string') invalid('taskId')
  const task = doc.tasks.find((item) => item.id === taskId)
  if (!task) throw refusal(CODE.notFound, 'taskId')
  return task
}

export const taskAt = (doc, taskId, expectedVersion) => {
  const task = taskIn(doc, taskId)
  checkVersion(task, expectedVersion)
  return task
}

/** The open task at the caller's version: a closed task takes no session and no step change; reopening it is the owner's (TASK_CLOSED). */
export const openTaskIn = (doc, taskId, expectedVersion) => {
  const task = taskAt(doc, taskId, expectedVersion)
  if (isClosed(task)) throw refusal(CODE.taskClosed, 'taskId')
  return task
}

export const sessionsOut = (results) => results.map(({ binding, outcome }) => ({ bindingId: binding.bindingId, sessionId: binding.sessionId, targetId: binding.targetId, outcome }))

/** The services' Store: `write(fn)` is one write (`fn(doc, at)` → `{doc?, ...result}`), then an edge evaluation. */
export function boardStore({ store, scheduler, now }) {
  async function write(fn) {
    const { after, result } = await store.change((doc) => fn(doc, now()))
    void scheduler.evaluate()
    return { ok: true, revision: after.revision, ...result }
  }
  const writeEntry = (change, answerOf) => write((doc, at) => {
    const { doc: next, id } = change(doc, at)
    return { doc: next, ...answerOf(next, id) }
  })
  return Object.freeze({ read: store.read, change: store.change, canWrite: store.canWrite, now, write, writeEntry })
}

/** The owner's resume (a message of theirs, or the settings route) lifts the Stop latch; nothing when not paused. */
export const unpaused = (doc) => (doc.paused ? { doc: { ...doc, paused: null } } : {})

export { boundTask }
/**
 * `doc` with `taskId`'s Stop latch lifted (B05). `stoppedAt` stays: a turn begun before that Stop may only end now (its stop
 * was not waited for any longer), and its end is still the one that was asked for (`taskFailed`).
 */
const withoutTaskStop = (doc, taskId) => withTaskWake(doc, taskId, ({ paused, ...record }) => ({ ...record, ...(paused === undefined ? {} : { stoppedAt: paused.at }) }))
/**
 * The owner's Stop of a task's own turn (split task B05): a latch on that task alone (`wakes[taskId].paused`, the shape
 * of main's board-wide `doc.paused`), written only for the Session the board binds the task to. It is durable, so
 * a repeated observation, a worker's event, another Session's turn end, the clock or re-mounting the board never lifts it.
 * Only the owner does (owner decision 2026-12-22, which replaces that of 2026-12-19): with a message in that Session (index.js onResume),
 * the answers to its cards (core's port call `ownerContinued`), the answer to its escalated question, a Send back or a Reopen. The same
 * commit records a non-waking notice (WAKE_TEXT.ownerStopped), which the Session reads once it goes on. While latched, core
 * holds the task's whole lane (`TaskStanding.stopped`), so nothing queued, before or after, restarts it.
 * Main's pause stays board-wide.
 */
function taskStopped(doc, { taskId, sessionId }, at, issue) {
  const task = boundTask(doc, taskId, sessionId)
  // A latch not yet lifted already has its notice waiting for the task: one more Stop adds nothing. The owner's Stop
  // replaces a manager's, which has no notice, so the manager's resume can no longer lift it.
  if (!task || (isStopped(doc, taskId) && !isManagerStopped(doc, taskId))) return doc
  const noticeId = issue(SCHEDULE.notice.stop)
  const next = withTaskWake(doc, taskId, (record) => ({ ...record, paused: { reason: PAUSE_REASON.ownerStop, at, noticeId } }))
  return { ...next, facts: { ...next.facts, [noticeId]: { noticeId, taskIds: [taskId], wake: false, text: WAKE_TEXT.ownerStopped, ...factAddress(task) } } }
}
/**
 * The manager's stop of its Task (taskboard_task stop, PS1-WORKER): the same latch, so nothing the board queued restarts
 * the task, but without a notice of its own: only the manager's resume, or the owner's message there, lifts it. A latch
 * already standing (the owner's Stop included) is left as it is.
 */
export const managerStopped = (doc, taskId, at) => (isStopped(doc, taskId) ? doc
  : withTaskWake(doc, taskId, (record) => ({ ...record, paused: { reason: PAUSE_REASON.managerStop, at } })))
/** `doc` with the manager's own stop lifted; the owner's Stop is never a manager's to lift. */
export const managerResumed = (doc, taskId) => (isManagerStopped(doc, taskId) ? withoutTaskStop(doc, taskId) : doc)
/** A whole-task close journal (or deletion claim) still in flight holds the task as closing; a step close does not. */
const isWholeTaskClosing = (doc, taskId) => claimOf(doc)?.tasks.has(taskId) === true
  || closingJournals(doc).some((closing) => closing.taskId === taskId && closing.step !== true)
/**
 * A task Session's turn that ended abnormally (`TURN_OUTCOME.interrupted`: an error or a cut the owner did not make):
 * its manager is told once, since nobody leads the task's workers until that Session goes on. Not for a task its manager
 * or owner stopped, or whose Project was archived: that end was asked for. One cut while the task is being closed is kept (`cutByClose`) until that close
 * has ended: it stands, or it did not go through and the manager is told then (`tellCutEnds`).
 */
function taskFailed(doc, { taskId, sessionId, errorCode, startedAtMs }, key, at) {
  const task = boundTask(doc, taskId, sessionId)
  if (!task || isClosed(task) || isAtRest(doc, taskId) || (Number.isFinite(startedAtMs) && startedAtMs <= doc.wakes[taskId]?.stoppedAt)) return doc
  if (isWholeTaskClosing(doc, taskId)) return withTaskWake(doc, taskId, (record) => ({ ...record, cutByClose: SCHEDULE.notice.failed + key }))
  const told = tellFailure(doc, task, SCHEDULE.notice.failed + key, { cause: FAILURE.cause.turn, ...(errorCode === undefined ? {} : { code: errorCode }) })
  // The Session's brief was never taken in, so this is a failed start: it waits for its manager like any (owner, 2026-12-22),
  // who is told by the notice above.
  const pending = openHandoffOf(told, taskId)
  if (pending === undefined) return told
  const at0 = { requestId: pending.requestId, position: pending.item.position, at }
  return tellStartFailure(markHandoffError(told, { ...at0, code: HANDOFF.code.firstTurn }), { ...at0, answered: true })
}
/** `doc` with the undelivered worker report `record` of `taskId` addressed to the Project it is in now, if another. */
function readdressReport(doc, taskId, { key, summary }, { projectId, ...ref }) {
  const task = doc.tasks.find((item) => item.id === taskId)
  if (task === undefined || isClosed(task) || task.project_id === projectId) return doc
  return withNotice(doc, { ...ref, noticeId: [key, task.project_id, task.version].join(SCHEDULE.notice.separator), text: summary, wake: false, ...managerAddress(task) })
}
/** The turns cut for a close that is over: told when the task is still open, forgotten when it closed. */
const tellCutEnds = (doc) => doc.tasks.filter((task) => doc.wakes[task.id]?.cutByClose !== undefined && !isWholeTaskClosing(doc, task.id)).reduce((next, task) => {
  const over = withTaskWake(next, task.id, ({ cutByClose: _cut, ...record }) => record)
  return isClosed(task) || isStopped(over, task.id) ? over : tellFailure(over, task, doc.wakes[task.id].cutByClose, { cause: FAILURE.cause.closing })
}, doc)
/** The failure notices that left the queue unread, told again while their task is open and no close of it is in flight. */
const tellUnread = (doc) => doc.tasks.filter((task) => doc.wakes[task.id]?.failed?.unread === true && !isClosed(task) && !isWholeTaskClosing(doc, task.id)).reduce(tellAgain, doc)
/** `doc` after the owner decided something for `taskId` elsewhere than in its Session: their own Stop of it is lifted, a manager's not. */
export const ownerLifted = (doc, taskId) => handled(isOwnerStopped(doc, taskId) ? withoutTaskStop(doc, taskId) : doc, taskId)
/** The owner's message or card answer admitted in `sessionId`, the Session the board binds `taskId` to, lifts that task's Stop latch (B05); L08 also uses it for a verified reopen. */
export function taskResumed(doc, taskId, sessionId) {
  const task = boundTask(doc, taskId, sessionId)
  if (!task) return {}
  // The owner's words are new input: what the task was reminded of in vain before them no longer counts (stall.js).
  const heard = taskUnits(task).reduce((next, { id }) => (next.wakes[id]?.stall === undefined ? next : withTaskWake(next, id, ({ stall: _before, ...record }) => record)), handled(doc, taskId))
  const next = isStopped(heard, taskId) ? withoutTaskStop(heard, taskId) : heard
  return next === doc ? {} : { doc: next }
}

/**
 * `doc` with `unitId` of `task` (bound to its own Session) told about its resolved hook by the owner's admitted answer
 * itself (split task C04): its wake edge, addressed to the task (factAddress), is recorded without a fact. The answer
 * was delivered to that Session and continued it, so derive, which runs in the same commit as the unlock, finds the
 * edge already there and tells nothing more: one decision continues the task once. A unit still unlocked afterwards is
 * followed up like any task-addressed one, only at its own Session's completed turn ends (B05 laneTurn).
 */
export const toldByAnswer = (doc, task, unitId) => ({
  ...doc, wakes: { ...doc.wakes, [unitId]: { ...doc.wakes[unitId], edge: newId(SCHEDULE.notice.wake), ...factAddress(task) } },
})

/** Stable data only. The board never chooses a wake class, delivery time or message id. */
const FACT = Object.freeze({
  source: Object.keys(WAKE_PRODUCER).find((id) => WAKE_PRODUCER[id] === WAKE_ORIGIN.board),
  end: ({ sessionId, seq }) => JSON.stringify([sessionId, seq]),
  firstRepeat: 1,
  ownerRepeat: (text, count) => `Task board: repeat ${count} of the owner's instruction below.` + WAKE_NOTICE.lineSeparator + text,
  repeat: (turn, taskId) => JSON.stringify([turn, taskId]),
  followUp: (id) => 'Task board: follow up on task ' + id + '.',
  journalKey: (id) => FACT.source + ':' + id,
  /** Core's outcome of a message its turn took but never read (wake-queue/store.js). */
  dismissed: 'dismissed',
  admitted: 'admitted', text: 'text', oneTask: 1,
  /** Main's lane among the Stop fences, which a task's lane keys by its Session id (never equal to a symbol). */
  mainLane: Symbol('main'),
})

/** The pre-queue journal used this namespace in addition to the plugin id. */
export const boardEventKey = FACT.journalKey

/** A safe, stable caption for a reference; only present() reads the task as it is now. The recipient is the publisher's alone. */
export function boardEvent({ noticeId, text, wake, recipient: _recipient, [COMPLETION.pending]: _pending, ...payloadRef }) {
  const [taskId] = payloadRef.taskIds
  return { source: FACT.source, key: noticeId, wake, summary: text ?? FACT.followUp(taskId), payloadRef }
}

/**
 * The role a record is rendered for, by its lane target kind (PS1): main target -> main (this includes Default
 * Project p_default facts, which core places on main's target), Project target -> project, task target -> task.
 * Records stored before targets carried `kind` keep the old sessionId inference.
 */
const roleOfRecord = (record) => {
  const target = record?.target
  if (target?.kind === HOST.role.project) return HOST.role.project
  if (target?.kind === HOST.role.task) return HOST.role.task
  if (target?.kind === HOST.role.main) return HOST.role.main
  return target?.sessionId === undefined ? HOST.role.main : HOST.role.task
}

/** A worker taking the work answers an instruction. Losing sight of it only defers it. */
export const answered = (sessions) => anyIn(sessions, SESSION_STATE.running) || anyIn(sessions, SESSION_STATE.waiting)
const taskUnits = (task) => followsSteps(task) ? [...wokenUnits(task), task] : wokenUnits(task)
const eligible = (task, unit, sessions, owner) => (unit === task && followsSteps(task)
  ? owner && awaitsFishball(task, unit) && canRemind(unit, sessions)
  : isEligible({ task, unit, sessions }))
/** `doc` with the watch `taskId`'s own Session just set taken as its answer to all the task needs now (prompt-watch.js waitsForWatch). */
export function withOwnWatchSet(doc, taskId, stateOf) {
  const task = taskIn(doc, taskId)
  const sessions = workersOf(doc, task, stateOf)
  return { ...doc, wakes: taskUnits(task).reduce((wakes, unit) => {
    const wake = wakes[unit.id] ?? {}
    return { ...wakes, [unit.id]: { ...wake, ownWatch: ownWatchSet(task, unit, unitSessions(task, unit, sessions), wake) } }
  }, doc.wakes) }
}
/**
 * Whether a unit's current wake went to its task's own Session (FACT_RECIPIENT.task): its derived edge (`wake.recipient`,
 * split task B04), its watch fire notice (`wake.recipient`, A04: watches.js fire) or its standing owner instruction
 * (`wake.owner.recipient`, L02: the owner's send-back). While it
 * stands, main's turn-end follow-ups and restart recovery leave that unit out: they would tell main about the task's own
 * work and, by taking over the unit's latest key, make the task's own undelivered copy obsolete. The task is told once
 * when the edge is derived and followed up only at its own Session's completed turn ends (B05, laneTurn), or once
 * after a restart when core confirms its lane is free of queued, continuable and executing work (S05).
 */
const toTaskOnly = (wake) => wake.recipient === FACT_RECIPIENT.task || wake.owner?.recipient === FACT_RECIPIENT.task
/**
 * The key of `turn` (a completed turn end: `{key, sessionId, taskId?}`) when it is the turn end of the lane a unit of
 * `task` is followed up on, else undefined (split task B05). A unit main follows up on (`toTask` false) takes only
 * main's turn ends (no `taskId`); a unit told to its task's own Session only that task's own turn ends, from the very
 * Session the board binds it to. So no other Session's turn, main's or another task's, re-nudges a task: those would
 * restart a task that is not idle, or one its owner stopped.
 */
/**
 * Whether `turn` is the completed turn end of `task`'s manager lane: main's turn end (no taskId/projectId) for a
 * Default Project task, or Project P's own turn end (projectId P, no taskId) for a task currently in P. A Project
 * session's turn never follows up another Project's tasks, and main's turn never follows up a non-Default task's
 * manager-addressed work.
 */
const managerTurn = (task, turn) => (turn.taskId === undefined
  && (task.project_id === PROJECT.defaultId ? turn.projectId === undefined : turn.projectId === task.project_id))
const laneTurn = (task, turn, toTask) => (turn !== undefined && (toTask
  ? turn.taskId === task.id && turn.sessionId === task.taskSessionId
  : managerTurn(task, turn)) ? turn.key : undefined)
/**
 * The follow-up of `task` at the turn end `key` (a turn's, or a restart recovery's) for its due `units`, addressed by
 * `address` (main's when empty): it takes over each unit's pending and latest key, so an older queued one turns obsolete.
 * `restarted`: a recovery's, so what its idle sessions were doing may have been cut (wake.js cutByRestart).
 */
function followUp({ wakes, facts }, task, key, units, address, restarted = false) {
  if (key === undefined || units.length === 0) return
  const noticeId = FACT.repeat(key, task.id)
  for (const { id } of units) {
    wakes[id].pendingKey = noticeId
    wakes[id].latest = noticeId
  }
  facts[noticeId] = { noticeId, taskIds: [task.id], wake: true, turn: key, units, ...(restarted ? { restarted } : {}), ...address }
}
/**
 * A derived edge told to main before its task's own Session was bound: S04 binds a new card only after the add commit,
 * which already derived the card's first edge. It is withdrawn and derived again for the task's Session, so main's
 * copy turns obsolete (projection: its edge is no longer the unit's) before main, still in the turn that added the
 * card, is handed it. A binding never changes, so this happens at most once per edge. Not withdrawn: an owner
 * instruction (it keeps the lane it was given), and a watching task's edge, which is its fire notice (watches.js),
 * not a derived one; a fire its manager was told of, since the task had no Session yet, is the Session's once it has one. A fire notice carries its task recipient from the start (A04: watches.js fire; rememberNotice
 * keeps it on the wake edge).
 * The re-derived fact stays behind the task's brief (core task-handoff.js hands the brief over in the bind answer's
 * continuation): this fact reaches core only from the publisher's microtask through core's durable queue write, and
 * as an ordinary record it then waits out the quiet window before its lane takes it.
 */
const misrouted = (task, wake) => hasTaskSession(task) && wake.edge !== undefined && wake.recipient !== FACT_RECIPIENT.task
  && wake.owner === undefined && (!isWatching(task) || (wake.recipient === FACT_RECIPIENT.project && wake.edge === firedWatchNotice(task)))

/** Whether what waits for a task's Session on `wake` is a reminder, whose entry names the find: not the words of its owner or manager. */
const bringsFind = ({ pendingKey, owner } = {}) => pendingKey !== undefined && pendingKey !== owner?.noticeId
  && ![SCHEDULE.notice.addition, SCHEDULE.notice.exchange].some((prefix) => pendingKey.startsWith(prefix))
/**
 * Fold eligibility into the domain snapshot. An edge is the identity of a continuous need, not
 * a presentation: after acceptance only the edge remains. A new run of the same step is new work.
 * A hold suspends an existing edge; releasing it cannot restart the queue's clock.
 * A task with its own Session gets each fact derived here there alone (B04), decided in the commit that records it
 * (the fact's and the edge's `recipient`), so a retried publication goes where the first attempt went.
 * `turn`: a completed turn end (`{key, sessionId, taskId?}`, absent for any other evaluation): main's, or (B05) one task's
 * own Session's; each follows up only the units of its own lane (laneTurn).
 */
function derive(doc, { stateOf, held, newId, restart, taskRecovery, warn, now, language }, turn) {
  const wakes = { ...doc.wakes }
  const facts = { ...doc.facts }
  const current = new Set()
  const holds = held(doc)
  const at = now()
  // FIX-WAKELOOP: the units the board blocks itself in this commit (stall.js), applied after the wake records.
  const stallBlocks = []
  /** Units whose task Session was reminded as often as it is, for its manager's one notice (failures.js). */
  const inVain = []
  const recoverTask = (task) => {
    if (typeof taskRecovery !== 'function') return true
    try { return taskRecovery(task.id) === true } catch (error) { warn?.(error); return false }
  }
  for (const task of doc.tasks) {
    const sessions = workersOf(doc, task, stateOf)
    const address = factAddress(task)
    const fireEdge = firedWatchNotice(task)
    const due = []
    const ownDue = []
    // FIX-WAKELOOP: manager-lane units whose backoff elapsed, followed up on their own (not with a turn's follow-up).
    const resumed = []
    const ownerKey = wakes[task.id]?.owner?.noticeId
    // Reopening a procedure already announces the task. Its newly open steps join main's
    // next follow-up, rather than starting separate turns alongside the instruction; a task
    // with its own Session is told of them on its own lane at once instead (B04: its units
    // never join main's follow-ups), and L08 addresses the reopen instruction itself there too.
    const reopening = ownerKey && facts[ownerKey]?.instruction && followsSteps(task)
    let recovery
    // A find its Session has not been told of (prompt-watch.js checkEnded): each reminder it had is over and comes anew, with the find.
    const { found } = wakes[task.id] ?? {}
    for (const unit of taskUnits(task)) {
      const id = unit.id
      current.add(id)
      const own = unitSessions(task, unit, sessions)
      const wake = { ...wakes[id] }
      const run = unit === task ? undefined : runOf(unit)
      // A Task waiting for its manager's answer (exchanges.js) is not followed up meanwhile: the answer itself continues it.
      // One that only waits for its own watch neither: once that stops, it is told anew. The first reminder of something else, or the
      // owner's words, still on their way when it set the watch, go first.
      const ownWatch = ownWatchRecord(task, unit, own, wake)
      if (ownWatch !== undefined && Object.keys(ownWatch).length > 0) wake.ownWatch = ownWatch
      else delete wake.ownWatch
      const watched = waitsForWatch(task, unit, own, wake) && !(wake.pendingKey !== undefined && ownWatch.over !== undefined && wake.streak === undefined)
      const blocked = holds.has(task.id) || holds.has(id) || watched || awaitsManager(task, unit)
      const moved = wake.run !== undefined && wake.run !== run
      if (task.status !== STATUS.done) delete wake.approval
      // An attached worker running or waiting answers the task, but the current fire notice on the task's own lane is
      // still undelivered: dropping its edge here would derive a fresh generic follow-up once the worker goes idle,
      // duplicating a fire the task has not yet handled (A04). Re-arming or closing clears it via !awaitsFishball.
      const keepFire = unit === task && answered(own) && wake.edge === fireEdge && wake.recipient !== undefined
      if (!awaitsFishball(task, unit) || watched || (answered(own) && !keepFire) || moved || misrouted(task, wake)) {
        delete wake.edge
        delete wake.recipient
        delete wake.projectId
        delete wake.pendingKey
        delete wake.latest
        delete wake.admission
        delete wake.owner
        delete wake.streak
        delete wake.run
        delete wake.stall
        delete wake.admittedMark
        delete wake.judgedSeq
      }
      if (found !== undefined && wake.pendingKey === undefined && toTaskOnly(wake)) {
        for (const field of ['edge', 'latest', 'admission', 'admittedMark', 'judgedSeq', 'stall', 'streak']) delete wake[field]
      }
      if (wake.dependency?.pending && wake.dependency.id === unit.block?.id && unit.block.unlockedAt == null) {
        const noticeId = newId(SCHEDULE.notice.wake)
        facts[noticeId] = { noticeId, taskIds: [task.id], wake: false, blockId: unit.block.id,
          units: [{ id }], text: WAKE_TEXT.dependencyChanged, ...address }
        wake.dependency = { ...wake.dependency, pending: false }
      }
      // A task whose Session gave it up is not urged until somebody dealt with that (failures.js); then it is due again.
      if (!blocked && !gaveUp(doc, task.id) && eligible(task, unit, own, wake.owner)) {
        const fresh = !wake.edge
        if (fresh) {
          wake.edge = newId(SCHEDULE.notice.wake)
          Object.assign(wake, address)
        }
        const toTask = toTaskOnly(wake)
        const ownTurn = laneTurn(task, turn, toTask)
        // What still waits for a task's own Session (a reminder, an addition, L10) is itself the input that goes on: the turn
        // that ended before it was handed over adds no second one. Two would always be on their way once turns last longer than
        // the queue's quiet window, one more than the limit allows (stall.js). A manager's is replaced (followUp).
        const waiting = toTask && wake.pendingKey !== undefined
        // FIX-WAKELOOP (stall.js): on a manager lane, a wake admitted since the last judgement is judged at the lane's
        // completed turn end; any handling of the task (a changed mark) ends a standing stall at once. A stalled unit
        // is not followed up at turn ends while it backs off; once its backoff elapsed it is followed up on its own
        // (resumed); at STALL.blockAfter the board blocks it on an owner question instead, when the status rules allow.
        let quiet = false
        let resume = false
        if (!toTask) {
          // An admission inherited from before a restart was answered in a turn this binding never saw: no judgement.
          if (restart.get(id) === wake.admission) Object.assign(wake, consumed(wake))
          const judging = ownTurn !== undefined && unjudged(wake)
          // The mark is read only where it is compared: a standing stall or a judgement.
          const mark = wake.stall !== undefined || judging ? handlingMark(doc, task) : undefined
          if (!stands(wake.stall, mark)) delete wake.stall
          if (judging) {
            const stall = judged(wake, mark, at)
            wake.judgedSeq = wake.admission
            if (stall === undefined) delete wake.stall
            else wake.stall = stall
          }
          const blocking = blocksNow(wake.stall) && blockable(task, unit, own)
          if (blocking) stallBlocks.push({ taskId: task.id, unitId: id, count: wake.stall.count, instruction: wake.owner?.words })
          // While the owner's Stop pauses the board, an elapsed backoff waits for the pause to lift, as recovery does.
          resume = !blocking && !doc.paused && !wake.pendingKey && elapsed(wake.stall, at)
          if (resume) {
            const { dueAt: _queued, ...stall } = wake.stall
            wake.stall = stall
          }
          quiet = blocking || backingOff(wake.stall, at)
        } else {
          if (restart.get(id) === wake.admission) Object.assign(wake, consumed(wake))
          const judging = ownTurn !== undefined && unjudged(wake)
          const mark = wake.stall !== undefined || judging ? leadMark(doc, task) : undefined
          if (!stands(wake.stall, mark)) delete wake.stall
          if (judging) {
            const stall = remindedAgain(wake, mark)
            wake.judgedSeq = wake.admission
            if (stall === undefined) delete wake.stall
            else wake.stall = stall
            if (remindedOut(stall)) {
              const known = inVain.find((entry) => entry.task === task) ?? { task, count: 0, steps: [] }
              if (!inVain.includes(known)) inVain.push(known)
              known.count = Math.max(known.count, stall.count)
              if (unit !== task) known.steps.push({ id: unit.id, title: unit.name })
            }
          }
          quiet = remindedOut(wake.stall)
        }
        // A new edge at a completed turn end of its own lane joins that turn's follow-up below; any other is told now
        // (a reopened procedure's new edges for main wait for main's next follow-up instead).
        if (fresh && ownTurn === undefined && (toTask || !reopening)) {
          const noticeId = wake.edge
          wake.pendingKey = noticeId
          wake.latest = noticeId
          facts[noticeId] = { noticeId, taskIds: [task.id], wake: true, units: [{ id, edge: noticeId }], ...address }
        }
        // S05: a task-addressed unit's inherited admission (from before this binding) is considered once for restart
        // recovery. Core's lane query is the evidence that no queued item, resumable continuation or live Session owns
        // the next step; board eligibility and the Stop latches still decide whether this task may be told at all.
        const inherited = toTask && !fresh && ownTurn === undefined && !wake.pendingKey
          && wake.admission !== undefined && restart.get(id) === wake.admission
        if (inherited && handoffInFlight(doc, task.id, task.taskSessionId)) {
          // S04a's handoff retry still owns this card's first brief; decide when its journal is settled.
        } else if (ownTurn !== undefined || (!toTask && !wake.pendingKey) || inherited) {
          // A quiet or resumed stalled unit never starts its task's restart recovery: it would wake its siblings off a turn end.
          if (!toTask && !quiet && !resume && wake.admission && restart.get(id) === wake.admission && !doc.paused) recovery ??= newId(SCHEDULE.notice.wake)
          // While the owner's Stop of main stands nothing is told; the admission is kept, as main's own is, and decided once that ends.
          if (inherited && !doc.paused) {
            restart.delete(id)
            // A Session whose last turn failed waits for its manager, who was told: a restart is no new try.
            if (!isAtRest(doc, task.id) && doc.wakes[task.id]?.failed === undefined && recoverTask(task)) recovery ??= newId(SCHEDULE.notice.wake)
          }
          if (resume) resumed.push({ id, edge: wake.edge })
          else if (!quiet && !waiting && (ownTurn !== undefined || !toTask || recovery !== undefined)) {
            const lane = toTask ? ownDue : due
            lane.push({ id, edge: wake.edge })
          }
        }
      } else if (unit === task && followsSteps(task) && !wake.owner) {
        delete wake.edge
        delete wake.recipient
        delete wake.projectId
      }
      if (wake.edge && run !== undefined) wake.run = run
      if (Object.keys(wake).length) wakes[id] = wake
      else delete wakes[id]
    }
    if (found !== undefined) {
      const { found: _told, ...record } = wakes[task.id]
      wakes[task.id] = record
      // No reminder brings it (the task waits for something else, or its work sessions run): it is told by itself, once.
      if (!taskUnits(task).some(({ id }) => bringsFind(wakes[id]))) {
        const noticeId = WATCH.ownNotice(found)
        facts[noticeId] = { noticeId, taskIds: [task.id], foundId: found, wake: true, text: WATCH.ownFound(task, task.watch.found), ...address }
      }
    }
    // Manager-lane follow-ups always address the owning Project manager, even when the task has its own Session
    // (a pre-binding manager wake edge on a watching task, or a recovered manager follow-up); task-lane own units
    // keep the task's factAddress.
    followUp({ wakes, facts }, task, laneTurn(task, turn, false) ?? recovery, due, managerAddress(task), laneTurn(task, turn, false) === undefined)
    // At the task's own completed turn end, or (S05) this binding's one restart recovery of its lane.
    followUp({ wakes, facts }, task, laneTurn(task, turn, true) ?? recovery, ownDue, factAddress(task), laneTurn(task, turn, true) === undefined)
    // FIX-WAKELOOP: units whose backoff elapsed, under a key of their own (no turn ended for them).
    followUp({ wakes, facts }, task, resumed.length ? newId(SCHEDULE.notice.wake) : undefined, resumed, managerAddress(task))
  }
  for (const id of Object.keys(wakes)) if (id.startsWith(ID.step) && !current.has(id)) delete wakes[id]
  // An incident ends with its task; one of reminders in vain with the progress that starts them again.
  for (const task of doc.tasks) {
    const { failed, ...record } = wakes[task.id] ?? {}
    if (failed === undefined) continue
    const goesOn = !taskUnits(task).some(({ id }) => remindedOut(wakes[id]?.stall))
    if (goesOn && failed.before !== undefined && !isClosed(task)) {
      const { before: _before, ...rest } = failed
      wakes[task.id] = { ...record, failed: rest }
    }
    if (!isClosed(task) && !(failed.cause === FAILURE.cause.unhandled && goesOn)) continue
    if (Object.keys(record).length) wakes[task.id] = record
    else delete wakes[task.id]
  }
  const settledDoc = cancelClosedHandoffs(withdrawStranded(doc), at)
  const derived = settledDoc === doc && isDeepStrictEqual(wakes, doc.wakes) && isDeepStrictEqual(facts, doc.facts) ? doc : { ...settledDoc, wakes, facts }
  // A manager's completed turn that left a Task's request unanswered is told of it again (exchanges.js, capped).
  const told = inVain.reduce((result, { task, count, steps }) => tellFailure(result, task, newId(SCHEDULE.notice.failed), { cause: FAILURE.cause.unhandled, count, ...(steps.length === 0 ? {} : { steps }) }), tellUnread(tellCutEnds(derived)))
  const next = turn === undefined ? told : doc.tasks.filter((task) => managerTurn(task, turn)).reduce((result, task) => retoldRequests(result, task, turn.key), told)
  return tellWaitingStarts(readdressFires(stallBlocks.reduce((result, stalled) => withStallBlock(result, stalled, { at, newId, language: language.read() }), next)))
}

/**
 * FIX-WAKELOOP: `doc` after a manager lane's turn end that is not judged (stopped by the owner, failed, cut, or ended while
 * the board is paused; `end`: core's turn-end fact): the admissions of that lane's units are consumed unjudged
 * (stall.js consumed), so the next completed turn, often the owner's own, never counts a wake the manager did not answer.
 * A task's own turn end (`end.taskId`) consumes that task's own reminders alone.
 */
function withConsumedTurn(doc, end) {
  let wakes = doc.wakes
  for (const task of doc.tasks) {
    if (end.taskId === undefined ? !managerTurn(task, end) : end.taskId !== task.id) continue
    for (const unit of taskUnits(task)) {
      const wake = wakes[unit.id]
      if (wake === undefined || toTaskOnly(wake) !== (end.taskId !== undefined) || !unjudged(wake)) continue
      wakes = { ...wakes, [unit.id]: consumed(wake) }
    }
  }
  return wakes === doc.wakes ? doc : { ...doc, wakes }
}

/**
 * FIX-WAKELOOP: `doc` with a unit the board blocks itself (stall.js stallBlocked) and one non-waking fact telling its
 * owning manager why. No follow-up is queued for it, and the store's second derive of this commit finds it blocked on
 * a pending owner question, which ends its wake record: the automatic flow wakes nobody. The owner's answer resolves
 * the hook like any projected question (panels.js), so the manager is woken by the unlocked block as usual.
 */
function withStallBlock(doc, { taskId, unitId, count, instruction }, { at, newId, language }) {
  const task = doc.tasks.find((item) => item.id === taskId)
  const unit = task && unitOf(task, unitId)
  if (!unit) return doc
  const blocked = stallBlocked(doc, task, unit, { count, at, newId, language, instruction })
  const noticeId = newId(SCHEDULE.notice.wake)
  const fact = { noticeId, taskIds: [taskId], wake: false, text: WAKE_TEXT.stallBlocked(task, unit, count), ...managerAddress(task) }
  return { ...blocked, facts: { ...blocked.facts, [noticeId]: fact } }
}

/**
 * Stable key of the one manager-level fact a move leaves for the destination Project: task, destination and the
 * post-move version identify that move, so recording it again after a same-commit helper or a retry is a no-op.
 */
export const movedNoticeId = (task) => [SCHEDULE.notice.move + task.id, task.project_id, task.version].join(SCHEDULE.notice.separator)

/**
 * A Project-lane fact that stands though its task is closed: final-approval completion (`closed: true`),
 * the owner's Drop (`outcome: dropped`) or what a watch found (`foundId`). Core's Project-lane task stamp refuses closed tasks, so these facts
 * publish as the owning Project's project-level record (taskId null, the task named in payloadRef.taskIds) and
 * follow the task's current Project when a deletion sink moves its closed record to Default.
 */
const terminalProjectFact = (fact) => fact?.closed === true || fact?.outcome === STATUS.dropped || fact?.foundId !== undefined

/**
 * PS1 task move bookkeeping (design §5.3): retire the old Project's manager facts for `taskId`, leave one destination
 * manager fact naming the moved task (addressed to the destination Project, p_default resolved to main by core), and
 * re-address manager-addressed wake records to the destination. Task-session-addressed facts/instructions and their
 * task lane stay untouched. Pure and idempotent; the caller's move commit or the scheduler's move observer may call
 * it, and core's withdrawal of the old lane's queued records is a separate idempotent call.
 */
export function withMovedTaskFacts(doc, taskId, fromProjectId, at, issue = newId) {
  const task = doc.tasks.find((item) => item.id === taskId)
  // Closed records moved by a deletion sink or a closed-task rebind take no manager hand-over wake.
  if (!task || task.project_id === fromProjectId || isClosed(task) || !isRecord(doc.facts)) return doc
  const noticeId = movedNoticeId(task)
  const address = managerAddress(task)
  let changed = false
  const nextFacts = {}
  for (const [id, fact] of Object.entries(doc.facts)) {
    if (id === noticeId) {
      nextFacts[id] = fact
      continue
    }
    if (!fact?.taskIds?.includes(taskId) || fact.recipient === FACT_RECIPIENT.task) {
      nextFacts[id] = fact
      continue
    }
    // A manager-addressed owner instruction or non-waking Project context still stands: follow the task. Only
    // waking manager facts of the old Project are withdrawn; the destination move fact replaces them. A
    // request or failure filed after the move, before this observer ran, is already addressed to the new manager; older
    // ones are told again below (readdressFailure, readdressRequests).
    const own = (fact.exchangeId !== undefined || fact.failure !== undefined) && fact.projectId === task.project_id
    if ((fact.instruction === true || fact.wake === false || fact.retiredArmId !== undefined || fact.foundId !== undefined || own) && !fact.closed) {
      const moved = { ...fact, ...address }
      nextFacts[id] = moved
      if (!isDeepStrictEqual(moved, fact)) changed = true
      continue
    }
    changed = true
  }
  if (!nextFacts[noticeId]) {
    nextFacts[noticeId] = { noticeId, taskIds: [taskId], wake: true, ...address, text: WAKE_TEXT.moved(task, fromProjectId) }
    changed = true
  }
  let wakesChanged = false
  const wakes = { ...doc.wakes }
  const ids = new Set([taskId, ...unitsOf(task).map((unit) => unit.id)])
  for (const id of ids) {
    const wake = wakes[id]
    if (!wake) {
      // A due manager-addressed task with no wake record yet: record its edge under the destination manager and tie
      // this move fact to it, so derive does not add a second generic follow-up beside the move fact.
      if (id === taskId && !hasTaskSession(task) && awaitsFishball(task)) {
        wakes[id] = { edge: issue(SCHEDULE.notice.wake), ...address, pendingKey: noticeId, latest: noticeId }
        wakesChanged = true
      }
      continue
    }
    if (wake.recipient === FACT_RECIPIENT.task || wake.owner?.recipient === FACT_RECIPIENT.task) continue
    const updated = { ...wake, ...address }
    if (updated.owner) updated.owner = { ...updated.owner, ...address }
    const pendingExists = updated.pendingKey !== undefined && nextFacts[updated.pendingKey] !== undefined
    if (!pendingExists) {
      // The destination move fact itself is the task-level manager wake while the unit's old edge continues; a
      // step's manager follow-up is derived again at the destination Project's next completed turn end.
      if (id === taskId) {
        if (updated.edge === undefined && !hasTaskSession(task) && awaitsFishball(task)) updated.edge = issue(SCHEDULE.notice.wake)
        if (updated.edge !== undefined) {
          updated.pendingKey = noticeId
          updated.latest = noticeId
        } else {
          delete updated.pendingKey
          delete updated.latest
        }
      } else {
        delete updated.pendingKey
        delete updated.latest
      }
    }
    if (!isDeepStrictEqual(updated, wake)) {
      wakes[id] = updated
      wakesChanged = true
    }
  }
  const moved = !changed && !wakesChanged ? doc : { ...doc, ...(changed ? { facts: nextFacts } : {}), ...(wakesChanged ? { wakes } : {}) }
  return readdressRequests(readdressFailure(moved, task), task)
}

/**
 * Project only live causes. A missing edge is obsolete; a hold or unknown worker may pass, so
 * keep that member pending with its original deadline. All reads here are from the published
 * snapshot: the final check and presentation do not call the session service or storage.
 * A record on the lane of a task its owner stopped (B05: latched, or `stopping` its Session while the latch is written)
 * is held like every record while the board is paused: neither current nor obsolete.
 */
function projection(doc, { stateOf, held, stopping }, available) {
  const holds = held(doc)
  const tasks = new Map(doc.tasks.map((task) => [task.id, { task, sessions: workersOf(doc, task, stateOf) }]))
  const wholeTaskClosing = (taskId) => isWholeTaskClosing(doc, taskId)
  const stopped = new Set(doc.tasks.filter((task) => hasTaskSession(task) && isAtRest(doc, task.id)).map((task) => task.taskSessionId))
  // Only what would wake a stopped task is held: its context (the stop notice above all) still rides its next input.
  const laneHeld = (record) => record.target?.sessionId !== undefined && !isContext(record)
    && (stopped.has(record.target.sessionId) || stopping(record.target.sessionId))
  function resolve(key, ref) {
    if (ref.needsStart !== undefined || ref.startedAgain !== undefined) return startFactCurrent(doc, key, ref) ? { ref, ready: true } : undefined
    const [taskId] = ref.taskIds ?? []
    if (!taskId) return { ref, ready: true }
    const current = tasks.get(taskId)
    if (!current) return undefined
    const { task, sessions } = current
    const open = !holds.has(taskId)
    const wake = doc.wakes[ref.stepId ?? taskId]
    // What a watch found is news for the owner, whatever became of the task since (prompt-watch.js checkEnded); for the task's own
    // Session only while the task is open.
    if (ref.foundId !== undefined) return ref.projectId === undefined && isClosed(task) ? undefined : { ref, task, ready: open }
    // A Project manager fact is stamped with the Project that owned the task when it was recorded. Once the task
    // moves, the old Project's queued fact is stale (never delivered there); for live tasks a closed or closing task
    // also makes a move/context/instruction fact obsolete (only the final completion fact below applies to a done task).
    if (ref.projectId !== undefined && task.project_id !== ref.projectId) return undefined
    // Kept while a close is in flight, unlike what follows: that close may be refused.
    if (ref.retiredArmId) return retiredNoticeCurrent(doc, ref) ? { ref, task, ready: open } : undefined
    if (ref.closed) return task.status === STATUS.done && wake?.approval === key ? { ref, task, ready: open } : undefined
    // PS1: an owner Drop notice stays deliverable only while its task is still dropped in that same Project.
    if (ref.outcome === STATUS.dropped) return task.status === STATUS.dropped ? { ref, task, ready: open } : undefined
    // A closed or whole-task-closing task can never take a non-completion Project fact. A step close (or any other
    // transient scheduler hold on an open task) is not obsolescence: the hold rules below keep the fact pending.
    if (ref.projectId !== undefined && (isClosed(task) || wholeTaskClosing(taskId))) return undefined
    // A failure notice stands while its incident does (failures.js): not after the Session went on, or was replaced by a newer one.
    if (ref.failure !== undefined) return wake?.failed?.noticeId === key ? { ref, task, ready: open } : undefined
    if (ref.instruction) {
      const unit = unitOf(task, ref.stepId)
      if (wake?.latest && wake.latest !== key) return undefined
      if (!unit || wake?.owner?.noticeId !== key || !awaitsFishball(task, unit)) return undefined
      const own = unitSessions(task, unit, sessions)
      if (answered(own)) return undefined
      return { ref, ready: open && !holds.has(unit.id) && canRemind(unit, own) }
    }
    // B06: one committed requirement addition is current while its task stays open and holds that addition;
    // a closed task or a vanished addition can never be delivered (the queue withdraws it as obsolete).
    if (ref.additionId) {
      if (isClosed(task) || !task.additions?.some((addition) => addition.id === ref.additionId)) return undefined
      return { ref, task, ready: open }
    }
    // Exchange texts (exchanges.js): the manager's words while the task is open, a Task's request while it is unanswered.
    if (ref.exchangeId) return exchangeCurrent(task, ref.exchangeId, ref.projectId !== undefined) ? { ref, task, ready: open } : undefined
    // A fire addressed to the manager tells it to start the task's session: over once the task has one, which hears of the fire itself.
    if (ref.watchId && (!watchNoticeCurrent(ref, task) || (ref.projectId !== undefined && hasTaskSession(task)))) return undefined
    if (!ref.units) return { ref, ready: open && !holds.has(ref.stepId) }
    const units = []
    let valid = false
    for (const { id, edge } of ref.units) {
      const unit = unitOf(task, id)
      if (!unit) continue
      const own = unitSessions(task, unit, sessions)
      const prior = doc.wakes[id]
      if (ref.blockId) {
        if (unit.block?.id !== ref.blockId || unit.block.unlockedAt != null) continue
      } else if (!edge || prior?.edge !== edge || answered(own) || awaitsManager(task, unit)) continue
      // A later follow-up replaces the same unit in an older queued prompt.
      if (!ref.blockId && task.status !== STATUS.watching && prior?.latest && prior.latest !== key) continue
      valid = true
      if (holds.has(id) || !canRemind(unit, own)) continue
      if (ref.blockId || eligible(task, unit, own, prior.owner)) units.push(unit)
    }
    return valid ? { ref, task, sessions, units, ready: open && Boolean(units.length) && !(ref.projectId === undefined && gaveUp(doc, task.id)) } : undefined
  }
  /**
   * The unit's wake tally while it is presented (wake.js WAKE_TEXT.tally): this wake counted, since the first queued
   * wake of its unhandled run (the stored streak, settleFact), or this record's own queue time on its first.
   */
  const tallyOf = (id, record, at) => {
    const streak = doc.wakes[id]?.streak
    return { count: (streak?.count ?? 0) + 1, since: streak?.since ?? record.timeMs ?? at }
  }
  /**
   * One record's entries. Alone (`grouped` false) a follow-up is its own board notice and any other cause its own
   * text, as before the mixed presentation; grouped, a follow-up gives bare entries with their tallies and a fired
   * watch its watching task's entry (the watch, how it fired and the task it belongs to), under the group's heading.
   */
  function entriesOf(record, at, grouped) {
    // The record's own lane target kind decides the role: main (incl. p_default resolved there), Project or task.
    const role = roleOfRecord(record)
    return runnable(record).map(({ ref, task, sessions, units }) => {
      // A requirement addition is its own exact text, one block per committed addition, in queue order;
      // no board entry, brief, owner words or other task rides with it (B06).
      if (ref.additionId) return task.additions?.find((addition) => addition.id === ref.additionId)?.text ?? ''
      // L04: a final approval is rendered as the completion fact alone, never grouped into follow-up instructions.
      if (ref.closed) return completionFact(task)
      if (ref.failure !== undefined) return failureText(doc, task)
      if (ref.retiredArmId !== undefined) return retiredNoticeText(doc, task, ref)
      if (ref.needsStart !== undefined) return startText(doc.projects.find(({ id }) => id === ref.needsStart))
      if (!units) {
        const watched = grouped && ref.watchId ? tasks.get(ref.taskIds[0]) : undefined
        return watched ? wakeEntry({ ...watched, now: at, tally: tallyOf(watched.task.id, record, at), role }) : ref.text ?? record.summary
      }
      const lines = []
      for (const unit of units) {
        const owner = doc.wakes[unit.id]?.owner
        const step = task === unit ? null : unit
        const tally = grouped && !ref.blockId ? tallyOf(unit.id, record, at) : undefined
        const instruction = ref.blockId ? (role === HOST.role.task ? WAKE_TEXT.dependencyChangedOwn : WAKE_TEXT.dependencyChanged) : undefined
        // FIX-WAKELOOP: a manager-lane unit with ineffective answers carries the strengthened line (stall.js); a task's own lane never stalls.
        const stall = role === HOST.role.task ? undefined : doc.wakes[unit.id]?.stall
        if (step || !followsSteps(task)) lines.push(wakeEntry({ task, step, sessions, now: at, tally, instruction, role, stall, restarted: ref.restarted === true }))
        else {
          // A running procedure's own task (its owner instruction) stalls like any unit: once it has, it gets an entry too.
          const entry = procedureStallEntry({ task, sessions, now: at, tally, role, stall })
          if (entry !== undefined) lines.push(entry)
        }
        if (owner && ref.turn) lines.push(FACT.ownerRepeat(owner.text, owner.nextRepeat ?? FACT.firstRepeat))
      }
      return ref.blockId || grouped ? lines.join(WAKE_NOTICE.lineSeparator) : boardNotice(lines, { tasks: FACT.oneTask, role })
    })
  }
  // Core hands every member of one message the same siblings array: work its group out once, not per member.
  const groups = new WeakMap()
  const actionableRef = ({ ref }) => !ref.closed && ref.foundId === undefined
  function groupOf(siblings) {
    if (!groups.has(siblings)) {
      const waking = siblings.filter((member) => !isContext(member))
      // L04: completion facts are standalone information, not tasks needing follow-up, and so is what a watch
      // found; only actionable waking members count toward the grouped follow-up head/tail.
      const actionable = waking.filter((member) => runnable(member).some(actionableRef))
      const woken = new Set(actionable.flatMap((member) => runnable(member).filter(actionableRef).map(({ ref }) => ref.taskIds?.[0]).filter(Boolean)))
      groups.set(siblings, { waking, actionable, woken })
    }
    return groups.get(siblings)
  }
  const members = ({ key, payloadRef }) => doc.legacy?.[key] ?? [payloadRef ?? {}]
  const live = (record) => members(record).map((ref) => resolve(record.key, ref)).filter(Boolean)
  const runnable = (record) => live(record).filter(({ ready }) => ready)
  // A legacy merged wake cannot be kept alive by a context-only cause.
  const stands = (record, list) => doc.legacy?.[record.key]?.some((cause) => cause.wake)
    ? list.some(({ ref }) => ref.wake) : Boolean(list.length)
  return {
    isCurrent: (record) => available() && !doc.paused && !laneHeld(record) && stands(record, runnable(record)),
    isObsolete: (record) => available() && !stands(record, live(record)),
    /**
     * `siblings`: the board members of the same message (core's assembleWake), this one included. When they woke
     * Fishball for GROUP.minTasks tasks or more, the head goes on the first waking member and the tail on the last.
     */
    present(record, at, siblings = [record]) {
      const { actionable, woken } = groupOf(siblings)
      const grouped = woken.size >= GROUP.minTasks
      const entries = entriesOf(record, at, grouped)
      const role = roleOfRecord(record)
      if (grouped && actionable[0]?.seq === record.seq) entries.unshift(boardHead(woken.size, role))
      if (grouped && actionable.at(-1)?.seq === record.seq) entries.push(boardTail(role))
      return [{ type: FACT.text, text: entries.join(WAKE_NOTICE.lineSeparator) }]
    },
  }
}

/** A record that informs without waking: new queue records carry the derived class, older ones a wake bit. */
const isContext = ({ class: wakeClass, wake }) => wakeClass === WAKE_CLASS.context || wake === false

/** Only a confirmed admission changes presentation history. A replay cannot move it backwards. */
function settleFact(doc, record, outcome, at, failed = false) {
  const { key, seq, payloadRef, timeMs } = record
  // A fact whose turn ended in an error is dropped for good, read or not (owner, 2026-12-24): like a read one it is not sent again.
  const over = outcome === FACT.admitted || failed
  if (payloadRef?.needsStart !== undefined) return { doc: (over ? startRead : startUnread)(doc, payloadRef.needsStart, key) }
  // Only merged legacy records carry a wake bit per cause. New queue records store the
  // derived class; a context such as step approval may still name its task.
  const legacy = doc.legacy?.[key]
  const refs = legacy ?? [payloadRef ?? {}]
  const context = isContext(record)
  let next = doc
  if (legacy) {
    const { [key]: _done, ...remaining } = doc.legacy
    next = { ...doc, legacy: remaining }
  }
  // Withdrawn for a move or a close that was tried, or its turn was stopped: told again, a bounded number of times.
  if (!over && (payloadRef?.foundId !== undefined || (payloadRef?.retiredArmId !== undefined && retiredNoticeCurrent(next, payloadRef)))) next = redeliver(next, record)
  for (const ref of refs) for (const taskId of ref.taskIds ?? []) {
    // A worker's report withdrawn unread from the old Project's lane because the task moved goes to its present one.
    if (!over && key.startsWith(SCHEDULE.notice.report) && ref.projectId !== undefined) next = readdressReport(next, taskId, record, ref)
    // A project-stamped fact from a Project that no longer owns the task cannot settle the destination's wake state.
    if (ref.projectId !== undefined && next.tasks.find((task) => task.id === taskId)?.project_id !== ref.projectId) continue
    if (ref.exchangeId !== undefined && ref.projectId !== undefined) next = settleTelling(next, taskId, ref.exchangeId, key, over)
    if (!over && outcome === FACT.dismissed && ref.projectId === undefined && (ref.exchangeId ?? ref.additionId) !== undefined) next = redeliver(next, record)
    // A Drop notice or a watch's find tells the Project manager; it is no wake of that task (no task activity/latch).
    if (ref.outcome === STATUS.dropped || ref.foundId !== undefined) continue
    const prior = next.wakes[taskId]
    if (prior?.approval === key) {
      const { approval: _approval, ...rest } = prior
      next = { ...next, wakes: { ...next.wakes, [taskId]: rest } }
    }
    next = over ? failureRead(next, taskId, key) : failureUnread(next, taskId, key)
    for (const { id, edge } of ref.units ?? [{ id: ref.stepId ?? taskId }]) {
      const current = next.wakes[id]
      // Replaced by a later follow-up, yet read: its lane took it before that was written. The turn that reads it is judged too.
      const replaced = current?.pendingKey !== key
      if (replaced && !(outcome === FACT.admitted && edge !== undefined && current?.edge === edge && !(current.admission >= seq))) continue
      const { pendingKey, admission, ...rest } = current
      if (replaced && pendingKey !== undefined) rest.pendingKey = pendingKey
      if (outcome === FACT.admitted) {
        rest.admission = seq
        // FIX-WAKELOOP: what the task looked like when this wake was admitted, judged at its lane's turn end (stall.js).
        const admittedTask = next.tasks.find((task) => task.id === taskId)
        if (admittedTask) rest.admittedMark = (toTaskOnly(current) ? leadMark : handlingMark)(next, admittedTask)
        // The manager's words are no reminder: the turn that reads them is not judged as one. Nor is a notice a manager reads
        // while the unit backs off: it was already waiting when the turn before was judged.
        const early = !toTaskOnly(current) && backingOff(current.stall, at)
        if (ref.exchangeId !== undefined || ref.additionId !== undefined || early) rest.judgedSeq = seq
        if (ref.turn && rest.owner) rest.owner = { ...rest.owner, nextRepeat: (rest.owner.nextRepeat ?? FACT.firstRepeat) + 1 }
      }
      next = { ...next, wakes: { ...next.wakes, [id]: rest } }
    }
    if (outcome !== FACT.admitted || (legacy ? ref.wake === false : context) || ref.blockId || !doc.tasks.some((task) => task.id === taskId)) continue
    const ids = new Set([taskId, ...(ref.units ?? []).map(({ id }) => id)])
    if (ref.stepId) ids.add(ref.stepId)
    // The woken units count this admitted wake in their streak (derive drops it once a unit is handled).
    const woken = new Set((ref.units ?? [{ id: ref.stepId ?? taskId }]).map(({ id }) => id))
    for (const id of ids) {
      const wake = next.wakes[id]
      if (wake?.lastSeq >= seq || (id !== taskId && !wake)) continue
      const streak = woken.has(id) ? { streak: { since: wake?.streak?.since ?? timeMs ?? at, count: (wake?.streak?.count ?? 0) + 1 } } : {}
      next = { ...next, wakes: { ...next.wakes, [id]: { ...wake, lastAt: at, lastSeq: seq, ...streak } } }
      if (id === taskId) next = withWakeActivity(next, taskId, key, at)
    }
  }
  return { doc: next }
}

/**
 * Publish outside the board writer. Only siblings of one completed end share an atomic call.
 * In-flight suppression is per occurrence, never a gate on another call. Failures back off on
 * one persistence timer; a hung call consumes neither that timer nor any other fact's chance.
 */
function publisher({ store, manager, enqueueForTask, enqueueForProject, warn, setTimer, clearTimer }) {
  const busy = new Set()
  const failed = new Set()
  const retry = SCHEDULE.notifyRetry
  let delay = retry.firstMs
  let timer
  let closed = false

  function retryFailed() {
    timer = undefined
    failed.clear()
    publish(store.read())
  }
  async function send(group) {
    const ids = group.map(({ noticeId }) => noticeId)
    try {
      const events = group.map(boardEvent)
      const [first] = group
      // A task's own fact (FACT_RECIPIENT.task) is a group of one: it has no turn, or (B05) its own Session's turn end,
      // which follows up that task alone. It goes to its task's Session alone, never to main, and a refusal is retried
      // there like any failed publication.
      if (first.recipient === FACT_RECIPIENT.task) await enqueueForTask(first.taskIds[0], events[0])
      else if (first.recipient === FACT_RECIPIENT.project) {
        // PS1: Project manager facts go only to their owning Project lane, stamped per record with this task id.
        // Core resolves p_default to main at call time; a non-Default Project never falls back to main. While core's
        // Project-lane callbacks are not wired yet (TB2a), p_default may still take main's old manager entry; a
        // non-Default fact stays failed and is retried exactly like any other failed publication.
        // A final-approval completion fact or an owner Drop describes a task that is already closed, and core's
        // Project-lane task stamp standing refuses closed tasks; they are therefore Project-level stamps (taskId
        // null) that still name the task in payloadRef, like core's own project-level Project records. Open-task
        // manager facts carry their taskId.
        const taskId = terminalProjectFact(first) ? null : first.taskIds?.[0] ?? null
        if (typeof enqueueForProject === 'function') await enqueueForProject(first.projectId, events, taskId)
        else if (first.projectId === PROJECT.defaultId) await manager.enqueueWake(first.turn ? events : events[0])
        else throw refusal(CODE.unavailable)
      } else await manager.enqueueWake(first.turn ? events : events[0])
      if (!closed) await store.change((doc) => {
        if (closed) return {}
        const facts = { ...doc.facts }
        for (const id of ids) delete facts[id]
        return { doc: { ...doc, facts } }
      })
    } catch (error) {
      if (closed) return
      for (const id of ids) failed.add(id)
      if (!timer && store.canWrite()) {
        timer = setTimer(retryFailed, delay)
        timer.unref?.()
        delay = Math.min(retry.maxMs, delay * retry.factor)
      }
      warn(error)
    } finally {
      for (const id of ids) busy.delete(id)
      if (!busy.size && !failed.size) delay = retry.firstMs
    }
  }
  function publish(doc) {
    if (closed) return
    const groups = new Map()
    const stale = []
    for (const item of Object.values(doc.facts)) {
      if (busy.has(item.noticeId) || failed.has(item.noticeId)) continue
      // L04: a final approval's durable completion fact stays unpublished until its own close is fully recorded
      // (closeRecord clears the marker after a verified archive), so a failed or interrupted approval never announces
      // completion, even when another task's close has since replaced doc.closing; recovery (L09) settles it under
      // this original key.
      if (item[COMPLETION.pending] === true) continue
      if (item.retiredArmId !== undefined && !retiredNoticeCurrent(doc, item)) { stale.push(item.noticeId); continue }
      // Core withdraws a retirement notice of a task being closed; it is still owed if that close is refused.
      if (item.retiredArmId !== undefined && isWholeTaskClosing(doc, item.taskIds[0])) continue
      // A terminal Project outcome (closed completion or owner Drop) is still published under its original key
      // after a later move/deletion sink: it follows the task to its current owning Project (Default resolves to
      // main at call time). So does a retirement notice whose move was committed just before a restart.
      let effective = item
      if (item.recipient === FACT_RECIPIENT.project && (terminalProjectFact(item) || item.retiredArmId !== undefined) && item.taskIds?.length) {
        const task = doc.tasks.find((candidate) => candidate.id === item.taskIds[0])
        if (task !== undefined && task.project_id !== item.projectId) effective = { ...item, projectId: task.project_id }
      }
      // A queued Project fact whose existing task already moved away is stale: never hand it to the old lane, even in
      // the transitional p_default-without-enqueueForProject fallback that has no core delivery stamp. A vanished
      // task's fact is left to projection obsolescence/discard.
      if (effective.recipient === FACT_RECIPIENT.project && !terminalProjectFact(effective) && effective.projectId && effective.taskIds?.length
        && doc.tasks.some((task) => task.id === effective.taskIds[0] && task.project_id !== effective.projectId)) {
        stale.push(effective.noticeId)
        continue
      }
      // That Project cannot take it before it is started (project-start.js): not tried, so no retry delay holds it back once it runs.
      if (effective.recipient === FACT_RECIPIENT.project && notStarted(doc.projects.find(({ id }) => id === effective.projectId))) continue
      busy.add(effective.noticeId)
      // Project facts are grouped per record stamp (projectId + taskId) so one stamped taskId is never applied to
      // another task's event on a shared Project turn end. Main/legacy grouping is unchanged.
      // The transitional p_default fallback (no enqueueForProject callback) keeps main's old per-turn batch key.
      const split = effective.recipient === FACT_RECIPIENT.project
        && !(effective.projectId === PROJECT.defaultId && typeof enqueueForProject !== 'function')
      const stamp = split ? [SCHEDULE.group.project, effective.projectId ?? '', effective.taskIds?.[0] ?? ''].join(SCHEDULE.group.separator) : ''
      const id = (effective.turn ?? effective.noticeId) + stamp
      if (!groups.has(id)) groups.set(id, [])
      groups.get(id).push(effective)
    }
    for (const group of groups.values()) void send(group)
    if (stale.length > 0 && store.canWrite()) void store.change((current) => {
      const facts = { ...current.facts }
      let removed = false
      for (const id of stale) {
        const fact = facts[id]
        if (!fact) continue
        const task = current.tasks.find((item) => item.id === fact.taskIds?.[0])
        if (fact.retiredArmId !== undefined ? !retiredNoticeCurrent(current, fact) : task !== undefined && task.project_id !== fact.projectId) {
          delete facts[id]
          removed = true
        }
      }
      return removed ? { doc: { ...current, facts } } : {}
    }).catch(warn)
  }
  return { publish, close() { closed = true; clearTimer(timer) } }
}

/**
 * Bind after importBoardFacts. H calls evaluate() on bootstrap, hook/hold or worker changes,
 * and evaluate(fact) for each manager end and (B05) each task Session's own turn end, whose fact names
 * its `taskId` (core's `boardQueue.onTaskTurnEnd`). It waits for the board write only. O registers
 * wakeSource before dispatch and uses changed(view) to recheck, discarding obsolete (not held)
 * pending records. No manager lifecycle, idle or delivery operation belongs to this binding.
 */
export function createBoardFacts({ store, manager, enqueueForTask, enqueueForProject, taskRecovery, stateOf, held = () => new Set(), now, newId: issue = newId, language = UNSET_LANGUAGE,
  changed = () => {}, warn = () => {}, setTimer = setTimeout, clearTimer = clearTimeout }) {
  let closed = false
  let view
  const seen = new Set()
  /** Each Project's last turn end not yet applied to its record (`projectTurnEnded`), by Project id. */
  const turnEnds = new Map()
  function holds(doc) {
    const ids = new Set([...held(doc), ...(claimOf(doc)?.tasks ?? [])])
    for (const closing of closingJournals(doc)) ids.add(closing.taskId)
    return ids
  }
  // Only recover admissions inherited from the previous binding, never a live turn.
  const restart = new Map(Object.entries(store.read().wakes).map(([id, wake]) => [id, wake.admission]))
  // The lanes whose owner's Stop is being written, counted (two Stops may be in flight): main's (FACT.mainLane) pauses
  // the board, a task Session's (B05) only its own lane. A failed write keeps its fence (as before): fail safe.
  const stopWrites = new Map()
  const fenced = (lane) => stopWrites.has(lane)
  function fence(lane, delta) {
    const count = (stopWrites.get(lane) ?? 0) + delta
    if (count > 0) stopWrites.set(lane, count)
    else stopWrites.delete(lane)
  }
  const options = { stateOf, newId: issue, held: holds, restart, stopping: fenced, taskRecovery, warn, now, language }
  const available = () => !closed && !fenced(FACT.mainLane) && store.canWrite()
  const publications = publisher({ store, manager, enqueueForTask, enqueueForProject, warn, setTimer, clearTimer })
  const wakeSource = Object.freeze({
    origin: WAKE_ORIGIN.board,
    isCurrent: (record) => view?.isCurrent(record) ?? false,
    isObsolete: (record) => view?.isObsolete(record) ?? false,
    present: (record, siblings) => view.present(record, now(), siblings),
    settle: (record, outcome, failed) => store.change((doc) => {
      if (closed) throw refusal(CODE.unavailable)
      return settleFact(doc, record, outcome, now(), failed)
    }),
  })
  function refresh(doc) {
    if (closed) return
    view = projection(doc, options, available)
    queueMicrotask(() => {
      if (closed) return
      publications.publish(store.read())
      try { changed(wakeSource) } catch (error) { warn(error) }
    })
  }
  const unbind = store.bindFacts((doc) => derive(doc, options))
  const unwatch = store.onChange(refresh)
  refresh(store.read())

  async function evaluate(fact) {
    if (closed) return
    const end = fact && FACT.end(fact)
    if (end && seen.has(end)) return
    if (end) seen.add(end)
    // Fence handoff synchronously, even if the Stop write has to wait behind another commit. A task's Stop fences and
    // latches that task's own lane only; main's pauses the whole board. A Project session's Stop has no board latch
    // (design adds no Project Stop rule), so it neither pauses the board nor writes a task latch.
    const stopping = fact?.outcome === TURN_OUTCOME.stopped
    const taskId = fact?.taskId
    const projectId = fact?.projectId
    const projectStop = stopping && taskId === undefined && projectId !== undefined
    const lane = taskId === undefined && projectId === undefined ? FACT.mainLane : fact.sessionId
    if (stopping && !projectStop) fence(lane, 1)
    // FIX-WAKELOOP: when this evaluation's derive began (it reads the clock no earlier), for the scheduler's backoff timer
    // (stall.js nextDue); undefined when nothing was derived (closed, a repeated end, a Stop).
    let derivedAt
    const { before, after } = await store.change((doc) => {
      if (closed) return {}
      if (stopping) {
        // A Project being deleted takes no write.
        if (projectStop) return { doc: claimOf(doc)?.projects.has(projectId) ? withConsumedTurn(doc, fact) : projectTurnEnded(withConsumedTurn(doc, fact), fact) }
        return { doc: withConsumedTurn(taskId === undefined ? { ...doc, paused: { reason: PAUSE_REASON.ownerStop, at: now() } } : taskStopped(doc, fact, now(), issue), fact) }
      }
      const repeat = !doc.paused && fact?.outcome === TURN_OUTCOME.completed && (taskId === undefined || !isAtRest(doc, taskId))
      derivedAt = now()
      const derived = derive(doc, options, repeat ? { key: end, sessionId: fact.sessionId, taskId, projectId } : undefined)
      // A turn end that is not judged (failed, cut, or while paused) consumes its lane's admissions (FIX-WAKELOOP).
      const consumedDoc = end && !repeat ? withConsumedTurn(derived, fact) : derived
      // A Project being deleted takes no write: its end is kept and applied once the deletion is over, if the Project still stands.
      const claimed = claimOf(doc)?.projects
      // A completed one is not displaced by a later error: that first turn did complete.
      if (projectId !== undefined && end && turnEnds.get(projectId)?.outcome !== TURN_OUTCOME.completed) turnEnds.set(projectId, fact)
      const ended = [...turnEnds].filter(([id]) => !claimed?.has(id)).reduce((next, [id, last]) => { turnEnds.delete(id); return projectTurnEnded(next, last) }, consumedDoc)
      // A completed turn of the Session itself means it leads the task again: the card shows no failure and a later move tells none.
      if (taskId !== undefined && fact.outcome === TURN_OUTCOME.completed && ended.wakes[taskId]?.failed) return { doc: turnCompleted(ended, taskId) }
      return { doc: taskId !== undefined && fact.outcome === TURN_OUTCOME.interrupted ? taskFailed(ended, fact, end, now()) : ended }
    })
    if (stopping && !projectStop) fence(lane, -1)
    // A changed hold or worker observation need not have changed the document.
    if (after === before) refresh(store.read())
    return derivedAt
  }
  function dispose() {
    closed = true
    unwatch()
    unbind()
    publications.close()
  }
  return Object.freeze({ evaluate, wakeSource, dispose, stopping: fenced })
}
