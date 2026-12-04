/** Reserve one merged wake per settled coordinator stop; retry it under the same dedupe key. */
import { ACTIVITY, CLOSED_STATUSES, LOG, SCHEDULE, NAMESPACE, STATUS } from './constants.js'
import { HOOK, resolveBlocks } from './blocks.js'
import { POLL, completePoll, nextPoll, reservePoll, resolveWatches, watchNoticeCurrent } from './watches.js'
import { canRemind, isEligible, isUnlocked, WAKE_TEXT, wakeEntry, wakeNotice } from './wake.js'
import { forceHostStatuses, sessionsOf, withActivity } from './tasks.js'
import { claimOf } from './projects.js'

const noticeKey = (noticeId) => SCHEDULE.notifyKeyPrefix + noticeId
const batchSeparator = '\n\n'
const ownsWake = (item, task) => item.taskIds?.includes(task.id) && watchNoticeCurrent(item, task)
  && (item.closed ? task.status === STATUS.done : !CLOSED_STATUSES.includes(task.status))

function dependencyChange(task, byId, prior) {
  const block = task.block
  if (task.status !== STATUS.blocked || block?.hook.kind !== HOOK.dependency || block.unlockedAt != null) return undefined
  const status = byId.get(block.hook.taskId)?.status ?? null
  const changed = prior?.id === block.id && prior.status !== status
  // Capture the baseline even while no delivery is possible. Keep a change pending until reserved.
  return { id: block.id, status, pending: changed || (prior?.id === block.id && prior.pending === true) }
}

/**
 * What makes an in_progress task's idle episode new for a notice-only stop: its status and its arms
 * (docs/design/taskboard-v3: compare actual status/arm changes). Its Project (a move), text and edit
 * version are not part of it, so neither a folder edit nor a note an update appended reads as new work.
 */
const episodeOf = (task) => JSON.stringify([task.status, task.block?.id, task.watch?.id])

export function plan(doc, { now, stopKey, deliverable, stateOf, newId, repeatProgress = true, held = new Set() }) {
  const blocks = resolveBlocks(forceHostStatuses(doc, stateOf, { at: now, held }).doc, { now, held })
  const watches = resolveWatches(blocks.doc, { now, held })
  let next = watches.doc
  const byId = new Map(next.tasks.map((task) => [task.id, task]))
  const wakes = { ...next.wakes }
  const available = deliverable && !next.outbox.some((item) => item.cycle)
  const canReserve = available && stopKey != null && next.stops !== stopKey
  // Reopen and Send back are new explicit owner instructions, not repeat reminders from an already-spent stop.
  const pending = next.outbox.filter((item) => item.wake && !item.cycle && (canReserve || item.instruction))
  const actionable = pending.filter((item) => !item.taskIds?.length || item.taskIds.some((id) => {
    const task = byId.get(id)
    return task && !held.has(id) && ownsWake(item, task)
  }))
  const entries = []
  const context = []
  const members = new Set(actionable.flatMap((item) => item.taskIds ?? []))
  for (const task of next.tasks) {
    if (held.has(task.id)) continue
    const prior = wakes[task.id] ?? {}
    const dependency = dependencyChange(task, byId, prior.dependency)
    if (dependency) wakes[task.id] = { ...prior, dependency }
    if (!canReserve || members.has(task.id)) continue
    const sessions = sessionsOf(next, task.id, stateOf)
    const consumed = { ...wakes[task.id], lastAt: now, episode: episodeOf(task), ...(dependency ? { dependency: { ...dependency, pending: false } } : {}) }
    if (isEligible({ task, sessions }) && (repeatProgress || prior.episode !== episodeOf(task))) {
      entries.push(wakeEntry({ task, sessions }))
      members.add(task.id)
      wakes[task.id] = consumed
    } else if (canRemind(task, sessions) && (isUnlocked(task) || dependency?.pending)) {
      // A lifted or changed constraint is context, never a wake of its own: it rides along only below.
      context.push({ task, consumed, entry: wakeEntry({ task, sessions, instruction: isUnlocked(task) ? undefined : WAKE_TEXT.dependencyChanged }) })
    }
  }
  if (entries.length > 0 || actionable.length > 0) {
    for (const { task, consumed, entry } of context) {
      entries.push(entry)
      members.add(task.id)
      wakes[task.id] = consumed
    }
  }
  let outbox = next.outbox
  if (available && (canReserve || pending.length)) {
    const watchCauses = actionable.filter(({ watchId }) => watchId !== undefined)
    const otherText = [...(entries.length ? [wakeNotice(entries)] : []), ...actionable.filter(({ watchId }) => watchId === undefined).map(({ text }) => text)].join(batchSeparator)
    const text = [otherText, ...watchCauses.map(({ text }) => text)].filter(Boolean).join(batchSeparator)
    outbox = outbox.filter((item) => !pending.includes(item) || (
      !actionable.includes(item) && item.taskIds?.some((id) => held.has(id) && byId.has(id) && ownsWake(item, byId.get(id)))))
    if (text) {
      // A single old notice can preserve its identity across an upgrade or restart.
      const noticeId = actionable.length === 1 && entries.length === 0 ? actionable[0].noticeId : newId(SCHEDULE.notice.wake)
      for (const taskId of members) next = withActivity(next, taskId, ACTIVITY.wake, noticeId, now)
      // A watch-only turn already told Fishball about this In progress version.
      for (const cause of watchCauses) for (const id of cause.taskIds) {
        wakes[id] = { ...wakes[id], lastAt: now, episode: episodeOf(byId.get(id)) }
      }
      outbox = [...outbox, { noticeId, taskIds: [...members], text, cycle: canReserve ? stopKey : noticeId, wake: true,
        ...(watchCauses.length ? { watchCauses, otherText } : {}) }]
      if (canReserve) next = { ...next, stops: stopKey }
    }
  }
  const deadlines = [blocks.nextAt, watches.nextAt].filter(Number.isFinite)
  return { doc: { ...next, wakes, outbox, heldStop: stopKey ?? null }, nextAt: deadlines.length ? Math.min(...deadlines) : undefined }
}

