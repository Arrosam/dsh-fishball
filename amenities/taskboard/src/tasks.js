/**
 * The board document's bookkeeping beside the task rules (contract §2–§3.1, §6): attachments,
 * reviews, per-task activity, the host-forced in_progress and routine expiry. Pure: every function
 * takes the document and returns the next one (the same object when nothing changed); the caller
 * passes the clock, ids and the observed session states (`stateOf(binding)`).
 */
import {
  ACTIVITY, BLOCKED_REASON, CLOSED_STATUSES, END_REASON, ID, LIMITS, REVIEW_BY, REVIEW_DECISION, SESSION_STATE, STATUS, TEXT,
} from './constants.js'
import { forcedInProgress } from './rules.js'
import { isExpired } from './routine.js'
import { revisedTask } from './board.js'

export const isActive = (binding) => binding.endedAt === null
export const activeBindings = (doc, taskId) => doc.bindings.filter((binding) => isActive(binding) && (taskId === undefined || binding.taskId === taskId))
/** The one identity of a managed session: (targetId, endpointEpoch, remote root sessionId). */
export const sessionKey = ({ targetId, endpointEpoch, sessionId }) => JSON.stringify([targetId, endpointEpoch, sessionId])
export const sameSession = (a, b) => sessionKey(a) === sessionKey(b)
/** Whether any of `sessions` is in `state`. */
export const anyIn = (sessions, state) => sessions.some((session) => session.state === state)
/** The host's zone when the owner's page has not told one yet (the proposal: the owner's local zone). */
export const zoneOf = (doc) => doc.timeZone ?? Intl.DateTimeFormat().resolvedOptions().timeZone

/**
 * The task's active attached sessions with their observed state, as the rules and the view take
 * them; `shared` when the same session also serves another task.
 */
export function sessionsOf(doc, taskId, stateOf) {
  const active = activeBindings(doc)
  return active.filter((binding) => binding.taskId === taskId).map((binding) => ({
    bindingId: binding.bindingId, targetId: binding.targetId, endpointEpoch: binding.endpointEpoch, sessionId: binding.sessionId,
    title: binding.title, state: stateOf(binding),
    shared: active.some((other) => other !== binding && sameSession(other, binding)),
    ...(binding.lastReport ? { lastReport: binding.lastReport } : {}),
  }))
}

/** One activity line for a task, newest first, bounded (LIMITS.activity). Not board content: no revision. */
export function withActivity(doc, taskId, kind, text, at) {
  const list = [{ at, kind, text }, ...(doc.activity[taskId] ?? [])].slice(0, LIMITS.activity)
  return { ...doc, activity: { ...doc.activity, [taskId]: list } }
}

const openReviewIndex = (reviews, taskId) => reviews.findIndex((review) => review.taskId === taskId && review.resolved === null)

/**
 * Commit task changes with their bookkeeping: entering awaiting_review files a review with a fresh
 * snapshot; leaving it resolves the open one (`decision`, default 'moved'); a status change clears a
 * routine-expiry reason (unless `blockedReason` names the one this change sets) and is logged.
 * `next` is the full new task list.
 */
export function withTasks(doc, next, { at, by = REVIEW_BY.fishball, decision = REVIEW_DECISION.moved, newId, blockedReason }) {
  if (next === doc.tasks) return doc
  const before = new Map(doc.tasks.map((task) => [task.id, task]))
  let reviews = doc.reviews
  let result = doc
  const tasks = next.map((task) => {
    const old = before.get(task.id)
    if (old === undefined || old.status === task.status) return task
    const index = openReviewIndex(reviews, task.id)
    if (index >= 0) reviews = reviews.with(index, { ...reviews[index], resolved: { decision, to: task.status, at } })
    if (task.status === STATUS.awaitingReview) {
      reviews = [...reviews, {
        reviewId: newId(ID.review), taskId: task.id, taskVersion: task.version,
        snapshot: { title: task.title, note: task.note, progress: task.progress }, by, at, resolved: null,
      }]
    }
    result = withActivity(result, task.id, ACTIVITY.status, old.status + TEXT.arrow + task.status, at)
    // The expiry reason describes that one blocked state; any later status replaces it.
    if (blockedReason !== undefined) return { ...task, blockedReason }
    if (task.blockedReason === undefined) return task
    const { blockedReason: _reason, ...rest } = task
    return rest
  })
  return { ...result, tasks, reviews }
}

/** Remove deleted tasks' attachments, routines, wake state and activity, and resolve their reviews. */
export function withoutTasks(doc, ids, at) {
  if (ids.length === 0) return doc
  const gone = new Set(ids)
  const drop = (map) => Object.fromEntries(Object.entries(map).filter(([id]) => !gone.has(id)))
  return {
    ...doc,
    bindings: doc.bindings.map((binding) => gone.has(binding.taskId) && isActive(binding) ? { ...binding, endedAt: at, endReason: END_REASON.deleted } : binding),
    reviews: doc.reviews.map((review) => gone.has(review.taskId) && review.resolved === null ? { ...review, resolved: { decision: REVIEW_DECISION.moved, to: null, at } } : review),
    routines: drop(doc.routines), wakes: drop(doc.wakes), activity: drop(doc.activity),
  }
}

/** Keep the closed-binding history bounded (oldest closed first out); active ones are never dropped. */
function pruned(bindings) {
  const closed = bindings.filter((binding) => !isActive(binding))
  if (closed.length <= LIMITS.closedBindings) return bindings
  const drop = new Set(closed.slice(0, closed.length - LIMITS.closedBindings))
  return bindings.filter((binding) => !drop.has(binding))
}

