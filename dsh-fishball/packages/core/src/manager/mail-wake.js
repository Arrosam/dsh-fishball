/** The guarded mail source of the single wake driver. The amenity owns eligibility and pacing. */
import { appendPluginRecord } from '@deepseek-ai/dsh-session-store'
import { decodeWakeSource, WAKE_ORIGIN, WAKE_PRODUCER } from 'fishball-shared/wake-source'
import { NOTICES } from '../wake-queue/notices.js'
import { HOST } from '../events/constants.js'
import { carriesNoticeFrom, isPluginNoticeFrom } from './notice-source.js'
import { isOwnerSource } from './owner-source.js'

const pluginId = Object.keys(WAKE_PRODUCER).find((id) => WAKE_PRODUCER[id] === WAKE_ORIGIN.mail)
export const MAIL_WAKE = Object.freeze({
  pluginId, prefix: pluginId + ':', invalid: 'invalid-mail-wake', migration: 'mail-wakes', summary: '',
  abort: 'abort', accepted: 'accepted',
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
const legacyMail = (message) => isPluginNoticeFrom(message, pluginId)
export const isMailNoticeMessage = (message) => carriesNoticeFrom(message, pluginId)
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
  } else if (event.type === HOST.userMessage && (state.claims.has(data.id) || isMailNoticeMessage(data))) {
    // A direct steer can admit the other members alone under the same composite id.
    state.evidence.set(data.id, isMailNoticeMessage(data) ? DELIVERY.admitted : DELIVERY.pending)
    state.claims.delete(data.id)
  } else if (event.type === HOST.turnEnd) {
    const retryable = canceledBy(data.reason, HOST.causeDisposed) || (canceledBy(data.reason, MAIL_WAKE.revoked.kind) && data.reason.reason.reason === MAIL_WAKE.revoked.reason)
    const verdict = retryable ? DELIVERY.pending : data.reason?.kind === MAIL_WAKE.interrupted ? INTERRUPTED : DELIVERY.dismissed
    for (const id of state.claims) state.evidence.set(id, verdict)
    state.claims.clear()
  }
}

/**
 * @param deps.persistStop - `(record) → Promise`: appends the Stop to the durable journal; rejects when it is refused
 * @param deps.stopJournal - `() → boolean`: whether that journal is in use; false while start-up refused it (service.js)
 */
