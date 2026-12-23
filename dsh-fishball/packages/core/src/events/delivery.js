/**
 * The connector's side of Fishball's one wake queue (owner-approved design docs/design/wake-queue,
 * card D; ARCH "Source contracts": Connector). It is a pure producer: every record the acceptance
 * ledger gives to Fishball (state `fishball`) is enqueued once through core's `enqueueWake` port,
 * as an ordinary wake or as non-waking context by its type (wake.js). It never sends to DSH, never
 * activates the agent, reads no idle state and arms no timer: when the queue's message goes, and
 * into which turn, is the queue's driver's alone.
 *
 * What it exposes to that driver for its items (`origin` `connector`, `payloadRef` wake.js
 * `referenceOf`):
 * - `eligible(ref)`: whether the item may still be handed over: its record is still Fishball's
 *   and undelivered (`fishball`), and its target epoch is live (MULTI-1: a retired epoch's record
 *   stays in the ledger as read-only history and is never shown, since the only tools under its
 *   target id now reach the replacement endpoint). A superseded offer is no longer `fishball`;
 * - `render(ref)`: the model-facing blocks of one item for the message being frozen, with the
 *   existing untrusted framing (`present`). A non-waking item renders as one summary line (D2). A
 *   presenter failure gives the safe given-up notice in its place in this same message, never a
 *   retry turn (PLAN: "presenter failure uses the existing safe failure notice"). Called only while
 *   building the message that is detached, so a rendered item counts as handed until it settles;
 * - `settle(refs, outcome, reason?)`: the queue's outcome for items it took or dropped (wake.js
 *   `CONNECTOR_WAKE.outcome`), written to the ledger. It resolves once those ledger writes landed,
 *   so the session checkpoint before a model request can wait for the admission evidence. A failed
 *   write is logged and rejects the settlement: the queue then keeps the outcome unapplied and
 *   replays it (ARCH "Settle": retain terminal keys until the projections are durable), instead of
 *   acknowledging a ledger move that never landed.
 *
 * W03 (DESIGN §41.1): a work event goes to the task that owns its worker, never main. Before a record is first
 * queued, its owner is decided once by `ownerOf` (the board's active binding of `sourceSessionId` on the record's
 * target epoch) and written to its ledger record (`WORK_ROUTE.field`): a task-owned record is queued only on that
 * task's lane (`enqueueForTask`), any other on main's (`enqueueWake`). Because the owner is durable before the
 * queue write, a replay, a recovery or a later binding change re-queues it under the same owner (the queue's
 * identity includes the lane), never a second copy elsewhere. A record queued on main's lane before owners were
 * decided (no owner in the ledger) and now routed to a task has that main item withdrawn by the `enqueueForTask`
 * port (main/index.js), and `inLane` keeps it from showing meanwhile. PS1-WORKER: a record whose task has no Session of its
 * own is owned with its task's Project (recipients.js `ownerOfWork`) and queued on that Project's lane
 * (`enqueueForProject`, stamped with the Project and task; p_default's lane is main's), never on main's for another Project. An owner that cannot be read yet (the board
 * is starting and has no port yet) is not guessed: the record waits in `unpublished` until `republish` or the
 * next record.
 *
 * One request, one wake (the user, 2026-12-08; ARCH "Connector": request validity, not wake
 * supersession): an answerable event (one with an `offer`) is matched to the others of its request
 * by its target epoch, its worker (`sourceSessionId`, W03) and `payload.approvalId`:
 * - a revision Fishball already holds (queued, handed or admitted), or an older one, is not new
 *   work: it is discarded (`REASON.duplicateOffer`) and never enqueued;
 * - a newer revision replaces every older one still queued and unhanded: those are discarded
 *   (`REASON.supersededOffer`) and so stop being eligible, and the newer one's enqueue restarts the
 *   delay. An older one already handed (in a message being admitted) is left to its own outcome.
 *
 * Whether a record was delivered is decided by the ledger alone (decision 4.A). A record accepted
 * for Fishball but whose enqueue failed stays `fishball` in the ledger: it is enqueued again before
 * the next record and at every recovery, and the queue's identity makes any repeat idempotent
 * (ARCH: "Reconcile a missing queue write from durable Fishball ownership").
 *
 * The one-time upgrade (PLAN cutover step 3; wake-queue defect O-02): `importLegacy(migration)`
 * imports the ledger's live, eligible work through the queue's import coordinator, so it shares the
 * persisted upgrade window instead of being enqueued by `recover` as if it were new. Never called
 * here: the cutover's composition calls it explicitly, after the targets settled and before
 * `recover`; without it, `recover` enqueues every live `fishball` record as before.
 */
