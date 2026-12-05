/**
 * Closes (close.js) and the owner's task actions: why bindings end, what was done to each session,
 * and the reasons and hints the connector and the owner are given.
 */
/** `dropped`: the owner's Drop and a Project deletion; `closed`: any other close (Fishball's, the owner's Approve). */
export const END_REASON = Object.freeze({ detached: 'detached', released: 'released', retired: 'retired', dropped: 'dropped', closed: 'closed' })
/**
 * What closing a task (done or dropped; close.js) did to each attached session: stopped and released;
 * stopped but not released (it no longer runs); only detached (attached while the task closed);
 * neither stopped nor released; unknown (a Project deletion interrupted by a restart after the detach).
 */
export const SESSION_OUTCOME = Object.freeze({ released: 'released', stopped: 'stopped', detached: 'detached', failed: 'failed', unknown: 'unknown' })
/** Why the connector is told a session is stopped and given back when Fishball closes a task. */
export const CLOSE = Object.freeze({
  reason: Object.freeze({ fishball: 'Fishball closed the task this session worked on.' }),
})

/**
 * The owner's Drop and Reopen (the user, 2026-11-30). A Reopen may carry one line for Fishball: why
 * the task was reopened and how to go on. Its bound counts code points after trimming.
 */
export const OWNER = Object.freeze({
  instructionChars: 500,
  lineBreak: /[\r\n]/,
  /** Why the connector is told the session is stopped and given back (session_stop / session_release `reason`). */
  reason: 'The owner dropped the task this session worked on.',
  /** A Drop's outcome for each attached session (the same as any close's). */
  outcome: SESSION_OUTCOME,
  /** The owner's refusal hints: the board offers the owner only Drop and Reopen, not the tools' moves. */
  hint: Object.freeze({
    closed: 'This task is already done or dropped. Reopen it instead.',
    open: 'Only a done or dropped task can be reopened.',
  }),
})

/**
 * The owner's Approve (the approved design, docs/proposals/taskboard-approve/): one click accepts an
 * awaiting_review task as done; no confirmation, no note. Like every close it stops, detaches and
 * releases the task's sessions (close.js). Its refusal hint (the board offers the owner only its own
 * actions, not the tools' status moves), and why the connector is told a session is stopped and given back.
 */
export const APPROVE = Object.freeze({
  reason: 'The owner approved the task this session worked on.',
  hint: Object.freeze({
    notAwaiting: 'This task is no longer awaiting review, so it was not approved. Check its current status on the board.',
    stepNotInReview: 'This step is no longer awaiting review, so it was not approved. Check the task on the board.',
  }),
})
