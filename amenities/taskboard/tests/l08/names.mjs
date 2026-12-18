/** L08 task board names, data only. */
export const L08_BOARD = Object.freeze({
  stateKey: 'l08',
  member: Object.freeze({ present: 'present', absent: 'absent', notFunction: 'not-function' }),
  answer: Object.freeze({ ok: 'ok', refuse: 'refuse', reject: 'reject', throw: 'throw', undefinedValue: 'undefined' }),
  code: Object.freeze({ reopenFailed: 'TASK_REOPEN_FAILED', failed: 'fbtest-l08-reopen-failed' }),
  thrown: 'fbtest l08 reopen failed',
  notFunction: 'fbtest-l08-not-a-function',
})
