/**
 * L07 core names, data only: shared by ../l07.test.mjs and ./world.mjs. Requirement words and planned contract codes
 * are restated; the rest is fixture data and harness switches.
 */
export const L07 = Object.freeze({
  /** The board producer row and another traced caller used for the board-only gate. */
  board: 'fishball-taskboard',
  other: 'fbtest-l07-other',
  instance: 'fishballInstance',
  member: 'taskSessions', method: 'reopen',
  /** The real board stays off: the mutable stand-in port is the board state (as L00/L03 do). */
  boardOff: Object.freeze({ id: 'fishball-taskboard', disabled: true }),
  /** Merged L07/L08 core contract result keys. */
  okKeys: Object.freeze(['generation', 'ok', 'sessionId', 'taskId']),
  failureKeys: Object.freeze(['code', 'ok', 'sessionId', 'taskId']),
  code: Object.freeze({ invalid: 'wake-invalid' }),
  generation: Object.freeze({ first: 1, reopened: 2, again: 3 }),
  /** Test data: the owner's reopen instruction (L07-1) and its second-round sibling. */
  instruction: Object.freeze({ first: '复查 X', second: '复查 Y' }),
  /** Fishball's own native schedule tool and its required task argument (task role). */
  taskArgument: 'taskId',
  ownTool: Object.freeze({ create: 'own_schedule_create', edit: 'own_schedule_edit', view: 'own_schedule_view' }),
  scheduleService: 'schedule',
  scheduleStatus: Object.freeze({ active: 'active', paused: 'paused', ended: 'ended' }),
  scheduleNotFound: 'schedule_not_found',
  /** Schedule service methods that mutate the native catalog; reopen must call none of them. */
  scheduleWrites: Object.freeze(['create', 'edit', 'run', 'deleteInactive', 'submit']),
  rrule: Object.freeze({
    active: 'DTSTART:20990101T090000Z\nRRULE:FREQ=DAILY;COUNT=3',
    paused: 'DTSTART:20990301T100000Z\nRRULE:FREQ=WEEKLY;COUNT=2',
  }),
  /** Failure injection at the DSH boundaries only (the resume path itself stays the product's). */
  boundary: Object.freeze({ real: 'real', unarchive: 'unarchive', resume: 'resume' }),
  failMode: Object.freeze({ real: 'real', throw: 'throw', missing: 'missing' }),
  /** Harness timing only. */
  budget: Object.freeze({ pollMs: 100, untilMs: 30_000, settleMs: 1_500, deliverMs: 45_000, testMs: 300_000 }),
})