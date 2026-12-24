/**
 * The wake queue's driver (owner-approved design docs/design/wake-queue, card C; ARCH "The only
 * driver", "Linearization point", "Direct-message drain"): the ONE place that decides when Fishball
 * is idle and starts an automatic turn. Producers only enqueue (queue.js); nothing else sends.
 *
 * - Binding: each destination follows only its current published Agent (`bind` from its
 *   publication, `unbind` before a clear stops it or the Agent is disposed): main's manager session,
 *   or a task's original Session (which Agent may occupy a lane: recipients.js). Callbacks of an
 *   older binding change nothing but the outcome of their own messages.
 *   Each destination (`main` or a task's original session) has its own independent binding, timer,
 *   idle wait, activation state, failure backoff, recovery marker and turn-end listeners.
 * - Check: posted per destination off the publication stack (one coalesced microtask per target)
 *   on queue changes, publication, start, timer expiry, idle edge and turn end. Not due: one
 *   unref'd timer per target for its stored deadline. Due with no live binding: activate that
 *   target through `activate(target)`, then start over from current facts. Due but busy (a turn,
 *   or someone else's maintenance): one coalesced `whenIdle` continuation for that target alone,
 *   never blocking other targets, cancelling their timers or rewriting the stored deadline.
 * - Gate: `runMaintenance` takes the agent exclusively or refuses synchronously. Inside its
 *   synchronous job the binding and the deadline are read again, the whole eligible set is taken
 *   (queue.js `take`), frozen into one message (message.js) and handed with `followup` on the same
 *   call stack: no await, promise hop or callback between the last check and the insertion.
 * - Direct step: a step that carries a direct input (the owner's typed message, or a direct message
 *   from a registered channel) takes every eligible member into that same step
 *   (D1, D3), ahead of the input, so the input supplies the turn and no second one is sent.
 *   On a task lane that is not current (closing, closed, archived or retired), L00 refuses the
 *   direct input too: only a verified owner reopen admits a new generation's instruction.
 * - Outcome: an admission (`user/message` with the id) settles the members message.js verifies; a
 *   member stripped or changed goes back to pending. A claim the user removed or Stopped, or whose
 *   turn ended in error, is dismissed; one torn down with its owner goes back to pending with its
 *   stored deadline (handover.js `claimVerdict`). A member a direct step drained was never claimed
 *   on its own: it is dismissed only by an explicit dismissal (`WAKE_DRIVER.directDismissals`) or a turn
 *   that ended in an error, which drops all it had taken (owner, 2026-12-24); any other unadmitted end of
 *   that step gives it back with its stored deadline (ARCH "Direct-message drain" 4). DSH's checkpoint before a model request (`session/flush`) waits for those
 *   settlement writes.
 * - Reconciliation (Q05): DSH's session log and the queue can commit in either order. Before a binding
 *   delivers, its persisted `user/message` history and restored inbox are aligned with the queue by target
 *   and delivery identity: admitted copies are settled as missing outcomes and their source updates
 *   replayed; unabsorbed pending records stay pending; pending inbox copies are never counted as history.
 *   A continuation is cleared only on durable model progress (`assistant/message` / `assistant/attempt`) or
 *   a live turn end, never when `llm/stream` is entered before the model runs.
 * - Turn facts: every turn end of the bound session is published once to `onTurnEnd` listeners,
 *   off the publication stack; a turn end this binding did not see is never invented (ruling c).
 * - Watch checks (notices.js isCheck): given to an idle lane with nothing else waiting, or left out for good (`leaveOutChecks`).
 * - Standing (Q04): before a task lane activates, after each wait returns (idle, activation), inside the maintenance
 *   job right before `followup`, at the pre-step admission point and in the continuation branch, the lane's delivery
 *   standing (`standing(target)`, recipients.js) is read again; the judgement made when a batch was taken is never
 *   carried over. `held` delivers, resumes and settles nothing (it may change back); `retired`, or a record or claim
 *   of another delivery identity, is withdrawn as `REASON.deliveryRetired`: never admitted, never re-queued for the
 *   new binding or main. A handoff records the identity it was claimed under, and so does its continuation request.
 *
 * Deterministic: the clock (`now`) and timers are injected; host times come from session events.
 */
import { isDeepStrictEqual } from 'node:util'
import { appendPluginRecord, pluginRecordOf } from '@deepseek-ai/dsh-session-store'
import { decodeWakeSource, turnOutcomeOf, WAKE_ORIGIN, WAKE_REFUSAL } from 'fishball-shared/wake-source'
import { REASON, WAKE_QUEUE } from '../../contracts/constants.js'
import { HOST } from '../events/constants.js'
import { codeOf } from '../events/diagnostics.js'
import { createHandover } from '../events/handover.js'
import { CONNECTOR_WAKE } from '../events/wake.js'
import { isCheck } from './notices.js'
import { buildProjectMessage, buildWakeMessage, completeWakeItems, freezeWakeMessage, isProjectMessage, isProjectMessageRecord, projectMessageMatches, verifyAdmission, wakeDigest } from './message.js'
import { isWakeMessageId, messageIdOf, projectMessageIdOf } from './queue.js'
import { MAIN_TARGET, matchesTarget, WAKE_STORE, wakeRefusal, wakeTarget } from './store.js'

const HELD_REASON = Object.freeze({ unavailable: 'unavailable', briefPending: 'brief-pending', stopped: 'stopped' })

/**
 * - `retryMs`: a failed activation, hand-over or reconciliation is checked again after this long (and at any
 *   earlier progress): the interval ARCH "No admission" names for the queue;
 * - `log`: background log lines (printf format); never a message, a payload or a summary.
 */
export const WAKE_DRIVER = Object.freeze({
  retryMs: 5_000,
  /** DSH's stream hook name; no longer a dispatch checkpoint (Q05: entering it proves no model run). */
  stream: 'llm/stream',
  /**
   * Q05: the DSH plugin record appended to a Session before its handoff can be admitted. It carries the
   * frozen message's digest in the same append-only log as the `user/message`, so no second store write
   * or crash window exists; plugin records never enter the model-visible surface.
   */
  handoffRecord: Object.freeze({ type: 'plugin:fishball/wake-handoff', version: 1 }),
  resumePrefix: 'fb_resume_',
  resumeBlock: Object.freeze({ type: 'text', text: 'Continue the interrupted wake in the preceding context.' }),
  /**
   * The claim-end REASONs that also dismiss members a direct step drained: only the user's own Stop
   * (S2-Q3 A). A blocked step or a hook's or a parent's stop ends the direct input's
   * step, not the drained work, which goes back to pending (ARCH "Direct-message drain" 4: a
   * rejected step removes its trigger, never the other work).
   */
  directDismissals: Object.freeze([REASON.userStopped]),
  reject: Object.freeze({ kind: 'reject' }),
  runtimeContext: 'runtime-context',
  /**
   * What `activate(target)` resolves to for a destination it cannot activate on demand (a task Session that
   * is not live: resuming it by id is S05's): the lane then waits for that Session's publication (`bind`
   * posts it) or its next queue change, without a retry timer or a warning. Never a reason to activate
   * another destination.
   */
  awaitBinding: Symbol('fishball-core-wake: await binding'),
  /**
   * A lane's delivery standing (Q04), as `standing(target)` answers `{state, identity?, reason?}`: `current` (hand
   * over records of `identity`; main has none), `held` (temporarily not deliverable: nothing is handed, resumed or
   * withdrawn) or `retired` (this Session never receives the lane's records again: they are withdrawn).
   */
  standing: Object.freeze({ current: 'current', held: 'held', retired: 'retired' }),
  /** Held reasons that are not an L00 close/archive refusal: `unavailable` (standing unreadable) and S04a `brief-pending`. */
  heldReason: HELD_REASON,
  /** A held lane whose board standing could not be read: no closing/archived state is known, so a direct owner input still enters. */
  inputAllowedHeldReason: HELD_REASON.unavailable,
  inputAllowedHeldReasons: Object.freeze([HELD_REASON.unavailable, HELD_REASON.briefPending, HELD_REASON.stopped]),
  /** The log's reason for withdrawing records of a current lane: they carry another delivery identity. */
  identityChanged: 'identity-changed',
  /** The log's reason for giving up a continuation admitted in another Session incarnation (id or creation time). */
  sessionChanged: 'session-changed',
  log: Object.freeze({
    name: 'fishball-core-wake',
    activateFailed: 'the wake queue could not activate Fishball (%s); it checks again later',
    notBound: 'the wake queue has due work but no published manager to hand it to; it checks again later',
    handOverFailed: 'wake %s could not be handed over (%s); its members wait again',
    settleFailed: 'wake %s: its outcome could not be recorded (%s)',
    restoredKept: 'restored message %s carries the wake id prefix but no proof the queue owns it; it is left in place',
    listenerFailed: 'a turn-end listener failed (%s)',
    isolated: 'wake %s: %d member(s) this session no longer receives were withdrawn (%s)',
    withheld: 'wake %s was withheld from its step at admission (%s)',
    continuationDropped: 'the interrupted wake %s will not be resumed (%s)',
    reconcileFailed: 'the wake queue could not reconcile session history (%s); it checks again later',
  }),
})

