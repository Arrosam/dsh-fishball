/**
 * The board document's bookkeeping (contract §2–§3.1, §6): attachments (bindings), per-task activity
 * and the host-forced statuses. Pure: each takes the document and returns the next one (the same object
 * when nothing changed); the caller passes the clock, ids and observed session states (`stateOf`).
 */
import { isDeepStrictEqual } from 'node:util'
import { ID, LIMITS } from './constants/persistence.js'
import { ACTIVITY, TEXT } from './constants/presentation.js'
import { EXCHANGE_STATE } from './constants/exchanges.js'
import { FACT_RECIPIENT } from './constants/scheduling.js'
import { BLOCKED_REASON, CLOSED_STATUSES, DERIVED_ORDER, isWatching, STATUS } from './constants/statuses.js'
import { CODE } from './constants/transitions.js'
import { forcedBlocked, forcedInProgress, waitEnded } from './rules.js'
import { nonblank, refusal, revisedTask } from './input.js'
import { closedWatch, isPromptWatch } from './watch/classification.js'
import { firedWatch, recordWatchEvents } from './watches.js'
import { advanced, changedStep, claimStep, currentSteps, isComplete, isUnopened, opened, resetSteps, runOf, stepReviews, unendedSteps, withStep } from './procedures.js'

/** L09: every whole-task close journal still holding unfinished work: the current slot and displaced ones. */
export const closingJournals = (doc) => [
  ...(doc.closing ? [doc.closing] : []),
  ...(Array.isArray(doc.closings) ? doc.closings : []),
]
export const isActive = (binding) => binding.endedAt === null
export const activeBindings = (doc, taskId) => doc.bindings.filter((binding) => isActive(binding) && (taskId === undefined || binding.taskId === taskId))
export const sessionKey = ({ targetId, endpointEpoch, sessionId }) => JSON.stringify([targetId, endpointEpoch, sessionId])
export const anyIn = (sessions, state) => sessions.some((session) => session.state === state)
/**
 * Whether a task has its own task Session (its committed `taskSessionId`, service.js bindTaskSession): the one rule by
 * which its work returns (W03) and the owner's send-back (L02) go to that Session instead of main. A bound pair never
 * changes, so the answer for a task only ever turns from false to true.
 */
export const hasTaskSession = (task) => nonblank(task?.taskSessionId)
/**
 * The owning Project manager's address for `task` (PS1): a Project-lane fact carrying its Project id. Core resolves
 * `p_default` to main as the root Project session at call time and stamps each record `{projectId, taskId}`; the
 * fact never stores main's session id. Manager-level facts (final approval completion, step-approval information,
 * a move destination notice) always use this address, even when the task has its own Session.
 */
export const managerAddress = (task) => ({ recipient: FACT_RECIPIENT.project, projectId: task.project_id })
/**
 * A task-owned board fact's address (FACT_RECIPIENT), spread into the fact: `{recipient: task}` once it has its own
 * Session (hasTaskSession), else the owning Project manager's address. The one rule for the owner's send-back (L02),
 * reopen instruction and the board's derived follow-ups (B04, board-context.js derive). A task-session-owned fact
 * keeps its task lane across a Project move; a manager-addressed one follows the destination manager.
 */
export const factAddress = (task) => (hasTaskSession(task) ? { recipient: FACT_RECIPIENT.task } : managerAddress(task))

/**
 * A task working through its procedure's steps (the owner, m06870): an open task with an opened, incomplete procedure.
 * A work task's status follows them (rules.js followsSteps); an unopened one is held and the task acts as a plain task,
 * except that its final review still waits for the last stage (rules.js waitsForSteps).
 */
