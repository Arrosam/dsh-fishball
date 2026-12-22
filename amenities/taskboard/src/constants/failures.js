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
  /** How much of a give-up's reason a card and the manager's live view show; the notice has all of it. */
  shown: 200,
  /**
   * What a reason may not carry to a card or another session: absolute, home and Windows paths, and credentials. A URL
   * keeps its host. Masking errs on the side of hiding, so a word after "token:" goes too; a path with spaces keeps its
   * later words. The text comes from a model and is masked inside a board write, so every rule must be linear: no nested
   * repeats, and a bounded length wherever a failed match could be tried again from the next character.
   */
  mask: Object.freeze([
    Object.freeze({ pattern: /-----BEGIN [^-\n]{1,60}-----[\s\S]*?(?:-----END [^-\n]{1,60}-----|$)/g, text: '[credential]' }),
    Object.freeze({ pattern: /\bfile:\/\S*/gi, text: '[path]' }),
    Object.freeze({ pattern: /(?<=:\/\/)[^\s/@]+(?=@)/g, text: '[credential]' }),
    Object.freeze({ pattern: /\b(?:bearer|basic)\s{1,8}[\w.~+/=-]{8,}/gi, text: '[credential]' }),
    Object.freeze({ pattern: /\bcookie["']?\s{0,8}[:=：]\s{0,8}[^\n]+/gi, text: '[credential]' }),
    // name = value, whatever is around the name (DB_PASSWORD, access_token, x-api-key), quoted or not.
    Object.freeze({ pattern: /(?:password|passwd|passphrase|secret|token|api[ _-]?key|access[_-]?key|private[_-]?key|authorization|credential)[\w-]{0,40}["']?\s{0,8}[:=：]\s{0,8}(?:"[^"\n]{0,400}"|'[^'\n]{0,400}'|[^\s"',;，；。]+)/gi, text: '[credential]' }),
    Object.freeze({ pattern: /(?:password|passwd|passphrase)\s{1,8}is\s{1,8}[^\s"',;，；。]+/gi, text: '[credential]' }),
    Object.freeze({ pattern: /(?:密码|口令|令牌|密钥|私钥|凭据|凭证)\s{0,8}(?:[:：=]|是|为)\s{0,8}(?:"[^"\n]{0,400}"|[^\s"',;，；。]+)/g, text: '[credential]' }),
    Object.freeze({ pattern: /(?<!\S)--[\w-]{0,40}(?:password|passwd|token|secret|key)[\s=]{1,8}[^\s"',;]+/gi, text: '[credential]' }),
    Object.freeze({ pattern: /\b(?:(?:sk|pk|rk)[-_]|gh[opsu]_|github_pat_|xox[abprs]-|glpat-|AKIA|AIza|eyJ)[\w-]{12,}(?:\.[\w-]+)*/g, text: '[credential]' }),
    Object.freeze({ pattern: /\b[A-Za-z0-9+_]{40,}={0,2}/g, text: '[credential]' }),
    Object.freeze({ pattern: /(?<![\w/.~$}-])(?:~[\w.-]{0,40}|\$HOME|\$\{HOME\})\/[^\s"'`<>|;,()]*/g, text: '[path]' }),
    Object.freeze({ pattern: /(?<![\w/.~$}-])\/(?!\/)[^\s"'`<>|;,()]*\/[^\s"'`<>|;,()]*/g, text: '[path]' }),
    Object.freeze({ pattern: /\b[A-Za-z]:[\\/](?!\/)[^\s"'`<>|;,()]+|\\\\[^\s"'`<>|;,()]+/g, text: '[path]' }),
  ]),
})
