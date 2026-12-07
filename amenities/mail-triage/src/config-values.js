import { formatterFor } from 'fishball-shared/wall-clock'

export const TIME = Object.freeze({ secondMs: 1_000, minuteMs: 60_000, dayMs: 86_400_000, debounceMs: 15_000, maxDebounceMs: 60_000, reconnectMs: 30_000, reconnectMaxMs: 900_000, tickRetryMs: 30_000, modelProbeMs: 60_000, retryHeldMs: 3_600_000, operationMs: 30_000, retentionMs: 14 * 86_400_000, resetOverlapMs: 7 * 86_400_000 })
export const LIMITS = Object.freeze({ scope: 200, epochResetUids: 500, workPerTick: 10, batch: 10, rows: 10_000, evidence: 200, senderBytes: 254, subjectChars: 160, verdictBytes: 1_024, ruleBytes: 1_024, payloadBytes: 8_192, storeBytes: 16 * 1_048_576, uid: 0xffff_ffff })
/**
 * The classifier's behaviour limits: row config fields (src/config.js), shown with their defaults on the Configure page.
 * - bodyTokens: the body excerpt one classification request may carry, in estimated tokens (design §2's ~2,000-token
 *   cap). The fixed system prompt, the framing and the bounded sender, subject and criteria are not counted against it.
 *   Its maximum keeps the decoded excerpt (bodyTokens × TOKENS.maxBytesPerToken bytes) inside imap.js's 64 KiB wire read.
 * - heldRetries: how often a held row (uncertain, insufficient evidence or invalid output) is classified again before it
 *   is parked for the digest or a piggyback slot.
 * - dailyCalls / dailyRetryCalls: the daily request budgets of fresh mail (a row's first request) and of retries; a retry
 *   never draws on the fresh budget.
 */
export const LIMIT_FIELDS = Object.freeze({
  bodyTokens: Object.freeze({ defaultValue: 2_000, min: 100, max: 16_000 }),
  heldRetries: Object.freeze({ defaultValue: 3, min: 0, max: 100 }),
  dailyCalls: Object.freeze({ defaultValue: 1_000, min: 1, max: 100_000 }),
  dailyRetryCalls: Object.freeze({ defaultValue: 200, min: 0, max: 100_000 }),
})
/**
 * The token estimate behind bodyTokens. No tokenizer exists for an arbitrary provider's model, so this is a conservative
 * heuristic: 4 ASCII characters per token (typical BPE on English text) and one token per non-ASCII code point (CJK and
 * emoji take at least one token each in common tokenizers). A token so counted is never more than 4 UTF-8 bytes.
 */
export const TOKENS = Object.freeze({ asciiCharsPerToken: 4, maxBytesPerToken: 4, asciiMax: 0x7f })
/** Counts `text`'s code points into `tally` ({ascii, other}); read the estimate with tokenCount. */
export function tokenTally(text, tally = { ascii: 0, other: 0 }) {
  for (const point of text) {
    if (point.codePointAt(0) <= TOKENS.asciiMax) tally.ascii++
    else tally.other++
  }
  return tally
}
export const tokenCount = ({ ascii, other }) => Math.ceil(ascii / TOKENS.asciiCharsPerToken) + other
export const estimateTokens = text => tokenCount(tokenTally(text))
/** A limit of a normalized config, or its default when a caller passes none (a headless or unbound row). */
export const limitOf = (config, field) => config?.[field] ?? LIMIT_FIELDS[field].defaultValue
/** The decoded body text worth reading for one request: more could never fit the token budget. */
export const bodyTextBytes = config => limitOf(config, 'bodyTokens') * TOKENS.maxBytesPerToken
// 25535 s is a deliberately unreachable ceiling (owner): a slow local model is the owner's choice, not a cap.
export const SETTINGS = Object.freeze({ host: 'imap.gmail.com', port: 993, mailbox: 'INBOX', digestTime: '09:00',
  modelTimeoutSeconds: 120, minModelTimeoutSeconds: 5, maxModelTimeoutSeconds: 25_535, budgetZone: 'UTC' })
/** The row's name, also the pluginId and dedupe-key prefix of its core notices. */
export const PLUGIN_ID = 'fishball-mail-triage'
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
// Legacy row keys (mode, route, disclosure, pollIntervalSeconds) are ignored: only the owner's saved switch turns
// triage on, and mail is read as it arrives, not on an interval.
export function normalizeConfig(value = {}) {
  const { host = SETTINGS.host, port = SETTINGS.port, mailbox = SETTINGS.mailbox, user, credentialRef,
    digestTime = SETTINGS.digestTime, timeZone,
    modelTimeoutSeconds = SETTINGS.modelTimeoutSeconds } = value
  const limits = Object.fromEntries(Object.entries(LIMIT_FIELDS).map(([field, { defaultValue, min, max }]) => {
    const limit = value[field] ?? defaultValue
    if (!boundedInteger(limit, min, max)) bad(field)
    return [field, limit]
  }))
  if (!plainText(host) || !/^[A-Za-z0-9.-]+$/.test(host)) bad('host')
  if (!boundedInteger(port, 1, 65_535)) bad('port')
  if (mailbox !== SETTINGS.mailbox) bad('mailbox')
  if (user !== undefined && !plainText(user)) bad('user')
  if (credentialRef !== undefined && (typeof credentialRef !== 'string' || !/^[A-Za-z_][A-Za-z0-9_]*$/.test(credentialRef))) bad('credentialRef')
  if (typeof digestTime !== 'string' || !validTime.test(digestTime)) bad('digestTime')
  if (!boundedInteger(modelTimeoutSeconds, SETTINGS.minModelTimeoutSeconds, SETTINGS.maxModelTimeoutSeconds)) bad('modelTimeoutSeconds')
  // The zone serves only the digest (and the budget's date), so it is checked only when given.
  if (timeZone !== undefined) {
    if (typeof timeZone !== 'string' || !zoneName.test(timeZone)) bad('timeZone')
    try { formatterFor(timeZone) } catch { bad('timeZone') }
  }
  return Object.freeze({ host, port, mailbox, user, credentialRef, digestTime, timeZone, modelTimeoutSeconds, ...limits })
}