const { outcome: OUTCOME } = WAKE_STORE
/** The kind of a DSH turn end that is the turn's own error, not a cancel. */
const TURN_ERROR = 'error'
/** A turn's own error code as DSH reports it, when it is a plain code word; its message may carry anything and is never passed on. */
const ERROR_CODE = /^[A-Za-z][\w.-]{0,63}$/
const errorCodeOf = (reason) => (typeof reason?.error?.code === 'string' && ERROR_CODE.test(reason.error.code) ? reason.error.code : undefined)
const { standing: STANDING } = WAKE_DRIVER
const CURRENT = Object.freeze({ state: STANDING.current })
const HELD = Object.freeze({ state: STANDING.held })
const STANDINGS = new Set(Object.values(STANDING))
// Identities are small JSON objects (recipients.js); stored copies come back with sorted keys, so compare by value.
const sameDelivery = (a, b) => isDeepStrictEqual(a ?? null, b ?? null)
/**
 * One record's verdict under its lane standing: `true` deliver, `false` withdraw as stale, `undefined`
 * hold (a Project-lane task stamp whose board read is transiently unavailable). A standing without an
 * `accepts` predicate keeps the Q04 identity comparison (main: no delivery; task: exact identity). `vet`, when given, is
 * the record's own rule (task-wakes.js) and comes first: it may keep a record waiting that the lane alone would withdraw.
 */
function recordVerdict(standing, record) {
  const own = typeof standing.vet === 'function' ? answerOf((entry) => standing.vet(entry, standing.opened), record) : true
  if (own !== true) return own
  return typeof standing.accepts === 'function' ? answerOf(standing.accepts, record) : sameDelivery(record.delivery, standing.identity)
}
function answerOf(judge, record) {
  try {
    const verdict = judge(record)
    return typeof verdict === 'boolean' ? verdict : undefined
  } catch { return undefined }
}
const deliverable = (standing) => (record) => recordVerdict(standing, record) === true
/** A continuation credential still names the lane's current identity (Q04). */
const continues = (request, standing) => standing.state === STANDING.current && sameDelivery(request.delivery, standing.identity)
/** …and the very Session incarnation it was admitted in. */
const sameIncarnation = (request, agent) => agent.id === request.sessionId
  && (agent.session?.header?.id === undefined || agent.session.header.id === agent.id)
  && agent.session?.header?.createdAt === request.createdAt
/** Whether `agent` may resume the continuation `request` now; else why not (a log reason). */
function resumeRefusal(request, standing, agent) {
  if (!sameIncarnation(request, agent)) return WAKE_DRIVER.sessionChanged
  if (!continues(request, standing)) return standing.reason ?? WAKE_DRIVER.identityChanged
  return undefined
}
const isDeck = ({ origin }) => origin === WAKE_ORIGIN.cardAnswer || origin === WAKE_ORIGIN.deckClose
const hasInput = (message) => message.source?.kind !== WAKE_DRIVER.runtimeContext
export const restoredMessages = (agent) => [...(agent.inbox?.nextTurn ?? []), ...(agent.inbox?.nextStep ?? [])]

/** The Session's creation identity, when it is well formed and names `agent` itself (Q05). */
const sessionCreationOf = (agent) => {
  const header = agent?.session?.header
  if (header === null || typeof header !== 'object') return undefined
  if (header.id !== undefined && header.id !== agent.id) return undefined
  if (!Number.isSafeInteger(header.createdAt) || header.createdAt < 0) return undefined
  return header
}

const sessionEventsOf = (agent) => {
  const session = agent?.session
  return typeof session?.snapshotEvents === 'function' ? session.snapshotEvents() : []
}

/**
 * Whether durable model progress followed the admitted event at `seq` (Q05): an assistant response
 * or attempt, or a live turn end. DSH's crash repair appends a synthetic `turn/end` with reason
 * `interrupted`; that is recovery, not proof the model ran, so entering `llm/stream` alone never counts.
 */
function modelProgressAfter(events, seq) {
  for (const event of events) {
    if (!(event.seq > seq)) continue
    if (event.type === HOST.assistantMessage || event.type === HOST.assistantAttempt) return true
    if (event.type === HOST.turnEnd && event.data?.reason?.kind !== HOST.turnInterrupted) return true
  }
  return false
}

const resumeMessage = (messageId) => freezeWakeMessage(WAKE_DRIVER.resumePrefix + messageId, { items: [], content: [WAKE_DRIVER.resumeBlock] })

/** Whether this Session log durably admitted this wake's continuation and has model progress after it. */
function continuationDone(events, messageId) {
  if (messageId === undefined) return false
  const expected = resumeMessage(messageId)
  return events.some((event) => event.type === HOST.userMessage && isDeepStrictEqual(event.data, expected)
    && modelProgressAfter(events, event.seq))
}

/** One validated Q05 handoff record, or undefined for any other event. */
function handoffRecordOf(event) {
  const record = pluginRecordOf(event)
  if (record?.type !== WAKE_DRIVER.handoffRecord.type) return undefined
  const data = record.data
  if (data?.version !== WAKE_DRIVER.handoffRecord.version || typeof data.messageId !== 'string' || typeof data.digest !== 'string') return undefined
  return data
}

/** The latest digest recorded for `messageId` before the admission event at `admissionSeq`, if any. */
function recordedHandoffDigest(events, admissionSeq, messageId) {
  let digest
  for (const event of events) {
    if (event.seq >= admissionSeq) break
    const data = handoffRecordOf(event)
    if (data?.messageId === messageId) digest = data.digest
  }
  return digest
}

/** The continuation request recorded for a verified admission, under the delivery identity it was claimed with. */
const continuationRequest = (messageId, agent, identity) => Object.freeze({
  messageId, sessionId: agent.id, createdAt: agent.session.header?.createdAt,
  ...(identity === undefined ? {} : { delivery: identity }),
})

// A direct step can change the ordered membership without changing the host's claimed id.
// Carry its original digest input, not references to stripped members or their content.
function underOriginalId(message, original) {
  if (!original) return message
  const idSeqs = original.source.idSeqs ?? Object.freeze(original.source.items.map(({ seq }) => seq))
  return Object.freeze({ ...message, source: Object.freeze({ ...message.source, idSeqs }) })
}

/**
 * The connector's items as a source view of the driver (`registerSource`), from card D's
 * `wakeSource` (`{origin, eligible(ref), render(ref), settle(refs, outcome, reason?)}`, events/
 * interception.js): the queue's outcomes map to the connector's (`CONNECTOR_WAKE.outcome`); a
 * dismissal keeps the REASON its claim ended with (undefined when it is replayed after a restart), a restored member is `returned` (pending again). Each record's own
 * lane (its `target`) goes with it, so an item is current and rendered only in its owner's lane (W03).
 */
export function connectorSourceView(source) {
  const C = CONNECTOR_WAKE.outcome
  const outcomeOf = Object.freeze({ [OUTCOME.admitted]: C.admitted, [OUTCOME.dismissed]: C.discarded, [OUTCOME.discarded]: C.withdrawn })
  return Object.freeze({
    origin: source.origin,
    isCurrent: (record) => source.eligible(record.payloadRef, record.target),
    present: (record) => source.render(record.payloadRef, record.target),
    settle: (record, outcome, reason) => source.settle([record.payloadRef], outcomeOf[outcome], reason),
    restored: (record) => source.settle([record.payloadRef], C.returned),
  })
}

/**
 * @param options.queue - the open queue (queue.js `createWakeQueue`).
 * @param options.activate - `(target) => Promise<agent>`: the target's background activation
 *   (manager/session.js `activate`); its publication calls `bind`. Resolving `WAKE_DRIVER.awaitBinding`
 *   instead leaves the lane waiting for its publication (recipients.js).
 * @param options.now - `() => number`: the clock, milliseconds (the queue's).
 * @param options.timers - `{setTimeout, clearTimeout}`; default the global ones.
 * @param options.logger - `{warn}` background log.
 * @param options.isDirectInput - `(message) => boolean`: the registry's owner or registered-channel
 *   check. Without a registry no input may drain the queue.
 * @param options.standing - `(target) => {state, identity?, reason?}` (`WAKE_DRIVER.standing`): the lane's delivery
 *   standing now (recipients.js `standing`). Default: every lane current with no identity, which delivers only
 *   unstamped records, as before Q04. A throw or an unknown state holds the lane.
 */
