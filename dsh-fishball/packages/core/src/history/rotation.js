/**
 * The RotationCoordinator (ARCHITECTURE.md §2.0): one job at a time settles the latest generation against the pointer on
 * disk, finishes a published one, or makes one attempt, holding the process lock only for those durable sections. An
 * attempt is atomic until the switch: planned in memory, committed inside one fence hold after one staging journal,
 * settled by §2.0's table otherwise; a later attempt starts from scratch after a backoff. A crash or an unsettled
 * failure stops the coordinator.
 */
import { randomUUID } from 'node:crypto'
import { setTimeout as sleep } from 'node:timers/promises'
import { newManagerSessionId } from '../manager/session.js'
import { HISTORY } from './constants.js'
import { settles } from './coverage.js'
import { Crash, createSteps, createWriter } from './steps.js'
import { settle } from './recovery.js'
import { codeOf } from './errors.js'
import { admit, deferred } from './fence.js'

const { state: STATE, logCode: CODE, log: LOG, event: EVENT, rotation: ROTATION } = HISTORY
const { retry: RETRY, recover: RECOVER } = ROTATION

/** Whether two latest journals are the same write: generation, state and updatedAt (undefined: none yet). */
const sameJournal = (a, b) => a?.generation === b?.generation && a?.state === b?.state && a?.updatedAt === b?.updatedAt

const defaultId = (prefix) => (prefix === undefined ? newManagerSessionId() : prefix + randomUUID())

/**
 * `thresholdBytes()`: the stored-log size above which an attempt switches (history/config.js HISTORY_SIZE).
 * `backoffMs` (test-only override of HISTORY.rotation.retry.backoffMs): the pause after an attempt that did not publish;
 * `recoverBackoffMs` (test-only override of HISTORY.rotation.recover.backoffMs): recover()'s pause after a busy lock.
 */
