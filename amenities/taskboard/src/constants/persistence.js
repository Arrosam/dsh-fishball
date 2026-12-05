/** What the board stores: its domain, bounds and record ID prefixes. */
/** Unicode code points after trimming. */
export const LIMITS = Object.freeze({
  titleChars: Object.freeze({ min: 1, max: 200 }),
  noteChars: Object.freeze({ min: 0, max: 2000 }),
  memoChars: Object.freeze({ min: 1, max: 4000 }),
  tasks: 500,
  memos: 200,
  /** Activity entries kept per task, newest first (the UI's list). */
  activity: 20,
  /** Closed bindings kept as history, oldest dropped first. */
  closedBindings: 200,
  /** Return receipts (auto-update dedupe across restarts). */
  receipts: 64,
  /** Finished Project deletions kept to answer a replayed confirm token (newest last). */
  deletionReceipts: 64,
  /** One auto-update note fragment; a report is quoted to the activity at most this long. */
  noteAppendChars: 400,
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
 * The one v3 board: one global value of this domain (each change is one atomic write). Task Board v3
 * is a destructive alpha cutover (docs/design/taskboard-v3 "Destructive alpha cutover"): `retired`
 * names the board-owned domains of earlier boards that the one-time reset deletes (reset.js); they
 * are never read. The shared per-session `taskboard_sessions` table is not ours to open.
 */
export const STORE = Object.freeze({
  domain: 'fishball_task_scopes_v3_1', version: 1, emptyRevision: 0,
  // v3.1 adds procedures with no reader of the v3 board (the owner, 2026-12-04: wipe v3 once).
  retired: Object.freeze(['fishball_task_scopes', 'fishball_task_scopes_v2', 'fishball_taskboard', 'fishball_task_scopes_v3']),
  /** dsh-storage-json keeps a single-layout unit at `<profile home>/storages/<name>.json`. */
  directory: 'storages', extension: '.json',
})
