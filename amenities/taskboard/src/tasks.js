/**
 * The board document's bookkeeping (contract §2–§3.1, §6): attachments (bindings), per-task activity
 * and the host-forced statuses. Pure: each takes the document and returns the next one (the same object
 * when nothing changed); the caller passes the clock, ids and observed session states (`stateOf`).
 */
import { ID, LIMITS } from './constants/persistence.js'
import { ACTIVITY, TEXT } from './constants/presentation.js'
import { SCHEDULE } from './constants/scheduling.js'
import { BLOCKED_REASON, CLOSED_STATUSES, DERIVED_ORDER, STATUS } from './constants/statuses.js'
import { CODE } from './constants/transitions.js'
import { forcedBlocked, forcedInProgress, waitEnded } from './rules.js'
import { refusal, revisedTask } from './input.js'
import { recordWatchEvents, WATCH_STATE } from './watches.js'
import { advanced, changedStep, claimStep, currentSteps, isComplete, isEnded, resetSteps, stepReviews, unstaffed, withStep } from './procedures.js'

export const isActive = (binding) => binding.endedAt === null
export const activeBindings = (doc, taskId) => doc.bindings.filter((binding) => isActive(binding) && (taskId === undefined || binding.taskId === taskId))
export const sessionKey = ({ targetId, endpointEpoch, sessionId }) => JSON.stringify([targetId, endpointEpoch, sessionId])
export const anyIn = (sessions, state) => sessions.some((session) => session.state === state)

/** A task whose status follows its procedure's steps (the owner, m06870): an open task with an incomplete procedure. */
export const runsProcedure = (task) => task.procedure !== undefined && !isComplete(task.procedure) && !CLOSED_STATUSES.includes(task.status)
/**
 * The task-like units the host's status rules, hooks and wakes act on, one code path for both (the owner,
 * m06860: a step is handled exactly like a task): a running procedure's unfinished current steps, else the task.
 */
export const unitsOf = (task) => (runsProcedure(task) ? currentSteps(task.procedure).filter((step) => !isEnded(step)) : [task])
export const unitOf = (task, unitId) => (unitId === undefined || unitId === task.id ? task : unitsOf(task).find((step) => step.id === unitId))
/** A unit's own sessions: a step's, else every session of its task. */
export const unitSessions = (task, unit, sessions) => (unit === task ? sessions : sessions.filter((session) => session.stepId === unit.id))
/** `task` with `changes` applied to its `unit` (itself, or one of its steps); `moved`: a status change, which leaves the step's payloads (procedures.js changedStep). */
export const revisedUnit = (task, unit, changes, at, moved = false) => (unit === task ? revisedTask(task, changes, at)
  : revisedTask(task, { procedure: withStep(task.procedure, unit.id, (step) => (moved ? changedStep(step, changes) : { ...step, ...changes })) }, at))
/** Attaching starts a todo unit, and a step the host blocked as unstaffed. */
const started = (unit) => unit.status === STATUS.todo || unit.blockedReason === BLOCKED_REASON.unstaffed

/** The host's zone when the owner's page has not told one yet (the proposal: the owner's local zone). */
export const zoneOf = (doc) => doc.timeZone ?? Intl.DateTimeFormat().resolvedOptions().timeZone
export function sessionsOf(doc, taskId, stateOf) {
  return activeBindings(doc, taskId).map((binding) => ({
    bindingId: binding.bindingId, targetId: binding.targetId, endpointEpoch: binding.endpointEpoch, sessionId: binding.sessionId,
    title: binding.title, state: stateOf(binding), stepId: binding.stepId ?? null,
    ...(binding.lastReport ? { lastReport: binding.lastReport } : {}),
  }))
}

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
 * Commit the full new task list `next` with its bookkeeping: a status change is logged and clears the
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
    const { block, review, watch, blockedReason: previousReason, ...rest } = task
    if (old.review && task.status !== STATUS.awaitingReview) {
      result = withActivity(result, task.id, ACTIVITY.review, TEXT.reviewClosed(old.review.id), at)
    }
    const reason = blockedReason ?? (previousReason !== old.blockedReason ? previousReason : undefined)
    return {
      ...rest,
      ...(rest.procedure && CLOSED_STATUSES.includes(task.status) ? { procedure: resetSteps(rest.procedure) } : {}),
      ...(task.status === STATUS.blocked && block ? { block } : {}),
      ...(task.status === STATUS.awaitingReview && review ? { review } : {}),
      ...(watch && (task.status === STATUS.watching || (task.status === STATUS.inProgress && watch.state === WATCH_STATE.fired)) ? { watch } : {}),
      ...(reason !== undefined ? { blockedReason: reason } : {}),
    }
  })
  return recordWatchEvents({ ...result, tasks }, before, at)
}

