/**
 * The RotationCoordinator (ARCHITECTURE.md §2.2, §2.3, §2.7, §2.8; blocks B6, T9): one job at a time runs the
 * step table HISTORY.transitions from the latest generation's state, applying each state's failure policy.
 * A normal rotation, a deferred retry and a resumed generation run the same loop.
 *
 * Every job holds the process lock from start to end and first runs recovery's table against the pointer on
 * disk (review P1-2, P1-6), so a continuation never relies on a cached pointer and another process can never
 * recover a generation this one is still advancing. When the pointer, the journal or a refusal leaves the
 * state uncertain, the coordinator stops for the rest of the process with every copy kept (`stop`).
 *
 * The fenced span (fenced → backed-up → successor-staged → published) runs inside the fence action, so
 * the old log stays leased and the manager quiesced until the pointer is published.
 */
import { randomUUID } from 'node:crypto'
import { newManagerSessionId } from '../manager/session.js'
import { HISTORY } from './constants.js'
import { settles } from './coverage.js'
import { createSteps } from './steps.js'
import { pointerSide, recover as recoverFiles, SIDE } from './recovery.js'
import { Crash, createWriter } from './writer.js'

const { state: STATE, transitions: TRANSITIONS, onFailure: ON_FAILURE, logCode: CODE, log: LOG, event: EVENT } = HISTORY

/** States whose actions run under the fence (§2.3: between the lease and the pointer's publication). */
const FENCED_SPAN = Object.freeze([STATE.fenced, STATE.backedUp, STATE.successorStaged])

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
  const { files, store, durable, manager, enabled, logger, faults, fence } = deps
  const writer = createWriter({ files, faults })
  const steps = createSteps({ ...deps, newId: deps.newId ?? defaultId, now: deps.now ?? Date.now, projections: deps.projections ?? (() => []), writer })
  let armed
  let running
  let again = false
  let closed = false
  let searchOff = false
  let rowAbsentLogged = false

  /** Nothing more in this process (a crash, close(), or an uncertain state): every copy stays as it is. */
  function stop(reason) {
    if (!closed) logger?.warn(LOG.stopped, reason)
    closed = true
  }

  /** Recovery's table over the files and the disk pointer; `quiesce` for a post-publication roll back it replays. */
  const recoverWith = (quiesce) => recoverFiles({ files, store, durable, faults, logger, replay: (journal) => steps.undoPublished(journal, journal.failure, quiesce) })

  /**
   * Apply the failure policy of the journal's state; `halt` stops the loop in place (defer, forward, stop).
   * It works on the journal as it is on disk (review P2-9: an action may have journaled more before failing),
   * and undoes nothing before publication unless the disk pointer still names the source (review P1-1: a
   * rename that happened is a publication, whatever failed after it).
   */
  async function fail(stale, error) {
    if (error instanceof Crash) throw error
    const journal = await files.readJournal(stale.generation)
    const failure = { code: codeOf(error), at: journal.state }
    const policy = TRANSITIONS[journal.state]?.onFailure
    if (policy === ON_FAILURE.defer) {
      logger?.info?.(LOG.deferred, journal.sourceSessionId, error?.reason ?? failure.code)
      return { journal, halt: true }
    }
    logger?.warn(LOG.failed, journal.generation, journal.state, failure.code)
    if (policy === ON_FAILURE.forward) {
      // §2.8 layer 3: a late write to the old log never goes away by retrying; both logs are kept.
      return failure.code === CODE.lateWrite ? { journal: reportPaused(await writer.journal(journal, STATE.paused, { failure })) } : { journal, halt: true }
    }
    if (failure.code === CODE.searchDisabled && !searchOff) {
      searchOff = true
      logger?.warn(LOG.searchDisabled, failure.code)
    }
    if (policy === ON_FAILURE.rollBack) {
      if (await pointerSide(files, journal) === SIDE.source) return { journal: await steps.undo(journal, failure) }
      stop(failure.code)
      return { journal, halt: true }
    }
    return { journal: reportPaused(await steps.undoPublished(journal, failure)) }
  }

  /** The one LOG.paused line of a generation that ended paused. */
  function reportPaused(journal) {
    if (journal.state === STATE.paused) logger?.warn(LOG.paused, journal.generation, journal.failure?.code)
    return journal
  }

  /** Run the table from `journal` while `more(state)` holds; stops at a terminal state, a halt or close(). */
  async function drive(journal, more = () => true) {
    while (!closed && isRunning(journal) && more(journal.state)) {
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
   * A new generation over the live manager, when its row allows one and its log has new coverage. A
   * boundary whose generation failed and rolled back is retried only at the next boundary (§2.3), so a
   * deterministic failure does not restage archives on every model attempt; a crash's rollback (no
   * failure recorded) retries at once. The source is the session the pointer on disk names.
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
    const pointer = await files.readPointer()
    if (pointer?.sessionId !== live.id) return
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

  /** One job under the process lock: recovery's table first (in-process the manager may be live), then the table or a new generation. */
  const job = () => fence.exclusive(async () => {
    if (closed || searchOff) return
    const latest = await recoverWith((fn) => manager.quiesce(fn))
    if (latest?.state === STATE.paused) return
    if (isRunning(latest)) return drive(latest)
    return startNew(latest)
  })

  /** Run jobs one at a time; requests while one runs collapse into one rerun. A crash or an escaped failure stops the coordinator. */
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
        // Something the failure policy could not settle (recovery refused, a journal write failed): stop.
        logger?.warn(LOG.jobFailed, codeOf(error))
        stop(codeOf(error))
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
    } else if (armed?.sessionId === live.id && settles(event)) {
      armed = undefined
      notice()
    }
  }

  return Object.freeze({
    observe,
    notice,
    /**
     * §2.5 under the process lock, before any manager exists (a replayed roll back quiesces nothing). A refusal
     * fails closed and also stops this coordinator, so neither app ready nor a notice can advance it (review P1-2).
     */
    recover: () => fence.exclusive(() => recoverWith((fn) => fn({}))).catch((error) => {
      stop(codeOf(error instanceof Crash ? error.error : error))
      throw error instanceof Crash ? error.error : error
    }),
    resume: async () => { if (!closed) await schedule() },
    async close() {
      closed = true
      await running?.catch(() => {})
    },
  })
}
