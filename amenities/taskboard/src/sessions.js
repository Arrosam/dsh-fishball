/**
 * The observed state of the managed sessions on Fishball's targets (contract §2 "Session state";
 * proposal "Signals required, not assumed"). Read through core's target-bound bridge only (its
 * public X12 surface), never connector internals:
 * - `running` / `idle`: whether the connector's `sessions_list` summary of a session this Fishball
 *   manages counts as running by fishball-shared's `sessionRunning`, the same source and rule as
 *   core's running-session sidebar list: its root turn runs or any direct subagent does
 *   (`runningSubagents` above 0), so a session whose root turn ended while its subagents still work
 *   holds its task in_progress and does not wake Fishball. A trusted `turn-finished` (a standstill
 *   of the whole session tree) marks it idle at once;
 * - `waiting`: the summary's `pendingInteraction` (fishball-shared `sessionWaiting`): it waits on
 *   the owner (a question, plan review or permission prompt). Waiting beats running, as DSH's
 *   warning dot beats its spinner; it holds its tasks blocked (rules.js);
 * - `unknown`: its target is not connected, its endpoint epoch is not the current one, or no
 *   successful read yet, or the last successful read of its epoch was a full page that left it out.
 *   Unknown never wakes Fishball and never moves a task (the user, 2026-11-29).
 * Only the last successful read of an epoch proves a session is there and managed (`listed`): an
 * entry a full page left out keeps its title for display but proves neither membership nor a state,
 * so an absent worker can neither attach nor count as verified idle on cached data.
 * A complete successful read of a connected target that no longer lists a session reports it gone
 * (`onGone`): released, taken back or deleted. A partial page (the connector's maximum) proves nothing.
 * Reads happen on demand (attach, a Fishball stop, a return) and on a bounded poll only while some
 * binding is active; no per-task pollers, no transcript reads.
 */
import { HOST, NAMESPACE } from './constants/host.js'
import { LOG, TEXT } from './constants/presentation.js'
import { SESSION_STATE } from './constants/statuses.js'
import { sessionKey as keyOf } from './bindings.js'
import { sessionRunning, sessionWaiting } from 'fishball-shared/session-running'

const sessionKey = (targetId, endpointEpoch, sessionId) => keyOf({ targetId, endpointEpoch, sessionId })
/** One summary's observed state: waiting beats running (module header). */
const observed = (session) => (sessionWaiting(session) ? SESSION_STATE.waiting : sessionRunning(session) ? SESSION_STATE.running : SESSION_STATE.idle)

/**
 * @param {object} deps
 * @param {() => object | undefined} deps.instance - the bound fishballInstance, or undefined.
 * @param {(targetId: string, endpointEpoch: string, ids: Set<string>) => void} deps.onGone - after a
 *   complete read of that epoch, called with the session ids it lists (the caller closes the rest).
 * @param {() => void} deps.onChange - after any observed state changed.
 * @param {{warn: Function}} deps.logger
 */
