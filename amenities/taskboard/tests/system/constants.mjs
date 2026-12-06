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
 * - RUN: the user's running rule of 2026-11-29 (C §2 "Session state"): a session runs when `running` is true or
 *   `runningSubagents` is an integer > 0 (DSH's sidebar spinner).
 * Test data and harness timing are marked as such. One module per business fixture under ./constants/, re-exported here.
 */
export * from './constants/board.mjs'
export * from './constants/sessions.mjs'
export * from './constants/wake.mjs'
export * from './constants/owner.mjs'
export * from './constants/projects.mjs'
export * from './constants/procedures.mjs'
export * from './constants/parallel.mjs'
export * from './constants/updater.mjs'
export * from './constants/harness.mjs'
