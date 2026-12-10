/**
 * Crash-durable files for history trim (ARCHITECTURE.md §1.2, §2.4; block B4). DSH's
 * `writeFileAtomic` renames atomically but leaves fsync out ("crash durability is out of scope"), so
 * history's commit points (journal, manifest, pointer) need this small layer: write a temp sibling,
 * fsync it, rename it over the target, fsync the directory. A crash then leaves either the old or the
 * new complete file, and a renamed file survives power loss. Every filesystem call goes through one
 * injected port (node:fs/promises by default) so tests can observe the fsync order and inject faults.
 * Writers are serialized by their callers' locks (fence.js, journal.js). Nothing here deletes a file (§2.10 I1): the only
 * names unlinked are this module's own temps.
 */
import path from 'node:path'
import { isDeepStrictEqual } from 'node:util'
import { createHash, randomUUID } from 'node:crypto'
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
  errno: Object.freeze({ missing: 'ENOENT', noSpace: 'ENOSPC', exists: 'EEXIST' }),
  // Windows cannot open a directory to fsync it; NTFS journals the rename's metadata itself.
  noDirectorySync: 'win32',
})

/** JSON as every history file stores it: one line, newline-terminated (chat.json's established form). */
export const serialize = (value) => JSON.stringify(value) + DURABLE.newline

const ignoreMissing = (error) => { if (error?.code !== DURABLE.errno.missing) throw error }
/** ENOSPC means "no space" to the coordinator (§2.6), whichever write hit it. */
const spaceAware = (error) => error?.code === DURABLE.errno.noSpace ? new HistoryError(HISTORY.logCode.noSpace, undefined, error) : error

/**
 * @param {typeof nodeFs} [fs] - the node:fs/promises surface used: open, rename, link, mkdir, readFile, readdir, rm.
 * @param {{root?: string}} [options] - `root`: the topmost folder makeDirectory makes durable (`<home>/fishball`)
 */
export function createDurableFiles(fs = nodeFs, { root } = {}) {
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
   * Create `directory` and any missing parent, then fsync the parent of every folder from `directory` up to `root`
   * (without a root: up to the first one created, else `directory` itself), on every call (review P2-11, §2.10 I7):
   * a new generation folder must survive power loss before the journal that names it, and a retry after a failed
   * sync must not skip a folder only because it now exists.
   */
  async function makeDirectory(directory) {
    const first = await fs.mkdir(directory, { recursive: true, mode: DURABLE.directoryMode })
    const top = root ?? first ?? directory
    for (let current = directory; ; current = path.dirname(current)) {
      await syncDirectory(path.dirname(current))
      if (current === top || path.dirname(current) === current) return
    }
  }

  /** The commit protocol of every write but the pointer's switch: `fill` leaves a synced temp, which then replaces `file`. */
  async function commit(file, fill) {
    const directory = path.dirname(file)
    const temp = file + HISTORY.files.tempSuffix
    await makeDirectory(directory)
    try {
      await fill(temp)
      await fs.rename(temp, file)
    } catch (error) {
      await fs.rm(temp, { force: true })
      throw spaceAware(error)
    }
    await syncDirectory(directory)
  }

  const fillJson = (value) => (temp) => synced(temp, DURABLE.flag.write, (handle) => handle.writeFile(serialize(value)))
  const writeJson = (file, value) => commit(file, fillJson(value))

  /** The pointer's compare-and-swap failure (§2.10 I2): the pointer on disk is not the one expected, or a competitor wrote one. */
  const moved = (cause) => new HistoryError(HISTORY.logCode.publishFailed, HISTORY.rotation.moved, cause)
  /** A name of this write only (never shared with another writer, so no two writers fill one temp). */
  const own = (file) => file + '.' + randomUUID() + HISTORY.files.tempSuffix
  /** Whether a pointer file's text is `expected`: its exact text, or a value it parses to. */
  const holds = (text, expected) => (typeof expected === 'string' ? text === expected : isDeepStrictEqual(parsed(text), expected))
  const parsed = (text) => { try { return JSON.parse(text) } catch { return undefined } }
  const textOf = (file) => fs.readFile(file, HISTORY.files.encoding).catch((error) => { ignoreMissing(error) })

  /**
   * §2.10 I2: replace `file` by `value` only while it holds `expected` (undefined: no file; a string: exactly that text).
   * The caller holds the pointer lock (journal.js), so every Fishball writer compares and replaces in turn: its own temp
   * is filled, `check` runs, the file is read and compared, then the temp replaces it (renamed over it, or linked when no
   * file is expected: create-if-absent, so a pointer another writer created meanwhile is never overwritten) and the
   * folder is fsynced. Holding `value` already is the switch done.
   * @throws {HistoryError} publish-failed, nothing changed (`moved`: not `expected`); pointer-unknown when the folder
   *   fsync after the replacement failed (whether it survives a power loss is unknown: the next start decides from disk)
   */
  async function swap(file, value, expected, check) {
    const directory = path.dirname(file)
    const temp = own(file)
    await makeDirectory(directory)
    try {
      await fillJson(value)(temp)
      await check?.()
      const current = await textOf(file)
      if (holds(current, value)) return
      if (expected === undefined ? current !== undefined : !holds(current, expected)) throw moved()
      await (expected === undefined ? fs.link(temp, file) : fs.rename(temp, file)).catch((error) => {
        throw error?.code === DURABLE.errno.exists ? moved(error) : new HistoryError(HISTORY.logCode.publishFailed, undefined, error)
      })
    } finally {
      // Best effort: a temp that cannot be dropped is only a stray name.
      await fs.rm(temp, { force: true }).catch(() => {})
    }
    try { await syncDirectory(directory) } catch (error) { throw new HistoryError(HISTORY.logCode.pointerUnknown, undefined, error) }
  }

  /** Parsed JSON of a file's `raw` text, or undefined when it is absent; a file we could not have written is corrupt. */
  function parseJson(raw, { maxChars } = {}) {
    if (raw === undefined) return undefined
    if (maxChars !== undefined && raw.length > maxChars) throw new HistoryError(HISTORY.logCode.corrupt, DURABLE.read.tooLarge)
    try { return JSON.parse(raw) } catch (cause) { throw new HistoryError(HISTORY.logCode.corrupt, DURABLE.read.notJson, cause) }
  }
  const readJson = async (file, options) => parseJson(await textOf(file), options)

  /**
   * Byte length and sha256 of a streamed read of `file`, or of its first `length` bytes (a manager log is tens of MB; it is
   * never held in memory). The rotation journals a source log's at the fence (§2.10 I4, I6).
   */
  async function digestOf(file, length) {
    const handle = await fs.open(file, DURABLE.flag.read)
    try {
      const hash = createHash(DURABLE.digest)
      let bytes = 0
      // A stream's `end` is inclusive, so an empty prefix reads nothing at all.
      const chunks = length === 0 ? [] : handle.createReadStream({ autoClose: false, ...(length === undefined ? {} : { end: length - 1 }) })
      for await (const chunk of chunks) {
        hash.update(chunk)
        bytes += chunk.length
      }
      return { bytes, sha256: hash.digest(DURABLE.digestEncoding) }
    } finally {
      await handle.close()
    }
  }

  /** Entry names of a folder; an absent folder has none. */
  async function list(directory) {
    try { return await fs.readdir(directory) } catch (error) { ignoreMissing(error); return [] }
  }

  return Object.freeze({ writeJson, readJson, parseJson, readText: textOf, swap, makeDirectory, syncDirectory, digestOf, list })
}
