/** What the board stores: its domain, bounds (text in code points after trimming) and record ID prefixes. */
export const LIMITS = Object.freeze({
  titleChars: Object.freeze({ min: 1, max: 200 }),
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
  /** Settled card-creation handoff requests kept for idempotent replay (incomplete ones are never dropped). */
  handoffRequests: 64,
  /** U13a: settled owner first-message reopen receipts kept for lost-receipt replay (newest kept). */
  ownerReopens: 64,
  /** A report is quoted to the activity at most this long. */
  reportChars: 400,
  firstVersion: 1,
})

/**
 * The card's committed task Session and its generation (Q04; generation is advanced only by a formal owner reopen, L07/L08).
 * A card that never recorded one is in its first generation.
 */
export const TASK_SESSION = Object.freeze({ field: 'taskSessionId', generationField: 'generation', firstGeneration: 1, generationStep: 1 })

export const ID = Object.freeze({
  task: 't_',
  project: 'p_',
  deletion: 'pd_',
  /** One question to the owner whether a Project may be archived (project-reclaim.js); also its card. */
  archiveRequest: 'pa_',
  handoffRequest: 'hr_',
  memo: 'm_',
  binding: 'b_',
  procedure: 'pr_',
  step: 'ps_',
  /** One committed requirement addition on a card (split task B06); also its stable queue identity. */
  addition: 'ad_',
  /** One manager ↔ Task exchange entry (exchanges.js); also its queue identity. */
  exchange: 'ex_',
  /** One question between two Projects (project-exchange.js); also its queue identity. */
  projectExchange: 'px_',
  /** One arm of a watch (prompt-watch.js). */
  watchArm: 'wa_',
  /** One check of a watch. */
  watchCheck: 'wc_',
  /** The UI's short session label: 'S-' and the first characters of the remote id. */
  shortSessionPrefix: 'S-',
})

/**
 * The one board's domain. `retired`: earlier boards' domains the one-time reset deletes (store.js
 * resetRetiredBoards), never read; the shared per-session `taskboard_sessions` table is not ours to open.
 * `previous`: the v3.2 board, migrated once into v4 (migration.js) and never deleted, so a downgrade reopens it.
 */
export const STORE = Object.freeze({
  domain: 'fishball_task_scopes_v4', previous: 'fishball_task_scopes_v3_2', version: 2, compatibleVersions: Object.freeze([1]), emptyRevision: 0,
  // v3.2's steps are task-like units with no reader of the v3.1 board (the owner: no compatibility in alpha, wipe once).
  retired: Object.freeze(['fishball_task_scopes', 'fishball_task_scopes_v2', 'fishball_taskboard', 'fishball_task_scopes_v3', 'fishball_task_scopes_v3_1']),
  /** dsh-storage-json keeps a single-layout unit at `<profile home>/storages/<name>.json`. */
  directory: 'storages', extension: '.json',
})
/** Domain version 2: a byte-checked backup beside the v1 board is written before the first v2 write (watch/migration.js). */
export const WATCH_MIGRATION = Object.freeze({
  from: 1,
  to: 2,
  backup: (domain, at) => `${domain}.pre-watch-v2-${new Date(at).toISOString().replace(/[-:]|\.\d+/g, '')}.json.bak`,
})

/**
 * The board-preserving v3.2 → v4 migration (docs/design/taskboard-v4 §6; the owner, 2026-12-09: todo becomes
 * in_progress). `legacy`: v3.2's statuses v4 no longer has on a work task.
 */
export const MIGRATION = Object.freeze({
  from: 'v3_2',
  legacy: Object.freeze({ todo: 'todo', watching: 'watching' }),
  /** The byte-checked copy beside the v3.2 file, written before anything is migrated. */
  backup: (domain, at) => `${domain}.pre-v4-${new Date(at).toISOString().replace(/[-:]|\.\d+/g, '')}.json.bak`,
  /** A watching task with a live session is split: the work waits on a new watching task that takes over the arm. */
  splitReason: (title) => `Waits for watch ${JSON.stringify(title)} (v4 migration)`,
  splitTitle: 'Watch: ',
  activity: (from, to) => `v4 migration: ${from} → ${to}`,
  missing: 'ENOENT',
})
