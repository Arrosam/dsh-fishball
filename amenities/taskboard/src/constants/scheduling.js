/** The wake scheduler's timing, notice kinds and delivery states. */
import { NAMESPACE } from './host.js'

/** Why a reserved wake is still in the outbox after a failed send (proposal: "delivery unconfirmed"). */
export const DELIVERY = Object.freeze({ unconfirmed: 'unconfirmed' })

export const PAUSE_REASON = Object.freeze({ ownerStop: 'owner-stop' })

/**
 * The scheduler's timing. `maxTimerMs`: a distant hook boundary is re-armed in steps, because
 * setTimeout's limit is 2^31-1 ms and a woken machine must re-check the clock anyway.
 * `settleMs`: how long after the manager's turn/end the agent may still read running (DSH publishes
 * turn/end before the status edge); the stop is evaluated at the idle edge or after this delay.
 */
export const SCHEDULE = Object.freeze({
  maxTimerMs: 3_600_000, settleMs: 250, notifyKeyPrefix: NAMESPACE + ':',
  /** The kinds of reserved notice; the prefix keeps them apart in core's dedupe keys. */
  notice: Object.freeze({ wake: 'wake:', report: 'return:', owner: 'owner:', close: 'close:' }),
  /**
   * How often the managed sessions of the targets with active attachments are re-read. A session
   * that starts running by itself sends no event (the connector reports running only in its tool
   * results), so this bounds how long a started session goes unseen. 15 s is core's own value for
   * its running-session sidebar list (targets/constants.js TARGET_SESSIONS.watchIntervalMs).
   */
  pollMs: 15000,
  /**
   * The least time between two board wakes (the owner, 2026-12-05). Every wake condition keeps waking
   * Fishball after each of its settled turns until it is resolved; this gap is the only brake, so a
   * turn that does nothing about the board cannot start the next one at once (no hot loop).
   */
  wakeGapMs: 30_000,
  /**
   * After a failed notify the scheduler re-evaluates by its own timer (the owner, 2026-12-06): the
   * delay doubles from `firstMs` up to `maxMs` with each consecutive failing flush, with no attempt
   * limit (a limit would silence an unattended board again once spent), and resets after a flush
   * with no failure. The retry keeps the reserved item's dedupe key and frozen text.
   */
  notifyRetry: Object.freeze({ firstMs: 5_000, maxMs: 300_000, factor: 2 }),
})
