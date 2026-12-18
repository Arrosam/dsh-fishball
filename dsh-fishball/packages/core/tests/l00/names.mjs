/** L00 core world names, data only: shared by ../l00-closing-admission.test.mjs (parent) and ./world.mjs (child). */
export const L00 = Object.freeze({
  /** The board producer: only its traced row may create task Sessions and enqueue on a task lane. */
  board: 'fishball-taskboard',
  /** The real board stays off: this world's mutable stand-in port is the board state (as f06a/w03 do). */
  boardOff: Object.freeze({ id: 'fishball-taskboard', disabled: true }),
  /** Fishball's own native schedule tool and Fishball's card tool (with the task copy's required argument). */
  createTool: 'own_schedule_create', viewTool: 'own_schedule_view', askTool: 'ask_user', taskArgument: 'taskId',
  /** DSH's Host schedule service, its delivery source kind, and the task tool call type. */
  scheduleService: 'schedule', scheduleSource: 'schedule', callType: 'tool-call',
  /** The owner's card routes (C02) and their success status. */
  route: Object.freeze({ answer: '/api/fishball/asks/answer', deckClose: '/api/fishball/asks/deck-close', post: 'POST', status: Object.freeze({ ok: 200, conflict: 409 }) }),
  questionId: 'l00-q1',
  /** Task generations of the state transitions: first, and after a formal reopen. */
  generation: Object.freeze({ first: 1, reopened: 2 }),
  /** Core's wake queue storage file under the profile home. */
  queueGlob: '**/fishball_core_wake_queue.json',
  /** Harness brief for a created task Session (test data). */
  brief: (taskId) => [{ type: 'text', text: 'fbtest L00 harness brief for task ' + taskId }],
  /** DSH's event and status names, message sources and roles. */
  dsh: Object.freeze({
    idle: 'idle', user: 'user', assistant: 'assistant', tool: 'tool',
    userMessage: 'user/message', turnStart: 'turn/start', turnEnd: 'turn/end',
    ownerSource: 'user', autoResumeSource: 'session-auto-resume',
    enter: 'enter', reject: 'reject', completed: Object.freeze({ kind: 'completed' }), blocked: Object.freeze({ kind: 'blocked' }),
    encoding: 'utf8',
  }),
  /** Harness timing only, never an oracle. */
  budget: Object.freeze({ turnMs: 60_000, deliverMs: 45_000, settleMs: 1_500, pollMs: 100, scheduleLeadMs: 4_000, scheduleMarginMs: 800, testMs: 300_000 }),
  quietWindowSeconds: 1,
})