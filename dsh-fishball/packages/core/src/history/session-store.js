/**
 * SessionStore (ARCHITECTURE.md §2.2; block B2): the only history module that touches DSH's session
 * persistence, session query and workspace registry. It serves both archives and the successor.
 *
 * - stage: DSH's stored-V4 validation and `Session.create` first, then the chat importer's writer
 *   (dsh-deepseek-chat-import importer.ts writeSession: create → append → flush → close, the projection
 *   cache's cold snapshot) and the workspace membership. G0-2: `Session.create` alone accepted a log the
 *   stored reader refused, and one unreadable stored log made EVERY content search of the profile fail, so
 *   nothing is written before both checks pass.
 * - remove (Q3, owner 2026-12-06: delete directly): DSH has no delete API; G0-5 showed that removing the
 *   session's own folder under its write lease leaves `list`, `stat` and content search consistent. The
 *   caller decides when (only after `complete` and a verified successor); this module only refuses to
 *   delete anything but one jsonl session's own folder.
 *
 * Services are read through `ctx.get` at each call (HISTORY.services names), as session.js does, so a
 * service that is replaced or loads later is used. The projection cache is optional, as for the importer.
 */
import fs from 'node:fs/promises'
import path from 'node:path'
import { createHash } from 'node:crypto'
import { KNOWN_SESSION_EVENT_TYPES, SESSION_FORMAT_VERSION, Session } from '@deepseek-ai/dsh-session'
import { restoreReleasedV4Artifact } from '@deepseek-ai/dsh-session-format-v3-to-v4'
import { HISTORY } from './constants.js'
import { HistoryError } from './errors.js'

const { logCode, services } = HISTORY

/**
 * A refusal of this module: history's one error type (errors.js, B4), so the coordinator records every
 * module's failure the same way. `code` is one of HISTORY.logCode, `cause` the host's error when there is
 * one. Exported under B2's name too, which the store's callers and tests use.
 */
const storeError = (code, cause) => new HistoryError(code, undefined, cause)
export { HistoryError as HistoryStoreError }

/** JSON with object keys sorted, so equal content gives equal text whatever key order a reader returns. */
const canonical = (value) => JSON.stringify(value, (_key, item) => (item !== null && typeof item === 'object' && !Array.isArray(item)
  ? Object.fromEntries(Object.entries(item).sort(([a], [b]) => (a < b ? -1 : 1)))
  : item))

/** A log's content digest (HISTORY.digest): stage's idempotence test, and the journal's and manifest's digests. */
export const eventsDigest = (events) => createHash(HISTORY.digest.algorithm).update(canonical(events)).digest(HISTORY.digest.encoding)

/** Run `fn`; any failure becomes a HistoryStoreError with `code`. */
async function refuse(code, fn) {
  try {
    return await fn()
  } catch (error) {
    throw storeError(code, error)
  }
}

export class SessionStore {
  /** @param {{get(name: string): any}} ctx  a Cordis context (or any `get`) composing HISTORY.services */
  constructor(ctx) {
    this.ctx = ctx
  }

  get #persistence() { return this.ctx.get(services.sessionPersistence) }
  get #workspaces() { return this.ctx.get(services.workspaceRegistry) }

