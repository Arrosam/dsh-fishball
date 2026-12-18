/**
 * The host-level task delivery gate (DESIGN §41.2, split task L00): DSH paths into a task's own Session that do
 * not pass the Fishball wake driver still meet the same admission decision (task-admission.js):
 * - `agent/created` (serial, before DSH publishes/releases restored input): a resumed task Session that is not
 *   admitted fails closed, so a raw resume / session-auto-resume cannot open a turn; an admitted resume is allowed.
 * - `agent.send` (the one method agent.followup / steer / inject call): input sent to a task Session while it is not
 *   admitted (closing, closed, archived, stale generation/binding) throws TaskAdmissionRefusal before it enters the
 *   inbox or wakes the loop. Main and non-task Sessions are untouched.
 * - `agent/pre-step`: any input already in the inbox (a restored copy, a directly injected message) is rejected
 *   before a model request when the Session is not admitted.
 * - `session/event` turn/end: pending undelivered input of a refused task Session is removed before DSH's turn
 *   loop starts another turn from its next-turn inbox.
 * - `schedule/resolve-agent`: DSH's native schedule delivery to a task Session is refused at target resolution; the
 *   schedule itself is left to DSH's native lifecycle (never deleted, paused or rebuilt here).
 * None of these gates replaces the board's state: only a verified owner reopen changes it (L07/L08).
 */
import { HOST } from './events/constants.js'
import { TASK_ADMISSION, taskAdmissionError } from './task-admission.js'

export const TASK_DELIVERY_GATE = Object.freeze({
  events: Object.freeze({ created: 'agent/created', preStep: HOST.preStep, sessionEvent: HOST.sessionEvent, scheduleResolve: 'schedule/resolve-agent' }),
  source: Object.freeze({ startup: 'startup' }),
  services: Object.freeze({ agents: 'agents' }),
  enter: HOST.enter,
  reject: Object.freeze({ kind: 'reject' }),
  turnEnd: HOST.turnEnd,
  /** Refusals that are settled states, so pending inbox input is discarded; `unavailable` may change back and only blocks. */
  settled: Object.freeze([
    TASK_ADMISSION.reason.closing, TASK_ADMISSION.reason.closed, TASK_ADMISSION.reason.archived,
    TASK_ADMISSION.reason.generationChanged, TASK_ADMISSION.reason.unbound, TASK_ADMISSION.reason.bindingChanged,
  ]),
})

/** The one original send kept per Agent, even across a core row reload. */
const ORIGINAL_SEND = Symbol.for('fishball-core.task-admission.send')

/**
 * Install the host-level task delivery gate on core's row context.
 * @param ctx - core main's row context (DSH agent services read on use).
 * @param options.admission - task-admission.js `createTaskAdmission` result.
 * @param options.logger - `{warn(format, ...args)}` background log.
 * @param [options.driver] - wake driver (driver.js `withdrawInbox`): a handed copy is withdrawn delivery-retired.
 */
export function installTaskDeliveryGate(ctx, { admission, logger, driver }) {
  const warn = (line, ...args) => logger?.warn(line, ...args)
  const agents = () => ctx.get?.(TASK_DELIVERY_GATE.services.agents)
  const refuseSession = (sessionId) => admission.admitSession(sessionId, { taskSession: true })
  /** Wrap a task Agent's one send entry so followup/steer/inject cannot enqueue while the Session is not admitted. */
  function guardAgent(agent) {
    if (agent === undefined || agent === null) return
    const send = agent[ORIGINAL_SEND] ?? agent.send
    if (typeof send !== 'function') return
    agent[ORIGINAL_SEND] = send
    const guarded = function guardedSend(message, target, wakeup) {
      const verdict = refuseSession(this.id)
      // Without any board admission capability there is no board state; a held live Session is still stopped by its driver.
      if (!verdict.ok && verdict.reason !== TASK_ADMISSION.reason.absent) throw taskAdmissionError(verdict, 'input refused')
      return send.call(this, message, target, wakeup)
    }
    try { agent.send = guarded } catch (error) { warn(TASK_ADMISSION.log.refused, agent.id, error?.code ?? error?.name ?? 'send') }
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
    }
    guardAgent(agent)
  }, { global: true, prepend: true })
  // The last gate before a proposed step: input already in the inbox is rejected while the Session is not admitted.
  ctx.on(TASK_DELIVERY_GATE.events.preStep, async (payload, next) => {
    const agent = payload?.agent
    if (agent === undefined || !admission.isTaskSession(agent.id)) return next()
    const verdict = refuseSession(agent.id)
    if (verdict.ok || verdict.reason === TASK_ADMISSION.reason.absent) return next()
    warn(TASK_ADMISSION.log.refused, agent.id, verdict.reason)
    return TASK_DELIVERY_GATE.reject
  }, { global: true, prepend: true })
  // Before DSH's loop starts a next turn from its next-turn inbox, drop the input of a task Session that is now refused.
  ctx.on(TASK_DELIVERY_GATE.events.sessionEvent, (session, event) => {
    if (event?.type !== TASK_DELIVERY_GATE.turnEnd || session?.id === undefined) return
    if (!admission.isTaskSession(session.id)) return
    const verdict = refuseSession(session.id)
    if (verdict.ok || !TASK_DELIVERY_GATE.settled.includes(verdict.reason)) return
    const agent = agents()?.get?.(session.id)
    if (agent === undefined) return
    const pending = [...(agent.inbox?.nextTurn ?? []), ...(agent.inbox?.nextStep ?? [])]
    if (pending.length === 0) return
    let removed = 0
    if (typeof driver?.withdrawInbox === 'function') removed = driver.withdrawInbox(agent)
    else for (const message of pending) { try { if (agent.inbox.remove(message.id)) removed++ } catch { /* left for the pre-step gate */ } }
    if (removed > 0) warn(TASK_ADMISSION.log.inboxPurged, session.id, removed, verdict.reason)
  }, { global: true })
  // DSH's native schedule delivery resolves its target Agent through this waterfall. Refuse before followup; the
  // schedule record itself stays untouched for DSH's own archive/stop lifecycle and for a later owner reopen.
  ctx.on(TASK_DELIVERY_GATE.events.scheduleResolve, async (sessionId, next) => {
    const taskSession = admission.isTaskSession(sessionId)
    if (!taskSession) return next()
    const verdict = refuseSession(sessionId)
    // Without board admission support nothing can be closing or archived through the board; the target still resolves.
    if (verdict.ok || verdict.reason === TASK_ADMISSION.reason.absent) return next()
    warn(TASK_ADMISSION.log.refused, sessionId, verdict.reason)
    throw taskAdmissionError(verdict, 'schedule refused')
  }, { prepend: true })
}
