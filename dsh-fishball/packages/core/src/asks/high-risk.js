/**
 * Fishball's high-risk approval gate (the user, 2026-11-30: "This high-risk switch should be in
 * Fishball. That way the requests still come in, and inside Fishball you can ask the user for
 * approval through the question card"). The connector no longer refuses a high-risk allow; this
 * core setting (`HIGH_RISK.setting`, default on) does, for Fishball's own calls only.
 *
 * On: an allow with risk `high` (`approval_answer`, or `prompt_answer` on a managed session's
 * showing prompt) must carry `userApproval: {cardId, questionId}` naming one of Fishball's own
 * question cards whose answer the user gave, delivered, picking the option the card marked
 * `approve: true` (questions.js `approvedBy`), on a question that names this very request
 * (`request: {sessionId, requestId}`: the approvalId, or the prompt's promptId; the user,
 * 2026-11-30: one answered question approves exactly one request, once). A skip, free text or another option approves
 * nothing. Each approval is used up by one allow (one card answer approves one request); it is
 * given back only when the call is known not to have been accepted (a refusal, or a failure before
 * sending): a call that may have reached the connector keeps it spent. Off: Fishball allows on its
 * own judgment. `userApproval` is read at the call's top level, or beside the decision when the tool
 * nests it (approval_answer's `answer`); either way core strips it before the call: it is Fishball's
 * field, not the connector's (its schema refuses unknown fields), and the request still reaches only Fishball.
 * Checked host side, before anything is sent, so the model cannot talk its way past it.
 *
 * The risk is the one Fishball names, with one floor the host sets itself (the owner, 2026-12-22): a request for
 * `danger-full-access` is high whatever it is named, and is never granted ahead (`ownerOnly`, events/answers.js
 * `needsOwner`). Known limit: any other call named `low` is not gated, a showing DSH prompt (`prompt_answer`) included,
 * whose arguments core never sees; the persona's rubric decides those (DESIGN, high-risk row).
 */
import { APPROVAL, MCP } from '../../contracts/constants.js'
import { TEXT as FACADE_TEXT } from '../bridge/constants.js'
import { isRecord } from './question-shape.js'

export const HIGH_RISK = Object.freeze({
  /** Core's setting path (main/config.js) and its default (the user: on). */
  setting: Object.freeze(['approvals', 'highRiskNeedsUser']),
  default: true,
  /**
   * The tools an allow goes through, and where each keeps its decision and risk. `nested`: the object
   * holding them below the call's top level, where a model also puts `userApproval` beside them (seen in
   * the lab, 2026-12-11: every allow of approval_answer carried it in `answer`, and the gate, reading
   * the top level only, refused each one as unapproved although the card was approved).
   */
  tools: Object.freeze({
    [MCP.tools.approvalAnswer]: Object.freeze((args) => ({ decision: args?.answer?.decision, risk: args?.answer?.risk, request: { sessionId: args?.sessionId, requestId: args?.approvalId }, nested: 'answer', offered: true })),
    [MCP.tools.promptAnswer]: Object.freeze((args) => ({ decision: args?.decision, risk: args?.risk, request: { sessionId: args?.sessionId, requestId: args?.promptId } })),
  }),
  /** The extra argument this gate reads and strips. */
  argument: 'userApproval',
  /**
   * C06: the caller context a bridge hands the gate (and the gate passes to `useApproval`).
   * `task` is present only for a task's work-tool call, after the bridge has admitted the
   * work-session binding and pending offer; main's and plugin scoped calls carry only the
   * target epoch, so main cannot decide a request an active task owns.
   */
  caller: Object.freeze({
    task: 'task', taskId: 'taskId', bindingId: 'bindingId',
    taskSessionId: 'taskSessionId', workerSessionId: 'workerSessionId',
    requestId: 'requestId', offerId: 'offerId', targetId: 'targetId', endpointEpoch: 'endpointEpoch',
  }),
  /** Every refusal of the gate and of the cards' one-shot approval (questions.js `useApproval`). */
  refusal: Object.freeze({
    needed: 'user-approval-required',
    invalid: 'user-approval-invalid',
    unknownCard: 'user-approval-unknown',
    notApproved: 'user-approval-not-given',
    used: 'user-approval-used',
    otherRequest: 'user-approval-other-request',
    /** C06/PS1: a Project-issued card (or Project-scoped projected card) is never approval proof. */
    projectCard: 'user-approval-project-card',
  }),
  /** Model-facing reasons (PROPOSED wording). The tool names are base names; the model sees each target's own. */
  text: Object.freeze({
    'user-approval-required': 'A high-risk allow needs the user\'s approval first: ask them with your own ask_user card (one single-choice question whose approving option has approve: true), then send the allow again with userApproval {cardId, questionId}.',
    'user-approval-invalid': 'userApproval must be {cardId, questionId}, both strings.',
    'user-approval-unknown': 'userApproval names no question card of yours.',
    'user-approval-not-given': 'The user has not approved on that question (no answer yet, skipped, or another option). Do not allow.',
    'user-approval-used': 'That approval was already used; ask the user again.',
    'user-approval-other-request': 'That question approves another request: its request {sessionId, requestId} must name this session and this approvalId (or promptId). Ask the user about this request.',
    'user-approval-project-card': 'A Project card is not proof of the user\'s high-risk approval: only a main-manager card or the bound task\'s own card can approve a request. Nothing was sent.',
    [MCP.refusal.forbidden]: 'This request is not yours to answer: only the task that owns the worker may decide its work request. Nothing was sent.',
    [MCP.refusal.expired]: 'That work request is no longer open to this task (not its latest pending offer under the admitted binding). Nothing was sent.',
    [MCP.refusal.alreadySettled]: 'That work request is already answered, settled or withdrawn. Nothing was sent.',
    ownerOnly: 'This request asks for danger-full-access, or its call cannot be read any more, so it is high risk whatever risk you name, and it cannot be granted ahead. Nothing was sent. Ask the user with your own ask_user card about this very request, then send an allow with risk "high" and userApproval {cardId, questionId}; or reject it.',
    unchecked: 'The approval could not be checked; nothing was sent. Try again.',
  }),
  /** The JSON schema of the argument, added to the gated tools' own (façade tool definitions). */
  schema: Object.freeze({
    type: 'object',
    description: 'Only for an allow with risk "high": the cardId and questionId of your ask_user question the user answered by picking its approve option.',
    properties: Object.freeze({ cardId: Object.freeze({ type: 'string' }), questionId: Object.freeze({ type: 'string' }) }),
    required: Object.freeze(['cardId', 'questionId']),
    additionalProperties: false,
  }),
})

