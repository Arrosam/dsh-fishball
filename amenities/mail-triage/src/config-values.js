import { formatterFor } from 'fishball-shared/wall-clock'

export const TIME = Object.freeze({ secondMs: 1_000, minuteMs: 60_000, dayMs: 86_400_000, debounceMs: 15_000, maxDebounceMs: 60_000, pollBackoffMaxMs: 900_000, modelProbeMs: 60_000, retryHeldMs: 3_600_000, operationMs: 30_000, retentionMs: 14 * 86_400_000, resetOverlapMs: 7 * 86_400_000 })
export const LIMITS = Object.freeze({ scope: 200, epochResetUids: 500, workPerTick: 10, dailyCalls: 1_000, batch: 10, rows: 10_000, evidence: 200, senderBytes: 254, subjectChars: 160, bodyBytes: 4_096, verdictBytes: 1_024, ruleBytes: 1_024, payloadBytes: 8_192, storeBytes: 16 * 1_048_576, uid: 0xffff_ffff })
export const SETTINGS = Object.freeze({ mode: 'shadow', host: 'imap.gmail.com', port: 993, mailbox: 'INBOX', pollIntervalSeconds: 30, minPollSeconds: 15, maxPollSeconds: 600, digestTime: '09:00' })
/** The row's name, also the pluginId and dedupe-key prefix of its core notices. */
export const PLUGIN_ID = 'fishball-mail-triage'
export const MODE = Object.freeze({ off: 'off', shadow: 'shadow', live: 'live' })
const validTime = /^(?:[01][0-9]|2[0-3]):[0-5][0-9]$/
const zoneName = /^(?:UTC|[A-Za-z_]+(?:\/[A-Za-z0-9_+\-]+)+)$/
const CONTROLS = /[\p{Cc}\p{Cf}]/u
const bad = (field) => { throw Object.assign(new TypeError('Invalid mail triage configuration: ' + field), { code: 'invalid-config', field }) }

// Shared checks of the package's plain data; each boundary passes its own limits.
export const isDue = (at, now) => at === null || at <= now
export const codedError = code => Object.assign(new Error(code), { code })
export const boundedInteger = (value, low = 0, high = Number.MAX_SAFE_INTEGER) => Number.isSafeInteger(value) && value >= low && value <= high
/** A non-empty, trimmed, control-free name: a login, route part, model id or catalog label. */
export const plainText = (value, maxChars = LIMITS.senderBytes) => typeof value === 'string' && value.length > 0 && value.length <= maxChars &&
  value.trim() === value && !CONTROLS.test(value)
/** A row is bound to a mailbox only with both a login and a credential reference. */
export const hasBinding = config => Boolean(config?.user && config?.credentialRef)
export const sameRoute = (a, b) => a?.provider === b?.provider && a?.model === b?.model

/** Plain, validated snapshot. No secrets or executable extension callbacks are config fields. */
export function normalizeConfig(value = {}) {
  const { mode = SETTINGS.mode, host = SETTINGS.host, port = SETTINGS.port, mailbox = SETTINGS.mailbox,
    user, credentialRef, pollIntervalSeconds = SETTINGS.pollIntervalSeconds, digestTime = SETTINGS.digestTime,
    timeZone, route: rawRoute, disclosure: rawDisclosure } = value
  // Schemastery projects omitted nested objects as empty records.
  const route = rawRoute && Object.keys(rawRoute).length === 0 ? undefined : rawRoute
  const disclosure = rawDisclosure && Object.keys(rawDisclosure).length === 0 ? undefined : rawDisclosure
  if (!Object.values(MODE).includes(mode)) bad('mode')
  if (!plainText(host) || !/^[A-Za-z0-9.-]+$/.test(host)) bad('host')
  if (!boundedInteger(port, 1, 65_535)) bad('port')
  if (mailbox !== SETTINGS.mailbox) bad('mailbox')
  if (user !== undefined && !plainText(user)) bad('user')
  if (credentialRef !== undefined && (typeof credentialRef !== 'string' || !/^[A-Za-z_][A-Za-z0-9_]*$/.test(credentialRef))) bad('credentialRef')
  if (!boundedInteger(pollIntervalSeconds, SETTINGS.minPollSeconds, SETTINGS.maxPollSeconds)) bad('pollIntervalSeconds')
  if (typeof digestTime !== 'string' || !validTime.test(digestTime)) bad('digestTime')
  if (timeZone !== undefined || mode === MODE.live || (mode === MODE.shadow && (value.mode !== undefined || hasBinding(value)))) {
    if (typeof timeZone !== 'string' || !zoneName.test(timeZone)) bad('timeZone')
    try { formatterFor(timeZone) } catch { bad('timeZone') }
  }
  if (route !== undefined && (!plainText(route?.provider) || !plainText(route?.model))) bad('route')
  if (disclosure !== undefined && (!plainText(disclosure?.destination) || disclosure.provider !== route?.provider || disclosure.model !== route?.model || route === undefined)) bad('disclosure')
  return Object.freeze({ mode, host, port, mailbox, user, credentialRef, pollIntervalSeconds, digestTime, timeZone,
    route: route && Object.freeze({ provider: route.provider, model: route.model }),
    disclosure: disclosure && Object.freeze({ provider: disclosure.provider, model: disclosure.model, destination: disclosure.destination }) })
}
