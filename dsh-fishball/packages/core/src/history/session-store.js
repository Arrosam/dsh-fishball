/**
 * SessionStore (ARCHITECTURE.md §1.2): the only history module that touches DSH's session persistence and workspace
 * registry. It only adds and reads sessions (§2.5 I1). Services are read through `ctx.get` at each call, so a replaced
 * or later-loaded service is used; the projection cache is optional, as for the importer.
 */
import { createHash } from 'node:crypto'
import { KNOWN_SESSION_EVENT_TYPES, SESSION_FORMAT_VERSION, Session } from '@deepseek-ai/dsh-session'
import { restoreReleasedV4Artifact } from '@deepseek-ai/dsh-session-format-v3-to-v4'
import { HISTORY } from './constants.js'
import { HistoryError } from './errors.js'

const { logCode, services } = HISTORY

/** A refusal is history's one error type, also exported as HistoryStoreError, the name callers and tests use. */
const storeError = (code, cause) => new HistoryError(code, undefined, cause)
export { HistoryError as HistoryStoreError }

/** JSON with object keys sorted, so equal content gives equal text whatever key order a reader returns. */
const canonical = (value) => JSON.stringify(value, (_key, item) => (item !== null && typeof item === 'object' && !Array.isArray(item)
  ? Object.fromEntries(Object.entries(item).sort(([a], [b]) => (a < b ? -1 : 1)))
  : item))

/** A log's content digest (HISTORY.digest): stage's idempotence test, and the journal's and manifest's digests. */
export const eventsDigest = (events) => createHash(HISTORY.digest.algorithm).update(canonical(events)).digest(HISTORY.digest.encoding)

async function refuse(code, fn) {
  try {
    return await fn()
  } catch (error) {
    throw storeError(code, error)
  }
}

export class SessionStore {
  constructor(ctx) {
    this.ctx = ctx
  }

  get #persistence() { return this.ctx.get(services.sessionPersistence) }
  get #workspaces() { return this.ctx.get(services.workspaceRegistry) }

  /**
   * Write one complete session cold, or accept an equal one already stored (a retry after a crash). DSH's stored-V4
   * validation and `Session.create` both run before any write (G0-2: `Session.create` alone accepted a log the stored
   * reader refused, and one unreadable stored log made EVERY content search of the profile fail); then the chat
   * importer's writer (importer.ts writeSession) and the workspace membership.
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
   * The stored log, from persistence only: DSH's session query prefers a live session's memory, which can differ from
   * the durable copy the ownership checks rely on. A live session is flushed first, else an unflushed tail read right
   * after the triggering attempt would hide the boundary (the T9 flake).
   */
  async readCold(id) {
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

  stat(id) {
    return this.#persistence.stat(id)
  }
}