const refusal = (code, message) => Object.freeze({ ok: false, code, message })
const isText = (value) => typeof value === 'string' && value !== ''
/** Whether a call's answer proves it was not accepted: a refusal, or a failure before anything was sent (bridge TEXT). */
const notAccepted = (result) => result?.ok !== true && result?.message !== FACADE_TEXT.maybeSent

/**
 * @param {object} options
 * @param {() => boolean} options.enabled the setting, read at each call
 * @param {(ref: {cardId: string, questionId: string}, request: {sessionId: string, requestId: string}, give?: boolean, caller?: object) => Promise<{ok: boolean, code?: string}>} options.useApproval
 *   the question cards' one-shot approval (questions.js); `caller` is the context the bridge attached to
 *   this call, so a task card is accepted only by the bound task Session that issued it
 * @param {(request: {sessionId: string, requestId: string}, caller: object | undefined) => Promise<{ok: boolean, code?: string}>} [options.authorize]
 *   C06: whether the actual caller may decide this request, checked on every guarded call whether
 *   the high-risk switch is on or off; the card proof below is the extra threshold for a high-risk
 *   allow, never the permission to decide at all
 * @param {(request: {sessionId: string, requestId: string}, caller: object | undefined) => boolean} [options.ownerOnly]
 *   whether the request itself, not the risk the caller names, needs the owner's card
 * @returns the bridge's `guard` option
 */
export function createHighRiskGate({ enabled, useApproval, authorize, ownerOnly = () => false }) {
  /** `record` without the gate's own field. */
  const dropRef = ({ [HIGH_RISK.argument]: _ref, ...rest }) => rest
  /** `args` without the gate's field, at the top level and in the `nested` object. */
  const withoutRef = (args, nested) => {
    const top = dropRef(args)
    return nested && isRecord(args[nested]) ? { ...top, [nested]: dropRef(args[nested]) } : top
  }
  /** The reference the call carries: at its top level (even a malformed one, such as null), else beside its decision. */
  const refOf = (args, nested) => (Object.hasOwn(args, HIGH_RISK.argument) || !nested || !isRecord(args[nested])
    ? args[HIGH_RISK.argument] : args[nested][HIGH_RISK.argument])
  return Object.freeze({
    tools: Object.freeze(Object.keys(HIGH_RISK.tools)),
    argument: HIGH_RISK.argument,
    schema: HIGH_RISK.schema,
    async guard(name, args, send, caller) {
      const { decision, risk, request, nested, offered } = HIGH_RISK.tools[name](args)
      const sendWithout = () => send(withoutRef(args, nested))
      // C06: permission is a precondition for both tools and both kinds of decision, with the switch on or off.
      if (authorize !== undefined) {
        let allowed
        try { allowed = await authorize(request, caller) } catch { allowed = undefined }
        if (allowed?.ok !== true) {
          const code = allowed?.code ?? MCP.refusal.operationFailed
          return refusal(code, HIGH_RISK.text[code] ?? HIGH_RISK.text.unchecked)
        }
      }
      const runs = decision === APPROVAL.decision.allow || decision === APPROVAL.decision.grant
      if (enabled() && offered && runs && (decision !== APPROVAL.decision.allow || risk !== APPROVAL.risk.high) && ownerOnly(request, caller)) {
        return refusal(HIGH_RISK.refusal.needed, HIGH_RISK.text.ownerOnly)
      }
      if (!enabled() || decision !== APPROVAL.decision.allow || risk !== APPROVAL.risk.high) return sendWithout()
      const ref = refOf(args, nested)
      if (ref === undefined) return refusal(HIGH_RISK.refusal.needed, HIGH_RISK.text[HIGH_RISK.refusal.needed])
      if (!isText(ref?.cardId) || !isText(ref?.questionId)) return refusal(HIGH_RISK.refusal.invalid, HIGH_RISK.text[HIGH_RISK.refusal.invalid])
      const used = await useApproval(ref, request, false, caller)
      if (used.ok !== true) return refusal(used.code, HIGH_RISK.text[used.code] ?? HIGH_RISK.text.unchecked)
      const result = await sendWithout()
      // Spent unless the call surely did not land: a maybe-sent call could have used it already.
      if (notAccepted(result)) await useApproval(ref, request, true, caller)
      return result
    },
  })
}
