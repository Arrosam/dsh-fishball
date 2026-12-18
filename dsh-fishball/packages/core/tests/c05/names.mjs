/**
 * C05 names (写入主会话持久问答 / keep main informed silently, DESIGN §41.2 Q8), data only: shared by
 * ../c05-silent-history-system.test.mjs (parent) and ./world.mjs (child side of the booted DSH). Every product value is a
 * requirement's word (record type, field names, message id prefix, source kind, routes, result shapes); the rest is
 * fixture data and harness timing.
 */
export const C05 = Object.freeze({
  /** R1: the DSH plugin record main's log gets per answered task question at the round's close, and its version. */
  record: Object.freeze({ type: 'plugin:fishball/task-answer-copy', version: 1 }),
  /** R3: the native user message one copy becomes before main's next natural model request. */
  native: Object.freeze({ idPrefix: 'fb_answer_copy_', role: 'user', sourceKind: 'fishball-task-answer-copy' }),
  /** The owner routes (C02) and their results this world relies on as preconditions. */
  route: Object.freeze({
    events: '/api/fishball/asks/events', answer: '/api/fishball/asks/answer', deckClose: '/api/fishball/asks/deck-close', post: 'POST',
    ok: 200,
    staged: Object.freeze({ ok: true, queued: true, closed: false }),
    closedByAnswer: Object.freeze({ ok: true, queued: true, closed: true }),
    closed: Object.freeze({ ok: true, closed: true }),
  }),
  /** Fishball's card tool (C01) and the task copy's required argument. */
  tools: Object.freeze({ ask: 'ask_user' }),
  argument: 'taskId',
  /** A harmless main tool call that makes a running turn take a continuation step (an unknown schedule id is refused). */
  busyTool: Object.freeze({ name: 'own_schedule_view', args: Object.freeze({ id: 'c05-no-such-schedule' }) }),
  /** The stand-in board port's taskTitle shapes (R6 as core sees it): absent, a title table, or a method answering undefined. */
  titleMode: Object.freeze({ absent: 'absent', table: 'table', undefined: 'undefined' }),
  /** The stand-in board's Q04 standing and attach answer (fixture data). */
  generation: 1, bindingId: 'fbtest-c05-binding',
  /** A plugin notifier whose wake makes main take a natural (non-owner) turn (fixture producer, as F06a's control). */
  notifier: 'fbtest-legacy-notifier',
  /** DSH's words: log event types, Agent status, the owner prompt's source kind. */
  dsh: Object.freeze({ userMessage: 'user/message', turnStart: 'turn/start', turnEnd: 'turn/end', idle: 'idle', text: 'text' }),
  /** Core's wake quiet window for this world (profile config), so a notifier's wake is delivered promptly. */
  profileConfig: Object.freeze({ wake: Object.freeze({ quietWindowSeconds: 1 }) }),
  /** Harness timing only, never an oracle. */
  budget: Object.freeze({ writeMs: 5_000, quietMs: 2_500, turnMs: 60_000, frameMs: 10_000, pollMs: 100, testMs: 300_000 }),
})
