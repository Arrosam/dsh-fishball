/** L08 core world names, data only: test data and DSH/core public names (never core implementation values). */
export const L08_CORE = Object.freeze({
  board: 'fishball-taskboard',
  foreign: 'fbtest-l08-foreign',
  briefKind: 'fishball-task-brief',
  questionId: 'l08-q1',
  route: Object.freeze({ answer: '/api/fishball/asks/answer', post: 'POST', status: Object.freeze({ conflict: 409 }) }),
  code: Object.freeze({ wakeInvalid: 'wake-invalid' }),
  tool: Object.freeze({ scheduleCreate: 'own_schedule_create', scheduleEdit: 'own_schedule_edit' }),
  schedule: Object.freeze({
    title: 'fbtest l08 schedule',
    prompt: 'fbtest l08 scheduled prompt',
    rrule: 'DTSTART:20990101T090000Z\nRRULE:FREQ=DAILY;COUNT=3',
    status: Object.freeze({ active: 'active', paused: 'paused' }),
  }),
  generation: Object.freeze({ first: 1, reopened: 2 }),
  budget: Object.freeze({ testMs: 300000, applyMs: 30000, deliverMs: 45000, settleMs: 1500, pollMs: 100 }),
  quietWindowSeconds: 1,
})
