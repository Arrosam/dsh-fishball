/** The task lifecycle's values: kinds, statuses, observed session states and the host's block reasons. */
export const STATUS = Object.freeze({
  inProgress: 'in_progress',
  blocked: 'blocked',
  awaitingReview: 'awaiting_review',
  done: 'done',
  dropped: 'dropped',
  /** A watching task's open status, armed or fired (Task Board v4, the owner 2026-12-09); never a work task's. */
  watching: 'watching',
})
export const STATUSES = Object.freeze(Object.values(STATUS))

/**
 * The two task kinds (docs/design/taskboard-v4): work is done by sessions; a watching task keeps monitoring
 * something that keeps happening and wakes Fishball to react each time it fires. A task saved without a
 * kind is work. `kind` is set at creation and never changes.
 */
export const TASK_KIND = Object.freeze({ work: 'work', watching: 'watching' })
export const taskKind = (task) => task?.kind ?? TASK_KIND.work
export const isWatching = (task) => task?.kind === TASK_KIND.watching
/** Each kind's statuses: a watching task has exactly two (the owner, 2026-12-09). */
export const KIND_STATUSES = Object.freeze({
  [TASK_KIND.work]: Object.freeze([STATUS.inProgress, STATUS.blocked, STATUS.awaitingReview, STATUS.done, STATUS.dropped]),
  [TASK_KIND.watching]: Object.freeze([STATUS.watching, STATUS.dropped]),
})
/** The work statuses taskboard_add may create (there is no backlog status): work started now, or work waiting on a hook. */
export const INITIAL_STATUSES = Object.freeze([STATUS.inProgress, STATUS.blocked])
/**
 * taskboard_add's statuses per kind (split task A01): a watching task is created watching with no trigger yet, so its
 * own task Session can be briefed before anything decides how it fires.
 */
export const INITIAL_STATUSES_BY_KIND = Object.freeze({
  [TASK_KIND.work]: INITIAL_STATUSES,
  [TASK_KIND.watching]: Object.freeze([STATUS.watching]),
})

/** Closed: attached sessions never move them (the user, 2026-11-30); the owner's Reopen opens them again. */
export const CLOSED_STATUSES = Object.freeze([STATUS.done, STATUS.dropped])
export const isClosed = (task) => CLOSED_STATUSES.includes(task.status)

/** An attached session's observed state (sessions.js); never a task status. */
export const SESSION_STATE = Object.freeze({ running: 'running', waiting: 'waiting', idle: 'idle', unknown: 'unknown' })

/**
 * A watching task's arm: armed (quiet), fired (wakes Fishball until it re-arms or drops the task), or retired: a script
 * arm that had not matched when script watches were removed (watch/retirement.js). A retired one is only shown.
 * A watch with a prompt (prompt-watch.js) is armed, paused or fired (found), and wakes nobody by its state.
 */
export const WATCH_STATE = Object.freeze({ armed: 'armed', paused: 'paused', fired: 'fired', retired: 'retired' })

export const TASK_DEFAULTS = Object.freeze({ note: '' })

/** Why the host blocked a task or step; `waitingForOwner` is set over any earlier block (the user, 2026-11-30: keep it simple). */
export const BLOCKED_REASON = Object.freeze({ waitingForOwner: 'waiting_for_owner' })
/** A running procedure's task status: the highest of its current steps' (the owner, m06870). */
export const DERIVED_ORDER = Object.freeze([STATUS.blocked, STATUS.awaitingReview, STATUS.inProgress])
