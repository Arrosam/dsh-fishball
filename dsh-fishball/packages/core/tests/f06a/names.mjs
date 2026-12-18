/** F06a world names, data only: shared by ../f06a-native-schedule-system.test.mjs (parent) and ./world.mjs (child). */
export const F06A = Object.freeze({
  /** Fishball's own create tool (F06 contract) and the S02 guard's argument a task copy requires. */
  createTool: 'own_schedule_create', viewTool: 'own_schedule_view', taskArgument: 'taskId',
  /** DSH's Host schedule service (dsh-schedule `ctx.schedule`) and the source kind its delivery stamps on the message. */
  scheduleService: 'schedule', scheduleSource: 'schedule',
  /** DSH's one-time rrule (schedule_create's documented form): DTSTART in UTC seconds, one occurrence. */
  oneTime: (at) => 'DTSTART:' + new Date(at).toISOString().replace(/[-:]/g, '').replace(/\.\d{3}/, '') + '\nRRULE:FREQ=DAILY;COUNT=1',
  /** The board producer's package name: only its taskSessions.create makes a task Session (S03/S04). */
  board: 'fishball-taskboard',
  /** The real board stays off: this world's stand-in port is the only board state (as own-schedules/c02 do). */
  boardOff: Object.freeze({ id: 'fishball-taskboard', disabled: true }),
  /** Core's wake queue: its storage domain file under the profile home (JSON backend envelope, state in `global`). */
  queueGlob: '**/fishball_core_wake_queue.json',
  /** The stand-in board's Q04 standing: generation 1, open (fixture data). */
  generation: 1,
  brief: (taskId) => [{ type: 'text', text: 'fbtest F06a harness brief for task ' + taskId }],
  /** DSH's words: Agent and schedule status, schedule target kind, log event types, message roles. */
  dsh: Object.freeze({
    idle: 'idle', active: 'active', ended: 'ended', sessionTarget: 'session',
    userMessage: 'user/message', turnStart: 'turn/start', turnEnd: 'turn/end', toolRole: 'tool', userRole: 'user', callType: 'tool-call', encoding: 'utf8',
  }),
  budget: Object.freeze({ turnMs: 60_000, pollMs: 50 }),
})
