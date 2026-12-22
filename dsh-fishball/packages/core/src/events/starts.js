/**
 * Work-session starts in flight (PS1-WORKER; the owner, 2026-12-22: main is not woken for a non-Default task's worker).
 * A worker can raise its first event before the start's answer returned and the board attached it, so nobody owns it yet.
 * While a guarded start runs on a target epoch, an unowned event there waits (recipients.js `ownerOfWork`) instead of
 * being given to main for good; it is routed when the start settles. A started session whose attach was refused is
 * remembered with its task, so what it still raises while it is stopped and released goes to that task's manager.
 */
const keyOf = (...parts) => JSON.stringify(parts)

/** @param {{settled: () => void}} options `settled`: called after each start ends, to route what waited. */
export function createStarts({ settled, now = Date.now }) {
  /** Starts in flight, counted by target epoch. */
  const running = new Map()
  /** The task (`{taskId, endedAt}`) of each started session that was undone, by worker key; in memory only, as its last events come at once. */
  const undone = new Map()
  return Object.freeze({
    /** A guarded start of `taskId` begins on `target`; call the returned function once, with the session id when it was undone. */
    begin({ targetId, endpointEpoch }, taskId) {
      const epoch = keyOf(targetId, endpointEpoch)
      running.set(epoch, (running.get(epoch) ?? 0) + 1)
      return (undoneSessionId) => {
        const left = running.get(epoch) - 1
        if (left > 0) running.set(epoch, left)
        else running.delete(epoch)
        if (undoneSessionId !== undefined) undone.set(keyOf(targetId, endpointEpoch, undoneSessionId), Object.freeze({ taskId, endedAt: now() }))
        settled()
      }
    },
    inFlight: ({ targetId, endpointEpoch }) => running.has(keyOf(targetId, endpointEpoch)),
    undoneTask: ({ targetId, endpointEpoch }, sessionId) => undone.get(keyOf(targetId, endpointEpoch, sessionId)),
  })
}
