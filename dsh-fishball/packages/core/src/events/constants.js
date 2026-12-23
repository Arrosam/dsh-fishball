/**
 * Internal vocabulary of fishball-core's interception service and acceptance ledger (task
 * F-INTERCEPT; K3 `packages/core/contracts/events.d.ts`; design §6.4; requirements R-INT-01…09,
 * R-EVT-03; spikes V3-S2 `a499141`, V3-S3 `b4dca86`).
 *
 * The contract's values (default priority, `fenced`, the ledger, its states and reasons, the
 * presenter retry, the given-up notice, the message id) are K3's, in `contracts/constants.js`; the
 * `disconnected` answer is core's own `LINK.disconnected` there too (K3a). What stays here is this module's own vocabulary
 * (state groups, dispatch outcomes, the background log, misuse texts) and the DSH host values it
 * reads (session event types, the Cordis fiber state).
 */

import { LEDGER, STATE } from '../../contracts/constants.js'

/** States that hold the event for an interceptor and that a fallback may still move to Fishball. */
export const UNDECIDED = Object.freeze([STATE.offered, STATE.open])
/** States in which an interceptor's handler is still running (the record is "open", S2-Q1 B). */
export const INTERCEPTOR_HELD = Object.freeze([STATE.offered, STATE.open, STATE.committing])
/** End states: nothing more happens to the event (the retention clock starts here). */
export const FINISHED = Object.freeze([STATE.closed, STATE.admitted, STATE.discarded])
/** Every state but `offered` is a durable acceptance by one side, so core may ack (R-INT-08). */
export const ACKABLE = Object.freeze(Object.values(STATE).filter((state) => state !== STATE.offered))

/** What `intake` did with one polled event. */
export const DISPATCH = Object.freeze({ interceptor: 'interceptor', fishball: 'fishball', duplicate: 'duplicate', discarded: 'discarded', closed: 'closed' })

/**
 * W03: which session a connector record delivered to Fishball is for (DESIGN §41.1: work events go to the task that
 * owns the worker, never main). `field`: the ledger record's field holding it once decided, written before the
 * record is first queued: null for main, or `{taskId, stepId, bindingId}` (contracts `TaskWorkOwner`) for the task's
 * own Session, or (PS1-WORKER) the same plus `projectField` for a task without its own Session, whose record goes to
 * that Project's lane (p_default's: main's, stamped). A record without the field was never queued by this rule (it is
 * decided at its next publication). `detachedField`: that task no longer holds the worker (it was detached, closed, or its
 * start was undone), so the item is its Project manager's, stamped with the Project alone. `rerouteField`: how
 * often its owner was decided anew after a move (delivery.js `rerouted`). `uncertainField`: true on main's
 * record of a session that a lost start may have made (starts.js). `taskRef`: the `payloadRef` field naming a task-routed item's task.
 */
export const WORK_ROUTE = Object.freeze({ field: 'workOwner', taskRef: 'taskId', projectField: 'projectId', detachedField: 'detached', rerouteField: 'workReroute', uncertainField: 'workUncertain' })

/**
 * An event whose target epoch was retired before it was taken in (delivery.js `retire`). `field`: the ledger record's mark,
 * epoch milliseconds; `note`: what its reader is told first.
 */
export const RETIRED_EPOCH = Object.freeze({
  field: 'epochRetiredAt',
  note: 'Fishball notice: the address of the DSH this came from changed after it was received. It is information only: nothing can be answered, sent or stopped under the old address. If the work goes on, the worker must be attached to its task again.',
})

/**
 * Work-session starts (starts.js). `title`: how DSH stores a session's title (dsh-session-title), so both sides are compared
 * in that form: the characters it drops, and the UTF-8 bytes it keeps. `uncertainMs`: how long after a start's answer was
 * lost a session seen for the first time may still be the one it made, without proof.
 */
export const STARTS = Object.freeze({
  title: Object.freeze({ dropped: /[\u0000-\u0008\u000B\u000C\u000E-\u001F\u007F-\u009F\u200B\u200E\u200F\u202A-\u202E\u2060-\u2064\u2066-\u206F\uFEFF]/gu, maxBytes: 80 }),
  uncertainMs: 10 * 60_000,
  /** Starts kept at most, oldest dropped first; and for how long (ms): as long as the ledger can tell who was known before. */
  kept: 100,
  keptMs: LEDGER.finishedRetentionMs,
  store: Object.freeze({ domain: 'fishball_core_starts', version: 1, table: 'starts' }),
})

/** Retired Task Board v2 events can still arrive from a persisted mailbox. */
export const RETIRED_BOARD_EVENT = Object.freeze({
  types: Object.freeze(['work-lifecycle', 'work-arm-request']),
  reason: 'retired-task-board-event',
})

/**
 * DSH host vocabulary the delivery list observes live (dsh-agent / dsh-session types, the same on
 * 0.2.1-rc.5 and 0.2.2-rc.1). It is read from the agent's own session events as they are appended,
 * never from a host log (decision 4.A); Q05 reconciliation also reads the same agent Session's
 * persisted `snapshotEvents()` at bind to align an admission whose queue settlement was lost.
 */
