/**
 * Vocabulary of the lifecycle.log cases, taken from the requirement (files.js lifecycleLog: one JSON
 * line {time, code[, reason]} appended to <paths.root>/lifecycle.log, bounded by `limit`), never read
 * from the implementation. The kept share of a trim is the package's own RUNTIME.logKeptShare, which
 * the cases import from constants.js because the requirement names it.
 */

/** The file lifecycleLog appends to, under paths.root. */
export const LOG = Object.freeze({ file: 'lifecycle.log', newline: '\n', tempPrefix: 'dshi-lifecycle-log-' })

/** The only codes that are ever written. */
export const ALLOWED_CODES = Object.freeze(['START', 'READY', 'REATTACH', 'DETACH', 'STOP', 'RECOVER', 'FAILED', 'CHILD_BOOT', 'CHILD_LISTEN', 'CHILD_READY', 'CHILD_FAILED'])

/** Codes outside the allowed set: near misses (case, spacing, prefix/suffix) and non-strings. */
export const REFUSED_CODES = Object.freeze([
  Object.freeze({ label: 'lower case', value: 'start' }),
  Object.freeze({ label: 'unknown name', value: 'UNKNOWN' }),
  Object.freeze({ label: 'empty', value: '' }),
  Object.freeze({ label: 'trailing space', value: 'STOP ' }),
  Object.freeze({ label: 'allowed prefix', value: 'CHILD_' }),
  Object.freeze({ label: 'allowed with suffix', value: 'READY_X' }),
  Object.freeze({ label: 'a reason code', value: 'START_FAILED' }),
  Object.freeze({ label: 'undefined', value: undefined }),
  Object.freeze({ label: 'number', value: 1 }),
])

/** A reason is kept only when it matches /^[A-Z][A-Z0-9_]{0,63}$/: 1 to 64 characters. */
const REASON_MAX = 64
export const KEPT_REASONS = Object.freeze([
  Object.freeze({ label: 'one letter (shortest)', value: 'A' }),
  Object.freeze({ label: 'start failure code', value: 'START_FAILED' }),
  Object.freeze({ label: 'digits and underscores', value: 'X9_0' }),
  Object.freeze({ label: '64 characters (longest)', value: 'R'.repeat(REASON_MAX) }),
])
export const DROPPED_REASONS = Object.freeze([
  Object.freeze({ label: 'empty', value: '' }),
  Object.freeze({ label: '65 characters (one too long)', value: 'R'.repeat(REASON_MAX + 1) }),
  Object.freeze({ label: 'lower case start', value: 'aBC' }),
  Object.freeze({ label: 'mixed case', value: 'Abc' }),
  Object.freeze({ label: 'digit first', value: '1ABC' }),
  Object.freeze({ label: 'underscore first', value: '_ABC' }),
  Object.freeze({ label: 'hyphen', value: 'ABC-DEF' }),
  Object.freeze({ label: 'space', value: 'ABC DEF' }),
  Object.freeze({ label: 'path', value: '/Users/fbtest/secret' }),
  Object.freeze({ label: 'trailing newline', value: 'ABC\n' }),
  Object.freeze({ label: 'number', value: 42 }),
  Object.freeze({ label: 'object', value: Object.freeze({ code: 'ABC' }) }),
  Object.freeze({ label: 'null', value: null }),
])

/** The refusal of an existing file that is not private or not a regular file. */
export const UNSAFE = 'UNSAFE_METADATA'

export const MODES = Object.freeze({
  mask: 0o777,
  /** The mode a new lifecycle.log is created with. */
  created: 0o600,
  /** Existing files with no group/other bit: appended to. */
  accepted: Object.freeze([0o600, 0o700]),
  /** Each group/other bit on its own (the boundaries), and common wider modes. */
  refused: Object.freeze([0o610, 0o620, 0o640, 0o601, 0o602, 0o604, 0o644, 0o660, 0o666]),
  directory: 0o700,
})

/** A test code and the reason tags that tell lines apart (fixed width: every line has the same size). */
export const SEQ = Object.freeze({ code: 'STOP', width: 4, local: 'A', other: 'B', fill: 'F' })

/** A fixed-width reason tag, so every tagged line has the same byte length. */
export const tag = (prefix, n) => prefix + String(n).padStart(SEQ.width, '0')

/** A cap that no case approaches, for the cases that must keep every line. */
export const ROOMY = 1024 * 1024

/** BVA: lines already in the file when the boundary call is made, plus that call. */
export const BOUNDARY_LINES = 12

/**
 * Concurrency: calls per Promise.all and per process, and rounds (several, so an interleaving that
 * loses a line has more than one chance to show).
 */
export const CONCURRENT = Object.freeze({ calls: 120, rounds: 3, ready: 'ready', go: 'go\n' })

/** Existing over-cap files: the cap in lines, and how many times over it the file is. */
export const OVERSIZE = Object.freeze({ capLines: 10, times: 20, garbage: 'x', garbageHead: '{"time":"2026-01-01T00:00:00.000Z","co' })