export function createSessions({ instance, onGone, onChange, logger }) {
  /**
   * key → {state, title, listed} of the last read; a missing key is unknown. `listed`: the last
   * successful read of its epoch listed it (fresh proof); false keeps it only as display history.
   */
  const seen = new Map()
  /** The epochs (`targetId|epoch`) whose last successful read was a complete list. */
  const completeEpochs = new Set()
  /** `targetId|epoch` → the read in flight (one per epoch; a trigger meanwhile asks for one more). */
  const reads = new Map()

  const targets = () => { try { return instance()?.ui?.targets?.list()?.targets ?? [] } catch { return [] } }
  const targetOf = (targetId) => targets().find((target) => target.targetId === targetId)
  const connected = (targetId, endpointEpoch) => {
    const target = targetOf(targetId)
    return target?.endpointEpoch === endpointEpoch && target.state === HOST.targetConnected
  }

  /** Store one entry; answers whether it differs from the one it replaces. */
  function put(key, next) {
    const before = seen.get(key)
    if (before?.state === next.state && before?.title === next.title && before?.listed === next.listed) return false
    seen.set(key, next)
    return true
  }
  /** The state of one entry: unknown unless the last successful read of its connected epoch listed it. */
  const stateIn = (targetId, endpointEpoch, entry) => (entry?.listed && connected(targetId, endpointEpoch) ? entry.state : SESSION_STATE.unknown)

  /**
   * Take one answer; `complete`: it listed every managed session, so an absent one is gone. A full
   * page's absent ones stay as history but are no longer listed (unverifiable, not gone).
   */
  function adopt(targetId, endpointEpoch, sessions, complete) {
    let changed = false
    const listed = new Set()
    for (const session of sessions) {
      if (typeof session?.sessionId !== 'string') continue
      listed.add(session.sessionId)
      const next = { state: observed(session), title: typeof session.title === 'string' ? session.title : '', listed: true }
      changed = put(sessionKey(targetId, endpointEpoch, session.sessionId), next) || changed
    }
    for (const [key, before] of [...seen]) {
      const [target, epoch, sessionId] = JSON.parse(key)
      if (target !== targetId || epoch !== endpointEpoch || listed.has(sessionId)) continue
      if (complete) { seen.delete(key); changed = true } else changed = put(key, { ...before, listed: false }) || changed
    }
    return { changed, listed }
  }

  /** One complete read of one target epoch; resolves whether it succeeded. */
  async function readOnce(targetId, endpointEpoch) {
    const bound = instance()
    if (!bound || !connected(targetId, endpointEpoch)) return false
    let answer
    try {
      answer = await bound.bridge(NAMESPACE, [HOST.sessionsList], { targetId, endpointEpoch })
        .call(HOST.sessionsList, { [HOST.listLimitArgument]: HOST.listLimit })
    } catch (error) { logger.warn(LOG.inventoryFailed, targetId, error?.code ?? error?.name); return false }
    if (answer?.ok !== true || !Array.isArray(answer.sessions) || !connected(targetId, endpointEpoch)) return false
    // A full page may have left sessions out: never treat their absence as a release.
    const complete = answer.sessions.length < HOST.listLimit
    if (complete) completeEpochs.add(TEXT.epochKey(targetId, endpointEpoch))
    else completeEpochs.delete(TEXT.epochKey(targetId, endpointEpoch))
    const { changed, listed } = adopt(targetId, endpointEpoch, answer.sessions, complete)
    if (complete) onGone(targetId, endpointEpoch, listed)
    if (changed) onChange()
    return true
  }

  /** Read one target epoch now, coalescing with a read in flight (the last read is never older than the last trigger). */
  function refresh(targetId, endpointEpoch) {
    const id = TEXT.epochKey(targetId, endpointEpoch)
    const running = reads.get(id)
    if (running) { running.again = true; return running.done }
    const entry = { again: true }
    entry.done = (async () => {
      let ok = false
      try { while (entry.again) { entry.again = false; ok = await readOnce(targetId, endpointEpoch) } } finally { reads.delete(id) }
      return ok
    })()
    reads.set(id, entry)
    return entry.done
  }

  return Object.freeze({
    targets,
    targetOf,
    /** The observed state of one session: running, waiting, idle or unknown. */
    stateOf: (targetId, endpointEpoch, sessionId) => stateIn(targetId, endpointEpoch, seen.get(sessionKey(targetId, endpointEpoch, sessionId))),
    complete: (targetId, endpointEpoch) => completeEpochs.has(TEXT.epochKey(targetId, endpointEpoch)),
    /** Fresh proof of membership: its title when the last successful read of that epoch listed it, else undefined. */
    memberTitle(targetId, endpointEpoch, sessionId) {
      const entry = seen.get(sessionKey(targetId, endpointEpoch, sessionId))
      return entry?.listed ? entry.title : undefined
    },
    /** Every session a read listed (`{targetId, endpointEpoch, sessionId, title, state}`); one the last read left out shows unknown. */
    listed() {
      return [...seen.entries()].map(([key, value]) => {
        const [targetId, endpointEpoch, sessionId] = JSON.parse(key)
        return { targetId, endpointEpoch, sessionId, title: value.title, state: stateIn(targetId, endpointEpoch, value) }
      })
    },
    refresh,
    /** Read every given epoch (the targets of the active bindings); resolves when all settled. */
    refreshAll: (epochs) => Promise.all(epochs.map(({ targetId, endpointEpoch }) => refresh(targetId, endpointEpoch))),
    /**
     * A trusted standstill of the session's whole tree: idle until the next read says otherwise. It
     * says nothing about membership, so an entry the last read did not list stays unknown.
     */
    stopped(targetId, endpointEpoch, sessionId) {
      const key = sessionKey(targetId, endpointEpoch, sessionId)
      const before = seen.get(key)
      if (put(key, { state: SESSION_STATE.idle, title: before?.title ?? '', listed: before?.listed ?? false })) onChange()
    },
  })
}
