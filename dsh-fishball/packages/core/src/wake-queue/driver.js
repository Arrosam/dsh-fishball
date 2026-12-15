/**
 * The wake queue's driver (owner-approved design docs/design/wake-queue, card C; ARCH "The only
 * driver", "Linearization point", "Direct-message drain"): the ONE place that decides when Fishball
 * is idle and starts an automatic turn. Producers only enqueue (queue.js); nothing else sends.
 *
 * - Binding: it follows only the current published manager agent (`bind` from the session's
 *   publication, `unbind` before a clear stops it). Callbacks of an older binding change nothing
 *   but the outcome of their own messages.
 * - Check: posted off the publication stack (one coalesced microtask) on every queue change,
 *   publication, start, timer expiry, idle edge and turn end. Not due: one unref'd timer for the
 *   stored deadline. Due with no live manager: activate it through the session owner, then start
 *   over from current facts. Due but busy (a turn, or someone else's maintenance): one coalesced
 *   `whenIdle` continuation, never a spinning timer.
 * - Gate: `runMaintenance` takes the agent exclusively or refuses synchronously. Inside its
 *   synchronous job the binding and the deadline are read again, the whole eligible set is taken
 *   (queue.js `take`), frozen into one message (message.js) and handed with `followup` on the same
 *   call stack: no await, promise hop or callback between the last check and the insertion.
 * - Direct step: a step that carries a direct input (the owner's typed message, or a direct message
 *   from a registered channel) takes every eligible member into that same step
 *   (D1, D3), ahead of the input, so the input supplies the turn and no second one is sent.
 * - Outcome: an admission (`user/message` with the id) settles the members message.js verifies; a
 *   member stripped or changed goes back to pending. A claim the user removed or Stopped, or whose
 *   turn ended in error, is dismissed; one torn down with its owner goes back to pending with its
 *   stored deadline (handover.js `claimVerdict`). A member a direct step drained was never claimed
 *   on its own: it is dismissed only by an explicit dismissal (`WAKE_DRIVER.directDismissals`);
 *   any other unadmitted end of that step gives it back with its stored deadline (ARCH "Direct-
 *   message drain" 4). DSH's checkpoint before a model request (`session/flush`) waits for those
 *   settlement writes.
 * - Turn facts: every turn end of the bound session is published once to `onTurnEnd` listeners,
 *   off the publication stack; a turn end this binding did not see is never invented (ruling c).
 *
 * Deterministic: the clock (`now`) and timers are injected; host times come from session events.
 */
import { decodeWakeSource, turnOutcomeOf, WAKE_ORIGIN, WAKE_ORIGIN_RULE } from 'fishball-shared/wake-source'
import { REASON, WAKE_QUEUE } from '../../contracts/constants.js'
import { HOST } from '../events/constants.js'
import { codeOf } from '../events/diagnostics.js'
import { createHandover } from '../events/handover.js'
import { CONNECTOR_WAKE } from '../events/wake.js'
import { buildWakeMessage, freezeWakeMessage, isWakeMessage, verifyAdmission, WAKE_MESSAGE } from './message.js'
import { isWakeMessageId } from './queue.js'
import { WAKE_STORE } from './store.js'

/**
 * - `retryMs`: a failed activation or hand-over is checked again after this long (and at any
 *   earlier progress): the interval core's reminders retry with (manager/reminders.js
 *   `TIMER.retryMs`), which ARCH "No admission" names for the queue too;
 * - `log`: background log lines (printf format); never a message, a payload or a summary.
 */
