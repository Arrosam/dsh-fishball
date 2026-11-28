/**
 * Oracle values of the FEAT-PEERS cases, taken from the case files and the contracts only:
 * - R-FB-06 and PLAT-EP-04 (`fishball-core-missing`, boot ok);
 * - R-BRD-01, PLAT-UC-06 and PLAT-BVA-01 (30 days, day = 86 400 s, "archived at exactly 30 d", Q-24);
 * - docs/plugins/instance-extension-points.md §12.6 (archive file, `{id, clear: true}`, `not-closed`)
 *   and §12.7 (`board_search` and its `onBoard` flag);
 * - MULTI-0 (the requirement change of 2026-11-28: core publishes K3 `fishballInstance` apiVersion 2,
 *   X1/X2 unchanged; the board binds exactly 2, any other instance counts as no core) and the board's
 *   manager scope (board_write, board_read, board_search and the board-search prompt section);
 * - X8 / Q-14 (`attention.signal(pluginId, {important})`, answered `{ok: true, accepted: true}`
 *   or `unsupported-operation`), the fake core member's answers (world.mjs);
 * - the X0 namespace rule (pluginId = the npm package name);
 * - the user's decision of 2026-11-28 (ROW: no settings, no `Config` export; B5 context block cancelled).
 * K1's `REFUSAL.unsupportedOperation` is the one spelling of the refusal code (restated below).
 *
 * The user dropped the board export (2026-11-15): no `board_export` tool, no export offer on
 * uninstall; uninstalling the board deletes its data. So nothing here names an export.
 */
import path from 'node:path'

/**
 * The one K1 word this suite names: the refusal code `unsupported-operation`. Restated, not imported,
 * so the board's tests need no connector contract: K1 `REFUSAL.unsupportedOperation` (the connector
 * contract's mcp-schema constants.js), which is K2's frozen `SHARED_CODES` entry
 * 'unsupported-operation' (tools/constants.js; mcp-schema README "Codes").
 */
const K1_UNSUPPORTED_OPERATION = 'unsupported-operation'

/**
 * The current DSH's packages the world is built from (read only; fishball-test-helpers/dsh importDsh
 * takes the name inside the @deepseek-ai scope).
 */
export const DSH = Object.freeze({
  cordis: 'cordis',
  loader: 'cordis-plugin-loader',
  session: 'dsh-session',
  /** A loader row naming a built-in plugin. */
  builtinPrefix: 'cordis:',
  /** cordis LoggerLevel.DEBUG: the exporter takes every level, so no line is missed. */
  allLevels: 3,
  /** cordis FiberState.ACTIVE: the row is up ("boot ok"). */
  fiberActive: 2,
  /** DSH's own service names the rows may read. */
  services: Object.freeze({ tools: 'tools', profileContext: 'profileContext', instance: 'fishballInstance' }),
})

/** The feature plugins under test, each as its loader row (the package's own entry). */
export const PLUGIN = Object.freeze({
  /** Its own package since the amenities split (the user, 2026-11-21). */
  board: Object.freeze({ name: 'fishball-board', entry: path.join(import.meta.dirname, '..', '..', 'index.js') }),
})

/**
 * The board's row surface (the user, 2026-11-28: the board's settings are removed, so the row exports
 * no `Config`; the planned board context block B5 is cancelled, so the board's only manager
 * system-prompt contribution is the `fishball-board-search` section): the '.' export is exactly
 * `{name: 'fishball-board', inject: ['tools'], apply}`.
 */
export const ROW = Object.freeze({
  exports: Object.freeze(['apply', 'inject', 'name']),
  inject: Object.freeze(['tools']),
  /** The removed settings export. */
  config: 'Config',
})

/** R-FB-06: the one line a feature plugin logs without fishball-core. */
export const CORE_MISSING = 'fishball-core-missing'

/**
 * K3 `FishballInstance.apiVersion` (contracts/index.d.ts) the board binds: MULTI-0, core publishes
 * apiVersion 2 and X1 `manager.sessionId()` / X2 `manager.registerSetup(pluginId, fn)` are unchanged.
 */
const COMPATIBLE_API_VERSION = 2

