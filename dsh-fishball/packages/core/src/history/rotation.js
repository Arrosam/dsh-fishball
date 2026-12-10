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
 * the old log stays leased and the manager quiesced until the pointer is published; `finish` then reopens the
 * successor and moves the references (state `done`). Nothing is ever deleted (§2.10 I1).
 */
import { randomUUID } from 'node:crypto'
import { newManagerSessionId } from '../manager/session.js'
import { HISTORY } from './constants.js'
import { settles } from './coverage.js'
import { createSteps } from './steps.js'
import { settle } from './recovery.js'
import { codeOf } from './errors.js'
import { Crash, createWriter } from './writer.js'

const { state: STATE, transitions: TRANSITIONS, logCode: CODE, log: LOG, event: EVENT } = HISTORY

/** States whose actions run under the fence (§2.3: between the lease and the pointer's publication). */
const FENCED_SPAN = Object.freeze([STATE.fenced, STATE.backedUp, STATE.successorStaged])

const isRunning = (journal) => journal !== undefined && Object.hasOwn(TRANSITIONS, journal.state)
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
   * §2.10's one reconcile on the durable `journal`, with the ways back after publication: `quiesce` for the flip
   * (start-up recovery quiesces nothing).
   */
  const settleWith = (journal, failure, quiesce) => settle({
    files, writer, logger,
    flip: (current, why) => steps.flip(current, why, quiesce),
    // The pointer names the source after publication: something else moved it (or a flip crashed after its switch).
    // Under the quiesce, so a live manager left on the successor follows the disk when it ends; then everything has
    // followed the disk and no new rotation starts in this process (§2.10 I5).
    back: async (current, why) => {
      const settled = await quiesce(() => steps.back(current, why))
      stop(CODE.pointerMoved)
      return settled
    },
    late: (current) => steps.late(current, quiesce),
    flip: (current, why) => steps.flip(current, why, quiesce),
    // The pointer names the source after publication: something else moved it (or a flip crashed after its switch).
    // Under the quiesce, so a live manager left on the successor follows the disk when it ends; then everything has
    // followed the disk and no new rotation starts in this process (§2.10 I5).
    back: async (current, why) => {
      const settled = await quiesce(() => steps.back(current, why))
      stop(CODE.pointerMoved)
      return settled
    },
  }, journal, failure)
  const quiesceManager = (fn) => manager.quiesce(fn)

  /**
   * The failure handler: a deferral journals nothing (the next notice retries); any other failure goes to settle with
   * the journal as it is on disk. A failure after publication happens in `finish`, outside any quiesce, so its flip
   * never waits on the quiesce it failed in.
   */
  async function fail(stale, error) {
    if (error instanceof Crash) throw error
    const code = codeOf(error)
    if (code === CODE.deferred) {
    const settled = await settleWith(journal, { code, at: journal.state }, quiesceManager)
    // A compare-and-swap that found another pointer (§2.10 I2, I5): nothing more starts in this process.
    if (error?.reason === HISTORY.rotation.moved) stop(code)
    return settled
      return stale
    }
    logger?.warn(LOG.failed, stale.generation, stale.state, code)
    if (code === CODE.searchDisabled && !searchOff) {
      searchOff = true
      logger?.warn(LOG.searchDisabled, code)
    }
    const journal = await files.readJournal(stale.generation)
    const settled = await settleWith(journal, { code, at: journal.state }, quiesceManager)
    // A compare-and-swap that found another pointer (§2.10 I2, I5): nothing more starts in this process.
    if (error?.reason === HISTORY.rotation.moved) stop(code)
    return settled
    // A compare-and-swap that found another pointer (§2.10 I2, I5): nothing more starts in this process.
    if (error?.reason === HISTORY.rotation.moved) stop(code)
    return settled
  }

  /** Run the table from `journal` while `more(state)` holds; stops at a terminal state, a failure or close(). */
  async function drive(journal, more = () => true) {
    while (!closed && isRunning(journal) && more(journal.state)) {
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
    if (closed || latest?.state === STATE.paused) return
    if (covered === undefined) return
    const { compactionId, endSeq } = covered.boundary
    if (latest?.failure !== undefined && latest.trigger.compactionId === compactionId) return
    const journal = await writer.journal({
      version: HISTORY.journalVersion, generation: await files.nextGeneration(pointer), sourceSessionId: pointer.sessionId,
      trigger: { compactionId, endSeq }, archives: [],
    }, STATE.pending)
    return drive(journal)
  }

  /** One job under the process lock: settle first (in-process the manager may be live), then the table or a new generation. */
    if (closed || latest?.state === STATE.paused) return
    if (closed || searchOff) return
    const latest = await settleWith(await files.latestJournal(), undefined, quiesceManager)
    if (latest?.state === STATE.paused) return
    await (isRunning(latest) ? drive(latest) : startNew(latest))
          stop(codeOf(error.error))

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
          stop(codeOf(error.error))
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

  // The manager followed chat.json back to the source by itself (§2.10 I5): a job moves the references after it.
  manager.onMoved?.(() => notice())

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
  // The manager followed chat.json back to the source by itself (§2.10 I5): a job moves the references after it.
  manager.onMoved?.(() => notice())

    }
  }

  return Object.freeze({
    observe,
    notice,
    /**
     * §2.5 under the process lock, before any manager exists (a replayed roll back quiesces nothing). A refusal
     * fails closed and also stops this coordinator, so neither app ready nor a notice can advance it (review P1-2).
     */
    recover: () => fence.exclusive(async () => settleWith(await files.latestJournal(), undefined, (fn) => fn({}))).catch((error) => {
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