/**
 * Pre-queue occurrences of Fishball's retired reminder engine (DESIGN §41.3, F01). Only that engine
 * stamped a scheduled message with its own `fbr_` message id (the shared decoder's
 * `ref.occurrenceId`); DSH's native schedules and schedule change notices carry no such stamp.
 * Recognised from the message alone, so inbox recovery and direct-reply replay never open the old
 * store. Data-only, so main/ and direct-reply.js read it without loading host packages.
 */
import { decodeWakeSource, WAKE_ORIGIN } from 'fishball-shared/wake-source'

const LEGACY_SCHEDULE = Object.freeze({ messageIdPrefix: 'fbr_' })

/** Whether a decoded wake item is a stamped pre-queue Fishball occurrence. */
export function isLegacyScheduleItem(item) {
  return item.origin === WAKE_ORIGIN.schedule && item.legacy === true
    && item.ref?.occurrenceId?.startsWith(LEGACY_SCHEDULE.messageIdPrefix) === true
}

/** Whether a session message is a stamped pre-queue Fishball occurrence. */
export function isLegacyScheduleOccurrence(message) {
  return decodeWakeSource(message).some(isLegacyScheduleItem)
}
