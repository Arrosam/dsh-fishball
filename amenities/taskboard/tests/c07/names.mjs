/**
 * C07 board names (关闭任务前撤卡), data only: shared by ../c07-close-withdraw.test.mjs (parent), ./fake-core-cards.mjs
 * (the fake core row) and ./ext.mjs (child ops). Product values restate the requirement and core's contracts
 * (index.d.ts FishballInstance.taskCards); the rest is test data and harness switches.
 */
export const C07_BOARD = Object.freeze({
  /** CORE contracts index.d.ts: the board-only member and its method. */
  member: 'taskCards', method: 'withdrawTask',
  /** The board's refusal of a close core did not confirm (the board's CODE.unavailable). */
  unavailable: 'board-unavailable',
  /** Which taskCards member the fake core offers now (harness switch): the method, none, an empty member, a non-function. */
  memberKind: Object.freeze({ present: 'present', absent: 'absent', noMethod: 'no-method', notFunction: 'not-function' }),
  /** How the stand-in withdrawTask answers (harness switch); `hold` keeps any of them in flight until released. */
  answer: Object.freeze({ ok: 'ok', refuse: 'refuse', reject: 'reject', throw: 'throw', undefined: 'undefined' }),
  /** CORE refusal codes of withdrawTask the stand-in may answer, and a rejection's code (test data). */
  coreCode: Object.freeze({ notOwned: 'task-not-owned', failed: 'operation-failed', invalid: 'invalid-arguments', rejected: 'fbtest-c07-rejected' }),
  /** Test data of the stand-in's ok report: one card per task with one withdrawn question. */
  cardId: (taskId) => 'fbtest-c07-card-' + taskId, questionId: 'fbtest-c07-q1',
  /** Test data: the code a scripted failed handoff rejects with (a task left without its own Session). */
  noSession: 'fbtest-c07-no-session',
  thrown: 'fbtest c07 withdrawTask failed', notFunction: 'fbtest-c07-not-a-function',
  /** The key of the stand-in's state on the fake core's global state. */
  stateKey: 'c07',
})
