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
import { MCP, REASON, STATE } from '../../contracts/constants.js'
import { APPROVAL_CARD } from '../asks/constants.js'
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
 * A question DSH asks for its own grant, such as computer use of an application: marked by its intent, or by the question's
 * id when an older connector dropped that mark. The connector offers none of them any more; this is the second lock.
 */
const HOST_APPROVAL = Object.freeze({ intent: 'approval', ids: Object.freeze(['cua-app-access', 'cua-system-input']) })
const asksHostApproval = (payload) => Array.isArray(payload?.questions)
  && payload.questions.some((question) => question?.intent?.kind === HOST_APPROVAL.intent || HOST_APPROVAL.ids.includes(question?.id))

/** The connector's own events, whose `sourceSessionId` is always the managed root session. */
const ROOT_EVENTS = Object.freeze([MCP.eventTypes.permission, MCP.eventTypes.question, MCP.eventTypes.planReview, MCP.eventTypes.turnFinished])

const refused = (code) => Object.freeze({ ok: false, code })
/** Whether Fishball holds that offer for its owner: queued, taken in, or handed to a turn that failed before it took it in, whose request still waits. */
const holds = (record) => WORK_ANSWERS.held.includes(record.state) || (record.state === STATE.discarded && record.reason === REASON.claimTurnEnded)

/**
 * @param options.ledger - the acceptance ledger (ledger.js).
 * @param options.now - the clock, epoch milliseconds.
 * @returns {{ownerDecides: Function, uncertain: Function, routedTask: Function, seenBefore: Function, knownRoot: Function, offersNamed: Function, standing: Function, check: Function, answeredOffer: Function, answered: Function, heldByMain: Function, handedOverSince: Function}}
 *   - `heldByMain({targetId, endpointEpoch, sessionId, requestId})`: whether the request's latest offer was routed to main
 *     (`WORK_ROUTE.field` null) and is still held for it. Synchronous, writes nothing.
 *   - `ownerDecides({targetId, endpointEpoch, sessionId, requestId})`: whether that question is a grant DSH itself asks the
 *     owner for (computer use), which no Fishball session may answer. Synchronous, writes nothing.
 *   - `routedTask({targetId, sessionId})`: the task (`{taskId, endedAt}`) an event of that worker was last routed to, under
 *     any epoch of the target; undefined for none. `seenBefore({targetId, sessionId}, at)`: whether the owner handed that
 *     session over, or an event of it arrived before `at`. Both synchronous, writing nothing.
 *   - `uncertain({targetId, sessionId})`: whether that session may be a Project task's worker, without proof (starts.js), so
 *     main may not answer or direct it; an owner handover settles it. Synchronous, writes nothing.
 *   - `handedOverSince({targetId, sessionId, since})`: whether the owner handed that session to Fishball after
 *     `since` (epoch ms), so its earlier task no longer explains it. Synchronous, writes nothing.
 *   - `knownRoot({targetId, endpointEpoch, sessionId})`: whether the connector itself named that id as a managed root
 *     session, by an event it raised for it. Synchronous, writes nothing.
 *   - `offersNamed(offerId)`: the permission requests offered under that id, one binding each (`{targetId, endpointEpoch,
 *     sessionId, requestId, offerId, bindingId?}`, `bindingId` of the task it was routed to). Synchronous, writes nothing.
 *   - `standing({targetId, endpointEpoch, sessionId, requestId, offerId})`: `APPROVAL_CARD.unavailable`'s `ended` when that offer was
 *     answered, settled or withdrawn, `changed` when it is not the request's latest one, else undefined, also for a request the ledger does not know. Synchronous, writes nothing.
 *   - `check({taskId, bindingId, targetId, endpointEpoch, sessionId, requestId, offerId})`: `{ok: true, key}` (the offer's
 *     ledger key) or `{ok: false, code}` (`WORK_ANSWERS.refusal`). Synchronous, writes nothing.
 *   - `answeredOffer({targetId, endpointEpoch, sessionId, requestId, offerId})`: `answered` of that offer, when the ledger holds it.
 *   - `answered(key)`: records that the answer to the offer `key` was accepted; resolves once written.
 */
