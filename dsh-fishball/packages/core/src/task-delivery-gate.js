/**
 * The host-level task delivery gate (DESIGN §41.2, split task L00): DSH paths into a task's own Session that do
 * not pass the Fishball wake driver still meet the same admission decision (task-admission.js):
 * - `agent/created` (serial, before DSH publishes/releases restored input): a resumed task Session that is not
 *   admitted fails closed, so a raw resume / session-auto-resume cannot open a turn; an admitted resume is allowed.
 *   Restored input of an already-reopened generation is old generation and is removed before release.
 * - `agent.send` (the one method agent.followup / steer / inject call): input sent to a task Session while it is not
 *   admitted (closing, closed, archived, stale generation/binding) throws TaskAdmissionRefusal before it enters the
 *   inbox or wakes the loop. Before an admitted send, pending input stamped with another identity (or untracked
 *   input of an already-reopened generation) is suspended/removed first. Main and non-task Sessions are untouched.
 * - `agent/inbox/inserted`: a live insertion records the task identity it arrived under; an insertion while the
 *   Session is refused is removed at once.
 * - `agent/pre-step`: any input already in the inbox (a restored copy, an injected message) is rejected before a
 *   model request when the Session is not admitted. On a task lane the driver's own pre-step runs first so it can
 *   withhold/give back held records; this gate only rejects a non-lane task Session with claimed input. Steps of an
 *   already-admitted turn with no new input continue, and messages of another identity are filtered out.
 * - `session/event` turn/end: pending undelivered input of a refused task Session is suspended before DSH's turn
 *   loop starts another turn from its next-turn inbox (handed queue work goes back to pending, never dismissed).
 * - `schedule/resolve-agent`: DSH's native schedule delivery to a task Session is refused at target resolution; the
 *   schedule itself is left to DSH's native lifecycle (never deleted, paused or rebuilt here).
 * None of these gates replaces the board's state: only a verified owner reopen changes it (L07/L08).
 */
import { HOST } from './events/constants.js'
import { TASK_ADMISSION, taskAdmissionError } from './task-admission.js'
import { WAKE_DRIVER } from './wake-queue/driver.js'

export const TASK_DELIVERY_GATE = Object.freeze({
  events: Object.freeze({
    created: 'agent/created', preStep: HOST.preStep, sessionEvent: HOST.sessionEvent,
    scheduleResolve: 'schedule/resolve-agent', inboxInserted: HOST.inboxInserted,
  }),
  source: Object.freeze({ startup: 'startup' }),
  services: Object.freeze({ agents: 'agents' }),
  reject: Object.freeze({ kind: 'reject' }),
  turnEnd: HOST.turnEnd,
  /** Refusals that are settled states, so pending inbox input is suspended; `unavailable` may change back and only blocks. */
  settled: Object.freeze([
    TASK_ADMISSION.reason.closing, TASK_ADMISSION.reason.closed, TASK_ADMISSION.reason.archived,
    TASK_ADMISSION.reason.generationChanged, TASK_ADMISSION.reason.unbound, TASK_ADMISSION.reason.bindingChanged,
  ]),
})

/** Stable Agent properties: the original send and the identity a pending inbox message arrived under. */
const ORIGINAL_SEND = Symbol.for('fishball-core.task-admission.send')
const TRACKED = Symbol.for('fishball-core.task-admission.tracked')
const INBOX_HANDLER = Symbol.for('fishball-core.task-admission.inbox-handler')
const LISTENING = Symbol.for('fishball-core.task-admission.inbox-listening')
const identityKey = (verdict) => JSON.stringify([verdict.taskId, verdict.bindingId, verdict.generation])
const hasInput = (message) => message?.source?.kind !== WAKE_DRIVER.runtimeContext
const pendingOf = (agent) => [...(agent.inbox?.nextTurn ?? []), ...(agent.inbox?.nextStep ?? [])]
function trackedOf(agent) {
  let tracked = agent[TRACKED]
  if (!(tracked instanceof Map)) {
    tracked = new Map()
    try { agent[TRACKED] = tracked } catch { /* a frozen Agent simply keeps no identity map */ }
  }
  return tracked
}

/**
 * Install the host-level task delivery gate on core's row context.
 * @param ctx - core main's row context (DSH agent services read on use).
 * @param options.admission - task-admission.js `createTaskAdmission` result.
 * @param options.logger - `{warn(format, ...args)}` background log.
 * @param [options.driver] - wake driver (driver.js `suspendInbox`, `tracks`).
 */