export function createMailWake({ ctx, flush, persistStop, stopJournal, mayRun, hasMailGuard, isOwnerMessage, closed, warn,
  entries, lookup, settle, sessionId, recheck }) {
  let policy
  const authorized = new Set()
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
    if (stop === durableStop) return Promise.resolve()
    if (stop === writingStop) return stopSave
    const record = writingStop = stop
    stopSave = persistStop(record).then(() => { durableStop = record; refresh() }, (error) => {
      if (writingStop === record) writingStop = undefined
      throw error
    })
    return stopSave
  }
  /**
   * The Stop write that restoring a session and following its events need. While the journal is
   * refused there is nowhere to write it (and the refused file must stay untouched), so restoring
   * the session and removing its parked mail go ahead without it: the replayed Stop stays in memory
   * only, which holds every mail wake (`allows` needs a durable Stop) until a restart with a usable
   * journal persists it. An explicit owner resume still awaits saveStop and is refused.
   */
  const followStop = () => (stopJournal() ? saveStop() : Promise.resolve())
  async function resumeAfterStop() {
    if (closed()) throw new Error(MAIL_WAKE.unavailable)
    if (stop?.locked) stop = { ...stop, locked: false }
    await saveStop()
  }

  function register(canWake) {
    if (closed() || typeof canWake !== 'function' || policy) throw new TypeError(MAIL_WAKE.invalid)
    policy = { canWake }
    const binding = policy
    refresh()
    return () => {
      if (policy !== binding) return
      policy = undefined
      refresh()
    }
  }
  function allows({ dedupeKey, textHash }, phase, binding = policy) {
    if (!binding || binding !== policy || closed() || !mayRun() || !stopJournal() || stop?.locked || stop !== durableStop) return false
    try { return binding.canWake({ dedupeKey, textHash, phase }) === true && binding === policy } catch { return false }
  }
  function matchesSession(entry) {
    return entry.sessionId === undefined || (entry.sessionId === sessionId() && (!state || (entry.sessionId === state.live.id &&
      (entry.sessionCreatedAt === undefined || entry.sessionCreatedAt === state.createdAt))))
  }
  const guarded = (live) => hasMailGuard(live) && typeof live.cancel === 'function' && typeof live.inbox?.remove === 'function'
  // Project policy before the final check. Neither the take nor rendering calls into the plugin.
  function project() {
    authorized.clear()
    for (const entry of entries()) {
      if (entry.delivery || entry.message || entry.retryRequired || !matchesSession(entry)) continue
      if (allows(entry, PHASE.handoff)) authorized.add(entry)
    }
  }
  function isCurrent(record) {
    const entry = lookup(record.key)
    return authorized.has(entry) && record.source === pluginId && entry.textHash === record.payloadRef?.textHash &&
      !closed() && !stop?.locked && stop === durableStop && matchesSession(entry) && (!state || guarded(state.live))
  }
  function revoke(current) {
    const attempt = current?.attempt
    if (!attempt || attempt.revoked || attempt.admitted) return
    attempt.revoked = true
    // Before pre-step there may still be a joint owner claim. Only cancel after proving
    // the automatic message is alone. Restore *all* its members before the hook abort.
    if (attempt.cancel) {
      try { attempt.cancel() } catch { warn(MAIL_WAKE.unavailable) }
      current.live.cancel(MAIL_WAKE.revoked, { keepInbox: true })
    }
  }
  function refresh() {
    project()
    const attempt = state?.attempt
    if (attempt && (attempt.binding !== policy || !isCurrent(attempt.record) ||
      !allows(lookup(attempt.record.key), PHASE.admission, attempt.binding))) revoke(state)
    recheck()
  }
  function maintenance(live, signal) {
    const current = state
    if (current?.live !== live) return
    const onStop = () => {
      if (signal.reason?.kind !== HOST.causeUser || closed() || state !== current) return
      // Maintenance Stop emits no turn/end. Only newer trusted input can clear this fence.
      recordStop(current, live.session.seq - 1, true)
      void followStop().catch(() => warn(MAIL_WAKE.unavailable))
      revoke(current)
    }
    signal.addEventListener(MAIL_WAKE.abort, onStop, { once: true })
    if (signal.aborted) onStop()
    project()
    return () => signal.removeEventListener(MAIL_WAKE.abort, onStop)
  }
  function presented(live, id, record) {
    if (state?.live !== live || !isCurrent(record)) throw new Error(MAIL_WAKE.unavailable)
    state.attempt = { id, record, binding: policy }
  }
  function admit(live, id, cancel) {
    const attempt = state?.attempt
    if (state?.live !== live || attempt?.id !== id || attempt.revoked || !state.claims.has(id) || attempt.binding !== policy ||
        !isCurrent(attempt.record) || !allows(lookup(attempt.record.key), PHASE.admission, attempt.binding)) return false
    if (attempt.revoked || attempt.binding !== policy || !isCurrent(attempt.record)) return false
    attempt.cancel = cancel
    return true
  }
  // A parked copy stripped before release, or mail withheld from a claim, is not a dismissal.
  function unarm(live, id) {
    appendPluginRecord(live.session, EVENT.restored, { notificationId: id })
  }
  function prepare(live) {
    if (state?.live === live) return followStop()
    const session = live.session
    const current = { live, loading: true, createdAt: session.header?.createdAt ?? null,
      inbox: { [TARGET.turn]: [], [TARGET.step]: [] }, evidence: new Map(), claims: new Set(), unarmed: new Set(), awaitingFlush: new Set(), admissions: new Map() }
    const members = new Map()
    for (const event of session.snapshotEvents()) {
      observe(current, event)
      nextStop(current, event)
      const messages = event.type === EVENT.splice ? event.data.inserted : event.type === HOST.userMessage ? [event.data] : []
      for (const message of messages ?? []) for (const item of decodeWakeSource(message)) {
        if (item.origin === WAKE_ORIGIN.mail && !item.legacy) members.set(item.key, { key: item.key, id: message.id, textHash: item.ref?.textHash })
      }
    }
    current.historicClaims = new Set(current.claims)
    // A crash between user/message and queue settlement must not expose an admitted head twice.
    current.history = new Map()
    for (const { key, id, textHash } of members.values()) {
      const result = current.evidence.get(id)
      if (result === DELIVERY.admitted || result === DELIVERY.dismissed || result === CLAIMED) {
        current.history.set(key, { textHash, delivery: result === CLAIMED ? DELIVERY.unresolved : result })
      }
    }
    current.claims.clear() // A new turn ending cannot settle an old, ambiguous claim.
    current.loading = false
    state = current
    project()
    // This runs during agent/created, before DSH can release restored work, including native opens.
    let stripped = false
    for (const message of [...(live.inbox?.nextTurn ?? []), ...(live.inbox?.nextStep ?? [])]) if (legacyMail(message)) {
      unarm(live, message.id)
      live.inbox.remove(message.id)
      stripped = true
    }
    return Promise.all([followStop(), ...(stripped ? [flush()] : [])])
  }

  function onEvent(session, event) {
    const current = state
    if (closed() || session !== current?.live.session) return
    observe(current, event)
    nextStop(current, event)
    if (stop !== durableStop) void followStop().catch(() => warn(MAIL_WAKE.unavailable))
    const attempt = current.attempt
    if (event.type === HOST.userMessage && isMailNoticeMessage(event.data)) {
      current.awaitingFlush.add(event.data.id)
      if (attempt?.id === event.data.id) attempt.admitted = true
    }
    if (event.type === HOST.turnEnd) current.attempt = undefined
  }
  // A pre-upgrade notice is never admitted directly, even if a late host restore escaped prepare.
  async function preStep({ agent }, next) {
    const decision = await next()
    if (decision.kind !== HOST.enter || agent !== state?.live) return decision
    const messages = decision.messages.filter((message) => !legacyMail(message))
    return messages.length === decision.messages.length ? decision : { ...decision, messages }
  }
  // The ordinary driver reports write errors for recovery. For admitted mail the same
  // write must also succeed before the model can see any part of this turn.
  function admission(id, write) {
    if (state?.attempt?.id === id) state.admissions.set(id, write)
  }
  async function* checkpoint(current, options, next) {
    await Promise.all([flush(), ...current.admissions.values()])
    current.admissions.clear()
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
    return entry.state === MAIL_WAKE.accepted ? DELIVERY.unresolved : DELIVERY.pending
  }

  // Only a hash goes into the durable queue and the message source. The original quoted
  // projection stays in the private journal until its outcome has been made durable.
  const wakeSource = Object.freeze({
    origin: WAKE_ORIGIN.mail, isCurrent, settle, maintenance, presented, admit, admission, unarm,
    present(record) { return [{ type: NOTICES.textBlock, text: lookup(record.key).text }] },
    restored(record) { if (state?.attempt?.record === record) state.attempt = undefined },
  })

  function evidence(entry) {
    const result = state?.history.get(entry.dedupeKey)
    if (result) return result.textHash === entry.textHash ? result.delivery : DELIVERY.unresolved
  }

  /** Whether an owner Stop holds mail wakes now (synchronous, so mail triage can show it without a hand-off attempt). */
  const stopped = () => stop?.locked === true
  return Object.freeze({ hydrateStop, prepare, register, allows, outcome, evidence, wakeSource, matchesSession, resumeAfterStop, stopped, refresh, close() {
    revoke(state)
    for (const dispose of off) dispose()
  } })
}
