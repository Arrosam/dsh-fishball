/** C06 names (approval proof bound to task, work binding and pending request), data only. */
export const C06 = Object.freeze({
  overlay: Object.freeze([Object.freeze({ id: 'fishball-taskboard', disabled: true })]),
  board: 'fishball-taskboard',
  preset: 'fishball-task',
  setting: Object.freeze({ path: Object.freeze(['approvals', 'highRiskNeedsUser']), off: false }),
  argument: 'userApproval',
  code: Object.freeze({
    required: 'task-id-required', notOwned: 'task-not-owned', notBound: 'WORK_SESSION_NOT_BOUND',
    approvalRequired: 'user-approval-required', approvalInvalid: 'user-approval-invalid',
    approvalUnknown: 'user-approval-unknown', approvalNotGiven: 'user-approval-not-given',
    approvalUsed: 'user-approval-used', approvalOtherRequest: 'user-approval-other-request',
    operationFailed: 'operation-failed', expired: 'expired', alreadySettled: 'already-settled',
  }),
  task: Object.freeze({ A: 't_c06_A', B: 't_c06_B' }),
  question: Object.freeze({ approve: 'approval', second: 'c06-q-second', plain: 'c06-q-plain' }),
  /** The approval card's own two options (SPEC B4). */
  option: Object.freeze({ approve: 'Allow once', decline: 'Reject' }),
  decision: Object.freeze({ allow: 'allow', reject: 'reject', high: 'high', low: 'low' }),
  event: Object.freeze({ userMessage: 'user/message' }),
  tempPrefix: 'fbtest-c06-',
  budget: Object.freeze({ connectMs: 60_000, toolsMs: 30_000, routeMs: 30_000, turnMs: 60_000, pollMs: 100, quietMs: 800, frameMs: 10_000, idleMs: 30_000 }),
})
