import Schema from '@deepseek-ai/schemastery'
import { LIMIT_FIELDS, SETTINGS } from './config-values.js'

// Not volatile, as the binding: a change re-applies the row. The Configure page shows them read-only with their defaults.
const DESCRIPTIONS = Object.freeze({
  bodyTokens: 'Estimated tokens of mail body one classification request may carry (the fixed prompt is not counted).',
  heldRetries: 'How often held mail (uncertain, insufficient evidence or invalid output) is classified again before it waits for the digest.',
  dailyCalls: 'Classification requests per day for newly arrived mail.',
  dailyRetryCalls: 'Classification requests per day for retries of held mail; retries never use the new-mail budget.',
})

export const Config = Schema.object({
  host: Schema.string().default(SETTINGS.host), port: Schema.natural().default(SETTINGS.port),
  mailbox: Schema.const(SETTINGS.mailbox).default(SETTINGS.mailbox), user: Schema.string(), credentialRef: Schema.string(),
  digestTime: Schema.string().default(SETTINGS.digestTime), timeZone: Schema.string(),
  modelTimeoutSeconds: Schema.natural().min(SETTINGS.minModelTimeoutSeconds).max(SETTINGS.maxModelTimeoutSeconds).default(SETTINGS.modelTimeoutSeconds),
  ...Object.fromEntries(Object.entries(LIMIT_FIELDS).map(([field, { defaultValue, min, max }]) =>
    [field, Schema.natural().min(min).max(max).default(defaultValue).description(DESCRIPTIONS[field])])),
})