export const runsProcedure = (task) => task.procedure !== undefined && !isComplete(task.procedure) && !isUnopened(task.procedure) && !CLOSED_STATUSES.includes(task.status)
/** What the status rules, hooks and wakes act on (m06860: a step is a task): a running procedure's unfinished steps, else the task. */
export const unitsOf = (task) => (runsProcedure(task) ? unendedSteps(task.procedure) : [task])
export const unitOf = (task, unitId) => (unitId === undefined || unitId === task.id ? task : unitsOf(task).find((step) => step.id === unitId))
/** A unit's own sessions: a step's, else every session of its task. */
export const unitSessions = (task, unit, sessions) => (unit === task ? sessions : sessions.filter((session) => session.stepId === unit.id))
/** `task` with `changes` applied to its `unit` (itself, or one of its steps); `moved`: a status change, which leaves the step's payloads (procedures.js changedStep). */
export const revisedUnit = (task, unit, changes, at, moved = false) => (unit === task ? revisedTask(task, changes, at)
  : revisedTask(task, { procedure: withStep(task.procedure, unit.id, (step) => (moved ? changedStep(step, changes) : { ...step, ...changes })) }, at))

/** The host's zone when the owner's page has not told one yet (the proposal: the owner's local zone). */
export const zoneOf = (doc) => doc.timeZone ?? Intl.DateTimeFormat().resolvedOptions().timeZone
export function sessionsOf(doc, taskId, stateOf) {
  return activeBindings(doc, taskId).map((binding) => ({
    bindingId: binding.bindingId, targetId: binding.targetId, endpointEpoch: binding.endpointEpoch, sessionId: binding.sessionId,
    title: binding.title, state: stateOf(binding), stepId: binding.stepId ?? null,
    ...(binding.lastReport ? { lastReport: binding.lastReport } : {}),
  }))
}
/**
 * The work sessions of `task` its wakes and host-forced statuses are decided by (split task B05): sessionsOf without the
 * task's own task Session, which directs the work and is never its own worker, so its turns never count as the task
 * being attended, running, waiting or unknown. A binding is a target's session, so this only guards a target that
 * lists the task Session itself; the manual-move rules and the card's session list still show every binding.
 */
export const workersOf = (doc, task, stateOf) => sessionsOf(doc, task.id, stateOf).filter((session) => session.sessionId !== task.taskSessionId)

export function withActivity(doc, taskId, kind, text, at) {
  const list = [{ at, kind, text }, ...(doc.activity[taskId] ?? [])].slice(0, LIMITS.activity)
  return { ...doc, activity: { ...doc.activity, [taskId]: list } }
}

/** A wake's activity line replaces a newest wake line (the owner, 2026-12-05): repeated wakes never push other lines out. */
export function withWakeActivity(doc, taskId, noticeId, at) {
  const list = doc.activity[taskId] ?? []
  const kept = list[0]?.kind === ACTIVITY.wake ? { ...doc, activity: { ...doc.activity, [taskId]: list.slice(1) } } : doc
  return withActivity(kept, taskId, ACTIVITY.wake, noticeId, at)
}

/**
 * Commit the full new task list `next` with its bookkeeping: a status change is logged, stamps `statusAt` and clears the
 * task's earlier block reason (unless `blockedReason` names the one it sets, or the task carries a new
 * reason of its own) and the payloads of the status it left.
 */
export function withTasks(doc, next, { at, blockedReason }) {
  if (next === doc.tasks) return doc
  const before = new Map(doc.tasks.map((task) => [task.id, task]))
  let result = doc
  const tasks = next.map((task) => {
    const old = before.get(task.id)
    if (old === undefined || old.status === task.status) return task
    result = withActivity(result, task.id, ACTIVITY.status, old.status + TEXT.arrow + task.status, at)
    // A v4 migration's stamp lasts until the task's first status change (design §6).
    const { block, review, watch, blockedReason: previousReason, migratedFrom: _migrated, ...rest } = task
    if (old.review && task.status !== STATUS.awaitingReview) {
      result = withActivity(result, task.id, ACTIVITY.review, TEXT.reviewClosed(old.review.id), at)
    }
    const reason = blockedReason ?? (previousReason !== old.blockedReason ? previousReason : undefined)
    return {
      // When the task entered its status, for a wake's "<status> for <age>"; bookkeeping, not shown (view.js).
      ...rest, statusAt: at,
      ...(rest.procedure && CLOSED_STATUSES.includes(task.status) ? { procedure: resetSteps(rest.procedure) } : {}),
      // A closed task's open request to its manager is withdrawn: a reopened round starts without it (exchanges.js).
      ...(rest.exchanges && CLOSED_STATUSES.includes(task.status) ? { exchanges: rest.exchanges.map((item) => (item.state === EXCHANGE_STATE.open ? { ...item, state: EXCHANGE_STATE.withdrawn } : item)) } : {}),
      ...(task.status === STATUS.blocked && block ? { block } : {}),
      ...(task.status === STATUS.awaitingReview && review ? { review } : {}),
      // A task keeps its watch in every status (its card shows what it watches), but a closed one's no longer runs.
      ...(isPromptWatch(task) && CLOSED_STATUSES.includes(task.status) ? { watch: closedWatch(watch) } : watch ? { watch } : {}),
      ...(reason !== undefined ? { blockedReason: reason } : {}),
    }
  })
  return recordWatchEvents({ ...result, tasks }, before, at)
}

