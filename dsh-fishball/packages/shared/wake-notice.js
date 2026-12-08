/**
 * The one shape of every Fishball wake that can repeat for the same unresolved condition (design
 * docs/design/wake-prompt-optimization §7): fishball-core's undecided-request reminder, the task
 * board's wakes and the heartbeat. Each tells Fishball, in this order, why it was woken now, what
 * ends the wake (and what ending the turn without acting does), the items, the lettered options and
 * the quiet exit. Pure text; the facts and the wording of each part stay the caller's constants.
 */
const MS = Object.freeze({ second: 1000, minute: 60_000, hour: 3_600_000, day: 86_400_000 })

export const WAKE_NOTICE = Object.freeze({
  /** Section labels, each starting its own line. */
  label: Object.freeze({ why: 'Why now: ', clears: 'Clears when: ', options: 'Options:', quiet: 'If nothing applies yet: ' }),
  /** Option letters, in order: a wake offers far fewer options than this. */
  letters: 'ABCDEFGHIJKLMNOPQRSTUVWXYZ',
  letterSeparator: '. ',
  lineSeparator: '\n',
  /** `ageText` units, largest first: each age shows its largest unit and, below a minute's precision, the next one. */
  age: Object.freeze({
    units: Object.freeze([
      Object.freeze({ ms: MS.day, suffix: 'd' }),
      Object.freeze({ ms: MS.hour, suffix: 'h' }),
      Object.freeze({ ms: MS.minute, suffix: 'm' }),
      Object.freeze({ ms: MS.second, suffix: 's' }),
    ]),
    joiner: ' ',
  }),
})

const N = WAKE_NOTICE

/**
 * A duration as Fishball reads it: its largest whole unit and the next one when not zero ("45s",
 * "12m", "3h 5m", "2d 4h"). Seconds show alone only below a minute. A negative or non-finite
 * duration (a remote clock ahead of this one) reads as no time at all: "0s".
 * @param {number} ms
 */
export function ageText(ms) {
  const units = N.age.units
  const whole = Number.isFinite(ms) && ms > 0 ? ms : 0
  const index = units.findIndex((unit) => whole >= unit.ms)
  if (index === -1) return 0 + units.at(-1).suffix
  const big = units[index]
  const parts = [Math.floor(whole / big.ms) + big.suffix]
  const next = units[index + 1]
  // Seconds are noise beside minutes and above: the next unit is shown only down to minutes.
  if (next !== undefined && next !== units.at(-1)) {
    const rest = Math.floor((whole % big.ms) / next.ms)
    if (rest > 0) parts.push(rest + next.suffix)
  }
  return parts.join(N.age.joiner)
}

/** `options` as lettered lines ("A. …"), each prefixed with `indent`. */
export const letteredOptions = (options, indent = '') => options.map((option, index) => indent + N.letters[index] + N.letterSeparator + option)

const given = (value) => value !== undefined && value !== null && value !== ''

/**
 * One wake notice. Every part is optional and left out when absent or empty, so a caller passes
 * only what applies now.
 * @param {object} parts
 * @param {string} [parts.headline] the source, how many items, the repeat count and the oldest age
 * @param {string} [parts.why] the concrete trigger of this wake
 * @param {string} [parts.clears] what ends it, and what ending the turn without acting does
 * @param {string[]} [parts.items] one (possibly multi-line) text per item, quoted data inside
 * @param {string[]} [parts.options] the options valid now, lettered in order
 * @param {string} [parts.quiet] the quiet exit, and when the wake comes back
 * @returns {string}
 */
export function wakeNotice({ headline, why, clears, items = [], options = [], quiet }) {
  return [
    ...(given(headline) ? [headline] : []),
    ...(given(why) ? [N.label.why + why] : []),
    ...(given(clears) ? [N.label.clears + clears] : []),
    ...items.filter(given),
    ...(options.length > 0 ? [N.label.options, ...letteredOptions(options)] : []),
    ...(given(quiet) ? [N.label.quiet + quiet] : []),
  ].join(N.lineSeparator)
}
