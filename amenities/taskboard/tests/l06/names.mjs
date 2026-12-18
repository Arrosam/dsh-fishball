export const L06_BOARD = Object.freeze({
  stateKey: 'l06',
  boardDomain: 'fishball_task_scopes_v4',
  source: Object.freeze({ owner: 'owner-drop', tool: 'tool-drop' }),
  memberKind: Object.freeze({ present: 'present', absent: 'absent', notFunction: 'not-function' }),
  answer: Object.freeze({ ok: 'ok', refuse: 'refuse', reject: 'reject', throw: 'throw' }),
  code: Object.freeze({ failed: 'fbtest-l06-failed', archiveUnavailable: 'archive-unavailable', notArchived: 'not-archived' }),
  thrown: 'fbtest l06 member failed',
  notFunction: 'fbtest-l06-not-a-function',
  stop: Object.freeze({ stopped: 'stopped', idle: 'idle', unbound: 'unbound', failed: 'failed', unknown: 'unknown' }),
  refusal: Object.freeze({ selfClose: 'SELF_CLOSE_NOT_ALLOWED', notManager: 'not-manager', invalidInput: 'invalid-input' }),
})
