/**
 * The checks of the board's watches that run now (prompt-watch.js decides which and when): each is one call of core's
 * `taskSessions.runCheck`, a Session of its own. A check nobody wants any more is cancelled (`sweep`).
 */
import { ID } from './constants/persistence.js'
import { CHECK_STATUS } from './constants/prompt-watch.js'
import { CODE } from './constants/transitions.js'
import { checkEnded, checkWanted } from './prompt-watch.js'

/**
 * @param {{store: object, runCheck?: (request: {taskId: string, text: string, signal: AbortSignal}) => Promise<object>, now: () => number, newId: (prefix: string) => string,
 *   ended: () => void, warn: (error: unknown) => void}} options - `runCheck`: undefined on a core without it, and every check then
 *   fails; `ended`: told after each check, whose place is free then.
 */
export function createCheckRunner({ store, runCheck, now, newId, ended, warn }) {
  /** The checks whose Session is not closed yet, by id; undefined for one that is issued and starts once its write landed. */
  const live = new Map()
  const outcomeOf = async (request) => {
    if (typeof runCheck !== 'function') return { status: CHECK_STATUS.failed, code: CODE.unavailable }
    try { return await runCheck(request) } catch (error) { return { status: CHECK_STATUS.failed, ...(typeof error?.code === 'string' ? { code: error.code } : {}) } }
  }
  async function run(check) {
    const cancel = new AbortController()
    live.set(check.id, { check, cancel })
    const outcome = await outcomeOf({ taskId: check.taskId, text: check.text, signal: cancel.signal })
    try {
      await store.change((doc) => {
        const next = checkEnded(doc, check, cancel.signal.aborted ? { status: CHECK_STATUS.cancelled } : outcome, now())
        return next === doc ? {} : { doc: next }
      })
    } catch (error) { warn(error) }
    // Only now: until its answer is written, a round that is planned meanwhile would take the check for one that is over.
    live.delete(check.id)
    ended()
  }
  return Object.freeze({
    issue() { const id = newId(ID.watchCheck); live.set(id, undefined); return id },
    /** Takes back an issued id whose write did not land. */
    release: (id) => live.delete(id),
    start(checks) { for (const check of checks) void run(check) },
    /** Cancels what `doc` no longer wants. */
    sweep(doc) { for (const run of live.values()) if (run && !checkWanted(doc, run.check)) run.cancel.abort() },
    live: () => new Set(live.keys()),
    dispose() { for (const run of live.values()) run?.cancel.abort() },
  })
}
