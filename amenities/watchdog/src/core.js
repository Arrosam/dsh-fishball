/**
 * Watchdog's behaviour over injected ports, so the cases drive it without a DSH (notes §2–§3; the
 * user's decisions of 2026-11-20). It wires commands.js (the manager's tools), judgement.js (the
 * permission delegate and the patrol check, under lease.js), patrol.js (the timers), and the drift
 * either may find: the session's turn is stopped (it still takes the manager's messages) and the
 * manager gets `dsh-connector-watchdog.drift` (the user: "Emit a contributed event to Fishball and
 * suspend the session"). Watchdog `claims` a session it holds an unpaused brief for, from the
 * principal that still manages it.
 *
 * @param deps.store - store.js
 * @param deps.services - `() => {sessions, emit} | undefined`: the connector's `dshConnectorSessions`
 *   and the bound `dshConnectorTools.emit`, while both are there
 * @param deps.judge - judge.js `{judge(brief, prompt, signal) → Promise<{verdict, reason} | undefined>}`
 *   (undefined: an unreadable answer)
 * @param deps.config - `{minCheckIntervalSeconds, readMaxMessages, readMaxBytes, checkTimeoutSeconds,
 *   judgeReasonMaxChars, superviseAllStarts?}`
 * @param deps.timers - `{setTimeout, clearTimeout}`; @param deps.now - epoch ms; @param deps.logger - `{warn}`
 * @param deps.defer - runs a function after the current request is answered (setImmediate)
 */
import { BriefCommands } from './commands.js'
import { DRIFT_EVENT, LOG, TEXT, WATCHDOG } from './constants.js'
import { PatrolCheck, PermissionCheck } from './judgement.js'
import { SupervisionLeases } from './lease.js'
import { PatrolScheduler } from './patrol.js'
import { startShadow } from './supervise-all.js'
import { clip } from './text.js'

export function createWatchdog({ store, services, judge, config, timers = globalThis, now = Date.now, logger, defer = setImmediate }) {
  const warn = (line, error) => logger.warn(LOG.format, WATCHDOG.name, line, error?.code ?? error?.name ?? String(error))
  const leases = new SupervisionLeases(store, services)

  /**
   * The supervised session's messages since the watermark as `{role, text}` data (judgement.js fences
   * them, JUDGE_DATA), and the new watermark. The read keeps the newest messages, so a `truncated`
   * read whose oldest kept message is still new says older new ones were left out (`omitted`).
   */
  async function read(brief) {
    const read = await services().sessions.read({ sessionId: brief.sessionId, maxMessages: config.readMaxMessages, maxBytes: config.readMaxBytes })
    const fresh = read.messages.filter((message) => message.seq > brief.watermark)
    const watermark = fresh.reduce((max, message) => Math.max(max, message.seq), brief.watermark)
    const omitted = read.truncated && fresh.length === read.messages.length && fresh.length > 0
    return { count: fresh.length, watermark, messages: fresh.map(({ role, text }) => ({ role, text })), omitted }
  }

  /**
   * Drift: stop the turn and tell the manager, unless the lease went stale meanwhile (a deferred
   * drift runs after its request was answered). Each step is logged on failure; neither undoes the
   * other. The stop's reason is the drift text, so the manager's turn-finished names Watchdog.
   */
  async function drift(lease, during, reason) {
    if (!lease.current) return
    const { sessions, emit } = services() ?? {}
    const { sessionId } = lease
    const text = TEXT.drift(during, reason)
    try { await sessions?.stop({ sessionId, reason: text }) } catch (error) { warn(LOG.stopFailed, error) }
    const sent = await emit?.({
      event: DRIFT_EVENT.name, sessionId, payload: { sessionId, during, reason }, summary: clip(text, DRIFT_EVENT.summaryChars),
    }).catch((error) => ({ ok: false, code: error?.code ?? error?.name }))
    if (sent?.ok !== true) warn(LOG.emitRefused, sent?.code ?? LOG.noService)
  }

  const ports = { leases, read, judge, store, config, warn, drift, defer }
  const permission = new PermissionCheck(ports)
  const patrolCheck = new PatrolCheck(ports)
  const patrols = new PatrolScheduler({ store, config, timers, check: (sessionId) => patrolCheck.patrol(sessionId) })
  const commands = new BriefCommands({ store, services, leases, patrols, now, warn })
  const call = (toolName, args, principalKey) => commands.call(toolName, args, principalKey)

  return Object.freeze({
    start: () => patrols.start(),
    delegate: Object.freeze({
      name: WATCHDOG.delegate,
      claims: (sessionId) => leases.claimed(sessionId) !== undefined,
      decide: (request, options) => permission.decide(request, options),
    }),
    /** `(toolName, args, principalKey) → ContributedResult` */
    call,
    /**
     * Watchdog's own session_start for a dshConnectorSessions handle (supervise-all.js), or
     * undefined while superviseAllStarts is off (on unless explicitly false: default on,
     * src/config.js; a snapshot may leave an unset field undefined).
     */
    startShadow: config.superviseAllStarts === false ? undefined
      : (sessions) => startShadow({ sessions, supervisedStart: (...args) => commands.supervisedStart(...args) }),
    /** For the cases: fire a patrol now. */
    patrol: (sessionId) => patrols.fire(sessionId),
    close() {
      patrols.close()
      leases.close()
    },
  })
}
