/** Fixed host-format fixtures (derived from spike/evidence.json; no secrets). */
const SCHEDULE_ID = 'schedule-21281e85-bbbc-404f-9d01-32f7cc6cbc9a'
const OCCURRENCE_AT = '2026-12-19T12:51:54.000Z'
const MESSAGE_ID = '39c2d749-2d61-4ec8-8615-2d5479765195'
const SESSION_ID = 'session-1ac560b0-1aee-43f8-b550-b4ff6381edac'
const PROMPT = 'Spike scheduled Watch check. watch_id=w_spike_fast_marker. Return watch_finish with status none.'
const HEADER = ['[SCHEDULE REMINDER]', 'This is a scheduled message from the user']
const lines = (scheduleId, occurrenceAt, prompt) => [
  ...HEADER,
  `schedule_id_json: ${JSON.stringify(scheduleId)}`,
  `occurrence_at: ${occurrenceAt}`,
  `reminder_prompt_json: ${JSON.stringify(prompt)}`,
]
const text = lines(SCHEDULE_ID, OCCURRENCE_AT, PROMPT).join('\n')

export const WATCH_SCHEDULE_MESSAGE_FIXTURES = Object.freeze({
  scheduleId: SCHEDULE_ID,
  occurrenceAt: OCCURRENCE_AT,
  prompt: PROMPT,
  messageId: MESSAGE_ID,
  sessionId: SESSION_ID,
  text,
  event: Object.freeze({
    type: 'user/message',
    data: Object.freeze({
      id: MESSAGE_ID, role: 'user', source: Object.freeze({ kind: 'schedule' }),
      content: Object.freeze([Object.freeze({ type: 'text', text })]),
    }),
  }),
  runtimeContextEvent: Object.freeze({
    type: 'user/message',
    data: Object.freeze({
      id: 'runtime-context-message', role: 'user',
      source: Object.freeze({ kind: 'runtime-context', form: 'snapshot', sections: Object.freeze([]) }),
      content: Object.freeze([Object.freeze({ type: 'text', text: '<system-reminder>runtime context</system-reminder>' })]),
    }),
  }),
  invalid: Object.freeze({
    batch: [
      '[SCHEDULE REMINDER BATCH]', 'This is a scheduled message from the user',
      `reminders_json: ${JSON.stringify([{ schedule_id: SCHEDULE_ID, occurrence_at: OCCURRENCE_AT, reminder_prompt: PROMPT }])}`,
    ].join('\n'),
    missingOccurrence: lines(SCHEDULE_ID, OCCURRENCE_AT, PROMPT).filter((line) => !line.startsWith('occurrence_at:')).join('\n'),
    malformedScheduleId: [
      ...HEADER, 'schedule_id_json: "schedule-unterminated', `occurrence_at: ${OCCURRENCE_AT}`, `reminder_prompt_json: ${JSON.stringify(PROMPT)}`,
    ].join('\n'),
    invalidOccurrence: lines(SCHEDULE_ID, '2026-02-30T12:51:54.000Z', PROMPT).join('\n'),
    duplicateOccurrence: [
      ...HEADER, `schedule_id_json: ${JSON.stringify(SCHEDULE_ID)}`, `occurrence_at: ${OCCURRENCE_AT}`,
      `occurrence_at: ${OCCURRENCE_AT}`, `reminder_prompt_json: ${JSON.stringify(PROMPT)}`,
    ].join('\n'),
    extraLine: [...lines(SCHEDULE_ID, OCCURRENCE_AT, PROMPT), 'extra: line'].join('\n'),
  }),
})
