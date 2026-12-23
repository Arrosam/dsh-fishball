/**
 * Watch v2 domain migration. The stored v1 board is copied beside the store with a byte-for-byte
 * check before the first v2 write (the version restamp); legacy arms, tasks, sessions, hooks and
 * the v3.2 migration stamp are left untouched. A failure leaves the board unavailable.
 */
import { copyFile, readFile } from 'node:fs/promises'
import { constants as fsConstants } from 'node:fs'
import path from 'node:path'
import { HOST } from '../constants/host.js'
import { STORE, WATCH_MIGRATION } from '../constants/persistence.js'
import { CODE } from '../constants/transitions.js'
import { isRecord, refusal } from '../input.js'
import { WATCH_DOMAIN, WATCH_SCHEMA_VERSION } from './constants.js'

const unavailable = (cause) => refusal(CODE.unavailable, undefined, cause)

export const watchBackupName = (at) => WATCH_MIGRATION.backup(STORE.domain, at)

/** Read-model classification of one task: scheduled v2 or legacy watching arm. */
export const classifyWatchModel = (task) => (task?.kind === 'watching' && task?.watch?.schema === WATCH_SCHEMA_VERSION
  ? WATCH_DOMAIN.scheduledModel : WATCH_DOMAIN.legacyModel)

/** Copies `source`, whose bytes the caller read, to a new file; a copy that does not read back identical is refused. */
export async function copyVerified(source, backup, bytes) {
  // Never over an earlier backup.
  await copyFile(source, backup, fsConstants.COPYFILE_EXCL)
  if (!(await readFile(backup)).equals(bytes)) throw unavailable()
}

const profileHome = (ctx) => {
  const context = typeof ctx?.get === 'function' ? ctx.get(HOST.profileContext) : ctx?.[HOST.profileContext]
  const home = context?.home
  return typeof home === 'string' && path.isAbsolute(home) ? home : undefined
}

const boardFile = (home) => path.join(home, STORE.directory, STORE.domain + STORE.extension)
/** The stored board copied beside itself as `name`; it throws when that cannot be done. */
export async function backUpBoard(ctx, name) {
  const home = profileHome(ctx)
  if (home === undefined) throw unavailable()
  const source = boardFile(home)
  await copyVerified(source, path.join(path.dirname(source), name), await readFile(source))
}

/**
 * On the first start of the v2 code over a stored v1 board: write a byte-checked .bak beside it,
 * then restamp the domain file to version 2 without changing the document. No stored file means a
 * fresh board (the first normal write stamps v2); a v2 file is left alone.
 */
export async function migrateWatchBoard({ ctx, store, now = Date.now, logger } = {}) {
  // A bare contract probe input (no board context/store) is a harmless no-op.
  if (!ctx || !store) return
  const home = profileHome(ctx)
  // No host profile home is available in a bare/in-memory harness: there is no stored v1 board file to back up.
  if (home === undefined) return
  const source = boardFile(home)
  let bytes
  try { bytes = await readFile(source) } catch (error) {
    if (error?.code === 'ENOENT') return
    throw unavailable(error)
  }
  let document
  try { document = JSON.parse(bytes.toString('utf8')) } catch (error) { throw unavailable(error) }
  if (!isRecord(document) || !isRecord(document.unit) || (document.unit.name !== undefined && document.unit.name !== STORE.domain)) throw unavailable()
  const version = document.unit.version
  if (!Number.isSafeInteger(version)) throw unavailable()
  if (version >= WATCH_DOMAIN.schemaVersion) return
  if (version !== WATCH_DOMAIN.previousVersion) throw unavailable()
  const at = now()
  const backup = path.join(path.dirname(source), watchBackupName(at))
  try {
    await copyVerified(source, backup, bytes)
    if (typeof store?.restamp === 'function') await store.restamp()
    else await store.change(() => ({ doc: { ...store.read() }, restamp: true }))
  } catch (error) {
    logger?.warn?.('watch board migration failed', error?.code ?? error?.name)
    throw error?.code === CODE.unavailable ? error : unavailable(error)
  }
}
