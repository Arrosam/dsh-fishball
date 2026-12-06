/**
 * The RotationCoordinator (ARCHITECTURE.md §2.2, §2.3, §2.7, §2.8; blocks B6, T9): one job at a time runs the
 * step table HISTORY.transitions from the latest generation's state; every failure goes to recovery.js `settle`
 * (§2.10), the one reconcile restart uses too. A normal rotation, a deferred retry and a resumed generation run
 * the same loop.
 *
 * Every job holds the process lock from start to end and first settles against the pointer on disk (review P1-2,
 * P1-6), so a continuation never relies on a cached pointer and another process can never recover a generation
 * this one is still advancing. When settle refuses, the coordinator stops for the rest of the process with every
 * copy kept (`stop`).
 *
 * The fenced span (fenced → backed-up → successor-staged → published) runs inside the fence action, so
 * the old log stays leased and the manager quiesced until the pointer is published.
 */
import { randomUUID } from 'node:crypto'
import { newManagerSessionId } from '../manager/session.js'
import { HISTORY } from './constants.js'
import { settles } from './coverage.js'
import { createSteps } from './steps.js'
import { settle } from './recovery.js'
import { Crash, createWriter } from './writer.js'

const { state: STATE, transitions: TRANSITIONS, logCode: CODE, log: LOG, event: EVENT } = HISTORY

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
  const { files, store, manager, enabled, logger, faults, fence } = deps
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

  /**
   * §2.10's one reconcile on the durable `journal`, with the deps of the reverse body: `quiesce` for its flip (start-up
   * recovery quiesces nothing). `run` false only journals a roll back intent (the failure handler).
   */
  const settleWith = (journal, failure, run, quiesce) => settle({ files, store, writer, logger, flip: (reversed) => steps.flip(reversed, quiesce) }, journal, failure, run)
  const quiesceManager = (fn) => manager.quiesce(fn)

  /**
   * The failure handler: the action's failure goes to settle with the journal as it is on disk (I4, review P2-9),
   * which journals the decision (a roll back intent, a pause, the switch's own `published`) and the job halts; a
   * roll back runs from the job's own settle, never inside the quiesce it failed in.
   */
  async function fail(stale, error) {
    if (error instanceof Crash) throw error
    const code = codeOf(error)
    if (code === CODE.deferred) logger?.info?.(LOG.deferred, stale.sourceSessionId, error?.reason ?? code)
    else logger?.warn(LOG.failed, stale.generation, stale.state, code)
    if (code === CODE.searchDisabled && !searchOff) {
      searchOff = true
      logger?.warn(LOG.searchDisabled, code)
    }
    const journal = await files.readJournal(stale.generation)
    return settleWith(journal, { code, at: journal.state }, false)
  }

  /** Run the table from `journal` while `more(state)` holds; stops at a terminal state, a failure, a roll back intent or close(). */
  async function drive(journal, more = () => true) {
    while (!closed && isRunning(journal) && !journal.reverse && more(journal.state)) {
      const { action } = TRANSITIONS[journal.state]
      try {
        journal = await steps.actions[action](journal, (fenced) => drive(fenced, (state) => FENCED_SPAN.includes(state)))
      } catch (error) {
        return fail(journal, error)
      }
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

  /**
   * One job under the process lock: settle first (in-process the manager may be live), then the table or a new
   * generation; a roll back the failure handler journaled then runs through the same settle a restart would run (I5).
   */
  const job = () => fence.exclusive(async () => {
    if (closed || searchOff) return
    let latest = await settleWith(await files.latestJournal(), undefined, true, quiesceManager)
    if (latest?.state === STATE.paused) return
    latest = isRunning(latest) ? await drive(latest) : await startNew(latest)
    if (latest?.reverse && isRunning(latest)) await settleWith(latest, undefined, true, quiesceManager)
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
    recover: () => fence.exclusive(async () => settleWith(await files.latestJournal(), undefined, true, (fn) => fn({}))).catch((error) => {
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