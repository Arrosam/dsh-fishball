/**
 * Watchdog's settings. `model` selects the model Watchdog's side sessions run on (independent of
 * DSH's default model); while unset, Watchdog stays disabled. `minCheckIntervalSeconds` is the
 * notes' row (§3: default 1740, inclusive 60–86400; one timer per supervised session, a refine
 * never moves it). The read and judgement bounds are the withdrawn Fishball design's rows
 * (fishball-watchdog src/config.js: readMaxMessages, readMaxBytes, checkTimeoutSeconds), kept as
 * they were. `judgeReasonMaxChars` bounds the judge's reason wherever it is sent (judgement.js).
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
  // Default 1000: the user's value (review 2026-12-08 finding 1). The bounds are this change's choice:
  // at least a sentence, and at most 1500 code points (≤ 6000 UTF-8 bytes of ordinary text) so the
  // drift event that carries the reason stays under the connector's 8 KiB contributed-event payload
  // limit for any ordinary reason (heavy JSON escaping, e.g. many control characters, could still
  // exceed it; the event is then refused and logged, and the stop itself still happens).
  ['judgeReasonMaxChars', 1000, 100, 1500, 'Most characters of the judge\'s reason passed to the supervised session (on a reject) and to the manager; a longer reason is cut.'],
].map(([field, defaultValue, min, max, description]) => Object.freeze({ field, defaultValue, min, max, description })))

/**
 * Supervise every start (the owner's decision, 方案 B): while `superviseAllStarts` is on, every
 * session started with the connector's `session_start` is briefed with a purpose taken from its
 * title and message and `defaultScope` as its scope (src/supervise-all.js).
 */
// No description: the owner writes the settings' words (no model-written UI text).
export const SUPERVISE_SETTING = Object.freeze({
  enabled: Object.freeze({ field: 'superviseAllStarts', defaultValue: false }),
  scope: Object.freeze({ field: 'defaultScope', defaultValue: '' }),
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
  [SUPERVISE_SETTING.enabled.field]: Schema.boolean().default(SUPERVISE_SETTING.enabled.defaultValue).volatile(),
  [SUPERVISE_SETTING.scope.field]: Schema.string().default(SUPERVISE_SETTING.scope.defaultValue).volatile(),
})
