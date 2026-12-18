/**
 * Vocabulary of fishball-core's ui-cua guard area (RC4-CUA; DESIGN.md §25 row "Computer use
 * (2026-12-19, DSH 0.3.0-rc.4)"): core's bundle patch switches DSH's computer use off in the Fishball
 * profile through the shipped `ui-cua` row's config, never its `disabled` test or plugin name, and a
 * later layer (the owner's profile patch) still wins. Values come from that row and from DSH's shipped
 * files (dsh-web-app's cua.patch.yml, dsh-cua's exported Config), never from core's implementation.
 */

/** The row core's patch guards and where DSH ships it. */
export const CUA = Object.freeze({
  rowId: 'ui-cua',
  /** The shipped row's plugin name (dsh-web-app cua.patch.yml); core's patch must not change it. */
  moduleName: '@deepseek-ai/dsh-cua',
  /** The installed DSH package exporting the row's `Config` schema (importDsh name, no scope). */
  configPackage: 'dsh-cua',
  configExport: 'Config',
  /** The Web bundle and its patch file that insert the computer-use rows; leaving it out is a DSH without them. */
  webBundle: 'dsh-web-app',
  patchFile: 'cua.patch.yml',
  /** DSH 0.3 declares the switches volatile: a validated field is a cell read with `get()` (dsh-cua apply). */
  volatileRead: 'get',
})

/** The guard entry R1 requires in core's patch: exactly these keys and exactly this config. */
export const GUARD = Object.freeze({
  keys: Object.freeze(['config', 'id']),
  config: Object.freeze({ enabled: false }),
  enabledKey: 'enabled',
  /** A patch entry with this key inserts rows; the guard must not be one. */
  insertKey: 'insert',
  configKey: 'config',
})

/** The owner's profile patch configs of the R3 decision table. */
export const OWNER = Object.freeze({
  enables: Object.freeze({ enabled: true }),
  disables: Object.freeze({ enabled: false }),
})

/** Where the owner's layer sits relative to core's patch (R3: later layers win). */
export const ORDER = Object.freeze({ afterCore: 'after core', beforeCore: 'before core' })

/** DSH's own modules and messages the area uses beside the shared patch helper. */
export const DSH = Object.freeze({
  /** cordis-plugin-include writes the owner's scratch profile patch (stringifyEntryYaml). */
  include: 'cordis-plugin-include',
  /** DSH's patch applier skips a non-insert entry whose target is missing with a warning naming the id and this phrase. */
  notFound: 'not found',
})

/**
 * Which entry list core's patch is composed over: DSH's shipped bundles (the shared helper's list) with
 * or without dsh-web-app's cua.patch.yml (a DSH without the Web CUA rows), or nothing (BVA: empty).
 */
export const BASE = Object.freeze({
  full: Object.freeze({ shipped: true, withCua: true }),
  noCua: Object.freeze({ shipped: true, withCua: false }),
  empty: Object.freeze({ shipped: false, withCua: false }),
})

/** Scratch owner profile patches under the OS temp folder (removed after each case). */
export const SCRATCH = Object.freeze({ prefix: 'fbtest-ui-cua-guard-', ownerFile: 'owner.patch.yml', label: 'fbtest-ui-cua-guard' })

/** Case ids. */
export const ID = Object.freeze({
  r1: 'RC4-CUA-R1-EP-01',
  r2Composed: 'RC4-CUA-R2-EP-01',
  r2Config: 'RC4-CUA-R2-EP-02',
  r3: Object.freeze(['RC4-CUA-R3-DT-01', 'RC4-CUA-R3-DT-02', 'RC4-CUA-R3-DT-03', 'RC4-CUA-R3-DT-04']),
  r4Web: 'RC4-CUA-R4-EP-01',
  r4Empty: 'RC4-CUA-R4-BVA-01',
})
