/**
 * A task's answers to its workers' requests (W03; DESIGN §41.1; contracts `TASK_WORK.answers`): whether one answer
 * may be sent, judged from core's acceptance ledger alone, before anything reaches the connector. The connector
 * cannot tell main from a task or one task from another (they share one principal), so Fishball keeps the rule
 * itself: a task answers only
 * - the latest revision Fishball received of the request (its target epoch, its worker and its `approvalId`, as
 *   delivery.js `requestKeyOf` matches revisions), in a state Fishball holds (`fishball`: queued, or `admitted`);
 * - a request delivery.js routed to that very task under the very binding the call's worker holds now (the caller
 *   passes the binding the board's `workSession` admitted): a worker detached and attached again, even to the same
 *   task or step, does not answer what it raised under its earlier binding;
 * - one Fishball has not answered through these tools, whose `settlement` (by the user) and whose
 *   offer's `retirement` it has not received.
 * Which worker the call names is checked before this, by the board's `workSession` (bridge/index.js `workTask`).
 * Every other request is one answer, so a refusal never tells a task about another task's requests.
 */
import { MCP, STATE } from '../../contracts/constants.js'
import { WORK_ROUTE } from './constants.js'
import { requestKeyOf } from './delivery.js'
import { taskOwnerOf } from './wake.js'

/**
 * - `held`: the ledger states of a revision Fishball holds for its owner;
 * - `answeredField`: the ledger record field stamped (epoch milliseconds) once an answer through these tools was
 *   accepted by the connector, so a later answer is refused without a call, after a restart too.
 */
export const WORK_ANSWERS = Object.freeze({
  held: Object.freeze([STATE.fishball, STATE.admitted]),
  answeredField: 'answeredAt',
  refusal: Object.freeze({ expired: MCP.refusal.expired, settled: MCP.refusal.alreadySettled }),
})

/**
 * DSH's own marks of a sandbox escalation to full access: the reason its approval request states (dsh-sandbox
 * `approveEscalation`; the session's justification comes after it) and the call's argument.
 */
const FULL_ACCESS = Object.freeze({ mode: 'danger-full-access', argument: 'sandbox_permissions', reason: 'escalate sandbox to danger-full-access' })
function asksFullAccess(payload) {
  if (typeof payload?.reason === 'string' && payload.reason.startsWith(FULL_ACCESS.reason)) return true
  try { return JSON.parse(payload?.arguments)?.[FULL_ACCESS.argument] === FULL_ACCESS.mode } catch { return false }
}

/** The connector's own events, whose `sourceSessionId` is always the managed root session. */
const ROOT_EVENTS = Object.freeze([MCP.eventTypes.permission, MCP.eventTypes.question, MCP.eventTypes.planReview, MCP.eventTypes.turnFinished])

const refused = (code) => Object.freeze({ ok: false, code })

/**
 * @param options.ledger - the acceptance ledger (ledger.js).
 * @param options.now - the clock, epoch milliseconds.
 * @returns {{knownRoot: Function, needsOwner: Function, check: Function, answered: Function, heldByMain: Function, handedOverSince: Function}}
 *   - `heldByMain({targetId, endpointEpoch, sessionId, requestId})`: whether the request's latest offer was routed to main
 *     (`WORK_ROUTE.field` null) and is still held for it. Synchronous, writes nothing.
 *   - `handedOverSince({targetId, endpointEpoch, sessionId, since})`: whether the owner handed that session to Fishball after
 *     `since` (epoch ms), so its earlier task no longer explains it. Synchronous, writes nothing.
 *   - `knownRoot({targetId, endpointEpoch, sessionId})`: whether the connector itself named that id as a managed root
 *     session, by an event it raised for it. Synchronous, writes nothing.
 *   - `needsOwner({targetId, endpointEpoch, sessionId, requestId})`: whether only the owner's card may let that permission
 *     request through: it asks for full access, or its offer is not in the ledger any more, so nothing tells what it asks.
 *   - `check({taskId, bindingId, targetId, endpointEpoch, sessionId, requestId, offerId})`: `{ok: true, key}` (the offer's
 *     ledger key) or `{ok: false, code}` (`WORK_ANSWERS.refusal`). Synchronous, writes nothing.
 *   - `answered(key)`: records that the answer to the offer `key` was accepted; resolves once written.
 */
export function createWorkAnswers({ ledger, now }) {
  /** A settlement of the request (the same worker's), or a retirement of this very offer event, on the same target epoch. */
  function ended(records, offer, requestId) {
    return records.some(({ event }) => (event.type === MCP.eventTypes.settlement && event.payload?.approvalId === requestId
      && event.sourceSessionId === offer.event.sourceSessionId)
      || (event.type === MCP.eventTypes.retirement && event.payload?.retiredEventId === offer.eventId))
  }

  return Object.freeze({
    handedOverSince({ targetId, endpointEpoch, sessionId, since }) {
      return ledger.records().some(({ event, receivedAt }) => event.type === MCP.eventTypes.handover && event.sourceSessionId === sessionId
        && event.source.targetId === targetId && event.source.endpointEpoch === endpointEpoch && (receivedAt ?? event.at) > since)
    },
    needsOwner({ targetId, endpointEpoch, sessionId, requestId }) {
      const request = JSON.stringify([targetId, endpointEpoch, sessionId, requestId])
      const offers = ledger.records().filter((record) => requestKeyOf(record) === request)
      return offers.length === 0 || offers.some(({ event }) => asksFullAccess(event.payload))
    },
    knownRoot({ targetId, endpointEpoch, sessionId }) {
      return ledger.records().some(({ event }) => ROOT_EVENTS.includes(event.type) && event.sourceSessionId === sessionId
        && event.source.targetId === targetId && event.source.endpointEpoch === endpointEpoch)
    },
    heldByMain({ targetId, endpointEpoch, sessionId, requestId }) {
      const request = JSON.stringify([targetId, endpointEpoch, sessionId, requestId])
      const revisions = ledger.records().filter((record) => requestKeyOf(record) === request)
      const latest = revisions.reduce((newest, record) => (newest === undefined || record.event.offer.revision > newest.event.offer.revision ? record : newest), undefined)
      return latest !== undefined && latest[WORK_ROUTE.field] === null && WORK_ANSWERS.held.includes(latest.state)
    },
    check({ taskId, bindingId, targetId, endpointEpoch, sessionId, requestId, offerId }) {
      const onEpoch = ledger.records().filter(({ event }) => event.source.targetId === targetId && event.source.endpointEpoch === endpointEpoch)
      const request = JSON.stringify([targetId, endpointEpoch, sessionId, requestId])
      const revisions = onEpoch.filter((record) => requestKeyOf(record) === request)
      const offer = revisions.find((record) => record.event.offer.offerId === offerId && WORK_ANSWERS.held.includes(record.state))
      // Every revision counts for the latest, held or not: an older offer never answers once a newer one arrived.
      const latest = Math.max(...revisions.map((record) => record.event.offer.revision))
      if (offer === undefined || offer.event.offer.revision !== latest || taskOwnerOf(offer) !== taskId
        || offer[WORK_ROUTE.field].bindingId !== bindingId) return refused(WORK_ANSWERS.refusal.expired)
      if (offer[WORK_ANSWERS.answeredField] !== undefined || ended(onEpoch, offer, requestId)) return refused(WORK_ANSWERS.refusal.settled)
      return Object.freeze({ ok: true, key: offer.key })
    },
    answered: (key) => ledger.move(key, (current) => current[WORK_ANSWERS.answeredField] === undefined, () => ({ [WORK_ANSWERS.answeredField]: now() })),
  })
}
