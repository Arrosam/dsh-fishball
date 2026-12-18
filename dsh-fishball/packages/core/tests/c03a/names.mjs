/**
 * C03a names (清空不撤卡 / clearing main does not withdraw task cards; split task C03a, DESIGN §41.1 S06, §41.2 C01–C03),
 * data only: shared by ./world.mjs and ../c03a-clear-keeps-task-cards-system.test.mjs. Every product value is a
 * requirement's word (routes, statuses, refusal codes, result shapes, tool names, wake origins); the rest is fixture data
 * and harness timing, never an oracle.
 */
export const C03A = Object.freeze({
  /** Board tasks and their own ordinary Sessions (fixture data; the board port binds A -> SA, B -> SB). */
  task: Object.freeze({ A: 'T-FBTEST-C03A-A', B: 'T-FBTEST-C03A-B' }),
  session: Object.freeze({ A: 'session-fishball-task-fbtest-c03a-a', B: 'session-fishball-task-fbtest-c03a-b' }),
  /** The board's task generation (Q04 taskStanding) of every fixture task. */
  generation: 1,
  /** Question ids: shared across issuers on purpose (the issuer, not the id, routes an answer). */
  question: Object.freeze({ one: 'c03a-q1', two: 'c03a-q2', three: 'c03a-q3' }),
  /** Fishball's card tool (C01) and the guarded task copy's required argument (S02). */
  tools: Object.freeze({ ask: 'ask_user' }),
  argument: 'taskId',
  /** The owner routes (C02/C03) and the statuses results map to. */
  route: Object.freeze({
    events: '/api/fishball/asks/events', answer: '/api/fishball/asks/answer', deckClose: '/api/fishball/asks/deck-close',
    get: 'GET', post: 'POST', origin: 'http://127.0.0.1:4000', json: 'application/json',
    status: Object.freeze({ ok: 200, conflict: 409 }),
  }),
  /** The refusal every stale or foreign round, issuer or version gets (C02). */
  code: Object.freeze({ expired: 'expired' }),
  /** answer()'s accepted results: held on the issuer's lane, or the round closed by its last answer. */
  accepted: Object.freeze({ held: Object.freeze({ ok: true, queued: true, closed: false }), closed: Object.freeze({ ok: true, queued: true, closed: true }) }),
  /** closeDeck()'s result for a round that closes (and for a repeated close of a closed round). */
  close: Object.freeze({ closed: Object.freeze({ ok: true, closed: true }) }),
  /** The wake origins a card round delivers (fishball-shared WAKE_ORIGIN's words). */
  origin: Object.freeze({ answer: 'card-answer', close: 'deck-close' }),
  /** Fixture: a version no card ever had. */
  staleVersion: 'fbtest-c03a-stale-version',
  /** The setup id this world registers main's card tool under (main/index.js registers it in main's role setup). */
  setupId: 'fbtest-c03a-questions',
  /** DSH's names the observations read: the admitted input event, a turn's start, a tool call block. */
  dsh: Object.freeze({ userMessage: 'user/message', turnStart: 'turn/start', toolCall: 'tool-call', text: 'text' }),
  dirs: Object.freeze({ tasks: 'fbtest-c03a-tasks', images: 'fbtest-c03a-question-images' }),
  /** One SSE frame on the events route: a `data:` line, ended by a blank line. */
  sse: Object.freeze({ data: 'data:', end: '\n\n', line: '\n' }),
  /** Harness timing only: how long a case waits to show that nothing (more) arrived, and a case's budget. */
  wait: Object.freeze({ quietMs: 1_000, testMs: 120_000 }),
})
