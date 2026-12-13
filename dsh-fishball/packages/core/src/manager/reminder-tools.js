/**
 * The names of Fishball's reminder tools (src/manager/reminders.js, V3 F-WIRE): the schedule tool's
 * names, so the persona and the model's habits carry over from the main DSH, and the identity of a
 * reminder occurrence in core's wake queue. In its own module, importing only fishball-shared's
 * data-only wake-source, so the persona (src/persona.js) and the queue's readers read them without
 * loading DSH's host packages.
 */
import { WAKE_ORIGIN } from 'fishball-shared/wake-source'

export const TOOL = Object.freeze({
  create: 'schedule_create',
  list: 'schedule_list',
  update: 'schedule_update',
  delete: 'schedule_delete',
})

/** Preserve DSH's native Reminder presentation; bare schedule also covers change context. */
export const REMINDER_SOURCE = 'schedule'
const OCCURRENCE = Object.freeze({ field: 'fishballOccurrence', messageIdPrefix: 'fbr_' })

/** Only our scheduler stamps the occurrence's existing message identity at delivery. */
export const REMINDER_OCCURRENCE = Object.freeze({
  messageIdPrefix: OCCURRENCE.messageIdPrefix,
  source: (messageId) => ({ kind: REMINDER_SOURCE, [OCCURRENCE.field]: messageId }),
  matches: (message) => message?.source?.kind === REMINDER_SOURCE
    && typeof message.id === 'string' && message.id.startsWith(OCCURRENCE.messageIdPrefix)
    && message.source[OCCURRENCE.field] === message.id,
})
/**
 * A reminder occurrence as a wake-queue event (docs/design/wake-queue, card F; ARCH "Source
 * contracts"): origin `schedule`, producer `REMINDER_SOURCE` (the word legacy history decodes as
 * a schedule item too), keyed by its owning session and occurrence id (its durable
 * `pending.messageId`, still `fbr_`-prefixed so a migration matches old occurrences), and a ref
 * naming the reminder and the occurrence, which is what the queue hands back to check and settle it.
 */
export const REMINDER_WAKE = Object.freeze({
  origin: WAKE_ORIGIN.schedule,
  source: REMINDER_SOURCE,
  key: (sessionId, occurrenceId) => `${sessionId}:${occurrenceId}`,
  ref: (reminderId, occurrenceId) => Object.freeze({ reminderId, occurrenceId }),
  /** How a settled occurrence ended: admitted by the session (delivered), or dropped (an owner Stop of its claiming turn, a removal). */
  outcome: Object.freeze({ admitted: 'admitted', dropped: 'dropped' }),
})
