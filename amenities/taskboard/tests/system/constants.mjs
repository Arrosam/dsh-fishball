/**
 * Oracle values and harness names of the system rows (a booted DSH with this package and a fake
 * Fishball core), each with its source:
 * - C §n: docs/plugins/fishball-taskboard.md (2026-11-29, task scopes), section n; C §3.1 P its
 *   "Precedence of refusals" paragraph;
 * - V3: the approved design docs/design/taskboard-v3/README.md and the lead's implementation contract of 2026-12-04
 *   (Projects, the manager tools' shapes, the v3 storage domain, Send back's decision table, project delete);
 * - CORE: fishball-core's published contracts (contracts/index.d.ts, events.d.ts, targets.d.ts, ui.d.ts)
 *   and the members the lead listed for the fake core (2026-11-29);
 * - DSH: the installed DSH's vocabulary (event types, the user cancel reason);
 * - RUN: the user's running rule of 2026-11-29 (R1, R4; C §2 "Session state"): a `sessions_list` summary
 *   carries `running` (the root turn runs) and `runningSubagents` (its direct subagents running now);
 *   the session is running when running is true or runningSubagents is an integer > 0 (DSH's sidebar
 *   spinner); a missing field reads 0, a negative or non-integer one does not count;
 * Test data and harness timing are marked as such. No implementation file was read.
 *
 * One module per business fixture under ./constants/; this index re-exports them so a row imports its values from one
 * place.
 */
export * from './constants/board.mjs'
export * from './constants/sessions.mjs'
export * from './constants/wake.mjs'
export * from './constants/owner.mjs'
export * from './constants/projects.mjs'
export * from './constants/procedures.mjs'
export * from './constants/updater.mjs'
export * from './constants/harness.mjs'
