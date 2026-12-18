/**
 * C01 names (DESIGN §41.6 C01, task book C01), data only: shared by ../c01-card-issuers.test.mjs (parent),
 * ./store-world.mjs (in-process store) and ./world.mjs (child side of the booted DSH). Every product value here
 * is a requirement's word (tool names, argument, refusal codes, report keys); the rest is fixture data.
 */
export const C01 = Object.freeze({
  /** Fishball's own card tools, the same names in both roles (requirement 1). */
  tools: Object.freeze({ ask: 'ask_user', withdraw: 'ask_user_withdraw' }),
  /** DSH's native ask-user tool (requirement 6, F04a). */
  native: 'ask_user_question',
  /** The S02 guard's required argument and its refusals. */
  argument: 'taskId',
  code: Object.freeze({ required: 'task-id-required', notOwned: 'task-not-owned', unknownCard: 'unknown-card', invalidRecord: 'invalid-record' }),
  /** The one withdraw refusal: the same for a foreign card and an unknown one (requirement 4). */
  unknownCard: Object.freeze({ ok: false, code: 'unknown-card' }),
  /** The per-question report keys of a permitted withdraw (requirement 4). */
  reportLists: Object.freeze(['withdrawn', 'answered', 'skipped', 'unknown']),
  /** Fixture task ids (board tasks) and session ids of the in-process store. */
  task: Object.freeze({ A: 't_A', B: 't_B', C: 't_C', unknown: 't_unknown' }),
  session: Object.freeze({ A: 'fbtest-c01-task-a', B: 'fbtest-c01-task-b', A2: 'fbtest-c01-task-a2', X: 'fbtest-c01-unbound', M2: 'fbtest-c01-main-after-clear' }),
  /** One question id shared by every issuer (C01-1), and the second / third ids of a two-question card. */
  question: Object.freeze({ same: 'c01-q', second: 'c01-q2', third: 'c01-q3', missing: 'c01-no-such-question' }),
  unknownCardId: 'fbtest-c01-no-such-card',
  projected: Object.freeze({ cardId: 'fbtest-c01-projected', source: 'fbtest-taskboard' }),
  /** The board producer's package name: only its taskSessions.create makes a task Session (S03). */
  board: 'fishball-taskboard',
  boardOff: Object.freeze({ id: 'fishball-taskboard', disabled: true }),
  taskPreset: 'fishball-task',
  via: Object.freeze({ step: 'step', native: 'native', definition: 'definition' }),
  /** How the definition path shapes taskId: an own getter, or inherited from the prototype (S02: both read as absent). */
  argsShape: Object.freeze({ getter: 'getter', inherited: 'inherited' }),
  callType: 'tool-call', toolResultEvent: 'tool/result',
  /** S04: the harness brief a create hands the new task (test data, one text block naming the task). */
  brief: (taskId) => [{ type: 'text', text: 'fbtest C01 harness brief for task ' + taskId }],
  /** DSH's turn-end event, and harness timing only for the brief's first turn. */
  turnEnd: 'turn/end',
  budget: Object.freeze({ turnMs: 60_000, pollMs: 50 }),
  /** The owner's new-question notices (asks/notices.mjs requirements): the connector tool and the single-row message. */
  notice: Object.freeze({ tool: 'embed-ui.notify', single: (title) => 'Fishball: ' + title }),
})