/**
 * The names of Fishball's reminder tools (src/manager/reminders.js, V3 F-WIRE): the schedule tool's
 * names, so the persona and the model's habits carry over from the main DSH. In its own module, with
 * no import, so the persona (src/persona.js) reads them
 * without loading DSH's host packages.
 */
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
