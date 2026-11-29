/**
 * The wake scheduler (contract §5–§6; proposal "When a task wakes Fishball", "Routines keep time",
 * "One opportunity, one notification"). One evaluation at a time; each runs under the store's
 * writer, so the check, the debit (issued instant) and the reserved notice commit together:
 *
 * 1. the host-derived statuses: waiting attached sessions force blocked, a wait's end returns
 *    in_progress, running attached sessions force in_progress (rule 1); first, so a task whose wait
 *    just ended is in_progress when its expired routine blocks it;
 * 2. expire routines (one expiry notice per task and period, not a wake);
 * 3. per task: an eligible task without a routine wakes when it first became eligible in this
 *    episode (an edge) and again at every distinct ordinary Fishball stop; with a routine it wakes
 *    when its gates open (an edge uses gateOpensAt, a continued episode repeatOpensAt), and a timer
 *    is armed for the earliest future opening;
 * 4. one notice for all tasks due (one entry and one debit per task), delivered only while Fishball
 *    is idle, not paused by the owner's Stop and not waiting on an open question card.
 * A reserved notice is kept in the outbox until core accepted it; a retry reuses its dedupe key,
 * which core's notify deduplicates, so a restart never sends a second copy or debits twice.
 */
import { ACTIVITY, CLOSED_STATUSES, LIMITS, LOG, SCHEDULE, NAMESPACE } from './constants.js'
import { isEligible, wakeEntry, wakeNotice, expiryNotice } from './wake.js'
import { routineOpensAt, usedOn } from './routine.js'
import { expireRoutines, forceHostStatuses, sessionsOf, withActivity } from './tasks.js'

const noticeKey = (noticeId) => SCHEDULE.notifyKeyPrefix + noticeId
const NOTICE = SCHEDULE.notice

/**
 * Plan one evaluation over the document (pure). `stopKey`: the Fishball stop being evaluated, or
 * undefined for an edge or timer. `deliverable`: whether a notice may be issued now.
 * @returns {{doc, wakeText?: string, expiries: {task, from}[], nextAt?: number}}
 */
