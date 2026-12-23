/**
 * Work-session starts in flight (PS1-WORKER; the owner, 2026-12-22: main is not woken for a non-Default task's worker).
 * A worker can raise its first event before the start's answer returned and the board attached it, so nobody owns it yet.
 * While a guarded start runs on a target epoch, an unowned event there waits (recipients.js `ownerOfWork`) instead of
 * being given to main for good; it is routed when the start settles. A started session whose attach was refused is
 * remembered with its task, so what it still raises while it is stopped and released goes to that task's manager. A start
 * whose answer was lost after it was sent may still have made a session: one nobody knew before it that bears the title it
 * asked for, as DSH stores titles (`titleKey`), is taken for it. Anything less certain is not: such a session stays unowned,
 * and for a while main may neither answer nor direct it (`uncertain`), since it may be a Project's worker all the same.
 *
 * Starts are stored until their answer came (starts-store.js), so a lost one outlives a restart; one that was still running
 * then is a lost one. A worker already routed is known by its ledger records (answers.js `routedTask`).
 */
import { randomUUID } from 'node:crypto'
import { STARTS } from './constants.js'

const keyOf = (...parts) => JSON.stringify(parts)
/** `title` as DSH stores it: one line, single spaces, cut to its bytes between characters. */
function titleKey(title) {
  let bytes = 0
  let kept = ''
  for (const character of String(title ?? '').replace(STARTS.title.dropped, '').replace(/\s+/gu, ' ').trim()) {
    bytes += Buffer.byteLength(character)
    if (bytes > STARTS.title.maxBytes) break
    kept += character
  }
  return kept.trimEnd()
}

const NO_STORE = Object.freeze({ all: () => [], record: async () => {}, forget: async () => {} })

/**
 * @param {object} options
 * @param {() => void} options.settled - called when what waited may be routed: a start ended, or a session's title was read.
 * @param {(targetId: string, other: string) => boolean} [options.sameDsh] - whether what is known under `other` is about the DSH
 *   `targetId` names: the same target, or one that is gone (targets/keys.js `sameDshIn`).
 * @param {(targetId: string) => number|undefined} [options.addedAt] - when that target was added to Fishball's list.
 * @param {(target: object) => Promise<Map<string, string>>} options.titles - the titles of the sessions managed there, by id.
 * @param {object} options.store - starts-store.js `openStarts`; default: none is kept over a restart.
 * @param {(error: unknown) => void} [options.warn] - a failed store write; the start itself goes on.
 */
