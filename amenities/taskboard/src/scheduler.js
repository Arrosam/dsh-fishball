/**
 * Reserve one merged wake per settled coordinator stop. The reservation, Todo version watermarks,
 * and legacy routine debits commit together. Retry the immutable batch with the same dedupe key.
 */
import { ACTIVITY, CLOSED_STATUSES, LOG, SCHEDULE, NAMESPACE, STATUS } from './constants.js'
import { resolveBlocks } from './blocks.js'
import { isEligible, wakeEntry, wakeNotice, expiryNotice } from './wake.js'
import { dailyUsage, issuedThisEpisode, recordWake, routineOpensAt } from './routine.js'
import { expireRoutines, forceHostStatuses, sessionsOf, withActivity, withoutEpisode } from './tasks.js'

const noticeKey = (noticeId) => SCHEDULE.notifyKeyPrefix + noticeId
const NOTICE = SCHEDULE.notice
const batchSeparator = '\n\n'
const ownsWake = (item, task) => item.owner && item.taskIds?.includes(task.id)
  && (item.closed ? task.status === STATUS.done : !CLOSED_STATUSES.includes(task.status))

export function plan(doc, { now, stopKey, deliverable, stateOf, timeZone, newId, held = new Set() }) {
  // Expiry wins a tie with a work wake. Owner actions hold their tasks out of host reconciliation.
  const blocks = resolveBlocks(forceHostStatuses(doc, stateOf, { at: now, held }).doc, { now, held })
  const expired = expireRoutines(blocks.doc, stateOf, { now, held })
  const expiries = expired.notices
  let next = expired.doc
  let nextAt = blocks.nextAt
  const wakes = { ...next.wakes }
  const canReserve = deliverable && stopKey != null && next.stops !== stopKey && !next.outbox.some((item) => item.cycle)
  const pending = next.outbox.filter((item) => item.wake && !item.cycle)
  const actionable = pending.filter((item) => !item.taskIds?.length || next.tasks.some((task) =>
    !held.has(task.id) && ownsWake(item, task)))
  const entries = []
  const members = new Set(actionable.flatMap((item) => item.taskIds ?? []))
  for (const task of next.tasks) {
    if (held.has(task.id)) continue
    const before = wakes[task.id] ?? { issued: [] }
    const sessions = sessionsOf(next, task.id, stateOf)
    if (task.status === STATUS.todo && !task.hold && before.todoVersion !== task.version) {
      if (canReserve) {
        // Send-back and unblock already explain this exact version; never add a second Todo entry.
        if (!actionable.some((item) => ownsWake(item, task) && (item.taskVersion ?? task.version) === task.version)) {
          entries.push(wakeEntry({ task, sessions }))
        }
        members.add(task.id)
        wakes[task.id] = { ...before, todoVersion: task.version }
      }
      continue
    }
    const routine = next.routines[task.id]
    if (!isEligible({ task, sessions, routine, now })) {
      if (before.eligibleSince !== undefined) wakes[task.id] = withoutEpisode(before)
      continue
    }
    const wake = before.eligibleSince === undefined ? { ...before, eligibleSince: now } : before
    wakes[task.id] = wake
    const opens = routine ? routineOpensAt(routine, wake, now, timeZone).at : undefined
    if (opens !== undefined && now < opens) nextAt = Math.min(nextAt ?? opens, opens)
    if (!canReserve || members.has(task.id) || !(routine ? now >= opens : !issuedThisEpisode(wake))) continue
    const issued = recordWake(wake.issued, now)
    wakes[task.id] = { ...wake, issued }
    entries.push(wakeEntry({ task, sessions, usage: dailyUsage(routine, issued, now, timeZone) }))
    members.add(task.id)
  }
  for (const routine of Object.values(next.routines)) {
    if (routine.expiresAt !== null && routine.expiresAt > now) nextAt = Math.min(nextAt ?? routine.expiresAt, routine.expiresAt)
  }
  let outbox = next.outbox
  if (expiries.length > 0) outbox = [...outbox, { noticeId: newId(NOTICE.expiry), taskIds: [], text: expiryNotice(expiries), wake: false }]
  if (canReserve) {
    const texts = [...(entries.length ? [wakeNotice(entries)] : []), ...actionable.map(({ text }) => text)]
    // A temporarily held task's notice must survive; one already closed/gone cannot become actionable again.
    outbox = outbox.filter((item) => !pending.includes(item) || (
      !actionable.includes(item) && next.tasks.some((task) => held.has(task.id) && ownsWake(item, task))))
    if (texts.length > 0) {
      const noticeId = newId(NOTICE.wake)
      for (const taskId of members) next = withActivity(next, taskId, ACTIVITY.wake, noticeId, now)
      outbox = [...outbox, { noticeId, taskIds: [...members], text: texts.join(batchSeparator), cycle: stopKey, wake: true }]
      next = { ...next, stops: stopKey }
    }
  }
  return { doc: { ...next, wakes, outbox, heldStop: stopKey ?? null }, expiries, nextAt }
}

