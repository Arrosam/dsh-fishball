/** Run identity, prompt reconciliation marker and receipt matching rules. Pure helpers. */
import { WatchContractError, WATCH_ERROR } from './errors.js'

export { WatchContractError }

const ISO = /^(\d{4})-(\d{2})-(\d{2})T(\d{2}):(\d{2}):(\d{2})(?:\.(\d{1,3}))?(Z|[+-]\d{2}:\d{2})$/
const WATCH_MARKER_PREFIX = '[fishball-watch] watch_id='
export const WATCH_ID_PATTERN = /^w_[A-Za-z0-9-]+$/

function invalidIdentity(field) {
  return new WatchContractError(WATCH_ERROR.scheduleMessageInvalidIdentity, field)
}

/** Normalize a host ISO timestamp (Z or numeric offset) to canonical UTC ISO with milliseconds. */
export function canonicalOccurrenceAt(value) {
  if (typeof value !== 'string') throw invalidIdentity('occurrence_at')
  const match = ISO.exec(value)
  if (!match) throw invalidIdentity('occurrence_at')
  const [, y, mo, d, h, mi, s, fraction = '', zone] = match
  const year = Number(y), month = Number(mo), day = Number(d)
  const hour = Number(h), minute = Number(mi), second = Number(s)
  const millisecond = Number(fraction.padEnd(3, '0'))
  if (month < 1 || month > 12 || day < 1 || hour > 23 || minute > 59 || second > 59) throw invalidIdentity('occurrence_at')
  const local = new Date(0)
  local.setUTCFullYear(year, month - 1, day)
  local.setUTCHours(hour, minute, second, millisecond)
  if (local.getUTCFullYear() !== year || local.getUTCMonth() !== month - 1 || local.getUTCDate() !== day
    || local.getUTCHours() !== hour || local.getUTCMinutes() !== minute || local.getUTCSeconds() !== second) {
    throw invalidIdentity('occurrence_at')
  }
  let offsetMs = 0
  if (zone !== 'Z') {
    const sign = zone[0] === '-' ? -1 : 1
    const zoneHour = Number(zone.slice(1, 3)), zoneMinute = Number(zone.slice(4, 6))
    if (zoneHour > 23 || zoneMinute > 59) throw invalidIdentity('occurrence_at')
    offsetMs = sign * (zoneHour * 60 + zoneMinute) * 60_000
  }
  const instant = new Date(local.getTime() - offsetMs)
  if (!Number.isFinite(instant.getTime())) throw invalidIdentity('occurrence_at')
  return instant.toISOString()
}

export const WATCH_RUN_IDENTITY = Object.freeze({
  fields: Object.freeze(['scheduleId', 'occurrenceAt']),
  key: (identity) => JSON.stringify([identity.scheduleId, identity.occurrenceAt]),
})

/** Run identity keyed by scheduleId + canonical occurrenceAt ISO (the host occurrence). */
export function watchRunIdentity({ scheduleId, occurrenceAt } = {}) {
  if (typeof scheduleId !== 'string' || scheduleId.trim() === '') throw invalidIdentity('schedule_id_json')
  const canonical = canonicalOccurrenceAt(occurrenceAt)
  return Object.freeze({ scheduleId, occurrenceAt: canonical, key: WATCH_RUN_IDENTITY.key({ scheduleId, occurrenceAt: canonical }) })
}

/** Stable first-line prompt marker the coordinator stores so catalog() can reconcile by watch id. */
export function watchPromptMarker(watchId) {
  if (typeof watchId !== 'string' || !WATCH_ID_PATTERN.test(watchId)) throw new WatchContractError(WATCH_ERROR.watchInvalidId, 'watchId')
  return `${WATCH_MARKER_PREFIX}${watchId}`
}

/** Only the first line is authoritative; marker-like text in owner instructions/note is ignored. */
export function parseWatchPromptMarker(prompt) {
  if (typeof prompt !== 'string') return null
  const first = prompt.split(/\r?\n/, 1)[0]
  if (!first.startsWith(WATCH_MARKER_PREFIX)) return null
  const id = first.slice(WATCH_MARKER_PREFIX.length)
  return WATCH_ID_PATTERN.test(id) ? id : null
}

/** A finish is accepted only for a history receipt for this session/message/occurrence. */
export function matchesWatchReceipt(receipt, { sessionId, messageId, occurrenceAt } = {}) {
  if (receipt === null || typeof receipt !== 'object' || Array.isArray(receipt)) return false
  if (typeof sessionId !== 'string' || sessionId.trim() === '') return false
  if (typeof messageId !== 'string' || messageId.trim() === '') return false
  if (typeof receipt.targetSessionId !== 'string' || receipt.targetSessionId !== sessionId) return false
  if (typeof receipt.messageId !== 'string' || receipt.messageId !== messageId) return false
  try {
    return canonicalOccurrenceAt(receipt.scheduledAt) === canonicalOccurrenceAt(occurrenceAt)
  } catch {
    return false
  }
}