/**
 * The fake core's version partitions (MULTI-0). `fields` are spread onto the fake instance
 * (world.mjs). The valid partition is the one value 2; every other instance is an "older instance"
 * and counts as no core (R-FB-06: one `fishball-core-missing` line, boot ok, does nothing).
 */
export const INSTANCE = Object.freeze({
  /** PEERS-EP-01 row 1 (and the on-point value of PEERS-BVA-01): apiVersion exactly 2. */
  compatible: Object.freeze({ label: 'apiVersion 2', fields: Object.freeze({ apiVersion: COMPATIBLE_API_VERSION }) }),
  /** PEERS-BVA-01: the two neighbours of 2; row 1 is the old contract (apiVersion 1). */
  bva: Object.freeze([
    Object.freeze({ row: 1, label: 'apiVersion 1 (the old contract)', fields: Object.freeze({ apiVersion: COMPATIBLE_API_VERSION - 1 }) }),
    Object.freeze({ row: 2, label: 'apiVersion 3', fields: Object.freeze({ apiVersion: COMPATIBLE_API_VERSION + 1 }) }),
  ]),
  /** PEERS-EP-02 row 1: an instance with no apiVersion field at all. */
  missing: Object.freeze({ label: 'no apiVersion', fields: Object.freeze({}) }),
})

const SECOND_MS = 1000
/** PLAT-BVA-01 flag K: a day is 86 400 s. */
const DAY_MS = 86_400 * SECOND_MS

/** R-BRD-01 visibility window and the PLAT-BVA-01 values (time since done). */
export const RETENTION = Object.freeze({
  windowMs: 30 * DAY_MS,
  dayMs: DAY_MS,
  secondMs: SECOND_MS,
  /** PLAT-BVA-01: 29 d 23:59:59, 30 d (archived: K inclusive edge, Q-24), 30 d + 1 s. */
  bva: Object.freeze([
    Object.freeze({ row: 1, label: '29 d 23:59:59', sinceDoneMs: 30 * DAY_MS - SECOND_MS, onBoard: true }),
    Object.freeze({ row: 2, label: '30 d', sinceDoneMs: 30 * DAY_MS, onBoard: false }),
    Object.freeze({ row: 3, label: '30 d + 1 s', sinceDoneMs: 30 * DAY_MS + SECOND_MS, onBoard: false }),
  ]),
  /** "stays archived after that" (R-BRD-01): a year later. */
  yearMs: 366 * DAY_MS,
})

/** The board's manager tools, prompt section and storage (§3.2 of the board design, §12.6, §12.7, MULTI-0). */
export const BOARD = Object.freeze({
  tool: Object.freeze({ write: 'board_write', read: 'board_read', search: 'board_search' }),
  /**
   * MULTI-0's "board-search system-prompt section", registered in the manager scope beside the tools;
   * its name is `fishball-board-search` (dsh-fishball/docs/proposals/fishball-prompt.md, board row).
   */
  section: Object.freeze({ search: 'fishball-board-search' }),
  status: Object.freeze({ inProgress: 'in_progress', todo: 'todo', done: 'done' }),
  code: Object.freeze({ notClosed: 'not-closed' }),
  /** `<child home>/fishball-board/archive.jsonl`: one card snapshot per line, never shrinking. */
  archive: Object.freeze(['fishball-board', 'archive.jsonl']),
})

/** The fake core attention member's two answers (X8, Q-14). */
export const ATTENTION = Object.freeze({
  accepted: Object.freeze({ ok: true, accepted: true }),
  refused: Object.freeze({ ok: false, code: K1_UNSUPPORTED_OPERATION }),
})

/** Fixture data; every value is a test value, not a product one. */
export const FIXTURE = Object.freeze({
  tempPrefix: 'fbtest-feat-peers-',
  homeDir: 'dsh-home',
  profileName: 'fishball',
  /** A fixed start for the fake clock (2026-11-15T00:00:00Z). */
  epochMs: Date.UTC(2026, 10, 15),
  /** The keyword `board_search` looks for; each card's title carries it. */
  keyword: 'fbtestkeyword',
  title: (n) => `fbtestkeyword card ${n}`,
  callIdPrefix: 'fbtest-call-',
})

export const WAIT = Object.freeze({
  testMs: 60_000,
  settleMs: 5_000,
  pollMs: 20,
})
