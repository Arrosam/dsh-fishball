/**
 * The rotation fence (ARCHITECTURE.md §1.2, §2.3 "Preconditions at fenced", §2.7; block B6). Two layers
 * keep every other writer out of the old manager log while the successor is built and published:
 * Fishball's process lock (dsh-atomic-write's withFileLock, which takes over a lock whose process
 * exited) and DSH's cross-process write lease on the session (SessionStore.lease, G0-6). Between them the
 * rebind blockers are re-checked, so a card, notice, mail hand-off or reminder that appeared since the
 * coordinator's pre-check still defers the rotation.
 *
 * Every refusal is a deferral (HISTORY.logCode.deferred), never a failure: §2.3 "any failure defers,
 * never cancels". The manager itself is quiesced by the session port before hold() is called.
 */
import path from 'node:path'
import { AsyncLocalStorage } from 'node:async_hooks'
import { withFileLock } from '@deepseek-ai/dsh-atomic-write'
import { HISTORY } from './constants.js'
import { createDurableFiles } from './durable.js'
import { HistoryError } from './errors.js'

const { defer: DEFER } = HISTORY.rotation

export const deferred = (reason, cause) => new HistoryError(HISTORY.logCode.deferred, reason, cause)

/**
 * The rebind blockers of manager `id`: any code defers. Asked within the manager's quiesce, a participant's own serial
 * queue may be waiting on an activation the quiesce holds (a card answer resolving the manager): an answer that does not
 * come in time defers too, which ends the quiesce and so breaks that wait instead of deadlocking.
 * @throws {HistoryError} logCode.deferred (the codes, or DEFER.blockersLate)
 */
export async function admit(registry, id) {
  let timer
  const late = new Promise((resolve, reject) => { timer = setTimeout(() => reject(deferred(DEFER.blockersLate)), DEFER.blockersMs) })
  try {
    const codes = await Promise.race([registry.blockers(id), late])
    if (codes.length > 0) throw deferred(codes.join(DEFER.blockersSeparator))
  } finally {
    clearTimeout(timer)
  }
}

/**
 * @param {{lockFile: string, store: import('./session-store.js').SessionStore,
 *   registry: {blockers(id: string): Promise<string[]>}, lock?: typeof withFileLock, durable?: object}} deps
 *   `lockFile` is `<home>/fishball/history/rotation` (HISTORY.files.lock); `durable` creates its folder (I7)
 */
export function createFence({ lockFile, store, registry, lock = withFileLock, durable = createDurableFiles() }) {
  /**
   * Hold the fence over session `id` while `fn({events, keep})` runs on its frozen log (seq 0 … H, H ≥ minHead).
   * `keep()` hands the write lease to the caller (`{release()}`, idempotent); hold then drops the process lock only.
   * @throws {HistoryError} logCode.deferred (reason lock, the blocker codes, lease or head) before fn runs;
   *   otherwise fn's own outcome
   */
  async function hold(id, minHead, fn) {
    let entered = false
    try {
      return await exclusive(async () => {
        entered = true
        await admit(registry, id)
        const lease = await store.lease(id).catch((error) => { throw deferred(DEFER.lease, error) })
        // §2.8 layer 1: fn may keep the lease past the fence (the published source until its job ends).
        let kept = false
        const keep = () => { kept = true; return lease }
        try {
          const events = await store.readCold(id)
          if (!(events.at(-1)?.seq >= minHead)) throw deferred(DEFER.head)
          return await fn({ events, keep })
        } finally {
          if (!kept) await lease.release()
        }
      })
    } catch (error) {
      // Only a lock that was never taken is the lock's refusal; fn's errors pass through unchanged.
      throw entered ? error : deferred(DEFER.lock, error)
    }
  }
  /**
   * The process lock alone: one writer of the history files across processes. The coordinator holds it for a
   * whole job and for recovery (review P1-6), so generation allocation, every journal write and recovery are
   * serialized across processes. The lock file is per pid, not re-entrant, so the holder's own async chain (a job's
   * hold()) runs under the lock it already holds, while any other caller in this process waits for it as another
   * process does: re-entry is decided by the call chain, never by a shared counter.
   */
  const holder = new AsyncLocalStorage()
  async function exclusive(fn) {
    if (holder.getStore() === lockFile) return fn()
    // I7: history/ is usually created here first, so its entry in fishball/ is fsynced here too.
    await durable.makeDirectory(path.dirname(lockFile))
    return lock(lockFile, () => holder.run(lockFile, fn))
  }

  return Object.freeze({ hold, exclusive })
}
