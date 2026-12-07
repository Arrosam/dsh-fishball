/**
 * The RotationCoordinator (ARCHITECTURE.md §2.3, §2.4): one job at a time, under the process lock, settles the latest
 * generation against the pointer on disk, then runs HISTORY.transitions. The fenced span runs inside the fence action,
 * so the old log stays leased and the manager quiesced until publication. When settle refuses, the coordinator stops.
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
const FENCED_SPAN = HISTORY.recovery.fenced

const isRunning = (journal) => journal !== undefined && Object.hasOwn(TRANSITIONS, journal.state)
const defaultId = (prefix) => (prefix === undefined ? newManagerSessionId() : prefix + randomUUID())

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

  const settleWith = (journal, failure) => settle({ files, writer, logger, late: steps.late }, journal, failure)

  /**
   * The failure handler: any failure but a deferral goes to settle with the journal on disk. A deferral journals nothing
   * before the fence; inside the fenced span it goes back to archive-verified and is thrown on, so the fence action ends
   * the job and the next one fences again in this generation (its verified archives and an equal successor reused).
   */
  async function fail(stale, error) {
    if (error instanceof Crash) throw error
    const code = codeOf(error)
    if (code === CODE.deferred) {
      if (FENCED_SPAN.includes(stale.state)) {
        await writer.journal(await files.readJournal(stale.generation), STATE.archiveVerified)
        throw error
      }
      logger?.info?.(LOG.deferred, stale.sourceSessionId, error?.reason ?? code)
      return stale
    }
    logger?.warn(LOG.failed, stale.generation, stale.state, code)
    if (code === CODE.searchDisabled && !searchOff) {
      searchOff = true
      logger?.warn(LOG.searchDisabled, code)
    }
    const journal = await files.readJournal(stale.generation)
    const settled = await settleWith(journal, { code, at: journal.state })
    // A compare-and-swap that found another pointer than ours (§2.5 I2, I5): nothing more starts in this process.
    if (error?.reason === HISTORY.rotation.moved && settled?.state !== STATE.published) stop(code)
    return settled
  }

  /**
   * Run the table from `journal` while `more(state)` holds. The fenced span runs only inside the fence action: left there,
   * the job ends and the next one fences again, never publishing without the fence (§2.3 Deferrals).
   */
  async function drive(journal, more = (state) => !FENCED_SPAN.includes(state)) {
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
   * A new generation over the live manager (§2.3 Trigger). A boundary whose generation rolled back (always with its
   * failure) is not retried, so a deterministic failure does not restage archives on every model attempt.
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

  const settleLatest = async () => settleWith(await files.latestJournal())

  /** One job under the process lock: settle first (in-process the manager may be live), then the table or a new generation. */
  const job = () => fence.exclusive(async () => {
    if (closed || searchOff) return
    const latest = await settleLatest()
    if (closed) return
    await (isRunning(latest) ? drive(latest) : startNew(latest))
  })

  /** Run jobs one at a time; requests while one runs collapse into one rerun. A crash or an escaped failure stops the coordinator. */
  function schedule() {
    again = true
    running ??= (async () => {
      try {
        while (again && !closed) {
          again = false
          // A lease kept past the fence lives only within its job (§2.5 Locks): every job end gives it back.
          try { await job() } finally { await steps.releaseAll() }
        }
      } catch (error) {
        if (error instanceof Crash) {
          stop(codeOf(error.error))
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
    /** §2.4 under the process lock, before any manager exists. A refusal also stops the coordinator, so nothing advances it. */
    recover: () => fence.exclusive(settleLatest).catch((error) => {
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
