/**
 * The RotationCoordinator (ARCHITECTURE.md §2.2, §2.3, §2.7; block B6): one job at a time runs the step
 * table HISTORY.transitions from the latest generation's state, applying each state's failure policy.
 * A normal rotation, a deferred retry and a resumed generation run the same loop.
 *
 * The fenced span (fenced → backed-up → successor-staged → published) runs inside the fence action, so
 * the old log stays leased and the manager quiesced until the pointer is published.
 */
import { randomUUID } from 'node:crypto'
import { DIRECT } from '../manager/direct-reply.js'
import { newManagerSessionId } from '../manager/session.js'
import { HISTORY } from './constants.js'
import { createSteps } from './steps.js'
import { recover as recoverFiles } from './recovery.js'
import { Crash, createWriter } from './writer.js'

const { state: STATE, transitions: TRANSITIONS, onFailure: ON_FAILURE, logCode: CODE, log: LOG, event: EVENT } = HISTORY

/** States whose actions run under the fence (§2.3: between the lease and the pointer's publication). */
const FENCED_SPAN = Object.freeze([STATE.fenced, STATE.backedUp, STATE.successorStaged])
/** Q4: the model attempt that settles after a compaction (taskboard's memo reminder reads the same pair). */
const SETTLED = Object.freeze([DIRECT.assistant, DIRECT.attempt])

const isRunning = (journal) => journal !== undefined && Object.hasOwn(TRANSITIONS, journal.state)
/** The journal's failure code: a history code, else history-step-failed (never a message). */
const codeOf = (error) => (Object.values(CODE).includes(error?.code) ? error.code : CODE.stepFailed)
const defaultId = (prefix) => (prefix === undefined ? newManagerSessionId() : prefix + randomUUID())

/**
 * @param {object} deps  ARCHITECTURE.md §2.7: files, durable, store, manager, registry, fence, query,
 *   projections, enabled, newId, now, logger, faults (test only)
 * @returns {import('./types.js').RotationCoordinator}
 */