import { MCP, REASON, STATE, TEXT } from '../../contracts/constants.js'
import { LOG, RETIRED_EPOCH, WORK_ROUTE } from './constants.js'
import { codeOf } from './diagnostics.js'
import { CONNECTOR_WAKE, laneKindOf, laneTaskOf, projectOwnerOf, taskOwnerOf, wakes, wakeInputOf } from './wake.js'

const OUTCOME = CONNECTOR_WAKE.outcome
/**
 * `source`: the ledger's name in the queue's migration record (wake-queue/migration.js
 * `importSource`); each import's legacy id is the record's ledger key (ledger.js `recordKeyOf`).
 */
const LEGACY_IMPORT = Object.freeze({ source: 'connector-ledger' })

/**
 * An answerable record's request key (the header's "one request, one wake"): its target epoch, the worker that
 * raised it (W03) and the descriptor's `approvalId`, which every revision keeps (K1 offer id
 * `<approvalId>.r<revision>`); undefined for any other event.
 */
export function requestKeyOf(record) {
  const request = record.event.offer !== undefined ? record.event.payload?.approvalId : undefined
  return typeof request === 'string'
    ? JSON.stringify([record.event.source.targetId, record.event.source.endpointEpoch, record.event.sourceSessionId, request]) : undefined
}
const revisionOf = (record) => record.event.offer.revision

const textBlock = (text) => [{ type: TEXT.blockType, text }]

/**
 * MULTI-1: every set and map here is keyed by the ledger record's local key (ledger.js
 * `recordKeyOf`); the raw `eventId` is only logged and shown.
 * @param options.ledger - the acceptance ledger (ledger.js).
 * @param options.enqueueWake - core's queue port, `(CoreWakeInput) => Promise<void>`: resolves once
 *   the occurrence is durably recorded on main's lane (an idempotent replay included).
 * @param options.enqueueForTask - `(taskId, CoreWakeInput) => Promise<void>`: the same on that task's own lane
 *   (wake-queue/recipients.js); rejects when the task has no Session to address.
 * @param options.enqueueForProject - `(projectId, CoreWakeInput, taskId) => Promise<void>`: the same on that Project's
 *   lane, stamped `{projectId, taskId}` (PS1-WORKER); rejects while that lane cannot be addressed.
 * @param options.ownerOf - `(event) => TaskWorkOwner | null`: the task owning the event's worker now, or null
 *   for main (no worker, an unbound one, or a task without its own Session); throws when it cannot be told yet.
 * @param options.present - `(event) => ContentBlock[]`: the model-facing framing of one event (the
 *   bridge's untrusted block; owned by the wiring, not by this module).
 * @param options.uncertain - `(event) => boolean`: whether an event nobody owns may yet be a task's worker's.
 * @param options.live - `(source) => boolean`: whether an event's target epoch is current.
 * @param options.retiredEpoch - `(source) => boolean`: whether that epoch is over for good (the target has another one, or is
 *   gone), not merely without a running connection.
 * @param options.now - the clock, epoch milliseconds.
 * @param options.recheck - `() => void`: let the queue's driver look again at which of its items may be delivered.
 * @param options.logger - `{info, warn}` background log; never given payloads.
 */
