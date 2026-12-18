/** W03 world names, data only: shared by ../w03-*.test.mjs (parent, through ./fixture.mjs) and ./world.mjs (child). */
export const W03_WORLD = Object.freeze({
  /** The package whose traced row may call fishballInstance.taskSessions.create (S01/S03: the board producer only). */
  board: 'fishball-taskboard',
  /** The package name of the stand-in plugin row that registers one interceptor (R5's core half: a released event). */
  interceptor: 'fbtest-w03-interceptor',
  turnFinished: 'turn-finished',
  bindingPrefix: 'fbtest-w03-binding-',
  /** The board stand-in's methods core calls; every call is logged with its arguments and time. */
  method: Object.freeze({ check: 'check', attach: 'attach', workSession: 'workSession', workOwner: 'workOwner', lookup: 'taskIdForSession' }),
  /** The stand-in kinds: the full W03 port, and one without workOwner (a board that does not route yet). */
  port: Object.freeze({ full: 'full', noOwner: 'no-work-owner' }),
  /** The board's work-binding refusal (W01 board port rule). */
  notBound: 'WORK_SESSION_NOT_BOUND', field: Object.freeze({ sessionId: 'sessionId', stepId: 'stepId' }),
  /** core's wake queue file under the profile home (as role-setup-world reads it). */
  wakeQueueGlob: '**/fishball_core_wake_queue.json',
  userMessage: 'user/message', turnStart: 'turn/start', encoding: 'utf8',
  /** How often the child reads the queue file while watching (harness only). */
  watchPollMs: 20,
  /** S04: the harness brief a create hands the new task (test data, one text block naming the task). */
  brief: (taskId) => [{ type: 'text', text: 'fbtest W03 harness brief for task ' + taskId }],
  /** DSH's turn-end event, and harness timing only for the brief's first turn. */
  turnEnd: 'turn/end',
  briefTurn: Object.freeze({ turnMs: 60_000, pollMs: 50 }),
})
