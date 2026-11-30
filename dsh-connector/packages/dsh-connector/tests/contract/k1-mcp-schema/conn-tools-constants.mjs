/** CONN-TOOLS user decision (2026-11-18), not inferred from the implementation. */
import { CORE_TOOLS } from './constants.mjs'

export const CONN_TOOLS = Object.freeze({
  removed: Object.freeze(['question_ask', 'question_answer_own']),
  retained: CORE_TOOLS,
  answer: 'question_answer',
  events: Object.freeze(['question', 'plan-review']),
  settlement: 'settlement',
  /**
   * NO-DIRECT-TO-USER (the user, 2026-11-30): question_answer's removed arguments, and argument sets
   * naming them (alone, together, beside each valid answer part) that its input schema must refuse.
   */
  noDirect: Object.freeze({
    removed: Object.freeze(['toUser', 'note']),
    invalid: (answers) => [
      { toUser: true }, { toUser: false }, { note: 'User decision needed' }, { toUser: true, note: 'User decision needed' },
      { answers, toUser: true }, { approve: true, note: 'User decision needed' }, { approve: false, feedback: 'Revise the plan', toUser: true },
    ],
  }),
})

/**
 * NO-DIRECT-TO-USER amendment, part 2 (the user, 2026-11-30, final: "Do not allow cards to go
 * directly to the user. Managed sessions' questions can only go to Fishball. Only Fishball may ask
 * the user."): approval_answer's decisions, the permission descriptor and the notice codes. The
 * removed words are written here because K1 no longer has them.
 */
export const NO_DIRECT_PERMISSION = Object.freeze({
  tool: 'approval_answer',
  accepted: Object.freeze(['allow', 'grant', 'reject']),
  refused: Object.freeze(['escalate', 'ask']),
  removedDescriptorField: 'autoEscalatePermissions',
  removedNoticeCode: 'permission-escalated',
  noticeCodes: Object.freeze({ questionCallEnded: 'question-call-ended' }),
  permissionEvent: 'permission',
  risk: 'low',
  reason: 'NODIRECT-CONTRACT reason',
  grant: Object.freeze({ kind: 'exact', expiresAt: 4102444800000 }),
  descriptor: Object.freeze({
    approvalId: 'apr_' + '0'.repeat(32), offerId: 'apr_' + '0'.repeat(32) + '.r1', kind: 'approval', prompt: 'Run a command?', choices: Object.freeze(['allow', 'grant', 'reject']),
    title: 'NODIRECT', at: 0, toolName: 'bash', callId: null, reason: '', quotes: Object.freeze([]),
  }),
})

/** Contract fixtures: ordinary questions, a plan review, and generic settlement answer batches. */
export const CONN_FIXTURE = Object.freeze({
  unpairedId: 'conn-tools-unpaired',
  sessionId: 'conn-tools-session',
  questionId: 'conn-tools-question',
  offerId: 'conn-tools-question.r1',
  question: Object.freeze({ id: 'choice', question: 'Choose a color', options: Object.freeze([{ label: 'Blue', description: 'A color' }]), multiSelect: false }),
  plan: Object.freeze({ id: 'plan', question: 'Review this plan', options: Object.freeze([{ label: 'Approve' }]), intent: Object.freeze({ kind: 'plan-review', approve: 'Approve', callId: 'conn-tools-call' }) }),
  answers: Object.freeze([{ id: 'choice', selected: ['Blue'] }, { id: 'detail', selected: [], custom: 'Keep the question flow' }]),
  descriptor: Object.freeze({
    approvalId: 'conn-tools-question', offerId: 'conn-tools-question.r1', kind: 'question', prompt: 'Question', choices: ['Blue'],
    title: 'CONN-TOOLS', at: 0, toolName: 'ask_user_question', callId: null, reason: '', quotes: [],
  }),
  settlement: Object.freeze({ approvalId: 'conn-tools-question', outcome: 'answered', by: 'principal' }),
})
