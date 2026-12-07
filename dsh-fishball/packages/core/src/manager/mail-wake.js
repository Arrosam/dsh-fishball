/** Core owns the gated handoff and its reconciliation, not mail eligibility or pacing. */
import { appendPluginRecord } from '@deepseek-ai/dsh-session'
import { HOST } from '../events/constants.js'
import { REBIND, successorSeqOf } from '../history/rebind.js'
import { isPluginNoticeFrom } from './notice-source.js'
import { isOwnerSource } from './owner-source.js'

export const MAIL_WAKE = Object.freeze({
  pluginId: 'fishball-mail-triage', prefix: 'fishball-mail-triage:', invalid: 'invalid-mail-wake',
  phase: Object.freeze({ handoff: 'handoff', admission: 'admission' }),
  delivery: Object.freeze({ pending: 'pending', admitted: 'admitted', dismissed: 'dismissed', unresolved: 'unresolved' }),
  journalKind: 'mail-owner-stop', hash: 'sha256', hashEncoding: 'hex',
  event: Object.freeze({ splice: 'agent/inbox/spliced', restored: 'plugin:fishball-mail-wake-unarmed', stream: 'llm/stream' }),
  target: Object.freeze({ turn: 'next-turn', step: 'next-step' }), canceled: 'canceled', interrupted: 'interrupted',
  unavailable: 'mail wake durability unavailable',
  revoked: Object.freeze({ kind: 'hook', reason: 'fishball-mail-wake-revoked' }),
})
const { delivery: DELIVERY, event: EVENT, target: TARGET, phase: PHASE } = MAIL_WAKE
const PARKED = Symbol('parked')
const CLAIMED = Symbol('claimed')
const INTERRUPTED = Symbol('interrupted')
export const isMailNoticeMessage = (message) => isPluginNoticeFrom(message, MAIL_WAKE.pluginId)
// Only the owner's own typed message clears a locked Stop (owner-source.js says why that means no principal).
export const trustedOwnerMessage = (message) => isOwnerSource(message)
const canceledBy = (end, kind) => end?.kind === HOST.aborted && end.reason?.kind === kind

/** Reconstruct the host's durable distinctions, not just an insertion index. */
function observe(state, event) {
  const data = event.data
  if (event.type === EVENT.splice) {
    const inserted = (data.inserted ?? []).map((message) => ({ id: message.id, mail: isMailNoticeMessage(message) }))
    const removed = state.inbox[data.target]?.splice(data.start, data.removedCount ?? 0, ...inserted) ?? []
    for (const { id, mail } of removed) {
      if (!mail || state.evidence.get(id) === DELIVERY.admitted) continue
      const verdict = state.unarmed.delete(id) ? DELIVERY.pending : data.outcome === MAIL_WAKE.canceled ? DELIVERY.dismissed : CLAIMED
      state.evidence.set(id, verdict)
      if (verdict === CLAIMED) state.claims.add(id)
    }
    for (const { id, mail } of inserted) if (mail && state.evidence.get(id) !== DELIVERY.admitted) {
      state.unarmed.delete(id)
      state.evidence.set(id, PARKED)
    }
  } else if (event.type === EVENT.restored) {
    const id = data.notificationId
    if (state.evidence.get(id) === PARKED) state.unarmed.add(id)
    else if (state.claims.delete(id)) state.evidence.set(id, DELIVERY.pending)
  } else if (event.type === HOST.userMessage && isMailNoticeMessage(data)) {
    state.evidence.set(data.id, DELIVERY.admitted)
    state.claims.delete(data.id)
  } else if (event.type === HOST.turnEnd) {
    const retryable = canceledBy(data.reason, HOST.causeDisposed) || (canceledBy(data.reason, MAIL_WAKE.revoked.kind) && data.reason.reason.reason === MAIL_WAKE.revoked.reason)
    const verdict = retryable ? DELIVERY.pending : data.reason?.kind === MAIL_WAKE.interrupted ? INTERRUPTED : DELIVERY.dismissed
    for (const id of state.claims) state.evidence.set(id, verdict)
    state.claims.clear()
  }
}

