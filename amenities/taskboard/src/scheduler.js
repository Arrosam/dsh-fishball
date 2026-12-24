/** Board domain deadlines only. Core owns the wake clock and the only manager handoff. */
import { SCHEDULE } from './constants/scheduling.js'
import { isClosed } from './constants/statuses.js'
import { createBoardFacts, movedNoticeId, withMovedTaskFacts } from './board-context.js'
import { resolveBlocks } from './blocks.js'
import { createCheckRunner } from './check-runner.js'
import { resolveChecks } from './prompt-watch.js'
import { resolveWatches } from './watches.js'
import { closingJournals, forceHostStatuses } from './tasks.js'
import { claimOf } from './projects.js'
import { nextDue } from './stall.js'

/** A watch may unlock a dependent block; both may advance a procedure in this same commit. */
export function plan(doc, { now, stateOf, held = new Set(), live, issue }) {
  const observed = forceHostStatuses(doc, stateOf, { at: now, held })
  const watches = resolveWatches(observed.doc, { now, held })
  const checks = resolveChecks(watches.doc, { now, held, live, issue })
  const blocks = resolveBlocks(checks.doc, { now, held })
  const next = forceHostStatuses(blocks.doc, stateOf, { at: now, held })
  const deadlines = [blocks.nextAt, watches.nextAt, checks.nextAt].filter(Number.isFinite)
  return { doc: next.doc, nextAt: deadlines.length ? Math.min(...deadlines) : undefined, starts: checks.starts }
}

/**
 * `enqueueForTask(taskId, event)`: core's queue entry for one task's own Session (board-context.js publisher, L02),
 * required once a task fact can exist (the owner's send-back of a card with its own Session, L02; any fact derived for
 * such a card, B04); without it such a fact's publication fails and is retried like any failed one, never sent to main
 * instead.
 * `enqueueForProject(projectId, events, taskId)`: core's Project-lane queue entry for manager facts (PS1), each record
 * stamped `{projectId, taskId}`; p_default resolves to main inside core at call time and a non-Default failure is
 * retried there, never sent to main. `withdrawProjectTask(projectId, taskId)`: core's idempotent withdrawal of one
 * task's queued Project-lane records after a move; this scheduler also detects committed project_id changes.
 * `runCheck`: core's one check of a watch (check-runner.js).
 */
export function createScheduler({ store, stateOf, manager, enqueueForTask, enqueueForProject, withdrawProjectTask, taskRecovery, changed, runCheck, now, newId, logger, language }) {
  let timer
  // The last plan's deadline, kept for a turn end's reschedule (FIX-WAKELOOP) that runs no plan of its own.
  let planned
  // When the latest derive that could resume a stalled unit began (stall.js nextDue): later deadlines are still owed one.
  let judgedSince = -Infinity
  const holds = new Map()
  let disposed = false
  const warn = (error) => logger.warn(SCHEDULE.factFailed, error?.code ?? error?.name)
  const facts = createBoardFacts({ store, manager, enqueueForTask, enqueueForProject, taskRecovery, changed, stateOf, held: () => holds.keys(), now, newId, warn, language })
  const checks = createCheckRunner({ store, runCheck, now, newId, ended: () => void evaluate(), warn })
  /** facts.evaluate, noting when its derive began (none for a Stop or a repeated end): a deadline up to then was seen. */
  const judge = async (fact) => {
    const derivedAt = await facts.evaluate(fact)
    if (derivedAt !== undefined) judgedSince = Math.max(judgedSince, derivedAt)
  }
  // A Project deletion's claimed tasks are held too, also before its close loop takes them (and after
  // a restart until it resumes): the store fences them, so planning them would fail the whole commit.
  const heldTasks = (doc) => {
    const held = new Set([...holds.keys(), ...(claimOf(doc)?.tasks ?? [])])
    for (const closing of closingJournals(doc)) held.add(closing.taskId)
    return held
  }

  /** Tasks whose committed project_id changed between two board snapshots. */
  const movedTasks = (after, before) => {
    const prior = new Map(before.tasks.map((task) => [task.id, task.project_id]))
    return after.tasks.flatMap((task) => {
      const fromProjectId = prior.get(task.id)
      return fromProjectId !== undefined && fromProjectId !== task.project_id && !isClosed(task) ? [{ taskId: task.id, fromProjectId, task }] : []
    })
  }
  /**
   * PS1 task move side effects outside the move commit: withdraw the old Project lane's queued facts for the task
   * and (when a same-commit helper did not already record it) add the destination Project's one move fact. Both are
   * idempotent, so TB2a's same-commit call and this observer can coexist; a missing callback never falls back to main.
   */
  function handleMoves(after, before) {
    const moved = movedTasks(after, before)
    if (moved.length === 0) return
    if (typeof withdrawProjectTask === 'function') {
      for (const { fromProjectId, taskId } of moved) {
        try {
          const result = withdrawProjectTask(fromProjectId, taskId)
          if (result && typeof result.catch === 'function') result.catch(warn)
        } catch (error) { warn(error) }
      }
    }
    const missing = moved.filter(({ task }) => {
      const fact = after.facts?.[movedNoticeId(task)]
      return !fact || fact.projectId !== task.project_id
    })
    if (missing.length === 0 || disposed) return
    void store.change((doc) => {
      if (disposed) return {}
      let next = doc
      for (const { taskId, fromProjectId } of missing) next = withMovedTaskFacts(next, taskId, fromProjectId, now(), newId)
      return next === doc ? {} : { doc: next }
    }).catch(warn)
  }
  const unwatchMoves = store.onChange?.((after, before) => handleMoves(after, before))

  function schedule(nextAt) {
    if (disposed) return
    const doc = store.read()
    // FIX-WAKELOOP: a stalled unit's follow-up is due when its backoff elapses (stall.js); one no evaluation saw yet stays owed.
    const stalled = nextDue(doc, judgedSince)
    if (stalled !== undefined) nextAt = Math.min(nextAt ?? stalled, stalled)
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
      if (fact) {
        await judge(fact)
        // A turn end may start a stalled unit's backoff (stall.js): its timer joins the last plan's deadline.
        if (nextDue(store.read(), judgedSince) !== undefined) schedule(planned)
        return
      }
      const issued = []
      const issue = () => issued[issued.push(checks.issue()) - 1]
      const { result } = await store.change((doc) => disposed ? {} : plan(doc, { now: now(), stateOf, held: heldTasks(doc), live: checks.live(), issue }))
        .catch((error) => { issued.forEach(checks.release); throw error })
      if (disposed) return
      planned = result.nextAt
      schedule(result.nextAt)
      checks.start(result.starts)
      checks.sweep(store.read())
      await judge()
    } catch (error) { warn(error) }
  }

  return Object.freeze({
    evaluate,
    /** Whether the owner's Stop of that lane's Session is being written: it holds the lane before the latch is stored. */
    stopping: (sessionId) => facts.stopping(sessionId),
    /** A close holds its task; a step judge holds only that step. Holds can overlap. */
    hold(id) {
      holds.set(id, (holds.get(id) ?? 0) + 1)
      void judge().catch(warn)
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
      unwatchMoves?.()
      clearTimeout(timer)
      checks.dispose()
      facts.dispose()
    },
  })
}
