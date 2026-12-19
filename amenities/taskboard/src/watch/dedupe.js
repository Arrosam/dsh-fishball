/** Canonical reply fingerprint and bounded Watch dedupe ledger. Pure. */
import { createHash } from 'node:crypto'
import { WATCH_LIMITS } from './constants.js'

const REPLY_FINGERPRINT = Object.freeze({
  version: 'fishball-watch-reply-v1',
  trusted: 'trusted',
  fallback: 'fallback',
  prefix: 'sha256:',
  whitespace: /\s+/gu,
})

/** Trim, NFC and collapse whitespace. */
export const normalizeText = (value) => (typeof value === 'string' ? value.normalize('NFC').trim().replace(REPLY_FINGERPRINT.whitespace, ' ') : '')
export const normalizeConversation = normalizeText
/** Lowercase the email address inside a sender string while preserving a display name. */
export function normalizeSender(value) {
  const text = normalizeText(value)
  const angle = /<([^<>]+)>/u.exec(text)
  if (angle) return text.slice(0, angle.index) + '<' + angle[1].trim().toLowerCase() + '>' + text.slice(angle.index + angle[0].length)
  return text.includes('@') ? text.toLowerCase() : text
}

/** Stable provider message/thread id embedded in evidence, when the connector exposed one. */
export function trustedMessageId(evidence) {
  const text = normalizeText(evidence)
  if (!text) return ''
  const keyed = /(?:message[-_ ]?id|message_id|thread[-_ ]?id|thread_id|provider[-_ ]?id)\s*[:=]\s*<?([^\s>,;]+)>?/iu.exec(text)
  if (keyed) return keyed[1]
  const bracketed = /<([^<>\s]+@[^<>\s]+)>/u.exec(text)
  return bracketed ? bracketed[1] : ''
}

/** Normalized received-at minute (UTC) for the fallback identity. */
export function receivedAtMinute(value) {
  if (typeof value !== 'string' || value.trim() === '') return ''
  const ms = Date.parse(value)
  if (!Number.isFinite(ms)) return normalizeText(value)
  return new Date(ms).toISOString().slice(0, 16)
}

/**
 * Fingerprint a reply: sha256(source connection + trusted provider id) when evidence carries a
 * stable id, else the bounded fallback tuple with normalized conversation/sender/minute/excerpt.
 */
export function fingerprintReply(reply = {}) {
  const source = normalizeText(reply.source)
  const trustedId = trustedMessageId(reply.evidence)
  const canonical = trustedId !== ''
    ? [REPLY_FINGERPRINT.version, REPLY_FINGERPRINT.trusted, source, trustedId]
    : [
        REPLY_FINGERPRINT.version, REPLY_FINGERPRINT.fallback, source,
        normalizeConversation(reply.conversation), normalizeSender(reply.sender),
        receivedAtMinute(reply.receivedAt), normalizeText(reply.excerpt),
      ]
  const digest = createHash('sha256').update(JSON.stringify(canonical), 'utf8').digest('hex')
  return REPLY_FINGERPRINT.prefix + digest
}

/** Whether a fingerprint is already notified or awaiting notification delivery. */
export function isDuplicateFingerprint(watch, fingerprint) {
  if (typeof fingerprint !== 'string' || fingerprint === '') return false
  if (Array.isArray(watch?.notified) && watch.notified.some((entry) => entry?.fingerprint === fingerprint)) return true
  return watch?.pending?.notification?.fingerprint === fingerprint
}

/** Append one notified fingerprint, keeping the latest WATCH_LIMITS.notifiedFingerprints. */
export function notifyFingerprint(notified, entry, limit = WATCH_LIMITS.notifiedFingerprints) {
  const list = Array.isArray(notified) ? notified : []
  if (list.some((item) => item?.fingerprint === entry.fingerprint)) return list
  return [...list, entry].slice(-limit)
}

/** Find the run summary that carried a fingerprint. */
export function runForFingerprint(watch, fingerprint) {
  if (Array.isArray(watch?.runs)) {
    const found = watch.runs.find((run) => run?.reply?.fingerprint === fingerprint)
    if (found) return found
  }
  return watch?.lastRun?.reply?.fingerprint === fingerprint ? watch.lastRun : undefined
}

export const replyFingerprint = fingerprintReply
