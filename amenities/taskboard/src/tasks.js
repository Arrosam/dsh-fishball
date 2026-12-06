/**
 * The board document's bookkeeping beside the task rules (contract §2–§3.1, §6): attachments
 * (bindings) and the managed session identity they name, per-task activity, the host-forced statuses
 * (blocked while a session waits, in_progress while one runs). Pure: every function takes the document
 * and returns the next one (the same object when nothing changed); the caller passes the clock, ids
 * and the observed session states (`stateOf(binding)`).
 */
import { ID, LIMITS } from './constants/persistence.js'
import { ACTIVITY, TEXT } from './constants/presentation.js'
import { BLOCKED_REASON, CLOSED_STATUSES, STATUS } from './constants/statuses.js'
import { CODE } from './constants/transitions.js'
import { forcedBlocked, forcedInProgress, waitEnded } from './rules.js'
import { refusal, revisedTask } from './input.js'
import { recordWatchEvents, WATCH_STATE } from './watches.js'
import { claimStep, procedureChange, stepReviews, supersededReviews, unstaffed, withoutStepReviews } from './procedures.js'

export const isActive = (binding) => binding.endedAt === null
export const activeBindings = (doc, taskId) => doc.bindings.filter((binding) => isActive(binding) && (taskId === undefined || binding.taskId === taskId))
/** The one identity of a managed session: (targetId, endpointEpoch, remote root sessionId). */
export const sessionKey = ({ targetId, endpointEpoch, sessionId }) => JSON.stringify([targetId, endpointEpoch, sessionId])
const sameSession = (a, b) => sessionKey(a) === sessionKey(b)
/** Whether any of `sessions` is in `state`. */
export const anyIn = (sessions, state) => sessions.some((session) => session.state === state)

/** The host's zone when the owner's page has not told one yet (the proposal: the owner's local zone). */
export const zoneOf = (doc) => doc.timeZone ?? Intl.DateTimeFormat().resolvedOptions().timeZone

/** The task's active attached sessions with their observed state, as the rules and the view take them. */
export function sessionsOf(doc, taskId, stateOf) {
  return activeBindings(doc, taskId).map((binding) => ({
    bindingId: binding.bindingId, targetId: binding.targetId, endpointEpoch: binding.endpointEpoch, sessionId: binding.sessionId,
    title: binding.title, state: stateOf(binding), stepId: binding.stepId ?? null,
    ...(binding.lastReport ? { lastReport: binding.lastReport } : {}),
  }))
}

/** One activity line for a task, newest first, bounded (LIMITS.activity). Not board content: no revision. */
export function withActivity(doc, taskId, kind, text, at) {
  const list = [{ at, kind, text }, ...(doc.activity[taskId] ?? [])].slice(0, LIMITS.activity)
  return { ...doc, activity: { ...doc.activity, [taskId]: list } }
}

/**
 * A wake's activity line. It replaces the newest line when that is a wake too (the owner,
 * 2026-12-05): a condition that keeps waking Fishball keeps one line, the latest, instead of pushing
 * the owner's and Fishball's own lines out of the bounded list.
 */
export function withWakeActivity(doc, taskId, noticeId, at) {
  const list = doc.activity[taskId] ?? []
  const kept = list[0]?.kind === ACTIVITY.wake ? { ...doc, activity: { ...doc.activity, [taskId]: list.slice(1) } } : doc
  return withActivity(kept, taskId, ACTIVITY.wake, noticeId, at)
}

/**
 * Commit task changes with their bookkeeping: a status change is applied as it is (no change waits
 * for a confirmation), clears the task's earlier block reason (unless `blockedReason` names the one
 * this change sets, or the changed task carries a new reason of its own, as the host's waiting block
 * does) and is logged. `next` is the full new task list.
 */
