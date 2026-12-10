/**
 * Startup recovery and the one reconcile (ARCHITECTURE.md §2.5, §2.10). session.start() awaits recover() before reading
 * the manager record, enabled or not; every job and its failure handler call the same `settle`, always on the durable
 * pointer and journal. When the pointer, journal, manifest or an object's content is uncertain every copy is kept:
 * `guardedRemove` is history trim's only destructive step.
 */
import { isDeepStrictEqual } from 'node:util'
import { HISTORY } from './constants.js'
import { HistoryError } from './errors.js'
import { Crash, createWriter, sameJournal } from './writer.js'
import { eventsDigest } from './session-store.js'

const { state: STATE, recovery: GROUP, logCode: CODE, rotation: { fault: FAULT }, event: EVENT, log: LOG } = HISTORY

/**
 * Whether a log accepted a write after `head` (§2.6, §2.8): any event but the session/end-seed a resume of
 * a staged log appends. Events are contiguous from seq 0, so seq is the index.
 */
export const acceptedWrite = (events, head) => events.slice(head + 1).some(({ type }) => type !== EVENT.endSeed)

/** Which session of the journal the pointer names: 'source', 'successor', or undefined (neither, unreadable). */
const SIDE = Object.freeze({ source: 'source', successor: 'successor' })
async function pointerSide(files, journal) {
  const pointer = await files.readPointer().catch(() => undefined)
  if (pointer?.sessionId === journal.sourceSessionId) return SIDE.source
  return pointer?.sessionId !== undefined && pointer.sessionId === journal.successor?.sessionId ? SIDE.successor : undefined
}

/** The codes of a guard's refusal: the generation pauses with every remaining copy kept (I2). */
const REFUSALS = Object.freeze([CODE.pointerUnknown, CODE.corrupt, CODE.notOwned, CODE.lateWrite])

export const BACKUP = Symbol('backup') // the backup as a guardedRemove target (a file, not a session)

/** The frozen content of each session a generation may delete (§2.10 Terms): `{sessionId, digest, head}`, head absent = the whole log. */
export const frozenOf = (journal) => ({
  source: { sessionId: journal.sourceSessionId, ...journal.frozen },
  successor: journal.successor && { sessionId: journal.successor.sessionId, digest: journal.successor.digest, head: journal.successor.stagedHead },
  archives: journal.archives.map(({ sessionId, digest }) => ({ sessionId, digest })),
})

/** Reject unless the session holds its frozen content (I1): readable, the journaled prefix digest, no later write unless `later`. */
export async function verify(store, { sessionId, digest, head }, later = false) {
  const events = await store.readCold(sessionId).catch(() => undefined)
  if (events === undefined || digest === undefined || eventsDigest(head === undefined ? events : events.slice(0, head + 1)) !== digest) throw new HistoryError(CODE.notOwned)
  if (!later && head !== undefined && acceptedWrite(events, head)) throw new HistoryError(CODE.lateWrite)
}

/** The manifest describes this journal's generation: its sessions, frozen head and archives (review-2 item 3). */
const agrees = (manifest, journal) => manifest.generation === journal.generation && manifest.previous === journal.sourceSessionId
  && manifest.current === journal.successor?.sessionId && manifest.frozenHead === journal.frozen?.head
  && isDeepStrictEqual(manifest.archives.map(({ sessionId, digest }) => [sessionId, digest]), journal.archives.map(({ sessionId, digest }) => [sessionId, digest]))

/**
 * I2: the only destructive step. Removes `target` (a frozenOf session, or BACKUP) only while, re-read under the delete's
 * own lease (the process lock for the backup), the durable journal is `journal`, the manifest (required forward) agrees,
 * the pointer names the keeper (forward: this generation's successor; else the source) and not the target, and the target
 * and the keeper's copies hold their frozen content. An absent session is already removed. `held`: the caller's lease.
 * Checked before the lease too, so a refusal is not hidden behind a lease the pointer's new owner holds.
 * @throws {HistoryError} one of REFUSALS; nothing is removed
 */
