/** The wake scheduler's timing, notice kinds and delivery states. */
import { NAMESPACE } from './host.js'

/** Why a reserved wake is still in the outbox after a failed send (proposal: "delivery unconfirmed"). */
export const DELIVERY = Object.freeze({ unconfirmed: 'unconfirmed' })

export const PAUSE_REASON = Object.freeze({ ownerStop: 'owner-stop' })

/**
 * The scheduler's timing. `maxTimerMs`: a distant boundary is re-armed in steps (setTimeout's limit;
 * a woken machine re-checks the clock). `settleMs`: how long after turn/end the agent may still read running.
 */
export const SCHEDULE = Object.freeze({
  maxTimerMs: 3_600_000, settleMs: 250, notifyKeyPrefix: NAMESPACE + ':',
  /** The kinds of reserved notice; the prefix keeps them apart in core's dedupe keys. */
  notice: Object.freeze({ wake: 'wake:', report: 'return:', owner: 'owner:', close: 'close:' }),
  /** The re-read of attached targets (a session that starts by itself sends no event); core's own sidebar interval. */
  pollMs: 15000,
  /** The least time between two board wakes, the only brake on conditions that wake after every turn (the owner, 2026-12-05). */
  wakeGapMs: 30_000,
  /** How many wakes a todo procedure step gets before the host blocks it as unstaffed (the owner, 2026-12-06). */
  stepTodoWakes: 3,
  /**
   * A failed notify's retry delay (the owner, 2026-12-06): doubles per failing flush up to `maxMs`, with
   * no attempt limit (one would silence an unattended board), and resets after a flush with no failure.
   */
  notifyRetry: Object.freeze({ firstMs: 5_000, maxMs: 300_000, factor: 2 }),
})
