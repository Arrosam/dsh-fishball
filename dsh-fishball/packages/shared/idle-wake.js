/**
 * fishball-shared's one wake timer: every persistent Fishball wake (a wake that comes back while its
 * condition holds) times itself here, so they all follow one rule (the owner, 2026-12-09: "所有的持续唤醒
 * 功能应该都走同一套逻辑，复用一样的代码"; docs/design/wake-unified). Users: fishball-taskboard's board
 * wakes (its stops), fishball-core's undecided-request reminder and fishball-heartbeat.
 *
 * The rule: a requested wake fires only once Fishball is truly idle, that is
 * - no turn is open, and the caller's `isIdle()` agrees (the manager agent reads idle), and
 * - at least `gapMs` passed since Fishball's LATEST turn ended. Each `turnStarted()` stops the countdown
 *   and each `turnEnded(at)` starts it again from `at` (the caller names the end that counts: the
 *   heartbeat keeps the last turn that sent a model request). The gap is never measured from the last wake:
 *   a turn longer than the gap would otherwise use it up, and the next wake would start right after
 *   the reply (the bug this module replaced).
 * A wake that comes due while `isIdle()` is false waits for `poke()` (the caller's idle edge). The
 * callback gets `still()`, true only while no turn has started since it fired, so a caller that reads
 * something first (a refresh, a connector read) checks again before it notifies, and `again()`, which
 * asks for the same wake once more (after the next turn's gap) unless it was withdrawn or replaced since.
 *
 * The timer is the platform's setTimeout (`ctx.timeout` needs a timer service no row can require of
 * every DSH it loads in), unref'd so a pending wake never keeps a stopping process alive.
 */

export const IDLE_WAKE = Object.freeze({
  /** The least idle time before a persistent wake (the owner's task board gap, 2026-12-05). */
  gapMs: 30_000,
})

/** When a wake requested after a turn that ended at `endedAt` is due. */
export const idleDueAt = (endedAt, gapMs) => endedAt + gapMs

/**
 * @param {object} options
 * @param {(due: {payload: unknown, dueAt: number, still: () => boolean, again: () => void}) => void} options.onDue
 *   called once per request, when it is due and Fishball is truly idle
 * @param {number} [options.gapMs] the idle gap (IDLE_WAKE.gapMs by default)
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
    // Capped at the gap: a wall clock set back must not ask for more (Node replaces an over-limit delay with 1 ms).
    const delay = Math.min(Math.max(idleDueAt(endedAt, gapMs) - now(), 0), gapMs)
    // The timer itself waited the delay, so it fires without comparing the clock again.
    timer = timers.setTimeout(() => { timer = undefined; fire() }, delay)
    timer?.unref?.()
  }

  return Object.freeze({
    /** A turn started: nothing fires until a turn ends again. */
    turnStarted() { open = true; generation += 1; clear() },
    /** A turn ended at `at`: the gap is measured again from it. */
    turnEnded(at = now()) { open = false; endedAt = at; arm() },
    /** Want a wake (replacing any earlier request); it fires after the gap from the latest turn end. */
    request(payload) { requests += 1; request = { payload }; arm() },
    /** Withdraw the requested wake. */
    cancel() { requests += 1; request = undefined; clear() },
    /** Whether Fishball is truly idle now: no turn open, the gap since the latest turn end passed, `isIdle()`. */
    quiet,
    /** The caller's idle reading may have changed: fire a request already due. */
    poke() { if (timer === undefined && waiting() && now() >= idleDueAt(endedAt, gapMs)) fire() },
    dispose() { disposed = true; request = undefined; clear() },
  })
}