/**
 * A verified attach (contract §3.1 rule 3): the binding, and a todo task moved to in_progress in the
 * same commit. An already-active pair is a no-op that answers the existing binding.
 * @returns {{doc, binding, from, to}}
 */
export function attach(doc, { taskId, targetId, endpointEpoch, sessionId, title }, { at, newId }) {
  const index = doc.tasks.findIndex((task) => task.id === taskId)
  const task = doc.tasks[index]
  // A fresh attach on a task moved back to todo reaffirms an existing pair: no duplicate binding,
  // one transition (proposal taskboard_attach). In any other status an active pair is a no-op.
  const existing = activeBindings(doc, taskId).find((binding) => sameSession(binding, { targetId, endpointEpoch, sessionId }))
  if (existing && task.status !== STATUS.todo) return { doc, binding: existing, from: task.status, to: task.status }
  const binding = existing ?? { bindingId: newId(ID.binding), taskId, targetId, endpointEpoch, sessionId, title, attachedAt: at, endedAt: null, endReason: null }
  let next = withActivity(existing ? doc : { ...doc, bindings: pruned([...doc.bindings, binding]) }, taskId, ACTIVITY.attach, sessionId, at)
  if (task.status === STATUS.todo) next = withTasks(next, next.tasks.with(index, revisedTask(task, { status: STATUS.inProgress }, at)), { at, newId })
  return { doc: next, binding, from: task.status, to: next.tasks[index].status }
}

/** Close the active bindings `match` selects, with `reason`; closing never touches a status. */
export function closeBindings(doc, match, reason, at) {
  const closing = doc.bindings.filter((binding) => isActive(binding) && match(binding))
  if (closing.length === 0) return doc
  let next = { ...doc, bindings: pruned(doc.bindings.map((binding) => closing.includes(binding) ? { ...binding, endedAt: at, endReason: reason } : binding)) }
  for (const binding of closing) next = withActivity(next, binding.taskId, ACTIVITY.detach, TEXT.because(binding.sessionId, reason), at)
  // Losing a session is an edge for its task: its next eligibility is a fresh episode.
  return newEpisode(next, closing.map((binding) => binding.taskId))
}

/**
 * Start a new wake episode for these tasks (contract §5 "Edges"): a return, a closed binding or a
 * routine change lets an eligible task wake again at once (or as its gates allow), even when no
 * evaluation saw it ineligible in between (a session may run and return between two polls).
 */
export function newEpisode(doc, taskIds) {
  const affected = taskIds.filter((id) => doc.wakes[id]?.eligibleSince !== undefined)
  if (affected.length === 0) return doc
  const wakes = { ...doc.wakes }
  for (const id of affected) { const { eligibleSince: _gone, ...rest } = wakes[id]; wakes[id] = rest }
  return { ...doc, wakes }
}

/**
 * Rule 1: every task with a running attached session that is not in_progress becomes in_progress
 * now, its open review closed as superseded. Unknown states move nothing.
 * @returns {{doc, moved: string[]}}
 */
export function forceRunning(doc, stateOf, { at, newId }) {
  const moved = []
  const tasks = doc.tasks.map((task) => {
    if (!forcedInProgress(task, sessionsOf(doc, task.id, stateOf))) return task
    moved.push(task.id)
    return revisedTask(task, { status: STATUS.inProgress }, at)
  })
  if (moved.length === 0) return { doc, moved }
  return { doc: withTasks(doc, tasks, { at, newId, decision: REVIEW_DECISION.superseded }), moved }
}

/**
 * Routine expiry (contract §6): each task whose routine period expired and was not yet handled gets
 * `expiredPeriod`; an open task that is not held in_progress by a running session becomes blocked
 * with reason routine_expired. A task kept in_progress by a running session at expiry is blocked once
 * its sessions stop (the period stays pending until then, so it is never stuck in_progress while
 * expired); Fishball's one notice is sent when the task is actually handled. done/dropped expire silently.
 * @returns {{doc, notices: {task, from}[]}} the tasks Fishball must be told about once.
 */
export function expireRoutines(doc, stateOf, { now, newId }) {
  const notices = []
  let next = doc
  for (const [taskId, routine] of Object.entries(doc.routines)) {
    const task = next.tasks.find((item) => item.id === taskId)
    if (!task || !isExpired(routine, now) || next.wakes[taskId]?.expiredPeriod === routine.period) continue
    if (anyIn(sessionsOf(next, taskId, stateOf), SESSION_STATE.running)) continue
    next = { ...next, wakes: { ...next.wakes, [taskId]: { ...(next.wakes[taskId] ?? {}), expiredPeriod: routine.period } } }
    if (CLOSED_STATUSES.includes(task.status)) continue
    if (task.status !== STATUS.blocked) {
      const index = next.tasks.indexOf(task)
      next = withTasks(next, next.tasks.with(index, revisedTask(task, { status: STATUS.blocked }, now)), { at: now, newId, blockedReason: BLOCKED_REASON.routineExpired })
    }
    next = withActivity(next, taskId, ACTIVITY.expiry, TEXT.because(task.status + TEXT.arrow + STATUS.blocked, BLOCKED_REASON.routineExpired), now)
    notices.push({ task: next.tasks.find((item) => item.id === taskId), from: task.status })
  }
  return { doc: next, notices }
}
