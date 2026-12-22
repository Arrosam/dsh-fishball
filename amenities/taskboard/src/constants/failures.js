/**
 * What can leave an open task without a working lead (failures.js). A task has one incident at a time and its manager one
 * notice of it (owner, 2026-12-23).
 */
export const FAILURE = Object.freeze({
  cause: Object.freeze({
    /** Its Session could not be started (handoff.js). */
    start: 'start',
    /** Its Session's turn ended with an error or was cut, by nobody's stop. */
    turn: 'turn',
    /** Its Session gave the task up (taskboard_give_up_own). */
    giveUp: 'give-up',
    /** Its Session was reminded STALL.taskReminders times in vain (stall.js). */
    unhandled: 'unhandled',
    /** Its Session's turn was cut for a close of the task that then did not go through. */
    closing: 'closing',
  }),
  /** The most characters of a give-up's reason and of its progress. */
  chars: 4000,
  /**
   * What a reason may not carry to a card or another session: absolute, home and Windows paths, and credentials. A URL
   * keeps its host. Masking errs on the side of hiding.
   */
  mask: Object.freeze([
    Object.freeze({ pattern: /\bfile:\/\/\S+/gi, text: '[path]' }),
    Object.freeze({ pattern: /(?<=:\/\/)[^\s/@]+(?=@)/g, text: '[credential]' }),
    Object.freeze({ pattern: /\b(?:bearer|basic)\s+[\w.~+/=-]{8,}/gi, text: '[credential]' }),
    Object.freeze({ pattern: /\b(?:password|passwd|secret|token|api[ _-]?key|authorization|credential)s?\b["']?\s*[:=]\s*["']?[^\s"',;]+/gi, text: '[credential]' }),
    Object.freeze({ pattern: /\b(?:sk|pk|gh[opsu]|github_pat|xox[abprs]|glpat|AKIA|AIza|eyJ)[\w-]{12,}(?:\.[\w-]+)*/g, text: '[credential]' }),
    Object.freeze({ pattern: /\b[A-Za-z0-9+_]{40,}={0,2}/g, text: '[credential]' }),
    Object.freeze({ pattern: /(?<![\w:/.~-])(?:~|\/)(?:\/?[^\s"'`<>|:;,()]+)*\/[^\s"'`<>|:;,()]*/g, text: '[path]' }),
    Object.freeze({ pattern: /\b[A-Za-z]:[\\/](?!\/)[^\s"'`<>|;,()]+|\\\\[^\s"'`<>|;,()]+/g, text: '[path]' }),
  ]),
})
