/**
 * Oracle values of fishball-shared's `./wake-notice` cases. Sources, never wake-notice.js's code:
 * - WN-R, the wake prompt optimization requirements (the lead, 2026-12-08; design
 *   docs/design/wake-prompt-optimization §7): the module exports `WAKE_NOTICE` whose `label` is
 *   {why: 'Why now: ', clears: 'Clears when: ', options: 'Options:', quiet: 'If nothing applies yet: '};
 *   `wakeNotice({headline, why, clears, items, options, quiet})` → lines joined by '\n' in this order:
 *   headline; 'Why now: '+why; 'Clears when: '+clears; each item; 'Options:' then 'A. …', 'B. …';
 *   'If nothing applies yet: '+quiet; an absent or empty part is omitted (no options → no 'Options:'
 *   line); `letteredOptions(options, indent = '')` → ['<indent>A. x', '<indent>B. y', …];
 *   `ageText(ms)` → the largest whole unit plus the next unit when non-zero, down to minutes
 *   (seconds never beside minutes); negative or non-finite → '0s';
 * - fishball-shared's package rule (its package.json "//"): a module imports no other package; this
 *   package's data objects are frozen.
 */

/** WN-R: the exports the users import (the module may export more; these are pinned). */
export const EXPORTS = Object.freeze(['WAKE_NOTICE', 'wakeNotice', 'letteredOptions', 'ageText'])
/** WN-R: WAKE_NOTICE.label, exactly. */
export const LABEL = Object.freeze({ why: 'Why now: ', clears: 'Clears when: ', options: 'Options:', quiet: 'If nothing applies yet: ' })

const rows = (list) => Object.freeze(list.map((row) => Object.freeze(row)))
const SECOND = 1000
const MINUTE = 60 * SECOND
const HOUR = 60 * MINUTE
const DAY = 24 * HOUR

/** WN-BVA-01: ageText on and beside every unit edge (the lead's worked values are marked). */
export const AGE_EDGES = rows([
  { label: '0 ms (lead)', ms: 0, expected: '0s' },
  { label: '1 ms', ms: 1, expected: '0s' },
  { label: '999 ms, the last ms below a second (lead)', ms: 999, expected: '0s' },
  { label: '1000 ms (lead)', ms: SECOND, expected: '1s' },
  { label: '1999 ms (whole seconds only)', ms: 2 * SECOND - 1, expected: '1s' },
  { label: '59999 ms, the last ms below a minute (lead)', ms: MINUTE - 1, expected: '59s' },
  { label: '60000 ms (lead)', ms: MINUTE, expected: '1m' },
  { label: '61000 ms: seconds never beside minutes (lead)', ms: MINUTE + SECOND, expected: '1m' },
  { label: '119999 ms', ms: 2 * MINUTE - 1, expected: '1m' },
  { label: '120000 ms', ms: 2 * MINUTE, expected: '2m' },
  { label: '3599999 ms, the last ms below an hour', ms: HOUR - 1, expected: '59m' },
  { label: '3600000 ms (lead)', ms: HOUR, expected: '1h' },
  { label: '1h 59s: the minute part is still 0', ms: HOUR + MINUTE - 1, expected: '1h' },
  { label: '3660000 ms (lead)', ms: HOUR + MINUTE, expected: '1h 1m' },
  { label: '86399999 ms, the last ms below a day', ms: DAY - 1, expected: '23h 59m' },
  { label: '86400000 ms (lead)', ms: DAY, expected: '1d' },
  { label: '1d 1m: only the next unit (hours) is shown, and it is 0', ms: DAY + MINUTE, expected: '1d' },
  { label: '90000000 ms (lead)', ms: DAY + HOUR, expected: '1d 1h' },
  { label: '10d 23h 59m 59s: days and hours only', ms: 11 * DAY - 1, expected: '10d 23h' },
])

/** WN-EP-01: ageText of a negative or non-finite duration (a remote clock ahead) reads '0s'. */
export const AGE_INVALID = rows([
  { label: '-1 ms', ms: -1, expected: '0s' },
  { label: '-1 hour', ms: -HOUR, expected: '0s' },
  { label: 'NaN', ms: Number.NaN, expected: '0s' },
  { label: 'Infinity', ms: Number.POSITIVE_INFINITY, expected: '0s' },
  { label: '-Infinity', ms: Number.NEGATIVE_INFINITY, expected: '0s' },
])

/** WN-EP-02: letteredOptions over list sizes and indents. */
export const LETTERED = rows([
  { label: 'no options', options: [], expected: [] },
  { label: 'one option, default indent', options: ['answer'], expected: ['A. answer'] },
  { label: 'three options, default indent', options: ['x', 'y', 'z'], expected: ['A. x', 'B. y', 'C. z'] },
  { label: 'two options, indent of two spaces', options: ['x', 'y'], indent: '  ', expected: ['  A. x', '  B. y'] },
  { label: 'six options (A..F, the R1 reminder\'s most)', options: ['1', '2', '3', '4', '5', '6'], expected: ['A. 1', 'B. 2', 'C. 3', 'D. 4', 'E. 5', 'F. 6'] },
])

/** WN-DT-01: the parts every wakeNotice row starts from; each row removes or empties some. */
export const PARTS = Object.freeze({
  headline: 'Head line.',
  why: 'the turn ended.',
  clears: 'it is answered.',
  items: Object.freeze(['1. first item', '2. second item\n   its detail line']),
  options: Object.freeze(['do it', 'wait']),
  quiet: 'end the turn.',
})
const L = LABEL
const LINES = Object.freeze({
  headline: [PARTS.headline],
  why: [L.why + PARTS.why],
  clears: [L.clears + PARTS.clears],
  items: [...PARTS.items],
  options: [L.options, 'A. ' + PARTS.options[0], 'B. ' + PARTS.options[1]],
  quiet: [L.quiet + PARTS.quiet],
})
const ORDER = Object.freeze(['headline', 'why', 'clears', 'items', 'options', 'quiet'])
/** The expected text when only `present` parts are given. */
const text = (present) => ORDER.filter((part) => present.includes(part)).flatMap((part) => LINES[part]).join('\n')
const without = (...parts) => ORDER.filter((part) => !parts.includes(part))

/** WN-DT-01: part present / absent (undefined) / empty ('' or []) → its lines or none, order fixed. */
export const NOTICE = rows([
  { label: 'all six parts, in order', parts: PARTS, expected: text(ORDER) },
  ...ORDER.map((part) => ({ label: `${part} absent`, parts: { ...PARTS, [part]: undefined }, expected: text(without(part)) })),
  ...ORDER.map((part) => ({ label: `${part} empty`, parts: { ...PARTS, [part]: Array.isArray(PARTS[part]) ? [] : '' }, expected: text(without(part)) })),
  { label: 'headline and options only', parts: { headline: PARTS.headline, options: PARTS.options }, expected: text(['headline', 'options']) },
  { label: 'why and quiet only', parts: { why: PARTS.why, quiet: PARTS.quiet }, expected: text(['why', 'quiet']) },
  { label: 'nothing given', parts: {}, expected: '' },
])
