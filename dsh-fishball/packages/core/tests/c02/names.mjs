/**
 * C02 names (关闭卡片直接送答 / a closed card deck delivers answers directly to the issuing session), data only: shared
 * by ./world.mjs and ../c02-closed-deck.test.mjs. Every product value is a requirement's word (codes, statuses, routes,
 * result shapes, tool names); the rest is fixture data and harness timing.
 */
export const C02 = Object.freeze({
  id: 'C02',
  /** The requirement's refusal codes. */
  code: Object.freeze({ expired: 'expired', alreadySettled: 'already-settled', invalid: 'invalid-arguments', unknownTarget: 'unknown-target' }),
  /** answer()'s accepted results (durable acceptance only, not delivery). */
  accepted: Object.freeze({ staged: Object.freeze({ ok: true, queued: true, closed: false }), closed: Object.freeze({ ok: true, queued: true, closed: true }) }),
  /** closeDeck()'s results. */
  close: Object.freeze({ closed: Object.freeze({ ok: true, closed: true }), empty: Object.freeze({ ok: true, closed: false }) }),
  /** The owner routes and the statuses the requirement maps results to. */
  route: Object.freeze({
    answer: '/api/fishball/asks/answer', deckClose: '/api/fishball/asks/deck-close', post: 'POST',
    status: Object.freeze({ ok: 200, badRequest: 400, notFound: 404, conflict: 409 }),
  }),
  /** Fishball's card tools (C01) and the task copy's required argument. */
  tools: Object.freeze({ ask: 'ask_user', withdraw: 'ask_user_withdraw' }),
  argument: 'taskId',
  /** Board tasks, Session ids and generations (fixture data). */
  task: Object.freeze({ A: 'fbtest-c02-task-a', B: 'fbtest-c02-task-b' }),
  session: Object.freeze({ M: 'fbtest-c02-main', M2: 'fbtest-c02-main-after-clear', A: 'fbtest-c02-session-a', A2: 'fbtest-c02-session-a2', B: 'fbtest-c02-session-b', X: 'fbtest-c02-unbound' }),
  generation: Object.freeze({ first: 1, next: 2 }),
  /** Question ids (shared across issuers: the issuer, not the id, routes an answer). */
  question: Object.freeze({ one: 'c02-q1', two: 'c02-q2', three: 'c02-q3' }),
  option: Object.freeze({ yes: 'Yes', no: 'No' }),
  unknownCard: 'fbtest-c02-no-such-card',
  unknownDeck: 'fbtest-c02-no-such-deck',
  staleVersion: 'fbtest-c02-stale-version',
  /** A composer image part (SubmitAttachment). */
  image: Object.freeze({ type: 'image', mediaType: 'image/png', data: 'iVBORw0KGgo=' }),
  /** The board-fact source a task lane receives through enqueueForTask (fixture). */
  factSource: 'fbtest-c02-board',
  tempPrefix: 'fbtest-c02-',
  dirs: Object.freeze({ images: 'question-images' }),
  /** DSH's event and status names the fake Agents emit (the host's public vocabulary). */
  dsh: Object.freeze({
    status: 'agent/status', inboxClaimed: 'agent/inbox/claimed', preStep: 'agent/pre-step',
    sessionEvent: 'session/event', sessionFlush: 'session/flush',
    turnStart: 'turn/start', turnEnd: 'turn/end', userMessage: 'user/message',
    idle: 'idle', running: 'running', enterStep: 'enter', nextTurn: 'next-turn',
    completed: Object.freeze({ kind: 'completed' }),
    /** A turn aborted, and the owner's Stop as its cause. */
    aborted: 'aborted', userStop: 'user',
    ownerSource: Object.freeze({ kind: 'user' }),
  }),
  /** Harness timing only, never an oracle. */
  clock: Object.freeze({ start: 1_000, delaySeconds: 10, windowMs: 10_000, flushLimit: 64, quietTurns: 2 }),
  real: Object.freeze({ writeBudgetMs: 5_000, quietMs: 300, testMs: 120_000 }),
})