export function createRotation(deps) {
  const { files, store, durable, manager, registry, enabled, logger, faults } = deps
  const writer = createWriter({ files, faults })
  const steps = createSteps({ ...deps, newId: deps.newId ?? defaultId, now: deps.now ?? Date.now, projections: deps.projections ?? (() => []), writer })
  let armed
  let running
  let again = false
  let closed = false
  let searchOff = false
  let rowAbsentLogged = false

  /** Apply the failure policy of the journal's state; `halt` stops the loop in place (defer, forward). */
  async function fail(journal, error) {
    if (error instanceof Crash) throw error
    const failure = { code: codeOf(error), at: journal.state }
    const policy = TRANSITIONS[journal.state].onFailure
    if (policy === ON_FAILURE.defer) {
      logger?.info?.(LOG.deferred, journal.sourceSessionId, error?.reason ?? failure.code)
      return { journal, halt: true }
    }
    logger?.warn(LOG.failed, journal.generation, journal.state, failure.code)
    // §2.8 layer 3: a late write to the old log never goes away by retrying; both logs are kept.
    if (policy === ON_FAILURE.forward && failure.code === CODE.lateWrite) return { journal: await paused(journal, failure) }
    if (policy === ON_FAILURE.forward) return { journal, halt: true }
    if (failure.code === CODE.searchDisabled && !searchOff) {
      searchOff = true
      logger?.warn(LOG.searchDisabled, failure.code)
    }
    if (policy === ON_FAILURE.rollBack) return { journal: await steps.undo(journal, failure) }
    const next = await steps.undoPublished(journal, failure)
    if (next.state === STATE.paused) logger?.warn(LOG.paused, journal.generation, failure.code)
    return { journal: next }
  }

  async function paused(journal, failure) {
    const next = await writer.journal(journal, STATE.paused, { failure })
    logger?.warn(LOG.paused, journal.generation, failure.code)
    return next
  }

  /** Run the table from `journal` while `more(state)` holds; stops at a terminal state or a halt. */
  async function drive(journal, more = () => true) {
    while (isRunning(journal) && more(journal.state)) {
      const { action } = TRANSITIONS[journal.state]
      let next
      try {
        next = { journal: await steps.actions[action](journal, (fenced) => drive(fenced, (state) => FENCED_SPAN.includes(state))) }
      } catch (error) {
        next = await fail(journal, error)
      }
      journal = next.journal
      if (next.halt) break
    }
    return journal
  }

  /**
   * A journal found unfinished outside a fence: the fenced span cannot continue without its frozen log,
   * so it rolls back as recovery would; any other state continues.
   */
  async function proceed(journal) {
    return drive(FENCED_SPAN.includes(journal.state) ? await steps.undo(journal) : journal)
  }

  /**
   * A new generation over the live manager, when its row allows one and its log has new coverage. A
   * boundary whose generation failed and rolled back is retried only at the next boundary (§2.3), so a
   * deterministic failure does not restage archives on every model attempt; a crash's rollback (no
   * failure recorded) retries at once.
   */
  async function startNew(latest) {
    const live = manager.live()
    if (live === undefined) return
    const allowed = enabled(live)
    if (allowed === undefined && !rowAbsentLogged) {
      rowAbsentLogged = true
      logger?.warn(LOG.rowAbsent, HISTORY.row.id)
    }
    if (allowed !== true) return
    const pointer = manager.recorded()
    const covered = await steps.nextCoverage(pointer.sessionId, await store.readCold(pointer.sessionId))
    if (covered === undefined) return
    const { compactionId, endSeq } = covered.boundary
    if (latest?.failure !== undefined && latest.trigger.compactionId === compactionId) return
    const journal = await writer.journal({
      version: HISTORY.journalVersion, generation: await files.nextGeneration(pointer), sourceSessionId: pointer.sessionId,
      trigger: { compactionId, endSeq }, archives: [],
    }, STATE.pending)
    return drive(journal)
  }

  async function job() {
    if (closed || searchOff) return
    const latest = await files.latestJournal()
    if (latest?.state === STATE.paused) return
    if (isRunning(latest)) return proceed(latest)
    return startNew(latest)
  }

  /** Run jobs one at a time; requests while one runs collapse into one rerun. A crash closes the coordinator. */
  function schedule() {
    again = true
    running ??= (async () => {
      try {
        while (again && !closed) {
          again = false
          // A lease kept past the fence lives only within its job (§2.8 layer 1): a job that stops
          // before cleanup (a halt, a pause, a crash) gives it back.
          try { await job() } finally { await steps.releaseAll() }
        }
      } catch (error) {
        if (error instanceof Crash) {
          closed = true
          throw error.error
        }
        logger?.warn(LOG.jobFailed, codeOf(error))
      } finally {
        running = undefined
      }
    })()
    return running
  }

  /** Queue a job; its outcome is logged (a crash also closes the coordinator). */
  function notice() {
    if (!closed) schedule().catch(() => {})
  }

  /** The manager's session/event hook: arm on a completed compaction, notice on the next settled attempt (Q4). */
  function observe(live, event) {
    if (event.type === EVENT.compactionEnd) {
      if (event.data?.error === undefined) armed = { sessionId: live.id, compactionId: event.data?.compactionId, endSeq: event.seq }
    } else if (armed?.sessionId === live.id && SETTLED.includes(event.type)) {
      armed = undefined
      notice()
    }
  }

  return Object.freeze({
    observe,
    notice,
    /** §2.5 under the process lock; fails closed with history-pointer-unknown or history-corrupt. */
    recover: () => deps.fence.exclusive(() => recoverFiles({ files, store, durable, faults, logger })).catch((error) => {
      throw error instanceof Crash ? error.error : error
    }),
    resume: async () => { if (!closed) await schedule() },
    async close() {
      closed = true
      await running?.catch(() => {})
    },
  })
}