export const WAKE_DRIVER = Object.freeze({
  retryMs: 5_000,
  stream: 'llm/stream',
  resumePrefix: 'fb_resume_',
  resumeBlock: Object.freeze({ type: 'text', text: 'Continue the interrupted wake in the preceding context.' }),
  /**
   * The claim-end REASONs that also dismiss members a direct step drained: only the user's own Stop
   * (S2-Q3 A). A blocked step, a hook's or a parent's stop, or an error ends the direct input's
   * step, not the drained work, which goes back to pending (ARCH "Direct-message drain" 4: a
   * rejected step removes its trigger, never the other work).
   */
  directDismissals: Object.freeze([REASON.userStopped]),
  reject: Object.freeze({ kind: 'reject' }),
  runtimeContext: 'runtime-context',
  log: Object.freeze({
    name: 'fishball-core-wake',
    activateFailed: 'the wake queue could not activate Fishball (%s); it checks again later',
    notBound: 'the wake queue has due work but no published manager to hand it to; it checks again later',
    handOverFailed: 'wake %s could not be handed over (%s); its members wait again',
    settleFailed: 'wake %s: its outcome could not be recorded (%s)',
    restoredKept: 'restored message %s carries the wake id prefix but no proof the queue owns it; it is left in place',
    listenerFailed: 'a turn-end listener failed (%s)',
  }),
})

const { outcome: OUTCOME } = WAKE_STORE
const isDeck = ({ origin }) => origin === WAKE_ORIGIN.cardAnswer || origin === WAKE_ORIGIN.deckClose
const isMail = (record) => record.origin === WAKE_ORIGIN.mail
const withoutMail = (record) => !isMail(record)
const hasInput = (message) => message.source?.kind !== WAKE_DRIVER.runtimeContext
export const restoredMessages = (agent) => [...(agent.inbox?.nextTurn ?? []), ...(agent.inbox?.nextStep ?? [])]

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
 * dismissal keeps the REASON its claim ended with, a restored member is `returned` (pending again).
 */
export function connectorSourceView(source) {
  const C = CONNECTOR_WAKE.outcome
  const outcomeOf = Object.freeze({ [OUTCOME.admitted]: C.admitted, [OUTCOME.dismissed]: C.discarded, [OUTCOME.discarded]: C.withdrawn })
  return Object.freeze({
    origin: source.origin,
    isCurrent: (record) => source.eligible(record.payloadRef),
    present: (record) => source.render(record.payloadRef),
    settle: (record, outcome, reason = REASON.userStopped) => source.settle([record.payloadRef], outcomeOf[outcome], reason),
    restored: (record) => source.settle([record.payloadRef], C.returned),
  })
}

/**
 * @param options.queue - the open queue (queue.js `createWakeQueue`).
 * @param options.activate - `() => Promise<agent>`: the session owner's background activation
 *   (manager/session.js `activate`); its publication calls `bind`.
 * @param options.now - `() => number`: the clock, milliseconds (the queue's).
 * @param options.timers - `{setTimeout, clearTimeout}`; default the global ones.
 * @param options.logger - `{warn}` background log.
 * @param options.isDirectInput - `(message) => boolean`: the registry's owner or registered-channel
 *   check. Without a registry no input may drain the queue.
 */
