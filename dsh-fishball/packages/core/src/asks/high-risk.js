/**
 * Fishball's approval gate (the user, 2026-11-30: "This high-risk switch should be in Fishball. That way the requests
 * still come in, and inside Fishball you can ask the user for approval through the question card"; the owner, 2026-12-23:
 * the system judges the risk, and what it cannot tell counts as high). It stands before every `approval_answer` and
 * `prompt_answer`, for Fishball's own calls only, host side, so the model cannot talk its way past it.
 *
 * An allow or a grant first has its request read live (`inspect`, approval-requests.js): one that ended, changed or cannot
 * be read is refused, and so is one the owner rejected, with the core setting (`HIGH_RISK.setting`, default on) on or off.
 * The risk is the connector's assessment; the session names none, and one it sends anyway is dropped.
 * - A grant needs it low.
 * - An allow of anything else needs, with the setting on, `userApproval: {cardId, questionId}`: one of Fishball's own
 *   approval cards on which the owner clicked "Allow once" for this very request (questions.js `useApproval`). Off: Fishball
 *   allows on its own judgment. A `userApproval` that is given is checked and used up either way: a wrong one never
 *   counts as none.
 * Each approval is used up by one allow; it is given back only when the call is known not to have been accepted (a
 * refusal, or a failure before sending): a call that may have reached the connector keeps it spent. `userApproval` is
 * read at the call's top level, or beside the decision when the tool nests it (approval_answer's `answer`); either way
 * core strips it before the call: it is Fishball's field, not the connector's (its schema refuses unknown fields).
 */
import { APPROVAL, MCP } from '../../contracts/constants.js'
import { TEXT as FACADE_TEXT } from '../bridge/constants.js'
import { APPROVAL_CARD } from './constants.js'
import { isRecord } from './question-shape.js'

export const HIGH_RISK = Object.freeze({
  /** Core's setting path (main/config.js) and its default (the user: on). */
  setting: Object.freeze(['approvals', 'highRiskNeedsUser']),
  default: true,
  /**
   * The tools an allow goes through, and where each keeps its decision and request (an offer's with its `offerId`, null when
   * the call names none). `nested`: the object
   * holding them below the call's top level, where a model also puts `userApproval` beside them (seen in
   * the lab, 2026-12-11: every allow of approval_answer carried it in `answer`, and the gate, reading
   * the top level only, refused each one as unapproved although the card was approved).
   */
  tools: Object.freeze({
    [MCP.tools.approvalAnswer]: Object.freeze((args) => ({ decision: args?.answer?.decision, request: { sessionId: args?.sessionId, requestId: args?.approvalId, offerId: args?.offerId ?? null }, nested: 'answer' })),
    [MCP.tools.promptAnswer]: Object.freeze((args) => ({ decision: args?.decision, request: { sessionId: args?.sessionId, requestId: args?.promptId } })),
  }),
  /** The connector's argument only core fills in, from the assessment: no tool offers it. */
  risk: 'risk',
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
    /** A card an earlier build filed: its approval ended with the upgrade. */
    outdated: 'user-approval-outdated',
    rejected: 'user-approval-rejected',
    grantNeedsLowRisk: 'grant-needs-low-risk',
  }),
  /** The refusal code of a request that cannot be allowed now (`APPROVAL_CARD.unavailable`); any other is `expired`. */
  unavailableCode: Object.freeze({
    [APPROVAL_CARD.unavailable.unreadable]: MCP.refusal.operationFailed,
    [APPROVAL_CARD.unavailable.unsupported]: MCP.refusal.unsupportedOperation,
  }),
  /** Model-facing reasons (PROPOSED wording). The tool names are base names; the model sees each target's own. */
  text: Object.freeze({
    'user-approval-required': 'The system judges this request high risk, or cannot tell what it does, so the owner must allow it first. Nothing was sent. File ask_user with only approval {requestRef, reason}, requestRef being this offerId (or promptId); once the owner allowed it, send the allow again with userApproval {cardId, questionId}.',
    'user-approval-invalid': 'userApproval must be {cardId, questionId}, both strings.',
    'user-approval-unknown': 'userApproval names no question card of yours.',
    'user-approval-not-given': 'The user has not approved on that question (no answer yet, skipped, or another option). Do not allow.',
    'user-approval-used': 'That approval was already used; ask the user again.',
    'user-approval-other-request': 'That question approves another request: a card counts only for the very request it shows, this DSH, session and offerId (or promptId). Ask the user about this request.',
    'user-approval-project-card': 'A Project card is not proof of the user\'s high-risk approval: only a main-manager card or the bound task\'s own card can approve a request. Nothing was sent.',
    [MCP.refusal.forbidden]: 'This request is not yours to answer: only the task that owns the worker may decide its work request. Nothing was sent.',
    [MCP.refusal.expired]: 'That work request is no longer open to this task (not its latest pending offer under the admitted binding). Nothing was sent.',
    [MCP.refusal.alreadySettled]: 'That work request is already answered, settled or withdrawn. Nothing was sent.',
    'user-approval-outdated': 'That approval was given before the last upgrade and no longer counts. Ask the user again about this request.',
    'user-approval-rejected': 'The owner rejected this request, so it can never be allowed. Reject it if it is still open.',
    'grant-needs-low-risk': 'Only a request the system assesses as low risk can be granted ahead. Nothing was sent.',
    [APPROVAL_CARD.unavailable.ended]: 'That request is no longer open. Nothing was sent.',
    [APPROVAL_CARD.unavailable.changed]: 'That request was offered again under another offerId. Nothing was sent. Read the live requests again.',
    [APPROVAL_CARD.unavailable.unreadable]: 'The request cannot be read from its DSH now, so it cannot be allowed. Nothing was sent. Try again later.',
    [APPROVAL_CARD.unavailable.incomplete]: 'The request\'s arguments are incomplete, so it cannot be allowed. Reject it and have the session send shorter calls.',
    [APPROVAL_CARD.unavailable.unsupported]: 'That DSH\'s connector cannot say what the request does (it needs an update), so it cannot be allowed here. Reject it, or release the session so its own DSH asks the owner.',
    unchecked: 'The approval could not be checked; nothing was sent. Try again.',
  }),
  /** The JSON schema of the argument, added to the gated tools' own (façade tool definitions). */
  schema: Object.freeze({
    type: 'object',
    description: 'For an allow the owner had to decide: the cardId of your approval card for this very request, on which the owner chose Allow once, and its questionId "approval".',
    properties: Object.freeze({ cardId: Object.freeze({ type: 'string' }), questionId: Object.freeze({ type: 'string' }) }),
    required: Object.freeze(['cardId', 'questionId']),
    additionalProperties: false,
  }),
})

