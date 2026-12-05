/**
 * Reserve one merged wake per settled coordinator stop, at least SCHEDULE.wakeGapMs after the last
 * one, while any wake condition holds; retry it under the same dedupe key.
 */
import { NAMESPACE } from './constants/host.js'
import { LOG } from './constants/presentation.js'
import { SCHEDULE } from './constants/scheduling.js'
import { CLOSED_STATUSES, STATUS } from './constants/statuses.js'
import { HOOK, resolveBlocks } from './blocks.js'
import { POLL, completePoll, nextPoll, reservePoll, resolveWatches, watchNoticeCurrent } from './watches.js'
import { canRemind, isEligible, WAKE_TEXT, wakeEntry, wakeNotice } from './wake.js'
import { forceHostStatuses, sessionsOf, withWakeActivity } from './tasks.js'
import { claimOf } from './projects.js'

const noticeKey = (noticeId) => SCHEDULE.notifyKeyPrefix + noticeId
const batchSeparator = '\n\n'
/**
 * Whether a wake item or cause still stands for `task`: an Approve's notice while it is done, the
 * owner's Reopen or Send back instruction only while it is todo (as wake.js ownerStands; Fishball moving
 * it out of todo resolves it), anything else while it is open; a watch's only for its current arm.
 */
const ownsWake = (item, task) => item.taskIds?.includes(task.id) && watchNoticeCurrent(item, task)
  && (item.closed ? task.status === STATUS.done
    : item.instruction ? task.status === STATUS.todo : !CLOSED_STATUSES.includes(task.status))
/** A cause with no task (a general notice) always stands; else while one of its tasks, not `held`, owns it. */
const causeStands = (cause, byId, held = new Set()) => !cause.taskIds?.length
  || cause.taskIds.some((id) => !held.has(id) && byId.has(id) && ownsWake(cause, byId.get(id)))

/**
 * One reason a reserved wake was composed, kept on the item so each is checked again before the first
 * handoff (flush): `entry` a task entry of the merged notice (`context`: a dependency change that
 * rides along only beside another cause), else a notice's own text.
 */
const entryCause = (taskId, text, context = false) => ({ taskIds: [taskId], text, entry: true, ...(context ? { context } : {}) })
const causeOf = ({ taskIds = [], text, closed, instruction, watchId }) => ({
  taskIds, text, ...(closed ? { closed } : {}), ...(instruction ? { instruction } : {}), ...(watchId !== undefined ? { watchId } : {}),
})
/** The wake's text: its task entries merged under one heading first, then each other cause's own text in order. */
function causeText(causes) {
  const entries = causes.filter((cause) => cause.entry).map(({ text }) => text)
  return [...(entries.length ? [wakeNotice(entries)] : []), ...causes.filter((cause) => !cause.entry).map(({ text }) => text)].filter(Boolean).join(batchSeparator)
}

function dependencyChange(task, byId, prior) {
  const block = task.block
  if (task.status !== STATUS.blocked || block?.hook.kind !== HOOK.dependency || block.unlockedAt != null) return undefined
  const status = byId.get(block.hook.taskId)?.status ?? null
  const changed = prior?.id === block.id && prior.status !== status
  // Capture the baseline even while no delivery is possible. Keep a change pending until reserved.
  return { id: block.id, status, pending: changed || (prior?.id === block.id && prior.pending === true) }
}

/** The wake state without its owner instruction: Fishball moved the task out of todo, which resolves it. */
const withoutOwner = ({ owner: _resolved, ...rest }) => rest