export function plan(doc, { now, stopKey: given, deliverable, stateOf, timeZone, newId, held = new Set() }) {
  // A stop that arrived while delivery was held (an open card, a busy Fishball) still counts once
  // delivery is possible again: it is kept as `heldStop` and used by the next deliverable evaluation.
  const stopKey = given ?? (deliverable ? doc.heldStop ?? undefined : undefined)
  // Expiry before any wake: it wins a tie with a wake at the same instant (proposal "Expiry wins ties").
  // `held` tasks are being closed (service.js closeTask): their sessions' stops must not move them meanwhile.
  const expired = expireRoutines(forceHostStatuses(doc, stateOf, { at: now, held }).doc, stateOf, { now, held })
  const expiries = expired.notices
  let next = expired.doc
  const entries = []
  const members = []
  let nextAt
  const wakes = { ...next.wakes }
  // A task with an unresolved reserved wake gets no second one: the first is delivered (or
  // reconciled) before another is debited (proposal "a pending reservation blocks all competing attempts").
  // `held`: tasks being closed (createScheduler `hold`): while their sessions are stopped and
  // released, losing those sessions is no edge that wakes Fishball for them.
  const reserved = new Set([...next.outbox.flatMap((item) => item.taskIds ?? []), ...held])
  for (const task of next.tasks) {
    const sessions = sessionsOf(next, task.id, stateOf)
    const routine = next.routines[task.id]
    const before = wakes[task.id] ?? { issued: [] }
    if (!isEligible({ task, sessions, routine, now })) {
      if (before.eligibleSince !== undefined) { const { eligibleSince: _gone, ...rest } = before; wakes[task.id] = rest }
      continue
    }
    const wake = before.eligibleSince === undefined ? { ...before, eligibleSince: now } : before
    let due
    if (reserved.has(task.id)) { wakes[task.id] = wake; continue }
    if (routine === undefined) {
      const issuedSince = wake.issued.some((at) => at >= wake.eligibleSince)
      due = !issuedSince || (stopKey !== undefined && wake.stopKey !== stopKey)
    } else {
      const opens = routineOpensAt(routine, wake, now, timeZone).at
      due = now >= opens
      // Only a future opening arms the timer: one already open waits for Fishball's next idle edge,
      // which evaluates again, so a busy Fishball never spins the timer.
      if (!due) nextAt = Math.min(nextAt ?? opens, opens)
    }
    if (!due || !deliverable) { wakes[task.id] = wake; continue }
    const issued = [...wake.issued, now].slice(-LIMITS.issued)
    wakes[task.id] = { ...wake, issued, ...(stopKey === undefined ? {} : { stopKey }) }
    const usage = routine?.maxWakesPerDay ? { used: usedOn(issued, now, timeZone), limit: routine.maxWakesPerDay } : undefined
    entries.push(wakeEntry({ task, sessions, usage }))
    members.push(task.id)
  }
  const wakeId = entries.length > 0 ? newId(NOTICE.wake) : undefined
  for (const taskId of members) next = withActivity(next, taskId, ACTIVITY.wake, wakeId, now)
  for (const routine of Object.values(next.routines)) {
    if (routine.expiresAt !== null && routine.expiresAt > now) nextAt = Math.min(nextAt ?? routine.expiresAt, routine.expiresAt)
  }
  const heldStop = deliverable ? null : given ?? doc.heldStop ?? null
  next = { ...next, wakes, heldStop, ...(stopKey === undefined ? {} : { stops: stopKey }) }
  const outbox = [
    ...next.outbox,
    ...(expiries.length > 0 ? [{ noticeId: newId(NOTICE.expiry), taskIds: [], text: expiryNotice(expiries), wake: true }] : []),
    ...(entries.length > 0 ? [{ noticeId: wakeId, taskIds: members, text: wakeNotice(entries), wake: true }] : []),
  ]
  return { doc: outbox.length === next.outbox.length ? next : { ...next, outbox }, expiries, nextAt }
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
  const stillEligible = (doc, taskId) => {
    const task = doc.tasks.find((item) => item.id === taskId)
    return task !== undefined && !holds.has(taskId) && isEligible({ task, sessions: sessionsOf(doc, taskId, stateOf), routine: doc.routines[taskId], now: now() })
  }
  /** taskId → how many owner actions hold it out of waking now (`hold`). */
  const holds = new Map()
  // The owner's Reopen wake carries their instruction: an expired routine or a running session does
  // not retire it, only the task being closed again (or gone) before it was delivered.
  const stillOpen = (doc, taskId) => doc.tasks.some((item) => item.id === taskId && !CLOSED_STATUSES.includes(item.status))
  let disposed = false

  const arm = (nextAt) => {
    if (timer !== undefined) clearTimeout(timer)
    timer = undefined
    if (disposed || nextAt === undefined) return
    timer = setTimeout(() => { timer = undefined; void evaluate() }, Math.min(Math.max(nextAt - now(), 0), SCHEDULE.maxTimerMs))
    // As core's reminder timer: a pending wake never keeps a stopping process alive.
    timer.unref?.()
  }

  /**
   * Send what the outbox holds; an accepted item leaves it. A wake waits until Fishball may be told
   * (a held report, `wake: false`, is admitted by core at Fishball's next turn and may go now). One
   * failed item does not hold back the others; it stays reserved and is retried under the same
   * dedupe key, which core deduplicates, so the debit is kept and never charged twice.
   */
  async function flush() {
    const open = deliverable(store.read())
    for (const item of store.read().outbox) {
      if (item.wake && !open) continue
      // A wake whose tasks were all handled meanwhile (done, attached session running, …) is
      // obsolete: retired unsent, its debit kept (proposal: "if Fishball handles the task first,
      // suppress the obsolete entry"; "stale means retire it, not a second debit").
      if (item.taskIds?.length > 0 && !item.taskIds.some((taskId) => (item.owner ? stillOpen : stillEligible)(store.read(), taskId))) {
        await store.change((doc) => ({ doc: { ...doc, outbox: doc.outbox.filter((entry) => entry.noticeId !== item.noticeId) } }))
        continue
      }
      try {
        await notify({ pluginId: NAMESPACE, dedupeKey: noticeKey(item.noticeId), text: item.text, wake: item.wake })
      } catch (error) {
        logger.warn(LOG.notifyFailed, error?.code ?? error?.name)
        // Kept reserved (no second debit); the view shows its tasks' delivery as unconfirmed.
        if (!item.unconfirmed) await store.change((doc) => ({ doc: { ...doc, outbox: doc.outbox.map((entry) => entry.noticeId === item.noticeId ? { ...entry, unconfirmed: true } : entry) } }))
        continue
      }
      await store.change((doc) => ({ doc: { ...doc, outbox: doc.outbox.filter((entry) => entry.noticeId !== item.noticeId) } }))
    }
  }

  /** One evaluation (serialized); `stopKey` names an ordinary Fishball stop. */
  function evaluate(stopKey) {
    const run = tail.then(async () => {
      if (disposed || !store.canWrite()) return
      const { result } = await store.change((doc) => {
        const planned = plan(doc, { now: now(), stopKey, deliverable: deliverable(doc), stateOf, timeZone: timeZone(doc), newId, held: new Set(holds.keys()) })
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
    flush: () => { tail = tail.then(flush).catch(() => {}); return tail },
    dispose() { disposed = true; arm(undefined) },
  })
}