export function withTasks(doc, next, { at, blockedReason }) {
  if (next === doc.tasks) return doc
  const before = new Map(doc.tasks.map((task) => [task.id, task]))
  let result = doc
  const tasks = next.map((task) => {
    const old = before.get(task.id)
    if (old === undefined || old.status === task.status) return task
    result = withActivity(result, task.id, ACTIVITY.status, old.status + TEXT.arrow + task.status, at)
    // Block metadata describes a single blocked state, not the task that used to be blocked.
    const { block, review, watch, blockedReason: previousReason, ...rest } = task
    if (old.review && task.status !== STATUS.awaitingReview) {
      result = withActivity(result, task.id, ACTIVITY.review, TEXT.reviewClosed(old.review.id), at)
    }
    const reason = blockedReason ?? (previousReason !== old.blockedReason ? previousReason : undefined)
    return {
      ...rest,
      ...(rest.procedure && CLOSED_STATUSES.includes(task.status) ? { procedure: withoutStepReviews(rest.procedure) } : {}),
      ...(task.status === STATUS.blocked && block ? { block } : {}),
      ...(task.status === STATUS.awaitingReview && review ? { review } : {}),
      ...(watch && (task.status === STATUS.watching || (task.status === STATUS.inProgress && watch.state === WATCH_STATE.fired)) ? { watch } : {}),
      ...(reason !== undefined ? { blockedReason: reason } : {}),
    }
  })
  return recordWatchEvents({ ...result, tasks }, before, at)
}

/** The document with `task` (the object from `doc.tasks`) replaced by `next`. */
export const withTask = (doc, task, next) => ({ ...doc, tasks: doc.tasks.with(doc.tasks.indexOf(task), next) })
/** The document with `notice` reserved in its outbox. */
export const withNotice = (doc, notice) => ({ ...doc, outbox: [...doc.outbox, notice] })

/** A task change (`{status?, blockedReason?, ...}`) applied and logged like any other; `task` must be the object from `doc.tasks`. */
export const withChange = (doc, task, change, at) => withTasks(doc, withTask(doc, task, revisedTask(task, change, at)).tasks, { at, blockedReason: change.blockedReason })
export const withStatus = (doc, task, status, at) => withChange(doc, task, { status }, at)

/** Keep the closed-binding history bounded (oldest closed first out); active ones are never dropped. */
function pruned(bindings) {
  const closed = bindings.filter((binding) => !isActive(binding))
  if (closed.length <= LIMITS.closedBindings) return bindings
  const drop = new Set(closed.slice(0, closed.length - LIMITS.closedBindings))
  return bindings.filter((binding) => !drop.has(binding))
}

/**
 * The procedure's hold applied in the same commit as a step or binding change (rule 0b): the gate
 * between steps, a step review, or its end. Unrelated tasks and statuses are left alone.
 */
export function settleProcedure(doc, taskId, at) {
  const task = doc.tasks.find((item) => item.id === taskId)
  const change = task && procedureChange(task, activeBindings(doc, taskId))
  return change ? withChange(doc, task, change, at) : doc
}

/**
 * A verified attach (contract §3.1 rule 3): the binding, and a todo task moved to in_progress in the
 * same commit; a procedure task's binding names its open step (procedures.js claimStep) and lifts the
 * step gate in that commit too. This runs inside the writer: a competing claim sees the first
 * committed binding. An already-active pair answers the existing binding.
 * @returns {{doc, binding, from, to, unstaffed}}
 */
export function attach(doc, { taskId, targetId, endpointEpoch, sessionId, title, stepId }, { at, newId, closing }) {
  const index = doc.tasks.findIndex((task) => task.id === taskId)
  const task = doc.tasks[index]
  // A fresh attach on a task moved back to todo reaffirms an existing pair: no duplicate binding,
  // one transition (proposal taskboard_attach). In any other status an active pair is a no-op.
  // A verified worker key has at most one live binding on the whole board, across Projects.
  const matching = activeBindings(doc).find((binding) => sameSession(binding, { targetId, endpointEpoch, sessionId }))
  const existing = matching?.taskId === taskId ? matching : undefined
  if (existing && (closing || task.status !== STATUS.todo)) return { doc, binding: existing, from: task.status, to: task.status, unstaffed: unstaffed(task.procedure, activeBindings(doc, taskId)) }
  if ((matching && !existing) || closing) throw refusal(CODE.sessionAlreadyBound, 'sessionId')
  const binding = existing ?? {
    bindingId: newId(ID.binding), taskId, targetId, endpointEpoch, sessionId, title,
    stepId: claimStep(task.procedure, activeBindings(doc, taskId), stepId), attachedAt: at, endedAt: null, endReason: null,
  }
  const bindings = existing ? doc.bindings : pruned([...doc.bindings, binding])
  // The ever-attached fact outlives the bounded binding history (pruned) that would otherwise be the
  // only record of it, so a once-staffed task can never take a new procedure (board.js). Bookkeeping,
  // not an edit: it raises no version (an attach to a non-todo task records the binding only).
  const marked = task.everAttached ? task : { ...task, everAttached: true }
  const tasks = marked === task ? doc.tasks : doc.tasks.with(index, marked)
  let next = withActivity(bindings === doc.bindings && tasks === doc.tasks ? doc : { ...doc, bindings, tasks }, taskId, ACTIVITY.attach, sessionId, at)
  if (task.status === STATUS.todo) next = withStatus(next, marked, STATUS.inProgress, at)
  next = settleProcedure(next, taskId, at)
  return { doc: next, binding, from: task.status, to: next.tasks[index].status, unstaffed: unstaffed(next.tasks[index].procedure, activeBindings(next, taskId)) }
}

