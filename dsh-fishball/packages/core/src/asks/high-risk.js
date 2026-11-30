/**
 * Fishball's high-risk approval gate (the user, 2026-11-30: "This high-risk switch should be in
 * Fishball. That way the requests still come in, and inside Fishball you can ask the user for
 * approval through the question card"). The connector no longer refuses a high-risk allow; this
 * core setting (`HIGH_RISK.setting`, default on) does, for Fishball's own `approval_answer` only.
 *
 * On: an `approval_answer` with decision `allow` and risk `high` must carry `userApproval:
 * {cardId, questionId}` naming one of Fishball's own question cards whose answer the user gave,
 * delivered, picking the option the card marked `approve: true` (questions.js `approvedBy`). A skip,
 * free text or another option approves nothing. Each approval is used up by one allow (one card
 * answer approves one request); a refused or failed send gives it back. Off: Fishball allows on its
 * own judgment. Either way core strips `userApproval` before the call: it is Fishball's field, not
 * the connector's (its schema refuses unknown fields), and the request still reaches only Fishball.
 * Checked host side, before anything is sent, so the model cannot talk its way past it.
 */
import { APPROVAL, MCP } from '../../contracts/constants.js'
import { QUESTION_CARD } from './constants.js'

export const HIGH_RISK = Object.freeze({
  /** Core's setting path (main/config.js) and its default (the user: on). */
  setting: Object.freeze(['approvals', 'highRiskNeedsUser']),
  default: true,
  /** The extra `approval_answer` argument this gate reads and strips. */
  argument: 'userApproval',
  risk: 'high',
  refusal: Object.freeze({
    needed: 'user-approval-required',
    invalid: 'user-approval-invalid',
  }),
  /** Model-facing reasons (PROPOSED wording). */
  text: Object.freeze({
    needed: 'A high-risk allow needs the user\'s approval first: ask them with your own ask_user card (one single-choice question whose approving option has approve: true), then send approval_answer again with userApproval {cardId, questionId}.',
    [QUESTION_CARD.approval.unknownCard]: 'userApproval names no question card of yours.',
    [QUESTION_CARD.approval.notApproved]: 'The user has not approved on that question (no answer yet, skipped, or another option). Do not allow.',
    [QUESTION_CARD.approval.used]: 'That approval was already used for another request; ask the user again.',
    invalid: 'userApproval must be {cardId, questionId}, both strings.',
  }),
  /** The JSON schema of the argument, added to approval_answer's own (façade tool definition). */
  schema: Object.freeze({
    type: 'object',
    description: 'Only for allow with risk "high": the cardId and questionId of your ask_user question the user answered by picking its approve option.',
    properties: Object.freeze({ cardId: Object.freeze({ type: 'string' }), questionId: Object.freeze({ type: 'string' }) }),
    required: Object.freeze(['cardId', 'questionId']),
    additionalProperties: false,
  }),
})

const refusal = (code, message) => Object.freeze({ ok: false, code, message })
const isText = (value) => typeof value === 'string' && value !== ''

/**
 * @param {object} options
 * @param {() => boolean} options.enabled the setting, read at each call
 * @param {(ref: {cardId: string, questionId: string}, give?: boolean) => Promise<{ok: boolean, code?: string}>} options.useApproval
 *   the question cards' one-shot approval (questions.js)
 * @returns {{tool: string, schema: object, guard(args: object, send: (args: object) => Promise<object>): Promise<object>}}
 */
export function createHighRiskGate({ enabled, useApproval }) {
  /** Sends `args` without the gate's own field. */
  const withoutRef = ({ [HIGH_RISK.argument]: _ref, ...rest }) => rest
  return Object.freeze({
    tool: MCP.tools.approvalAnswer,
    argument: HIGH_RISK.argument,
    schema: HIGH_RISK.schema,
    async guard(args, send) {
      const gated = enabled() && args?.answer?.decision === APPROVAL.decision.allow && args.answer.risk === HIGH_RISK.risk
      if (!gated) return send(withoutRef(args))
      const ref = args[HIGH_RISK.argument]
      if (ref === undefined) return refusal(HIGH_RISK.refusal.needed, HIGH_RISK.text.needed)
      if (!isText(ref?.cardId) || !isText(ref?.questionId)) return refusal(HIGH_RISK.refusal.invalid, HIGH_RISK.text.invalid)
      const used = await useApproval(ref)
      if (used.ok !== true) return refusal(used.code, HIGH_RISK.text[used.code])
      const result = await send(withoutRef(args))
      // Not accepted (refused, or failed before sending): the approval was not spent on a decision.
      if (result?.ok !== true) await useApproval(ref, true)
      return result
    },
  })
}
