/**
 * The connector's wake rules (owner-approved design docs/design/wake-queue, card D): how one
 * accepted ledger record becomes an occurrence of Fishball's one wake queue. Data and pure
 * functions only: no clock, no timer, no settings. The class is never configurable (D2): a
 * delivered connector event wakes as an ordinary event unless its type is one of
 * `WAKE_QUEUE.connectorContextTypes` (settlement, retirement, legacy state), which ride along as
 * non-waking context. Contributed and unknown types wake (PLAN "Connector events").
 */
import { WAKE_ORIGIN } from 'fishball-shared/wake-source'
import { PROJECT_SESSION, TEXT, WAKE_QUEUE } from '../../contracts/constants.js'
import { WAKE_TARGET_KIND } from '../wake-queue/store.js'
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
 * can be checked against its owner when it is rendered; a main item names none, as before (`laneTaskOf`).
 */
export function referenceOf(record) {
  const { event } = record
  const answerable = typeof event.offer?.offerId === 'string'
  const taskId = laneTaskOf(record)
  return {
    key: record.key, eventId: record.eventId, type: event.type, targetId: event.source.targetId, endpointEpoch: event.source.endpointEpoch,
    ...(answerable ? { offerId: event.offer.offerId } : {}),
    ...(answerable && typeof event.payload?.approvalId === 'string' ? { approvalId: event.payload.approvalId } : {}),
    ...(taskId === undefined ? {} : { [WORK_ROUTE.taskRef]: taskId }),
    ...(record[WORK_ROUTE.rerouteField] === undefined ? {} : { [WORK_ROUTE.rerouteField]: record[WORK_ROUTE.rerouteField] }),
  }
}

/** The task a record was routed to (W03, `WORK_ROUTE.field`), or undefined for main or a record not routed yet. */
export const taskOwnerOf = (record) => record[WORK_ROUTE.field]?.taskId

/** PS1-WORKER: the Project whose lane a record was routed to (its task has no Session of its own), or undefined. */
export const projectOwnerOf = (record) => record[WORK_ROUTE.field]?.[WORK_ROUTE.projectField]

/**
 * PS1-WORKER: the kind of lane a record belongs to (`WAKE_TARGET_KIND`): main's for an unrouted one or one routed to
 * Default Project (main is its root Project session), a Project's for one routed to another Project, else its task's.
 */
export function laneKindOf(record) {
  const projectId = projectOwnerOf(record)
  if (taskOwnerOf(record) === undefined || projectId === PROJECT_SESSION.defaultProjectId) return WAKE_TARGET_KIND.main
  return projectId === undefined ? WAKE_TARGET_KIND.task : WAKE_TARGET_KIND.project
}

/**
 * The task an item's reference names (`WORK_ROUTE.taskRef`): its routed task, but none on main's lane. A Default
 * Project route stays reference-equal to a main item queued before owners were decided (an upgrade from before W03),
 * so re-queuing it on main's lane is the queue's idempotent replay rather than a conflicting reuse of that identity.
 */
export const laneTaskOf = (record) => (laneKindOf(record) === WAKE_TARGET_KIND.main ? undefined : taskOwnerOf(record))

/**
 * The `CoreWakeInput` of one accepted record. The summary is the safe caption that names the
 * event by type, id and local target id only, never its payload; the model-facing content is
 * rendered from the ledger when the message is built (delivery.js `render`).
 */
export const wakeInputOf = (record) => ({
  origin: CONNECTOR_WAKE.origin,
  source: CONNECTOR_WAKE.source,
  // A rerouted record is an occurrence of its own on its new lane; its reference still names the ledger record.
  key: record[WORK_ROUTE.rerouteField] === undefined ? record.key : JSON.stringify([record.key, record[WORK_ROUTE.rerouteField]]),
  wake: wakes(record.event.type),
  summary: TEXT.silentLine(record.event),
  payloadRef: referenceOf(record),
})