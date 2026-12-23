/**
 * The host-level task delivery gate (DESIGN §41.2, split task L00): DSH paths into a task's own Session that do
 * not pass the Fishball wake driver still meet the same admission decision (task-admission.js):
 * - `agent/created` (serial, before DSH publishes/releases restored input): a resumed task Session that is not
 *   admitted fails closed, so a raw resume / session-auto-resume cannot open a turn; an admitted resume is allowed.
 *   On a reopened generation only restored input tagged with that generation's identity is kept; restored old input
 *   (untagged or another identity) is removed before release.
 * - `agent.send` (the one method agent.followup / steer / inject call): input sent to a task Session while it is not
 *   admitted (closing, closed, archived, stale generation/binding) throws TaskAdmissionRefusal before it enters the
 *   inbox or wakes the loop. Before an admitted send, pending input stamped with another identity (or untracked
 *   foreign input of an already-reopened generation) is removed, while same-generation suspended input is restored.
 * - `agent/inbox/inserted`: a live input insertion records the task identity it arrived under (and, on a reopened
 *   generation, a durable plugin record in that Session's log so a restart keeps the distinction); a refused input
 *   insertion is suspended for a close rollback instead of parking or running.
 * - `agent/pre-step`: any input already in the inbox (a restored copy, an injected message) is rejected before a
 *   model request when the Session is not admitted. On a task lane the driver's own pre-step runs first so it can
 *   withhold/give back held records; this gate only rejects a non-lane task Session with claimed input. Steps of an
 *   already-admitted turn with no new input continue, and untracked input of another identity is filtered out.
 * - `session/event` turn/end: pending undelivered input of a refused task Session is suspended before DSH's turn
 *   loop starts another turn from its next-turn inbox; handed queue work returns to pending, and foreign input is
 *   held for a possible close rollback (dropped once closed/archived).
 * - `schedule/resolve-agent`: DSH's native schedule delivery to a task Session is refused at target resolution; the
 *   schedule itself is left to DSH's native lifecycle (never deleted, paused or rebuilt here).
 * None of these gates replaces the board's state: only a verified owner reopen changes it (L07/L08).
 */
import { appendPluginRecord } from '@deepseek-ai/dsh-session-store'
import { HOST } from './events/constants.js'
import { TASK_ADMISSION, taskAdmissionError } from './task-admission.js'
import { WAKE_DRIVER } from './wake-queue/driver.js'

export const TASK_DELIVERY_GATE = Object.freeze({
  events: Object.freeze({
    created: 'agent/created', preStep: HOST.preStep, sessionEvent: HOST.sessionEvent,
    scheduleResolve: 'schedule/resolve-agent', inboxInserted: HOST.inboxInserted,
  }),
  source: Object.freeze({ startup: 'startup' }),
  services: Object.freeze({ agents: 'agents', schedule: 'schedule' }),
  /** DSH's own schedule records: an active one that delivers to a Session, and the edit that makes DSH look at it again. */
  schedule: Object.freeze({ active: 'active', target: 'session', update: 'update' }),
  reject: Object.freeze({ kind: 'reject' }),
  turnEnd: HOST.turnEnd,
  inboxTarget: Object.freeze({ turn: 'next-turn', step: 'next-step' }),
  /** Durable plugin record in a reopened task Session naming the generation an inserted inbox message arrived under. */
  tag: 'plugin:fishball/task-inbox-generation',
  /** Refusals that are settled states, so pending inbox input is suspended; `unavailable` may change back and only blocks. */
  settled: Object.freeze([
    TASK_ADMISSION.reason.closing, TASK_ADMISSION.reason.closed, TASK_ADMISSION.reason.archived,
    TASK_ADMISSION.reason.generationChanged, TASK_ADMISSION.reason.unbound, TASK_ADMISSION.reason.bindingChanged,
  ]),
})

