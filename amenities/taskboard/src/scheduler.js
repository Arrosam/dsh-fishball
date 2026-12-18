/** Board domain deadlines only. Core owns the wake clock and the only manager handoff. */
import { LOG } from './constants/presentation.js'
import { SCHEDULE } from './constants/scheduling.js'
import { createBoardFacts } from './board-context.js'
import { resolveBlocks } from './blocks.js'
import { POLL, completePoll, nextPoll, reservePoll, resolveWatches } from './watches.js'
import { closingJournals, forceHostStatuses } from './tasks.js'
import { claimOf } from './projects.js'

/** A watch may unlock a dependent block; both may advance a procedure in this same commit. */
export function plan(doc, { now, stateOf, held = new Set() }) {
  const observed = forceHostStatuses(doc, stateOf, { at: now, held })
  const watches = resolveWatches(observed.doc, { now, held })
  const blocks = resolveBlocks(watches.doc, { now, held })
  const next = forceHostStatuses(blocks.doc, stateOf, { at: now, held })
  const deadlines = [blocks.nextAt, watches.nextAt].filter(Number.isFinite)
  return { doc: next.doc, nextAt: deadlines.length ? Math.min(...deadlines) : undefined }
}

/**
 * `enqueueForTask(taskId, event)`: core's queue entry for one task's own Session (board-context.js publisher, L02),
 * required once a task fact can exist (the owner's send-back of a card with its own Session, L02; any fact derived for
 * such a card, B04); without it such a fact's publication fails and is retried like any failed one, never sent to main
 * instead.
 */
export function createScheduler({ store, stateOf, manager, enqueueForTask, taskRecovery, changed, now, newId, logger, runPoll }) {
  let timer
  const holds = new Map()
  let disposed = false
  let runningPoll
  const warn = (error) => logger.warn(SCHEDULE.factFailed, error?.code ?? error?.name)
  const facts = createBoardFacts({ store, manager, enqueueForTask, taskRecovery, changed, stateOf, held: () => holds.keys(), now, newId, warn })
  // A Project deletion's claimed tasks are held too, also before its close loop takes them (and after
  // a restart until it resumes): the store fences them, so planning them would fail the whole commit.
  const heldTasks = (doc) => {
    const held = new Set([...holds.keys(), ...(claimOf(doc)?.tasks ?? [])])
    for (const closing of closingJournals(doc)) held.add(closing.taskId)
    return held
  }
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
    clearTimeout(timer)
    if (!Number.isFinite(nextAt)) return
    timer = setTimeout(() => void evaluate(), Math.min(Math.max(nextAt - now(), 0), SCHEDULE.maxTimerMs))
    timer.unref?.()
  }

  /** The store serializes domain mutations. A worker or hold change can affect eligibility
   * even if it did not move a task or change a deadline. Never wait for publication here. */
  async function evaluate(fact) {
    if (disposed || !store.canWrite()) return
    try {
      // An end goes straight to the facts writer. In particular, Stop fences the view
      // synchronously; it cannot wait for an inventory read or a deadline.
      if (fact) return await facts.evaluate(fact)
      const { result } = await store.change((doc) => disposed ? {} : plan(doc, { now: now(), stateOf, held: heldTasks(doc) }))
      schedule(result.nextAt)
      await facts.evaluate()
    } catch (error) { warn(error) }
  }

  return Object.freeze({
    evaluate,
    /** A close holds its task; a step judge holds only that step. Holds can overlap. */
    hold(id) {
      holds.set(id, (holds.get(id) ?? 0) + 1)
      cancelStalePoll(store.read())
      void facts.evaluate().catch(warn)
      let released = false
      return () => {
        if (released) return
        released = true
        const left = holds.get(id) - 1
        if (left > 0) holds.set(id, left)
        else holds.delete(id)
        void evaluate()
      }
    },
    dispose() {
      disposed = true
      unwatch?.()
      runningPoll?.controller.abort()
      clearTimeout(timer)
      facts.dispose()
    },
  })
}
