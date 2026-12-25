/** Names of the task-own-permission cases, data only: shared by ./fixture.mjs (parent) and ./world.mjs (child). */
export const OWN = Object.freeze({
  /** The managing session's tool and its two actions (P2). */
  tool: 'task_permission_answer', refuse: 'refuse', escalate: 'ask_owner',
  requestId: /tp_[0-9a-f-]+/g, unknownId: 'tp_00000000-0000-4000-8000-000000000000',
  /** DSH's own facts of a permission request in the asking Session's log (dsh-user-approval, dsh-tool-*). */
  event: Object.freeze({ asked: 'approval/asked', decided: 'approval/decided', toolResult: 'tool/result', userMessage: 'user/message' }),
  outcome: Object.freeze({ allowed: 'allowed-once', rejected: 'rejected', cancelled: 'cancelled' }),
  fullAccess: 'danger-full-access', bash: 'bash', write: 'write',
})