/** Stable Agent properties: original send, tracked identities, suspended input and the live inbox listener. */
const ORIGINAL_SEND = Symbol.for('fishball-core.task-admission.send')
const TRACKED = Symbol.for('fishball-core.task-admission.tracked')
const STASH = Symbol.for('fishball-core.task-admission.stash')
const INBOX_HANDLER = Symbol.for('fishball-core.task-admission.inbox-handler')
const LISTENING = Symbol.for('fishball-core.task-admission.inbox-listening')
const identityKey = (verdict) => JSON.stringify([verdict.taskId, verdict.bindingId ?? null, verdict.generation])
const hasInput = (message) => message?.source?.kind !== WAKE_DRIVER.runtimeContext
const pendingEntries = (agent) => [
  ...(agent.inbox?.nextTurn ?? []).map((message) => ({ target: TASK_DELIVERY_GATE.inboxTarget.turn, message })),
  ...(agent.inbox?.nextStep ?? []).map((message) => ({ target: TASK_DELIVERY_GATE.inboxTarget.step, message })),
]
const pendingOf = (agent) => pendingEntries(agent).map(({ message }) => message)
function trackedOf(agent) {
  let tracked = agent[TRACKED]
  if (!(tracked instanceof Map)) {
    tracked = new Map()
    try { agent[TRACKED] = tracked } catch { /* a frozen Agent simply keeps no identity map */ }
  }
  return tracked
}
function stashOf(agent) {
  let stash = agent[STASH]
  if (!(stash instanceof Map)) {
    stash = new Map()
    try { agent[STASH] = stash } catch { /* a frozen Agent simply cannot suspend input */ }
  }
  return stash
}

/**
 * Install the host-level task delivery gate on core's row context.
 * @param ctx - core main's row context (DSH agent services read on use).
 * @param options.admission - task-admission.js `createTaskAdmission` result.
 * @param options.logger - `{warn(format, ...args)}` background log.
 * @param [options.driver] - wake driver (driver.js `suspendInbox`, `tracks`, `ownsMessage`).
 * @returns `{suspend(agent), restore(agent), discard(agent)}`: the board close's inbox suspension and its rollback/discard.
 */
