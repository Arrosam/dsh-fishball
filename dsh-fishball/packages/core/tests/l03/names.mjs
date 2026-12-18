/** L03 core names, data only: shared by ../l03-archive.test.mjs and ./world.mjs. */
export const L03 = Object.freeze({
  board: 'fishball-taskboard',
  other: 'fbtest-l03-other',
  instance: 'fishballInstance',
  member: 'taskSessions', method: 'archive',
  boardOff: Object.freeze({ id: 'fishball-taskboard', disabled: true }),
  /** Fishball's own native schedule tool and its required task argument (task role). */
  taskArgument: 'taskId',
  ownTool: Object.freeze({ create: 'own_schedule_create', edit: 'own_schedule_edit', view: 'own_schedule_view' }),
  scheduleService: 'schedule',
  scheduleStatus: Object.freeze({ active: 'active', paused: 'paused', ended: 'ended' }),
  scheduleNotFound: 'schedule_not_found',
  /** Planned L03 core contract: result keys and codes of taskSessions.archive. */
  okKeys: Object.freeze(['archived', 'ok', 'sessionId', 'taskId']),
  failureKeys: Object.freeze(['code', 'ok', 'sessionId', 'taskId']),
  code: Object.freeze({ invalid: 'wake-invalid', unavailable: 'archive-unavailable', failed: 'archive-failed', unverified: 'archive-unverified' }),
  /** Schedule service methods that mutate the native catalog; the board must not call them manually. */
  scheduleWrites: Object.freeze(['create', 'edit', 'run', 'deleteInactive', 'submit']),
  rrule: Object.freeze({
    active: 'DTSTART:20990101T090000Z\nRRULE:FREQ=DAILY;COUNT=3',
    paused: 'DTSTART:20990301T100000Z\nRRULE:FREQ=WEEKLY;COUNT=2',
  }),
  oneTime: (at) => 'DTSTART:' + new Date(at).toISOString().replace(/[-:]/g, '').replace(/\.\d{3}/, '') + '\nRRULE:FREQ=DAILY;COUNT=1',
  /** Harness timing only. */
  budget: Object.freeze({ pollMs: 100, untilMs: 20_000, settleMs: 2_000, testMs: 240_000 }),
})