export function createWorkAnswers({ ledger, now, sameDsh = (targetId, other) => targetId === other }) {
  /** Every record a worker raised, under any epoch of its target, or before that DSH was removed and added again. */
  const workerRecords = (targetId, sessionId) => ledger.records().filter(({ event }) => event.sourceSessionId === sessionId && sameDsh(targetId, event.source.targetId))
  /** A settlement of the request (the same worker's), or a retirement of this very offer event, on the same target epoch. */
  function ended(records, offer, requestId) {
    return records.some(({ event }) => (event.type === MCP.eventTypes.settlement && event.payload?.approvalId === requestId
      && event.sourceSessionId === offer.event.sourceSessionId)
      || (event.type === MCP.eventTypes.retirement && event.payload?.retiredEventId === offer.eventId))
  }
  /** The offer the ids name, when it is its request's latest one (a copy Fishball holds before one it dropped), whether that offer was answered or ended, and whether the ledger knows the request at all. */
  function offerOf({ targetId, endpointEpoch, sessionId, requestId, offerId }) {
    const onEpoch = ledger.records().filter(({ event }) => event.source.targetId === targetId && event.source.endpointEpoch === endpointEpoch)
    const request = JSON.stringify([targetId, endpointEpoch, sessionId, requestId])
    const revisions = onEpoch.filter((record) => requestKeyOf(record) === request)
    const copies = revisions.filter((record) => record.event.offer.offerId === offerId)
    const offer = copies.find(holds) ?? copies[0]
    // Every revision counts for the latest, held or not: an older offer never answers once a newer one arrived.
    const latest = Math.max(...revisions.map((record) => record.event.offer.revision))
    return {
      known: revisions.length > 0,
      offer: offer?.event.offer.revision === latest ? offer : undefined,
      over: offer !== undefined && (offer[WORK_ANSWERS.answeredField] !== undefined || ended(onEpoch, offer, requestId)),
    }
  }

  return Object.freeze({
    ownerDecides({ targetId, endpointEpoch, sessionId, requestId }) {
      const request = JSON.stringify([targetId, endpointEpoch, sessionId, requestId])
      return ledger.records().some((record) => requestKeyOf(record) === request && asksHostApproval(record.event.payload))
    },
    routedTask({ targetId, sessionId }) {
      const routed = workerRecords(targetId, sessionId).filter((record) => taskOwnerOf(record) !== undefined)
      const last = routed.reduce((newest, record) => (newest === undefined || record.sequence > newest.sequence ? record : newest), undefined)
      return last === undefined ? undefined : { taskId: taskOwnerOf(last), endedAt: last.receivedAt ?? last.event.at }
    },
    uncertain({ targetId, sessionId }) {
      const records = workerRecords(targetId, sessionId)
      const marked = records.filter((record) => record[WORK_ROUTE.uncertainField] === true)
      return marked.length > 0 && !records.some(({ event, sequence }) => event.type === MCP.eventTypes.handover && sequence > marked.at(-1).sequence)
    },
    seenBefore({ targetId, sessionId }, at) {
      return workerRecords(targetId, sessionId).some(({ event, receivedAt }) => event.type === MCP.eventTypes.handover || (receivedAt ?? event.at) < at)
    },
    handedOverSince({ targetId, sessionId, since }) {
      // Given over under an earlier address of that DSH, or before it was removed and added again, counts too, as what is known of its tasks does.
      return ledger.records().some(({ event, receivedAt }) => event.type === MCP.eventTypes.handover && event.sourceSessionId === sessionId
        && sameDsh(targetId, event.source.targetId) && (receivedAt ?? event.at) > since)
    },
    offersNamed(offerId) {
      const copies = ledger.records().filter(({ event }) => event.type === MCP.eventTypes.permission && event.offer?.offerId === offerId)
      // One entry per request, from the copy Fishball holds: a repeat it dropped was never routed.
      const requests = new Map([...copies.filter((record) => !holds(record)), ...copies.filter(holds)].map((record) => [requestKeyOf(record), record]))
      return [...requests.values()].map(({ event, [WORK_ROUTE.field]: route }) => ({
        targetId: event.source.targetId, endpointEpoch: event.source.endpointEpoch, sessionId: event.sourceSessionId, requestId: event.payload.approvalId, offerId,
        ...(route?.bindingId === undefined ? {} : { bindingId: route.bindingId }),
      }))
    },
    standing(request) {
      const { offer, over, known } = offerOf(request)
      if (over) return APPROVAL_CARD.unavailable.ended
      return known && offer === undefined ? APPROVAL_CARD.unavailable.changed : undefined
    },
    knownRoot({ targetId, endpointEpoch, sessionId }) {
      return ledger.records().some(({ event }) => ROOT_EVENTS.includes(event.type) && event.sourceSessionId === sessionId
        && event.source.targetId === targetId && event.source.endpointEpoch === endpointEpoch)
    },
    heldByMain({ targetId, endpointEpoch, sessionId, requestId }) {
      const request = JSON.stringify([targetId, endpointEpoch, sessionId, requestId])
      const revisions = ledger.records().filter((record) => requestKeyOf(record) === request)
      const latest = revisions.reduce((newest, record) => (newest === undefined || record.event.offer.revision > newest.event.offer.revision ? record : newest), undefined)
      if (latest === undefined) return false
      // A record from before events were routed by task has no route at all; one main had taken in by then is main's.
      return latest[WORK_ROUTE.field] === null ? holds(latest)
        : latest[WORK_ROUTE.field] === undefined && latest.state === STATE.admitted
    },
    check({ taskId, bindingId, targetId, endpointEpoch, sessionId, requestId, offerId }) {
      const { offer, over } = offerOf({ targetId, endpointEpoch, sessionId, requestId, offerId })
      if (offer === undefined || !holds(offer) || taskOwnerOf(offer) !== taskId
        || offer[WORK_ROUTE.field].bindingId !== bindingId) return refused(WORK_ANSWERS.refusal.expired)
      if (asksHostApproval(offer.event.payload)) return refused(MCP.refusal.forbidden)
      if (over) return refused(WORK_ANSWERS.refusal.settled)
      return Object.freeze({ ok: true, key: offer.key })
    },
    /** An answer to the offer the ids name was accepted, whoever sent it. */
    async answeredOffer(request) {
      const { offer } = offerOf(request)
      if (offer !== undefined) await this.answered(offer.key)
    },
    answered: (key) => ledger.move(key, (current) => current[WORK_ANSWERS.answeredField] === undefined, () => ({ [WORK_ANSWERS.answeredField]: now() })),
  })
}