export function createRotation(deps) {
  const { files, store, manager, registry, enabled, thresholdBytes, logger, faults, fence } = deps
  const now = deps.now ?? Date.now
  const backoffMs = deps.backoffMs ?? RETRY.backoffMs
  const recoverBackoffMs = deps.recoverBackoffMs ?? RECOVER.backoffMs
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
   * A deferral because the process lock stayed busy (fence.exclusive): another holder's durable section. Only
   * withFileLock's timeout counts, a plain Error; a file-system failure (it carries its errno code) is no contention and
   * fails as before (recover() rejects: fail closed).
   */
  const lockBusy = (error) => codeOf(error) === CODE.deferred && error?.reason === ROTATION.defer.lock && error.cause?.code === undefined

  /** `fn` under the process lock; undefined when the lock stays busy (what `fn` would write is left for the next settle). */
  async function unlessBusy(fn) {
    try {
      return await fence.exclusive(fn)
    } catch (error) {
      if (lockBusy(error)) return undefined
      throw error
    }
  }

  /**
   * An attempt that did not publish (§2.0). `journal` is its staging journal as concluded, undefined before it: a
   * deferral before it leaves only a log line, a failure before it is journaled `abandoned` with its failure (so a
   * failed boundary is not retried).
   */
  async function abandon(error, base, journal) {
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
    const ended = journal ?? await decline(base, code)
    if (!deferral && ended !== undefined) logger?.warn(LOG.failed, ended.generation, code)
    // A compare-and-swap that found another pointer than ours (§2.5 I2, I5): nothing more starts in this process.
    if (error?.reason === ROTATION.moved && !deferral) stop(code)
  }

  /** A plan declined before any id exists: one `abandoned` journal with its failure and no ids; undefined when the lock is busy. */
  const decline = (base, code) => unlessBusy(async () => writer.journal({ ...base, generation: await files.nextGeneration(await files.readPointer()), archives: [] }, STATE.abandoned, { failure: { code } }))

  /**
   * The attempt's own journal after its commit ended in an error, by §2.0 settle's table on the journal and chat.json
   * as on disk, under the lock: chat.json naming the successor (a switch that took effect, then an error such as the
   * pointer lock's clean-up) publishes it, so a switched pointer is always rebound; anything else abandons it, with the
   * failure unless a deferral. Undefined when the lock is busy: the staging journal stays for the next settle.
   */
  function conclude(staged, error) {
    const code = codeOf(error)
    return unlessBusy(async () => settle(settleDeps, await files.readJournal(staged.generation), code === CODE.deferred ? undefined : { code }))
  }

  /** Finish a published generation; a failure keeps it published for the next job (forward only). */
  async function finish(journal) {
    try {
      await steps.finish(journal)
    } catch (error) {
      if (error instanceof Crash) throw error
      logger?.warn(LOG.failed, journal.generation, codeOf(error))
      // Another holder's durable section: the successor's next settled attempt retries it, as after a busy settle.
      if (lockBusy(error)) rearm(journal.successor.sessionId)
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
    // Outside the process lock (§2.5 Locks): the manager may stay busy for long, and a start-up settle in this process
    // (core reloaded while this job waits) or in another one must not wait for it.
    await live.whenIdle()
    // HISTORY-SIZE (owner, 2026-12-09): only a stored log larger than the threshold switches; a smaller one stays the
    // manager, and the next completed compaction asks again. Flushed first, so the size covers the compaction; checked
    // before the log is read, since below the threshold (the usual case) the whole log need not be decoded. A size DSH
    // does not report (absent) is not larger; a failing stat stops the coordinator like any host read.
    await store.flush(source)
    if (!((await store.stat(source))?.sizeBytes > thresholdBytes())) return
    const events = await store.readCold(source)
    const covered = await steps.coverageOf(source, events)
    if (covered === undefined) return
    const base = { version: HISTORY.journalVersion, sourceSessionId: source, trigger: { compactionId: covered.boundary.compactionId, endSeq: covered.boundary.endSeq } }
    if (latest?.failure !== undefined && latest.trigger.compactionId === base.trigger.compactionId) return
    const prior = latest?.state === STATE.abandoned ? latest : undefined
    let staged
    let concluded
    let journal
    let lease
    try {
      try {
        const plan = await steps.plan(source, events, covered, prior)
        open()
        await admit(registry, source)
        journal = await manager.quiesce(() => fence.hold(source, plan.head, async ({ events: frozen, keep }) => {
          // Quiet means unchanged: the frozen log is the planned one (append-only: the same head), chat.json the source
          // and the latest journal the one this job settled (the lock was free in between: another coordinator may write).
          const expected = await files.readPointer()
          if (frozen.at(-1).seq !== plan.head) throw deferred(ROTATION.defer.head)
          if (expected?.sessionId !== source) throw deferred(ROTATION.moved)
          if (!sameJournal(await files.latestJournal(), latest)) throw deferred(ROTATION.defer.journal)
          open()
          staged = await steps.record(plan, expected, prior)
          let published
          try {
            published = await steps.commit(staged, plan, expected, open)
          } catch (error) {
            if (error instanceof Crash) throw error
            // Concluded inside this hold, so no other coordinator settles the staging journal first (losing the failure).
            concluded = await conclude(staged, error)
            if (concluded.state !== STATE.published) throw error
            published = concluded
          }
          // §2.5 Locks: the published source stays leased until the job ends.
          lease = keep()
          return published
        }))
      } catch (error) {
        if (error instanceof Crash) throw error
        // An error after the hold's commit (the process lock's own clean-up) is concluded here, from the disk.
        journal = concluded ?? (staged && await conclude(staged, error))
        if (journal?.state !== STATE.published) return await abandon(error, base, journal ?? staged)
      }
      skipped = 0
      // On close() the generation stays published and the next start finishes it forward (§2.0 settle).
      if (!closed) await finish(journal)
    } finally {
      try { await lease?.release() } catch (error) { logger?.warn(LOG.leaseRelease, error?.name ?? String(error)) }
    }
  }

  const settleDeps = { files, writer, logger, late: steps.late }
  const settleLatest = async () => settle(settleDeps, await files.latestJournal())

  /**
   * One job: settle first under the process lock, then finish a published generation or make one attempt, each taking
   * the lock only for its durable sections (§2.5 Locks). A busy lock ends the job; the next settled attempt notices again.
   */
  async function job() {
    if (closed || searchOff) return
    let latest
    try {
      latest = await fence.exclusive(settleLatest)
    } catch (error) {
      if (!lockBusy(error)) throw error
      const live = manager.live()
      if (live !== undefined) rearm(live.id)
      logger?.info?.(LOG.deferred, live?.id, error.reason)
      return
    }
    if (closed) return
    await (latest?.state === STATE.published ? finish(latest) : attempt(latest))
  }

  /**
   * §2.0 settle under the process lock, before any manager exists. A busy lock (a closing coordinator's commit after a
   * core reload, another process) is retried, then left to the first job: it never refuses the manager. Any other
   * error stops the coordinator and rejects (fail closed).
   */
  async function recover() {
    for (let tries = 1; ; tries += 1) {
      try {
        return await fence.exclusive(settleLatest)
      } catch (error) {
        if (!lockBusy(error)) {
          const cause = error instanceof Crash ? error.error : error
          stop(codeOf(cause))
          throw cause
        }
        if (closed) return undefined
        if (tries >= RECOVER.tries) return logger?.warn(LOG.recoverBusy, tries)
        await sleep(recoverBackoffMs)
      }
    }
  }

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
    recover,
    resume: async () => { if (!closed) await schedule() },
    async close() {
      closed = true
      await running?.catch(() => {})
    },
  })
}