/** Close the active bindings `match` selects, with `reason`; closing never touches a status. */
export function closeBindings(doc, match, reason, at) {
  const closing = doc.bindings.filter((binding) => isActive(binding) && match(binding))
  if (closing.length === 0) return doc
  let next = { ...doc, bindings: pruned(doc.bindings.map((binding) => closing.includes(binding) ? { ...binding, endedAt: at, endReason: reason } : binding)) }
  for (const binding of closing) next = withActivity(next, binding.taskId, ACTIVITY.detach, TEXT.because(binding.sessionId, reason), at)
  return next
}

/**
 * The status and reason the host forces from observed session state, then the procedure's own hold
 * (rule 0b) on the status that results: a wait is evaluated first and is never overridden.
 */
function hostChange(task, sessions) {
  if (forcedBlocked(task, sessions)) return { status: STATUS.blocked, blockedReason: BLOCKED_REASON.waitingForOwner }
  const base = waitEnded(task, sessions) || forcedInProgress(task, sessions) ? { status: STATUS.inProgress } : undefined
  const held = procedureChange(task, sessions, base?.status)
  const change = held ?? base
  return change && (change.status !== task.status || change.blockedReason !== task.blockedReason) ? change : undefined
}

/**
 * The host-derived statuses (rules.js): a task with a waiting attached session becomes blocked with
 * reason waiting_for_owner (from any open status, an existing block included); a task blocked for waiting
 * whose sessions no longer wait (and none is unknown) returns to in_progress; otherwise a task with a
 * running attached session becomes in_progress (rule 1). Unknown states move nothing; done and
 * dropped tasks are never moved. A repeated
 * evaluation of the same states changes nothing more. `held` tasks (being closed) are not moved.
 * @returns {{doc, moved: string[]}}
 */
export function forceHostStatuses(doc, stateOf, { at, held = new Set() }) {
  const moved = []
  /** [taskId, reviewId] of each step review a working session superseded, logged as a task review's close is. */
  const closedReviews = []
  const tasks = doc.tasks.map((original) => {
    if (held.has(original.id)) return original
    const sessions = sessionsOf(doc, original.id, stateOf)
    const procedure = original.procedure && supersededReviews(original.procedure, sessions)
    const task = procedure === original.procedure ? original : revisedTask(original, { procedure }, at)
    const kept = new Set(stepReviews(task).map((step) => step.id))
    for (const step of stepReviews(original)) if (!kept.has(step.id)) closedReviews.push([original.id, step.review_record.id])
    const change = hostChange(task, sessions)
    if (change === undefined && task === original) return original
    moved.push(task.id)
    if (change === undefined) return task
    // Trusted session state supersedes an authored block, even for blocked → blocked (native wait).
    // Removing its identity also fences stale feedback replies under the same writer.
    const { block: _superseded, ...next } = revisedTask(task, change, at)
    return next
  })
  if (moved.length === 0) return { doc, moved }
  const next = withTasks(doc, tasks, { at })
  return { doc: closedReviews.reduce((current, [taskId, id]) => withActivity(current, taskId, ACTIVITY.review, TEXT.reviewClosed(id), at), next), moved }
}