export function createDelivery({ ledger, enqueueWake, enqueueForTask, enqueueForProject, present, ownerOf = () => null, uncertain = () => false, live = () => true, retiredEpoch = () => false, now = Date.now, recheck = () => {}, logger }) {
  /**
   * Keys this run enqueued (or is enqueuing) and not settled for good, so one record is published
   * once even when the interception's recovery moves it here before `recover` reads the ledger.
   */
  const published = new Set()
  /**
   * Keys this run discarded as superseded offers: ineligible at once, before their ledger write
   * lands, and still if that write failed (eligibility otherwise reads only the ledger, see
   * `eligible`). A few per request, kept for the run.
   */
  const superseded = new Set()
  /** Keys accepted for Fishball whose enqueue failed, oldest first: published again before the next. */
  const unpublished = []
  /** Keys rendered into a message the driver detached and has not settled yet (the header). */
  const handed = new Set()
  /** Keys whose content was the given-up notice; their admission records that reason. */
  const givenUp = new Set()
  /**
   * request key → record key → `{revision, admitted}` of every answerable record Fishball holds:
   * enqueued this run, or admitted (this run, or a run before, read once at recovery). In memory,
   * so no event scans the whole ledger; an admission is marked here before its ledger write lands.
   */
  const offers = new Map()
  let closed = false

  function holdOffer(record, admitted) {
    const request = requestKeyOf(record)
    if (request === undefined) return
    if (!offers.has(request)) offers.set(request, new Map())
    offers.get(request).set(record.key, { revision: revisionOf(record), admitted })
  }

  /** A record leaves `offers` when it stops being held, unless it was admitted (then it stays held). */
  function releaseOffer(record) {
    const request = record === undefined ? undefined : requestKeyOf(record)
    const held = offers.get(request)
    if (held?.get(record.key)?.admitted !== false) return
    held.delete(record.key)
    if (held.size === 0) offers.delete(request)
  }

  /**
   * Moves a record Fishball holds to an end state. A failed write is logged and rethrown, so a
   * queue settlement never reads it as applied (the header).
   */
  function finish(key, state, reason) {
    return ledger.move(key, (current) => current.state === STATE.fishball, () => ({ state, reason })).then((won) => {
      if (!won) return
      const { eventId, event: { type } } = ledger.get(key)
      if (state === STATE.admitted) logger?.info(LOG.admitted, eventId, type)
      else logger?.info(LOG.discarded, eventId, type, reason)
    }, (error) => {
      logger?.warn(LOG.deliverFailed, ledger.get(key)?.eventId, codeOf(error))
      throw error
    })
  }

  /**
   * `finish` for an intake decision no queue outcome waits on (a duplicate or superseded offer):
   * its failure is only logged (decision A2, 2026-11-14): the record stays `fishball` in the
   * ledger and a restart may show it again.
   */
  const finishIntake = (key, state, reason) => { void finish(key, state, reason).catch(() => {}) }

  /** A record leaves the message it was rendered into (settled, or handed back to the queue). */
  function unhand(key) {
    handed.delete(key)
    givenUp.delete(key)
  }

  /** Forget a record this run no longer holds: published, handed, given up or a held offer revision. */
  function forget(record) {
    published.delete(record.key)
    unhand(record.key)
    releaseOffer(record)
  }

  /**
   * One request, one wake (the header): decides a just-accepted answerable record against the
   * records of its request Fishball holds.
   * @returns whether `record` is a duplicate (then discarded here and never enqueued).
   */
  function dedupeOffer(record) {
    const held = offers.get(requestKeyOf(record))
    if (held === undefined) return false
    if ([...held.values()].some(({ revision }) => revision >= revisionOf(record))) {
      finishIntake(record.key, STATE.discarded, REASON.duplicateOffer)
      return true
    }
    // Every held record is an older revision now. Deleting while iterating a Map is safe.
    for (const [key, { admitted }] of held) {
      if (admitted || handed.has(key)) continue
      held.delete(key)
      superseded.add(key)
      published.delete(key)
      finishIntake(key, STATE.discarded, REASON.supersededOffer)
    }
    return false
  }

  const routed = (record) => record[WORK_ROUTE.field] !== undefined

  /**
   * The owner of the event a `retirement` without a source session is about, so it follows that event instead of going
   * to main; undefined for any other event, or when that event is unknown or main's.
   */
  function retiredOwner(event) {
    if (event.type !== MCP.eventTypes.retirement || typeof event.sourceSessionId === 'string') return undefined
    const about = ledger.records().find((record) => record.eventId === event.payload?.retiredEventId
      && record.event.source.targetId === event.source.targetId && record.event.source.endpointEpoch === event.source.endpointEpoch)
    return about?.[WORK_ROUTE.field] ?? undefined
  }

  /**
   * The record of `key` with its owner decided (the header): read once and written before any queue write. A
   * record that left `fishball` meanwhile keeps none and is answered as it is (the caller skips it).
   */
  async function withOwner(key) {
    const record = ledger.get(key)
    if (routed(record)) return record
    const owner = retiredOwner(record.event) ?? ownerOf(record.event)
    await ledger.move(key, (current) => current.state === STATE.fishball && !routed(current), () => ({
      [WORK_ROUTE.field]: owner, ...(owner === null && uncertain(record.event) ? { [WORK_ROUTE.uncertainField]: true } : {}),
    }))
    return ledger.get(key)
  }

  /** Why each waiting record could not be queued last, by key. */
  const undelivered = new Map()
  /** Enqueue one record on its owner's lane; on failure (an owner not readable yet included) it waits in `unpublished`. */
  async function enqueue(key) {
    try {
      const record = await withOwner(key)
      if (!routed(record)) return true
      const taskId = taskOwnerOf(record)
      const projectId = projectOwnerOf(record)
      const input = wakeInputOf(record)
      await (taskId === undefined ? enqueueWake(input) : projectId === undefined ? enqueueForTask(taskId, input) : enqueueForProject(projectId, input, record[WORK_ROUTE.field][WORK_ROUTE.detachedField] === true ? null : taskId))
      undelivered.delete(key)
      return true
    } catch (error) {
      // Tried again at every board change, so each cause is logged once.
      if (undelivered.get(key) !== codeOf(error)) logger?.warn(LOG.deliverFailed, ledger.get(key)?.eventId, codeOf(error))
      undelivered.set(key, codeOf(error))
      return false
    }
  }

  /**
   * Flushes run one at a time (W03): a record a running flush puts back in `unpublished` (its owner not readable yet)
   * is then seen by the next one, `republish` included, instead of being missed by a flush that started meanwhile.
   */
  let flushing = Promise.resolve()
  function flush(keys) {
    const run = flushing.then(() => flushNow(keys))
    flushing = run.catch(() => {})
    return run
  }

  /** Enqueue earlier failures first (in arrival order), then `keys`; a failure keeps the rest's order. */
  async function flushNow(keys) {
    const waiting = [...unpublished.splice(0), ...keys]
    for (const key of waiting) {
      // After close the rest stays `fishball` in the ledger; the next start's recovery queues it.
      // A record that left `fishball` meanwhile (superseded) needs no queue item.
      if (closed || superseded.has(key) || ledger.get(key)?.state !== STATE.fishball) continue
      if (!(await enqueue(key))) unpublished.push(key)
    }
  }

  /** Tracks one record as published by this run and holds it as an unadmitted offer revision. */
  function claim(record) {
    published.add(record.key)
    holdOffer(record, false)
  }

  /** Accepts one record as Fishball's and tracks it; false when it is a duplicate or already known. */
  function accept(record) {
    if (published.has(record.key) || dedupeOffer(record)) return false
    claim(record)
    return true
  }

  /** An earlier run's admissions count as held offers, so a late copy stays a duplicate. */
  function holdAdmitted() {
    for (const record of ledger.inOrder([STATE.admitted])) holdOffer(record, true)
  }

  /** The record a queue item names; undefined for an item of an occurrence its record has since left (`rerouted`). */
  const ofRef = (ref) => {
    const record = typeof ref?.key === 'string' ? ledger.get(ref.key) : undefined
    return record?.[WORK_ROUTE.rerouteField] === ref?.[WORK_ROUTE.rerouteField] ? record : undefined
  }

  /** Mark a waiting record's epoch as retired; a failed write is logged and tried again at the next recovery. */
  const markRetired = (key) => ledger.move(key, (current) => current.state === STATE.fishball, () => ({ [RETIRED_EPOCH.field]: now() }))
    .catch((error) => logger?.warn(LOG.deliverFailed, ledger.get(key)?.eventId, codeOf(error)))

  /** `eligible` of one ledger record (undefined: not eligible). */
  const eligibleRecord = (record) => record?.state === STATE.fishball && !superseded.has(record.key)
    && (live(record.event.source) || record[RETIRED_EPOCH.field] !== undefined)

  /**
   * W03: whether an item may be shown in the lane `target` (the queue record's own target; none: no lane check): an
   * item whose reference names the task its ledger record names only in a task lane, any other only in main's. Which
   * task's lane is the queue's (each lane takes only its own records, and a task's lane was addressed by that task);
   * this keeps a record's content out of main's lane once it is a task's, and out of every task's lane while it is
   * main's, even if a reference and its record ever disagreed (a pre-W03 main item of a record now routed to a task).
   * PS1-WORKER: a record routed to a Project shows only in a Project lane (`laneKindOf`); one routed to Default
   * Project shows on main's lane, naming no task like any main item (`laneTaskOf`).
   */
  const inLane = (record, ref, target) => target === undefined
    || (ref[WORK_ROUTE.taskRef] === laneTaskOf(record) && laneKindOf(record) === target.kind)

  /**
   * Durable facts only (the ledger and the target epochs), never this run's memory but the
   * superseded offers, so a queue item restored from an earlier run is judged the same. Meaningful
   * once `recover` resolved: before that a target epoch may not be live yet.
   */
  const eligible = (ref, target) => {
    const record = ofRef(ref)
    return eligibleRecord(record) && inLane(record, ref, target)
  }

  /**
   * The live, eligible legacy work, read without changing the ledger (the coordinator's `collect`).
   * The cutoff is the ledger as this call reads it: every record then in state `fishball` (accepted
   * for Fishball, not yet admitted or discarded) whose target epoch is live and that this run has
   * neither published nor superseded. Admitted, discarded, closed and interceptor-held records
   * (offered, open, committing) and retired epochs' records are not imported (PLAN cutover step 3).
   * Arrival (ledger sequence) order. Each is claimed here, with no await between the read and the
   * claim, so a record is imported OR goes the ordinary way (`publish`, `recover`), never both;
   * a record accepted after this read is new work for the ordinary path. Records imported together
   * are not matched against each other as offers, as in `recover`.
   * @param claimed - receives the records claimed here, so a failed import can release them.
   */
  function collectLegacy(claimed) {
    const events = []
    for (const record of ledger.inOrder([STATE.fishball])) {
      if (published.has(record.key) || !eligibleRecord(record)) continue
      claim(record)
      claimed.push(record)
      events.push({ legacyId: record.key, event: wakeInputOf(record) })
    }
    return { events }
  }

  function render(ref, target) {
    if (!eligible(ref, target)) return undefined
    const record = ofRef(ref)
    handed.add(record.key)
    if (record[RETIRED_EPOCH.field] !== undefined) return [...textBlock(RETIRED_EPOCH.note), ...presented(record)]
    return presented(record)
  }

  function presented(record) {
    if (!wakes(record.event.type)) return textBlock(TEXT.silentSummary([TEXT.silentLine(record.event)]))
    try {
      return present(record.event, record[RETIRED_EPOCH.field] === undefined)
    } catch (error) {
      givenUp.add(record.key)
      logger?.warn(LOG.presentGivenUp, record.eventId, record.event.type, REASON.presentGivenUp, codeOf(error))
      return textBlock(TEXT.presentGivenUp(record.eventId, record.event.type))
    }
  }

  /**
   * One item's outcome (`settle`); resolves when its ledger write, if any, landed. A returned item
   * stays published (pending in the queue again) and is rendered afresh when next taken.
   */
  function settleOne(record, outcome, reason) {
    const wasGivenUp = givenUp.has(record.key)
    if (outcome === OUTCOME.returned) { unhand(record.key); return undefined }
    forget(record)
    // Held as admitted from now on, before the ledger write lands, so a late revision is a duplicate.
    if (outcome === OUTCOME.admitted) { holdOffer(record, true); return finish(record.key, STATE.admitted, wasGivenUp ? REASON.presentGivenUp : REASON.handled) }
    if (outcome !== OUTCOME.discarded) return undefined
    // No reason: the queue replays an outcome after a restart and cannot tell a withdrawal from a Stop. The event is then
    // decided anew too, since a second delivery does less harm than a lost request.
    return (reason === undefined || reason === REASON.deliveryRetired) && projectOwnerOf(record) !== undefined
      ? rerouted(record) : finish(record.key, STATE.discarded, reason ?? REASON.userStopped)
  }

  /**
   * A record withdrawn from a Project's lane because its task moved (`REASON.deliveryRetired`) is still its worker's: while
   * a task holds that worker its owner is decided anew, so it reaches whoever leads or manages that task now, as an
   * occurrence of its own (`WORK_ROUTE.rerouteField`: a task may move back to a lane that already settled it). One whose
   * worker no task holds any more (the task closed) is discarded as before.
   */
  async function rerouted(record) {
    let owner
    try { owner = ownerOf(record.event) } catch { /* Not readable now: undecided, so it waits for the board like a new record. */ }
    const ownerless = owner === null || owner?.[WORK_ROUTE.detachedField] === true
    if (ownerless || !(live(record.event.source) || record[RETIRED_EPOCH.field] !== undefined)) return finish(record.key, STATE.discarded, REASON.deliveryRetired)
    const moved = await ledger.move(record.key, (current) => current.state === STATE.fishball, (current) => ({
      [WORK_ROUTE.field]: owner, [WORK_ROUTE.rerouteField]: (current[WORK_ROUTE.rerouteField] ?? 0) + 1,
    }))
    // A newer revision of its offer may have come meanwhile: then this one is a duplicate and ends here (`accept`).
    if (!moved || closed || !accept(ledger.get(record.key))) return
    await flush([record.key])
  }

  return Object.freeze({
    /**
     * A record just accepted for Fishball (state `fishball`): enqueued unless it is a duplicate
     * offer. Resolves once it is durably queued or its failure is logged; never rejects.
     */
    async publish(record) {
      if (closed || !accept(record)) return
      await flush([record.key])
    },
    /**
     * Startup: every record still `fishball` was accepted for Fishball and not admitted, by the
     * ledger alone (decision 4.A). Each live one is enqueued again, oldest first; the queue's
     * identity makes a record it already holds or settled an idempotent no-op. An earlier run's
     * admissions count as held offers, so a late copy stays a duplicate. Records recovered here are
     * not matched against each other (each is queued once, as before).
     */
    async recover() {
      holdAdmitted()
      const keys = []
      // A stop may have come between an epoch's retirement and the last of its marks (`retire`).
      const unmarked = ledger.inOrder([STATE.fishball]).filter((record) => routed(record) && record[RETIRED_EPOCH.field] === undefined && retiredEpoch(record.event.source))
      for (const { key } of unmarked) await markRetired(key)
      for (const record of ledger.inOrder([STATE.fishball])) {
        if (!eligibleRecord(record) || published.has(record.key)) continue
        claim(record)
        keys.push(record.key)
      }
      await flush(keys)
    },
    /**
     * The one-time upgrade import (the header; `collectLegacy` states the live-eligible cutoff).
     * Call it once the target epochs settled and before `recover`, never implicitly. The records
     * it claims (and, on a later start, the still-eligible ones the coordinator already recorded)
     * count as published, so `recover` and `publish` never enqueue them again; their ledger state
     * stays `fishball` until the queue settles them, as for any other connector item. Admitted
     * offers are held first, so offer dedup sees the same history as after `recover`. A failure
     * (the coordinator's read, validation or queue write) is rethrown for the cutover's recovery
     * after releasing this call's claims, so a retry or `recover` still reaches those records.
     * After `close` it imports nothing.
     * @param {{importSource: Function}} migration - wake-queue/migration.js `createMigration`.
     * @returns {Promise<object|undefined>} the recorded import entry `{version, atMs, mapping, quarantined}`.
     */
    async importLegacy(migration) {
      if (closed) return undefined
      holdAdmitted()
      const claimed = []
      let entry
      try {
        // The ledger is the authority on delivery (decision 4.A), so the import leaves no source
        // marker to clean up: an imported record settles through the queue like any other.
        entry = await migration.importSource({ name: LEGACY_IMPORT.source, collect: () => collectLegacy(claimed), cleanup() {} })
      } catch (error) {
        for (const record of claimed) forget(record)
        throw error
      }
      for (const { legacyId } of entry.mapping) {
        const record = ledger.get(legacyId)
        if (!published.has(legacyId) && eligibleRecord(record)) claim(record)
      }
      return entry
    },
    eligible,
    render,
    /**
     * W03: queue the records waiting in `unpublished` now (the board's task port was registered, so owners that
     * could not be read can be). Resolves once tried; never rejects.
     */
    async republish() {
      // Also with none waiting now: a flush under way may put one back after this call (flushes run one at a time).
      if (!closed) await flush([])
    },
    /**
     * @param {readonly object[]} refs - the items' `payloadRef`s.
     * @param {string} outcome - `CONNECTOR_WAKE.outcome`.
     * @param {string} [reason] - the REASON of a `discarded` outcome (`userStopped`, `claimTurnEnded`).
     */
    async settle(refs, outcome, reason) {
      const writes = []
      for (const record of refs.map(ofRef)) if (record !== undefined) writes.push(settleOne(record, outcome, reason))
      await Promise.all(writes)
    },
    /**
     * MULTI-1: a target epoch was retired (the DSH's address changed, or the target was removed). What was accepted under
     * it and not taken in yet still goes to the lane it is for, marked as information that can no longer be answered
     * (`RETIRED_EPOCH`), and settles there like any item; otherwise a report would vanish and its record stay open for
     * good. The mark is durable, so a restart delivers it too. Sends nothing.
     */
    async retire(retired) {
      // An unrouted record this run never published is older history (it was never anyone's), so it stays that.
      const waiting = ledger.inOrder([STATE.fishball]).filter((record) => retired(record.event.source) && (published.has(record.key) || routed(record)))
      for (const { key } of waiting) await markRetired(key)
      if (closed || waiting.length === 0) return
      const unclaimed = waiting.map(({ key }) => ledger.get(key)).filter((record) => !published.has(record.key) && eligibleRecord(record))
      unclaimed.forEach(claim)
      await flush(unclaimed.map(({ key }) => key))
      recheck()
    },
    /** Stop publishing before the ledger's owner closes it; nothing more becomes eligible. */
    close() { closed = true },
  })
}