export function installTaskDeliveryGate(ctx, { admission, logger, driver }) {
  const warn = (line, ...args) => logger?.warn(line, ...args)
  const agents = () => ctx.get?.(TASK_DELIVERY_GATE.services.agents)
  const refuseSession = (sessionId, reopening = false) => admission.admitSession(sessionId,
    reopening ? { taskSession: true, reopening: true } : { taskSession: true })
  /** Remove pending input matching `match` permanently (old generation): handed copies return pending, foreign input is removed. */
  function removeStale(agent, match) {
    if (typeof driver?.suspendInbox === 'function') return driver.suspendInbox(agent, { match, foreign: 'remove' })
    let removed = 0
    for (const message of pendingOf(agent)) {
      if (!match(message.id)) continue
      try { if (agent.inbox.remove(message.id)) removed++ } catch { /* left for the pre-step gate */ }
    }
    return removed
  }
  /** Remove pending input matching `match` from the inbox and hold it under `key` for a same-generation close rollback. */
  function stashForeign(agent, key, match = () => true) {
    const entries = []
    for (const { target, message } of pendingEntries(agent)) {
      if (!hasInput(message) || !match(message.id)) continue
      try { if (!agent.inbox.remove(message.id)) continue } catch { continue }
      entries.push({ target, message })
    }
    if (entries.length > 0) {
      const stash = stashOf(agent)
      stash.set(key, [...(stash.get(key) ?? []), ...entries])
    }
    return entries.length
  }
  /** Put suspended input back under `key` (all entries when `all`); another identity's entries are old generation and dropped. */
  function restoreStash(agent, key, all = false) {
    const stash = stashOf(agent)
    if (stash.size === 0) return 0
    let restored = 0
    for (const [entryKey, entries] of [...stash]) {
      stash.delete(entryKey)
      if (!all && entryKey !== key) continue
      for (const target of Object.values(TASK_DELIVERY_GATE.inboxTarget)) {
        for (const { message } of entries.filter((entry) => entry.target === target).reverse()) {
          try { agent.inbox.prepend(target, message); restored++ } catch {
            try { agent.inbox.append(target, message); restored++ } catch { /* lost with the disposed Agent */ }
          }
        }
      }
    }
    return restored
  }
  /** The generation tags a resumed task Session carries for its pending inbox input. */
  function tagsOf(agent) {
    const tags = new Map()
    let events = []
    try { events = agent.session?.snapshotEvents?.() ?? [] } catch { return tags }
    for (const event of events) {
      if (event?.type !== TASK_DELIVERY_GATE.tag) continue
      const data = event.data
      if (typeof data?.messageId !== 'string' || typeof data.taskId !== 'string' || Number.isSafeInteger(data.generation) === false) continue
      if (!(data.bindingId === null || data.bindingId === undefined || typeof data.bindingId === 'string')) continue
      tags.set(data.messageId, identityKey(data))
    }
    return tags
  }
  function tagInserted(agent, messageId, verdict) {
    if (!(verdict.generation > TASK_ADMISSION.firstGeneration)) return
    try {
      appendPluginRecord(agent.session, TASK_DELIVERY_GATE.tag, {
        messageId, taskId: verdict.taskId, bindingId: verdict.bindingId ?? null, generation: verdict.generation,
      })
    } catch { /* tracking in memory still covers this process; a restart may treat the copy as old */ }
  }
  /** Wrap a task Agent's one send entry so followup/steer/inject cannot enqueue while the Session is not admitted. */
  function guardAgent(agent) {
    if (agent === undefined || agent === null) return
    const send = agent[ORIGINAL_SEND] ?? agent.send
    if (typeof send !== 'function') return
    agent[ORIGINAL_SEND] = send
    const tracked = trackedOf(agent)
    const guarded = function guardedSend(message, target, wakeup) {
      const verdict = refuseSession(this.id)
      if (!verdict.ok) {
        // Without any board admission capability there is no board state; a held live Session is still stopped by its driver.
        if (verdict.reason !== TASK_ADMISSION.reason.absent) throw taskAdmissionError(verdict, 'input refused')
      } else {
        const key = identityKey(verdict)
        restoreStash(this, key)
        const reopened = verdict.generation > TASK_ADMISSION.firstGeneration
        const stale = pendingOf(this).filter((pending) => {
          if (!hasInput(pending)) return false
          const known = tracked.get(pending.id)
          if (known !== undefined) return known !== key
          if (driver?.ownsMessage?.(this, pending.id) === true) return false
          return reopened
        })
        if (stale.length > 0) {
          const ids = new Set(stale.map(({ id }) => id))
          removeStale(this, (id) => ids.has(id))
          for (const id of ids) tracked.delete(id)
        }
      }
      return send.call(this, message, target, wakeup)
    }
    try { agent.send = guarded } catch (error) { warn(TASK_ADMISSION.log.refused, agent.id, error?.code ?? error?.name ?? 'send') }
    // Record the identity every live input insertion arrives under; a refused input is suspended, while runtime
    // context inserted for an admitted turn's continuation is left alone because it is not new input.
    agent[INBOX_HANDLER] = (payload = {}) => {
      const message = payload.message
      if (message?.id === undefined || !hasInput(message)) return
      const verdict = refuseSession(agent.id)
      if (verdict.ok) {
        const key = identityKey(verdict)
        const known = tracked.get(message.id)
        tracked.set(message.id, key)
        // A suspended message restored on rollback keeps its existing tag; only a fresh insertion is tagged.
        if (known !== key) tagInserted(agent, message.id, verdict)
        return
      }
      if (verdict.reason === TASK_ADMISSION.reason.absent) return
      if (typeof verdict.taskId !== 'string' || !Number.isSafeInteger(verdict.generation)) {
        try { agent.inbox.remove(message.id) } catch { /* left for the pre-step gate */ }
        return
      }
      stashForeign(agent, identityKey(verdict), (id) => id === message.id)
    }
    if (!agent[LISTENING] && typeof agent.ctx?.on === 'function') {
      try {
        agent[LISTENING] = true
        agent.ctx.on(TASK_DELIVERY_GATE.events.inboxInserted, (payload) => agent[INBOX_HANDLER]?.(payload))
      } catch { /* the pre-step and send gates still apply */ }
    }
  }
  /** Keep only admitted-identity messages in an admitted step; a reopened generation drops its untracked old copies. */
  function filterDecision(agent, decision, verdict) {
    const tracked = trackedOf(agent)
    const key = identityKey(verdict)
    let removed = false
    const messages = decision.messages.filter((message) => {
      if (!hasInput(message)) return true
      if (driver?.ownsMessage?.(agent, message?.id) === true) return true
      const known = tracked.get(message?.id)
      if (known !== undefined) { if (known === key) return true } else return true
      removed = true
      return false
    })
    if (!removed) return decision
    return messages.some(hasInput) ? { ...decision, messages } : TASK_DELIVERY_GATE.reject
  }
  /** Suspend a task Session's pending inbox input for a whole-task close: handed queue work returns pending, foreign input is held. */
  function suspend(agent) {
    let removed = 0
    if (typeof driver?.suspendInbox === 'function') removed += driver.suspendInbox(agent)
    const verdict = refuseSession(agent.id)
    const key = typeof verdict.taskId === 'string' && Number.isSafeInteger(verdict.generation) ? identityKey(verdict) : undefined
    if (key !== undefined) removed += stashForeign(agent, key)
    else removed += stashForeign(agent, JSON.stringify([agent.id, null, null]))
    return removed
  }
  // A task Agent is created by the task-session factory (source startup) or resumed by DSH (resume). A resumed Session
  // that is closing, closed, archived or stale fails closed before DSH releases any input or a caller can followup.
  ctx.on(TASK_DELIVERY_GATE.events.created, ({ agent, source } = {}) => {
    if (agent === undefined || !admission.isTaskSession(agent.id)) return
    if (source !== TASK_DELIVERY_GATE.source.startup) {
      // The board's controlled owner reopen (L07/L08) authorises exactly this resume under the next generation;
      // the rest of the gate still reads the board's closed state and refuses ordinary delivery until it commits.
      const verdict = refuseSession(agent.id, true)
      if (!verdict.ok) {
        warn(TASK_ADMISSION.log.refused, agent.id, verdict.reason)
        throw taskAdmissionError(verdict, 'resume refused')
      }
      const tracked = trackedOf(agent)
      const key = identityKey(verdict)
      if (verdict.generation > TASK_ADMISSION.firstGeneration) {
        // A reopened generation's restored input is kept only when its durable tag names this very identity; untagged
        // copies came from the old generation (or a foreign source) and are removed before release.
        const tags = tagsOf(agent)
        const stale = new Set()
        for (const message of pendingOf(agent)) {
          if (!hasInput(message)) continue
          if (tags.get(message.id) === key) tracked.set(message.id, key)
          else stale.add(message.id)
        }
        if (stale.size > 0) {
          const removed = removeStale(agent, (id) => stale.has(id))
          if (removed > 0) warn(TASK_ADMISSION.log.inboxPurged, agent.id, removed, TASK_ADMISSION.reason.generationChanged)
        }
      } else {
        for (const message of pendingOf(agent)) if (hasInput(message)) tracked.set(message.id, key)
      }
    }
    guardAgent(agent)
  }, { global: true, prepend: true })
  // The last gate before a proposed step: input already in the inbox is rejected while the Session is not admitted.
  // On a bound task lane the driver's pre-step runs inside next() and withholds/returns its held records; this gate
  // only rejects when no driver lane exists, and never blocks a continuation step that carries no new input.
  ctx.on(TASK_DELIVERY_GATE.events.preStep, async (payload, next) => {
    const agent = payload?.agent
    if (agent === undefined || !admission.isTaskSession(agent.id)) return next()
    const verdict = refuseSession(agent.id)
    if (verdict.ok) {
      restoreStash(agent, identityKey(verdict))
      const decision = await next()
      if (decision?.kind !== HOST.enter) return decision
      return filterDecision(agent, decision, verdict)
    }
    if (verdict.reason === TASK_ADMISSION.reason.absent) return next()
    if (typeof driver?.tracks === 'function' && driver.tracks(agent)) return next()
    if (!Array.isArray(payload?.messages) || payload.messages.length === 0) return next()
    warn(TASK_ADMISSION.log.refused, agent.id, verdict.reason)
    return TASK_DELIVERY_GATE.reject
  })
  // Before DSH's loop starts a next turn from its next-turn inbox, suspend input of a task Session that is refused.
  ctx.on(TASK_DELIVERY_GATE.events.sessionEvent, (session, event) => {
    if (event?.type !== TASK_DELIVERY_GATE.turnEnd || session?.id === undefined) return
    if (!admission.isTaskSession(session.id)) return
    const agent = agents()?.get?.(session.id)
    if (agent === undefined) return
    // Forget identities of messages the turn admitted or discarded; only still-pending messages keep their stamp.
    const tracked = trackedOf(agent)
    const pendingIds = new Set(pendingOf(agent).map(({ id }) => id))
    for (const id of tracked.keys()) if (!pendingIds.has(id)) tracked.delete(id)
    if (!pendingOf(agent).some(hasInput)) return
    const verdict = refuseSession(session.id)
    if (verdict.ok || !TASK_DELIVERY_GATE.settled.includes(verdict.reason)) return
    let removed = 0
    if (verdict.reason === TASK_ADMISSION.reason.closing) {
      // A closing task may still return to open in this generation: hand queue work back to pending and hold foreign
      // input for the board's rollback/overtaken restore.
      if (typeof driver?.suspendInbox === 'function') removed += driver.suspendInbox(agent)
      if (typeof verdict.taskId === 'string' && Number.isSafeInteger(verdict.generation)) removed += stashForeign(agent, identityKey(verdict))
    } else {
      // Closed or archived: handed work stays pending under the held contract; parked foreign input of the old
      // generation cannot come back after a reopen and is dropped.
      removed += typeof driver?.suspendInbox === 'function'
        ? driver.suspendInbox(agent, { foreign: 'remove' }) : removeStale(agent, () => true)
      stashOf(agent).clear()
    }
    if (removed > 0) warn(TASK_ADMISSION.log.inboxPurged, session.id, removed, verdict.reason)
  }, { global: true })
  // DSH's native schedule delivery resolves its target Agent through this waterfall. Refuse before followup; the
  // schedule record itself stays untouched for DSH's own archive/stop lifecycle and for a later owner reopen.
  ctx.on(TASK_DELIVERY_GATE.events.scheduleResolve, async (sessionId, next) => {
    if (!admission.isTaskSession(sessionId)) return next()
    const verdict = refuseSession(sessionId)
    // Without board admission support nothing can be closing or archived through the board; the target still resolves.
    if (verdict.ok && verdict.stopped === true) {
      // DSH keeps a refused occurrence due, so it is delivered after the resume (`resumeSchedules`), not lost.
      deferred.add(sessionId)
      throw taskAdmissionError({ ...verdict, ok: false, reason: TASK_ADMISSION.reason.stopped }, 'schedule deferred')
    }
    if (verdict.ok || verdict.reason === TASK_ADMISSION.reason.absent) return next()
    warn(TASK_ADMISSION.log.refused, sessionId, verdict.reason)
    throw taskAdmissionError(verdict, 'schedule refused')
  }, { prepend: true })
  /** Task Sessions whose due schedules wait for their manager's resume. */
  const deferred = new Set()
  /**
   * The board changed: let DSH deliver what waited for a task that is no longer stopped. DSH tries a refused occurrence
   * again only at its next schedule change, so the due schedule is saved once more unchanged. After a restart DSH tries
   * every due schedule itself.
   */
  async function resumeSchedules() {
    for (const sessionId of [...deferred]) {
      const verdict = refuseSession(sessionId)
      if (verdict.ok && verdict.stopped === true) continue
      deferred.delete(sessionId)
      if (!verdict.ok) continue
      const service = ctx.get?.(TASK_DELIVERY_GATE.services.schedule)
      const S = TASK_DELIVERY_GATE.schedule
      try {
        const due = (await service?.catalog?.() ?? []).find(({ status, target, scheduledAt }) => status === S.active
          && target?.kind === S.target && target.sessionId === sessionId && Date.parse(scheduledAt) <= Date.now())
        if (due !== undefined) await service.edit({ id: due.id, action: S.update, patch: { title: due.title } }, sessionId)
      } catch (error) { warn(TASK_ADMISSION.log.refused, sessionId, error?.code ?? error?.name) }
    }
  }
  return Object.freeze({
    suspend, resumeSchedules,
    restore: (agent) => {
      const verdict = refuseSession(agent.id)
      const key = typeof verdict.taskId === 'string' && Number.isSafeInteger(verdict.generation) ? identityKey(verdict) : undefined
      return key === undefined ? 0 : restoreStash(agent, key)
    },
    discard: (agent) => {
      const stash = stashOf(agent)
      let discarded = 0
      for (const entries of stash.values()) discarded += entries.length
      stash.clear()
      return discarded
    },
  })
}
