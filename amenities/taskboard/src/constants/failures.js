/**
 * What can leave an open task without a working lead (failures.js). A task has one incident at a time and its manager one
 * notice of it (owner, 2026-12-23).
 */
/** Chinese punctuation: like a space or a quote it ends a path or a value, so the sentence around it stays readable. */
const CJK_END = '，。；：、！？（）「」『』《》【】“”‘’…'
/** What a path goes on with. */
const IN_PATH = `[^\\s"'\`<>|;,()${CJK_END}]`
/** A credential's name in English, alone or in another one (DB_PASSWORD). `pass` only so (DB_PASS): a test result says "pass: 12". */
const NAME = 'password|passwd|passphrase|passcode|pwd|(?<=[_-])pass|secret|token|api[ _-]?key|access[_-]?key|private[_-]?key|authorization|credential'
/** The next word has a digit, as a secret has and "required", "expired" or "JWT" has not. */
const WITH_DIGIT = '(?=[!-~]{0,80}\\d)'
/** Where a machine's own files are: such a path is hidden even where an API's ("GET /api/v1/orders") is not. */
const HOST_ROOTS = 'Users|home|root|Volumes|private|var|tmp|etc|opt|usr|mnt|srv|Library|Applications'
/** An unquoted value after a credential's name. */
const VALUE = `[^\\s"',;${CJK_END}]`
/** A value after the words 是 / 为, which go on in Chinese far more often than they name one: ASCII, three characters or more. */
const ASCII_VALUE = '[!#-&*-+\\--:<-~]{3,}'
const QUOTED = '"[^"\\n]{0,400}"|\'[^\'\\n]{0,400}\'|“[^”\\n]{0,400}”|‘[^’\\n]{0,400}’|「[^」\\n]{0,400}」'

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
    Object.freeze({ pattern: new RegExp(`\\bfile:/[^\\s${CJK_END}]*`, 'gi'), text: '[path]' }),
    Object.freeze({ pattern: /(?<=:\/\/)[^\s/@]+(?=@)/g, text: '[credential]' }),
    Object.freeze({ pattern: /\b(?:bearer|basic)\s{1,8}[\w.~+/=-]{8,}/gi, text: '[credential]' }),
    Object.freeze({ pattern: new RegExp(`\\bcookie["']?\\s{0,8}[:=：]\\s{0,8}[^\\n${CJK_END}]+`, 'gi'), text: '[credential]' }),
    // name = value, whatever is around the name (DB_PASSWORD, access_token, x-api-key), quoted or not.
    Object.freeze({ pattern: new RegExp(`(?:${NAME})[\\w-]{0,40}["']?\\s{0,8}[:=：]\\s{0,8}(?:(?:token|apikey|digest|negotiate)\\s{1,8})?(?:${QUOTED}|${VALUE}+)`, 'gi'), text: '[credential]' }),
    Object.freeze({ pattern: new RegExp(`(?:${NAME})[\\w-]{0,40}["'\`]?(?:\\s{1,8}is\\s{1,8}|\\s{0,8}[是为]\\s{0,8})["'\`]?${WITH_DIGIT}${VALUE}+`, 'gi'), text: '[credential]' }),
    Object.freeze({ pattern: new RegExp(`(?:密码|口令|令牌|密钥|私钥|凭据|凭证)\\s{0,8}(?:(?:是|为)?\\s{0,8}[:：=]\\s{0,8}(?:${QUOTED}|${VALUE}+)|(?:是|为)\\s{0,8}(?:${QUOTED}|${ASCII_VALUE}))`, 'g'), text: '[credential]' }),
    Object.freeze({ pattern: new RegExp(`(?<!\\S)--[\\w-]{0,40}(?:password|passwd|token|secret|key)[\\s=]{1,8}${VALUE}+`, 'gi'), text: '[credential]' }),
    Object.freeze({ pattern: /\b(?:(?:sk|pk|rk)[-_]|gh[opsu]_|github_pat_|xox[abprs]-|glpat-|AKIA|AIza|eyJ)[\w-]{12,}(?:\.[\w-]+)*/g, text: '[credential]' }),
    // Not a long name: snake_case, CONSTANT_CASE, or letters alone (a test, a constant, a method).
    Object.freeze({ pattern: /\b(?![a-z0-9]+(?:_[a-z0-9]+){2})(?![A-Z0-9]+(?:_[A-Z0-9]+){2})(?=[A-Za-z0-9+_]{0,60}\d)[A-Za-z0-9+_]{40,}={0,2}/g, text: '[credential]' }),
    Object.freeze({ pattern: new RegExp(`(?<![\\w/.~$}-])(?:~[\\w.-]{0,40}|\\$HOME|\\$\\{HOME\\})/${IN_PATH}*`, 'g'), text: '[path]' }),
    Object.freeze({ pattern: new RegExp(`(?<![\\w/.~$}-])(?:(?=/(?:${HOST_ROOTS})/)|(?<!(?:接口|路由|GET|POST|PUT|PATCH|DELETE|HEAD)\\s{0,3}))/(?!/)${IN_PATH}*/${IN_PATH}*`, 'g'), text: '[path]' }),
    Object.freeze({ pattern: new RegExp(`\\b[A-Za-z]:[\\\\/](?!/)${IN_PATH}+|\\\\\\\\${IN_PATH}+`, 'g'), text: '[path]' }),
  ]),
})