export const withTask = (doc, task, next) => ({ ...doc, tasks: doc.tasks.with(doc.tasks.indexOf(task), next) })
export const withNotice = (doc, notice) => ({ ...doc, outbox: [...doc.outbox, notice] })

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
 * What a procedure task's steps make of it (the owner, m06870): the next stage opened once all current steps
 * ended (also repairing a board stored in between), its status the highest of its current steps' while the
 * procedure runs, and in_progress once it completes, to file the final review.
 */
function procedureChange(task) {
  if (!task.procedure || CLOSED_STATUSES.includes(task.status)) return undefined
  const procedure = advanced(task.procedure)
  const moved = procedure === task.procedure ? {} : { procedure }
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
 * A verified attach (contract §3.1 rule 3), inside the writer: the binding, a todo task moved to
 * in_progress and a procedure step claimed in the same commit. An already-active pair answers the
 * existing binding. @returns {{doc, binding, from, to, unstaffed}}
 */
export function attach(doc, { taskId, targetId, endpointEpoch, sessionId, title, stepId }, { at, newId, closing }) {
  const index = doc.tasks.findIndex((task) => task.id === taskId)
  const task = doc.tasks[index]
  // A worker key has at most one live binding on the board. A fresh attach on a task moved back to
  // todo reaffirms an existing pair (one transition); in any other status it is a no-op.
  const matching = activeBindings(doc).find((binding) => sessionKey(binding) === sessionKey({ targetId, endpointEpoch, sessionId }))
  const existing = matching?.taskId === taskId ? matching : undefined
  if (existing && (closing || task.status !== STATUS.todo)) return { doc, binding: existing, from: task.status, to: task.status, unstaffed: unstaffed(task.procedure, activeBindings(doc, taskId)) }
  if ((matching && !existing) || closing) throw refusal(CODE.sessionAlreadyBound, 'sessionId')
  const binding = existing ?? {
    bindingId: newId(ID.binding), taskId, targetId, endpointEpoch, sessionId, title,
    stepId: claimStep(task.procedure, activeBindings(doc, taskId), stepId), attachedAt: at, endedAt: null, endReason: null,
  }
  const bindings = existing ? doc.bindings : pruned([...doc.bindings, binding])
  // The ever-attached fact outlives the pruned binding history, so a once-staffed task never takes a
  // new procedure (board.js). Bookkeeping, not an edit: it raises no version.
  const marked = task.everAttached ? task : { ...task, everAttached: true }
  const tasks = marked === task ? doc.tasks : doc.tasks.with(index, marked)
  let next = withActivity(bindings === doc.bindings && tasks === doc.tasks ? doc : { ...doc, bindings, tasks }, taskId, ACTIVITY.attach, sessionId, at)
  const current = next.tasks[index]
  const unit = unitOf(current, binding.stepId ?? undefined)
  // The step keeps the sessions that worked on it in its history.
  if (unit !== current) next = withTask(next, current, revisedUnit(current, unit, { ...(started(unit) ? changedStep(unit, { status: STATUS.inProgress }) : unit), workers: [...(unit.workers ?? []), sessionId] }, at, true))
  else if (started(current)) next = withStatus(next, current, STATUS.inProgress, at)
  next = settleProcedure(next, taskId, at)
  return { doc: next, binding, from: task.status, to: next.tasks[index].status, unstaffed: unstaffed(next.tasks[index].procedure, activeBindings(next, taskId)) }
}

export function closeBindings(doc, match, reason, at) {
  const closing = doc.bindings.filter((binding) => isActive(binding) && match(binding))
  if (closing.length === 0) return doc
  let next = { ...doc, bindings: pruned(doc.bindings.map((binding) => closing.includes(binding) ? { ...binding, endedAt: at, endReason: reason } : binding)) }
  for (const binding of closing) next = withActivity(next, binding.taskId, ACTIVITY.detach, TEXT.because(binding.sessionId, reason), at)
  return next
}

/** The status the host forces on a unit from its own sessions; a todo step still unstaffed after its wakes is blocked so the stall shows. */
function hostChange(unit, sessions, wake) {
  if (forcedBlocked(unit, sessions)) return { status: STATUS.blocked, blockedReason: BLOCKED_REASON.waitingForOwner }
  if (waitEnded(unit, sessions) || forcedInProgress(unit, sessions)) return { status: STATUS.inProgress }
  if (unit.status === STATUS.todo && sessions.length === 0 && (wake?.todoWakes ?? 0) >= SCHEDULE.stepTodoWakes) return { status: STATUS.blocked, blockedReason: BLOCKED_REASON.unstaffed }
  return undefined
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
    const sessions = sessionsOf(doc, original.id, stateOf)
    let task = original
    for (const unit of unitsOf(original)) {
      const change = hostChange(unit, unitSessions(original, unit, sessions), doc.wakes[unit.id])
      // Trusted session state supersedes an authored block, even blocked → blocked; dropping it fences stale feedback replies.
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