export async function guardedRemove({ files, store, writer }, journal, target, { forward = false, held } = {}) {
  const frozen = frozenOf(journal)
  const keeper = forward ? frozen.successor?.sessionId : journal.sourceSessionId
  const check = async () => {
    const [pointer, durable, manifest] = await Promise.all([
      files.readPointer().catch(() => undefined), files.readJournal(journal.generation).catch(() => undefined), files.readManifest(journal.generation).catch(() => null),
    ])
    if (!sameJournal(durable, journal) || manifest === null || (manifest === undefined ? forward : !agrees(manifest, journal))) throw new HistoryError(CODE.corrupt)
    if (pointer?.sessionId !== keeper || pointer.sessionId === target.sessionId || (forward && pointer.generation !== journal.generation)) throw new HistoryError(CODE.pointerUnknown)
    if (target !== BACKUP) await verify(store, target)
    // The keeper's copies: forward the successor and every archive; back the source's frozen prefix (it may resume).
    if (forward) for (const kept of [frozen.successor, ...frozen.archives]) await verify(store, kept)
    else if (journal.frozen !== undefined || journal.backup !== undefined) await verify(store, frozen.source, true)
  }
  if (target !== BACKUP && await store.stat(target.sessionId) === undefined) return
  await check()
  if (target !== BACKUP) return writer.durably(FAULT.remove + target.sessionId, () => store.remove(target.sessionId, check, held))
  await writer.durably(FAULT.backupRemoved, () => files.removeBackup(journal.generation))
}

/** Journal `planned` with the `all` or unverified archives unflagged, then remove those (§2.5 re-plan, §2.7 stale plan). */
export async function replan(deps, journal, all = false) {
  const stale = journal.archives.filter((archive) => all || !archive.verified)
  const planned = await deps.writer.journal(journal, STATE.planned, {
    archives: journal.archives.map((archive) => (stale.includes(archive) ? { sessionId: archive.sessionId, intent: true, digest: archive.digest } : archive)),
  })
  for (const { sessionId, digest } of stale) await guardedRemove(deps, planned, { sessionId, digest })
  return planned
}

const ACTION = Object.freeze({ keep: 'keep', replan: 'replan', reverse: 'reverse', publish: 'publish', pause: 'pause', unknown: 'unknown', interrupted: 'interrupted' }) // settle's (§2.10)

/** §2.10's settle table: what (intent, pointer side, state, failure) leads to. */
function decide({ state, reverse }, side, failure) {
  if (side === undefined) return ACTION.unknown
  if (reverse) return ACTION.reverse
  // A cleanup the guard refused keeps every copy, whichever side the pointer was moved to (I2).
  if (state === STATE.complete && REFUSALS.includes(failure?.code)) return ACTION.pause
  const early = GROUP.reuseArchives.includes(state)
  if (side === SIDE.source) {
    if (!early) return state === STATE.published || GROUP.rollBack.includes(state) ? ACTION.reverse : ACTION.interrupted
    if (failure === undefined) return [STATE.planned, STATE.archived].includes(state) ? ACTION.replan : ACTION.keep
    return failure.code === CODE.deferred || state === STATE.archiveVerified ? ACTION.keep : ACTION.reverse
  }
  if (state === STATE.successorStaged) return ACTION.publish
  if (!GROUP.forward.includes(state)) return ACTION.unknown
  if (failure === undefined) return ACTION.keep
  return state === STATE.complete ? ACTION.keep : ACTION.reverse
}

/** End the generation paused, every remaining copy kept (a journaled failure stays the reason); a source the pointer was
 * moved back to after publication names the manager now, so its retire is undone (nothing else moves). */
