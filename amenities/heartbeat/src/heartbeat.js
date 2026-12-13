import { wakeNotice } from 'fishball-shared/wake-notice'
import { HOST, LOG, NAMESPACE, SESSION, TEXT, TIME, dedupeKey, reasonOf } from './constants.js'
import { createCompactor } from './compactor.js'
import { foldTurn, initialTurns } from './turns.js'

/**
 * The heartbeat message: the shared wake-notice shape (heading, why now, what clears it, the focus
 * or its absence, the options), then the closing focus instruction, which every heartbeat ends with.
 */
export function heartbeatText({ position, limit, idleSeconds, focus }) {
  const notice = wakeNotice({
    headline: TEXT.heading(position, limit, idleSeconds), why: TEXT.why, clears: TEXT.clears(limit),
    items: [focus === '' ? TEXT.noFocus : TEXT.focus(focus)], options: TEXT.options,
  })
  return [notice, TEXT.closing].join(TEXT.separator)
}

/**
 * One manager agent's heartbeat timer, for the life of one X2 setup fiber.
 *
 * Only the keep-warm interval belongs here. Anchor it at the last stepped turn's end, including
 * after restart. A tick is an immediate queue event (D3): it cuts short an ordinary delay, but
 * only core decides when to hand over the combined message. Starting a turn or disposing the
 * setup closes the gap, including any focus read or pending event. Only admission counts.
 *
 * At the consecutive limit, on an overdue gap at setup, a late timer or a failed enqueue, give
 * up until another turn. Do not catch up or retry. Cooling may compact once (compactor.js);
 * only a real work turn clears that attempt (turns.js).
 *
 * @param {object} options
 * @param {object} options.agentCtx - the X2 scope (`on`, `effect`); its disposal stops everything.
 * @param {object} options.agent - the manager's live Agent (X2's second argument): its `session`
 *   (`id`, `snapshotEvents()`) is the one this heartbeat follows, and it is what is compacted.
 * @param {{intervalSeconds: number, maxConsecutive: number, compactThresholdTokens: number}} options.config
 *   - the user's settings.
 * @param {(input: object) => Promise<void>} options.enqueueWake - durable acceptance, not delivery.
 * @param {() => Promise<string>} options.readFocus - the saved focus ('' for none).
 * @param {{info: Function, warn: Function}} options.logger
 * @param {() => number} options.now - epoch milliseconds; the session stamps events with Date.now.
 */
export function startHeartbeat({ agentCtx, agent, config, enqueueWake, readFocus, logger, now }) {
  const { session } = agent
  const intervalMs = config.intervalSeconds * TIME.millisecondsPerSecond
  let state = session.snapshotEvents().reduce(foldTurn, initialTurns())
  const disposal = new AbortController()
  const compactOnce = createCompactor({ agentCtx, agent, thresholdTokens: config.compactThresholdTokens, logger, signal: disposal.signal })
  // Object identity fences even a re-arm at the same anchor (a turn that entered no step).
  let active

  // Core checks pending ticks at dueAt/take, never a detached tick in the turn it started.
  // Matching history alone cannot authorize a previous setup's tick on restart or re-enable.
  const view = Object.freeze({
    isCurrent(record) {
      const tick = active?.tick
      return tick !== undefined && record?.source === NAMESPACE && record.key === tick.key
        && record.payloadRef?.sessionId === session.id && record.payloadRef.turnEndSeq === active.end.seq
        && record.summary === tick.summary
    },
  })
  agentCtx.on(HOST.heartbeatView, (live) => live === agent ? view : undefined)

  function cool(gap) {
    void compactOnce({
      current: () => active === gap && !state.compacted,
      claim: () => { state = { ...state, compacted: true } },
    })
  }

  function clear() {
    if (active?.timer !== undefined) clearTimeout(active.timer)
    active = undefined
  }

  async function fire(gap) {
    if (active !== gap) return
    const { end, dueAt } = gap
    const late = now() - dueAt
    if (late > TIME.lateToleranceMs) {
      logger.warn(LOG.lateDropped, late)
      return cool(gap)
    }
    let focus = ''
    try { focus = await readFocus() } catch (error) { logger.warn(LOG.focusUnreadable, reasonOf(error)) }
    if (active !== gap) return
    const idleSeconds = Math.round((now() - end.time) / TIME.millisecondsPerSecond)
    // The queue can check currency before enqueue resolves. A late result only affects its own gap.
    gap.tick = {
      source: NAMESPACE, key: dedupeKey(session.id, end.seq), wake: true,
      summary: heartbeatText({ position: state.consecutive + 1, limit: config.maxConsecutive, idleSeconds, focus }),
      payloadRef: { sessionId: session.id, turnEndSeq: end.seq },
    }
    try {
      await enqueueWake(gap.tick)
    } catch (error) {
      gap.tick = undefined
      logger.warn(LOG.enqueueFailed, reasonOf(error))
      cool(gap)
    }
  }

  function arm() {
    clear()
    const end = state.lastEnd
    // No ended turn yet: nothing is cached to keep warm (and nothing to cool).
    if (disposal.signal.aborted || state.open || end === undefined) return
    const gap = { end, dueAt: end.time + intervalMs }
    active = gap
    const at = now()
    if (state.consecutive >= config.maxConsecutive || gap.dueAt <= at) return cool(gap)
    // A clock set back must not exceed Node's timeout ceiling. The configured interval fits.
    gap.timer = setTimeout(() => void fire(gap), Math.min(intervalMs, gap.dueAt - at))
    gap.timer?.unref?.()
  }

  agentCtx.on(SESSION.event, (subject, event) => {
    if (subject !== session) return
    state = foldTurn(state, event)
    if (event.type === SESSION.turnStart) clear()
    else if (event.type === SESSION.turnEnd) arm()
  })
  agentCtx.effect(() => () => { clear(); disposal.abort() })
  arm()
}
