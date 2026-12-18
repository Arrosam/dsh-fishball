/**
 * C07 names (关闭任务前撤卡 / withdraw a task's question cards before closing it), data only: shared by
 * ../c07-close-withdraw.test.mjs (integration), ../c07-close-withdraw-system.test.mjs (booted DSH, parent side),
 * ./world.mjs and ./sys-world.mjs. Every product value is a requirement's word (the member, refusal codes, report
 * keys); the rest is fixture data and harness timing.
 */
export const C07 = Object.freeze({
  id: 'C07',
  /** The board-only member and its one method (contracts index.d.ts FishballInstance.taskCards). */
  member: 'taskCards', method: 'withdrawTask',
  /** withdrawTask's refusals ({ok: false, code}), the WakeRefusal of a caller that is not the board, and the old page's answer refusal. */
  code: Object.freeze({ invalid: 'invalid-arguments', notOwned: 'task-not-owned', failed: 'operation-failed', wakeInvalid: 'wake-invalid', expired: 'expired' }),
  /** One card's report keys besides ok and cardId (contracts TaskCardWithdrawal). */
  lists: Object.freeze(['withdrawn', 'answered', 'skipped', 'unknown']),
  /** The board producer (the only traced caller allowed) and another plugin's row (a caller that is not the board). */
  board: 'fishball-taskboard', other: 'fbtest-c07-other',
  /** How a caller reaches withdrawTask: a member of its own fishballInstance, detached from it, or core's service seen from the harness context. */
  how: Object.freeze({ member: 'member', detached: 'detached', root: 'root' }),
  /** Fixture: task ids that never had a card, one character long (BVA: the shortest non-blank id) and a longer one. */
  noCards: Object.freeze({ short: 'x', long: 'fbtest-c07-task-without-cards' }),
  /** Fixture: a task the port binds A's Session to after A's binding is gone (taskIdForSession names another task). */
  otherTask: 'fbtest-c07-other-task',
  /** Harness timing only. */
  testMs: 120_000, systemMs: 300_000, frameMs: 10_000, turnMs: 60_000, quietMs: 1_500,
})