async function pause({ files, store, writer, logger }, journal, code) {
  logger?.warn(LOG.paused, journal.generation, code)
  if (GROUP.forward.includes(journal.state) && await pointerSide(files, journal) === SIDE.source) await writer.durably(FAULT.retire, () => store.restore(journal.sourceSessionId))
  return writer.journal(journal, STATE.paused, { failure: journal.failure ?? { code: Object.values(CODE).includes(code) ? code : CODE.stepFailed, at: journal.state } })
}

/** A state recovery cannot settle on its own: both sessions are kept and the manager is not started. */
async function refuse({ files, logger }, journal, code) {
  const pointerId = (await files.readPointer().catch(() => undefined))?.sessionId ?? null
  if (code === CODE.pointerUnknown) logger?.warn(LOG.pointerUnknown, journal.generation, pointerId)
  else logger?.warn(LOG.rollbackInterrupted, journal.generation, journal.state, pointerId, journal.sourceSessionId, journal.successor?.sessionId ?? null, files.paths(journal.generation).journal)
  throw new HistoryError(code)
}

/**
 * I5's reverse body, the same in process and after any restart: the intent, then (when `run`) the flip if the pointer
 * still names the successor, every owned object through the guard (absent ones skipped), then rolled-back.
 */
async function reverse(deps, journal, failure, run) {
  if (!journal.reverse) journal = await deps.writer.journal(journal, journal.state, { reverse: true, ...(failure === undefined || failure.code === CODE.deferred ? {} : { failure }) })
  if (!run) return journal
  if (await pointerSide(deps.files, journal) === SIDE.successor) {
    if (deps.flip === undefined) await refuse(deps, journal, CODE.rollbackInterrupted)
    try {
      await deps.flip(journal)
    } catch (error) {
      // A refused fence is retried by the next job; any other failure of the flip keeps both logs (paused).
      if (error instanceof Crash) throw error
      return error?.code === CODE.deferred ? journal : pause(deps, journal, error?.code)
    }
  }
  const { successor, archives } = frozenOf(journal)
  for (const owned of [successor, ...archives, BACKUP]) if (owned !== undefined) await guardedRemove(deps, journal, owned)
  return deps.writer.journal(journal, STATE.rolledBack)
}

/**
 * The one reconcile (§2.10) of start-up recovery, every job and the failure handler, on the durable `journal`. `run`
 * false only journals a roll back intent (the job's own settle runs it, outside any quiesce). A guard's refusal pauses.
 * @param {{files: object, store: object, writer?: object, faults?: Function, logger?: object, flip?: (journal: object) => Promise<void>}} deps
 * @throws {HistoryError} history-pointer-unknown or history-rollback-interrupted (no manager may be activated)
 */
export async function settle(deps, journal, failure, run = true) {
  if (journal === undefined || !Object.hasOwn(HISTORY.transitions, journal.state)) return journal
  deps = { ...deps, writer: deps.writer ?? createWriter(deps) }
  const side = await pointerSide(deps.files, journal)
  const action = decide(journal, side, failure)
  if (action === ACTION.keep) return journal
  if (action === ACTION.unknown || action === ACTION.interrupted) await refuse(deps, journal, action === ACTION.unknown ? CODE.pointerUnknown : CODE.rollbackInterrupted)
  if (failure === undefined) deps.logger?.info?.(LOG.recovered, journal.generation, journal.state, action)
  try {
    if (action === ACTION.replan) return await replan(deps, journal)
    if (action === ACTION.publish) return await deps.writer.journal(journal, STATE.published)
    if (action === ACTION.pause) return await pause(deps, journal, failure.code)
    return await reverse(deps, journal, failure, run)
  } catch (error) {
    if (!REFUSALS.includes(error?.code)) throw error
    return pause(deps, await deps.files.readJournal(journal.generation), error.code)
  }
}

/** §2.5: settle the latest generation (deps as settle's); resolves with its journal after recovery. */
export const recover = async (deps) => settle(deps, await deps.files.latestJournal())
