/** W02 world names, data only: shared by ../w02-stale-target.test.mjs (parent) and ./world.mjs (child). */
export const W02_WORLD = Object.freeze({
  /** The board stand-in's methods core calls; each call is logged, and each can be held until the parent releases it. */
  method: Object.freeze({ check: 'check', attach: 'attach', workSession: 'workSession', lookup: 'taskIdForSession' }),
  bindingPrefix: 'fbtest-w02-binding-',
  /** The board's work-binding refusal (W01 requirement, board port item 4). */
  notBound: Object.freeze({ code: 'WORK_SESSION_NOT_BOUND', field: 'sessionId' }),
  /** The package that creates task Sessions (fishballInstance.taskSessions.create admits only the board producer). */
  board: 'fishball-taskboard',
  /** S04: the harness brief a create hands the new task (test data, one text block naming the task). */
  brief: (taskId) => [{ type: 'text', text: 'fbtest W02 harness brief for task ' + taskId }],
  /** DSH's turn-end event, and harness timing only for the brief's first turn. */
  turnEnd: 'turn/end',
  budget: Object.freeze({ turnMs: 60_000, pollMs: 50 }),
})
