/** Board facts, domain deadlines and worker observations. Core alone times wake handoff. */
export const PAUSE_REASON = Object.freeze({ ownerStop: 'owner-stop' })

/**
 * Core's board queue capability (fishball-core main BOARD_QUEUE, restated: the amenity imports no
 * core module): the `fishballInstance` member core authenticates this plugin through. `open()`
 * gives the one-time import (core names it and checks every occurrence) and the ownership lookups;
 * `setSource(view)` registers or withdraws the board's source view.
 */
export const BOARD_QUEUE = Object.freeze({ member: 'boardQueue' })

export const SCHEDULE = Object.freeze({
  /** Recheck a distant deadline in steps so a woken machine sees clock changes. */
  maxTimerMs: 3_600_000,
  notice: Object.freeze({ wake: 'wake:', report: 'return:', owner: 'owner:', close: 'close:' }),
  /** Re-read attached targets: a session that starts by itself sends no event. */
  pollMs: 15000,
  /** Only for failed durable publication of source facts, never for delivery. */
  notifyRetry: Object.freeze({ firstMs: 5_000, maxMs: 300_000, factor: 2 }),
  factFailed: 'Task Board could not persist or publish a source fact (%s)',
})
