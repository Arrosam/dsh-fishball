/**
 * Vocabulary of fishball-core's child-plugins area: DESIGN.md §28, the part core's own patch decides
 * (the Fishball Recommended tab runs in both modes; no row hides DSH's installs in a hosted child). Row
 * ids are the ones core's patch inserts and the instance's child-side row id (inserted only by the
 * instance's launch overlay).
 */
export const ROWS = Object.freeze({
  /** The row that hid the hosted child's plugin installs, removed 2026-12-25 (§28). */
  removed: 'fishball-child-plugins',
  recommend: 'fishball-recommend-plugins',
  /** The instance's child-side row: inserted only by the instance's launch overlay (§28). */
  instanceChild: 'dsh-instance-child',
  /** An unrelated row an overlay may insert. */
  other: 'fbtest-overlay-row',
  /** A module name for overlay rows (never loaded: the rows only compose). */
  moduleName: 'fbtest-overlay-module',
})

/** §41 F05: the hosted child inherits backend services, not global schedule management. */
export const SCHEDULER = Object.freeze({
  enabled: Object.freeze([
    'schedule', 'agent', 'session', 'storage-domain', 'session-controller',
    // sessionData consumes the persistence backend; the scheduler requires sessionPersistence itself.
    'session-persistence-jsonl', 'session-data-persisted', ROWS.instanceChild,
  ]),
  ui: 'ui-schedule', instance: 'dsh-instance', tools: '@deepseek-ai/dsh-tool-schedule',
})

/** Scratch overlay files under the OS temp folder (removed after each case). */
export const SCRATCH = Object.freeze({ prefix: 'fbtest-child-plugins-', overlayFile: 'launch-overlay.yml', empty: '[]\n', insertHead: '- insert:\n' })