export const withTask = (doc, task, next) => ({ ...doc, tasks: doc.tasks.with(doc.tasks.indexOf(task), next) })
/** `doc` with `changes` on one manager ↔ Task exchange entry (exchanges.js). Conversation bookkeeping: it raises no task version. */
export function withExchange(doc, taskId, exchangeId, changes) {
  const task = doc.tasks.find((item) => item.id === taskId)
  if (!task?.exchanges?.some((item) => item.id === exchangeId)) return doc
  return withTask(doc, task, { ...task, exchanges: task.exchanges.map((item) => (item.id === exchangeId ? { ...item, ...changes } : item)) })
}
/** `doc` with `taskId`'s own wake record (`doc.wakes[taskId]`) changed by `change(record)`; an emptied record is removed. */
export function withTaskWake(doc, taskId, change) {
  const { [taskId]: record, ...others } = doc.wakes
  const next = change({ ...record })
  return { ...doc, wakes: Object.keys(next).length ? { ...others, [taskId]: next } : others }
}
/** `taskId`'s task when the board binds it to its own Session `sessionId`, else undefined. */
export const boundTask = (doc, taskId, sessionId) => doc.tasks.find((task) => task.id === taskId && hasTaskSession(task) && task.taskSessionId === sessionId)
/**
 * A one-off board fact is part of the action's own write, not something inferred later from
 * activity. Its noticeId identifies the occurrence until durable publication. The instruction
 * and current approval have a longer domain lifetime (follow-ups and approval validity).
 */
export function withNotice(doc, notice) {
  // `ownerWords`: an instruction's own words from the owner (FIX-WAKELOOP), kept only on its wake record (rememberNotice)
  // for the wake-loop guard's owner card, never in the fact core is handed.
  const { ownerWords: _words, ...fact } = notice
  // Only the pre-cutover writer sees the old format, never a board bound to the queue.
  if (!doc.facts) return { ...doc, outbox: [...doc.outbox, fact] }
  const prior = doc.facts[fact.noticeId]
  if (prior) {
    if (!isDeepStrictEqual(prior, fact)) throw refusal(CODE.unavailable)
    return doc
  }
  return { ...rememberNotice(doc, notice), facts: { ...doc.facts, [fact.noticeId]: fact } }
}

/** Action identity also seeds the eligibility edge so the same transition isn't nudged twice. */
export function rememberNotice(doc, { noticeId, taskIds, stepId, instruction, text, repeatText, ownerWords, closed, watchId, additionId, exchangeId, entry, wake, recipient, projectId }) {
  // Input delivered to the Task that will itself resume it: a requirement addition, or its manager's words (exchanges.js).
  const input = additionId !== undefined || (exchangeId !== undefined && recipient === FACT_RECIPIENT.task)
  if (!wake || !(instruction || closed || watchId || input || entry)) return doc
  const wakes = { ...doc.wakes }
  for (const taskId of taskIds) {
    const id = stepId ?? taskId
    // A standing owner instruction (L02) stays live only while wake.latest still names its fact; an
    // addition notice must not displace it, or the owner's send-back/reopen feedback would become obsolete
    // before admission. The addition fact is still queued independently by the board's source view.
    if (input && wakes[id]?.owner !== undefined) continue
    const change = closed ? { approval: noticeId } : {
      edge: noticeId, ...(!watchId && { pendingKey: noticeId, latest: noticeId }),
      // A watch fire's recipient stands on its edge (A04): main's follow-ups and recovery leave a task-addressed
      // fire alone, and only the task Session's own turn ends follow it up (board-context.js derive).
      // A requirement addition (L10) is the same task-addressed edge until admitted, so an auto-return to
      // in_progress does not also derive a generic follow-up; its pendingKey keeps the original turn's end from
      // adding one before the addition is handed over.
      ...((watchId || input) && recipient !== undefined ? { recipient, ...(projectId === undefined ? {} : { projectId }) } : {}),
      // The instruction's recipient stands with it (L02): main's follow-ups leave a task's own instruction alone.
      ...(instruction ? { owner: { noticeId, text: repeatText ?? text, ...(ownerWords === undefined ? {} : { words: ownerWords }), ...(recipient === undefined ? {} : { recipient }), ...(projectId === undefined ? {} : { projectId }) } } : {}),
    }
    wakes[id] = { ...wakes[id], ...change }
  }
  return { ...doc, wakes }
}