export function createWakeDriver({ queue, activate, now, timers = globalThis, logger, isDirectInput = () => false }) {
  let dispatchPaused = false
  let ready = false
  let closed = false
  /** The current published manager's binding `{agent}`: a new object per publication, so an old gate never matches. */
  let bound
  /** Until when a failed activation or hand-over waits before the next attempt (`retryLater`). */
  let backoffUntilMs = 0
  let timer
  let posted = false
  let waiting = false
  let activating = false
  /** The bound agent's open turn: `{turn, startedAtMs, admitted}`. */
  let turn
  /** messageId → the frozen message of a handoff this process made and has not seen end. */
  const frozen = new Map()
  /** messageId → the seqs a direct step drained into it (`preStep`), as opposed to an automatic claim. */
  const drained = new Map()
  /** A handoff this process made has ended: forget its message and how its members were taken. */
  function forgetMessage(messageId) {
    frozen.delete(messageId)
    drained.delete(messageId)
  }
  /** member seq → the REASON its claim ended with, read by its source view's settle. */
  const reasons = new Map()
  /** origin → registered view (`present`, `restored`). */
  const views = new Map()
  /** Settlement writes in flight; DSH's checkpoint waits for them. */
  const writes = new Set()
  const listeners = new Set()
  const followed = new WeakSet()

  const warn = (line, ...args) => logger?.warn(line, ...args)

  function track(promise) {
    const write = Promise.resolve(promise).catch((error) => warn(WAKE_DRIVER.log.settleFailed, '-', codeOf(error)))
    writes.add(write)
    void write.finally(() => writes.delete(write))
    return promise
  }

  // ------------------------------------------------------------------ timer and posted checks

  function disarm() {
    if (timer !== undefined) timers.clearTimeout(timer.handle)
    timer = undefined
  }

  /** One timer for `atMs`; capped at Node's timer ceiling, re-armed by the check it posts. */
  function arm(atMs) {
    if (timer?.atMs === atMs) return
    disarm()
    const delayMs = Math.min(Math.max(atMs - now(), 0), WAKE_QUEUE.delay.timerMaxMs)
    const handle = timers.setTimeout(() => { timer = undefined; post() }, delayMs)
    handle?.unref?.()
    timer = { handle, atMs }
  }

  /** A failure waits `retryMs`: a giving back or a queue change posts at once, and must not retry in a tight loop. */
  function retryLater() {
    backoffUntilMs = now() + WAKE_DRIVER.retryMs
    arm(backoffUntilMs)
  }

  /** Posts one check off the current stack; redundant posts coalesce (events never do: they are in the queue). */
  function post() {
    if (posted || closed) return
    posted = true
    queueMicrotask(() => {
      posted = false
      void check().catch((error) => warn(WAKE_DRIVER.log.handOverFailed, '-', codeOf(error)))
    })
  }

  /** One coalesced continuation once the agent is idle again (a turn, or maintenance without a status edge). */
  function afterIdle(agent) {
    if (waiting) return
    waiting = true
    void agent.whenIdle().catch(() => {}).finally(() => { waiting = false; post() })
  }

  // ------------------------------------------------------------------ the gate

  // An unavailable guard cannot authorize even a restored record. A closed deck or direct
  // channel takes the other work first; the held mail keeps its original deadline.
  const mail = () => views.get(WAKE_ORIGIN.mail)
  // Pending includes retired sessions. Their markers cannot release any answers here and
  // must not leave the current manager's guarded mail permanently deferred.
  const isolatesMail = (record) => record.origin === WAKE_ORIGIN.owner || record.origin === WAKE_ORIGIN.channel
    || (record.origin === WAKE_ORIGIN.deckClose && views.get(record.origin)?.isCurrent(record) === true)
  const automatic = () => (!mail() || queue.pending().some(isolatesMail) ? withoutMail : undefined)

  // Cold scheduling may start without a binding. Admission must still match
  // both the agent and the publication captured before maintenance.
  function canDispatch(agent = bound?.agent, gate = bound) {
    return ready && !closed && !dispatchPaused && bound === gate && bound?.agent === agent
  }

  // Only a marker inherited at startup may initiate a turn. Live admissions
  // are already running; queue notifications must not wake them again.
  let recovery
  const needsResume = () => recovery && queue.awaitingRequest()?.messageId === recovery.messageId

  async function check() {
    if (!canDispatch()) return
    const dueAt = needsResume() ? now() : queue.dueAt(automatic())
    if (dueAt === null) return disarm()
    if (dueAt > now()) return arm(dueAt)
    if (backoffUntilMs > now()) return arm(backoffUntilMs)
    disarm()
    const agent = bound?.agent
    if (agent === undefined) return wake()
    if (agent.status !== HOST.idle) return afterIdle(agent)
    handOver(agent)
  }

  /** A cold manager is not a busy one: activate it outside the store writer; its publication binds and posts. */
  async function wake() {
    if (activating) return
    activating = true
    try {
      await activate()
    } catch (error) {
      warn(WAKE_DRIVER.log.activateFailed, codeOf(error))
      return retryLater()
    } finally {
      activating = false
    }
    if (bound === undefined) {
      warn(WAKE_DRIVER.log.notBound)
      return retryLater()
    }
    post()
  }

  /** Members of a handoff back to pending (all, or `seqs`), each told to its source view; then a fresh check. */
  function giveBack(messageId, seqs) {
    for (const record of queue.restore(messageId, seqs)) {
      try { views.get(record.origin)?.restored?.(record) } catch (error) { warn(WAKE_DRIVER.log.handOverFailed, messageId, codeOf(error)) }
    }
    if (queue.members(messageId).length === 0) forgetMessage(messageId)
    post()
  }

  const present = (record, siblings) => views.get(record.origin)?.present?.(record, siblings)

  /**
   * Synchronously takes every eligible member (into `messageId`'s handoff when given) and freezes
   * the message; undefined when none is eligible. A failure to build gives the members back.
   */
  function takeFrozen(include, messageId) {
    const handoff = queue.take({ include, messageId })
    if (handoff === null) return undefined
    disarm()
    try {
      const message = underOriginalId(buildWakeMessage(handoff.messageId, handoff.members, present), frozen.get(messageId))
      frozen.set(handoff.messageId, message)
      return message
    } catch (error) {
      // Back off before the giving back posts its check, so a build that keeps failing cannot loop.
      retryLater()
      giveBack(handoff.messageId)
      throw error
    }
  }

  // The history decoder is deliberately tolerant. Destructive housekeeping and untracked
  // admission need the entire composite, not a valid subset of a malformed source.
  function ownedItems(message) {
    if (!isWakeMessage(message) || message.role !== WAKE_MESSAGE.role || !Array.isArray(message.content)) return
    const items = decodeWakeSource(message)
    if (!items.length || items.length !== message.source.items.length) return
    let end = 0
    for (const { origin, blocks } of items) {
      if (WAKE_ORIGIN_RULE[origin].rendered !== Boolean(blocks)) return
      if (!blocks) continue
      if (blocks[0] !== end) return
      end = blocks[1]
    }
    if (end === message.content.length && queue.ownsCopy(message.id, items, message.source.idSeqs)) return items
  }

  function removeOwnedCopy(agent, message) {
    const items = ownedItems(message)
    if (!items) {
      warn(WAKE_DRIVER.log.restoredKept, message.id)
      return false
    }
    if (items.some(isMail)) mail()?.unarm(agent, message.id)
    handover.removeCopy(agent, message.id)
    return true
  }

  /** The linearization point (module header). A synchronous refusal means busy. */
  function handOver(agent) {
    const gate = bound
    let message
    let sent = false
    let job
    let release
    try {
      job = agent.runMaintenance((signal) => {
        if (!canDispatch(agent, gate)) return
        release = mail()?.maintenance(agent, signal)
        if (!canDispatch(agent, gate) || signal.aborted) return
        if (needsResume()) {
          const { sessionId, createdAt, messageId } = recovery
          if (agent.id !== sessionId || agent.session.header?.createdAt !== createdAt) {
            track(queue.finishRequest(messageId))
            return
          }
          const id = WAKE_DRIVER.resumePrefix + messageId
          if (!restoredMessages(agent).some((copy) => copy.id === id)) {
            agent.followup(freezeWakeMessage(id, { items: [], content: [WAKE_DRIVER.resumeBlock] }))
          }
          recovery = undefined
          return
        }
        const include = agent.inbox?.nextTurn?.length || agent.inbox?.nextStep?.length ? withoutMail : automatic()
        const dueAt = queue.dueAt(include)
        if (dueAt === null || dueAt > now()) return
        message = takeFrozen(include)
        if (message === undefined) return
        const collision = restoredMessages(agent).find((copy) => copy.id === message.id)
        if (collision && !removeOwnedCopy(agent, collision)) {
          // DSH rejects duplicate pending ids. Leave the foreign input alone and keep the
          // queue's original deadlines without spinning on the still-due batch.
          retryLater()
          return giveBack(message.id)
        }
        if (signal.aborted || !canDispatch(agent, gate)) return giveBack(message.id)
        const guarded = queue.members(message.id).find(isMail)
        if (guarded) mail().presented(agent, message.id, guarded)
        agent.followup(message)
        sent = true
        backoffUntilMs = 0
      })
    } catch {
      return afterIdle(agent)
    }
    void job.finally(() => release?.()).catch((error) => {
      warn(WAKE_DRIVER.log.handOverFailed, message?.id ?? '-', codeOf(error))
      if (message !== undefined && !sent) giveBack(message.id)
      retryLater()
    })
  }

  // ------------------------------------------------------------------ the direct step

  /**
   * `agent/pre-step`: after the downstream decision, a step carrying a direct input gets every
   * eligible member in one message in front of it, synchronously; a step already carrying our
   * message has that message extended instead of a second one. Never blocks the input: a build
   * failure leaves the step as it was.
   */
  async function preStep(agent, payload, next) {
    const gate = bound
    let decision = await next()
    if (decision?.kind !== HOST.enter) return decision
    const current = canDispatch(agent, gate)
    decision = filterMail(agent, payload.messages, decision, current)
    if (!current || decision.kind !== HOST.enter || !decision.messages.some(isDirectInput)) return decision
    const carried = decision.messages.find((message) => frozen.has(message.id))
    // Never turn a foreign or edited same-id input back into the frozen message.
    if (carried && !ownedItems(carried)) return decision
    const claimedBefore = new Set(queue.members(carried?.id).map(({ seq }) => seq))
    let message
    try { message = takeFrozen(withoutMail, carried?.id) } catch (error) {
      warn(WAKE_DRIVER.log.handOverFailed, carried?.id ?? '-', codeOf(error))
      return decision
    }
    if (message === undefined) return decision
    const direct = queue.members(message.id).filter(({ seq }) => !claimedBefore.has(seq)).map(({ seq }) => seq)
    drained.set(message.id, new Set([...(drained.get(message.id) ?? []), ...direct]))
    if (carried !== undefined) return { ...decision, messages: decision.messages.map((entry) => (entry === carried ? message : entry)) }
    handover.claim(agent, message.id)
    return { ...decision, messages: [message, ...decision.messages] }
  }

  // The host can claim our automatic message beside a steer. Never cancel that joint claim.
  // Strip the guarded member and its references together, preserving the other frozen ranges.
  function filterMail(agent, claimed, decision, current) {
    const messages = []
    for (const message of decision.messages) {
      const original = frozen.get(message.id)
      const items = decodeWakeSource(original ?? message)
      const guarded = items.filter(isMail)
      if (!guarded.length) { messages.push(message); continue }
      const alone = claimed?.length === 1 && claimed[0].id === message.id && decision.messages.filter(hasInput).length === 1
      const unchanged = original && JSON.stringify(original.content) === JSON.stringify(message.content) &&
        JSON.stringify(original.source) === JSON.stringify(message.source)
      const restore = () => { handover.forget(message.id); giveBack(message.id) }
      if (current && alone && unchanged && mail()?.admit(agent, message.id, restore)) {
        messages.push(message)
        continue
      }
      if (!original) continue
      mail()?.unarm(agent, message.id)
      const retained = items.filter(withoutMail)
      if (!retained.length || !unchanged) { restore(); continue }
      giveBack(message.id, guarded.map(({ seq }) => seq))
      const content = []
      const kept = retained.map(({ legacy, blocks, ...item }) => {
        if (!blocks) return item
        const start = content.length
        for (const block of original.content.slice(...blocks)) content.push(block)
        return { ...item, blocks: [start, content.length] }
      })
      const filtered = underOriginalId(freezeWakeMessage(message.id, { content, items: kept }), original)
      frozen.set(message.id, filtered)
      messages.push(filtered)
    }
    if (messages.length === decision.messages.length && messages.every((message, i) => message === decision.messages[i])) return decision
    return messages.some(hasInput) ? { ...decision, messages } : WAKE_DRIVER.reject
  }

  // ------------------------------------------------------------------ outcomes

  function admitted(messageId, admittedMessage) {
    let message = frozen.get(messageId)
    if (message === undefined) {
      const items = ownedItems(admittedMessage)
      if (!items) return
      const seqs = new Set(items.map(({ seq }) => seq))
      const members = queue.pending().filter((record) => seqs.has(record.seq))
      if (!members.length) return
      message = buildWakeMessage(messageId, members, present)
    }
    const { verified, unverified } = verifyAdmission(message, admittedMessage)
    // Restoring an edited answer alone would strand it without its marker. Return it for
    // correction instead; retryable failures BEFORE admission still restore the whole handoff.
    const deck = new Set(decodeWakeSource(message).filter(isDeck).map(({ seq }) => seq))
    const dismissed = unverified.filter((seq) => deck.has(seq))
    const retry = unverified.filter((seq) => !deck.has(seq))
    if (retry.length) giveBack(messageId, retry)
    if (verified.length || dismissed.length) {
      const agent = bound.agent
      const request = verified.length ? { messageId, sessionId: agent.id, createdAt: agent.session.header?.createdAt } : undefined
      const write = track(queue.settle(messageId, OUTCOME.admitted, [...verified, ...dismissed], dismissed, request))
      mail()?.admission(messageId, write)
    }
    forgetMessage(messageId)
  }

  /**
   * A claim ended unadmitted with `reason`: its automatically claimed members are dismissed; the
   * ones a direct step drained go back to pending unless `reason` is a direct dismissal (header).
   */
  function dropped(messageId, reason) {
    const direct = WAKE_DRIVER.directDismissals.includes(reason) ? new Set() : drained.get(messageId) ?? new Set()
    const members = queue.members(messageId).map((record) => record.seq)
    const returned = members.filter((seq) => direct.has(seq))
    const seqs = members.filter((seq) => !direct.has(seq))
    forgetMessage(messageId)
    if (returned.length > 0) giveBack(messageId, returned)
    if (seqs.length === 0) return
    for (const seq of seqs) reasons.set(seq, reason)
    const forget = () => { for (const seq of seqs) reasons.delete(seq) }
    // Stop retires the answers without admission. Persist that distinction in the same
    // commit as the ordinary dismissals so restart cannot turn Stop into a return.
    const stopped = reason === REASON.userStopped && queue.members(messageId).some(isDeck)
    const ordinary = stopped ? queue.members(messageId).filter(record => !isDeck(record)).map(({ seq }) => seq) : []
    track(queue.settle(messageId, stopped ? OUTCOME.discarded : OUTCOME.dismissed, seqs, ordinary)).then(forget, forget)
    post()
  }

  const handover = createHandover({
    isMine: (messageId) => frozen.has(messageId) || isWakeMessageId(messageId),
    admitted,
    dropped,
    redeliver(messageId) {
      // Teardown returns answers to the editor, not to automatic delivery. Keep the
      // close marker with them and restore unrelated work with its original deadline.
      const deck = queue.members(messageId).filter(isDeck).map(({ seq }) => seq)
      if (!deck.length) return giveBack(messageId)
      const restore = () => giveBack(messageId)
      track(queue.settle(messageId, OUTCOME.dismissed, deck)).then(restore, restore)
    },
    closed: () => closed,
    flush: () => Promise.all([...writes]),
    preStep,
  })

  // ------------------------------------------------------------------ turn facts

  function publish(fact) {
    queueMicrotask(() => {
      for (const listener of listeners) {
        try { listener(fact) } catch (error) { warn(WAKE_DRIVER.log.listenerFailed, codeOf(error)) }
      }
    })
  }

  /** Folds the bound agent's session events into its open turn and publishes each end. */
  function fold(agent, event) {
    if (closed || bound?.agent !== agent) return
    if (event.type === HOST.turnStart) {
      // A turn start cancels a pending wake attempt; its events and deadlines stay (ARCH).
      turn = { turn: event.data?.turn, startedAtMs: event.time, admitted: [] }
      disarm()
    } else if (event.type === HOST.userMessage) {
      turn ??= { turn: undefined, startedAtMs: null, admitted: [] }
      turn.admitted.push(...decodeWakeSource(event.data))
    } else if (event.type === HOST.turnEnd) {
      // A live turn end (including Stop) is not a process crash.
      const request = queue.awaitingRequest()
      if (request) track(queue.finishRequest(request.messageId))
      publish(Object.freeze({
        sessionId: agent.id,
        turn: event.data?.turn ?? turn?.turn,
        seq: event.seq,
        startedAtMs: turn?.startedAtMs ?? null,
        endedAtMs: event.time,
        outcome: turnOutcomeOf(event.data?.reason),
        admitted: Object.freeze([...(turn?.admitted ?? [])]),
      }))
      turn = undefined
      post()
    }
  }

  // DSH has completed session/flush. Commit dispatch before entering the adapter,
  // not at turn end (a crash inside the adapter must not repeat the request).
  async function* dispatch(messageId, next) {
    await queue.finishRequest(messageId)
    yield* next()
  }

  function follow(agent) {
    if (followed.has(agent)) return
    followed.add(agent)
    agent.ctx.on(WAKE_DRIVER.stream, (options, next) => {
      if (closed || bound?.agent !== agent || options.sessionId !== agent.id) return next()
      const request = queue.awaitingRequest()
      return request ? dispatch(request.messageId, next) : next()
    })
    agent.ctx.on(HOST.sessionEvent, (session, event) => { if (session === agent.session) fold(agent, event) })
    agent.ctx.on(HOST.agentStatus, ({ status }) => { if (status === HOST.idle && bound?.agent === agent) post() })
  }

  const stopChange = queue.onChange(post)

  return Object.freeze({
    /** A source's policy changed without a queue write (e.g. consent or a durable Stop). */
    recheck: post,
    // A stop creates an idle edge before commit. Keep the binding and pending
    // records intact, but do not start another turn on that edge.
    pauseDispatch(paused) {
      dispatchPaused = paused
      if (!paused) post()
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
        settle: (record, outcome) => track(view.settle(record, outcome, reasons.get(record.seq))),
      })
      views.set(view.origin, view)
      return () => { unregister(); if (views.get(view.origin) === view) views.delete(view.origin) }
    },
    /** Replays settled outcomes not yet applied, then enables hand-overs (ARCH "Restart"). */
    async start() {
      recovery = queue.awaitingRequest()
      await queue.replayOutcomes()
      if (closed) return
      ready = true
      post()
    },
    /**
     * The session's `agent/created` hook, before DSH releases restored input: every composite copy
     * left in the inbox that the queue provably owns is removed as core's housekeeping (its members
     * are still durable, so the next take carries the pending ones; one this process handed is given
     * back first). Use the same proof as replacement at maintenance, never just the id.
     */
    prepare(agent) {
      for (const message of restoredMessages(agent)) {
        if (!isWakeMessageId(message.id) || !removeOwnedCopy(agent, message)) continue
        if (frozen.has(message.id)) giveBack(message.id)
      }
    },
    /** The session published `agent` as the manager: follow it from now on and check. */
    bind(agent) {
      if (closed) return
      bound = Object.freeze({ agent })
      turn = undefined
      handover.watch(agent)
      follow(agent)
      post()
    },
    /** `agent` stops being the manager (a clear, before its turn is stopped): nothing more is handed to it. */
    unbind(agent) {
      if (bound?.agent !== agent) return
      bound = undefined
      turn = undefined
      disarm()
    },
    /** Calls `listener(ManagerTurnEnd)` off the publication stack for every turn end of the bound session. Returns the unsubscribe. */
    onTurnEnd(listener) {
      listeners.add(listener)
      return () => listeners.delete(listener)
    },
    /** Stops checking, handing over and observing (close it before the queue). */
    close() {
      closed = true
      ready = false
      bound = undefined
      disarm()
      stopChange()
      listeners.clear()
    },
  })
}
