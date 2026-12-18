/** Board facts, domain deadlines and worker observations. Core alone times wake handoff. */
export const PAUSE_REASON = Object.freeze({ ownerStop: 'owner-stop' })

/**
 * Core's board queue capability (fishball-core main BOARD_QUEUE, restated: the amenity imports no
 * core module): the `fishballInstance` member core authenticates this plugin through. `open()`
 * gives the one-time import (core names it and checks every occurrence), the ownership lookups and
 * (S05) `taskRecoverable(taskId)` for a restart recovery fact; `setSource(view)` registers or withdraws
 * the board's source view.
 */
export const BOARD_QUEUE = Object.freeze({ member: 'boardQueue' })

/**
 * Who a board fact is published to, kept on the fact (its `recipient`) in the same commit that records it, so a retried
 * publication goes where the first attempt went. `main` (L04: a final approval's completion fact) or absent: main,
 * through `manager.enqueueWake`. `task` (split task L02):
 * only the fact's task's own Session, through core's `boardQueue.enqueueForTask`; never main, not even on a failure.
 * Split task B04: every fact the board derives for a task with its own Session (board-context.js derive) is `task`.
 * Split task A04: a watch fire notice (watches.js fire) is `task` too, addressed by card id with no main fallback.
 */
export const FACT_RECIPIENT = Object.freeze({ main: 'main', task: 'task' })

/** L04: internal marker on a final approval's fact until its close is fully recorded (including a verified archive). */
export const COMPLETION = Object.freeze({ pending: 'completionPending' })

export const SCHEDULE = Object.freeze({
  /** Recheck a distant deadline in steps so a woken machine sees clock changes. */
  maxTimerMs: 3_600_000,
  notice: Object.freeze({ wake: 'wake:', report: 'return:', owner: 'owner:', close: 'close:', stop: 'stop:', addition: 'addition:', reopen: 'reopen:', separator: ':' }),
  /** Re-read attached targets: a session that starts by itself sends no event. */
  pollMs: 15000,
  /** Only for failed durable publication of source facts, never for delivery. */
  notifyRetry: Object.freeze({ firstMs: 5_000, maxMs: 300_000, factor: 2 }),
  factFailed: 'Task Board could not persist or publish a source fact (%s)',
})