export function plan(doc, { now, stopKey, deliverable, stateOf, newId, held = new Set() }) {
  const blocks = resolveBlocks(forceHostStatuses(doc, stateOf, { at: now, held }).doc, { now, held })
  const watches = resolveWatches(blocks.doc, { now, held })
  // A fired watch returns its task to in_progress; the procedure's hold (rule 0b) applies before any wake.
  let next = forceHostStatuses(watches.doc, stateOf, { at: now, held }).doc
  const byId = new Map(next.tasks.map((task) => [task.id, task]))
  const wakes = { ...next.wakes }
  const available = deliverable && !next.outbox.some((item) => item.cycle)
  // Every condition keeps waking Fishball (the owner, 2026-12-05): each settled stop may carry one wake,
  // whether or not its turn changed the board, but never sooner than the gap after the last wake.
  const gapEnd = (next.wokeAt ?? Number.NEGATIVE_INFINITY) + SCHEDULE.wakeGapMs
  const newStop = available && stopKey != null && next.stops !== stopKey
  const canReserve = newStop && now >= gapEnd
  // Reopen and Send back are new explicit owner instructions, not repeat reminders from an already-spent stop.
  const pending = next.outbox.filter((item) => item.wake && !item.cycle && (canReserve || item.instruction))
  const actionable = pending.filter((item) => causeStands(item, byId, held))
  const entries = []
  const context = []
  /** The owner's Reopen or Send back texts that still stand: their tasks are still todo. */
  const standing = []
  const members = new Set(actionable.flatMap((item) => item.taskIds ?? []))
  for (const task of next.tasks) {
    if (held.has(task.id)) continue
    const prior = wakes[task.id] ?? {}
    const dependency = dependencyChange(task, byId, prior.dependency)
    if (dependency) wakes[task.id] = { ...prior, dependency }
    if (prior.owner && task.status !== STATUS.todo) wakes[task.id] = withoutOwner(wakes[task.id])
    if (!canReserve || members.has(task.id)) continue
    const sessions = sessionsOf(next, task.id, stateOf)
    const consumed = { ...wakes[task.id], ...(dependency ? { dependency: { ...dependency, pending: false } } : {}) }
    const free = canRemind(task, sessions)
    const owner = free ? wakes[task.id]?.owner : undefined
    if (isEligible({ task, sessions }) || owner) {
      if (owner) standing.push(causeOf({ taskIds: [task.id], text: owner.text, instruction: true }))
      else entries.push(entryCause(task.id, wakeEntry({ task, sessions })))
      members.add(task.id)
      wakes[task.id] = consumed
    } else if (free && dependency?.pending) {
      // A changed dependency that did not resolve the hook is context, never a wake of its own.
      context.push({ task, consumed, entry: entryCause(task.id, wakeEntry({ task, sessions, instruction: WAKE_TEXT.dependencyChanged }), true) })
    }
  }
  if (entries.length > 0 || standing.length > 0 || actionable.length > 0) {
    for (const { task, consumed, entry } of context) {
      entries.push(entry)
      members.add(task.id)
      wakes[task.id] = consumed
    }
  }
  let outbox = next.outbox
  if (available && (canReserve || pending.length)) {
    // A fired watch's own text comes last, after the merged entries and the owner's notices.
    const causes = [...entries, ...actionable.filter(({ watchId }) => watchId === undefined).map(causeOf), ...standing,
      ...actionable.filter(({ watchId }) => watchId !== undefined).map(causeOf)]
    const text = causeText(causes)
    outbox = outbox.filter((item) => !pending.includes(item) || (
      !actionable.includes(item) && item.taskIds?.some((id) => held.has(id) && byId.has(id) && ownsWake(item, byId.get(id)))))
    if (text) {
      // A single old notice can preserve its identity across an upgrade or restart.
      const noticeId = actionable.length === 1 && entries.length === 0 && standing.length === 0 ? actionable[0].noticeId : newId(SCHEDULE.notice.wake)
      for (const taskId of members) {
        next = withWakeActivity(next, taskId, noticeId, now)
        if (byId.has(taskId)) wakes[taskId] = { ...wakes[taskId], lastAt: now }
      }
      // An owner instruction stands until Fishball moves its task out of todo: later stops repeat its text.
      for (const item of actionable) if (item.instruction) for (const id of item.taskIds) {
        if (byId.get(id)?.status === STATUS.todo) wakes[id] = { ...wakes[id], owner: { text: item.text } }
      }
      outbox = [...outbox, { noticeId, taskIds: [...members], text, cycle: canReserve ? stopKey : noticeId, wake: true, causes }]
      // An owner instruction sent inside the gap spends a new stop too: a later stop must follow a turn.
      if (newStop) next = { ...next, stops: stopKey }
    }
  }
  // A stop that came within the gap is evaluated again when the gap ends.
  const deadlines = [blocks.nextAt, watches.nextAt, newStop && !canReserve ? gapEnd : undefined].filter(Number.isFinite)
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

  /** The board's next deadline (a hook, a watch, the gap's end) and a failed notify's retry time. */
  let deadline
  let retryAt
  /** Consecutive flushes with a failed notify: each doubles the retry delay (SCHEDULE.notifyRetry). */
  let failedFlushes = 0
  const arm = (nextAt) => { deadline = nextAt; rearm() }
  const rearm = () => {
    if (timer !== undefined) clearTimeout(timer)
    timer = undefined
    // A retry time already passed was served by the flush that follows this arm: never a 0 ms re-attempt.
    const due = Math.min(deadline ?? Number.POSITIVE_INFINITY, retryAt > now() ? retryAt : Number.POSITIVE_INFINITY)
    if (disposed || !Number.isFinite(due)) return
    timer = setTimeout(() => { timer = undefined; void evaluate() }, Math.min(Math.max(due - now(), 0), SCHEDULE.maxTimerMs))
    // As core's reminder timer: a pending wake never keeps a stopping process alive.
    timer.unref?.()
  }
  /**
   * A failed notify leaves its item reserved; nothing else may evaluate again soon (an unattended board
   * has no binding to poll and Fishball stays idle), so the scheduler's own timer retries it.
   */
  const retryAfter = (failed) => {
    const { firstMs, maxMs, factor } = SCHEDULE.notifyRetry
    failedFlushes = failed ? failedFlushes + 1 : 0
    retryAt = failed ? now() + Math.min(firstMs * factor ** (failedFlushes - 1), maxMs) : undefined
    rearm()
  }

  /** Retire an accepted item. The gap runs from a wake core accepted, not from its reservation (a late or retired batch). */
  const retire = (item) => store.change((doc) => ({ doc: {
    ...doc, outbox: doc.outbox.filter((entry) => entry.noticeId !== item.noticeId), ...(item.wake ? { wokeAt: now() } : {}),
  } }))

  /**
   * A reserved wake as it may be handed off now: before its first handoff, only the causes that still
   * stand (a task closed, or an owner instruction resolved, since the reservation drops out), under the
   * reserved key; frozen from then on. It waits while a task of a standing cause is held (hold()).
   */
  async function prepareWake(noticeId) {
    const { result } = await store.change((doc) => {
      const item = doc.outbox.find((entry) => entry.noticeId === noticeId)
      if (!item || !deliverable(doc)) return {}
      const byId = new Map(doc.tasks.map((task) => [task.id, task]))
      // A task entry stands only while its task would still wake Fishball now; it no longer does once a
      // session started running or Fishball moved the task (e.g. to awaiting_review) since the reservation.
      const eligible = (cause) => !cause.entry || cause.context
        || cause.taskIds.some((id) => byId.has(id) && isEligible({ task: byId.get(id), sessions: sessionsOf(doc, id, stateOf) }))
      const standing = item.causes.filter((cause) => causeStands(cause, byId) && eligible(cause))
      const current = standing.some((cause) => !cause.context) ? standing : []
      const held = heldTasks(doc)
      if (current.some((cause) => cause.taskIds.some((id) => held.has(id)))) return {}
      // After the first possible handoff, never reuse a dedupe key with another payload.
      if (item.frozen) return { ready: item }
      const text = causeText(current)
      const ready = text ? { ...item, taskIds: [...new Set(current.flatMap((cause) => cause.taskIds))], causes: current, text, frozen: true } : undefined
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
    let failed = false
    for (const queued of store.read().outbox) {
      if (disposed) return
      if (queued.wake && (!queued.cycle || !deliverable(store.read()))) continue
      const item = queued.causes ? await prepareWake(queued.noticeId) : queued
      if (disposed || !item || (item.wake && !deliverable(store.read()))) continue
      try {
        await notify({ pluginId: NAMESPACE, dedupeKey: noticeKey(item.noticeId), text: item.text, wake: item.wake })
      } catch (error) {
        logger.warn(LOG.notifyFailed, error?.code ?? error?.name)
        // Kept reserved (no second debit); the view shows its tasks' delivery as unconfirmed.
        failed = true
        if (!item.unconfirmed) await store.change((doc) => ({ doc: { ...doc, outbox: doc.outbox.map((entry) => entry.noticeId === item.noticeId ? { ...entry, unconfirmed: true } : entry) } }))
        continue
      }
      await retire(item)
    }
    retryAfter(failed)
  }

  let currentCycle
  /**
   * Retain the last settled stop for later timers and owner writes while the coordinator is idle.
   * `stopKey`: a new settled stop; null drops the retained one (a manager turn started); omitted
   * re-evaluates against the retained one.
   */
  function evaluate(stopKey) {
    const run = tail.then(async () => {
      if (disposed || !store.canWrite()) return
      if (stopKey !== undefined) currentCycle = stopKey
      const reserve = () => store.change((doc) => {
        const planned = plan(doc, { now: now(), stopKey: currentCycle, deliverable: deliverable(doc), stateOf, newId, held: heldTasks(doc) })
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
     * returned release is called (a close, close-service.js closeTask: its stops end a wait or a run, which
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
