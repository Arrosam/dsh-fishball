/** The task lifecycle's values: statuses, observed session states and the host's block reasons. */
export const STATUS = Object.freeze({
  todo: 'todo',
  inProgress: 'in_progress',
  watching: 'watching',
  blocked: 'blocked',
  awaitingReview: 'awaiting_review',
  done: 'done',
  dropped: 'dropped',
})
export const STATUSES = Object.freeze(Object.values(STATUS))
/** Closed: attached sessions never move them (the user, 2026-11-30); the owner's Reopen opens them again. */
export const CLOSED_STATUSES = Object.freeze([STATUS.done, STATUS.dropped])
export const isClosed = (task) => CLOSED_STATUSES.includes(task.status)

/** An attached session's observed state (sessions.js); never a task status. */
export const SESSION_STATE = Object.freeze({ running: 'running', waiting: 'waiting', idle: 'idle', unknown: 'unknown' })

export const TASK_DEFAULTS = Object.freeze({ note: '', status: STATUS.todo })

/** Why the host blocked a task or step; `waitingForOwner` is set over any earlier block (the user, 2026-11-30: keep it simple). */
export const BLOCKED_REASON = Object.freeze({ waitingForOwner: 'waiting_for_owner' })
/** A running procedure's task status: the highest of its current steps' (the owner, m06870). */
export const DERIVED_ORDER = Object.freeze([STATUS.blocked, STATUS.awaitingReview, STATUS.todo, STATUS.inProgress])
