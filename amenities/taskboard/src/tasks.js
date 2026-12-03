/**
 * The board document's bookkeeping beside the task rules (contract §2–§3.1, §6): attachments,
 * per-task activity, the host-forced statuses (blocked while a session waits, in_progress while one
 * runs) and routine expiry. There is no review queue (the
 * user, 2026-11-29: every allowed change applies directly; awaiting_review is an ordinary status). Pure: every function
 * takes the document and returns the next one (the same object when nothing changed); the caller
 * passes the clock, ids and the observed session states (`stateOf(binding)`).
 */
import {
  ACTIVITY, BLOCKED_REASON, CLOSED_STATUSES, END_REASON, ID, LIMITS, SESSION_STATE, STATUS, TEXT,
} from './constants.js'
import { blockedForWaiting, forcedBlocked, forcedInProgress, waitEnded } from './rules.js'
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
    const { block, review, blockedReason: previousReason, ...rest } = task
    if (old.review && task.status !== STATUS.awaitingReview) {
      result = withActivity(result, task.id, ACTIVITY.review, TEXT.reviewClosed(old.review.id), at)
    }
    const reason = blockedReason ?? (previousReason !== old.blockedReason ? previousReason : undefined)
    return {
      ...rest,
      ...(task.status === STATUS.blocked && block ? { block } : {}),
      ...(task.status === STATUS.awaitingReview && review ? { review } : {}),
      ...(reason !== undefined ? { blockedReason: reason } : {}),
    }
  })
  return { ...result, tasks }
}

