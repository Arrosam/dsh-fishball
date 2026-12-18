/**
 * The connector's wake rules (owner-approved design docs/design/wake-queue, card D): how one
 * accepted ledger record becomes an occurrence of Fishball's one wake queue. Data and pure
 * functions only: no clock, no timer, no settings. The class is never configurable (D2): a
 * delivered connector event wakes as an ordinary event unless its type is one of
 * `WAKE_QUEUE.connectorContextTypes` (settlement, retirement, legacy state), which ride along as
 * non-waking context. Contributed and unknown types wake (PLAN "Connector events").
 */
import { WAKE_ORIGIN } from 'fishball-shared/wake-source'
import { TEXT, WAKE_QUEUE } from '../../contracts/constants.js'
import { WORK_ROUTE } from './constants.js'

/**
 * - `origin`: the origin core states for its connector producer (`CoreWakeInput.origin`);
 * - `source`: the producer namespace of every connector occurrence; with the ledger key (which
 *   already holds target, endpoint epoch and event id, ledger.js `recordKeyOf`) it is the queue
 *   identity, so a replay of the same event is idempotent and two targets' equal ids are two events;
 * - `outcome`: what the queue's driver tells `settle` about items it took or dropped:
 *   `admitted` (the session admitted the message carrying them), `discarded` (its claim ended
 *   unadmitted, with a REASON), `returned` (handed back unadmitted and pending again, e.g. owner
 *   teardown or a failed hand-over), `withdrawn` (dropped as no longer eligible, never shown).
 */
export const CONNECTOR_WAKE = Object.freeze({
  origin: WAKE_ORIGIN.connector,
  source: 'fishball-core-connector',
  outcome: Object.freeze({ admitted: 'admitted', discarded: 'discarded', returned: 'returned', withdrawn: 'withdrawn' }),
})

const CONTEXT_TYPES = new Set(WAKE_QUEUE.connectorContextTypes)

/** Whether a delivered event of `type` wakes Fishball (ordinary) or is non-waking context (D2). */
export const wakes = (type) => !CONTEXT_TYPES.has(type)

/**
 * The durable reference a queue item carries for one record, a superset of the legacy batch
 * reference the decoder also reads (fishball-shared/wake-source `legacyBatch`): its ledger key
 * settles it, and it names its target epoch. An answerable event names its request and offer too
 * (PLAN: "with epoch, request and offer identity"), so the undecided-request reminder can tell a
 * request a turn was handed. W03: an item routed to a task names that task (`WORK_ROUTE.taskRef`), so its lane
 * can be checked against its owner when it is rendered; a main item names none, as before.
 */
export function referenceOf(record) {
  const { event } = record
  const answerable = typeof event.offer?.offerId === 'string'
  const taskId = taskOwnerOf(record)
  return {
    key: record.key, eventId: record.eventId, type: event.type, targetId: event.source.targetId, endpointEpoch: event.source.endpointEpoch,
    ...(answerable ? { offerId: event.offer.offerId } : {}),
    ...(answerable && typeof event.payload?.approvalId === 'string' ? { approvalId: event.payload.approvalId } : {}),
    ...(taskId === undefined ? {} : { [WORK_ROUTE.taskRef]: taskId }),
  }
}

/** The task a record was routed to (W03, `WORK_ROUTE.field`), or undefined for main or a record not routed yet. */
export const taskOwnerOf = (record) => record[WORK_ROUTE.field]?.taskId

/**
 * The `CoreWakeInput` of one accepted record. The summary is the safe caption that names the
 * event by type, id and local target id only, never its payload; the model-facing content is
 * rendered from the ledger when the message is built (delivery.js `render`).
 */
export const wakeInputOf = (record) => ({
  origin: CONNECTOR_WAKE.origin,
  source: CONNECTOR_WAKE.source,
  key: record.key,
  wake: wakes(record.event.type),
  summary: TEXT.silentLine(record.event),
  payloadRef: referenceOf(record),
})