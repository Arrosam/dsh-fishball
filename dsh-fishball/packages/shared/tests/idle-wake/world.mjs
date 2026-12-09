/**
 * The idle-wake suite's world: a fake clock with its own timers (no real time passes), injected into
 * createIdleWake as `now` and `timers`, and a tiny script runner. A script is a list of steps; the
 * runner records what the subject did, so each row compares one plain observation.
 *
 * Steps (times are ms after the script's start, T0):
 * - ['end', at?]   turnEnded(T0 + at), or turnEnded() with no argument (the subject reads now());
 * - ['start']      turnStarted();
 * - ['request', p] request(p);   ['cancel'] cancel();   ['dispose'] dispose();   ['poke'] poke();
 * - ['idle', bool] what the caller's isIdle() answers from now on;
 * - ['advance', ms] runs every fake timer due within ms, in order, then the clock reads +ms;
 * - ['clock', ms]  moves the clock by ms WITHOUT running timers (a timer still pending);
 * - ['count']      records how many times onDue has been called so far;
 * - ['still']      records still() of the latest firing (null when none fired);
 * - ['again']      calls again() of the latest firing (dd5a24e8);
 * - ['quiet']      records the controller's quiet() (dd5a24e8).
 */
import { createIdleWake } from 'fishball-shared/idle-wake'

/** The fake clock's start instant: any fixed epoch, never 0, so an absolute `at` is told from a relative one. */
export const T0 = 1_700_000_000_000

/** A fake clock and its timers; a timer handle has `unref` (counted) unless `plainHandles`. */
export class FakeClock {
  constructor({ plainHandles = false } = {}) {
    this.now = T0
    this.pending = new Map()
    this.seq = 0
    this.unrefs = 0
    this.plainHandles = plainHandles
    this.timers = Object.freeze({ setTimeout: (fn, ms) => this.add(fn, ms), clearTimeout: (handle) => this.pending.delete(handle) })
  }

  add(fn, ms) {
    const seq = ++this.seq
    const handle = this.plainHandles ? seq : { seq, unref: () => { this.unrefs += 1; return handle } }
    this.pending.set(handle, { at: this.now + Math.max(0, Number(ms) || 0), seq, fn })
    return handle
  }

  /** Run every timer due by now + ms (earliest first, the clock set to each one's instant), then now + ms. */
  advance(ms) {
    const end = this.now + ms
    for (;;) {
      let next = null
      for (const [handle, timer] of this.pending) {
        if (timer.at > end) continue
        if (!next || timer.at < next[1].at || (timer.at === next[1].at && timer.seq < next[1].seq)) next = [handle, timer]
      }
      if (!next) break
      this.pending.delete(next[0])
      this.now = Math.max(this.now, next[1].at)
      next[1].fn()
    }
    this.now = end
  }
}

/**
 * Run `steps` against a fresh createIdleWake. `gapMs` omitted → the subject's default gap.
 * Returns { fires: [[payload, at, dueAt]] (times relative to T0), counts, stills, quiets, unrefs }.
 */
export function runScript({ steps, gapMs, plainHandles = false }) {
  const clock = new FakeClock({ plainHandles })
  const state = { idle: true }
  const fires = []
  const counts = []
  const stills = []
  const quiets = []
  let latest = null
  const options = {
    onDue: (event) => {
      latest = event
      fires.push([event.payload, clock.now - T0, event.dueAt - T0])
    },
    isIdle: () => state.idle,
    now: () => clock.now,
    timers: clock.timers,
  }
  if (gapMs !== undefined) options.gapMs = gapMs
  const wake = createIdleWake(options)
  const run = {
    end: (at) => (at === undefined ? wake.turnEnded() : wake.turnEnded(T0 + at)),
    start: () => wake.turnStarted(),
    request: (payload) => wake.request(payload),
    cancel: () => wake.cancel(),
    dispose: () => wake.dispose(),
    poke: () => wake.poke(),
    idle: (value) => { state.idle = value },
    advance: (ms) => clock.advance(ms),
    clock: (ms) => { clock.now += ms },
    count: () => counts.push(fires.length),
    still: () => stills.push(latest ? latest.still() : null),
    again: () => latest.again(),
    quiet: () => quiets.push(wake.quiet()),
  }
  for (const [op, arg] of steps) run[op](arg)
  return { fires, counts, stills, quiets, unrefs: clock.unrefs }
}