/** A task change (`{status?, blockedReason?, ...}`) applied and logged like any other; `task` must be the object from `doc.tasks`. */
export const withChange = (doc, task, change, at) => withTasks(doc, withTask(doc, task, revisedTask(task, change, at)).tasks, { at, blockedReason: change.blockedReason })
export const withStatus = (doc, task, status, at) => withChange(doc, task, { status }, at)
function pruned(bindings) {
  const closed = bindings.filter((binding) => !isActive(binding))
  if (closed.length <= LIMITS.closedBindings) return bindings
  const drop = new Set(closed.slice(0, closed.length - LIMITS.closedBindings))
  return bindings.filter((binding) => !drop.has(binding))
}

/**
 * A procedure task by its steps (m06870): the next stage once all ended (repairs a crash too), the derived status,
 * in_progress at the end. An unopened procedure changes nothing; a watching task's status never follows its steps.
 */
function procedureChange(task) {
  if (!task.procedure || CLOSED_STATUSES.includes(task.status) || isUnopened(task.procedure)) return undefined
  const procedure = advanced(task.procedure)
  const moved = procedure === task.procedure ? {} : { procedure }
  if (isWatching(task)) return moved.procedure && moved
  if (isComplete(procedure)) return moved.procedure && { ...moved, status: STATUS.inProgress }
  const steps = currentSteps(procedure)
  const status = DERIVED_ORDER.find((item) => steps.some((step) => step.status === item))
  const blockedReason = steps.find((step) => step.status === STATUS.blocked)?.blockedReason
  return moved.procedure || status !== task.status || blockedReason !== task.blockedReason ? { ...moved, status, blockedReason } : undefined
}
/** The procedure's effect applied in the same commit as a step or binding change. */
export function settleProcedure(doc, taskId, at) {
  const task = doc.tasks.find((item) => item.id === taskId)
  const change = task && procedureChange(task)
  return change ? withChange(doc, task, change, at) : doc
}

/**
 * A verified attach (contract §3.1), inside the writer: the binding and a procedure step claimed in the same
 * commit (an unopened procedure's first stage opens for it). Attaching never starts a task by itself (v4 removed
 * rule 3): a running session does (rule 1). An already-active pair answers the existing binding. @returns {{doc, binding, from, to}}
 */
