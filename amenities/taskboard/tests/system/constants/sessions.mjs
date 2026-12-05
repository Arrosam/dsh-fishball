/**
 * Managed sessions as the board reads them (C §2 "Session state", RUN, WAIT, ST31's binding history): the session
 * states, the sessions_list summary fields, the inventory page, the waiting refusal and the running decision rows.
 */
/** C §2; WAIT (2026-11-30): 'waiting' (pendingInteraction true), never running at the same time. */
export const SESSION_STATE = Object.freeze({ running: 'running', waiting: 'waiting', idle: 'idle', unknown: 'unknown' })
/** C §2 Binding.endReason, Task.blockedReason. */
export const END_REASON = Object.freeze({ detached: 'detached', released: 'released' })
/**
 * WAIT: the user's decisions of 2026-11-30 (relayed by the lead, W1–W9): the refusal while a session
 * waits, the board view's wake states, and the activity line of a status change ('<from> → <to>').
 */
export const WAITING = Object.freeze({
  code: 'SESSIONS_WAITING_FOR_OWNER',
  wakeState: 'waiting-for-owner', expiredState: 'expired',
  transition: (from, to) => from + ' → ' + to,
})
/** RUN: the summary's field names (K1 sessions_list, the connector's runningSubagents). */
export const SUMMARY = Object.freeze({
  running: 'running', subagents: 'runningSubagents',
  /** WAIT (the user, 2026-11-30): the session waits on the owner; core's listed entry states (SEAM_TARGETS.sessionState). */
  pending: 'pendingInteraction', state: Object.freeze({ running: 'running', waiting: 'waiting' }),
})
/**
 * C §2 "Session state", §3 Attach (the review of 2026-12-06, P1-3): the board reads one sessions_list page of at most
 * `pageLimit` managed sessions. A shorter answer lists every managed session, so one left out is not managed here; a
 * full page may leave sessions out, so their absence proves nothing and a session read earlier is no longer verified.
 */
export const INVENTORY = Object.freeze({ pageLimit: 100 })
/**
 * TBP3 §1 (taskboard_update sets a procedure only "before the task ever had a binding"; the review of 2026-12-06, P2):
 * the board keeps at most `closedBindings` closed bindings as history, oldest out first. Having been attached is a
 * fact of the task that this pruning must not erase.
 */
export const BINDING_HISTORY = Object.freeze({ closedBindings: 200 })
/**
 * RUN / C §2: the state an attached session's summary gives (R4 d and its contrast rows).
 * `runningSubagents: undefined` is a summary without the field (an older connector).
 */
export const RUN_ROWS = Object.freeze([
  ['running false × runningSubagents 1 (subagents only)', false, 1, SESSION_STATE.running],
  ['running false × runningSubagents 2', false, 2, SESSION_STATE.running],
  ['running false × runningSubagents 0', false, 0, SESSION_STATE.idle],
  ['running false × runningSubagents missing', false, undefined, SESSION_STATE.idle],
  ['running false × runningSubagents -1', false, -1, SESSION_STATE.idle],
  ['running false × runningSubagents 0.5', false, 0.5, SESSION_STATE.idle],
  ['running false × runningSubagents "1"', false, '1', SESSION_STATE.idle],
  ['running true × runningSubagents 0', true, 0, SESSION_STATE.running],
  ['running true × runningSubagents 3', true, 3, SESSION_STATE.running],
  ['running true × runningSubagents missing', true, undefined, SESSION_STATE.running],
].map(([label, running, runningSubagents, state]) => Object.freeze({ label, running, runningSubagents, state })))