  /**
   * Write one complete session cold, or accept an equal one already stored (a retry after a crash).
   * @param {{id: string, cwd: string, createdAt: number, agentPreset?: string}} header  completed with the
   *   format version and HISTORY.storedHeader, which always win
   * @param {object[]} events  contiguous from seq 0
   * @throws {HistoryStoreError} logCode.invalidLog before anything is written; logCode.idConflict when the id
   *   holds another or an unreadable log
   */
  async stage(header, events) {
    const stored = { ...header, version: SESSION_FORMAT_VERSION, ...HISTORY.storedHeader }
    await refuse(logCode.invalidLog, () => {
      restoreReleasedV4Artifact(structuredClone({ header: stored, inheritedEventCount: 0, events }), KNOWN_SESSION_EVENT_TYPES)
      Session.create(stored.id, structuredClone(events), stored)
    })
    const existing = await this.#persistence.stat(stored.id)
    if (existing === undefined) await this.#write(stored, events)
    else await this.#assertSame(existing, stored, events)
    await (await this.#workspaces.create(stored.cwd)).attachSession(stored.id)
  }

  async #write(stored, events) {
    // `stat` misses an id whose stored header is unreadable, but `create` still refuses it: that id is taken.
    const handle = await this.#persistence.create(stored).catch((error) => {
      throw error?.name === HISTORY.hostError.exists ? storeError(logCode.idConflict, error) : error
    })
    try {
      await handle.append(events)
      await handle.flush()
    } finally {
      await handle.close()
    }
    this.ctx.get(services.projectionCache)?.coldSnapshot(stored, 0, events)
  }

  /** An existing session is accepted only with the same header fields and the same events. */
  async #assertSame(existing, stored, events) {
    const read = await refuse(logCode.idConflict, () => this.readCold(stored.id))
    const sameHeader = Object.entries(stored).every(([key, value]) => existing.header[key] === value)
    if (!sameHeader || eventsDigest(read) !== eventsDigest(events)) throw storeError(logCode.idConflict)
  }

  /**
   * The stored log, read from persistence only (review P1-3): DSH's session query prefers a live session's
   * memory, which can differ from the durable copy a deletion relies on. A live session is flushed first.
   */
  async readCold(id) {
    // A live session's buffered events reach storage first (DSH's "consumers that flush themselves before
    // reading storage"): the manager's own log is read at a trigger right after the settled attempt that
    // fired it, and an unflushed tail would hide that boundary (the T9 flake: no rotation started).
    const sessions = this.ctx.get(services.sessions)
    const live = sessions?.get?.(id)
    if (live !== undefined) await sessions.flush(live)
    const handle = await this.#persistence.open(id, HISTORY.readAccess)
    try {
      return (await handle.read()).events
    } finally {
      await handle.close()
    }
  }

  /** The session's write lease: refused (SessionAlreadyOwnedError) while another writer, a resume or another process holds it (G0-6). */
  async lease(id) {
    const handle = await this.#persistence.open(id, HISTORY.leaseAccess)
    // close() is idempotent (dsh-session-persistence), so a double release on an error path is harmless.
    return { release: () => handle.close() }
  }

  /** @returns the persistence snapshot, or undefined when no such session is stored */
  stat(id) {
    return this.#persistence.stat(id)
  }

  /**
   * Hide the old manager from normal lookup and resume: archived first (DSH's archived gate blocks its model
   * steps from then on), then out of its workspace. Both host calls are idempotent.
   */
  async retire(id) {
    await this.#workspaces.archiveSession(id)
    await this.#detach(await this.stat(id))
  }

  /**
   * Undo retire (B6, a rollback after publication): out of the archive set first, then back in the
   * workspace over its cwd. Both host calls are idempotent.
   */
  async restore(id) {
    await this.#workspaces.unarchiveSession(id)
    const cwd = (await this.stat(id))?.header.cwd
    if (cwd !== undefined) await (await this.#workspaces.create(cwd)).attachSession(id)
  }

  /**
   * Delete one stored session's folder under its write lease; nothing to do when it is already gone.
   * `guard()` (T9 §2.8 layer 3) runs under that lease before anything is detached or deleted, so no write
   * can land between its check and the delete; a rejection leaves the session untouched. `held` is a lease of
   * this session the caller already holds (the rotation's kept one); it is used instead and released here.
   */
  async remove(id, guard, held) {
    const snapshot = await this.stat(id)
    if (snapshot === undefined) return
    const { location } = snapshot
    const folder = location === undefined ? undefined : path.dirname(location.path)
    // A destructive delete: only the jsonl backend's per-session folder, which is named by the id.
    if (location?.kind !== HISTORY.removableLocation || path.basename(folder) !== id) throw storeError(logCode.removeRefused)
    const lease = held ?? await this.lease(id)
    try {
      await guard?.()
      await this.#detach(snapshot)
      await fs.rm(folder, { recursive: true, force: true })
    } finally {
      await lease.release()
    }
  }

  /** Leave the workspace over the session's cwd, when one owns it. */
  async #detach(snapshot) {
    const cwd = snapshot?.header.cwd
    if (cwd === undefined) return
    await (await this.#workspaces.resolveByPath(cwd))?.detachSession(snapshot.header.id)
  }
}
