/** JSON Schemas for the two untrusted Watch payload boundaries (slice A/B validate with them). */
import { WATCH_CADENCES, WATCH_LIMITS, WATCH_SOURCE_REF_PATTERN, WATCH_SCHEMA_VERSION } from './constants.js'

const DIALECT = 'https://json-schema.org/draft/2020-12/schema'
const nonblankText = (maxLength) => ({ type: 'string', minLength: 1, maxLength, pattern: '\\S' })
const sourceRef = { type: 'string', pattern: WATCH_SOURCE_REF_PATTERN }
const sourceRefs = { type: 'array', minItems: 1, uniqueItems: true, items: sourceRef }
const closed = (properties, required) => ({ type: 'object', additionalProperties: false, required, properties })
const nonblank = { type: 'string', minLength: 1, pattern: '\\S' }
const wholeHour = { type: 'string', pattern: '^(?:[01][0-9]|2[0-3]):00$' }
const calendarDate = { type: 'string', pattern: '^\\d{4}-\\d{2}-\\d{2}$' }

export const WATCH_V2_INPUT_SCHEMA = Object.freeze({
  $schema: DIALECT,
  title: 'Fishball Watch v2 input',
  ...closed({
    schema: { const: WATCH_SCHEMA_VERSION },
    schedule: closed({
      frequency: closed({ everyMinutes: { type: 'integer', enum: [...WATCH_CADENCES] } }, ['everyMinutes']),
      // Same local day, start < end is domain validation (JSON Schema cannot compare HH:MM here).
      window: closed({ start: wholeHour, end: wholeHour }, ['start', 'end']),
      timeZone: nonblank,
    }, ['frequency', 'window', 'timeZone']),
    waitFor: nonblankText(WATCH_LIMITS.instructionChars),
    lookIn: closed({ sources: sourceRefs, guidance: nonblankText(WATCH_LIMITS.instructionChars) }, ['sources']),
    replyCriteria: nonblankText(WATCH_LIMITS.instructionChars),
    stop: {
      ...closed({
        whenReplyReceived: { const: true },
        whenTaskClosed: { type: 'string', pattern: '^t_[A-Za-z0-9-]+$' },
        notAfter: closed({ date: calendarDate }, ['date']),
      }, []),
      anyOf: [
        { required: ['whenReplyReceived'] },
        { required: ['whenTaskClosed'] },
        { required: ['notAfter'] },
      ],
    },
  }, ['schema', 'schedule', 'waitFor', 'lookIn', 'replyCriteria', 'stop']),
})

const reply = closed({
  source: sourceRef,
  conversation: nonblankText(WATCH_LIMITS.instructionChars),
  sender: nonblankText(WATCH_LIMITS.instructionChars),
  receivedAt: { type: 'string', format: 'date-time' },
  excerpt: nonblankText(WATCH_LIMITS.excerptChars),
  evidence: nonblankText(WATCH_LIMITS.instructionChars),
}, ['source', 'conversation', 'sender', 'excerpt', 'evidence'])

/** Model-reported finish result; host validates selected-source membership/coverage separately. */
export const WATCH_FINISH_RESULT_SCHEMA = Object.freeze({
  $schema: DIALECT,
  title: 'Fishball watch_finish result',
  oneOf: [
    closed({ status: { const: 'found' }, reply, coverage: sourceRefs }, ['status', 'reply', 'coverage']),
    closed({ status: { const: 'none' }, coverage: sourceRefs }, ['status', 'coverage']),
    closed({ status: { const: 'unavailable' }, unavailable: sourceRefs, reason: nonblankText(WATCH_LIMITS.instructionChars) }, ['status', 'unavailable', 'reason']),
  ],
})
