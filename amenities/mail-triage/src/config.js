import Schema from '@deepseek-ai/schemastery'
import { SETTINGS } from './config-values.js'

export const Config = Schema.object({
  host: Schema.string().default(SETTINGS.host), port: Schema.natural().default(SETTINGS.port),
  mailbox: Schema.const(SETTINGS.mailbox).default(SETTINGS.mailbox), user: Schema.string(), credentialRef: Schema.string(),
  pollIntervalSeconds: Schema.natural().min(SETTINGS.minPollSeconds).max(SETTINGS.maxPollSeconds).default(SETTINGS.pollIntervalSeconds),
  digestTime: Schema.string().default(SETTINGS.digestTime), timeZone: Schema.string(),
  modelTimeoutSeconds: Schema.natural().min(SETTINGS.minModelTimeoutSeconds).max(SETTINGS.maxModelTimeoutSeconds).default(SETTINGS.modelTimeoutSeconds),
})
