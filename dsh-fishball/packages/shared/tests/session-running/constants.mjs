/**
 * Oracle values of fishball-shared's `./session-running` cases. Sources, never session-running.js's code:
 * - R1 (the user, 2026-11-29, relayed by the lead): the connector's `sessions_list` summaries carry
 *   `running` (boolean: the root turn runs) and `runningSubagents` (integer: the session's direct
 *   subagents running now). DSH's sidebar spinner rule: a session counts as running when
 *   `running === true` OR `runningSubagents` is an integer > 0. A missing field reads 0; a
 *   non-integer value (0.5, '1', NaN, true, null) does not count, nor does a negative one. Background
 *   jobs are not reported and do not count;
 * - R2: the rule lives once in fishball-shared, export `./session-running`:
 *   `sessionRunning(summary) → boolean` and the frozen data `SESSION_RUNNING` =
 *   {runningField: 'running', subagentsField: 'runningSubagents', noSubagents: 0}. It imports nothing.
 *   A missing or non-object summary is false;
 * - W-A (the user, 2026-11-30): `pendingInteraction: true` means the session waits on the owner
 *   (question, plan review, permission prompt); `sessionWaiting(summary)` is true exactly then, and
 *   `sessionRunning` is false whenever it is (warning beats spinning); only exactly `true` waits;
 *   `runningSubagents` is not reduced for waiting subagents; non-object summaries (null, a string, an
 *   array even carrying the fields) are neither. SESSION_RUNNING may gain the waiting field's name,
 *   so only R2's three fields are pinned.
 */

/** R2 and W-A: the module's exports. */
export const EXPORTS = Object.freeze(['SESSION_RUNNING', 'sessionRunning', 'sessionWaiting'])
/** R2: SESSION_RUNNING's pinned fields. */
export const SESSION_RUNNING = Object.freeze({ runningField: 'running', subagentsField: 'runningSubagents', noSubagents: 0 })
/** The summary fields (K1 sessions_list summary, W-A). */
export const FIELD = Object.freeze({ running: 'running', subagents: 'runningSubagents', pending: 'pendingInteraction' })

/**
 * SR-EP-04 (R1: background jobs do not count): test data, field names the connector does not define,
 * standing for job activity a summary might carry.
 */
export const JOB_FIELDS = Object.freeze({ runningJobs: 3, backgroundJobs: 2, jobs: Object.freeze([Object.freeze({ id: 'fbtest-job', running: true })]) })

/** Test data: a summary's other members (K1 sessions_list summary). */
export const SUMMARY_BASE = Object.freeze({ sessionId: 'session-fbtest-running', title: 'fbtest session' })
