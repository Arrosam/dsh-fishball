/** What the board stores: its domain, bounds (text in code points after trimming) and record ID prefixes. */
export const LIMITS = Object.freeze({
  titleChars: Object.freeze({ min: 1, max: 200 }),
  noteChars: Object.freeze({ min: 0, max: 2000 }),
  memoChars: Object.freeze({ min: 1, max: 4000 }),
  /** The open-task, closed-task and saved-watch-hook caps are the owner's settings (src/limits.js). */
  memos: 200,
  /** Activity entries kept per task, newest first (the UI's list). */
  activity: 20,
  /** Closed bindings kept as history, oldest dropped first. */
  closedBindings: 200,
  /** Return receipts (auto-update dedupe across restarts). */
  receipts: 64,
  /** Finished Project deletions kept to answer a replayed confirm token (newest last). */
  deletionReceipts: 64,
  /** A report is quoted to the activity at most this long. */
  reportChars: 400,
  firstVersion: 1,
})

export const ID = Object.freeze({
  task: 't_',
  project: 'p_',
  deletion: 'pd_',
  memo: 'm_',
  binding: 'b_',
  procedure: 'pr_',
  step: 'ps_',
  /** The UI's short session label: 'S-' and the first characters of the remote id. */
  shortSessionPrefix: 'S-',
})

/**
 * The one board's domain. `retired`: earlier boards' domains the one-time reset deletes (store.js
 * resetRetiredBoards), never read; the shared per-session `taskboard_sessions` table is not ours to open.
 */
export const STORE = Object.freeze({
  domain: 'fishball_task_scopes_v3_2', version: 1, emptyRevision: 0,
  // v3.2's steps are task-like units with no reader of the v3.1 board (the owner: no compatibility in alpha, wipe once).
  retired: Object.freeze(['fishball_task_scopes', 'fishball_task_scopes_v2', 'fishball_taskboard', 'fishball_task_scopes_v3', 'fishball_task_scopes_v3_1']),
  /** dsh-storage-json keeps a single-layout unit at `<profile home>/storages/<name>.json`. */
  directory: 'storages', extension: '.json',
})
