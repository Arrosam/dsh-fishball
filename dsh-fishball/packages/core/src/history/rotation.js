/**
 * The RotationCoordinator (ARCHITECTURE.md §2.0): one job at a time, under the process lock, settles the latest
 * generation against the pointer on disk, finishes a published one, or makes one attempt. An attempt is atomic until the
 * switch: planned in memory, committed inside one fence hold after one staging journal, abandoned otherwise; a later
 * attempt starts from scratch after a backoff. A crash or an unsettled failure stops the coordinator.
 */
import { randomUUID } from 'node:crypto'
import { newManagerSessionId } from '../manager/session.js'
import { HISTORY } from './constants.js'
import { settles } from './coverage.js'
import { Crash, createSteps, createWriter } from './steps.js'
import { settle } from './recovery.js'
import { codeOf } from './errors.js'
import { admit, deferred } from './fence.js'

const { state: STATE, logCode: CODE, log: LOG, event: EVENT, rotation: ROTATION } = HISTORY
const { retry: RETRY } = ROTATION

const defaultId = (prefix) => (prefix === undefined ? newManagerSessionId() : prefix + randomUUID())

/** `backoffMs` (test-only override of HISTORY.rotation.retry.backoffMs): the pause after an attempt that did not publish. */
export function createRotation(deps) {
  const { files, store, manager, registry, enabled, logger, faults, fence } = deps
  const now = deps.now ?? Date.now
  const backoffMs = deps.backoffMs ?? RETRY.backoffMs
  const writer = createWriter({ files, faults })
  const steps = createSteps({ ...deps, newId: deps.newId ?? defaultId, now, projections: deps.projections ?? (() => []), writer })
  let armed
  let running
  let again = false
  let closed = false
  let searchOff = false
  let rowAbsentLogged = false
  /** Consecutive attempts that ended without publication, and when the last one did (§2.0 bounded retries). */
  let skipped = 0
  let skippedAt

  /** A closing coordinator starts nothing durable: the attempt ends as a deferral (§2.0). */
  const open = () => { if (closed) throw deferred(ROTATION.defer.closed) }

  /** Nothing more in this process (a crash, close(), or an uncertain state): every copy stays as it is. */
  function stop(reason) {
    if (!closed) logger?.warn(LOG.stopped, reason)
    closed = true
  }

  /**
   * An attempt that ended before the switch (§2.0). A deferral before the staging journal leaves only a log line; any
   * other end is journaled `abandoned` (with its failure unless a deferral, so a failed boundary is not retried).
   */
  async function abandon(error, journal, base) {
    if (error instanceof Crash) throw error
    const code = codeOf(error)
    skipped += 1
    skippedAt = now()
    rearm(base.sourceSessionId)
    if (skipped % RETRY.warnEvery === 0) logger?.warn(LOG.starved, skipped)
    if (code === CODE.searchDisabled && !searchOff) {
      searchOff = true
      logger?.warn(LOG.searchDisabled, code)
    }
    const deferral = code === CODE.deferred
    if (deferral) logger?.info?.(LOG.deferred, base.sourceSessionId, error?.reason ?? code)
    if (deferral && journal === undefined) return
    const start = journal ?? { ...base, generation: await files.nextGeneration(await files.readPointer()), archives: [] }
    const ended = await writer.journal(start, STATE.abandoned, deferral ? {} : { failure: { code } })
    if (!deferral) logger?.warn(LOG.failed, ended.generation, code)
    // A compare-and-swap that found another pointer than ours (§2.5 I2, I5): nothing more starts in this process.
    if (error?.reason === ROTATION.moved && !deferral) stop(code)
  }

  /** Finish a published generation; a failure keeps it published for the next job (forward only). */
  async function finish(journal) {
    try {
      await steps.finish(journal)
    } catch (error) {
      if (error instanceof Crash) throw error
      logger?.warn(LOG.failed, journal.generation, codeOf(error))
    }
  }

  /** After a skipped attempt the manager's next settled model attempt notices again (§2.0: retried when it is quiet). */
  const rearm = (sessionId) => { armed = { sessionId } }

  /** Whether a new attempt may start on `live`: the row's service (§1.3), then the retry backoff (§2.0), which re-arms. */
  function admitted(live) {
    const allowed = enabled(live)
    if (allowed === undefined && !rowAbsentLogged) {
      rowAbsentLogged = true
      logger?.warn(LOG.rowAbsent, HISTORY.row.id)
    }
    if (allowed !== true) return false
    const waiting = skipped > 0 && now() - skippedAt < backoffMs
    if (waiting) rearm(live.id)
    return !waiting
  }

  /** One attempt over the live manager (§2.0). `latest` is the settled latest journal: a failed boundary is not retried. */
  async function attempt(latest) {
    const live = manager.live()
    if (live === undefined || !admitted(live)) return
    const pointer = await files.readPointer()
    if (pointer?.sessionId !== live.id) return
    const source = pointer.sessionId
    await live.whenIdle()
    const events = await store.readCold(source)
    const covered = await steps.coverageOf(source, events)
    if (covered === undefined) return
    const base = { version: HISTORY.journalVersion, sourceSessionId: source, trigger: { compactionId: covered.boundary.compactionId, endSeq: covered.boundary.endSeq } }
    if (latest?.failure !== undefined && latest.trigger.compactionId === base.trigger.compactionId) return
    const prior = latest?.state === STATE.abandoned ? latest : undefined
    let journal
    let lease
    try {
      const plan = await steps.plan(source, events, covered, prior)
      await admit(registry, source)
      journal = await manager.quiesce(() => fence.hold(source, plan.head, async ({ events: frozen, keep }) => {
        // Quiet means unchanged: the frozen log is the planned one (append-only: the same head) and chat.json the source.
        const expected = await files.readPointer()
        if (frozen.at(-1).seq !== plan.head) throw deferred(ROTATION.defer.head)
        if (expected?.sessionId !== source) throw deferred(ROTATION.moved)
        open()
        journal = await steps.record(plan, expected, prior)
        const published = await steps.commit(journal, plan, expected, open)
        // §2.5 Locks: the published source stays leased until the job ends.
        lease = keep()
        return published
      }))
    } catch (error) {
      return abandon(error, journal, base)
    }
    skipped = 0
    try {
      // On close() the generation stays published and the next start finishes it forward (§2.0 settle).
      if (!closed) await finish(journal)
    } finally {
      try { await lease?.release() } catch (error) { logger?.warn(LOG.leaseRelease, error?.name ?? String(error)) }
    }
  }

  const settleLatest = async () => settle({ files, writer, logger, late: steps.late }, await files.latestJournal())

  /** One job under the process lock: settle first, then finish a published generation or make one attempt. */
  const job = () => fence.exclusive(async () => {
    if (closed || searchOff) return
    const latest = await settleLatest()
    if (closed) return
    await (latest?.state === STATE.published ? finish(latest) : attempt(latest))
  })

  /** Run jobs one at a time; requests while one runs collapse into one rerun. A crash or an escaped failure stops the coordinator. */
  function schedule() {
    again = true
    running ??= (async () => {
      try {
        while (again && !closed) {
          again = false
          await job()
        }
      } catch (error) {
        if (error instanceof Crash) {
          stop(codeOf(error.error))
          throw error.error
        }
        // Something the failure policy could not settle (a journal refusal, a host read): stop.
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
    /** §2.0 settle under the process lock, before any manager exists. An error also stops the coordinator. */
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