const refusal = (code, message = HIGH_RISK.text[code] ?? HIGH_RISK.text.unchecked, extra) => Object.freeze({ ...extra, ok: false, code, message })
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
 * @param {(request: object, caller: object | undefined) => Promise<{ok: true, assessment: {risk: string}} | {ok: false, code: string, reason: string}>} options.inspect
 *   the request as its connector lists it now (approval-requests.js)
 * @param {(request: object, caller: object | undefined) => boolean} options.declined whether the owner rejected it (questions.js)
 * @param {(request: object, caller: object | undefined) => Promise<void>} [options.answered] told of an answer the connector accepted; never rejects
 * @returns the bridge's `guard` option
 */
export function createHighRiskGate({ enabled, useApproval, authorize, inspect, declined, answered = async () => {} }) {
  /** `record` without the fields only core may write. */
  const dropOwn = ({ [HIGH_RISK.argument]: _ref, [HIGH_RISK.risk]: _risk, ...rest }) => rest
  /** `args` as the connector gets them: without those fields at either level, and with the assessed `risk` beside the decision. */
  const sentArgs = (args, nested, risk) => {
    const own = risk === undefined ? {} : { [HIGH_RISK.risk]: risk }
    const top = dropOwn(args)
    return nested && isRecord(args[nested]) ? { ...top, [nested]: { ...dropOwn(args[nested]), ...own } } : { ...top, ...own }
  }
  /** The reference the call carries: at its top level (even a malformed one, such as null), else beside its decision. */
  const refOf = (args, nested) => (Object.hasOwn(args, HIGH_RISK.argument) || !nested || !isRecord(args[nested])
    ? args[HIGH_RISK.argument] : args[nested][HIGH_RISK.argument])
  return Object.freeze({
    tools: Object.freeze(Object.keys(HIGH_RISK.tools)),
    argument: HIGH_RISK.argument,
    schema: HIGH_RISK.schema,
    omit: HIGH_RISK.risk,
    async guard(name, args, sendCall, caller) {
      const { decision, request, nested } = HIGH_RISK.tools[name](args)
      const send = async (sent) => {
        const result = await sendCall(sent)
        if (result?.ok === true) await answered(request, caller)
        return result
      }
      // C06: permission is a precondition for both tools and both kinds of decision, with the switch on or off.
      if (authorize !== undefined) {
        let allowed
        try { allowed = await authorize(request, caller) } catch { allowed = undefined }
        if (allowed?.ok !== true) return refusal(allowed?.code ?? MCP.refusal.operationFailed)
      }
      if (decision !== APPROVAL.decision.allow && decision !== APPROVAL.decision.grant) return send(sentArgs(args, nested))
      const refused = (code, reason) => refusal(code, HIGH_RISK.text[reason], { reason })
      let found
      try { found = await inspect(request, caller) } catch { found = undefined }
      if (found?.ok !== true) return refused(found?.code ?? MCP.refusal.operationFailed, found?.reason)
      if (!isRecord(found.assessment)) return refused(MCP.refusal.unsupportedOperation, APPROVAL_CARD.unavailable.unsupported)
      if (found.assessment.blocked === APPROVAL_CARD.incomplete) return refused(MCP.refusal.expired, APPROVAL_CARD.unavailable.incomplete)
      const low = found.assessment.risk === APPROVAL.risk.low
      const allow = () => send(sentArgs(args, nested, low ? APPROVAL.risk.low : APPROVAL.risk.high))
      if (decision === APPROVAL.decision.grant && !low) return refusal(HIGH_RISK.refusal.grantNeedsLowRisk)
      // One card answer allows one call; it says nothing about a grant, which stands on the low risk alone.
      const ref = decision === APPROVAL.decision.grant ? undefined : refOf(args, nested)
      // From here to the send nothing waits unless a card is used, so neither the switch nor a rejection can change in between.
      if (declined(request, caller)) return refusal(HIGH_RISK.refusal.rejected)
      if (ref === undefined) return low || !enabled() ? allow() : refusal(HIGH_RISK.refusal.needed)
      if (!isText(ref?.cardId) || !isText(ref?.questionId)) return refusal(HIGH_RISK.refusal.invalid)
      const used = await useApproval(ref, request, false, caller, found.assessment)
      if (used.ok !== true) return refusal(used.code)
      const result = await allow()
      // Spent unless the call surely did not land: a maybe-sent call could have used it already.
      if (notAccepted(result)) await useApproval(ref, request, true, caller)
      return result
    },
  })
}
