/**
 * The observed state of the managed sessions on Fishball's targets (contract §2 "Session state"), read
 * through core's target-bound bridge only (`sessions_list`), never connector internals:
 * - `running` / `idle`: fishball-shared's `sessionRunning` (core's sidebar rule: the root turn or a
 *   direct subagent runs); a trusted `turn-finished` marks it idle at once;
 * - `waiting`: it waits on the owner (`sessionWaiting`); waiting beats running;
 * - `unknown`: target not connected, epoch replaced, no successful read yet, or left out by a full
 *   page. Unknown never wakes Fishball and never moves a task (the user, 2026-11-29).
 * Only the last successful read of an epoch proves membership (`listed`): a cached entry never lets an
 * absent worker attach or count as verified idle. A complete read that no longer lists a session
 * reports it gone (`onGone`); a full page (the connector's maximum) proves nothing.
 */
import { HOST, NAMESPACE } from './constants/host.js'
import { LOG, TEXT } from './constants/presentation.js'
import { SESSION_STATE } from './constants/statuses.js'
import { sessionKey as keyOf } from './tasks.js'
import { sessionRunning, sessionWaiting } from 'fishball-shared/session-running'

const sessionKey = (targetId, endpointEpoch, sessionId) => keyOf({ targetId, endpointEpoch, sessionId })
/** One summary's observed state: waiting beats running. */
const observed = (session) => (sessionWaiting(session) ? SESSION_STATE.waiting : sessionRunning(session) ? SESSION_STATE.running : SESSION_STATE.idle)

/**
 * @param deps.instance() - the bound core; deps.onChange() - after any observed state changed;
 *   deps.onGone(targetId, endpointEpoch, listedIds) - after a complete read (the caller closes the rest).
 */
export function createSessions({ instance, onGone, onChange, logger }) {
  /** key → {state, title, listed} of the last read (a missing key is unknown; unlisted entries are display history). */
  const seen = new Map()
  /** The epochs (`targetId|epoch`) whose last successful read was a complete list. */
  const completeEpochs = new Set()
  /** `targetId|epoch` → the read in flight (a trigger meanwhile asks for one more). */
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

  /** Take one answer; `complete`: an absent session is gone, else it stays unlisted history. */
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
    const complete = answer.sessions.length < HOST.listLimit
    if (complete) completeEpochs.add(TEXT.epochKey(targetId, endpointEpoch))
    else completeEpochs.delete(TEXT.epochKey(targetId, endpointEpoch))
    const { changed, listed } = adopt(targetId, endpointEpoch, answer.sessions, complete)
    if (complete) onGone(targetId, endpointEpoch, listed)
    if (changed) onChange()
    return true
  }

  /** Read one target epoch now, coalescing with a read in flight (never older than the last trigger). */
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
    stateOf: (targetId, endpointEpoch, sessionId) => stateIn(targetId, endpointEpoch, seen.get(sessionKey(targetId, endpointEpoch, sessionId))),
    complete: (targetId, endpointEpoch) => completeEpochs.has(TEXT.epochKey(targetId, endpointEpoch)),
    /** Fresh proof of membership: its title when the last read of that epoch listed it. */
    memberTitle(targetId, endpointEpoch, sessionId) {
      const entry = seen.get(sessionKey(targetId, endpointEpoch, sessionId))
      return entry?.listed ? entry.title : undefined
    },
    /** Every session a read listed; one the last read left out shows unknown. */
    listed() {
      return [...seen.entries()].map(([key, value]) => {
        const [targetId, endpointEpoch, sessionId] = JSON.parse(key)
        return { targetId, endpointEpoch, sessionId, title: value.title, state: stateIn(targetId, endpointEpoch, value) }
      })
    },
    refresh,
    refreshAll: (epochs) => Promise.all(epochs.map(({ targetId, endpointEpoch }) => refresh(targetId, endpointEpoch))),
    /** A trusted standstill of the session tree: idle until the next read; it proves no membership. */
    stopped(targetId, endpointEpoch, sessionId) {
      const key = sessionKey(targetId, endpointEpoch, sessionId)
      const before = seen.get(key)
      if (put(key, { state: SESSION_STATE.idle, title: before?.title ?? '', listed: before?.listed ?? false })) onChange()
    },
  })
}
