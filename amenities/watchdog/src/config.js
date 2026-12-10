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
 * Supervise new sessions (the owner, 2026-12-09: one switch, default on, replacing "supervise all
 * starts" and "default scope"): while on, Watchdog's own `session_start` shadows the connector's
 * (the built-in start plus a brief; src/supervise-all.js), so every session started with it is briefed. The field keeps its old name so a
 * profile's saved choice carries over; an unset one now reads as on. A saved `defaultScope` is no
 * longer a field: schemastery keeps unknown keys, so it may still sit in a parsed config, but it is
 * inert (DSH's settings service does not serve it and nothing reads it; the brief's scope is fixed).
 */
// No description: the owner writes the settings' words (no model-written UI text).
export const SUPERVISE_SETTING = Object.freeze({ field: 'superviseAllStarts', defaultValue: true })

export const Config = Schema.object({
  [MODEL_SETTING.field]: Schema.object({
    provider: Schema.string(),
    model: Schema.string(),
    reasoningEffort: Schema.string(),
  }).description(MODEL_SETTING.description).volatile(),
  ...Object.fromEntries(LIMITS.map(({ field, defaultValue, min, max, description }) => [
    field, Schema.natural().min(min).max(max).default(defaultValue).description(description).volatile(),
  ])),
  [SUPERVISE_SETTING.field]: Schema.boolean().default(SUPERVISE_SETTING.defaultValue).volatile(),
})
