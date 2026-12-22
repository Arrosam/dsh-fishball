/**
 * Work-session starts in flight (PS1-WORKER; the owner, 2026-12-22: main is not woken for a non-Default task's worker).
 * A worker can raise its first event before the start's answer returned and the board attached it, so nobody owns it yet.
 * While a guarded start runs on a target epoch, an unowned event there waits (recipients.js `ownerOfWork`) instead of
 * being given to main for good; it is routed when the start settles. A started session whose attach was refused is
 * remembered with its task, so what it still raises while it is stopped and released goes to that task's manager. A start
 * whose answer was lost after it was sent may still have made a session: one nobody knew before it that bears exactly the
 * title it asked for is taken for it. Anything less certain is not: such a session stays unowned, and main may neither
 * answer nor direct it (`uncertain`), since it may be a Project's worker all the same.
 *
 * In memory only. After a restart a worker already routed is known by its ledger records (answers.js `routedTask`).
 */
const keyOf = (...parts) => JSON.stringify(parts)

/**
 * @param {object} options
 * @param {() => void} options.settled - called when what waited may be routed: a start ended, or a session's title was read.
 * @param {(target: object) => Promise<Map<string, string>>} options.titles - the titles of the sessions managed there, by id.
 */
export function createStarts({ settled, titles, now = Date.now }) {
  /** Starts in flight, counted by target epoch. */
  const running = new Map()
  /** The task (`{taskId, endedAt}`) of each started session that was undone or taken for a lost start, by target and session. */
  const known = new Map()
  /** Starts whose answer was lost, by target, oldest first: `{taskId, title, startedAt, endedAt}`; each is matched to one session. */
  const lost = new Map()
  /** The title of a session read for `lostTask`, by target and session; null when it is not listed or could not be read. */
  const read = new Map()
  function readTitle(source, sessionId) {
    const key = keyOf(source.targetId, sessionId)
    if (read.has(key)) return
    read.set(key, undefined)
    void Promise.resolve().then(() => titles(source)).then((listed) => listed.get(sessionId) ?? null, () => null).then((title) => { read.set(key, title); settled() })
  }
  return Object.freeze({
    /**
     * A guarded start of `taskId` begins on `target`; call the returned function once: with `undoneSessionId` when the
     * started session was not kept, with `answerLost` when the start was sent but nothing tells whether it happened.
     */
    begin({ targetId, endpointEpoch }, taskId, title) {
      const epoch = keyOf(targetId, endpointEpoch)
      const startedAt = now()
      running.set(epoch, (running.get(epoch) ?? 0) + 1)
      return ({ undoneSessionId, answerLost = false } = {}) => {
        const left = running.get(epoch) - 1
        if (left > 0) running.set(epoch, left)
        else running.delete(epoch)
        if (undoneSessionId !== undefined) known.set(keyOf(targetId, undoneSessionId), Object.freeze({ taskId, endedAt: now() }))
        if (answerLost) lost.set(targetId, [...(lost.get(targetId) ?? []), Object.freeze({ taskId, title, startedAt, endedAt: now() })])
        settled()
      }
    },
    inFlight: ({ targetId, endpointEpoch }) => running.has(keyOf(targetId, endpointEpoch)),
    undoneTask: ({ targetId }, sessionId) => known.get(keyOf(targetId, sessionId)),
    /**
     * Whether `sessionId` was made by a start whose answer was lost: `{task}` (`{taskId, endedAt}`, matched to it from now
     * on), `{waiting: true}` while its title is read, `{uncertain: true}` when it may be but nothing proves it, undefined
     * when no unmatched start can have made it. `title`: the one its event carries, if any; `seenBefore(at)`: whether
     * Fishball knew that session before `at`, so that start did not make it.
     */
    lostTask(source, sessionId, title, seenBefore) {
      const open = (lost.get(source.targetId) ?? []).filter(({ startedAt }) => !seenBefore(startedAt))
      if (open.length === 0) return undefined
      const named = title ?? read.get(keyOf(source.targetId, sessionId))
      if (named === undefined) {
        readTitle(source, sessionId)
        return { waiting: true }
      }
      const matching = open.filter((start) => start.title === named)
      if (matching.length === 0 || matching.some(({ taskId }) => taskId !== matching[0].taskId)) return { uncertain: true }
      const [start] = matching
      lost.set(source.targetId, lost.get(source.targetId).filter((item) => item !== start))
      const task = Object.freeze({ taskId: start.taskId, endedAt: start.endedAt })
      known.set(keyOf(source.targetId, sessionId), task)
      return { task }
    },
    /** Whether a session there with that title may be the one an unmatched lost start made. */
    maybeLost: ({ targetId }, title) => (lost.get(targetId) ?? []).some((start) => start.title === title),
  })
}
