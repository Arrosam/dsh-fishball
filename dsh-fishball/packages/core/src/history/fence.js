/**
 * The rotation fence (ARCHITECTURE.md §2.3, §2.5 Locks): Fishball's process lock (dsh-atomic-write's withFileLock, which
 * takes over a lock whose process exited) and DSH's cross-process write lease (SessionStore.lease, G0-6) keep every other
 * writer out of the old manager log. Between them the rebind blockers are re-checked, so anything that appeared since
 * the pre-check still defers. Every refusal is a deferral, never a failure. The manager is quiesced before hold().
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
 * Any rebind blocker of manager `id` defers, and so does a late answer: a participant's queue may wait on an activation
 * the quiesce holds (a card answer resolving the manager), and deferring ends the quiesce instead of deadlocking.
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

/** `lockFile` is `<home>/fishball/history/rotation`; `durable` creates its folder (I7). */
export function createFence({ lockFile, store, registry, lock = withFileLock, durable = createDurableFiles() }) {
  /**
   * Hold the fence over session `id` while `fn({events, keep})` runs on its frozen log (head ≥ minHead). `keep()` hands
   * the write lease to the caller; hold then drops the process lock only. Refusals before fn runs are deferrals.
   */
  function hold(id, minHead, fn) {
    return exclusive(async () => {
      await admit(registry, id)
      const lease = await store.lease(id).catch((error) => { throw deferred(DEFER.lease, error) })
      // §2.5 Locks: fn may keep the lease past the fence (the published source until its job ends).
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
  }
  /**
   * The process lock alone (§2.5 Locks): one writer of the history files across processes, held only for a durable
   * section (a settle, the commit, finish's last writes), never across a wait on the manager. The lock file is per pid,
   * not re-entrant: re-entry is decided by the holder's async call chain, never a shared counter, so any other caller
   * in this process waits as another process does. A lock not taken in time is a deferral (DEFER.lock).
   */
  const holder = new AsyncLocalStorage()
  async function exclusive(fn) {
    if (holder.getStore() === lockFile) return fn()
    let entered = false
    try {
      // I7: history/ is usually created here first, so its entry in fishball/ is fsynced here too.
      await durable.makeDirectory(path.dirname(lockFile))
      return await lock(lockFile, () => { entered = true; return holder.run(lockFile, fn) })
    } catch (error) {
      // Only a lock that was never taken is the lock's refusal; fn's errors pass through unchanged.
      throw entered ? error : deferred(DEFER.lock, error)
    }
  }

  return Object.freeze({ hold, exclusive })
}