export function createMailWake({ ctx, flush, persistStop, mayRun, hasMailGuard, isOwnerMessage, closed, warn }) {
  let policy
  let state
  let stop
  let durableStop
  let writingStop
  let stopSave = Promise.resolve()

  const hydrateStop = (record) => { stop = durableStop = record }
  function nextStop(current, event) {
    const stopped = event.type === HOST.turnEnd && canceledBy(event.data.reason, HOST.causeUser)
    if (!stopped && (!stop?.locked || event.type !== HOST.userMessage || !isOwnerMessage(event.data))) return
    const sameSession = stop?.sessionId === current.live.id && stop.createdAt === current.createdAt
    if (sameSession && stop.seq >= event.seq) return
    // A new manager log cannot clear a stored Stop using pre-existing history.
    if (current.loading && stop?.locked && !stopped && !sameSession) return
    recordStop(current, event.seq, stopped)
  }
  function recordStop(current, seq, locked) {
    stop = { kind: MAIL_WAKE.journalKind, sessionId: current.live.id, createdAt: current.createdAt, seq, locked }
  }
  function saveStop() {
    // A Stop a new log merely re-derived by prepare's replay (a successor's carried history) never overwrites
    // the durable decision of another session: only rebind moves that, so a restart between a rotation's
    // reopen and rebind cannot re-lock a Stop the owner resumed (review-2 item 5). Replay re-derives it anyway.
    if (stop === durableStop || (stop === state?.scanned && stop?.sessionId !== durableStop?.sessionId)) return Promise.resolve()
    if (stop === writingStop) return stopSave
    const record = writingStop = stop
    stopSave = persistStop(record).then(() => { durableStop = record }, (error) => {
      if (writingStop === record) writingStop = undefined
      throw error
    })
    return stopSave
  }
  async function resumeAfterStop() {
    if (closed()) throw new Error(MAIL_WAKE.unavailable)
    if (stop?.locked) stop = { ...stop, locked: false }
    await saveStop()
  }

  function register(canWake) {
    if (closed() || typeof canWake !== 'function' || policy) throw new TypeError(MAIL_WAKE.invalid)
    policy = { canWake }
    const binding = policy
    return () => {
      if (policy !== binding) return
      policy = undefined
      refresh()
    }
  }
  function allows(dedupeKey, phase, binding = policy) {
    if (!binding || binding !== policy || closed() || !mayRun() || stop?.locked || stop !== durableStop) return false
    try { return binding.canWake({ dedupeKey, phase }) === true } catch { return false }
  }
  function revoke(current, dismiss = false) {
    const attempt = current?.attempt
    if (!attempt || attempt.revoked || attempt.admitted) return
    attempt.revoked = true
    // Only cancel the turn whose first and sole claimed user input is our own. A pending
    // or mixed claim is filtered at pre-step; canceling that turn could lose owner input.
    if (attempt.turn !== undefined) current.live.cancel(MAIL_WAKE.revoked, { keepInbox: true })
    else queueMicrotask(() => {
      // An invalidation may run in a synchronous inbox observer; appends cannot reenter
      // that publication. The revoked flag already fences any intervening claim.
      if (state !== current || current.attempt !== attempt) return
      try {
        if (removeParked(current.live, attempt.id, dismiss)) void flush().catch(() => warn(MAIL_WAKE.unavailable))
      } catch { warn(MAIL_WAKE.unavailable) }
    })
  }
  function refresh() {
    const current = state
    const attempt = current?.attempt
    if (attempt && !allows(attempt.key, PHASE.admission, attempt.binding)) revoke(current)
  }
  function unarm(live, id) {
    // Record proof that our removal is housekeeping, not an explicit dismissal.
    appendPluginRecord(live.session, EVENT.restored, { notificationId: id })
    live.inbox.remove(id)
  }
  function removeParked(live, id, dismiss = false) {
    if (![...live.inbox.nextTurn, ...live.inbox.nextStep].some((message) => message.id === id)) return false
    if (dismiss) live.inbox.remove(id)
    else unarm(live, id)
    return true
  }
  function prepare(live) {
    if (state?.live === live) return saveStop()
    const session = live.session
    const current = { live, loading: true, createdAt: session.header?.createdAt ?? null,
      inbox: { [TARGET.turn]: [], [TARGET.step]: [] }, evidence: new Map(), claims: new Set(), unarmed: new Set(), awaitingFlush: new Set(), inherited: stop }
    for (const event of session.snapshotEvents()) {
      observe(current, event)
      nextStop(current, event)
    }
    // The stop before and after replaying this log: history trim's rebind (participant) tells a stop
    // re-derived from a successor's carried history from one a live event set.
    current.scanned = stop
    current.historicClaims = new Set(current.claims)
    current.claims.clear() // A new turn ending cannot settle an old, ambiguous claim.
    current.loading = false
    state = current
    // This runs during agent/created, before DSH can release restored work, including native opens.
    let stripped = false
    for (const message of [...(live.inbox?.nextTurn ?? []), ...(live.inbox?.nextStep ?? [])]) if (isMailNoticeMessage(message)) {
      unarm(live, message.id)
      stripped = true
    }
    return Promise.all([saveStop(), ...(stripped ? [flush()] : [])])
  }

  function onEvent(session, event) {
    const current = state
    if (closed() || session !== current?.live.session) return
    observe(current, event)
    nextStop(current, event)
    if (stop !== durableStop) void saveStop().catch(() => warn(MAIL_WAKE.unavailable))
    const attempt = current.attempt
    if (event.type === HOST.userMessage && isMailNoticeMessage(event.data)) {
      current.awaitingFlush.add(event.data.id)
      if (attempt?.id === event.data.id) attempt.admitted = true
    }
    if (attempt && event.type === HOST.turnEnd) {
      // Stop retains queued input on rc.3; the current attempt must die with its turn.
      current.attempt = undefined
      queueMicrotask(() => {
        if (closed() || state !== current) return
        const { live } = current
        const id = attempt.id
        try {
          removeParked(live, id, canceledBy(event.data.reason, HOST.causeUser))
          void flush().then(() => current.awaitingFlush.delete(id), () => warn(MAIL_WAKE.unavailable))
        } catch { warn(MAIL_WAKE.unavailable) }
      })
    }
  }
  async function preStep({ agent, messages, turn }, next) {
    const current = state
    const decision = await next()
    if (decision.kind !== HOST.enter || agent !== current?.live) return decision
    const attempt = current.attempt
    const isOwnTurn = attempt && !attempt.revoked && messages.length === 1 && messages[0]?.id === attempt.id && current.claims.has(attempt.id) && (attempt.turn ?? turn) === turn
    const filtered = decision.messages.filter((message) => {
      if (!isMailNoticeMessage(message)) return true
      if (isOwnTurn && message.id === attempt.id && hasMailGuard(agent) && allows(attempt.key, PHASE.admission, attempt.binding)) {
        attempt.turn = turn
        return true
      }
      if (current.claims.has(message.id)) unarm(agent, message.id)
      return false
    })
    return filtered.length === decision.messages.length ? decision : { ...decision, messages: filtered }
  }
  async function* checkpoint(current, options, next) {
    await flush()
    current.awaitingFlush.clear()
    options.signal?.throwIfAborted()
    yield* next()
  }
  const off = [ctx.on(HOST.sessionEvent, onEvent), ctx.on(HOST.preStep, preStep), ctx.on(EVENT.stream, (options, next) => {
    const current = state
    if (!current?.awaitingFlush.size || options.sessionId !== current.live.id) return next()
    return checkpoint(current, options, next)
  })]

  async function outcome(entry, live = state?.live) {
    if (!entry || live !== state?.live) return DELIVERY.pending
    if (entry.sessionId && (entry.sessionId !== live.id || (entry.sessionCreatedAt !== undefined && entry.sessionCreatedAt !== state.createdAt))) return DELIVERY.unresolved
    const { evidence, historicClaims } = state
    const id = entry.message.id
    const result = evidence.get(id)
    if (result === DELIVERY.admitted || result === DELIVERY.dismissed) {
      // A live event is not a durable receipt until the persistence barrier settles.
      await flush()
      return result
    }
    if (result === CLAIMED) return historicClaims.has(id) ? DELIVERY.unresolved : DELIVERY.pending
    if (result === INTERRUPTED) {
      // RC.3 closes interrupted turns on resume. A bound log with a durable claim and
      // no user/message can retry; an unbound/legacy row needs operator reconciliation.
      return entry.sessionId === live.id && entry.sessionCreatedAt === state.createdAt ? DELIVERY.pending : DELIVERY.unresolved
    }
    if (result === PARKED) return DELIVERY.pending
    if (result === DELIVERY.pending || result === DELIVERY.unresolved) return result
    return entry.state === 'accepted' ? DELIVERY.unresolved : DELIVERY.pending
  }

  async function handoff(live, entry) {
    const current = state
    if (current?.live !== live || !hasMailGuard(live) || typeof live.runMaintenance !== 'function' || typeof live.cancel !== 'function' || typeof live.inbox?.remove !== 'function') return false
    const binding = policy
    let task
    let releaseSignal
    try {
      task = live.runMaintenance(async (signal) => {
        const onStop = () => {
          if (signal.reason?.kind !== HOST.causeUser || closed() || state !== current) return
          // A maintenance Stop emits no turn/end. Fence all history through the last
          // appended event; only a newer trusted input or explicit owner resume clears it.
          recordStop(current, live.session.seq - 1, true)
          void saveStop().catch(() => warn(MAIL_WAKE.unavailable))
          revoke(current, true)
        }
        signal.addEventListener('abort', onStop, { once: true })
        releaseSignal = () => signal.removeEventListener('abort', onStop)
        if (signal.aborted) onStop()
        if (signal.aborted || current.attempt || !allows(entry.dedupeKey, PHASE.handoff, binding)) return false
        // A queued human/event turn must not consume the mail. Never hand off behind it.
        if (live.inbox.nextTurn.length || live.inbox.nextStep.length) return false
        const attempt = { id: entry.message.id, key: entry.dedupeKey, binding }
        current.attempt = attempt
        try {
          live.followup(entry.message)
          // Synchronous inbox listeners can revoke consent before maintenance releases the wake.
          if (signal.aborted || attempt.revoked || !allows(entry.dedupeKey, PHASE.admission, binding)) {
            removeParked(live, attempt.id, signal.reason?.kind === HOST.causeUser)
            current.attempt = undefined
            return false
          }
          return true
        } catch (error) {
          current.attempt = undefined
          removeParked(live, attempt.id)
          throw error
        }
      })
    } catch { return false } // Another turn or another plugin's maintenance owns true idle.
    try { return await task } finally { releaseSignal?.() }
  }

  /**
   * History trim's participant (ARCHITECTURE.md §4): a locked Stop or a hand-off that is in flight or
   * awaits its flush blocks the rotation; an unlocked Stop moves to the successor, its fence seq mapped
   * through the SeqMap so carried history stays behind it.
   */
  const participant = Object.freeze({
    id: REBIND.participant.mailWake,
    async blockers() {
      const { blocker: BLOCKER } = REBIND
      return [...(stop?.locked ? [BLOCKER.mailStopLocked] : []), ...(state?.attempt || state?.awaitingFlush.size ? [BLOCKER.mailHandoff] : [])]
    },
    async rebind({ from, to, createdAt, seqMap }) {
      // Reopening replays the successor's carried history against the old session's Stop, which no
      // seq fences there, so a carried user Stop re-locks it. Move the Stop that held before that
      // replay, unless a live event of the successor has replaced it since.
      const base = state?.live.id === to && stop === state.scanned ? state.inherited : stop
      if (base?.sessionId !== from || base.locked) return
      stop = { ...base, sessionId: to, createdAt, seq: successorSeqOf(seqMap, from, base.seq) }
      await saveStop()
    },
  })

  /** Whether an owner Stop holds mail wakes now (synchronous, so mail triage can show it without a hand-off attempt). */
  const stopped = () => stop?.locked === true
  return Object.freeze({ hydrateStop, prepare, register, allows, outcome, handoff, resumeAfterStop, stopped, refresh, participant, close() {
    revoke(state)
    for (const dispose of off) dispose()
  } })
}
