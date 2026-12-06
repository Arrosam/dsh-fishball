/**
 * Crash-durable files for history trim (ARCHITECTURE.md §1.2, §2.4; block B4). DSH's
 * `writeFileAtomic` renames atomically but leaves fsync out ("crash durability is out of scope"), so
 * history's commit points (journal, pointer, backup) need this small layer: write a temp sibling,
 * fsync it, rename it over the target, fsync the directory. A crash then leaves either the old or the
 * new complete file, and a renamed file survives power loss. Every filesystem call goes through one
 * injected port (node:fs/promises by default) so tests can observe the fsync order and inject faults.
 *
 * The temp name is fixed (`<file>.tmp`, as session.js always wrote it), not random: a temp left by a
 * crash is overwritten by the next write instead of piling up. Writers are serialized by the
 * coordinator and its process lock (fence.js), never by this module.
 */
import path from 'node:path'
import { createHash } from 'node:crypto'
import * as nodeFs from 'node:fs/promises'
import { HISTORY } from './constants.js'
import { HistoryError } from './errors.js'

export const DURABLE = Object.freeze({
  // History files name sessions; like chat.json they are the profile owner's only.
  fileMode: 0o600,
  directoryMode: 0o700,
  // One digest for every history file and log (HISTORY.digest, shared with SessionStore's eventsDigest).
  digest: HISTORY.digest.algorithm,
  digestEncoding: HISTORY.digest.encoding,
  newline: '\n',
  /** HistoryError.reason for a file that exists but cannot be one we wrote. */
  read: Object.freeze({ tooLarge: 'too-large', notJson: 'not-json', shape: 'shape' }),
  flag: Object.freeze({ write: 'w', read: 'r', update: 'r+' }),
  errno: Object.freeze({ missing: 'ENOENT', noSpace: 'ENOSPC' }),
  // Windows cannot open a directory to fsync it; NTFS journals the rename's metadata itself.
  noDirectorySync: 'win32',
})

/** JSON as every history file stores it: one line, newline-terminated (chat.json's established form). */
export const serialize = (value) => JSON.stringify(value) + DURABLE.newline

const isMissing = (error) => error?.code === DURABLE.errno.missing
const ignoreMissing = (error) => { if (!isMissing(error)) throw error }
/** ENOSPC means "no space" to the coordinator (§2.6), whichever write hit it. */
const spaceAware = (error) => error?.code === DURABLE.errno.noSpace ? new HistoryError(HISTORY.logCode.noSpace, undefined, error) : error

/**
 * @param {typeof nodeFs} [fs] - the node:fs/promises surface used: open, rename, mkdir, readFile,
 *   readdir, rm, copyFile, statfs.
 */
export function createDurableFiles(fs = nodeFs) {
  /** Open, run `fn`, fsync and close: the one place a file's content is made durable. */
  async function synced(file, flag, fn) {
    const handle = await fs.open(file, flag, DURABLE.fileMode)
    try {
      await fn(handle)
      await handle.sync()
    } finally {
      await handle.close()
    }
  }

  async function syncDirectory(directory) {
    if (process.platform === DURABLE.noDirectorySync) return
    const handle = await fs.open(directory, DURABLE.flag.read)
    try { await handle.sync() } finally { await handle.close() }
  }

  /**
   * Create `directory` and any missing parent, each made durable in its own parent (review P2-11): a new
   * generation folder must survive power loss before the journal that names it.
   */
  async function makeDirectory(directory) {
    const first = await fs.mkdir(directory, { recursive: true, mode: DURABLE.directoryMode })
    if (first === undefined) return
    for (let created = directory; ; created = path.dirname(created)) {
      await syncDirectory(path.dirname(created))
      if (created === first || path.dirname(created) === created) return
    }
  }

  /**
   * The commit protocol of every write: `fill` leaves a synced temp, which then replaces `file`. `check`, a
   * caller's compare-and-swap (I3), runs on the synced temp immediately before the rename: as late as POSIX allows.
   */
  async function commit(file, fill, check) {
    const directory = path.dirname(file)
    const temp = file + HISTORY.files.tempSuffix
    await makeDirectory(directory)
    try {
      await fill(temp)
      await check?.()
      await fs.rename(temp, file)
    } catch (error) {
      await fs.rm(temp, { force: true })
      throw spaceAware(error)
    }
    await syncDirectory(directory)
  }

  function writeJson(file, value, check) {
    return commit(file, (temp) => synced(temp, DURABLE.flag.write, (handle) => handle.writeFile(serialize(value))), check)
  }

  /** Parsed JSON, or undefined when the file is absent; a file we could not have written is corrupt. */
  async function readJson(file, { maxChars } = {}) {
    let raw
    try {
      raw = await fs.readFile(file, HISTORY.files.encoding)
    } catch (error) {
      ignoreMissing(error)
      return undefined
    }
    if (maxChars !== undefined && raw.length > maxChars) throw new HistoryError(HISTORY.logCode.corrupt, DURABLE.read.tooLarge)
    try { return JSON.parse(raw) } catch (cause) { throw new HistoryError(HISTORY.logCode.corrupt, DURABLE.read.notJson, cause) }
  }

  /** Byte length and sha256 of a streamed read (a manager log is tens of MB; it is never held in memory). */
  async function digestOf(file) {
    const handle = await fs.open(file, DURABLE.flag.read)
    try {
      const hash = createHash(DURABLE.digest)
      let bytes = 0
      for await (const chunk of handle.createReadStream({ autoClose: false })) {
        hash.update(chunk)
        bytes += chunk.length
      }
      return { bytes, sha256: hash.digest(DURABLE.digestEncoding) }
    } finally {
      await handle.close()
    }
  }

  /**
   * The backup step (§2.4 backed-up): a durable copy whose re-read digest must equal the source's.
   * The source is the fenced old log, so it cannot change between the two reads.
   */
  async function copyWithDigest(from, to) {
    await commit(to, async (temp) => {
      await fs.copyFile(from, temp)
      // copyFile carries the source's mode; the backup holds the whole conversation, so owner-only.
      await synced(temp, DURABLE.flag.update, (handle) => handle.chmod(DURABLE.fileMode))
    })
    const [source, copy] = await Promise.all([digestOf(from), digestOf(to)])
    if (source.bytes !== copy.bytes || source.sha256 !== copy.sha256) {
      await remove(to)
      throw new HistoryError(HISTORY.logCode.corrupt)
    }
    return source
  }

  async function freeBytes(directory) {
    const { bavail, bsize } = await fs.statfs(directory)
    return bavail * bsize
  }

  async function ensureSpace(directory, bytes) {
    if (await freeBytes(directory) < bytes) throw new HistoryError(HISTORY.logCode.noSpace)
  }

  /** Entry names of a folder; an absent folder has none. */
  async function list(directory) {
    try { return await fs.readdir(directory) } catch (error) { ignoreMissing(error); return [] }
  }

  /** Remove a file or folder (absent is fine) and make the removal durable. */
  async function remove(target) {
    await fs.rm(target, { recursive: true, force: true })
    await syncDirectory(path.dirname(target)).catch(ignoreMissing)
  }

  return Object.freeze({ writeJson, readJson, makeDirectory, syncDirectory, digestOf, copyWithDigest, freeBytes, ensureSpace, list, remove })
}
