/**
 * The live permission request behind an approval card (the owner, 2026-12-23): which request a reference names, whether
 * the card's issuer may decide it, how it stands now, and what it does. Everything a card says about its request comes
 * from here, i.e. from the connector that holds the call; a session only gives the reference and its reason.
 *
 * Two reads, for two uses. `stateOf` is core's own ledger and bindings, synchronous, for the listed card. `check` and
 * `inspect` also read the connector's live list, before anything is allowed: only that list proves the request still waits
 * under the same offer. The last word stays the connector's, which settles one live offer once, by its offer id.
 */
import { isDeepStrictEqual } from 'node:util'
import { APPROVAL, MCP } from '../../contracts/constants.js'
import { codeOf } from '../events/diagnostics.js'
import { APPROVAL_CARD, ASK_LOG } from './constants.js'
import { HIGH_RISK } from './high-risk.js'
import { undecidedOn } from '../manager/pending-requests.js'
import { isRecord, nonBlank } from './question-shape.js'

const U = APPROVAL_CARD.unavailable
const C = HIGH_RISK.caller
const T = MCP.tools
const EVERY_SESSION = Object.freeze({ reads: () => true })
const no = (reason) => Object.freeze({ ok: false, reason })

/** A second lock beside the connector's own judgement (the owner: such a request is never low). DSH's marks of a call that runs with full access: its session's mode, the reason of an escalation (dsh-sandbox), the call's argument. */
const FULL_ACCESS = Object.freeze({ mode: 'danger-full-access', argument: 'sandbox_permissions', reason: 'escalate sandbox to danger-full-access' })
function asksFullAccess(row) {
  if (row.sandboxMode === FULL_ACCESS.mode) return true
  if (typeof row.reason === 'string' && row.reason.startsWith(FULL_ACCESS.reason)) return true
  try { return JSON.parse(row.arguments)?.[FULL_ACCESS.argument] === FULL_ACCESS.mode } catch { return false }
}

const isText = (value) => typeof value === 'string'
const isPart = (part) => isRecord(part) && (part.mark === undefined || isText(part.mark)) && (part.mark === APPROVAL_CARD.masked ? part.text === undefined : isText(part.text))
/**
 * A row's assessment, or undefined when it has none a card can stand on: an older connector's, a malformed one, or one
 * that calls a full-access request low.
 */
function assessmentOf(row) {
  const { assessment } = row
  if (!isRecord(assessment) || !APPROVAL_CARD.risks.includes(assessment.risk) || !Array.isArray(assessment.labels) || !assessment.labels.every(isText)
    || !Array.isArray(assessment.fields) || !assessment.fields.every((field) => isRecord(field) && isText(field.name) && Array.isArray(field.parts) && field.parts.every(isPart))) return undefined
  return assessment.risk === APPROVAL.risk.low && asksFullAccess(row) ? undefined : assessment
}

/** The two ways a request reaches core: the connector's list of it, that list's rows and ids, and its answer. An offer has an `offerId`. */
const CHANNEL = Object.freeze({
  offer: Object.freeze({
    list: T.approvalsList, args: ({ sessionId }) => ({ sessionId }), rows: 'approvals', id: 'approvalId',
    answer: T.approvalAnswer, reject: ({ sessionId, requestId, offerId }, answer) => ({ sessionId, approvalId: requestId, offerId, answer }),
  }),
  prompt: Object.freeze({
    list: T.promptsList, args: () => ({}), rows: 'prompts', id: 'promptId',
    answer: T.promptAnswer, reject: ({ sessionId, requestId }, answer) => ({ sessionId, promptId: requestId, ...answer }),
  }),
})
const channelOf = ({ offerId }) => (offerId === undefined ? CHANNEL.prompt : CHANNEL.offer)
const sourceOf = ({ targetId, endpointEpoch }) => ({ targetId, endpointEpoch })

