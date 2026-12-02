import Schema from '@deepseek-ai/schemastery'
import { MODE, SETTINGS } from './config-values.js'

const routeFields = { provider: Schema.string(), model: Schema.string() }
export const Config = Schema.object({
  mode: Schema.union(Object.values(MODE)).default(SETTINGS.mode),
  host: Schema.string().default(SETTINGS.host), port: Schema.natural().default(SETTINGS.port),
  mailbox: Schema.const(SETTINGS.mailbox).default(SETTINGS.mailbox), user: Schema.string(), credentialRef: Schema.string(),
  pollIntervalSeconds: Schema.natural().min(SETTINGS.minPollSeconds).max(SETTINGS.maxPollSeconds).default(SETTINGS.pollIntervalSeconds),
  digestTime: Schema.string().default(SETTINGS.digestTime), timeZone: Schema.string(),
  route: Schema.object(routeFields),
  disclosure: Schema.object({ ...routeFields, destination: Schema.string() }),
})