export function createStarts({ settled, titles, sameDsh = (targetId, other) => targetId === other, addedAt = () => undefined, store = NO_STORE, warn = () => {}, now = Date.now }) {
  /** Starts in flight, counted by target epoch. */
  const running = new Map()
  /** The tasks (`{targetId, taskId, endedAt}`, newest first) of each started session that was undone or taken for a lost start, by session. */
  const known = new Map()
  const know = (targetId, sessionId, task) => { known.set(sessionId, [Object.freeze({ targetId, ...task }), ...(known.get(sessionId) ?? [])]) }
  /** Starts whose answer was lost, by target, oldest first: `{id, taskId, title, startedAt, endedAt}`; each is matched to one session. */
  const lost = new Map()
  const forget = (id) => { void store.forget(id).catch(warn) }
  // Its end is not known after a restart; the start is, so a restart gives no session a new time of doubt.
  for (const { id, targetId, ...start } of store.all().sort((a, b) => a.startedAt - b.startedAt)) {
    lost.set(targetId, [...(lost.get(targetId) ?? []), Object.freeze({ id, ...start, endedAt: start.startedAt })])
  }
  /** Drops what no session came for: past `STARTS.keptMs`, or beyond the newest `STARTS.kept`. */
  function prune() {
    const all = [...lost.values()].flat().sort((a, b) => b.startedAt - a.startedAt)
    const over = new Set(all.filter(({ startedAt }, index) => index >= STARTS.kept || now() - startedAt > STARTS.keptMs))
    if (over.size === 0) return
    for (const [targetId, starts] of lost) lost.set(targetId, starts.filter((start) => !over.has(start)))
    for (const { id } of over) forget(id)
  }
  prune()
  /** The title of a session read for `lostTask`, by target and session; null when it is not listed or could not be read. */
  const read = new Map()
  function readTitle(source, sessionId) {
    const key = keyOf(source.targetId, sessionId)
    if (read.has(key)) return
    read.set(key, undefined)
    void Promise.resolve().then(() => titles(source)).then((listed) => listed.get(sessionId) ?? null, () => null).then((title) => { read.set(key, title); settled() })
  }
  /**
   * The unmatched lost starts that may have made a session of `targetId`: its own, and those of a DSH that is gone, when this one
   * was added after them. One known all along is another DSH, whatever its sessions are called.
   */
  const openOn = (targetId) => [...lost].filter(([id]) => sameDsh(targetId, id))
    .flatMap(([id, starts]) => (id === targetId ? starts : starts.filter(({ startedAt }) => addedAt(targetId) > startedAt)))
  return Object.freeze({
    /**
     * A guarded start of `taskId` begins on `target`; call the returned function once: with `undoneSessionId` when the
     * started session was not kept, with `answerLost` when the start was sent but nothing tells whether it happened.
     */
    begin({ targetId, endpointEpoch }, taskId, title) {
      const epoch = keyOf(targetId, endpointEpoch)
      prune()
      const startedAt = now()
      const id = randomUUID()
      void store.record(id, { targetId, taskId, title: titleKey(title), startedAt }).catch(warn)
      running.set(epoch, (running.get(epoch) ?? 0) + 1)
      return ({ undoneSessionId, answerLost = false } = {}) => {
        const left = running.get(epoch) - 1
        if (left > 0) running.set(epoch, left)
        else running.delete(epoch)
        if (undoneSessionId !== undefined) know(targetId, undoneSessionId, { taskId, endedAt: now() })
        if (answerLost) lost.set(targetId, [...(lost.get(targetId) ?? []), Object.freeze({ id, taskId, title: titleKey(title), startedAt, endedAt: now() })])
        else forget(id)
        settled()
      }
    },
    inFlight: ({ targetId, endpointEpoch }) => running.has(keyOf(targetId, endpointEpoch)),
    undoneTask: ({ targetId }, sessionId) => known.get(sessionId)?.find((task) => sameDsh(targetId, task.targetId)),
    /**
     * Whether `sessionId` was made by a start whose answer was lost: `{task}` (`{taskId, endedAt}`, matched to it from now
     * on), `{waiting: true}` while its title is read, `{uncertain: taskIds}` when it may be one of theirs but nothing proves
     * it (for `STARTS.uncertainMs` after the start only), undefined when no unmatched start can have made it. `title`: the one its event carries, if any; `seenBefore(at)`: whether
     * Fishball knew that session before `at`, so that start did not make it.
     */
    lostTask(source, sessionId, title, seenBefore) {
      const open = openOn(source.targetId).filter(({ startedAt }) => !seenBefore(startedAt))
      if (open.length === 0) return undefined
      const named = title ?? read.get(keyOf(source.targetId, sessionId))
      if (named === undefined) {
        readTitle(source, sessionId)
        return { waiting: true }
      }
      const matching = named === null ? [] : open.filter((start) => start.title === titleKey(named))
      if (matching.length === 0 || matching.some(({ taskId }) => taskId !== matching[0].taskId)) {
        const recent = matching.length > 0 ? matching : open.filter(({ endedAt }) => now() - endedAt <= STARTS.uncertainMs)
        return recent.length === 0 ? undefined : { uncertain: recent.map(({ taskId }) => taskId) }
      }
      const [start] = matching
      for (const [id, starts] of lost) if (starts.includes(start)) lost.set(id, starts.filter((item) => item !== start))
      const task = Object.freeze({ taskId: start.taskId, endedAt: start.endedAt })
      know(source.targetId, sessionId, task)
      forget(start.id)
      return { task }
    },
    /** The tasks whose unmatched lost start asked for a session of that title there. */
    maybeLost: ({ targetId }, title) => openOn(targetId).filter((start) => start.title === titleKey(title)).map(({ taskId }) => taskId),
  })
}
