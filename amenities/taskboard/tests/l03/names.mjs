/**
 * L03 board names (approval closes execution resources), data only: shared by ../l03-approve-archive.test.mjs
 * and the L03 fake core / extension. Requirement words and planned contract codes are restated; the rest is
 * fixture data and harness switches.
 */
export const L03_BOARD = Object.freeze({
  /** Planned core contract: fishballInstance.taskSessions.archive({taskId, sessionId}). */
  member: 'taskSessions', method: 'archive',
  /** Planned board refusal and journal values for an incomplete archive stage. */
  code: Object.freeze({ archiveIncomplete: 'TASK_ARCHIVE_INCOMPLETE' }),
  phase: Object.freeze({ closing: 'closing', archiving: 'archiving', archiveFailed: 'archive-failed' }),
  outcome: Object.freeze({ pending: 'pending', archived: 'archived', failed: 'failed' }),
  /** How the stand-in archive answers (harness switch); `hold` keeps any answer in flight until released. */
  answer: Object.freeze({ ok: 'ok', refuse: 'refuse', reject: 'reject', throw: 'throw' }),
  /** Core refusal codes the stand-in may resolve, and the success/failure result keys of the planned contract. */
  coreCode: Object.freeze({ unavailable: 'archive-unavailable', failed: 'archive-failed', unverified: 'archive-unverified' }),
  okKeys: Object.freeze(['archived', 'ok', 'sessionId', 'taskId']),
  failureKeys: Object.freeze(['code', 'ok', 'sessionId', 'taskId']),
  thrown: 'fbtest l03 archive failed',
  /** Key of the stand-in's state on the fake core's global state. */
  stateKey: 'l03',
})
