/** The scripted pages' manual clock (settings-world.mjs `clock`, ../../ui/tests/draw/look-first-cases.mjs). */
import assert from 'node:assert/strict'
import { WORLD } from './settings-constants.mjs'

/**
 * Replaces the timers of a page's global objects (`targets`) with a manual clock: `advance(ms, settle)` runs every timer due within `ms` in time order
 * (an interval again every period), settling the page after each, then sets the clock to the end. Time is injected:
 * nothing fires until a case advances it. `dates` also puts the targets' Date and performance.now on it.
 */
export function useManualClock(...targets) {
  let now = 0
  let ids = 0
  const timers = new Map()
  const add = (every) => (fn, ms, ...args) => {
    const period = Math.max(0, Number(ms) || 0)
    timers.set(++ids, { at: now + period, every: every ? Math.max(1, period) : 0, fn, args })
    return ids
  }
  const clear = (id) => { timers.delete(id) }
  for (const target of targets) Object.assign(target, { setTimeout: add(false), setInterval: add(true), clearTimeout: clear, clearInterval: clear })
  return {
    now: () => now,
    dates() {
      const start = Date.now()
      class ClockDate extends Date {
        constructor(...args) { super(...(args.length ? args : [start + now])) }
        static now() { return start + now }
      }
      for (const target of targets) Object.assign(target, { Date: ClockDate, performance: { now: () => now } })
    },
    async advance(ms, settle) {
      const end = now + ms
      for (let fired = 0; ; fired++) {
        assert.ok(fired < WORLD.clockGuard, 'the page keeps scheduling timers at once (a timer loop)')
        const due = [...timers].filter(([, timer]) => timer.at <= end).sort(([a, x], [b, y]) => x.at - y.at || a - b)[0]
        if (!due) break
        const [id, timer] = due
        now = timer.at
        if (timer.every) timer.at += timer.every
        else timers.delete(id)
        timer.fn(...timer.args)
        await settle()
      }
      now = end
      await settle()
    },
  }
}