/** Apply a status change and log it; `task` must be the object from `doc.tasks`. */
export function withStatus(doc, task, status, at, blockedReason) {
  const changed = revisedTask(task, { status }, at)
  return withTasks(doc, doc.tasks.with(doc.tasks.indexOf(task), changed), { at, blockedReason })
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
  if (existing && !existing.requiresReattach && task.status !== STATUS.todo) return { doc, binding: existing, from: task.status, to: task.status }
  const binding = existing ?? { bindingId: newId(ID.binding), taskId, targetId, endpointEpoch, sessionId, title, attachedAt: at, endedAt: null, endReason: null }
  // The owner of a session may have changed and changed back since the v2 snapshot. Only an
  // explicit attach, already checked against live inventory, authorizes stop/release again.
  let bindings = doc.bindings
  if (binding.requiresReattach) {
    const { requiresReattach: _flag, ...confirmed } = binding
    bindings = bindings.with(bindings.indexOf(binding), { ...confirmed, title })
  } else if (!existing) bindings = pruned([...bindings, binding])
  let next = withActivity(bindings === doc.bindings ? doc : { ...doc, bindings }, taskId, ACTIVITY.attach, sessionId, at)
  if (task.status === STATUS.todo) next = withStatus(next, task, STATUS.inProgress, at)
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

/** Clear the episode marker without dropping a task's wake history or last stop. */
export const withoutEpisode = ({ eligibleSince: _gone, ...rest }) => rest

/**
 * Start a new wake episode for these tasks (contract §5 "Edges"): a return, a closed binding or a
 * routine change lets an eligible task wake again at once (or as its gates allow), even when no
 * evaluation saw it ineligible in between (a session may run and return between two polls).
 */
export function newEpisode(doc, taskIds) {
  const affected = taskIds.filter((id) => doc.wakes[id]?.eligibleSince !== undefined)
  if (affected.length === 0) return doc
  const wakes = { ...doc.wakes }
  for (const id of affected) wakes[id] = withoutEpisode(wakes[id])
  return { ...doc, wakes }
}

/**
 * The status (and block reason) the host forces on this task now (rules.js), or undefined. A wait
 * that ends always returns the task to in_progress (who set blocked is not tracked); a routine that
 * expired meanwhile is handled after this (expireRoutines, in the same evaluation), so the task then
 * goes in_progress → blocked for the expiry rather than being left in_progress with no wake (§6).
 */
function hostChange(task, sessions) {
  // Native waits keep their original lifecycle; an authored block owns its own unblock condition.
  if (task.status === STATUS.blocked && task.block) return undefined
  if (forcedBlocked(task, sessions)) return { status: STATUS.blocked, blockedReason: BLOCKED_REASON.waitingForOwner }
  if (waitEnded(task, sessions) || forcedInProgress(task, sessions)) return { status: STATUS.inProgress }
  return undefined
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
  const tasks = doc.tasks.map((task) => {
    if (held.has(task.id)) return task
    const change = hostChange(task, sessionsOf(doc, task.id, stateOf))
    if (change === undefined) return task
    moved.push(task.id)
    return revisedTask(task, change, at)
  })
  if (moved.length === 0) return { doc, moved }
  return { doc: withTasks(doc, tasks, { at }), moved }
}

/**
 * Routine expiry (contract §6): each task whose routine period expired and was not yet handled gets
 * `expiredPeriod`; an in_progress task that is not held by a running or waiting session becomes
 * blocked with reason routine_expired; todo, blocked and awaiting_review keep their status (and a
 * block its reason: who set blocked is not tracked) and get the notice only. A task held by a
 * running or waiting session, or still blocked for a wait (a session's state unknown), is handled
 * once that ends (the period stays pending until then): the scheduler forces host statuses first,
 * so a task whose wait ended is in_progress again and is blocked for the expiry here. Fishball's one
 * notice is sent when the task is actually handled (`held` tasks, being closed, wait); a task that is in_progress again later in the
 * same period (a session ran, or a wait ended) is blocked again without a second notice.
 * done/dropped expire silently.
 * @returns {{doc, notices: {task, from}[]}} the tasks Fishball must be told about once.
 */
export function expireRoutines(doc, stateOf, { now, held = new Set() }) {
  const notices = []
  let next = doc
  for (const [taskId, routine] of Object.entries(doc.routines)) {
    const task = next.tasks.find((item) => item.id === taskId)
    if (!task || held.has(taskId) || !isExpired(routine, now)) continue
    const handled = next.wakes[taskId]?.expiredPeriod === routine.period
    // A handled period needs no more unless its task is in_progress again (a session ran, or a wait
    // ended, after the expiry): it is blocked again, silently (one notice per period), so an expired
    // task is never left in_progress with no wake (§6).
    if (handled && task.status !== STATUS.inProgress) continue
    const sessions = sessionsOf(next, taskId, stateOf)
    if (anyIn(sessions, SESSION_STATE.running) || anyIn(sessions, SESSION_STATE.waiting) || blockedForWaiting(task)) continue
    // `issued: []` first: a task never woken yet (now every todo task) still gets a whole wake record,
    // which the view, the scheduler and the owner's Reopen read.
    if (!handled) next = { ...next, wakes: { ...next.wakes, [taskId]: { issued: [], ...(next.wakes[taskId] ?? {}), expiredPeriod: routine.period } } }
    if (CLOSED_STATUSES.includes(task.status)) continue
    // Only in_progress has an expiry move (the status table, the user 2026-11-30); todo, blocked and
    // awaiting_review keep their status (and a block its reason) and get the notice only. An expired
    // routine wakes nothing more (wake.js isEligible) until it is renewed or cleared.
    if (task.status === STATUS.inProgress) {
      next = withStatus(next, task, STATUS.blocked, now, BLOCKED_REASON.routineExpired)
    }
    const after = next.tasks.find((item) => item.id === taskId).status
    const moved = after === task.status ? after : task.status + TEXT.arrow + after
    next = withActivity(next, taskId, ACTIVITY.expiry, TEXT.because(moved, BLOCKED_REASON.routineExpired), now)
    if (!handled) notices.push({ task: next.tasks.find((item) => item.id === taskId), from: task.status })
  }
  return { doc: next, notices }
}
