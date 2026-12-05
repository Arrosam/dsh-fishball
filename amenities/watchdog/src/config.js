/**
 * Watchdog's settings. `model` selects the model Watchdog's side sessions run on (independent of
 * DSH's default model); while unset, Watchdog stays disabled. `minCheckIntervalSeconds` is the
 * notes' row (§3: default 1740, inclusive 60–86400; one timer per supervised session, a refine
 * never moves it). The read and judgement bounds are the withdrawn Fishball design's rows
 * (fishball-watchdog src/config.js: readMaxMessages, readMaxBytes, checkTimeoutSeconds), kept as
 * they were.
 *
 * Every field is `.volatile()`: DSH's settings service serves and writes only volatile fields, so
 * this is what puts them on the row's settings page. index.js reads a plain snapshot at apply and
 * re-applies on a live change (dsh-connector-shared/live-settings), so the core still sees plain
 * values. `model`'s sub-fields are optional in the schema so an absent `model` parses cleanly
 * (schemastery applies required object fields even to an absent object); completeness is enforced
 * by `readModelSelection` in `src/model.js`.
 */
import Schema from '@deepseek-ai/schemastery'

export const MODEL_SETTING = Object.freeze({
  field: 'model',
  description: 'Model used for Watchdog judgements. Watchdog is disabled while unset.',
})

export const LIMITS = Object.freeze([
  ['minCheckIntervalSeconds', 1740, 60, 86_400, 'Seconds between two patrol checks of one supervised session.'],
  ['readMaxMessages', 8, 1, 100, 'Most new messages one judgement reads; the connector\'s caps still apply.'],
  ['readMaxBytes', 8192, 1024, 1_048_576, 'Most UTF-8 bytes of new messages one judgement reads.'],
  ['checkTimeoutSeconds', 120, 30, 900, 'How long one judgement may take; a late one passes the request to the manager.'],
].map(([field, defaultValue, min, max, description]) => Object.freeze({ field, defaultValue, min, max, description })))

/**
 * Supervise every start (the owner's decision, 方案 B): while `superviseAllStarts` is on, every
 * session started with the connector's `session_start` is briefed with a purpose taken from its
 * title and message and `defaultScope` as its scope (src/supervise-all.js).
 */
export const SUPERVISE_SETTING = Object.freeze({
  enabled: Object.freeze({ field: 'superviseAllStarts', defaultValue: false, description: 'Supervise every session started with session_start. Its purpose is taken from the session\'s title and first message.' }),
  scope: Object.freeze({ field: 'defaultScope', defaultValue: '', description: 'Approvable scope of those sessions. Empty: every permission request goes to the manager.' }),
})

export const Config = Schema.object({
  [MODEL_SETTING.field]: Schema.object({
    provider: Schema.string(),
    model: Schema.string(),
    reasoningEffort: Schema.string(),
  }).description(MODEL_SETTING.description).volatile(),
  ...Object.fromEntries(LIMITS.map(({ field, defaultValue, min, max, description }) => [
    field, Schema.natural().min(min).max(max).default(defaultValue).description(description).volatile(),
  ])),
  [SUPERVISE_SETTING.enabled.field]: Schema.boolean().default(SUPERVISE_SETTING.enabled.defaultValue).description(SUPERVISE_SETTING.enabled.description).volatile(),
  [SUPERVISE_SETTING.scope.field]: Schema.string().default(SUPERVISE_SETTING.scope.defaultValue).description(SUPERVISE_SETTING.scope.description).volatile(),
})