/**
 * @param deps.store - the board store; deps.stateOf(binding) - observed session state;
 * @param deps.deliverable(doc) - Fishball idle, not paused (doc.paused), no open card, core bound;
 * @param deps.notify(input) - core's manager.notify;
 * @param deps.now, deps.newId, deps.logger.
 */
export function createScheduler({ store, stateOf, deliverable, notify, now, newId, logger, runPoll }) {
  let timer
  let tail = Promise.resolve()
  /** taskId → how many owner actions hold it out of waking now (`hold`). */
  const holds = new Map()
  let disposed = false
  let runningPoll
  // A Project deletion's claimed tasks are held too, also before its close loop takes them (and after
  // a restart until it resumes): the store fences them, so planning them would fail the whole commit.
  const heldTasks = (doc = store.read()) => new Set([...holds.keys(), ...(claimOf(doc)?.tasks ?? [])])
  const cancelStalePoll = (doc) => {
    if (runningPoll && !nextPoll(doc, heldTasks(doc), runningPoll.armId)) runningPoll.controller.abort()
  }
  const unwatch = runPoll && store.onChange?.(cancelStalePoll)

  /** Keep tool execution off both queues; only its fenced verdict runs under the writer. */
  async function checkPoll({ watch }) {
    const controller = new AbortController()
    runningPoll = { armId: watch.id, controller }
    try {
      const attemptId = newId(POLL.attemptPrefix)
      const { result } = await store.change((doc) => disposed || controller.signal.aborted ? {}
        : reservePoll(doc, { armId: watch.id, attemptId, held: heldTasks(doc), now: now() }))
      if (disposed || controller.signal.aborted || result.script === undefined) return
      let matched = false
      try { matched = (await runPoll({ armId: watch.id, script: result.script, signal: controller.signal })) === true } catch { /* a failed read is not a match */ }
      if (!disposed && !controller.signal.aborted) await store.change((doc) => {
        if (disposed || controller.signal.aborted) return {}
        return { doc: completePoll(doc, { armId: watch.id, attemptId, held: heldTasks(doc), now: now(), matched }) }
      })
    } catch (error) { logger.warn(LOG.pollWriteFailed, error?.code ?? error?.name) }
    finally { runningPoll = undefined; if (!disposed) void evaluate() }
  }

  function schedule(nextAt) {
    if (disposed) return
    const doc = store.read()
    cancelStalePoll(doc)
    const poll = runPoll && !runningPoll ? nextPoll(doc, heldTasks(doc)) : undefined
    if (poll && poll.watch.dueAt <= now()) void checkPoll(poll)
    else if (poll) nextAt = Math.min(nextAt ?? poll.watch.dueAt, poll.watch.dueAt)
    arm(nextAt)
  }

  const arm = (nextAt) => {
    if (timer !== undefined) clearTimeout(timer)
    timer = undefined
    if (disposed || nextAt === undefined) return
    timer = setTimeout(() => { timer = undefined; void evaluate() }, Math.min(Math.max(nextAt - now(), 0), SCHEDULE.maxTimerMs))
    // As core's reminder timer: a pending wake never keeps a stopping process alive.
    timer.unref?.()
  }

  const retire = (noticeId) => store.change((doc) => ({ doc: { ...doc, outbox: doc.outbox.filter((entry) => entry.noticeId !== noticeId) } }))

  async function prepareWatchNotice(noticeId) {
    const { result } = await store.change((doc) => {
      const item = doc.outbox.find((entry) => entry.noticeId === noticeId)
      if (!item || !deliverable(doc)) return {}
      const current = item.watchCauses.filter((cause) => doc.tasks.some((task) => ownsWake(cause, task)))
      if (current.some((cause) => cause.taskIds.some((id) => holds.has(id)))) return {}
      // After the first possible handoff, never reuse a dedupe key with another payload.
      if (item.frozen) return { ready: item }
      const text = [item.otherText, ...current.map((cause) => cause.text)].filter(Boolean).join(batchSeparator)
      const ready = text ? { ...item, text, frozen: true } : undefined
      const outbox = ready ? doc.outbox.with(doc.outbox.indexOf(item), ready) : doc.outbox.filter((entry) => entry !== item)
      // A batch retired before handoff never used its stop. Let other pending causes use it.
      return { doc: { ...doc, outbox, ...(!ready && doc.stops === item.cycle ? { stops: null } : {}) }, ready }
    })
    return result.ready
  }

  /**
   * Send what the outbox holds; an accepted item leaves it. A wake waits until Fishball may be told
   * (a held report, `wake: false`, is admitted by core at Fishball's next turn and may go now). One
   * failed item does not hold back the others; it stays reserved and is retried under the same
   * dedupe key, which core deduplicates, so the debit is kept and never charged twice.
   */
  async function flush() {
    for (const queued of store.read().outbox) {
      if (disposed) return
      if (queued.wake && (!queued.cycle || !deliverable(store.read()))) continue
      const item = queued.watchCauses ? await prepareWatchNotice(queued.noticeId) : queued
      if (disposed || !item || (item.wake && !deliverable(store.read()))) continue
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
  let repeatProgress = true
  /** Retain the last settled stop for later timers and owner writes while the coordinator is idle. */
  function evaluate(stopKey, options) {
    const run = tail.then(async () => {
      if (disposed || !store.canWrite()) return
      if (stopKey !== undefined) {
        currentCycle = stopKey
        repeatProgress = options?.repeatProgress ?? true
      }
      const reserve = () => store.change((doc) => {
        const planned = plan(doc, { now: now(), stopKey: currentCycle, deliverable: deliverable(doc), stateOf, newId, repeatProgress, held: heldTasks(doc) })
        return { doc: planned.doc, nextAt: planned.nextAt }
      })
      const recovering = store.read().outbox.some((item) => item.cycle)
      const { result } = await reserve()
      schedule(result.nextAt)
      await flush()
      // A recovered or retired batch can make the current stop available to newer pending work.
      const doc = store.read()
      if (recovering && !disposed && deliverable(doc) && doc.stops !== currentCycle && !doc.outbox.some((item) => item.cycle)) {
        const next = await reserve()
        schedule(next.result.nextAt)
        await flush()
      }
    })
    tail = run.catch((error) => logger.warn(LOG.notifyFailed, error?.code ?? error?.message))
    return tail
  }

  return Object.freeze({
    evaluate,
    /**
     * Keep `taskId` from waking Fishball, and from any host-forced status change, until the
     * returned release is called (a close, service.js closeTask: its stops end a wait or a run, which
     * would otherwise move the task or wake Fishball for the task being closed). A reserved wake of it
     * is not sent meanwhile either.
     */
    hold(taskId) {
      holds.set(taskId, (holds.get(taskId) ?? 0) + 1)
      cancelStalePoll(store.read())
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
    dispose() { disposed = true; unwatch?.(); runningPoll?.controller.abort(); arm(undefined) },
  })
}