export function installTaskDeliveryGate(ctx, { admission, logger, driver }) {
  const warn = (line, ...args) => logger?.warn(line, ...args)
  const agents = () => ctx.get?.(TASK_DELIVERY_GATE.services.agents)
  const refuseSession = (sessionId) => admission.admitSession(sessionId, { taskSession: true })
  /** Remove/suspend pending inbox messages matching `match`; handed queue work returns to pending by driver.suspendInbox. */
  function purge(agent, match) {
    if (typeof driver?.suspendInbox === 'function') return driver.suspendInbox(agent, match)
    let removed = 0
    for (const message of pendingOf(agent)) {
      if (!match(message.id)) continue
      try { if (agent.inbox.remove(message.id)) removed++ } catch { /* left for the pre-step gate */ }
    }
    return removed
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
        const reopened = verdict.generation > TASK_ADMISSION.firstGeneration
        const stale = pendingOf(this).filter((pending) => {
          if (!hasInput(pending)) return false
          const known = tracked.get(pending.id)
          return known === undefined ? reopened : known !== key
        })
        if (stale.length > 0) {
          const ids = new Set(stale.map(({ id }) => id))
          purge(this, (id) => ids.has(id))
          for (const id of ids) tracked.delete(id)
        }
      }
      return send.call(this, message, target, wakeup)
    }
    try { agent.send = guarded } catch (error) { warn(TASK_ADMISSION.log.refused, agent.id, error?.code ?? error?.name ?? 'send') }
    // Record the identity every live inbox insertion arrives under; a refused Session drops it at once instead of parking it.
    agent[INBOX_HANDLER] = (payload = {}) => {
      const message = payload.message
      if (message?.id === undefined) return
      const verdict = refuseSession(agent.id)
      if (verdict.ok) { tracked.set(message.id, identityKey(verdict)); return }
      if (verdict.reason === TASK_ADMISSION.reason.absent) return
      try { agent.inbox.remove(message.id) } catch { /* left for the pre-step gate */ }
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
    const reopened = verdict.generation > TASK_ADMISSION.firstGeneration
    let removed = false
    const messages = decision.messages.filter((message) => {
      if (!hasInput(message)) return true
      const known = tracked.get(message?.id)
      if (known !== undefined) { if (known === key) return true } else if (!reopened) return true
      removed = true
      return false
    })
    if (!removed) return decision
    return messages.some(hasInput) ? { ...decision, messages } : TASK_DELIVERY_GATE.reject
  }
  // A task Agent is created by the task-session factory (source startup) or resumed by DSH (resume). A resumed Session
  // that is closing, closed, archived or stale fails closed before DSH releases any input or a caller can followup.
  ctx.on(TASK_DELIVERY_GATE.events.created, ({ agent, source } = {}) => {
    if (agent === undefined || !admission.isTaskSession(agent.id)) return
    if (source !== TASK_DELIVERY_GATE.source.startup) {
      const verdict = refuseSession(agent.id)
      if (!verdict.ok) {
        warn(TASK_ADMISSION.log.refused, agent.id, verdict.reason)
        throw taskAdmissionError(verdict, 'resume refused')
      }
      if (verdict.generation > TASK_ADMISSION.firstGeneration) {
        const removed = purge(agent)
        if (removed > 0) warn(TASK_ADMISSION.log.inboxPurged, agent.id, removed, TASK_ADMISSION.reason.generationChanged)
      } else {
        const tracked = trackedOf(agent)
        const key = identityKey(verdict)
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
  // Before DSH's loop starts a next turn from its next-turn inbox, suspend the input of a task Session that is refused.
  ctx.on(TASK_DELIVERY_GATE.events.sessionEvent, (session, event) => {
    if (event?.type !== TASK_DELIVERY_GATE.turnEnd || session?.id === undefined) return
    if (!admission.isTaskSession(session.id)) return
    const agent = agents()?.get?.(session.id)
    if (agent === undefined) return
    // Forget identities of messages the turn admitted or discarded; only still-pending messages keep their stamp.
    const pending = pendingOf(agent)
    const pendingIds = new Set(pending.map(({ id }) => id))
    for (const id of trackedOf(agent).keys()) if (!pendingIds.has(id)) trackedOf(agent).delete(id)
    if (pending.length === 0) return
    const verdict = refuseSession(session.id)
    if (verdict.ok || !TASK_DELIVERY_GATE.settled.includes(verdict.reason)) return
    const removed = purge(agent, () => true)
    if (removed > 0) warn(TASK_ADMISSION.log.inboxPurged, session.id, removed, verdict.reason)
  }, { global: true })
  // DSH's native schedule delivery resolves its target Agent through this waterfall. Refuse before followup; the
  // schedule record itself stays untouched for DSH's own archive/stop lifecycle and for a later owner reopen.
  ctx.on(TASK_DELIVERY_GATE.events.scheduleResolve, async (sessionId, next) => {
    if (!admission.isTaskSession(sessionId)) return next()
    const verdict = refuseSession(sessionId)
    // Without board admission support nothing can be closing or archived through the board; the target still resolves.
    if (verdict.ok || verdict.reason === TASK_ADMISSION.reason.absent) return next()
    warn(TASK_ADMISSION.log.refused, sessionId, verdict.reason)
    throw taskAdmissionError(verdict, 'schedule refused')
  }, { prepend: true })
}