/**
 * @param {object} options
 * @param {{offersNamed: Function, standing: Function, answeredOffer: Function}} options.answers core's ledger of offers (events/answers.js)
 * @param {(request: object, caller: object) => {ok: boolean, code?: string}} options.authorize who may decide a request (main/index.js `authorizeApproval`)
 * @param {(event: object) => {taskId: string, bindingId: string} | null} options.ownerOf the task a worker works for now (wake-queue/recipients.js `ownerOfWork`); throws while that cannot be told
 * @param {() => readonly object[]} options.targets the DSHs' views (`targetId`, `endpointEpoch`, `name`)
 * @param {(source: object, tool: string, args: object) => Promise<object>} options.callTool one connector call, past the model's gate
 * @param {() => void} options.changed the listed cards may differ now (questions.js `bindingsChanged`)
 * @param {{warn: Function}} [options.logger]
 * @returns the `approvals` port of questions.js, and `inspect`, the high-risk gate's (high-risk.js)
 */
export function createApprovalRequests({ answers, authorize, ownerOf, targets, callTool, changed, logger }) {
  /** A read of a DSH that may hang: it fails after `readMs`, so one DSH never holds up the owner's answer. */
  const readTool = (...call) => Promise.race([callTool(...call), new Promise((_resolve, reject) => { AbortSignal.timeout(APPROVAL_CARD.readMs).addEventListener('abort', reject) })])
  const bindingOf = (request, caller) => ({ targetId: caller?.[C.targetId], endpointEpoch: caller?.[C.endpointEpoch], ...request })
  async function answered(binding) {
    try { await answers.answeredOffer(binding) } catch (error) { logger?.warn(ASK_LOG.answeredFailed, codeOf(error)) }
    changed()
  }
  const viewOf = (binding) => targets().find((view) => view.targetId === binding.targetId && view.endpointEpoch === binding.endpointEpoch)

  /** The rows of the connector's live list a request is in, or undefined when it cannot be read. */
  async function rowsOf(channel, binding) {
    try {
      const result = await readTool(sourceOf(binding), channel.list, channel.args(binding))
      return result?.ok === true && Array.isArray(result[channel.rows]) ? result[channel.rows].filter(isRecord) : undefined
    } catch { return undefined }
  }

  /** The request as the connector lists it now: `{ok: true, row, assessment}` or `{ok: false, reason}`. */
  async function read(binding) {
    const channel = channelOf(binding)
    if (viewOf(binding) === undefined) return no(U.unreadable)
    const rows = await rowsOf(channel, binding)
    if (rows === undefined) return no(U.unreadable)
    const row = rows.find((item) => item[channel.id] === binding.requestId && (channel === CHANNEL.offer || item.sessionId === binding.sessionId))
    if (row === undefined) return no(U.ended)
    if (channel === CHANNEL.offer && row.offerId !== binding.offerId) return no(U.changed)
    const assessment = assessmentOf(row)
    return assessment === undefined ? no(U.unsupported) : { ok: true, row, assessment }
  }

  /** Whether the board still has the worker with that task under the binding its request was routed by; the answer tool asks the same. */
  function heldBy(taskId, binding) {
    try {
      const owner = ownerOf({ sourceSessionId: binding.sessionId, source: sourceOf(binding) })
      return owner?.taskId === taskId && owner.bindingId === binding.bindingId ? undefined : U.moved
    } catch { return U.unreadable }
  }

  /** How the request stands for `issuer` by core's own records: a reason it can no longer be allowed, or undefined. */
  function stateOf(binding, issuer) {
    if (viewOf(binding) === undefined) return U.unreadable
    const standing = binding.offerId === undefined ? undefined : answers.standing(binding)
    if (standing !== undefined) return standing
    const allowed = authorize({ sessionId: binding.sessionId, requestId: binding.requestId }, {
      ...sourceOf(binding),
      ...(issuer.taskId === undefined ? {} : {
        [C.task]: { [C.taskId]: issuer.taskId }, [C.bindingId]: binding.bindingId, [C.taskSessionId]: issuer.sessionId,
        [C.workerSessionId]: binding.sessionId, [C.requestId]: binding.requestId, [C.offerId]: binding.offerId,
      }),
    })
    if (allowed.ok === true) return issuer.taskId === undefined ? undefined : heldBy(issuer.taskId, binding)
    return allowed.code === MCP.refusal.operationFailed ? U.unreadable : U.moved
  }

  /**
   * Every request `ref` names on the DSHs known now: an offer from the ledger; for main, which alone answers such a one,
   * also a prompt DSH is showing, or an offer the ledger does not hold (taken in under an earlier address, or long ago).
   */
  async function named(ref, issuer) {
    const offers = answers.offersNamed(ref).filter((binding) => viewOf(binding) !== undefined)
    if (offers.length > 0) return offers.map(({ bindingId, ...binding }) => (issuer.taskId === undefined ? binding : { ...binding, bindingId }))
    if (issuer.taskId !== undefined) return offers
    const lists = await Promise.all(targets().map(async (view) => {
      const prompts = (await rowsOf(CHANNEL.prompt, view) ?? []).filter((row) => row.promptId === ref && nonBlank(row.sessionId))
      const listed = prompts.length > 0 ? [] : (await undecidedOn(view, readTool, EVERY_SESSION, new Set())).filter(({ descriptor }) => descriptor?.offerId === ref)
      return [...prompts.map((row) => ({ ...sourceOf(view), sessionId: row.sessionId, requestId: ref })),
        ...listed.map(({ sessionId, descriptor }) => ({ ...sourceOf(view), sessionId, requestId: descriptor.approvalId, offerId: ref }))]
    }))
    return lists.flat()
  }

  return Object.freeze({
    /** The card of the one request `ref` names that `issuer` may decide: `{ok: true, approval}` or `{ok: false, reason}`. */
    async find(ref, issuer) {
      // A Project session decides no request.
      if (issuer.taskId === undefined && issuer.projectId !== undefined) return no(U.moved)
      const requests = await named(ref, issuer)
      if (requests.length !== 1) return no(U.ended)
      const [binding] = requests
      const state = stateOf(binding, issuer)
      if (state !== undefined) return no(state)
      const found = await read(binding)
      if (!found.ok) return found
      const { row, assessment } = found
      return { ok: true, approval: {
        ...binding, target: viewOf(binding)?.name ?? null, title: isText(row.title) ? row.title : '', toolName: isText(row.toolName) ? row.toolName : '',
        at: row.at ?? row.since, assessment,
      } }
    },

    stateOf,

    /** Why `approval` cannot be allowed now, read live, or undefined when it can. A rejection (`allows` false) only needs the same request, whatever it does by now. */
    async check(approval, issuer, allows) {
      const state = stateOf(approval, issuer)
      if (state !== undefined) return state
      const found = await read(approval)
      if (!found.ok) return found.reason
      if (!allows) return stateOf(approval, issuer)
      if (found.assessment.blocked !== undefined) return APPROVAL_CARD.blocked[found.assessment.blocked] ?? U.incomplete
      // What the card showed is what is allowed.
      return isDeepStrictEqual(found.assessment, approval.assessment) ? stateOf(approval, issuer) : U.changed
    },

    /** The gate's reading of the request an answer names: `{ok: true, assessment}` or `{ok: false, code, reason}`. */
    async inspect(request, caller) {
      const found = await read(bindingOf(request, caller))
      return found.ok ? found : { ...found, code: HIGH_RISK.unavailableCode[found.reason] ?? MCP.refusal.expired }
    },

    /** Whether the request is known to wait no longer (read live), or not under this offer: then an unconfirmed rejection needs no word. */
    async over(approval) {
      const found = await read(approval)
      return !found.ok && APPROVAL_CARD.over.includes(found.reason)
    },

    /** Rejects the request with the owner's words. It throws when the connector did not take it; nothing can allow the request any more either way. */
    async reject(approval, text) {
      const channel = channelOf(approval)
      const reason = [...text].slice(0, APPROVAL_CARD.rejectChars).join('')
      const result = await callTool(sourceOf(approval), channel.answer, channel.reject(approval, { decision: APPROVAL.decision.reject, reason }))
      if (result?.ok !== true) throw Object.assign(new Error(APPROVAL_CARD.rejectFailed), { code: result?.code })
      await answered(approval)
    },

    /** The connector accepted an answer to the request (high-risk.js): it sends no event for one, so core's own record ends the card. */
    answered: (request, caller) => answered(bindingOf(request, caller)),
  })
}
