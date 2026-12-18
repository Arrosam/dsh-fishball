/**
 * L07 board names (reopen of an accepted task), data only: shared by ../l07.test.mjs, the fake core row and the
 * extension. Requirement words and planned contract codes are restated; the rest is fixture data and harness
 * switches.
 */
export const L07 = Object.freeze({
  /** Merged L07/L08 core contract: fishballInstance.taskSessions.reopen({taskId, sessionId, generation}). */
  member: 'taskSessions', method: 'reopen',
  /** The test row's state key on the fake core's global state. */
  stateKey: 'l07',
  /** How the stand-in taskSessions.reopen answers (harness switch); `hold` keeps any answer in flight until released. */
  answer: Object.freeze({ ok: 'ok', refuse: 'refuse', reject: 'reject', throw: 'throw' }),
  /** Which taskSessions shape the published fishballInstance offers (switched after the task exists). */
  memberKind: Object.freeze({ present: 'present', absent: 'absent', noMethod: 'no-method', notFunction: 'not-function' }),
  /** Core refusal codes the stand-in may resolve; the board must pass a refusal through without assuming one code. */
  coreCode: Object.freeze({
    logMissing: 'reopen-log-missing', failed: 'reopen-failed', unavailable: 'reopen-unavailable',
    closing: 'reopen-closing', mismatch: 'reopen-mismatch',
  }),
  /** Merged core result keys: {ok:true,taskId,sessionId,generation} / {ok:false,code,taskId,sessionId}. */
  okKeys: Object.freeze(['generation', 'ok', 'sessionId', 'taskId']),
  failureKeys: Object.freeze(['code', 'ok', 'sessionId', 'taskId']),
  thrown: 'fbtest l07 reopen failed',
  /** Test data: the owner's reopen instruction from the requirements (L07-1), and its second-round sibling. */
  instruction: Object.freeze({ first: '复查 X', second: '复查 Y' }),
  instructionMax: 500,
  emoji: '🐟',
  /** Test data: an owner answer stored as ownerWords on the card. */
  ownerWords: 'fbtest L07 owner words',
  /** Test data: the old and fresh review notes; old notes must survive as history after the reopen. */
  review: Object.freeze({
    old: Object.freeze({ whatToReview: 'fbtest L07 old what to review', howToVerify: 'fbtest L07 old how to verify' }),
    fresh: Object.freeze({ whatToReview: 'fbtest L07 fresh what to review', howToVerify: 'fbtest L07 fresh how to verify' }),
  }),
  /** Board-side route/status values the core stand-in and extension must not restate from the subject. */
  generation: Object.freeze({ first: 1, reopened: 2, again: 3 }),
})