export function attach(doc, { taskId, targetId, endpointEpoch, sessionId, title, stepId }, { at, newId, closing }) {
  const index = doc.tasks.findIndex((task) => task.id === taskId)
  const task = doc.tasks[index]
  // A worker key has at most one live binding on the board; a fresh attach of the same pair is a no-op.
  const matching = activeBindings(doc).find((binding) => sessionKey(binding) === sessionKey({ targetId, endpointEpoch, sessionId }))
  const existing = matching?.taskId === taskId ? matching : undefined
  if (existing) return { doc, binding: existing, from: task.status, to: task.status }
  if (matching || closing) throw refusal(CODE.sessionAlreadyBound, 'sessionId')
  // An attach to a first-stage step of an unopened procedure opens that stage (Task Board v4 §3); a watching task's
  // reaction opens only when its watch fires, so before that its steps are not open (STEP_NOT_OPEN).
  const opens = task.procedure && stepId !== undefined && stepId !== null && (!isWatching(task) || firedWatch(task) !== undefined)
  const procedure = opens ? opened(task.procedure) : task.procedure
  const binding = {
    bindingId: newId(ID.binding), taskId, targetId, endpointEpoch, sessionId, title,
    stepId: claimStep(procedure, activeBindings(doc, taskId), stepId), attachedAt: at, endedAt: null, endReason: null,
  }
  const bindings = pruned([...doc.bindings, binding])
  // The ever-attached fact outlives the pruned binding history, so a once-staffed task never takes a
  // new procedure (board.js). Bookkeeping, not an edit: it raises no version.
  const marked = task.everAttached ? task : { ...task, everAttached: true }
  let next = withActivity({ ...doc, bindings, tasks: doc.tasks.with(index, marked) }, taskId, ACTIVITY.attach, sessionId, at)
  const current = next.tasks[index]
  if (binding.stepId !== null) {
    // A step keeps the sessions that worked on it in its history, and the run they staffed (a reopened run needs a session again).
    const staffed = withStep(procedure, binding.stepId, (step) => ({
      ...step, workers: step.workers?.includes(sessionId) ? step.workers : [...(step.workers ?? []), sessionId], staffedRun: runOf(step),
    }))
    next = withTask(next, current, revisedTask(current, { procedure: staffed }, at))
  }
  next = settleProcedure(next, taskId, at)
  return { doc: next, binding, from: task.status, to: next.tasks[index].status }
}

export function closeBindings(doc, match, reason, at) {
  const closing = doc.bindings.filter((binding) => isActive(binding) && match(binding))
  if (closing.length === 0) return doc
  let next = { ...doc, bindings: pruned(doc.bindings.map((binding) => closing.includes(binding) ? { ...binding, endedAt: at, endReason: reason } : binding)) }
  for (const binding of closing) next = withActivity(next, binding.taskId, ACTIVITY.detach, TEXT.because(binding.sessionId, reason), at)
  return next
}

/** The status the host forces on a unit (a task or a step) from its own sessions; a wait is never overridden. */
export function hostChange(unit, sessions) {
  if (forcedBlocked(unit, sessions)) return { status: STATUS.blocked, blockedReason: BLOCKED_REASON.waitingForOwner }
  return waitEnded(unit, sessions) || forcedInProgress(unit, sessions) ? { status: STATUS.inProgress } : undefined
}

/**
 * The host-derived statuses (rules.js) for every unit of every task but the `held` ones (being closed), then each
 * procedure's effect; a repeated evaluation of the same states changes nothing more. @returns {{doc, moved: string[]}}
 */
export function forceHostStatuses(doc, stateOf, { at, held = new Set() }) {
  const moved = []
  const closedReviews = []
  const tasks = doc.tasks.map((original) => {
    if (held.has(original.id)) return original
    // A task's own Session is not its worker (workersOf): its waiting on the owner never forces the task blocked.
    const sessions = workersOf(doc, original, stateOf)
    let task = original
    for (const unit of unitsOf(original)) {
      const change = hostChange(unit, unitSessions(original, unit, sessions))
      // Trusted session state supersedes an authored block, even blocked → blocked; dropping it fences stale feedback replies.
      // A waiting session never supersedes a pending owner question, though (rules.js forcedBlocked, split task C04).
      if (change) task = unit === original ? (({ block: _superseded, ...next }) => next)(revisedTask(task, change, at)) : revisedUnit(task, unitOf(task, unit.id), change, at, true)
    }
    const settled = procedureChange(task)
    if (settled) task = revisedTask(task, settled, at)
    if (task === original) return original
    // A step review a running session superseded (it left awaiting_review) is closed, as a task's is.
    const kept = new Set(stepReviews(task).map((step) => step.id))
    for (const step of stepReviews(original)) if (!kept.has(step.id)) closedReviews.push([original.id, step.review_record.id])
    moved.push(task.id)
    return task
  })
  if (moved.length === 0) return { doc, moved }
  const next = withTasks(doc, tasks, { at })
  return { doc: closedReviews.reduce((current, [taskId, id]) => withActivity(current, taskId, ACTIVITY.review, TEXT.reviewClosed(id), at), next), moved }
}