export function createWakeDriver({ queue, activate, now, timers = globalThis, logger, isDirectInput = () => false, standing: readStanding = () => CURRENT }) {
  let ready = false
  let closed = false
  /** target.sessionId (`undefined` for main, sessionId string for task) → per-target driver state. */
  const lanes = new Map()
  /** agent → normalized target it was bound to (persists past unbind/prune so late outcomes settle on the right target). */
  const agentTargets = new WeakMap()
  /** member seq → the REASON its claim ended with, read by its source view's settle. */
  const reasons = new Map()
  /** origin → registered view (`present`, `restored`). */
  const views = new Map()
  const followed = new WeakSet()

  const warn = (line, ...args) => logger?.warn(line, ...args)

  function targetQueueOf(target) {
    return target === MAIN_TARGET && typeof queue.forTarget !== 'function' ? queue : queue.forTarget(target)
  }

  function createLane(target) {
    return {
      target,
      queue: targetQueueOf(target),
      /** Current published binding `{agent}`: a new object per publication, so an old gate never matches. */
      bound: undefined,
      dispatchPaused: false,
      /** Until when a failed activation or hand-over waits before the next attempt (`retryLater`). */
      backoffUntilMs: 0,
      timer: undefined,
      posted: false,
      /** The `bound` gate currently awaiting `agent.whenIdle()`, coalescing idle waits per binding. */
      waitingGate: undefined,
      activating: false,
      /** The bound agent's open turn: `{turn, startedAtMs, admitted}`. */
      turn: undefined,
      /** Startup-inherited `awaitingRequest` for this target only. */
      recovery: undefined,
      /** messageId → the frozen message of a handoff this process made and has not seen end. */
      frozen: new Map(),
      /** messageId → the seqs a direct step drained into it (`preStep`), as opposed to an automatic claim. */
      drained: new Map(),
      /** messageId → the delivery identity its handoff was claimed under (Q04), checked again at admission. */
      claims: new Map(),
      /** messageIds whose handed copy was withdrawn (move/close) and must not be admitted by a later step. */
      withdrawn: new Set(),
      /** Binding agent whose persisted Session history has been aligned with the queue (Q05). */
      reconciledFor: undefined,
      /** The one in-flight reconciliation for this lane, coalescing concurrent checks (Q05). */
      reconciling: undefined,
      /**
       * The continuation request whose resume input a held lane took back out of a step (`admitCurrent`): that step's
       * rejected turn must not finish it (`fold`), so it resumes once the lane is current again.
       */
      withheldRequest: undefined,
      /** Settlement writes in flight for this target; DSH's checkpoint waits for them. */
      writes: new Set(),
      listeners: new Set(),
    }
  }

  function laneFor(rawTarget = MAIN_TARGET) {
    const target = wakeTarget(rawTarget)
    let lane = lanes.get(target.sessionId)
    if (lane === undefined) {
      lane = createLane(target)
      lanes.set(target.sessionId, lane)
    }
    return lane
  }

  function existingLaneOf(agent) {
    const target = agentTargets.get(agent)
    return target === undefined ? undefined : lanes.get(target.sessionId)
  }

  function laneOf(agent) {
    const target = agentTargets.get(agent)
    return target === undefined ? undefined : laneFor(target)
  }

  function targetOf(agent, target = MAIN_TARGET) {
    const normalized = wakeTarget(target)
    if (normalized.sessionId !== undefined && agent?.id !== normalized.sessionId) throw wakeRefusal(WAKE_REFUSAL.invalid)
    return normalized
  }

  // Drop quiescent task lanes so archived tasks do not accumulate driver state.
  function pruneLane(lane) {
    if (closed || lane.target === MAIN_TARGET) return
    if (lane.bound || lane.timer || lane.posted || lane.activating || lane.waitingGate || lane.reconciling
      || lane.dispatchPaused || lane.backoffUntilMs > now()
      || lane.frozen.size || lane.drained.size || lane.writes.size || lane.listeners.size || lane.withdrawn.size) return
    try {
      if (needsResume(lane) || lane.queue.pending().length || lane.queue.awaitingRequest() || lane.queue.unapplied().length) return
    } catch {
      return
    }
    if (lanes.get(lane.target.sessionId) === lane) lanes.delete(lane.target.sessionId)
  }

  function allTargets() {
    const byKey = new Map()
    byKey.set(MAIN_TARGET.sessionId, MAIN_TARGET)
    for (const lane of lanes.values()) byKey.set(lane.target.sessionId, lane.target)
    if (typeof queue.targets === 'function') {
      for (const target of queue.targets()) byKey.set(target.sessionId, target)
    }
    return [...byKey.values()]
  }

  /** A handoff this process made has ended: forget its message and how its members were taken. */
  function forgetMessage(lane, messageId) {
    lane.frozen.delete(messageId)
    lane.drained.delete(messageId)
    lane.claims.delete(messageId)
  }

  function track(lane, promise) {
    const write = Promise.resolve(promise).catch((error) => warn(WAKE_DRIVER.log.settleFailed, '-', codeOf(error)))
    if (lane !== undefined) {
      lane.writes.add(write)
      void write.finally(() => { lane.writes.delete(write); pruneLane(lane) })
    }
    return promise
  }

  /** The lane's delivery standing now (Q04); an unreadable or unknown answer holds the lane, never delivers. */
  function standingOf(lane) {
    let value
    try { value = readStanding(lane.target) } catch { return HELD }
    // `opened`: whether what this lane's Session already took in was compared with the queue; undefined while it has no live Session.
    return STANDINGS.has(value?.state) ? { ...value, opened: lane.bound && lane.reconciledFor === lane.bound.agent } : HELD
  }

  /** Settles members of `messageId` unadmitted (`outcome`, default dismissed), each source view told `reason`. */
  function dismiss(lane, messageId, seqs, reason, outcome = OUTCOME.dismissed, ordinary = [], turnFailed = false) {
    for (const seq of seqs) reasons.set(seq, reason)
    const forget = () => { for (const seq of seqs) reasons.delete(seq) }
    track(lane, lane.queue.settle(messageId, outcome, seqs, ordinary, undefined, turnFailed)).then(forget, forget)
    postLane(lane)
  }

  /**
   * Q04: withdraws the lane's pending records its standing can never deliver: every one once retired, else those
   * stamped with another identity (an earlier generation, another task). Taking them first keeps a concurrent check
   * from handing them meanwhile; their sources hear `REASON.deliveryRetired`, so nothing re-queues them.
   */
  function isolate(lane, standing) {
    const stale = standing.state === STANDING.retired ? undefined : (record) => recordVerdict(standing, record) === false
    const handoff = lane.queue.take({ include: stale })
    if (handoff === null) return
    warn(WAKE_DRIVER.log.isolated, handoff.messageId, handoff.members.length, standing.reason ?? WAKE_DRIVER.identityChanged)
    dismiss(lane, handoff.messageId, handoff.members.map(({ seq }) => seq), REASON.deliveryRetired)
  }

  /**
   * Leaves out the lane's waiting checks (notices.js isCheck): a check goes to an idle session with nothing else to do, or not at all.
   * So the owner's words, an answer, a request or a worker's event never wait behind one, nor does one extend their quiet window.
   * The round is over, never tried again; `failed`: because its session could not be run, which the board shows on the watch.
   */
  function leaveOutChecks(lane, failed = false) {
    const taken = lane.queue.take({ include: isCheck })
    if (taken !== null) dismiss(lane, taken.messageId, taken.members.map(({ seq }) => seq), undefined, OUTCOME.discarded, [], failed)
    // Those their source holds back or no longer wants cannot be taken, and must not pile up either.
    const rest = lane.queue.pending().filter(isCheck).map(({ seq }) => seq)
    if (rest.length > 0) track(lane, lane.queue.settle(messageIdOf(rest, lane.target), OUTCOME.discarded, rest, [], undefined, failed))
  }
  /** Whether the lane has a check that must be left out now: other work waits or runs, or its source no longer wants it. */
  function checksGiveWay(lane, include) {
    if (!lane.queue.pending().some(isCheck)) return false
    return needsResume(lane) || (lane.bound !== undefined && lane.bound.agent.status !== HOST.idle)
      || lane.queue.dueAt((record) => isCheck(record) && include(record)) === null
      || lane.queue.dueAt((record) => !isCheck(record) && include(record)) !== null
  }

  /** An admitted step's continuation is given up (`reason`, logged): no resume input will be sent for it. */
  function dropRequest(lane, messageId, reason) {
    warn(WAKE_DRIVER.log.continuationDropped, messageId, reason)
    if (lane.recovery?.messageId === messageId) lane.recovery = undefined
    track(lane, lane.queue.finishRequest(messageId))
  }

  // ------------------------------------------------------------------ timer and posted checks

  function disarmLane(lane) {
    if (lane.timer !== undefined) timers.clearTimeout(lane.timer.handle)
    lane.timer = undefined
  }

  /** One timer per target for `atMs`; capped at Node's timer ceiling, re-armed by the check it posts. */
  function armLane(lane, atMs) {
    if (lane.timer?.atMs === atMs) return
    disarmLane(lane)
    const delayMs = Math.min(Math.max(atMs - now(), 0), WAKE_QUEUE.delay.timerMaxMs)
    const handle = timers.setTimeout(() => { lane.timer = undefined; postLane(lane) }, delayMs)
    handle?.unref?.()
    lane.timer = { handle, atMs }
  }

  /** A failure waits `retryMs` for this target alone: never delays other targets or moves stored deadlines. */
  function retryLater(lane) {
    lane.backoffUntilMs = now() + WAKE_DRIVER.retryMs
    armLane(lane, lane.backoffUntilMs)
  }

  /** Posts one check for `lane` off the current stack; redundant posts for the same target coalesce. */
  function postLane(lane) {
    if (lane.posted || closed) return
    lane.posted = true
    queueMicrotask(() => {
      lane.posted = false
      void checkLane(lane).catch((error) => warn(WAKE_DRIVER.log.handOverFailed, '-', codeOf(error)))
    })
  }

  function postAll() {
    if (closed) return
    for (const target of allTargets()) postLane(laneFor(target))
  }

  /** One coalesced continuation per binding once `gate.agent` is idle again (a turn, or maintenance without a status edge). */
  function afterIdle(lane, gate) {
    if (lane.waitingGate === gate) return
    lane.waitingGate = gate
    void Promise.resolve(gate.agent.whenIdle()).catch(() => {}).finally(() => {
      if (lane.waitingGate === gate) lane.waitingGate = undefined
      if (!closed && lane.bound === gate) postLane(lane)
    })
  }

  // ------------------------------------------------------------------ the gate

  // Cold scheduling may start without a binding. Admission must still match
  // both the agent and the publication captured before maintenance.
  function canDispatch(lane, agent = lane.bound?.agent, gate = lane.bound) {
    return ready && !closed && !lane.dispatchPaused && lane.bound === gate && lane.bound?.agent === agent
  }

  // Only a marker inherited at startup may initiate a turn. Live admissions
  // are already running; queue notifications must not wake them again.
  const needsResume = (lane) => lane.recovery !== undefined && lane.queue.awaitingRequest()?.messageId === lane.recovery.messageId

  /** The binding is still the same Agent and its delivery standing is still the identity we read (Q04). */
  function stillCurrent(lane, standing, agent) {
    if (closed || lane.bound?.agent !== agent) return false
    const now = standingOf(lane)
    return now.state === STANDING.current && sameDelivery(now.identity, standing.identity)
  }

  /** Whether the verified admission of `messageId` is followed in this Session log by durable model progress. */
  function admittedProgress(lane, events, messageId) {
    return typeof messageId === 'string' && messageId !== ''
      && events.some((event) => {
        if (event.type !== HOST.userMessage || event.data?.id !== messageId
          || !matchesTarget(lane.target, messageId) || !modelProgressAfter(events, event.seq)) return false
        if (isProjectMessage(event.data)) {
          const recorded = [recordedHandoffDigest(events, event.seq, messageId)]
          if (typeof lane.queue.rendered === 'function') recorded.push(lane.queue.rendered(messageId))
          const digests = recorded.filter((value) => typeof value === 'string')
          return digests.length === 0 || digests.includes(wakeDigest(event.data))
        }
        return ownedItems(lane, event.data) !== undefined
      })
  }

  /**
   * Q05: aligns one binding's persisted Session history with the queue before any delivery. Formal
   * `user/message` events are admission evidence only when they are complete, queue-owned composites
   * of this target and the lane's current delivery identity (Q04), and match what was frozen at handoff:
   * the digest of the plugin record appended before admission (Q05, in the same Session log, required for
   * renders that are not deterministic, such as a fresh connector fence or board ages), else a rebuild
   * through `present` for pre-Q05 messages; `verifyAdmission` then verifies the member partition against
   * the persisted message.
   * Pending inbox copies (`agent/inbox/spliced` / restored inbox) are not formal history and never settle
   * anything. Missing outcomes are committed with a continuation only while no durable model progress
   * followed; source projections run through `queue.settle`, and an outcome whose projection fails stays
   * unapplied for the next `replayOutcomes`. A continuation already executed in this Session (resume input
   * followed by progress, or an admitted original wake followed by progress) is finished without another
   * resume input. Standing is re-read after every await, so a held/retired lane settles nothing further.
   */
  async function reconcileSession(lane, standing, agent) {
    if (closed || lane.bound?.agent !== agent) return
    const header = sessionCreationOf(agent)
    if (header === undefined) { lane.reconciledFor = agent; return }
    const events = sessionEventsOf(agent)
    const request = lane.queue.awaitingRequest()
    if (request !== undefined && continues(request, standing) && sameIncarnation(request, agent)
      && (continuationDone(events, request.messageId) || admittedProgress(lane, events, request.messageId))) {
      if (lane.recovery?.messageId === request.messageId) lane.recovery = undefined
      await track(lane, lane.queue.finishRequest(request.messageId))
      if (!stillCurrent(lane, standing, agent)) return
    }
    // By the lane alone: a record's own rule (`vet`) may say wait or no by now, but what was admitted stays admitted.
    const pending = lane.queue.pending().filter(deliverable({ ...standing, vet: undefined }))
    if (pending.length > 0) {
      const bySeq = new Map(pending.map((record) => [record.seq, record]))
      for (const event of events) {
        if (!stillCurrent(lane, standing, agent)) return
        const data = event.data
        if (event.type !== HOST.userMessage || !matchesTarget(lane.target, data?.id)) continue
        if (isProjectMessage(data)) {
          const record = pending.find((candidate) => isProjectMessageRecord(candidate)
            && projectMessageIdOf(lane.target, candidate.key) === data.id && projectMessageMatches(candidate, data, data.id))
          if (!record) continue
          const recorded = [recordedHandoffDigest(events, event.seq, data.id)]
          if (typeof lane.queue.rendered === 'function') recorded.push(lane.queue.rendered(data.id))
          const digests = recorded.filter((value) => typeof value === 'string')
          if (digests.length > 0 && !digests.includes(wakeDigest(data))) continue
          const continuation = !modelProgressAfter(events, event.seq)
            ? continuationRequest(data.id, agent, standing.identity) : undefined
          const entry = await settleAdmission(lane, data.id, [record.seq], [], continuation)
          if (!stillCurrent(lane, standing, agent)) return
          if (entry === null) continue
          bySeq.delete(record.seq)
          if (continuation !== undefined) lane.recovery = continuation
          continue
        }
        const items = completeWakeItems(data)
        if (!items || !lane.queue.ownsCopy(data.id, items, data.source.idSeqs)) continue
        const memberSeqs = items.map(({ seq }) => seq)
        if (!memberSeqs.length || !memberSeqs.every((seq) => bySeq.has(seq))) continue
        const recorded = [recordedHandoffDigest(events, event.seq, data.id)]
        if (typeof lane.queue.rendered === 'function') recorded.push(lane.queue.rendered(data.id))
        const digests = recorded.filter((value) => typeof value === 'string')
        let frozen
        if (digests.length > 0) {
          if (!digests.includes(wakeDigest(data))) continue
          const storedItems = items.map(({ legacy, ...item }) => item)
          frozen = freezeWakeMessage(data.id, { content: data.content, items: storedItems })
        } else {
          const records = memberSeqs.map((seq) => bySeq.get(seq))
          frozen = buildWakeMessage(data.id, records, present)
          if (Array.isArray(data.source?.idSeqs)) {
            frozen = underOriginalId(frozen, { source: Object.freeze({ idSeqs: data.source.idSeqs }) })
          }
        }
        const verdict = admissionVerdict(frozen, data)
        const admitted = verdict.verified.filter((seq) => bySeq.has(seq))
        // Unverified non-deck members were never in the admitted message; they stay pending. Deck members are dismissed.
        const dismissed = verdict.dismissed.filter((seq) => bySeq.has(seq))
        if (!admitted.length && !dismissed.length) continue
        const seqs = [...admitted, ...dismissed]
        const continuation = admitted.length && !modelProgressAfter(events, event.seq)
          ? continuationRequest(data.id, agent, standing.identity) : undefined
        const entry = await settleAdmission(lane, data.id, seqs, dismissed, continuation)
        if (!stillCurrent(lane, standing, agent)) return
        if (entry === null) continue
        for (const seq of seqs) bySeq.delete(seq)
        if (continuation !== undefined) lane.recovery = continuation
      }
    }
    if (!stillCurrent(lane, standing, agent)) return
    // A still-pending continuation resumes only on this same Session incarnation and delivery identity.
    const current = lane.queue.awaitingRequest()
    if (current !== undefined && lane.recovery === undefined && continues(current, standing) && sameIncarnation(current, agent)) {
      lane.recovery = current
    }
    lane.reconciledFor = agent
  }

  function reconcileLane(lane, standing, agent) {
    if (lane.reconciling !== undefined) return lane.reconciling
    let run
    run = reconcileSession(lane, standing, agent).finally(() => {
      if (lane.reconciling === run) lane.reconciling = undefined
      pruneLane(lane)
    })
    lane.reconciling = run
    return run
  }

  async function checkLane(lane) {
    if (!canDispatch(lane)) return
    const standing = standingOf(lane)
    // Held waits for its next change (a queue write, a publication, an idle edge, a recheck): no retry timer.
    if (standing.state === STANDING.held) return leaveOutChecks(lane)
    isolate(lane, standing)
    if (needsResume(lane) && !continues(lane.recovery, standing)) {
      dropRequest(lane, lane.recovery.messageId, standing.reason ?? WAKE_DRIVER.identityChanged)
    }
    if (standing.state === STANDING.retired) {
      disarmLane(lane)
      return pruneLane(lane)
    }
    const binding = lane.bound
    if (binding !== undefined && lane.reconciledFor !== binding.agent) {
      try {
        await reconcileLane(lane, standing, binding.agent)
      } catch (error) {
        if (closed) return
        warn(WAKE_DRIVER.log.reconcileFailed, codeOf(error))
        return retryLater(lane)
      }
      if (!canDispatch(lane)) return
      // Reconciliation can settle pending work or finish a continuation: decide from fresh facts.
      return checkLane(lane)
    }
    const include = deliverable(standing)
    if (checksGiveWay(lane, include)) leaveOutChecks(lane)
    const dueAt = needsResume(lane) ? now() : lane.queue.dueAt(include)
    if (dueAt === null) {
      disarmLane(lane)
      pruneLane(lane)
      return
    }
    if (dueAt > now()) return armLane(lane, dueAt)
    if (lane.backoffUntilMs > now()) return armLane(lane, lane.backoffUntilMs)
    disarmLane(lane)
    const gate = lane.bound
    if (gate === undefined) return wakeLane(lane)
    if (gate.agent.status !== HOST.idle) return afterIdle(lane, gate)
    handOver(lane, gate)
  }

  /** A cold target is not a busy one: activate it outside the store writer; its publication binds and posts. */
  async function wakeLane(lane) {
    if (lane.activating) return
    lane.activating = true
    let activated
    try {
      activated = await activate(lane.target)
    } catch (error) {
      if (closed) return
      warn(WAKE_DRIVER.log.activateFailed, codeOf(error))
      leaveOutChecks(lane, true)
      return retryLater(lane)
    } finally {
      lane.activating = false
    }
    if (closed) return
    if (activated === WAKE_DRIVER.awaitBinding) return leaveOutChecks(lane, true)
    if (lane.bound === undefined) {
      warn(WAKE_DRIVER.log.notBound)
      return retryLater(lane)
    }
    postLane(lane)
  }

  /** Members of a handoff back to pending (all, or `seqs`), each told to its source view; then a fresh check. */
  function giveBack(lane, messageId, seqs) {
    for (const record of lane.queue.restore(messageId, seqs)) {
      try { views.get(record.origin)?.restored?.(record) } catch (error) { warn(WAKE_DRIVER.log.handOverFailed, messageId, codeOf(error)) }
    }
    if (lane.queue.members(messageId).length === 0) forgetMessage(lane, messageId)
    postLane(lane)
  }

  const present = (record, siblings) => views.get(record.origin)?.present?.(record, siblings)

  /**
   * Synchronously takes every eligible member (into `messageId`'s handoff when given) and freezes
   * the message, recording the delivery `identity` it is claimed under; undefined when none is eligible. A failure to
   * build gives the members back.
   */
  function takeFrozen(lane, include, messageId, identity, agent) {
    const handoff = lane.queue.take({ include, messageId })
    if (handoff === null) return undefined
    disarmLane(lane)
    try {
      // A Project coordinator message is its own raw exact-source message; every other handoff is
      // the composite fishball-wake message.
      const projectMessage = handoff.members.length === 1 && isProjectMessageRecord(handoff.members[0])
      const message = projectMessage
        ? buildProjectMessage(handoff.messageId, handoff.members[0])
        : underOriginalId(buildWakeMessage(handoff.messageId, handoff.members, present), lane.frozen.get(messageId))
      recordHandoff(lane, agent, handoff.messageId, message)
      lane.frozen.set(handoff.messageId, message)
      lane.claims.set(handoff.messageId, identity)
      return message
    } catch (error) {
      // Back off before the giving back posts its check, so a build that keeps failing cannot loop.
      retryLater(lane)
      giveBack(lane, handoff.messageId)
      throw error
    }
  }

  /**
   * Q05: the digest travels in the Session's own append-only log (a plugin record appended before the
   * message can be admitted), so real hosts have no second write or crash window. A Session that cannot
   * carry a plugin record (fake/in-memory test Sessions) falls back to the queue's durable digest.
   */
  function recordHandoff(lane, agent, messageId, message) {
    const fingerprint = wakeDigest(message)
    try {
      appendPluginRecord(agent.session, WAKE_DRIVER.handoffRecord.type, {
        version: WAKE_DRIVER.handoffRecord.version, messageId, digest: fingerprint,
      })
      return
    } catch {
      // Not a DSH store-owned Session: use the queue fallback below.
    }
    if (typeof lane.queue.remember === 'function') track(lane, lane.queue.remember(messageId, fingerprint))
  }

  // The history decoder is deliberately tolerant. Destructive housekeeping and untracked
  // admission need the entire composite, not a valid subset of a malformed source.
  function ownedItems(lane, message) {
    const items = completeWakeItems(message)
    if (items && lane.queue.ownsCopy(message.id, items, message.source.idSeqs)) return items
  }

  /** The pending Project-message record a raw coordinator message proves it owns, or undefined. */
  function projectRecordForMessage(lane, message) {
    if (!isProjectMessage(message)) return undefined
    const candidates = [...lane.queue.members(message.id), ...lane.queue.pending()]
    return candidates.find((record) => isProjectMessageRecord(record)
      && projectMessageIdOf(lane.target, record.key) === message.id
      && projectMessageMatches(record, message, message.id))
  }

  function removeOwnedCopy(lane, agent, message) {
    if (isProjectMessage(message)) {
      if (!projectRecordForMessage(lane, message)) {
        warn(WAKE_DRIVER.log.restoredKept, message.id)
        return false
      }
      handover.removeCopy(agent, message.id)
      return true
    }
    if (!ownedItems(lane, message)) {
      warn(WAKE_DRIVER.log.restoredKept, message.id)
      return false
    }
    handover.removeCopy(agent, message.id)
    return true
  }

  /** The linearization point (module header). A synchronous refusal means busy. */
  function handOver(lane, gate) {
    const { agent } = gate
    let message
    let sent = false
    let job
    try {
      job = agent.runMaintenance((signal) => {
        if (!canDispatch(lane, agent, gate) || signal.aborted) return
        // The last standing check before followup, on its synchronous path (Q04). Not current: the lane's own check
        // withdraws what a retired standing cannot deliver, and a held one waits.
        const standing = standingOf(lane)
        if (standing.state !== STANDING.current) return postLane(lane)
        if (needsResume(lane)) {
          const { messageId } = lane.recovery
          const refusal = resumeRefusal(lane.recovery, standing, agent)
          if (refusal !== undefined) return dropRequest(lane, messageId, refusal)
          const id = WAKE_DRIVER.resumePrefix + messageId
          if (!restoredMessages(agent).some((copy) => copy.id === id)) {
            agent.followup(resumeMessage(messageId))
          }
          lane.recovery = undefined
          lane.backoffUntilMs = 0
          return
        }
        // Re-read available records and dueAt synchronously before claiming so colliding idle
        // notifications and timer callbacks never double-claim or claim ahead of an extended deadline.
        const include = deliverable(standing)
        const dueAt = lane.queue.dueAt(include)
        if (dueAt === null) return disarmLane(lane)
        if (dueAt > now()) return armLane(lane, dueAt)
        message = takeFrozen(lane, include, undefined, standing.identity, agent)
        if (message === undefined) return
        const collision = restoredMessages(agent).find((copy) => copy.id === message.id)
        if (collision && !removeOwnedCopy(lane, agent, collision)) {
          // DSH rejects duplicate pending ids. Leave the foreign input alone and keep the
          // queue's original deadlines without spinning on the still-due batch.
          retryLater(lane)
          return giveBack(lane, message.id)
        }
        if (signal.aborted || !canDispatch(lane, agent, gate)) return giveBack(lane, message.id)
        agent.followup(message)
        sent = true
        lane.backoffUntilMs = 0
      })
    } catch {
      leaveOutChecks(lane)
      return afterIdle(lane, gate)
    }
    void job.catch((error) => {
      warn(WAKE_DRIVER.log.handOverFailed, message?.id ?? '-', codeOf(error))
      if (message !== undefined && !sent) giveBack(lane, message.id)
      retryLater(lane)
    })
  }

  // ------------------------------------------------------------------ the direct step

  /**
   * `agent/pre-step`: after the downstream decision, a step carrying a direct input gets every
   * eligible member in one message in front of it, synchronously; a step already carrying our
   * message has that message extended instead of a second one. A build failure leaves the step
   * as it was; a task lane whose standing is refused blocks all of its input (L00).
   */
  async function preStep(agent, payload, next) {
    const lane = existingLaneOf(agent)
    if (!lane) return next()
    const gate = lane.bound
    let decision = await next()
    if (decision?.kind !== HOST.enter) return decision
    const current = canDispatch(lane, agent, gate)
    decision = admitCurrent(lane, agent, decision)
    if (decision.kind !== HOST.enter) return decision
    // L00: a task lane that is held or retired (closing, closed, archived, unbound or stale) admits no input at all,
    // not even a direct owner message: only a verified owner reopen starts a new generation. Main keeps its direct input.
    if (lane.target !== MAIN_TARGET) {
      const taskStanding = standingOf(lane)
      const blocked = taskStanding.state === STANDING.retired
        || (taskStanding.state === STANDING.held && !WAKE_DRIVER.inputAllowedHeldReasons.includes(taskStanding.reason))
      if (blocked && decision.messages.some(hasInput)) {
        warn(WAKE_DRIVER.log.withheld, decision.messages[0]?.id ?? '-', taskStanding.reason ?? WAKE_DRIVER.identityChanged)
        return WAKE_DRIVER.reject
      }
    }
    if (!current || !decision.messages.some(isDirectInput)) return decision
    // A direct input always enters; it carries queued work only while the lane is current, and only work of its identity.
    const standing = standingOf(lane)
    if (standing.state !== STANDING.current) return decision
    leaveOutChecks(lane)
    const carried = decision.messages.find((message) => lane.frozen.has(message.id))
    // Never turn a foreign or edited same-id input back into the frozen message.
    if (carried && !ownedItems(lane, carried)) return decision
    const claimedBefore = new Set(lane.queue.members(carried?.id).map(({ seq }) => seq))
    let message
    try { message = takeFrozen(lane, deliverable(standing), carried?.id, standing.identity, agent) } catch (error) {
      warn(WAKE_DRIVER.log.handOverFailed, carried?.id ?? '-', codeOf(error))
      return decision
    }
    if (message === undefined) return decision
    const direct = lane.queue.members(message.id).filter(({ seq }) => !claimedBefore.has(seq)).map(({ seq }) => seq)
    lane.drained.set(message.id, new Set([...(lane.drained.get(message.id) ?? []), ...direct]))
    if (carried !== undefined) return { ...decision, messages: decision.messages.map((entry) => (entry === carried ? message : entry)) }
    handover.claim(agent, message.id)
    return { ...decision, messages: [message, ...decision.messages] }
  }

  /**
   * Q04, the admission point: a step keeps a message this lane handed (or the lane's continuation input) only while
   * the lane is current and the message was claimed under exactly the identity the lane has now (a continuation: and
   * in the same Session incarnation). Any other such message leaves the step before a request is made; the step is
   * rejected when no input is left (DSH then closes the turn without a step). A held lane's members wait again; any
   * other refusal withdraws them (`withhold`) and gives up the continuation. A held continuation is kept: it becomes
   * the lane's recovery again and the rejected turn's end does not finish it (`withheldRequest`).
   */
  function admitCurrent(lane, agent, decision) {
    let request
    try { request = lane.queue.awaitingRequest() } catch { request = undefined }
    const resumeId = request && WAKE_DRIVER.resumePrefix + request.messageId
    const ours = (message) => lane.withdrawn.has(message.id) || lane.frozen.has(message.id) || message.id === resumeId
    if (!decision.messages.some(ours)) return decision
    const standing = standingOf(lane)
    const messages = decision.messages.filter((message) => {
      // A handed copy withdrawn by a move/close after hand-over must never reach a model step.
      if (lane.withdrawn.has(message.id)) {
        lane.withdrawn.delete(message.id)
        handover.forget(message.id)
        return false
      }
      if (!ours(message)) return true
      if (message.id === resumeId) {
        const refusal = resumeRefusal(request, standing, agent)
        if (refusal === undefined) return true
        // Another Session incarnation can never resume it, held or not.
        if (standing.state !== STANDING.held || refusal === WAKE_DRIVER.sessionChanged) {
          dropRequest(lane, request.messageId, refusal)
          return false
        }
        warn(WAKE_DRIVER.log.withheld, message.id, refusal)
        lane.recovery = request
        lane.withheldRequest = request.messageId
        return false
      }
      if (standing.state !== STANDING.current || !sameDelivery(lane.claims.get(message.id), standing.identity)) {
        withhold(lane, message.id, standing)
        return false
      }
      const members = lane.queue.members(message.id)
      if (members.length > 0 && members.every((member) => recordVerdict(standing, member) === true)) return true
      withholdChanged(lane, message.id, standing)
      return false
    })
    if (messages.length === decision.messages.length) return decision
    return messages.some(hasInput) ? { ...decision, messages } : WAKE_DRIVER.reject
  }

  /** A handed message refused at admission (`admitCurrent`): back to pending while held, else withdrawn. */
  function withhold(lane, messageId, standing) {
    warn(WAKE_DRIVER.log.withheld, messageId, standing.reason ?? WAKE_DRIVER.identityChanged)
    handover.forget(messageId)
    if (standing.state === STANDING.held) return giveBack(lane, messageId)
    const seqs = lane.queue.members(messageId).map(({ seq }) => seq)
    forgetMessage(lane, messageId)
    dismiss(lane, messageId, seqs, REASON.deliveryRetired)
  }

  /**
   * Per-record re-evaluation of one handed message on its fresh standing: a task-stamped record
   * that moved or closed is stale (withdrawn), an unreadable stamp is held (returned to pending),
   * and only records still accepted would stay in the step; this path drops the whole handed copy
   * and returns its still-valid members to pending so the next hand-over rebuilds it cleanly.
   */
  function withholdChanged(lane, messageId, standing) {
    warn(WAKE_DRIVER.log.withheld, messageId, standing.reason ?? WAKE_DRIVER.identityChanged)
    handover.forget(messageId)
    const members = lane.queue.members(messageId)
    const stale = []
    const returned = []
    for (const member of members) {
      const verdict = recordVerdict(standing, member)
      if (verdict === false) stale.push(member.seq)
      else returned.push(member.seq)
    }
    if (returned.length > 0) giveBack(lane, messageId, returned)
    if (stale.length > 0) dismiss(lane, messageId, stale, REASON.deliveryRetired)
    forgetMessage(lane, messageId)
    lane.withdrawn.delete(messageId)
  }
  // ------------------------------------------------------------------ outcomes

  /**
   * Splits a persisted admission against the frozen message: verified members settle as admitted,
   * edited deck members are dismissed, and any other unverified member is returned for correction
   * (live) or left pending (reconciliation). Shared by the live admission and Q05 reconciliation.
   */
  function admissionVerdict(frozen, admittedMessage) {
    const { verified, unverified } = verifyAdmission(frozen, admittedMessage)
    const deck = new Set(decodeWakeSource(frozen).filter(isDeck).map(({ seq }) => seq))
    return {
      verified,
      dismissed: unverified.filter((seq) => deck.has(seq)),
      retry: unverified.filter((seq) => !deck.has(seq)),
    }
  }

  /** One admitted settlement write, recorded with its continuation request (if any). */
  function settleAdmission(lane, messageId, seqs, dismissed, request) {
    return track(lane, lane.queue.settle(messageId, OUTCOME.admitted, seqs, dismissed, request))
  }

  function admitted(messageId, admittedMessage, admittedAgent) {
    const lane = laneOf(admittedAgent)
    if (!lane) return
    let message = lane.frozen.get(messageId)
    // Untracked (a restored copy): no claim this process made, so no identity a continuation could prove.
    const claim = lane.claims.get(messageId)
    if (message === undefined) {
      if (isProjectMessage(admittedMessage)) {
        const record = projectRecordForMessage(lane, admittedMessage)
        if (!record) return
        message = buildProjectMessage(messageId, record)
      } else {
      const items = ownedItems(lane, admittedMessage)
      if (!items) return
      const seqs = new Set(items.map(({ seq }) => seq))
      const members = lane.queue.pending().filter((record) => seqs.has(record.seq))
      if (!members.length) return
      message = buildWakeMessage(messageId, members, present)
      }
    }
    // Restoring an edited answer alone would strand it without its marker. Return it for
    // correction instead; retryable failures BEFORE admission still restore the whole handoff.
    let verified
    let dismissed
    let retry
    if (isProjectMessage(message)) {
      const record = lane.queue.members(messageId).find(isProjectMessageRecord) ?? projectRecordForMessage(lane, message)
      if (record && projectMessageMatches(record, admittedMessage, messageId)) {
        verified = [record.seq]; dismissed = []; retry = []
      } else {
        verified = []; dismissed = []
        retry = record ? [record.seq] : []
      }
    } else {
      ({ verified, dismissed, retry } = admissionVerdict(message, admittedMessage))
    }
    if (retry.length) giveBack(lane, messageId, retry)
    if (verified.length || dismissed.length) {
      const agent = admittedAgent ?? lane.bound?.agent
      const request = verified.length && agent ? continuationRequest(messageId, agent, claim) : undefined
      settleAdmission(lane, messageId, [...verified, ...dismissed], dismissed, request)
    }
    forgetMessage(lane, messageId)
  }

  /**
   * A claim ended unadmitted with `reason`: its automatically claimed members are dismissed; the
   * ones a direct step drained go back to pending unless `reason` is a direct dismissal (header) or the turn `turnFailed`:
   * what was part of a turn that ended in an error is dropped (owner, 2026-12-24).
   */
  function dropped(messageId, reason, droppedAgent, turnFailed = false) {
    const lane = laneOf(droppedAgent)
    if (!lane) return
    const direct = turnFailed || WAKE_DRIVER.directDismissals.includes(reason) ? new Set() : lane.drained.get(messageId) ?? new Set()
    const records = lane.queue.members(messageId)
    const members = records.map((record) => record.seq)
    const returned = members.filter((seq) => direct.has(seq))
    const seqs = members.filter((seq) => !direct.has(seq))
    forgetMessage(lane, messageId)
    if (returned.length > 0) giveBack(lane, messageId, returned)
    if (seqs.length === 0) return
    // Stop retires the answers without admission. Persist that distinction in the same
    // commit as the ordinary dismissals so restart cannot turn Stop into a return.
    const stopped = reason === REASON.userStopped && records.some(isDeck)
    const ordinary = stopped ? records.filter((record) => !isDeck(record)).map(({ seq }) => seq) : []
    dismiss(lane, messageId, seqs, reason, stopped ? OUTCOME.discarded : OUTCOME.dismissed, ordinary, turnFailed)
  }

  const handover = createHandover({
    isMine: (messageId, agent) => {
      const target = agentTargets.get(agent)
      if (target === undefined) return false
      return Boolean(lanes.get(target.sessionId)?.frozen.has(messageId)) || matchesTarget(target, messageId)
    },
    admitted,
    dropped,
    redeliver(messageId, redeliverAgent) {
      const lane = laneOf(redeliverAgent)
      if (!lane) return
      // Teardown returns answers to the editor, not to automatic delivery. Keep the
      // close marker with them and restore unrelated work with its original deadline.
      const deck = lane.queue.members(messageId).filter(isDeck).map(({ seq }) => seq)
      if (!deck.length) return giveBack(lane, messageId)
      const restore = () => giveBack(lane, messageId)
      track(lane, lane.queue.settle(messageId, OUTCOME.dismissed, deck)).then(restore, restore)
    },
    closed: () => closed,
    flush: (_session, agent) => Promise.all([...(existingLaneOf(agent)?.writes ?? [])]),
    preStep,
  })

  // ------------------------------------------------------------------ turn facts

  function publish(lane, fact) {
    queueMicrotask(() => {
      for (const listener of lane.listeners) {
        try { listener(fact) } catch (error) { warn(WAKE_DRIVER.log.listenerFailed, codeOf(error)) }
      }
    })
  }

  /** Folds the bound agent's session events into its open turn and publishes each end. */
  function fold(agent, event) {
    const lane = existingLaneOf(agent)
    if (closed || !lane || lane.bound?.agent !== agent) return
    if (event.type === HOST.turnStart) {
      // A turn start cancels a pending wake attempt; its events and deadlines stay (ARCH).
      lane.turn = { turn: event.data?.turn, startedAtMs: event.time, admitted: [] }
      disarmLane(lane)
    } else if (event.type === HOST.userMessage) {
      lane.turn ??= { turn: undefined, startedAtMs: null, admitted: [] }
      lane.turn.admitted.push(...decodeWakeSource(event.data))
    } else if (event.type === HOST.assistantMessage || event.type === HOST.assistantAttempt) {
      // Q05: the model actually ran (or its durable attempt failed). Entering `llm/stream` alone is not
      // proof: a crash before this durable event must still find and resume the continuation.
      const request = lane.queue.awaitingRequest()
      if (request !== undefined) {
        if (lane.recovery?.messageId === request.messageId) lane.recovery = undefined
        track(lane, lane.queue.finishRequest(request.messageId))
      }
    } else if (event.type === HOST.turnEnd) {
      // A live turn end (including Stop) is not a process crash.
      // DSH's crash repair appends a synthetic `turn/end` with reason `interrupted` on resume; it is not
      // a live turn end and proves no model progress, so it must not finish the continuation (Q05).
      const crashRepair = event.data?.reason?.kind === HOST.turnInterrupted
      const request = lane.queue.awaitingRequest()
      // A continuation a held lane took back out of this turn's step was not resumed in it (Q04 `admitCurrent`).
      const withheld = request !== undefined && lane.withheldRequest === request.messageId
      lane.withheldRequest = undefined
      if (request && !withheld && !crashRepair) {
        if (lane.recovery?.messageId === request.messageId) lane.recovery = undefined
        track(lane, lane.queue.finishRequest(request.messageId))
      }
      publish(lane, Object.freeze({
        sessionId: agent.id,
        turn: event.data?.turn ?? lane.turn?.turn,
        seq: event.seq,
        startedAtMs: lane.turn?.startedAtMs ?? null,
        endedAtMs: event.time,
        outcome: turnOutcomeOf(event.data?.reason),
        ...(event.data?.reason?.kind === TURN_ERROR ? { error: true } : {}),
        ...(errorCodeOf(event.data?.reason) === undefined ? {} : { errorCode: errorCodeOf(event.data?.reason) }),
        admitted: Object.freeze([...(lane.turn?.admitted ?? [])]),
      }))
      lane.turn = undefined
      lane.withdrawn.clear()
      postLane(lane)
    }
  }

  function follow(agent) {
    if (followed.has(agent)) return
    followed.add(agent)
    agent.ctx.on(HOST.sessionEvent, (session, event) => { if (session === agent.session) fold(agent, event) })
    agent.ctx.on(HOST.agentStatus, (payload) => {
      const lane = existingLaneOf(agent)
      if (closed || !lane || lane.bound?.agent !== agent) return
      if (payload?.agent !== undefined && payload.agent !== agent) return
      if (payload?.status === HOST.idle) postLane(lane)
    })
  }

  const stopChange = queue.onChange((targets) => {
    if (closed) return
    if (targets === undefined) postAll()
    else for (const target of targets) postLane(laneFor(target))
  })

  return Object.freeze({
    /** A source's policy changed without a queue write (e.g. consent or a durable Stop). */
    recheck(target) {
      if (closed) return
      if (target === undefined) postAll()
      else postLane(laneFor(target))
    },
    /**
     * S05: whether `target`'s lane has no waking record that can trigger a handoff, resumable continuation,
     * unapplied outcome or in-flight/executing work now. Context-only pending records never trigger a turn on a cold
     * lane and may ride the next message, so they do not block a restart recovery. A read-only, synchronous check
     * for a source deciding whether recovery may be queued without competing with the queue or a live Session.
     */
    laneQuiet(target = MAIN_TARGET) {
      if (closed) return false
      const normalized = wakeTarget(target)
      const consumer = targetQueueOf(normalized)
      try {
        if (consumer.dueAt() !== null || consumer.awaitingRequest() !== undefined || consumer.unapplied().length > 0) return false
      } catch { return false }
      const lane = lanes.get(normalized.sessionId)
      if (lane === undefined) return true
      return lane.bound === undefined && !lane.activating && !lane.reconciling && !lane.waitingGate && lane.backoffUntilMs <= now()
        && lane.turn === undefined && lane.frozen.size === 0 && lane.drained.size === 0 && lane.claims.size === 0
        && lane.withdrawn.size === 0
        && lane.recovery === undefined && lane.withheldRequest === undefined && lane.writes.size === 0
    },
    /**
     * Withdraws records (`match`) of a lane whose copy waits in an idle Session's inbox, behind other input whose turn failed,
     * and is no longer wanted by their source. Left there, each would cost the Session a turn of its own later. A
     * running Session is left alone: its step is checked as ever, and the next change asks again.
     */
    async withdrawIdle(rawTarget, match) {
      const lane = closed ? undefined : lanes.get(wakeTarget(rawTarget).sessionId)
      const agent = lane?.bound?.agent
      if (agent === undefined || agent.status !== HOST.idle) return
      for (const messageId of [...lane.frozen.keys()]) {
        const members = lane.queue.members(messageId)
        const gone = members.filter(match).map(({ seq }) => seq)
        if (gone.length === 0 || !handover.removeCopy(agent, messageId)) continue
        handover.forget(messageId)
        const kept = members.filter((record) => !match(record)).map(({ seq }) => seq)
        await track(lane, lane.queue.settle(messageId, OUTCOME.discarded, gone))
        if (kept.length > 0) giveBack(lane, messageId, kept)
        forgetMessage(lane, messageId)
      }
      postLane(lane)
    },
    /**
     * L06: retires one task delivery identity's queued work when its task closes: every pending, unhanded
     * record stamped with `delivery` is settled `dismissed` with `reason` (terminal, so a replay never
     * re-queues it), as is any still-handed handoff of that identity; an awaiting continuation of that
     * identity is finished and its recovery forgotten. Other identities, other tasks and main are left
     * untouched. Resolves after the durable writes with how many records and whether a continuation were
     * cleared.
     */
    async retireDelivery(rawTarget, delivery, reason = REASON.deliveryRetired) {
      if (closed) return Object.freeze({ pending: 0, continuation: false })
      const target = wakeTarget(rawTarget)
      const lane = lanes.get(target.sessionId)
      const consumer = targetQueueOf(target)
      const match = (record) => sameDelivery(record.delivery, delivery)
      const settle = async (messageId, seqs) => {
        if (seqs.length === 0) return 0
        for (const seq of seqs) reasons.set(seq, reason)
        const write = consumer.settle(messageId, OUTCOME.dismissed, seqs)
        track(lane, write)
        let entry
        try { entry = await write } finally { for (const seq of seqs) reasons.delete(seq) }
        return entry === null || entry === undefined ? 0 : entry.members.length
      }
      let pending = 0
      const unhanded = consumer.pending().filter(match)
      if (unhanded.length > 0) {
        const seqs = unhanded.map(({ seq }) => seq)
        pending += await settle(messageIdOf(seqs, target), seqs)
      }
      if (lane !== undefined) {
        for (const messageId of [...lane.frozen.keys()]) {
          const members = lane.queue.members(messageId)
          const seqs = members.filter(match).map(({ seq }) => seq)
          if (seqs.length === 0) continue
          const remaining = members.filter((record) => !match(record)).map(({ seq }) => seq)
          pending += await settle(messageId, seqs)
          // The handed copy still carries the withdrawn record(s): remove it from the inbox or
          // tombstone any copy already claimed into a step, and give the still-valid members back
          // to pending so the next hand-over rebuilds them without the stale records.
          handover.forget(messageId)
          const copied = lane.bound?.agent !== undefined && handover.removeCopy(lane.bound.agent, messageId)
          if (!copied) lane.withdrawn.add(messageId)
          if (remaining.length > 0) giveBack(lane, messageId, remaining)
          forgetMessage(lane, messageId)
        }
      }
      let continuation = false
      const request = consumer.awaitingRequest()
      if (request !== undefined && sameDelivery(request.delivery, delivery)) {
        if (lane?.recovery?.messageId === request.messageId) lane.recovery = undefined
        if (lane?.withheldRequest === request.messageId) lane.withheldRequest = undefined
        const write = consumer.finishRequest(request.messageId)
        track(lane, write)
        await write
        continuation = true
      } else if (lane?.recovery !== undefined && sameDelivery(lane.recovery.delivery, delivery)) {
        lane.recovery = undefined
        continuation = true
      }
      if (lane !== undefined) postLane(lane)
      return Object.freeze({ pending, continuation })
    },
    // A stop creates an idle edge before commit. Keep the binding and pending
    // records intact, but do not start another turn on that edge.
    pauseDispatch(paused, target = MAIN_TARGET) {
      if (closed) return
      const lane = laneFor(target)
      lane.dispatchPaused = paused
      if (!paused) postLane(lane)
    },
    /**
     * Registers a source view `{origin, isCurrent(record), settle(record, outcome, reason?),
     * present?(record, siblings), restored?(record)}` with the queue (queue.js `registerSource`): `present`
     * gives a member's own blocks while its message is built (undefined: its summary; `siblings`:
     * the message's rendered members of the same origin, notices.js `assembleWake`), `restored`
     * hears a member go back to pending unadmitted, `settle` gets the dismissal REASON when there is
     * one. Register before `start` so restart replays reach it. Returns the unregister.
     */
    registerSource(view) {
      const unregister = queue.registerSource({
        origin: view.origin,
        isCurrent: view.isCurrent,
        settle: (record, outcome, failed) => track(closed ? undefined : laneFor(record.target), view.settle(record, outcome, reasons.get(record.seq) ?? (failed ? REASON.claimTurnEnded : undefined), failed)),
      })
      views.set(view.origin, view)
      return () => { unregister(); if (views.get(view.origin) === view) views.delete(view.origin) }
    },
    /** Replays settled outcomes not yet applied, then enables hand-overs (ARCH "Restart"). */
    async start() {
      const startupTargets = allTargets()
      for (const target of startupTargets) {
        const lane = laneFor(target)
        lane.recovery = lane.queue.awaitingRequest()
      }
      for (const target of startupTargets) {
        await laneFor(target).queue.replayOutcomes()
        if (closed) return
      }
      ready = true
      postAll()
    },
    /**
     * The session's `agent/created` hook, before DSH releases restored input: every composite copy
     * left in the inbox that the queue provably owns is removed as core's housekeeping (its members
     * are still durable, so the next take carries the pending ones; one this process handed is given
     * back first). Use the same proof as replacement at maintenance, never just the id.
     */
    prepare(agent, target = MAIN_TARGET) {
      const lane = laneFor(targetOf(agent, target))
      for (const message of restoredMessages(agent)) {
        if (!isWakeMessageId(message.id) || !removeOwnedCopy(lane, agent, message)) continue
        if (lane.frozen.has(message.id)) giveBack(lane, message.id)
      }
      pruneLane(lane)
    },
    /** The session published `agent` as the target's live binding: follow it from now on and check. */
    bind(agent, target = MAIN_TARGET) {
      if (closed) return
      const normalized = targetOf(agent, target)
      const previous = agentTargets.get(agent)
      if (previous !== undefined && previous.sessionId !== normalized.sessionId) {
        throw wakeRefusal(WAKE_REFUSAL.invalid)
      }
      const lane = laneFor(normalized)
      // Wire the Agent's events first: their listeners act only for a bound Agent, and a throw here then leaves
      // no binding behind, so a half-wired Agent never takes wakes it could not report (all or nothing).
      handover.watch(agent)
      follow(agent)
      lane.bound = Object.freeze({ agent })
      lane.backoffUntilMs = 0
      lane.waitingGate = undefined
      lane.turn = undefined
      lane.withheldRequest = undefined
      lane.withdrawn.clear()
      lane.reconciledFor = undefined
      agentTargets.set(agent, normalized)
      postLane(lane)
    },
    /** `agent` stops being the target's live binding (a clear or close): nothing more is handed to it. */
    unbind(agent, target) {
      const lane = target === undefined ? existingLaneOf(agent) : lanes.get(wakeTarget(target).sessionId)
      if (!lane || lane.bound?.agent !== agent) return
      lane.bound = undefined
      lane.waitingGate = undefined
      lane.turn = undefined
      lane.withheldRequest = undefined
      lane.withdrawn.clear()
      disarmLane(lane)
      pruneLane(lane)
    },
    /**
     * L00: suspend a task Session's pending undelivered input (its next-turn/next-step inbox) without admitting it.
     * A message this lane handed is removed from the inbox silently and returned to the lane's pending set with its
     * stored deadline (the Q04 held contract: never dismissed as a user Stop, so a refused/overtaken close keeps it);
     * foreign pending input (a schedule notice, a restored copy or a direct message in the inbox) is left for the
     * caller's own suspension by default and removed only with `foreign: 'remove'`. `match(messageId)` limits which
     * pending messages are handled. Returns how many were removed from the inbox.
     */
    suspendInbox(agent, { match = () => true, foreign = 'keep' } = {}) {
      const lane = existingLaneOf(agent)
      let removed = 0
      for (const message of restoredMessages(agent)) {
        if (!match(message.id)) continue
        if (lane !== undefined && lane.frozen.has(message.id)) {
          if (!handover.removeCopy(agent, message.id)) continue
          const seqs = lane.queue.members(message.id).map(({ seq }) => seq)
          forgetMessage(lane, message.id)
          if (seqs.length > 0) giveBack(lane, message.id, seqs)
          removed++
          continue
        }
        if (foreign === 'remove') {
          try { if (agent.inbox.remove(message.id)) removed++ } catch { /* a rejected copy stays for the pre-step gate */ }
        }
      }
      return removed
    },
    /** Whether this driver holds a lane for `agent` (L00: its lane applies admission at pre-step; another gate does not). */
    tracks(agent) {
      return existingLaneOf(agent) !== undefined
    },
    /** Whether `messageId` is a message this driver handed to `agent` (its frozen copy; L00 identity filter keeps it). */
    ownsMessage(agent, messageId) {
      return existingLaneOf(agent)?.frozen.has(messageId) === true
    },
    /** Calls `listener(ManagerTurnEnd)` off the publication stack for every turn end of the target's bound session. Returns the unsubscribe. */
    onTurnEnd(listener, target = MAIN_TARGET) {
      if (closed) return () => {}
      const lane = laneFor(target)
      lane.listeners.add(listener)
      return () => {
        lane.listeners.delete(listener)
        pruneLane(lane)
      }
    },
    /** Stops checking, handing over and observing (close it before the queue). */
    close() {
      closed = true
      ready = false
      for (const lane of lanes.values()) {
        lane.bound = undefined
        lane.waitingGate = undefined
        lane.turn = undefined
        disarmLane(lane)
        lane.listeners.clear()
      }
      lanes.clear()
      stopChange()
    },
  })
}