/**
 * @param deps.store - the board store; deps.stateOf(binding) - observed session state;
 * @param deps.deliverable(doc) - Fishball idle, not paused (doc.paused), no open card, core bound;
 * @param deps.notify(input) - core's manager.notify; deps.timeZone() - the owner's zone;
 * @param deps.now, deps.newId, deps.logger.
 */
export function createScheduler({ store, stateOf, deliverable, notify, timeZone, now, newId, logger }) {
  let timer
  let tail = Promise.resolve()
  /** taskId → how many owner actions hold it out of waking now (`hold`). */
  const holds = new Map()
  let disposed = false

  const arm = (nextAt) => {
    if (timer !== undefined) clearTimeout(timer)
    timer = undefined
    if (disposed || nextAt === undefined) return
    timer = setTimeout(() => { timer = undefined; void evaluate() }, Math.min(Math.max(nextAt - now(), 0), SCHEDULE.maxTimerMs))
    // As core's reminder timer: a pending wake never keeps a stopping process alive.
    timer.unref?.()
  }

  const retire = (noticeId) => store.change((doc) => ({ doc: { ...doc, outbox: doc.outbox.filter((entry) => entry.noticeId !== noticeId) } }))

  /**
   * Send what the outbox holds; an accepted item leaves it. A wake waits until Fishball may be told
   * (a held report, `wake: false`, is admitted by core at Fishball's next turn and may go now). One
   * failed item does not hold back the others; it stays reserved and is retried under the same
   * dedupe key, which core deduplicates, so the debit is kept and never charged twice.
   */
  async function flush() {
    for (const item of store.read().outbox) {
      if (item.wake && (!item.cycle || !deliverable(store.read()))) continue
      try {
        await notify({ pluginId: NAMESPACE, dedupeKey: noticeKey(item.noticeId), text: item.text, wake: item.wake })
      } catch (error) {
        logger.warn(LOG.notifyFailed, error?.code ?? error?.name)
        // Kept reserved (no second debit); the view shows its tasks' delivery as unconfirmed.
        if (!item.unconfirmed) await store.change((doc) => ({ doc: { ...doc, outbox: doc.outbox.map((entry) => entry.noticeId === item.noticeId ? { ...entry, unconfirmed: true } : entry) } }))
        continue
      }
      await retire(item.noticeId)
    }
  }

  let currentCycle
  /** Retain the last settled stop for later timers and owner writes while the coordinator is idle. */
  function evaluate(stopKey) {
    const run = tail.then(async () => {
      if (disposed || !store.canWrite()) return
      if (stopKey !== undefined) currentCycle = stopKey
      const { result } = await store.change((doc) => {
        const planned = plan(doc, { now: now(), stopKey: currentCycle, deliverable: deliverable(doc), stateOf, timeZone: timeZone(doc), newId, held: new Set(holds.keys()) })
        return { doc: planned.doc, nextAt: planned.nextAt }
      })
      arm(result.nextAt)
      await flush()
    })
    tail = run.catch((error) => logger.warn(LOG.notifyFailed, error?.code ?? error?.message))
    return tail
  }

  return Object.freeze({
    evaluate,
    /**
     * Keep `taskId` from waking Fishball, and from any host-forced status or expiry, until the
     * returned release is called (a close, service.js closeTask: its stops end a wait or a run, which
     * would otherwise move the task or wake Fishball for the task being closed). A reserved wake of it
     * is not sent meanwhile either.
     */
    hold(taskId) {
      holds.set(taskId, (holds.get(taskId) ?? 0) + 1)
      let released = false
      return () => {
        if (released) return
        released = true
        const left = holds.get(taskId) - 1
        if (left > 0) holds.set(taskId, left)
        else holds.delete(taskId)
      }
    },
    flush: () => evaluate(),
    dispose() { disposed = true; arm(undefined) },
  })
}
