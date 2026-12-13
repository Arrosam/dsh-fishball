/**
 * fishball-shared's one wake trigger: every persistent Fishball wake (a wake that comes back while its
 * condition holds) is fired here, so they all follow one rule (the owner, 2026-12-09: "所有的持续唤醒
 * 功能应该都走同一套逻辑，复用一样的代码"; docs/design/wake-unified). Users: fishball-taskboard's board
 * wakes (its stops), fishball-core's undecided-request reminder and fishball-heartbeat.
 *
 * The rule (the owner, 2026-12-10: "不应该是回合结束 30s 后这种固定的机制…只要会话是 idle 状态就发出";
 * docs/design/wake-idle-trigger): a requested wake fires as soon as Fishball is idle, that is
 * - no turn is open: a `turnEnded(at)` came after the latest `turnStarted()`, and
 * - the caller's `isIdle()` agrees (`agentIdle`: the manager agent reads `idle`; DSH still reads it running
 *   at turn/end, so the caller `poke()`s on the agent's idle edge, `onAgentIdle`).
 * There is no fixed wait after a turn: the default gap is none. A caller whose own setting is a wait
 * passes it as `gapMs` (only the heartbeat: the owner's interval, measured from the turn end it names).
 * Each `turnStarted()` withdraws the firing and each `turnEnded(at)` arms it again, so a wake never
 * lands inside a turn. The firing goes through the platform timer even without a gap, so it never runs
 * on the caller's event-publication path.
 * The callback gets `still()`, true only while no turn has started since it fired and Fishball still
 * reads idle, so a caller that reads something first (a refresh, a connector read) checks again before
 * it notifies, and `again()`, which asks for the same wake once more (when Fishball is next idle)
 * unless it was withdrawn or replaced since.
 *
 * Superseded by the one wake queue (docs/design/wake-queue; `fishball-shared/wake-source`): no producer
 * decides when Fishball is idle there. This module and its export stay unchanged until every user has
 * migrated, and are removed at the coordinated cutover (card O), never before.
 *
 * The timer is the platform's setTimeout (`ctx.timeout` needs a timer service no row can require of
 * every DSH it loads in), unref'd so a pending wake never keeps a stopping process alive.
 */

export const IDLE_WAKE = Object.freeze({
  /** No wait after a turn: a persistent wake fires as soon as Fishball is idle (the owner, 2026-12-10). */
  gapMs: 0,
  /** DSH's agent state event (`{agent, status}`) and its idle status: the explicit idle reading. */
  statusEvent: 'agent/status',
  idle: 'idle',
})

/**
 * Whether the manager agent reads idle. DSH appends turn/end while the agent still reads running and
 * switches it to idle just after, so at turn/end this is always false; its idle edge follows at once
 * (onAgentIdle). The status also reads idle during maintenance (compaction): a wake sent then is queued
 * by core's followup and runs when the maintenance ends, never inside a turn.
 */
export const agentIdle = (agent) => agent?.status === IDLE_WAKE.idle

/** Call `listener` on each idle edge of `agent` (the `poke()` every caller of a status-reading `isIdle` needs). */
export function onAgentIdle(agentCtx, agent, listener) {
  agentCtx.on(IDLE_WAKE.statusEvent, ({ agent: subject, status }) => { if (subject === agent && status === IDLE_WAKE.idle) listener() })
}

/** When a wake requested after a turn that ended at `endedAt` is due (at once without a gap). */
export const idleDueAt = (endedAt, gapMs) => endedAt + gapMs

/**
 * @param {object} options
 * @param {(due: {payload: unknown, dueAt: number, still: () => boolean, again: () => void}) => void} options.onDue
 *   called once per request, when it is due and Fishball is idle
 * @param {number} [options.gapMs] a caller's own wait after the turn end (none by default: IDLE_WAKE.gapMs)
 * @param {() => boolean} [options.isIdle] the caller's own idle reading, besides the turn events
 * @param {() => number} [options.now] epoch milliseconds, the clock turn ends are stamped with
 * @param {{setTimeout: Function, clearTimeout: Function}} [options.timers]
 */
export function createIdleWake({ onDue, gapMs = IDLE_WAKE.gapMs, isIdle = () => true, now = Date.now, timers = globalThis }) {
  let open = false
  let endedAt
  let request
  let timer
  let disposed = false
  /** Raised by every turn start: a firing's `still()` reads false from then on. */
  let generation = 0
  /** Raised by every request and cancel: a firing's `again()` does nothing once it moved. */
  let requests = 0

  const clear = () => {
    if (timer !== undefined) timers.clearTimeout(timer)
    timer = undefined
  }
  const waiting = () => !disposed && !open && request !== undefined && endedAt !== undefined

  const quiet = () => !open && endedAt !== undefined && now() >= idleDueAt(endedAt, gapMs) && isIdle()

  function fire() {
    if (!waiting() || !isIdle()) return
    const { payload } = request
    request = undefined
    const fired = generation
    const asked = requests
    onDue({
      payload, dueAt: idleDueAt(endedAt, gapMs),
      still: () => !disposed && !open && fired === generation && isIdle(),
      again: () => { if (!disposed && asked === requests) { request = { payload }; arm() } },
    })
  }

  function arm() {
    clear()
    if (!waiting()) return
    // Without a gap this is a zero delay: it only moves the firing off the caller's event path.
    // Capped at the gap: a wall clock set back must not ask for more (Node replaces an over-limit delay with 1 ms).
    const delay = Math.min(Math.max(idleDueAt(endedAt, gapMs) - now(), 0), gapMs)
    // The timer itself waited the delay, so it fires without comparing the clock again.
    timer = timers.setTimeout(() => { timer = undefined; fire() }, delay)
    timer?.unref?.()
  }

  return Object.freeze({
    /** A turn started: nothing fires until a turn ends again. */
    turnStarted() { open = true; generation += 1; clear() },
    /** A turn ended at `at`: a requested wake fires once Fishball reads idle (after the gap, if any). */
    turnEnded(at = now()) { open = false; endedAt = at; arm() },
    /** Want a wake (replacing any earlier request); it fires once Fishball is idle after its latest turn end. */
    request(payload) { requests += 1; request = { payload }; arm() },
    /** Withdraw the requested wake. */
    cancel() { requests += 1; request = undefined; clear() },
    /** Whether Fishball is idle now: no turn open since the latest turn end (and its gap, if any), `isIdle()`. */
    quiet,
    /** The caller's idle reading may have changed (the agent's idle edge): fire a request already due. */
    // Waiting with no timer pending means its timer already fired (arm sets one whenever waiting holds), so the
    // wake is due: no clock comparison, which a wall clock set back between turn/end and the idle edge would fail.
    poke() { if (timer === undefined && waiting()) fire() },
    dispose() { disposed = true; request = undefined; clear() },
  })
}
