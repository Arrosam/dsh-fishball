/** Closes (close.js) and the owner's actions. `dropped`: the owner's Drop and a Project deletion; `closed`: any other close. */
export const END_REASON = Object.freeze({ detached: 'detached', released: 'released', retired: 'retired', dropped: 'dropped', closed: 'closed' })
/** What a close did to each session; `unknown`: a close a restart interrupted between its detach and its record. */
export const SESSION_OUTCOME = Object.freeze({ released: 'released', stopped: 'stopped', detached: 'detached', failed: 'failed', unknown: 'unknown' })
/**
 * L00: the close journal's early phase, written after the qualification check and before the first asynchronous stop.
 * L03: an approved task Session's archive is a staged step after the work-session releases; a journal left in
 * `archiving` or `archive-failed` names an unfinished close that recovery must not report as complete.
 */
export const CLOSING = Object.freeze({
  phase: Object.freeze({ closing: 'closing', archiving: 'archiving', archiveFailed: 'archive-failed' }),
})
/** L03: the approved task Session's archive stage recorded in the close journal and the approval result. */
export const TASK_ARCHIVE = Object.freeze({
  outcome: Object.freeze({ pending: 'pending', archived: 'archived', failed: 'failed' }),
  /** Fallback failure code when the archive capability is absent or throws without a typed code. */
  failure: 'archive-failed',
})
/**
 * L06: the trusted entry that decided a close, recorded from the code path (never from task text or tool arguments)
 * so a later decision (L11's notice, L09's recovery) can tell an owner's Drop from the main tool's close.
 */
export const CLOSE_SOURCE = Object.freeze({
  ownerDrop: 'owner-drop', ownerApprove: 'owner-approve', ownerApproveStep: 'owner-approve-step',
  toolDrop: 'tool-drop', toolDone: 'tool-done', projectDelete: 'project-delete', procedure: 'procedure',
})
/** L06: what a whole-task close did to the task's own Session; recorded apart from work-session stop/release outcomes. */
export const TASK_SESSION_OUTCOME = Object.freeze({ stopped: 'stopped', idle: 'idle', unbound: 'unbound', failed: 'failed', unknown: 'unknown' })
/** L06: why a task Session's archive was not confirmed; `archived` is true only when DSH's archive list names it. */
export const TASK_ARCHIVE_CODE = Object.freeze({ unavailable: 'archive-unavailable', failed: 'archive-failed', mismatch: 'archive-session-mismatch' })
/** L06: why stopping the task Session's activity was not confirmed. */
export const TASK_SESSION_CODE = Object.freeze({ mismatch: 'task-session-mismatch' })
/** Why the connector is told a session is stopped and given back when Fishball closes a task. */
export const CLOSE = Object.freeze({
  reason: Object.freeze({ fishball: 'Fishball closed the task this session worked on.' }),
})

/** The owner's Drop and Reopen (the user, 2026-11-30); a Reopen's one line is bounded in code points after trimming. */
export const OWNER = Object.freeze({
  instructionChars: 500,
  /** U13a: the client's stable submission identity for one first-message reopen; bounded like an id. */
  submissionChars: 128,
  lineBreak: /[\r\n]/,
  reason: 'The owner dropped the task this session worked on.',
  outcome: SESSION_OUTCOME,
  hint: Object.freeze({
    closed: 'This task is already done or dropped. Reopen it instead.',
    open: 'Only a done or dropped task can be reopened.',
  }),
})

/** The owner's Approve (docs/proposals/taskboard-approve/): one click accepts an awaiting_review task (or step) as done. */
export const APPROVE = Object.freeze({
  reason: 'The owner approved the task this session worked on.',
  hint: Object.freeze({
    notAwaiting: 'This task is no longer awaiting review, so it was not approved. Check its current status on the board.',
    stepNotInReview: 'This step is no longer awaiting review, so it was not approved. Check the task on the board.',
    procedureIncomplete: 'This task\'s procedure has unfinished steps, so its final review cannot be approved yet. Send it back, or drop the task.',
  }),
})
