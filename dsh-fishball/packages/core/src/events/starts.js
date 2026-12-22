/**
 * Work-session starts in flight (PS1-WORKER; the owner, 2026-12-22: main is not woken for a non-Default task's worker).
 * A worker can raise its first event before the start's answer returned and the board attached it, so nobody owns it yet.
 * While a guarded start runs on a target epoch, an unowned event there waits (recipients.js `ownerOfWork`) instead of
 * being given to main for good; it is routed when the start settles. A started session whose attach was refused is
 * remembered with its task, so what it still raises while it is stopped and released goes to that task's manager. A start
 * whose answer was lost after it was sent may still have made a session: a session nobody knew before it is taken for it.
 *
 * In memory only. After a restart a worker already routed is known by its ledger records (answers.js `routedTask`).
 */
const keyOf = (...parts) => JSON.stringify(parts)

/** @param {{settled: () => void, now?: () => number}} options `settled`: called after each start ends, to route what waited. */
export function createStarts({ settled, now = Date.now }) {
  /** Starts in flight, counted by target epoch. */
  const running = new Map()
  /** The task (`{taskId, endedAt}`) of each started session that was undone or taken for a lost start, by target and session. */
  const known = new Map()
  /** Starts whose answer was lost, by target, oldest first: `{taskId, startedAt, endedAt}`; each is matched to one session. */
  const lost = new Map()
  return Object.freeze({
    /**
     * A guarded start of `taskId` begins on `target`; call the returned function once: with `undoneSessionId` when the
     * started session was not kept, with `answerLost` when the start was sent but nothing tells whether it happened.
     */
    begin({ targetId, endpointEpoch }, taskId) {
      const epoch = keyOf(targetId, endpointEpoch)
      const startedAt = now()
      running.set(epoch, (running.get(epoch) ?? 0) + 1)
      return ({ undoneSessionId, answerLost = false } = {}) => {
        const left = running.get(epoch) - 1
        if (left > 0) running.set(epoch, left)
        else running.delete(epoch)
        if (undoneSessionId !== undefined) known.set(keyOf(targetId, undoneSessionId), Object.freeze({ taskId, endedAt: now() }))
        if (answerLost) lost.set(targetId, [...(lost.get(targetId) ?? []), Object.freeze({ taskId, startedAt, endedAt: now() })])
        settled()
      }
    },
    inFlight: ({ targetId, endpointEpoch }) => running.has(keyOf(targetId, endpointEpoch)),
    undoneTask: ({ targetId }, sessionId) => known.get(keyOf(targetId, sessionId)),
    /**
     * The task of the newest unmatched lost start that may have made `sessionId`, now matched to it; undefined when there
     * is none. `seenBefore(at)`: whether Fishball knew that session before `at`, so that start did not make it.
     */
    lostTask({ targetId }, sessionId, seenBefore) {
      const open = lost.get(targetId) ?? []
      const start = open.findLast(({ startedAt }) => !seenBefore(startedAt))
      if (start === undefined) return undefined
      lost.set(targetId, open.filter((item) => item !== start))
      const task = Object.freeze({ taskId: start.taskId, endedAt: start.endedAt })
      known.set(keyOf(targetId, sessionId), task)
      return task
    },
  })
}