export const HOST = Object.freeze({
  userMessage: 'user/message',
  assistantMessage: 'assistant/message',
  assistantAttempt: 'assistant/attempt',
  turnStart: 'turn/start',
  turnEnd: 'turn/end',
  /** The kind of a turn's end that is an error of the turn itself. */
  error: 'error',
  /** A crash-recovery synthetic `turn/end` (dsh-session `interruptedTurnClosers`), not a live turn end. */
  turnInterrupted: 'interrupted',
  /** A turn took a pending message, `{agent, message, turn}`. */
  inboxClaimed: 'agent/inbox/claimed',
  /** A message was inserted into an Agent's pending inbox, `{agent, message}` (L00 tracking). */
  inboxInserted: 'agent/inbox/inserted',
  /** A pending message was removed from the inbox unrun, `{agent, message}`. */
  inboxDiscarded: 'agent/inbox/discarded',
  agentStatus: 'agent/status',
  /** DSH's serial creation announcement, after setup and before restored input is released. */
  agentCreated: 'agent/created',
  /** Each appended session event, `(session, event)`, scoped to the agent's context. */
  sessionEvent: 'session/event',
  /** The awaited durability checkpoint DSH runs before every model request (checkpoint policy). */
  sessionFlush: 'session/flush',
  /**
   * The waterfall that decides a proposed step's messages, `({agent, messages, …}, next) →
   * {kind: 'enter', messages} | {kind: 'reject'}` (dsh-agent, both SDKs); `enter` its entering kind.
   */
  preStep: 'agent/pre-step',
  enter: 'enter',
  /** The source kind of a message the user typed (DSH's session controller; dsh-llm `MessageSourceMap.user`). */
  userSource: 'user',
  idle: 'idle',
  /** `turn/end` of a cancelled turn; its `reason.kind` is the cancel cause. */
  aborted: 'aborted',
  /** Cancel causes (dsh-session `AgentCancelCause`): the user's Stop, and owner teardown. */
  causeUser: 'user',
  causeDisposed: 'disposed',
  /** Cordis `FiberState.ACTIVE` (a const enum, so not exported at runtime; 4.0.5 and 4.1.0). */
  fiberActive: 2,
  /**
   * Options of Cordis's tracker (`symbols.tracker`, 4.0.5 and 4.1.0). A service object carrying it
   * is traced: inside its methods `this.ctx` is the caller's context (spike V3-S5 I1), which is how
   * the events service learns the registering plugin's fiber without a `ctx` argument.
   * `Symbol.for` gives the very symbol cordis exports as `symbols.tracker`; it is not imported
   * because `@deepseek-ai/cordis` is not one of core's peers, and core's manifest belongs to F-LINK
   * this wave.
   */
  tracker: Symbol.for('cordis.tracker'),
  trackerOptions: Object.freeze({ property: 'ctx', noShadow: true }),
  disposerLabel: 'fishball-core-events: interception',
})

/**
 * The background log (R-INT-09): one line per acceptance, commit and outcome, with the event id,
 * its type and a reason only. No payload, token or answer is ever logged (R-SEC-02).
 */
export const LOG = Object.freeze({
  /** The logger name the wiring row (F-WIRE) gives this module's `logger` port. */
  name: 'fishball-core-events',
  twin: 'interception: %s registered the same types and priority %s as %s',
  accepted: 'event %s (%s) accepted by interceptor %s',
  committing: 'event %s (%s) commit began by interceptor %s',
  closed: 'event %s (%s) closed by interceptor %s (%s)',
  toFishball: 'event %s (%s) goes to Fishball (%s)',
  admitted: 'event %s (%s) admitted to Fishball',
  discarded: 'event %s (%s) discarded before admission (%s)',
  replay: 'event %s replayed; dropped',
  ackFailed: 'event %s could not be acked (%s)',
  deliverFailed: 'event %s could not be delivered to Fishball yet (%s)',
  pruneFailed: 'acceptance ledger retention failed (%s)',
  presentFailed: 'event %s (%s) could not be presented to Fishball; retrying (%s)',
  presentGivenUp: 'event %s (%s) given up (%s): it could not be presented to Fishball (%s)',
  recoverFailed: 'event recovery failed (%s); intake continues',
  commitFenceFailed: 'event %s: the commit fence could not be written (%s); nothing was sent',
  fallbackFailed: 'event %s could not fall back to Fishball (%s); recovery settles it at the next start',
  offerFailed: 'event %s: its offer ended with a ledger failure (%s); recovery settles it at the next start',
})

/** `TypeError` texts of an invalid registration or call (K3 rule, DECIDED #17). */
export const MISUSE = Object.freeze({
  pluginId: 'intercept: pluginId must be a non-empty string',
  types: 'intercept: types must be a non-empty array of non-empty strings',
  filter: 'intercept: filter must be a function',
  priority: 'intercept: priority must be a finite number',
  handler: 'intercept: onEvent must be a function',
  release: 'release: options must be {toFishball: true}',
  record: 'acceptance ledger: malformed record',
})
