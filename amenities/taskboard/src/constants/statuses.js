/**
 * The task lifecycle's values (docs/plugins/fishball-taskboard.md): statuses, the observed session
 * states and the reasons the host holds a task blocked.
 */
export const STATUS = Object.freeze({
  todo: 'todo',
  inProgress: 'in_progress',
  watching: 'watching',
  blocked: 'blocked',
  /**
   * An ordinary status meaning "waiting for the owner": no review record or confirmation queue goes
   * with it (the user, 2026-11-29); Fishball changes it like any other status once the owner replies.
   */
  awaitingReview: 'awaiting_review',
  done: 'done',
  dropped: 'dropped',
})
export const STATUSES = Object.freeze(Object.values(STATUS))
/** The open work statuses the automatic report updater covers. */
export const ACTIONABLE_STATUSES = Object.freeze([STATUS.todo, STATUS.inProgress])
/** Closed: attached sessions never move them (the user, 2026-11-30); the owner's Reopen opens them again. */
export const CLOSED_STATUSES = Object.freeze([STATUS.done, STATUS.dropped])

/**
 * An attached session's observed state; never a task status. `unknown` (target not connected,
 * epoch replaced, no answer yet) neither wakes Fishball nor forces in_progress: the user asked that
 * an unconfirmed state never act on its own. `waiting` (2026-11-30): the session waits on the owner
 * (a pending question, plan review or permission prompt; fishball-shared `sessionWaiting`); it is
 * never also `running`, and it holds its tasks blocked (rules.js).
 */
export const SESSION_STATE = Object.freeze({ running: 'running', waiting: 'waiting', idle: 'idle', unknown: 'unknown' })

export const TASK_DEFAULTS = Object.freeze({ note: '', status: STATUS.todo })

/**
 * Why the host blocked a task. `waitingForOwner` (2026-11-30): an attached session waits on the
 * owner; the task returns to in_progress when no attached session waits any more (rules.js). It is
 * set over any earlier block, the owner's or an expiry's (the user: keep it simple, don't track who
 * set blocked). Never on a done or dropped task: attached sessions do not move those.
 */
export const BLOCKED_REASON = Object.freeze({
  waitingForOwner: 'waiting_for_owner',
  /** A procedure's step gate: no session on any open step of the current stage (procedures.js procedureHold). */
  nextStep: 'next_step',
  /** Every remaining step of the current stage waits on the owner's step review. */
  stepReview: 'step_review',
})
/** The host's procedure reasons: the host sets and lifts them, Fishball never writes them. */
export const PROCEDURE_REASONS = Object.freeze([BLOCKED_REASON.nextStep, BLOCKED_REASON.stepReview])
